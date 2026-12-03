-- Require current active membership for organization integration and invitation
-- access. Bearer invitation lookup remains scoped to its exact supplied token.
BEGIN;

ALTER POLICY "Authenticated invitation visibility"
ON public.organization_invitations
USING (
  token = COALESCE(NULLIF(
    (SELECT current_setting('request.headers', true))::jsonb ->> 'x-invitation-token',
    ''
  ), '00000000-0000-0000-0000-000000000000')::uuid
  OR private.get_user_org_role(organization_id) IN ('admin', 'staff')
);

ALTER POLICY "Org admins can create invitations"
ON public.organization_invitations
WITH CHECK (private.is_org_admin(organization_id));

ALTER POLICY "Org admins can update invitations"
ON public.organization_invitations
USING (private.is_org_admin(organization_id))
WITH CHECK (private.is_org_admin(organization_id));

ALTER POLICY "Org members can read calendar events"
ON public.organization_calendar_events
USING (private.is_org_member(organization_id));

-- Accept the invitation and its membership in one transaction. Cancellation,
-- expiry and parallel accepts serialize on the invitation row.
CREATE FUNCTION public.accept_organization_invitation(p_user_id uuid, p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  invitation public.organization_invitations%ROWTYPE;
  member public.organization_members%ROWTYPE;
  actor_email text;
  invitation_organization_id uuid;
  joined_now boolean := false;
BEGIN
  -- Resolve the lock key without locking the invitation. Existing code/domain
  -- joins hold this advisory lock before their insert trigger accepts invites.
  SELECT organization_id INTO invitation_organization_id
  FROM public.organization_invitations WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'lets-assist-org-membership:' || invitation_organization_id::text, 0
  ));
  -- Staff-link management and code joins use advisory -> parent -> invitation.
  PERFORM 1 FROM public.organizations
  WHERE id = invitation_organization_id FOR KEY SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  SELECT * INTO invitation
  FROM public.organization_invitations
  WHERE token = p_token AND organization_id = invitation_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  SELECT lower(trim(email)) INTO actor_email
  FROM auth.users WHERE id = p_user_id;
  IF actor_email IS NULL OR actor_email <> lower(trim(invitation.email)) THEN
    RETURN jsonb_build_object('status', 'email_mismatch');
  END IF;

  IF invitation.status = 'accepted' AND invitation.accepted_by = p_user_id THEN
    IF EXISTS (SELECT 1 FROM public.organization_members
      WHERE organization_id = invitation.organization_id
        AND user_id = p_user_id AND status = 'active') THEN
      RETURN jsonb_build_object('status', 'accepted', 'joined_now', false);
    END IF;
    RETURN jsonb_build_object('status', 'membership_inactive');
  END IF;
  IF invitation.status <> 'pending' THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF invitation.expires_at <= clock_timestamp() THEN
    UPDATE public.organization_invitations SET status = 'expired'
    WHERE id = invitation.id;
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  SELECT * INTO member FROM public.organization_members
  WHERE organization_id = invitation.organization_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.organization_members (organization_id, user_id, role, status)
    VALUES (invitation.organization_id, p_user_id, invitation.role, 'active')
    ON CONFLICT (organization_id, user_id) DO NOTHING
    RETURNING * INTO member;
    joined_now := FOUND;
    IF NOT joined_now THEN
      SELECT * INTO member FROM public.organization_members
      WHERE organization_id = invitation.organization_id AND user_id = p_user_id
      FOR UPDATE;
    END IF;
  END IF;
  IF member.id IS NULL OR member.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('status', 'membership_inactive');
  END IF;
  IF member.role = 'member' AND invitation.role = 'staff' THEN
    UPDATE public.organization_members SET role = 'staff' WHERE id = member.id;
  END IF;
  UPDATE public.organization_invitations
  SET status = 'accepted', accepted_by = p_user_id, accepted_at = clock_timestamp()
  WHERE id = invitation.id;
  RETURN jsonb_build_object('status', 'accepted', 'joined_now', joined_now);
END;
$$;

REVOKE ALL ON FUNCTION public.accept_organization_invitation(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_organization_invitation(uuid, uuid)
TO service_role;

-- Joining as a member must not consume a pending staff promotion. Only an
-- active membership which already holds the invitation's role fulfills it.
CREATE OR REPLACE FUNCTION public.accept_organization_invitations_on_join()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'active' THEN
    RETURN NEW;
  END IF;
  UPDATE public.organization_invitations AS invitation
  SET status = 'accepted', accepted_at = clock_timestamp(), accepted_by = NEW.user_id
  FROM public.user_emails AS email
  WHERE invitation.organization_id = NEW.organization_id
    AND invitation.status = 'pending'
    AND invitation.expires_at > clock_timestamp()
    AND lower(trim(invitation.email)) = lower(trim(email.email))
    AND email.user_id = NEW.user_id
    AND (NEW.role = 'admin' OR NEW.role = invitation.role
      OR (NEW.role = 'staff' AND invitation.role = 'member'));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.accept_organization_invitations_on_join()
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_organization_invitations_on_join() TO postgres;

-- All membership entry points acquire the shared lock before a parent row lock.
CREATE OR REPLACE FUNCTION public.join_organization_with_code(
  p_user_id uuid,
  p_join_code text
)
RETURNS TABLE (
  organization_id uuid,
  organization_username text,
  join_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_organization public.organizations%ROWTYPE;
  v_inserted_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_join_code !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;

  SELECT organizations.*
  INTO v_organization
  FROM public.organizations AS organizations
  WHERE organizations.join_code = p_join_code;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'lets-assist-org-membership:' || v_organization.id::text,
      0
    )
  );

  -- Revalidate after the shared lock: the code may have changed while waiting.
  SELECT organizations.* INTO v_organization
  FROM public.organizations AS organizations
  WHERE organizations.id = v_organization.id
    AND organizations.join_code = p_join_code
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  DELETE FROM public.organization_autojoin_suppressions AS suppressions
  WHERE suppressions.organization_id = v_organization.id
    AND suppressions.user_id = p_user_id;

  INSERT INTO public.organization_members (
    organization_id,
    user_id,
    role,
    joined_at
  )
  VALUES (v_organization.id, p_user_id, 'member', now())
  ON CONFLICT ON CONSTRAINT organization_members_organization_id_user_id_key
    DO NOTHING
  RETURNING id INTO v_inserted_id;

  organization_id := v_organization.id;
  organization_username := v_organization.username;
  join_status := CASE WHEN v_inserted_id IS NULL THEN 'already_member' ELSE 'joined' END;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.join_organization_with_code(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_organization_with_code(uuid, text)
  TO service_role;

COMMIT;

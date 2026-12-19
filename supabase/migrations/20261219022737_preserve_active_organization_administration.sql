-- Keep an active administrator during removal and require active membership
-- for organization administration, private profiles, imports and plugin access.
-- Role changes, account removal and verified-domain enrollment already use
-- this organization lock. A stale page must not grant removal authority or
-- count an inactive replacement. Preserve the existing service-only signature.
BEGIN;

CREATE OR REPLACE FUNCTION public.remove_organization_member_with_autojoin_suppression(
  p_organization_id uuid,
  p_membership_id uuid,
  p_removed_by uuid
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target_user_id uuid;
  v_target_role text;
  v_actor_role text;
BEGIN
  IF p_removed_by IS NULL THEN
    RAISE EXCEPTION 'membership removal actor is required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('lets-assist-org-membership:' || p_organization_id::text, 0)
  );

  -- An UPDATE may already hold a member row while its trigger waits for
  -- this lock. Refuse contention instead of waiting in reverse lock order.
  SELECT target.user_id, target.role
    INTO v_target_user_id, v_target_role
    FROM public.organization_members AS target
   WHERE target.id = p_membership_id AND target.organization_id = p_organization_id
     FOR UPDATE NOWAIT;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF NOT app_private.account_deletion_actor_is_active(p_removed_by) THEN
    RAISE EXCEPTION 'not authorized to remove this organization member' USING ERRCODE = '42501';
  END IF;

  -- Leaving one's own group is independent of delegated management rights.
  IF p_removed_by <> v_target_user_id THEN
    SELECT actor.role INTO v_actor_role
      FROM public.organization_members AS actor
     WHERE actor.organization_id = p_organization_id
       AND actor.user_id = p_removed_by
       AND actor.status = 'active'
       FOR SHARE NOWAIT;
    IF (v_actor_role = 'admin' OR (v_actor_role = 'staff' AND v_target_role = 'member')) IS NOT TRUE THEN
      RAISE EXCEPTION 'not authorized to remove this organization member' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_target_role = 'admin' AND
     NOT private.organization_has_other_active_admin(p_organization_id, p_membership_id) THEN
    RAISE EXCEPTION 'cannot remove the final organization admin' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.organization_autojoin_suppressions (organization_id, user_id, removed_by)
  VALUES (p_organization_id, v_target_user_id, p_removed_by)
  ON CONFLICT (organization_id, user_id) DO UPDATE
    SET removed_by = EXCLUDED.removed_by, created_at = now();

  DELETE FROM public.organization_members
   WHERE id = p_membership_id AND organization_id = p_organization_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_organization_member_with_autojoin_suppression(uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remove_organization_member_with_autojoin_suppression(uuid,uuid,uuid)
  TO service_role;

-- Keep the existing active-role permissions at the Data API boundary too.
-- Imported contacts are accessible only through a job in their own group.
ALTER POLICY "Org admins can manage contact import jobs"
  ON public.organization_contact_import_jobs
  USING (private.is_org_admin(organization_id))
  WITH CHECK (private.is_org_admin(organization_id));

ALTER POLICY "Org admins can manage contact import rows"
  ON public.organization_contact_import_rows
  USING (
    private.is_org_admin(organization_id) AND EXISTS (
      SELECT 1 FROM public.organization_contact_import_jobs AS job
      WHERE job.id = organization_contact_import_rows.job_id
        AND job.organization_id = organization_contact_import_rows.organization_id
    )
  )
  WITH CHECK (
    private.is_org_admin(organization_id) AND EXISTS (
      SELECT 1 FROM public.organization_contact_import_jobs AS job
      WHERE job.id = organization_contact_import_rows.job_id
        AND job.organization_id = organization_contact_import_rows.organization_id
    )
  );

-- The plugin access view runs as its caller. Keep grants staff-only,
-- configuration member-readable and management limited to the original roles.
ALTER POLICY "Entitlements readable by org admins and staff"
  ON public.organization_plugin_entitlements
  USING (private.get_user_org_role(organization_id) IN ('admin','staff'));
ALTER POLICY "Feature flags readable by org members"
  ON public.organization_plugin_feature_flags
  USING (private.is_org_member(organization_id));
ALTER POLICY "Plugin installs readable by org members"
  ON public.organization_plugin_installs
  USING (private.is_org_member(organization_id));

ALTER POLICY organization_plugin_routes_member_read
  ON public.organization_plugin_routes
  USING (enabled AND private.is_org_member(organization_id));
ALTER POLICY organization_plugin_routes_staff_insert
  ON public.organization_plugin_routes
  WITH CHECK (private.get_user_org_role(organization_id) IN ('admin','staff'));
ALTER POLICY organization_plugin_routes_staff_update
  ON public.organization_plugin_routes
  USING (private.get_user_org_role(organization_id) IN ('admin','staff'))
  WITH CHECK (private.get_user_org_role(organization_id) IN ('admin','staff'));
ALTER POLICY organization_plugin_routes_admin_delete
  ON public.organization_plugin_routes
  USING (private.is_org_admin(organization_id));

-- Keep the existing effective audience on upgrade. New memberships must
-- opt in. This member preference cannot change the staff roster, exports,
-- plugin-managed visibility, account eligibility, role or access revision.
ALTER TABLE public.organization_members
  ADD COLUMN public_listing_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.organization_members
  ALTER COLUMN public_listing_enabled SET DEFAULT false;
COMMENT ON COLUMN public.organization_members.public_listing_enabled IS
  'Member preference for public directories only. The group and managed membership visibility must also permit a listing.';

CREATE OR REPLACE FUNCTION private.protect_organization_membership_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 IF current_user NOT IN ('postgres','service_role') AND
  (NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
  RAISE EXCEPTION 'organization membership identity is immutable' USING ERRCODE='42501';
 END IF;
 IF current_user NOT IN ('postgres','service_role') AND (
  NEW.public_listing_enabled IS DISTINCT FROM OLD.public_listing_enabled OR
  NEW.is_visible IS DISTINCT FROM OLD.is_visible
 ) THEN
  RAISE EXCEPTION 'membership listing requires a server-authorized operation' USING ERRCODE='42501';
 END IF;
 IF current_user<>'postgres' AND OLD.role='admin' AND
  (NEW.role IS DISTINCT FROM 'admin' OR (OLD.status='active' AND NEW.status IS DISTINCT FROM 'active')
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:' || OLD.organization_id::text,0));
  IF NOT private.organization_has_other_active_admin(OLD.organization_id,OLD.id) THEN
   RAISE EXCEPTION 'cannot remove the final active organization admin' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.protect_organization_membership_identity() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.protect_organization_membership_identity() TO service_role;

-- A chapter with a private roster cannot publish that roster by changing
-- the platform directory switch. Do not return installation or roster data.
-- The predicate must use the same answer for anonymous visitors and owners.
CREATE FUNCTION private.organization_directory_is_public(p_organization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organizations o
    WHERE o.id = p_organization_id AND o.show_members_publicly
      AND lower(o.username) <> 'dvhs-csf'
      AND NOT EXISTS (
        SELECT 1 FROM public.organization_plugin_installs i
        WHERE i.organization_id = o.id AND i.plugin_key = 'dvhs-csf'
      )
  );
$$;
REVOKE ALL ON FUNCTION private.organization_directory_is_public(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.organization_directory_is_public(uuid)
  TO anon, authenticated, service_role;

-- Members of a shared group retain their internal, active roster. Only an
-- active manager may browse inactive records. Owners can see their own row.
ALTER POLICY "Organization members readable by public directory"
  ON public.organization_members
  USING (status = 'active' AND coalesce(is_visible, true) AND public_listing_enabled
    AND private.organization_directory_is_public(organization_id));

ALTER POLICY "Organization members readable by authenticated scope"
  ON public.organization_members
  USING (
    user_id = (SELECT auth.uid())
    OR private.get_user_org_role(organization_id) IN ('admin', 'staff')
    OR (status = 'active' AND (
      private.is_org_member(organization_id)
      OR (coalesce(is_visible, true) AND public_listing_enabled
        AND private.organization_directory_is_public(organization_id))
    ))
  );

ALTER POLICY "Organization member roles manageable by admins and staff"
  ON public.organization_members
  USING (private.is_org_admin(organization_id)
    OR (role = 'member' AND private.get_user_org_role(organization_id) = 'staff'))
  WITH CHECK (private.is_org_admin(organization_id)
    OR (role = 'staff' AND private.get_user_org_role(organization_id) = 'staff'));

CREATE OR REPLACE VIEW public.organization_public_read_model
WITH (security_invoker = true) AS
SELECT o.id, o.username, o.name, o.description, o.website, o.logo_url, o.type,
       o.verified, o.created_at, private.organization_directory_is_public(o.id) AS show_members_publicly,
       CASE WHEN private.organization_directory_is_public(o.id) THEN (
         SELECT count(*)::integer FROM public.organization_members om
         WHERE om.organization_id = o.id AND om.status = 'active' AND coalesce(om.is_visible, true) AND om.public_listing_enabled
       ) ELSE 0 END AS public_member_count
FROM public.organizations o;

CREATE OR REPLACE VIEW public.organization_public_member_read_model
WITH (security_invoker = true) AS
SELECT om.id, om.organization_id, om.user_id, om.role, om.joined_at
FROM public.organization_members om
JOIN public.organizations o ON o.id = om.organization_id
WHERE private.organization_directory_is_public(o.id) AND om.status = 'active' AND coalesce(om.is_visible, true) AND om.public_listing_enabled;

-- A public directory lets anyone see a membership. It must never confer
-- staff access to the private profile, even when a former manager is listed.
ALTER POLICY profiles_select_authenticated_self_super_admin_or_org_staff
  ON public.profiles
  USING (
    (SELECT auth.uid()) = id OR (SELECT public.is_super_admin()) OR EXISTS (
      SELECT 1 FROM public.organization_members viewer
      JOIN public.organization_members target ON target.organization_id = viewer.organization_id
      WHERE viewer.user_id = (SELECT auth.uid()) AND viewer.status = 'active'
        AND viewer.role IN ('admin','staff') AND target.user_id = profiles.id
    )
  );

ALTER POLICY "Audit logs readable by org admins"
  ON public.plugin_audit_logs
  USING (
    (organization_id IS NULL AND (SELECT public.is_super_admin()))
    OR private.is_org_admin(organization_id)
  );

-- The form and legacy Data API inserts share the same serialized creator
-- quota. Only the caller-bound policy helper and the service operation can
-- ask for capacity. NULL denotes an ineligible actor, zero a full window.
CREATE FUNCTION private.organization_creation_slots(p_actor uuid)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_recent integer;
BEGIN
  IF p_actor IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('lets-assist-org-create:' || p_actor::text, 0)
  );
  IF NOT app_private.account_deletion_actor_is_active(p_actor)
    OR NOT app_private.is_trusted_member(p_actor) THEN
    RETURN NULL;
  END IF;

  SELECT CASE WHEN u.raw_app_meta_data -> 'is_super_admin' = 'true'::jsonb
    THEN 2 ELSE 1 END
    INTO v_limit FROM auth.users u WHERE u.id = p_actor;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT count(*)::integer INTO v_recent
    FROM public.organizations
    WHERE created_by = p_actor AND created_at > now() - interval '14 days';
  RETURN greatest(0, v_limit - v_recent);
END;
$$;
REVOKE ALL ON FUNCTION private.organization_creation_slots(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.organization_creation_slots(uuid) TO postgres;

CREATE OR REPLACE FUNCTION private.can_current_user_create_organization()
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(private.organization_creation_slots(auth.uid()) > 0, false);
$$;
REVOKE ALL ON FUNCTION private.can_current_user_create_organization()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_current_user_create_organization()
  TO authenticated, service_role;

-- A browser cannot set a creation time outside the quota window or later
-- move it out of the window. Preserve the other capability checks.
CREATE OR REPLACE FUNCTION private.protect_organization_capability_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') THEN
    IF TG_OP = 'INSERT' THEN NEW.created_at := now(); END IF;
    IF TG_OP = 'INSERT' AND (
      coalesce(NEW.verified, false)
      OR NEW.auto_join_domain IS NOT NULL
      OR NEW.created_by IS DISTINCT FROM auth.uid()
      OR NEW.staff_join_token IS NOT NULL
      OR NEW.staff_join_token_created_at IS NOT NULL
      OR NEW.staff_join_token_expires_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'organization trust fields require a server-authorized operation'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE' AND (
      NEW.verified IS DISTINCT FROM OLD.verified
      OR NEW.auto_join_domain IS DISTINCT FROM OLD.auto_join_domain
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.join_code IS DISTINCT FROM OLD.join_code
      OR NEW.staff_join_token IS DISTINCT FROM OLD.staff_join_token
      OR NEW.staff_join_token_created_at IS DISTINCT FROM OLD.staff_join_token_created_at
      OR NEW.staff_join_token_expires_at IS DISTINCT FROM OLD.staff_join_token_expires_at
    ) THEN
      RAISE EXCEPTION 'organization capability fields require a server-authorized operation'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.protect_organization_capability_columns()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.protect_organization_capability_columns() TO postgres;

-- One durable identity per creator and submission. A retry after an uncertain
-- commit can confirm the original group, never change it or restore a role.
-- A new join code is generated per collision attempt, not part of the identity.
CREATE FUNCTION public.create_organization_with_admin(
  p_actor uuid, p_request_id uuid, p_name text, p_username text,
  p_description text, p_website text, p_type text, p_join_code text,
  p_show_members_publicly boolean
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_slots integer;
  v_id uuid;
  v_existing public.organizations;
BEGIN
  IF p_request_id IS NULL OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 3 AND 64
    OR p_username IS NULL OR p_description IS NULL
    OR char_length(btrim(p_description)) NOT BETWEEN 10 AND 650
    OR (p_website IS NOT NULL AND (char_length(p_website) > 100 OR p_website !~* '^https?://[^[:space:]]+$'))
    OR p_type IS NULL OR p_join_code IS NULL OR p_show_members_publicly IS NULL THEN
    RAISE EXCEPTION 'invalid organization details' USING ERRCODE = '22023';
  END IF;

  v_slots := private.organization_creation_slots(p_actor);
  IF v_slots IS NULL THEN
    RAISE EXCEPTION 'organization creation requires an active trusted member' USING ERRCODE = '42501';
  END IF;
  v_id := extensions.uuid_generate_v5(p_actor, 'lets-assist:create:' || p_request_id::text);
  SELECT * INTO v_existing FROM public.organizations WHERE id = v_id FOR SHARE NOWAIT;
  IF FOUND THEN
    IF v_existing.created_by IS DISTINCT FROM p_actor
      OR v_existing.name IS DISTINCT FROM p_name
      OR v_existing.username IS DISTINCT FROM p_username
      OR v_existing.description IS DISTINCT FROM p_description
      OR v_existing.website IS DISTINCT FROM p_website
      OR v_existing.type IS DISTINCT FROM p_type
      OR v_existing.show_members_publicly IS DISTINCT FROM p_show_members_publicly THEN
      RAISE EXCEPTION 'organization submission is already in use' USING ERRCODE = 'PT409';
    END IF;
    PERFORM 1 FROM public.organization_members
      WHERE organization_id = v_id AND user_id = p_actor AND role = 'admin'
        AND status = 'active' FOR SHARE NOWAIT;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'inactive founding administrator' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('id', v_id, 'created', false, 'hasLogo', v_existing.logo_url IS NOT NULL);
  END IF;

  IF v_slots = 0 THEN
    RAISE EXCEPTION 'organization creation limit reached' USING ERRCODE = 'PT429';
  END IF;
  INSERT INTO public.organizations (
    id, name, username, description, website, type, join_code, created_by, show_members_publicly
  ) VALUES (
    v_id, p_name, p_username, p_description, p_website, p_type, p_join_code, p_actor, p_show_members_publicly
  );
  INSERT INTO public.organization_members (organization_id, user_id, role, status)
    VALUES (v_id, p_actor, 'admin', 'active');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'organization administrator was not created' USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_build_object('id', v_id, 'created', true, 'hasLogo', false);
END;
$$;
REVOKE ALL ON FUNCTION public.create_organization_with_admin(uuid,uuid,text,text,text,text,text,text,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_organization_with_admin(uuid,uuid,text,text,text,text,text,text,boolean)
  TO service_role;

-- A trusted organizer who has handed off their groups must still be able
-- to close their account. Its database phase runs as the function owner,
-- not the service role. Limit the protected profile write to each trigger
-- call so a later statement cannot inherit permission to approve a profile.
CREATE OR REPLACE FUNCTION public.sync_profiles_trusted_from_tm()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  previous_sync text := current_setting('app.allow_trusted_sync', true);
BEGIN
  PERFORM set_config('app.allow_trusted_sync', 'true', true);
  UPDATE public.profiles SET trusted_member = NEW.status WHERE id = NEW.user_id;
  PERFORM set_config('app.allow_trusted_sync', coalesce(previous_sync, ''), true);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_profiles_trusted_from_tm()
  FROM PUBLIC, anon, authenticated, service_role, supabase_admin;
GRANT EXECUTE ON FUNCTION public.sync_profiles_trusted_from_tm() TO service_role, supabase_admin;

CREATE OR REPLACE FUNCTION public.clear_trusted_member_on_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  previous_sync text := current_setting('app.allow_trusted_sync', true);
BEGIN
  PERFORM set_config('app.allow_trusted_sync', 'true', true);
  UPDATE public.profiles SET trusted_member = false WHERE id = coalesce(OLD.user_id, OLD.id);
  PERFORM set_config('app.allow_trusted_sync', coalesce(previous_sync, ''), true);
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_trusted_member_on_delete()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clear_trusted_member_on_delete() TO service_role;

-- The existing service entry point accepts only a code. Check the group
-- shown to the member under the same lock, then pin the unique code until
-- the existing operation completes. A rotated or reassigned code cannot
-- enroll the visitor in a different organization.
CREATE FUNCTION public.join_confirmed_organization(
  p_user_id uuid, p_organization_id uuid, p_join_code text
)
RETURNS TABLE (organization_id uuid, organization_username text, join_status text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_username text;
BEGIN
  IF p_user_id IS NULL OR p_organization_id IS NULL
     OR p_join_code IS NULL OR p_join_code !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:' || p_organization_id::text, 0));
  SELECT o.username INTO v_username FROM public.organizations o
  WHERE o.id = p_organization_id AND o.join_code = p_join_code
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- A retry or a pending/inactive membership must not change a role,
  -- approve access or clear a domain-enrollment suppression.
  PERFORM 1 FROM public.organization_members m
  WHERE m.organization_id = p_organization_id AND m.user_id = p_user_id
  FOR UPDATE;
  IF FOUND THEN
    RETURN QUERY SELECT p_organization_id, v_username, 'already_member'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT * FROM public.join_organization_with_code(p_user_id, p_join_code);
END;
$$;
REVOKE ALL ON FUNCTION public.join_confirmed_organization(uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_confirmed_organization(uuid,uuid,text) TO service_role;

-- Queue alerts must reach active reviewers regardless of user-list order.
-- The service needs only IDs, never the full Auth directory. Mirror the
-- server-managed claims accepted by app_private.require_queue_admin.
CREATE FUNCTION public.admin_queue_notification_recipients(p_recipient_id uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(array_agg(u.id ORDER BY u.id), ARRAY[]::uuid[])
  FROM auth.users AS u
  WHERE (p_recipient_id IS NULL OR u.id = p_recipient_id)
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
    AND (u.raw_app_meta_data->'is_super_admin' = 'true'::jsonb
         OR lower(btrim(u.raw_app_meta_data->>'role')) = 'super_admin')
    AND app_private.account_deletion_actor_is_active(u.id);
$$;
REVOKE ALL ON FUNCTION public.admin_queue_notification_recipients(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_queue_notification_recipients(uuid) TO service_role;

-- A pending application and its in-app notice normally commit together.
-- The unique trusted_member.user_id makes retries a no-op for this AFTER
-- INSERT trigger. Staff grants, imports and decisions never announce a signup.
CREATE FUNCTION app_private.notify_trusted_application_reviewers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  reviewer uuid;
  batch_id uuid;
  started_at timestamptz;
  event_at timestamptz;
  total integer;
  payload jsonb;
BEGIN
  IF TG_RELID <> 'public.trusted_member'::regclass OR TG_OP <> 'INSERT'
     OR NEW.status IS NOT NULL OR NEW.user_id IS DISTINCT FROM auth.uid()
     OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RETURN NEW;
  END IF;

  -- The recipient list is sorted. Serialize each inbox even when there is
  -- no unread row yet, and recheck access after waiting for another applicant.
  FOREACH reviewer IN ARRAY public.admin_queue_notification_recipients(NULL) LOOP
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-trusted-review:' || reviewer::text, 0));
      IF cardinality(public.admin_queue_notification_recipients(reviewer)) <> 1 THEN
        CONTINUE;
      END IF;

      event_at := clock_timestamp();
      SELECT n.id, n.created_at,
        CASE WHEN n.data->>'count' ~ '^[1-9][0-9]{0,8}$' THEN (n.data->>'count')::integer ELSE 1 END
        INTO batch_id, started_at, total
        FROM public.notifications n
        WHERE n.user_id = reviewer AND n.type = 'general' AND n.read IS FALSE
          AND n.data->>'batchKey' = 'trusted_member_application'
          AND n.created_at BETWEEN event_at - interval '60 minutes' AND event_at
        ORDER BY n.created_at DESC, n.id DESC LIMIT 1 FOR UPDATE;

      -- Rebuild the payload. Older batches can contain personal details.
      total := coalesce(total, 0) + 1;
      payload := jsonb_build_object(
        'batchKey', 'trusted_member_application', 'count', total,
        'firstEventAt', coalesce(started_at, event_at), 'lastEventAt', event_at,
        'lastEvent', jsonb_build_object('type','trusted_member_application','occurredAt',event_at)
      );
      IF batch_id IS NULL THEN
        INSERT INTO public.notifications
          (user_id, type, title, body, severity, action_url, data, displayed, read, created_at)
        VALUES (reviewer, 'general', 'New trusted member applications',
          'A volunteer applied for Trusted Member access. Open the queue to review the application.',
          'info', '/admin/trusted-members', payload, false, false, event_at);
      ELSE
        UPDATE public.notifications
          SET title = format('New trusted member applications (%s)', total),
              body = format('%s new applications in the last 60 minutes. Open the queue to review them.', total),
              action_url = '/admin/trusted-members', data = payload
          WHERE id = batch_id AND user_id = reviewer;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- The review queue is authoritative. A broken inbox must not reject
      -- an application or suppress notices for other reviewers. Never log
      -- the applicant, recipient, notification contents or underlying error.
      RAISE WARNING 'Trusted Member inbox write failed (SQLSTATE %)', SQLSTATE;
    END;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.notify_trusted_application_reviewers()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.notify_trusted_application_reviewers() TO service_role;
CREATE TRIGGER trusted_application_reviewer_notice AFTER INSERT ON public.trusted_member
  FOR EACH ROW WHEN (NEW.status IS NULL)
  EXECUTE FUNCTION app_private.notify_trusted_application_reviewers();

-- Feedback authors can edit their own general submissions. An admin decision
-- must never be read from the author's JSON, even on a legacy row. Leave
-- old submissions intact and let an admin review them in the private queue.
CREATE TABLE app_private.feedback_reviews (
  feedback_id uuid PRIMARY KEY REFERENCES public.feedback(id) ON DELETE CASCADE,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL CHECK (status IN ('pending','approved','flagged','archived')),
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  notes text CHECK (char_length(notes) <= 2000)
);
CREATE INDEX feedback_reviews_actor_idx ON app_private.feedback_reviews(reviewed_by);
ALTER TABLE app_private.feedback_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_private.feedback_reviews FROM PUBLIC, anon, authenticated, service_role;

-- Both paths lock the feedback row first. Replaying an unchanged rating does
-- not clear its review. Editing any of the reviewed fields does.
CREATE FUNCTION app_private.clear_changed_feedback_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM app_private.feedback_reviews WHERE feedback_id = OLD.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.clear_changed_feedback_review()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.clear_changed_feedback_review() TO service_role;
CREATE TRIGGER feedback_reopen_on_edit AFTER UPDATE ON public.feedback
  FOR EACH ROW WHEN (
    (OLD.user_id, OLD.anonymous_id, OLD.section, OLD.email, OLD.title, OLD.feedback,
     OLD.purpose, OLD.rating, OLD.context_kind, OLD.context_id, OLD.project_request_id)
    IS DISTINCT FROM
    (NEW.user_id, NEW.anonymous_id, NEW.section, NEW.email, NEW.title, NEW.feedback,
     NEW.purpose, NEW.rating, NEW.context_kind, NEW.context_id, NEW.project_request_id)
  ) EXECUTE FUNCTION app_private.clear_changed_feedback_review();

-- Project ids, paths, referrers, internal notes and arbitrary metadata never
-- enter the queue response. The tuple version is a short-lived stale-page
-- check, never an identity or authorization credential.
CREATE VIEW app_private.feedback_review_targets WITH (security_invoker = true) AS
SELECT f.id, f.user_id, f.created_at, f.email, f.title, f.feedback, f.rating,
  CASE WHEN f.purpose = 'platform_experience' THEN 'experience'
       WHEN f.section IN ('issue','idea') THEN f.section ELSE 'other' END AS section,
  coalesce(r.status,'pending') AS status, r.reviewed_at,
  concat_ws(':',f.id,f.xmin,f.cmin,r.revision) AS version
FROM public.feedback AS f
LEFT JOIN app_private.feedback_reviews AS r ON r.feedback_id = f.id;
REVOKE ALL ON TABLE app_private.feedback_review_targets FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.admin_feedback_page(
  p_actor uuid, p_search text, p_type text, p_status text, p_order text, p_page integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  term text := lower(btrim(p_search));
  page_size CONSTANT integer := 25;
  result jsonb;
BEGIN
  IF p_actor IS NULL OR NOT (p_actor = ANY(public.admin_queue_notification_recipients(p_actor))) THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE='42501';
  END IF;
  IF term IS NULL OR char_length(p_search)>120 OR p_page IS NULL OR p_page<1
     OR p_type IS NULL OR p_type NOT IN ('all','idea','issue','experience','other')
     OR p_status IS NULL OR p_status NOT IN ('all','pending','approved','flagged','archived')
     OR p_order IS NULL OR p_order NOT IN ('pending_first','newest','oldest') THEN
    RAISE EXCEPTION 'Invalid feedback filters.' USING ERRCODE='22023';
  END IF;

  -- Carry just identity, time and status through filtering and sorting. The
  -- status strip and page share a snapshot, including a shrinking last page.
  WITH candidates AS MATERIALIZED (
    SELECT f.id, f.created_at, f.status
    FROM app_private.feedback_review_targets AS f
    LEFT JOIN public.profiles AS p ON term<>'' AND p.id=f.user_id
    WHERE (p_type='all' OR f.section=p_type) AND (term='' OR
      strpos(lower(concat_ws(' ', f.title, f.feedback, f.email, p.full_name, p.username)),term)>0)
  ), stats AS (
    SELECT count(*) AS total, count(*) FILTER (WHERE status='pending') AS pending,
      count(*) FILTER (WHERE status='approved') AS approved,
      count(*) FILTER (WHERE status='flagged') AS flagged,
      count(*) FILTER (WHERE status='archived') AS archived,
      count(*) FILTER (WHERE p_status='all' OR status=p_status) AS matched
    FROM candidates
  ), bounds AS (
    SELECT *, least(p_page, greatest(1,(matched+page_size-1)/page_size)) AS page FROM stats
  ), chosen AS (
    SELECT id, row_number() OVER (
      ORDER BY CASE WHEN p_order='pending_first' THEN
        CASE status WHEN 'pending' THEN 0 WHEN 'flagged' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END END,
        CASE WHEN p_order='oldest' THEN created_at END ASC NULLS LAST,
        CASE WHEN p_order<>'oldest' THEN created_at END DESC NULLS LAST, id DESC
    ) AS position FROM candidates WHERE p_status='all' OR status=p_status
    ORDER BY position LIMIT page_size OFFSET (SELECT (page-1)*page_size FROM bounds)
  )
  SELECT jsonb_build_object(
    'counts', to_jsonb(b) - 'page' - 'matched',
    'matched', b.matched, 'page', b.page, 'pageSize', page_size,
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'section', f.section, 'title', left(f.title,500),
        'feedback', left(f.feedback,8000), 'rating', f.rating,
        'truncated', char_length(f.title)>500 OR char_length(f.feedback)>8000,
        'email', left(f.email,320), 'created_at', f.created_at,
        'moderation_status', f.status, 'moderation_reviewed_at', f.reviewed_at,
        'version', p_actor::text || ':' || f.version,
        'profiles', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object(
          'full_name', left(p.full_name,200), 'username', left(p.username,100)) END
      ) ORDER BY c.position)
      FROM chosen AS c
      JOIN app_private.feedback_review_targets AS f ON f.id=c.id
      LEFT JOIN public.profiles AS p ON p.id=f.user_id
    ),'[]'::jsonb)
  ) INTO result FROM bounds AS b;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_feedback_page(uuid,text,text,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_feedback_page(uuid,text,text,text,text,integer) TO service_role;

CREATE FUNCTION public.review_platform_feedback(
  p_actor uuid, p_feedback_id uuid, p_version text, p_action text, p_notes text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  reviewed text;
  too_long boolean;
BEGIN
  IF p_actor IS NULL OR NOT (p_actor = ANY(public.admin_queue_notification_recipients(p_actor))) THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE='42501';
  END IF;
  IF p_feedback_id IS NULL OR p_version IS NULL OR char_length(p_version) NOT BETWEEN 1 AND 180
     OR p_action IS NULL OR p_action NOT IN ('pending','approved','flagged','archived','delete')
     OR char_length(p_notes)>2000 THEN
    RAISE EXCEPTION 'Invalid feedback decision.' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.feedback WHERE id=p_feedback_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'absent'; END IF;
  SELECT p_actor::text || ':' || f.version, char_length(f.title)>500 OR char_length(f.feedback)>8000
    INTO STRICT reviewed, too_long FROM app_private.feedback_review_targets AS f
    WHERE f.id=p_feedback_id;
  IF reviewed IS DISTINCT FROM p_version THEN RETURN 'changed'; END IF;
  IF p_action='approved' AND too_long THEN RETURN 'truncated'; END IF;
  IF p_action='delete' THEN
    DELETE FROM public.feedback WHERE id=p_feedback_id;
    IF NOT FOUND THEN RETURN 'absent'; END IF;
    RETURN 'deleted';
  END IF;
  -- Retain a new revision even for a reset to pending. A stale tab cannot
  -- approve the old pending version after an intervening decision and reset.
  INSERT INTO app_private.feedback_reviews AS r(feedback_id,status,reviewed_by,notes)
    VALUES (p_feedback_id,p_action,p_actor,nullif(btrim(p_notes),''))
  ON CONFLICT (feedback_id) DO UPDATE SET
    status=EXCLUDED.status, reviewed_by=EXCLUDED.reviewed_by, notes=EXCLUDED.notes,
    reviewed_at=EXCLUDED.reviewed_at, revision=EXCLUDED.revision;
  RETURN 'saved';
END;
$$;
REVOKE ALL ON FUNCTION public.review_platform_feedback(uuid,uuid,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.review_platform_feedback(uuid,uuid,text,text,text) TO service_role;

-- Match projects_select_authenticated when counting places. The earlier
-- projection predates the active-member and delegated-staff visibility rules.
CREATE OR REPLACE FUNCTION public.project_occupancy_for_visible_projects(
  p_project_ids uuid[],
  p_viewer_id uuid DEFAULT NULL,
  p_organization_id uuid DEFAULT NULL
)
RETURNS TABLE (
  project_id uuid,
  slots_filled bigint,
  slots_filled_by_schedule jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_project_ids IS NULL
    OR pg_catalog.cardinality(p_project_ids) > 100
    OR pg_catalog.array_ndims(p_project_ids) > 1 THEN
    RAISE EXCEPTION 'Project occupancy requires an array of at most 100 project IDs.'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.array_position(p_project_ids, NULL::uuid) IS NOT NULL THEN
    RAISE EXCEPTION 'Project occupancy IDs cannot be null.' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH visible AS MATERIALIZED (
    SELECT project.id
    FROM public.projects AS project
    WHERE project.id = ANY(p_project_ids)
      AND (
        -- Match project_discovery_read_model for the public feed.
        (p_organization_id IS NULL
          AND project.visibility = 'public'
          AND (project.workflow_status IS NULL OR project.workflow_status = 'published'))
        OR (
          p_organization_id IS NOT NULL
          AND project.organization_id = p_organization_id
          -- Match the existing projects SELECT policies. The server supplies
          -- the authenticated viewer, never an action argument from the browser.
          AND (
            (project.visibility IN ('public', 'unlisted')
              AND (project.workflow_status IS NULL OR project.workflow_status = 'published'))
            OR (p_viewer_id IS NOT NULL AND (
              project.creator_id = p_viewer_id
              OR EXISTS (
                SELECT 1 FROM public.organization_members AS member
                WHERE member.organization_id = project.organization_id
                  AND member.user_id = p_viewer_id
                  AND member.status = 'active'
                  AND (
                    member.role = 'admin'
                    OR (member.role = 'staff' AND project.can_be_managed_by_staff IS TRUE)
                    OR (
                      member.role IN ('admin', 'staff', 'member')
                      AND project.visibility = 'organization_only'
                      AND (project.workflow_status IS NULL OR project.workflow_status = 'published')
                    )
                  )
              )
            ))
          )
        )
      )
  ), schedule_counts AS (
    SELECT signup.project_id, signup.schedule_id, count(*) AS filled
    FROM public.project_signups AS signup
    JOIN visible ON visible.id = signup.project_id
    WHERE signup.status IN ('pending', 'approved', 'attended')
    GROUP BY signup.project_id, signup.schedule_id
  )
  SELECT visible.id,
    coalesce(sum(schedule_counts.filled), 0)::bigint,
    coalesce(
      jsonb_object_agg(schedule_counts.schedule_id, schedule_counts.filled)
        FILTER (WHERE schedule_counts.schedule_id IS NOT NULL AND schedule_counts.schedule_id <> ''),
      '{}'::jsonb
    )
  FROM visible
  LEFT JOIN schedule_counts ON schedule_counts.project_id = visible.id
  GROUP BY visible.id
  ORDER BY visible.id;
END;
$$;

REVOKE ALL ON FUNCTION public.project_occupancy_for_visible_projects(uuid[], uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.project_occupancy_for_visible_projects(uuid[], uuid, uuid)
  TO service_role;

-- Manual attendance is a live clock, separate from audited corrections.
-- The existing management lock serializes project changes and role removal.
CREATE FUNCTION public.record_organizer_attendance(
  p_actor_id uuid, p_project_id uuid, p_signup_id uuid, p_action text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  s public.project_signups%ROWTYPE;
  event public.projects%ROWTYPE;
  shift record;
  now_at timestamptz;
  recorded_at timestamptz;
  outcome text := 'recorded';
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('check_in', 'check_out') THEN
    RAISE EXCEPTION 'invalid organizer attendance action' USING ERRCODE='22023';
  END IF;
  PERFORM private.lock_paper_attendance_account(p_actor_id);
  PERFORM 1 FROM auth.users u WHERE u.id=p_actor_id AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) FOR SHARE;
  IF NOT FOUND OR NOT private.lock_attendance_management(p_project_id,p_actor_id) THEN
    RAISE EXCEPTION 'attendance access denied' USING ERRCODE='42501';
  END IF;
  SELECT * INTO STRICT event FROM public.projects WHERE id=p_project_id;
  SELECT * INTO s FROM public.project_signups
    WHERE id=p_signup_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance access denied' USING ERRCODE='42501';
  END IF;
  IF event.cancelled_at IS NOT NULL OR event.status='cancelled'
     OR coalesce(event.workflow_status,'published')<>'published'
     OR coalesce(event.verification_method,'') NOT IN ('manual','qr-code') THEN
    RETURN jsonb_build_object('outcome','project_closed');
  END IF;
  IF s.status NOT IN ('approved','attended')
    OR (s.user_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.anonymous_signups guest
      WHERE guest.id=s.anonymous_id AND guest.project_id=s.project_id AND guest.confirmed_at IS NOT NULL
    )) THEN
    RETURN jsonb_build_object('outcome','not_approved');
  END IF;

  recorded_at := CASE WHEN p_action='check_in' THEN s.check_in_time ELSE s.check_out_time END;
  IF recorded_at IS NOT NULL THEN
    outcome := 'already_recorded';
  ELSE
    IF s.attendance_revision<>0 OR (s.check_out_time IS NOT NULL AND s.check_in_time IS NULL) THEN
      RETURN jsonb_build_object('outcome','review');
    END IF;
    SELECT * INTO shift FROM private.project_attendance_slot_window(p_project_id,s.schedule_id);
    IF NOT FOUND OR shift.starts_at IS NULL OR shift.ends_at IS NULL THEN
      RETURN jsonb_build_object('outcome','review');
    END IF;
    now_at := clock_timestamp();
    IF p_action='check_in' THEN
      IF now_at < shift.starts_at - interval '2 hours' OR now_at >= shift.ends_at THEN
        RETURN jsonb_build_object('outcome','outside_window');
      END IF;
      recorded_at := now_at;
      UPDATE public.project_signups SET check_in_time=recorded_at, status='attended'
        WHERE id=s.id AND check_in_time IS NULL AND check_out_time IS NULL
        RETURNING check_in_time INTO STRICT recorded_at;
    ELSE
      IF s.check_in_time IS NULL THEN
        RETURN jsonb_build_object('outcome','missing_check_in');
      END IF;
      recorded_at := least(now_at,shift.ends_at);
      IF s.check_in_time>=recorded_at OR s.check_in_time<shift.starts_at - interval '2 hours' THEN
        RETURN jsonb_build_object('outcome','review');
      END IF;
      UPDATE public.project_signups SET check_out_time=recorded_at, status='attended'
        WHERE id=s.id AND check_out_time IS NULL AND check_in_time=s.check_in_time
        RETURNING check_out_time INTO STRICT recorded_at;
    END IF;
  END IF;
  RETURN jsonb_build_object('outcome',outcome,'signupId',s.id,'action',p_action,'recordedAt',recorded_at);
END;
$$;
REVOKE ALL ON FUNCTION public.record_organizer_attendance(uuid,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_organizer_attendance(uuid,uuid,uuid,text) TO service_role;

-- Compare the exact staff-link state an administrator reviewed. The existing
-- operation obtains the account, membership and organization locks and checks
-- active administration in this transaction, including the read-only path.
CREATE FUNCTION public.review_organization_staff_invite(
  p_actor uuid, p_organization uuid, p_operation text,
  p_version text DEFAULT NULL, p_expires_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  detail jsonb;
  issued_by uuid;
  version text;
  state text;
  changed boolean := false;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('get','generate','replace','revoke') THEN
    RAISE EXCEPTION 'Invalid staff link request.' USING ERRCODE='22023';
  END IF;
  LOOP
    detail := public.manage_organization_staff_invite(p_actor,p_organization,'get',30);
    -- A transient review of this row, never a durable id or an authorization
    -- credential. Include the issue time, actor and availability so a revoked
    -- issuer or a change of signed-in account invalidates the open dialog.
    SELECT o.staff_join_token_issued_by,
      concat_ws(':', p_actor, o.id, o.xmin::text, o.cmin::text,
        coalesce(extract(epoch FROM o.staff_join_token_created_at)::text,'none'))
      INTO STRICT issued_by,version FROM public.organizations o WHERE o.id=p_organization;
    state := CASE
      WHEN (detail->>'isExpired')::boolean THEN 'expired'
      WHEN NOT (detail->>'hasToken')::boolean THEN 'none'
      WHEN detail->>'expiresAt' IS NULL OR issued_by IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.organization_members m
        WHERE m.organization_id=p_organization AND m.user_id=issued_by
          AND m.role='admin' AND m.status='active'
      ) OR NOT app_private.account_deletion_actor_is_active(issued_by) THEN 'inactive'
      ELSE 'active'
    END;
    version := version || ':' || state;
    IF p_operation='get' OR changed THEN
      RETURN jsonb_build_object(
        'success',true, 'state',state, 'version',version,
        'token',CASE WHEN state='active' THEN detail->>'token' END,
        'createdAt',detail->>'createdAt', 'expiresAt',detail->>'expiresAt'
      );
    END IF;
    IF version IS DISTINCT FROM p_version
       OR (p_operation='generate' AND state='active')
       OR (p_operation='replace' AND state<>'active')
       OR (p_operation='revoke' AND state='none') THEN
      RAISE EXCEPTION 'Review the current staff link again.' USING ERRCODE='P0002';
    END IF;
    PERFORM public.manage_organization_staff_invite(
      p_actor, p_organization,
      CASE WHEN p_operation='revoke' THEN 'revoke' ELSE 'generate' END, p_expires_days
    );
    changed := true;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.review_organization_staff_invite(uuid,uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.review_organization_staff_invite(uuid,uuid,text,text,integer)
  TO service_role;

-- A public link grants a current preview only. Uploaded contact details,
-- receipts and past invitations stay private. Match a nonempty
-- header without casting untrusted input. An absent header grants no row.
ALTER POLICY "Anyone can read invitation by token"
ON public.organization_invitations
USING (
  status = 'pending' AND expires_at > statement_timestamp()
  AND token::text = lower(NULLIF(
    (SELECT current_setting('request.headers', true))::jsonb ->> 'x-invitation-token', ''
  ))
);
REVOKE SELECT ON TABLE public.organization_invitations FROM anon;
GRANT SELECT (id, organization_id, token, email, role, status, expires_at)
  ON TABLE public.organization_invitations TO anon;

-- Use the current confirmed identity, independent of editable profile data
-- and of any previous address in an unexpired access token.
CREATE FUNCTION private.is_invitation_recipient(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.email_confirmed_at IS NOT NULL
      AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
      AND lower(btrim(u.email)) = lower(btrim(p_email))
      AND nullif(btrim(u.email), '') IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION private.is_invitation_recipient(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_invitation_recipient(text) TO authenticated;

-- Contact import and delivery management require an active administrator.
-- A verified recipient can complete their own pending invitation and safely
-- retry a lost acceptance response, never list other recipients.
ALTER POLICY "Authenticated invitation visibility"
ON public.organization_invitations
USING (
  private.is_org_admin(organization_id)
  OR (
    token::text = lower(NULLIF(
      (SELECT current_setting('request.headers', true))::jsonb ->> 'x-invitation-token', ''
    ))
    AND ((status = 'pending' AND expires_at > statement_timestamp())
      OR (status = 'accepted' AND accepted_by = (SELECT auth.uid())))
    AND private.is_invitation_recipient(email)
  )
);

-- Retain the view's column contract for older clients. The sensitive fields
-- are no longer populated on this preview, including for signed-in callers.
CREATE OR REPLACE VIEW public.organization_invitation_acceptance_read_model
WITH (security_invoker = true)
AS
SELECT oi.id, oi.organization_id, oi.token, oi.email, oi.role, oi.status,
  oi.expires_at, NULL::text AS invited_full_name, NULL::text AS invited_phone,
  NULL::jsonb AS invited_profile_data, o.name AS organization_name,
  o.username AS organization_username, o.logo_url AS organization_logo_url
FROM public.organization_invitations oi
JOIN public.organizations o ON o.id = oi.organization_id;

-- Preserve every previous grant-catalog entry except the seven-column anonymous preview.
CREATE OR REPLACE FUNCTION app_private.client_relation_grant_catalog()
RETURNS TABLE (
  relation_name text,
  role_name text,
  privilege text,
  columns text[]
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT *
  FROM (
    VALUES
      ('account_data_export_jobs'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('anonymous_signups'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('anonymous_signups'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('anonymous_signups'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('anonymous_signups'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('certificate_verification_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('certificate_verification_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('certificates'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('certificates'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('certificates'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('certificates'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('content_flags'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('content_flags'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('content_flags'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('content_reports'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('feedback'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('feedback'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('feedback'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('feedback'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('notification_settings'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('notification_settings'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('notification_settings'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('notification_settings'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('notifications'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('notifications'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('notifications'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_calendar_events'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('organization_calendar_events'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('organization_calendar_events'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_calendar_events'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_contact_import_jobs'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('organization_contact_import_jobs'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('organization_contact_import_jobs'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_contact_import_jobs'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_contact_import_rows'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('organization_contact_import_rows'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('organization_contact_import_rows'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_contact_import_rows'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_invitation_acceptance_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('organization_invitation_acceptance_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_invitations'::text, 'anon'::text, 'SELECT'::text, ARRAY['id','organization_id','token','email','role','status','expires_at']::text[]),
      ('organization_invitations'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('organization_invitations'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_invitations'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_members'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('organization_members'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_members'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_plugin_access'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_plugin_entitlements'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_plugin_feature_flags'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_plugin_installs'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_plugin_routes'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('organization_plugin_routes'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('organization_plugin_routes'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_plugin_routes'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('organization_public_member_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('organization_public_member_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organization_public_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('organization_public_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('organizations'::text, 'anon'::text, 'SELECT'::text, ARRAY['allowed_email_domains', 'created_at', 'description', 'id', 'logo_url', 'name', 'show_members_publicly', 'type', 'username', 'verified', 'website']::text[]),
      ('organizations'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('organizations'::text, 'authenticated'::text, 'INSERT'::text, ARRAY['allowed_email_domains', 'auto_join_domain', 'created_at', 'created_by', 'description', 'id', 'join_code', 'logo_url', 'name', 'setup_checklist_dismissed_at', 'show_members_publicly', 'staff_join_token', 'staff_join_token_created_at', 'staff_join_token_expires_at', 'type', 'username', 'verified', 'website']::text[]),
      ('organizations'::text, 'authenticated'::text, 'SELECT'::text, ARRAY['allowed_email_domains', 'created_at', 'description', 'id', 'logo_url', 'name', 'setup_checklist_dismissed_at', 'show_members_publicly', 'type', 'username', 'verified', 'website']::text[]),
      ('organizations'::text, 'authenticated'::text, 'UPDATE'::text, ARRAY['allowed_email_domains', 'auto_join_domain', 'created_at', 'created_by', 'description', 'id', 'join_code', 'logo_url', 'name', 'setup_checklist_dismissed_at', 'show_members_publicly', 'staff_join_token', 'staff_join_token_created_at', 'staff_join_token_expires_at', 'type', 'username', 'verified', 'website']::text[]),
      ('plugin_audit_logs'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('plugin_runtime_contracts'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('plugin_versions'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('plugins'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('profiles'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('profiles'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('profiles'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('profiles'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('project_discovery_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('project_discovery_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_drafts'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('project_drafts'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('project_drafts'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_drafts'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('project_feedback'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('project_feedback'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_feedback'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('project_paper_roster_entries'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_paper_scan_batches'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_paper_scan_images'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_paper_scan_rows'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_signups'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('project_signups'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('projects'::text, 'anon'::text, 'SELECT'::text, ARRAY['can_be_managed_by_staff', 'cancellation_reason', 'cancellation_tenant_id', 'cancelled_at', 'cover_image_url', 'created_at', 'creation_idempotency_key', 'creator_calendar_event_id', 'creator_id', 'creator_synced_at', 'description', 'documents', 'enable_volunteer_comments', 'event_type', 'id', 'location', 'location_data', 'organization_id', 'pause_signups', 'project_timezone', 'published', 'recurrence_generation_id', 'recurrence_occurrence_date', 'recurrence_parent_id', 'recurrence_rule', 'recurrence_sequence', 'require_login', 'restrict_to_org_domains', 'schedule', 'session_id', 'show_attendees_publicly', 'signup_form_schema', 'status', 'title', 'verification_method', 'visibility', 'waiver_allow_upload', 'waiver_definition_id', 'waiver_disable_esignature', 'waiver_pdf_storage_path', 'waiver_pdf_url', 'waiver_required', 'workflow_status']::text[]),
      ('projects'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('projects'::text, 'authenticated'::text, 'INSERT'::text, ARRAY['can_be_managed_by_staff', 'cancellation_reason', 'cancellation_tenant_id', 'cancelled_at', 'cover_image_url', 'created_at', 'creation_idempotency_key', 'creator_calendar_event_id', 'creator_id', 'creator_synced_at', 'description', 'documents', 'enable_volunteer_comments', 'event_type', 'id', 'location', 'location_data', 'organization_id', 'pause_signups', 'project_timezone', 'published', 'recurrence_generation_id', 'recurrence_occurrence_date', 'recurrence_parent_id', 'recurrence_rule', 'recurrence_sequence', 'require_login', 'restrict_to_org_domains', 'schedule', 'session_id', 'show_attendees_publicly', 'signup_form_schema', 'status', 'title', 'verification_method', 'visibility', 'waiver_allow_upload', 'waiver_definition_id', 'waiver_disable_esignature', 'waiver_pdf_storage_path', 'waiver_pdf_url', 'waiver_required', 'workflow_status']::text[]),
      ('projects'::text, 'authenticated'::text, 'SELECT'::text, ARRAY['can_be_managed_by_staff', 'cancellation_reason', 'cancellation_tenant_id', 'cancelled_at', 'cover_image_url', 'created_at', 'creation_idempotency_key', 'creator_calendar_event_id', 'creator_id', 'creator_synced_at', 'description', 'documents', 'enable_volunteer_comments', 'event_type', 'id', 'location', 'location_data', 'organization_id', 'pause_signups', 'project_timezone', 'published', 'recurrence_generation_id', 'recurrence_occurrence_date', 'recurrence_parent_id', 'recurrence_rule', 'recurrence_sequence', 'require_login', 'restrict_to_org_domains', 'schedule', 'session_id', 'show_attendees_publicly', 'signup_form_schema', 'status', 'title', 'verification_method', 'visibility', 'waiver_allow_upload', 'waiver_definition_id', 'waiver_disable_esignature', 'waiver_pdf_storage_path', 'waiver_pdf_url', 'waiver_required', 'workflow_status']::text[]),
      ('projects'::text, 'authenticated'::text, 'UPDATE'::text, ARRAY['can_be_managed_by_staff', 'cancellation_reason', 'cancellation_tenant_id', 'cancelled_at', 'cover_image_url', 'created_at', 'creation_idempotency_key', 'creator_calendar_event_id', 'creator_id', 'creator_synced_at', 'description', 'documents', 'enable_volunteer_comments', 'event_type', 'id', 'location', 'location_data', 'organization_id', 'pause_signups', 'project_timezone', 'published', 'recurrence_generation_id', 'recurrence_occurrence_date', 'recurrence_parent_id', 'recurrence_rule', 'recurrence_sequence', 'require_login', 'restrict_to_org_domains', 'schedule', 'session_id', 'show_attendees_publicly', 'signup_form_schema', 'status', 'title', 'verification_method', 'visibility', 'waiver_allow_upload', 'waiver_definition_id', 'waiver_disable_esignature', 'waiver_pdf_storage_path', 'waiver_pdf_url', 'waiver_required', 'workflow_status']::text[]),
      ('public_profile_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('public_profile_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('system_banners'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('trusted_member'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('trusted_member'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('trusted_member'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('trusted_member'::text, 'authenticated'::text, 'UPDATE'::text, NULL),
      ('user_certificate_read_model'::text, 'anon'::text, 'SELECT'::text, NULL),
      ('user_certificate_read_model'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('user_emails'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('user_emails'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('user_plugin_display_preferences'::text, 'authenticated'::text, 'DELETE'::text, NULL),
      ('user_plugin_display_preferences'::text, 'authenticated'::text, 'INSERT'::text, NULL),
      ('user_plugin_display_preferences'::text, 'authenticated'::text, 'SELECT'::text, NULL),
      ('user_plugin_display_preferences'::text, 'authenticated'::text, 'UPDATE'::text, NULL)
  ) AS catalog(relation_name, role_name, privilege, columns);
$$;

REVOKE ALL ON FUNCTION app_private.client_relation_grant_catalog()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.client_relation_grant_catalog()
  TO service_role;

-- An email link opens a review. Lock the same guest row as token replacement
-- before checking the selections, then let the existing transaction recheck
-- the pending IDs, evidence and available capacity under its slot locks.
CREATE OR REPLACE FUNCTION public.confirm_reviewed_guest_signup(
  p_anonymous_id uuid,
  p_access_token uuid,
  p_project_id uuid,
  p_reviewed_slots jsonb,
  p_checked_signup_ids uuid[],
  p_checked_waiver_signup_ids uuid[],
  p_checked_signature_ids uuid[]
)
RETURNS TABLE (
  outcome text,
  approved_count integer,
  blocked_project_id uuid,
  blocked_schedule_id text
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_guest_confirmed boolean;
  v_pending jsonb;
  v_signup_ids uuid[];
  v_project_matches boolean;
BEGIN
  approved_count := 0;

  SELECT guest.confirmed_at IS NOT NULL INTO v_guest_confirmed
  FROM public.anonymous_signups AS guest
  WHERE guest.id = p_anonymous_id
    AND guest.token = p_access_token
    AND guest.project_id = p_project_id
    AND guest.linked_user_id IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    outcome := 'invalid_link';
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT jsonb_object_agg(s.id::text, s.schedule_id),
         array_agg(s.id ORDER BY s.id),
         bool_and(s.project_id IS NOT DISTINCT FROM p_project_id)
    INTO v_pending, v_signup_ids, v_project_matches
  FROM public.project_signups AS s
  WHERE s.anonymous_id = p_anonymous_id AND s.status = 'pending';

  IF v_pending IS NULL AND v_guest_confirmed THEN
    outcome := 'already_confirmed';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_pending IS NULL OR v_project_matches IS NOT TRUE
    OR v_pending IS DISTINCT FROM p_reviewed_slots
    OR v_signup_ids IS DISTINCT FROM p_checked_signup_ids
    OR cardinality(v_signup_ids) > 200
  THEN
    outcome := 'pending_signups_changed';
    RETURN NEXT;
    RETURN;
  END IF;

  RETURN QUERY SELECT checked.outcome, checked.approved_count,
                      checked.blocked_project_id, checked.blocked_schedule_id
  FROM public.confirm_anonymous_signup_with_capacity_checked(
    p_anonymous_id, p_checked_signup_ids, p_checked_waiver_signup_ids, p_checked_signature_ids
  ) AS checked;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_reviewed_guest_signup(uuid,uuid,uuid,jsonb,uuid[],uuid[],uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_reviewed_guest_signup(uuid,uuid,uuid,jsonb,uuid[],uuid[],uuid[])
  TO service_role;

COMMIT;

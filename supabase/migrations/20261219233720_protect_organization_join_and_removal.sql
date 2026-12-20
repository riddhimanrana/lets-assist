-- Bind a confirmed code to the school the user saw, and enforce active
-- administrator coverage inside the existing membership transaction.
BEGIN;

CREATE FUNCTION public.join_reviewed_organization_with_code(
  p_user_id uuid, p_join_code text, p_organization_id uuid
)
RETURNS TABLE (organization_id uuid, organization_username text, join_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL OR p_organization_id IS NULL OR p_join_code IS NULL
     OR p_join_code !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('lets-assist-account-write:' || p_user_id::text, 0)
  );
  IF NOT app_private.account_deletion_actor_is_active(p_user_id) THEN
    RAISE EXCEPTION 'account unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('lets-assist-org-membership:' || p_organization_id::text, 0)
  );
  -- Keep the row locked until the original join (including suppression
  -- clearing and invitation reconciliation) commits. Codes are unique.
  PERFORM 1 FROM public.organizations AS org
    WHERE org.id = p_organization_id AND org.join_code = p_join_code
    FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT * FROM public.join_organization_with_code(p_user_id, p_join_code);
END;
$$;
REVOKE ALL ON FUNCTION public.join_reviewed_organization_with_code(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_reviewed_organization_with_code(uuid, text, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.remove_organization_member_with_autojoin_suppression(
  p_organization_id uuid, p_membership_id uuid, p_removed_by uuid
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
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
    hashtextextended('lets-assist-account-write:' || p_removed_by::text, 0)
  );
  IF NOT app_private.account_deletion_actor_is_active(p_removed_by) THEN
    RAISE EXCEPTION 'account unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('lets-assist-org-membership:' || p_organization_id::text, 0)
  );
  SELECT members.user_id, members.role::text
  INTO v_target_user_id, v_target_role
  FROM public.organization_members AS members
  WHERE members.id = p_membership_id AND members.organization_id = p_organization_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  IF p_removed_by <> v_target_user_id THEN
    SELECT members.role::text INTO v_actor_role
    FROM public.organization_members AS members
    WHERE members.organization_id = p_organization_id
      AND members.user_id = p_removed_by AND members.status = 'active'
    FOR SHARE;
    IF NOT FOUND OR (v_actor_role = 'admin'
        OR (v_actor_role = 'staff' AND v_target_role = 'member')) IS NOT TRUE THEN
      RAISE EXCEPTION 'not authorized to remove this organization member'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Use the same active, non-deleting backup rule as role changes.
  IF v_target_role = 'admin' AND NOT private.organization_has_other_active_admin(
    p_organization_id, p_membership_id
  ) THEN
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
REVOKE ALL ON FUNCTION public.remove_organization_member_with_autojoin_suppression(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remove_organization_member_with_autojoin_suppression(uuid, uuid, uuid)
  TO service_role;

-- A test session can settle after the UTC month rolls over. Return the
-- frozen member and plugin subtotals without any Stripe or account identifiers.
CREATE FUNCTION public.organization_test_checkout_history(p_actor uuid, p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = p_org AND m.user_id = p_actor
      AND m.status = 'active' AND m.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Organization billing access denied' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'period', c.period, 'state', c.state,
      'activeMembers', c.quote->'activeMembers',
      'membershipCents', c.quote->'membershipCents',
      'pluginCents', c.quote->'pluginCents',
      'subtotalCents', c.quote->'subtotalCents'
    ) ORDER BY c.period DESC), '[]'::jsonb)
    FROM (
      SELECT period, state, quote FROM private.organization_test_checkouts
      WHERE organization_id = p_org AND state <> 'expired' AND session_id IS NOT NULL
      ORDER BY period DESC LIMIT 12
    ) c
  );
END;
$$;
REVOKE ALL ON FUNCTION public.organization_test_checkout_history(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.organization_test_checkout_history(uuid, uuid)
  TO service_role;

COMMIT;

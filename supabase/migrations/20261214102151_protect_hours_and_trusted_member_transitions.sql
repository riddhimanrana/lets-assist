BEGIN;

-- Preserve the exact claim response understood by the previous Production
-- worker during promotion and any application rollback. Both entry points
-- claim through the same classifier, locks, attempt counts and cooldown.
ALTER FUNCTION public.claim_due_hours_publications(timestamptz,integer)
  RENAME TO claim_due_hours_publications_v2;
REVOKE ALL ON FUNCTION public.claim_due_hours_publications_v2(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_hours_publications_v2(timestamptz,integer) TO service_role;

CREATE FUNCTION public.claim_due_hours_publications(p_approved_from timestamptz,p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  result := public.claim_due_hours_publications_v2(p_approved_from,p_limit);
  IF jsonb_typeof(result->'heldSessions') = 'object' THEN
    RETURN result #- '{heldSessions,outsideSchedule}';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_due_hours_publications(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_hours_publications(timestamptz,integer) TO service_role;

-- A manual grant must never overwrite an application or decision racing
-- the administrator. Derive identity fields at the source. A single insert
-- owns the profile trigger and the in-app notification in this transaction.
CREATE FUNCTION public.grant_trusted_membership(p_actor_id uuid, p_user_id uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app_private.require_queue_admin(p_actor_id);
  IF NOT app_private.account_deletion_actor_is_active(p_user_id) OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Member unavailable.' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.trusted_member(id,user_id,email,name,reason,status)
  SELECT u.id, u.id, u.email, coalesce(nullif(btrim(p.full_name),''),nullif(p.username,''),u.email),
    'Added manually by Admin', true
  FROM auth.users u JOIN public.profiles p ON p.id = u.id WHERE u.id = p_user_id
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.trusted_member WHERE user_id = p_user_id) THEN
      RETURN 'exists';
    END IF;
    RAISE EXCEPTION 'Member unavailable.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND trusted_member) THEN
    RAISE EXCEPTION 'Member profile did not synchronize.' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.notifications(user_id,title,body,type,severity,action_url,displayed,read)
  VALUES (p_user_id,'You are now a Trusted Member! 🎉',
    'An admin has granted you trusted member status. You can now create projects and organizations.',
    'general','success','/trusted-member',false,false);
  RETURN 'added';
END;
$$;
REVOKE ALL ON FUNCTION public.grant_trusted_membership(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.grant_trusted_membership(uuid,uuid) TO service_role;

COMMIT;

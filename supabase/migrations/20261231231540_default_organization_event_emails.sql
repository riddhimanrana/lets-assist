BEGIN;

-- Membership, confirmed attendance and reviewed imports define the audience.
-- Each mailbox stays eligible until it opts out or another delivery rule blocks it.
CREATE OR REPLACE FUNCTION app_private.outreach_recipients(p_org uuid,p_project uuid,p_audience text[],p_email text DEFAULT NULL)
RETURNS TABLE(email text) LANGUAGE sql STABLE SET search_path='' AS $$
  WITH target AS (SELECT * FROM app_private.outreach_projects WHERE id=p_project AND organization_id=p_org),
  attendees AS (
    SELECT s.user_id,s.anonymous_id,s.project_id FROM public.project_signups s
    JOIN public.projects previous ON previous.id=s.project_id AND previous.organization_id=p_org
    WHERE 'attendees'=ANY(p_audience) AND s.status='attended' AND s.project_id<>p_project
      AND (p_email IS NULL
        OR s.user_id IN (SELECT u.id FROM auth.users u WHERE lower(btrim(u.email))=p_email)
        OR s.anonymous_id IN (SELECT g.id FROM public.anonymous_signups g WHERE lower(btrim(g.email))=p_email))
      AND previous.cancelled_at IS NULL AND previous.status IS DISTINCT FROM 'cancelled'
      AND (s.check_in_time<=now() OR EXISTS (SELECT 1 FROM private.project_attendance_slot_window(s.project_id,s.schedule_id) w WHERE w.ends_at<=now())
        OR EXISTS (SELECT 1 FROM private.project_status_schedule_window(previous.event_type,previous.schedule,previous.project_timezone) w WHERE w.ends_at<=now()))
  ), candidates AS (
    SELECT lower(btrim(u.email)) AS email FROM auth.users u
    JOIN public.organization_members m ON m.user_id=u.id
    WHERE 'members'=ANY(p_audience) AND m.organization_id=p_org AND m.status='active' AND u.email_confirmed_at IS NOT NULL
    UNION
    SELECT lower(btrim(u.email)) FROM attendees a JOIN auth.users u ON u.id=a.user_id WHERE u.email_confirmed_at IS NOT NULL
    UNION
    SELECT lower(btrim(g.email)) FROM attendees a JOIN public.anonymous_signups g ON g.id=a.anonymous_id AND g.project_id=a.project_id
    WHERE g.confirmed_at IS NOT NULL AND g.email_opt_out_at IS NULL AND g.linked_user_id IS NULL
    UNION
    SELECT c.email FROM app_private.outreach_contacts c WHERE c.organization_id=p_org AND 'contacts'=ANY(p_audience)
  )
  SELECT c.email FROM candidates c CROSS JOIN target t
  WHERE (p_email IS NULL OR c.email=p_email)
    AND length(c.email)<=254 AND c.email ~ '^[^@[:space:][:cntrl:]<>,;]+@[^@[:space:][:cntrl:]<>,;]+[.][^@[:space:][:cntrl:]<>,;]+$'
    AND NOT EXISTS (SELECT 1 FROM app_private.outreach_suppressions s WHERE s.organization_id=p_org AND s.email=c.email)
    AND NOT EXISTS (SELECT 1 FROM private.anonymous_feedback_email_preferences f WHERE f.normalized_email=c.email)
    -- An import or guest signup cannot override any verified owner's account preferences.
    AND NOT EXISTS (
      SELECT 1 FROM (
        SELECT u.id AS owner_id,lower(u.email) AS address FROM auth.users u
        UNION ALL
        SELECT e.user_id,e.email FROM public.user_emails e WHERE e.verified_at IS NOT NULL
      ) owners JOIN auth.users u ON u.id=owners.owner_id LEFT JOIN public.notification_settings n ON n.user_id=u.id
      WHERE owners.address=c.email
        AND (n.email_notifications IS FALSE OR n.project_updates IS FALSE OR u.deleted_at IS NOT NULL OR u.banned_until>now()
             OR NOT app_private.account_deletion_actor_is_active(u.id))
    )
    AND (t.visibility<>'organization_only' OR EXISTS (
      SELECT 1 FROM public.organization_members m JOIN auth.users u ON u.id=m.user_id
      WHERE m.organization_id=p_org AND m.status='active' AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=c.email))
    AND (t.restrict_to_org_domains IS NOT TRUE OR coalesce(cardinality(t.allowed_email_domains),0)=0 OR
      split_part(c.email,'@',2)=ANY(t.allowed_email_domains) OR EXISTS (
        SELECT 1 FROM auth.users u JOIN public.user_emails e ON e.user_id=u.id AND e.verified_at IS NOT NULL
        WHERE lower(u.email)=c.email AND split_part(e.email,'@',2)=ANY(t.allowed_email_domains)))
$$;
REVOKE ALL ON FUNCTION app_private.outreach_recipients(uuid,uuid,text[],text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app_private.outreach_recipients(uuid,uuid,text[],text) TO postgres;

-- A principal can change only their own confirmed primary mailbox. A retry
-- reads current state without replaying an old choice over a subsequent opt-out.
CREATE OR REPLACE FUNCTION public.my_organization_outreach_preference(p_org uuid,p_actor uuid,p_subscribed boolean,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mailbox text; prior boolean; blocked text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-account-write:'||p_actor::text,0));
  SELECT lower(btrim(u.email)) INTO mailbox FROM auth.users u
    WHERE u.id=p_actor AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
      AND app_private.account_deletion_actor_is_active(u.id) FOR SHARE;
  IF mailbox IS NULL OR NOT EXISTS (SELECT 1 FROM public.organizations WHERE id=p_org) THEN
    RAISE EXCEPTION 'verified_account_required' USING ERRCODE='42501'; END IF;
  IF p_subscribed IS NOT NULL THEN
    IF p_request IS NULL THEN RAISE EXCEPTION 'request_id_required' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('outreach-preference:'||p_org::text||':'||mailbox,0));
    SELECT subscribed INTO prior FROM app_private.outreach_preference_receipts
      WHERE organization_id=p_org AND user_id=p_actor AND request_id=p_request;
    IF FOUND AND prior<>p_subscribed THEN RAISE EXCEPTION 'request_changed' USING ERRCODE='22023';
    ELSIF NOT FOUND THEN
      IF p_subscribed THEN
        DELETE FROM app_private.outreach_suppressions WHERE organization_id=p_org AND email=mailbox AND reason='unsubscribe';
        IF EXISTS (SELECT 1 FROM app_private.outreach_suppressions WHERE organization_id=p_org AND email=mailbox) THEN
          RAISE EXCEPTION 'address_suppressed' USING ERRCODE='22023'; END IF;
      ELSE
        INSERT INTO app_private.outreach_suppressions (organization_id,email,reason) VALUES(p_org,mailbox,'unsubscribe') ON CONFLICT DO NOTHING;
      END IF;
      INSERT INTO app_private.outreach_preferences(organization_id,user_id,email,subscribed) VALUES(p_org,p_actor,mailbox,p_subscribed)
        ON CONFLICT (organization_id,user_id) DO UPDATE SET email=EXCLUDED.email,subscribed=EXCLUDED.subscribed,updated_at=now();
      INSERT INTO app_private.outreach_preference_receipts(organization_id,user_id,request_id,subscribed) VALUES(p_org,p_actor,p_request,p_subscribed);
    END IF;
  END IF;
  SELECT reason INTO blocked FROM app_private.outreach_suppressions WHERE organization_id=p_org AND email=mailbox;
  RETURN jsonb_build_object('subscribed',blocked IS NULL,'canSubscribe',blocked IS NULL OR blocked='unsubscribe');
END;
$$;
REVOKE ALL ON FUNCTION public.my_organization_outreach_preference(uuid,uuid,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_organization_outreach_preference(uuid,uuid,boolean,uuid) TO service_role;

COMMIT;

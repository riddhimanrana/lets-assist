-- Organization-admin event announcements, reviewed contact imports and private delivery receipts.
BEGIN;

CREATE TABLE app_private.outreach_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  digest text NOT NULL,
  emails text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  imported_count integer,
  UNIQUE (organization_id, actor_id, digest),
  UNIQUE (id, organization_id)
);
CREATE TABLE app_private.outreach_contacts (
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  email text NOT NULL,
  consent_import_id uuid NOT NULL,
  FOREIGN KEY (consent_import_id, organization_id) REFERENCES app_private.outreach_imports(id,organization_id) ON DELETE CASCADE,
  PRIMARY KEY (organization_id, email)
);
CREATE TABLE app_private.outreach_suppressions (
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  email text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,email)
);
CREATE TABLE app_private.outreach_preferences (
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  email text NOT NULL,
  subscribed boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,user_id)
);
CREATE INDEX outreach_personal_consent ON app_private.outreach_preferences(organization_id,email) WHERE subscribed;
CREATE TABLE app_private.outreach_preference_receipts (
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  request_id uuid NOT NULL,
  subscribed boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,user_id,request_id)
);
ALTER TABLE app_private.outreach_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.outreach_preference_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.outreach_preferences,app_private.outreach_preference_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE app_private.outreach_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects ON DELETE SET NULL,
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  audience text[] NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  draft_emails text[] NOT NULL,
  recipient_count integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  queued_count integer,
  UNIQUE (organization_id, actor_id, request_id),
  UNIQUE (id, organization_id)
);
CREATE INDEX outreach_campaign_history ON app_private.outreach_campaigns (organization_id,created_at DESC);
CREATE TABLE app_private.outreach_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  email text NOT NULL,
  unsubscribe_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','sending','accepted','delivered','suppressed','failed','unknown')),
  attempts integer NOT NULL DEFAULT 0,
  claim_id uuid,
  next_at timestamptz NOT NULL DEFAULT now(),
  provider_id text UNIQUE,
  outcome_code text,
  FOREIGN KEY (campaign_id,organization_id) REFERENCES app_private.outreach_campaigns (id,organization_id) ON DELETE CASCADE,
  UNIQUE (organization_id,project_id,email)
);
CREATE INDEX outreach_due ON app_private.outreach_deliveries (next_at,id) WHERE state IN ('queued','sending');
CREATE INDEX outreach_campaign_stats ON app_private.outreach_deliveries (campaign_id,state);
CREATE TABLE app_private.outreach_receipts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  delivery_id uuid NOT NULL REFERENCES app_private.outreach_deliveries ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL,
  detail text,
  webhook_id text UNIQUE
);
CREATE INDEX outreach_receipts_delivery ON app_private.outreach_receipts(delivery_id);
ALTER TABLE app_private.outreach_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.outreach_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.outreach_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.outreach_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.outreach_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.outreach_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.outreach_imports, app_private.outreach_contacts, app_private.outreach_suppressions,
  app_private.outreach_campaigns, app_private.outreach_deliveries, app_private.outreach_receipts
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION app_private.outreach_active_admin(p_org uuid, p_actor uuid)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members m JOIN auth.users u ON u.id=m.user_id
    WHERE m.organization_id=p_org AND m.user_id=p_actor AND m.status='active' AND m.role='admin'
      AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
      AND app_private.account_deletion_actor_is_active(p_actor)
    FOR SHARE OF m
  );
$$;
REVOKE ALL ON FUNCTION app_private.outreach_active_admin(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app_private.outreach_active_admin(uuid,uuid) TO postgres;

-- An event must still have an open, published signup page. Unlisted links may be
-- explicitly shared, while organization-only access is checked per mailbox below.
CREATE VIEW app_private.outreach_projects AS
SELECT p.id,p.organization_id,p.title,p.visibility,p.restrict_to_org_domains,
  regexp_split_to_array(nullif(trim(both ' ' from translate(lower(o.allowed_email_domains),'[]{}"', '')), ''), '[,;[:space:]]+') AS allowed_email_domains
FROM public.projects p JOIN public.organizations o ON o.id=p.organization_id
WHERE coalesce(p.workflow_status,'published')='published' AND p.visibility IN ('public','unlisted','organization_only')
  AND p.cancelled_at IS NULL AND p.status IN ('upcoming','in-progress') AND NOT p.pause_signups
  AND EXISTS (SELECT 1 FROM private.project_status_schedule_window(p.event_type,p.schedule,p.project_timezone) w
              WHERE w.ends_at>now())
  AND NOT app_private.project_calendar_deletion_pending(p.id);
REVOKE ALL ON app_private.outreach_projects FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION app_private.outreach_recipients(p_org uuid,p_project uuid,p_audience text[],p_email text DEFAULT NULL)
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
    AND (EXISTS (SELECT 1 FROM app_private.outreach_contacts permission WHERE permission.organization_id=p_org AND permission.email=c.email)
      OR EXISTS (SELECT 1 FROM app_private.outreach_preferences pref JOIN auth.users owner ON owner.id=pref.user_id
        WHERE pref.organization_id=p_org AND pref.email=c.email AND pref.subscribed AND lower(owner.email)=c.email AND owner.email_confirmed_at IS NOT NULL))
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
CREATE FUNCTION public.my_organization_outreach_preference(p_org uuid,p_actor uuid,p_subscribed boolean,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mailbox text; prior boolean; blocked text; opted_in boolean;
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
  SELECT EXISTS (SELECT 1 FROM app_private.outreach_preferences WHERE organization_id=p_org AND user_id=p_actor AND email=mailbox AND subscribed)
    OR EXISTS (SELECT 1 FROM app_private.outreach_contacts WHERE organization_id=p_org AND email=mailbox) INTO opted_in;
  RETURN jsonb_build_object('subscribed',blocked IS NULL AND opted_in,'canSubscribe',blocked IS NULL OR blocked='unsubscribe');
END;
$$;
REVOKE ALL ON FUNCTION public.my_organization_outreach_preference(uuid,uuid,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_organization_outreach_preference(uuid,uuid,boolean,uuid) TO service_role;

CREATE FUNCTION public.manage_organization_outreach_import(p_org uuid,p_actor uuid,p_emails text[],p_import uuid,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE batch app_private.outreach_imports; normalized text[]; inserted integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-account-write:'||p_actor::text,0));
  IF NOT app_private.outreach_active_admin(p_org,p_actor) THEN RAISE EXCEPTION 'outreach_admin_required' USING ERRCODE='42501'; END IF;
  IF p_import IS NULL THEN
    IF coalesce(cardinality(p_emails),0) NOT BETWEEN 1 AND 2000 OR EXISTS (
      SELECT 1 FROM unnest(p_emails) e WHERE e IS NULL OR length(e)>254 OR lower(btrim(e))<>e OR
        e !~ '^[^@[:space:][:cntrl:]<>,;]+@[^@[:space:][:cntrl:]<>,;]+[.][^@[:space:][:cntrl:]<>,;]+$'
    ) THEN RAISE EXCEPTION 'invalid_contacts' USING ERRCODE='22023'; END IF;
    SELECT array_agg(DISTINCT e ORDER BY e) INTO normalized FROM unnest(p_emails) e;
    DELETE FROM app_private.outreach_imports WHERE organization_id=p_org AND actor_id=p_actor AND confirmed_at IS NULL AND created_at<now()-interval '1 day';
    INSERT INTO app_private.outreach_imports (organization_id,actor_id,emails,digest)
      VALUES(p_org,p_actor,normalized,encode(extensions.digest(array_to_string(normalized,chr(10)),'sha256'),'hex'))
      ON CONFLICT (organization_id,actor_id,digest) DO UPDATE SET digest=EXCLUDED.digest RETURNING * INTO batch;
    RETURN jsonb_build_object('importId',batch.id);
  END IF;
  SELECT * INTO batch FROM app_private.outreach_imports WHERE id=p_import AND organization_id=p_org AND actor_id=p_actor FOR UPDATE;
  IF NOT FOUND OR p_consent IS NOT TRUE THEN RAISE EXCEPTION 'import_confirmation_required' USING ERRCODE='22023'; END IF;
  IF batch.confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('importedCount',batch.imported_count); END IF;
  IF batch.created_at<now()-interval '1 day' THEN RAISE EXCEPTION 'import_expired' USING ERRCODE='22023'; END IF;
  INSERT INTO app_private.outreach_contacts (organization_id,email,consent_import_id)
    SELECT p_org,e,batch.id FROM unnest(batch.emails) e
    WHERE NOT EXISTS (SELECT 1 FROM app_private.outreach_suppressions s WHERE s.organization_id=p_org AND s.email=e)
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted=ROW_COUNT;
  UPDATE app_private.outreach_imports SET confirmed_at=now(),emails='{}',imported_count=inserted WHERE id=batch.id;
  RETURN jsonb_build_object('importedCount',inserted);
END;
$$;
REVOKE ALL ON FUNCTION public.manage_organization_outreach_import(uuid,uuid,text[],uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.manage_organization_outreach_import(uuid,uuid,text[],uuid,boolean) TO service_role;

CREATE FUNCTION public.manage_organization_outreach_campaign(p_org uuid,p_actor uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c app_private.outreach_campaigns; project uuid; target_title text; audiences text[]; emails text[];
  subject_line text; message_body text; request_key uuid; queued integer; result jsonb; search_text text; page_index integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-account-write:'||p_actor::text,0));
  IF NOT app_private.outreach_active_admin(p_org,p_actor) THEN RAISE EXCEPTION 'outreach_admin_required' USING ERRCODE='42501'; END IF;
  IF p_action='projects' THEN
    search_text:=coalesce(btrim(p_input->>'search'),'');
    page_index:=coalesce((p_input->>'page')::integer,0);
    project:=(p_input->>'projectId')::uuid;
    IF length(search_text)>160 OR page_index<0 THEN RAISE EXCEPTION 'invalid_project_search' USING ERRCODE='22023'; END IF;
    WITH matches AS MATERIALIZED (
      SELECT t.id,t.title,t.visibility FROM app_private.outreach_projects t
      WHERE t.organization_id=p_org AND (project IS NULL OR t.id=project)
        AND strpos(lower(t.title),lower(search_text))>0
      ORDER BY lower(t.title),t.id LIMIT 21 OFFSET page_index::bigint*20
    ), page AS (SELECT * FROM matches ORDER BY lower(title),id LIMIT 20)
    SELECT jsonb_build_object('projects',coalesce(jsonb_agg(to_jsonb(page) ORDER BY lower(page.title),page.id),'[]'::jsonb),
      'more',(SELECT count(*)>20 FROM matches)) INTO result FROM page;
    RETURN result;
  END IF;
  IF p_action='history' THEN
    SELECT jsonb_build_object('campaigns',coalesce(jsonb_agg(to_jsonb(row) ORDER BY row."createdAt" DESC),'[]'::jsonb))
    INTO result FROM (
      SELECT c0.id AS "campaignId", c0.project_id AS "projectId",c0.subject,c0.created_at AS "createdAt",
        CASE WHEN c0.confirmed_at IS NULL THEN 'draft' ELSE 'queued' END AS status,c0.recipient_count AS "recipientCount",
        stats.* FROM (SELECT * FROM app_private.outreach_campaigns WHERE organization_id=p_org ORDER BY created_at DESC LIMIT 30) c0
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE state IN ('queued','sending')) AS "queuedCount",
          count(*) FILTER (WHERE state='accepted') AS "acceptedCount",count(*) FILTER (WHERE state='delivered') AS "deliveredCount",
          count(*) FILTER (WHERE state='suppressed') AS "suppressedCount",count(*) FILTER (WHERE state='failed') AS "failedCount",
          count(*) FILTER (WHERE state='unknown') AS "unknownCount" FROM app_private.outreach_deliveries WHERE campaign_id=c0.id
      ) stats
    ) row;
    RETURN result;
  END IF;
  IF p_action='confirm' THEN
    SELECT * INTO c FROM app_private.outreach_campaigns WHERE id=(p_input->>'campaignId')::uuid
      AND organization_id=p_org AND actor_id=p_actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'draft_not_found' USING ERRCODE='22023'; END IF;
    IF c.confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('campaignId',c.id,'queuedCount',c.queued_count); END IF;
    project:=c.project_id;
  ELSIF p_action IN ('preview','draft') THEN
    project:=(p_input->>'projectId')::uuid;
  ELSE RAISE EXCEPTION 'invalid_action' USING ERRCODE='22023';
  END IF;
  SELECT t.title INTO target_title FROM app_private.outreach_projects t WHERE t.id=project AND t.organization_id=p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_unavailable' USING ERRCODE='22023'; END IF;
  IF p_action='confirm' THEN
    IF c.created_at<now()-interval '1 day' THEN RAISE EXCEPTION 'draft_expired' USING ERRCODE='22023'; END IF;
    INSERT INTO app_private.outreach_deliveries (campaign_id,organization_id,project_id,email)
      SELECT c.id,p_org,project,r.email FROM app_private.outreach_recipients(p_org,project,c.audience) r
        WHERE r.email=ANY(c.draft_emails) ORDER BY r.email ON CONFLICT (organization_id,project_id,email) DO NOTHING;
    GET DIAGNOSTICS queued=ROW_COUNT;
    UPDATE app_private.outreach_campaigns SET confirmed_at=now(),draft_emails='{}',queued_count=queued WHERE id=c.id;
    RETURN jsonb_build_object('campaignId',c.id,'queuedCount',queued);
  END IF;
  SELECT array_agg(DISTINCT a ORDER BY a) INTO audiences FROM jsonb_array_elements_text(p_input->'audience') a;
  IF audiences IS NULL OR array_position(audiences,NULL) IS NOT NULL OR NOT audiences<@ARRAY['members','attendees','contacts'] THEN
    RAISE EXCEPTION 'invalid_audience' USING ERRCODE='22023';
  END IF;
  subject_line:=coalesce(nullif(btrim(p_input->>'subject'),''),left(regexp_replace(target_title,'[[:cntrl:]]+',' ','g'),160));
  message_body:=coalesce(nullif(btrim(p_input->>'body'),''),'Join us for '||target_title||'. View the event details and sign up below.');
  IF length(subject_line) NOT BETWEEN 1 AND 160 OR subject_line ~ '[[:cntrl:]]' OR length(message_body) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'invalid_message' USING ERRCODE='22023';
  END IF;
  IF p_action='draft' THEN
    UPDATE app_private.outreach_campaigns SET draft_emails='{}' WHERE organization_id=p_org AND actor_id=p_actor
      AND confirmed_at IS NULL AND created_at<now()-interval '1 day' AND cardinality(draft_emails)>0;
    request_key:=(p_input->>'requestId')::uuid;
    IF request_key IS NULL THEN
      SELECT existing.request_id INTO request_key FROM app_private.outreach_campaigns existing
        WHERE existing.organization_id=p_org AND existing.actor_id=p_actor AND existing.project_id=project
          AND existing.audience=audiences AND existing.subject=subject_line AND existing.body=message_body
          AND existing.created_at>=now()-interval '1 day' ORDER BY existing.created_at DESC,existing.id LIMIT 1;
      request_key:=coalesce(request_key,gen_random_uuid());
    END IF;
    SELECT * INTO c FROM app_private.outreach_campaigns WHERE organization_id=p_org AND actor_id=p_actor AND request_id=request_key;
    IF FOUND THEN
      IF (c.project_id,c.audience,c.subject,c.body) IS DISTINCT FROM (project,audiences,subject_line,message_body) THEN
        RAISE EXCEPTION 'draft_request_changed' USING ERRCODE='22023';
      END IF;
      RETURN jsonb_build_object('campaignId',c.id,'recipientCount',c.recipient_count,'subject',c.subject,'body',c.body);
    END IF;
  END IF;
  SELECT coalesce(array_agg(r.email),'{}') INTO emails FROM (
    SELECT r.email FROM app_private.outreach_recipients(p_org,project,audiences) r
    WHERE NOT EXISTS (SELECT 1 FROM app_private.outreach_deliveries d WHERE d.organization_id=p_org AND d.project_id=project AND d.email=r.email)
    LIMIT 10001
  ) r;
  IF cardinality(emails)>10000 THEN RAISE EXCEPTION 'audience_too_large' USING ERRCODE='22023'; END IF;
  IF p_action='preview' THEN RETURN jsonb_build_object('recipientCount',cardinality(emails)); END IF;
  INSERT INTO app_private.outreach_campaigns (organization_id,project_id,actor_id,request_id,audience,subject,body,draft_emails,recipient_count)
    VALUES (p_org,project,p_actor,request_key,audiences,subject_line,message_body,emails,cardinality(emails)) RETURNING * INTO c;
  RETURN jsonb_build_object('campaignId',c.id,'recipientCount',c.recipient_count,'subject',c.subject,'body',c.body);
END;
$$;
REVOKE ALL ON FUNCTION public.manage_organization_outreach_campaign(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.manage_organization_outreach_campaign(uuid,uuid,text,jsonb) TO service_role;

-- Claim immediately before sending. A worker lost after this point leaves an
-- unknown outcome. Only a definite pre-send rejection may re-enter the queue.
CREATE FUNCTION public.claim_organization_outreach_email()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d app_private.outreach_deliveries; c app_private.outreach_campaigns; org_name text; claim uuid;
BEGIN
  SELECT * INTO d FROM app_private.outreach_deliveries WHERE state IN ('queued','sending') AND next_at<=clock_timestamp()
    ORDER BY next_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF d.state='sending' THEN
    UPDATE app_private.outreach_deliveries SET state='unknown',outcome_code='claim_expired' WHERE id=d.id;
    INSERT INTO app_private.outreach_receipts(delivery_id,event) VALUES(d.id,'claim_expired');
    RETURN jsonb_build_object('state','unknown');
  END IF;
  SELECT * INTO STRICT c FROM app_private.outreach_campaigns WHERE id=d.campaign_id AND organization_id=d.organization_id;
  IF c.project_id IS DISTINCT FROM d.project_id OR NOT app_private.outreach_active_admin(d.organization_id,c.actor_id)
    OR NOT EXISTS (SELECT 1 FROM app_private.outreach_recipients(d.organization_id,d.project_id,c.audience,d.email))
  THEN
    UPDATE app_private.outreach_deliveries SET state='suppressed',outcome_code='no_longer_eligible' WHERE id=d.id;
    INSERT INTO app_private.outreach_receipts(delivery_id,event) VALUES(d.id,'no_longer_eligible');
    RETURN jsonb_build_object('state','suppressed');
  END IF;
  SELECT name INTO STRICT org_name FROM public.organizations WHERE id=d.organization_id;
  claim:=gen_random_uuid();
  UPDATE app_private.outreach_deliveries SET state='sending',attempts=attempts+1,claim_id=claim,next_at=clock_timestamp()+interval '2 minutes'
    WHERE id=d.id;
  INSERT INTO app_private.outreach_receipts(delivery_id,event) VALUES(d.id,'sending');
  RETURN jsonb_build_object('state','sending','deliveryId',d.id,'claimId',claim,'organizationId',d.organization_id,
    'organizationName',org_name,'campaignId',c.id,'projectId',d.project_id,'email',d.email,
    'unsubscribeToken',d.unsubscribe_token,'subject',c.subject,'body',c.body);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_organization_outreach_email() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_organization_outreach_email() TO service_role;

CREATE FUNCTION public.settle_organization_outreach_email(p_delivery uuid,p_claim uuid,p_state text,p_code text,p_provider text,p_retry_after integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d app_private.outreach_deliveries; next_state text;
BEGIN
  SELECT * INTO d FROM app_private.outreach_deliveries WHERE id=p_delivery AND claim_id=p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_claim' USING ERRCODE='22023'; END IF;
  IF p_state IS NULL OR p_state NOT IN ('queued','accepted','failed','unknown','suppressed')
    OR (p_provider IS NOT NULL AND (length(p_provider) NOT BETWEEN 1 AND 255 OR p_state<>'accepted'))
    OR (p_state='accepted' AND p_provider IS NULL) OR (p_code IS NOT NULL AND p_code !~ '^[a-z0-9_:-]{1,100}$')
    THEN RAISE EXCEPTION 'invalid_outcome' USING ERRCODE='22023'; END IF;
  -- A verified webhook can win the race with the send response.
  IF d.provider_id IS NOT NULL AND p_provider IS NOT NULL AND d.provider_id<>p_provider THEN RAISE EXCEPTION 'provider_mismatch'; END IF;
  IF d.state<>'sending' AND NOT (d.state='unknown' AND d.outcome_code='claim_expired') THEN RETURN; END IF;
  next_state:=CASE WHEN p_state='queued' AND d.attempts>=6 THEN 'failed' ELSE p_state END;
  UPDATE app_private.outreach_deliveries SET state=next_state,provider_id=p_provider,outcome_code=p_code,
    next_at=clock_timestamp()+make_interval(secs=>greatest(p_retry_after,least(3600,30*(2^d.attempts)::int)+floor(random()*15)::int))
    WHERE id=d.id;
  INSERT INTO app_private.outreach_receipts(delivery_id,event,detail) VALUES(d.id,next_state,p_code);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_organization_outreach_email(uuid,uuid,text,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.settle_organization_outreach_email(uuid,uuid,text,text,text,integer) TO service_role;

CREATE FUNCTION public.unsubscribe_organization_outreach(p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d app_private.outreach_deliveries;
BEGIN
  SELECT * INTO d FROM app_private.outreach_deliveries WHERE unsubscribe_token=p_token;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('outreach-preference:'||d.organization_id::text||':'||d.email,0));
  INSERT INTO app_private.outreach_suppressions (organization_id,email,reason) VALUES(d.organization_id,d.email,'unsubscribe')
    ON CONFLICT DO NOTHING;
  IF FOUND THEN INSERT INTO app_private.outreach_receipts(delivery_id,event) VALUES(d.id,'unsubscribe'); END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.unsubscribe_organization_outreach(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.unsubscribe_organization_outreach(uuid) TO service_role;

CREATE FUNCTION public.record_organization_outreach_event(p_org uuid,p_campaign uuid,p_delivery uuid,p_event_id text,p_provider text,p_event text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d app_private.outreach_deliveries; next_state text;
BEGIN
  IF p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 255 OR p_provider IS NULL OR length(p_provider) NOT BETWEEN 1 AND 255 THEN
    RAISE EXCEPTION 'invalid_provider_receipt' USING ERRCODE='22023'; END IF;
  next_state:=CASE p_event WHEN 'email.sent' THEN 'accepted' WHEN 'email.delivery_delayed' THEN 'accepted'
    WHEN 'email.delivered' THEN 'delivered' WHEN 'email.bounced' THEN 'failed' WHEN 'email.failed' THEN 'failed'
    WHEN 'email.complained' THEN 'suppressed' WHEN 'email.suppressed' THEN 'suppressed' END;
  IF next_state IS NULL THEN RETURN; END IF;
  SELECT * INTO d FROM app_private.outreach_deliveries WHERE id=p_delivery AND organization_id=p_org AND campaign_id=p_campaign FOR UPDATE;
  IF NOT FOUND OR d.attempts=0 OR (d.provider_id IS NOT NULL AND d.provider_id<>p_provider) THEN RAISE EXCEPTION 'provider_mismatch'; END IF;
  INSERT INTO app_private.outreach_receipts(delivery_id,event,webhook_id) VALUES(d.id,p_event,p_event_id)
    ON CONFLICT (webhook_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_event IN ('email.complained','email.suppressed','email.bounced') THEN
    INSERT INTO app_private.outreach_suppressions(organization_id,email,reason) VALUES(p_org,d.email,p_event)
      ON CONFLICT (organization_id,email) DO UPDATE SET reason=EXCLUDED.reason;
  END IF;
  -- Out-of-order accepted/delivered events never erase a complaint or bounce.
  UPDATE app_private.outreach_deliveries SET provider_id=p_provider,
    state=CASE WHEN state='suppressed' OR next_state='suppressed' THEN 'suppressed'
      WHEN state='failed' OR next_state='failed' THEN 'failed'
      WHEN state='delivered' OR next_state='delivered' THEN 'delivered' ELSE next_state END
    WHERE id=d.id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_organization_outreach_event(uuid,uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_organization_outreach_event(uuid,uuid,uuid,text,text,text) TO service_role;

COMMIT;

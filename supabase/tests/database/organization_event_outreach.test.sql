BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO public,extensions;
SELECT no_plan();

-- Keep every identity, project, consent and provider receipt inside this transaction.
CREATE FUNCTION pg_temp.fixture(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('aea00000-0000-4000-a000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.campaign(op text, input jsonb, actor integer DEFAULT 1, org integer DEFAULT 11)
RETURNS jsonb LANGUAGE sql AS $$ SELECT public.manage_organization_outreach_campaign(pg_temp.fixture(org),pg_temp.fixture(actor),op,input) $$;
CREATE FUNCTION pg_temp.audience(groups text[], project integer DEFAULT 21) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('projectId',pg_temp.fixture(project),'audience',groups)
$$;
CREATE FUNCTION pg_temp.my_opt(wants boolean,request_id integer,actor integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.my_organization_outreach_preference(pg_temp.fixture(11),pg_temp.fixture(actor),wants,pg_temp.fixture(request_id))
$$;
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT pg_temp.fixture(n),'authenticated','authenticated','outreach-'||n||'@example.org',now(),'{}','{}',now(),now() FROM generate_series(1,6)n;

INSERT INTO public.organizations(id,name,username,type,join_code) VALUES
 (pg_temp.fixture(11),'Outreach Home','outreach-fixture-home','nonprofit','687891'),
 (pg_temp.fixture(12),'Outreach Other','outreach-fixture-other','nonprofit','687892');
INSERT INTO public.organization_members(organization_id,user_id,role,status) VALUES
 (pg_temp.fixture(11),pg_temp.fixture(1),'admin','active'),(pg_temp.fixture(11),pg_temp.fixture(2),'member','active'),
 (pg_temp.fixture(11),pg_temp.fixture(3),'member','inactive'),(pg_temp.fixture(12),pg_temp.fixture(4),'admin','active');
INSERT INTO public.projects(id,creator_id,organization_id,title,location,description,event_type,verification_method,schedule,status,visibility,workflow_status)
SELECT pg_temp.fixture(n),pg_temp.fixture(1),pg_temp.fixture(CASE WHEN n=24 THEN 12 ELSE 11 END),'Community garden day','Local','Fictional','oneTime','manual',
 jsonb_build_object('oneTime', jsonb_build_object('date',to_char(current_date+CASE WHEN n IN (23,24) THEN -7 ELSE 7 END,'YYYY-MM-DD'),'startTime','09:00','endTime','10:00','volunteers',20)),
 'upcoming',CASE WHEN n=22 THEN 'organization_only' ELSE 'unlisted' END,
 CASE WHEN n=25 THEN 'draft' ELSE 'published' END
FROM generate_series(21,26)n;
INSERT INTO public.anonymous_signups(id,project_id,email,name,confirmed_at)
VALUES(pg_temp.fixture(31),pg_temp.fixture(23),'guest@example.org','Synthetic guest',now()),
 (pg_temp.fixture(32),pg_temp.fixture(23),'pending-guest@example.org','Synthetic pending guest',NULL),
 (pg_temp.fixture(33),pg_temp.fixture(24),'foreign@example.org','Synthetic foreign guest',now());
INSERT INTO public.project_signups(project_id,user_id,anonymous_id,schedule_id,status)
VALUES(pg_temp.fixture(23),pg_temp.fixture(2),NULL,'oneTime','attended'),
 (pg_temp.fixture(23),pg_temp.fixture(5),NULL,'oneTime','approved'),
 (pg_temp.fixture(23),NULL,pg_temp.fixture(31),'oneTime','attended'),
 (pg_temp.fixture(23),NULL,pg_temp.fixture(32),'oneTime','attended'),
 (pg_temp.fixture(24),NULL,pg_temp.fixture(33),'oneTime','attended');

UPDATE public.projects SET status='completed' WHERE id IN (pg_temp.fixture(23),pg_temp.fixture(24));

SELECT ok(NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN unnest(ARRAY['authenticated','anon','service_role']) role
 WHERE n.nspname='app_private' AND c.relname LIKE 'outreach_%' AND c.relkind IN ('r','v')
 AND has_table_privilege(role,c.oid,'SELECT,INSERT,UPDATE,DELETE')),'no role has direct data access');
SELECT ok(NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE '%organization_outreach%'
 AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
 OR NOT has_function_privilege('service_role',p.oid,'EXECUTE'))),'only the service can execute the outreach RPCs');
SELECT throws_ok($$SELECT pg_temp.campaign('history','{}',2)$$,'42501','outreach_admin_required','member cannot manage outreach');
SELECT throws_ok($$SELECT pg_temp.campaign('history','{}',4)$$,'42501','outreach_admin_required','another organization admin has no access');
SELECT throws_ok($$SELECT pg_temp.campaign('preview',pg_temp.audience(ARRAY['members'],25))$$,'22023','project_unavailable','draft event cannot be announced');
SELECT throws_ok($$SELECT pg_temp.campaign('preview',pg_temp.audience(ARRAY['members'],24))$$,'22023','project_unavailable','foreign event cannot be announced');
SELECT is(pg_temp.my_opt(NULL,NULL,2)->>'subscribed','true','event emails default on without a preference row');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members']))->>'recipientCount','2','all active members qualify without subscribing');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['attendees']))->>'recipientCount','2','confirmed attendees qualify without subscribing or being imported');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members','attendees']))->>'recipientCount','3','overlap counts once and excludes unconfirmed or unrelated guests');
SELECT is(pg_temp.my_opt(true,90,2)->>'subscribed','true','turning on a default-on preference is safe');
SELECT is(pg_temp.my_opt(false,91,1)->>'subscribed','false','a member can opt out without first subscribing');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members']))->>'recipientCount','1','an opt-out removes an active member');
SELECT is(pg_temp.my_opt(false,92,2)->>'subscribed','false','member turns off announcements');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members','attendees']))->>'recipientCount','1','opt-out applies across selected groups');
SELECT is(pg_temp.my_opt(true,90,2)->>'subscribed','false','stale opt-in replay cannot reverse withdrawal');
SELECT is(pg_temp.my_opt(true,93,2)->>'subscribed','true','deliberate self re-enrollment reverses voluntary unsubscribe');
CREATE TEMP TABLE work(k text PRIMARY KEY,payload jsonb);
INSERT INTO work VALUES('import',public.manage_organization_outreach_import(pg_temp.fixture(11),pg_temp.fixture(1),
 ARRAY['guest@example.org','contact@example.org','pending-guest@example.org','foreign@example.org','outreach-2@example.org'],NULL,false));
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['contacts']))->>'recipientCount','0','preview imports nothing');
SELECT throws_ok($$SELECT public.manage_organization_outreach_import(pg_temp.fixture(11),pg_temp.fixture(1),NULL,
 (SELECT(payload->>'importId')::uuid FROM work WHERE k='import'),false)$$,'22023','import_confirmation_required','affirmative attestation required');
SELECT is(public.manage_organization_outreach_import(pg_temp.fixture(11),pg_temp.fixture(1),NULL,
 (SELECT(payload->>'importId')::uuid FROM work WHERE k='import'),true)->>'importedCount','5','only explicit confirmation imports');
SELECT is(public.manage_organization_outreach_import(pg_temp.fixture(11),pg_temp.fixture(1),NULL,
 (SELECT(payload->>'importId')::uuid FROM work WHERE k='import'),true)->>'importedCount','5','repeat confirmation replays its receipt');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['attendees']))->>'recipientCount','2','confirmed attended guest joins recipient set, pending and foreign guests do not');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members','attendees']))->>'recipientCount','2','overlapping audiences are deduplicated');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members','attendees','contacts'],22))->>'recipientCount','1','organization-only visibility removes outside mailboxes');
UPDATE public.organizations SET allowed_email_domains='different.example' WHERE id=pg_temp.fixture(11);
UPDATE public.projects SET restrict_to_org_domains=true WHERE id=pg_temp.fixture(21);
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members','attendees','contacts']))->>'recipientCount','0','restricted signup domains filter the audience');
UPDATE public.projects SET restrict_to_org_domains=false WHERE id=pg_temp.fixture(21);
INSERT INTO work VALUES('draft',pg_temp.campaign('draft',pg_temp.audience(ARRAY['members','attendees'])||jsonb_build_object('requestId',pg_temp.fixture(94))));
SELECT is(pg_temp.campaign('draft',pg_temp.audience(ARRAY['members','attendees'])||jsonb_build_object('requestId',pg_temp.fixture(94))),
 (SELECT payload FROM work WHERE k='draft'),'repeat draft returns the same immutable preview');
SELECT throws_ok($$SELECT pg_temp.campaign('draft',pg_temp.audience(ARRAY['members'])||jsonb_build_object('requestId',pg_temp.fixture(94)))$$,
 '22023','draft_request_changed','changed request cannot reuse a draft id');
SELECT is(pg_temp.campaign('draft',pg_temp.audience(ARRAY['members','attendees'])),(SELECT payload FROM work WHERE k='draft'),
 'an unkeyed retry also reuses its recent identical draft');
SELECT is(pg_temp.my_opt(true,95,1)->>'subscribed','true','a member turns emails back on after review');
SELECT is(pg_temp.campaign('confirm',(SELECT payload FROM work WHERE k='draft'))->>'queuedCount','2','confirmation cannot expand the reviewed audience');
SELECT is(pg_temp.campaign('confirm',(SELECT payload FROM work WHERE k='draft'))->>'queuedCount','2','repeated confirmation replays queue receipt');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['members','attendees']))->>'recipientCount','1','another audience for the same event excludes queued addresses');
INSERT INTO public.notification_settings(user_id,email_notifications,project_updates) VALUES(pg_temp.fixture(2),true,false)
 ON CONFLICT(user_id) DO UPDATE SET project_updates=false;
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['contacts'],22))->>'recipientCount','0','an imported address cannot bypass account preferences');
UPDATE app_private.outreach_deliveries SET next_at=now()-interval '1 minute' WHERE email='outreach-2@example.org';
SELECT is(public.claim_organization_outreach_email()->>'state','suppressed','worker rechecks preferences after confirmation');
INSERT INTO work VALUES('claim',public.claim_organization_outreach_email());
SELECT is((SELECT payload->>'email' FROM work WHERE k='claim'),'guest@example.org','confirmed guest claim');
SELECT is(public.claim_organization_outreach_email(),NULL,'a live lease cannot be taken twice');
SELECT public.record_organization_outreach_event((payload->>'organizationId')::uuid,(payload->>'campaignId')::uuid,(payload->>'deliveryId')::uuid,
 'evt-delivered','provider-fixture','email.delivered') FROM work WHERE k='claim';
SELECT public.settle_organization_outreach_email((payload->>'deliveryId')::uuid,(payload->>'claimId')::uuid,'accepted','resend','provider-fixture',NULL) FROM work WHERE k='claim';
SELECT public.record_organization_outreach_event((payload->>'organizationId')::uuid,(payload->>'campaignId')::uuid,(payload->>'deliveryId')::uuid,
 'evt-sent','provider-fixture','email.sent') FROM work WHERE k='claim';
SELECT is((SELECT state FROM app_private.outreach_deliveries WHERE email='guest@example.org'),'delivered','an early signed delivery survives later worker and sent acknowledgements');
SELECT ok(public.unsubscribe_organization_outreach((SELECT(payload->>'unsubscribeToken')::uuid FROM work WHERE k='claim')),'signed-in account not required for unsubscribe');
SELECT ok(public.unsubscribe_organization_outreach((SELECT(payload->>'unsubscribeToken')::uuid FROM work WHERE k='claim')),'unsubscribe retries are safe');
SELECT is((SELECT count(*)::int FROM app_private.outreach_receipts WHERE event='unsubscribe'),1,'one withdrawal receipt');
SELECT is(pg_temp.campaign('preview',pg_temp.audience(ARRAY['attendees'],26))->>'recipientCount','0','withdrawal applies to future events');
INSERT INTO work VALUES('reimport',public.manage_organization_outreach_import(pg_temp.fixture(11),pg_temp.fixture(1),ARRAY['guest@example.org'],NULL,false));
SELECT is(public.manage_organization_outreach_import(pg_temp.fixture(11),pg_temp.fixture(1),NULL,
 (SELECT(payload->>'importId')::uuid FROM work WHERE k='reimport'),true)->>'importedCount','0','reimport cannot clear opt-out');
INSERT INTO work VALUES('second',pg_temp.campaign('draft',pg_temp.audience(ARRAY['members'],26)));
SELECT is(pg_temp.campaign('confirm',(SELECT payload FROM work WHERE k='second'))->>'queuedCount','1','another event may reach an eligible member');
INSERT INTO work VALUES('secondclaim',public.claim_organization_outreach_email());
UPDATE app_private.outreach_deliveries SET next_at=now()-interval '1 minute' WHERE id=(SELECT(payload->>'deliveryId')::uuid FROM work WHERE k='secondclaim');
SELECT is(public.claim_organization_outreach_email()->>'state','unknown','lost worker produces an ambiguous receipt');
SELECT is(public.claim_organization_outreach_email(),NULL,'ambiguous request never re-enters the queue');
SELECT is((pg_temp.campaign('history','{}')->'campaigns') @> '[{"deliveredCount":1,"suppressedCount":1}]',true,'history distinguishes verified delivery and local suppression');
-- A late verified bounce resolves an ambiguous attempt, and an old enrollment
-- cannot undo the provider-level suppression.
SELECT public.record_organization_outreach_event((payload->>'organizationId')::uuid,(payload->>'campaignId')::uuid,(payload->>'deliveryId')::uuid,
 'evt-bounce','provider-other','email.bounced') FROM work WHERE k='secondclaim';
SELECT public.record_organization_outreach_event((payload->>'organizationId')::uuid,(payload->>'campaignId')::uuid,(payload->>'deliveryId')::uuid,
 'evt-bounce','provider-other','email.bounced') FROM work WHERE k='secondclaim';
SELECT is((SELECT count(*)::int FROM app_private.outreach_receipts WHERE webhook_id='evt-bounce'),1,'duplicate signed callbacks persist once');
SELECT is(pg_temp.my_opt(NULL,101,1)->>'canSubscribe','false','provider bounce prevents self-service re-enrollment');
SELECT throws_ok($$SELECT pg_temp.my_opt(true,102,1)$$,'22023','address_suppressed','cannot undo a provider suppression');
INSERT INTO work VALUES('scope',pg_temp.campaign('draft',pg_temp.audience(ARRAY['contacts'],26)));
UPDATE public.projects SET pause_signups=true WHERE id=pg_temp.fixture(26);
SELECT throws_ok($$SELECT pg_temp.campaign('confirm',(SELECT payload FROM work WHERE k='scope'))$$,'22023','project_unavailable','a closed project cannot be confirmed from an older draft');
UPDATE public.projects SET pause_signups=false WHERE id=pg_temp.fixture(26);
SELECT is(pg_temp.campaign('confirm',(SELECT payload FROM work WHERE k='scope'))->>'queuedCount','3','reopened event queues eligible contacts');
UPDATE public.projects SET visibility='organization_only' WHERE id=pg_temp.fixture(26);
SELECT is(public.claim_organization_outreach_email()->>'state','suppressed','tightened visibility blocks an already queued outsider');
UPDATE public.projects SET visibility='unlisted' WHERE id=pg_temp.fixture(26);
UPDATE public.organization_members SET status='inactive' WHERE organization_id=pg_temp.fixture(11) AND user_id=pg_temp.fixture(1);
SELECT is(public.claim_organization_outreach_email()->>'state','suppressed','revoked admin cannot cause an already queued send');
UPDATE public.organization_members SET status='active' WHERE organization_id=pg_temp.fixture(11) AND user_id=pg_temp.fixture(1);
INSERT INTO work VALUES('throttle',public.claim_organization_outreach_email());
SELECT public.settle_organization_outreach_email((payload->>'deliveryId')::uuid,(payload->>'claimId')::uuid,'queued','rate_limit_exceeded',NULL,120) FROM work WHERE k='throttle';
SELECT ok((SELECT state='queued' AND next_at>=now()+interval '120 seconds' FROM app_private.outreach_deliveries WHERE id=(SELECT (payload->>'deliveryId')::uuid FROM work WHERE k='throttle')),
 'positive provider throttle records a bounded retry after its minimum interval');
-- Literal title matching and bounded, deterministic pagination use the same
-- view as confirmation and dispatch. A wrong-tenant deep link returns no rows.
UPDATE public.projects SET title='Plant 100%_more' WHERE id=pg_temp.fixture(21);
SELECT is(pg_temp.campaign('projects','{"search":"%_","page":0}')->'projects',
 jsonb_build_array(jsonb_build_object('id',pg_temp.fixture(21),'title','Plant 100%_more','visibility','unlisted')),'search treats % and _ literally');
SELECT is(pg_temp.campaign('projects',jsonb_build_object('projectId',pg_temp.fixture(24)))->'projects','[]'::jsonb,'foreign project ID is not returned');
SELECT is(pg_temp.campaign('projects',jsonb_build_object('projectId',pg_temp.fixture(25)))->'projects','[]'::jsonb,'draft event is omitted from deep links');
SELECT throws_ok($$SELECT pg_temp.campaign('projects','{"page":-1}')$$,'22023','invalid_project_search','invalid page rejected');
INSERT INTO public.projects(id,creator_id,organization_id,title,location,description,event_type,verification_method,schedule,status,visibility,workflow_status)
SELECT pg_temp.fixture(n),creator_id,organization_id,'Picker fixture',location,description,event_type,verification_method,schedule,status,visibility,workflow_status
 FROM public.projects CROSS JOIN generate_series(501,521)n WHERE id=pg_temp.fixture(21);
SELECT is(jsonb_array_length(pg_temp.campaign('projects','{"search":"picker","page":0}')->'projects'),20,'first page returns twenty');
SELECT is(pg_temp.campaign('projects','{"search":"picker","page":0}')->>'more','true','twenty-first match indicates another page');
SELECT is(pg_temp.campaign('projects','{"search":"picker","page":1}'),
 jsonb_build_object('projects',jsonb_build_array(jsonb_build_object('id',pg_temp.fixture(521),'title','Picker fixture','visibility','unlisted')),'more',false),
 'stable ID tie-breaker yields the final exact page');
SELECT * FROM finish();
ROLLBACK;

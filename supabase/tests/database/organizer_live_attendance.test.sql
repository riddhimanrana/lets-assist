BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL TIME ZONE 'UTC';
SELECT extensions.plan(25);

SELECT extensions.ok(has_function_privilege('service_role','public.record_organizer_attendance(uuid,uuid,uuid,text)','EXECUTE')
 AND NOT has_function_privilege('anon','public.record_organizer_attendance(uuid,uuid,uuid,text)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.record_organizer_attendance(uuid,uuid,uuid,text)','EXECUTE'),
 'only the trusted server can request a manual punch');
SELECT extensions.ok((SELECT prosecdef AND provolatile='v' AND proconfig @> ARRAY['search_path=""']
 FROM pg_proc WHERE oid='public.record_organizer_attendance(uuid,uuid,uuid,text)'::regprocedure),
 'writes are volatile with a fixed search path');

INSERT INTO auth.users (id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('fe511100-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'authenticated','authenticated','live-attendance-'||n||'@local.test',now(),'{}','{}',now(),now()
FROM generate_series(1,6) n;
INSERT INTO public.organizations (id,name,username,type,join_code)
VALUES ('fe511200-0000-4000-8000-000000000001','Live attendance','local-live-attendance','school','852761');
INSERT INTO public.organization_members (organization_id,user_id,role,status)
SELECT 'fe511200-0000-4000-8000-000000000001',('fe511100-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,r,s
FROM (VALUES (1,'admin','active'),(2,'staff','active'),(3,'member','active'),(4,'admin','inactive'),(5,'admin','active')) x(n,r,s);

INSERT INTO public.projects (id,creator_id,organization_id,title,location,description,event_type,verification_method,
 schedule,require_login,status,visibility,workflow_status,can_be_managed_by_staff,project_timezone)
SELECT ('fe511300-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'fe511100-0000-4000-8000-000000000001','fe511200-0000-4000-8000-000000000001','Local event','Local','Synthetic','oneTime',method,
 jsonb_build_object('oneTime', jsonb_build_object('date',to_char(start_at,'YYYY-MM-DD'),
 'startTime',to_char(start_at,'HH24:MI'),'endTime',to_char(start_at+interval '2h','HH24:MI'),'volunteers',12)),
 false,'upcoming','public',flow,delegated,'UTC'
FROM (VALUES (1,'manual',now()-interval '30min','published',true),
 (2,'manual',now()+interval '1 day','published',true),(3,'qr-code',now()-interval '4h','published',true),
 (4,'auto',now()-interval '30min','published',true),(5,'signup-only',now()-interval '30min','published',true),
 (6,'manual',now()-interval '30min','draft',true),(7,'qr-code',now()-interval '30min','published',false)) f(n,method,start_at,flow,delegated);
INSERT INTO public.project_signups(id,project_id,user_id,schedule_id,status)
SELECT ('fe511400-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 ('fe511300-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fe511100-0000-4000-8000-000000000003','oneTime','approved'
FROM generate_series(1,7) n;
INSERT INTO public.project_signups(id,project_id,user_id,schedule_id,status)
VALUES ('fe511400-0000-4000-8000-000000000008','fe511300-0000-4000-8000-000000000001','fe511100-0000-4000-8000-000000000006','oneTime','pending');

-- Short test calls always run with the service grant. Each argument refers to
-- one of the synthetic principals, projects and signups above.
CREATE FUNCTION pg_temp.punch(actor integer,project integer,signup integer,action text DEFAULT 'check_in')
RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.record_organizer_attendance(
 ('fe511100-0000-4000-8000-'||lpad(actor::text,12,'0'))::uuid,
 ('fe511300-0000-4000-8000-'||lpad(project::text,12,'0'))::uuid,
 ('fe511400-0000-4000-8000-'||lpad(signup::text,12,'0'))::uuid,action)
$$;
REVOKE ALL ON FUNCTION pg_temp.punch(integer,integer,integer,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.punch(integer,integer,integer,text) TO service_role;
SET LOCAL ROLE service_role;
SELECT extensions.throws_ok('SELECT pg_temp.punch(3,1,1)','42501',NULL,'a member cannot take attendance');
SELECT extensions.throws_ok('SELECT pg_temp.punch(4,1,1)','42501',NULL,'an inactive administrator cannot take attendance');
SELECT extensions.throws_ok('SELECT pg_temp.punch(2,7,7)','42501',NULL,'staff need project delegation');
SELECT extensions.throws_ok('SELECT pg_temp.punch(1,2,1)','42501',NULL,'signup and project must match');
SELECT extensions.throws_ok($$SELECT pg_temp.punch(1,1,1,'custom_time')$$,'22023',NULL,'clock overrides do not exist');
SELECT extensions.is(pg_temp.punch(1,1,1,'check_out')->>'outcome','missing_check_in','checkout requires a check-in');
SELECT extensions.is(pg_temp.punch(1,1,8)->>'outcome','not_approved','pending signups stay pending');
SELECT extensions.is(pg_temp.punch(1,2,2)->>'outcome','outside_window','tomorrow’s shift is not open');
SELECT extensions.is(pg_temp.punch(1,3,3)->>'outcome','outside_window','completed shift uses corrections');
SELECT extensions.is(pg_temp.punch(1,4,4)->>'outcome','project_closed','automatic event attendance stays automatic');
SELECT extensions.is(pg_temp.punch(1,5,5)->>'outcome','project_closed','signup-only events do not grant attendance');
SELECT extensions.is(pg_temp.punch(1,6,6)->>'outcome','project_closed','draft event is closed');
SELECT extensions.is(pg_temp.punch(5,7,7)->>'outcome','recorded','active admin can assist at a QR event');
SELECT extensions.is(pg_temp.punch(2,1,1)->>'outcome','recorded','delegated staff can check in');
SELECT extensions.is(pg_temp.punch(1,1,1)->>'outcome','already_recorded','replaying check-in preserves the original attendance');
SELECT extensions.is((SELECT status FROM public.project_signups WHERE id='fe511400-0000-4000-8000-000000000001'),'attended','attendance saved');
SELECT extensions.is(pg_temp.punch(1,1,1,'check_out')->>'outcome','recorded','owner can check out');
SELECT set_config('test.first_out',(SELECT check_out_time::text FROM public.project_signups WHERE id='fe511400-0000-4000-8000-000000000001'),true);
SELECT extensions.is(pg_temp.punch(2,1,1,'check_out')->>'outcome','already_recorded','retry recognizes a saved checkout');
SELECT extensions.is((pg_temp.punch(1,1,1,'check_out')->>'recordedAt')::timestamptz,current_setting('test.first_out')::timestamptz,
 'even a different coordinator receives the first time');
SELECT extensions.is((SELECT check_out_time FROM public.project_signups WHERE id='fe511400-0000-4000-8000-000000000001'),
 current_setting('test.first_out')::timestamptz,'repeated checkout never extends service hours');
RESET ROLE;
UPDATE public.project_signups SET status='attended',check_in_time=now()-interval '3h' WHERE id='fe511400-0000-4000-8000-000000000003';
UPDATE public.project_signups SET status='rejected' WHERE id='fe511400-0000-4000-8000-000000000008';
SET LOCAL ROLE service_role;
SELECT extensions.is((pg_temp.punch(1,3,3,'check_out')->>'recordedAt')::timestamptz,date_trunc('minute',now()-interval '2h'),
 'late checkout stops at the scheduled end');
SELECT extensions.is(pg_temp.punch(1,1,8)->>'outcome','not_approved','rejected rows cannot be revived');
SELECT extensions.ok((SELECT check_in_time IS NULL AND check_out_time IS NULL AND status='rejected' FROM public.project_signups
 WHERE id='fe511400-0000-4000-8000-000000000008'),'blocked requests leave times and status alone');

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

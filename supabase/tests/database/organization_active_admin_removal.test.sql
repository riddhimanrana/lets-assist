-- Only fictional membership rows. The dblink session needs committed fixtures.
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT extensions.plan(14);

SELECT extensions.ok(
  has_function_privilege('service_role','public.remove_organization_member_with_autojoin_suppression(uuid,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.remove_organization_member_with_autojoin_suppression(uuid,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.remove_organization_member_with_autojoin_suppression(uuid,uuid,uuid)','EXECUTE'),
  'only the service can provide a verified actor to member removal');
SELECT extensions.ok(
  (SELECT prosecdef AND provolatile='v' AND proconfig=ARRAY['search_path=""']
   FROM pg_proc WHERE oid='public.remove_organization_member_with_autojoin_suppression(uuid,uuid,uuid)'::regprocedure),
  'the transaction uses a fixed path and fresh reads');

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('f12c1900-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'authenticated','authenticated','fictional-membership-'||n||'@local.test',now(),'{}','{}',now(),now()
FROM generate_series(1,5) n;
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('f12c1901-0000-4000-8000-000000000001','Fictional handoff','fictional-handoff','school','915753');
INSERT INTO public.organization_members(id,organization_id,user_id,role,status)
SELECT ('f12c1902-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'f12c1901-0000-4000-8000-000000000001',
  ('f12c1900-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,assigned_role,assigned_status
FROM (VALUES (1,'admin','active'),(2,'admin','inactive'),(3,'staff','inactive'),
             (4,'member','active'),(5,'admin',NULL)) fixture(n,assigned_role,assigned_status);

BEGIN;
SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($q$SELECT public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000001','f12c1902-0000-4000-8000-000000000001','f12c1900-0000-4000-8000-000000000001')$q$,
  '23514','cannot remove the final organization admin','inactive and unknown memberships cannot replace the last active admin');
SELECT extensions.throws_ok($q$SELECT public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000001','f12c1902-0000-4000-8000-000000000004','f12c1900-0000-4000-8000-000000000002')$q$,
  '42501','not authorized to remove this organization member','inactive administrators cannot remove people');
SELECT extensions.throws_ok($q$SELECT public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000001','f12c1902-0000-4000-8000-000000000004','f12c1900-0000-4000-8000-000000000003')$q$,
  '42501','not authorized to remove this organization member','inactive staff cannot remove people');
SELECT extensions.is(public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000002','f12c1902-0000-4000-8000-000000000004','f12c1900-0000-4000-8000-000000000001'),
  false,'another organization cannot claim the same membership');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM public.organization_autojoin_suppressions
  WHERE organization_id='f12c1901-0000-4000-8000-000000000001'),0::bigint,
  'refusals create no suppressions');
ROLLBACK;

-- One admin steps down as the other tries to leave. Both paths must use
-- the same lock even though one is an ordinary authenticated UPDATE.
UPDATE public.organization_members SET status='active' WHERE id='f12c1902-0000-4000-8000-000000000002';
SELECT extensions.dblink_connect('member_removal_race',
  CASE WHEN inet_server_addr() IS NULL THEN 'host='||current_setting('unix_socket_directories')
    ELSE 'hostaddr='||host(inet_server_addr()) END
  ||' port='||current_setting('port')||' dbname='||current_database()
  ||' user='||current_user||' password='||current_user||' sslmode=disable');
SELECT extensions.dblink_exec('member_removal_race','SET statement_timeout=''10s''');
SELECT extensions.dblink_exec('member_removal_race','SET ROLE service_role');
CREATE TEMP TABLE removal_actor AS SELECT pid FROM extensions.dblink('member_removal_race','SELECT pg_backend_pid()') AS other(pid integer);
BEGIN;
SET LOCAL request.jwt.claims='{"sub":"f12c1900-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
UPDATE public.organization_members SET role='member' WHERE id='f12c1902-0000-4000-8000-000000000002';
RESET ROLE;
SELECT extensions.dblink_send_query('member_removal_race',$q$SELECT public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000001','f12c1902-0000-4000-8000-000000000001','f12c1900-0000-4000-8000-000000000001')$q$);
DO $wait$
BEGIN
  FOR attempt IN 1..150 LOOP
    EXIT WHEN pg_backend_pid()=ANY(pg_blocking_pids((SELECT pid FROM removal_actor)));
    PERFORM pg_sleep(0.01);
  END LOOP;
END;
$wait$;
SELECT extensions.ok(pg_backend_pid()=ANY(pg_blocking_pids((SELECT pid FROM removal_actor))),
  'member removal waits for the administrator role change');
COMMIT;
SELECT * FROM extensions.dblink_get_result('member_removal_race',false) AS result(removed boolean);
SELECT extensions.ok(extensions.dblink_error_message('member_removal_race') LIKE '%cannot remove the final organization admin%',
  'member removal rechecks the active replacement after acquiring the lock');
SELECT extensions.dblink_disconnect('member_removal_race');
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE organization_id='f12c1901-0000-4000-8000-000000000001' AND role='admin' AND status='active'),1::bigint,
  'one active administrator remains');
SELECT extensions.is((SELECT count(*) FROM public.organization_autojoin_suppressions
  WHERE organization_id='f12c1901-0000-4000-8000-000000000001'),0::bigint,
  'the blocked departure has no side effect');

UPDATE public.organization_members SET status='active' WHERE id='f12c1902-0000-4000-8000-000000000003';
SELECT extensions.is(public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000001','f12c1902-0000-4000-8000-000000000004','f12c1900-0000-4000-8000-000000000003'),
  true,'active staff may remove a member');
SELECT extensions.is(public.remove_organization_member_with_autojoin_suppression(
  'f12c1901-0000-4000-8000-000000000001','f12c1902-0000-4000-8000-000000000004','f12c1900-0000-4000-8000-000000000003'),
  false,'a replay cannot remove a second row');
SELECT extensions.is((SELECT count(*) FROM public.organization_autojoin_suppressions
  WHERE organization_id='f12c1901-0000-4000-8000-000000000001'
    AND user_id='f12c1900-0000-4000-8000-000000000004'
    AND removed_by='f12c1900-0000-4000-8000-000000000003'),1::bigint,
  'one suppression records the authorized actor');
DELETE FROM public.organizations WHERE id='f12c1901-0000-4000-8000-000000000001';
DELETE FROM auth.users WHERE id BETWEEN 'f12c1900-0000-4000-8000-000000000001' AND 'f12c1900-0000-4000-8000-000000000005'
  AND email LIKE 'fictional-membership-%@local.test';
SELECT * FROM extensions.finish();

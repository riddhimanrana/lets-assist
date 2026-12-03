-- Committed fictional fixtures permit a second connection to exercise row locks.
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT extensions.plan(15);
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('ab140300-0000-4000-8000-000000000001','authenticated','authenticated','invite-race@local.test',now(),'{}','{}',now(),now());
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('ab140310-0000-4000-8000-000000000001','Synthetic invitation race','invitation-race-audit','school','932033');
INSERT INTO public.organization_invitations(organization_id,email,role,token)
VALUES ('ab140310-0000-4000-8000-000000000001','invite-race@local.test','staff','ab140320-0000-4000-8000-000000000001');
SELECT extensions.dblink_connect('invitation_race',
  CASE WHEN inet_server_addr() IS NULL THEN 'host='||current_setting('unix_socket_directories')
    ELSE 'hostaddr='||host(inet_server_addr()) END
  ||' port='||current_setting('port')||' dbname='||current_database()
  ||' user='||current_user||' password='||current_user||' sslmode=disable');
SELECT extensions.dblink_exec('invitation_race','SET statement_timeout=''10s''');

BEGIN;
UPDATE public.organization_invitations SET status='cancelled'
WHERE token='ab140320-0000-4000-8000-000000000001';
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001','ab140320-0000-4000-8000-000000000001')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'acceptance waits behind cancellation');
COMMIT;
SELECT extensions.is((SELECT result->>'status' FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb)),'invalid','acceptance sees committed cancellation');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb);
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001'),0::bigint,'cancellation winner leaves no staff access');

UPDATE public.organization_invitations SET status='pending'
WHERE token='ab140320-0000-4000-8000-000000000001';
BEGIN;
SELECT extensions.is(public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001','ab140320-0000-4000-8000-000000000001')->>'status','accepted','first concurrent acceptance succeeds');
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001','ab140320-0000-4000-8000-000000000001')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'second acceptance waits for committed receipt');
COMMIT;
SELECT extensions.is((SELECT result->>'status' FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb)),'accepted','second acceptance replays committed success');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb);
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001'),1::bigint,'parallel accepts create one membership');

-- Match the join-code order: organization row, membership advisory lock, insert.
-- The competing acceptance must not own the invitation while waiting for either.
CREATE FUNCTION pg_temp.finish_code_join() RETURNS text LANGUAGE plpgsql AS $$
DECLARE outcome text;
BEGIN
  PERFORM 1 FROM public.organization_invitations
  WHERE token='ab140320-0000-4000-8000-000000000001' FOR UPDATE NOWAIT;
  SELECT join_status INTO outcome FROM public.join_organization_with_code(
    'ab140300-0000-4000-8000-000000000001','932033');
  RETURN outcome;
EXCEPTION WHEN lock_not_available THEN RETURN 'invitation_locked';
END;
$$;
DELETE FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001';
UPDATE public.organization_invitations SET status='pending',role='member',accepted_by=NULL,accepted_at=NULL
WHERE token='ab140320-0000-4000-8000-000000000001';
BEGIN;
SELECT 1 FROM public.organizations WHERE id='ab140310-0000-4000-8000-000000000001' FOR UPDATE;
SELECT pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:ab140310-0000-4000-8000-000000000001',0));
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001','ab140320-0000-4000-8000-000000000001')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'acceptance waits behind the code join');
SELECT extensions.is(pg_temp.finish_code_join(),'joined','code join can consume invitation without a lock cycle');
COMMIT;
SELECT extensions.is((SELECT result->>'status' FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb)),'accepted','acceptance replays successful code join');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb);
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001'),1::bigint,'code join race creates one membership');

-- Domain affiliation uses the same advisory lock without an organization row lock.
DELETE FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001';
UPDATE public.organization_invitations SET status='pending',accepted_by=NULL,accepted_at=NULL
WHERE token='ab140320-0000-4000-8000-000000000001';
DELETE FROM public.organization_autojoin_suppressions WHERE user_id='ab140300-0000-4000-8000-000000000001';
UPDATE public.organizations SET verified=true,auto_join_domain='invitation-race.local.test'
WHERE id='ab140310-0000-4000-8000-000000000001';
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:ab140310-0000-4000-8000-000000000001',0));
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001','ab140320-0000-4000-8000-000000000001')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'acceptance waits behind domain affiliation');
SELECT extensions.is((SELECT status FROM public.apply_verified_domain_affiliation('ab140300-0000-4000-8000-000000000001','invitation-race.local.test')),'joined','domain join can consume invitation without a lock cycle');
COMMIT;
SELECT extensions.is((SELECT result->>'status' FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb)),'accepted','acceptance replays successful domain join');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb);
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001'),1::bigint,'domain join race creates one membership');

SELECT extensions.dblink_disconnect('invitation_race');
DELETE FROM public.organizations WHERE id='ab140310-0000-4000-8000-000000000001';
DELETE FROM auth.users WHERE id='ab140300-0000-4000-8000-000000000001';
SELECT * FROM extensions.finish();

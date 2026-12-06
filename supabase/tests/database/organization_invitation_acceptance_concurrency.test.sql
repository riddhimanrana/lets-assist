-- Committed fictional fixtures permit a second connection to exercise row locks.
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT extensions.plan(30);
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

-- Match the join-code order: membership advisory lock, organization row, insert.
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
SELECT pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:ab140310-0000-4000-8000-000000000001',0));
SELECT 1 FROM public.organizations WHERE id='ab140310-0000-4000-8000-000000000001' FOR UPDATE;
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

-- Staff-link management owns the membership lock before touching the parent.
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('ab140300-0000-4000-8000-000000000002','authenticated','authenticated','invite-admin@local.test',now(),'{}','{}',now(),now());
INSERT INTO public.organization_members(organization_id,user_id,role,status)
VALUES ('ab140310-0000-4000-8000-000000000001','ab140300-0000-4000-8000-000000000002','admin','active');
CREATE FUNCTION pg_temp.staff_operation(operation text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM public.organizations
  WHERE id='ab140310-0000-4000-8000-000000000001' FOR UPDATE NOWAIT;
  PERFORM public.manage_organization_staff_invite('ab140300-0000-4000-8000-000000000002',
    'ab140310-0000-4000-8000-000000000001',operation);
  RETURN true;
EXCEPTION WHEN lock_not_available THEN RETURN false;
END;
$$;
DELETE FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001';
UPDATE public.organization_invitations SET status='pending',role='staff',accepted_by=NULL,accepted_at=NULL
WHERE token='ab140320-0000-4000-8000-000000000001';
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:ab140310-0000-4000-8000-000000000001',0));
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001','ab140320-0000-4000-8000-000000000001')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'acceptance waits behind staff-link management');
SELECT extensions.ok(pg_temp.staff_operation('generate'),'staff-link generation can lock the parent without a cycle');
SELECT extensions.ok(pg_temp.staff_operation('get'),'staff-link read can lock the parent without a cycle');
SELECT extensions.ok(pg_temp.staff_operation('revoke'),'staff-link revocation can lock the parent without a cycle');
COMMIT;
SELECT extensions.is((SELECT result->>'status' FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb)),'accepted','acceptance completes after staff-link management');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result jsonb);

-- The code-join entry point must also wait before owning the parent row.
DELETE FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001';
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:ab140310-0000-4000-8000-000000000001',0));
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT join_status FROM public.join_organization_with_code('ab140300-0000-4000-8000-000000000001','932033')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'code join waits behind staff-link management');
SELECT extensions.ok(pg_temp.staff_operation('get'),'waiting code join does not own the organization row');
COMMIT;
SELECT extensions.is((SELECT result FROM extensions.dblink_get_result('invitation_race') AS result(result text)),'joined','code join completes after staff-link management');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result text);
-- A code read before waiting cannot authorize a join after rotation.
DELETE FROM public.organization_members WHERE user_id='ab140300-0000-4000-8000-000000000001';
CREATE FUNCTION pg_temp.rotate_join_code() RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM public.organizations
  WHERE id='ab140310-0000-4000-8000-000000000001' FOR UPDATE NOWAIT;
  UPDATE public.organizations SET join_code='932034'
  WHERE id='ab140310-0000-4000-8000-000000000001';
  RETURN true;
EXCEPTION WHEN lock_not_available THEN RETURN false;
END;
$$;
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('lets-assist-org-membership:ab140310-0000-4000-8000-000000000001',0));
SELECT extensions.dblink_send_query('invitation_race',$query$
  SELECT join_status FROM public.join_organization_with_code('ab140300-0000-4000-8000-000000000001','932033')
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'code join waits during rotation');
SELECT extensions.ok(pg_temp.rotate_join_code(),'rotation can lock the parent while a join waits');
COMMIT;
SELECT extensions.is((SELECT count(*) FROM extensions.dblink_get_result('invitation_race') AS result(result text)),0::bigint,'rotated code is revalidated and cannot create a membership');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(result text);

-- The admin screen read "pending" before the recipient accepted. Its write
-- must recheck that state after the accepting transaction releases its lock.
UPDATE public.organization_invitations SET status='pending',accepted_at=NULL,accepted_by=NULL
WHERE token='ab140320-0000-4000-8000-000000000001';
BEGIN;
SELECT extensions.is(public.accept_organization_invitation('ab140300-0000-4000-8000-000000000001',
  'ab140320-0000-4000-8000-000000000001')->>'status','accepted','recipient accepts before admin cancellation commits');
SELECT extensions.dblink_send_query('invitation_race',$query$
  WITH cancelled AS (
    UPDATE public.organization_invitations SET status='cancelled'
    WHERE token='ab140320-0000-4000-8000-000000000001' AND status='pending' RETURNING id
  ) SELECT count(*) FROM cancelled
$query$);
SELECT pg_sleep(0.2);
SELECT extensions.is(extensions.dblink_is_busy('invitation_race'),1,'admin cancellation waits behind the recipient');
COMMIT;
SELECT extensions.is((SELECT affected FROM extensions.dblink_get_result('invitation_race') AS result(affected bigint)),
  0::bigint,'conditional cancellation reports zero changed rows');
SELECT * FROM extensions.dblink_get_result('invitation_race') AS result(affected bigint);
SELECT extensions.is((SELECT status::text FROM public.organization_invitations
  WHERE token='ab140320-0000-4000-8000-000000000001'),'accepted','acceptance still has its durable receipt');
SELECT extensions.dblink_disconnect('invitation_race');
DELETE FROM public.organizations WHERE id='ab140310-0000-4000-8000-000000000001';
DELETE FROM auth.users WHERE id IN ('ab140300-0000-4000-8000-000000000001','ab140300-0000-4000-8000-000000000002');
SELECT * FROM extensions.finish();

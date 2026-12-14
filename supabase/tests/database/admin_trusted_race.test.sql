-- Two real writers and an observer. The actors must be committed before either
-- writer connects. Only these disposable, namespaced fixtures are removed.
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT extensions.plan(8);

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) VALUES
  ('fe991000-0000-4000-8000-000000000001','authenticated','authenticated','grant-race-admin@local.test','{"is_super_admin":true}','{}'),
  ('fe991000-0000-4000-8000-000000000002','authenticated','authenticated','grant-race-commit@local.test','{}','{}'),
  ('fe991000-0000-4000-8000-000000000003','authenticated','authenticated','grant-race-abort@local.test','{}','{}');

-- On the isolated Supabase stack, the container interface requires password
-- authentication. dblink cannot use the trusted loopback as a non-superuser.
SELECT extensions.dblink_connect(writer,
  'hostaddr=' || host(inet_server_addr()) ||
  ' port=' || current_setting('port') || ' dbname=' || current_database() ||
  ' user=' || current_user || ' password=' || current_user || ' sslmode=disable')
FROM (VALUES ('applicant'),('reviewer')) AS writers(writer);
SELECT extensions.dblink_exec(writer, $sql$
  SET statement_timeout='12s';
  SET idle_in_transaction_session_timeout='15s';
  SET request.jwt.claims='{"role":"service_role"}'
$sql$) FROM (VALUES ('applicant'),('reviewer')) AS writers(writer);
SELECT extensions.dblink_exec('reviewer','SET ROLE service_role');

CREATE FUNCTION pg_temp.race_grant(member_id uuid, persist boolean)
RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE
  applicant_pid integer;
  reviewer_pid integer;
  outcome text;
  deadline timestamptz;
  scenario text := CASE WHEN persist THEN 'commit' ELSE 'rollback' END;
BEGIN
  SELECT pid INTO applicant_pid FROM extensions.dblink('applicant','SELECT pg_backend_pid()') AS r(pid integer);
  SELECT pid INTO reviewer_pid FROM extensions.dblink('reviewer','SELECT pg_backend_pid()') AS r(pid integer);
  PERFORM extensions.dblink_exec('applicant','BEGIN');
  PERFORM extensions.dblink_exec('applicant',format(
    'INSERT INTO public.trusted_member(id,user_id,name,email) VALUES (%1$L,%1$L,%2$L,%3$L)',
    member_id,'Fictional applicant',scenario || '@local.test'));
  PERFORM extensions.dblink_send_query('reviewer',format(
    'SELECT public.grant_trusted_membership(%L,%L)','fe991000-0000-4000-8000-000000000001',member_id));

  deadline := clock_timestamp() + interval '5 seconds';
  WHILE NOT (applicant_pid = ANY(pg_blocking_pids(reviewer_pid)))
    AND extensions.dblink_is_busy('reviewer') = 1 AND clock_timestamp() < deadline
  LOOP
    PERFORM pg_sleep(0.01);
  END LOOP;
  RETURN NEXT extensions.ok(applicant_pid = ANY(pg_blocking_pids(reviewer_pid)),
    scenario || ': grant is blocked by the uncommitted application');
  PERFORM extensions.dblink_exec('applicant',CASE WHEN persist THEN 'COMMIT' ELSE 'ROLLBACK' END);
  SELECT result INTO outcome FROM extensions.dblink_get_result('reviewer') AS r(result text);
  -- Drain the terminal result so the same session can be used again.
  PERFORM * FROM extensions.dblink_get_result('reviewer') AS r(result text);

  RETURN NEXT extensions.is(outcome,CASE WHEN persist THEN 'exists' ELSE 'added' END,
    scenario || ': the waiting grant reports the actual outcome');
  RETURN NEXT extensions.ok((SELECT CASE WHEN persist THEN t.status IS NULL AND p.trusted_member IS NOT TRUE
      ELSE t.status AND p.trusted_member END
    FROM public.trusted_member t JOIN public.profiles p ON p.id=t.user_id WHERE t.user_id=member_id),
    scenario || ': the surviving decision matches the profile');
  RETURN NEXT extensions.is((SELECT count(*) FROM public.notifications
      WHERE user_id=member_id AND action_url='/trusted-member'),CASE WHEN persist THEN 0 ELSE 1 END::bigint,
    scenario || ': only a successful grant creates a notification');
END;
$$;

SELECT * FROM pg_temp.race_grant('fe991000-0000-4000-8000-000000000002',true);
SELECT * FROM pg_temp.race_grant('fe991000-0000-4000-8000-000000000003',false);
SELECT extensions.dblink_disconnect('applicant');
SELECT extensions.dblink_disconnect('reviewer');

SET request.jwt.claims='{"role":"service_role","is_super_admin":true}';
DELETE FROM public.trusted_member WHERE user_id IN
  ('fe991000-0000-4000-8000-000000000002','fe991000-0000-4000-8000-000000000003');
DELETE FROM auth.users WHERE id IN
  ('fe991000-0000-4000-8000-000000000001','fe991000-0000-4000-8000-000000000002','fe991000-0000-4000-8000-000000000003');
RESET request.jwt.claims;
SELECT * FROM extensions.finish();

-- Rollback-only review rehearsal on an owned, unseeded local Supabase stack.
-- Run separately at the approved 740 and 741 ledgers. A second connection
-- models an admitted database transaction; it makes no persistent changes.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT extensions.no_plan();

SELECT extensions.dblink_connect('prior_org_writer',
  CASE WHEN inet_server_addr() IS NULL THEN 'host=' || current_setting('unix_socket_directories')
       ELSE 'hostaddr=' || host(inet_server_addr()) END
  || ' port=' || current_setting('port') || ' dbname=' || current_database()
  || ' user=' || current_user || ' password=' || current_user || ' sslmode=disable');
SELECT extensions.dblink_exec('prior_org_writer', 'BEGIN');
SELECT extensions.dblink_exec('prior_org_writer', 'SET LOCAL idle_in_transaction_session_timeout = ''15s''');
SELECT extensions.dblink_exec('prior_org_writer',
  'UPDATE public.organization_members SET status = status WHERE false');
SELECT extensions.throws_ok(
  $$LOCK TABLE public.organization_members IN SHARE ROW EXCLUSIVE MODE NOWAIT$$,
  '55P03', NULL, 'hold cannot take effect while an admitted writer owns the table lock');
SELECT extensions.dblink_exec('prior_org_writer', 'COMMIT');
SELECT extensions.dblink_disconnect('prior_org_writer');
SELECT extensions.lives_ok(
  $$LOCK TABLE public.organizations, public.organization_members, public.organization_invitations,
      public.organization_autojoin_suppressions IN SHARE ROW EXCLUSIVE MODE NOWAIT$$,
  'all hold targets can be acquired together once the earlier transaction commits');
-- The locks above model installing the triggers. In a rollout the installer
-- commits promptly so ordinary non-membership updates to organizations resume.
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('f1741000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
       'authenticated','authenticated','cutover-' || n || '@example.test',now(),'{}','{}',now(),now()
FROM generate_series(1,4) n;
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('f1741001-0000-4000-8000-000000000001','Cutover rehearsal','cutover-rehearsal','school','941217');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
VALUES ('f1741001-0000-4000-8000-000000000001','f1741000-0000-4000-8000-000000000001','admin','active');
INSERT INTO public.organization_invitations(id,organization_id,email,role,token,invited_by)
VALUES ('f1741002-0000-4000-8000-000000000001','f1741001-0000-4000-8000-000000000001',
        'cutover-2@example.test','staff','f1741003-0000-4000-8000-000000000001','f1741000-0000-4000-8000-000000000001');

CREATE FUNCTION pg_temp.reject_organization_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Organization membership changes are temporarily paused.' USING ERRCODE = '55006';
END;
$$;
REVOKE ALL ON FUNCTION pg_temp.reject_organization_change() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.reject_organization_change() TO postgres;
DO $$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY['public.organization_members'::regclass,
    'public.organization_invitations'::regclass,'public.organization_autojoin_suppressions'::regclass]
  LOOP
    EXECUTE format('CREATE TRIGGER review_org_write_hold BEFORE INSERT OR UPDATE OR DELETE ON %s
                    FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_organization_change()', target);
    EXECUTE format('CREATE TRIGGER review_org_truncate_hold BEFORE TRUNCATE ON %s
                    FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.reject_organization_change()', target);
  END LOOP;
END;
$$;
CREATE TRIGGER review_org_lifecycle_hold BEFORE INSERT OR DELETE ON public.organizations
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_organization_change();
CREATE TRIGGER review_org_truncate_hold BEFORE TRUNCATE ON public.organizations
FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.reject_organization_change();
CREATE TRIGGER review_org_settings_hold BEFORE UPDATE ON public.organizations
FOR EACH ROW WHEN (
  (OLD.join_code, OLD.auto_join_domain, OLD.staff_join_token, OLD.staff_join_token_created_at,
   OLD.staff_join_token_expires_at, OLD.staff_join_token_issued_by) IS DISTINCT FROM
  (NEW.join_code, NEW.auto_join_domain, NEW.staff_join_token, NEW.staff_join_token_created_at,
   NEW.staff_join_token_expires_at, NEW.staff_join_token_issued_by)
) EXECUTE FUNCTION pg_temp.reject_organization_change();

SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($$INSERT INTO public.organization_members(organization_id,user_id,role,status)
  VALUES ('f1741001-0000-4000-8000-000000000001','f1741000-0000-4000-8000-000000000002','staff','active')$$,
  '55006', NULL, 'service-role direct membership creation is held');
SELECT extensions.throws_ok($$UPDATE public.organization_invitations SET status='accepted'
  WHERE id='f1741002-0000-4000-8000-000000000001'$$, '55006', NULL, 'legacy invitation finalization is held');
SELECT extensions.throws_ok($$SELECT * FROM public.join_organization_with_code(
  'f1741000-0000-4000-8000-000000000002','941217')$$, '55006', NULL, 'code join is held at either ledger');
SELECT extensions.throws_ok($$SELECT public.manage_organization_staff_invite(
  'f1741000-0000-4000-8000-000000000001','f1741001-0000-4000-8000-000000000001','generate')$$,
  '55006', NULL, 'staff link rotation is held');
SELECT extensions.lives_ok($$SELECT public.manage_organization_staff_invite(
  'f1741000-0000-4000-8000-000000000001','f1741001-0000-4000-8000-000000000001','get')$$,
  'authorized staff link read remains available');
SELECT extensions.throws_ok($$INSERT INTO public.organization_autojoin_suppressions(organization_id,user_id)
  VALUES ('f1741001-0000-4000-8000-000000000001','f1741000-0000-4000-8000-000000000002')$$,
  '55006', NULL, 'domain autojoin suppression changes are held');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"f1741000-0000-4000-8000-000000000001","role":"authenticated"}',true);
SELECT extensions.throws_ok($$UPDATE public.organization_invitations SET status='cancelled'
  WHERE id='f1741002-0000-4000-8000-000000000001'$$, '55006', NULL, 'authenticated admin cancellation is held');
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE organization_id='f1741001-0000-4000-8000-000000000001'), 1::bigint, 'membership read remains available');
RESET ROLE;

SELECT extensions.throws_ok($$UPDATE public.organizations SET join_code='941218'
  WHERE id='f1741001-0000-4000-8000-000000000001'$$, '55006', NULL, 'join-code rotation is held');
SELECT extensions.throws_ok($$INSERT INTO public.organizations(name,username,type,join_code)
  VALUES ('Another fictional org','cutover-other','school','941218')$$,'55006',NULL,'organization creation is held before parent insertion');
SELECT extensions.throws_ok($$DELETE FROM auth.users WHERE id='f1741000-0000-4000-8000-000000000001'$$,
  '55006', NULL, 'deletion that cascades into a membership or invitation is held');
SELECT extensions.lives_ok($$UPDATE public.organizations SET name='Rehearsal renamed', auto_join_domain=auto_join_domain
  WHERE id='f1741001-0000-4000-8000-000000000001'$$,'unrelated organization edit with unchanged join settings succeeds');
SELECT extensions.lives_ok($$UPDATE auth.users SET last_sign_in_at=now()
  WHERE id='f1741000-0000-4000-8000-000000000001'$$, 'ordinary Auth metadata update succeeds');
SELECT extensions.lives_ok($$DELETE FROM auth.users WHERE id='f1741000-0000-4000-8000-000000000003'$$,
  'unaffiliated account deletion succeeds when cascades touch zero protected rows');
SELECT extensions.lives_ok($$INSERT INTO storage.objects(bucket_id,name) VALUES ('waiver-uploads','cutover-test/fictional.pdf')$$,
  'unrelated Storage metadata insert succeeds');
-- Invoking this exact post-741 function through dynamic SQL keeps the same fixture valid on 740.
SELECT extensions.throws_ok($$SELECT public.accept_organization_invitation(
  'f1741000-0000-4000-8000-000000000002','f1741003-0000-4000-8000-000000000001')$$,
  '55006',NULL,'atomic acceptance is also held on the target ledger')
WHERE to_regprocedure('public.accept_organization_invitation(uuid,uuid)') IS NOT NULL;
SELECT extensions.is((SELECT status::text FROM public.organization_invitations
  WHERE id='f1741002-0000-4000-8000-000000000001'), 'pending', 'refused writes leave invitation pending');
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE user_id='f1741000-0000-4000-8000-000000000002'),0::bigint,'refused writes leave no new membership');

DO $$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY['public.organization_members'::regclass,
    'public.organization_invitations'::regclass,'public.organization_autojoin_suppressions'::regclass]
  LOOP
    EXECUTE format('DROP TRIGGER review_org_write_hold ON %s', target);
    EXECUTE format('DROP TRIGGER review_org_truncate_hold ON %s', target);
  END LOOP;
END;
$$;
DROP TRIGGER review_org_lifecycle_hold ON public.organizations;
DROP TRIGGER review_org_truncate_hold ON public.organizations;
DROP TRIGGER review_org_settings_hold ON public.organizations;
DROP FUNCTION pg_temp.reject_organization_change();
SELECT extensions.is((SELECT count(*) FROM pg_trigger WHERE tgname IN
  ('review_org_write_hold','review_org_truncate_hold','review_org_lifecycle_hold','review_org_settings_hold')),
  0::bigint, 'all rehearsal guards were removed');
SELECT extensions.is((SELECT join_status FROM public.join_organization_with_code(
  'f1741000-0000-4000-8000-000000000004','941217')), 'joined', 'code join works after reopening');
SELECT * FROM extensions.finish();
ROLLBACK;

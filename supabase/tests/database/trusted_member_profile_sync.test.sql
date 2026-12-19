BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(13);

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('d23c1901-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated',
 'trusted-sync-'||n||'@local.test',now(),'{}','{}',now(),now() FROM generate_series(1,3) n;
SELECT extensions.ok(NOT has_function_privilege('authenticated', fn, 'EXECUTE')
  AND NOT has_function_privilege('anon', fn, 'EXECUTE')
  AND NOT (SELECT prosecdef FROM pg_proc WHERE oid=fn::regprocedure),
  fn || ' is an invoker trigger inaccessible to browser roles')
FROM (VALUES ('public.clear_trusted_member_on_delete()'),('public.sync_profiles_trusted_from_tm()')) s(fn);

SET LOCAL request.jwt.claims='{"sub":"d23c1901-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason)
VALUES ('d23c1901-0000-4000-8000-000000000001','Local applicant','trusted-sync-1@local.test','Local example');
SELECT extensions.ok(current_setting('app.allow_trusted_sync',true) IS DISTINCT FROM 'true',
 'applying for membership leaves no trusted-profile write permission');
SELECT extensions.throws_ok($$UPDATE public.profiles SET trusted_member=true
 WHERE id='d23c1901-0000-4000-8000-000000000001'$$, 'P0001','Editing column "trusted_member" is not allowed',
 'an applicant cannot approve their own profile later in the same transaction');
RESET ROLE;

SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
INSERT INTO public.trusted_member(id,user_id,status,name,email,reason)
SELECT id,id,true,'Local organizer',email,'Local example' FROM public.profiles
WHERE id IN ('d23c1901-0000-4000-8000-000000000002','d23c1901-0000-4000-8000-000000000003');
SELECT extensions.is((SELECT count(*) FROM public.profiles
 WHERE id IN ('d23c1901-0000-4000-8000-000000000002','d23c1901-0000-4000-8000-000000000003') AND trusted_member),2::bigint,
 'approval still updates the intended profiles');
SELECT extensions.ok(current_setting('app.allow_trusted_sync',true) IS DISTINCT FROM 'true',
 'approval returns control with profile protection enabled');
-- Model deletion in a fresh request independently of the approval trigger.
SET LOCAL app.allow_trusted_sync='false';
DELETE FROM public.trusted_member WHERE user_id='d23c1901-0000-4000-8000-000000000003';
SELECT extensions.is((SELECT trusted_member FROM public.profiles WHERE id='d23c1901-0000-4000-8000-000000000003'),
 false,'revoking approval clears the profile');
SELECT extensions.is(current_setting('app.allow_trusted_sync',true),'false','revocation restores the caller setting');

SELECT extensions.is(public.begin_account_deletion('d23c1901-0000-4000-8000-000000000002',
 'd23c1901-0000-4000-8000-000000000002')->>'phase','external_pending',
 'an approved member can complete the database phase of account deletion');
SELECT extensions.is(public.begin_account_deletion('d23c1901-0000-4000-8000-000000000002',
 'd23c1901-0000-4000-8000-000000000002')->>'phase','external_pending',
 'retrying the same request returns its pending cleanup receipt');
SELECT extensions.is(public.begin_account_deletion('d23c1901-0000-4000-8000-000000000001',
 'd23c1901-0000-4000-8000-000000000001')->>'phase','external_pending',
 'a pending applicant can delete their account');
SELECT extensions.ok(NOT EXISTS (SELECT FROM public.trusted_member
 WHERE user_id IN ('d23c1901-0000-4000-8000-000000000001','d23c1901-0000-4000-8000-000000000002'))
 AND NOT EXISTS (SELECT FROM public.profiles
 WHERE id IN ('d23c1901-0000-4000-8000-000000000001','d23c1901-0000-4000-8000-000000000002')),
 'successful deletion leaves neither personal profile nor application');
SELECT extensions.is(current_setting('app.allow_trusted_sync',true),'false','the account operation cannot leave a sync override');
RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(13);
SELECT extensions.ok(has_function_privilege('service_role',signature,'EXECUTE')
  AND NOT has_function_privilege('anon',signature,'EXECUTE')
  AND NOT has_function_privilege('authenticated',signature,'EXECUTE')
  AND NOT (SELECT prosecdef FROM pg_proc WHERE oid=signature::regprocedure),
  'confirmation is an unprivileged service-only operation')
FROM (VALUES ('public.join_confirmed_organization(uuid,uuid,text)')) s(signature);
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('dc3c1901-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated',
 'confirmed-join-'||n||'@local.test',now(),'{}','{}',now(),now() FROM generate_series(1,3) n;
INSERT INTO public.organizations(id,name,username,type,join_code) VALUES
 ('dc3c1902-0000-4000-8000-000000000001','First local club','first-confirmed','school','103129'),
 ('dc3c1902-0000-4000-8000-000000000002','Second local club','second-confirmed','school','103130');
INSERT INTO public.organization_members(organization_id,user_id,role,status) VALUES
 ('dc3c1902-0000-4000-8000-000000000001','dc3c1901-0000-4000-8000-000000000002','staff','inactive'),
 ('dc3c1902-0000-4000-8000-000000000001','dc3c1901-0000-4000-8000-000000000003','member','pending');
INSERT INTO public.organization_autojoin_suppressions(organization_id,user_id)
SELECT 'dc3c1902-0000-4000-8000-000000000001',id FROM auth.users WHERE id::text LIKE 'dc3c1901-0000-4000-8000-%';

SET LOCAL ROLE service_role;
SELECT extensions.is_empty($$SELECT * FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000001','dc3c1902-0000-4000-8000-000000000001','103130')$$,
 'a code from another group cannot enroll the member');
UPDATE public.organizations SET join_code='103131' WHERE id='dc3c1902-0000-4000-8000-000000000001';
UPDATE public.organizations SET join_code='103129' WHERE id='dc3c1902-0000-4000-8000-000000000002';
SELECT extensions.is_empty($$SELECT * FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000001','dc3c1902-0000-4000-8000-000000000001','103129')$$,
 'reassignment after review fails closed');
SELECT extensions.is_empty($$SELECT * FROM public.organization_members
 WHERE user_id='dc3c1901-0000-4000-8000-000000000001'$$,'a stale confirmation writes no membership');
SELECT extensions.is_empty($$SELECT * FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000001',NULL,'103131')$$,'no organization is never a wildcard');
SELECT extensions.is_empty($$SELECT * FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000001','dc3c1902-0000-4000-8000-000000000001','103131x')$$,
 'codes must contain exactly six digits');
SELECT extensions.results_eq($$SELECT organization_username,join_status FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000001','dc3c1902-0000-4000-8000-000000000001','103131')$$,
 $$VALUES ('first-confirmed'::text,'joined'::text)$$,'confirmation enrolls in the reviewed group');
SELECT extensions.is((SELECT join_status FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000001','dc3c1902-0000-4000-8000-000000000001','103131')),
 'already_member','retries return the existing membership');
SELECT extensions.results_eq($$SELECT role::text,status::text FROM public.organization_members
 WHERE user_id='dc3c1901-0000-4000-8000-000000000001'$$,$$VALUES ('member'::text,'active'::text)$$,
 'one active ordinary membership is created');
SELECT extensions.is((SELECT join_status FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000002','dc3c1902-0000-4000-8000-000000000001','103131')),
 'already_member','an inactive membership remains restricted');
SELECT extensions.is((SELECT join_status FROM public.join_confirmed_organization(
 'dc3c1901-0000-4000-8000-000000000003','dc3c1902-0000-4000-8000-000000000001','103131')),
 'already_member','a pending membership is preserved');
RESET ROLE;
SELECT extensions.results_eq($$SELECT role::text,status::text FROM public.organization_members
 WHERE organization_id='dc3c1902-0000-4000-8000-000000000001' ORDER BY user_id$$,
 $$VALUES ('member','active'),('staff','inactive'),('member','pending')$$,'no existing role or status changed');
SELECT extensions.results_eq($$SELECT user_id FROM public.organization_autojoin_suppressions
 WHERE organization_id='dc3c1902-0000-4000-8000-000000000001' ORDER BY user_id$$,
 $$VALUES ('dc3c1901-0000-4000-8000-000000000002'::uuid),('dc3c1901-0000-4000-8000-000000000003'::uuid)$$,
 'only a newly enrolled member clears their own enrollment suppression');
SELECT * FROM extensions.finish();
ROLLBACK;

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();
SELECT extensions.ok(has_function_privilege('service_role','public.review_organization_staff_invite(uuid,uuid,text,text,integer)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.review_organization_staff_invite(uuid,uuid,text,text,integer)','EXECUTE')
 AND NOT has_function_privilege('anon','public.review_organization_staff_invite(uuid,uuid,text,text,integer)','EXECUTE'),
 'only the service may supply the MFA-checked actor');
SELECT extensions.ok((SELECT prosecdef AND provolatile='v' AND proconfig=ARRAY['search_path=""'] FROM pg_proc
 WHERE oid='public.review_organization_staff_invite(uuid,uuid,text,text,integer)'::regprocedure),
 'live authorization and version checks use a fixed search path');
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES ('fc750300-0000-4000-8000-000000000001','authenticated','authenticated','staff-review-1@local.test','{}','{}'),
 ('fc750300-0000-4000-8000-000000000002','authenticated','authenticated','staff-review-2@local.test','{}','{}');
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('fc750300-0000-4000-8000-000000000010','Staff review fixture','staff-review-check','school','970753');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
SELECT 'fc750300-0000-4000-8000-000000000010',id,'admin','active' FROM auth.users
WHERE id IN ('fc750300-0000-4000-8000-000000000001','fc750300-0000-4000-8000-000000000002');

SET LOCAL ROLE service_role;
CREATE TEMP TABLE staff_fixture AS SELECT
 'fc750300-0000-4000-8000-000000000001'::uuid AS actor,
 'fc750300-0000-4000-8000-000000000002'::uuid AS officer,
 'fc750300-0000-4000-8000-000000000010'::uuid AS org;
CREATE TEMP TABLE reviews(label text PRIMARY KEY,result jsonb NOT NULL);
INSERT INTO reviews SELECT 'empty',public.review_organization_staff_invite(actor,org,'get') FROM staff_fixture;
SELECT extensions.is(result->>'state','none','initial state is absent') FROM reviews WHERE label='empty';
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(actor,org,'generate') FROM staff_fixture$$,
 'P0002',NULL,'a missing review cannot generate a capability');
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(officer,org,'generate',result->>'version')
 FROM staff_fixture,reviews WHERE label='empty'$$,'P0002',NULL,'a different admin cannot reuse the open review');
INSERT INTO reviews SELECT 'first',public.review_organization_staff_invite(actor,org,'generate',result->>'version',7)
 FROM staff_fixture,reviews WHERE label='empty';
SELECT extensions.ok(result->>'state'='active' AND result->>'token' IS NOT NULL AND
 (result->>'expiresAt')::timestamptz BETWEEN now()+interval '6 days' AND now()+interval '8 days',
 'the seven-day link is active') FROM reviews WHERE label='first';
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(actor,org,'generate',result->>'version')
 FROM staff_fixture,reviews WHERE label='empty'$$,'P0002',NULL,'lost generation response cannot rotate the new link');
SELECT extensions.is(public.review_organization_staff_invite(actor,org,'get'),result,
 'another read recovers the same link and version') FROM staff_fixture,reviews WHERE label='first';
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(actor,org,'generate',result->>'version')
 FROM staff_fixture,reviews WHERE label='first'$$,'P0002',NULL,'a current active link requires explicit replacement');
INSERT INTO reviews SELECT 'second',public.review_organization_staff_invite(actor,org,'replace',result->>'version',30)
 FROM staff_fixture,reviews WHERE label='first';
SELECT extensions.isnt(a.result->>'token',b.result->>'token','a reviewed replacement rotates the link')
 FROM reviews a,reviews b WHERE a.label='first' AND b.label='second';
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(actor,org,'revoke',result->>'version')
 FROM staff_fixture,reviews WHERE label='first'$$,'P0002',NULL,'stale revocation does not revoke a newer link');
UPDATE public.organization_members SET status='inactive' FROM staff_fixture WHERE organization_id=org AND user_id=actor;
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(actor,org,'get') FROM staff_fixture$$,
 '42501',NULL,'a former admin cannot read a link');
INSERT INTO reviews SELECT 'inactive',public.review_organization_staff_invite(officer,org,'get') FROM staff_fixture;
SELECT extensions.ok(result->>'state'='inactive' AND result->>'token' IS NULL,
 'a departed issuer leaves no shareable link') FROM reviews WHERE label='inactive';
INSERT INTO reviews SELECT 'renewed',public.review_organization_staff_invite(officer,org,'generate',result->>'version')
 FROM staff_fixture,reviews WHERE label='inactive';
UPDATE public.organizations SET staff_join_token_expires_at=now()-interval '1 day' FROM staff_fixture WHERE id=org;
INSERT INTO reviews SELECT 'expired',public.review_organization_staff_invite(officer,org,'get') FROM staff_fixture;
SELECT extensions.ok(result->>'state'='expired' AND result->>'token' IS NULL,
 'expired link is distinct from never generated, with no shareable value') FROM reviews WHERE label='expired';
INSERT INTO reviews SELECT 'cleared',public.review_organization_staff_invite(officer,org,'revoke',result->>'version')
 FROM staff_fixture,reviews WHERE label='expired';
SELECT extensions.ok(result->>'state'='none' AND result->>'token' IS NULL,'revoke clears the capability')
 FROM reviews WHERE label='cleared';
SELECT extensions.throws_ok($$SELECT public.review_organization_staff_invite(actor,org,'generate',result->>'version')
 FROM staff_fixture,reviews WHERE label='empty'$$,'42501',NULL,'membership revocation still wins over a stale review');
RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(21);

SELECT extensions.ok(has_function_privilege('service_role', signature, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', signature, 'EXECUTE')
  AND NOT has_function_privilege('anon', signature, 'EXECUTE'),
  'only a service can provide the creator ID')
FROM (VALUES ('public.create_organization_with_admin(uuid,uuid,text,text,text,text,text,text,boolean)')) s(signature);
SELECT extensions.ok(NOT has_function_privilege('authenticated','private.organization_creation_slots(uuid)','EXECUTE')
 AND NOT has_function_privilege('anon','private.organization_creation_slots(uuid)','EXECUTE')
 AND NOT has_function_privilege('service_role','private.organization_creation_slots(uuid)','EXECUTE'),
 'arbitrary creator eligibility is private');

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('d23c1900-0000-4000-8000-000000000001','authenticated','authenticated','creator-1@local.test',now(),'{}','{}',now(),now()),
 ('d23c1900-0000-4000-8000-000000000002','authenticated','authenticated','creator-2@local.test',now(),'{}','{}',now(),now());

SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description',NULL,'school','921823',false)$q$,
 '42501',NULL,'an untrusted actor cannot be provisioned');
RESET ROLE;

SET LOCAL request.jwt.claims='{"sub":"d23c1900-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
 ('d23c1900-0000-4000-8000-000000000001','Fictional organizer','creator-1@local.test','Fictional organizational setup');
RESET ROLE;
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
UPDATE public.trusted_member SET status=true WHERE user_id='d23c1900-0000-4000-8000-000000000001';
RESET ROLE;
SET LOCAL request.jwt.claims='{"sub":"d23c1900-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
 ('d23c1900-0000-4000-8000-000000000002','Fictional organizer','creator-2@local.test','Fictional organizational setup');
RESET ROLE;
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
UPDATE public.trusted_member SET status=true WHERE user_id='d23c1900-0000-4000-8000-000000000002';
RESET ROLE;

-- Simulate a failure between the two writes, including a silent row refusal.
CREATE FUNCTION pg_temp.deny_founder() RETURNS trigger
  LANGUAGE plpgsql SET search_path='' AS $$BEGIN RETURN NULL; END;$$;
REVOKE ALL ON FUNCTION pg_temp.deny_founder() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pg_temp.deny_founder() TO postgres;
CREATE TRIGGER test_deny_founder BEFORE INSERT ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION pg_temp.deny_founder();
SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description',NULL,'school','921823',false)$q$,
 '23514',NULL,'a failed administrator insert aborts creation');
RESET ROLE;
DROP TRIGGER test_deny_founder ON public.organization_members;
SELECT extensions.is((SELECT count(*) FROM public.organizations WHERE created_by='d23c1900-0000-4000-8000-000000000001'),
 0::bigint,'administrator failure leaves no orphan or quota charge');

SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description','data:unsafe','school','921823',false)$q$,
 '22023',NULL,'unsupported website protocols are rejected');
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'join','Local example description',NULL,'school','921823',false)$q$,
 '23514',NULL,'reserved slugs are still rejected');
SELECT extensions.is(public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description',NULL,'school','921823',false)->>'created','true','one request creates an organization');
SELECT extensions.is(public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description',NULL,'school','921824',false)->>'created','false','a replay confirms the original group even at the quota');
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Changed group',
   'fictional-setup','Local example description',NULL,'school','921823',false)$q$,
 'PT409',NULL,'a replay cannot replace the submitted details');
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description',NULL,'school','921823',true)$q$,
 'PT409',NULL,'a replay cannot disclose the roster');
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000004','Other club',
   'different-setup','Local example description',NULL,'school','921829',false)$q$,
 'PT429',NULL,'a different request obeys the same creation limit');
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000002','d23c1900-0000-4000-8000-000000000003','Other group',
   'setup-other','Local example description',NULL,'school','921823',false)$q$,
 '23505',NULL,'a join code collision leaves the request retryable');
SELECT extensions.is(public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000002','d23c1900-0000-4000-8000-000000000003','Other group',
   'setup-other','Local example description',NULL,'school','921826',true)->>'created',
 'true','different actors can safely reuse a request ID');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM public.organizations o
 JOIN public.organization_members m ON m.organization_id=o.id AND m.user_id=o.created_by
 WHERE o.created_by='d23c1900-0000-4000-8000-000000000001' AND m.role='admin' AND m.status='active'
   AND o.join_code='921823' AND NOT o.show_members_publicly AND NOT o.verified
   AND o.auto_join_domain IS NULL),1::bigint,'one private unverified group and active founder, original code intact');
SELECT extensions.is((SELECT count(DISTINCT id) FROM public.organizations
 WHERE created_by IN ('d23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000002')),2::bigint,'submission identities are scoped to the creator');

SET LOCAL request.jwt.claims='{"sub":"d23c1900-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is(private.can_current_user_create_organization(),false,'direct inserts share the limit');
SELECT extensions.throws_ok($q$UPDATE public.organizations SET created_at=now()-interval '30 days'
  WHERE username='fictional-setup'$q$,'42501',NULL,'an admin cannot reset the cooldown clock');
RESET ROLE;

-- A lost response after handoff must not silently restore the old admin.
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
INSERT INTO public.organization_members(organization_id,user_id,role,status)
 SELECT id,'d23c1900-0000-4000-8000-000000000002','admin','active' FROM public.organizations WHERE username='fictional-setup';
UPDATE public.organization_members SET role='member'
  WHERE user_id='d23c1900-0000-4000-8000-000000000001' AND organization_id=(SELECT id FROM public.organizations WHERE username='fictional-setup');
SELECT extensions.throws_ok($q$SELECT public.create_organization_with_admin(
   'd23c1900-0000-4000-8000-000000000001','d23c1900-0000-4000-8000-000000000003','Fictional club',
   'fictional-setup','Local example description',NULL,'school','921823',false)$q$,
 '42501',NULL,'a removed administrator cannot replay their creation receipt');
SELECT extensions.is((SELECT role::text FROM public.organization_members WHERE user_id='d23c1900-0000-4000-8000-000000000001'),
 'member','recovery never grants a role');
RESET ROLE;

-- A legacy client still gets its ordinary INSERT, with a server timestamp.
UPDATE public.organizations SET created_at=now()-interval '30 days' WHERE username='fictional-setup';
SET LOCAL request.jwt.claims='{"sub":"d23c1900-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.organizations(name,username,type,join_code,created_by,created_at)
 VALUES ('Legacy club','fictional-legacy','school','921828','d23c1900-0000-4000-8000-000000000001',now()-interval '30 days');
SELECT extensions.is(private.can_current_user_create_organization(),false,'caller-supplied dates cannot bypass the limit on insert');
RESET ROLE;

SELECT * FROM extensions.finish();
ROLLBACK;

-- An individual choice cannot open a private directory or affect staff access.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(17);

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('fd192000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'authenticated','authenticated','fictional-listing-'||n||'@local.test',now(),'{}','{}',now(),now()
FROM generate_series(1,4) n;
INSERT INTO public.organizations(id,name,username,type,join_code,show_members_publicly)
VALUES ('fd192100-0000-4000-8000-000000000001','Public group','test-listing-regular','school','924760',true),
  ('fd192100-0000-4000-8000-000000000002','Private group','test-listing-closed','school','924761',false),
  ('fd192100-0000-4000-8000-000000000003','Managed chapter','test-listing-managed','school','924762',true);
INSERT INTO public.organization_members(organization_id,user_id,role,status,is_visible)
SELECT o.id,('fd192000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  CASE WHEN n=1 THEN 'admin' ELSE 'member' END,'active',n<>3
FROM public.organizations o CROSS JOIN generate_series(1,3) n
WHERE o.username IN ('test-listing-regular','test-listing-closed','test-listing-managed');
INSERT INTO public.organization_plugin_installs(organization_id,plugin_key,installed_version,configuration,installed_by)
VALUES('fd192100-0000-4000-8000-000000000003','dvhs-csf','0.1.0','{}','fd192000-0000-4000-8000-000000000001');
CREATE TEMP TABLE original_access AS SELECT id,role,status,access_revision,organization_id,user_id,is_visible
  FROM public.organization_members WHERE user_id='fd192000-0000-4000-8000-000000000002';

SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE user_id='fd192000-0000-4000-8000-000000000002' AND public_listing_enabled),0::bigint,
  'new memberships start off the public list');
SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE organization_id='fd192100-0000-4000-8000-000000000001'),0::bigint,
  'public visitors cannot enumerate memberships before opt-in');
SELECT extensions.is((SELECT public_member_count FROM public.organization_public_read_model
  WHERE username='test-listing-regular'),0,'the count excludes unlisted memberships');

SET LOCAL ROLE service_role;
UPDATE public.organization_members SET public_listing_enabled=true
  WHERE user_id IN ('fd192000-0000-4000-8000-000000000002','fd192000-0000-4000-8000-000000000003');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM original_access expected JOIN public.organization_members current
  USING (id,role,status,access_revision,organization_id,user_id,is_visible)),3::bigint,
  'listing leaves identity, role, status, access revision and system visibility unchanged');

SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE organization_id='fd192100-0000-4000-8000-000000000001'),1::bigint,
  'an eligible opted-in membership is visible directly');
SELECT extensions.is((SELECT user_id FROM public.organization_public_member_read_model
  WHERE organization_id='fd192100-0000-4000-8000-000000000001'),'fd192000-0000-4000-8000-000000000002'::uuid,
  'the preference never reopens an administratively hidden membership');
SELECT extensions.is((SELECT public_member_count FROM public.organization_public_read_model
  WHERE username='test-listing-regular'),1,'only listed memberships count');
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE organization_id IN
  ('fd192100-0000-4000-8000-000000000002','fd192100-0000-4000-8000-000000000003')),0::bigint,
  'neither a closed group nor a private chapter exposes a roster to guests');
SELECT extensions.is((SELECT show_members_publicly FROM public.organization_public_read_model
  WHERE username='test-listing-managed'),false,'private chapter always has a private directory');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"fd192000-0000-4000-8000-000000000004","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE organization_id='fd192100-0000-4000-8000-000000000001'),1::bigint,
  'a signed-in visitor sees the same list');
SELECT extensions.is((SELECT count(*) FROM public.organization_public_member_read_model
  WHERE organization_id='fd192100-0000-4000-8000-000000000003'),0::bigint,
  'sign-in alone cannot reveal a protected chapter');
SET LOCAL request.jwt.claims='{"sub":"fd192000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.organization_members
  WHERE organization_id='fd192100-0000-4000-8000-000000000001'),3::bigint,
  'the internal admin roster is complete');
SELECT extensions.is((SELECT public_member_count FROM public.organization_public_read_model
  WHERE username='test-listing-regular'),1,'broader access does not inflate the public count');
SELECT extensions.throws_ok($$UPDATE public.organization_members SET public_listing_enabled=false
  WHERE organization_id='fd192100-0000-4000-8000-000000000001' AND user_id='fd192000-0000-4000-8000-000000000002'$$,
  '42501',NULL,'a direct admin update cannot change a personal preference');
SELECT extensions.throws_ok($$UPDATE public.organization_members SET is_visible=true
  WHERE organization_id='fd192100-0000-4000-8000-000000000001' AND user_id='fd192000-0000-4000-8000-000000000003'$$,
  '42501',NULL,'a direct admin update cannot relist managed hidden memberships');
SET LOCAL ROLE service_role;
UPDATE public.organization_members SET public_listing_enabled=false
  WHERE user_id='fd192000-0000-4000-8000-000000000002' AND organization_id='fd192100-0000-4000-8000-000000000001';
SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(*) FROM public.organization_public_member_read_model
  WHERE organization_id='fd192100-0000-4000-8000-000000000001'),0::bigint,'opting out removes the listing');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM original_access expected JOIN public.organization_members current
  USING (id,role,status,access_revision,organization_id,user_id,is_visible)),3::bigint,
  'opting out does not revoke access or create another access transition');

SELECT * FROM extensions.finish();
ROLLBACK;

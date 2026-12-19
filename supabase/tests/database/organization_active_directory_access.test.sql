-- Directory counts, staff profile access and plugin audit records must agree
-- across direct queries and the public, security-invoker views.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(18);

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('fe192000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'authenticated','authenticated','fictional-directory-'||n||'@local.test',now(),'{}','{}',now(),now()
FROM generate_series(1,6) n;
INSERT INTO public.organizations(id,name,username,type,join_code,show_members_publicly)
VALUES ('fe192100-0000-4000-8000-000000000001','Fictional public group','fictional-directory-scope','school','914760',true);
INSERT INTO public.organization_members(organization_id,user_id,role,status,is_visible,public_listing_enabled)
SELECT 'fe192100-0000-4000-8000-000000000001',
  ('fe192000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,assigned_role,assigned_status,true,true
FROM (VALUES (1,'admin','active'), (2,'admin','inactive'), (3,'staff','active'),
  (4,'member','active'), (5,'staff','active')) fixture(n,assigned_role,assigned_status);
INSERT INTO public.plugin_audit_logs(id,organization_id,action) VALUES
  ('fe192200-0000-4000-8000-000000000001','fe192100-0000-4000-8000-000000000001','install.enabled'),
  ('fe192200-0000-4000-8000-000000000002',NULL,'plugin.updated');

SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE organization_id='fe192100-0000-4000-8000-000000000001'),
  4::bigint,'unauthenticated public access excludes inactive members');
SELECT extensions.is((SELECT public_member_count FROM public.organization_public_read_model WHERE id='fe192100-0000-4000-8000-000000000001'),
  4,'public counts exclude inactive members');
SELECT extensions.is((SELECT count(*) FROM public.organization_public_member_read_model WHERE organization_id='fe192100-0000-4000-8000-000000000001'),
  4::bigint,'the public directory agrees with its count');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"fe192000-0000-4000-8000-000000000006","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE organization_id='fe192100-0000-4000-8000-000000000001'),
  4::bigint,'a signed-in visitor sees only active public members');
SELECT extensions.is((SELECT count(*) FROM public.plugin_audit_logs WHERE id='fe192200-0000-4000-8000-000000000002'),
  0::bigint,'global plugin activity is private to platform operators');

SET LOCAL request.jwt.claims='{"sub":"fe192000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.profiles WHERE id='fe192000-0000-4000-8000-000000000004'),
  0::bigint,'a public organization cannot expose member profiles to an inactive admin');
SELECT extensions.is((SELECT count(*) FROM public.profiles WHERE id='fe192000-0000-4000-8000-000000000002'),
  1::bigint,'inactive admins keep personal profile access');
SELECT extensions.is((SELECT count(*) FROM public.organization_public_member_read_model WHERE organization_id='fe192100-0000-4000-8000-000000000001'),
  4::bigint,'self access cannot add an inactive person to the public directory');
SELECT extensions.is((SELECT count(*) FROM public.plugin_audit_logs WHERE id='fe192200-0000-4000-8000-000000000001'),
  0::bigint,'inactive admins cannot read organization plugin activity');

SET LOCAL request.jwt.claims='{"sub":"fe192000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE organization_id='fe192100-0000-4000-8000-000000000001'),
  5::bigint,'active admins retain access to the full directory');
SELECT extensions.is((SELECT public_member_count FROM public.organization_public_read_model WHERE id='fe192100-0000-4000-8000-000000000001'),
  4,'an admin sees the same public count as a visitor');
SELECT extensions.is((SELECT count(*) FROM public.profiles WHERE id='fe192000-0000-4000-8000-000000000002'),
  1::bigint,'active admins retain member management access');
SELECT extensions.is((SELECT count(*) FROM public.plugin_audit_logs WHERE id IN ('fe192200-0000-4000-8000-000000000001','fe192200-0000-4000-8000-000000000002')),
  1::bigint,'active admins see group activity only');

SET LOCAL request.jwt.claims='{"sub":"fe192000-0000-4000-8000-000000000004","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE organization_id='fe192100-0000-4000-8000-000000000001'),
  4::bigint,'ordinary members cannot browse inactive members');

SET LOCAL request.jwt.claims='{"sub":"fe192000-0000-4000-8000-000000000003","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.profiles WHERE id='fe192000-0000-4000-8000-000000000004'),
  1::bigint,'active staff retain profile access for members of the same group');
WITH changed AS (UPDATE public.organization_members SET role='member'
  WHERE user_id='fe192000-0000-4000-8000-000000000005' RETURNING id)
SELECT extensions.is((SELECT count(*) FROM changed),0::bigint,'staff may not demote another staff member');
WITH changed AS (UPDATE public.organization_members SET role='staff'
  WHERE user_id='fe192000-0000-4000-8000-000000000004' RETURNING id)
SELECT extensions.is((SELECT count(*) FROM changed),1::bigint,'staff retain the ability to promote members');

SET LOCAL request.jwt.claims='{"sub":"fe192000-0000-4000-8000-000000000006","role":"authenticated","app_metadata":{"is_super_admin":true}}';
SELECT extensions.is((SELECT count(*) FROM public.plugin_audit_logs WHERE id='fe192200-0000-4000-8000-000000000002'),
  1::bigint,'platform administrators retain global activity access');

SELECT * FROM extensions.finish();
ROLLBACK;

-- Fictional organizations, contacts and embedded test plugin only.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(17);
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('fe191000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'authenticated','authenticated','fictional-access-'||n||'@local.test',now(),'{}','{}',now(),now()
FROM generate_series(1,4) n;
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('fe191100-0000-4000-8000-000000000001','Fictional chapter','fictional-access-test','school','914753'),
       ('fe191100-0000-4000-8000-000000000002','Fictional second chapter','fictional-access-other','school','914754');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
SELECT 'fe191100-0000-4000-8000-000000000001',
  ('fe191000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,assigned_role,assigned_status
FROM (VALUES (1,'admin','active'),(2,'admin','inactive'),(3,'staff','active'),(4,'member','active')) fixture(n,assigned_role,assigned_status);

INSERT INTO public.organization_contact_import_jobs(id,organization_id,created_by,source_file_name,source_file_type,role)
VALUES ('fe191200-0000-4000-8000-000000000001','fe191100-0000-4000-8000-000000000001','fe191000-0000-4000-8000-000000000001','members.csv','csv','member'),
       ('fe191200-0000-4000-8000-000000000002','fe191100-0000-4000-8000-000000000002','fe191000-0000-4000-8000-000000000001','other.csv','csv','member');
INSERT INTO public.organization_contact_import_rows(job_id,organization_id,row_number,email)
VALUES ('fe191200-0000-4000-8000-000000000001','fe191100-0000-4000-8000-000000000001',1,'invite@local.test');

INSERT INTO public.plugins (key, name, visibility, is_active, latest_version)
VALUES ('synthetic-access-test', 'Fictional Access Test', 'private', false, '1.0.0');

INSERT INTO public.plugin_versions (
  plugin_key, version, status, commit_sha, manifest_hash,
  compatibility_contract, published_at, source_tree, content_digest,
  release_inputs, host_api_range, plugin_data_schema_version,
  required_platform_schema_version, supported_install_contracts,
  runtime_profile
)
VALUES (
  'synthetic-access-test',
  '1.0.0',
  'published',
  '1111111111111111111111111111111111111111',
  '1111111111111111111111111111111111111111111111111111111111111111',
  '{"host":"lets-assist","automaticUpdate":false}'::jsonb,
  now(), repeat('2', 40), repeat('2', 64),
  '["plugins/synthetic-access-test"]'::jsonb,
  '{"minimum":"1.0.0","maximum":"1.0.0"}'::jsonb,
  1, '20260820100000',
  '{"minimum":"1.0.0","maximum":"1.0.0"}'::jsonb,
  'embedded'
);

UPDATE public.plugins
SET is_active = true
WHERE key = 'synthetic-access-test';

INSERT INTO public.organization_plugin_entitlements (
  id, organization_id, plugin_key, status, created_by
)
VALUES (
  'fd400000-0000-4000-8000-000000000001',
  'fe191100-0000-4000-8000-000000000001',
  'synthetic-access-test',
  'active',
  'fe191000-0000-4000-8000-000000000001'
);

INSERT INTO public.organization_plugin_installs (
  id, organization_id, plugin_key, installed_by
)
VALUES (
  'fd500000-0000-4000-8000-000000000001',
  'fe191100-0000-4000-8000-000000000001',
  'synthetic-access-test',
  'fe191000-0000-4000-8000-000000000001'
);

INSERT INTO public.organization_plugin_feature_flags (
  id, organization_id, plugin_key, flag_key, enabled, updated_by
)
VALUES (
  'fd600000-0000-4000-8000-000000000001',
  'fe191100-0000-4000-8000-000000000001',
  'synthetic-access-test',
  'boundary-flag',
  false,
  'fe191000-0000-4000-8000-000000000001'
);


INSERT INTO public.organization_plugin_routes(organization_id,plugin_key,route_path,label,enabled)
VALUES ('fe191100-0000-4000-8000-000000000001','synthetic-access-test','test-page','Fictional route',true);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"fe191000-0000-4000-8000-000000000002","role":"authenticated"}';
SAVEPOINT before_inactive;
SELECT extensions.is((SELECT count(*) FROM public.organization_contact_import_jobs WHERE source_file_name='members.csv'),0::bigint,
  'inactive admin cannot read import jobs');
SELECT extensions.is((SELECT count(*) FROM public.organization_contact_import_rows WHERE email='invite@local.test'),0::bigint,
  'inactive admin cannot read staged contacts');
SELECT extensions.throws_ok($q$INSERT INTO public.organization_contact_import_jobs(organization_id,source_file_name,source_file_type,role)
  VALUES ('fe191100-0000-4000-8000-000000000001','inactive.csv','csv','member')$q$,
  '42501',NULL,'inactive admin cannot create import jobs');
SELECT extensions.is((SELECT count(*) FROM public.organization_plugin_entitlements WHERE plugin_key='synthetic-access-test'),0::bigint,
  'inactive admin cannot read plugin grants');
SELECT extensions.is((SELECT count(*) FROM public.organization_plugin_installs WHERE plugin_key='synthetic-access-test'),0::bigint,
  'inactive admin cannot read installs');
SELECT extensions.is((SELECT count(*) FROM public.organization_plugin_feature_flags WHERE plugin_key='synthetic-access-test'),0::bigint,
  'inactive admin cannot read feature configuration');
SELECT extensions.is((SELECT count(*) FROM public.organization_plugin_routes WHERE plugin_key='synthetic-access-test'),0::bigint,
  'inactive admin cannot read navigation');
SELECT extensions.is((SELECT count(*) FROM public.organization_plugin_access WHERE plugin_key='synthetic-access-test'),0::bigint,
  'the caller-scoped view also hides plugin configuration');
SELECT extensions.throws_ok($q$INSERT INTO public.organization_plugin_routes(organization_id,plugin_key,route_path,label,enabled)
  VALUES ('fe191100-0000-4000-8000-000000000001','synthetic-access-test','extra-page','Fictional extra',true)$q$,
  '42501',NULL,'inactive admin cannot create plugin routes');
WITH changed AS (UPDATE public.organization_plugin_routes SET label='Changed' WHERE plugin_key='synthetic-access-test' RETURNING id)
SELECT extensions.is((SELECT count(*) FROM changed),0::bigint,'inactive admin cannot change plugin routes');
WITH removed AS (DELETE FROM public.organization_plugin_routes WHERE plugin_key='synthetic-access-test' RETURNING id)
SELECT extensions.is((SELECT count(*) FROM removed),0::bigint,'inactive admin cannot remove plugin routes');

ROLLBACK TO before_inactive;
SET LOCAL request.jwt.claims='{"sub":"fe191000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT extensions.is((SELECT count(*) FROM public.organization_contact_import_jobs WHERE organization_id IN
  ('fe191100-0000-4000-8000-000000000001','fe191100-0000-4000-8000-000000000002')),1::bigint,
  'an active admin can read only their own group’s jobs');
SELECT extensions.is((SELECT count(*) FROM public.organization_contact_import_rows WHERE email='invite@local.test'),1::bigint,
  'an active admin can read a matching contact');
SELECT extensions.throws_ok($q$INSERT INTO public.organization_contact_import_rows(job_id,organization_id,row_number,email)
  VALUES ('fe191200-0000-4000-8000-000000000002','fe191100-0000-4000-8000-000000000001',2,'other-contact@local.test')$q$,
  '42501',NULL,'an import row must belong to a job in the same group');

SET LOCAL request.jwt.claims='{"sub":"fe191000-0000-4000-8000-000000000003","role":"authenticated"}';
SELECT extensions.ok((SELECT count(*) FROM public.organization_plugin_entitlements WHERE plugin_key='synthetic-access-test')=1 AND
  (SELECT count(*) FROM public.organization_contact_import_jobs WHERE source_file_name='members.csv')=0,
  'active staff can see grants while contacts remain admin-only');
WITH changed AS (UPDATE public.organization_plugin_routes SET label='Updated' WHERE plugin_key='synthetic-access-test' RETURNING id)
SELECT extensions.is((SELECT count(*) FROM changed),1::bigint,'active staff retain route management');

SET LOCAL request.jwt.claims='{"sub":"fe191000-0000-4000-8000-000000000004","role":"authenticated"}';
SELECT extensions.ok((SELECT count(*) FROM public.organization_plugin_installs WHERE plugin_key='synthetic-access-test')=1
  AND (SELECT count(*) FROM public.organization_plugin_feature_flags WHERE plugin_key='synthetic-access-test')=1
  AND (SELECT count(*) FROM public.organization_plugin_routes WHERE plugin_key='synthetic-access-test')=1
  AND (SELECT count(*) FROM public.organization_plugin_entitlements WHERE plugin_key='synthetic-access-test')=0,
  'active members keep navigation and installed features without private grants');
SELECT * FROM extensions.finish();
ROLLBACK;

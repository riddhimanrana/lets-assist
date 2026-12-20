BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();
SELECT extensions.ok(
  has_function_privilege('service_role', f, 'EXECUTE')
  AND NOT has_function_privilege('anon', f, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', f, 'EXECUTE'),
  f || ' is reserved for the service')
FROM unnest(ARRAY['public.organization_billing_estimate(uuid,text,text,text)',
                  'public.organization_test_checkout_history(uuid,uuid)',
                  'public.record_organization_test_session(uuid,uuid,text,bigint,text,text)']) f;
SELECT extensions.ok(NOT has_table_privilege('authenticated', t, 'SELECT,UPDATE')
  AND NOT has_table_privilege('anon', t, 'SELECT,UPDATE'), t || ' is private')
FROM unnest(ARRAY['private.organization_test_checkouts','private.organization_plugin_monthly_prices',
                  'private.organization_test_checkout_events']) t;

INSERT INTO public.organizations(id,name,username,type,join_code)
  VALUES ('ad060000-0000-4000-8000-000000000001','Billing fixture','billing-fixture','school','780602'),
         ('ad060000-0000-4000-8000-000000000002','Other fixture','other-billing-fixture','school','780603');
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
  SELECT ('ad061000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
   'authenticated','authenticated','billing-fixture-' || n || '@local.test','{}','{}'
   FROM generate_series(1,104) n;
INSERT INTO public.organization_members(organization_id,user_id,role,status)
  SELECT 'ad060000-0000-4000-8000-000000000001',id,
    CASE WHEN right(id::text,3) IN ('001','104') THEN 'admin' WHEN right(id::text,3)='002' THEN 'staff' ELSE 'member' END,
    CASE WHEN right(id::text,3)::int > 100 THEN 'inactive' ELSE 'active' END
  FROM auth.users WHERE id::text LIKE 'ad061000-%';

SET LOCAL ROLE service_role;
CREATE TEMP VIEW billing AS SELECT public.organization_billing_estimate(
  'ad061000-0000-4000-8000-000000000001','billing-fixture') AS result;
SELECT extensions.is((result#>>'{quote,activeMembers}')::int,100,'only active organization memberships count') FROM billing;
SELECT extensions.is((result#>>'{quote,subtotalCents}')::int,0,'first 100 members are free') FROM billing;
SELECT extensions.throws_ok(format('SELECT public.organization_billing_estimate(%L,%L)',actor,org),
  '42501',NULL,reason) FROM (VALUES
  ('ad061000-0000-4000-8000-000000000001','other-billing-fixture','another org is hidden'),
  ('ad061000-0000-4000-8000-000000000002','billing-fixture','staff is denied'),
  ('ad061000-0000-4000-8000-000000000003','billing-fixture','member is denied'),
  ('ad061000-0000-4000-8000-000000000104','billing-fixture','inactive admin is denied')
) v(actor,org,reason);

UPDATE public.organization_members SET status='active' WHERE user_id='ad061000-0000-4000-8000-000000000101';
SELECT extensions.is((result#>>'{quote,subtotalCents}')::int,20,'member 101 costs twenty cents') FROM billing;
SELECT extensions.throws_ok(format('SELECT public.organization_billing_estimate(%L,%L,%L,%L)',
  'ad061000-0000-4000-8000-000000000001','billing-fixture',result->>'revision','http://localhost:3000'),
  '22023',NULL,'below-minimum totals cannot reserve a session') FROM billing;

RESET ROLE;
DELETE FROM private.organization_plugin_monthly_prices WHERE plugin_key='dvhs-csf';
INSERT INTO public.organization_plugin_entitlements(organization_id,plugin_key)
  VALUES ('ad060000-0000-4000-8000-000000000001','dvhs-csf');
INSERT INTO public.organization_plugin_installs(organization_id,plugin_key,enabled,installed_version)
  VALUES ('ad060000-0000-4000-8000-000000000001','dvhs-csf',true,'0.1.0');
SELECT extensions.is((result#>>'{quote,customRequired}')::boolean,true,'unpriced installed plugin requires a quote') FROM billing;
INSERT INTO private.organization_plugin_monthly_prices VALUES ('dvhs-csf',1000);
SELECT extensions.is((result#>>'{quote,subtotalCents}')::int,1020,'enabled entitled plugin adds its catalog rate') FROM billing;
UPDATE public.organization_plugin_entitlements SET is_forced=true WHERE plugin_key='dvhs-csf' AND organization_id='ad060000-0000-4000-8000-000000000001';
SELECT extensions.is((result#>>'{quote,pluginCents}')::int,0,'required plugin is sponsored') FROM billing;
UPDATE public.organization_plugin_entitlements SET status='inactive', is_forced=false WHERE plugin_key='dvhs-csf' AND organization_id='ad060000-0000-4000-8000-000000000001';
SELECT extensions.is(jsonb_array_length(result#>'{quote,plugins}'),0,'expired private access hides the plugin') FROM billing;
UPDATE public.organization_plugin_entitlements SET status='active' WHERE plugin_key='dvhs-csf' AND organization_id='ad060000-0000-4000-8000-000000000001';
UPDATE public.organization_plugin_installs SET enabled=false WHERE plugin_key='dvhs-csf' AND organization_id='ad060000-0000-4000-8000-000000000001';
SELECT extensions.is((result#>>'{quote,pluginCents}')::int,0,'disabled installation is excluded') FROM billing;
UPDATE public.organization_plugin_installs SET enabled=true WHERE plugin_key='dvhs-csf' AND organization_id='ad060000-0000-4000-8000-000000000001';

SET LOCAL ROLE service_role;
CREATE TEMP VIEW reserve AS SELECT public.organization_billing_estimate('ad061000-0000-4000-8000-000000000001',
  result->>'id',result->>'revision','http://localhost:3000') AS result FROM billing;
CREATE TEMP TABLE never_issued AS SELECT (result#>>'{checkout,id}')::uuid AS id FROM reserve;
UPDATE private.organization_test_checkouts SET expires_at=now()-interval '1 minute' WHERE id=(SELECT id FROM never_issued);
SELECT extensions.is(result->'checkout','null'::jsonb,'unissued expired attempt no longer blocks the estimate') FROM billing;
SELECT extensions.isnt((result#>>'{checkout,id}')::uuid,id,'unissued expired checkout can be safely replaced') FROM reserve,never_issued;
SELECT extensions.throws_ok(format('SELECT public.record_organization_test_session(%L,%L,%L,1020,NULL,NULL)',id,
 'ad060000-0000-4000-8000-000000000001','cs_test_orphan'),'P0001',NULL,'late bind cannot release an expired checkout URL') FROM never_issued;
CREATE TEMP TABLE first_attempt AS SELECT (result#>>'{checkout,id}')::uuid AS id FROM reserve;
SELECT extensions.is((result#>>'{checkout,id}')::uuid,id,'retry returns the same monthly operation') FROM reserve,first_attempt;
SELECT extensions.throws_ok($$SELECT public.organization_billing_estimate('ad061000-0000-4000-8000-000000000001',
  'billing-fixture','stale','http://localhost:3000')$$,'P0001','Estimate changed','stale review cannot open checkout');
SELECT extensions.throws_ok(format('SELECT public.record_organization_test_session(%L,%L,%L,1,%L,%L)', id,
 'ad060000-0000-4000-8000-000000000001','cs_test_fixture','evt_wrong','paid'),'P0001',NULL,'mismatched amount is rejected') FROM first_attempt;
SELECT public.record_organization_test_session(id,'ad060000-0000-4000-8000-000000000001','cs_test_fixture',1020,NULL,NULL) FROM first_attempt;
SELECT public.record_organization_test_session(id,'ad060000-0000-4000-8000-000000000001','cs_test_fixture',1020,'evt_expired','expired') FROM first_attempt;
SELECT extensions.isnt((result#>>'{checkout,id}')::uuid,id,'verified expiration permits a new operation') FROM reserve,first_attempt;
CREATE TEMP TABLE retry_attempt AS SELECT (result#>>'{checkout,id}')::uuid AS id FROM reserve;
SELECT public.record_organization_test_session(id,'ad060000-0000-4000-8000-000000000001','cs_test_second',1020,'evt_paid','paid') FROM retry_attempt;
SELECT public.record_organization_test_session(id,'ad060000-0000-4000-8000-000000000001','cs_test_second',1020,'evt_paid','paid') FROM retry_attempt;
SELECT extensions.is((SELECT count(*)::int FROM private.organization_test_checkout_events WHERE event_id='evt_paid'),1,'redelivery produces one receipt');
SELECT extensions.throws_ok(format('SELECT public.record_organization_test_session(%L,%L,%L,1020,%L,%L)', id,
 'ad060000-0000-4000-8000-000000000001','cs_test_second','evt_conflict','expired'),'P0001',NULL,'contradictory transition is rejected') FROM retry_attempt;
SELECT extensions.is((result#>>'{checkout,state}'),'paid','signed completion survives retries') FROM reserve;
SELECT extensions.is((SELECT count(*)::int FROM private.organization_test_checkout_events WHERE event_id='evt_conflict'),0,'failed transition rolls back its receipt');

CREATE TEMP VIEW history AS SELECT public.organization_test_checkout_history(
  'ad061000-0000-4000-8000-000000000001','ad060000-0000-4000-8000-000000000001') AS result;
SELECT extensions.is(jsonb_array_length(result),1,'history excludes expired checkouts') FROM history;
SELECT extensions.is(result->0->>'state','paid','history reflects confirmed payment') FROM history;
SELECT extensions.is((result->0->>'subtotalCents')::int,1020,'history preserves the reviewed total') FROM history;
SELECT extensions.is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(result->0) k),
  ARRAY['activeMembers','membershipCents','period','pluginCents','state','subtotalCents'],
  'history contains no provider, actor, return URL or session identifiers') FROM history;
SELECT extensions.throws_ok(format('SELECT public.organization_test_checkout_history(%L,%L)',actor,org),
  '42501',NULL,reason) FROM (VALUES
  ('ad061000-0000-4000-8000-000000000001','ad060000-0000-4000-8000-000000000002','another organization history is private'),
  ('ad061000-0000-4000-8000-000000000002','ad060000-0000-4000-8000-000000000001','staff cannot read payment history'),
  ('ad061000-0000-4000-8000-000000000003','ad060000-0000-4000-8000-000000000001','member cannot read payment history'),
  ('ad061000-0000-4000-8000-000000000104','ad060000-0000-4000-8000-000000000001','inactive admin cannot read history')
) v(actor,org,reason);
INSERT INTO private.organization_test_checkouts(organization_id,period,quote,return_origin,session_id)
  SELECT organization_id, (period - make_interval(months => n))::date, quote, return_origin, 'cs_test_previous_' || n
  FROM private.organization_test_checkouts CROSS JOIN generate_series(1,13) n WHERE session_id='cs_test_second';
SELECT extensions.is(jsonb_array_length(result),12,'history is limited to the most recent 12 sessions') FROM history;
SELECT extensions.is(result->0->>'state','paid','the current period comes first') FROM history;
SELECT extensions.is(result->1->>'state','open','previous period awaiting confirmation remains visible') FROM history;

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

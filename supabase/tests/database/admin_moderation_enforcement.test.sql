BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) VALUES
  ('fe992000-0000-4000-8000-000000000001','authenticated','authenticated','enforce-admin@local.test','{"is_super_admin":true}','{}'),
  ('fe992000-0000-4000-8000-000000000002','authenticated','authenticated','enforce-member@local.test','{}','{"is_super_admin":true}');
UPDATE public.profiles SET profile_visibility='public' WHERE id='fe992000-0000-4000-8000-000000000002';
INSERT INTO public.projects(id,creator_id,title,location,description,event_type,verification_method,schedule,visibility,pause_signups)
VALUES ('fe992000-0000-4000-8000-000000000003','fe992000-0000-4000-8000-000000000002',
  'Synthetic project','Local','Synthetic subject','oneTime','manual',
  '{"oneTime":{"date":"2030-09-01","startTime":"09:00","endTime":"12:00","volunteers":20}}','public',false);
INSERT INTO public.organizations(id,name,username,type,join_code,verified)
VALUES ('fe992000-0000-4000-8000-000000000004','Synthetic org','enforce-org','school','998216',true);

INSERT INTO public.content_reports(id,content_type,content_id,reason,description,status,resolution_notes)
VALUES
  ('fe992000-0000-4000-8000-000000000005','project','fe992000-0000-4000-8000-000000000003','spam','Synthetic','in-review','Prior decision'),
  ('fe992000-0000-4000-8000-000000000006','organization','fe992000-0000-4000-8000-000000000004','spam','Synthetic','escalated',null),
  ('fe992000-0000-4000-8000-000000000007','profile','fe992000-0000-4000-8000-000000000099','spam','Synthetic',null,null),
  ('fe992000-0000-4000-8000-000000000008','project','fe992000-0000-4000-8000-000000000003','spam','Synthetic','pending',null);
INSERT INTO public.content_flags(id,content_type,content_id,flag_type,status,flag_details)
VALUES
  ('fe992000-0000-4000-8000-000000000009','profile','fe992000-0000-4000-8000-000000000002','spam',null,'{"evidence":42}'),
  ('fe992000-0000-4000-8000-000000000010','unsupported','fe992000-0000-4000-8000-000000000003','spam','pending',null),
  ('fe992000-0000-4000-8000-000000000011','profile','fe992000-0000-4000-8000-000000000002','spam','dismissed',null);

SELECT extensions.ok(has_function_privilege('service_role',signature,'EXECUTE')
  AND NOT has_function_privilege('anon',signature,'EXECUTE')
  AND NOT has_function_privilege('authenticated',signature,'EXECUTE'),
  'only the service can execute enforcement')
FROM (VALUES ('public.enforce_admin_content_action(uuid,text,uuid,text,text)')) AS f(signature);

SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($$SELECT public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000002',
  'reports','fe992000-0000-4000-8000-000000000005','block_content',null)$$,
  '42501','Super admin access required.','user-editable metadata cannot authorize');
SELECT extensions.throws_ok($$SELECT public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000005','invented',null)$$,
  '22023','Invalid moderation decision.','invalid action rejected');
SELECT extensions.throws_ok($$SELECT public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000007','block_content',null)$$,
  'P0002','Moderation target unavailable.','no resolution without a target');
SELECT extensions.throws_ok($$SELECT public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'flags','fe992000-0000-4000-8000-000000000010','block_content',null)$$,
  '22023','Unsupported moderation target.','unsupported subjects do not become blocked');
SELECT extensions.throws_ok($$SELECT public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'flags','fe992000-0000-4000-8000-000000000011','block_content',null)$$,
  'P0001','Moderation item already reviewed.','a stale submission cannot override dismissal');
RESET ROLE;

-- Force a failure at the last write after the project and report were changed.
ALTER TABLE public.content_flags ADD CONSTRAINT synthetic_flag_failure CHECK
  (content_id<>'fe992000-0000-4000-8000-000000000003' OR flag_source IS DISTINCT FROM 'moderator') NOT VALID;
SELECT extensions.throws_ok($$SELECT public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000005','block_content','Synthetic reason')$$,
  '23514',NULL,'failure at the final audit flag aborts the transaction');
SELECT extensions.ok((SELECT NOT pause_signups AND visibility='public' AND cancelled_at IS NULL FROM public.projects
  WHERE id='fe992000-0000-4000-8000-000000000003') AND (SELECT status='in-review' AND resolution_notes='Prior decision'
  FROM public.content_reports WHERE id='fe992000-0000-4000-8000-000000000005'),'failure leaves both target and report intact');
ALTER TABLE public.content_flags DROP CONSTRAINT synthetic_flag_failure;

SET LOCAL ROLE service_role;
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000005','block_content','Synthetic reason'),
  '{"id":"fe992000-0000-4000-8000-000000000005","status":"resolved","content_type":"project","content_id":"fe992000-0000-4000-8000-000000000003","changed":true,"contentChanged":true,"notificationCreated":true}'::jsonb,
  'an open report returns the committed target without private data');
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000005','block_content','Retry')->>'changed','false','a retry has no effects');
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000008','block_content','Second case')->>'contentChanged','false',
  'a second report cannot issue a second restriction notice');
RESET ROLE;
INSERT INTO public.notification_settings(user_id,general) VALUES ('fe992000-0000-4000-8000-000000000002',false)
  ON CONFLICT(user_id) DO UPDATE SET general=false;
SET LOCAL ROLE service_role;
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'flags','fe992000-0000-4000-8000-000000000009','block_content',null)->>'status','blocked','null state is pending');
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'flags','fe992000-0000-4000-8000-000000000009','block_content',null)->>'changed','false','flag retry is inert');
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'reports','fe992000-0000-4000-8000-000000000006','remove_content',null)->>'contentChanged','true',
  'an organization loses verification');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM public.content_flags WHERE flag_details#>>'{enforcement,id}'='fe992000-0000-4000-8000-000000000005'),
  1::bigint,'exactly one audit flag per decision');
SELECT extensions.ok((SELECT status IS DISTINCT FROM 'cancelled' AND cancelled_at IS NULL AND cancellation_reason IS NULL
    AND pause_signups AND visibility='unlisted'
  FROM public.projects WHERE id='fe992000-0000-4000-8000-000000000003'),'pauses public signups without cancellation or public review text');
SELECT extensions.ok((SELECT status='resolved' AND resolution_notes LIKE 'Prior decision%Project listing restricted%'
  AND reviewed_by='fe992000-0000-4000-8000-000000000001' AND reviewed_at=resolved_at
  FROM public.content_reports WHERE id='fe992000-0000-4000-8000-000000000005'),'case retains prior notes and verified actor');
SELECT extensions.ok((SELECT profile_visibility='private' FROM public.profiles WHERE id='fe992000-0000-4000-8000-000000000002')
  AND (SELECT flag_details->>'evidence'='42' AND status='blocked' FROM public.content_flags
    WHERE id='fe992000-0000-4000-8000-000000000009'),'profile made private without losing flag evidence');
SELECT extensions.is((SELECT verified FROM public.organizations WHERE id='fe992000-0000-4000-8000-000000000004'),false,
  'organization verification is removed without deleting the organization');
SELECT extensions.is((SELECT count(*) FROM public.notifications
  WHERE user_id='fe992000-0000-4000-8000-000000000002' AND dedupe_key LIKE 'moderation:%'),1::bigint,
  'the durable owner notice survives retries, respects subsequent opt-out and omits duplicate cases');
SELECT extensions.ok((SELECT body NOT LIKE '%Synthetic reason%' AND data::text NOT LIKE '%Synthetic reason%'
  FROM public.notifications WHERE dedupe_key='moderation:reports:fe992000-0000-4000-8000-000000000005'),
  'private notes are absent from the owner notice');
UPDATE public.projects SET visibility='organization_only',pause_signups=false
  WHERE id='fe992000-0000-4000-8000-000000000003';
INSERT INTO public.content_flags(id,content_type,content_id,flag_type,status) VALUES
  ('fe992000-0000-4000-8000-000000000012','project','fe992000-0000-4000-8000-000000000003','spam','pending');
SELECT extensions.is(public.enforce_admin_content_action('fe992000-0000-4000-8000-000000000001',
  'flags','fe992000-0000-4000-8000-000000000012','block_content',null)->>'notificationCreated','false',
  'owner action records respect notification preferences');
SELECT extensions.ok((SELECT visibility='organization_only' AND pause_signups FROM public.projects
  WHERE id='fe992000-0000-4000-8000-000000000003'),'a restriction never widens organization-only access');
SELECT * FROM extensions.finish();
ROLLBACK;

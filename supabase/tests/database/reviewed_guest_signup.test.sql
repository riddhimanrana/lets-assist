BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

SELECT extensions.ok(
  has_function_privilege('service_role', signature, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', signature, 'EXECUTE')
  AND NOT has_function_privilege('anon', signature, 'EXECUTE'),
  'only the service can confirm a reviewed guest signup'
) FROM (VALUES ('public.confirm_reviewed_guest_signup(uuid,uuid,uuid,jsonb,uuid[],uuid[],uuid[])')) AS funcs(signature);

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('fc750600-0000-4000-8000-000000000001','authenticated','authenticated','guest-coordinator@local.test',now(),
  '{"provider":"email","providers":["email"]}','{"full_name":"Example Organizer"}',now(),now());
INSERT INTO public.projects(id, creator_id, title, location, description, event_type,
  verification_method, schedule, require_login, workflow_status, waiver_required, status)
VALUES ('fc750600-0000-4000-8000-000000000002','fc750600-0000-4000-8000-000000000001',
  'Food bank','Local','Sort donations','oneTime','manual',
  '{"oneTime":{"date":"2099-06-01","startTime":"09:00","endTime":"12:00","volunteers":5}}',
  false,'published',false,'upcoming');
INSERT INTO public.anonymous_signups(id,project_id,email,name,token)
VALUES ('fc750600-0000-4000-8000-000000000003','fc750600-0000-4000-8000-000000000002',
  'guest@example.test','Example Guest','fc750600-0000-4000-8000-000000000004');
INSERT INTO public.project_signups(id,project_id,anonymous_id,schedule_id,status)
VALUES ('fc750600-0000-4000-8000-000000000005','fc750600-0000-4000-8000-000000000002',
  'fc750600-0000-4000-8000-000000000003','oneTime','pending');

CREATE TEMP TABLE guest_review AS SELECT g.id, g.project_id, g.token,
  jsonb_build_object(s.id::text,s.schedule_id) AS slots, ARRAY[s.id] AS ids
FROM public.anonymous_signups g JOIN public.project_signups s ON s.anonymous_id=g.id
WHERE g.id='fc750600-0000-4000-8000-000000000003';
GRANT SELECT ON guest_review TO service_role;

SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,gen_random_uuid(),project_id,slots,ids,'{}','{}')), 'invalid_link', 'a mismatched link cannot act')
FROM guest_review;
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,gen_random_uuid(),slots,ids,'{}','{}')), 'invalid_link', 'another project cannot reuse this guest')
FROM guest_review;
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,'{}',ids,'{}','{}')), 'pending_signups_changed', 'a new slot requires a new review')
FROM guest_review;
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,jsonb_build_object(ids[1]::text,'other'),ids,'{}','{}')),
  'pending_signups_changed', 'a replaced shift cannot be confirmed from an old screen')
FROM guest_review;
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,slots,'{}','{}','{}')), 'pending_signups_changed', 'missing preflight checks stop confirmation')
FROM guest_review;

UPDATE public.projects SET pause_signups = true WHERE id=(SELECT project_id FROM guest_review);
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,slots,ids,'{}','{}')), 'project_closed', 'the original capacity transaction still runs')
FROM guest_review;
UPDATE public.projects SET pause_signups = false WHERE id=(SELECT project_id FROM guest_review);
UPDATE public.anonymous_signups SET token=gen_random_uuid() WHERE id=(SELECT id FROM guest_review);
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,slots,ids,'{}','{}')), 'invalid_link', 'a replaced email token invalidates the reviewed page')
FROM guest_review;
SELECT extensions.ok(g.confirmed_at IS NULL AND s.status='pending','refused attempts leave both records untouched')
FROM public.anonymous_signups g JOIN public.project_signups s ON s.anonymous_id=g.id
WHERE g.id=(SELECT id FROM guest_review);
UPDATE guest_review r SET token=g.token FROM public.anonymous_signups g WHERE g.id=r.id;

SET LOCAL ROLE service_role;
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,slots,ids,'{}','{}')), 'confirmed', 'the current link confirms the exact pending shift')
FROM guest_review;
SELECT extensions.is((SELECT outcome FROM public.confirm_reviewed_guest_signup(
  id,token,project_id,slots,ids,'{}','{}')), 'already_confirmed', 'a repeated request returns the existing confirmation')
FROM guest_review;
RESET ROLE;
SELECT extensions.ok(g.confirmed_at IS NOT NULL AND s.status='approved','a single guest and signup are confirmed')
FROM public.anonymous_signups g JOIN public.project_signups s ON s.anonymous_id=g.id
WHERE g.id=(SELECT id FROM guest_review);

SELECT * FROM extensions.finish();
ROLLBACK;

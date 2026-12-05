BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(12);

INSERT INTO auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
SELECT ('ab120300-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'authenticated', 'authenticated', 'org-access-' || n || '@local.test',
  now(), '{}', '{}', now(), now() FROM generate_series(1,3) n;
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('ab120310-0000-4000-8000-000000000001','Synthetic access audit','org-access-audit','school','932031');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
SELECT 'ab120310-0000-4000-8000-000000000001',
  ('ab120300-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  CASE WHEN n=1 THEN 'admin' ELSE 'member' END,'active' FROM generate_series(1,2) n;
INSERT INTO public.organization_invitations(id,organization_id,email,role,token,invited_by)
VALUES ('ab120320-0000-4000-8000-000000000001','ab120310-0000-4000-8000-000000000001',
  'org-access-3@local.test','staff','ab120321-0000-4000-8000-000000000001','ab120300-0000-4000-8000-000000000001');
INSERT INTO public.projects(id,creator_id,organization_id,title,location,description,event_type,verification_method,schedule,require_login,status,visibility,workflow_status)
VALUES ('ab120330-0000-4000-8000-000000000001','ab120300-0000-4000-8000-000000000001',
'ab120310-0000-4000-8000-000000000001','Synthetic audit project','Local','Synthetic','oneTime','manual',
'{"oneTime":{"date":"2030-10-10","startTime":"10:00","endTime":"12:00","volunteers":20}}',true,'upcoming','public','published');
INSERT INTO public.organization_calendar_events(organization_id,project_id,schedule_id,event_id)
VALUES ('ab120310-0000-4000-8000-000000000001','ab120330-0000-4000-8000-000000000001','oneTime','synthetic-event');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"ab120300-0000-4000-8000-000000000001","role":"authenticated"}',true);
SELECT set_config('request.headers','{}',true);
SELECT extensions.is((SELECT count(*) FROM public.organization_invitations WHERE id='ab120320-0000-4000-8000-000000000001'),1::bigint,'active admin can view invitations');
SELECT extensions.lives_ok($$UPDATE public.organization_invitations SET expires_at=now()+interval '8 days' WHERE id='ab120320-0000-4000-8000-000000000001'$$,'active admin can update invitation');
SELECT extensions.is((SELECT count(*) FROM public.organization_calendar_events WHERE event_id='synthetic-event'),1::bigint,'active member sees calendar');

RESET ROLE;
UPDATE public.organization_members SET status='inactive' WHERE user_id='ab120300-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*) FROM public.organization_invitations WHERE id='ab120320-0000-4000-8000-000000000001'),0::bigint,'inactive admin cannot list invitations');
SELECT extensions.throws_ok($$INSERT INTO public.organization_invitations(organization_id,email,role)
 VALUES ('ab120310-0000-4000-8000-000000000001','another@local.test','staff')$$,'42501',NULL,'inactive admin cannot issue invitations');
WITH changed AS (UPDATE public.organization_invitations SET status='cancelled' WHERE id='ab120320-0000-4000-8000-000000000001' RETURNING id) SELECT extensions.is((SELECT count(*) FROM changed),0::bigint,'inactive admin cannot cancel invitations');
SELECT extensions.is((SELECT count(*) FROM public.organization_calendar_events WHERE event_id='synthetic-event'),0::bigint,'inactive admin cannot read calendar');

SELECT set_config('request.jwt.claims','{"sub":"ab120300-0000-4000-8000-000000000002","role":"authenticated"}',true);
SELECT extensions.is((SELECT count(*) FROM public.organization_calendar_events WHERE event_id='synthetic-event'),1::bigint,'ordinary active member retains calendar access');
SELECT extensions.is((SELECT count(*) FROM public.organization_invitations WHERE id='ab120320-0000-4000-8000-000000000001'),0::bigint,'ordinary member cannot enumerate invitations');
SELECT set_config('request.jwt.claims','{"sub":"ab120300-0000-4000-8000-000000000003","role":"authenticated"}',true);
SELECT extensions.is((SELECT count(*) FROM public.organization_calendar_events WHERE event_id='synthetic-event'),0::bigint,'outsider cannot read calendar');

SELECT set_config('request.headers','{"x-invitation-token":"ab120321-0000-4000-8000-000000000001"}',true);
SELECT extensions.is((SELECT count(*) FROM public.organization_invitations WHERE id='ab120320-0000-4000-8000-000000000001'),1::bigint,'invited signed-in bearer can read exact token');
SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(*) FROM public.organization_invitations WHERE id='ab120320-0000-4000-8000-000000000001'),1::bigint,'signed-out bearer can read exact token');
RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(22);

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('ad310300-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'authenticated','authenticated','preview-' || n || '@local.test',
  CASE WHEN n <> 5 THEN now() END,'{}','{}',now(),now()
FROM generate_series(1,5) n;
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES ('ad310310-0000-4000-8000-000000000001','Fictional invite group','preview-fixture-team','school','935193');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
SELECT 'ad310310-0000-4000-8000-000000000001',
  ('ad310300-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  CASE WHEN n=1 THEN 'admin' ELSE 'staff' END,'active' FROM generate_series(1,2) n;
INSERT INTO public.organization_invitations(organization_id,token,email,role,status,expires_at,invited_by,
  invited_full_name,invited_phone,invited_profile_data)
SELECT 'ad310310-0000-4000-8000-000000000001',
  ('ad310321-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'preview-' || n || '@local.test','member','pending',now()+interval '1 day',
  'ad310300-0000-4000-8000-000000000001','Fictional invitee','5550100','{"notes":"fixture only"}'
FROM generate_series(3,5) n;

SET LOCAL ROLE anon;
SELECT set_config('request.headers','{}',true);
SELECT extensions.is((SELECT count(*) FROM public.organization_invitations
  WHERE organization_id='ad310310-0000-4000-8000-000000000001'),0::bigint,'no header reveals no invitations');
SELECT set_config('request.headers','{"x-invitation-token":"invalid"}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'bad headers fail closed');
SELECT set_config('request.headers','{"x-invitation-token":"ad310321-0000-4000-8000-000000000003"}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),1::bigint,'exact scoped public preview');
SELECT extensions.is((SELECT email FROM public.organization_invitations),'preview-3@local.test','current address is available');
SELECT extensions.throws_ok($$SELECT invited_phone FROM public.organization_invitations$$,
  '42501',NULL,'anonymous links never grant phone access');
SELECT extensions.throws_ok($$SELECT invited_full_name FROM public.organization_invitations$$,
  '42501',NULL,'anonymous links never grant name access');
SELECT extensions.throws_ok($$SELECT invited_profile_data FROM public.organization_invitations$$,
  '42501',NULL,'anonymous links never grant uploaded fields');
SELECT extensions.throws_ok($$SELECT email_message_id FROM public.organization_invitations$$,
  '42501',NULL,'delivery receipts stay private');
SELECT extensions.is((SELECT count(*) FROM public.organization_invitation_acceptance_read_model
  WHERE organization_name='Fictional invite group' AND invited_phone IS NULL
  AND invited_full_name IS NULL AND invited_profile_data IS NULL),1::bigint,'compatibility view provides only public preview data');
RESET ROLE;
SELECT extensions.ok(NOT has_function_privilege('anon','private.is_invitation_recipient(text)','EXECUTE'),
  'anonymous clients cannot run the identity predicate');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"ad310300-0000-4000-8000-000000000002","role":"authenticated"}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations
  WHERE organization_id='ad310310-0000-4000-8000-000000000001'),0::bigint,'staff cannot browse invitation contacts with another user’s link');
SELECT set_config('request.jwt.claims','{"sub":"ad310300-0000-4000-8000-000000000004","role":"authenticated","email":"preview-3@local.test"}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'a stale email claim cannot substitute for the confirmed address');
SELECT set_config('request.jwt.claims','{"sub":"ad310300-0000-4000-8000-000000000003","role":"authenticated"}',true);
SELECT extensions.is((SELECT invited_phone FROM public.organization_invitations),'5550100','the confirmed recipient can complete the profile import');
SELECT set_config('request.headers','{}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'confirmed recipients still need the correct link');
SELECT set_config('request.jwt.claims','{"sub":"ad310300-0000-4000-8000-000000000005","role":"authenticated"}',true);
SELECT set_config('request.headers','{"x-invitation-token":"ad310321-0000-4000-8000-000000000005"}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'unverified address cannot unlock imports');
SELECT set_config('request.jwt.claims','{"sub":"ad310300-0000-4000-8000-000000000001","role":"authenticated"}',true);
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations
  WHERE organization_id='ad310310-0000-4000-8000-000000000001'),3::bigint,'current admins retain management access');

RESET ROLE;
UPDATE public.organization_invitations SET expires_at=now()-interval '1 second'
WHERE token='ad310321-0000-4000-8000-000000000003';
SELECT set_config('request.headers','{"x-invitation-token":"ad310321-0000-4000-8000-000000000003"}',true);
SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'expired pending links reveal nothing even before a status sweep');
SELECT set_config('request.jwt.claims','{"sub":"ad310300-0000-4000-8000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'expired links cannot unlock imports');
RESET ROLE;
UPDATE public.organization_invitations SET status='cancelled',expires_at=now()+interval '1 week'
WHERE token='ad310321-0000-4000-8000-000000000003';
SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(id) FROM public.organization_invitation_acceptance_read_model),0::bigint,'canceled links disappear from the view');
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'canceled invitation cannot be imported');
RESET ROLE;
UPDATE public.organization_invitations SET status='accepted',accepted_by='ad310300-0000-4000-8000-000000000003',accepted_at=now()
WHERE token='ad310321-0000-4000-8000-000000000003';
SET LOCAL ROLE anon;
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),0::bigint,'accepted links have no public preview');
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(id) FROM public.organization_invitations),1::bigint,'only the original confirmed recipient can recover a lost response');
RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

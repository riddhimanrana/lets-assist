BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

SELECT extensions.ok(
  has_function_privilege('service_role', signature, 'EXECUTE')
  AND NOT has_function_privilege('anon', signature, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', signature, 'EXECUTE'),
  'the trigger cannot be mounted by a browser role')
FROM (VALUES ('app_private.notify_trusted_application_reviewers()')) s(signature);

INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
SELECT ('df190010-0000-4000-8000-00000000000' || i)::uuid, 'authenticated', 'authenticated',
  'inbox-' || i || '@local.test',
  CASE WHEN i=1 THEN '{"is_super_admin":true}'::jsonb
       WHEN i IN (2,4) THEN '{"role":" Super_Admin "}'::jsonb ELSE '{}'::jsonb END,
  CASE WHEN i=3 THEN '{"is_super_admin":true}'::jsonb ELSE '{}'::jsonb END
FROM generate_series(1,9) i;
UPDATE auth.users SET banned_until = now() + interval '1 day'
WHERE id='df190010-0000-4000-8000-000000000004';

CREATE TEMP VIEW reviewer_inboxes AS
SELECT * FROM public.notifications
WHERE user_id::text LIKE 'df190010-%' AND data->>'batchKey'='trusted_member_application';

-- An import and an explicit staff decision must not look like applications.
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;
INSERT INTO public.trusted_member(id,user_id,name,email,status)
VALUES ('df190010-0000-4000-8000-000000000009','df190010-0000-4000-8000-000000000009',
        'Import','import@local.test',NULL);
UPDATE public.trusted_member SET status=TRUE WHERE user_id='df190010-0000-4000-8000-000000000009';
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM reviewer_inboxes), 0::bigint, 'staff operations are silent');

SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"df190010-0000-4000-8000-000000000005"}';
SAVEPOINT before_application;
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
  ('df190010-0000-4000-8000-000000000005','Fictional applicant','private@local.test','Details for the reviewer');
RESET ROLE;
ROLLBACK TO before_application;
SELECT extensions.is((SELECT count(*) FROM reviewer_inboxes),0::bigint,'no alert escapes a rolled back application');

SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
  ('df190010-0000-4000-8000-000000000005','Fictional applicant','private@local.test','Details for the reviewer');
RESET ROLE;
SELECT extensions.is((SELECT array_agg(user_id ORDER BY user_id) FROM reviewer_inboxes),
  ARRAY['df190010-0000-4000-8000-000000000001','df190010-0000-4000-8000-000000000002']::uuid[],
  'the insert alone alerts current reviewers and excludes banned and self-declared administrators');
SELECT extensions.ok((SELECT bool_and(
  action_url='/admin/trusted-members' AND type='general' AND read IS FALSE AND displayed IS FALSE
  AND (data->>'count')::int=1 AND (title || body || data::text) !~ 'Fictional|private@|Details|df190010'
) FROM reviewer_inboxes), 'the same transaction stores an unread alert with no applicant data');

-- Discard the insert receipt and repeat the operation. Only the first
-- submission can have fired an AFTER INSERT trigger.
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok($$INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
  ('df190010-0000-4000-8000-000000000005','Other name','again@local.test','Different description')$$,
  '23505',NULL,'a lost reply cannot create a second application');
RESET ROLE;
SELECT extensions.is((SELECT sum((data->>'count')::int) FROM reviewer_inboxes),
  2::bigint,'a retry never increments an inbox twice');

UPDATE public.notifications SET data=data || '{"items":["old@local.test"],"latest":"Legacy name"}'::jsonb
WHERE id IN (SELECT id FROM reviewer_inboxes);
UPDATE auth.users SET raw_app_meta_data='{}'
WHERE id='df190010-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"df190010-0000-4000-8000-000000000006"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
  ('df190010-0000-4000-8000-000000000006','Another applicant','second@local.test','Fictional organizer');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM reviewer_inboxes),2::bigint,'unread applications share one batch per reviewer');
SELECT extensions.ok((SELECT data->>'count'='2' AND title LIKE '%(2)' AND data::text !~ 'Legacy|local.test|df190010'
  FROM reviewer_inboxes WHERE user_id='df190010-0000-4000-8000-000000000001'),
  'a new batch update discards old personal details');
SELECT extensions.is((SELECT data->>'count' FROM reviewer_inboxes
  WHERE user_id='df190010-0000-4000-8000-000000000002'),'1','a former reviewer receives no update');

-- Neither a read item nor an expired one may be revived.
UPDATE auth.users SET raw_app_meta_data='{"role":"super_admin"}'
WHERE id='df190010-0000-4000-8000-000000000002';
UPDATE public.notifications SET read=true WHERE id IN (
  SELECT id FROM reviewer_inboxes WHERE user_id='df190010-0000-4000-8000-000000000001');
UPDATE public.notifications SET created_at=now()-interval '61 minutes' WHERE id IN (
  SELECT id FROM reviewer_inboxes WHERE user_id='df190010-0000-4000-8000-000000000002');
SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"df190010-0000-4000-8000-000000000007"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
  ('df190010-0000-4000-8000-000000000007','Another applicant','third@local.test','Another organizer');
RESET ROLE;
SELECT extensions.is((SELECT count(*) FROM reviewer_inboxes),4::bigint,
  'reading the alert and expiration each start a fresh batch');

-- Inject a local inbox failure without changing the applicant or the second inbox.
ALTER TABLE public.notifications ADD CONSTRAINT fixture_one_inbox_unavailable
  CHECK (user_id <> 'df190010-0000-4000-8000-000000000001') NOT VALID;
SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"df190010-0000-4000-8000-000000000008"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.trusted_member(user_id,name,email,reason) VALUES
  ('df190010-0000-4000-8000-000000000008','Fictional volunteer','last@local.test','Example application');
RESET ROLE;
SELECT extensions.ok(EXISTS(SELECT FROM public.trusted_member
  WHERE user_id='df190010-0000-4000-8000-000000000008' AND status IS NULL),
  'an unavailable inbox cannot reject the application');
SELECT extensions.is((SELECT data->>'count' FROM reviewer_inboxes
  WHERE user_id='df190010-0000-4000-8000-000000000002' AND created_at>=now()),'2',
  'a failure for one reviewer does not skip the next reviewer');
SELECT * FROM extensions.finish();
ROLLBACK;

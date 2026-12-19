BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(8);
SELECT extensions.ok(
  has_function_privilege('service_role', signature,'EXECUTE')
  AND NOT has_function_privilege('anon',signature,'EXECUTE')
  AND NOT has_function_privilege('authenticated',signature,'EXECUTE'),
  'only the service can read the minimal list of current queue recipients')
FROM (VALUES ('public.admin_queue_notification_recipients(uuid)')) a(signature);

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,banned_until,deleted_at)
SELECT ('d1a11901-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated',
 'queue-recipient-'||n||'@local.test',now(),
 CASE n WHEN 1 THEN '{"role":" SUPER_ADMIN "}'::jsonb
        WHEN 3 THEN '{}'::jsonb
        WHEN 4 THEN '{"role":"admin","is_super_admin":"true"}'::jsonb
        ELSE '{"is_super_admin":true}'::jsonb END,
 '{"role":"super_admin","is_super_admin":true}'::jsonb,now(),now(),
 CASE WHEN n=5 THEN now()+interval '1 hour' WHEN n=6 THEN now()-interval '1 hour' END,
 CASE WHEN n=7 THEN now() END FROM generate_series(1,7) AS users(n);

SET LOCAL ROLE service_role;
SELECT extensions.results_eq(
  $$SELECT id FROM unnest(public.admin_queue_notification_recipients(NULL)) id WHERE id::text LIKE 'd1a11901-0000-4000-8000-%' ORDER BY id$$,
  $$VALUES ('d1a11901-0000-4000-8000-000000000001'::uuid),('d1a11901-0000-4000-8000-000000000002'::uuid),
    ('d1a11901-0000-4000-8000-000000000006'::uuid)$$,
  'only active administrators with server-managed roles or a boolean claim are included');
SELECT extensions.is(public.admin_queue_notification_recipients('d1a11901-0000-4000-8000-000000000001'),
 ARRAY['d1a11901-0000-4000-8000-000000000001'::uuid],'a specific request never returns another admin');
SELECT extensions.is(public.admin_queue_notification_recipients('d1a11901-0000-4000-8000-000000000003'),ARRAY[]::uuid[],
 'user-supplied metadata confers no access');
SELECT extensions.is(public.admin_queue_notification_recipients('d1a11901-0000-4000-8000-000000000004'),ARRAY[]::uuid[],
 'a string true does not qualify');
SELECT extensions.is(public.admin_queue_notification_recipients('d1a11901-0000-4000-8000-000000000005'),ARRAY[]::uuid[],
 'a banned account gets no alerts');
RESET ROLE;
UPDATE auth.users SET raw_app_meta_data='{}'::jsonb WHERE id='d1a11901-0000-4000-8000-000000000002';
UPDATE auth.users SET raw_app_meta_data='{"role":"super_admin"}'::jsonb WHERE id='d1a11901-0000-4000-8000-000000000003';
SET LOCAL ROLE service_role;
SELECT extensions.is(public.admin_queue_notification_recipients('d1a11901-0000-4000-8000-000000000002'),ARRAY[]::uuid[],
 'a demoted recipient immediately disappears');
SELECT extensions.is(public.admin_queue_notification_recipients('d1a11901-0000-4000-8000-000000000003'),
 ARRAY['d1a11901-0000-4000-8000-000000000003'::uuid],'a new reviewer is eligible without waiting for a cache');
RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;

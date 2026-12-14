BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Only synthetic records. Roll back the whole fixture including the queue reset.
DELETE FROM public.content_reports;
DELETE FROM public.content_flags;
DELETE FROM public.trusted_member;
INSERT INTO auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES
  ('fe990000-0000-4000-8000-000000000001','authenticated','authenticated','queues-spoof@local.test','{}','{"is_super_admin":true}'),
  ('fe990000-0000-4000-8000-000000000002','authenticated','authenticated','queues-admin@local.test','{"is_super_admin":true}','{}'),
  ('fe990000-0000-4000-8000-000000000003','authenticated','authenticated','queues-member@local.test','{}','{}'),
  ('fe990000-0000-4000-8000-000000000004','authenticated','authenticated','queues-role@local.test','{"role":" Super_Admin "}','{}');

SET LOCAL request.jwt.claims = '{"role":"service_role"}';
INSERT INTO public.trusted_member(id,user_id,name,email)
VALUES ('fe990000-0000-4000-8000-000000000003','fe990000-0000-4000-8000-000000000003','Fictional Member','private@local.test');

SELECT extensions.ok(
  has_function_privilege('service_role',signature,'EXECUTE')
  AND NOT has_function_privilege('anon',signature,'EXECUTE')
  AND NOT has_function_privilege('authenticated',signature,'EXECUTE'),
  signature || ' is limited to the service')
FROM (VALUES ('public.get_admin_queue_snapshot(uuid)'),
  ('public.get_admin_moderation_page(uuid,text,text,integer)'),
  ('public.grant_trusted_membership(uuid,uuid)'),
  ('public.decide_trusted_application(uuid,uuid,boolean,boolean)')) AS functions(signature);

SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($$SELECT public.get_admin_queue_snapshot('fe990000-0000-4000-8000-000000000001')$$,
  '42501','Super admin access required.','editable metadata cannot grant access');
SELECT extensions.throws_ok($$SELECT public.get_admin_moderation_page(NULL,'reports','pending',0)$$,
  '42501','Super admin access required.','a page requires an active actor');
SELECT extensions.throws_ok($$SELECT public.decide_trusted_application('fe990000-0000-4000-8000-000000000003','fe990000-0000-4000-8000-000000000003',NULL,true)$$,
  '42501','Super admin access required.','an applicant cannot self-approve');
SELECT extensions.throws_ok($$SELECT public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','reports','blocked',0)$$,
  '22023','Invalid moderation page.','reject a cross-queue filter');
SELECT extensions.throws_ok($$SELECT public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','flags','pending',-1)$$,
  '22023','Invalid moderation page.','reject a negative page');
SELECT extensions.is(public.get_admin_queue_snapshot('fe990000-0000-4000-8000-000000000004')->'reportPreview',
  '[]'::jsonb,'a role-based administrator sees an empty preview');
RESET ROLE;

INSERT INTO public.content_reports(content_type,content_id,reason,description,priority,status,created_at,ai_metadata)
SELECT 'profile','fe990000-0000-4000-8000-000000000003','Case '||n,'Private narrative', 'normal',
  'new', now() - interval '8 days' + n * interval '1 second',NULL
FROM generate_series(1,1005) n;
INSERT INTO public.content_reports(content_type,content_id,reason,description,priority,status,created_at,ai_metadata,resolution_notes)
SELECT 'profile','fe990000-0000-4000-8000-000000000003',reason,'Private narrative',priority,state,now(),
  CASE WHEN state = 'done' THEN '{"verdict":"Private model output"}'::jsonb END,'Private notes'
FROM (VALUES ('Closed','critical','done'),('Dismissed','critical','false_positive'),
  ('Investigate','critical',E'\tInvestigating '),('Escalation','high','legal-review'),
  ('Unclassified','medium',NULL),('Unknown','normal','novel_state')) f(reason,priority,state);
INSERT INTO public.content_flags(content_type,content_id,flag_type,confidence_score,status,flag_details,flag_source)
SELECT 'profile','fe990000-0000-4000-8000-000000000003','Fixture '||n, n::numeric/10,
  CASE WHEN n = 10 THEN 'blocked' WHEN n < 9 THEN 'pending' END, '{"reasoning":"Private analysis"}', 'ai'
FROM generate_series(1,10) n;

SET LOCAL ROLE service_role;
CREATE TEMP TABLE queue_snapshot AS SELECT public.get_admin_queue_snapshot('fe990000-0000-4000-8000-000000000002') AS value;
SELECT extensions.is(value->'reports', '{"total":1011,"pending":1007,"underReview":1,"escalated":1,"resolved":1,"highPriority":4,"openHighPriority":2,"recentWeek":6}'::jsonb,
  'full counts exceed the API cap, classify legacy values and separate historical from open priority') FROM queue_snapshot;
SELECT extensions.is(value->'moderation'->>'pendingFlags','9','null flags count as pending independently of reports') FROM queue_snapshot;
SELECT extensions.is(value->'moderation'->>'pending','1016','combined count includes each pending item once') FROM queue_snapshot;
SELECT extensions.is(value->'moderation'->>'resolved','3','decided flags and closed reports retain their semantics') FROM queue_snapshot;
SELECT extensions.is(value->'moderation'->>'automationTotal','11','AI activity includes reports and flags') FROM queue_snapshot;
SELECT extensions.is(value->>'trustedPendingCount','1','only undecided applications are counted') FROM queue_snapshot;
SELECT extensions.is((value->>'feedbackCount')::bigint,(SELECT count(*) FROM public.feedback),'feedback count includes all submissions') FROM queue_snapshot;
SELECT extensions.ok(value::text !~* 'private|@local|description|ai_metadata|flag_details|resolution_notes|reporter_id|content_id',
  'no raw details, contact fields or provider metadata in the summary') FROM queue_snapshot;
SELECT extensions.is(jsonb_array_length(value->'reportPreview'),4,'report previews are capped') FROM queue_snapshot;
SELECT extensions.is(jsonb_array_length(value->'flaggedContent'),3,'flag previews are capped') FROM queue_snapshot;
SELECT extensions.is(value#>>'{reportPreview,0,reason}','Investigate','critical open items lead the overview') FROM queue_snapshot;
SELECT extensions.is(value#>>'{reportPreview,1,reason}','Escalation','escalated items are reachable') FROM queue_snapshot;
SELECT extensions.is(value#>>'{flaggedContent,0,flag_type}','Fixture 9','highest open confidence leads') FROM queue_snapshot;

CREATE TEMP TABLE queue_pages AS SELECT
  public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','reports','pending',0) AS first_page,
  public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','reports','pending',20) AS last_page,
  public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','reports','under_review',0) AS reviewing,
  public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','flags','pending',0) AS flags;
SELECT extensions.ok(jsonb_array_length(first_page->'items')=50 AND (first_page->>'hasMore')::boolean,
  'first page is bounded and signals additional work') FROM queue_pages;
SELECT extensions.ok(jsonb_array_length(last_page->'items')=7 AND NOT (last_page->>'hasMore')::boolean,
  'reports beyond row 1,000 are reachable') FROM queue_pages;
SELECT extensions.is(first_page#>>'{items,0,reason}','Case 1','oldest item first at the same priority') FROM queue_pages;
SELECT extensions.is(last_page#>>'{items,0,reason}','Case 1001','page boundaries are stable') FROM queue_pages;
SELECT extensions.is(reviewing#>>'{items,0,status}','under_review','filter normalization agrees with preview') FROM queue_pages;
SELECT extensions.is(reviewing#>>'{items,0,content_details,id}','fe990000-0000-4000-8000-000000000003',
  'content is available even when no reporter remains') FROM queue_pages;
SELECT extensions.ok(jsonb_array_length(flags->'items')=9 AND flags#>>'{items,0,flag_type}'='Fixture 9',
  'the null-status flag is reachable, in preview order') FROM queue_pages;
SELECT extensions.ok((SELECT last_page->'items' @> '[{"reason":"Unclassified","status":"pending"}]'::jsonb FROM queue_pages),
  'reports with a null status are reachable through pending');
SELECT extensions.is(public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','flags','blocked',0)#>>'{items,0,flag_type}',
  'Fixture 10','blocked flags are reachable');
SELECT extensions.is(jsonb_array_length(public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','reports',NULL,0)->'items'),
  50,'the unfiltered report queue stays bounded');
SELECT extensions.throws_ok($$SELECT public.grant_trusted_membership('fe990000-0000-4000-8000-000000000001','fe990000-0000-4000-8000-000000000001')$$,
  '42501','Super admin access required.','a manual grant cannot bypass actor checks');
SELECT extensions.is(public.grant_trusted_membership('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003'),
  'exists','manual grants preserve a pending application');
SELECT extensions.ok(first_page::text !~* 'email|request_fingerprint|@local','detail pages omit emails and request identifiers') FROM queue_pages;

SELECT extensions.throws_ok($$SELECT public.decide_trusted_application('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000001',NULL,true)$$,
  'P0002','Application unavailable.','no application cannot become an approval');
SELECT extensions.is(public.decide_trusted_application('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003',NULL,true),
  'updated','first approval commits');
SELECT extensions.is(public.decide_trusted_application('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003',NULL,true),
  'unchanged','an approval retry is idempotent');
SELECT extensions.throws_ok($$SELECT public.decide_trusted_application('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003',NULL,false)$$,
  'P0001','Application changed.','a stale denial cannot revoke a concurrent approval');
SELECT extensions.is((SELECT count(*) FROM public.notifications WHERE user_id='fe990000-0000-4000-8000-000000000003' AND action_url='/trusted-member'),1::bigint,
  'a retry emits only one in-app notice');
SELECT extensions.ok((SELECT trusted_member FROM public.profiles WHERE id='fe990000-0000-4000-8000-000000000003'),'approval is reflected on the profile');
SELECT extensions.is(public.decide_trusted_application('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003',true,false),
  'updated','an explicit revocation may proceed');
SELECT extensions.ok(NOT (SELECT trusted_member FROM public.profiles WHERE id='fe990000-0000-4000-8000-000000000003'),'revocation clears the profile');
SELECT extensions.is(public.grant_trusted_membership('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003'),
  'exists','a concurrent manual grant cannot overwrite a denial');
SELECT extensions.is(public.grant_trusted_membership('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000004'),
  'added','a new manual grant succeeds');
SELECT extensions.is(public.grant_trusted_membership('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000004'),
  'exists','a retry cannot grant twice');
SELECT extensions.is((SELECT count(*) FROM public.notifications WHERE user_id='fe990000-0000-4000-8000-000000000004' AND action_url='/trusted-member'),1::bigint,
  'a repeated manual grant has one notification');
SELECT extensions.ok((SELECT t.status AND p.trusted_member AND t.email='queues-role@local.test' FROM public.trusted_member t JOIN public.profiles p ON p.id=t.user_id
  WHERE t.user_id='fe990000-0000-4000-8000-000000000004'),'the canonical identity and profile reflect the grant');
RESET ROLE;
UPDATE public.content_flags SET status='confirmed' WHERE flag_type='Fixture 9';
SELECT extensions.is(public.get_admin_moderation_page('fe990000-0000-4000-8000-000000000002','flags','confirmed',0)#>>'{items,0,flag_type}',
  'Fixture 9','confirmed flags are served separately');
DELETE FROM public.content_reports;
INSERT INTO public.content_reports(content_type,content_id,reason,description,priority,status,created_at)
VALUES ('profile','fe990000-0000-4000-8000-000000000003','Undated','Synthetic report',NULL,NULL,NULL);
SELECT extensions.ok(public.get_admin_queue_snapshot('fe990000-0000-4000-8000-000000000002')->'reportPreview'
  @> '[{"reason":"Undated","status":"pending","priority":null,"created_at":null}]'::jsonb,
  'legacy missing fields do not lose the whole preview');
CREATE TEMP TABLE before_grant AS SELECT id,trusted_member FROM public.profiles WHERE id='fe990000-0000-4000-8000-000000000001';
ALTER TABLE public.notifications ADD CONSTRAINT synthetic_grant_failure CHECK (user_id <> 'fe990000-0000-4000-8000-000000000001') NOT VALID;
SELECT extensions.throws_ok($$SELECT public.grant_trusted_membership('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000001')$$,
  '23514',NULL,'a notification failure aborts a manual grant');
SELECT extensions.ok(NOT EXISTS (SELECT 1 FROM public.trusted_member WHERE user_id='fe990000-0000-4000-8000-000000000001')
  AND (SELECT p.trusted_member IS NOT DISTINCT FROM b.trusted_member FROM public.profiles p JOIN before_grant b USING(id)),
  'failed grant leaves the exact previous profile and no membership');

ALTER TABLE public.notifications ADD CONSTRAINT synthetic_notice_failure CHECK (user_id <> 'fe990000-0000-4000-8000-000000000003') NOT VALID;
SELECT extensions.throws_ok($$SELECT public.decide_trusted_application('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000003',false,true)$$,
  '23514',NULL,'a notification failure aborts the decision');
SELECT extensions.ok((SELECT NOT t.status AND NOT p.trusted_member FROM public.trusted_member t JOIN public.profiles p ON p.id=t.user_id
  WHERE t.user_id='fe990000-0000-4000-8000-000000000003'),'both profile and decision roll back');
INSERT INTO app_private.account_deletion_operations(target_user_id,requested_by,mode,delete_projects,phase)
VALUES ('fe990000-0000-4000-8000-000000000002','fe990000-0000-4000-8000-000000000002','self_delete',true,'external_pending');
SELECT extensions.throws_ok($$SELECT public.get_admin_queue_snapshot('fe990000-0000-4000-8000-000000000002')$$,
  '42501','Super admin access required.','pending deletion blocks the administrator');
INSERT INTO app_private.account_deletion_operations(target_user_id,requested_by,mode,delete_projects,phase)
VALUES ('fe990000-0000-4000-8000-000000000003','fe990000-0000-4000-8000-000000000003','self_delete',true,'external_pending');
SELECT extensions.throws_ok($$SELECT public.decide_trusted_application('fe990000-0000-4000-8000-000000000004','fe990000-0000-4000-8000-000000000003',false,true)$$,
  'P0002','Application unavailable.','an inactive account cannot be approved');
SELECT extensions.throws_ok($$SELECT public.grant_trusted_membership('fe990000-0000-4000-8000-000000000004','fe990000-0000-4000-8000-000000000003')$$,
  'P0002','Member unavailable.','an inactive account cannot receive a manual grant');
SELECT * FROM extensions.finish();
ROLLBACK;

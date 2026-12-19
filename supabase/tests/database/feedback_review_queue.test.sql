BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(46);
SELECT extensions.ok(
  has_function_privilege('service_role',signature,'EXECUTE')
  AND NOT has_function_privilege('anon',signature,'EXECUTE')
  AND NOT has_function_privilege('authenticated',signature,'EXECUTE'),
  'service only ' || signature)
FROM (VALUES ('public.admin_feedback_page(uuid,text,text,text,text,integer)'),
  ('public.review_platform_feedback(uuid,uuid,text,text,text)'),
  ('app_private.clear_changed_feedback_review()')) signatures(signature);
SELECT extensions.ok(NOT has_table_privilege(role_name,relation_name,'SELECT,INSERT,UPDATE,DELETE'),
  role_name || ' has no direct access to ' || relation_name)
FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
CROSS JOIN (VALUES ('app_private.feedback_reviews'),('app_private.feedback_review_targets')) targets(relation_name);
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,banned_until)
SELECT ('f8750400-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated',
 'inbox-'||n||'@fictional.local',now(),
 CASE n WHEN 1 THEN '{"role":" SUPER_ADMIN "}'::jsonb WHEN 3 THEN '{}'::jsonb
        ELSE '{"is_super_admin":true}'::jsonb END,'{"is_super_admin":true}'::jsonb,now(),now(),
 CASE WHEN n=4 THEN now()+interval '1 hour' END FROM generate_series(1,4) AS users(n);
CREATE TEMP TABLE reviewers AS SELECT 'f8750400-0000-4000-8000-000000000001'::uuid actor,
 'f8750400-0000-4000-8000-000000000002'::uuid colleague,
 'f8750400-0000-4000-8000-000000000003'::uuid author,
 'f8750400-0000-4000-8000-000000000004'::uuid suspended,
 'f8750400-0000-4000-8001-000000000000'::uuid item;
INSERT INTO public.feedback(id,user_id,email,section,title,feedback,page_path,metadata,created_at)
SELECT item,author,'inbox-3@fictional.local','idea','OakInbox volunteer note',
 'An example 10%_test','/reset-password/never-return?code=untrusted',
 '{"adminModeration":{"status":"approved","notes":"unverified"},"secret":"never-return"}',now()
 FROM reviewers;
CREATE TEMP TABLE snapshots(label text PRIMARY KEY, result jsonb NOT NULL);
GRANT SELECT ON TABLE reviewers TO service_role, authenticated;
GRANT INSERT, SELECT ON TABLE snapshots TO service_role;
SET LOCAL ROLE service_role;
SELECT extensions.throws_ok($$SELECT public.admin_feedback_page(author,'','all','all','newest',1) FROM reviewers$$,
 '42501',NULL,'user-controlled administrator metadata gives no visibility');
SELECT extensions.throws_ok($$SELECT public.admin_feedback_page(suspended,'','all','all','newest',1) FROM reviewers$$,
 '42501',NULL,'banned admins cannot read the inbox');
SELECT extensions.throws_ok($$SELECT public.admin_feedback_page(actor,repeat('x',121),'all','all','newest',1) FROM reviewers$$,
 '22023',NULL,'search is bounded');
SELECT extensions.throws_ok($$SELECT public.admin_feedback_page(actor,'','all','all','unknown',1) FROM reviewers$$,
 '22023',NULL,'sort modes are enumerated');
SELECT extensions.throws_ok($$SELECT public.admin_feedback_page(actor,'','all','all','newest',0) FROM reviewers$$,
 '22023',NULL,'page numbers are positive');
INSERT INTO snapshots SELECT 'first',public.admin_feedback_page(actor,'OakInbox','idea','all','pending_first',1) FROM reviewers;
SELECT extensions.is(result#>>'{items,0,moderation_status}','pending','an unverified legacy decision is never authoritative') FROM snapshots;
SELECT extensions.ok(NOT result::text ~ 'never-return|metadata|adminModeration|unverified|page_path|anonymous_id|user_id|reviewed_by',
 'the list excludes private metadata, claims, route details and reviewer identities') FROM snapshots;
SELECT extensions.is(public.admin_feedback_page(actor,'10%_test','all','all','newest',1)->>'matched','1','punctuation is a literal term') FROM reviewers;
SELECT extensions.is(public.admin_feedback_page(actor,'10%ztest','all','all','newest',1)->>'matched','0','search is not a wildcard pattern') FROM reviewers;
SELECT extensions.throws_ok($$SELECT public.review_platform_feedback(author,item,result#>>'{items,0,version}','approved',NULL)
 FROM reviewers,snapshots$$,'42501',NULL,'an author cannot review their own entry by claiming the admin role');
SELECT extensions.throws_ok($$SELECT public.review_platform_feedback(actor,item,result#>>'{items,0,version}','invalid',NULL)
 FROM reviewers,snapshots$$,'22023',NULL,'unknown transitions fail closed');
SELECT extensions.is(public.review_platform_feedback(colleague,item,result#>>'{items,0,version}','approved',NULL),
 'changed','a second admin cannot reuse the first review') FROM reviewers,snapshots;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','flagged','Staff only'),
 'saved','a current admin can flag the item') FROM reviewers,snapshots;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','delete',NULL),
 'changed','an old tab cannot remove the newly reviewed item') FROM reviewers,snapshots;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','flagged','Staff only'),
 'changed','a lost response never rewrites the decision') FROM reviewers,snapshots;
RESET ROLE;
SELECT extensions.is((SELECT count(*)::int FROM app_private.feedback_reviews r JOIN reviewers ON r.feedback_id=item
 WHERE r.status='flagged' AND r.reviewed_by=actor AND notes='Staff only'),1,'one private decision with the verified actor');
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"role":"authenticated","sub":"f8750400-0000-4000-8000-000000000003"}';
SELECT extensions.ok((SELECT count(*)=1 AND bool_and(NOT to_jsonb(f)::text ~ 'Staff only|flagged')
 FROM public.feedback f,reviewers WHERE f.id=item),'the author can see only their submission, never the private decision');
UPDATE public.feedback SET feedback=feedback,metadata='{"adminModeration":{"status":"approved"}}',updated_at=now()
  WHERE id=(SELECT item FROM reviewers);
RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO snapshots SELECT 'reviewed',public.admin_feedback_page(actor,'oakinbox','all','flagged','newest',1) FROM reviewers;
SELECT extensions.is(result#>>'{items,0,moderation_status}','flagged','changing metadata cannot approve a submission or erase its flag')
 FROM snapshots WHERE label='reviewed';
SELECT extensions.ok(NOT result::text ~ 'Staff only','private notes stay outside review items') FROM snapshots WHERE label='reviewed';
RESET ROLE;
SET LOCAL ROLE authenticated;
UPDATE public.feedback SET feedback='A different response' WHERE id=(SELECT item FROM reviewers);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','approved',NULL),
 'changed','changing the text invalidates a review in progress') FROM reviewers,snapshots WHERE label='reviewed';
INSERT INTO snapshots SELECT 'edited',public.admin_feedback_page(actor,'OakInbox','all','all','newest',1) FROM reviewers;
SELECT extensions.is(result#>>'{items,0,moderation_status}','pending','an edit reopens the feedback') FROM snapshots WHERE label='edited';
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','approved',NULL),
 'saved','the reviewer can approve the new text') FROM reviewers,snapshots WHERE label='edited';
INSERT INTO snapshots SELECT 'approved',public.admin_feedback_page(actor,'OakInbox','all','approved','newest',1) FROM reviewers;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','pending',NULL),
 'saved','a reviewer can undo the decision') FROM reviewers,snapshots WHERE label='approved';
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','approved',NULL),
 'changed','the original pending review cannot be reused after a reset') FROM reviewers,snapshots WHERE label='edited';
RESET ROLE;
UPDATE public.feedback SET title=repeat('a',501), feedback='OakInbox long comment' WHERE id=(SELECT item FROM reviewers);
INSERT INTO public.feedback(user_id,email,section,title,feedback,created_at)
SELECT author,'inbox-3@fictional.local','issue','OakInbox page '||n,'Example result','2026-01-07T12:00:00Z'
FROM reviewers,generate_series(1,1003) n;
INSERT INTO public.feedback(user_id,email,section,title,feedback,rating,purpose,context_kind,context_id)
SELECT author,'inbox-3@fictional.local','other','OakInbox experience','Example rating',4,'platform_experience','volunteer_hours',author FROM reviewers;
SET LOCAL ROLE service_role;
INSERT INTO snapshots SELECT 'long',public.admin_feedback_page(actor,'OakInbox','idea','all','newest',1) FROM reviewers;
SELECT extensions.ok((result#>>'{items,0,truncated}')::boolean AND char_length(result#>>'{items,0,title}')=500,
 'overlong legacy content is bounded and disclosed') FROM snapshots WHERE label='long';
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','approved',NULL),
 'truncated','unseen content cannot be approved') FROM reviewers,snapshots WHERE label='long';
SELECT extensions.is(public.admin_feedback_page(actor,'OAKINBOX','experience','all','newest',1)#>>'{items,0,rating}',
 '4','the separate experience filter includes ratings') FROM reviewers;
INSERT INTO snapshots SELECT 'end',public.admin_feedback_page(actor,'oakinbox','issue','all','newest',9999) FROM reviewers;
SELECT extensions.ok(result->>'matched'='1003' AND result->>'page'='41' AND jsonb_array_length(result->'items')=3,
 'the last page is clamped without truncating the queue at 1000') FROM snapshots WHERE label='end';
SELECT extensions.is((SELECT count(DISTINCT entry->>'id')::int FROM reviewers,generate_series(1,41) n,
  LATERAL jsonb_array_elements(public.admin_feedback_page(actor,'oakinbox','issue','all','newest',n)->'items') entry),
 1003,'equal timestamps have stable page boundaries');
SELECT extensions.is(public.admin_feedback_page(actor,'OakInbox','all','all','newest',1)#>>'{counts,total}',
 '1005','status counts cover the complete search across types') FROM reviewers;
SELECT extensions.is(public.admin_feedback_page(actor,'OakInbox page 1003','issue','pending','oldest',1)->>'matched',
 '1','search reaches beyond the first page before paginating') FROM reviewers;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','archived',NULL),
 'saved','the long submission can be archived') FROM reviewers,snapshots WHERE label='long';
INSERT INTO snapshots SELECT 'archived',public.admin_feedback_page(actor,'OakInbox','all','archived','pending_first',1) FROM reviewers;
SELECT extensions.ok(result->>'matched'='1' AND result#>>'{counts,pending}'='1004' AND result#>>'{counts,archived}'='1',
 'a status filter narrows the list while keeping status totals for the search') FROM snapshots WHERE label='archived';
SELECT extensions.is(public.admin_feedback_page(actor,'OakInbox','all','all','pending_first',41)#>>'{items,4,moderation_status}',
 'archived','pending-first ordering applies across pages') FROM reviewers;
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','delete',NULL),
 'deleted','a reviewed deletion succeeds') FROM reviewers,snapshots WHERE label='archived';
SELECT extensions.is(public.review_platform_feedback(actor,item,result#>>'{items,0,version}','delete',NULL),
 'absent','removal retries report an already absent row') FROM reviewers,snapshots WHERE label='archived';
RESET ROLE;
SELECT extensions.ok(NOT EXISTS (SELECT 1 FROM app_private.feedback_reviews,reviewers WHERE feedback_id=item),
 'deletion also removes the private review');
SELECT * FROM extensions.finish();
ROLLBACK;

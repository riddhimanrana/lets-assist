BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

CREATE FUNCTION pg_temp.hours_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('a7440000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid;
$$;
CREATE FUNCTION pg_temp.claim_hours() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.claim_due_hours_publications_v2('2020-01-02T00:00:00Z',10);
$$;
-- Drain other fixtures first, then compare against a baseline.
DO $$
BEGIN
  FOR attempt IN 1..500 LOOP
    EXIT WHEN jsonb_array_length(pg_temp.claim_hours()->'sessions')=0;
  END LOOP;
END;
$$;
CREATE TEMP TABLE hours_baseline AS SELECT pg_temp.claim_hours() AS body;

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT pg_temp.hours_id(n),'authenticated','authenticated','outside-'||n||'@local.test',now(),'{}',
  jsonb_build_object('username','outside_'||n,'full_name','Outside fixture '||n),now(),now()
FROM generate_series(1,2) n;

-- Every session runs 09:00 to 12:00 UTC on a date after the approval boundary.
-- 11: checkout seven minutes late, nothing saved, so no reason can be reused.
-- 12: attendance inside the slot. 13: early arrival with a recorded correction
-- reason for exactly the saved intervals. 14: early arrival whose only reason
-- belongs to an older attendance revision.
INSERT INTO public.projects(id,creator_id,title,location,description,event_type,verification_method,schedule,status,project_timezone)
SELECT pg_temp.hours_id(n),pg_temp.hours_id(1),'Outside fixture '||n,'Local','Fictional hours session',
  'oneTime','manual',jsonb_build_object('oneTime',jsonb_build_object(
    'date','2020-01-03','startTime','09:00','endTime','12:00','volunteers',10)),'upcoming','UTC'
FROM generate_series(11,16) n;

INSERT INTO public.project_signups(id,project_id,user_id,schedule_id,status,created_at,check_in_time,check_out_time)
SELECT pg_temp.hours_id(id),pg_temp.hours_id(project),pg_temp.hours_id(2),'oneTime','attended',
  '2020-01-02T12:00Z',checkin::timestamptz,checkout::timestamptz
FROM (VALUES
  (21,11,'2020-01-03T09:03Z','2020-01-03T12:07Z'),
  (22,12,'2020-01-03T09:00Z','2020-01-03T11:00Z'),
  (23,13,'2020-01-03T08:50Z','2020-01-03T11:00Z'),
  (24,14,'2020-01-03T08:50Z','2020-01-03T11:00Z'),
  (25,15,'2020-01-03T08:50Z','2020-01-03T11:00Z'),
  (26,16,'2020-01-03T08:50Z','2020-01-03T11:00Z')
) s(id,project,checkin,checkout);

INSERT INTO public.project_attendance_intervals(signup_id,project_id,check_in_time,check_out_time)
VALUES(pg_temp.hours_id(23),pg_temp.hours_id(13),'2020-01-03T08:50Z','2020-01-03T11:00Z'),
      (pg_temp.hours_id(24),pg_temp.hours_id(14),'2020-01-03T08:50Z','2020-01-03T11:00Z');
UPDATE public.project_signups SET attendance_revision=1 WHERE id=pg_temp.hours_id(23);
UPDATE public.project_signups SET attendance_revision=2 WHERE id=pg_temp.hours_id(24);

INSERT INTO private.project_attendance_changes(signup_id,project_id,request_id,request_payload,reason,
  old_intervals,new_intervals,new_credited_minutes,old_revision,new_revision,result,created_at)
SELECT pg_temp.hours_id(signup),pg_temp.hours_id(project),pg_temp.hours_id(signup+30),'{}','Arrived early to set up',
  '[]',private.signup_attendance_intervals(pg_temp.hours_id(signup)),130,0,1,'{}','2020-01-03T13:00Z'
FROM (VALUES (23,13),(24,14)) c(signup,project);

-- Both paper sessions have a reason. Only project 15 has the exact reviewed visits.
INSERT INTO public.project_attendance_intervals(signup_id,project_id,check_in_time,check_out_time)
SELECT pg_temp.hours_id(n+10),pg_temp.hours_id(n),'2020-01-03T08:50Z','2020-01-03T11:00Z'
FROM generate_series(15,16) n;
UPDATE public.project_signups SET attendance_revision=1 WHERE id IN (pg_temp.hours_id(25),pg_temp.hours_id(26));
INSERT INTO public.project_paper_scan_batches(id,project_id,schedule_id,created_by,status,image_count)
SELECT pg_temp.hours_id(n+100),pg_temp.hours_id(n),'oneTime',pg_temp.hours_id(1),'committed',1
FROM generate_series(15,16) n;
INSERT INTO public.project_paper_scan_rows(batch_id,project_id,sheet_row_number,raw_extraction,name,
  decision,outcome,committed_signup_id,attendance_intervals,check_in_time,check_out_time,
  review_acknowledged,identity_confirmed,time_exception_reason)
SELECT pg_temp.hours_id(n+100),pg_temp.hours_id(n),1,'{}','Synthetic attendee','include','signup_updated',
  pg_temp.hours_id(n+10),private.normalize_attendance_intervals(jsonb_build_array(
    jsonb_build_object('checkIn',reviewed,'checkOut','2020-01-03T11:00Z'))),
  reviewed::timestamptz,'2020-01-03T11:00Z',true,true,'Recorded setup time'
FROM (VALUES (15,'2020-01-03T08:50Z'),(16,'2020-01-03T08:40Z')) paper(n,reviewed);

-- The rollback app must still receive exactly its five known counters.
-- Run both entry points from the same pre-claim state to prove that stripping
-- a display counter changes neither the classification nor the attempts.
SAVEPOINT legacy_worker;
CREATE TEMP TABLE legacy_pass AS SELECT public.claim_due_hours_publications('2020-01-02T00:00:00Z',10) AS body;
SELECT extensions.is((SELECT array_agg(key ORDER BY key) FROM legacy_pass, jsonb_object_keys(body->'heldSessions') key),
  ARRAY['historical','invalidAttendance','invalidSchedule','missingCreator','oversized'],
  'legacy workers keep their exact five hold keys');
SELECT extensions.is((SELECT jsonb_array_length(body->'sessions') FROM legacy_pass),3,
  'the legacy claim holds exactly the same three sessions');
SELECT extensions.ok((SELECT body->'sessions' @> jsonb_build_array(jsonb_build_object('projectId',pg_temp.hours_id(12)),
  jsonb_build_object('projectId',pg_temp.hours_id(13)),jsonb_build_object('projectId',pg_temp.hours_id(15))) FROM legacy_pass),
  'the rollback worker can publish all eligible sessions');
SELECT extensions.is((SELECT jsonb_array_length(pg_temp.claim_hours()->'sessions')),0,
  'the new worker cannot immediately re-claim a legacy attempt');
ROLLBACK TO legacy_worker;
CREATE TEMP TABLE first_pass AS SELECT pg_temp.claim_hours() AS body;
CREATE FUNCTION pg_temp.selected(n integer) RETURNS boolean LANGUAGE sql AS $$
  SELECT body->'sessions' @> jsonb_build_array(jsonb_build_object('projectId',pg_temp.hours_id(n))) FROM first_pass;
$$;

SELECT extensions.is(
  (SELECT (f.body->'heldSessions'->>'outsideSchedule')::integer
     - (b.body->'heldSessions'->>'outsideSchedule')::integer FROM first_pass f, hours_baseline b),3,
  'sessions that need an out-of-schedule reason are counted as held');
SELECT extensions.ok(NOT pg_temp.selected(11),'a late checkout with no reason is never claimed for automatic publication');
SELECT extensions.ok(NOT pg_temp.selected(14),'a reason for an older attendance revision does not authorize the current intervals');
SELECT extensions.ok(pg_temp.selected(12),'attendance inside the slot is still claimed');
SELECT extensions.ok(pg_temp.selected(13),'a recorded reason for exactly the saved intervals keeps the session claimable');
SELECT extensions.is(
  (SELECT count(*)::integer FROM first_pass, jsonb_object_keys(body->'heldSessions')),6,
  'the held inventory carries the five original reasons plus outsideSchedule');
SELECT extensions.ok(
  (SELECT NOT EXISTS (SELECT 1 FROM app_private.hours_publication_discovery_attempts a
     WHERE a.project_id IN (pg_temp.hours_id(11),pg_temp.hours_id(14),pg_temp.hours_id(16)))),
  'held sessions do not consume a claim attempt');

SELECT extensions.ok(pg_temp.selected(15),'a paper review of the saved intervals is claimable');
SELECT extensions.ok(NOT pg_temp.selected(16),'a paper review of different intervals is held');

-- Use the real automatic transaction for every fixture. None of the claims
-- supply a reason. Any refusal other than the intended rule fails the test.
CREATE FUNCTION pg_temp.publish_outside_fixture(n integer) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE entries jsonb;
BEGIN
  SELECT jsonb_build_array(jsonb_build_object('signupId',id,'checkIn',check_in_time,
    'checkOut',check_out_time,'attendanceRevision',attendance_revision))
  INTO entries FROM public.project_signups WHERE id=pg_temp.hours_id(n+10);
  RETURN public.publish_claimed_volunteer_hours_automatic(
    pg_temp.hours_id(1),pg_temp.hours_id(n),'oneTime',entries,
    'hours-publication:v1:'||repeat(n::text,32))->>'outcome' = 'accepted';
EXCEPTION WHEN SQLSTATE '22023' THEN
  IF SQLERRM <> 'outside_schedule_requires_reason' THEN RAISE; END IF;
  RETURN false;
END;
$$;
SELECT extensions.is(pg_temp.publish_outside_fixture(n),pg_temp.selected(n),
  'discovery agrees with the publication transaction for session '||n) FROM generate_series(11,16) n;

SELECT * FROM extensions.finish();
ROLLBACK;

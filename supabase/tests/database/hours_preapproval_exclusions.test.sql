BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

CREATE FUNCTION pg_temp.hours_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('a7420000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid;
$$;
CREATE FUNCTION pg_temp.claim_hours() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.claim_due_hours_publications_v2('2020-01-02T00:00:00Z',10);
$$;
-- Compare to a baseline so other synthetic fixtures cannot supply the proof.
DO $$
BEGIN
  FOR attempt IN 1..500 LOOP
    EXIT WHEN jsonb_array_length(pg_temp.claim_hours()->'sessions')=0;
  END LOOP;
END;
$$;
CREATE TEMP TABLE hours_baseline AS SELECT pg_temp.claim_hours() AS body;
CREATE FUNCTION pg_temp.delta(p_body jsonb, field text, reason text) RETURNS integer LANGUAGE sql AS $$
  SELECT (p_body->field->>reason)::integer - (b.body->field->>reason)::integer FROM hours_baseline b;
$$;

INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT pg_temp.hours_id(n),'authenticated','authenticated','cutoff-'||n||'@local.test',now(),'{}',
  jsonb_build_object('username','cutoff_'||n,'full_name','Cutoff fixture '||n),now(),now()
FROM generate_series(1,6) n;

-- Sessions 11 and 12 are wholly pre-approval. 12 has invalid duration and an old
-- paper draft. 13 straddles the cutoff, 14 has a missing checkout, 15 is eligible.
INSERT INTO public.projects(id,creator_id,title,location,description,event_type,verification_method,schedule,status,project_timezone)
SELECT pg_temp.hours_id(n),pg_temp.hours_id(1),'Cutoff fixture '||n,'Local','Fictional hours session',
  'oneTime','manual',jsonb_build_object('oneTime',jsonb_build_object(
    'date', CASE WHEN n=15 THEN '2020-01-03' ELSE '2019-12-31' END,
    'startTime','09:00','endTime','12:00','volunteers',10)), 'upcoming','UTC'
FROM generate_series(11,15) n;
UPDATE public.projects SET event_type='multiDay',
  schedule='{"multiDay":[{"date":"2019-12-31","slots":[{"startTime":"09:00","endTime":"12:00","volunteers":10},{"startTime":"13:00","endTime":"15:00","volunteers":10}]}]}'
WHERE id=pg_temp.hours_id(12);

INSERT INTO public.project_signups(id,project_id,user_id,schedule_id,status,created_at,check_in_time,check_out_time)
SELECT pg_temp.hours_id(id),pg_temp.hours_id(project),pg_temp.hours_id(volunteer),
  CASE WHEN project=12 THEN '0-0' ELSE 'oneTime' END,'attended',
  '2019-01-01T00:00Z',checkin::timestamptz,checkout::timestamptz
FROM (VALUES
  (21,11,2,'2019-12-31T09:00Z','2019-12-31T11:00Z'),
  (22,12,2,'2019-12-28T09:00Z','2019-12-31T11:00Z'),
  (23,13,2,'2019-12-31T09:00Z','2019-12-31T11:00Z'),
  (24,13,3,'2020-01-01T23:00Z','2020-01-02T00:00Z'),
  (25,14,2,'2019-12-31T09:00Z',NULL),
  (26,15,2,'2020-01-03T09:00Z','2020-01-03T11:00Z')
) s(id,project,volunteer,checkin,checkout);

-- Registration without attendance is outside discovery, including a legacy
-- slot alias that no longer resolves. Independent evidence for it would block.
INSERT INTO public.project_signups(id,project_id,user_id,schedule_id,status,created_at)
VALUES (pg_temp.hours_id(27),pg_temp.hours_id(11),pg_temp.hours_id(4),'oneTime','approved','2019-12-30T09:00Z'),
       (pg_temp.hours_id(28),pg_temp.hours_id(12),pg_temp.hours_id(4),'unmapped','approved','2019-12-30T09:00Z'),
       (pg_temp.hours_id(29),pg_temp.hours_id(12),pg_temp.hours_id(5),'day-0-slot-0','approved','2019-12-30T09:00Z'),
       (pg_temp.hours_id(30),pg_temp.hours_id(12),pg_temp.hours_id(6),'2019-12-31-0','approved','2019-12-30T09:00Z');

INSERT INTO public.project_paper_scan_batches(id,project_id,schedule_id,status,created_at,updated_at,extracted_at)
VALUES(pg_temp.hours_id(31),pg_temp.hours_id(12),'2019-12-31-0-0','review',
  '2019-12-31T11:00Z','2019-12-31T13:00Z','2019-12-31T12:00Z');

CREATE FUNCTION pg_temp.add_scan_row(n integer, spans jsonb, checkout timestamptz DEFAULT '2019-12-31T11:00Z')
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.project_paper_scan_rows(batch_id,project_id,sheet_row_number,raw_extraction,
    check_in_time,check_out_time,attendance_intervals,created_at,updated_at)
  VALUES(pg_temp.hours_id(31),pg_temp.hours_id(12),n,'{}','2019-12-31T09:00Z',checkout,spans,
    '2019-12-31T12:00Z','2019-12-31T13:00Z');
$$;
SELECT pg_temp.add_scan_row(1,'[{"checkIn":"2019-12-31T09:00:00Z","checkOut":"2019-12-31T10:00:00-01:00"}]');

CREATE FUNCTION pg_temp.link_paper(batch integer, n integer, proposed integer, committed integer,
  checkout timestamptz DEFAULT '2019-12-31T11:00Z') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.project_paper_scan_rows(batch_id,project_id,sheet_row_number,raw_extraction,
    match_signup_id,committed_signup_id,match_kind,outcome,check_in_time,check_out_time,created_at,updated_at)
  VALUES(pg_temp.hours_id(batch),pg_temp.hours_id(12),n,'{}',pg_temp.hours_id(proposed),pg_temp.hours_id(committed),
    CASE WHEN proposed IS NULL THEN 'none' ELSE 'existing_signup' END,
    CASE WHEN committed IS NULL THEN 'pending' ELSE 'signup_updated' END,
    '2019-12-31T09:00Z',checkout,'2019-12-31T12:00Z','2019-12-31T12:00Z');
$$;
-- Both paper linkage forms point to old registrations with no recorded visit.
-- Their batch uses another alias for the same canonical slot.
SELECT pg_temp.link_paper(31,3,29,NULL);
SELECT pg_temp.link_paper(31,4,NULL,30);

CREATE TEMP TABLE first_pass AS SELECT pg_temp.claim_hours() AS body;
SELECT extensions.is((SELECT pg_temp.delta(body,'heldSessions','historical') FROM first_pass),2,
  'both wholly historical and straddling sessions retain their historical hold');
SELECT extensions.is((SELECT pg_temp.delta(body,'heldSessions','invalidAttendance') FROM first_pass),2,
  'invalid duration and unknown checkout remain visible as invalid-attendance holds');
SELECT extensions.is((SELECT pg_temp.delta(body,'excludedBeforeApproval','historical') FROM first_pass),1,
  'the old session with an approved no-show qualifies, the session straddling the cutoff stays actionable');
SELECT extensions.is((SELECT pg_temp.delta(body,'excludedBeforeApproval','invalidAttendance') FROM first_pass),1,
  'old same-slot paper links and empty old registrations allow the proven exclusion, missing attendance stays actionable');
SELECT extensions.ok((SELECT body->'sessions' @> jsonb_build_array(jsonb_build_object('projectId',pg_temp.hours_id(15))) FROM first_pass),
  'eligible attendance is selected alongside excluded and ambiguous holds');

CREATE FUNCTION pg_temp.invalid_exclusions() RETURNS integer LANGUAGE sql AS $$
  SELECT pg_temp.delta(pg_temp.claim_hours(),'excludedBeforeApproval','invalidAttendance');
$$;

SAVEPOINT edge;
SELECT pg_temp.link_paper(31,5,29,NULL,NULL);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a same-slot paper link with an undated visit keeps the hold actionable');
ROLLBACK TO edge;

INSERT INTO public.project_paper_scan_batches(id,project_id,schedule_id,status,created_at,updated_at)
VALUES(pg_temp.hours_id(32),pg_temp.hours_id(12),'0-1','review','2019-12-31T12:00Z','2019-12-31T13:00Z');
SELECT pg_temp.link_paper(32,1,NULL,29);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a registration linked to a committed row from another slot blocks exclusion');
ROLLBACK TO edge;

INSERT INTO public.project_paper_scan_batches(id,project_id,schedule_id,status,created_at,updated_at)
VALUES(pg_temp.hours_id(32),pg_temp.hours_id(11),'oneTime','review','2019-12-31T12:00Z','2019-12-31T13:00Z');
SELECT pg_temp.link_paper(32,1,29,NULL);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a proposed paper match from a foreign batch blocks exclusion');
ROLLBACK TO edge;

INSERT INTO public.project_signups(id,project_id,user_id,schedule_id,status,created_at)
VALUES(pg_temp.hours_id(41),pg_temp.hours_id(12),pg_temp.hours_id(3),'0-1','approved','2019-12-30T09:00Z');
SELECT pg_temp.link_paper(31,5,41,NULL);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a row in this slot that proposes an unrelated-slot signup blocks exclusion');
ROLLBACK TO edge;

UPDATE public.project_signups SET check_in_time='2019-12-31T09:00Z' WHERE id=pg_temp.hours_id(28);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an unmapped signup with partial attendance blocks exclusion');
ROLLBACK TO edge;

UPDATE public.project_signups SET status='pending' WHERE id=pg_temp.hours_id(28);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an unmapped pending registration cannot prove an irrelevant no-show');
ROLLBACK TO edge;

UPDATE public.project_signups SET created_at='2020-01-02T00:00Z' WHERE id=pg_temp.hours_id(28);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an unmapped registration at the cutoff stays ambiguous');
ROLLBACK TO edge;

INSERT INTO public.project_attendance_intervals(signup_id,project_id,check_in_time,check_out_time)
VALUES(pg_temp.hours_id(28),pg_temp.hours_id(12),'2019-12-31T09:00Z','2019-12-31T11:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a saved interval prevents dismissing an unmapped registration');
ROLLBACK TO edge;

INSERT INTO private.project_attendance_changes(signup_id,project_id,request_id,request_payload,reason,
  old_intervals,new_intervals,new_credited_minutes,old_revision,new_revision,result,created_at)
VALUES(pg_temp.hours_id(28),pg_temp.hours_id(12),pg_temp.hours_id(54),'{}','Fixture','[]','[]',0,0,1,'{}','2019-12-31T11:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a correction prevents dismissing an unmapped registration');
ROLLBACK TO edge;

INSERT INTO public.project_paper_scan_rows(batch_id,project_id,sheet_row_number,raw_extraction,
  match_signup_id,check_in_time,check_out_time,created_at,updated_at)
VALUES(pg_temp.hours_id(31),pg_temp.hours_id(12),2,'{}',pg_temp.hours_id(28),
  '2019-12-31T09:00Z','2019-12-31T11:00Z','2019-12-31T12:00Z','2019-12-31T12:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a paper match prevents dismissing an unmapped registration');
ROLLBACK TO edge;

INSERT INTO public.project_attendance_intervals(signup_id,project_id,check_in_time,check_out_time)
VALUES(pg_temp.hours_id(22),pg_temp.hours_id(12),'2020-01-01T23:00Z','2020-01-02T00:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a saved interval touching the cutoff blocks exclusion');
ROLLBACK TO edge;

INSERT INTO private.project_attendance_changes(signup_id,project_id,request_id,request_payload,reason,
  old_intervals,new_intervals,new_credited_minutes,old_revision,new_revision,result,created_at)
VALUES(pg_temp.hours_id(22),pg_temp.hours_id(12),pg_temp.hours_id(51),'{}','Fixture','[]','[]',0,0,1,'{}','2020-01-02T00:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a later correction blocks exclusion despite old envelope times');
UPDATE private.project_attendance_changes SET signup_id=NULL WHERE request_id=pg_temp.hours_id(51);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an unassignable recent correction retained after deletion blocks exclusion');
ROLLBACK TO edge;

UPDATE public.project_signups SET created_at='2020-01-02T00:00Z' WHERE id=pg_temp.hours_id(22);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a backdated interval entered at the cutoff stays actionable');
ROLLBACK TO edge;

INSERT INTO public.project_signups(project_id,user_id,schedule_id,status,created_at)
VALUES(pg_temp.hours_id(12),pg_temp.hours_id(3),'0-0','pending','2019-12-31T01:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a pending signup with unknown attendance blocks exclusion');
ROLLBACK TO edge;

UPDATE public.projects SET schedule=jsonb_set(schedule,'{multiDay,0,date}','"2020-01-02"') WHERE id=pg_temp.hours_id(12);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an in-scope slot cannot be excluded using older checkouts');
ROLLBACK TO edge;

INSERT INTO public.project_paper_scan_images(batch_id,project_id,object_path,sequence,byte_size,content_type,created_at)
VALUES(pg_temp.hours_id(31),pg_temp.hours_id(12),'fictional/cutoff.png',1,100,'image/png','2020-01-03T09:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a later paper image blocks exclusion');
ROLLBACK TO edge;

INSERT INTO private.paper_attendance_review_operations(request_id,project_id,batch_id,operation,payload,created_at)
VALUES(pg_temp.hours_id(52),pg_temp.hours_id(12),pg_temp.hours_id(31),'combine','{}','2020-01-02T00:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a review operation at the cutoff blocks exclusion');
ROLLBACK TO edge;

INSERT INTO private.paper_attendance_commit_receipts(request_id,batch_id,actor_id,row_ids,allow_over_capacity,results,created_at)
VALUES(pg_temp.hours_id(53),pg_temp.hours_id(31),pg_temp.hours_id(1),'{}',false,'[]','2020-01-03T00:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a later paper commit blocks exclusion');
ROLLBACK TO edge;

INSERT INTO public.project_paper_scan_batches(project_id,schedule_id,status,created_at,updated_at)
VALUES(pg_temp.hours_id(12),'0-0','extracting','2019-12-31T11:00Z','2019-12-31T13:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an unfinished extraction can still introduce attendance');
ROLLBACK TO edge;
INSERT INTO public.project_paper_scan_batches(project_id,schedule_id,status,created_at,updated_at)
VALUES(pg_temp.hours_id(12),'0-0','review','2019-12-31T11:00Z','2020-01-02T00:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a draft touched exactly at approval stays actionable');
ROLLBACK TO edge;
INSERT INTO public.project_paper_scan_batches(project_id,schedule_id,status,created_at,updated_at)
VALUES(pg_temp.hours_id(12),'unresolved','review','2019-12-31T11:00Z','2019-12-31T13:00Z');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a paper batch with an unresolved slot blocks exclusion');
ROLLBACK TO edge;
UPDATE public.project_signups SET created_at='-infinity' WHERE id=pg_temp.hours_id(22);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a nonfinite signup timestamp cannot establish age');
ROLLBACK TO edge;
SELECT pg_temp.add_scan_row(2,'[]',NULL);
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a missing draft checkout blocks exclusion');
ROLLBACK TO edge;
SELECT pg_temp.add_scan_row(2,'[{"checkIn":"2019-12-31T09:00:00Z","checkOut":"2020-01-01T16:00:00-08:00"}]');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a nested draft interval equal to cutoff in another offset blocks exclusion');
ROLLBACK TO edge;
SELECT pg_temp.add_scan_row(2,'[{"checkIn":"2019-13-31T09:00:00Z","checkOut":"2019-12-31T11:00:00Z"}]');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'an impossible draft date stays unresolved without failing discovery');
ROLLBACK TO edge;
SELECT pg_temp.add_scan_row(2,'[{"checkIn":"2019-12-31T09:00:00","checkOut":"2019-12-31T11:00:00Z"}]');
SELECT extensions.is(pg_temp.invalid_exclusions(),0,'a draft timestamp without timezone cannot prove exclusion');
ROLLBACK TO edge;

SELECT extensions.is(pg_temp.invalid_exclusions(),1,'repeating discovery retains the same historical evidence');
SELECT extensions.is((SELECT count(*) FROM app_private.hours_publication_discovery_attempts
  WHERE project_id IN (pg_temp.hours_id(11),pg_temp.hours_id(12),pg_temp.hours_id(13),pg_temp.hours_id(14))),0::bigint,
  'no historical or ambiguous fixture is ever marked for publication');
SELECT * FROM extensions.finish();
ROLLBACK;

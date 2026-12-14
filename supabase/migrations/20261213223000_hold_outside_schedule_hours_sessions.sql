-- Hold sessions whose attendance runs outside the scheduled slot without a
-- recorded reason. Automatic publication cannot supply that reason, so the
-- publication transaction refused them (outside_schedule_requires_reason) on
-- every run. They now wait for organizer review like the other holds and are
-- never selected. Everything else is unchanged from migration 742.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_due_hours_publications(p_approved_from timestamptz,p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_limit integer := GREATEST(LEAST(COALESCE(p_limit,10),10),1);
  v_held jsonb;
  v_excluded jsonb;
  v_before tstzrange;
  v_ready integer;
  v_claimed integer;
  v_sessions jsonb;
BEGIN
  IF p_approved_from IS NULL OR NOT isfinite(p_approved_from) OR p_approved_from > v_now THEN
    RAISE EXCEPTION 'an explicit past approval boundary is required' USING ERRCODE='22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('lets-assist-hours-publication-claim',0)) THEN
    RETURN jsonb_build_object('contended',true,'counted',false,'sessions','[]'::jsonb,
      'pendingSessions','null'::jsonb,'heldSessions','null'::jsonb);
  END IF;

  -- Both endpoints are exclusive: infinity, the cutoff itself, and NULL
  -- can never prove a piece of evidence predates approval.
  v_before := tstzrange('-infinity'::timestamptz, p_approved_from, '()');

  DELETE FROM app_private.hours_publication_discovery_attempts attempt USING public.projects project
    WHERE project.id=attempt.project_id AND COALESCE(project.published->>attempt.publish_key,'')='true';

  WITH evidence AS (
    SELECT signup.project_id,signup.schedule_id,signup.check_out_time,project.creator_id,project.published,
      private.hours_attendance_row_state(signup.status::text,signup.check_in_time,signup.check_out_time) AS row_state,
      private.project_hours_publish_key(project.event_type::text,project.schedule,signup.schedule_id) AS publish_key
    FROM public.project_signups signup
    JOIN public.projects project ON project.id=signup.project_id
    WHERE project.verification_method::text IN ('manual','qr-code')
      AND project.status::text IS DISTINCT FROM 'cancelled'
      AND NOT (project.event_type::text='oneTime' AND COALESCE(project.published->>'oneTime','')='true')
      AND (signup.status::text='attended' OR (signup.status::text IN ('approved','pending')
        AND (signup.check_in_time IS NOT NULL OR signup.check_out_time IS NOT NULL)))
  ), candidates AS MATERIALIZED (
    SELECT evidence.project_id,evidence.creator_id,evidence.publish_key,
      count(*) AS required_count,
      count(*) FILTER (WHERE evidence.row_state='invalid') AS invalid_count,
      min(evidence.check_out_time) FILTER (WHERE evidence.row_state='valid') AS first_checkout,
      max(evidence.check_out_time) FILTER (WHERE evidence.row_state='valid') AS last_checkout
    FROM evidence
    WHERE evidence.row_state<>'ignored'
      AND (evidence.publish_key IS NULL OR COALESCE(evidence.published->>evidence.publish_key,'')<>'true')
    GROUP BY evidence.project_id,evidence.creator_id,evidence.publish_key,
      CASE WHEN evidence.publish_key IS NULL THEN evidence.schedule_id END
  ), classified AS MATERIALIZED (
    -- Held sessions are classified before the ready limit, so a blocked
    -- backlog cannot occupy a claim slot.
    SELECT candidate.project_id,candidate.publish_key,candidate.last_checkout,slot.starts_at,slot.ends_at,CASE
        WHEN candidate.publish_key IS NULL OR slot.ends_at IS NULL THEN 'invalidSchedule'
        WHEN slot.ends_at > v_now OR candidate.last_checkout > v_now - interval '48 hours' THEN 'notDue'
        WHEN candidate.creator_id IS NULL
          OR NOT app_private.account_deletion_actor_is_active(candidate.creator_id) THEN 'missingCreator'
        WHEN candidate.required_count > 1000 THEN 'oversized'
        WHEN candidate.invalid_count > 0 OR EXISTS (
          SELECT 1 FROM public.project_paper_scan_batches batch
          JOIN public.projects batch_project ON batch_project.id=batch.project_id
          WHERE batch.project_id=candidate.project_id AND batch.status IN ('extracting','review','committing')
            AND private.project_hours_publish_key(batch_project.event_type::text,batch_project.schedule,batch.schedule_id)
              =candidate.publish_key) THEN 'invalidAttendance'
        WHEN candidate.first_checkout < p_approved_from THEN 'historical'
        -- Mirror the publication transaction: it reviews saved intervals when
        -- present, otherwise the claimed check-in and checkout, and reuses only
        -- a reviewed paper or correction reason for exactly those intervals.
        -- The automatic worker sends no reason of its own.
        WHEN EXISTS (
          SELECT 1
          FROM public.project_signups signup
          JOIN public.projects project ON project.id=signup.project_id
          CROSS JOIN LATERAL (SELECT private.signup_attendance_intervals(signup.id) AS saved) attendance
          WHERE signup.project_id=candidate.project_id
            AND private.hours_attendance_row_state(signup.status::text,signup.check_in_time,signup.check_out_time)='valid'
            AND private.project_hours_publish_key(project.event_type::text,project.schedule,signup.schedule_id)=candidate.publish_key
            AND (CASE WHEN attendance.saved<>'[]'::jsonb THEN (attendance.saved->0->>'checkIn')::timestamptz
                   ELSE signup.check_in_time END < slot.starts_at
              OR CASE WHEN attendance.saved<>'[]'::jsonb THEN (attendance.saved->-1->>'checkOut')::timestamptz
                   ELSE signup.check_out_time END > slot.ends_at)
            AND NOT (attendance.saved<>'[]'::jsonb AND (
              EXISTS (
                SELECT 1 FROM public.project_paper_scan_rows rows
                WHERE rows.committed_signup_id=signup.id AND rows.outcome<>'skipped' AND rows.review_acknowledged
                  AND NULLIF(btrim(rows.time_exception_reason),'') IS NOT NULL
                  AND CASE WHEN jsonb_array_length(rows.attendance_intervals)>0 THEN rows.attendance_intervals=attendance.saved
                    ELSE rows.check_in_time IS NOT NULL AND rows.check_out_time>rows.check_in_time
                      AND jsonb_build_array(jsonb_build_object('checkIn',rows.check_in_time,'checkOut',rows.check_out_time))=attendance.saved END)
              OR (SELECT NULLIF(btrim(changes.reason),'') IS NOT NULL
                FROM private.project_attendance_changes changes
                WHERE changes.signup_id=signup.id AND changes.new_revision=signup.attendance_revision
                  AND changes.new_intervals=attendance.saved
                ORDER BY changes.created_at DESC,changes.id DESC LIMIT 1) IS TRUE))
        ) THEN 'outsideSchedule'
        ELSE 'ready'
      END AS disposition
    FROM candidates candidate
    LEFT JOIN LATERAL private.resolve_project_schedule_slot(candidate.project_id,candidate.publish_key) slot ON true
  ), excluded AS MATERIALIZED (
    -- An exclusion qualifies a previously held *whole* session for reporting
    -- only. It cannot enter ready, selected, or marked. Recheck every source in
    -- this claim's snapshot: old schedule dates alone cannot date later work.
    SELECT c.disposition
    FROM classified c
    JOIN public.projects p ON p.id=c.project_id
    WHERE c.disposition IN ('historical','invalidAttendance')
      AND v_before @> c.starts_at AND v_before @> c.ends_at AND c.starts_at < c.ends_at
      AND NOT EXISTS (
        SELECT 1 FROM public.project_signups s
        CROSS JOIN LATERAL private.project_hours_publish_key(p.event_type::text,p.schedule,s.schedule_id) AS k(key)
        WHERE s.project_id=c.project_id AND (k.key=c.publish_key OR k.key IS NULL)
          -- A pre-approval registration with no attendance is outside the
          -- claim even if its legacy slot is unmappable. A partial envelope,
          -- pending decision, revision, or linked evidence keeps it in scope.
          AND (s.status IN ('approved','rejected','cancelled')
            AND v_before @> s.created_at AND s.check_in_time IS NULL AND s.check_out_time IS NULL
            AND s.attendance_revision=0
            AND NOT EXISTS (SELECT 1 FROM private.project_attendance_changes a WHERE a.signup_id=s.id)
            AND NOT EXISTS (SELECT 1 FROM public.project_attendance_intervals i WHERE i.signup_id=s.id)
            AND NOT EXISTS (SELECT 1 FROM public.certificates cert WHERE cert.signup_id=s.id)
            -- Both signup links have a composite FK through r.project_id.
            -- Dated paper evidence for this exact slot is checked below.
            AND NOT EXISTS (
              SELECT 1 FROM public.project_paper_scan_rows r
              LEFT JOIN public.project_paper_scan_batches linked_batch ON linked_batch.id=r.batch_id
              WHERE r.project_id=s.project_id AND (r.match_signup_id=s.id OR r.committed_signup_id=s.id)
                AND (k.key IS NULL OR linked_batch.project_id IS DISTINCT FROM c.project_id
                  OR private.project_hours_publish_key(p.event_type::text,p.schedule,linked_batch.schedule_id)
                    IS DISTINCT FROM c.publish_key))
          ) IS NOT TRUE
          AND (k.key IS NULL OR s.status IS NULL OR s.status='pending'
            OR (v_before @> s.created_at AND v_before @> s.check_in_time AND v_before @> s.check_out_time) IS NOT TRUE
            OR EXISTS (SELECT 1 FROM private.project_attendance_changes a
              WHERE a.signup_id=s.id AND (v_before @> a.created_at) IS NOT TRUE)
            OR EXISTS (SELECT 1 FROM public.project_attendance_intervals i
              WHERE i.signup_id=s.id AND (v_before @> i.check_in_time AND v_before @> i.check_out_time) IS NOT TRUE))
      )
      -- Account deletion can retain an edit after removing its signup link.
      -- A recent edit that cannot be assigned to a slot keeps the hold open.
      AND NOT EXISTS (SELECT 1 FROM private.project_attendance_changes a
        WHERE a.project_id=c.project_id AND a.signup_id IS NULL AND (v_before @> a.created_at) IS NOT TRUE)
      AND NOT EXISTS (
        SELECT 1 FROM public.project_paper_scan_batches b
        CROSS JOIN LATERAL private.project_hours_publish_key(p.event_type::text,p.schedule,b.schedule_id) AS k(key)
        WHERE b.project_id=c.project_id AND (k.key=c.publish_key OR k.key IS NULL)
          AND (k.key IS NULL OR b.status IN ('extracting','committing')
            OR (v_before @> b.created_at AND v_before @> b.updated_at) IS NOT TRUE
            OR (b.extracted_at IS NOT NULL AND NOT v_before @> b.extracted_at)
            OR (b.committed_at IS NOT NULL AND NOT v_before @> b.committed_at)
            OR EXISTS (SELECT 1 FROM public.project_paper_scan_images image
              WHERE image.batch_id=b.id AND (v_before @> image.created_at) IS NOT TRUE)
            OR EXISTS (SELECT 1 FROM public.project_paper_scan_rows r WHERE r.batch_id=b.id
              AND (r.project_id IS DISTINCT FROM c.project_id
                OR EXISTS (
                  SELECT 1 FROM (VALUES(r.match_signup_id),(r.committed_signup_id)) AS ref(signup_id)
                  LEFT JOIN public.project_signups linked_signup
                    ON linked_signup.id=ref.signup_id AND linked_signup.project_id=c.project_id
                  WHERE ref.signup_id IS NOT NULL AND
                    private.project_hours_publish_key(p.event_type::text,p.schedule,linked_signup.schedule_id)
                      IS DISTINCT FROM c.publish_key)
                OR (v_before @> r.created_at AND v_before @> r.updated_at
                AND v_before @> r.check_in_time AND v_before @> r.check_out_time) IS NOT TRUE
                OR EXISTS (
                  SELECT 1 FROM jsonb_array_elements(r.attendance_intervals) AS item(span)
                  CROSS JOIN LATERAL (VALUES (item.span->>'checkIn'),(item.span->>'checkOut')) AS t(stamp)
                  -- A draft JSON timestamp may be missing, malformed, or
                  -- ambiguous in the database timezone. Only cast after validation.
                  WHERE CASE WHEN t.stamp ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
                    AND pg_input_is_valid(t.stamp,'timestamp with time zone')
                    THEN NOT (v_before @> t.stamp::timestamptz)
                    ELSE true END)))
            OR EXISTS (SELECT 1 FROM private.paper_attendance_review_operations o
              WHERE o.batch_id=b.id AND (v_before @> o.created_at) IS NOT TRUE)
            OR EXISTS (SELECT 1 FROM private.paper_attendance_commit_receipts receipt
              WHERE receipt.batch_id=b.id AND (v_before @> receipt.created_at) IS NOT TRUE))
      )
  ), ready AS MATERIALIZED (
    SELECT classified.project_id,classified.publish_key,classified.last_checkout,attempt.last_attempt_at
    FROM classified
    LEFT JOIN app_private.hours_publication_discovery_attempts attempt
      ON attempt.project_id=classified.project_id AND attempt.publish_key=classified.publish_key
    WHERE classified.disposition='ready'
  ), selected AS MATERIALIZED (
    SELECT ready.project_id,ready.publish_key,row_number() OVER (
        ORDER BY COALESCE(ready.last_attempt_at,'-infinity'::timestamptz),ready.last_checkout,ready.project_id,ready.publish_key
      ) AS claim_order
    FROM ready
    WHERE ready.last_attempt_at IS NULL OR ready.last_attempt_at <= v_now - interval '15 minutes'
    ORDER BY claim_order
    LIMIT v_limit
  ), marked AS (
    -- Recorded before publication, so a session that keeps failing rotates
    -- behind the others and becomes claimable again after the cooldown.
    INSERT INTO app_private.hours_publication_discovery_attempts AS attempt(project_id,publish_key,last_attempt_at)
      SELECT selected.project_id,selected.publish_key,v_now FROM selected
      ON CONFLICT (project_id,publish_key) DO UPDATE
        SET last_attempt_at=EXCLUDED.last_attempt_at,attempt_count=attempt.attempt_count+1
      RETURNING attempt.project_id,attempt.publish_key
  )
  SELECT jsonb_build_object(
      'historical',(SELECT count(*) FROM classified WHERE classified.disposition='historical'),
      'oversized',(SELECT count(*) FROM classified WHERE classified.disposition='oversized'),
      'invalidAttendance',(SELECT count(*) FROM classified WHERE classified.disposition='invalidAttendance'),
      'missingCreator',(SELECT count(*) FROM classified WHERE classified.disposition='missingCreator'),
      'invalidSchedule',(SELECT count(*) FROM classified WHERE classified.disposition='invalidSchedule'),
      'outsideSchedule',(SELECT count(*) FROM classified WHERE classified.disposition='outsideSchedule')),
    (SELECT jsonb_build_object(
      'historical',count(*) FILTER (WHERE disposition='historical'),
      'invalidAttendance',count(*) FILTER (WHERE disposition='invalidAttendance')) FROM excluded),
    (SELECT count(*) FROM ready),
    (SELECT count(*) FROM marked),
    -- The entries are read by the statement that classified the session. No
    -- attendee who arrives or moves across the boundary afterwards can enter
    -- a snapshot that was approved without them.
    (SELECT jsonb_agg(jsonb_build_object('projectId',project.id,'publishKey',selected.publish_key,
        'scheduleId',selected.publish_key,'creatorId',project.creator_id,'projectTitle',project.title,
        'entries',(SELECT COALESCE(jsonb_agg(jsonb_build_object('signupId',signup.id,'checkIn',signup.check_in_time,
            'checkOut',signup.check_out_time,'attendanceRevision',signup.attendance_revision) ORDER BY signup.id),'[]'::jsonb)
          FROM public.project_signups signup
          WHERE signup.project_id=project.id
            AND private.hours_attendance_row_state(signup.status::text,signup.check_in_time,signup.check_out_time)='valid'
            AND private.project_hours_publish_key(project.event_type::text,project.schedule,signup.schedule_id)=selected.publish_key)
        ) ORDER BY selected.claim_order)
      FROM selected
      JOIN marked ON marked.project_id=selected.project_id AND marked.publish_key=selected.publish_key
      JOIN public.projects project ON project.id=selected.project_id)
  INTO v_held,v_excluded,v_ready,v_claimed,v_sessions;

  RETURN jsonb_build_object('contended',false,'counted',true,'sessions',COALESCE(v_sessions,'[]'::jsonb),
    'pendingSessions',v_ready-v_claimed,'heldSessions',v_held,'excludedBeforeApproval',v_excluded);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_due_hours_publications(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_hours_publications(timestamptz,integer) TO service_role;

COMMIT;

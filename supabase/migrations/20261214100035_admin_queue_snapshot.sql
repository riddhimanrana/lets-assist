BEGIN;

-- Every entry point is service-only. Recheck the active actor here as well
-- as the fresh user and MFA checks at the server boundary.
CREATE FUNCTION app_private.require_queue_admin(p_actor_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_actor_id
      AND (u.raw_app_meta_data->'is_super_admin' = 'true'::jsonb
           OR lower(btrim(u.raw_app_meta_data->>'role')) = 'super_admin')
      AND app_private.account_deletion_actor_is_active(u.id)
  ) THEN
    RAISE EXCEPTION 'Super admin access required.' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION app_private.require_queue_admin(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.require_queue_admin(uuid) TO service_role;

-- Match normalizeReportStatus, including legacy aliases and unknown values.
CREATE FUNCTION app_private.admin_report_status(p_status text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE
    WHEN s IN ('under_review','under-review','in_review','in-review','reviewing','investigating') THEN 'under_review'
    WHEN s IN ('resolved','closed','completed','done') THEN 'resolved'
    WHEN s IN ('dismissed','rejected','false_positive','false-positive') THEN 'dismissed'
    WHEN s IN ('escalated','legal_review','legal-review') THEN 'escalated'
    ELSE 'pending'
  END FROM (SELECT lower(btrim(p_status, E' \t\n\r\f\013')) AS s) normalized
$$;
REVOKE ALL ON FUNCTION app_private.admin_report_status(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.admin_report_status(text) TO service_role;

-- Counts and previews share a snapshot. Keep descriptions, contact details,
-- notes and model output out of the overview and off the application server.
CREATE FUNCTION public.get_admin_queue_snapshot(p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM app_private.require_queue_admin(p_actor_id);
  WITH reports AS MATERIALIZED (
    SELECT id, app_private.admin_report_status(status) AS state,
      lower(priority) AS priority, created_at, updated_at,
      ai_metadata IS NOT NULL AS has_ai,
      resolution_notes ILIKE '%approved ai recommendation%' AS ai_approved
    FROM public.content_reports
  ), flags AS MATERIALIZED (
    SELECT id, coalesce(nullif(status,''),'pending') AS state, confidence_score,
      created_at, flag_source = 'ai' AS has_ai
    FROM public.content_flags
  ), report_counts AS (
    SELECT count(*) AS total,
      count(*) FILTER (WHERE state = 'pending') AS pending,
      count(*) FILTER (WHERE state = 'under_review') AS reviewing,
      count(*) FILTER (WHERE state = 'escalated') AS escalated,
      count(*) FILTER (WHERE state = 'resolved') AS resolved,
      count(*) FILTER (WHERE state = 'dismissed') AS dismissed,
      count(*) FILTER (WHERE priority IN ('high','critical')) AS high,
      count(*) FILTER (WHERE priority IN ('high','critical') AND state IN ('pending','under_review','escalated')) AS urgent,
      count(*) FILTER (WHERE created_at >= now() - interval '168 hours') AS recent,
      count(*) FILTER (WHERE ai_approved) AS approved,
      count(*) FILTER (WHERE has_ai) AS automated,
      count(*) FILTER (WHERE has_ai AND updated_at >= now() - interval '24 hours') AS daily,
      max(updated_at) FILTER (WHERE has_ai) AS latest
    FROM reports
  ), flag_counts AS (
    SELECT count(*) AS total,
      count(*) FILTER (WHERE state = 'pending') AS pending,
      count(*) FILTER (WHERE state IN ('confirmed','dismissed','blocked')) AS resolved,
      count(*) FILTER (WHERE state = 'blocked') AS blocked,
      count(*) FILTER (WHERE confidence_score >= 0.8) AS high,
      count(*) FILTER (WHERE created_at >= now() - interval '168 hours') AS recent,
      count(*) FILTER (WHERE has_ai) AS automated,
      count(*) FILTER (WHERE has_ai AND created_at >= now() - interval '24 hours') AS daily,
      max(created_at) FILTER (WHERE has_ai) AS latest
    FROM flags
  ), report_preview AS (
    SELECT id, state, priority, created_at,
      CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'low' THEN 3 ELSE 2 END AS rank
    FROM reports WHERE state IN ('pending','under_review','escalated')
    ORDER BY rank, created_at NULLS LAST, id LIMIT 4
  ), flag_preview AS (
    SELECT id, confidence_score, created_at FROM flags WHERE state = 'pending'
    ORDER BY confidence_score DESC NULLS LAST, created_at NULLS LAST, id LIMIT 3
  )
  SELECT jsonb_build_object(
    'feedbackCount', (SELECT count(*) FROM public.feedback),
    'trustedPendingCount', (SELECT count(*) FROM public.trusted_member WHERE status IS NULL),
    'reports', jsonb_build_object('total',r.total, 'pending',r.pending, 'underReview',r.reviewing,
      'escalated',r.escalated, 'resolved',r.resolved, 'highPriority',r.high,
      'openHighPriority',r.urgent, 'recentWeek',r.recent),
    'moderation', jsonb_build_object('total',r.total + f.total, 'pending',r.pending + f.pending,
      'pendingReports',r.pending, 'pendingFlags',f.pending,
      'resolved',r.resolved + r.dismissed + f.resolved, 'blocked',f.blocked,
      'critical',r.high + f.high, 'recentWeek',r.recent + f.recent, 'aiApproved',r.approved,
      'automationTotal',r.automated + f.automated, 'automationLast24h',r.daily + f.daily,
      'lastAutomationAt',greatest(r.latest, f.latest)),
    'reportPreview', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',p.id, 'reason',left(c.reason,100), 'status',p.state, 'priority',p.priority, 'created_at',p.created_at)
      ORDER BY p.rank, p.created_at NULLS LAST, p.id)
      FROM report_preview p JOIN public.content_reports c USING (id)), '[]'::jsonb),
    'flaggedContent', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',p.id, 'flag_type',left(c.flag_type,100), 'confidence_score',p.confidence_score, 'created_at',p.created_at)
      ORDER BY p.confidence_score DESC NULLS LAST, p.created_at NULLS LAST, p.id)
      FROM flag_preview p JOIN public.content_flags c USING (id)), '[]'::jsonb)
  ) INTO result FROM report_counts r CROSS JOIN flag_counts f;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_admin_queue_snapshot(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_queue_snapshot(uuid) TO service_role;

-- Filter before the API row cap. Resolve display context only for this page,
-- including reports retained after their reporter deleted their account.
CREATE FUNCTION public.get_admin_moderation_page(p_actor_id uuid, p_queue text, p_status text, p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM app_private.require_queue_admin(p_actor_id);
  IF p_page IS NULL OR p_page < 0 OR p_queue IS NULL OR p_queue NOT IN ('reports','flags')
     OR (p_queue = 'reports' AND p_status NOT IN ('pending','under_review','escalated','resolved','dismissed'))
     OR (p_queue = 'flags' AND p_status NOT IN ('pending','blocked','confirmed','dismissed')) THEN
    RAISE EXCEPTION 'Invalid moderation page.' USING ERRCODE = '22023';
  END IF;

  WITH candidates AS MATERIALIZED (
    SELECT id, created_at, CASE lower(priority) WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'low' THEN 3 ELSE 2 END AS rank,
      NULL::numeric AS score FROM public.content_reports
    WHERE p_queue = 'reports' AND (p_status IS NULL OR app_private.admin_report_status(status) = p_status)
    UNION ALL
    SELECT id, created_at, 0, confidence_score FROM public.content_flags
    WHERE p_queue = 'flags' AND (p_status IS NULL OR coalesce(nullif(status,''),'pending') = p_status)
    ORDER BY rank, score DESC NULLS LAST, created_at NULLS LAST, id
    LIMIT 51 OFFSET (p_page::bigint * 50)
  ), page AS (
    SELECT * FROM candidates ORDER BY rank, score DESC NULLS LAST, created_at NULLS LAST, id LIMIT 50
  ), records AS (
    SELECT c.*, coalesce(r.content_type,f.content_type) AS kind, coalesce(r.content_id,f.content_id) AS subject,
      CASE WHEN p_queue = 'reports' THEN jsonb_build_object(
        'reason',r.reason, 'description',r.description, 'priority',r.priority,
        'status',app_private.admin_report_status(r.status), 'ai_metadata',r.ai_metadata,
        'resolution_notes',r.resolution_notes, 'reporter_reference',r.reporter_reference,
        'reporter',CASE WHEN reporter.id IS NOT NULL THEN jsonb_build_object('id',reporter.id,
          'full_name',reporter.full_name, 'username',reporter.username, 'avatar_url',reporter.avatar_url) END)
      ELSE jsonb_build_object('status',coalesce(nullif(f.status,''),'pending'), 'flag_type',f.flag_type,
        'confidence_score',f.confidence_score, 'flag_details',f.flag_details, 'categories',f.flagged_categories) END AS details
    FROM page c
    LEFT JOIN public.content_reports r ON p_queue = 'reports' AND r.id = c.id
    LEFT JOIN public.content_flags f ON p_queue = 'flags' AND f.id = c.id
    LEFT JOIN public.profiles reporter ON reporter.id = r.reporter_id
  )
  SELECT jsonb_build_object('hasMore', (SELECT count(*) > 50 FROM candidates),
    'items', coalesce(jsonb_agg(a.details || jsonb_build_object(
      'id',a.id, 'created_at',a.created_at, 'content_type',a.kind, 'content_id',a.subject,
      'content_details',CASE
        WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'title',p.title,'creator_id',p.creator_id)
        WHEN o.id IS NOT NULL THEN jsonb_build_object('id',o.id,'name',o.name,'username',o.username)
        WHEN a.kind = 'profile' AND owner.id IS NOT NULL THEN jsonb_build_object('id',owner.id,
          'full_name',owner.full_name,'username',owner.username,'avatar_url',owner.avatar_url) END,
      'creator_details',CASE WHEN owner.id IS NOT NULL THEN jsonb_build_object('id',owner.id,
        'full_name',owner.full_name,'username',owner.username,'avatar_url',owner.avatar_url) END)
      ORDER BY a.rank, a.score DESC NULLS LAST, a.created_at NULLS LAST, a.id), '[]'::jsonb))
  INTO result FROM records a
  LEFT JOIN public.projects p ON a.kind = 'project' AND p.id = a.subject
  LEFT JOIN public.organizations o ON a.kind = 'organization' AND o.id = a.subject
  LEFT JOIN public.profiles owner ON owner.id = coalesce(p.creator_id, o.created_by,
    CASE WHEN a.kind = 'profile' THEN a.subject END);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_admin_moderation_page(uuid,text,text,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_moderation_page(uuid,text,text,integer) TO service_role;

-- Serialize conflicting decisions. The existing trg_tm_sync_profiles trigger
-- performs the profile write. A failed profile check or notification rolls the
-- decision back. An acknowledged or lost-response retry cannot notify twice.
CREATE FUNCTION public.decide_trusted_application(p_actor_id uuid, p_user_id uuid, p_expected boolean, p_status boolean)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous boolean;
BEGIN
  PERFORM app_private.require_queue_admin(p_actor_id);
  IF p_status IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid application decision.' USING ERRCODE = '22023';
  END IF;
  SELECT status INTO previous FROM public.trusted_member WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT app_private.account_deletion_actor_is_active(p_user_id) THEN
    RAISE EXCEPTION 'Application unavailable.' USING ERRCODE = 'P0002';
  END IF;
  IF previous IS DISTINCT FROM p_status THEN
    IF previous IS DISTINCT FROM p_expected THEN
      RAISE EXCEPTION 'Application changed.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.trusted_member SET status = p_status WHERE user_id = p_user_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND trusted_member = p_status) THEN
    RAISE EXCEPTION 'Application profile did not synchronize.' USING ERRCODE = 'P0002';
  END IF;
  IF previous IS NOT DISTINCT FROM p_status THEN RETURN 'unchanged'; END IF;
  INSERT INTO public.notifications(user_id,title,body,type,severity,action_url,displayed,read)
  VALUES (p_user_id,
    CASE WHEN p_status THEN 'Trusted Member Application Approved!'
         WHEN previous THEN 'Trusted Member Access Revoked' ELSE 'Trusted Member Application Update' END,
    CASE WHEN p_status THEN 'Your trusted member application has been approved. You can now create projects and organizations.'
         WHEN previous THEN 'Your trusted member access has been revoked. Please contact support if you have questions.'
         ELSE 'Your trusted member application was not approved. Please contact support if you have questions.' END,
    'general', CASE WHEN p_status THEN 'success' ELSE 'warning' END, '/trusted-member', false, false);
  RETURN 'updated';
END;
$$;
REVOKE ALL ON FUNCTION public.decide_trusted_application(uuid,uuid,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decide_trusted_application(uuid,uuid,boolean,boolean) TO service_role;

COMMIT;

BEGIN;

-- The selected queue row is the source of the target, never a browser-supplied
-- content id. Lock it before changing the target, case and audit flag together.
CREATE FUNCTION public.enforce_admin_content_action(
  p_actor_id uuid, p_queue text, p_item_id uuid, p_action text, p_reason text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  kind text;
  target_id uuid;
  owner_id uuid;
  notification_created boolean := false;
  prior_status text;
  changed boolean;
  applied boolean;
  decided_at timestamptz := clock_timestamp();
  effect text;
  outcome text;
  notes text := nullif(btrim(p_reason),'');
BEGIN
  PERFORM app_private.require_queue_admin(p_actor_id);
  IF p_queue IS NULL OR p_queue NOT IN ('reports','flags') OR p_item_id IS NULL
      OR p_action IS NULL OR p_action NOT IN ('block_content','remove_content')
      OR length(p_reason) > 10000 THEN
    RAISE EXCEPTION 'Invalid moderation decision.' USING ERRCODE = '22023';
  END IF;

  IF p_queue = 'reports' THEN
    SELECT content_type,content_id,app_private.admin_report_status(status)
      INTO kind,target_id,prior_status FROM public.content_reports WHERE id=p_item_id FOR UPDATE;
    outcome := 'resolved';
  ELSE
    SELECT content_type,content_id,coalesce(nullif(status,''),'pending')
      INTO kind,target_id,prior_status FROM public.content_flags WHERE id=p_item_id FOR UPDATE;
    outcome := CASE WHEN p_action = 'block_content' THEN 'blocked' ELSE 'confirmed' END;
  END IF;
  IF target_id IS NULL THEN
    RAISE EXCEPTION 'Moderation item unavailable.' USING ERRCODE = 'P0002';
  END IF;

  -- Never repeat an effect, overwrite a different closed decision, or claim
  -- that a resolution saved by a different workflow enforced this action.
  IF prior_status = outcome AND EXISTS (
    SELECT 1 FROM public.content_flags f WHERE f.content_type=kind AND f.content_id=target_id
      AND f.flag_details->'enforcement' @> jsonb_build_object('queue',p_queue,'id',p_item_id,'action',p_action)
      AND ((p_queue='flags' AND f.id=p_item_id) OR (p_queue='reports' AND f.flag_source='moderator'))
  ) THEN
    RETURN jsonb_build_object('id',p_item_id,'status',outcome,'content_type',kind,'content_id',target_id,
      'changed',false,'contentChanged',false,'notificationCreated',false);
  END IF;
  IF (p_queue = 'reports' AND prior_status NOT IN ('pending','under_review','escalated'))
      OR (p_queue = 'flags' AND prior_status <> 'pending') THEN
    RAISE EXCEPTION 'Moderation item already reviewed.' USING ERRCODE = 'P0001';
  END IF;

  -- A second open report on the same subject may be resolved, but the owner
  -- should only be notified by the transaction that actually changed it.
  IF kind = 'project' THEN
    -- Moderation can restrict discovery and new signups. Only the organizer
    -- cancellation transaction can cancel an event and freeze its audience.
    -- Preserve organization-only visibility and every existing signup.
    SELECT creator_id,NOT pause_signups OR coalesce(visibility,'public')='public'
      INTO owner_id,changed FROM public.projects WHERE id=target_id FOR UPDATE;
    effect := 'Project listing restricted and signups paused';
    IF changed THEN
      UPDATE public.projects SET pause_signups=true,
        visibility=CASE WHEN visibility='organization_only' THEN visibility ELSE 'unlisted' END
        WHERE id=target_id RETURNING pause_signups AND visibility IN ('unlisted','organization_only') INTO applied;
    END IF;
  ELSIF kind = 'profile' THEN
    SELECT id,profile_visibility IS DISTINCT FROM 'private' INTO owner_id,changed FROM public.profiles WHERE id=target_id FOR UPDATE;
    effect := 'Profile set to private';
    IF changed THEN
      UPDATE public.profiles SET profile_visibility='private',updated_at=decided_at
        WHERE id=target_id RETURNING profile_visibility='private' INTO applied;
    END IF;
  ELSIF kind = 'organization' THEN
    SELECT created_by,verified IS TRUE INTO owner_id,changed FROM public.organizations WHERE id=target_id FOR UPDATE;
    effect := 'Organization verification removed';
    IF changed THEN
      UPDATE public.organizations SET verified=false WHERE id=target_id RETURNING NOT verified INTO applied;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported moderation target.' USING ERRCODE = '22023';
  END IF;
  IF changed IS NULL OR (changed AND applied IS DISTINCT FROM true) THEN
    RAISE EXCEPTION 'Moderation target unavailable.' USING ERRCODE = 'P0002';
  END IF;

  IF p_queue = 'reports' THEN
    UPDATE public.content_reports SET status=outcome,reviewed_by=p_actor_id,
      reviewed_at=decided_at,resolved_at=decided_at,updated_at=decided_at,
      resolution_notes=concat_ws(E'\n',nullif(resolution_notes,''),concat_ws(' - ',
        '[Action taken] ' || decided_at::text || ': ' || effect,
        CASE WHEN NOT changed THEN 'Already in effect' END,notes))
      WHERE id=p_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Report decision not saved.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.content_flags(content_type,content_id,flag_type,confidence_score,flag_source,
      status,reviewed_by,reviewed_at,review_notes,flag_details)
    VALUES(kind,target_id,CASE WHEN p_action='remove_content' THEN 'removal' ELSE 'suspension' END,
      1,'moderator','confirmed',p_actor_id,decided_at,notes,
      jsonb_build_object('enforcement',jsonb_build_object('queue',p_queue,'id',p_item_id,'action',p_action)));
  ELSE
    UPDATE public.content_flags SET status=outcome,reviewed_by=p_actor_id,reviewed_at=decided_at,
      review_notes=coalesce(notes,effect),flag_details=CASE WHEN jsonb_typeof(flag_details)='object' THEN flag_details
        WHEN flag_details IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('original',flag_details) END
        || jsonb_build_object('enforcement',jsonb_build_object('queue',p_queue,'id',p_item_id,'action',p_action))
      WHERE id=p_item_id;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Flag decision not saved.' USING ERRCODE = 'P0001';
  END IF;
  -- Persist the in-app notice before acknowledging the change. Private case
  -- notes, reporter text and model output must never enter user-facing copy.
  IF changed AND owner_id IS NOT NULL AND app_private.account_deletion_actor_is_active(owner_id)
    AND NOT EXISTS (SELECT 1 FROM public.notification_settings
                    WHERE user_id=owner_id AND general IS FALSE) THEN
    INSERT INTO public.notifications(user_id,title,body,type,severity,displayed,read,data,dedupe_key)
    VALUES(owner_id,'Moderation update',effect || ' after a review of our community guidelines.',
      'general','warning',false,false,
      jsonb_build_object('kind','moderation_action','contentType',kind,'contentId',target_id),
      'moderation:' || p_queue || ':' || p_item_id::text)
    ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
    notification_created := FOUND;
  END IF;
  RETURN jsonb_build_object('id',p_item_id,'status',outcome,'content_type',kind,'content_id',target_id,
    'changed',true,'contentChanged',changed,'notificationCreated',notification_created);
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_admin_content_action(uuid,text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.enforce_admin_content_action(uuid,text,uuid,text,text) TO service_role;

COMMIT;

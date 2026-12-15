-- Keep linked covers and documents available across failed or racing edits.
-- Preserve the existing deletion claims, actor checks and lock order. This
-- changes no stored project data and adds no callable application function.
BEGIN;

CREATE OR REPLACE FUNCTION app_private.guard_project_asset_object_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_asset app_private.project_asset_objects;
  v_registered boolean;
  v_seen_operation uuid;
  v_seen_project uuid;
  v_seen_actor uuid;
  v_claim_project uuid;
  v_claim_actor uuid;
BEGIN
  -- Read the claim once without a lock, only to learn which account and
  -- project locks precede the asset lock. It is checked again under the lock.
  SELECT operation.id, operation.project_id, operation.actor_id
  INTO v_seen_operation, v_seen_project, v_seen_actor
  FROM app_private.project_asset_objects AS asset
  JOIN app_private.project_deletion_operations AS operation
    ON operation.id = asset.claim_operation_id
  WHERE asset.bucket_id = OLD.bucket_id
    AND asset.object_name = OLD.name
    AND asset.state = 'claimed'
    AND operation.phase = 'pending';
  IF FOUND THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-account-write:' || v_seen_actor::text, 0));
    PERFORM 1 FROM public.projects AS project WHERE project.id = v_seen_project FOR SHARE;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('lets-assist-project-assets', 0));

  SELECT * INTO v_asset
  FROM app_private.project_asset_objects AS asset
  WHERE asset.bucket_id = OLD.bucket_id AND asset.object_name = OLD.name
  FOR UPDATE;
  v_registered := FOUND;

  IF v_registered AND v_asset.state = 'claimed' THEN
    SELECT operation.project_id, operation.actor_id
    INTO v_claim_project, v_claim_actor
    FROM app_private.project_deletion_operations AS operation
    WHERE operation.id = v_asset.claim_operation_id AND operation.phase = 'pending';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'project_asset_claim_invalid' USING ERRCODE = '23514';
    END IF;
    -- The claim or its actor changed after the unlocked read, so the locks
    -- held are not the ones this claim needs. The caller retries.
    IF v_asset.claim_operation_id IS DISTINCT FROM v_seen_operation
      OR v_claim_actor IS DISTINCT FROM v_seen_actor THEN
      RAISE EXCEPTION 'project_asset_claim_changed' USING ERRCODE = '40001';
    END IF;
    IF v_asset.object_id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'project_asset_object_replaced' USING ERRCODE = '23514';
    END IF;
    IF NOT app_private.account_deletion_actor_is_active(v_claim_actor)
      OR app_private.project_deletion_refusal(v_claim_project, v_claim_actor) IS NOT NULL THEN
      RAISE EXCEPTION 'project_deletion_not_authorized' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- The filename conveys no exemption. An ordinary edit must commit the
  -- unlink first. Only an authorized, pending whole-project deletion may
  -- remove its own still-linked asset. References from clones always win.
  IF EXISTS (
    SELECT 1 FROM app_private.project_asset_references AS reference
    WHERE reference.bucket_id = OLD.bucket_id
      AND reference.object_name = OLD.name
      AND reference.project_id IS DISTINCT FROM v_claim_project
  ) THEN
    RAISE EXCEPTION 'project_asset_referenced' USING ERRCODE = '23503';
  END IF;

  IF v_registered AND v_asset.state = 'claimed' THEN
    UPDATE app_private.project_asset_objects AS asset
    SET state = 'deleted', deleted_at = now()
    WHERE asset.bucket_id = OLD.bucket_id AND asset.object_name = OLD.name;
  ELSIF v_registered AND v_asset.state = 'active' AND v_asset.object_id = OLD.id THEN
    UPDATE app_private.project_asset_objects AS asset
    SET state = 'deleted', deleted_at = now()
    WHERE asset.bucket_id = OLD.bucket_id AND asset.object_name = OLD.name;
  END IF;

  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION app_private.guard_project_asset_object_delete() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.guard_project_asset_object_delete() TO postgres;

-- Storage DELETE requests also need SELECT to find the object. Keep
-- management in the signed-in user's session. Replace the unused UPDATE
-- policies so these new reads cannot enable in-place replacement. Only a
-- current organizer may inspect their own uploads with canonical keys.
DROP POLICY "Project managers can update project images" ON storage.objects;
CREATE POLICY "Project managers can read own project images" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'project-images'
    AND coalesce(owner_id, owner::text) = (SELECT auth.uid())::text
    AND EXISTS (
      SELECT 1 FROM public.projects AS project
      WHERE project.id = substring(name from
        '^project_([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})_[A-Za-z0-9._-]+$')::uuid
        AND public.is_project_organizer(project.id, (SELECT auth.uid()))
    )
  );

DROP POLICY "Project managers can update project documents" ON storage.objects;
CREATE POLICY "Project managers can read own project documents" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'project-documents'
    AND coalesce(owner_id, owner::text) = (SELECT auth.uid())::text
    AND EXISTS (
      SELECT 1 FROM public.projects AS project
      WHERE project.id = substring(name from
        '^project_([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})_[A-Za-z0-9._-]+$')::uuid
        AND public.is_project_organizer(project.id, (SELECT auth.uid()))
    )
  );

DELETE FROM app_private.storage_object_policy_contract WHERE policy_name IN (
  'Project managers can update project images',
  'Project managers can update project documents'
);
INSERT INTO app_private.storage_object_policy_contract (
  policy_name, command, role_names, is_permissive, using_expression, with_check_expression, bucket_id
)
SELECT live.policy_name, live.command, live.role_names, live.is_permissive,
  live.using_expression, live.with_check_expression, reviewed.bucket_id
FROM (VALUES
  ('Project managers can read own project images', 'project-images'),
  ('Project managers can read own project documents', 'project-documents')
) reviewed(policy_name, bucket_id)
JOIN app_private.storage_object_policy_live_catalog() live USING (policy_name);

DO $$ BEGIN
  IF (SELECT count(*) FROM app_private.storage_object_policy_contract) <> 21
    OR EXISTS (SELECT 1 FROM app_private.storage_object_policy_contract_violations()) THEN
    RAISE EXCEPTION 'project_asset_storage_policy_mismatch';
  END IF;
END $$;

COMMIT;

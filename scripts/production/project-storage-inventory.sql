-- Run in a read-only operator session. Never use an inventory observation
-- to authorize deletion. Other projects can link an object after this read.
WITH inventory AS (
  SELECT stored.bucket_id,
    CASE
      WHEN asset.object_id IS DISTINCT FROM stored.id THEN 'unverified'
      WHEN asset.state = 'claimed' THEN 'claimed'
      WHEN asset.state <> 'active' THEN 'unverified'
      WHEN EXISTS (
        SELECT 1 FROM app_private.project_asset_references AS link
        WHERE link.bucket_id = stored.bucket_id AND link.object_name = stored.name
      ) THEN 'linked'
      ELSE 'unlinked'
    END AS disposition,
    CASE WHEN stored.metadata->>'size' ~ '^[0-9]{1,18}$'
      THEN (stored.metadata->>'size')::bigint END AS bytes
  FROM storage.objects AS stored
  LEFT JOIN app_private.project_asset_objects AS asset
    ON asset.bucket_id = stored.bucket_id AND asset.object_name = stored.name
  WHERE stored.bucket_id IN ('project-images', 'project-documents')
)
SELECT bucket_id, disposition, count(*) AS objects,
  coalesce(sum(bytes), 0) AS known_bytes, count(*) - count(bytes) AS unknown_sizes
FROM inventory
GROUP BY bucket_id, disposition
ORDER BY bucket_id, disposition;

-- Data only. On 2026-12-06 07:07:55 UTC, minutes before the fix in
-- 20261206120000_restore_project_updated_at was deployed, the old code bumped
-- two projects' updatedAt (sysmlUuid backfill on GET /projects and the lazily
-- created first commit). Restore them from their last file change, as before.
-- The one-second window matches no rows on any other database.
UPDATE "projects" p
SET "updatedAt" = GREATEST(
  p."createdAt",
  COALESCE((SELECT max(f."updatedAt") FROM "sysml_files" f WHERE f."projectId" = p."id"), p."createdAt")
)
WHERE p."updatedAt" >= TIMESTAMP '2026-12-06 07:07:55'
  AND p."updatedAt" <  TIMESTAMP '2026-12-06 07:07:56';

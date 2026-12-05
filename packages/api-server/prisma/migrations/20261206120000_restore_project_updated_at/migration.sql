-- Data-only repair (no schema change; safe for rollback).
--
-- On 2026-12-05 at 08:14:59 UTC the first SysML v2 API project listing
-- backfilled projects."sysmlUuid" with prisma.project.update, and Prisma's
-- @updatedAt set "updatedAt" of every listed project to that moment although
-- no user changed them. The code now keeps "updatedAt" on such system writes.
--
-- Restore the affected rows (only that one-second window) from the latest
-- change of their files, or the creation time if that is later or there are
-- no files. Matches nothing on databases that never had the backfill.
UPDATE "projects" p
SET "updatedAt" = GREATEST(
  p."createdAt",
  COALESCE((SELECT max(f."updatedAt") FROM "sysml_files" f WHERE f."projectId" = p."id"), p."createdAt")
)
WHERE p."updatedAt" >= TIMESTAMP '2026-12-05 08:14:59'
  AND p."updatedAt" <  TIMESTAMP '2026-12-05 08:15:00';

-- Additive: a project linked to Payanda. Payanda shows a linked project only to
-- the people who can read it in Systemodel (services/payanda-projects.ts).
ALTER TABLE "projects" ADD COLUMN "payandaLinked" BOOLEAN NOT NULL DEFAULT false;

-- The project Payanda already reads (PayandaCore, SysML v2 API id below) stays
-- linked, so nothing disappears from Payanda when the mirror starts. A raw
-- update leaves "updatedAt" as it is. No-op where that project does not exist.
UPDATE "projects" SET "payandaLinked" = true
WHERE "sysmlUuid" = '23e9761d-03ff-53b5-a604-cea0e738764a';

-- Additive: owners share personal projects by e-mail; a share opens only after
-- the invited person accepts it and the owner then confirms it
-- (services/project-share-ops.ts).
CREATE TYPE "ProjectShareRole" AS ENUM ('VIEWER', 'EDITOR');
CREATE TYPE "ProjectShareStatus" AS ENUM ('PENDING', 'AWAITING_OWNER', 'ACCEPTED');

CREATE TABLE "project_shares" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "ProjectShareRole" NOT NULL DEFAULT 'VIEWER',
    "status" "ProjectShareStatus" NOT NULL DEFAULT 'PENDING',
    "invitedById" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "project_shares_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "project_shares_projectId_email_key" ON "project_shares"("projectId", "email");
CREATE INDEX "project_shares_email_idx" ON "project_shares"("email");
CREATE INDEX "project_shares_userId_idx" ON "project_shares"("userId");
CREATE INDEX "project_shares_invitedById_createdAt_idx" ON "project_shares"("invitedById", "createdAt");
CREATE INDEX "project_shares_invitedById_status_idx" ON "project_shares"("invitedById", "status");

ALTER TABLE "project_shares" ADD CONSTRAINT "project_shares_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_shares" ADD CONSTRAINT "project_shares_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_shares" ADD CONSTRAINT "project_shares_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

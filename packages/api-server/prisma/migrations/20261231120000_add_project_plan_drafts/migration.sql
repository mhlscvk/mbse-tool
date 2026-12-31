-- Additive: the plan draft a project was opened from (POST /api/projects/from-plan). An id another platform
-- gave out, opaque here. One project per user and draft; the row goes with the project.
CREATE TABLE "project_plan_drafts" (
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_plan_drafts_pkey" PRIMARY KEY ("projectId")
);
CREATE UNIQUE INDEX "project_plan_drafts_userId_draftId_key" ON "project_plan_drafts"("userId", "draftId");
ALTER TABLE "project_plan_drafts" ADD CONSTRAINT "project_plan_drafts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_plan_drafts" ADD CONSTRAINT "project_plan_drafts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

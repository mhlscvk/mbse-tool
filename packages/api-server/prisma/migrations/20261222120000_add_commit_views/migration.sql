-- Additive: the engineering view of a commit (contract sozlesme/gorunum/v1), stored once per commit.
CREATE TABLE "sysml_view_data" (
    "sha256" TEXT NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "sysml_view_data_pkey" PRIMARY KEY ("sha256")
);

CREATE TABLE "sysml_commit_views" (
    "commitId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "pilotVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sysml_commit_views_pkey" PRIMARY KEY ("commitId")
);

CREATE INDEX "sysml_commit_views_sha256_idx" ON "sysml_commit_views"("sha256");

ALTER TABLE "sysml_commit_views" ADD CONSTRAINT "sysml_commit_views_commitId_fkey" FOREIGN KEY ("commitId") REFERENCES "sysml_commits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

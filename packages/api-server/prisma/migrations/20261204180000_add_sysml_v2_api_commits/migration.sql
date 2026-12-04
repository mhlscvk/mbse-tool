-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "sysmlIdScheme" INTEGER,
ADD COLUMN     "sysmlUuid" TEXT;

-- CreateTable
CREATE TABLE "sysml_commits" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "projectId" TEXT NOT NULL,
    "previousCommitId" TEXT,
    "source" TEXT NOT NULL,
    "authorId" TEXT,
    "description" TEXT,
    "files" JSONB NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "idScheme" INTEGER NOT NULL,
    "parseStatus" TEXT NOT NULL DEFAULT 'pending',
    "parseResult" JSONB,
    "pilotVersion" TEXT,
    "elementCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "parsedAt" TIMESTAMP(3),

    CONSTRAINT "sysml_commits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sysml_blobs" (
    "sha256" TEXT NOT NULL,
    "content" TEXT NOT NULL,

    CONSTRAINT "sysml_blobs_pkey" PRIMARY KEY ("sha256")
);

-- CreateTable
CREATE TABLE "sysml_element_data" (
    "sha256" TEXT NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "sysml_element_data_pkey" PRIMARY KEY ("sha256")
);

-- CreateTable
CREATE TABLE "sysml_commit_elements" (
    "commitId" TEXT NOT NULL,
    "elementId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "isRoot" BOOLEAN NOT NULL DEFAULT false,
    "sourceIds" TEXT[],
    "targetIds" TEXT[],
    "dataSha256" TEXT NOT NULL,

    CONSTRAINT "sysml_commit_elements_pkey" PRIMARY KEY ("commitId","elementId")
);

-- CreateIndex
CREATE UNIQUE INDEX "sysml_commits_seq_key" ON "sysml_commits"("seq");

-- CreateIndex
CREATE INDEX "sysml_commits_projectId_seq_idx" ON "sysml_commits"("projectId", "seq");

-- CreateIndex
CREATE INDEX "sysml_commits_parseStatus_idx" ON "sysml_commits"("parseStatus");

-- CreateIndex
CREATE INDEX "sysml_commit_elements_commitId_isRoot_idx" ON "sysml_commit_elements"("commitId", "isRoot");

-- CreateIndex
CREATE INDEX "sysml_commit_elements_sourceIds_idx" ON "sysml_commit_elements" USING GIN ("sourceIds");

-- CreateIndex
CREATE INDEX "sysml_commit_elements_targetIds_idx" ON "sysml_commit_elements" USING GIN ("targetIds");

-- CreateIndex
CREATE UNIQUE INDEX "projects_sysmlUuid_key" ON "projects"("sysmlUuid");

-- AddForeignKey
ALTER TABLE "sysml_commits" ADD CONSTRAINT "sysml_commits_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sysml_commit_elements" ADD CONSTRAINT "sysml_commit_elements_commitId_fkey" FOREIGN KEY ("commitId") REFERENCES "sysml_commits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Additive: the event log behind /events/v1 (contract sozlesme/olaylar/v1). Rows are written by triggers, so an
-- event is in the same transaction as the change it names, whichever code path made the change. An event carries
-- identifiers only; readers fetch the current state from the owning API.
-- "xid" is the writing transaction: readers are only given rows of transactions older than every running one, so
-- nothing can appear later behind a cursor they already passed.
CREATE TABLE "platform_events" (
    "id" BIGSERIAL NOT NULL,
    "xid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "type" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "commitId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),

    CONSTRAINT "platform_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_events_xid_id_idx" ON "platform_events"("xid", "id");
CREATE INDEX "platform_events_createdAt_idx" ON "platform_events"("createdAt");

CREATE FUNCTION platform_event_commit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "platform_events" ("type", "projectId", "commitId") VALUES ('model.commit', NEW."projectId", NEW."id");
  RETURN NULL;
END $$;
CREATE TRIGGER platform_event_commit AFTER INSERT ON "sysml_commits"
  FOR EACH ROW EXECUTE FUNCTION platform_event_commit();

CREATE FUNCTION platform_event_view() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."sha256" = OLD."sha256" THEN RETURN NULL; END IF;
  INSERT INTO "platform_events" ("type", "projectId", "commitId")
    SELECT 'model.gorunum-hazir', c."projectId", c."id" FROM "sysml_commits" c WHERE c."id" = NEW."commitId";
  RETURN NULL;
END $$;
CREATE TRIGGER platform_event_view AFTER INSERT OR UPDATE ON "sysml_commit_views"
  FOR EACH ROW EXECUTE FUNCTION platform_event_view();

-- Who may read a project changed: an accepted share, a startup member, or the project's owner, place or Payanda link.
CREATE FUNCTION platform_event_share() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ACCEPTED' THEN RETURN NULL; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'ACCEPTED' THEN RETURN NULL; END IF;
  ELSIF (OLD."status" <> 'ACCEPTED' AND NEW."status" <> 'ACCEPTED')
     OR (OLD."status" = NEW."status" AND OLD."role" = NEW."role" AND OLD."userId" IS NOT DISTINCT FROM NEW."userId") THEN
    RETURN NULL;
  END IF;
  INSERT INTO "platform_events" ("type", "projectId")
    VALUES ('proje.erisim-degisti', CASE WHEN TG_OP = 'DELETE' THEN OLD."projectId" ELSE NEW."projectId" END);
  RETURN NULL;
END $$;
CREATE TRIGGER platform_event_share AFTER INSERT OR UPDATE OR DELETE ON "project_shares"
  FOR EACH ROW EXECUTE FUNCTION platform_event_share();

CREATE FUNCTION platform_event_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."role" = OLD."role" THEN RETURN NULL; END IF;
  INSERT INTO "platform_events" ("type", "projectId")
    SELECT 'proje.erisim-degisti', p."id" FROM "projects" p
    WHERE p."startupId" = CASE WHEN TG_OP = 'DELETE' THEN OLD."startupId" ELSE NEW."startupId" END;
  RETURN NULL;
END $$;
CREATE TRIGGER platform_event_member AFTER INSERT OR UPDATE OR DELETE ON "startup_members"
  FOR EACH ROW EXECUTE FUNCTION platform_event_member();

CREATE FUNCTION platform_event_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."ownerId" IS DISTINCT FROM OLD."ownerId" OR NEW."startupId" IS DISTINCT FROM OLD."startupId"
     OR NEW."parentId" IS DISTINCT FROM OLD."parentId" OR NEW."projectType" IS DISTINCT FROM OLD."projectType"
     OR NEW."payandaLinked" IS DISTINCT FROM OLD."payandaLinked" THEN
    INSERT INTO "platform_events" ("type", "projectId") VALUES ('proje.erisim-degisti', NEW."id");
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER platform_event_project AFTER UPDATE ON "projects"
  FOR EACH ROW EXECUTE FUNCTION platform_event_project();

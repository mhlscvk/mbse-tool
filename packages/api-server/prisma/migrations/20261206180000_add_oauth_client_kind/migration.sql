-- Additive: pre-registered sign-in clients (e.g. payanda-plm). Existing rows stay
-- public MCP clients (kind 'mcp', no secret).
ALTER TABLE "oauth_clients" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'mcp';
ALTER TABLE "oauth_clients" ADD COLUMN "secretHash" TEXT;

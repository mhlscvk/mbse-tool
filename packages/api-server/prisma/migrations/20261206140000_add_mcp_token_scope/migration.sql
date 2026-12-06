-- Additive: optional scope for mcp_ tokens (null = full access, as before).
ALTER TABLE "mcp_tokens" ADD COLUMN "scope" TEXT;

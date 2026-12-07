# Payanda metadata write-back

Payanda plm owns the revision and lifecycle of its Items. The model carries them as
`@PayandaItem { revision = "…"; lifecycle = LifecycleState::…; }`. When plm changes
them, Payanda's live-sync service (`model_writeback`) writes the difference back
through this endpoint. Structure still flows the other way (model → plm, read via the
SysML v2 API).

## Endpoint

```
POST /api/payanda/v1/projects/{projectId}/metadata
Authorization: Bearer <mcp_ token with scope payanda:metadata-write>
Content-Type: application/json

{
  "baseCommit": "<commit id> | null",
  "message": "payanda plm: PYD-SPD-0001 A released",
  "edits": [
    {"element": "<MetadataUsage @id>", "metadata": "PayandaItem",
     "values": {"revision": "A", "lifecycle": "released"}}
  ]
}
```

`projectId` is the SysML v2 API project id (UUID) or the internal id.

| Status | Body | When |
| --- | --- | --- |
| 200 | `{"commitId": "…", "changed": ["<element>", …]}` | at least one value changed; one commit |
| 200 | `{"commitId": null, "changed": []}` | the model already has these values; no commit |
| 409 | `{"error": "…", "element": "…"}` | the element's text changed since `baseCommit`, the element is gone, or a file changed during the write |
| 422 | `{"error": "…", "element"?: "…"}` | metadata or field not allowlisted, invalid value, the element is not such a metadata usage or lacks the field, or the edit would add an error |
| 401 | `{"error": "…"}` | no token, or a token of another scope |
| 403 | `{"error": "…"}` | a JWT or full MCP token (this endpoint needs its own scope), or not the caller's own personal project |
| 404 | `{"error": "…"}` | unknown project |
| 503 | `{"error": "…"}` | SysML pilot or diagnostics unavailable; nothing written |

## Rules

- **Allowlist** (`PAYANDA_METADATA_ALLOWLIST` in `config/constants.ts`): `PayandaItem` (`PayandaCore::PayandaItem`) with `revision` (string, `^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`) and `lifecycle` (`draft | inReview | released | obsolete`, written as `LifecycleState::<literal>`). `DesignArtifact` and `Evidence` can be added there.
- **Locating:** the SysML pilot parses the project's current files with the same namespace and file names as a commit parse, so the `@id`s are the commit's. `/parse` with `locate: [ids]` returns each element's file and character range and its features' value ranges (`ModelExporter.writeLocation`). Only those value ranges are replaced; comments, whitespace and line ends stay byte for byte.
- **Conflict:** with `baseCommit`, the element is located in that commit's snapshot too; its text must be identical now. Other changes in the file are not a conflict. `baseCommit: null` uses the current files.
- **Atomic:** all edits are validated together; a new error from the Systemodel parser or the pilot in any file refuses the whole request (existing errors and warnings do not). The files are written in one transaction that fails if any changed meanwhile, then frozen into one commit: `source = payanda-writeback`, author = the token's owner, description = `message`. The commit is parsed like any other (`x-systemodel-parse`).
- **Access:** the token owner's own personal (USER) projects only, like MCP writes.

## Token

Scope `payanda:metadata-write` (`TOKEN_SCOPE_PAYANDA_METADATA_WRITE`). It is accepted only by this endpoint; `/mcp`, the SysML v2 API and every other route refuse it. Issued on the server, not from Settings:

```
T="mcp_$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
printf %s "$T" | npx tsx prisma/scoped-token.ts create <email> payanda-writeback payanda:metadata-write 365
```

The token goes from `$T` into the target env file and the database; nothing prints it. Settings → MCP shows it with the "Payanda metadata write only" badge; revoke it there.

# Claude Code Memory — Systemodel

## What This Project Is

Systemodel is a web-based SysML v2 modeling platform. It parses SysML v2 text, generates AST, lays out diagrams, and provides AI-assisted editing via chat and MCP. It runs as a pnpm monorepo: five TypeScript packages and the Java `sysml-pilot` service (system2product.com is in `mhlscvk/system2product`, payandalab.com in `mhlscvk/payanda-platform` under `site/`). Production: https://systemodel.com.

## Working in this repo (agents, cloud sessions)

**Handover across the three repos** (Systemodel, Payanda, system2product): every Claude surface (Claude Code in Antigravity or claude.ai/code, Claude Duet, claude.ai chat) follows one handover structure, `mhlscvk/payanda-platform` → `docs/devir/README.md`; Claude Code notes in `docs/devir/claude-code.md`; current state and open work in `docs/devir/durum.md` (Turkish).

**Setup on a fresh clone** (no Docker, no database, no `.env`): `bash scripts/dev-setup.sh`.
- It installs dependencies, builds `shared-types` and generates the Prisma client.
- `--check` also typechecks and runs all tests, like CI's `test` job (about 2 min).
- `--pilot` also fetches and compiles the SysML pilot (needs JDK 21, curl, python3, tar with zstd).

**Prerequisites:**
- Node ≥ 20.10 (CI and production use 22) and pnpm 9 (via corepack).
- Network access to the npm registry and Prisma's engine download.
- No Postgres and no env vars for tests: unit tests mock Prisma and set their own environment.

**Running the app** with a database is separate and not needed for tests: `pnpm run local-setup` (Docker Postgres, `.env`, migrations, seed), then `pnpm dev`.

**Tests and typecheck:**
- Tests: `pnpm --filter @systemodel/api-server test`, `pnpm --filter @systemodel/diagram-service test`, `pnpm --filter @systemodel/web-client test`.
- Typecheck: `cd packages/<pkg> && npx tsc --noEmit -p .` for api-server, diagram-service, lsp-server, web-client.
- The husky pre-commit hook runs only the suites of the packages the commit touches (`scripts/test-touched.sh`); the full suite runs once before a release (`bash scripts/dev-setup.sh --check`) and in the PR's CI.

**Git and PR rules:**
- Test split (2026-12-22, `docs/test-split.md`): day to day only the touched packages' tests, the full suite before a release, the PR's CI is the single gate, and on master `test`/`build`/`pilot` are skipped when the merged tree is the tree that passed in the PR (another PR in between: they run again). Collect fixes from live into as few PRs as possible.
- Work on a branch and open a PR to `master`. Never push to `master`. Merge your own PR yourself once the required checks (`test`, `build`, `pilot`) are green without waiting for the owner's approval; the merge deploys to production automatically (owner's standing decision, 2026-12-13, reaffirmed 2026-12-18 for every Claude surface). If a check is red, fix it; never bypass.
- `master` is protected: PR required, `test`/`build`/`pilot` must be green, no force push, admins included.
- A merge deploys to production automatically and rolls back on a failed health check (see Deployment → CI/CD).
- Fill in the PR template: summary, tests, deploy impact, rollback.
- Stage explicit paths. Never `git commit -a` or `git add -A` at the root: local files such as `.claude/settings.local.json` can contain tokens. Check `git show --stat` before pushing.
- Database migrations must be additive: a rollback does not revert the schema.
- `updatedAt` means a user change. Writes of system fields (backfills, sysml ids, background jobs) pass the old `updatedAt` explicitly, or Prisma's `@updatedAt` makes the project look edited.
- After changing `packages/sysml-pilot/src`, rebuild `prebuilt/sysml-pilot.jar` (`scripts/build.sh`) and commit it; production has a JRE only.

**Secrets:**
- Never in code, commits, PRs, logs or chat.
- Server secrets live in `packages/*/.env` on the server; deploy secrets in the GitHub `production` environment.
- Never ask the owner for a token; generate secrets and write them straight to their target.

**Coding rules:**
- Business logic goes in `services/`; route handlers stay thin and use `asyncHandler`.
- Errors are `AppError` factories, thrown as `throw NotFound('File')` (no `new`).
- Every magic number goes in `config/constants.ts`.
- MCP and AI tools follow the least-privilege policy below; do not widen tool permissions without an explicit decision.
- MCP `projectId` arguments go through `services/project-ref.ts` (own id, SysML v2 API id or exact name), and refused writes and diagnostics carry the platforms' shared error fields (`services/common-errors.ts`: kaynak, onem, kod, ileti, ipucu, arac); a new tool or refusal does the same.
- UI text needs both `en.json` and `tr.json`. The UI is light theme only (no dark mode).
- SysML: stay within SysML v2 (no KerML-only keywords). The OMG SysML v2 Pilot is the reference; `get_diagnostics` shows its verdict as source "SysML Pilot".

## Monorepo Structure

```
packages/
├── shared-types/      # TypeScript interfaces (AST, diagram, API types) — no deps
├── diagram-service/   # SysML parser → AST → ELK layout (port 3002, WebSocket)
├── lsp-server/        # Language Server Protocol bridge (port 3001, WebSocket)
├── api-server/        # REST API, auth, AI chat, MCP server (port 3003)
└── web-client/        # React frontend, Monaco editor, diagram viewer (port 5173)
sysml-pilot/           # (packages/) Java: OMG SysML v2 Pilot wrapper for the SysML v2 API (port 3004, loopback)
```

## API Server Architecture (post-refactor)

The api-server follows a **service-layer architecture** designed for easy development:

```
src/
├── config/
│   ├── constants.ts       # ALL magic numbers: rate limits, file sizes, TTLs, depths
│   └── schemas.ts         # Shared Zod schemas: email, password, fileName, provider
├── lib/
│   ├── errors.ts          # AppError classes + asyncHandler (eliminates try/catch)
│   ├── auth-helpers.ts    # isAdmin(), assertProjectAccess(), assertWriteAccess()
│   └── id-generator.ts    # Custom display ID generators (PRJ-*, FIL-*, ELM-*, NTF-*)
├── services/
│   ├── file-ops.ts        # Unified file CRUD — used by REST routes, AI tools, AND MCP tools
│   ├── startup-ops.ts     # Startup CRUD, member management, access checks
│   ├── element-lock-ops.ts # Element check-out/check-in with audit logging
│   ├── notification-ops.ts # Lock request notifications
│   ├── audit-ops.ts       # Audit log queries
│   ├── project-ops.ts     # createUserProject (MCP create_project)
│   └── diagnostics-ops.ts # MCP diagnostics: calls diagram-service /internal/diagnostics
├── middleware/
│   ├── auth.ts            # requireAuth, requireAdmin (JWT verification)
│   └── error.ts           # Global error handler (AppError-aware)
├── routes/                # Thin handlers: validate → call service → respond
│   ├── auth.ts            # Register, login, OAuth, password reset, email verify
│   ├── projects.ts        # Project CRUD + tree builder (supports 3 project types)
│   ├── files.ts           # File CRUD (delegates to file-ops.ts)
│   ├── startups.ts        # Startup CRUD + member management
│   ├── element-locks.ts   # Element check-out/check-in + audit log
│   ├── notifications.ts   # Lock request notifications
│   ├── ai-chat.ts         # SSE streaming chat with tool-use loop
│   ├── ai-keys.ts         # Encrypted API key management
│   ├── mcp.ts             # MCP session management
│   ├── mcp-tokens.ts      # MCP token CRUD
│   └── admin.ts           # Admin endpoints (sync examples)
├── ai/
│   ├── tools.ts           # AI tool definitions + executeToolCall (uses file-ops)
│   ├── providers.ts       # Anthropic, OpenAI, Gemini adapters with tool-use streaming
│   ├── encryption.ts      # AES-256-GCM encrypt/decrypt for API keys
│   └── system-prompt.ts   # System prompt for AI assistant
├── mcp/
│   ├── server.ts          # MCP server factory (createMcpServer)
│   ├── tools.ts           # MCP tool registration (uses file-ops — no duplication)
│   ├── resources.ts       # MCP resources (file subscriptions, syntax reference)
│   ├── prompts.ts         # MCP prompts (review, explain, generate)
│   └── events.ts          # EventEmitter for file change notifications
├── db.ts                  # Prisma singleton
└── index.ts               # Express app bootstrap, middleware pipeline
```

### Key Design Patterns

1. **Business logic in `services/`** — never in route handlers or MCP tools
2. **Route handlers are thin** — validate input, call service, return JSON
3. **`asyncHandler`** wraps all routes — zero manual try/catch blocks
4. **`AppError`** classes (`NotFound`, `Forbidden`, `BadRequest`, `PayloadTooLarge`) — throw from anywhere, error middleware formats the response
5. **`file-ops.ts`** is the single source of truth for file operations — REST routes, AI tools, and MCP tools all call the same functions
6. **Constants in one place** — `config/constants.ts` has every magic number
7. **Shared Zod schemas** — `config/schemas.ts` for email, password, provider, fileName

### How to Add New Features

- **New route**: Create handler in `routes/`, use `asyncHandler`, call a service
- **New file operation**: Add to `services/file-ops.ts`, it's automatically available to REST + AI + MCP
- **New AI/MCP tool**: Add tool definition to `ai/tools.ts`, implement using `file-ops`, then register in `mcp/tools.ts` using the same service
- **New constant**: Add to `config/constants.ts`
- **New validation schema**: Add to `config/schemas.ts` if shared, or keep in route file if route-specific

## Database

PostgreSQL via Prisma ORM. Schema at `packages/api-server/prisma/schema.prisma`.

**Models**: User, Startup, StartupMember, Project (recursive tree), SysMLFile, ElementLock, LockNotification, AuditLog, AiUsage, AiChatMessage, McpToken, AiProviderKey, OAuthClient, OAuthAuthRequest, OAuthToken

**Enums**: Role (VIEWER/EDITOR/ADMIN), ProjectType (SYSTEM/STARTUP/USER), StartupRole (SITE_ADMIN/STARTUP_ADMIN/STARTUP_USER), LockOperation (CHECK_OUT/CHECK_IN)

**Key indexes**: projectId on SysMLFile, startupId on Project, fileId+elementName on ElementLock (unique), holderId+read on LockNotification

**Migration history**:
- `20260315133754_init` — Initial schema
- `20260317000000_add_email_verify_google_auth` — Email verification + Google OAuth
- `20260317183818_add_ai_usage_tracking` — AI usage tracking
- `20260317184703_add_ai_chat_messages` — AI chat messages
- `20260318120000_add_mcp_tokens` — MCP tokens
- `20260318150000_add_indexes` — Performance indexes
- `20260318160000_add_ai_provider_keys` — AI provider key storage
- `20260320120000_add_reset_token_and_indexes` — Password reset tokens
- `20260321120000_add_startups_element_locks_project_types` — **Startups, element locks, project types, display IDs, notifications, audit log**
- `20261205120000_add_mcp_oauth` — OAuth clients, authorization requests, tokens (remote MCP connector)
- `20261206120000_restore_project_updated_at` — data only: restores `updatedAt` of projects bumped by the sysmlUuid backfill on 2026-12-05 08:14:59
- `20261206130000_restore_project_updated_at_2` — data only: same repair for two projects bumped on 2026-12-06 07:07:55, just before that fix was deployed
- `20261206140000_add_mcp_token_scope` — additive: `mcp_tokens.scope` (null = full access; `sysml-api:read` = SysML v2 API only)
- `20261206180000_add_oauth_client_kind` — additive: `oauth_clients.kind` (`mcp` default, `signin`) and `secretHash`
- `20261216120000_add_project_shares` — additive: `project_shares` (personal project sharing: invitation, acceptance, owner confirmation)

Run `prisma migrate deploy` when deploying.

## Project Types & Access Control

### Three Project Types
- **SYSTEM**: Read-only for all users, writable by admins only (e.g. Examples)
- **STARTUP** (Enterprise): Isolated per startup, accessible only to startup members
- **USER**: Personal projects, accessible to the owner and to the people they share it with (below)

### Personal project sharing
`services/project-share-ops.ts`, `routes/project-shares.ts`, share routes in `routes/projects.ts` (`/:id/shares`); web: right-click a personal project → Share… (`components/Projects/ShareDialog.tsx`).
- The owner invites an e-mail address with a level: `VIEWER` (Görüntüleyebilir) or `EDITOR` (Düzenleyebilir). Two confirmations: a share starts `PENDING`; the person signed in with that **verified** address accepts it (`AWAITING_OWNER`, Projects page "Davetler", also mailed); the owner sees which account accepted and confirms it (`ACCEPTED`, "Onayını bekleyen paylaşımlar" or the Share dialog; decision 2026-12-16). Only `ACCEPTED` grants access. A mistyped address grants nothing. Invitations expire after 30 days (`SHARE_INVITE_TTL_MS`); responses never reveal whether the address has an account.
- A share covers the project and its subprojects; the strongest share on the path wins (`shareRoleFor`). `assertProjectAccess` returns `shareRole`; `assertWriteAccess` refuses `VIEWER`.
- `EDITOR` can create/edit/rename/delete/move files (web, AI chat). Only the owner renames, deletes, shares, links to Payanda or adds subprojects. The recipient can leave the share.
- MCP: `list_projects`, `list_files`, `search_files`, `read_file` and resources include shared projects; MCP writes stay owner-only (policy below). The SysML v2 API lists shared projects, and Payanda readers of a personal project are the owner plus accepted shares. `GET /api/payanda/v1/projects` gives each reader an `access` (`owner`, `editor`, `viewer`, `startup_admin`, `startup_user`); Payanda derives the default project role from it (decision 2026-12-16). Site admins are not listed as readers: every Payanda permission follows the owner and the shares (startup members for a startup project), decision 2026-12-16. The project list gives a linked project its `payandaId` (the SysML v2 API project @id); the Projects page shows a Share button (owner) and an "Open in plm" link (`https://plm.payandalab.com/?proje=<payandaId>`).
- Limits: 50 shares per project, 30 invitations per inviter per day.

### Startup Roles
- **SITE_ADMIN**: Full access to all startups and projects (maps to User.role=ADMIN)
- **STARTUP_ADMIN**: Full access within their startup (manage projects, members, force check-in)
- **STARTUP_USER**: Read all files, edit only checked-out elements

### Element-Level Locking
- Users check out individual SysML elements (right-click → Check-out)
- Only one user can hold a lock on an element at a time
- Non-locked elements are read-only for everyone
- All check-out/check-in operations are audit-logged
- Lock request notifications can be sent to the lock holder

### Display IDs
Custom human-readable IDs for all major entities:
- Startup: `ENT-NUMERIC-001`
- Project: `PRJ-ENT-NUMERIC-X4P72` / `PRJ-USR-U145-B9M31` / `PRJ-SYS-0001-A8K29`
- File: `FIL-8D21K`
- Element: `ELM-54PQ9`
- Notification: `NTF-99321`

Internal CUIDs remain the primary keys; display IDs are unique secondary identifiers.

## Authentication

- JWT with HS256 (explicit algorithm enforcement)
- Timing-safe login (bcrypt always runs, even for non-existent users)
- Email enumeration prevention (identical responses for existing/new accounts)
- Google OAuth (via google-auth-library)
- Email verification (skip in dev mode)
- Password reset via separate `resetToken`/`resetTokenExp` columns (not shared with verify token)

## AI Integration

- 3 providers: Anthropic (Claude), OpenAI (GPT), Google (Gemini)
- Free tier: Claude Haiku, 50 requests/month, 3 tool rounds max
- Paid tier: User provides API key (encrypted AES-256-GCM), unlimited, 10 tool rounds max
- AI chat: 6 tools: list_projects, list_files, read_file, update_file, apply_edit, search_files
- MCP: the same 6 + get_diagnostics, validate_content, get_reference, create_project, create_file, and the structural tools add_part, move_part, allocate_function, mark_payanda_item (see policy below)
- Least-privilege: delete_file removed from AI and MCP; create_file MCP-only and narrowly scoped (server-enforced in file-ops.ts)
- Tool name whitelist validation across all providers
- SSE streaming for chat responses

## MCP & AI Least-Privilege Policy

MCP and AI chat tools are least-privilege (decision 2026-12-04, `claude_md_files/systemodel-mcp-diagnostics-kararlar.md`):
- **AI chat allowed**: list_projects, list_files, read_file, update_file, apply_edit, search_files. Create and delete are blocked.
- **MCP allowed**: the same six plus `get_diagnostics`, `validate_content`, `get_reference` (read-only: the guide texts as a tool), `sysml_api_get` (read-only), `create_project`, `create_file`, and the structural tools `add_part`, `move_part`, `allocate_function`, `mark_payanda_item` (decision 2026-12-18; MCP only, owner-scoped like the other MCP writes).
- **create_file exception: MCP only.** Allowed only into a personal (USER) project the caller owns, never over an existing file name (409), `.sysml` name, same 10 MB size limit as update_file. `ai_chat` create stays blocked.
- **create_project (MCP)**: top-level USER project only, no parent, display ID via the shared `projectOwnerRef()`.
- **delete_file**: blocked for both `mcp` and `ai_chat`.
- **MCP reads follow web access**: projects shared with the caller (accepted shares) are listed and readable via MCP.
- **MCP writes are owner-scoped**: `update_file`, `apply_edit`, `create_file` and the structural tools from MCP require `ownerId = caller AND projectType = USER AND !isSystem` (`assertOwnedPersonalProject`/`assertOwnedPersonalFile`). This includes admins, so admin-owned SYSTEM projects and STARTUP projects are not writable via MCP. `read_file`, `get_diagnostics` and `validate_content` keep role-based read access. The web UI is unchanged.
- **Defense-in-depth**: `file-ops.ts` enforces it too: `CREATE_BLOCKED_SOURCES = {ai_chat}`, `DELETE_BLOCKED_SOURCES = {mcp, ai_chat}`, and `createFile(…, 'mcp')` re-checks ownership and duplicate names.
- **API keys**: AES-256-GCM encrypted at rest, decrypted only in-memory during API call, never logged or sent to clients
- File deletion remains available via REST API routes only

### MCP OAuth (remote connector)
claude.ai / Claude Code connect to `/mcp` via OAuth 2.0 (docs: `docs/mcp-oauth.md`; plan: `claude_md_files/systemodel-mcp-oauth-plan.md`). Systemodel is its own authorization server.
- `services/oauth-ops.ts` implements the SDK's `OAuthServerProvider`; `routes/oauth.ts` mounts the SDK handlers under `/api/oauth/{authorize,token,register,revoke}` plus `/.well-known/oauth-*`. That router is mounted in `index.ts` **before** CORS, the JSON parser and the CSRF rule (cross-origin by design, `/token` is form-encoded). The SDK's `mcpAuthRouter` is not used: it would put the endpoints at the site root.
- DCR only; every client is public (no secret). Redirect URIs: `https://claude.ai/api/mcp/auth_callback`, http loopback, or Gemini web's `https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-<id>` (`OAUTH_ALLOWED_REDIRECT_PREFIXES`). Disallowed URIs in a registration are dropped, not refused (none left → refused); `/token` and `/revoke` also take `client_id` from a Basic header.
- Opaque tokens stored as sha256 only: access `smo_at_` 1 h, refresh `smo_rt_` 30 d rotating; reuse revokes the family. `authenticateBearer(req, { allowOAuth: true })` only on `/mcp`; OAuth tokens are refused elsewhere. They carry identity only, so MCP least-privilege applies.
- Consent: web route `/oauth/consent?req=` (JWT session; `/login?next=` via `utils/safe-next.ts`). Settings → MCP → Connected Apps lists and disconnects (`/api/oauth/connections`).
- **Sign-in clients** (`kind = 'signin'`, e.g. `payanda-plm` for plm.payandalab.com): pre-registered with `prisma/oauth-client.ts` (secret on stdin, only its sha256 stored), confidential (`client_secret_post`, checked before the SDK token handler), scopes `openid profile email`. They get one 5-minute access token (no refresh) bound to `/api/oauth/userinfo` (`sub`, `name`, `email`); `/mcp` and the SysML v2 API refuse it. Docs: `docs/mcp-oauth.md` → Sign-in clients.
- `/mcp` 401s carry `WWW-Authenticate: Bearer resource_metadata=…`. nginx needs the `/.well-known/oauth-` and `/oauth/consent` blocks from `docs/mcp-oauth.md`.

### MCP diagnostics
- Same engine as the editor: diagram-service's parser (`parseSysMLText`). The `lsp-server` package is not used by the editor (dead code).
- `get_diagnostics` and `validate_content` also report the OMG SysML v2 Pilot's issues (`source: "SysML Pilot"`) via `services/pilot-diagnostics.ts` → pilot `/parse` with `issuesOnly: true` (parse + validate, no element export).
  - `summary` counts both engines; `pilot` = `{status: ok, pilotVersion, errors, warnings, infos}` or `{status: unavailable, message}`. The pilot is optional: down, loading or past its 20 s timeout → Systemodel diagnostics only.
  - `validate_content.otherFiles` diffs the pilot's sibling issues against a pilot baseline too; without that baseline they are left out.
  - Write-tool summaries stay Systemodel-only; the write's commit carries the pilot's verdict (`parseStatus`).
- **Write gate** (`services/write-gate.ts`, decision 2026-12-18): MCP `update_file`, `apply_edit` and `create_file` check the candidate project with both engines BEFORE saving and refuse a write that would add an error (nothing saved; the response lists the new errors, at most `WRITE_DIAGNOSTICS_PREVIEW`).
  - Errors are compared as counts per file, source and message (no line numbers), so preexisting errors and moved lines don't block. Warnings (Payanda's included) never block.
  - Pilot down, loading or no pilot baseline → decided with the Systemodel parser alone, said in the response. diagram-service down → the write goes ahead, marked "Not checked before saving".
  - `apply_edit` computes the edit (`computeEdit`), gates it, then applies it only if the file is unchanged (`expectedContent`). The web editor, AI chat and Payanda write-back are not gated here.
  - In a project linked to Payanda the Payanda checks are errors and join the gate (decision 2026-12-18), plus two rules that need the saved project: `payandaItemChanges` (an existing part's partNumber, revision or lifecycle changed, or its mark removed; matched by qualified name through the view, else by part def name; a deleted part def is fine) and new part numbers (`newPartNumbers`, numbers absent from the saved project) checked with Payanda plm: `extensions/payanda/numbers.ts` → `POST http://127.0.0.1:8090/internal/part-numbers/check` (env `PAYANDA_INTERNAL_URL`, loopback-only on Payanda's side, with a one-minute HMAC token from the shared `PAYANDA_INTERNAL_SECRET`, 3 s). `not_issued` (never given out by Payanda's `next_part_number`, which reserves each number) or `used_elsewhere` (another project's part) → refused. Payanda down or old → saved, and the note says the numbers were not checked (`payandaNumbers: {unavailable}`). A 401 (Payanda refuses the service token: a configuration error) is different: a write that adds a part number is refused and the message says what to fix; writes that add none are not affected.
- **Structural tools** (`services/structural-ops.ts`, registered in `mcp/tools.ts`, decision 2026-12-18): one structural change by name, so an agent does not rewrite a file. `add_part` (a part usage in a part def; optionally a new part def after the parent, with discipline and `@PayandaItem`), `move_part` (a usage's whole statement to another part def, also across files; refused when other statements of the old parent refer to it), `allocate_function` (`perform action u : F;`, reused when present, and `allocate u to a.b.c;`; each path step checked through part usage types), `mark_payanda_item` (adds `@PayandaItem` and optionally the discipline to an existing part def).
  - The text is edited text-level; a usage's type comes from the pilot's view (imports, short names), else by name (said in the response). Names given to a tool resolve through packages and defs, short names included; a qualified name narrows; a missing or ambiguous name is refused with similar names or the candidates; nothing is guessed.
  - Edits change only the lines needed (indentation, tabs and CRLF kept); `private import PayandaCore::*;` is added where the package cannot see it; a type is written qualified where the new place needs it.
  - Part numbers: `issuePartNumber` → Payanda `POST /internal/part-numbers/issue` (`{"user": email}`, loopback, reserves like `next_part_number`, `via = mcp`), reserved after every other check so a refused change reserves nothing. Payanda down → refused, the agent is told to call `next_part_number` and pass `partNumber`. A number reserved for a change the gate refuses is named in the response for the retry.
  - `runPlan` checks all changed files together with `checkWrites` (primary file first) and saves them with `file-ops.updateFilesContent` in one transaction (each file must still have the content the plan read, else 409) as one commit.
- **Fix hints** (`services/diagnostic-hints.ts`): known messages get `hint` and, where the edit is unambiguous, `fixes` with a `range` (1-based, apply_edit's). Covered: allocate end that is a plain `action` (→ `perform action`), unresolved reference (similar names), allocate syntax (one source, one target), `import` without visibility (→ `private import`), part typed by a non-part def. Added to `get_diagnostics`, `validate_content` and gate refusals. Every rule has a test from a real agent mistake; add new ones the same way.
  - The pilot is stricter than the editor, e.g. a plain `import X::*;` is an error there (needs `private`/`public import`).
- Pilot warm-up (`Warmup.java`): after start the pilot parses a model of its own (issues and view, not the full export) until the first real request; `PILOT_WARMUP=0` turns it off.
- Pilot index safety: removing a request's file from the pilot's shared index also drops any library entry with the same name, so every later request mis-resolves the library while `/health` still says ok. Two guards:
  - A file with syntax errors is never indexed (its error-recovered parse could export a name like `ScalarValues`).
  - A file whose top-level element has a library package's name (a copy of a library file, `package Connections`, `package UseCases`; the Examples' "Standard Libraries" copies were removed for this reason) is neither indexed nor validated; it fails with "'X' is the name of a standard library package … Rename it."
  - After each request the canary checks that 15 library packages are still indexed (`ModelExporter.CANARY_PACKAGES`); if not, `/health` turns 503 and the process exits (code 70) for PM2 to restart it.
  - `smoke.mjs` covers all three, and checks that every repo example (EN and TR, one parse per subproject folder) has no pilot errors.
- api-server `services/diagnostics-ops.ts` → diagram-service `POST /internal/diagnostics`. That endpoint is loopback-only, rejects requests carrying `X-Forwarded-For`/`X-Real-IP`, and requires `x-internal-token` when `INTERNAL_API_TOKEN` is set. Env: `DIAGRAM_SERVICE_URL` (default `http://localhost:3002`).
- Cross-file resolution: `parseSysMLText(uri, src, { externalPackages })`. Definitions in sibling files' top-level packages resolve like stdlib packages (stdlib wins on name collision). The editor does the same: on opening a file it sends the project's other files (max 200 / 8 M chars) as a `context` message on the `/diagram` WebSocket, and every later parse on that connection resolves against their packages.
- HTTPS fallback of the `/diagram` WebSocket (networks that block WebSocket upgrades, e.g. corporate proxies): after 2 attempts that never open (or don't open within 5 s), `web-client/src/services/diagram-client.ts` posts each parse to `POST /api/diagram/render` (api-server `routes/diagram.ts`, unauthenticated like the WebSocket, `RATE_LIMIT.diagram` per IP, 10 MB body) → diagram-service `POST /internal/render` (same loopback rule as `/internal/diagnostics`). Both transports share `diagram-service/src/diagram-request.ts`. Sibling files are cached server-side under a client-chosen `contextId` (LRU 100, 30 min); the server answers `{ kind: 'context-missing' }` when it lost them and the client resends. The client debounces 250 ms and keeps one request in flight. Goes through nginx's existing `/api/` route: no nginx change.
- Limits: 200 diagnostics per file (`truncated`), 15 s timeout, 200 files per project, 20 diagnostics appended to write responses. `Unknown type` is a **warning**, not an error. Metadata usages (`@X`, `#X`) are not checked.
- SysML v2 spellings the parser also accepts (the repo examples were rewritten to them; the legacy spellings still parse): `analysis def` / `verification def` and their usages without `case`, named `action x while <cond> { … }` / `action x loop { … } until …;` / `action x for v : T in c { … }`, `objective { verify R; }` (draws «verify»), `expose` in a view usage, and `render rendering x : T` (`parser/sysml-v2-forms.test.ts`).
- Satisfy self-binding: `satisfy R by X` warns when X (unqualified, or the first name of a chain) is the subject of R, its own or inherited from its requirement defs (`parser/satisfy-subject-check.ts`). KerML resolves X in the satisfy usage's inherited members first, so the subject shadows a package-level element and the satisfy binds nothing; the pilot accepts this silently. Same-named requirements with different subjects are skipped.
- `validate_content.otherFiles` lists only diagnostics the change introduces in sibling files (diffed against a second, baseline run on the saved project), plus a `preexisting` count.
- Parser name resolution: short names (`part def <'PWR-001'> Foo;`, `attribute <kg> kilogram`) are blanked out length-preserving by `stripShortNames()`, and references through them resolve. Quoted names used as types (`part p : 'My Part'`) resolve too. Block comments are blanked length-preserving (newlines kept); never shrink text before `lineCol()`, or every diagnostic after it shifts.
- ISQ/SI/Quantities tables: `src/parser/stdlib-quantities.generated.ts` is generated from the official library by `scripts/generate-quantities-stdlib.ts`. ISQ = union of the 12 ISQ* sub-packages (each also importable on its own); SI = units (long + short names) + ISQ. Regenerate when the library version changes.

## SysML v2 API (read-only)

OMG Systems Modeling API and Services 1.0 at `/api/sysml/v2` (`routes/sysml-api.ts`, `services/sysml-api.ts`). User docs: `docs/sysml-v2-api.md`.
- **Commits** (`services/sysml-commits.ts`): any file write freezes all files of the project into an immutable commit.
  - `file-ops.ts` calls `projectChanged()` (`services/project-change.ts`); `index.ts` registers `recordProjectChange`.
  - MCP / AI chat writes commit immediately and return `commitId` (MCP write tools show it). Web saves are debounced 2 s per project. Unchanged snapshots reuse the head.
  - No save is left without a commit: SIGINT/SIGTERM writes the pending web commits, and at startup and every 5 minutes `commitUnsavedProjects()` commits any project whose files differ from its head commit.
  - File contents (`sysml_blobs`) and element JSON (`sysml_element_data`) are content-addressed by sha256.
- **Parsing:** an in-process queue posts snapshots to `packages/sysml-pilot` (Java, loopback :3004, `x-internal-token`).
  - Pilot is down or loading → the commit stays `pending` and is retried (30 × 10 s). After that it becomes `failed` with `parseResult.reason = 'pilot_unavailable'`; `requeueUnavailableCommits()` (every 60 s and after any successful parse) puts those back to `pending` once pilot `/health` is `ok`. Other failures are `reason: 'pilot_error'` and final. Pending commits resume at startup.
  - REST route and MCP `sysml_api_get` share one path table: `dispatchGet()` / `getByUrl()` in `services/sysml-api.ts` (MCP: default page size 25, 1 MB cap).
  - Results go to `x-systemodel-parse` (`ok` / `partial` / `failed`; warnings keep `ok`). Files with errors are left out.
- **Standard library ids** (`services/sysml-library.ts`): commits hold only project elements. `GET …/elements/{id}` with an id not in the commit asks pilot `POST /library/elements` (`LibraryIndex.java`, ~108k elements, warmed in the background after load) and returns a summary (`@type`, names, `qualifiedName`, `isLibraryElement: true`); pilot down → 503. Library ids are the pilot's name-based UUIDv5, stable across processes for one library version (docs: `docs/sysml-v2-api.md` → Standard library elements).
- **Identity (idScheme 1):** `StableIds.java`. `@id = UUIDv5(projectUuid, "1|" + natural key)`; project @id = `UUIDv5(SYSTEMODEL_NS, "project:" + id)` (`lib/sysml-uuid.ts`). Collisions get a position suffix and a warning. `Project.sysmlIdScheme` is fixed once set.
- **Source files:** `x-systemodel-files` (list) and `x-systemodel-files/{name}` (text) under a commit, same access rule; lets a `sysml-api:read` token fetch the model text (Payanda verification CI, decision 2026-12-13).
- **Access:** listing = owned + startup-member projects; single project = `assertProjectAccess`. Auth is a JWT or `mcp_` token (`lib/request-auth.ts`, shared with `/mcp`).
- **Read-only tokens:** an `mcp_` token with `scope = 'sysml-api:read'` (`McpToken.scope`, `TOKEN_SCOPE_SYSML_API_READ`) is accepted only by the SysML v2 API (`acceptScope`); `/mcp` refuses it. A null scope is a full token, as before. Settings → MCP shows a "read-only" badge; expiry and revoke work as for any token. Used by the Payanda live-sync service (`payanda-live-sync`).
- **Pilot:** jupyter-sysml-kernel 0.63.1, unmodified. `scripts/fetch-pilot.sh` downloads it (sha256-pinned) into `lib/` (gitignored). The wrapper jar `prebuilt/sysml-pilot.jar` is committed because prod has a JRE only; rebuild with `scripts/build.sh` after editing `src/`. PM2 app `sysml-pilot`: `-Xmx768m`, `max_memory_restart 1200M` (the library index needs headroom; server has 3.8 GB).
  - `/parse` with `locate: [ids]` returns `locations` (file, character range, `metadataDefinition`, feature value ranges) instead of elements: same parse and ids as a commit. Offsets are UTF-16 indices into the content as sent (`smoke.mjs` checks CRLF and non-ASCII).

## Extensions (another platform's rules)

Payanda's rules and tools live in `packages/api-server/src/extensions/payanda/` (checks, write gate part, part numbers, structural marks, write-back, endpoints, guide). The core reaches them only through `extensions/index.ts` (rules), `extensions/mcp.ts` (guide, resources), `extensions/routes.ts`, `extensions/library.ts` (PayandaCore) and `extensions/errors.ts`. `extensions/boundary.test.ts` lists the files outside the module that may still say "payanda"; a new one fails the test.
- The write list Payanda may use is published as `sozlesme/geri-yazim/v1/turler.json` (test: equals `PAYANDA_WRITE_CONTRACT`); payanda-platform CI compares its copy, and PayandaCore, with master here.
- The modeling guide is Payanda's: `extensions/payanda/guide-source.ts` reads `GET /internal/modelleme-kilavuzu` (loopback, the internal HMAC token) at start and every 5 minutes, keeps the last good text, and falls back to `guide.ts`. `PAYANDA_GUIDE_REMOTE=off` uses the fallback only. Tool descriptions and `PAYANDA_WRITE_HINT` stay here.

## Shared PayandaCore library

PayandaCore (payanda-platform `ontoloji/PayandaCore.sysml`) is available to every project without a copy (decision 2026-12-16).
- Source copy: `packages/shared-types/payanda/PayandaCore.sysml`; `scripts/generate-payanda-core.mjs` regenerates `shared-types/src/payanda-core.generated.ts` (a test checks they match). Update both when payanda-platform changes the ontology.
- Pilot: `withPayandaCore(files)` adds it as `PayandaCore.library.sysml` (a name no user file can have) to every `/parse` (commits, diagnostics, write-back locate) when a file mentions `PayandaCore` and none declares it. Commits keep its elements (models refer to them) but not its file entry or issues; its elements are `isLibraryElement`, so Payanda skips them as packages.
- Systemodel parser: `parser/payanda-core-library.ts` makes it a built-in package for any file that mentions it; a file or sibling that declares PayandaCore wins (the PayandaCore project keeps its own file).
- MCP: server `instructions` and resource `sysml://reference/payanda` (`extensions/payanda/guide.ts`) tell clients to mark parts with `@PayandaItem` (part number from Payanda MCP `next_part_number`, `revision = "A"`, `lifecycle = draft`, never edited afterwards); `sysml://library/PayandaCore` serves the library; the tool `get_reference` (`payanda` | `syntax`) returns the same guide and syntax texts for clients that cannot read resources (Gemini web, found in the 2026-12-18 acceptance test); `list_projects` shows `payandaLinked`.
- Clients that skip instructions and resources (Gemini web wrote plain `attribute partNumber` with invented numbers, 2026-12-16): the rule is also appended to the `update_file`, `apply_edit` and `create_file` descriptions (`PAYANDA_WRITE_HINT`), and in a project that is `payandaLinked` or uses `@PayandaItem` every diagnostics result (write summaries included) carries diagnostics with source `Payanda` (`extensions/payanda/checks.ts`; rules about the text as written are text-level with comments blanked; the board-component rule, the part changes and the skip warnings resolve names through the pilot's view of the candidate, `services/view-model.ts`, and fall back to text without it): a plain `partNumber` attribute, `@PayandaItem` without `partNumber`, a malformed part number (`[A-Z0-9-]{3,40}`), a part number used twice in the project (message names files, no line numbers, so the gate can diff it), an untyped part usage in a `@PayandaItem` part def, and a board component (unspecialized part def used in a part def that reaches `ElektronikKart`) used in another `@PayandaItem` part def (Muhlis's choice 2026-12-18: parts with a discipline, e.g. a mechanical screw, may sit in several places). They are errors in a `payandaLinked` project (refused by the write gate) and warnings elsewhere. With the view, what Payanda's reader would skip is also reported, always as warnings (`PAYANDA_SKIP_RULES`; each reason in `sozlesme/gorunum/v1/kullananlar/payanda.json` `atlama_nedenleri` needs a rule, pinned by `view-rules.test.ts`).

## Engineering view (read by Payanda)

`GET /api/gorunum/v1/projects/:proje/commits/:commit|head` (`routes/gorunum.ts`, `services/engineering-view.ts`; docs: `docs/gorunum-api.md`; contract `sozlesme/gorunum/v1`).
- The pilot's `/parse` with `view: true | {projectId, commitId}` (`ViewExporter.java`) returns definitions, usages, relations, verifications, evidence and `unmapped` (what it could not represent); the response is cut to the schema and carries the parse verdict as `parse`. v1 is additive only; a field a consumer reads (`sozlesme/gorunum/v1/kullananlar/`) cannot leave the schema (test).
- Write gate warning (plan step 4, `services/view-warnings.ts`): `pilotIssues(files, {view: true})` asks for the view in the same call as the issues; constructs in `unmapped` that the saved project does not have (counted per kind, reason, owner, name; the saved project's side comes from the stored view of the newest commit when that commit holds exactly the saved files (`storedUnmappedFor`), else from one more pilot call, else the note says the comparison could not be made) become warnings with source "Görünüm" in `gateNote` of a saved write, and `get_diagnostics` / `validate_content` list a file's unmapped constructs as warnings. Never blocks; never silent. The implicit `ConjugatedPortDefinition` is not reported.
- Behavior (plan step 5, additive to v1): `partDefinitions[].flows` (the part definition's `exhibit state` / `perform action` usages with content as text; `FlowReader.java`, the port of Payanda's `davranis.py`, pinned by the golden models) and `actions[].actionDefinition`. A stored view without `flows` (made before this) is made again on the next request (`hasCurrentFormat`).
- A view does not use the commit parse queue and is kept per commit. In the pilot `PARSE_GATE` lets views and library lookups go before waiting full exports.

## Event stream (/events/v1)

`GET /events/v1?imlec=&adet=&bekle=` (`routes/events.ts`, `services/events.ts`; contract `sozlesme/olaylar/v1`, envelope from `mhlscvk/platform-protokolu`). Events `model.commit`, `model.gorunum-hazir`, `proje.erisim-degisti` carry project and commit ids only. The table `platform_events` is written by **database triggers** (migration `20261224180000_add_platform_events`), so an event is in the transaction of the change whichever code made it; a new way to change access needs a trigger, not app code. Readers only get events of transactions older than every running one (`xid` < snapshot xmin), so nothing appears behind a cursor. Kept 30 days; an older cursor is 410. `sysml-api:read` tokens may read it. `EVENTS_API=off` closes the endpoint. nginx on systemodel.com needs `location /events/` to the api-server (3003).

## Payanda metadata write-back

`POST /api/payanda/v1/projects/:projectId/metadata` (`extensions/payanda/routes.ts`, `extensions/payanda/writeback.ts`; docs: `docs/payanda-writeback.md`). Payanda plm writes the Item revision/lifecycle it owns back into `@PayandaItem`.
- **Token:** only an `mcp_` token with scope `payanda:metadata-write` (`TOKEN_SCOPE_PAYANDA_METADATA_WRITE`); a JWT or full token gets 403, and `/mcp` and the SysML v2 API refuse this scope. Issued on the server with `prisma/scoped-token.ts` (token on stdin, never printed); Settings → MCP shows a "Payanda metadata write only" badge.
- **Payanda service identity (H8, `services/service-identity.ts`):** a confidential OAuth client (`kind = 'service'`, `prisma/oauth-client.ts service <id> <name> ["scopes"]`, secret on stdin) gets a 30-minute token for one scope from `POST /api/oauth/token` with `grant_type=client_credentials`. It acts as the passwordless user `payanda@servis.invalid`, which reads only projects linked to Payanda (read-only) and writes only what the write-back allows. Accepted only where `acceptScope` names the scope; MCP and session routes refuse it. Personal `mcp_` tokens keep working.
- **One contract:** everything Payanda may write is one table, `PAYANDA_WRITE_CONTRACT` (`config/constants.ts`), whose kinds are the kinds of Payanda's single write queue in the same words (`item`, `envelope`, `assembly_add`, `production`, `evidence`, `computed`, `verification`; payanda-platform `model_writeback.CONTRACT`). The three lists below are derived from it; `config/payanda-contract.test.ts` pins them, so add or change a rule in the contract only, with a decision, and update that test.
- **Allowlist:** `PAYANDA_METADATA_ALLOWLIST` (derived, `config/constants.ts`): `PayandaCore::PayandaItem` `revision` (pattern) and `lifecycle` (`LifecycleState` literal); `PayandaCore::Evidence` verdict fields; `PayandaCore::ProductionRef` `builtRevision`, `unitsBuilt`, `openWorkOrders` (decision 2026-12-13, existing usages only); `PayandaCore::ValueSource` `sourceRef`, `recordedAt`, only where `source` is already `computed` (C2, 2026-12-13). `PAYANDA_ATTRIBUTE_ALLOWLIST`: in `@PayandaItem` part defs only, the existing values of `envelopeLength/Width/Height` (`<number> [mm|cm|m]`; decision 2026-12-10, same token, for Payanda's envelope ECO) and of any `…Computed` attribute (a number, same unit as in the model, no conversion; C2, 2026-12-13, values from the customer's CI). `PAYANDA_ADD_PART` (decision 2026-12-11, same token, for Payanda's assembly ECO): `addPart` inserts one `part usage[n] : Type;` into a `@PayandaItem` part def; the type is an existing `@PayandaItem` part def (by @id) or a new part def Systemodel writes after the parent from checked fields (`@PayandaItem`, envelope, material). Existing text is never changed. `PAYANDA_VERIFICATION` (decision 2026-12-16, same token, for test cases from system2product's Koştur page; `extensions/payanda/verification.ts`): a `verification def <'SHORT'> Name` rewritten (or created after the file's last verification usage, subject = a `@PayandaItem` part def) in one shape: doc, subject, objective with `verify` lines and simple `require constraint { target.attr <op> value }` criteria; a def holding anything else is refused.
- **How:** the pilot locates the MetadataUsage `@id`s (`locate`); only the fields' value ranges are replaced, so the rest of the file is byte-identical. With `baseCommit`, the element's text must equal its text in that commit (else 409). A new error (Systemodel parser or pilot) anywhere → 422. One transaction (fails if a file changed meanwhile), one commit: `source = payanda-writeback`, author = token owner, description = request `message`. Projects linked to Payanda (`payandaLinked`, not system projects) or the token owner's personal (USER) projects (decision 2026-12-16; MCP writes stay owner-only).

## Security Highlights

- CSRF via Content-Type enforcement (exempts /mcp, allows DELETE with no body)
- Rate limiting: 6 tiers (auth, register, api, aiChat, mcp, bugReport)
- File naming: `.sysml` extension enforced server-side via `normalizeSysMLFileName()`, all extensions stripped and `.sysml` appended
- File size: 10MB max, file names sanitized, search bounded (100 files, 50 results, 200-char lines)
- Admin visibility: admins no longer see other users' personal projects in normal listing (fixed data leak); cross-user visibility only via Settings → Admin
- MCP sessions (`routes/mcp.ts`, constants `MCP_*SESSION*`): max 20/user, 500 total. At the per-user cap the least recently used **idle** session is evicted, never one answering a call (Gemini web opens new sessions while it keeps using an older one; the old oldest-first eviction cut its `update_file` mid-call, 2026-12-16). Idle sessions close after 2 h, any idle session after 24 h. A request on an unknown session id (api restart, deploy, idle close) is served by a one-shot stateless transport instead of 404, so clients need no re-initialize; GET on an unknown id answers 405 (no notification stream), DELETE 404. The router parses JSON itself (`MCP_MAX_BODY` 25 MB) to tell initialize from other calls.
- Error middleware: never leaks internal details (Prisma, stack traces)
- Element locks: TOCTOU prevention via unique constraint catch (P2002), file-to-project validation
- Element name sanitization: control characters stripped, length enforced (max 500)
- Notification spam prevention: 5-minute cooldown dedup per requester/element/holder
- Self-notification prevention: cannot request lock on element you hold
- Notification access control: project membership verified before sending lock request
- Startup ID race condition: retry loop with P2002 catch for concurrent creates
- Audit log queries capped (100 entries max) to prevent resource exhaustion

## Monitoring

All backend services expose `/health` (liveness) and `/ready` (readiness) endpoints — no auth, no rate limit:
- **api-server**: `/health`, `/ready` (checks PostgreSQL via `SELECT 1`)
- **diagram-service**: `/health`, `/ready` (checks parser self-test)
- **lsp-server**: `/health`, `/ready` (checks HTTP server availability)
- Health routes defined in `api-server/src/routes/health.ts`, inline in `diagram-service/src/index.ts` and `lsp-server/src/index.ts`
- External monitoring via UptimeRobot (free tier, 5-min interval, email alerts)
- Setup docs: `docs/monitoring-setup.md`

## Testing

**Total: 1360 tests** (2026-12-05): api-server **478** (33 files), diagram-service **736** (28 files), web-client **146** (15 files). All passing. CI runs all three on every PR (`scripts/dev-setup.sh --check`). The per-suite lists below come from an older baseline and were not re-derived; trust these totals.

- `api-server`: 478 tests across 33 files
  - `ai/encryption.test.ts` (14): AES-256-GCM encrypt/decrypt, tampering, key masking
  - `ai/tools.test.ts` (17): tool execution, access control, size limits, least-privilege enforcement
  - `ai/providers.test.ts` (5): tool schema validation, least-privilege tool exclusion
  - `middleware/auth.test.ts` (12): JWT validation, expired tokens, role checks
  - `middleware/error.test.ts` (4): Zod errors, AppError, info leakage prevention
  - `middleware/csrf.test.ts` (13): Content-Type enforcement for all methods
  - `lib/id-generator.test.ts` (16): display ID formats, uniqueness, truncation, ambiguous char exclusion
  - `services/startup-ops.test.ts` (23): startup CRUD, member management, role-based access, slug conflicts
  - `services/element-lock-ops.test.ts` (18): check-out/check-in, force check-in, TOCTOU (P2002), file-project validation, element name sanitization, audit logging
  - `services/notification-ops.test.ts` (15): create/list/read notifications, self-notification prevention, cooldown dedup, project access check, unread count
  - `routes/startups-invitations.test.ts` (10): invitation CRUD, email-based invitations, role assignment, duplicate prevention, revocation
  - `services/file-ops.test.ts` (95): file CRUD, .sysml normalization (16 cases), sanitization, SysML package helpers, content size limits, applyEdit, search, MCP events, least-privilege source guards (mcp/ai_chat blocked from create/delete)
  - `lib/auth-helpers.test.ts` (19): isAdmin, assertProjectAccess (system/USER/STARTUP), assertWriteAccess
  - `routes/admin.test.ts` (9): admin user listing, user project listing, scope verification, authorization guards
  - `mcp/events.test.ts` (6): file change event emission
  - `routes/files.test.ts` (8): file CRUD access control, SSE token format, move file dual-access check
  - `routes/health.test.ts` (3): liveness response format, readiness DB ok/fail scenarios
  - `routes/auth.test.ts` (10): registration security (disposable domains, timing-safe login), password reset token validation, JWT format, safe user object
  - `routes/ai-keys.test.ts` (8): key encryption, masking, provider validation, upsert pattern, schema validation
  - `routes/mcp-tokens.test.ts` (11): token masking, limit enforcement, format, expiration, soft delete, user scoping, schema validation
- `web-client`: 146 tests across 15 files
  - Theme store (4), recent files (13), sysml helpers (22), cursor fix (6), line diff (13)
  - `edgeLabelPlacement.test.ts` (23): candidate-based placement, collision avoidance, obstacles, direction helpers
  - `resolveEdgeLabelOverlaps.test.ts` (14): overlap detection, group resolution, determinism
  - `Diagram/DiagramViewer.data-node-id.test.tsx` (2): data-node-id ↔ model.children node id parity (Slice 3a W1 backfill)
  - `Diagram/bug-render-01.test.tsx` (2): model A→B switch reconciliation repro — no stale A entry-action node persists (settled + rapid switch); clean-reconciliation baseline guard (Slice 3b W5)
  - `Diagram/pseudo-initial.test.tsx` (3): D-FILTER-01 revoked (Slice 5) — startnode-cssClass node renders with data-node-id; 2 sub-state pseudo-initials; lone startnode (frontend does not orphan-prune)
- `diagram-service`: 736 tests across 28 files
  - Parser: 6 suites (391 tests) — core parser, state, new features, robustness, security, OMG vehicle model
  - Transformer: 5 suites (124 tests) — BDD core, state, new features, robustness, audit
  - View filters (59), WebSocket server (17), ELK layout (7)

Run tests:
```bash
pnpm --filter @systemodel/api-server test
pnpm --filter @systemodel/diagram-service test
pnpm --filter @systemodel/web-client test
```

## Frontend

- React 18 + Vite + TypeScript
- Zustand stores: auth, theme, ai-settings, recent-files (all isolated, no cross-store deps)
- Services: api-client (REST), ai-client (SSE streaming), diagram-client (WebSocket, HTTPS fallback), lsp-client (WebSocket with reconnect)
- Pages: LoginPage, ProjectsPage, EditorPage, SettingsPage, TrainingPage
- ErrorBoundary wraps entire app

## Diagram Layout

- ELK layered algorithm for all views (DOWN direction for behavioral/flow containers)
- **Action flow fix**: Succession edges (`first X then Y`) now drive layout ordering in ALL containers, not just behavioral kinds. Packages with actions render in correct topological order.
- Flow edges get `elk.layered.priority.direction: 10` to override generic positioning
- View-specific spacing: AFV uses 40px node / 50px layer, GV uses 30px / 40px
- Containers with flow edges automatically get behavioral spacing and edge inclusion

## Branch History

Default branch `master` (protected). History lives in git and in the merged PRs at https://github.com/mhlscvk/mbse-tool/pulls.

## Deployment

Production at systemodel.com on Hetzner VPS:
```
Nginx (80/443, SSL) → api-server (3003) + diagram-service (3002) + lsp-server (3001) + static SPA
```
PM2 manages services. Always use `pm2 start ecosystem.config.cjs` (not `pm2 restart all`) to ensure correct `cwd` for dotenv.

### CI/CD (GitHub Actions)
- **Flow:** work on a branch → PR to `master` → CI green → the PR's author (Claude) merges → automatic deploy. `master` is protected: no direct or force push, PR required, the `test`, `build` and `pilot` checks must pass (admins included).
- **`.github/workflows/ci.yml`:**
  - `test`: tsc `--noEmit` for api, diagram, lsp and web, plus the tests of api, diagram and web.
  - `build`: every package as production builds it.
  - `pilot`: fetches the pinned pilot, compiles the wrapper, runs `smoke.mjs`.
  - `deploy`: runs only on pushes to master, in the `production` environment.
- **Deploy:** the job SSHes as a key restricted with `command="/usr/local/sbin/systemodel-deploy",restrict` (source: `scripts/ci/systemodel-deploy`; reinstall it by hand after editing). That wrapper validates `deploy|rollback <sha>` / `status`, takes a lock, checks the commit is on master, and runs `scripts/ci/server-deploy.sh` from origin/master.
- **`server-deploy.sh`:**
  - Rebuilds and reloads only what changed (install, prisma, packages, web build-and-swap that keeps old chunks for 14 days, pilot).
  - Then health: `/ready` plus `scripts/health-check.sh`.
  - On failure it moves back to the previous commit, rebuilds, rechecks, and the job ends red.
  - Log: `/var/log/systemodel-deploy.log`.
- **Manual rollback:** Actions → **Rollback** → a master commit sha.
- **Migrations go forward only:** a rollback keeps the schema. Migrations must be additive, so the previous code still runs on the new schema.
- **Secrets** (environment `production`, master only): `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_HOST`. Server secrets stay in the packages' `.env` files.

## New API Endpoints (from startup/lock feature)

### Startups
- `GET /api/startups` — List user's startups (admins see all)
- `POST /api/startups` — Create startup (admin only)
- `GET /api/startups/:id` — Get startup details
- `PATCH /api/startups/:id` — Update startup
- `DELETE /api/startups/:id` — Delete startup (admin only)
- `GET /api/startups/:id/members` — List members
- `POST /api/startups/:id/members` — Add member
- `PATCH /api/startups/:id/members/:userId` — Update role
- `DELETE /api/startups/:id/members/:userId` — Remove member

### Element Locks
- `GET /api/projects/:projectId/element-locks/files/:fileId/locks` — List file locks
- `GET /api/projects/:projectId/element-locks/files/:fileId/locks/:elementName` — Get lock status
- `POST /api/projects/:projectId/element-locks/files/:fileId/locks` — Check out element
- `DELETE /api/projects/:projectId/element-locks/files/:fileId/locks/:elementName` — Check in element
- `DELETE /api/projects/:projectId/element-locks/files/:fileId/locks/:elementName/force` — Force check-in (admin)
- `GET /api/projects/:projectId/element-locks/audit-log` — Get audit log

### Notifications
- `GET /api/notifications` — List notifications
- `GET /api/notifications/unread-count` — Get unread count
- `POST /api/notifications` — Send lock request
- `PATCH /api/notifications/:id/read` — Mark as read
- `POST /api/notifications/mark-all-read` — Mark all as read

### Admin (read-only cross-user visibility)
- `POST /api/admin/sync-examples` — Re-import system examples from disk
- `GET /api/admin/users` — List all users (safe fields only, no passwords)
- `GET /api/admin/users/:userId/projects` — List user's personal projects
- `GET /api/admin/projects/:projectId/files` — List files in any project
- `GET /api/admin/files/:fileId` — Read a single file's content

### File Naming
- All files enforced to end with `.sysml` via `normalizeSysMLFileName()` in `services/file-ops.ts`
- Backend strips all extensions, appends `.sysml` — never trusts frontend
- On rename, root `package` declaration in file content is updated to match new name
- SysML identifiers with spaces/special chars are auto-quoted: `package 'Cruise Control' {}`

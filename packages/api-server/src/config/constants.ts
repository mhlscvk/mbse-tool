// ── File & Content Limits ────────────────────────────────────────────────────
export const MAX_FILE_BYTES = 10 * 1024 * 1024;          // 10 MB
export const MAX_FILE_NAME_LENGTH = 255;
export const MAX_SEARCH_QUERY_LENGTH = 500;
export const MAX_SEARCH_RESULTS = 50;
export const MAX_SEARCH_FILES = 100;
export const MAX_LINE_PREVIEW_LENGTH = 200;

// ── Diagnostics (MCP get_diagnostics / validate_content) ─────────────────────
export const MAX_DIAGNOSTICS = 200;                       // per file; beyond → truncated: true
export const WRITE_DIAGNOSTICS_PREVIEW = 20;              // appended to update_file / apply_edit / create_file
export const DIAGNOSTICS_TIMEOUT_MS = 15_000;
export const PILOT_DIAGNOSTICS_TIMEOUT_MS = 20_000;   // sysml-pilot issues for get_diagnostics / validate_content (waits behind a running commit parse)
export const MAX_DIAGNOSTICS_PROJECT_FILES = 200;         // files resolved together per request
export const MAX_VALIDATE_OVERRIDES = 20;                 // extra in-memory file substitutions per validate_content
// Payanda's service identity (H8, services/service-identity.ts).
export const PAYANDA_SERVICE_EMAIL = 'payanda@servis.invalid';   // .invalid: no mail reaches it
export const SERVICE_TOKEN_PREFIX = 'smo_sv_';
export const SERVICE_TOKEN_TTL_S = 30 * 60;
export const SERVICE_RESOURCE = 'service:payanda';
export const INTERNAL_TOKEN_TTL_S = 60;                          // Systemodel → Payanda loopback calls

// Payanda part-number check before an MCP write (services/payanda-numbers.ts): Payanda plm's loopback endpoint.
export const PAYANDA_INTERNAL_URL_DEFAULT = 'http://127.0.0.1:8090'; // env PAYANDA_INTERNAL_URL
export const PAYANDA_NUMBERS_TIMEOUT_MS = 3_000;
export const PAYANDA_NUMBERS_MAX = 200;                    // numbers per request (Payanda's part_numbers.MAX_CHECK)

// ── Diagram HTTPS fallback (/api/diagram/render, when WebSocket is blocked) ──
export const DIAGRAM_RENDER_TIMEOUT_MS = 30_000;
export const DIAGRAM_RENDER_MAX_BODY = '10mb';             // same as the /diagram WebSocket's maxPayload

// ── AI Limits ────────────────────────────────────────────────────────────────
export const MAX_TOOL_ROUNDS = 10;
export const MAX_FREE_TIER_TOOL_ROUNDS = 3;
export const MAX_CONTEXT_LINES = 500;

// ── Auth ─────────────────────────────────────────────────────────────────────
export const BCRYPT_ROUNDS = 12;
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;  // 24 hours
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;         // 1 hour

// ── Rate Limiting ────────────────────────────────────────────────────────────
export const RATE_LIMIT = {
  auth:     { windowMs: 15 * 60 * 1000, max: 10 },
  register: { windowMs: 60 * 60 * 1000, max: 5 },
  api:      { windowMs: 60 * 1000,      max: 100 },   // per IP: requests without a valid token
  // The screens, per signed-in user. Opening a file asks 9 requests, twice that under the dev server's StrictMode;
  // ten files a minute with the projects page in between is about 250 there and 125 in production.
  apiUser:  { windowMs: 60 * 1000,      max: 300 },
  // Other platforms' reads, per user. Payanda's sync asks 2 requests per linked project every 30 s (up to 51
  // projects: 204 a minute) plus 6 long event reads; the rest is room for reading changed models.
  platform: { windowMs: 60 * 1000,      max: 300 },
  aiChat:   { windowMs: 60 * 1000,      max: 20 },
  mcp:      { windowMs: 60 * 1000,      max: 200 },
  bugReport: { windowMs: 60 * 60 * 1000, max: 10 },
  diagram:  { windowMs: 60 * 1000,      max: 240 },   // per IP; the client debounces and keeps one request in flight
} as const;

/** How long a stored token's user is remembered when counting requests (middleware/rate-limit.ts). */
export const RATE_LIMIT_CALLER_CACHE_MS = 60 * 1000;
export const RATE_LIMIT_CALLER_CACHE_MAX = 5000;

/** Sibling files the editor hands to the diagram service (its message cap is 10 MB). */
export const DIAGRAM_CONTEXT_MAX_FILES = 200;
export const DIAGRAM_CONTEXT_MAX_BYTES = 8_000_000;

// ── Project ──────────────────────────────────────────────────────────────────
export const MAX_PROJECT_DEPTH = 2;

// ── Project sharing (services/project-share-ops.ts) ─────────────────────────
export const MAX_SHARES_PER_PROJECT = 50;                       // pending + accepted
export const MAX_SHARE_INVITES_PER_DAY = 30;                    // per inviter, rolling 24 h
export const SHARE_INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;    // pending invitation expires after 30 days

// ── Bug Reports ─────────────────────────────────────────────────────────────
export const MAX_BUG_SCREENSHOT_BYTES = 5 * 1024 * 1024;  // 5 MB
export const MAX_BUG_REPORTS_PER_HOUR = 5;

// ── Email Domain Blocking ───────────────────────────────────────────────────
// Disposable/throwaway email domains — block registration from these
export const BLOCKED_EMAIL_DOMAINS = new Set([
  // Single-letter/ultra-short domains (common throwaway pattern)
  'g.com', 'x.com', 'a.com', 'b.com', 'e.com', 'i.com', 'o.com', 'q.com', 'r.com', 't.com', 'z.com',
  // Well-known disposable email services
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.de', 'tempmail.com', 'temp-mail.org',
  'throwaway.email', 'fakeinbox.com', 'sharklasers.com', 'guerrillamailblock.com',
  'grr.la', 'dispostable.com', 'yopmail.com', 'trashmail.com', 'trashmail.me',
  'mailnesia.com', 'maildrop.cc', 'discard.email', 'mailcatch.com',
  'tempail.com', 'tempr.email', 'temp-mail.io', '10minutemail.com',
  'minutemail.com', 'emailondeck.com', 'getnada.com', 'mohmal.com',
  'burnermail.io', 'inboxbear.com', 'spamgourmet.com',
]);

// Minimum domain length (e.g., reject "x.co" but allow "gmail.com")
export const MIN_EMAIL_DOMAIN_LENGTH = 4;

// ── Element Locks ───────────────────────────────────────────────────────────
export const MAX_ELEMENT_NAME_LENGTH = 500;
export const MAX_NOTIFICATIONS_PER_QUERY = 50;
export const MAX_AUDIT_LOG_PER_QUERY = 100;

// ── SysML v2 API (Systems Modeling API and Services 1.0, read-only) ─────────
/** Web-editor saves within this window become one commit; MCP/AI writes commit immediately. */
export const SYSML_COMMIT_DEBOUNCE_MS = 2000;
/** How often projects whose saved files are not in their head commit get one. */
export const SYSML_COMMIT_SWEEP_MS = 5 * 60_000;
/** The periodic sweep leaves a project alone this long after a save: the save's own commit is on its way. */
export const SYSML_COMMIT_SWEEP_MIN_AGE_MS = 60_000;
/** Projects one sweep commits at most: each commit is a full parse in the pilot, so a large backlog is spread out. */
export const SYSML_COMMIT_SWEEP_BATCH = 10;
// ── Event stream (/events/v1, services/events.ts) ───────────────────────────
/** Events kept this long; a cursor issued before that is refused ("start again"). */
export const EVENTS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const EVENTS_PAGE_DEFAULT = 100;
export const EVENTS_PAGE_MAX = 500;
/** Longest a request may wait for an event (`bekle`), and how often the log is looked at meanwhile. */
export const EVENTS_WAIT_MAX_MS = 25_000;
export const EVENTS_WAIT_POLL_MS = 1_000;
export const EVENTS_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
/**
 * Revision of what the pilot's view reads and reports (ViewExporter.java). Stored with each commit view: a view
 * made by another revision is not compared against, or constructs a new rule finds would look newly written.
 * Raise it with every change to ViewExporter.java (engineering-view.test.ts pins the file).
 */
export const VIEW_EXPORTER_REVISION = 7;
/** The revision that gave action nodes their condition, branches, loop body and assignments, left out assignments that depend on a condition and gave the steps of an entry, do, exit or effect that has some (FlowReader.java). */
export const VIEW_FLOW_BLOCKS_REVISION = 7;
/** Time given to write pending commits at shutdown (PM2 kills after 1.6 s). */
export const SYSML_COMMIT_FLUSH_TIMEOUT_MS = 1_200;
/** sysml-pilot parse request timeout. */
export const SYSML_PILOT_TIMEOUT_MS = 180_000;
/** Retries while the pilot is down or still loading its library (every 10 s). */
export const SYSML_PILOT_RETRY_MS = 10_000;
export const SYSML_PILOT_MAX_RETRIES = 30;
/**
 * How often to check whether the pilot is back, so commits that failed only
 * because it was unavailable are parsed again.
 */
export const SYSML_PILOT_RECOVERY_CHECK_MS = 60_000;
/**
 * Engineering view (sozlesme/gorunum/v1): request timeout. A view goes before waiting exports in the
 * pilot but still waits for the one that is running (up to SYSML_PILOT_TIMEOUT_MS).
 */
export const SYSML_VIEW_TIMEOUT_MS = 200_000;
/** Views kept in memory on top of the database (a commit never changes). */
export const SYSML_VIEW_CACHE_MAX = 16;
/** A request for a view that is not stored yet waits this long for the pilot, then gets 503 with Retry-After. */
export const SYSML_VIEW_WAIT_MS = 5_000;
export const SYSML_VIEW_RETRY_AFTER_S = 3;
/** Element endpoints wait this long for a pending commit to finish parsing. */
export const SYSML_PARSE_WAIT_MS = 20_000;
export const SYSML_PAGE_SIZE_DEFAULT = 100;
export const SYSML_PAGE_SIZE_MAX = 1000;
/** MCP sysml_api_get: default page size when the path gives none (element JSON is large). */
export const MCP_SYSML_API_DEFAULT_PAGE_SIZE = 25;
/** MCP sysml_api_get: larger responses are refused with a hint to use a smaller page[size]. */
export const MCP_SYSML_API_MAX_CHARS = 1_000_000;

/**
 * MCP Streamable HTTP sessions (routes/mcp.ts). Some clients (Gemini web) open a new
 * session often and keep using an older one, so the per-user cap evicts the least
 * recently used idle session, never one serving a request.
 */
export const MCP_MAX_SESSIONS_PER_USER = 20;
export const MCP_MAX_TOTAL_SESSIONS = 500;
/** An idle session is closed after this long without a request. */
export const MCP_SESSION_IDLE_TTL_MS = 2 * 60 * 60 * 1000;
/** Hard cap on a session's age (closed only while idle). */
export const MCP_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const MCP_SESSION_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
/** POST /mcp body limit: update_file takes up to 10 MB of content, JSON-escaped. */
export const MCP_MAX_BODY = '25mb';
/** Identity rule version written to projects and commits (see packages/sysml-pilot StableIds). */
export const SYSML_ID_SCHEME = 1;
/** Standard library lookups (GET elements/{id} for library ids): pilot timeout and cache size. */
export const SYSML_LIBRARY_LOOKUP_TIMEOUT_MS = 20_000;
export const SYSML_LIBRARY_CACHE_MAX = 10_000;

// ── OAuth 2.0 for remote MCP clients (claude.ai custom connector) ───────────
/** Access tokens live 1 hour; Claude refreshes ~5 minutes before expiry. */
export const OAUTH_ACCESS_TOKEN_TTL_S = 60 * 60;
/** Refresh tokens live 30 days and rotate on every use. */
export const OAUTH_REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60;
/** An /authorize request must be approved on the consent page within this window. */
export const OAUTH_AUTH_REQUEST_TTL_MS = 10 * 60 * 1000;
/** Authorization codes are single-use and short-lived. */
export const OAUTH_CODE_TTL_MS = 60 * 1000;
/** `mcp` = the MCP tools; `offline_access` is advertised so clients ask for refresh tokens. */
export const OAUTH_SCOPES = ['mcp', 'offline_access'] as const;
/**
 * Scopes of a sign-in client (`OAuthClient.kind = 'signin'`, e.g. payanda-plm).
 * Its tokens are bound to the userinfo resource: they read the user's id
 * (`openid`), name (`profile`) and email (`email`) and nothing else.
 */
export const OAUTH_SIGNIN_SCOPES = ['openid', 'profile', 'email'] as const;
/** Sign-in clients get an access token only (no refresh token), valid this long. */
export const OAUTH_SIGNIN_ACCESS_TOKEN_TTL_S = 5 * 60;
/**
 * Redirect URIs a dynamically registered client may use: claude.ai (web, desktop,
 * mobile) exactly, plus http loopback on any port (Claude Code, RFC 8252).
 */
export const OAUTH_ALLOWED_REDIRECT_URIS = ['https://claude.ai/api/mcp/auth_callback'];
/**
 * Redirect URIs allowed by prefix: an https origin plus a path prefix, followed by
 * [A-Za-z0-9_-] only and nothing else (no extra segment, query, fragment, port or
 * userinfo). Gemini (gemini.google.com custom MCP connector) gives each user and
 * server its own callback, https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-<id>.
 * The prefix keeps the user_bound_custom-mcp- form only: Google's relay forwards any
 * /r/<id> to the Google Cloud project of that id, and project ids have no underscore.
 */
export const OAUTH_ALLOWED_REDIRECT_PREFIXES = [
  { origin: 'https://oauth-redirect.googleusercontent.com', pathPrefix: '/r/user_bound_custom-mcp-' },
] as const;
/** Most redirect URIs a dynamic registration may list (Gemini sends several). */
export const OAUTH_MAX_REDIRECT_URIS = 10;
export const OAUTH_LOOPBACK_HOSTS = ['localhost', '127.0.0.1'];
export const OAUTH_MAX_CLIENT_NAME = 200;
/** Expired requests and tokens are deleted this long after expiry. */
export const OAUTH_CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000;
export const OAUTH_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

// ─── Token scopes ───────────────────────────────────────────────────────────
/** An mcp_ token with this scope reads the SysML v2 API only (no MCP, no writes). */
export const TOKEN_SCOPE_SYSML_API_READ = 'sysml-api:read';
export const MCP_TOKEN_SCOPES = [TOKEN_SCOPE_SYSML_API_READ] as const;
/**
 * An mcp_ token with this scope may only call the Payanda metadata write-back
 * endpoint (`POST /api/payanda/v1/projects/:id/metadata`): it changes allowlisted
 * metadata values in the caller's own personal projects and nothing else. Issued on
 * the server only (`prisma/scoped-token.ts`), not from Settings.
 */
export const TOKEN_SCOPE_PAYANDA_METADATA_WRITE = 'payanda:metadata-write';

// ─── Payanda metadata write-back (extensions/payanda/writeback.ts) ───────────
/** What a written metadata field may be. */
export type PayandaFieldRule = { kind: 'string'; pattern: RegExp } | { kind: 'natural' }
  | { kind: 'enum'; enumName: string; literals: readonly string[] };
/** A metadata definition write-back may edit: only these fields of existing usages are ever touched. */
export interface PayandaMetadataRule {
  definition: string;
  fields: Record<string, PayandaFieldRule>;
  /** The usage must already have this enumeration value (not written; checked before any edit). */
  requires?: { field: string; literal: string };
}

const PAYANDA_REVISION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const PAYANDA_RUN_REF = /^pyd:payanda:Run:[0-9A-Z]{26}$/;
const PAYANDA_UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const PAYANDA_ENVELOPE = ['envelopeLength', 'envelopeWidth', 'envelopeHeight'] as const;
const PAYANDA_LENGTH_VALUE = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})? \[(?:mm|cm|m)\]$/;

/**
 * The one contract for everything Payanda may write into a model (architecture assessment rec 4,
 * 2026-12-15). Its kinds are the kinds of Payanda's single write queue (`model_writeback.CONTRACT` in
 * payanda-platform), in the same words: one request edit belongs to exactly one kind, and nothing outside
 * this table is ever written. Every rule is the same one that was allowlisted before (decisions
 * 2026-12-10, -11, -13); the three views below are derived from it and are what the code checks.
 *
 * - `owner`: attribute edits and `addPart` only touch part defs whose text carries `@PayandaItem`.
 * - `metadata`: the definitions (by the name a request uses) whose existing usages' fields may change.
 * - `attributes`: existing attribute values of those part defs, by fixed names or by a name pattern.
 * - `addPart`: one new part usage (and, optionally, a new part def written by Systemodel itself).
 */
export interface PayandaVerificationRule {
  shortName: RegExp; name: RegExp; reference: RegExp; criterionValue: RegExp;
  operators: readonly string[]; maxVerifies: number; maxCriteria: number; maxDoc: number;
}
export const PAYANDA_WRITE_CONTRACT = {
  owner: /@\s*(?:PayandaCore::)?PayandaItem\b/,
  kinds: {
    // plm → model: revision and lifecycle of an Item.
    item: {
      metadata: {
        PayandaItem: {
          definition: 'PayandaCore::PayandaItem',
          fields: {
            revision: { kind: 'string', pattern: PAYANDA_REVISION },
            lifecycle: { kind: 'enum', enumName: 'LifecycleState', literals: ['draft', 'inReview', 'released', 'obsolete'] },
          },
        },
      },
    },
    // An approved envelope ECO (decision 2026-12-10): the existing `attribute <name> … = <number> [<unit>];`.
    envelope: {
      attributes: { names: PAYANDA_ENVELOPE, value: PAYANDA_LENGTH_VALUE },
    },
    // An approved assembly ECO (decision 2026-12-11): one `part name[n] : Type;` inside a `@PayandaItem` part
    // def; the type is an existing `@PayandaItem` part def or a new one Systemodel writes after the parent from
    // checked fields only. Existing text is never changed.
    assembly_add: {
      addPart: {
        name: /^[A-Za-z][A-Za-z0-9_]{0,59}$/,
        partNumber: /^[A-Z0-9][A-Z0-9-]{2,39}$/,
        material: /^[^"\\\r\n]{1,60}$/,
        maxMultiplicity: 100,
        envelope: PAYANDA_ENVELOPE,
      },
    },
    // The üretim app (decision 2026-12-13): an existing `@ProductionRef { … }`.
    production: {
      metadata: {
        ProductionRef: {
          definition: 'PayandaCore::ProductionRef',
          fields: {
            builtRevision: { kind: 'string', pattern: PAYANDA_REVISION },
            unitsBuilt: { kind: 'natural' },
            openWorkOrders: { kind: 'natural' },
          },
        },
      },
    },
    // The doğrulama app (decision 2026-12-13): the verdict of a customer-CI adapter run in an existing
    // `@Evidence { … }`. `error` is not evidence, so it is not a literal here.
    evidence: {
      metadata: {
        Evidence: {
          definition: 'PayandaCore::Evidence',
          fields: {
            result: { kind: 'enum', enumName: 'EvidenceResult', literals: ['passed', 'failed', 'inconclusive'] },
            producedBy: { kind: 'string', pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/ },
            runRef: { kind: 'string', pattern: PAYANDA_RUN_REF },
            producedAt: { kind: 'string', pattern: PAYANDA_UTC_TIME },
          },
        },
      },
    },
    // Computed values (decision 2026-12-13, C2): the existing value of a `...Computed` attribute (a number,
    // with a unit only when the model's value has the same unit; no conversion) and which run produced it, in
    // its existing `@ValueSource { source = ValueSourceKind::computed; … }`. `source` itself is never written.
    computed: {
      metadata: {
        ValueSource: {
          definition: 'PayandaCore::ValueSource',
          fields: {
            sourceRef: { kind: 'string', pattern: PAYANDA_RUN_REF },
            recordedAt: { kind: 'string', pattern: PAYANDA_UTC_TIME },
          },
          requires: { field: 'source', literal: 'computed' },
        },
      },
      attributes: {
        namePattern: /^[a-z][A-Za-z0-9_]{0,60}Computed$/,
        value: /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?(?: \[[A-Za-z]{1,8}\])?$/,
      },
    },
    // Test cases from system2product's Koştur page (decision 2026-12-16): a `verification def <'SHORT'> Name`
    // whose body is only `doc`, `subject` and an `objective` of `verify` lines and simple `require constraint`
    // criteria (`target.<attribute> <op> <number> [unit]`). An existing one is rewritten in that shape (its
    // short name and subject stay); a new one is written with its usage after the file's last verification
    // usage (else after its subject, a `@PayandaItem` part def). Anything else in the def refuses the edit.
    verification: {
      verification: {
        shortName: /^[A-Z0-9][A-Z0-9-]{2,39}$/,
        name: /^[A-Z][A-Za-z0-9_]{0,59}$/,
        reference: /^[A-Za-z_][A-Za-z0-9_]{0,60}$/,
        criterionValue: /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?(?: \[[A-Za-z]{1,8}\])?$/,
        operators: ['<=', '>=', '<', '>', '=='],
        maxVerifies: 20,
        maxCriteria: 10,
        maxDoc: 2000,
      },
    },
  },
} as const satisfies {
  owner: RegExp;
  kinds: Record<string, {
    metadata?: Record<string, PayandaMetadataRule>;
    attributes?: { names?: readonly string[]; namePattern?: RegExp; value: RegExp };
    addPart?: { name: RegExp; partNumber: RegExp; material: RegExp; maxMultiplicity: number; envelope: readonly string[] };
    verification?: PayandaVerificationRule;
  }>;
};
export type PayandaWriteKind = keyof typeof PAYANDA_WRITE_CONTRACT.kinds;

/** Derived from `PAYANDA_WRITE_CONTRACT`: the metadata definitions write-back may edit, by request name. */
export const PAYANDA_METADATA_ALLOWLIST: Record<string, PayandaMetadataRule> = Object.freeze(Object.fromEntries(
  Object.values(PAYANDA_WRITE_CONTRACT.kinds).flatMap(k => ('metadata' in k ? Object.entries(k.metadata) : [])),
));
/** Derived from `PAYANDA_WRITE_CONTRACT`: attribute values in `@PayandaItem` part defs (envelope, `...Computed`). */
export const PAYANDA_ATTRIBUTE_ALLOWLIST: {
  names: readonly string[]; value: RegExp; owner: RegExp; computedName: RegExp; computedValue: RegExp;
} = Object.freeze({
  names: PAYANDA_WRITE_CONTRACT.kinds.envelope.attributes.names,
  value: PAYANDA_WRITE_CONTRACT.kinds.envelope.attributes.value,
  owner: PAYANDA_WRITE_CONTRACT.owner,
  computedName: PAYANDA_WRITE_CONTRACT.kinds.computed.attributes.namePattern,
  computedValue: PAYANDA_WRITE_CONTRACT.kinds.computed.attributes.value,
});
/** Derived from `PAYANDA_WRITE_CONTRACT`: assembly additions. */
export const PAYANDA_ADD_PART: {
  name: RegExp; partNumber: RegExp; material: RegExp; maxMultiplicity: number; envelope: readonly string[];
} = PAYANDA_WRITE_CONTRACT.kinds.assembly_add.addPart;
/** Derived from `PAYANDA_WRITE_CONTRACT`: test cases (verification defs). */
export const PAYANDA_VERIFICATION: PayandaVerificationRule = PAYANDA_WRITE_CONTRACT.kinds.verification.verification;
export const PAYANDA_WRITEBACK_MAX_EDITS = 200;
export const PAYANDA_WRITEBACK_MAX_MESSAGE = 300;
/** Locating elements parses the whole project in the pilot; same bound as a commit parse. */
export const PAYANDA_WRITEBACK_LOCATE_TIMEOUT_MS = 60_000;

// Payanda's modeling guide, read from Payanda plm (extensions/payanda/guide-source.ts).
export const PAYANDA_GUIDE_REFRESH_MS = 5 * 60 * 1000;
export const PAYANDA_GUIDE_TIMEOUT_MS = 3000;
export const PAYANDA_GUIDE_MIN_CHARS = 200;
export const PAYANDA_GUIDE_MAX_CHARS = 30_000;

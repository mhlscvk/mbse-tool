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
  api:      { windowMs: 60 * 1000,      max: 100 },
  aiChat:   { windowMs: 60 * 1000,      max: 20 },
  mcp:      { windowMs: 60 * 1000,      max: 200 },
  bugReport: { windowMs: 60 * 60 * 1000, max: 10 },
} as const;

// ── Project ──────────────────────────────────────────────────────────────────
export const MAX_PROJECT_DEPTH = 2;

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
/** Element endpoints wait this long for a pending commit to finish parsing. */
export const SYSML_PARSE_WAIT_MS = 20_000;
export const SYSML_PAGE_SIZE_DEFAULT = 100;
export const SYSML_PAGE_SIZE_MAX = 1000;
/** MCP sysml_api_get: default page size when the path gives none (element JSON is large). */
export const MCP_SYSML_API_DEFAULT_PAGE_SIZE = 25;
/** MCP sysml_api_get: larger responses are refused with a hint to use a smaller page[size]. */
export const MCP_SYSML_API_MAX_CHARS = 1_000_000;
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

// ─── Payanda metadata write-back (services/payanda-writeback.ts) ───────────
/**
 * The metadata that write-back may edit, by the name a request uses: the
 * definition's qualified name in the model and, per field, what a value may be.
 * Only these fields of only these definitions are ever touched.
 */
export const PAYANDA_METADATA_ALLOWLIST: Record<string, {
  definition: string;
  fields: Record<string, { kind: 'string'; pattern: RegExp } | { kind: 'natural' }
    | { kind: 'enum'; enumName: string; literals: readonly string[] }>;
  /** The usage must already have this enumeration value (not written; checked before any edit). */
  requires?: { field: string; literal: string };
}> = {
  PayandaItem: {
    definition: 'PayandaCore::PayandaItem',
    fields: {
      revision: { kind: 'string', pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/ },
      lifecycle: { kind: 'enum', enumName: 'LifecycleState', literals: ['draft', 'inReview', 'released', 'obsolete'] },
    },
  },
  // Verification evidence (decision 2026-12-13): Payanda's doğrulama app records the verdict of a customer-CI
  // adapter run in an existing `@Evidence { … }` of a verification usage. `error` is not evidence, so it is not
  // a literal here.
  Evidence: {
    definition: 'PayandaCore::Evidence',
    fields: {
      result: { kind: 'enum', enumName: 'EvidenceResult', literals: ['passed', 'failed', 'inconclusive'] },
      producedBy: { kind: 'string', pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/ },
      runRef: { kind: 'string', pattern: /^pyd:payanda:Run:[0-9A-Z]{26}$/ },
      producedAt: { kind: 'string', pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/ },
    },
  },
  // Production summary (decision 2026-12-13): Payanda's üretim app records how many serial units of a part
  // were built, at which revision, and how many work orders are open, in an existing `@ProductionRef { … }`.
  ProductionRef: {
    definition: 'PayandaCore::ProductionRef',
    fields: {
      builtRevision: { kind: 'string', pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/ },
      unitsBuilt: { kind: 'natural' },
      openWorkOrders: { kind: 'natural' },
    },
  },
  // Computed values (decision 2026-12-13, C2): Payanda records which customer-CI run produced the value of an
  // existing `...Computed` attribute, in its existing `@ValueSource { source = ValueSourceKind::computed; … }`.
  // Only usages whose source is already `computed`; `source` itself is never written.
  ValueSource: {
    definition: 'PayandaCore::ValueSource',
    fields: {
      sourceRef: { kind: 'string', pattern: /^pyd:payanda:Run:[0-9A-Z]{26}$/ },
      recordedAt: { kind: 'string', pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/ },
    },
    requires: { field: 'source', literal: 'computed' },
  },
};
/**
 * Attribute values Payanda may write in `@PayandaItem` part defs: the envelope (upper size limit) of a
 * part, changed in plm by an approved envelope ECO (decision 2026-12-10: same token, this narrow list).
 * Only the value of an existing `attribute <name> … = <number> [<unit>];` is replaced.
 */
export const PAYANDA_ATTRIBUTE_ALLOWLIST: {
  names: readonly string[]; value: RegExp; owner: RegExp; computedName: RegExp; computedValue: RegExp;
} = {
  names: ['envelopeLength', 'envelopeWidth', 'envelopeHeight'],
  value: /^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})? \[(?:mm|cm|m)\]$/,
  owner: /@\s*(?:PayandaCore::)?PayandaItem\b/,
  // Computed values (decision 2026-12-13, C2, same token): the existing value of a `...Computed` attribute
  // of a `@PayandaItem` part def, written from a customer-CI run. A number, with a unit only when the model's
  // value has the same unit (no unit conversion).
  computedName: /^[a-z][A-Za-z0-9_]{0,60}Computed$/,
  computedValue: /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?(?: \[[A-Za-z]{1,8}\])?$/,
};
/**
 * Assembly additions (decision 2026-12-11, same token): inside a `@PayandaItem` part def, add one part
 * usage (`part name[n] : Type;`) whose type is an existing `@PayandaItem` part def or a new one that
 * Systemodel itself writes after the parent, with only these fields. Existing text is never changed.
 */
export const PAYANDA_ADD_PART = {
  name: /^[A-Za-z][A-Za-z0-9_]{0,59}$/,
  partNumber: /^[A-Z0-9][A-Z0-9-]{2,39}$/,
  material: /^[^"\\\r\n]{1,60}$/,
  maxMultiplicity: 100,
  envelope: ['envelopeLength', 'envelopeWidth', 'envelopeHeight'] as readonly string[],
} as const;
export const PAYANDA_WRITEBACK_MAX_EDITS = 200;
export const PAYANDA_WRITEBACK_MAX_MESSAGE = 300;
/** Locating elements parses the whole project in the pilot; same bound as a commit parse. */
export const PAYANDA_WRITEBACK_LOCATE_TIMEOUT_MS = 60_000;

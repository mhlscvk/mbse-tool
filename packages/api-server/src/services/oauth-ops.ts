/**
 * OAuth 2.0 authorization server for remote MCP clients (claude.ai custom
 * connector, Claude Code). Systemodel authenticates the user with its own
 * login; the SDK handlers (routes/oauth.ts) do the protocol work and call the
 * provider below for storage.
 *
 * - Dynamic client registration (RFC 7591). Every client is public
 *   (token_endpoint_auth_method "none"); no client secret is issued or stored.
 *   Redirect URIs are limited to claude.ai's callback, http loopback and
 *   Gemini web's per-user https://oauth-redirect.googleusercontent.com/r/<segment>.
 * - Authorization code + PKCE S256. /authorize stores the request and sends the
 *   user to the consent page (web-client /oauth/consent); approving it issues
 *   a single-use code (60 s).
 * - Opaque tokens, stored as sha256 hashes. Access 1 h, refresh 30 d, rotated
 *   on every use; reusing a rotated refresh token revokes its whole family.
 * - Tokens are bound to the MCP resource (RFC 8707) and accepted only on /mcp.
 *   They carry the user's identity only: MCP least-privilege rules still apply.
 * - Sign-in clients (`kind = 'signin'`, e.g. payanda-plm) are pre-registered
 *   by an admin (prisma/oauth-client.ts), never by dynamic registration. They
 *   are confidential (`client_secret_post`; only the secret's sha256 is
 *   stored), ask for `openid profile email`, and get a short-lived access
 *   token with no refresh token, bound to the userinfo resource: it reads
 *   /api/oauth/userinfo and is refused by /mcp and every other endpoint.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import type { Response } from 'express';
import type { OAuthServerProvider, AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type {
  OAuthClientInformationFull, OAuthTokens, OAuthTokenRevocationRequest,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  InvalidClientMetadataError, InvalidGrantError, InvalidScopeError, InvalidTargetError, InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { prisma } from '../db.js';
import { NotFound, BadRequest } from '../lib/errors.js';
import {
  OAUTH_ACCESS_TOKEN_TTL_S, OAUTH_REFRESH_TOKEN_TTL_S, OAUTH_AUTH_REQUEST_TTL_MS, OAUTH_CODE_TTL_MS,
  OAUTH_SCOPES, OAUTH_ALLOWED_REDIRECT_URIS, OAUTH_ALLOWED_REDIRECT_PREFIXES, OAUTH_MAX_REDIRECT_URIS, OAUTH_LOOPBACK_HOSTS, OAUTH_MAX_CLIENT_NAME, OAUTH_CLEANUP_GRACE_MS,
  OAUTH_SIGNIN_SCOPES, OAUTH_SIGNIN_ACCESS_TOKEN_TTL_S,
} from '../config/constants.js';

// ── URLs ────────────────────────────────────────────────────────────────────

export function oauthUrls() {
  const base = (process.env.APP_URL ?? 'https://systemodel.com').replace(/\/+$/, '');
  return {
    issuer: base,
    /** The protected resource: the MCP endpoint exactly as users enter it. */
    resource: `${base}/mcp`,
    api: `${base}/api/oauth`,
    consent: `${base}/oauth/consent`,
    resourceMetadata: `${base}/.well-known/oauth-protected-resource/mcp`,
    /** Userinfo endpoint; also the resource sign-in clients' tokens are bound to. */
    userinfo: `${base}/api/oauth/userinfo`,
  };
}

/** Canonical form for comparing resource URLs (RFC 8707): lowercase host, no trailing slash. */
export function canonicalResource(value: string | URL): string | null {
  try {
    const u = new URL(String(value));
    if (u.search || u.hash) return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function checkResource(resource: string | URL | undefined): string {
  const expected = canonicalResource(oauthUrls().resource)!;
  if (resource === undefined) return expected;
  if (canonicalResource(resource) !== expected) {
    throw new InvalidTargetError(`Unknown resource; this server issues tokens for ${expected}`);
  }
  return expected;
}

function checkSigninResource(resource: string | URL | undefined): string {
  const expected = canonicalResource(oauthUrls().userinfo)!;
  if (resource !== undefined && canonicalResource(resource) !== expected) {
    throw new InvalidTargetError(`Unknown resource; sign-in clients get tokens for ${expected}`);
  }
  return expected;
}

function isSigninResource(resource: string): boolean {
  return resource === canonicalResource(oauthUrls().userinfo);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

export const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const secret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

export const ACCESS_PREFIX = 'smo_at_';
const REFRESH_PREFIX = 'smo_rt_';

export function isAllowedRedirectUri(uri: string): boolean {
  if (OAUTH_ALLOWED_REDIRECT_URIS.includes(uri)) return true;
  if (typeof uri !== 'string' || uri.length > 500) return false;
  try {
    const u = new URL(uri);
    if (u.username || u.password || u.hash) return false;
    // RFC 8252 loopback redirect: http, localhost / 127.0.0.1, any port.
    if (u.protocol === 'http:') return OAUTH_LOOPBACK_HOSTS.includes(u.hostname);
    // Prefix allowlist (Gemini): exact https origin, one safe path segment, no query.
    // Compared on the raw string too, so URL normalisation (../, %2F) cannot sneak a path in.
    return OAUTH_ALLOWED_REDIRECT_PREFIXES.some(({ origin, pathPrefix }) =>
      u.origin === origin && !u.search && uri === `${origin}${u.pathname}`
      && u.pathname.startsWith(pathPrefix) && /^[A-Za-z0-9_-]{1,200}$/.test(u.pathname.slice(pathPrefix.length)));
  } catch {
    return false;
  }
}

/** Host and path of a redirect URI for logs (no query: it could carry anything). */
function redirectHostPath(uri: string): string {
  try { const u = new URL(uri); return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 200); } catch { return 'unparseable'; }
}

function checkScopes(requested: string[] | undefined): string[] {
  // Sign-in scopes are listed in scopes_supported for the sign-in clients. Some
  // MCP clients (Gemini CLI) request every advertised scope, so an MCP grant
  // drops them instead of failing (RFC 6749 §3.3 lets the server narrow scope).
  const scopes = (requested ?? []).filter(s => s && !(OAUTH_SIGNIN_SCOPES as readonly string[]).includes(s));
  const unknown = scopes.filter(s => !(OAUTH_SCOPES as readonly string[]).includes(s));
  if (unknown.length) throw new InvalidScopeError(`Unsupported scope: ${unknown.join(' ')}`);
  // `mcp` is always granted: it is the only thing a token can do.
  return [...new Set(['mcp', ...scopes])];
}

function checkSigninScopes(requested: string[] | undefined): string[] {
  const scopes = (requested ?? []).filter(Boolean);
  const unknown = scopes.filter(s => !(OAUTH_SIGNIN_SCOPES as readonly string[]).includes(s));
  if (unknown.length) throw new InvalidScopeError(`Unsupported scope: ${unknown.join(' ')}`);
  // `openid` is always granted: the user's id is what signing in means.
  return [...new Set(['openid', ...scopes])];
}

async function clientKind(clientId: string): Promise<string | null> {
  const row = await prisma.oAuthClient.findUnique({ where: { id: clientId }, select: { kind: true } });
  return row?.kind ?? null;
}

/**
 * Check a sign-in client's secret (`client_secret_post`). 'public' for every
 * other client: the SDK handler then authenticates it as before. Never logs
 * or returns the secret.
 */
export async function checkClientSecret(clientId: unknown, clientSecret: unknown): Promise<'public' | 'ok' | 'invalid'> {
  if (typeof clientId !== 'string' || clientId.length > 100) return 'public';
  const row = await prisma.oAuthClient.findUnique({ where: { id: clientId }, select: { kind: true, secretHash: true } });
  if (!row || row.kind !== 'signin') return 'public';
  if (!row.secretHash || typeof clientSecret !== 'string' || clientSecret.length === 0) return 'invalid';
  const a = Buffer.from(sha256(clientSecret), 'hex');
  const b = Buffer.from(row.secretHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'invalid';
}

// ── Client store (dynamic registration) ─────────────────────────────────────

type ClientRow = { id: string; metadata: unknown; redirectUris: string[] };

function clientInfo(row: ClientRow): OAuthClientInformationFull {
  return { ...(row.metadata as object), client_id: row.id, redirect_uris: row.redirectUris } as OAuthClientInformationFull;
}

export const clientsStore: OAuthRegisteredClientsStore = {
  async getClient(clientId: string) {
    if (typeof clientId !== 'string' || clientId.length > 100) return undefined;
    const row = await prisma.oAuthClient.findUnique({ where: { id: clientId } });
    return row ? clientInfo(row) : undefined;
  },

  async registerClient(client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>) {
    const info = client as OAuthClientInformationFull;
    const requested = (info.redirect_uris ?? []).map(String);
    if (requested.length === 0 || requested.length > OAUTH_MAX_REDIRECT_URIS) {
      throw new InvalidClientMetadataError(`redirect_uris must list 1 to ${OAUTH_MAX_REDIRECT_URIS} URIs`);
    }
    // Keep the allowed URIs and drop the rest (RFC 7591 §3.2.1 lets the server
    // replace requested metadata): Gemini lists its sandbox and test relays next
    // to the production callback, and rejecting the whole registration for them
    // would block it. The client can only ever be sent to the URIs kept here.
    const redirectUris = [...new Set(requested.filter(u => isAllowedRedirectUri(u)))];
    const dropped = requested.filter(u => !redirectUris.includes(u));
    if (redirectUris.length === 0) {
      console.warn(`[oauth] registration rejected: no allowed redirect_uri (${requested.length} given: ${requested.map(redirectHostPath).join(', ')})`);
      throw new InvalidClientMetadataError(`redirect_uri not allowed: ${requested[0]}`);
    }
    if (dropped.length) {
      console.info(`[oauth] registration: dropped ${dropped.length} redirect_uri(s) not allowed: ${dropped.map(redirectHostPath).join(', ')}`);
    }
    // Only the code flow is offered; other requested grants are dropped, not refused.
    const grants = info.grant_types ?? ['authorization_code', 'refresh_token'];
    if (!grants.includes('authorization_code')) {
      throw new InvalidClientMetadataError('The authorization_code grant is required');
    }

    // Every client is public: drop any secret the SDK generated (RFC 7591 lets
    // the server override requested metadata). PKCE protects the code instead.
    const {
      client_secret: _secret, client_secret_expires_at: _exp, ...rest
    } = info as OAuthClientInformationFull & { client_secret?: string; client_secret_expires_at?: number };
    const clientName = typeof rest.client_name === 'string' ? rest.client_name.slice(0, OAUTH_MAX_CLIENT_NAME) : undefined;
    const stored: OAuthClientInformationFull = {
      ...rest,
      client_id: info.client_id ?? randomUUID(),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    } as OAuthClientInformationFull;

    await prisma.oAuthClient.create({
      data: {
        id: stored.client_id,
        clientName: clientName ?? null,
        redirectUris,
        metadata: JSON.parse(JSON.stringify(stored)),
      },
    });
    return stored;
  },
};

// ── Authorization (consent) ────────────────────────────────────────────────

/** Store the validated /authorize request and send the user to the consent page. */
export async function startAuthorization(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
  const signin = (await clientKind(client.client_id)) === 'signin';
  const scopes = signin ? checkSigninScopes(params.scopes) : checkScopes(params.scopes);
  const resource = signin ? checkSigninResource(params.resource) : checkResource(params.resource);
  const id = randomBytes(24).toString('base64url');
  await prisma.oAuthAuthRequest.create({
    data: {
      id,
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state ?? null,
      scopes,
      resource,
      expiresAt: new Date(Date.now() + OAUTH_AUTH_REQUEST_TTL_MS),
    },
  });
  res.redirect(302, `${oauthUrls().consent}?req=${encodeURIComponent(id)}`);
}

async function openRequest(id: string) {
  if (typeof id !== 'string' || id.length > 100) throw NotFound('Authorization request');
  const req = await prisma.oAuthAuthRequest.findUnique({
    where: { id },
    include: { client: { select: { clientName: true } } },
  });
  if (!req || req.usedAt || req.codeHash || req.expiresAt < new Date()) {
    throw NotFound('Authorization request');
  }
  return req;
}

/** What the consent page shows: who asks, where the user is sent back to, what is granted. */
export async function getConsentInfo(id: string) {
  const req = await openRequest(id);
  return {
    clientName: req.client.clientName ?? 'MCP client',
    /** 'signin': the client only learns who the user is (name, email). */
    kind: isSigninResource(req.resource) ? 'signin' : 'mcp',
    redirectHost: new URL(req.redirectUri).host,
    scopes: req.scopes,
    resource: req.resource,
    expiresAt: req.expiresAt.toISOString(),
  };
}

function redirectWith(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.href;
}

/**
 * The signed-in user approves (or denies) a request. Returns the URL to send the
 * browser to: the client's redirect URI with `code` (or `error=access_denied`).
 */
export async function decideConsent(id: string, userId: string, approve: boolean): Promise<{ redirectUrl: string }> {
  const req = await openRequest(id);
  const iss = oauthUrls().issuer;
  if (!approve) {
    await prisma.oAuthAuthRequest.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date(), userId } });
    return { redirectUrl: redirectWith(req.redirectUri, { error: 'access_denied', state: req.state, iss }) };
  }
  const code = secret('smo_ac_');
  // Atomic: only one approval can attach a code to the request.
  const updated = await prisma.oAuthAuthRequest.updateMany({
    where: { id, codeHash: null, usedAt: null, expiresAt: { gt: new Date() } },
    data: { userId, codeHash: sha256(code), codeExpiresAt: new Date(Date.now() + OAUTH_CODE_TTL_MS) },
  });
  if (updated.count !== 1) throw BadRequest('Authorization request was already answered');
  return { redirectUrl: redirectWith(req.redirectUri, { code, state: req.state, iss }) };
}

// ── Tokens ──────────────────────────────────────────────────────────────────

async function issueTokens(clientId: string, userId: string, scopes: string[], resource: string, familyId: string): Promise<OAuthTokens> {
  const access = secret(ACCESS_PREFIX);
  const refresh = secret(REFRESH_PREFIX);
  const now = Date.now();
  await prisma.$transaction([
    prisma.oAuthToken.create({
      data: {
        kind: 'access', tokenHash: sha256(access), familyId, clientId, userId, scopes, resource,
        expiresAt: new Date(now + OAUTH_ACCESS_TOKEN_TTL_S * 1000),
      },
    }),
    prisma.oAuthToken.create({
      data: {
        kind: 'refresh', tokenHash: sha256(refresh), familyId, clientId, userId, scopes, resource,
        expiresAt: new Date(now + OAUTH_REFRESH_TOKEN_TTL_S * 1000),
      },
    }),
    prisma.oAuthClient.update({ where: { id: clientId }, data: { lastUsedAt: new Date(now) } }),
  ]);
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: OAUTH_ACCESS_TOKEN_TTL_S,
    refresh_token: refresh,
    scope: scopes.join(' '),
  };
}

/** Sign-in clients: one short-lived access token for the userinfo resource, no refresh token. */
async function issueSigninToken(clientId: string, userId: string, scopes: string[], resource: string): Promise<OAuthTokens> {
  const access = secret(ACCESS_PREFIX);
  const now = Date.now();
  await prisma.$transaction([
    prisma.oAuthToken.create({
      data: {
        kind: 'access', tokenHash: sha256(access), familyId: randomUUID(), clientId, userId, scopes, resource,
        expiresAt: new Date(now + OAUTH_SIGNIN_ACCESS_TOKEN_TTL_S * 1000),
      },
    }),
    prisma.oAuthClient.update({ where: { id: clientId }, data: { lastUsedAt: new Date(now) } }),
  ]);
  return { access_token: access, token_type: 'Bearer', expires_in: OAUTH_SIGNIN_ACCESS_TOKEN_TTL_S, scope: scopes.join(' ') };
}

async function revokeFamily(familyId: string): Promise<void> {
  await prisma.oAuthToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
}

async function codeRequest(client: OAuthClientInformationFull, code: string) {
  const req = await prisma.oAuthAuthRequest.findUnique({ where: { codeHash: sha256(String(code)) } });
  if (!req || req.clientId !== client.client_id || req.usedAt || !req.userId
    || !req.codeExpiresAt || req.codeExpiresAt < new Date()) {
    throw new InvalidGrantError('Invalid or expired authorization code');
  }
  return req;
}

export const oauthProvider: OAuthServerProvider = {
  get clientsStore() { return clientsStore; },

  authorize: startAuthorization,

  async challengeForAuthorizationCode(client, code) {
    return (await codeRequest(client, code)).codeChallenge;
  },

  async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
    const req = await codeRequest(client, code);
    if (redirectUri !== undefined && redirectUri !== req.redirectUri) {
      throw new InvalidGrantError('redirect_uri does not match the authorization request');
    }
    if (resource !== undefined && canonicalResource(resource) !== req.resource) {
      throw new InvalidTargetError('resource does not match the authorization request');
    }
    // Single use: the first exchange wins.
    const used = await prisma.oAuthAuthRequest.updateMany({
      where: { id: req.id, usedAt: null }, data: { usedAt: new Date() },
    });
    if (used.count !== 1) throw new InvalidGrantError('Authorization code already used');
    if (isSigninResource(req.resource)) return issueSigninToken(client.client_id, req.userId!, req.scopes, req.resource);
    return issueTokens(client.client_id, req.userId!, req.scopes, req.resource, randomUUID());
  },

  async exchangeRefreshToken(client, refreshToken, scopes, resource) {
    const row = await prisma.oAuthToken.findUnique({ where: { tokenHash: sha256(String(refreshToken)) } });
    if (!row || row.kind !== 'refresh' || row.clientId !== client.client_id
      || row.revokedAt || row.expiresAt < new Date()) {
      throw new InvalidGrantError('Invalid or expired refresh token');
    }
    if (resource !== undefined && canonicalResource(resource) !== row.resource) {
      throw new InvalidTargetError('resource does not match the original grant');
    }
    const granted = scopes?.length ? checkScopes(scopes) : row.scopes;
    if (granted.some(s => !row.scopes.includes(s))) throw new InvalidScopeError('Scope exceeds the original grant');

    // Rotation: a refresh token works once. A second use means it leaked, so
    // the whole family (every token of this connection) is revoked.
    const rotated = await prisma.oAuthToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (rotated.count !== 1) {
      await revokeFamily(row.familyId);
      throw new InvalidGrantError('Refresh token already used; the connection was revoked');
    }
    return issueTokens(client.client_id, row.userId, granted, row.resource, row.familyId);
  },

  async verifyAccessToken(token) {
    const info = await verifyAccessToken(token);
    if (!info) throw new InvalidTokenError('Invalid or expired access token');
    return info.auth;
  },

  async revokeToken(client, request: OAuthTokenRevocationRequest) {
    const row = await prisma.oAuthToken.findUnique({ where: { tokenHash: sha256(String(request.token)) } });
    // RFC 7009: unknown tokens are not an error.
    if (row && row.clientId === client.client_id) await revokeFamily(row.familyId);
  },
};

/**
 * Resolve an access token to its user. Null if unknown, expired, revoked or
 * issued for another resource. Used by lib/request-auth.ts for /mcp.
 */
async function liveAccessToken(token: string, resource: string) {
  if (typeof token !== 'string' || !token.startsWith(ACCESS_PREFIX)) return null;
  const row = await prisma.oAuthToken.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { role: true, email: true, name: true } } },
  });
  if (!row || row.kind !== 'access' || row.revokedAt || row.expiresAt < new Date()) return null;
  if (row.resource !== canonicalResource(resource)) return null;
  return row;
}

export async function verifyAccessToken(token: string): Promise<{ userId: string; userRole: string; auth: AuthInfo } | null> {
  const row = await liveAccessToken(token, oauthUrls().resource);
  if (!row) return null;

  prisma.oAuthToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
    .catch(err => console.error('[oauth] lastUsedAt update failed:', err instanceof Error ? err.message : err));

  return {
    userId: row.userId,
    userRole: row.user.role,
    auth: {
      token, clientId: row.clientId, scopes: row.scopes,
      expiresAt: Math.floor(row.expiresAt.getTime() / 1000),
      resource: new URL(row.resource),
      extra: { userId: row.userId },
    },
  };
}

/**
 * Userinfo (OpenID Connect Core 5.3 subset) for a sign-in client's token:
 * `sub` always, `name` with `profile`, `email` with `email`. Null for any
 * other token, including MCP tokens.
 */
export async function userinfo(token: string): Promise<Record<string, string> | null> {
  const row = await liveAccessToken(token, oauthUrls().userinfo);
  if (!row) return null;
  const out: Record<string, string> = { sub: row.userId };
  if (row.scopes.includes('profile')) out.name = row.user.name;
  if (row.scopes.includes('email')) out.email = row.user.email;
  return out;
}

// ── Connected apps (Settings) ───────────────────────────────────────────────

/** Clients the user has a live connection with (an unexpired, unrevoked refresh token). */
export async function listConnections(userId: string) {
  const rows = await prisma.oAuthToken.findMany({
    where: { userId, kind: 'refresh', revokedAt: null, usedAt: null, expiresAt: { gt: new Date() } },
    include: { client: { select: { id: true, clientName: true, redirectUris: true, createdAt: true } } },
    orderBy: { createdAt: 'desc' },
  });
  const byClient = new Map<string, { clientId: string; clientName: string; redirectHost: string; connectedAt: string; lastUsedAt: string | null }>();
  for (const r of rows) {
    if (byClient.has(r.clientId)) continue;
    const access = await prisma.oAuthToken.findFirst({
      where: { familyId: r.familyId, kind: 'access', lastUsedAt: { not: null } },
      orderBy: { lastUsedAt: 'desc' }, select: { lastUsedAt: true },
    });
    let host = '';
    try { host = new URL(r.client.redirectUris[0]).host; } catch { /* stored URIs are validated */ }
    byClient.set(r.clientId, {
      clientId: r.clientId,
      clientName: r.client.clientName ?? 'MCP client',
      redirectHost: host,
      connectedAt: r.client.createdAt.toISOString(),
      lastUsedAt: access?.lastUsedAt?.toISOString() ?? null,
    });
  }
  return [...byClient.values()];
}

/** Disconnect: revoke every token the user holds for this client. */
export async function revokeConnection(userId: string, clientId: string): Promise<number> {
  const r = await prisma.oAuthToken.updateMany({
    where: { userId, clientId, revokedAt: null }, data: { revokedAt: new Date() },
  });
  if (r.count === 0) throw NotFound('Connection');
  return r.count;
}

/** Delete requests and tokens that expired more than a day ago. */
export async function cleanupExpired(): Promise<{ requests: number; tokens: number }> {
  const cutoff = new Date(Date.now() - OAUTH_CLEANUP_GRACE_MS);
  const [requests, tokens] = await Promise.all([
    prisma.oAuthAuthRequest.deleteMany({ where: { expiresAt: { lt: cutoff } } }),
    prisma.oAuthToken.deleteMany({ where: { expiresAt: { lt: cutoff } } }),
  ]);
  return { requests: requests.count, tokens: tokens.count };
}

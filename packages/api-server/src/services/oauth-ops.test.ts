import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db.js', async () => {
  const { createFakePrisma } = await import('./oauth-fake-prisma.js');
  return { prisma: createFakePrisma() };
});

import { prisma } from '../db.js';
import * as oauth from './oauth-ops.js';
import { authenticateBearer } from '../lib/request-auth.js';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';

const db = prisma as any;
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const RESOURCE = 'https://systemodel.com/mcp';

function fakeRes() {
  return { redirect: vi.fn() } as any;
}

async function register(over: Record<string, unknown> = {}): Promise<OAuthClientInformationFull> {
  return oauth.clientsStore.registerClient!({
    client_id: `client-${Math.random()}`, redirect_uris: [CLAUDE], client_name: 'Claude', ...over,
  } as any) as Promise<OAuthClientInformationFull>;
}

/** Run /authorize + consent; returns the code and the auth request id. */
async function authorizeAndApprove(client: OAuthClientInformationFull, userId = 'u1', extra: Record<string, unknown> = {}) {
  const res = fakeRes();
  await oauth.oauthProvider.authorize(client, {
    redirectUri: CLAUDE, codeChallenge: 'challenge-1', state: 'st', scopes: ['mcp'], resource: new URL(RESOURCE), ...extra,
  }, res);
  const id = new URL(res.redirect.mock.calls[0][1]).searchParams.get('req')!;
  const { redirectUrl } = await oauth.decideConsent(id, userId, true);
  return { id, code: new URL(redirectUrl).searchParams.get('code')!, redirectUrl };
}

async function tokensFor(client: OAuthClientInformationFull, userId = 'u1') {
  const { code } = await authorizeAndApprove(client, userId);
  return oauth.oauthProvider.exchangeAuthorizationCode(client, code, undefined, CLAUDE, new URL(RESOURCE));
}

beforeEach(() => {
  db.reset();
  db.addUser('u1', 'EDITOR');
  db.addUser('u2', 'ADMIN');
  delete process.env.APP_URL;
});

describe('redirect URI allowlist', () => {
  it('accepts claude.ai exactly and http loopback on any port', () => {
    expect(oauth.isAllowedRedirectUri(CLAUDE)).toBe(true);
    expect(oauth.isAllowedRedirectUri('http://localhost:3118/callback')).toBe(true);
    expect(oauth.isAllowedRedirectUri('http://127.0.0.1:50211/callback')).toBe(true);
  });
  it('accepts Gemini\'s per-user redirect under oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-', () => {
    expect(oauth.isAllowedRedirectUri('https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-4e8f06950cf3afd151056384')).toBe(true);
    expect(oauth.isAllowedRedirectUri('https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-123abc-systemodel_com')).toBe(true);
  });
  it('rejects look-alikes of the Gemini redirect', () => {
    for (const uri of [
      'http://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc',
      'https://oauth-redirect.googleusercontent.com/r/',
      'https://oauth-redirect.googleusercontent.com/r/abc-123',
      'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-',
      'https://oauth-redirect.googleusercontent.com/a/user_bound_custom-mcp-abc',
      'https://oauth-redirect-sandbox.googleusercontent.com/r/user_bound_custom-mcp-abc',
      'https://oauth-redirect.googleusercontent.com/x/user_bound_custom-mcp-abc',
      'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc/def',
      'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc?next=https://evil.example',
      'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc#x',
      'https://oauth-redirect.googleusercontent.com:8443/r/user_bound_custom-mcp-abc',
      'https://user@oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc',
      'https://oauth-redirect.googleusercontent.com.evil.com/r/user_bound_custom-mcp-abc',
      'https://evil.googleusercontent.com/r/user_bound_custom-mcp-abc',
      'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-x/../evil',
      'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-a%2Fb',
      'https://OAUTH-REDIRECT.googleusercontent.com/r/user_bound_custom-mcp-abc',
    ]) expect(oauth.isAllowedRedirectUri(uri)).toBe(false);
  });
  it('rejects everything else', () => {
    for (const uri of [
      'https://evil.example/cb', 'https://claude.ai/other', 'https://claude.ai.evil.com/api/mcp/auth_callback',
      'http://evil.example/cb', 'https://localhost/callback', 'http://user:pw@localhost/cb', 'javascript:alert(1)', 'nope',
    ]) expect(oauth.isAllowedRedirectUri(uri)).toBe(false);
  });
});

describe('dynamic client registration', () => {
  it('rejects a registration with no allowed redirect URI', async () => {
    await expect(register({ redirect_uris: ['https://evil.example/cb', 'https://evil.example/cb2'] }))
      .rejects.toMatchObject({ errorCode: 'invalid_client_metadata' });
  });

  it('keeps only the allowed redirect URIs (Gemini also lists its sandbox and test relays)', async () => {
    const gemini = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-4e8f06950cf3afd151056384';
    const c = await register({ redirect_uris: [
      gemini,
      'https://oauth-redirect.googleusercontent.com/a/user_bound_custom-mcp-4e8f06950cf3afd151056384',
      'https://oauth-redirect-sandbox.googleusercontent.com/r/user_bound_custom-mcp-4e8f06950cf3afd151056384',
      'https://oauth-redirect-test.googleusercontent.com/r/user_bound_custom-mcp-4e8f06950cf3afd151056384',
      'https://evil.example/cb',
    ] });
    expect(c.redirect_uris).toEqual([gemini]);
    expect((await oauth.clientsStore.getClient(c.client_id))!.redirect_uris).toEqual([gemini]);
  });

  it('drops extra grant types but requires authorization_code', async () => {
    const c = await register({ grant_types: ['authorization_code', 'refresh_token', 'client_credentials'] });
    expect(c.grant_types).toEqual(['authorization_code', 'refresh_token']);
  });

  it('registers Gemini web with its per-user redirect URI as a public client', async () => {
    const gemini = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-4e8f06950cf3afd151056384';
    const c = await register({ redirect_uris: [gemini], token_endpoint_auth_method: 'client_secret_basic' });
    expect(c.redirect_uris).toEqual([gemini]);
    expect(c.token_endpoint_auth_method).toBe('none');
    expect((c as { client_secret?: string }).client_secret).toBeUndefined();
  });

  it('makes every client public: no secret is returned or stored', async () => {
    const c = await register({ client_secret: 'generated', client_secret_expires_at: 123, token_endpoint_auth_method: 'client_secret_post' });
    expect(c.token_endpoint_auth_method).toBe('none');
    expect((c as any).client_secret).toBeUndefined();
    const stored = db.oAuthClient.rows[0];
    expect(JSON.stringify(stored)).not.toContain('generated');
    expect(await oauth.clientsStore.getClient(c.client_id)).toMatchObject({ client_id: c.client_id, redirect_uris: [CLAUDE] });
  });

  it('rejects grant types other than authorization_code / refresh_token', async () => {
    await expect(register({ grant_types: ['client_credentials'] })).rejects.toMatchObject({ errorCode: 'invalid_client_metadata' });
  });
});

describe('authorize and consent', () => {
  it('stores the request and redirects to the consent page', async () => {
    const c = await register();
    const res = fakeRes();
    await oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x', scopes: [] }, res);
    const url = new URL(res.redirect.mock.calls[0][1]);
    expect(url.origin + url.pathname).toBe('https://systemodel.com/oauth/consent');
    const req = db.oAuthAuthRequest.rows[0];
    expect(req).toMatchObject({ clientId: c.client_id, scopes: ['mcp'], resource: RESOURCE, codeChallenge: 'x' });
  });

  it('drops sign-in scopes from an MCP grant (clients that request every advertised scope)', async () => {
    const c = await register();
    const res = fakeRes();
    await oauth.oauthProvider.authorize(c, {
      redirectUri: CLAUDE, codeChallenge: 'x', scopes: ['mcp', 'offline_access', 'openid', 'profile', 'email'],
    }, res);
    expect(db.oAuthAuthRequest.rows[0]).toMatchObject({ scopes: ['mcp', 'offline_access'], resource: RESOURCE });
  });

  it('rejects unknown scopes and a foreign resource', async () => {
    const c = await register();
    await expect(oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x', scopes: ['admin'] }, fakeRes()))
      .rejects.toMatchObject({ errorCode: 'invalid_scope' });
    await expect(oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x', resource: new URL('https://other.example/mcp') }, fakeRes()))
      .rejects.toMatchObject({ errorCode: 'invalid_target' });
  });

  it('accepts the resource in canonical form (trailing slash, case)', async () => {
    const c = await register();
    await oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x', resource: new URL('https://SYSTEMODEL.com/mcp/') }, fakeRes());
    expect(db.oAuthAuthRequest.rows[0].resource).toBe(RESOURCE);
  });

  it('consent info names the redirect host; approval returns code, state and iss', async () => {
    const c = await register();
    const res = fakeRes();
    await oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x', state: 'abc' }, res);
    const id = new URL(res.redirect.mock.calls[0][1]).searchParams.get('req')!;
    expect(await oauth.getConsentInfo(id)).toMatchObject({ clientName: 'Claude', redirectHost: 'claude.ai', scopes: ['mcp'] });
    const { redirectUrl } = await oauth.decideConsent(id, 'u1', true);
    const u = new URL(redirectUrl);
    expect(u.origin + u.pathname).toBe(CLAUDE);
    expect(u.searchParams.get('state')).toBe('abc');
    expect(u.searchParams.get('iss')).toBe('https://systemodel.com');
    expect(u.searchParams.get('code')).toMatch(/^smo_ac_/);
    // stored hashed only
    expect(db.oAuthAuthRequest.rows[0].codeHash).toBe(oauth.sha256(u.searchParams.get('code')!));
  });

  it('a request can be answered once; it expires', async () => {
    const c = await register();
    const { id } = await authorizeAndApprove(c);
    await expect(oauth.decideConsent(id, 'u1', true)).rejects.toMatchObject({ status: 404 });

    const res = fakeRes();
    await oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x' }, res);
    const id2 = new URL(res.redirect.mock.calls[0][1]).searchParams.get('req')!;
    db.oAuthAuthRequest.rows.find((r: any) => r.id === id2).expiresAt = new Date(Date.now() - 1);
    await expect(oauth.getConsentInfo(id2)).rejects.toMatchObject({ status: 404 });
  });

  it('denial redirects with access_denied and issues no code', async () => {
    const c = await register();
    const res = fakeRes();
    await oauth.oauthProvider.authorize(c, { redirectUri: CLAUDE, codeChallenge: 'x', state: 's' }, res);
    const id = new URL(res.redirect.mock.calls[0][1]).searchParams.get('req')!;
    const { redirectUrl } = await oauth.decideConsent(id, 'u1', false);
    expect(new URL(redirectUrl).searchParams.get('error')).toBe('access_denied');
    expect(db.oAuthAuthRequest.rows[0].codeHash).toBeNull();
  });
});

describe('authorization code exchange', () => {
  it('returns the PKCE challenge and issues bearer tokens once', async () => {
    const c = await register();
    const { code } = await authorizeAndApprove(c);
    expect(await oauth.oauthProvider.challengeForAuthorizationCode(c, code)).toBe('challenge-1');
    const t = await oauth.oauthProvider.exchangeAuthorizationCode(c, code, undefined, CLAUDE, new URL(RESOURCE));
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'mcp' });
    expect(t.access_token).toMatch(/^smo_at_/);
    expect(t.refresh_token).toMatch(/^smo_rt_/);
    // hashes only
    expect(JSON.stringify(db.oAuthToken.rows)).not.toContain(t.access_token);
    await expect(oauth.oauthProvider.exchangeAuthorizationCode(c, code, undefined, CLAUDE))
      .rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });

  it('rejects another client, a different redirect_uri, a foreign resource and an expired code', async () => {
    const c = await register();
    const other = await register();
    const { code } = await authorizeAndApprove(c);
    await expect(oauth.oauthProvider.exchangeAuthorizationCode(other, code)).rejects.toMatchObject({ errorCode: 'invalid_grant' });
    await expect(oauth.oauthProvider.exchangeAuthorizationCode(c, code, undefined, 'http://localhost:1/cb'))
      .rejects.toMatchObject({ errorCode: 'invalid_grant' });
    await expect(oauth.oauthProvider.exchangeAuthorizationCode(c, code, undefined, CLAUDE, new URL('https://x.example/mcp')))
      .rejects.toMatchObject({ errorCode: 'invalid_target' });

    const { code: code2 } = await authorizeAndApprove(c);
    for (const r of db.oAuthAuthRequest.rows) r.codeExpiresAt = new Date(Date.now() - 1);
    await expect(oauth.oauthProvider.exchangeAuthorizationCode(c, code2)).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });
});

describe('access tokens', () => {
  it('resolve to the approving user and role', async () => {
    const c = await register();
    const t = await tokensFor(c, 'u2');
    expect(await oauth.verifyAccessToken(t.access_token)).toMatchObject({ userId: 'u2', userRole: 'ADMIN' });
    const info = await oauth.oauthProvider.verifyAccessToken(t.access_token);
    expect(info).toMatchObject({ clientId: c.client_id, scopes: ['mcp'] });
  });

  it('are rejected when expired, revoked, unknown, or when a refresh token is presented', async () => {
    const c = await register();
    const t = await tokensFor(c);
    expect(await oauth.verifyAccessToken(t.refresh_token!)).toBeNull();
    expect(await oauth.verifyAccessToken('smo_at_unknown')).toBeNull();
    const row = db.oAuthToken.rows.find((r: any) => r.kind === 'access');
    row.expiresAt = new Date(Date.now() - 1);
    expect(await oauth.verifyAccessToken(t.access_token)).toBeNull();
    row.expiresAt = new Date(Date.now() + 60_000);
    row.revokedAt = new Date();
    expect(await oauth.verifyAccessToken(t.access_token)).toBeNull();
  });

  it('are accepted by bearer auth only where OAuth is allowed (/mcp)', async () => {
    const c = await register();
    const t = await tokensFor(c);
    const req = { headers: { authorization: `Bearer ${t.access_token}` } } as any;
    expect(await authenticateBearer(req)).toBeNull(); // e.g. /api/sysml/v2
    expect(await authenticateBearer(req, { allowOAuth: true })).toEqual({ userId: 'u1', userRole: 'EDITOR' });
  });
});

describe('refresh tokens', () => {
  it('rotate: the new pair works and the old refresh token is spent', async () => {
    const c = await register();
    const t1 = await tokensFor(c);
    const t2 = await oauth.oauthProvider.exchangeRefreshToken(c, t1.refresh_token!, undefined, new URL(RESOURCE));
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    expect(await oauth.verifyAccessToken(t2.access_token)).toMatchObject({ userId: 'u1' });
  });

  it('reuse of a rotated refresh token revokes the whole connection (invalid_grant)', async () => {
    const c = await register();
    const t1 = await tokensFor(c);
    const t2 = await oauth.oauthProvider.exchangeRefreshToken(c, t1.refresh_token!);
    await expect(oauth.oauthProvider.exchangeRefreshToken(c, t1.refresh_token!)).rejects.toMatchObject({ errorCode: 'invalid_grant' });
    expect(await oauth.verifyAccessToken(t2.access_token)).toBeNull();
    await expect(oauth.oauthProvider.exchangeRefreshToken(c, t2.refresh_token!)).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });

  it('rejects another client, scope escalation and expiry', async () => {
    const c = await register();
    const other = await register();
    const t = await tokensFor(c);
    await expect(oauth.oauthProvider.exchangeRefreshToken(other, t.refresh_token!)).rejects.toMatchObject({ errorCode: 'invalid_grant' });
    await expect(oauth.oauthProvider.exchangeRefreshToken(c, t.refresh_token!, ['mcp', 'offline_access']))
      .rejects.toMatchObject({ errorCode: 'invalid_scope' });
    db.oAuthToken.rows.find((r: any) => r.kind === 'refresh').expiresAt = new Date(Date.now() - 1);
    await expect(oauth.oauthProvider.exchangeRefreshToken(c, t.refresh_token!)).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });

  it('revocation (RFC 7009) revokes the family; unknown tokens are ignored', async () => {
    const c = await register();
    const t = await tokensFor(c);
    await oauth.oauthProvider.revokeToken!(c, { token: 'smo_rt_unknown' });
    await oauth.oauthProvider.revokeToken!(c, { token: t.refresh_token! });
    expect(await oauth.verifyAccessToken(t.access_token)).toBeNull();
  });
});

describe('connected apps', () => {
  it('lists live connections per client and disconnects them', async () => {
    const c = await register();
    const t = await tokensFor(c);
    await tokensFor(await register(), 'u2'); // another user's connection is not listed
    const list = await oauth.listConnections('u1');
    expect(list).toEqual([expect.objectContaining({ clientId: c.client_id, clientName: 'Claude', redirectHost: 'claude.ai' })]);
    await oauth.revokeConnection('u1', c.client_id);
    expect(await oauth.verifyAccessToken(t.access_token)).toBeNull();
    expect(await oauth.listConnections('u1')).toEqual([]);
    await expect(oauth.revokeConnection('u1', c.client_id)).rejects.toMatchObject({ status: 404 });
  });

  it('a user cannot disconnect another user\'s connection', async () => {
    const c = await register();
    const t = await tokensFor(c, 'u2');
    await expect(oauth.revokeConnection('u1', c.client_id)).rejects.toMatchObject({ status: 404 });
    expect(await oauth.verifyAccessToken(t.access_token)).not.toBeNull();
  });

  it('cleanup deletes requests and tokens expired for over a day', async () => {
    const c = await register();
    await tokensFor(c);
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    db.oAuthToken.rows[0].expiresAt = old;
    db.oAuthAuthRequest.rows[0].expiresAt = old;
    expect(await oauth.cleanupExpired()).toEqual({ requests: 1, tokens: 1 });
  });
});

describe('URLs follow APP_URL', () => {
  it('derives issuer, resource and consent page', () => {
    process.env.APP_URL = 'https://staging.example.com/';
    expect(oauth.oauthUrls()).toMatchObject({
      issuer: 'https://staging.example.com',
      resource: 'https://staging.example.com/mcp',
      consent: 'https://staging.example.com/oauth/consent',
      resourceMetadata: 'https://staging.example.com/.well-known/oauth-protected-resource/mcp',
    });
  });
});

/**
 * Sign-in clients (OAuthClient.kind = 'signin', e.g. payanda-plm) over real
 * HTTP: authorization code + PKCE, client_secret_post, userinfo, and the
 * token boundary (refused by /mcp and the SysML v2 API).
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

vi.mock('../db.js', async () => {
  const { createFakePrisma } = await import('../services/oauth-fake-prisma.js');
  return { prisma: createFakePrisma() };
});

import express from 'express';
import { createHash } from 'crypto';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import jwt from 'jsonwebtoken';
import { prisma } from '../db.js';

const db = prisma as any;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64url');
const CLIENT = 'payanda-plm';
const SECRET = 'x'.repeat(48);
const REDIRECT = 'https://plm.example.com/auth/callback';
let server: Server;
let base = '';
let webJwt = '';

beforeAll(async () => {
  process.env.JWT_SECRET = 'e2e-secret';
  const app = express();
  server = await new Promise<Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.APP_URL = base;

  const { oauthProtocolRouter, oauthAccountRouter } = await import('./oauth.js');
  const { default: mcpRoutes } = await import('./mcp.js');
  const { default: sysmlApiRoutes } = await import('./sysml-api.js');
  app.use(oauthProtocolRouter());
  app.use((req, res, next) => (req.path.startsWith('/mcp') ? next() : express.json()(req, res, next)));
  app.use('/api/oauth', oauthAccountRouter);
  app.use('/mcp', mcpRoutes);
  app.use('/api/sysml/v2', sysmlApiRoutes);

  db.addUser('user-1', 'EDITOR', 'muhlis@example.com', 'Muhlis');
  webJwt = jwt.sign({ userId: 'user-1', role: 'editor' }, 'e2e-secret', { algorithm: 'HS256', expiresIn: '1h' });
  await db.oAuthClient.create({
    data: {
      id: CLIENT, clientName: 'Payanda plm', redirectUris: [REDIRECT], kind: 'signin', secretHash: sha(SECRET),
      metadata: {
        client_id: CLIENT, client_name: 'Payanda plm', redirect_uris: [REDIRECT], grant_types: ['authorization_code'],
        response_types: ['code'], token_endpoint_auth_method: 'client_secret_post', scope: 'openid profile email',
      },
    },
  });
});

afterAll(async () => {
  await new Promise(r => server.close(r));
  delete process.env.APP_URL;
});

function pkce() {
  const verifier = b64url(Buffer.from('v'.repeat(32) + Math.random()));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

const authorize = (params: Record<string, string>) =>
  fetch(`${base}/api/oauth/authorize?${new URLSearchParams(params)}`, { redirect: 'manual' });

const form = (path: string, body: Record<string, string>) => fetch(`${base}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
});

/** Run /authorize and the consent page; return the code and the verifier. */
async function approvedCode() {
  const { verifier, challenge } = pkce();
  const r = await authorize({
    response_type: 'code', client_id: CLIENT, redirect_uri: REDIRECT, scope: 'openid profile email',
    state: 's1', code_challenge: challenge, code_challenge_method: 'S256',
  });
  expect(r.status).toBe(302);
  const consent = new URL(r.headers.get('location')!);
  expect(consent.pathname).toBe('/oauth/consent');
  const req = consent.searchParams.get('req')!;
  const info: any = await (await fetch(`${base}/api/oauth/requests/${req}`, { headers: { authorization: `Bearer ${webJwt}` } })).json();
  expect(info.data).toMatchObject({ clientName: 'Payanda plm', kind: 'signin', redirectHost: 'plm.example.com' });
  expect(info.data.scopes.sort()).toEqual(['email', 'openid', 'profile']);
  const d: any = await (await fetch(`${base}/api/oauth/consent`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${webJwt}` },
    body: JSON.stringify({ request: req, approve: true }),
  })).json();
  const back = new URL(d.data.redirectUrl);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get('state')).toBe('s1');
  return { code: back.searchParams.get('code')!, verifier };
}

const exchange = (code: string, verifier: string, extra: Record<string, string> = {}) => form('/api/oauth/token', {
  grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: CLIENT,
  client_secret: SECRET, ...extra,
});

describe('OAuth sign-in client (payanda-plm)', () => {
  it('metadata announces userinfo, client_secret_post and the sign-in scopes', async () => {
    const m: any = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(m.userinfo_endpoint).toBe(`${base}/api/oauth/userinfo`);
    expect(m.token_endpoint_auth_methods_supported).toContain('client_secret_post');
    expect(m.scopes_supported).toEqual(expect.arrayContaining(['openid', 'profile', 'email']));
  });

  it('refuses a redirect URI that is not registered exactly', async () => {
    const { challenge } = pkce();
    for (const uri of [`${REDIRECT}/x`, 'https://plm.example.com/auth/callback?a=1', 'https://evil.example.com/auth/callback']) {
      const r = await authorize({
        response_type: 'code', client_id: CLIENT, redirect_uri: uri, scope: 'openid',
        code_challenge: challenge, code_challenge_method: 'S256',
      });
      expect(r.status).toBe(400);
      expect(r.headers.get('location')).toBeNull();
    }
  });

  it('refuses /authorize without PKCE', async () => {
    const r = await authorize({ response_type: 'code', client_id: CLIENT, redirect_uri: REDIRECT, scope: 'openid' });
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get('location')!).searchParams.get('error')).toBe('invalid_request');
  });

  it('refuses scopes outside openid profile email', async () => {
    const { challenge } = pkce();
    const r = await authorize({
      response_type: 'code', client_id: CLIENT, redirect_uri: REDIRECT, scope: 'openid mcp',
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    expect(new URL(r.headers.get('location')!).searchParams.get('error')).toBe('invalid_scope');
  });

  it('no token without the right code_verifier or client secret; then one access token and no refresh token', async () => {
    const { code, verifier } = await approvedCode();

    const wrongVerifier = await exchange(code, pkce().verifier);
    expect(wrongVerifier.status).toBe(400);
    expect(((await wrongVerifier.json()) as any).error).toBe('invalid_grant');

    const noVerifier = await form('/api/oauth/token', {
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: CLIENT, client_secret: SECRET,
    });
    expect(noVerifier.status).toBe(400);

    const noSecret = await exchange(code, verifier, { client_secret: '' });
    expect(noSecret.status).toBe(401);
    expect(((await noSecret.json()) as any).error).toBe('invalid_client');
    const badSecret = await exchange(code, verifier, { client_secret: 'y'.repeat(48) });
    expect(badSecret.status).toBe(401);

    const ok = await exchange(code, verifier);
    expect(ok.status).toBe(200);
    const tokens: any = await ok.json();
    expect(tokens.access_token).toMatch(/^smo_at_/);
    expect(tokens.refresh_token).toBeUndefined();
    expect(tokens.expires_in).toBeLessThanOrEqual(300);

    const again = await exchange(code, verifier);
    expect(again.status).toBe(400); // single-use code
  });

  it('userinfo returns sub, name and email; /mcp and the SysML v2 API refuse the token', async () => {
    const { code, verifier } = await approvedCode();
    const { access_token }: any = await (await exchange(code, verifier)).json();
    const auth = { authorization: `Bearer ${access_token}` };

    const ui = await fetch(`${base}/api/oauth/userinfo`, { headers: auth });
    expect(ui.status).toBe(200);
    expect(await ui.json()).toEqual({ sub: 'user-1', name: 'Muhlis', email: 'muhlis@example.com' });

    const mcp = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    });
    expect(mcp.status).toBe(401);
    const api = await fetch(`${base}/api/sysml/v2/projects`, { headers: auth });
    expect(api.status).toBe(401);
  });

  it('userinfo refuses MCP tokens and garbage', async () => {
    await db.oAuthToken.create({
      data: {
        kind: 'access', tokenHash: sha('smo_at_mcp'), familyId: 'f', clientId: CLIENT, userId: 'user-1',
        scopes: ['mcp'], resource: `${base}/mcp`, expiresAt: new Date(Date.now() + 60_000),
      },
    });
    for (const t of ['smo_at_mcp', 'nonsense', '']) {
      const r = await fetch(`${base}/api/oauth/userinfo`, { headers: { authorization: `Bearer ${t}` } });
      expect(r.status).toBe(401);
    }
  });
});

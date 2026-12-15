/**
 * End to end over real HTTP: the MCP SDK's own OAuth client (client/auth.js,
 * the flow MCP clients such as Claude implement) against our authorization
 * server and the real /mcp route. Storage is the in-memory Prisma stand-in.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

vi.mock('../db.js', async () => {
  const { createFakePrisma } = await import('../services/oauth-fake-prisma.js');
  return { prisma: createFakePrisma() };
});

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import jwt from 'jsonwebtoken';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { prisma } from '../db.js';

const db = prisma as any;
let server: Server;
let base = '';
let webJwt = '';

/** Mirrors index.ts: protocol endpoints first, then JSON parser + CSRF rule, then account routes and /mcp. */
beforeAll(async () => {
  process.env.JWT_SECRET = 'e2e-secret';
  const app = express();
  server = await new Promise<Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.APP_URL = base;

  const { oauthProtocolRouter, oauthAccountRouter } = await import('./oauth.js');
  const { default: mcpRoutes } = await import('./mcp.js');
  app.use(oauthProtocolRouter());
  app.use((req, res, next) => (req.path.startsWith('/mcp') ? next() : express.json()(req, res, next)));
  app.use((req, res, next) => {
    if (req.path.startsWith('/mcp') || req.method === 'GET' || req.method === 'DELETE') return next();
    if (!(req.headers['content-type'] ?? '').includes('application/json')) { res.status(415).end(); return; }
    next();
  });
  app.use('/api/oauth', oauthAccountRouter);
  app.use('/mcp', mcpRoutes);

  db.addUser('user-1', 'EDITOR');
  webJwt = jwt.sign({ userId: 'user-1', role: 'editor' }, 'e2e-secret', { algorithm: 'HS256', expiresIn: '1h' });
});

afterAll(async () => {
  await new Promise(r => server.close(r));
  delete process.env.APP_URL;
});

class TestProvider implements OAuthClientProvider {
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = '';
  authUrl?: URL;
  get redirectUrl() { return 'http://localhost:43123/callback'; }
  get clientMetadata() {
    return { client_name: 'E2E Client', redirect_uris: ['http://localhost:43123/callback'], token_endpoint_auth_method: 'none' };
  }
  clientInformation() { return this.info; }
  saveClientInformation(i: OAuthClientInformationMixed) { this.info = i; }
  tokens() { return this.saved; }
  saveTokens(t: OAuthTokens) { this.saved = t; }
  redirectToAuthorization(u: URL) { this.authUrl = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

const mcpInit = (token?: string) => fetch(`${base}/mcp`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  },
  body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } },
  }),
});

describe('OAuth for remote MCP clients (SDK client, real HTTP)', () => {
  const provider = new TestProvider();
  let firstRefresh = '';

  it('unauthenticated /mcp answers 401 with the protected resource metadata pointer', async () => {
    const r = await mcpInit();
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
    const prm: any = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(prm).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [base] });
    const asm: any = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(asm).toMatchObject({
      issuer: base, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
      registration_endpoint: `${base}/api/oauth/register`, token_endpoint: `${base}/api/oauth/token`,
    });
  });

  it('discovers, registers (DCR) and redirects the user to /authorize', async () => {
    expect(await auth(provider, { serverUrl: `${base}/mcp` })).toBe('REDIRECT');
    expect(provider.info?.client_id).toBeTruthy();
    expect((provider.info as any).client_secret).toBeUndefined();
    expect(provider.authUrl!.pathname).toBe('/api/oauth/authorize');
    expect(provider.authUrl!.searchParams.get('code_challenge_method')).toBe('S256');
    expect(provider.authUrl!.searchParams.get('resource')).toBe(`${base}/mcp`);
  });

  it('the user approves on the consent page; the SDK exchanges the code for tokens', async () => {
    const a = await fetch(provider.authUrl!, { redirect: 'manual' });
    expect(a.status).toBe(302);
    const consent = new URL(a.headers.get('location')!);
    expect(consent.pathname).toBe('/oauth/consent');
    const req = consent.searchParams.get('req')!;

    // The consent API needs the signed-in web session.
    expect((await fetch(`${base}/api/oauth/requests/${req}`)).status).toBe(401);
    const info: any = await (await fetch(`${base}/api/oauth/requests/${req}`, { headers: { authorization: `Bearer ${webJwt}` } })).json();
    expect(info.data).toMatchObject({ clientName: 'E2E Client', redirectHost: 'localhost:43123' });

    const d: any = await (await fetch(`${base}/api/oauth/consent`, {
      method: 'POST',
      headers: { authorization: `Bearer ${webJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ request: req, approve: true }),
    })).json();
    const back = new URL(d.data.redirectUrl);
    expect(back.origin + back.pathname).toBe('http://localhost:43123/callback');

    expect(await auth(provider, { serverUrl: `${base}/mcp`, authorizationCode: back.searchParams.get('code')! })).toBe('AUTHORIZED');
    expect(provider.saved?.access_token).toMatch(/^smo_at_/);
    firstRefresh = provider.saved!.refresh_token!;
  });

  it('the access token opens an MCP session', async () => {
    const r = await mcpInit(provider.saved!.access_token);
    expect(r.status).toBe(200);
    expect(r.headers.get('mcp-session-id')).toBeTruthy();
  });

  it('the SDK refreshes; reusing the old refresh token is refused and ends the connection', async () => {
    expect(await auth(provider, { serverUrl: `${base}/mcp` })).toBe('AUTHORIZED');
    expect(provider.saved!.refresh_token).not.toBe(firstRefresh);

    const reuse = await fetch(`${base}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: firstRefresh, client_id: provider.info!.client_id }),
    });
    expect(reuse.status).toBe(400);
    expect(((await reuse.json()) as any).error).toBe('invalid_grant');
    expect((await mcpInit(provider.saved!.access_token)).status).toBe(401);
  });

  it('a Gemini-shaped client (client_secret_basic, several relays, id in a Basic header) connects', async () => {
    const gemini = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-4e8f06950cf3afd151056384';
    const reg = await fetch(`${base}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Gemini', token_endpoint_auth_method: 'client_secret_basic',
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: 'mcp offline_access openid profile email',
        redirect_uris: [gemini, gemini.replace('oauth-redirect.', 'oauth-redirect-sandbox.'), gemini.replace('/r/', '/a/')],
      }),
    });
    expect(reg.status).toBe(201);
    const client: any = await reg.json();
    expect(client).toMatchObject({ redirect_uris: [gemini], token_endpoint_auth_method: 'none' });
    expect(client.client_secret).toBeUndefined();

    const verifier = 'v'.repeat(64);
    const { createHash } = await import('crypto');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authUrl = new URL(`${base}/api/oauth/authorize`);
    for (const [k, v] of Object.entries({
      response_type: 'code', client_id: client.client_id, redirect_uri: gemini, code_challenge: challenge,
      code_challenge_method: 'S256', state: 'st', scope: 'mcp offline_access openid profile email', resource: `${base}/mcp`,
    })) authUrl.searchParams.set(k, v);
    const a = await fetch(authUrl, { redirect: 'manual' });
    expect(a.status).toBe(302);
    const req = new URL(a.headers.get('location')!).searchParams.get('req')!;
    const d: any = await (await fetch(`${base}/api/oauth/consent`, {
      method: 'POST',
      headers: { authorization: `Bearer ${webJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ request: req, approve: true }),
    })).json();
    const back = new URL(d.data.redirectUrl);
    expect(back.origin + back.pathname).toBe(gemini);

    const basic = Buffer.from(`${encodeURIComponent(client.client_id)}:`).toString('base64');
    const t = await fetch(`${base}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${basic}` },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: gemini,
        code_verifier: verifier, resource: `${base}/mcp`,
      }),
    });
    expect(t.status).toBe(200);
    const tokens: any = await t.json();
    expect(tokens.access_token).toMatch(/^smo_at_/);
    expect((await mcpInit(tokens.access_token)).status).toBe(200);
  });

  it('registration with a redirect URI outside the allowlist is refused', async () => {
    const r = await fetch(`${base}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'evil', redirect_uris: ['https://evil.example/cb'] }),
    });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toBe('invalid_client_metadata');
  });
});

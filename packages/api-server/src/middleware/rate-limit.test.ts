import type { AddressInfo } from 'net';
import { createServer, type Server } from 'http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ mcpToken: { findUnique: vi.fn() }, oAuthToken: { findUnique: vi.fn() } }));
vi.mock('../db.js', () => ({ prisma: db }));

import { readFileSync } from 'fs';
import { RATE_LIMIT } from '../config/constants.js';
import { platformLimiter, screenLimiter } from './rate-limit.js';

const SECRET = 'test-icin-uydurma-sir';
const rule = { windowMs: 60_000, max: 3 };
let server: Server; let base: string;
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv('JWT_SECRET', SECRET);
  const ok: express.RequestHandler = (_req, res) => { res.json({}); };
  const app = express().set('trust proxy', 1)
    .use('/screen', screenLimiter(rule, rule.max), ok).use('/platform', platformLimiter(rule, rule.max), ok);
  server = createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => { vi.unstubAllEnvs(); return new Promise(r => server.close(r)); });

const session = (userId: string, over: object = {}, secret = SECRET) =>
  jwt.sign({ userId, role: 'EDITOR', nonce: Math.random(), ...over }, secret, { algorithm: 'HS256', expiresIn: '1h' });
/** The statuses of `n` requests, each with a token of its own. */
const ask = async (path: string, n: number, token?: () => string, ip = '203.0.113.5') => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    out.push((await fetch(base + path, { headers: { 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token()}` } : {}) } })).status);
  }
  return out;
};
const FULL = [200, 200, 200, 429];

describe('general request limit', () => {
  it.each(['/screen', '/platform'])('%s: two users behind one address do not use up each other\'s quota', async (path) => {
    expect(await ask(path, 4, () => session('ada'))).toEqual(FULL);
    expect(await ask(path, 4, () => session('can'))).toEqual(FULL);
    expect(await ask(path, 4)).toEqual(FULL); // nor that of people not signed in
  });

  it('a user gains nothing with new tokens or another address', async () => {
    expect(await ask('/screen', 3, () => session('ada'))).toEqual([200, 200, 200]);
    expect(await ask('/screen', 1, () => session('ada'), '198.51.100.7')).toEqual([429]);
  });

  it.each<[string, () => string]>([
    ['made up', () => `x.${Math.random()}.z`],
    ['signed with another key', () => session(`u${Math.random()}`, {}, 'baska-uydurma-sir')],
    ['expired', () => jwt.sign({ userId: `u${Math.random()}`, exp: 1 }, SECRET)],
    ['issued for something else', () => session(`u${Math.random()}`, { purpose: 'sse' })],
    ['unsigned', () => jwt.sign({ userId: `u${Math.random()}` }, '', { algorithm: 'none' })],
  ])('invalid tokens count for the address: %s', async (_name, token) => {
    expect(await ask('/screen', 4, token)).toEqual(FULL);
    expect(await ask('/screen', 1)).toEqual([429]);
    expect(await ask('/screen', 1, () => session('ada'))).toEqual([200]);
  });

  it('the address is the one the proxy saw, not one the caller writes', async () => {
    expect(await ask('/screen', 3, undefined, '1.1.1.1, 203.0.113.5')).toEqual([200, 200, 200]);
    expect(await ask('/screen', 1, undefined, '2.2.2.2, 203.0.113.5')).toEqual([429]);
    expect(await ask('/screen', 1, undefined, '2.2.2.2')).toEqual([200]);
  });

  it('the live update connection counts for its user, whose token is in the address', async () => {
    await ask('/screen', 4); // the address is used up
    expect(await ask(`/screen?token=${session('ada', { purpose: 'sse' })}`, 1)).toEqual([200]);
    expect(await ask(`/screen?token=${session('ada')}`, 1)).toEqual([429]); // a session does not belong there
  });

  it('screens and other platforms have separate quotas', async () => {
    expect(await ask('/platform', 4, () => session('ada'))).toEqual(FULL);
    expect(await ask('/screen', 1, () => session('ada'))).toEqual([200]);
  });
});

describe('tokens kept in the database', () => {
  it('count for their user and are looked up once', async () => {
    db.mcpToken.findUnique.mockImplementation(async ({ where }: any) => ({ userId: where.token.slice(4, 7), revoked: false, expiresAt: null }));
    expect(await ask('/platform', 3, () => 'mcp_ada1')).toEqual([200, 200, 200]);
    expect(db.mcpToken.findUnique).toHaveBeenCalledTimes(1);
    expect(await ask('/platform', 1, () => 'mcp_ada2')).toEqual([429]); // another token of the same user
    expect(await ask('/platform', 1, () => 'mcp_can1')).toEqual([200]);
  });

  it('the service token counts for the service user', async () => {
    db.oAuthToken.findUnique.mockResolvedValue({ kind: 'service', userId: 'servis', revokedAt: null, expiresAt: new Date(Date.now() + 1e6), scopes: [] });
    expect(await ask('/platform', 4, () => 'smo_sv_1')).toEqual(FULL);
    expect(await ask('/platform', 1)).toEqual([200]);
  });

  it.each([
    ['unknown', null], ['revoked', { userId: 'ada', revoked: true, expiresAt: null }], ['expired', { userId: 'ada', revoked: false, expiresAt: new Date(0) }],
  ])('%s ones count for the address, and stop reaching the database when it is used up', async (_name, row) => {
    db.mcpToken.findUnique.mockResolvedValue(row);
    expect(await ask('/platform', 6, () => `mcp_${Math.random()}`)).toEqual([...FULL, 429, 429]);
    expect(db.mcpToken.findUnique).toHaveBeenCalledTimes(3);
  });

  it('a database failure is not an error of the limiter', async () => {
    db.mcpToken.findUnique.mockRejectedValue(new Error('down'));
    expect(await ask('/platform', 1, () => 'mcp_x')).toEqual([200]);
  });

  it('do not open a quota of their own on the screens, which refuse them', async () => {
    expect(await ask('/screen', 4, () => `mcp_${Math.random()}`)).toEqual(FULL);
    expect(db.mcpToken.findUnique).not.toHaveBeenCalled();
  });
});

describe('with the server\'s own numbers', () => {
  // What the web client asks when a file is opened; EditorPage.requests.test.tsx (web-client) pins the same list.
  const opening = (f: string) => [
    '/projects/p1', '/projects/p1/files', `/projects/p1/files/${f}`, `/projects/p1/files/${f}/part-numbers`, `/projects/p1/files/context/${f}`,
    `/projects/p1/files/${f}/sse-token`, `/projects/p1/files/${f}/events`, `/projects/p1/element-locks/files/${f}/locks`, '/notifications/summary',
  ];
  const projectsPage = ['/projects', '/startups', '/project-shares/invitations', '/project-shares/awaiting-confirmation', '/projects/p1/files', '/notifications/summary'];
  const serve = async (run: (at: string) => Promise<void>) => {
    const own = createServer(express()
      .use('/api', screenLimiter(RATE_LIMIT.api, RATE_LIMIT.apiUser.max), (_q, r) => { r.json({}); })
      .use('/platform', platformLimiter(RATE_LIMIT.api, RATE_LIMIT.platform.max), (_q, r) => { r.json({}); }));
    await new Promise<void>(r => own.listen(0, '127.0.0.1', r));
    try { await run(`http://127.0.0.1:${(own.address() as AddressInfo).port}`); } finally { await new Promise(r => own.close(r)); }
  };

  it('ten files opened in a minute from the projects page are not refused, even when every request goes twice', async () => {
    await serve(async (at) => {
      const headers = { Authorization: `Bearer ${session('ada')}` };
      const refused: string[] = [];
      for (let i = 0; i < 10; i++) {
        for (const path of [...(i % 2 ? [] : projectsPage), ...opening(`f${i}`)].flatMap(x => [x, x])) {
          if ((await fetch(`${at}/api${path}`, { headers })).status !== 200) refused.push(path);
        }
      }
      expect(refused).toEqual([]);
    });
  });

  it.each(['/api', '/platform'])('%s: without a valid token an address stops at 100', async (path) => {
    await serve(async (at) => {
      const got: number[] = [];
      for (let i = 0; i < 101; i++) got.push((await fetch(at + path, { headers: i % 2 ? { Authorization: `Bearer x.${i}.z` } : {} })).status);
      expect(got.filter(s => s === 200)).toHaveLength(100);
      expect(got[100]).toBe(429);
    });
  });
});

it('the server uses them so: sign-in, registration and AI chat still count per address, one count per request', () => {
  const index = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
  expect(index).toContain("const authLimiter = rateLimit({\n  ...RATE_LIMIT.auth,".replace(/\n/g, index.includes('\r\n') ? '\r\n' : '\n'));
  for (const p of ['login', 'google', 'forgot-password', 'reset-password']) expect(index).toContain(`app.use('/api/auth/${p}', authLimiter)`);
  expect(index).toContain("app.use('/api/auth/register', registerLimiter)");
  expect(index).toContain("app.use('/api/ai', aiChatLimiter");
  for (const p of ['/api/sysml/v2', '/events/v1', '/api/gorunum/v1', '/api/payanda/v1']) expect(index).toContain(`'${p}', platformLimiter`);
  expect(index).not.toMatch(/'\/api\/projects\/[^']+', apiLimiter/); // already counted by /api/projects
});

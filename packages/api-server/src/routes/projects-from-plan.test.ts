import { createServer, type Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const createProjectFromPlan = vi.hoisted(() => vi.fn());
const signedIn = vi.hoisted(() => ({ value: true }));
vi.mock('../db.js', () => ({ prisma: {} }));
vi.mock('../extensions/routes.js', () => ({ createProjectFromPlan, setPayandaLink: vi.fn() }));
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req: any, res: any, next: any) => { if (!signedIn.value) return res.status(401).json({}); req.userId = 'user-a'; next(); },
}));

import router from './projects.js';
import { errorHandler } from '../middleware/error.js';

let server: Server; let url: string;
beforeAll(async () => {
  const app = express().use(express.json()).use('/projects', router).use(errorHandler);
  server = createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/projects/from-plan`;
});
afterAll(() => new Promise(r => server.close(r)));
beforeEach(() => { createProjectFromPlan.mockReset(); signedIn.value = true; });
const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('POST /projects/from-plan', () => {
  it('201 for a new project, 200 for the one the draft already has; only its id is answered', async () => {
    createProjectFromPlan.mockResolvedValueOnce({ id: 'p1', created: true }).mockResolvedValueOnce({ id: 'p1', created: false });
    const first = await post({ name: ' Zil ', planDraft: 'pd_1-A' });
    expect([first.status, await first.json()]).toEqual([201, { data: { id: 'p1', created: true } }]);
    expect((await post({ name: 'Zil', planDraft: 'pd_1-A' })).status).toBe(200);
    expect(createProjectFromPlan).toHaveBeenNthCalledWith(1, 'user-a', 'Zil', 'pd_1-A');
  });

  it.each([
    [{ name: 'Zil' }], [{ name: 'Zil', planDraft: '' }], [{ name: 'Zil', planDraft: 'a b' }], [{ name: 'Zil', planDraft: 'a\n' }],
    [{ name: 'Zil', planDraft: 'x'.repeat(65) }], [{ name: 'Zil', planDraft: 5 }],
    [{ name: '  ', planDraft: 'pd-1' }], [{ name: 'x'.repeat(201), planDraft: 'pd-1' }], [{ planDraft: 'pd-1' }],
  ])('refuses %j', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(createProjectFromPlan).not.toHaveBeenCalled();
  });

  it('needs a session', async () => {
    signedIn.value = false;
    expect((await post({ name: 'Zil', planDraft: 'pd-1' })).status).toBe(401);
    expect(createProjectFromPlan).not.toHaveBeenCalled();
  });
});

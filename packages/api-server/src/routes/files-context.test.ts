import { createServer } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { expect, it, vi } from 'vitest';

vi.mock('../db.js', () => ({ prisma: {} }));
vi.mock('../middleware/auth.js', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.userId = 'u1'; next(); } }));
vi.mock('../lib/auth-helpers.js', () => ({ assertProjectAccess: vi.fn(), assertWriteAccess: vi.fn() }));
vi.mock('../services/examples-sync.js', () => ({ syncFileToDisk: vi.fn(), removeFileFromDisk: vi.fn(), renameFileOnDisk: vi.fn() }));
vi.mock('../services/file-ops.js', () => ({ siblingContents: vi.fn(async () => [{ name: 'B.sysml', content: 'package B {}' }]) }));

import { assertProjectAccess } from '../lib/auth-helpers.js';
import { errorHandler } from '../middleware/error.js';
import { siblingContents } from '../services/file-ops.js';
import router from './files.js';

it('GET /files/context/:fileId gives the other files only to someone who can read the project', async () => {
  const server = createServer(express().use('/projects/:projectId/files', router).use(errorHandler));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const ask = () => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/p1/files/context/f1`);
  try {
    vi.mocked(assertProjectAccess).mockResolvedValueOnce({ allowed: false } as never);
    expect((await ask()).status).toBe(404);
    expect(siblingContents).not.toHaveBeenCalled();
    vi.mocked(assertProjectAccess).mockResolvedValueOnce({ allowed: true } as never);
    expect(await (await ask()).json()).toEqual({ data: [{ name: 'B.sysml', content: 'package B {}' }] });
    expect(siblingContents).toHaveBeenCalledWith('p1', 'f1');
  } finally {
    await new Promise(r => server.close(r));
  }
});

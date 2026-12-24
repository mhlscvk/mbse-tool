import { describe, it, expect } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import platformRoutes from './platform.js';

describe('GET /.well-known/platform.json', () => {
  it('says which platform this is and where its contracts are', async () => {
    const server = express().use(platformRoutes).listen(0);
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/.well-known/platform.json`);
    const body = await res.json() as { yuzler: { api: { sozlesme: string }[] } };
    server.close();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ protokol: '1', platform: 'systemodel', depo: 'mhlscvk/mbse-tool' });
    expect(body.yuzler.api[0].sozlesme).toBe('mhlscvk/mbse-tool:sozlesme/gorunum/v1/sema.json');
  });
});

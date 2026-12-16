import { describe, it, expect } from 'vitest';
import { ContextCache, renderHttpRequest, emptyPackages } from './diagram-request.js';

const MAIN = 'package Main {\n  private import Core::*;\n  part p : Engine;\n}';
const CORE = 'package Core {\n  part def Engine;\n}';
const CTX = 'ctx-0123456789';

type Msg = { kind: string; message?: string; diagnostics?: { message: string }[] };
const text = (r: Msg) => (r.diagnostics ?? []).map((d) => d.message).join('\n');

async function render(body: unknown, cache = new ContextCache()) {
  const r = await renderHttpRequest(body, cache);
  return { status: r.status, msg: r.body as Msg };
}

describe('HTTPS fallback: renderHttpRequest', () => {
  it('answers a parse with the same model message as the WebSocket', async () => {
    const { status, msg } = await render({ kind: 'parse', uri: 'test://t', content: 'part def A;' });
    expect(status).toBe(200);
    expect(msg.kind).toBe('model');
  });

  it('answers clear for an empty model', async () => {
    const { msg } = await render({ kind: 'parse', uri: 'test://t', content: '' });
    expect(msg.kind).toBe('clear');
  });

  it('rejects anything but a parse request', async () => {
    const { status, msg } = await render({ kind: 'model', model: { nodes: [] } });
    expect(status).toBe(400);
    expect(msg.kind).toBe('error');
  });

  it('returns an error message for non-string content', async () => {
    const { msg } = await render({ kind: 'parse', uri: 'test://t', content: 42 });
    expect(msg).toEqual({ kind: 'error', message: 'Invalid request: uri and content must be strings' });
  });

  it('resolves sibling packages sent with the request and caches them under contextId', async () => {
    const cache = new ContextCache();
    const first = await render({ kind: 'parse', uri: 'file://main', content: MAIN, contextId: CTX, files: [{ name: 'Core.sysml', content: CORE }] }, cache);
    expect(first.msg.kind).toBe('model');
    expect(text(first.msg)).not.toMatch(/not a recognized standard library package/);

    // Later requests name the context only.
    const second = await render({ kind: 'parse', uri: 'file://main', content: MAIN, contextId: CTX }, cache);
    expect(second.msg.kind).toBe('model');
    expect(text(second.msg)).not.toMatch(/not a recognized standard library package/);
  });

  it('without context, a sibling package import is not recognized', async () => {
    const { msg } = await render({ kind: 'parse', uri: 'file://main', content: MAIN });
    expect(text(msg)).toMatch(/Package 'Core' is not a recognized standard library package/);
  });

  it('asks for the files again when it does not know the contextId', async () => {
    const { status, msg } = await render({ kind: 'parse', uri: 'file://main', content: MAIN, contextId: CTX });
    expect(status).toBe(200);
    expect(msg).toEqual({ kind: 'context-missing' });
  });

  it('rejects a malformed contextId or file list', async () => {
    expect((await render({ kind: 'parse', uri: 'u', content: 'x', contextId: '../etc' })).status).toBe(400);
    expect((await render({ kind: 'parse', uri: 'u', content: 'x', contextId: CTX, files: [{ name: 'x', content: 1 }] })).status).toBe(400);
  });
});

describe('HTTPS fallback: ContextCache', () => {
  it('evicts the least recently used context beyond its size', () => {
    const cache = new ContextCache(2);
    cache.set('a', emptyPackages());
    cache.set('b', emptyPackages());
    cache.get('a'); // a is now more recent than b
    cache.set('c', emptyPackages());
    expect(cache.get('a')).toBeDefined();
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBeDefined();
    expect(cache.size).toBe(2);
  });

  it('forgets a context after its time to live', () => {
    let now = 0;
    const cache = new ContextCache(10, 1000, () => now);
    cache.set('a', emptyPackages());
    now = 999;
    expect(cache.get('a')).toBeDefined(); // refreshed at 999
    now = 2000;
    expect(cache.get('a')).toBeUndefined();
  });
});

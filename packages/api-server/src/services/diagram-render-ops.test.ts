import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { forwardDiagramRender } from './diagram-render-ops.js';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  delete process.env.INTERNAL_API_TOKEN;
  delete process.env.DIAGRAM_SERVICE_URL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.INTERNAL_API_TOKEN;
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('forwardDiagramRender', () => {
  it('posts the body to diagram-service /internal/render and returns its answer', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { kind: 'clear' }));
    const body = { kind: 'parse', uri: 'u', content: '' };
    const r = await forwardDiagramRender(body);
    expect(r).toEqual({ status: 200, body: { kind: 'clear' } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:3002/internal/render');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(body);
    expect(init.headers['x-internal-token']).toBeUndefined();
  });

  it('sends the internal token and honours DIAGRAM_SERVICE_URL', async () => {
    process.env.INTERNAL_API_TOKEN = 'test-token';
    process.env.DIAGRAM_SERVICE_URL = 'http://127.0.0.1:9999/';
    fetchMock.mockResolvedValue(jsonResponse(200, { kind: 'context-missing' }));
    const r = await forwardDiagramRender({ kind: 'parse' });
    expect(r.body).toEqual({ kind: 'context-missing' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:9999/internal/render');
    expect(init.headers['x-internal-token']).toBe('test-token');
  });

  it('passes a 400 error message through to the client', async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { kind: 'error', message: 'Invalid request: contextId' }));
    const r = await forwardDiagramRender({ kind: 'parse' });
    expect(r).toEqual({ status: 400, body: { kind: 'error', message: 'Invalid request: contextId' } });
  });

  it('maps other diagram-service failures to 503', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'forbidden' }));
    await expect(forwardDiagramRender({ kind: 'parse' })).rejects.toMatchObject({ status: 503 });
  });

  it('maps an unreachable diagram-service to 503', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(forwardDiagramRender({ kind: 'parse' })).rejects.toMatchObject({ status: 503, message: 'Diagram service unavailable' });
  });
});

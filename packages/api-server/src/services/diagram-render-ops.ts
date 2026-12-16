/**
 * HTTPS fallback for the diagram channel. Some networks (corporate proxies)
 * block WebSocket upgrades on `/diagram`; the web client then posts the same
 * parse request to `/api/diagram/render`, which nginx already routes to this
 * server. We forward it to diagram-service's loopback-only
 * `POST /internal/render` and return its answer unchanged.
 */
import type { DiagramHttpResponse } from '@systemodel/shared-types';
import { DIAGRAM_RENDER_TIMEOUT_MS } from '../config/constants.js';
import { ServiceUnavailable } from '../lib/errors.js';

function diagramServiceUrl(): string {
  return (process.env.DIAGRAM_SERVICE_URL ?? 'http://localhost:3002').replace(/\/+$/, '');
}

/** Forward a render request; returns diagram-service's status and JSON body. */
export async function forwardDiagramRender(body: unknown): Promise<{ status: number; body: DiagramHttpResponse }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;

  let res: Response;
  try {
    res = await fetch(`${diagramServiceUrl()}/internal/render`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(DIAGRAM_RENDER_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw ServiceUnavailable(timedOut
      ? `Diagram service timed out after ${DIAGRAM_RENDER_TIMEOUT_MS / 1000}s`
      : 'Diagram service unavailable');
  }
  // 400 carries a { kind: 'error' } message for the client; anything else is ours.
  if (!res.ok && res.status !== 400) throw ServiceUnavailable(`Diagram service returned HTTP ${res.status}`);
  return { status: res.status, body: await res.json() as DiagramHttpResponse };
}

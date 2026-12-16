import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage, Server } from 'http';
import type { DiagramMessage } from '@systemodel/shared-types';
import type { ExternalPackages } from './diagnostics/project-diagnostics.js';
import { renderRequest, contextPackages, emptyPackages, CONTEXT_FILES_ERROR, type RenderRequest } from './diagram-request.js';

// Incoming message from browser
type DiagramRequest =
  | RenderRequest
  // The open file's sibling files: their packages resolve `import Sibling::*`
  // in every later parse on this connection (same rules as MCP get_diagnostics).
  | { kind: 'context'; files: { name: string; content: string }[] };

const MAX_PAYLOAD = 10 * 1024 * 1024; // 10 MB
const MAX_CONNECTIONS_PER_IP = 20;
const MAX_MESSAGES_PER_MINUTE = 120;

export function createDiagramWebSocketServer(server: Server, allowedOrigins: string[] = []): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/diagram',
    maxPayload: MAX_PAYLOAD,
    verifyClient: ({ origin }, cb) => {
      if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
        cb(false, 403, 'Origin not allowed');
        return;
      }
      cb(true);
    },
  });

  // Track connections per IP for basic abuse prevention
  const connectionsPerIp = new Map<string, number>();

  console.log(`[Diagram WS] WebSocket server attached on /diagram`);

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const clientIp = req.socket.remoteAddress ?? 'unknown';

    // Connection-per-IP limit
    const current = connectionsPerIp.get(clientIp) ?? 0;
    if (current >= MAX_CONNECTIONS_PER_IP) {
      ws.close(1008, 'Too many connections');
      return;
    }
    connectionsPerIp.set(clientIp, current + 1);

    // Per-connection rate limiting
    let messageCount = 0;
    const rateLimitInterval = setInterval(() => { messageCount = 0; }, 60_000);

    // Packages of the open file's siblings (set by a `context` message).
    let siblingPackages: ExternalPackages = emptyPackages();

    const send = (msg: DiagramMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    ws.on('message', async (raw) => {
      // Rate limit
      messageCount++;
      if (messageCount > MAX_MESSAGES_PER_MINUTE) {
        send({ kind: 'error', message: 'Rate limit exceeded' });
        return;
      }

      try {
        const rawStr = raw.toString();
        // Reject oversized messages that somehow bypass maxPayload
        if (rawStr.length > MAX_PAYLOAD) {
          send({ kind: 'error', message: 'Message too large' });
          return;
        }

        const request: DiagramRequest = JSON.parse(rawStr);

        if (request.kind === 'context') {
          const merged = contextPackages(request.files);
          if (!merged) {
            send({ kind: 'error', message: CONTEXT_FILES_ERROR });
            return;
          }
          siblingPackages = merged;
          return; // no reply: the client re-sends its parse request
        }

        send(await renderRequest(request, siblingPackages));
      } catch (err) {
        // Sanitize error — never leak internal details to client
        const internal = err instanceof Error ? err.message : String(err);
        console.error('[Diagram WS] Error processing request:', internal);
        send({ kind: 'error', message: 'Failed to process request' });
      }
    });

    ws.on('close', () => {
      clearInterval(rateLimitInterval);
      const count = connectionsPerIp.get(clientIp) ?? 1;
      if (count <= 1) connectionsPerIp.delete(clientIp);
      else connectionsPerIp.set(clientIp, count - 1);
    });

    ws.on('error', () => {
      clearInterval(rateLimitInterval);
    });
  });

  return wss;
}

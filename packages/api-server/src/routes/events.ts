/**
 * GET /events/v1 (contract sozlesme/olaylar/v1). Bearer: session JWT or mcp_ token; a `sysml-api:read` token is
 * enough, since the stream only names what that token can already read. Errors use the protocol's error shape.
 */
import { Router, type IRouter, type Response } from 'express';
import { authenticateBearer } from '../lib/request-auth.js';
import { readEvents, EventCursorError } from '../services/events.js';
import {
  TOKEN_SCOPE_SYSML_API_READ, EVENTS_PAGE_DEFAULT, EVENTS_PAGE_MAX, EVENTS_WAIT_MAX_MS,
} from '../config/constants.js';

const router: IRouter = Router();

function sendError(res: Response, status: number, kod: string, ileti: string, ipucu: string | null = null): void {
  res.status(status).json({ kaynak: 'Systemodel', onem: 'hata', kod, ileti, ipucu, arac: null });
}

const intParam = (value: unknown, fallback: number, max: number) => {
  const n = typeof value === 'string' && /^\d{1,6}$/.test(value) ? Number(value) : fallback;
  return Math.min(Math.max(n, 0), max);
};

router.get('/', async (req, res) => {
  try {
    const user = await authenticateBearer(req, { acceptScope: TOKEN_SCOPE_SYSML_API_READ });
    if (!user) { sendError(res, 401, 'kimlik-gerekli', 'Geçerli bir Bearer belirteci gerekli.'); return; }
    let closed = false;
    res.on('close', () => { closed = true; });
    res.json(await readEvents(user.userId, {
      cursor: typeof req.query.imlec === 'string' && req.query.imlec ? req.query.imlec : undefined,
      limit: intParam(req.query.adet, EVENTS_PAGE_DEFAULT, EVENTS_PAGE_MAX) || EVENTS_PAGE_DEFAULT,
      waitMs: intParam(req.query.bekle, 0, EVENTS_WAIT_MAX_MS / 1000) * 1000,
      aborted: () => closed,
    }));
  } catch (err) {
    if (err instanceof EventCursorError) {
      sendError(res, err.status, err.code, err.message, 'İmleç göndermeden baştan okuyun.');
      return;
    }
    console.error('[events]', err instanceof Error ? err.message : err);
    sendError(res, 500, 'ic-hata', 'İç hata.');
  }
});

export default router;

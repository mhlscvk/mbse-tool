/**
 * The general request limit, counted per caller. A request with a valid token counts for its user, so people behind
 * one address (an office, a proxy) do not use up each other's quota, and changing tokens gains nothing. Everything
 * else (no token, an invalid or expired one) counts for the IP address.
 * This only picks the counter: the routes check the token themselves.
 */
import { createHash } from 'crypto';
import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RATE_LIMIT_CALLER_CACHE_MAX, RATE_LIMIT_CALLER_CACHE_MS } from '../config/constants.js';
import { storedTokenUser } from '../lib/request-auth.js';
import { verifySignedToken } from '../lib/signed-token.js';

/** What an address may ask; a user's own, higher number is given next to it. */
interface Rule { windowMs: number; max: number }

const ipKey = (req: Request) => `ip:${ipKeyGenerator(req.ip ?? '')}`;
const bearer = (req: Request) => (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined);

/** The user of a token signed here: a session, or the short-lived one in an EventSource address. No database. */
function signedUser(req: Request): string | undefined {
  const secret = process.env.JWT_SECRET;
  const token = bearer(req);
  const sse = !token && typeof req.query.token === 'string' ? req.query.token : undefined;
  if (!secret || !(token ?? sse)) return undefined;
  try {
    return token ? verifySignedToken(token, secret).userId : verifySignedToken(sse!, secret, 'sse').userId;
  } catch {
    return undefined;
  }
}

function callerLimiter(rule: Rule, userMax: number, userOf: (req: Request) => string | undefined | Promise<string | undefined>) {
  const signedIn = new WeakSet<Request>();
  return rateLimit({
    windowMs: rule.windowMs, standardHeaders: true, legacyHeaders: false,
    keyGenerator: async (req) => {
      const user = await userOf(req);
      if (user) signedIn.add(req); else signedIn.delete(req);
      return user ? `user:${user}` : ipKey(req);
    },
    limit: (req) => (signedIn.has(req) ? userMax : rule.max), // asked after the key
  });
}

/** For the screens: sessions. */
export const screenLimiter = (rule: Rule, userMax: number) => callerLimiter(rule, userMax, signedUser);

/** For the endpoints other platforms read: sessions and the tokens kept in the database. */
export function platformLimiter(rule: Rule, userMax: number) {
  const known = new Map<string, { user: string; until: number }>();

  const storedUser = async (req: Request): Promise<string | undefined> => {
    const token = bearer(req);
    if (!token) return undefined;
    const id = createHash('sha256').update(token).digest('hex');
    const seen = known.get(id);
    if (seen && seen.until > Date.now()) return seen.user;
    known.delete(id);
    // An address that used up its quota gets no more look-ups: guessing tokens must not load the database.
    const used = await limiter.getKey(ipKey(req));
    if (used && used.totalHits >= rule.max && (used.resetTime?.getTime() ?? 0) > Date.now()) return undefined;
    const user = await storedTokenUser(token).catch(() => null);
    if (!user) return undefined;
    if (known.size >= RATE_LIMIT_CALLER_CACHE_MAX) known.clear();
    known.set(id, { user, until: Date.now() + RATE_LIMIT_CALLER_CACHE_MS });
    return user;
  };

  const limiter = callerLimiter(rule, userMax, async (req) => signedUser(req) ?? await storedUser(req));
  return limiter;
}

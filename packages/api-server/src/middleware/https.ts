import type { NextFunction, Request, Response } from 'express';

/** The site's own host from APP_URL; null when it is missing, malformed or local (development). */
function siteHost(appUrl: string | undefined): string | null {
  try {
    const { host, hostname } = new URL(appUrl ?? '');
    const local = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';
    return local || !host ? null : host;
  } catch {
    return null;
  }
}

/** Sends a plain-HTTP request to the same path over HTTPS, on the site's own host rather than the one the request names. */
export function requireHttps(appUrl = process.env.APP_URL) {
  const site = siteHost(appUrl);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.get('x-forwarded-proto') === 'https') { next(); return; }
    const path = req.url.startsWith('/') ? req.url : '/';
    res.redirect(`https://${site ?? req.get('host')}${path}`);
  };
}

import jwt from 'jsonwebtoken';

/** What a signed token may be used for besides a session. */
export type TokenPurpose = 'sse';

export interface TokenClaims { userId: string; role?: string }

/**
 * Checks a token this server signed; throws when it is invalid or expired. Every signed token is checked here.
 * Without `purpose` only a session token passes, which carries none; with it, only a token issued for that purpose.
 */
export function verifySignedToken(token: string, secret: string, purpose?: TokenPurpose): TokenClaims {
  const claims = jwt.verify(token, secret, { algorithms: ['HS256'] }) as TokenClaims & { purpose?: unknown };
  if (claims.purpose !== purpose) throw new jwt.JsonWebTokenError('token issued for another purpose');
  return { userId: claims.userId, role: claims.role };
}

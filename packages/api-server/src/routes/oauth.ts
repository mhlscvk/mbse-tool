/**
 * OAuth 2.0 for remote MCP clients (see services/oauth-ops.ts).
 *
 * oauthProtocolRouter: the protocol endpoints, mounted at the app root BEFORE
 * the JSON body parser and the CSRF Content-Type rule. They are called
 * cross-origin by design (no cookies; protected by PKCE, codes and tokens),
 * and /token is form-encoded per RFC 6749.
 *   GET  /.well-known/oauth-authorization-server        (RFC 8414)
 *   GET  /.well-known/oauth-protected-resource[/mcp]    (RFC 9728)
 *   GET  /api/oauth/authorize   → consent page
 *   POST /api/oauth/token       code / refresh_token grants
 *   POST /api/oauth/register    dynamic client registration (RFC 7591)
 *   POST /api/oauth/revoke      (RFC 7009)
 *   GET  /api/oauth/userinfo    sign-in clients only (sub, name, email)
 *
 * oauthAccountRouter (/api/oauth, signed-in web user, JSON + CSRF rules):
 *   GET    /requests/:id            consent page data
 *   POST   /consent                 {request, approve} → {redirectUrl}
 *   GET    /connections             connected apps
 *   DELETE /connections/:clientId   disconnect
 */
import express, { Router, type IRouter, type RequestHandler } from 'express';
import { z } from 'zod';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import { metadataHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../lib/errors.js';
import * as oauth from '../services/oauth-ops.js';
import { issueServiceToken } from '../services/service-identity.js';
import rateLimit from 'express-rate-limit';
import { OAUTH_SCOPES, OAUTH_SIGNIN_SCOPES, RATE_LIMIT } from '../config/constants.js';

/** RFC 8414 authorization server metadata. Endpoints live under /api/oauth. */
export function authorizationServerMetadata() {
  const u = oauth.oauthUrls();
  return {
    issuer: u.issuer,
    authorization_endpoint: `${u.api}/authorize`,
    token_endpoint: `${u.api}/token`,
    registration_endpoint: `${u.api}/register`,
    revocation_endpoint: `${u.api}/revoke`,
    userinfo_endpoint: u.userinfo,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    // none: public MCP clients; client_secret_post: pre-registered sign-in clients
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: [...OAUTH_SCOPES, ...OAUTH_SIGNIN_SCOPES],
    authorization_response_iss_parameter_supported: true,
  };
}

/** RFC 9728 protected resource metadata for the MCP endpoint. */
export function protectedResourceMetadata() {
  const u = oauth.oauthUrls();
  return {
    resource: u.resource,
    authorization_servers: [u.issuer],
    scopes_supported: ['mcp'],
    bearer_methods_supported: ['header'],
    resource_name: 'Systemodel MCP',
  };
}

/** id and secret from an `Authorization: Basic` header, form-decoded (RFC 6749 §2.3.1). */
export function basicCredentials(header: string | undefined): { id: string; secret: string } | null {
  if (!header || !/^Basic /i.test(header)) return null;
  const raw = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  const i = raw.indexOf(':');
  if (i <= 0) return null;
  try {
    const dec = (v: string) => decodeURIComponent(v.replace(/\+/g, ' '));
    const id = dec(raw.slice(0, i));
    return id && id.length <= 100 ? { id, secret: dec(raw.slice(i + 1)) } : null;
  } catch {
    return null;
  }
}

/**
 * Sign-in clients are confidential: check their client_secret before the SDK
 * handler, which compares secrets in plain text and so is never given one
 * (the store keeps only a hash). Other clients pass through unchanged.
 */
function confidentialClientAuth(): RequestHandler[] {
  return [
    express.urlencoded({ extended: false }),
    (req, _res, next) => {
      // client_secret_basic: a client that sends its id in the Authorization
      // header instead of the body (RFC 6749 §2.3.1). The SDK handler reads the
      // body only, so copy the id (and secret) there; the body wins if it has one.
      // A public client's secret is ignored by the SDK; a sign-in client's is
      // checked below.
      const basic = basicCredentials(req.headers.authorization);
      const body = (req.body ?? (req.body = {})) as Record<string, unknown>;
      if (basic && body.client_id === undefined) {
        body.client_id = basic.id;
        if (body.client_secret === undefined && basic.secret) body.client_secret = basic.secret;
      }
      next();
    },
    (req, res, next) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      oauth.checkClientSecret(body.client_id, body.client_secret).then((r) => {
        if (r === 'invalid') {
          res.status(401).set('Cache-Control', 'no-store')
            .json({ error: 'invalid_client', error_description: 'Invalid client credentials' });
          return;
        }
        next();
      }).catch(next);
    },
  ];
}

/**
 * grant_type=client_credentials for Payanda's service client (services/service-identity.ts);
 * the SDK token handler does not know this grant. Every other grant passes through.
 */
function clientCredentialsGrant(): RequestHandler[] {
  const limiter = rateLimit({ ...RATE_LIMIT.api, standardHeaders: true, legacyHeaders: false });
  return [
    express.urlencoded({ extended: false }),
    (req, res, next) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (req.method !== 'POST' || body.grant_type !== 'client_credentials') { next(); return; }
      limiter(req, res, () => {
        const basic = basicCredentials(req.headers.authorization);
        issueServiceToken(body.client_id ?? basic?.id, body.client_secret ?? basic?.secret, body.scope).then((r) => {
          res.set('Cache-Control', 'no-store');
          if (!r.ok) { res.status(r.status).json({ error: r.error, error_description: r.description }); return; }
          res.json({ access_token: r.accessToken, token_type: 'Bearer', expires_in: r.expiresIn, scope: r.scope });
        }).catch(next);
      });
    },
  ];
}

/** GET /api/oauth/userinfo with a sign-in client's Bearer token. */
const userinfoHandler: RequestHandler = (req, res, next) => {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : '';
  oauth.userinfo(token).then((info) => {
    res.set('Cache-Control', 'no-store');
    if (!info) {
      res.status(401).set('WWW-Authenticate', 'Bearer error="invalid_token"').json({ error: 'invalid_token' });
      return;
    }
    res.json(info);
  }).catch(next);
};

export function oauthProtocolRouter(): IRouter {
  const router: IRouter = Router();
  const asMeta = metadataHandler(authorizationServerMetadata());
  const prMeta = metadataHandler(protectedResourceMetadata());
  router.use('/.well-known/oauth-authorization-server', asMeta);
  router.use('/.well-known/oauth-protected-resource/mcp', prMeta);
  router.use('/.well-known/oauth-protected-resource', prMeta);
  router.use('/api/oauth/authorize', authorizationHandler({ provider: oauth.oauthProvider }));
  router.use('/api/oauth/token', clientCredentialsGrant(), confidentialClientAuth(), tokenHandler({ provider: oauth.oauthProvider }));
  router.use('/api/oauth/register', clientRegistrationHandler({ clientsStore: oauth.clientsStore }));
  router.use('/api/oauth/revoke', confidentialClientAuth(), revocationHandler({ provider: oauth.oauthProvider }));
  router.get('/api/oauth/userinfo',
    rateLimit({ ...RATE_LIMIT.api, standardHeaders: true, legacyHeaders: false }), userinfoHandler);
  return router;
}

const consentSchema = z.object({
  request: z.string().min(1).max(100),
  approve: z.boolean(),
});

export const oauthAccountRouter: IRouter = Router();
oauthAccountRouter.use(requireAuth);

oauthAccountRouter.get('/requests/:id', asyncHandler(async (req, res) => {
  res.json({ data: await oauth.getConsentInfo(req.params.id) });
}));

oauthAccountRouter.post('/consent', asyncHandler(async (req: AuthRequest, res) => {
  const { request, approve } = consentSchema.parse(req.body);
  res.json({ data: await oauth.decideConsent(request, req.userId!, approve) });
}));

oauthAccountRouter.get('/connections', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await oauth.listConnections(req.userId!) });
}));

oauthAccountRouter.delete('/connections/:clientId', asyncHandler(async (req: AuthRequest, res) => {
  await oauth.revokeConnection(req.userId!, req.params.clientId);
  res.json({ data: { revoked: true } });
}));

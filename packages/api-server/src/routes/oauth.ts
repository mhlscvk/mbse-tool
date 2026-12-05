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
 *
 * oauthAccountRouter (/api/oauth, signed-in web user, JSON + CSRF rules):
 *   GET    /requests/:id            consent page data
 *   POST   /consent                 {request, approve} → {redirectUrl}
 *   GET    /connections             connected apps
 *   DELETE /connections/:clientId   disconnect
 */
import { Router, type IRouter } from 'express';
import { z } from 'zod';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import { metadataHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../lib/errors.js';
import * as oauth from '../services/oauth-ops.js';
import { OAUTH_SCOPES } from '../config/constants.js';

/** RFC 8414 authorization server metadata. Endpoints live under /api/oauth. */
export function authorizationServerMetadata() {
  const u = oauth.oauthUrls();
  return {
    issuer: u.issuer,
    authorization_endpoint: `${u.api}/authorize`,
    token_endpoint: `${u.api}/token`,
    registration_endpoint: `${u.api}/register`,
    revocation_endpoint: `${u.api}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...OAUTH_SCOPES],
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

export function oauthProtocolRouter(): IRouter {
  const router: IRouter = Router();
  const asMeta = metadataHandler(authorizationServerMetadata());
  const prMeta = metadataHandler(protectedResourceMetadata());
  router.use('/.well-known/oauth-authorization-server', asMeta);
  router.use('/.well-known/oauth-protected-resource/mcp', prMeta);
  router.use('/.well-known/oauth-protected-resource', prMeta);
  router.use('/api/oauth/authorize', authorizationHandler({ provider: oauth.oauthProvider }));
  router.use('/api/oauth/token', tokenHandler({ provider: oauth.oauthProvider }));
  router.use('/api/oauth/register', clientRegistrationHandler({ clientsStore: oauth.clientsStore }));
  router.use('/api/oauth/revoke', revocationHandler({ provider: oauth.oauthProvider }));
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

# Systemodel MCP as a remote connector (OAuth 2.0)

claude.ai (web, desktop, mobile) and Claude Code can add Systemodel as a remote MCP connector. Users press **Connect**, sign in to Systemodel and approve; nobody copies a token.

Plan and decisions: `claude_md_files/systemodel-mcp-oauth-plan.md`. Code: `services/oauth-ops.ts`, `routes/oauth.ts`, `web-client/src/pages/OAuthConsentPage.tsx`.

## How it works
- Systemodel is its own authorization server. Issuer: `APP_URL` (`https://systemodel.com`).
- The protected resource is the MCP endpoint, `https://systemodel.com/mcp`.
- **Discovery:**
  - An unauthenticated `/mcp` request answers `401` with `WWW-Authenticate: Bearer resource_metadata="https://systemodel.com/.well-known/oauth-protected-resource/mcp"`.
  - Authorization server metadata is at `/.well-known/oauth-authorization-server`.
- **Registration:** dynamic client registration (RFC 7591) at `/api/oauth/register`.
  - Every client is public: no client secret.
  - Redirect URIs must be `https://claude.ai/api/mcp/auth_callback`, http loopback (`localhost` / `127.0.0.1`, any port), or Gemini web's `https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-<id>` (letters, digits, `_` and `-` only; Gemini gives each user its own; no query, port or fragment; `OAUTH_ALLOWED_REDIRECT_PREFIXES`). Only the `user_bound_custom-mcp-` form: Google's relay forwards any other `/r/<id>` to a Google Cloud project of that id.
  - A registration keeps its allowed redirect URIs and drops the others (Gemini also lists its sandbox and test relays); with none allowed it is refused. Dropped and refused URIs are logged (host and path only).
  - A client that asks for `client_secret_basic` or `client_secret_post` is registered as public anyway (`token_endpoint_auth_method: none`), as RFC 7591 allows. Grant types other than the code flow are dropped; `authorization_code` is required.
  - `/token` and `/revoke` also read `client_id` from an `Authorization: Basic` header when the body has none.
- **Authorization:** `/api/oauth/authorize` with PKCE S256 stores the request and sends the browser to `/oauth/consent?req=…`.
  - The consent page needs the web session; a signed-out user goes through `/login?next=…` and comes back.
  - **Connect** issues a single-use code (60 s) and returns the browser to the client.
- **Tokens:** `/api/oauth/token` issues opaque tokens. Only their sha256 hashes are stored.
  - Access tokens (`smo_at_…`) live 1 hour.
  - Refresh tokens (`smo_rt_…`) live 30 days and rotate on every use. Reusing an old one revokes the whole connection.
  - Revocation (RFC 7009) is at `/api/oauth/revoke`.
- **Scopes:** an MCP grant is `mcp` (always) plus `offline_access` if asked. `scopes_supported` also lists the sign-in scopes (`openid profile email`); an MCP client that asks for them (Gemini CLI asks for every advertised scope) gets them dropped, not an error.
- **Scope of a token:**
  - Tokens are bound to the `/mcp` resource and are refused by `/api/sysml/v2` and the web API.
  - They carry the user's identity only, so the MCP least-privilege policy applies unchanged.
- **Disconnecting:** users see and disconnect connections under **Settings → MCP → Connected Apps**.

## Deploy
1. **Migration:** `20261205120000_add_mcp_oauth` (`prisma migrate deploy`). It only adds tables.
2. **nginx** (`/etc/nginx/sites-enabled/systemodel`, 443 server block): add the two blocks below, then run `nginx -t && systemctl reload nginx`.

   ```nginx
   # OAuth discovery for remote MCP clients (RFC 8414 / RFC 9728)
   location ^~ /.well-known/oauth- {
       proxy_pass http://127.0.0.1:3003;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
   }

   # OAuth consent page (SPA route): never cached, never framed
   location = /oauth/consent {
       add_header Cache-Control "no-cache, no-store, must-revalidate";
       add_header Content-Security-Policy "frame-ancestors 'none'" always;
       add_header X-Frame-Options "DENY" always;
       try_files /index.html =404;
   }
   ```

   `/api/oauth/*` already passes through the existing `/api/` block.
3. **Environment:** `APP_URL` must be the public origin (default `https://systemodel.com`). No new secrets.
4. **Checks:**
   ```bash
   curl -si https://systemodel.com/mcp -X POST | grep -i www-authenticate
   curl -s https://systemodel.com/.well-known/oauth-protected-resource/mcp
   curl -s https://systemodel.com/.well-known/oauth-authorization-server
   ```

## Adding the connector (claude.ai, also from a phone)
1. claude.ai → **Settings → Connectors → Add custom connector**.
2. Name `Systemodel`, URL `https://systemodel.com/mcp` → **Add**.
3. **Connect**. The Systemodel sign-in opens; if you are signed in, the consent page opens directly.
4. Check that the page says you return to `claude.ai`, then press **Connect**.

Use `https://systemodel.com/mcp` exactly, not `www.`: the token is bound to that address.

## Claude's network requirements
- Claude reaches the server from `160.79.104.0/21` and `153.61.208.0/20`. There is no IP restriction on systemodel.com.
- The server needs a public A record.
- Discovery, registration and token responses must arrive within 10 s.

## Sign-in clients (Payanda plm)
Besides the public MCP clients, the authorization server has **sign-in clients**: web apps that only need to know who the user is. The first is `payanda-plm` (https://payandalab.com/plm).
- **Pre-registered on the server, never via dynamic registration.** `OAuthClient.kind = 'signin'`; only the sha256 of the client secret is stored (`secretHash`). Register or rotate:
  ```
  <secret> | npx tsx prisma/oauth-client.ts signin payanda-plm "Payanda plm" https://payandalab.com/plm/auth/callback
  npx tsx prisma/oauth-client.ts list
  ```
  Run it in `packages/api-server` with the server's `.env`. The secret comes on stdin and is never printed. Re-running rotates it and revokes the client's live tokens.
- **Flow:** authorization code + PKCE (S256), `client_secret_post` at `/api/oauth/token`. The redirect URI must match exactly.
- **Scopes:** `openid profile email` (`openid` is always granted). `mcp` and `offline_access` are refused.
- **Token:** one access token, 5 minutes, no refresh token. It is bound to the userinfo resource (`/api/oauth/userinfo`), so `/mcp`, the SysML v2 API and every other endpoint refuse it. MCP tokens are refused by userinfo.
- **Userinfo:** `GET /api/oauth/userinfo` with the Bearer token returns `sub` (Systemodel user id), `name` (with `profile`) and `email` (with `email`). Announced as `userinfo_endpoint` in `/.well-known/oauth-authorization-server`.
- **Consent page:** shows the client's name and "see your name and email address"; it cannot open projects or files.

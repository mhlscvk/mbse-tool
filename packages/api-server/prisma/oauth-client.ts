/**
 * Pre-register an OAuth sign-in client (kind 'signin', confidential), e.g. the
 * Payanda plm web app. Run on the server; the secret is read from stdin and
 * only its sha256 is stored. Nothing secret is printed.
 *
 *   <secret> | npx tsx prisma/oauth-client.ts signin <client_id> <name> <redirect_uri>
 *   npx tsx prisma/oauth-client.ts list
 *
 * Re-running `signin` with the same id replaces the name, redirect URI and
 * secret (rotation) and revokes the client's live tokens.
 */
import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';
import {
  PAYANDA_SERVICE_EMAIL, TOKEN_SCOPE_SYSML_API_READ, TOKEN_SCOPE_PAYANDA_METADATA_WRITE,
} from '../src/config/constants.js';

const prisma = new PrismaClient();
const SCOPE = 'openid profile email';
const SERVICE_SCOPES = `${TOKEN_SCOPE_SYSML_API_READ} ${TOKEN_SCOPE_PAYANDA_METADATA_WRITE}`;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function signin(id: string, name: string, redirectUri: string) {
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) throw new Error('client_id: 3-64 chars, a-z 0-9 -');
  const u = new URL(redirectUri);
  if (u.protocol !== 'https:' || u.search || u.hash) throw new Error('redirect_uri must be https without query or fragment');
  if (process.stdin.isTTY) throw new Error('pipe the client secret on stdin');
  const secret = await readStdin();
  if (secret.length < 32) throw new Error('client secret must be at least 32 characters');

  const existing = await prisma.oAuthClient.findUnique({ where: { id }, select: { kind: true } });
  if (existing && existing.kind !== 'signin') throw new Error(`${id} exists and is not a sign-in client`);

  const metadata = {
    client_id: id,
    client_name: name,
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code'],
    response_types: ['code'],
    token_endpoint_auth_method: 'client_secret_post',
    scope: SCOPE,
  };
  const data = {
    clientName: name, redirectUris: [redirectUri], metadata, kind: 'signin',
    secretHash: createHash('sha256').update(secret, 'utf8').digest('hex'),
  };
  await prisma.oAuthClient.upsert({ where: { id }, create: { id, ...data }, update: data });
  const revoked = await prisma.oAuthToken.updateMany({ where: { clientId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  console.log(`${existing ? 'updated' : 'created'} sign-in client ${id} (${name}) → ${redirectUri}; scope "${SCOPE}"; revoked ${revoked.count} token(s)`);
}

/** Payanda's service client (H8): client_credentials, its own identity without a password. */
async function service(id: string, name: string, scopes: string = SERVICE_SCOPES) {
  const unknown = scopes.split(' ').filter(s => !SERVICE_SCOPES.split(' ').includes(s));
  if (unknown.length) throw new Error(`unknown scope: ${unknown.join(' ')} (allowed: ${SERVICE_SCOPES})`);
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) throw new Error('client_id: 3-64 chars, a-z 0-9 -');
  if (process.stdin.isTTY) throw new Error('pipe the client secret on stdin');
  const secret = await readStdin();
  if (secret.length < 32) throw new Error('client secret must be at least 32 characters');
  const existing = await prisma.oAuthClient.findUnique({ where: { id }, select: { kind: true } });
  if (existing && existing.kind !== 'service') throw new Error(`${id} exists and is not a service client`);
  const user = await prisma.user.findUnique({ where: { email: PAYANDA_SERVICE_EMAIL }, select: { passwordHash: true } });
  if (user?.passwordHash) throw new Error(`${PAYANDA_SERVICE_EMAIL} belongs to an account with a password; refusing`);
  if (!user) await prisma.user.create({ data: { email: PAYANDA_SERVICE_EMAIL, name: 'Payanda (hizmet)', role: 'VIEWER' } });

  const metadata = {
    client_id: id, client_name: name, redirect_uris: [], grant_types: ['client_credentials'], response_types: [],
    token_endpoint_auth_method: 'client_secret_post', scope: scopes,
  };
  const data = {
    clientName: name, redirectUris: [], metadata, kind: 'service',
    secretHash: createHash('sha256').update(secret, 'utf8').digest('hex'),
  };
  await prisma.oAuthClient.upsert({ where: { id }, create: { id, ...data }, update: data });
  const revoked = await prisma.oAuthToken.updateMany({ where: { clientId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  console.log(`${existing ? 'updated' : 'created'} service client ${id} (${name}); scopes "${scopes}"; revoked ${revoked.count} token(s)`);
}

async function list() {
  const rows = await prisma.oAuthClient.findMany({
    where: { kind: { in: ['signin', 'service'] } },
    select: { id: true, clientName: true, redirectUris: true, createdAt: true, lastUsedAt: true },
  });
  for (const r of rows) {
    console.log(`${r.id}\t${r.clientName ?? ''}\t${r.redirectUris.join(' ')}\tcreated ${r.createdAt.toISOString()}\tlast used ${r.lastUsedAt?.toISOString() ?? '-'}`);
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'signin' && args.length === 3) await signin(args[0], args[1], args[2]);
  else if (cmd === 'service' && (args.length === 2 || args.length === 3)) await service(args[0], args[1], args[2]);
  else if (cmd === 'list') await list();
  else {
    console.log('Usage:\n  <secret> | npx tsx prisma/oauth-client.ts signin <client_id> <name> <redirect_uri>\n  npx tsx prisma/oauth-client.ts list\n  <secret> | npx tsx prisma/oauth-client.ts service <client_id> <name> ["scope scope"]');
    process.exitCode = 2;
  }
}

main()
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

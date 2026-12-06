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

const prisma = new PrismaClient();
const SCOPE = 'openid profile email';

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

async function list() {
  const rows = await prisma.oAuthClient.findMany({
    where: { kind: 'signin' },
    select: { id: true, clientName: true, redirectUris: true, createdAt: true, lastUsedAt: true },
  });
  for (const r of rows) {
    console.log(`${r.id}\t${r.clientName ?? ''}\t${r.redirectUris.join(' ')}\tcreated ${r.createdAt.toISOString()}\tlast used ${r.lastUsedAt?.toISOString() ?? '-'}`);
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'signin' && args.length === 3) await signin(args[0], args[1], args[2]);
  else if (cmd === 'list') await list();
  else {
    console.log('Usage:\n  <secret> | npx tsx prisma/oauth-client.ts signin <client_id> <name> <redirect_uri>\n  npx tsx prisma/oauth-client.ts list');
    process.exitCode = 2;
  }
}

main()
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

/**
 * Deterministic UUIDs for the SysML v2 API.
 *
 * - Project @id      = UUIDv5(SYSTEMODEL_NS, "project:" + project.id)
 *   This is also the namespace sysml-pilot uses for element ids
 *   (UUIDv5(projectUuid, "<idScheme>|<natural key>")).
 * - Branch @id (main) = UUIDv5(projectUuid, "branch:main")
 * Commit ids are random (UUIDv4): a commit is a new, immutable thing.
 */
import { createHash } from 'crypto';

/** RFC 4122 URL namespace. */
const NAMESPACE_URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

export function uuidToBytes(uuid: string): Buffer {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error(`Invalid UUID: ${uuid}`);
  return Buffer.from(hex, 'hex');
}

function bytesToUuid(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** UUIDv5 (SHA-1, RFC 4122 §4.3). Same algorithm as StableIds.uuid5 in sysml-pilot. */
export function uuidV5(namespace: string, name: string): string {
  const hash = createHash('sha1').update(uuidToBytes(namespace)).update(Buffer.from(name, 'utf8')).digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  return bytesToUuid(b);
}

export const SYSTEMODEL_NS = uuidV5(NAMESPACE_URL, 'https://systemodel.com/api/sysml/v2');

export function projectUuid(projectId: string): string {
  return uuidV5(SYSTEMODEL_NS, `project:${projectId}`);
}

export function mainBranchUuid(projectApiId: string): string {
  return uuidV5(projectApiId, 'branch:main');
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

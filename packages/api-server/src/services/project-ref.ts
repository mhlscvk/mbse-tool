/**
 * One project identity for every MCP: a `projectId` argument may be Systemodel's own id, the project's id
 * in the SysML v2 API (what Payanda and System2Product use, list_projects → sysmlProjectId) or the exact
 * name of one of the user's own or shared projects. Resolving grants nothing: access is checked afterwards
 * as before, and an unknown value is returned unchanged so it is refused there.
 */
import { prisma } from '../db.js';
import { projectUuid, UUID_RE } from '../lib/sysml-uuid.js';
import { sharedProjectsFor } from './project-share-ops.js';

export async function resolveProjectRef(ref: string, userId: string): Promise<string> {
  const value = ref.trim();
  const direct = await prisma.project.findUnique({ where: { id: value }, select: { id: true } });
  if (direct) return direct.id;
  const shared = await sharedProjectsFor(userId);
  const mine = await prisma.project.findMany({
    where: { OR: [{ ownerId: userId }, ...(shared.size ? [{ id: { in: [...shared.keys()] } }] : [])] },
    select: { id: true, name: true, sysmlUuid: true },
  });
  if (UUID_RE.test(value)) {
    const api = value.toLowerCase();
    return mine.find(p => (p.sysmlUuid ?? projectUuid(p.id)) === api)?.id ?? value;
  }
  const named = mine.filter(p => p.name.toLowerCase() === value.toLowerCase());
  return named.length === 1 ? named[0].id : value;
}

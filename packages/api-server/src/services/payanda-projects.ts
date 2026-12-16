/**
 * Projects linked to Payanda ("Payanda'ya bağlı").
 *
 * A project owner (USER), a startup admin (STARTUP) or a site admin marks a
 * project as linked. Payanda (plm, cad…) then shows that project only to the
 * people who can read it here: the access rule stays in Systemodel and
 * Payanda mirrors it. The mirror reads GET /api/payanda/v1/projects with a
 * `sysml-api:read` token: every linked project the token's holder can read,
 * with the users who can read it (same rule as assertProjectAccess).
 */
import { prisma } from '../db.js';
import { isAdmin } from '../lib/auth-helpers.js';
import { NotFound, Forbidden } from '../lib/errors.js';
import { projectUuid } from '../lib/sysml-uuid.js';
import { shareReadersFor } from './project-share-ops.js';

export interface PayandaReader { id: string; email: string }
export interface LinkedProject {
  id: string;            // SysML v2 API project @id
  name: string;
  public: boolean;       // system project: every signed-in user can read it
  readers: PayandaReader[];
}

type ProjectRow = {
  id: string; name: string; sysmlUuid: string | null; isSystem: boolean;
  projectType: string; ownerId: string; startupId: string | null; parentId: string | null;
};

/** Set or clear the link. Same people who may administer the project. */
export async function setPayandaLink(projectId: string, userId: string, userRole: string | undefined, linked: boolean) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw NotFound('Project');
  const admin = isAdmin(userRole);
  if (!admin) {
    if (project.isSystem) throw Forbidden();
    if (project.projectType === 'STARTUP' && project.startupId) {
      const m = await prisma.startupMember.findUnique({
        where: { startupId_userId: { startupId: project.startupId, userId } },
      });
      if (!m) throw NotFound('Project');
      if (m.role !== 'STARTUP_ADMIN' && m.role !== 'SITE_ADMIN') {
        throw Forbidden('Only a startup admin can link a startup project to Payanda');
      }
    } else if (project.ownerId !== userId) {
      throw NotFound('Project');
    }
  }
  if (project.payandaLinked === linked) return project;
  return prisma.project.update({ where: { id: projectId }, data: { payandaLinked: linked } });
}

/** Linked projects the caller can read, each with everyone who can read it. */
export async function listLinkedProjects(userId: string, userRole?: string): Promise<LinkedProject[]> {
  const rows: ProjectRow[] = await prisma.project.findMany({
    where: { payandaLinked: true },
    select: { id: true, name: true, sysmlUuid: true, isSystem: true, projectType: true, ownerId: true, startupId: true, parentId: true },
  });
  if (rows.length === 0) return [];

  const startupIds = [...new Set(rows.map(r => r.startupId).filter((s): s is string => !!s))];
  const userRows = rows.filter(r => !r.isSystem && r.projectType === 'USER');
  const [members, admins, owners, sharedReaders] = await Promise.all([
    startupIds.length
      ? prisma.startupMember.findMany({
        where: { startupId: { in: startupIds } },
        select: { startupId: true, user: { select: { id: true, email: true } } },
      })
      : Promise.resolve([] as { startupId: string; user: PayandaReader }[]),
    prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true, email: true } }),
    prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map(r => r.ownerId))] } }, select: { id: true, email: true },
    }),
    shareReadersFor(userRows.map(r => ({ id: r.id, parentId: r.parentId }))),
  ]);
  const ownerById = new Map(owners.map(u => [u.id, u]));
  const byStartup = new Map<string, PayandaReader[]>();
  for (const m of members) {
    const list = byStartup.get(m.startupId) ?? [];
    list.push(m.user);
    byStartup.set(m.startupId, list);
  }

  const readersOf = (r: ProjectRow): PayandaReader[] => {
    // assertProjectAccess: STARTUP → members; USER → owner + accepted shares; otherwise → owner; admins read all.
    const base = r.projectType === 'STARTUP' && r.startupId
      ? byStartup.get(r.startupId) ?? []
      : [ownerById.get(r.ownerId), ...(r.projectType === 'USER' ? sharedReaders.get(r.id) ?? [] : [])]
        .filter((u): u is PayandaReader => !!u);
    const seen = new Map<string, PayandaReader>();
    for (const u of [...base, ...admins]) seen.set(u.id, { id: u.id, email: u.email.toLowerCase() });
    return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
  };

  const callerAdmin = isAdmin(userRole);
  const out: LinkedProject[] = [];
  for (const r of rows) {
    const readers = r.isSystem ? [] : readersOf(r);
    const canRead = r.isSystem || callerAdmin || readers.some(u => u.id === userId);
    if (!canRead) continue;
    out.push({ id: r.sysmlUuid ?? projectUuid(r.id), name: r.name, public: r.isSystem, readers });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

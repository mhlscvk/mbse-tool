/**
 * Projects linked to Payanda ("Payanda'ya bağlı").
 *
 * A project owner (USER), a startup admin (STARTUP) or a site admin marks a
 * project as linked. Payanda (plm, cad…) then shows that project only to the
 * people who can read it here: the access rule stays in Systemodel and
 * Payanda mirrors it. The mirror reads GET /api/payanda/v1/projects with a
 * `sysml-api:read` token: every linked project the token's holder can read,
 * with the users who can read it (same rule as assertProjectAccess) and how
 * each one reaches it (`access`). Payanda derives a person's default project
 * role from `access`: owner → configuration manager, editor / startup_user →
 * engineer, viewer → reader; startup_admin → configuration manager.
 *
 * Site admins read every project here, but they are not on a project's team:
 * Payanda follows the owner and the people the project is shared with (startup
 * members for a startup project), so a site admin is listed only when one of
 * those rules reaches them (decision 2026-12-16).
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '../../db.js';
import { isAdmin } from '../../lib/auth-helpers.js';
import { NotFound, Forbidden } from '../../lib/errors.js';
import { projectUuid } from '../../lib/sysml-uuid.js';
import { shareReadersFor } from '../../services/project-share-ops.js';
import { isPayandaService } from '../../services/service-identity.js';

export type PayandaAccess = 'owner' | 'editor' | 'viewer' | 'startup_admin' | 'startup_user';
export interface PayandaReader { id: string; email: string; access: PayandaAccess }
type UserRef = { id: string; email: string };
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
export async function setPayandaLink(
  projectId: string, userId: string, userRole: string | undefined, linked: boolean, db: Prisma.TransactionClient = prisma,
) {
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project) throw NotFound('Project');
  const admin = isAdmin(userRole);
  if (!admin) {
    if (project.isSystem) throw Forbidden();
    if (project.projectType === 'STARTUP' && project.startupId) {
      const m = await db.startupMember.findUnique({
        where: { startupId_userId: { startupId: project.startupId, userId } },
      });
      if (!m) throw NotFound('Project');
      if (m.role !== 'STARTUP_ADMIN' && m.role !== 'SITE_ADMIN') {
        throw Forbidden('Only a startup admin can link a startup project to Payanda', 'startup_admin_only_link');
      }
    } else if (project.ownerId !== userId) {
      throw NotFound('Project');
    }
  }
  if (project.payandaLinked === linked) return project;
  return db.project.update({ where: { id: projectId }, data: { payandaLinked: linked } });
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
  const [members, owners, sharedReaders] = await Promise.all([
    startupIds.length
      ? prisma.startupMember.findMany({
        where: { startupId: { in: startupIds } },
        select: { startupId: true, role: true, user: { select: { id: true, email: true } } },
      })
      : Promise.resolve([] as { startupId: string; role: string; user: UserRef }[]),
    prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map(r => r.ownerId))] } }, select: { id: true, email: true },
    }),
    shareReadersFor(userRows.map(r => ({ id: r.id, parentId: r.parentId }))),
  ]);
  const ownerById = new Map(owners.map(u => [u.id, u]));
  const byStartup = new Map<string, (UserRef & { access: PayandaAccess })[]>();
  for (const m of members) {
    const list = byStartup.get(m.startupId) ?? [];
    const access: PayandaAccess = m.role === 'STARTUP_ADMIN' || m.role === 'SITE_ADMIN' ? 'startup_admin' : 'startup_user';
    list.push({ ...m.user, access });
    byStartup.set(m.startupId, list);
  }

  const readersOf = (r: ProjectRow): PayandaReader[] => {
    // assertProjectAccess: STARTUP → members; USER → owner + accepted shares; otherwise → owner.
    // Site admins also read every project here, but they are not on its team, so Payanda leaves them out.
    const owner = ownerById.get(r.ownerId);
    const base: (UserRef & { access: PayandaAccess })[] = r.projectType === 'STARTUP' && r.startupId
      ? byStartup.get(r.startupId) ?? []
      : [
        ...(owner ? [{ ...owner, access: 'owner' as const }] : []),
        ...(r.projectType === 'USER' ? sharedReaders.get(r.id) ?? [] : [])
          .filter(u => u.id !== r.ownerId)
          .map(u => ({ id: u.id, email: u.email, access: (u.role === 'EDITOR' ? 'editor' : 'viewer') as PayandaAccess })),
      ];
    const seen = new Map<string, PayandaReader>();
    for (const u of base) seen.set(u.id, { id: u.id, email: u.email.toLowerCase(), access: u.access });
    return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
  };

  const callerAdmin = isAdmin(userRole) || await isPayandaService(userId);   // the service reads every linked project
  const out: LinkedProject[] = [];
  for (const r of rows) {
    const readers = r.isSystem ? [] : readersOf(r);
    const canRead = r.isSystem || callerAdmin || readers.some(u => u.id === userId);
    if (!canRead) continue;
    out.push({ id: r.sysmlUuid ?? projectUuid(r.id), name: r.name, public: r.isSystem, readers });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

import { prisma } from '../db.js';
import { NotFound, Forbidden } from './errors.js';
import { shareRoleFor, type ShareRole } from '../services/project-share-ops.js';
import { isPayandaService } from '../services/service-identity.js';

export interface ProjectAccess {
  allowed: boolean;
  isSystem: boolean;
  isAdmin: boolean;
  startupRole?: string | null;
  /** Access through an accepted project share (VIEWER is read-only). */
  shareRole?: ShareRole | null;
}

export function isAdmin(role?: string): boolean {
  return role?.toUpperCase() === 'ADMIN';
}

export async function assertProjectAccess(
  projectId: string,
  userId: string,
  userRole?: string,
): Promise<ProjectAccess> {
  const admin = isAdmin(userRole);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
  });

  if (!project) return { allowed: false, isSystem: false, isAdmin: admin };

  // System projects: readable by all authenticated users
  if (project.isSystem) {
    return { allowed: true, isSystem: true, isAdmin: admin };
  }

  // Projects linked to Payanda: its service identity reads them, and only reads (H8)
  if (project.payandaLinked && await isPayandaService(userId)) {
    return { allowed: true, isSystem: false, isAdmin: false, shareRole: 'VIEWER' };
  }

  // User projects: only owner
  if (project.projectType === 'USER') {
    if (project.ownerId === userId) {
      return { allowed: true, isSystem: false, isAdmin: admin };
    }
    // Site admins can access all
    if (admin) {
      return { allowed: true, isSystem: false, isAdmin: true };
    }
    // Shared with the user (accepted share of this project or an ancestor)
    const shareRole = await shareRoleFor(project.id, project.parentId, userId);
    if (shareRole) {
      return { allowed: true, isSystem: false, isAdmin: false, shareRole };
    }
    return { allowed: false, isSystem: false, isAdmin: admin };
  }

  // Startup projects: check membership
  if (project.projectType === 'STARTUP' && project.startupId) {
    // Site admins can access all
    if (admin) {
      return { allowed: true, isSystem: false, isAdmin: true, startupRole: 'SITE_ADMIN' };
    }
    const membership = await prisma.startupMember.findUnique({
      where: { startupId_userId: { startupId: project.startupId, userId } },
    });
    if (!membership) return { allowed: false, isSystem: false, isAdmin: false };
    return { allowed: true, isSystem: false, isAdmin: false, startupRole: membership.role };
  }

  // Fallback: owner check (backward compatibility)
  if (project.ownerId === userId) {
    return { allowed: true, isSystem: false, isAdmin: admin };
  }

  return { allowed: false, isSystem: false, isAdmin: admin };
}

/** Throws NotFound or Forbidden if the user cannot write to this project. */
export function assertWriteAccess(access: ProjectAccess): void {
  if (!access.allowed) throw NotFound('Project');
  if (access.isSystem && !access.isAdmin) throw Forbidden();
  if (access.shareRole === 'VIEWER') throw Forbidden('This project is shared with you read-only', 'shared_read_only');
  // Startup users with STARTUP_USER role can still write files (but not admin operations)
  // Element-level locking is handled separately
}

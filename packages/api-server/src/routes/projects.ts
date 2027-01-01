import { Router, type IRouter } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import { prisma } from '../db.js';
import { isAdmin } from '../lib/auth-helpers.js';
import { asyncHandler, NotFound, Forbidden, BadRequest } from '../lib/errors.js';
import { MAX_PROJECT_DEPTH } from '../config/constants.js';
import { generateProjectDisplayId, generateFileDisplayId, projectOwnerRef } from '../lib/id-generator.js';
import { createProjectFromPlan, setPayandaLink } from '../extensions/routes.js';
import { planDraftId } from '../config/schemas.js';
import { projectUuid } from '../lib/sysml-uuid.js';
import { findByApiId } from '../services/project-address.js';
import * as shareOps from '../services/project-share-ops.js';

const router: IRouter = Router();

const createSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  parentId: z.string().optional(),
  projectType: z.enum(['SYSTEM', 'STARTUP', 'USER']).optional(),
  startupId: z.string().optional(),
});

const fromPlanSchema = z.object({
  name: z.string().trim().pipe(createSchema.shape.name),
  planDraft: planDraftId,
});

router.use(requireAuth);

type AccessProject = { id: string; parentId: string | null; ownerId: string; isSystem: boolean; projectType: string; startupId: string | null };

/**
 * Check if the current user can access a project. Throws NotFound if not.
 * Returns the share role when the access comes from a project share.
 */
async function assertAccess(project: AccessProject, userId: string, userRole?: string): Promise<shareOps.ShareRole | null> {
  if (isAdmin(userRole)) return null;
  if (project.isSystem) return null; // readable by all
  if (project.projectType === 'STARTUP' && project.startupId) {
    const membership = await prisma.startupMember.findUnique({
      where: { startupId_userId: { startupId: project.startupId, userId } },
    });
    if (!membership) throw NotFound('Project');
    return null;
  }
  if (project.ownerId === userId) return null;
  const role = project.projectType === 'USER'
    ? await shareOps.shareRoleFor(project.id, project.parentId, userId)
    : null;
  if (!role) throw NotFound('Project');
  return role;
}

/** Check if user can write to a project. Throws NotFound/Forbidden if not. */
async function assertWrite(project: { ownerId: string; isSystem: boolean; projectType: string; startupId: string | null }, userId: string, userRole?: string) {
  const admin = isAdmin(userRole);
  if (project.isSystem && !admin) throw Forbidden();
  if (project.projectType === 'STARTUP' && project.startupId && !admin) {
    const membership = await prisma.startupMember.findUnique({
      where: { startupId_userId: { startupId: project.startupId, userId } },
    });
    if (!membership) throw NotFound('Project');
    if (membership.role === 'STARTUP_USER') throw Forbidden('Startup users cannot modify projects', 'startup_user_no_project_change');
    return;
  }
  if (!project.isSystem && project.ownerId !== userId && !admin) throw NotFound('Project');
}

/** Build a tree from a flat list of projects. */
interface ProjectRow { id: string; parentId: string | null; [key: string]: unknown }
interface ProjectTreeNode extends ProjectRow { children: ProjectTreeNode[] }

function buildTree(projects: ProjectRow[]): ProjectTreeNode[] {
  const map = new Map(projects.map((p) => [p.id, { ...p, children: [] as ProjectTreeNode[] }]));
  const roots: ProjectTreeNode[] = [];
  for (const p of map.values()) {
    if (p.parentId && map.has(p.parentId)) {
      map.get(p.parentId)!.children.push(p);
    } else {
      roots.push(p);
    }
  }
  return roots;
}

// List all projects as a tree (user's own + system + startup projects where member + shared with the user)
router.get('/', asyncHandler(async (req: AuthRequest, res) => {
  // Get user's startup memberships
  const memberships = await prisma.startupMember.findMany({
    where: { userId: req.userId },
    select: { startupId: true },
  });
  const startupIds = memberships.map(m => m.startupId);

  // Projects shared with the user (accepted shares and their subprojects)
  const shared = await shareOps.sharedProjectsFor(req.userId!);
  const sharedIds = [...shared.keys()];

  // Admins see the same scoped projects as regular users in the normal listing.
  // Cross-user visibility is only available via /api/admin/users/:id/projects.
  const whereClause = {
    OR: [
      { ownerId: req.userId, projectType: 'USER' as const },
      { isSystem: true },
      ...(startupIds.length > 0 ? [{ startupId: { in: startupIds }, projectType: 'STARTUP' as const }] : []),
      ...(sharedIds.length > 0 ? [{ id: { in: sharedIds }, projectType: 'USER' as const }] : []),
    ],
  };

  const projects = await prisma.project.findMany({
    where: whereClause,
    orderBy: { name: 'asc' },
    include: { _count: { select: { files: true, children: true } } },
  });

  // How many addresses each of the user's own projects is shared with (owner's view only)
  const ownIds = projects.filter(p => p.ownerId === req.userId && p.projectType === 'USER').map(p => p.id);
  const shareCounts = ownIds.length
    ? await prisma.projectShare.groupBy({ by: ['projectId'], where: { projectId: { in: ownIds } }, _count: { _all: true } })
    : [];
  const countById = new Map(shareCounts.map(c => [c.projectId, c._count._all]));

  const rows = projects.map((raw) => {
    // a linked project carries its Payanda id (the SysML v2 API project @id) for the "Open in plm" link
    const p = raw.payandaLinked ? { ...raw, payandaId: raw.sysmlUuid ?? projectUuid(raw.id) } : raw;
    const info = p.ownerId === req.userId ? undefined : shared.get(p.id);
    if (info) {
      return { ...p, shareRole: info.role, shareId: info.shareId ?? null, sharedBy: info.sharedBy };
    }
    const shareCount = countById.get(p.id);
    return shareCount ? { ...p, shareCount } : p;
  });
  res.json({ data: buildTree(rows) });
}));

// Create project (optionally nested under parentId)
router.post('/', asyncHandler(async (req: AuthRequest, res) => {
  const body = createSchema.parse(req.body);
  let depth = 0;
  let isSystem = false;
  let ownerId = req.userId!;
  const admin = isAdmin(req.userRole);
  let projectType = body.projectType ?? 'USER';
  let startupId = body.startupId ?? null;

  if (body.parentId) {
    const parent = await prisma.project.findFirst({
      where: { id: body.parentId },
    });
    if (!parent) throw NotFound('Parent project');

    // Verify access to parent project
    if (parent.projectType === 'STARTUP' && parent.startupId) {
      if (!admin) {
        const membership = await prisma.startupMember.findUnique({
          where: { startupId_userId: { startupId: parent.startupId, userId: req.userId! } },
        });
        if (!membership) throw NotFound('Parent project');
        if (membership.role === 'STARTUP_USER') throw Forbidden('Startup users cannot create projects', 'startup_user_no_project_create');
      }
      startupId = parent.startupId;
      projectType = 'STARTUP';
    } else if (parent.isSystem) {
      if (!admin) throw Forbidden();
      isSystem = true;
      ownerId = parent.ownerId;
      projectType = 'SYSTEM';
    } else if (parent.ownerId !== req.userId && !admin) {
      throw NotFound('Parent project');
    }

    if (parent.depth >= MAX_PROJECT_DEPTH) throw BadRequest(`Maximum nesting depth (${MAX_PROJECT_DEPTH + 1} levels) reached`, 'project_depth_limit', { max: MAX_PROJECT_DEPTH + 1 });
    depth = parent.depth + 1;
  }

  // Startup project creation requires valid startup membership
  if (projectType === 'STARTUP' && startupId && !body.parentId) {
    if (!admin) {
      const membership = await prisma.startupMember.findUnique({
        where: { startupId_userId: { startupId, userId: req.userId! } },
      });
      if (!membership) throw NotFound('Startup');
      if (membership.role === 'STARTUP_USER') throw Forbidden('Startup users cannot create projects', 'startup_user_no_project_create');
    }
  }

  const type = projectType as 'SYSTEM' | 'STARTUP' | 'USER';
  const displayId = generateProjectDisplayId(type, projectOwnerRef(type, req.userId!, startupId));

  const project = await prisma.project.create({
    data: {
      name: body.name,
      displayId,
      description: body.description,
      parentId: body.parentId,
      ownerId,
      depth,
      isSystem,
      projectType: projectType as 'SYSTEM' | 'STARTUP' | 'USER',
      startupId,
    },
  });
  res.status(201).json({ data: project });
}));

// Personal project opened from a plan draft and linked to Payanda; the same draft again answers the same project
router.post('/from-plan', asyncHandler(async (req: AuthRequest, res) => {
  const body = fromPlanSchema.parse(req.body);
  const project = await createProjectFromPlan(req.userId!, body.name, body.planDraft);
  res.status(project.created ? 201 : 200).json({ data: project });
}));

// Where a project's permanent address leads: the project and its main file (fileId null: undecided)
router.get('/by-api-id/:apiId', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await findByApiId(req.params.apiId, req.userId!, req.userRole) });
}));

// Get single project (own, system, or startup member)
router.get('/:id', asyncHandler(async (req: AuthRequest, res) => {
  const project = await prisma.project.findUnique({
    where: { id: req.params.id },
    include: {
      files: { select: { id: true, displayId: true, name: true, size: true, createdAt: true, updatedAt: true } },
      _count: { select: { children: true } },
    },
  });
  if (!project) throw NotFound('Project');
  const shareRole = await assertAccess(project, req.userId!, req.userRole);
  res.json({ data: shareRole ? { ...project, shareRole } : project });
}));

// Rename project (blocked for system projects unless admin)
router.patch('/:id', asyncHandler(async (req: AuthRequest, res) => {
  const project = await prisma.project.findUnique({ where: { id: req.params.id } });
  if (!project) throw NotFound('Project');
  await assertWrite(project, req.userId!, req.userRole);

  const body = createSchema.pick({ name: true, description: true }).partial().parse(req.body);
  const updated = await prisma.project.update({
    where: { id: req.params.id },
    data: { name: body.name, description: body.description },
  });
  res.json({ data: updated });
}));

// Link to / unlink from Payanda (owner, startup admin or site admin)
router.patch('/:id/payanda', asyncHandler(async (req: AuthRequest, res) => {
  const body = z.object({ linked: z.boolean() }).parse(req.body);
  const updated = await setPayandaLink(req.params.id, req.userId!, req.userRole, body.linked);
  res.json({ data: updated });
}));

// ── Sharing (owner only; the invited person accepts, then the owner confirms) ────────────────────

const shareRoleSchema = z.enum(['VIEWER', 'EDITOR']);
const createShareSchema = z.object({ email: z.string().trim().email().max(254), role: shareRoleSchema.default('VIEWER') });

router.get('/:id/shares', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await shareOps.listShares(req.params.id, req.userId!) });
}));

router.post('/:id/shares', asyncHandler(async (req: AuthRequest, res) => {
  const body = createShareSchema.parse(req.body);
  const share = await shareOps.createShare(req.params.id, req.userId!, body.email, body.role);
  res.status(201).json({ data: share });
}));

router.patch('/:id/shares/:shareId', asyncHandler(async (req: AuthRequest, res) => {
  const body = z.object({ role: shareRoleSchema }).parse(req.body);
  res.json({ data: await shareOps.updateShareRole(req.params.id, req.params.shareId, req.userId!, body.role) });
}));

// The invited person accepted; the owner confirms and access opens.
router.post('/:id/shares/:shareId/confirm', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await shareOps.confirmShare(req.params.id, req.params.shareId, req.userId!) });
}));

router.delete('/:id/shares/:shareId', asyncHandler(async (req: AuthRequest, res) => {
  await shareOps.revokeShare(req.params.id, req.params.shareId, req.userId!);
  res.status(204).send();
}));

// Download project (allowed for system projects)
router.get('/:id/download', asyncHandler(async (req: AuthRequest, res) => {
  const project = await prisma.project.findUnique({
    where: { id: req.params.id },
    include: { files: { select: { name: true, content: true } } },
  });
  if (!project) throw NotFound('Project');
  await assertAccess(project, req.userId!, req.userRole);

  if (project.files.length === 1) {
    const file = project.files[0];
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.name)}"`);
    res.send(file.content);
  } else {
    const bundle = { project: project.name, files: project.files };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(project.name)}.json"`);
    res.send(JSON.stringify(bundle, null, 2));
  }
}));

// Delete project (blocked for system projects unless admin)
router.delete('/:id', asyncHandler(async (req: AuthRequest, res) => {
  const project = await prisma.project.findUnique({ where: { id: req.params.id } });
  if (!project) throw NotFound('Project');
  await assertWrite(project, req.userId!, req.userRole);

  await prisma.project.delete({ where: { id: req.params.id } });
  res.status(204).send();
}));

// Clone a system project (copy all files to a new user-owned project)
router.post('/:id/clone', asyncHandler(async (req: AuthRequest, res) => {
  const source = await prisma.project.findFirst({
    where: { id: req.params.id, isSystem: true },
    include: { files: { select: { name: true, content: true, size: true } } },
  });
  if (!source) throw NotFound('System project');

  const displayId = generateProjectDisplayId('USER', projectOwnerRef('USER', req.userId!));

  const clonedProject = await prisma.project.create({
    data: { name: source.name, displayId, ownerId: req.userId!, depth: 0, projectType: 'USER' },
  });

  if (source.files.length > 0) {
    await prisma.sysMLFile.createMany({
      data: source.files.map((f: { name: string; content: string; size: number }) => ({
        name: f.name, content: f.content, size: f.size, projectId: clonedProject.id,
        displayId: generateFileDisplayId(),
      })),
    });
  }

  res.status(201).json({ data: clonedProject });
}));

export default router;

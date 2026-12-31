import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { generateProjectDisplayId, projectOwnerRef } from '../lib/id-generator.js';

/**
 * Create a top-level personal (USER) project owned by `userId`.
 * Narrow by design: used by the MCP `create_project` tool, which may not
 * create SYSTEM/STARTUP projects or nest under a parent, and for a project
 * opened from a plan draft (`db`: its transaction).
 */
export async function createUserProject(userId: string, name: string, description?: string, db: Prisma.TransactionClient = prisma) {
  const displayId = generateProjectDisplayId('USER', projectOwnerRef('USER', userId));
  return db.project.create({
    data: {
      name,
      displayId,
      description,
      ownerId: userId,
      depth: 0,
      isSystem: false,
      projectType: 'USER',
    },
  });
}

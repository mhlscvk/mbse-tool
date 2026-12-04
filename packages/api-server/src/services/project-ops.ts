import { prisma } from '../db.js';
import { generateProjectDisplayId, projectOwnerRef } from '../lib/id-generator.js';

/**
 * Create a top-level personal (USER) project owned by `userId`.
 * Narrow by design: used by the MCP `create_project` tool, which may not
 * create SYSTEM/STARTUP projects or nest under a parent.
 */
export async function createUserProject(userId: string, name: string, description?: string) {
  const displayId = generateProjectDisplayId('USER', projectOwnerRef('USER', userId));
  return prisma.project.create({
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

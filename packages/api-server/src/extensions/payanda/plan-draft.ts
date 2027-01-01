/**
 * A project opened from a plan draft: the user follows a link with a name and a draft id, checks the form and
 * creates the project themself. It is created linked to Payanda and carries the draft id, which the SysML v2 API
 * shows (`x-systemodel-plan-draft`) so that Payanda can match its draft. Systemodel does not know the draft:
 * nothing is asked and nothing is verified here.
 */
import { prisma } from '../../db.js';
import { createUserProject } from '../../services/project-ops.js';
import { setPayandaLink } from './projects.js';

export interface PlanProject { id: string; created: boolean }

async function projectOfDraft(userId: string, draftId: string): Promise<PlanProject | null> {
  const row = await prisma.projectPlanDraft.findUnique({
    where: { userId_draftId: { userId, draftId } }, select: { projectId: true },
  });
  return row && { id: row.projectId, created: false };
}

/**
 * One personal project per user and draft: a second request gets the first one's project, unchanged. Another
 * user's project of the same draft is neither found nor reported.
 */
export async function createProjectFromPlan(userId: string, name: string, draftId: string): Promise<PlanProject> {
  const existing = await projectOfDraft(userId, draftId);
  if (existing) return existing;
  try {
    return await prisma.$transaction(async (tx) => {
      const { id } = await createUserProject(userId, name, undefined, tx);
      await tx.projectPlanDraft.create({ data: { projectId: id, userId, draftId } });
      // An update, not a value at creation: readers of the event stream hear of the project through it.
      await setPayandaLink(id, userId, undefined, true, tx);
      return { id, created: true };
    });
  } catch (err) {
    // A concurrent request created it first (unique userId + draftId); this one's project was rolled back.
    if ((err as { code?: string } | null)?.code === 'P2002') {
      const first = await projectOfDraft(userId, draftId);
      if (first) return first;
    }
    throw err;
  }
}

import { prisma } from '../../db.js';
import type { SourcedDiagnostic } from '../../services/diagnostics-ops.js';
import type { ResolvedView } from '../../services/view-model.js';
import { payandaChecks, payandaChecksApply } from './checks.js';

/**
 * Payanda's checks for `targets` (./checks.ts): errors when the
 * project is linked to Payanda, warnings when it only uses @PayandaItem; never throws.
 */
export async function payandaFor(
  projectId: string, files: { key: string; name: string; content: string }[], targets: string[],
  view: ResolvedView | null = null,
): Promise<Map<string, SourcedDiagnostic[]>> {
  try {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { payandaLinked: true } });
    const linked = !!project?.payandaLinked;
    if (!payandaChecksApply(linked, files.map(f => f.content))) return new Map();
    return payandaChecks(files, targets, { linked, view });
  } catch {
    return new Map();
  }
}

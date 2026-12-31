/**
 * The web editor's part number check (2026-12-29). A web save is never refused or delayed for a part
 * number: the editor asks for this after the save and shows the answer as warnings. The MCP write gate
 * (./gate.ts) still refuses.
 *
 * Every @PayandaItem number of the saved file is checked, not only those the last save added: the editor
 * saves every few seconds, so a warning about the last save alone would disappear at the next one. A number
 * of this project's own parts is `ok` to Payanda, so parts already there give no warning.
 */
import type { PartNumberReport } from '@systemodel/shared-types';
import { prisma } from '../../db.js';
import { newPartNumbers } from './checks.js';
import { checkPartNumbers } from './numbers.js';

export async function partNumberReport(projectId: string, content: string): Promise<PartNumberReport> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { payandaLinked: true } });
  if (!project?.payandaLinked) return { applies: false, unchecked: null, issues: [] };
  const numbers = newPartNumbers([], [{ key: 'file', content }]);
  if (!numbers.length) return { applies: true, unchecked: null, issues: [] };
  const check = await checkPartNumbers(projectId, numbers.map(n => n.value));
  if (check.status !== 'ok') {
    return { applies: true, unchecked: check.status === 'unauthorized' ? 'refused' : 'unavailable', issues: [] };
  }
  const issues: PartNumberReport['issues'] = [];
  for (const { key: _key, value, ...range } of numbers) {
    const status = check.results.get(value);
    if (status === 'not_issued' || status === 'used_elsewhere') issues.push({ partNumber: value, status, ...range });
  }
  return { applies: true, unchecked: numbers.some(n => !check.results.has(n.value)) ? 'unavailable' : null, issues };
}

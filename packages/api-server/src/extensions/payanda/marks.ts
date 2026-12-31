/** What the structural tools (services/structural-ops.ts) write into a model for Payanda. */
import { prisma } from '../../db.js';
import { BadRequest } from '../../lib/errors.js';
import { PART_NUMBER } from './checks.js';
import { issuePartNumber } from './numbers.js';

/** An import of the shared library at the start of a statement; `LIBRARY_IMPORTS` finds every one. */
export const LIBRARY_IMPORT = /^(?:(?:private|public|protected)\s+)?import\s+(?:all\s+)?PayandaCore\s*::/;
export const LIBRARY_IMPORTS = /\b(?:(?:private|public|protected)\s+)?import\s+(?:all\s+)?PayandaCore\s*::/g;
export const LIBRARY_IMPORT_LINE = 'private import PayandaCore::*;';

/** The part def of PayandaCore that each discipline specializes. */
export const DISCIPLINE_DEF = {
  mechanical: 'MekanikParca', electronic: 'ElektronikKart', software: 'YazilimBileseni',
} as const;

export const itemMark = (pn: string) => `@PayandaItem { partNumber = "${pn}"; revision = "A"; lifecycle = LifecycleState::draft; }`;

/** Decomposition levels (KademeTuru), highest first. */
export const LEVELS = ['sistemlerSistemi', 'sistem', 'altSistem', 'bilesen'] as const;
export type Level = (typeof LEVELS)[number];
export const levelMark = (level: Level) => `@Kademe { tur = KademeTuru::${level}; }`;
/** The level mark at the start of a statement, and the value inside it. */
export const LEVEL_MARK = /^@\s*(?:PayandaCore\s*::\s*)?Kademe\b/;
export const LEVEL_VALUE = /(\btur\s*=\s*(?:(?:PayandaCore\s*::\s*)?KademeTuru\s*::\s*)?)(\w+)/;
/** @PayandaItem at the start of a statement. */
export const ITEM_MARK = /^@\s*(?:PayandaCore\s*::\s*)?PayandaItem\b/;

/** The given part number if it is well formed, else one Payanda reserves in the caller's name. */
export async function reservePartNumber(userId: string, given: string | undefined, fieldName: string): Promise<{ pn: string; reserved: boolean }> {
  if (given !== undefined) {
    const pn = given.trim();
    if (!PART_NUMBER.test(pn)) throw BadRequest(`${fieldName} "${given}" is not a part number: upper-case letters, digits and '-' (3–40 characters)`);
    return { pn, reserved: false };
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const issued = await issuePartNumber(user?.email ?? userId);
  if (issued.status !== 'ok') {
    throw BadRequest(`Payanda could not give a part number just now (${issued.message}); nothing was changed. `
      + `Call Payanda's MCP tool next_part_number and pass the number it gives as ${fieldName}.`);
  }
  return { pn: issued.partNumber, reserved: true };
}

/**
 * Asks Payanda plm whether new part numbers may be used (decision 2026-12-18).
 *
 * Payanda's MCP tool next_part_number reserves each number it gives in the
 * caller's name (payanda-platform part_numbers.issue). Before an MCP write to
 * a project linked to Payanda, the write gate sends the part numbers that are
 * new to the project to Payanda's loopback endpoint
 * `POST /internal/part-numbers/check` (same server, no token: it answers only
 * loopback requests without proxy headers, like diagram-service's /internal).
 * Each number is `ok`, `not_issued` (Payanda never gave it out) or
 * `used_elsewhere` (a part of another project has it).
 *
 * Payanda down, slow, an old version without the endpoint or a bad answer →
 * `{ status: 'unavailable' }`; the gate then saves without the check and says
 * so. Never throws.
 */
import {
  PAYANDA_INTERNAL_URL_DEFAULT, PAYANDA_NUMBERS_TIMEOUT_MS, PAYANDA_NUMBERS_MAX,
} from '../config/constants.js';
import { projectUuid } from '../lib/sysml-uuid.js';

export type PartNumberStatus = 'ok' | 'not_issued' | 'used_elsewhere';

export type NumberCheck =
  | { status: 'ok'; results: Map<string, PartNumberStatus> }
  | { status: 'unavailable'; message: string };

const STATUSES = new Set<PartNumberStatus>(['ok', 'not_issued', 'used_elsewhere']);

export function payandaInternalUrl(): string {
  return (process.env.PAYANDA_INTERNAL_URL || PAYANDA_INTERNAL_URL_DEFAULT).replace(/\/+$/, '');
}

export async function checkPartNumbers(projectId: string, numbers: readonly string[]): Promise<NumberCheck> {
  const unique = [...new Set(numbers)].slice(0, PAYANDA_NUMBERS_MAX);
  if (unique.length === 0) return { status: 'ok', results: new Map() };
  let res: Response;
  try {
    res = await fetch(`${payandaInternalUrl()}/internal/part-numbers/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project: projectUuid(projectId), numbers: unique }),
      signal: AbortSignal.timeout(PAYANDA_NUMBERS_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return { status: 'unavailable', message: timedOut ? 'Payanda did not answer in time' : 'Payanda unavailable' };
  }
  if (!res.ok) return { status: 'unavailable', message: `Payanda answered ${res.status}` };
  try {
    const body = await res.json() as { results?: Record<string, unknown> };
    const results = new Map<string, PartNumberStatus>();
    for (const n of unique) {
      const s = body.results?.[n];
      if (typeof s !== 'string' || !STATUSES.has(s as PartNumberStatus)) {
        return { status: 'unavailable', message: 'Payanda gave no answer for every number' };
      }
      results.set(n, s as PartNumberStatus);
    }
    return { status: 'ok', results };
  } catch {
    return { status: 'unavailable', message: 'Payanda gave an unreadable answer' };
  }
}

export type NumberIssue =
  | { status: 'ok'; partNumber: string }
  | { status: 'unavailable'; message: string };

const ISSUED = /^[A-Z0-9-]{3,40}$/;

/**
 * Reserves a new part number in Payanda in the user's name (the structural
 * MCP tools add_part and mark_payanda_item, decision 2026-12-18): Payanda's
 * loopback endpoint `POST /internal/part-numbers/issue` does what its MCP tool
 * next_part_number does (payanda-platform part_numbers.issue, via = mcp), so
 * the write gate later finds the number issued. Never throws.
 */
export async function issuePartNumber(userEmail: string): Promise<NumberIssue> {
  let res: Response;
  try {
    res = await fetch(`${payandaInternalUrl()}/internal/part-numbers/issue`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user: userEmail }),
      signal: AbortSignal.timeout(PAYANDA_NUMBERS_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return { status: 'unavailable', message: timedOut ? 'Payanda did not answer in time' : 'Payanda unavailable' };
  }
  if (!res.ok) return { status: 'unavailable', message: `Payanda answered ${res.status}` };
  try {
    const body = await res.json() as { part_number?: unknown };
    const pn = body.part_number;
    if (typeof pn !== 'string' || !ISSUED.test(pn)) return { status: 'unavailable', message: 'Payanda gave no part number' };
    return { status: 'ok', partNumber: pn };
  } catch {
    return { status: 'unavailable', message: 'Payanda gave an unreadable answer' };
  }
}

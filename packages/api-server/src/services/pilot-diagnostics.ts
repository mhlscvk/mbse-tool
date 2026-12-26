/**
 * Diagnostics from the OMG SysML v2 Pilot Implementation (sysml-pilot service),
 * reported next to Systemodel's own parser diagnostics by get_diagnostics and
 * validate_content with source "SysML Pilot".
 *
 * Uses the pilot's `/parse` with `issuesOnly: true`: parse + validate, no
 * element export, so it is cheap. The pilot is optional here: when it is down,
 * loading, busy past the timeout or answers badly, the caller gets
 * `{ status: 'unavailable' }` and still returns Systemodel's diagnostics.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { withSharedLibraries } from '../extensions/library.js';
import { PILOT_DIAGNOSTICS_TIMEOUT_MS } from '../config/constants.js';
import { pilotUrl, type PilotIssue } from './sysml-commits.js';
import type { UnmappedEntry } from './view-warnings.js';
import { viewOfBody, type EngineeringViewData } from './view-model.js';

export const PILOT_SOURCE = 'SysML Pilot';

/** Any UUID: issuesOnly assigns no element ids. */
const NAMESPACE = '00000000-0000-5000-8000-000000000000';

export type PilotCheck =
  | { status: 'ok'; pilotVersion: string; byFile: Map<string, DiagramDiagnostic[]>; unmapped?: UnmappedEntry[]; view?: EngineeringViewData }
  | { status: 'unavailable'; message: string };

interface WireFile { name: string; content: string }

/** Pilot issue (1-based line/column, exclusive end column) → DiagramDiagnostic. */
export function toDiagnostic(i: PilotIssue): DiagramDiagnostic {
  const line = Math.max(1, Number(i.line) || 0);
  const column = Math.max(1, Number(i.column) || 0);
  const hasEnd = Number(i.endLine) >= line && Number(i.endColumn) > 0;
  return {
    severity: i.severity === 'error' || i.severity === 'warning' ? i.severity : 'info',
    message: String(i.message ?? ''),
    line,
    column,
    endLine: hasEnd ? Number(i.endLine) : line,
    endColumn: hasEnd ? Number(i.endColumn) : column + 1,
  };
}

/** Pilot issues for every file, keyed by the name each file was sent with. Never throws. */
export async function pilotIssues(files: WireFile[], opts: { view?: boolean } = {}): Promise<PilotCheck> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;

  let res: Response;
  try {
    res = await fetch(`${pilotUrl()}/parse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        namespace: NAMESPACE,
        // `view` asks for the engineering view too (same parse and issues, plus what it cannot read)
        ...(opts.view ? { view: true } : { issuesOnly: true }),
        files: withSharedLibraries(files),
      }),
      signal: AbortSignal.timeout(PILOT_DIAGNOSTICS_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      status: 'unavailable',
      message: timedOut ? `SysML pilot timed out after ${PILOT_DIAGNOSTICS_TIMEOUT_MS / 1000}s` : 'SysML pilot unavailable',
    };
  }
  if (res.status === 503) return { status: 'unavailable', message: 'SysML pilot is loading' };
  if (!res.ok) return { status: 'unavailable', message: `SysML pilot returned HTTP ${res.status}` };

  let body: { pilotVersion?: string; issues?: PilotIssue[]; unmapped?: UnmappedEntry[] } & Record<string, unknown>;
  try {
    body = await res.json() as typeof body;
  } catch {
    return { status: 'unavailable', message: 'SysML pilot returned an incomplete response' };
  }
  if (!Array.isArray(body.issues)) return { status: 'unavailable', message: 'SysML pilot returned no issues list' };

  const byFile = new Map<string, DiagramDiagnostic[]>(files.map(f => [f.name, []]));
  for (const issue of body.issues) {
    byFile.get(issue.file)?.push(toDiagnostic(issue));
  }
  return {
    status: 'ok', pilotVersion: body.pilotVersion ?? 'unknown', byFile,
    ...(opts.view && Array.isArray(body.unmapped) ? { unmapped: body.unmapped } : {}),
    ...(opts.view && viewOfBody(body) ? { view: viewOfBody(body) } : {}),
  };
}

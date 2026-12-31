/**
 * Where every name of a project is declared and referred to, as the SysML Pilot resolves them
 * (`/parse` with `references: true`, ReferenceIndex.java). For changes that must reach every
 * reference or be sure there is none (rename_element, remove_part): there is no text-level
 * fallback, without the pilot such a change is refused.
 */
import { withSharedLibraries } from '../extensions/library.js';
import { PILOT_DIAGNOSTICS_TIMEOUT_MS } from '../config/constants.js';
import { BadRequest, ServiceUnavailable } from '../lib/errors.js';
import { pilotUrl, type PilotIssue } from './sysml-commits.js';

export interface NamedElement {
  /** Number in writing order; a change that only replaces names keeps it. */
  n: number;
  file: string;
  /** The metaclass, e.g. PartDefinition, PartUsage, RequirementUsage. */
  kind: string;
  name: string | null;
  shortName: string | null;
  owner: number | null;
  /** An element without a name of its own takes that of this one (`:>> mass`, `perform f`). */
  namedBy?: number;
  start: number;
  end: number;
  nameStart?: number;
  nameEnd?: number;
}
/** One written name; `to` is null when it leads to a library element (`library`) or is not known. */
export interface ReferredName { start: number; end: number; to: number | null; library?: string }
/** `A::B::c` is one reference with three names. */
export interface Reference { file: string; names: ReferredName[] }
export interface NameIndex { elements: NamedElement[]; references: Reference[]; issues: PilotIssue[] }

interface WireFile { name: string; content: string }

/** The index of the files (named by their key), or a refusal that says why there is none. */
export async function nameIndex(files: readonly WireFile[], names: Map<string, string>): Promise<NameIndex> {
  const unavailable = (why: string) => ServiceUnavailable(`This change needs the SysML Pilot to find every reference, and it gave none (${why}); `
    + 'nothing was changed. Try again in a minute.');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.INTERNAL_API_TOKEN) headers['x-internal-token'] = process.env.INTERNAL_API_TOKEN;
  let body: Partial<NameIndex> & { files?: { name: string; status: string }[] };
  try {
    const res = await fetch(`${pilotUrl()}/parse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ namespace: '00000000-0000-5000-8000-000000000000', references: true, files: withSharedLibraries([...files]) }),
      signal: AbortSignal.timeout(PILOT_DIAGNOSTICS_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = await res.json() as typeof body;
  } catch (err) {
    throw unavailable(err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : err instanceof Error ? err.message : 'no answer');
  }
  if (!Array.isArray(body.elements) || !Array.isArray(body.references) || !Array.isArray(body.issues) || !Array.isArray(body.files)) {
    throw unavailable('an older pilot is running');
  }
  const bad = body.files.filter(f => f.status !== 'ok');
  if (bad.length) {
    const first = body.issues.find(i => i.severity === 'error');
    throw BadRequest(`The model has errors in ${bad.map(f => names.get(f.name) ?? f.name).join(', ')}, so its references cannot all be found; nothing was changed. `
      + `Fix them first (get_diagnostics)${first ? `: ${names.get(first.file) ?? first.file}, line ${first.line}: ${first.message}` : '.'}`);
  }
  return { elements: body.elements, references: body.references, issues: body.issues };
}

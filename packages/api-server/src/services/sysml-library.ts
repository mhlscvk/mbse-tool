/**
 * Standard library elements for the SysML v2 API.
 *
 * Commits hold only the project's own elements. Their references into the
 * standard library (ISQ, SI, ScalarValues, ...) carry the library elements'
 * own ids, which the pilot derives from their names: the same in every pilot
 * process for a given library version. GET .../elements/{id} answers such an
 * id with a summary from the pilot's loaded library (packages/sysml-pilot
 * LibraryIndex): @id, @type, elementId, declaredName, declaredShortName, name,
 * shortName, qualifiedName, isLibraryElement: true.
 *
 * Found summaries are cached in memory (they only change with the library,
 * i.e. the pilot version; a new version empties the cache). Misses are not
 * cached: implicit library elements can appear later.
 */
import { SYSML_LIBRARY_CACHE_MAX, SYSML_LIBRARY_LOOKUP_TIMEOUT_MS } from '../config/constants.js';
import { pilotUrl } from './sysml-commits.js';

export type LibraryElement = Record<string, unknown> & { '@id': string; '@type': string };

export class LibraryUnavailable extends Error {}

const cache = new Map<string, LibraryElement>();
let cachedVersion: string | undefined;

function remember(el: LibraryElement): void {
  const id = el['@id'].toLowerCase();
  cache.delete(id);
  cache.set(id, el);
  if (cache.size > SYSML_LIBRARY_CACHE_MAX) cache.delete(cache.keys().next().value!);
}

/**
 * Library element summary for an id, or null if the id is not a library
 * element. Throws LibraryUnavailable when the pilot cannot answer.
 */
export async function getLibraryElement(id: string): Promise<LibraryElement | null> {
  const key = id.toLowerCase();
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit); // LRU
    return hit;
  }

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;
  let res: Response;
  try {
    res = await fetch(`${pilotUrl()}/library/elements`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ids: [key] }),
      signal: AbortSignal.timeout(SYSML_LIBRARY_LOOKUP_TIMEOUT_MS),
    });
  } catch {
    throw new LibraryUnavailable('SysML pilot unavailable');
  }
  if (!res.ok) throw new LibraryUnavailable(`SysML pilot returned HTTP ${res.status}`);
  let body: { pilotVersion?: string; elements?: LibraryElement[] };
  try {
    body = await res.json() as typeof body;
  } catch {
    throw new LibraryUnavailable('SysML pilot returned an invalid response');
  }
  if (body.pilotVersion !== cachedVersion) {
    cache.clear();
    cachedVersion = body.pilotVersion;
  }
  const el = body.elements?.find(e => typeof e?.['@id'] === 'string' && e['@id'].toLowerCase() === key);
  if (!el) return null;
  remember(el);
  return el;
}

export function _resetLibraryCacheForTests(): void {
  cache.clear();
  cachedVersion = undefined;
}

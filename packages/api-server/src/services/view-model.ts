/**
 * The engineering view of a set of files that are not saved yet (a write's
 * candidate), as the text-level rules need it: names resolved by the SysML
 * Pilot (imports, qualified names, short names). Plan "Tek anlam katmanı",
 * step 7. The text rules stay the fallback for files the view does not cover.
 */

export interface ViewLoc { file: string; line: number }
export interface ViewRef { id: string; name: string; qualifiedName?: string }
export interface ViewUsage { id: string; name: string; definition: ViewRef | null; loc: ViewLoc | null }
export interface ViewPartDef {
  id: string; name: string; qualifiedName: string; discipline: string | null; stage?: string | null;
  payandaItem: { values: Record<string, unknown> } | null;
  usages: ViewUsage[]; actions: { id: string; name: string }[]; loc: ViewLoc | null;
}
export interface ViewNamed { id: string; name: string; qualifiedName: string; loc?: ViewLoc | null }
export interface ViewEnd { element: ViewRef; definition?: ViewRef | null }
export interface ViewRelation {
  kind: string; source: ViewEnd; target: ViewEnd; owner: ViewRef | null; loc: ViewLoc | null;
}
export interface ViewVerification {
  name: string; shortName: string | null; subject: ViewRef | null; loc: ViewLoc | null;
}

export interface EngineeringViewData {
  partDefinitions: ViewPartDef[];
  requirements: ViewNamed[];
  requirementDefinitions: ViewNamed[];
  actionDefinitions: ViewRef[];
  actions: { id: string; name: string }[];
  relations: ViewRelation[];
  verifications: ViewVerification[];
}

/** A view and the files (by the name they were sent with) it covers completely. */
export interface ResolvedView { view: EngineeringViewData; covered: Set<string> }

/**
 * The view of a pilot check; null when the pilot gave none. A file with an
 * error is left out of the view, so it is not covered.
 */
export function resolvedView(
  check: { status: string; view?: EngineeringViewData; byFile?: Map<string, { severity: string }[]> } | null,
): ResolvedView | null {
  if (check?.status !== 'ok' || !check.view || !check.byFile) return null;
  const covered = new Set([...check.byFile].filter(([, list]) => !list.some(d => d.severity === 'error')).map(([name]) => name));
  return { view: check.view, covered };
}

const VIEW_LISTS = ['partDefinitions', 'requirements', 'requirementDefinitions', 'actionDefinitions', 'actions', 'relations', 'verifications'] as const;

/** The view inside a pilot response; undefined when a list is missing (an old pilot). */
export function viewOfBody(body: Record<string, unknown>): EngineeringViewData | undefined {
  return VIEW_LISTS.every(k => Array.isArray(body[k])) ? body as unknown as EngineeringViewData : undefined;
}

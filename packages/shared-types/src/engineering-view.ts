// Mühendislik görünümü v1 tipleri. Tek kaynak: sozlesme/gorunum/v1/sema.json (burası onun TypeScript karşılığı).

export type ViewScalar = number | string | boolean | null;

export interface ViewRef { id: string; name: string; qualifiedName?: string }
export interface ViewLoc { file: string; line: number; column?: number; endLine?: number; endColumn?: number }

export interface ViewValueSource { id: string; source?: string | null; sourceRef?: string | null; recordedAt?: string | null; ownerApp?: string | null }
export interface ViewAttribute { name: string; value?: ViewScalar; unit?: string | null; loc?: ViewLoc | null; valueSource?: ViewValueSource | null }
export interface ViewMark { id: string; values: Record<string, unknown>; loc?: ViewLoc | null }
/** Every @PayandaItem of the project, wherever written. */
export interface ViewListedMark extends ViewMark { element?: ViewRef | null; onPartDefinition: boolean; fieldLocs?: Record<string, ViewLoc> }
/** An `attribute partNumber` written outside a mark. */
export interface ViewPlainPartNumber { owner?: ViewRef | null; value?: string | null; loc?: ViewLoc | null }
export interface ViewUsage { id: string; name: string; definition?: ViewRef | null; multiplicity?: number; typed?: boolean; isReference?: boolean; loc?: ViewLoc | null }
export interface ViewPort { name: string; type?: string | null }
export interface ViewAction {
  id: string;
  name: string;
  definition?: ViewRef | null;
  /** The ActionDefinition written in the project that types the action (a perform action's function); null when it has none. */
  actionDefinition?: ViewRef | null;
  owner?: ViewRef | null;
  loc?: ViewLoc | null;
}

export type ViewFlowNodeKind = 'state' | 'action' | 'start' | 'done' | 'decide' | 'merge' | 'fork' | 'join';
export interface ViewFlowNode {
  id: string;
  name: string;
  kind: ViewFlowNodeKind;
  type?: string | null;
  parent?: string | null;
  entry?: string | null;
  do?: string | null;
  exit?: string | null;
  initial?: string | null;
  parallel?: boolean;
  /** Assignments of entry / do / exit; absent when some depend on a condition (`if`, a loop, `decide`): the text stays. */
  entryAssigns?: ViewAssign[];
  doAssigns?: ViewAssign[];
  exitAssigns?: ViewAssign[];
  /** Targets of all assignments of entry / do / exit when some depend on a condition: none of these values is certain afterwards (do not read the text). A name `…`: something unknown was set, so no value at all is certain. */
  entryConditional?: string[];
  doConditional?: string[];
  exitConditional?: string[];
  /**
   * The steps of entry / do / exit, only next to `…Conditional`: following them tells which assignments run. Absent when
   * they could not all be read. `initial` null: the model gives no order for all steps. Ids start with `<node id>.entry.`.
   */
  entryBlock?: ViewFlowBlock;
  doBlock?: ViewFlowBlock;
  exitBlock?: ViewFlowBlock;
  /** The action's own assignments; absent when an `if`, a loop or a `decide` is written inside it. */
  assigns?: ViewAssign[];
  /** The targets instead of `assigns`, when some of them depend on a condition. */
  conditional?: string[];
  /** An `if` or a loop (`loop … until` is `while`); kind stays `action`. */
  control?: 'if' | 'while' | 'for';
  condition?: string | null;
  conditionExpr?: ViewExpr;
  until?: string | null;
  untilExpr?: ViewExpr;
  variable?: string | null;
  sequence?: string | null;
  sequenceExpr?: ViewExpr;
  /** `if`: then and else; loops: body. A branch that is not written is absent. */
  blocks?: { then?: ViewFlowBlock; else?: ViewFlowBlock; body?: ViewFlowBlock };
}
/** A branch or body of a control action, or the steps of an entry / do / exit / effect; ids start with the owner's id. */
export interface ViewFlowBlock { initial?: string | null; nodes: ViewFlowNode[]; edges: ViewFlowEdge[] }
export interface ViewFlowEdge {
  id: string;
  name?: string | null;
  from: string;
  to: string;
  trigger?: string | null;
  guard?: string | null;
  effect?: string | null;
  guardExpr?: ViewExpr;
  /** Assignments of the effect; absent when some depend on a condition. */
  effectAssigns?: ViewAssign[];
  effectConditional?: string[];
  /** The steps of the effect (see entryBlock); ids start with `<edge id>.effect.`. */
  effectBlock?: ViewFlowBlock;
}
/** A guard or value expression as a tree (units dropped); absent when it has no such form. */
export type ViewExpr =
  | { k: 'sabit'; v: number | boolean | string }
  | { k: 'ad'; ad: string }
  | { k: 'tek'; isl: string; a: ViewExpr }
  | { k: 'cift'; isl: string; a: ViewExpr; b: ViewExpr };
export interface ViewAssign { target: string; value?: ViewExpr | null }
/** A part definition's `exhibit state` / `perform action` usage with its content, expressions as readable text ("…" when unresolved). */
export interface ViewFlow {
  name?: string | null;
  kind: 'state' | 'action';
  definition?: string | null;
  doc?: string | null;
  initial?: string | null;
  parallel?: boolean;
  nodes: ViewFlowNode[];
  edges: ViewFlowEdge[];
}
export interface ViewConnection { kind: string; from?: string | null; to?: string | null; fromPath: string; toPath: string }

export interface ViewPartDefinition {
  id: string;
  name: string;
  qualifiedName: string;
  specializes: string[];
  discipline?: 'mechanical' | 'electronic' | 'software' | null;
  isMechanism?: boolean;
  stage?: string | null;
  architectureLevel?: string | null;
  payandaItem?: ViewMark | null;
  productionRef?: ViewMark | null;
  attributes: ViewAttribute[];
  usages: ViewUsage[];
  ports?: ViewPort[];
  states?: string[];
  actions?: ViewAction[];
  connections?: ViewConnection[];
  flows?: ViewFlow[];
  loc?: ViewLoc | null;
}

export interface ViewRequirement {
  id: string;
  name: string;
  qualifiedName?: string;
  shortName?: string | null;
  definition?: ViewRef | null;
  doc?: string | null;
  owner?: ViewRef | null;
  loc?: ViewLoc | null;
}
export interface ViewRequirementDefinition { id: string; name: string; qualifiedName?: string; shortName?: string | null; doc?: string | null }

export interface ViewEnd { element: ViewRef; definition?: ViewRef | null; path?: string[] }
export interface ViewRelation {
  id: string;
  kind: 'satisfy' | 'allocate';
  source: ViewEnd;
  target: ViewEnd;
  owner?: ViewRef | null;
  loc?: ViewLoc | null;
}

export interface ViewCriterion { feature: string; op: '<=' | '>=' | '<' | '>' | '=='; value: ViewScalar; unit?: string | null }
export interface ViewVerification {
  id: string;
  name: string;
  shortName: string | null;
  subject?: ViewRef | null;
  verifies: ViewRef[];
  doc?: string | null;
  criteria?: ViewCriterion[];
  loc?: ViewLoc | null;
}
export interface ViewEvidence { id: string; case: string; values: Record<string, unknown> }
export interface ViewUnmapped {
  id: string;
  kind: string;
  reason: string;
  owner?: string | null;
  name?: string | null;
  message?: string | null;
  loc?: ViewLoc | null;
}

export interface ViewParse {
  status: 'ok' | 'partial' | 'failed';
  files: { name: string; status: string }[];
  issues: { file: string; severity: string; line?: number; column?: number; message: string }[];
}

export interface EngineeringView {
  viewVersion: '1';
  projectId: string;
  commitId: string;
  pilotVersion: string;
  packages: string[];
  requirementDefinitions: ViewRequirementDefinition[];
  requirements: ViewRequirement[];
  partDefinitions: ViewPartDefinition[];
  marks?: ViewListedMark[];
  plainPartNumbers?: ViewPlainPartNumber[];
  usages: ViewUsage[];
  actionDefinitions: ViewRef[];
  actions: ViewAction[];
  relations: ViewRelation[];
  verifications: ViewVerification[];
  evidence: ViewEvidence[];
  unmapped: ViewUnmapped[];
  /** Ayrıştırma hükmü (v1'e eklendi): görünüm, hatalı dosyalar olmadan üretilmiş olabilir. */
  parse?: ViewParse;
}

/**
 * Payanda checks (source "Payanda") for a project that Payanda plm reads
 * (`payandaLinked`) or that uses @PayandaItem. In a linked project they are
 * errors, so the MCP write gate (services/write-gate.ts) refuses a write that
 * adds one (decision 2026-12-18); elsewhere they stay warnings.
 *
 * Payanda takes a part def as a part (Item) only when it carries
 * `@PayandaItem { partNumber = "…"; }`, and a part number names one part
 * across all projects. AI clients that never read the MCP resources write
 * `attribute partNumber = "…"` instead and invent numbers (Gemini web,
 * 2026-12-16); these warnings tell them in the write result.
 *
 * Rules: plain `attribute partNumber`, @PayandaItem without or with a
 * malformed part number, a part number used twice, an untyped part usage in a
 * @PayandaItem part def, and a board component used outside its board
 * (counted twice in the product tree; Muhlis's choice 2026-12-18: only board
 * components, so a screw in two assemblies stays fine). The write gate adds
 * two rules that need the saved project: payandaItemChanges (number, revision
 * or lifecycle of an existing part changed) and newPartNumbers (checked with
 * Payanda's registry, services/payanda-numbers.ts).
 *
 * Names are resolved by the engineering view (services/view-model.ts) when the
 * caller has one: the board-component rule and the part changes then follow
 * imports, qualified and short names, and the constructs Payanda's reader would
 * skip are reported (PAYANDA_SKIP_RULES). Without a view (pilot down, a file
 * with errors) the rules are text-level: comments are blanked and names are
 * matched by their last segment. The other rules are about the text as written
 * and need no resolution.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { declaresPayandaCore } from '@systemodel/shared-types';
import type { ResolvedView, ViewLoc, ViewPartDef, ViewRef } from './view-model.js';

export const PAYANDA_SOURCE = 'Payanda';

export type PayandaDiagnostic = DiagramDiagnostic & { source: string; rule?: string };

/** 'error' in a project linked to Payanda, 'warning' elsewhere. */
export type PayandaLevel = 'error' | 'warning';

/** Same rule as the guide: upper-case letters, digits and '-', 3–40 characters. */
export const PART_NUMBER = /^[A-Z0-9-]{3,40}$/;

const MARK_HINT = 'Mark the part def with @PayandaItem { partNumber = "…"; revision = "A"; lifecycle = LifecycleState::draft; } '
  + '(after private import PayandaCore::*;) and take the number from Payanda\'s MCP tool next_part_number';

/** Whether the checks apply: the project is linked to Payanda, or a file uses @PayandaItem. */
export function payandaChecksApply(linked: boolean, contents: readonly string[]): boolean {
  return linked || contents.some(c => /\bPayandaItem\b/.test(c));
}

/**
 * Blank comments (`// …`, `/* … *\/`) with spaces, keeping newlines and every
 * offset; string and quoted-name literals are left as they are.
 */
export function blankComments(text: string): string {
  const out = text.split('');
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") {
      i++;
      while (i < text.length && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') out[i++] = ' ';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (; i < stop; i++) if (text[i] !== '\n') out[i] = ' ';
    } else {
      i++;
    }
  }
  return out.join('');
}

function position(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let start = 0;
  for (let i = 0; i < offset; i++) if (text[i] === '\n') { line++; start = i + 1; }
  return { line, column: offset - start + 1 };
}

interface Occurrence { key: string; value: string; start: number; end: number; marked: boolean }

interface Found {
  occurrences: Occurrence[];
  diagnostics: PayandaDiagnostic[];
}

function diag(level: PayandaLevel, text: string, start: number, end: number, message: string): PayandaDiagnostic {
  const a = position(text, start);
  const b = position(text, end);
  return { severity: level, message, line: a.line, column: a.column, endLine: b.line, endColumn: b.column, source: PAYANDA_SOURCE };
}

/** Body of the `{ … }` block that starts at `open` (metadata bodies don't nest braces). */
export function blockEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

function scanFile(key: string, content: string, level: PayandaLevel): Found {
  const warn = (text: string, start: number, end: number, message: string) => diag(level, text, start, end, message);
  const text = blankComments(content);
  const occurrences: Occurrence[] = [];
  const diagnostics: PayandaDiagnostic[] = [];
  const markedRanges: [number, number][] = [];

  // @PayandaItem usages: their partNumber is what Payanda reads.
  for (const m of text.matchAll(/@\s*(?:PayandaCore\s*::\s*)?PayandaItem\b/g)) {
    const after = m.index! + m[0].length;
    const rest = text.slice(after);
    const brace = /^\s*\{/.exec(rest);
    if (!brace) {
      diagnostics.push(warn(text, m.index!, after,
        '@PayandaItem has no partNumber: Payanda skips this part. Write @PayandaItem { partNumber = "…"; revision = "A"; '
        + 'lifecycle = LifecycleState::draft; } with a number from Payanda\'s MCP tool next_part_number.'));
      continue;
    }
    const open = after + brace[0].length - 1;
    const close = blockEnd(text, open);
    markedRanges.push([open, close]);
    const body = text.slice(open, close);
    const pn = /\bpartNumber\s*=\s*"([^"\n]*)"/.exec(body);
    if (!pn) {
      diagnostics.push(warn(text, m.index!, after,
        '@PayandaItem has no partNumber: Payanda skips this part. Add partNumber = "…"; with a number from Payanda\'s MCP tool next_part_number.'));
      continue;
    }
    const start = open + pn.index;
    const end = start + pn[0].length;
    occurrences.push({ key, value: pn[1], start, end, marked: true });
    if (!PART_NUMBER.test(pn[1])) {
      diagnostics.push(warn(text, start, end,
        `Part number "${pn[1]}" is not valid for Payanda: use upper-case letters, digits and '-' (3–40 characters).`));
    }
  }

  const inMarked = (offset: number) => markedRanges.some(([a, b]) => offset > a && offset < b);

  // Plain `attribute partNumber …`: Payanda does not read it.
  for (const m of text.matchAll(/\battribute\s+(?::>>\s*|redefines\s+)?partNumber\b/g)) {
    if (inMarked(m.index!)) continue;
    const start = m.index!;
    const line = text.slice(start, text.indexOf('\n', start) < 0 ? text.length : text.indexOf('\n', start));
    const value = /=\s*"([^"\n]*)"/.exec(line);
    const end = start + (value ? value.index + value[0].length : m[0].length);
    if (value) occurrences.push({ key, value: value[1], start, end, marked: false });
    diagnostics.push(warn(text, start, end,
      `Payanda does not read a plain partNumber attribute, so this is not a Payanda part. ${MARK_HINT}.`));
  }

  return { occurrences, diagnostics };
}

/**
 * Payanda warnings for the files whose key is in `targets` (all files when
 * omitted). Duplicates are counted across every file given; a file that
 * declares PayandaCore itself is skipped.
 */
export function payandaChecks(
  files: readonly { key: string; name?: string; content: string }[],
  targets?: readonly string[],
  opts: { linked?: boolean; view?: ResolvedView | null } = {},
): Map<string, PayandaDiagnostic[]> {
  const level: PayandaLevel = opts.linked ? 'error' : 'warning';
  const scanned = new Map<string, Found & { content: string; name: string }>();
  for (const f of files) {
    if (declaresPayandaCore(f.content)) continue;
    scanned.set(f.key, { ...scanFile(f.key, f.content, level), content: f.content, name: f.name ?? f.key });
  }
  const plain = [...scanned].map(([key, s]) => ({ key, content: s.content }));
  const structural = structureChecks(plain, level, opts.view);
  if (opts.view) {
    for (const [key, list] of skippedByPayanda(plain, opts.view)) structural.set(key, [...(structural.get(key) ?? []), ...list]);
  }

  const byValue = new Map<string, Occurrence[]>();
  for (const s of scanned.values()) {
    for (const o of s.occurrences) {
      if (!o.value) continue;
      byValue.set(o.value, [...(byValue.get(o.value) ?? []), o]);
    }
  }

  const out = new Map<string, PayandaDiagnostic[]>();
  for (const [key, s] of scanned) {
    if (targets && !targets.includes(key)) continue;
    const diags = [...s.diagnostics, ...(structural.get(key) ?? [])];
    for (const o of s.occurrences) {
      const same = byValue.get(o.value) ?? [];
      if (same.length < 2) continue;
      // No line numbers in the message: the write gate compares errors by message, and a moved line
      // must not make an old duplicate look new.
      const where = [...new Set(same.filter(x => x !== o).map(x => (x.key === key ? 'this file' : scanned.get(x.key)!.name)))];
      diags.push(diag(level, s.content, o.start, o.end,
        `Part number "${o.value}" is used ${same.length} times in this project (also in ${where.join(', ')}). `
        + 'A part number names one part; take a free one from Payanda\'s MCP tool next_part_number.'));
    }
    out.set(key, diags);
  }
  return out;
}


// ── Structure: part defs, their usages and their @PayandaItem ────────────────

export const NAME = String.raw`(?:[A-Za-z_]\w*|'[^'\n]*')`;
export const QNAME = String.raw`${NAME}(?:\s*::\s*${NAME})*`;

/** Last segment of a (qualified) name, quotes removed. */
export function last(qname: string): string {
  const seg = qname.split('::').pop()!.trim();
  return seg.startsWith("'") ? seg.slice(1, -1) : seg;
}

export interface ItemFields { partNumber?: string; revision?: string; lifecycle?: string; start: number; end: number }

export interface PartDef {
  key: string;
  content: string;
  name: string;
  /** Offset of the name and of the body's braces. */
  nameStart: number; nameEnd: number; open: number; close: number;
  specializes: string[];
  item?: ItemFields;
  usages: { name: string; type?: string; start: number; end: number }[];
}

/** Text of `text` with the bodies of nested part defs (inside open..close) blanked. */
function ownBody(text: string, open: number, close: number, nested: PartDef[]): string {
  const body = text.slice(0, close).split('');
  for (const d of nested) {
    if (d.open > open && d.close < close) for (let i = d.open + 1; i < d.close; i++) if (body[i] !== '\n') body[i] = ' ';
  }
  return body.join('');
}

export function partDefsOf(key: string, content: string): PartDef[] {
  const text = blankComments(content);
  const defs: PartDef[] = [];
  const header = new RegExp(String.raw`\bpart\s+def\s+(?:<[^>\n]*>\s*)?(${NAME})([^{;]*)\{`, 'g');
  for (const m of text.matchAll(header)) {
    const nameStart = m.index! + m[0].indexOf(m[1], m[0].indexOf('def') + 3);
    const open = m.index! + m[0].length - 1;
    const specializes = [...m[2].matchAll(new RegExp(String.raw`(?::>|\bspecializes\b)\s*(${QNAME}(?:\s*,\s*${QNAME})*)`, 'g'))]
      .flatMap(x => x[1].split(',').map(last));
    defs.push({
      key, content, name: last(m[1]), nameStart, nameEnd: nameStart + m[1].length, open, close: blockEnd(text, open),
      specializes, usages: [],
    });
  }
  for (const d of defs) {
    const body = ownBody(text, d.open, d.close, defs);
    const own = body.slice(d.open + 1, d.close);
    const mark = /@\s*(?:PayandaCore\s*::\s*)?PayandaItem\s*\{/.exec(own);
    if (mark) {
      const open = d.open + 1 + mark.index + mark[0].length - 1;
      const close = blockEnd(text, open);
      const fields = text.slice(open, close);
      d.item = {
        partNumber: /\bpartNumber\s*=\s*"([^"\n]*)"/.exec(fields)?.[1],
        revision: /\brevision\s*=\s*"([^"\n]*)"/.exec(fields)?.[1],
        lifecycle: /\blifecycle\s*=\s*(?:LifecycleState\s*::\s*)?(\w+)/.exec(fields)?.[1],
        start: open, end: close + 1,
      };
    }
    // Part usages: typed `part x[n] : T …` and untyped `part x[n] { … }` / `part x;` (not `ref part`).
    const usage = new RegExp(String.raw`(?<!\bref\s+)\bpart\s+(?!def\b)(${NAME})\s*(?:\[[^\]\n]*\]\s*)?(?::\s*(${QNAME})|(?=[{;]))`, 'g');
    for (const u of own.matchAll(usage)) {
      const start = d.open + 1 + u.index!;
      d.usages.push({ name: last(u[1]), type: u[2] ? last(u[2]) : undefined, start, end: start + u[0].length });
    }
  }
  return defs;
}

function allPartDefs(files: readonly { key: string; content: string }[]): PartDef[] {
  return files.filter(f => !declaresPayandaCore(f.content)).flatMap(f => partDefsOf(f.key, f.content));
}

const BOARD = 'ElektronikKart';
export const DISCIPLINES = ['MekanikParca', 'ElektronikKart', 'YazilimBileseni'];

/** Names of the part defs whose specialization chain reaches one of `roots`. */
export function specializing(defs: PartDef[], roots: readonly string[]): Set<string> {
  const byName = new Map(defs.map(d => [d.name, d]));
  const memo = new Map<string, boolean>();
  const reaches = (name: string, seen: Set<string>): boolean => {
    if (memo.has(name)) return memo.get(name)!;
    const d = byName.get(name);
    let yes = false;
    if (d && !seen.has(name)) {
      seen.add(name);
      yes = d.specializes.some(s => roots.includes(s) || reaches(s, seen));
    }
    memo.set(name, yes);
    return yes;
  };
  return new Set(defs.filter(d => reaches(d.name, new Set())).map(d => d.name));
}

/** Untyped part usages in @PayandaItem part defs and board components used outside their board. */
function structureChecks(
  files: { key: string; content: string }[], level: PayandaLevel, resolved?: ResolvedView | null,
): Map<string, PayandaDiagnostic[]> {
  const defs = allPartDefs(files);
  const out = new Map<string, PayandaDiagnostic[]>();
  const add = (d: PartDef, start: number, end: number, message: string) => {
    out.set(d.key, [...(out.get(d.key) ?? []), diag(level, blankComments(d.content), start, end, message)]);
  };

  for (const d of defs) {
    if (!d.item) continue;
    for (const u of d.usages) {
      if (u.type) continue;
      add(d, u.start, u.end,
        `Part usage '${u.name}' in the Payanda part '${d.name}' has no type, so Payanda skips it: it is no product-tree line `
        + `and allocations to it are dropped. Type it with a part def: part ${u.name} : <PartDef>; (mark that part def with `
        + '@PayandaItem when it gets a part number).');
    }
  }

  // Board components: unspecialized part defs used in a board (MCU, display, button). A part with a
  // discipline (a mechanical screw, firmware, another board) may sit in several places.
  const covered = (key: string) => !!resolved?.covered.has(key);
  if (resolved) boardRuleFromView(files, resolved, add);
  const boards = specializing(defs, [BOARD]);
  const withDiscipline = specializing(defs, DISCIPLINES);
  const onBoard = new Map<string, string[]>();          // component type -> boards that contain it
  for (const d of defs) {
    if (!boards.has(d.name)) continue;
    for (const u of d.usages) {
      if (u.type && !withDiscipline.has(u.type) && !DISCIPLINES.includes(u.type)) {
        onBoard.set(u.type, [...(onBoard.get(u.type) ?? []), d.name]);
      }
    }
  }
  for (const d of defs) {
    if (!d.item || boards.has(d.name) || covered(d.key)) continue;
    for (const u of d.usages) {
      const owners = u.type ? onBoard.get(u.type) : undefined;
      if (!owners) continue;
      add(d, u.start, u.end, boardMessage(u.type!, owners[0], d.name));
    }
  }
  return out;
}

// ── Rules over the engineering view (names resolved) ─────────────────────────

const boardMessage = (component: string, board: string, user: string) =>
  `'${component}' is a component of the board '${board}', so using it in '${user}' too counts it twice in the product tree. `
  + `Keep it only in '${board}' and refer to the board's usage instead (e.g. allocate x to <board usage>.<component usage>;).`;

/** Offsets of `name` on the line of `loc` (the whole line's start when it is not written there). */
function spanAt(content: string, loc: ViewLoc, name: string): { start: number; end: number; line: string } {
  const text = blankComments(content);
  let start = 0;
  for (let i = 1; i < loc.line; i++) {
    const next = text.indexOf('\n', start);
    if (next < 0) break;
    start = next + 1;
  }
  const stop = text.indexOf('\n', start);
  const line = text.slice(start, stop < 0 ? text.length : stop);
  const at = name ? line.search(new RegExp(String.raw`(?<![\w'])'?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'?(?![\w'])`)) : -1;
  const from = start + (at >= 0 ? at : line.length - line.trimStart().length);
  return { start: from, end: from + (at >= 0 ? name.length : 1), line };
}

const isRefUsage = (line: string, name: string) => new RegExp(String.raw`\bref\s+part\s+'?${name}\b`).test(line);

function boardRuleFromView(
  files: { key: string; content: string }[], { view, covered }: ResolvedView,
  add: (d: PartDef, start: number, end: number, message: string) => void,
): void {
  const byKey = new Map(files.map(f => [f.key, f.content]));
  const defs = new Map(view.partDefinitions.map(d => [d.id, d]));
  const onBoard = new Map<string, string>();             // component def id -> the first board that holds it
  for (const board of view.partDefinitions) {
    if (board.discipline !== 'electronic') continue;
    for (const u of board.usages) {
      const type = u.definition && defs.get(u.definition.id);
      if (type && !type.discipline && !onBoard.has(type.id)) onBoard.set(type.id, board.name);
    }
  }
  for (const d of view.partDefinitions) {
    if (!d.payandaItem || d.discipline === 'electronic' || !d.loc || !covered.has(d.loc.file)) continue;
    const content = byKey.get(d.loc.file);
    if (content === undefined) continue;
    for (const u of d.usages) {
      const board = u.definition && onBoard.get(u.definition.id);
      if (!board || !u.loc) continue;
      const at = spanAt(content, u.loc, u.name);
      if (isRefUsage(at.line, u.name)) continue;
      add({ key: d.loc.file, content } as PartDef, at.start, at.end, boardMessage(u.definition!.name, board, d.name));
    }
  }
}

/**
 * The reasons Payanda's view reader (gorunum_okuyucu.ATLAMA_NEDENLERI, listed
 * in sozlesme/gorunum/v1/kullananlar/payanda.json) skips a construct, each with
 * the rule that reports it at write time. 'view' reasons are reported by
 * services/view-warnings.ts.
 */
export const PAYANDA_SKIP_RULES: Record<string, string> = {
  'tipsiz-kullanim': 'untyped-part-usage',
  'satisfy-cozulemedi': 'satisfy-unresolved',
  'allocate-hedef': 'allocate-target',
  'allocate-kaynak': 'allocate-source',
  'vaka-eksik': 'verification-incomplete',
  'ad-cakismasi': 'duplicate-name',
};

/**
 * Warnings (never errors: they don't block a write) for what Payanda's reader
 * would skip. The same conditions as the reader's.
 */
function skippedByPayanda(files: { key: string; content: string }[], { view, covered }: ResolvedView): Map<string, PayandaDiagnostic[]> {
  const byKey = new Map(files.map(f => [f.key, f.content]));
  const out = new Map<string, PayandaDiagnostic[]>();
  const add = (rule: string, loc: ViewLoc | null | undefined, name: string, message: string) => {
    if (!loc || !covered.has(loc.file)) return;
    const content = byKey.get(loc.file);
    if (content === undefined) return;
    const at = spanAt(content, loc, name);
    out.set(loc.file, [...(out.get(loc.file) ?? []),
      { ...diag('warning', blankComments(content), at.start, at.end, message), rule }]);
  };

  const partDefs = new Set(view.partDefinitions.map(d => d.id));
  const isPartDef = (ref: ViewRef | null | undefined) => !!ref && partDefs.has(ref.id);
  const functions = new Set([...view.actions.map(a => a.id), ...view.partDefinitions.flatMap(d => d.actions.map(a => a.id))]);
  for (const r of view.relations) {
    if (r.kind === 'satisfy') {
      if (!isPartDef(r.source.definition)) {
        add(PAYANDA_SKIP_RULES['satisfy-cozulemedi'], r.loc, 'satisfy',
          `Payanda skips this satisfy of '${r.target.element.name}': what satisfies it does not resolve to a part def of this project. `
          + 'Write it in (or "by") a part usage typed by such a part def.');
      }
      continue;
    }
    if (r.kind !== 'allocate') continue;
    const fn = functions.has(r.source.element.id);
    const target = isPartDef(r.target.definition);
    if (!r.owner) {
      if (fn && !target) {
        add(PAYANDA_SKIP_RULES['allocate-hedef'], r.loc, 'allocate',
          `Payanda skips this allocate of '${r.source.element.name}': its target does not resolve to a part def of this project.`);
      } else if (!fn && !(isPartDef(r.source.definition) && target)) {
        add(PAYANDA_SKIP_RULES['allocate-kaynak'], r.loc, 'allocate',
          `Payanda skips this allocate: '${r.source.element.name}' is no function (perform action) and the two ends are not both `
          + 'parts typed by part defs.');
      }
    }
  }
  for (const v of view.verifications) {
    if (v.shortName && isPartDef(v.subject)) continue;
    add(PAYANDA_SKIP_RULES['vaka-eksik'], v.loc, v.name,
      `Payanda skips the verification def '${v.name}': it needs a short name (verification def <'ID'> ${v.name}) and a subject `
      + 'typed by a part def of this project.');
  }
  const named: [string, { name: string; qualifiedName?: string; loc?: ViewLoc | null }[]][] = [
    ['part def', view.partDefinitions], ['requirement def', view.requirementDefinitions], ['requirement', view.requirements],
  ];
  for (const [kind, list] of named) {
    const first = new Map<string, string>();
    for (const e of list) {
      const other = first.get(e.name);
      if (other === undefined) { first.set(e.name, e.qualifiedName ?? e.name); continue; }
      add(PAYANDA_SKIP_RULES['ad-cakismasi'], e.loc, e.name,
        `The ${kind} '${e.qualifiedName ?? e.name}' has the same name as '${other}'; Payanda keys these by name and reads only one. `
        + 'Give it another name.');
    }
  }
  return out;
}

/** Item fields of a part def as the view reads them, keyed by its qualified name. */
function viewItems({ view, covered }: ResolvedView): Map<string, ViewPartDef> {
  return new Map(view.partDefinitions.filter(d => d.loc && covered.has(d.loc.file)).map(d => [d.qualifiedName, d]));
}

// ── Rules that need the saved project (write gate) ───────────────────────────

/**
 * Errors for changes to existing Payanda parts: a part keeps its number, and
 * Payanda plm owns its revision and lifecycle (it writes them back itself).
 * Parts are matched by qualified name when both views are given (two packages
 * may each have a `Cover`), else by part def name; a part def that is gone
 * (deleted or renamed to a new number) is not an error.
 */
export function payandaItemChanges(
  before: readonly { key: string; content: string }[],
  after: readonly { key: string; content: string }[],
  views?: { before: ResolvedView; after: ResolvedView } | null,
): Map<string, PayandaDiagnostic[]> {
  /** The qualified name the view gives the part def written here; undefined without a view of it. */
  const qualifiedOf = (d: PartDef, r: ResolvedView | undefined) => r?.view.partDefinitions.find(v =>
    v.name === d.name && v.loc?.file === d.key && v.loc.line === position(d.content, d.nameStart).line)?.qualifiedName;
  const was_ = allPartDefs(before).filter(d => d.item);
  const byQualified = new Map(was_.flatMap(d => {
    const q = qualifiedOf(d, views?.before);
    return q ? [[q, d] as const] : [];
  }));
  const byName = new Map(was_.map(d => [d.name, d]));
  const now_ = allPartDefs(after);
  const unique = (list: PartDef[], name: string) => list.filter(d => d.name === name).length === 1;
  /** The saved part this part def was, if any. */
  const savedPart = (d: PartDef) => {
    const q = qualifiedOf(d, views?.after);
    if (!q || !byQualified.size) return byName.get(d.name);
    // Another package: a different part, unless the name is unique on both sides (the part def moved).
    return byQualified.get(q) ?? (unique(was_, d.name) && unique(now_, d.name) ? byName.get(d.name) : undefined);
  };
  const out = new Map<string, PayandaDiagnostic[]>();
  const add = (d: PartDef, start: number, end: number, message: string) => {
    out.set(d.key, [...(out.get(d.key) ?? []), diag('error', blankComments(d.content), start, end, message)]);
  };
  for (const d of now_) {
    const was = savedPart(d)?.item;
    if (!was) continue;
    if (!d.item) {
      add(d, d.nameStart, d.nameEnd,
        `@PayandaItem was removed from the Payanda part '${d.name}' (${was.partNumber ?? 'no number'}). Payanda plm owns this part: `
        + 'keep the mark as it was; a part leaves the product through an engineering change in plm.');
      continue;
    }
    const now = d.item;
    if (was.partNumber && now.partNumber !== was.partNumber) {
      add(d, now.start, now.end,
        `The part number of the existing part '${d.name}' changed from "${was.partNumber}" to "${now.partNumber ?? ''}". `
        + `A part keeps its number, also when it moves in the product tree: write partNumber = "${was.partNumber}". `
        + 'A new number is a new part (a new part def).');
    }
    for (const field of ['revision', 'lifecycle'] as const) {
      if (was[field] === undefined || now[field] === was[field]) continue;
      const value = field === 'revision' ? `revision = "${was[field]}"` : `lifecycle = LifecycleState::${was[field]}`;
      add(d, now.start, now.end,
        `The ${field} of the Payanda part '${d.name}' changed from ${was[field]} to ${now[field] ?? '(removed)'}. `
        + `Payanda plm owns it and changes it through an engineering change order (MDE): keep ${value};.`);
    }
  }
  return out;
}

/** A @PayandaItem part number in `after` that appears nowhere in `before`. */
export interface NewPartNumber { key: string; value: string; line: number; column: number; endLine: number; endColumn: number }

export function newPartNumbers(
  before: readonly { key: string; content: string }[],
  after: readonly { key: string; content: string }[],
): NewPartNumber[] {
  const known = new Set(before.filter(f => !declaresPayandaCore(f.content))
    .flatMap(f => scanFile(f.key, f.content, 'warning').occurrences.map(o => o.value)));
  const out: NewPartNumber[] = [];
  for (const f of after) {
    if (declaresPayandaCore(f.content)) continue;
    const text = blankComments(f.content);
    for (const o of scanFile(f.key, f.content, 'warning').occurrences) {
      if (!o.marked || !o.value || known.has(o.value) || !PART_NUMBER.test(o.value)) continue;
      const a = position(text, o.start);
      const b = position(text, o.end);
      out.push({ key: f.key, value: o.value, line: a.line, column: a.column, endLine: b.line, endColumn: b.column });
    }
  }
  return out;
}

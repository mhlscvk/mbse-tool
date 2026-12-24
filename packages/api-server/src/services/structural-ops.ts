/**
 * Structural MCP write tools (decision 2026-12-18, step 4 of the plan
 * "Ajan hatalarını sunucuda önleme"): add_part, move_part, allocate_function
 * and mark_payanda_item make one structural change by name, so an agent does
 * not rewrite a whole file for it.
 *
 * Each tool finds its elements by name (a qualified name narrows it), refuses
 * when a name is missing or names more than one element (it never guesses),
 * changes only the lines it needs (indentation and line endings kept), and
 * then goes through the same write gate as update_file (services/write-gate.ts):
 * a change that would add an error is refused and nothing is saved. A change
 * that touches two files is checked and saved together, as one commit.
 *
 * Part numbers come from Payanda itself (services/payanda-numbers.ts
 * issuePartNumber), reserved in the caller's name.
 *
 * The text is found and changed text-level (comments blanked, bodies split
 * into top-level statements). What a usage's type names is taken from the
 * engineering view (services/view-model.ts), so imports, qualified and short
 * names resolve as the SysML Pilot resolves them; without a view (pilot down,
 * a file with errors) types are matched by name, and the response says so.
 */
import { declaresPayandaCore } from '@systemodel/shared-types';
import { prisma } from '../db.js';
import { BadRequest } from '../lib/errors.js';
import { loadProjectFiles } from './diagnostics-ops.js';
import { blankComments, NAME, QNAME, last, PART_NUMBER, DISCIPLINES } from './payanda-checks.js';
import { similarNames } from './diagnostic-hints.js';
import { issuePartNumber } from './payanda-numbers.js';
import { checkWrites, type GateResult } from './write-gate.js';
import { pilotIssues } from './pilot-diagnostics.js';
import { savedViewFor } from './engineering-view.js';
import { resolvedView, type ResolvedView, type ViewPartDef } from './view-model.js';
import { updateFilesContent, assertContentSize } from './file-ops.js';

// ── Reading the model ─────────────────────────────────────────────────────────

export interface SFile { id: string; name: string; content: string; t: string; decls: Decl[] }

export interface Decl {
  fileId: string;
  kind: 'package' | 'def';
  /** For defs: the word before `def` ("part", "action", "case" …). */
  defKind: string;
  raw: string;
  name: string;
  /** The declared short name (`<'M1'>`), if any. */
  shortName?: string;
  nameStart: number;
  nameEnd: number;
  /** Offset of the `{` or `;` that ends the header. */
  headerEnd: number;
  open: number | null;
  close: number | null;
}

interface Stmt { start: number; end: number; text: string }

export interface Model { projectId: string; files: SFile[]; resolved?: ResolvedView | null }

const PLAIN = /^[A-Za-z_]\w*$/;

/** Comments blanked; `doc /* … *\/` and `comment … /* … *\/` end with a `;` so they split as statements. */
export function scanText(content: string): string {
  const t = blankComments(content).split('');
  for (const m of content.matchAll(/\b(?:doc|comment)\b[^;{}\n]*?\/\*/g)) {
    if (t[m.index!] === ' ') continue;                       // inside a comment
    const end = content.indexOf('*/', m.index! + m[0].length);
    if (end > 0) t[end + 1] = ';';
  }
  return t.join('');
}

function skipString(t: string, i: number): number {
  const q = t[i];
  i++;
  while (i < t.length && t[i] !== q && t[i] !== '\n') i += t[i] === '\\' ? 2 : 1;
  return i;
}

/** Index of the `}` that closes the `{` at `open`, or -1. */
export function matchBrace(t: string, open: number): number {
  let depth = 0;
  for (let i = open; i < t.length; i++) {
    const c = t[i];
    if (c === '"' || c === "'") { i = skipString(t, i); continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Top-level statements of the body between `open` and `close`. */
export function statements(t: string, open: number, close: number): Stmt[] {
  const out: Stmt[] = [];
  let i = open + 1;
  while (i < close) {
    while (i < close && /\s/.test(t[i])) i++;
    if (i >= close) break;
    const start = i;
    let end = close;
    for (; i < close; i++) {
      const c = t[i];
      if (c === '"' || c === "'") { i = skipString(t, i); continue; }
      if (c === ';') { end = i + 1; break; }
      if (c === '{') {
        const b = matchBrace(t, i);
        if (b < 0 || b > close) { end = close; break; }
        let j = b + 1;
        while (j < close && (t[j] === ' ' || t[j] === '\t')) j++;
        end = t[j] === ';' ? j + 1 : b + 1;
        break;
      }
    }
    out.push({ start, end, text: t.slice(start, end) });
    i = end;
  }
  return out;
}

const DECL = new RegExp(String.raw`\b(package|(\w+)\s+def)(\s+(?:<[^>\n]*>\s*)?)(${NAME})([^{;]*)([{;])`, 'g');

function declsOf(fileId: string, t: string): Decl[] {
  const out: Decl[] = [];
  for (const m of t.matchAll(DECL)) {
    const isPackage = m[1] === 'package';
    const nameStart = m.index! + m[1].length + m[3].length;
    const headerEnd = m.index! + m[0].length - 1;
    const open = m[6] === '{' ? headerEnd : null;
    const close = open === null ? null : matchBrace(t, open);
    if (open !== null && close! < 0) throw BadRequest('A file of the project has an unclosed "{"; fix it with update_file first');
    out.push({
      fileId, kind: isPackage ? 'package' : 'def', defKind: isPackage ? '' : m[2],
      raw: m[4], name: last(m[4]), shortName: /<\s*'?([^'>]*?)'?\s*>/.exec(m[3])?.[1], nameStart, nameEnd: nameStart + m[4].length, headerEnd, open, close,
    });
  }
  return out;
}

export function buildModel(projectId: string, files: readonly { id: string; name: string; content: string }[]): Model {
  return {
    projectId,
    files: files.filter(f => !declaresPayandaCore(f.content)).map(f => {
      const t = scanText(f.content);
      return { id: f.id, name: f.name, content: f.content, t, decls: declsOf(f.id, t) };
    }),
  };
}

async function loadModel(projectId: string): Promise<Model> {
  const files = await loadProjectFiles(projectId);
  const wire = files.map(f => ({ name: f.id, content: f.content }));
  let resolved: ResolvedView | null = null;
  try {
    resolved = await savedViewFor(projectId, wire);
  } catch { /* no stored view to use: ask the pilot */ }
  resolved ??= resolvedView(await pilotIssues(wire, { view: true }));
  return { ...buildModel(projectId, files), resolved };
}

/** Said in a change's summary when the names could not be resolved by the pilot. */
export const TEXT_LEVEL_NOTE = 'The SysML Pilot gave no view of the project, so names were matched as text (imports and short names are not followed).';

const lineAt = (content: string, offset: number) => content.slice(0, offset).split('\n').length;

/** The view's part def for a text declaration, when the view covers its file. */
function viewDef(model: Model, d: Decl): ViewPartDef | undefined {
  const r = model.resolved;
  if (!r?.covered.has(d.fileId)) return undefined;
  const line = lineAt(fileOf(model, d).content, d.nameStart);
  return r.view.partDefinitions.find(v => v.loc?.file === d.fileId && v.name === d.name && v.loc.line === line);
}

/** The part defs a usage of `owner` is typed by: the view's answer, else every part def with the written name. */
function typeDecls(model: Model, owner: Decl, usage: PartUsage): Decl[] {
  const id = viewDef(model, owner)?.usages.find(u => u.name === usage.name)?.definition?.id;
  const target = id && model.resolved!.view.partDefinitions.find(v => v.id === id);
  if (target) {
    const hit = allDecls(model).filter(d => d.defKind === 'part' && d.name === target.name && viewDef(model, d)?.id === id);
    if (hit.length === 1) return hit;
  }
  return usage.typeRaw ? findDecls(model, usage.typeRaw, 'part') : [];
}

const fileOf = (model: Model, d: Decl) => model.files.find(f => f.id === d.fileId)!;

/** Namespaces (packages and defs with a body) that contain `offset`, outermost first. */
function chainAt(file: SFile, offset: number): Decl[] {
  return file.decls
    .filter(d => d.open !== null && d.open < offset && offset < d.close!)
    .sort((a, b) => a.open! - b.open!);
}

const qualified = (model: Model, d: Decl) =>
  [...chainAt(fileOf(model, d), d.nameStart).map(x => x.name), d.name].join('::');

/** How to write a reference to `d` at `offset` of `file`: its plain name where it is in scope, else qualified. */
function refTo(model: Model, d: Decl, file: SFile, offset: number): string {
  const defChain = chainAt(fileOf(model, d), d.nameStart);
  if (d.fileId === file.id) {
    const here = chainAt(file, offset);
    if (defChain.every((x, i) => here[i] === x)) return d.raw;
  }
  return [...defChain.map(x => x.raw), d.raw].join('::');
}

function allDecls(model: Model): Decl[] {
  return model.files.flatMap(f => f.decls);
}

/** Definitions matching `name` (plain, quoted or qualified: `Pkg::Foo` narrows by the enclosing names). */
function findDecls(model: Model, name: string, defKind?: string): Decl[] {
  const segs = name.split('::').map(s => s.trim()).map(s => (s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1) : s));
  const want = segs[segs.length - 1];
  const prefix = segs.slice(0, -1);
  return allDecls(model).filter(d => {
    if (d.kind !== 'def' || (d.name !== want && d.shortName !== want)) return false;
    if (defKind && d.defKind !== defKind) return false;
    if (!prefix.length) return true;
    const chain = chainAt(fileOf(model, d), d.nameStart).map(x => x.name);
    return prefix.every((p, i) => chain[chain.length - prefix.length + i] === p);
  });
}

/** Exactly one definition, or a refusal that says why (missing, with similar names; or ambiguous). */
function oneDecl(model: Model, name: string, defKind: string, role: string, needBody = true): Decl {
  const found = findDecls(model, name, defKind);
  const kindName = `${defKind} def`;
  if (found.length === 0) {
    const similar = similarNames(last(name), [...new Set(allDecls(model).filter(d => d.defKind === defKind).map(d => d.name))]);
    throw BadRequest(`No ${kindName} named "${name}" (${role}) in this project.`
      + (similar.length ? ` Similar names: ${similar.join(', ')}.` : ''));
  }
  if (found.length > 1) {
    throw BadRequest(`"${name}" (${role}) names ${found.length} ${kindName}s: `
      + found.map(d => `${qualified(model, d)} in ${fileOf(model, d).name}`).join(', ')
      + '. Give the qualified name of the one you mean; nothing was changed.');
  }
  const d = found[0];
  if (needBody && d.open === null) {
    throw BadRequest(`The ${kindName} "${d.name}" (${role}) has no body ({ … }); use apply_edit for this change.`);
  }
  return d;
}

const bodyOf = (model: Model, d: Decl) => statements(fileOf(model, d).t, d.open!, d.close!);

const PART_USAGE = new RegExp(String.raw`^(?:ref\s+)?part\s+(?!def\b)(${NAME})\s*(\[[^\]\n]*\]\s*)?(?::\s*(${QNAME}))?`);
const FEATURE = new RegExp(String.raw`^(?:(?:in|out|inout|ref|abstract|derived|readonly|perform|exhibit|individual|variation|private|public|protected)\s+)*`
  + String.raw`(?:part|attribute|port|action|item|state|connection|interface|occurrence|requirement|constraint|calc|analysis|verification|`
  + String.raw`case|view|viewpoint|rendering|allocation|flow|enum|metadata|ref)\s+(?!def\b)(${NAME})`);

interface PartUsage extends Stmt { name: string; type?: string; typeRaw?: string }

function partUsages(model: Model, d: Decl): PartUsage[] {
  const out: PartUsage[] = [];
  for (const s of bodyOf(model, d)) {
    const m = PART_USAGE.exec(s.text);
    if (m) out.push({ ...s, name: last(m[1]), type: m[3] ? last(m[3]) : undefined, typeRaw: m[3] });
  }
  return out;
}

function declares(model: Model, d: Decl, name: string): boolean {
  return bodyOf(model, d).some(s => {
    const m = FEATURE.exec(s.text);
    return !!m && last(m[1]) === name;
  });
}

// ── Writing ───────────────────────────────────────────────────────────────────

interface Edit { fileId: string; at: number; del: number; text: string; seq: number }

let seqCounter = 0;
const edit = (fileId: string, at: number, text: string, del = 0): Edit => ({ fileId, at, del, text, seq: seqCounter++ });

const eolOf = (c: string) => (c.includes('\r\n') ? '\r\n' : '\n');
const lineStartOf = (c: string, off: number) => c.lastIndexOf('\n', off - 1) + 1;
const indentOf = (c: string, off: number) => /^[ \t]*/.exec(c.slice(lineStartOf(c, off)))![0];

function lineEndOf(c: string, off: number): number {
  let at = c.indexOf('\n', off);
  if (at < 0) at = c.length;
  if (at > 0 && c[at - 1] === '\r') at--;
  return at;
}

function indentUnit(c: string): string {
  const counts = c.split('\n').map(l => /^[ \t]*/.exec(l)![0]).filter(s => s.length > 0);
  if (counts.some(s => s.startsWith('\t'))) return '\t';
  const min = Math.min(...counts.map(s => s.length).filter(n => n >= 2), Infinity);
  return ' '.repeat(Number.isFinite(min) && min <= 8 ? min : 4);
}

/** Indentation of the statements in `d`'s body. */
function bodyIndent(file: SFile, d: Decl, stmts?: Stmt[]): string {
  const first = (stmts ?? statements(file.t, d.open!, d.close!))[0];
  if (first && file.t.slice(lineStartOf(file.t, first.start), first.start).trim() === '') return indentOf(file.content, first.start);
  return indentOf(file.content, d.nameStart) + indentUnit(file.content);
}

/** Insert `line` as a new line after the statement ending at `end`. */
function afterStmt(file: SFile, end: number, indent: string, line: string): Edit {
  return edit(file.id, lineEndOf(file.content, end), eolOf(file.content) + indent + line);
}

/** Insert `line` as the last line of `d`'s body. */
function beforeClose(file: SFile, d: Decl, indent: string, line: string): Edit {
  const c = file.content;
  const eol = eolOf(c);
  const close = d.close!;
  const ls = lineStartOf(c, close);
  if (file.t.slice(ls, close).trim() === '' && ls > d.open!) return edit(file.id, ls, indent + line + eol);
  const headerIndent = indentOf(c, d.nameStart);
  if (file.t.slice(d.open! + 1, close).trim() === '') {
    return edit(file.id, d.open! + 1, eol + indent + line + eol + headerIndent, close - d.open! - 1);
  }
  return edit(file.id, close, eol + indent + line + eol + headerIndent);
}

/** Insert `line` after the last body statement matching `pick`, else as the last line of the body. */
function insertInBody(model: Model, d: Decl, line: string, ...picks: ((s: Stmt) => boolean)[]): Edit {
  const file = fileOf(model, d);
  const stmts = bodyOf(model, d);
  const indent = bodyIndent(file, d, stmts);
  for (const pick of picks) {
    const hit = [...stmts].reverse().find(pick);
    if (hit) return afterStmt(file, hit.end, indent, line);
  }
  return beforeClose(file, d, indent, line);
}

const IMPORT_PAYANDA = /^(?:(?:private|public|protected)\s+)?import\s+(?:all\s+)?PayandaCore\s*::/;
const IMPORT_ANY = /^(?:(?:private|public|protected)\s+)?import\b/;

/** Adds `private import PayandaCore::*;` where `offset` cannot see PayandaCore yet. */
function ensurePayandaImport(model: Model, file: SFile, offset: number): Edit | null {
  const chain = chainAt(file, offset);
  for (const m of file.t.matchAll(/\b(?:(?:private|public|protected)\s+)?import\s+(?:all\s+)?PayandaCore\s*::/g)) {
    const at = chainAt(file, m.index!);
    if (at.every((x, i) => chain[i] === x)) return null;
  }
  const line = 'private import PayandaCore::*;';
  const pkg = chain.find(d => d.kind === 'package');
  if (!pkg) return edit(file.id, 0, line + eolOf(file.content));
  const stmts = bodyOf(model, pkg);
  const indent = bodyIndent(file, pkg, stmts);
  if (stmts.some(s => IMPORT_PAYANDA.test(s.text))) return null;
  const lastImport = [...stmts].reverse().find(s => IMPORT_ANY.test(s.text));
  if (lastImport) return afterStmt(file, lastImport.end, indent, line);
  if (stmts[0]) return edit(file.id, lineStartOf(file.content, stmts[0].start), indent + line + eolOf(file.content));
  return beforeClose(file, pkg, indent, line);
}

function applyEdits(content: string, edits: Edit[]): string {
  let out = content;
  for (const e of [...edits].sort((a, b) => b.at - a.at || b.seq - a.seq)) {
    out = out.slice(0, e.at) + e.text + out.slice(e.at + e.del);
  }
  return out;
}

// ── Plans ─────────────────────────────────────────────────────────────────────

export interface Plan {
  model: Model;
  edits: Edit[];
  /** What changed, one line per change, for the response. */
  summary: string[];
  /** File the response leads with (diagnostics). */
  primaryFileId: string;
  /** A part number Payanda reserved for this change. */
  partNumber?: string;
}

export type Discipline = 'mechanical' | 'electronic' | 'software' | 'none';
const DISCIPLINE_DEF: Record<Exclude<Discipline, 'none'>, string> = {
  mechanical: 'MekanikParca', electronic: 'ElektronikKart', software: 'YazilimBileseni',
};

function plainName(value: string, what: string): string {
  if (!PLAIN.test(value)) throw BadRequest(`${what} "${value}" must be a plain name (letters, digits, _; not starting with a digit)`);
  return value;
}

const itemMark = (pn: string) => `@PayandaItem { partNumber = "${pn}"; revision = "A"; lifecycle = LifecycleState::draft; }`;

async function reservePartNumber(userId: string, given: string | undefined, fieldName: string): Promise<{ pn: string; reserved: boolean }> {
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

const MULTIPLICITY = /^(?:\d+|\d+\s*\.\.\s*(?:\d+|\*)|\*)$/;

/** add_part: one part usage in a part def; optionally a new part def for its type. */
export async function planAddPart(projectId: string, userId: string, args: {
  parent: string; usage: string; multiplicity?: string | number; type?: string;
  newType?: { name: string; discipline?: Discipline; payandaItem?: boolean; partNumber?: string };
}): Promise<Plan> {
  if (!!args.type === !!args.newType) throw BadRequest('Give either type (an existing part def) or newType (a part def to create), not both');
  plainName(args.usage, 'usage');
  const mult = args.multiplicity === undefined ? '' : String(args.multiplicity).trim();
  if (mult && !MULTIPLICITY.test(mult)) throw BadRequest(`multiplicity "${mult}" must be a number or a range like 0..* or 1..4`);

  const model = await loadModel(projectId);
  const parent = oneDecl(model, args.parent, 'part', 'parent');
  const pfile = fileOf(model, parent);
  if (declares(model, parent, args.usage)) {
    throw BadRequest(`'${parent.name}' already has a feature named '${args.usage}'; choose another usage name`);
  }

  const edits: Edit[] = [];
  const summary: string[] = [];
  let typeRef: string;
  let partNumber: string | undefined;
  if (args.type) {
    const type = oneDecl(model, args.type, 'part', 'type', false);
    typeRef = refTo(model, type, pfile, parent.open! + 1);
  } else {
    const nt = args.newType!;
    plainName(nt.name, 'newType.name');
    const taken = allDecls(model).filter(d => d.name === nt.name);
    if (taken.length) {
      throw BadRequest(`"${nt.name}" is already defined (${taken.map(d => `${d.kind === 'package' ? 'package' : `${d.defKind} def`} `
        + `${qualified(model, d)}`).join(', ')}). To use an existing part def, pass it as type.`);
    }
    const discipline = nt.discipline && nt.discipline !== 'none' ? DISCIPLINE_DEF[nt.discipline] : null;
    const payandaItem = nt.payandaItem ?? true;
    if (!payandaItem && nt.partNumber !== undefined) throw BadRequest('newType.partNumber needs payandaItem: true');
    const indent = indentOf(pfile.content, parent.nameStart);
    const eol = eolOf(pfile.content);
    const header = `part def ${nt.name}${discipline ? ` :> ${discipline}` : ''}`;
    if (payandaItem || discipline) {
      const imp = ensurePayandaImport(model, pfile, parent.nameStart);
      if (imp) edits.push(imp);
    }
    // Number last: nothing is reserved for a change refused above.
    if (payandaItem) partNumber = (await reservePartNumber(userId, nt.partNumber, 'newType.partNumber')).pn;
    const text = payandaItem
      ? `${header} {${eol}${indent}${indentUnit(pfile.content)}${itemMark(partNumber!)}${eol}${indent}}`
      : `${header};`;
    edits.push(edit(pfile.id, lineEndOf(pfile.content, parent.close!), eol + eol + indent + text));
    typeRef = nt.name;
    summary.push(`Added part def ${nt.name}${discipline ? ` :> ${discipline}` : ''}${partNumber ? ` with @PayandaItem ${partNumber} (revision A, draft)` : ''} after ${parent.name}.`);
  }

  const line = `part ${args.usage}${mult ? `[${mult}]` : ''} : ${typeRef};`;
  edits.push(insertInBody(model, parent, line, s => PART_USAGE.test(s.text)));
  summary.unshift(`Added "${line}" to ${parent.name} (${pfile.name}).`);
  return { model, edits, summary, primaryFileId: pfile.id, partNumber };
}

/** move_part: moves a part usage (its whole statement) from one part def to another; the part keeps its number. */
export async function planMovePart(projectId: string, args: { from: string; usage: string; to: string }): Promise<Plan> {
  plainName(args.usage, 'usage');
  const model = await loadModel(projectId);
  const from = oneDecl(model, args.from, 'part', 'from');
  const to = oneDecl(model, args.to, 'part', 'to');
  if (from === to) throw BadRequest('from and to are the same part def');
  const ffile = fileOf(model, from);
  const tfile = fileOf(model, to);

  const usages = partUsages(model, from).filter(u => u.name === args.usage);
  if (usages.length !== 1) {
    const names = partUsages(model, from).map(u => u.name);
    throw BadRequest(usages.length === 0
      ? `'${from.name}' has no part usage '${args.usage}'. Its part usages: ${names.join(', ') || 'none'}.`
      : `'${from.name}' has ${usages.length} part usages named '${args.usage}'; use apply_edit.`);
  }
  const u = usages[0];
  if (to.fileId === from.fileId && to.open! > u.start && to.close! < u.end) throw BadRequest(`'${to.name}' is inside the usage being moved`);
  if (declares(model, to, args.usage)) throw BadRequest(`'${to.name}' already has a feature named '${args.usage}'`);

  // References to the usage elsewhere in the old parent would break.
  const refRe = new RegExp(String.raw`(?<![\w.'])${args.usage}\b`);
  const refs = bodyOf(model, from).filter(s => s.start !== u.start && refRe.test(s.text));
  if (refs.length) {
    throw BadRequest(`These statements in '${from.name}' refer to '${args.usage}' and would break when it moves; nothing was changed. `
      + 'Move or rewrite them first (apply_edit), then move the part: '
      + refs.map(s => `"${s.text.replace(/\s+/g, ' ').trim()}"`).join('; '));
  }

  // The type, written as seen from the new parent.
  let stmtText = ffile.content.slice(u.start, u.end);
  if (u.typeRaw && !u.typeRaw.includes('::')) {
    const types = typeDecls(model, from, u);
    // In the same namespace the type is written as it was (a short or imported name stays).
    const samePlace = tfile.id === ffile.id
      && chainAt(tfile, to.nameStart).map(x => x.name).join() === chainAt(ffile, from.nameStart).map(x => x.name).join();
    if (types.length === 1 && !samePlace) {
      const ref = refTo(model, types[0], tfile, to.open! + 1);
      if (ref !== u.typeRaw) {
        const m = PART_USAGE.exec(u.text)!;
        const at = m[0].length - u.typeRaw.length;
        stmtText = stmtText.slice(0, at) + ref + stmtText.slice(at + u.typeRaw.length);
      }
    }
  }
  const oldIndent = indentOf(ffile.content, u.start);
  const newIndent = bodyIndent(tfile, to);
  const eol = eolOf(tfile.content);
  stmtText = stmtText.split(/\r?\n/).map((l, i) => (i > 0 && l.startsWith(oldIndent) ? newIndent + l.slice(oldIndent.length) : l)).join(eol);

  const edits: Edit[] = [];
  const ls = lineStartOf(ffile.content, u.start);
  const le = lineEndOf(ffile.content, u.end);
  const alone = ffile.t.slice(ls, u.start).trim() === '' && ffile.t.slice(u.end, le).trim() === '';
  if (alone) {
    let next = le;
    if (ffile.content[next] === '\r') next++;
    if (ffile.content[next] === '\n') next++;
    edits.push(edit(ffile.id, ls, '', next - ls));
  } else {
    edits.push(edit(ffile.id, u.start, '', u.end - u.start));
  }
  edits.push(insertInBody(model, to, stmtText, s => PART_USAGE.test(s.text)));
  return {
    model, edits, primaryFileId: tfile.id,
    summary: [`Moved part usage '${args.usage}' from ${from.name} (${ffile.name}) to ${to.name} (${tfile.name}).`],
  };
}

const PERFORM = new RegExp(String.raw`^perform\s+action\s+(${NAME})\s*(?:\[[^\]\n]*\]\s*)?:\s*(${QNAME})`);
const ALLOCATE = /^allocate\s+([\s\S]+?)\s+to\s+([\s\S]+?)\s*;$/;

/** allocate_function: `perform action u : F;` (reused when present) and `allocate u to path;` in a part def. */
export async function planAllocateFunction(projectId: string, args: {
  context: string; function: string; to: string; usage?: string;
}): Promise<Plan | { already: string }> {
  const model = await loadModel(projectId);
  const ctx = oneDecl(model, args.context, 'part', 'context');
  const fn = oneDecl(model, args.function, 'action', 'function', false);
  const cfile = fileOf(model, ctx);

  // The target path: each segment a part usage of the previous one's type.
  const segs = args.to.split('.').map(s => s.trim());
  segs.forEach(s => plainName(s, 'to segment'));
  let current = ctx;
  for (let i = 0; i < segs.length; i++) {
    const usages = partUsages(model, current);
    const hit = usages.filter(u => u.name === segs[i]);
    if (hit.length !== 1) {
      throw BadRequest(`In '${segs.slice(0, i).join('.') || ctx.name}' (part def ${current.name}) there is no part usage '${segs[i]}'. `
        + `Its part usages: ${usages.map(u => u.name).join(', ') || 'none'}. Write the path from '${ctx.name}', e.g. controlUnit.electronics.mcu.`);
    }
    if (i === segs.length - 1) break;
    if (!hit[0].typeRaw) throw BadRequest(`Part usage '${segs.slice(0, i + 1).join('.')}' has no type, so the path cannot go through it`);
    const types = typeDecls(model, current, hit[0]).filter(d => d.open !== null);
    if (types.length !== 1) throw BadRequest(`Cannot follow '${segs.slice(0, i + 1).join('.')}': its type ${hit[0].typeRaw} is not one part def with a body in this project`);
    current = types[0];
  }
  const target = segs.join('.');

  const stmts = bodyOf(model, ctx);
  const performs = stmts.map(s => ({ s, m: PERFORM.exec(s.text) })).filter(x => x.m) as { s: Stmt; m: RegExpExecArray }[];
  let usage: string;
  const existing = args.usage
    ? performs.find(p => last(p.m[1]) === args.usage)
    : performs.find(p => last(p.m[2]) === fn.name);
  if (existing && last(existing.m[2]) !== fn.name) {
    throw BadRequest(`'${args.usage}' in '${ctx.name}' performs ${existing.m[2]}, not ${fn.name}; choose another usage name`);
  }
  if (existing) {
    usage = last(existing.m[1]);
  } else {
    usage = plainName(args.usage ?? fn.name.charAt(0).toLowerCase() + fn.name.slice(1), 'usage');
    if (declares(model, ctx, usage)) {
      throw BadRequest(`'${ctx.name}' already has a feature named '${usage}' that is not "perform action ${usage} : ${fn.name}". `
        + 'Pass another name as usage.');
    }
  }

  const norm = (s: string) => s.replace(/\s+/g, '');
  const allocs = stmts.map(s => ALLOCATE.exec(s.text.trim())).filter((m): m is RegExpExecArray => !!m);
  if (allocs.some(m => norm(m[1]) === usage && norm(m[2]) === norm(target))) {
    return { already: `'${usage}' is already allocated to ${target} in ${ctx.name}; nothing was changed.` };
  }

  const edits: Edit[] = [];
  const summary: string[] = [];
  const allocLine = `allocate ${usage} to ${target};`;
  if (!existing) {
    const performLine = `perform action ${usage} : ${refTo(model, fn, cfile, ctx.open! + 1)};`;
    summary.push(`Added "${performLine}" to ${ctx.name} (${cfile.name}).`);
    if (allocs.length) {
      edits.push(insertInBody(model, ctx, performLine, s => PERFORM.test(s.text), s => PART_USAGE.test(s.text)));
    } else {
      // No allocations yet: the allocate line goes right under the new perform line.
      const both = performLine + eolOf(cfile.content) + bodyIndent(cfile, ctx, stmts) + allocLine;
      edits.push(insertInBody(model, ctx, both, s => PERFORM.test(s.text), s => PART_USAGE.test(s.text)));
    }
  }
  if (existing || allocs.length) {
    edits.push(insertInBody(model, ctx, allocLine, s => ALLOCATE.test(s.text.trim())));
  }
  summary.push(`Added "${allocLine}" to ${ctx.name} (${cfile.name}).`);
  return { model, edits, summary, primaryFileId: cfile.id };
}

/** mark_payanda_item: adds @PayandaItem (number from Payanda) and optionally the discipline to a part def. */
export async function planMarkPayandaItem(projectId: string, userId: string, args: {
  partDef: string; discipline?: Discipline; partNumber?: string;
}): Promise<Plan> {
  const model = await loadModel(projectId);
  const d = oneDecl(model, args.partDef, 'part', 'partDef', false);
  const file = fileOf(model, d);
  const c = file.content;
  const eol = eolOf(c);
  if (d.open !== null && bodyOf(model, d).some(s => /^@\s*(?:PayandaCore\s*::\s*)?PayandaItem\b/.test(s.text))) {
    throw BadRequest(`'${d.name}' is already a Payanda part (@PayandaItem); its number, revision and lifecycle stay as they are`);
  }

  const edits: Edit[] = [];
  const summary: string[] = [];
  const header = file.t.slice(d.nameEnd, d.headerEnd);
  const discipline = args.discipline && args.discipline !== 'none' ? DISCIPLINE_DEF[args.discipline] : null;
  if (discipline) {
    const reached = reachedDisciplines(model, d);
    const other = [...reached].filter(x => x !== discipline);
    if (other.length) throw BadRequest(`'${d.name}' already specializes ${other.join(', ')}; a part has one discipline`);
    if (!reached.has(discipline)) {
      const list = new RegExp(String.raw`(?::>|\bspecializes\b)\s*${QNAME}(?:\s*,\s*${QNAME})*`).exec(header);
      if (list) {
        edits.push(edit(file.id, d.nameEnd + list.index + list[0].length, `, ${discipline}`));
      } else {
        let at = d.headerEnd;
        while (at > d.nameEnd && /\s/.test(c[at - 1])) at--;
        edits.push(edit(file.id, at, ` :> ${discipline}`));
      }
      summary.push(`${d.name} now specializes ${discipline}.`);
    }
  }
  const imp = ensurePayandaImport(model, file, d.nameStart);
  if (imp) edits.push(imp);

  const { pn } = await reservePartNumber(userId, args.partNumber, 'partNumber');
  const mark = itemMark(pn);
  const headerIndent = indentOf(c, d.nameStart);
  if (d.open === null) {
    edits.push(edit(file.id, d.headerEnd, ` {${eol}${headerIndent}${indentUnit(c)}${mark}${eol}${headerIndent}}`, 1));
  } else {
    const indent = bodyIndent(file, d);
    const restOfLine = file.t.slice(d.open + 1, lineEndOf(c, d.open + 1));
    if (file.t.slice(d.open + 1, d.close!).trim() === '') {
      edits.push(edit(file.id, d.open + 1, eol + indent + mark + eol + headerIndent, d.close! - d.open - 1));
    } else if (restOfLine.trim() === '') {
      edits.push(edit(file.id, lineEndOf(c, d.open + 1), eol + indent + mark));
    } else {
      edits.push(edit(file.id, d.open + 1, eol + indent + mark + eol + indent));
    }
  }
  summary.unshift(`Marked ${d.name} (${file.name}) with @PayandaItem ${pn} (revision A, draft).`);
  return { model, edits, summary, primaryFileId: file.id, partNumber: pn };
}

/** Discipline part defs that `d` reaches through specialization (names in the project, by last segment). */
function reachedDisciplines(model: Model, d: Decl): Set<string> {
  const byName = new Map<string, Decl[]>();
  for (const x of allDecls(model)) if (x.defKind === 'part') byName.set(x.name, [...(byName.get(x.name) ?? []), x]);
  const out = new Set<string>();
  const seen = new Set<Decl>();
  const walk = (x: Decl) => {
    if (seen.has(x)) return;
    seen.add(x);
    const header = fileOf(model, x).t.slice(x.nameEnd, x.headerEnd);
    for (const m of header.matchAll(new RegExp(String.raw`(?::>|\bspecializes\b)\s*(${QNAME}(?:\s*,\s*${QNAME})*)`, 'g'))) {
      for (const s of m[1].split(',').map(last)) {
        if (DISCIPLINES.includes(s)) out.add(s);
        for (const y of byName.get(s) ?? []) walk(y);
      }
    }
  };
  walk(d);
  return out;
}

// ── Check and save ────────────────────────────────────────────────────────────

export type StructuralOutcome =
  | { saved: false; gate: GateResult; plan: Plan }
  | { saved: true; gate: GateResult; plan: Plan; commitId: string | null; files: { id: string; name: string }[] };

/** Applies a plan's edits in memory, checks them with the write gate and saves them as one commit. */
export async function runPlan(projectId: string, userId: string, plan: Plan, note: string): Promise<StructuralOutcome> {
  const byFile = new Map<string, Edit[]>();
  for (const e of plan.edits) byFile.set(e.fileId, [...(byFile.get(e.fileId) ?? []), e]);
  const changes = [...byFile].map(([fileId, edits]) => {
    const f = plan.model.files.find(x => x.id === fileId)!;
    const content = applyEdits(f.content, edits);
    assertContentSize(content);
    return { fileId, fileName: f.name, content, expected: f.content };
  });
  changes.sort((a, b) => (a.fileId === plan.primaryFileId ? -1 : b.fileId === plan.primaryFileId ? 1 : 0));
  const gate = await checkWrites(projectId, changes);
  if (!gate.ok) return { saved: false, gate, plan };
  const commitId = await updateFilesContent(projectId, changes, userId, 'mcp', note);
  return { saved: true, gate, plan, commitId, files: changes.map(c => ({ id: c.fileId, name: c.fileName })) };
}

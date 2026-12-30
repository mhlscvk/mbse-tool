/**
 * Structural MCP tools that change or remove what is already in a model (decision 2026-12-30):
 * remove_part, rename_element, set_level and add_verification_case. Same rules as
 * services/structural-ops.ts: elements by name, nothing guessed, only the lines needed, and the
 * write gate (runPlan) before anything is saved.
 *
 * remove_part and rename_element must see every reference, so they take them from the SysML Pilot
 * (services/pilot-references.ts) and are refused without it or while the model has errors.
 */
import {
  DISCIPLINES, LEVELS, LEVEL_MARK, LEVEL_VALUE, ITEM_MARK, levelMark, removalState, recordsIn, STATE_SOURCE_NOTE, renameNote,
  checkVerification, renderVerificationDef, type Level,
} from '../extensions/index.js';
import { AppError, BadRequest } from '../lib/errors.js';
import { last } from '../lib/sysml-text.js';
import { loadProjectFiles } from './diagnostics-ops.js';
import { similarNames } from './diagnostic-hints.js';
import { nameIndex, type NamedElement, type NameIndex } from './pilot-references.js';
import {
  afterStmt, applyEdits, bodyIndent, bodyOf, buildModel, chainAt, edit, ensureLibraryImport, eolOf, fileOf, indentOf,
  insertMark, lineEndAfter, loadModel, oneDecl, partUsages, plainName, removeStmt, statements, viewDef,
  type Decl, type Edit, type Model, type Plan, type SFile, type Stmt,
} from './structural-ops.js';

/** How many places a refusal lists. */
const PLACES_SHOWN = 12;

const unquoted = (s: string) => (s.length > 1 && s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1) : s);
const lineOf = (content: string, at: number) => content.slice(0, at).split('\n').length;
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

function indexOf(files: readonly { id: string; name: string; content: string }[]): Promise<NameIndex> {
  return nameIndex(files.map(f => ({ name: f.id, content: f.content })), new Map(files.map(f => [f.id, f.name])));
}

/** Names from the root to the element; null when an owner has no name. */
function pathOf(index: Map<number, NamedElement>, e: NamedElement): string[] | null {
  const out: string[] = [];
  for (let x: NamedElement | undefined = e; x; x = index.get(x.owner!)) {
    if (x.name === null) return null;
    out.unshift(x.name);
    if (x.owner === null) break;
  }
  return out;
}

/** Exactly one named element of the project's own files, or a refusal with the candidates. */
function oneElement(model: Model, idx: NameIndex, name: string, role: string, kind?: string): NamedElement {
  const byN = new Map(idx.elements.map(e => [e.n, e]));
  const segs = name.split('::').map(s => unquoted(s.trim()));
  const want = segs[segs.length - 1];
  const own = idx.elements.filter(e => e.name !== null && e.nameStart !== undefined && model.files.some(f => f.id === e.file) && (!kind || e.kind === kind));
  const found = own.filter(e => {
    if (e.name !== want && e.shortName !== want) return false;
    let x: NamedElement | undefined = e;
    for (let i = segs.length - 2; i >= 0; i--) {
      x = x.owner === null ? undefined : byN.get(x.owner);
      if (!x || (x.name !== segs[i] && x.shortName !== segs[i])) return false;
    }
    return true;
  });
  const what = kind === 'RequirementUsage' ? 'requirement' : 'element';
  if (!found.length) {
    const similar = similarNames(want, [...new Set(own.map(e => e.name!))]);
    throw BadRequest(`No ${what} named "${name}" (${role}) in this project.${similar.length ? ` Similar names: ${similar.join(', ')}.` : ''}`);
  }
  if (found.length > 1) {
    throw BadRequest(`"${name}" (${role}) names ${found.length} ${what}s: ${found.map(e => {
      const f = model.files.find(x => x.id === e.file)!;
      return `${pathOf(byN, e)?.join('::') ?? e.name} (${e.kind}) in ${f.name}, line ${lineOf(f.content, e.nameStart!)}`;
    }).join('; ')}. Give the qualified name of the one you mean; nothing was changed.`);
  }
  return found[0];
}

/** The statement written around `at` (from the `;`, `{` or `}` before it), on one line. */
function statementAt(file: SFile, at: number): string {
  let start = at;
  while (start > 0 && !';{}'.includes(file.t[start - 1])) start--;
  let end = at;
  while (end < file.t.length && !';{}'.includes(file.t[end])) end++;
  return file.t.slice(start, end).replace(/\s+/g, ' ').trim();
}

// ── rename_element ───────────────────────────────────────────────────────────

/** rename_element: the declaration and every reference that leads to it, in all files. */
export async function planRenameElement(projectId: string, args: { element: string; newName: string }): Promise<Plan> {
  plainName(args.newName, 'newName');
  const files = await loadProjectFiles(projectId);
  const model = buildModel(projectId, files);
  const before = await indexOf(files);
  const e = oneElement(model, before, args.element, 'element');
  if (e.name === args.newName) throw BadRequest(`'${e.name}' already has that name; nothing was changed`);

  // A file's top level is one namespace with those of the other files.
  const listed = new Set(before.elements.map(x => x.n));
  const topLevel = (x: NamedElement) => x.owner !== null && !listed.has(x.owner) && !before.elements.some(y => y.file === x.file && y.n < x.owner!);
  const beside = (x: NamedElement) => x.owner === e.owner || (topLevel(x) && topLevel(e));
  const taken = before.elements.find(x => x !== e && beside(x) && (x.name === args.newName || x.shortName === args.newName));
  if (taken) {
    const f = files.find(x => x.id === taken.file);
    throw BadRequest(`The name "${args.newName}" is already used next to '${e.name}' (${taken.kind}${f ? `, ${f.name} line ${lineOf(f.content, taken.start)}` : ''}); `
      + 'nothing was changed. Choose another name.');
  }

  // References written with the name: to the element, or to one that takes its name from it (`:>> mass`).
  const same = new Set([e.n, ...before.elements.filter(x => x.namedBy === e.n).map(x => x.n)]);
  const contentOf = new Map(files.map(f => [f.id, f.content]));
  const edits: Edit[] = [edit(e.file, e.nameStart!, args.newName, e.nameEnd! - e.nameStart!)];
  const unknown: string[] = [];
  const touched = new Set([e.file]);
  let count = 0;
  for (const r of before.references) {
    const content = contentOf.get(r.file);
    if (content === undefined) continue;                      // the shared library refers to nothing here
    for (const n of r.names) {
      if (unquoted(content.slice(n.start, n.end)) !== e.name) continue; // written with a short name or an alias
      if (n.to === null && n.library === undefined) {
        unknown.push(`${files.find(f => f.id === r.file)!.name} line ${lineOf(content, n.start)}`);
      } else if (n.to !== null && same.has(n.to)) {
        edits.push(edit(r.file, n.start, args.newName, n.end - n.start));
        touched.add(r.file);
        count++;
      }
    }
  }
  if (unknown.length) {
    throw BadRequest(`It is not certain that "${e.name}" means this element in ${plural(unknown.length, 'place')} (${unknown.slice(0, PLACES_SHOWN).join('; ')}); `
      + 'nothing was changed. Write those names without the leading package that only imports it, then rename.');
  }
  const outside = [...touched].find(id => !model.files.some(f => f.id === id));
  if (outside) throw BadRequest(`"${e.name}" is referred to in ${files.find(f => f.id === outside)!.name}, a copy of a shared library this tool does not change; nothing was changed`);

  await assertSameMeaning(files, before, e, args.newName, edits);
  const owner = before.elements.find(x => x.n === e.owner);
  const def = [e, owner].find(x => x?.kind === 'PartDefinition' && x.nameStart !== undefined);
  const note = await renameNote(projectId, {
    kind: e.kind, shortName: e.shortName, ownerKind: owner?.kind ?? null,
    ...(def ? { partDef: { content: contentOf.get(def.file)!, nameStart: def.nameStart! } } : {}),
  });
  return {
    model, edits, primaryFileId: e.file, namesResolved: true,
    summary: [`Renamed ${e.kind} '${e.name}' to '${args.newName}' (${files.find(f => f.id === e.file)!.name}) and ${plural(count, 'reference')} to it`
      + ` in ${plural(touched.size, 'file')}. Comments and texts were not changed.${note}`],
  };
}

/** After the rename every reference must lead to the element it led to before: nothing hidden, nothing captured. */
async function assertSameMeaning(
  files: readonly { id: string; name: string; content: string }[], before: NameIndex, e: NamedElement, newName: string, edits: Edit[],
): Promise<void> {
  const next = files.map(f => ({ ...f, content: applyEdits(f.content, edits.filter(x => x.fileId === f.id)) }));
  const refuse = (why: string) => BadRequest(`Renaming '${e.name}' to '${newName}' would change what the model means: ${why}. Nothing was changed; choose another name.`);
  let after: NameIndex;
  try {
    after = await indexOf(next);
  } catch (err) {
    if (err instanceof AppError && err.status === 503) throw err; // no answer says nothing about the name
    throw refuse(err instanceof Error ? err.message : 'the model could not be read');
  }
  const nameOf = (f: string) => files.find(x => x.id === f)?.name ?? f;
  if (after.references.length !== before.references.length) throw refuse('the references are not the same');
  after.references.forEach((r, i) => {
    const old = before.references[i];
    const moved = r.names.length !== old.names.length || r.names.some((n, k) => n.to !== old.names[k].to || n.library !== old.names[k].library);
    if (moved) {
      const content = next.find(f => f.id === r.file)?.content ?? '';
      throw refuse(`${nameOf(r.file)} line ${lineOf(content, r.names[0]?.start ?? 0)} would refer to another element`);
    }
  });
  const duplicates = (x: NameIndex) => x.issues.filter(i => /^Duplicate of /.test(i.message));
  if (duplicates(after).length > duplicates(before).length) {
    const known = new Set(duplicates(before).map(i => `${i.file}|${i.line}`));
    const first = duplicates(after).find(i => !known.has(`${i.file}|${i.line}`)) ?? duplicates(after)[0];
    throw refuse(`the name is already used there (${nameOf(first.file)} line ${first.line}: ${first.message})`);
  }
}

// ── remove_part ──────────────────────────────────────────────────────────────

/** What a reference is, by the statement it stands in. */
const BOUND: [RegExp, string][] = [
  [/\ballocat(?:e|ion)\b/, 'allocation'],
  [/\bsatisfy\b/, 'satisfy link'],
  [/\b(?:verify|verification|subject|objective|require|assert)\b/, 'verification link'],
  [/\b(?:connect|connection|interface|bind|flow)\b/, 'connection'],
  [/\bimport\b/, 'import'],
  [/\bpart\s+(?!def\b)/, 'part usage'],
];
/** Statements inside the removed text that tie it to requirements, functions or tests. */
const TRACE = /^(?:(?:private|public|protected|assert|not|ref)\s+)*(satisfy|allocate|allocation|verify|verification|requirement|perform|@\s*\w+)/;
const TRACE_INSIDE = /[;{}]\s*((?:(?:private|public|protected|assert|not|ref)\s+)*(?:satisfy|allocate|allocation|verify|verification|requirement|perform)\b[^;{}]*)/g;

/** remove_part: a part usage (parent + usage) or a part def; refused while anything is bound to it. */
export async function planRemovePart(projectId: string, args: { partDef?: string; parent?: string; usage?: string }): Promise<Plan> {
  const wantsUsage = args.parent !== undefined || args.usage !== undefined;
  if (wantsUsage === (args.partDef !== undefined) || (wantsUsage && (!args.parent || !args.usage))) {
    throw BadRequest('Give either partDef (remove a part definition) or parent and usage (take a part out of its parent)');
  }
  const model = await loadModel(projectId);
  let holder: Decl | null = null;
  let d: Decl;
  let stmt: Stmt;
  let label: string;
  if (wantsUsage) {
    d = holder = oneDecl(model, args.parent!, 'part', 'parent');
    const name = unquoted(args.usage!);
    const usages = partUsages(model, holder);
    const hit = usages.filter(u => u.name === name);
    if (hit.length !== 1) {
      throw BadRequest(hit.length ? `'${holder.name}' has ${hit.length} part usages named '${name}'; use apply_edit.`
        : `'${holder.name}' has no part usage '${name}'. Its part usages: ${usages.map(u => u.name).join(', ') || 'none'}.`);
    }
    stmt = hit[0];
    label = `part usage '${name}' of '${holder.name}'`;
  } else {
    d = oneDecl(model, args.partDef!, 'part', 'partDef', false);
    const owner = chainAt(fileOf(model, d), d.nameStart).at(-1);
    const f = fileOf(model, d);
    const around = owner ? bodyOf(model, owner) : statements(f.t, -1, f.t.length);
    stmt = around.find(s => s.start <= d.nameStart && d.nameStart < s.end)!;
    label = `part def '${d.name}'`;
  }
  const file = fileOf(model, d);
  const idx = await indexOf(await sameFiles(projectId, model));
  const inside = (f: string, at: number) => f === file.id && at >= stmt.start && at < stmt.end;
  const gone = idx.elements.filter(e => e.file === file.id && (e.nameStart === undefined ? inside(e.file, e.start) && e.end <= stmt.end : inside(e.file, e.nameStart)));
  if (!gone.some(e => (holder ? e.kind === 'PartUsage' : e.kind === 'PartDefinition' && e.nameStart === d.nameStart))) {
    throw BadRequest(`The SysML Pilot does not see ${label} as a part; nothing was changed. Use apply_edit.`);
  }

  // Released parts: the part itself and every part def written inside it; for a usage also its parent and its type.
  const defs = new Set(model.files.flatMap(f => f.decls).filter(x => x.defKind === 'part' && inside(x.fileId, x.nameStart)));
  if (holder) {
    defs.add(holder);
    const byN = new Map(idx.elements.map(e => [e.n, e]));
    for (const r of idx.references) {
      const n = r.names[r.names.length - 1];
      const to = n && n.to !== null ? byN.get(n.to) : undefined;
      if (!n || !inside(r.file, n.start) || to?.kind !== 'PartDefinition') continue;
      const type = model.files.find(f => f.id === to.file)?.decls.find(x => x.nameStart === to.nameStart);
      if (type) defs.add(type);
    }
  }
  const parts: string[] = [];
  const locked: string[] = [];
  for (const x of defs) {
    const xf = fileOf(model, x);
    const state = removalState({ name: x.name, content: xf.content, nameStart: x.nameStart, end: x.close ?? x.headerEnd }, viewDef(model, x));
    if (state && 'refuse' in state) locked.push(state.refuse);
    else if (state && (!holder || x !== holder)) parts.push(`${x.name}: ${state.part}`);
  }
  if (locked.length) throw BadRequest(`Cannot remove ${label}; nothing was changed: ${locked.join('; ')}.`);

  // What is bound to it from outside, and what it holds that ties it to requirements, functions or tests.
  const ids = new Set(gone.map(e => e.n));
  const goneNames = new Set(gone.map(e => e.name));
  const bound: { kind: string; place: string }[] = [];
  const seen = new Set<string>();
  const put = (kind: string, f: SFile, at: number, text: string) => {
    const place = `${f.name} line ${lineOf(f.content, at)}: "${text}"`;
    if (!seen.has(place)) { seen.add(place); bound.push({ kind, place }); }
  };
  for (const r of idx.references) {
    const f = model.files.find(x => x.id === r.file);
    if (!f) continue;
    const n = r.names.find(x => (x.to !== null ? ids.has(x.to) : x.library === undefined && goneNames.has(unquoted(f.content.slice(x.start, x.end)))));
    if (!n || inside(r.file, n.start)) continue;
    const text = statementAt(f, n.start);
    put(BOUND.find(([re]) => re.test(text))?.[1] ?? 'other reference', f, n.start, text);
  }
  const text = file.t.slice(stmt.start, stmt.end);
  for (const m of text.matchAll(TRACE_INSIDE)) {
    const at = stmt.start + m.index! + m[0].length - m[1].length;
    const s = m[1].replace(/\s+/g, ' ').trim();
    const word = TRACE.exec(s)?.[1] ?? '';
    put(word.startsWith('alloc') ? 'allocation' : word === 'satisfy' ? 'satisfy link' : word === 'perform' ? 'performed function'
      : word === 'requirement' ? 'requirement written inside it' : 'verification link', file, at, s);
  }
  for (const r of recordsIn(text)) put('record of another application', file, stmt.start, `@${r}`);
  if (bound.length) {
    const counts = new Map<string, number>();
    for (const b of bound) counts.set(b.kind, (counts.get(b.kind) ?? 0) + 1);
    throw BadRequest(`Cannot remove ${label}; nothing was changed. ${plural(bound.length, 'place')} in the model would lose it `
      + `(${[...counts].map(([k, n]) => `${n} × ${k}`).join(', ')}):\n${bound.slice(0, PLACES_SHOWN).map(b => `- ${b.kind}: ${b.place}`).join('\n')}`
      + `${bound.length > PLACES_SHOWN ? `\n- and ${bound.length - PLACES_SHOWN} more` : ''}\n`
      + 'Ask the user what should become of these, change them first (remove_part with parent and usage for a part usage, apply_edit for the others), then remove it.');
  }
  return {
    model, edits: [removeStmt(file, stmt)], primaryFileId: file.id, namesResolved: true,
    summary: [`Removed ${label} (${file.name}); nothing else in the model referred to it.`
      + (parts.length ? ` Payanda parts: ${parts.join('; ')}. ${STATE_SOURCE_NOTE}` : '')],
  };
}

/** The project's files again, refused when one changed since the model was read. */
async function sameFiles(projectId: string, model: Model) {
  const files = await loadProjectFiles(projectId);
  if (model.files.some(f => files.find(x => x.id === f.id)?.content !== f.content)) {
    throw BadRequest('The project changed while it was being read; nothing was changed. Try again.');
  }
  return files;
}

// ── set_level ────────────────────────────────────────────────────────────────

/** set_level: the decomposition level (@Kademe) of a part def, written or changed. */
export async function planSetLevel(projectId: string, args: { partDef: string; level: string }): Promise<Plan | { already: string }> {
  if (!LEVELS.includes(args.level as Level)) throw BadRequest(`level "${args.level}" is not one of ${LEVELS.join(', ')}`);
  const level = args.level as Level;
  const model = await loadModel(projectId);
  const d = oneDecl(model, args.partDef, 'part', 'partDef', false);
  const file = fileOf(model, d);
  const stmts = d.open === null ? [] : bodyOf(model, d);
  const marks = stmts.filter(s => LEVEL_MARK.test(s.text));
  if (marks.length > 1) throw BadRequest(`'${d.name}' has ${marks.length} @Kademe marks; leave one with apply_edit first`);
  const stage = viewDef(model, d)?.stage;
  if (!marks.length && stage) throw BadRequest(`The level of '${d.name}' (${stage}) is written outside its body; change it there with apply_edit`);

  const edits: Edit[] = [];
  if (marks.length) {
    const m = LEVEL_VALUE.exec(marks[0].text);
    if (!m) throw BadRequest(`The @Kademe mark of '${d.name}' has no level that can be read (tur = KademeTuru::…); fix it with apply_edit`);
    if (m[2] === level) return { already: `'${d.name}' already has the level ${level}; nothing was changed.` };
    edits.push(edit(file.id, marks[0].start + m.index + m[1].length, level, m[2].length));
    return { model, edits, primaryFileId: file.id, summary: [`Changed the level of ${d.name} (${file.name}) from ${m[2]} to ${level}.`] };
  }
  const imp = ensureLibraryImport(model, file, d.nameStart);
  if (imp) edits.push(imp);
  const item = stmts.find(s => ITEM_MARK.test(s.text));
  edits.push(item ? afterStmt(file, item.end, bodyIndent(file, d, stmts), levelMark(level)) : insertMark(file, d, levelMark(level)));
  return { model, edits, primaryFileId: file.id, summary: [`Set the level of ${d.name} (${file.name}) to ${level}.`] };
}

// ── add_verification_case ────────────────────────────────────────────────────

/** add_verification_case: a verification def (subject, verified requirements, criteria) and its usage; no result, no evidence. */
export async function planAddVerificationCase(projectId: string, args: {
  name: string; id: string; partDef: string; requirements: string[]; doc?: string;
  criteria?: { feature: string; op: string; value: string }[];
}): Promise<Plan> {
  const model = await loadModel(projectId);
  const d = oneDecl(model, args.partDef, 'part', 'partDef', false);
  if (DISCIPLINES.includes(d.name)) throw BadRequest(`'${d.name}' is a library definition, not a part of this project`);
  const file = fileOf(model, d);
  const chain = chainAt(file, d.nameStart);
  const idx = await indexOf(await sameFiles(projectId, model));
  const byN = new Map(idx.elements.map(e => [e.n, e]));

  const found = args.requirements.map(r => oneElement(model, idx, r, 'requirements', 'RequirementUsage'));
  const refs = found.map((e, i) => {
    const r = args.requirements[i];
    const path: string[] = [];
    const owners: NamedElement[] = [];
    for (let x: NamedElement | undefined = e; x; x = x.owner === null ? undefined : byN.get(x.owner)) {
      if (x.nameStart === undefined) {
        if (x.owner === null) break;
        throw BadRequest(`Requirement "${r}" is inside an element without a name, so it cannot be referred to`);
      }
      path.unshift(model.files.find(f => f.id === x!.file)!.content.slice(x.nameStart, x.nameEnd));
      if (x !== e) owners.unshift(x);
    }
    const near = owners.every((o, i) => o.file === file.id && chain[i]?.nameStart === o.nameStart);
    return near ? path[path.length - 1] : path.join('::');
  });
  // The shared shape rules know plain names only: the requirements are checked by element, then written as found.
  const checked = checkVerification(
    { shortName: args.id, name: args.name, doc: args.doc, verifies: found.map(e => `r${e.n}`), criteria: args.criteria }, args.name,
    (message) => { throw BadRequest(`${message}; nothing was changed`); });
  const v = { ...checked, verifies: refs };

  const names = new Set(idx.elements.flatMap(e => [e.name, e.shortName]));
  const taken = idx.elements.find(e => [v.shortName, v.name].some(n => e.shortName === n || e.name === n));
  if (taken) {
    const f = model.files.find(x => x.id === taken.file);
    throw BadRequest(`"${[v.shortName, v.name].find(n => taken.shortName === n || taken.name === n)}" is already used in this project (${taken.kind} `
      + `'${taken.name ?? taken.shortName}'${f ? ` in ${f.name}, line ${lineOf(f.content, taken.start)}` : ''}); choose another name or id`);
  }
  const base = v.name[0].toLowerCase() + v.name.slice(1);
  let usage = base;
  for (let n = 2; names.has(usage); n++) usage = `${base}${n}`;

  // After the last verification next to the subject, else after the subject.
  const around = chain.length ? bodyOf(model, chain[chain.length - 1]) : statements(file.t, -1, file.t.length);
  const lastCase = [...around].reverse().find(s => /^verification\b/.test(s.text));
  const own = around.find(s => s.start <= d.nameStart && d.nameStart < s.end)!;
  const c = file.content;
  const eol = eolOf(c);
  const ind = indentOf(c, d.nameStart);
  const text = renderVerificationDef(v, 'target', d.raw, ind, eol);
  const after = (lastCase ?? own).end;
  const lineEnd = lineEndAfter(c, after);
  const at = file.t.slice(after, lineEnd).trim() === '' ? lineEnd : after;
  return {
    model, primaryFileId: file.id, namesResolved: true,
    edits: [edit(file.id, at, `${eol}${eol}${ind}${text}${eol}${ind}verification ${usage} : ${v.name};`)],
    summary: [`Added verification case ${v.shortName} '${v.name}' for ${d.name}, verifying ${refs.map(last).join(', ')} (${file.name}). `
      + 'It has no result yet: evidence comes from the test.'],
  };
}

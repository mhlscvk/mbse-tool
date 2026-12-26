/**
 * Payanda write-back, kind `verification`: test cases from system2product's Koştur page (decision 2026-12-16).
 *
 * A test case is a `verification def <'SHORT'> Name` in the shape Payanda reads and writes:
 *
 *     verification def <'PAN-VC-011'> HizliDonusDogrulama {
 *         doc /* scenario *\/
 *         subject target : PanUnit;
 *         objective {
 *             verify slewTime;
 *             require constraint { target.slewTime90 <= 0.9 [s] }
 *         }
 *     }
 *
 * - Update (the edit's element is the verification def): the def is rewritten in this shape. Its short name
 *   and subject stay; a def with anything else in its body (actions, other members, comments, a constraint that
 *   is not one simple criterion) is refused, so nothing Payanda cannot read back is ever dropped. A new name
 *   also renames the def's usages (`verification x : Old;`).
 * - Create (the edit's element is the subject, a `@PayandaItem` part def): a new def and its usage are written
 *   after the file's last verification usage, else after the subject part def. Retrying a create that already
 *   happened adds nothing.
 * - Whether the names resolve (verified requirements, criteria attributes) is left to the validation that
 *   refuses any new error; the shape and the characters are checked here.
 */
import { PAYANDA_ATTRIBUTE_ALLOWLIST, PAYANDA_VERIFICATION } from '../../config/constants.js';

export interface Criterion { feature: string; op: string; value: string }
export interface VerificationEdit {
  shortName: string; name: string; doc: string | null; verifies: string[]; criteria: Criterion[];
}

type Fail = (msg: string, element?: string) => never;

/** Shape checks of `verification` in a request edit; nothing is read yet. */
export function checkVerification(raw: unknown, element: string, fail: Fail): VerificationEdit {
  const r = PAYANDA_VERIFICATION;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) fail('verification must be an object', element);
  const v = raw as Record<string, unknown>;
  if (typeof v.shortName !== 'string' || !r.shortName.test(v.shortName)) fail('invalid verification.shortName', element);
  if (typeof v.name !== 'string' || !r.name.test(v.name)) fail('verification.name must be a SysML name starting with a capital letter', element);
  let doc: string | null = null;
  if (v.doc !== undefined && v.doc !== null) {
    if (typeof v.doc !== 'string') fail('verification.doc must be a string', element);
    const d = (v.doc as string).replace(/\r\n?/g, '\n').trim();
    if (d.length > r.maxDoc) fail(`verification.doc is longer than ${r.maxDoc} characters`, element);
    if (d.includes('*/')) fail('verification.doc may not contain */', element);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(d)) fail('verification.doc has control characters', element);
    doc = d || null;
  }
  const verifies = v.verifies;
  if (!Array.isArray(verifies) || verifies.length === 0 || verifies.length > r.maxVerifies) {
    fail(`verification.verifies must name 1-${r.maxVerifies} requirements`, element);
  }
  for (const x of verifies as unknown[]) {
    if (typeof x !== 'string' || !r.reference.test(x)) fail('verification.verifies holds requirement usage names', element);
  }
  if (new Set(verifies as string[]).size !== (verifies as string[]).length) fail('a requirement is verified twice', element);
  const criteria = v.criteria ?? [];
  if (!Array.isArray(criteria) || criteria.length > r.maxCriteria) fail(`verification.criteria holds at most ${r.maxCriteria} criteria`, element);
  const out: Criterion[] = (criteria as unknown[]).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    if (typeof o.feature !== 'string' || !r.reference.test(o.feature)) fail('criterion feature must be an attribute name', element);
    if (typeof o.op !== 'string' || !r.operators.includes(o.op)) fail(`criterion op must be one of ${r.operators.join(' ')}`, element);
    if (typeof o.value !== 'string' || !r.criterionValue.test(o.value)) fail(`invalid criterion value '${String(o.value)}': expected e.g. "0.9 [s]" or "0.45"`, element);
    return { feature: o.feature as string, op: o.op as string, value: o.value as string };
  });
  return { shortName: v.shortName as string, name: v.name as string, doc, verifies: [...(verifies as string[])], criteria: out };
}

// ── Reading a def in the managed shape ─────────────────────────────────────

export interface ManagedDef { shortName: string; name: string; subjectParam: string; subjectType: string }

const HEADER = /^verification\s+def\s+<'?([^'>]+)'?>\s*([A-Za-z_]\w*)\s*\{/;
const CRITERION = (subject: string) =>
  new RegExp(`^\\s*${subject}\\s*\\.\\s*[A-Za-z_]\\w*\\s*(?:<=|>=|==|<|>)\\s*-?\\d+(?:\\.\\d+)?(?:\\s*\\[\\s*[A-Za-z]+\\s*\\])?\\s*$`);

/** The def's short name, name and subject when its body is only doc / subject / objective; else the reason. */
export function readManagedDef(text: string): ManagedDef | string {
  const t = text.trim();
  const h = HEADER.exec(t);
  if (!h || !t.endsWith('}')) return 'not a verification def with a short name and a body';
  let body = t.slice(h[0].length, -1);
  let subject: [string, string] | null = null;
  let docSeen = false;
  let objectiveSeen = false;
  const constraints: string[] = [];
  const eat = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(body);
    if (m) body = body.slice(m[0].length);
    return m;
  };
  for (;;) {
    eat(/^\s+/);
    if (!body) break;
    if (!docSeen && eat(/^doc\s*\/\*[\s\S]*?\*\//)) { docSeen = true; continue; }
    const s: RegExpExecArray | null = subject ? null : eat(/^subject\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)\s*;/);
    if (s) { subject = [s[1], s[2]]; continue; }
    if (!objectiveSeen && eat(/^objective\s*\{/)) {
      objectiveSeen = true;
      for (;;) {
        eat(/^\s+/);
        if (eat(/^\}/)) break;
        if (eat(/^verify\s+[A-Za-z_][\w:]*\s*;/)) continue;
        const c = eat(/^require\s+constraint\s*\{([^{}]*)\}/);
        if (c) { constraints.push(c[1]); continue; }
        return 'its objective holds more than verify lines and simple criteria';
      }
      continue;
    }
    return 'its body holds more than doc, subject and objective';
  }
  if (!subject) return 'it has no subject';
  for (const c of constraints) {
    if (!CRITERION(subject[0]).test(c)) return `its criterion '${c.trim()}' is not one simple comparison`;
  }
  return { shortName: h[1], name: h[2], subjectParam: subject[0], subjectType: subject[1] };
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** The def's text (first line not indented; the caller places it). */
export function renderDef(v: VerificationEdit, subjectParam: string, subjectType: string, ind: string, eol: string): string {
  const i1 = `${ind}    `;
  const i2 = `${ind}        `;
  const lines = [`verification def <'${v.shortName}'> ${v.name} {`];
  if (v.doc) {
    const d = v.doc.split('\n').map((l, k) => (k === 0 ? l.trimEnd() : `${i1}   ${l.trim()}`));
    lines.push(`${i1}doc /* ${d.join(eol)} */`);
  }
  lines.push(`${i1}subject ${subjectParam} : ${subjectType};`, `${i1}objective {`);
  for (const r of v.verifies) lines.push(`${i2}verify ${r};`);
  for (const c of v.criteria) lines.push(`${i2}require constraint { ${subjectParam}.${c.feature} ${c.op} ${c.value} }`);
  lines.push(`${i1}}`, `${ind}}`);
  return lines.join(eol);
}

export interface VerificationLocation { file: string; type: string; start: number; end: number }
export interface VerificationReplacement { file: string; start: number; end: number; text: string }
export class VerificationRefused extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const word = (name: string) => new RegExp(`(?<![\\w'])${name}(?![\\w'])`);
const indentAt = (content: string, pos: number) => /^[ \t]*/.exec(content.slice(content.lastIndexOf('\n', pos - 1) + 1))![0];
const eolOf = (content: string) => (content.includes('\r\n') ? '\r\n' : '\n');
const DEF_NAME = /^\s*(?:(?:abstract|variation)\s+)?part\s+def\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/;
const USAGE_LINE = /^[ \t]*verification\s+(?!def\b)[A-Za-z_]\w*[^;\n{}]*;[ \t]*\r?$/gm;

/**
 * The replacements of one `verification` edit. `loc` is the edit's element: the verification def (update) or
 * the subject `@PayandaItem` part def (create). `files` are all files of the project, as they are now.
 */
export function verificationReplacements(
  v: VerificationEdit, loc: VerificationLocation, files: { name: string; content: string }[],
): VerificationReplacement[] {
  const file = files.find(f => f.name === loc.file);
  if (!file || !(loc.start >= 0 && loc.start < loc.end && loc.end <= file.content.length)) {
    throw new VerificationRefused(500, 'element location is outside its file');
  }
  const content = file.content;
  const text = content.slice(loc.start, loc.end);
  const eol = eolOf(content);
  const shortTag = new RegExp(`<'?${v.shortName.replace(/-/g, '\\-')}'?>`);

  if (loc.type === 'VerificationCaseDefinition') {
    const def = readManagedDef(text);
    if (typeof def === 'string') throw new VerificationRefused(422, `the test case cannot be edited from Payanda: ${def}`);
    if (def.shortName !== v.shortName) throw new VerificationRefused(422, `the element is test case ${def.shortName}, not ${v.shortName}`);
    const lead = /^\s*/.exec(text)![0].length;
    const ind = indentAt(content, loc.start + lead);
    const out: VerificationReplacement[] = [];
    const next = renderDef(v, def.subjectParam, def.subjectType, ind, eol);
    if (next !== text.slice(lead).trimEnd()) {
      out.push({ file: loc.file, start: loc.start + lead, end: loc.start + lead + text.slice(lead).trimEnd().length, text: next });
    }
    if (v.name !== def.name) {
      for (const f of files) {
        const scrub = f.name === loc.file ? f.content.slice(0, loc.start) + ' '.repeat(loc.end - loc.start) + f.content.slice(loc.end) : f.content;
        if (word(v.name).test(scrub)) throw new VerificationRefused(422, `the name ${v.name} is already used in the project`);
      }
      const usage = new RegExp(`(\\bverification\\s+(?:<[^>]*>\\s*)?[A-Za-z_]\\w*\\s*(?:\\[[^\\]]*\\])?\\s*:\\s*)${def.name}(?![\\w'])`, 'g');
      for (const f of files) {
        for (const m of f.content.matchAll(usage)) {
          const at = m.index! + m[1].length;
          if (f.name === loc.file && at >= loc.start && at < loc.end) continue;
          out.push({ file: f.name, start: at, end: at + def.name.length, text: v.name });
        }
      }
    }
    return out;
  }

  if (loc.type !== 'PartDefinition' || !PAYANDA_ATTRIBUTE_ALLOWLIST.owner.test(text)) {
    throw new VerificationRefused(422, 'element is neither a verification def nor a part def with @PayandaItem');
  }
  const subjectType = DEF_NAME.exec(text)?.[1];
  if (!subjectType) throw new VerificationRefused(422, 'subject part def has no plain name');
  const taken = files.find(f => shortTag.test(f.content));
  if (taken) {
    // A retried create: the def is already there with this name.
    const same = new RegExp(`\\bverification\\s+def\\s+<'?${v.shortName.replace(/-/g, '\\-')}'?>\\s*${v.name}\\b`);
    if (same.test(taken.content)) return [];
    throw new VerificationRefused(422, `the short name ${v.shortName} is already used in the project`);
  }
  if (files.some(f => word(v.name).test(f.content))) throw new VerificationRefused(422, `the name ${v.name} is already used in the project`);
  let usageName = v.name[0].toLowerCase() + v.name.slice(1);
  for (let n = 2; files.some(f => word(usageName).test(f.content)); n++) usageName = `${v.name[0].toLowerCase()}${v.name.slice(1)}${n}`;

  const usages = [...content.matchAll(USAGE_LINE)];
  const last = usages[usages.length - 1];
  const at = last ? last.index! + last[0].replace(/\r$/, '').length : loc.end;
  const ind = last ? /^[ \t]*/.exec(last[0])![0] : indentAt(content, loc.start);
  const def = renderDef(v, 'target', subjectType, ind, eol);
  return [{ file: loc.file, start: at, end: at, text: `${eol}${eol}${ind}${def}${eol}${ind}verification ${usageName} : ${v.name};` }];
}

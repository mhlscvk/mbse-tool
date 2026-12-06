/**
 * Warns when `satisfy R by X` names, as X, the requirement's own subject.
 *
 * The satisfy usage inherits R's members, its subject included, and KerML
 * resolves a name in a namespace's own and inherited members before the
 * enclosing package. So with `subject pod` in R, `satisfy R by pod` resolves
 * `pod` to that inherited subject, not to a package-level `part pod`: the
 * satisfy binds the subject to itself and says nothing. The OMG pilot accepts
 * this silently (claude_md_files/systemodel-acik-isler-teslim-raporu.md §5).
 *
 * Text-based, like the rest of the parser. Input is the parser's `clean` text
 * (comments and short names blanked, quoted names replaced by length-preserving
 * placeholders), so offsets map back to the source unchanged.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';

interface RequirementDecl { subject?: string; supers: string[] }

const REQUIREMENT_DECL = /\brequirement\s+(def\s+)?(\w+)([^;{}]*)([;{])/g;
const SUPER_TYPE = /(?::>>|:>|:|\bspecializes\b|\bsubsets\b|\bredefines\b)\s*([\w:]+)/g;
const SUBJECT_DECL = /\bsubject\s+(\w+)/g;
const SATISFY = /\bsatisfy\s+(?:requirement\s+)?([\w:]+)\s+by\s+([\w:.]+)/g;
const NOT_A_NAME = new Set(['redefines', 'subsets', 'references', 'ref', 'in', 'out', 'inout']);

const lastSegment = (name: string) => name.split('::').pop() ?? name;

function blockEnd(text: string, open: number): number {
  let depth = 1;
  let i = open + 1;
  while (i < text.length && depth > 0) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') depth--;
    i++;
  }
  return i;
}

/** The first `subject <name>` directly in the body (not in a nested block). */
function ownSubject(body: string): string | undefined {
  SUBJECT_DECL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SUBJECT_DECL.exec(body)) !== null) {
    let depth = 0;
    for (let i = 0; i < m.index; i++) {
      if (body[i] === '{') depth++;
      else if (body[i] === '}') depth--;
    }
    if (depth === 0 && !NOT_A_NAME.has(m[1])) return m[1];
  }
  return undefined;
}

/** Requirement declarations by real (unquoted) name; subjects and supers are real names too. */
function collectRequirements(text: string, show: (n: string) => string): Map<string, RequirementDecl[]> {
  const decls = new Map<string, RequirementDecl[]>();
  REQUIREMENT_DECL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REQUIREMENT_DECL.exec(text)) !== null) {
    // `satisfy requirement R by X` is a reference, not a declaration.
    if (/\bsatisfy\s+$/.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
    const header = m[3];
    if (/\bby\b/.test(header)) continue;
    const supers: string[] = [];
    SUPER_TYPE.lastIndex = 0;
    let s: RegExpExecArray | null;
    while ((s = SUPER_TYPE.exec(header)) !== null) supers.push(show(lastSegment(s[1])));
    let subject: string | undefined;
    if (m[4] === '{') {
      const open = m.index + m[0].length - 1;
      const own = ownSubject(text.slice(open + 1, blockEnd(text, open) - 1));
      subject = own === undefined ? undefined : show(own);
    }
    const key = show(m[2]);
    const list = decls.get(key) ?? [];
    list.push({ subject, supers });
    decls.set(key, list);
  }
  return decls;
}

/** Subject names R can have: its own, else inherited from its types (cycle-safe). */
function subjectsOf(name: string, decls: Map<string, RequirementDecl[]>, seen = new Set<string>()): (string | undefined)[] {
  const list = decls.get(name);
  if (!list || seen.has(name)) return [undefined];
  seen.add(name);
  return list.flatMap(d => {
    if (d.subject) return [d.subject];
    if (d.supers.length === 0) return [undefined];
    return d.supers.flatMap(sup => subjectsOf(sup, decls, new Set(seen)));
  });
}

export function checkSatisfySubjectShadowing(
  text: string,
  nameMap: Map<string, string>,
  lineCol: (index: number) => { line: number; column: number },
): DiagramDiagnostic[] {
  if (!/\bsatisfy\b/.test(text)) return [];
  const show = (n: string) => nameMap.get(n) ?? n;
  const decls = collectRequirements(text, show);
  const out: DiagramDiagnostic[] = [];
  SATISFY.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SATISFY.exec(text)) !== null) {
    const target = m[2].replace(/\.+$/, '');
    const first = target.split('.')[0];
    if (first.includes('::')) continue; // qualified: resolved from the package, not the satisfy usage
    const req = lastSegment(m[1]);
    const subjects = subjectsOf(show(req), decls);
    // Only when every declaration named R has this subject: no warning on an ambiguous name.
    // Quoted names get a placeholder per occurrence: compare the real names.
    if (subjects.length === 0 || !subjects.every(s => s !== undefined && s === show(first))) continue;
    const offset = m.index + m[0].length - m[2].length;
    const { line, column } = lineCol(offset);
    const name = show(first);
    out.push({
      severity: 'warning',
      message: `'${name}' in 'satisfy ${show(req)} by ${target.split('.').map(show).join('.')}' resolves to the requirement's own subject '${name}', `
        + `not to an element of the enclosing package: the satisfy binds the subject to itself. `
        + `Rename the subject, or use a qualified name such as 'Package::${name}'.`,
      line, column, endLine: line, endColumn: column + first.length,
    });
  }
  return out;
}

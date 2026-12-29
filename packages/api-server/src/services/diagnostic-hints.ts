/**
 * Hints for diagnostics an AI agent can't act on from the message alone.
 *
 * The SysML Pilot speaks the language of the reference implementation
 * ("Must be an accessible feature (use dot notation for nesting)"); an agent
 * connected over MCP has no one to translate it. For known messages this adds
 * `hint` (what to write instead) and, where the edit is unambiguous, `fixes`
 * with the exact range to replace (1-based, same as apply_edit).
 *
 * A hint is added only when the message and its context match exactly; an
 * unknown message passes through unchanged. Every entry has a test
 * (diagnostic-hints.test.ts), taken from real agent mistakes.
 */
import type { DiagnosticItem } from './diagnostics-ops.js';

export interface FixRange { startLine: number; startColumn: number; endLine: number; endColumn: number }
export interface HintFix { title: string; newText: string; range?: FixRange }
export interface Hint { hint: string; fixes?: HintFix[] }

interface Ctx { message: string; source: string; line: number; column: number; lines: string[] }

const IDENT = String.raw`(?:'[^']+'|[A-Za-z_][\w]*)`;
const CHAIN = new RegExp(String.raw`^${IDENT}(?:\.${IDENT})*`);

/** The dotted reference starting at (line, column), e.g. `c.fn`. */
function referenceAt(lines: string[], line: number, column: number): string | null {
  const text = lines[line - 1];
  if (text == null) return null;
  const m = CHAIN.exec(text.slice(column - 1));
  return m ? m[0] : null;
}

const unquote = (name: string) => name.replace(/^'(.*)'$/, '$1');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Declarations of `name` as a plain `action` usage (not `perform action`). */
function plainActionDecls(lines: string[], name: string): FixRange[] {
  const re = new RegExp(String.raw`^(\s*)(?:(?:private|public|protected)\s+)?(action)\s+(?:'${escapeRe(name)}'|${escapeRe(name)})\b`);
  const out: FixRange[] = [];
  lines.forEach((text, i) => {
    const m = re.exec(text);
    if (!m || /\bperform\s+action\b/.test(text)) return;
    const col = text.indexOf('action', m[1].length) + 1;
    out.push({ startLine: i + 1, startColumn: col, endLine: i + 1, endColumn: col + 'action'.length });
  });
  return out;
}

/** Names declared in the file (usages and definitions), for "did you mean". */
function declaredNames(lines: string[]): string[] {
  const re = new RegExp(String.raw`\b(?:part|action|attribute|port|item|ref|state|requirement|connection|interface|occurrence|constraint|calc|use\s+case|analysis|verification|allocation|flow)(?:\s+def)?\s+(${IDENT})`, 'g');
  const names = new Set<string>();
  for (const text of lines) for (const m of text.matchAll(re)) names.add(unquote(m[1]));
  return [...names];
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export function similarNames(name: string, candidates: string[], max = 3): string[] {
  const n = name.toLowerCase();
  return candidates
    .filter(c => c !== name)
    .map(c => {
      const l = c.toLowerCase();
      const d = editDistance(n, l);
      const near = d <= Math.max(2, Math.floor(name.length / 3)) || l.includes(n) || n.includes(l);
      return { c, d: near ? d : Infinity };
    })
    .filter(x => x.d !== Infinity)
    .sort((a, b) => a.d - b.d || a.c.localeCompare(b.c))
    .slice(0, max)
    .map(x => x.c);
}

type Rule = (ctx: Ctx) => Hint | null;

const PILOT = 'SysML Pilot';

const RULES: Rule[] = [
  // allocate/connect end that is a plain `action` inside a part def.
  ctx => {
    if (ctx.source !== PILOT || !ctx.message.startsWith('Must be an accessible feature')) return null;
    const ref = referenceAt(ctx.lines, ctx.line, ctx.column);
    const name = ref ? unquote(ref.split('.').pop()!) : null;
    const decls = name ? plainActionDecls(ctx.lines, name) : [];
    if (name && decls.length > 0) {
      return {
        hint: `'${name}' is declared as a plain \`action\`, so it is not a feature an allocate (or connection) can reach. `
          + `Declare it with \`perform action ${name} : …;\` in its part def, then reference it as \`part.${name}\`.`,
        fixes: decls.map(range => ({ title: `Change to 'perform action ${name}'`, newText: 'perform action', range })),
      };
    }
    return {
      hint: 'This end must be a feature of a part you own: reference it through a part usage with dot notation '
        + '(`allocate f to controller.fn;`). An action used as an allocate end is declared with `perform action` '
        + 'in its part def.',
    };
  },

  // Unresolved name → nearby names declared in the file.
  ctx => {
    if (ctx.source !== PILOT) return null;
    const m = /^Couldn't resolve reference to (\w+) '(.+)'\.?$/.exec(ctx.message);
    if (!m) return null;
    const name = m[2];
    const similar = similarNames(name, declaredNames(ctx.lines));
    const text = ctx.lines[ctx.line - 1] ?? '';
    const at = text.slice(ctx.column - 1).startsWith(name) || text.slice(ctx.column - 1).startsWith(`'${name}'`);
    const width = text.slice(ctx.column - 1).startsWith(`'${name}'`) ? name.length + 2 : name.length;
    return {
      hint: `'${name}' is not defined here (no ${m[1].toLowerCase()} with that name is visible from this scope). `
        + (similar.length ? `Similar names in this file: ${similar.join(', ')}. ` : '')
        + 'Use an existing name, declare it, or import its package (`private import Pkg::*;`).',
      ...(at && similar.length ? {
        fixes: similar.map(s => ({
          title: `Change to '${s}'`, newText: /^\w+$/.test(s) ? s : `'${s}'`,
          range: { startLine: ctx.line, startColumn: ctx.column, endLine: ctx.line, endColumn: ctx.column + width },
        })),
      } : {}),
    };
  },

  // Syntax error inside an allocate statement: two targets, "or"/"veya", commas.
  ctx => {
    if (!/^(no viable alternative at input|mismatched input|extraneous input|missing )/.test(ctx.message)) return null;
    const text = ctx.lines[ctx.line - 1] ?? '';
    if (!/^\s*allocate\b/.test(text)) return null;
    return {
      hint: 'An allocate takes exactly one source and one target: `allocate <source> to <target>;`. '
        + 'To allocate to two parts write two allocate statements; do not list targets or join them with words such as "or".',
    };
  },

  // Plain `import X::*;` of a library package. Commits parsed before the pilot wrapper said so itself
  // carry its message for an element named X, so the line decides.
  ctx => {
    if (ctx.source !== PILOT || !/ is (?:the name of )?a standard library package/.test(ctx.message)) return null;
    const text = ctx.lines[ctx.line - 1] ?? '';
    const m = /^(\s*)import\s/.exec(text);
    if (!m) return null;
    const col = m[1].length + 1;
    return {
      hint: 'Imports need explicit visibility in SysML v2: write `private import X::*;` (or `public import`).',
      fixes: [{ title: "Add 'private'", newText: 'private import',
        range: { startLine: ctx.line, startColumn: col, endLine: ctx.line, endColumn: col + 'import'.length } }],
    };
  },

  // Part usage typed by something that is not a part def.
  ctx => {
    if (ctx.source !== PILOT || !ctx.message.startsWith('An occurrence, item or part must be typed by occurrence definitions')) return null;
    return {
      hint: 'A part usage must be typed by a `part def` (`part motor : Motor;` with `part def Motor { … }`). '
        + 'Check that the type exists and is a part def, not an attribute, action or port def.',
    };
  },
];

/** The hint for one diagnostic, or null. */
export function hintFor(d: { message: string; source: string; line: number; column: number }, content: string): Hint | null {
  const ctx: Ctx = { ...d, lines: content.split('\n') };
  for (const rule of RULES) {
    const h = rule(ctx);
    if (h) return h;
  }
  return null;
}

export type HintedDiagnostic = DiagnosticItem & { hint?: string };

/** Adds `hint` and merges `fixes` into diagnostics of one file's content. */
export function addHints<T extends DiagnosticItem>(items: T[], content: string): (T & { hint?: string })[] {
  return items.map(d => {
    const h = hintFor(d, content);
    if (!h) return d;
    return { ...d, hint: h.hint, ...(h.fixes?.length ? { fixes: [...(d.fixes ?? []), ...h.fixes] } : {}) };
  });
}

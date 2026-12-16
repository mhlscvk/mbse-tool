/**
 * Payanda checks: warnings (source "Payanda") for the part numbers of a
 * project that Payanda plm reads (`payandaLinked`) or that uses @PayandaItem.
 *
 * Payanda takes a part def as a part (Item) only when it carries
 * `@PayandaItem { partNumber = "…"; }`, and a part number names one part
 * across all projects. AI clients that never read the MCP resources write
 * `attribute partNumber = "…"` instead and invent numbers (Gemini web,
 * 2026-12-16); these warnings tell them in the write result.
 *
 * Text-level only: comments are blanked first, nothing is resolved.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { declaresPayandaCore } from '@systemodel/shared-types';

export const PAYANDA_SOURCE = 'Payanda';

export type PayandaDiagnostic = DiagramDiagnostic & { source: string };

/** Same rule as the guide: upper-case letters, digits and '-', 3–40 characters. */
const PART_NUMBER = /^[A-Z0-9-]{3,40}$/;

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

function warn(text: string, start: number, end: number, message: string): PayandaDiagnostic {
  const a = position(text, start);
  const b = position(text, end);
  return { severity: 'warning', message, line: a.line, column: a.column, endLine: b.line, endColumn: b.column, source: PAYANDA_SOURCE };
}

/** Body of the `{ … }` block that starts at `open` (metadata bodies don't nest braces). */
function blockEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

function scanFile(key: string, content: string): Found {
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
): Map<string, PayandaDiagnostic[]> {
  const scanned = new Map<string, Found & { content: string; name: string }>();
  for (const f of files) {
    if (declaresPayandaCore(f.content)) continue;
    scanned.set(f.key, { ...scanFile(f.key, f.content), content: f.content, name: f.name ?? f.key });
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
    const diags = [...s.diagnostics];
    for (const o of s.occurrences) {
      const same = byValue.get(o.value) ?? [];
      if (same.length < 2) continue;
      const others = same.filter(x => x !== o).map(x => {
        const other = scanned.get(x.key)!;
        const where = position(other.content, x.start).line;
        return x.key === key ? `line ${where}` : `${other.name} line ${where}`;
      });
      diags.push(warn(s.content, o.start, o.end,
        `Part number "${o.value}" is used ${same.length} times in this project (also ${others.join(', ')}). `
        + 'A part number names one part; take a free one from Payanda\'s MCP tool next_part_number.'));
    }
    out.set(key, diags);
  }
  return out;
}

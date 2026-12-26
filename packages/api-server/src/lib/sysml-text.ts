/** Text-level helpers for SysML source: comments, braces and names. */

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

/** Body of the `{ … }` block that starts at `open` . */
export function blockEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

export const NAME = String.raw`(?:[A-Za-z_]\w*|'[^'\n]*')`;
export const QNAME = String.raw`${NAME}(?:\s*::\s*${NAME})*`;

/** Last segment of a (qualified) name, quotes removed. */
export function last(qname: string): string {
  const seg = qname.split('::').pop()!.trim();
  return seg.startsWith("'") ? seg.slice(1, -1) : seg;
}

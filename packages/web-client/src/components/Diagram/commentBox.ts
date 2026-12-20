import { DIAGRAM_FONT, textWidth } from './textMetrics.js';

/** Size and wrapped lines of a comment/doc note. Layout and drawing both use it, so a note
 *  takes exactly the room it was given inside its owner. */
export const COMMENT_LINE_H = 17;
const MAX_W = 240;

function wrap(body: string, room: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of body.split(/\s+/).filter(Boolean)) {
    if (line && textWidth(`${line} ${word}`) > room) { lines.push(line); line = ''; }
    while (word.length > 1 && textWidth(word) > room) {
      let n = word.length - 1;
      while (n > 1 && textWidth(word.slice(0, n)) > room) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Without `width` the box shrinks to its text; with it, the text wraps to that width. */
export function commentBox(name: string, body: string, width?: number) {
  // "[doc]" / "[comment]" only repeat the kind label, so they are not drawn
  const showName = !!name && name !== '[doc]' && name !== '[comment]';
  const nameW = showName ? textWidth(name, { bold: true }) + 16 : 0;
  const lines = wrap(body, Math.max(width ?? MAX_W, nameW) - 16);
  const w = width ?? Math.max(
    nameW,
    textWidth('«comment»', { italic: true }) + 2 * DIAGRAM_FONT + 16, // clear of the folded corner
    ...lines.map((l) => textWidth(l) + 16),
  );
  const headerH = showName ? 40 : 22;
  return { w, h: headerH + lines.length * COMMENT_LINE_H + 10, headerH, showName, lines };
}

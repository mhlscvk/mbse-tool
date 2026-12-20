/** One type size for everything written in the diagram, and the width that text takes in it. */
export const DIAGRAM_FONT = 13;

type Style = { bold?: boolean; italic?: boolean; mono?: boolean };

let ctx: OffscreenCanvasRenderingContext2D | null | undefined;

export function textWidth(text: string, { bold, italic, mono }: Style = {}): number {
  if (ctx === undefined) {
    ctx = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  }
  // no canvas (tests): an average character width
  if (!ctx) return Math.ceil(text.length * DIAGRAM_FONT * (bold && !mono ? 0.62 : 0.6));
  const family = mono ? 'monospace' : getComputedStyle(document.body).fontFamily || 'sans-serif';
  ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${DIAGRAM_FONT}px ${family}`;
  return Math.ceil(ctx.measureText(text).width);
}

/** Box width that just holds its kind, name and compartment rows. */
export function boxWidth(kind: string, name: string, rows: string[], extra = 0): number {
  return Math.max(
    48,
    textWidth(kind, { italic: true }) + 16,
    textWidth(name, { bold: true }) + 16,
    ...rows.map((row) => textWidth(row, { mono: true }) + 16),
  ) + extra;
}

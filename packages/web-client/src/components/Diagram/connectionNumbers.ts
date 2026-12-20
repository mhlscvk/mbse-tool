/**
 * Numbered connections: a long edge label ("anaKart.usb → usb") becomes a small
 * number at both ends of its line, and the texts are listed once under the diagram.
 * Numbers never pile up the way the texts did, and the list is part of the SVG,
 * so exports keep the information.
 */
export interface Point { x: number; y: number }

export interface NumberedEdge { id: string; n: number; text: string }

export const BADGE_R = 8;
const END_GAP = 16;          // distance of a badge from the end of its line
const STEP = 4;
const MIN_APART = BADGE_R * 2 + 1;

/** Connection labels name both ends; short ones («satisfy», «verify») stay on the line. */
export function needsNumber(text: string | undefined): boolean {
  return !!text && (text.includes('→') || text.length > 18);
}

function pointAt(route: Point[], dist: number): Point {
  let left = dist;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len >= left && len > 0) return { x: a.x + (left / len) * (b.x - a.x), y: a.y + (left / len) * (b.y - a.y) };
    left -= len;
  }
  return route[route.length - 1];
}

const lengthOf = (route: Point[]) =>
  route.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - route[i].x, b.y - route[i].y), 0);

/**
 * Where the numbers of each line go: one near each end, moved along the line until it
 * is clear of the numbers already placed. A line too short for two gets one in the middle.
 */
export function placeBadges(edges: { id: string; route: Point[] }[]): Map<string, Point[]> {
  const taken: Point[] = [];
  const out = new Map<string, Point[]>();
  const free = (p: Point) => taken.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= MIN_APART);

  for (const { id, route } of edges) {
    if (route.length < 2) continue;
    const total = lengthOf(route);
    const short = total < END_GAP * 2 + MIN_APART;
    const walk = (from: number, dir: 1 | -1) => {
      for (let d = from; d >= 0 && d <= total; d += STEP * dir) {
        const p = pointAt(route, d);
        if (free(p)) return p;
      }
      return pointAt(route, from);
    };
    const spots = short
      ? [walk(total / 2, 1)]
      : [walk(END_GAP, 1), walk(total - END_GAP, -1)];
    taken.push(...spots);
    out.set(id, spots);
  }
  return out;
}

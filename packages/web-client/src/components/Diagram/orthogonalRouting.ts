// Orthogonal edge routing for the nested (compound) diagram layout.
//
// ELK routes only flow/succession/transition edges and top-level pairs; every
// other relationship (connections, bindings, allocations, messages, …) is
// routed here from node rectangles. Two defects of the earlier in-component
// router are fixed:
//
//   1. Obstacles. It excluded every descendant of every ancestor of the two
//      endpoints, so for two nodes in the same package no sibling was ever an
//      obstacle and the midpoint "Z" always won (it ran through unrelated boxes
//      in about half of the example models' edges). Now only the endpoints, their
//      ancestors (an edge may cross the containers it lives in) and their own
//      descendants are excluded; everything else is a real obstacle.
//   2. Shared attachment points. Every edge left a side from its exact middle,
//      so edges of one node side ran on top of each other. spreadAttachments()
//      gives each edge its own point along the side.
//
// Pure functions only (no React, no DOM) so they can be tested directly, like
// pin-distribution.ts and edgeLabelPlacement.ts.

export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Segment { a: Pt; b: Pt }

export const ROUTE = {
  /** Clearance kept around an obstacle when testing a segment against it. */
  hitMargin: 6,
  /** Length of the straight piece leaving / entering a node before any turn. */
  stub: 12,
  /** Distance of a candidate channel from the obstacle edge it hugs. */
  channelOffset: 8,
  /** Spare lanes beside the straight line, so parallel edges can part ways. */
  laneCount: 3,
  laneStep: 24,
  /** Distance between lanes inside one free band between obstacles. */
  bandLaneGap: 8,
  bandLaneCount: 2,
  /** Smallest gap between two obstacle edges that still gets a channel. */
  minChannelGap: 12,
  /** Channels are only tried this far outside the box spanned by the endpoints. */
  channelReach: 120,
  /** A route may stray at most this far outside the box spanned by the endpoints. */
  maxExtension: 300,
  hitPenalty: 1000,
  bendPenalty: 20,
  overlapPenalty: 3,
  /** Attachment spreading: spacing, border clearance, smallest side that is spread. */
  spreadGap: 14,
  spreadMargin: 10,
  spreadMinSide: 30,
} as const;

const NORMAL: Record<Side, Pt> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

const centerOf = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export function sideBorderPoint(r: Rect, side: Side): Pt {
  const c = centerOf(r);
  switch (side) {
    case 'top': return { x: c.x, y: r.y };
    case 'bottom': return { x: c.x, y: r.y + r.h };
    case 'left': return { x: r.x, y: c.y };
    case 'right': return { x: r.x + r.w, y: c.y };
  }
}

/** Exit side on the source and entry side on the target (aspect-ratio aware). */
export function chooseSides(src: Rect, tgt: Rect): { srcSide: Side; tgtSide: Side } {
  const sc = centerOf(src);
  const tc = centerOf(tgt);
  const dx = tc.x - sc.x;
  const dy = tc.y - sc.y;
  if (Math.abs(dx) / (src.w / 2 + tgt.w / 2) > Math.abs(dy) / (src.h / 2 + tgt.h / 2)) {
    return dx > 0 ? { srcSide: 'right', tgtSide: 'left' } : { srcSide: 'left', tgtSide: 'right' };
  }
  return dy > 0 ? { srcSide: 'bottom', tgtSide: 'top' } : { srcSide: 'top', tgtSide: 'bottom' };
}

/** True when the segment passes through the rectangle grown by `margin`. */
export function segmentHitsRect(a: Pt, b: Pt, r: Rect, margin: number): boolean {
  const left = r.x - margin;
  const right = r.x + r.w + margin;
  const top = r.y - margin;
  const bottom = r.y + r.h + margin;
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (Math.abs(a.y - b.y) < 1) return a.y >= top && a.y <= bottom && maxX > left && minX < right;
  if (Math.abs(a.x - b.x) < 1) return a.x >= left && a.x <= right && maxY > top && minY < bottom;
  // Not axis-aligned (never produced here): conservative bounding-box test.
  return maxX > left && minX < right && maxY > top && minY < bottom;
}

/** Number of distinct rectangles the path passes through. */
export function countHits(path: Pt[], rects: Rect[], margin: number): number {
  let hits = 0;
  for (const r of rects) {
    for (let i = 1; i < path.length; i++) {
      if (segmentHitsRect(path[i - 1], path[i], r, margin)) { hits++; break; }
    }
  }
  return hits;
}

const pathLength = (p: Pt[]): number => {
  let len = 0;
  for (let i = 1; i < p.length; i++) len += Math.abs(p[i].x - p[i - 1].x) + Math.abs(p[i].y - p[i - 1].y);
  return len;
};

/** Drops repeated points and points in the middle of a straight run. */
export function simplify(path: Pt[]): Pt[] {
  const dedup: Pt[] = [];
  for (const p of path) {
    const last = dedup[dedup.length - 1];
    if (!last || Math.abs(last.x - p.x) > 0.5 || Math.abs(last.y - p.y) > 0.5) dedup.push(p);
  }
  if (dedup.length < 3) return dedup;
  const out: Pt[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = dedup[i];
    const next = dedup[i + 1];
    const sameX = Math.abs(prev.x - cur.x) < 1 && Math.abs(cur.x - next.x) < 1;
    const sameY = Math.abs(prev.y - cur.y) < 1 && Math.abs(cur.y - next.y) < 1;
    if (!sameX && !sameY) out.push(cur);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

/** Length of the parts of `path` that run along (within 3px of) an already placed segment. */
function overlapLength(path: Pt[], placed: Segment[]): number {
  let total = 0;
  // The first and last pieces are the stubs at the nodes; they are spread by
  // spreadAttachments, so they are not counted here.
  // A direct two-point line has no stubs and is never spread, so all of it counts.
  const direct = path.length === 2;
  for (let i = direct ? 0 : 1; i < path.length - (direct ? 1 : 2); i++) {
    const a = path[i];
    const b = path[i + 1];
    const horizontal = Math.abs(a.y - b.y) < 1;
    const vertical = Math.abs(a.x - b.x) < 1;
    if (!horizontal && !vertical) continue;
    for (const s of placed) {
      if (horizontal && Math.abs(s.a.y - s.b.y) < 1 && Math.abs(s.a.y - a.y) < 3) {
        const lo = Math.max(Math.min(a.x, b.x), Math.min(s.a.x, s.b.x));
        const hi = Math.min(Math.max(a.x, b.x), Math.max(s.a.x, s.b.x));
        if (hi > lo) total += hi - lo;
      } else if (vertical && Math.abs(s.a.x - s.b.x) < 1 && Math.abs(s.a.x - a.x) < 3) {
        const lo = Math.max(Math.min(a.y, b.y), Math.min(s.a.y, s.b.y));
        const hi = Math.min(Math.max(a.y, b.y), Math.max(s.a.y, s.b.y));
        if (hi > lo) total += hi - lo;
      }
    }
  }
  return total;
}

/** Candidate channel coordinates along one axis: midpoint, obstacle edges and the gaps between them. */
function channelCoords(
  axis: 'x' | 'y', from: number, to: number, obstacles: Rect[], box: Rect,
): number[] {
  const lo = Math.min(from, to) - ROUTE.channelReach;
  const hi = Math.max(from, to) + ROUTE.channelReach;
  const edges: number[] = [];
  for (const o of obstacles) {
    // Only obstacles that overlap the region the edge can use matter.
    if (o.x > box.x + box.w || o.x + o.w < box.x || o.y > box.y + box.h || o.y + o.h < box.y) continue;
    const a = axis === 'x' ? o.x : o.y;
    const b = axis === 'x' ? o.x + o.w : o.y + o.h;
    edges.push(a, b);
  }
  edges.sort((p, q) => p - q);
  const set = new Set<number>([(from + to) / 2, from, to]);
  // Spare lanes either side of each end: they cost extra length and bends, so
  // they only win when the plain channels are already taken by placed routes.
  for (let k = 1; k <= ROUTE.laneCount; k++) {
    for (const base of [from, to]) {
      set.add(base - k * ROUTE.laneStep);
      set.add(base + k * ROUTE.laneStep);
    }
  }
  for (const e of edges) {
    set.add(e - ROUTE.channelOffset);
    set.add(e + ROUTE.channelOffset);
  }
  for (let i = 1; i < edges.length; i++) {
    const gap = edges[i] - edges[i - 1];
    if (gap < ROUTE.minChannelGap) continue;
    const mid = (edges[i] + edges[i - 1]) / 2;
    set.add(mid);
    // Side-by-side lanes in the same free band, so several edges can use one
    // corridor without lying on top of each other. A lane that does not fit is
    // harmless: it is scored with a hit penalty and loses.
    for (let k = 1; k <= ROUTE.bandLaneCount; k++) {
      if (k * ROUTE.bandLaneGap > gap / 2 - ROUTE.channelOffset) break;
      set.add(mid - k * ROUTE.bandLaneGap);
      set.add(mid + k * ROUTE.bandLaneGap);
    }
  }
  return [...set].filter(v => v >= lo && v <= hi).sort((p, q) => p - q);
}

/**
 * Orthogonal route from `src` to `tgt` around `obstacles`.
 *
 * Every candidate leaves and enters through a short straight stub and has at
 * most two turns between the stubs. The best one minimises
 * length + bends + obstacle hits + overlap with `placed` (segments of routes
 * chosen earlier), so a blocked edge still takes the least bad orthogonal
 * detour instead of cutting diagonally or straight through boxes.
 */
export function routeOrthogonal(
  src: Rect, tgt: Rect, obstacles: Rect[], placed: Segment[] = [],
): Pt[] {
  const { srcSide, tgtSide } = chooseSides(src, tgt);
  const srcPt = sideBorderPoint(src, srcSide);
  const tgtPt = sideBorderPoint(tgt, tgtSide);

  // A candidate never leaves the box spanned by the endpoints plus maxExtension,
  // so only obstacles in it can be hit. Dragging a node reroutes every edge on
  // every frame; this keeps that cheap in large models.
  const reach = ROUTE.maxExtension + ROUTE.hitMargin;
  const rx0 = Math.min(srcPt.x, tgtPt.x) - reach;
  const rx1 = Math.max(srcPt.x, tgtPt.x) + reach;
  const ry0 = Math.min(srcPt.y, tgtPt.y) - reach;
  const ry1 = Math.max(srcPt.y, tgtPt.y) + reach;
  obstacles = obstacles.filter(o => o.x <= rx1 && o.x + o.w >= rx0 && o.y <= ry1 && o.y + o.h >= ry0);
  const sn = NORMAL[srcSide];
  const tn = NORMAL[tgtSide];
  const s: Pt = { x: srcPt.x + sn.x * ROUTE.stub, y: srcPt.y + sn.y * ROUTE.stub };
  const t: Pt = { x: tgtPt.x + tn.x * ROUTE.stub, y: tgtPt.y + tn.y * ROUTE.stub };

  const box: Rect = {
    x: Math.min(s.x, t.x) - ROUTE.channelReach,
    y: Math.min(s.y, t.y) - ROUTE.channelReach,
    w: Math.abs(s.x - t.x) + 2 * ROUTE.channelReach,
    h: Math.abs(s.y - t.y) + 2 * ROUTE.channelReach,
  };

  const candidates: Pt[][] = [];
  if (Math.abs(srcPt.x - tgtPt.x) < 2 || Math.abs(srcPt.y - tgtPt.y) < 2) {
    candidates.push([srcPt, tgtPt]);
  }
  for (const cx of channelCoords('x', s.x, t.x, obstacles, box)) {
    candidates.push([srcPt, s, { x: cx, y: s.y }, { x: cx, y: t.y }, t, tgtPt]);
  }
  for (const cy of channelCoords('y', s.y, t.y, obstacles, box)) {
    candidates.push([srcPt, s, { x: s.x, y: cy }, { x: t.x, y: cy }, t, tgtPt]);
  }

  const minX = Math.min(srcPt.x, tgtPt.x) - ROUTE.maxExtension;
  const maxX = Math.max(srcPt.x, tgtPt.x) + ROUTE.maxExtension;
  const minY = Math.min(srcPt.y, tgtPt.y) - ROUTE.maxExtension;
  const maxY = Math.max(srcPt.y, tgtPt.y) + ROUTE.maxExtension;
  const withinReach = (p: Pt[]) => p.every(q => q.x >= minX && q.x <= maxX && q.y >= minY && q.y <= maxY);

  // The edge's own endpoints count as obstacles for everything except the stub
  // that starts/ends on their border, so a route never doubles back through them.
  const own: Rect[] = [shrink(src, 1), shrink(tgt, 1)];

  let best: Pt[] | null = null;
  let bestScore = Infinity;
  for (const raw of candidates) {
    if (!withinReach(raw)) continue;
    const path = simplify(raw);
    if (path.length < 2) continue;
    const hits = countHits(path, obstacles, ROUTE.hitMargin) + countHits(path, own, 0);
    const bends = path.length - 2;
    const score = pathLength(path)
      + bends * ROUTE.bendPenalty
      + hits * ROUTE.hitPenalty
      + overlapLength(raw, placed) * ROUTE.overlapPenalty;
    if (score < bestScore) { bestScore = score; best = path; }
  }
  // The midpoint candidates are always within reach, so `best` is set; the
  // straight line is only a last resort for degenerate input.
  return best ?? [srcPt, tgtPt];
}

function shrink(r: Rect, by: number): Rect {
  return { x: r.x + by, y: r.y + by, w: Math.max(0, r.w - 2 * by), h: Math.max(0, r.h - 2 * by) };
}

export interface ObstacleNode {
  id: string;
  rect: Rect;
  /** Never an obstacle (e.g. a port square sitting on a box border). */
  skip?: boolean;
}

/**
 * The rectangles an edge between `srcId` and `tgtId` has to avoid.
 *
 * Excluded: the endpoints, their ancestors (the edge may cross the containers
 * it lives in) and their own descendants. Everything else is an obstacle,
 * siblings and cousins included. Nodes nested inside another obstacle are left
 * out: the outer box already covers them.
 */
export function selectObstacles(
  nodes: ObstacleNode[],
  srcId: string,
  tgtId: string,
  ancestorsOf: (id: string) => ReadonlySet<string>,
  descendantsOf: (id: string) => ReadonlySet<string>,
): Rect[] {
  const excluded = new Set<string>([srcId, tgtId]);
  for (const id of [srcId, tgtId]) {
    for (const a of ancestorsOf(id)) excluded.add(a);
    for (const d of descendantsOf(id)) excluded.add(d);
  }
  const candidates = nodes.filter(n => !n.skip && !excluded.has(n.id));
  const ids = new Set(candidates.map(n => n.id));
  return candidates
    .filter(n => {
      for (const a of ancestorsOf(n.id)) if (ids.has(a)) return false;
      return true;
    })
    .map(n => n.rect);
}

/** Segments of a path, for the `placed` argument of routeOrthogonal. */
export function segmentsOf(path: Pt[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i < path.length; i++) out.push({ a: path[i - 1], b: path[i] });
  return out;
}

// ── Attachment spreading ────────────────────────────────────────────────────

export interface RoutedEdge {
  id: string;
  srcId: string;
  tgtId: string;
  srcRect: Rect;
  tgtRect: Rect;
  path: Pt[];
}

function borderSide(r: Rect, p: Pt): Side | null {
  const tol = 1.5;
  if (Math.abs(p.x - r.x) < tol) return 'left';
  if (Math.abs(p.x - (r.x + r.w)) < tol) return 'right';
  if (Math.abs(p.y - r.y) < tol) return 'top';
  if (Math.abs(p.y - (r.y + r.h)) < tol) return 'bottom';
  return null;
}

interface End {
  edge: RoutedEdge;
  atStart: boolean;
  side: Side;
  rect: Rect;
  far: number;
}

/**
 * Gives every edge of a node side its own attachment point.
 *
 * Edges that leave or enter the same side of a node are spread evenly along it
 * (ordered by where their other end lies, so spreading adds no crossings). The
 * first/last run of each route is moved sideways with its end point, so every
 * route stays orthogonal. Single edges, straight 2-point routes and sides
 * shorter than ROUTE.spreadMinSide (ports) are left exactly as they are.
 * Returns new paths keyed by edge id; the input is not modified.
 */
export function spreadAttachments(edges: RoutedEdge[]): Map<string, Pt[]> {
  const result = new Map<string, Pt[]>();
  for (const e of edges) result.set(e.id, e.path.map(p => ({ ...p })));

  const groups = new Map<string, End[]>();
  for (const edge of edges) {
    const n = edge.path.length;
    if (n < 3) continue;
    for (const atStart of [true, false]) {
      const rect = atStart ? edge.srcRect : edge.tgtRect;
      const p = atStart ? edge.path[0] : edge.path[n - 1];
      const q = atStart ? edge.path[1] : edge.path[n - 2];
      const side = borderSide(rect, p);
      if (!side) continue;
      const horizontalSide = side === 'left' || side === 'right';
      // Only a run that leaves the border at a right angle can slide along it.
      if (horizontalSide ? Math.abs(p.y - q.y) > 0.5 : Math.abs(p.x - q.x) > 0.5) continue;
      const other = atStart ? edge.path[n - 1] : edge.path[0];
      const nodeId = atStart ? edge.srcId : edge.tgtId;
      const key = `${nodeId}|${side}`;
      const list = groups.get(key) ?? [];
      list.push({ edge, atStart, side, rect, far: horizontalSide ? other.y : other.x });
      groups.set(key, list);
    }
  }

  for (const ends of groups.values()) {
    if (ends.length < 2) continue;
    const { side, rect } = ends[0];
    const horizontalSide = side === 'left' || side === 'right';
    const along = horizontalSide ? rect.h : rect.w;
    if (along < ROUTE.spreadMinSide) continue;
    const usable = along - 2 * ROUTE.spreadMargin;
    if (usable <= 0) continue;
    const gap = Math.min(ROUTE.spreadGap, usable / (ends.length - 1));
    const mid = horizontalSide ? rect.y + rect.h / 2 : rect.x + rect.w / 2;
    ends.sort((a, b) => a.far - b.far || (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : 0));
    ends.forEach((end, i) => {
      const pos = mid + (i - (ends.length - 1) / 2) * gap;
      const path = result.get(end.edge.id)!;
      const idx = end.atStart ? [0, 1] : [path.length - 1, path.length - 2];
      for (const k of idx) {
        if (horizontalSide) path[k].y = pos;
        else path[k].x = pos;
      }
    });
  }
  return result;
}

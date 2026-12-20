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

// ── Grid search (when no simple route is clear) ─────────────────────────────

const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];

const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** Cheapest-first queue for the search. */
function makeHeap<T>() {
  const items: { cost: number; value: T }[] = [];
  return {
    push(cost: number, value: T) {
      let i = items.push({ cost, value }) - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (items[up].cost <= cost) break;
        [items[i], items[up]] = [items[up], items[i]];
        i = up;
      }
    },
    pop(): { cost: number; value: T } | undefined {
      const top = items[0];
      const last = items.pop();
      if (items.length > 0 && last) {
        items[0] = last;
        let i = 0;
        for (;;) {
          let next = i;
          for (const k of [2 * i + 1, 2 * i + 2]) if (k < items.length && items[k].cost < items[next].cost) next = k;
          if (next === i) break;
          [items[i], items[next]] = [items[next], items[i]];
          i = next;
        }
      }
      return top;
    },
  };
}

interface State { ix: number; iy: number; dir: number; from?: State; exit: Side }

/**
 * Shortest orthogonal route with any number of turns that touches no box.
 * The lines searched run along the obstacle edges (kept `margin` away) and
 * through the middle of each end. Returns null when there is no free way.
 */
function gridRoute(src: Rect, tgt: Rect, obstacles: Rect[], placed: Segment[], margin: number): Pt[] | null {
  // An end that holds the other one (a part and its own child) must stay passable.
  const walls = [...obstacles];
  if (!contains(src, tgt)) walls.push(shrink(src, 1 + margin));
  if (!contains(tgt, src)) walls.push(shrink(tgt, 1 + margin));
  const blocked = (a: Pt, b: Pt) => walls.some(r => segmentHitsRect(a, b, r, margin));

  const stubOf = (r: Rect, side: Side): Pt => {
    const p = sideBorderPoint(r, side);
    return { x: p.x + NORMAL[side].x * ROUTE.stub, y: p.y + NORMAL[side].y * ROUTE.stub };
  };
  const starts = SIDES.map(side => ({ side, pt: stubOf(src, side) }));
  const goals = SIDES.map(side => ({ side, pt: stubOf(tgt, side) }));

  const lines = (axis: 'x' | 'y') => {
    const size = axis === 'x' ? 'w' : 'h';
    const out = [...starts, ...goals].map(e => e.pt[axis]);
    for (const r of obstacles) out.push(r[axis] - margin - 1, r[axis] + r[size] + margin + 1);
    for (const r of [src, tgt]) out.push(r[axis] - ROUTE.stub, r[axis] + r[size] + ROUTE.stub);
    return [...new Set(out)].sort((a, b) => a - b);
  };
  const xs = lines('x');
  const ys = lines('y');
  const goalAt = new Map(goals.map(g => [`${xs.indexOf(g.pt.x)},${ys.indexOf(g.pt.y)}`, g.side]));

  // Directions: 0 up, 1 down, 2 left, 3 right.
  const DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  const dirOf: Record<Side, number> = { top: 0, bottom: 1, left: 2, right: 3 };
  const heap = makeHeap<State>();
  const best = new Map<number, number>();
  const keyOf = (s: State) => (s.iy * xs.length + s.ix) * 4 + s.dir;
  const relax = (s: State, cost: number) => {
    const k = keyOf(s);
    if (cost >= (best.get(k) ?? Infinity)) return;
    best.set(k, cost);
    heap.push(cost, s);
  };
  for (const { side, pt } of starts) {
    if (blocked(sideBorderPoint(src, side), pt)) continue;
    relax({ ix: xs.indexOf(pt.x), iy: ys.indexOf(pt.y), dir: dirOf[side], exit: side }, ROUTE.stub);
  }

  let found: { state: State; side: Side; cost: number } | null = null;
  for (let item = heap.pop(); item; item = heap.pop()) {
    const { cost, value: s } = item;
    if (found && cost >= found.cost) break;
    if (cost > best.get(keyOf(s))!) continue;
    const here = { x: xs[s.ix], y: ys[s.iy] };
    const side = goalAt.get(`${s.ix},${s.iy}`);
    if (side && !blocked(here, sideBorderPoint(tgt, side))) {
      // Turning into the target counts like any other bend.
      const total = cost + ROUTE.stub + ((dirOf[side] ^ 1) === s.dir ? 0 : ROUTE.bendPenalty);
      if (!found || total < found.cost) found = { state: s, side, cost: total };
    }
    for (let dir = 0; dir < 4; dir++) {
      if (dir === (s.dir ^ 1)) continue; // no doubling back
      const ix = s.ix + DIRS[dir][0];
      const iy = s.iy + DIRS[dir][1];
      if (ix < 0 || iy < 0 || ix >= xs.length || iy >= ys.length) continue;
      const next = { x: xs[ix], y: ys[iy] };
      if (blocked(here, next)) continue;
      const step = Math.abs(next.x - here.x) + Math.abs(next.y - here.y)
        + (dir === s.dir ? 0 : ROUTE.bendPenalty)
        + overlapLength([here, next], placed) * ROUTE.overlapPenalty;
      relax({ ix, iy, dir, from: s, exit: s.exit }, cost + step);
    }
  }
  if (!found) return null;
  const mid: Pt[] = [];
  for (let s: State | undefined = found.state; s; s = s.from) mid.push({ x: xs[s.ix], y: ys[s.iy] });
  return simplify([sideBorderPoint(src, found.state.exit), ...mid.reverse(), sideBorderPoint(tgt, found.side)]);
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
  const all = obstacles;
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
  // Every simple route crosses a box: search for a way with more turns.
  if (best && countHits(best, obstacles, 0) > 0) {
    const clear = gridRoute(src, tgt, all, placed, ROUTE.hitMargin) ?? gridRoute(src, tgt, all, placed, 1);
    if (clear) return clear;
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

// ── Fanned curves (parallel edges of one node pair) ─────────────────────────

export interface FanCurve { from: Pt; ctrl: Pt; to: Pt }

/** Point on the border of `r` on the way from its centre to `target`. */
function borderToward(r: Rect, target: Pt): Pt {
  const c = centerOf(r);
  const dx = target.x - c.x;
  const dy = target.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const hw = r.w / 2;
  const hh = r.h / 2;
  const scale = Math.abs(dy) * hw > Math.abs(dx) * hh ? hh / Math.abs(dy) : hw / Math.abs(dx);
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

/** Quadratic curve bent `offset` px to the side of the straight src→tgt line. */
export function fanCurve(src: Rect, tgt: Rect, offset: number): FanCurve {
  const s = centerOf(src);
  const t = centerOf(tgt);
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  const len = Math.hypot(dx, dy) || 1;
  const ctrl = { x: (s.x + t.x) / 2 - (dy / len) * offset, y: (s.y + t.y) / 2 + (dx / len) * offset };
  return { from: borderToward(src, ctrl), ctrl, to: borderToward(tgt, ctrl) };
}

/** True when the drawn curve passes through one of the rectangles. */
export function curveHits({ from, ctrl, to }: FanCurve, rects: Rect[]): boolean {
  const steps = 16;
  let prev = from;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const next = {
      x: u * u * from.x + 2 * u * t * ctrl.x + t * t * to.x,
      y: u * u * from.y + 2 * u * t * ctrl.y + t * t * to.y,
    };
    // Short chords: the bounding-box test of segmentHitsRect is close enough.
    if (rects.some(r => segmentHitsRect(prev, next, r, 0))) return true;
    prev = next;
  }
  return false;
}

// ── Nudging ─────────────────────────────────────────────────────────────────

/** Sideways shifts tried for a run that lies on another edge, smallest first. */
const NUDGES = [6, -6, 12, -12, 18, -18];

/** Length along which two axis-parallel segments lie on each other. */
function sharedLength(a: Pt, b: Pt, c: Pt, d: Pt): number {
  for (const [k, j] of [['x', 'y'], ['y', 'x']] as const) {
    if (Math.abs(a[k] - b[k]) < 1 && Math.abs(c[k] - d[k]) < 1 && Math.abs(a[k] - c[k]) < 3) {
      return Math.max(0, Math.min(Math.max(a[j], b[j]), Math.max(c[j], d[j])) - Math.max(Math.min(a[j], b[j]), Math.min(c[j], d[j])));
    }
  }
  return 0;
}

/** True when two segments cross away from their ends. */
function crosses(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const side = (p: Pt, q: Pt, r: Pt) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Overlap length and number of crossings of `path` against the other paths. */
function clashes(path: Pt[], others: Pt[][]): { overlap: number; crossings: number } {
  let overlap = 0;
  let crossings = 0;
  for (const other of others) {
    for (let i = 1; i < path.length; i++) {
      for (let j = 1; j < other.length; j++) {
        overlap += sharedLength(path[i - 1], path[i], other[j - 1], other[j]);
        if (crosses(path[i - 1], path[i], other[j - 1], other[j])) crossings++;
      }
    }
  }
  return { overlap, crossings };
}

/**
 * Pulls apart runs that still lie on top of another edge after routing.
 *
 * Only runs between two turns move, so end points stay where they are and the
 * route stays orthogonal. A shift is taken only when it reduces the overlap and
 * adds neither a crossing nor a box hit. Returns new paths keyed by edge id.
 */
export function nudgeOverlaps(edges: RoutedEdge[], obstaclesOf: (id: string) => Rect[]): Map<string, Pt[]> {
  const result = new Map(edges.map(e => [e.id, e.path]));
  for (const edge of edges) {
    const obstacles = [...obstaclesOf(edge.id), shrink(edge.srcRect, 1), shrink(edge.tgtRect, 1)];
    const others = edges.filter(o => o.id !== edge.id).map(o => result.get(o.id)!);
    let path = result.get(edge.id)!;
    let now = clashes(path, others);
    for (let i = 1; i + 2 < path.length && now.overlap > 0; i++) {
      const axis = Math.abs(path[i].x - path[i + 1].x) < 1 ? 'x' : 'y';
      let best = path;
      let bestClash = now;
      for (const by of NUDGES) {
        const next = path.map((p, k) => (k === i || k === i + 1 ? { ...p, [axis]: p[axis] + by } : p));
        // The neighbouring runs must keep their direction and a visible length.
        const keeps = [i - 1, i + 1].every(k => {
          const before = path[k + 1][axis] - path[k][axis];
          const after = next[k + 1][axis] - next[k][axis];
          return Math.sign(before) === Math.sign(after) && Math.abs(after) >= 4;
        });
        if (!keeps || countHits(next, obstacles, 0) > countHits(path, obstacles, 0)) continue;
        const clash = clashes(next, others);
        if (clash.crossings <= now.crossings && clash.overlap < bestClash.overlap) {
          best = next;
          bestClash = clash;
        }
      }
      path = best;
      now = bestClash;
    }
    result.set(edge.id, path);
  }
  return result;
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

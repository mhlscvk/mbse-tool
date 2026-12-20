import { describe, it, expect } from 'vitest';
import {
  ROUTE, chooseSides, countHits, routeOrthogonal, segmentsOf, selectObstacles, simplify, spreadAttachments,
  type Pt, type Rect, type RoutedEdge, type Segment, nudgeOverlaps } from './orthogonalRouting';

const rect = (x: number, y: number, w = 100, h = 50): Rect => ({ x, y, w, h });

/** Every segment is horizontal or vertical. */
const isOrthogonal = (p: Pt[]) =>
  p.every((q, i) => i === 0 || Math.abs(q.x - p[i - 1].x) < 0.5 || Math.abs(q.y - p[i - 1].y) < 0.5);

/** Segments that cross each other (proper crossings only). */
function crossings(a: Pt[], b: Pt[]): number {
  let n = 0;
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      const [p, q, r, s] = [a[i - 1], a[i], b[j - 1], b[j]];
      const d = (u: Pt, v: Pt, w: Pt) => (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x);
      if (d(p, q, r) * d(p, q, s) < -1e-6 && d(r, s, p) * d(r, s, q) < -1e-6) n++;
    }
  }
  return n;
}

describe('chooseSides', () => {
  it('leaves towards the target along the dominant axis', () => {
    expect(chooseSides(rect(0, 0), rect(300, 0))).toEqual({ srcSide: 'right', tgtSide: 'left' });
    expect(chooseSides(rect(300, 0), rect(0, 0))).toEqual({ srcSide: 'left', tgtSide: 'right' });
    expect(chooseSides(rect(0, 0), rect(0, 300))).toEqual({ srcSide: 'bottom', tgtSide: 'top' });
    expect(chooseSides(rect(0, 300), rect(0, 0))).toEqual({ srcSide: 'top', tgtSide: 'bottom' });
  });
});

describe('simplify', () => {
  it('drops repeated points and points inside a straight run', () => {
    const out = simplify([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 30 }]);
    expect(out).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 30 }]);
  });
});

describe('routeOrthogonal — free space', () => {
  it('is a straight line for aligned boxes', () => {
    const p = routeOrthogonal(rect(0, 0), rect(300, 0), []);
    expect(p).toHaveLength(2);
    expect(p[0]).toEqual({ x: 100, y: 25 });
    expect(p[1]).toEqual({ x: 300, y: 25 });
  });

  it('is orthogonal with at most two bends for offset boxes', () => {
    const p = routeOrthogonal(rect(0, 0), rect(300, 200), []);
    expect(isOrthogonal(p)).toBe(true);
    expect(p.length - 2).toBeLessThanOrEqual(2);
  });
});

describe('routeOrthogonal — obstacles (regression: siblings were never obstacles)', () => {
  it('goes around a box that sits on the straight route', () => {
    const src = rect(0, 100);
    const tgt = rect(400, 100);
    const blocker = rect(180, 80, 100, 90); // directly between them
    const p = routeOrthogonal(src, tgt, [blocker]);
    expect(isOrthogonal(p)).toBe(true);
    expect(countHits(p, [blocker], 0)).toBe(0);
  });

  it('goes around a box on the midpoint Z route', () => {
    const src = rect(0, 0);
    const tgt = rect(300, 300);
    // the old router's midpoint channel (x≈200 for right/left exits, y≈175 for top/bottom) passes here
    const blocker = rect(150, 140, 120, 80);
    const p = routeOrthogonal(src, tgt, [blocker]);
    expect(isOrthogonal(p)).toBe(true);
    expect(countHits(p, [blocker], 0)).toBe(0);
  });

  it('threads through the gap between two obstacles', () => {
    const src = rect(0, 100);
    const tgt = rect(500, 100);
    const above = rect(200, 0, 100, 90);
    const below = rect(200, 160, 100, 90);
    const p = routeOrthogonal(src, tgt, [above, below]);
    expect(countHits(p, [above, below], 0)).toBe(0);
    expect(p.length).toBeLessThanOrEqual(4);
  });

  it('never routes through its own endpoint boxes', () => {
    const src = rect(100, 100);
    const tgt = rect(100, 300);
    const p = routeOrthogonal(src, tgt, []);
    const inner = (r: Rect): Rect => ({ x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 });
    expect(countHits(p, [inner(src), inner(tgt)], 0)).toBe(0);
  });

  it('stays orthogonal and finite when every route is blocked', () => {
    const src = rect(0, 100);
    const tgt = rect(400, 100);
    // a wall far taller than the allowed detour
    const wall = rect(190, -2000, 20, 4200);
    const p = routeOrthogonal(src, tgt, [wall]);
    expect(isOrthogonal(p)).toBe(true);
    expect(p.length).toBeGreaterThanOrEqual(2);
    expect(p.every(q => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
  });

  it('does not stray further than maxExtension from the endpoints', () => {
    const src = rect(0, 100);
    const tgt = rect(400, 100);
    const p = routeOrthogonal(src, tgt, [rect(180, 60, 40, 130)]);
    const ys = p.map(q => q.y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(125 - ROUTE.maxExtension);
    expect(Math.max(...ys)).toBeLessThanOrEqual(125 + ROUTE.maxExtension);
  });
});

describe('selectObstacles', () => {
  // pkg ⊃ {a, b, mid, box ⊃ inner}; other lives outside the package
  const parent = new Map<string, string>([
    ['a', 'pkg'], ['b', 'pkg'], ['mid', 'pkg'], ['box', 'pkg'], ['inner', 'box'], ['sub', 'a'],
  ]);
  const ancestorsOf = (id: string) => {
    const out = new Set<string>();
    for (let c = parent.get(id); c; c = parent.get(c)) out.add(c);
    return out;
  };
  const descendantsOf = (id: string) => {
    const out = new Set<string>();
    for (const [child] of parent) if (ancestorsOf(child).has(id)) out.add(child);
    return out;
  };
  const at = (id: string, x: number, skip = false) => ({ id, rect: rect(x, 0), skip });
  const nodes = [at('pkg', -50), at('a', 0), at('b', 300), at('mid', 150), at('box', 500), at('inner', 510), at('sub', 5), at('other', 900)];

  it('keeps siblings of the endpoints as obstacles (regression: they used to be dropped)', () => {
    const rs = selectObstacles(nodes, 'a', 'b', ancestorsOf, descendantsOf);
    expect(rs).toContainEqual(rect(150, 0)); // mid
  });

  it('excludes endpoints, their ancestors and their own descendants', () => {
    const rs = selectObstacles(nodes, 'a', 'b', ancestorsOf, descendantsOf);
    expect(rs).not.toContainEqual(rect(0, 0)); // a
    expect(rs).not.toContainEqual(rect(300, 0)); // b
    expect(rs).not.toContainEqual(rect(-50, 0)); // pkg, an ancestor
    expect(rs).not.toContainEqual(rect(5, 0)); // sub, inside a
  });

  it('counts a container once and ignores what is nested inside it', () => {
    const rs = selectObstacles(nodes, 'a', 'b', ancestorsOf, descendantsOf);
    expect(rs).toContainEqual(rect(500, 0)); // box
    expect(rs).not.toContainEqual(rect(510, 0)); // inner
  });

  it('treats a node in another container as an obstacle', () => {
    const rs = selectObstacles(nodes, 'a', 'b', ancestorsOf, descendantsOf);
    expect(rs).toContainEqual(rect(900, 0)); // other
  });

  it('skips nodes marked skip', () => {
    const marked = nodes.map(n => (n.id === 'mid' ? { ...n, skip: true } : n));
    const rs = selectObstacles(marked, 'a', 'b', ancestorsOf, descendantsOf);
    expect(rs).not.toContainEqual(rect(150, 0));
  });
});

describe('routeOrthogonal — overlap with already placed routes', () => {
  it('prefers a different channel than an edge routed earlier', () => {
    const src = rect(0, 0);
    const tgt = rect(300, 300);
    const first = routeOrthogonal(src, tgt, []);
    const second = routeOrthogonal(src, tgt, [], segmentsOf(first));
    // The two routes must not share a middle run. The pieces at the nodes are
    // left out: they start at the same side and are separated by spreadAttachments.
    const shared = (a: Pt[], b: Pt[]) => {
      let len = 0;
      for (let i = 2; i < a.length - 1; i++) {
        for (let j = 2; j < b.length - 1; j++) {
          const sameY = Math.abs(a[i].y - a[i - 1].y) < 1 && Math.abs(b[j].y - b[j - 1].y) < 1 && Math.abs(a[i].y - b[j].y) < 3;
          const sameX = Math.abs(a[i].x - a[i - 1].x) < 1 && Math.abs(b[j].x - b[j - 1].x) < 1 && Math.abs(a[i].x - b[j].x) < 3;
          if (sameX || sameY) len++;
        }
      }
      return len;
    };
    expect(shared(first, second)).toBe(0);
  });
});

describe('spreadAttachments', () => {
  const edge = (id: string, srcId: string, tgtId: string, srcRect: Rect, tgtRect: Rect, obstacles: Rect[] = []): RoutedEdge => ({
    id, srcId, tgtId, srcRect, tgtRect, path: routeOrthogonal(srcRect, tgtRect, obstacles),
  });

  it('gives edges that share a node side distinct attachment points', () => {
    const hub = rect(0, 100, 100, 120);
    const targets = [rect(300, 0), rect(300, 130), rect(300, 260)];
    const edges = targets.map((t, i) => edge(`e${i}`, 'hub', `t${i}`, hub, t));
    // before: all three leave from the same point
    expect(new Set(edges.map(e => e.path[0].y)).size).toBe(1);
    const out = spreadAttachments(edges);
    const ys = edges.map(e => out.get(e.id)![0].y);
    expect(new Set(ys).size).toBe(3);
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(hub.y + ROUTE.spreadMargin);
      expect(y).toBeLessThanOrEqual(hub.y + hub.h - ROUTE.spreadMargin);
    }
  });

  it('orders attachments by where the other end lies (adds no crossings)', () => {
    const hub = rect(0, 100, 100, 120);
    const top = edge('top', 'hub', 't0', hub, rect(300, -100));
    const bottom = edge('bottom', 'hub', 't1', hub, rect(300, 400));
    // listed bottom-first on purpose
    const out = spreadAttachments([bottom, top]);
    expect(out.get('top')![0].y).toBeLessThan(out.get('bottom')![0].y);
    expect(crossings(out.get('top')!, out.get('bottom')!)).toBe(0);
  });

  it('keeps every route orthogonal and attached to the border', () => {
    const hub = rect(0, 100, 100, 120);
    const edges = [rect(300, 0), rect(300, 130), rect(300, 260), rect(-300, 150)]
      .map((t, i) => edge(`e${i}`, 'hub', `t${i}`, hub, t));
    const out = spreadAttachments(edges);
    for (const e of edges) {
      const p = out.get(e.id)!;
      expect(isOrthogonal(p)).toBe(true);
      const onBorder = (q: Pt, r: Rect) =>
        (Math.abs(q.x - r.x) < 1.5 || Math.abs(q.x - (r.x + r.w)) < 1.5) && q.y >= r.y - 0.5 && q.y <= r.y + r.h + 0.5
        || (Math.abs(q.y - r.y) < 1.5 || Math.abs(q.y - (r.y + r.h)) < 1.5) && q.x >= r.x - 0.5 && q.x <= r.x + r.w + 0.5;
      expect(onBorder(p[0], e.srcRect)).toBe(true);
      expect(onBorder(p[p.length - 1], e.tgtRect)).toBe(true);
    }
  });

  it('spreads the entry side as well', () => {
    const hub = rect(300, 100, 100, 120);
    const sources = [rect(0, 0), rect(0, 130), rect(0, 260)];
    const edges = sources.map((s, i) => edge(`e${i}`, `s${i}`, 'hub', s, hub));
    const out = spreadAttachments(edges);
    const ys = edges.map(e => out.get(e.id)![out.get(e.id)!.length - 1].y);
    expect(new Set(ys).size).toBe(3);
    for (const e of edges) expect(isOrthogonal(out.get(e.id)!)).toBe(true);
  });

  it('is the identity for a single edge on a side', () => {
    const e = edge('only', 'a', 'b', rect(0, 0), rect(300, 200));
    expect(spreadAttachments([e]).get('only')).toEqual(e.path);
  });

  it('leaves straight two-point routes untouched', () => {
    const a = edge('a', 'hub', 't0', rect(0, 0), rect(300, 0));
    const b = edge('b', 'hub', 't1', rect(0, 0), rect(300, 0));
    expect(a.path).toHaveLength(2);
    const out = spreadAttachments([a, b]);
    expect(out.get('a')).toEqual(a.path);
    expect(out.get('b')).toEqual(b.path);
  });

  it('does not spread tiny nodes such as ports', () => {
    const port = rect(0, 100, 16, 16);
    const edges = [rect(300, 0), rect(300, 200)].map((t, i) => edge(`e${i}`, 'port', `t${i}`, port, t));
    const out = spreadAttachments(edges);
    for (const e of edges) expect(out.get(e.id)).toEqual(e.path);
  });

  it('does not modify its input', () => {
    const hub = rect(0, 100, 100, 120);
    const edges = [rect(300, 0), rect(300, 260)].map((t, i) => edge(`e${i}`, 'hub', `t${i}`, hub, t));
    const before = JSON.stringify(edges.map(e => e.path));
    spreadAttachments(edges);
    expect(JSON.stringify(edges.map(e => e.path))).toBe(before);
  });

  it('gives each edge the same result whatever the input order', () => {
    const hub = rect(0, 100, 100, 120);
    const edges = [rect(300, 0), rect(300, 130), rect(300, 260)].map((t, i) => edge(`e${i}`, 'hub', `t${i}`, hub, t));
    const forward = spreadAttachments(edges);
    const reversed = spreadAttachments([...edges].reverse());
    for (const e of edges) expect(reversed.get(e.id)).toEqual(forward.get(e.id));
  });
});

describe('parallel edges between the same two boxes', () => {
  const src = { x: 300, y: 0, w: 100, h: 40 };
  const tgt = { x: 600, y: 0, w: 100, h: 40 };

  it('take different lanes, and each stays orthogonal', () => {
    const placed: Segment[] = [];
    const paths: Pt[][] = [];
    for (let i = 0; i < 3; i++) {
      const p = routeOrthogonal(src, tgt, [], placed);
      paths.push(p);
      placed.push(...segmentsOf(p));
    }
    expect(new Set(paths.map((p) => JSON.stringify(p))).size).toBe(3);
    for (const p of paths) {
      for (let i = 1; i < p.length; i++) {
        expect(p[i].x === p[i - 1].x || p[i].y === p[i - 1].y).toBe(true);
      }
    }
  });
});

describe('parallel edges in a narrow corridor', () => {
  it('stay apart and clear of the obstacles in a narrow corridor', () => {
    const src = { x: 0, y: 0, w: 100, h: 40 };
    const tgt = { x: 400, y: 0, w: 100, h: 40 };
    // Two obstacle rows leave a corridor only 40 high around the straight line.
    // Regression guard: the lanes must stay inside the corridor, apart and clear.
    const obstacles = [rect(150, -100, 100, 100), rect(150, 40, 100, 100)];
    const placed: Segment[] = [];
    const paths: Pt[][] = [];
    for (let i = 0; i < 3; i++) {
      const p = routeOrthogonal(src, tgt, obstacles, placed);
      paths.push(p);
      placed.push(...segmentsOf(p));
    }
    expect(new Set(paths.map((p) => JSON.stringify(p))).size).toBe(3);
    for (const p of paths) expect(countHits(p, obstacles, ROUTE.hitMargin)).toBe(0);
  });
});

describe('nudgeOverlaps', () => {
  // Two routes running down the same channel at x = 100.
  const edge = (id: string, top: number, bottom: number) => ({
    id, srcId: `s${id}`, tgtId: `t${id}`,
    srcRect: { x: 200, y: top - 20, w: 40, h: 40 },
    tgtRect: { x: 200, y: bottom - 20, w: 40, h: 40 },
    path: [{ x: 200, y: top }, { x: 100, y: top }, { x: 100, y: bottom }, { x: 200, y: bottom }],
  });

  it('moves one of two coinciding runs aside and keeps the end points', () => {
    const a = edge('a', 0, 200);
    const b = edge('b', 40, 160);
    const out = nudgeOverlaps([a, b], () => []);
    const [pa, pb] = [out.get('a')!, out.get('b')!];
    expect(pa[1].x).not.toBe(pb[1].x);
    for (const [before, after] of [[a.path, pa], [b.path, pb]]) {
      expect(after[0]).toEqual(before[0]);
      expect(after[3]).toEqual(before[3]);
      expect(after[1].x).toBe(after[2].x);
    }
  });

  it('leaves the run where it is when every shift would hit a box', () => {
    const boxes = [{ x: 70, y: 60, w: 27, h: 80 }, { x: 103, y: 60, w: 27, h: 80 }];
    const out = nudgeOverlaps([edge('a', 0, 200), edge('b', 40, 160)], () => boxes);
    expect(out.get('a')![1].x).toBe(100);
    expect(out.get('b')![1].x).toBe(100);
  });
});

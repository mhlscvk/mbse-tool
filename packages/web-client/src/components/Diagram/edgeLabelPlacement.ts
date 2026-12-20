/**
 * Edge Label Placement Engine
 *
 * Deterministic, candidate-based label placement that:
 * 1. Computes an anchor point and local direction per edge
 * 2. Generates candidate positions using perpendicular offsets
 * 3. Places labels greedily, picking the first non-colliding candidate
 * 4. Falls back to alternating lane offsets for dense clusters
 *
 * Pure function — no React or DOM dependencies.
 */

// ── Types ────────────────────────────────────────────────────────────

export interface EdgeLabelInput {
  id: string;          // edge id
  text: string;        // label text
  anchor: { x: number; y: number };   // midpoint on edge
  tangent: { x: number; y: number };  // unit tangent at anchor
  normal: { x: number; y: number };   // unit normal (perpendicular, left side)
  /** Boxes this label must not touch. */
  obstacles?: ObstacleRect[];
  /** Other points of the edge to try when there is no room near `anchor`. */
  others?: { anchor: { x: number; y: number }; tangent: { x: number; y: number }; normal: { x: number; y: number } }[];
}

export interface PlacedLabel {
  id: string;
  x: number;           // center X of label
  y: number;           // baseline Y of label text
  /** Text rows, when obstacles were given. Empty: there is no free place for it. */
  lines?: string[];
  w: number;           // width of background rect
  h: number;           // height of background rect
}

export interface ObstacleRect {
  x: number; y: number; w: number; h: number;
}

// ── Constants ────────────────────────────────────────────────────────

const LABEL_H = 17;
const LABEL_PAD = 8;        // horizontal padding added to text width
const CHAR_W = 7.4;         // approximate width per character at fontSize=13
const COLLISION_PAD = 1;    // padding around labels for collision checks
const MAX_OFFSET = 80;      // maximum distance from edge anchor
const ROW_STEP = 14;        // distance between the rows of a wrapped label

/**
 * Generate candidate offsets: (normalDist, tangentDist) pairs.
 * Strategy: start right on the line (0 offset), then expand outward
 * in small steps with tangent shifts for dense clusters.
 */
function generateCandidates(): [number, number][] {
  const candidates: [number, number][] = [];
  // Offset labels enough to clear the edge line (1.5px stroke + 10px text height).
  // 12px perpendicular clears the line without a background rect.
  const normalSteps = [-9, 9, -12, 12, -20, 20, -30, 30, -40, 40, -52, 52, -64, 64];
  const tangentSteps = [0, 15, -15, 30, -30, 45, -45, 60, -60, 90, -90];

  for (const nDist of normalSteps) {
    for (const tDist of tangentSteps) {
      candidates.push([nDist, tDist]);
    }
  }
  return candidates;
}

const CANDIDATES = generateCandidates();

/** Splits a long label into two rows of similar width, at a space or a dot. */
export function wrapLabel(text: string): string[] {
  let cut = -1;
  for (let i = 1; i < text.length - 1; i++) {
    if ((text[i] === ' ' || text[i - 1] === '.') && (cut < 0 || Math.abs(i - text.length / 2) < Math.abs(cut - text.length / 2))) cut = i;
  }
  return cut < 0 ? [text] : [text.slice(0, cut).trim(), text.slice(cut).trim()];
}

// ── Geometry helpers ─────────────────────────────────────────────────

function labelWidth(text: string): number {
  return text.length * CHAR_W + LABEL_PAD;
}

/** AABB for a placed label (top-left origin rect) */
function labelBBox(x: number, y: number, w: number, h: number) {
  return {
    left: x - w / 2 - COLLISION_PAD,
    right: x + w / 2 + COLLISION_PAD,
    top: y - h - COLLISION_PAD,        // rect sits above baseline y
    bottom: y + COLLISION_PAD,
  };
}

function bboxOverlaps(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
): boolean {
  return a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top;
}

function obstacleBBox(o: ObstacleRect) {
  return { left: o.x, right: o.x + o.w, top: o.y, bottom: o.y + o.h };
}

// ── Main placement function ──────────────────────────────────────────

export function placeEdgeLabels(
  inputs: EdgeLabelInput[],
  obstacles: ObstacleRect[] = [],
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const placedBoxes: { left: number; right: number; top: number; bottom: number }[] = [];
  const obstacleBBoxes = obstacles.map(obstacleBBox);

  // Sort by Y then X for deterministic top-to-bottom, left-to-right ordering
  const sorted = [...inputs].sort((a, b) => a.anchor.y - b.anchor.y || a.anchor.x - b.anchor.x);

  for (const input of sorted) {
    const { anchor, normal, tangent } = input;
    // Grown a little: letters reach below the baseline, and touching counts.
    const own = input.obstacles
      ? [...obstacleBBoxes, ...input.obstacles.map(o => obstacleBBox({ x: o.x - 1, y: o.y - 3, w: o.w + 2, h: o.h + 4 }))]
      : obstacleBBoxes;

    let w = labelWidth(input.text);
    let h = LABEL_H;
    let lines = [input.text];
    let bestX = anchor.x;
    let bestY = anchor.y - 4; // default: slightly above the anchor
    let foundFree = false;

    // With boxes to avoid, a label that fits nowhere on one row is tried on two.
    const shapes = input.obstacles ? [[input.text], wrapLabel(input.text)] : [[input.text]];
    for (const rows of shapes) {
      const rowsW = Math.max(...rows.map(labelWidth));
      const rowsH = LABEL_H + (rows.length - 1) * ROW_STEP;

      // Try each candidate offset position, around the anchor first
      const tries = [{ anchor, tangent, normal }, ...(input.others ?? [])].flatMap(at =>
        CANDIDATES.map(([normalDist, tangentDist]) => {
          // Beside a vertical run the text reaches half its width towards the line.
          const beside = input.obstacles ? Math.abs(at.normal.x) * (rowsW / 2 - 8) : 0;
          const reach = normalDist + Math.sign(normalDist) * beside;
          return {
            at: at.anchor,
            cx: at.anchor.x + at.normal.x * reach + at.tangent.x * tangentDist,
            // `cy` is the bottom row's baseline; centre the block on the line's side.
            cy: at.anchor.y + at.normal.y * (reach + Math.sign(normalDist) * (rowsH - LABEL_H) / 2)
              + at.tangent.y * tangentDist + (input.obstacles ? (rowsH - LABEL_H) / 2 + 4 : -4),
            shift: beside + rowsH,
          };
        }));
      for (const { at, cx, cy, shift } of tries) {
        // Check: don't drift too far from the anchor
        const dist = Math.hypot(cx - at.x, cy - at.y);
        if (dist > MAX_OFFSET + 20 + (input.obstacles ? shift : 0)) continue;

        const box = labelBBox(cx, cy, rowsW, rowsH);
        if (placedBoxes.some(pb => bboxOverlaps(box, pb)) || own.some(ob => bboxOverlaps(box, ob))) continue;

        bestX = cx;
        bestY = cy;
        w = rowsW;
        h = rowsH;
        lines = rows;
        foundFree = true;
        break;
      }
      if (foundFree) break;
    }

    // No free place at all: better no label than one lying on a box.
    if (!foundFree && input.obstacles) {
      placed.push({ id: input.id, x: bestX, y: bestY, w: 0, h: 0, lines: [] });
      continue;
    }

    // If no candidate was free, use alternating lane pattern based on placement index
    if (!foundFree) {
      const laneIndex = placed.length;
      const laneSign = laneIndex % 2 === 0 ? -1 : 1;
      const laneDist = 12 + Math.floor(laneIndex / 2) * 16;
      bestX = anchor.x + normal.x * laneSign * laneDist + tangent.x * (laneIndex % 3) * 15;
      bestY = anchor.y + normal.y * laneSign * laneDist + tangent.y * (laneIndex % 3) * 15 - 4;
    }

    const result: PlacedLabel = { id: input.id, x: bestX, y: bestY, w, h, ...(input.obstacles ? { lines } : {}) };
    placed.push(result);
    placedBoxes.push(labelBBox(bestX, bestY, w, h));
  }

  return placed;
}

// ── Edge direction helpers (used by the caller) ──────────────────────

/** Compute tangent and normal vectors at a point on a polyline path */
export function pathDirectionAt(
  points: { x: number; y: number }[],
  t: number,
): { tangent: { x: number; y: number }; normal: { x: number; y: number } } {
  if (points.length < 2) return { tangent: { x: 1, y: 0 }, normal: { x: 0, y: -1 } };

  // Find the segment at fraction t of total length
  const cumLen = [0];
  for (let i = 1; i < points.length; i++) {
    cumLen.push(cumLen[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen === 0) return { tangent: { x: 1, y: 0 }, normal: { x: 0, y: -1 } };

  const targetLen = t * totalLen;
  let segIdx = 0;
  for (let i = 1; i < points.length; i++) {
    if (cumLen[i] >= targetLen) { segIdx = i - 1; break; }
    segIdx = i - 1;
  }

  const dx = points[segIdx + 1].x - points[segIdx].x;
  const dy = points[segIdx + 1].y - points[segIdx].y;
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len;
  const ty = dy / len;
  // Normal is perpendicular (rotated -90°: right-hand side of direction)
  return { tangent: { x: tx, y: ty }, normal: { x: -ty, y: tx } };
}

/** Compute tangent and normal for a straight line between two points */
export function lineDirection(
  src: { x: number; y: number },
  tgt: { x: number; y: number },
): { tangent: { x: number; y: number }; normal: { x: number; y: number } } {
  const dx = tgt.x - src.x;
  const dy = tgt.y - src.y;
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len;
  const ty = dy / len;
  return { tangent: { x: tx, y: ty }, normal: { x: -ty, y: tx } };
}

/** Compute tangent and normal for a quadratic bezier at parameter t */
export function bezierDirection(
  p0: { x: number; y: number },
  cp: { x: number; y: number },
  p2: { x: number; y: number },
  t: number,
): { tangent: { x: number; y: number }; normal: { x: number; y: number } } {
  // Derivative of quadratic bezier: B'(t) = 2(1-t)(cp-p0) + 2t(p2-cp)
  const u = 1 - t;
  const dx = 2 * u * (cp.x - p0.x) + 2 * t * (p2.x - cp.x);
  const dy = 2 * u * (cp.y - p0.y) + 2 * t * (p2.y - cp.y);
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len;
  const ty = dy / len;
  return { tangent: { x: tx, y: ty }, normal: { x: -ty, y: tx } };
}

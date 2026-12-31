import type { BoardSnapshot, DiagramNode, Point, Rect } from '../types.js';
import type { LayoutQualityScore } from '../layout/types.js';
import { routeAllConnectors } from '../geometry/router.js';
import { buildMetroBusBlueprint } from '../geometry/busBundler.js';
import { resolveEdgeLabelPosition, type LabelBox } from '../utils/renderSvg.js';

function isContainerShape(shape: string): boolean {
  return shape === 'frame' || shape === 'swimlane';
}

function rectsOverlap(a: Rect, b: Rect, eps = 1): boolean {
  return (
    a.x + eps < b.x + b.w &&
    a.x + a.w > b.x + eps &&
    a.y + eps < b.y + b.h &&
    a.y + a.h > b.y + eps
  );
}

function rectContains(outer: Rect, inner: Rect, tol = 2): boolean {
  return (
    outer.x - tol <= inner.x &&
    outer.y - tol <= inner.y &&
    outer.x + outer.w + tol >= inner.x + inner.w &&
    outer.y + outer.h + tol >= inner.y + inner.h
  );
}

function isAncestor(
  potentialAncestorId: string,
  nodeId: string,
  parentMap: Map<string, string | undefined>,
): boolean {
  let cur = parentMap.get(nodeId);
  let guard = 0;
  while (cur && guard++ < 64) {
    if (cur === potentialAncestorId) return true;
    cur = parentMap.get(cur);
  }
  return false;
}

function cross2(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function distSq(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/**
 * Returns true if open line segments (a,b) and (c,d) strictly cross in their interior.
 */
function segmentsStrictlyCross(a: Point, b: Point, c: Point, d: Point): boolean {
  // Fast bounding-box rejection
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) - 0.5 ||
    Math.max(c.x, d.x) < Math.min(a.x, b.x) - 0.5 ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) - 0.5 ||
    Math.max(c.y, d.y) < Math.min(a.y, b.y) - 0.5
  ) {
    return false;
  }

  // Ignore shared or nearly identical endpoints
  const epsSq = 4; // 2px
  if (
    distSq(a, c) < epsSq ||
    distSq(a, d) < epsSq ||
    distSq(b, c) < epsSq ||
    distSq(b, d) < epsSq
  ) {
    return false;
  }

  const d1 = cross2(a, b, c);
  const d2 = cross2(a, b, d);
  const d3 = cross2(c, d, a);
  const d4 = cross2(c, d, b);

  const tol = 1e-3;
  return (
    ((d1 > tol && d2 < -tol) || (d1 < -tol && d2 > tol)) &&
    ((d3 > tol && d4 < -tol) || (d3 < -tol && d4 > tol))
  );
}

/**
 * Fast O(N) parent-frame containment check without running full connector routing or crossing enumeration.
 */
export function countContainmentViolations(snapshot: BoardSnapshot): number {
  const nodes = snapshot.diagramNodes ?? [];
  if (nodes.length <= 1) return 0;
  const nodesMap = new Map<string, DiagramNode>(nodes.map((n) => [n.id, n]));
  const containerIds = new Set<string>();
  for (const n of nodes) {
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) containerIds.add(n.parentId);
  }
  let violations = 0;
  for (const n of nodes) {
    if (!n.parentId || containerIds.has(n.id)) continue;
    const p = nodesMap.get(n.parentId);
    if (!p || !containerIds.has(p.id)) continue;
    if (!rectContains({ x: p.x, y: p.y, w: p.w, h: p.h }, { x: n.x, y: n.y, w: n.w, h: n.h }, 2)) {
      violations++;
    }
  }
  return violations;
}

/**
 * Finds all pairs of overlapping non-ancestor nodes.
 * Uses a 256px uniform spatial hash grid when `nodes.length > 48` for O(N) expected time.
 */
export function findNodeOverlaps(nodes: DiagramNode[]): Array<[DiagramNode, DiagramNode]> {
  const parentMap = new Map<string, string | undefined>();
  const containerIds = new Set<string>();
  for (const n of nodes) {
    parentMap.set(n.id, n.parentId);
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) containerIds.add(n.parentId);
  }

  const testPair = (a: DiagramNode, b: DiagramNode): boolean => {
    if (isAncestor(a.id, b.id, parentMap) || isAncestor(b.id, a.id, parentMap)) {
      return false;
    }
    const ra: Rect = { x: a.x, y: a.y, w: a.w, h: a.h };
    const rb: Rect = { x: b.x, y: b.y, w: b.w, h: b.h };
    if (!rectsOverlap(ra, rb, 1)) return false;
    if (containerIds.has(a.id) && !containerIds.has(b.id) && rectContains(ra, rb)) return false;
    if (containerIds.has(b.id) && !containerIds.has(a.id) && rectContains(rb, ra)) return false;
    return true;
  };

  const pairs: Array<[DiagramNode, DiagramNode]> = [];
  if (nodes.length <= 48) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        if (testPair(nodes[i], nodes[j])) pairs.push([nodes[i], nodes[j]]);
      }
    }
    return pairs;
  }

  const CELL = 256;
  const grid = new Map<number, number[]>();
  const seenPairs = new Set<number>();
  const nLen = nodes.length;
  const cellKey = (cx: number, cy: number) => ((cx + 32768) & 0xffff) * 65536 + ((cy + 32768) & 0xffff);

  for (let i = 0; i < nLen; i++) {
    const nd = nodes[i];
    const x0 = Math.floor(nd.x / CELL);
    const x1 = Math.floor((nd.x + nd.w) / CELL);
    const y0 = Math.floor(nd.y / CELL);
    const y1 = Math.floor((nd.y + nd.h) / CELL);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const ck = cellKey(cx, cy);
        let bucket = grid.get(ck);
        if (!bucket) {
          bucket = [];
          grid.set(ck, bucket);
        } else {
          for (let k = 0; k < bucket.length; k++) {
            const prevIdx = bucket[k];
            const pk = prevIdx * nLen + i;
            if (!seenPairs.has(pk)) {
              seenPairs.add(pk);
              if (testPair(nodes[prevIdx], nd)) {
                pairs.push([nodes[prevIdx], nd]);
              }
            }
          }
        }
        bucket.push(i);
      }
    }
  }
  return pairs;
}

/**
 * Computes exact geometric layout quality metrics and a composite 0–100 score.
 */
export function scoreDiagramLayout(snapshot: BoardSnapshot): LayoutQualityScore {
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];

  if (nodes.length === 0) {
    return {
      edgeCrossings: 0,
      nodeOverlaps: 0,
      labelOverlaps: 0,
      meanBends: 0,
      aspectRatio: 1,
      compactness: 1,
      overallScore: 100,
    };
  }

  const nodesMap = new Map<string, DiagramNode>(nodes.map((n) => [n.id, n]));
  const containerIds = new Set<string>();
  for (const n of nodes) {
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) containerIds.add(n.parentId);
  }

  // 1. Node overlaps & parent-containment violations
  const overlapPairs = findNodeOverlaps(nodes);
  const nodeOverlaps = overlapPairs.length;

  let containmentViolations = 0;
  for (const n of nodes) {
    if (!n.parentId || containerIds.has(n.id)) continue;
    const p = nodesMap.get(n.parentId);
    if (!p || !containerIds.has(p.id)) continue;
    if (!rectContains({ x: p.x, y: p.y, w: p.w, h: p.h }, { x: n.x, y: n.y, w: n.w, h: n.h }, 2)) {
      containmentViolations++;
    }
  }

  // 2. Route connectors (including Metro Bus Blueprint rails, matching actual SVG rendering!)
  const initialRouted = routeAllConnectors(connectors, nodes, nodesMap, false);
  const metro = buildMetroBusBlueprint(connectors, nodes, nodesMap, initialRouted, 'light', true);
  const routedAll = metro.routed;
  const routedList = connectors.map((c, idx) => ({
    conn: c,
    routed: routedAll[idx],
    subsumed: metro.railSubsumedIndices.has(idx),
  }));

  const leafNodes = nodes.filter((n) => !containerIds.has(n.id));
  const placedObstacles: LabelBox[] = leafNodes.map((n) => ({
    x: n.x - 4,
    y: n.y - 4,
    w: n.w + 8,
    h: n.h + 8,
  }));
  for (const n of nodes) {
    if (containerIds.has(n.id)) {
      const titleText = n.subtitle ? `${n.label} · ${n.subtitle}` : n.label;
      const pillW = Math.min(Math.max(92, Math.round(titleText.length * 7.0 + 36)), Math.max(92, n.w - 24));
      placedObstacles.push({ x: n.x + 10, y: n.y + 8, w: pillW + 8, h: 28 });
    }
  }

  let totalBends = 0;
  const edgeSegments: Array<{
    fromId?: string;
    toId?: string;
    isDashed: boolean;
    segs: Array<[Point, Point]>;
  }> = [];
  const labelBoxes: Rect[] = [];

  const segHitsLeafBox = (a: Point, b: Point, r: Rect): boolean => {
    const inset = 3;
    const rx = r.x + inset;
    const ry = r.y + inset;
    const rw = Math.max(1, r.w - inset * 2);
    const rh = Math.max(1, r.h - inset * 2);
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (maxX <= rx || minX >= rx + rw || maxY <= ry || minY >= ry + rh) return false;
    if (Math.abs(a.x - b.x) < 1) return a.x > rx && a.x < rx + rw && maxY > ry && minY < ry + rh;
    if (Math.abs(a.y - b.y) < 1) return a.y > ry && a.y < ry + rh && maxX > rx && minX < rx + rw;
    return true;
  };

  let edgeThroughNodeHits = 0;
  const CELL = 256;
  const cellKey = (cx: number, cy: number) => ((cx + 32768) & 0xffff) * 65536 + ((cy + 32768) & 0xffff);
  const useSpatialIndex = leafNodes.length > 48 || routedList.length > 64;
  const leafGrid = new Map<number, DiagramNode[]>();
  if (useSpatialIndex) {
    for (const nd of leafNodes) {
      const x0 = Math.floor(nd.x / CELL);
      const x1 = Math.floor((nd.x + nd.w) / CELL);
      const y0 = Math.floor(nd.y / CELL);
      const y1 = Math.floor((nd.y + nd.h) / CELL);
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const ck = cellKey(cx, cy);
          let b = leafGrid.get(ck);
          if (!b) {
            b = [];
            leafGrid.set(ck, b);
          }
          b.push(nd);
        }
      }
    }
  }

  for (const { conn, routed, subsumed } of routedList) {
    const pts = routed.points;
    totalBends += Math.max(0, pts.length - 2);

    const segs: Array<[Point, Point]> = [];
    for (let i = 0; i < pts.length - 1; i++) {
      segs.push([pts[i], pts[i + 1]]);
    }

    if (!useSpatialIndex) {
      for (const nd of leafNodes) {
        if (nd.id === conn.fromId || nd.id === conn.toId) continue;
        if (segs.some(([a, b]) => segHitsLeafBox(a, b, { x: nd.x, y: nd.y, w: nd.w, h: nd.h }))) {
          edgeThroughNodeHits++;
        }
      }
    } else {
      const hitLeafIds = new Set<string>();
      for (const [a, b] of segs) {
        const x0 = Math.floor(Math.min(a.x, b.x) / CELL);
        const x1 = Math.floor(Math.max(a.x, b.x) / CELL);
        const y0 = Math.floor(Math.min(a.y, b.y) / CELL);
        const y1 = Math.floor(Math.max(a.y, b.y) / CELL);
        // Guard extremely long diagonal spans (>40 cells) safely
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 120) {
          for (const nd of leafNodes) {
            if (nd.id === conn.fromId || nd.id === conn.toId || hitLeafIds.has(nd.id)) continue;
            if (segHitsLeafBox(a, b, { x: nd.x, y: nd.y, w: nd.w, h: nd.h })) hitLeafIds.add(nd.id);
          }
        } else {
          for (let cy = y0; cy <= y1; cy++) {
            for (let cx = x0; cx <= x1; cx++) {
              const bucket = leafGrid.get(cellKey(cx, cy));
              if (!bucket) continue;
              for (let k = 0; k < bucket.length; k++) {
                const nd = bucket[k];
                if (nd.id === conn.fromId || nd.id === conn.toId || hitLeafIds.has(nd.id)) continue;
                if (segHitsLeafBox(a, b, { x: nd.x, y: nd.y, w: nd.w, h: nd.h })) hitLeafIds.add(nd.id);
              }
            }
          }
        }
      }
      edgeThroughNodeHits += hitLeafIds.size;
    }

    const isDashed = conn.dash === 'dashed' || conn.dash === 'dotted';
    edgeSegments.push({ fromId: conn.fromId, toId: conn.toId, isDashed, segs });

    if (!subsumed && conn.label && conn.label.trim().length > 0) {
      const cleanLabel = conn.label.trim();
      const lw = Math.round(cleanLabel.length * 7.0 + 18);
      const lh = 21;
      const pos =
        routedList.length <= 240
          ? resolveEdgeLabelPosition(
              routed.labelPoint,
              routed.start,
              routed.end,
              lw,
              lh,
              placedObstacles,
              routed.labelCandidates,
            )
          : routed.labelPoint;
      labelBoxes.push({
        x: pos.x - lw / 2,
        y: pos.y - lh / 2,
        w: lw,
        h: lh,
      });
    }
  }

  // 3. Exact edge crossings (shared manifold joins sharing source or target are intentional buses, not crossings!)
  let edgeCrossings = 0;
  let weightedCrossings = 0;
  if (edgeSegments.length <= 64) {
    for (let i = 0; i < edgeSegments.length; i++) {
      const ei = edgeSegments[i];
      for (let j = i + 1; j < edgeSegments.length; j++) {
        const ej = edgeSegments[j];
        const sharedBusEndpoint =
          (ei.fromId && (ei.fromId === ej.fromId || ei.fromId === ej.toId)) ||
          (ei.toId && (ei.toId === ej.fromId || ei.toId === ej.toId));
        if (sharedBusEndpoint) continue;
        for (const [a, b] of ei.segs) {
          for (const [c, d] of ej.segs) {
            if (segmentsStrictlyCross(a, b, c, d)) {
              edgeCrossings++;
              weightedCrossings += ei.isDashed || ej.isDashed ? 0.42 : 1.0;
            }
          }
        }
      }
    }
  } else {
    // 1D X-Interval Sweep-Line over individual segments: O(S log S + k) exact crossing count
    interface FlatSeg {
      edgeIdx: number;
      a: Point;
      b: Point;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
    const flatSegs: FlatSeg[] = [];
    for (let ei = 0; ei < edgeSegments.length; ei++) {
      for (const [a, b] of edgeSegments[ei].segs) {
        flatSegs.push({
          edgeIdx: ei,
          a,
          b,
          minX: Math.min(a.x, b.x) - 0.5,
          maxX: Math.max(a.x, b.x) + 0.5,
          minY: Math.min(a.y, b.y) - 0.5,
          maxY: Math.max(a.y, b.y) + 0.5,
        });
      }
    }
    flatSegs.sort((u, v) => u.minX - v.minX);
    const MAX_EXACT_CROSSINGS = 50000;
    outerSweep: for (let i = 0; i < flatSegs.length; i++) {
      const si = flatSegs[i];
      const ei = edgeSegments[si.edgeIdx];
      for (let j = i + 1; j < flatSegs.length; j++) {
        const sj = flatSegs[j];
        if (sj.minX > si.maxX) break;
        if (si.edgeIdx === sj.edgeIdx) continue;
        if (sj.maxY < si.minY || sj.minY > si.maxY) continue;
        const ej = edgeSegments[sj.edgeIdx];
        const sharedBusEndpoint =
          (ei.fromId && (ei.fromId === ej.fromId || ei.fromId === ej.toId)) ||
          (ei.toId && (ei.toId === ej.fromId || ei.toId === ej.toId));
        if (sharedBusEndpoint) continue;
        if (segmentsStrictlyCross(si.a, si.b, sj.a, sj.b)) {
          edgeCrossings++;
          weightedCrossings += ei.isDashed || ej.isDashed ? 0.42 : 1.0;
          if (edgeCrossings >= MAX_EXACT_CROSSINGS) break outerSweep;
        }
      }
    }
  }

  // 4. Label overlaps (label-label + label-leafNode)
  let labelOverlaps = 0;
  if (!useSpatialIndex) {
    for (let i = 0; i < labelBoxes.length; i++) {
      const li = labelBoxes[i];
      for (let j = i + 1; j < labelBoxes.length; j++) {
        if (rectsOverlap(li, labelBoxes[j], 1)) {
          labelOverlaps++;
        }
      }
      for (const nd of leafNodes) {
        if (rectsOverlap(li, { x: nd.x, y: nd.y, w: nd.w, h: nd.h }, 2)) {
          labelOverlaps++;
        }
      }
    }
  } else {
    const lblSorted = [...labelBoxes].sort((a, b) => a.x - b.x);
    for (let i = 0; i < lblSorted.length; i++) {
      const li = lblSorted[i];
      for (let j = i + 1; j < lblSorted.length; j++) {
        if (lblSorted[j].x >= li.x + li.w) break;
        if (rectsOverlap(li, lblSorted[j], 1)) labelOverlaps++;
      }
      const x0 = Math.floor(li.x / CELL);
      const x1 = Math.floor((li.x + li.w) / CELL);
      const y0 = Math.floor(li.y / CELL);
      const y1 = Math.floor((li.y + li.h) / CELL);
      const hitLeaves = new Set<string>();
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const bucket = leafGrid.get(cellKey(cx, cy));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const nd = bucket[k];
            if (!hitLeaves.has(nd.id) && rectsOverlap(li, { x: nd.x, y: nd.y, w: nd.w, h: nd.h }, 2)) {
              hitLeaves.add(nd.id);
              labelOverlaps++;
            }
          }
        }
      }
    }
  }

  // 5. Mean bends
  const meanBends =
    routedList.length > 0 ? Math.round((totalBends / routedList.length) * 100) / 100 : 0;

  // 6. Bounding box, aspect ratio, compactness
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let totalLeafArea = 0;

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
    if (!containerIds.has(n.id)) {
      totalLeafArea += Math.max(1, n.w * n.h);
    }
  }
  if (totalLeafArea === 0) {
    for (const n of nodes) totalLeafArea += Math.max(1, n.w * n.h);
  }

  const bboxW = Math.max(1, maxX - minX);
  const bboxH = Math.max(1, maxY - minY);
  const aspectRatio = Math.round(Math.max(bboxW / bboxH, bboxH / bboxW) * 100) / 100;
  const bboxArea = bboxW * bboxH;
  const rawFill = totalLeafArea / bboxArea;
  // Target fill ~0.30-0.40 for crisp, readable diagrams with clean margins
  const compactness = Math.round(Math.min(1, rawFill / 0.32) * 1000) / 1000;

  // 7. Composite 0–100 score (penalizing node overlaps, containment violations, wire-through-box hits, crossings, and ribbon aspect ratios)
  const densityNorm = Math.max(1, Math.sqrt(Math.max(1, connectors.length) / 8));
  let score = 100;
  score -= Math.min(60, nodeOverlaps * 25);
  score -= Math.min(45, containmentViolations * 18);
  score -= Math.min(45, edgeThroughNodeHits * 15);
  score -= Math.min(35, (weightedCrossings / densityNorm) * 2.8);
  score -= Math.min(15, labelOverlaps * 2.5);
  score -= Math.min(10, Math.max(0, meanBends - 2.4) * 2.5);
  score -= Math.min(18, Math.max(0, aspectRatio - 2.8) * 3.8);
  score -= Math.min(8, Math.max(0, 0.22 - compactness) * 32);

  const overallScore = Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;

  return {
    edgeCrossings,
    nodeOverlaps,
    edgeThroughNodeHits,
    containmentViolations,
    labelOverlaps,
    meanBends,
    aspectRatio,
    compactness,
    overallScore,
  };
}

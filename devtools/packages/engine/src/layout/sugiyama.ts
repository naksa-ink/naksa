import type { Connector, DiagramNode } from '../types.js';
import type { LayoutConstraint, LayoutDirection, LayoutOptions } from './types.js';

interface DirectedEdge {
  u: string;
  v: string;
  priority?: number;
  labelWidth?: number;
}

interface BoxMetrics {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEFAULT_FRAME_PADDING = {
  top: 52,
  right: 28,
  bottom: 28,
  left: 28,
};

function isContainerShape(shape: string): boolean {
  return shape === 'frame' || shape === 'swimlane';
}

/**
 * Eades-Lin-Smyth greedy feedback arc set heuristic, enhanced so dashed feedback/callback edges
 * yield to solid primary-flow edges when breaking cycles.
 */
function breakCyclesGreedyFAS(nodeIds: string[], edges: DirectedEdge[]): DirectedEdge[] {
  if (nodeIds.length <= 1 || edges.length === 0) return edges;

  const remaining = new Set(nodeIds);
  const outWeight = new Map<string, Map<string, number>>();
  const inWeight = new Map<string, Map<string, number>>();
  for (const id of nodeIds) {
    outWeight.set(id, new Map());
    inWeight.set(id, new Map());
  }
  for (const e of edges) {
    if (e.u === e.v || !remaining.has(e.u) || !remaining.has(e.v)) continue;
    const w = (e.priority ?? 10) >= 10 ? 1.0 : 0.25;
    outWeight.get(e.u)!.set(e.v, Math.max(outWeight.get(e.u)!.get(e.v) ?? 0, w));
    inWeight.get(e.v)!.set(e.u, Math.max(inWeight.get(e.v)!.get(e.u) ?? 0, w));
  }

  const left: string[] = [];
  const right: string[] = [];

  const sumWeights = (m: Map<string, number> | undefined): number => {
    if (!m) return 0;
    let s = 0;
    for (const v of m.values()) s += v;
    return s;
  };

  const removeNode = (id: string) => {
    remaining.delete(id);
    for (const dst of outWeight.get(id)?.keys() ?? []) {
      inWeight.get(dst)?.delete(id);
    }
    for (const src of inWeight.get(id)?.keys() ?? []) {
      outWeight.get(src)?.delete(id);
    }
  };

  while (remaining.size > 0) {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const id of Array.from(remaining)) {
        if ((outWeight.get(id)?.size ?? 0) === 0) {
          right.push(id);
          removeNode(id);
          progressed = true;
        }
      }
      for (const id of Array.from(remaining)) {
        if ((inWeight.get(id)?.size ?? 0) === 0) {
          left.push(id);
          removeNode(id);
          progressed = true;
        }
      }
    }

    if (remaining.size === 0) break;

    // Prefer peeling nodes that have zero SOLID incoming edges first (true architectural sources)
    let bestId = '';
    let bestScore = -Infinity;
    for (const id of remaining) {
      const hasSolidIn = Array.from(inWeight.get(id)?.values() ?? []).some((w) => w >= 0.9);
      const sourceBonus = hasSolidIn ? 0 : 100;
      const score = sourceBonus + sumWeights(outWeight.get(id)) - sumWeights(inWeight.get(id));
      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    left.push(bestId);
    removeNode(bestId);
  }

  right.reverse();
  const order = [...left, ...right];
  const pos = new Map<string, number>();
  order.forEach((id, i) => pos.set(id, i));

  const seen = new Set<string>();
  const dagEdges: DirectedEdge[] = [];
  for (const e of edges) {
    if (e.u === e.v || !pos.has(e.u) || !pos.has(e.v)) continue;
    const pu = pos.get(e.u)!;
    const pv = pos.get(e.v)!;
    const nu = pu < pv ? e.u : e.v;
    const nv = pu < pv ? e.v : e.u;
    const key = `${nu}\0${nv}`;
    if (!seen.has(key)) {
      seen.add(key);
      dagEdges.push({ u: nu, v: nv, labelWidth: e.labelWidth });
    }
  }
  return dagEdges;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Single-level Sugiyama layout:
 * 1. Cycle breaking (greedy FAS)
 * 2. Longest-path layering + sameRank constraints + source compaction
 * 3. Dummy-node insertion + 6 barycenter/median crossing minimization sweeps
 * 4. Overlap-free coordinate assignment with cross-axis barycenter alignment
 */
function layoutLevelSugiyama(
  items: Array<{ id: string; w: number; h: number }>,
  edges: DirectedEdge[],
  direction: LayoutDirection,
  gapPrimary: number,
  gapCross: number,
  constraints: LayoutConstraint[],
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (items.length === 0) return result;
  if (items.length === 1) {
    result.set(items[0].id, { x: 0, y: 0 });
    return result;
  }

  const itemMap = new Map(items.map((it) => [it.id, it]));
  const nodeIds = items.map((it) => it.id);
  const dagEdges = breakCyclesGreedyFAS(nodeIds, edges);

  const outMap = new Map<string, string[]>();
  const inMap = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const id of nodeIds) {
    outMap.set(id, []);
    inMap.set(id, []);
    inDeg.set(id, 0);
  }
  for (const { u, v } of dagEdges) {
    outMap.get(u)!.push(v);
    inMap.get(v)!.push(u);
    inDeg.set(v, (inDeg.get(v) ?? 0) + 1);
  }

  // 2. Longest-path layering via Kahn topological order
  const rank = new Map<string, number>();
  const topo: string[] = [];
  const queue: string[] = [];
  for (const id of nodeIds) {
    if ((inDeg.get(id) ?? 0) === 0) {
      rank.set(id, 0);
      queue.push(id);
    }
  }
  while (queue.length > 0) {
    const u = queue.shift()!;
    topo.push(u);
    const ru = rank.get(u) ?? 0;
    for (const v of outMap.get(u) ?? []) {
      const nextR = ru + 1;
      if (nextR > (rank.get(v) ?? -1)) {
        rank.set(v, nextR);
      }
      const nd = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, nd);
      if (nd === 0) queue.push(v);
    }
  }
  for (const id of nodeIds) {
    if (!rank.has(id)) rank.set(id, 0);
  }

  // Apply sameRank constraints
  const lockedRankIds = new Set<string>();
  for (const c of constraints) {
    if (c.kind !== 'sameRank') continue;
    const members = c.nodeIds.filter((id) => itemMap.has(id));
    if (members.length < 2) continue;
    const maxR = Math.max(...members.map((id) => rank.get(id) ?? 0));
    for (const id of members) {
      rank.set(id, maxR);
      lockedRankIds.add(id);
    }
  }
  // Re-propagate forward after sameRank so no edge points backward
  for (const u of topo) {
    const ru = rank.get(u) ?? 0;
    for (const v of outMap.get(u) ?? []) {
      if (!lockedRankIds.has(v) && (rank.get(v) ?? 0) <= ru) {
        rank.set(v, ru + 1);
      }
    }
  }

  // Pull isolated source nodes closer to their first consumer
  for (const id of nodeIds) {
    if (lockedRankIds.has(id)) continue;
    if ((inMap.get(id)?.length ?? 0) === 0) {
      const succs = outMap.get(id) ?? [];
      if (succs.length > 0) {
        const minSuccRank = Math.min(...succs.map((s) => rank.get(s) ?? 0));
        if (minSuccRank > 1) {
          rank.set(id, minSuccRank - 1);
        }
      }
    }
  }

  // Normalize ranks to 0..maxRank
  const minR = Math.min(...nodeIds.map((id) => rank.get(id) ?? 0));
  let maxRank = 0;
  for (const id of nodeIds) {
    const nr = (rank.get(id) ?? 0) - minR;
    rank.set(id, nr);
    if (nr > maxRank) maxRank = nr;
  }

  // 3. Insert virtual dummy nodes for long edges & build layer lists
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const id of nodeIds) {
    layers[rank.get(id) ?? 0].push(id);
  }

  const adjPrev = new Map<string, string[]>();
  const adjNext = new Map<string, string[]>();
  for (const id of nodeIds) {
    adjPrev.set(id, []);
    adjNext.set(id, []);
  }

  let dummyCounter = 0;
  for (const { u, v } of dagEdges) {
    const ru = rank.get(u) ?? 0;
    const rv = rank.get(v) ?? 0;
    if (rv <= ru) continue;
    if (rv === ru + 1) {
      adjNext.get(u)!.push(v);
      adjPrev.get(v)!.push(u);
    } else {
      let prevId = u;
      for (let r = ru + 1; r < rv; r++) {
        const dummyId = `__dummy_${dummyCounter++}`;
        layers[r].push(dummyId);
        adjPrev.set(dummyId, [prevId]);
        adjNext.set(dummyId, []);
        adjNext.get(prevId)!.push(dummyId);
        prevId = dummyId;
      }
      adjNext.get(prevId)!.push(v);
      adjPrev.get(v)!.push(prevId);
    }
  }

  // 6 alternating barycenter + median crossing minimization sweeps
  const SWEEPS = 6;
  const orderMap = new Map<string, number>();
  const rebuildOrderMap = (layerIdx: number) => {
    const layer = layers[layerIdx];
    for (let i = 0; i < layer.length; i++) {
      orderMap.set(layer[i], i);
    }
  };
  for (let r = 0; r <= maxRank; r++) rebuildOrderMap(r);

  const sortLayerByNeighbors = (layerIdx: number, neighborMap: Map<string, string[]>) => {
    const layer = layers[layerIdx];
    if (layer.length <= 1) return;
    const metrics = new Map<string, { bary: number; med: number; orig: number }>();
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      const nbrs = neighborMap.get(id) ?? [];
      if (nbrs.length === 0) {
        metrics.set(id, { bary: i, med: i, orig: i });
      } else {
        const positions = nbrs.map((nid) => orderMap.get(nid) ?? i);
        const bary = positions.reduce((a, b) => a + b, 0) / positions.length;
        metrics.set(id, { bary, med: median(positions), orig: i });
      }
    }
    layer.sort((a, b) => {
      const ma = metrics.get(a)!;
      const mb = metrics.get(b)!;
      if (Math.abs(ma.bary - mb.bary) > 1e-4) return ma.bary - mb.bary;
      if (Math.abs(ma.med - mb.med) > 1e-4) return ma.med - mb.med;
      return ma.orig - mb.orig;
    });
    rebuildOrderMap(layerIdx);
  };

  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    if (sweep % 2 === 0) {
      for (let r = 1; r <= maxRank; r++) {
        sortLayerByNeighbors(r, adjPrev);
      }
    } else {
      for (let r = maxRank - 1; r >= 0; r--) {
        sortLayerByNeighbors(r, adjNext);
      }
    }
  }

  // Filter out dummy nodes
  const realLayers: string[][] = layers.map((layer) => layer.filter((id) => itemMap.has(id)));

  // Apply 'group' constraints (keep grouped nodes contiguous within a layer)
  for (const c of constraints) {
    if (c.kind !== 'group' || c.nodeIds.length < 2) continue;
    const groupSet = new Set(c.nodeIds);
    for (const layer of realLayers) {
      const inLayer = layer.filter((id) => groupSet.has(id));
      if (inLayer.length < 2) continue;
      const firstIdx = layer.findIndex((id) => groupSet.has(id));
      const others = layer.filter((id) => !groupSet.has(id));
      const next = [...others.slice(0, firstIdx), ...inLayer, ...others.slice(firstIdx)];
      layer.splice(0, layer.length, ...next);
    }
  }

  // Apply 'order' constraints within each layer
  for (const c of constraints) {
    if (c.kind !== 'order' || c.nodeIds.length < 2) continue;
    const orderIdx = new Map<string, number>();
    c.nodeIds.forEach((id, i) => orderIdx.set(id, i));
    for (const layer of realLayers) {
      const slots: number[] = [];
      const present: string[] = [];
      layer.forEach((id, idx) => {
        if (orderIdx.has(id)) {
          slots.push(idx);
          present.push(id);
        }
      });
      if (present.length < 2) continue;
      present.sort((a, b) => orderIdx.get(a)! - orderIdx.get(b)!);
      slots.forEach((slot, i) => {
        layer[slot] = present[i];
      });
    }
  }

  // 4. Coordinate assignment
  const primarySize = (id: string) => {
    const it = itemMap.get(id)!;
    return direction === 'LR' ? it.w : it.h;
  };
  const crossSize = (id: string) => {
    const it = itemMap.get(id)!;
    return direction === 'LR' ? it.h : it.w;
  };

  // Primary axis coordinates per rank (widening LR gap when an adjacent-rank edge has a wide label pill)
  const maxAdjLabelBetweenRank = new Map<number, number>();
  if (direction === 'LR') {
    for (const e of dagEdges) {
      if (!e.labelWidth) continue;
      const ru = rank.get(e.u) ?? 0;
      const rv = rank.get(e.v) ?? 0;
      if (rv === ru + 1) {
        maxAdjLabelBetweenRank.set(ru, Math.max(maxAdjLabelBetweenRank.get(ru) ?? 0, e.labelWidth));
      }
    }
  }

  const rankPrimaryStart: number[] = [];
  const rankPrimaryMax: number[] = [];
  let cursorP = 0;
  for (let r = 0; r <= maxRank; r++) {
    const layer = realLayers[r];
    if (layer.length === 0) {
      rankPrimaryStart.push(cursorP);
      rankPrimaryMax.push(0);
      continue;
    }
    const maxP = Math.max(...layer.map(primarySize));
    rankPrimaryStart.push(cursorP);
    rankPrimaryMax.push(maxP);
    const labelReq = maxAdjLabelBetweenRank.get(r) ?? 0;
    const effectiveGap = labelReq > 0 ? Math.max(gapPrimary, Math.min(126, labelReq + 18)) : gapPrimary;
    cursorP += maxP + effectiveGap;
  }

  // Initial cross-axis positions (centered per layer)
  const crossPos = new Map<string, number>();
  for (let r = 0; r <= maxRank; r++) {
    const layer = realLayers[r];
    if (layer.length === 0) continue;
    const totalC =
      layer.reduce((acc, id) => acc + crossSize(id), 0) +
      gapCross * Math.max(0, layer.length - 1);
    let cursorC = -totalC / 2;
    for (const id of layer) {
      crossPos.set(id, cursorC);
      cursorC += crossSize(id) + gapCross;
    }
  }

  // Cross-axis barycenter alignment (2 passes: forward + backward) with strict overlap resolution
  const packLayerAroundTargets = (layer: string[], targets: Map<string, number>) => {
    if (layer.length === 0) return;
    // Place each node at target (or current) then push down/up to preserve exact order and gapCross
    const pos = layer.map((id) => targets.get(id) ?? crossPos.get(id) ?? 0);
    // Forward pass: enforce minimum spacing
    for (let i = 1; i < layer.length; i++) {
      const minAllowed = pos[i - 1] + crossSize(layer[i - 1]) + gapCross;
      if (pos[i] < minAllowed) {
        pos[i] = minAllowed;
      }
    }
    // Backward pass: pull back toward target if space allows
    for (let i = layer.length - 2; i >= 0; i--) {
      const desired = targets.get(layer[i]) ?? pos[i];
      const maxAllowed = pos[i + 1] - crossSize(layer[i]) - gapCross;
      if (desired < pos[i]) {
        pos[i] = Math.min(maxAllowed, Math.max(desired, i > 0 ? pos[i - 1] + crossSize(layer[i - 1]) + gapCross : desired));
      }
    }
    for (let i = 0; i < layer.length; i++) {
      crossPos.set(layer[i], pos[i]);
    }
  };

  for (let pass = 0; pass < 2; pass++) {
    // Forward
    for (let r = 1; r <= maxRank; r++) {
      const layer = realLayers[r];
      const targets = new Map<string, number>();
      for (const id of layer) {
        const preds = (inMap.get(id) ?? []).filter((p) => crossPos.has(p));
        if (preds.length > 0) {
          const avgCenter =
            preds.reduce((acc, p) => acc + (crossPos.get(p)! + crossSize(p) / 2), 0) / preds.length;
          targets.set(id, avgCenter - crossSize(id) / 2);
        }
      }
      packLayerAroundTargets(layer, targets);
    }
    // Backward
    for (let r = maxRank - 1; r >= 0; r--) {
      const layer = realLayers[r];
      const targets = new Map<string, number>();
      for (const id of layer) {
        const succs = (outMap.get(id) ?? []).filter((s) => crossPos.has(s));
        if (succs.length > 0) {
          const avgCenter =
            succs.reduce((acc, s) => acc + (crossPos.get(s)! + crossSize(s) / 2), 0) / succs.length;
          targets.set(id, avgCenter - crossSize(id) / 2);
        }
      }
      packLayerAroundTargets(layer, targets);
    }
  }

  for (let r = 0; r <= maxRank; r++) {
    const layer = realLayers[r];
    const pStart = rankPrimaryStart[r];
    const pMax = rankPrimaryMax[r];
    for (const id of layer) {
      const pCoord = Math.round(pStart + (pMax - primarySize(id)) / 2);
      const cCoord = Math.round(crossPos.get(id) ?? 0);
      if (direction === 'LR') {
        result.set(id, { x: pCoord, y: cCoord });
      } else {
        result.set(id, { x: cCoord, y: pCoord });
      }
    }
  }

  return result;
}

/**
 * Resolves any pairwise overlaps among sibling boxes by pushing overlapping nodes apart along the shorter axis.
 */
function resolveSiblingOverlaps(
  boxes: Map<string, BoxMetrics>,
  ids: string[],
  pinnedIds: Set<string>,
  minGap = 24,
): void {
  for (let iter = 0; iter < 12; iter++) {
    let anyMoved = false;
    for (let i = 0; i < ids.length; i++) {
      const a = boxes.get(ids[i])!;
      for (let j = i + 1; j < ids.length; j++) {
        const b = boxes.get(ids[j])!;
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (overlapX > -1 && overlapY > -1) {
          anyMoved = true;
          const aPinned = pinnedIds.has(ids[i]);
          const bPinned = pinnedIds.has(ids[j]);
          if (overlapX < overlapY) {
            const shift = overlapX + minGap;
            const dir = a.x <= b.x ? 1 : -1;
            if (aPinned && !bPinned) {
              b.x += dir * shift;
            } else if (bPinned && !aPinned) {
              a.x -= dir * shift;
            } else {
              a.x -= dir * Math.ceil(shift / 2);
              b.x += dir * Math.floor(shift / 2);
            }
          } else {
            const shift = overlapY + minGap;
            const dir = a.y <= b.y ? 1 : -1;
            if (aPinned && !bPinned) {
              b.y += dir * shift;
            } else if (bPinned && !aPinned) {
              a.y -= dir * shift;
            } else {
              a.y -= dir * Math.ceil(shift / 2);
              b.y += dir * Math.floor(shift / 2);
            }
          }
        }
      }
    }
    if (!anyMoved) break;
  }
}

/**
 * Fits all ancestor containers tightly around their children after coordinate adjustments.
 */
function refitContainers(
  nodes: DiagramNode[],
  boxes: Map<string, BoxMetrics>,
  childrenMap: Map<string, string[]>,
  pad: { top: number; right: number; bottom: number; left: number },
): void {
  // Compute nesting depth so we fit deepest containers first
  const depth = new Map<string, number>();
  const getDepth = (id: string, parentMap: Map<string, string | undefined>): number => {
    if (depth.has(id)) return depth.get(id)!;
    const p = parentMap.get(id);
    const d = p ? 1 + getDepth(p, parentMap) : 0;
    depth.set(id, d);
    return d;
  };
  const parentMap = new Map<string, string | undefined>(nodes.map((n) => [n.id, n.parentId]));
  const containers = nodes
    .filter((n) => (childrenMap.get(n.id)?.length ?? 0) > 0)
    .sort((a, b) => getDepth(b.id, parentMap) - getDepth(a.id, parentMap));

  for (const c of containers) {
    const kids = childrenMap.get(c.id) ?? [];
    if (kids.length === 0) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const kid of kids) {
      const kb = boxes.get(kid)!;
      minX = Math.min(minX, kb.x);
      minY = Math.min(minY, kb.y);
      maxX = Math.max(maxX, kb.x + kb.w);
      maxY = Math.max(maxY, kb.y + kb.h);
    }
    boxes.set(c.id, {
      x: Math.round(minX - pad.left),
      y: Math.round(minY - pad.top),
      w: Math.round(maxX - minX + pad.left + pad.right),
      h: Math.round(maxY - minY + pad.top + pad.bottom),
    });
  }
}

/**
 * Upgraded Native Sugiyama + Compound Group/Boundary Layout.
 */
export function layoutSugiyama(
  nodes: DiagramNode[],
  connectors: Connector[],
  options: LayoutOptions = {},
): DiagramNode[] {
  if (nodes.length === 0) return nodes;

  const direction: LayoutDirection = options.direction ?? 'LR';
  const gapPrimary = options.gapPrimary ?? (direction === 'LR' ? 96 : 88);
  const gapCross = options.gapCross ?? (direction === 'LR' ? 48 : 56);
  const pad = options.framePadding ?? DEFAULT_FRAME_PADDING;
  const constraints = options.constraints ?? [];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // Build valid parent -> children hierarchy (cycle-safe)
  const validParent = new Map<string, string | undefined>();
  for (const n of nodes) {
    let p = n.parentId && nodeMap.has(n.parentId) && n.parentId !== n.id ? n.parentId : undefined;
    // Prevent parentId cycles
    const seen = new Set<string>([n.id]);
    let cur = p;
    while (cur) {
      if (seen.has(cur)) {
        p = undefined;
        break;
      }
      seen.add(cur);
      cur = nodeMap.get(cur)?.parentId;
    }
    validParent.set(n.id, p);
  }

  const childrenMap = new Map<string, string[]>();
  const rootIds: string[] = [];
  for (const n of nodes) {
    const p = validParent.get(n.id);
    if (p) {
      if (!childrenMap.has(p)) childrenMap.set(p, []);
      childrenMap.get(p)!.push(n.id);
    } else {
      rootIds.push(n.id);
    }
  }

  // Helper: map any node ID to its ancestor that is a direct member of `scopeSet`
  const liftToScope = (id: string, scopeSet: Set<string>): string | undefined => {
    let cur: string | undefined = id;
    let guard = 0;
    while (cur && guard++ < 64) {
      if (scopeSet.has(cur)) return cur;
      cur = validParent.get(cur);
    }
    return undefined;
  };

  // Bottom-up compound sizing & relative positioning
  const localPos = new Map<string, { x: number; y: number }>();
  const computedSize = new Map<string, { w: number; h: number }>();

  const layoutSubtree = (scopeIds: string[]): { w: number; h: number } => {
    // 1. Recursively layout child containers first so their sizes are exact
    for (const id of scopeIds) {
      const kids = childrenMap.get(id);
      if (kids && kids.length > 0) {
        const inner = layoutSubtree(kids);
        const node = nodeMap.get(id)!;
        const minLabelW = Math.max(180, node.label.length * 8.5 + 64);
        computedSize.set(id, {
          w: Math.max(minLabelW, inner.w + pad.left + pad.right),
          h: Math.max(110, inner.h + pad.top + pad.bottom),
        });
      } else {
        const node = nodeMap.get(id)!;
        computedSize.set(id, { w: node.w, h: node.h });
      }
    }

    // 2. Induce edges between siblings in this scope (preserving solid/dashed priority + label widths)
    const scopeSet = new Set(scopeIds);
    const edgeByKey = new Map<string, DirectedEdge>();
    for (const c of connectors) {
      if (!c.fromId || !c.toId) continue;
      const su = liftToScope(c.fromId, scopeSet);
      const sv = liftToScope(c.toId, scopeSet);
      if (!su || !sv || su === sv) continue;
      const isSolid = c.dash !== 'dashed' && c.dash !== 'dotted';
      const prio = isSolid ? 10 : 0;
      const lw = c.label && c.label.trim() ? Math.round(c.label.trim().length * 7.0 + 18) : undefined;
      const key = `${su}\0${sv}`;
      const existing = edgeByKey.get(key);
      if (!existing) {
        edgeByKey.set(key, { u: su, v: sv, priority: prio, labelWidth: lw });
      } else {
        existing.priority = Math.max(existing.priority ?? 0, prio);
        if (lw) existing.labelWidth = Math.max(existing.labelWidth ?? 0, lw);
      }
    }
    const inducedEdges = Array.from(edgeByKey.values());

    // Partition disconnected components so independent sub-architectures / singletons pack tightly
    // without leaving huge vertical voids when one component pulls toward downstream ranks.
    const undir = new Map<string, Set<string>>();
    for (const id of scopeIds) undir.set(id, new Set());
    for (const e of inducedEdges) {
      undir.get(e.u)?.add(e.v);
      undir.get(e.v)?.add(e.u);
    }
    const visitedComp = new Set<string>();
    const components: string[][] = [];
    for (const id of scopeIds) {
      if (visitedComp.has(id)) continue;
      const comp: string[] = [];
      const q = [id];
      visitedComp.add(id);
      while (q.length > 0) {
        const cur = q.shift()!;
        comp.push(cur);
        for (const nb of undir.get(cur) ?? []) {
          if (!visitedComp.has(nb)) {
            visitedComp.add(nb);
            q.push(nb);
          }
        }
      }
      components.push(comp);
    }

    const positions = new Map<string, { x: number; y: number }>();

    if (components.length <= 1) {
      const items = scopeIds.map((id) => ({
        id,
        w: computedSize.get(id)!.w,
        h: computedSize.get(id)!.h,
      }));
      const subPos = layoutLevelSugiyama(
        items,
        inducedEdges,
        direction,
        gapPrimary,
        gapCross,
        constraints,
      );
      for (const [k, v] of subPos) positions.set(k, v);
    } else {
      // Layout each connected component cleanly, then shelf-pack components with tight 56px spacing
      interface PackedComp {
        ids: string[];
        relPos: Map<string, { x: number; y: number }>;
        w: number;
        h: number;
      }
      const laidComps: PackedComp[] = components.map((compIds) => {
        const compSet = new Set(compIds);
        const compItems = compIds.map((id) => ({
          id,
          w: computedSize.get(id)!.w,
          h: computedSize.get(id)!.h,
        }));
        const compEdges = inducedEdges.filter((e) => compSet.has(e.u) && compSet.has(e.v));
        const rawPos = layoutLevelSugiyama(
          compItems,
          compEdges,
          direction,
          gapPrimary,
          gapCross,
          constraints,
        );
        let cMinX = Infinity;
        let cMinY = Infinity;
        let cMaxX = -Infinity;
        let cMaxY = -Infinity;
        for (const id of compIds) {
          const p = rawPos.get(id) ?? { x: 0, y: 0 };
          const sz = computedSize.get(id)!;
          cMinX = Math.min(cMinX, p.x);
          cMinY = Math.min(cMinY, p.y);
          cMaxX = Math.max(cMaxX, p.x + sz.w);
          cMaxY = Math.max(cMaxY, p.y + sz.h);
        }
        const relPos = new Map<string, { x: number; y: number }>();
        for (const id of compIds) {
          const p = rawPos.get(id) ?? { x: 0, y: 0 };
          relPos.set(id, { x: p.x - cMinX, y: p.y - cMinY });
        }
        return {
          ids: compIds,
          relPos,
          w: Math.max(1, cMaxX - cMinX),
          h: Math.max(1, cMaxY - cMinY),
        };
      });

      // Largest primary architecture components first, singletons grouped cleanly afterwards
      laidComps.sort((a, b) => b.ids.length - a.ids.length || b.w * b.h - a.w * a.h);

      const compGap = 56;
      const totalArea = laidComps.reduce((acc, c) => acc + (c.w + compGap) * (c.h + compGap), 0);
      const maxCompW = Math.max(...laidComps.map((c) => c.w));
      const targetShelfW = Math.max(maxCompW, Math.round(Math.sqrt(totalArea * 1.45)));

      let shelfX = 0;
      let shelfY = 0;
      let shelfRowH = 0;

      for (const comp of laidComps) {
        if (shelfX > 0 && shelfX + comp.w > targetShelfW) {
          shelfX = 0;
          shelfY += shelfRowH + compGap;
          shelfRowH = 0;
        }
        for (const id of comp.ids) {
          const rp = comp.relPos.get(id)!;
          positions.set(id, { x: shelfX + rp.x, y: shelfY + rp.y });
        }
        shelfX += comp.w + compGap;
        shelfRowH = Math.max(shelfRowH, comp.h);
      }
    }

    // Normalize relative bounding box to start at (0, 0)
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of scopeIds) {
      const p = positions.get(id) ?? { x: 0, y: 0 };
      const sz = computedSize.get(id)!;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + sz.w);
      maxY = Math.max(maxY, p.y + sz.h);
    }

    for (const id of scopeIds) {
      const p = positions.get(id) ?? { x: 0, y: 0 };
      localPos.set(id, { x: p.x - minX, y: p.y - minY });
    }

    return {
      w: Math.max(0, maxX - minX),
      h: Math.max(0, maxY - minY),
    };
  };

  layoutSubtree(rootIds);

  // Top-down absolute coordinate propagation
  const absBoxes = new Map<string, BoxMetrics>();
  const propagate = (id: string, offsetX: number, offsetY: number) => {
    const lp = localPos.get(id) ?? { x: 0, y: 0 };
    const sz = computedSize.get(id) ?? { w: nodeMap.get(id)!.w, h: nodeMap.get(id)!.h };
    const ax = Math.round(offsetX + lp.x);
    const ay = Math.round(offsetY + lp.y);
    absBoxes.set(id, { x: ax, y: ay, w: Math.round(sz.w), h: Math.round(sz.h) });
    const kids = childrenMap.get(id);
    if (kids && kids.length > 0) {
      for (const kid of kids) {
        propagate(kid, ax + pad.left, ay + pad.top);
      }
    }
  };

  for (const rid of rootIds) {
    propagate(rid, 0, 0);
  }

  // Apply post-layout constraints: align & pin
  const pinnedIds = new Set<string>();
  let constraintsTouched = false;

  for (const c of constraints) {
    if (c.kind === 'align' && c.nodeIds.length >= 2) {
      const valid = c.nodeIds.filter((id) => absBoxes.has(id));
      if (valid.length < 2) continue;
      constraintsTouched = true;
      if (c.axis === 'x') {
        const avgCx =
          valid.reduce((acc, id) => {
            const b = absBoxes.get(id)!;
            return acc + b.x + b.w / 2;
          }, 0) / valid.length;
        for (const id of valid) {
          const b = absBoxes.get(id)!;
          b.x = Math.round(avgCx - b.w / 2);
        }
      } else {
        const avgCy =
          valid.reduce((acc, id) => {
            const b = absBoxes.get(id)!;
            return acc + b.y + b.h / 2;
          }, 0) / valid.length;
        for (const id of valid) {
          const b = absBoxes.get(id)!;
          b.y = Math.round(avgCy - b.h / 2);
        }
      }
    }
  }

  for (const c of constraints) {
    if (c.kind === 'pin' && absBoxes.has(c.nodeId)) {
      const orig = nodeMap.get(c.nodeId)!;
      const b = absBoxes.get(c.nodeId)!;
      const targetX = c.x ?? orig.x;
      const targetY = c.y ?? orig.y;
      const dx = targetX - b.x;
      const dy = targetY - b.y;
      b.x = Math.round(targetX);
      b.y = Math.round(targetY);
      pinnedIds.add(c.nodeId);
      constraintsTouched = true;
      // Shift descendants if pinned node is a container
      const shiftDescendants = (pid: string) => {
        for (const kid of childrenMap.get(pid) ?? []) {
          const kb = absBoxes.get(kid)!;
          kb.x += Math.round(dx);
          kb.y += Math.round(dy);
          shiftDescendants(kid);
        }
      };
      shiftDescendants(c.nodeId);
    }
  }

  if (constraintsTouched) {
    // Resolve overlaps per sibling scope and refit containers
    for (const [, kids] of childrenMap) {
      resolveSiblingOverlaps(absBoxes, kids, pinnedIds, 24);
    }
    resolveSiblingOverlaps(absBoxes, rootIds, pinnedIds, 28);
    refitContainers(nodes, absBoxes, childrenMap, pad);
  }

  // Center entire diagram around (0, 0) unless a node is pinned
  if (pinnedIds.size === 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const b of absBoxes.values()) {
      minX = Math.min(minX, b.x);
      maxX = Math.max(maxX, b.x + b.w);
      minY = Math.min(minY, b.y);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const shiftX = -Math.round((minX + maxX) / 2);
    const shiftY = -Math.round((minY + maxY) / 2);
    for (const b of absBoxes.values()) {
      b.x += shiftX;
      b.y += shiftY;
    }
  }

  return nodes.map((n) => {
    const b = absBoxes.get(n.id);
    if (!b) return n;
    return { ...n, x: b.x, y: b.y, w: b.w, h: b.h };
  });
}

/**
 * Radial layout: BFS from `centerId` (or highest-degree node) into concentric rings
 * with automatic radius scaling to guarantee zero node overlaps.
 */
export function layoutRadial(
  nodes: DiagramNode[],
  connectors: Connector[],
  centerId?: string,
): DiagramNode[] {
  if (nodes.length === 0) return nodes;

  const containerIds = new Set<string>();
  const childrenMap = new Map<string, string[]>();
  for (const n of nodes) {
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) {
      containerIds.add(n.parentId);
      if (!childrenMap.has(n.parentId)) childrenMap.set(n.parentId, []);
      childrenMap.get(n.parentId)!.push(n.id);
    }
  }

  const leafNodes = nodes.filter((n) => !containerIds.has(n.id));
  if (leafNodes.length === 0) return nodes;

  const leafIds = new Set(leafNodes.map((n) => n.id));
  const adj = new Map<string, Set<string>>();
  for (const n of leafNodes) adj.set(n.id, new Set());
  for (const c of connectors) {
    if (!c.fromId || !c.toId || c.fromId === c.toId) continue;
    if (!leafIds.has(c.fromId) || !leafIds.has(c.toId)) continue;
    adj.get(c.fromId)!.add(c.toId);
    adj.get(c.toId)!.add(c.fromId);
  }

  let rootId = centerId && leafIds.has(centerId) ? centerId : leafNodes[0].id;
  if (!centerId || !leafIds.has(centerId)) {
    let bestDeg = -1;
    for (const n of leafNodes) {
      const deg = adj.get(n.id)?.size ?? 0;
      if (deg > bestDeg) {
        bestDeg = deg;
        rootId = n.id;
      }
    }
  }

  // BFS rings
  const ringOf = new Map<string, number>([[rootId, 0]]);
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const u = queue.shift()!;
    const r = ringOf.get(u)!;
    for (const v of adj.get(u) ?? []) {
      if (!ringOf.has(v)) {
        ringOf.set(v, r + 1);
        queue.push(v);
      }
    }
  }
  const maxConnectedRing = Math.max(0, ...ringOf.values());
  for (const n of leafNodes) {
    if (!ringOf.has(n.id)) ringOf.set(n.id, maxConnectedRing + 1);
  }

  const rings = new Map<number, DiagramNode[]>();
  for (const n of leafNodes) {
    const r = ringOf.get(n.id)!;
    if (!rings.has(r)) rings.set(r, []);
    rings.get(r)!.push(n);
  }

  const boxes = new Map<string, BoxMetrics>();
  for (const n of nodes) boxes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h });

  const sortedRings = Array.from(rings.keys()).sort((a, b) => a - b);
  let prevRadius = 0;

  for (const r of sortedRings) {
    const group = rings.get(r)!;
    if (r === 0) {
      const center = group[0];
      boxes.set(center.id, {
        x: Math.round(-center.w / 2),
        y: Math.round(-center.h / 2),
        w: center.w,
        h: center.h,
      });
      prevRadius = Math.hypot(center.w, center.h) / 2;
      continue;
    }

    const maxDiag = Math.max(...group.map((n) => Math.hypot(n.w, n.h)));
    const minRadiusFromCircumference = (group.length * (maxDiag + 32)) / (2 * Math.PI);
    const radius = Math.max(prevRadius + maxDiag * 0.85 + 72, minRadiusFromCircumference);
    prevRadius = radius;

    group.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / group.length - Math.PI / 2;
      const cx = Math.cos(angle) * radius;
      const cy = Math.sin(angle) * radius;
      boxes.set(n.id, {
        x: Math.round(cx - n.w / 2),
        y: Math.round(cy - n.h / 2),
        w: n.w,
        h: n.h,
      });
    });
  }

  resolveSiblingOverlaps(
    boxes,
    leafNodes.map((n) => n.id),
    new Set(),
    28,
  );
  refitContainers(nodes, boxes, childrenMap, DEFAULT_FRAME_PADDING);

  return nodes.map((n) => {
    const b = boxes.get(n.id)!;
    return { ...n, x: b.x, y: b.y, w: b.w, h: b.h };
  });
}

/**
 * Balanced Grid layout: arranges leaf nodes in a clean ceil(sqrt(N)) grid
 * with generous spacing and fits parent frames around children.
 */
export function layoutGrid(
  nodes: DiagramNode[],
  options: { cols?: number; gapX?: number; gapY?: number } = {},
): DiagramNode[] {
  if (nodes.length === 0) return nodes;

  const containerIds = new Set<string>();
  const childrenMap = new Map<string, string[]>();
  for (const n of nodes) {
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) {
      containerIds.add(n.parentId);
      if (!childrenMap.has(n.parentId)) childrenMap.set(n.parentId, []);
      childrenMap.get(n.parentId)!.push(n.id);
    }
  }

  const leafNodes = nodes.filter((n) => !containerIds.has(n.id));
  if (leafNodes.length === 0) return nodes;

  const cols = options.cols ?? Math.max(1, Math.ceil(Math.sqrt(leafNodes.length)));
  const gapX = options.gapX ?? 64;
  const gapY = options.gapY ?? 56;

  const rows = Math.ceil(leafNodes.length / cols);
  const colWidths = new Array<number>(cols).fill(0);
  const rowHeights = new Array<number>(rows).fill(0);

  leafNodes.forEach((n, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colWidths[c] = Math.max(colWidths[c], n.w);
    rowHeights[r] = Math.max(rowHeights[r], n.h);
  });

  const colX: number[] = [];
  let cx = 0;
  for (let c = 0; c < cols; c++) {
    colX.push(cx);
    cx += colWidths[c] + gapX;
  }

  const rowY: number[] = [];
  let ry = 0;
  for (let r = 0; r < rows; r++) {
    rowY.push(ry);
    ry += rowHeights[r] + gapY;
  }

  const boxes = new Map<string, BoxMetrics>();
  for (const n of nodes) boxes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h });

  const totalW = Math.max(0, cx - gapX);
  const totalH = Math.max(0, ry - gapY);
  const offX = -Math.round(totalW / 2);
  const offY = -Math.round(totalH / 2);

  leafNodes.forEach((n, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    boxes.set(n.id, {
      x: Math.round(offX + colX[c] + (colWidths[c] - n.w) / 2),
      y: Math.round(offY + rowY[r] + (rowHeights[r] - n.h) / 2),
      w: n.w,
      h: n.h,
    });
  });

  refitContainers(nodes, boxes, childrenMap, DEFAULT_FRAME_PADDING);

  return nodes.map((n) => {
    const b = boxes.get(n.id)!;
    return { ...n, x: b.x, y: b.y, w: b.w, h: b.h };
  });
}

/**
 * Sequence layout: arranges participants left-to-right in interaction order along a clean header row.
 */
export function layoutSequence(
  nodes: DiagramNode[],
  connectors: Connector[],
): DiagramNode[] {
  if (nodes.length === 0) return nodes;

  const containerIds = new Set<string>();
  const childrenMap = new Map<string, string[]>();
  for (const n of nodes) {
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) {
      containerIds.add(n.parentId);
      if (!childrenMap.has(n.parentId)) childrenMap.set(n.parentId, []);
      childrenMap.get(n.parentId)!.push(n.id);
    }
  }

  const participants = nodes.filter((n) => !containerIds.has(n.id));
  if (participants.length === 0) return nodes;

  // Order participants by first appearance in connectors (sender before receiver)
  const order: string[] = [];
  const seen = new Set<string>();
  const partSet = new Set(participants.map((p) => p.id));
  for (const c of connectors) {
    if (c.fromId && partSet.has(c.fromId) && !seen.has(c.fromId)) {
      seen.add(c.fromId);
      order.push(c.fromId);
    }
    if (c.toId && partSet.has(c.toId) && !seen.has(c.toId)) {
      seen.add(c.toId);
      order.push(c.toId);
    }
  }
  for (const p of participants) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      order.push(p.id);
    }
  }

  const gapX = 72;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const totalW =
    order.reduce((acc, id) => acc + nodeMap.get(id)!.w, 0) +
    gapX * Math.max(0, order.length - 1);

  const boxes = new Map<string, BoxMetrics>();
  for (const n of nodes) boxes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h });

  let cursorX = -Math.round(totalW / 2);
  for (const id of order) {
    const n = nodeMap.get(id)!;
    boxes.set(id, {
      x: Math.round(cursorX),
      y: Math.round(-n.h / 2),
      w: n.w,
      h: n.h,
    });
    cursorX += n.w + gapX;
  }

  refitContainers(nodes, boxes, childrenMap, DEFAULT_FRAME_PADDING);

  return nodes.map((n) => {
    const b = boxes.get(n.id)!;
    return { ...n, x: b.x, y: b.y, w: b.w, h: b.h };
  });
}

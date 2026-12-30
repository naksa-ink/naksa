import ELKModule, { type ELK as ElkInstance, type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { BoardSnapshot, DiagramNode } from '../types.js';
import type { LayoutDirection, LayoutOptions } from './types.js';

const DEFAULT_FRAME_PADDING = {
  top: 58,
  right: 32,
  bottom: 30,
  left: 32,
};

let elkSingleton: ElkInstance | null = null;

function getElk(): ElkInstance {
  if (!elkSingleton) {
    const Ctor = ((ELKModule as unknown as { default?: new () => ElkInstance }).default ??
      (ELKModule as unknown as new () => ElkInstance));
    elkSingleton = new Ctor();
  }
  return elkSingleton;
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

/**
 * Runs ELK hierarchical/compound layered layout on a BoardSnapshot.
 * Pure Node ESM via `elkjs/lib/elk.bundled.js` with zero DOM globals.
 */
export async function layoutWithElk(
  snapshot: BoardSnapshot,
  options: LayoutOptions = {},
): Promise<BoardSnapshot> {
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  if (nodes.length === 0) return snapshot;

  const direction: LayoutDirection = options.direction ?? 'LR';
  const gapPrimary = options.gapPrimary ?? (direction === 'LR' ? 68 : 64);
  const gapCross = options.gapCross ?? (direction === 'LR' ? 36 : 42);
  const pad = options.framePadding ?? DEFAULT_FRAME_PADDING;
  const constraints = options.constraints ?? [];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const nodeOrder = new Map<string, number>();
  nodes.forEach((n, idx) => nodeOrder.set(n.id, idx));

  // Build cycle-safe parent map
  const validParent = new Map<string, string | undefined>();
  for (const n of nodes) {
    let p = n.parentId && nodeMap.has(n.parentId) && n.parentId !== n.id ? n.parentId : undefined;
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

  const paddingStr = `[top=${pad.top},left=${pad.left},bottom=${pad.bottom},right=${pad.right}]`;

  const useCompactBentoRacks = direction === 'LR' && nodes.length >= 16;

  const getInteractiveCoords = (nd: DiagramNode): { x?: number; y?: number } => {
    if (!options.interactive) return {};
    const pId = validParent.get(nd.id);
    const parentNode = pId ? nodeMap.get(pId) : undefined;
    if (parentNode) {
      return {
        x: Math.round(nd.x - parentNode.x),
        y: Math.round(nd.y - parentNode.y),
      };
    }
    return { x: Math.round(nd.x), y: Math.round(nd.y) };
  };

  const buildElkNode = (id: string): ElkNode => {
    const nd = nodeMap.get(id)!;
    const kids = childrenMap.get(id);
    if (kids && kids.length > 0) {
      const rackVertical = useCompactBentoRacks && kids.length >= 3;
      return {
        id: nd.id,
        width: Math.max(nd.w, 200),
        height: Math.max(nd.h, 120),
        ...getInteractiveCoords(nd),
        layoutOptions: {
          'elk.padding': paddingStr,
          'elk.direction': rackVertical ? 'DOWN' : direction === 'TB' ? 'DOWN' : 'RIGHT',
          'elk.spacing.nodeNode': String(rackVertical ? Math.max(22, gapCross - 8) : gapCross),
          'elk.layered.spacing.nodeNodeBetweenLayers': String(
            rackVertical ? Math.max(30, Math.round(gapPrimary * 0.56)) : gapPrimary,
          ),
          ...(options.interactive
            ? {
                'elk.layered.crossingMinimization.semiInteractive': 'true',
                'elk.layered.cycleBreaking.strategy': 'INTERACTIVE',
              }
            : {}),
          'elk.aspectRatio': rackVertical ? '0.92' : '1.4',
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': `(${Math.max(200, Math.round(nd.label.length * 8.2 + 72))},116)`,
        },
        children: kids.map(buildElkNode),
      };
    }
    return {
      id: nd.id,
      width: Math.max(40, nd.w),
      height: Math.max(32, nd.h),
      ...getInteractiveCoords(nd),
    };
  };

  const topContainerOf = (id: string): string => {
    let cur = id;
    let guard = 0;
    while (validParent.get(cur) && guard++ < 32) {
      cur = validParent.get(cur)!;
    }
    return cur;
  };

  const canReach = (src: string, dst: string, adj: Map<string, Set<string>>): boolean => {
    if (src === dst) return true;
    const visited = new Set<string>([src]);
    const stack = [src];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      const nexts = adj.get(cur);
      if (!nexts) continue;
      for (const nxt of nexts) {
        if (nxt === dst) return true;
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
    return false;
  };

  const addAdj = (u: string, v: string, adj: Map<string, Set<string>>) => {
    if (u === v) return;
    if (!adj.has(u)) adj.set(u, new Set());
    adj.get(u)!.add(v);
  };

  // Prioritize solid forward-declared edges over dashed/callback back-edges so cyclic
  // webhooks or feedback loops never invert the architectural top-to-bottom / left-to-right flow.
  const rawCandidates: Array<{
    id: string;
    u: string;
    v: string;
    label?: string;
    priority: number;
    idx: number;
  }> = [];
  for (let i = 0; i < connectors.length; i++) {
    const c = connectors[i];
    if (!c.fromId || !c.toId || c.fromId === c.toId) continue;
    if (!nodeMap.has(c.fromId) || !nodeMap.has(c.toId)) continue;
    if (
      isAncestor(c.fromId, c.toId, validParent) ||
      isAncestor(c.toId, c.fromId, validParent)
    ) {
      continue;
    }
    const isSolid = c.dash !== 'dashed' && c.dash !== 'dotted';
    const topU = topContainerOf(c.fromId);
    const topV = topContainerOf(c.toId);
    const isForward =
      topU !== topV
        ? (nodeOrder.get(topU) ?? 0) < (nodeOrder.get(topV) ?? 0)
        : (nodeOrder.get(c.fromId) ?? 0) < (nodeOrder.get(c.toId) ?? 0);
    const priority = (isSolid ? 10 : 0) + (isForward ? 5 : 0);
    rawCandidates.push({
      id: c.id || `e_${i}`,
      u: c.fromId,
      v: c.toId,
      ...(c.label && c.label.trim() ? { label: c.label.trim() } : {}),
      priority,
      idx: i,
    });
  }

  const orderedForDag = [...rawCandidates].sort(
    (a, b) => b.priority - a.priority || a.idx - b.idx,
  );
  const nodeAdj = new Map<string, Set<string>>();
  const topGroupAdj = new Map<string, Set<string>>();
  const acceptedDirByIdx = new Map<number, { src: string; dst: string } | null>();

  for (const cand of orderedForDag) {
    const topU = topContainerOf(cand.u);
    const topV = topContainerOf(cand.v);
    const createsCycle =
      canReach(cand.v, cand.u, nodeAdj) ||
      (topU !== topV && canReach(topV, topU, topGroupAdj));

    if (!createsCycle) {
      addAdj(cand.u, cand.v, nodeAdj);
      if (topU !== topV) addAdj(topU, topV, topGroupAdj);
      acceptedDirByIdx.set(cand.idx, { src: cand.u, dst: cand.v });
    } else {
      // Feedback / callback edge: orient downstream for rank placement if safe, otherwise omit from rank DAG
      const revCreatesCycle =
        canReach(cand.u, cand.v, nodeAdj) ||
        (topU !== topV && canReach(topU, topV, topGroupAdj));
      if (!revCreatesCycle) {
        addAdj(cand.v, cand.u, nodeAdj);
        if (topU !== topV) addAdj(topV, topU, topGroupAdj);
        acceptedDirByIdx.set(cand.idx, { src: cand.v, dst: cand.u });
      } else {
        acceptedDirByIdx.set(cand.idx, null);
      }
    }
  }

  // Build ELK edges in original declaration order using cycle-safe layout orientation
  // (omit ELK edge label dummy boxes so ELK keeps layers compact and aligned; our SVG router
  // resolves edge label positions post-routing with 0 overlaps).
  const elkEdges: ElkExtendedEdge[] = [];
  const seenPairs = new Set<string>();
  for (const cand of rawCandidates) {
    const dir = acceptedDirByIdx.get(cand.idx);
    if (!dir) continue;
    const pairKey = `${dir.src}\0${dir.dst}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    elkEdges.push({
      id: cand.id,
      sources: [dir.src],
      targets: [dir.dst],
    });
  }

  const elkGraph: ElkNode = {
    id: '__root__',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction === 'TB' ? 'DOWN' : 'RIGHT',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      ...(options.interactive
        ? {
            'elk.layered.crossingMinimization.semiInteractive': 'true',
            'elk.layered.cycleBreaking.strategy': 'INTERACTIVE',
          }
        : {
            'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
          }),
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': String(gapCross),
      'elk.spacing.edgeLabel': '8',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(gapPrimary),
      'elk.spacing.componentComponent': '56',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.aspectRatio': direction === 'LR' ? '1.65' : '1.35',
    },
    children: rootIds.map(buildElkNode),
    edges: elkEdges,
  };

  const elk = getElk();
  const laidOut = await elk.layout(elkGraph);

  // Extract absolute coordinates from ELK tree
  const absBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  const walk = (el: ElkNode, offX: number, offY: number) => {
    const ax = offX + (el.x ?? 0);
    const ay = offY + (el.y ?? 0);
    if (el.id !== '__root__') {
      const orig = nodeMap.get(el.id);
      absBoxes.set(el.id, {
        x: Math.round(ax),
        y: Math.round(ay),
        w: Math.round(el.width ?? orig?.w ?? 160),
        h: Math.round(el.height ?? orig?.h ?? 64),
      });
    }
    for (const child of el.children ?? []) {
      walk(child, el.id === '__root__' ? 0 : ax, el.id === '__root__' ? 0 : ay);
    }
  };
  walk(laidOut, 0, 0);

  // Apply pin & align constraints if present
  let hasPin = false;
  for (const c of constraints) {
    if (c.kind === 'align' && c.nodeIds.length >= 2) {
      const valid = c.nodeIds.filter((id) => absBoxes.has(id));
      if (valid.length < 2) continue;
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
      hasPin = true;
      const orig = nodeMap.get(c.nodeId)!;
      const b = absBoxes.get(c.nodeId)!;
      b.x = Math.round(c.x ?? orig.x);
      b.y = Math.round(c.y ?? orig.y);
    }
  }

  // Center around (0, 0) when no pin constraints
  if (!hasPin && absBoxes.size > 0) {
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

  const nextNodes: DiagramNode[] = nodes.map((n) => {
    const b = absBoxes.get(n.id);
    if (!b) return n;
    return { ...n, x: b.x, y: b.y, w: b.w, h: b.h };
  });

  return {
    ...snapshot,
    diagramNodes: nextNodes,
  };
}

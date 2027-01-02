import ELKModule, { type ELK as ElkInstance, type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { BoardSnapshot, Connector, DiagramNode, Point, Rect } from '../types.js';
import type { LayoutDirection, LayoutOptions } from './types.js';
import { classifyConnectorPlane } from '../geometry/busBundler.js';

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

  const populatedContainers = Array.from(childrenMap.values()).filter((k) => k.length >= 1).length;
  const multiChildContainers = Array.from(childrenMap.values()).filter((k) => k.length >= 2).length;
  const totalLeafCount = Math.max(1, nodes.length - childrenMap.size);
  // Stack container children vertically (`DOWN`) as architectural strata columns when the diagram has
  // >= 2 sibling containers (`Edge -> Core -> Data`, recovered code layers, or multi-VPC column grids)
  // while letting single dominant namespaces (`sock-shop` with 18 pods, `online-boutique` with 12 pods)
  // flow in 2D `RIGHT` (`LR`) inside their container.
  const useCompactBentoRacks =
    direction === 'LR' && (populatedContainers >= 2 || multiChildContainers >= 2);
  const effectiveGapPrimary =
    options.gapPrimary ?? (direction === 'LR' ? (connectors.length >= 24 ? 84 : 68) : 64);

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
      const rackVertical =
        useCompactBentoRacks &&
        kids.length >= 2 &&
        kids.length <= 8 &&
        kids.length <= Math.max(3, Math.ceil(totalLeafCount * 0.72));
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
            rackVertical ? Math.max(30, Math.round(effectiveGapPrimary * 0.56)) : effectiveGapPrimary,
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
    const srcShape = nodeMap.get(c.fromId)?.shape;
    const dstShape = nodeMap.get(c.toId)?.shape;
    const isFromEntryOrGateway = srcShape === 'c4_person' || srcShape === 'sw_gateway';
    const isToEntryOrGateway = dstShape === 'c4_person' || dstShape === 'sw_gateway';
    const topU = topContainerOf(c.fromId);
    const topV = topContainerOf(c.toId);
    const isForward =
      topU !== topV
        ? (nodeOrder.get(topU) ?? 0) < (nodeOrder.get(topV) ?? 0)
        : (nodeOrder.get(c.fromId) ?? 0) < (nodeOrder.get(c.toId) ?? 0);
    const priority =
      (isSolid ? 10 : 0) +
      (isFromEntryOrGateway ? 9 : 0) -
      (isToEntryOrGateway ? 6 : 0) +
      (isForward ? 5 : 0);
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

  if (orderedForDag.length <= 300) {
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
  } else {
    // O(E) declaration-order orientation for large graphs (>300 edges); ELK's built-in GREEDY cycle breaker handles remaining cycles
    for (const cand of orderedForDag) {
      acceptedDirByIdx.set(cand.idx, { src: cand.u, dst: cand.v });
    }
  }

  // Build ELK edges in original declaration order using cycle-safe layout orientation.
  // Give every connector its own distinct ELK edge (even antiparallel A->B / B->A pairs) so ELK's
  // simultaneous orthogonal channel router separates parallel and antiparallel wires cleanly by 12px.
  const elkEdges: ElkExtendedEdge[] = [];
  const edgeMetaByElkId = new Map<string, { connectorIndices: number[]; srcId: string; dstId: string }>();

  for (const cand of rawCandidates) {
    const dir = acceptedDirByIdx.get(cand.idx);
    if (!dir) continue;
    const origConn = connectors[cand.idx];
    const plane = classifyConnectorPlane(origConn, nodeMap);
    const isCrossCuttingTelemOrFlag =
      plane === 'telemetry' ||
      /\b(otel[-_ ]?collector|flagd\b|log[-_ ]?server)\b/i.test(
        `${nodeMap.get(dir.dst)?.id ?? ''} ${nodeMap.get(dir.dst)?.label ?? ''}`,
      );
    const elkEdgeId = `ee_${cand.idx}`;
    edgeMetaByElkId.set(elkEdgeId, {
      connectorIndices: [cand.idx],
      srcId: dir.src,
      dstId: dir.dst,
    });
    const cleanLbl = (origConn.label ?? '').trim();
    const elkLabels = cleanLbl
      ? [
          {
            text: cleanLbl,
            width: Math.min(184, Math.max(48, Math.round(cleanLbl.length * 7.0 + 28))),
            height: 24,
            layoutOptions: {
              'elk.edgeLabels.placement': 'CENTER',
            },
          },
        ]
      : undefined;
    elkEdges.push({
      id: elkEdgeId,
      sources: [dir.src],
      targets: [dir.dst],
      ...(elkLabels ? { labels: elkLabels } : {}),
      layoutOptions: isCrossCuttingTelemOrFlag
        ? {
            'elk.layered.priority.direction': '1',
            'elk.layered.priority.shortness': '1',
          }
        : {
            'elk.layered.priority.direction': '10',
            'elk.layered.priority.shortness': '6',
          },
    });
  }

  const layeringStrategy = options.elkLayering ?? 'NETWORK_SIMPLEX';
  const coffmanBound = Math.max(5, Math.round(Math.sqrt(Math.max(9, totalLeafCount) * 1.15)));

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
            'elk.layered.thoroughness':
              connectors.length > 900
                ? '4'
                : connectors.length > 350
                  ? '10'
                  : connectors.length > 140
                    ? '28'
                    : connectors.length >= 30
                      ? '120'
                      : '64',
            'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
            'elk.layered.cycleBreaking.strategy': 'GREEDY',
            'elk.layered.layering.strategy': layeringStrategy,
            ...(layeringStrategy === 'COFFMAN_GRAHAM'
              ? { 'elk.layered.coffmanGraham.layerBound': String(coffmanBound) }
              : {}),
          }),
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': String(gapCross),
      'elk.spacing.edgeNode': '18',
      'elk.spacing.edgeEdge': '12',
      'elk.spacing.edgeLabel': '10',
      'elk.edgeLabels.inline': 'true',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(effectiveGapPrimary),
      'elk.layered.spacing.edgeNodeBetweenLayers': '20',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
      'elk.spacing.componentComponent': '56',
      'elk.layered.nodePlacement.strategy': options.interactive ? 'NETWORK_SIMPLEX' : 'BRANDES_KOEPF',
      'elk.aspectRatio': direction === 'LR' ? '1.65' : '1.35',
    },
    children: rootIds.map(buildElkNode),
    edges: elkEdges,
  };

  const elk = getElk();
  const laidOut = await elk.layout(elkGraph);

  // Extract absolute coordinates AND nested ELK edge sections from ELK tree
  const absBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  const rawSectionsByElkEdgeId = new Map<
    string,
    { rawPts: Point[]; walkOffset: Point; containingNodeId?: string }
  >();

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
    const childOffX = el.id === '__root__' ? 0 : ax;
    const childOffY = el.id === '__root__' ? 0 : ay;
    for (const edge of el.edges ?? []) {
      const sec = edge.sections?.[0];
      if (!sec || !sec.startPoint || !sec.endPoint) continue;
      const pts: Point[] = [
        sec.startPoint,
        ...(sec.bendPoints ?? []),
        sec.endPoint,
      ];
      const containingId = (edge as unknown as { containingNode?: string }).containingNode;
      rawSectionsByElkEdgeId.set(edge.id, {
        rawPts: pts,
        walkOffset: { x: childOffX, y: childOffY },
        containingNodeId: containingId,
      });
    }
    for (const child of el.children ?? []) {
      walk(child, childOffX, childOffY);
    }
  };
  walk(laidOut, 0, 0);

  // Tighten excess dead bottom/right whitespace that ELK's INCLUDE_CHILDREN layered solver
  // occasionally adds to parallel leaf containers (bottom-up so nested containers stay valid).
  const tightenContainer = (id: string) => {
    const kids = childrenMap.get(id);
    if (!kids || kids.length === 0) return;
    for (const kid of kids) tightenContainer(kid);
    const box = absBoxes.get(id);
    if (!box) return;
    let maxChildRight = -Infinity;
    let maxChildBottom = -Infinity;
    for (const kid of kids) {
      const kb = absBoxes.get(kid);
      if (!kb) continue;
      maxChildRight = Math.max(maxChildRight, kb.x + kb.w);
      maxChildBottom = Math.max(maxChildBottom, kb.y + kb.h);
    }
    if (!Number.isFinite(maxChildRight) || !Number.isFinite(maxChildBottom)) return;
    const nd = nodeMap.get(id);
    const minHeaderW = Math.max(200, Math.round((nd?.label.length ?? 12) * 8.2 + 72));
    const desiredW = Math.max(minHeaderW, Math.round(maxChildRight - box.x + pad.right));
    const desiredH = Math.max(116, Math.round(maxChildBottom - box.y + pad.bottom));
    if (box.h - desiredH > 24) {
      box.h = desiredH;
    }
    if (box.w - desiredW > 48) {
      box.w = desiredW;
    }
  };
  for (const rid of rootIds) tightenContainer(rid);

  const distPointToBoxBorder = (p: Point, b: Rect): number => {
    const clampedX = Math.max(b.x, Math.min(b.x + b.w, p.x));
    const clampedY = Math.min(b.y + b.h, Math.max(b.y, p.y));
    const outsideDist = Math.hypot(p.x - clampedX, p.y - clampedY);
    if (outsideDist > 0.5) return outsideDist;
    return Math.min(
      Math.abs(p.x - b.x),
      Math.abs(p.x - (b.x + b.w)),
      Math.abs(p.y - b.y),
      Math.abs(p.y - (b.y + b.h)),
    );
  };

  const snapTerminalToNodeShape = (pt: Point, box: Rect, shape?: string): Point => {
    const dL = Math.abs(pt.x - box.x);
    const dR = Math.abs(pt.x - (box.x + box.w));
    const dT = Math.abs(pt.y - box.y);
    const dB = Math.abs(pt.y - (box.y + box.h));
    const minD = Math.min(dL, dR, dT, dB);
    let x = Math.max(box.x, Math.min(box.x + box.w, pt.x));
    let y = Math.max(box.y, Math.min(box.y + box.h, pt.y));
    if (minD === dL) x = box.x;
    else if (minD === dR) x = box.x + box.w;
    else if (minD === dT) y = box.y;
    else y = box.y + box.h;

    if ((shape === 'database' || shape === 'civil_tank') && (minD === dT || minD === dB)) {
      const hw = box.w / 2;
      const offset = x - (box.x + hw);
      const ry = Math.min(13, box.h * 0.17);
      const ratio = Math.min(0.95, Math.abs(offset) / Math.max(1, hw));
      const curveInset = ry * (1 - Math.sqrt(Math.max(0, 1 - ratio * ratio)));
      y = minD === dT ? box.y + curveInset : box.y + box.h - curveInset;
    }
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  };

  // Resolve absolute waypoints per connector index (before pin/centering shift)
  const waypointsByConnIdx = new Map<number, Point[]>();
  if (constraints.length === 0) {
    for (const [elkEdgeId, secInfo] of rawSectionsByElkEdgeId.entries()) {
      const meta = edgeMetaByElkId.get(elkEdgeId);
      if (!meta) continue;
      const srcBox = absBoxes.get(meta.srcId);
      const dstBox = absBoxes.get(meta.dstId);
      if (!srcBox || !dstBox) continue;

      // Test candidate coordinate offsets (root (0,0), walkOffset, containingNode, AND every ancestor container
      // of src/dst, because ELK `INCLUDE_CHILDREN` outputs intra-container edge sections in the LCA container's local frame!)
      const candOffsets: Point[] = [{ x: 0, y: 0 }, secInfo.walkOffset];
      if (secInfo.containingNodeId && absBoxes.get(secInfo.containingNodeId)) {
        const cb = absBoxes.get(secInfo.containingNodeId)!;
        candOffsets.push({ x: cb.x, y: cb.y });
      }
      for (const endpointId of [meta.srcId, meta.dstId]) {
        let curAnc = validParent.get(endpointId);
        let guard = 0;
        while (curAnc && guard++ < 16) {
          const ab = absBoxes.get(curAnc);
          if (ab) candOffsets.push({ x: ab.x, y: ab.y });
          curAnc = validParent.get(curAnc);
        }
      }
      let bestOff = candOffsets[0];
      let bestErr = Infinity;
      const pFirst = secInfo.rawPts[0];
      const pLast = secInfo.rawPts[secInfo.rawPts.length - 1];
      for (const off of candOffsets) {
        const err =
          distPointToBoxBorder({ x: pFirst.x + off.x, y: pFirst.y + off.y }, srcBox) +
          distPointToBoxBorder({ x: pLast.x + off.x, y: pLast.y + off.y }, dstBox);
        if (err < bestErr) {
          bestErr = err;
          bestOff = off;
        }
      }
      if (bestErr > 16) continue;

      const absPts = secInfo.rawPts.map((p) => ({
        x: Math.round((p.x + bestOff.x) * 10) / 10,
        y: Math.round((p.y + bestOff.y) * 10) / 10,
      }));

      for (const cIdx of meta.connectorIndices) {
        const origConn = connectors[cIdx];
        const isReversed = origConn.fromId === meta.dstId && origConn.toId === meta.srcId;
        const pts = isReversed ? [...absPts].reverse() : absPts.map((p) => ({ ...p }));
        const trueSrcBox = absBoxes.get(origConn.fromId!)!;
        const trueDstBox = absBoxes.get(origConn.toId!)!;
        pts[0] = snapTerminalToNodeShape(pts[0], trueSrcBox, nodeMap.get(origConn.fromId!)?.shape);
        pts[pts.length - 1] = snapTerminalToNodeShape(
          pts[pts.length - 1],
          trueDstBox,
          nodeMap.get(origConn.toId!)?.shape,
        );
        waypointsByConnIdx.set(cIdx, pts);
      }
    }
  }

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
    for (const pts of waypointsByConnIdx.values()) {
      for (const p of pts) {
        p.x = Math.round((p.x + shiftX) * 10) / 10;
        p.y = Math.round((p.y + shiftY) * 10) / 10;
      }
    }
  }

  const nextNodes: DiagramNode[] = nodes.map((n) => {
    const b = absBoxes.get(n.id);
    if (!b) return n;
    return { ...n, x: b.x, y: b.y, w: b.w, h: b.h };
  });

  const nextConnectors: Connector[] = connectors.map((c, idx) => {
    const wp = waypointsByConnIdx.get(idx);
    if (wp && wp.length >= 2) {
      return { ...c, waypoints: wp };
    }
    if (c.waypoints) {
      const { waypoints: _drop, ...rest } = c;
      return rest;
    }
    return c;
  });

  return {
    ...snapshot,
    diagramNodes: nextNodes,
    connectors: nextConnectors,
  };
}

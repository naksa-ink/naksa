import type { BoardSnapshot, Connector, DiagramNode, Point, Rect } from '../types.js';
import type { LayoutOptions } from './types.js';
import { layoutWithElk } from './elk.js';

const BACKPLANE_NODE_RE =
  /\b(otel[-_ ]?collector|opentelemetry[-_ ]?collector|jaeger|prometheus|grafana|loki|tempo|opensearch|flagd|flagd[-_ ]?ui|log[-_ ]?server|telemetry[-_ ]?docs|ebpf[-_ ]?profiler|opamp[-_ ]?server|zipkin|fluentd|kibana|heapster|influxdb|node[-_ ]?exporter|kube[-_ ]?state[-_ ]?metrics|alertmanager)\b/i;

const OPERATIONAL_NAMESPACE_RE =
  /\b(monitoring|observability|telemetry|logging|kube[-_ ]?system)\b/i;

function isContainerNode(n: DiagramNode, parentIds: Set<string>): boolean {
  return n.shape === 'frame' || n.shape === 'swimlane' || parentIds.has(n.id);
}

function boundingBoxOfNodes(nodes: DiagramNode[]): Rect {
  if (nodes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

/**
 * Packs independent connected-component blocks into 2D horizontal shelves targeting
 * an architectural schematic aspect ratio (~1.55:1) so multi-component repos neither
 * tower vertically (2900px) nor stretch into 6500px horizontal ribbons.
 */
function packComponentBlocks2D(
  blocks: Array<{ nodeIds: Set<string>; bbox: Rect; edgeCount: number }>,
  gapX = 76,
  gapY = 68,
  targetAspect = 1.55,
): Map<string, { dx: number; dy: number }> {
  const shifts = new Map<string, { dx: number; dy: number }>();
  if (blocks.length === 0) return shifts;

  const totalArea = blocks.reduce((acc, b) => acc + (b.bbox.w + gapX) * (b.bbox.h + gapY), 0);
  const maxSingleW = Math.max(...blocks.map((b) => b.bbox.w));
  const shelfTargetW = Math.max(maxSingleW, Math.round(Math.sqrt(totalArea * targetAspect)));

  let curX = 0;
  let curY = 0;
  let rowH = 0;

  for (const blk of blocks) {
    if (curX > 0 && curX + blk.bbox.w > shelfTargetW) {
      curX = 0;
      curY += rowH + gapY;
      rowH = 0;
    }
    const dx = Math.round(curX - blk.bbox.x);
    const dy = Math.round(curY - blk.bbox.y);
    for (const id of blk.nodeIds) {
      shifts.set(id, { dx, dy });
    }
    curX += blk.bbox.w + gapX;
    rowH = Math.max(rowH, blk.bbox.h);
  }
  return shifts;
}

/**
 * Two-Plane Stratified Architectural Schematic Layout (`Naksa Schematic v3`):
 *
 * 1. Decomposes compound microservice graphs into:
 *    - Primary Business & Data Flow Backbone `(V_core, E_core)`
 *    - Cross-Cutting Infrastructure, Feature-Flag & Observability Backplane `(V_backplane, E_backplane)`
 *    - Isolated 0-degree utility nodes `V_isolated` (preventing Sugiyama/ELK from dumping disconnected
 *      nodes into Rank 0 on the far-left ingress edge).
 * 2. Lays out each connected component of `(V_core, E_core)` cleanly in Left-to-Right (`LR`) semantic tiers
 *    without cross-cutting star-sink edges (`otel-collector`, `flagd`, `log-server`) scrambling rank order,
 *    then packs multi-component blocks via 2D aspect-balanced shelf packing.
 * 3. Docks the Backplane Band cleanly beneath a dedicated Horizontal Manifold Bus Corridor so
 *    `buildMetroBusBlueprint` routes high-fan-in cross-plane taps onto obstacle-free horizontal bus rails.
 */
export async function layoutStratifiedSchematic(
  snapshot: BoardSnapshot,
  options: LayoutOptions = {},
): Promise<BoardSnapshot> {
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  if (nodes.length < 8 || (options.direction && options.direction !== 'LR') || options.interactive) {
    return layoutWithElk(snapshot, options);
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && nodeMap.has(n.parentId) && n.parentId !== n.id) {
      parentIds.add(n.parentId);
    }
  }

  const topAncestorOf = (id: string): string => {
    let cur = id;
    let guard = 0;
    while (guard++ < 32) {
      const p = nodeMap.get(cur)?.parentId;
      if (!p || !nodeMap.has(p) || p === cur) break;
      cur = p;
    }
    return cur;
  };

  const descendantsOfTop = new Map<string, string[]>();
  for (const n of nodes) {
    const top = topAncestorOf(n.id);
    if (!descendantsOfTop.has(top)) descendantsOfTop.set(top, []);
    descendantsOfTop.get(top)!.push(n.id);
  }

  const leafNodes = nodes.filter((n) => !isContainerNode(n, parentIds));
  const validEdges = connectors.filter(
    (c) => c.fromId && c.toId && c.fromId !== c.toId && nodeMap.has(c.fromId) && nodeMap.has(c.toId),
  );

  // Build degree maps on leaf nodes
  const inEdgesByNode = new Map<string, Connector[]>();
  const outEdgesByNode = new Map<string, Connector[]>();
  for (const n of nodes) {
    inEdgesByNode.set(n.id, []);
    outEdgesByNode.set(n.id, []);
  }
  for (const c of validEdges) {
    outEdgesByNode.get(c.fromId!)!.push(c);
    inEdgesByNode.get(c.toId!)!.push(c);
  }

  // 1. Identify Backplane Top-Level Units (observability namespaces, telemetry/config sinks, passive star sinks)
  const backplaneTopUnits = new Set<string>();

  for (const [topId, memberIds] of descendantsOfTop.entries()) {
    const topNode = nodeMap.get(topId)!;
    if (isContainerNode(topNode, parentIds)) {
      const text = `${topNode.id} ${topNode.label}`;
      if (OPERATIONAL_NAMESPACE_RE.test(text) && memberIds.length < leafNodes.length * 0.45) {
        backplaneTopUnits.add(topId);
      }
      continue;
    }

    // Unparented root leaf node
    const text = `${topNode.id} ${topNode.label} ${topNode.subtitle ?? ''}`;
    const inList = inEdgesByNode.get(topId) ?? [];
    const outList = outEdgesByNode.get(topId) ?? [];
    const isExplicitObsOrFlag = BACKPLANE_NODE_RE.test(text);

    // Passive high-fan-in non-database/non-gateway star sink (e.g. custom config/audit collector)
    const passiveInCount = inList.filter(
      (e) => e.dash === 'dashed' || e.dash === 'dotted' || /\b(otel|otlp|log|metric|trace|flag)\b/i.test(e.label ?? ''),
    ).length;
    const isPassiveStarSink =
      topNode.shape !== 'database' &&
      topNode.shape !== 'sw_gateway' &&
      topNode.shape !== 'c4_person' &&
      inList.length >= Math.max(5, Math.ceil(leafNodes.length * 0.24)) &&
      outList.length <= 2 &&
      passiveInCount >= inList.length * 0.65;

    if ((isExplicitObsOrFlag && (inList.length + outList.length > 0)) || isPassiveStarSink) {
      backplaneTopUnits.add(topId);
    }
  }

  // Closure: pull unparented leaf nodes connected EXCLUSIVELY to already-identified backplane nodes
  // (e.g. `opensearch` or `jaeger` connected only to `otel-collector`, `flagd-ui` connected to `flagd`)
  let changed = true;
  while (changed) {
    changed = false;
    for (const [topId, memberIds] of descendantsOfTop.entries()) {
      if (backplaneTopUnits.has(topId) || memberIds.length !== 1) continue;
      const nd = nodeMap.get(topId)!;
      if (isContainerNode(nd, parentIds) || nd.shape === 'c4_person') continue;
      const incident = [...(inEdgesByNode.get(topId) ?? []), ...(outEdgesByNode.get(topId) ?? [])];
      if (incident.length === 0) continue;
      const allNeighborsInBackplane = incident.every((e) => {
        const other = e.fromId === topId ? e.toId! : e.fromId!;
        return backplaneTopUnits.has(topAncestorOf(other));
      });
      if (allNeighborsInBackplane) {
        backplaneTopUnits.add(topId);
        changed = true;
      }
    }
  }

  // Safety: never move > 45% of the diagram into the backplane
  const backplaneNodeIds = new Set<string>();
  for (const topId of backplaneTopUnits) {
    for (const id of descendantsOfTop.get(topId) ?? []) backplaneNodeIds.add(id);
  }
  if (backplaneNodeIds.size > nodes.length * 0.48) {
    backplaneTopUnits.clear();
    backplaneNodeIds.clear();
  }

  // 2. Separate 0-degree completely isolated unparented utility nodes so they never pollute Rank 0 (left ingress)
  const isolatedTopUnits = new Set<string>();
  if (leafNodes.length >= 8) {
    for (const [topId, memberIds] of descendantsOfTop.entries()) {
      if (backplaneTopUnits.has(topId) || memberIds.length !== 1) continue;
      const nd = nodeMap.get(topId)!;
      if (isContainerNode(nd, parentIds)) continue;
      const deg = (inEdgesByNode.get(topId)?.length ?? 0) + (outEdgesByNode.get(topId)?.length ?? 0);
      if (deg === 0) {
        isolatedTopUnits.add(topId);
      }
    }
  }
  // If almost everything is disconnected (e.g. a grid of boxes with 0 edges), keep normal layout
  if (isolatedTopUnits.size > leafNodes.length * 0.55) {
    isolatedTopUnits.clear();
  }

  const coreTopUnits = Array.from(descendantsOfTop.keys()).filter(
    (topId) => !backplaneTopUnits.has(topId) && !isolatedTopUnits.has(topId),
  );

  // If no decomposition occurred and there is only 1 connected core component, delegate to standard ELK
  if (backplaneTopUnits.size === 0 && isolatedTopUnits.size === 0 && coreTopUnits.length <= 1) {
    return layoutWithElk(snapshot, options);
  }

  const coreNodeIds = new Set<string>();
  for (const topId of coreTopUnits) {
    for (const id of descendantsOfTop.get(topId) ?? []) coreNodeIds.add(id);
  }
  const coreEdges = validEdges.filter((e) => coreNodeIds.has(e.fromId!) && coreNodeIds.has(e.toId!));

  // 3. Find weakly connected components among `coreTopUnits` under `coreEdges`
  const unitAdj = new Map<string, Set<string>>();
  for (const u of coreTopUnits) unitAdj.set(u, new Set());
  for (const e of coreEdges) {
    const tu = topAncestorOf(e.fromId!);
    const tv = topAncestorOf(e.toId!);
    if (tu !== tv && unitAdj.has(tu) && unitAdj.has(tv)) {
      unitAdj.get(tu)!.add(tv);
      unitAdj.get(tv)!.add(tu);
    }
  }

  const visitedUnits = new Set<string>();
  const coreComponents: Array<{ topUnits: string[]; nodeIds: Set<string>; edges: Connector[] }> = [];
  for (const u of coreTopUnits) {
    if (visitedUnits.has(u)) continue;
    const compUnits: string[] = [];
    const q = [u];
    visitedUnits.add(u);
    while (q.length > 0) {
      const cur = q.shift()!;
      compUnits.push(cur);
      for (const nxt of unitAdj.get(cur) ?? []) {
        if (!visitedUnits.has(nxt)) {
          visitedUnits.add(nxt);
          q.push(nxt);
        }
      }
    }
    const cNodeIds = new Set<string>();
    for (const tu of compUnits) {
      for (const id of descendantsOfTop.get(tu) ?? []) cNodeIds.add(id);
    }
    const cEdges = coreEdges.filter((e) => cNodeIds.has(e.fromId!) && cNodeIds.has(e.toId!));
    coreComponents.push({ topUnits: compUnits, nodeIds: cNodeIds, edges: cEdges });
  }

  // Sort components so the primary architecture (most edges + nodes) is always placed first at top-left
  coreComponents.sort(
    (a, b) => b.edges.length * 3 + b.nodeIds.size - (a.edges.length * 3 + a.nodeIds.size),
  );

  const finalCoords = new Map<string, { x: number; y: number; w: number; h: number }>();
  const finalWaypointsByEdgeId = new Map<string, Point[]>();
  const edgeOwnerNodeId = new Map<string, string>();
  const laidBlocks: Array<{ nodeIds: Set<string>; bbox: Rect; edgeCount: number }> = [];

  for (const comp of coreComponents) {
    const subNodes = nodes.filter((n) => comp.nodeIds.has(n.id));
    const subSnap: BoardSnapshot = {
      ...snapshot,
      diagramNodes: subNodes,
      connectors: comp.edges,
    };
    const laid = await layoutWithElk(subSnap, {
      ...options,
      direction: 'LR',
      gapPrimary: options.gapPrimary ?? 88,
      gapCross: options.gapCross ?? 40,
    });
    for (const n of laid.diagramNodes) {
      finalCoords.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h });
    }
    for (const c of laid.connectors) {
      if (c.waypoints && c.waypoints.length >= 2 && c.fromId) {
        finalWaypointsByEdgeId.set(c.id, c.waypoints.map((p) => ({ ...p })));
        edgeOwnerNodeId.set(c.id, c.fromId);
      }
    }
    laidBlocks.push({
      nodeIds: comp.nodeIds,
      bbox: boundingBoxOfNodes(laid.diagramNodes),
      edgeCount: comp.edges.length,
    });
  }

  const coreShifts = packComponentBlocks2D(laidBlocks, 84, 72, 1.58);
  for (const [id, sh] of coreShifts.entries()) {
    const b = finalCoords.get(id);
    if (b) {
      b.x += sh.dx;
      b.y += sh.dy;
    }
  }
  for (const [eid, pts] of finalWaypointsByEdgeId.entries()) {
    const owner = edgeOwnerNodeId.get(eid);
    const sh = owner ? coreShifts.get(owner) : undefined;
    if (sh) {
      for (const p of pts) {
        p.x = Math.round((p.x + sh.dx) * 10) / 10;
        p.y = Math.round((p.y + sh.dy) * 10) / 10;
      }
    }
  }

  // Compute Core Plane bounding box
  let coreMinX = Infinity;
  let coreMaxX = -Infinity;
  let coreMaxY = -Infinity;
  for (const id of coreNodeIds) {
    const b = finalCoords.get(id);
    if (!b) continue;
    coreMinX = Math.min(coreMinX, b.x);
    coreMaxX = Math.max(coreMaxX, b.x + b.w);
    coreMaxY = Math.max(coreMaxY, b.y + b.h);
  }
  if (!Number.isFinite(coreMinX)) {
    coreMinX = 0;
    coreMaxX = 800;
    coreMaxY = 0;
  }
  const coreWidth = Math.max(400, coreMaxX - coreMinX);
  let cursorBottomY = coreMaxY;

  // 4. Dock Backplane Band directly below a dedicated Horizontal Manifold Bus Rail Corridor
  if (backplaneNodeIds.size > 0) {
    const bpNodes = nodes.filter((n) => backplaneNodeIds.has(n.id));
    const bpEdges = validEdges.filter(
      (e) => backplaneNodeIds.has(e.fromId!) && backplaneNodeIds.has(e.toId!),
    );
    // Count high-fan-in cross-plane bus sinks (`>= 3` taps from `V_core`) to size the Bus Corridor
    const tapsBySink = new Map<string, number>();
    for (const e of validEdges) {
      if (coreNodeIds.has(e.fromId!) && backplaneNodeIds.has(e.toId!)) {
        tapsBySink.set(e.toId!, (tapsBySink.get(e.toId!) ?? 0) + 1);
      }
    }
    const activeBusCount = Array.from(tapsBySink.values()).filter((cnt) => cnt >= 3).length;
    const busCorridorHeight = 64 + Math.min(4, activeBusCount) * 26;

    // Decompose backplane into connected components and pack horizontally along the backplane band
    const bpTopList = Array.from(backplaneTopUnits);
    const bpAdj = new Map<string, Set<string>>();
    for (const u of bpTopList) bpAdj.set(u, new Set());
    for (const e of bpEdges) {
      const tu = topAncestorOf(e.fromId!);
      const tv = topAncestorOf(e.toId!);
      if (tu !== tv && bpAdj.has(tu) && bpAdj.has(tv)) {
        bpAdj.get(tu)!.add(tv);
        bpAdj.get(tv)!.add(tu);
      }
    }
    const bpVisited = new Set<string>();
    const bpBlocks: Array<{
      nodeIds: Set<string>;
      edgeIds: string[];
      bbox: Rect;
      meanTapX: number;
      busTapCount: number;
    }> = [];
    for (const u of bpTopList) {
      if (bpVisited.has(u)) continue;
      const units: string[] = [];
      const q = [u];
      bpVisited.add(u);
      while (q.length > 0) {
        const cur = q.shift()!;
        units.push(cur);
        for (const nxt of bpAdj.get(cur) ?? []) {
          if (!bpVisited.has(nxt)) {
            bpVisited.add(nxt);
            q.push(nxt);
          }
        }
      }
      const ids = new Set<string>();
      for (const tu of units) {
        for (const id of descendantsOfTop.get(tu) ?? []) ids.add(id);
      }
      const subN = bpNodes.filter((n) => ids.has(n.id));
      const subE = bpEdges.filter((e) => ids.has(e.fromId!) && ids.has(e.toId!));
      const laidBp = await layoutWithElk(
        { ...snapshot, diagramNodes: subN, connectors: subE },
        { direction: 'LR', gapPrimary: 68, gapCross: 28 },
      );
      for (const n of laidBp.diagramNodes) {
        finalCoords.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h });
      }
      const bpEdgeIds: string[] = [];
      for (const c of laidBp.connectors) {
        if (c.waypoints && c.waypoints.length >= 2 && c.fromId) {
          finalWaypointsByEdgeId.set(c.id, c.waypoints.map((p) => ({ ...p })));
          bpEdgeIds.push(c.id);
        }
      }
      // Compute mean X of upstream callers in `V_core` and whether this block receives high-fan-in bus taps
      const tapXs: number[] = [];
      for (const e of validEdges) {
        if (coreNodeIds.has(e.fromId!) && ids.has(e.toId!)) {
          const sb = finalCoords.get(e.fromId!);
          if (sb) tapXs.push(sb.x + sb.w / 2);
        }
      }
      const meanTapX =
        tapXs.length > 0 ? tapXs.reduce((a, b) => a + b, 0) / tapXs.length : coreMinX + coreWidth / 2;
      bpBlocks.push({
        nodeIds: ids,
        edgeIds: bpEdgeIds,
        bbox: boundingBoxOfNodes(laidBp.diagramNodes),
        meanTapX,
        busTapCount: tapXs.length,
      });
    }

    // Place bus-receiving backplane blocks FIRST on Row 1 (`bandTopY`) so their North ports face
    // the open Inter-Plane Bus Corridor directly with zero blocks sitting above them!
    bpBlocks.sort((a, b) => {
      const aHasBus = a.busTapCount >= 3 ? 1 : 0;
      const bHasBus = b.busTapCount >= 3 ? 1 : 0;
      if (aHasBus !== bHasBus) return bHasBus - aHasBus;
      return a.meanTapX - b.meanTapX;
    });
    const bandTopY = Math.round(cursorBottomY + busCorridorHeight);
    let bpCurX = coreMinX;
    let bpCurY = bandTopY;
    let bpRowH = 0;
    const maxBandW = Math.max(coreWidth * 1.18, 1360);

    for (const blk of bpBlocks) {
      if (bpCurX > coreMinX && bpCurX - coreMinX + blk.bbox.w > maxBandW) {
        bpCurX = coreMinX;
        bpCurY += bpRowH + 48;
        bpRowH = 0;
      }
      const dx = Math.round(bpCurX - blk.bbox.x);
      const dy = Math.round(bpCurY - blk.bbox.y);
      for (const id of blk.nodeIds) {
        const b = finalCoords.get(id);
        if (b) {
          b.x += dx;
          b.y += dy;
        }
      }
      for (const eid of blk.edgeIds) {
        const pts = finalWaypointsByEdgeId.get(eid);
        if (pts) {
          for (const p of pts) {
            p.x = Math.round((p.x + dx) * 10) / 10;
            p.y = Math.round((p.y + dy) * 10) / 10;
          }
        }
      }
      bpCurX += blk.bbox.w + 64;
      bpRowH = Math.max(bpRowH, blk.bbox.h);
    }
    cursorBottomY = bpCurY + bpRowH;
  }

  // 5. Place isolated 0-degree utility nodes in a clean horizontal footer strip (never in Rank-0 left ingress)
  if (isolatedTopUnits.size > 0) {
    const isoIds = Array.from(isolatedTopUnits);
    const stripTopY = Math.round(cursorBottomY + 56);
    let isoX = coreMinX;
    let isoY = stripTopY;
    let isoRowH = 0;
    const maxStripW = Math.max(coreWidth, 960);

    for (const id of isoIds) {
      const n = nodeMap.get(id)!;
      if (isoX > coreMinX && isoX - coreMinX + n.w > maxStripW) {
        isoX = coreMinX;
        isoY += isoRowH + 24;
        isoRowH = 0;
      }
      finalCoords.set(id, { x: Math.round(isoX), y: Math.round(isoY), w: n.w, h: n.h });
      isoX += n.w + 28;
      isoRowH = Math.max(isoRowH, n.h);
    }
  }

  // Center entire composed schematic around (0, 0)
  let allMinX = Infinity;
  let allMaxX = -Infinity;
  let allMinY = Infinity;
  let allMaxY = -Infinity;
  for (const b of finalCoords.values()) {
    allMinX = Math.min(allMinX, b.x);
    allMaxX = Math.max(allMaxX, b.x + b.w);
    allMinY = Math.min(allMinY, b.y);
    allMaxY = Math.max(allMaxY, b.y + b.h);
  }
  if (Number.isFinite(allMinX)) {
    const sx = -Math.round((allMinX + allMaxX) / 2);
    const sy = -Math.round((allMinY + allMaxY) / 2);
    for (const b of finalCoords.values()) {
      b.x += sx;
      b.y += sy;
    }
    for (const pts of finalWaypointsByEdgeId.values()) {
      for (const p of pts) {
        p.x = Math.round((p.x + sx) * 10) / 10;
        p.y = Math.round((p.y + sy) * 10) / 10;
      }
    }
  }

  return {
    ...snapshot,
    diagramNodes: nodes.map((n) => {
      const b = finalCoords.get(n.id);
      return b ? { ...n, x: b.x, y: b.y, w: b.w, h: b.h } : n;
    }),
    connectors: connectors.map((c) => {
      const wp = finalWaypointsByEdgeId.get(c.id);
      if (wp && wp.length >= 2) return { ...c, waypoints: wp };
      if (c.waypoints) {
        const { waypoints: _drop, ...rest } = c;
        return rest;
      }
      return c;
    }),
  };
}

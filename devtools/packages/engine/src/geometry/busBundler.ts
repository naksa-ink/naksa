import type { BlueprintPlane, Connector, DiagramNode, Point, ThemeMode } from '../types.js';
import type { LabelAnchorCandidate, RoutedConnector } from './router.js';

export interface BusJunctionDot {
  x: number;
  y: number;
  plane: BlueprintPlane;
  color: string;
}

export interface BusTrunkBadge {
  x: number;
  y: number;
  text: string;
  plane: BlueprintPlane;
  color: string;
}

export interface CrossingBridge {
  x: number;
  y: number;
  /** Index of the upper connector that stays unbroken while lower gets a halo gap */
  upperEdgeIndex: number;
  lowerEdgeIndex: number;
}

export interface MetroBusRouteResult {
  routed: RoutedConnector[];
  planes: BlueprintPlane[];
  junctions: BusJunctionDot[];
  trunkBadges: BusTrunkBadge[];
  bridges: CrossingBridge[];
  /** Indices of connectors whose individual edge label is subsumed by a shared rail or dimmed */
  railSubsumedIndices: Set<number>;
}

const TELEMETRY_NODE_RE = /\b(otel|opentelemetry|grafana|prometheus|telemetry|observability|datadog|sentry|trace\s*collector)\b/i;
const TELEMETRY_LABEL_RE = /\b(otel|otlp|spans?|traces?|metrics?|audit\s*logs?|telemetry)\b/i;
const DATA_NODE_RE = /\b(postgres|mysql|sqlite|redis|clickhouse|s3|vault|replica|primary\s*db|ledger\s*db|database|bucket)\b/i;
const DATA_LABEL_RE = /\b(sql|wal|cdc|acid|query|read|write|store|session|cart\s*state|rate\s*limit|velocity|append)\b/i;
const ASYNC_LABEL_RE = /\b(kafka|event|publish|subscribe|dispatch|dlq|bounce|retry|webhook|async|placed|captured|updated|reindex)\b/i;

export function classifyConnectorPlane(
  connector: Connector,
  nodesMap: Map<string, DiagramNode>,
): BlueprintPlane {
  if (connector.plane) return connector.plane;
  const dst = connector.toId ? nodesMap.get(connector.toId) : undefined;
  const src = connector.fromId ? nodesMap.get(connector.fromId) : undefined;
  const dstText = `${dst?.label ?? ''} ${dst?.subtitle ?? ''}`;
  const srcText = `${src?.label ?? ''} ${src?.subtitle ?? ''}`;
  const lbl = connector.label ?? '';

  if (
    TELEMETRY_LABEL_RE.test(lbl) ||
    (TELEMETRY_NODE_RE.test(dstText) && !TELEMETRY_NODE_RE.test(srcText))
  ) {
    return 'telemetry';
  }
  if (
    connector.dash === 'dashed' ||
    ASYNC_LABEL_RE.test(lbl) ||
    src?.shape === 'sw_queue' ||
    dst?.shape === 'sw_queue'
  ) {
    if (DATA_LABEL_RE.test(lbl) && (dst?.shape === 'database' || DATA_NODE_RE.test(dstText))) {
      return 'data';
    }
    return 'async';
  }
  if (
    dst?.shape === 'database' ||
    src?.shape === 'database' ||
    DATA_NODE_RE.test(dstText) ||
    DATA_LABEL_RE.test(lbl)
  ) {
    return 'data';
  }
  return 'sync';
}

export function planeAccentColor(plane: BlueprintPlane, theme: ThemeMode): string {
  if (theme === 'light') {
    switch (plane) {
      case 'sync':
        return '#2563EB';
      case 'async':
        return '#7C3AED';
      case 'data':
        return '#059669';
      case 'telemetry':
        return '#0284C7';
    }
  }
  switch (plane) {
    case 'sync':
      return '#60A5FA';
    case 'async':
      return '#A78BFA';
    case 'data':
      return '#34D399';
    case 'telemetry':
      return '#38BDF8';
  }
}

function roundedOrthoPath(pts: Point[], radius = 10): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  const parts: string[] = [`M ${Math.round(pts[0].x * 10) / 10} ${Math.round(pts[0].y * 10) / 10}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const dx1 = cur.x - prev.x;
    const dy1 = cur.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - cur.x;
    const dy2 = next.y - cur.y;
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 2 || len2 < 2) {
      parts.push(`L ${Math.round(cur.x * 10) / 10} ${Math.round(cur.y * 10) / 10}`);
      continue;
    }
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    const p1x = Math.round((cur.x - (dx1 / len1) * r) * 10) / 10;
    const p1y = Math.round((cur.y - (dy1 / len1) * r) * 10) / 10;
    const p2x = Math.round((cur.x + (dx2 / len2) * r) * 10) / 10;
    const p2y = Math.round((cur.y + (dy2 / len2) * r) * 10) / 10;
    const cx = Math.round(cur.x * 10) / 10;
    const cy = Math.round(cur.y * 10) / 10;
    parts.push(`L ${p1x} ${p1y} Q ${cx} ${cy} ${p2x} ${p2y}`);
  }
  const last = pts[pts.length - 1];
  parts.push(`L ${Math.round(last.x * 10) / 10} ${Math.round(last.y * 10) / 10}`);
  return parts.join(' ');
}

function buildCandidatesFromPoints(pts: Point[]): LabelAnchorCandidate[] {
  const cands: LabelAnchorCandidate[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 18) continue;
    cands.push({
      point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      segStart: a,
      segEnd: b,
    });
  }
  cands.sort(
    (x, y) =>
      Math.hypot(y.segEnd.x - y.segStart.x, y.segEnd.y - y.segStart.y) -
      Math.hypot(x.segEnd.x - x.segStart.x, x.segEnd.y - x.segStart.y),
  );
  return cands;
}

/**
 * Finds clean orthogonal H x V crossings between distinct non-endpoint-sharing wires
 * so the SVG renderer can stamp architectural 7px bridge halo gaps.
 */
export function computeCrossingBridges(
  connectors: Connector[],
  routed: RoutedConnector[],
): CrossingBridge[] {
  interface Seg {
    edgeIdx: number;
    horiz: boolean;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }
  const segs: Seg[] = [];
  for (let ei = 0; ei < routed.length; ei++) {
    const pts = routed[ei].points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      if (dy < 1.5 && dx > 18) {
        segs.push({
          edgeIdx: ei,
          horiz: true,
          x1: Math.min(a.x, b.x),
          x2: Math.max(a.x, b.x),
          y1: (a.y + b.y) / 2,
          y2: (a.y + b.y) / 2,
        });
      } else if (dx < 1.5 && dy > 18) {
        segs.push({
          edgeIdx: ei,
          horiz: false,
          x1: (a.x + b.x) / 2,
          x2: (a.x + b.x) / 2,
          y1: Math.min(a.y, b.y),
          y2: Math.max(a.y, b.y),
        });
      }
    }
  }

  const bridges: CrossingBridge[] = [];
  const margin = 10;
  for (let i = 0; i < segs.length; i++) {
    const h = segs[i];
    if (!h.horiz) continue;
    for (let j = 0; j < segs.length; j++) {
      const v = segs[j];
      if (v.horiz || h.edgeIdx === v.edgeIdx) continue;
      const ca = connectors[h.edgeIdx];
      const cb = connectors[v.edgeIdx];
      // Shared source/target trunks are intentional manifold joins, not crossings!
      if (
        (ca.fromId && (ca.fromId === cb.fromId || ca.fromId === cb.toId)) ||
        (ca.toId && (ca.toId === cb.fromId || ca.toId === cb.toId))
      ) {
        continue;
      }
      const ix = v.x1;
      const iy = h.y1;
      if (ix > h.x1 + margin && ix < h.x2 - margin && iy > v.y1 + margin && iy < v.y2 - margin) {
        bridges.push({
          x: Math.round(ix * 10) / 10,
          y: Math.round(iy * 10) / 10,
          // Horizontal primary-flow wire stays continuous; vertical wire gets clean bridge halo gap
          upperEdgeIndex: h.edgeIdx,
          lowerEdgeIndex: v.edgeIdx,
        });
      }
    }
  }
  return bridges;
}

/**
 * Upgrades raw routed connectors into a PCB / Metro Bus Blueprint:
 * 1. Routes long-span cross-tier Telemetry edges onto a shared peripheral Telemetry Bus Rail
 *    outside the main VPC business logic (eliminating 4+ cross-diagram horizontal clutter lines).
 * 2. Coalesces dense hub fan-outs (deg >= 3) & event-bus fan-ins onto shared manifold trunks
 *    with crisp solder-dot junctions and bus capacity badges.
 * 3. Computes orthogonal crossing bridge halos.
 */
export function buildMetroBusBlueprint(
  connectors: Connector[],
  nodes: DiagramNode[],
  nodesMap: Map<string, DiagramNode>,
  initialRouted: RoutedConnector[],
  theme: ThemeMode,
  enableBundling: boolean,
): MetroBusRouteResult {
  const planes = connectors.map((c) => classifyConnectorPlane(c, nodesMap));
  const routed = initialRouted.map((r) => ({ ...r, points: r.points.map((p) => ({ ...p })) }));
  const junctions: BusJunctionDot[] = [];
  const trunkBadges: BusTrunkBadge[] = [];
  const railSubsumedIndices = new Set<number>();

  if (!enableBundling || connectors.length < 6) {
    return {
      routed,
      planes,
      junctions,
      trunkBadges,
      bridges: computeCrossingBridges(connectors, routed),
      railSubsumedIndices,
    };
  }

  let maxCanvasY = -Infinity;
  for (const n of nodes) {
    maxCanvasY = Math.max(maxCanvasY, n.y + n.h);
  }

  // 1. Peripheral Bottom Telemetry Bus Rail for cross-tier telemetry sinks (e.g. OTel Collector)
  const telemBySink = new Map<string, number[]>();
  for (let i = 0; i < connectors.length; i++) {
    if (planes[i] !== 'telemetry') continue;
    const c = connectors[i];
    if (!c.fromId || !c.toId) continue;
    const src = nodesMap.get(c.fromId);
    const dst = nodesMap.get(c.toId);
    if (!src || !dst) continue;
    const spanX = Math.abs(dst.x + dst.w / 2 - (src.x + src.w / 2));
    if (spanX >= 320) {
      if (!telemBySink.has(c.toId)) telemBySink.set(c.toId, []);
      telemBySink.get(c.toId)!.push(i);
    }
  }

  const leafNodes = nodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
  const segmentHitsObstacle = (x1: number, y1: number, x2: number, y2: number, ignoreA: string, ignoreB: string): boolean => {
    const minX = Math.min(x1, x2) - 4;
    const maxX = Math.max(x1, x2) + 4;
    const minY = Math.min(y1, y2) - 4;
    const maxY = Math.max(y1, y2) + 4;
    for (const obs of leafNodes) {
      if (obs.id === ignoreA || obs.id === ignoreB) continue;
      if (obs.x < maxX && obs.x + obs.w > minX && obs.y < maxY && obs.y + obs.h > minY) {
        return true;
      }
    }
    return false;
  };

  for (const [sinkId, edgeIndices] of telemBySink.entries()) {
    if (edgeIndices.length < 2) continue;
    const sink = nodesMap.get(sinkId)!;
    const railY = Math.round(maxCanvasY + 38);
    maxCanvasY = railY + 18;
    const telemColor = planeAccentColor('telemetry', theme);

    // Check if rising straight into sink's S port is blocked by a node sitting below sink
    const sinkMidX = Math.round(sink.x + sink.w / 2);
    const sinkBottomY = Math.round(sink.y + sink.h);
    const southBlocked = segmentHitsObstacle(sinkMidX, sinkBottomY + 2, sinkMidX, railY, sinkId, sinkId);
    const sinkParent = sink.parentId ? nodesMap.get(sink.parentId) : undefined;
    const riseCorridorX = southBlocked
      ? Math.round((sinkParent ? sinkParent.x + sinkParent.w : sink.x + sink.w) + 18)
      : sinkMidX;
    const sinkEndPt: Point = southBlocked
      ? { x: Math.round(sink.x + sink.w), y: Math.round(sink.y + sink.h / 2) }
      : { x: sinkMidX, y: sinkBottomY };

    let minTapX = riseCorridorX;
    let maxTapX = riseCorridorX;

    for (let k = 0; k < edgeIndices.length; k++) {
      const ei = edgeIndices[k];
      const c = connectors[ei];
      const src = nodesMap.get(c.fromId!)!;
      let tapX = Math.round(src.x + src.w / 2 + ((k % 3) - 1) * 6);
      const startY = Math.round(src.y + src.h);
      // If another sibling sits directly under `src`, jog horizontally to clear corridor first
      const dropBlocked = segmentHitsObstacle(tapX, startY + 2, tapX, railY, src.id, sinkId);
      let pts: Point[];
      if (dropBlocked) {
        const sideX = Math.round(src.x + src.w + 16);
        tapX = sideX;
        pts = southBlocked
          ? [
              { x: Math.round(src.x + src.w), y: Math.round(src.y + src.h - 14) },
              { x: sideX, y: Math.round(src.y + src.h - 14) },
              { x: sideX, y: railY },
              { x: riseCorridorX, y: railY },
              { x: riseCorridorX, y: sinkEndPt.y },
              sinkEndPt,
            ]
          : [
              { x: Math.round(src.x + src.w), y: Math.round(src.y + src.h - 14) },
              { x: sideX, y: Math.round(src.y + src.h - 14) },
              { x: sideX, y: railY },
              { x: riseCorridorX, y: railY },
              sinkEndPt,
            ];
      } else {
        pts = southBlocked
          ? [
              { x: tapX, y: startY },
              { x: tapX, y: railY },
              { x: riseCorridorX, y: railY },
              { x: riseCorridorX, y: sinkEndPt.y },
              sinkEndPt,
            ]
          : [
              { x: tapX, y: startY },
              { x: tapX, y: railY },
              { x: riseCorridorX, y: railY },
              sinkEndPt,
            ];
      }
      minTapX = Math.min(minTapX, tapX);
      maxTapX = Math.max(maxTapX, tapX);

      const cands: LabelAnchorCandidate[] = [
        {
          point: { x: tapX, y: Math.round(railY - 18) },
          segStart: pts[pts.length - 4] ?? pts[0],
          segEnd: pts[pts.length - 3] ?? pts[1],
        },
      ];
      routed[ei] = {
        ...routed[ei],
        points: pts,
        start: pts[0],
        end: sinkEndPt,
        startPort: dropBlocked ? 'E' : 'S',
        endPort: southBlocked ? 'E' : 'S',
        startAngle: dropBlocked ? 0 : Math.PI / 2,
        endAngle: southBlocked ? Math.PI : -Math.PI / 2,
        labelPoint: cands[0].point,
        labelCandidates: cands,
        svgPath: roundedOrthoPath(pts, 11),
      };
      junctions.push({ x: tapX, y: railY, plane: 'telemetry', color: telemColor });
    }

    trunkBadges.push({
      x: Math.round((minTapX + maxTapX) / 2),
      y: railY,
      text: `TELEMETRY RAIL · ${edgeIndices.length}× OTLP`,
      plane: 'telemetry',
      color: telemColor,
    });
  }

  // 2. Metro Fan-Out Manifold Trunks (hubs with >= 3 rightward outgoing edges on same plane)
  const fanOutGroups = new Map<string, number[]>();
  for (let i = 0; i < connectors.length; i++) {
    if (telemBySink.size > 0 && planes[i] === 'telemetry') {
      const sinkList = connectors[i].toId ? telemBySink.get(connectors[i].toId!) : undefined;
      if (sinkList && sinkList.includes(i)) continue;
    }
    const c = connectors[i];
    if (!c.fromId || !c.toId) continue;
    const src = nodesMap.get(c.fromId);
    const dst = nodesMap.get(c.toId);
    if (!src || !dst) continue;
    // Rightward forward fan-out where target is clearly downstream
    if (dst.x > src.x + src.w + 48) {
      const key = `${c.fromId}::${planes[i]}`;
      if (!fanOutGroups.has(key)) fanOutGroups.set(key, []);
      fanOutGroups.get(key)!.push(i);
    }
  }

  for (const [groupKey, indices] of fanOutGroups.entries()) {
    if (indices.length < 3) continue;
    const [srcId, planeRaw] = groupKey.split('::');
    const plane = planeRaw as BlueprintPlane;
    const src = nodesMap.get(srcId)!;
    const targets = indices.map((idx) => ({ idx, dst: nodesMap.get(connectors[idx].toId!)! }));
    const minDstX = Math.min(...targets.map((t) => t.dst.x));
    const gap = minDstX - (src.x + src.w);
    if (gap < 56) continue;

    // Place shared vertical manifold spine cleanly in the corridor right before the earliest target tier
    const spineX = Math.round(src.x + src.w + Math.min(54, gap * 0.46));
    const trunkY = Math.round(src.y + src.h / 2);
    const col = planeAccentColor(plane, theme);

    // Only coalesce targets where the horizontal trunk + vertical spine + final tap is obstacle-free!
    const cleanTargets = targets.filter(({ dst }) => {
      const tapY = Math.round(dst.y + dst.h / 2);
      return (
        !segmentHitsObstacle(src.x + src.w, trunkY, spineX, trunkY, src.id, dst.id) &&
        !segmentHitsObstacle(spineX, Math.min(trunkY, tapY), spineX, Math.max(trunkY, tapY), src.id, dst.id) &&
        !segmentHitsObstacle(spineX, tapY, dst.x, tapY, src.id, dst.id)
      );
    });

    if (cleanTargets.length < 3) continue;

    for (const { idx, dst } of cleanTargets) {
      const tapY = Math.round(dst.y + dst.h / 2);
      const pts: Point[] =
        Math.abs(tapY - trunkY) < 3
          ? [
              { x: Math.round(src.x + src.w), y: trunkY },
              { x: Math.round(dst.x), y: tapY },
            ]
          : [
              { x: Math.round(src.x + src.w), y: trunkY },
              { x: spineX, y: trunkY },
              { x: spineX, y: tapY },
              { x: Math.round(dst.x), y: tapY },
            ];
      const finalSegStart = pts[pts.length - 2];
      const finalSegEnd = pts[pts.length - 1];
      const cands: LabelAnchorCandidate[] = [
        {
          point: {
            x: Math.round((finalSegStart.x + finalSegEnd.x) / 2),
            y: tapY,
          },
          segStart: finalSegStart,
          segEnd: finalSegEnd,
        },
        ...buildCandidatesFromPoints(pts),
      ];
      routed[idx] = {
        ...routed[idx],
        points: pts,
        start: pts[0],
        end: pts[pts.length - 1],
        startPort: 'E',
        endPort: 'W',
        startAngle: 0,
        endAngle: 0,
        labelPoint: cands[0].point,
        labelCandidates: cands,
        svgPath: roundedOrthoPath(pts, 10),
      };
      if (Math.abs(tapY - trunkY) >= 3) {
        junctions.push({ x: spineX, y: tapY, plane, color: col });
      }
    }
    junctions.push({ x: spineX, y: trunkY, plane, color: col });
  }

  const bridges = computeCrossingBridges(connectors, routed);
  return {
    routed,
    planes,
    junctions,
    trunkBadges,
    bridges,
    railSubsumedIndices,
  };
}

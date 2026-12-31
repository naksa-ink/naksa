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
  /** Indices of connectors whose individual edge label is subsumed by a shared rail or manifold */
  railSubsumedIndices: Set<number>;
  /** Optional deduplicated multiplicity label override for representative manifold trunk edges */
  labelOverrides?: Map<number, string>;
}

const TELEMETRY_NODE_RE = /\b(otel|opentelemetry|grafana|prometheus|telemetry|observability|datadog|sentry|trace\s*collector|jaeger|loki|tempo|zipkin|log[-_ ]?server|fluentd)\b/i;
const TELEMETRY_LABEL_RE = /\b(otel|otlp|spans?|traces?|metrics?|audit\s*logs?|telemetry)\b/i;
const SHARED_BUS_SINK_RE = /\b(otel[-_ ]?collector|opentelemetry[-_ ]?collector|flagd|log[-_ ]?server|jaeger|prometheus|loki|tempo|vector)\b/i;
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
  maxBridges = 450,
): CrossingBridge[] {
  interface HSeg {
    edgeIdx: number;
    x1: number;
    x2: number;
    y: number;
  }
  interface VSeg {
    edgeIdx: number;
    x: number;
    y1: number;
    y2: number;
  }
  const hSegs: HSeg[] = [];
  const vSegs: VSeg[] = [];
  for (let ei = 0; ei < routed.length; ei++) {
    const pts = routed[ei].points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      if (dy < 1.5 && dx > 18) {
        hSegs.push({
          edgeIdx: ei,
          x1: Math.min(a.x, b.x),
          x2: Math.max(a.x, b.x),
          y: (a.y + b.y) / 2,
        });
      } else if (dx < 1.5 && dy > 18) {
        vSegs.push({
          edgeIdx: ei,
          x: (a.x + b.x) / 2,
          y1: Math.min(a.y, b.y),
          y2: Math.max(a.y, b.y),
        });
      }
    }
  }

  if (hSegs.length === 0 || vSegs.length === 0) return [];
  // Sort vertical segments by x so each horizontal segment binary-searches [h.x1 + margin, h.x2 - margin] in O(log V + k)
  vSegs.sort((a, b) => a.x - b.x);

  const bridges: CrossingBridge[] = [];
  const margin = 10;
  for (let i = 0; i < hSegs.length; i++) {
    const h = hSegs[i];
    const minX = h.x1 + margin;
    const maxX = h.x2 - margin;
    if (minX >= maxX) continue;

    // Binary search first vertical segment with v.x > minX
    let lo = 0;
    let hi = vSegs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vSegs[mid].x <= minX) lo = mid + 1;
      else hi = mid;
    }

    const ca = connectors[h.edgeIdx];
    const iy = h.y;
    for (let j = lo; j < vSegs.length; j++) {
      const v = vSegs[j];
      if (v.x >= maxX) break;
      if (h.edgeIdx === v.edgeIdx) continue;
      if (iy <= v.y1 + margin || iy >= v.y2 - margin) continue;
      const cb = connectors[v.edgeIdx];
      if (
        (ca.fromId && (ca.fromId === cb.fromId || ca.fromId === cb.toId)) ||
        (ca.toId && (ca.toId === cb.fromId || ca.toId === cb.toId))
      ) {
        continue;
      }
      bridges.push({
        x: Math.round(v.x * 10) / 10,
        y: Math.round(iy * 10) / 10,
        upperEdgeIndex: h.edgeIdx,
        lowerEdgeIndex: v.edgeIdx,
      });
      if (bridges.length >= maxBridges) return bridges;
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
  const labelOverrides = new Map<number, string>();

  const dedupeCollinearPoints = (pts: Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of pts) {
      const prev = out[out.length - 1];
      if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 0.8) continue;
      out.push(p);
      while (out.length >= 3) {
        const a = out[out.length - 3];
        const b = out[out.length - 2];
        const c = out[out.length - 1];
        const sameX = Math.abs(a.x - b.x) < 0.8 && Math.abs(b.x - c.x) < 0.8;
        const sameY = Math.abs(a.y - b.y) < 0.8 && Math.abs(b.y - c.y) < 0.8;
        if (sameX || sameY) {
          out.splice(out.length - 2, 1);
        } else {
          break;
        }
      }
    }
    return out;
  };

  // Check whether simultaneous ELK orthogonal waypoints already cover the board.
  // When ELK's global orthogonal channel router has already solved simultaneous bendPoints across the graph,
  // post-hoc wire replacement fights ELK's track spacing and creates visual artifacts — so we preserve
  // ELK's exact crisp orthogonal polylines while STILL deduplicating repetitive protocol labels and adding bridge halos!
  const elkWaypointCount = connectors.filter(
    (c) => Array.isArray(c.waypoints) && c.waypoints.length >= 2,
  ).length;
  const preservePureElkOrthogonal = elkWaypointCount >= Math.max(1, Math.floor(connectors.length * 0.6));

  const deduplicateProtocolLabelsOnly = () => {
    // 1. Fan-out protocol pill deduplication (>= 3 outgoing edges from same source sharing identical label)
    const outBySrcLabel = new Map<string, number[]>();
    for (let i = 0; i < connectors.length; i++) {
      const c = connectors[i];
      const lbl = (c.label ?? '').trim();
      if (!c.fromId || !c.toId || !lbl) continue;
      const key = `${c.fromId}::${lbl.toLowerCase()}`;
      if (!outBySrcLabel.has(key)) outBySrcLabel.set(key, []);
      outBySrcLabel.get(key)!.push(i);
    }
    for (const group of outBySrcLabel.values()) {
      if (group.length < 3) continue;
      group.sort((a, b) => {
        const ca = routed[a].labelCandidates?.[0];
        const cb = routed[b].labelCandidates?.[0];
        const la = ca ? Math.hypot(ca.segEnd.x - ca.segStart.x, ca.segEnd.y - ca.segStart.y) : 0;
        const lb = cb ? Math.hypot(cb.segEnd.x - cb.segStart.x, cb.segEnd.y - cb.segStart.y) : 0;
        return lb - la;
      });
      const repIdx = group[0];
      const rawText = (connectors[repIdx].label ?? '').trim();
      labelOverrides.set(repIdx, `${rawText} · ${group.length}×`);
      for (let gi = 1; gi < group.length; gi++) {
        railSubsumedIndices.add(group[gi]);
      }
    }

    // 2. Fan-in protocol pill deduplication (>= 3 incoming edges to same sink sharing identical label)
    const inByDstLabel = new Map<string, number[]>();
    for (let i = 0; i < connectors.length; i++) {
      if (railSubsumedIndices.has(i) || labelOverrides.has(i)) continue;
      const c = connectors[i];
      const lbl = (c.label ?? '').trim();
      if (!c.fromId || !c.toId || !lbl) continue;
      const key = `${c.toId}::${lbl.toLowerCase()}`;
      if (!inByDstLabel.has(key)) inByDstLabel.set(key, []);
      inByDstLabel.get(key)!.push(i);
    }
    for (const group of inByDstLabel.values()) {
      if (group.length < 3) continue;
      group.sort((a, b) => {
        const ca = routed[a].labelCandidates?.[0];
        const cb = routed[b].labelCandidates?.[0];
        const la = ca ? Math.hypot(ca.segEnd.x - ca.segStart.x, ca.segEnd.y - ca.segStart.y) : 0;
        const lb = cb ? Math.hypot(cb.segEnd.x - cb.segStart.x, cb.segEnd.y - cb.segStart.y) : 0;
        return lb - la;
      });
      const repIdx = group[0];
      const rawText = (connectors[repIdx].label ?? '').trim();
      labelOverrides.set(repIdx, `${rawText} · ${group.length}×`);
      for (let gi = 1; gi < group.length; gi++) {
        railSubsumedIndices.add(group[gi]);
      }
    }
  };

  if (!enableBundling || connectors.length < 4 || preservePureElkOrthogonal || connectors.length > 320) {
    if (enableBundling && connectors.length >= 4) {
      deduplicateProtocolLabelsOnly();
    }
    return {
      routed,
      planes,
      junctions,
      trunkBadges,
      bridges: computeCrossingBridges(connectors, routed),
      railSubsumedIndices,
      labelOverrides,
    };
  }

  let minCanvasY = Infinity;
  let maxCanvasY = -Infinity;
  for (const n of nodes) {
    minCanvasY = Math.min(minCanvasY, n.y);
    maxCanvasY = Math.max(maxCanvasY, n.y + n.h);
  }

  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && nodesMap.has(n.parentId)) parentIds.add(n.parentId);
  }
  const leafNodes = nodes.filter(
    (n) => n.shape !== 'frame' && n.shape !== 'swimlane' && n.shape !== 'text' && !parentIds.has(n.id),
  );
  const segmentHitsObstacle = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    ignoreA: string,
    ignoreB: string,
  ): boolean => {
    const minX = Math.min(x1, x2) - 5;
    const maxX = Math.max(x1, x2) + 5;
    const minY = Math.min(y1, y2) - 5;
    const maxY = Math.max(y1, y2) + 5;
    for (const obs of leafNodes) {
      if (obs.id === ignoreA || obs.id === ignoreB) continue;
      if (obs.x < maxX && obs.x + obs.w > minX && obs.y < maxY && obs.y + obs.h > minY) {
        return true;
      }
    }
    return false;
  };

  // 1. Multi-Sink Obstacle-Free Horizontal Manifold Bus Rails
  //    Captures BOTH long-span telemetry collector edges AND high-fan-in cross-cutting backplane
  //    sinks (`otel-collector`, `flagd`, `log-server`, or passive dashed star-sinks with >= 5 callers).
  const inIndicesBySink = new Map<string, number[]>();
  for (let i = 0; i < connectors.length; i++) {
    const c = connectors[i];
    if (!c.fromId || !c.toId || c.fromId === c.toId) continue;
    if (!nodesMap.has(c.fromId) || !nodesMap.has(c.toId)) continue;
    if (!inIndicesBySink.has(c.toId)) inIndicesBySink.set(c.toId, []);
    inIndicesBySink.get(c.toId)!.push(i);
  }

  const busSinks: Array<{ sinkId: string; edgeIndices: number[]; plane: BlueprintPlane; badgeTitle: string }> = [];
  for (const [sinkId, allIn] of inIndicesBySink.entries()) {
    const sink = nodesMap.get(sinkId)!;
    if (sink.shape === 'database' || sink.shape === 'sw_gateway' || sink.shape === 'c4_person') continue;
    const sinkText = `${sink.id} ${sink.label} ${sink.subtitle ?? ''}`;
    const isExplicitBusSink = SHARED_BUS_SINK_RE.test(sinkText);
    const telemEdges = allIn.filter((idx) => {
      if (planes[idx] !== 'telemetry') return false;
      const src = nodesMap.get(connectors[idx].fromId!)!;
      return Math.abs(sink.x + sink.w / 2 - (src.x + src.w / 2)) >= 280;
    });

    if (telemEdges.length >= 2 && !isExplicitBusSink) {
      busSinks.push({
        sinkId,
        edgeIndices: telemEdges,
        plane: 'telemetry',
        badgeTitle: `TELEMETRY BUS · ${telemEdges.length}× OTLP`,
      });
      continue;
    }

    const passiveOrTelemIn = allIn.filter((idx) => {
      const c = connectors[idx];
      return planes[idx] === 'telemetry' || c.dash === 'dashed' || c.dash === 'dotted';
    });

    if (
      (isExplicitBusSink && allIn.length >= 3 && passiveOrTelemIn.length >= Math.min(2, allIn.length)) ||
      (passiveOrTelemIn.length >= 5 && passiveOrTelemIn.length >= allIn.length * 0.7)
    ) {
      const isFlag = /flagd/i.test(sinkText);
      const isLog = /log[-_ ]?server|loki|fluentd/i.test(sinkText);
      const isTelem = TELEMETRY_NODE_RE.test(sinkText) && !isLog;
      const busPlane: BlueprintPlane = isTelem || isLog ? 'telemetry' : 'async';
      const kindTitle = isFlag
        ? 'FEATURE-FLAG BUS'
        : isLog
          ? 'LOG STREAM BUS'
          : isTelem
            ? 'TELEMETRY BUS'
            : 'SHARED INFRA BUS';
      // For an explicit cross-cutting bus sink (`otel-collector`, `flagd`, `log-server`), bundle ALL
      // incoming callers onto its bus rail (including solid HTTP/gRPC config/telemetry polls).
      const chosenIndices = isExplicitBusSink ? allIn : passiveOrTelemIn;
      busSinks.push({
        sinkId,
        edgeIndices: chosenIndices,
        plane: busPlane,
        badgeTitle: `${kindTitle} · ${chosenIndices.length}× → ${sink.label}`,
      });
    }
  }

  // Sort bus sinks by fan-in descending, cap at 3 rails so corridors stay crisp
  busSinks.sort((a, b) => b.edgeIndices.length - a.edgeIndices.length);
  const activeBuses = busSinks.slice(0, 3);
  const bundledEdgeSet = new Set<number>();

  // Helper: find an obstacle-free vertical channel X near `prefX` spanning `[min(y1,y2) .. max(y1,y2)]`
  const findClearVerticalCorridorX = (
    src: DiagramNode,
    y1: number,
    y2: number,
    sinkId: string,
    jitter: number,
  ): { tapX: number; sideExit: 'S' | 'E' | 'W' } | null => {
    const midX = Math.round(src.x + src.w / 2 + jitter);
    if (!segmentHitsObstacle(midX, y1, midX, y2, src.id, sinkId)) {
      return { tapX: midX, sideExit: 'S' };
    }
    const offsets = [14, 24, 36, 52, 72, 96, 128];
    for (const off of offsets) {
      const rx = Math.round(src.x + src.w + off);
      const exitY = Math.round(src.y + src.h - 14);
      if (
        !segmentHitsObstacle(src.x + src.w, exitY, rx, exitY, src.id, sinkId) &&
        !segmentHitsObstacle(rx, exitY, rx, y2, src.id, sinkId)
      ) {
        return { tapX: rx, sideExit: 'E' };
      }
      const lx = Math.round(src.x - off);
      if (
        !segmentHitsObstacle(src.x, exitY, lx, exitY, src.id, sinkId) &&
        !segmentHitsObstacle(lx, exitY, lx, y2, src.id, sinkId)
      ) {
        return { tapX: lx, sideExit: 'W' };
      }
    }
    return null;
  };

  const cross2d = (o: Point, a: Point, b: Point): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const segsStrictlyCross = (a: Point, b: Point, c: Point, d: Point): boolean => {
    if (
      Math.max(a.x, b.x) < Math.min(c.x, d.x) - 0.5 ||
      Math.max(c.x, d.x) < Math.min(a.x, b.x) - 0.5 ||
      Math.max(a.y, b.y) < Math.min(c.y, d.y) - 0.5 ||
      Math.max(c.y, d.y) < Math.min(a.y, b.y) - 0.5
    ) {
      return false;
    }
    const d1 = cross2d(a, b, c);
    const d2 = cross2d(a, b, d);
    const d3 = cross2d(c, d, a);
    const d4 = cross2d(c, d, b);
    return (
      ((d1 > 1 && d2 < -1) || (d1 < -1 && d2 > 1)) &&
      ((d3 > 1 && d4 < -1) || (d3 < -1 && d4 > 1))
    );
  };

  // Counts strict crossings of `pts` against all non-endpoint-sharing connectors in `routed`
  const countPolylineCrossings = (pts: Point[], edgeIdx: number): number => {
    const me = connectors[edgeIdx];
    let count = 0;
    for (let j = 0; j < routed.length; j++) {
      if (j === edgeIdx) continue;
      const other = connectors[j];
      if (
        (me.fromId && (me.fromId === other.fromId || me.fromId === other.toId)) ||
        (me.toId && (me.toId === other.fromId || me.toId === other.toId))
      ) {
        continue;
      }
      const oPts = routed[j].points;
      for (let a = 0; a < pts.length - 1; a++) {
        for (let b = 0; b < oPts.length - 1; b++) {
          if (segsStrictlyCross(pts[a], pts[a + 1], oPts[b], oPts[b + 1])) {
            count++;
          }
        }
      }
    }
    return count;
  };

  const polylineClearOfObstacles = (pts: Point[], ignoreA: string, ignoreB: string): boolean => {
    for (let i = 0; i < pts.length - 1; i++) {
      if (segmentHitsObstacle(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, ignoreA, ignoreB)) {
        return false;
      }
    }
    return true;
  };

  let bottomPeripheralCursorY = maxCanvasY;

  for (let bIdx = 0; bIdx < activeBuses.length; bIdx++) {
    const bus = activeBuses[bIdx];
    const sink = nodesMap.get(bus.sinkId)!;
    const busColor = planeAccentColor(bus.plane, theme);
    const upperSources = bus.edgeIndices
      .map((ei) => nodesMap.get(connectors[ei].fromId!)!)
      .filter((s) => s.y + s.h <= sink.y - 36);
    const minCanvasX = Math.min(...leafNodes.map((n) => n.x)) - 44;
    const maxCanvasX = Math.max(...leafNodes.map((n) => n.x + n.w)) + 44;

    // Case A: Stratified layout placed `sink` in the Backplane Band BELOW its `V_core` callers!
    let railY: number | null = null;
    let enterSinkFromNorth = false;
    if (upperSources.length >= 2) {
      const maxUpperBottom = Math.max(...upperSources.map((s) => s.y + s.h));
      for (const candOffset of [26 + bIdx * 22, 20 + bIdx * 18, 34 + bIdx * 20]) {
        const candY = Math.round(sink.y - candOffset);
        if (
          candY > maxUpperBottom + 10 &&
          !segmentHitsObstacle(minCanvasX, candY, maxCanvasX, candY, '', '') &&
          !segmentHitsObstacle(Math.round(sink.x + sink.w / 2), candY, Math.round(sink.x + sink.w / 2), Math.round(sink.y), sink.id, sink.id)
        ) {
          railY = candY;
          enterSinkFromNorth = true;
          break;
        }
      }
    }

    // Case B: Peripheral horizontal bus rail cleanly below the entire canvas, with an obstacle-verified riser X!
    const sinkMidX = Math.round(sink.x + sink.w / 2);
    let riseCorridorX = sinkMidX;
    let sinkEndPt: Point = { x: sinkMidX, y: Math.round(sink.y) };
    let sinkEndPort: 'N' | 'S' | 'E' | 'W' = 'N';
    let sinkEndAngle = Math.PI / 2;

    if (!enterSinkFromNorth || railY === null) {
      railY = Math.round(bottomPeripheralCursorY + 36);
      bottomPeripheralCursorY = railY + 14;
      enterSinkFromNorth = false;
      const sinkBottomY = Math.round(sink.y + sink.h);
      const sinkMidY = Math.round(sink.y + sink.h / 2);

      if (!segmentHitsObstacle(sinkMidX, sinkBottomY + 2, sinkMidX, railY, sink.id, sink.id)) {
        riseCorridorX = sinkMidX;
        sinkEndPt = { x: sinkMidX, y: sinkBottomY };
        sinkEndPort = 'S';
        sinkEndAngle = -Math.PI / 2;
      } else {
        // Search outward right & left (including global canvas perimeter) for a 100% obstacle-free riser channel
        const candRisers: Array<{ x: number; side: 'E' | 'W' }> = [];
        for (const step of [24, 48, 80, 128, 192, 280, 400, 560]) {
          candRisers.push({ x: Math.round(sink.x + sink.w + step + bIdx * 12), side: 'E' });
          candRisers.push({ x: Math.round(sink.x - step - bIdx * 12), side: 'W' });
        }
        candRisers.push({ x: Math.round(maxCanvasX + 16 + bIdx * 14), side: 'E' });
        candRisers.push({ x: Math.round(minCanvasX - 16 - bIdx * 14), side: 'W' });

        let foundRiser = false;
        for (const cr of candRisers) {
          const termPt: Point =
            cr.side === 'E' ? { x: Math.round(sink.x + sink.w), y: sinkMidY } : { x: Math.round(sink.x), y: sinkMidY };
          if (
            !segmentHitsObstacle(cr.x, railY, cr.x, sinkMidY, sink.id, sink.id) &&
            !segmentHitsObstacle(cr.x, sinkMidY, termPt.x, sinkMidY, sink.id, sink.id)
          ) {
            riseCorridorX = cr.x;
            sinkEndPt = termPt;
            sinkEndPort = cr.side;
            sinkEndAngle = cr.side === 'E' ? Math.PI : 0;
            foundRiser = true;
            break;
          }
        }
        // If sink is completely enclosed horizontally & vertically, skip bus bundling for this sink and keep A* paths!
        if (!foundRiser) continue;
      }
    }

    let minTapX = riseCorridorX;
    let maxTapX = riseCorridorX;
    let bundledCount = 0;

    for (let k = 0; k < bus.edgeIndices.length; k++) {
      const ei = bus.edgeIndices[k];
      const c = connectors[ei];
      const src = nodesMap.get(c.fromId!)!;
      if (enterSinkFromNorth && src.y + src.h > railY - 8) continue;

      const clear = findClearVerticalCorridorX(src, Math.round(src.y + src.h), railY, sink.id, ((k % 3) - 1) * 5);
      if (!clear) continue;

      const { tapX, sideExit } = clear;
      const pts: Point[] = [];
      if (sideExit === 'S') {
        pts.push({ x: tapX, y: Math.round(src.y + src.h) }, { x: tapX, y: railY });
      } else {
        const exitX = sideExit === 'E' ? Math.round(src.x + src.w) : Math.round(src.x);
        const exitY = Math.round(src.y + src.h - 14);
        pts.push({ x: exitX, y: exitY }, { x: tapX, y: exitY }, { x: tapX, y: railY });
      }

      if (enterSinkFromNorth) {
        pts.push({ x: sinkMidX, y: railY }, sinkEndPt);
      } else if (sinkEndPort === 'E' || sinkEndPort === 'W') {
        pts.push({ x: riseCorridorX, y: railY }, { x: riseCorridorX, y: sinkEndPt.y }, sinkEndPt);
      } else {
        pts.push({ x: riseCorridorX, y: railY }, sinkEndPt);
      }

      // Final full-polyline obstacle AND crossing-monotonicity gate:
      // NEVER replace a simultaneous ELK orthogonal route with a bus tap that increases wire crossings!
      if (!polylineClearOfObstacles(pts, src.id, sink.id)) continue;
      const origCr = countPolylineCrossings(routed[ei].points, ei);
      const railCr = countPolylineCrossings(pts, ei);
      if (railCr > origCr) continue;

      minTapX = Math.min(minTapX, tapX);
      maxTapX = Math.max(maxTapX, tapX);
      bundledCount++;
      bundledEdgeSet.add(ei);
      railSubsumedIndices.add(ei);
      planes[ei] = bus.plane;

      routed[ei] = {
        ...routed[ei],
        points: pts,
        start: pts[0],
        end: sinkEndPt,
        startPort: sideExit,
        endPort: sinkEndPort,
        startAngle: sideExit === 'S' ? Math.PI / 2 : sideExit === 'E' ? 0 : Math.PI,
        endAngle: sinkEndAngle,
        labelPoint: { x: tapX, y: railY },
        labelCandidates: buildCandidatesFromPoints(pts),
        svgPath: roundedOrthoPath(pts, 10),
      };
      junctions.push({ x: tapX, y: railY, plane: bus.plane, color: busColor });
    }

    if (bundledCount >= 2) {
      // Stagger badge X slightly across multiple rails so stacked rail pills never overlap vertically
      const span = Math.max(1, maxTapX - minTapX);
      const frac = activeBuses.length === 1 ? 0.5 : 0.28 + (bIdx / Math.max(1, activeBuses.length - 1)) * 0.44;
      const badgeX = Math.round(minTapX + span * frac);
      trunkBadges.push({
        x: badgeX,
        y: railY,
        text: bus.badgeTitle.replace(/\d+×/, `${bundledCount}×`),
        plane: bus.plane,
        color: busColor,
      });
    }
  }

  // 2. Metro Fan-Out Manifold Trunks (hubs with >= 3 rightward outgoing edges on same plane)
  const fanOutGroups = new Map<string, number[]>();
  for (let i = 0; i < connectors.length; i++) {
    if (bundledEdgeSet.has(i)) continue;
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

    // Crossing-monotonicity gate on fan-out manifolds: build candidate paths first and commit ONLY if
    // total crossings across the fan-out group do not exceed their already-routed crossings!
    const stagedManifold: Array<{ idx: number; dst: DiagramNode; tapY: number; pts: Point[]; cands: LabelAnchorCandidate[] }> = [];
    let origFanCr = 0;
    let newFanCr = 0;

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
      if (!polylineClearOfObstacles(pts, src.id, dst.id)) continue;
      origFanCr += countPolylineCrossings(routed[idx].points, idx);
      newFanCr += countPolylineCrossings(pts, idx);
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
      stagedManifold.push({ idx, dst, tapY, pts, cands });
    }

    if (stagedManifold.length < 3 || newFanCr > origFanCr) continue;

    // Edge-disjoint single-stroke partition of the fan-out tree so shared trunk dashes never overdraw!
    stagedManifold.sort((a, b) => a.tapY - b.tapY);
    const minFanY = Math.min(trunkY, stagedManifold[0].tapY);
    const maxFanY = Math.max(trunkY, stagedManifold[stagedManifold.length - 1].tapY);
    const topBranch = stagedManifold[0];
    const botBranch = stagedManifold[stagedManifold.length - 1];

    for (const item of stagedManifold) {
      const { idx, dst, tapY } = item;
      let segPts: Point[];
      let suppressStart = false;
      if (item === topBranch) {
        // Carries horizontal stem from `src` + upper spine `[trunkY -> minFanY]` + top branch
        segPts = dedupeCollinearPoints([
          { x: Math.round(src.x + src.w), y: trunkY },
          { x: spineX, y: trunkY },
          { x: spineX, y: tapY },
          { x: Math.round(dst.x), y: tapY },
        ]);
      } else if (item === botBranch && maxFanY > trunkY) {
        // Carries lower spine `[max(trunkY, topBranch.tapY) -> maxFanY]` + bottom branch
        const spineStartY = Math.max(trunkY, topBranch.tapY);
        segPts = dedupeCollinearPoints([
          { x: spineX, y: spineStartY },
          { x: spineX, y: tapY },
          { x: Math.round(dst.x), y: tapY },
        ]);
        suppressStart = true;
      } else {
        // Pure horizontal tributary branch from `(spineX, tapY)` into `dst`
        segPts = [
          { x: spineX, y: tapY },
          { x: Math.round(dst.x), y: tapY },
        ];
        suppressStart = true;
      }
      const cands = buildCandidatesFromPoints(segPts);
      const fallbackPt = {
        x: Math.round((spineX + dst.x) / 2),
        y: tapY,
      };
      routed[idx] = {
        ...routed[idx],
        points: segPts,
        start: segPts[0],
        end: segPts[segPts.length - 1],
        startPort: suppressStart ? 'W' : 'E',
        endPort: 'W',
        startAngle: 0,
        endAngle: 0,
        labelPoint: cands[0]?.point ?? fallbackPt,
        labelCandidates:
          cands.length > 0
            ? cands
            : [{ point: fallbackPt, segStart: segPts[0], segEnd: segPts[segPts.length - 1] }],
        svgPath: roundedOrthoPath(segPts, 9),
        ...(suppressStart ? { suppressStartMarker: true } : {}),
      };
      if (Math.abs(tapY - trunkY) >= 3) {
        junctions.push({ x: spineX, y: tapY, plane, color: col });
      }
    }
    if (minFanY < trunkY && maxFanY > trunkY) {
      junctions.push({ x: spineX, y: trunkY, plane, color: col });
    }

    // Deduplicate identical branch protocol labels on this fan-out manifold (e.g. 7x `[gRPC]` from `frontend`)
    const byNormLabel = new Map<string, Array<{ idx: number; tapY: number }>>();
    for (const { idx, tapY } of stagedManifold) {
      if (railSubsumedIndices.has(idx)) continue;
      const lbl = (connectors[idx].label ?? '').trim();
      if (!lbl) continue;
      const key = lbl.toLowerCase();
      if (!byNormLabel.has(key)) byNormLabel.set(key, []);
      byNormLabel.get(key)!.push({ idx, tapY });
    }
    for (const group of byNormLabel.values()) {
      if (group.length < 3) continue;
      // Keep the single branch closest to trunkY as the collision-checked representative pill (`gRPC · 7×`)
      group.sort((a, b) => Math.abs(a.tapY - trunkY) - Math.abs(b.tapY - trunkY));
      const repIdx = group[0].idx;
      const rawText = (connectors[repIdx].label ?? '').trim();
      labelOverrides.set(repIdx, `${rawText} · ${group.length}×`);
      for (let gi = 1; gi < group.length; gi++) {
        railSubsumedIndices.add(group[gi].idx);
      }
    }
  }

  // 3. Strict Power-Confluent Fan-In Collector Spines ($K_{m,1} -> dst$) & Sink Label Deduplication
  //    Merges >= 3 co-traveling incoming wires entering the same port of a sink (`db`, `otel-collector`, `flagd`,
  //    `cartservice`) onto 1 shared orthogonal collector spine + 1 terminal arrowhead (zero false reachability!),
  //    and collapses >= 3 identical incoming protocol labels into 1 summarized badge.
  for (const [sinkId, allIn] of inIndicesBySink.entries()) {
    const activeIn = allIn.filter((ei) => !bundledEdgeSet.has(ei));
    if (activeIn.length < 3) continue;
    const dst = nodesMap.get(sinkId);
    if (!dst) continue;

    // 3.0. Upstream Corridor Star-Collector Trunk ($K_{m,1} -> dst$):
    //      Before falling back to short 24px terminal hooks, look for an upstream vertical collector channel
    //      immediately downstream of the callers' column/frame so 5–15 parallel cross-diagram wires merge
    //      into ONE single edge-disjoint trunk right at the callers' exit corridor!
    const upstreamByPlane = new Map<BlueprintPlane, number[]>();
    for (const ei of activeIn) {
      const src = nodesMap.get(connectors[ei].fromId!);
      if (!src) continue;
      if (src.x + src.w + 42 <= dst.x) {
        const pl = planes[ei];
        if (!upstreamByPlane.has(pl)) upstreamByPlane.set(pl, []);
        upstreamByPlane.get(pl)!.push(ei);
      }
    }

    const upstreamMergedIndices = new Set<number>();
    for (const [plane, uIndices] of upstreamByPlane.entries()) {
      if (uIndices.length < 3) continue;
      const col = planeAccentColor(plane, theme);
      const dstMidY = Math.round(dst.y + dst.h / 2);
      const srcRights = uIndices
        .map((ei) => Math.round(nodesMap.get(connectors[ei].fromId!)!.x + nodesMap.get(connectors[ei].fromId!)!.w))
        .sort((a, b) => a - b);
      const maxSrcRight = srcRights[srcRights.length - 1];
      const p75SrcRight = srcRights[Math.floor(srcRights.length * 0.75)];

      // Also check right edge of any shared parent frame wrapping >= 2 of these callers
      const parentCounts = new Map<string, number>();
      for (const ei of uIndices) {
        const pid = nodesMap.get(connectors[ei].fromId!)?.parentId;
        if (pid && nodesMap.has(pid)) parentCounts.set(pid, (parentCounts.get(pid) ?? 0) + 1);
      }
      const frameRightCands: number[] = [];
      for (const [pid, cnt] of parentCounts.entries()) {
        if (cnt >= 2) {
          const pf = nodesMap.get(pid)!;
          frameRightCands.push(Math.round(pf.x + pf.w + 22), Math.round(pf.x + pf.w + 36));
        }
      }

      const candTrunks = Array.from(
        new Set(
          [
            ...frameRightCands,
            maxSrcRight + 24,
            maxSrcRight + 38,
            p75SrcRight + 26,
            Math.round(dst.x - 28),
          ].filter((tx) => tx > srcRights[0] + 16 && tx <= dst.x - 18),
        ),
      );

      for (const trunkX of candTrunks) {
        const taps: Array<{ idx: number; src: DiagramNode; tapY: number; startX: number }> = [];
        for (const ei of uIndices) {
          const src = nodesMap.get(connectors[ei].fromId!)!;
          const sx = Math.round(src.x + src.w);
          const sy = Math.round(src.y + src.h / 2);
          if (sx + 14 > trunkX) continue;
          if (segmentHitsObstacle(sx, sy, trunkX, sy, src.id, dst.id)) continue;
          taps.push({ idx: ei, src, tapY: sy, startX: sx });
        }
        if (taps.length < 3) continue;
        taps.sort((a, b) => a.tapY - b.tapY);

        const minTapY = taps[0].tapY;
        const maxTapY = taps[taps.length - 1].tapY;
        if (segmentHitsObstacle(trunkX, minTapY, trunkX, maxTapY, '', dst.id)) continue;

        // Find a 100% obstacle-free orthogonal stem from `(trunkX, stemAttachY)` into `(dst.x, dstMidY)`
        let stemPts: Point[] | null = null;
        let stemAttachY = dstMidY;

        const minExtDirect = Math.min(minTapY, dstMidY);
        const maxExtDirect = Math.max(maxTapY, dstMidY);
        if (
          !segmentHitsObstacle(trunkX, minExtDirect, trunkX, maxExtDirect, '', dst.id) &&
          !segmentHitsObstacle(trunkX, dstMidY, Math.round(dst.x), dstMidY, '', dst.id)
        ) {
          stemAttachY = dstMidY;
          stemPts = [
            { x: trunkX, y: dstMidY },
            { x: Math.round(dst.x), y: dstMidY },
          ];
        } else {
          // Probe clean Z-corridor bypasses around intermediate obstacles (e.g. `meta` sitting in front of `db`!)
          const approachX = Math.round(dst.x - 16);
          if (approachX > trunkX + 12) {
            const candYs: number[] = [
              Math.round(dst.y + dst.h + 24),
              Math.round(dst.y - 24),
              maxTapY + 28,
              minTapY - 28,
            ];
            for (const obs of leafNodes) {
              if (obs.x >= trunkX - 10 && obs.x + obs.w <= dst.x + 10) {
                candYs.push(Math.round(obs.y + obs.h + 20), Math.round(obs.y - 20));
              }
            }
            for (const cy of candYs) {
              const minExt = Math.min(minTapY, cy);
              const maxExt = Math.max(maxTapY, cy);
              if (
                !segmentHitsObstacle(trunkX, minExt, trunkX, maxExt, '', dst.id) &&
                !segmentHitsObstacle(trunkX, cy, approachX, cy, '', dst.id) &&
                !segmentHitsObstacle(approachX, Math.min(cy, dstMidY), approachX, Math.max(cy, dstMidY), '', dst.id) &&
                !segmentHitsObstacle(approachX, dstMidY, Math.round(dst.x), dstMidY, '', dst.id)
              ) {
                stemAttachY = cy;
                stemPts = dedupeCollinearPoints([
                  { x: trunkX, y: cy },
                  { x: approachX, y: cy },
                  { x: approachX, y: dstMidY },
                  { x: Math.round(dst.x), y: dstMidY },
                ]);
                break;
              }
            }
          }
        }
        if (!stemPts) continue;

        // Build edge-disjoint candidate tree segments and verify crossing monotonicity
        const topTap = taps[0];
        const botTap = taps[taps.length - 1];
        const stagedStar: Array<{ idx: number; pts: Point[]; suppressEnd: boolean; tapY: number }> = [];
        let origStarCr = 0;
        let nextStarCr = 0;

        for (const t of taps) {
          let pts: Point[];
          let suppressEnd = true;
          if (t === topTap) {
            suppressEnd = false;
            pts = dedupeCollinearPoints([
              { x: t.startX, y: t.tapY },
              { x: trunkX, y: t.tapY },
              { x: trunkX, y: stemAttachY },
              ...stemPts.slice(1),
            ]);
          } else if (t === botTap && Math.max(maxTapY, stemAttachY) > Math.max(topTap.tapY, stemAttachY)) {
            const spineJoinY = Math.max(topTap.tapY, stemAttachY);
            pts = dedupeCollinearPoints([
              { x: t.startX, y: t.tapY },
              { x: trunkX, y: t.tapY },
              { x: trunkX, y: spineJoinY },
            ]);
          } else {
            pts = [
              { x: t.startX, y: t.tapY },
              { x: trunkX, y: t.tapY },
            ];
          }
          origStarCr += countPolylineCrossings(routed[t.idx].points, t.idx);
          nextStarCr += countPolylineCrossings(pts, t.idx);
          stagedStar.push({ idx: t.idx, pts, suppressEnd, tapY: t.tapY });
        }

        if (nextStarCr > origStarCr + 1) continue;

        // Commit edge-disjoint upstream star collector trunk!
        for (const st of stagedStar) {
          const cands = buildCandidatesFromPoints(st.pts);
          routed[st.idx] = {
            ...routed[st.idx],
            points: st.pts,
            start: st.pts[0],
            end: st.pts[st.pts.length - 1],
            startPort: 'E',
            endPort: 'W',
            startAngle: 0,
            endAngle: 0,
            ...(cands.length > 0 ? { labelPoint: cands[0].point, labelCandidates: cands } : {}),
            svgPath: roundedOrthoPath(st.pts, 9),
            ...(st.suppressEnd ? { suppressEndMarker: true } : { suppressEndMarker: false }),
          };
          upstreamMergedIndices.add(st.idx);
          bundledEdgeSet.add(st.idx);
          junctions.push({ x: trunkX, y: st.tapY, plane, color: col });
        }
        if (stemAttachY > minTapY + 2 && stemAttachY < maxTapY - 2) {
          junctions.push({ x: trunkX, y: stemAttachY, plane, color: col });
        }
        break;
      }
    }

    // 3A. Coalesce remaining co-traveling terminal approaches by (endPort, plane)
    const byPortPlane = new Map<string, number[]>();
    for (const ei of activeIn) {
      if (upstreamMergedIndices.has(ei)) continue;
      const ep = routed[ei].endPort;
      if (ep !== 'W' && ep !== 'E' && ep !== 'N' && ep !== 'S') continue;
      const key = `${ep}::${planes[ei]}`;
      if (!byPortPlane.has(key)) byPortPlane.set(key, []);
      byPortPlane.get(key)!.push(ei);
    }

    for (const [ppKey, pIndices] of byPortPlane.entries()) {
      if (pIndices.length < 3) continue;
      const [epRaw, planeRaw] = ppKey.split('::');
      const ep = epRaw as 'W' | 'E' | 'N' | 'S';
      const plane = planeRaw as BlueprintPlane;
      const col = planeAccentColor(plane, theme);

      const midX = Math.round(dst.x + dst.w / 2);
      const midY = Math.round(dst.y + dst.h / 2);
      const spineCoord =
        ep === 'W'
          ? Math.round(dst.x - 24)
          : ep === 'E'
            ? Math.round(dst.x + dst.w + 24)
            : ep === 'N'
              ? Math.round(dst.y - 22)
              : Math.round(dst.y + dst.h + 22);
      const termPt: Point =
        ep === 'W'
          ? { x: Math.round(dst.x), y: midY }
          : ep === 'E'
            ? { x: Math.round(dst.x + dst.w), y: midY }
            : ep === 'N'
              ? { x: midX, y: Math.round(dst.y) }
              : { x: midX, y: Math.round(dst.y + dst.h) };
      const termAngle =
        ep === 'W' ? 0 : ep === 'E' ? Math.PI : ep === 'N' ? Math.PI / 2 : -Math.PI / 2;

      const stagedIn: Array<{ idx: number; pts: Point[]; tapPt: Point }> = [];
      let origCr = 0;
      let nextCr = 0;

      for (const idx of pIndices) {
        const src = nodesMap.get(connectors[idx].fromId!);
        if (!src) continue;
        const curPts = routed[idx].points;
        if (curPts.length < 2) continue;
        const prev = curPts[curPts.length - 2];

        let rawCand: Point[] | null = null;
        let tapPt: Point = termPt;
        if (ep === 'W' && prev.x <= spineCoord - 2) {
          tapPt = { x: spineCoord, y: Math.round(prev.y) };
          rawCand = [...curPts.slice(0, -1), tapPt, { x: spineCoord, y: midY }, termPt];
        } else if (ep === 'E' && prev.x >= spineCoord + 2) {
          tapPt = { x: spineCoord, y: Math.round(prev.y) };
          rawCand = [...curPts.slice(0, -1), tapPt, { x: spineCoord, y: midY }, termPt];
        } else if (ep === 'N' && prev.y <= spineCoord - 2) {
          tapPt = { x: Math.round(prev.x), y: spineCoord };
          rawCand = [...curPts.slice(0, -1), tapPt, { x: midX, y: spineCoord }, termPt];
        } else if (ep === 'S' && prev.y >= spineCoord + 2) {
          tapPt = { x: Math.round(prev.x), y: spineCoord };
          rawCand = [...curPts.slice(0, -1), tapPt, { x: midX, y: spineCoord }, termPt];
        }
        if (!rawCand) continue;

        const candPts = dedupeCollinearPoints(rawCand);
        if (candPts.length < 2 || !polylineClearOfObstacles(candPts, src.id, dst.id)) continue;
        origCr += countPolylineCrossings(curPts, idx);
        nextCr += countPolylineCrossings(candPts, idx);
        stagedIn.push({ idx, pts: candPts, tapPt });
      }

      if (stagedIn.length >= 3 && nextCr <= origCr) {
        for (const { idx, pts, tapPt } of stagedIn) {
          const cands = buildCandidatesFromPoints(pts);
          routed[idx] = {
            ...routed[idx],
            points: pts,
            end: termPt,
            endPort: ep,
            endAngle: termAngle,
            ...(cands.length > 0 ? { labelPoint: cands[0].point, labelCandidates: cands } : {}),
            svgPath: roundedOrthoPath(pts, 9),
          };
          junctions.push({ x: tapPt.x, y: tapPt.y, plane, color: col });
        }
      }
    }

    // 3B. Deduplicate >= 3 identical incoming protocol pills targeting this sink (e.g. `PostgreSQL · 6×`, `OTLP · 14×`)
    const sinkLabels = new Map<string, number[]>();
    for (const ei of activeIn) {
      if (railSubsumedIndices.has(ei)) continue;
      const lbl = (connectors[ei].label ?? '').trim();
      if (!lbl || labelOverrides.has(ei)) continue;
      const key = lbl.toLowerCase();
      if (!sinkLabels.has(key)) sinkLabels.set(key, []);
      sinkLabels.get(key)!.push(ei);
    }
    for (const group of sinkLabels.values()) {
      if (group.length < 3) continue;
      // Pick the edge with the longest unobstructed candidate wire segment so its single pill sits cleanly
      group.sort((a, b) => {
        const ca = routed[a].labelCandidates?.[0];
        const cb = routed[b].labelCandidates?.[0];
        const la = ca ? Math.hypot(ca.segEnd.x - ca.segStart.x, ca.segEnd.y - ca.segStart.y) : 0;
        const lb = cb ? Math.hypot(cb.segEnd.x - cb.segStart.x, cb.segEnd.y - cb.segStart.y) : 0;
        return lb - la;
      });
      const repIdx = group[0];
      const rawText = (connectors[repIdx].label ?? '').trim();
      labelOverrides.set(repIdx, `${rawText} · ${group.length}×`);
      for (let gi = 1; gi < group.length; gi++) {
        railSubsumedIndices.add(group[gi]);
      }
    }
  }

  const bridges = computeCrossingBridges(connectors, routed);
  return {
    routed,
    planes,
    junctions,
    trunkBadges,
    bridges,
    railSubsumedIndices,
    labelOverrides,
  };
}

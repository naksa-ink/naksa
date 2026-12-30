import type { CardinalPort, Connector, DiagramNode, Point, Rect, RoutingMode } from '../types.js';
import { roughPolylinePath } from './rough.js';

export interface LabelAnchorCandidate {
  point: Point;
  segStart: Point;
  segEnd: Point;
}

export interface RoutedConnector {
  id: string;
  routing: RoutingMode;
  points: Point[];
  start: Point;
  end: Point;
  startPort: CardinalPort;
  endPort: CardinalPort;
  startAngle: number;
  endAngle: number;
  labelPoint: Point;
  labelCandidates?: LabelAnchorCandidate[];
  bendHandle: { x: number; y: number; horizontal: boolean } | null;
  svgPath: string;
}

export interface ConnectorPortOverride {
  startPoint?: Point;
  endPoint?: Point;
  startPort?: CardinalPort;
  endPort?: CardinalPort;
  autoTrackOffset?: number;
}

export function getNodePorts(node: Pick<DiagramNode, 'x' | 'y' | 'w' | 'h'>): Record<CardinalPort, Point> {
  return {
    N: { x: node.x + node.w / 2, y: node.y },
    E: { x: node.x + node.w, y: node.y + node.h / 2 },
    S: { x: node.x + node.w / 2, y: node.y + node.h },
    W: { x: node.x, y: node.y + node.h / 2 },
  };
}

export function portNormal(port: CardinalPort): Point {
  switch (port) {
    case 'N':
      return { x: 0, y: -1 };
    case 'S':
      return { x: 0, y: 1 };
    case 'E':
      return { x: 1, y: 0 };
    case 'W':
      return { x: -1, y: 0 };
  }
}

export function oppositePort(port: CardinalPort): CardinalPort {
  switch (port) {
    case 'N':
      return 'S';
    case 'S':
      return 'N';
    case 'E':
      return 'W';
    case 'W':
      return 'E';
  }
}

function normalizePort(raw?: string): CardinalPort | 'auto' {
  const u = (raw || 'auto').toUpperCase();
  if (u === 'N' || u === 'E' || u === 'S' || u === 'W') return u;
  return 'auto';
}

function isPortCorridorBlocked(
  node: DiagramNode,
  port: CardinalPort,
  otherId: string,
  leafNodes: DiagramNode[],
): boolean {
  const reach = port === 'E' || port === 'W' ? 132 : 116;
  const zone: Rect =
    port === 'E'
      ? { x: node.x + node.w + 2, y: node.y + 6, w: reach, h: Math.max(8, node.h - 12) }
      : port === 'W'
        ? { x: node.x - reach - 2, y: node.y + 6, w: reach, h: Math.max(8, node.h - 12) }
        : port === 'S'
          ? { x: node.x + 8, y: node.y + node.h + 2, w: Math.max(8, node.w - 16), h: reach }
          : { x: node.x + 8, y: node.y - reach - 2, w: Math.max(8, node.w - 16), h: reach };

  for (const obs of leafNodes) {
    if (obs.id === node.id || obs.id === otherId) continue;
    if (
      obs.x < zone.x + zone.w &&
      obs.x + obs.w > zone.x &&
      obs.y < zone.y + zone.h &&
      obs.y + obs.h > zone.y
    ) {
      return true;
    }
  }
  return false;
}

function pickAutoPorts(
  src: DiagramNode,
  dst: DiagramNode,
  leafNodes?: DiagramNode[],
): { sp: CardinalPort; dp: CardinalPort } {
  const scx = src.x + src.w / 2;
  const scy = src.y + src.h / 2;
  const dcx = dst.x + dst.w / 2;
  const dcy = dst.y + dst.h / 2;
  const dx = dcx - scx;
  const dy = dcy - scy;

  const gapX = Math.max(dst.x - (src.x + src.w), src.x - (dst.x + dst.w));
  const gapY = Math.max(dst.y - (src.y + src.h), src.y - (dst.y + dst.h));

  let sp: CardinalPort;
  let dp: CardinalPort;

  if (gapX >= gapY) {
    sp = dx >= 0 ? 'E' : 'W';
    dp = dx >= 0 ? 'W' : 'E';
    if (leafNodes && leafNodes.length > 0) {
      if (Math.abs(dy) > src.h * 0.85 && isPortCorridorBlocked(src, sp, dst.id, leafNodes)) {
        const altSp: CardinalPort = dy >= 0 ? 'S' : 'N';
        if (!isPortCorridorBlocked(src, altSp, dst.id, leafNodes)) {
          sp = altSp;
        }
      }
      if (Math.abs(dy) > dst.h * 0.85 && isPortCorridorBlocked(dst, dp, src.id, leafNodes)) {
        const altDp: CardinalPort = dy >= 0 ? 'N' : 'S';
        if (!isPortCorridorBlocked(dst, altDp, src.id, leafNodes)) {
          dp = altDp;
        }
      }
    }
    return { sp, dp };
  }

  sp = dy >= 0 ? 'S' : 'N';
  dp = dy >= 0 ? 'N' : 'S';
  if (leafNodes && leafNodes.length > 0) {
    if (Math.abs(dx) > src.w * 0.85 && isPortCorridorBlocked(src, sp, dst.id, leafNodes)) {
      const altSp: CardinalPort = dx >= 0 ? 'E' : 'W';
      if (!isPortCorridorBlocked(src, altSp, dst.id, leafNodes)) {
        sp = altSp;
      }
    }
    if (Math.abs(dx) > dst.w * 0.85 && isPortCorridorBlocked(dst, dp, src.id, leafNodes)) {
      const altDp: CardinalPort = dx >= 0 ? 'W' : 'E';
      if (!isPortCorridorBlocked(dst, altDp, src.id, leafNodes)) {
        dp = altDp;
      }
    }
  }
  return { sp, dp };
}

function resolveEndpoints(
  conn: Connector,
  nodesMap: Map<string, DiagramNode>,
  leafNodes?: DiagramNode[],
): { start: Point; end: Point; sp: CardinalPort; dp: CardinalPort; src?: DiagramNode; dst?: DiagramNode } {
  const src = conn.fromId ? nodesMap.get(conn.fromId) : undefined;
  const dst = conn.toId ? nodesMap.get(conn.toId) : undefined;

  if (src && dst) {
    const auto = pickAutoPorts(src, dst, leafNodes);
    const reqSp = normalizePort(conn.fromPort);
    const reqDp = normalizePort(conn.toPort);
    const sp = reqSp === 'auto' ? auto.sp : reqSp;
    const dp = reqDp === 'auto' ? auto.dp : reqDp;
    return {
      start: getNodePorts(src)[sp],
      end: getNodePorts(dst)[dp],
      sp,
      dp,
      src,
      dst,
    };
  }

  if (src && typeof conn.x2 === 'number' && typeof conn.y2 === 'number') {
    const reqSp = normalizePort(conn.fromPort);
    const dx = conn.x2 - (src.x + src.w / 2);
    const dy = conn.y2 - (src.y + src.h / 2);
    const sp: CardinalPort =
      reqSp !== 'auto'
        ? reqSp
        : Math.abs(dx) >= Math.abs(dy)
          ? dx >= 0
            ? 'E'
            : 'W'
          : dy >= 0
            ? 'S'
            : 'N';
    return {
      start: getNodePorts(src)[sp],
      end: { x: conn.x2, y: conn.y2 },
      sp,
      dp: oppositePort(sp),
      src,
    };
  }

  const start = { x: conn.x1 ?? 0, y: conn.y1 ?? 0 };
  const end = { x: conn.x2 ?? 120, y: conn.y2 ?? 0 };
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const sp: CardinalPort =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'E' : 'W') : dy >= 0 ? 'S' : 'N';
  return { start, end, sp, dp: oppositePort(sp) };
}

/**
 * Computes a shape-aware port point along `port` (`N`/`S`/`E`/`W`) shifted by `offset`
 * along the face tangent, snapping precisely to curved/angled boundaries so arrow tips
 * always kiss the node border with zero gap.
 */
function computeOffsetPortPoint(node: DiagramNode, port: CardinalPort, offset: number): Point {
  const base = getNodePorts(node)[port];
  if (Math.abs(offset) < 0.5) return base;

  const shape = node.shape || 'process';
  const hw = node.w / 2;
  const hh = node.h / 2;

  if (port === 'N' || port === 'S') {
    const x = Math.round((base.x + offset) * 10) / 10;
    let y = base.y;
    if (shape === 'database' || shape === 'civil_tank') {
      const ry = Math.min(13, node.h * 0.17);
      const ratio = Math.min(0.95, Math.abs(offset) / Math.max(1, hw));
      const curveInset = ry * (1 - Math.sqrt(Math.max(0, 1 - ratio * ratio)));
      y = port === 'N' ? node.y + curveInset : node.y + node.h - curveInset;
    }
    return { x, y: Math.round(y * 10) / 10 };
  }

  // E or W port
  const y = Math.round((base.y + offset) * 10) / 10;
  let x = base.x;
  if (shape === 'terminator' || shape === 'legal_individual') {
    const r = Math.min(hh, hw);
    const clampedDy = Math.min(r * 0.92, Math.abs(offset));
    const curveInset = r - Math.sqrt(Math.max(0, r * r - clampedDy * clampedDy));
    x = port === 'W' ? node.x + curveInset : node.x + node.w - curveInset;
  }
  return { x: Math.round(x * 10) / 10, y };
}

function usablePortSpan(node: DiagramNode, port: CardinalPort): number {
  const shape = node.shape || 'process';
  if (
    shape === 'decision' ||
    shape === 'legal_clause' ||
    shape === 'circle_event' ||
    shape === 'civil_pin_support' ||
    shape === 'civil_roller_support' ||
    shape === 'civil_pump'
  ) {
    return 0;
  }

  if (port === 'N' || port === 'S') {
    if (shape === 'sw_gateway' || shape === 'preparation') {
      const cut = Math.min(22, node.w * 0.14);
      return Math.max(0, Math.min(node.w * 0.52, node.w - cut * 2 - 14));
    }
    if (shape === 'terminator' || shape === 'legal_individual') {
      const r = Math.min(node.h / 2, node.w / 2);
      return Math.max(0, Math.min(node.w * 0.52, node.w - r * 2 - 8));
    }
    if (shape === 'sw_shield') {
      return port === 'N' ? Math.max(0, Math.min(node.w * 0.44, node.w - 40)) : 0;
    }
    if (shape === 'c4_person') {
      return port === 'S' ? Math.max(0, Math.min(node.w * 0.5, node.w - 32)) : 0;
    }
    return Math.max(0, Math.min(node.w * 0.56, node.w - 34));
  }

  // E or W
  if (shape === 'sw_gateway' || shape === 'preparation' || shape === 'io_data') {
    return 0;
  }
  if (shape === 'terminator' || shape === 'legal_individual') {
    return Math.max(0, Math.min(22, node.h * 0.36));
  }
  if (shape === 'database' || shape === 'civil_tank') {
    const ry = Math.min(13, node.h * 0.17);
    return Math.max(0, Math.min(node.h * 0.5, node.h - ry * 2 - 10));
  }
  return Math.max(0, Math.min(node.h * 0.54, node.h - 22));
}

function pointInsideRect(x: number, y: number, r: Rect): boolean {
  return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
}

function segmentIntersectsRect(a: Point, b: Point, r: Rect): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (maxX <= r.x || minX >= r.x + r.w || maxY <= r.y || minY >= r.y + r.h) return false;
  if (Math.abs(a.x - b.x) < 0.5) {
    return a.x > r.x && a.x < r.x + r.w && maxY > r.y && minY < r.y + r.h;
  }
  if (Math.abs(a.y - b.y) < 0.5) {
    return a.y > r.y && a.y < r.y + r.h && maxX > r.x && minX < r.x + r.w;
  }
  return true;
}

function polylineHitsObstacles(pts: Point[], obstacles: Rect[]): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    for (const obs of obstacles) {
      if (segmentIntersectsRect(pts[i], pts[i + 1], obs)) {
        return true;
      }
    }
  }
  return false;
}

function simplifyOrthogonal(pts: Point[]): Point[] {
  if (pts.length <= 2) return pts;
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const curr = pts[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) < 0.5) continue;
    if (out.length >= 2) {
      const pp = out[out.length - 2];
      const sameX = Math.abs(pp.x - prev.x) < 0.5 && Math.abs(prev.x - curr.x) < 0.5;
      const sameY = Math.abs(pp.y - prev.y) < 0.5 && Math.abs(prev.y - curr.y) < 0.5;
      if (sameX || sameY) {
        out[out.length - 1] = curr;
        continue;
      }
    }
    out.push(curr);
  }
  return out;
}

function fallbackOrthogonal(
  start: Point,
  end: Point,
  sp: CardinalPort,
  dp: CardinalPort,
  offset: number,
): Point[] {
  const sn = portNormal(sp);
  const dn = portNormal(dp);
  const hS = sn.x !== 0;
  const hE = dn.x !== 0;
  const stub = 22;
  const p1 = { x: start.x + sn.x * stub, y: start.y + sn.y * stub };
  const p2 = { x: end.x + dn.x * stub, y: end.y + dn.y * stub };

  if (hS && hE) {
    const forward = (sn.x > 0 && p2.x >= p1.x) || (sn.x < 0 && p2.x <= p1.x);
    if (forward) {
      const rawMidX = (p1.x + p2.x) / 2 + offset;
      const minMidX = Math.min(p1.x, p2.x);
      const maxMidX = Math.max(p1.x, p2.x);
      const midX = Math.abs(offset) > 1 ? Math.max(minMidX, Math.min(maxMidX, rawMidX)) : rawMidX;
      return simplifyOrthogonal([start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]);
    }
    const detY = Math.abs(offset) > 1 ? (start.y + end.y) / 2 + offset : Math.min(start.y, end.y) - 56;
    return simplifyOrthogonal([start, p1, { x: p1.x, y: detY }, { x: p2.x, y: detY }, p2, end]);
  }
  if (!hS && !hE) {
    const forward = (sn.y > 0 && p2.y >= p1.y) || (sn.y < 0 && p2.y <= p1.y);
    if (forward) {
      const rawMidY = (p1.y + p2.y) / 2 + offset;
      const minMidY = Math.min(p1.y, p2.y);
      const maxMidY = Math.max(p1.y, p2.y);
      const midY = Math.abs(offset) > 1 ? Math.max(minMidY, Math.min(maxMidY, rawMidY)) : rawMidY;
      return simplifyOrthogonal([start, { x: start.x, y: midY }, { x: end.x, y: midY }, end]);
    }
    const detX = Math.abs(offset) > 1 ? (start.x + end.x) / 2 + offset : Math.max(start.x, end.x) + 56;
    return simplifyOrthogonal([start, p1, { x: detX, y: p1.y }, { x: detX, y: p2.y }, p2, end]);
  }
  if (hS) {
    if (Math.abs(offset) > 1) {
      const mx = (start.x + end.x) / 2 + offset;
      return simplifyOrthogonal([start, { x: mx, y: start.y }, { x: mx, y: end.y }, end]);
    }
    const goodL = (sn.x > 0 && end.x >= p1.x) || (sn.x < 0 && end.x <= p1.x);
    if (goodL && ((dn.y < 0 && start.y <= p2.y) || (dn.y > 0 && start.y >= p2.y))) {
      return simplifyOrthogonal([start, { x: end.x, y: start.y }, end]);
    }
    return simplifyOrthogonal([start, p1, { x: p1.x, y: p2.y }, p2, end]);
  }
  if (Math.abs(offset) > 1) {
    const my = (start.y + end.y) / 2 + offset;
    return simplifyOrthogonal([start, { x: start.x, y: my }, { x: end.x, y: my }, end]);
  }
  const goodL = (sn.y > 0 && end.y >= p1.y) || (sn.y < 0 && end.y <= p1.y);
  if (goodL && ((dn.x < 0 && start.x <= p2.x) || (dn.x > 0 && start.x >= p2.x))) {
    return simplifyOrthogonal([start, { x: start.x, y: end.y }, end]);
  }
  return simplifyOrthogonal([start, p1, { x: p2.x, y: p1.y }, p2, end]);
}

/**
 * Compact visibility-grid A* obstacle-avoiding orthogonal router.
 * Prefers minimal bends and never slices through intermediate diagram nodes.
 */
function routeObstacleAvoidingOrthogonal(
  start: Point,
  end: Point,
  sp: CardinalPort,
  dp: CardinalPort,
  obstacles: Rect[],
  manualOffset: number,
  autoTrackOffset = 0,
): Point[] {
  if (Math.abs(manualOffset) > 1) {
    return fallbackOrthogonal(start, end, sp, dp, manualOffset);
  }

  // Try subtle parallel-track separation first when obstacle-free
  if (Math.abs(autoTrackOffset) >= 2) {
    const nudged = fallbackOrthogonal(start, end, sp, dp, autoTrackOffset);
    if (obstacles.length === 0 || !polylineHitsObstacles(nudged, obstacles)) {
      return nudged;
    }
  }

  // Fast path: check if simple fallback orthogonal path is completely obstacle-free
  const simple = fallbackOrthogonal(start, end, sp, dp, 0);
  if (obstacles.length === 0 || !polylineHitsObstacles(simple, obstacles)) {
    return simple;
  }

  // Build compact orthogonal visibility grid around stubs and obstacle margins
  const stub = 22;
  const pad = 16;
  const sn = portNormal(sp);
  const dn = portNormal(dp);
  const p1 = { x: Math.round(start.x + sn.x * stub), y: Math.round(start.y + sn.y * stub) };
  const p2 = { x: Math.round(end.x + dn.x * stub), y: Math.round(end.y + dn.y * stub) };

  const xsSet = new Set<number>([p1.x, p2.x, Math.round((p1.x + p2.x) / 2)]);
  const ysSet = new Set<number>([p1.y, p2.y, Math.round((p1.y + p2.y) / 2)]);

  const bMinX = Math.min(p1.x, p2.x) - 320;
  const bMaxX = Math.max(p1.x, p2.x) + 320;
  const bMinY = Math.min(p1.y, p2.y) - 320;
  const bMaxY = Math.max(p1.y, p2.y) + 320;

  const localObs: Rect[] = [];
  for (const r of obstacles) {
    if (r.x + r.w < bMinX || r.x > bMaxX || r.y + r.h < bMinY || r.y > bMaxY) continue;
    localObs.push(r);
    xsSet.add(Math.round(r.x - pad));
    xsSet.add(Math.round(r.x + r.w + pad));
    ysSet.add(Math.round(r.y - pad));
    ysSet.add(Math.round(r.y + r.h + pad));
  }

  const xs = Array.from(xsSet).sort((a, b) => a - b);
  const ys = Array.from(ysSet).sort((a, b) => a - b);
  if (xs.length > 56 || ys.length > 56) return simple;

  const startXi = xs.indexOf(p1.x);
  const startYi = ys.indexOf(p1.y);
  const endXi = xs.indexOf(p2.x);
  const endYi = ys.indexOf(p2.y);
  if (startXi < 0 || startYi < 0 || endXi < 0 || endYi < 0) return simple;

  const cols = xs.length;
  const key = (xi: number, yi: number, dir: number) => (yi * cols + xi) * 2 + dir;
  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const open: Array<{ k: number; xi: number; yi: number; dir: number; f: number; g: number }> = [];

  const initDir = sn.x !== 0 ? 0 : 1;
  const startK = key(startXi, startYi, initDir);
  dist.set(startK, 0);
  open.push({
    k: startK,
    xi: startXi,
    yi: startYi,
    dir: initDir,
    g: 0,
    f: Math.abs(p1.x - p2.x) + Math.abs(p1.y - p2.y),
  });

  const bendPenalty = 64;
  let goalK = -1;
  let guard = 0;

  while (open.length > 0 && guard++ < 1600) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (cur.xi === endXi && cur.yi === endYi) {
      goalK = cur.k;
      break;
    }
    if ((dist.get(cur.k) ?? Infinity) < cur.g) continue;

    const cx = xs[cur.xi];
    const cy = ys[cur.yi];
    const neighbors: Array<[number, number, number]> = [
      [cur.xi - 1, cur.yi, 0],
      [cur.xi + 1, cur.yi, 0],
      [cur.xi, cur.yi - 1, 1],
      [cur.xi, cur.yi + 1, 1],
    ];

    for (const [nxi, nyi, ndir] of neighbors) {
      if (nxi < 0 || nxi >= cols || nyi < 0 || nyi >= ys.length) continue;
      const nx = xs[nxi];
      const ny = ys[nyi];
      const isGoal = nxi === endXi && nyi === endYi;
      let blocked = false;
      for (const r of localObs) {
        if (!isGoal && pointInsideRect(nx, ny, r)) {
          blocked = true;
          break;
        }
        if (segmentIntersectsRect({ x: cx, y: cy }, { x: nx, y: ny }, r)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const stepCost = Math.abs(nx - cx) + Math.abs(ny - cy) + (ndir !== cur.dir ? bendPenalty : 0);
      const ng = cur.g + stepCost;
      const nk = key(nxi, nyi, ndir);
      if (ng < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, ng);
        prev.set(nk, cur.k);
        const h = Math.abs(nx - p2.x) + Math.abs(ny - p2.y);
        open.push({ k: nk, xi: nxi, yi: nyi, dir: ndir, g: ng, f: ng + h });
      }
    }
  }

  if (goalK < 0) return simple;

  const rev: Point[] = [];
  let k: number | undefined = goalK;
  while (k !== undefined) {
    const cell = Math.floor(k / 2);
    const yi = Math.floor(cell / cols);
    const xi = cell % cols;
    rev.push({ x: xs[xi], y: ys[yi] });
    k = prev.get(k);
  }
  rev.reverse();
  return simplifyOrthogonal([start, ...rev, end]);
}

function buildRoundedPolylinePath(pts: Point[], radius: number): string {
  if (pts.length < 2) return '';
  if (pts.length === 2 || radius <= 0.5) {
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const r = Math.min(radius, d1 * 0.45, d2 * 0.45);
    if (r < 1) {
      d += ` L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      continue;
    }
    const ax = curr.x - ((curr.x - prev.x) / d1) * r;
    const ay = curr.y - ((curr.y - prev.y) / d1) * r;
    const bx = curr.x + ((next.x - curr.x) / d2) * r;
    const by = curr.y + ((next.y - curr.y) / d2) * r;
    d += ` L ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function buildPolylineLabelCandidates(pts: Point[]): LabelAnchorCandidate[] {
  if (pts.length < 2) return [];
  const segs: Array<{ a: Point; b: Point; len: number; idx: number }> = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    segs.push({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y), idx: i });
  }
  segs.sort((s1, s2) => s2.len - s1.len || s1.idx - s2.idx);

  const candidates: LabelAnchorCandidate[] = [];
  const lerpPt = (a: Point, b: Point, t: number): Point => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });

  for (const seg of segs) {
    if (seg.len < 18 && candidates.length > 0) continue;
    const fractions = seg.len >= 96 ? [0.5, 0.34, 0.66, 0.22, 0.78] : seg.len >= 48 ? [0.5, 0.36, 0.64] : [0.5];
    for (const t of fractions) {
      candidates.push({
        point: lerpPt(seg.a, seg.b, t),
        segStart: seg.a,
        segEnd: seg.b,
      });
    }
  }
  return candidates;
}

export function routeConnector(
  conn: Connector,
  nodes: DiagramNode[],
  nodesMap: Map<string, DiagramNode>,
  roughMode: boolean,
  override?: ConnectorPortOverride,
): RoutedConnector {
  const parentIds = new Set<string>();
  for (const nd of nodes) {
    if (nd.parentId && nodesMap.has(nd.parentId)) parentIds.add(nd.parentId);
  }
  const leafNodes = nodes.filter(
    (nd) => nd.shape !== 'frame' && nd.shape !== 'swimlane' && nd.shape !== 'text' && !parentIds.has(nd.id),
  );

  const base = resolveEndpoints(conn, nodesMap, leafNodes);
  const sp = override?.startPort ?? base.sp;
  const dp = override?.endPort ?? base.dp;
  const start = override?.startPoint ?? base.start;
  const end = override?.endPoint ?? base.end;

  const rawRouting = (conn.routing || 'ortho').toLowerCase();
  const routing: RoutingMode =
    rawRouting === 'curved' || rawRouting === 'straight' || rawRouting === 'smoothstep'
      ? rawRouting
      : 'ortho';

  const isRough = conn.rough ?? roughMode;
  let points: Point[];
  let svgPath: string;
  let labelPoint: Point;
  let labelCandidates: LabelAnchorCandidate[] | undefined;
  let bendHandle: RoutedConnector['bendHandle'] = null;
  let startAngle = Math.atan2(start.y - end.y, start.x - end.x);
  let endAngle = Math.atan2(end.y - start.y, end.x - start.x);

  if (routing === 'straight') {
    points = [start, end];
    labelPoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    labelCandidates = buildPolylineLabelCandidates(points);
    svgPath = isRough
      ? roughPolylinePath(points, conn.id)
      : `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  } else if (routing === 'curved') {
    const sn = portNormal(sp);
    const dn = portNormal(dp);
    const dist = Math.max(48, Math.min(180, Math.hypot(end.x - start.x, end.y - start.y) * 0.42));
    const c1 = { x: start.x + sn.x * dist, y: start.y + sn.y * dist };
    const c2 = { x: end.x + dn.x * dist, y: end.y + dn.y * dist };
    points = [start, c1, c2, end];
    labelPoint = {
      x: 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x,
      y: 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y,
    };
    startAngle = Math.atan2(start.y - c1.y, start.x - c1.x);
    endAngle = Math.atan2(end.y - c2.y, end.x - c2.x);
    svgPath = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  } else {
    const obstacles: Rect[] = [];
    for (const nd of nodes) {
      if (nd.id === conn.fromId || nd.id === conn.toId) continue;
      if (nd.shape === 'text') continue;
      if (nd.shape === 'frame' || nd.shape === 'swimlane' || parentIds.has(nd.id)) {
        // Protect boundary frame's top-left header pill so wires route cleanly around subgraph titles
        const titleText = nd.subtitle ? `${nd.label} · ${nd.subtitle}` : nd.label;
        const pillW = Math.min(Math.max(92, Math.round(titleText.length * 7.0 + 36)), Math.max(92, nd.w - 24));
        obstacles.push({ x: nd.x + 8, y: nd.y + 6, w: pillW + 8, h: 30 });
        continue;
      }
      obstacles.push({ x: nd.x - 8, y: nd.y - 8, w: nd.w + 16, h: nd.h + 16 });
    }
    points = routeObstacleAvoidingOrthogonal(
      start,
      end,
      sp,
      dp,
      obstacles,
      Number(conn.orthoOffset || 0),
      override?.autoTrackOffset ?? 0,
    );

    labelCandidates = buildPolylineLabelCandidates(points);
    if (labelCandidates.length > 0) {
      labelPoint = labelCandidates[0].point;
    } else {
      labelPoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    }

    if (points.length >= 4) {
      const midIdx = Math.floor(points.length / 2);
      const ma = points[midIdx - 1];
      const mb = points[midIdx];
      bendHandle = {
        x: (ma.x + mb.x) / 2,
        y: (ma.y + mb.y) / 2,
        horizontal: Math.abs(mb.y - ma.y) >= Math.abs(mb.x - ma.x),
      };
    }

    const pNext = points[1] || end;
    const pPrev = points[points.length - 2] || start;
    startAngle = Math.atan2(start.y - pNext.y, start.x - pNext.x);
    endAngle = Math.atan2(end.y - pPrev.y, end.x - pPrev.x);
    const cornerRadius = routing === 'smoothstep' ? 14 : 10;
    svgPath = isRough
      ? roughPolylinePath(points, conn.id)
      : buildRoundedPolylinePath(points, cornerRadius);
  }

  return {
    id: conn.id,
    routing,
    points,
    start,
    end,
    startPort: sp,
    endPort: dp,
    startAngle,
    endAngle,
    labelPoint,
    ...(labelCandidates ? { labelCandidates } : {}),
    bendHandle,
    svgPath,
  };
}

/**
 * Batch-routes all connectors on a board, distributing multiple edges that share
 * the same `(nodeId, cardinalPort)` across distinct port slots (sorted by opposite
 * cross-axis position to eliminate port crossings) and gently separating parallel
 * orthogonal mid-trunks.
 */
export function routeAllConnectors(
  connectors: Connector[],
  nodes: DiagramNode[],
  nodesMap: Map<string, DiagramNode>,
  roughMode: boolean,
): RoutedConnector[] {
  if (connectors.length === 0) return [];

  interface PortSlotEntry {
    connIdx: number;
    side: 'start' | 'end';
    crossCoord: number;
  }

  const parentIds = new Set<string>();
  for (const nd of nodes) {
    if (nd.parentId && nodesMap.has(nd.parentId)) parentIds.add(nd.parentId);
  }
  const leafNodes = nodes.filter(
    (nd) => nd.shape !== 'frame' && nd.shape !== 'swimlane' && nd.shape !== 'text' && !parentIds.has(nd.id),
  );

  const resolved = connectors.map((c) => resolveEndpoints(c, nodesMap, leafNodes));
  const buckets = new Map<string, { node: DiagramNode; port: CardinalPort; entries: PortSlotEntry[] }>();

  const pushEntry = (
    node: DiagramNode | undefined,
    port: CardinalPort,
    otherPt: Point,
    connIdx: number,
    side: 'start' | 'end',
  ) => {
    if (!node) return;
    const key = `${node.id}\0${port}`;
    let b = buckets.get(key);
    if (!b) {
      b = { node, port, entries: [] };
      buckets.set(key, b);
    }
    const crossCoord = port === 'N' || port === 'S' ? otherPt.x : otherPt.y;
    b.entries.push({ connIdx, side, crossCoord });
  };

  for (let i = 0; i < connectors.length; i++) {
    const r = resolved[i];
    const dstCenter = r.dst ? { x: r.dst.x + r.dst.w / 2, y: r.dst.y + r.dst.h / 2 } : r.end;
    const srcCenter = r.src ? { x: r.src.x + r.src.w / 2, y: r.src.y + r.src.h / 2 } : r.start;
    pushEntry(r.src, r.sp, dstCenter, i, 'start');
    pushEntry(r.dst, r.dp, srcCenter, i, 'end');
  }

  const overrides: ConnectorPortOverride[] = connectors.map((_, i) => ({
    startPort: resolved[i].sp,
    endPort: resolved[i].dp,
    startPoint: resolved[i].start,
    endPoint: resolved[i].end,
    autoTrackOffset: 0,
  }));

  for (const { node, port, entries } of buckets.values()) {
    if (entries.length < 2) continue;
    entries.sort((a, b) => a.crossCoord - b.crossCoord || a.connIdx - b.connIdx);
    const maxSpan = usablePortSpan(node, port);
    const count = entries.length;
    const step = maxSpan > 0 ? Math.min(20, maxSpan / (count - 1)) : 0;
    const actualSpan = step * (count - 1);

    for (let idx = 0; idx < count; idx++) {
      const entry = entries[idx];
      const offset = count > 1 ? -actualSpan / 2 + idx * step : 0;
      const pt = computeOffsetPortPoint(node, port, offset);
      const ov = overrides[entry.connIdx];
      if (entry.side === 'start') {
        ov.startPoint = pt;
      } else {
        ov.endPoint = pt;
      }
      // 4-quadrant nested river-routing law (`trackStepSign = -sPrimary * sCross`)
      // separates parallel trunks while guaranteeing zero intra-bundle crossings.
      const r = resolved[entry.connIdx];
      const isVerticalPort = port === 'N' || port === 'S';
      const deltaPrimary = isVerticalPort ? r.end.y - r.start.y : r.end.x - r.start.x;
      const deltaCross = isVerticalPort ? r.end.x - r.start.x : r.end.y - r.start.y;
      if (Math.abs(deltaCross) > 8 && Math.abs(deltaPrimary) > 16) {
        const sPrimary = deltaPrimary >= 0 ? 1 : -1;
        const sCross = deltaCross >= 0 ? 1 : -1;
        const trackStepSign = -sPrimary * sCross;
        const trackNudge = Math.max(
          -18,
          Math.min(18, Math.round(trackStepSign * (idx - (count - 1) / 2) * 7)),
        );
        if (Math.abs(trackNudge) > Math.abs(ov.autoTrackOffset ?? 0)) {
          ov.autoTrackOffset = trackNudge;
        }
      }
    }
  }

  return connectors.map((c, i) => routeConnector(c, nodes, nodesMap, roughMode, overrides[i]));
}

/**
 * Generates an SVG path for an arrowhead / UML / ERD marker at (tip.x, tip.y)
 * pointing along `angle` (radians).
 */
export function buildMarkerPath(
  marker: string | undefined,
  tip: Point,
  angle: number,
): { d: string; filled: boolean } | null {
  if (!marker || marker === 'none') return null;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tr = (lx: number, ly: number) => ({
    x: tip.x + lx * cos - ly * sin,
    y: tip.y + lx * sin + ly * cos,
  });

  switch (marker) {
    case 'arrow': {
      const p1 = tr(-10, -4.5);
      const p2 = tr(-8, 0);
      const p3 = tr(-10, 4.5);
      return {
        d: `M ${tip.x.toFixed(1)} ${tip.y.toFixed(1)} L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)} Z`,
        filled: true,
      };
    }
    case 'open_arrow': {
      const p1 = tr(-10, -5);
      const p2 = tr(-10, 5);
      return {
        d: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${tip.x.toFixed(1)} ${tip.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
        filled: false,
      };
    }
    case 'circle':
    case 'hollow_circle': {
      const c = tr(-5, 0);
      const r = 4;
      return {
        d: `M ${(c.x - r).toFixed(1)} ${c.y.toFixed(1)} A ${r} ${r} 0 1 0 ${(c.x + r).toFixed(1)} ${c.y.toFixed(1)} A ${r} ${r} 0 1 0 ${(c.x - r).toFixed(1)} ${c.y.toFixed(1)} Z`,
        filled: marker === 'circle',
      };
    }
    case 'diamond':
    case 'filled_diamond':
    case 'hollow_diamond': {
      const p1 = tr(-6, -4.5);
      const p2 = tr(-12, 0);
      const p3 = tr(-6, 4.5);
      return {
        d: `M ${tip.x.toFixed(1)} ${tip.y.toFixed(1)} L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)} Z`,
        filled: marker !== 'hollow_diamond',
      };
    }
    case 'bar': {
      const p1 = tr(-5, -6);
      const p2 = tr(-5, 6);
      return {
        d: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
        filled: false,
      };
    }
    case 'crows_many':
    case 'crows_one_many':
    case 'crows_zero_many': {
      const b = tr(-11, 0);
      const t1 = tr(0, -6);
      const t2 = tr(0, 6);
      return {
        d: `M ${b.x.toFixed(1)} ${b.y.toFixed(1)} L ${t1.x.toFixed(1)} ${t1.y.toFixed(1)} M ${b.x.toFixed(1)} ${b.y.toFixed(1)} L ${t2.x.toFixed(1)} ${t2.y.toFixed(1)}`,
        filled: false,
      };
    }
    default: {
      const p1 = tr(-10, -4.5);
      const p2 = tr(-8, 0);
      const p3 = tr(-10, 4.5);
      return {
        d: `M ${tip.x.toFixed(1)} ${tip.y.toFixed(1)} L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)} Z`,
        filled: true,
      };
    }
  }
}

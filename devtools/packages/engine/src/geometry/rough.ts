import type { Point } from '../types.js';

/**
 * Deterministic fast PRNG (Mulberry32) keyed by element id so hand-drawn
 * rough strokes stay completely stable across renders, pans, and selections.
 */
function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: string): () => number {
  let a = hashString(seed) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jitter(rng: () => number, amp: number): number {
  return (rng() * 2 - 1) * amp;
}

function roughSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rng: () => number,
  roughness = 1.15,
): string {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 1) return '';
  const maxAmp = Math.min(2.6, Math.max(0.55, len * 0.012)) * roughness;
  const mid1x = x1 + (x2 - x1) * 0.35 + jitter(rng, maxAmp);
  const mid1y = y1 + (y2 - y1) * 0.35 + jitter(rng, maxAmp);
  const mid2x = x1 + (x2 - x1) * 0.72 + jitter(rng, maxAmp);
  const mid2y = y1 + (y2 - y1) * 0.72 + jitter(rng, maxAmp);
  const sx = x1 + jitter(rng, maxAmp * 0.45);
  const sy = y1 + jitter(rng, maxAmp * 0.45);
  const ex = x2 + jitter(rng, maxAmp * 0.45);
  const ey = y2 + jitter(rng, maxAmp * 0.45);
  return `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${mid1x.toFixed(1)} ${mid1y.toFixed(1)}, ${mid2x.toFixed(1)} ${mid2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

export function roughPolygonPath(
  points: Point[],
  seed: string,
  closed = true,
  roughness = 1.05,
): string {
  if (points.length < 2) return '';
  const rng = createRng(seed);
  const parts: string[] = [];
  const passes = 2;
  for (let pass = 0; pass < passes; pass++) {
    const r = pass === 0 ? roughness : roughness * 0.72;
    for (let i = 0; i < points.length - 1; i++) {
      parts.push(roughSegment(points[i].x, points[i].y, points[i + 1].x, points[i + 1].y, rng, r));
    }
    if (closed) {
      const last = points[points.length - 1];
      const first = points[0];
      parts.push(roughSegment(last.x, last.y, first.x, first.y, rng, r));
    }
  }
  return parts.join(' ');
}

export function roughRoundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  seed: string,
): string {
  const rad = Math.min(r, w / 2, h / 2);
  const pts: Point[] = [];
  const steps = rad > 14 ? 5 : 3;
  const pushArc = (cx: number, cy: number, startA: number, endA: number) => {
    for (let i = 0; i <= steps; i++) {
      const a = startA + ((endA - startA) * i) / steps;
      pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
    }
  };
  if (rad <= 2) {
    return roughPolygonPath(
      [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
      seed,
      true,
    );
  }
  pushArc(x + w - rad, y + rad, -Math.PI / 2, 0);
  pushArc(x + w - rad, y + h - rad, 0, Math.PI / 2);
  pushArc(x + rad, y + h - rad, Math.PI / 2, Math.PI);
  pushArc(x + rad, y + rad, Math.PI, Math.PI * 1.5);
  return roughPolygonPath(pts, seed, true, 0.9);
}

export function roughEllipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: string,
): string {
  const rng = createRng(seed);
  const segments = 20;
  const parts: string[] = [];
  for (let pass = 0; pass < 2; pass++) {
    const pts: Point[] = [];
    const amp = (pass === 0 ? 1.5 : 1.0) * Math.min(1.6, Math.max(0.6, Math.min(rx, ry) * 0.03));
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2 + (pass === 1 ? 0.08 : 0);
      pts.push({
        x: cx + Math.cos(a) * rx + jitter(rng, amp),
        y: cy + Math.sin(a) * ry + jitter(rng, amp),
      });
    }
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const mx = (prev.x + curr.x) / 2;
      const my = (prev.y + curr.y) / 2;
      d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)}, ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    parts.push(d);
  }
  return parts.join(' ');
}

export function roughPolylinePath(points: Point[], seed: string): string {
  return roughPolygonPath(points, seed, false, 0.9);
}

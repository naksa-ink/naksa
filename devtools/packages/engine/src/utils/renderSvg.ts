import type { BlueprintPlane, BoardSnapshot, Connector, DiagramNode, InkStroke, RenderSvgOptions, ThemeMode } from '../types.js';
import {
  buildMarkerPath,
  routeAllConnectors,
  type LabelAnchorCandidate,
} from '../geometry/router.js';
import {
  buildMetroBusBlueprint,
  planeAccentColor,
} from '../geometry/busBundler.js';
import { resolveBuiltInTechGlyph } from '../geometry/techIcons.js';
import { buildShapePaths, ensureReadableAccent, resolveNodeColors } from '../geometry/shapes.js';

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] || c);
}

export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Splits a node label into 1 or 2 balanced lines when it exceeds `maxCharsPerLine`,
 * preventing text overflow on decision diamonds, icons cards, and narrow shapes.
 */
function wrapLabelLines(rawLabel: string, maxCharsPerLine: number): string[] {
  const text = rawLabel.trim();
  if (!text || text.length <= maxCharsPerLine || !text.includes(' ')) {
    return [text];
  }

  const words = text.split(/\s+/);
  if (words.length <= 1) return [text];

  // Find split index minimizing max(line1.length, line2.length)
  let bestSplit = 1;
  let bestMaxLen = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(' ');
    const l2 = words.slice(i).join(' ');
    const worst = Math.max(l1.length, l2.length);
    if (worst < bestMaxLen) {
      bestMaxLen = worst;
      bestSplit = i;
    }
  }

  let line1 = words.slice(0, bestSplit).join(' ');
  let line2 = words.slice(bestSplit).join(' ');
  const hardCap = Math.max(maxCharsPerLine + 5, 16);
  if (line1.length > hardCap) line1 = `${line1.slice(0, hardCap - 1).trimEnd()}…`;
  if (line2.length > hardCap) line2 = `${line2.slice(0, hardCap - 1).trimEnd()}…`;
  return [line1, line2];
}

function shapeSupportsSideIcon(shape: string): boolean {
  return (
    shape !== 'decision' &&
    shape !== 'legal_clause' &&
    shape !== 'circle_event' &&
    shape !== 'c4_person' &&
    shape !== 'erd_entity' &&
    shape !== 'uml_class' &&
    shape !== 'text' &&
    shape !== 'frame' &&
    shape !== 'swimlane' &&
    shape !== 'sw_lifeline'
  );
}

/**
 * Deterministically places an edge-label pill near `anchor` (or sliding along
 * `candidatesOnWire` segments first) without colliding with nodes, frame title pills,
 * or already-placed edge labels.
 */
export function resolveEdgeLabelPosition(
  anchor: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
  labelWidth: number,
  labelHeight: number,
  placed: LabelBox[],
  candidatesOnWire?: LabelAnchorCandidate[],
): { x: number; y: number } {
  const padX = 4;
  const padY = 3;
  const makeBox = (cx: number, cy: number): LabelBox => ({
    x: cx - labelWidth / 2 - padX,
    y: cy - labelHeight / 2 - padY,
    w: labelWidth + padX * 2,
    h: labelHeight + padY * 2,
  });

  const fits = (cx: number, cy: number): boolean => {
    const box = makeBox(cx, cy);
    for (let i = 0; i < placed.length; i++) {
      if (boxesOverlap(box, placed[i])) return false;
    }
    return true;
  };

  const wireAnchors: LabelAnchorCandidate[] =
    candidatesOnWire && candidatesOnWire.length > 0
      ? candidatesOnWire
      : [{ point: anchor, segStart: start, segEnd: end }];

  // 1. First prefer sliding directly ON the connector's own segments (zero detachment!)
  for (const cand of wireAnchors) {
    const cx = Math.round(cand.point.x * 10) / 10;
    const cy = Math.round(cand.point.y * 10) / 10;
    if (fits(cx, cy)) {
      placed.push(makeBox(cx, cy));
      return { x: cx, y: cy };
    }
  }

  // 2. Try perpendicular / tangential offsets around each candidate segment
  const stepY = labelHeight + 5;
  for (const cand of wireAnchors.slice(0, 4)) {
    const dx = cand.segEnd.x - cand.segStart.x;
    const dy = cand.segEnd.y - cand.segStart.y;
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty;
    const ny = tx;

    const offsets: Array<[number, number]> = [
      [nx * stepY, ny * stepY],
      [-nx * stepY, -ny * stepY],
      [0, -stepY],
      [0, stepY],
      [tx * 36, ty * 36],
      [-tx * 36, -ty * 36],
      [nx * stepY * 1.85, ny * stepY * 1.85],
      [-nx * stepY * 1.85, -ny * stepY * 1.85],
    ];

    for (const [ox, oy] of offsets) {
      const cx = Math.round((cand.point.x + ox) * 10) / 10;
      const cy = Math.round((cand.point.y + oy) * 10) / 10;
      if (fits(cx, cy)) {
        placed.push(makeBox(cx, cy));
        return { x: cx, y: cy };
      }
    }
  }

  // 3. Tightly leashed spiral fallback around primary anchor (max 2 rings / ~48px)
  // so edge labels stay visually bound to their wire instead of floating outside frames.
  const maxLeash = Math.max(44, stepY * 1.9);
  for (let ring = 2; ring <= 3; ring++) {
    const r = Math.min(maxLeash, stepY * ring * 0.72);
    const ringOffsets: Array<[number, number]> = [
      [0, -r],
      [0, r],
      [-r, 0],
      [r, 0],
      [r * 0.72, -r * 0.72],
      [-r * 0.72, -r * 0.72],
      [r * 0.72, r * 0.72],
      [-r * 0.72, r * 0.72],
    ];
    for (const [ox, oy] of ringOffsets) {
      const cx = Math.round((anchor.x + ox) * 10) / 10;
      const cy = Math.round((anchor.y + oy) * 10) / 10;
      if (fits(cx, cy)) {
        placed.push(makeBox(cx, cy));
        return { x: cx, y: cy };
      }
    }
  }

  // Last resort: stay directly anchored on the wire midpoint (avoiding detached floating pills)
  const fallback = { x: Math.round(anchor.x * 10) / 10, y: Math.round(anchor.y * 10) / 10 };
  placed.push(makeBox(fallback.x, fallback.y));
  return fallback;
}

export function buildExportSvgString(
  nodes: DiagramNode[],
  connectors: Connector[],
  strokes: InkStroke[],
  theme: ThemeMode,
  roughMode: boolean,
  includeWatermark = false,
  padding = 48,
  includeGridPattern = true,
  busBundling = true,
  activePlane: BlueprintPlane | 'all' = 'all',
): string {
  const pad = Math.max(0, padding);
  const watermarkExtraH = includeWatermark ? 26 : 0;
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
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  const nodesMap = new Map(nodes.map((n) => [n.id, n]));
  const initialRouted = routeAllConnectors(connectors, nodes, nodesMap, roughMode);
  const metro = buildMetroBusBlueprint(
    connectors,
    nodes,
    nodesMap,
    initialRouted,
    theme,
    busBundling && !roughMode,
  );
  const routedConnectors = metro.routed;

  // Expand canvas bounds if any routed orthogonal detour or peripheral bus rail extends outside node boxes
  for (const rc of routedConnectors) {
    for (const pt of rc.points) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }
  for (const tb of metro.trunkBadges) {
    minY = Math.min(minY, tb.y - 16);
    maxY = Math.max(maxY, tb.y + 18);
  }

  if (!Number.isFinite(minX)) {
    minX = -300;
    minY = -200;
    maxX = 300;
    maxY = 200;
  }

  const vx = Math.round(minX - pad);
  const vy = Math.round(minY - pad);
  const vw = Math.max(260, Math.round(maxX - minX + pad * 2));
  const vh = Math.max(180, Math.round(maxY - minY + pad * 2 + watermarkExtraH));

  const bg = theme === 'light' ? '#FFFFFF' : '#0B0D12';
  const gridDot = theme === 'light' ? '#CBD5E1' : '#232836';
  const gridDotOpacity = theme === 'light' ? '0.52' : '0.62';
  const defaultEdgeColor = theme === 'light' ? '#64748B' : '#94A3B8';
  const strongEdgeColor = theme === 'light' ? '#475569' : '#CBD5E1';
  const fontFamily = "Inter, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif";

  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && nodesMap.has(n.parentId)) parentIds.add(n.parentId);
  }
  const isBoundary = (n: DiagramNode): boolean =>
    n.shape === 'frame' || n.shape === 'swimlane' || parentIds.has(n.id);

  const depthOf = (n: DiagramNode): number => {
    let d = 0;
    let cur = n.parentId;
    while (cur && nodesMap.has(cur) && d < 32) {
      d++;
      cur = nodesMap.get(cur)?.parentId;
    }
    return d;
  };

  const boundaryNodes = nodes
    .filter(isBoundary)
    .sort((a, b) => depthOf(a) - depthOf(b) || (a.zIndex ?? 0) - (b.zIndex ?? 0));
  const regularNodes = nodes
    .filter((n) => !isBoundary(n))
    .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));

  const parts: string[] = [];

  // 0. Definitions: subtle architectural dot-grid (vector-fast, zero Gaussian blur filters)
  if (includeGridPattern) {
    parts.push('<defs>');
    parts.push(
      `<pattern id="nx-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="0.95" fill="${gridDot}" fill-opacity="${gridDotOpacity}"/></pattern>`,
    );
    parts.push('</defs>');
  }

  parts.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${bg}"/>`);
  if (includeGridPattern) {
    parts.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#nx-dot-grid)"/>`);
  }

  // Pre-seed label collision obstacles:
  // - `strictNodeObstacles`: full node box + 4px margin (preferred 1st pass so labels don't touch borders)
  // - `innerNodeObstacles`: node text/icon core (inset by 12px horizontally & 8px vertically) so when two
  //   connected nodes sit across a tight gap, a compact label pill stays ON its own wire rather than
  //   detaching 80px outside the subgraph!
  const staticHeaderAndLabelObstacles: LabelBox[] = [];
  const strictNodeObstacles: Array<{ id: string; box: LabelBox; innerBox: LabelBox }> = [];
  for (const n of regularNodes) {
    strictNodeObstacles.push({
      id: n.id,
      box: { x: n.x - 4, y: n.y - 4, w: n.w + 8, h: n.h + 8 },
      innerBox: {
        x: n.x + Math.min(14, n.w * 0.12),
        y: n.y + Math.min(10, n.h * 0.16),
        w: Math.max(24, n.w - Math.min(28, n.w * 0.24)),
        h: Math.max(18, n.h - Math.min(20, n.h * 0.32)),
      },
    });
  }

  // 1. Nested frame/boundary containers (Layer 1 — Apple/Linear Bento Zone Surfaces)
  const boundaryPalette =
    theme === 'light'
      ? [
          { stroke: '#C7D2FE', accent: '#4F46E5', fill: '#F4F6FC', dot: '#4F46E5' },
          { stroke: '#BAE6FD', accent: '#0284C7', fill: '#F2F8FD', dot: '#0284C7' },
          { stroke: '#A7F3D0', accent: '#059669', fill: '#F1FAF6', dot: '#059669' },
          { stroke: '#DDD6FE', accent: '#7C3AED', fill: '#F6F4FE', dot: '#7C3AED' },
          { stroke: '#FDE68A', accent: '#D97706', fill: '#FEFBF2', dot: '#D97706' },
          { stroke: '#99F6E4', accent: '#0D9488', fill: '#F1FBF9', dot: '#0D9488' },
          { stroke: '#FBCFE8', accent: '#DB2777', fill: '#FDF3F8', dot: '#DB2777' },
          { stroke: '#BFDBFE', accent: '#2563EB', fill: '#F2F6FD', dot: '#2563EB' },
        ]
      : [
          { stroke: '#2E3354', accent: '#818CF8', fill: '#131524', dot: '#818CF8' },
          { stroke: '#1E3A52', accent: '#38BDF8', fill: '#101823', dot: '#38BDF8' },
          { stroke: '#183D32', accent: '#34D399', fill: '#0F1B18', dot: '#34D399' },
          { stroke: '#352A54', accent: '#A78BFA', fill: '#161324', dot: '#A78BFA' },
          { stroke: '#453518', accent: '#FBBF24', fill: '#1D1811', dot: '#FBBF24' },
          { stroke: '#193E3E', accent: '#2DD4BF', fill: '#0F1C1D', dot: '#2DD4BF' },
          { stroke: '#48213A', accent: '#F472B6', fill: '#1E121A', dot: '#F472B6' },
          { stroke: '#1F3456', accent: '#60A5FA', fill: '#111824', dot: '#60A5FA' },
        ];

  const pendingBoundaryHeaders: string[] = [];
  const childCountByParent = new Map<string, number>();
  for (const rn of regularNodes) {
    if (rn.parentId) {
      childCountByParent.set(rn.parentId, (childCountByParent.get(rn.parentId) ?? 0) + 1);
    }
  }

  const namedBoundaryTints: Record<string, { stroke: string; accent: string; fill: string; dot: string }> =
    theme === 'light'
      ? {
          indigo: { stroke: '#C7D2FE', accent: '#4F46E5', fill: '#F4F6FC', dot: '#4F46E5' },
          blue: { stroke: '#BAE6FD', accent: '#0284C7', fill: '#F2F7FD', dot: '#0284C7' },
          rose: { stroke: '#FECDD3', accent: '#E11D48', fill: '#FDF3F5', dot: '#E11D48' },
          violet: { stroke: '#DDD6FE', accent: '#7C3AED', fill: '#F6F4FE', dot: '#7C3AED' },
          emerald: { stroke: '#A7F3D0', accent: '#059669', fill: '#F1FAF6', dot: '#059669' },
          amber: { stroke: '#FDE68A', accent: '#D97706', fill: '#FEFBF2', dot: '#D97706' },
          teal: { stroke: '#99F6E4', accent: '#0D9488', fill: '#F1FBF9', dot: '#0D9488' },
        }
      : {
          indigo: { stroke: '#2E3354', accent: '#818CF8', fill: '#131524', dot: '#818CF8' },
          blue: { stroke: '#1E3A52', accent: '#38BDF8', fill: '#101823', dot: '#38BDF8' },
          rose: { stroke: '#4C202C', accent: '#FB7185', fill: '#1F1217', dot: '#FB7185' },
          violet: { stroke: '#352A54', accent: '#A78BFA', fill: '#161324', dot: '#A78BFA' },
          emerald: { stroke: '#183D32', accent: '#34D399', fill: '#0F1B18', dot: '#34D399' },
          amber: { stroke: '#453518', accent: '#FBBF24', fill: '#1D1811', dot: '#FBBF24' },
          teal: { stroke: '#193E3E', accent: '#2DD4BF', fill: '#0F1C1D', dot: '#2DD4BF' },
        };

  for (let bi = 0; bi < boundaryNodes.length; bi++) {
    const n = boundaryNodes[bi];
    const depth = depthOf(n);
    const colors = resolveNodeColors(n, theme);
    const explicitNamedTint = n.color ? namedBoundaryTints[n.color] : undefined;
    const useAutoTint = !n.color || n.color === 'neutral';
    const tint = explicitNamedTint ?? (useAutoTint ? boundaryPalette[bi % boundaryPalette.length] : null);
    const frameFill = tint ? tint.fill : colors.fill;
    const frameStroke = tint ? tint.stroke : colors.stroke;
    const dotColor = tint ? tint.dot : colors.accent || colors.stroke;
    const dash = n.strokeStyle === 'dotted' ? 'stroke-dasharray="2.5 4"' : depth > 0 ? 'stroke-dasharray="5 3"' : '';
    const fillOpacity = theme === 'light' ? (depth > 0 ? '0.94' : '0.88') : depth > 0 ? '0.88' : '0.80';
    const pillBg = theme === 'light' ? '#FFFFFF' : '#181B24';
    const kidCount = childCountByParent.get(n.id) ?? 0;
    const countSuffix = kidCount > 0 ? ` · ${kidCount}` : '';
    const maxPillW = Math.max(120, n.w - 28);
    const maxHeaderChars = Math.max(12, Math.floor((maxPillW - 34) / 6.35));
    let displayLabel = n.label;
    let displaySub = n.subtitle ?? '';
    if (displayLabel.length + countSuffix.length > maxHeaderChars) {
      displaySub = '';
      const allowLbl = Math.max(8, maxHeaderChars - countSuffix.length);
      if (displayLabel.length > allowLbl) {
        displayLabel = `${displayLabel.slice(0, allowLbl - 1).trimEnd()}…`;
      }
    } else if (displaySub) {
      const remainForSub = maxHeaderChars - displayLabel.length - countSuffix.length - 3;
      if (remainForSub < 6) {
        displaySub = '';
      } else if (displaySub.length > remainForSub) {
        displaySub = `${displaySub.slice(0, remainForSub - 1).trimEnd()}…`;
      }
    }
    const titleText = displaySub
      ? `${displayLabel} · ${displaySub}${countSuffix}`
      : `${displayLabel}${countSuffix}`;
    const pillW = Math.min(Math.max(108, Math.round(titleText.length * 6.45 + 38)), maxPillW);

    staticHeaderAndLabelObstacles.push({
      x: n.x + 12,
      y: n.y + 10,
      w: pillW + 10,
      h: 28,
    });

    parts.push(`<g transform="translate(${n.x}, ${n.y})" data-node-id="${escapeXml(n.id)}" data-boundary-id="${escapeXml(n.id)}">`);
    parts.push(
      `<rect x="0" y="0" width="${n.w}" height="${n.h}" rx="20" fill="${frameFill}" fill-opacity="${fillOpacity}" stroke="${frameStroke}" stroke-width="${n.strokeWidth || 1.35}" ${dash}/>`,
    );
    parts.push('</g>');

    pendingBoundaryHeaders.push(
      `<g transform="translate(${n.x}, ${n.y})" data-boundary-header="${escapeXml(n.id)}">` +
        `<rect x="14" y="12" width="${pillW}" height="24" rx="7" fill="${pillBg}" fill-opacity="0.96" stroke="${frameStroke}" stroke-width="1"/>` +
        `<circle cx="25" cy="24" r="3.2" fill="${dotColor}"/>` +
        `<text x="34" y="27.8" font-family="${fontFamily}" font-size="11.3" font-weight="600" letter-spacing="-0.15" fill="${colors.text}">${escapeXml(displayLabel)}${
          displaySub
            ? `<tspan font-weight="400" fill="${colors.mutedText}"> · ${escapeXml(displaySub)}</tspan>`
            : ''
        }${
          kidCount > 0
            ? `<tspan font-weight="600" fill="${dotColor}"> · ${kidCount}</tspan>`
            : ''
        }</text>` +
        `</g>`,
    );
  }

  // 2. Connector Paths & Arrowheads ONLY (Layer 2 — drawn behind nodes and behind edge label pills!)
  const pendingEdgeLabels: Array<{
    edgeId: string;
    lines: string[];
    col: string;
    labelW: number;
    labelH: number;
    pos: { x: number; y: number };
  }> = [];
  const placedLabelPills: LabelBox[] = [...staticHeaderAndLabelObstacles];

  const tryPlaceOnWireOnly = (
    cands: LabelAnchorCandidate[],
    lw: number,
    lh: number,
    obstacles: LabelBox[],
  ): { x: number; y: number } | null => {
    const padX = 3;
    const padY = 2.5;
    for (const cand of cands) {
      const cx = Math.round(cand.point.x * 10) / 10;
      const cy = Math.round(cand.point.y * 10) / 10;
      const box: LabelBox = {
        x: cx - lw / 2 - padX,
        y: cy - lh / 2 - padY,
        w: lw + padX * 2,
        h: lh + padY * 2,
      };
      let hit = false;
      for (let i = 0; i < obstacles.length; i++) {
        if (boxesOverlap(box, obstacles[i])) {
          hit = true;
          break;
        }
      }
      if (!hit) return { x: cx, y: cy };
    }
    return null;
  };

  const bridgesByUpper = new Map<number, Array<{ x: number; y: number }>>();
  for (const br of metro.bridges) {
    if (!bridgesByUpper.has(br.upperEdgeIndex)) bridgesByUpper.set(br.upperEdgeIndex, []);
    bridgesByUpper.get(br.upperEdgeIndex)!.push({ x: br.x, y: br.y });
  }

  const calmWireColor = (pl: BlueprintPlane): string => {
    if (theme === 'light') {
      switch (pl) {
        case 'sync':
          return '#475569';
        case 'async':
          return '#6D28D9';
        case 'data':
          return '#0F766E';
        case 'telemetry':
          return '#0284C7';
      }
    }
    switch (pl) {
      case 'sync':
        return '#94A3B8';
      case 'async':
        return '#A78BFA';
      case 'data':
        return '#2DD4BF';
      case 'telemetry':
        return '#38BDF8';
    }
  };

  for (let ci = 0; ci < connectors.length; ci++) {
    const c = connectors[ci];
    const geom = routedConnectors[ci];
    const plane = metro.planes[ci];
    const planeDimmed = activePlane !== 'all' && activePlane !== plane;
    const sw = c.width || (plane === 'sync' ? 1.55 : 1.45);
    const usePlaneTint = !c.color && connectors.length >= 6;
    const col = c.color
      ? ensureReadableAccent(c.color, theme)
      : usePlaneTint
        ? calmWireColor(plane)
        : sw >= 2.4
          ? strongEdgeColor
          : defaultEdgeColor;
    const dash =
      c.dash === 'dashed'
        ? 'stroke-dasharray="5 4"'
        : c.dash === 'dotted'
          ? 'stroke-dasharray="2.5 4"'
          : '';
    const strokeOpacity = planeDimmed
      ? '0.12'
      : plane === 'telemetry'
        ? '0.58'
        : c.dash === 'dashed' || c.dash === 'dotted'
          ? '0.68'
          : '0.78';

    parts.push(`<g data-edge-id="${escapeXml(c.id)}" data-plane="${plane}">`);
    // Architectural 7px crossing bridge halo gaps under this upper horizontal wire
    const upperBridges = bridgesByUpper.get(ci);
    if (upperBridges && !planeDimmed) {
      for (const ub of upperBridges) {
        parts.push(
          `<circle cx="${ub.x}" cy="${ub.y}" r="4.2" fill="${bg}"/>`,
        );
      }
    }
    parts.push(
      `<path d="${geom.svgPath}" fill="none" stroke="${col}" stroke-opacity="${strokeOpacity}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" ${dash}/>`,
    );
    const endM = geom.suppressEndMarker
      ? null
      : buildMarkerPath(c.endMarker ?? 'arrow', geom.end, geom.endAngle);
    if (endM) {
      parts.push(
        `<path d="${endM.d}" fill="${endM.filled ? col : bg}" fill-opacity="${strokeOpacity}" stroke="${col}" stroke-opacity="${strokeOpacity}" stroke-width="${Math.min(sw, 2)}" stroke-linejoin="round"/>`,
      );
    }
    const startM = geom.suppressStartMarker
      ? null
      : buildMarkerPath(c.startMarker, geom.start, geom.startAngle);
    if (startM) {
      parts.push(
        `<path d="${startM.d}" fill="${startM.filled ? col : bg}" fill-opacity="${strokeOpacity}" stroke="${col}" stroke-opacity="${strokeOpacity}" stroke-width="${Math.min(sw, 2)}" stroke-linejoin="round"/>`,
      );
    }
    parts.push('</g>');

    if (planeDimmed || metro.railSubsumedIndices.has(ci)) continue;

    const effectiveEdgeLabel = metro.labelOverrides?.get(ci) ?? c.label;
    if (effectiveEdgeLabel && effectiveEdgeLabel.trim().length > 0) {
      const cleanLabel = effectiveEdgeLabel.trim();
      const singleW = Math.round(cleanLabel.length * 6.9 + 18);
      const singleH = 21;
      const rawWireCands: LabelAnchorCandidate[] =
        geom.labelCandidates && geom.labelCandidates.length > 0
          ? geom.labelCandidates
          : [{ point: geom.labelPoint, segStart: geom.start, segEnd: geom.end }];
      // Keep ERD / crow's-foot edge pills clear of cardinality markers at short connector endpoints
      const hasErdMarkers =
        (c.startMarker && /crow|one|many/i.test(c.startMarker)) ||
        (c.endMarker && /crow|one|many/i.test(c.endMarker));
      const wireCands = hasErdMarkers
        ? rawWireCands.filter(
            (cand) =>
              Math.hypot(cand.point.x - geom.start.x, cand.point.y - geom.start.y) >= 22 &&
              Math.hypot(cand.point.x - geom.end.x, cand.point.y - geom.end.y) >= 22,
          )
        : rawWireCands;
      const effectiveWireCands = wireCands.length > 0 ? wireCands : rawWireCands;

      const allStrictObstacles: LabelBox[] = [
        ...placedLabelPills,
        ...strictNodeObstacles.map((o) => o.box),
      ];

      // On very short ERD connectors where the pill would cover crow's-foot markers, prefer
      // placing the pill cleanly just above the connector line instead of right over the markers.
      const totalSpan = Math.hypot(geom.end.x - geom.start.x, geom.end.y - geom.start.y);
      const isTightErdSpan = Boolean(hasErdMarkers && totalSpan < singleW + 34);

      // Tier 1: Single-line pill directly ON the wire with full strict clearance
      let chosenLines = [cleanLabel];
      let chosenW = singleW;
      let chosenH = singleH;
      let chosenPos = isTightErdSpan
        ? null
        : tryPlaceOnWireOnly(effectiveWireCands, singleW, singleH, allStrictObstacles);

      // Tier 2: Compact 2-line wrapped pill directly ON the wire when label has 2+ words (>10 chars)
      const wrappedTwo =
        cleanLabel.length > 10 && cleanLabel.includes(' ')
          ? wrapLabelLines(cleanLabel, Math.max(6, Math.ceil(cleanLabel.length * 0.54)))
          : [cleanLabel];
      const twoLineMaxChars = Math.max(...wrappedTwo.map((l) => l.length));
      const twoW = Math.round(twoLineMaxChars * 6.6 + 16);
      const twoH = 31;

      if (!chosenPos && !isTightErdSpan && wrappedTwo.length > 1) {
        const twoPosStrict = tryPlaceOnWireOnly(effectiveWireCands, twoW, twoH, allStrictObstacles);
        if (twoPosStrict) {
          chosenLines = wrappedTwo;
          chosenW = twoW;
          chosenH = twoH;
          chosenPos = twoPosStrict;
        }
      }

      // Tier 3: Allow slight margin overlap on the edge's OWN source/target border padding (never text/icons
      // and never other nodes or labels!) so tight adjacent-node arrows keep their label pinned on the wire!
      if (!chosenPos && !isTightErdSpan) {
        const relaxedOwnEndpointObstacles: LabelBox[] = [
          ...placedLabelPills,
          ...strictNodeObstacles.map((o) =>
            o.id === c.fromId || o.id === c.toId ? o.innerBox : o.box,
          ),
        ];
        if (wrappedTwo.length > 1) {
          const twoPosRelaxed = tryPlaceOnWireOnly(effectiveWireCands, twoW, twoH, relaxedOwnEndpointObstacles);
          if (twoPosRelaxed) {
            chosenLines = wrappedTwo;
            chosenW = twoW;
            chosenH = twoH;
            chosenPos = twoPosRelaxed;
          }
        }
        if (!chosenPos) {
          const onePosRelaxed = tryPlaceOnWireOnly(effectiveWireCands, singleW, singleH, relaxedOwnEndpointObstacles);
          if (onePosRelaxed) {
            chosenPos = onePosRelaxed;
          }
        }
      }

      // Tier 4: Full perpendicular/spiral collision-free search
      if (!chosenPos) {
        if (wrappedTwo.length > 1) {
          chosenLines = wrappedTwo;
          chosenW = twoW;
          chosenH = twoH;
        }
        const tempObstacles = [...allStrictObstacles];
        chosenPos = resolveEdgeLabelPosition(
          geom.labelPoint,
          geom.start,
          geom.end,
          chosenW,
          chosenH,
          tempObstacles,
          geom.labelCandidates,
        );
      }

      placedLabelPills.push({
        x: chosenPos.x - chosenW / 2 - 3,
        y: chosenPos.y - chosenH / 2 - 2.5,
        w: chosenW + 6,
        h: chosenH + 5,
      });

      pendingEdgeLabels.push({
        edgeId: c.id,
        lines: chosenLines,
        col,
        labelW: chosenW,
        labelH: chosenH,
        pos: chosenPos,
      });
    }
  }

  // 2.4. Metro Manifold Solder Junction Dots & Bus Rail Badges
  for (const jd of metro.junctions) {
    if (activePlane !== 'all' && activePlane !== jd.plane) continue;
    parts.push(
      `<circle cx="${jd.x}" cy="${jd.y}" r="3.4" fill="${bg}" stroke="${jd.color}" stroke-width="1.8"/>`,
      `<circle cx="${jd.x}" cy="${jd.y}" r="1.5" fill="${jd.color}"/>`,
    );
  }
  for (const tb of metro.trunkBadges) {
    if (activePlane !== 'all' && activePlane !== tb.plane) continue;
    const tbW = Math.round(tb.text.length * 6.5 + 22);
    const tbBg = theme === 'light' ? '#F0F9FF' : '#0F1D2D';
    parts.push(
      `<g data-bus-trunk="${tb.plane}">`,
      `<rect x="${Math.round(tb.x - tbW / 2)}" y="${tb.y - 11}" width="${tbW}" height="22" rx="11" fill="${tbBg}" stroke="${tb.color}" stroke-width="1.25"/>`,
      `<text x="${tb.x}" y="${tb.y + 3.8}" text-anchor="middle" font-family="${fontFamily}" font-size="10.2" font-weight="700" letter-spacing="0.4" fill="${tb.color}">${escapeXml(tb.text)}</text>`,
      `</g>`,
    );
  }

  // 2.5. Frame Header Title Pills (rendered above connector paths so wires never strike through subgraph titles!)
  for (const hdr of pendingBoundaryHeaders) {
    parts.push(hdr);
  }

  // 3. Regular Nodes (Layer 3 — Apple/Linear Clean Surface Cards with Tinted Squircle Icon Wells)
  const vecShadowColor = theme === 'light' ? '#0F172A' : '#000000';
  const vecShadowOpacity = theme === 'light' ? '0.055' : '0.42';
  const cardSurfaceFill = theme === 'light' ? '#FFFFFF' : '#161821';
  const cardHairlineBorder = theme === 'light' ? '#DCE2EC' : '#2A2F3D';
  const primaryTextCol = theme === 'light' ? '#0F172A' : '#F8FAFC';
  const secondaryTextCol = theme === 'light' ? '#64748B' : '#94A3B8';

  const isEditorialCardShape = (sh: string): boolean =>
    sh === 'c4_container' ||
    sh === 'rounded_process' ||
    sh === 'process' ||
    sh === 'icon_card' ||
    sh === 'sw_queue' ||
    sh === 'sw_cloud' ||
    sh === 'sw_gateway';

  for (const n of regularNodes) {
    const colors = resolveNodeColors(n, theme);
    const isNodeRough = n.rough ?? roughMode;
    const editorialCard = !isNodeRough && !n.fill && isEditorialCardShape(String(n.shape));
    const paths = editorialCard
      ? buildShapePaths('rounded_process', n.w, n.h, false, n.id)
      : buildShapePaths(n.shape, n.w, n.h, isNodeRough, n.id);
    const dash =
      n.strokeStyle === 'dashed'
        ? 'stroke-dasharray="5 4"'
        : n.strokeStyle === 'dotted'
          ? 'stroke-dasharray="2 4"'
          : '';
    const rawIcon = n.iconSvg || n.svgBody || resolveBuiltInTechGlyph(n.label, n.subtitle, String(n.shape));
    const showSideIcon = Boolean(rawIcon) && shapeSupportsSideIcon(n.shape);
    const useShadow = !isNodeRough && n.shape !== 'text' && n.shape !== 'sw_lifeline';

    parts.push(`<g transform="translate(${n.x}, ${n.y})" data-node-id="${escapeXml(n.id)}">`);
    if (editorialCard) {
      if (useShadow) {
        parts.push(
          `<rect x="0.5" y="3" width="${n.w - 1}" height="${n.h - 1}" rx="12" fill="${vecShadowColor}" fill-opacity="${vecShadowOpacity}"/>`,
        );
      }
      parts.push(
        `<rect x="0" y="0" width="${n.w}" height="${n.h}" rx="12" fill="${cardSurfaceFill}" stroke="${cardHairlineBorder}" stroke-width="1.2" ${dash}/>`,
      );
      // Subtle top accent hairline (3px inset) matching node semantic color
      parts.push(
        `<line x1="13" y1="0.75" x2="41" y2="0.75" stroke="${colors.accent}" stroke-width="2" stroke-opacity="0.82" stroke-linecap="round"/>`,
      );
    } else {
      if (paths.fillPath) {
        if (useShadow) {
          parts.push(
            `<path d="${paths.fillPath}" transform="translate(0, 2.2)" fill="${vecShadowColor}" fill-opacity="${vecShadowOpacity}"/>`,
          );
        }
        parts.push(`<path d="${paths.fillPath}" fill="${colors.fill}"/>`);
      }
      if (paths.main) {
        parts.push(
          `<path d="${paths.main}" fill="none" stroke="${colors.stroke}" stroke-width="${n.strokeWidth || 1.35}" ${dash}/>`,
        );
      }
      if (paths.detail) {
        parts.push(
          `<path d="${paths.detail}" fill="none" stroke="${colors.stroke}" stroke-width="1.1" stroke-opacity="0.65"/>`,
        );
      }
    }

    if (showSideIcon && rawIcon) {
      const iconStroke = colors.accent;
      const badgeSize = editorialCard ? 32 : 28;
      const iconX = editorialCard
        ? 13
        : n.shape === 'sw_gateway' || n.shape === 'preparation' || n.shape === 'subroutine'
          ? 16
          : 11;
      const badgeY = Math.round((n.h - badgeSize) / 2 + (n.shape === 'database' ? 3 : 0));
      const offsetInner = Math.round((badgeSize - 24) / 2);
      parts.push(
        `<rect x="${iconX}" y="${badgeY}" width="${badgeSize}" height="${badgeSize}" rx="8.5" fill="${iconStroke}" fill-opacity="${theme === 'light' ? '0.10' : '0.18'}" stroke="${iconStroke}" stroke-opacity="0.22" stroke-width="0.9"/>`,
      );
      parts.push(
        `<g transform="translate(${iconX + offsetInner}, ${badgeY + offsetInner})" fill="none" stroke="${iconStroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${rawIcon}</g>`,
      );
    }

    // Specialized compartment rendering for ERD tables and UML classes when fields/methods exist
    if (n.shape === 'erd_entity' && n.fields && n.fields.length > 0) {
      parts.push(
        `<text x="${n.w / 2}" y="20" text-anchor="middle" font-family="${fontFamily}" font-size="13" font-weight="600" fill="${colors.text}">${escapeXml(n.label)}</text>`,
      );
      const maxVisibleRows = Math.max(1, Math.min(n.fields.length, Math.floor((n.h - 34) / 21)));
      const hasOverflow = n.fields.length > maxVisibleRows;
      const visibleFields = hasOverflow ? n.fields.slice(0, Math.max(1, maxVisibleRows - 1)) : n.fields;
      let rowY = 46;
      for (let fi = 0; fi < visibleFields.length; fi++) {
        const f = visibleFields[fi];
        if (fi > 0) {
          const sepY = rowY - 14.5;
          parts.push(
            `<line x1="1" y1="${sepY}" x2="${n.w - 1}" y2="${sepY}" stroke="${colors.stroke}" stroke-width="0.75" stroke-opacity="0.32"/>`,
          );
        }
        const badge = (f.key || '').trim().toUpperCase();
        if (badge) {
          parts.push(
            `<text x="12" y="${rowY}" font-family="${fontFamily}" font-size="10" font-weight="700" fill="${colors.accent}">${escapeXml(badge)}</text>`,
          );
        }
        parts.push(
          `<text x="34" y="${rowY}" font-family="${fontFamily}" font-size="11.5" font-weight="500" fill="${colors.text}">${escapeXml(f.name)}</text>`,
        );
        parts.push(
          `<text x="${n.w - 12}" y="${rowY}" text-anchor="end" font-family="${fontFamily}" font-size="10.5" fill="${colors.mutedText}">${escapeXml(f.type)}</text>`,
        );
        rowY += 21;
      }
      if (hasOverflow) {
        const sepY = rowY - 14.5;
        parts.push(
          `<line x1="1" y1="${sepY}" x2="${n.w - 1}" y2="${sepY}" stroke="${colors.stroke}" stroke-width="0.75" stroke-opacity="0.32"/>`,
        );
        const remaining = n.fields.length - visibleFields.length;
        parts.push(
          `<text x="${n.w / 2}" y="${rowY}" text-anchor="middle" font-family="${fontFamily}" font-size="10" font-style="italic" fill="${colors.mutedText}">+${remaining} more column${remaining === 1 ? '' : 's'}</text>`,
        );
      }
    } else if (
      n.shape === 'uml_class' &&
      ((n.attributes && n.attributes.length > 0) || (n.methods && n.methods.length > 0))
    ) {
      parts.push(
        `<text x="${n.w / 2}" y="20" text-anchor="middle" font-family="${fontFamily}" font-size="13" font-weight="600" fill="${colors.text}">${escapeXml(n.label)}</text>`,
      );
      let rowY = 46;
      for (const attr of (n.attributes ?? []).slice(0, 8)) {
        parts.push(
          `<text x="12" y="${rowY}" font-family="${fontFamily}" font-size="11" fill="${colors.text}">${escapeXml(attr)}</text>`,
        );
        rowY += 19;
      }
      if (n.attributes?.length && n.methods?.length) {
        parts.push(
          `<line x1="0" y1="${rowY - 11}" x2="${n.w}" y2="${rowY - 11}" stroke="${colors.stroke}" stroke-width="1" stroke-opacity="0.6"/>`,
        );
        rowY += 4;
      }
      for (const m of (n.methods ?? []).slice(0, 8)) {
        parts.push(
          `<text x="12" y="${rowY}" font-family="${fontFamily}" font-size="11" fill="${colors.mutedText}">${escapeXml(m)}</text>`,
        );
        rowY += 19;
      }
    } else if (editorialCard && showSideIcon) {
      // Apple / Linear Left-Aligned Component Typography next to 32x32 Squircle Icon Well
      const leftX = 55;
      const availW = Math.max(80, n.w - leftX - 14);
      const fontSize = n.fontSize || 13;
      const maxChars = Math.max(11, Math.floor(availW / (fontSize * 0.55)));
      const lines = wrapLabelLines(n.label, maxChars);
      const lineGap = 15.5;
      const cy = n.h / 2;
      const subShift = n.subtitle ? -8 : 0;

      if (lines.length === 1) {
        parts.push(
          `<text x="${leftX}" y="${(cy + 4.2 + subShift).toFixed(1)}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="600" letter-spacing="-0.2" fill="${primaryTextCol}">${escapeXml(lines[0])}</text>`,
        );
      } else {
        const y1 = cy + 3.5 + subShift - lineGap / 2;
        parts.push(
          `<text x="${leftX}" y="${y1.toFixed(1)}" font-family="${fontFamily}" font-size="${fontSize - 0.3}" font-weight="600" letter-spacing="-0.2" fill="${primaryTextCol}"><tspan x="${leftX}" dy="0">${escapeXml(lines[0])}</tspan><tspan x="${leftX}" dy="${lineGap}">${escapeXml(lines[1])}</tspan></text>`,
        );
      }
      if (n.subtitle) {
        const maxSub = Math.max(14, Math.floor(availW / 6.0));
        const subTxt =
          n.subtitle.length > maxSub ? `${n.subtitle.slice(0, maxSub - 1).trimEnd()}…` : n.subtitle;
        const subY = Math.round(cy + (lines.length > 1 ? 18 : 13));
        parts.push(
          `<text x="${leftX}" y="${subY}" font-family="${fontFamily}" font-size="10.8" font-weight="500" fill="${secondaryTextCol}">${escapeXml(subTxt)}</text>`,
        );
      }
    } else {
      // Standard 1–2 line wrapped architectural node typography
      const iconLeftOffset = showSideIcon
        ? n.shape === 'sw_gateway' || n.shape === 'preparation' || n.shape === 'subroutine'
          ? 28
          : 21
        : 0;
      const textCenterX = n.w / 2 + iconLeftOffset;

      let availTextW = n.w - (showSideIcon ? 62 : 24);
      if (n.shape === 'decision' || n.shape === 'legal_clause') {
        availTextW = Math.max(64, n.w * 0.60);
      } else if (n.shape === 'sw_gateway' || n.shape === 'preparation' || n.shape === 'io_data') {
        availTextW = Math.max(72, n.w - (showSideIcon ? 74 : 42));
      } else if (n.shape === 'circle_event') {
        availTextW = Math.max(44, n.w - 14);
      }

      const fontSize = n.fontSize || (n.shape === 'decision' ? 12.8 : 13.2);
      const maxChars = Math.max(10, Math.floor(availTextW / (fontSize * 0.56)));
      const lines = wrapLabelLines(n.label, maxChars);
      const lineGap = Math.round(fontSize * 1.24);

      let centerY = n.h / 2;
      if (n.shape === 'database' || n.shape === 'civil_tank') {
        centerY += 4;
      } else if (n.shape === 'c4_person') {
        const headR = Math.min(16, n.h * 0.19);
        const bodyTop = headR * 2 + 4;
        centerY = bodyTop + (n.h - bodyTop) / 2;
      } else if (n.shape === 'sw_lifeline') {
        centerY = 22;
      }

      const subtitleShift = n.subtitle ? -9 : 0;
      if (lines.length === 1) {
        parts.push(
          `<text x="${textCenterX}" y="${(centerY + 4.5 + subtitleShift).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="${fontSize}" font-weight="600" fill="${colors.text}">${escapeXml(lines[0])}</text>`,
        );
      } else {
        const firstLineY = centerY + 4.5 + subtitleShift - lineGap / 2;
        parts.push(
          `<text x="${textCenterX}" y="${firstLineY.toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="${fontSize}" font-weight="600" fill="${colors.text}"><tspan x="${textCenterX}" dy="0">${escapeXml(lines[0])}</tspan><tspan x="${textCenterX}" dy="${lineGap}">${escapeXml(lines[1])}</tspan></text>`,
        );
      }

      if (n.subtitle) {
        const maxSubChars = Math.max(12, Math.floor((availTextW - 10) / 6.1));
        const subText =
          n.subtitle.length > maxSubChars
            ? `${n.subtitle.slice(0, maxSubChars - 1).trimEnd()}…`
            : n.subtitle;
        const badgeW = Math.min(
          Math.max(46, Math.round(subText.length * 6.1 + 14)),
          Math.max(46, n.w - (showSideIcon ? 56 : 18)),
        );
        const badgeX = Math.round(textCenterX - badgeW / 2);
        const badgeY = Math.round(centerY + (lines.length > 1 ? 10 : 3));
        const badgeFill =
          theme === 'light' ? 'rgba(15, 23, 42, 0.06)' : 'rgba(248, 250, 252, 0.09)';
        parts.push(
          `<rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="17" rx="8.5" fill="${badgeFill}"/>`,
        );
        parts.push(
          `<text x="${textCenterX}" y="${badgeY + 12}" text-anchor="middle" font-family="${fontFamily}" font-size="10.2" font-weight="500" fill="${colors.mutedText}">${escapeXml(subText)}</text>`,
        );
      }
    }
    parts.push('</g>');
  }

  // 4. Floating Edge Label Pills (Layer 4 — topmost diagram layer so labels are NEVER clipped or struck through!)
  if (pendingEdgeLabels.length > 0) {
    const pillFill = theme === 'light' ? '#FFFFFF' : '#161821';
    const pillBorder = theme === 'light' ? '#CBD5E1' : '#334155';
    const pillText = theme === 'light' ? '#1E293B' : '#E2E8F0';
    for (const item of pendingEdgeLabels) {
      const rx = (item.pos.x - item.labelW / 2).toFixed(1);
      const ry = (item.pos.y - item.labelH / 2).toFixed(1);
      parts.push(`<g data-edge-label-for="${escapeXml(item.edgeId)}">`);
      parts.push(
        `<rect x="${rx}" y="${ry}" width="${item.labelW}" height="${item.labelH}" rx="6" fill="${pillFill}" fill-opacity="0.97" stroke="${pillBorder}" stroke-width="1"/>`,
      );
      if (item.lines.length === 1) {
        parts.push(
          `<text x="${item.pos.x.toFixed(1)}" y="${(item.pos.y + 3.8).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="11.2" font-weight="500" fill="${pillText}">${escapeXml(item.lines[0])}</text>`,
        );
      } else {
        const cxStr = item.pos.x.toFixed(1);
        const topY = (item.pos.y - 2.4).toFixed(1);
        parts.push(
          `<text x="${cxStr}" y="${topY}" text-anchor="middle" font-family="${fontFamily}" font-size="10.4" font-weight="500" fill="${pillText}"><tspan x="${cxStr}" dy="0">${escapeXml(item.lines[0])}</tspan><tspan x="${cxStr}" dy="12.2">${escapeXml(item.lines[1])}</tspan></text>`,
        );
      }
      parts.push('</g>');
    }
  }

  // 5. Freehand ink strokes
  for (const s of strokes) {
    if (s.points.length < 2) continue;
    const d = s.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    parts.push(
      `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width}" stroke-opacity="${s.opacity ?? (s.tool === 'highlighter' ? 0.34 : 1)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  if (includeWatermark) {
    const badgeW = 178;
    const badgeH = 22;
    const bx = vx + vw - badgeW - 14;
    const by = vy + vh - badgeH - 12;
    const pillFill = theme === 'light' ? '#FFFFFF' : '#18181B';
    const pillStroke = theme === 'light' ? '#E2E8F0' : '#27272A';
    const mutedCol = theme === 'light' ? '#64748B' : '#94A3B8';
    const brandCol = theme === 'light' ? '#0F172A' : '#F4F4F5';
    parts.push(
      `<g transform="translate(${bx}, ${by})" opacity="0.88">`,
      `<rect x="0" y="0" width="${badgeW}" height="${badgeH}" rx="11" fill="${pillFill}" stroke="${pillStroke}" stroke-width="1"/>`,
      `<g transform="translate(8, 5) scale(0.12)">`,
      `<polygon points="15,31 38,13 38,67 15,85" fill="${brandCol}"/>`,
      `<polygon points="38,13 62,33 62,87 38,67" fill="${mutedCol}"/>`,
      `<polygon points="62,33 85,15 85,69 62,87" fill="${brandCol}"/>`,
      `</g>`,
      `<text x="26" y="14.5" font-family="${fontFamily}" font-size="10.2" fill="${mutedCol}">Made with <tspan font-weight="600" fill="${brandCol}">Naksa</tspan> · naksa.ink</text>`,
      `</g>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">\n${parts.join('\n')}\n</svg>`;
}

/**
 * Pure, DOM-free SVG renderer for a Naksa BoardSnapshot.
 */
export function renderBoardToSvg(
  snapshot: BoardSnapshot,
  options: RenderSvgOptions = {},
): string {
  const theme: ThemeMode = options.theme ?? 'light';
  const padding = options.padding ?? 48;
  const roughMode = options.roughMode ?? false;
  const includeWatermark = options.includeWatermark ?? false;
  const includeGridPattern = options.includeGridPattern ?? true;
  const busBundling = options.busBundling ?? true;
  const activePlane = options.activePlane ?? 'all';
  return buildExportSvgString(
    snapshot.diagramNodes ?? [],
    snapshot.connectors ?? [],
    snapshot.strokes ?? [],
    theme,
    roughMode,
    includeWatermark,
    padding,
    includeGridPattern,
    busBundling,
    activePlane,
  );
}

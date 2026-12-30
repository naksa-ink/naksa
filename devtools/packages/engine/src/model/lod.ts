import type {
  BlueprintPlane,
  BoardSnapshot,
  Connector,
  DiagramNode,
  SemanticLodLevel,
} from '../types.js';
import { classifyConnectorPlane } from '../geometry/busBundler.js';
import { inferBoundarySemanticColor } from '../geometry/techIcons.js';
import { layoutSugiyama } from '../layout/sugiyama.js';

export interface ProjectLodOptions {
  level: SemanticLodLevel;
  /** Specific boundary IDs to fold when in L2 (in L1 all boundaries fold; in L3 none fold) */
  collapsedBoundaryIds?: string[];
  direction?: 'LR' | 'TB';
}

function isBoundaryNode(n: DiagramNode, parentIds: Set<string>): boolean {
  return n.shape === 'frame' || n.shape === 'swimlane' || parentIds.has(n.id);
}

const PLANE_SHORT_LABEL: Record<BlueprintPlane, string> = {
  sync: 'Sync RPC',
  async: 'Event Stream',
  data: 'Data / SQL',
  telemetry: 'Telemetry',
};

/**
 * Projects any BoardSnapshot into L1 (Macro Domain Modules + aggregated inter-VPC trunks),
 * L2 (Service & Metro Bus Schematic with optional per-domain folding), or L3 (Full Wire X-Ray).
 */
export function projectSnapshotAtLod(
  snapshot: BoardSnapshot,
  options: ProjectLodOptions,
): BoardSnapshot {
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  if (nodes.length === 0) return snapshot;

  const nodesMap = new Map(nodes.map((n) => [n.id, n]));
  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && nodesMap.has(n.parentId)) parentIds.add(n.parentId);
  }

  const boundaryIds = nodes.filter((n) => isBoundaryNode(n, parentIds)).map((n) => n.id);
  if (boundaryIds.length === 0 || options.level === 'L3') {
    return snapshot;
  }

  const collapsedSet =
    options.level === 'L1'
      ? new Set(boundaryIds)
      : new Set((options.collapsedBoundaryIds ?? []).filter((id) => nodesMap.has(id)));

  if (collapsedSet.size === 0) {
    return snapshot;
  }

  // Map every descendant of a collapsed boundary to its topmost collapsed ancestor
  const resolveCollapsedOwner = (id: string): string => {
    let cur: string | undefined = id;
    let topmostCollapsed: string | undefined = collapsedSet.has(id) ? id : undefined;
    let guard = 0;
    while (cur && guard++ < 32) {
      const p: string | undefined = nodesMap.get(cur)?.parentId;
      if (!p || !nodesMap.has(p)) break;
      if (collapsedSet.has(p)) topmostCollapsed = p;
      cur = p;
    }
    return topmostCollapsed ?? id;
  };

  const childrenByCollapsed = new Map<string, DiagramNode[]>();
  for (const cid of collapsedSet) childrenByCollapsed.set(cid, []);
  for (const n of nodes) {
    if (isBoundaryNode(n, parentIds)) continue;
    const owner = resolveCollapsedOwner(n.id);
    if (owner !== n.id && childrenByCollapsed.has(owner)) {
      childrenByCollapsed.get(owner)!.push(n);
    }
  }

  let bIdx = 0;
  const outNodes: DiagramNode[] = [];
  for (const n of nodes) {
    const owner = resolveCollapsedOwner(n.id);
    if (owner !== n.id) {
      // Hidden inside a collapsed macro domain card
      continue;
    }
    if (collapsedSet.has(n.id)) {
      const kids = childrenByCollapsed.get(n.id) ?? [];
      const sampleNames = kids
        .slice(0, 3)
        .map((k) => k.label.split(/\s+/).slice(0, 2).join(' '))
        .join(', ');
      const extra = kids.length > 3 ? ` +${kids.length - 3}` : '';
      const sub = n.subtitle
        ? `${kids.length} services · ${n.subtitle}`
        : kids.length > 0
          ? `${kids.length} services (${sampleNames}${extra})`
          : 'Domain Module';
      const col =
        n.color && n.color !== 'neutral'
          ? n.color
          : inferBoundarySemanticColor(n.label, n.subtitle, bIdx);
      bIdx++;
      outNodes.push({
        ...n,
        shape: 'c4_container',
        color: col,
        strokeStyle: 'solid',
        strokeWidth: 2,
        subtitle: sub,
        w: Math.max(256, Math.min(310, Math.max(n.label.length, sub.length * 0.72) * 8 + 56)),
        h: 92,
      });
    } else {
      outNodes.push({ ...n });
    }
  }

  // Aggregate connectors across macro owners
  interface AggBucket {
    id: string;
    fromId: string;
    toId: string;
    count: number;
    labels: string[];
    planes: Map<BlueprintPlane, number>;
    hasAsync: boolean;
  }
  const buckets = new Map<string, AggBucket>();

  for (const c of connectors) {
    if (!c.fromId || !c.toId) continue;
    const mFrom = resolveCollapsedOwner(c.fromId);
    const mTo = resolveCollapsedOwner(c.toId);
    if (mFrom === mTo) continue;
    const plane = classifyConnectorPlane(c, nodesMap);
    const key = `${mFrom}::${mTo}::${plane === 'telemetry' ? 'telemetry' : 'flow'}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        id: `macro_${mFrom}_${mTo}_${buckets.size + 1}`,
        fromId: mFrom,
        toId: mTo,
        count: 0,
        labels: [],
        planes: new Map(),
        hasAsync: false,
      };
      buckets.set(key, b);
    }
    b.count++;
    if (c.label && !b.labels.includes(c.label)) b.labels.push(c.label);
    b.planes.set(plane, (b.planes.get(plane) ?? 0) + 1);
    if (c.dash === 'dashed' || plane === 'async' || plane === 'telemetry') b.hasAsync = true;
  }

  const nodeDeclOrder = new Map<string, number>();
  outNodes.forEach((n, idx) => nodeDeclOrder.set(n.id, idx));

  const outConnectors: Connector[] = [];
  for (const b of buckets.values()) {
    let dominantPlane: BlueprintPlane = 'sync';
    let bestCnt = -1;
    for (const [pl, cnt] of b.planes.entries()) {
      if (cnt > bestCnt) {
        bestCnt = cnt;
        dominantPlane = pl;
      }
    }
    const label =
      b.count === 1
        ? b.labels[0] || PLANE_SHORT_LABEL[dominantPlane]
        : `${b.count}× ${PLANE_SHORT_LABEL[dominantPlane]}${
            b.labels[0] ? ` (${b.labels.slice(0, 2).join(', ')})` : ''
          }`;

    // Multi-stream macro trunks (e.g. Core -> Event Mesh 2x Event Stream) carry solid layout rank weight
    // while single-stream backward callbacks yield cleanly as dashed feedback arcs.
    const isBackwardSingle =
      b.count === 1 && (nodeDeclOrder.get(b.fromId) ?? 0) > (nodeDeclOrder.get(b.toId) ?? 0);
    const useDashed =
      isBackwardSingle ||
      (b.count === 1 && (dominantPlane === 'async' || dominantPlane === 'telemetry'));

    outConnectors.push({
      id: b.id,
      kind: 'connector',
      fromId: b.fromId,
      toId: b.toId,
      fromPort: 'auto',
      toPort: 'auto',
      label,
      routing: 'ortho',
      plane: dominantPlane,
      dash: useDashed ? 'dashed' : 'solid',
      width: Math.round(Math.min(3.6, 1.85 + (b.count - 1) * 0.38) * 10) / 10,
      endMarker: 'arrow',
    });
  }

  const laidOutNodes = layoutSugiyama(outNodes, outConnectors, {
    direction: options.direction ?? 'LR',
    gapPrimary: 84,
    gapCross: 42,
  });

  return {
    ...snapshot,
    diagramNodes: laidOutNodes,
    connectors: outConnectors,
  };
}

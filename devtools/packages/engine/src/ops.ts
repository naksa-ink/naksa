import type {
  Connector,
  DashStyle,
  DiagramNode,
  MarkerType,
  NaksaBoardFile,
  PortId,
  Rect,
  RoutingMode,
  ShapeKind,
  ThemeMode,
} from './types.js';
import { autoLayoutNodes } from './geometry/autoLayout.js';
import { getShapeDef } from './geometry/shapes.js';
import { exportGraphToMermaid, parseMermaidToGraph } from './utils/mermaidCodec.js';
import { createEmptySnapshot } from './document.js';
import { DEFAULT_MCP_DEVICE_ID, serializeHlc, tickHlc } from './hlc.js';

export interface AnchorNearSpec {
  nodeId: string;
  dx?: number;
  dy?: number;
}

export interface NodeInput {
  id?: string;
  label: string;
  shape?: ShapeKind | string;
  subtitle?: string;
  parentId?: string;
  color?: string;
  fill?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  pinned?: boolean;
  anchorNear?: AnchorNearSpec;
  rough?: boolean;
}

export interface EdgeInput {
  id?: string;
  from: string;
  to: string;
  label?: string;
  routing?: RoutingMode | string;
  dash?: DashStyle | string;
  color?: string;
  startMarker?: MarkerType | string;
  endMarker?: MarkerType | string;
  fromPort?: PortId | string;
  toPort?: PortId | string;
}

export interface GroupInput {
  id: string;
  label: string;
  subtitle?: string;
  color?: string;
  parentId?: string;
}

export interface CreateBoardInput {
  title: string;
  mermaid?: string;
  groups?: GroupInput[];
  nodes?: NodeInput[];
  edges?: EdgeInput[];
  direction?: 'TB' | 'LR';
  theme?: ThemeMode;
  deviceId?: string;
  nowMs?: number;
}

export interface ApplyBoardOpsOptions {
  /**
   * Keep existing positioned leaf nodes at their exact (x, y) coordinates during
   * incremental edits (default: true whenever the board already has positioned nodes).
   * Pass `false` or include `{ op: 'relayout' }` to recompute global layout.
   */
  preserveExistingPositions?: boolean;
  /** Automatically create missing endpoint nodes referenced by `connect` ops instead of throwing (default false on JSON ops, true on patch DSL). */
  autoCreateMissingNodes?: boolean;
  deviceId?: string;
  nowMs?: number;
}

export type BoardOp =
  | ({ op: 'addNode' } & NodeInput)
  | {
      op: 'updateNode';
      id: string;
      label?: string;
      shape?: ShapeKind | string;
      subtitle?: string;
      parentId?: string;
      color?: string;
      fill?: string;
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      pinned?: boolean;
      anchorNear?: AnchorNearSpec;
      rough?: boolean;
    }
  | { op: 'removeNode'; id: string }
  | ({ op: 'connect' } & EdgeInput)
  | { op: 'disconnect'; id?: string; from?: string; to?: string }
  | { op: 'updateEdge'; id?: string; from?: string; to?: string; label?: string; dash?: 'solid' | 'dashed' | 'dotted' }
  | { op: 'relayout'; direction?: 'TB' | 'LR' }
  | { op: 'setTheme'; theme: ThemeMode }
  | { op: 'setTitle'; title: string };

export interface BoardSummary {
  title: string;
  theme: ThemeMode;
  hlc?: string;
  nodeCount: number;
  edgeCount: number;
  nodes: Array<{
    id: string;
    label: string;
    shape: string;
    subtitle?: string;
    parentId?: string;
    color?: string;
    pinned?: boolean;
  }>;
  edges: Array<{
    id: string;
    from: string;
    to: string;
    label?: string;
    dash?: string;
  }>;
  mermaid: string;
}

export interface CompactBoardDeltaSummary {
  title: string;
  theme: ThemeMode;
  hlc?: string;
  nodeCount: number;
  edgeCount: number;
  pinnedCount: number;
  addedNodeIds: string[];
  updatedNodeIds: string[];
  removedNodeIds: string[];
  addedEdgeIds: string[];
  removedEdgeIds: string[];
}

function isContainerShape(shape: string): boolean {
  return shape === 'frame' || shape === 'swimlane';
}

function slugId(label: string, existing: Set<string>, prefix = 'nd'): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || prefix;
  let candidate = base;
  let i = 2;
  while (existing.has(candidate)) {
    candidate = `${base}_${i++}`;
  }
  existing.add(candidate);
  return candidate;
}

function canonicalNodeToken(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function inferAutoNodeShape(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(postgres|postgresql|mysql|mongo|redis|valkey|sqlite|clickhouse|db|database|cache)\b/.test(lower)) {
    return 'database';
  }
  if (/\b(kafka|rabbitmq|nats|pubsub|sqs|queue|topic|stream)\b/.test(lower)) {
    return 'sw_queue';
  }
  if (/\b(gateway|api[-_ ]?gw|envoy|nginx|kong|traefik|ingress|waf)\b/.test(lower)) {
    return 'sw_gateway';
  }
  if (/\b(user|customer|admin|person|actor)\b/.test(lower)) {
    return 'c4_person';
  }
  return 'c4_container';
}

interface FastNodeIndex {
  byId: Map<string, DiagramNode>;
  byLowerId: Map<string, DiagramNode>;
  byLowerLabel: Map<string, DiagramNode>;
  slotCursor: Map<string, number>;
}

function buildFastNodeIndex(nodes: DiagramNode[]): FastNodeIndex {
  const byId = new Map<string, DiagramNode>();
  const byLowerId = new Map<string, DiagramNode>();
  const byLowerLabel = new Map<string, DiagramNode>();
  for (const n of nodes) {
    byId.set(n.id, n);
    const lid = n.id.toLowerCase();
    if (!byLowerId.has(lid)) byLowerId.set(lid, n);
    const llb = n.label.toLowerCase();
    if (!byLowerLabel.has(llb)) byLowerLabel.set(llb, n);
  }
  return { byId, byLowerId, byLowerLabel, slotCursor: new Map() };
}

function indexAddNode(idx: FastNodeIndex, n: DiagramNode): void {
  idx.byId.set(n.id, n);
  const lid = n.id.toLowerCase();
  if (!idx.byLowerId.has(lid)) idx.byLowerId.set(lid, n);
  const llb = n.label.toLowerCase();
  if (!idx.byLowerLabel.has(llb)) idx.byLowerLabel.set(llb, n);
}

function resolveNodeId(ref: string, nodes: DiagramNode[], fastIdx?: FastNodeIndex): string | undefined {
  const trimmed = ref.trim();
  if (!trimmed) return undefined;
  if (fastIdx) {
    const exactFast = fastIdx.byId.get(trimmed);
    if (exactFast) return exactFast.id;
    const lower = trimmed.toLowerCase();
    const ciFast = fastIdx.byLowerId.get(lower);
    if (ciFast && fastIdx.byId.has(ciFast.id)) return ciFast.id;
    const lblFast = fastIdx.byLowerLabel.get(lower);
    if (lblFast && fastIdx.byId.has(lblFast.id)) return lblFast.id;
  } else {
    const exact = nodes.find((n) => n.id === trimmed);
    if (exact) return exact.id;
    const lower = trimmed.toLowerCase();
    const byIdCi = nodes.find((n) => n.id.toLowerCase() === lower);
    if (byIdCi) return byIdCi.id;
    const byLabel = nodes.find((n) => n.label.toLowerCase() === lower);
    if (byLabel) return byLabel.id;
  }
  const canon = canonicalNodeToken(trimmed);
  if (canon.length >= 2) {
    const byCanon = nodes.find(
      (n) => canonicalNodeToken(n.id) === canon || canonicalNodeToken(n.label) === canon,
    );
    if (byCanon) return byCanon.id;
    // Unambiguous prefix/word match on non-container leaf nodes (e.g. "Postgres" -> "PostgreSQL DB")
    if (canon.length >= 4) {
      const candidates = nodes.filter(
        (n) =>
          !isContainerShape(n.shape) &&
          (canonicalNodeToken(n.label).includes(canon) || canonicalNodeToken(n.id).includes(canon)),
      );
      if (candidates.length === 1) return candidates[0].id;
    }
  }
  return undefined;
}

function buildDiagramNode(
  input: NodeInput,
  existingIds: Set<string>,
  hlcStr?: string,
): DiagramNode {
  const shape = input.shape || 'process';
  const def = getShapeDef(shape);
  const id =
    input.id && !existingIds.has(input.id)
      ? (existingIds.add(input.id), input.id)
      : slugId(input.id || input.label, existingIds, 'nd');
  const computedW = input.w ?? Math.max(def.w, Math.min(260, input.label.length * 8 + 44));
  const computedH = input.h ?? def.h;

  return {
    id,
    kind: 'diagram_node',
    shape,
    label: input.label,
    ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
    ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
    color: input.color ?? def.defaultColor ?? 'neutral',
    ...(input.fill !== undefined ? { fill: input.fill } : {}),
    ...(input.rough !== undefined ? { rough: input.rough } : {}),
    ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
    ...(hlcStr ? { hlc: hlcStr } : {}),
    x: input.x ?? 0,
    y: input.y ?? 0,
    w: computedW,
    h: computedH,
  };
}

function boxesOverlapWithPad(a: Rect, b: Rect, pad = 14): boolean {
  return (
    a.x - pad < b.x + b.w &&
    a.x + a.w + pad > b.x &&
    a.y - pad < b.y + b.h &&
    a.y + a.h + pad > b.y
  );
}

function shapeReservesIconHeadroom(shape: string): boolean {
  return (
    !isContainerShape(shape) &&
    shape !== 'circle_event' &&
    shape !== 'decision' &&
    shape !== 'legal_clause' &&
    shape !== 'c4_person' &&
    shape !== 'erd_entity' &&
    shape !== 'uml_class' &&
    shape !== 'sw_lifeline' &&
    shape !== 'text'
  );
}

function reservedFootprintWidth(nd: DiagramNode, explicitW?: number): number {
  if (typeof explicitW === 'number') return explicitW;
  if (!shapeReservesIconHeadroom(nd.shape)) return nd.w;
  return Math.max(nd.w, Math.min(256, Math.round(Math.min(nd.label.length, 24) * 7.4 + 68)));
}

function computeExpandedFrameRect(
  frame: Rect,
  cx: number,
  cy: number,
  w: number,
  h: number,
): Rect {
  const pad = 24;
  const minX = Math.min(frame.x, cx - pad);
  const minY = Math.min(frame.y, cy - 44);
  const maxX = Math.max(frame.x + frame.w, cx + w + pad);
  const maxY = Math.max(frame.y + frame.h, cy + h + pad);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

const ANCHOR_SEARCH_OFFSETS: Array<[number, number]> = [
  [0, 128],
  [0, -128],
  [0, 248],
  [0, -248],
  [276, 0],
  [-276, 0],
  [276, 128],
  [276, -128],
  [-276, 128],
  [-276, -128],
  [0, 368],
  [0, -368],
  [544, 0],
  [-544, 0],
  [544, 128],
  [544, -128],
  [276, 248],
  [276, -248],
  [-276, 248],
  [-276, -248],
  [812, 0],
  [812, 128],
  [812, -128],
];

function findNonOverlappingSlotNear(
  baseX: number,
  baseY: number,
  w: number,
  h: number,
  existingLeaves: DiagramNode[],
  preferredOffset?: { dx: number; dy: number },
  foreignFrames: DiagramNode[] = [],
  parentFrame?: DiagramNode,
): { x: number; y: number } {
  const foreignLeaves = parentFrame
    ? existingLeaves.filter((other) => other.parentId !== parentFrame.id)
    : [];

  const expandedFrameCollides = (exp: Rect): boolean => {
    for (const ff of foreignFrames) {
      if (boxesOverlapWithPad(exp, { x: ff.x, y: ff.y, w: ff.w, h: ff.h }, 8)) {
        return true;
      }
    }
    for (const fl of foreignLeaves) {
      if (boxesOverlapWithPad(exp, { x: fl.x, y: fl.y, w: fl.w, h: fl.h }, 8)) {
        return true;
      }
    }
    return false;
  };

  const collides = (x: number, y: number, requireCleanParentExpansion: boolean): boolean => {
    const cand: Rect = { x, y, w, h };
    if (
      existingLeaves.some((other) =>
        boxesOverlapWithPad(cand, { x: other.x, y: other.y, w: other.w, h: other.h }, 12),
      )
    ) {
      return true;
    }
    if (
      foreignFrames.some((ff) =>
        boxesOverlapWithPad(cand, { x: ff.x, y: ff.y, w: ff.w, h: ff.h }, 16),
      )
    ) {
      return true;
    }
    if (parentFrame && requireCleanParentExpansion) {
      const exp = computeExpandedFrameRect(parentFrame, x, y, w, h);
      if (expandedFrameCollides(exp)) {
        return true;
      }
    }
    return false;
  };

  if (preferredOffset) {
    const px = Math.round(baseX + preferredOffset.dx);
    const py = Math.round(baseY + preferredOffset.dy);
    if (!collides(px, py, Boolean(parentFrame))) {
      return { x: px, y: py };
    }
  }

  // 1. If node belongs to a parent container frame, scan open interior slots first (sorted by proximity)
  if (parentFrame) {
    const interiorCandidates: Array<{ x: number; y: number; d2: number }> = [];
    const minX = Math.round(parentFrame.x + 24);
    const maxX = Math.round(parentFrame.x + parentFrame.w - w - 24);
    const minY = Math.round(parentFrame.y + 48);
    const maxY = Math.round(parentFrame.y + parentFrame.h - h - 20);
    for (let cy = minY; cy <= maxY; cy += 32) {
      for (let cx = minX; cx <= maxX; cx += 36) {
        const d2 = (cx - baseX) * (cx - baseX) + (cy - baseY) * (cy - baseY);
        interiorCandidates.push({ x: cx, y: cy, d2 });
      }
    }
    interiorCandidates.sort((a, b) => a.d2 - b.d2);
    for (const c of interiorCandidates) {
      if (!collides(c.x, c.y, true)) {
        return { x: c.x, y: c.y };
      }
    }

    // 2. Scan clean expansion bands around the parent frame (below, above, right, left) + anchor offsets
    const perimeterCandidates: Array<{ x: number; y: number; d2: number }> = [];
    for (const [ox, oy] of ANCHOR_SEARCH_OFFSETS) {
      const cx = Math.round(baseX + ox);
      const cy = Math.round(baseY + oy);
      const d2 = (cx - baseX) * (cx - baseX) + (cy - baseY) * (cy - baseY);
      perimeterCandidates.push({ x: cx, y: cy, d2 });
    }
    const clampedInnerX = Math.round(
      Math.max(parentFrame.x + 24, Math.min(baseX, parentFrame.x + Math.max(24, parentFrame.w - w - 24))),
    );
    const clampedInnerY = Math.round(
      Math.max(parentFrame.y + 48, Math.min(baseY, parentFrame.y + Math.max(48, parentFrame.h - h - 20))),
    );
    for (let band = 0; band <= 12; band++) {
      const stepY = band * (h + 24);
      const stepX = band * (w + 24);
      const bandPts: Array<[number, number]> = [
        [clampedInnerX, Math.round(parentFrame.y + parentFrame.h + 14 + stepY)],
        [clampedInnerX, Math.round(parentFrame.y - h - 18 - stepY)],
        [Math.round(parentFrame.x + parentFrame.w + 16 + stepX), clampedInnerY],
        [Math.round(parentFrame.x - w - 16 - stepX), clampedInnerY],
      ];
      for (const [bx, by] of bandPts) {
        const d2 = (bx - baseX) * (bx - baseX) + (by - baseY) * (by - baseY);
        perimeterCandidates.push({ x: bx, y: by, d2 });
      }
    }
    perimeterCandidates.sort((a, b) => a.d2 - b.d2);
    for (const c of perimeterCandidates) {
      if (!collides(c.x, c.y, true)) {
        return { x: c.x, y: c.y };
      }
    }
  }

  for (const requireParentClean of parentFrame ? [true, false] : [false]) {
    if (preferredOffset) {
      const px = Math.round(baseX + preferredOffset.dx);
      const py = Math.round(baseY + preferredOffset.dy);
      if (!collides(px, py, requireParentClean)) {
        return { x: px, y: py };
      }
    }

    for (const [ox, oy] of ANCHOR_SEARCH_OFFSETS) {
      const cx = Math.round(baseX + ox);
      const cy = Math.round(baseY + oy);
      if (!collides(cx, cy, requireParentClean)) {
        return { x: cx, y: cy };
      }
    }

    // Fallback deterministic ring expansion so placement terminates overlap-free
    for (let ring = 2; ring <= 24; ring++) {
      const stepX = (w + 28) * ring;
      const stepY = (h + 36) * ring;
      const ringCandidates: Array<[number, number]> = [
        [baseX, baseY + stepY],
        [baseX, baseY - stepY],
        [baseX + stepX, baseY],
        [baseX - stepX, baseY],
        [baseX + stepX, baseY + 128],
        [baseX + stepX, baseY - 128],
        [baseX - stepX, baseY + 128],
        [baseX - stepX, baseY - 128],
      ];
      for (const [rx, ry] of ringCandidates) {
        const cx = Math.round(rx);
        const cy = Math.round(ry);
        if (!collides(cx, cy, requireParentClean)) {
          return { x: cx, y: cy };
        }
      }
    }
  }

  return { x: Math.round(baseX + w + 40), y: Math.round(baseY + h + 40) };
}

/**
 * Creates a new NaksaBoardFile from Mermaid syntax or structured nodes + edges,
 * automatically running layered auto-layout and stamping initial HLC state.
 */
export function createBoard(input: CreateBoardInput): NaksaBoardFile {
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const deviceId = input.deviceId ?? DEFAULT_MCP_DEVICE_ID;
  const hlcStr = serializeHlc(tickHlc(null, nowMs, deviceId));
  const direction = input.direction ?? 'LR';
  const theme: ThemeMode = input.theme ?? 'light';
  const snapshot = createEmptySnapshot();

  if (input.mermaid && input.mermaid.trim()) {
    const parsed = parseMermaidToGraph(input.mermaid);
    const effectiveDir = input.direction ?? parsed.direction;
    const laidOut =
      effectiveDir !== parsed.direction
        ? autoLayoutNodes(parsed.nodes, parsed.connectors, effectiveDir)
        : parsed.nodes;
    snapshot.diagramNodes = laidOut.map((n) => ({ ...n, hlc: hlcStr }));
    snapshot.connectors = parsed.connectors.map((c) => ({ ...c, hlc: hlcStr }));
  } else {
    const existingIds = new Set<string>();
    const groupAsNodes: NodeInput[] = (input.groups ?? []).map((g) => ({
      id: g.id,
      label: g.label,
      shape: 'frame',
      ...(g.subtitle !== undefined ? { subtitle: g.subtitle } : {}),
      ...(g.parentId !== undefined ? { parentId: g.parentId } : {}),
      color: g.color ?? 'indigo',
    }));
    const combinedInputs: NodeInput[] = [...groupAsNodes, ...(input.nodes ?? [])];
    const rawNodes: DiagramNode[] = combinedInputs.map((n) =>
      buildDiagramNode(n, existingIds, hlcStr),
    );
    const createFastIdx = buildFastNodeIndex(rawNodes);
    const hasExplicitCoords =
      rawNodes.length > 0 &&
      combinedInputs.every((n) => typeof n.x === 'number' && typeof n.y === 'number');
    const connectors: Connector[] = [];
    const edgeIds = new Set<string>();

    for (const e of input.edges ?? []) {
      const fromId = resolveNodeId(e.from, rawNodes, createFastIdx);
      const toId = resolveNodeId(e.to, rawNodes, createFastIdx);
      if (!fromId || !toId) {
        throw new Error(`Edge references unknown node: from="${e.from}", to="${e.to}"`);
      }
      const eid =
        e.id && !edgeIds.has(e.id)
          ? (edgeIds.add(e.id), e.id)
          : slugId(`edge_${connectors.length + 1}`, edgeIds, 'edge');
      connectors.push({
        id: eid,
        kind: 'connector',
        fromId,
        toId,
        fromPort: e.fromPort ?? 'auto',
        toPort: e.toPort ?? 'auto',
        ...(e.label ? { label: e.label } : {}),
        ...(e.color ? { color: e.color } : {}),
        routing: e.routing ?? 'ortho',
        dash: e.dash ?? 'solid',
        width: 1.75,
        startMarker: e.startMarker ?? 'none',
        endMarker: e.endMarker ?? 'arrow',
        hlc: hlcStr,
      });
    }

    snapshot.diagramNodes =
      rawNodes.length > 0 && !hasExplicitCoords
        ? autoLayoutNodes(rawNodes, connectors, direction)
        : rawNodes;
    snapshot.connectors = connectors;
  }

  const pinnedNodeIds = snapshot.diagramNodes.filter((n) => n.pinned).map((n) => n.id);

  return {
    schema: 1,
    meta: {
      title: input.title || 'Untitled Diagram',
      theme,
      createdAt: nowIso,
      updatedAt: nowIso,
      hlc: hlcStr,
      deviceId,
      ...(pinnedNodeIds.length > 0 ? { pinnedNodeIds } : {}),
    },
    snapshot,
  };
}

export interface ApplyBoardOpsResult {
  doc: NaksaBoardFile;
  delta: CompactBoardDeltaSummary;
}

/**
 * Applies a batch of graph operations to a NaksaBoardFile immutably, advancing the
 * document's Hybrid Logical Clock and preserving existing positioned node coordinates
 * by default unless `{ op: 'relayout' }` or `preserveExistingPositions: false` is passed.
 */
/** Normalize unambiguous LLM JSON tool-call dialect aliases (`fromId`/`source` -> `from`, `removeEdge` -> `disconnect`, etc.) before executing `BoardOp`. */
function normalizeBoardOpInput(rawOp: BoardOp): BoardOp {
  const rec = rawOp as unknown as Record<string, unknown>;
  const rawKind = typeof rec.op === 'string' ? rec.op : typeof rec.type === 'string' ? rec.type : typeof rec.action === 'string' ? rec.action : undefined;
  const OP_ALIASES: Record<string, BoardOp['op']> = {
    addNode: 'addNode',
    createNode: 'addNode',
    updateNode: 'updateNode',
    editNode: 'updateNode',
    removeNode: 'removeNode',
    deleteNode: 'removeNode',
    connect: 'connect',
    addEdge: 'connect',
    createEdge: 'connect',
    disconnect: 'disconnect',
    removeEdge: 'disconnect',
    deleteEdge: 'disconnect',
    updateEdge: 'updateEdge',
    editEdge: 'updateEdge',
    relayout: 'relayout',
    setTheme: 'setTheme',
    setTitle: 'setTitle',
  };
  const canonicalOp = rawKind && rawKind in OP_ALIASES ? OP_ALIASES[rawKind] : (rawKind as BoardOp['op']);
  const fromVal =
    typeof rec.from === 'string'
      ? rec.from
      : typeof rec.fromId === 'string'
        ? rec.fromId
        : typeof rec.source === 'string'
          ? rec.source
          : undefined;
  const toVal =
    typeof rec.to === 'string'
      ? rec.to
      : typeof rec.toId === 'string'
        ? rec.toId
        : typeof rec.target === 'string'
          ? rec.target
          : undefined;
  return {
    ...rec,
    ...(canonicalOp !== undefined ? { op: canonicalOp } : {}),
    ...(fromVal !== undefined ? { from: fromVal } : {}),
    ...(toVal !== undefined ? { to: toVal } : {}),
  } as unknown as BoardOp;
}

export function applyBoardOpsWithDelta(
  doc: NaksaBoardFile,
  ops: BoardOp[],
  options: ApplyBoardOpsOptions = {},
): ApplyBoardOpsResult {
  let nodes = doc.snapshot.diagramNodes.map((n) => ({ ...n }));
  let connectors = doc.snapshot.connectors.map((c) => ({ ...c }));
  const meta = {
    ...doc.meta,
    tombstones: doc.meta.tombstones ? { ...doc.meta.tombstones } : undefined,
  };

  const nowMs = options.nowMs ?? Date.now();
  const deviceId = options.deviceId ?? doc.meta.deviceId ?? DEFAULT_MCP_DEVICE_ID;
  const hlcTs = tickHlc(doc.meta.hlc, nowMs, deviceId);
  const hlcStr = serializeHlc(hlcTs);

  const hadPositionedNodes = nodes.some(
    (n) => !isContainerShape(n.shape) && (n.x !== 0 || n.y !== 0 || Boolean(n.pinned)),
  );
  const preserveExisting = options.preserveExistingPositions ?? hadPositionedNodes;

  const existingNodeIds = new Set(nodes.map((n) => n.id));
  const existingEdgeIds = new Set(connectors.map((c) => c.id));
  let addedUnpositionedNode = false;
  let explicitRelayout = false;

  const addedNodeIds: string[] = [];
  const updatedNodeIds: string[] = [];
  const removedNodeIds: string[] = [];
  const addedEdgeIds: string[] = [];
  const removedEdgeIds: string[] = [];

  // Pre-collect pending connect pairs in this batch so incremental placement can anchor near incident peers
  const pendingConnectPeers = new Map<string, string[]>();
  for (const op of ops) {
    if (op.op === 'connect') {
      const fList = pendingConnectPeers.get(op.from) ?? [];
      fList.push(op.to);
      pendingConnectPeers.set(op.from, fList);
      const tList = pendingConnectPeers.get(op.to) ?? [];
      tList.push(op.from);
      pendingConnectPeers.set(op.to, tList);
    }
  }

  const recordTombstone = (key: string) => {
    if (!meta.tombstones) meta.tombstones = {};
    meta.tombstones[key] = hlcStr;
  };

  let fastIdx = buildFastNodeIndex(nodes);
  const bulkAddCount = ops.reduce((acc, o) => acc + ((o as { op?: string }).op === 'addNode' ? 1 : 0), 0);
  let bulkPlacedSeq = 0;
  let bulkOriginX = 0;
  const bulkOriginY = 0;
  if (bulkAddCount > 64) {
    for (const n of nodes) {
      if (!isContainerShape(n.shape)) {
        bulkOriginX = Math.max(bulkOriginX, n.x + n.w + 96);
      }
    }
  }

  for (const rawOp of ops) {
    const op = normalizeBoardOpInput(rawOp);
    switch (op.op) {
      case 'addNode': {
        const nd = buildDiagramNode(op, existingNodeIds, hlcStr);
        if (bulkAddCount > 64 && typeof op.x !== 'number' && !op.anchorNear && !nd.parentId) {
          const cols = Math.max(8, Math.ceil(Math.sqrt(bulkAddCount)));
          nd.x = bulkOriginX + (bulkPlacedSeq % cols) * 244;
          nd.y = bulkOriginY + Math.floor(bulkPlacedSeq / cols) * 132;
          bulkPlacedSeq++;
          nodes.push(nd);
          indexAddNode(fastIdx, nd);
          addedNodeIds.push(nd.id);
          break;
        }
        const leafObstacles = nodes.filter((n) => !isContainerShape(n.shape));
        const parentFrame = nd.parentId
          ? nodes.find((n) => n.id === nd.parentId && isContainerShape(n.shape))
          : undefined;
        const foreignFrames = nodes.filter(
          (n) => isContainerShape(n.shape) && n.id !== nd.parentId && n.id !== nd.id,
        );
        const effectiveW = reservedFootprintWidth(nd, op.w);

        if (typeof op.x === 'number' && typeof op.y === 'number') {
          nd.x = op.x;
          nd.y = op.y;
          nd.pinned = op.pinned ?? true;
        } else if (op.anchorNear) {
          const refId = resolveNodeId(op.anchorNear.nodeId, nodes, fastIdx);
          const refNode = refId ? fastIdx.byId.get(refId) : undefined;
          const baseX = refNode ? refNode.x : 0;
          const baseY = refNode ? refNode.y : 0;
          const hasPref =
            typeof op.anchorNear.dx === 'number' || typeof op.anchorNear.dy === 'number';
          const slot = findNonOverlappingSlotNear(
            baseX,
            baseY,
            effectiveW,
            nd.h,
            leafObstacles,
            hasPref ? { dx: op.anchorNear.dx ?? 0, dy: op.anchorNear.dy ?? 0 } : undefined,
            foreignFrames,
            parentFrame,
          );
          nd.x = slot.x;
          nd.y = slot.y;
          nd.pinned = op.pinned ?? true;
        } else if (preserveExisting && leafObstacles.length > 0) {
          // Find an existing connected neighbor from this batch or parent container
          const rawPeers = [
            ...(pendingConnectPeers.get(nd.id) ?? []),
            ...(pendingConnectPeers.get(nd.label) ?? []),
          ];
          let anchorRef: DiagramNode | undefined;
          for (const pRef of rawPeers) {
            const pid = resolveNodeId(pRef, nodes, fastIdx);
            const pNode = pid ? fastIdx.byId.get(pid) : undefined;
            if (pNode && !isContainerShape(pNode.shape) && (!nd.parentId || pNode.parentId === nd.parentId)) {
              anchorRef = pNode;
              break;
            }
          }
          if (!anchorRef && nd.parentId) {
            const sibling = leafObstacles.find((n) => n.parentId === nd.parentId);
            anchorRef = sibling ?? parentFrame;
          }
          if (!anchorRef) {
            for (const pRef of rawPeers) {
              const pid = resolveNodeId(pRef, nodes, fastIdx);
              const pNode = pid ? fastIdx.byId.get(pid) : undefined;
              if (pNode && !isContainerShape(pNode.shape)) {
                anchorRef = pNode;
                break;
              }
            }
          }
          const baseX = anchorRef
            ? anchorRef.x
            : Math.max(...leafObstacles.map((n) => n.x + n.w)) + 72;
          const baseY = anchorRef
            ? anchorRef.y
            : Math.round(leafObstacles.reduce((s, n) => s + n.y, 0) / leafObstacles.length);
          const slot = findNonOverlappingSlotNear(
            baseX,
            baseY,
            effectiveW,
            nd.h,
            leafObstacles,
            anchorRef ? undefined : { dx: 0, dy: 0 },
            foreignFrames,
            parentFrame,
          );
          nd.x = slot.x;
          nd.y = slot.y;
        } else {
          addedUnpositionedNode = true;
          if (nodes.length > 0) {
            const maxX = Math.max(...nodes.map((n) => n.x + n.w));
            const avgY = Math.round(nodes.reduce((s, n) => s + n.y, 0) / nodes.length);
            nd.x = maxX + 96;
            nd.y = avgY;
          }
        }

        // Expand parent container frame minimally using reserved footprint width if collision-free
        if (nd.parentId) {
          const pIdx = nodes.findIndex((n) => n.id === nd.parentId && isContainerShape(n.shape));
          if (pIdx >= 0) {
            const frame = nodes[pIdx];
            const exp = computeExpandedFrameRect(frame, nd.x, nd.y, effectiveW, nd.h);
            const foreignLeaves = leafObstacles.filter((other) => other.parentId !== frame.id);
            const hitsForeign =
              foreignFrames.some((ff) =>
                boxesOverlapWithPad(exp, { x: ff.x, y: ff.y, w: ff.w, h: ff.h }, 4),
              ) ||
              foreignLeaves.some((fl) =>
                boxesOverlapWithPad(exp, { x: fl.x, y: fl.y, w: fl.w, h: fl.h }, 4),
              );
            if (!hitsForeign) {
              nodes[pIdx] = {
                ...frame,
                x: exp.x,
                y: exp.y,
                w: exp.w,
                h: exp.h,
                hlc: hlcStr,
              };
            }
          }
        }

        nodes.push(nd);
        indexAddNode(fastIdx, nd);
        addedNodeIds.push(nd.id);
        break;
      }

      case 'updateNode': {
        const targetId = resolveNodeId(op.id, nodes, fastIdx);
        if (!targetId) {
          const edgeMatch = connectors.find((c) => c.id === op.id);
          if (edgeMatch && op.label !== undefined) {
            connectors = connectors.map((c) =>
              c.id === edgeMatch.id ? { ...c, label: op.label, hlc: hlcStr } : c,
            );
            break;
          }
          throw new Error(`updateNode: node not found "${op.id}"`);
        }
        let anchorPos: { x: number; y: number } | undefined;
        if (op.anchorNear) {
          const refId = resolveNodeId(op.anchorNear.nodeId, nodes);
          const refNode = refId ? nodes.find((n) => n.id === refId) : undefined;
          const curNode = nodes.find((n) => n.id === targetId)!;
          if (refNode) {
            const effectiveParentId = op.parentId !== undefined ? op.parentId : curNode.parentId;
            const parentFrame = effectiveParentId
              ? nodes.find((n) => n.id === effectiveParentId && isContainerShape(n.shape))
              : undefined;
            const foreignFrames = nodes.filter(
              (n) =>
                isContainerShape(n.shape) && n.id !== effectiveParentId && n.id !== targetId,
            );
            const leafObstacles = nodes.filter(
              (n) => !isContainerShape(n.shape) && n.id !== targetId,
            );
            const hasPref =
              typeof op.anchorNear.dx === 'number' || typeof op.anchorNear.dy === 'number';
            const effW = reservedFootprintWidth(curNode, op.w);
            anchorPos = findNonOverlappingSlotNear(
              refNode.x,
              refNode.y,
              effW,
              op.h ?? curNode.h,
              leafObstacles,
              hasPref ? { dx: op.anchorNear.dx ?? 0, dy: op.anchorNear.dy ?? 0 } : undefined,
              foreignFrames,
              parentFrame,
            );
          }
        }
        nodes = nodes.map((n) => {
          if (n.id !== targetId) return n;
          const hasExplicitMove =
            op.x !== undefined || op.y !== undefined || anchorPos !== undefined;
          return {
            ...n,
            ...(op.label !== undefined ? { label: op.label } : {}),
            ...(op.shape !== undefined ? { shape: op.shape } : {}),
            ...(op.subtitle !== undefined ? { subtitle: op.subtitle } : {}),
            ...(op.parentId !== undefined ? { parentId: op.parentId } : {}),
            ...(op.color !== undefined ? { color: op.color } : {}),
            ...(op.fill !== undefined ? { fill: op.fill } : {}),
            ...(anchorPos ? { x: anchorPos.x, y: anchorPos.y } : {}),
            ...(op.x !== undefined ? { x: op.x } : {}),
            ...(op.y !== undefined ? { y: op.y } : {}),
            ...(op.w !== undefined ? { w: op.w } : {}),
            ...(op.h !== undefined ? { h: op.h } : {}),
            ...(op.pinned !== undefined
              ? { pinned: op.pinned }
              : hasExplicitMove
                ? { pinned: true }
                : {}),
            ...(op.rough !== undefined ? { rough: op.rough } : {}),
            hlc: hlcStr,
          };
        });
        fastIdx = buildFastNodeIndex(nodes);
        updatedNodeIds.push(targetId);
        break;
      }

      case 'removeNode': {
        const targetId = resolveNodeId(op.id, nodes, fastIdx);
        if (!targetId) {
          const edgeMatch = connectors.find((c) => c.id === op.id);
          if (edgeMatch) {
            connectors = connectors.filter((c) => c.id !== edgeMatch.id);
            existingEdgeIds.delete(edgeMatch.id);
            removedEdgeIds.push(edgeMatch.id);
            recordTombstone(`edge:${edgeMatch.id}`);
            break;
          }
          throw new Error(`removeNode: node not found "${op.id}"`);
        }
        nodes = nodes.filter((n) => n.id !== targetId);
        for (const c of connectors) {
          if (c.fromId === targetId || c.toId === targetId) {
            removedEdgeIds.push(c.id);
            recordTombstone(`edge:${c.id}`);
          }
        }
        connectors = connectors.filter((c) => c.fromId !== targetId && c.toId !== targetId);
        existingNodeIds.delete(targetId);
        fastIdx = buildFastNodeIndex(nodes);
        removedNodeIds.push(targetId);
        recordTombstone(`node:${targetId}`);
        break;
      }

      case 'connect': {
        let fromId = resolveNodeId(op.from, nodes, fastIdx);
        let toId = resolveNodeId(op.to, nodes, fastIdx);
        if ((!fromId || !toId) && options.autoCreateMissingNodes) {
          const autoEnsureEndpoint = (rawRef: string, peerId?: string): string => {
            const nd = buildDiagramNode(
              {
                id: rawRef.trim().replace(/[^A-Za-z0-9_.-]+/g, '_'),
                label: rawRef.trim(),
                shape: inferAutoNodeShape(rawRef),
              },
              existingNodeIds,
              hlcStr,
            );
            const leafObs = nodes.filter((n) => !isContainerShape(n.shape));
            const peerNode = peerId ? nodes.find((n) => n.id === peerId) : undefined;
            const bx = peerNode
              ? peerNode.x + peerNode.w + 72
              : leafObs.length > 0
                ? Math.max(...leafObs.map((n) => n.x + n.w)) + 72
                : 0;
            const by = peerNode
              ? peerNode.y
              : leafObs.length > 0
                ? Math.round(leafObs.reduce((s, n) => s + n.y, 0) / leafObs.length)
                : 0;
            const slot = findNonOverlappingSlotNear(
              bx,
              by,
              reservedFootprintWidth(nd),
              nd.h,
              leafObs,
              { dx: 0, dy: 0 },
              nodes.filter((n) => isContainerShape(n.shape)),
            );
            nd.x = slot.x;
            nd.y = slot.y;
            nodes.push(nd);
            indexAddNode(fastIdx, nd);
            addedNodeIds.push(nd.id);
            return nd.id;
          };
          if (!fromId) fromId = autoEnsureEndpoint(op.from, toId);
          if (!toId) toId = autoEnsureEndpoint(op.to, fromId);
        }
        if (!fromId || !toId) {
          throw new Error(`connect: node not found (from="${op.from}", to="${op.to}")`);
        }
        const eid =
          op.id && !existingEdgeIds.has(op.id)
            ? (existingEdgeIds.add(op.id), op.id)
            : slugId(`edge_${connectors.length + 1}`, existingEdgeIds, 'edge');
        connectors.push({
          id: eid,
          kind: 'connector',
          fromId,
          toId,
          fromPort: op.fromPort ?? 'auto',
          toPort: op.toPort ?? 'auto',
          ...(op.label ? { label: op.label } : {}),
          ...(op.color ? { color: op.color } : {}),
          routing: op.routing ?? 'ortho',
          dash: op.dash ?? 'solid',
          width: 1.75,
          startMarker: op.startMarker ?? 'none',
          endMarker: op.endMarker ?? 'arrow',
          hlc: hlcStr,
        });
        addedEdgeIds.push(eid);
        break;
      }

      case 'disconnect': {
        if (op.id) {
          const exists = connectors.some((c) => c.id === op.id);
          connectors = connectors.filter((c) => c.id !== op.id);
          existingEdgeIds.delete(op.id);
          if (exists) {
            removedEdgeIds.push(op.id);
            recordTombstone(`edge:${op.id}`);
          }
        } else if (op.from && op.to) {
          const fromId = resolveNodeId(op.from, nodes, fastIdx) ?? op.from;
          const toId = resolveNodeId(op.to, nodes, fastIdx) ?? op.to;
          const matched = connectors.filter((c) => c.fromId === fromId && c.toId === toId);
          for (const m of matched) {
            removedEdgeIds.push(m.id);
            recordTombstone(`edge:${m.id}`);
          }
          recordTombstone(`edgePair:${fromId}->${toId}`);
          connectors = connectors.filter((c) => !(c.fromId === fromId && c.toId === toId));
        } else {
          throw new Error('disconnect requires either `id` or both `from` and `to`');
        }
        break;
      }

      case 'updateEdge': {
        // Added in 2.2.1: relabel/restyle an existing edge in place (no duplicate edge, routing untouched).
        let matchedCount = 0;
        const fromId = !op.id && op.from ? (resolveNodeId(op.from, nodes, fastIdx) ?? op.from) : undefined;
        const toId = !op.id && op.to ? (resolveNodeId(op.to, nodes, fastIdx) ?? op.to) : undefined;
        if (!op.id && (!op.from || !op.to)) {
          throw new Error('updateEdge requires either `id` or both `from` and `to`');
        }
        for (let ci = 0; ci < connectors.length; ci++) {
          const c = connectors[ci];
          const hit = op.id ? c.id === op.id : c.fromId === fromId && c.toId === toId;
          if (hit) {
            matchedCount++;
            connectors[ci] = {
              ...c,
              ...(op.label !== undefined ? { label: op.label } : {}),
              ...(op.dash !== undefined ? { dash: op.dash } : {}),
              hlc: hlcStr,
            };
          }
        }
        if (matchedCount === 0) {
          throw new Error(`updateEdge: no matching edge for ${op.id ?? `${op.from} -> ${op.to}`}`);
        }
        break;
      }

      case 'relayout': {
        explicitRelayout = true;
        const pinnedCoords = new Map<string, { x: number; y: number }>();
        for (const n of nodes) {
          if (n.pinned) pinnedCoords.set(n.id, { x: n.x, y: n.y });
        }
        nodes = autoLayoutNodes(nodes, connectors, op.direction ?? 'LR').map((n) => {
          const pin = pinnedCoords.get(n.id);
          return pin ? { ...n, x: pin.x, y: pin.y, pinned: true, hlc: hlcStr } : { ...n, hlc: hlcStr };
        });
        fastIdx = buildFastNodeIndex(nodes);
        break;
      }

      case 'setTheme': {
        meta.theme = op.theme;
        break;
      }

      case 'setTitle': {
        meta.title = op.title;
        break;
      }

      default: {
        throw new Error(`Unknown op: ${JSON.stringify((op as { op?: unknown }).op)}`);
      }
    }
  }

  if (!preserveExisting && addedUnpositionedNode && !explicitRelayout && connectors.length > 0) {
    nodes = autoLayoutNodes(nodes, connectors, 'LR');
  }

  const pinnedNodeIds = nodes.filter((n) => n.pinned).map((n) => n.id);
  meta.updatedAt = new Date(hlcTs.wallTimeMs).toISOString();
  meta.hlc = hlcStr;
  meta.deviceId = deviceId;
  if (pinnedNodeIds.length > 0) {
    meta.pinnedNodeIds = pinnedNodeIds;
  } else {
    delete meta.pinnedNodeIds;
  }

  const nextDoc: NaksaBoardFile = {
    ...doc,
    schema: doc.schema ?? 1,
    meta,
    snapshot: {
      ...doc.snapshot,
      diagramNodes: nodes,
      connectors,
    },
  };

  const delta: CompactBoardDeltaSummary = {
    title: meta.title,
    theme: meta.theme ?? 'light',
    hlc: hlcStr,
    nodeCount: nodes.length,
    edgeCount: connectors.length,
    pinnedCount: pinnedNodeIds.length,
    addedNodeIds,
    updatedNodeIds,
    removedNodeIds,
    addedEdgeIds,
    removedEdgeIds,
  };

  return { doc: nextDoc, delta };
}

export function applyBoardOps(
  doc: NaksaBoardFile,
  ops: BoardOp[],
  options: ApplyBoardOpsOptions = {},
): NaksaBoardFile {
  return applyBoardOpsWithDelta(doc, ops, options).doc;
}

export function boardToMermaid(doc: NaksaBoardFile): string {
  return exportGraphToMermaid(doc.snapshot.diagramNodes, doc.snapshot.connectors);
}

export function summarizeBoardCompact(
  doc: NaksaBoardFile,
  delta?: Partial<CompactBoardDeltaSummary>,
): CompactBoardDeltaSummary {
  const pinnedCount = doc.snapshot.diagramNodes.filter((n) => n.pinned).length;
  return {
    title: doc.meta.title,
    theme: doc.meta.theme ?? 'light',
    ...(doc.meta.hlc ? { hlc: doc.meta.hlc } : {}),
    nodeCount: doc.snapshot.diagramNodes.length,
    edgeCount: doc.snapshot.connectors.length,
    pinnedCount,
    addedNodeIds: delta?.addedNodeIds ?? [],
    updatedNodeIds: delta?.updatedNodeIds ?? [],
    removedNodeIds: delta?.removedNodeIds ?? [],
    addedEdgeIds: delta?.addedEdgeIds ?? [],
    removedEdgeIds: delta?.removedEdgeIds ?? [],
  };
}

/**
 * Full structural summary of a NaksaBoardFile (including node/edge lists and Mermaid export).
 */
export function summarizeBoard(doc: NaksaBoardFile): BoardSummary {
  const nodes = doc.snapshot.diagramNodes.map((n) => ({
    id: n.id,
    label: n.label,
    shape: n.shape,
    ...(n.subtitle ? { subtitle: n.subtitle } : {}),
    ...(n.parentId ? { parentId: n.parentId } : {}),
    ...(n.color ? { color: n.color } : {}),
    ...(n.pinned ? { pinned: true } : {}),
  }));
  const edges = doc.snapshot.connectors
    .filter((c) => c.fromId && c.toId)
    .map((c) => ({
      id: c.id,
      from: c.fromId as string,
      to: c.toId as string,
      ...(c.label ? { label: c.label } : {}),
      ...(c.dash && c.dash !== 'solid' ? { dash: String(c.dash) } : {}),
    }));

  return {
    title: doc.meta.title,
    theme: doc.meta.theme ?? 'light',
    ...(doc.meta.hlc ? { hlc: doc.meta.hlc } : {}),
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
    mermaid: boardToMermaid(doc),
  };
}

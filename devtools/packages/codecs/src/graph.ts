import {
  autoLayoutNodes,
  createEmptySnapshot,
  type Connector,
  type DashStyle,
  type DiagramNode,
  type ErdField,
  type MarkerType,
  type NaksaBoardFile,
  type ShapeKind,
} from '@naksa/engine';
import { getIconById, resolveIconForTech } from '@naksa/icons';

export type CodecDiagramType =
  | 'flowchart'
  | 'sequence'
  | 'er'
  | 'class'
  | 'state'
  | 'c4'
  | 'deployment';

export interface CodecNode {
  id: string;
  label: string;
  subtitle?: string;
  shape?: ShapeKind | string;
  groupId?: string;
  color?: string;
  fill?: string;
  iconKey?: string;
  fields?: ErdField[];
  attributes?: string[];
  methods?: string[];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface CodecEdge {
  id?: string;
  from: string;
  to: string;
  label?: string;
  dash?: DashStyle;
  startMarker?: MarkerType;
  endMarker?: MarkerType;
  width?: number;
  color?: string;
}

export interface CodecGroup {
  id: string;
  label: string;
  parentId?: string;
  color?: string;
  fill?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface CodecGraph {
  title: string;
  diagramType: CodecDiagramType;
  direction: 'LR' | 'TB';
  nodes: CodecNode[];
  edges: CodecEdge[];
  groups: CodecGroup[];
}

export function sanitizeId(raw: string, fallback = 'node'): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `n_${cleaned}` : cleaned;
}

function shapeSupportsIcon(shape: string): boolean {
  return (
    shape !== 'decision' &&
    shape !== 'legal_clause' &&
    shape !== 'circle_event' &&
    shape !== 'c4_person' &&
    shape !== 'erd_entity' &&
    shape !== 'uml_class' &&
    shape !== 'sw_lifeline' &&
    shape !== 'frame' &&
    shape !== 'swimlane' &&
    shape !== 'text'
  );
}

function inferSemanticNodeColor(label: string, subtitle: string | undefined, shape: string): string | undefined {
  if (shape === 'decision' || shape === 'legal_clause') return 'amber';
  if (shape === 'database') return 'emerald';
  if (shape === 'c4_person') return 'indigo';
  if (shape === 'erd_entity') return 'teal';
  if (shape === 'uml_class') return 'violet';

  const text = `${label} ${subtitle ?? ''}`;
  if (/\b(auth|oauth|passkey|jwt|mtls|waf|shield|guard|ddos|pii|firewall|kms|hsm|security|iam|policy|compliance)\b/i.test(text)) {
    return 'rose';
  }
  if (/\b(db|database|ledger|sql|store|vault|bucket|cache|lock|storage|warehouse|olap|vector|graph|artifact|worm)\b/i.test(text)) {
    return 'emerald';
  }
  if (/\b(model|llm|ai|ml|gnn|agent|planner|rerank|embedding|rag|copilot|inference|frontier|neural)\b/i.test(text)) {
    return 'violet';
  }
  if (/\b(queue|kafka|stream|event|bus|webhook|relay|cdc|outbox|pubsub|worker|dispatcher|otel|telemetry|trace|indexer|ast)\b/i.test(text)) {
    return 'amber';
  }
  if (/\b(client|mobile|ios|android|web|browser|ui|workbench|sdk|wallet|checkout|user|partner|portal|app|feed|venue|broker|fix|itch|globex|clearing|settlement|exchange)\b/i.test(text)) {
    return 'blue';
  }
  if (/\b(fpga|nic|kernel|dma|clock|ptp|onload|hardware|verilog|asic)\b/i.test(text)) {
    return 'teal';
  }
  if (/\b(gateway|ingress|proxy|router|mesh|api|coordinator|orchestrator|saga|sandbox|fx|rail|iso|sepa|ach|service|engine|sequencer|raft|matching|disruptor|ring|book|consensus)\b/i.test(text)) {
    return 'indigo';
  }
  return undefined;
}

function defaultNodeDimensions(node: CodecNode, hasIcon = false): { w: number; h: number } {
  const shape = node.shape ?? 'rounded_process';
  if (shape === 'erd_entity') {
    const fieldCount = node.fields?.length ?? 0;
    return { w: 212, h: Math.max(88, 48 + fieldCount * 22) };
  }
  if (shape === 'uml_class') {
    const attrCount = node.attributes?.length ?? 0;
    const methodCount = node.methods?.length ?? 0;
    return { w: 216, h: Math.max(96, 54 + (attrCount + methodCount) * 20) };
  }
  if (shape === 'sw_lifeline') {
    return { w: 144, h: 280 };
  }
  if (shape === 'circle_event') {
    return { w: 72, h: 72 };
  }
  if (shape === 'decision' || shape === 'legal_clause') {
    const cleanLen = node.label.trim().length;
    if (cleanLen <= 15 || !node.label.trim().includes(' ')) {
      return {
        w: Math.min(256, Math.max(164, Math.round(cleanLen * 8.4 + 62))),
        h: 94,
      };
    }
    const perLine = Math.ceil(cleanLen * 0.56);
    return {
      w: Math.min(264, Math.max(192, Math.round(perLine * 9.6 + 80))),
      h: 106,
    };
  }
  if (shape === 'c4_person') {
    return { w: 152, h: 108 };
  }

  const cleanLabel = node.label.trim();
  const willWrap = cleanLabel.length > 24 && cleanLabel.includes(' ');
  const effectiveLabelChars = willWrap ? Math.ceil(cleanLabel.length * 0.56) : cleanLabel.length;
  const subChars = node.subtitle ? Math.round(node.subtitle.trim().length * 0.85) : 0;
  const targetChars = Math.max(effectiveLabelChars, subChars);
  const iconAllowance = hasIcon && shapeSupportsIcon(shape) ? 36 : 0;
  const shapeAllowance =
    shape === 'sw_gateway' || shape === 'preparation' || shape === 'io_data' || shape === 'subroutine'
      ? 46
      : 32;

  if (shape === 'database') {
    const w = Math.min(260, Math.max(176, Math.round(targetChars * 7.6 + 38 + iconAllowance)));
    const h = (node.subtitle ? 92 : 82) + (willWrap ? 12 : 0);
    return { w, h };
  }

  const w = Math.min(256, Math.max(158, Math.round(targetChars * 7.5 + shapeAllowance + iconAllowance)));
  const h = (node.subtitle ? 82 : 66) + (willWrap ? 14 : 0);
  return { w, h };
}

function computeGroupDepth(groupId: string, groupMap: Map<string, CodecGroup>): number {
  let depth = 0;
  let curr = groupMap.get(groupId);
  const visited = new Set<string>();
  while (curr?.parentId && groupMap.has(curr.parentId) && !visited.has(curr.parentId)) {
    visited.add(curr.parentId);
    depth++;
    curr = groupMap.get(curr.parentId);
  }
  return depth;
}

/**
 * Convert a universal `CodecGraph` into a `NaksaBoardFile`, automatically
 * matching curated vector icons from `@naksa/icons` and laying out nodes & frames.
 */
export function codecGraphToNaksaBoard(graph: CodecGraph): NaksaBoardFile {
  const now = new Date().toISOString();
  const snapshot = createEmptySnapshot();
  const groupIds = new Set(graph.groups.map((g) => g.id));

  const diagramNodes: DiagramNode[] = graph.nodes.map((cn) => {
    const shape = cn.shape ?? 'rounded_process';
    const allowIcon = shapeSupportsIcon(shape);
    let iconDef = allowIcon && cn.iconKey ? getIconById(cn.iconKey) ?? null : null;
    if (!iconDef && allowIcon) {
      const techQuery = [cn.label, cn.subtitle].filter(Boolean).join(' ');
      iconDef = resolveIconForTech(techQuery);
    }
    const dims = defaultNodeDimensions(cn, Boolean(iconDef || (allowIcon && cn.iconKey)));
    const inferredColor =
      cn.color ?? (iconDef ? iconDef.color : inferSemanticNodeColor(cn.label, cn.subtitle, shape));

    const node: DiagramNode = {
      id: cn.id,
      kind: 'diagram_node',
      shape,
      label: cn.label,
      ...(cn.subtitle ? { subtitle: cn.subtitle } : {}),
      ...(cn.groupId && groupIds.has(cn.groupId) ? { parentId: cn.groupId } : {}),
      ...(iconDef
        ? {
            iconKey: iconDef.id,
            svgBody: iconDef.svgInner,
          }
        : allowIcon && cn.iconKey
          ? { iconKey: cn.iconKey }
          : {}),
      ...(inferredColor ? { color: inferredColor } : {}),
      ...(cn.fill ? { fill: cn.fill } : {}),
      ...(cn.fields && cn.fields.length > 0 ? { fields: cn.fields } : {}),
      ...(cn.attributes && cn.attributes.length > 0 ? { attributes: cn.attributes } : {}),
      ...(cn.methods && cn.methods.length > 0 ? { methods: cn.methods } : {}),
      x: cn.x ?? 0,
      y: cn.y ?? 0,
      w: cn.w ?? dims.w,
      h: cn.h ?? dims.h,
      zIndex: 1,
    };
    return node;
  });

  const connectors: Connector[] = graph.edges.map((ce, idx) => ({
    id: ce.id ?? `edge_${idx + 1}`,
    kind: 'connector',
    fromId: ce.from,
    toId: ce.to,
    fromPort: 'auto',
    toPort: 'auto',
    ...(ce.label ? { label: ce.label } : {}),
    ...(ce.dash ? { dash: ce.dash } : {}),
    ...(ce.startMarker ? { startMarker: ce.startMarker } : {}),
    endMarker: ce.endMarker ?? 'arrow',
    ...(ce.width ? { width: ce.width } : {}),
    ...(ce.color ? { color: ce.color } : {}),
    routing: graph.diagramType === 'sequence' ? 'straight' : 'ortho',
  }));

  const hasExplicitCoords =
    graph.nodes.length > 0 &&
    graph.nodes.every((n) => typeof n.x === 'number' && typeof n.y === 'number');

  let laidOutNodes: DiagramNode[];
  if (hasExplicitCoords) {
    laidOutNodes = diagramNodes;
  } else if (graph.diagramType === 'sequence') {
    // Arrange sequence lifelines evenly left-to-right
    let cursorX = 60;
    laidOutNodes = diagramNodes.map((n) => {
      const placed = { ...n, x: cursorX, y: 60 };
      cursorX += n.w + 80;
      return placed;
    });
  } else {
    laidOutNodes = autoLayoutNodes(diagramNodes, connectors, graph.direction);
  }

  // Compute group frame bounding boxes bottom-up (deepest nested groups first)
  const groupMap = new Map<string, CodecGroup>(graph.groups.map((g) => [g.id, g]));
  const nodeById = new Map<string, DiagramNode>(laidOutNodes.map((n) => [n.id, n]));
  const groupFrameById = new Map<string, DiagramNode>();

  const sortedGroups = [...graph.groups].sort(
    (a, b) => computeGroupDepth(b.id, groupMap) - computeGroupDepth(a.id, groupMap),
  );

  for (const grp of sortedGroups) {
    const memberRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const cn of graph.nodes) {
      if (cn.groupId === grp.id) {
        const placed = nodeById.get(cn.id);
        if (placed) memberRects.push({ x: placed.x, y: placed.y, w: placed.w, h: placed.h });
      }
    }
    for (const childGrp of graph.groups) {
      if (childGrp.parentId === grp.id) {
        const childFrame = groupFrameById.get(childGrp.id);
        if (childFrame) {
          memberRects.push({
            x: childFrame.x,
            y: childFrame.y,
            w: childFrame.w,
            h: childFrame.h,
          });
        }
      }
    }

    const depth = computeGroupDepth(grp.id, groupMap);
    const padX = 28;
    const padTop = 44;
    const padBottom = 24;

    let x = grp.x ?? 40;
    let y = grp.y ?? 40;
    let w = grp.w ?? 260;
    let h = grp.h ?? 160;

    if (memberRects.length > 0 && (grp.x === undefined || grp.y === undefined)) {
      const minX = Math.min(...memberRects.map((r) => r.x));
      const minY = Math.min(...memberRects.map((r) => r.y));
      const maxX = Math.max(...memberRects.map((r) => r.x + r.w));
      const maxY = Math.max(...memberRects.map((r) => r.y + r.h));
      x = minX - padX;
      y = minY - padTop;
      w = maxX - minX + padX * 2;
      h = maxY - minY + padTop + padBottom;
    }

    const frameNode: DiagramNode = {
      id: grp.id,
      kind: 'diagram_node',
      shape: 'frame',
      label: grp.label,
      ...(grp.parentId && groupIds.has(grp.parentId) ? { parentId: grp.parentId } : {}),
      ...(grp.color ? { color: grp.color } : {}),
      ...(grp.fill ? { fill: grp.fill } : {}),
      x,
      y,
      w,
      h,
      zIndex: -20 + depth,
    };
    groupFrameById.set(grp.id, frameNode);
  }

  // Place frames before regular nodes in declaration order
  const orderedFrames = graph.groups
    .map((g) => groupFrameById.get(g.id))
    .filter((f): f is DiagramNode => Boolean(f));

  snapshot.diagramNodes = [...orderedFrames, ...laidOutNodes];
  snapshot.connectors = connectors;

  return {
    schema: 1,
    meta: {
      title: graph.title || 'Untitled Diagram',
      createdAt: now,
      updatedAt: now,
    },
    snapshot,
  };
}

function rectContains(outer: DiagramNode, inner: DiagramNode): boolean {
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return (
    cx >= outer.x &&
    cx <= outer.x + outer.w &&
    cy >= outer.y &&
    cy <= outer.y + outer.h
  );
}

/**
 * Convert a `NaksaBoardFile` back into a universal `CodecGraph`, reconstructing
 * group hierarchy from frame containment and inferring diagram type & flow direction.
 */
export function naksaBoardToCodecGraph(doc: NaksaBoardFile): CodecGraph {
  const allNodes = doc.snapshot.diagramNodes;
  const frames = allNodes.filter((n) => n.shape === 'frame' || n.shape === 'swimlane');
  const regularNodes = allNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');

  // Reconstruct nested group hierarchy (smallest enclosing frame is the direct parent)
  const groups: CodecGroup[] = frames.map((frame) => {
    const area = frame.w * frame.h;
    let parent: DiagramNode | undefined;
    let parentArea = Infinity;
    for (const candidate of frames) {
      if (candidate.id === frame.id) continue;
      const candArea = candidate.w * candidate.h;
      if (candArea > area && candArea < parentArea && rectContains(candidate, frame)) {
        parent = candidate;
        parentArea = candArea;
      }
    }
    return {
      id: frame.id,
      label: frame.label,
      ...(parent ? { parentId: parent.id } : {}),
      ...(frame.color ? { color: frame.color } : {}),
      ...(frame.fill ? { fill: frame.fill } : {}),
      x: frame.x,
      y: frame.y,
      w: frame.w,
      h: frame.h,
    };
  });

  const nodes: CodecNode[] = regularNodes.map((n) => {
    let bestFrame: DiagramNode | undefined;
    let bestArea = Infinity;
    for (const f of frames) {
      const area = f.w * f.h;
      if (area < bestArea && rectContains(f, n)) {
        bestFrame = f;
        bestArea = area;
      }
    }
    return {
      id: n.id,
      label: n.label,
      ...(n.subtitle ? { subtitle: n.subtitle } : {}),
      shape: n.shape,
      ...(bestFrame ? { groupId: bestFrame.id } : {}),
      ...(n.color ? { color: n.color } : {}),
      ...(n.fill ? { fill: n.fill } : {}),
      ...(n.iconKey ? { iconKey: n.iconKey } : {}),
      ...(n.fields && n.fields.length > 0 ? { fields: n.fields } : {}),
      ...(n.attributes && n.attributes.length > 0 ? { attributes: n.attributes } : {}),
      ...(n.methods && n.methods.length > 0 ? { methods: n.methods } : {}),
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
    };
  });

  const nodeIds = new Set(allNodes.map((n) => n.id));
  const edges: CodecEdge[] = doc.snapshot.connectors
    .filter((c): c is Connector & { fromId: string; toId: string } =>
      Boolean(c.fromId && c.toId && nodeIds.has(c.fromId) && nodeIds.has(c.toId)),
    )
    .map((c) => ({
      id: c.id,
      from: c.fromId,
      to: c.toId,
      ...(c.label ? { label: c.label } : {}),
      ...(c.dash ? { dash: c.dash as DashStyle } : {}),
      ...(c.startMarker ? { startMarker: c.startMarker as MarkerType } : {}),
      ...(c.endMarker ? { endMarker: c.endMarker as MarkerType } : {}),
      ...(c.width ? { width: c.width } : {}),
      ...(c.color ? { color: c.color } : {}),
    }));

  // Infer diagramType
  let diagramType: CodecDiagramType = 'flowchart';
  if (regularNodes.some((n) => n.shape === 'erd_entity')) {
    diagramType = 'er';
  } else if (regularNodes.some((n) => n.shape === 'sw_lifeline')) {
    diagramType = 'sequence';
  } else if (regularNodes.some((n) => n.shape === 'uml_class')) {
    diagramType = 'class';
  } else if (regularNodes.some((n) => n.shape === 'c4_container' || n.shape === 'c4_person')) {
    diagramType = 'c4';
  }

  // Infer direction from node spread
  let direction: 'LR' | 'TB' = 'LR';
  if (regularNodes.length >= 2) {
    const xs = regularNodes.map((n) => n.x + n.w / 2);
    const ys = regularNodes.map((n) => n.y + n.h / 2);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    direction = spanY > spanX * 1.25 ? 'TB' : 'LR';
  }

  return {
    title: doc.meta.title || 'Untitled Diagram',
    diagramType,
    direction,
    nodes,
    edges,
    groups,
  };
}

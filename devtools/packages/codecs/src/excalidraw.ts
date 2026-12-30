import type { DashStyle, MarkerType, ShapeKind } from '@naksa/engine';
import type { CodecEdge, CodecGraph, CodecGroup, CodecNode } from './graph.js';

interface ExcalidrawBinding {
  elementId: string;
  focus?: number;
  gap?: number;
}

interface ExcalidrawBoundElement {
  id: string;
  type: 'text' | 'arrow';
}

interface ExcalidrawElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: string;
  strokeWidth?: number;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  roughness?: number;
  opacity?: number;
  roundness?: { type: number } | null;
  text?: string;
  originalText?: string;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  containerId?: string | null;
  boundElements?: ExcalidrawBoundElement[] | null;
  points?: Array<[number, number]>;
  startBinding?: ExcalidrawBinding | null;
  endBinding?: ExcalidrawBinding | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  name?: string | null;
  frameId?: string | null;
  isDeleted?: boolean;
  seed?: number;
  version?: number;
  versionNonce?: number;
  groupIds?: string[];
}

interface ExcalidrawFile {
  type: 'excalidraw';
  version: number;
  source?: string;
  elements: ExcalidrawElement[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
}

function excalidrawTypeToShape(el: ExcalidrawElement): ShapeKind {
  switch (el.type) {
    case 'diamond':
      return 'decision';
    case 'ellipse':
      return 'circle_event';
    case 'rectangle':
      return el.roundness ? 'rounded_process' : 'process';
    default:
      return 'rounded_process';
  }
}

function naksaShapeToExcalidrawType(shape?: string): { type: 'rectangle' | 'ellipse' | 'diamond'; rounded: boolean } {
  switch (shape) {
    case 'decision':
      return { type: 'diamond', rounded: false };
    case 'circle_event':
      return { type: 'ellipse', rounded: false };
    case 'process':
      return { type: 'rectangle', rounded: false };
    default:
      return { type: 'rectangle', rounded: true };
  }
}

function excalidrawArrowheadToMarker(head: string | null | undefined): MarkerType {
  if (!head) return 'none';
  if (head === 'dot') return 'circle';
  if (head === 'bar') return 'bar';
  if (head === 'diamond') return 'diamond';
  return 'arrow';
}

function markerToExcalidrawArrowhead(marker: MarkerType | undefined): string | null {
  if (!marker || marker === 'none') return null;
  if (marker === 'circle' || marker === 'hollow_circle') return 'dot';
  if (marker === 'bar') return 'bar';
  if (marker === 'diamond' || marker === 'hollow_diamond') return 'diamond';
  return 'arrow';
}

/**
 * Parse Excalidraw v2 JSON into a `CodecGraph`.
 */
export function parseExcalidrawToGraph(input: string): CodecGraph {
  let parsed: ExcalidrawFile;
  try {
    parsed = JSON.parse(input) as ExcalidrawFile;
  } catch (err) {
    throw new Error(`Invalid Excalidraw JSON: ${(err as Error).message}`);
  }
  if (!parsed || parsed.type !== 'excalidraw' || !Array.isArray(parsed.elements)) {
    throw new Error('Invalid Excalidraw v2 document: expected { type: "excalidraw", elements: [...] }');
  }

  const active = parsed.elements.filter((el) => el && !el.isDeleted);
  const textByContainer = new Map<string, string>();
  for (const el of active) {
    if (el.type === 'text' && el.containerId) {
      const txt = (el.originalText ?? el.text ?? '').trim();
      if (txt) textByContainer.set(el.containerId, txt);
    }
  }

  const groups: CodecGroup[] = [];
  const nodes: CodecNode[] = [];
  const edges: CodecEdge[] = [];

  for (const el of active) {
    if (el.type === 'frame') {
      groups.push({
        id: el.id,
        label: el.name || el.id,
        x: Math.round(el.x),
        y: Math.round(el.y),
        w: Math.round(el.width),
        h: Math.round(el.height),
      });
    } else if (el.type === 'rectangle' || el.type === 'ellipse' || el.type === 'diamond') {
      const label = textByContainer.get(el.id) || el.id;
      const color =
        el.strokeColor && el.strokeColor !== '#1e1e1e' && el.strokeColor !== '#000000'
          ? el.strokeColor
          : undefined;
      const fill =
        el.backgroundColor && el.backgroundColor !== 'transparent'
          ? el.backgroundColor
          : undefined;
      nodes.push({
        id: el.id,
        label,
        shape: excalidrawTypeToShape(el),
        ...(el.frameId ? { groupId: el.frameId } : {}),
        ...(color ? { color } : {}),
        ...(fill ? { fill } : {}),
        x: Math.round(el.x),
        y: Math.round(el.y),
        w: Math.round(el.width),
        h: Math.round(el.height),
      });
    }
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const el of active) {
    if (el.type !== 'arrow' && el.type !== 'line') continue;
    const from = el.startBinding?.elementId;
    const to = el.endBinding?.elementId;
    if (!from || !to || !nodeIds.has(from) || !nodeIds.has(to)) continue;
    const label = textByContainer.get(el.id);
    const dash: DashStyle | undefined =
      el.strokeStyle === 'dashed' || el.strokeStyle === 'dotted' ? el.strokeStyle : undefined;
    edges.push({
      id: el.id,
      from,
      to,
      ...(label ? { label } : {}),
      ...(dash ? { dash } : {}),
      startMarker: excalidrawArrowheadToMarker(el.startArrowhead),
      endMarker:
        el.type === 'line'
          ? 'none'
          : el.endArrowhead === undefined
            ? 'arrow'
            : excalidrawArrowheadToMarker(el.endArrowhead),
    });
  }

  return {
    title: 'Excalidraw Diagram',
    diagramType: 'flowchart',
    direction: 'LR',
    nodes,
    edges,
    groups,
  };
}

/**
 * Export a `CodecGraph` to valid Excalidraw v2 JSON with bound text elements
 * and `startBinding` / `endBinding` arrows.
 */
export function exportGraphToExcalidraw(graph: CodecGraph): string {
  const elements: ExcalidrawElement[] = [];
  let seed = 1001;

  // Map outgoing/incoming arrow IDs per node for boundElements
  const boundArrowsByNode = new Map<string, string[]>();
  const edgeIds = graph.edges.map((e, idx) => e.id || `arrow_${idx + 1}`);
  graph.edges.forEach((e, idx) => {
    const eid = edgeIds[idx];
    if (!boundArrowsByNode.has(e.from)) boundArrowsByNode.set(e.from, []);
    if (!boundArrowsByNode.has(e.to)) boundArrowsByNode.set(e.to, []);
    boundArrowsByNode.get(e.from)!.push(eid);
    boundArrowsByNode.get(e.to)!.push(eid);
  });

  // Frames
  for (const g of graph.groups) {
    elements.push({
      id: g.id,
      type: 'frame',
      name: g.label,
      x: g.x ?? 40,
      y: g.y ?? 40,
      width: g.w ?? 300,
      height: g.h ?? 200,
      angle: 0,
      strokeColor: '#94a3b8',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      seed: seed++,
      version: 1,
      versionNonce: seed++,
      isDeleted: false,
      groupIds: [],
      boundElements: null,
    });
  }

  const nodeRect = new Map<string, { x: number; y: number; w: number; h: number }>();

  // Nodes + bound text
  graph.nodes.forEach((n, idx) => {
    const x = n.x ?? 60 + idx * 220;
    const y = n.y ?? 80;
    const w = n.w ?? 168;
    const h = n.h ?? 72;
    nodeRect.set(n.id, { x, y, w, h });

    const { type, rounded } = naksaShapeToExcalidrawType(n.shape);
    const textId = `${n.id}_text`;
    const bound: ExcalidrawBoundElement[] = [
      { id: textId, type: 'text' },
      ...(boundArrowsByNode.get(n.id) ?? []).map((aid) => ({ id: aid, type: 'arrow' as const })),
    ];

    elements.push({
      id: n.id,
      type,
      x,
      y,
      width: w,
      height: h,
      angle: 0,
      strokeColor: n.color ?? '#1e1e1e',
      backgroundColor: n.fill ?? '#f8fafc',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      opacity: 100,
      roundness: rounded ? { type: 3 } : null,
      boundElements: bound,
      frameId: n.groupId ?? null,
      seed: seed++,
      version: 1,
      versionNonce: seed++,
      isDeleted: false,
      groupIds: [],
    });

    elements.push({
      id: textId,
      type: 'text',
      x: x + 10,
      y: y + Math.round(h / 2) - 10,
      width: Math.max(40, w - 20),
      height: 22,
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      text: n.label,
      originalText: n.label,
      fontSize: 16,
      fontFamily: 1,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: n.id,
      frameId: n.groupId ?? null,
      seed: seed++,
      version: 1,
      versionNonce: seed++,
      isDeleted: false,
      groupIds: [],
      boundElements: null,
    });
  });

  // Arrows + optional bound label text
  graph.edges.forEach((e, idx) => {
    const fromRect = nodeRect.get(e.from);
    const toRect = nodeRect.get(e.to);
    if (!fromRect || !toRect) return;

    const arrowId = edgeIds[idx];
    const startX = fromRect.x + fromRect.w;
    const startY = fromRect.y + fromRect.h / 2;
    const endX = toRect.x;
    const endY = toRect.y + toRect.h / 2;
    const dx = endX - startX;
    const dy = endY - startY;

    const labelTextId = e.label ? `${arrowId}_text` : null;

    elements.push({
      id: arrowId,
      type: 'arrow',
      x: startX,
      y: startY,
      width: Math.abs(dx),
      height: Math.abs(dy),
      angle: 0,
      strokeColor: e.color ?? '#1e1e1e',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: e.width ?? 2,
      strokeStyle: e.dash ?? 'solid',
      roughness: 1,
      opacity: 100,
      points: [
        [0, 0],
        [dx, dy],
      ],
      startBinding: { elementId: e.from, focus: 0, gap: 4 },
      endBinding: { elementId: e.to, focus: 0, gap: 4 },
      startArrowhead: markerToExcalidrawArrowhead(e.startMarker),
      endArrowhead: markerToExcalidrawArrowhead(e.endMarker ?? 'arrow'),
      boundElements: labelTextId ? [{ id: labelTextId, type: 'text' }] : null,
      seed: seed++,
      version: 1,
      versionNonce: seed++,
      isDeleted: false,
      groupIds: [],
    });

    if (e.label && labelTextId) {
      elements.push({
        id: labelTextId,
        type: 'text',
        x: startX + dx / 2 - 40,
        y: startY + dy / 2 - 12,
        width: 80,
        height: 20,
        angle: 0,
        strokeColor: '#1e1e1e',
        backgroundColor: 'transparent',
        fillStyle: 'solid',
        strokeWidth: 1,
        strokeStyle: 'solid',
        roughness: 0,
        opacity: 100,
        text: e.label,
        originalText: e.label,
        fontSize: 14,
        fontFamily: 1,
        textAlign: 'center',
        verticalAlign: 'middle',
        containerId: arrowId,
        seed: seed++,
        version: 1,
        versionNonce: seed++,
        isDeleted: false,
        groupIds: [],
        boundElements: null,
      });
    }
  });

  const payload: ExcalidrawFile = {
    type: 'excalidraw',
    version: 2,
    source: 'https://naksa.dev',
    elements,
    appState: {
      viewBackgroundColor: '#ffffff',
    },
    files: {},
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

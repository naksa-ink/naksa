import type { Connector, DiagramNode } from '../types.js';

/**
 * Clean Sugiyama-inspired layered auto-layout (Top-to-Bottom or Left-to-Right).
 */
export function autoLayoutNodes(
  nodes: DiagramNode[],
  connectors: Connector[],
  direction: 'TB' | 'LR' = 'LR',
): DiagramNode[] {
  const layoutable = nodes.filter(
    (n) => n.shape !== 'frame' && n.shape !== 'swimlane',
  );
  if (layoutable.length === 0) return nodes;

  const idSet = new Set(layoutable.map((n) => n.id));
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of layoutable) {
    outgoing.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const c of connectors) {
    if (!c.fromId || !c.toId || c.fromId === c.toId) continue;
    if (!idSet.has(c.fromId) || !idSet.has(c.toId)) continue;
    outgoing.get(c.fromId)!.push(c.toId);
    inDegree.set(c.toId, (inDegree.get(c.toId) ?? 0) + 1);
  }

  const rank = new Map<string, number>();
  const queue: string[] = [];
  for (const n of layoutable) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      rank.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (queue.length === 0) {
    rank.set(layoutable[0].id, 0);
    queue.push(layoutable[0].id);
  }

  const visitedCount = new Map<string, number>();
  while (queue.length > 0) {
    const u = queue.shift()!;
    const r = rank.get(u) ?? 0;
    for (const v of outgoing.get(u) ?? []) {
      const visits = (visitedCount.get(v) ?? 0) + 1;
      if (visits > layoutable.length) continue;
      visitedCount.set(v, visits);
      if (r + 1 > (rank.get(v) ?? -1)) {
        rank.set(v, r + 1);
        queue.push(v);
      }
    }
  }

  for (const n of layoutable) {
    if (!rank.has(n.id)) rank.set(n.id, 0);
  }

  const layers = new Map<number, DiagramNode[]>();
  for (const n of layoutable) {
    const r = rank.get(n.id) ?? 0;
    if (!layers.has(r)) layers.set(r, []);
    layers.get(r)!.push(n);
  }

  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  const gapPrimary = direction === 'LR' ? 96 : 84;
  const gapCross = direction === 'LR' ? 56 : 64;

  const positions = new Map<string, { x: number; y: number }>();
  let cursorPrimary = 0;

  for (const r of sortedRanks) {
    const group = layers.get(r)!;
    const maxPrimary = Math.max(...group.map((n) => (direction === 'LR' ? n.w : n.h)));
    const totalCross =
      group.reduce((acc, n) => acc + (direction === 'LR' ? n.h : n.w), 0) +
      gapCross * Math.max(0, group.length - 1);
    let cursorCross = -totalCross / 2;

    for (const n of group) {
      if (direction === 'LR') {
        positions.set(n.id, {
          x: Math.round(cursorPrimary + (maxPrimary - n.w) / 2),
          y: Math.round(cursorCross),
        });
        cursorCross += n.h + gapCross;
      } else {
        positions.set(n.id, {
          x: Math.round(cursorCross),
          y: Math.round(cursorPrimary + (maxPrimary - n.h) / 2),
        });
        cursorCross += n.w + gapCross;
      }
    }
    cursorPrimary += maxPrimary + gapPrimary;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of layoutable) {
    const p = positions.get(n.id)!;
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x + n.w);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y + n.h);
  }
  const shiftX = -Math.round((minX + maxX) / 2);
  const shiftY = -Math.round((minY + maxY) / 2);

  return nodes.map((n) => {
    const p = positions.get(n.id);
    if (!p) return n;
    return { ...n, x: p.x + shiftX, y: p.y + shiftY };
  });
}

export interface StarterTemplate {
  id: string;
  name: string;
  category: 'Software' | 'Civil' | 'Legal';
  description: string;
  build: () => { nodes: DiagramNode[]; connectors: Connector[] };
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'software-flow',
    name: 'API & Microservice Flow',
    category: 'Software',
    description: 'Client → API Gateway → Auth Guard → Core Service → PostgreSQL',
    build: () => {
      const ts = Date.now().toString(36);
      const id = (k: string) => `nd-${ts}-${k}`;
      const eid = (k: string) => `edge-${ts}-${k}`;
      const nodes: DiagramNode[] = [
        { id: id('1'), kind: 'diagram_node', shape: 'c4_person', label: 'Web Client', color: 'indigo', x: -420, y: -48, w: 140, h: 96 },
        { id: id('2'), kind: 'diagram_node', shape: 'sw_gateway', label: 'API Gateway', subtitle: 'TLS / Rate Limit', color: 'neutral', x: -200, y: -36, w: 172, h: 72 },
        { id: id('3'), kind: 'diagram_node', shape: 'sw_shield', label: 'JWT Auth', color: 'amber', x: 48, y: -44, w: 144, h: 88 },
        { id: id('4'), kind: 'diagram_node', shape: 'c4_container', label: 'Core Service', subtitle: 'REST / gRPC', color: 'blue', x: 276, y: -116, w: 184, h: 80 },
        { id: id('5'), kind: 'diagram_node', shape: 'sw_queue', label: 'Event Queue', color: 'violet', x: 282, y: 36, w: 172, h: 58 },
        { id: id('6'), kind: 'diagram_node', shape: 'database', label: 'PostgreSQL', color: 'emerald', x: 540, y: -116, w: 144, h: 80 },
      ];
      const connectors: Connector[] = [
        { id: eid('1'), kind: 'connector', fromId: id('1'), toId: id('2'), fromPort: 'E', toPort: 'W', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('2'), kind: 'connector', fromId: id('2'), toId: id('3'), fromPort: 'E', toPort: 'W', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('3'), kind: 'connector', fromId: id('3'), toId: id('4'), fromPort: 'E', toPort: 'W', label: 'Verified', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('4'), kind: 'connector', fromId: id('4'), toId: id('6'), fromPort: 'E', toPort: 'W', label: 'SQL', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('5'), kind: 'connector', fromId: id('4'), toId: id('5'), fromPort: 'S', toPort: 'N', label: 'Async', routing: 'ortho', dash: 'dashed', animated: true, endMarker: 'arrow' },
      ];
      return { nodes, connectors };
    },
  },
  {
    id: 'civil-beam-load',
    name: 'Simply Supported Beam & Loads',
    category: 'Civil',
    description: 'Structural FBD with UDL, point load, pin & roller supports',
    build: () => {
      const ts = Date.now().toString(36);
      const id = (k: string) => `nd-${ts}-${k}`;
      const nodes: DiagramNode[] = [
        { id: id('1'), kind: 'diagram_node', shape: 'civil_udl', label: 'w = 12 kN/m', color: 'amber', x: -180, y: -98, w: 360, h: 62 },
        { id: id('2'), kind: 'diagram_node', shape: 'civil_point_load', label: 'P = 40 kN', color: 'rose', x: -48, y: -176, w: 96, h: 72 },
        { id: id('3'), kind: 'diagram_node', shape: 'civil_beam', label: 'W14×30 Steel Beam (L = 6.0 m)', color: 'neutral', x: -200, y: -32, w: 400, h: 42 },
        { id: id('4'), kind: 'diagram_node', shape: 'civil_pin_support', label: 'Pin (A)', color: 'blue', x: -210, y: 12, w: 84, h: 64 },
        { id: id('5'), kind: 'diagram_node', shape: 'civil_roller_support', label: 'Roller (B)', color: 'teal', x: 126, y: 12, w: 84, h: 68 },
      ];
      return { nodes, connectors: [] };
    },
  },
  {
    id: 'legal-ownership',
    name: 'Corporate Entity & Ownership Map',
    category: 'Legal',
    description: 'Holding Trust → Parent Corp → Operating Subsidiaries & IP Co',
    build: () => {
      const ts = Date.now().toString(36);
      const id = (k: string) => `nd-${ts}-${k}`;
      const eid = (k: string) => `edge-${ts}-${k}`;
      const nodes: DiagramNode[] = [
        { id: id('1'), kind: 'diagram_node', shape: 'legal_holding', label: 'Founders Family Trust', subtitle: 'Beneficial Owner', color: 'violet', x: -96, y: -220, w: 196, h: 84 },
        { id: id('2'), kind: 'diagram_node', shape: 'legal_entity', label: 'Apex Global Inc.', subtitle: 'Delaware C-Corp', color: 'indigo', x: -96, y: -56, w: 196, h: 78 },
        { id: id('3'), kind: 'diagram_node', shape: 'legal_entity', label: 'Apex India Pvt. Ltd.', subtitle: 'Operating Sub', color: 'blue', x: -320, y: 112, w: 196, h: 78 },
        { id: id('4'), kind: 'diagram_node', shape: 'legal_entity', label: 'Apex IP Holdings LLC', subtitle: 'Patents & Licensing', color: 'teal', x: 128, y: 112, w: 196, h: 78 },
        { id: id('5'), kind: 'diagram_node', shape: 'legal_contract', label: 'Intercompany IP License', subtitle: 'Royalty 8%', color: 'emerald', x: -92, y: 248, w: 188, h: 78 },
      ];
      const connectors: Connector[] = [
        { id: eid('1'), kind: 'connector', fromId: id('1'), toId: id('2'), fromPort: 'S', toPort: 'N', label: '82% Voting', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('2'), kind: 'connector', fromId: id('2'), toId: id('3'), fromPort: 'S', toPort: 'N', label: '100% Equity', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('3'), kind: 'connector', fromId: id('2'), toId: id('4'), fromPort: 'S', toPort: 'N', label: '100% Equity', routing: 'ortho', endMarker: 'arrow' },
        { id: eid('4'), kind: 'connector', fromId: id('4'), toId: id('5'), fromPort: 'S', toPort: 'E', routing: 'ortho', dash: 'dashed', endMarker: 'arrow' },
        { id: eid('5'), kind: 'connector', fromId: id('5'), toId: id('3'), fromPort: 'W', toPort: 'S', routing: 'ortho', dash: 'dashed', endMarker: 'arrow' },
      ];
      return { nodes, connectors };
    },
  },
];

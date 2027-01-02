import { describe, expect, it } from 'vitest';
import {
  buildExportSvgString,
  computeArchitecturalStrata,
  lintArchitecture,
  optimizeLayout,
  resolveEdgeLabelPosition,
  routeAllConnectors,
} from '../src/index.js';
import type { Connector, DiagramNode } from '../src/types/index.js';

describe('HCI Render & Routing Quality Regressions', () => {
  it('preserves straight vertical solver waypoints across a frame header pill (no hairpin U-turn)', () => {
    const nodes: DiagramNode[] = [
      {
        id: 'volumes',
        kind: 'diagram_node',
        shape: 'frame',
        label: 'Persistent Volumes (SQLite + Files)',
        x: -659,
        y: 239,
        w: 791,
        h: 220,
      },
      {
        id: 'naksa_media',
        kind: 'diagram_node',
        shape: 'c4_container',
        label: 'naksa-media',
        x: -612,
        y: -93,
        w: 188,
        h: 82,
      },
      {
        id: 'media_db',
        kind: 'diagram_node',
        shape: 'database',
        label: 'naksa_media.db',
        parentId: 'volumes',
        x: -627,
        y: 297,
        w: 156,
        h: 80,
      },
    ];
    const connectors: Connector[] = [
      {
        id: 'edge_10',
        kind: 'connector',
        fromId: 'naksa_media',
        toId: 'media_db',
        label: 'SQL',
        routing: 'ortho',
        dash: 'solid',
        width: 1.75,
        startMarker: 'none',
        endMarker: 'arrow',
        waypoints: [
          { x: -549, y: -11 },
          { x: -549, y: 297 },
        ],
      },
    ];

    const nodesMap = new Map(nodes.map((n) => [n.id, n]));
    const routed = routeAllConnectors(connectors, nodes, nodesMap, false);
    expect(routed).toHaveLength(1);
    const pts = routed[0].points;
    // Must stay straight (2 points) and never loop below media_db (y > 377)
    expect(pts.length).toBe(2);
    for (const p of pts) {
      expect(p.y).toBeLessThanOrEqual(297.5);
    }
  });

  it('leashes edge labels near their wire anchor instead of floating outside frames', () => {
    const anchor = { x: 200, y: 120 };
    // Surround the anchor tightly with node boxes so rings 1..3 are blocked
    const obstacles = [
      { x: 100, y: 40, w: 200, h: 160 },
      { x: 60, y: 0, w: 280, h: 240 },
    ];
    const pos = resolveEdgeLabelPosition(
      anchor,
      { x: 180, y: 120 },
      { x: 220, y: 120 },
      88,
      21,
      [...obstacles],
    );
    const drift = Math.hypot(pos.x - anchor.x, pos.y - anchor.y);
    expect(drift).toBeLessThanOrEqual(52);
  });

  it('renders horizontal row dividers and +N more overflow footer in ERD tables', () => {
    const fields = Array.from({ length: 14 }, (_, i) => ({
      name: `col_${i}`,
      type: 'string',
      key: i === 0 ? ('PK' as const) : undefined,
    }));
    const erdNode: DiagramNode = {
      id: 'USERS',
      kind: 'diagram_node',
      shape: 'erd_entity',
      label: 'USERS',
      x: 0,
      y: 0,
      w: 220,
      h: 180,
      fields,
    };
    const svg = buildExportSvgString([erdNode], [], [], 'light', false);
    // Horizontal divider lines between visible rows
    const lineCount = (svg.match(/<line x1="1" /g) ?? []).length;
    expect(lineCount).toBeGreaterThanOrEqual(4);
    expect(svg).toContain('more column');
  });

  it('downgrades internal-boundary HTTP lint to info while keeping external HTTP as error', () => {
    const nodes: DiagramNode[] = [
      { id: 'f1', kind: 'diagram_node', shape: 'frame', label: 'Backend', x: 0, y: 0, w: 300, h: 200 },
      { id: 'f2', kind: 'diagram_node', shape: 'frame', label: 'Sidecar', x: 400, y: 0, w: 300, h: 200 },
      { id: 'user', kind: 'diagram_node', shape: 'c4_person', label: 'User', x: -200, y: 40, w: 120, h: 80 },
      { id: 'bots', kind: 'diagram_node', shape: 'c4_container', label: 'naksa-bots', parentId: 'f1', x: 40, y: 60, w: 180, h: 72 },
      { id: 'sidecar', kind: 'diagram_node', shape: 'sw_gateway', label: 'naksa-mcp-http', parentId: 'f2', x: 440, y: 60, w: 180, h: 72 },
    ];
    const connectors: Connector[] = [
      {
        id: 'e_ext',
        kind: 'connector',
        fromId: 'user',
        toId: 'bots',
        label: 'HTTP :80',
        routing: 'ortho',
        dash: 'solid',
        width: 1.75,
        startMarker: 'none',
        endMarker: 'arrow',
      },
      {
        id: 'e_int',
        kind: 'connector',
        fromId: 'bots',
        toId: 'sidecar',
        label: 'HTTP :8089',
        routing: 'ortho',
        dash: 'solid',
        width: 1.75,
        startMarker: 'none',
        endMarker: 'arrow',
      },
    ];
    const res = lintArchitecture({
      snapshot: { diagramNodes: nodes, connectors, strokes: [], stickies: [], boxes: [], mediaItems: [] },
    });
    const extIssue = res.issues.find((i) => i.id === 'STRIDE_UNENCRYPTED_EXTERNAL' && i.edgeIds?.includes('e_ext'));
    const intIssue = res.issues.find((i) => i.id === 'STRIDE_UNENCRYPTED_EXTERNAL' && i.edgeIds?.includes('e_int'));
    expect(extIssue?.severity).toBe('error');
    expect(intIssue?.severity).toBe('info');
  });

  it('reserves inter-node ELK spacing for labeled edges (OrderCreated / Consume) without overlapping target nodes', async () => {
    const nodes: DiagramNode[] = [
      { id: 'order_svc', kind: 'diagram_node', shape: 'c4_container', label: 'Order Service', x: 0, y: 0, w: 180, h: 72 },
      { id: 'kafka', kind: 'diagram_node', shape: 'sw_queue', label: 'Kafka Events', x: 0, y: 0, w: 180, h: 72 },
      { id: 'billing', kind: 'diagram_node', shape: 'c4_container', label: 'Billing Worker', x: 0, y: 0, w: 180, h: 72 },
    ];
    const connectors: Connector[] = [
      {
        id: 'e1',
        kind: 'connector',
        fromId: 'order_svc',
        toId: 'kafka',
        label: 'OrderCreated',
        routing: 'ortho',
        dash: 'solid',
        width: 1.75,
        startMarker: 'none',
        endMarker: 'arrow',
      },
      {
        id: 'e2',
        kind: 'connector',
        fromId: 'kafka',
        toId: 'billing',
        label: 'Consume',
        routing: 'ortho',
        dash: 'solid',
        width: 1.75,
        startMarker: 'none',
        endMarker: 'arrow',
      },
    ];
    const opt = await optimizeLayout(
      { diagramNodes: nodes, connectors, strokes: [], stickies: [], boxes: [], mediaItems: [] },
      { direction: 'LR', algorithm: 'elk' },
    );
    const byId = new Map(opt.snapshot.diagramNodes.map((n) => [n.id, n]));
    const gap1 = byId.get('kafka')!.x - (byId.get('order_svc')!.x + byId.get('order_svc')!.w);
    const gap2 = byId.get('billing')!.x - (byId.get('kafka')!.x + byId.get('kafka')!.w);
    // ELK must widen gap beyond the OrderCreated (~112px) and Consume (~77px) label pills
    expect(gap1).toBeGreaterThanOrEqual(110);
    expect(gap2).toBeGreaterThanOrEqual(85);
    expect(opt.score.labelOverlaps).toBe(0);
  });

  it('uses domain-neutral architecture plane names (no hardcoded PCI / fintech copy)', () => {
    const planes = computeArchitecturalStrata({
      diagramNodes: [
        { id: 'api', kind: 'diagram_node', shape: 'c4_container', label: 'Order Service', x: 0, y: 0, w: 180, h: 72 },
      ],
      connectors: [],
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    });
    const combined = planes.map((p) => `${p.name} ${p.subtitle}`).join(' ');
    expect(combined).not.toMatch(/\bPCI\b|Risk ML|Zero-Trust/i);
  });
});

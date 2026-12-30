import { describe, expect, it } from 'vitest';
import {
  applyBoardOps,
  boardToMermaid,
  buildCitadelWorld,
  classifyCitadelModel3d,
  computeArchitecturalStrata,
  createBoard,
  ensureReadableAccent,
  exportGraphToDrawioXml,
  layoutWithElk,
  optimizeLayout,
  parseDrawioXml,
  parseNaksaFile,
  renderBoardToInteractiveHtml,
  renderBoardToPng,
  renderBoardToSvg,
  resolveNodeColors,
  routeAllConnectors,
  serializeNaksaFile,
  summarizeBoard,
  type BoardSnapshot,
} from '../src/index.js';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('@naksa/engine', () => {
  it('converts Mermaid -> .naksa -> SVG -> PNG with zero DOM globals', async () => {
    expect((globalThis as Record<string, unknown>).document).toBeUndefined();
    expect((globalThis as Record<string, unknown>).window).toBeUndefined();
    expect((globalThis as Record<string, unknown>).DOMParser).toBeUndefined();

    const doc = createBoard({
      title: 'Checkout Architecture',
      theme: 'light',
      mermaid: [
        'flowchart LR',
        '  Client([Web Client]) --> GW[API Gateway]',
        '  GW -->|Auth| API[Order Service]',
        '  API --> DB[(PostgreSQL)]',
      ].join('\n'),
    });

    expect(doc.schema).toBe(1);
    expect(doc.snapshot.diagramNodes).toHaveLength(4);
    expect(doc.snapshot.connectors).toHaveLength(3);

    const svgLight = renderBoardToSvg(doc.snapshot, { theme: 'light', padding: 40 });
    expect(svgLight).toContain('<svg ');
    expect(svgLight).toContain('Web Client');
    expect(svgLight).toContain('PostgreSQL');
    expect(svgLight).toContain('#FFFFFF');

    const svgDark = renderBoardToSvg(doc.snapshot, { theme: 'dark' });
    expect(svgDark).toContain('#0B0D12');

    const png = await renderBoardToPng(doc.snapshot, { theme: 'light', scale: 2 });
    expect(png).toBeInstanceOf(Uint8Array);
    expect(png.byteLength).toBeGreaterThan(500);
    expect(Array.from(png.slice(0, 8))).toEqual(PNG_MAGIC);
  });

  it('parses draw.io XML purely in JS without DOMParser and round-trips cleanly', () => {
    const drawioXml = `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="app.diagrams.net">
  <diagram name="Flow">
    <mxGraphModel>
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
        <mxCell id="2" value="Start &amp; Init" style="rounded=1;arcSize=50;" vertex="1" parent="1">
          <mxGeometry x="40" y="60" width="140" height="50" as="geometry" />
        </mxCell>
        <mxCell id="3" value="Valid?" style="rhombus;" vertex="1" parent="1">
          <mxGeometry x="260" y="40" width="120" height="90" as="geometry" />
        </mxCell>
        <mxCell id="4" value="Users DB" style="shape=cylinder3;" vertex="1" parent="1">
          <mxGeometry x="460" y="45" width="130" height="80" as="geometry" />
        </mxCell>
        <mxCell id="5" value="Check" style="edgeStyle=orthogonalEdgeStyle;" edge="1" parent="1" source="2" target="3">
          <mxGeometry relative="1" as="geometry" />
        </mxCell>
        <mxCell id="6" value="Yes" style="dashed=1;" edge="1" parent="1" source="3" target="4">
          <mxGeometry relative="1" as="geometry" />
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;

    const parsed = parseDrawioXml(drawioXml);
    expect(parsed.nodes).toHaveLength(3);
    expect(parsed.connectors).toHaveLength(2);
    expect(parsed.nodes[0].label).toBe('Start & Init');
    expect(parsed.nodes[0].shape).toBe('terminator');
    expect(parsed.nodes[1].shape).toBe('decision');
    expect(parsed.nodes[2].shape).toBe('database');
    expect(parsed.connectors[1].dash).toBe('dashed');

    const exportedXml = exportGraphToDrawioXml(parsed.nodes, parsed.connectors, 'RoundTrip');
    expect(exportedXml).toContain('<mxfile');
    const reparsed = parseDrawioXml(exportedXml);
    expect(reparsed.nodes).toHaveLength(3);
    expect(reparsed.connectors).toHaveLength(2);
  });

  it('applies batch board operations immutably', () => {
    const initial = createBoard({
      title: 'Core API',
      nodes: [
        { id: 'gw', label: 'API Gateway', shape: 'sw_gateway' },
        { id: 'api', label: 'Core Service', shape: 'c4_container' },
      ],
      edges: [{ from: 'gw', to: 'api', label: 'HTTPS' }],
    });

    const edited = applyBoardOps(initial, [
      { op: 'addNode', id: 'redis', label: 'Redis Cache', shape: 'database', color: 'rose' },
      { op: 'connect', from: 'api', to: 'redis', label: 'Cache', dash: 'dashed' },
      { op: 'updateNode', id: 'api', subtitle: 'Node 24' },
      { op: 'setTheme', theme: 'dark' },
      { op: 'setTitle', title: 'Core API + Redis' },
      { op: 'relayout', direction: 'TB' },
    ]);

    expect(initial.snapshot.diagramNodes).toHaveLength(2);
    expect(edited.snapshot.diagramNodes).toHaveLength(3);
    expect(edited.snapshot.connectors).toHaveLength(2);
    expect(edited.meta.theme).toBe('dark');
    expect(edited.meta.title).toBe('Core API + Redis');

    const summary = summarizeBoard(edited);
    expect(summary.nodeCount).toBe(3);
    expect(summary.edgeCount).toBe(2);
    expect(summary.mermaid).toContain('Redis Cache');
    expect(boardToMermaid(edited)).toContain('-.->|Cache| redis');

    const removed = applyBoardOps(edited, [
      { op: 'disconnect', from: 'api', to: 'redis' },
      { op: 'removeNode', id: 'redis' },
    ]);
    expect(removed.snapshot.diagramNodes).toHaveLength(2);
    expect(removed.snapshot.connectors).toHaveLength(1);
  });

  it('produces deterministic serializeNaksaFile output for clean git diffs', () => {
    const doc = createBoard({
      title: 'Stable Board',
      nodes: [
        { id: 'a', label: 'Alpha', shape: 'process' },
        { id: 'b', label: 'Beta', shape: 'database' },
      ],
      edges: [{ from: 'a', to: 'b' }],
    });

    const s1 = serializeNaksaFile(doc);
    const parsed = parseNaksaFile(s1);
    const s2 = serializeNaksaFile(parsed);
    expect(s1).toBe(s2);
    expect(s1.endsWith('\n')).toBe(true);
  });

  it('emits data-node-id, data-edge-id, and separates overlapping edge labels deterministically', () => {
    const doc = createBoard({
      title: 'Parallel Edges',
      nodes: [
        { id: 'a', label: 'Client', shape: 'process', x: 0, y: 0, w: 160, h: 64 },
        { id: 'b', label: 'Server', shape: 'process', x: 320, y: 0, w: 160, h: 64 },
      ],
      edges: [
        { from: 'a', to: 'b', label: 'gRPC' },
        { from: 'a', to: 'b', label: 'Metrics' },
        { from: 'a', to: 'b', label: 'Traces' },
      ],
    });

    const svg1 = renderBoardToSvg(doc.snapshot, { theme: 'dark' });
    const svg2 = renderBoardToSvg(doc.snapshot, { theme: 'dark' });
    expect(svg1).toBe(svg2);
    expect(svg1).toContain('data-node-id="a"');
    expect(svg1).toContain('data-node-id="b"');
    expect(svg1).toContain('data-edge-id="');

    // Extract Y coordinates of the three edge label <text> elements and verify they don't pile onto identical coordinates
    const labelMatches = [...svg1.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>(gRPC|Metrics|Traces)<\/text>/g)];
    expect(labelMatches).toHaveLength(3);
    const coords = new Set(labelMatches.map((m) => `${m[1]},${m[2]}`));
    expect(coords.size).toBe(3);
  });

  it('preserves top-to-bottom hierarchy on cyclic compound graphs with feedback callbacks and distributes shared ports', async () => {
    const snap: BoardSnapshot = {
      diagramNodes: [
        { id: 'g_clients', kind: 'diagram_node', shape: 'frame', label: 'Clients', x: 0, y: 0, w: 300, h: 120 },
        { id: 'g_edge', kind: 'diagram_node', shape: 'frame', label: 'Edge', x: 0, y: 0, w: 300, h: 120 },
        { id: 'g_rails', kind: 'diagram_node', shape: 'frame', label: 'Rails', x: 0, y: 0, w: 300, h: 120 },
        { id: 'c1', kind: 'diagram_node', shape: 'terminator', label: 'Mobile App', parentId: 'g_clients', x: 0, y: 0, w: 168, h: 64 },
        { id: 'c2', kind: 'diagram_node', shape: 'terminator', label: 'Partner Webhook', parentId: 'g_clients', x: 0, y: 0, w: 168, h: 64 },
        { id: 'gw', kind: 'diagram_node', shape: 'sw_gateway', label: 'API Gateway', parentId: 'g_edge', x: 0, y: 0, w: 184, h: 68 },
        { id: 'wh', kind: 'diagram_node', shape: 'process', label: 'Webhook Worker', parentId: 'g_rails', x: 0, y: 0, w: 176, h: 66 },
      ],
      connectors: [
        { id: 'e1', kind: 'connector', fromId: 'c1', toId: 'gw', label: 'TLS' },
        { id: 'e2', kind: 'connector', fromId: 'c2', toId: 'gw', label: 'TLS' },
        { id: 'e3', kind: 'connector', fromId: 'gw', toId: 'wh', label: 'Events' },
        { id: 'e4', kind: 'connector', fromId: 'wh', toId: 'c2', dash: 'dashed', label: 'Callback' },
      ],
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    };

    const elkSnap = await layoutWithElk(snap, { direction: 'TB' });
    const byId = new Map(elkSnap.diagramNodes.map((n) => [n.id, n]));
    expect(byId.get('g_clients')!.y).toBeLessThan(byId.get('g_edge')!.y);
    expect(byId.get('g_edge')!.y).toBeLessThan(byId.get('g_rails')!.y);

    const opt = await optimizeLayout(snap, { algorithm: 'auto', direction: 'TB' });
    const optById = new Map(opt.snapshot.diagramNodes.map((n) => [n.id, n]));
    expect(optById.get('g_clients')!.y).toBeLessThan(optById.get('g_edge')!.y);
    expect(opt.score.nodeOverlaps).toBe(0);
    expect(opt.score.labelOverlaps).toBe(0);

    const routed = routeAllConnectors(opt.snapshot.connectors, opt.snapshot.diagramNodes, optById, false);
    // e1 and e2 both enter gw's top port and must receive distinct X slots
    expect(routed[0].end.x).not.toBe(routed[1].end.x);
  });

  it('synthesizes high-contrast light and dark tinted colors for custom brand hex accents and renders PNG fast', async () => {
    const redisNode = {
      id: 'redis',
      kind: 'diagram_node' as const,
      shape: 'database',
      label: 'Redis Cache',
      color: '#DC382D',
      x: 0,
      y: 0,
      w: 180,
      h: 82,
    };
    const lightCol = resolveNodeColors(redisNode, 'light');
    const darkCol = resolveNodeColors(redisNode, 'dark');
    expect(lightCol.fill).not.toBe('#FFFFFF');
    expect(darkCol.fill).not.toBe('#18181B');

    // Near-black brand hex (e.g. Kafka #231F20) must lift to a high-contrast light accent in dark mode
    const lifted = ensureReadableAccent('#231F20', 'dark');
    expect(lifted).not.toBe('#231F20');

    const doc = createBoard({
      title: 'Fast PNG Check',
      mermaid: 'flowchart LR\n  A[Ingress] --> B[(Redis)] --> C[Worker]',
    });
    // Warm font cache once, then assert sub-250ms render
    await renderBoardToPng(doc.snapshot, { theme: 'light', scale: 2 });
    const t0 = performance.now();
    const png = await renderBoardToPng(doc.snapshot, { theme: 'dark', scale: 2 });
    const elapsed = performance.now() - t0;
    expect(png.byteLength).toBeGreaterThan(500);
    expect(elapsed).toBeLessThan(250);
  });

  it('builds non-overlapping 3D Isometric Citadel compounds and landmarks with zero emojis', () => {
    const snap: BoardSnapshot = {
      diagramNodes: [
        { id: 'b_edge', kind: 'diagram_node', shape: 'frame', label: 'Edge Tier', x: 0, y: 0, w: 400, h: 200 },
        { id: 'b_data', kind: 'diagram_node', shape: 'frame', label: 'Data Tier', x: 500, y: 0, w: 400, h: 200 },
        { id: 'usr', kind: 'diagram_node', shape: 'c4_person', label: 'Web Client', x: -200, y: 40, w: 150, h: 72 },
        { id: 'waf', kind: 'diagram_node', shape: 'sw_cloud', label: 'Cloudflare WAF', parentId: 'b_edge', x: 20, y: 40, w: 170, h: 72 },
        { id: 'gw', kind: 'diagram_node', shape: 'sw_gateway', label: 'Envoy API Gateway', parentId: 'b_edge', x: 210, y: 40, w: 170, h: 72 },
        { id: 'kafka', kind: 'diagram_node', shape: 'sw_queue', label: 'Kafka Event Bus', parentId: 'b_data', x: 520, y: 40, w: 170, h: 72 },
        { id: 'pg', kind: 'diagram_node', shape: 'database', label: 'Orders PostgreSQL', parentId: 'b_data', x: 710, y: 40, w: 170, h: 72 },
      ],
      connectors: [
        { id: 'e1', kind: 'connector', fromId: 'usr', toId: 'waf', label: 'HTTPS' },
        { id: 'e2', kind: 'connector', fromId: 'waf', toId: 'gw', label: 'TLS' },
        { id: 'e3', kind: 'connector', fromId: 'gw', toId: 'kafka', label: 'Publish' },
        { id: 'e4', kind: 'connector', fromId: 'gw', toId: 'pg', label: 'SQL' },
      ],
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    };

    const citadel = buildCitadelWorld(snap, computeArchitecturalStrata(snap));
    expect(citadel.districts).toHaveLength(2);
    expect(citadel.buildings).toHaveLength(5);
    const archMap = new Map(citadel.buildings.map((b) => [b.id, b.archetype]));
    expect(archMap.get('usr')).toBe('outpost');
    expect(archMap.get('waf')).toBe('gatehouse');
    expect(archMap.get('gw')).toBe('spire');
    expect(archMap.get('kafka')).toBe('reactor');
    expect(archMap.get('pg')).toBe('silo');

    const modelMap = new Map(citadel.buildings.map((b) => [b.id, b.model3d]));
    expect(modelMap.get('usr')).toBe('client_browser');
    expect(modelMap.get('waf')).toBe('shield_bastion');
    expect(modelMap.get('gw')).toBe('gateway_router');
    expect(modelMap.get('kafka')).toBe('queue_pipe');
    expect(modelMap.get('pg')).toBe('db_platter');

    // Every 3D building must preserve its 2D vector glyph primitives
    for (const b of citadel.buildings) {
      expect(b.glyph.length).toBeGreaterThan(15);
      expect(b.glyph).toMatch(/<(path|rect|circle|polygon|ellipse|line)\b/);
    }

    // Verify 2D flowchart primitives & specialized tech nodes map to exact 3D extrusions
    expect(
      classifyCitadelModel3d({ id: 'm', kind: 'diagram_node', shape: 'c4_person', label: 'Mobile Apps', subtitle: 'iOS', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('client_mobile');
    expect(
      classifyCitadelModel3d({ id: 'r', kind: 'diagram_node', shape: 'database', label: 'Session Redis', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('cache_diamonds');
    expect(
      classifyCitadelModel3d({ id: 'ch', kind: 'diagram_node', shape: 'database', label: 'ClickHouse Analytics', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('olap_columns');
    expect(
      classifyCitadelModel3d({ id: 's3', kind: 'diagram_node', shape: 'database', label: 'Object Vault (S3)', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('object_vault');
    expect(
      classifyCitadelModel3d({ id: 'au', kind: 'diagram_node', shape: 'c4_container', label: 'Auth & Token Svc', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('auth_vault');
    expect(
      classifyCitadelModel3d({ id: 'doc', kind: 'diagram_node', shape: 'document', label: 'PDF Invoice Signer', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('doc_signer');
    expect(
      classifyCitadelModel3d({ id: 'd', kind: 'diagram_node', shape: 'decision', label: 'Valid?', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('diamond_3d');
    expect(
      classifyCitadelModel3d({ id: 't', kind: 'diagram_node', shape: 'terminator', label: 'Start', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('pill_3d');
    expect(
      classifyCitadelModel3d({ id: 'h', kind: 'diagram_node', shape: 'preparation', label: 'Init', x: 0, y: 0, w: 120, h: 60 }).model3d,
    ).toBe('hexagon_3d');

    // Verify zero pairwise building overlap in Citadel (u, v) world space
    for (let i = 0; i < citadel.buildings.length; i++) {
      for (let j = i + 1; j < citadel.buildings.length; j++) {
        const dist = Math.hypot(
          citadel.buildings[i].u - citadel.buildings[j].u,
          citadel.buildings[i].v - citadel.buildings[j].v,
        );
        expect(dist).toBeGreaterThan(100);
      }
    }

    const html = renderBoardToInteractiveHtml(snap, { title: 'Citadel Test' });
    expect(html).toContain('3D Spatial');
    expect(html).toContain('drawIsoGlyphQ');
    expect(html).toContain('drawQueuePipe');
    expect(html).toContain('drawDbPlatter');
    expect(html).not.toContain('Fault Sim');
    expect(html).not.toContain('STRIDE');
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
  });
});

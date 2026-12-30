import { describe, expect, it } from 'vitest';
import {
  codecGraphToNaksaBoard,
  detectDiagramFormat,
  exportDiagram,
  exportGraphToMermaid,
  importDiagram,
  naksaBoardToCodecGraph,
  parseMermaidToGraph,
} from '../src/index.js';

const MERMAID_FLOWCHART = `
flowchart LR
  user([End User])
  subgraph vpc [Production VPC]
    api[FastAPI Service]:::svc
    subgraph data [Data Layer]
      db[(Cloud SQL Postgres)]
      cache[(Redis Cache)]
    end
    api ==>|queries| db
    api -.->|cache| cache
  end
  mq[Apache Kafka]
  user --> api
  api <-->|events| mq
  classDef svc fill:#e0f2fe,stroke:#0284c7
  style mq fill:#fef3c7,stroke:#d97706
`;

const MERMAID_SEQUENCE = `
sequenceDiagram
  actor U as Customer
  participant API as Checkout API
  participant Stripe as Stripe Billing
  U->>API: POST /checkout
  Note over API,Stripe: Payment handshake
  API->>Stripe: Create PaymentIntent
  Stripe-->>API: client_secret
  API-->>U: 200 OK
`;

const MERMAID_ER = `
erDiagram
  CUSTOMER {
    uuid id PK
    string email UK
  }
  ORDER {
    uuid id PK
    uuid customer_id FK
    int total_cents
  }
  LINE_ITEM {
    uuid id PK
    uuid order_id FK
  }
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--o{ LINE_ITEM : contains
`;

const MERMAID_CLASS = `
classDiagram
  class Shape {
    +string color
    +area()
  }
  class Circle {
    +number radius
    +area()
  }
  class Canvas {
    +draw()
  }
  Shape <|-- Circle : extends
  Canvas *-- Shape : owns
`;

const MERMAID_STATE = `
stateDiagram-v2
  [*] --> Idle : boot
  Idle --> Running : start
  Running --> Completed : finish
  Completed --> [*]
`;

const MERMAID_C4 = `
C4Container
  title Naksa Cloud Architecture
  Person(dev, "Developer", "Creates diagrams")
  System_Boundary(naksa, "Naksa Platform") {
    Container(web, "Next.js App", "Next.js", "Browser UI")
    Container(api, "Cloud Run API", "Node.js", "REST + MCP")
    ContainerDb(db, "PostgreSQL", "PostgreSQL", "Boards & users")
  }
  Rel(dev, web, "Uses", "HTTPS")
  Rel(web, api, "Calls", "JSON/HTTPS")
  Rel(api, db, "Reads/Writes", "SQL")
`;

const D2_SAMPLE = `
direction: right
client: Web Browser {
  shape: person
}
vpc: Production Cloud {
  gw: NGINX Reverse Proxy {
    shape: hexagon
  }
  app: FastAPI Backend
  db: PostgreSQL {
    shape: cylinder
  }
  queue: Apache Kafka {
    shape: queue
  }
  gw -> app: HTTP
  app -> db: SQL
  app <-> queue: Events
}
client -> vpc.gw: HTTPS
`;

const PLANTUML_C4_SAMPLE = `
@startuml
title Order Processing
Person(user, "Shopper", "Places orders")
System_Boundary(sys, "Order System") {
  Container(api, "Order API", "FastAPI")
  ContainerDb(db, "Orders DB", "PostgreSQL")
  ContainerQueue(bus, "Event Bus", "Apache Kafka")
}
Rel(user, api, "Submits order")
Rel(api, db, "Persists")
Rel(api, bus, "Publishes")
@enduml
`;

const PLANTUML_COMPONENT_SAMPLE = `
@startuml
left to right direction
actor "User" as u
package "Backend" as be {
  component "Node.js API" as api
  database "PostgreSQL" as db
  queue "RabbitMQ" as mq
}
u --> api : HTTPS
api --> db : SQL
api ..> mq : Async
@enduml
`;

const STRUCTURIZR_SAMPLE = `
workspace "Banking System" "Core architecture" {
  model {
    customer = person "Customer" "Bank customer"
    banking = softwareSystem "Internet Banking" {
      webapp = container "Web Application" "Serves UI" "React"
      api = container "API Service" "Business logic" "Node.js"
      db = container "Primary Database" "Stores accounts" "PostgreSQL"
    }
    customer -> webapp "Uses" "HTTPS"
    webapp -> api "Calls" "JSON"
    api -> db "Reads/Writes" "SQL"
  }
}
`;

const DOT_SAMPLE = `
digraph "Data Pipeline" {
  rankdir=LR;
  subgraph cluster_ingest {
    label="Ingestion";
    kafka [label="Apache Kafka", shape=box];
    worker [label="Python Worker", shape=box];
  }
  warehouse [label="Snowflake DWH", shape=cylinder];
  kafka -> worker [label="stream"];
  worker -> warehouse [label="load", style=dashed];
}
`;

const EXCALIDRAW_SAMPLE = JSON.stringify({
  type: 'excalidraw',
  version: 2,
  elements: [
    {
      id: 'n1',
      type: 'rectangle',
      x: 40,
      y: 60,
      width: 160,
      height: 70,
      roundness: { type: 3 },
      strokeColor: '#2563eb',
      backgroundColor: '#eff6ff',
      boundElements: [
        { id: 't1', type: 'text' },
        { id: 'a1', type: 'arrow' },
      ],
    },
    {
      id: 't1',
      type: 'text',
      x: 50,
      y: 85,
      width: 140,
      height: 20,
      text: 'API Gateway',
      originalText: 'API Gateway',
      containerId: 'n1',
    },
    {
      id: 'n2',
      type: 'diamond',
      x: 280,
      y: 50,
      width: 140,
      height: 90,
      strokeColor: '#1e1e1e',
      backgroundColor: '#fef9c3',
      boundElements: [
        { id: 't2', type: 'text' },
        { id: 'a1', type: 'arrow' },
        { id: 'a2', type: 'arrow' },
      ],
    },
    {
      id: 't2',
      type: 'text',
      x: 300,
      y: 85,
      width: 100,
      height: 20,
      text: 'Auth Check',
      originalText: 'Auth Check',
      containerId: 'n2',
    },
    {
      id: 'n3',
      type: 'ellipse',
      x: 500,
      y: 60,
      width: 140,
      height: 70,
      strokeColor: '#16a34a',
      backgroundColor: '#dcfce7',
      boundElements: [
        { id: 't3', type: 'text' },
        { id: 'a2', type: 'arrow' },
      ],
    },
    {
      id: 't3',
      type: 'text',
      x: 515,
      y: 85,
      width: 110,
      height: 20,
      text: 'Redis Cache',
      originalText: 'Redis Cache',
      containerId: 'n3',
    },
    {
      id: 'a1',
      type: 'arrow',
      x: 200,
      y: 95,
      width: 80,
      height: 0,
      strokeStyle: 'solid',
      startBinding: { elementId: 'n1' },
      endBinding: { elementId: 'n2' },
      endArrowhead: 'arrow',
      boundElements: [{ id: 'at1', type: 'text' }],
    },
    {
      id: 'at1',
      type: 'text',
      x: 220,
      y: 75,
      width: 40,
      height: 16,
      text: 'JWT',
      originalText: 'JWT',
      containerId: 'a1',
    },
    {
      id: 'a2',
      type: 'arrow',
      x: 420,
      y: 95,
      width: 80,
      height: 0,
      strokeStyle: 'dashed',
      startBinding: { elementId: 'n2' },
      endBinding: { elementId: 'n3' },
      endArrowhead: 'arrow',
    },
  ],
});

describe('@naksa/codecs', () => {
  it('auto-detects all 8 supported diagram formats accurately', () => {
    expect(detectDiagramFormat(MERMAID_FLOWCHART)).toBe('mermaid');
    expect(detectDiagramFormat(MERMAID_SEQUENCE)).toBe('mermaid');
    expect(detectDiagramFormat(MERMAID_ER)).toBe('mermaid');
    expect(detectDiagramFormat(MERMAID_CLASS)).toBe('mermaid');
    expect(detectDiagramFormat(MERMAID_STATE)).toBe('mermaid');
    expect(detectDiagramFormat(MERMAID_C4)).toBe('mermaid');
    expect(detectDiagramFormat(D2_SAMPLE)).toBe('d2');
    expect(detectDiagramFormat(PLANTUML_C4_SAMPLE)).toBe('plantuml');
    expect(detectDiagramFormat(PLANTUML_COMPONENT_SAMPLE)).toBe('plantuml');
    expect(detectDiagramFormat(STRUCTURIZR_SAMPLE)).toBe('structurizr');
    expect(detectDiagramFormat(DOT_SAMPLE)).toBe('dot');
    expect(detectDiagramFormat(EXCALIDRAW_SAMPLE)).toBe('excalidraw');
    expect(detectDiagramFormat('<mxfile><diagram><mxGraphModel></mxGraphModel></diagram></mxfile>')).toBe(
      'drawio',
    );

    const naksaDoc = importDiagram(MERMAID_FLOWCHART);
    const naksaJson = exportDiagram(naksaDoc, 'naksa');
    expect(detectDiagramFormat(naksaJson)).toBe('naksa');
  });

  it('auto-assigns curated @naksa/icons during import', () => {
    const doc = importDiagram(MERMAID_FLOWCHART);
    const byId = new Map(doc.snapshot.diagramNodes.map((n) => [n.id, n]));
    expect(byId.get('api')?.iconKey).toBe('fastapi');
    expect(byId.get('db')?.iconKey).toBe('postgres');
    expect(byId.get('cache')?.iconKey).toBe('redis');
    expect(byId.get('mq')?.iconKey).toBe('kafka');
    expect(byId.get('db')?.svgBody).toBeTruthy();
  });

  it('round-trips Mermaid flowchart with nested subgraphs, classDef, styles, and arrow types', () => {
    const doc = importDiagram(MERMAID_FLOWCHART);
    const frames = doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame');
    const nodes = doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame');
    expect(frames.map((f) => f.id)).toEqual(expect.arrayContaining(['vpc', 'data']));
    expect(nodes.length).toBe(5);
    expect(doc.snapshot.connectors.length).toBe(4);

    // Check style / classDef fills and arrow styles
    const apiNode = nodes.find((n) => n.id === 'api');
    expect(apiNode?.fill).toBe('#e0f2fe');
    expect(doc.snapshot.connectors.some((c) => c.dash === 'dashed')).toBe(true);
    expect(doc.snapshot.connectors.some((c) => c.startMarker === 'arrow' && c.endMarker === 'arrow')).toBe(
      true,
    );

    // Export back to Mermaid and re-import
    const exported = exportDiagram(doc, 'mermaid');
    expect(exported).toContain('subgraph vpc');
    expect(exported).toContain('subgraph data');
    const reimported = importDiagram(exported, 'mermaid');
    const reNodes = reimported.snapshot.diagramNodes.filter((n) => n.shape !== 'frame');
    const reFrames = reimported.snapshot.diagramNodes.filter((n) => n.shape === 'frame');
    expect(reNodes.length).toBe(5);
    expect(reFrames.length).toBe(2);
    expect(reimported.snapshot.connectors.length).toBe(4);
  });

  it('round-trips Mermaid sequenceDiagram, erDiagram, classDiagram, stateDiagram-v2, and C4Container', () => {
    // Sequence
    const seqDoc = importDiagram(MERMAID_SEQUENCE);
    expect(seqDoc.snapshot.diagramNodes.length).toBe(3);
    expect(seqDoc.snapshot.connectors.length).toBe(4);
    const seqOut = exportDiagram(seqDoc, 'mermaid');
    expect(seqOut).toContain('sequenceDiagram');
    const seqRe = importDiagram(seqOut, 'mermaid');
    expect(seqRe.snapshot.diagramNodes.length).toBe(3);
    expect(seqRe.snapshot.connectors.length).toBe(4);

    // ER
    const erDoc = importDiagram(MERMAID_ER);
    expect(erDoc.snapshot.diagramNodes.length).toBe(3);
    expect(erDoc.snapshot.diagramNodes.every((n) => n.shape === 'erd_entity')).toBe(true);
    const orderNode = erDoc.snapshot.diagramNodes.find((n) => n.id === 'ORDER');
    expect(orderNode?.fields?.length).toBe(3);
    const erOut = exportDiagram(erDoc, 'mermaid');
    expect(erOut).toContain('erDiagram');
    const erRe = importDiagram(erOut, 'mermaid');
    expect(erRe.snapshot.diagramNodes.length).toBe(3);
    expect(erRe.snapshot.connectors.length).toBe(2);

    // Class
    const clsDoc = importDiagram(MERMAID_CLASS);
    expect(clsDoc.snapshot.diagramNodes.length).toBe(3);
    expect(clsDoc.snapshot.diagramNodes.every((n) => n.shape === 'uml_class')).toBe(true);
    const clsOut = exportDiagram(clsDoc, 'mermaid');
    expect(clsOut).toContain('classDiagram');
    const clsRe = importDiagram(clsOut, 'mermaid');
    expect(clsRe.snapshot.diagramNodes.length).toBe(3);
    expect(clsRe.snapshot.connectors.length).toBe(2);

    // State
    const stGraph = parseMermaidToGraph(MERMAID_STATE);
    expect(stGraph.diagramType).toBe('state');
    expect(stGraph.edges.length).toBe(4);
    const stOut = exportGraphToMermaid(stGraph);
    expect(stOut).toContain('stateDiagram-v2');
    expect(stOut).toContain('[*] --> Idle');
    const stRe = parseMermaidToGraph(stOut);
    expect(stRe.edges.length).toBe(4);

    // C4
    const c4Doc = importDiagram(MERMAID_C4);
    const c4Frames = c4Doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame');
    const c4Nodes = c4Doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame');
    expect(c4Frames.length).toBe(1);
    expect(c4Nodes.length).toBe(4);
    expect(c4Doc.snapshot.connectors.length).toBe(3);
    const c4Out = exportDiagram(c4Doc, 'mermaid');
    expect(c4Out).toContain('C4Container');
    expect(c4Out).toContain('System_Boundary');
    const c4Re = importDiagram(c4Out, 'mermaid');
    expect(c4Re.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(4);
    expect(c4Re.snapshot.connectors.length).toBe(3);
  });

  it('round-trips D2 diagrams with nested containers, shapes, and bidirectional edges', () => {
    const doc = importDiagram(D2_SAMPLE);
    const frames = doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame');
    const nodes = doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame');
    expect(frames.length).toBe(1);
    expect(frames[0]?.label).toBe('Production Cloud');
    expect(nodes.length).toBe(5);
    expect(doc.snapshot.connectors.length).toBe(4);
    expect(nodes.find((n) => n.label === 'PostgreSQL')?.shape).toBe('database');
    expect(nodes.find((n) => n.label === 'Apache Kafka')?.shape).toBe('sw_queue');

    const exported = exportDiagram(doc, 'd2');
    expect(exported).toContain('shape: cylinder');
    expect(exported).toContain('<->');
    const reimported = importDiagram(exported, 'd2');
    expect(reimported.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(5);
    expect(reimported.snapshot.connectors.length).toBe(4);
  });

  it('round-trips PlantUML (C4-PlantUML and standard component syntax)', () => {
    const c4Doc = importDiagram(PLANTUML_C4_SAMPLE);
    expect(c4Doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame').length).toBe(1);
    expect(c4Doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(4);
    expect(c4Doc.snapshot.connectors.length).toBe(3);

    const c4Out = exportDiagram(c4Doc, 'plantuml');
    expect(c4Out).toContain('@startuml');
    expect(c4Out).toContain('System_Boundary');
    const c4Re = importDiagram(c4Out, 'plantuml');
    expect(c4Re.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(4);
    expect(c4Re.snapshot.connectors.length).toBe(3);

    const compDoc = importDiagram(PLANTUML_COMPONENT_SAMPLE);
    expect(compDoc.snapshot.diagramNodes.filter((n) => n.shape === 'frame').length).toBe(1);
    expect(compDoc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(4);
    expect(compDoc.snapshot.connectors.length).toBe(3);
  });

  it('round-trips Structurizr DSL workspaces', () => {
    const doc = importDiagram(STRUCTURIZR_SAMPLE);
    const frames = doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame');
    const nodes = doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame');
    expect(doc.meta.title).toBe('Banking System');
    expect(frames.length).toBe(1);
    expect(nodes.length).toBe(4);
    expect(doc.snapshot.connectors.length).toBe(3);
    expect(nodes.find((n) => n.id === 'db')?.shape).toBe('database');

    const exported = exportDiagram(doc, 'structurizr');
    expect(exported).toContain('workspace "Banking System"');
    expect(exported).toContain('model {');
    const reimported = importDiagram(exported, 'structurizr');
    expect(reimported.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(4);
    expect(reimported.snapshot.connectors.length).toBe(3);
  });

  it('round-trips Graphviz DOT digraphs with cluster subgraphs', () => {
    const doc = importDiagram(DOT_SAMPLE);
    const frames = doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame');
    const nodes = doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame');
    expect(frames.length).toBe(1);
    expect(frames[0]?.label).toBe('Ingestion');
    expect(nodes.length).toBe(3);
    expect(doc.snapshot.connectors.length).toBe(2);
    expect(nodes.find((n) => n.id === 'warehouse')?.shape).toBe('database');

    const exported = exportDiagram(doc, 'dot');
    expect(exported).toContain('digraph');
    expect(exported).toContain('subgraph cluster_');
    const reimported = importDiagram(exported, 'dot');
    expect(reimported.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(3);
    expect(reimported.snapshot.connectors.length).toBe(2);
  });

  it('round-trips Excalidraw v2 JSON preserving shapes, bound text, and arrow bindings', () => {
    const doc = importDiagram(EXCALIDRAW_SAMPLE);
    expect(doc.snapshot.diagramNodes.length).toBe(3);
    expect(doc.snapshot.connectors.length).toBe(2);
    expect(doc.snapshot.diagramNodes.find((n) => n.id === 'n1')?.label).toBe('API Gateway');
    expect(doc.snapshot.diagramNodes.find((n) => n.id === 'n2')?.shape).toBe('decision');
    expect(doc.snapshot.diagramNodes.find((n) => n.id === 'n3')?.shape).toBe('circle_event');
    expect(doc.snapshot.connectors.find((c) => c.id === 'a1')?.label).toBe('JWT');
    expect(doc.snapshot.connectors.find((c) => c.id === 'a2')?.dash).toBe('dashed');

    const exported = exportDiagram(doc, 'excalidraw');
    const parsed = JSON.parse(exported) as { type: string; version: number; elements: unknown[] };
    expect(parsed.type).toBe('excalidraw');
    expect(parsed.version).toBe(2);

    const reimported = importDiagram(exported, 'excalidraw');
    expect(reimported.snapshot.diagramNodes.length).toBe(3);
    expect(reimported.snapshot.connectors.length).toBe(2);
    expect(reimported.snapshot.diagramNodes.find((n) => n.id === 'n1')?.label).toBe('API Gateway');
    expect(reimported.snapshot.connectors.find((c) => c.label === 'JWT')).toBeTruthy();
  });

  it('preserves semantic graph equivalence across cross-format conversions (Mermaid -> D2 -> DOT -> Excalidraw -> draw.io)', () => {
    const base = importDiagram(MERMAID_FLOWCHART);
    const baseGraph = naksaBoardToCodecGraph(base);
    expect(baseGraph.nodes.length).toBe(5);
    expect(baseGraph.edges.length).toBe(4);

    // Mermaid -> D2 -> Naksa
    const d2Text = exportDiagram(base, 'd2');
    const fromD2 = importDiagram(d2Text);
    expect(fromD2.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(5);
    expect(fromD2.snapshot.connectors.length).toBe(4);

    // D2 -> DOT -> Naksa
    const dotText = exportDiagram(fromD2, 'dot');
    const fromDot = importDiagram(dotText);
    expect(fromDot.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(5);
    expect(fromDot.snapshot.connectors.length).toBe(4);

    // DOT -> Excalidraw -> Naksa
    const exText = exportDiagram(fromDot, 'excalidraw');
    const fromEx = importDiagram(exText);
    expect(fromEx.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length).toBe(5);
    expect(fromEx.snapshot.connectors.length).toBe(4);

    // draw.io export & re-import
    const drawioXml = exportDiagram(base, 'drawio');
    expect(detectDiagramFormat(drawioXml)).toBe('drawio');
    const fromDrawio = importDiagram(drawioXml);
    expect(fromDrawio.snapshot.connectors.length).toBe(4);

    // Direct CodecGraph helper sanity check
    const rebuilt = codecGraphToNaksaBoard(baseGraph);
    expect(rebuilt.snapshot.connectors.length).toBe(4);
  });
});

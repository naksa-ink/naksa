import { describe, expect, it } from 'vitest';
import {
  computeArchitecturalStrata,
  discoverArchitectureTraces,
  lintArchitecture,
  optimizeLayout,
  projectModelToBoard,
  projectSnapshotAtLod,
  scoreDiagramLayout,
  simulateNodeOutage,
  type ArchitectureModel,
  type BoardSnapshot,
} from '../src/index.js';

function buildTestMeshModel(): ArchitectureModel {
  return {
    elements: [
      { id: 'b_edge', kind: 'boundary', name: 'Edge VPC' },
      { id: 'b_core', kind: 'boundary', name: 'Core VPC' },
      { id: 'b_data', kind: 'boundary', name: 'Data VPC' },
      { id: 'client', kind: 'person', name: 'Web Client' },
      { id: 'gw', kind: 'cloud_resource', name: 'API Gateway', technology: 'Envoy', parentId: 'b_edge', owner: 'edge', tags: ['prod'] },
      { id: 'checkout', kind: 'container', name: 'Checkout API', technology: 'Go', parentId: 'b_core', owner: 'pay', tags: ['prod'] },
      { id: 'orders', kind: 'container', name: 'Orders API', technology: 'Go', parentId: 'b_core', owner: 'ord', tags: ['prod'] },
      { id: 'cart', kind: 'container', name: 'Cart Service', technology: 'Node', parentId: 'b_core', owner: 'ord', tags: ['prod'] },
      { id: 'inventory', kind: 'container', name: 'Inventory Service', technology: 'Go', parentId: 'b_core', owner: 'inv', tags: ['prod'] },
      { id: 'kafka', kind: 'queue', name: 'Order Events', technology: 'Kafka', parentId: 'b_core', owner: 'plat', tags: ['prod'] },
      { id: 'worker', kind: 'container', name: 'Invoice Worker', technology: 'Rust', parentId: 'b_core', owner: 'fin', tags: ['prod'] },
      { id: 'pg', kind: 'database', name: 'Orders Postgres', technology: 'PostgreSQL 16', parentId: 'b_data', owner: 'data', tags: ['prod'] },
      { id: 'otel', kind: 'container', name: 'OTel Collector', technology: 'OTLP', parentId: 'b_data', owner: 'plat', tags: ['prod'] },
    ],
    relationships: [
      { id: 'r1', fromId: 'client', toId: 'gw', kind: 'uses', protocol: 'HTTPS', label: 'HTTPS' },
      { id: 'r2', fromId: 'gw', toId: 'checkout', kind: 'calls_sync', protocol: 'mTLS', label: 'gRPC mTLS' },
      { id: 'r3', fromId: 'gw', toId: 'cart', kind: 'calls_sync', protocol: 'mTLS', label: 'gRPC mTLS' },
      { id: 'r4', fromId: 'checkout', toId: 'orders', kind: 'calls_sync', protocol: 'gRPC', label: 'CreateOrder' },
      { id: 'r5', fromId: 'orders', toId: 'inventory', kind: 'calls_sync', protocol: 'gRPC', label: 'Reserve' },
      { id: 'r6', fromId: 'cart', toId: 'inventory', kind: 'calls_sync', protocol: 'gRPC', label: 'CheckStock' },
      { id: 'r7', fromId: 'orders', toId: 'pg', kind: 'writes', protocol: 'TLS/SQL', label: 'TLS SQL' },
      { id: 'r8', fromId: 'orders', toId: 'kafka', kind: 'publishes', label: 'OrderPlaced' },
      { id: 'r9', fromId: 'kafka', toId: 'worker', kind: 'subscribes', label: 'Consume' },
      { id: 'r10', fromId: 'gw', toId: 'otel', kind: 'calls_async', label: 'OTLP Spans' },
      { id: 'r11', fromId: 'checkout', toId: 'otel', kind: 'calls_async', label: 'OTLP Spans' },
      { id: 'r12', fromId: 'orders', toId: 'otel', kind: 'calls_async', label: 'OTLP Spans' },
      { id: 'r13', fromId: 'inventory', toId: 'otel', kind: 'calls_async', label: 'OTLP Spans' },
    ],
    views: [{ id: 'v1', name: 'Main', kind: 'container', direction: 'LR' }],
  };
}

describe('Outage Blast-Radius Simulation, Quotient LOD & Negative-Control Linting', () => {
  it('distinguishes synchronous upstream SPOFs from high-fan-in async telemetry sinks', async () => {
    const model = buildTestMeshModel();
    const projected = projectModelToBoard(model);
    const opt = await optimizeLayout(projected, { algorithm: 'auto', direction: 'LR' });

    // 10 leaf nodes -> SPOF threshold is max(3, ceil(10 * 0.22)) = 3 hard upstream failures
    const invOutage = simulateNodeOutage(opt.snapshot, 'inventory');
    expect(invOutage.totalLeafNodes).toBe(10);
    // inventory failure propagates synchronously upstream to orders, cart, checkout, gw, client (5 callers)
    expect(invOutage.hardFailedNodeIds).toEqual(
      expect.arrayContaining(['orders', 'cart', 'checkout', 'gw', 'client']),
    );
    expect(invOutage.isSpof).toBe(true);
    expect(invOutage.resilienceScorePct).toBeLessThan(60);

    // Killing high-fan-in async telemetry sink (otel, in-degree 4, all async) causes 0 hard sync failures
    const otelOutage = simulateNodeOutage(opt.snapshot, 'otel');
    expect(otelOutage.hardFailedNodeIds).toHaveLength(0);
    expect(otelOutage.degradedAsyncNodeIds).toHaveLength(4);
    expect(otelOutage.isSpof).toBe(false);
    expect(otelOutage.resilienceScorePct).toBe(Math.round(((5 + 4 * 0.55) / 10) * 100));

    // Trace discovery & 4-plane stratification
    const traces = discoverArchitectureTraces(opt.snapshot, model);
    expect(traces.length).toBeGreaterThanOrEqual(2);
    const strata = computeArchitecturalStrata(opt.snapshot);
    expect(strata).toHaveLength(4);
  });

  it('projects L3 -> L2 -> L1 quotient graphs with inter-boundary trunk aggregation', async () => {
    const model = buildTestMeshModel();
    const opt = await optimizeLayout(projectModelToBoard(model), { algorithm: 'auto', direction: 'LR' });

    const l3 = projectSnapshotAtLod(opt.snapshot, { level: 'L3' });
    expect(l3.diagramNodes).toHaveLength(opt.snapshot.diagramNodes.length);

    const l2 = projectSnapshotAtLod(opt.snapshot, {
      level: 'L2',
      collapsedBoundaryIds: ['b_data'],
    });
    // pg and otel fold into b_data
    expect(l2.diagramNodes.some((n) => n.id === 'pg')).toBe(false);
    expect(l2.diagramNodes.some((n) => n.id === 'b_data')).toBe(true);

    const l1 = projectSnapshotAtLod(opt.snapshot, { level: 'L1' });
    // Only client + 3 collapsed VPC modules remain visible (4 nodes)
    expect(l1.diagramNodes).toHaveLength(4);
    expect(scoreDiagramLayout(l1).nodeOverlaps).toBe(0);
  });

  it('produces zero false positives on defect-free and near-miss negative controls', async () => {
    const model = buildTestMeshModel();
    const opt = await optimizeLayout(projectModelToBoard(model), { algorithm: 'auto', direction: 'LR' });
    const res = lintArchitecture({ model, snapshot: opt.snapshot });

    const issueIds = new Set(res.issues.map((i) => i.id));
    expect(issueIds.has('LAYOUT_NODE_OVERLAP')).toBe(false);
    expect(issueIds.has('GRAPH_ORPHAN_NODE')).toBe(false);
    // Diamond DAG (gw -> checkout -> orders -> inventory and gw -> cart -> inventory) is NOT a directed cycle
    expect(issueIds.has('GRAPH_CIRCULAR_DEPENDENCY')).toBe(false);
    // HTTPS/mTLS/TLS links must NOT trigger STRIDE_UNENCRYPTED_EXTERNAL
    expect(issueIds.has('STRIDE_UNENCRYPTED_EXTERNAL')).toBe(false);
    // External client accesses DB only via gw -> checkout -> orders -> pg, NOT directly
    expect(issueIds.has('STRIDE_DIRECT_DB_ACCESS')).toBe(false);

    // Near-miss AABB check: two adjacent nodes separated by 2 px must NOT report overlap
    const nearMissSnap: BoardSnapshot = {
      diagramNodes: [
        { id: 'n1', kind: 'diagram_node', shape: 'process', label: 'A', x: 0, y: 0, w: 160, h: 64 },
        { id: 'n2', kind: 'diagram_node', shape: 'process', label: 'B', x: 162, y: 0, w: 160, h: 64 },
      ],
      connectors: [{ id: 'e1', kind: 'connector', fromId: 'n1', toId: 'n2', label: 'HTTPS' }],
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    };
    const nearMissLint = lintArchitecture({ snapshot: nearMissSnap });
    expect(nearMissLint.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
  });
});

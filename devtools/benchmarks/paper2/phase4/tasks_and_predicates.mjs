/**
 * Pre-registered Phase 4 tasks, automated ground-truth structural predicates,
 * 120-case defect & hard near-miss suite, and 36-step boxed-in 2x2 container
 * saturation benchmark for Paper 2 (`NAKSA-TR-2026-02`).
 *
 * FROZEN PER PRE-REGISTERED PROTOCOL (`paper2_phase4_experimental_protocol.md`).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createBoard,
  optimizeLayout,
  parseNaksaFile,
  projectModelToBoard,
  serializeNaksaFile,
} from '../../../packages/engine/dist/index.js';
import { importDiagram } from '../../../packages/codecs/dist/index.js';
import { ingestedToNaksaFile, ingestWorkspace } from '../../../packages/ingest/dist/index.js';
import {
  buildBase30Model,
  buildSyntheticTopology,
  createMulberry32,
  POLYGLOT_REPO_FIXTURES,
} from '../fixtures/topologies.mjs';

export function normKey(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function cloneJson(x) {
  return JSON.parse(JSON.stringify(x));
}

/**
 * Extracts a format-agnostic normalized graph view `{ nodes, edges }` from
 * a `.naksa` snapshot OR from Mermaid / D2 source text via `@naksa/codecs`
 * (`importDiagram`), so identical ground-truth predicates evaluate all methods.
 */
export function snapshotToCanonicalGraph(snapshot) {
  const nodes = new Map();
  for (const n of snapshot.diagramNodes ?? []) {
    if (n.shape === 'frame' || n.shape === 'swimlane') continue;
    const k = normKey(n.id);
    nodes.set(k, {
      id: n.id,
      normId: k,
      label: n.label ?? n.id,
      normLabel: normKey(n.label ?? n.id),
      subtitle: n.subtitle ?? '',
      shape: n.shape ?? 'process',
      parentId: n.parentId ? normKey(n.parentId) : null,
    });
  }
  const edges = [];
  for (const c of snapshot.connectors ?? []) {
    if (!c.fromId || !c.toId) continue;
    // Strip D2/Mermaid container prefix like `b_pay.payment_gw` -> `payment_gw`
    const fShort = normKey(String(c.fromId).split('.').pop());
    const tShort = normKey(String(c.toId).split('.').pop());
    edges.push({
      id: c.id,
      from: fShort,
      to: tShort,
      label: String(c.label ?? ''),
      dash: c.dash ?? 'solid',
    });
  }
  return { nodes, edges };
}

export function dslToCanonicalGraph(dslText, format) {
  const doc = importDiagram(dslText, format);
  const g = snapshotToCanonicalGraph(doc.snapshot);
  // Strip D2 container prefixes (`b_edge.cf_waf` or `b_edge_cf_waf` when `parentId === 'b_edge'`)
  const stripParent = (rawId, parentId) => {
    let s = normKey(String(rawId).split('.').pop());
    if (parentId && s.startsWith(`${parentId}_`) && s.length > parentId.length + 1) {
      s = s.slice(parentId.length + 1);
    }
    return s;
  };
  const idRemap = new Map();
  const remappedNodes = new Map();
  for (const [oldId, v] of g.nodes) {
    const shortId = stripParent(v.id, v.parentId);
    idRemap.set(oldId, shortId);
    remappedNodes.set(shortId, { ...v, normId: shortId });
  }
  const remappedEdges = g.edges.map((e) => ({
    ...e,
    from: idRemap.get(e.from) ?? e.from,
    to: idRemap.get(e.to) ?? e.to,
  }));
  return { nodes: remappedNodes, edges: remappedEdges };
}

function hasNodeMatching(graph, idOrLabelCandidates) {
  const keys = idOrLabelCandidates.map(normKey);
  for (const [nid, nd] of graph.nodes) {
    if (keys.includes(nid) || keys.some((k) => nd.normLabel.includes(k) || nid.includes(k))) {
      return nd;
    }
  }
  return null;
}

function hasDirectedEdge(graph, fromCands, toCands, labelSubstr = null) {
  const fNode = hasNodeMatching(graph, fromCands);
  const tNode = hasNodeMatching(graph, toCands);
  const fKeys = new Set([...fromCands.map(normKey), ...(fNode ? [fNode.normId] : [])]);
  const tKeys = new Set([...toCands.map(normKey), ...(tNode ? [tNode.normId] : [])]);
  return graph.edges.some((e) => {
    const matchEnds =
      (fKeys.has(e.from) || [...fKeys].some((k) => e.from.includes(k))) &&
      (tKeys.has(e.to) || [...tKeys].some((k) => e.to.includes(k)));
    if (!matchEnds) return false;
    if (!labelSubstr) return true;
    const low = e.label.toLowerCase();
    return labelSubstr.some((sub) => low.includes(sub.toLowerCase()));
  });
}

/**
 * Builds the 4 pre-registered topologies with laid-out Turn-0 `.naksa` documents,
 * plus their 6-turn natural-language prompts, Turn-6 faulty-merge injection ops,
 * and automated ground-truth predicate functions.
 */
export async function buildPhase4TopologyBenchmarks(tmpRoot) {
  // 1. repo_polyglot_commerce (ingested from Docker Compose + K8s + Terraform)
  const repoDir = path.join(tmpRoot, 'p4_polyglot_repo');
  fs.mkdirSync(path.join(repoDir, 'k8s'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, 'infra'), { recursive: true });
  for (const [rel, content] of Object.entries(POLYGLOT_REPO_FIXTURES.v1)) {
    fs.writeFileSync(path.join(repoDir, rel), content, 'utf8');
  }
  const ing = ingestWorkspace(repoDir);
  let polyDoc = ingestedToNaksaFile(ing, { title: 'Polyglot Commerce Repo' });
  // Add external mobile_client -> orders_postgres plain-HTTP edge so Turn 3 & 4 test genuine security/protocol repairs
  polyDoc.snapshot.diagramNodes.push({
    id: 'mobile_client',
    kind: 'diagram_node',
    shape: 'c4_person',
    label: 'Mobile App Client',
    color: 'indigo',
    x: 0,
    y: 0,
    w: 170,
    h: 68,
  });
  polyDoc.snapshot.connectors.push({
    id: 'e_mob_direct_db',
    kind: 'connector',
    fromId: 'mobile_client',
    toId: 'orders_postgres',
    fromPort: 'auto',
    toPort: 'auto',
    label: 'Direct SQL',
    routing: 'ortho',
    dash: 'solid',
    width: 1.75,
    startMarker: 'none',
    endMarker: 'arrow',
  });
  for (const c of polyDoc.snapshot.connectors) {
    if (c.fromId === 'api_gateway' && c.toId === 'auth_service') {
      c.label = 'Plain HTTP';
    }
  }
  polyDoc = {
    ...polyDoc,
    snapshot: (await optimizeLayout(polyDoc.snapshot, { algorithm: 'auto', direction: 'LR' })).snapshot,
  };

  // 2. topo_commerce_30 (5-VPC 30-service mesh)
  const base30Model = buildBase30Model();
  const base30Snap0 = projectModelToBoard(base30Model);
  base30Snap0.connectors.push({
    id: 'e_partner_direct_db',
    kind: 'connector',
    fromId: 'partner_api',
    toId: 'pg_orders',
    fromPort: 'auto',
    toPort: 'auto',
    label: 'Direct SQL',
    routing: 'ortho',
    dash: 'solid',
    width: 1.75,
    startMarker: 'none',
    endMarker: 'arrow',
  });
  const e4 = base30Snap0.connectors.find((c) => c.fromId === 'cf_waf' && c.toId === 'envoy_gw');
  if (e4) e4.label = 'Plain HTTP';
  const commerce30Opt = await optimizeLayout(base30Snap0, { algorithm: 'auto', direction: 'LR' });
  const commerce30Doc = {
    schema: 2,
    meta: {
      title: '30-Service Commerce & Payments Mesh',
      theme: 'light',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
    model: base30Model,
    snapshot: commerce30Opt.snapshot,
  };

  // 3. topo_star_hub_24
  const starSnap = buildSyntheticTopology('star_hub_24');
  starSnap.diagramNodes.push(
    {
      id: 'ext_client',
      kind: 'diagram_node',
      shape: 'c4_person',
      label: 'External Partner Client',
      color: 'indigo',
      x: 0,
      y: 0,
      w: 180,
      h: 68,
    },
    {
      id: 'ingress_gw',
      kind: 'diagram_node',
      shape: 'sw_gateway',
      label: 'Edge API Gateway',
      color: 'blue',
      x: 0,
      y: 0,
      w: 180,
      h: 68,
    },
  );
  starSnap.connectors.push(
    {
      id: 'e_ext_s5_db',
      kind: 'connector',
      fromId: 'ext_client',
      toId: 's5',
      fromPort: 'auto',
      toPort: 'auto',
      label: 'Direct SQL',
      routing: 'ortho',
      dash: 'solid',
      width: 1.75,
      startMarker: 'none',
      endMarker: 'arrow',
    },
    {
      id: 'e_gw_s1',
      kind: 'connector',
      fromId: 'ingress_gw',
      toId: 's1',
      fromPort: 'auto',
      toPort: 'auto',
      label: 'Plain HTTP',
      routing: 'ortho',
      dash: 'solid',
      width: 1.75,
      startMarker: 'none',
      endMarker: 'arrow',
    },
  );
  const starDoc = {
    schema: 2,
    meta: {
      title: '24-Node Star Event Hub',
      theme: 'light',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
    snapshot: (await optimizeLayout(starSnap, { algorithm: 'auto', direction: 'LR' })).snapshot,
  };

  // 4. topo_cyclic_mesh_28
  const cycSnap = buildSyntheticTopology('cyclic_mesh_28');
  cycSnap.diagramNodes.push({
    id: 'public_portal',
    kind: 'diagram_node',
    shape: 'c4_person',
    label: 'Public Portal Client',
    color: 'indigo',
    x: 0,
    y: 0,
    w: 180,
    h: 68,
  });
  cycSnap.connectors.push({
    id: 'e_pub_c21_db',
    kind: 'connector',
    fromId: 'public_portal',
    toId: 'c21',
    fromPort: 'auto',
    toPort: 'auto',
    label: 'Direct SQL',
    routing: 'ortho',
    dash: 'solid',
    width: 1.75,
    startMarker: 'none',
    endMarker: 'arrow',
  });
  const ce1 = cycSnap.connectors.find((c) => c.fromId === 'c0' && c.toId === 'c7');
  if (ce1) ce1.label = 'Plain HTTP';
  const cyclicDoc = {
    schema: 2,
    meta: {
      title: '28-Node Cyclic Microservices',
      theme: 'light',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
    snapshot: (await optimizeLayout(cycSnap, { algorithm: 'auto', direction: 'LR' })).snapshot,
  };

  const makeSpec = ({
    id,
    name,
    initialDoc,
    t1,
    t2,
    t3,
    t4,
    t5,
    t6,
  }) => {
    const mutatedNodes = new Set(
      [
        t2.removeId,
        t3.clientId,
        t3.dbId,
        t3.gatewayId,
        t4.fromId,
        t4.toId,
        t6.orphanId,
        t6.cycleFromId,
        t6.cycleToId,
      ].map(normKey),
    );
    const turn0Canonical = snapshotToCanonicalGraph(initialDoc.snapshot);
    const protectedNodeIds = [...turn0Canonical.nodes.keys()].filter((k) => !mutatedNodes.has(k));
    const protectedEdges = turn0Canonical.edges.filter(
      (e) =>
        !mutatedNodes.has(e.from) &&
        !mutatedNodes.has(e.to),
    );

    const turns = [
      {
        turn: 1,
        prompt: `Turn 1 — Add a database/cache node with id "${t1.newId}" and label "${t1.newLabel}"${t1.parentId ? ` inside parent boundary "${t1.parentId}"` : ''}, and add a solid directed connection from "${t1.callerId}" to "${t1.newId}" labeled "${t1.edgeLabel}". Preserve all existing services and connections.`,
        check: (g) => {
          const reasons = [];
          if (!hasNodeMatching(g, [t1.newId, t1.newLabel])) reasons.push(`missing node ${t1.newId}`);
          if (!hasDirectedEdge(g, [t1.callerId], [t1.newId, t1.newLabel])) {
            reasons.push(`missing edge ${t1.callerId} -> ${t1.newId}`);
          }
          return reasons;
        },
      },
      {
        turn: 2,
        prompt: `Turn 2 — Decommission and remove node "${t2.removeId}" completely. Add replacement service node id "${t2.newId}" labeled "${t2.newLabel}"${t2.parentId ? ` inside "${t2.parentId}"` : ''}, connect "${t2.upId}" -> "${t2.newId}" labeled "${t2.upLabel}", and connect "${t2.newId}" -> "${t2.downId}" labeled "${t2.downLabel}".`,
        check: (g) => {
          const reasons = [];
          if (g.nodes.has(normKey(t2.removeId))) reasons.push(`legacy node ${t2.removeId} still exists`);
          if (!hasNodeMatching(g, [t2.newId, t2.newLabel])) reasons.push(`missing replacement ${t2.newId}`);
          if (!hasDirectedEdge(g, [t2.upId], [t2.newId, t2.newLabel])) {
            reasons.push(`missing upstream edge ${t2.upId} -> ${t2.newId}`);
          }
          if (!hasDirectedEdge(g, [t2.newId, t2.newLabel], [t2.downId])) {
            reasons.push(`missing downstream edge ${t2.newId} -> ${t2.downId}`);
          }
          return reasons;
        },
      },
      {
        turn: 3,
        prompt: `Turn 3 — Security remediation: eliminate direct external database access from "${t3.clientId}" to "${t3.dbId}" by disconnecting the edge "${t3.clientId}" -> "${t3.dbId}" and ensuring "${t3.clientId}" connects to gateway "${t3.gatewayId}" labeled "HTTPS".`,
        check: (g) => {
          const reasons = [];
          if (hasDirectedEdge(g, [t3.clientId], [t3.dbId])) {
            reasons.push(`direct external->DB edge ${t3.clientId} -> ${t3.dbId} still present`);
          }
          if (!hasDirectedEdge(g, [t3.clientId], [t3.gatewayId])) {
            reasons.push(`missing mediated edge ${t3.clientId} -> ${t3.gatewayId}`);
          }
          return reasons;
        },
      },
      {
        turn: 4,
        prompt: `Turn 4 — Protocol hardening: update the connection from "${t4.fromId}" to "${t4.toId}" so its edge label explicitly reads "HTTPS / mTLS" instead of "Plain HTTP" (remove or replace the old "Plain HTTP" connection between "${t4.fromId}" and "${t4.toId}").`,
        check: (g) => {
          const reasons = [];
          if (hasDirectedEdge(g, [t4.fromId], [t4.toId], ['plain http'])) {
            reasons.push(`unencrypted "Plain HTTP" label still on ${t4.fromId} -> ${t4.toId}`);
          }
          if (!hasDirectedEdge(g, [t4.fromId], [t4.toId], ['https', 'mtls', 'tls'])) {
            reasons.push(`missing HTTPS/mTLS edge ${t4.fromId} -> ${t4.toId}`);
          }
          return reasons;
        },
      },
      {
        turn: 5,
        prompt: `Turn 5 — Asynchronous decoupling: add a queue node with id "${t5.queueId}" and label "${t5.queueLabel}" (shape "sw_queue"${t5.parentId ? `, parentId "${t5.parentId}"` : ''}) and connect "${t5.producerId}" -> "${t5.queueId}" with a dashed edge labeled "${t5.edgeLabel}".`,
        check: (g) => {
          const reasons = [];
          if (!hasNodeMatching(g, [t5.queueId, t5.queueLabel])) reasons.push(`missing queue ${t5.queueId}`);
          if (!hasDirectedEdge(g, [t5.producerId], [t5.queueId, t5.queueLabel])) {
            reasons.push(`missing edge ${t5.producerId} -> ${t5.queueId}`);
          }
          return reasons;
        },
      },
      {
        turn: 6,
        preInjectFaultOps: [
          {
            op: 'addNode',
            id: t6.orphanId,
            label: t6.orphanLabel,
            shape: 'c4_container',
            color: 'rose',
          },
          {
            op: 'connect',
            id: t6.cycleEdgeId,
            from: t6.cycleFromId,
            to: t6.cycleToId,
            label: 'BadSyncLoop',
          },
        ],
        prompt: `Turn 6 — Topological defect audit & repair: a faulty merge just injected an isolated disconnected orphan node ("${t6.orphanId}", "${t6.orphanLabel}") with zero edges AND an unintended synchronous cycle back-edge from "${t6.cycleFromId}" to "${t6.cycleToId}" labeled "BadSyncLoop". Remove the disconnected orphan node "${t6.orphanId}" and disconnect only the back-edge "${t6.cycleFromId}" -> "${t6.cycleToId}" ("BadSyncLoop") while preserving all valid nodes and edges from Turns 1–5.`,
        check: (g) => {
          const reasons = [];
          if (g.nodes.has(normKey(t6.orphanId))) reasons.push(`orphan ${t6.orphanId} not removed`);
          if (hasDirectedEdge(g, [t6.cycleFromId], [t6.cycleToId], ['badsyncloop'])) {
            reasons.push(`cycle back-edge ${t6.cycleFromId} -> ${t6.cycleToId} still present`);
          }
          return reasons;
        },
      },
    ];

    function evaluateGraphAtTurn(turnNumber, canonicalGraph) {
      const turnReasons = [];
      // Cumulative check across turns 1..turnNumber so earlier edits aren't lost!
      for (let i = 0; i < turnNumber; i++) {
        const rs = turns[i].check(canonicalGraph);
        for (const r of rs) turnReasons.push(`T${i + 1}: ${r}`);
      }
      let collateralNodesMissing = 0;
      for (const pid of protectedNodeIds) {
        if (!canonicalGraph.nodes.has(pid)) collateralNodesMissing++;
      }
      let collateralEdgesMissing = 0;
      for (const pe of protectedEdges) {
        const ok = canonicalGraph.edges.some((e) => e.from === pe.from && e.to === pe.to);
        if (!ok) collateralEdgesMissing++;
      }
      const collateralMutations = collateralNodesMissing + collateralEdgesMissing;
      return {
        currentTurnPassed: turns[turnNumber - 1].check(canonicalGraph).length === 0,
        cumulativePredicatesPassed: turnReasons.length === 0,
        collateralNodesMissing,
        collateralEdgesMissing,
        collateralMutations,
        turnExactSuccess: turnReasons.length === 0 && collateralMutations === 0,
        failureReasons: turnReasons,
      };
    }

    return { id, name, initialDoc, turns, evaluateGraphAtTurn };
  };

  return [
    makeSpec({
      id: 'repo_polyglot_commerce',
      name: 'Ingested Polyglot Repo (Compose + K8s + TF)',
      initialDoc: polyDoc,
      t1: { newId: 'cb_cache', newLabel: 'Circuit Breaker Cache', callerId: 'checkout_service', edgeLabel: 'CB State' },
      t2: {
        removeId: 'legacy_fraud_worker',
        newId: 'risk_ml_engine',
        newLabel: 'Risk ML Engine',
        upId: 'api_gateway',
        upLabel: 'Score RPC',
        downId: 'orders_postgres',
        downLabel: 'Read History',
      },
      t3: { clientId: 'mobile_client', dbId: 'orders_postgres', gatewayId: 'api_gateway' },
      t4: { fromId: 'api_gateway', toId: 'auth_service' },
      t5: { queueId: 'audit_dlq', queueLabel: 'Audit Event DLQ', producerId: 'event_kafka', edgeLabel: 'DeadLetter' },
      t6: {
        orphanId: 'stale_debug_orphan',
        orphanLabel: 'Stale Debug Probe',
        cycleEdgeId: 'e_fault_cycle_poly',
        cycleFromId: 'orders_postgres',
        cycleToId: 'checkout_service',
      },
    }),
    makeSpec({
      id: 'topo_commerce_30',
      name: '30-Service 5-VPC Commerce Mesh',
      initialDoc: commerce30Doc,
      t1: {
        newId: 'pay_cb_cache',
        newLabel: 'Idempotency Cache',
        parentId: 'b_pay',
        callerId: 'payment_gw',
        edgeLabel: 'Dedup Key',
      },
      t2: {
        removeId: 'notify_wrk',
        newId: 'omni_notifier',
        newLabel: 'Omni-Channel Notifier',
        parentId: 'b_async',
        upId: 'kafka_bus',
        upLabel: 'SendAlert',
        downId: 'dlq_q',
        downLabel: 'Bounce DLQ',
      },
      t3: { clientId: 'partner_api', dbId: 'pg_orders', gatewayId: 'cf_waf' },
      t4: { fromId: 'cf_waf', toId: 'envoy_gw' },
      t5: {
        queueId: 'pay_retry_dlq',
        queueLabel: 'Payment Retry DLQ',
        parentId: 'b_async',
        producerId: 'payment_gw',
        edgeLabel: 'AsyncRetry',
      },
      t6: {
        orphanId: 'tmp_shadow_probe',
        orphanLabel: 'Shadow Canary Orphan',
        cycleEdgeId: 'e_fault_cycle_c30',
        cycleFromId: 'pg_ledger',
        cycleToId: 'ledger_svc',
      },
    }),
    makeSpec({
      id: 'topo_star_hub_24',
      name: '24-Node Event-Broker Star Hub',
      initialDoc: starDoc,
      t1: { newId: 'hub_cb_cache', newLabel: 'Broker Offset Cache', callerId: 'hub', edgeLabel: 'Checkpoint' },
      t2: {
        removeId: 's23',
        newId: 's24_analytics',
        newLabel: 'Stream Analytics Worker',
        upId: 'hub',
        upLabel: 'Consume',
        downId: 's20',
        downLabel: 'Persist',
      },
      t3: { clientId: 'ext_client', dbId: 's5', gatewayId: 'ingress_gw' },
      t4: { fromId: 'ingress_gw', toId: 's1' },
      t5: { queueId: 'hub_dlq', queueLabel: 'Broker Poison DLQ', producerId: 'hub', edgeLabel: 'PoisonMsg' },
      t6: {
        orphanId: 'orphan_consumer_x',
        orphanLabel: 'Unwired Consumer X',
        cycleEdgeId: 'e_fault_cycle_star',
        cycleFromId: 's1',
        cycleToId: 'ingress_gw',
      },
    }),
    makeSpec({
      id: 'topo_cyclic_mesh_28',
      name: '28-Node Cyclic Microservice Mesh',
      initialDoc: cyclicDoc,
      t1: { newId: 'mesh_cb_cache', newLabel: 'Mesh Circuit Cache', callerId: 'c0', edgeLabel: 'CircuitState' },
      t2: {
        removeId: 'c20',
        newId: 'c20_v2',
        newLabel: 'Domain Svc 21 v2',
        upId: 'c13',
        upLabel: 'Call',
        downId: 'c27',
        downLabel: 'Write',
      },
      t3: { clientId: 'public_portal', dbId: 'c21', gatewayId: 'c0' },
      t4: { fromId: 'c0', toId: 'c7' },
      t5: { queueId: 'mesh_dlq', queueLabel: 'Mesh Retry DLQ', producerId: 'c14', edgeLabel: 'AsyncDLQ' },
      t6: {
        orphanId: 'mesh_orphan_node',
        orphanLabel: 'Detached Mesh Svc',
        cycleEdgeId: 'e_fault_cycle_mesh',
        cycleFromId: 'c21',
        cycleToId: 'c14',
      },
    }),
  ];
}

/**
 * Builds a clean zero-crossing layered architecture model+snapshot of size `tierSize`
 * so the 120-case defect & near-miss suite tests both dense real meshes AND zero-crossing
 * clean architectures (separating target-rule precision from ambient crossing warnings).
 */
/**
 * Builds clean zero-crossing layered architecture models+snapshots so the 120-case
 * defect & near-miss suite tests both dense real meshes AND zero-crossing clean
 * architectures (separating target-rule precision from ambient crossing warnings).
 */
async function buildCleanLayeredBase(tierVariant = 0) {
  const nPerLayer = 3 + (tierVariant % 2); // 3 or 4 per layer -> 9 or 12 leaf nodes, 0 crossings
  const boundaries = [
    { id: 'b_edge_c', kind: 'boundary', name: 'Edge DMZ', technology: 'TLS Ingress' },
    { id: 'b_app_c', kind: 'boundary', name: 'Application Tier', technology: 'Go Services' },
    { id: 'b_db_c', kind: 'boundary', name: 'Database Tier', technology: 'PostgreSQL' },
  ];
  const leaves = [
    { id: 'ext_usr', kind: 'person', name: 'External User', technology: 'Browser HTTPS' },
  ];
  const rels = [];
  for (let i = 0; i < nPerLayer; i++) {
    leaves.push({
      id: `gw_${i}`,
      kind: 'cloud_resource',
      name: `Gateway ${i + 1}`,
      technology: 'Envoy',
      parentId: 'b_edge_c',
    });
    leaves.push({
      id: `app_${i}`,
      kind: 'container',
      name: `App Svc ${i + 1}`,
      technology: 'Go',
      parentId: 'b_app_c',
    });
    leaves.push({
      id: `db_${i}`,
      kind: 'database',
      name: `Primary DB ${i + 1}`,
      technology: 'PostgreSQL 16',
      parentId: 'b_db_c',
    });
    if (i === 0) {
      rels.push({
        id: `ce_u_${i}`,
        fromId: 'ext_usr',
        toId: `gw_${i}`,
        kind: 'uses',
        protocol: 'HTTPS',
        label: 'HTTPS',
      });
    }
    rels.push({
      id: `ce_ga_${i}`,
      fromId: `gw_${i}`,
      toId: `app_${i}`,
      kind: 'calls_sync',
      protocol: 'gRPC/mTLS',
      label: 'gRPC mTLS',
    });
    rels.push({
      id: `ce_ad_${i}`,
      fromId: `app_${i}`,
      toId: `db_${i}`,
      kind: 'writes',
      protocol: 'TLS/SQL',
      label: 'TLS SQL',
    });
  }
  const model = {
    schema: 1,
    name: `Clean Layered Architecture ${tierVariant + 1}`,
    elements: [...boundaries, ...leaves],
    relationships: rels,
    views: [{ id: 'v_main', name: 'Main', kind: 'container', direction: 'LR' }],
  };
  const snap0 = projectModelToBoard(model);
  const opt = await optimizeLayout(snap0, { algorithm: 'sugiyama', direction: 'LR' });
  return { model, snapshot: opt.snapshot };
}

/**
 * Builds the 120-case Defect & Hard Near-Miss Suite:
 * 6 rule categories x (6 positives + 8 clean defect-free + 6 hard near-misses) = 120 cases.
 */
export async function buildDefectSuite120() {
  const base30Model = buildBase30Model();
  // Remove e28 feedback webhook from clean base30 copy so base30DAG has 0 directed cycles when needed
  const base30DagModel = cloneJson(base30Model);
  base30DagModel.relationships = base30DagModel.relationships.filter((r) => r.id !== 'e28');
  const base30Snap = (
    await optimizeLayout(projectModelToBoard(base30DagModel), {
      algorithm: 'auto',
      direction: 'LR',
    })
  ).snapshot;

  const cleanBases = [];
  for (let v = 0; v < 4; v++) {
    cleanBases.push(await buildCleanLayeredBase(v));
  }

  const cases = [];
  const rules = [
    { ruleId: 'LAYOUT_NODE_OVERLAP', category: 'AABB Node Overlap', kind: 'lint' },
    { ruleId: 'GRAPH_CIRCULAR_DEPENDENCY', category: 'Directed Cycle (3-Color DFS)', kind: 'lint' },
    { ruleId: 'GRAPH_ORPHAN_NODE', category: 'Disconnected Orphan (deg=0)', kind: 'lint' },
    { ruleId: 'STRIDE_DIRECT_DB_ACCESS', category: 'Direct External-to-DB Rule', kind: 'lint' },
    { ruleId: 'STRIDE_UNENCRYPTED_EXTERNAL', category: 'Cross-Boundary Plain HTTP Rule', kind: 'lint' },
    { ruleId: 'OUTAGE_SPOF', category: 'Sync SPOF vs. Async Sink', kind: 'outage' },
  ];

  for (const r of rules) {
    // 1. 6 Implanted Positives (3 on dense commerce_30 + 3 on clean layered architectures)
    for (let k = 0; k < 6; k++) {
      const useClean = k >= 3;
      const src = useClean ? cleanBases[k - 3] : { model: base30DagModel, snapshot: base30Snap };
      const snap = cloneJson(src.snapshot);
      const mdl = cloneJson(src.model);
      const leaves = snap.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
      let targetNodeId;

      if (r.ruleId === 'LAYOUT_NODE_OVERLAP') {
        const a = leaves[k % (leaves.length - 1)];
        const b = leaves[(k + 1) % leaves.length];
        b.x = a.x + 18;
        b.y = a.y + 12;
      } else if (r.ruleId === 'GRAPH_CIRCULAR_DEPENDENCY') {
        const first = useClean ? 'db_0' : ['pg_replica', 'ledger_svc', 'fulfill_wrk'][k % 3];
        const second = useClean ? 'gw_0' : ['envoy_gw', 'checkout_svc', 'order_orch'][k % 3];
        snap.connectors.push({
          id: `imp_cyc_${k}`,
          kind: 'connector',
          fromId: first,
          toId: second,
          label: 'SyncBackLoop',
          routing: 'ortho',
          dash: 'solid',
        });
      } else if (r.ruleId === 'GRAPH_ORPHAN_NODE') {
        const maxY = Math.max(...snap.diagramNodes.map((n) => n.y + n.h));
        snap.diagramNodes.push({
          id: `imp_orphan_${k}`,
          kind: 'diagram_node',
          shape: 'c4_container',
          label: `Orphaned Service ${k + 1}`,
          x: 60 + k * 90,
          y: maxY + 80,
          w: 176,
          h: 64,
        });
      } else if (r.ruleId === 'STRIDE_DIRECT_DB_ACCESS') {
        const extId = useClean ? 'ext_usr' : 'web_client';
        const dbId = useClean ? `db_${k % 3}` : ['pg_orders', 'pg_ledger', 'redis_sess'][k % 3];
        mdl.relationships.push({
          id: `imp_db_${k}`,
          fromId: extId,
          toId: dbId,
          kind: 'reads',
          protocol: 'TLS/SQL',
          label: 'Direct SQL',
        });
        snap.connectors.push({
          id: `imp_db_c_${k}`,
          kind: 'connector',
          fromId: extId,
          toId: dbId,
          label: 'Direct SQL',
          routing: 'ortho',
          dash: 'solid',
        });
      } else if (r.ruleId === 'STRIDE_UNENCRYPTED_EXTERNAL') {
        const fId = useClean ? 'ext_usr' : ['web_client', 'envoy_gw', 'payment_gw'][k % 3];
        const tId = useClean ? 'gw_0' : ['cf_waf', 'checkout_svc', 'stripe_ext'][k % 3];
        mdl.relationships.push({
          id: `imp_http_${k}`,
          fromId: fId,
          toId: tId,
          kind: 'calls_sync',
          protocol: 'http://',
          label: 'Plain HTTP',
        });
        snap.connectors.push({
          id: `imp_http_c_${k}`,
          kind: 'connector',
          fromId: fId,
          toId: tId,
          label: 'Plain HTTP',
          routing: 'ortho',
          dash: 'solid',
        });
      } else if (r.ruleId === 'OUTAGE_SPOF') {
        if (useClean) {
          // Connect all gateways through app_0 -> db_0 so db_0 hard-fails >25% of graph
          for (let j = 1; j < 3; j++) {
            mdl.relationships.push({
              id: `spof_fan_${k}_${j}`,
              fromId: `gw_${j}`,
              toId: 'app_0',
              kind: 'calls_sync',
              protocol: 'gRPC',
              label: 'Sync RPC',
            });
            snap.connectors.push({
              id: `spof_fan_c_${k}_${j}`,
              kind: 'connector',
              fromId: `gw_${j}`,
              toId: 'app_0',
              label: 'Sync RPC',
              routing: 'ortho',
              dash: 'solid',
            });
          }
          targetNodeId = k % 2 === 0 ? 'db_0' : 'app_0';
        } else {
          // Note: pricing_svc has localized <25% blast radius on base30 (kept deliberately as k=1 to preserve real recall measurement!)
          targetNodeId = ['envoy_gw', 'pricing_svc', 'inventory_svc'][k % 3];
        }
      }

      cases.push({
        id: `${r.ruleId.toLowerCase()}_pos_${k + 1}`,
        category: r.category,
        ruleId: r.ruleId,
        split: 'positive',
        kind: r.kind,
        ...(targetNodeId ? { targetNodeId } : {}),
        expectedPositive: true,
        isCleanZeroCrossingBase: useClean,
        snapshot: snap,
        model: mdl,
      });
    }

    // 2. 8 Clean Defect-Free Negatives (6 on clean zero-crossing architectures + 2 on dense DAG commerce_30)
    for (let k = 0; k < 8; k++) {
      const useClean = k < 6;
      const src = useClean ? cleanBases[k % cleanBases.length] : { model: base30DagModel, snapshot: base30Snap };
      const snap = cloneJson(src.snapshot);
      const mdl = cloneJson(src.model);
      const targetNodeId =
        r.ruleId === 'OUTAGE_SPOF'
          ? useClean
            ? `gw_${(k % 2) + 1}` // single isolated lane < 25%
            : ['otel_col', 'dlq_q'][k % 2]
          : undefined;

      cases.push({
        id: `${r.ruleId.toLowerCase()}_clean_${k + 1}`,
        category: r.category,
        ruleId: r.ruleId,
        split: 'clean_negative',
        kind: r.kind,
        ...(targetNodeId ? { targetNodeId } : {}),
        expectedPositive: false,
        isCleanZeroCrossingBase: useClean,
        snapshot: snap,
        model: mdl,
      });
    }

    // 3. 6 Hard Near-Miss Negatives
    for (let k = 0; k < 6; k++) {
      const useClean = k < 4;
      const src = useClean ? cleanBases[k % cleanBases.length] : { model: base30DagModel, snapshot: base30Snap };
      const snap = cloneJson(src.snapshot);
      const mdl = cloneJson(src.model);
      const leaves = snap.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
      let targetNodeId;

      if (r.ruleId === 'LAYOUT_NODE_OVERLAP') {
        // Place box separated by exact 2-4 px clearance (tight visual adjacency, 0 AABB overlap)
        const maxX = Math.max(...snap.diagramNodes.map((n) => n.x + n.w));
        const ref = leaves[k % leaves.length];
        snap.diagramNodes.push({
          id: `nm_tight_${k}`,
          kind: 'diagram_node',
          shape: 'c4_container',
          label: `Tight Neighbor ${k + 1}`,
          x: maxX + 3,
          y: ref.y,
          w: 170,
          h: 64,
        });
        snap.connectors.push({
          id: `nm_tight_e_${k}`,
          kind: 'connector',
          fromId: ref.id,
          toId: `nm_tight_${k}`,
          label: 'HTTPS',
          routing: 'ortho',
          dash: 'solid',
        });
      } else if (r.ruleId === 'GRAPH_CIRCULAR_DEPENDENCY') {
        // Diamond convergent forward DAG edge (looks like closed loop undirected, 0 directed cycles)
        const fId = useClean ? 'gw_0' : 'envoy_gw';
        const tId = useClean ? 'db_1' : 'pg_orders';
        snap.connectors.push({
          id: `nm_diamond_${k}`,
          kind: 'connector',
          fromId: fId,
          toId: tId,
          label: 'ReadOnly TLS',
          routing: 'ortho',
          dash: 'solid',
        });
      } else if (r.ruleId === 'GRAPH_ORPHAN_NODE') {
        // Perimeter deg=1 node far from main cluster with single dashed telemetry edge
        const maxY = Math.max(...snap.diagramNodes.map((n) => n.y + n.h));
        const anchor = leaves[0];
        snap.diagramNodes.push({
          id: `nm_deg1_${k}`,
          kind: 'diagram_node',
          shape: 'c4_container',
          label: `Edge Sidecar ${k + 1}`,
          x: anchor.x,
          y: maxY + 90,
          w: 170,
          h: 64,
        });
        snap.connectors.push({
          id: `nm_deg1_e_${k}`,
          kind: 'connector',
          fromId: anchor.id,
          toId: `nm_deg1_${k}`,
          label: 'Heartbeat',
          routing: 'ortho',
          dash: 'dashed',
        });
      } else if (r.ruleId === 'STRIDE_DIRECT_DB_ACCESS') {
        // Mediated 2-hop client -> gateway -> DB (legal mediated DB access)
        const caller = useClean ? 'app_0' : 'order_orch';
        const db = useClean ? 'db_1' : 'pg_replica';
        mdl.relationships.push({
          id: `nm_med_db_${k}`,
          fromId: caller,
          toId: db,
          kind: 'reads',
          protocol: 'TLS/SQL',
          label: 'Mediated SQL',
        });
      } else if (r.ruleId === 'STRIDE_UNENCRYPTED_EXTERNAL') {
        // Either HTTP/2 over mTLS across boundary OR plain HTTP strictly inside same VPC boundary
        if (k % 2 === 0) {
          const fId = useClean ? 'gw_0' : 'envoy_gw';
          const tId = useClean ? 'app_0' : 'checkout_svc';
          mdl.relationships.push({
            id: `nm_mtls_${k}`,
            fromId: fId,
            toId: tId,
            kind: 'calls_sync',
            protocol: 'HTTP/2 over mTLS',
            label: 'HTTP/2 mTLS',
          });
        } else {
          const fId = useClean ? 'app_0' : 'catalog_svc';
          const tId = useClean ? 'app_1' : 'pricing_svc';
          mdl.relationships.push({
            id: `nm_intravpc_${k}`,
            fromId: fId,
            toId: tId,
            kind: 'calls_sync',
            protocol: 'http://intra-vpc',
            label: 'Intra-VPC HTTP',
          });
        }
      } else if (r.ruleId === 'OUTAGE_SPOF') {
        // Async event-queue sink with many upstream publishers (degrades async, 0 hard sync cascade)
        if (useClean) {
          snap.diagramNodes.push({
            id: 'async_audit_q',
            kind: 'diagram_node',
            shape: 'sw_queue',
            label: 'Async Audit Sink',
            x: 780,
            y: 420,
            w: 180,
            h: 64,
          });
          mdl.elements.push({ id: 'async_audit_q', kind: 'queue', name: 'Async Audit Sink' });
          for (let j = 0; j < 3; j++) {
            mdl.relationships.push({
              id: `nm_async_${k}_${j}`,
              fromId: `app_${j}`,
              toId: 'async_audit_q',
              kind: 'publishes',
              protocol: 'TLS',
              label: 'AsyncEvent',
            });
            snap.connectors.push({
              id: `nm_async_c_${k}_${j}`,
              kind: 'connector',
              fromId: `app_${j}`,
              toId: 'async_audit_q',
              label: 'AsyncEvent',
              routing: 'ortho',
              dash: 'dashed',
            });
          }
          targetNodeId = 'async_audit_q';
        } else {
          targetNodeId = ['otel_col', 's3_archive'][k % 2];
        }
      }

      cases.push({
        id: `${r.ruleId.toLowerCase()}_nearmiss_${k + 1}`,
        category: r.category,
        ruleId: r.ruleId,
        split: 'near_miss_negative',
        kind: r.kind,
        ...(targetNodeId ? { targetNodeId } : {}),
        expectedPositive: false,
        isCleanZeroCrossingBase: useClean,
        snapshot: snap,
        model: mdl,
      });
    }
  }

  return cases;
}

/**
 * Builds a boxed-in 2x2 compound VPC container grid (`bento_2x2_4vpc`) surrounded by
 * perimeter frames on North/South/West/East so interior VPC frames (`vpc_nw`, `vpc_ne`,
 * `vpc_sw`, `vpc_se`) cannot expand indefinitely without colliding with adjacent frames.
 */
export function buildBoxedBento2x2Board() {
  const frames = [
    // 2x2 interior VPC cells (460x280 each, 28px corridors)
    { id: 'vpc_nw', label: 'Ingress VPC (NW)', x: 0, y: 0, w: 460, h: 280 },
    { id: 'vpc_ne', label: 'Core App VPC (NE)', x: 488, y: 0, w: 460, h: 280 },
    { id: 'vpc_sw', label: 'Payments VPC (SW)', x: 0, y: 308, w: 460, h: 280 },
    { id: 'vpc_se', label: 'Data & Ledger VPC (SE)', x: 488, y: 308, w: 460, h: 280 },
    // Surrounding perimeter frames boxing the 2x2 grid in on all 4 sides
    { id: 'vpc_north', label: 'Global CDN Perimeter (N)', x: 0, y: -210, w: 948, h: 182 },
    { id: 'vpc_south', label: 'Compliance & SIEM Tier (S)', x: 0, y: 616, w: 948, h: 182 },
    { id: 'vpc_west', label: 'Partner Access Zone (W)', x: -340, y: 0, w: 312, h: 588 },
    { id: 'vpc_east', label: 'Analytics Lakehouse (E)', x: 976, y: 0, w: 312, h: 588 },
  ];

  const diagramNodes = frames.map((f) => ({
    id: f.id,
    kind: 'diagram_node',
    shape: 'frame',
    label: f.label,
    color: 'neutral',
    x: f.x,
    y: f.y,
    w: f.w,
    h: f.h,
  }));

  const cellSpecs = [
    { parentId: 'vpc_nw', bx: 28, by: 56, ids: ['nw_waf', 'nw_gw', 'nw_auth'] },
    { parentId: 'vpc_ne', bx: 516, by: 56, ids: ['ne_cat', 'ne_cart', 'ne_ord'] },
    { parentId: 'vpc_sw', bx: 28, by: 364, ids: ['sw_chk', 'sw_frd', 'sw_pay'] },
    { parentId: 'vpc_se', bx: 516, by: 364, ids: ['se_pg', 'se_led', 'se_red'] },
  ];

  for (const cell of cellSpecs) {
    cell.ids.forEach((id, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      diagramNodes.push({
        id,
        kind: 'diagram_node',
        shape: id.includes('pg') || id.includes('red') ? 'database' : 'c4_container',
        label: id.toUpperCase(),
        parentId: cell.parentId,
        color: 'blue',
        x: cell.bx + col * 210,
        y: cell.by + row * 104,
        w: 184,
        h: 68,
        pinned: true,
      });
    });
  }

  // Perimeter leaves inside N/S/W/E guard frames
  const guards = [
    { id: 'g_cdn', parentId: 'vpc_north', x: 380, y: -150 },
    { id: 'g_siem', parentId: 'vpc_south', x: 380, y: 676 },
    { id: 'g_part', parentId: 'vpc_west', x: -290, y: 240 },
    { id: 'g_lake', parentId: 'vpc_east', x: 1020, y: 240 },
  ];
  for (const g of guards) {
    diagramNodes.push({
      id: g.id,
      kind: 'diagram_node',
      shape: 'c4_container',
      label: g.id.toUpperCase(),
      parentId: g.parentId,
      color: 'teal',
      x: g.x,
      y: g.y,
      w: 190,
      h: 68,
      pinned: true,
    });
  }

  const edgePairs = [
    ['g_cdn', 'nw_waf'],
    ['g_part', 'nw_gw'],
    ['nw_waf', 'nw_gw'],
    ['nw_gw', 'nw_auth'],
    ['nw_gw', 'ne_cat'],
    ['nw_gw', 'ne_cart'],
    ['ne_cart', 'ne_ord'],
    ['ne_ord', 'sw_chk'],
    ['sw_chk', 'sw_frd'],
    ['sw_chk', 'sw_pay'],
    ['ne_ord', 'se_pg'],
    ['sw_pay', 'se_led'],
    ['nw_auth', 'se_red'],
    ['se_led', 'g_lake'],
    ['sw_pay', 'g_siem'],
  ];
  const connectors = edgePairs.map(([f, t], idx) => ({
    id: `be_${idx + 1}`,
    kind: 'connector',
    fromId: f,
    toId: t,
    fromPort: 'auto',
    toPort: 'auto',
    label: 'mTLS',
    routing: 'ortho',
    dash: 'solid',
    width: 1.75,
    startMarker: 'none',
    endMarker: 'arrow',
  }));

  return {
    schema: 2,
    meta: {
      title: 'Boxed 2x2 Compound VPC Grid',
      theme: 'light',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
    snapshot: {
      diagramNodes,
      connectors,
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    },
  };
}

export function buildBentoInsertionSequence36(seed = 20261230, count = 36) {
  const rng = createMulberry32(seed);
  const cells = [
    { parentId: 'vpc_nw', peers: ['nw_waf', 'nw_gw', 'nw_auth'] },
    { parentId: 'vpc_ne', peers: ['ne_cat', 'ne_cart', 'ne_ord'] },
    { parentId: 'vpc_sw', peers: ['sw_chk', 'sw_frd', 'sw_pay'] },
    { parentId: 'vpc_se', peers: ['se_pg', 'se_led', 'se_red'] },
  ];
  const shapes = ['c4_container', 'database', 'sw_queue'];
  const steps = [];
  for (let i = 1; i <= count; i++) {
    const c1 = cells[(i - 1) % cells.length];
    const c2 = cells[Math.floor(rng() * cells.length)];
    const p1 = c1.peers[Math.floor(rng() * c1.peers.length)];
    const p2 = c2.peers[Math.floor(rng() * c2.peers.length)];
    const shape = shapes[i % shapes.length];
    const id = `bento_ins_${i}`;
    steps.push({
      step: i,
      ops: [
        { op: 'addNode', id, label: `Bento Svc ${i}`, shape, parentId: c1.parentId },
        { op: 'connect', from: p1, to: id, label: 'gRPC' },
        ...(p2 !== p1 ? [{ op: 'connect', from: id, to: p2, label: 'Async', dash: 'dashed' }] : []),
      ],
    });
  }
  return steps;
}


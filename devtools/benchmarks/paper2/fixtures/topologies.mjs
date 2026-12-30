/**
 * Deterministic seeded fixtures and benchmark workloads for Paper 2 (`naksa-mcp`).
 * All generators are pure functions of explicit inputs and `seed` (Mulberry32 PRNG).
 */

export const DEFAULT_BENCHMARK_SEED = 20261230;

export function createMulberry32(seed = DEFAULT_BENCHMARK_SEED) {
  let a = seed >>> 0;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildBase30Model() {
  const boundaries = [
    { id: 'b_edge', kind: 'boundary', name: 'Edge & Identity Tier', technology: 'DMZ / Zero-Trust' },
    { id: 'b_core', kind: 'boundary', name: 'Core Commerce Tier', technology: 'Kubernetes / Go & Node' },
    { id: 'b_pay', kind: 'boundary', name: 'Payments & Risk Tier', technology: 'PCI-DSS Isolated VPC' },
    { id: 'b_async', kind: 'boundary', name: 'Event Mesh & Workers', technology: 'Kafka & Async Consumers' },
    { id: 'b_data', kind: 'boundary', name: 'Stateful Data & Observability', technology: 'Cloud SQL / ClickHouse / OTel' },
  ];

  const leaves = [
    { id: 'web_client', kind: 'person', name: 'Web Storefront', technology: 'React / Next.js' },
    { id: 'mob_client', kind: 'person', name: 'Mobile Apps', technology: 'iOS & Android' },
    { id: 'partner_api', kind: 'external', name: 'B2B Partner Webhooks', technology: 'mTLS REST' },

    { id: 'cf_waf', kind: 'cloud_resource', name: 'Cloudflare WAF & CDN', technology: 'Anycast Edge', parentId: 'b_edge', owner: 'team-sec', tags: ['prod'] },
    { id: 'envoy_gw', kind: 'cloud_resource', name: 'Envoy API Gateway', technology: 'gRPC / Rate Limit', parentId: 'b_edge', owner: 'team-sec', tags: ['prod'] },
    { id: 'auth_svc', kind: 'container', name: 'Auth & Token Svc', technology: 'Go / OAuth2 PKCE', parentId: 'b_edge', owner: 'team-sec', tags: ['prod'] },
    { id: 'okta_idp', kind: 'external', name: 'Enterprise SSO IdP', technology: 'OIDC / SAML' },
    { id: 'redis_sess', kind: 'database', name: 'Session & Rate Redis', technology: 'Redis 7 Cluster', parentId: 'b_edge', owner: 'team-sec', tags: ['prod'] },

    { id: 'catalog_svc', kind: 'container', name: 'Catalog Service', technology: 'Go / gRPC', parentId: 'b_core', owner: 'team-core', tags: ['prod'] },
    { id: 'search_svc', kind: 'container', name: 'Search Indexer', technology: 'Rust / Tantivy', parentId: 'b_core', owner: 'team-core', tags: ['prod'] },
    { id: 'pricing_svc', kind: 'container', name: 'Dynamic Pricing', technology: 'Python / FastAPI', parentId: 'b_core', owner: 'team-core', tags: ['prod'] },
    { id: 'cart_svc', kind: 'container', name: 'Cart Service', technology: 'Node 22', parentId: 'b_core', owner: 'team-core', tags: ['prod'] },
    { id: 'inventory_svc', kind: 'container', name: 'Inventory Reservation', technology: 'Go / Raft', parentId: 'b_core', owner: 'team-core', tags: ['prod'] },
    { id: 'order_orch', kind: 'container', name: 'Order Saga Orchestrator', technology: 'Temporal / Go', parentId: 'b_core', owner: 'team-orders', tags: ['prod'] },

    { id: 'checkout_svc', kind: 'container', name: 'Checkout API', technology: 'TypeScript', parentId: 'b_pay', owner: 'team-pay', tags: ['prod'] },
    { id: 'fraud_svc', kind: 'container', name: 'Fraud Scoring ML', technology: 'Python / ONNX', parentId: 'b_pay', owner: 'team-risk', tags: ['prod'] },
    { id: 'payment_gw', kind: 'container', name: 'Payment Router', technology: 'Go / Idempotent', parentId: 'b_pay', owner: 'team-pay', tags: ['prod'] },
    { id: 'ledger_svc', kind: 'container', name: 'Double-Entry Ledger', technology: 'Rust / TigerBeetle', parentId: 'b_pay', owner: 'team-pay', tags: ['prod'] },
    { id: 'stripe_ext', kind: 'external', name: 'Stripe & UPI Acquirer', technology: 'HTTPS / Webhooks' },

    { id: 'kafka_bus', kind: 'queue', name: 'Core Event Bus', technology: 'Apache Kafka', parentId: 'b_async', owner: 'team-plat', tags: ['prod'] },
    { id: 'fulfill_wrk', kind: 'container', name: 'Warehouse Fulfillment', technology: 'Go Worker', parentId: 'b_async', owner: 'team-ops', tags: ['prod'] },
    { id: 'notify_wrk', kind: 'container', name: 'Email & Push Notifier', technology: 'Node Worker', parentId: 'b_async', owner: 'team-growth', tags: ['prod'] },
    { id: 'invoice_wrk', kind: 'container', name: 'PDF Invoice Signer', technology: 'PAdES Worker', parentId: 'b_async', owner: 'team-fin', tags: ['prod'] },
    { id: 'dlq_q', kind: 'queue', name: 'Dead-Letter Queue', technology: 'Kafka DLQ', parentId: 'b_async', owner: 'team-plat', tags: ['prod'] },

    { id: 'pg_orders', kind: 'database', name: 'Orders Primary DB', technology: 'PostgreSQL 16', parentId: 'b_data', owner: 'team-orders', tags: ['prod'] },
    { id: 'pg_replica', kind: 'database', name: 'Catalog Read Replica', technology: 'PostgreSQL 16', parentId: 'b_data', owner: 'team-core', tags: ['prod'] },
    { id: 'pg_ledger', kind: 'database', name: 'Immutable Ledger DB', technology: 'PostgreSQL 16', parentId: 'b_data', owner: 'team-pay', tags: ['prod'] },
    { id: 'clickhouse', kind: 'database', name: 'ClickHouse Analytics', technology: 'Columnar OLAP', parentId: 'b_data', owner: 'team-data', tags: ['prod'] },
    { id: 's3_archive', kind: 'database', name: 'Object Vault (S3)', technology: 'Signed Invoices', parentId: 'b_data', owner: 'team-fin', tags: ['prod'] },
    { id: 'otel_col', kind: 'container', name: 'OTel & Grafana Stack', technology: 'OTLP / Traces', parentId: 'b_data', owner: 'team-plat', tags: ['prod'] },
  ];

  const relationships = [
    { id: 'e1', fromId: 'web_client', toId: 'cf_waf', kind: 'uses', protocol: 'HTTPS', label: 'HTTPS' },
    { id: 'e2', fromId: 'mob_client', toId: 'cf_waf', kind: 'uses', protocol: 'HTTPS/QUIC', label: 'HTTPS/QUIC' },
    { id: 'e3', fromId: 'partner_api', toId: 'envoy_gw', kind: 'calls_sync', protocol: 'mTLS', label: 'mTLS' },
    { id: 'e4', fromId: 'cf_waf', toId: 'envoy_gw', kind: 'calls_sync', protocol: 'TLS', label: 'Origin TLS' },
    { id: 'e5', fromId: 'envoy_gw', toId: 'auth_svc', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'JWT Verify' },
    { id: 'e6', fromId: 'envoy_gw', toId: 'redis_sess', kind: 'reads', protocol: 'RESP/TLS', label: 'Rate Limit' },
    { id: 'e7', fromId: 'auth_svc', toId: 'okta_idp', kind: 'calls_sync', protocol: 'HTTPS/OIDC', label: 'OIDC' },
    { id: 'e8', fromId: 'auth_svc', toId: 'redis_sess', kind: 'writes', protocol: 'RESP/TLS', label: 'Session' },
    { id: 'e9', fromId: 'envoy_gw', toId: 'catalog_svc', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'gRPC' },
    { id: 'e10', fromId: 'envoy_gw', toId: 'search_svc', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'Query' },
    { id: 'e11', fromId: 'envoy_gw', toId: 'cart_svc', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'gRPC' },
    { id: 'e12', fromId: 'envoy_gw', toId: 'checkout_svc', kind: 'calls_sync', protocol: 'HTTPS/mTLS', label: 'POST /checkout' },
    { id: 'e13', fromId: 'envoy_gw', toId: 'order_orch', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'Order Status' },
    { id: 'e14', fromId: 'catalog_svc', toId: 'pg_replica', kind: 'reads', protocol: 'TLS/SQL', label: 'SQL Read' },
    { id: 'e15', fromId: 'catalog_svc', toId: 'pricing_svc', kind: 'calls_sync', protocol: 'gRPC', label: 'Rules' },
    { id: 'e16', fromId: 'search_svc', toId: 'pg_replica', kind: 'reads', protocol: 'TLS/SQL', label: 'CDC Sync' },
    { id: 'e17', fromId: 'cart_svc', toId: 'redis_sess', kind: 'writes', protocol: 'RESP/TLS', label: 'Cart State' },
    { id: 'e18', fromId: 'cart_svc', toId: 'pricing_svc', kind: 'calls_sync', protocol: 'gRPC', label: 'Quote' },
    { id: 'e19', fromId: 'cart_svc', toId: 'inventory_svc', kind: 'calls_sync', protocol: 'gRPC', label: 'Stock Check' },
    { id: 'e20', fromId: 'order_orch', toId: 'inventory_svc', kind: 'calls_sync', protocol: 'gRPC', label: 'Reserve SKU' },
    { id: 'e21', fromId: 'order_orch', toId: 'pg_orders', kind: 'writes', protocol: 'TLS/SQL', label: 'Write Saga' },
    { id: 'e22', fromId: 'pg_orders', toId: 'pg_replica', kind: 'calls_async', protocol: 'TLS', label: 'WAL Stream' },
    { id: 'e23', fromId: 'checkout_svc', toId: 'cart_svc', kind: 'reads', protocol: 'gRPC/mTLS', label: 'Lock Cart' },
    { id: 'e24', fromId: 'checkout_svc', toId: 'fraud_svc', kind: 'calls_sync', protocol: 'gRPC', label: 'Risk Score' },
    { id: 'e25', fromId: 'fraud_svc', toId: 'clickhouse', kind: 'reads', protocol: 'HTTPS', label: 'Velocity' },
    { id: 'e26', fromId: 'checkout_svc', toId: 'payment_gw', kind: 'calls_sync', protocol: 'gRPC', label: 'Authorize' },
    { id: 'e27', fromId: 'payment_gw', toId: 'stripe_ext', kind: 'calls_sync', protocol: 'HTTPS', label: 'Charge API' },
    { id: 'e28', fromId: 'stripe_ext', toId: 'payment_gw', kind: 'calls_async', protocol: 'HTTPS', label: 'Webhook' },
    { id: 'e29', fromId: 'payment_gw', toId: 'ledger_svc', kind: 'calls_sync', protocol: 'gRPC', label: 'Post Journal' },
    { id: 'e30', fromId: 'ledger_svc', toId: 'pg_ledger', kind: 'writes', protocol: 'TLS/SQL', label: 'ACID Append' },
    { id: 'e31', fromId: 'checkout_svc', toId: 'order_orch', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'Start Saga' },
    { id: 'e32', fromId: 'order_orch', toId: 'kafka_bus', kind: 'publishes', protocol: 'TLS', label: 'OrderPlaced' },
    { id: 'e33', fromId: 'payment_gw', toId: 'kafka_bus', kind: 'publishes', protocol: 'TLS', label: 'PaymentCaptured' },
    { id: 'e34', fromId: 'kafka_bus', toId: 'fulfill_wrk', kind: 'subscribes', protocol: 'TLS', label: 'FulfillJob' },
    { id: 'e35', fromId: 'kafka_bus', toId: 'notify_wrk', kind: 'subscribes', protocol: 'TLS', label: 'SendReceipt' },
    { id: 'e36', fromId: 'kafka_bus', toId: 'invoice_wrk', kind: 'subscribes', protocol: 'TLS', label: 'RenderPDF' },
    { id: 'e37', fromId: 'kafka_bus', toId: 'clickhouse', kind: 'calls_async', protocol: 'TLS', label: 'Event Sink' },
    { id: 'e38', fromId: 'fulfill_wrk', toId: 'inventory_svc', kind: 'calls_sync', protocol: 'gRPC/mTLS', label: 'Commit Stock' },
    { id: 'e39', fromId: 'fulfill_wrk', toId: 'dlq_q', kind: 'publishes', protocol: 'TLS', label: 'Retry Exhausted' },
    { id: 'e40', fromId: 'notify_wrk', toId: 'dlq_q', kind: 'publishes', protocol: 'TLS', label: 'Bounce DLQ' },
    { id: 'e41', fromId: 'invoice_wrk', toId: 's3_archive', kind: 'writes', protocol: 'HTTPS', label: 'Put Signed PDF' },
    { id: 'e42', fromId: 'envoy_gw', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'OTLP Spans' },
    { id: 'e43', fromId: 'auth_svc', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'Audit Logs' },
    { id: 'e44', fromId: 'order_orch', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'Saga Metrics' },
    { id: 'e45', fromId: 'checkout_svc', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'Traces' },
    { id: 'e46', fromId: 'payment_gw', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'PCI Telemetry' },
    { id: 'e47', fromId: 'ledger_svc', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'Journal Metrics' },
    { id: 'e48', fromId: 'fulfill_wrk', toId: 'otel_col', kind: 'calls_async', protocol: 'OTLP/TLS', label: 'Worker Spans' },
  ];

  return {
    schema: 1,
    name: 'Global Commerce & Payments Mesh',
    elements: [...boundaries, ...leaves],
    relationships,
    views: [{ id: 'v_main', name: 'Container View', kind: 'container', direction: 'LR' }],
  };
}

/**
 * 12 sequential co-editing turns expressed strictly through `naksa_diagram_edit` MCP schema
 * fields (no out-of-band coordinate helper functions).
 */
export const TURN_SPECS_12 = [
  {
    turn: 1,
    desc: 'Add Redis idempotency cache in Payments tier',
    ops: [
      {
        op: 'addNode',
        id: 'pay_cb_cache',
        label: 'Idempotency Cache',
        subtitle: 'Redis 7',
        shape: 'database',
        parentId: 'b_pay',
        color: 'emerald',
        anchorNear: { nodeId: 'payment_gw' },
      },
      { op: 'connect', from: 'payment_gw', to: 'pay_cb_cache', label: 'Dedup Key' },
      { op: 'connect', from: 'checkout_svc', to: 'pay_cb_cache', label: 'Check Lock', dash: 'dashed' },
    ],
  },
  {
    turn: 2,
    desc: 'Route Stripe webhook through Envoy mTLS & update Payment Router subtitle',
    ops: [
      { op: 'disconnect', from: 'stripe_ext', to: 'payment_gw' },
      { op: 'connect', from: 'stripe_ext', to: 'envoy_gw', label: 'Signed Webhook mTLS', dash: 'dashed' },
      { op: 'updateNode', id: 'payment_gw', subtitle: 'Go / PCI-DSS v4 HSM' },
    ],
  },
  {
    turn: 3,
    desc: 'Insert online Fraud Feature Store between Fraud ML and ClickHouse',
    ops: [
      {
        op: 'addNode',
        id: 'fraud_feat_db',
        label: 'Fraud Feature KV',
        subtitle: 'Aerospike',
        shape: 'database',
        parentId: 'b_pay',
        color: 'emerald',
        anchorNear: { nodeId: 'fraud_svc' },
      },
      { op: 'connect', from: 'fraud_svc', to: 'fraud_feat_db', label: 'Sub-ms Features' },
      { op: 'connect', from: 'clickhouse', to: 'fraud_feat_db', label: 'Hourly Rollup', dash: 'dashed' },
    ],
  },
  {
    turn: 4,
    desc: 'Add Chargeback Dispute Worker on Kafka Event Bus',
    ops: [
      {
        op: 'addNode',
        id: 'dispute_wrk',
        label: 'Dispute Resolver',
        subtitle: 'Go Worker',
        shape: 'c4_container',
        parentId: 'b_async',
        color: 'indigo',
        anchorNear: { nodeId: 'invoice_wrk' },
      },
      { op: 'connect', from: 'kafka_bus', to: 'dispute_wrk', label: 'ChargebackEvt', dash: 'dashed' },
      { op: 'connect', from: 'dispute_wrk', to: 'dlq_q', label: 'Failed Dispute', dash: 'dashed' },
    ],
  },
  {
    turn: 5,
    desc: 'Add WORM Compliance Audit Stream from Auth & Ledger',
    ops: [
      {
        op: 'addNode',
        id: 'audit_worm',
        label: 'WORM Audit Log',
        subtitle: 'S3 Object Lock',
        shape: 'sw_queue',
        parentId: 'b_data',
        color: 'amber',
        anchorNear: { nodeId: 's3_archive' },
      },
      { op: 'connect', from: 'auth_svc', to: 'audit_worm', label: 'Auth Trail', dash: 'dashed' },
      { op: 'connect', from: 'ledger_svc', to: 'audit_worm', label: 'Ledger Seal', dash: 'dashed' },
    ],
  },
  {
    turn: 6,
    desc: 'Extract Tax Calculation Service from Checkout & Pricing',
    ops: [
      {
        op: 'addNode',
        id: 'tax_svc',
        label: 'Global Tax Engine',
        subtitle: 'Rust / gRPC',
        shape: 'c4_container',
        parentId: 'b_core',
        color: 'blue',
        anchorNear: { nodeId: 'pricing_svc' },
      },
      { op: 'connect', from: 'checkout_svc', to: 'tax_svc', label: 'Compute VAT/GST' },
      { op: 'connect', from: 'pricing_svc', to: 'tax_svc', label: 'Jurisdiction Rules' },
    ],
  },
  {
    turn: 7,
    desc: 'Add Edge KV Catalog Cache behind Cloudflare WAF',
    ops: [
      {
        op: 'addNode',
        id: 'edge_kv',
        label: 'Edge Product KV',
        subtitle: 'Workers KV',
        shape: 'database',
        parentId: 'b_edge',
        color: 'emerald',
        anchorNear: { nodeId: 'cf_waf' },
      },
      { op: 'connect', from: 'cf_waf', to: 'edge_kv', label: 'Cache Hit' },
      { op: 'connect', from: 'catalog_svc', to: 'edge_kv', label: 'Purge / Warm', dash: 'dashed' },
    ],
  },
  {
    turn: 8,
    desc: 'Replace direct Search DB polling with Kafka CDC event stream',
    ops: [
      { op: 'disconnect', from: 'search_svc', to: 'pg_replica' },
      { op: 'connect', from: 'kafka_bus', to: 'search_svc', label: 'Debezium CDC', dash: 'dashed' },
    ],
  },
  {
    turn: 9,
    desc: 'Introduce Cloud KMS Envelope Encryption Vault',
    ops: [
      {
        op: 'addNode',
        id: 'kms_vault',
        label: 'Cloud KMS & HSM',
        subtitle: 'FIPS 140-3',
        shape: 'c4_container',
        parentId: 'b_edge',
        color: 'violet',
        anchorNear: { nodeId: 'auth_svc' },
      },
      { op: 'connect', from: 'auth_svc', to: 'kms_vault', label: 'JWKS Sign' },
      { op: 'connect', from: 'invoice_wrk', to: 'kms_vault', label: 'PAdES Cert' },
    ],
  },
  {
    turn: 10,
    desc: 'Add Synthetic Canary Probe monitoring Edge & OTel',
    ops: [
      {
        op: 'addNode',
        id: 'canary_probe',
        label: 'Synthetic Canary',
        subtitle: 'k6 / Blackbox',
        shape: 'c4_container',
        color: 'teal',
        anchorNear: { nodeId: 'web_client' },
      },
      { op: 'connect', from: 'canary_probe', to: 'cf_waf', label: 'HTTPS Probe' },
      { op: 'connect', from: 'canary_probe', to: 'otel_col', label: 'Probe Metrics', dash: 'dashed' },
    ],
  },
  {
    turn: 11,
    desc: 'Consolidate B2B direct partner webhook node into Envoy mTLS',
    ops: [
      { op: 'updateNode', id: 'envoy_gw', label: 'Envoy Mesh & B2B Ingress' },
      { op: 'removeNode', id: 'partner_api' },
    ],
  },
  {
    turn: 12,
    desc: 'Add T+1 Settlement Batch Reconciler connecting Acquirer, Ledger & S3',
    ops: [
      {
        op: 'addNode',
        id: 'settle_wrk',
        label: 'Settlement Reconciler',
        subtitle: 'Rust Batch',
        shape: 'c4_container',
        parentId: 'b_data',
        color: 'indigo',
        anchorNear: { nodeId: 'pg_ledger' },
      },
      { op: 'connect', from: 'stripe_ext', to: 'settle_wrk', label: 'HTTPS Payout CSV', dash: 'dashed' },
      { op: 'connect', from: 'settle_wrk', to: 'pg_ledger', label: 'Verify Balance' },
      { op: 'connect', from: 'settle_wrk', to: 's3_archive', label: 'Recon Report' },
    ],
  },
];

export function buildSyntheticTopology(kind) {
  const nodes = [];
  const edges = [];
  const mkNode = (id, label, shape = 'c4_container', parentId = undefined) => ({
    id,
    kind: 'diagram_node',
    shape,
    label,
    color: shape === 'database' ? 'emerald' : 'blue',
    x: 0,
    y: 0,
    w: 180,
    h: 68,
    ...(parentId ? { parentId } : {}),
  });
  const mkEdge = (id, fromId, toId, label = 'gRPC', dash = 'solid') => ({
    id,
    kind: 'connector',
    fromId,
    toId,
    fromPort: 'auto',
    toPort: 'auto',
    label,
    routing: 'ortho',
    dash,
    width: 1.75,
    startMarker: 'none',
    endMarker: 'arrow',
  });

  if (kind === 'star_hub_24') {
    nodes.push(mkNode('hub', 'Central Event Mesh', 'sw_queue'));
    for (let i = 1; i <= 23; i++) {
      nodes.push(mkNode(`s${i}`, `Microservice ${i}`, i % 5 === 0 ? 'database' : 'c4_container'));
      edges.push(
        mkEdge(
          `eh${i}`,
          i <= 12 ? `s${i}` : 'hub',
          i <= 12 ? 'hub' : `s${i}`,
          i <= 12 ? 'Publish' : 'Consume',
          'dashed',
        ),
      );
      if (i > 1 && i % 3 === 0) edges.push(mkEdge(`er${i}`, `s${i - 1}`, `s${i}`, 'Sync RPC'));
    }
  } else if (kind === 'cyclic_mesh_28') {
    for (let i = 0; i < 28; i++) {
      nodes.push(mkNode(`c${i}`, `Domain Svc ${i + 1}`, i >= 21 ? 'database' : 'c4_container'));
    }
    let eid = 1;
    for (let t = 0; t < 3; t++) {
      for (let j = 0; j < 7; j++) {
        edges.push(mkEdge(`ce${eid++}`, `c${t * 7 + j}`, `c${(t + 1) * 7 + j}`, 'Call'));
        edges.push(
          mkEdge(`ce${eid++}`, `c${t * 7 + j}`, `c${(t + 1) * 7 + ((j + 2) % 7)}`, 'Async', 'dashed'),
        );
      }
    }
    for (let j = 0; j < 6; j++) {
      edges.push(mkEdge(`cf${j}`, `c${14 + j}`, `c${j}`, 'Retry / Callback', 'dashed'));
    }
  } else if (kind === 'fintech_40') {
    const vpcs = ['vpc_dmz', 'vpc_app', 'vpc_risk', 'vpc_data'];
    vpcs.forEach((v, idx) =>
      nodes.push({
        id: v,
        kind: 'diagram_node',
        shape: 'frame',
        label: `VPC Zone ${idx + 1}`,
        color: 'neutral',
        x: 0,
        y: 0,
        w: 400,
        h: 300,
      }),
    );
    for (let i = 0; i < 40; i++) {
      const v = vpcs[Math.floor(i / 10)];
      nodes.push(mkNode(`f${i}`, `FinTech Node ${i + 1}`, i >= 30 ? 'database' : 'c4_container', v));
    }
    let eid = 1;
    for (let i = 0; i < 30; i++) {
      edges.push(mkEdge(`fe${eid++}`, `f${i}`, `f${i + 10}`, 'mTLS'));
      if (i % 2 === 0) {
        edges.push(mkEdge(`fe${eid++}`, `f${i}`, `f${Math.min(39, i + 11)}`, 'Event', 'dashed'));
      }
    }
  } else if (kind === 'platform_60') {
    for (let i = 0; i < 60; i++) {
      nodes.push(mkNode(`p${i}`, `Platform Svc ${i + 1}`, i >= 48 ? 'database' : 'c4_container'));
    }
    let eid = 1;
    for (let i = 0; i < 48; i++) {
      edges.push(mkEdge(`pe${eid++}`, `p${i}`, `p${i + 12}`, 'RPC'));
      if (i % 3 === 0) {
        edges.push(mkEdge(`pe${eid++}`, `p${i}`, `p${Math.min(59, i + 13)}`, 'Stream', 'dashed'));
      }
    }
  }

  return {
    diagramNodes: nodes,
    connectors: edges,
    strokes: [],
    stickies: [],
    boxes: [],
    mediaItems: [],
  };
}

/**
 * Balanced 36-case Defect & Negative-Control Suite:
 * 18 implanted positive cases + 18 defect-free / near-miss negative controls across all 6 categories.
 */
export function buildBalancedDefectCases(baseModel, baseSnapshot) {
  const cases = [];
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // Category 1:LAYOUT_NODE_OVERLAP (3 positives + 3 near-miss non-overlapping negatives 2-6 px apart)
  for (let k = 0; k < 3; k++) {
    const snap = clone(baseSnapshot);
    const leaves = snap.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
    leaves[k * 3 + 1].x = leaves[k * 3].x + 20;
    leaves[k * 3 + 1].y = leaves[k * 3].y + 15;
    cases.push({
      id: `overlap_pos_${k + 1}`,
      category: 'AABB Node Overlap',
      ruleId: 'LAYOUT_NODE_OVERLAP',
      kind: 'lint',
      expectedPositive: true,
      snapshot: snap,
      model: baseModel,
    });
  }
  for (let k = 0; k < 3; k++) {
    const snap = clone(baseSnapshot);
    const leaves = snap.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
    // Place an auxiliary non-overlapping node separated by (2 + 2*k) px clearance outside max frontier
    const maxX = Math.max(...snap.diagramNodes.map((n) => n.x + n.w));
    const ref = leaves[k];
    snap.diagramNodes.push({
      id: `adj_safe_${k}`,
      kind: 'diagram_node',
      shape: 'c4_container',
      label: `Adjacent Safe ${k}`,
      x: maxX + 2 + k * 2,
      y: ref.y,
      w: 170,
      h: 64,
    });
    snap.connectors.push({
      id: `adj_e_${k}`,
      kind: 'connector',
      fromId: ref.id,
      toId: `adj_safe_${k}`,
      label: 'HTTPS',
      routing: 'ortho',
      dash: 'solid',
    });
    cases.push({
      id: `overlap_neg_${k + 1}`,
      category: 'AABB Node Overlap',
      ruleId: 'LAYOUT_NODE_OVERLAP',
      kind: 'lint',
      expectedPositive: false,
      snapshot: snap,
      model: baseModel,
    });
  }

  // Category 2: GRAPH_CIRCULAR_DEPENDENCY (3 directed cycle positives + 3 multi-path DAG diamond negatives)
  const cyclePairs = [
    ['pg_replica', 'envoy_gw'],
    ['ledger_svc', 'checkout_svc'],
    ['fulfill_wrk', 'order_orch'],
  ];
  const dagForwardPairs = [
    ['web_client', 'envoy_gw'],
    ['envoy_gw', 'pricing_svc'],
    ['checkout_svc', 'pg_orders'],
  ];
  for (let k = 0; k < 3; k++) {
    const snap = clone(baseSnapshot);
    snap.connectors.push({
      id: `cyc_pos_${k}`,
      kind: 'connector',
      fromId: cyclePairs[k][0],
      toId: cyclePairs[k][1],
      label: 'Sync Loop',
      routing: 'ortho',
      dash: 'solid',
    });
    cases.push({
      id: `cycle_pos_${k + 1}`,
      category: 'Directed Cycle (3-Color DFS)',
      ruleId: 'GRAPH_CIRCULAR_DEPENDENCY',
      kind: 'lint',
      expectedPositive: true,
      snapshot: snap,
      model: baseModel,
    });
  }
  for (let k = 0; k < 3; k++) {
    const snap = clone(baseSnapshot);
    // Note: stripe_ext <-> payment_gw in baseModel has e27 + e28 (a 2-cycle!). Remove e28 for clean DAG negative control.
    snap.connectors = snap.connectors.filter((c) => c.id !== 'e28');
    snap.connectors.push({
      id: `dag_neg_${k}`,
      kind: 'connector',
      fromId: dagForwardPairs[k][0],
      toId: dagForwardPairs[k][1],
      label: 'Forward Shortcut',
      routing: 'ortho',
      dash: 'solid',
    });
    cases.push({
      id: `cycle_neg_${k + 1}`,
      category: 'Directed Cycle (3-Color DFS)',
      ruleId: 'GRAPH_CIRCULAR_DEPENDENCY',
      kind: 'lint',
      expectedPositive: false,
      snapshot: snap,
      model: baseModel,
    });
  }

  // Category 3: GRAPH_ORPHAN_NODE (3 deg-0 positives + 3 deg-1 wired leaf negatives)
  for (let k = 0; k < 3; k++) {
    const snap = clone(baseSnapshot);
    snap.diagramNodes.push({
      id: `orph_${k}`,
      kind: 'diagram_node',
      shape: 'c4_container',
      label: `Unwired Svc ${k}`,
      x: 80 + k * 240,
      y: -240,
      w: 170,
      h: 64,
    });
    cases.push({
      id: `orphan_pos_${k + 1}`,
      category: 'Disconnected Orphan (deg=0)',
      ruleId: 'GRAPH_ORPHAN_NODE',
      kind: 'lint',
      expectedPositive: true,
      snapshot: snap,
      model: baseModel,
    });
  }
  for (let k = 0; k < 3; k++) {
    const snap = clone(baseSnapshot);
    snap.diagramNodes.push({
      id: `wired_leaf_${k}`,
      kind: 'diagram_node',
      shape: 'c4_container',
      label: `Wired Edge Svc ${k}`,
      x: 80 + k * 240,
      y: -240,
      w: 170,
      h: 64,
    });
    snap.connectors.push({
      id: `wired_e_${k}`,
      kind: 'connector',
      fromId: 'envoy_gw',
      toId: `wired_leaf_${k}`,
      label: 'HTTPS',
      routing: 'ortho',
      dash: 'solid',
    });
    cases.push({
      id: `orphan_neg_${k + 1}`,
      category: 'Disconnected Orphan (deg=0)',
      ruleId: 'GRAPH_ORPHAN_NODE',
      kind: 'lint',
      expectedPositive: false,
      snapshot: snap,
      model: baseModel,
    });
  }

  // Category 4: STRIDE_DIRECT_DB_ACCESS (3 direct external->DB positives + 3 gateway/service->DB negatives)
  const dbTargets = ['pg_orders', 'pg_ledger', 'redis_sess'];
  const internalCallers = ['order_orch', 'ledger_svc', 'auth_svc'];
  for (let k = 0; k < 3; k++) {
    const mdl = clone(baseModel);
    mdl.relationships.push({
      id: `stride_db_pos_${k}`,
      fromId: 'web_client',
      toId: dbTargets[k],
      kind: 'reads',
      protocol: 'TLS/SQL',
      label: 'Direct SQL',
    });
    cases.push({
      id: `stride_db_pos_${k + 1}`,
      category: 'Direct External-to-DB Rule',
      ruleId: 'STRIDE_DIRECT_DB_ACCESS',
      kind: 'lint',
      expectedPositive: true,
      snapshot: baseSnapshot,
      model: mdl,
    });
  }
  for (let k = 0; k < 3; k++) {
    const mdl = clone(baseModel);
    mdl.relationships.push({
      id: `stride_db_neg_${k}`,
      fromId: internalCallers[k],
      toId: dbTargets[k],
      kind: 'reads',
      protocol: 'TLS/SQL',
      label: 'Mediated SQL',
    });
    cases.push({
      id: `stride_db_neg_${k + 1}`,
      category: 'Direct External-to-DB Rule',
      ruleId: 'STRIDE_DIRECT_DB_ACCESS',
      kind: 'lint',
      expectedPositive: false,
      snapshot: baseSnapshot,
      model: mdl,
    });
  }

  // Category 5: STRIDE_UNENCRYPTED_EXTERNAL (3 cross-boundary plain HTTP positives + 3 HTTPS/mTLS/same-VPC negatives)
  const crossPairs = [
    ['web_client', 'cf_waf'],
    ['envoy_gw', 'checkout_svc'],
    ['payment_gw', 'stripe_ext'],
  ];
  const safeProtoSpecs = [
    { fromId: 'web_client', toId: 'cf_waf', protocol: 'HTTPS TLS 1.3', label: 'HTTPS' },
    { fromId: 'envoy_gw', toId: 'checkout_svc', protocol: 'HTTP/2 over mTLS', label: 'gRPC mTLS' },
    // Same-VPC internal HTTP (both catalog_svc and pricing_svc reside in b_core) -> crossesBoundary is false
    { fromId: 'catalog_svc', toId: 'pricing_svc', protocol: 'http://internal', label: 'Intra-VPC HTTP' },
  ];
  for (let k = 0; k < 3; k++) {
    const mdl = clone(baseModel);
    mdl.relationships.push({
      id: `stride_http_pos_${k}`,
      fromId: crossPairs[k][0],
      toId: crossPairs[k][1],
      kind: 'calls_sync',
      protocol: 'http://',
      label: 'Plain HTTP',
    });
    cases.push({
      id: `stride_http_pos_${k + 1}`,
      category: 'Cross-Boundary Plain HTTP Rule',
      ruleId: 'STRIDE_UNENCRYPTED_EXTERNAL',
      kind: 'lint',
      expectedPositive: true,
      snapshot: baseSnapshot,
      model: mdl,
    });
  }
  for (let k = 0; k < 3; k++) {
    const mdl = clone(baseModel);
    mdl.relationships.push({
      id: `stride_http_neg_${k}`,
      ...safeProtoSpecs[k],
      kind: 'calls_sync',
    });
    cases.push({
      id: `stride_http_neg_${k + 1}`,
      category: 'Cross-Boundary Plain HTTP Rule',
      ruleId: 'STRIDE_UNENCRYPTED_EXTERNAL',
      kind: 'lint',
      expectedPositive: false,
      snapshot: baseSnapshot,
      model: mdl,
    });
  }

  // Category 6: Outage SPOF Reachability (3 sync SPOF positives + 3 async/leaf non-SPOF negatives)
  const spofPosTargets = ['inventory_svc', 'pricing_svc', 'envoy_gw'];
  const spofNegTargets = ['otel_col', 'dlq_q', 's3_archive'];
  for (let k = 0; k < 3; k++) {
    cases.push({
      id: `spof_pos_${k + 1}`,
      category: 'Sync SPOF vs. Async Sink',
      ruleId: 'OUTAGE_SPOF',
      kind: 'outage',
      targetNodeId: spofPosTargets[k],
      expectedPositive: true,
      snapshot: baseSnapshot,
      model: baseModel,
    });
  }
  for (let k = 0; k < 3; k++) {
    cases.push({
      id: `spof_neg_${k + 1}`,
      category: 'Sync SPOF vs. Async Sink',
      ruleId: 'OUTAGE_SPOF',
      kind: 'outage',
      targetNodeId: spofNegTargets[k],
      expectedPositive: false,
      snapshot: baseSnapshot,
      model: baseModel,
    });
  }

  return cases;
}

export const POLYGLOT_REPO_FIXTURES = {
  v1: {
    'docker-compose.yml': `version: "3.9"
services:
  api-gateway:
    image: envoyproxy/envoy:v1.31
    depends_on:
      - auth-service
      - checkout-service
      - legacy-fraud-worker
  auth-service:
    image: naksa/auth:1.0
    depends_on:
      - session-redis
  checkout-service:
    image: naksa/checkout:1.0
    depends_on:
      - orders-postgres
      - event-kafka
  legacy-fraud-worker:
    image: naksa/legacy-fraud:0.9
    depends_on:
      - orders-postgres
  session-redis:
    image: redis:7-alpine
  orders-postgres:
    image: postgres:16
  event-kafka:
    image: bitnami/kafka:3.7
`,
    'k8s/payments.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ledger-service
  namespace: payments
spec:
  template:
    spec:
      containers:
        - name: ledger
          image: naksa/ledger:1.2
          env:
            - name: DATABASE_URL
              value: postgresql://ledger-db:5432/ledger
            - name: KAFKA_BROKERS
              value: event-kafka:9092
---
apiVersion: v1
kind: Service
metadata:
  name: ledger-db
  namespace: payments
spec:
  ports:
    - port: 5432
`,
    'infra/main.tf': `resource "aws_s3_bucket" "invoice_vault" {
  bucket = "naksa-prod-invoice-vault"
}
resource "aws_sqs_queue" "settlement_dlq" {
  name = "settlement-dlq"
}
`,
  },
  v2DockerCompose: `version: "3.9"
services:
  api-gateway:
    image: envoyproxy/envoy:v1.31
    depends_on:
      - auth-service
      - checkout-service
  auth-service:
    image: naksa/auth:1.0
    depends_on:
      - session-redis
  checkout-service:
    image: naksa/checkout:2.0
    depends_on:
      - orders-postgres
      - event-kafka
      - risk-ml-engine
  risk-ml-engine:
    image: naksa/risk-ml:2.0
    depends_on:
      - audit-clickhouse
      - session-redis
  audit-clickhouse:
    image: clickhouse/clickhouse-server:24.8
  session-redis:
    image: redis:7-alpine
  orders-postgres:
    image: postgres:16
  event-kafka:
    image: bitnami/kafka:3.7
`,
};

/**
 * Generates `count` seeded sequential insertions without explicit (x, y) or hand-picked offsets
 * to test layout degradation, bounding-box growth, and overlap behavior after many insertions.
 */
export function buildInsertionStressSequence(seed = DEFAULT_BENCHMARK_SEED, count = 24) {
  const rng = createMulberry32(seed);
  const candidateParents = [
    { parentId: 'b_edge', peers: ['cf_waf', 'envoy_gw', 'auth_svc', 'redis_sess'] },
    { parentId: 'b_core', peers: ['catalog_svc', 'search_svc', 'pricing_svc', 'cart_svc', 'inventory_svc', 'order_orch'] },
    { parentId: 'b_pay', peers: ['checkout_svc', 'fraud_svc', 'payment_gw', 'ledger_svc'] },
    { parentId: 'b_async', peers: ['kafka_bus', 'fulfill_wrk', 'notify_wrk', 'invoice_wrk', 'dlq_q'] },
    { parentId: 'b_data', peers: ['pg_orders', 'pg_replica', 'pg_ledger', 'clickhouse', 's3_archive', 'otel_col'] },
  ];
  const shapes = ['c4_container', 'database', 'sw_queue'];
  const steps = [];

  for (let i = 1; i <= count; i++) {
    const tier = candidateParents[Math.floor(rng() * candidateParents.length)];
    const peerA = tier.peers[Math.floor(rng() * tier.peers.length)];
    const otherTier = candidateParents[Math.floor(rng() * candidateParents.length)];
    const peerB = otherTier.peers[Math.floor(rng() * otherTier.peers.length)];
    const shape = shapes[Math.floor(rng() * shapes.length)];
    const id = `stress_svc_${i}`;
    steps.push({
      step: i,
      ops: [
        {
          op: 'addNode',
          id,
          label: `Inserted Svc ${i}`,
          subtitle: `Auto-${shape}`,
          shape,
          parentId: tier.parentId,
        },
        { op: 'connect', from: peerA, to: id, label: 'gRPC' },
        ...(peerB !== peerA
          ? [{ op: 'connect', from: id, to: peerB, label: 'Event', dash: 'dashed' }]
          : []),
      ],
    });
  }
  return steps;
}

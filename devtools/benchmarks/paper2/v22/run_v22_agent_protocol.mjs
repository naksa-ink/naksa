// v2.2.0 agent-protocol payload benchmark (deterministic, zero model calls).
//
// Measures, for ONE scripted 6-turn architecture-evolution scenario authored by the paper author:
//   (1) tool-schema payload (bytes + raw text) for the full and --profile core MCP tool lists,
//   (2) the exact text an agent must emit on each turn under five edit encodings:
//       naksa patch Micro-DSL, naksa JSON BoardOps, Mermaid unified diff, D2 unified diff,
//       full Mermaid regeneration, full D2 regeneration,
//   (3) the raw MCP tool responses returned by naksa-mcp for the patch and JSON-op paths.
// Raw strings are written to results/v22/raw_agent_protocol.json; tokenization happens in analyze_v22.py.
//
// Caveats (also stated in the paper): the scenario and every edit are written by the author; unified
// diffs are produced by `git diff --no-index -U1` and only the hunks (no file headers) are counted, which
// favours the diff baselines; Mermaid/D2 have no standard MCP edit tool, so the wrapper
// {"path": ..., "diff"|"source": ...} is a hypothetical minimal envelope.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEVTOOLS = path.resolve(HERE, '../../..');
const OUT = path.join(HERE, '../results/v22/raw_agent_protocol.json');
const CLI = path.join(DEVTOOLS, 'publish/naksa-mcp/dist/cli.cjs');
const sdk = (p) => import(pathToFileURL(path.join(DEVTOOLS, 'node_modules/@modelcontextprotocol/sdk/dist/esm', p)).href);
const { Client } = await sdk('client/index.js');
const { StdioClientTransport } = await sdk('client/stdio.js');

const SEED_MMD = [
  'flowchart LR',
  '  subgraph edge[Edge Tier]',
  '    cdn[Cloudflare CDN] --> waf[Edge WAF]',
  '    waf --> gw[API Gateway]',
  '  end',
  '  subgraph core[Core Services]',
  '    auth[Auth Service]',
  '    orders[Orders API]',
  '    catalog[Catalog API]',
  '    cart[Cart API]',
  '    pay[Payment API]',
  '  end',
  '  subgraph data[Data Tier]',
  '    pg_orders[(Orders Postgres)]',
  '    pg_users[(Users Postgres)]',
  '    redis_cart[(Cart Redis)]',
  '    kafka[[Kafka Event Bus]]',
  '  end',
  '  gw --> auth',
  '  gw --> orders',
  '  gw --> catalog',
  '  gw --> cart',
  '  orders --> pay',
  '  orders --> pg_orders',
  '  orders --> kafka',
  '  auth --> pg_users',
  '  cart --> redis_cart',
];

const SEED_D2 = [
  'edge: Edge Tier {',
  '  cdn: Cloudflare CDN',
  '  waf: Edge WAF',
  '  gw: API Gateway',
  '  cdn -> waf',
  '  waf -> gw',
  '}',
  'core: Core Services {',
  '  auth: Auth Service',
  '  orders: Orders API',
  '  catalog: Catalog API',
  '  cart: Cart API',
  '  pay: Payment API',
  '}',
  'data: Data Tier {',
  '  pg_orders: Orders Postgres {shape: cylinder}',
  '  pg_users: Users Postgres {shape: cylinder}',
  '  redis_cart: Cart Redis {shape: cylinder}',
  '  kafka: Kafka Event Bus {shape: queue}',
  '}',
  'edge.gw -> core.auth',
  'edge.gw -> core.orders',
  'edge.gw -> core.catalog',
  'edge.gw -> core.cart',
  'core.orders -> core.pay',
  'core.orders -> data.pg_orders',
  'core.orders -> data.kafka',
  'core.auth -> data.pg_users',
  'core.cart -> data.redis_cart',
];

const insertAfter = (lines, needle, add) => {
  const i = lines.findIndex((l) => l.includes(needle));
  if (i < 0) throw new Error(`needle not found: ${needle}`);
  lines.splice(i + 1, 0, ...add);
};
const replaceLine = (lines, needle, repl) => {
  const i = lines.findIndex((l) => l.includes(needle));
  if (i < 0) throw new Error(`needle not found: ${needle}`);
  lines[i] = repl;
};

// Each turn mutates both textual representations equivalently.
const turnsText = [
  (m, d) => {
    insertAfter(m, 'redis_cart[(Cart Redis)]', ['    redis_auth[(Auth Token Cache)]']);
    m.push('  auth -.->|Session Lookup| redis_auth');
    insertAfter(d, 'redis_cart: Cart Redis', ['  redis_auth: Auth Token Cache {shape: cylinder}']);
    d.push('core.auth -> data.redis_auth: Session Lookup {style.stroke-dash: 3}');
  },
  (m, d) => {
    insertAfter(m, 'pay[Payment API]', ['    fraud[Fraud Scoring Engine]']);
    m.push('  orders -->|Risk Check| fraud', '  fraud -.->|Fraud Signal| kafka');
    insertAfter(d, '  pay: Payment API', ['  fraud: Fraud Scoring Engine']);
    d.push('core.orders -> core.fraud: Risk Check', 'core.fraud -> data.kafka: Fraud Signal {style.stroke-dash: 3}');
  },
  (m, d) => {
    insertAfter(m, 'fraud[Fraud Scoring Engine]', ['    notify[Notification Worker]']);
    m.push('  ses[AWS SES]', '  kafka -.->|OrderPlaced| notify', '  notify -->|HTTPS Email| ses');
    insertAfter(d, '  fraud: Fraud Scoring Engine', ['  notify: Notification Worker']);
    d.push('ses: AWS SES {shape: cloud}', 'data.kafka -> core.notify: OrderPlaced {style.stroke-dash: 3}', 'core.notify -> ses: HTTPS Email');
  },
  (m, d) => {
    replaceLine(m, 'waf --> gw[API Gateway]', '    waf --> gw[Envoy API Gateway<br/>mTLS 1.3]');
    replaceLine(m, 'orders[Orders API]', '    orders[Orders Saga API<br/>Go 1.24]');
    replaceLine(d, '  gw: API Gateway', '  gw: "Envoy API Gateway\\nmTLS 1.3"');
    replaceLine(d, '  orders: Orders API', '  orders: "Orders Saga API\\nGo 1.24"');
  },
  (m, d) => {
    insertAfter(m, 'redis_auth[(Auth Token Cache)]', ['    clickhouse[(Analytics OLAP)]']);
    m.push('  kafka -.->|CDC Stream| clickhouse');
    insertAfter(d, '  redis_auth: Auth Token Cache', ['  clickhouse: Analytics OLAP {shape: cylinder}']);
    d.push('data.kafka -> data.clickhouse: CDC Stream {style.stroke-dash: 3}');
  },
  (m, d) => {
    m.push('  otel[otel-collector<br/>Observability]', '  gw -.->|OTLP| otel', '  orders -.->|OTLP| otel', '  pay -.->|OTLP| otel');
    d.push(
      'otel: "otel-collector\\nObservability"',
      'edge.gw -> otel: OTLP {style.stroke-dash: 3}',
      'core.orders -> otel: OTLP {style.stroke-dash: 3}',
      'core.pay -> otel: OTLP {style.stroke-dash: 3}',
    );
  },
];

const PATCH_TURNS = [
  '+ [db] redis_auth: Auth Token Cache @data ~near(pg_users, 0, 120)\nauth ~> redis_auth: Session Lookup',
  '+ [service] fraud: Fraud Scoring Engine @core\norders -> fraud: Risk Check\nfraud ~> kafka: Fraud Signal',
  '+ [service] notify: Notification Worker @core\nkafka ~> notify: OrderPlaced\n+ [cloud] ses: AWS SES\nnotify -> ses: HTTPS Email',
  '~ gw: Envoy API Gateway (mTLS 1.3)\n~ orders: Orders Saga API (Go 1.24)',
  '+ [db] clickhouse: Analytics OLAP @data\nkafka ~> clickhouse: CDC Stream',
  '+ otel: otel-collector (Observability)\ngw ~> otel: OTLP\norders ~> otel: OTLP\npay ~> otel: OTLP',
];

const JSON_OPS_TURNS = [
  [
    { op: 'addNode', id: 'redis_auth', label: 'Auth Token Cache', shape: 'database', parentId: 'data', anchorNear: { nodeId: 'pg_users', dx: 0, dy: 120 } },
    { op: 'connect', from: 'auth', to: 'redis_auth', label: 'Session Lookup', dash: 'dashed' },
  ],
  [
    { op: 'addNode', id: 'fraud', label: 'Fraud Scoring Engine', shape: 'c4_container', parentId: 'core' },
    { op: 'connect', from: 'orders', to: 'fraud', label: 'Risk Check' },
    { op: 'connect', from: 'fraud', to: 'kafka', label: 'Fraud Signal', dash: 'dashed' },
  ],
  [
    { op: 'addNode', id: 'notify', label: 'Notification Worker', shape: 'c4_container', parentId: 'core' },
    { op: 'connect', from: 'kafka', to: 'notify', label: 'OrderPlaced', dash: 'dashed' },
    { op: 'addNode', id: 'ses', label: 'AWS SES', shape: 'sw_cloud' },
    { op: 'connect', from: 'notify', to: 'ses', label: 'HTTPS Email' },
  ],
  [
    { op: 'updateNode', id: 'gw', label: 'Envoy API Gateway', subtitle: 'mTLS 1.3' },
    { op: 'updateNode', id: 'orders', label: 'Orders Saga API', subtitle: 'Go 1.24' },
  ],
  [
    { op: 'addNode', id: 'clickhouse', label: 'Analytics OLAP', shape: 'database', parentId: 'data' },
    { op: 'connect', from: 'kafka', to: 'clickhouse', label: 'CDC Stream', dash: 'dashed' },
  ],
  [
    { op: 'addNode', id: 'otel', label: 'otel-collector', subtitle: 'Observability', shape: 'c4_container' },
    { op: 'connect', from: 'gw', to: 'otel', label: 'OTLP', dash: 'dashed' },
    { op: 'connect', from: 'orders', to: 'otel', label: 'OTLP', dash: 'dashed' },
    { op: 'connect', from: 'pay', to: 'otel', label: 'OTLP', dash: 'dashed' },
  ],
];

function gitDiffHunks(before, after, ext) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-v22-'));
  const a = path.join(tmp, `a.${ext}`);
  const b = path.join(tmp, `b.${ext}`);
  fs.writeFileSync(a, before.join('\n') + '\n');
  fs.writeFileSync(b, after.join('\n') + '\n');
  let out = '';
  try {
    execFileSync('git', ['diff', '--no-index', '--no-color', '-U1', a, b], { stdio: 'pipe' });
  } catch (e) {
    out = e.stdout.toString(); // git diff exits 1 when files differ
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  const at = out.indexOf('@@');
  return at >= 0 ? out.slice(at).trimEnd() : '';
}

const raw = {
  manifest: {
    generatedBy: 'benchmarks/paper2/v22/run_v22_agent_protocol.mjs',
    scenario: '6-turn enterprise commerce architecture evolution (author-written)',
    node: process.version,
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model,
    ramGiB: Number((os.totalmem() / 2 ** 30).toFixed(1)),
    model_calls: 0,
  },
  schemas: {},
  turns: [],
  responses: { patch: [], jsonOps: [] },
};

async function withClient(extra, fn) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI, ...extra],
    cwd: os.tmpdir(),
    env: { ...process.env, NAKSA_ROOT: '' },
  });
  const client = new Client({ name: 'v22-protocol-bench', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-v22-agent-'));
const seedPatch = path.join(work, 'patch.naksa');
const seedOps = path.join(work, 'ops.naksa');

await withClient([], async (c) => {
  const tools = (await c.listTools()).tools;
  raw.schemas.full = { toolCount: tools.length, text: JSON.stringify(tools) };
});
await withClient(['--profile', 'core'], async (c) => {
  const tools = (await c.listTools()).tools;
  raw.schemas.core = { toolCount: tools.length, text: JSON.stringify(tools) };
  for (const p of [seedPatch, seedOps]) {
    const r = await c.callTool({
      name: 'naksa_diagram_create',
      arguments: { path: p, title: 'Enterprise Commerce', mermaid: SEED_MMD.join('\n') },
    });
    if (r.isError) throw new Error(`create failed: ${r.content[0].text}`);
  }
  for (let i = 0; i < 6; i++) {
    const rp = await c.callTool({ name: 'naksa_diagram_edit', arguments: { path: seedPatch, patch: PATCH_TURNS[i] } });
    if (rp.isError) throw new Error(`patch turn ${i + 1}: ${rp.content[0].text}`);
    raw.responses.patch.push(rp.content[0].text);
    const ro = await c.callTool({ name: 'naksa_diagram_edit', arguments: { path: seedOps, ops: JSON_OPS_TURNS[i] } });
    if (ro.isError) throw new Error(`ops turn ${i + 1}: ${ro.content[0].text}`);
    raw.responses.jsonOps.push(ro.content[0].text);
  }
  // Final-state equivalence check between the two naksa edit paths (node/edge id sets).
  const a = JSON.parse(fs.readFileSync(seedPatch, 'utf8')).snapshot;
  const b = JSON.parse(fs.readFileSync(seedOps, 'utf8')).snapshot;
  const ids = (s) => s.diagramNodes.map((n) => n.id).sort().join(',');
  raw.manifest.finalNodeIdsMatch = ids(a) === ids(b);
  raw.manifest.finalNodeIds = ids(a).split(',');
  raw.manifest.finalEdgeCount = { patch: a.connectors.length, jsonOps: b.connectors.length };
});

let m = [...SEED_MMD];
let d = [...SEED_D2];
for (let i = 0; i < 6; i++) {
  const mBefore = [...m];
  const dBefore = [...d];
  turnsText[i](m, d);
  raw.turns.push({
    turn: i + 1,
    patch: JSON.stringify({ path: 'arch.naksa', patch: PATCH_TURNS[i] }),
    jsonOps: JSON.stringify({ path: 'arch.naksa', ops: JSON_OPS_TURNS[i] }),
    mermaidDiff: JSON.stringify({ path: 'arch.mmd', diff: gitDiffHunks(mBefore, m, 'mmd') }),
    d2Diff: JSON.stringify({ path: 'arch.d2', diff: gitDiffHunks(dBefore, d, 'd2') }),
    mermaidFull: JSON.stringify({ path: 'arch.mmd', source: m.join('\n') }),
    d2Full: JSON.stringify({ path: 'arch.d2', source: d.join('\n') }),
  });
}
raw.manifest.finalMermaid = m.join('\n');
raw.manifest.finalD2 = d.join('\n');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(raw, null, 2));
console.log(`wrote ${OUT}; schemas full=${raw.schemas.full.toolCount} core=${raw.schemas.core.toolCount}; finalNodeIdsMatch=${raw.manifest.finalNodeIdsMatch}`);

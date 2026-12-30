import type { BoardSnapshot, Connector, DiagramNode } from '../types.js';
import type { ArchitecturalStratum } from '../simulation/index.js';
import { classifyConnectorPlane } from '../geometry/busBundler.js';
import { resolveBuiltInTechGlyph } from '../geometry/techIcons.js';

type ConnectorPlane = ReturnType<typeof classifyConnectorPlane>;

export type CitadelArchetype =
  | 'gatehouse'
  | 'spire'
  | 'silo'
  | 'reactor'
  | 'observatory'
  | 'hall'
  | 'outpost';

/**
 * Exact 3D sculptural extrusion family derived directly from each node's 2D shape
 * (`DiagramNode.shape`) and 2D semantic tech identity (`resolveBuiltInTechGlyph`).
 */
export type CitadelModel3d =
  | 'client_browser'
  | 'client_mobile'
  | 'person_avatar'
  | 'cloud_platform'
  | 'shield_bastion'
  | 'auth_vault'
  | 'gateway_router'
  | 'db_platter'
  | 'cache_diamonds'
  | 'olap_columns'
  | 'object_vault'
  | 'queue_pipe'
  | 'saga_orchestrator'
  | 'ml_neural_core'
  | 'otel_radar'
  | 'doc_signer'
  | 'service_pod'
  | 'diamond_3d'
  | 'pill_3d'
  | 'parallelogram_3d'
  | 'hexagon_3d'
  | 'sticky_3d'
  | 'disc_3d';

export type CitadelPaletteKey =
  | 'blue'
  | 'indigo'
  | 'crimson'
  | 'violet'
  | 'emerald'
  | 'teal'
  | 'amber'
  | 'slate';

export interface CitadelDistrict {
  id: string;
  label: string;
  subtitle: string;
  palette: CitadelPaletteKey;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface CitadelBuilding {
  id: string;
  label: string;
  subtitle: string;
  shape: string;
  districtId: string | null;
  archetype: CitadelArchetype;
  model3d: CitadelModel3d;
  /** Exact 24x24 2D SVG vector glyph primitives projected in 3D isometric perspective */
  glyph: string;
  /** Micro-specialization tag for pod sub-accents ('cargo' | 'mail' | 'ledger' | '') */
  podVariant: string;
  palette: CitadelPaletteKey;
  u: number;
  v: number;
  roofZ: number;
}

export interface CitadelRoad {
  id: string;
  fromId: string;
  toId: string;
  plane: ConnectorPlane;
  waypoints: Array<{ u: number; v: number }>;
}

export interface CitadelWorldData {
  islandU0: number;
  islandV0: number;
  islandU1: number;
  islandV1: number;
  centerU: number;
  centerV: number;
  districts: CitadelDistrict[];
  buildings: CitadelBuilding[];
  roads: CitadelRoad[];
}

export function classifyCitadelModel3d(node: DiagramNode): {
  model3d: CitadelModel3d;
  archetype: CitadelArchetype;
  podVariant: string;
} {
  const sh = String(node.shape || 'process');
  const txt = `${node.label} ${node.subtitle ?? ''}`.toLowerCase();

  // 1. Direct 2D Flowchart / Geometric Primitives -> Exact 3D Geometric Extrusions
  if (sh === 'decision' || sh === 'legal_clause') {
    return { model3d: 'diamond_3d', archetype: 'spire', podVariant: '' };
  }
  if (sh === 'terminator' || sh === 'delay') {
    return { model3d: 'pill_3d', archetype: 'outpost', podVariant: '' };
  }
  if (sh === 'io_data') {
    return { model3d: 'parallelogram_3d', archetype: 'hall', podVariant: '' };
  }
  if (sh === 'preparation') {
    return { model3d: 'hexagon_3d', archetype: 'reactor', podVariant: '' };
  }
  if (sh === 'sticky' || sh === 'text') {
    return { model3d: 'sticky_3d', archetype: 'hall', podVariant: '' };
  }
  if (sh === 'circle_event' || sh === 'legal_timeline_event' || sh === 'civil_pump') {
    return { model3d: 'disc_3d', archetype: 'outpost', podVariant: '' };
  }
  if (sh === 'document' || sh === 'legal_contract' || sh === 'legal_evidence') {
    return { model3d: 'doc_signer', archetype: 'hall', podVariant: '' };
  }

  // 2. Client / Actor 2D Shapes (c4_person & external clients)
  if (sh === 'c4_person' || sh === 'legal_individual') {
    if (/\b(mobile|ios|android|phone|tablet|app)\b/.test(txt)) {
      return { model3d: 'client_mobile', archetype: 'outpost', podVariant: '' };
    }
    if (/\b(web|browser|storefront|frontend|spa|next|react|portal)\b/.test(txt)) {
      return { model3d: 'client_browser', archetype: 'outpost', podVariant: '' };
    }
    return { model3d: 'person_avatar', archetype: 'outpost', podVariant: '' };
  }

  // 3. Message Queues & Event Buses (2D horizontal cylinder sw_queue -> 3D horizontal FIFO pipeline tunnel!)
  if (
    sh === 'sw_queue' ||
    /\b(kafka|queue|event\s*bus|dlq|rabbit|rabbitmq|nats|stream|pubsub|kinesis|broker)\b/.test(txt)
  ) {
    return { model3d: 'queue_pipe', archetype: 'reactor', podVariant: '' };
  }

  // 4. Databases, Caches, Columnar OLAP & Object Vaults (2D database -> specialized 3D data structures!)
  if (
    sh === 'database' ||
    sh === 'civil_tank' ||
    sh === 'erd_entity' ||
    /\b(postgres|postgresql|mysql|sqlite|sql|redis|clickhouse|db|database|replica|s3|object\s*vault|bucket|mongo|dynamo)\b/.test(
      txt,
    )
  ) {
    if (/\b(redis|memcache|cache|session|rate\s*limit)\b/.test(txt)) {
      return { model3d: 'cache_diamonds', archetype: 'silo', podVariant: '' };
    }
    if (/\b(clickhouse|olap|analytics|bigquery|snowflake|columnar|warehouse\s*db)\b/.test(txt)) {
      return { model3d: 'olap_columns', archetype: 'silo', podVariant: '' };
    }
    if (/\b(s3|object\s*vault|blob|bucket|minio|archive|r2)\b/.test(txt)) {
      return { model3d: 'object_vault', archetype: 'silo', podVariant: '' };
    }
    return { model3d: 'db_platter', archetype: 'silo', podVariant: '' };
  }

  // 5. Security, WAF, Shields & Auth Vaults
  if (sh === 'sw_shield' || /\b(waf|cloudflare|firewall|shield|ddos|cdn)\b/.test(txt)) {
    return { model3d: 'shield_bastion', archetype: 'gatehouse', podVariant: '' };
  }
  if (/\b(auth|oauth|pkce|jwt|token|iam|rbac)\b/.test(txt) && !/\b(idp|okta|external)\b/.test(txt)) {
    return { model3d: 'auth_vault', archetype: 'gatehouse', podVariant: '' };
  }

  // 6. API Gateways, Routers & Load Balancers
  if (
    sh === 'sw_gateway' ||
    sh === 'civil_valve' ||
    /\b(gateway|envoy|router|ingress|proxy|load\s*balancer|traefik|nginx)\b/.test(txt)
  ) {
    return { model3d: 'gateway_router', archetype: 'spire', podVariant: '' };
  }

  // 7. External Cloud SaaS / Third-Party Endpoints (sw_cloud)
  if (sh === 'sw_cloud') {
    return { model3d: 'cloud_platform', archetype: 'outpost', podVariant: '' };
  }

  // 8. Specialized Domain Services (Saga, ML, OTel, PDF/Docs, Logistics, Mail, Ledger)
  if (/\b(saga|orchestrator|temporal|workflow|conductor|step\s*functions)\b/.test(txt)) {
    return { model3d: 'saga_orchestrator', archetype: 'spire', podVariant: '' };
  }
  if (/\b(fraud|ml|ai|onnx|pytorch|model|llm|inference|scoring|neural)\b/.test(txt)) {
    return { model3d: 'ml_neural_core', archetype: 'observatory', podVariant: '' };
  }
  if (/\b(otel|opentelemetry|telemetry|grafana|prometheus|observability|datadog|sentry)\b/.test(txt)) {
    return { model3d: 'otel_radar', archetype: 'observatory', podVariant: '' };
  }
  if (/\b(pdf|invoice|signer|pades|contract|doc)\b/.test(txt)) {
    return { model3d: 'doc_signer', archetype: 'hall', podVariant: '' };
  }

  let podVariant = '';
  if (/\b(warehouse|fulfill|inventory|shipping|logistics|stock)\b/.test(txt)) podVariant = 'cargo';
  else if (/\b(email|mail|push|notif|sms|alert)\b/.test(txt)) podVariant = 'mail';
  else if (/\b(checkout|ledger|billing|pay|cart|pricing)\b/.test(txt)) podVariant = 'ledger';
  else if (/\b(search|indexer|tantivy|elastic|algolia)\b/.test(txt)) podVariant = 'search';

  return { model3d: 'service_pod', archetype: 'hall', podVariant };
}

export function classifyCitadelArchetype(node: DiagramNode, isContained: boolean): CitadelArchetype {
  const res = classifyCitadelModel3d(node);
  if (!isContained && res.archetype === 'hall') return 'outpost';
  return res.archetype;
}

function inferDistrictPalette(label: string, subtitle: string, color: string | undefined, idx: number): CitadelPaletteKey {
  if (color) {
    const c = color.toLowerCase();
    if (c === 'blue' || c === 'sky' || c === 'cyan') return 'blue';
    if (c === 'indigo') return 'indigo';
    if (c === 'rose' || c === 'red' || c === 'crimson') return 'crimson';
    if (c === 'violet' || c === 'purple') return 'violet';
    if (c === 'emerald' || c === 'green') return 'emerald';
    if (c === 'teal') return 'teal';
    if (c === 'amber' || c === 'orange') return 'amber';
  }
  const txt = `${label} ${subtitle}`.toLowerCase();
  if (/\b(pay|pci|risk|fraud|ledger|billing|vault)\b/.test(txt)) return 'crimson';
  if (/\b(edge|dmz|identity|auth|gateway|ingress|cdn)\b/.test(txt)) return 'blue';
  if (/\b(event|async|kafka|mesh|queue|worker|stream)\b/.test(txt)) return 'violet';
  if (/\b(data|db|database|sql|stateful|storage|observability|analytics)\b/.test(txt)) return 'emerald';
  if (/\b(core|commerce|domain|app|service|api)\b/.test(txt)) return 'indigo';
  const cycle: CitadelPaletteKey[] = ['blue', 'indigo', 'crimson', 'violet', 'emerald', 'teal'];
  return cycle[idx % cycle.length];
}

function resolveBuildingPalette(
  node: DiagramNode,
  model3d: CitadelModel3d,
  districtPalette: CitadelPaletteKey | null,
): CitadelPaletteKey {
  const c = (node.color || '').toLowerCase();
  if (c === 'emerald' || c === 'green') return 'emerald';
  if (c === 'violet' || c === 'purple') return 'violet';
  if (c === 'rose' || c === 'red' || c === 'crimson') return 'crimson';
  if (c === 'teal') return 'teal';
  if (c === 'amber' || c === 'orange') return 'amber';
  if (c === 'indigo') return 'indigo';
  if (c === 'blue' || c === 'sky') return districtPalette === 'crimson' ? 'crimson' : (districtPalette || 'blue');

  if (model3d === 'queue_pipe') return 'violet';
  if (model3d === 'db_platter' || model3d === 'cache_diamonds' || model3d === 'olap_columns' || model3d === 'object_vault') {
    return 'emerald';
  }
  if (model3d === 'diamond_3d' || model3d === 'sticky_3d') return 'amber';
  if (districtPalette) return districtPalette;
  if (model3d === 'client_browser' || model3d === 'client_mobile' || model3d === 'person_avatar') return 'indigo';
  return 'slate';
}

function roofHeightForModel(model3d: CitadelModel3d): number {
  switch (model3d) {
    case 'gateway_router':
      return 68;
    case 'saga_orchestrator':
      return 68;
    case 'olap_columns':
      return 62;
    case 'ml_neural_core':
      return 60;
    case 'shield_bastion':
      return 58;
    case 'auth_vault':
      return 56;
    case 'db_platter':
      return 56;
    case 'otel_radar':
      return 54;
    case 'client_mobile':
      return 52;
    case 'doc_signer':
      return 50;
    case 'client_browser':
      return 48;
    case 'person_avatar':
      return 48;
    case 'cache_diamonds':
      return 46;
    case 'object_vault':
      return 46;
    case 'queue_pipe':
      return 46;
    case 'service_pod':
      return 42;
    case 'cloud_platform':
      return 40;
    case 'diamond_3d':
    case 'hexagon_3d':
    case 'parallelogram_3d':
    case 'pill_3d':
    case 'disc_3d':
      return 34;
    case 'sticky_3d':
      return 18;
  }
}

function fallbackGlyphForShape(sh: string): string {
  if (sh === 'c4_person' || sh === 'legal_individual') {
    return '<circle cx="12" cy="8" r="3.4"/><path d="M5.5 19.5c0-3.4 2.9-5.8 6.5-5.8s6.5 2.4 6.5 5.8"/>';
  }
  if (sh === 'decision' || sh === 'legal_clause') {
    return '<polygon points="12 3.5 20.5 12 12 20.5 3.5 12"/>';
  }
  if (sh === 'terminator' || sh === 'delay') {
    return '<rect x="3.5" y="7" width="17" height="10" rx="5"/>';
  }
  if (sh === 'io_data') {
    return '<polygon points="7 5.5 20.5 5.5 17 18.5 3.5 18.5"/>';
  }
  if (sh === 'preparation') {
    return '<polygon points="7.5 4.5 16.5 4.5 21 12 16.5 19.5 7.5 19.5 3 12"/>';
  }
  if (sh === 'sticky' || sh === 'text') {
    return '<path d="M5 4.5h14v11l-4 4H5z"/><path d="M15 15.5v4M8.5 9.5h7M8.5 13h4.5"/>';
  }
  if (sh === 'circle_event' || sh === 'legal_timeline_event' || sh === 'civil_pump') {
    return '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.8"/>';
  }
  if (sh === 'sw_cloud') {
    return '<path d="M6.8 18.5h10.7a3.8 3.8 0 0 0 .4-7.6A5.3 5.3 0 0 0 7.6 9.3a4.2 4.2 0 0 0-.8 9.2z"/>';
  }
  if (sh === 'database' || sh === 'civil_tank' || sh === 'erd_entity') {
    return '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6"/><path d="M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/>';
  }
  if (sh === 'sw_queue') {
    return '<rect x="3.5" y="6.5" width="17" height="11" rx="2.5"/><line x1="8.5" y1="6.5" x2="8.5" y2="17.5"/><line x1="14" y1="6.5" x2="14" y2="17.5"/>';
  }
  return '<polygon points="12 3.8 19.2 8 19.2 16 12 20.2 4.8 16 4.8 8"/><circle cx="12" cy="12" r="2.5"/>';
}

function sanitizeGlyphForJson(raw: string | null | undefined, sh: string): string {
  if (!raw) return fallbackGlyphForShape(sh);
  if (/<script|foreignObject|on[a-z]+\s*=/i.test(raw)) {
    return fallbackGlyphForShape(sh);
  }
  return raw;
}

/**
 * Deterministic 2D-to-3D Isometric Architectural World Planner:
 * Preserves 2D row/column spatial topology while projecting every 2D boundary into a beveled
 * Bento architectural terrace and every 2D shape + tech glyph into its true 3D counterpart.
 */
export function buildCitadelWorld(
  snapshot: BoardSnapshot,
  strata: ArchitecturalStratum[],
): CitadelWorldData {
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  const nodesMap = new Map<string, DiagramNode>(nodes.map((n) => [n.id, n]));
  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && nodesMap.has(n.parentId)) parentIds.add(n.parentId);
  }
  const isBoundary = (n: DiagramNode): boolean =>
    n.shape === 'frame' || n.shape === 'swimlane' || parentIds.has(n.id);

  const boundaryNodes = nodes.filter(isBoundary);
  const leafNodes = nodes.filter((n) => !isBoundary(n));

  interface RawCompound {
    id: string;
    label: string;
    subtitle: string;
    palette: CitadelPaletteKey;
    members: DiagramNode[];
    avgX: number;
    avgY: number;
    cols: number;
    rows: number;
    w: number;
    d: number;
  }

  const CELL_U = 162;
  const CELL_V = 154;
  const PAD_U = 88;
  const PAD_V = 88;
  const AVENUE_U = 126;
  const AVENUE_V = 124;

  // Sort compound members preserving 2D (row = y, col = x) relative positions!
  const sortMembersPreserving2dGrid = (members: DiagramNode[], cols: number): DiagramNode[] => {
    const byY = [...members].sort((a, b) => a.y - b.y);
    const ordered: DiagramNode[] = [];
    for (let i = 0; i < byY.length; i += cols) {
      const rowSlice = byY.slice(i, i + cols).sort((a, b) => a.x - b.x);
      ordered.push(...rowSlice);
    }
    return ordered;
  };

  const rawCompounds: RawCompound[] = [];
  const assignedLeafIds = new Set<string>();

  if (boundaryNodes.length > 0) {
    boundaryNodes.forEach((b, idx) => {
      const rawMembers = leafNodes.filter((ln) => ln.parentId === b.id);
      if (rawMembers.length === 0) return;
      rawMembers.forEach((m) => assignedLeafIds.add(m.id));
      const count = rawMembers.length;
      const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
      const rows = Math.max(1, Math.ceil(count / cols));
      const members = sortMembersPreserving2dGrid(rawMembers, cols);
      const avgX = members.reduce((s, m) => s + m.x + m.w / 2, 0) / members.length;
      const avgY = members.reduce((s, m) => s + m.y + m.h / 2, 0) / members.length;
      const w = PAD_U * 2 + Math.max(0, cols - 1) * CELL_U;
      const d = PAD_V * 2 + Math.max(0, rows - 1) * CELL_V;
      rawCompounds.push({
        id: b.id,
        label: b.label,
        subtitle: b.subtitle ?? '',
        palette: inferDistrictPalette(b.label, b.subtitle ?? '', b.color, idx),
        members,
        avgX,
        avgY,
        cols,
        rows,
        w,
        d,
      });
    });
  } else if (leafNodes.length > 0) {
    strata.forEach((st, idx) => {
      const rawMembers = st.nodeIds
        .map((id) => nodesMap.get(id))
        .filter((n): n is DiagramNode => Boolean(n));
      if (rawMembers.length === 0) return;
      rawMembers.forEach((m) => assignedLeafIds.add(m.id));
      const cleanLabel = st.name.includes('·') ? st.name.split('·')[1].trim() : st.name;
      const count = rawMembers.length;
      const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
      const rows = Math.max(1, Math.ceil(count / cols));
      const members = sortMembersPreserving2dGrid(rawMembers, cols);
      rawCompounds.push({
        id: `district_${st.id}`,
        label: cleanLabel,
        subtitle: st.subtitle,
        palette: inferDistrictPalette(cleanLabel, st.subtitle, undefined, idx),
        members,
        avgX: st.id * 400,
        avgY: 0,
        cols,
        rows,
        w: PAD_U * 2 + Math.max(0, cols - 1) * CELL_U,
        d: PAD_V * 2 + Math.max(0, rows - 1) * CELL_V,
      });
    });
  }

  rawCompounds.sort((a, b) => a.avgX - b.avgX);

  const tiers: RawCompound[][] = [];
  if (rawCompounds.length % 2 === 1 && rawCompounds.length >= 3) {
    tiers.push([rawCompounds[0]]);
    for (let i = 1; i < rawCompounds.length; i += 2) {
      const pair = rawCompounds.slice(i, i + 2).sort((a, b) => a.avgY - b.avgY);
      tiers.push(pair);
    }
  } else {
    for (let i = 0; i < rawCompounds.length; i += 2) {
      const pair = rawCompounds.slice(i, i + 2).sort((a, b) => a.avgY - b.avgY);
      tiers.push(pair);
    }
  }

  const districts: CitadelDistrict[] = [];
  const buildings: CitadelBuilding[] = [];
  const buildingById = new Map<string, CitadelBuilding>();

  const makeBuilding = (
    m: DiagramNode,
    districtId: string | null,
    distPalette: CitadelPaletteKey | null,
    u: number,
    v: number,
  ): CitadelBuilding => {
    const cls = classifyCitadelModel3d(m);
    const sh = String(m.shape || 'process');
    const glyph = sanitizeGlyphForJson(
      m.iconSvg || m.svgBody || resolveBuiltInTechGlyph(m.label, m.subtitle),
      sh,
    );
    const palette = resolveBuildingPalette(m, cls.model3d, distPalette);
    return {
      id: m.id,
      label: m.label,
      subtitle: m.subtitle ?? '',
      shape: String(m.shape || 'process'),
      districtId,
      archetype: districtId ? cls.archetype : 'outpost',
      model3d: cls.model3d,
      glyph,
      podVariant: cls.podVariant,
      palette,
      u: Math.round(u),
      v: Math.round(v),
      roofZ: roofHeightForModel(cls.model3d),
    };
  };

  let curU = 0;
  for (const tier of tiers) {
    const tierW = Math.max(...tier.map((c) => c.w));
    const totalD = tier.reduce((s, c) => s + c.d, 0) + Math.max(0, tier.length - 1) * AVENUE_V;
    let curV = -totalD / 2;

    for (const comp of tier) {
      const u0 = curU + (tierW - comp.w) / 2;
      const v0 = curV;
      const u1 = u0 + comp.w;
      const v1 = v0 + comp.d;

      districts.push({
        id: comp.id,
        label: comp.label,
        subtitle: comp.subtitle,
        palette: comp.palette,
        u0: Math.round(u0),
        v0: Math.round(v0),
        u1: Math.round(u1),
        v1: Math.round(v1),
      });

      comp.members.forEach((m, idx) => {
        const col = idx % comp.cols;
        const row = Math.floor(idx / comp.cols);
        const itemsInRow =
          row === comp.rows - 1 ? comp.members.length - row * comp.cols : comp.cols;
        const rowSpanU = Math.max(0, itemsInRow - 1) * CELL_U;
        const rowStartU = (u0 + u1) / 2 - rowSpanU / 2;
        const bu = rowStartU + col * CELL_U;
        const bv = v0 + PAD_V + row * CELL_V;
        const bObj = makeBuilding(m, comp.id, comp.palette, bu, bv);
        buildings.push(bObj);
        buildingById.set(m.id, bObj);
      });

      curV = v1 + AVENUE_V;
    }
    curU += tierW + AVENUE_U;
  }

  // Top-level unassigned nodes (External Clients & Partner Cloud Endpoints)
  const unassigned = leafNodes
    .filter((ln) => !assignedLeafIds.has(ln.id))
    .sort((a, b) => a.y - b.y);

  const entryOutposts: DiagramNode[] = [];
  const partnerOutposts: DiagramNode[] = [];
  for (const n of unassigned) {
    const inDeg = connectors.filter((c) => c.toId === n.id).length;
    if (inDeg === 0) entryOutposts.push(n);
    else partnerOutposts.push(n);
  }

  if (entryOutposts.length > 0) {
    const spanV = (entryOutposts.length - 1) * 160;
    entryOutposts.forEach((n, idx) => {
      const bObj = makeBuilding(n, null, null, -170, -spanV / 2 + idx * 160);
      buildings.push(bObj);
      buildingById.set(n.id, bObj);
    });
  }

  const placedPartnerPositions: Array<{ u: number; v: number }> = [];
  const collidesWithAny = (u: number, v: number): boolean => {
    for (const d of districts) {
      if (u > d.u0 - 72 && u < d.u1 + 72 && v > d.v0 - 72 && v < d.v1 + 72) return true;
    }
    for (const b of buildings) {
      if (Math.hypot(u - b.u, v - b.v) < 138) return true;
    }
    for (const p of placedPartnerPositions) {
      if (Math.hypot(u - p.u, v - p.v) < 145) return true;
    }
    return false;
  };

  const minDistrictV = districts.length > 0 ? Math.min(...districts.map((d) => d.v0)) : -220;
  const maxDistrictV = districts.length > 0 ? Math.max(...districts.map((d) => d.v1)) : 220;

  partnerOutposts.forEach((n, idx) => {
    const neighborBuildings = connectors
      .filter((c) => c.fromId === n.id || c.toId === n.id)
      .map((c) => buildingById.get(c.fromId === n.id ? c.toId! : c.fromId!))
      .filter((b): b is CitadelBuilding => Boolean(b));

    const targetU =
      neighborBuildings.length > 0
        ? Math.round(neighborBuildings.reduce((s, b) => s + b.u, 0) / neighborBuildings.length)
        : 220 + idx * 240;
    const avgNeighborV =
      neighborBuildings.length > 0
        ? neighborBuildings.reduce((s, b) => s + b.v, 0) / neighborBuildings.length
        : 100;

    const neighborDist = neighborBuildings[0]?.districtId
      ? districts.find((d) => d.id === neighborBuildings[0].districtId)
      : undefined;

    const candidatePositions: Array<{ u: number; v: number }> = [];
    if (neighborDist) {
      if (avgNeighborV >= 0) {
        candidatePositions.push({ u: targetU, v: neighborDist.v1 + 104 });
        candidatePositions.push({ u: targetU, v: neighborDist.v0 - 104 });
      } else {
        candidatePositions.push({ u: targetU, v: neighborDist.v0 - 104 });
        candidatePositions.push({ u: targetU, v: neighborDist.v1 + 104 });
      }
    }
    for (let du = 0; du <= 480; du += 120) {
      candidatePositions.push({ u: targetU + du, v: maxDistrictV + 108 });
      candidatePositions.push({ u: targetU - du, v: minDistrictV - 108 });
    }

    let chosen = { u: targetU, v: maxDistrictV + 108 + idx * 140 };
    for (const cand of candidatePositions) {
      if (!collidesWithAny(cand.u, cand.v)) {
        chosen = cand;
        break;
      }
    }
    placedPartnerPositions.push(chosen);
    const bObj = makeBuilding(n, null, null, chosen.u, chosen.v);
    buildings.push(bObj);
    buildingById.set(n.id, bObj);
  });

  const roads: CitadelRoad[] = [];
  connectors.forEach((c: Connector, idx: number) => {
    if (!c.fromId || !c.toId) return;
    const a = buildingById.get(c.fromId);
    const b = buildingById.get(c.toId);
    if (!a || !b) return;
    const plane = classifyConnectorPlane(c, nodesMap);
    const laneShift = ((idx % 5) - 2) * 5;
    const midU = Math.round((a.u + b.u) / 2 + laneShift);
    const waypoints: Array<{ u: number; v: number }> =
      Math.abs(a.u - b.u) < 18 || Math.abs(a.v - b.v) < 18
        ? [
            { u: a.u, v: a.v },
            { u: b.u, v: b.v },
          ]
        : [
            { u: a.u, v: a.v },
            { u: midU, v: a.v },
            { u: midU, v: b.v },
            { u: b.u, v: b.v },
          ];
    roads.push({
      id: c.id,
      fromId: a.id,
      toId: b.id,
      plane,
      waypoints,
    });
  });

  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  for (const d of districts) {
    minU = Math.min(minU, d.u0);
    minV = Math.min(minV, d.v0);
    maxU = Math.max(maxU, d.u1);
    maxV = Math.max(maxV, d.v1);
  }
  for (const b of buildings) {
    minU = Math.min(minU, b.u - 56);
    minV = Math.min(minV, b.v - 56);
    maxU = Math.max(maxU, b.u + 56);
    maxV = Math.max(maxV, b.v + 56);
  }
  if (!Number.isFinite(minU)) {
    minU = -300;
    minV = -300;
    maxU = 300;
    maxV = 300;
  }

  const islandPad = 52;
  const islandU0 = Math.round(minU - islandPad);
  const islandV0 = Math.round(minV - islandPad);
  const islandU1 = Math.round(maxU + islandPad);
  const islandV1 = Math.round(maxV + islandPad);

  return {
    islandU0,
    islandV0,
    islandU1,
    islandV1,
    centerU: Math.round((islandU0 + islandU1) / 2),
    centerV: Math.round((islandV0 + islandV1) / 2),
    districts,
    buildings,
    roads,
  };
}

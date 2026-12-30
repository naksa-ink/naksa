import * as path from 'node:path';
import type {
  ArchitectureViewKind,
  BoardSnapshot,
  Connector,
  DiagramNode,
  IngestedElement,
  IngestedElementKind,
  IngestedRelationship,
  IngestionResult,
  IngestOptions,
  NaksaBoardFile,
  ScannerKind,
  ScannerOutput,
  ScannerStats,
  ThemeMode,
} from './types.js';
import { canonicalName, walkFiles } from './utils.js';
import { scanDockerCompose } from './composeScanner.js';
import { scanTerraform } from './terraformScanner.js';
import { scanKubernetes } from './k8sScanner.js';
import { scanApiSpecs } from './apiSpecScanner.js';
import { scanCodebase } from './codeScanner.js';
import { elementKindToShape } from './drift.js';

export * from './types.js';
export { parseYaml, parseYamlDocuments } from './yamlParser.js';
export { scanDockerCompose } from './composeScanner.js';
export { scanTerraform } from './terraformScanner.js';
export { scanKubernetes } from './k8sScanner.js';
export { scanApiSpecs } from './apiSpecScanner.js';
export { scanCodebase } from './codeScanner.js';
export { detectDrift, detectBoardDrift, elementKindToShape } from './drift.js';
export type { DriftOptions } from './drift.js';

const ALL_SCANNERS: ScannerKind[] = ['compose', 'terraform', 'k8s', 'apispec', 'code'];

const KIND_SPECIFICITY: Record<IngestedElementKind, number> = {
  database: 10,
  queue: 10,
  gateway: 9,
  cloud_resource: 8,
  person: 8,
  boundary: 7,
  container: 6,
  system: 5,
  component: 4,
  external: 3,
};

function mergeKey(el: IngestedElement): string {
  // Keep network boundaries and sub-container code components distinct from top-level runtime nodes,
  // while allowing cross-scanner corroboration of the same named service/database/queue
  // (e.g. Compose `carts-db` MongoDB + K8s `carts-db` Service/Deployment -> single `carts-db` database node).
  const bucket =
    el.kind === 'boundary'
      ? 'boundary'
      : el.kind === 'component'
        ? `comp:${el.parentId ?? ''}`
        : 'runtime';
  return `${bucket}:${canonicalName(el.name)}`;
}

/**
 * 100% local-first, zero-network workspace ingestion.
 * Runs Docker Compose, Terraform/HCL/tfstate, Kubernetes YAML, OpenAPI/AsyncAPI,
 * and Multi-Language Codebase scanners, then deduplicates & merges elements and relationships.
 */
export function ingestWorkspace(rootDir: string, opts: IngestOptions = {}): IngestionResult {
  const startMs = Date.now();
  const defaultScanners: ScannerKind[] =
    opts.granularity === 'module' ? ['code'] : ALL_SCANNERS;
  const enabled = new Set<ScannerKind>(opts.scanners ?? defaultScanners);
  const files = walkFiles(rootDir, {
    maxFileSizeBytes: opts.maxFileSizeBytes,
    maxFiles: opts.maxFiles,
    ignoreDirs: opts.ignoreDirs,
  });

  const outputs: ScannerOutput[] = [];
  if (enabled.has('compose')) outputs.push(scanDockerCompose(files));
  if (enabled.has('terraform')) outputs.push(scanTerraform(files));
  if (enabled.has('k8s')) outputs.push(scanKubernetes(files));
  if (enabled.has('apispec')) outputs.push(scanApiSpecs(files));
  if (enabled.has('code')) outputs.push(scanCodebase(files, { granularity: opts.granularity }));

  const byScanner: Record<ScannerKind, ScannerStats> = {
    compose: { files: 0, elements: 0, relationships: 0 },
    terraform: { files: 0, elements: 0, relationships: 0 },
    k8s: { files: 0, elements: 0, relationships: 0 },
    apispec: { files: 0, elements: 0, relationships: 0 },
    code: { files: 0, elements: 0, relationships: 0 },
  };

  const sourcesScannedSet = new Set<string>();
  const warnings: string[] = [];

  for (const out of outputs) {
    byScanner[out.scanner] = {
      files: out.filesScanned.length,
      elements: out.elements.length,
      relationships: out.relationships.length,
    };
    for (const f of out.filesScanned) sourcesScannedSet.add(f);
    for (const w of out.warnings) warnings.push(w);
  }

  // Deduplicate & merge elements across scanners
  const mergedByKey = new Map<string, IngestedElement>();
  const idRemap = new Map<string, string>();
  const corroborationCount = new Map<string, Set<ScannerKind>>();

  for (const out of outputs) {
    for (const el of out.elements) {
      const key = mergeKey(el);
      const existing = mergedByKey.get(key);
      if (!existing) {
        const clone: IngestedElement = {
          ...el,
          tags: Array.from(new Set(el.tags)),
          metadata: el.metadata ? { ...el.metadata } : undefined,
        };
        mergedByKey.set(key, clone);
        idRemap.set(el.id, clone.id);
        corroborationCount.set(clone.id, new Set([el.source.scanner]));
      } else {
        idRemap.set(el.id, existing.id);
        const scanners = corroborationCount.get(existing.id)!;
        scanners.add(el.source.scanner);

        // Prefer higher-specificity kind
        if (KIND_SPECIFICITY[el.kind] > KIND_SPECIFICITY[existing.kind]) {
          existing.kind = el.kind;
        }
        // Prefer richer technology string (e.g. "Python / FastAPI" over generic "Docker Service")
        if (
          el.technology &&
          (!existing.technology ||
            existing.technology === 'Docker Service' ||
            existing.technology === 'Docker Container')
        ) {
          existing.technology = el.technology;
        }
        if (!existing.parentId && el.parentId) {
          existing.parentId = el.parentId;
        }
        existing.tags = Array.from(new Set([...existing.tags, ...el.tags]));
        if (el.metadata) {
          existing.metadata = { ...(existing.metadata ?? {}), ...el.metadata };
        }
        // Boost confidence when corroborated by multiple independent scanners
        const maxConf = Math.max(existing.confidence, el.confidence);
        const boost = Math.min(0.08, (scanners.size - 1) * 0.04);
        existing.confidence = Number(Math.min(1, maxConf + boost).toFixed(2));
      }
    }
  }

  // Guarantee strictly unique element IDs across all buckets before remapping parents & relationships
  const mergedElements = Array.from(mergedByKey.values());
  const usedIds = new Set<string>();
  for (const el of mergedElements) {
    if (!usedIds.has(el.id)) {
      usedIds.add(el.id);
      continue;
    }
    const oldId = el.id;
    let candidate = `${oldId}_${el.kind}`;
    let seq = 2;
    while (usedIds.has(candidate)) {
      candidate = `${oldId}_${el.kind}_${seq++}`;
    }
    el.id = candidate;
    usedIds.add(candidate);
  }
  const validIds = new Set(mergedElements.map((e) => e.id));
  for (const el of mergedElements) {
    if (el.parentId) {
      const mapped = idRemap.get(el.parentId) ?? el.parentId;
      el.parentId = validIds.has(mapped) && mapped !== el.id ? mapped : undefined;
    }
  }

  // Deduplicate & remap relationships
  const mergedRels: IngestedRelationship[] = [];
  const relByKey = new Map<string, IngestedRelationship>();

  for (const out of outputs) {
    for (const rel of out.relationships) {
      const fromId = idRemap.get(rel.fromId) ?? rel.fromId;
      const toId = idRemap.get(rel.toId) ?? rel.toId;
      if (fromId === toId || !validIds.has(fromId) || !validIds.has(toId)) continue;

      const pairKey = `${fromId}|${rel.kind}|${toId}`;
      const existing = relByKey.get(pairKey);
      if (!existing) {
        const cloned: IngestedRelationship = {
          ...rel,
          fromId,
          toId,
        };
        relByKey.set(pairKey, cloned);
        mergedRels.push(cloned);
      } else {
        existing.confidence = Number(Math.min(1, Math.max(existing.confidence, rel.confidence) + 0.03).toFixed(2));
        if (!existing.protocol && rel.protocol) existing.protocol = rel.protocol;
        if (!existing.label && rel.label) existing.label = rel.label;
      }
    }
  }

  const sourcesScanned = Array.from(sourcesScannedSet).sort();

  return {
    elements: mergedElements,
    relationships: mergedRels,
    sourcesScanned,
    stats: {
      filesScanned: sourcesScanned.length,
      elementsFound: mergedElements.length,
      relationshipsFound: mergedRels.length,
      byScanner,
      durationMs: Date.now() - startMs,
    },
    warnings,
  };
}

export interface SnapshotOptions {
  view?: ArchitectureViewKind;
  /** Optional synthetic zone framing on flat graphs (>= 8 nodes, 0 populated frames). Default false so simultaneous ELK optimizes pure topological flow unconstrained. */
  autoZone?: boolean;
}

export interface NaksaFileOptions extends SnapshotOptions {
  title?: string;
  theme?: ThemeMode;
}

function selectElementsForView(
  elements: IngestedElement[],
  view: ArchitectureViewKind,
  relationships: IngestedRelationship[] = [],
): IngestedElement[] {
  if (view === 'context') {
    return elements.filter(
      (e) =>
        e.kind === 'system' ||
        e.kind === 'container' ||
        e.kind === 'gateway' ||
        e.kind === 'external' ||
        e.kind === 'person' ||
        e.kind === 'database' ||
        e.kind === 'queue',
    );
  }
  if (view === 'deployment') {
    return elements.filter(
      (e) =>
        e.kind === 'boundary' ||
        e.kind === 'container' ||
        e.kind === 'database' ||
        e.kind === 'queue' ||
        e.kind === 'gateway' ||
        e.kind === 'cloud_resource' ||
        e.kind === 'external',
    );
  }
  // 'container' view (default): omit sub-container code components, ephemeral one-shot init jobs,
  // and generic directory-named code-scanner placeholders (`src`, `docker`, `kubernetes`, `deploy`)
  // when concrete Compose/Kubernetes workloads are already present.
  const GENERIC_DIR_PLACEHOLDER_RE = /^(?:src|docker|kubernetes|k8s|deploy|deployments|infra|manifests|services|apps)$/i;
  const concreteContainers = elements.filter(
    (e) => (e.kind === 'container' || e.kind === 'gateway') && !e.tags.includes('ephemeral-init'),
  );
  const manifestWorkloads = elements.filter(
    (e) => (e.source.scanner === 'compose' || e.source.scanner === 'k8s') && e.kind !== 'boundary' && !e.tags.includes('ephemeral-init'),
  );
  const hasManifestWorkloads = manifestWorkloads.length > 0;
  const hasContainers = concreteContainers.length > 0;
  const connectedIds = new Set<string>();
  for (const r of relationships) {
    connectedIds.add(r.fromId);
    connectedIds.add(r.toId);
  }
  return elements.filter((e) => {
    if (hasContainers && e.kind === 'component') return false;
    if (manifestWorkloads.length >= 4 && (e.tags.includes('recovered-module') || e.tags.includes('recovered-layer'))) {
      return false;
    }
    if (
      manifestWorkloads.length >= 4 &&
      e.source.scanner === 'code' &&
      !e.tags.includes('docker-compose') &&
      !e.tags.includes('kubernetes') &&
      !connectedIds.has(e.id)
    ) {
      return false;
    }
    if (concreteContainers.length >= 3 && e.tags.includes('ephemeral-init')) return false;
    if (concreteContainers.length >= 4 && e.kind === 'system' && e.source.scanner === 'code') return false;
    if (hasManifestWorkloads && e.source.scanner === 'code' && GENERIC_DIR_PLACEHOLDER_RE.test(e.name.trim())) {
      return false;
    }
    return true;
  });
}

function layerRank(kind: IngestedElementKind): number {
  switch (kind) {
    case 'person':
      return 0;
    case 'gateway':
      return 1;
    case 'container':
    case 'system':
      return 2;
    case 'component':
      return 3;
    case 'queue':
    case 'cloud_resource':
    case 'external':
      return 3;
    case 'database':
      return 4;
    default:
      return 2;
  }
}

function formatVisualRelationshipLabel(rel: IngestedRelationship): string | undefined {
  const raw = (rel.label ?? rel.protocol ?? '').trim();
  if (!raw) return undefined;
  if (raw === 'imports') return undefined;
  // Dashed stroke already encodes passive startup `depends_on`; omitting duplicate text pills prevents 40+ label collisions
  if (/^depends[ _]on\b/i.test(raw)) return undefined;
  if (/SQLITE/i.test(raw)) return 'SQLite';
  if (/^[A-Z0-9_]+(?:_URL|_URI|_ENDPOINT|_HOST|_ADDR|_ADDRESS|_SERVICE|_BROKERS)$/.test(raw)) {
    return rel.protocol?.trim() || 'HTTP';
  }
  return raw;
}

const AUTO_ZONE_OBS_RE =
  /\b(otel|opentelemetry|collector|jaeger|prometheus|grafana|opensearch|loki|tempo|zipkin|vector|analytics|logflare|fluentd|flagd)\b/i;
const AUTO_ZONE_EDGE_RE =
  /\b(frontend[-_ ]?proxy|api[-_ ]?gw|gateway|envoy|nginx|kong|traefik|ingress|edge[-_ ]?router|load[-_ ]?generator|loadgenerator)\b/i;
const AUTO_ZONE_DATA_RE =
  /\b(postgres|postgresql|mysql|mariadb|mongo|mongodb|redis|valkey|kafka|rabbitmq|nats|clickhouse|sqlite|pooler|supavisor|minio)\b/i;

function classifyAutoZoneKey(
  el: IngestedElement,
): 'edge' | 'core' | 'data' | 'observability' {
  const text = `${el.name} ${el.technology ?? ''} ${el.tags.join(' ')}`;
  if (AUTO_ZONE_OBS_RE.test(text)) return 'observability';
  if (el.kind === 'person' || el.kind === 'gateway' || AUTO_ZONE_EDGE_RE.test(el.name)) {
    return 'edge';
  }
  if (
    el.kind === 'database' ||
    el.kind === 'queue' ||
    el.kind === 'cloud_resource' ||
    AUTO_ZONE_DATA_RE.test(el.name)
  ) {
    return 'data';
  }
  return 'core';
}

const AUTO_ZONE_SPECS: Record<
  'edge' | 'core' | 'data' | 'observability',
  { id: string; name: string; technology: string }
> = {
  edge: {
    id: 'zone_edge_ingress',
    name: 'Edge & Ingress',
    technology: 'Gateways · Proxies · Entrypoints',
  },
  core: {
    id: 'zone_core_services',
    name: 'Core Services',
    technology: 'Application & Domain Workloads',
  },
  data: {
    id: 'zone_data_messaging',
    name: 'Data & Messaging',
    technology: 'Databases · Caches · Event Streams',
  },
  observability: {
    id: 'zone_observability_config',
    name: 'Observability & Config',
    technology: 'Telemetry · Feature Flags · Logs',
  },
};

/**
 * Converts an IngestionResult into a ready-to-layout Naksa BoardSnapshot
 * with layered coordinates, semantic C4/cloud shapes, and boundary frames.
 */
export function ingestedToBoardSnapshot(
  result: IngestionResult,
  opts: SnapshotOptions = {},
): BoardSnapshot {
  const view = opts.view ?? 'container';
  const autoZone = opts.autoZone ?? false;
  const selected = selectElementsForView(result.elements, view, result.relationships).map((e) => ({ ...e }));
  const selectedIds = new Set(selected.map((e) => e.id));

  const nodes = selected.filter((e) => e.kind !== 'boundary');
  const childCountByBoundary = new Map<string, number>();
  for (const n of nodes) {
    if (n.parentId && selectedIds.has(n.parentId)) {
      childCountByBoundary.set(n.parentId, (childCountByBoundary.get(n.parentId) ?? 0) + 1);
    }
  }

  // Unwrap degenerate 1–2 node `default` / `bridge` Docker network frames when >= 5 sibling nodes are unparented
  // (e.g., Supabase where only `api-gw` explicitly declares `networks: default` for aliases).
  const unparentedCount = nodes.filter((n) => !n.parentId || !selectedIds.has(n.parentId)).length;
  if (view === 'container' && childCountByBoundary.size === 1 && unparentedCount >= 5) {
    const [onlyBId, count] = Array.from(childCountByBoundary.entries())[0];
    const bEl = selected.find((e) => e.id === onlyBId);
    if (bEl && count <= 2 && /^(?:default|bridge)$/i.test(bEl.name.trim())) {
      childCountByBoundary.delete(onlyBId);
      for (const n of nodes) {
        if (n.parentId === onlyBId) delete n.parentId;
      }
    }
  }

  const populatedParentIds = new Set<string>(childCountByBoundary.keys());

  // Auto-synthesize clean architectural zone frames on flat graphs (>= 8 leaf nodes, 0 populated boundaries)
  // so flat Docker Compose / polyglot service graphs gain `Sock Shop`-grade visual chunking.
  const synthesizedBoundaries: IngestedElement[] = [];
  if (autoZone && view === 'container' && nodes.length >= 8 && populatedParentIds.size === 0) {
    const buckets: Record<'edge' | 'core' | 'data' | 'observability', IngestedElement[]> = {
      edge: [],
      core: [],
      data: [],
      observability: [],
    };
    for (const n of nodes) {
      buckets[classifyAutoZoneKey(n)].push(n);
    }
    const activeZones = (['edge', 'core', 'data', 'observability'] as const).filter(
      (zk) => buckets[zk].length >= 2,
    );
    if (activeZones.length >= 2) {
      for (const zk of activeZones) {
        const spec = AUTO_ZONE_SPECS[zk];
        synthesizedBoundaries.push({
          id: spec.id,
          kind: 'boundary',
          name: spec.name,
          technology: spec.technology,
          tags: ['synthesized-zone', zk],
          confidence: 0.9,
          source: nodes[0].source,
        });
        populatedParentIds.add(spec.id);
        for (const member of buckets[zk]) {
          member.parentId = spec.id;
        }
      }
    }
  }

  // In container view, omit empty childless network boundaries so they don't float as empty boxes
  const boundaries = [
    ...selected.filter(
      (e) =>
        e.kind === 'boundary' &&
        (view === 'deployment' || nodes.length === 0 || populatedParentIds.has(e.id)),
    ),
    ...synthesizedBoundaries,
  ];
  const activeBoundaryIds = new Set(boundaries.map((b) => b.id));

  // Group non-boundary nodes into horizontal tiers by architectural layer
  const layers = new Map<number, IngestedElement[]>();
  for (const el of nodes) {
    const rank = layerRank(el.kind);
    const list = layers.get(rank) ?? [];
    list.push(el);
    layers.set(rank, list);
  }

  const NODE_W = 200;
  const NODE_H = 84;
  const GAP_X = 64;
  const GAP_Y = 96;
  const MARGIN_X = 80;
  const MARGIN_Y = 80;

  const diagramNodes: DiagramNode[] = [];
  const nodePosById = new Map<string, { x: number; y: number; w: number; h: number }>();

  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  let currentY = MARGIN_Y;

  for (const rank of sortedRanks) {
    const row = layers.get(rank)!;
    for (let col = 0; col < row.length; col++) {
      const el = row[col];
      const { shape, color } = elementKindToShape(el.kind);
      const x = MARGIN_X + col * (NODE_W + GAP_X);
      const y = currentY;
      nodePosById.set(el.id, { x, y, w: NODE_W, h: NODE_H });
      diagramNodes.push({
        id: el.id,
        kind: 'diagram_node',
        shape,
        label: el.name,
        ...(el.technology ? { subtitle: el.technology } : {}),
        ...(el.parentId && activeBoundaryIds.has(el.parentId) ? { parentId: el.parentId } : {}),
        color,
        x,
        y,
        w: NODE_W,
        h: NODE_H,
        zIndex: 10,
      });
    }
    currentY += NODE_H + GAP_Y;
  }

  // Wrap boundaries around their child nodes (placed behind with zIndex: 1)
  const boundaryNodes: DiagramNode[] = [];
  let standaloneBoundaryIdx = 0;
  for (const b of boundaries) {
    const childBoxes = nodes
      .filter((n) => n.parentId === b.id)
      .map((n) => nodePosById.get(n.id))
      .filter((p): p is { x: number; y: number; w: number; h: number } => Boolean(p));

    let x: number;
    let y: number;
    let w: number;
    let h: number;

    if (childBoxes.length > 0) {
      const pad = 32;
      const minX = Math.min(...childBoxes.map((c) => c.x));
      const minY = Math.min(...childBoxes.map((c) => c.y));
      const maxX = Math.max(...childBoxes.map((c) => c.x + c.w));
      const maxY = Math.max(...childBoxes.map((c) => c.y + c.h));
      x = minX - pad;
      y = minY - pad - 16;
      w = maxX - minX + pad * 2;
      h = maxY - minY + pad * 2 + 16;
    } else {
      x = MARGIN_X + standaloneBoundaryIdx * (NODE_W + GAP_X);
      y = currentY;
      w = NODE_W + 40;
      h = NODE_H + 36;
      standaloneBoundaryIdx++;
    }

    const { shape, color } = elementKindToShape('boundary');
    boundaryNodes.push({
      id: b.id,
      kind: 'diagram_node',
      shape,
      label: b.name,
      ...(b.technology ? { subtitle: b.technology } : {}),
      color,
      strokeStyle: 'dashed',
      x,
      y,
      w,
      h,
      zIndex: 1,
    });
  }

  const activeNodeIds = new Set([
    ...diagramNodes.map((n) => n.id),
    ...boundaryNodes.map((b) => b.id),
  ]);

  // Identify pairs that already have concrete runtime edges so redundant depends_on edges don't double-draw
  const runtimeEdgePairs = new Set<string>();
  for (const rel of result.relationships) {
    if (!activeNodeIds.has(rel.fromId) || !activeNodeIds.has(rel.toId)) continue;
    if (rel.kind !== 'depends_on') {
      runtimeEdgePairs.add(`${rel.fromId}\0${rel.toId}`);
    }
  }

  // Emit connectors for relationships whose endpoints are in this view, coalescing reciprocal
  // antiparallel edges (`A -> B` and `B -> A` over identical/unlabelled protocol) into clean single
  // bidirectional duplex connectors (`startMarker: 'arrow', endMarker: 'arrow'`) so diagrams never draw
  // duplicate wrap-around wires or triple-stacked `[HTTP]` pills.
  const elemById = new Map(selected.map((e) => [e.id, e]));
  const filteredRels: IngestedRelationship[] = [];
  const emittedPairs = new Set<string>();
  for (const rel of result.relationships) {
    if (!activeNodeIds.has(rel.fromId) || !activeNodeIds.has(rel.toId)) continue;
    const pairKey = `${rel.fromId}\0${rel.toId}`;
    if (rel.kind === 'depends_on' && runtimeEdgePairs.has(pairKey)) {
      continue;
    }
    const kindPairKey = `${pairKey}\0${rel.kind}`;
    if (emittedPairs.has(kindPairKey)) continue;
    emittedPairs.add(kindPairKey);
    filteredRels.push(rel);
  }

  const connectors: Connector[] = [];
  const connectorByDirectedPair = new Map<string, number>();

  for (const rel of filteredRels) {
    const cleanLabel = formatVisualRelationshipLabel(rel);
    const reverseKey = `${rel.toId}\0${rel.fromId}`;
    const existingRevIdx = connectorByDirectedPair.get(reverseKey);

    if (existingRevIdx !== undefined) {
      const revConn = connectors[existingRevIdx];
      const sameOrCompatibleLabel =
        !cleanLabel ||
        !revConn.label ||
        cleanLabel.toLowerCase() === revConn.label.toLowerCase() ||
        (/\bimports\b/i.test(cleanLabel) && /\bimports\b/i.test(revConn.label));

      if (sameOrCompatibleLabel) {
        // Ensure gateways / entrypoints remain `fromId` so downstream fan-out direction & label deduplication stay aligned
        const curFromEl = elemById.get(rel.fromId);
        const revFromEl = elemById.get(revConn.fromId!);
        const curRank = curFromEl ? layerRank(curFromEl.kind) : 2;
        const revRank = revFromEl ? layerRank(revFromEl.kind) : 2;
        if (curRank < revRank) {
          connectorByDirectedPair.delete(reverseKey);
          revConn.fromId = rel.fromId;
          revConn.toId = rel.toId;
          connectorByDirectedPair.set(`${rel.fromId}\0${rel.toId}`, existingRevIdx);
        }
        revConn.startMarker = 'arrow';
        revConn.endMarker = 'arrow';
        if (rel.kind !== 'depends_on') revConn.dash = 'solid';
        if (!revConn.label && cleanLabel) revConn.label = cleanLabel;
        continue;
      }
    }

    const fwdKey = `${rel.fromId}\0${rel.toId}`;
    if (!connectorByDirectedPair.has(fwdKey)) {
      connectorByDirectedPair.set(fwdKey, connectors.length);
    }
    connectors.push({
      id: rel.id,
      kind: 'connector',
      fromId: rel.fromId,
      toId: rel.toId,
      fromPort: 'auto',
      toPort: 'auto',
      ...(cleanLabel ? { label: cleanLabel } : {}),
      routing: 'ortho',
      dash: rel.kind === 'depends_on' ? 'dashed' : 'solid',
      endMarker: 'arrow',
    });
  }

  return {
    diagramNodes: [...boundaryNodes, ...diagramNodes],
    connectors,
    strokes: [],
    stickies: [],
    boxes: [],
    mediaItems: [],
  };
}

/**
 * Converts an IngestionResult into a versioned `NaksaBoardFile` (schema 1)
 * ready to serialize as `*.naksa` or render via `@naksa/engine`.
 */
export function ingestedToNaksaFile(
  result: IngestionResult,
  opts: NaksaFileOptions = {},
): NaksaBoardFile {
  const now = new Date().toISOString();
  const view = opts.view ?? 'container';
  return {
    schema: 1,
    meta: {
      title: opts.title ?? `Architecture (${view})`,
      theme: opts.theme ?? 'light',
      createdAt: now,
      updatedAt: now,
    },
    snapshot: ingestedToBoardSnapshot(result, { view, autoZone: opts.autoZone }),
  };
}

/**
 * Helper to derive a default board title from a workspace root path.
 */
export function defaultTitleForWorkspace(rootDir: string, view: ArchitectureViewKind = 'container'): string {
  const base = path.basename(path.resolve(rootDir)) || 'Workspace';
  return `${base} — ${view[0].toUpperCase()}${view.slice(1)} Architecture`;
}

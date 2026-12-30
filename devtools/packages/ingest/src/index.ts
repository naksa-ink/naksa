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
  // Keep boundaries, databases, queues, and components in separate buckets so a service
  // never collapses into its own database, queue, or network boundary.
  const bucket =
    el.kind === 'boundary'
      ? 'boundary'
      : el.kind === 'database'
        ? 'database'
        : el.kind === 'queue'
          ? 'queue'
          : el.kind === 'component'
            ? `comp:${el.parentId ?? ''}`
            : 'node';
  return `${bucket}:${canonicalName(el.name)}`;
}

/**
 * 100% local-first, zero-network workspace ingestion.
 * Runs Docker Compose, Terraform/HCL/tfstate, Kubernetes YAML, OpenAPI/AsyncAPI,
 * and Multi-Language Codebase scanners, then deduplicates & merges elements and relationships.
 */
export function ingestWorkspace(rootDir: string, opts: IngestOptions = {}): IngestionResult {
  const startMs = Date.now();
  const enabled = new Set<ScannerKind>(opts.scanners ?? ALL_SCANNERS);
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
  if (enabled.has('code')) outputs.push(scanCodebase(files));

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

  // Remap parentIds
  const mergedElements = Array.from(mergedByKey.values());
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
}

export interface NaksaFileOptions extends SnapshotOptions {
  title?: string;
  theme?: ThemeMode;
}

function selectElementsForView(elements: IngestedElement[], view: ArchitectureViewKind): IngestedElement[] {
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
  // 'container' view (default)
  const hasContainers = elements.some((e) => e.kind === 'container' || e.kind === 'gateway');
  return elements.filter((e) => (hasContainers ? e.kind !== 'component' : true));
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
  if (/^depends_on\b/i.test(raw)) return 'depends on';
  if (/SQLITE/i.test(raw)) return 'SQLite';
  if (/^[A-Z0-9_]+(?:_URL|_URI|_ENDPOINT|_HOST|_BROKERS)$/.test(raw)) {
    return rel.protocol?.trim() || 'HTTP';
  }
  return raw;
}

/**
 * Converts an IngestionResult into a ready-to-layout Naksa BoardSnapshot
 * with layered coordinates, semantic C4/cloud shapes, and boundary frames.
 */
export function ingestedToBoardSnapshot(
  result: IngestionResult,
  opts: SnapshotOptions = {},
): BoardSnapshot {
  const view = opts.view ?? 'container';
  const selected = selectElementsForView(result.elements, view);
  const selectedIds = new Set(selected.map((e) => e.id));

  const nodes = selected.filter((e) => e.kind !== 'boundary');
  const populatedParentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && selectedIds.has(n.parentId)) {
      populatedParentIds.add(n.parentId);
    }
  }

  // In container view, omit empty childless network boundaries so they don't float as empty boxes
  const boundaries = selected.filter(
    (e) =>
      e.kind === 'boundary' &&
      (view === 'deployment' || nodes.length === 0 || populatedParentIds.has(e.id)),
  );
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

  // Emit connectors for relationships whose endpoints are in this view
  const connectors: Connector[] = [];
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

    const cleanLabel = formatVisualRelationshipLabel(rel);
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
    snapshot: ingestedToBoardSnapshot(result, { view }),
  };
}

/**
 * Helper to derive a default board title from a workspace root path.
 */
export function defaultTitleForWorkspace(rootDir: string, view: ArchitectureViewKind = 'container'): string {
  const base = path.basename(path.resolve(rootDir)) || 'Workspace';
  return `${base} — ${view[0].toUpperCase()}${view.slice(1)} Architecture`;
}

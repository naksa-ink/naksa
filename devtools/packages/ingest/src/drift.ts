import type {
  BoardOp,
  BoardSnapshot,
  CuratedEdgeRef,
  CuratedElementRef,
  DriftReport,
  IngestedElement,
  IngestedElementKind,
  IngestedRelationship,
  IngestionResult,
  NaksaBoardFile,
} from './types.js';
import { canonicalName } from './utils.js';

export function elementKindToShape(kind: IngestedElementKind): { shape: string; color: string } {
  switch (kind) {
    case 'database':
      return { shape: 'database', color: '#059669' };
    case 'queue':
      return { shape: 'sw_queue', color: '#d97706' };
    case 'gateway':
      return { shape: 'sw_gateway', color: '#7c3aed' };
    case 'cloud_resource':
      return { shape: 'sw_cloud', color: '#0284c7' };
    case 'boundary':
      return { shape: 'frame', color: '#64748b' };
    case 'component':
      return { shape: 'rounded_process', color: '#4f46e5' };
    case 'person':
      return { shape: 'c4_person', color: '#0f766e' };
    case 'external':
      return { shape: 'c4_container', color: '#6b7280' };
    case 'system':
      return { shape: 'c4_container', color: '#1d4ed8' };
    case 'container':
    default:
      return { shape: 'c4_container', color: '#2563eb' };
  }
}

export interface DriftOptions {
  /** Whether to ignore boundary elements (networks/namespaces/VPCs) during drift comparison. Defaults to true. */
  ignoreBoundaries?: boolean;
  /** Whether to include `removeNode` / `disconnect` ops in `suggestedOps`. Defaults to true. */
  includeRemovalsInOps?: boolean;
}

function curatedDisplayName(el: CuratedElementRef): string {
  return (el.label ?? el.name ?? el.id).trim();
}

function isBoundaryCurated(el: CuratedElementRef): boolean {
  return el.shape === 'frame' || el.shape === 'swimlane' || el.kind === 'boundary';
}

function formatSource(el: { source: { file: string; line?: number } }): string {
  return el.source.line ? `${el.source.file}:${el.source.line}` : el.source.file;
}

/**
 * Compares curated architecture elements & edges against freshly ingested workspace reality.
 * Matches elements by exact ID or canonicalized name (e.g., `naksa-core` === `naksa_core` === `Naksa Core`).
 */
export function detectDrift(
  existingElements: CuratedElementRef[],
  existingEdges: CuratedEdgeRef[],
  ingested: IngestionResult,
  opts: DriftOptions = {},
): DriftReport {
  const ignoreBoundaries = opts.ignoreBoundaries ?? true;
  const includeRemovalsInOps = opts.includeRemovalsInOps ?? true;

  const curatedEls = ignoreBoundaries
    ? existingElements.filter((e) => !isBoundaryCurated(e))
    : existingElements.slice();

  const ingestedEls = ignoreBoundaries
    ? ingested.elements.filter((e) => e.kind !== 'boundary')
    : ingested.elements.slice();

  // Build lookup tables for curated elements
  const curatedById = new Map<string, CuratedElementRef>();
  const curatedByCanon = new Map<string, CuratedElementRef>();
  for (const c of curatedEls) {
    curatedById.set(c.id, c);
    const cname = canonicalName(curatedDisplayName(c));
    if (cname && !curatedByCanon.has(cname)) {
      curatedByCanon.set(cname, c);
    }
    const cidCanon = canonicalName(c.id);
    if (cidCanon && !curatedByCanon.has(cidCanon)) {
      curatedByCanon.set(cidCanon, c);
    }
  }

  // Match ingested elements -> curated elements
  const matchedCuratedIds = new Set<string>();
  const ingestedToCuratedId = new Map<string, string>();
  const addedElements: IngestedElement[] = [];

  for (const ing of ingestedEls) {
    const match =
      curatedById.get(ing.id) ??
      curatedByCanon.get(canonicalName(ing.name)) ??
      curatedByCanon.get(canonicalName(ing.id));

    if (match) {
      matchedCuratedIds.add(match.id);
      ingestedToCuratedId.set(ing.id, match.id);
    } else {
      addedElements.push(ing);
    }
  }

  const removedElements = curatedEls.filter((c) => !matchedCuratedIds.has(c.id));

  // Normalize relationships for comparison using unified endpoint keys
  const ingestedIdSet = new Set(ingestedEls.map((e) => e.id));
  const relevantIngestedRels = ingested.relationships.filter(
    (r) => ingestedIdSet.has(r.fromId) && ingestedIdSet.has(r.toId),
  );

  // Map curated endpoint ID -> canonical match key
  const curatedKey = (id: string): string => {
    const el = curatedById.get(id);
    return el ? canonicalName(curatedDisplayName(el)) || canonicalName(el.id) : canonicalName(id);
  };

  const ingestedById = new Map(ingestedEls.map((e) => [e.id, e]));
  const ingestedKey = (id: string): string => {
    const matchedCurId = ingestedToCuratedId.get(id);
    if (matchedCurId) return curatedKey(matchedCurId);
    const el = ingestedById.get(id);
    return el ? canonicalName(el.name) || canonicalName(el.id) : canonicalName(id);
  };

  const curatedEdgePairs = new Map<string, CuratedEdgeRef>();
  for (const edge of existingEdges) {
    const from = edge.fromId ?? edge.from;
    const to = edge.toId ?? edge.to;
    if (!from || !to) continue;
    const pairKey = `${curatedKey(from)}->${curatedKey(to)}`;
    if (!curatedEdgePairs.has(pairKey)) {
      curatedEdgePairs.set(pairKey, edge);
    }
  }

  const matchedEdgeKeys = new Set<string>();
  const addedRelationships: IngestedRelationship[] = [];
  const seenAddedRelPairs = new Set<string>();

  for (const rel of relevantIngestedRels) {
    const pairKey = `${ingestedKey(rel.fromId)}->${ingestedKey(rel.toId)}`;
    if (curatedEdgePairs.has(pairKey)) {
      matchedEdgeKeys.add(pairKey);
    } else if (!seenAddedRelPairs.has(pairKey)) {
      seenAddedRelPairs.add(pairKey);
      addedRelationships.push(rel);
    }
  }

  const removedRelationships: CuratedEdgeRef[] = [];
  for (const [pairKey, edge] of curatedEdgePairs.entries()) {
    if (!matchedEdgeKeys.has(pairKey)) {
      removedRelationships.push(edge);
    }
  }

  const inSyncCount = matchedCuratedIds.size + matchedEdgeKeys.size;
  const totalDiff =
    addedElements.length +
    removedElements.length +
    addedRelationships.length +
    removedRelationships.length;
  const totalUnion = inSyncCount + totalDiff;
  const driftScore = totalUnion === 0 ? 0 : Math.round((totalDiff / totalUnion) * 100);

  // Build suggestedOps ready for applyBoardOps
  const suggestedOps: BoardOp[] = [];
  for (const el of addedElements) {
    const { shape, color } = elementKindToShape(el.kind);
    suggestedOps.push({
      op: 'addNode',
      id: el.id,
      label: el.name,
      shape,
      ...(el.technology ? { subtitle: el.technology } : {}),
      color,
    });
  }

  for (const rel of addedRelationships) {
    const fromRef = ingestedToCuratedId.get(rel.fromId) ?? rel.fromId;
    const toRef = ingestedToCuratedId.get(rel.toId) ?? rel.toId;
    suggestedOps.push({
      op: 'connect',
      from: fromRef,
      to: toRef,
      ...(rel.label || rel.protocol ? { label: rel.label ?? rel.protocol } : {}),
      ...(rel.kind === 'depends_on' ? { dash: 'dashed' } : {}),
    });
  }

  if (includeRemovalsInOps) {
    for (const edge of removedRelationships) {
      const from = edge.fromId ?? edge.from;
      const to = edge.toId ?? edge.to;
      if (edge.id) {
        suggestedOps.push({ op: 'disconnect', id: edge.id });
      } else if (from && to) {
        suggestedOps.push({ op: 'disconnect', from, to });
      }
    }
    for (const el of removedElements) {
      suggestedOps.push({ op: 'removeNode', id: el.id });
    }
  }

  // Build Markdown Report
  const lines: string[] = [
    '# Architecture Drift Report',
    '',
    `- **Drift Score:** ${driftScore}/100 (${driftScore === 0 ? 'In Sync' : driftScore <= 25 ? 'Low Drift' : driftScore <= 60 ? 'Moderate Drift' : 'High Drift'})`,
    `- **In Sync:** ${inSyncCount} (${matchedCuratedIds.size} elements, ${matchedEdgeKeys.size} relationships)`,
    `- **Added in Reality (Undocumented):** ${addedElements.length} elements, ${addedRelationships.length} relationships`,
    `- **Missing from Reality (Stale):** ${removedElements.length} elements, ${removedRelationships.length} relationships`,
    '',
  ];

  if (addedElements.length > 0) {
    lines.push('## Undocumented Elements (Added in Code/Infra)', '');
    lines.push('| Name | Kind | Technology | Provenance |');
    lines.push('| --- | --- | --- | --- |');
    for (const el of addedElements) {
      lines.push(`| ${el.name} | \`${el.kind}\` | ${el.technology ?? '—'} | \`${formatSource(el)}\` |`);
    }
    lines.push('');
  }

  if (removedElements.length > 0) {
    lines.push('## Stale Elements (Removed from Reality)', '');
    lines.push('| ID | Label | Shape |');
    lines.push('| --- | --- | --- |');
    for (const el of removedElements) {
      lines.push(`| \`${el.id}\` | ${curatedDisplayName(el)} | \`${el.shape ?? el.kind ?? 'unknown'}\` |`);
    }
    lines.push('');
  }

  if (addedRelationships.length > 0) {
    lines.push('## Undocumented Relationships', '');
    lines.push('| From | Kind | To | Label | Provenance |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const rel of addedRelationships) {
      const fromName = ingestedById.get(rel.fromId)?.name ?? rel.fromId;
      const toName = ingestedById.get(rel.toId)?.name ?? rel.toId;
      lines.push(`| ${fromName} | \`${rel.kind}\` | ${toName} | ${rel.label ?? '—'} | \`${formatSource(rel)}\` |`);
    }
    lines.push('');
  }

  if (removedRelationships.length > 0) {
    lines.push('## Stale Relationships', '');
    lines.push('| From | To | Label |');
    lines.push('| --- | --- | --- |');
    for (const edge of removedRelationships) {
      lines.push(`| \`${edge.fromId ?? edge.from ?? '?'}\` | \`${edge.toId ?? edge.to ?? '?'}\` | ${edge.label ?? '—'} |`);
    }
    lines.push('');
  }

  return {
    addedElements,
    removedElements,
    addedRelationships,
    removedRelationships,
    inSyncCount,
    driftScore,
    markdownReport: lines.join('\n'),
    suggestedOps,
  };
}

/**
 * Convenience wrapper to run drift detection directly against a NaksaBoardFile or BoardSnapshot.
 */
export function detectBoardDrift(
  docOrSnapshot: NaksaBoardFile | BoardSnapshot,
  ingested: IngestionResult,
  opts?: DriftOptions,
): DriftReport {
  const snapshot: BoardSnapshot =
    'snapshot' in docOrSnapshot ? docOrSnapshot.snapshot : docOrSnapshot;
  return detectDrift(snapshot.diagramNodes, snapshot.connectors, ingested, opts);
}

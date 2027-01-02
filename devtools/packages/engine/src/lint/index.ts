import type { BoardSnapshot, DiagramNode } from '../types.js';
import type { ArchitectureModel, ModelElement } from '../model/types.js';
import type { LayoutQualityScore } from '../layout/types.js';
import { findNodeOverlaps, scoreDiagramLayout } from '../score/index.js';

export type LintSeverity = 'error' | 'warning' | 'info';
export type LintCategory = 'layout' | 'structure' | 'metadata' | 'security';

export interface LintIssue {
  id: string;
  severity: LintSeverity;
  category: LintCategory;
  message: string;
  nodeIds?: string[];
  edgeIds?: string[];
  suggestion?: string;
}

export interface LintArchitectureInput {
  model?: ArchitectureModel;
  snapshot: BoardSnapshot;
  precomputedLayoutScore?: LayoutQualityScore;
}

export interface LintResult {
  passed: boolean;
  score: number;
  issues: LintIssue[];
  layoutScore: LayoutQualityScore;
}

function isContainerShape(shape: string): boolean {
  return shape === 'frame' || shape === 'swimlane';
}

function isUnencryptedHttp(text?: string): boolean {
  if (!text) return false;
  const hasHttp = /\bhttp\b/i.test(text) || /http:\/\//i.test(text);
  if (!hasHttp) return false;
  const hasTls = /\bhttps\b|https:\/\/|\btls\b|\bssl\b|\bmtls\b/i.test(text);
  return !hasTls;
}

/**
 * Finds elementary directed cycles using an explicit heap-stack 3-color DFS
 * (safe on 25,000+ node deep chains with zero V8 call-stack recursion risk).
 */
function findDirectedCycles(
  nodeIds: string[],
  edges: Array<{ from: string; to: string }>,
  maxCycles = 64,
): string[][] {
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) {
    if (e.from !== e.to && adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from)!.push(e.to);
    }
  }

  // 0 = unvisited, 1 = on stack, 2 = done
  const color = new Map<string, number>();
  const stack: string[] = [];
  const stackPos = new Map<string, number>();
  const cycles: string[][] = [];
  const seenSig = new Set<string>();

  for (const startId of nodeIds) {
    if ((color.get(startId) ?? 0) !== 0) continue;
    color.set(startId, 1);
    stackPos.set(startId, 0);
    stack.push(startId);
    const iterStack: Array<{ u: string; nextIdx: number }> = [{ u: startId, nextIdx: 0 }];

    while (iterStack.length > 0) {
      const frame = iterStack[iterStack.length - 1];
      const neighbors = adj.get(frame.u) ?? [];
      if (frame.nextIdx < neighbors.length) {
        const v = neighbors[frame.nextIdx++];
        const c = color.get(v) ?? 0;
        if (c === 1) {
          const idx = stackPos.get(v);
          if (idx !== undefined && cycles.length < maxCycles) {
            const cycle = stack.slice(idx);
            const sig = cycle.length <= 32 ? [...cycle].sort().join(',') : `${cycle[0]}:${cycle.length}:${cycle[cycle.length - 1]}`;
            if (!seenSig.has(sig)) {
              seenSig.add(sig);
              cycles.push(cycle);
            }
          }
        } else if (c === 0) {
          color.set(v, 1);
          stackPos.set(v, stack.length);
          stack.push(v);
          iterStack.push({ u: v, nextIdx: 0 });
        }
      } else {
        iterStack.pop();
        stack.pop();
        stackPos.delete(frame.u);
        color.set(frame.u, 2);
      }
    }
  }
  return cycles;
}

/**
 * Lints a Naksa diagram and optional semantic ArchitectureModel for layout quality,
 * structural graph issues, production metadata completeness, and STRIDE security smells.
 */
export function lintArchitecture(input: LintArchitectureInput): LintResult {
  const { model, snapshot, precomputedLayoutScore } = input;
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  const issues: LintIssue[] = [];

  const layoutScore = precomputedLayoutScore ?? scoreDiagramLayout(snapshot);
  const nodeMap = new Map<string, DiagramNode>(nodes.map((n) => [n.id, n]));

  // 1. Layout overlaps
  const overlaps = findNodeOverlaps(nodes);
  if (overlaps.length > 0) {
    for (const [a, b] of overlaps) {
      issues.push({
        id: 'LAYOUT_NODE_OVERLAP',
        severity: 'error',
        category: 'layout',
        message: `Nodes "${a.label}" and "${b.label}" overlap geometrically.`,
        nodeIds: [a.id, b.id],
        suggestion: 'Run optimizeLayout() or adjust spacing/positions.',
      });
    }
  }

  // 2. Excessive edge crossings
  const crossingThreshold = Math.max(3, Math.floor(connectors.length * 0.35));
  if (layoutScore.edgeCrossings > crossingThreshold) {
    issues.push({
      id: 'LAYOUT_EXCESSIVE_CROSSINGS',
      severity: 'warning',
      category: 'layout',
      message: `Diagram has ${layoutScore.edgeCrossings} edge crossings (threshold: ${crossingThreshold}).`,
      suggestion: 'Run optimizeLayout({ algorithm: "auto" }) or group tightly coupled nodes.',
    });
  }

  // 3. Orphan nodes (non-container nodes with degree 0)
  const containerIds = new Set<string>();
  for (const n of nodes) {
    if (isContainerShape(n.shape)) containerIds.add(n.id);
    if (n.parentId) containerIds.add(n.parentId);
  }
  const leafNodes = nodes.filter((n) => !containerIds.has(n.id));
  if (leafNodes.length > 1) {
    const connectedIds = new Set<string>();
    for (const c of connectors) {
      if (c.fromId) connectedIds.add(c.fromId);
      if (c.toId) connectedIds.add(c.toId);
    }
    for (const n of leafNodes) {
      if (!connectedIds.has(n.id)) {
        issues.push({
          id: 'GRAPH_ORPHAN_NODE',
          severity: 'warning',
          category: 'structure',
          message: `Node "${n.label}" is disconnected (no incoming or outgoing edges).`,
          nodeIds: [n.id],
          suggestion: 'Connect this node to its callers/dependencies or remove it from the view.',
        });
      }
    }
  }

  // 4. Circular dependencies
  const graphNodeIds = leafNodes.map((n) => n.id);
  const graphEdges = connectors
    .filter((c): c is typeof c & { fromId: string; toId: string } => Boolean(c.fromId && c.toId))
    .flatMap((c) =>
      c.startMarker === 'arrow' || c.startMarker === 'open_arrow'
        ? [
            { from: c.fromId, to: c.toId },
            { from: c.toId, to: c.fromId },
          ]
        : [{ from: c.fromId, to: c.toId }],
    );
  const cycles = findDirectedCycles(graphNodeIds, graphEdges);
  for (const cycle of cycles) {
    const previewIds = cycle.length > 10 ? cycle.slice(0, 10) : cycle;
    const labels = previewIds
      .map((id) => nodeMap.get(id)?.label ?? id)
      .join(' → ');
    const suffix = cycle.length > 10 ? ` → … (+${cycle.length - 10} nodes)` : '';
    issues.push({
      id: 'GRAPH_CIRCULAR_DEPENDENCY',
      severity: 'warning',
      category: 'structure',
      message: `Circular dependency detected: ${labels}${suffix} → ${nodeMap.get(cycle[0])?.label ?? cycle[0]}.`,
      nodeIds: cycle.length > 32 ? cycle.slice(0, 32) : cycle,
      suggestion: 'Break the cycle using an async event queue or dependency inversion.',
    });
  }

  // 5. Missing technology / owner on production containers (when model is present)
  const modelElementMap = new Map<string, ModelElement>();
  if (model) {
    for (const el of model.elements) {
      modelElementMap.set(el.id, el);
    }
    for (const el of model.elements) {
      if (el.kind !== 'container' && el.kind !== 'database' && el.kind !== 'queue') continue;
      const isProd = (el.tags ?? []).some((t) => /^(prod|production|tier-0|critical)$/i.test(t));
      if (!el.technology || !el.technology.trim()) {
        issues.push({
          id: 'META_MISSING_TECHNOLOGY',
          severity: isProd ? 'warning' : 'info',
          category: 'metadata',
          message: `${isProd ? 'Production ' : ''}${el.kind} "${el.name}" is missing a technology stack specification.`,
          nodeIds: [el.id],
          suggestion: 'Add a `technology` field (e.g., "Node.js 22", "PostgreSQL 16", "Kafka").',
        });
      }
      if (isProd && (!el.owner || !el.owner.trim())) {
        issues.push({
          id: 'META_MISSING_OWNER',
          severity: 'warning',
          category: 'metadata',
          message: `Production ${el.kind} "${el.name}" has no assigned owner/team.`,
          nodeIds: [el.id],
          suggestion: 'Add an `owner` field (e.g., "team-payments") for operational accountability.',
        });
      }
    }
  }

  // 6. STRIDE security smells
  const reportedDirectDb = new Set<string>();
  const reportedHttp = new Set<string>();

  if (model) {
    for (const rel of model.relationships) {
      if (rel.kind === 'contains') continue;
      const src = modelElementMap.get(rel.fromId);
      const dst = modelElementMap.get(rel.toId);
      if (!src || !dst) continue;

      const srcIsExternal = src.kind === 'external' || src.kind === 'person';
      const dstIsExternal = dst.kind === 'external' || dst.kind === 'person';

      // STRIDE: External / Person connecting directly to Database
      if (srcIsExternal && dst.kind === 'database') {
        const key = `${src.id}->${dst.id}`;
        if (!reportedDirectDb.has(key)) {
          reportedDirectDb.add(key);
          issues.push({
            id: 'STRIDE_DIRECT_DB_ACCESS',
            severity: 'error',
            category: 'security',
            message: `STRIDE (Elevation of Privilege / Tampering): External actor "${src.name}" connects directly to database "${dst.name}" without an API gateway or service layer.`,
            nodeIds: [src.id, dst.id],
            edgeIds: [rel.id],
            suggestion: 'Route access through an authenticated API Gateway or backend service.',
          });
        }
      }

      // STRIDE: Unencrypted HTTP on external or cross-boundary edge
      const crossesBoundary = srcIsExternal || dstIsExternal || src.parentId !== dst.parentId;
      const combinedProto = [rel.protocol, rel.technology, rel.label].filter(Boolean).join(' ');
      if (crossesBoundary && isUnencryptedHttp(combinedProto)) {
        const key = `${rel.id}`;
        if (!reportedHttp.has(key)) {
          reportedHttp.add(key);
          issues.push({
            id: 'STRIDE_UNENCRYPTED_EXTERNAL',
            severity: 'error',
            category: 'security',
            message: `STRIDE (Information Disclosure): Unencrypted HTTP detected on boundary-crossing link "${src.name}" → "${dst.name}" (${combinedProto}).`,
            nodeIds: [src.id, dst.id],
            edgeIds: [rel.id],
            suggestion: 'Upgrade transport to HTTPS / TLS 1.3 or mTLS.',
          });
        }
      }
    }
  } else {
    // Fallback snapshot-level STRIDE checks when no ArchitectureModel is provided
    for (const c of connectors) {
      if (!c.fromId || !c.toId) continue;
      const src = nodeMap.get(c.fromId);
      const dst = nodeMap.get(c.toId);
      if (!src || !dst) continue;

      const srcIsExternal =
        src.shape === 'c4_person' ||
        (src.shape === 'sw_cloud' && src.strokeStyle === 'dashed');
      const dstIsDb = dst.shape === 'database';

      if (srcIsExternal && dstIsDb) {
        issues.push({
          id: 'STRIDE_DIRECT_DB_ACCESS',
          severity: 'error',
          category: 'security',
          message: `STRIDE (Elevation of Privilege / Tampering): External actor "${src.label}" connects directly to database "${dst.label}".`,
          nodeIds: [src.id, dst.id],
          edgeIds: [c.id],
          suggestion: 'Route access through an authenticated API Gateway or backend service.',
        });
      }

      const dstIsExternal =
        dst.shape === 'c4_person' ||
        (dst.shape === 'sw_cloud' && dst.strokeStyle === 'dashed');
      const crossesExternalBoundary = srcIsExternal || dstIsExternal;
      const crossesInternalBoundary = !crossesExternalBoundary && src.parentId !== dst.parentId;
      if ((crossesExternalBoundary || crossesInternalBoundary) && isUnencryptedHttp(c.label)) {
        issues.push({
          id: 'STRIDE_UNENCRYPTED_EXTERNAL',
          severity: crossesExternalBoundary ? 'error' : 'info',
          category: 'security',
          message: crossesExternalBoundary
            ? `STRIDE (Information Disclosure): Unencrypted HTTP detected on external link "${src.label}" → "${dst.label}" (${c.label}).`
            : `STRIDE (Defense in Depth): Plaintext HTTP on internal boundary link "${src.label}" → "${dst.label}" (${c.label}). Consider mTLS if crossing untrusted networks.`,
          nodeIds: [src.id, dst.id],
          edgeIds: [c.id],
          suggestion: crossesExternalBoundary
            ? 'Upgrade transport to HTTPS / TLS 1.3 or mTLS.'
            : 'Verify this link runs on a private/isolated bridge network, or enable mTLS.',
        });
      }
    }
  }

  // Compute composite lint score (0–100)
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  let score = layoutScore.overallScore;
  score -= errorCount * 15;
  score -= warningCount * 5;
  score -= infoCount * 1;
  score = Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;

  return {
    passed: errorCount === 0,
    score,
    issues,
    layoutScore,
  };
}

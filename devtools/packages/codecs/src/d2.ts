import type { ShapeKind } from '@naksa/engine';
import {
  sanitizeId,
  type CodecEdge,
  type CodecGraph,
  type CodecGroup,
  type CodecNode,
} from './graph.js';

function stripQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function d2ShapeToNaksa(raw: string): ShapeKind {
  switch (raw.trim().toLowerCase()) {
    case 'cylinder':
    case 'stored_data':
      return 'database';
    case 'person':
      return 'c4_person';
    case 'cloud':
      return 'sw_cloud';
    case 'queue':
      return 'sw_queue';
    case 'hexagon':
      return 'preparation';
    case 'diamond':
      return 'decision';
    case 'circle':
      return 'circle_event';
    case 'oval':
      return 'terminator';
    case 'document':
    case 'page':
      return 'document';
    case 'parallelogram':
      return 'io_data';
    case 'rectangle':
    case 'square':
      return 'process';
    default:
      return 'rounded_process';
  }
}

function naksaShapeToD2(shape?: string): string | null {
  switch (shape) {
    case 'database':
      return 'cylinder';
    case 'c4_person':
      return 'person';
    case 'sw_cloud':
      return 'cloud';
    case 'sw_queue':
      return 'queue';
    case 'preparation':
    case 'sw_gateway':
      return 'hexagon';
    case 'decision':
      return 'diamond';
    case 'circle_event':
      return 'circle';
    case 'terminator':
      return 'oval';
    case 'document':
      return 'document';
    case 'io_data':
      return 'parallelogram';
    default:
      return null;
  }
}

interface ScopeEntry {
  id: string;
  label: string;
  parentId?: string;
  shape?: ShapeKind;
  fill?: string;
  color?: string;
  hasChildren: boolean;
}

function stripD2Comment(line: string): string {
  let inQuote = false;
  let qChar = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === qChar) inQuote = false;
    } else if (ch === '"' || ch === "'") {
      inQuote = true;
      qChar = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function qualifyId(rawId: string, scopeStack: ScopeEntry[]): string {
  const cleaned = rawId
    .split('.')
    .map((p) => sanitizeId(stripQuotes(p)))
    .join('_');
  if (rawId.includes('.') || scopeStack.length === 0) {
    return cleaned;
  }
  const parent = scopeStack[scopeStack.length - 1];
  return `${parent.id}_${cleaned}`;
}

/**
 * Parse D2 diagram language into a `CodecGraph`.
 */
export function parseD2ToGraph(input: string): CodecGraph {
  const entries = new Map<string, ScopeEntry>();
  const edges: CodecEdge[] = [];
  const scopeStack: ScopeEntry[] = [];
  let direction: 'LR' | 'TB' = 'LR';
  let title = 'D2 Diagram';

  const ensureEntry = (
    id: string,
    label?: string,
    parentId?: string,
    overwriteLabel = true,
  ): ScopeEntry => {
    let existing = entries.get(id);
    if (!existing) {
      existing = {
        id,
        label: label || id.split('_').pop() || id,
        ...(parentId ? { parentId } : {}),
        hasChildren: false,
      };
      entries.set(id, existing);
      if (parentId) {
        const parent = entries.get(parentId);
        if (parent) parent.hasChildren = true;
      }
    } else if (label && overwriteLabel) {
      existing.label = label;
    }
    return existing;
  };

  // Expand single-line `{ ... }` blocks onto separate statements
  const expandedLines: string[] = [];
  for (const raw of input.replace(/\r\n/g, '\n').split('\n')) {
    const noComment = stripD2Comment(raw).trim();
    if (!noComment) continue;

    // Handle inline single-line block: foo: Bar { shape: cylinder }
    const inlineBlock = noComment.match(/^([^{}]+)\{\s*([^{}]+)\s*\}$/);
    if (inlineBlock) {
      expandedLines.push(`${inlineBlock[1].trim()} {`);
      for (const stmt of inlineBlock[2].split(';')) {
        if (stmt.trim()) expandedLines.push(stmt.trim());
      }
      expandedLines.push('}');
      continue;
    }
    expandedLines.push(noComment);
  }

  for (const line of expandedLines) {
    if (line === '}') {
      scopeStack.pop();
      continue;
    }

    // Top-level direction
    const dirMatch = line.match(/^direction\s*:\s*(right|left|down|up)$/i);
    if (dirMatch) {
      const d = dirMatch[1].toLowerCase();
      direction = d === 'down' || d === 'up' ? 'TB' : 'LR';
      continue;
    }

    // Inside a scope: property assignment like shape: cylinder, style.fill: "#fff", label: Foo
    const currentScope = scopeStack[scopeStack.length - 1];
    if (currentScope) {
      const shapeMatch = line.match(/^shape\s*:\s*(.+)$/i);
      if (shapeMatch) {
        currentScope.shape = d2ShapeToNaksa(stripQuotes(shapeMatch[1]));
        continue;
      }
      const styleFillMatch = line.match(/^style\.fill\s*:\s*(.+)$/i);
      if (styleFillMatch) {
        currentScope.fill = stripQuotes(styleFillMatch[1]);
        continue;
      }
      const styleStrokeMatch = line.match(/^style\.stroke\s*:\s*(.+)$/i);
      if (styleStrokeMatch) {
        currentScope.color = stripQuotes(styleStrokeMatch[1]);
        continue;
      }
      const labelMatch = line.match(/^label\s*:\s*(.+)$/i);
      if (labelMatch) {
        currentScope.label = stripQuotes(labelMatch[1]);
        continue;
      }
      if (/^style\b/i.test(line)) {
        // Handle nested style { ... } block gracefully
        if (line.endsWith('{')) {
          scopeStack.push({ id: '__style__', label: '', hasChildren: false });
        }
        continue;
      }
    }

    // Skip lines inside dummy style block
    if (currentScope?.id === '__style__') {
      const parentReal = scopeStack[scopeStack.length - 2];
      if (parentReal) {
        const fillM = line.match(/^fill\s*:\s*(.+)$/i);
        if (fillM) parentReal.fill = stripQuotes(fillM[1]);
        const strokeM = line.match(/^stroke\s*:\s*(.+)$/i);
        if (strokeM) parentReal.color = stripQuotes(strokeM[1]);
      }
      continue;
    }

    // Edge statement: a -> b: label, a <-> b, a <- b, a -- b (possibly with trailing `{`)
    const edgeMatch = line.match(
      /^([A-Za-z0-9_.\-"' ]+?)\s*(<->|->|<-|--)\s*([A-Za-z0-9_.\-"' ]+?)(?:\s*:\s*([^{]+?))?(?:\s*\{)?$/,
    );
    if (edgeMatch) {
      const rawLeft = edgeMatch[1].trim();
      const op = edgeMatch[2];
      const rawRight = edgeMatch[3].trim();
      const label = edgeMatch[4] ? stripQuotes(edgeMatch[4]) : undefined;
      const opensBlock = line.endsWith('{');

      const parentId = currentScope?.id;
      const leftId = qualifyId(rawLeft, scopeStack);
      const rightId = qualifyId(rawRight, scopeStack);

      // Ensure nodes exist (for dotted paths, resolve parent group if present)
      const ensurePathNode = (rawRef: string, fullId: string) => {
        if (rawRef.includes('.')) {
          const parts = rawRef.split('.').map((p) => sanitizeId(stripQuotes(p)));
          let acc = '';
          let prev: string | undefined;
          for (let i = 0; i < parts.length; i++) {
            acc = acc ? `${acc}_${parts[i]}` : parts[i];
            ensureEntry(acc, stripQuotes(rawRef.split('.')[i]), prev, false);
            prev = acc;
          }
        } else {
          ensureEntry(fullId, stripQuotes(rawRef), parentId, false);
        }
      };

      ensurePathNode(rawLeft, leftId);
      ensurePathNode(rawRight, rightId);

      const from = op === '<-' ? rightId : leftId;
      const to = op === '<-' ? leftId : rightId;
      edges.push({
        from,
        to,
        ...(label ? { label } : {}),
        ...(op === '<->' ? { startMarker: 'arrow', endMarker: 'arrow' } : {}),
        ...(op === '--' ? { endMarker: 'none' } : { endMarker: 'arrow' }),
      });

      if (opensBlock) {
        scopeStack.push({ id: '__edge__', label: '', hasChildren: false });
      }
      continue;
    }

    // Skip edge attribute blocks
    if (currentScope?.id === '__edge__') {
      continue;
    }

    // Dotted property assignment on existing node: db.shape: cylinder
    const dottedProp = line.match(/^([A-Za-z0-9_.-]+)\.(shape|style\.fill|style\.stroke|label)\s*:\s*(.+)$/i);
    if (dottedProp) {
      const targetId = qualifyId(dottedProp[1], scopeStack);
      const entry = ensureEntry(targetId, dottedProp[1].split('.').pop(), currentScope?.id);
      const prop = dottedProp[2].toLowerCase();
      const val = stripQuotes(dottedProp[3]);
      if (prop === 'shape') entry.shape = d2ShapeToNaksa(val);
      else if (prop === 'style.fill') entry.fill = val;
      else if (prop === 'style.stroke') entry.color = val;
      else if (prop === 'label') entry.label = val;
      continue;
    }

    // Block open: id: Label {   OR   id {
    const blockOpen = line.match(/^([A-Za-z0-9_.\-"' ]+?)(?:\s*:\s*([^{]+?))?\s*\{$/);
    if (blockOpen) {
      const rawKey = blockOpen[1].trim();
      const rawLabel = blockOpen[2] ? stripQuotes(blockOpen[2]) : stripQuotes(rawKey);
      const fullId = qualifyId(rawKey, scopeStack);
      const entry = ensureEntry(fullId, rawLabel, currentScope?.id);
      scopeStack.push(entry);
      continue;
    }

    // Simple node declaration: id: Label  OR  id
    const declMatch = line.match(/^([A-Za-z0-9_.\-"' ]+?)(?:\s*:\s*(.+))?$/);
    if (declMatch) {
      const rawKey = declMatch[1].trim();
      if (rawKey === 'title' && declMatch[2]) {
        title = stripQuotes(declMatch[2]);
        continue;
      }
      const rawLabel = declMatch[2] ? stripQuotes(declMatch[2]) : stripQuotes(rawKey);
      const fullId = qualifyId(rawKey, scopeStack);
      ensureEntry(fullId, rawLabel, currentScope?.id);
    }
  }

  const groups: CodecGroup[] = [];
  const nodes: CodecNode[] = [];

  for (const entry of entries.values()) {
    if (entry.hasChildren) {
      groups.push({
        id: entry.id,
        label: entry.label,
        ...(entry.parentId ? { parentId: entry.parentId } : {}),
        ...(entry.color ? { color: entry.color } : {}),
        ...(entry.fill ? { fill: entry.fill } : {}),
      });
    } else {
      nodes.push({
        id: entry.id,
        label: entry.label,
        shape: entry.shape ?? 'rounded_process',
        ...(entry.parentId ? { groupId: entry.parentId } : {}),
        ...(entry.color ? { color: entry.color } : {}),
        ...(entry.fill ? { fill: entry.fill } : {}),
      });
    }
  }

  return {
    title,
    diagramType: 'flowchart',
    direction,
    nodes,
    edges,
    groups,
  };
}

function escapeD2Label(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/"/g, "'").replace(/\n/g, ' ');
}

/**
 * Export a `CodecGraph` to clean D2 syntax preserving nested `{ ... }` containers,
 * shapes, and labeled connections.
 */
export function exportGraphToD2(graph: CodecGraph): string {
  const lines: string[] = [`direction: ${graph.direction === 'TB' ? 'down' : 'right'}`];

  const groupMap = new Map<string, CodecGroup>(graph.groups.map((g) => [g.id, g]));
  const nodePathById = new Map<string, string>();

  const buildGroupPath = (groupId: string): string => {
    const parts: string[] = [];
    let curr = groupMap.get(groupId);
    const seen = new Set<string>();
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      parts.unshift(sanitizeId(curr.id));
      curr = curr.parentId ? groupMap.get(curr.parentId) : undefined;
    }
    return parts.join('.');
  };

  const nodeByGroup = new Map<string | undefined, CodecNode[]>();
  for (const n of graph.nodes) {
    if (!nodeByGroup.has(n.groupId)) nodeByGroup.set(n.groupId, []);
    nodeByGroup.get(n.groupId)!.push(n);
    const localId = sanitizeId(n.id);
    nodePathById.set(n.id, n.groupId ? `${buildGroupPath(n.groupId)}.${localId}` : localId);
  }

  const childGroupsByParent = new Map<string | undefined, CodecGroup[]>();
  for (const g of graph.groups) {
    if (!childGroupsByParent.has(g.parentId)) childGroupsByParent.set(g.parentId, []);
    childGroupsByParent.get(g.parentId)!.push(g);
  }

  const emitNode = (n: CodecNode, indent: string): void => {
    const localId = sanitizeId(n.id);
    const lbl = escapeD2Label(n.label);
    const d2Shape = naksaShapeToD2(n.shape);
    if (d2Shape) {
      lines.push(`${indent}${localId}: "${lbl}" {`);
      lines.push(`${indent}  shape: ${d2Shape}`);
      lines.push(`${indent}}`);
    } else {
      lines.push(`${indent}${localId}: "${lbl}"`);
    }
  };

  const emitGroup = (g: CodecGroup, indent: string): void => {
    lines.push(`${indent}${sanitizeId(g.id)}: "${escapeD2Label(g.label)}" {`);
    for (const n of nodeByGroup.get(g.id) ?? []) emitNode(n, `${indent}  `);
    for (const sub of childGroupsByParent.get(g.id) ?? []) emitGroup(sub, `${indent}  `);
    lines.push(`${indent}}`);
  };

  for (const n of nodeByGroup.get(undefined) ?? []) emitNode(n, '');
  for (const g of childGroupsByParent.get(undefined) ?? []) emitGroup(g, '');

  for (const e of graph.edges) {
    const fromPath = nodePathById.get(e.from) ?? sanitizeId(e.from);
    const toPath = nodePathById.get(e.to) ?? sanitizeId(e.to);
    const isBi = e.startMarker && e.startMarker !== 'none' && e.endMarker !== 'none';
    const op = isBi ? '<->' : e.endMarker === 'none' ? '--' : '->';
    lines.push(`${fromPath} ${op} ${toPath}${e.label ? `: "${escapeD2Label(e.label)}"` : ''}`);
  }

  return `${lines.join('\n')}\n`;
}

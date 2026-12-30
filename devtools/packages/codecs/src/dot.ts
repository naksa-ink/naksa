import type { DashStyle, ShapeKind } from '@naksa/engine';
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
    return t.slice(1, -1).replace(/\\n/g, ' ').replace(/\\"/g, '"');
  }
  return t;
}

function parseDotAttrs(attrBlock: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^,\s;\]]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrBlock)) !== null) {
    const key = m[1].toLowerCase();
    const val = (m[2] ?? m[3] ?? m[4] ?? '').replace(/\\n/g, ' ').replace(/\\"/g, '"');
    attrs[key] = val;
  }
  return attrs;
}

function dotShapeToNaksa(shape?: string): ShapeKind {
  switch ((shape ?? '').toLowerCase()) {
    case 'cylinder':
      return 'database';
    case 'diamond':
    case 'mdiamond':
      return 'decision';
    case 'ellipse':
    case 'oval':
      return 'terminator';
    case 'circle':
    case 'doublecircle':
      return 'circle_event';
    case 'hexagon':
      return 'preparation';
    case 'parallelogram':
      return 'io_data';
    case 'note':
    case 'folder':
      return 'document';
    case 'box':
    case 'rect':
    case 'rectangle':
      return 'process';
    default:
      return 'rounded_process';
  }
}

function naksaShapeToDot(shape?: string): string {
  switch (shape) {
    case 'database':
      return 'cylinder';
    case 'decision':
      return 'diamond';
    case 'terminator':
      return 'oval';
    case 'circle_event':
      return 'circle';
    case 'preparation':
    case 'sw_gateway':
      return 'hexagon';
    case 'io_data':
      return 'parallelogram';
    case 'document':
      return 'note';
    case 'process':
      return 'box';
    default:
      return 'box';
  }
}

function stripDotComments(input: string): string {
  return input
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n');
}

/**
 * Parse Graphviz DOT (`digraph` / `graph`, `subgraph cluster_*`, node/edge attributes)
 * into a `CodecGraph`.
 */
export function parseDotToGraph(input: string): CodecGraph {
  const cleaned = stripDotComments(input).replace(/\r\n/g, '\n');
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  const groups: CodecGroup[] = [];
  const groupStack: CodecGroup[] = [];
  let title = 'Graphviz DOT Diagram';
  let direction: 'LR' | 'TB' = 'TB';
  let isDirected = true;

  const headerMatch = cleaned.match(/^\s*(?:strict\s+)?(digraph|graph)\s+([A-Za-z0-9_"]+)?\s*\{/i);
  if (headerMatch) {
    isDirected = headerMatch[1].toLowerCase() === 'digraph';
    if (headerMatch[2]) {
      const name = stripQuotes(headerMatch[2]);
      if (name && name !== 'G') title = name;
    }
  }

  const ensureNode = (rawId: string, attrs?: Record<string, string>): CodecNode => {
    const id = sanitizeId(stripQuotes(rawId));
    const currentGroup = groupStack[groupStack.length - 1];
    let existing = nodeMap.get(id);
    if (!existing) {
      existing = {
        id,
        label: attrs?.label || stripQuotes(rawId),
        shape: attrs?.shape ? dotShapeToNaksa(attrs.shape) : 'rounded_process',
        ...(currentGroup ? { groupId: currentGroup.id } : {}),
        ...(attrs?.color ? { color: attrs.color } : {}),
        ...(attrs?.fillcolor ? { fill: attrs.fillcolor } : {}),
      };
      nodeMap.set(id, existing);
    } else if (attrs) {
      if (attrs.label) existing.label = attrs.label;
      if (attrs.shape) existing.shape = dotShapeToNaksa(attrs.shape);
      if (attrs.color) existing.color = attrs.color;
      if (attrs.fillcolor) existing.fill = attrs.fillcolor;
      if (currentGroup && !existing.groupId) existing.groupId = currentGroup.id;
    }
    return existing;
  };

  // Extract body inside outermost { ... }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const body =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace + 1, lastBrace)
      : cleaned;

  // Tokenize line-by-line (also splitting semicolon-separated statements on a line)
  const rawStmts: string[] = [];
  for (const line of body.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (t.includes('{') || t === '}') {
      rawStmts.push(t);
    } else {
      for (const part of t.split(';')) {
        if (part.trim()) rawStmts.push(part.trim());
      }
    }
  }

  for (const stmt of rawStmts) {
    if (stmt === '}') {
      groupStack.pop();
      continue;
    }

    // Subgraph open: subgraph cluster_vpc {
    const sgMatch = stmt.match(/^subgraph\s+([A-Za-z0-9_"]+)?\s*\{$/i);
    if (sgMatch) {
      const rawName = sgMatch[1] ? stripQuotes(sgMatch[1]) : `cluster_${groups.length + 1}`;
      const id = sanitizeId(rawName.replace(/^cluster_?/i, '') || rawName);
      const parent = groupStack[groupStack.length - 1];
      const grp: CodecGroup = {
        id,
        label: rawName.replace(/^cluster_?/i, '') || rawName,
        ...(parent ? { parentId: parent.id } : {}),
      };
      groups.push(grp);
      groupStack.push(grp);
      continue;
    }

    // Graph or subgraph attribute: rankdir=LR, label="VPC", color="..."
    const attrAssign = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
    if (attrAssign && !stmt.includes('->') && !stmt.includes('--') && !stmt.includes('[')) {
      const key = attrAssign[1].toLowerCase();
      const val = stripQuotes(attrAssign[2]);
      const currentGroup = groupStack[groupStack.length - 1];
      if (key === 'rankdir') {
        direction = val.toUpperCase() === 'LR' || val.toUpperCase() === 'RL' ? 'LR' : 'TB';
      } else if (key === 'label') {
        if (currentGroup) currentGroup.label = val;
        else title = val;
      } else if (key === 'color' && currentGroup) {
        currentGroup.color = val;
      } else if (key === 'fillcolor' && currentGroup) {
        currentGroup.fill = val;
      }
      continue;
    }

    // Skip default attr statements like node [...], edge [...], graph [...]
    if (/^(graph|node|edge)\s*\[/i.test(stmt)) {
      const m = stmt.match(/^graph\s*\[([\s\S]*)\]$/i);
      if (m) {
        const a = parseDotAttrs(m[1]);
        if (a.rankdir) {
          direction = a.rankdir.toUpperCase() === 'LR' || a.rankdir.toUpperCase() === 'RL' ? 'LR' : 'TB';
        }
        if (a.label) {
          const currentGroup = groupStack[groupStack.length - 1];
          if (currentGroup) currentGroup.label = a.label;
          else title = a.label;
        }
      }
      continue;
    }

    // Edge statement: a -> b -> c [label="...", style=dashed]
    const edgeOp = isDirected ? '->' : '--';
    if (stmt.includes('->') || stmt.includes('--')) {
      const attrIdx = stmt.indexOf('[');
      const edgePart = (attrIdx !== -1 ? stmt.slice(0, attrIdx) : stmt).trim();
      const attrPart = attrIdx !== -1 ? stmt.slice(attrIdx + 1, stmt.lastIndexOf(']')) : '';
      const attrs = attrPart ? parseDotAttrs(attrPart) : {};
      const parts = edgePart
        .split(/\s*(?:->|--)\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 2) {
        const dash: DashStyle | undefined =
          attrs.style === 'dashed' ? 'dashed' : attrs.style === 'dotted' ? 'dotted' : undefined;
        const isBi = attrs.dir === 'both';
        const isNone = attrs.dir === 'none' || (!isDirected && edgeOp === '--');
        for (let i = 0; i < parts.length - 1; i++) {
          const fromNode = ensureNode(parts[i]);
          const toNode = ensureNode(parts[i + 1]);
          edges.push({
            from: fromNode.id,
            to: toNode.id,
            ...(attrs.label ? { label: attrs.label } : {}),
            ...(dash ? { dash } : {}),
            ...(isBi ? { startMarker: 'arrow', endMarker: 'arrow' } : {}),
            endMarker: isNone ? 'none' : 'arrow',
            ...(attrs.color ? { color: attrs.color } : {}),
          });
        }
        continue;
      }
    }

    // Node statement: id [label="...", shape=cylinder]
    const nodeMatch = stmt.match(/^("[^"]+"|[A-Za-z0-9_.-]+)(?:\s*\[([\s\S]*)\])?$/);
    if (nodeMatch) {
      const attrs = nodeMatch[2] ? parseDotAttrs(nodeMatch[2]) : {};
      ensureNode(nodeMatch[1], attrs);
    }
  }

  return {
    title,
    diagramType: 'flowchart',
    direction,
    nodes: Array.from(nodeMap.values()),
    edges,
    groups,
  };
}

function escapeDot(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/**
 * Export a `CodecGraph` to clean Graphviz DOT (`digraph`) syntax with
 * `subgraph cluster_*` boundaries, shapes, and edge labels.
 */
export function exportGraphToDot(graph: CodecGraph): string {
  const lines: string[] = [
    `digraph "${escapeDot(graph.title)}" {`,
    `  rankdir=${graph.direction};`,
    '  node [shape=box, style=rounded];',
  ];

  const nodeByGroup = new Map<string | undefined, CodecNode[]>();
  for (const n of graph.nodes) {
    if (!nodeByGroup.has(n.groupId)) nodeByGroup.set(n.groupId, []);
    nodeByGroup.get(n.groupId)!.push(n);
  }
  const childGroupsByParent = new Map<string | undefined, CodecGroup[]>();
  for (const g of graph.groups) {
    if (!childGroupsByParent.has(g.parentId)) childGroupsByParent.set(g.parentId, []);
    childGroupsByParent.get(g.parentId)!.push(g);
  }

  const emitNode = (n: CodecNode, indent: string): void => {
    const attrs: string[] = [
      `label="${escapeDot(n.label)}"`,
      `shape=${naksaShapeToDot(n.shape)}`,
    ];
    if (n.color) attrs.push(`color="${escapeDot(n.color)}"`);
    if (n.fill) attrs.push(`fillcolor="${escapeDot(n.fill)}"`);
    lines.push(`${indent}${sanitizeId(n.id)} [${attrs.join(', ')}];`);
  };

  const emitGroup = (g: CodecGroup, indent: string): void => {
    lines.push(`${indent}subgraph cluster_${sanitizeId(g.id)} {`);
    lines.push(`${indent}  label="${escapeDot(g.label)}";`);
    for (const n of nodeByGroup.get(g.id) ?? []) emitNode(n, `${indent}  `);
    for (const sub of childGroupsByParent.get(g.id) ?? []) emitGroup(sub, `${indent}  `);
    lines.push(`${indent}}`);
  };

  for (const n of nodeByGroup.get(undefined) ?? []) emitNode(n, '  ');
  for (const g of childGroupsByParent.get(undefined) ?? []) emitGroup(g, '  ');

  for (const e of graph.edges) {
    const attrs: string[] = [];
    if (e.label) attrs.push(`label="${escapeDot(e.label)}"`);
    if (e.dash === 'dashed') attrs.push('style=dashed');
    else if (e.dash === 'dotted') attrs.push('style=dotted');
    if (e.startMarker && e.startMarker !== 'none' && e.endMarker !== 'none') {
      attrs.push('dir=both');
    } else if (e.endMarker === 'none') {
      attrs.push('dir=none');
    }
    const attrStr = attrs.length > 0 ? ` [${attrs.join(', ')}]` : '';
    lines.push(`  ${sanitizeId(e.from)} -> ${sanitizeId(e.to)}${attrStr};`);
  }

  lines.push('}');
  return `${lines.join('\n')}\n`;
}

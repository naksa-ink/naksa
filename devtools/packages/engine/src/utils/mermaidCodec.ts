import type { Connector, DiagramNode, ShapeKind } from '../types.js';
import { getShapeDef } from '../geometry/shapes.js';
import { autoLayoutNodes } from '../geometry/autoLayout.js';

function parseNodeToken(raw: string): { key: string; label: string; shape: ShapeKind } {
  const s = raw.trim();
  const patterns: Array<{ re: RegExp; shape: ShapeKind }> = [
    { re: /^([A-Za-z0-9_.-]+)\s*\(\[([^\]]+)\]\)$/, shape: 'terminator' },
    { re: /^([A-Za-z0-9_.-]+)\s*\(\(([^)]+)\)\)$/, shape: 'circle_event' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[\(([^)]+)\)\]$/, shape: 'database' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[\[([^\]]+)\]\]$/, shape: 'subroutine' },
    { re: /^([A-Za-z0-9_.-]+)\s*\{\{([^}]+)\}\}$/, shape: 'preparation' },
    { re: /^([A-Za-z0-9_.-]+)\s*\{([^}]+)\}$/, shape: 'decision' },
    { re: /^([A-Za-z0-9_.-]+)\s*\(([^)]+)\)$/, shape: 'rounded_process' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[\/([^/]+)\/\]$/, shape: 'io_data' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[([^\]]+)\]$/, shape: 'process' },
  ];
  for (const { re, shape } of patterns) {
    const m = s.match(re);
    if (m) {
      return { key: m[1], label: m[2].replace(/^["']|["']$/g, '').trim(), shape };
    }
  }
  const cleanKey = s.replace(/[^A-Za-z0-9_.-]/g, '') || `N${Math.floor(Math.random() * 999)}`;
  return { key: cleanKey, label: cleanKey, shape: 'process' };
}

/**
 * Parses Mermaid flowchart/graph syntax into Naksa DiagramNodes + Connectors
 * and applies clean layered auto-layout in the declared direction (TD/TB or LR/RL).
 */
export function parseMermaidToGraph(source: string): {
  nodes: DiagramNode[];
  connectors: Connector[];
  direction: 'TB' | 'LR';
} {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));

  let direction: 'TB' | 'LR' = 'LR';
  const nodeMap = new Map<string, DiagramNode>();
  const connectors: Connector[] = [];

  const ensureNode = (token: string): DiagramNode => {
    const parsed = parseNodeToken(token);
    const existing = nodeMap.get(parsed.key);
    if (existing) {
      if (parsed.label !== parsed.key && existing.label === parsed.key) {
        existing.label = parsed.label;
        existing.shape = parsed.shape;
      }
      return existing;
    }
    const def = getShapeDef(parsed.shape);
    const nd: DiagramNode = {
      id: parsed.key,
      kind: 'diagram_node',
      shape: parsed.shape,
      label: parsed.label,
      color:
        parsed.shape === 'decision'
          ? 'amber'
          : parsed.shape === 'terminator'
            ? 'indigo'
            : parsed.shape === 'database'
              ? 'emerald'
              : 'neutral',
      x: 0,
      y: 0,
      w: Math.max(def.w, Math.min(240, parsed.label.length * 8 + 44)),
      h: def.h,
    };
    nodeMap.set(parsed.key, nd);
    return nd;
  };

  for (const line of lines) {
    const header = line.match(/^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i);
    if (header) {
      const dir = header[1].toUpperCase();
      direction = dir === 'TD' || dir === 'TB' || dir === 'BT' ? 'TB' : 'LR';
      continue;
    }
    if (/^(?:subgraph|end|classDef|class|style|linkStyle)\b/i.test(line)) {
      continue;
    }

    // Edge patterns: A -->|label| B, A -- label --> B, A -.-> B, A ==> B, A --- B
    const edgeRe =
      /^(.+?)\s*(-->|-\.->|==>|---|-\.-|--\s+([^->]+?)\s*-->)\s*(?:\|([^|]+)\|)?\s*(.+)$/;
    const m = line.match(edgeRe);
    if (m) {
      const leftRaw = m[1];
      const op = m[2];
      const inlineLabel = m[3];
      const pipeLabel = m[4];
      const rightRaw = m[5];
      const src = ensureNode(leftRaw);
      const dst = ensureNode(rightRaw);
      const label = (pipeLabel || inlineLabel || '').trim();
      const isDashed = op.includes('.');
      const isThick = op.includes('==');
      const hasArrow = op.includes('>');
      connectors.push({
        id: `edge-${connectors.length + 1}`,
        kind: 'connector',
        fromId: src.id,
        toId: dst.id,
        fromPort: 'auto',
        toPort: 'auto',
        label: label || undefined,
        routing: 'ortho',
        dash: isDashed ? 'dashed' : 'solid',
        width: isThick ? 2.6 : 1.75,
        startMarker: 'none',
        endMarker: hasArrow ? 'arrow' : 'none',
      });
      continue;
    }

    // Standalone node declaration
    if (/^[A-Za-z0-9_.-]+\s*[\[\(\{]/.test(line)) {
      ensureNode(line);
    }
  }

  const rawNodes = Array.from(nodeMap.values());
  const laidOut = autoLayoutNodes(rawNodes, connectors, direction);
  return { nodes: laidOut, connectors, direction };
}

/**
 * Exports a Naksa scene graph into clean Mermaid flowchart syntax.
 */
export function exportGraphToMermaid(
  nodes: DiagramNode[],
  connectors: Connector[],
  direction: 'TB' | 'LR' = 'LR',
): string {
  const cleanNodes = nodes.filter(
    (n) => n.shape !== 'frame' && n.shape !== 'swimlane',
  );
  if (cleanNodes.length === 0) {
    return `flowchart ${direction}`;
  }

  const keyById = new Map<string, string>();
  const usedKeys = new Set<string>();
  cleanNodes.forEach((n, idx) => {
    const safe = /^[A-Za-z][A-Za-z0-9_]*$/.test(n.id) ? n.id : `N${idx + 1}`;
    let candidate = safe;
    let suffix = 2;
    while (usedKeys.has(candidate)) {
      candidate = `${safe}_${suffix++}`;
    }
    usedKeys.add(candidate);
    keyById.set(n.id, candidate);
  });

  const formatNode = (n: DiagramNode): string => {
    const k = keyById.get(n.id) || 'N';
    const lbl = (n.label || 'Node').replace(/["\n]/g, ' ').trim();
    switch (n.shape) {
      case 'terminator':
        return `${k}(["${lbl}"])`;
      case 'decision':
        return `${k}{"${lbl}"}`;
      case 'database':
        return `${k}[("${lbl}")]`;
      case 'circle_event':
        return `${k}(("${lbl}"))`;
      case 'rounded_process':
        return `${k}("${lbl}")`;
      case 'subroutine':
        return `${k}[["${lbl}"]]`;
      case 'io_data':
        return `${k}[/"${lbl}"/]`;
      default:
        return `${k}["${lbl}"]`;
    }
  };

  const lines: string[] = [`flowchart ${direction}`];
  for (const n of cleanNodes) {
    lines.push(`  ${formatNode(n)}`);
  }
  for (const c of connectors) {
    if (!c.fromId || !c.toId) continue;
    const fk = keyById.get(c.fromId);
    const tk = keyById.get(c.toId);
    if (!fk || !tk) continue;
    const op =
      c.dash === 'dashed' || c.dash === 'dotted'
        ? c.endMarker === 'none'
          ? '-.-'
          : '-.->'
        : c.endMarker === 'none'
          ? '---'
          : '-->';
    const lbl = c.label ? `|${c.label.replace(/\|/g, '/')}| ` : '';
    lines.push(`  ${fk} ${op}${lbl}${tk}`);
  }
  return lines.join('\n');
}

import type { ShapeKind } from '@naksa/engine';
import {
  sanitizeId,
  type CodecDiagramType,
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

function splitArgs(argStr: string): string[] {
  const args: string[] = [];
  let curr = '';
  let inQuote = false;
  let qChar = '';
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (inQuote) {
      if (ch === qChar) inQuote = false;
      else curr += ch;
    } else if (ch === '"' || ch === "'") {
      inQuote = true;
      qChar = ch;
    } else if (ch === ',') {
      args.push(curr.trim());
      curr = '';
    } else {
      curr += ch;
    }
  }
  if (curr.trim() || args.length > 0) args.push(curr.trim());
  return args;
}

function pumlKeywordToShape(kw: string): ShapeKind {
  switch (kw.toLowerCase()) {
    case 'actor':
      return 'c4_person';
    case 'database':
    case 'storage':
      return 'database';
    case 'cloud':
      return 'sw_cloud';
    case 'queue':
      return 'sw_queue';
    case 'component':
    case 'node':
    case 'artifact':
      return 'c4_container';
    case 'interface':
      return 'circle_event';
    case 'class':
      return 'uml_class';
    case 'entity':
      return 'erd_entity';
    default:
      return 'rounded_process';
  }
}

/**
 * Parse PlantUML & C4-PlantUML syntax into a `CodecGraph`.
 */
export function parsePlantUmlToGraph(input: string): CodecGraph {
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  const groups: CodecGroup[] = [];
  const groupStack: string[] = [];
  let title = 'PlantUML Diagram';
  let direction: 'LR' | 'TB' = 'TB';
  let diagramType: CodecDiagramType = 'deployment';
  let hasC4 = false;

  const ensureNode = (id: string, label?: string, shape?: ShapeKind, subtitle?: string): CodecNode => {
    const cleanId = sanitizeId(id);
    let existing = nodeMap.get(cleanId);
    const currentGroup = groupStack[groupStack.length - 1];
    if (!existing) {
      existing = {
        id: cleanId,
        label: label || id,
        ...(subtitle ? { subtitle } : {}),
        shape: shape ?? 'rounded_process',
        ...(currentGroup ? { groupId: currentGroup } : {}),
      };
      nodeMap.set(cleanId, existing);
    } else {
      if (label) existing.label = label;
      if (shape) existing.shape = shape;
      if (subtitle) existing.subtitle = subtitle;
      if (currentGroup && !existing.groupId) existing.groupId = currentGroup;
    }
    return existing;
  };

  for (const rawLine of input.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.replace(/'.*$/, '').trim();
    if (!line) continue;
    if (/^@(startuml|enduml)/i.test(line)) continue;
    if (/^!(include|pragma|define)\b/i.test(line)) continue;
    if (/^(skinparam|hide|show|LAYOUT_|SHOW_LEGEND)/i.test(line)) continue;

    if (/^left to right direction$/i.test(line)) {
      direction = 'LR';
      continue;
    }
    if (/^top to bottom direction$/i.test(line)) {
      direction = 'TB';
      continue;
    }
    if (/^title\s+/i.test(line)) {
      title = stripQuotes(line.replace(/^title\s+/i, ''));
      continue;
    }
    if (line === '}') {
      groupStack.pop();
      continue;
    }

    // C4 Boundary macros
    const c4Bnd = line.match(
      /^(System_Boundary|Container_Boundary|Enterprise_Boundary|Boundary)\s*\(([^)]+)\)\s*\{?$/i,
    );
    if (c4Bnd) {
      hasC4 = true;
      const args = splitArgs(c4Bnd[2]);
      const id = sanitizeId(args[0] || `boundary_${groups.length + 1}`);
      const label = args[1] || id;
      const parentId = groupStack[groupStack.length - 1];
      groups.push({ id, label, ...(parentId ? { parentId } : {}) });
      groupStack.push(id);
      continue;
    }

    // C4 Relationship macros
    const c4Rel = line.match(/^(BiRel|Rel(?:_[DULR]|_Back|_Neighbor)?)\s*\(([^)]+)\)$/i);
    if (c4Rel) {
      hasC4 = true;
      const isBi = c4Rel[1].toLowerCase() === 'birel';
      const args = splitArgs(c4Rel[2]);
      if (args.length >= 2) {
        const from = sanitizeId(args[0]);
        const to = sanitizeId(args[1]);
        const label = [args[2], args[3] ? `[${args[3]}]` : ''].filter(Boolean).join(' ');
        ensureNode(from);
        ensureNode(to);
        edges.push({
          from,
          to,
          ...(label ? { label } : {}),
          ...(isBi ? { startMarker: 'arrow' } : {}),
          endMarker: 'arrow',
        });
      }
      continue;
    }

    // C4 Element macros
    const c4Node = line.match(
      /^(Person|Person_Ext|System|System_Ext|SystemDb|SystemQueue|Container|Container_Ext|ContainerDb|ContainerQueue|Component|ComponentDb)\s*\(([^)]+)\)$/i,
    );
    if (c4Node) {
      hasC4 = true;
      const macro = c4Node[1].toLowerCase();
      const args = splitArgs(c4Node[2]);
      const id = args[0];
      const label = args[1] || id;
      const isContainerLike = macro.startsWith('container') || macro.startsWith('component');
      const subtitle = isContainerLike ? args[2] || args[3] : args[2];
      let shape: ShapeKind = 'c4_container';
      if (macro.startsWith('person')) shape = 'c4_person';
      else if (macro.endsWith('db')) shape = 'database';
      else if (macro.endsWith('queue')) shape = 'sw_queue';
      ensureNode(id, label, shape, subtitle);
      continue;
    }

    // Container / group block: package "Backend" as backend {
    const groupOpen = line.match(
      /^(package|node|rectangle|frame|folder|cloud|boundary)\s+(?:"([^"]+)"|([A-Za-z0-9_.-]+))(?:\s+as\s+([A-Za-z0-9_.-]+))?\s*\{$/i,
    );
    if (groupOpen) {
      const label = groupOpen[2] ?? groupOpen[3] ?? 'Group';
      const id = sanitizeId(groupOpen[4] ?? label, `group_${groups.length + 1}`);
      const parentId = groupStack[groupStack.length - 1];
      groups.push({ id, label, ...(parentId ? { parentId } : {}) });
      groupStack.push(id);
      continue;
    }

    // Standard element declaration: database "PostgreSQL" as db
    const elemDecl = line.match(
      /^(actor|component|node|database|cloud|queue|rectangle|storage|interface|artifact|class|entity)\s+(?:"([^"]+)"|\[([^\]]+)\]|([A-Za-z0-9_.-]+))(?:\s+as\s+([A-Za-z0-9_.-]+))?$/i,
    );
    if (elemDecl) {
      const kw = elemDecl[1];
      const label = elemDecl[2] ?? elemDecl[3] ?? elemDecl[4] ?? 'Node';
      const id = elemDecl[5] ?? label;
      ensureNode(id, label, pumlKeywordToShape(kw));
      continue;
    }

    // Shorthand component [Name] as id
    const bracketDecl = line.match(/^\[([^\]]+)\](?:\s+as\s+([A-Za-z0-9_.-]+))?$/);
    if (bracketDecl) {
      const label = bracketDecl[1].trim();
      const id = bracketDecl[2] ?? label;
      ensureNode(id, label, 'c4_container');
      continue;
    }

    // Connection: a --> b : label, a ..> b, a <--> b, a -- b
    const connMatch = line.match(
      /^(?:\[([^\]]+)\]|"([^"]+)"|([A-Za-z0-9_.-]+))\s*(<-->|<-+>|<-\.+->|-->|->|\.\.>|<\.\.|\.\.|--)\s*(?:\[([^\]]+)\]|"([^"]+)"|([A-Za-z0-9_.-]+))(?:\s*:\s*(.*))?$/,
    );
    if (connMatch) {
      const rawLeft = connMatch[1] ?? connMatch[2] ?? connMatch[3];
      const op = connMatch[4];
      const rawRight = connMatch[5] ?? connMatch[6] ?? connMatch[7];
      const label = connMatch[8]?.trim();
      const leftNode = ensureNode(rawLeft, connMatch[1] || connMatch[2] ? rawLeft : undefined);
      const rightNode = ensureNode(rawRight, connMatch[5] || connMatch[6] ? rawRight : undefined);
      const isDashed = op.includes('..');
      const isBi = op.startsWith('<') && op.endsWith('>');
      const isReverse = op.startsWith('<') && !op.endsWith('>');
      const isUndirected = !op.includes('>') && !op.includes('<');

      edges.push({
        from: isReverse ? rightNode.id : leftNode.id,
        to: isReverse ? leftNode.id : rightNode.id,
        ...(label ? { label } : {}),
        ...(isDashed ? { dash: 'dashed' } : {}),
        ...(isBi ? { startMarker: 'arrow', endMarker: 'arrow' } : {}),
        endMarker: isUndirected ? 'none' : 'arrow',
      });
    }
  }

  if (hasC4) {
    diagramType = 'c4';
  }

  return {
    title,
    diagramType,
    direction,
    nodes: Array.from(nodeMap.values()),
    edges,
    groups,
  };
}

function escapePuml(s: string): string {
  return s.replace(/"/g, "'").replace(/\n/g, ' ');
}

function naksaShapeToPumlKeyword(shape?: string): string {
  switch (shape) {
    case 'c4_person':
      return 'actor';
    case 'database':
      return 'database';
    case 'sw_cloud':
      return 'cloud';
    case 'sw_queue':
      return 'queue';
    case 'c4_container':
      return 'component';
    default:
      return 'rectangle';
  }
}

/**
 * Export a `CodecGraph` to PlantUML (or C4-PlantUML when `diagramType === 'c4'`).
 */
export function exportGraphToPlantUml(graph: CodecGraph): string {
  const lines: string[] = ['@startuml'];
  if (graph.title) lines.push(`title ${escapePuml(graph.title)}`);
  if (graph.direction === 'LR') lines.push('left to right direction');

  const isC4 = graph.diagramType === 'c4';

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
    const id = sanitizeId(n.id);
    const lbl = escapePuml(n.label);
    const sub = escapePuml(n.subtitle ?? '');
    if (isC4) {
      if (n.shape === 'c4_person') {
        lines.push(`${indent}Person(${id}, "${lbl}", "${sub}")`);
      } else if (n.shape === 'database') {
        lines.push(`${indent}ContainerDb(${id}, "${lbl}", "${sub}")`);
      } else if (n.shape === 'sw_queue') {
        lines.push(`${indent}ContainerQueue(${id}, "${lbl}", "${sub}")`);
      } else {
        lines.push(`${indent}Container(${id}, "${lbl}", "${sub}")`);
      }
    } else {
      const kw = naksaShapeToPumlKeyword(n.shape);
      lines.push(`${indent}${kw} "${lbl}" as ${id}`);
    }
  };

  const emitGroup = (g: CodecGroup, indent: string): void => {
    const id = sanitizeId(g.id);
    const lbl = escapePuml(g.label);
    if (isC4) {
      lines.push(`${indent}System_Boundary(${id}, "${lbl}") {`);
    } else {
      lines.push(`${indent}package "${lbl}" as ${id} {`);
    }
    for (const n of nodeByGroup.get(g.id) ?? []) emitNode(n, `${indent}  `);
    for (const sub of childGroupsByParent.get(g.id) ?? []) emitGroup(sub, `${indent}  `);
    lines.push(`${indent}}`);
  };

  for (const n of nodeByGroup.get(undefined) ?? []) emitNode(n, '');
  for (const g of childGroupsByParent.get(undefined) ?? []) emitGroup(g, '');

  for (const e of graph.edges) {
    const from = sanitizeId(e.from);
    const to = sanitizeId(e.to);
    const lbl = escapePuml(e.label ?? '');
    if (isC4) {
      const macro = e.startMarker && e.startMarker !== 'none' ? 'BiRel' : 'Rel';
      lines.push(`${macro}(${from}, ${to}, "${lbl}")`);
    } else {
      const isBi = e.startMarker && e.startMarker !== 'none' && e.endMarker !== 'none';
      const op = isBi
        ? '<-->'
        : e.dash === 'dashed' || e.dash === 'dotted'
          ? '..>'
          : e.endMarker === 'none'
            ? '--'
            : '-->';
      lines.push(`${from} ${op} ${to}${lbl ? ` : ${lbl}` : ''}`);
    }
  }

  lines.push('@enduml');
  return `${lines.join('\n')}\n`;
}

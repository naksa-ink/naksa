import type { DashStyle, ErdField, MarkerType, ShapeKind } from '@naksa/engine';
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

function parseStyleProps(propStr: string): { fill?: string; color?: string } {
  const out: { fill?: string; color?: string } = {};
  for (const part of propStr.split(',')) {
    const [k, v] = part.split(':').map((s) => s.trim());
    if (!k || !v) continue;
    if (k === 'fill') out.fill = v;
    if (k === 'stroke' || k === 'color') out.color = v;
  }
  return out;
}

function parseFlowchartNodeToken(rawToken: string): {
  id: string;
  label?: string;
  shape?: ShapeKind;
  className?: string;
} {
  let token = rawToken.trim();
  let className: string | undefined;
  const clsIdx = token.indexOf(':::');
  if (clsIdx !== -1) {
    className = token.slice(clsIdx + 3).trim();
    token = token.slice(0, clsIdx).trim();
  }

  // Ordered from most specific delimiters to least specific
  const patterns: Array<{ re: RegExp; shape: ShapeKind }> = [
    { re: /^([A-Za-z0-9_.-]+)\s*\[\(([\s\S]+?)\)\]$/, shape: 'database' },
    { re: /^([A-Za-z0-9_.-]+)\s*\(\[([\s\S]+?)\]\)$/, shape: 'terminator' },
    { re: /^([A-Za-z0-9_.-]+)\s*\(\(([\s\S]+?)\)\)$/, shape: 'circle_event' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[\[([\s\S]+?)\]\]$/, shape: 'subroutine' },
    { re: /^([A-Za-z0-9_.-]+)\s*\{\{([\s\S]+?)\}\}$/, shape: 'preparation' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[\/([\s\S]+?)\/\]$/, shape: 'io_data' },
    { re: /^([A-Za-z0-9_.-]+)\s*\{([\s\S]+?)\}$/, shape: 'decision' },
    { re: /^([A-Za-z0-9_.-]+)\s*\(([\s\S]+?)\)$/, shape: 'rounded_process' },
    { re: /^([A-Za-z0-9_.-]+)\s*\[([\s\S]+?)\]$/, shape: 'process' },
  ];

  for (const { re, shape } of patterns) {
    const m = token.match(re);
    if (m) {
      return {
        id: m[1].trim(),
        label: stripQuotes(m[2].replace(/<br\s*\/?>/gi, ' ')),
        shape,
        className,
      };
    }
  }

  return { id: token.replace(/\s+/g, '_'), className };
}

interface ParsedArrow {
  dash?: DashStyle;
  startMarker?: MarkerType;
  endMarker?: MarkerType;
  width?: number;
  label?: string;
}

function classifyArrow(op: string, inlineLabel?: string): ParsedArrow {
  const t = op.trim();
  const label = inlineLabel ? stripQuotes(inlineLabel) : undefined;
  if (t.includes('<-->') || t.includes('<==>') || t.includes('<-.->')) {
    return {
      dash: t.includes('.') ? 'dashed' : undefined,
      startMarker: 'arrow',
      endMarker: 'arrow',
      width: t.includes('=') ? 3 : undefined,
      label,
    };
  }
  if (t.includes('-.->') || t.includes('-.-') || (t.startsWith('-.') && t.endsWith('.->'))) {
    return {
      dash: 'dashed',
      endMarker: t.includes('>') ? 'arrow' : 'none',
      label,
    };
  }
  if (t.includes('==>') || t.includes('===') || (t.startsWith('==') && t.endsWith('==>'))) {
    return {
      width: 3,
      endMarker: t.includes('>') ? 'arrow' : 'none',
      label,
    };
  }
  if (t.includes('-->') || t.includes('->') || (t.startsWith('--') && t.endsWith('-->'))) {
    return {
      endMarker: 'arrow',
      label,
    };
  }
  if (t.includes('---')) {
    return {
      endMarker: 'none',
      label,
    };
  }
  return { endMarker: 'arrow', label };
}

/**
 * Splits a Mermaid flowchart edge statement into alternating node-group segments
 * and parsed arrow descriptors, respecting bracketed labels.
 */
function splitEdgeChain(line: string): { segments: string[]; arrows: ParsedArrow[] } | null {
  // Match operators outside brackets/quotes
  const segments: string[] = [];
  const arrows: ParsedArrow[] = [];
  let depthSquare = 0;
  let depthParen = 0;
  let depthBrace = 0;
  let inQuote = false;
  let quoteChar = '';
  let segStart = 0;

  const arrowPatterns = [
    /^<-->\|([^|]*)\|/,
    /^<==>\|([^|]*)\|/,
    /^<-\.->\|([^|]*)\|/,
    /^<-->/,
    /^<==>/,
    /^<-\.->/,
    /^-\.->\|([^|]*)\|/,
    /^-\.\s+([^.\n]+?)\s+\.->/,
    /^-\.->/,
    /^-\.-/,
    /^==>\|([^|]*)\|/,
    /^==\s+([^=\n]+?)\s+==>/,
    /^==>/,
    /^===/,
    /^-->\|([^|]*)\|/,
    /^--\s+([^-\n]+?)\s+-->/,
    /^---\|([^|]*)\|/,
    /^-->/,
    /^---/,
    /^->/,
  ];

  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (inQuote) {
      if (ch === quoteChar) inQuote = false;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
      i++;
      continue;
    }
    if (ch === '[') depthSquare++;
    else if (ch === ']') depthSquare = Math.max(0, depthSquare - 1);
    else if (ch === '(') depthParen++;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);

    if (depthSquare === 0 && depthParen === 0 && depthBrace === 0) {
      const rest = line.slice(i);
      let matched = false;
      for (const re of arrowPatterns) {
        const m = rest.match(re);
        if (m) {
          const seg = line.slice(segStart, i).trim();
          if (seg) {
            segments.push(seg);
            arrows.push(classifyArrow(m[0], m[1]));
            i += m[0].length;
            segStart = i;
            matched = true;
            break;
          }
        }
      }
      if (matched) continue;
    }
    i++;
  }

  if (arrows.length === 0) return null;
  const tail = line.slice(segStart).trim();
  if (tail) segments.push(tail);
  if (segments.length < 2) return null;
  return { segments, arrows };
}

function parseFlowchart(lines: string[], headerLine: string): CodecGraph {
  const dirMatch = headerLine.match(/\b(LR|RL|TB|TD|BT)\b/i);
  const rawDir = (dirMatch?.[1] ?? 'LR').toUpperCase();
  const direction: 'LR' | 'TB' = rawDir === 'TB' || rawDir === 'TD' || rawDir === 'BT' ? 'TB' : 'LR';

  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  const groups: CodecGroup[] = [];
  const groupStack: string[] = [];
  const classDefs = new Map<string, { fill?: string; color?: string }>();
  const nodeClassAssignments = new Map<string, string>();
  const nodeStyles = new Map<string, { fill?: string; color?: string }>();
  let title = 'Mermaid Flowchart';
  let subgraphCounter = 0;

  const ensureNode = (rawTok: string): string => {
    const parsed = parseFlowchartNodeToken(rawTok);
    const id = parsed.id;
    const currentGroup = groupStack[groupStack.length - 1];
    let existing = nodeMap.get(id);
    if (!existing) {
      existing = {
        id,
        label: parsed.label ?? id,
        shape: parsed.shape ?? 'rounded_process',
        ...(currentGroup ? { groupId: currentGroup } : {}),
      };
      nodeMap.set(id, existing);
    } else {
      if (parsed.label) existing.label = parsed.label;
      if (parsed.shape) existing.shape = parsed.shape;
      if (currentGroup && !existing.groupId) existing.groupId = currentGroup;
    }
    if (parsed.className) {
      nodeClassAssignments.set(id, parsed.className);
    }
    return id;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim();
    if (!line) continue;

    if (/^title\s+/i.test(line)) {
      title = stripQuotes(line.replace(/^title\s+/i, ''));
      continue;
    }

    if (/^direction\s+(LR|RL|TB|TD|BT)\b/i.test(line)) {
      continue;
    }

    // Subgraph start
    const sgMatch = line.match(/^subgraph\s+(.+)$/i);
    if (sgMatch) {
      const rest = sgMatch[1].trim();
      let sgId: string;
      let sgLabel: string;
      const idLabelMatch = rest.match(/^([A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]$/);
      if (idLabelMatch) {
        sgId = idLabelMatch[1].trim();
        sgLabel = stripQuotes(idLabelMatch[2]);
      } else {
        subgraphCounter++;
        sgLabel = stripQuotes(rest);
        sgId = sanitizeId(sgLabel, `group_${subgraphCounter}`);
      }
      const parentId = groupStack[groupStack.length - 1];
      groups.push({
        id: sgId,
        label: sgLabel,
        ...(parentId ? { parentId } : {}),
      });
      groupStack.push(sgId);
      continue;
    }

    if (line === 'end') {
      groupStack.pop();
      continue;
    }

    // classDef name fill:#...,stroke:#...
    const classDefMatch = line.match(/^classDef\s+([A-Za-z0-9_-]+)\s+(.+)$/i);
    if (classDefMatch) {
      classDefs.set(classDefMatch[1], parseStyleProps(classDefMatch[2]));
      continue;
    }

    // class a,b className
    const classAssignMatch = line.match(/^class\s+([A-Za-z0-9_,.-]+)\s+([A-Za-z0-9_-]+)$/i);
    if (classAssignMatch) {
      const ids = classAssignMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      for (const nid of ids) nodeClassAssignments.set(nid, classAssignMatch[2]);
      continue;
    }

    // style nodeId fill:#...,stroke:#...
    const styleMatch = line.match(/^style\s+([A-Za-z0-9_.-]+)\s+(.+)$/i);
    if (styleMatch) {
      nodeStyles.set(styleMatch[1], parseStyleProps(styleMatch[2]));
      continue;
    }

    // Skip linkStyle / click
    if (/^(linkStyle|click)\s+/i.test(line)) continue;

    // Edge chain (supports A --> B --> C and A & B --> C)
    const chain = splitEdgeChain(line);
    if (chain) {
      for (let i = 0; i < chain.arrows.length; i++) {
        const leftTokens = chain.segments[i].split(/\s*&\s*/).filter(Boolean);
        const rightTokens = chain.segments[i + 1].split(/\s*&\s*/).filter(Boolean);
        const arrow = chain.arrows[i];
        const leftIds = leftTokens.map(ensureNode);
        const rightIds = rightTokens.map(ensureNode);
        for (const from of leftIds) {
          for (const to of rightIds) {
            edges.push({
              from,
              to,
              ...(arrow.label ? { label: arrow.label } : {}),
              ...(arrow.dash ? { dash: arrow.dash } : {}),
              ...(arrow.startMarker ? { startMarker: arrow.startMarker } : {}),
              ...(arrow.endMarker ? { endMarker: arrow.endMarker } : {}),
              ...(arrow.width ? { width: arrow.width } : {}),
            });
          }
        }
      }
      continue;
    }

    // Standalone node declaration
    if (/^[A-Za-z0-9_.-]+(\[|\(|\{|$)/.test(line)) {
      ensureNode(line);
    }
  }

  // Apply classDef & explicit style overrides
  for (const [id, clsName] of nodeClassAssignments.entries()) {
    const def = classDefs.get(clsName);
    const node = nodeMap.get(id);
    if (def && node) {
      if (def.fill) node.fill = def.fill;
      if (def.color) node.color = def.color;
    }
  }
  for (const [id, st] of nodeStyles.entries()) {
    const node = nodeMap.get(id);
    if (node) {
      if (st.fill) node.fill = st.fill;
      if (st.color) node.color = st.color;
    } else {
      const grp = groups.find((g) => g.id === id);
      if (grp) {
        if (st.fill) grp.fill = st.fill;
        if (st.color) grp.color = st.color;
      }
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

function parseSequenceDiagram(lines: string[]): CodecGraph {
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  let title = 'Sequence Diagram';

  const ensureParticipant = (id: string, label?: string, isActor = false): void => {
    const existing = nodeMap.get(id);
    if (!existing) {
      nodeMap.set(id, {
        id,
        label: label || id,
        shape: isActor ? 'c4_person' : 'sw_lifeline',
      });
    } else if (label) {
      existing.label = label;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim();
    if (!line) continue;

    if (/^title\s*:?\s*/i.test(line)) {
      title = line.replace(/^title\s*:?\s*/i, '').trim();
      continue;
    }

    const partMatch = line.match(/^(participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i);
    if (partMatch) {
      const isActor = partMatch[1].toLowerCase() === 'actor';
      const id = partMatch[2].trim();
      const label = partMatch[3] ? stripQuotes(partMatch[3]) : id;
      ensureParticipant(id, label, isActor);
      continue;
    }

    if (/^(Note|loop|alt|else|opt|par|and|rect|end|activate|deactivate|autonumber)\b/i.test(line)) {
      continue;
    }

    const msgMatch = line.match(
      /^([A-Za-z0-9_.]+)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*[+-]?([A-Za-z0-9_.]+)\s*:\s*(.*)$/,
    );
    if (msgMatch) {
      const from = msgMatch[1].trim();
      const op = msgMatch[2];
      const to = msgMatch[3].trim();
      const label = msgMatch[4].trim();
      ensureParticipant(from);
      ensureParticipant(to);
      edges.push({
        from,
        to,
        ...(label ? { label } : {}),
        ...(op.startsWith('--') ? { dash: 'dashed' } : {}),
        endMarker: 'arrow',
      });
    }
  }

  return {
    title,
    diagramType: 'sequence',
    direction: 'LR',
    nodes: Array.from(nodeMap.values()),
    edges,
    groups: [],
  };
}

function parseErCardinality(token: string): MarkerType {
  if (token.includes('{') || token.includes('}')) return 'crows_many';
  if (token.includes('o')) return 'hollow_circle';
  return 'bar';
}

function parseErDiagram(lines: string[]): CodecGraph {
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  let title = 'Entity Relationship Diagram';
  let currentEntity: CodecNode | null = null;

  const ensureEntity = (name: string): CodecNode => {
    const id = sanitizeId(name, 'entity');
    let existing = nodeMap.get(id);
    if (!existing) {
      existing = {
        id,
        label: name,
        shape: 'erd_entity',
        fields: [],
      };
      nodeMap.set(id, existing);
    }
    return existing;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim();
    if (!line) continue;

    if (/^title\s*:?\s*/i.test(line)) {
      title = line.replace(/^title\s*:?\s*/i, '').trim();
      continue;
    }

    if (currentEntity) {
      if (line === '}') {
        currentEntity = null;
        continue;
      }
      // field format: type name [PK|FK|UK] ["comment"]
      const fm = line.match(/^([A-Za-z0-9_()\[\]]+)\s+([A-Za-z0-9_]+)(?:\s+(PK|FK|UK|PK,FK))?/i);
      if (fm) {
        const field: ErdField = {
          type: fm[1],
          name: fm[2],
          ...(fm[3] ? { key: fm[3].toUpperCase() } : {}),
        };
        currentEntity.fields = [...(currentEntity.fields ?? []), field];
      }
      continue;
    }

    // Entity block start: CUSTOMER {
    const blockStart = line.match(/^([A-Za-z0-9_-]+)\s*\{$/);
    if (blockStart) {
      currentEntity = ensureEntity(blockStart[1]);
      continue;
    }

    // Relationship: ENTITY_A ||--o{ ENTITY_B : places
    const relMatch = line.match(
      /^([A-Za-z0-9_-]+)\s+([|o{}]{2})(--|\.\.)([|o{}]{2})\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/,
    );
    if (relMatch) {
      const left = ensureEntity(relMatch[1]);
      const leftCard = relMatch[2];
      const lineStyle = relMatch[3];
      const rightCard = relMatch[4];
      const right = ensureEntity(relMatch[5]);
      const label = stripQuotes(relMatch[6]);
      edges.push({
        from: left.id,
        to: right.id,
        ...(label ? { label } : {}),
        ...(lineStyle === '..' ? { dash: 'dashed' } : {}),
        startMarker: parseErCardinality(leftCard),
        endMarker: parseErCardinality(rightCard),
      });
    }
  }

  return {
    title,
    diagramType: 'er',
    direction: 'LR',
    nodes: Array.from(nodeMap.values()),
    edges,
    groups: [],
  };
}

function parseClassDiagram(lines: string[]): CodecGraph {
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  let title = 'Class Diagram';
  let currentClass: CodecNode | null = null;

  const ensureClass = (name: string): CodecNode => {
    const id = sanitizeId(name, 'Class');
    let existing = nodeMap.get(id);
    if (!existing) {
      existing = {
        id,
        label: name,
        shape: 'uml_class',
        attributes: [],
        methods: [],
      };
      nodeMap.set(id, existing);
    }
    return existing;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim();
    if (!line) continue;

    if (/^title\s*:?\s*/i.test(line)) {
      title = line.replace(/^title\s*:?\s*/i, '').trim();
      continue;
    }

    if (currentClass) {
      if (line === '}') {
        currentClass = null;
        continue;
      }
      if (line.includes('(') && line.includes(')')) {
        currentClass.methods = [...(currentClass.methods ?? []), line];
      } else if (!line.startsWith('<<')) {
        currentClass.attributes = [...(currentClass.attributes ?? []), line];
      }
      continue;
    }

    const clsStart = line.match(/^class\s+([A-Za-z0-9_]+)(?:\s*\{)?$/);
    if (clsStart) {
      const node = ensureClass(clsStart[1]);
      if (line.endsWith('{')) currentClass = node;
      continue;
    }

    // Inline member: Foo : +bar()
    const memberMatch = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.+)$/);
    if (memberMatch && !/[<>|*o]-|-[<>|*o]|\.\./.test(line)) {
      const node = ensureClass(memberMatch[1]);
      const mem = memberMatch[2].trim();
      if (mem.includes('(')) {
        node.methods = [...(node.methods ?? []), mem];
      } else {
        node.attributes = [...(node.attributes ?? []), mem];
      }
      continue;
    }

    // Relationship: Animal <|-- Dog : extends
    const relMatch = line.match(
      /^([A-Za-z0-9_]+)\s+(<\|--|--\|>|<\|\.\.|\.\.\|>|\*--|--\*|o--|--o|-->|<--|\.\.>|<\.\.|--)\s+([A-Za-z0-9_]+)(?:\s*:\s*(.*))?$/,
    );
    if (relMatch) {
      const left = ensureClass(relMatch[1]);
      const op = relMatch[2];
      const right = ensureClass(relMatch[3]);
      const label = relMatch[4] ? stripQuotes(relMatch[4]) : undefined;
      const isDashed = op.includes('..');
      const isReverse = op.startsWith('<') || op.startsWith('*') || op.startsWith('o');
      const endMarker: MarkerType = op.includes('*')
        ? 'diamond'
        : op.includes('o')
          ? 'hollow_diamond'
          : op.includes('|')
            ? 'open_arrow'
            : op.includes('>') || op.includes('<')
              ? 'arrow'
              : 'none';
      edges.push({
        from: isReverse ? right.id : left.id,
        to: isReverse ? left.id : right.id,
        ...(label ? { label } : {}),
        ...(isDashed ? { dash: 'dashed' } : {}),
        endMarker,
      });
    }
  }

  return {
    title,
    diagramType: 'class',
    direction: 'TB',
    nodes: Array.from(nodeMap.values()),
    edges,
    groups: [],
  };
}

function parseStateDiagram(lines: string[]): CodecGraph {
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  let title = 'State Diagram';

  const ensureState = (raw: string, isTarget: boolean): string => {
    if (raw === '[*]') {
      const id = isTarget ? '__end__' : '__start__';
      if (!nodeMap.has(id)) {
        nodeMap.set(id, {
          id,
          label: isTarget ? 'End' : 'Start',
          shape: 'circle_event',
        });
      }
      return id;
    }
    const id = sanitizeId(raw, 'state');
    if (!nodeMap.has(id)) {
      nodeMap.set(id, {
        id,
        label: raw,
        shape: 'rounded_process',
      });
    }
    return id;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim();
    if (!line || line === '{' || line === '}') continue;

    if (/^title\s*:?\s*/i.test(line)) {
      title = line.replace(/^title\s*:?\s*/i, '').trim();
      continue;
    }

    // state "Label" as id
    const stateAlias = line.match(/^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_]+)$/i);
    if (stateAlias) {
      const id = sanitizeId(stateAlias[2], 'state');
      nodeMap.set(id, { id, label: stateAlias[1], shape: 'rounded_process' });
      continue;
    }

    // Transition: [*] --> Idle : init
    const transMatch = line.match(/^(\[\*\]|[A-Za-z0-9_]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_]+)(?:\s*:\s*(.*))?$/);
    if (transMatch) {
      const from = ensureState(transMatch[1], false);
      const to = ensureState(transMatch[2], true);
      const label = transMatch[3]?.trim();
      edges.push({
        from,
        to,
        ...(label ? { label } : {}),
        endMarker: 'arrow',
      });
    }
  }

  return {
    title,
    diagramType: 'state',
    direction: 'LR',
    nodes: Array.from(nodeMap.values()),
    edges,
    groups: [],
  };
}

function splitMacroArgs(argStr: string): string[] {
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

function parseC4Diagram(lines: string[]): CodecGraph {
  const nodeMap = new Map<string, CodecNode>();
  const edges: CodecEdge[] = [];
  const groups: CodecGroup[] = [];
  const groupStack: string[] = [];
  let title = 'C4 Architecture Diagram';

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim();
    if (!line) continue;

    if (/^title\s+/i.test(line)) {
      title = stripQuotes(line.replace(/^title\s+/i, ''));
      continue;
    }

    if (line === '}') {
      groupStack.pop();
      continue;
    }

    // Boundary: System_Boundary(id, "Label") {
    const bndMatch = line.match(
      /^(System_Boundary|Container_Boundary|Enterprise_Boundary|Boundary)\s*\(([^)]+)\)\s*\{?$/i,
    );
    if (bndMatch) {
      const args = splitMacroArgs(bndMatch[2]);
      const id = sanitizeId(args[0] || `boundary_${groups.length + 1}`);
      const label = args[1] || id;
      const parentId = groupStack[groupStack.length - 1];
      groups.push({ id, label, ...(parentId ? { parentId } : {}) });
      groupStack.push(id);
      continue;
    }

    // Relationship: Rel(from, to, "Label", "Tech")
    const relMatch = line.match(/^(BiRel|Rel(?:_[DULR])?)\s*\(([^)]+)\)$/i);
    if (relMatch) {
      const isBi = relMatch[1].toLowerCase() === 'birel';
      const args = splitMacroArgs(relMatch[2]);
      if (args.length >= 2) {
        const from = args[0];
        const to = args[1];
        const label = [args[2], args[3] ? `[${args[3]}]` : ''].filter(Boolean).join(' ');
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

    // Nodes: Person, System, Container, ContainerDb, ContainerQueue, Component
    const nodeMatch = line.match(
      /^(Person|Person_Ext|System|System_Ext|SystemDb|SystemQueue|Container|Container_Ext|ContainerDb|ContainerQueue|Component|ComponentDb)\s*\(([^)]+)\)$/i,
    );
    if (nodeMatch) {
      const macro = nodeMatch[1].toLowerCase();
      const args = splitMacroArgs(nodeMatch[2]);
      const id = args[0];
      const label = args[1] || id;
      // Container(id, label, tech, desc) vs Person(id, label, desc)
      const isContainerLike = macro.startsWith('container') || macro.startsWith('component');
      const subtitle = isContainerLike ? args[2] || args[3] : args[2];
      let shape: ShapeKind = 'c4_container';
      if (macro.startsWith('person')) shape = 'c4_person';
      else if (macro.endsWith('db')) shape = 'database';
      else if (macro.endsWith('queue')) shape = 'sw_queue';

      const currentGroup = groupStack[groupStack.length - 1];
      nodeMap.set(id, {
        id,
        label,
        ...(subtitle ? { subtitle } : {}),
        shape,
        ...(currentGroup ? { groupId: currentGroup } : {}),
      });
    }
  }

  return {
    title,
    diagramType: 'c4',
    direction: 'LR',
    nodes: Array.from(nodeMap.values()),
    edges,
    groups,
  };
}

/**
 * Parse Mermaid syntax (flowchart/graph with nested subgraphs, sequenceDiagram,
 * erDiagram, classDiagram, stateDiagram-v2, C4Context/C4Container) into a `CodecGraph`.
 */
export function parseMermaidToGraph(input: string): CodecGraph {
  const allLines = input.replace(/\r\n/g, '\n').split('\n');
  let headerIdx = -1;
  let headerLine = '';
  for (let i = 0; i < allLines.length; i++) {
    const trimmed = allLines[i].replace(/%%.*$/, '').trim();
    if (!trimmed) continue;
    headerIdx = i;
    headerLine = trimmed;
    break;
  }

  const bodyLines = headerIdx >= 0 ? allLines.slice(headerIdx + 1) : [];

  if (/^sequenceDiagram\b/i.test(headerLine)) {
    return parseSequenceDiagram(bodyLines);
  }
  if (/^erDiagram\b/i.test(headerLine)) {
    return parseErDiagram(bodyLines);
  }
  if (/^classDiagram\b/i.test(headerLine)) {
    return parseClassDiagram(bodyLines);
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(headerLine)) {
    return parseStateDiagram(bodyLines);
  }
  if (/^C4(Context|Container|Component|Dynamic|Deployment)\b/i.test(headerLine)) {
    return parseC4Diagram(bodyLines);
  }

  // Default: flowchart / graph
  const isFlowHeader = /^(flowchart|graph)\b/i.test(headerLine);
  return parseFlowchart(isFlowHeader ? bodyLines : allLines, isFlowHeader ? headerLine : 'flowchart LR');
}

function escapeMermaidLabel(label: string): string {
  return label.replace(/"/g, "'").replace(/\n/g, ' ');
}

function formatFlowchartNode(node: CodecNode): string {
  const id = sanitizeId(node.id);
  const lbl = escapeMermaidLabel(node.label);
  switch (node.shape) {
    case 'database':
      return `${id}[("${lbl}")]`;
    case 'decision':
      return `${id}{"${lbl}"}`;
    case 'terminator':
      return `${id}(["${lbl}"])`;
    case 'circle_event':
      return `${id}(("${lbl}"))`;
    case 'preparation':
    case 'sw_gateway':
      return `${id}{{"${lbl}"}}`;
    case 'io_data':
      return `${id}[/"${lbl}"/]`;
    case 'subroutine':
      return `${id}[["${lbl}"]]`;
    case 'process':
      return `${id}["${lbl}"]`;
    default:
      return `${id}("${lbl}")`;
  }
}

function formatFlowchartArrow(edge: CodecEdge): string {
  const isBi = edge.startMarker && edge.startMarker !== 'none' && edge.endMarker !== 'none';
  const lbl = edge.label ? `|${escapeMermaidLabel(edge.label)}|` : '';
  if (isBi) return edge.dash === 'dashed' ? `<-.->${lbl}` : `<-->${lbl}`;
  if (edge.dash === 'dashed' || edge.dash === 'dotted') {
    return edge.endMarker === 'none' ? `-.-${lbl}` : `-.->${lbl}`;
  }
  if (edge.width && edge.width >= 3) {
    return edge.endMarker === 'none' ? `===${lbl}` : `==>${lbl}`;
  }
  if (edge.endMarker === 'none') return `---${lbl}`;
  return `-->${lbl}`;
}

function exportFlowchartMermaid(graph: CodecGraph): string {
  const lines: string[] = [`flowchart ${graph.direction}`];
  const nodeByGroup = new Map<string | undefined, CodecNode[]>();
  for (const n of graph.nodes) {
    const key = n.groupId;
    if (!nodeByGroup.has(key)) nodeByGroup.set(key, []);
    nodeByGroup.get(key)!.push(n);
  }

  const childGroupsByParent = new Map<string | undefined, CodecGroup[]>();
  for (const g of graph.groups) {
    const key = g.parentId;
    if (!childGroupsByParent.has(key)) childGroupsByParent.set(key, []);
    childGroupsByParent.get(key)!.push(g);
  }

  const emitGroup = (group: CodecGroup, indent: string): void => {
    const gid = sanitizeId(group.id);
    lines.push(`${indent}subgraph ${gid} ["${escapeMermaidLabel(group.label)}"]`);
    for (const n of nodeByGroup.get(group.id) ?? []) {
      lines.push(`${indent}  ${formatFlowchartNode(n)}`);
    }
    for (const sub of childGroupsByParent.get(group.id) ?? []) {
      emitGroup(sub, `${indent}  `);
    }
    lines.push(`${indent}end`);
  };

  for (const n of nodeByGroup.get(undefined) ?? []) {
    lines.push(`  ${formatFlowchartNode(n)}`);
  }
  for (const topGroup of childGroupsByParent.get(undefined) ?? []) {
    emitGroup(topGroup, '  ');
  }

  for (const e of graph.edges) {
    lines.push(`  ${sanitizeId(e.from)} ${formatFlowchartArrow(e)} ${sanitizeId(e.to)}`);
  }

  return `${lines.join('\n')}\n`;
}

function exportSequenceMermaid(graph: CodecGraph): string {
  const lines: string[] = ['sequenceDiagram'];
  for (const n of graph.nodes) {
    const kind = n.shape === 'c4_person' ? 'actor' : 'participant';
    const id = sanitizeId(n.id);
    lines.push(`  ${kind} ${id} as ${escapeMermaidLabel(n.label)}`);
  }
  for (const e of graph.edges) {
    const op = e.dash === 'dashed' || e.dash === 'dotted' ? '-->>' : '->>';
    lines.push(`  ${sanitizeId(e.from)}${op}${sanitizeId(e.to)}: ${e.label ?? ''}`);
  }
  return `${lines.join('\n')}\n`;
}

function markerToErCard(marker: MarkerType | undefined, isLeft: boolean): string {
  if (marker === 'crows_many') return isLeft ? '}o' : 'o{';
  if (marker === 'hollow_circle') return isLeft ? '|o' : 'o|';
  return '||';
}

function exportErMermaid(graph: CodecGraph): string {
  const lines: string[] = ['erDiagram'];
  for (const n of graph.nodes) {
    const id = sanitizeId(n.id);
    if (n.fields && n.fields.length > 0) {
      lines.push(`  ${id} {`);
      for (const f of n.fields) {
        lines.push(`    ${f.type} ${f.name}${f.key ? ` ${f.key}` : ''}`);
      }
      lines.push('  }');
    }
  }
  for (const e of graph.edges) {
    const left = markerToErCard(e.startMarker, true);
    const right = markerToErCard(e.endMarker, false);
    const line = e.dash === 'dashed' ? '..' : '--';
    lines.push(`  ${sanitizeId(e.from)} ${left}${line}${right} ${sanitizeId(e.to)} : "${escapeMermaidLabel(e.label ?? 'relates')}"`);
  }
  return `${lines.join('\n')}\n`;
}

function exportClassMermaid(graph: CodecGraph): string {
  const lines: string[] = ['classDiagram'];
  for (const n of graph.nodes) {
    const id = sanitizeId(n.id);
    lines.push(`  class ${id} {`);
    for (const a of n.attributes ?? []) lines.push(`    ${a}`);
    for (const m of n.methods ?? []) lines.push(`    ${m}`);
    lines.push('  }');
  }
  for (const e of graph.edges) {
    let op = '-->';
    if (e.endMarker === 'open_arrow') op = '--|>';
    else if (e.endMarker === 'diamond') op = '--*';
    else if (e.endMarker === 'hollow_diamond') op = '--o';
    else if (e.dash === 'dashed') op = '..>';
    lines.push(`  ${sanitizeId(e.from)} ${op} ${sanitizeId(e.to)}${e.label ? ` : ${e.label}` : ''}`);
  }
  return `${lines.join('\n')}\n`;
}

function exportStateMermaid(graph: CodecGraph): string {
  const lines: string[] = ['stateDiagram-v2'];
  const stateToken = (id: string): string =>
    id === '__start__' || id === '__end__' ? '[*]' : sanitizeId(id);
  for (const n of graph.nodes) {
    if (n.id === '__start__' || n.id === '__end__') continue;
    if (n.label !== n.id) {
      lines.push(`  state "${escapeMermaidLabel(n.label)}" as ${sanitizeId(n.id)}`);
    }
  }
  for (const e of graph.edges) {
    lines.push(`  ${stateToken(e.from)} --> ${stateToken(e.to)}${e.label ? ` : ${e.label}` : ''}`);
  }
  return `${lines.join('\n')}\n`;
}

function exportC4Mermaid(graph: CodecGraph): string {
  const lines: string[] = ['C4Container'];
  if (graph.title) lines.push(`  title ${escapeMermaidLabel(graph.title)}`);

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
    const lbl = escapeMermaidLabel(n.label);
    const sub = escapeMermaidLabel(n.subtitle ?? '');
    if (n.shape === 'c4_person') {
      lines.push(`${indent}Person(${id}, "${lbl}", "${sub}")`);
    } else if (n.shape === 'database') {
      lines.push(`${indent}ContainerDb(${id}, "${lbl}", "${sub}")`);
    } else if (n.shape === 'sw_queue') {
      lines.push(`${indent}ContainerQueue(${id}, "${lbl}", "${sub}")`);
    } else {
      lines.push(`${indent}Container(${id}, "${lbl}", "${sub}")`);
    }
  };

  const emitGroup = (g: CodecGroup, indent: string): void => {
    lines.push(`${indent}System_Boundary(${sanitizeId(g.id)}, "${escapeMermaidLabel(g.label)}") {`);
    for (const n of nodeByGroup.get(g.id) ?? []) emitNode(n, `${indent}  `);
    for (const sub of childGroupsByParent.get(g.id) ?? []) emitGroup(sub, `${indent}  `);
    lines.push(`${indent}}`);
  };

  for (const n of nodeByGroup.get(undefined) ?? []) emitNode(n, '  ');
  for (const g of childGroupsByParent.get(undefined) ?? []) emitGroup(g, '  ');

  for (const e of graph.edges) {
    const macro = e.startMarker && e.startMarker !== 'none' ? 'BiRel' : 'Rel';
    lines.push(`${'  '}${macro}(${sanitizeId(e.from)}, ${sanitizeId(e.to)}, "${escapeMermaidLabel(e.label ?? '')}")`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Export a `CodecGraph` to clean Mermaid syntax matching its `diagramType`.
 */
export function exportGraphToMermaid(graph: CodecGraph): string {
  const type: CodecDiagramType = graph.diagramType;
  switch (type) {
    case 'sequence':
      return exportSequenceMermaid(graph);
    case 'er':
      return exportErMermaid(graph);
    case 'class':
      return exportClassMermaid(graph);
    case 'state':
      return exportStateMermaid(graph);
    case 'c4':
      return exportC4Mermaid(graph);
    default:
      return exportFlowchartMermaid(graph);
  }
}

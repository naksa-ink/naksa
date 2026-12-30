import type { ShapeKind } from '@naksa/engine';
import {
  sanitizeId,
  type CodecEdge,
  type CodecGraph,
  type CodecGroup,
  type CodecNode,
} from './graph.js';

function extractQuotedStrings(raw: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    out.push(m[1]);
  }
  return out;
}

interface StructScope {
  kind: 'workspace' | 'model' | 'views' | 'group' | 'softwareSystem' | 'container' | 'other';
  id?: string;
  label?: string;
  subtitle?: string;
  parentGroupId?: string;
  hasChildren?: boolean;
}

/**
 * Parse Structurizr DSL (`workspace { model { ... } }`) into a `CodecGraph`.
 */
export function parseStructurizrToGraph(input: string): CodecGraph {
  const nodes = new Map<string, CodecNode>();
  const groups = new Map<string, CodecGroup>();
  const edges: CodecEdge[] = [];
  const scopeStack: StructScope[] = [];
  let title = 'Structurizr Workspace';

  const currentGroupId = (): string | undefined => {
    for (let i = scopeStack.length - 1; i >= 0; i--) {
      const s = scopeStack[i];
      if (s.kind === 'group' || s.kind === 'softwareSystem' || s.kind === 'container') {
        return s.id;
      }
    }
    return undefined;
  };

  const promoteScopeToGroup = (scope: StructScope): void => {
    if (!scope.id || scope.hasChildren) return;
    scope.hasChildren = true;
    // Remove from nodes if it was initially registered as a leaf node
    nodes.delete(scope.id);
    groups.set(scope.id, {
      id: scope.id,
      label: scope.label || scope.id,
      ...(scope.parentGroupId ? { parentId: scope.parentGroupId } : {}),
    });
  };

  const inViews = (): boolean => scopeStack.some((s) => s.kind === 'views');

  let autoCounter = 0;

  for (const rawLine of input.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '').replace(/#.*$/, '').trim();
    if (!line) continue;

    if (line === '}') {
      scopeStack.pop();
      continue;
    }

    // Workspace header
    if (/^workspace\b/i.test(line)) {
      const strs = extractQuotedStrings(line);
      if (strs[0]) title = strs[0];
      if (line.endsWith('{')) scopeStack.push({ kind: 'workspace' });
      continue;
    }

    if (/^model\s*\{$/i.test(line)) {
      scopeStack.push({ kind: 'model' });
      continue;
    }

    if (/^views\s*\{$/i.test(line)) {
      scopeStack.push({ kind: 'views' });
      continue;
    }

    if (inViews()) {
      if (line.endsWith('{')) scopeStack.push({ kind: 'other' });
      continue;
    }

    // Group block: group "Name" {
    const grpMatch = line.match(/^group\s+"([^"]+)"\s*\{$/i);
    if (grpMatch) {
      autoCounter++;
      const parentScope = scopeStack[scopeStack.length - 1];
      if (parentScope && (parentScope.kind === 'softwareSystem' || parentScope.kind === 'container')) {
        promoteScopeToGroup(parentScope);
      }
      const parentId = currentGroupId();
      const id = sanitizeId(grpMatch[1], `group_${autoCounter}`);
      groups.set(id, {
        id,
        label: grpMatch[1],
        ...(parentId ? { parentId } : {}),
      });
      scopeStack.push({ kind: 'group', id, label: grpMatch[1], parentGroupId: parentId, hasChildren: true });
      continue;
    }

    // Element declaration: [id =] (person|softwareSystem|container|component) "Name" ["Desc"] ["Tech"] [{]
    const elemMatch = line.match(
      /^(?:([A-Za-z0-9_]+)\s*=\s*)?(person|softwareSystem|container|component)\s+(.+?)(\s*\{)?$/i,
    );
    if (elemMatch) {
      autoCounter++;
      const kindRaw = elemMatch[2].toLowerCase() as
        | 'person'
        | 'softwaresystem'
        | 'container'
        | 'component';
      const strs = extractQuotedStrings(elemMatch[3]);
      const label = strs[0] || elemMatch[1] || `element_${autoCounter}`;
      const id = sanitizeId(elemMatch[1] || label, `el_${autoCounter}`);
      const desc = strs[1];
      const tech = strs[2];
      const subtitle = tech || desc;
      const opensBlock = Boolean(elemMatch[4]);

      // If parent is a softwareSystem or container, promote parent to a group frame
      const parentScope = scopeStack[scopeStack.length - 1];
      if (parentScope && (parentScope.kind === 'softwareSystem' || parentScope.kind === 'container')) {
        promoteScopeToGroup(parentScope);
      }

      const groupId = currentGroupId();
      let shape: ShapeKind = 'c4_container';
      if (kindRaw === 'person') shape = 'c4_person';
      else if (
        tech &&
        /\b(postgres(?:ql)?|mysql|sqlite|mongo(?:db)?|redis|database|db|sql|rds|dynamo(?:db)?|cosmos(?:db)?|cassandra|snowflake)\b/i.test(tech)
      ) {
        shape = 'database';
      } else if (tech && /\b(kafka|sqs|rabbitmq|pubsub|queue|nats)\b/i.test(tech)) {
        shape = 'sw_queue';
      }

      nodes.set(id, {
        id,
        label,
        ...(subtitle ? { subtitle } : {}),
        shape,
        ...(groupId ? { groupId } : {}),
      });

      if (opensBlock) {
        scopeStack.push({
          kind:
            kindRaw === 'softwaresystem'
              ? 'softwareSystem'
              : kindRaw === 'container'
                ? 'container'
                : 'other',
          id,
          label,
          subtitle,
          parentGroupId: groupId,
          hasChildren: false,
        });
      }
      continue;
    }

    // Relationship: a -> b "label" ["tech"]
    const relMatch = line.match(/^([A-Za-z0-9_.]+)\s*->\s*([A-Za-z0-9_.]+)(.*)$/);
    if (relMatch) {
      const from = sanitizeId(relMatch[1].split('.').pop() || relMatch[1]);
      const to = sanitizeId(relMatch[2].split('.').pop() || relMatch[2]);
      const strs = extractQuotedStrings(relMatch[3] || '');
      const label = [strs[0], strs[1] ? `[${strs[1]}]` : ''].filter(Boolean).join(' ');
      edges.push({
        from,
        to,
        ...(label ? { label } : {}),
        endMarker: 'arrow',
      });
      if (line.endsWith('{')) scopeStack.push({ kind: 'other' });
      continue;
    }

    // Any other block open (e.g. tags, properties)
    if (line.endsWith('{')) {
      scopeStack.push({ kind: 'other' });
    }
  }

  return {
    title,
    diagramType: 'c4',
    direction: 'LR',
    nodes: Array.from(nodes.values()),
    edges,
    groups: Array.from(groups.values()),
  };
}

function escapeDsl(s: string): string {
  return s.replace(/"/g, "'").replace(/\n/g, ' ');
}

/**
 * Export a `CodecGraph` to valid Structurizr DSL (`workspace { model { ... } }`).
 */
export function exportGraphToStructurizr(graph: CodecGraph): string {
  const lines: string[] = [
    `workspace "${escapeDsl(graph.title)}" {`,
    '  model {',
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

  const emitNode = (n: CodecNode, indent: string, insideSystem: boolean): void => {
    const id = sanitizeId(n.id);
    const lbl = escapeDsl(n.label);
    const sub = escapeDsl(n.subtitle ?? '');
    if (n.shape === 'c4_person') {
      lines.push(`${indent}${id} = person "${lbl}" "${sub}"`);
    } else if (insideSystem) {
      lines.push(`${indent}${id} = container "${lbl}" "" "${sub}"`);
    } else {
      lines.push(`${indent}${id} = softwareSystem "${lbl}" "${sub}"`);
    }
  };

  const emitGroup = (g: CodecGroup, indent: string, depth: number): void => {
    const id = sanitizeId(g.id);
    const lbl = escapeDsl(g.label);
    if (depth === 0) {
      lines.push(`${indent}${id} = softwareSystem "${lbl}" {`);
    } else {
      lines.push(`${indent}group "${lbl}" {`);
    }
    for (const n of nodeByGroup.get(g.id) ?? []) emitNode(n, `${indent}  `, true);
    for (const sub of childGroupsByParent.get(g.id) ?? []) emitGroup(sub, `${indent}  `, depth + 1);
    lines.push(`${indent}}`);
  };

  for (const n of nodeByGroup.get(undefined) ?? []) emitNode(n, '    ', false);
  for (const g of childGroupsByParent.get(undefined) ?? []) emitGroup(g, '    ', 0);

  for (const e of graph.edges) {
    lines.push(`    ${sanitizeId(e.from)} -> ${sanitizeId(e.to)} "${escapeDsl(e.label ?? '')}"`);
  }

  lines.push('  }', '}');
  return `${lines.join('\n')}\n`;
}

import type { NaksaBoardFile } from './types.js';
import {
  applyBoardOpsWithDelta,
  type ApplyBoardOpsOptions,
  type ApplyBoardOpsResult,
  type AnchorNearSpec,
  type BoardOp,
} from './ops.js';

const SHAPE_ALIASES: Record<string, string> = {
  group: 'frame',
  frame: 'frame',
  zone: 'frame',
  vpc: 'frame',
  boundary: 'frame',
  subgraph: 'frame',
  layer: 'frame',
  swimlane: 'swimlane',
  lane: 'swimlane',
  db: 'database',
  database: 'database',
  postgres: 'database',
  postgresql: 'database',
  mysql: 'database',
  mongo: 'database',
  mongodb: 'database',
  redis: 'database',
  sqlite: 'database',
  cache: 'database',
  store: 'database',
  queue: 'sw_queue',
  kafka: 'sw_queue',
  topic: 'sw_queue',
  stream: 'sw_queue',
  bus: 'sw_queue',
  pubsub: 'sw_queue',
  rabbitmq: 'sw_queue',
  gateway: 'sw_gateway',
  gw: 'sw_gateway',
  proxy: 'sw_gateway',
  ingress: 'sw_gateway',
  lb: 'sw_gateway',
  router: 'sw_gateway',
  person: 'c4_person',
  user: 'c4_person',
  actor: 'c4_person',
  customer: 'c4_person',
  cloud: 'sw_cloud',
  s3: 'sw_cloud',
  bucket: 'sw_cloud',
  storage: 'sw_cloud',
  external: 'sw_cloud',
  service: 'c4_container',
  svc: 'c4_container',
  container: 'c4_container',
  api: 'c4_container',
  app: 'c4_container',
  worker: 'c4_container',
  module: 'c4_container',
  component: 'rounded_process',
  process: 'process',
  decision: 'decision',
  if: 'decision',
  terminator: 'terminator',
};

export function inferSemanticShapeFromText(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(postgres|postgresql|mysql|mongo|redis|valkey|sqlite|clickhouse|db|database|cache|ledger\s*db)\b/.test(lower)) {
    return 'database';
  }
  if (/\b(kafka|rabbitmq|nats|pubsub|sqs|queue|topic|event\s*bus|stream)\b/.test(lower)) {
    return 'sw_queue';
  }
  if (/\b(gateway|api[-_ ]?gw|envoy|nginx|kong|traefik|ingress|load\s*balancer|waf)\b/.test(lower)) {
    return 'sw_gateway';
  }
  if (/\b(user|customer|admin|operator|person|browser\s*user)\b/.test(lower)) {
    return 'c4_person';
  }
  if (/\b(s3|bucket|blob|cdn|cloudflare)\b/.test(lower)) {
    return 'sw_cloud';
  }
  return 'c4_container';
}

function resolveShapeAlias(raw?: string, fallbackText = ''): string {
  if (!raw) return inferSemanticShapeFromText(fallbackText);
  const key = raw.trim().toLowerCase();
  return SHAPE_ALIASES[key] ?? raw.trim();
}

interface ParsedInlineEndpoint {
  ref: string;
  inlineAddOp?: BoardOp;
}

function parseInlineMermaidEndpoint(rawToken: string): ParsedInlineEndpoint {
  const tok = rawToken.trim();
  // Match `Id[(Label)]` (database), `Id([Label])` (person/terminator), `Id{{Label}}` (gateway/decision), `Id[[Label]]` or `Id[Label]`
  const dbMatch = /^([A-Za-z0-9_.-]+)\[\((.+)\)\]$/.exec(tok);
  if (dbMatch) {
    return {
      ref: dbMatch[1],
      inlineAddOp: { op: 'addNode', id: dbMatch[1], label: dbMatch[2].trim(), shape: 'database' },
    };
  }
  const pillMatch = /^([A-Za-z0-9_.-]+)\(\[(.+)\]\)$/.exec(tok);
  if (pillMatch) {
    return {
      ref: pillMatch[1],
      inlineAddOp: { op: 'addNode', id: pillMatch[1], label: pillMatch[2].trim(), shape: 'c4_person' },
    };
  }
  const hexMatch = /^([A-Za-z0-9_.-]+)\{\{(.+)\}\}$/.exec(tok);
  if (hexMatch) {
    return {
      ref: hexMatch[1],
      inlineAddOp: { op: 'addNode', id: hexMatch[1], label: hexMatch[2].trim(), shape: 'sw_gateway' },
    };
  }
  const boxMatch = /^([A-Za-z0-9_.-]+)\[(.+)\]$/.exec(tok);
  if (boxMatch) {
    const lbl = boxMatch[2].replace(/^["']|["']$/g, '').trim();
    return {
      ref: boxMatch[1],
      inlineAddOp: {
        op: 'addNode',
        id: boxMatch[1],
        label: lbl,
        shape: inferSemanticShapeFromText(`${boxMatch[1]} ${lbl}`),
      },
    };
  }
  return { ref: tok.replace(/^["']|["']$/g, '').trim() };
}

function parseNodeModifiers(rawRest: string): {
  coreText: string;
  shapeToken?: string;
  parentId?: string;
  color?: string;
  anchorNear?: AnchorNearSpec;
  pinned?: boolean;
} {
  let text = rawRest.trim();
  let pinned: boolean | undefined;
  if (/\s!pin(?:ned)?\b/i.test(text)) {
    pinned = true;
    text = text.replace(/\s!pin(?:ned)?\b/gi, '');
  }

  let anchorNear: AnchorNearSpec | undefined;
  const nearRe = /~near\(\s*([^,)]+)\s*(?:,\s*(-?\d+(?:\.\d+)?)\s*(?:,\s*(-?\d+(?:\.\d+)?)\s*)?)?\)/i;
  const nearM = nearRe.exec(text);
  if (nearM) {
    anchorNear = {
      nodeId: nearM[1].trim(),
      ...(nearM[2] !== undefined ? { dx: Number(nearM[2]) } : {}),
      ...(nearM[3] !== undefined ? { dy: Number(nearM[3]) } : {}),
    };
    text = text.replace(nearRe, '').trim();
  }

  let color: string | undefined;
  const colorRe = /(?:^|\s)#([A-Za-z0-9]{3,12})\b/;
  const colM = colorRe.exec(text);
  if (colM) {
    const rawCol = colM[1];
    color = /^[0-9a-fA-F]{6}$/.test(rawCol) ? `#${rawCol}` : rawCol.toLowerCase();
    text = text.replace(colorRe, ' ').trim();
  }

  let parentId: string | undefined;
  const parentRe = /(?:^|\s)@([A-Za-z0-9_.-]+)\b/;
  const parM = parentRe.exec(text);
  if (parM) {
    parentId = parM[1].trim();
    text = text.replace(parentRe, ' ').trim();
  }

  let shapeToken: string | undefined;
  const leadShape = /^\[([A-Za-z0-9_ -]+)\]\s*/.exec(text);
  if (leadShape) {
    shapeToken = leadShape[1].trim();
    text = text.slice(leadShape[0].length).trim();
  } else {
    const trailShape = /\s+\[([A-Za-z0-9_ -]+)\]$/.exec(text);
    if (trailShape) {
      shapeToken = trailShape[1].trim();
      text = text.slice(0, text.length - trailShape[0].length).trim();
    }
  }

  return { coreText: text.trim(), shapeToken, parentId, color, anchorNear, pinned };
}

function splitIdLabelSubtitle(coreText: string): { id?: string; label: string; subtitle?: string } {
  let rest = coreText.trim();
  let id: string | undefined;
  const idMatch = /^([A-Za-z0-9_.-]{1,40})\s*:\s+(.+)$/.exec(rest);
  if (idMatch) {
    id = idMatch[1].trim();
    rest = idMatch[2].trim();
  }
  let subtitle: string | undefined;
  const subMatch = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(rest);
  if (subMatch) {
    rest = subMatch[1].trim();
    subtitle = subMatch[2].trim();
  }
  const label = rest.replace(/^["']|["']$/g, '').trim() || id || 'Node';
  return { ...(id ? { id } : {}), label, ...(subtitle ? { subtitle } : {}) };
}

/**
 * Compiles a token-minimal Naksa Patch DSL string into typed `BoardOp[]`.
 *
 * Supported concise grammar (4-5x fewer tokens than JSON BoardOp arrays):
 *   + [group] core: Core Services (Domain Tier) #indigo
 *   + [db] orders_db: Orders DB (PostgreSQL 16) @core ~near(orders, 0, 120)
 *   ~ orders: Orders API (Go 1.24 · mTLS) @core #blue
 *   - legacy_worker
 *   gw -> orders: mTLS gRPC
 *   orders ~> redis: Cache Lookup
 *   orders <-> inventory: Sync Reservation
 *   gw -x-> legacy_worker
 *   !title Payments Blueprint
 *   !theme dark
 *   !relayout LR
 */
export function parseBoardPatchToOps(patch: string): BoardOp[] {
  const ops: BoardOp[] = [];
  const declaredInlineIds = new Set<string>();
  let activeSubgraphId: string | undefined;

  for (const rawLine of patch.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || (line.startsWith('#') && !line.startsWith('#!'))) {
      continue;
    }
    if (/^(?:flowchart|graph)\s+(?:LR|RL|TB|TD|BT)\b/i.test(line)) {
      continue;
    }

    // Mermaid `subgraph id[Label]` ... `end` block convenience
    const subM = /^subgraph\s+([A-Za-z0-9_.-]+)(?:\s*\[([^\]]+)\])?$/i.exec(line);
    if (subM) {
      activeSubgraphId = subM[1];
      if (!declaredInlineIds.has(activeSubgraphId)) {
        declaredInlineIds.add(activeSubgraphId);
        ops.push({
          op: 'addNode',
          id: activeSubgraphId,
          label: (subM[2] ?? subM[1]).replace(/^["']|["']$/g, '').trim(),
          shape: 'frame',
          color: 'indigo',
        });
      }
      continue;
    }
    if (/^end$/i.test(line) && activeSubgraphId) {
      activeSubgraphId = undefined;
      continue;
    }

    // Directives: !title, !theme, !relayout
    if (line.startsWith('!')) {
      const titleM = /^!title\s+(.+)$/i.exec(line);
      if (titleM) {
        ops.push({ op: 'setTitle', title: titleM[1].trim() });
        continue;
      }
      const themeM = /^!theme\s+(light|dark)$/i.exec(line);
      if (themeM) {
        ops.push({ op: 'setTheme', theme: themeM[1].toLowerCase() as 'light' | 'dark' });
        continue;
      }
      const relayoutM = /^!relayout(?:\s+(LR|TB))?$/i.exec(line);
      if (relayoutM) {
        ops.push({
          op: 'relayout',
          ...(relayoutM[1] ? { direction: relayoutM[1].toUpperCase() as 'LR' | 'TB' } : {}),
        });
        continue;
      }
    }

    // Disconnect: `- A -> B` or `A -x-> B` or `A !-> B`
    const disArrowM = /^(?:-\s*)?(.+?)\s*(?:-x->|!->|--x)\s*(.+)$/.exec(line);
    if (disArrowM) {
      ops.push({
        op: 'disconnect',
        from: disArrowM[1].trim().replace(/^["']|["']$/g, ''),
        to: disArrowM[2].split(':')[0].trim().replace(/^["']|["']$/g, ''),
      });
      continue;
    }
    if (line.startsWith('- ')) {
      const remBody = line.slice(2).trim();
      const remEdge = /^(.+?)\s*(?:-->|->|~>|-\.->|<->)\s*(.+)$/.exec(remBody);
      if (remEdge) {
        ops.push({
          op: 'disconnect',
          from: remEdge[1].trim().replace(/^["']|["']$/g, ''),
          to: remEdge[2].split(':')[0].trim().replace(/^["']|["']$/g, ''),
        });
      } else {
        ops.push({ op: 'removeNode', id: remBody.replace(/^["']|["']$/g, '') });
      }
      continue;
    }

    // Add node: `+ ...`
    if (line.startsWith('+')) {
      const mods = parseNodeModifiers(line.slice(1));
      const { id, label, subtitle } = splitIdLabelSubtitle(mods.coreText);
      const shape = resolveShapeAlias(mods.shapeToken, `${id ?? ''} ${label} ${subtitle ?? ''}`);
      const parentId = mods.parentId ?? (shape !== 'frame' ? activeSubgraphId : undefined);
      if (id) declaredInlineIds.add(id);
      ops.push({
        op: 'addNode',
        ...(id ? { id } : {}),
        label,
        shape,
        ...(subtitle ? { subtitle } : {}),
        ...(parentId ? { parentId } : {}),
        ...(mods.color ? { color: mods.color } : {}),
        ...(mods.anchorNear ? { anchorNear: mods.anchorNear } : {}),
        ...(mods.pinned !== undefined ? { pinned: mods.pinned } : {}),
      });
      continue;
    }

    // Update edge (2.2.1): `~ A -> B: new label` (or `~ A ~> B: new label` to make it dashed)
    if (line.startsWith('~')) {
      const edgeUpd = /^~\s*(.+?)\s*(-->|->|~>)\s*([^:]+?)\s*(?::\s*(.*))?$/.exec(line);
      if (edgeUpd) {
        const unq = (t: string) => t.trim().replace(/^["']|["']$/g, '');
        ops.push({
          op: 'updateEdge',
          from: unq(edgeUpd[1]),
          to: unq(edgeUpd[3]),
          ...(edgeUpd[4] !== undefined && edgeUpd[4].trim() !== '' ? { label: edgeUpd[4].trim() } : {}),
          ...(edgeUpd[2] === '~>' ? { dash: 'dashed' as const } : {}),
        });
        continue;
      }
    }

    // Update node: `~ id: ...`
    if (line.startsWith('~')) {
      const mods = parseNodeModifiers(line.slice(1));
      const { id, label, subtitle } = splitIdLabelSubtitle(mods.coreText);
      const targetId = id ?? label;
      ops.push({
        op: 'updateNode',
        id: targetId,
        ...(id && label ? { label } : {}),
        ...(subtitle !== undefined ? { subtitle } : {}),
        ...(mods.shapeToken ? { shape: resolveShapeAlias(mods.shapeToken, label) } : {}),
        ...(mods.parentId ? { parentId: mods.parentId } : {}),
        ...(mods.color ? { color: mods.color } : {}),
        ...(mods.anchorNear ? { anchorNear: mods.anchorNear } : {}),
        ...(mods.pinned !== undefined ? { pinned: mods.pinned } : {}),
      });
      continue;
    }

    // Edge connection:
    //   `A -->|label| B`
    //   `A -. label .-> B`
    //   `A <--> B: label` / `A <-> B: label`
    //   `A -.-> B: label` / `A ~> B: label`
    //   `A --> B: label`  / `A -> B: label`
    let rawFrom = '';
    let rawTo = '';
    let edgeLabel: string | undefined;
    let dash: 'solid' | 'dashed' = 'solid';
    let duplex = false;

    const pipeEdge = /^(.+?)\s*(<-->|<->|-\.->|~>|-->|->)\s*\|([^|]*)\|\s*(.+)$/.exec(line);
    const midLabelEdge = !pipeEdge
      ? /^(.+?)\s*(-\.\s*([^-]+?)\s*\.->|--\s*([^-]+?)\s*-->)\s*(.+)$/.exec(line)
      : null;
    const stdEdge =
      !pipeEdge && !midLabelEdge
        ? /^(.+?)\s*(<-->|<->|-\.->|~>|-->|->)\s*(.+)$/.exec(line)
        : null;

    if (pipeEdge) {
      rawFrom = pipeEdge[1];
      const arrow = pipeEdge[2];
      edgeLabel = pipeEdge[3].trim() || undefined;
      rawTo = pipeEdge[4];
      dash = arrow === '-.->' || arrow === '~>' ? 'dashed' : 'solid';
      duplex = arrow === '<->' || arrow === '<-->';
    } else if (midLabelEdge) {
      rawFrom = midLabelEdge[1];
      dash = midLabelEdge[2].startsWith('-.') ? 'dashed' : 'solid';
      edgeLabel = (midLabelEdge[3] ?? midLabelEdge[4] ?? '').trim() || undefined;
      rawTo = midLabelEdge[5];
    } else if (stdEdge) {
      rawFrom = stdEdge[1];
      const arrow = stdEdge[2];
      const rhs = stdEdge[3].trim();
      const colonIdx = rhs.indexOf(':');
      if (colonIdx > 0 && !rhs.slice(0, colonIdx).includes('[')) {
        rawTo = rhs.slice(0, colonIdx).trim();
        edgeLabel = rhs.slice(colonIdx + 1).trim() || undefined;
      } else {
        rawTo = rhs;
      }
      dash = arrow === '-.->' || arrow === '~>' ? 'dashed' : 'solid';
      duplex = arrow === '<->' || arrow === '<-->';
    } else {
      continue;
    }

    const epA = parseInlineMermaidEndpoint(rawFrom);
    const epB = parseInlineMermaidEndpoint(rawTo);
    for (const ep of [epA, epB]) {
      if (ep.inlineAddOp && ep.inlineAddOp.op === 'addNode') {
        const key = ep.inlineAddOp.id ?? ep.inlineAddOp.label;
        if (!declaredInlineIds.has(key)) {
          declaredInlineIds.add(key);
          ops.push({
            ...ep.inlineAddOp,
            ...(activeSubgraphId ? { parentId: activeSubgraphId } : {}),
          });
        }
      }
    }

    ops.push({
      op: 'connect',
      from: epA.ref,
      to: epB.ref,
      ...(edgeLabel ? { label: edgeLabel } : {}),
      dash,
      ...(duplex ? { startMarker: 'arrow', endMarker: 'arrow' } : {}),
    });
  }

  return ops;
}

/**
 * Applies a concise declarative Naksa Patch DSL string to a NaksaBoardFile,
 * automatically resolving fuzzy node references and auto-vivifying newly referenced endpoints.
 */
export function applyBoardPatch(
  doc: NaksaBoardFile,
  patch: string,
  options: ApplyBoardOpsOptions = {},
): ApplyBoardOpsResult {
  const ops = parseBoardPatchToOps(patch);
  return applyBoardOpsWithDelta(doc, ops, {
    autoCreateMissingNodes: true,
    ...options,
  });
}

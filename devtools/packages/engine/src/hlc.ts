import type { Connector, DiagramNode, NaksaBoardFile } from './types.js';

export const MAX_HLC_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const MAX_HLC_COUNTER = 99_999;
export const DEFAULT_MCP_DEVICE_ID = 'naksa-mcp';

const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Hybrid Logical Clock (HLC) timestamp per Kulkarni et al., "Logical Physical Clocks",
 * OPODIS 2014 (LNCS 8878, pp. 17-32), serialized in the exact wire format used by
 * Naksa Core/Web sync (`<wallTimeMs:13d>:<counter:05d>:<deviceId>`).
 */
export interface HlcTimestamp {
  wallTimeMs: number;
  counter: number;
  deviceId: string;
}

export type HlcInput = HlcTimestamp | string;

export function isValidHlcDeviceId(deviceId: unknown): deviceId is string {
  return typeof deviceId === 'string' && DEVICE_ID_RE.test(deviceId);
}

export function serializeHlc(ts: HlcTimestamp): string {
  const wall = Math.max(0, Math.trunc(ts.wallTimeMs));
  const counter = Math.max(0, Math.min(MAX_HLC_COUNTER, Math.trunc(ts.counter)));
  const deviceId = isValidHlcDeviceId(ts.deviceId) ? ts.deviceId : DEFAULT_MCP_DEVICE_ID;
  return `${String(wall).padStart(13, '0')}:${String(counter).padStart(5, '0')}:${deviceId}`;
}

export function parseHlc(value: unknown): HlcTimestamp {
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const rawWall = obj.wallTimeMs ?? obj.wall_ms;
    const rawCounter = obj.counter ?? 0;
    const rawDevice = obj.deviceId ?? obj.device_id ?? '';
    const wallTimeMs = typeof rawWall === 'number' ? Math.trunc(rawWall) : Number.NaN;
    const counter = typeof rawCounter === 'number' ? Math.trunc(rawCounter) : Number.NaN;
    const deviceId = String(rawDevice);
    if (
      !Number.isFinite(wallTimeMs) ||
      wallTimeMs < 0 ||
      !Number.isFinite(counter) ||
      counter < 0 ||
      counter > MAX_HLC_COUNTER
    ) {
      throw new Error(`HLC out of range: ${JSON.stringify(value)}`);
    }
    if (!isValidHlcDeviceId(deviceId)) {
      throw new Error(`Invalid HLC deviceId: ${JSON.stringify(deviceId)}`);
    }
    return { wallTimeMs, counter, deviceId };
  }

  if (typeof value === 'string') {
    const firstColon = value.indexOf(':');
    const secondColon = firstColon >= 0 ? value.indexOf(':', firstColon + 1) : -1;
    if (firstColon <= 0 || secondColon <= firstColon + 1 || secondColon >= value.length - 1) {
      throw new Error(`Invalid HLC string: ${JSON.stringify(value)}`);
    }
    const wallPart = value.slice(0, firstColon);
    const counterPart = value.slice(firstColon + 1, secondColon);
    const deviceId = value.slice(secondColon + 1);
    if (!/^\d+$/.test(wallPart) || !/^\d+$/.test(counterPart)) {
      throw new Error(`Invalid HLC numeric components: ${JSON.stringify(value)}`);
    }
    const wallTimeMs = Number.parseInt(wallPart, 10);
    const counter = Number.parseInt(counterPart, 10);
    if (wallTimeMs < 0 || counter < 0 || counter > MAX_HLC_COUNTER) {
      throw new Error(`HLC out of range: ${JSON.stringify(value)}`);
    }
    if (!isValidHlcDeviceId(deviceId)) {
      throw new Error(`Invalid HLC deviceId: ${JSON.stringify(deviceId)}`);
    }
    return { wallTimeMs, counter, deviceId };
  }

  throw new Error(`Unsupported HLC value: ${String(value)}`);
}

export function tryParseHlc(value: unknown): HlcTimestamp | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    return parseHlc(value);
  } catch {
    return null;
  }
}

export function compareHlc(a: HlcInput, b: HlcInput): -1 | 0 | 1 {
  const ha = parseHlc(a);
  const hb = parseHlc(b);
  if (ha.wallTimeMs !== hb.wallTimeMs) {
    return ha.wallTimeMs < hb.wallTimeMs ? -1 : 1;
  }
  if (ha.counter !== hb.counter) {
    return ha.counter < hb.counter ? -1 : 1;
  }
  if (ha.deviceId === hb.deviceId) return 0;
  return ha.deviceId < hb.deviceId ? -1 : 1;
}

export function clampHlc(
  value: HlcInput,
  physicalNowMs: number = Date.now(),
  maxSkewMs: number = MAX_HLC_FUTURE_SKEW_MS,
): { hlc: HlcTimestamp; wasClamped: boolean } {
  const parsed = parseHlc(value);
  const now = Math.max(0, Math.trunc(physicalNowMs));
  if (parsed.wallTimeMs > now + maxSkewMs) {
    return {
      hlc: { wallTimeMs: now, counter: parsed.counter, deviceId: parsed.deviceId },
      wasClamped: true,
    };
  }
  return { hlc: parsed, wasClamped: false };
}

/**
 * Local/send HLC event step (Kulkarni et al., OPODIS 2014, Fig. 5):
 *   l' := l.j
 *   l.j := max(l', pt.j)
 *   if (l.j == l') c.j := c.j + 1 else c.j := 0
 */
export function tickHlc(
  previous?: HlcInput | null,
  physicalNowMs: number = Date.now(),
  deviceId: string = DEFAULT_MCP_DEVICE_ID,
): HlcTimestamp {
  const dev = isValidHlcDeviceId(deviceId) ? deviceId : DEFAULT_MCP_DEVICE_ID;
  const pt = Math.max(0, Math.trunc(physicalNowMs));
  const prev = previous ? tryParseHlc(previous) : null;
  if (!prev) {
    return { wallTimeMs: pt, counter: 0, deviceId: dev };
  }
  const lPrev = prev.wallTimeMs;
  const lNext = Math.max(lPrev, pt);
  if (lNext === lPrev) {
    if (prev.counter >= MAX_HLC_COUNTER) {
      return { wallTimeMs: lNext + 1, counter: 0, deviceId: dev };
    }
    return { wallTimeMs: lNext, counter: prev.counter + 1, deviceId: dev };
  }
  return { wallTimeMs: lNext, counter: 0, deviceId: dev };
}

/**
 * Remote/receive HLC merge step (Kulkarni et al., OPODIS 2014, Fig. 5)
 * with Section 4.2 bounded drift protection `maxSkewMs`:
 *   l' := l.j
 *   l.j := max(l', l.m, pt.j)
 *   if (l.j == l' == l.m) c.j := max(c.j, c.m) + 1
 *   else if (l.j == l')   c.j := c.j + 1
 *   else if (l.j == l.m)  c.j := c.m + 1
 *   else                  c.j := 0
 */
export function receiveHlc(
  local: HlcInput | null | undefined,
  remote: HlcInput,
  physicalNowMs: number = Date.now(),
  deviceId: string = DEFAULT_MCP_DEVICE_ID,
  maxSkewMs: number = MAX_HLC_FUTURE_SKEW_MS,
): HlcTimestamp {
  const dev = isValidHlcDeviceId(deviceId) ? deviceId : DEFAULT_MCP_DEVICE_ID;
  const pt = Math.max(0, Math.trunc(physicalNowMs));
  const loc = local ? tryParseHlc(local) : null;
  const { hlc: rem } = clampHlc(remote, pt, maxSkewMs);

  const lPrev = loc ? loc.wallTimeMs : -1;
  const cPrev = loc ? loc.counter : -1;
  const lRem = rem.wallTimeMs;
  const cRem = rem.counter;
  const lNext = Math.max(lPrev, lRem, pt);

  let cNext: number;
  if (loc && lNext === lPrev && lNext === lRem) {
    cNext = Math.max(cPrev, cRem) + 1;
  } else if (loc && lNext === lPrev) {
    cNext = cPrev + 1;
  } else if (lNext === lRem) {
    cNext = cRem + 1;
  } else {
    cNext = 0;
  }

  if (cNext > MAX_HLC_COUNTER) {
    return { wallTimeMs: lNext + 1, counter: 0, deviceId: dev };
  }
  return { wallTimeMs: lNext, counter: cNext, deviceId: dev };
}

/**
 * Compact 64-bit integer packing (48-bit physical ms + 16-bit logical counter)
 * per Kulkarni et al., Section 6.2.
 */
export function packHlc64(ts: HlcInput): bigint {
  const parsed = parseHlc(ts);
  const wall48 = BigInt(parsed.wallTimeMs) & ((1n << 48n) - 1n);
  const cnt16 = BigInt(Math.min(0xffff, parsed.counter)) & 0xffffn;
  return (wall48 << 16n) | cnt16;
}

export function unpackHlc64(packed: bigint, deviceId: string = DEFAULT_MCP_DEVICE_ID): HlcTimestamp {
  const wallTimeMs = Number((packed >> 16n) & ((1n << 48n) - 1n));
  const counter = Number(packed & 0xffffn);
  return {
    wallTimeMs,
    counter,
    deviceId: isValidHlcDeviceId(deviceId) ? deviceId : DEFAULT_MCP_DEVICE_ID,
  };
}

export class HybridLogicalClock {
  private last: HlcTimestamp | null;
  readonly deviceId: string;

  constructor(deviceId: string = DEFAULT_MCP_DEVICE_ID, initial?: HlcInput | null) {
    this.deviceId = isValidHlcDeviceId(deviceId) ? deviceId : DEFAULT_MCP_DEVICE_ID;
    this.last = initial ? tryParseHlc(initial) : null;
  }

  now(physicalNowMs: number = Date.now()): HlcTimestamp {
    this.last = tickHlc(this.last, physicalNowMs, this.deviceId);
    return this.last;
  }

  receive(
    remote: HlcInput,
    physicalNowMs: number = Date.now(),
    maxSkewMs: number = MAX_HLC_FUTURE_SKEW_MS,
  ): HlcTimestamp {
    this.last = receiveHlc(this.last, remote, physicalNowMs, this.deviceId, maxSkewMs);
    return this.last;
  }

  peek(): HlcTimestamp | null {
    return this.last;
  }
}

function entityHlcOrFallback(entityHlc: string | undefined, docHlc: HlcTimestamp): HlcTimestamp {
  return tryParseHlc(entityHlc) ?? docHlc;
}

function isNewerOrEqual(a: HlcTimestamp, b: HlcTimestamp): boolean {
  return compareHlc(a, b) >= 0;
}

/**
 * Deterministically merges two concurrently edited `.naksa` documents (e.g. a human
 * dragging/pinning nodes in Naksa Studio/Web while `naksa-mcp` adds services/edges on disk)
 * using per-entity HLC Last-Write-Wins registers and HLC deletion tombstones.
 */
export function mergeNaksaBoards(
  docA: NaksaBoardFile,
  docB: NaksaBoardFile,
  options: { deviceId?: string; nowMs?: number } = {},
): NaksaBoardFile {
  const nowMs = options.nowMs ?? Date.now();
  const deviceId = options.deviceId ?? DEFAULT_MCP_DEVICE_ID;
  const fallbackA: HlcTimestamp =
    tryParseHlc(docA.meta.hlc) ?? {
      wallTimeMs: Number.isFinite(Date.parse(docA.meta.updatedAt))
        ? Date.parse(docA.meta.updatedAt)
        : 0,
      counter: 0,
      deviceId: docA.meta.deviceId ?? 'replica-a',
    };
  const fallbackB: HlcTimestamp =
    tryParseHlc(docB.meta.hlc) ?? {
      wallTimeMs: Number.isFinite(Date.parse(docB.meta.updatedAt))
        ? Date.parse(docB.meta.updatedAt)
        : 0,
      counter: 0,
      deviceId: docB.meta.deviceId ?? 'replica-b',
    };

  const mergedClock = receiveHlc(fallbackA, fallbackB, nowMs, deviceId);
  const mergedTombstones: Record<string, string> = {};

  for (const src of [docA.meta.tombstones ?? {}, docB.meta.tombstones ?? {}]) {
    for (const [key, rawTs] of Object.entries(src)) {
      const parsed = tryParseHlc(rawTs);
      if (!parsed) continue;
      const existing = tryParseHlc(mergedTombstones[key]);
      if (!existing || compareHlc(parsed, existing) > 0) {
        mergedTombstones[key] = serializeHlc(parsed);
      }
    }
  }

  // Merge DiagramNodes per ID by HLC LWW, respecting deletion tombstones
  const nodesById = new Map<string, { node: DiagramNode; hlc: HlcTimestamp }>();
  for (const [doc, docFallback] of [
    [docA, fallbackA],
    [docB, fallbackB],
  ] as const) {
    const docPinned = new Set(doc.meta.pinnedNodeIds ?? []);
    for (const n of doc.snapshot.diagramNodes) {
      const nHlc = entityHlcOrFallback(n.hlc, docFallback);
      const tomb = tryParseHlc(mergedTombstones[`node:${n.id}`]);
      if (tomb && compareHlc(tomb, nHlc) >= 0) {
        continue;
      }
      const prev = nodesById.get(n.id);
      const normalizedNode: DiagramNode = {
        ...n,
        ...(n.pinned || docPinned.has(n.id) ? { pinned: true } : {}),
        hlc: serializeHlc(nHlc),
      };
      if (!prev || isNewerOrEqual(nHlc, prev.hlc)) {
        // Preserve pinned flag if either replica explicitly pinned this surviving node and the newer write didn't unpin it
        const keepPinned =
          normalizedNode.pinned ?? prev?.node.pinned;
        nodesById.set(n.id, {
          node: keepPinned ? { ...normalizedNode, pinned: true } : normalizedNode,
          hlc: nHlc,
        });
      }
    }
  }

  const survivingNodeIds = new Set(nodesById.keys());

  // Merge Connectors per ID by HLC LWW, dropping dangling edges to deleted nodes
  const edgesById = new Map<string, { edge: Connector; hlc: HlcTimestamp }>();
  for (const [doc, docFallback] of [
    [docA, fallbackA],
    [docB, fallbackB],
  ] as const) {
    for (const c of doc.snapshot.connectors) {
      if (c.fromId && !survivingNodeIds.has(c.fromId)) continue;
      if (c.toId && !survivingNodeIds.has(c.toId)) continue;
      const cHlc = entityHlcOrFallback(c.hlc, docFallback);
      const tombById = tryParseHlc(mergedTombstones[`edge:${c.id}`]);
      const pairTombKey = c.fromId && c.toId ? `edgePair:${c.fromId}->${c.toId}` : '';
      const tombByPair = pairTombKey ? tryParseHlc(mergedTombstones[pairTombKey]) : null;
      if ((tombById && compareHlc(tombById, cHlc) >= 0) || (tombByPair && compareHlc(tombByPair, cHlc) >= 0)) {
        continue;
      }
      const prev = edgesById.get(c.id);
      const normalizedEdge: Connector = { ...c, hlc: serializeHlc(cHlc) };
      if (!prev || isNewerOrEqual(cHlc, prev.hlc)) {
        edgesById.set(c.id, { edge: normalizedEdge, hlc: cHlc });
      }
    }
  }

  const newerDoc = compareHlc(fallbackB, fallbackA) >= 0 ? docB : docA;
  const olderDoc = newerDoc === docB ? docA : docB;
  const mergedNodes = Array.from(nodesById.values()).map((x) => x.node);
  const mergedEdges = Array.from(edgesById.values()).map((x) => x.edge);
  const pinnedNodeIds = mergedNodes.filter((n) => n.pinned).map((n) => n.id);

  return {
    schema: Math.max(docA.schema, docB.schema) as 1 | 2,
    meta: {
      ...olderDoc.meta,
      ...newerDoc.meta,
      createdAt:
        docA.meta.createdAt <= docB.meta.createdAt ? docA.meta.createdAt : docB.meta.createdAt,
      updatedAt: new Date(mergedClock.wallTimeMs).toISOString(),
      hlc: serializeHlc(mergedClock),
      deviceId,
      ...(pinnedNodeIds.length > 0 ? { pinnedNodeIds } : {}),
      ...(Object.keys(mergedTombstones).length > 0 ? { tombstones: mergedTombstones } : {}),
    },
    snapshot: {
      ...newerDoc.snapshot,
      diagramNodes: mergedNodes,
      connectors: mergedEdges,
    },
    ...(newerDoc.model ?? olderDoc.model ? { model: newerDoc.model ?? olderDoc.model } : {}),
    ...(newerDoc.activeViewId ?? olderDoc.activeViewId
      ? { activeViewId: newerDoc.activeViewId ?? olderDoc.activeViewId }
      : {}),
  };
}

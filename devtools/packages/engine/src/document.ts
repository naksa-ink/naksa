import type { ArchitectureModel } from './model/types.js';
import type { BoardSnapshot, NaksaBoardFile, NaksaBoardMeta, ThemeMode } from './types.js';

export function createEmptySnapshot(): BoardSnapshot {
  return {
    diagramNodes: [],
    connectors: [],
    strokes: [],
    stickies: [],
    boxes: [],
    mediaItems: [],
  };
}

function normalizeSnapshot(raw: unknown): BoardSnapshot {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    diagramNodes: Array.isArray(obj.diagramNodes) ? obj.diagramNodes : [],
    connectors: Array.isArray(obj.connectors) ? obj.connectors : [],
    strokes: Array.isArray(obj.strokes) ? obj.strokes : [],
    stickies: Array.isArray(obj.stickies) ? obj.stickies : [],
    boxes: Array.isArray(obj.boxes) ? obj.boxes : [],
    mediaItems: Array.isArray(obj.mediaItems) ? obj.mediaItems : [],
  };
}

function normalizeModel(raw: unknown): ArchitectureModel | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  return {
    elements: Array.isArray(obj.elements) ? obj.elements : [],
    relationships: Array.isArray(obj.relationships) ? obj.relationships : [],
    views: Array.isArray(obj.views) ? obj.views : [],
  };
}

/**
 * Parses and validates a versioned `*.naksa` JSON document (schema v1 or v2).
 */
export function parseNaksaFile(raw: string): NaksaBoardFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid .naksa JSON: ${(err as Error).message}`);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid .naksa file: expected JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schema !== 1 && obj.schema !== 2) {
    throw new Error(`Unsupported .naksa schema version: ${String(obj.schema)} (expected 1 or 2)`);
  }
  const schema: 1 | 2 = obj.schema;
  if (!obj.meta || typeof obj.meta !== 'object') {
    throw new Error('Invalid .naksa file: missing meta object');
  }
  const rawMeta = obj.meta as Record<string, unknown>;
  const now = new Date().toISOString();
  const theme: ThemeMode | undefined =
    rawMeta.theme === 'dark' ? 'dark' : rawMeta.theme === 'light' ? 'light' : undefined;

  const meta: NaksaBoardMeta = {
    title: typeof rawMeta.title === 'string' && rawMeta.title.trim() ? rawMeta.title : 'Untitled Diagram',
    ...(theme ? { theme } : {}),
    createdAt: typeof rawMeta.createdAt === 'string' ? rawMeta.createdAt : now,
    updatedAt: typeof rawMeta.updatedAt === 'string' ? rawMeta.updatedAt : now,
    ...(typeof rawMeta.hlc === 'string' && rawMeta.hlc.trim() ? { hlc: rawMeta.hlc.trim() } : {}),
    ...(typeof rawMeta.deviceId === 'string' && rawMeta.deviceId.trim()
      ? { deviceId: rawMeta.deviceId.trim() }
      : {}),
    ...(Array.isArray(rawMeta.pinnedNodeIds)
      ? {
          pinnedNodeIds: rawMeta.pinnedNodeIds.filter(
            (x): x is string => typeof x === 'string' && x.length > 0,
          ),
        }
      : {}),
    ...(rawMeta.tombstones && typeof rawMeta.tombstones === 'object'
      ? { tombstones: rawMeta.tombstones as Record<string, string> }
      : {}),
    ...(rawMeta.share && typeof rawMeta.share === 'object'
      ? { share: rawMeta.share as NaksaBoardMeta['share'] }
      : {}),
  };

  const model = schema === 2 ? normalizeModel(obj.model) : undefined;
  const activeViewId =
    schema === 2 && typeof obj.activeViewId === 'string' && obj.activeViewId.trim()
      ? obj.activeViewId
      : undefined;

  return {
    schema,
    meta,
    snapshot: normalizeSnapshot(obj.snapshot),
    ...(model ? { model } : {}),
    ...(activeViewId ? { activeViewId } : {}),
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src).sort()) {
      const v = src[key];
      if (v !== undefined) {
        out[key] = canonicalize(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Serializes a NaksaBoardFile to deterministic 2-space JSON for clean git diffs.
 */
export function serializeNaksaFile(doc: NaksaBoardFile): string {
  const ordered: Record<string, unknown> = {
    schema: doc.schema,
    meta: canonicalize(doc.meta),
    snapshot: {
      diagramNodes: doc.snapshot.diagramNodes.map(canonicalize),
      connectors: doc.snapshot.connectors.map(canonicalize),
      strokes: doc.snapshot.strokes.map(canonicalize),
      stickies: doc.snapshot.stickies.map(canonicalize),
      boxes: doc.snapshot.boxes.map(canonicalize),
      mediaItems: doc.snapshot.mediaItems.map(canonicalize),
    },
  };
  if (doc.schema === 2 && doc.model) {
    ordered.model = {
      elements: doc.model.elements.map(canonicalize),
      relationships: doc.model.relationships.map(canonicalize),
      views: doc.model.views.map(canonicalize),
    };
  }
  if (doc.schema === 2 && doc.activeViewId !== undefined) {
    ordered.activeViewId = doc.activeViewId;
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

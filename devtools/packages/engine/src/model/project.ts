import type { BoardSnapshot, Connector, DiagramNode, ShapeKind } from '../types.js';
import type {
  ArchitectureModel,
  ArchitectureView,
  ModelElement,
  ModelElementKind,
  ModelRelationship,
} from './types.js';
import { getShapeDef } from '../geometry/shapes.js';
import {
  inferBoundarySemanticColor,
  resolveBuiltInTechGlyph,
} from '../geometry/techIcons.js';
import {
  layoutGrid,
  layoutRadial,
  layoutSequence,
  layoutSugiyama,
} from '../layout/sugiyama.js';

const ASYNC_REL_KINDS = new Set(['calls_async', 'publishes', 'subscribes']);

function mapElementKindToStyle(kind: ModelElementKind): {
  shape: ShapeKind;
  color: string;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
} {
  switch (kind) {
    case 'person':
      return { shape: 'c4_person', color: 'indigo' };
    case 'software_system':
      return { shape: 'c4_container', color: 'blue' };
    case 'container':
      return { shape: 'c4_container', color: 'blue' };
    case 'component':
      return { shape: 'rounded_process', color: 'teal' };
    case 'database':
      return { shape: 'database', color: 'emerald' };
    case 'queue':
      return { shape: 'sw_queue', color: 'violet' };
    case 'cloud_resource':
      return { shape: 'sw_cloud', color: 'blue' };
    case 'external':
      return { shape: 'sw_cloud', color: 'neutral', strokeStyle: 'dashed' };
    case 'boundary':
      return { shape: 'frame', color: '', strokeStyle: 'dashed' };
    case 'deployment_node':
      return { shape: 'frame', color: 'indigo', strokeStyle: 'solid' };
    default:
      return { shape: 'process', color: 'neutral' };
  }
}

function buildConnectorLabel(rel: ModelRelationship): string | undefined {
  const parts: string[] = [];
  if (rel.label && rel.label.trim()) {
    parts.push(rel.label.trim());
  }
  const proto = rel.protocol?.trim() || rel.technology?.trim();
  if (proto) {
    const joined = parts.join(' ');
    if (!joined.toLowerCase().includes(proto.toLowerCase())) {
      parts.push(parts.length > 0 ? `[${proto}]` : proto);
    }
  }
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function selectVisibleElements(
  model: ArchitectureModel,
  view?: ArchitectureView,
): ModelElement[] {
  const byId = new Map(model.elements.map((el) => [el.id, el]));
  const childrenOf = new Map<string, string[]>();
  for (const el of model.elements) {
    if (el.parentId && byId.has(el.parentId)) {
      if (!childrenOf.has(el.parentId)) childrenOf.set(el.parentId, []);
      childrenOf.get(el.parentId)!.push(el.id);
    }
  }

  const addAncestors = (id: string, target: Set<string>) => {
    let cur = byId.get(id)?.parentId;
    let guard = 0;
    while (cur && byId.has(cur) && guard++ < 32) {
      target.add(cur);
      cur = byId.get(cur)?.parentId;
    }
  };

  const addDescendants = (id: string, target: Set<string>) => {
    const stack = [id];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const kid of childrenOf.get(cur) ?? []) {
        if (!target.has(kid)) {
          target.add(kid);
          stack.push(kid);
        }
      }
    }
  };

  let visibleIds = new Set<string>(model.elements.map((e) => e.id));

  if (view) {
    // 1. Focus element filtering
    if (view.focusElementId && byId.has(view.focusElementId)) {
      const focused = new Set<string>([view.focusElementId]);
      addDescendants(view.focusElementId, focused);
      addAncestors(view.focusElementId, focused);

      // Include direct neighbors of focused subtree
      const snapshotFocused = new Set(focused);
      for (const rel of model.relationships) {
        if (snapshotFocused.has(rel.fromId) && byId.has(rel.toId)) {
          focused.add(rel.toId);
          addAncestors(rel.toId, focused);
        } else if (snapshotFocused.has(rel.toId) && byId.has(rel.fromId)) {
          focused.add(rel.fromId);
          addAncestors(rel.fromId, focused);
        }
      }
      visibleIds = focused;
    }

    // 2. Context view gentle filtering (only when no explicit focus/includeTags and hierarchy has systems + components)
    if (
      view.kind === 'context' &&
      !view.focusElementId &&
      (!view.includeTags || view.includeTags.length === 0)
    ) {
      const hasSystems = model.elements.some((e) => e.kind === 'software_system');
      if (hasSystems) {
        const contextIds = new Set<string>();
        for (const el of model.elements) {
          if (
            el.kind === 'person' ||
            el.kind === 'software_system' ||
            el.kind === 'external' ||
            el.kind === 'boundary'
          ) {
            contextIds.add(el.id);
          }
        }
        if (contextIds.size > 0) {
          visibleIds = contextIds;
        }
      }
    }

    // 3. includeTags
    if (view.includeTags && view.includeTags.length > 0) {
      const includeSet = new Set(view.includeTags.map((t) => t.toLowerCase()));
      const matched = new Set<string>();
      for (const el of model.elements) {
        if (!visibleIds.has(el.id)) continue;
        const tags = (el.tags ?? []).map((t) => t.toLowerCase());
        if (tags.some((t) => includeSet.has(t))) {
          matched.add(el.id);
          addAncestors(el.id, matched);
        }
      }
      visibleIds = matched;
    }

    // 4. excludeTags
    if (view.excludeTags && view.excludeTags.length > 0) {
      const excludeSet = new Set(view.excludeTags.map((t) => t.toLowerCase()));
      for (const el of model.elements) {
        const tags = (el.tags ?? []).map((t) => t.toLowerCase());
        if (tags.some((t) => excludeSet.has(t))) {
          visibleIds.delete(el.id);
        }
      }
    }
  }

  return model.elements.filter((el) => visibleIds.has(el.id));
}

/**
 * Projects a semantic ArchitectureModel + selected view into a render-ready, laid-out BoardSnapshot.
 */
export function projectModelToBoard(
  model: ArchitectureModel,
  viewId?: string,
): BoardSnapshot {
  const view =
    (viewId ? model.views.find((v) => v.id === viewId) : model.views[0]) ?? undefined;

  const visibleElements = selectVisibleElements(model, view);
  const visibleIds = new Set(visibleElements.map((e) => e.id));

  // Track which visible elements have visible children (so they render as compound frames)
  const hasVisibleChildren = new Set<string>();
  for (const el of visibleElements) {
    if (el.parentId && visibleIds.has(el.parentId)) {
      hasVisibleChildren.add(el.parentId);
    }
  }

  let boundaryIndex = 0;
  const rawNodes: DiagramNode[] = visibleElements.map((el) => {
    const isCompound = hasVisibleChildren.has(el.id);
    const style = mapElementKindToStyle(el.kind);
    const shape: ShapeKind = isCompound ? 'frame' : style.shape;
    const def = getShapeDef(shape);

    const isInferred = el.confidence !== undefined && el.confidence < 0.85;
    const tags = [...(el.tags ?? [])];
    if (isInferred && !tags.includes('inferred')) {
      tags.push('inferred');
    }

    let subtitle = el.technology?.trim() || undefined;
    if (isInferred) {
      subtitle = subtitle ? `${subtitle} · inferred` : 'inferred';
    }

    const autoGlyph = !isCompound && !el.icon ? resolveBuiltInTechGlyph(el.name, subtitle, shape) : undefined;
    const hasIcon = Boolean(el.icon || autoGlyph);
    const labelLen = Math.max(el.name.length, subtitle ? Math.round(subtitle.length * 0.85) : 0);
    const w = isCompound
      ? Math.max(260, labelLen * 8.5 + 84)
      : Math.max(def.w, Math.min(284, labelLen * 8.2 + (hasIcon ? 74 : 46)));
    const h = isCompound ? 172 : Math.max(def.h, subtitle ? 78 : def.h);

    const resolvedColor = isCompound
      ? inferBoundarySemanticColor(el.name, subtitle, boundaryIndex++)
      : style.color || 'neutral';

    const node: DiagramNode = {
      id: el.id,
      kind: 'diagram_node',
      shape,
      label: el.name,
      ...(subtitle ? { subtitle } : {}),
      color: resolvedColor,
      ...(style.strokeStyle ? { strokeStyle: style.strokeStyle } : {}),
      ...(el.parentId && visibleIds.has(el.parentId) ? { parentId: el.parentId } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(el.icon
        ? el.icon.trim().startsWith('<')
          ? { iconSvg: el.icon.trim() }
          : { iconKey: el.icon.trim(), ...(autoGlyph ? { iconSvg: autoGlyph } : {}) }
        : autoGlyph
          ? { iconSvg: autoGlyph }
          : {}),
      x: 0,
      y: 0,
      w,
      h,
    };

    return node;
  });

  const connectors: Connector[] = [];
  for (const rel of model.relationships) {
    if (rel.kind === 'contains') continue;
    if (!visibleIds.has(rel.fromId) || !visibleIds.has(rel.toId)) continue;
    if (rel.fromId === rel.toId) continue;

    const isAsync = ASYNC_REL_KINDS.has(rel.kind);
    const isDeploy = rel.kind === 'deploys_to';
    const label = buildConnectorLabel(rel);

    connectors.push({
      id: rel.id,
      kind: 'connector',
      fromId: rel.fromId,
      toId: rel.toId,
      fromPort: 'auto',
      toPort: 'auto',
      ...(label ? { label } : {}),
      routing: 'ortho',
      dash: isAsync ? 'dashed' : isDeploy ? 'dotted' : 'solid',
      ...(isAsync ? { animated: true } : {}),
      endMarker: 'arrow',
    });
  }

  // Apply initial synchronous layout matching the view's direction & algorithm preference
  const direction = view?.direction ?? 'LR';
  const algo = view?.layoutAlgorithm ?? (view?.kind === 'sequence' ? 'sequence' : 'sugiyama');
  let diagramNodes: DiagramNode[];
  switch (algo) {
    case 'radial':
      diagramNodes = layoutRadial(rawNodes, connectors, view?.focusElementId);
      break;
    case 'grid':
      diagramNodes = layoutGrid(rawNodes);
      break;
    case 'sequence':
      diagramNodes = layoutSequence(rawNodes, connectors);
      break;
    default:
      diagramNodes = layoutSugiyama(rawNodes, connectors, { direction });
      break;
  }

  return {
    diagramNodes,
    connectors,
    strokes: [],
    stickies: [],
    boxes: [],
    mediaItems: [],
  };
}

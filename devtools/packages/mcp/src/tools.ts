import fs from 'node:fs';
import path from 'node:path';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  applyBoardOps,
  applyBoardOpsWithDelta,
  boardToMermaid,
  computeArchitecturalStrata,
  countContainmentViolations,
  createBoard,
  discoverArchitectureTraces,
  foldCrossCuttingBackplane,
  layoutWithElk,
  lintArchitecture,
  mergeNaksaBoards,
  optimizeLayout,
  parseBoardPatchToOps,
  parseNaksaFile,
  projectSnapshotAtLod,
  rankNodeOutages,
  renderBoardToInteractiveHtml,
  renderBoardToPng,
  renderBoardToSvg,
  scoreDiagramLayout,
  serializeHlc,
  serializeNaksaFile,
  simulateNodeOutage,
  summarizeBoard,
  tickHlc,
  type BackplaneMode,
  type BoardOp,
  type BoardSnapshot,
  type EdgeInput,
  type GroupInput,
  type LayoutAlgorithm,
  type LayoutConstraint,
  type LintIssue,
  type NaksaBoardFile,
  type NodeInput,
  type SemanticLodLevel,
  type ThemeMode,
} from '@naksa/engine';
import {
  getIconById,
  listCategories,
  resolveIconForTech,
  searchIcons,
} from '@naksa/icons';
import {
  detectDiagramFormat,
  exportDiagram,
  importDiagram,
  type DiagramFormat,
} from '@naksa/codecs';
import {
  defaultTitleForWorkspace,
  detectBoardDrift,
  ingestedToNaksaFile,
  ingestWorkspace,
  type ArchitectureViewKind,
  type CodeGranularity,
  type IngestionResult,
} from '@naksa/ingest';
import {
  addWatermark,
  boardSvgToPdf,
  getPdfInfo,
  mergePdfs,
  rotatePdf,
  splitPdf,
  stampSignature,
} from '@naksa/pdf-local';
import {
  createShareSnapshot,
  getAuthStatus,
  listMyShares,
  revokeShareSnapshot,
  updateShareSnapshot,
} from '@naksa/auth';
import type { WorkspaceSandbox } from './sandbox.js';

const AUTH_REQUIRED_MESSAGE =
  'Sign-in is required only to create a public/unlisted share link on naksa.ink. Run `npx naksa-mcp login` or set NAKSA_API_KEY.';

const ALL_DIAGRAM_FORMATS: DiagramFormat[] = [
  'naksa',
  'mermaid',
  'd2',
  'plantuml',
  'structurizr',
  'dot',
  'excalidraw',
  'drawio',
];

const LAYOUT_ALGORITHMS: LayoutAlgorithm[] = [
  'auto',
  'elk',
  'sugiyama',
  'radial',
  'grid',
  'sequence',
];

function jsonResult(data: unknown, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function authRequiredResult(): CallToolResult {
  return jsonResult({
    auth_required: true,
    message: AUTH_REQUIRED_MESSAGE,
  });
}

function ensureExt(filePath: string, ext: string): string {
  return filePath.toLowerCase().endsWith(ext) ? filePath : `${filePath}${ext}`;
}

function defaultOutputPath(inputPath: string, suffixOrExt: string): string {
  const parsed = path.parse(inputPath);
  if (suffixOrExt.startsWith('.')) {
    return path.join(parsed.dir, `${parsed.name}${suffixOrExt}`);
  }
  return path.join(parsed.dir, `${parsed.name}${suffixOrExt}${parsed.ext}`);
}

function isDiagramFormat(value: unknown): value is DiagramFormat {
  return typeof value === 'string' && (ALL_DIAGRAM_FORMATS as string[]).includes(value);
}

function detectFormatFromPathOrContent(
  filePath: string,
  rawContent: string,
  explicit?: unknown,
): DiagramFormat {
  if (isDiagramFormat(explicit)) {
    return explicit;
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.naksa')) return 'naksa';
  if (lower.endsWith('.drawio') || lower.endsWith('.xml')) return 'drawio';
  if (lower.endsWith('.mmd') || lower.endsWith('.mermaid')) return 'mermaid';
  if (lower.endsWith('.d2')) return 'd2';
  if (lower.endsWith('.puml') || lower.endsWith('.plantuml')) return 'plantuml';
  if (lower.endsWith('.dsl')) return 'structurizr';
  if (lower.endsWith('.dot') || lower.endsWith('.gv')) return 'dot';
  if (lower.endsWith('.excalidraw') || lower.endsWith('.excalidraw.json')) return 'excalidraw';
  return detectDiagramFormat(rawContent);
}

function shapeAllowsSideIcon(shape: string): boolean {
  return (
    shape !== 'frame' &&
    shape !== 'swimlane' &&
    shape !== 'circle_event' &&
    shape !== 'decision' &&
    shape !== 'legal_clause' &&
    shape !== 'c4_person' &&
    shape !== 'erd_entity' &&
    shape !== 'uml_class' &&
    shape !== 'sw_lifeline' &&
    shape !== 'text'
  );
}

function inferSemanticColorForNode(label: string, subtitle: string | undefined, shape: string): string | undefined {
  if (shape === 'decision' || shape === 'legal_clause') return 'amber';
  if (shape === 'database') return 'emerald';
  if (shape === 'c4_person') return 'indigo';
  if (shape === 'erd_entity') return 'teal';
  if (shape === 'uml_class') return 'violet';

  const text = `${label} ${subtitle ?? ''}`;
  if (/\b(auth|oauth|passkey|jwt|mtls|waf|shield|guard|ddos|pii|firewall|kms|hsm|security|iam|policy|compliance)\b/i.test(text)) {
    return 'rose';
  }
  if (/\b(db|database|ledger|sql|store|vault|bucket|cache|lock|storage|warehouse|olap|vector|graph|artifact|worm)\b/i.test(text)) {
    return 'emerald';
  }
  if (/\b(model|llm|ai|ml|gnn|agent|planner|rerank|embedding|rag|copilot|inference|frontier|neural)\b/i.test(text)) {
    return 'violet';
  }
  if (/\b(queue|kafka|stream|event|bus|webhook|relay|cdc|outbox|pubsub|worker|dispatcher|otel|telemetry|trace|indexer|ast)\b/i.test(text)) {
    return 'amber';
  }
  if (/\b(client|mobile|ios|android|web|browser|ui|workbench|sdk|wallet|checkout|user|partner|portal|app|feed|venue|broker|fix|itch|globex|clearing|settlement|exchange)\b/i.test(text)) {
    return 'blue';
  }
  if (/\b(fpga|nic|kernel|dma|clock|ptp|onload|hardware|verilog|asic)\b/i.test(text)) {
    return 'teal';
  }
  if (/\b(gateway|ingress|proxy|router|mesh|api|coordinator|orchestrator|saga|sandbox|fx|rail|iso|sepa|ach|service|engine|sequencer|raft|matching|disruptor|ring|book|consensus)\b/i.test(text)) {
    return 'indigo';
  }
  return undefined;
}

function inferSourceDirection(rawSource: string, fallback: 'LR' | 'TB' = 'LR'): 'LR' | 'TB' {
  const mmd = rawSource.match(/^\s*(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/im);
  if (mmd) {
    const dir = mmd[1].toUpperCase();
    return dir === 'TB' || dir === 'TD' || dir === 'BT' ? 'TB' : 'LR';
  }
  const d2 = rawSource.match(/\bdirection\s*:\s*(down|up|right|left)\b/i);
  if (d2) {
    const dir = d2[1].toLowerCase();
    return dir === 'down' || dir === 'up' ? 'TB' : 'LR';
  }
  const dot = rawSource.match(/\brankdir\s*=\s*"?(TB|BT|LR|RL)"?/i);
  if (dot) {
    const dir = dot[1].toUpperCase();
    return dir === 'TB' || dir === 'BT' ? 'TB' : 'LR';
  }
  if (/\bleft\s+to\s+right\s+direction\b/i.test(rawSource)) return 'LR';
  if (/\btop\s+to\s+bottom\s+direction\b/i.test(rawSource)) return 'TB';
  return fallback;
}

function enrichSnapshotWithIcons(snapshot: BoardSnapshot): BoardSnapshot {
  const diagramNodes = snapshot.diagramNodes.map((node) => {
    if (node.shape === 'frame' || node.shape === 'swimlane') {
      return node;
    }
    if (!shapeAllowsSideIcon(node.shape)) {
      const semantic =
        !node.color || node.color === 'neutral'
          ? inferSemanticColorForNode(node.label, node.subtitle, node.shape)
          : undefined;
      const cleaned = { ...node };
      delete cleaned.iconSvg;
      delete cleaned.svgBody;
      return semantic ? { ...cleaned, color: semantic } : cleaned;
    }
    if (node.iconSvg) {
      return node;
    }
    if (node.svgBody) {
      return { ...node, iconSvg: node.svgBody };
    }
    const query = [node.label, node.subtitle].filter(Boolean).join(' ');
    const icon =
      (node.iconKey ? getIconById(node.iconKey) ?? null : null) ??
      resolveIconForTech(query);
    const labelNeedW = Math.round(Math.min(node.label.length, 26) * 7.4 + 68);
    const subNeedW = node.subtitle ? Math.round(Math.min(node.subtitle.length, 32) * 6.3 + 74) : 0;
    const minFittedWidth = Math.min(276, Math.max(node.w, labelNeedW, subNeedW));
    if (!icon) {
      const semantic =
        !node.color || node.color === 'neutral'
          ? inferSemanticColorForNode(node.label, node.subtitle, node.shape)
          : undefined;
      return {
        ...node,
        w: minFittedWidth,
        ...(semantic ? { color: semantic } : {}),
      };
    }
    return {
      ...node,
      w: minFittedWidth,
      iconKey: icon.id,
      iconSvg: icon.svgInner,
      ...(!node.color || node.color === 'neutral' ? { color: icon.color } : {}),
    };
  });
  return { ...snapshot, diagramNodes };
}

function lintIssueFingerprint(issue: LintIssue): string {
  const nIds = (issue.nodeIds ?? []).slice().sort().join(',');
  const eIds = (issue.edgeIds ?? []).slice().sort().join(',');
  return `${issue.id}::${issue.category}::${nIds}::${eIds}::${issue.message}`;
}

function buildArchitectureDigest(ingested: IngestionResult, doc: NaksaBoardFile) {
  const hasRecoveredModules = doc.snapshot.diagramNodes.some(
    (n) => n.id.startsWith('mod_') || n.id.startsWith('layer_'),
  );
  const nodeById = new Map(doc.snapshot.diagramNodes.map((n) => [n.id, n]));
  const elemById = new Map(ingested.elements.map((e) => [e.id, e]));

  const boundaries = doc.snapshot.diagramNodes
    .filter((n) => n.shape === 'frame' || n.shape === 'swimlane')
    .map((b) => {
      const members = doc.snapshot.diagramNodes
        .filter((c) => c.parentId === b.id && c.shape !== 'frame' && c.shape !== 'swimlane')
        .map((c) => c.label);
      return {
        id: b.id,
        label: b.label,
        subtitle: b.subtitle ?? null,
        memberCount: members.length,
        members,
      };
    });

  const highlights = ingested.elements
    .filter((e) => e.kind !== 'boundary')
    .slice(0, 18)
    .map((e) => ({
      id: e.id,
      name: e.name,
      kind: e.kind,
      technology: e.technology ?? null,
      source: e.source.line ? `${e.source.file}:${e.source.line}` : e.source.file,
      ...(typeof e.metadata?.fileCount === 'number' ? { fileCount: e.metadata.fileCount } : {}),
    }));

  const evidenceEdges = ingested.relationships.slice(0, 20).map((r) => ({
    from: elemById.get(r.fromId)?.name ?? nodeById.get(r.fromId)?.label ?? r.fromId,
    to: elemById.get(r.toId)?.name ?? nodeById.get(r.toId)?.label ?? r.toId,
    kind: r.kind,
    label: r.label ?? r.protocol ?? null,
    evidence: r.source.line ? `${r.source.file}:${r.source.line}` : r.source.file,
  }));

  return {
    recoveryMode: hasRecoveredModules ? 'module-ast-lar' : 'polyglot-service-topology',
    boundaries,
    highlights,
    evidenceEdges,
  };
}

export type ToolProfile = 'full' | 'core';

const CORE_LEAN_TOOL_DEFINITIONS: Tool[] = [
  {
    name: 'naksa_diagram_create',
    description:
      'Create a .naksa diagram from `mermaid`, `patch` DSL, or `groups`/`nodes`/`edges` with auto-icons and ELK/Sugiyama layout.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        title: { type: 'string' },
        mermaid: { type: 'string' },
        patch: {
          type: 'string',
          description: 'Concise DSL: "+ [group] core: Core\\n+ [gateway] gw: Gateway\\n+ [db] db: Postgres @core\\ngw -> db: SQL".',
        },
        groups: { type: 'array', items: { type: 'object' } },
        nodes: { type: 'array', items: { type: 'object' } },
        edges: { type: 'array', items: { type: 'object' } },
        direction: { type: 'string', enum: ['auto', 'LR', 'TB'] },
        theme: { type: 'string', enum: ['light', 'dark'] },
        renderPng: { type: 'boolean' },
      },
      required: ['path', 'title'],
    },
  },
  {
    name: 'naksa_diagram_read',
    description: 'Read a .naksa diagram summary (use mode="compact" to omit Mermaid text).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        mode: { type: 'string', enum: ['summary', 'compact'] },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_edit',
    description:
      'Incrementally edit a .naksa diagram via `patch` DSL ("+ [db] r: Redis @core ~near(api,0,120)\\napi -> r: SQL\\napi ~> r: Async\\n~ api: API (Go)\\n~ api -> r: HTTPS / mTLS\\n- api -> r\\n- old_node") or `ops`, preserving positions.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        patch: {
          type: 'string',
          description:
            'Line DSL: "+ [shape] id: Label @parent", "a -> b: Label" (solid), "a ~> b: Label" (dashed), "~ id: New Label", "~ a -> b: New Label" (relabel edge), "- a -> b" (disconnect edge), "- id" (remove node).',
        },
        ops: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              op: {
                type: 'string',
                enum: ['addNode', 'updateNode', 'removeNode', 'connect', 'disconnect', 'updateEdge', 'relayout'],
              },
              id: { type: 'string' },
              from: { type: 'string' },
              to: { type: 'string' },
              label: { type: 'string' },
              shape: { type: 'string' },
              parentId: { type: 'string' },
              dash: { type: 'string', enum: ['solid', 'dashed', 'dotted'] },
            },
            required: ['op'],
          },
        },
        preserveExistingPositions: { type: 'boolean' },
        responseMode: { type: 'string', enum: ['compact', 'critique', 'summary'] },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_render',
    description: 'Render .naksa to svg, @2x inline png, pdf, or interactive html (optional L1/L2/L3 lod and backplane="badges").',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        format: { type: 'string', enum: ['svg', 'png', 'pdf', 'html'] },
        outputPath: { type: 'string' },
        lod: { type: 'string', enum: ['L1', 'L2', 'L3'] },
        backplane: { type: 'string', enum: ['wires', 'badges', 'auto'] },
        theme: { type: 'string', enum: ['light', 'dark'] },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_model_ingest',
    description:
      'Recover architecture from a codebase or infra directory (AST+modularity+LAR modules or Compose/K8s/Terraform topology) into .naksa + optional inline PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        granularity: { type: 'string', enum: ['auto', 'module', 'service'] },
        view: { type: 'string', enum: ['container', 'deployment', 'context'] },
        outputPath: { type: 'string' },
        direction: { type: 'string', enum: ['auto', 'LR', 'TB'] },
        backplane: { type: 'string', enum: ['wires', 'badges'] },
        renderPng: { type: 'boolean' },
      },
    },
  },
  {
    name: 'naksa_diagram_simulate',
    description: 'Simulate node outage blast-radius (sync hard-fail vs async queue degradation), rank SPOFs, and extract traces.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        failedNodeId: { type: 'string' },
      },
      required: ['path'],
    },
  },
];

export function getToolDefinitions(profile: ToolProfile = 'full'): Tool[] {
  if (profile === 'core') {
    return CORE_LEAN_TOOL_DEFINITIONS;
  }
  return TOOL_DEFINITIONS;
}

export const TOOL_DEFINITIONS: Tool[] = [
  {
    name: 'naksa_diagram_create',
    description:
      'Create a local .naksa diagram from Mermaid, Naksa Patch DSL, or structured groups/nodes/edges with icons and ELK/Sugiyama layout.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output .naksa path.' },
        title: { type: 'string', description: 'Diagram title.' },
        mermaid: { type: 'string', description: 'Optional Mermaid definition.' },
        patch: {
          type: 'string',
          description:
            'Optional concise Naksa Patch DSL lines, e.g. "+ [group] core: Core\\n+ [gateway] gw: API Gateway\\n+ [db] db: Postgres @core\\ngw -> db: SQL".',
        },
        groups: {
          type: 'array',
          description: 'Optional boundary frames referenced via parentId.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              subtitle: { type: 'string' },
              parentId: { type: 'string' },
              color: { type: 'string' },
            },
            required: ['id', 'label'],
          },
        },
        nodes: {
          type: 'array',
          description: 'Optional nodes when not using Mermaid/patch.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              shape: {
                type: 'string',
                description:
                  'c4_container, sw_gateway, sw_queue, sw_cloud, database, c4_person, process, decision, terminator, frame, swimlane',
              },
              subtitle: { type: 'string' },
              parentId: { type: 'string', description: 'Parent group/frame ID.' },
              color: { type: 'string' },
            },
            required: ['label'],
          },
        },
        edges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
              label: { type: 'string' },
              dash: { type: 'string', enum: ['solid', 'dashed', 'dotted'] },
              routing: { type: 'string', enum: ['ortho', 'smoothstep', 'curved', 'straight'] },
            },
            required: ['from', 'to'],
          },
        },
        direction: { type: 'string', enum: ['auto', 'LR', 'TB'], description: 'Flow orientation (default auto/LR).' },
        theme: { type: 'string', enum: ['light', 'dark'] },
        renderPng: { type: 'boolean', description: 'Also render sibling @2x PNG and return image inline.' },
      },
      required: ['path', 'title'],
    },
  },
  {
    name: 'naksa_diagram_read',
    description:
      'Read a .naksa diagram summary (nodes with parentId, edges, and optional Mermaid; use mode="compact" to omit Mermaid).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        mode: { type: 'string', enum: ['summary', 'compact'] },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_edit',
    description:
      'Incrementally edit a .naksa diagram via concise `patch` DSL lines (4-5x fewer tokens) OR typed `ops`, preserving surviving coordinates with HLC stamping.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        patch: {
          type: 'string',
          description:
            'Concise delta DSL: "+ [db] redis: Redis Cache @core ~near(api,0,120)\\napi ~> redis: Cache\\n~ api: Orders API (Go)\\n~ api -> redis: relabel existing edge\\n- old_svc\\napi -x-> old_svc".',
        },
        ops: {
          type: 'array',
          description: 'Optional structured BoardOp list (provide `patch` or `ops`).',
          items: {
            type: 'object',
            properties: {
              op: {
                type: 'string',
                enum: [
                  'addNode',
                  'updateNode',
                  'removeNode',
                  'connect',
                  'disconnect',
                  'relayout',
                  'setTheme',
                  'setTitle',
                ],
              },
              id: { type: 'string' },
              label: { type: 'string' },
              shape: { type: 'string' },
              subtitle: { type: 'string' },
              parentId: { type: 'string' },
              color: { type: 'string' },
              x: { type: 'number' },
              y: { type: 'number' },
              w: { type: 'number' },
              h: { type: 'number' },
              pinned: { type: 'boolean' },
              anchorNear: {
                type: 'object',
                properties: {
                  nodeId: { type: 'string' },
                  dx: { type: 'number' },
                  dy: { type: 'number' },
                },
                required: ['nodeId'],
              },
              from: { type: 'string' },
              to: { type: 'string' },
              dash: { type: 'string' },
              routing: { type: 'string' },
              direction: { type: 'string', enum: ['LR', 'TB'] },
              theme: { type: 'string', enum: ['light', 'dark'] },
              title: { type: 'string' },
            },
            required: ['op'],
          },
        },
        preserveExistingPositions: { type: 'boolean' },
        autoCreateMissingNodes: { type: 'boolean' },
        responseMode: {
          type: 'string',
          enum: ['compact', 'critique', 'summary'],
          description: '"compact" (default delta receipt), "critique" (differential lint), or "summary".',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_render',
    description:
      'Render a .naksa diagram to SVG, @2x PNG (returned inline), PDF, or interactive 2D/3D HTML, with optional L1/L2/L3 LOD and backplane badge compression.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        format: { type: 'string', enum: ['svg', 'png', 'pdf', 'html'] },
        outputPath: { type: 'string' },
        lod: { type: 'string', enum: ['L1', 'L2', 'L3'] },
        collapsedBoundaryIds: { type: 'array', items: { type: 'string' } },
        backplane: {
          type: 'string',
          enum: ['wires', 'badges', 'auto'],
          description: '"wires" (default) draws every edge; "badges"/"auto" folds >=6-caller telemetry/flag/log sinks into receiver badges.',
        },
        theme: { type: 'string', enum: ['light', 'dark'] },
        scale: { type: 'number' },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_convert',
    description:
      'Convert diagrams offline between Naksa (.naksa), Mermaid (.mmd), D2 (.d2), PlantUML (.puml), Structurizr DSL (.dsl), Graphviz DOT (.dot), Excalidraw (.excalidraw), and draw.io (.drawio). 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: {
          type: 'string',
          description: 'Workspace-relative path to source diagram file.',
        },
        outputPath: { type: 'string', description: 'Workspace-relative path to target file.' },
        from: {
          type: 'string',
          enum: ALL_DIAGRAM_FORMATS,
          description: 'Optional source format override (auto-detected if omitted).',
        },
        to: {
          type: 'string',
          enum: ALL_DIAGRAM_FORMATS,
          description: 'Target format.',
        },
        title: { type: 'string', description: 'Optional title when converting to .naksa or .drawio.' },
      },
      required: ['inputPath', 'outputPath', 'to'],
    },
  },
  {
    name: 'naksa_diagram_list',
    description:
      'List all .naksa diagram files in the workspace root with their titles, themes, and node/edge counts. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  // --- 8 New v2.0 Local-First Agentic Tools ---
  {
    name: 'naksa_model_ingest',
    description:
      'Scan a local codebase or infrastructure directory (TypeScript/JS + tsconfig aliases, Python, Go, Rust, Docker Compose + .env, Kubernetes YAML, Terraform, OpenAPI/AsyncAPI), recover either internal layered module architecture (AST imports + Louvain modularity + Combinatorial LAR strata) or multi-service topology with file:line evidence, auto-zone flat service graphs, run layout + power-confluent routing, and write a .naksa file (optionally returning an inline @2x PNG). 100% local, zero network.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Directory to scan (default "."). Alias of subpath / directory.',
        },
        subpath: {
          type: 'string',
          description: 'Directory to scan (default ".").',
        },
        directory: {
          type: 'string',
          description: 'Directory to scan (alias of path / subpath).',
        },
        granularity: {
          type: 'string',
          enum: ['auto', 'module', 'service'],
          description:
            'Recovery depth: "auto" (default) recovers internal code modules on single-package repos and service topology on multi-service repos; "module" forces file-import AST + modularity + LAR layer recovery; "service" keeps manifest/container scanning.',
        },
        view: {
          type: 'string',
          enum: ['container', 'deployment', 'context'],
          description: 'Architectural view projection (default "container").',
        },
        autoZone: {
          type: 'boolean',
          description: 'Optionally wrap flat service graphs into synthetic Edge, Core, Data, and Observability zone frames (default false).',
        },
        outputPath: {
          type: 'string',
          description: 'Output .naksa file path (default "architecture.naksa").',
        },
        title: { type: 'string', description: 'Optional board title override.' },
        direction: {
          type: 'string',
          enum: ['auto', 'LR', 'TB'],
          description: 'Layout orientation ("auto" default selects LR or TB for optimal aspect ratio).',
        },
        backplane: {
          type: 'string',
          enum: ['wires', 'badges'],
          description: 'Use "badges" in PNG preview to fold >=6-caller telemetry/flag sinks into receiver badges (default "wires").',
        },
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Board theme (default "light").' },
        renderPng: {
          type: 'boolean',
          description: 'When true, also renders a sibling @2x PNG and returns the rendered image inline (default false).',
        },
      },
    },
  },
  {
    name: 'naksa_layout_optimize',
    description:
      'Run the ELK + Sugiyama layout optimizer (with auto LR/TB orientation selection) on a .naksa diagram and save the highest-scoring layout.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        algorithm: { type: 'string', enum: LAYOUT_ALGORITHMS },
        direction: { type: 'string', enum: ['auto', 'LR', 'TB'] },
        constraints: { type: 'array', items: { type: 'object' } },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_critique',
    description:
      'Audit a .naksa diagram for geometric quality and STRIDE/structural lint issues; set autoHeal=true to fix overlaps and layout issues in-place.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        autoHeal: { type: 'boolean', description: 'Automatically optimize layout if overlaps/containment/crossings fail.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_drift_check',
    description:
      'Ingest live workspace code & infra and compare it against a curated .naksa architecture diagram to detect drift (undocumented services/edges, stale nodes). Optionally auto-apply suggested ops while preserving curated layout positions. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the curated .naksa diagram.' },
        subpath: { type: 'string', description: 'Workspace-relative directory to scan (default ".").' },
        autoApply: {
          type: 'boolean',
          description: 'When true, automatically apply suggestedOps (default false).',
        },
        preserveLayout: {
          type: 'boolean',
          description: 'When autoApply is true, preserve surviving node coordinates instead of running full relayout (default true).',
        },
        ignoreBoundaries: {
          type: 'boolean',
          description: 'Ignore network/namespace boundary frames during drift comparison (default true).',
        },
        includeRemovalsInOps: {
          type: 'boolean',
          description: 'Include removeNode/disconnect ops for stale elements in suggestedOps (default true).',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_import_any',
    description:
      'Auto-detect and import any of 8 diagram formats (mermaid, d2, plantuml, structurizr, dot, excalidraw, drawio, naksa) from raw text or a local file, run dual ELK/Sugiyama layout optimization, and save as .naksa. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Raw diagram source text (provide either input or inputPath).' },
        inputPath: { type: 'string', description: 'Workspace-relative path to source diagram file.' },
        outputPath: { type: 'string', description: 'Workspace-relative path for the output .naksa file.' },
        format: {
          type: 'string',
          enum: ALL_DIAGRAM_FORMATS,
          description: 'Optional format override (auto-detected if omitted).',
        },
        title: { type: 'string', description: 'Optional diagram title override.' },
        direction: { type: 'string', enum: ['LR', 'TB'], description: 'Layout direction (default "LR").' },
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Board theme (default "light").' },
      },
      required: ['outputPath'],
    },
  },
  {
    name: 'naksa_diagram_export_any',
    description:
      'Export a .naksa diagram to any of 10 formats: mermaid, d2, plantuml, structurizr, dot, excalidraw, drawio, svg, png, or pdf. Optionally writes to outputPath and returns exported text (or file path for binary png/pdf). 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the .naksa file.' },
        format: {
          type: 'string',
          enum: ['mermaid', 'd2', 'plantuml', 'structurizr', 'dot', 'excalidraw', 'drawio', 'svg', 'png', 'pdf', 'html'],
          description: 'Target export format.',
        },
        outputPath: { type: 'string', description: 'Optional workspace-relative output file path.' },
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Theme override for svg/png/pdf.' },
        scale: { type: 'number', description: 'PNG raster scale (default 2).' },
      },
      required: ['path', 'format'],
    },
  },
  {
    name: 'naksa_icon_search',
    description:
      'Search the curated @naksa/icons vector icon registry (AWS, GCP, Azure, Kubernetes, Databases, AI/ML, Frameworks, Security) by keyword or category. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Technology or component query (e.g. "postgres", "aws lambda", "kafka").' },
        category: { type: 'string', description: 'Optional category filter (e.g. aws, gcp, azure, k8s, database, ai).' },
        limit: { type: 'number', description: 'Maximum number of icons to return (default 20).' },
      },
    },
  },
  {
    name: 'naksa_explain_diagram',
    description:
      'Produce a structured architectural walkthrough of a .naksa diagram including boundaries, components, entrypoints, data flows, STRIDE security lint findings, and layout quality score. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the .naksa file.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_diagram_simulate',
    description:
      'Run executable architecture simulation on a .naksa diagram: discovers end-to-end sync/async/telemetry trace journeys, ranks Single Points of Failure (SPOFs), simulates outage blast-radius (cascading sync failures vs queue-buffered async degradation), and computes 4-plane 2.5D stratification. 100% local, zero network.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the .naksa file.' },
        failedNodeId: {
          type: 'string',
          description: 'Optional node ID to simulate killing (defaults to highest-impact SPOF).',
        },
      },
      required: ['path'],
    },
  },
  // --- Notes & PDF Tools ---
  {
    name: 'naksa_note_create',
    description:
      'Create a local Markdown note (.md) in the workspace, optionally embedding a link/preview to a .naksa diagram. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path for the Markdown note (e.g. "notes/rfc.md").' },
        title: { type: 'string', description: 'Note heading title.' },
        body: { type: 'string', description: 'Markdown body content.' },
        diagramPath: { type: 'string', description: 'Optional relative path to a .naksa diagram or rendered .svg/.png to embed.' },
      },
      required: ['path', 'title'],
    },
  },
  {
    name: 'naksa_note_append',
    description:
      'Append a Markdown section or diagram reference to an existing local .md note. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the existing .md note.' },
        heading: { type: 'string', description: 'Optional section heading.' },
        content: { type: 'string', description: 'Markdown content to append.' },
        diagramPath: { type: 'string', description: 'Optional diagram path to embed in the appended section.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'naksa_pdf_info',
    description:
      'Inspect a local PDF file offline and return page count, metadata (title, author, subject, creator), and page dimensions. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the PDF file.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_pdf_merge',
    description:
      'Merge two or more local PDF files into a single PDF offline. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPaths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered list of workspace-relative PDF paths to merge.',
        },
        outputPath: { type: 'string', description: 'Workspace-relative path for the merged PDF.' },
      },
      required: ['inputPaths', 'outputPath'],
    },
  },
  {
    name: 'naksa_pdf_split',
    description:
      'Extract specific pages or ranges (e.g. "1-3,5") from a local PDF into a new PDF offline. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the source PDF.' },
        pageRanges: { type: 'string', description: '1-based page ranges, e.g. "1-3,5".' },
        outputPath: { type: 'string', description: 'Workspace-relative path for the extracted PDF.' },
      },
      required: ['path', 'pageRanges', 'outputPath'],
    },
  },
  {
    name: 'naksa_pdf_rotate',
    description:
      'Rotate all or selected pages of a local PDF by 90, 180, or 270 degrees offline. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the source PDF.' },
        degrees: { type: 'number', enum: [90, 180, 270], description: 'Clockwise rotation in degrees.' },
        pages: {
          type: 'array',
          items: { type: 'number' },
          description: 'Optional 1-based page numbers to rotate (defaults to all pages).',
        },
        outputPath: { type: 'string', description: 'Optional output path; defaults to overwriting or sibling "-rotated.pdf".' },
      },
      required: ['path', 'degrees'],
    },
  },
  {
    name: 'naksa_pdf_stamp_signature',
    description:
      'Stamp a crisp visual ink signature box (or PNG signature image) with optional UTC timestamp onto a local PDF offline. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the source PDF.' },
        outputPath: { type: 'string', description: 'Optional output path; defaults to sibling "-signed.pdf".' },
        page: { type: 'number', description: '1-based page number to stamp (defaults to last page).' },
        signerName: { type: 'string', description: 'Display name of the signer.' },
        imagePngPath: { type: 'string', description: 'Optional workspace-relative path to a PNG signature image.' },
        x: { type: 'number', description: 'Optional X coordinate in PDF points.' },
        y: { type: 'number', description: 'Optional Y coordinate in PDF points.' },
        width: { type: 'number', description: 'Optional width of signature box in PDF points.' },
        includeTimestamp: { type: 'boolean', description: 'Include UTC timestamp (default true).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_pdf_watermark',
    description:
      'Apply a diagonal text watermark across every page of a local PDF offline. 100% local.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to the source PDF.' },
        text: { type: 'string', description: 'Watermark text (e.g. "CONFIDENTIAL", "DRAFT").' },
        outputPath: { type: 'string', description: 'Optional output path; defaults to sibling "-watermarked.pdf".' },
        opacity: { type: 'number', description: 'Opacity between 0.05 and 1 (default 0.2).' },
        fontSize: { type: 'number', description: 'Font size in points (default 44).' },
        angle: { type: 'number', description: 'Rotation angle in degrees (default 35).' },
      },
      required: ['path', 'text'],
    },
  },
  {
    name: 'naksa_auth_status',
    description:
      'Check local Naksa authentication status and workspace root. Does not make any network requests.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  // --- 3 Optional Cloud Share Tools (Sign-In Required) ---
  {
    name: 'naksa_share',
    description:
      'Upload a local .naksa diagram, .md note, or .pdf to naksa.ink to create or update an unlisted/public share link. Sign-in is required ONLY for cloud sharing.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to a .naksa, .md, or .pdf file.' },
        visibility: { type: 'string', enum: ['unlisted', 'public'], description: 'Share visibility (default unlisted).' },
        title: { type: 'string', description: 'Optional title override for the share.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'naksa_share_list',
    description:
      'List your active naksa.ink cloud shares. Requires sign-in (`npx naksa-mcp login` or NAKSA_API_KEY).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'naksa_share_revoke',
    description:
      'Revoke an existing naksa.ink cloud share link by share ID. Requires sign-in.',
    inputSchema: {
      type: 'object',
      properties: {
        shareId: { type: 'string', description: 'ID of the share snapshot to revoke.' },
      },
      required: ['shareId'],
    },
  },
];

export async function executeTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  sandbox: WorkspaceSandbox,
): Promise<CallToolResult> {
  const args = rawArgs ?? {};

  try {
    switch (name) {
      case 'naksa_diagram_create': {
        const targetRel = ensureExt(String(args.path), '.naksa');
        const absPath = sandbox.resolveWritePath(targetRel);
        const explicitDir: 'LR' | 'TB' | 'auto' | undefined =
          args.direction === 'TB'
            ? 'TB'
            : args.direction === 'LR'
              ? 'LR'
              : args.direction === 'auto'
                ? 'auto'
                : undefined;
        const mermaidSrc = typeof args.mermaid === 'string' ? args.mermaid.trim() : '';
        const patchSrc = typeof args.patch === 'string' ? args.patch.trim() : '';
        const optDirection: 'LR' | 'TB' | 'auto' =
          explicitDir ?? (mermaidSrc ? inferSourceDirection(mermaidSrc, 'LR') : 'auto');
        const initDir: 'LR' | 'TB' = optDirection === 'TB' ? 'TB' : 'LR';
        const theme: ThemeMode = args.theme === 'dark' ? 'dark' : 'light';
        const title = String(args.title || 'Untitled Diagram');

        let doc: NaksaBoardFile;
        if (mermaidSrc) {
          doc = importDiagram(mermaidSrc, 'mermaid');
          doc.meta.title = title;
          doc.meta.theme = theme;
        } else {
          doc = createBoard({
            title,
            groups: Array.isArray(args.groups) ? (args.groups as GroupInput[]) : undefined,
            nodes: Array.isArray(args.nodes) ? (args.nodes as NodeInput[]) : undefined,
            edges: Array.isArray(args.edges) ? (args.edges as EdgeInput[]) : undefined,
            direction: initDir,
            theme,
          });
          if (patchSrc) {
            const patchOps = parseBoardPatchToOps(patchSrc);
            doc = applyBoardOps(doc, patchOps, {
              preserveExistingPositions: false,
              autoCreateMissingNodes: true,
            });
          }
        }

        doc.snapshot = enrichSnapshotWithIcons(doc.snapshot);
        const isSequence = doc.snapshot.diagramNodes.some((n) => n.shape === 'sw_lifeline');
        const opt = await optimizeLayout(doc.snapshot, {
          algorithm: isSequence ? 'sequence' : 'auto',
          direction: optDirection,
        });
        doc.snapshot = opt.snapshot;
        const hlcCreate = tickHlc(doc.meta.hlc);
        doc.meta.hlc = serializeHlc(hlcCreate);
        doc.meta.updatedAt = new Date(hlcCreate.wallTimeMs).toISOString();

        fs.writeFileSync(absPath, serializeNaksaFile(doc), 'utf8');
        const createPayload: Record<string, unknown> = {
          path: sandbox.toRelative(absPath),
          hlc: doc.meta.hlc,
          engineUsed: opt.engineUsed,
          score: opt.score,
          summary: summarizeBoard(doc),
        };

        if (args.renderPng === true) {
          const pngAbs = sandbox.resolveWritePath(defaultOutputPath(sandbox.toRelative(absPath), '.png'));
          const pngBytes = await renderBoardToPng(doc.snapshot, { theme, scale: 2 });
          fs.writeFileSync(pngAbs, pngBytes);
          createPayload.pngPath = sandbox.toRelative(pngAbs);
          createPayload.pngBytes = pngBytes.byteLength;
          return {
            content: [
              { type: 'text', text: JSON.stringify(createPayload, null, 2) },
              { type: 'image', data: Buffer.from(pngBytes).toString('base64'), mimeType: 'image/png' },
            ],
          };
        }

        return jsonResult(createPayload);
      }

      case 'naksa_diagram_read': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        if (args.mode === 'topology') {
          return jsonResult({
            path: sandbox.toRelative(absPath),
            hlc: doc.meta.hlc ?? null,
            title: doc.meta.title,
            theme: doc.meta.theme ?? 'light',
            nodeCount: doc.snapshot.diagramNodes.length,
            edgeCount: doc.snapshot.connectors.length,
            nodes: doc.snapshot.diagramNodes.map((n) => ({
              id: n.id,
              label: n.label,
              shape: n.shape,
              ...(n.parentId ? { parentId: n.parentId } : {}),
            })),
            edges: doc.snapshot.connectors.map((c) =>
              `${c.fromId ?? '?'} ${c.dash === 'dashed' ? '~>' : '->'} ${c.toId ?? '?'}${c.label ? `: ${c.label}` : ''} [${c.id}]`,
            ),
          });
        }
        const fullSummary = summarizeBoard(doc);
        if (args.mode === 'compact') {
          const { mermaid: _omitMermaid, ...compactSummary } = fullSummary;
          return jsonResult({
            path: sandbox.toRelative(absPath),
            hlc: doc.meta.hlc ?? null,
            share: doc.meta.share ?? null,
            summary: compactSummary,
          });
        }
        return jsonResult({
          path: sandbox.toRelative(absPath),
          hlc: doc.meta.hlc ?? null,
          share: doc.meta.share ?? null,
          summary: fullSummary,
        });
      }

      case 'naksa_diagram_edit': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        const patchText = typeof args.patch === 'string' ? args.patch.trim() : '';
        const patchOps = patchText ? parseBoardPatchToOps(patchText) : [];
        const explicitOps = Array.isArray(args.ops) ? (args.ops as BoardOp[]) : [];
        const ops: BoardOp[] = [...patchOps, ...explicitOps];
        if (ops.length === 0) {
          throw new Error('Provide either `patch` (declarative delta string) or `ops` (array of BoardOp).');
        }
        const preserveExistingPositions =
          typeof args.preserveExistingPositions === 'boolean'
            ? args.preserveExistingPositions
            : undefined;
        const autoCreateMissingNodes =
          typeof args.autoCreateMissingNodes === 'boolean'
            ? args.autoCreateMissingNodes
            : Boolean(patchText);
        const responseMode =
          args.responseMode === 'summary' || args.responseMode === 'critique'
            ? args.responseMode
            : 'compact';

        const beforeIssueKeys =
          responseMode === 'critique'
            ? new Set(
                lintArchitecture({ model: doc.model, snapshot: doc.snapshot }).issues.map(
                  lintIssueFingerprint,
                ),
              )
            : null;

        const { doc: updated, delta } = applyBoardOpsWithDelta(doc, ops, {
          ...(preserveExistingPositions !== undefined ? { preserveExistingPositions } : {}),
          autoCreateMissingNodes,
        });
        updated.snapshot = enrichSnapshotWithIcons(updated.snapshot);

        // Automatic Semi-Interactive ELK handoff ONLY if incremental node mutation saturated a parent container frame (O(N) check, <0.1ms)
        const touchedNodeGeometry = delta.addedNodeIds.length > 0 || delta.updatedNodeIds.length > 0;
        if (touchedNodeGeometry && countContainmentViolations(updated.snapshot) > 0) {
          updated.snapshot = await layoutWithElk(updated.snapshot, {
            interactive: true,
            direction: 'LR',
          });
        }

        fs.writeFileSync(absPath, serializeNaksaFile(updated), 'utf8');

        if (responseMode === 'summary') {
          return jsonResult({
            path: sandbox.toRelative(absPath),
            hlc: updated.meta.hlc,
            appliedOps: ops.length,
            delta,
            summary: summarizeBoard(updated),
          });
        }

        if (responseMode === 'critique') {
          const lint = lintArchitecture({ model: updated.model, snapshot: updated.snapshot });
          const layoutMetrics = lint.layoutScore;
          const afterKeys = new Set(lint.issues.map(lintIssueFingerprint));
          const newIssues = beforeIssueKeys
            ? lint.issues.filter((iss) => !beforeIssueKeys.has(lintIssueFingerprint(iss)))
            : lint.issues;
          let resolvedIssueCount = 0;
          if (beforeIssueKeys) {
            for (const bk of beforeIssueKeys) {
              if (!afterKeys.has(bk)) resolvedIssueCount++;
            }
          }
          return jsonResult({
            path: sandbox.toRelative(absPath),
            hlc: updated.meta.hlc,
            appliedOps: ops.length,
            delta,
            critique: {
              passed: lint.passed,
              deltaPassed: newIssues.length === 0,
              score: lint.score,
              layoutMetrics,
              newIssues,
              preExistingIssueCount: lint.issues.length - newIssues.length,
              resolvedIssueCount,
              issues: lint.issues,
            },
          });
        }

        return jsonResult({
          path: sandbox.toRelative(absPath),
          hlc: updated.meta.hlc,
          appliedOps: ops.length,
          ...delta,
        });
      }

      case 'naksa_diagram_render': {
        const absBoardPath = sandbox.resolveReadPath(String(args.path));
        const doc = parseNaksaFile(fs.readFileSync(absBoardPath, 'utf8'));
        const lod: SemanticLodLevel | undefined =
          args.lod === 'L1' || args.lod === 'L2' || args.lod === 'L3' ? args.lod : undefined;
        const collapsedBoundaryIds = Array.isArray(args.collapsedBoundaryIds)
          ? args.collapsedBoundaryIds.map(String)
          : undefined;
        const activeSnapshotBase = lod
          ? projectSnapshotAtLod(doc.snapshot, { level: lod, collapsedBoundaryIds })
          : doc.snapshot;
        const backplaneMode: BackplaneMode =
          args.backplane === 'badges' || args.backplane === 'auto' ? args.backplane : 'wires';
        let activeSnapshot = activeSnapshotBase;
        let foldedSinksInfo: ReturnType<typeof foldCrossCuttingBackplane>['foldedSinks'] = [];
        if (backplaneMode !== 'wires') {
          const folded = foldCrossCuttingBackplane(activeSnapshotBase);
          if (folded.foldedSinks.length > 0) {
            foldedSinksInfo = folded.foldedSinks;
            const reopt = await optimizeLayout(folded.snapshot, {
              algorithm: 'auto',
              direction: 'auto',
            });
            activeSnapshot = reopt.snapshot;
          }
        }
        const format = (
          args.format === 'png' || args.format === 'pdf' || args.format === 'html'
            ? args.format
            : 'svg'
        ) as 'svg' | 'png' | 'pdf' | 'html';
        const theme: ThemeMode =
          args.theme === 'dark' || args.theme === 'light'
            ? args.theme
            : (doc.meta.theme ?? 'light');
        const outRel =
          typeof args.outputPath === 'string' && args.outputPath.trim()
            ? args.outputPath
            : defaultOutputPath(sandbox.toRelative(absBoardPath), `.${format}`);
        const absOutPath = sandbox.resolveWritePath(outRel);

        if (format === 'html') {
          const html = renderBoardToInteractiveHtml(
            lod ? { ...doc, snapshot: activeSnapshot } : doc,
            { theme, ...(lod ? { initialLod: lod } : {}) },
          );
          fs.writeFileSync(absOutPath, html, 'utf8');
          return jsonResult({
            path: sandbox.toRelative(absOutPath),
            format: 'html',
            ...(lod ? { lod } : {}),
            bytes: Buffer.byteLength(html, 'utf8'),
          });
        }

        if (format === 'svg') {
          const svg = renderBoardToSvg(activeSnapshot, { theme });
          fs.writeFileSync(absOutPath, svg, 'utf8');
          return jsonResult({
            path: sandbox.toRelative(absOutPath),
            format: 'svg',
            ...(lod ? { lod } : {}),
            bytes: Buffer.byteLength(svg, 'utf8'),
          });
        }

        const scale = typeof args.scale === 'number' ? args.scale : 2;
        const pngBytes = await renderBoardToPng(activeSnapshot, { theme, scale });

        if (format === 'png') {
          fs.writeFileSync(absOutPath, pngBytes);
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    path: sandbox.toRelative(absOutPath),
                    format: 'png',
                    bytes: pngBytes.byteLength,
                    ...(foldedSinksInfo.length > 0 ? { foldedBackplaneSinks: foldedSinksInfo } : {}),
                  },
                  null,
                  2,
                ),
              },
              {
                type: 'image',
                data: Buffer.from(pngBytes).toString('base64'),
                mimeType: 'image/png',
              },
            ],
          };
        }

        // PDF
        const pdfBytes = await boardSvgToPdf(pngBytes, doc.meta.title);
        fs.writeFileSync(absOutPath, pdfBytes);
        return jsonResult({
          path: sandbox.toRelative(absOutPath),
          format: 'pdf',
          bytes: pdfBytes.byteLength,
        });
      }

      case 'naksa_diagram_convert': {
        const absIn = sandbox.resolveReadPath(String(args.inputPath));
        const absOut = sandbox.resolveWritePath(String(args.outputPath));
        const raw = fs.readFileSync(absIn, 'utf8');
        const fromFmt = detectFormatFromPathOrContent(absIn, raw, args.from);
        const toFmt = detectFormatFromPathOrContent(absOut, '', args.to);
        const defaultTitle =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim()
            : path.parse(absIn).name;

        const doc = importDiagram(raw, fromFmt);
        if (fromFmt !== 'naksa') {
          doc.meta.title = defaultTitle;
        } else if (typeof args.title === 'string' && args.title.trim()) {
          doc.meta.title = args.title.trim();
        }
        doc.snapshot = enrichSnapshotWithIcons(doc.snapshot);

        if (toFmt === 'naksa' && fromFmt !== 'naksa') {
          const isSequence = doc.snapshot.diagramNodes.some((n) => n.shape === 'sw_lifeline');
          const inferredDir = inferSourceDirection(raw, 'LR');
          const opt = await optimizeLayout(doc.snapshot, {
            algorithm: isSequence ? 'sequence' : 'auto',
            direction: inferredDir,
          });
          doc.snapshot = opt.snapshot;
        }

        const exported =
          toFmt === 'mermaid'
            ? `${boardToMermaid(doc)}\n`
            : toFmt === 'naksa'
              ? serializeNaksaFile(doc)
              : `${exportDiagram(doc, toFmt)}\n`;

        fs.writeFileSync(absOut, exported, 'utf8');

        return jsonResult({
          from: fromFmt,
          to: toFmt,
          inputPath: sandbox.toRelative(absIn),
          outputPath: sandbox.toRelative(absOut),
          nodeCount: doc.snapshot.diagramNodes.length,
          edgeCount: doc.snapshot.connectors.length,
        });
      }

      case 'naksa_diagram_list': {
        const files = sandbox.listFilesByExtension('.naksa');
        const items = files.map((absPath) => {
          const rel = sandbox.toRelative(absPath);
          try {
            const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
            return {
              path: rel,
              title: doc.meta.title,
              theme: doc.meta.theme ?? 'light',
              nodeCount: doc.snapshot.diagramNodes.length,
              edgeCount: doc.snapshot.connectors.length,
              updatedAt: doc.meta.updatedAt,
              sharedUrl: doc.meta.share?.url ?? null,
            };
          } catch (err) {
            return {
              path: rel,
              error: (err as Error).message,
            };
          }
        });
        return jsonResult({
          workspaceRoot: sandbox.rootDir,
          count: items.length,
          diagrams: items,
        });
      }

      // --- 8 New v2.0 Local-First Agentic Tools ---

      case 'naksa_model_ingest': {
        const rawDirArg = [args.path, args.directory, args.subpath].find(
          (v): v is string => typeof v === 'string' && v.trim().length > 0,
        );
        const subpath = rawDirArg ? rawDirArg.trim() : '.';
        const targetDir = sandbox.resolveReadPath(subpath);
        const view: ArchitectureViewKind =
          args.view === 'deployment' || args.view === 'context' ? args.view : 'container';
        const granularity: CodeGranularity =
          args.granularity === 'module' || args.granularity === 'service'
            ? args.granularity
            : 'auto';
        const autoZone = typeof args.autoZone === 'boolean' ? args.autoZone : false;
        const outputRel = ensureExt(
          typeof args.outputPath === 'string' && args.outputPath.trim()
            ? args.outputPath.trim()
            : 'architecture.naksa',
          '.naksa',
        );
        const absOut = sandbox.resolveWritePath(outputRel);
        const direction: 'auto' | 'LR' | 'TB' =
          args.direction === 'TB' ? 'TB' : args.direction === 'LR' ? 'LR' : 'auto';
        const theme: ThemeMode = args.theme === 'dark' ? 'dark' : 'light';
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim()
            : defaultTitleForWorkspace(targetDir, view);

        const ingested = ingestWorkspace(targetDir, { granularity });
        const doc = ingestedToNaksaFile(ingested, { view, title, theme, autoZone }) as unknown as NaksaBoardFile;
        doc.snapshot = enrichSnapshotWithIcons(doc.snapshot);

        const opt = await optimizeLayout(doc.snapshot, { algorithm: 'auto', direction });
        doc.snapshot = opt.snapshot;
        const hlcIngest = tickHlc(doc.meta.hlc);
        doc.meta.hlc = serializeHlc(hlcIngest);
        doc.meta.updatedAt = new Date(hlcIngest.wallTimeMs).toISOString();

        fs.writeFileSync(absOut, serializeNaksaFile(doc), 'utf8');

        const fullSummary = summarizeBoard(doc);
        const { mermaid: _omitDupMermaid, ...compactBoardSummary } = fullSummary;
        const payload: Record<string, unknown> = {
          path: sandbox.toRelative(absOut),
          scannedDir: sandbox.toRelative(targetDir),
          view,
          granularity,
          engineUsed: opt.engineUsed,
          score: opt.score,
          elementsCount: ingested.elements.length,
          relationshipsCount: ingested.relationships.length,
          sourcesScannedCount: ingested.sourcesScanned.length,
          sourcesScanned: ingested.sourcesScanned.slice(0, 60),
          architectureDigest: buildArchitectureDigest(ingested, doc),
          summary: compactBoardSummary,
        };

        if (args.renderPng === true) {
          let previewSnapshot = doc.snapshot;
          if (args.backplane === 'badges') {
            const folded = foldCrossCuttingBackplane(doc.snapshot);
            if (folded.foldedSinks.length > 0) {
              const reopt = await optimizeLayout(folded.snapshot, { algorithm: 'auto', direction });
              previewSnapshot = reopt.snapshot;
              payload.foldedBackplaneSinks = folded.foldedSinks;
              payload.previewScore = reopt.score;
            }
          }
          const pngAbs = sandbox.resolveWritePath(defaultOutputPath(sandbox.toRelative(absOut), '.png'));
          const pngBytes = await renderBoardToPng(previewSnapshot, { theme, scale: 2 });
          fs.writeFileSync(pngAbs, pngBytes);
          payload.pngPath = sandbox.toRelative(pngAbs);
          payload.pngBytes = pngBytes.byteLength;
          return {
            content: [
              { type: 'text', text: JSON.stringify(payload, null, 2) },
              { type: 'image', data: Buffer.from(pngBytes).toString('base64'), mimeType: 'image/png' },
            ],
          };
        }

        return jsonResult(payload);
      }

      case 'naksa_layout_optimize': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        const algorithm: LayoutAlgorithm =
          typeof args.algorithm === 'string' &&
          (LAYOUT_ALGORITHMS as string[]).includes(args.algorithm)
            ? (args.algorithm as LayoutAlgorithm)
            : 'auto';
        const direction: 'auto' | 'LR' | 'TB' =
          args.direction === 'TB' ? 'TB' : args.direction === 'LR' ? 'LR' : 'auto';
        const constraints = Array.isArray(args.constraints)
          ? (args.constraints as LayoutConstraint[])
          : undefined;

        const beforeScore = scoreDiagramLayout(doc.snapshot);
        const opt = await optimizeLayout(doc.snapshot, { algorithm, direction, constraints });
        doc.snapshot = opt.snapshot;
        const hlcOpt = tickHlc(doc.meta.hlc);
        doc.meta.hlc = serializeHlc(hlcOpt);
        doc.meta.updatedAt = new Date(hlcOpt.wallTimeMs).toISOString();
        fs.writeFileSync(absPath, serializeNaksaFile(doc), 'utf8');

        return jsonResult({
          path: sandbox.toRelative(absPath),
          engineUsed: opt.engineUsed,
          score: opt.score,
          beforeScore,
        });
      }

      case 'naksa_diagram_critique': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        let autoHealed = false;
        if (args.autoHeal === true) {
          const preMetrics = scoreDiagramLayout(doc.snapshot);
          if (
            preMetrics.nodeOverlaps > 0 ||
            (preMetrics.containmentViolations ?? 0) > 0 ||
            (preMetrics.edgeThroughNodeHits ?? 0) > 0 ||
            preMetrics.overallScore < 85
          ) {
            const healed = await optimizeLayout(doc.snapshot, { algorithm: 'auto', direction: 'auto' });
            doc.snapshot = healed.snapshot;
            const hlcHeal = tickHlc(doc.meta.hlc);
            doc.meta.hlc = serializeHlc(hlcHeal);
            doc.meta.updatedAt = new Date(hlcHeal.wallTimeMs).toISOString();
            fs.writeFileSync(absPath, serializeNaksaFile(doc), 'utf8');
            autoHealed = true;
          }
        }
        const layoutMetrics = scoreDiagramLayout(doc.snapshot);
        const lint = lintArchitecture({ model: doc.model, snapshot: doc.snapshot });

        const suggestedFixes = lint.issues
          .map((issue) =>
            issue.suggestion ? `[${issue.id}] ${issue.suggestion}` : `[${issue.id}] ${issue.message}`,
          );
        if (layoutMetrics.nodeOverlaps > 0 || layoutMetrics.overallScore < 80) {
          suggestedFixes.push(
            'Run `naksa_layout_optimize` with algorithm="auto" to eliminate overlaps and reduce edge crossings.',
          );
        }

        return jsonResult({
          path: sandbox.toRelative(absPath),
          ...(autoHealed ? { autoHealed: true, hlc: doc.meta.hlc } : {}),
          passed: lint.passed,
          score: lint.score,
          layoutMetrics,
          issues: lint.issues,
          suggestedFixes: Array.from(new Set(suggestedFixes)),
        });
      }

      case 'naksa_drift_check': {
        const absBoardPath = sandbox.resolveReadPath(String(args.path));
        const rawDriftDir = [args.subpath, args.directory, args.repoPath].find(
          (v): v is string => typeof v === 'string' && v.trim().length > 0,
        );
        const subpath = rawDriftDir ? rawDriftDir.trim() : '.';
        const targetDir = sandbox.resolveReadPath(subpath);
        const autoApply = Boolean(args.autoApply);
        const preserveLayout =
          typeof args.preserveLayout === 'boolean' ? args.preserveLayout : true;
        const ignoreBoundaries =
          typeof args.ignoreBoundaries === 'boolean' ? args.ignoreBoundaries : true;
        const includeRemovalsInOps =
          typeof args.includeRemovalsInOps === 'boolean' ? args.includeRemovalsInOps : true;

        const doc = parseNaksaFile(fs.readFileSync(absBoardPath, 'utf8'));
        const ingested = ingestWorkspace(targetDir);
        const report = detectBoardDrift(doc as unknown as Parameters<typeof detectBoardDrift>[0], ingested, {
          ignoreBoundaries,
          includeRemovalsInOps,
        });

        let autoApplied = false;
        let updatedHlc: string | undefined = doc.meta.hlc;
        if (autoApply && report.suggestedOps.length > 0) {
          const updated = applyBoardOps(doc, report.suggestedOps as unknown as BoardOp[], {
            preserveExistingPositions: preserveLayout,
          });
          updated.snapshot = enrichSnapshotWithIcons(updated.snapshot);
          if (!preserveLayout) {
            const opt = await optimizeLayout(updated.snapshot, { algorithm: 'auto', direction: 'LR' });
            updated.snapshot = opt.snapshot;
          }
          updatedHlc = updated.meta.hlc;
          fs.writeFileSync(absBoardPath, serializeNaksaFile(updated), 'utf8');
          autoApplied = true;
        }

        return jsonResult({
          path: sandbox.toRelative(absBoardPath),
          ...(updatedHlc ? { hlc: updatedHlc } : {}),
          driftScore: report.driftScore,
          preserveLayout,
          addedElements: report.addedElements,
          removedElements: report.removedElements,
          addedRelationships: report.addedRelationships,
          removedRelationships: report.removedRelationships,
          markdownReport: report.markdownReport,
          suggestedOps: report.suggestedOps,
          autoApplied,
        });
      }

      case 'naksa_diagram_import_any': {
        let rawInput = typeof args.input === 'string' ? args.input : '';
        let sourceHint = '';
        if (!rawInput.trim() && typeof args.inputPath === 'string' && args.inputPath.trim()) {
          const absIn = sandbox.resolveReadPath(args.inputPath.trim());
          rawInput = fs.readFileSync(absIn, 'utf8');
          sourceHint = absIn;
        }
        if (!rawInput.trim()) {
          throw new Error('Provide either `input` (raw diagram text) or `inputPath` (workspace file path).');
        }

        const detectedFormat = isDiagramFormat(args.format)
          ? args.format
          : sourceHint
            ? detectFormatFromPathOrContent(sourceHint, rawInput)
            : detectDiagramFormat(rawInput);

        const doc = importDiagram(rawInput, detectedFormat);
        if (typeof args.title === 'string' && args.title.trim()) {
          doc.meta.title = args.title.trim();
        } else if (sourceHint && (!doc.meta.title || doc.meta.title.startsWith('Imported'))) {
          doc.meta.title = path.parse(sourceHint).name;
        }
        if (args.theme === 'dark' || args.theme === 'light') {
          doc.meta.theme = args.theme;
        }

        const direction = args.direction === 'TB' ? 'TB' : 'LR';
        doc.snapshot = enrichSnapshotWithIcons(doc.snapshot);
        const opt = await optimizeLayout(doc.snapshot, { algorithm: 'auto', direction });
        doc.snapshot = opt.snapshot;
        const hlcImp = tickHlc(doc.meta.hlc);
        doc.meta.hlc = serializeHlc(hlcImp);
        doc.meta.updatedAt = new Date(hlcImp.wallTimeMs).toISOString();

        const targetRel = ensureExt(String(args.outputPath), '.naksa');
        const absOut = sandbox.resolveWritePath(targetRel);
        fs.writeFileSync(absOut, serializeNaksaFile(doc), 'utf8');

        return jsonResult({
          path: sandbox.toRelative(absOut),
          detectedFormat,
          nodeCount: doc.snapshot.diagramNodes.length,
          edgeCount: doc.snapshot.connectors.length,
          engineUsed: opt.engineUsed,
          score: opt.score,
        });
      }

      case 'naksa_diagram_export_any': {
        const absBoardPath = sandbox.resolveReadPath(String(args.path));
        const boardRel = sandbox.toRelative(absBoardPath);
        const doc = parseNaksaFile(fs.readFileSync(absBoardPath, 'utf8'));
        const format = String(args.format || '').toLowerCase();
        const theme: ThemeMode =
          args.theme === 'dark' || args.theme === 'light'
            ? args.theme
            : (doc.meta.theme ?? 'light');

        if (format === 'png' || format === 'pdf') {
          const outRel =
            typeof args.outputPath === 'string' && args.outputPath.trim()
              ? args.outputPath.trim()
              : defaultOutputPath(boardRel, `.${format}`);
          const absOut = sandbox.resolveWritePath(outRel);
          const scale = typeof args.scale === 'number' ? args.scale : 2;
          const pngBytes = await renderBoardToPng(doc.snapshot, { theme, scale });

          if (format === 'png') {
            fs.writeFileSync(absOut, pngBytes);
            return jsonResult({
              path: boardRel,
              format: 'png',
              outputPath: sandbox.toRelative(absOut),
              bytes: pngBytes.byteLength,
            });
          }

          const pdfBytes = await boardSvgToPdf(pngBytes, doc.meta.title);
          fs.writeFileSync(absOut, pdfBytes);
          return jsonResult({
            path: boardRel,
            format: 'pdf',
            outputPath: sandbox.toRelative(absOut),
            bytes: pdfBytes.byteLength,
          });
        }

        let content: string;
        if (format === 'svg') {
          content = renderBoardToSvg(doc.snapshot, { theme });
        } else if (format === 'html') {
          content = renderBoardToInteractiveHtml(doc, { theme });
        } else if (isDiagramFormat(format)) {
          content = exportDiagram(doc, format);
        } else {
          throw new Error(
            `Unsupported export format "${format}". Expected one of: mermaid, d2, plantuml, structurizr, dot, excalidraw, drawio, svg, png, pdf.`,
          );
        }

        let writtenOutputPath: string | undefined;
        if (typeof args.outputPath === 'string' && args.outputPath.trim()) {
          const absOut = sandbox.resolveWritePath(args.outputPath.trim());
          fs.writeFileSync(absOut, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
          writtenOutputPath = sandbox.toRelative(absOut);
        }

        return jsonResult({
          path: boardRel,
          format,
          ...(writtenOutputPath ? { outputPath: writtenOutputPath } : {}),
          content,
        });
      }

      case 'naksa_icon_search': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const category =
          typeof args.category === 'string' && args.category.trim() ? args.category.trim() : undefined;
        const limit =
          typeof args.limit === 'number' && args.limit > 0 ? Math.min(100, Math.floor(args.limit)) : 20;

        const matches = searchIcons(query, category);
        const best = query ? resolveIconForTech(query) : null;

        return jsonResult({
          query,
          category: category ?? null,
          bestMatch: best
            ? { id: best.id, label: best.label, category: best.category, color: best.color }
            : null,
          totalMatches: matches.length,
          categories: listCategories(),
          icons: matches.slice(0, limit).map((icon) => ({
            id: icon.id,
            label: icon.label,
            category: icon.category,
            color: icon.color,
            keywords: icon.keywords,
          })),
        });
      }

      case 'naksa_explain_diagram': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const boardRel = sandbox.toRelative(absPath);
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        const nodes = doc.snapshot.diagramNodes;
        const connectors = doc.snapshot.connectors;
        const nodeById = new Map(nodes.map((n) => [n.id, n]));

        const boundaries = nodes
          .filter((n) => n.shape === 'frame' || n.shape === 'swimlane')
          .map((b) => ({
            id: b.id,
            label: b.label,
            subtitle: b.subtitle ?? null,
            children: nodes.filter((c) => c.parentId === b.id).map((c) => c.label),
          }));

        const components = nodes
          .filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane')
          .map((n) => ({
            id: n.id,
            label: n.label,
            shape: n.shape,
            subtitle: n.subtitle ?? null,
            iconKey: n.iconKey ?? null,
            parentId: n.parentId ?? null,
          }));

        const inDegree = new Map<string, number>();
        const outDegree = new Map<string, number>();
        for (const c of connectors) {
          if (c.fromId) outDegree.set(c.fromId, (outDegree.get(c.fromId) ?? 0) + 1);
          if (c.toId) inDegree.set(c.toId, (inDegree.get(c.toId) ?? 0) + 1);
        }

        const entrypoints = components
          .filter(
            (n) =>
              n.shape === 'c4_person' ||
              n.shape === 'sw_gateway' ||
              ((inDegree.get(n.id) ?? 0) === 0 && (outDegree.get(n.id) ?? 0) > 0),
          )
          .map((n) => ({ id: n.id, label: n.label, shape: n.shape }));

        const dataFlows = connectors
          .filter((c) => c.fromId && c.toId)
          .map((c) => ({
            from: nodeById.get(c.fromId!)?.label ?? c.fromId!,
            to: nodeById.get(c.toId!)?.label ?? c.toId!,
            label: c.label ?? null,
            dash: c.dash ?? 'solid',
          }));

        const lint = lintArchitecture({ model: doc.model, snapshot: doc.snapshot });
        const layoutScore = lint.layoutScore;

        const walkthroughLines: string[] = [
          `# ${doc.meta.title}`,
          '',
          `Contains **${components.length}** component(s), **${boundaries.length}** boundary frame(s), and **${dataFlows.length}** data flow(s).`,
          `Layout quality score: **${layoutScore.overallScore}/100** | Architecture lint score: **${lint.score}/100** (${lint.passed ? 'PASSED' : 'ISSUES FOUND'}).`,
        ];

        if (entrypoints.length > 0) {
          walkthroughLines.push(
            '',
            '## Entrypoints',
            ...entrypoints.map((e) => `- **${e.label}** (\`${e.shape}\`)`),
          );
        }

        if (boundaries.length > 0) {
          walkthroughLines.push(
            '',
            '## Boundaries',
            ...boundaries.map(
              (b) =>
                `- **${b.label}**${b.children.length > 0 ? `: ${b.children.join(', ')}` : ''}`,
            ),
          );
        }

        if (dataFlows.length > 0) {
          walkthroughLines.push(
            '',
            '## Data Flows',
            ...dataFlows.map(
              (f) => `- ${f.from} → ${f.to}${f.label ? ` (${f.label})` : ''}`,
            ),
          );
        }

        if (lint.issues.length > 0) {
          walkthroughLines.push(
            '',
            '## Lint & STRIDE Findings',
            ...lint.issues.map((i) => `- **[${i.severity.toUpperCase()} / ${i.category}]** ${i.message}`),
          );
        }

        return jsonResult({
          path: boardRel,
          title: doc.meta.title,
          theme: doc.meta.theme ?? 'light',
          nodeCount: nodes.length,
          edgeCount: connectors.length,
          boundaries,
          components,
          entrypoints,
          dataFlows,
          lint: {
            passed: lint.passed,
            score: lint.score,
            issues: lint.issues,
          },
          layoutScore,
          walkthrough: walkthroughLines.join('\n'),
        });
      }

      case 'naksa_diagram_simulate': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const boardRel = sandbox.toRelative(absPath);
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        const traces = discoverArchitectureTraces(doc.snapshot, doc.model);
        const spofLeaderboard = rankNodeOutages(doc.snapshot);

        const targetKillId =
          typeof args.failedNodeId === 'string' && args.failedNodeId.trim()
            ? args.failedNodeId.trim()
            : (spofLeaderboard[0]?.nodeId ?? '');
        const outageSimulation = targetKillId
          ? simulateNodeOutage(doc.snapshot, targetKillId)
          : null;
        const strata = computeArchitecturalStrata(doc.snapshot);

        return jsonResult({
          path: boardRel,
          title: doc.meta.title,
          traces,
          spofLeaderboard: spofLeaderboard.slice(0, 10),
          outageSimulation,
          strata,
        });
      }

      // --- Notes & PDF Tools ---

      case 'naksa_note_create': {
        const targetRel = ensureExt(String(args.path), '.md');
        const absPath = sandbox.resolveWritePath(targetRel);
        const title = String(args.title || 'Untitled Note');
        const body = typeof args.body === 'string' ? args.body.trim() : '';
        const sections: string[] = [`# ${title}`];
        if (body) sections.push(body);
        if (typeof args.diagramPath === 'string' && args.diagramPath.trim()) {
          const dPath = args.diagramPath.trim();
          const isImage = /\.(svg|png|jpe?g|webp)$/i.test(dPath);
          sections.push(isImage ? `![${title} Diagram](${dPath})` : `> Diagram: [${dPath}](${dPath})`);
        }
        const content = `${sections.join('\n\n')}\n`;
        fs.writeFileSync(absPath, content, 'utf8');
        return jsonResult({
          path: sandbox.toRelative(absPath),
          bytes: Buffer.byteLength(content, 'utf8'),
        });
      }

      case 'naksa_note_append': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const existing = fs.readFileSync(absPath, 'utf8');
        const parts: string[] = [];
        if (typeof args.heading === 'string' && args.heading.trim()) {
          parts.push(`## ${args.heading.trim()}`);
        }
        if (typeof args.content === 'string' && args.content.trim()) {
          parts.push(args.content.trim());
        }
        if (typeof args.diagramPath === 'string' && args.diagramPath.trim()) {
          const dPath = args.diagramPath.trim();
          const isImage = /\.(svg|png|jpe?g|webp)$/i.test(dPath);
          parts.push(isImage ? `![Diagram](${dPath})` : `> Diagram: [${dPath}](${dPath})`);
        }
        const addition = `\n${parts.join('\n\n')}\n`;
        const next = existing.endsWith('\n') ? `${existing}${addition}` : `${existing}\n${addition}`;
        fs.writeFileSync(absPath, next, 'utf8');
        return jsonResult({
          path: sandbox.toRelative(absPath),
          bytes: Buffer.byteLength(next, 'utf8'),
        });
      }

      case 'naksa_pdf_info': {
        const absPath = sandbox.resolveReadPath(String(args.path));
        const info = await getPdfInfo(new Uint8Array(fs.readFileSync(absPath)));
        return jsonResult({
          path: sandbox.toRelative(absPath),
          ...info,
        });
      }

      case 'naksa_pdf_merge': {
        const inputPaths = Array.isArray(args.inputPaths) ? args.inputPaths.map(String) : [];
        if (inputPaths.length === 0) {
          throw new Error('inputPaths must contain at least one PDF path');
        }
        const buffers = inputPaths.map((p) => new Uint8Array(fs.readFileSync(sandbox.resolveReadPath(p))));
        const merged = await mergePdfs(buffers);
        const absOut = sandbox.resolveWritePath(String(args.outputPath));
        fs.writeFileSync(absOut, merged);
        const info = await getPdfInfo(merged);
        return jsonResult({
          outputPath: sandbox.toRelative(absOut),
          pageCount: info.pageCount,
          bytes: merged.byteLength,
        });
      }

      case 'naksa_pdf_split': {
        const absIn = sandbox.resolveReadPath(String(args.path));
        const absOut = sandbox.resolveWritePath(String(args.outputPath));
        const outBytes = await splitPdf(new Uint8Array(fs.readFileSync(absIn)), String(args.pageRanges));
        fs.writeFileSync(absOut, outBytes);
        const info = await getPdfInfo(outBytes);
        return jsonResult({
          outputPath: sandbox.toRelative(absOut),
          pageCount: info.pageCount,
          bytes: outBytes.byteLength,
        });
      }

      case 'naksa_pdf_rotate': {
        const absIn = sandbox.resolveReadPath(String(args.path));
        const deg = Number(args.degrees);
        if (deg !== 90 && deg !== 180 && deg !== 270) {
          throw new Error('degrees must be 90, 180, or 270');
        }
        const pages = Array.isArray(args.pages) ? args.pages.map(Number) : undefined;
        const outRel =
          typeof args.outputPath === 'string' && args.outputPath.trim()
            ? args.outputPath
            : defaultOutputPath(sandbox.toRelative(absIn), '-rotated');
        const absOut = sandbox.resolveWritePath(outRel);
        const outBytes = await rotatePdf(new Uint8Array(fs.readFileSync(absIn)), deg, pages);
        fs.writeFileSync(absOut, outBytes);
        return jsonResult({
          outputPath: sandbox.toRelative(absOut),
          degrees: deg,
          bytes: outBytes.byteLength,
        });
      }

      case 'naksa_pdf_stamp_signature': {
        const absIn = sandbox.resolveReadPath(String(args.path));
        const outRel =
          typeof args.outputPath === 'string' && args.outputPath.trim()
            ? args.outputPath
            : defaultOutputPath(sandbox.toRelative(absIn), '-signed');
        const absOut = sandbox.resolveWritePath(outRel);
        const imagePngBytes =
          typeof args.imagePngPath === 'string' && args.imagePngPath.trim()
            ? new Uint8Array(fs.readFileSync(sandbox.resolveReadPath(args.imagePngPath)))
            : undefined;
        const outBytes = await stampSignature(new Uint8Array(fs.readFileSync(absIn)), {
          page: typeof args.page === 'number' ? args.page : undefined,
          signerName: typeof args.signerName === 'string' ? args.signerName : undefined,
          imagePngBytes,
          x: typeof args.x === 'number' ? args.x : undefined,
          y: typeof args.y === 'number' ? args.y : undefined,
          width: typeof args.width === 'number' ? args.width : undefined,
          includeTimestamp:
            typeof args.includeTimestamp === 'boolean' ? args.includeTimestamp : true,
        });
        fs.writeFileSync(absOut, outBytes);
        return jsonResult({
          outputPath: sandbox.toRelative(absOut),
          bytes: outBytes.byteLength,
        });
      }

      case 'naksa_pdf_watermark': {
        const absIn = sandbox.resolveReadPath(String(args.path));
        const outRel =
          typeof args.outputPath === 'string' && args.outputPath.trim()
            ? args.outputPath
            : defaultOutputPath(sandbox.toRelative(absIn), '-watermarked');
        const absOut = sandbox.resolveWritePath(outRel);
        const outBytes = await addWatermark(new Uint8Array(fs.readFileSync(absIn)), {
          text: String(args.text),
          opacity: typeof args.opacity === 'number' ? args.opacity : undefined,
          fontSize: typeof args.fontSize === 'number' ? args.fontSize : undefined,
          angle: typeof args.angle === 'number' ? args.angle : undefined,
        });
        fs.writeFileSync(absOut, outBytes);
        return jsonResult({
          outputPath: sandbox.toRelative(absOut),
          bytes: outBytes.byteLength,
        });
      }

      case 'naksa_auth_status': {
        return jsonResult({
          ...getAuthStatus(),
          workspaceRoot: sandbox.rootDir,
        });
      }

      case 'naksa_share': {
        const auth = getAuthStatus();
        if (!auth.signedIn) {
          return authRequiredResult();
        }
        const absPath = sandbox.resolveReadPath(String(args.path));
        const visibility: 'unlisted' | 'public' =
          args.visibility === 'public' ? 'public' : 'unlisted';
        const lower = absPath.toLowerCase();

        if (lower.endsWith('.naksa')) {
          const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
          const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : doc.meta.title;
          const svgPreview = renderBoardToSvg(doc.snapshot, { theme: doc.meta.theme ?? 'light' });
          const payload = {
            kind: 'board' as const,
            title,
            visibility,
            snapshotJson: doc.snapshot,
            svgPreview,
          };
          const record = doc.meta.share?.id
            ? await updateShareSnapshot(doc.meta.share.id, payload)
            : await createShareSnapshot(payload);
          doc.meta.share = {
            id: record.id,
            slug: record.slug,
            url: record.url,
            visibility: record.visibility,
            updatedAt: record.updatedAt || new Date().toISOString(),
          };
          doc.meta.updatedAt = new Date().toISOString();
          fs.writeFileSync(absPath, serializeNaksaFile(doc), 'utf8');
          return jsonResult({
            path: sandbox.toRelative(absPath),
            updatedInPlace: Boolean(doc.meta.share?.id),
            share: record,
          });
        }

        if (lower.endsWith('.md')) {
          const markdown = fs.readFileSync(absPath, 'utf8');
          const title =
            typeof args.title === 'string' && args.title.trim()
              ? args.title.trim()
              : path.parse(absPath).name;
          const record = await createShareSnapshot({
            kind: 'note',
            title,
            visibility,
            markdown,
          });
          return jsonResult({
            path: sandbox.toRelative(absPath),
            share: record,
          });
        }

        if (lower.endsWith('.pdf')) {
          const pdfBase64 = fs.readFileSync(absPath).toString('base64');
          const title =
            typeof args.title === 'string' && args.title.trim()
              ? args.title.trim()
              : path.parse(absPath).name;
          const record = await createShareSnapshot({
            kind: 'pdf',
            title,
            visibility,
            pdfBase64,
          });
          return jsonResult({
            path: sandbox.toRelative(absPath),
            share: record,
          });
        }

        throw new Error('naksa_share supports .naksa, .md, and .pdf files');
      }

      case 'naksa_share_list': {
        const auth = getAuthStatus();
        if (!auth.signedIn) {
          return authRequiredResult();
        }
        const shares = await listMyShares();
        return jsonResult({ count: shares.length, shares });
      }

      case 'naksa_share_revoke': {
        const auth = getAuthStatus();
        if (!auth.signedIn) {
          return authRequiredResult();
        }
        const shareId = String(args.shareId || '').trim();
        if (!shareId) {
          throw new Error('shareId is required');
        }
        const result = await revokeShareSnapshot(shareId);
        return jsonResult(result);
      }

      default:
        return jsonResult({ error: `Unknown tool: ${name}` }, true);
    }
  } catch (err) {
    return jsonResult({ error: (err as Error).message || String(err) }, true);
  }
}

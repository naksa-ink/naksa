import {
  createEmptySnapshot,
  exportGraphToDrawioXml,
  parseDrawioXml,
  parseNaksaFile,
  serializeNaksaFile,
  type NaksaBoardFile,
} from '@naksa/engine';
import { exportGraphToD2, parseD2ToGraph } from './d2.js';
import { exportGraphToDot, parseDotToGraph } from './dot.js';
import { exportGraphToExcalidraw, parseExcalidrawToGraph } from './excalidraw.js';
import { codecGraphToNaksaBoard, naksaBoardToCodecGraph } from './graph.js';
import { exportGraphToMermaid, parseMermaidToGraph } from './mermaid.js';
import { exportGraphToPlantUml, parsePlantUmlToGraph } from './plantuml.js';
import { exportGraphToStructurizr, parseStructurizrToGraph } from './structurizr.js';

export * from './graph.js';
export * from './mermaid.js';
export * from './d2.js';
export * from './plantuml.js';
export * from './structurizr.js';
export * from './dot.js';
export * from './excalidraw.js';

export type DiagramFormat =
  | 'naksa'
  | 'mermaid'
  | 'd2'
  | 'plantuml'
  | 'structurizr'
  | 'dot'
  | 'excalidraw'
  | 'drawio';

/**
 * Automatically detect the diagram format from raw text/JSON/XML input.
 */
export function detectDiagramFormat(input: string): DiagramFormat {
  const trimmed = input.trim();

  // 1. JSON formats (.naksa or Excalidraw v2)
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.type === 'excalidraw' && Array.isArray(obj.elements)) {
        return 'excalidraw';
      }
      if (obj.schema === 1 && obj.snapshot && typeof obj.snapshot === 'object') {
        return 'naksa';
      }
    } catch {
      // Not valid JSON — continue checking text formats
    }
  }

  // 2. draw.io XML
  if (/<mxfile\b|<mxGraphModel\b|<mxCell\b/i.test(trimmed)) {
    return 'drawio';
  }

  // 3. PlantUML / C4-PlantUML
  if (/^\s*@startuml\b/im.test(trimmed) || /^\s*!include\b.*C4/im.test(trimmed)) {
    return 'plantuml';
  }

  // 4. Structurizr DSL
  if (
    /^\s*workspace\b[^{]*\{/im.test(trimmed) &&
    /\b(model|softwareSystem|person|container|component)\b/i.test(trimmed)
  ) {
    return 'structurizr';
  }

  // 5. Graphviz DOT
  if (/^\s*(?:strict\s+)?(?:digraph|graph)\s+[^{]*\{/im.test(trimmed)) {
    return 'dot';
  }

  // 6. Mermaid (check first non-comment line)
  const firstCodeLine =
    trimmed
      .split('\n')
      .map((l) => l.replace(/%%.*$/, '').trim())
      .find((l) => l.length > 0) ?? '';

  if (
    /^(flowchart|graph|sequenceDiagram|erDiagram|classDiagram|stateDiagram(?:-v2)?|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment)\b/i.test(
      firstCodeLine,
    )
  ) {
    return 'mermaid';
  }

  // 7. D2 heuristics
  if (
    /^\s*direction\s*:\s*(right|left|down|up)\b/im.test(trimmed) ||
    /\bshape\s*:\s*(cylinder|person|cloud|queue|hexagon|diamond|oval|circle|rectangle|document)\b/i.test(
      trimmed,
    ) ||
    /[A-Za-z0-9_.\-"]+\s*(<->|->|<-)\s*[A-Za-z0-9_.\-"]+/m.test(trimmed)
  ) {
    return 'd2';
  }

  // Fallback to Mermaid flowchart
  return 'mermaid';
}

/**
 * Import any supported diagram format (auto-detected if `format` is omitted)
 * into a versioned `NaksaBoardFile` with auto-matched `@naksa/icons` icons.
 */
export function importDiagram(input: string, format?: DiagramFormat): NaksaBoardFile {
  const fmt = format ?? detectDiagramFormat(input);

  switch (fmt) {
    case 'naksa':
      return parseNaksaFile(input);

    case 'drawio': {
      const { nodes, connectors } = parseDrawioXml(input);
      const now = new Date().toISOString();
      const snapshot = createEmptySnapshot();
      snapshot.diagramNodes = nodes;
      snapshot.connectors = connectors;
      return {
        schema: 1,
        meta: {
          title: 'Imported draw.io Diagram',
          createdAt: now,
          updatedAt: now,
        },
        snapshot,
      };
    }

    case 'mermaid':
      return codecGraphToNaksaBoard(parseMermaidToGraph(input));

    case 'd2':
      return codecGraphToNaksaBoard(parseD2ToGraph(input));

    case 'plantuml':
      return codecGraphToNaksaBoard(parsePlantUmlToGraph(input));

    case 'structurizr':
      return codecGraphToNaksaBoard(parseStructurizrToGraph(input));

    case 'dot':
      return codecGraphToNaksaBoard(parseDotToGraph(input));

    case 'excalidraw':
      return codecGraphToNaksaBoard(parseExcalidrawToGraph(input));
  }
}

/**
 * Export a `NaksaBoardFile` to any supported diagram format.
 */
export function exportDiagram(doc: NaksaBoardFile, format: DiagramFormat): string {
  switch (format) {
    case 'naksa':
      return serializeNaksaFile(doc);

    case 'drawio':
      return exportGraphToDrawioXml(
        doc.snapshot.diagramNodes,
        doc.snapshot.connectors,
        doc.meta.title,
      );

    case 'mermaid':
      return exportGraphToMermaid(naksaBoardToCodecGraph(doc));

    case 'd2':
      return exportGraphToD2(naksaBoardToCodecGraph(doc));

    case 'plantuml':
      return exportGraphToPlantUml(naksaBoardToCodecGraph(doc));

    case 'structurizr':
      return exportGraphToStructurizr(naksaBoardToCodecGraph(doc));

    case 'dot':
      return exportGraphToDot(naksaBoardToCodecGraph(doc));

    case 'excalidraw':
      return exportGraphToExcalidraw(naksaBoardToCodecGraph(doc));
  }
}

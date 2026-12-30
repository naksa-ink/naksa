export type ScannerKind = 'compose' | 'terraform' | 'k8s' | 'apispec' | 'code';

export type IngestedElementKind =
  | 'system'
  | 'container'
  | 'component'
  | 'database'
  | 'queue'
  | 'gateway'
  | 'cloud_resource'
  | 'boundary'
  | 'external'
  | 'person';

export type IngestedRelationshipKind =
  | 'calls'
  | 'depends_on'
  | 'reads_writes'
  | 'publishes'
  | 'subscribes'
  | 'routes_to'
  | 'contains'
  | 'authenticates'
  | 'exposes';

export interface IngestionSource {
  scanner: ScannerKind;
  /** POSIX-style path relative to the scanned root directory */
  file: string;
  /** 1-based line number where the element or relationship was declared */
  line?: number;
}

export interface IngestedElement {
  id: string;
  kind: IngestedElementKind;
  name: string;
  technology?: string;
  parentId?: string;
  tags: string[];
  /** Confidence score in [0, 1] */
  confidence: number;
  source: IngestionSource;
  metadata?: Record<string, unknown>;
}

export interface IngestedRelationship {
  id: string;
  fromId: string;
  toId: string;
  kind: IngestedRelationshipKind;
  label?: string;
  protocol?: string;
  /** Confidence score in [0, 1] */
  confidence: number;
  source: IngestionSource;
}

export interface ScannerOutput {
  scanner: ScannerKind;
  elements: IngestedElement[];
  relationships: IngestedRelationship[];
  filesScanned: string[];
  warnings: string[];
}

export interface ScannerStats {
  files: number;
  elements: number;
  relationships: number;
}

export interface IngestionStats {
  filesScanned: number;
  elementsFound: number;
  relationshipsFound: number;
  byScanner: Record<ScannerKind, ScannerStats>;
  durationMs: number;
}

export interface IngestionResult {
  elements: IngestedElement[];
  relationships: IngestedRelationship[];
  sourcesScanned: string[];
  stats: IngestionStats;
  warnings: string[];
}

export type CodeGranularity = 'auto' | 'service' | 'module';

export interface IngestOptions {
  /** Which scanners to run. Defaults to all 5 scanners (or ['code'] when granularity === 'module'). */
  scanners?: ScannerKind[];
  /** Codebase recovery depth: 'auto' (default) recovers internal modules on single-package repos; 'module' forces AST+modularity+LAR module recovery; 'service' keeps manifest-only scanning. */
  granularity?: CodeGranularity;
  /** Skip files larger than this limit. Defaults to 512 KB (524288 bytes). */
  maxFileSizeBytes?: number;
  /** Maximum number of files to walk. Defaults to 5000. */
  maxFiles?: number;
  /** Additional directory basenames to ignore during recursive traversal. */
  ignoreDirs?: string[];
}

export type ArchitectureViewKind = 'container' | 'deployment' | 'context';

// ---------------------------------------------------------------------------
// Structural compatibility types with @naksa/engine (zero runtime coupling)
// ---------------------------------------------------------------------------

export type ThemeMode = 'light' | 'dark';

export interface DiagramNode {
  id: string;
  kind: 'diagram_node';
  shape: string;
  label: string;
  subtitle?: string;
  parentId?: string;
  color?: string;
  fill?: string;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  strokeWidth?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex?: number;
}

export interface Connector {
  id: string;
  kind: 'connector';
  fromId?: string;
  toId?: string;
  fromPort?: string;
  toPort?: string;
  label?: string;
  color?: string;
  routing?: string;
  dash?: string;
  startMarker?: string;
  endMarker?: string;
}

export interface BoardSnapshot {
  diagramNodes: DiagramNode[];
  connectors: Connector[];
  strokes: unknown[];
  stickies: unknown[];
  boxes: unknown[];
  mediaItems: unknown[];
}

export interface NaksaBoardMeta {
  title: string;
  theme?: ThemeMode;
  createdAt: string;
  updatedAt: string;
}

export interface NaksaBoardFile {
  schema: 1;
  meta: NaksaBoardMeta;
  snapshot: BoardSnapshot;
}

export type BoardOp =
  | {
      op: 'addNode';
      id?: string;
      label: string;
      shape?: string;
      subtitle?: string;
      parentId?: string;
      color?: string;
      fill?: string;
      x?: number;
      y?: number;
      w?: number;
      h?: number;
    }
  | { op: 'removeNode'; id: string }
  | {
      op: 'connect';
      id?: string;
      from: string;
      to: string;
      label?: string;
      dash?: string;
      color?: string;
      routing?: string;
    }
  | { op: 'disconnect'; id?: string; from?: string; to?: string };

export interface CuratedElementRef {
  id: string;
  label?: string;
  name?: string;
  shape?: string;
  kind?: string;
  subtitle?: string;
}

export interface CuratedEdgeRef {
  id?: string;
  fromId?: string;
  toId?: string;
  from?: string;
  to?: string;
  label?: string;
}

export interface DriftReport {
  addedElements: IngestedElement[];
  removedElements: CuratedElementRef[];
  addedRelationships: IngestedRelationship[];
  removedRelationships: CuratedEdgeRef[];
  inSyncCount: number;
  /** 0 = 100% in sync, 100 = completely diverged */
  driftScore: number;
  markdownReport: string;
  suggestedOps: BoardOp[];
}

import type { ArchitectureModel } from './model/types.js';

export type PortId = 'N' | 'E' | 'S' | 'W' | 'auto';
export type CardinalPort = 'N' | 'E' | 'S' | 'W';

export type RoutingMode = 'ortho' | 'smoothstep' | 'curved' | 'straight';
export type DashStyle = 'solid' | 'dashed' | 'dotted';
export type JumpStyle = 'arc' | 'gap' | 'none';
export type MarkerType =
  | 'none'
  | 'arrow'
  | 'open_arrow'
  | 'circle'
  | 'hollow_circle'
  | 'diamond'
  | 'hollow_diamond'
  | 'bar'
  | 'crows_many';

export type ShapeCategory = 'core' | 'software' | 'civil' | 'legal' | 'layout';

export type ShapeKind =
  // Core Flowchart
  | 'process'
  | 'rounded_process'
  | 'terminator'
  | 'decision'
  | 'io_data'
  | 'database'
  | 'document'
  | 'subroutine'
  | 'preparation'
  | 'delay'
  | 'circle_event'
  // Software & Cloud
  | 'c4_container'
  | 'c4_person'
  | 'erd_entity'
  | 'uml_class'
  | 'sw_queue'
  | 'sw_cloud'
  | 'sw_gateway'
  | 'sw_lifeline'
  | 'sw_shield'
  // Civil & Structural Engineering
  | 'civil_pin_support'
  | 'civil_roller_support'
  | 'civil_fixed_support'
  | 'civil_beam'
  | 'civil_point_load'
  | 'civil_udl'
  | 'civil_footing'
  | 'civil_pump'
  | 'civil_valve'
  | 'civil_tank'
  | 'civil_cpm_node'
  // Legal & Corporate
  | 'legal_entity'
  | 'legal_holding'
  | 'legal_individual'
  | 'legal_contract'
  | 'legal_court'
  | 'legal_evidence'
  | 'legal_timeline_event'
  | 'legal_clause'
  // Layout & Annotations
  | 'swimlane'
  | 'sticky'
  | 'text'
  | 'frame'
  | 'icon_card';

export type ToolId =
  | 'select'
  | 'pan'
  | 'connect'
  | 'shape'
  | 'text'
  | 'sticky'
  | 'pen'
  | 'highlighter'
  | 'eraser';

export type GridType = 'dots' | 'lines' | 'none';
export type ThemeMode = 'light' | 'dark';
export type BlueprintPlane = 'sync' | 'async' | 'data' | 'telemetry';
export type SemanticLodLevel = 'L1' | 'L2' | 'L3';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ErdField {
  key?: string;
  name: string;
  type: string;
}

export interface DiagramNode {
  id: string;
  kind: 'diagram_node';
  shape: ShapeKind | string;
  pack?: string;
  iconKey?: string;
  iconSvg?: string;
  svgBody?: string;
  svgUrl?: string;
  label: string;
  subtitle?: string;
  parentId?: string;
  tags?: string[];
  /** Accent/border tint hex or semantic token */
  color?: string;
  /** Optional explicit fill tint */
  fill?: string;
  strokeStyle?: DashStyle;
  strokeWidth?: number;
  fontSize?: number;
  rough?: boolean;
  jiraKey?: string;
  fields?: ErdField[];
  attributes?: string[];
  methods?: string[];
  mark?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex?: number;
  /** Whether this node's coordinates are layout-pinned against automatic relayout */
  pinned?: boolean;
  /** Last-mutation Hybrid Logical Clock timestamp (<wallMs:13d>:<counter:05d>:<deviceId>) */
  hlc?: string;
}

export interface Connector {
  id: string;
  kind: 'connector';
  fromId?: string;
  toId?: string;
  fromPort?: PortId | string;
  toPort?: PortId | string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  label?: string;
  color?: string;
  routing?: RoutingMode | string;
  dash?: DashStyle | string;
  width?: number;
  startMarker?: MarkerType | string;
  endMarker?: MarkerType | string;
  jump?: JumpStyle | string;
  orthoOffset?: number;
  animated?: boolean;
  rough?: boolean;
  plane?: BlueprintPlane;
  /** Optional solver-computed obstacle-free orthogonal polyline waypoints (auto-invalidated if endpoints move) */
  waypoints?: Point[];
  /** Last-mutation Hybrid Logical Clock timestamp (<wallMs:13d>:<counter:05d>:<deviceId>) */
  hlc?: string;
}

export interface InkPoint {
  x: number;
  y: number;
  p?: number;
}

export interface InkStroke {
  id: string;
  kind?: 'stroke';
  tool: 'pen' | 'highlighter';
  color: string;
  width: number;
  nib?: string;
  opacity?: number;
  dash?: DashStyle | string;
  points: InkPoint[];
}

export interface LegacySticky {
  id: string;
  kind?: 'sticky';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  text: string;
}

export interface LegacyBox {
  id: string;
  kind?: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  fill?: string;
  label?: string;
}

export interface BoardSnapshot {
  diagramNodes: DiagramNode[];
  connectors: Connector[];
  strokes: InkStroke[];
  stickies: LegacySticky[];
  boxes: LegacyBox[];
  mediaItems: unknown[];
}

export interface AlignGuide {
  axis: 'x' | 'y';
  pos: number;
  from: number;
  to: number;
  label?: string;
}

export interface NaksaShareMeta {
  id: string;
  slug: string;
  url: string;
  visibility: 'unlisted' | 'public';
  updatedAt: string;
}

export interface NaksaBoardMeta {
  title: string;
  theme?: ThemeMode;
  createdAt: string;
  updatedAt: string;
  /** Monotonic Hybrid Logical Clock timestamp per Kulkarni et al. (OPODIS 2014) */
  hlc?: string;
  /** Logical actor/replica ID that produced the latest HLC tick */
  deviceId?: string;
  /** Explicit set of layout-pinned node IDs persisted on disk */
  pinnedNodeIds?: string[];
  /** HLC tombstones for deterministic concurrent delete merge */
  tombstones?: Record<string, string>;
  share?: NaksaShareMeta;
}

export interface NaksaBoardFile {
  schema: 1 | 2;
  meta: NaksaBoardMeta;
  snapshot: BoardSnapshot;
  model?: ArchitectureModel;
  activeViewId?: string;
}

export interface RenderSvgOptions {
  theme?: ThemeMode;
  padding?: number;
  roughMode?: boolean;
  includeWatermark?: boolean;
  includeGridPattern?: boolean;
  /** Enable Metro/PCB trunk bundling, peripheral telemetry rail, and crossing halo bridges */
  busBundling?: boolean;
  /** Filter or spotlight a single architectural plane ('all' by default) */
  activePlane?: BlueprintPlane | 'all';
}

export interface RenderHtmlOptions {
  title?: string;
  theme?: ThemeMode;
  initialLod?: SemanticLodLevel;
  initialProjection?: '2d' | '2.5d';
  initialLens?: 'inspect' | 'trace' | 'chaos' | 'planes';
  canvasReturnButton?: boolean;
  editCanvasUrl?: string;
  embedMode?: boolean;
}

export interface RenderPngOptions extends RenderSvgOptions {
  scale?: number;
}

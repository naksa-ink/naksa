export type ModelElementKind =
  | 'person'
  | 'software_system'
  | 'container'
  | 'component'
  | 'database'
  | 'queue'
  | 'cloud_resource'
  | 'external'
  | 'boundary'
  | 'deployment_node';

export type ModelRelationshipKind =
  | 'uses'
  | 'calls_sync'
  | 'calls_async'
  | 'reads'
  | 'writes'
  | 'publishes'
  | 'subscribes'
  | 'deploys_to'
  | 'contains';

export type ArchitectureViewKind =
  | 'context'
  | 'container'
  | 'component'
  | 'deployment'
  | 'sequence'
  | 'data_flow'
  | 'custom';

export type LayoutAlgorithm = 'auto' | 'stratified' | 'elk' | 'sugiyama' | 'radial' | 'grid' | 'sequence';

export interface ModelElement {
  id: string;
  kind: ModelElementKind;
  name: string;
  description?: string;
  technology?: string;
  owner?: string;
  tags?: string[];
  parentId?: string;
  icon?: string;
  confidence?: number;
  source?: string;
  links?: Record<string, string>;
}

export interface ModelRelationship {
  id: string;
  fromId: string;
  toId: string;
  kind: ModelRelationshipKind;
  label?: string;
  protocol?: string;
  technology?: string;
  latencyP95Ms?: number;
  errorRatePct?: number;
  confidence?: number;
}

export interface ArchitectureView {
  id: string;
  name: string;
  kind: ArchitectureViewKind;
  direction?: 'LR' | 'TB';
  includeTags?: string[];
  excludeTags?: string[];
  focusElementId?: string;
  layoutAlgorithm?: LayoutAlgorithm;
}

export interface ArchitectureModel {
  elements: ModelElement[];
  relationships: ModelRelationship[];
  views: ArchitectureView[];
}

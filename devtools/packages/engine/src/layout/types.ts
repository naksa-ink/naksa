import type { BoardSnapshot } from '../types.js';
import type { LayoutAlgorithm } from '../model/types.js';

export type LayoutDirection = 'LR' | 'TB';

export type LayoutConstraint =
  | { kind: 'sameRank'; nodeIds: string[] }
  | { kind: 'align'; axis: 'x' | 'y'; nodeIds: string[] }
  | { kind: 'group'; nodeIds: string[]; label?: string }
  | { kind: 'pin'; nodeId: string; x?: number; y?: number }
  | { kind: 'order'; nodeIds: string[] };

export interface LayoutOptions {
  direction?: LayoutDirection;
  constraints?: LayoutConstraint[];
  gapPrimary?: number;
  gapCross?: number;
  /** Enable ELK semi-interactive position/order preservation from current coordinates */
  interactive?: boolean;
  /** Optional ELK layering strategy override (`NETWORK_SIMPLEX` default, `COFFMAN_GRAHAM` for dense meshes) */
  elkLayering?: 'NETWORK_SIMPLEX' | 'COFFMAN_GRAHAM';
  /** Two-level Bento column rack mode: lays out each container frame vertically ('DOWN') then arranges frames horizontally ('RIGHT') */
  elkColumnRacks?: boolean;
  framePadding?: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
}

export interface OptimizeLayoutOptions extends Omit<LayoutOptions, 'direction'> {
  algorithm?: LayoutAlgorithm;
  /** Layout flow direction; `'auto'` evaluates `'LR'` and (when horizontal aspect ratio > 2.75) `'TB'`, picking the higher geometric score. */
  direction?: LayoutDirection | 'auto';
}

export interface LayoutQualityScore {
  edgeCrossings: number;
  nodeOverlaps: number;
  edgeThroughNodeHits?: number;
  containmentViolations?: number;
  labelOverlaps: number;
  meanBends: number;
  aspectRatio: number;
  compactness: number;
  overallScore: number;
}

export type ConcreteLayoutEngine = Exclude<LayoutAlgorithm, 'auto'>;

export interface LayoutCandidate {
  engine: ConcreteLayoutEngine;
  snapshot: BoardSnapshot;
  score: LayoutQualityScore;
  durationMs: number;
}

export interface OptimizeLayoutResult {
  snapshot: BoardSnapshot;
  score: LayoutQualityScore;
  engineUsed: ConcreteLayoutEngine;
  candidates: LayoutCandidate[];
}

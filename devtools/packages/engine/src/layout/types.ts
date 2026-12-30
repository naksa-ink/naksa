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
  framePadding?: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
}

export interface OptimizeLayoutOptions extends LayoutOptions {
  algorithm?: LayoutAlgorithm;
}

export interface LayoutQualityScore {
  edgeCrossings: number;
  nodeOverlaps: number;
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

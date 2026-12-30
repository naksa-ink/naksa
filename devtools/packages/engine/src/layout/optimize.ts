import type { BoardSnapshot } from '../types.js';
import type {
  ConcreteLayoutEngine,
  LayoutCandidate,
  OptimizeLayoutOptions,
  OptimizeLayoutResult,
} from './types.js';
import { layoutGrid, layoutRadial, layoutSequence, layoutSugiyama } from './sugiyama.js';
import { layoutWithElk } from './elk.js';
import { scoreDiagramLayout } from '../score/index.js';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function compareCandidates(a: LayoutCandidate, b: LayoutCandidate): number {
  // 1. Strictly prefer fewer node overlaps (0 overlaps is paramount)
  if (a.score.nodeOverlaps !== b.score.nodeOverlaps) {
    return a.score.nodeOverlaps - b.score.nodeOverlaps;
  }
  // 2. Higher composite overallScore wins
  if (Math.abs(b.score.overallScore - a.score.overallScore) > 0.05) {
    return b.score.overallScore - a.score.overallScore;
  }
  // 3. Fewer edge crossings
  if (a.score.edgeCrossings !== b.score.edgeCrossings) {
    return a.score.edgeCrossings - b.score.edgeCrossings;
  }
  // 4. Higher compactness
  return b.score.compactness - a.score.compactness;
}

async function runSingleEngine(
  snapshot: BoardSnapshot,
  engine: ConcreteLayoutEngine,
  options: OptimizeLayoutOptions,
): Promise<LayoutCandidate> {
  const t0 = nowMs();
  let laidOut: BoardSnapshot;

  switch (engine) {
    case 'elk': {
      laidOut = await layoutWithElk(snapshot, options);
      break;
    }
    case 'sugiyama': {
      laidOut = {
        ...snapshot,
        diagramNodes: layoutSugiyama(snapshot.diagramNodes, snapshot.connectors, options),
      };
      break;
    }
    case 'radial': {
      laidOut = {
        ...snapshot,
        diagramNodes: layoutRadial(snapshot.diagramNodes, snapshot.connectors),
      };
      break;
    }
    case 'grid': {
      laidOut = {
        ...snapshot,
        diagramNodes: layoutGrid(snapshot.diagramNodes),
      };
      break;
    }
    case 'sequence': {
      laidOut = {
        ...snapshot,
        diagramNodes: layoutSequence(snapshot.diagramNodes, snapshot.connectors),
      };
      break;
    }
  }

  const score = scoreDiagramLayout(laidOut);
  const durationMs = Math.round((nowMs() - t0) * 100) / 100;

  return {
    engine,
    snapshot: laidOut,
    score,
    durationMs,
  };
}

/**
 * Dual-engine layout optimizer.
 * In `'auto'` mode, runs BOTH native Sugiyama (compound-aware) and ELK layered layout,
 * scores both with `scoreDiagramLayout()`, and returns the highest-quality winner.
 */
export async function optimizeLayout(
  snapshot: BoardSnapshot,
  options: OptimizeLayoutOptions = {},
): Promise<OptimizeLayoutResult> {
  const algorithm = options.algorithm ?? 'auto';

  if (algorithm !== 'auto') {
    const candidate = await runSingleEngine(snapshot, algorithm, options);
    return {
      snapshot: candidate.snapshot,
      score: candidate.score,
      engineUsed: candidate.engine,
      candidates: [candidate],
    };
  }

  const candidates: LayoutCandidate[] = [];

  // Always run native Sugiyama
  const sugiCandidate = await runSingleEngine(snapshot, 'sugiyama', options);
  candidates.push(sugiCandidate);

  // Run ELK (with safe fallback if ELK fails on any degenerate input)
  try {
    const elkCandidate = await runSingleEngine(snapshot, 'elk', options);
    candidates.push(elkCandidate);
  } catch {
    // Sugiyama candidate remains available as fallback
  }

  const sorted = [...candidates].sort(compareCandidates);
  const winner = sorted[0];

  return {
    snapshot: winner.snapshot,
    score: winner.score,
    engineUsed: winner.engine,
    candidates,
  };
}

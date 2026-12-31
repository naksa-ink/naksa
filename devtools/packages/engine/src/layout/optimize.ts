import type { BoardSnapshot } from '../types.js';
import type {
  ConcreteLayoutEngine,
  LayoutCandidate,
  LayoutOptions,
  OptimizeLayoutOptions,
  OptimizeLayoutResult,
} from './types.js';
import { layoutGrid, layoutRadial, layoutSequence, layoutSugiyama } from './sugiyama.js';
import { layoutWithElk } from './elk.js';
import { layoutStratifiedSchematic } from './stratified.js';
import { scoreDiagramLayout } from '../score/index.js';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function hasSimultaneousWaypoints(c: LayoutCandidate): boolean {
  const conns = c.snapshot.connectors ?? [];
  if (conns.length === 0) return false;
  const wpCount = conns.filter((e) => Array.isArray(e.waypoints) && e.waypoints.length >= 2).length;
  return wpCount >= Math.max(1, Math.floor(conns.length * 0.6));
}

function compareCandidates(a: LayoutCandidate, b: LayoutCandidate): number {
  // 1. Strictly prefer fewer node overlaps (0 overlaps is paramount)
  if (a.score.nodeOverlaps !== b.score.nodeOverlaps) {
    return a.score.nodeOverlaps - b.score.nodeOverlaps;
  }
  // 2. Strictly prefer fewer parent-containment violations
  const ac = a.score.containmentViolations ?? 0;
  const bc = b.score.containmentViolations ?? 0;
  if (ac !== bc) return ac - bc;
  // 3. Strictly prefer fewer wires slicing through unrelated node boxes
  const ah = a.score.edgeThroughNodeHits ?? 0;
  const bh = b.score.edgeThroughNodeHits ?? 0;
  if (ah !== bh) return ah - bh;
  // 4. Strongly prefer simultaneous orthogonal channel waypoints (ELK `sec.bendPoints`) over sequential post-hoc Track-A*
  //    unless the non-waypoint layout is dramatically better (> 12 pts)
  const aWp = hasSimultaneousWaypoints(a);
  const bWp = hasSimultaneousWaypoints(b);
  if (aWp !== bWp && Math.abs(b.score.overallScore - a.score.overallScore) <= 12) {
    return aWp ? -1 : 1;
  }
  // 5. Higher composite overallScore wins
  if (Math.abs(b.score.overallScore - a.score.overallScore) > 0.05) {
    return b.score.overallScore - a.score.overallScore;
  }
  // 5. Fewer edge crossings
  if (a.score.edgeCrossings !== b.score.edgeCrossings) {
    return a.score.edgeCrossings - b.score.edgeCrossings;
  }
  // 6. Higher compactness
  return b.score.compactness - a.score.compactness;
}

async function runSingleEngine(
  snapshot: BoardSnapshot,
  engine: ConcreteLayoutEngine,
  options: LayoutOptions,
): Promise<LayoutCandidate> {
  const t0 = nowMs();
  let laidOut: BoardSnapshot;

  switch (engine) {
    case 'stratified': {
      laidOut = await layoutStratifiedSchematic(snapshot, options);
      break;
    }
    case 'elk': {
      laidOut = await layoutWithElk(snapshot, options);
      break;
    }
    case 'sugiyama': {
      const cleanConns = snapshot.connectors.map(({ waypoints: _w, ...rest }) => rest);
      laidOut = {
        ...snapshot,
        connectors: cleanConns,
        diagramNodes: layoutSugiyama(snapshot.diagramNodes, cleanConns, options),
      };
      break;
    }
    case 'radial': {
      const cleanConns = snapshot.connectors.map(({ waypoints: _w, ...rest }) => rest);
      laidOut = {
        ...snapshot,
        connectors: cleanConns,
        diagramNodes: layoutRadial(snapshot.diagramNodes, cleanConns),
      };
      break;
    }
    case 'grid': {
      const cleanConns = snapshot.connectors.map(({ waypoints: _w, ...rest }) => rest);
      laidOut = {
        ...snapshot,
        connectors: cleanConns,
        diagramNodes: layoutGrid(snapshot.diagramNodes),
      };
      break;
    }
    case 'sequence': {
      const cleanConns = snapshot.connectors.map(({ waypoints: _w, ...rest }) => rest);
      laidOut = {
        ...snapshot,
        connectors: cleanConns,
        diagramNodes: layoutSequence(snapshot.diagramNodes, cleanConns),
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
  const requestedDir = options.direction;
  const resolvedBaseDir: 'LR' | 'TB' = requestedDir === 'TB' ? 'TB' : 'LR';
  const baseOpts = { ...options, direction: resolvedBaseDir };

  if (algorithm !== 'auto') {
    const candidate = await runSingleEngine(snapshot, algorithm, baseOpts);
    return {
      snapshot: candidate.snapshot,
      score: candidate.score,
      engineUsed: candidate.engine,
      candidates: [candidate],
    };
  }

  const candidates: LayoutCandidate[] = [];
  const connCount = snapshot.connectors?.length ?? 0;

  // 1. Run simultaneous orthogonal ELK first (fast O(1) waypoint routing with zero grid-A* overhead)
  let elkCleanZeroHits = false;
  let bestLrAspect = 1;
  try {
    const elkCandidate = await runSingleEngine(snapshot, 'elk', baseOpts);
    candidates.push(elkCandidate);
    bestLrAspect = elkCandidate.score.aspectRatio;
    elkCleanZeroHits =
      elkCandidate.score.nodeOverlaps === 0 &&
      (elkCandidate.score.containmentViolations ?? 0) === 0 &&
      (elkCandidate.score.edgeThroughNodeHits ?? 0) === 0;
  } catch {
    // Sugiyama candidate below remains available as fallback
  }

  // 2. Evaluate Width-Bounded Coffman-Graham simultaneous ELK (skip redundant second ELK solve on mega-graphs > 220 edges)
  const containerCount = (snapshot.diagramNodes ?? []).filter(
    (n) => n.shape === 'frame' || n.shape === 'swimlane',
  ).length;
  if (
    (containerCount >= 1 || connCount >= 8) &&
    connCount <= 220 &&
    resolvedBaseDir === 'LR' &&
    !options.interactive
  ) {
    try {
      const tCg = nowMs();
      const cgSnap = await layoutWithElk(snapshot, { ...baseOpts, elkLayering: 'COFFMAN_GRAHAM' });
      const cgScore = scoreDiagramLayout(cgSnap);
      bestLrAspect = Math.min(bestLrAspect, cgScore.aspectRatio);
      candidates.push({
        engine: 'elk',
        snapshot: cgSnap,
        score: cgScore,
        durationMs: Math.round((nowMs() - tCg) * 100) / 100,
      });
      if (
        cgScore.nodeOverlaps === 0 &&
        (cgScore.containmentViolations ?? 0) === 0 &&
        (cgScore.edgeThroughNodeHits ?? 0) === 0
      ) {
        elkCleanZeroHits = true;
      }
    } catch {
      // Ignore optional CG variant failure
    }
  }

  // 2B. Auto-Orientation Selection: when caller did not hard-lock `'LR'` (i.e. `direction` omitted or `'auto'`)
  //     and horizontal layout stretches beyond 2.75:1 (common on deep 5-tier landscape-card hierarchies),
  //     evaluate `'TB'` simultaneous ELK as well and let geometric scoring select the cleaner orientation!
  if (
    (!requestedDir || requestedDir === 'auto') &&
    bestLrAspect > 2.75 &&
    connCount <= 220 &&
    !options.interactive
  ) {
    try {
      const tbCandidate = await runSingleEngine(snapshot, 'elk', { ...options, direction: 'TB' });
      candidates.push(tbCandidate);
    } catch {
      // Ignore optional TB candidate failure
    }
  }

  // 3. Run Native Sugiyama on moderate graphs (or anytime ELK had collisions) so dual-engine tournament always compares >= 2 candidates
  if ((!elkCleanZeroHits && connCount <= 220) || connCount < 36) {
    const sugiCandidate = await runSingleEngine(snapshot, 'sugiyama', baseOpts);
    candidates.push(sugiCandidate);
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

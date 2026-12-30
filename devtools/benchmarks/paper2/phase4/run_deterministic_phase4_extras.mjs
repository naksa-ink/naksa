/**
 * Standalone deterministic runner for the Phase 4 120-case defect & hard near-miss
 * suite (`lintArchitecture` + `simulateNodeOutage(snapshot, targetNodeId)`) and the
 * 36-step open-LR & boxed-in 2x2 VPC container saturation suite.
 *
 * Pure Node.js CPU (< 5s, zero browser, zero model API calls). Invoked by `reproduce_all.sh`
 * and writes `results/phase4/deterministic_phase4_extras.json`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyBoardOps,
  layoutWithElk,
  lintArchitecture,
  optimizeLayout,
  parseNaksaFile,
  scoreDiagramLayout,
  serializeNaksaFile,
  simulateNodeOutage,
} from '../../../packages/engine/dist/index.js';
import { buildInsertionStressSequence } from '../fixtures/topologies.mjs';
import {
  buildBentoInsertionSequence36,
  buildBoxedBento2x2Board,
  buildDefectSuite120,
  buildPhase4TopologyBenchmarks,
  normKey,
} from './tasks_and_predicates.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = path.join(__dirname, '..', 'results', 'phase4');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

function getNaksaLeafPosMap(snapshot) {
  const map = new Map();
  for (const n of snapshot.diagramNodes ?? []) {
    if (n.shape === 'frame' || n.shape === 'swimlane') continue;
    map.set(normKey(n.id), { x: n.x + n.w / 2, y: n.y + n.h / 2, w: n.w, h: n.h });
  }
  return map;
}

function computeMentalMapDrift(refPos, curPos, byConstructionPinned = false) {
  const survivors = [...refPos.keys()].filter((id) => curPos.has(id));
  const n = survivors.length;
  if (n === 0) {
    return {
      byConstructionPinned,
      survivorCount: 0,
      alignedMeanPx: null,
      alignedMaxPx: null,
      unalignedMeanPx: null,
      orthogonalOrderPct: null,
    };
  }
  let sumDx = 0;
  let sumDy = 0;
  for (const id of survivors) {
    const p0 = refPos.get(id);
    const pk = curPos.get(id);
    sumDx += pk.x - p0.x;
    sumDy += pk.y - p0.y;
  }
  const shiftX = sumDx / n;
  const shiftY = sumDy / n;

  let sumAligned = 0;
  let maxAligned = 0;
  let sumUnaligned = 0;
  for (const id of survivors) {
    const p0 = refPos.get(id);
    const pk = curPos.get(id);
    const rawD = Math.hypot(pk.x - p0.x, pk.y - p0.y);
    const alD = Math.hypot(pk.x - shiftX - p0.x, pk.y - shiftY - p0.y);
    sumUnaligned += rawD;
    sumAligned += alD;
    if (alD > maxAligned) maxAligned = alD;
  }

  let preserved = 0;
  let totalPairs = 0;
  const eps = 2.0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a0 = refPos.get(survivors[i]);
      const b0 = refPos.get(survivors[j]);
      const ak = curPos.get(survivors[i]);
      const bk = curPos.get(survivors[j]);
      const sx0 = Math.abs(a0.x - b0.x) <= eps ? 0 : Math.sign(a0.x - b0.x);
      const sxk = Math.abs(ak.x - bk.x) <= eps ? 0 : Math.sign(ak.x - bk.x);
      const sy0 = Math.abs(a0.y - b0.y) <= eps ? 0 : Math.sign(a0.y - b0.y);
      const syk = Math.abs(ak.y - bk.y) <= eps ? 0 : Math.sign(ak.y - bk.y);
      if (sx0 === sxk) preserved += 0.5;
      if (sy0 === syk) preserved += 0.5;
      totalPairs += 1;
    }
  }

  return {
    byConstructionPinned,
    survivorCount: n,
    globalShiftPx: { dx: Number(shiftX.toFixed(2)), dy: Number(shiftY.toFixed(2)) },
    alignedMeanPx: Number((sumAligned / n).toFixed(2)),
    alignedMaxPx: Number(maxAligned.toFixed(2)),
    unalignedMeanPx: Number((sumUnaligned / n).toFixed(2)),
    orthogonalOrderPct: totalPairs > 0 ? Number(((preserved / totalPairs) * 100).toFixed(2)) : null,
  };
}

function medianSorted(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function main() {
  const workTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-p4-det-'));
  try {
    const topoSpecs = await buildPhase4TopologyBenchmarks(workTmp);
    const defectCases = await buildDefectSuite120();

    // Warmup JIT (3 calls) + N=15 repeated timings per case
    for (let w = 0; w < 3; w++) {
      lintArchitecture({ model: defectCases[0].model, snapshot: defectCases[0].snapshot });
      const sp0 = defectCases.find((c) => c.kind === 'outage');
      simulateNodeOutage(sp0.snapshot, sp0.targetNodeId);
    }

    const detDefectRecords = [];
    for (const c of defectCases) {
      const timings = [];
      let lastRes;
      for (let r = 0; r < 15; r++) {
        const t0 = performance.now();
        if (c.kind === 'lint') {
          lastRes = lintArchitecture({ model: c.model, snapshot: c.snapshot });
        } else {
          lastRes = simulateNodeOutage(c.snapshot, c.targetNodeId);
        }
        timings.push(performance.now() - t0);
      }
      const medMs = Number(medianSorted(timings).toFixed(3));

      if (c.kind === 'lint') {
        const predictedPositive = lastRes.issues.some((i) => i.id === c.ruleId);
        const nonTargetWarnings = lastRes.issues
          .filter((i) => i.id !== c.ruleId)
          .map((i) => i.id);
        detDefectRecords.push({
          caseId: c.id,
          ruleId: c.ruleId,
          split: c.split,
          isCleanZeroCrossingBase: c.isCleanZeroCrossingBase,
          expectedPositive: c.expectedPositive,
          predictedPositive,
          nonTargetWarnings,
          elapsedMs: medMs,
          repeatTimingsMs: timings.map((x) => Number(x.toFixed(3))),
        });
      } else {
        detDefectRecords.push({
          caseId: c.id,
          ruleId: c.ruleId,
          targetNodeId: c.targetNodeId,
          split: c.split,
          isCleanZeroCrossingBase: c.isCleanZeroCrossingBase,
          expectedPositive: c.expectedPositive,
          predictedPositive: Boolean(lastRes.isSpof),
          nonTargetWarnings: [],
          hardFailedCount: lastRes.hardFailedNodeIds?.length ?? 0,
          totalLeafNodes: lastRes.totalLeafNodes ?? 0,
          blastRadiusRatio: Number(
            (
              (lastRes.hardFailedNodeIds?.length ?? 0) /
              Math.max(1, lastRes.totalLeafNodes ?? 1)
            ).toFixed(3),
          ),
          elapsedMs: medMs,
          repeatTimingsMs: timings.map((x) => Number(x.toFixed(3))),
        });
      }
    }

    const countContainmentViolations = (snapshot) => {
      const byId = new Map(snapshot.diagramNodes.map((n) => [n.id, n]));
      let v = 0;
      for (const n of snapshot.diagramNodes) {
        if (!n.parentId || n.shape === 'frame' || n.shape === 'swimlane') continue;
        const p = byId.get(n.parentId);
        if (!p || (p.shape !== 'frame' && p.shape !== 'swimlane')) continue;
        const inside =
          n.x >= p.x - 2 &&
          n.y >= p.y - 2 &&
          n.x + n.w <= p.x + p.w + 2 &&
          n.y + n.h <= p.y + p.h + 2;
        if (!inside) v++;
      }
      return v;
    };

    async function runStress36OnBoard(boardName, baseDoc, stepSeq) {
      const refPos = getNaksaLeafPosMap(baseDoc.snapshot);
      let incDoc = parseNaksaFile(serializeNaksaFile(baseDoc));
      let intDoc = parseNaksaFile(serializeNaksaFile(baseDoc));
      const rows = [];
      for (const st of stepSeq) {
        incDoc = applyBoardOps(incDoc, st.ops, { preserveExistingPositions: true });
        const incScore = scoreDiagramLayout(incDoc.snapshot);
        const incViol = countContainmentViolations(incDoc.snapshot);

        intDoc = applyBoardOps(intDoc, st.ops, { preserveExistingPositions: true });
        const intLaid = await layoutWithElk(intDoc.snapshot, {
          direction: 'LR',
          interactive: true,
        });
        intDoc = { ...intDoc, snapshot: intLaid };
        const intScore = scoreDiagramLayout(intLaid);
        const intViol = countContainmentViolations(intLaid);
        const intDrift = computeMentalMapDrift(refPos, getNaksaLeafPosMap(intLaid), false);

        const fullOpt = await optimizeLayout(incDoc.snapshot, {
          algorithm: 'auto',
          direction: 'LR',
        });
        const fullViol = countContainmentViolations(fullOpt.snapshot);
        const fullDrift = computeMentalMapDrift(refPos, getNaksaLeafPosMap(fullOpt.snapshot), false);

        rows.push({
          step: st.step,
          leafNodes: getNaksaLeafPosMap(incDoc.snapshot).size,
          edges: incDoc.snapshot.connectors.length,
          incrementalPinned: {
            nodeOverlaps: incScore.nodeOverlaps,
            labelOverlaps: incScore.labelOverlaps,
            containmentViolations: incViol,
            crossings: incScore.edgeCrossings,
            aspectRatio: incScore.aspectRatio,
            score: incScore.overallScore,
            alignedDriftPx: 0,
          },
          elkInteractive: {
            nodeOverlaps: intScore.nodeOverlaps,
            labelOverlaps: intScore.labelOverlaps,
            containmentViolations: intViol,
            crossings: intScore.edgeCrossings,
            aspectRatio: intScore.aspectRatio,
            score: intScore.overallScore,
            alignedDriftPx: intDrift.alignedMeanPx,
            orthogonalOrderPct: intDrift.orthogonalOrderPct,
          },
          fullOptimizeAuto: {
            winner: fullOpt.engineUsed,
            nodeOverlaps: fullOpt.score.nodeOverlaps,
            labelOverlaps: fullOpt.score.labelOverlaps,
            containmentViolations: fullViol,
            crossings: fullOpt.score.edgeCrossings,
            aspectRatio: fullOpt.score.aspectRatio,
            score: fullOpt.score.overallScore,
            alignedDriftPx: fullDrift.alignedMeanPx,
            orthogonalOrderPct: fullDrift.orthogonalOrderPct,
          },
        });
      }
      return { boardName, steps: rows };
    }

    const commerce30Topo = topoSpecs.find((t) => t.id === 'topo_commerce_30');
    const stressCommerce36 = await runStress36OnBoard(
      'commerce_30_open_lr_36',
      commerce30Topo.initialDoc,
      buildInsertionStressSequence(20261230, 36),
    );
    const stressBento36 = await runStress36OnBoard(
      'bento_2x2_boxed_36',
      buildBoxedBento2x2Board(),
      buildBentoInsertionSequence36(20261230, 36),
    );

    const outPath = path.join(RESULTS_DIR, 'deterministic_phase4_extras.json');
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          seed: 20261230,
          repeatsPerDefectCase: 15,
          deterministicDefect120: detDefectRecords,
          insertionSaturation36: {
            commerce30OpenLr: stressCommerce36,
            bento2x2Boxed: stressBento36,
          },
        },
        null,
        2,
      ),
    );
    console.log(`Wrote deterministic Phase 4 extras to ${outPath}`);
  } finally {
    fs.rmSync(workTmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

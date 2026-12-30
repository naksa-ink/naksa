/**
 * Phase 4 Live Multi-Model LLM & VLM Experimental Suite (`NAKSA-TR-2026-02`).
 *
 * Designed to execute inside Google Cloud Vertex AI Custom Job containers
 * (A100 GPU sandbox for open-weight models + Vertex Cloud Runner for Gemini 4 / Helium)
 * with continuous GCS checkpointing so zero heavy compute runs on the local laptop.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import {
  applyBoardOps,
  layoutWithElk,
  lintArchitecture,
  optimizeLayout,
  parseNaksaFile,
  renderBoardToPng,
  renderBoardToSvg,
  scoreDiagramLayout,
  serializeNaksaFile,
  simulateNodeOutage,
} from '../../../packages/engine/dist/index.js';
import { exportDiagram } from '../../../packages/codecs/dist/index.js';
import { executeTool, getToolDefinitions, TOOL_DEFINITIONS } from '../../../packages/mcp/dist/index.js';
import { WorkspaceSandbox } from '../../../packages/mcp/dist/sandbox.js';

import { buildInsertionStressSequence } from '../fixtures/topologies.mjs';
import {
  buildBentoInsertionSequence36,
  buildBoxedBento2x2Board,
  buildDefectSuite120,
  buildPhase4TopologyBenchmarks,
  dslToCanonicalGraph,
  normKey,
  snapshotToCanonicalGraph,
} from './tasks_and_predicates.mjs';
import {
  BudgetCircuitBreaker,
  getGcpAccessToken,
  getOllamaModelDigest,
  invokeModelChat,
  MODEL_SPECS,
} from './model_clients.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = path.join(__dirname, '..', 'results', 'phase4');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

function parseCliFlag(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
}

const MODELS_ARG = parseCliFlag('models', 'gemini-4-carbon,gemini-helium');
const MODEL_IDS = MODELS_ARG.split(',').map((s) => s.trim()).filter(Boolean);
const SEEDS = parseCliFlag('seeds', '101,202,303').split(',').map(Number);
const CONCURRENCY = Math.max(1, Number(parseCliFlag('concurrency', '2')));
const RUN_TAG = parseCliFlag('tag', 'run');
const GCS_PREFIX = parseCliFlag('gcs-prefix', process.env.GCS_CHECKPOINT_PREFIX || '');
const RUN_DETERMINISTIC_EXTRAS = parseCliFlag('run-extras', 'true') === 'true';
const HARD_CAP_USD = Number(parseCliFlag('max-usd', '36.0'));
// v2.2.0 rerun flags (added after the frozen Phase 4 run; defaults reproduce the original behaviour).
const CONDITIONS_ARG = parseCliFlag('conditions', '');
const SKIP_VLM = parseCliFlag('skip-vlm', 'false') === 'true';
const V22_CONDITIONS = new Set(['V22-Core6', 'V22-Full27', 'V22-Critique', 'V221-Core6', 'V221-Critique']);

const CORE5_TOOL_NAMES = new Set([
  'naksa_diagram_create',
  'naksa_diagram_read',
  'naksa_diagram_edit',
  'naksa_diagram_critique',
  'naksa_diagram_simulate',
]);
const CORE5_TOOLS = TOOL_DEFINITIONS.filter((t) => CORE5_TOOL_NAMES.has(t.name));

const PATCH_DIAGRAM_TOOL = {
  name: 'patch_diagram',
  description:
    'Apply one or more exact SEARCH/REPLACE edits to the current diagram DSL text. Each `search` string must match existing lines verbatim; `replace` substitutes those lines (or appends if `search` is empty "").',
  inputSchema: {
    type: 'object',
    properties: {
      edits: {
        type: 'array',
        description: 'Ordered list of exact text replacements to apply.',
        items: {
          type: 'object',
          properties: {
            search: {
              type: 'string',
              description: 'Exact existing substring/lines to find (use "" only to append at the end of the file).',
            },
            replace: {
              type: 'string',
              description: 'Replacement lines.',
            },
          },
          required: ['search', 'replace'],
        },
      },
    },
    required: ['edits'],
  },
};

async function syncToGcs(localFilePath) {
  if (!GCS_PREFIX || !GCS_PREFIX.startsWith('gs://')) return;
  try {
    const withoutScheme = GCS_PREFIX.slice(5).replace(/\/$/, '');
    const slashIdx = withoutScheme.indexOf('/');
    const bucket = slashIdx >= 0 ? withoutScheme.slice(0, slashIdx) : withoutScheme;
    const prefix = slashIdx >= 0 ? `${withoutScheme.slice(slashIdx + 1)}/` : '';
    const objectName = `${prefix}${path.basename(localFilePath)}`;
    const token = await getGcpAccessToken();
    const bodyBytes = fs.readFileSync(localFilePath);
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=media&name=${encodeURIComponent(objectName)}`;
    await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: bodyBytes,
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    // non-fatal checkpoint sync
  }
}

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
    orthogonalOrderPct: totalPairs > 0 ? Number(((preserved / totalPairs) * 100).toFixed(2)) : 100,
  };
}

function extractFencedDsl(text, langHints = ['mermaid', 'd2']) {
  if (!text) return '';
  for (const h of langHints) {
    const re = new RegExp(`\`\`\`(?:${h})\\s*([\\s\\S]*?)\`\`\``, 'i');
    const m = text.match(re);
    if (m && m[1].trim()) return m[1].trim();
  }
  const anyFence = text.match(/```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/);
  if (anyFence && anyFence[1].trim()) return anyFence[1].trim();
  return text.trim();
}

function applySearchReplaceEdits(sourceText, edits) {
  if (!Array.isArray(edits) || edits.length === 0) {
    return { ok: false, error: 'edits array was empty or missing', text: sourceText };
  }
  let cur = sourceText;
  for (let i = 0; i < edits.length; i++) {
    const s = String(edits[i]?.search ?? '');
    const r = String(edits[i]?.replace ?? '');
    if (s === '') {
      cur = `${cur.replace(/\s+$/, '')}\n${r}\n`;
      continue;
    }
    if (cur.includes(s)) {
      cur = cur.replace(s, r);
      continue;
    }
    // Whitespace-trimmed line matching fallback for minor indentation drift
    const srcLines = cur.split('\n');
    const needleLines = s.trim().split('\n').map((l) => l.trim());
    let matchedIdx = -1;
    for (let start = 0; start <= srcLines.length - needleLines.length; start++) {
      let allMatch = true;
      for (let k = 0; k < needleLines.length; k++) {
        if (srcLines[start + k].trim() !== needleLines[k]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        matchedIdx = start;
        break;
      }
    }
    if (matchedIdx >= 0) {
      srcLines.splice(matchedIdx, needleLines.length, r);
      cur = srcLines.join('\n');
    } else {
      return {
        ok: false,
        error: `Edit #${i + 1} search block not found in current diagram text: ${JSON.stringify(s.slice(0, 120))}`,
        text: cur,
      };
    }
  }
  return { ok: true, text: cur };
}

function snapshotToCleanMermaid(snapshot) {
  const lines = ['flowchart LR'];
  const frames = snapshot.diagramNodes.filter((n) => n.shape === 'frame' || n.shape === 'swimlane');
  const leaves = snapshot.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
  const byParent = new Map();
  for (const f of frames) byParent.set(f.id, []);
  const rootLeaves = [];
  for (const n of leaves) {
    if (n.parentId && byParent.has(n.parentId)) byParent.get(n.parentId).push(n);
    else rootLeaves.push(n);
  }
  const fmtNode = (n) => {
    const lbl = String(n.label || n.id).replace(/"/g, "'");
    if (n.shape === 'database') return `${n.id}[("${lbl}")]`;
    if (n.shape === 'sw_queue') return `${n.id}[["${lbl}"]]`;
    return `${n.id}["${lbl}"]`;
  };
  for (const f of frames) {
    const kids = byParent.get(f.id) ?? [];
    if (!kids.length) continue;
    lines.push(`  subgraph ${f.id}["${String(f.label || f.id).replace(/"/g, "'")}"]`);
    for (const k of kids) lines.push(`    ${fmtNode(k)}`);
    lines.push('  end');
  }
  for (const n of rootLeaves) lines.push(`  ${fmtNode(n)}`);
  for (const c of snapshot.connectors ?? []) {
    const arrow = c.dash === 'dashed' || c.dash === 'dotted' ? '-.->' : '-->';
    const lbl = c.label ? `|"${String(c.label).replace(/"/g, "'").replace(/\|/g, '/')}"|` : '';
    lines.push(`  ${c.fromId} ${arrow}${lbl} ${c.toId}`);
  }
  return lines.join('\n');
}

function createRendererPool(browser, mermaidScriptPath) {
  let pageQueue = Promise.resolve();
  let sharedPage = null;

  async function ensureMermaidPage() {
    if (sharedPage) return sharedPage;
    sharedPage = await browser.newPage({ viewport: { width: 2200, height: 1500 } });
    await sharedPage.setContent('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
    await sharedPage.addScriptTag({ path: mermaidScriptPath });
    await sharedPage.evaluate(() => {
      window.mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'loose',
        flowchart: { htmlLabels: false },
      });
    });
    return sharedPage;
  }

  function renderMermaid(code, tag, takePng = false) {
    const job = pageQueue.then(async () => {
      const page = await ensureMermaidPage();
      const t0 = performance.now();
      const res = await page.evaluate(
        async ({ src, id }) => {
          const root = document.getElementById('root');
          root.innerHTML = '';
          try {
            const { svg } = await window.mermaid.render(`m_${id}_${Date.now()}`, src);
            root.innerHTML = svg;
            const svgEl = root.querySelector('svg');
            const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
            const sRect = svgEl.getBoundingClientRect();
            const width = vb && vb.width ? vb.width : sRect.width;
            const height = vb && vb.height ? vb.height : sRect.height;
            const scaleX = sRect.width > 0 ? width / sRect.width : 1;
            const scaleY = sRect.height > 0 ? height / sRect.height : 1;
            const nodes = {};
            for (const g of svgEl.querySelectorAll('g.node')) {
              const rawId = g.id || '';
              const m = rawId.match(/flowchart-(.+)-\d+$/);
              if (!m) continue;
              const logicalId = m[1];
              const r = g.getBoundingClientRect();
              nodes[logicalId] = {
                x: (r.left - sRect.left + r.width / 2) * scaleX,
                y: (r.top - sRect.top + r.height / 2) * scaleY,
              };
            }
            return { ok: true, nodes };
          } catch (err) {
            return { ok: false, error: String(err?.message || err) };
          }
        },
        { src: code, id: tag },
      );
      const elapsedMs = performance.now() - t0;
      if (!res.ok) return { ok: false, error: res.error, elapsedMs };
      let pngBase64 = null;
      if (takePng) {
        const svgHandle = await page.$('#root svg');
        if (svgHandle) {
          const buf = await svgHandle.screenshot({ type: 'png' });
          pngBase64 = buf.toString('base64');
        }
      }
      const posMap = new Map();
      for (const [k, v] of Object.entries(res.nodes)) posMap.set(normKey(k), v);
      return { ok: true, posMap, pngBase64, elapsedMs };
    });
    pageQueue = job.catch(() => {});
    return job;
  }

  async function extractD2SvgPositions(svgText, expectedIds) {
    const job = pageQueue.then(async () => {
      const page = await ensureMermaidPage();
      const raw = await page.evaluate(
        ({ svg, ids }) => {
          const host = document.createElement('div');
          host.style.position = 'absolute';
          host.style.left = '-99999px';
          host.innerHTML = svg;
          document.body.appendChild(host);
          const out = {};
          const decodeB64 = (s) => {
            try {
              return atob(s);
            } catch {
              return '';
            }
          };
          const wanted = new Map(ids.map((i) => [i.toLowerCase(), i]));
          for (const g of host.querySelectorAll('g')) {
            for (const cls of g.classList) {
              const dec = decodeB64(cls);
              if (!dec || dec.includes('->')) continue;
              const leaf = dec.split('.').pop().trim().toLowerCase();
              if (wanted.has(leaf) && !out[wanted.get(leaf)]) {
                const shape = g.querySelector('rect, path, ellipse, polygon, circle') || g;
                const bb = shape.getBBox();
                if (bb.width > 2 && bb.height > 2) {
                  out[wanted.get(leaf)] = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
                }
              }
            }
          }
          host.remove();
          return out;
        },
        { svg: svgText, ids: expectedIds },
      );
      const posMap = new Map();
      for (const [k, v] of Object.entries(raw)) posMap.set(normKey(k), v);
      return posMap;
    });
    pageQueue = job.catch(() => {});
    return job;
  }

  function renderD2Cli(d2Code, tmpDir, tag) {
    const inFile = path.join(tmpDir, `${tag}.d2`);
    const outFile = path.join(tmpDir, `${tag}.svg`);
    fs.writeFileSync(inFile, d2Code, 'utf8');
    const t0 = performance.now();
    try {
      execFileSync('d2', ['--layout=dagre', inFile, outFile], {
        stdio: 'pipe',
        timeout: 25_000,
      });
      const elapsedMs = performance.now() - t0;
      const svg = fs.readFileSync(outFile, 'utf8');
      return { ok: true, svg, elapsedMs };
    } catch (err) {
      const elapsedMs = performance.now() - t0;
      const stderr = err.stderr ? String(err.stderr) : String(err.message || err);
      return { ok: false, error: stderr.slice(0, 400), elapsedMs };
    } finally {
      try { fs.unlinkSync(inFile); } catch {}
      try { fs.unlinkSync(outFile); } catch {}
    }
  }

  return { renderMermaid, renderD2Cli, extractD2SvgPositions };
}

/**
 * Runs one 6-turn co-editing session for `(modelId, conditionId, topoSpec, seed)`.
 */
async function runSingleMultiTurnSession({
  modelId,
  conditionId,
  topoSpec,
  seed,
  renderers,
  budget,
  workTmp,
}) {
  const sessionDir = fs.mkdtempSync(path.join(workTmp, `sess_${conditionId}_`));
  const sandbox = new WorkspaceSandbox(sessionDir);

  try {
    // MCP-based conditions: M1-Full27, M1-Core5 (also produces B-c ELK Semi-Interactive!), M2-Critique
    const isV22 = V22_CONDITIONS.has(conditionId);
    if (conditionId === 'M1-Full27' || conditionId === 'M1-Core5' || conditionId === 'M2-Critique' || isV22) {
      const tools = isV22
        ? getToolDefinitions(conditionId === 'V22-Full27' ? 'full' : 'core')
        : conditionId === 'M1-Full27'
          ? TOOL_DEFINITIONS
          : CORE5_TOOLS;
      const isCritiqueCond = conditionId === 'M2-Critique' || conditionId === 'V22-Critique' || conditionId === 'V221-Critique';
      const responseMode = isCritiqueCond ? 'critique' : 'compact';
      const boardRel = 'arch.naksa';
      const boardAbs = path.join(sessionDir, boardRel);
      fs.writeFileSync(boardAbs, serializeNaksaFile(topoSpec.initialDoc), 'utf8');

      // Turn 0: execute actual `naksa_diagram_read` so initial board read tokens are explicitly in context!
      const readRes = await executeTool('naksa_diagram_read', { path: boardRel }, sandbox);
      const turn0ReadJson = readRes.content[0].text;

      const refPos = getNaksaLeafPosMap(topoSpec.initialDoc.snapshot);
      let elkInteractiveDoc = parseNaksaFile(serializeNaksaFile(topoSpec.initialDoc));
      const bcTurnRecords = [];

      const messages = [
        {
          role: 'system',
          content:
            isV22
              ? 'You are a software architecture diagramming agent connected to the naksa-mcp server. Modify "arch.naksa" strictly by calling the `naksa_diagram_edit` tool, using either minimal `ops` or the compact `patch` string format described in the tool schema. Always preserve existing unrelated nodes and connections.'
              : 'You are a software architecture diagramming agent connected to the naksa-mcp server. Modify "arch.naksa" strictly by calling the `naksa_diagram_edit` tool with minimal `ops` (`addNode`, `updateNode`, `removeNode`, `connect`, `disconnect`). Always preserve existing unrelated nodes and connections.',
        },
        {
          role: 'user',
          content: `Initial board state from \`naksa_diagram_read\` on "${boardRel}":\n${turn0ReadJson}`,
        },
        {
          role: 'assistant',
          content: 'Understood. Ready to apply incremental `naksa_diagram_edit` operations to "arch.naksa".',
        },
      ];

      const turnRecords = [];

      for (const tSpec of topoSpec.turns) {
        // Pre-inject Turn-6 faulty merge deterministically before prompting Turn 6
        if (tSpec.preInjectFaultOps) {
          let curDoc = parseNaksaFile(fs.readFileSync(boardAbs, 'utf8'));
          curDoc = applyBoardOps(curDoc, tSpec.preInjectFaultOps, { preserveExistingPositions: true });
          fs.writeFileSync(boardAbs, serializeNaksaFile(curDoc), 'utf8');
          elkInteractiveDoc = applyBoardOps(elkInteractiveDoc, tSpec.preInjectFaultOps, {
            preserveExistingPositions: true,
          });
        }

        const promptSuffix = tSpec.preInjectFaultOps
          ? `\n(Note: faulty merge nodes/edges currently present in "${boardRel}": node "${tSpec.preInjectFaultOps[0].id}" and edge "${tSpec.preInjectFaultOps[1].from}" -> "${tSpec.preInjectFaultOps[1].to}" labeled "BadSyncLoop".)`
          : '';
        messages.push({
          role: 'user',
          content: `${tSpec.prompt}${promptSuffix}\nCall \`naksa_diagram_edit\` on path "${boardRel}".`,
        });

        let turnInputTokens = 0;
        let turnCachedTokens = 0;
        let turnOutputTokens = 0;
        let turnReasoningTokens = 0;
        let turnLlmMs = 0;
        let turnToolMs = 0;
        let toolErrorCount = 0;
        let critiqueRetries = 0;
        const executedOpsThisTurn = [];

        const maxAttempts = isCritiqueCond ? 2 : 1;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const llmRes = await invokeModelChat({
            modelId,
            messages,
            tools,
            seed: seed + tSpec.turn * 10 + attempt,
            budget,
          });
          turnInputTokens += llmRes.usage.inputTokens;
          turnCachedTokens += llmRes.usage.cachedInputTokens;
          turnOutputTokens += llmRes.usage.outputTokens;
          turnReasoningTokens += llmRes.usage.reasoningTokens;
          turnLlmMs += llmRes.elapsedMs;

          messages.push({
            role: 'assistant',
            content: llmRes.text,
            toolCalls: llmRes.toolCalls,
            rawGeminiParts: llmRes.rawGeminiParts,
          });

          const editCalls = llmRes.toolCalls.filter((tc) => tc.name === 'naksa_diagram_edit');
          if (editCalls.length === 0) {
            toolErrorCount++;
            // If another tool (e.g. read/critique) was called, execute it and give 1 follow-up if within attempt budget
            if (llmRes.toolCalls.length > 0) {
              for (const tc of llmRes.toolCalls) {
                const tr = await executeTool(tc.name, { ...tc.arguments, path: boardRel }, sandbox);
                messages.push({ role: 'tool', toolName: tc.name, content: tr.content[0].text });
              }
              if (attempt + 1 < maxAttempts) continue;
            }
            break;
          }

          let lastCritiqueIssues = [];
          for (const tc of editCalls) {
            const ops = Array.isArray(tc.arguments?.ops) ? tc.arguments.ops : [];
            const patchStr =
              isV22 && typeof tc.arguments?.patch === 'string' && tc.arguments.patch.trim().length > 0
                ? tc.arguments.patch
                : undefined;
            const tTool0 = performance.now();
            const tr = await executeTool(
              'naksa_diagram_edit',
              {
                path: boardRel,
                ...(patchStr !== undefined ? { patch: patchStr } : {}),
                ...(ops.length > 0 || patchStr === undefined ? { ops } : {}),
                responseMode,
              },
              sandbox,
            );
            turnToolMs += performance.now() - tTool0;
            const respText = tr.content[0].text;
            messages.push({ role: 'tool', toolName: 'naksa_diagram_edit', content: respText });
            if (tr.isError) {
              toolErrorCount++;
            } else {
              executedOpsThisTurn.push(...(patchStr !== undefined ? [{ op: 'patch' }] : []), ...ops);
              if (responseMode === 'critique') {
                try {
                  const parsedResp = JSON.parse(respText);
                  // v2.2.0 differential critique: only issues newly introduced by this edit trigger a retry.
                  const srcIssues = isV22 ? (parsedResp.critique?.newIssues ?? []) : (parsedResp.critique?.issues ?? []);
                  lastCritiqueIssues = srcIssues.filter((iss) => iss.id !== 'LAYOUT_EDGE_CROSSINGS');
                } catch {}
              }
            }
          }

          if (isCritiqueCond && attempt === 0 && lastCritiqueIssues.length > 0) {
            critiqueRetries++;
            messages.push({
              role: 'user',
              content: `Deterministic critique flagged ${lastCritiqueIssues.length} architectural/geometric issue(s): ${lastCritiqueIssues.map((i) => `${i.id}: ${i.message}`).join('; ')}. Call \`naksa_diagram_edit\` once to fix any remaining defect.`,
            });
            continue;
          }
          break;
        }

        const curDoc = parseNaksaFile(fs.readFileSync(boardAbs, 'utf8'));
        const tRender0 = performance.now();
        renderBoardToSvg(curDoc.snapshot, { theme: 'light' });
        const renderMs = performance.now() - tRender0;

        const canonical = snapshotToCanonicalGraph(curDoc.snapshot);
        const evalRes = topoSpec.evaluateGraphAtTurn(tSpec.turn, canonical);
        const layoutScore = scoreDiagramLayout(curDoc.snapshot);
        const drift = computeMentalMapDrift(
          refPos,
          getNaksaLeafPosMap(curDoc.snapshot),
          true,
        );

        turnRecords.push({
          turn: tSpec.turn,
          compiledOk: executedOpsThisTurn.length > 0 && toolErrorCount === 0,
          ...evalRes,
          toolErrorCount,
          critiqueRetries,
          tokens: {
            input: turnInputTokens,
            cachedInput: turnCachedTokens,
            output: turnOutputTokens,
            reasoning: turnReasoningTokens,
            image: 0,
            total: turnInputTokens + turnOutputTokens + turnReasoningTokens,
          },
          timingsMs: {
            llmMs: Number(turnLlmMs.toFixed(2)),
            toolAndRenderMs: Number((turnToolMs + renderMs).toFixed(2)),
          },
          layoutQuality: layoutScore,
          drift,
        });

        // Simultaneously compute Baseline B-c (ELK Semi-Interactive) on the exact LLM BoardOp trajectory of M1-Core5!
        if (conditionId === 'M1-Core5') {
          let bcCompiled = executedOpsThisTurn.length > 0 && toolErrorCount === 0;
          const tBc0 = performance.now();
          if (executedOpsThisTurn.length > 0) {
            try {
              elkInteractiveDoc = applyBoardOps(elkInteractiveDoc, executedOpsThisTurn, {
                preserveExistingPositions: true,
              });
              const laid = await layoutWithElk(elkInteractiveDoc.snapshot, {
                direction: 'LR',
                interactive: true,
              });
              elkInteractiveDoc = { ...elkInteractiveDoc, snapshot: laid };
            } catch {
              bcCompiled = false;
            }
          }
          const bcLayoutMs = performance.now() - tBc0;
          const bcCanon = snapshotToCanonicalGraph(elkInteractiveDoc.snapshot);
          const bcEval = topoSpec.evaluateGraphAtTurn(tSpec.turn, bcCanon);
          const bcScore = scoreDiagramLayout(elkInteractiveDoc.snapshot);
          const bcDrift = computeMentalMapDrift(
            refPos,
            getNaksaLeafPosMap(elkInteractiveDoc.snapshot),
            false,
          );
          bcTurnRecords.push({
            turn: tSpec.turn,
            compiledOk: bcCompiled,
            ...bcEval,
            toolErrorCount,
            critiqueRetries: 0,
            tokens: {
              input: turnInputTokens,
              cachedInput: turnCachedTokens,
              output: turnOutputTokens,
              reasoning: turnReasoningTokens,
              image: 0,
              total: turnInputTokens + turnOutputTokens + turnReasoningTokens,
            },
            timingsMs: {
              llmMs: Number(turnLlmMs.toFixed(2)),
              toolAndRenderMs: Number(bcLayoutMs.toFixed(2)),
            },
            layoutQuality: bcScore,
            drift: bcDrift,
          });
        }
      }

      const primary = {
        modelId,
        conditionId,
        topologyId: topoSpec.id,
        seed,
        turns: turnRecords,
      };
      if (conditionId === 'M1-Core5') {
        return [
          primary,
          {
            modelId,
            conditionId: 'B-c',
            topologyId: topoSpec.id,
            seed,
            derivedFromM1Core5Ops: true,
            turns: bcTurnRecords,
          },
        ];
      }
      return [primary];
    }

    // Full DSL Regeneration Baselines: B-a1 (Mermaid v11.17.2 Chromium) & B-a2 (Real D2 v0.12.1 CLI)
    if (conditionId === 'B-a1' || conditionId === 'B-a2') {
      const isMermaid = conditionId === 'B-a1';
      const fmtName = isMermaid ? 'Mermaid' : 'D2';
      let curDsl = isMermaid
        ? snapshotToCleanMermaid(topoSpec.initialDoc.snapshot)
        : exportDiagram(topoSpec.initialDoc, 'd2');
      const expectedLeafIds = [...getNaksaLeafPosMap(topoSpec.initialDoc.snapshot).keys()];

      let refPos = new Map();
      if (isMermaid) {
        const r0 = await renderers.renderMermaid(curDsl, `init_${seed}`);
        if (r0.ok) refPos = r0.posMap;
      } else {
        const r0 = renderers.renderD2Cli(curDsl, sessionDir, `init_${seed}`);
        if (r0.ok) refPos = await renderers.extractD2SvgPositions(r0.svg, expectedLeafIds);
      }

      const messages = [
        {
          role: 'system',
          content: `You are a software architecture diagramming assistant. On every turn, output the COMPLETE updated ${fmtName} diagram inside a single \`\`\`${isMermaid ? 'mermaid' : 'd2'}\`\`\` code block. Preserve all existing node IDs and edges that were not asked to be changed.`,
        },
        {
          role: 'user',
          content: `Initial ${fmtName} diagram:\n\`\`\`${isMermaid ? 'mermaid' : 'd2'}\n${curDsl}\n\`\`\``,
        },
        {
          role: 'assistant',
          content: `Understood. Send each refactoring instruction and I will return the complete updated ${fmtName} diagram.`,
        },
      ];

      const turnRecords = [];
      for (const tSpec of topoSpec.turns) {
        if (tSpec.preInjectFaultOps) {
          const orphan = tSpec.preInjectFaultOps[0];
          const cyc = tSpec.preInjectFaultOps[1];
          if (isMermaid) {
            curDsl += `\n  ${orphan.id}["${orphan.label}"]\n  ${cyc.from} -->|"BadSyncLoop"| ${cyc.to}`;
          } else {
            curDsl += `\n${orphan.id}: "${orphan.label}"\n${cyc.from} -> ${cyc.to}: "BadSyncLoop"`;
          }
        }
        const injectNote = tSpec.preInjectFaultOps
          ? `\n(Note: current ${fmtName} source now includes injected lines at the end:\n\`\`\`\n${curDsl.split('\n').slice(-3).join('\n')}\n\`\`\`\n)`
          : '';
        messages.push({
          role: 'user',
          content: `${tSpec.prompt}${injectNote}\nReturn the COMPLETE updated ${fmtName} code fence.`,
        });

        const llmRes = await invokeModelChat({
          modelId,
          messages,
          tools: [],
          seed: seed + tSpec.turn * 10,
          budget,
        });
        messages.push({ role: 'assistant', content: llmRes.text });
        const candidateDsl = extractFencedDsl(llmRes.text, [isMermaid ? 'mermaid' : 'd2']);

        let compiledOk = false;
        let renderMs = 0;
        let curPos = new Map();
        if (isMermaid) {
          const rr = await renderers.renderMermaid(candidateDsl, `t${tSpec.turn}_${seed}`);
          compiledOk = rr.ok;
          renderMs = rr.elapsedMs;
          if (rr.ok) {
            curDsl = candidateDsl;
            curPos = rr.posMap;
          }
        } else {
          const rr = renderers.renderD2Cli(candidateDsl, sessionDir, `t${tSpec.turn}_${seed}`);
          compiledOk = rr.ok;
          renderMs = rr.elapsedMs;
          if (rr.ok) {
            curDsl = candidateDsl;
            curPos = await renderers.extractD2SvgPositions(rr.svg, [
              ...expectedLeafIds,
              'cb_cache', 'pay_cb_cache', 'hub_cb_cache', 'mesh_cb_cache',
              'risk_ml_engine', 'omni_notifier', 's24_analytics', 'c20_v2',
              'audit_dlq', 'pay_retry_dlq', 'hub_dlq', 'mesh_dlq',
            ]);
          }
        }

        let evalRes;
        if (compiledOk) {
          try {
            const canon = dslToCanonicalGraph(curDsl, isMermaid ? 'mermaid' : 'd2');
            evalRes = topoSpec.evaluateGraphAtTurn(tSpec.turn, canon);
          } catch (e) {
            evalRes = {
              currentTurnPassed: false,
              cumulativePredicatesPassed: false,
              collateralNodesMissing: 0,
              collateralEdgesMissing: 0,
              collateralMutations: 0,
              turnExactSuccess: false,
              failureReasons: [`codec parse error: ${e.message}`],
            };
          }
        } else {
          evalRes = {
            currentTurnPassed: false,
            cumulativePredicatesPassed: false,
            collateralNodesMissing: 0,
            collateralEdgesMissing: 0,
            collateralMutations: 0,
            turnExactSuccess: false,
            failureReasons: [`${fmtName} syntax/render failure`],
          };
        }

        const drift = compiledOk
          ? computeMentalMapDrift(refPos, curPos, false)
          : {
              byConstructionPinned: false,
              survivorCount: 0,
              alignedMeanPx: null,
              alignedMaxPx: null,
              unalignedMeanPx: null,
              orthogonalOrderPct: null,
            };

        turnRecords.push({
          turn: tSpec.turn,
          compiledOk,
          ...evalRes,
          toolErrorCount: compiledOk ? 0 : 1,
          critiqueRetries: 0,
          tokens: {
            input: llmRes.usage.inputTokens,
            cachedInput: llmRes.usage.cachedInputTokens,
            output: llmRes.usage.outputTokens,
            reasoning: llmRes.usage.reasoningTokens,
            image: 0,
            total:
              llmRes.usage.inputTokens +
              llmRes.usage.outputTokens +
              llmRes.usage.reasoningTokens,
          },
          timingsMs: {
            llmMs: Number(llmRes.elapsedMs.toFixed(2)),
            toolAndRenderMs: Number(renderMs.toFixed(2)),
          },
          drift,
        });
      }

      return [{ modelId, conditionId, topologyId: topoSpec.id, seed, turns: turnRecords }];
    }

    // Baseline B-b: Diff-Based DSL Editing (`B-b-mermaid` and `B-b-d2`) + Baseline B-d (Real VLM PNG Loop on Mermaid)
    if (conditionId === 'B-b-mermaid' || conditionId === 'B-b-d2' || conditionId === 'B-d') {
      const isMermaid = conditionId !== 'B-b-d2';
      const isVlmLoop = conditionId === 'B-d';
      const fmtName = isMermaid ? 'Mermaid' : 'D2';
      let curDsl = isMermaid
        ? snapshotToCleanMermaid(topoSpec.initialDoc.snapshot)
        : exportDiagram(topoSpec.initialDoc, 'd2');
      const expectedLeafIds = [...getNaksaLeafPosMap(topoSpec.initialDoc.snapshot).keys()];

      let refPos = new Map();
      let latestPngBase64 = null;
      if (isMermaid) {
        const r0 = await renderers.renderMermaid(curDsl, `init_${conditionId}_${seed}`, isVlmLoop);
        if (r0.ok) {
          refPos = r0.posMap;
          latestPngBase64 = r0.pngBase64;
        }
      } else {
        const r0 = renderers.renderD2Cli(curDsl, sessionDir, `init_${conditionId}_${seed}`);
        if (r0.ok) refPos = await renderers.extractD2SvgPositions(r0.svg, expectedLeafIds);
      }

      const messages = [
        {
          role: 'system',
          content: `You are a software architecture diagramming agent editing a ${fmtName} diagram incrementally via the \`patch_diagram\` tool (exact SEARCH/REPLACE blocks). Never regenerate the entire file; emit minimal exact \`search\` / \`replace\` hunks.`,
        },
        {
          role: 'user',
          content: `Initial ${fmtName} diagram:\n\`\`\`${isMermaid ? 'mermaid' : 'd2'}\n${curDsl}\n\`\`\``,
        },
        {
          role: 'assistant',
          content: `Ready to apply minimal \`patch_diagram\` SEARCH/REPLACE hunks to the ${fmtName} diagram.`,
        },
      ];

      const turnRecords = [];
      for (const tSpec of topoSpec.turns) {
        if (tSpec.preInjectFaultOps) {
          const orphan = tSpec.preInjectFaultOps[0];
          const cyc = tSpec.preInjectFaultOps[1];
          if (isMermaid) {
            curDsl += `\n  ${orphan.id}["${orphan.label}"]\n  ${cyc.from} -->|"BadSyncLoop"| ${cyc.to}`;
          } else {
            curDsl += `\n${orphan.id}: "${orphan.label}"\n${cyc.from} -> ${cyc.to}: "BadSyncLoop"`;
          }
          if (isVlmLoop) {
            const rInj = await renderers.renderMermaid(curDsl, `inj_${seed}`, true);
            if (rInj.ok) latestPngBase64 = rInj.pngBase64;
          }
        }

        const injectHint = tSpec.preInjectFaultOps
          ? `\n(Injected lines now at end of file:\n\`\`\`\n${curDsl.split('\n').slice(-2).join('\n')}\n\`\`\`)`
          : '';
        messages.push({
          role: 'user',
          content: `${tSpec.prompt}${injectHint}\nCall \`patch_diagram\` with minimal exact SEARCH/REPLACE edits.`,
          ...(isVlmLoop && latestPngBase64 ? { imageBase64: latestPngBase64 } : {}),
        });

        let turnInputTokens = 0;
        let turnCachedTokens = 0;
        let turnOutputTokens = 0;
        let turnReasoningTokens = 0;
        let turnImageTokens = 0;
        let turnLlmMs = 0;
        let turnRenderMs = 0;
        let patchFailures = 0;
        let compileFailures = 0;
        let compiledOk = false;
        let curPos = new Map();

        // Round 1 (+ 1 compiler/patch error retry if patch fails)
        for (let attempt = 0; attempt < 2; attempt++) {
          const llmRes = await invokeModelChat({
            modelId,
            messages,
            tools: [PATCH_DIAGRAM_TOOL],
            seed: seed + tSpec.turn * 10 + attempt,
            budget,
          });
          turnInputTokens += llmRes.usage.inputTokens;
          turnCachedTokens += llmRes.usage.cachedInputTokens;
          turnOutputTokens += llmRes.usage.outputTokens;
          turnReasoningTokens += llmRes.usage.reasoningTokens;
          turnImageTokens += llmRes.usage.imageTokens;
          turnLlmMs += llmRes.elapsedMs;

          messages.push({
            role: 'assistant',
            content: llmRes.text,
            toolCalls: llmRes.toolCalls,
            rawGeminiParts: llmRes.rawGeminiParts,
          });

          const pCall = llmRes.toolCalls.find((tc) => tc.name === 'patch_diagram');
          if (!pCall) {
            patchFailures++;
            if (attempt === 0) {
              messages.push({
                role: 'user',
                content: 'Error: You did not call `patch_diagram`. Call `patch_diagram` with `{ "edits": [{ "search": "...", "replace": "..." }] }`.',
              });
              continue;
            }
            break;
          }

          const patched = applySearchReplaceEdits(curDsl, pCall.arguments?.edits);
          if (!patched.ok) {
            patchFailures++;
            messages.push({
              role: 'tool',
              toolName: 'patch_diagram',
              content: JSON.stringify({ ok: false, error: patched.error }),
            });
            if (attempt === 0) {
              messages.push({
                role: 'user',
                content: `Patch failed (${patched.error}). Current file is:\n\`\`\`\n${curDsl}\n\`\`\`\nRetry \`patch_diagram\` once with exact matching lines.`,
              });
              continue;
            }
            break;
          }

          if (isMermaid) {
            const rr = await renderers.renderMermaid(
              patched.text,
              `diff_t${tSpec.turn}_a${attempt}_${seed}`,
              isVlmLoop,
            );
            turnRenderMs += rr.elapsedMs;
            if (!rr.ok) {
              compileFailures++;
              messages.push({
                role: 'tool',
                toolName: 'patch_diagram',
                content: JSON.stringify({ ok: false, compileError: rr.error }),
              });
              if (attempt === 0) {
                messages.push({
                  role: 'user',
                  content: `Mermaid render error: ${rr.error}. Retry \`patch_diagram\` once to fix syntax.`,
                });
                continue;
              }
              break;
            }
            curDsl = patched.text;
            curPos = rr.posMap;
            if (rr.pngBase64) latestPngBase64 = rr.pngBase64;
            compiledOk = true;
            messages.push({
              role: 'tool',
              toolName: 'patch_diagram',
              content: JSON.stringify({ ok: true, lines: curDsl.split('\n').length }),
            });
            break;
          } else {
            const rr = renderers.renderD2Cli(
              patched.text,
              sessionDir,
              `d2diff_t${tSpec.turn}_a${attempt}_${seed}`,
            );
            turnRenderMs += rr.elapsedMs;
            if (!rr.ok) {
              compileFailures++;
              messages.push({
                role: 'tool',
                toolName: 'patch_diagram',
                content: JSON.stringify({ ok: false, compileError: rr.error }),
              });
              if (attempt === 0) {
                messages.push({
                  role: 'user',
                  content: `D2 compiler error: ${rr.error}. Retry \`patch_diagram\` once to fix syntax.`,
                });
                continue;
              }
              break;
            }
            curDsl = patched.text;
            curPos = await renderers.extractD2SvgPositions(rr.svg, expectedLeafIds);
            compiledOk = true;
            messages.push({
              role: 'tool',
              toolName: 'patch_diagram',
              content: JSON.stringify({ ok: true, lines: curDsl.split('\n').length }),
            });
            break;
          }
        }

        // Round 2 for Baseline B-d: Real VLM PNG Screenshot Visual Critique & Optional Refinement
        if (isVlmLoop && compiledOk && latestPngBase64) {
          messages.push({
            role: 'user',
            imageBase64: latestPngBase64,
            content:
              'Visual VLM inspection pass: examine this rendered PNG screenshot of the updated diagram. Check whether all requested nodes/connections for this turn are visually present, connected properly, and free of orphan nodes or unintended cycles. If everything is already correct, reply "VISUAL_OK" without calling any tool; otherwise call `patch_diagram` once to fix any visual or topological defect.',
          });
          const vlmRes = await invokeModelChat({
            modelId,
            messages,
            tools: [PATCH_DIAGRAM_TOOL],
            seed: seed + tSpec.turn * 10 + 9,
            budget,
          });
          turnInputTokens += vlmRes.usage.inputTokens;
          turnCachedTokens += vlmRes.usage.cachedInputTokens;
          turnOutputTokens += vlmRes.usage.outputTokens;
          turnReasoningTokens += vlmRes.usage.reasoningTokens;
          turnImageTokens += vlmRes.usage.imageTokens;
          turnLlmMs += vlmRes.elapsedMs;

          messages.push({
            role: 'assistant',
            content: vlmRes.text,
            toolCalls: vlmRes.toolCalls,
            rawGeminiParts: vlmRes.rawGeminiParts,
          });

          const vPatch = vlmRes.toolCalls.find((tc) => tc.name === 'patch_diagram');
          if (vPatch) {
            const p2 = applySearchReplaceEdits(curDsl, vPatch.arguments?.edits);
            if (p2.ok) {
              const rr2 = await renderers.renderMermaid(p2.text, `vlm2_t${tSpec.turn}_${seed}`, true);
              turnRenderMs += rr2.elapsedMs;
              if (rr2.ok) {
                curDsl = p2.text;
                curPos = rr2.posMap;
                if (rr2.pngBase64) latestPngBase64 = rr2.pngBase64;
                messages.push({
                  role: 'tool',
                  toolName: 'patch_diagram',
                  content: JSON.stringify({ ok: true }),
                });
              } else {
                messages.push({
                  role: 'tool',
                  toolName: 'patch_diagram',
                  content: JSON.stringify({ ok: false, compileError: rr2.error }),
                });
              }
            } else {
              patchFailures++;
              messages.push({
                role: 'tool',
                toolName: 'patch_diagram',
                content: JSON.stringify({ ok: false, error: p2.error }),
              });
            }
          }
        }

        let evalRes;
        try {
          const canon = dslToCanonicalGraph(curDsl, isMermaid ? 'mermaid' : 'd2');
          evalRes = topoSpec.evaluateGraphAtTurn(tSpec.turn, canon);
        } catch (e) {
          evalRes = {
            currentTurnPassed: false,
            cumulativePredicatesPassed: false,
            collateralNodesMissing: 0,
            collateralEdgesMissing: 0,
            collateralMutations: 0,
            turnExactSuccess: false,
            failureReasons: [`codec parse error: ${e.message}`],
          };
        }

        const drift = compiledOk
          ? computeMentalMapDrift(refPos, curPos, false)
          : {
              byConstructionPinned: false,
              survivorCount: 0,
              alignedMeanPx: null,
              alignedMaxPx: null,
              unalignedMeanPx: null,
              orthogonalOrderPct: null,
            };

        turnRecords.push({
          turn: tSpec.turn,
          compiledOk,
          ...evalRes,
          patchFailures,
          compileFailures,
          toolErrorCount: patchFailures + compileFailures,
          tokens: {
            input: turnInputTokens,
            cachedInput: turnCachedTokens,
            output: turnOutputTokens,
            reasoning: turnReasoningTokens,
            image: turnImageTokens,
            total: turnInputTokens + turnOutputTokens + turnReasoningTokens,
          },
          timingsMs: {
            llmMs: Number(turnLlmMs.toFixed(2)),
            toolAndRenderMs: Number(turnRenderMs.toFixed(2)),
          },
          drift,
        });
      }

      return [{ modelId, conditionId, topologyId: topoSpec.id, seed, turns: turnRecords }];
    }

    throw new Error(`Unhandled conditionId: ${conditionId}`);
  } finally {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  }
}

/**
 * Runs the 120-case Defect & Hard Near-Miss Suite on both Deterministic Linter/Simulator
 * and Real Vision-Language Model PNG Inspection.
 */
async function runDefectSuite120ForModel(modelId, defectCases, pngCache, budget) {
  const records = [];
  // Calibrate exact Ollama image token delta once on case 0 by making 1 text-only call
  let calibratedOllamaImgTokens = null;

  for (let idx = 0; idx < defectCases.length; idx++) {
    const c = defectCases[idx];
    const cached = pngCache.get(c.id);
    const targetDesc =
      c.ruleId === 'OUTAGE_SPOF'
        ? `Check specifically whether failing node "${c.targetNodeId}" causes a synchronous hard outage cascading to >25% of all nodes ("OUTAGE_SPOF").`
        : `Check specifically for defect rule "${c.ruleId}" (${c.category}).`;

    const promptText = `Inspect this rendered software architecture diagram PNG carefully. ${targetDesc}
Also estimate the integer number of strict interior edge-segment crossings visible in the diagram.
Respond ONLY with valid JSON matching:
{"detectedRules": ["LAYOUT_NODE_OVERLAP" | "GRAPH_CIRCULAR_DEPENDENCY" | "GRAPH_ORPHAN_NODE" | "STRIDE_DIRECT_DB_ACCESS" | "STRIDE_UNENCRYPTED_EXTERNAL" | "OUTAGE_SPOF"], "targetRuleDetected": true | false, "estimatedEdgeCrossings": <integer>}`;

    if (idx === 0 && MODEL_SPECS[modelId].provider === 'ollama') {
      const txtOnly = await invokeModelChat({
        modelId,
        messages: [{ role: 'user', content: promptText }],
        tools: [],
        seed: 101,
        maxOutputTokens: 64,
        budget,
      });
      calibratedOllamaImgTokens = txtOnly.usage.inputTokens;
    }

    const res = await invokeModelChat({
      modelId,
      messages: [{ role: 'user', content: promptText, imageBase64: cached.pngBase64 }],
      tools: [],
      seed: 101 + idx,
      maxOutputTokens: 384,
      budget,
    });

    let parsed = null;
    try {
      const m = res.text.match(/\{[\s\S]*\}/);
      if (m) parsed = JSON.parse(m[0]);
    } catch {}

    const detectedRules = Array.isArray(parsed?.detectedRules) ? parsed.detectedRules : [];
    const predictedPositive =
      typeof parsed?.targetRuleDetected === 'boolean'
        ? parsed.targetRuleDetected || detectedRules.includes(c.ruleId)
        : detectedRules.includes(c.ruleId);
    const estCrossings =
      typeof parsed?.estimatedEdgeCrossings === 'number' && Number.isFinite(parsed.estimatedEdgeCrossings)
        ? Math.max(0, Math.round(parsed.estimatedEdgeCrossings))
        : null;

    const imageTokens =
      res.usage.imageTokens > 0
        ? res.usage.imageTokens
        : calibratedOllamaImgTokens !== null
          ? Math.max(0, res.usage.inputTokens - calibratedOllamaImgTokens)
          : 0;

    records.push({
      caseId: c.id,
      ruleId: c.ruleId,
      split: c.split,
      isCleanZeroCrossingBase: c.isCleanZeroCrossingBase,
      expectedPositive: c.expectedPositive,
      predictedPositive,
      jsonParsedOk: parsed !== null,
      trueCrossings: cached.trueCrossings,
      estimatedCrossings: estCrossings,
      crossingAbsError: estCrossings !== null ? Math.abs(estCrossings - cached.trueCrossings) : null,
      pngDimensions: cached.dimensions,
      tokens: {
        input: res.usage.inputTokens,
        image: imageTokens,
        output: res.usage.outputTokens,
        reasoning: res.usage.reasoningTokens,
      },
      elapsedMs: Number(res.elapsedMs.toFixed(2)),
    });
  }
  return records;
}

/**
 * Runs deterministic linter/simulator on all 120 cases + 36-step multi-insertion & boxed-in 2x2 saturation tests.
 */
async function runDeterministicPhase4Extras(defectCases, topoSpecs) {
  // 1. Deterministic 120-case defect evaluation
  const detDefectRecords = [];
  for (const c of defectCases) {
    const t0 = performance.now();
    if (c.kind === 'lint') {
      const lint = lintArchitecture({ model: c.model, snapshot: c.snapshot });
      const elapsedMs = performance.now() - t0;
      const predictedPositive = lint.issues.some((i) => i.id === c.ruleId);
      const nonTargetWarnings = lint.issues.filter((i) => i.id !== c.ruleId).map((i) => i.id);
      detDefectRecords.push({
        caseId: c.id,
        ruleId: c.ruleId,
        split: c.split,
        isCleanZeroCrossingBase: c.isCleanZeroCrossingBase,
        expectedPositive: c.expectedPositive,
        predictedPositive,
        nonTargetWarnings,
        elapsedMs: Number(elapsedMs.toFixed(3)),
      });
    } else {
      const sim = simulateNodeOutage(
        c.snapshot,
        c.targetNodeId,
      );
      const elapsedMs = performance.now() - t0;
      detDefectRecords.push({
        caseId: c.id,
        ruleId: c.ruleId,
        split: c.split,
        isCleanZeroCrossingBase: c.isCleanZeroCrossingBase,
        expectedPositive: c.expectedPositive,
        predictedPositive: Boolean(sim.isSpof),
        nonTargetWarnings: [],
        blastRadiusRatio: Number(
          ((sim.hardFailedNodeIds?.length ?? 0) / Math.max(1, c.snapshot.diagramNodes.filter((n) => n.shape !== 'frame').length)).toFixed(3),
        ),
        elapsedMs: Number(elapsedMs.toFixed(3)),
      });
    }
  }

  // 2. 36-Step Insertion & Boxed-In 2x2 Container Saturation Stress Tests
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
      const intLaid = await layoutWithElk(intDoc.snapshot, { direction: 'LR', interactive: true });
      intDoc = { ...intDoc, snapshot: intLaid };
      const intScore = scoreDiagramLayout(intLaid);
      const intViol = countContainmentViolations(intLaid);
      const intDrift = computeMentalMapDrift(refPos, getNaksaLeafPosMap(intLaid), false);

      const fullOpt = await optimizeLayout(incDoc.snapshot, { algorithm: 'auto', direction: 'LR' });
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

  return {
    deterministicDefect120: detDefectRecords,
    insertionSaturation36: {
      commerce30OpenLr: stressCommerce36,
      bento2x2Boxed: stressBento36,
    },
  };
}

async function runWithConcurrency(tasks, limit) {
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      results[idx] = await tasks[idx]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

async function main() {
  const workTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-p4-'));
  const budget = new BudgetCircuitBreaker(HARD_CAP_USD);
  const outPath = path.join(RESULTS_DIR, `raw_phase4_${RUN_TAG}.json`);

  console.log(`[Phase 4] Models=${MODEL_IDS.join(',')} Seeds=${SEEDS.join(',')} Concurrency=${CONCURRENCY} Cap=$${HARD_CAP_USD}`);

  const mermaidScriptPath = path.resolve(
    __dirname,
    '..',
    '..',
    '..',
    'node_modules',
    'mermaid',
    'dist',
    'mermaid.min.js',
  );
  const browser = await chromium.launch({ headless: true });
  const renderers = createRendererPool(browser, mermaidScriptPath);

  const topoSpecs = await buildPhase4TopologyBenchmarks(workTmp);
  const defectCases = await buildDefectSuite120();

  // Pre-render all 120 defect cases to PNG once for identical VLM inputs across all models
  console.log('[Phase 4] Pre-rendering 120 defect/near-miss PNGs...');
  const pngCache = new Map();
  for (const c of defectCases) {
    const pngBytes = await renderBoardToPng(c.snapshot, { theme: 'light', scale: 2 });
    // Read PNG IHDR width x height (bytes 16..23 big-endian)
    const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
    const w = dv.getUint32(16, false);
    const h = dv.getUint32(20, false);
    const sc = scoreDiagramLayout(c.snapshot);
    pngCache.set(c.id, {
      pngBase64: Buffer.from(pngBytes).toString('base64'),
      dimensions: `${w}x${h}`,
      trueCrossings: sc.edgeCrossings,
    });
  }

  const outputLog = {
    startedAt: new Date().toISOString(),
    runTag: RUN_TAG,
    modelsRequested: MODEL_IDS,
    seeds: SEEDS,
    modelDigests: {},
    budgetSummary: null,
    multiTurnSessions: [],
    vlmDefect120ByModel: {},
    deterministicExtras: null,
  };

  if (RUN_DETERMINISTIC_EXTRAS) {
    console.log('[Phase 4] Running deterministic 120-case baseline & 36-step boxed-in 2x2 saturation tests...');
    outputLog.deterministicExtras = await runDeterministicPhase4Extras(defectCases, topoSpecs);
    fs.writeFileSync(outPath, JSON.stringify(outputLog, null, 2));
    await syncToGcs(outPath);
  }

  const DEFAULT_CONDITIONS = [
    'M1-Full27',
    'M1-Core5', // also produces B-c
    'M2-Critique',
    'B-a1',
    'B-a2',
    'B-b-mermaid',
    'B-b-d2',
    'B-d',
  ];
  const ACTIVE_CONDITIONS = CONDITIONS_ARG
    ? CONDITIONS_ARG.split(',').map((c) => c.trim()).filter(Boolean)
    : DEFAULT_CONDITIONS;

  for (let rawModelId of MODEL_IDS) {
    let modelId = rawModelId;
    console.log(`\n=== [Phase 4] Starting Model: ${modelId} ===`);
    if (modelId === 'gemini-4-carbon') {
      try {
        const tinyPng =
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
        await invokeModelChat({
          modelId: 'gemini-4-carbon',
          tools: CORE5_TOOLS,
          messages: [{ role: 'user', content: 'Reply OK', imageBase64: tinyPng }],
          maxOutputTokens: 64,
          budget,
        });
        console.log('[Phase 4] gemini-4-carbon multimodal+tools preflight PASSED in cloud region.');
      } catch (pfErr) {
        console.warn(
          `[Phase 4] gemini-4-carbon preflight blocked (${pfErr.message}); falling back to verified gemini-3.1-pro-preview.`,
        );
        outputLog.modelFallbacks = outputLog.modelFallbacks || {};
        outputLog.modelFallbacks['gemini-4-carbon'] = {
          fallbackTo: 'gemini-3.1-pro-preview',
          reason: String(pfErr.message),
        };
        modelId = 'gemini-3.1-pro-preview';
      }
    }
    if (MODEL_SPECS[modelId]?.provider === 'ollama') {
      // Ensure model is pulled in Ollama inside the A100 container
      console.log(`[Phase 4] Ensuring Ollama model ${modelId} is pulled...`);
      spawnSync('ollama', ['pull', modelId], { stdio: 'inherit', timeout: 1_800_000 });
      outputLog.modelDigests[modelId] = await getOllamaModelDigest(modelId);
    }

    const jobs = [];
    for (const cond of ACTIVE_CONDITIONS) {
      for (const topo of topoSpecs) {
        for (const seed of SEEDS) {
          jobs.push(async () => {
            const label = `${modelId} | ${cond} | ${topo.id} | seed=${seed}`;
            try {
              const resArr = await runSingleMultiTurnSession({
                modelId,
                conditionId: cond,
                topoSpec: topo,
                seed,
                renderers,
                budget,
                workTmp,
              });
              for (const r of resArr) outputLog.multiTurnSessions.push(r);
              const lastTurn = resArr[0].turns[resArr[0].turns.length - 1];
              console.log(
                `[DONE] ${label} -> T6 exact=${lastTurn.turnExactSuccess} cumPred=${lastTurn.cumulativePredicatesPassed} collat=${lastTurn.collateralMutations} spend=$${budget.spentUsd.toFixed(3)}`,
              );
            } catch (err) {
              console.error(`[ERROR] ${label}:`, err.message);
              outputLog.multiTurnSessions.push({
                modelId,
                conditionId: cond,
                topologyId: topo.id,
                seed,
                error: String(err.message || err),
                turns: [],
              });
              if (String(err.message).includes('HARD_BUDGET_CAP_REACHED')) throw err;
            }
            outputLog.budgetSummary = { spentUsd: budget.spentUsd, byModel: budget.byModel };
            fs.writeFileSync(outPath, JSON.stringify(outputLog, null, 2));
            await syncToGcs(outPath);
          });
        }
      }
    }

    await runWithConcurrency(jobs, CONCURRENCY);

    // Run 120-case VLM PNG inspection for this model
    console.log(`[Phase 4] Running 120-case VLM PNG defect & near-miss audit on ${modelId}...`);
    try {
      if (SKIP_VLM) throw new Error('SKIPPED (--skip-vlm true)');
      outputLog.vlmDefect120ByModel[modelId] = await runDefectSuite120ForModel(
        modelId,
        defectCases,
        pngCache,
        budget,
      );
    } catch (vlmErr) {
      console.error(`[ERROR] VLM 120-case audit failed for ${modelId}:`, vlmErr.message);
      outputLog.vlmDefect120Errors = outputLog.vlmDefect120Errors || {};
      outputLog.vlmDefect120Errors[modelId] = String(vlmErr.message || vlmErr);
    }
    outputLog.budgetSummary = { spentUsd: budget.spentUsd, byModel: budget.byModel };
    fs.writeFileSync(outPath, JSON.stringify(outputLog, null, 2));
    await syncToGcs(outPath);

    // Unload Ollama model before loading next 12B/30B model on A100 VRAM
    if (MODEL_SPECS[modelId]?.provider === 'ollama') {
      spawnSync('ollama', ['stop', modelId], { stdio: 'ignore' });
    }
  }

  outputLog.completedAt = new Date().toISOString();
  outputLog.budgetSummary = { spentUsd: budget.spentUsd, byModel: budget.byModel };
  fs.writeFileSync(outPath, JSON.stringify(outputLog, null, 2));
  await syncToGcs(outPath);

  await browser.close();
  fs.rmSync(workTmp, { recursive: true, force: true });
  console.log(`[Phase 4] COMPLETE -> ${outPath} (Total Vertex spend: $${budget.spentUsd.toFixed(4)})`);
}

main().catch((err) => {
  console.error('[Phase 4] FATAL:', err);
  process.exit(1);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_BENCHMARK_SEED,
  POLYGLOT_REPO_FIXTURES,
  TURN_SPECS_12,
  buildBalancedDefectCases,
  buildBase30Model,
  buildInsertionStressSequence,
  buildSyntheticTopology,
} from './fixtures/topologies.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEVTOOLS_ROOT = path.resolve(__dirname, '../..');
const RESULTS_DIR = path.join(__dirname, 'results');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const requireLocal = createRequire(path.join(DEVTOOLS_ROOT, 'package.json'));

function parseCliFlagInt(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) {
    const parsed = Number.parseInt(process.argv[idx + 1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

const SEED = parseCliFlagInt('seed', DEFAULT_BENCHMARK_SEED);
const WARMUP_RUNS = parseCliFlagInt('warmup', 3);
const REPEAT_RUNS = parseCliFlagInt('repeats', 15);

// Resolve Playwright (local node_modules first, fallback to sibling e2e workspace if needed)
let chromium;
let playwrightPkgVersion = 'unknown';
try {
  ({ chromium } = requireLocal('playwright'));
  playwrightPkgVersion = requireLocal('playwright/package.json').version;
} catch {
  const reqFallback = createRequire(path.resolve(DEVTOOLS_ROOT, '../e2e/package.json'));
  ({ chromium } = reqFallback('@playwright/test'));
  playwrightPkgVersion = reqFallback('@playwright/test/package.json').version;
}

// Resolve Mermaid bundle & version from node_modules
const mermaidPkgJsonPath = requireLocal.resolve('mermaid/package.json');
const mermaidVersion = JSON.parse(fs.readFileSync(mermaidPkgJsonPath, 'utf8')).version;
const MERMAID_BUNDLE = path.join(path.dirname(mermaidPkgJsonPath), 'dist', 'mermaid.min.js');

const elkPkgVersion = JSON.parse(
  fs.readFileSync(requireLocal.resolve('elkjs/package.json'), 'utf8'),
).version;

// Resolve D2 binary
function resolveD2Bin() {
  for (const cand of ['d2', '/opt/homebrew/bin/d2', '/usr/local/bin/d2']) {
    try {
      const ver = execFileSync(cand, ['--version'], { encoding: 'utf8' }).trim();
      return { bin: cand, version: ver };
    } catch {
      // try next
    }
  }
  throw new Error('d2 CLI binary not found. Install d2 (e.g., `brew install d2`) to run real D2 benchmarks.');
}

const D2_INFO = resolveD2Bin();

// Import built Naksa workspace bundle
const naksaPkg = await import(path.join(DEVTOOLS_ROOT, 'packages/mcp/dist/index.js'));
const {
  TOOL_DEFINITIONS,
  WorkspaceSandbox,
  executeTool,
  projectModelToBoard,
  projectSnapshotAtLod,
  optimizeLayout,
  layoutWithElk,
  renderBoardToSvg,
  scoreDiagramLayout,
  lintArchitecture,
  simulateNodeOutage,
  serializeNaksaFile,
  parseNaksaFile,
  applyBoardOps,
  exportDiagram,
  ingestWorkspace,
  ingestedToNaksaFile,
  detectDrift,
} = naksaPkg;

function safeExec(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function collectEnvironmentManifest(browserVersion) {
  let chip = os.cpus()[0]?.model ?? 'unknown';
  let osProduct = os.type();
  let osVersion = os.release();
  let osBuild = '';
  if (process.platform === 'darwin') {
    const brand = safeExec('sysctl', ['-n', 'machdep.cpu.brand_string']);
    if (brand !== 'unknown') chip = brand;
    const pn = safeExec('sw_vers', ['-productName']);
    const pv = safeExec('sw_vers', ['-productVersion']);
    const bv = safeExec('sw_vers', ['-buildVersion']);
    if (pn !== 'unknown') osProduct = pn;
    if (pv !== 'unknown') osVersion = pv;
    if (bv !== 'unknown') osBuild = bv;
  }
  const ramBytes = os.totalmem();
  return {
    chip,
    cpuCores: os.cpus().length,
    ramBytes,
    ramGiB: +(ramBytes / 1024 ** 3).toFixed(2),
    osProduct,
    osVersion,
    osBuild,
    kernel: safeExec('uname', ['-srvm']),
    arch: `${os.platform()} ${os.arch()}`,
    nodeVersion: process.version,
    npmVersion: safeExec('npm', ['-v']),
    pythonVersion: safeExec('python3', ['--version']),
    playwrightVersion: playwrightPkgVersion,
    chromiumVersion: browserVersion,
    mermaidVersion,
    d2Version: D2_INFO.version,
    elkjsVersion: elkPkgVersion,
    naksaMcpVersion: '2.1.0',
    seed: SEED,
    warmupRuns: WARMUP_RUNS,
    repeatRuns: REPEAT_RUNS,
  };
}

function snapshotToStructuredMermaid(snapshot) {
  const nodes = snapshot.diagramNodes ?? [];
  const conns = snapshot.connectors ?? [];
  const byParent = new Map();
  const containers = nodes.filter((n) => n.shape === 'frame' || n.shape === 'swimlane');
  const containerIds = new Set(containers.map((c) => c.id));
  for (const c of containers) byParent.set(c.id, []);
  const topLeaves = [];
  for (const n of nodes) {
    if (containerIds.has(n.id)) continue;
    if (n.parentId && byParent.has(n.parentId)) byParent.get(n.parentId).push(n);
    else topLeaves.push(n);
  }
  const lines = ['flowchart LR'];
  const fmtNode = (n) => {
    const lbl = n.subtitle ? `${n.label}\\n(${n.subtitle})` : n.label;
    const safe = lbl.replace(/"/g, "'");
    if (n.shape === 'database') return `${n.id}[("${safe}")]`;
    if (n.shape === 'sw_queue') return `${n.id}[["${safe}"]]`;
    return `${n.id}["${safe}"]`;
  };
  for (const n of topLeaves) lines.push(`  ${fmtNode(n)}`);
  for (const c of containers) {
    lines.push(`  subgraph ${c.id}["${c.label.replace(/"/g, "'")}"]`);
    for (const ch of byParent.get(c.id)) lines.push(`    ${fmtNode(ch)}`);
    lines.push('  end');
  }
  for (const e of conns) {
    if (!e.fromId || !e.toId) continue;
    const arrow = e.dash === 'dashed' ? '-.->' : '-->';
    const lbl = e.label ? `|"${e.label.replace(/"/g, "'")}"|` : '';
    lines.push(`  ${e.fromId} ${arrow}${lbl} ${e.toId}`);
  }
  return lines.join('\n');
}

/**
 * Generates an exact, executable unified diff patch (`git diff --no-index -U1`) between
 * `prevText` and `nextText` and verifies round-trip patch application (`git apply --check`).
 */
function computeVerifiedUnifiedDiff(prevText, nextText, tmpDir, label) {
  const prevName = `${label}.prev`;
  const nextName = `${label}.next`;
  const patchName = `${label}.patch`;
  const outName = `${label}.applied`;
  const normPrev = prevText.endsWith('\n') ? prevText : `${prevText}\n`;
  const normNext = nextText.endsWith('\n') ? nextText : `${nextText}\n`;
  fs.writeFileSync(path.join(tmpDir, prevName), normPrev, 'utf8');
  fs.writeFileSync(path.join(tmpDir, nextName), normNext, 'utf8');
  let diffOut = '';
  try {
    diffOut = execFileSync('git', ['diff', '--no-index', '-U1', '--', prevName, nextName], {
      cwd: tmpDir,
      encoding: 'utf8',
    });
  } catch (err) {
    if (err && typeof err.stdout === 'string') {
      diffOut = err.stdout;
    } else {
      throw err;
    }
  }
  const cleaned = diffOut
    .split('\n')
    .filter((ln) => !ln.startsWith('diff --git ') && !ln.startsWith('index '))
    .map((ln) => {
      if (ln.startsWith('--- ')) return `--- ${prevName}`;
      if (ln.startsWith('+++ ')) return `+++ ${nextName}`;
      return ln;
    })
    .join('\n')
    .trim();

  const finalPatch = `${cleaned}\n`;
  fs.writeFileSync(path.join(tmpDir, patchName), finalPatch, 'utf8');
  execFileSync('patch', ['-u', '-s', '-o', outName, prevName, patchName], {
    cwd: tmpDir,
    stdio: 'pipe',
  });
  const reconstructed = fs.readFileSync(path.join(tmpDir, outName), 'utf8');
  if (reconstructed !== normNext) {
    throw new Error(`Unified diff round-trip mismatch on ${label}`);
  }
  // Canonicalize 2-line header filename for fair token counting
  return finalPatch
    .replace(`--- ${prevName}`, '--- a/diagram')
    .replace(`+++ ${nextName}`, '+++ b/diagram');
}

/**
 * Computes BOTH translation-aligned (mean-shift aligned) and unaligned Euclidean drift,
 * plus exact symmetric Eq. (6) Misue orthogonal partial-order survival (`cx === rx && cy === ry`).
 */
function computeMentalMapMetrics(refPosMap, prevPosMap, curPosMap, options = {}) {
  const commonRef = [...curPosMap.keys()].filter((id) => refPosMap.has(id));
  const commonPrev = [...curPosMap.keys()].filter((id) => prevPosMap.has(id));

  // Mean global translation vector from Turn 0 -> Turn k across surviving nodes
  let shiftRefX = 0;
  let shiftRefY = 0;
  if (commonRef.length > 0) {
    for (const id of commonRef) {
      const r = refPosMap.get(id);
      const c = curPosMap.get(id);
      shiftRefX += c.cx - r.cx;
      shiftRefY += c.cy - r.cy;
    }
    shiftRefX /= commonRef.length;
    shiftRefY /= commonRef.length;
  }

  let shiftPrevX = 0;
  let shiftPrevY = 0;
  if (commonPrev.length > 0) {
    for (const id of commonPrev) {
      const p = prevPosMap.get(id);
      const c = curPosMap.get(id);
      shiftPrevX += c.cx - p.cx;
      shiftPrevY += c.cy - p.cy;
    }
    shiftPrevX /= commonPrev.length;
    shiftPrevY /= commonPrev.length;
  }

  let sumUnalignedRef = 0;
  let maxUnalignedRef = 0;
  let sumAlignedRef = 0;
  let maxAlignedRef = 0;
  for (const id of commonRef) {
    const r = refPosMap.get(id);
    const c = curPosMap.get(id);
    const du = Math.hypot(c.cx - r.cx, c.cy - r.cy);
    const da = Math.hypot(c.cx - shiftRefX - r.cx, c.cy - shiftRefY - r.cy);
    sumUnalignedRef += du;
    if (du > maxUnalignedRef) maxUnalignedRef = du;
    sumAlignedRef += da;
    if (da > maxAlignedRef) maxAlignedRef = da;
  }

  let sumAlignedStep = 0;
  let sumUnalignedStep = 0;
  for (const id of commonPrev) {
    const p = prevPosMap.get(id);
    const c = curPosMap.get(id);
    sumUnalignedStep += Math.hypot(c.cx - p.cx, c.cy - p.cy);
    sumAlignedStep += Math.hypot(c.cx - shiftPrevX - p.cx, c.cy - shiftPrevY - p.cy);
  }

  // Exact symmetric Eq. (6) Misue orthogonal partial-order preservation (deadzone = 24 px)
  let totalPairs = 0;
  let preservedSymmetric = 0;
  const dz = 24;
  for (let i = 0; i < commonRef.length; i++) {
    for (let j = i + 1; j < commonRef.length; j++) {
      const rA = refPosMap.get(commonRef[i]);
      const rB = refPosMap.get(commonRef[j]);
      const cA = curPosMap.get(commonRef[i]);
      const cB = curPosMap.get(commonRef[j]);
      const rx = Math.abs(rA.cx - rB.cx) > dz ? Math.sign(rA.cx - rB.cx) : 0;
      const ry = Math.abs(rA.cy - rB.cy) > dz ? Math.sign(rA.cy - rB.cy) : 0;
      const cx = Math.abs(cA.cx - cB.cx) > dz ? Math.sign(cA.cx - cB.cx) : 0;
      const cy = Math.abs(cA.cy - cB.cy) > dz ? Math.sign(cA.cy - cB.cy) : 0;
      totalPairs++;
      if (cx === rx && cy === ry) preservedSymmetric++;
    }
  }

  return {
    byConstructionPinned: Boolean(options.byConstructionPinned),
    survivorCount: commonRef.length,
    globalShiftFromTurn0Px: { dx: +shiftRefX.toFixed(2), dy: +shiftRefY.toFixed(2) },
    alignedMeanFromTurn0Px: commonRef.length ? +(sumAlignedRef / commonRef.length).toFixed(2) : 0,
    alignedMaxFromTurn0Px: +maxAlignedRef.toFixed(2),
    alignedMeanStepPx: commonPrev.length ? +(sumAlignedStep / commonPrev.length).toFixed(2) : 0,
    unalignedMeanFromTurn0Px: commonRef.length ? +(sumUnalignedRef / commonRef.length).toFixed(2) : 0,
    unalignedMaxFromTurn0Px: +maxUnalignedRef.toFixed(2),
    unalignedMeanStepPx: commonPrev.length ? +(sumUnalignedStep / commonPrev.length).toFixed(2) : 0,
    orthogonalOrderSymmetricPct: totalPairs
      ? +((preservedSymmetric / totalPairs) * 100).toFixed(2)
      : 100,
  };
}

function getNaksaLeafPosMap(snapshot) {
  const m = new Map();
  for (const n of snapshot.diagramNodes) {
    if (n.shape === 'frame' || n.shape === 'swimlane') continue;
    m.set(n.id, { cx: n.x + n.w / 2, cy: n.y + n.h / 2, x: n.x, y: n.y, w: n.w, h: n.h });
  }
  return m;
}

async function runTimedTrialsAsync(warmup, repeats, fn) {
  for (let i = 0; i < warmup; i++) {
    await fn(true, i);
  }
  const timingsMs = [];
  let lastResult;
  for (let r = 0; r < repeats; r++) {
    const t0 = performance.now();
    lastResult = await fn(false, r);
    timingsMs.push(+(performance.now() - t0).toFixed(3));
  }
  return { timingsMs, lastResult };
}

console.log(
  `Starting deterministic Paper 2 benchmarks (seed=${SEED}, warmup=${WARMUP_RUNS}, repeats=${REPEAT_RUNS})...`,
);

const browser = await chromium.launch({ headless: true });
const browserVersion = browser.version();
const envManifest = collectEnvironmentManifest(browserVersion);
console.log('Environment:', JSON.stringify(envManifest));

const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
await page.setContent('<!DOCTYPE html><html><body><div id="m"></div><div id="d2"></div></body></html>');
await page.addScriptTag({ path: MERMAID_BUNDLE });
await page.evaluate(() => {
  window.mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    flowchart: { htmlLabels: false },
  });
});

async function renderMermaidOnce(mmdText, renderId) {
  const res = await page.evaluate(
    async ({ code, id }) => {
      const el = document.getElementById('m');
      const { svg } = await window.mermaid.render(`mmd_${id}`, code);
      el.innerHTML = svg;
      const svgEl = el.querySelector('svg');
      const vb = svgEl.viewBox.baseVal;
      const width = vb && vb.width ? vb.width : svgEl.getBoundingClientRect().width;
      const height = vb && vb.height ? vb.height : svgEl.getBoundingClientRect().height;
      const sRect = svgEl.getBoundingClientRect();
      const scaleX = sRect.width > 0 ? width / sRect.width : 1;
      const scaleY = sRect.height > 0 ? height / sRect.height : 1;

      const pos = {};
      for (const g of svgEl.querySelectorAll('g.node')) {
        const rawId = g.id || '';
        const m = rawId.match(/flowchart-(.+)-\d+$/);
        if (!m) continue;
        const nid = m[1];
        const r = g.getBoundingClientRect();
        pos[nid] = {
          cx: (r.left - sRect.left + r.width / 2) * scaleX,
          cy: (r.top - sRect.top + r.height / 2) * scaleY,
          w: r.width * scaleX,
          h: r.height * scaleY,
        };
      }
      return { width: Math.round(width), height: Math.round(height), pos };
    },
    { code: mmdText, id: renderId },
  );
  return { width: res.width, height: res.height, posMap: new Map(Object.entries(res.pos)) };
}

async function extractD2PositionsFromSvg(svgContent, expectedLeafIds) {
  const res = await page.evaluate(
    ({ svg, leafIds }) => {
      const el = document.getElementById('d2');
      el.innerHTML = svg;
      const svgEl = el.querySelector('svg');
      if (!svgEl) return {};
      const innerSvg = svgEl.querySelector('svg') || svgEl;
      const vb = innerSvg.viewBox && innerSvg.viewBox.baseVal;
      const sRect = innerSvg.getBoundingClientRect();
      const width = vb && vb.width ? vb.width : sRect.width;
      const height = vb && vb.height ? vb.height : sRect.height;
      const scaleX = sRect.width > 0 ? width / sRect.width : 1;
      const scaleY = sRect.height > 0 ? height / sRect.height : 1;

      const leafSet = new Set(leafIds);
      const pos = {};
      for (const g of innerSvg.querySelectorAll('g[class]')) {
        const clsList = (g.getAttribute('class') || '').split(/\s+/).filter(Boolean);
        for (const tok of clsList) {
          if (tok === 'shape' || tok === 'connection' || tok.length < 2) continue;
          let decoded = '';
          try {
            decoded = atob(tok);
          } catch {
            continue;
          }
          // Skip edge paths like "a -> b"
          if (!decoded || decoded.includes('->') || decoded.includes('--')) continue;
          const tailId = decoded.split('.').pop();
          const matchedId = leafSet.has(decoded) ? decoded : leafSet.has(tailId) ? tailId : null;
          if (matchedId && !pos[matchedId]) {
            const shapeEl = g.querySelector('.shape') || g;
            const r = shapeEl.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              pos[matchedId] = {
                cx: (r.left - sRect.left + r.width / 2) * scaleX,
                cy: (r.top - sRect.top + r.height / 2) * scaleY,
                w: r.width * scaleX,
                h: r.height * scaleY,
              };
            }
          }
        }
      }
      return pos;
    },
    { svg: svgContent, leafIds: expectedLeafIds },
  );
  return new Map(Object.entries(res));
}

function runD2CliOnce(d2Code, layoutEngine, tmpDir, tag) {
  const inFile = path.join(tmpDir, `${tag}.d2`);
  const outFile = path.join(tmpDir, `${tag}.${layoutEngine}.svg`);
  fs.writeFileSync(inFile, d2Code, 'utf8');
  const t0 = performance.now();
  execFileSync(D2_INFO.bin, [`--layout=${layoutEngine}`, inFile, outFile], { stdio: 'pipe' });
  const elapsed = +(performance.now() - t0).toFixed(3);
  const svg = fs.readFileSync(outFile, 'utf8');
  return { elapsed, svg };
}

// ---------------------------------------------------------------------------
// Workspace Sandbox & Turn-0 Setup (via actual MCP executeTool)
// ---------------------------------------------------------------------------
const workTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-p2-det-'));
const sandbox = new WorkspaceSandbox(workTmp);

const baseModel = buildBase30Model();
const projected0 = projectModelToBoard(baseModel);
const opt0 = await optimizeLayout(projected0, { algorithm: 'auto', direction: 'LR' });

const initialDoc = {
  schema: 2,
  meta: {
    title: 'Global Commerce & Payments Mesh',
    theme: 'light',
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    hlc: '1798600000000:00000:naksa-mcp',
    deviceId: 'naksa-mcp',
  },
  snapshot: opt0.snapshot,
  model: baseModel,
  activeViewId: 'v_main',
};

const boardFileAbs = path.join(workTmp, 'commerce.naksa');
fs.writeFileSync(boardFileAbs, serializeNaksaFile(initialDoc), 'utf8');

// Measure exact MCP Protocol Schemas & Turn-0 Create / Read Payloads via real executeTool
const createNodesArg = opt0.snapshot.diagramNodes
  .filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane')
  .map((n) => ({
    id: n.id,
    label: n.label,
    shape: n.shape,
    ...(n.subtitle ? { subtitle: n.subtitle } : {}),
  }));
const createEdgesArg = opt0.snapshot.connectors.map((c) => ({
  from: c.fromId,
  to: c.toId,
  ...(c.label ? { label: c.label } : {}),
  ...(c.dash && c.dash !== 'solid' ? { dash: c.dash } : {}),
}));
const turn0CreateArgs = {
  path: 'turn0_created.naksa',
  title: 'Global Commerce & Payments Mesh',
  nodes: createNodesArg,
  edges: createEdgesArg,
  direction: 'LR',
};
const turn0CreateRes = await executeTool('naksa_diagram_create', turn0CreateArgs, sandbox);
const turn0ReadRes = await executeTool('naksa_diagram_read', { path: 'commerce.naksa' }, sandbox);

const mcpProtocolPayloads = {
  toolCount: TOOL_DEFINITIONS.length,
  toolDefinitionsJson: JSON.stringify(TOOL_DEFINITIONS),
  turn0CreateRequestJson: JSON.stringify({
    name: 'naksa_diagram_create',
    arguments: turn0CreateArgs,
  }),
  turn0CreateResponseJson: turn0CreateRes.content[0].text,
  turn0ReadResponseJson: turn0ReadRes.content[0].text,
};

// Export Turn-0 across all 8 codecs + Raw SVG
const formatPayloads = {};
for (const fmt of ['mermaid', 'd2', 'plantuml', 'structurizr', 'dot', 'excalidraw', 'drawio', 'naksa']) {
  if (fmt === 'mermaid') {
    formatPayloads[fmt] = snapshotToStructuredMermaid(initialDoc.snapshot);
  } else if (fmt === 'naksa') {
    formatPayloads[fmt] = serializeNaksaFile(initialDoc);
  } else {
    formatPayloads[fmt] = exportDiagram(initialDoc, fmt);
  }
}
formatPayloads.raw_svg = renderBoardToSvg(initialDoc.snapshot, { theme: 'light' });

// Turn-0 reference positions for all layout engines
const leafIds0 = [...getNaksaLeafPosMap(initialDoc.snapshot).keys()];
const naksaRefPos = getNaksaLeafPosMap(initialDoc.snapshot);
let naksaPrevPos = naksaRefPos;

let elkInteractiveDoc = parseNaksaFile(serializeNaksaFile(initialDoc));
const elkInteractiveRefPos = getNaksaLeafPosMap(elkInteractiveDoc.snapshot);
let elkInteractivePrevPos = elkInteractiveRefPos;

let prevMermaidText = formatPayloads.mermaid;
const mmd0 = await renderMermaidOnce(prevMermaidText, 'turn0');
const mmdRefPos = mmd0.posMap;
let mmdPrevPos = mmdRefPos;

let prevD2Text = formatPayloads.d2;
const d2Dagre0 = runD2CliOnce(prevD2Text, 'dagre', workTmp, 'turn0');
const d2DagreRefPos = await extractD2PositionsFromSvg(d2Dagre0.svg, leafIds0);
let d2DagrePrevPos = d2DagreRefPos;

const d2Elk0 = runD2CliOnce(prevD2Text, 'elk', workTmp, 'turn0');
const d2ElkRefPos = await extractD2PositionsFromSvg(d2Elk0.svg, leafIds0);
let d2ElkPrevPos = d2ElkRefPos;

let elkUnpinnedPrevPos = naksaRefPos;

// ---------------------------------------------------------------------------
// Experiment A & B: 12-Turn Co-Editing (Real executeTool + Diffs + Real D2 CLI + Repeats)
// ---------------------------------------------------------------------------
console.log('Running Experiment A & B (12 turns x 15 repeats across Naksa MCP, ELK, Mermaid, D2)...');
const multiTurnRows = [];
let runningDoc = parseNaksaFile(serializeNaksaFile(initialDoc));

for (const spec of TURN_SPECS_12) {
  const preTurnSerialized = serializeNaksaFile(runningDoc);
  const turnFileRel = `turn_${spec.turn}.naksa`;
  const turnFileAbs = path.join(workTmp, turnFileRel);

  // 1. Real MCP executeTool('naksa_diagram_edit') in compact mode (N=15 repeats from identical pre-turn file)
  const compactTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
    fs.writeFileSync(turnFileAbs, preTurnSerialized, 'utf8');
    return executeTool(
      'naksa_diagram_edit',
      { path: turnFileRel, ops: spec.ops, responseMode: 'compact' },
      sandbox,
    );
  });

  // 2. Real MCP executeTool('naksa_diagram_edit') in critique mode (N=15 repeats)
  const critiqueTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
    fs.writeFileSync(turnFileAbs, preTurnSerialized, 'utf8');
    return executeTool(
      'naksa_diagram_edit',
      { path: turnFileRel, ops: spec.ops, responseMode: 'critique' },
      sandbox,
    );
  });

  // Summary mode once for exact token measurement
  fs.writeFileSync(turnFileAbs, preTurnSerialized, 'utf8');
  const summaryRes = await executeTool(
    'naksa_diagram_edit',
    { path: turnFileRel, ops: spec.ops, responseMode: 'summary' },
    sandbox,
  );

  // Advance canonical runningDoc from actual saved MCP board file
  runningDoc = parseNaksaFile(fs.readFileSync(turnFileAbs, 'utf8'));

  // 3. Naksa SVG rendering timing (N=15 repeats)
  const svgTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
    renderBoardToSvg(runningDoc.snapshot, { theme: 'light' }),
  );
  const svgOut = svgTrials.lastResult;

  // 4. Position-Preserving Baseline: ELK Semi-Interactive (`interactive: true`)
  const preInteractiveDoc = applyBoardOps(elkInteractiveDoc, spec.ops, {
    preserveExistingPositions: true,
  });
  const elkInteractiveTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
    layoutWithElk(preInteractiveDoc.snapshot, { direction: 'LR', interactive: true }),
  );
  elkInteractiveDoc = { ...preInteractiveDoc, snapshot: elkInteractiveTrials.lastResult };

  // 5. Unpinned ELK Layered from scratch
  const elkUnpinnedTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
    optimizeLayout(runningDoc.snapshot, { algorithm: 'elk', direction: 'LR' }),
  );

  // 6. Mermaid v11.17.2 in headless Chromium + exact verified unified diff
  const mmdCode = snapshotToStructuredMermaid(runningDoc.snapshot);
  const mermaidUnifiedPatch = computeVerifiedUnifiedDiff(
    prevMermaidText,
    mmdCode,
    workTmp,
    `mmd_t${spec.turn}`,
  );
  prevMermaidText = mmdCode;

  let mmdCounter = 0;
  const mmdTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
    renderMermaidOnce(mmdCode, `t${spec.turn}_${mmdCounter++}`),
  );

  // 7. Real D2 v0.12.1 CLI (`--layout=dagre` & `--layout=elk`) + exact verified unified diff
  const d2Code = exportDiagram(runningDoc, 'd2');
  const d2UnifiedPatch = computeVerifiedUnifiedDiff(
    prevD2Text,
    d2Code,
    workTmp,
    `d2_t${spec.turn}`,
  );
  prevD2Text = d2Code;

  const d2DagreTimings = [];
  let lastD2DagreSvg = '';
  for (let i = 0; i < WARMUP_RUNS + REPEAT_RUNS; i++) {
    const r = runD2CliOnce(d2Code, 'dagre', workTmp, `t${spec.turn}_r${i}`);
    if (i >= WARMUP_RUNS) d2DagreTimings.push(r.elapsed);
    lastD2DagreSvg = r.svg;
  }

  const d2ElkTimings = [];
  let lastD2ElkSvg = '';
  for (let i = 0; i < WARMUP_RUNS + REPEAT_RUNS; i++) {
    const r = runD2CliOnce(d2Code, 'elk', workTmp, `t${spec.turn}_elk_r${i}`);
    if (i >= WARMUP_RUNS) d2ElkTimings.push(r.elapsed);
    lastD2ElkSvg = r.svg;
  }

  const curLeafPos = getNaksaLeafPosMap(runningDoc.snapshot);
  const curLeafIds = [...curLeafPos.keys()];
  const d2DagrePos = await extractD2PositionsFromSvg(lastD2DagreSvg, curLeafIds);
  const d2ElkPos = await extractD2PositionsFromSvg(lastD2ElkSvg, curLeafIds);
  const elkInteractivePos = getNaksaLeafPosMap(elkInteractiveDoc.snapshot);
  const elkUnpinnedPos = getNaksaLeafPosMap(elkUnpinnedTrials.lastResult.snapshot);
  const mmdPos = mmdTrials.lastResult.posMap;

  const naksaMM = computeMentalMapMetrics(naksaRefPos, naksaPrevPos, curLeafPos, {
    byConstructionPinned: true,
  });
  naksaPrevPos = curLeafPos;

  const elkInteractiveMM = computeMentalMapMetrics(
    elkInteractiveRefPos,
    elkInteractivePrevPos,
    elkInteractivePos,
  );
  elkInteractivePrevPos = elkInteractivePos;

  const elkUnpinnedMM = computeMentalMapMetrics(naksaRefPos, elkUnpinnedPrevPos, elkUnpinnedPos);
  elkUnpinnedPrevPos = elkUnpinnedPos;

  const mmdMM = computeMentalMapMetrics(mmdRefPos, mmdPrevPos, mmdPos);
  mmdPrevPos = mmdPos;

  const d2DagreMM = computeMentalMapMetrics(d2DagreRefPos, d2DagrePrevPos, d2DagrePos);
  d2DagrePrevPos = d2DagrePos;

  const d2ElkMM = computeMentalMapMetrics(d2ElkRefPos, d2ElkPrevPos, d2ElkPos);
  d2ElkPrevPos = d2ElkPos;

  const excalidrawJson = exportDiagram(runningDoc, 'excalidraw');
  const layoutQuality = scoreDiagramLayout(runningDoc.snapshot);

  multiTurnRows.push({
    turn: spec.turn,
    desc: spec.desc,
    leafNodes: curLeafIds.length,
    edges: runningDoc.snapshot.connectors.length,
    mermaidCanvas: `${mmdTrials.lastResult.width}x${mmdTrials.lastResult.height}`,
    d2MatchedNodes: { dagre: d2DagrePos.size, elk: d2ElkPos.size },
    naksaLayoutQuality: layoutQuality,
    timingsMs: {
      naksa_edit_compact_ms: compactTrials.timingsMs,
      naksa_edit_critique_ms: critiqueTrials.timingsMs,
      naksa_svg_render_ms: svgTrials.timingsMs,
      elk_interactive_ms: elkInteractiveTrials.timingsMs,
      elk_unpinned_ms: elkUnpinnedTrials.timingsMs,
      mermaid_chromium_ms: mmdTrials.timingsMs,
      d2_dagre_cli_ms: d2DagreTimings,
      d2_elk_cli_ms: d2ElkTimings,
    },
    mentalMap: {
      naksaPinned: naksaMM,
      elkInteractive: elkInteractiveMM,
      elkUnpinned: elkUnpinnedMM,
      mermaid: mmdMM,
      d2Dagre: d2DagreMM,
      d2Elk: d2ElkMM,
    },
    payloads: {
      mcpEditRequestJson: JSON.stringify({
        name: 'naksa_diagram_edit',
        arguments: { path: 'commerce.naksa', ops: spec.ops },
      }),
      mcpEditCompactResponseJson: compactTrials.lastResult.content[0].text,
      mcpEditCritiqueResponseJson: critiqueTrials.lastResult.content[0].text,
      mcpEditSummaryResponseJson: summaryRes.content[0].text,
      mermaidUnifiedPatch,
      d2UnifiedPatch,
      mermaidCode: mmdCode,
      d2Code,
      excalidrawJson,
      rawSvg: svgOut,
    },
  });
}

// ---------------------------------------------------------------------------
// Experiment C: Multi-Solver Comparison Across 5 Topologies (N=15 Repeats) & Quotient LOD
// ---------------------------------------------------------------------------
console.log('Running Experiment C: Multi-solver comparison & Quotient LOD (N=15 repeats)...');
const tournamentTopologies = [
  { id: 'commerce_30', name: '30-Svc Commerce (5 VPCs)', snapshot: projected0 },
  { id: 'star_hub_24', name: '24-Node Star Event Hub', snapshot: buildSyntheticTopology('star_hub_24') },
  { id: 'cyclic_mesh_28', name: '28-Node Cyclic Microservices', snapshot: buildSyntheticTopology('cyclic_mesh_28') },
  { id: 'fintech_40', name: '40-Node Multi-VPC FinTech', snapshot: buildSyntheticTopology('fintech_40') },
  { id: 'platform_60', name: '60-Node Enterprise Platform', snapshot: buildSyntheticTopology('platform_60') },
];

const tournamentResults = [];
for (const topo of tournamentTopologies) {
  const leafCnt = topo.snapshot.diagramNodes.filter(
    (n) => n.shape !== 'frame' && n.shape !== 'swimlane',
  ).length;
  const row = {
    id: topo.id,
    name: topo.name,
    nodes: leafCnt,
    edges: topo.snapshot.connectors.length,
  };
  for (const alg of ['sugiyama', 'elk', 'radial', 'grid', 'auto']) {
    const trials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
      optimizeLayout(topo.snapshot, { algorithm: alg, direction: 'LR' }),
    );
    const res = trials.lastResult;
    const key = alg === 'auto' ? 'portfolioAuto' : alg;
    row[key] = {
      ...(alg === 'auto' ? { winner: res.engineUsed } : {}),
      score: res.score.overallScore,
      overlaps: res.score.nodeOverlaps,
      labelOverlaps: res.score.labelOverlaps,
      crossings: res.score.edgeCrossings,
      meanBends: res.score.meanBends,
      compactness: res.score.compactness,
      timingsMs: trials.timingsMs,
    };
  }
  tournamentResults.push(row);
}

const lodL3Trials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
  const s = projectSnapshotAtLod(opt0.snapshot, { level: 'L3', direction: 'LR' });
  return { snap: s, score: scoreDiagramLayout(s) };
});
const lodL2Trials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
  const s = projectSnapshotAtLod(opt0.snapshot, {
    level: 'L2',
    collapsedBoundaryIds: ['b_async', 'b_data'],
    direction: 'LR',
  });
  return { snap: s, score: scoreDiagramLayout(s) };
});
const lodL1Trials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
  const s = projectSnapshotAtLod(opt0.snapshot, { level: 'L1', direction: 'LR' });
  return { snap: s, score: scoreDiagramLayout(s) };
});

const fmtLod = (trials) => ({
  visibleNodes: trials.lastResult.snap.diagramNodes.filter(
    (n) => n.shape !== 'frame' && n.shape !== 'swimlane',
  ).length,
  edges: trials.lastResult.snap.connectors.length,
  crossings: trials.lastResult.score.edgeCrossings,
  nodeOverlaps: trials.lastResult.score.nodeOverlaps,
  labelOverlaps: trials.lastResult.score.labelOverlaps,
  score: trials.lastResult.score.overallScore,
  timingsMs: trials.timingsMs,
});

const lodResults = {
  L3_FullLeaves: fmtLod(lodL3Trials),
  L2_PartialFold: fmtLod(lodL2Trials),
  L1_MacroQuotient: fmtLod(lodL1Trials),
};

// ---------------------------------------------------------------------------
// Experiment D: Balanced 36-Case Defect & Negative-Control Suite (via MCP executeTool)
// ---------------------------------------------------------------------------
console.log('Running Experiment D: 36-case balanced defect & negative-control suite...');
const defectCases = buildBalancedDefectCases(baseModel, opt0.snapshot);
const defectResults = [];

for (const c of defectCases) {
  const caseDoc = {
    schema: 2,
    meta: {
      title: `Case ${c.id}`,
      theme: 'light',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
    snapshot: c.snapshot,
    model: c.model,
  };
  const caseRel = `case_${c.id}.naksa`;
  fs.writeFileSync(path.join(workTmp, caseRel), serializeNaksaFile(caseDoc), 'utf8');

  if (c.kind === 'lint') {
    const trials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
      executeTool('naksa_diagram_critique', { path: caseRel }, sandbox),
    );
    const mcpText = trials.lastResult.content[0].text;
    const parsed = JSON.parse(mcpText);
    const issues = parsed.issues ?? [];
    const predictedPositive = issues.some((i) => i.id === c.ruleId);
    const otherWarningCount = issues.filter((i) => i.id !== c.ruleId).length;
    defectResults.push({
      id: c.id,
      category: c.category,
      ruleId: c.ruleId,
      expectedPositive: c.expectedPositive,
      predictedPositive,
      otherWarningCount,
      otherIssueIds: [...new Set(issues.filter((i) => i.id !== c.ruleId).map((i) => i.id))],
      timingsMs: trials.timingsMs,
      mcpResponseJson: mcpText,
    });
  } else {
    const trials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
      executeTool(
        'naksa_diagram_simulate',
        { path: caseRel, failedNodeId: c.targetNodeId },
        sandbox,
      ),
    );
    const mcpText = trials.lastResult.content[0].text;
    const parsed = JSON.parse(mcpText);
    const sim = parsed.outageSimulation;
    defectResults.push({
      id: c.id,
      category: c.category,
      ruleId: c.ruleId,
      targetNodeId: c.targetNodeId,
      expectedPositive: c.expectedPositive,
      predictedPositive: Boolean(sim?.isSpof),
      otherWarningCount: 0,
      detail: {
        isSpof: sim?.isSpof,
        hardFailed: sim?.hardFailedNodeIds?.length ?? 0,
        asyncDegraded: sim?.degradedAsyncNodeIds?.length ?? 0,
        resilienceScorePct: sim?.resilienceScorePct,
      },
      timingsMs: trials.timingsMs,
      mcpResponseJson: mcpText,
    });
  }
}

// ---------------------------------------------------------------------------
// Experiment E: Polyglot Repo Drift & Layout-Preserving MCP Auto-Patching (N=15 Repeats)
// ---------------------------------------------------------------------------
console.log('Running Experiment E: Polyglot repo ingestion & layout-preserving MCP drift patch...');
const repoDir = path.join(workTmp, 'polyglot_repo');
fs.mkdirSync(path.join(repoDir, 'k8s'), { recursive: true });
fs.mkdirSync(path.join(repoDir, 'infra'), { recursive: true });

for (const [relFile, content] of Object.entries(POLYGLOT_REPO_FIXTURES.v1)) {
  fs.writeFileSync(path.join(repoDir, relFile), content, 'utf8');
}

const ingestTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () =>
  ingestWorkspace(repoDir),
);
const ingV1 = ingestTrials.lastResult;
let repoDoc0 = ingestedToNaksaFile(ingV1, { title: 'Polyglot Repo Architecture' });
const repoOpt0 = await optimizeLayout(repoDoc0.snapshot, { algorithm: 'auto', direction: 'LR' });
repoDoc0 = { ...repoDoc0, snapshot: repoOpt0.snapshot };
const repoDoc0Serialized = serializeNaksaFile(repoDoc0);
const repoInitPos = getNaksaLeafPosMap(repoDoc0.snapshot);

// Evolve repo to v2
fs.writeFileSync(
  path.join(repoDir, 'docker-compose.yml'),
  POLYGLOT_REPO_FIXTURES.v2DockerCompose,
  'utf8',
);

const driftDetectTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
  const ing2 = ingestWorkspace(repoDir);
  return detectDrift(repoDoc0.snapshot.diagramNodes, repoDoc0.snapshot.connectors, ing2);
});
const driftBefore = driftDetectTrials.lastResult;

// Apply via actual MCP `naksa_drift_check` (`autoApply: true, preserveLayout: true`) with ZERO manual coordinate hacks!
const repoBoardRel = 'polyglot_curated.naksa';
const patchTrials = await runTimedTrialsAsync(WARMUP_RUNS, REPEAT_RUNS, async () => {
  fs.writeFileSync(path.join(workTmp, repoBoardRel), repoDoc0Serialized, 'utf8');
  return executeTool(
    'naksa_drift_check',
    { path: repoBoardRel, subpath: 'polyglot_repo', autoApply: true, preserveLayout: true },
    sandbox,
  );
});

const patchedRepoDoc = parseNaksaFile(fs.readFileSync(path.join(workTmp, repoBoardRel), 'utf8'));
const ingV2Check = ingestWorkspace(repoDir);
const driftAfter = detectDrift(
  patchedRepoDoc.snapshot.diagramNodes,
  patchedRepoDoc.snapshot.connectors,
  ingV2Check,
);
const patchedScore = scoreDiagramLayout(patchedRepoDoc.snapshot);
const survivorMM = computeMentalMapMetrics(
  repoInitPos,
  repoInitPos,
  getNaksaLeafPosMap(patchedRepoDoc.snapshot),
  { byConstructionPinned: true },
);

const driftExperiment = {
  v1Elements: ingV1.elements.filter((e) => e.kind !== 'boundary').length,
  v1Relationships: ingV1.relationships.length,
  driftScoreBeforePct: driftBefore.driftScore,
  addedElementsDetected: driftBefore.addedElements.map((e) => e.name),
  removedElementsDetected: driftBefore.removedElements.map((e) => e.label || e.name || e.id),
  addedEdgesDetected: driftBefore.addedRelationships.length,
  removedEdgesDetected: driftBefore.removedRelationships.length,
  suggestedOpsCount: driftBefore.suggestedOps.length,
  suggestedOpsPayload: JSON.stringify(driftBefore.suggestedOps),
  mcpDriftResponseJson: patchTrials.lastResult.content[0].text,
  driftScoreAfterPct: driftAfter.driftScore,
  patchedNodeOverlaps: patchedScore.nodeOverlaps,
  patchedLabelOverlaps: patchedScore.labelOverlaps,
  survivorMentalMap: survivorMM,
  ingestV1TimingsMs: ingestTrials.timingsMs,
  driftDetectTimingsMs: driftDetectTrials.timingsMs,
  patchApplyPreserveTimingsMs: patchTrials.timingsMs,
};

// ---------------------------------------------------------------------------
// Experiment F: 24-Step Unpositioned Sequential Insertion Stress Test (30 -> 54 Leaves)
// ---------------------------------------------------------------------------
function countParentContainmentViolations(snapshot) {
  const byId = new Map(snapshot.diagramNodes.map((n) => [n.id, n]));
  let violations = 0;
  for (const n of snapshot.diagramNodes) {
    if (!n.parentId || n.shape === 'frame' || n.shape === 'swimlane') continue;
    const p = byId.get(n.parentId);
    if (!p || (p.shape !== 'frame' && p.shape !== 'swimlane')) continue;
    const inside =
      n.x >= p.x - 2 &&
      n.y >= p.y - 2 &&
      n.x + n.w <= p.x + p.w + 2 &&
      n.y + n.h <= p.y + p.h + 2;
    if (!inside) violations++;
  }
  return violations;
}

console.log('Running Experiment F: 24-step unpositioned sequential insertion stress test...');
const stressSteps = buildInsertionStressSequence(SEED, 24);
const insertionStressResults = [];
let stressIncDoc = parseNaksaFile(serializeNaksaFile(initialDoc));
let stressInteractiveDoc = parseNaksaFile(serializeNaksaFile(initialDoc));

for (const st of stressSteps) {
  stressIncDoc = applyBoardOps(stressIncDoc, st.ops, { preserveExistingPositions: true });
  const incScore = scoreDiagramLayout(stressIncDoc.snapshot);
  const incContainmentViolations = countParentContainmentViolations(stressIncDoc.snapshot);

  const preInt = applyBoardOps(stressInteractiveDoc, st.ops, { preserveExistingPositions: true });
  const intSnap = await layoutWithElk(preInt.snapshot, { direction: 'LR', interactive: true });
  stressInteractiveDoc = { ...preInt, snapshot: intSnap };
  const intScore = scoreDiagramLayout(intSnap);
  const intMM = computeMentalMapMetrics(naksaRefPos, naksaRefPos, getNaksaLeafPosMap(intSnap));
  const intContainmentViolations = countParentContainmentViolations(intSnap);

  const fullOpt = await optimizeLayout(stressIncDoc.snapshot, { algorithm: 'auto', direction: 'LR' });
  const fullMM = computeMentalMapMetrics(
    naksaRefPos,
    naksaRefPos,
    getNaksaLeafPosMap(fullOpt.snapshot),
  );
  const fullContainmentViolations = countParentContainmentViolations(fullOpt.snapshot);

  insertionStressResults.push({
    step: st.step,
    leafNodes: getNaksaLeafPosMap(stressIncDoc.snapshot).size,
    edges: stressIncDoc.snapshot.connectors.length,
    incrementalPinned: {
      nodeOverlaps: incScore.nodeOverlaps,
      containmentViolations: incContainmentViolations,
      labelOverlaps: incScore.labelOverlaps,
      crossings: incScore.edgeCrossings,
      aspectRatio: incScore.aspectRatio,
      score: incScore.overallScore,
      alignedDriftPx: 0,
    },
    elkInteractive: {
      nodeOverlaps: intScore.nodeOverlaps,
      containmentViolations: intContainmentViolations,
      labelOverlaps: intScore.labelOverlaps,
      crossings: intScore.edgeCrossings,
      aspectRatio: intScore.aspectRatio,
      score: intScore.overallScore,
      alignedDriftPx: intMM.alignedMeanFromTurn0Px,
      orderPct: intMM.orthogonalOrderSymmetricPct,
    },
    fullOptimizeAuto: {
      winner: fullOpt.engineUsed,
      nodeOverlaps: fullOpt.score.nodeOverlaps,
      containmentViolations: fullContainmentViolations,
      labelOverlaps: fullOpt.score.labelOverlaps,
      crossings: fullOpt.score.edgeCrossings,
      aspectRatio: fullOpt.score.aspectRatio,
      score: fullOpt.score.overallScore,
      alignedDriftPx: fullMM.alignedMeanFromTurn0Px,
      orderPct: fullMM.orthogonalOrderSymmetricPct,
    },
  });
}

await browser.close();
fs.rmSync(workTmp, { recursive: true, force: true });

const rawLog = {
  generatedAt: new Date().toISOString(),
  environment: envManifest,
  mcpProtocolPayloads,
  formatPayloads,
  multiTurnRows,
  tournamentResults,
  lodResults,
  defectResults,
  driftExperiment,
  insertionStressResults,
};

const outRawPath = path.join(RESULTS_DIR, 'raw_deterministic_runs.json');
fs.writeFileSync(outRawPath, `${JSON.stringify(rawLog, null, 2)}\n`, 'utf8');
console.log('Saved raw deterministic benchmark log to', outRawPath);

// v2.2.0 head-to-head geometry benchmark: Naksa vs Mermaid vs D2 on the SAME graph.
//
// Graph source: Naksa's own ingest (ingestWorkspace) on pinned OSS repositories.
// The identical node/edge set is then laid out by:
//   - naksa_wires   : optimizeLayout(auto, direction auto), every edge drawn
//   - naksa_badges  : foldCrossCuttingBackplane + optimizeLayout (edges folded into badges;
//                     NOT the same drawn graph, reported separately and never compared as a win)
//   - mermaid       : Mermaid 11 (Dagre) via Playwright Chromium
//   - d2_dagre/elk  : D2 CLI
// All engines are audited by the same Chromium SVG geometry predicates (svg_audit.mjs).
//
// Usage: node run_v22_oss_geometry.mjs [--repeats 5] [--out results/v22/raw_oss_geometry.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEVTOOLS = path.resolve(HERE, '../../..');
const args = process.argv.slice(2);
const argVal = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const REPEATS = Number(argVal('--repeats', '5'));
const OUT = path.resolve(argVal('--out', path.join(HERE, '../results/v22/raw_oss_geometry.json')));
const RENDER_DIR = path.resolve(argVal('--render-dir', path.join(HERE, '../results/v22/renders')));
const CACHE = process.env.NAKSA_OSS_CACHE || path.join(HERE, '.oss_cache');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.mkdirSync(RENDER_DIR, { recursive: true });

const imp = (p) => import(pathToFileURL(path.join(DEVTOOLS, p)).href);
const engine = await imp('packages/engine/dist/index.js');
const codecs = await imp('packages/codecs/dist/index.js');
const ingest = await imp('packages/ingest/dist/index.js');
const { chromium } = await import(
  pathToFileURL(path.join(DEVTOOLS, 'node_modules/playwright/index.mjs')).href
);
const { snapshotToMermaid } = await import('./common_codecs.mjs');
const { auditRenderedSvgInPage } = await import('./svg_audit.mjs');

const repos = JSON.parse(fs.readFileSync(path.join(HERE, 'repos.json'), 'utf8'));
const targets = Object.entries(repos).map(([id, r]) => ({
  id,
  ...r,
  dir: path.join(CACHE, r.checkout || id, r.subdir || ''),
}));
// Self-hosted single-package target (this repository's engine package), identified by content hash.
const selfDir = path.join(DEVTOOLS, 'packages/engine');
targets.push({
  id: 'naksa_engine',
  name: '@naksa/engine (single package, self)',
  url: 'self',
  sha: contentHash(path.join(selfDir, 'src')),
  granularity: 'module',
  subdir: '',
  dir: selfDir,
});

function contentHash(dir) {
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        h.update(path.relative(dir, p));
        h.update(fs.readFileSync(p));
      }
    }
  };
  walk(dir);
  return `sha256:${h.digest('hex').slice(0, 16)}`;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const stats = (xs) => ({
  median: Number(median(xs).toFixed(1)),
  min: Number(Math.min(...xs).toFixed(1)),
  max: Number(Math.max(...xs).toFixed(1)),
  n: xs.length,
});
const wpCoverage = (snap) => {
  const cs = snap.connectors ?? [];
  const kept = cs.filter((c) => Array.isArray(c.waypoints) && c.waypoints.length >= 2).length;
  return { kept, total: cs.length };
};

const browser = await chromium.launch({ headless: true });
const chromiumVersion = browser.version();
const page = await browser.newPage({ viewport: { width: 2400, height: 1600 } });
await page.setContent(
  '<!DOCTYPE html><html><body style="margin:0;background:#fff"><div id="mmd"></div><div id="audit"></div></body></html>',
);
await page.addScriptTag({ path: path.join(DEVTOOLS, 'node_modules/mermaid/dist/mermaid.min.js') });
await page.evaluate(() => {
  window.mermaid.initialize({ startOnLoad: false, securityLevel: 'loose', flowchart: { htmlLabels: false } });
});
const mermaidVersion = JSON.parse(
  fs.readFileSync(path.join(DEVTOOLS, 'node_modules/mermaid/package.json'), 'utf8'),
).version;
const d2Version = execFileSync('d2', ['--version']).toString().trim();

const rows = [];
for (const t of targets) {
  if (!fs.existsSync(t.dir)) {
    throw new Error(`Missing ${t.dir}; run fetch_repos.sh first`);
  }
  const ing = ingest.ingestWorkspace(t.dir, { granularity: t.granularity });
  const doc = ingest.ingestedToNaksaFile(ing, { title: t.name, view: 'container' });
  const leaves = doc.snapshot.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
  const frames = doc.snapshot.diagramNodes.filter((n) => n.shape === 'frame' || n.shape === 'swimlane');
  const row = {
    repoId: t.id,
    repoName: t.name,
    pin: { url: t.url, sha: t.sha },
    granularity: t.granularity,
    leafNodes: leaves.length,
    boundaryFrames: frames.length,
    edges: doc.snapshot.connectors.length,
    engines: {},
  };

  // --- Naksa wires ---
  const nTimes = [];
  let optW;
  for (let r = -1; r < REPEATS; r++) {
    const t0 = performance.now();
    optW = await engine.optimizeLayout(doc.snapshot, { algorithm: 'auto', direction: 'auto' });
    const ms = performance.now() - t0;
    if (r >= 0) nTimes.push(ms);
  }
  const svgW = engine.renderBoardToSvg(optW.snapshot, { theme: 'light' });
  fs.writeFileSync(path.join(RENDER_DIR, `${t.id}_naksa_wires.svg`), svgW);
  fs.writeFileSync(
    path.join(RENDER_DIR, `${t.id}_naksa_wires.png`),
    await engine.renderBoardToPng(optW.snapshot, { theme: 'light', scale: 2 }),
  );
  row.engines.naksa_wires = {
    winner: optW.engineUsed,
    layoutMs: stats(nTimes),
    internalScore: engine.scoreDiagramLayout(optW.snapshot),
    waypointCoverage: wpCoverage(optW.snapshot),
    edgesDrawn: optW.snapshot.connectors.length,
    svgAudit: await auditRenderedSvgInPage(page, svgW, 'naksa'),
  };

  // --- Naksa badges (different drawn graph) ---
  const folded = engine.foldCrossCuttingBackplane(doc.snapshot);
  if (folded.foldedSinks.length > 0) {
    const bTimes = [];
    let optB;
    for (let r = -1; r < REPEATS; r++) {
      const t0 = performance.now();
      optB = await engine.optimizeLayout(folded.snapshot, { algorithm: 'auto', direction: 'auto' });
      const ms = performance.now() - t0;
      if (r >= 0) bTimes.push(ms);
    }
    const svgB = engine.renderBoardToSvg(optB.snapshot, { theme: 'light' });
    fs.writeFileSync(path.join(RENDER_DIR, `${t.id}_naksa_badges.svg`), svgB);
    fs.writeFileSync(
      path.join(RENDER_DIR, `${t.id}_naksa_badges.png`),
      await engine.renderBoardToPng(optB.snapshot, { theme: 'light', scale: 2 }),
    );
    row.engines.naksa_badges = {
      note: 'Folded graph: cross-cutting sink edges are replaced by receiver badges; NOT the same drawn graph as the other engines.',
      foldedSinks: folded.foldedSinks,
      layoutMs: stats(bTimes),
      internalScore: engine.scoreDiagramLayout(optB.snapshot),
      waypointCoverage: wpCoverage(optB.snapshot),
      edgesDrawn: optB.snapshot.connectors.length,
      edgesTotal: doc.snapshot.connectors.length,
      svgAudit: await auditRenderedSvgInPage(page, svgB, 'naksa'),
    };
  }

  // --- Mermaid on the same graph as naksa_wires (post-layout snapshot only used for node/edge set) ---
  const mmdCode = snapshotToMermaid(optW.snapshot);
  fs.writeFileSync(path.join(RENDER_DIR, `${t.id}.mmd`), mmdCode);
  const mTimes = [];
  let mmdSvg = '';
  for (let r = -1; r < REPEATS; r++) {
    const t0 = performance.now();
    mmdSvg = await page.evaluate(
      async ({ code, id }) => {
        const { svg } = await window.mermaid.render(`m_${id}_${Math.random().toString(36).slice(2)}`, code);
        return svg;
      },
      { code: mmdCode, id: t.id },
    );
    const ms = performance.now() - t0;
    if (r >= 0) mTimes.push(ms);
  }
  const mmdAudit = await auditRenderedSvgInPage(page, mmdSvg, 'mermaid');
  const mEl = await page.$('#audit svg');
  if (mEl) await mEl.screenshot({ path: path.join(RENDER_DIR, `${t.id}_mermaid.png`) });
  row.engines.mermaid = { layoutMs: stats(mTimes), svgAudit: mmdAudit };

  // --- D2 dagre / elk ---
  const d2Code = codecs.exportDiagram({ ...doc, snapshot: optW.snapshot }, 'd2');
  const d2Path = path.join(RENDER_DIR, `${t.id}.d2`);
  fs.writeFileSync(d2Path, d2Code);
  for (const eng of ['dagre', 'elk']) {
    const svgOut = path.join(RENDER_DIR, `${t.id}_d2_${eng}.svg`);
    const times = [];
    for (let r = -1; r < REPEATS; r++) {
      const t0 = performance.now();
      execFileSync('d2', [`--layout=${eng}`, d2Path, svgOut], { stdio: 'pipe' });
      const ms = performance.now() - t0;
      if (r >= 0) times.push(ms);
    }
    const aud = await auditRenderedSvgInPage(page, fs.readFileSync(svgOut, 'utf8'), 'd2');
    const el = await page.$('#audit svg');
    if (el) await el.screenshot({ path: path.join(RENDER_DIR, `${t.id}_d2_${eng}.png`) });
    row.engines[`d2_${eng}`] = { layoutMs: stats(times), svgAudit: aud };
  }
  rows.push(row);
  const line = (k) => {
    const e = row.engines[k];
    return e ? `${k}: x=${e.svgAudit.sampledEdgePairCrossings} box=${e.svgAudit.edgeThroughNodeHits}` : '';
  };
  console.log(
    `${t.id}: ${line('naksa_wires')} | ${line('naksa_badges')} | ${line('mermaid')} | ${line('d2_dagre')} | ${line('d2_elk')}`,
  );
}
await browser.close();

const manifest = {
  generatedBy: 'benchmarks/paper2/v22/run_v22_oss_geometry.mjs',
  repeats: REPEATS,
  warmupRunsPerEngine: 1,
  os: `${os.type()} ${os.release()} ${os.arch()}`,
  cpu: os.cpus()[0]?.model,
  ramGiB: Number((os.totalmem() / 2 ** 30).toFixed(1)),
  node: process.version,
  mermaid: mermaidVersion,
  d2: d2Version,
  playwrightChromium: chromiumVersion,
  naksaMcpVersion: JSON.parse(fs.readFileSync(path.join(DEVTOOLS, 'packages/mcp/package.json'), 'utf8')).version,
  auditNote:
    'Identical Chromium getPointAtLength audit for all engines. Crossings exclude pairs sharing a terminal within 22/18 px. Mermaid/D2 input is generated from the Naksa ingest graph, not hand-authored.',
};
fs.writeFileSync(OUT, JSON.stringify({ manifest, rows }, null, 2));
console.log(`wrote ${OUT}`);

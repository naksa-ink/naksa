import type {
  BoardSnapshot,
  DiagramNode,
  NaksaBoardFile,
  RenderHtmlOptions,
  ThemeMode,
} from '../types.js';
import type { ArchitectureModel } from '../model/types.js';
import { projectSnapshotAtLod } from '../model/lod.js';
import { computeArchitecturalStrata } from '../simulation/index.js';
import { resolveBuiltInTechGlyph } from '../geometry/techIcons.js';
import { classifyConnectorPlane } from '../geometry/busBundler.js';
import { renderBoardToSvg } from './renderSvg.js';
import { buildCitadelWorld } from './citadel3d.js';

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c,
  );
}

function stripXmlHeader(svg: string): string {
  return svg.replace(/^<\?xml[^>]*>\s*/i, '');
}

export interface BlueprintRenderInput {
  snapshot: BoardSnapshot;
  model?: ArchitectureModel;
  title?: string;
  theme?: ThemeMode;
}

function normalizeInput(
  input: NaksaBoardFile | BoardSnapshot | BlueprintRenderInput,
): BlueprintRenderInput {
  if ('schema' in input && 'snapshot' in input) {
    return {
      snapshot: input.snapshot,
      model: input.model,
      title: input.meta?.title || 'Naksa Living Blueprint',
      theme: input.meta?.theme || 'light',
    };
  }
  if ('diagramNodes' in input && 'connectors' in input) {
    return {
      snapshot: input,
      title: 'Naksa Living Blueprint',
      theme: 'light',
    };
  }
  return input;
}

/**
 * Renders a self-contained, zero-CDN, Apple/VisionOS-grade Executable Living Blueprint (.html)
 * featuring floating frosted-glass HUD capsules, L1/L2/L3 Semantic Zoom, real 60fps SVG path
 * photon animation, live Fault Blast-Radius simulation, CAD Plane isolation, STRIDE lens, and
 * a procedural 3D Isometric Architectural Citadel World Map ("Method of Loci" spatial memory).
 */
export function renderBoardToInteractiveHtml(
  rawInput: NaksaBoardFile | BoardSnapshot | BlueprintRenderInput,
  options: RenderHtmlOptions = {},
): string {
  const norm = normalizeInput(rawInput);
  const snapshot = norm.snapshot;
  const title = options.title ?? norm.title ?? 'Naksa Living Blueprint';
  const theme: ThemeMode = options.theme ?? norm.theme ?? 'light';
  const initialLod = options.initialLod ?? 'L2';
  const initialProj = options.initialProjection ?? '2d';
  const canvasReturnButton = Boolean(options.canvasReturnButton);
  const embedMode = Boolean(options.embedMode);
  const editCanvasUrl = embedMode ? '' : (options.editCanvasUrl ?? '');

  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  const nodesMap = new Map(nodes.map((n) => [n.id, n]));
  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && nodesMap.has(n.parentId)) parentIds.add(n.parentId);
  }
  const isBoundary = (n: DiagramNode): boolean =>
    n.shape === 'frame' || n.shape === 'swimlane' || parentIds.has(n.id);

  const leafNodes = nodes.filter((n) => !isBoundary(n));

  // Pre-render L1 Macro and L2 2D SVGs (Studio Light & Pro Dark)
  const l1Snap = projectSnapshotAtLod(snapshot, { level: 'L1' });
  const l1IdenticalOnLargeBoard =
    nodes.length + connectors.length > 320 &&
    l1Snap.diagramNodes.length === nodes.length &&
    l1Snap.connectors.length === connectors.length;
  const svgL2 = stripXmlHeader(
    renderBoardToSvg(snapshot, { theme: 'light', padding: 38, busBundling: true }),
  );
  const svgL1 = l1IdenticalOnLargeBoard
    ? svgL2
    : stripXmlHeader(
        renderBoardToSvg(l1Snap, { theme: 'light', padding: 36, busBundling: false }),
      );
  const svgL2Dark = stripXmlHeader(
    renderBoardToSvg(snapshot, { theme: 'dark', padding: 38, busBundling: true }),
  );
  const svgL1Dark = l1IdenticalOnLargeBoard
    ? svgL2Dark
    : stripXmlHeader(
        renderBoardToSvg(l1Snap, { theme: 'dark', padding: 36, busBundling: false }),
      );

  const strata = computeArchitecturalStrata(snapshot);
  const citadel = buildCitadelWorld(snapshot, strata);

  const nodeMeta: Record<
    string,
    {
      id: string;
      label: string;
      subtitle: string;
    }
  > = {};

  for (const ln of leafNodes) {
    nodeMeta[ln.id] = {
      id: ln.id,
      label: ln.label,
      subtitle: ln.subtitle || '',
    };
  }

  const edgeMeta = connectors
    .filter((c) => c.fromId && c.toId)
    .map((c) => ({
      id: c.id,
      fromId: c.fromId!,
      toId: c.toId!,
      plane: classifyConnectorPlane(c, nodesMap),
    }));

  const payloadJson = JSON.stringify({
    initialLod,
    initialProj,
    citadel,
    nodeMeta,
    edgeMeta,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)} — Naksa Living Blueprint</title>
<style>
  :root {
    --stage-bg: #ffffff;
    --glass: rgba(255, 255, 255, 0.88);
    --pill-bg: rgba(241, 245, 249, 0.88);
    --active-pill: #ffffff;
    --ink: #0f172a;
    --ink-2: #475569;
    --ink-3: #64748b;
    --hairline: rgba(15, 23, 42, 0.09);
    --shadow: 0 4px 16px -4px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.04);
    --accent: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.10);
  }
  html[data-theme="dark"] {
    --stage-bg: #0b0d12;
    --glass: rgba(18, 21, 29, 0.86);
    --pill-bg: rgba(28, 32, 44, 0.88);
    --active-pill: #252a3a;
    --ink: #f8fafc;
    --ink-2: #94a3b8;
    --ink-3: #64748b;
    --hairline: rgba(255, 255, 255, 0.10);
    --shadow: 0 8px 24px -6px rgba(0, 0, 0, 0.50), 0 1px 2px rgba(0, 0, 0, 0.36);
    --accent: #60a5fa;
    --accent-soft: rgba(96, 165, 250, 0.15);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: var(--stage-bg); color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased; overflow: hidden;
  }
  .nx-viewport {
    position: relative; width: 100vw; height: 100vh; overflow: hidden;
    background: var(--stage-bg);
  }

  /* Minimal Floating Studio Chrome */
  .nx-capsule {
    pointer-events: auto;
    display: inline-flex; align-items: center; gap: 3px;
    padding: 3px; border-radius: 11px;
    background: var(--glass);
    backdrop-filter: blur(20px) saturate(180%);
    -webkit-backdrop-filter: blur(20px) saturate(180%);
    border: 1px solid var(--hairline);
    box-shadow: var(--shadow);
  }
  .nx-top-left {
    position: absolute; top: 12px; left: 14px; z-index: 30;
    padding: 4px 10px 4px 6px; gap: 6px;
  }
  .nx-top-center {
    position: absolute; top: 12px; left: 50%; transform: translateX(-50%); z-index: 31;
  }
  .nx-top-right {
    position: absolute; top: 12px; right: 14px; z-index: 30;
    padding: 3px 4px; gap: 2px;
  }
  @media (max-width: 680px) {
    .nx-top-left { display: none; }
  }
  .nx-prism {
    width: 20px; height: 20px; border-radius: 5.5px; background: var(--ink); color: var(--stage-bg);
    display: grid; place-items: center; flex-shrink: 0;
  }
  .nx-b-title {
    font-size: 11.5px; font-weight: 600; letter-spacing: -0.012em;
    white-space: nowrap; max-width: 200px; overflow: hidden; text-overflow: ellipsis;
  }
  .nx-sep { width: 1px; height: 15px; background: var(--hairline); margin: 0 2px; }
  .nx-tab {
    border: none; background: transparent; color: var(--ink-2);
    font-family: inherit; font-size: 11.5px; font-weight: 560; letter-spacing: -0.01em;
    height: 26px; min-width: 38px; padding: 0 11px; border-radius: 8px;
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    cursor: pointer; white-space: nowrap; transition: all 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .nx-tab:hover { color: var(--ink); }
  .nx-tab.active {
    background: var(--active-pill); color: var(--ink); font-weight: 650;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06), 0 0 0 0.5px var(--hairline);
  }
  .nx-icon-btn {
    border: none; background: transparent; color: var(--ink-2);
    width: 26px; height: 26px; border-radius: 8px;
    display: inline-grid; place-items: center; cursor: pointer;
    font-family: inherit; font-size: 12px; font-weight: 600;
  }
  .nx-icon-btn:hover { background: var(--pill-bg); color: var(--ink); }
  .nx-zoom-readout {
    font-size: 10.6px; font-family: "SF Mono", ui-monospace, Menlo, monospace;
    color: var(--ink-2); min-width: 36px; text-align: center; cursor: pointer;
  }

  /* Full-Bleed Pan & Zoom 2D / 3D Canvas */
  .nx-canvas {
    position: absolute; inset: 0; overflow: hidden; cursor: grab; user-select: none;
    background: var(--stage-bg);
  }
  .nx-canvas.dragging { cursor: grabbing; }
  .nx-pan-layer {
    width: 100%; height: 100%; transform-origin: 50% 50%;
    display: flex; align-items: center; justify-content: center;
    padding: 46px 18px 22px;
  }
  .nx-slot { display: none; width: 100%; height: 100%; align-items: center; justify-content: center; }
  .nx-slot.visible { display: flex; }
  .nx-slot svg { width: 100%; height: 100%; max-width: 100%; max-height: 100%; overflow: visible; }

  svg [data-node-id] { cursor: pointer; transition: opacity 0.18s ease; }
  svg [data-edge-id], svg [data-edge-label-for] { transition: opacity 0.18s ease; }
  svg.nx-dimmed [data-node-id]:not([data-boundary-id]),
  svg.nx-dimmed [data-edge-id],
  svg.nx-dimmed [data-edge-label-for],
  svg.nx-dimmed [data-bus-trunk] { opacity: 0.18; }
  svg.nx-dimmed [data-boundary-id] { opacity: 0.55; }
  svg.nx-dimmed [data-node-id].is-focus,
  svg.nx-dimmed [data-edge-id].is-focus,
  svg.nx-dimmed [data-edge-label-for].is-focus { opacity: 1 !important; }
  svg [data-edge-id].is-focus path:first-of-type { stroke: var(--accent) !important; stroke-opacity: 1 !important; stroke-width: 2.1px !important; }

  .nx-3d-stage {
    position: absolute; inset: 0; display: none; overflow: hidden;
    background: var(--stage-bg);
    cursor: grab; user-select: none;
  }
  .nx-3d-stage.visible { display: block; }
  .nx-3d-stage.dragging { cursor: grabbing; }
  .nx-3d-pan {
    width: 100%; height: 100%; transform-origin: 50% 50%;
    display: flex; align-items: center; justify-content: center;
    padding: 46px 16px 20px;
  }
  .nx-3d-pan svg { width: 100%; height: 100%; max-width: 100%; max-height: 100%; overflow: visible; }
  [data-iso-node] { cursor: pointer; transition: opacity 0.16s ease; }

  /* Subtle Whisper Selection Pill (Hidden When Nothing Selected) */
  .nx-sel-pill {
    position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 30;
    display: none; align-items: center; gap: 8px;
    padding: 5px 8px 5px 12px; border-radius: 999px;
    background: var(--glass);
    backdrop-filter: blur(20px) saturate(180%);
    -webkit-backdrop-filter: blur(20px) saturate(180%);
    border: 1px solid var(--hairline);
    box-shadow: var(--shadow);
    font-size: 11.5px; white-space: nowrap; max-width: calc(100vw - 32px);
  }
  .nx-sel-pill.visible { display: inline-flex; }
</style>
</head>
<body>
<div class="nx-viewport">
  ${
    !canvasReturnButton && !embedMode
      ? `<div class="nx-capsule nx-top-left">
      <div class="nx-prism" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 100 100" fill="none">
          <polygon points="15,31 38,13 38,67 15,85" fill="currentColor"/>
          <polygon points="38,13 62,33 62,87 38,67" fill="currentColor" fill-opacity="0.52"/>
          <polygon points="62,33 85,15 85,69 62,87" fill="currentColor"/>
        </svg>
      </div>
      <div class="nx-b-title">${escapeHtml(title)}</div>
    </div>`
      : ''
  }

  <!-- Minimalist Centered 2D / 3D Switch -->
  <div class="nx-capsule nx-top-center" role="group" aria-label="Spatial Mode">
    ${
      canvasReturnButton
        ? `<button type="button" class="nx-tab" onclick="window.parent.postMessage({type:'naksa-exit-blueprint'},'*')">2D</button>`
        : `<button type="button" class="nx-tab active" data-view="L2" onclick="setView('L2')">2D</button>`
    }
    <button type="button" class="nx-tab" data-view="3D" aria-label="3D Spatial View" onclick="setView('3D')">3D</button>
  </div>

  <!-- Minimalist Right Utility Capsule -->
  <div class="nx-capsule nx-top-right">
    ${
      editCanvasUrl
        ? `<a href="${escapeHtml(editCanvasUrl)}" target="_top" class="nx-tab" style="text-decoration:none;color:var(--accent)">Edit</a><div class="nx-sep"></div>`
        : ''
    }
    <button type="button" class="nx-icon-btn" id="btn-rot-3d" style="display:none" onclick="rotateCitadel(1)" title="Rotate 90 degrees" aria-label="Rotate 90 degrees">
      <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
    </button>
    <div class="nx-sep" id="sep-rot-3d" style="display:none"></div>
    <button type="button" class="nx-icon-btn" onclick="zoomBy(0.84)" title="Zoom Out">&minus;</button>
    <span class="nx-zoom-readout" id="zoom-lbl" onclick="resetCamera()" title="Reset View">100%</span>
    <button type="button" class="nx-icon-btn" onclick="zoomBy(1.18)" title="Zoom In">+</button>
    <div class="nx-sep"></div>
    <button type="button" class="nx-icon-btn" onclick="toggleTheme()" title="Toggle Light / Dark" aria-label="Toggle Theme">
      <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>
    </button>
  </div>

  <!-- 2D Vector Stage -->
  <div class="nx-canvas" id="canvas-2d">
    <div class="nx-pan-layer" id="pan-layer">
      <div class="nx-slot" id="slot-L1-light">${svgL1}</div>
      <div class="nx-slot" id="slot-L2-light">${svgL2}</div>
      <div class="nx-slot" id="slot-L1-dark">${svgL1Dark}</div>
      <div class="nx-slot" id="slot-L2-dark">${svgL2Dark}</div>
    </div>
  </div>

  <!-- 3D Spatial Stage -->
  <div class="nx-3d-stage" id="stage-3d">
    <div class="nx-3d-pan" id="iso-pan-layer">
      <svg id="iso-svg" viewBox="-900 -560 1800 1120" xmlns="http://www.w3.org/2000/svg"></svg>
    </div>
  </div>

  <!-- Quiet Single-Line Selection Pill (hidden unless a node is clicked) -->
  <div class="nx-sel-pill" id="sel-pill">
    <span id="sel-pill-text"></span>
    <button type="button" class="nx-icon-btn" style="width:20px;height:20px;border-radius:999px;font-size:13px" onclick="clearSelection()" aria-label="Clear selection">&times;</button>
  </div>
</div>

<script>
(function() {
  var DATA = ${payloadJson};
  var state = {
    theme: document.documentElement.getAttribute('data-theme') || 'light',
    view: (DATA.initialProj === '2.5d' || DATA.initialProj === '3d') ? '3D' : (DATA.initialLod || 'L2'),
    selectedId: null,
    scale: 1,
    tx: 0,
    ty: 0,
    scale3d: 1,
    tx3d: 0,
    ty3d: 0,
    quadrant: 0,
    fineYaw: -0.10,
    pitchY: 0.50
  };

  var panLayer = document.getElementById('pan-layer');
  var isoPanLayer = document.getElementById('iso-pan-layer');
  var canvas2d = document.getElementById('canvas-2d');
  var stage3d = document.getElementById('stage-3d');
  var isoSvg = document.getElementById('iso-svg');
  var zoomLbl = document.getElementById('zoom-lbl');
  var btnRot3d = document.getElementById('btn-rot-3d');
  var sepRot3d = document.getElementById('sep-rot-3d');
  var selPill = document.getElementById('sel-pill');
  var selPillText = document.getElementById('sel-pill-text');

  function applyActiveCamera() {
    if (state.view === '3D') {
      isoPanLayer.style.transform = 'translate(' + state.tx3d + 'px,' + state.ty3d + 'px) scale(' + state.scale3d + ')';
      zoomLbl.textContent = Math.round(state.scale3d * 100) + '%';
    } else {
      panLayer.style.transform = 'translate(' + state.tx + 'px,' + state.ty + 'px) scale(' + state.scale + ')';
      zoomLbl.textContent = Math.round(state.scale * 100) + '%';
    }
  }
  window.zoomBy = function(f) {
    if (state.view === '3D') {
      state.scale3d = Math.max(0.50, Math.min(3.8, state.scale3d * f));
    } else {
      state.scale = Math.max(0.40, Math.min(3.6, state.scale * f));
    }
    applyActiveCamera();
  };
  window.resetCamera = function() {
    state.scale = 1; state.tx = 0; state.ty = 0;
    state.scale3d = 1; state.tx3d = 0; state.ty3d = 0;
    state.quadrant = 0; state.fineYaw = -0.10; state.pitchY = 0.50;
    applyActiveCamera();
    if (state.view === '3D') render3dScene();
  };
  window.rotateCitadel = function(delta) {
    state.quadrant = ((state.quadrant + delta) % 4 + 4) % 4;
    render3dScene();
  };
  window.clearSelection = function() {
    if (!state.selectedId) return;
    state.selectedId = null;
    refreshAll();
  };

  // Smooth 2D & 3D Pan (plus Shift/Alt+Drag fine orbit in 3D & tap-background to clear selection)
  var drag2d = false, sx2 = 0, sy2 = 0, downX = 0, downY = 0;
  canvas2d.addEventListener('pointerdown', function(e) {
    if (e.target.closest('[data-node-id]')) return;
    drag2d = true; sx2 = e.clientX - state.tx; sy2 = e.clientY - state.ty;
    downX = e.clientX; downY = e.clientY;
    canvas2d.classList.add('dragging');
  });
  var drag3d = false, orbit3d = false, sx3 = 0, sy3 = 0, yaw0 = 0, pitch0 = 0;
  stage3d.addEventListener('pointerdown', function(e) {
    if (e.target.closest('[data-iso-node]')) return;
    drag3d = true;
    downX = e.clientX; downY = e.clientY;
    orbit3d = Boolean(e.shiftKey || e.altKey);
    if (orbit3d) {
      sx3 = e.clientX; sy3 = e.clientY; yaw0 = state.fineYaw; pitch0 = state.pitchY;
    } else {
      sx3 = e.clientX - state.tx3d; sy3 = e.clientY - state.ty3d;
    }
    stage3d.classList.add('dragging');
  });
  window.addEventListener('pointermove', function(e) {
    if (drag2d) {
      state.tx = e.clientX - sx2; state.ty = e.clientY - sy2;
      applyActiveCamera();
    } else if (drag3d) {
      if (orbit3d) {
        state.fineYaw = Math.max(-0.52, Math.min(0.52, yaw0 + (e.clientX - sx3) * 0.004));
        state.pitchY = Math.max(0.38, Math.min(0.62, pitch0 + (e.clientY - sy3) * 0.0022));
        render3dScene();
      } else {
        state.tx3d = e.clientX - sx3; state.ty3d = e.clientY - sy3;
        applyActiveCamera();
      }
    }
  });
  window.addEventListener('pointerup', function(e) {
    var wasBgDrag = drag2d || drag3d;
    drag2d = false; drag3d = false; orbit3d = false;
    canvas2d.classList.remove('dragging');
    stage3d.classList.remove('dragging');
    if (wasBgDrag && state.selectedId && Math.hypot(e.clientX - downX, e.clientY - downY) < 4) {
      window.clearSelection();
    }
  });
  function handleStageWheel(e, is3d) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      window.zoomBy(e.deltaY < 0 ? 1.09 : 0.92);
    } else if ((is3d ? state.scale3d : state.scale) > 1.02 || Math.abs(e.deltaX) > 2) {
      e.preventDefault();
      if (is3d) { state.tx3d -= e.deltaX; state.ty3d -= e.deltaY; }
      else { state.tx -= e.deltaX; state.ty -= e.deltaY; }
      applyActiveCamera();
    }
  }
  canvas2d.addEventListener('wheel', function(e) { handleStageWheel(e, false); }, { passive: false });
  stage3d.addEventListener('wheel', function(e) { handleStageWheel(e, true); }, { passive: false });

  function active2dLod() {
    return state.view === 'L1' ? 'L1' : 'L2';
  }

  function currentSvg() {
    var slot = document.getElementById('slot-' + active2dLod() + '-' + state.theme);
    return slot ? slot.querySelector('svg') : null;
  }

  function syncVisibleSlot() {
    var is3d = state.view === '3D';
    canvas2d.style.display = is3d ? 'none' : 'block';
    stage3d.classList.toggle('visible', is3d);
    if (btnRot3d) btnRot3d.style.display = is3d ? 'inline-grid' : 'none';
    if (sepRot3d) sepRot3d.style.display = is3d ? 'block' : 'none';
    var lod = active2dLod();
    ['L1', 'L2'].forEach(function(lvl) {
      ['light', 'dark'].forEach(function(th) {
        var el = document.getElementById('slot-' + lvl + '-' + th);
        if (el) el.classList.toggle('visible', !is3d && lvl === lod && th === state.theme);
      });
    });
    document.querySelectorAll('[data-view]').forEach(function(b) {
      var bv = b.getAttribute('data-view');
      b.classList.toggle('active', is3d ? bv === '3D' : bv === 'L2');
    });
    applyActiveCamera();
  }

  window.toggleTheme = function() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    refreshAll();
  };

  // ---------------------------------------------------------------------------
  // True 2D-to-3D Minimalist Isometric Extrusion & Vector Icon Engine
  // ---------------------------------------------------------------------------
  var PALETTES = {
    blue:    { main: '#2563eb', bright: '#60a5fa', mid: '#3b82f6', deep: '#1d4ed8', dark: '#1e3a8a', turfL: '#f3f7fe', sideL: '#dbeafe', sideR: '#bfdbfe', turfD: '#111726', sideDL: '#172138', sideDR: '#0e1422' },
    indigo:  { main: '#4f46e5', bright: '#818cf8', mid: '#6366f1', deep: '#4338ca', dark: '#312e81', turfL: '#f5f6fe', sideL: '#e0e7ff', sideR: '#c7d2fe', turfD: '#131526', sideDL: '#1c1f3a', sideDR: '#101222' },
    crimson: { main: '#e11d48', bright: '#fb7185', mid: '#f43f5e', deep: '#be123c', dark: '#881337', turfL: '#fdf4f6', sideL: '#ffe4e6', sideR: '#fecdd3', turfD: '#1d1218', sideDL: '#2c1721', sideDR: '#160d12' },
    violet:  { main: '#7c3aed', bright: '#a78bfa', mid: '#8b5cf6', deep: '#6d28d9', dark: '#4c1d95', turfL: '#f7f5fe', sideL: '#ede9fe', sideR: '#ddd6fe', turfD: '#161326', sideDL: '#231c3b', sideDR: '#110e1f' },
    emerald: { main: '#059669', bright: '#34d399', mid: '#10b981', deep: '#047857', dark: '#064e3b', turfL: '#f2fbf7', sideL: '#d1fae5', sideR: '#a7f3d0', turfD: '#101c18', sideDL: '#152922', sideDR: '#0c1512' },
    teal:    { main: '#0d9488', bright: '#2dd4bf', mid: '#14b8a6', deep: '#0f766e', dark: '#115e59', turfL: '#f2fbfa', sideL: '#ccfbf1', sideR: '#99f6e4', turfD: '#101c1c', sideDL: '#152828', sideDR: '#0c1515' },
    amber:   { main: '#d97706', bright: '#fbbf24', mid: '#f59e0b', deep: '#b45309', dark: '#78350f', turfL: '#fefbf3', sideL: '#fef3c7', sideR: '#fde68a', turfD: '#1d1810', sideDL: '#2b2214', sideDR: '#16120c' },
    slate:   { main: '#475569', bright: '#94a3b8', mid: '#64748b', deep: '#334155', dark: '#1e293b', turfL: '#f8fafc', sideL: '#e2e8f0', sideR: '#cbd5e1', turfD: '#141821', sideDL: '#1d2330', sideDR: '#0f131a' }
  };

  function render3dScene() {
    var ns = 'http://www.w3.org/2000/svg';
    isoSvg.innerHTML = '';
    var cit = DATA.citadel;
    if (!cit) return;

    var isDark = state.theme === 'dark';
    var cx = cit.centerU, cy = cit.centerV;
    var q = ((state.quadrant % 4) + 4) % 4;
    var cosF = Math.cos(state.fineYaw), sinF = Math.sin(state.fineYaw);
    var pitchY = state.pitchY;

    var bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    function trackPt(x, y) {
      if (x < bounds.minX) bounds.minX = x;
      if (x > bounds.maxX) bounds.maxX = x;
      if (y < bounds.minY) bounds.minY = y;
      if (y > bounds.maxY) bounds.maxY = y;
    }

    // Rotate world point (wu, wv) around island center into camera-quadrant space (qu, qv)
    function toQ(wu, wv) {
      var du = wu - cx, dv = wv - cy;
      if (q === 1) return { u: -dv, v: du };
      if (q === 2) return { u: -du, v: -dv };
      if (q === 3) return { u: dv, v: -du };
      return { u: du, v: dv };
    }

    function toQRect(u0, v0, u1, v1) {
      var p0 = toQ(u0, v0), p1 = toQ(u1, v0), p2 = toQ(u1, v1), p3 = toQ(u0, v1);
      return {
        u0: Math.min(p0.u, p1.u, p2.u, p3.u),
        v0: Math.min(p0.v, p1.v, p2.v, p3.v),
        u1: Math.max(p0.u, p1.u, p2.u, p3.u),
        v1: Math.max(p0.v, p1.v, p2.v, p3.v)
      };
    }

    function projQ(qu, qv, z) {
      var ru = qu * cosF - qv * sinF;
      var rv = qu * sinF + qv * cosF;
      var sx = (ru - rv) * 0.866;
      var sy = (ru + rv) * pitchY - z;
      trackPt(sx, sy);
      return { x: sx, y: sy, depth: ru + rv };
    }

    function svgEl(tag, attrs, parent) {
      var el = document.createElementNS(ns, tag);
      for (var k in attrs) {
        if (attrs[k] !== undefined && attrs[k] !== null) el.setAttribute(k, String(attrs[k]));
      }
      if (parent) parent.appendChild(el);
      return el;
    }

    function ptsStr(arr) {
      return arr.map(function(p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ');
    }

    // Watertight camera-aligned 3D isometric extruded box [u0..u1] x [v0..v1] x [z0..z1]
    function drawBoxRectQ(parent, u0, v0, u1, v1, z0, z1, topFill, leftFill, rightFill, strokeCol, opacity) {
      var t0 = projQ(u0, v0, z1), t1 = projQ(u1, v0, z1), t2 = projQ(u1, v1, z1), t3 = projQ(u0, v1, z1);
      var b1 = projQ(u1, v0, z0), b2 = projQ(u1, v1, z0), b3 = projQ(u0, v1, z0);
      var g = svgEl('g', opacity !== undefined ? { opacity: opacity } : {}, parent);
      var st = strokeCol || 'none';
      svgEl('polygon', { points: ptsStr([t3, t2, b2, b3]), fill: leftFill, stroke: st, 'stroke-width': '0.8', 'stroke-linejoin': 'round' }, g);
      svgEl('polygon', { points: ptsStr([t2, t1, b1, b2]), fill: rightFill, stroke: st, 'stroke-width': '0.8', 'stroke-linejoin': 'round' }, g);
      svgEl('polygon', { points: ptsStr([t0, t1, t2, t3]), fill: topFill, stroke: st, 'stroke-width': '0.85', 'stroke-linejoin': 'round' }, g);
      return g;
    }

    function drawBoxQ(parent, cu, cv, hu, hv, z0, z1, topFill, leftFill, rightFill, strokeCol, opacity) {
      return drawBoxRectQ(parent, cu - hu, cv - hv, cu + hu, cv + hv, z0, z1, topFill, leftFill, rightFill, strokeCol, opacity);
    }

    function drawPyramidQ(parent, cu, cv, hu, hv, zBase, zApex, brightCol, midCol, deepCol, strokeCol) {
      var t0 = projQ(cu - hu, cv - hv, zBase);
      var t1 = projQ(cu + hu, cv - hv, zBase);
      var t2 = projQ(cu + hu, cv + hv, zBase);
      var t3 = projQ(cu - hu, cv + hv, zBase);
      var ap = projQ(cu, cv, zApex);
      var st = strokeCol || 'rgba(255,255,255,0.22)';
      // Back slopes first (only visible on low-pitched roofs), then front-left & front-right slopes
      svgEl('polygon', { points: ptsStr([t0, t3, ap]), fill: brightCol, stroke: st, 'stroke-width': '0.7', 'stroke-linejoin': 'round' }, parent);
      svgEl('polygon', { points: ptsStr([t0, t1, ap]), fill: midCol, stroke: st, 'stroke-width': '0.7', 'stroke-linejoin': 'round' }, parent);
      svgEl('polygon', { points: ptsStr([t3, t2, ap]), fill: midCol, stroke: st, 'stroke-width': '0.8', 'stroke-linejoin': 'round' }, parent);
      svgEl('polygon', { points: ptsStr([t2, t1, ap]), fill: deepCol, stroke: st, 'stroke-width': '0.8', 'stroke-linejoin': 'round' }, parent);
    }

    // SVG <defs> for 3D cylindrical database platters, volumetric clouds & specular domes
    var defs = svgEl('defs', {}, isoSvg);
    Object.keys(PALETTES).forEach(function(key) {
      var p = PALETTES[key];
      var lg = svgEl('linearGradient', { id: 'nx-silo-' + key, x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
      svgEl('stop', { offset: '0%', 'stop-color': p.mid }, lg);
      svgEl('stop', { offset: '24%', 'stop-color': p.bright }, lg);
      svgEl('stop', { offset: '64%', 'stop-color': p.main }, lg);
      svgEl('stop', { offset: '100%', 'stop-color': p.dark }, lg);
    });
    var cloudGrad = svgEl('linearGradient', { id: 'nx-cloud-cyl', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': isDark ? '#2b3348' : '#f1f5f9' }, cloudGrad);
    svgEl('stop', { offset: '28%', 'stop-color': isDark ? '#36405a' : '#ffffff' }, cloudGrad);
    svgEl('stop', { offset: '70%', 'stop-color': isDark ? '#22293b' : '#e2e8f0' }, cloudGrad);
    svgEl('stop', { offset: '100%', 'stop-color': isDark ? '#151a27' : '#cbd5e1' }, cloudGrad);

    var domeGrad = svgEl('radialGradient', { id: 'nx-dome-grad', cx: '34%', cy: '28%', r: '70%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': isDark ? '#f8fafc' : '#ffffff' }, domeGrad);
    svgEl('stop', { offset: '58%', 'stop-color': isDark ? '#94a3b8' : '#e2e8f0' }, domeGrad);
    svgEl('stop', { offset: '100%', 'stop-color': isDark ? '#334155' : '#94a3b8' }, domeGrad);

    // Apple ceramic & anodized alloy surface tokens
    var wallTop   = isDark ? '#2c3449' : '#ffffff';
    var wallLeft  = isDark ? '#212738' : '#f1f5f9';
    var wallRight = isDark ? '#151a27' : '#dbe3ee';
    var baseTop   = isDark ? '#151925' : '#cbd5e1';
    var baseLeft  = isDark ? '#0f131d' : '#94a3b8';
    var baseRight = isDark ? '#090c13' : '#64748b';
    var wallLine  = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.14)';

    // Reusable vertical 3D cylinder primitive (database platters, cloud lobes, pucks, pedestals)
    function drawVertCylinderQ(parent, cu, cv, rx, z0, z1, bodyFill, topFill, strokeCol) {
      var cb = projQ(cu, cv, z0);
      var ct = projQ(cu, cv, z1);
      var ry = Math.max(3.6, rx * pitchY * 0.92);
      trackPt(cb.x - rx, cb.y + ry);
      trackPt(ct.x + rx, ct.y - ry);
      var st = strokeCol || wallLine;
      var bodyD =
        'M ' + (ct.x - rx).toFixed(1) + ' ' + ct.y.toFixed(1) +
        ' L ' + (cb.x - rx).toFixed(1) + ' ' + cb.y.toFixed(1) +
        ' A ' + rx.toFixed(1) + ' ' + ry.toFixed(1) + ' 0 0 0 ' + (cb.x + rx).toFixed(1) + ' ' + cb.y.toFixed(1) +
        ' L ' + (ct.x + rx).toFixed(1) + ' ' + ct.y.toFixed(1) + ' Z';
      svgEl('path', { d: bodyD, fill: bodyFill, stroke: st, 'stroke-width': '0.9', 'stroke-linejoin': 'round' }, parent);
      svgEl('ellipse', {
        cx: ct.x.toFixed(1), cy: ct.y.toFixed(1), rx: rx.toFixed(1), ry: ry.toFixed(1),
        fill: topFill, stroke: st, 'stroke-width': '0.95'
      }, parent);
      return { cb: cb, ct: ct, ry: ry };
    }

    // Universal watertight 3D convex polygon extruder (diamonds, hexagons, parallelograms, stadium pills)
    function drawExtrudedPolygonQ(parent, polyUV, z0, z1, topFill, leftFill, rightFill, strokeCol) {
      var topPts = polyUV.map(function(p) { return projQ(p.u, p.v, z1); });
      var botPts = polyUV.map(function(p) { return projQ(p.u, p.v, z0); });
      var area2 = 0;
      for (var i = 0; i < topPts.length; i++) {
        var nxt = (i + 1) % topPts.length;
        area2 += topPts[i].x * topPts[nxt].y - topPts[nxt].x * topPts[i].y;
      }
      if (area2 < 0) {
        topPts.reverse();
        botPts.reverse();
      }
      var st = strokeCol || wallLine;
      var faces = [];
      for (var k = 0; k < topPts.length; k++) {
        var m = (k + 1) % topPts.length;
        if (topPts[m].x < topPts[k].x - 0.05) {
          var isLeft = topPts[m].y < topPts[k].y;
          faces.push({
            depth: topPts[k].depth + topPts[m].depth,
            pts: [topPts[k], topPts[m], botPts[m], botPts[k]],
            fill: isLeft ? leftFill : rightFill
          });
        }
      }
      faces.sort(function(a, b) { return a.depth - b.depth; });
      var sideStroke = topPts.length > 8 ? null : st;
      faces.forEach(function(f) {
        svgEl('polygon', {
          points: ptsStr(f.pts),
          fill: f.fill,
          stroke: sideStroke || f.fill,
          'stroke-width': sideStroke ? '0.85' : '0.5',
          'stroke-linejoin': 'round'
        }, parent);
      });
      svgEl('polygon', { points: ptsStr(topPts), fill: topFill, stroke: st, 'stroke-width': '0.95', 'stroke-linejoin': 'round' }, parent);
    }

    // Analytical Isometric 2D->3D Vector Icon Matrix Projector ('top' | 'frontL' | 'frontR')
    function drawIsoGlyphQ(parent, glyphMarkup, qu, qv, z, worldSize, strokeCol, strokeWidth, plane, fillCol) {
      if (!glyphMarkup) return null;
      var pC = projQ(qu, qv, z);
      var pU = projQ(qu + 1, qv, z);
      var pV = projQ(qu, qv + 1, z);
      var s = (worldSize || 20) / 24;
      var dux = (pU.x - pC.x) * s, duy = (pU.y - pC.y) * s;
      var dvx = (pV.x - pC.x) * s, dvy = (pV.y - pC.y) * s;
      var a, b, c, d, e, f;
      if (plane === 'frontL') {
        a = dux; b = duy; c = 0; d = s;
        e = pC.x - 12 * a; f = pC.y - 12 * b - 12 * s;
      } else if (plane === 'frontR') {
        a = -dvx; b = -dvy; c = 0; d = s;
        e = pC.x - 12 * a; f = pC.y - 12 * b - 12 * s;
      } else {
        a = dux; b = duy; c = dvx; d = dvy;
        e = pC.x - 12 * a - 12 * c;
        f = pC.y - 12 * b - 12 * d;
      }
      var g = svgEl('g', {
        transform: 'matrix(' + [a.toFixed(4), b.toFixed(4), c.toFixed(4), d.toFixed(4), e.toFixed(2), f.toFixed(2)].join(',') + ')',
        fill: fillCol || 'none',
        stroke: strokeCol,
        'stroke-width': String(strokeWidth || 2.05),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        style: 'color:' + strokeCol
      }, parent);
      var tmp = document.createElementNS(ns, 'svg');
      tmp.innerHTML = glyphMarkup;
      while (tmp.firstChild) {
        g.appendChild(tmp.firstChild);
      }
      return g;
    }

    // Isometric tinted squircle badge + crisp 2D vector tech glyph embossed on a 3D horizontal deck
    function drawIsoDeckBadgeQ(parent, qu, qv, z, hu, hv, glyphMarkup, pal, glyphSize) {
      var b0 = projQ(qu - hu, qv - hv, z);
      var b1 = projQ(qu + hu, qv - hv, z);
      var b2 = projQ(qu + hu, qv + hv, z);
      var b3 = projQ(qu - hu, qv + hv, z);
      svgEl('polygon', {
        points: ptsStr([b0, b1, b2, b3]),
        fill: pal.main,
        'fill-opacity': isDark ? '0.26' : '0.12',
        stroke: pal.main,
        'stroke-opacity': isDark ? '0.58' : '0.36',
        'stroke-width': '0.95',
        'stroke-linejoin': 'round'
      }, parent);
      drawIsoGlyphQ(
        parent,
        glyphMarkup,
        qu, qv, z + 0.3,
        glyphSize || Math.min(hu, hv) * 1.56,
        isDark ? pal.bright : pal.deep,
        2.15,
        'top'
      );
    }

    // Quiet single-node neighborhood focus when clicked (zero noisy modes)
    var focusNodes = null;
    var focusEdges = {};
    if (state.selectedId) {
      focusNodes = {};
      focusNodes[state.selectedId] = true;
      DATA.edgeMeta.forEach(function(em) {
        if (em.fromId === state.selectedId || em.toId === state.selectedId) {
          focusNodes[em.fromId] = true;
          focusNodes[em.toId] = true;
          focusEdges[em.id] = true;
        }
      });
    }

    // -------------------------------------------------------------------------
    // Layer 1: Pure Minimalist Ground Grid on #FFFFFF / #0B0D12 Studio Sheet
    // -------------------------------------------------------------------------
    var isl = toQRect(cit.islandU0, cit.islandV0, cit.islandU1, cit.islandV1);
    var gGrid = svgEl('g', {}, isoSvg);
    var gridCol = isDark ? 'rgba(255,255,255,0.030)' : 'rgba(15,23,42,0.030)';
    for (var gu = Math.ceil(isl.u0 / 96) * 96; gu <= isl.u1; gu += 96) {
      var gp0 = projQ(gu, isl.v0, 0), gp1 = projQ(gu, isl.v1, 0);
      svgEl('line', { x1: gp0.x.toFixed(1), y1: gp0.y.toFixed(1), x2: gp1.x.toFixed(1), y2: gp1.y.toFixed(1), stroke: gridCol, 'stroke-width': '1' }, gGrid);
    }
    for (var gv = Math.ceil(isl.v0 / 96) * 96; gv <= isl.v1; gv += 96) {
      var hp0 = projQ(isl.u0, gv, 0), hp1 = projQ(isl.u1, gv, 0);
      svgEl('line', { x1: hp0.x.toFixed(1), y1: hp0.y.toFixed(1), x2: hp1.x.toFixed(1), y2: hp1.y.toFixed(1), stroke: gridCol, 'stroke-width': '1' }, gGrid);
    }

    // -------------------------------------------------------------------------
    // Layer 2: Clean Minimalist 3D Bento Zone Cards (Zero Walls or Turrets)
    // -------------------------------------------------------------------------
    var gDistricts = svgEl('g', {}, isoSvg);
    var districtBanners = [];

    var sortedDistricts = cit.districts.map(function(d) {
      var qr = toQRect(d.u0, d.v0, d.u1, d.v1);
      var mid = projQ((qr.u0 + qr.u1) / 2, (qr.v0 + qr.v1) / 2, 0);
      return { raw: d, qr: qr, depth: mid.depth };
    }).sort(function(a, b) { return a.depth - b.depth; });

    sortedDistricts.forEach(function(item) {
      var d = item.raw, qr = item.qr;
      var pal = PALETTES[d.palette] || PALETTES.indigo;
      var zoneStroke = isDark ? 'rgba(255,255,255,0.12)' : pal.sideR;

      // Subtle 6px beveled architectural Bento card
      drawBoxRectQ(
        gDistricts,
        qr.u0, qr.v0, qr.u1, qr.v1,
        0, 6,
        isDark ? pal.turfD : pal.turfL,
        isDark ? pal.sideDL : pal.sideL,
        isDark ? pal.sideDR : pal.sideR,
        zoneStroke
      );

      // Quiet architectural zone header pill matching 2D Bento frame headers
      var cornerTop = projQ(qr.u0 + 8, qr.v0 + 8, 6);
      var bannerAnchor = projQ(qr.u0 + 8, qr.v0 + 8, 28);
      districtBanners.push({ pt: bannerAnchor, basePt: cornerTop, label: d.label, pal: pal });
    });

    // -------------------------------------------------------------------------
    // Layer 3: Crisp Minimalist Isometric Connector Traces
    // -------------------------------------------------------------------------
    var gRoads = svgEl('g', {}, isoSvg);

    function buildRoadPathD(waypoints, zHeight) {
      var pts = waypoints.map(function(wp) {
        var qp = toQ(wp.u, wp.v);
        return projQ(qp.u, qp.v, zHeight);
      });
      if (pts.length < 2) return '';
      var d = 'M ' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
      for (var i = 1; i < pts.length - 1; i++) {
        var prev = pts[i - 1], cur = pts[i], nxt = pts[i + 1];
        var dx1 = cur.x - prev.x, dy1 = cur.y - prev.y;
        var l1 = Math.hypot(dx1, dy1) || 1;
        var dx2 = nxt.x - cur.x, dy2 = nxt.y - cur.y;
        var l2 = Math.hypot(dx2, dy2) || 1;
        var cut = Math.min(12, l1 * 0.32, l2 * 0.32);
        var pIn = { x: cur.x - (dx1 / l1) * cut, y: cur.y - (dy1 / l1) * cut };
        var pOut = { x: cur.x + (dx2 / l2) * cut, y: cur.y + (dy2 / l2) * cut };
        d += ' L ' + pIn.x.toFixed(1) + ' ' + pIn.y.toFixed(1) +
             ' Q ' + cur.x.toFixed(1) + ' ' + cur.y.toFixed(1) + ' ' + pOut.x.toFixed(1) + ' ' + pOut.y.toFixed(1);
      }
      var last = pts[pts.length - 1];
      d += ' L ' + last.x.toFixed(1) + ' ' + last.y.toFixed(1);
      return d;
    }

    cit.roads.forEach(function(rd) {
      var dGround = buildRoadPathD(rd.waypoints, 6.3);
      if (!dGround) return;
      var isFocused = Boolean(focusEdges[rd.id]);
      var muted = focusNodes && !isFocused;

      // Subtle background bridge halo so crossing lines read cleanly without heavy roadbeds
      if (!muted) {
        svgEl('path', {
          d: dGround,
          fill: 'none',
          stroke: isDark ? '#0b0d12' : '#ffffff',
          'stroke-width': isFocused ? '4.2' : '3.2',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'stroke-opacity': isDark ? '0.65' : '0.78'
        }, gRoads);
      }

      var col = isFocused
        ? (isDark ? '#60a5fa' : '#2563eb')
        : (rd.plane === 'async' ? '#8b5cf6' : rd.plane === 'data' ? '#10b981' : rd.plane === 'telemetry' ? '#38bdf8' : (isDark ? '#94a3b8' : '#64748b'));
      var conduitAttrs = {
        d: dGround,
        fill: 'none',
        stroke: col,
        'stroke-width': isFocused ? '2.1' : '1.45',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-opacity': muted ? '0.14' : (isFocused ? '0.96' : (isDark ? '0.52' : '0.48'))
      };
      if (!isFocused && (rd.plane === 'async' || rd.plane === 'telemetry')) {
        conduitAttrs['stroke-dasharray'] = '5 4';
      }
      svgEl('path', conduitAttrs, gRoads);
    });

    // -------------------------------------------------------------------------
    // Layer 4: 23 True 2D-to-3D Architectural & Hardware Sculptures
    // -------------------------------------------------------------------------
    function drawServicePod(g, qu, qv, z0, pal, b) {
      // Apple Mac-Studio-grade 3D Compute Pod with sunlit isometric 2D tech glyph badge
      drawBoxQ(g, qu, qv, 19.5, 17.5, z0, z0 + 3.5, baseTop, baseLeft, baseRight, wallLine);
      drawBoxQ(g, qu, qv, 23, 21, z0 + 3.5, z0 + 22.5, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu, qv, 23.4, 21.4, z0 + 22.5, z0 + 25.5, pal.bright, pal.mid, pal.deep, wallLine);
      drawBoxQ(g, qu, qv, 21.5, 19.5, z0 + 25.5, z0 + 29.5, wallTop, wallLeft, wallRight, wallLine);

      // Front-left status LED slot
      var l0 = projQ(qu - 7, qv + 21.3, z0 + 14), l1 = projQ(qu + 7, qv + 21.3, z0 + 14);
      svgEl('line', { x1: l0.x.toFixed(1), y1: l0.y.toFixed(1), x2: l1.x.toFixed(1), y2: l1.y.toFixed(1), stroke: pal.bright, 'stroke-width': '2.2', 'stroke-linecap': 'round' }, g);

      // Micro-3D hardware sub-accents preserving exact domain identity
      if (b.podVariant === 'ledger') {
        drawBoxQ(g, qu, qv, 18.5, 16.5, z0 + 29.5, z0 + 31.8, wallTop, wallLeft, wallRight, pal.main);
        drawIsoDeckBadgeQ(g, qu, qv, z0 + 32.1, 14, 13, b.glyph, pal, 20.5);
      } else {
        drawIsoDeckBadgeQ(g, qu, qv, z0 + 29.8, 14.5, 13.5, b.glyph, pal, 21);
      }

      if (b.podVariant === 'cargo') {
        drawBoxQ(g, qu + 14.5, qv - 12.5, 4.2, 4.2, z0 + 29.5, z0 + 36.5, pal.bright, pal.mid, pal.deep, '#ffffff');
        drawBoxQ(g, qu + 14.5, qv - 4.5, 3.6, 3.6, z0 + 29.5, z0 + 35, wallTop, wallLeft, wallRight, pal.main);
      } else if (b.podVariant === 'mail') {
        var mBase = projQ(qu - 15.5, qv - 13.5, z0 + 29.8);
        var mTip = projQ(qu - 15.5, qv - 13.5, z0 + 42);
        svgEl('line', { x1: mBase.x.toFixed(1), y1: mBase.y.toFixed(1), x2: mTip.x.toFixed(1), y2: mTip.y.toFixed(1), stroke: pal.main, 'stroke-width': '1.8' }, g);
        svgEl('circle', { cx: mTip.x.toFixed(1), cy: mTip.y.toFixed(1), r: '5.5', fill: pal.bright, 'fill-opacity': '0.25' }, g);
        svgEl('circle', { cx: mTip.x.toFixed(1), cy: mTip.y.toFixed(1), r: '2.6', fill: pal.bright, stroke: '#ffffff', 'stroke-width': '0.9' }, g);
      } else if (b.podVariant === 'search') {
        var sRing = projQ(qu + 14.5, qv - 12.5, z0 + 33);
        svgEl('ellipse', { cx: sRing.x.toFixed(1), cy: sRing.y.toFixed(1), rx: '5.5', ry: (5.5 * pitchY).toFixed(1), fill: pal.bright, 'fill-opacity': '0.22', stroke: pal.main, 'stroke-width': '1.3' }, g);
      }
    }

    function drawDbPlatter(g, qu, qv, z0, palKey, pal, b) {
      // Exact 3D extrusion of the 2D 3-Tier Database Cylinder Icon!
      drawBoxQ(g, qu, qv, 20, 20, z0, z0 + 4, baseTop, baseLeft, baseRight, wallLine);
      var grad = 'url(#nx-silo-' + palKey + ')';
      var tiers = [
        { zA: 4, zB: 17.5, neck: true },
        { zA: 21, zB: 34.5, neck: true },
        { zA: 38, zB: 52, neck: false }
      ];
      tiers.forEach(function(t) {
        drawVertCylinderQ(g, qu, qv, 22.5, z0 + t.zA, z0 + t.zB, grad, t.neck ? pal.mid : wallTop, isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)');
        // Glowing front platter status LED arc
        var ledC = projQ(qu, qv, z0 + (t.zA + t.zB) / 2);
        var ry = Math.max(3.6, 22.5 * pitchY * 0.92);
        var arcD = 'M ' + (ledC.x - 11).toFixed(1) + ' ' + (ledC.y + ry * 0.86).toFixed(1) +
                   ' Q ' + ledC.x.toFixed(1) + ' ' + (ledC.y + ry * 1.08).toFixed(1) + ' ' + (ledC.x + 11).toFixed(1) + ' ' + (ledC.y + ry * 0.86).toFixed(1);
        svgEl('path', { d: arcD, fill: 'none', stroke: '#ffffff', 'stroke-opacity': '0.88', 'stroke-width': '2.1', 'stroke-linecap': 'round' }, g);
        if (t.neck) {
          drawVertCylinderQ(g, qu, qv, 16.5, z0 + t.zB, z0 + t.zB + 3.6, pal.dark, pal.deep, 'none');
        }
      });
      // Sunlit top platter emblem
      var topC = projQ(qu, qv, z0 + 52.3);
      var topRy = Math.max(3.6, 16 * pitchY * 0.92);
      svgEl('ellipse', {
        cx: topC.x.toFixed(1), cy: topC.y.toFixed(1), rx: '16', ry: topRy.toFixed(1),
        fill: pal.main, 'fill-opacity': isDark ? '0.28' : '0.13', stroke: pal.main, 'stroke-opacity': '0.45', 'stroke-width': '1'
      }, g);
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 52.6, 16.5, isDark ? pal.bright : pal.deep, 2.0, 'top');
    }

    function drawCacheDiamonds(g, qu, qv, z0, pal, b) {
      // Exact 3D extrusion of the 2D Redis 3-Stacked-Diamonds Layers Icon!
      drawBoxQ(g, qu, qv, 15, 15, z0, z0 + 4, baseTop, baseLeft, baseRight, wallLine);
      drawBoxQ(g, qu, qv, 8.5, 8.5, z0 + 4, z0 + 31, pal.dark, pal.deep, pal.dark, 'none');
      [5.5, 17, 28.5].forEach(function(zb, idx) {
        var isTop = idx === 2;
        drawBoxQ(g, qu, qv, 22, 22, z0 + zb, z0 + zb + 2.2, pal.bright, pal.bright, pal.mid, 'none');
        drawBoxQ(
          g, qu, qv, 22, 22, z0 + zb + 2.2, z0 + zb + 7.2,
          isTop ? wallTop : (isDark ? '#253337' : '#ecfdf5'),
          isTop ? wallLeft : pal.mid,
          isTop ? wallRight : pal.deep,
          pal.main
        );
      });
      drawIsoDeckBadgeQ(g, qu, qv, z0 + 36, 13.5, 13.5, b.glyph, pal, 19.5);
    }

    function drawOlapColumns(g, qu, qv, z0, pal) {
      // Exact 3D extrusion of the 2D ClickHouse Columnar Analytics Bars Icon!
      drawBoxQ(g, qu, qv, 23, 21, z0, z0 + 9, wallTop, wallLeft, wallRight, wallLine);
      var cols = [
        { du: -10.5, dv: -8.5, h: 18, cTop: pal.mid, cL: pal.main, cR: pal.deep },
        { du: 2.5,   dv: -8.5, h: 29, cTop: pal.bright, cL: pal.mid, cR: pal.main },
        { du: -10.5, dv: 5.5,  h: 37, cTop: pal.bright, cL: pal.mid, cR: pal.deep },
        { du: 7.5,   dv: 6.5,  h: 49, cTop: '#ffffff', cL: pal.bright, cR: pal.main }
      ];
      cols.sort(function(a, bCol) {
        return projQ(qu + a.du, qv + a.dv, z0 + 9).depth - projQ(qu + bCol.du, qv + bCol.dv, z0 + 9).depth;
      });
      cols.forEach(function(col) {
        drawBoxQ(g, qu + col.du, qv + col.dv, 5.6, 5.6, z0 + 9, z0 + 9 + col.h, col.cTop, col.cL, col.cR, isDark ? 'rgba(255,255,255,0.25)' : 'rgba(15,23,42,0.16)');
      });
    }

    function drawObjectVault(g, qu, qv, z0, pal) {
      // Exact 3D extrusion of the 2D S3 Isometric Cube Vault Icon (2x2 + keystone 3D cube cluster!)
      drawBoxQ(g, qu, qv, 23.5, 22, z0, z0 + 9.5, wallTop, wallLeft, wallRight, wallLine);
      var cubes = [
        { du: -8.8, dv: -8.2 },
        { du: 8.8,  dv: -8.2 },
        { du: -8.8, dv: 8.2 },
        { du: 8.8,  dv: 8.2 }
      ];
      cubes.sort(function(a, bC) {
        return projQ(qu + a.du, qv + a.dv, z0 + 10).depth - projQ(qu + bC.du, qv + bC.dv, z0 + 10).depth;
      });
      cubes.forEach(function(c) {
        drawBoxQ(g, qu + c.du, qv + c.dv, 6.8, 6.8, z0 + 9.5, z0 + 24.5, pal.bright, pal.mid, pal.deep, '#ffffff');
      });
      // Crown keystone 3D cube
      drawBoxQ(g, qu, qv, 7.6, 7.6, z0 + 24.5, z0 + 41, '#ffffff', pal.bright, pal.main, pal.deep);
    }

    function drawQueuePipe(g, qu, qv, z0, pal, b) {
      // True 3D Horizontal Cylindrical FIFO Pipeline Tunnel matching 2D sw_queue!
      drawBoxQ(g, qu, qv, 18.5, 12.5, z0, z0 + 9.5, baseTop, baseLeft, baseRight, wallLine);
      var uBack = qu - 21.5, uFront = qu + 21.5;
      var zMid = z0 + 23.5, R = 13.2;
      var N = 18;
      function pipePt(uPos, th) {
        return projQ(uPos, qv + R * Math.cos(th), zMid + R * Math.sin(th));
      }

      // Back cylinder end-cap
      var backCap = [];
      for (var bi = 0; bi < N; bi++) backCap.push(pipePt(uBack, (bi / N) * Math.PI * 2));
      svgEl('polygon', { points: ptsStr(backCap), fill: pal.dark, stroke: wallLine, 'stroke-width': '0.8' }, g);

      // True 3D Phong-lit longitudinal barrel strips sorted by exact 3D camera ray depth
      var strips = [];
      for (var si = 0; si < N; si++) {
        var t0 = (si / N) * Math.PI * 2;
        var t1 = ((si + 1) / N) * Math.PI * 2;
        var tm = (t0 + t1) * 0.5;
        var midZ = zMid + R * Math.sin(tm);
        var midP = projQ(qu, qv + R * Math.cos(tm), midZ);
        var lit = 0.5 + 0.5 * Math.cos(tm - 0.36 * Math.PI);
        var col = lit > 0.86 ? (isDark ? pal.bright : '#f5f3ff')
                : lit > 0.62 ? pal.bright
                : lit > 0.36 ? pal.main
                : lit > 0.16 ? pal.deep
                : pal.dark;
        strips.push({
          camD: midP.depth + 2 * pitchY * midZ,
          pts: [pipePt(uBack, t0), pipePt(uFront, t0), pipePt(uFront, t1), pipePt(uBack, t1)],
          col: col
        });
      }
      strips.sort(function(a, bS) { return a.camD - bS.camD; });
      strips.forEach(function(st) {
        svgEl('polygon', { points: ptsStr(st.pts), fill: st.col, stroke: st.col, 'stroke-width': '0.45', 'stroke-linejoin': 'round' }, g);
      });

      // 3 glowing circumferential violet event ring bands around the horizontal barrel
      [-11, 0, 11].forEach(function(du) {
        var arcPts = [];
        for (var ai = -5; ai <= 14; ai++) {
          var ath = (ai / 24) * Math.PI * 2;
          var rp = projQ(qu + du, qv + (R + 0.35) * Math.cos(ath), zMid + (R + 0.35) * Math.sin(ath));
          arcPts.push((ai === -5 ? 'M ' : 'L ') + rp.x.toFixed(1) + ' ' + rp.y.toFixed(1));
        }
        svgEl('path', { d: arcPts.join(' '), fill: 'none', stroke: '#ffffff', 'stroke-opacity': '0.78', 'stroke-width': '1.9', 'stroke-linecap': 'round' }, g);
      });

      // Front-right circular FIFO intake/outtake portal flange + dark tunnel bore + glowing event orb
      var flangePts = [], borePts = [];
      for (var fi = 0; fi < N; fi++) {
        var fth = (fi / N) * Math.PI * 2;
        flangePts.push(projQ(uFront, qv + (R + 1.3) * Math.cos(fth), zMid + (R + 1.3) * Math.sin(fth)));
        borePts.push(projQ(uFront + 0.2, qv + (R * 0.72) * Math.cos(fth), zMid + (R * 0.72) * Math.sin(fth)));
      }
      svgEl('polygon', { points: ptsStr(flangePts), fill: pal.bright, stroke: '#ffffff', 'stroke-opacity': '0.85', 'stroke-width': '1.1' }, g);
      svgEl('polygon', { points: ptsStr(borePts), fill: '#100b20', stroke: pal.mid, 'stroke-width': '1' }, g);
      var orbP = projQ(uFront + 0.4, qv, zMid);
      svgEl('circle', { cx: orbP.x.toFixed(1), cy: orbP.y.toFixed(1), r: '5.5', fill: pal.bright, 'fill-opacity': '0.42' }, g);
      svgEl('circle', { cx: orbP.x.toFixed(1), cy: orbP.y.toFixed(1), r: '2.9', fill: '#ffffff' }, g);

      // Top horizontal sunlit emblem plaque embossed with exact 2D Kafka/Queue glyph
      drawBoxQ(g, qu - 2, qv, 9.5, 8.5, zMid + R - 1.2, zMid + R + 1.8, wallTop, wallLeft, wallRight, pal.main);
      drawIsoGlyphQ(g, b.glyph, qu - 2, qv, zMid + R + 2.1, 13.5, isDark ? pal.bright : pal.deep, 2.0, 'top');
    }

    function drawShieldBastion(g, qu, qv, z0, pal, b) {
      // Twin Flanking Titanium Pylons + Unobstructed 5-Sided 3D WAF Force-Shield Crest!
      drawBoxQ(g, qu, qv, 22, 22, z0, z0 + 7, baseTop, baseLeft, baseRight, wallLine);
      // Back-right flanking pylon
      drawBoxQ(g, qu - 2, qv - 16.5, 7.5, 4.8, z0 + 7, z0 + 36, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu - 2, qv - 16.5, 8.1, 5.3, z0 + 36, z0 + 39.2, pal.bright, pal.mid, pal.deep, wallLine);

      // Unobstructed 6-vertex 3D Sapphire Shield Barrier standing proudly between pylons (facing +u)
      var shB = qu + 1.5, shF = qu + 5.2;
      var shieldBack = [
        projQ(shB, qv - 11.5, z0 + 44),
        projQ(shB, qv,        z0 + 48),
        projQ(shB, qv + 11.5, z0 + 44),
        projQ(shB, qv + 9.5,  z0 + 23),
        projQ(shB, qv,        z0 + 11),
        projQ(shB, qv - 9.5,  z0 + 23)
      ];
      var shieldFront = [
        projQ(shF, qv - 11.5, z0 + 44),
        projQ(shF, qv,        z0 + 48),
        projQ(shF, qv + 11.5, z0 + 44),
        projQ(shF, qv + 9.5,  z0 + 23),
        projQ(shF, qv,        z0 + 11),
        projQ(shF, qv - 9.5,  z0 + 23)
      ];
      // Extruded 3D shield bevel rim (left & top edges visible)
      [[0, 1], [1, 2], [2, 3], [3, 4]].forEach(function(ed) {
        var i0 = ed[0], i1 = ed[1];
        svgEl('polygon', {
          points: ptsStr([shieldBack[i0], shieldBack[i1], shieldFront[i1], shieldFront[i0]]),
          fill: i0 >= 2 ? pal.mid : pal.bright,
          stroke: '#ffffff',
          'stroke-opacity': '0.55',
          'stroke-width': '0.8',
          'stroke-linejoin': 'round'
        }, g);
      });
      // Translucent glowing front shield face + crisp isometric Shield Checkmark glyph
      svgEl('polygon', {
        points: ptsStr(shieldFront),
        fill: isDark ? pal.main : '#eff6ff',
        'fill-opacity': isDark ? '0.52' : '0.92',
        stroke: pal.main,
        'stroke-width': '1.6',
        'stroke-linejoin': 'round'
      }, g);
      drawIsoGlyphQ(g, b.glyph, shF + 0.3, qv, z0 + 29.5, 21.5, isDark ? '#ffffff' : pal.main, 2.3, 'frontR');

      // Front-left flanking pylon
      drawBoxQ(g, qu - 2, qv + 16.5, 7.5, 4.8, z0 + 7, z0 + 36, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu - 2, qv + 16.5, 8.1, 5.3, z0 + 36, z0 + 39.2, pal.bright, pal.mid, pal.deep, wallLine);
    }

    function drawAuthVault(g, qu, qv, z0, pal, b) {
      // Exact 3D Extruded Cryptographic Padlock Sculpture matching the 2D Auth Padlock Icon!
      drawBoxQ(g, qu, qv, 21, 19, z0, z0 + 7.5, baseTop, baseLeft, baseRight, wallLine);
      // 3D Extruded Padlock Body
      drawBoxQ(g, qu, qv, 15.5, 9.5, z0 + 7.5, z0 + 31.5, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu, qv, 15.9, 9.9, z0 + 31.5, z0 + 34.5, pal.bright, pal.mid, pal.deep, wallLine);

      // Glowing keyhole & padlock glyph on sunlit front-left vault door (v = qv + 9.8)
      var kh = projQ(qu, qv + 10, z0 + 21);
      svgEl('circle', { cx: kh.x.toFixed(1), cy: kh.y.toFixed(1), r: '3.6', fill: pal.main }, g);
      var ks = projQ(qu, qv + 10, z0 + 15.5);
      svgEl('line', { x1: kh.x.toFixed(1), y1: kh.y.toFixed(1), x2: ks.x.toFixed(1), y2: ks.y.toFixed(1), stroke: pal.main, 'stroke-width': '2.6', 'stroke-linecap': 'round' }, g);

      // 3D Metallic U-Shackle Arch rising from top of padlock body (z = 34.5 .. 51)
      var shL0 = projQ(qu - 7.5, qv, z0 + 34.5), shL1 = projQ(qu - 7.5, qv, z0 + 44);
      var shR0 = projQ(qu + 7.5, qv, z0 + 34.5), shR1 = projQ(qu + 7.5, qv, z0 + 44);
      var shTop = projQ(qu, qv, z0 + 53.5);
      var archD = 'M ' + shL0.x.toFixed(1) + ' ' + shL0.y.toFixed(1) +
                  ' L ' + shL1.x.toFixed(1) + ' ' + shL1.y.toFixed(1) +
                  ' Q ' + shTop.x.toFixed(1) + ' ' + (shTop.y - 3).toFixed(1) + ' ' + shR1.x.toFixed(1) + ' ' + shR1.y.toFixed(1) +
                  ' L ' + shR0.x.toFixed(1) + ' ' + shR0.y.toFixed(1);
      svgEl('path', { d: archD, fill: 'none', stroke: isDark ? '#94a3b8' : '#475569', 'stroke-width': '5.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      svgEl('path', { d: archD, fill: 'none', stroke: isDark ? '#f8fafc' : '#e2e8f0', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      // Subtle glyph on plinth front
      if (b && b.glyph) drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 34.8, 11, '#ffffff', 1.8, 'top');
    }

    function drawGatewayRouter(g, qu, qv, z0, pal, b) {
      // 3D Multi-Port Traffic Multiplexer Switch Chassis (1 ingress -> 3 parallel egress port fins + 2D router glyph!)
      drawBoxQ(g, qu, qv, 20, 18.5, z0, z0 + 3.5, baseTop, baseLeft, baseRight, wallLine);
      drawBoxQ(g, qu, qv, 23.5, 21.5, z0 + 3.5, z0 + 19, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu, qv, 24, 22, z0 + 19, z0 + 22.5, pal.bright, pal.mid, pal.deep, wallLine);

      // 3 parallel egress port fins protruding on the +u face (matching the 3 right ports in the 2D router icon!)
      [-11, 0, 11].forEach(function(dv) {
        drawBoxRectQ(g, qu + 17, qv + dv - 3.2, qu + 25.5, qv + dv + 3.2, z0 + 22.5, z0 + 31, pal.bright, pal.mid, pal.deep, '#ffffff');
      });
      // Upper sunlit router switching deck embossed large with exact 1-to-3 Router Switch 2D glyph
      drawBoxQ(g, qu - 1.5, qv, 19.5, 18.5, z0 + 22.5, z0 + 35, wallTop, wallLeft, wallRight, wallLine);
      drawIsoDeckBadgeQ(g, qu - 1.5, qv, z0 + 35.3, 14, 13, b.glyph, pal, 21.5);
    }

    function drawClientBrowser(g, qu, qv, z0, pal, b) {
      // 3D Widescreen Studio Display Monolith matching Web Storefront Browser Icon!
      drawBoxQ(g, qu, qv, 11, 8.5, z0, z0 + 3.8, baseTop, baseLeft, baseRight, wallLine);
      drawBoxQ(g, qu, qv - 1, 3.8, 3, z0 + 3.8, z0 + 14.5, baseTop, baseLeft, baseRight, wallLine);
      // Upright widescreen display bezel facing front-left (+v)
      drawBoxQ(g, qu, qv, 23.5, 3.4, z0 + 13.5, z0 + 44.5, wallTop, wallLeft, wallRight, wallLine);

      // Glass viewport screen on front-left face (v = qv + 3.7)
      var sc0 = projQ(qu - 20.5, qv + 3.7, z0 + 41.5), sc1 = projQ(qu + 20.5, qv + 3.7, z0 + 41.5);
      var sc2 = projQ(qu + 20.5, qv + 3.7, z0 + 16.5), sc3 = projQ(qu - 20.5, qv + 3.7, z0 + 16.5);
      svgEl('polygon', {
        points: ptsStr([sc0, sc1, sc2, sc3]),
        fill: isDark ? '#0f172a' : '#eff6ff',
        stroke: pal.main,
        'stroke-width': '1.1'
      }, g);
      // Top browser toolbar strip + 3 traffic-light window dots
      var tb0 = projQ(qu - 20.5, qv + 3.8, z0 + 41.5), tb1 = projQ(qu + 20.5, qv + 3.8, z0 + 41.5);
      var tb2 = projQ(qu + 20.5, qv + 3.8, z0 + 37.2), tb3 = projQ(qu - 20.5, qv + 3.8, z0 + 37.2);
      svgEl('polygon', { points: ptsStr([tb0, tb1, tb2, tb3]), fill: pal.main, 'fill-opacity': isDark ? '0.55' : '0.18' }, g);
      var dotCols = ['#fb7185', '#fbbf24', '#34d399'];
      [-16.5, -13, -9.5].forEach(function(uo, idx) {
        var dp = projQ(qu + uo, qv + 3.9, z0 + 39.3);
        svgEl('circle', { cx: dp.x.toFixed(1), cy: dp.y.toFixed(1), r: '1.5', fill: dotCols[idx] }, g);
      });
      drawIsoGlyphQ(g, b.glyph, qu, qv + 4.0, z0 + 27, 17, isDark ? pal.bright : pal.main, 1.9, 'frontL');
    }

    function drawClientMobile(g, qu, qv, z0, pal) {
      // Twin 3D Upright Smartphone & Companion Tablet Slabs on Studio Dock (iOS & Android)
      drawBoxQ(g, qu, qv, 19, 15, z0, z0 + 4.5, baseTop, baseLeft, baseRight, wallLine);
      // Back companion tablet slab
      drawBoxQ(g, qu - 6.5, qv - 4, 10.5, 2.5, z0 + 4.5, z0 + 34, wallTop, wallLeft, wallRight, wallLine);
      var ts0 = projQ(qu - 15, qv - 1.2, z0 + 31.5), ts1 = projQ(qu + 2, qv - 1.2, z0 + 31.5);
      var ts2 = projQ(qu + 2, qv - 1.2, z0 + 7.5),   ts3 = projQ(qu - 15, qv - 1.2, z0 + 7.5);
      svgEl('polygon', { points: ptsStr([ts0, ts1, ts2, ts3]), fill: isDark ? '#1e1b4b' : '#e0e7ff', stroke: pal.mid, 'stroke-width': '0.9' }, g);

      // Front upright flagship 3D smartphone slab
      drawBoxQ(g, qu + 6, qv + 4.5, 8.8, 2.4, z0 + 4.5, z0 + 46.5, wallTop, wallLeft, wallRight, pal.main);
      var ps0 = projQ(qu - 1, qv + 7.2, z0 + 43.8), ps1 = projQ(qu + 13, qv + 7.2, z0 + 43.8);
      var ps2 = projQ(qu + 13, qv + 7.2, z0 + 7.8),  ps3 = projQ(qu - 1, qv + 7.2, z0 + 7.8);
      svgEl('polygon', {
        points: ptsStr([ps0, ps1, ps2, ps3]),
        fill: isDark ? '#0f172a' : '#eef2ff',
        stroke: pal.bright,
        'stroke-width': '1.1'
      }, g);
      // Dynamic Island camera pill & home indicator bar
      var di0 = projQ(qu + 4, qv + 7.4, z0 + 41.2), di1 = projQ(qu + 8, qv + 7.4, z0 + 41.2);
      svgEl('line', { x1: di0.x.toFixed(1), y1: di0.y.toFixed(1), x2: di1.x.toFixed(1), y2: di1.y.toFixed(1), stroke: pal.main, 'stroke-width': '2.2', 'stroke-linecap': 'round' }, g);
      var hm0 = projQ(qu + 3.5, qv + 7.4, z0 + 10.2), hm1 = projQ(qu + 8.5, qv + 7.4, z0 + 10.2);
      svgEl('line', { x1: hm0.x.toFixed(1), y1: hm0.y.toFixed(1), x2: hm1.x.toFixed(1), y2: hm1.y.toFixed(1), stroke: pal.bright, 'stroke-width': '1.8', 'stroke-linecap': 'round' }, g);
    }

    function drawPersonAvatar(g, qu, qv, z0, pal) {
      // 3D Sculpted Actor Bust on Cylindrical Pedestal matching 2D c4_person
      drawVertCylinderQ(g, qu, qv, 17.5, z0, z0 + 7, 'url(#nx-cloud-cyl)', wallTop, wallLine);
      drawBoxQ(g, qu, qv, 12.5, 7.5, z0 + 7, z0 + 27, pal.bright, pal.mid, pal.deep, '#ffffff');
      var hc = projQ(qu, qv, z0 + 37.5);
      svgEl('circle', { cx: hc.x.toFixed(1), cy: hc.y.toFixed(1), r: '9.2', fill: 'url(#nx-dome-grad)', stroke: pal.main, 'stroke-width': '1.3' }, g);
    }

    function drawCloudPlatform(g, qu, qv, z0, pal, b) {
      // 3D Volumetric Multi-Lobe Cloud Sculpture matching 2D sw_cloud + Isometric Endpoint Icon Medallion!
      var lobes = [
        { du: -9,  dv: -7, rx: 12.5, zTop: 21 },
        { du: 13,  dv: -3, rx: 13.5, zTop: 22.5 },
        { du: -13, dv: 5,  rx: 13.5, zTop: 22.5 },
        { du: 0,   dv: 1,  rx: 17,   zTop: 27 }
      ];
      lobes.sort(function(a, bL) {
        return projQ(qu + a.du, qv + a.dv, z0 + 4).depth - projQ(qu + bL.du, qv + bL.dv, z0 + 4).depth;
      });
      lobes.forEach(function(lb) {
        drawVertCylinderQ(g, qu + lb.du, qv + lb.dv, lb.rx, z0 + 3, z0 + lb.zTop, 'url(#nx-cloud-cyl)', wallTop, wallLine);
      });
      // Sunlit endpoint emblem medallion mounted on the central cloud crown
      var mc = projQ(qu, qv + 1, z0 + 27.4);
      var mry = Math.max(3.6, 13.5 * pitchY * 0.92);
      svgEl('ellipse', {
        cx: mc.x.toFixed(1), cy: mc.y.toFixed(1), rx: '13.5', ry: mry.toFixed(1),
        fill: pal.main, 'fill-opacity': isDark ? '0.28' : '0.14', stroke: pal.main, 'stroke-width': '1.1'
      }, g);
      drawIsoGlyphQ(g, b.glyph, qu, qv + 1, z0 + 27.8, 16.5, isDark ? pal.bright : pal.deep, 2.1, 'top');
    }

    function drawSagaOrchestrator(g, qu, qv, z0, pal, b) {
      // 3D State-Machine Triangle Sculpture matching the 2D 3-Node Temporal/Saga Workflow Icon!
      drawBoxQ(g, qu, qv, 19.5, 17.5, z0, z0 + 3.5, baseTop, baseLeft, baseRight, wallLine);
      drawBoxQ(g, qu, qv, 23, 21, z0 + 3.5, z0 + 22, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu, qv, 23.4, 21.4, z0 + 22, z0 + 25, pal.bright, pal.mid, pal.deep, wallLine);
      drawBoxQ(g, qu, qv, 20.5, 18.5, z0 + 25, z0 + 28.5, wallTop, wallLeft, wallRight, wallLine);
      drawIsoDeckBadgeQ(g, qu, qv, z0 + 28.8, 13, 12, b.glyph, pal, 19);

      // 3 elevated 3D state-machine nodes arranged in a triangle connected by glowing workflow beams!
      var nodes3 = [
        { u: qu - 11.5, v: qv - 8.5 },
        { u: qu + 12,   v: qv - 7.5 },
        { u: qu - 0.5,  v: qv + 11.5 }
      ];
      var beamPts = nodes3.map(function(n) { return projQ(n.u, n.v, z0 + 44); });
      svgEl('polygon', {
        points: ptsStr(beamPts),
        fill: pal.bright, 'fill-opacity': '0.14',
        stroke: pal.bright, 'stroke-width': '2.1', 'stroke-linejoin': 'round'
      }, g);
      nodes3.sort(function(a, bN) { return projQ(a.u, a.v, z0 + 30).depth - projQ(bN.u, bN.v, z0 + 30).depth; });
      nodes3.forEach(function(n) {
        var pBot = projQ(n.u, n.v, z0 + 28.5), pTop = projQ(n.u, n.v, z0 + 41);
        svgEl('line', { x1: pBot.x.toFixed(1), y1: pBot.y.toFixed(1), x2: pTop.x.toFixed(1), y2: pTop.y.toFixed(1), stroke: pal.main, 'stroke-width': '1.5', 'stroke-opacity': '0.65' }, g);
        drawVertCylinderQ(g, n.u, n.v, 5.2, z0 + 41, z0 + 47, 'url(#nx-silo-indigo)', '#ffffff', pal.main);
      });
    }

    function drawMlNeuralCore(g, qu, qv, z0, pal, b) {
      // 3D Tensor Accelerator Cube + Radiating Neural Core matching 2D Fraud Scoring ML Icon!
      drawBoxQ(g, qu, qv, 22, 20, z0, z0 + 9, wallTop, wallLeft, wallRight, wallLine);
      // Tinted dark-glass tensor processor block
      drawBoxQ(g, qu, qv, 16.5, 15.5, z0 + 9, z0 + 34, pal.mid, pal.deep, pal.dark, pal.bright);
      // Glowing horizontal neural bus bands across the tensor cube
      [17, 25].forEach(function(zb) {
        var bL0 = projQ(qu - 16.6, qv + 15.7, z0 + zb), bL1 = projQ(qu + 16.6, qv + 15.7, z0 + zb);
        var bR0 = projQ(qu + 16.7, qv + 15.6, z0 + zb), bR1 = projQ(qu + 16.7, qv - 15.6, z0 + zb);
        svgEl('line', { x1: bL0.x.toFixed(1), y1: bL0.y.toFixed(1), x2: bL1.x.toFixed(1), y2: bL1.y.toFixed(1), stroke: '#ffffff', 'stroke-opacity': '0.65', 'stroke-width': '1.4' }, g);
        svgEl('line', { x1: bR0.x.toFixed(1), y1: bR0.y.toFixed(1), x2: bR1.x.toFixed(1), y2: bR1.y.toFixed(1), stroke: '#ffffff', 'stroke-opacity': '0.45', 'stroke-width': '1.4' }, g);
      });
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 34.4, 21, '#ffffff', 2.15, 'top');
      // Levitating glowing neural node above tensor core
      var nc = projQ(qu, qv, z0 + 46.5);
      svgEl('circle', { cx: nc.x.toFixed(1), cy: nc.y.toFixed(1), r: '8.5', fill: pal.bright, 'fill-opacity': '0.26' }, g);
      svgEl('circle', { cx: nc.x.toFixed(1), cy: nc.y.toFixed(1), r: '4.2', fill: '#ffffff', stroke: pal.main, 'stroke-width': '1.6' }, g);
    }

    function drawOtelRadar(g, qu, qv, z0, pal, b) {
      // 3D Telemetry Console with OTLP Waveform Front Screen + Parabolic Receiver Dish!
      drawBoxQ(g, qu, qv, 23, 21, z0, z0 + 22, wallTop, wallLeft, wallRight, wallLine);
      drawBoxQ(g, qu, qv, 23.4, 21.4, z0 + 22, z0 + 25, pal.bright, pal.mid, pal.deep, wallLine);

      // Front-left oscilloscope screen displaying exact 2D OTLP Heartbeat Waveform glyph!
      var os0 = projQ(qu - 17.5, qv + 21.3, z0 + 19), os1 = projQ(qu + 17.5, qv + 21.3, z0 + 19);
      var os2 = projQ(qu + 17.5, qv + 21.3, z0 + 5.5), os3 = projQ(qu - 17.5, qv + 21.3, z0 + 5.5);
      svgEl('polygon', { points: ptsStr([os0, os1, os2, os3]), fill: isDark ? '#09151a' : '#ecfdf5', stroke: pal.main, 'stroke-width': '1' }, g);
      drawIsoGlyphQ(g, b.glyph, qu, qv + 21.6, z0 + 12.2, 16, isDark ? pal.bright : pal.deep, 2.1, 'frontL');

      // Angled 3D parabolic telemetry dish & focal receiver mast on top deck
      drawVertCylinderQ(g, qu, qv, 9, z0 + 25, z0 + 31, 'url(#nx-cloud-cyl)', wallTop, wallLine);
      var dc = projQ(qu, qv, z0 + 36);
      svgEl('ellipse', {
        cx: dc.x.toFixed(1), cy: dc.y.toFixed(1), rx: '17', ry: '9.5',
        transform: 'rotate(-16 ' + dc.x.toFixed(1) + ' ' + dc.y.toFixed(1) + ')',
        fill: 'url(#nx-dome-grad)', stroke: pal.main, 'stroke-width': '1.3'
      }, g);
      var tip = projQ(qu + 3, qv + 2, z0 + 48);
      svgEl('line', { x1: dc.x.toFixed(1), y1: dc.y.toFixed(1), x2: tip.x.toFixed(1), y2: tip.y.toFixed(1), stroke: pal.main, 'stroke-width': '1.8' }, g);
      svgEl('circle', { cx: tip.x.toFixed(1), cy: tip.y.toFixed(1), r: '3.4', fill: pal.bright, stroke: '#ffffff', 'stroke-width': '1' }, g);
    }

    function drawDocSigner(g, qu, qv, z0, pal) {
      // 3D Extruded Folded-Corner White Document Monolith + Glowing Cryptographic PAdES Seal!
      drawBoxQ(g, qu, qv, 19.5, 15.5, z0, z0 + 7, baseTop, baseLeft, baseRight, wallLine);
      // Extruded white document page slab standing upright (u in [-15..+15], v in [-3.6..+3.6], z in [7..45])
      drawBoxQ(g, qu, qv, 15, 3.6, z0 + 7, z0 + 45, '#ffffff', isDark ? '#f1f5f9' : '#ffffff', isDark ? '#94a3b8' : '#cbd5e1', pal.main);

      // Folded top-right dog-ear corner triangle on front-left document face (v = qv + 3.9)
      var f0 = projQ(qu + 7.5, qv + 3.9, z0 + 44.8);
      var f1 = projQ(qu + 14.8, qv + 3.9, z0 + 37.5);
      var f2 = projQ(qu + 7.5, qv + 3.9, z0 + 37.5);
      svgEl('polygon', { points: ptsStr([f0, f1, f2]), fill: pal.bright, stroke: pal.main, 'stroke-width': '0.95', 'stroke-linejoin': 'round' }, g);

      // Ruled document header & text lines on the 3D page
      var hl0 = projQ(qu - 10.5, qv + 3.9, z0 + 38.5), hl1 = projQ(qu + 2.5, qv + 3.9, z0 + 38.5);
      svgEl('line', { x1: hl0.x.toFixed(1), y1: hl0.y.toFixed(1), x2: hl1.x.toFixed(1), y2: hl1.y.toFixed(1), stroke: pal.main, 'stroke-width': '2.3', 'stroke-linecap': 'round' }, g);
      [32, 26.8, 21.6].forEach(function(lz, idx) {
        var tl0 = projQ(qu - 10.5, qv + 3.9, z0 + lz);
        var tl1 = projQ(qu + (idx === 2 ? 1.5 : 9.5), qv + 3.9, z0 + lz);
        svgEl('line', { x1: tl0.x.toFixed(1), y1: tl0.y.toFixed(1), x2: tl1.x.toFixed(1), y2: tl1.y.toFixed(1), stroke: '#94a3b8', 'stroke-width': '1.7', 'stroke-linecap': 'round' }, g);
      });

      // Glowing circular cryptographic signature seal + checkmark at bottom-right of document
      var sl = projQ(qu + 8.5, qv + 4.1, z0 + 15.5);
      svgEl('circle', { cx: sl.x.toFixed(1), cy: sl.y.toFixed(1), r: '5.6', fill: pal.main, stroke: '#ffffff', 'stroke-width': '1.2' }, g);
      svgEl('path', {
        d: 'M ' + (sl.x - 2.3).toFixed(1) + ' ' + sl.y.toFixed(1) + ' L ' + (sl.x - 0.5).toFixed(1) + ' ' + (sl.y + 1.9).toFixed(1) + ' L ' + (sl.x + 2.6).toFixed(1) + ' ' + (sl.y - 1.8).toFixed(1),
        fill: 'none', stroke: '#ffffff', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
      }, g);
    }

    // Universal 2D Flowchart Geometric Shape 3D Extrusions
    function drawDiamond3d(g, qu, qv, z0, pal, b) {
      var poly = [
        { u: qu, v: qv - 25 },
        { u: qu + 25, v: qv },
        { u: qu, v: qv + 25 },
        { u: qu - 25, v: qv }
      ];
      drawExtrudedPolygonQ(g, poly, z0, z0 + 18, wallTop, wallLeft, wallRight, pal.main);
      drawExtrudedPolygonQ(g, [
        { u: qu, v: qv - 21 },
        { u: qu + 21, v: qv },
        { u: qu, v: qv + 21 },
        { u: qu - 21, v: qv }
      ], z0 + 18, z0 + 21.5, pal.bright, pal.mid, pal.deep, '#ffffff');
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 21.9, 16, '#ffffff', 2.0, 'top');
    }

    function drawHexagon3d(g, qu, qv, z0, pal, b) {
      var poly = [];
      for (var i = 0; i < 6; i++) {
        var ang = (i / 6) * Math.PI * 2;
        poly.push({ u: qu + 23 * Math.cos(ang), v: qv + 23 * Math.sin(ang) });
      }
      drawExtrudedPolygonQ(g, poly, z0, z0 + 22, wallTop, wallLeft, wallRight, pal.main);
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 22.4, 18, isDark ? pal.bright : pal.deep, 2.1, 'top');
    }

    function drawParallelogram3d(g, qu, qv, z0, pal, b) {
      var poly = [
        { u: qu - 17, v: qv - 18 },
        { u: qu + 25, v: qv - 18 },
        { u: qu + 17, v: qv + 18 },
        { u: qu - 25, v: qv + 18 }
      ];
      drawExtrudedPolygonQ(g, poly, z0, z0 + 21, wallTop, wallLeft, wallRight, pal.main);
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 21.4, 18, isDark ? pal.bright : pal.deep, 2.05, 'top');
    }

    function drawPill3d(g, qu, qv, z0, pal, b) {
      var poly = [];
      var r = 13.5, halfRun = 11;
      for (var i = 0; i <= 8; i++) {
        var a1 = -Math.PI / 2 + (i / 8) * Math.PI;
        poly.push({ u: qu + halfRun + r * Math.cos(a1), v: qv + r * Math.sin(a1) });
      }
      for (var k = 0; k <= 8; k++) {
        var a2 = Math.PI / 2 + (k / 8) * Math.PI;
        poly.push({ u: qu - halfRun + r * Math.cos(a2), v: qv + r * Math.sin(a2) });
      }
      drawExtrudedPolygonQ(g, poly, z0, z0 + 21, wallTop, wallLeft, wallRight, pal.main);
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 21.4, 16.5, isDark ? pal.bright : pal.deep, 2.05, 'top');
    }

    function drawSticky3d(g, qu, qv, z0, pal, b) {
      drawBoxQ(
        g, qu, qv, 22, 20, z0, z0 + 9.5,
        isDark ? '#423315' : '#fef3c7',
        isDark ? '#33260e' : '#fde68a',
        isDark ? '#241a09' : '#f59e0b',
        pal.main
      );
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 9.9, 19, isDark ? '#fde68a' : '#92400e', 2.0, 'top');
    }

    function drawDisc3d(g, qu, qv, z0, palKey, pal, b) {
      drawVertCylinderQ(g, qu, qv, 20.5, z0, z0 + 19, 'url(#nx-silo-' + palKey + ')', wallTop, pal.main);
      drawIsoGlyphQ(g, b.glyph, qu, qv, z0 + 19.4, 16.5, isDark ? pal.bright : pal.deep, 2.05, 'top');
    }

    function drawModel3d(g, qu, qv, z0, palKey, pal, b) {
      var m = b.model3d || 'service_pod';
      if (m === 'db_platter') drawDbPlatter(g, qu, qv, z0, palKey, pal, b);
      else if (m === 'cache_diamonds') drawCacheDiamonds(g, qu, qv, z0, pal, b);
      else if (m === 'olap_columns') drawOlapColumns(g, qu, qv, z0, pal);
      else if (m === 'object_vault') drawObjectVault(g, qu, qv, z0, pal);
      else if (m === 'queue_pipe') drawQueuePipe(g, qu, qv, z0, pal, b);
      else if (m === 'shield_bastion') drawShieldBastion(g, qu, qv, z0, pal, b);
      else if (m === 'auth_vault') drawAuthVault(g, qu, qv, z0, pal, b);
      else if (m === 'gateway_router') drawGatewayRouter(g, qu, qv, z0, pal, b);
      else if (m === 'client_browser') drawClientBrowser(g, qu, qv, z0, pal, b);
      else if (m === 'client_mobile') drawClientMobile(g, qu, qv, z0, pal);
      else if (m === 'person_avatar') drawPersonAvatar(g, qu, qv, z0, pal);
      else if (m === 'cloud_platform') drawCloudPlatform(g, qu, qv, z0, pal, b);
      else if (m === 'saga_orchestrator') drawSagaOrchestrator(g, qu, qv, z0, pal, b);
      else if (m === 'ml_neural_core') drawMlNeuralCore(g, qu, qv, z0, pal, b);
      else if (m === 'otel_radar') drawOtelRadar(g, qu, qv, z0, pal, b);
      else if (m === 'doc_signer') drawDocSigner(g, qu, qv, z0, pal);
      else if (m === 'diamond_3d') drawDiamond3d(g, qu, qv, z0, pal, b);
      else if (m === 'hexagon_3d') drawHexagon3d(g, qu, qv, z0, pal, b);
      else if (m === 'parallelogram_3d') drawParallelogram3d(g, qu, qv, z0, pal, b);
      else if (m === 'pill_3d') drawPill3d(g, qu, qv, z0, pal, b);
      else if (m === 'sticky_3d') drawSticky3d(g, qu, qv, z0, pal, b);
      else if (m === 'disc_3d') drawDisc3d(g, qu, qv, z0, palKey, pal, b);
      else drawServicePod(g, qu, qv, z0, pal, b);
    }

    var gScene = svgEl('g', {}, isoSvg);
    var buildingLabels = [];
    var depthProps = [];

    cit.buildings.forEach(function(b) {
      var qp = toQ(b.u, b.v);
      var baseZ = b.districtId ? 6 : 0;
      var anchor = projQ(qp.u, qp.v, baseZ);
      depthProps.push({
        depth: anchor.depth,
        draw: function(parent) {
          var isSelected = state.selectedId === b.id;
          var dimmed = focusNodes && !focusNodes[b.id];
          var palKey = b.palette;
          var pal = PALETTES[palKey] || PALETTES.indigo;

          var bg = svgEl('g', {
            'data-iso-node': b.id,
            opacity: dimmed ? '0.26' : '1'
          }, parent);
          bg.onclick = function(ev) { ev.stopPropagation(); window.__nxClickNode(b.id); };

          // Soft ambient contact shadow
          var shPt = projQ(qp.u + 3, qp.v + 3, baseZ + 0.3);
          svgEl('ellipse', {
            cx: shPt.x.toFixed(1), cy: shPt.y.toFixed(1), rx: '27', ry: (27 * pitchY).toFixed(1),
            fill: isDark ? 'rgba(0,0,0,0.40)' : 'rgba(15,23,42,0.07)'
          }, bg);

          if (isSelected) {
            var basePt = projQ(qp.u, qp.v, baseZ + 0.6);
            svgEl('ellipse', {
              cx: basePt.x.toFixed(1), cy: basePt.y.toFixed(1), rx: '34', ry: (34 * pitchY).toFixed(1),
              fill: isDark ? 'rgba(96,165,250,0.14)' : 'rgba(37,99,235,0.10)',
              stroke: isDark ? '#60a5fa' : '#2563eb',
              'stroke-width': '1.5'
            }, bg);
          }

          drawModel3d(bg, qp.u, qp.v, baseZ, palKey, pal, b);

          var roofPt = projQ(qp.u, qp.v, baseZ + b.roofZ + 9);
          buildingLabels.push({
            id: b.id,
            label: b.label,
            x: roofPt.x,
            y: roofPt.y,
            pal: pal,
            selected: isSelected,
            dimmed: dimmed
          });
        }
      });
    });

    depthProps.sort(function(a, b) { return a.depth - b.depth; });
    depthProps.forEach(function(item) { item.draw(gScene); });

    // -------------------------------------------------------------------------
    // Layer 5: Minimalist Zone Header Pills & De-Collided Node Nameplates
    // -------------------------------------------------------------------------
    var gHud = svgEl('g', { 'class': 'nx-hud-layer' }, isoSvg);
    var placedBoxes = [];

    districtBanners.forEach(function(db) {
      var txtStr = db.label.length > 34 ? db.label.slice(0, 33) + '…' : db.label;
      var bw = Math.max(106, txtStr.length * 6.2 + 26);
      var bh = 21;
      var bx = db.pt.x - bw / 2, by = db.pt.y - bh / 2;
      placedBoxes.push({ x: bx - 3, y: by - 3, w: bw + 6, h: bh + 6 });
      trackPt(bx, by); trackPt(bx + bw, by + bh);

      svgEl('line', {
        x1: db.pt.x.toFixed(1), y1: (by + bh).toFixed(1),
        x2: db.basePt.x.toFixed(1), y2: db.basePt.y.toFixed(1),
        stroke: db.pal.main, 'stroke-width': '1', 'stroke-opacity': '0.28'
      }, gHud);

      svgEl('rect', {
        x: bx.toFixed(1), y: by.toFixed(1), width: bw.toFixed(1), height: String(bh), rx: '6.5',
        fill: isDark ? 'rgba(22, 25, 34, 0.95)' : 'rgba(255, 255, 255, 0.97)',
        stroke: isDark ? 'rgba(255, 255, 255, 0.14)' : db.pal.sideR,
        'stroke-width': '1'
      }, gHud);
      svgEl('circle', {
        cx: (bx + 10.5).toFixed(1), cy: (by + 10.5).toFixed(1), r: '3.1',
        fill: db.pal.main
      }, gHud);
      var bt = svgEl('text', {
        x: (bx + 18.5).toFixed(1), y: (by + 14.2).toFixed(1),
        fill: isDark ? '#f8fafc' : '#0f172a',
        'font-size': '10.4', 'font-weight': '640', 'letter-spacing': '-0.01em'
      }, gHud);
      bt.textContent = txtStr;
    });

    buildingLabels.sort(function(a, b) { return a.y - b.y; });
    buildingLabels.forEach(function(lbl) {
      var shortLbl = lbl.label.length > 22 ? lbl.label.slice(0, 21) + '…' : lbl.label;
      var pw = Math.max(76, shortLbl.length * 5.9 + 22);
      var ph = 19.5;
      var px = lbl.x - pw / 2;
      var py = lbl.y - ph;

      for (var iter = 0; iter < 6; iter++) {
        var hit = false;
        for (var j = 0; j < placedBoxes.length; j++) {
          var ob = placedBoxes[j];
          if (px < ob.x + ob.w + 4 && px + pw + 4 > ob.x && py < ob.y + ob.h + 3 && py + ph + 3 > ob.y) {
            py = ob.y - ph - 3;
            hit = true;
          }
        }
        if (!hit) break;
      }
      placedBoxes.push({ x: px, y: py, w: pw, h: ph });
      trackPt(px - 4, py - 4); trackPt(px + pw + 4, py + ph + 4);

      var lg = svgEl('g', {
        'data-iso-node': lbl.id,
        opacity: lbl.dimmed ? '0.24' : '1'
      }, gHud);
      lg.onclick = function(ev) { ev.stopPropagation(); window.__nxClickNode(lbl.id); };

      var pillFill = isDark ? 'rgba(20, 23, 32, 0.94)' : 'rgba(255, 255, 255, 0.96)';
      var pillStroke = lbl.selected
        ? (isDark ? '#60a5fa' : '#2563eb')
        : (isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(15, 23, 42, 0.11)');

      svgEl('rect', {
        x: px.toFixed(1), y: py.toFixed(1), width: pw.toFixed(1), height: ph.toFixed(1), rx: '6',
        fill: pillFill,
        stroke: pillStroke,
        'stroke-width': lbl.selected ? '1.5' : '0.95'
      }, lg);

      svgEl('circle', {
        cx: (px + 9).toFixed(1), cy: (py + ph / 2).toFixed(1), r: '2.8',
        fill: lbl.pal.main
      }, lg);

      var nt = svgEl('text', {
        x: (px + 16).toFixed(1), y: (py + 13.3).toFixed(1),
        fill: isDark ? '#f8fafc' : '#0f172a',
        'font-size': '9.9', 'font-weight': '590', 'letter-spacing': '-0.01em'
      }, lg);
      nt.textContent = shortLbl;
    });

    if (Number.isFinite(bounds.minX) && Number.isFinite(bounds.maxX)) {
      var padX = 36, padY = 28;
      var vbX = Math.floor(bounds.minX - padX);
      var vbY = Math.floor(bounds.minY - padY);
      var vbW = Math.ceil(bounds.maxX - bounds.minX + padX * 2);
      var vbH = Math.ceil(bounds.maxY - bounds.minY + padY * 2);
      isoSvg.setAttribute('viewBox', vbX + ' ' + vbY + ' ' + vbW + ' ' + vbH);
    }
  }

  function updateSelectionPill() {
    if (state.selectedId && DATA.nodeMeta[state.selectedId]) {
      var m = DATA.nodeMeta[state.selectedId];
      selPillText.innerHTML =
        '<strong>' + m.label + '</strong>' +
        (m.subtitle ? '<span style="color:var(--ink-3);margin-left:6px">' + m.subtitle + '</span>' : '');
      selPill.classList.add('visible');
    } else {
      selPill.classList.remove('visible');
    }
  }

  function refreshAll() {
    syncVisibleSlot();
    updateSelectionPill();

    if (state.view === '3D') {
      render3dScene();
      return;
    }

    var svg = currentSvg();
    if (!svg) return;
    svg.classList.remove('nx-dimmed');
    svg.querySelectorAll('.is-focus').forEach(function(el) { el.classList.remove('is-focus'); });

    if (state.selectedId) {
      var sid = state.selectedId;
      svg.classList.add('nx-dimmed');
      var ego = {}; ego[sid] = true;
      DATA.edgeMeta.forEach(function(em) {
        if (em.fromId === sid || em.toId === sid) {
          ego[em.fromId] = true; ego[em.toId] = true;
          var eg = svg.querySelector('[data-edge-id="' + em.id + '"]');
          var el = svg.querySelector('[data-edge-label-for="' + em.id + '"]');
          if (eg) eg.classList.add('is-focus');
          if (el) el.classList.add('is-focus');
        }
      });
      Object.keys(ego).forEach(function(nid) {
        var ng = svg.querySelector('[data-node-id="' + nid + '"]');
        if (ng) ng.classList.add('is-focus');
      });
    }
  }

  window.setView = function(v) {
    state.view = v === '3D' ? '3D' : (v === 'L1' ? 'L1' : 'L2');
    refreshAll();
  };

  window.__nxClickNode = function(nid) {
    if (!DATA.nodeMeta[nid]) return;
    state.selectedId = state.selectedId === nid ? null : nid;
    refreshAll();
  };

  // Bind 2D SVG clicks across light & dark slots
  ['light', 'dark'].forEach(function(th) {
    var slot = document.getElementById('slot-L2-' + th);
    if (slot) {
      slot.querySelectorAll('[data-node-id]').forEach(function(g) {
        if (g.hasAttribute('data-boundary-id')) return;
        g.addEventListener('click', function(ev) {
          ev.stopPropagation();
          window.__nxClickNode(g.getAttribute('data-node-id'));
        });
      });
    }
    var s1 = document.getElementById('slot-L1-' + th);
    if (s1) {
      s1.querySelectorAll('[data-node-id]').forEach(function(g) {
        g.addEventListener('click', function(ev) {
          ev.stopPropagation();
          window.setView('L2');
        });
      });
    }
  });

  refreshAll();
})();
</script>
</body>
</html>`;
}

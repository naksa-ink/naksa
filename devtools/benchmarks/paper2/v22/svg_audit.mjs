// Universal Chromium SVG geometry auditor (identical predicates for all engines).
/**
 * Universal Chromium SVG Geometry Auditor (`SVGPathElement.getPointAtLength()`)
 * measuring all 4 engines on the EXACT same graph with identical geometric predicates:
 *   1. `edgeThroughNodeHits`: distinct (edge, unrelated leaf-node box) collisions.
 *   2. `sampledEdgePairCrossings`: non-endpoint-sharing edge-pair intersections.
 *   3. `width`, `height`, `aspectRatio`.
 */
export async function auditRenderedSvgInPage(page, svgMarkup, kind) {
  return page.evaluate(
    ({ svg, engineKind }) => {
      const host = document.getElementById('audit');
      host.innerHTML = svg;
      const svgEl = host.querySelector('svg');
      if (!svgEl) return { error: 'no svg' };
      const sRect = svgEl.getBoundingClientRect();
      const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
      const vw = vb && vb.width ? vb.width : sRect.width;
      const vh = vb && vb.height ? vb.height : sRect.height;
      const sx = sRect.width > 0 ? vw / sRect.width : 1;
      const sy = sRect.height > 0 ? vh / sRect.height : 1;

      const toLogicalRect = (el) => {
        const r = el.getBoundingClientRect();
        return {
          x: (r.left - sRect.left) * sx,
          y: (r.top - sRect.top) * sy,
          w: r.width * sx,
          h: r.height * sy,
        };
      };

      const nodeBoxes = [];
      if (engineKind === 'mermaid') {
        for (const g of svgEl.querySelectorAll('g.node')) {
          const b = toLogicalRect(g);
          if (b.w > 8 && b.h > 8) nodeBoxes.push(b);
        }
      } else if (engineKind === 'd2') {
        const candRects = [];
        for (const g of svgEl.querySelectorAll('g.shape')) {
          const b = toLogicalRect(g);
          if (b.w > 12 && b.h > 12) candRects.push(b);
        }
        for (let i = 0; i < candRects.length; i++) {
          const a = candRects[i];
          const enclosesAnother = candRects.some(
            (b, j) =>
              i !== j &&
              a.x <= b.x + 2 &&
              a.y <= b.y + 2 &&
              a.x + a.w >= b.x + b.w - 2 &&
              a.y + a.h >= b.y + b.h - 2 &&
              a.w * a.h > b.w * b.h * 1.3,
          );
          if (!enclosesAnother) nodeBoxes.push(a);
        }
      } else {
        // Naksa leaf nodes: `[data-node-id]:not([data-boundary-id])`
        for (const g of svgEl.querySelectorAll('[data-node-id]:not([data-boundary-id])')) {
          const b = toLogicalRect(g);
          if (b.w > 12 && b.h > 12) nodeBoxes.push(b);
        }
      }

      let pathEls = [];
      if (engineKind === 'mermaid') {
        pathEls = Array.from(svgEl.querySelectorAll('g.edgePaths path, path.flowchart-link'));
      } else if (engineKind === 'd2') {
        pathEls = Array.from(svgEl.querySelectorAll('g.connection > path'));
        if (pathEls.length === 0) {
          pathEls = Array.from(svgEl.querySelectorAll('path[marker-end], path[marker-start]'));
        }
      } else {
        // Naksa edge main wire path inside `g[data-edge-id]`
        pathEls = Array.from(svgEl.querySelectorAll('g[data-edge-id] > path:first-of-type'));
      }

      const svgCtm = svgEl.getScreenCTM();
      const pt = svgEl.createSVGPoint();
      const toLogicalPt = (el, x, y) => {
        pt.x = x;
        pt.y = y;
        const ctm = el.getScreenCTM();
        if (!ctm || !svgCtm) return { x, y };
        const sp = pt.matrixTransform(ctm);
        return {
          x: (sp.x - sRect.left) * sx,
          y: (sp.y - sRect.top) * sy,
        };
      };

      const polylines = [];
      for (const pel of pathEls) {
        if (typeof pel.getTotalLength !== 'function') continue;
        let len = 0;
        try {
          len = pel.getTotalLength();
        } catch {
          continue;
        }
        if (len < 8) continue;
        const steps = Math.max(10, Math.min(96, Math.ceil(len / 10)));
        const pts = [];
        for (let s = 0; s <= steps; s++) {
          const p = pel.getPointAtLength((len * s) / steps);
          pts.push(toLogicalPt(pel, p.x, p.y));
        }
        polylines.push(pts);
      }

      const nearBox = (p, b, pad) =>
        p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;
      const strictlyInsideBox = (p, b, inset) =>
        p.x > b.x + inset && p.x < b.x + b.w - inset && p.y > b.y + inset && p.y < b.y + b.h - inset;

      let edgeThroughNodeHits = 0;
      for (const pts of polylines) {
        const pStart = pts[0];
        const pEnd = pts[pts.length - 1];
        for (const nb of nodeBoxes) {
          if (nearBox(pStart, nb, 14) || nearBox(pEnd, nb, 14)) continue;
          let hit = false;
          for (let i = 1; i < pts.length - 1; i++) {
            if (strictlyInsideBox(pts[i], nb, 4)) {
              hit = true;
              break;
            }
          }
          if (hit) edgeThroughNodeHits++;
        }
      }

      const cross2 = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      let sampledCrossings = 0;
      for (let i = 0; i < polylines.length; i++) {
        const pi = polylines[i];
        const iS = pi[0], iE = pi[pi.length - 1];
        for (let j = i + 1; j < polylines.length; j++) {
          const pj = polylines[j];
          const jS = pj[0], jE = pj[pj.length - 1];
          // Exclude intentional manifold trunks that share the exact same source or target terminal
          if (dist(iS, jS) < 22 || dist(iE, jE) < 22 || dist(iS, jE) < 18 || dist(iE, jS) < 18) {
            continue;
          }
          let pairCrossed = false;
          for (let a = 0; a < pi.length - 1 && !pairCrossed; a++) {
            const p1 = pi[a], p2 = pi[a + 1];
            for (let b = 0; b < pj.length - 1; b++) {
              const q1 = pj[b], q2 = pj[b + 1];
              if (
                Math.max(p1.x, p2.x) < Math.min(q1.x, q2.x) ||
                Math.max(q1.x, q2.x) < Math.min(p1.x, p2.x) ||
                Math.max(p1.y, p2.y) < Math.min(q1.y, q2.y) ||
                Math.max(q1.y, q2.y) < Math.min(p1.y, p2.y)
              ) {
                continue;
              }
              const d1 = cross2(p1, p2, q1);
              const d2 = cross2(p1, p2, q2);
              const d3 = cross2(q1, q2, p1);
              const d4 = cross2(q1, q2, p2);
              if (((d1 > 0.5 && d2 < -0.5) || (d1 < -0.5 && d2 > 0.5)) &&
                  ((d3 > 0.5 && d4 < -0.5) || (d3 < -0.5 && d4 > 0.5))) {
                sampledCrossings++;
                pairCrossed = true;
                break;
              }
            }
          }
        }
      }

      return {
        width: Math.round(vw),
        height: Math.round(vh),
        aspectRatio: Number((Math.max(vw / Math.max(1, vh), vh / Math.max(1, vw))).toFixed(2)),
        detectedLeafBoxes: nodeBoxes.length,
        detectedEdgePaths: polylines.length,
        edgeThroughNodeHits,
        sampledEdgePairCrossings: sampledCrossings,
      };
    },
    { svg: svgMarkup, engineKind: kind },
  );
}


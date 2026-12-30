import type { AlignGuide, DiagramNode, Rect } from '../types.js';

export interface SnapResult {
  dx: number;
  dy: number;
  guides: AlignGuide[];
}

export function computeSmartSnap(
  movingBox: Rect,
  otherNodes: DiagramNode[],
  zoom: number,
  gridStep = 16,
  snapToGrid = true,
): SnapResult {
  const threshold = 6 / Math.max(0.4, zoom);

  const mLeft = movingBox.x;
  const mCenterX = movingBox.x + movingBox.w / 2;
  const mRight = movingBox.x + movingBox.w;
  const mTop = movingBox.y;
  const mCenterY = movingBox.y + movingBox.h / 2;
  const mBottom = movingBox.y + movingBox.h;

  let bestDx: number | null = null;
  let bestDistX = threshold + 1;
  let guideX: AlignGuide | null = null;

  let bestDy: number | null = null;
  let bestDistY = threshold + 1;
  let guideY: AlignGuide | null = null;

  for (const n of otherNodes) {
    const nLeft = n.x;
    const nCenterX = n.x + n.w / 2;
    const nRight = n.x + n.w;
    const nTop = n.y;
    const nCenterY = n.y + n.h / 2;
    const nBottom = n.y + n.h;

    const xPairs: Array<[number, number]> = [
      [mCenterX, nCenterX],
      [mLeft, nLeft],
      [mRight, nRight],
      [mLeft, nRight],
      [mRight, nLeft],
    ];
    for (const [mVal, nVal] of xPairs) {
      const d = Math.abs(nVal - mVal);
      if (d < bestDistX) {
        bestDistX = d;
        bestDx = nVal - mVal;
        guideX = {
          axis: 'x',
          pos: nVal,
          from: Math.min(mTop, nTop) - 24,
          to: Math.max(mBottom, nBottom) + 24,
        };
      }
    }

    const yPairs: Array<[number, number]> = [
      [mCenterY, nCenterY],
      [mTop, nTop],
      [mBottom, nBottom],
      [mTop, nBottom],
      [mBottom, nTop],
    ];
    for (const [mVal, nVal] of yPairs) {
      const d = Math.abs(nVal - mVal);
      if (d < bestDistY) {
        bestDistY = d;
        bestDy = nVal - mVal;
        guideY = {
          axis: 'y',
          pos: nVal,
          from: Math.min(mLeft, nLeft) - 24,
          to: Math.max(mRight, nRight) + 24,
        };
      }
    }
  }

  const guides: AlignGuide[] = [];
  let dx = 0;
  let dy = 0;

  if (bestDx !== null && guideX) {
    dx = bestDx;
    guides.push(guideX);
  } else if (snapToGrid && gridStep > 1) {
    dx = Math.round(movingBox.x / gridStep) * gridStep - movingBox.x;
  }

  if (bestDy !== null && guideY) {
    dy = bestDy;
    guides.push(guideY);
  } else if (snapToGrid && gridStep > 1) {
    dy = Math.round(movingBox.y / gridStep) * gridStep - movingBox.y;
  }

  return { dx, dy, guides };
}

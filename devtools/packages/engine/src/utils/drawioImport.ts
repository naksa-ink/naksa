import type { Connector, DiagramNode, ShapeKind } from '../types.js';

function inferShapeFromStyle(style: string): ShapeKind {
  const s = style.toLowerCase();
  if (s.includes('rhombus')) return 'decision';
  if (s.includes('cylinder')) return 'database';
  if (s.includes('ellipse') || s.includes('doubleellipse')) return 'circle_event';
  if (s.includes('document')) return 'document';
  if (s.includes('parallelogram')) return 'io_data';
  if (s.includes('hexagon')) return 'preparation';
  if (s.includes('cloud')) return 'sw_cloud';
  if (s.includes('actor') || s.includes('umlactor')) return 'c4_person';
  if (s.includes('swimlane')) return 'swimlane';
  if (s.includes('rounded=1') && s.includes('arcsize=50')) return 'terminator';
  if (s.includes('rounded=1')) return 'rounded_process';
  return 'process';
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function stripHtmlTags(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .trim();
}

function escapeXmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface ParsedMxCell {
  attrs: Record<string, string>;
  geometry?: Record<string, string>;
}

function parseAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrSource)) !== null) {
    const key = m[1];
    const val = m[2] !== undefined ? m[2] : (m[3] ?? '');
    attrs[key] = decodeXmlEntities(val);
  }
  return attrs;
}

/**
 * Pure-JS XML scanner for draw.io <mxCell> and nested <mxGeometry> elements.
 * Zero browser DOM globals (works 100% in Node.js).
 */
function extractMxCells(xmlText: string): ParsedMxCell[] {
  const cells: ParsedMxCell[] = [];
  // Matches either self-closing <mxCell ... /> or paired <mxCell ...>...</mxCell>
  const cellRe = /<mxCell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxCell>)/gi;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(xmlText)) !== null) {
    const attrs = parseAttributes(m[1] || '');
    const inner = m[2] || '';
    let geometry: Record<string, string> | undefined;
    if (inner) {
      const geomMatch = inner.match(/<mxGeometry\b([^>]*?)(?:\/>|>)/i);
      if (geomMatch) {
        geometry = parseAttributes(geomMatch[1] || '');
      }
    }
    cells.push({ attrs, geometry });
  }
  return cells;
}

/**
 * Parses uncompressed draw.io (.drawio / .xml) mxGraphModel XML into Naksa DiagramNodes & Connectors.
 * 100% DOM-free pure TypeScript implementation.
 */
export function parseDrawioXml(xmlText: string): {
  nodes: DiagramNode[];
  connectors: Connector[];
} {
  const cells = extractMxCells(xmlText);

  const idMap = new Map<string, string>();
  const nodes: DiagramNode[] = [];
  const connectors: Connector[] = [];

  for (const cell of cells) {
    const cellId = cell.attrs.id || '';
    const isVertex = cell.attrs.vertex === '1';
    if (!isVertex || !cell.geometry) continue;
    const x = Number(cell.geometry.x || 0);
    const y = Number(cell.geometry.y || 0);
    const w = Math.max(64, Number(cell.geometry.width || 140));
    const h = Math.max(36, Number(cell.geometry.height || 60));
    const style = cell.attrs.style || '';
    const label = stripHtmlTags(cell.attrs.value || '') || 'Node';
    const newId = `nd-${cellId || nodes.length + 1}`;
    idMap.set(cellId, newId);

    nodes.push({
      id: newId,
      kind: 'diagram_node',
      shape: inferShapeFromStyle(style),
      label,
      color: 'neutral',
      x: Math.round(x),
      y: Math.round(y),
      w: Math.round(w),
      h: Math.round(h),
    });
  }

  for (const cell of cells) {
    if (cell.attrs.edge !== '1') continue;
    const src = cell.attrs.source || '';
    const dst = cell.attrs.target || '';
    const fromId = idMap.get(src);
    const toId = idMap.get(dst);
    if (!fromId || !toId) continue;
    const style = (cell.attrs.style || '').toLowerCase();
    const label = stripHtmlTags(cell.attrs.value || '');
    connectors.push({
      id: `edge-${connectors.length + 1}`,
      kind: 'connector',
      fromId,
      toId,
      fromPort: 'auto',
      toPort: 'auto',
      label: label || undefined,
      routing: style.includes('curved=1') ? 'curved' : 'ortho',
      dash: style.includes('dashed=1') ? 'dashed' : 'solid',
      width: 1.75,
      startMarker: 'none',
      endMarker: style.includes('endarrow=none') ? 'none' : 'arrow',
    });
  }

  // Center imported diagram around origin
  if (nodes.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x + n.w);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y + n.h);
    }
    const cx = Math.round((minX + maxX) / 2);
    const cy = Math.round((minY + maxY) / 2);
    for (const n of nodes) {
      n.x -= cx;
      n.y -= cy;
    }
  }

  return { nodes, connectors };
}

function shapeToDrawioStyle(shape: string): string {
  switch (shape) {
    case 'decision':
    case 'legal_clause':
      return 'rhombus;whiteSpace=wrap;html=1;';
    case 'database':
    case 'civil_tank':
      return 'shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;size=12;';
    case 'circle_event':
      return 'ellipse;whiteSpace=wrap;html=1;';
    case 'document':
      return 'shape=document;whiteSpace=wrap;html=1;';
    case 'io_data':
      return 'shape=parallelogram;whiteSpace=wrap;html=1;';
    case 'preparation':
    case 'sw_gateway':
      return 'shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;';
    case 'sw_cloud':
      return 'ellipse;shape=cloud;whiteSpace=wrap;html=1;';
    case 'c4_person':
      return 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;';
    case 'terminator':
      return 'rounded=1;arcSize=50;whiteSpace=wrap;html=1;';
    case 'rounded_process':
      return 'rounded=1;whiteSpace=wrap;html=1;';
    default:
      return 'rounded=1;whiteSpace=wrap;html=1;';
  }
}

/**
 * Exports a Naksa scene graph to uncompressed draw.io (.drawio) mxfile XML.
 */
export function exportGraphToDrawioXml(
  nodes: DiagramNode[],
  connectors: Connector[],
  title = 'Naksa Diagram',
): string {
  const cellIdByNodeId = new Map<string, string>();
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<mxfile host="naksa" type="device">`,
    `  <diagram name="${escapeXmlAttr(title)}" id="naksa-page-1">`,
    '    <mxGraphModel dx="1000" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827">',
    '      <root>',
    '        <mxCell id="0" />',
    '        <mxCell id="1" parent="0" />',
  ];

  let nextId = 2;
  for (const n of nodes) {
    const cid = String(nextId++);
    cellIdByNodeId.set(n.id, cid);
    const style = shapeToDrawioStyle(n.shape);
    lines.push(
      `        <mxCell id="${cid}" value="${escapeXmlAttr(n.label)}" style="${escapeXmlAttr(style)}" vertex="1" parent="1">`,
      `          <mxGeometry x="${Math.round(n.x)}" y="${Math.round(n.y)}" width="${Math.round(n.w)}" height="${Math.round(n.h)}" as="geometry" />`,
      '        </mxCell>',
    );
  }

  for (const c of connectors) {
    if (!c.fromId || !c.toId) continue;
    const src = cellIdByNodeId.get(c.fromId);
    const dst = cellIdByNodeId.get(c.toId);
    if (!src || !dst) continue;
    const cid = String(nextId++);
    const styleParts = ['edgeStyle=orthogonalEdgeStyle', 'rounded=1', 'orthogonalLoop=1', 'jettySize=auto', 'html=1'];
    if (c.routing === 'curved') styleParts.push('curved=1');
    if (c.dash === 'dashed' || c.dash === 'dotted') styleParts.push('dashed=1');
    if (c.endMarker === 'none') styleParts.push('endArrow=none');
    lines.push(
      `        <mxCell id="${cid}" value="${escapeXmlAttr(c.label || '')}" style="${escapeXmlAttr(styleParts.join(';') + ';')}" edge="1" parent="1" source="${src}" target="${dst}">`,
      '          <mxGeometry relative="1" as="geometry" />',
      '        </mxCell>',
    );
  }

  lines.push('      </root>', '    </mxGraphModel>', '  </diagram>', '</mxfile>');
  return lines.join('\n');
}

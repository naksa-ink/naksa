import type { DiagramNode, ShapeCategory, ShapeKind } from '../types.js';
import { roughEllipsePath, roughPolygonPath, roughRoundedRectPath } from './rough.js';

export interface ShapeDefinition {
  id: ShapeKind;
  label: string;
  shortLabel: string;
  category: ShapeCategory;
  defaultLabel: string;
  defaultSubtitle?: string;
  defaultColor?: string;
  w: number;
  h: number;
  shortcut?: string;
  /** Compact 24x24 icon path for pickers & toolbars */
  iconSvg: string;
}

export interface ColorSwatch {
  id: string;
  label: string;
  accent: string;
  lightFill: string;
  darkFill: string;
  lightBorder: string;
  darkBorder: string;
}

export const COLOR_PALETTE: ColorSwatch[] = [
  {
    id: 'neutral',
    label: 'Neutral',
    accent: '#64748B',
    lightFill: '#FFFFFF',
    darkFill: '#18181B',
    lightBorder: '#D4D7DF',
    darkBorder: '#323238',
  },
  {
    id: 'indigo',
    label: 'Indigo',
    accent: '#4F46E5',
    lightFill: '#EEF2FF',
    darkFill: '#1E1E38',
    lightBorder: '#A5B4FC',
    darkBorder: '#4F46E5',
  },
  {
    id: 'blue',
    label: 'Blue',
    accent: '#2563EB',
    lightFill: '#EFF6FF',
    darkFill: '#172338',
    lightBorder: '#93C5FD',
    darkBorder: '#2563EB',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    accent: '#059669',
    lightFill: '#ECFDF5',
    darkFill: '#132821',
    lightBorder: '#6EE7B7',
    darkBorder: '#059669',
  },
  {
    id: 'amber',
    label: 'Amber',
    accent: '#D97706',
    lightFill: '#FFFBEB',
    darkFill: '#2C2214',
    lightBorder: '#FCD34D',
    darkBorder: '#D97706',
  },
  {
    id: 'rose',
    label: 'Rose',
    accent: '#E11D48',
    lightFill: '#FFF1F2',
    darkFill: '#2E161D',
    lightBorder: '#FDA4AF',
    darkBorder: '#E11D48',
  },
  {
    id: 'violet',
    label: 'Violet',
    accent: '#7C3AED',
    lightFill: '#F5F3FF',
    darkFill: '#231A36',
    lightBorder: '#C4B5FD',
    darkBorder: '#7C3AED',
  },
  {
    id: 'teal',
    label: 'Teal',
    accent: '#0D9488',
    lightFill: '#F0FDFA',
    darkFill: '#132827',
    lightBorder: '#5EEAD4',
    darkBorder: '#0D9488',
  },
];

export const SHAPE_CATALOG: ShapeDefinition[] = [
  // ── CORE FLOWCHART ─────────────────────────────────────────
  {
    id: 'process',
    label: 'Process',
    shortLabel: 'Process',
    category: 'core',
    defaultLabel: 'Process',
    w: 168,
    h: 64,
    shortcut: '1',
    iconSvg: '<rect x="3" y="6" width="18" height="12" rx="2.5"/>',
  },
  {
    id: 'decision',
    label: 'Decision',
    shortLabel: 'Decision',
    category: 'core',
    defaultLabel: 'Condition?',
    defaultColor: 'amber',
    w: 152,
    h: 92,
    shortcut: '2',
    iconSvg: '<polygon points="12 3 21 12 12 21 3 12"/>',
  },
  {
    id: 'terminator',
    label: 'Start / End',
    shortLabel: 'Start / End',
    category: 'core',
    defaultLabel: 'Start',
    defaultColor: 'indigo',
    w: 156,
    h: 54,
    shortcut: '3',
    iconSvg: '<rect x="2.5" y="7" width="19" height="10" rx="5"/>',
  },
  {
    id: 'database',
    label: 'Database',
    shortLabel: 'Database',
    category: 'core',
    defaultLabel: 'Database',
    defaultColor: 'emerald',
    w: 148,
    h: 80,
    shortcut: '4',
    iconSvg:
      '<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6"/>',
  },
  {
    id: 'io_data',
    label: 'Input / Output',
    shortLabel: 'Data I/O',
    category: 'core',
    defaultLabel: 'Data',
    w: 168,
    h: 64,
    shortcut: '5',
    iconSvg: '<polygon points="6 6 21 6 18 18 3 18"/>',
  },
  {
    id: 'document',
    label: 'Document',
    shortLabel: 'Document',
    category: 'core',
    defaultLabel: 'Document',
    w: 164,
    h: 72,
    shortcut: '6',
    iconSvg: '<path d="M4 5h16v12c-4-3-8 3-16 0z"/>',
  },
  {
    id: 'rounded_process',
    label: 'Task / Pill',
    shortLabel: 'Task',
    category: 'core',
    defaultLabel: 'Task',
    w: 168,
    h: 64,
    iconSvg: '<rect x="3" y="6" width="18" height="12" rx="5"/>',
  },
  {
    id: 'subroutine',
    label: 'Subprocess',
    shortLabel: 'Subprocess',
    category: 'core',
    defaultLabel: 'Subprocess',
    w: 172,
    h: 64,
    iconSvg:
      '<rect x="3" y="6" width="18" height="12" rx="2"/><line x1="7" y1="6" x2="7" y2="18"/><line x1="17" y1="6" x2="17" y2="18"/>',
  },
  {
    id: 'preparation',
    label: 'Preparation',
    shortLabel: 'Prep',
    category: 'core',
    defaultLabel: 'Prepare',
    w: 168,
    h: 64,
    iconSvg: '<polygon points="7 5 17 5 21 12 17 19 7 19 3 12"/>',
  },
  {
    id: 'delay',
    label: 'Delay / Wait',
    shortLabel: 'Delay',
    category: 'core',
    defaultLabel: 'Wait',
    w: 156,
    h: 60,
    iconSvg: '<path d="M4 6h10a6 6 0 0 1 0 12H4z"/>',
  },
  {
    id: 'circle_event',
    label: 'Event / Node',
    shortLabel: 'Event',
    category: 'core',
    defaultLabel: 'Event',
    w: 76,
    h: 76,
    iconSvg: '<circle cx="12" cy="12" r="8"/>',
  },

  // ── SOFTWARE & CLOUD ARCHITECTURE ──────────────────────────
  {
    id: 'c4_container',
    label: 'Service / Container',
    shortLabel: 'Service',
    category: 'software',
    defaultLabel: 'API Service',
    defaultSubtitle: 'REST / gRPC',
    defaultColor: 'blue',
    w: 188,
    h: 82,
    iconSvg: '<rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="9.5" x2="21" y2="9.5"/>',
  },
  {
    id: 'c4_person',
    label: 'Actor / User',
    shortLabel: 'Actor',
    category: 'software',
    defaultLabel: 'User',
    defaultColor: 'indigo',
    w: 148,
    h: 96,
    iconSvg: '<circle cx="12" cy="7" r="3.2"/><path d="M5 20v-3.5a4.5 4.5 0 0 1 4.5-4.5h5a4.5 4.5 0 0 1 4.5 4.5V20"/>',
  },
  {
    id: 'erd_entity',
    label: 'ERD Table',
    shortLabel: 'ERD Table',
    category: 'software',
    defaultLabel: 'users',
    defaultColor: 'teal',
    w: 210,
    h: 132,
    iconSvg:
      '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9.5" x2="21" y2="9.5"/><line x1="9" y1="9.5" x2="9" y2="20"/>',
  },
  {
    id: 'uml_class',
    label: 'UML Class',
    shortLabel: 'UML Class',
    category: 'software',
    defaultLabel: 'OrderService',
    defaultColor: 'violet',
    w: 210,
    h: 136,
    iconSvg:
      '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="14" x2="21" y2="14"/>',
  },
  {
    id: 'sw_gateway',
    label: 'API Gateway / LB',
    shortLabel: 'Gateway',
    category: 'software',
    defaultLabel: 'API Gateway',
    defaultSubtitle: 'TLS / Edge',
    defaultColor: 'indigo',
    w: 176,
    h: 72,
    iconSvg: '<polygon points="12 2 21 7 21 17 12 22 3 17 3 7"/>',
  },
  {
    id: 'sw_queue',
    label: 'Message Queue / Bus',
    shortLabel: 'Queue',
    category: 'software',
    defaultLabel: 'Event Queue',
    defaultColor: 'amber',
    w: 172,
    h: 58,
    iconSvg: '<rect x="3" y="6" width="18" height="12" rx="4"/><line x1="8" y1="6" x2="8" y2="18"/><line x1="13" y1="6" x2="13" y2="18"/>',
  },
  {
    id: 'sw_cloud',
    label: 'Cloud Region / VPC',
    shortLabel: 'Cloud',
    category: 'software',
    defaultLabel: 'Cloud Region',
    defaultColor: 'blue',
    w: 184,
    h: 92,
    iconSvg: '<path d="M6.5 18h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 8.5 3.8 3.8 0 0 0 6.5 18z"/>',
  },
  {
    id: 'sw_shield',
    label: 'Auth / Security Gate',
    shortLabel: 'Auth / WAF',
    category: 'software',
    defaultLabel: 'Auth Guard',
    defaultColor: 'emerald',
    w: 152,
    h: 88,
    iconSvg: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/>',
  },
  {
    id: 'sw_lifeline',
    label: 'Sequence Lifeline',
    shortLabel: 'Lifeline',
    category: 'software',
    defaultLabel: 'Client',
    defaultColor: 'neutral',
    w: 136,
    h: 220,
    iconSvg: '<rect x="4" y="3" width="16" height="6" rx="1.5"/><line x1="12" y1="9" x2="12" y2="21" stroke-dasharray="2.5 2"/>',
  },

  // ── CIVIL & STRUCTURAL ENGINEERING ─────────────────────────
  {
    id: 'civil_beam',
    label: 'Structural Beam',
    shortLabel: 'Beam',
    category: 'civil',
    defaultLabel: 'W12×26 Beam (6.0m)',
    defaultColor: 'neutral',
    w: 280,
    h: 40,
    iconSvg: '<rect x="2" y="9" width="20" height="6" rx="1"/><line x1="2" y1="12" x2="22" y2="12"/>',
  },
  {
    id: 'civil_pin_support',
    label: 'Pin / Hinge Support',
    shortLabel: 'Pin Support',
    category: 'civil',
    defaultLabel: 'Pin (A)',
    defaultColor: 'blue',
    w: 84,
    h: 64,
    iconSvg: '<polygon points="12 5 20 17 4 17"/><line x1="2" y1="20" x2="22" y2="20"/>',
  },
  {
    id: 'civil_roller_support',
    label: 'Roller Support',
    shortLabel: 'Roller',
    category: 'civil',
    defaultLabel: 'Roller (B)',
    defaultColor: 'teal',
    w: 84,
    h: 68,
    iconSvg: '<polygon points="12 4 19 14 5 14"/><circle cx="8" cy="17" r="1.8"/><circle cx="16" cy="17" r="1.8"/><line x1="2" y1="20" x2="22" y2="20"/>',
  },
  {
    id: 'civil_fixed_support',
    label: 'Fixed / Cantilever Support',
    shortLabel: 'Fixed Wall',
    category: 'civil',
    defaultLabel: 'Fixed',
    defaultColor: 'neutral',
    w: 56,
    h: 96,
    iconSvg: '<line x1="8" y1="3" x2="8" y2="21"/><line x1="8" y1="6" x2="3" y2="10"/><line x1="8" y1="12" x2="3" y2="16"/><line x1="8" y1="18" x2="3" y2="22"/>',
  },
  {
    id: 'civil_point_load',
    label: 'Point Load (P)',
    shortLabel: 'Point Load',
    category: 'civil',
    defaultLabel: 'P = 25 kN',
    defaultColor: 'rose',
    w: 96,
    h: 72,
    iconSvg: '<line x1="12" y1="3" x2="12" y2="19"/><polyline points="7 14 12 19 17 14"/>',
  },
  {
    id: 'civil_udl',
    label: 'Distributed Load (UDL)',
    shortLabel: 'UDL Load',
    category: 'civil',
    defaultLabel: 'w = 12 kN/m',
    defaultColor: 'amber',
    w: 220,
    h: 62,
    iconSvg: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="5" y1="6" x2="5" y2="18"/><line x1="12" y1="6" x2="12" y2="18"/><line x1="19" y1="6" x2="19" y2="18"/>',
  },
  {
    id: 'civil_footing',
    label: 'RCC Footing / Pad',
    shortLabel: 'Footing',
    category: 'civil',
    defaultLabel: 'RCC Footing',
    defaultColor: 'neutral',
    w: 164,
    h: 68,
    iconSvg: '<polygon points="7 4 17 4 21 15 3 15"/><rect x="3" y="15" width="18" height="5"/>',
  },
  {
    id: 'civil_pump',
    label: 'P&ID Pump',
    shortLabel: 'Pump',
    category: 'civil',
    defaultLabel: 'Pump P-101',
    defaultColor: 'blue',
    w: 88,
    h: 88,
    iconSvg: '<circle cx="12" cy="12" r="7"/><polygon points="10 8 17 12 10 16"/>',
  },
  {
    id: 'civil_valve',
    label: 'P&ID Control Valve',
    shortLabel: 'Valve',
    category: 'civil',
    defaultLabel: 'Valve V-12',
    defaultColor: 'teal',
    w: 96,
    h: 64,
    iconSvg: '<polygon points="3 7 12 12 3 17"/><polygon points="21 7 12 12 21 17"/>',
  },
  {
    id: 'civil_tank',
    label: 'Storage Tank / Silo',
    shortLabel: 'Tank',
    category: 'civil',
    defaultLabel: 'Reservoir T-1',
    defaultColor: 'blue',
    w: 132,
    h: 96,
    iconSvg: '<path d="M5 7a7 3 0 0 1 14 0v10a7 3 0 0 1-14 0z"/>',
  },
  {
    id: 'civil_cpm_node',
    label: 'CPM Activity Box',
    shortLabel: 'CPM Task',
    category: 'civil',
    defaultLabel: 'Excavation',
    defaultSubtitle: 'Dur: 5d · ES: 0 · EF: 5',
    defaultColor: 'indigo',
    w: 192,
    h: 84,
    iconSvg: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="4" x2="12" y2="10"/>',
  },

  // ── LEGAL & CORPORATE ──────────────────────────────────────
  {
    id: 'legal_entity',
    label: 'Corporate Entity (LLC / Corp)',
    shortLabel: 'Entity',
    category: 'legal',
    defaultLabel: 'Acme Holdings LLC',
    defaultSubtitle: 'Delaware · 100%',
    defaultColor: 'indigo',
    w: 196,
    h: 78,
    iconSvg: '<rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><circle cx="7" cy="7.5" r="1"/>',
  },
  {
    id: 'legal_holding',
    label: 'Trust / Parent Holding',
    shortLabel: 'Trust / HoldCo',
    category: 'legal',
    defaultLabel: 'Family Trust',
    defaultSubtitle: 'Beneficial Owner',
    defaultColor: 'violet',
    w: 184,
    h: 84,
    iconSvg: '<polygon points="12 3 21 10 21 20 3 20 3 10"/>',
  },
  {
    id: 'legal_individual',
    label: 'Individual / Party',
    shortLabel: 'Party',
    category: 'legal',
    defaultLabel: 'Plaintiff / Founder',
    defaultColor: 'neutral',
    w: 164,
    h: 64,
    iconSvg: '<rect x="3" y="6" width="18" height="12" rx="6"/><circle cx="8" cy="12" r="2"/>',
  },
  {
    id: 'legal_contract',
    label: 'Contract / Deed',
    shortLabel: 'Contract',
    category: 'legal',
    defaultLabel: 'Master Agreement',
    defaultSubtitle: 'Executed · PAdES',
    defaultColor: 'emerald',
    w: 176,
    h: 84,
    iconSvg: '<path d="M5 3h10l4 4v14H5z"/><polyline points="15 3 15 7 19 7"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="13" y2="16"/>',
  },
  {
    id: 'legal_court',
    label: 'Court / Tribunal',
    shortLabel: 'Court',
    category: 'legal',
    defaultLabel: 'High Court',
    defaultSubtitle: 'Jurisdiction',
    defaultColor: 'amber',
    w: 184,
    h: 88,
    iconSvg: '<polygon points="12 3 21 8 3 8"/><line x1="6" y1="8" x2="6" y2="18"/><line x1="12" y1="8" x2="12" y2="18"/><line x1="18" y1="8" x2="18" y2="18"/><line x1="3" y1="20" x2="21" y2="20"/>',
  },
  {
    id: 'legal_evidence',
    label: 'Evidence / Exhibit Card',
    shortLabel: 'Exhibit',
    category: 'legal',
    defaultLabel: 'Exhibit A-1',
    defaultSubtitle: 'Signed Affidavit',
    defaultColor: 'rose',
    w: 176,
    h: 78,
    iconSvg: '<rect x="3" y="5" width="18" height="14" rx="2"/><line x1="7" y1="5" x2="7" y2="19"/>',
  },
  {
    id: 'legal_timeline_event',
    label: 'Case Timeline Event',
    shortLabel: 'Timeline',
    category: 'legal',
    defaultLabel: 'Motion Filed',
    defaultSubtitle: '12 Oct 2026',
    defaultColor: 'blue',
    w: 172,
    h: 68,
    iconSvg: '<circle cx="6" cy="12" r="2.5"/><line x1="8.5" y1="12" x2="21" y2="12"/>',
  },
  {
    id: 'legal_clause',
    label: 'Statutory / Compliance Gate',
    shortLabel: 'Clause Gate',
    category: 'legal',
    defaultLabel: 'Indemnity Cap?',
    defaultColor: 'amber',
    w: 164,
    h: 86,
    iconSvg: '<polygon points="12 3 21 12 12 21 3 12"/><circle cx="12" cy="12" r="2"/>',
  },

  // ── LAYOUT & ANNOTATIONS ───────────────────────────────────
  {
    id: 'sticky',
    label: 'Sticky Note',
    shortLabel: 'Sticky',
    category: 'layout',
    defaultLabel: 'Note',
    w: 176,
    h: 120,
    iconSvg: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/><path d="M15 3v6h6"/>',
  },
  {
    id: 'text',
    label: 'Text Label',
    shortLabel: 'Text',
    category: 'layout',
    defaultLabel: 'Text',
    w: 140,
    h: 38,
    iconSvg: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
  },
  {
    id: 'frame',
    label: 'Group Frame / Zone',
    shortLabel: 'Frame',
    category: 'layout',
    defaultLabel: 'Section',
    w: 420,
    h: 260,
    iconSvg: '<rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="3 2"/>',
  },
  {
    id: 'swimlane',
    label: 'Swimlane',
    shortLabel: 'Swimlane',
    category: 'layout',
    defaultLabel: 'Lane',
    w: 560,
    h: 190,
    iconSvg: '<rect x="2" y="4" width="20" height="16" rx="2"/><line x1="7" y1="4" x2="7" y2="20"/>',
  },
];

export const QUICK_PICKER_SHAPES: ShapeDefinition[] = SHAPE_CATALOG.slice(0, 6);

export function getShapeDef(shape: string): ShapeDefinition {
  return SHAPE_CATALOG.find((s) => s.id === shape) ?? SHAPE_CATALOG[0];
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return { r, g, b };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function mixRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
  t: number,
): string {
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

/**
 * Ensures a brand or custom accent hex color remains crisp and high-contrast against
 * light (#FFFFFF) or dark (#14151B) node surfaces (e.g. lifting near-black #231F20 Kafka
 * in dark mode or darkening pale yellow in light mode).
 */
export function ensureReadableAccent(colorOrHex: string, theme: 'light' | 'dark'): string {
  const rgb = parseHexRgb(colorOrHex);
  if (!rgb) return colorOrHex;
  const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
  const spread = Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b);

  if (theme === 'dark' && lum < 0.30) {
    if (spread < 24) {
      return '#CBD5E1';
    }
    const lift = Math.min(0.68, 0.36 + (0.30 - lum) * 1.1);
    return mixRgb(rgb, { r: 241, g: 245, b: 249 }, lift);
  }
  if (theme === 'light' && lum > 0.78) {
    return mixRgb(rgb, { r: 30, g: 41, b: 59 }, 0.38);
  }
  return rgbToHex(rgb.r, rgb.g, rgb.b);
}

export function resolveNodeColors(
  node: DiagramNode,
  theme: 'light' | 'dark',
): { fill: string; stroke: string; text: string; mutedText: string; accent: string } {
  const isLight = theme === 'light';
  if (node.shape === 'sticky') {
    return {
      fill: isLight ? '#FEF9C3' : '#2D2714',
      stroke: isLight ? '#FDE047' : '#854D0E',
      text: isLight ? '#422006' : '#FEF08A',
      mutedText: isLight ? '#854D0E' : '#CA8A04',
      accent: '#CA8A04',
    };
  }
  if (node.shape === 'text' || node.shape === 'civil_point_load' || node.shape === 'civil_udl') {
    const raw = (node.color || '').toLowerCase();
    const sw = COLOR_PALETTE.find((c) => c.id === raw) ?? COLOR_PALETTE[node.shape === 'civil_point_load' ? 5 : 4];
    return {
      fill: 'transparent',
      stroke: node.shape === 'text' ? 'transparent' : sw.accent,
      text: isLight ? '#111827' : '#F4F4F5',
      mutedText: isLight ? '#6B7280' : '#A1A1AA',
      accent: sw.accent,
    };
  }
  if (node.shape === 'frame' || node.shape === 'swimlane') {
    return {
      fill: isLight ? 'rgba(241, 245, 249, 0.55)' : 'rgba(24, 24, 27, 0.48)',
      stroke: isLight ? '#CBD5E1' : '#32323A',
      text: isLight ? '#1E293B' : '#E4E4E7',
      mutedText: isLight ? '#64748B' : '#A1A1AA',
      accent: '#64748B',
    };
  }

  const fallbackColor = getShapeDef(node.shape).defaultColor || 'neutral';
  const raw = (node.color || fallbackColor).trim().toLowerCase();
  const matchedSwatch = COLOR_PALETTE.find(
    (c) =>
      c.id === raw ||
      c.accent.toLowerCase() === raw ||
      c.lightBorder.toLowerCase() === raw,
  );

  const hasCustomFill = Boolean(node.fill && node.fill !== 'auto');
  if (matchedSwatch) {
    return {
      fill: hasCustomFill
        ? (node.fill as string)
        : isLight
          ? matchedSwatch.lightFill
          : matchedSwatch.darkFill,
      stroke: isLight ? matchedSwatch.lightBorder : matchedSwatch.darkBorder,
      text: isLight ? '#0F172A' : '#F4F4F5',
      mutedText: isLight ? '#475569' : '#A1A1AA',
      accent: ensureReadableAccent(matchedSwatch.accent, theme),
    };
  }

  // Arbitrary hex color (e.g. brand icon color from @naksa/icons): synthesize cohesive tinted surface & border
  const parsedHex = parseHexRgb(raw);
  if (parsedHex) {
    const safeAccent = ensureReadableAccent(raw, theme);
    const safeRgb = parseHexRgb(safeAccent) ?? parsedHex;
    const white = { r: 255, g: 255, b: 255 };
    const darkBase = { r: 22, g: 23, b: 30 };
    const lightFill = mixRgb(white, safeRgb, 0.075);
    const lightStroke = mixRgb(white, safeRgb, 0.46);
    const darkFill = mixRgb(darkBase, safeRgb, 0.16);
    const darkStroke = mixRgb(darkBase, safeRgb, 0.68);
    return {
      fill: hasCustomFill ? (node.fill as string) : isLight ? lightFill : darkFill,
      stroke: isLight ? lightStroke : darkStroke,
      text: isLight ? '#0F172A' : '#F4F4F5',
      mutedText: isLight ? '#475569' : '#A1A1AA',
      accent: safeAccent,
    };
  }

  const neutral = COLOR_PALETTE[0];
  return {
    fill: hasCustomFill ? (node.fill as string) : isLight ? neutral.lightFill : neutral.darkFill,
    stroke: isLight ? neutral.lightBorder : neutral.darkBorder,
    text: isLight ? '#0F172A' : '#F4F4F5',
    mutedText: isLight ? '#475569' : '#A1A1AA',
    accent: neutral.accent,
  };
}

export function buildShapePaths(
  shape: string,
  w: number,
  h: number,
  rough: boolean,
  seed: string,
): { main: string; fillPath: string; detail?: string } {
  const hw = w / 2;
  const hh = h / 2;

  switch (shape) {
    case 'terminator':
    case 'legal_individual': {
      const r = Math.min(h / 2, w / 2);
      const clean = roundedRectPath(0, 0, w, h, r);
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, r, seed) : clean,
      };
    }
    case 'rounded_process':
    case 'legal_timeline_event': {
      const r = Math.min(18, h / 2);
      const clean = roundedRectPath(0, 0, w, h, r);
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, r, seed) : clean,
      };
    }
    case 'decision':
    case 'legal_clause': {
      const pts = [
        { x: hw, y: 0 },
        { x: w, y: hh },
        { x: hw, y: h },
        { x: 0, y: hh },
      ];
      const clean = `M ${hw} 0 L ${w} ${hh} L ${hw} ${h} L 0 ${hh} Z`;
      return {
        fillPath: clean,
        main: rough ? roughPolygonPath(pts, seed, true) : clean,
      };
    }
    case 'io_data': {
      const sk = Math.min(22, w * 0.14);
      const pts = [
        { x: sk, y: 0 },
        { x: w, y: 0 },
        { x: w - sk, y: h },
        { x: 0, y: h },
      ];
      const clean = `M ${sk} 0 L ${w} 0 L ${w - sk} ${h} L 0 ${h} Z`;
      return {
        fillPath: clean,
        main: rough ? roughPolygonPath(pts, seed, true) : clean,
      };
    }
    case 'preparation':
    case 'sw_gateway': {
      const cut = Math.min(22, w * 0.14);
      const pts = [
        { x: cut, y: 0 },
        { x: w - cut, y: 0 },
        { x: w, y: hh },
        { x: w - cut, y: h },
        { x: cut, y: h },
        { x: 0, y: hh },
      ];
      const clean = `M ${cut} 0 L ${w - cut} 0 L ${w} ${hh} L ${w - cut} ${h} L ${cut} ${h} L 0 ${hh} Z`;
      return {
        fillPath: clean,
        main: rough ? roughPolygonPath(pts, seed, true) : clean,
      };
    }
    case 'delay': {
      const r = h / 2;
      const straightW = Math.max(0, w - r);
      const clean = `M 0 0 L ${straightW} 0 A ${r} ${r} 0 0 1 ${straightW} ${h} L 0 ${h} Z`;
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, Math.min(r, 20), seed) : clean,
      };
    }
    case 'document': {
      const wave = Math.min(12, h * 0.16);
      const clean = `M 0 6 Q 0 0 6 0 L ${w - 6} 0 Q ${w} 0 ${w} 6 L ${w} ${h - wave} Q ${w * 0.75} ${h - wave * 2.1} ${hw} ${h - wave} Q ${w * 0.25} ${h + wave * 0.4} 0 ${h - wave * 0.6} Z`;
      return { fillPath: clean, main: clean };
    }
    case 'database':
    case 'civil_tank': {
      const ry = Math.min(13, h * 0.17);
      const fillPath = `M 0 ${ry} A ${hw} ${ry} 0 0 1 ${w} ${ry} L ${w} ${h - ry} A ${hw} ${ry} 0 0 1 0 ${h - ry} Z`;
      const detail = `M 0 ${ry} A ${hw} ${ry} 0 0 0 ${w} ${ry}`;
      return { fillPath, main: fillPath, detail };
    }
    case 'circle_event': {
      const clean = `M 0 ${hh} A ${hw} ${hh} 0 1 0 ${w} ${hh} A ${hw} ${hh} 0 1 0 0 ${hh} Z`;
      return {
        fillPath: clean,
        main: rough ? roughEllipsePath(hw, hh, hw, hh, seed) : clean,
      };
    }
    case 'subroutine': {
      const clean = roundedRectPath(0, 0, w, h, 8);
      const inset = 14;
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 8, seed) : clean,
        detail: `M ${inset} 0 L ${inset} ${h} M ${w - inset} 0 L ${w - inset} ${h}`,
      };
    }
    case 'c4_person': {
      const headR = Math.min(16, h * 0.19);
      const bodyTop = headR * 2 + 4;
      const bodyH = Math.max(24, h - bodyTop);
      const body = roundedRectPath(0, bodyTop, w, bodyH, 12);
      const head = `M ${hw - headR} ${headR} A ${headR} ${headR} 0 1 0 ${hw + headR} ${headR} A ${headR} ${headR} 0 1 0 ${hw - headR} ${headR} Z`;
      return {
        fillPath: `${head} ${body}`,
        main: rough
          ? `${roughEllipsePath(hw, headR, headR, headR, seed + '_h')} ${roughRoundedRectPath(0, bodyTop, w, bodyH, 12, seed + '_b')}`
          : `${head} ${body}`,
      };
    }
    case 'erd_entity':
    case 'uml_class':
    case 'c4_container':
    case 'legal_entity':
    case 'civil_cpm_node': {
      const clean = roundedRectPath(0, 0, w, h, 10);
      const headerH = shape === 'c4_container' || shape === 'legal_entity' ? 26 : 30;
      const detail =
        shape === 'civil_cpm_node'
          ? `M 0 ${headerH} L ${w} ${headerH} M ${w / 3} 0 L ${w / 3} ${headerH} M ${(w * 2) / 3} 0 L ${(w * 2) / 3} ${headerH}`
          : `M 0 ${headerH} L ${w} ${headerH}`;
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 10, seed) : clean,
        detail,
      };
    }
    case 'sw_queue': {
      const clean = roundedRectPath(0, 0, w, h, 12);
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 12, seed) : clean,
        detail: `M 20 0 L 20 ${h} M 34 0 L 34 ${h} M ${w - 20} 0 L ${w - 20} ${h}`,
      };
    }
    case 'sw_cloud': {
      const clean = `M ${w * 0.24} ${h * 0.86} L ${w * 0.78} ${h * 0.86} C ${w * 0.94} ${h * 0.86} ${w * 0.98} ${h * 0.56} ${w * 0.84} ${h * 0.44} C ${w * 0.84} ${h * 0.16} ${w * 0.56} ${h * 0.08} ${w * 0.44} ${h * 0.24} C ${w * 0.3} ${h * 0.12} ${w * 0.12} ${h * 0.28} ${w * 0.16} ${h * 0.48} C ${w * 0.02} ${h * 0.54} ${w * 0.04} ${h * 0.86} ${w * 0.24} ${h * 0.86} Z`;
      return { fillPath: clean, main: clean };
    }
    case 'sw_shield': {
      const clean = `M ${hw} 0 L ${w} ${h * 0.2} L ${w} ${h * 0.54} Q ${w} ${h * 0.86} ${hw} ${h} Q 0 ${h * 0.86} 0 ${h * 0.54} L 0 ${h * 0.2} Z`;
      return { fillPath: clean, main: clean };
    }
    case 'sw_lifeline': {
      const headH = 44;
      const box = roundedRectPath(0, 0, w, headH, 8);
      return {
        fillPath: box,
        main: box,
        detail: `M ${hw} ${headH} L ${hw} ${h}`,
      };
    }

    // ── CIVIL & STRUCTURAL SVG GEOMETRY ──────────────────────
    case 'civil_beam': {
      const clean = roundedRectPath(0, 0, w, h, 3);
      return {
        fillPath: clean,
        main: clean,
        detail: `M 0 6 L ${w} 6 M 0 ${h - 6} L ${w} ${h - 6}`,
      };
    }
    case 'civil_pin_support': {
      const baseY = h - 14;
      const tri = `M ${hw} 4 L ${w - 14} ${baseY} L 14 ${baseY} Z`;
      const hatch = `M 6 ${baseY} L ${w - 6} ${baseY} M 14 ${baseY} L 8 ${h - 2} M 28 ${baseY} L 22 ${h - 2} M 42 ${baseY} L 36 ${h - 2} M 56 ${baseY} L 50 ${h - 2} M 70 ${baseY} L 64 ${h - 2}`;
      return { fillPath: tri, main: tri, detail: hatch };
    }
    case 'civil_roller_support': {
      const triY = h - 22;
      const groundY = h - 10;
      const r = 5;
      const tri = `M ${hw} 4 L ${w - 16} ${triY} L 16 ${triY} Z`;
      const c1x = hw - 14;
      const c2x = hw + 14;
      const cy = triY + r + 1;
      const rollers = `M ${c1x - r} ${cy} A ${r} ${r} 0 1 0 ${c1x + r} ${cy} A ${r} ${r} 0 1 0 ${c1x - r} ${cy} Z M ${c2x - r} ${cy} A ${r} ${r} 0 1 0 ${c2x + r} ${cy} A ${r} ${r} 0 1 0 ${c2x - r} ${cy} Z M 8 ${groundY} L ${w - 8} ${groundY}`;
      return { fillPath: tri, main: tri, detail: rollers };
    }
    case 'civil_fixed_support': {
      const wallX = w * 0.65;
      const hatches: string[] = [`M ${wallX} 4 L ${wallX} ${h - 4}`];
      for (let y = 10; y < h - 6; y += 14) {
        hatches.push(`M ${wallX} ${y} L ${wallX - 18} ${y + 10}`);
      }
      return { fillPath: '', main: hatches.join(' ') };
    }
    case 'civil_point_load': {
      const arrow = `M ${hw} 20 L ${hw} ${h - 4} M ${hw - 9} ${h - 16} L ${hw} ${h - 4} L ${hw + 9} ${h - 16}`;
      return { fillPath: '', main: arrow };
    }
    case 'civil_udl': {
      const topY = 24;
      const botY = h - 4;
      const arrows: string[] = [`M 8 ${topY} L ${w - 8} ${topY}`];
      const count = Math.max(3, Math.floor((w - 16) / 36));
      for (let i = 0; i <= count; i++) {
        const ax = 8 + ((w - 16) * i) / count;
        arrows.push(`M ${ax.toFixed(1)} ${topY} L ${ax.toFixed(1)} ${botY} M ${(ax - 5).toFixed(1)} ${botY - 8} L ${ax.toFixed(1)} ${botY} L ${(ax + 5).toFixed(1)} ${botY - 8}`);
      }
      return { fillPath: '', main: arrows.join(' ') };
    }
    case 'civil_footing': {
      const clean = `M ${w * 0.34} 0 L ${w * 0.66} 0 L ${w * 0.66} ${h * 0.32} L ${w} ${h * 0.56} L ${w} ${h} L 0 ${h} L 0 ${h * 0.56} L ${w * 0.34} ${h * 0.32} Z`;
      return { fillPath: clean, main: clean };
    }
    case 'civil_pump': {
      const r = Math.min(hw, hh) - 4;
      const circle = `M ${hw - r} ${hh} A ${r} ${r} 0 1 0 ${hw + r} ${hh} A ${r} ${r} 0 1 0 ${hw - r} ${hh} Z`;
      const tri = `M ${hw - r * 0.35} ${hh - r * 0.45} L ${hw + r * 0.65} ${hh} L ${hw - r * 0.35} ${hh + r * 0.45} Z`;
      return { fillPath: circle, main: circle, detail: tri };
    }
    case 'civil_valve': {
      const bowtie = `M 6 10 L ${hw} ${hh} L 6 ${h - 10} Z M ${w - 6} 10 L ${hw} ${hh} L ${w - 6} ${h - 10} Z`;
      const stem = `M ${hw} ${hh} L ${hw} 4 M ${hw - 12} 4 L ${hw + 12} 4`;
      return { fillPath: bowtie, main: bowtie, detail: stem };
    }

    // ── LEGAL & CORPORATE SVG GEOMETRY ───────────────────────
    case 'legal_holding': {
      const roof = 20;
      const clean = `M ${hw} 0 L ${w} ${roof} L ${w} ${h - 6} Q ${w} ${h} ${w - 6} ${h} L 6 ${h} Q 0 ${h} 0 ${h - 6} L 0 ${roof} Z`;
      return { fillPath: clean, main: clean, detail: `M 0 ${roof} L ${w} ${roof}` };
    }
    case 'legal_contract': {
      const fold = 18;
      const clean = `M 0 6 Q 0 0 6 0 L ${w - fold} 0 L ${w} ${fold} L ${w} ${h - 6} Q ${w} ${h} ${w - 6} ${h} L 6 ${h} Q 0 ${h} 0 ${h - 6} Z`;
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 6, seed) : clean,
        detail: `M ${w - fold} 0 L ${w - fold} ${fold} L ${w} ${fold}`,
      };
    }
    case 'legal_court': {
      const roof = 22;
      const base = h - 10;
      const clean = `M ${hw} 0 L ${w} ${roof} L 0 ${roof} Z M 10 ${roof} L ${w - 10} ${roof} L ${w - 10} ${base} L 10 ${base} Z M 2 ${base} L ${w - 2} ${base} L ${w - 2} ${h} L 2 ${h} Z`;
      return { fillPath: clean, main: clean };
    }
    case 'legal_evidence': {
      const clean = roundedRectPath(0, 0, w, h, 8);
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 8, seed) : clean,
        detail: `M 10 0 L 10 ${h}`,
      };
    }

    case 'swimlane': {
      const clean = roundedRectPath(0, 0, w, h, 10);
      return { fillPath: clean, main: clean, detail: `M 36 0 L 36 ${h}` };
    }
    case 'frame': {
      const clean = roundedRectPath(0, 0, w, h, 12);
      return { fillPath: clean, main: clean };
    }
    case 'sticky': {
      const fold = 14;
      const clean = `M 0 6 Q 0 0 6 0 L ${w - fold} 0 L ${w} ${fold} L ${w} ${h - 6} Q ${w} ${h} ${w - 6} ${h} L 6 ${h} Q 0 ${h} 0 ${h - 6} Z`;
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 6, seed) : clean,
        detail: rough ? undefined : `M ${w - fold} 0 L ${w - fold} ${fold} L ${w} ${fold}`,
      };
    }
    case 'text': {
      return { fillPath: '', main: '' };
    }
    case 'process':
    default: {
      const clean = roundedRectPath(0, 0, w, h, 10);
      return {
        fillPath: clean,
        main: rough ? roughRoundedRectPath(0, 0, w, h, 10, seed) : clean,
      };
    }
  }
}

export function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  return [
    `M ${x + rad} ${y}`,
    `L ${x + w - rad} ${y}`,
    `Q ${x + w} ${y} ${x + w} ${y + rad}`,
    `L ${x + w} ${y + h - rad}`,
    `Q ${x + w} ${y + h} ${x + w - rad} ${y + h}`,
    `L ${x + rad} ${y + h}`,
    `Q ${x} ${y + h} ${x} ${y + h - rad}`,
    `L ${x} ${y + rad}`,
    `Q ${x} ${y} ${x + rad} ${y}`,
    'Z',
  ].join(' ');
}

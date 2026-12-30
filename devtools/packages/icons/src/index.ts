import { ICON_REGISTRY, type IconCategory, type IconDef } from './registry.js';

export { ICON_REGISTRY, type IconCategory, type IconDef } from './registry.js';

const ICON_MAP = new Map<string, IconDef>(ICON_REGISTRY.map((icon) => [icon.id, icon]));

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactText(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function tokenize(norm: string): string[] {
  return norm ? norm.split(/\s+/).filter(Boolean) : [];
}

function containsWholePhrase(haystackNorm: string, phraseNorm: string): boolean {
  if (!phraseNorm) return false;
  return ` ${haystackNorm} `.includes(` ${phraseNorm} `);
}

const PROVIDER_HINTS: Record<string, IconCategory> = {
  aws: 'aws',
  amazon: 'aws',
  gcp: 'gcp',
  google: 'gcp',
  azure: 'azure',
  microsoft: 'azure',
  k8s: 'k8s',
  kubernetes: 'k8s',
};

const GENERIC_WORDS = new Set([
  'service',
  'server',
  'app',
  'application',
  'system',
  'cloud',
  'db',
  'database',
  'data',
  'api',
  'engine',
  'platform',
  'store',
  'storage',
  'worker',
  'cluster',
  'node',
  'layer',
  'gateway',
  'proxy',
  'queue',
  'bus',
  'sql',
  'ai',
]);

function scoreIcon(icon: IconDef, queryNorm: string, queryCompact: string, queryTokens: Set<string>, detectedProviders: Set<IconCategory>): number {
  const idNorm = normalizeText(icon.id);
  const idCompact = compactText(icon.id);
  const labelNorm = normalizeText(icon.label);
  const labelCompact = compactText(icon.label);

  // 1. Exact full match on id or label
  if (
    queryNorm === idNorm ||
    queryCompact === idCompact ||
    queryNorm === labelNorm ||
    queryCompact === labelCompact
  ) {
    return 1000;
  }

  let best = 0;

  // 2. Exact full match on any keyword
  for (const kw of icon.keywords) {
    const kwNorm = normalizeText(kw);
    const kwCompact = compactText(kw);
    if (queryNorm === kwNorm || (kwCompact.length >= 2 && queryCompact === kwCompact)) {
      return 920;
    }
  }

  // 3. Exact id match as a whole word/phrase inside the query (e.g. "postgres" in "Cloud SQL Postgres")
  if (containsWholePhrase(queryNorm, idNorm)) {
    const isSpecific = !GENERIC_WORDS.has(idNorm);
    const base = isSpecific ? 680 : 420;
    best = Math.max(best, base + idNorm.length * 6);
  } else if (idCompact.length >= 4 && queryCompact.includes(idCompact)) {
    best = Math.max(best, 560 + idCompact.length * 4);
  }

  // 4. Label contained as whole phrase in query
  if (containsWholePhrase(queryNorm, labelNorm)) {
    const labelWords = tokenize(labelNorm).length;
    best = Math.max(best, 560 + labelWords * 55 + labelNorm.length * 2);
  }

  // 5. Keyword whole-phrase matches
  for (const kw of icon.keywords) {
    const kwNorm = normalizeText(kw);
    const kwCompact = compactText(kw);
    if (!kwNorm) continue;

    if (containsWholePhrase(queryNorm, kwNorm)) {
      const kwWords = tokenize(kwNorm);
      if (kwWords.length >= 2) {
        const specificBonus = kwWords.some((w) => !GENERIC_WORDS.has(w)) ? 80 : 0;
        const score = 460 + kwWords.length * 45 + kwNorm.length * 2 + specificBonus;
        best = Math.max(best, score);
      } else {
        const w = kwWords[0];
        const isGeneric = GENERIC_WORDS.has(w);
        const score = isGeneric ? 240 + w.length * 4 : 480 + w.length * 10;
        best = Math.max(best, score);
      }
    } else if (kwCompact.length >= 4 && queryTokens.has(kwCompact)) {
      best = Math.max(best, 470 + kwCompact.length * 8);
    }
  }

  // 6. Query itself is a prefix/substring of a specific keyword or label (for short partial searches)
  if (best === 0 && queryNorm.length >= 3) {
    if (labelNorm.startsWith(queryNorm) || idNorm.startsWith(queryNorm)) {
      best = Math.max(best, 300 + queryNorm.length * 8);
    } else {
      for (const kw of icon.keywords) {
        const kwNorm = normalizeText(kw);
        if (kwNorm.startsWith(queryNorm)) {
          best = Math.max(best, 260 + queryNorm.length * 6);
        }
      }
    }
  }

  // 7. Provider affinity boost when query explicitly names a cloud/platform provider
  if (best > 0 && detectedProviders.has(icon.category)) {
    best += 180;
  }

  return best;
}

/**
 * Look up an icon definition by exact ID.
 */
export function getIconById(id: string): IconDef | undefined {
  return ICON_MAP.get(id);
}

/**
 * Smart fuzzy matcher resolving a technology/component label or description
 * to the best matching curated icon (or null if no confident match exists).
 */
export function resolveIconForTech(query: string): IconDef | null {
  const queryNorm = normalizeText(query);
  if (!queryNorm) return null;

  const queryCompact = compactText(query);
  const queryTokens = new Set(tokenize(queryNorm));
  const detectedProviders = new Set<IconCategory>();
  for (const token of queryTokens) {
    const hint = PROVIDER_HINTS[token];
    if (hint) detectedProviders.add(hint);
  }

  let bestIcon: IconDef | null = null;
  let bestScore = 0;

  for (const icon of ICON_REGISTRY) {
    const score = scoreIcon(icon, queryNorm, queryCompact, queryTokens, detectedProviders);
    if (score > bestScore) {
      bestScore = score;
      bestIcon = icon;
    }
  }

  return bestScore >= 200 ? bestIcon : null;
}

/**
 * Search icons by query string and/or optional category filter.
 * Empty query returns all icons (filtered by category if provided).
 */
export function searchIcons(query: string, category?: string): IconDef[] {
  const catFilter = category ? category.toLowerCase().trim() : '';
  const candidates = catFilter
    ? ICON_REGISTRY.filter((icon) => icon.category === catFilter)
    : [...ICON_REGISTRY];

  const queryNorm = normalizeText(query);
  if (!queryNorm) return candidates;

  const queryCompact = compactText(query);
  const queryTokens = new Set(tokenize(queryNorm));
  const detectedProviders = new Set<IconCategory>();
  for (const token of queryTokens) {
    const hint = PROVIDER_HINTS[token];
    if (hint) detectedProviders.add(hint);
  }

  const scored: Array<{ icon: IconDef; score: number }> = [];
  for (const icon of candidates) {
    let score = scoreIcon(icon, queryNorm, queryCompact, queryTokens, detectedProviders);
    if (score === 0 && queryNorm.length >= 2) {
      const hay = `${normalizeText(icon.id)} ${normalizeText(icon.label)} ${icon.keywords.map(normalizeText).join(' ')}`;
      if (hay.includes(queryNorm)) {
        score = 120;
      }
    }
    if (score > 0) {
      scored.push({ icon, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.icon.id.localeCompare(b.icon.id));
  return scored.map((s) => s.icon);
}

/**
 * Render a standalone 24x24 vector SVG string for a curated icon ID.
 * Returns empty string if the ID does not exist.
 */
export function renderIconSvg(id: string, opts?: { size?: number; color?: string }): string {
  const icon = ICON_MAP.get(id);
  if (!icon) return '';
  const size = opts?.size ?? 24;
  const color = opts?.color ?? icon.color;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icon.svgInner}</svg>`;
}

/**
 * List all distinct icon categories in registry order.
 */
export function listCategories(): IconCategory[] {
  const seen = new Set<IconCategory>();
  const out: IconCategory[] = [];
  for (const icon of ICON_REGISTRY) {
    if (!seen.has(icon.category)) {
      seen.add(icon.category);
      out.push(icon.category);
    }
  }
  return out;
}

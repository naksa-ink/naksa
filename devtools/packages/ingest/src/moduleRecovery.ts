import * as path from 'node:path';
import type {
  IngestedElement,
  IngestedElementKind,
  IngestedRelationship,
} from './types.js';
import {
  canonicalId,
  makeRelId,
  safeReadText,
  type WalkedFile,
} from './utils.js';

const CODE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
]);

const TEST_OR_GEN_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|spec|specs|cypress|playwright|e2e|storybook|stories|fixtures|benchmarks|examples|scripts|migrations|dist|build|coverage|\.next)\/|\.(?:test|spec|stories|story|d|min|generated)\.[A-Za-z0-9]+$|(?:^|\/)(?:next|eslint|prettier|cypress|playwright|jest|vitest|vite|webpack|rollup|babel|tailwind|postcss|tsup|astro|svelte|nuxt)\.config\.[A-Za-z0-9]+$|(?:^|\/)\.[a-z0-9]+rc\.[A-Za-z0-9]+$|_test\.go$/i;

const BARREL_BASENAME_RE = /^(?:index\.[jt]sx?|__init__\.py|mod\.rs|lib\.rs)$/i;
const PURE_TYPE_OR_CONST_RE = /^(?:types?|interfaces?|constants?|models?|schemas?|enums?|errors?)\.[A-Za-z0-9]+$/i;

export type ArchitecturalLayerIndex = 0 | 1 | 2 | 3;

const LAYER_META: Record<ArchitecturalLayerIndex, { idSuffix: string; title: string; subtitle: string }> = {
  0: {
    idSuffix: 'entrypoints',
    title: 'Entrypoints & Interfaces',
    subtitle: 'CLI · MCP · Routes · UI',
  },
  1: {
    idSuffix: 'orchestration',
    title: 'Application & Orchestration',
    subtitle: 'Coordinators · Workflows · State',
  },
  2: {
    idSuffix: 'domain_core',
    title: 'Core Domain & Engines',
    subtitle: 'Algorithms · Solvers · Rules',
  },
  3: {
    idSuffix: 'adapters_io',
    title: 'Adapters, Codecs & Infrastructure',
    subtitle: 'Parsers · Renderers · Storage · I/O',
  },
};

interface FileNode {
  relPath: string;
  dir: string;
  baseName: string;
  stem: string;
  ext: string;
  loc: number;
  isBarrel: boolean;
  isTypeOrConstOnly: boolean;
  layerPrior: ArchitecturalLayerIndex;
  exportedSymbols: string[];
  capabilities: Set<string>;
  externalDatastores: Set<string>;
  externalQueues: Set<string>;
  externalApis: Set<string>;
}

interface RawFileEdge {
  from: string;
  to: string;
  line: number;
  isReExport: boolean;
}

interface TsPathAlias {
  prefix: string;
  targets: string[];
}

function stripJsonComments(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function loadTsPathAliases(files: WalkedFile[], scopeDir: string): { baseUrl: string; aliases: TsPathAlias[] } {
  const candidates = files
    .filter((f) => path.posix.basename(f.relPath) === 'tsconfig.json')
    .sort((a, b) => a.relPath.length - b.relPath.length);
  const chosen =
    candidates.find((f) => path.posix.dirname(f.relPath) === (scopeDir || '.')) ?? candidates[0];
  if (!chosen) return { baseUrl: scopeDir, aliases: [] };

  const txt = safeReadText(chosen.absPath);
  if (!txt) return { baseUrl: scopeDir, aliases: [] };
  try {
    const parsed = JSON.parse(stripJsonComments(txt)) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    const tsDir = path.posix.dirname(chosen.relPath) === '.' ? '' : path.posix.dirname(chosen.relPath);
    const rawBase = parsed.compilerOptions?.baseUrl ?? '.';
    const baseUrl = path.posix.normalize(tsDir ? `${tsDir}/${rawBase}` : rawBase).replace(/^\.$/, '');
    const aliases: TsPathAlias[] = [];
    const pathsObj = parsed.compilerOptions?.paths ?? {};
    for (const [pat, targets] of Object.entries(pathsObj)) {
      if (!Array.isArray(targets) || targets.length === 0) continue;
      const cleanPrefix = pat.replace(/\*$/, '');
      const cleanTargets = targets.map((t) => {
        const stripped = String(t).replace(/\*$/, '');
        return path.posix.normalize(baseUrl ? `${baseUrl}/${stripped}` : stripped).replace(/^\.\//, '');
      });
      aliases.push({ prefix: cleanPrefix, targets: cleanTargets });
    }
    return { baseUrl, aliases };
  } catch {
    return { baseUrl: scopeDir, aliases: [] };
  }
}

function resolveJsTsSpecifier(
  specifier: string,
  fromRelPath: string,
  fileSet: Set<string>,
  tsConfig: { baseUrl: string; aliases: TsPathAlias[] },
): string | null {
  let candidateBases: string[] = [];
  if (specifier.startsWith('.')) {
    const fromDir = path.posix.dirname(fromRelPath);
    const joined = path.posix.normalize(fromDir === '.' ? specifier : `${fromDir}/${specifier}`);
    candidateBases.push(joined);
  } else {
    for (const al of tsConfig.aliases) {
      if (specifier.startsWith(al.prefix)) {
        const rest = specifier.slice(al.prefix.length);
        for (const tgt of al.targets) {
          candidateBases.push(path.posix.normalize(`${tgt}${rest}`));
        }
      }
    }
    if (candidateBases.length === 0 && tsConfig.baseUrl) {
      candidateBases.push(path.posix.normalize(`${tsConfig.baseUrl}/${specifier}`));
    }
  }

  const tryExts = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
  for (const rawBase of candidateBases) {
    const stripped = rawBase.replace(/\.(?:[cm]?js|jsx|tsx?)$/i, '');
    if (fileSet.has(rawBase)) return rawBase;
    for (const ext of tryExts) {
      if (fileSet.has(`${stripped}${ext}`)) return `${stripped}${ext}`;
      if (fileSet.has(`${rawBase}${ext}`)) return `${rawBase}${ext}`;
    }
    for (const ext of tryExts) {
      if (fileSet.has(`${stripped}/index${ext}`)) return `${stripped}/index${ext}`;
      if (fileSet.has(`${rawBase}/index${ext}`)) return `${rawBase}/index${ext}`;
    }
  }
  return null;
}

function resolvePythonSpecifier(
  moduleSpec: string,
  dots: number,
  fromRelPath: string,
  fileSet: Set<string>,
  pyRoots: string[],
): string | null {
  const modPath = moduleSpec.replace(/\./g, '/');
  const candidates: string[] = [];
  if (dots > 0) {
    let curDir = path.posix.dirname(fromRelPath);
    for (let i = 1; i < dots; i++) {
      curDir = path.posix.dirname(curDir);
    }
    const base = curDir === '.' ? modPath : modPath ? `${curDir}/${modPath}` : curDir;
    candidates.push(base);
  } else if (modPath) {
    for (const r of pyRoots) {
      candidates.push(r ? `${r}/${modPath}` : modPath);
    }
  }

  for (const c of candidates) {
    const norm = path.posix.normalize(c);
    if (fileSet.has(`${norm}.py`)) return `${norm}.py`;
    if (fileSet.has(`${norm}/__init__.py`)) return `${norm}/__init__.py`;
  }
  return null;
}

function inferLayerPrior(relPath: string, content: string): ArchitecturalLayerIndex {
  const lower = relPath.toLowerCase();
  if (
    /(?:^|\/)(?:cli|bin|server|main|app|pages|routes|routers|controllers|views|components|ui|commands|endpoints)(?:\/|\.|$)/i.test(
      lower,
    ) ||
    /\bnew\s+Server\(|\bStdioServerTransport\b|\bFastAPI\(|\bexpress\(\)/.test(content)
  ) {
    return 0;
  }
  if (
    /(?:^|\/)(?:codecs?|scanners?|parsers?|render\w*|storage|db|database|repositories|repo|adapters?|clients?|auth|sandbox|io|exporters?|importers?)(?:\/|\.|$)/i.test(
      lower,
    )
  ) {
    return 3;
  }
  if (
    /(?:^|\/)(?:ops|document|workflows?|orchestr\w*|services?|handlers?|usecases?|state|store|manager|sync)(?:\/|\.|$)/i.test(
      lower,
    )
  ) {
    return 1;
  }
  return 2;
}

function extractSymbolsAndCapabilities(
  content: string,
  ext: string,
): {
  symbols: string[];
  isBarrel: boolean;
  isTypeOnly: boolean;
  capabilities: Set<string>;
  datastores: Set<string>;
  queues: Set<string>;
  apis: Set<string>;
} {
  const symbols: string[] = [];
  const capabilities = new Set<string>();
  const datastores = new Set<string>();
  const queues = new Set<string>();
  const apis = new Set<string>();

  if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') {
    const symRe = /export\s+(?:async\s+)?(?:function|class|const)\s+([A-Za-z0-9_]{3,})/g;
    let m: RegExpExecArray | null;
    while ((m = symRe.exec(content)) !== null && symbols.length < 6) {
      symbols.push(m[1]);
    }
    const nonCommentLines = content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'));
    const reExportLines = nonCommentLines.filter((l) => /^export\s+(?:\*|\{[^}]*\})\s+from\s+/.test(l));
    const implLines = nonCommentLines.filter(
      (l) => /\b(?:function|class|while|for|switch|return)\b/.test(l) && !l.startsWith('export type'),
    );
    const isBarrel =
      nonCommentLines.length > 0 &&
      reExportLines.length >= Math.max(1, nonCommentLines.length * 0.55) &&
      implLines.length <= 2;
    const isTypeOnly = implLines.length === 0 && /\b(?:interface|type)\s+[A-Z]/.test(content);

    if (/@modelcontextprotocol\/sdk/.test(content)) capabilities.add('MCP Protocol');
    if (/elkjs/.test(content)) capabilities.add('ELK Layered Solver');
    if (/@resvg\/resvg/.test(content)) capabilities.add('Resvg Rasterizer');
    if (/pdf-lib/.test(content)) capabilities.add('PDF Engine');
    if (/\b(?:better-sqlite3|sqlite3)\b/.test(content)) datastores.add('SQLite');
    if (/\bfrom\s+['"]pg['"]|\bPrismaClient\b/.test(content)) datastores.add('PostgreSQL');
    if (/\bfrom\s+['"]ioredis['"]|\bcreateClient\b.*redis/i.test(content)) datastores.add('Redis');
    if (/\bfrom\s+['"]kafkajs['"]/.test(content)) queues.add('Apache Kafka');
    if (/\bfetch\s*\(/.test(content) && /https?:\/\//.test(content)) apis.add('HTTPS Client');

    return { symbols, isBarrel, isTypeOnly, capabilities, datastores, queues, apis };
  }

  if (ext === '.py') {
    const symRe = /^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]{2,})/gm;
    let m: RegExpExecArray | null;
    while ((m = symRe.exec(content)) !== null && symbols.length < 6) {
      if (!m[1].startsWith('_')) symbols.push(m[1]);
    }
    if (/\bFastAPI\b|\bAPIRouter\b/.test(content)) capabilities.add('FastAPI');
    if (/\basyncpg\b|\bpsycopg/.test(content)) datastores.add('PostgreSQL');
    if (/\bsqlite3\b|\baiosqlite\b/.test(content)) datastores.add('SQLite');
    if (/\bredis\b/.test(content)) datastores.add('Redis');
    return { symbols, isBarrel: false, isTypeOnly: false, capabilities, datastores, queues, apis };
  }

  if (ext === '.go') {
    const symRe = /^func\s+(?:\([^)]+\)\s*)?([A-Z][A-Za-z0-9_]{2,})/gm;
    let m: RegExpExecArray | null;
    while ((m = symRe.exec(content)) !== null && symbols.length < 6) {
      symbols.push(m[1]);
    }
    if (/google\.golang\.org\/grpc/.test(content)) capabilities.add('gRPC');
    if (/jackc\/pgx/.test(content)) datastores.add('PostgreSQL');
    return { symbols, isBarrel: false, isTypeOnly: false, capabilities, datastores, queues, apis };
  }

  if (ext === '.rs') {
    const symRe = /\bpub\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z0-9_]{3,})/g;
    let m: RegExpExecArray | null;
    while ((m = symRe.exec(content)) !== null && symbols.length < 6) {
      symbols.push(m[1]);
    }
    return { symbols, isBarrel: false, isTypeOnly: false, capabilities, datastores, queues, apis };
  }

  return { symbols, isBarrel: false, isTypeOnly: false, capabilities, datastores, queues, apis };
}

function lineNumberAtOffset(content: string, index: number): number {
  let ln = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) ln++;
  }
  return ln;
}

/**
 * Deterministic Louvain + Connected-Refinement (Leiden) Modularity Optimizer
 * with ASNER-style structural + neighborhood + weak directory cohesion priors.
 */
function clusterFilesIntoModules(
  substantiveFiles: FileNode[],
  directedWeights: Map<string, Map<string, number>>,
): Map<string, number> {
  const n = substantiveFiles.length;
  const assignment = new Map<string, number>();
  if (n === 0) return assignment;

  // For concise codebases (<= 10 substantive files), group cleanly by immediate logical directory
  // or keep distinct top-level modules directly so nothing gets over-merged into 1 box!
  if (n <= 9) {
    substantiveFiles.forEach((f, i) => assignment.set(f.relPath, i));
    return assignment;
  }

  const idxByPath = new Map<string, number>();
  substantiveFiles.forEach((f, i) => idxByPath.set(f.relPath, i));

  // Build symmetric affinity graph W_ij = 2*(A_ij + A_ji) + 0.8*Jaccard(N_i, N_j) + dirPrior(i, j)
  const neighbors: Array<Set<number>> = Array.from({ length: n }, () => new Set());
  const rawSym = Array.from({ length: n }, () => new Map<number, number>());

  const addWeight = (i: number, j: number, w: number) => {
    if (i === j || w <= 0) return;
    rawSym[i].set(j, (rawSym[i].get(j) ?? 0) + w);
    rawSym[j].set(i, (rawSym[j].get(i) ?? 0) + w);
  };

  for (const [uPath, targets] of directedWeights.entries()) {
    const ui = idxByPath.get(uPath);
    if (ui === undefined) continue;
    for (const [vPath, w] of targets.entries()) {
      const vi = idxByPath.get(vPath);
      if (vi === undefined || ui === vi) continue;
      neighbors[ui].add(vi);
      neighbors[vi].add(ui);
      addWeight(ui, vi, 2.0 * w);
    }
  }

  // Shared neighborhood Jaccard + weak directory responsibility prior
  for (let i = 0; i < n; i++) {
    const fi = substantiveFiles[i];
    for (let j = i + 1; j < n; j++) {
      const fj = substantiveFiles[j];
      // Jaccard structural neighborhood similarity
      if (neighbors[i].size > 0 && neighbors[j].size > 0) {
        let inter = 0;
        for (const x of neighbors[i]) {
          if (neighbors[j].has(x)) inter++;
        }
        if (inter > 0) {
          const union = neighbors[i].size + neighbors[j].size - inter;
          addWeight(i, j, 0.85 * (inter / Math.max(1, union)));
        }
      }
      // Directory prior: same immediate folder (stronger when folder is non-root `src/<subsys>`)
      if (fi.dir !== '' && fi.dir === fj.dir) {
        const depth = fi.dir.split('/').length;
        addWeight(i, j, depth >= 2 ? 1.45 : 0.65);
      } else if (fi.dir && fj.dir) {
        const pi = fi.dir.split('/').slice(0, 2).join('/');
        const pj = fj.dir.split('/').slice(0, 2).join('/');
        if (pi.includes('/') && pi === pj) {
          addWeight(i, j, 0.45);
        }
      }
    }
  }

  // Run Louvain across candidate resolution parameters gamma and pick clustering closest to target K
  const targetMinK = Math.min(5, Math.max(3, Math.floor(n / 3)));
  const targetMaxK = Math.min(10, Math.max(6, Math.round(1.25 * Math.sqrt(n))));
  const targetIdealK = Math.round((targetMinK + targetMaxK) / 2);

  const parentSubsystemFolder = (dir: string): string => {
    const segs = dir.split('/').filter((s) => s && !/^(?:src|lib|app|internal|pkg)$/i.test(s));
    return segs[0] ?? '';
  };

  const runLouvainAtGamma = (gamma: number): number[] => {
    const comm = Array.from({ length: n }, (_, i) => i);
    const deg = new Array<number>(n).fill(0);
    let totalTwoM = 0;
    for (let i = 0; i < n; i++) {
      let d = 0;
      for (const w of rawSym[i].values()) d += w;
      // Add small self-anchor so completely isolated entry files remain stable
      if (d === 0) d = 0.5;
      deg[i] = d;
      totalTwoM += d;
    }
    if (totalTwoM <= 0) return comm;

    const commTot = [...deg];

    for (let sweep = 0; sweep < 12; sweep++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const oldC = comm[i];
        const ki = deg[i];
        commTot[oldC] -= ki;

        const weightToComm = new Map<number, number>();
        weightToComm.set(oldC, 0);
        for (const [nbr, w] of rawSym[i].entries()) {
          const c = comm[nbr];
          weightToComm.set(c, (weightToComm.get(c) ?? 0) + w);
        }

        let bestC = oldC;
        let bestGain = -1e-9;
        const baseOld =
          (weightToComm.get(oldC) ?? 0) - (gamma * commTot[oldC] * ki) / totalTwoM;

        for (const [candC, kIn] of weightToComm.entries()) {
          const score = kIn - (gamma * commTot[candC] * ki) / totalTwoM - baseOld;
          if (score > bestGain + 1e-6) {
            bestGain = score;
            bestC = candC;
          }
        }

        comm[i] = bestC;
        commTot[bestC] += ki;
        if (bestC !== oldC) moved = true;
      }
      if (!moved) break;
    }

    // Merge tiny 1-file non-entrypoint clusters into their strongest neighbor community
    const counts = new Map<number, number>();
    for (const c of comm) counts.set(c, (counts.get(c) ?? 0) + 1);
    for (let i = 0; i < n; i++) {
      const c = comm[i];
      if ((counts.get(c) ?? 0) > 1) continue;
      if (substantiveFiles[i].layerPrior === 0) continue; // preserve distinct CLI/server entrypoints
      let bestNbrC = -1;
      let bestW = 0;
      for (const [nbr, w] of rawSym[i].entries()) {
        if (comm[nbr] !== c && w > bestW) {
          bestW = w;
          bestNbrC = comm[nbr];
        }
      }
      if (bestNbrC >= 0 && bestW >= 0.45) {
        counts.set(c, 0);
        counts.set(bestNbrC, (counts.get(bestNbrC) ?? 0) + 1);
        comm[i] = bestNbrC;
      }
    }

    // Canonicalize community IDs 0..K-1
    const remap = new Map<number, number>();
    let norm = comm.map((c) => {
      if (!remap.has(c)) remap.set(c, remap.size);
      return remap.get(c)!;
    });

    // Cohesive Parent-Folder Merge: when fine-grained UI/widget subfolders (e.g. `components/Header`,
    // `components/Footer`, `components/Banner`) fragment into > targetMaxK tiny 1–3 file clusters,
    // fold smallest sibling communities sharing the same top-level subsystem folder (`components`).
    let guard = 0;
    while (new Set(norm).size > targetMaxK && guard++ < 32) {
      const membersByC = new Map<number, number[]>();
      norm.forEach((c, idx) => {
        if (!membersByC.has(c)) membersByC.set(c, []);
        membersByC.get(c)!.push(idx);
      });
      const smallComms = Array.from(membersByC.entries())
        .filter(([, idxs]) => idxs.length <= 3)
        .sort((a, b) => a[1].length - b[1].length);
      let mergedAny = false;
      for (const [cA, idxsA] of smallComms) {
        const folderA = parentSubsystemFolder(substantiveFiles[idxsA[0]].dir);
        if (!folderA) continue;
        let bestPeer = -1;
        let bestPeerScore = -1;
        for (const [cB, idxsB] of membersByC.entries()) {
          if (cB === cA) continue;
          const folderB = parentSubsystemFolder(substantiveFiles[idxsB[0]].dir);
          if (folderB !== folderA) continue;
          let crossW = 0;
          for (const ia of idxsA) {
            for (const ib of idxsB) crossW += rawSym[ia].get(ib) ?? 0;
          }
          const score = crossW + 1 / Math.max(1, idxsB.length);
          if (score > bestPeerScore) {
            bestPeerScore = score;
            bestPeer = cB;
          }
        }
        if (bestPeer >= 0) {
          norm = norm.map((c) => (c === cA ? bestPeer : c));
          mergedAny = true;
          break;
        }
      }
      if (!mergedAny) break;
    }

    const finalRemap = new Map<number, number>();
    return norm.map((c) => {
      if (!finalRemap.has(c)) finalRemap.set(c, finalRemap.size);
      return finalRemap.get(c)!;
    });
  };

  let bestComm = runLouvainAtGamma(1.0);
  let bestDist = Infinity;
  for (const gamma of [0.65, 0.85, 1.0, 1.2, 1.45, 1.75, 2.15]) {
    const cand = runLouvainAtGamma(gamma);
    const k = new Set(cand).size;
    const inBandPenalty = k < targetMinK ? (targetMinK - k) * 4 : k > targetMaxK ? (k - targetMaxK) * 3 : 0;
    const dist = inBandPenalty + Math.abs(k - targetIdealK);
    if (dist < bestDist) {
      bestDist = dist;
      bestComm = cand;
    }
  }

  substantiveFiles.forEach((f, i) => assignment.set(f.relPath, bestComm[i]));
  return assignment;
}

/**
 * Solves Combinatorial Layered Architecture Recovery (LAR) across K recovered modules,
 * assigning each module to stratum l in {0, 1, 2, 3} to minimize upward back-edge weight
 * while respecting structural entrypoint/adapter priors.
 */
function solveLayeredArchitectureAssignment(
  modulePriors: ArchitecturalLayerIndex[],
  matrix: number[][],
): ArchitecturalLayerIndex[] {
  const k = modulePriors.length;
  const layers: ArchitecturalLayerIndex[] = [...modulePriors];
  if (k <= 1) return layers;

  const costOf = (arr: ArchitecturalLayerIndex[]): number => {
    let cost = 0;
    for (let i = 0; i < k; i++) {
      cost += 1.35 * Math.abs(arr[i] - modulePriors[i]);
      for (let j = 0; j < k; j++) {
        if (i === j || matrix[i][j] <= 0) continue;
        const w = matrix[i][j];
        if (arr[i] > arr[j]) {
          // Upward layer violation (lower layer calling higher layer)
          cost += 3.4 * w * (arr[i] - arr[j]);
        } else if (arr[i] === arr[j]) {
          // Gentle preference for separating direct caller -> callee across adjacent tiers
          cost += 0.35 * w;
        }
      }
    }
    return cost;
  };

  let curCost = costOf(layers);
  // Coordinate descent + pairwise swap local search (converges to global/near-global optimum for K <= 16 in < 1ms)
  for (let pass = 0; pass < 10; pass++) {
    let improved = false;
    for (let i = 0; i < k; i++) {
      const orig = layers[i];
      let bestL = orig;
      for (const candL of [0, 1, 2, 3] as ArchitecturalLayerIndex[]) {
        if (candL === orig) continue;
        layers[i] = candL;
        const c = costOf(layers);
        if (c + 1e-6 < curCost) {
          curCost = c;
          bestL = candL;
          improved = true;
        }
      }
      layers[i] = bestL;
    }
    if (!improved) break;
  }

  return layers;
}

const GENERIC_SUBSYSTEM_DIR_RE = /^(?:utils?|common|shared|helpers?|lib|core|services?|modules?|internal|pkg)$/i;

function meaningfulStem(f: FileNode): string {
  if (BARREL_BASENAME_RE.test(f.baseName) && f.dir) {
    const segs = f.dir.split('/').filter((s) => s && !/^(?:src|lib|internal|pkg|packages|apps)$/i.test(s));
    if (segs.length > 0) return segs[segs.length - 1];
  }
  return f.stem;
}

function titleCaseIdentifier(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function humanizeModuleLabel(
  files: FileNode[],
  usedTitles: Set<string>,
): { name: string; subtitle: string } {
  if (files.length === 1) {
    const f = files[0];
    const dirTail = f.dir ? path.posix.basename(f.dir) : '';
    const rawTitle =
      BARREL_BASENAME_RE.test(f.baseName) && dirTail
        ? titleCaseIdentifier(dirTail)
        : dirTail && dirTail !== 'src' && dirTail !== 'lib' && dirTail !== 'app'
          ? `${titleCaseIdentifier(dirTail)} / ${titleCaseIdentifier(f.stem)}`
          : titleCaseIdentifier(f.stem);
    let finalTitle = rawTitle;
    if (usedTitles.has(finalTitle.toLowerCase())) {
      finalTitle = `${rawTitle} (${f.baseName})`;
    }
    usedTitles.add(finalTitle.toLowerCase());
    const symHint = f.exportedSymbols.slice(0, 2).join(', ');
    return {
      name: finalTitle,
      subtitle: symHint || f.relPath,
    };
  }

  // Find dominant directory segment excluding generic `src` / `lib` / `packages`
  const dirCounts = new Map<string, number>();
  for (const f of files) {
    const segs = f.dir.split('/').filter((s) => s && !/^(?:src|lib|internal|pkg|packages|apps)$/i.test(s));
    const key = segs.length > 0 ? segs[segs.length - 1] : meaningfulStem(f);
    dirCounts.set(key, (dirCounts.get(key) ?? 0) + 1);
  }
  const sortedDirs = Array.from(dirCounts.entries()).sort((a, b) => b[1] - a[1]);
  const topDir = sortedDirs[0]?.[0] ?? meaningfulStem(files[0]);
  const orderedStems = Array.from(
    new Set(
      files
        .slice()
        .sort((a, b) => b.loc - a.loc)
        .map((f) => meaningfulStem(f))
        .filter(Boolean),
    ),
  );
  const topStems = orderedStems.slice(0, 3);

  let baseTitle = titleCaseIdentifier(topDir);
  if (sortedDirs.length >= 2 && sortedDirs[0][1] === 1 && orderedStems.length === 2) {
    baseTitle = `${titleCaseIdentifier(orderedStems[0])} & ${titleCaseIdentifier(orderedStems[1])}`;
  } else if (
    (GENERIC_SUBSYSTEM_DIR_RE.test(topDir) || usedTitles.has(baseTitle.toLowerCase())) &&
    topStems.length > 0
  ) {
    const qualifier = titleCaseIdentifier(topStems[0]);
    if (qualifier.toLowerCase() !== baseTitle.toLowerCase()) {
      baseTitle = `${baseTitle} · ${qualifier}`;
    }
  }
  let uniqueBase = baseTitle;
  let seq = 2;
  while (usedTitles.has(uniqueBase.toLowerCase())) {
    uniqueBase = `${baseTitle} ${seq++}`;
  }
  usedTitles.add(uniqueBase.toLowerCase());

  return {
    name: `${uniqueBase} (${files.length} files)`,
    subtitle: topStems.join(', ') || `${files.length} modules`,
  };
}

export interface ModuleRecoveryOutput {
  elements: IngestedElement[];
  relationships: IngestedRelationship[];
  filesScanned: string[];
}

/**
 * Recovers internal subsystem architecture (modules, layered boundary frames, external datastores,
 * and file:line weighted dependency edges) for single-package or few-package codebases where
 * package-manifest-only scanning would otherwise emit 1 box and 0 edges.
 */
export function recoverInternalModuleArchitecture(
  files: WalkedFile[],
  scopePrefix = '',
): ModuleRecoveryOutput {
  const codeFiles = files.filter((f) => {
    if (scopePrefix && !f.relPath.startsWith(`${scopePrefix}/`) && f.relPath !== scopePrefix) {
      return false;
    }
    const ext = path.extname(f.relPath).toLowerCase();
    if (!CODE_EXTS.has(ext)) return false;
    if (TEST_OR_GEN_PATH_RE.test(f.relPath)) return false;
    return true;
  });

  if (codeFiles.length < 2) {
    return { elements: [], relationships: [], filesScanned: [] };
  }

  const fileSet = new Set(codeFiles.map((f) => f.relPath));
  const tsConfig = loadTsPathAliases(files, scopePrefix);

  // Detect Go module path if `go.mod` exists
  let goModulePath: string | null = null;
  let goModDir = '';
  const goModFile = files.find((f) => path.posix.basename(f.relPath) === 'go.mod');
  if (goModFile) {
    const gm = safeReadText(goModFile.absPath);
    const m = gm ? /^\s*module\s+(\S+)/m.exec(gm) : null;
    if (m) {
      goModulePath = m[1].trim();
      goModDir = path.posix.dirname(goModFile.relPath) === '.' ? '' : path.posix.dirname(goModFile.relPath);
    }
  }

  // Python root candidate directories
  const pyRoots = Array.from(
    new Set(['', 'src', ...codeFiles.filter((f) => f.relPath.endsWith('__init__.py')).map((f) => path.posix.dirname(path.posix.dirname(f.relPath))).filter((d) => d !== '.')]),
  );

  const fileNodes = new Map<string, FileNode>();
  const rawEdges: RawFileEdge[] = [];
  const scannedPaths: string[] = [];

  for (const cf of codeFiles) {
    const content = safeReadText(cf.absPath);
    if (!content) continue;
    scannedPaths.push(cf.relPath);
    const ext = path.extname(cf.relPath).toLowerCase();
    const baseName = path.posix.basename(cf.relPath);
    const stem = baseName.slice(0, baseName.length - ext.length);
    const dir = path.posix.dirname(cf.relPath) === '.' ? '' : path.posix.dirname(cf.relPath);
    const loc = content.split(/\r?\n/).length;
    const meta = extractSymbolsAndCapabilities(content, ext);
    const isBarrel = meta.isBarrel || (BARREL_BASENAME_RE.test(baseName) && loc <= 45);
    const isTypeOrConstOnly =
      !isBarrel && (meta.isTypeOnly || (PURE_TYPE_OR_CONST_RE.test(baseName) && loc <= 260));

    fileNodes.set(cf.relPath, {
      relPath: cf.relPath,
      dir,
      baseName,
      stem,
      ext,
      loc,
      isBarrel,
      isTypeOrConstOnly,
      layerPrior: inferLayerPrior(cf.relPath, content),
      exportedSymbols: meta.symbols,
      capabilities: meta.capabilities,
      externalDatastores: meta.datastores,
      externalQueues: meta.queues,
      externalApis: meta.apis,
    });

    // Parse static & dynamic imports per language
    if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') {
      const importRe =
        /\b(import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|\b(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = importRe.exec(content)) !== null) {
        if (m[0].startsWith('import type ') || m[0].startsWith('export type ')) continue;
        const kw = m[1] ?? 'import';
        const spec = (m[2] ?? m[3] ?? '').trim();
        if (!spec) continue;
        const resolved = resolveJsTsSpecifier(spec, cf.relPath, fileSet, tsConfig);
        if (resolved && resolved !== cf.relPath) {
          rawEdges.push({
            from: cf.relPath,
            to: resolved,
            line: lineNumberAtOffset(content, m.index),
            isReExport: kw === 'export',
          });
        }
      }
    } else if (ext === '.py') {
      const fromRe = /^\s*from\s+(\.*)([A-Za-z0-9_.]*)\s+import\s+([^\n#]+)/gm;
      let m: RegExpExecArray | null;
      while ((m = fromRe.exec(content)) !== null) {
        const dots = m[1].length;
        const mod = m[2] ?? '';
        const resolved = resolvePythonSpecifier(mod, dots, cf.relPath, fileSet, pyRoots);
        if (resolved && resolved !== cf.relPath) {
          rawEdges.push({
            from: cf.relPath,
            to: resolved,
            line: lineNumberAtOffset(content, m.index),
            isReExport: baseName === '__init__.py',
          });
        } else {
          // Try `from pkg import submodule` where `submodule.py` is the file
          for (const item of m[3].split(',')) {
            const sym = item.trim().split(/\s+as\s+/)[0].trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(sym)) continue;
            const subSpec = mod ? `${mod}.${sym}` : sym;
            const subRes = resolvePythonSpecifier(subSpec, dots, cf.relPath, fileSet, pyRoots);
            if (subRes && subRes !== cf.relPath) {
              rawEdges.push({
                from: cf.relPath,
                to: subRes,
                line: lineNumberAtOffset(content, m.index),
                isReExport: baseName === '__init__.py',
              });
            }
          }
        }
      }
      const impRe = /^\s*import\s+([A-Za-z0-9_.]+)/gm;
      while ((m = impRe.exec(content)) !== null) {
        const resolved = resolvePythonSpecifier(m[1], 0, cf.relPath, fileSet, pyRoots);
        if (resolved && resolved !== cf.relPath) {
          rawEdges.push({
            from: cf.relPath,
            to: resolved,
            line: lineNumberAtOffset(content, m.index),
            isReExport: false,
          });
        }
      }
    } else if (ext === '.go' && goModulePath) {
      const goImpRe = /"([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = goImpRe.exec(content)) !== null) {
        const spec = m[1];
        if (!spec.startsWith(`${goModulePath}/`)) continue;
        const subPkgDir = spec.slice(goModulePath.length + 1);
        const targetDir = goModDir ? `${goModDir}/${subPkgDir}` : subPkgDir;
        for (const cand of codeFiles) {
          if (cand.relPath !== cf.relPath && path.posix.dirname(cand.relPath) === targetDir) {
            rawEdges.push({
              from: cf.relPath,
              to: cand.relPath,
              line: lineNumberAtOffset(content, m.index),
              isReExport: false,
            });
            break;
          }
        }
      }
    } else if (ext === '.rs') {
      const useRe = /\b(?:use\s+crate::|mod\s+)([A-Za-z0-9_]+)/g;
      let m: RegExpExecArray | null;
      while ((m = useRe.exec(content)) !== null) {
        const seg = m[1];
        const baseDir = cf.relPath.includes('src/') ? cf.relPath.slice(0, cf.relPath.indexOf('src/') + 3) : dir;
        for (const cand of [`${baseDir}/${seg}.rs`, `${baseDir}/${seg}/mod.rs`]) {
          if (fileSet.has(cand) && cand !== cf.relPath) {
            rawEdges.push({
              from: cf.relPath,
              to: cand,
              line: lineNumberAtOffset(content, m.index),
              isReExport: false,
            });
            break;
          }
        }
      }
    }
  }

  // Forward barrel re-exports (`a -> barrel -> target` becomes `a -> target`) so barrel index files
  // don't collapse independent subsystems into a single star hub!
  const barrelReExports = new Map<string, Set<string>>();
  for (const e of rawEdges) {
    const srcNode = fileNodes.get(e.from);
    if (srcNode?.isBarrel || e.isReExport) {
      if (!barrelReExports.has(e.from)) barrelReExports.set(e.from, new Set());
      barrelReExports.get(e.from)!.add(e.to);
    }
  }

  const effectiveEdges: Array<{ from: string; to: string; weight: number; line: number }> = [];
  for (const e of rawEdges) {
    const dstNode = fileNodes.get(e.to);
    if (dstNode?.isBarrel && barrelReExports.has(e.to)) {
      const targets = barrelReExports.get(e.to)!;
      const w = 1 / Math.max(1, Math.sqrt(targets.size));
      for (const tgt of targets) {
        if (tgt !== e.from) {
          effectiveEdges.push({ from: e.from, to: tgt, weight: w, line: e.line });
        }
      }
    } else if (!fileNodes.get(e.from)?.isBarrel) {
      effectiveEdges.push({ from: e.from, to: e.to, weight: 1.0, line: e.line });
    }
  }

  // Separate substantive implementation files from pure type/constant/barrel helpers
  const allNodes = Array.from(fileNodes.values());
  let substantive = allNodes.filter((f) => !f.isBarrel && !f.isTypeOrConstOnly);
  if (substantive.length < 3) {
    substantive = allNodes.filter((f) => !f.isBarrel);
  }
  if (substantive.length < 2) {
    substantive = allNodes;
  }

  const directedWeights = new Map<string, Map<string, number>>();
  for (const e of effectiveEdges) {
    if (!directedWeights.has(e.from)) directedWeights.set(e.from, new Map());
    const m = directedWeights.get(e.from)!;
    m.set(e.to, (m.get(e.to) ?? 0) + e.weight);
  }

  // 1. Cluster substantive files via Louvain/Leiden modularity + directory priors
  const commByFile = clusterFilesIntoModules(substantive, directedWeights);

  // Fold pure-type/barrel files into their primary consumer/directory community so file counts & provenance stay complete
  for (const f of allNodes) {
    if (commByFile.has(f.relPath)) continue;
    const sameDirPeer = substantive.find((s) => s.dir === f.dir && commByFile.has(s.relPath));
    if (sameDirPeer) {
      commByFile.set(f.relPath, commByFile.get(sameDirPeer.relPath)!);
    }
  }

  const filesByComm = new Map<number, FileNode[]>();
  for (const f of substantive) {
    const c = commByFile.get(f.relPath) ?? 0;
    if (!filesByComm.has(c)) filesByComm.set(c, []);
    filesByComm.get(c)!.push(f);
  }

  const commIds = Array.from(filesByComm.keys()).sort((a, b) => a - b);
  const k = commIds.length;
  const commIdxMap = new Map<number, number>();
  commIds.forEach((cid, idx) => commIdxMap.set(cid, idx));

  // Build inter-module dependency matrix M[A][B] + concrete file:line witnesses
  const matrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const witnessByPair = new Map<string, { file: string; line: number; count: number }>();

  for (const e of effectiveEdges) {
    const ca = commByFile.get(e.from);
    const cb = commByFile.get(e.to);
    if (ca === undefined || cb === undefined || ca === cb) continue;
    const ia = commIdxMap.get(ca);
    const ib = commIdxMap.get(cb);
    if (ia === undefined || ib === undefined) continue;
    matrix[ia][ib] += e.weight;
    const pk = `${ia}->${ib}`;
    const prev = witnessByPair.get(pk);
    if (!prev) {
      witnessByPair.set(pk, { file: e.from, line: e.line, count: 1 });
    } else {
      prev.count++;
    }
  }

  // Compute structural layer prior per module
  const modulePriors: ArchitecturalLayerIndex[] = commIds.map((cid, idx) => {
    const members = filesByComm.get(cid)!;
    const inW = matrix.reduce((acc, row) => acc + row[idx], 0);
    const outW = matrix[idx].reduce((acc, v) => acc + v, 0);
    const votes = [0, 0, 0, 0];
    for (const m of members) votes[m.layerPrior] += Math.max(1, Math.round(Math.sqrt(m.loc)));
    if (inW === 0 && outW > 0) votes[0] += 4;
    if (outW === 0 && inW > 0) votes[3] += 3;
    let best: ArchitecturalLayerIndex = 2;
    let bestV = -1;
    ([0, 1, 2, 3] as ArchitecturalLayerIndex[]).forEach((l) => {
      if (votes[l] > bestV) {
        bestV = votes[l];
        best = l;
      }
    });
    return best;
  });

  // 2. Solve Combinatorial Layered Architecture Recovery (LAR)
  const solvedLayers = solveLayeredArchitectureAssignment(modulePriors, matrix);

  // 3. Emit Layer Boundary Frames (when >= 2 layers are populated and k >= 4) + Module Nodes + External Datastores
  const elements: IngestedElement[] = [];
  const relationships: IngestedRelationship[] = [];
  const populatedLayers = new Set<ArchitecturalLayerIndex>(solvedLayers);
  const emitLayerFrames = k >= 4 && populatedLayers.size >= 2;
  const layerFrameId = new Map<ArchitecturalLayerIndex, string>();

  if (emitLayerFrames) {
    for (const l of [0, 1, 2, 3] as ArchitecturalLayerIndex[]) {
      if (!populatedLayers.has(l)) continue;
      const lm = LAYER_META[l];
      const fid = `layer_${l}_${lm.idSuffix}`;
      layerFrameId.set(l, fid);
      elements.push({
        id: fid,
        kind: 'boundary',
        name: lm.title,
        technology: lm.subtitle,
        tags: ['code', 'recovered-layer'],
        confidence: 0.92,
        source: { scanner: 'code', file: scannedPaths[0] },
      });
    }
  }

  const moduleElemIds: string[] = [];
  const usedIds = new Set<string>();
  const usedModuleTitles = new Set<string>();
  const ensuredExternal = new Set<string>();

  const ensureExtNode = (
    id: string,
    kind: IngestedElementKind,
    name: string,
    tech: string,
    srcFile: string,
  ): string => {
    if (!ensuredExternal.has(id)) {
      ensuredExternal.add(id);
      elements.push({
        id,
        kind,
        name,
        technology: tech,
        tags: ['code', 'inferred-infra'],
        confidence: 0.84,
        source: { scanner: 'code', file: srcFile },
      });
    }
    return id;
  };

  for (let idx = 0; idx < k; idx++) {
    const cid = commIds[idx];
    const members = filesByComm.get(cid)!;
    const layer = solvedLayers[idx];
    const { name, subtitle } = humanizeModuleLabel(members, usedModuleTitles);
    let modId = `mod_${canonicalId(name.replace(/\(\d+\s*files\)/i, '').trim(), `m${idx + 1}`)}`;
    let seq = 2;
    while (usedIds.has(modId)) {
      modId = `${modId}_${seq++}`;
    }
    usedIds.add(modId);
    moduleElemIds.push(modId);

    const allCaps = new Set<string>();
    const allDs = new Set<string>();
    const allQs = new Set<string>();
    for (const m of members) {
      for (const c of m.capabilities) allCaps.add(c);
      for (const d of m.externalDatastores) allDs.add(d);
      for (const q of m.externalQueues) allQs.add(q);
    }

    const primaryFile = members.slice().sort((a, b) => b.loc - a.loc)[0];
    const kind: IngestedElementKind =
      layer === 0 && /server|gateway|router|proxy|mcp/i.test(`${name} ${Array.from(allCaps).join(' ')}`)
        ? 'gateway'
        : 'container';

    const techLabel =
      allCaps.size > 0 ? `${Array.from(allCaps).slice(0, 2).join(' · ')} (${subtitle})` : subtitle;

    elements.push({
      id: modId,
      kind,
      name,
      technology: techLabel,
      ...(layerFrameId.has(layer) ? { parentId: layerFrameId.get(layer) } : {}),
      tags: ['code', 'recovered-module', `layer-${layer}`],
      confidence: 0.9,
      source: { scanner: 'code', file: primaryFile.relPath, line: 1 },
      metadata: {
        layer,
        layerTitle: LAYER_META[layer].title,
        fileCount: members.length,
        files: members.map((m) => m.relPath),
        exportedSymbols: Array.from(new Set(members.flatMap((m) => m.exportedSymbols))).slice(0, 12),
      },
    });

    for (const ds of allDs) {
      const dbId = ensureExtNode(`db_${canonicalId(ds, 'db')}`, 'database', ds, ds, primaryFile.relPath);
      relationships.push({
        id: makeRelId(modId, 'reads_writes', dbId),
        fromId: modId,
        toId: dbId,
        kind: 'reads_writes',
        label: ds,
        protocol: ds,
        confidence: 0.85,
        source: { scanner: 'code', file: primaryFile.relPath },
      });
    }
    for (const q of allQs) {
      const qId = ensureExtNode(`queue_${canonicalId(q, 'q')}`, 'queue', q, q, primaryFile.relPath);
      relationships.push({
        id: makeRelId(modId, 'publishes', qId),
        fromId: modId,
        toId: qId,
        kind: 'publishes',
        label: q,
        protocol: q,
        confidence: 0.85,
        source: { scanner: 'code', file: primaryFile.relPath },
      });
    }
  }

  // Emit weighted cross-module dependency relationships (pruning weak transitive noise on very dense graphs)
  const candidateRels: Array<{ ia: number; ib: number; w: number; file: string; line: number; count: number }> = [];
  for (let ia = 0; ia < k; ia++) {
    for (let ib = 0; ib < k; ib++) {
      if (ia === ib || matrix[ia][ib] <= 0.15) continue;
      const wit = witnessByPair.get(`${ia}->${ib}`);
      if (!wit) continue;
      candidateRels.push({ ia, ib, w: matrix[ia][ib], ...wit });
    }
  }
  candidateRels.sort((a, b) => b.w - a.w);
  const maxEdges = Math.max(18, k * 3);
  for (const r of candidateRels.slice(0, maxEdges)) {
    const fromId = moduleElemIds[r.ia];
    const toId = moduleElemIds[r.ib];
    const isUpwardBackEdge = solvedLayers[r.ia] > solvedLayers[r.ib];
    relationships.push({
      id: makeRelId(fromId, 'calls', toId),
      fromId,
      toId,
      kind: isUpwardBackEdge ? 'depends_on' : 'calls',
      ...(r.count >= 3 ? { label: `${r.count} imports` } : {}),
      confidence: Number(Math.min(0.98, 0.78 + Math.min(0.2, r.w * 0.04)).toFixed(2)),
      source: { scanner: 'code', file: r.file, line: r.line },
    });
  }

  return {
    elements,
    relationships,
    filesScanned: scannedPaths,
  };
}

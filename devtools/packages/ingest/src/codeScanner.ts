import * as path from 'node:path';
import type {
  CodeGranularity,
  IngestedElement,
  IngestedElementKind,
  IngestedRelationship,
  IngestedRelationshipKind,
  ScannerOutput,
} from './types.js';
import {
  canonicalId,
  canonicalName,
  makeRelId,
  safeReadText,
  type WalkedFile,
} from './utils.js';
import { recoverInternalModuleArchitecture } from './moduleRecovery.js';

interface ServicePackage {
  id: string;
  name: string;
  dir: string; // POSIX relative directory, '' for root
  language: 'python' | 'typescript' | 'go' | 'rust' | 'docker';
  parentId?: string;
  declaredDeps: Set<string>;
  frameworks: Set<string>;
  datastores: Set<string>;
  queues: Set<string>;
  protocols: Set<string>;
  endpoints: Set<string>;
  envVars: Map<string, string>; // envVarName -> file:line
  ports: Set<string>;
  manifestFile: string;
  tags: Set<string>;
}

const SOURCE_EXTS = new Set(['.py', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.go']);

function dirOf(relPath: string): string {
  const d = path.posix.dirname(relPath);
  return d === '.' ? '' : d;
}

function isDirPrefix(parentDir: string, fileDir: string): boolean {
  if (parentDir === '') return true;
  return fileDir === parentDir || fileDir.startsWith(`${parentDir}/`);
}

function parsePyprojectName(content: string): string | undefined {
  const projSection = /\[project\][\s\S]*?(?=\n\[|$)/.exec(content);
  const block = projSection ? projSection[0] : content;
  const nameMatch = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(block);
  return nameMatch?.[1];
}

function parseCargoName(content: string): string | undefined {
  const pkgSection = /\[package\][\s\S]*?(?=\n\[|$)/.exec(content);
  const block = pkgSection ? pkgSection[0] : content;
  const nameMatch = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(block);
  return nameMatch?.[1];
}

function parseGoModuleName(content: string): string | undefined {
  const m = /^\s*module\s+(\S+)/m.exec(content);
  if (!m) return undefined;
  const parts = m[1].split('/');
  return parts[parts.length - 1] || m[1];
}

function detectDepsInText(text: string, pkg: ServicePackage): void {
  const lower = text.toLowerCase();
  // Python
  if (/\bfastapi\b/.test(lower)) pkg.frameworks.add('FastAPI');
  if (/\bflask\b/.test(lower)) pkg.frameworks.add('Flask');
  if (/\bdjango\b/.test(lower)) pkg.frameworks.add('Django');
  if (/\bsqlalchemy\b/.test(lower)) pkg.datastores.add('SQLAlchemy');
  if (/\b(psycopg|asyncpg|pg8000)\b/.test(lower)) pkg.datastores.add('PostgreSQL');
  if (/\b(aiosqlite|sqlite3)\b/.test(lower)) pkg.datastores.add('SQLite');
  if (/\b(pymongo|motor)\b/.test(lower)) pkg.datastores.add('MongoDB');
  if (/\b(redis|aioredis|ioredis|go-redis)\b/.test(lower)) pkg.datastores.add('Redis');
  if (/\b(google-cloud-pubsub|pubsub_v1)\b/.test(lower)) pkg.queues.add('GCP Pub/Sub');
  if (/\b(kafkajs|aiokafka|kafka-python|confluent-kafka|kafka-go)\b/.test(lower)) pkg.queues.add('Apache Kafka');
  if (/\b(pika|aio-pika|amqplib)\b/.test(lower)) pkg.queues.add('RabbitMQ');
  if (/\b(httpx|aiohttp|requests)\b/.test(lower)) pkg.protocols.add('HTTP');
  if (/\b(websockets|socket\.io)\b/.test(lower)) pkg.protocols.add('WebSocket');

  // Node / TS
  if (/\bexpress\b/.test(lower)) pkg.frameworks.add('Express');
  if (/\bfastify\b/.test(lower)) pkg.frameworks.add('Fastify');
  if (/\bnext\b/.test(lower)) pkg.frameworks.add('Next.js');
  if (/\breact\b/.test(lower)) pkg.frameworks.add('React');
  if (/@modelcontextprotocol\/sdk/.test(lower)) pkg.frameworks.add('MCP Server');
  if (/\bprisma\b/.test(lower)) pkg.datastores.add('Prisma DB');
  if (/"pg"\s*:/.test(lower)) pkg.datastores.add('PostgreSQL');
  if (/\bmongoose\b/.test(lower)) pkg.datastores.add('MongoDB');

  // Go
  if (/gin-gonic\/gin/.test(lower)) pkg.frameworks.add('Gin');
  if (/labstack\/echo/.test(lower)) pkg.frameworks.add('Echo');
  if (/jackc\/pgx/.test(lower)) pkg.datastores.add('PostgreSQL');

  // Rust
  if (/\baxum\b/.test(lower)) pkg.frameworks.add('Axum');
  if (/\bactix-web\b/.test(lower)) pkg.frameworks.add('Actix');
  if (/\bsqlx\b/.test(lower)) pkg.datastores.add('SQL');
}

function scanSourceContent(content: string, ext: string, relFile: string, pkg: ServicePackage): void {
  if (ext === '.py') {
    // FastAPI / Flask / Django routes
    const pyRouteRe = /@(?:app|router|bp|blueprint)\.(get|post|put|patch|delete|websocket)\(\s*["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = pyRouteRe.exec(content)) !== null) {
      pkg.endpoints.add(`${m[1].toUpperCase()} ${m[2]}`);
    }
    if (/\bFastAPI\s*\(/.test(content) || /\bAPIRouter\s*\(/.test(content)) pkg.frameworks.add('FastAPI');
    if (/\bFlask\s*\(/.test(content)) pkg.frameworks.add('Flask');
    if (/\burlpatterns\s*=/.test(content)) pkg.frameworks.add('Django');

    // Clients & datastores
    if (/\bsqlite3\.connect\b|\baiosqlite\.connect\b/.test(content)) pkg.datastores.add('SQLite');
    if (/\bcreate_engine\b|\bcreate_async_engine\b/.test(content)) pkg.datastores.add('SQLAlchemy');
    if (/\bpsycopg2?\.connect\b|\basyncpg\.connect\b/.test(content)) pkg.datastores.add('PostgreSQL');
    if (/\bredis\.(?:Redis|StrictRedis|from_url|asyncio)\b/.test(content)) pkg.datastores.add('Redis');
    if (/\bPublisherClient\b|\bSubscriberClient\b/.test(content)) pkg.queues.add('GCP Pub/Sub');
    if (/\bhttpx\.(?:AsyncClient|Client|get|post)\b|\brequests\.(?:get|post|put|delete)\b/.test(content)) {
      pkg.protocols.add('HTTP');
    }
    if (/\bWebSocket\b|\bwebsockets\.connect\b/.test(content)) pkg.protocols.add('WebSocket');
  } else if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') {
    const jsRouteRe = /\b(?:app|router|fastify)\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/gi;
    let m: RegExpExecArray | null;
    while ((m = jsRouteRe.exec(content)) !== null) {
      pkg.endpoints.add(`${m[1].toUpperCase()} ${m[2]}`);
    }
    if (/\bexpress\s*\(\s*\)/.test(content)) pkg.frameworks.add('Express');
    if (/\bFastify\s*\(/.test(content)) pkg.frameworks.add('Fastify');
    if (/\bnew\s+McpServer\b|\b@modelcontextprotocol\/sdk\b/.test(content)) pkg.frameworks.add('MCP Server');
    if (/\bnew\s+(?:Pool|Client)\b[\s\S]{0,80}\bpg\b|\bfrom\s+['"]pg['"]/.test(content)) pkg.datastores.add('PostgreSQL');
    if (/\bnew\s+Redis\b|\bfrom\s+['"]ioredis['"]/.test(content)) pkg.datastores.add('Redis');
    if (/\bPrismaClient\b/.test(content)) pkg.datastores.add('Prisma DB');
    if (/\bfrom\s+['"]kafkajs['"]|\bnew\s+Kafka\b/.test(content)) pkg.queues.add('Apache Kafka');
    if (/\bfetch\s*\(|\baxios\.(?:get|post|put|delete|create)\b/.test(content)) pkg.protocols.add('HTTP');
  } else if (ext === '.go') {
    if (/\bgin\.Default\b|\bgin\.New\b/.test(content)) pkg.frameworks.add('Gin');
    if (/\becho\.New\b/.test(content)) pkg.frameworks.add('Echo');
    if (/\bhttp\.ListenAndServe\b|\bhttp\.HandleFunc\b/.test(content)) pkg.frameworks.add('net/http');
    if (/\bpgx\.Connect\b|\bpgxpool\.New\b/.test(content)) pkg.datastores.add('PostgreSQL');
    if (/\bredis\.NewClient\b/.test(content)) pkg.datastores.add('Redis');
  }

  // Cross-service / datastore env var wiring across all languages
  const envRe =
    /(?:os\.getenv|os\.environ\.get|os\.Getenv)\(\s*["']([A-Z][A-Z0-9_]{2,})["']|os\.environ\[\s*["']([A-Z][A-Z0-9_]{2,})["']\s*\]|process\.env\.([A-Z][A-Z0-9_]{2,})|process\.env\[\s*["']([A-Z][A-Z0-9_]{2,})["']\s*\]/g;
  let em: RegExpExecArray | null;
  while ((em = envRe.exec(content)) !== null) {
    const varName = em[1] || em[2] || em[3] || em[4];
    if (!varName) continue;
    if (
      /(?:_URL|_URI|_ENDPOINT|_HOST|_BROKERS|_SQLITE_PATH|DATABASE_URL|REDIS_URL|MONGO_URL|KAFKA_)/i.test(varName)
    ) {
      if (!pkg.envVars.has(varName)) {
        pkg.envVars.set(varName, relFile);
      }
    }
  }
}

function formatTechnology(pkg: ServicePackage): string {
  const langLabel =
    pkg.language === 'python'
      ? 'Python'
      : pkg.language === 'typescript'
        ? 'TypeScript/Node'
        : pkg.language === 'go'
          ? 'Go'
          : pkg.language === 'rust'
            ? 'Rust'
            : 'Docker';
  const fws = Array.from(pkg.frameworks);
  if (fws.length > 0) {
    return `${langLabel} / ${fws.slice(0, 3).join(', ')}`;
  }
  return langLabel;
}

export function scanCodebase(
  files: WalkedFile[],
  opts: { granularity?: CodeGranularity } = {},
): ScannerOutput {
  const granularity: CodeGranularity = opts.granularity ?? 'auto';
  const elements: IngestedElement[] = [];
  const relationships: IngestedRelationship[] = [];
  const filesScanned: string[] = [];
  const warnings: string[] = [];

  const packagesByDir = new Map<string, ServicePackage>();
  const workspaceRoots: Array<{ id: string; name: string; dir: string; file: string }> = [];

  // Phase 1: Discover service packages & workspace roots from manifests
  for (const file of files) {
    const base = path.basename(file.relPath);
    const dir = dirOf(file.relPath);

    if (base === 'pyproject.toml') {
      const content = safeReadText(file.absPath);
      if (!content) continue;
      filesScanned.push(file.relPath);
      const name = parsePyprojectName(content) || (dir ? path.posix.basename(dir) : 'python-service');
      const pkg: ServicePackage = packagesByDir.get(dir) ?? {
        id: canonicalId(name, 'svc'),
        name,
        dir,
        language: 'python',
        declaredDeps: new Set(),
        frameworks: new Set(),
        datastores: new Set(),
        queues: new Set(),
        protocols: new Set(),
        endpoints: new Set(),
        envVars: new Map(),
        ports: new Set(),
        manifestFile: file.relPath,
        tags: new Set(['code', 'python']),
      };
      const depSection = /dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(content);
      if (depSection) {
        const strRe = /["']([a-zA-Z0-9_@/-]+)/g;
        let dm: RegExpExecArray | null;
        while ((dm = strRe.exec(depSection[1])) !== null) {
          pkg.declaredDeps.add(dm[1]);
        }
      }
      detectDepsInText(content, pkg);
      packagesByDir.set(dir, pkg);
    } else if (base === 'package.json') {
      const content = safeReadText(file.absPath);
      if (!content) continue;
      let parsed: Record<string, unknown>;
      try {
        const raw = JSON.parse(content);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        parsed = raw as Record<string, unknown>;
      } catch {
        continue;
      }
      // Record workspace root orchestrators as architectural boundaries for their member packages
      if (parsed.private === true && Array.isArray(parsed.workspaces) && !parsed.dependencies) {
        const wsName =
          typeof parsed.name === 'string' && parsed.name.trim()
            ? parsed.name.trim()
            : path.posix.basename(dir) || 'workspace';
        workspaceRoots.push({
          id: `ws_${canonicalId(wsName, 'workspace')}`,
          name: wsName,
          dir,
          file: file.relPath,
        });
        continue;
      }
      filesScanned.push(file.relPath);
      const rawName = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : path.posix.basename(dir) || 'node-service';
      const pkg: ServicePackage = packagesByDir.get(dir) ?? {
        id: canonicalId(rawName, 'svc'),
        name: rawName,
        dir,
        language: 'typescript',
        declaredDeps: new Set(),
        frameworks: new Set(),
        datastores: new Set(),
        queues: new Set(),
        protocols: new Set(),
        endpoints: new Set(),
        envVars: new Map(),
        ports: new Set(),
        manifestFile: file.relPath,
        tags: new Set(['code', 'node']),
      };
      for (const field of ['dependencies', 'peerDependencies'] as const) {
        const depObj = parsed[field];
        if (depObj && typeof depObj === 'object' && !Array.isArray(depObj)) {
          for (const depName of Object.keys(depObj as Record<string, unknown>)) {
            pkg.declaredDeps.add(depName);
          }
        }
      }
      detectDepsInText(content, pkg);
      packagesByDir.set(dir, pkg);
    } else if (base === 'go.mod') {
      const content = safeReadText(file.absPath);
      if (!content) continue;
      filesScanned.push(file.relPath);
      const name = parseGoModuleName(content) || path.posix.basename(dir) || 'go-service';
      const pkg: ServicePackage = packagesByDir.get(dir) ?? {
        id: canonicalId(name, 'svc'),
        name,
        dir,
        language: 'go',
        declaredDeps: new Set(),
        frameworks: new Set(),
        datastores: new Set(),
        queues: new Set(),
        protocols: new Set(),
        endpoints: new Set(),
        envVars: new Map(),
        ports: new Set(),
        manifestFile: file.relPath,
        tags: new Set(['code', 'go']),
      };
      detectDepsInText(content, pkg);
      packagesByDir.set(dir, pkg);
    } else if (base === 'Cargo.toml') {
      const content = safeReadText(file.absPath);
      if (!content) continue;
      const name = parseCargoName(content);
      if (!name) continue; // skip workspace-only Cargo.toml
      filesScanned.push(file.relPath);
      const pkg: ServicePackage = packagesByDir.get(dir) ?? {
        id: canonicalId(name, 'svc'),
        name,
        dir,
        language: 'rust',
        declaredDeps: new Set(),
        frameworks: new Set(),
        datastores: new Set(),
        queues: new Set(),
        protocols: new Set(),
        endpoints: new Set(),
        envVars: new Map(),
        ports: new Set(),
        manifestFile: file.relPath,
        tags: new Set(['code', 'rust']),
      };
      detectDepsInText(content, pkg);
      packagesByDir.set(dir, pkg);
    }
  }

  // Also enrich or discover services from Dockerfiles
  for (const file of files) {
    if (path.basename(file.relPath) !== 'Dockerfile') continue;
    const content = safeReadText(file.absPath);
    if (!content) continue;
    filesScanned.push(file.relPath);
    const dir = dirOf(file.relPath);
    let pkg = packagesByDir.get(dir);
    if (!pkg) {
      const name = dir ? path.posix.basename(dir) : 'app';
      pkg = {
        id: canonicalId(name, 'svc'),
        name,
        dir,
        language: 'docker',
        declaredDeps: new Set(),
        frameworks: new Set(),
        datastores: new Set(),
        queues: new Set(),
        protocols: new Set(),
        endpoints: new Set(),
        envVars: new Map(),
        ports: new Set(),
        manifestFile: file.relPath,
        tags: new Set(['code', 'docker']),
      };
      packagesByDir.set(dir, pkg);
    } else {
      pkg.tags.add('docker');
    }
    const exposeRe = /^\s*EXPOSE\s+([0-9\s/a-z]+)/gim;
    let m: RegExpExecArray | null;
    while ((m = exposeRe.exec(content)) !== null) {
      for (const tok of m[1].trim().split(/\s+/)) {
        if (tok) pkg.ports.add(tok);
      }
    }
  }

  // When granularity === 'module', OR when granularity === 'auto' on a single-package / 2-package repository
  // with >= 4 source files, package-manifest-only scanning produces a useless 1-box / 0-edge diagram.
  // Activate Frontier File-Import AST + Louvain/Leiden Modularity + LAR Layered Architecture Recovery!
  const nonDockerPackages = Array.from(packagesByDir.values()).filter((p) => p.language !== 'docker');
  const codeFileCount = files.filter((f) => SOURCE_EXTS.has(path.extname(f.relPath).toLowerCase())).length;
  const shouldRecoverModules =
    granularity === 'module' ||
    (granularity === 'auto' &&
      packagesByDir.size <= 2 &&
      nonDockerPackages.length <= 2 &&
      codeFileCount >= 4);
  if (shouldRecoverModules) {
    const recovered = recoverInternalModuleArchitecture(files);
    if (recovered.elements.length >= 2) {
      return {
        scanner: 'code',
        elements: recovered.elements,
        relationships: recovered.relationships,
        filesScanned: Array.from(new Set([...filesScanned, ...recovered.filesScanned])),
        warnings,
      };
    }
  }
  const sortedPackages = Array.from(packagesByDir.values()).sort((a, b) => b.dir.length - a.dir.length);

  // Phase 2: Scan source files scoped to nearest service package
  for (const file of files) {
    const ext = path.extname(file.relPath).toLowerCase();
    if (!SOURCE_EXTS.has(ext)) continue;
    // Skip test files for cleaner architecture signal
    if (/(?:^|\/)(?:tests?|__tests__|spec)\//i.test(file.relPath) || /\.(?:test|spec)\.[jt]sx?$/i.test(file.relPath)) {
      continue;
    }

    const fileDir = dirOf(file.relPath);
    const owner = sortedPackages.find((p) => isDirPrefix(p.dir, fileDir));
    if (!owner) continue;

    const content = safeReadText(file.absPath);
    if (!content) continue;
    filesScanned.push(file.relPath);
    scanSourceContent(content, ext, file.relPath, owner);
  }

  // Phase 3: Emit elements & relationships
  const pkgByCanonical = new Map<string, ServicePackage>();
  const emittedIds = new Set<string>();
  const seenRels = new Set<string>();

  // Attach sub-workspace boundary elements when >= 2 packages belong to a workspace root
  const sortedWorkspaces = [...workspaceRoots].sort((a, b) => b.dir.length - a.dir.length);
  const wsMemberCounts = new Map<string, number>();
  for (const pkg of packagesByDir.values()) {
    const ws = sortedWorkspaces.find((w) => w.dir !== '' && pkg.dir.startsWith(`${w.dir}/`));
    if (ws) {
      pkg.parentId = ws.id;
      wsMemberCounts.set(ws.id, (wsMemberCounts.get(ws.id) ?? 0) + 1);
    }
  }
  for (const ws of sortedWorkspaces) {
    if ((wsMemberCounts.get(ws.id) ?? 0) >= 2 && !emittedIds.has(ws.id)) {
      emittedIds.add(ws.id);
      elements.push({
        id: ws.id,
        kind: 'boundary',
        name: ws.name,
        technology: 'Monorepo Workspace',
        tags: ['code', 'workspace'],
        confidence: 0.92,
        source: { scanner: 'code', file: ws.file },
      });
    }
  }

  for (const pkg of packagesByDir.values()) {
    pkgByCanonical.set(canonicalName(pkg.name), pkg);
    if (pkg.dir) {
      pkgByCanonical.set(canonicalName(path.posix.basename(pkg.dir)), pkg);
    }

    const activeParentId =
      pkg.parentId && emittedIds.has(pkg.parentId) ? pkg.parentId : undefined;

    const el: IngestedElement = {
      id: pkg.id,
      kind: 'container',
      name: pkg.name,
      technology: formatTechnology(pkg),
      ...(activeParentId ? { parentId: activeParentId } : {}),
      tags: Array.from(pkg.tags),
      confidence: 0.85,
      source: { scanner: 'code', file: pkg.manifestFile },
      metadata: {
        dir: pkg.dir || '.',
        language: pkg.language,
        ...(pkg.frameworks.size > 0 ? { frameworks: Array.from(pkg.frameworks) } : {}),
        ...(pkg.ports.size > 0 ? { ports: Array.from(pkg.ports) } : {}),
        ...(pkg.endpoints.size > 0 ? { endpointCount: pkg.endpoints.size, endpoints: Array.from(pkg.endpoints).slice(0, 25) } : {}),
        ...(pkg.protocols.size > 0 ? { protocols: Array.from(pkg.protocols) } : {}),
      },
    };
    elements.push(el);
    emittedIds.add(el.id);
  }

  const ensureInfraNode = (
    id: string,
    kind: IngestedElementKind,
    name: string,
    technology: string,
    tag: string,
    sourceFile: string,
  ): string => {
    if (!emittedIds.has(id)) {
      emittedIds.add(id);
      elements.push({
        id,
        kind,
        name,
        technology,
        tags: ['code', tag, 'inferred'],
        confidence: 0.72,
        source: { scanner: 'code', file: sourceFile },
      });
    }
    return id;
  };

  const addRel = (
    fromId: string,
    toId: string,
    kind: IngestedRelationshipKind,
    label: string,
    protocol: string | undefined,
    file: string,
    confidence: number,
  ) => {
    if (fromId === toId) return;
    const key = `${fromId}|${kind}|${toId}`;
    if (seenRels.has(key)) return;
    seenRels.add(key);
    relationships.push({
      id: makeRelId(fromId, kind, toId),
      fromId,
      toId,
      kind,
      label,
      ...(protocol ? { protocol } : {}),
      confidence,
      source: { scanner: 'code', file },
    });
  };

  for (const pkg of packagesByDir.values()) {
    // Wire internal workspace package-to-package manifest dependencies (e.g. naksa-mcp -> @naksa/engine)
    for (const depName of pkg.declaredDeps) {
      const depTarget = pkgByCanonical.get(canonicalName(depName));
      if (depTarget && depTarget.id !== pkg.id) {
        addRel(pkg.id, depTarget.id, 'depends_on', 'imports', undefined, pkg.manifestFile, 0.94);
      }
    }

    // Wire detected datastores
    for (const ds of pkg.datastores) {
      if (ds === 'SQLAlchemy' && (pkg.datastores.has('PostgreSQL') || pkg.datastores.has('SQLite'))) {
        continue; // prefer concrete DB engine over ORM
      }
      const dbId = `db_${canonicalId(ds, 'db')}`;
      ensureInfraNode(dbId, 'database', ds, ds, 'database', pkg.manifestFile);
      addRel(pkg.id, dbId, 'reads_writes', ds, ds, pkg.manifestFile, 0.78);
    }

    // Wire detected queues
    for (const q of pkg.queues) {
      const qId = `queue_${canonicalId(q, 'queue')}`;
      ensureInfraNode(qId, 'queue', q, q, 'queue', pkg.manifestFile);
      addRel(pkg.id, qId, 'publishes', q, q, pkg.manifestFile, 0.78);
    }

    // Wire cross-service env URL variables (e.g. NAKSA_CORE_URL -> naksa-core)
    for (const [envVar, refFile] of pkg.envVars.entries()) {
      const upper = envVar.toUpperCase();
      if (upper === 'DATABASE_URL' || upper.endsWith('_DATABASE_URL')) {
        const dbId = ensureInfraNode('db_database', 'database', 'Database', 'SQL Database', 'database', refFile);
        addRel(pkg.id, dbId, 'reads_writes', envVar, 'SQL', refFile, 0.82);
        continue;
      }
      if (upper === 'REDIS_URL' || upper.endsWith('_REDIS_URL')) {
        const dbId = ensureInfraNode('db_redis', 'database', 'Redis', 'Redis', 'cache', refFile);
        addRel(pkg.id, dbId, 'reads_writes', envVar, 'Redis', refFile, 0.82);
        continue;
      }
      if (upper.includes('OLLAMA')) {
        const extId = ensureInfraNode('ollama', 'external', 'Ollama', 'Ollama LLM', 'ai', refFile);
        addRel(pkg.id, extId, 'calls', envVar, 'HTTP', refFile, 0.82);
        continue;
      }
      if (upper.includes('PUBLIC_')) continue;

      // Strip trailing _URL / _URI / _ENDPOINT / _HOST / _BASE_URL and match against discovered service packages
      const stripped = upper.replace(/(?:_BASE)?(?:_URL|_URI|_ENDPOINT|_HOST)$/, '');
      const targetCand = canonicalName(stripped);
      if (!targetCand) continue;

      const targetPkg = pkgByCanonical.get(targetCand);
      if (targetPkg && targetPkg.id !== pkg.id) {
        addRel(pkg.id, targetPkg.id, 'calls', envVar, 'HTTP', refFile, 0.88);
      }
    }
  }

  return {
    scanner: 'code',
    elements,
    relationships,
    filesScanned,
    warnings,
  };
}

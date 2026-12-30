import * as fs from 'node:fs';
import * as path from 'node:path';
import type { IngestedElementKind, IngestedRelationshipKind } from './types.js';

export const DEFAULT_MAX_FILE_SIZE_BYTES = 512 * 1024; // 512 KB
export const DEFAULT_MAX_FILES = 5000;

export const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  'env',
  'dist',
  'build',
  'releases',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.terraform',
  'target',
  'coverage',
  '.gradle',
  'Pods',
  'DerivedData',
  '.idea',
  '.vscode',
  '.cache',
  'out',
]);

export interface WalkedFile {
  absPath: string;
  relPath: string;
  size: number;
}

export interface WalkOptions {
  maxFileSizeBytes?: number;
  maxFiles?: number;
  ignoreDirs?: string[];
}

/**
 * Recursively walks a directory tree safely without following symlinks,
 * skipping ignored directories and files exceeding maxFileSizeBytes.
 */
export function walkFiles(rootDir: string, opts: WalkOptions = {}): WalkedFile[] {
  const resolvedRoot = path.resolve(rootDir);
  if (!fs.existsSync(resolvedRoot)) {
    return [];
  }
  const maxFileSizeBytes = opts.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  const maxFiles = opts.maxFiles ?? DEFAULT_MAX_FILES;
  const ignoreSet = new Set(DEFAULT_IGNORE_DIRS);
  if (opts.ignoreDirs) {
    for (const d of opts.ignoreDirs) ignoreSet.add(d);
  }

  const results: WalkedFile[] = [];
  const stack: string[] = [resolvedRoot];

  while (stack.length > 0 && results.length < maxFiles) {
    const currentDir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }
    // Sort deterministically for stable output across OSes
    entries.sort((a, b) => a.name.localeCompare(b.name));

    const subdirs: string[] = [];
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.isSymbolicLink()) continue;

      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (ignoreSet.has(entry.name)) continue;
        subdirs.push(fullPath);
      } else if (entry.isFile()) {
        let size = 0;
        try {
          const stat = fs.statSync(fullPath);
          size = stat.size;
        } catch {
          continue;
        }
        if (size > maxFileSizeBytes) continue;
        results.push({
          absPath: fullPath,
          relPath: toPosixRelPath(resolvedRoot, fullPath),
          size,
        });
      }
    }
    // Push in reverse so stack pops in ascending alphabetical order
    for (let i = subdirs.length - 1; i >= 0; i--) {
      stack.push(subdirs[i]);
    }
  }

  return results;
}

export function toPosixRelPath(rootDir: string, absPath: string): string {
  return path.relative(rootDir, absPath).split(path.sep).join('/');
}

export function safeReadText(filePath: string, maxBytes = DEFAULT_MAX_FILE_SIZE_BYTES): string | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buf = fs.readFileSync(filePath);
    // Quick binary check (NUL byte in first 4KB)
    const probeLen = Math.min(buf.length, 4096);
    for (let i = 0; i < probeLen; i++) {
      if (buf[i] === 0) return null;
    }
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Deterministic canonical identifier slug (lowercase alphanumeric + underscores).
 */
export function canonicalId(raw: string, prefix = 'el'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@[^/]+\//, '') // strip npm scope for cleaner IDs if needed
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || prefix;
}

/**
 * Canonical name for cross-scanner matching and drift comparison.
 * Strips separators, casing, and common punctuation so `naksa-core`, `naksa_core`,
 * and `Naksa Core` all normalize to `naksacore`.
 */
export function canonicalName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@[^/]+\//, '')
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Finds the 1-based line number of the first occurrence of a substring or regex.
 */
export function findLineNumber(content: string, pattern: string | RegExp): number | undefined {
  let idx = -1;
  if (typeof pattern === 'string') {
    idx = content.indexOf(pattern);
  } else {
    const match = pattern.exec(content);
    idx = match ? match.index : -1;
  }
  if (idx < 0) return undefined;
  let line = 1;
  for (let i = 0; i < idx; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

export interface ImageClassification {
  kind: IngestedElementKind;
  technology: string;
  tags: string[];
}

/**
 * Classifies a container image (Docker Compose / Kubernetes) into semantic kind & technology.
 */
export function classifyImage(image: string, serviceName?: string): ImageClassification {
  const lower = image.toLowerCase();
  const nameLower = (serviceName ?? '').toLowerCase();
  const combined = `${lower} ${nameLower}`;

  if (/\b(postgres|postgresql|postgis|timescaledb|pgvector)\b/.test(combined)) {
    return { kind: 'database', technology: 'PostgreSQL', tags: ['database', 'sql'] };
  }
  if (/\b(mysql|mariadb)\b/.test(combined)) {
    return { kind: 'database', technology: combined.includes('mariadb') ? 'MariaDB' : 'MySQL', tags: ['database', 'sql'] };
  }
  if (/\b(mongo|mongodb)\b/.test(combined)) {
    return { kind: 'database', technology: 'MongoDB', tags: ['database', 'nosql'] };
  }
  if (/\b(redis|valkey|dragonfly|keydb)\b/.test(combined)) {
    return { kind: 'database', technology: 'Redis', tags: ['cache', 'database'] };
  }
  if (/\b(memcached)\b/.test(combined)) {
    return { kind: 'database', technology: 'Memcached', tags: ['cache'] };
  }
  if (/\b(clickhouse)\b/.test(combined)) {
    return { kind: 'database', technology: 'ClickHouse', tags: ['database', 'analytics'] };
  }
  if (/\b(cockroach|cockroachdb)\b/.test(combined)) {
    return { kind: 'database', technology: 'CockroachDB', tags: ['database', 'sql'] };
  }
  if (/\b(cassandra|scylla|scylladb)\b/.test(combined)) {
    return { kind: 'database', technology: 'Cassandra', tags: ['database', 'nosql'] };
  }
  if (/\b(elasticsearch|opensearch|meilisearch|typesense|qdrant|weaviate|milvus|chromadb|chroma)\b/.test(combined)) {
    const label = combined.includes('opensearch')
      ? 'OpenSearch'
      : combined.includes('elastic')
        ? 'Elasticsearch'
        : combined.includes('qdrant')
          ? 'Qdrant'
          : combined.includes('milvus')
            ? 'Milvus'
            : combined.includes('chroma')
              ? 'ChromaDB'
              : 'Search Index';
    return { kind: 'database', technology: label, tags: ['database', 'search'] };
  }
  if (/\b(neo4j)\b/.test(combined)) {
    return { kind: 'database', technology: 'Neo4j', tags: ['database', 'graph'] };
  }
  if (/\b(sqlite)\b/.test(combined)) {
    return { kind: 'database', technology: 'SQLite', tags: ['database', 'sql'] };
  }
  if (/\b(minio|localstack)\b/.test(combined)) {
    return {
      kind: 'cloud_resource',
      technology: combined.includes('minio') ? 'MinIO S3' : 'LocalStack',
      tags: ['storage', 'object-store'],
    };
  }
  if (/\b(kafka|redpanda|confluentinc\/cp-kafka)\b/.test(combined)) {
    return { kind: 'queue', technology: 'Apache Kafka', tags: ['queue', 'streaming'] };
  }
  if (/\b(rabbitmq)\b/.test(combined)) {
    return { kind: 'queue', technology: 'RabbitMQ', tags: ['queue', 'amqp'] };
  }
  if (/\b(nats)\b/.test(combined)) {
    return { kind: 'queue', technology: 'NATS', tags: ['queue', 'messaging'] };
  }
  if (/\b(pulsar|activemq|mosquitto|emqx)\b/.test(combined)) {
    return { kind: 'queue', technology: 'Message Broker', tags: ['queue', 'messaging'] };
  }
  if (/\b(nginx|traefik|envoy|haproxy|kong|caddy|apisix)\b/.test(combined)) {
    const label = combined.includes('nginx')
      ? 'Nginx'
      : combined.includes('traefik')
        ? 'Traefik'
        : combined.includes('envoy')
          ? 'Envoy'
          : combined.includes('kong')
            ? 'Kong'
            : combined.includes('caddy')
              ? 'Caddy'
              : 'Reverse Proxy';
    return { kind: 'gateway', technology: label, tags: ['gateway', 'proxy'] };
  }
  if (/\b(ollama|vllm|triton|text-generation-inference)\b/.test(combined)) {
    return {
      kind: 'container',
      technology: combined.includes('ollama') ? 'Ollama LLM' : 'AI Inference',
      tags: ['ai', 'llm'],
    };
  }
  if (/\b(prometheus|grafana|jaeger|tempo|loki|otel-collector)\b/.test(combined)) {
    return { kind: 'container', technology: 'Observability', tags: ['observability'] };
  }

  return {
    kind: 'container',
    technology:
      image && !image.includes('${')
        ? `Docker (${image.split(':')[0].split('/').slice(-2).join('/')})`
        : 'Docker Container',
    tags: ['service'],
  };
}

const DOTENV_FILE_RE = /^\.env(?:\.(?:example|defaults|sample|template|local|production))?$/i;

export function parseDotEnvContent(content: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = cleaned.indexOf('=');
    if (eq <= 0) continue;
    const key = cleaned.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = cleaned.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
    }
    vars[key] = val;
  }
  return vars;
}

export function interpolateEnvVars(raw: string, envVars: Record<string, string>): string {
  let cur = raw;
  for (let pass = 0; pass < 4; pass++) {
    if (!cur.includes('$')) break;
    const next = cur
      .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*)|-([^}]*))?\}/g, (full, name: string, defColon?: string, defPlain?: string) => {
        const rawV = envVars[name];
        const v = rawV !== undefined && !rawV.includes(`\${${name}`) ? rawV : undefined;
        if (v !== undefined && v !== '') return v;
        if (defColon !== undefined) return defColon;
        if (v !== undefined) return v;
        if (defPlain !== undefined) return defPlain;
        return full;
      })
      .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (full, name: string) =>
        envVars[name] !== undefined && !envVars[name].includes(`$${name}`) ? envVars[name] : full,
      );
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

export function loadScopedDotEnv(files: WalkedFile[], targetDirPosix: string): Record<string, string> {
  const normDir = targetDirPosix === '.' ? '' : targetDirPosix.replace(/\/+$/, '');
  const ancestorDirs = new Set<string>(['']);
  if (normDir) {
    const parts = normDir.split('/');
    let acc = '';
    for (const p of parts) {
      acc = acc ? `${acc}/${p}` : p;
      ancestorDirs.add(acc);
    }
  }
  const envFiles = files
    .filter((f) => {
      const base = path.posix.basename(f.relPath);
      if (!DOTENV_FILE_RE.test(base)) return false;
      const d = path.posix.dirname(f.relPath);
      return ancestorDirs.has(d === '.' ? '' : d);
    })
    .sort((a, b) => {
      // Load `.env.example` / `.env.defaults` first so concrete `.env` overrides them
      const aExact = path.posix.basename(a.relPath).toLowerCase() === '.env' ? 1 : 0;
      const bExact = path.posix.basename(b.relPath).toLowerCase() === '.env' ? 1 : 0;
      return aExact - bExact || a.relPath.length - b.relPath.length;
    });

  const merged: Record<string, string> = {};
  for (const ef of envFiles) {
    const txt = safeReadText(ef.absPath);
    if (!txt) continue;
    Object.assign(merged, parseDotEnvContent(txt));
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const k of Object.keys(merged)) {
      merged[k] = interpolateEnvVars(merged[k], merged);
    }
  }
  return merged;
}

export function inferLanguageFromWorkspace(
  files: WalkedFile[],
  baseDirPosix: string,
  buildContext?: string,
  dockerfile?: string,
  serviceName?: string,
): string | undefined {
  const prefixes: string[] = [];
  const normBase = baseDirPosix === '.' ? '' : baseDirPosix.replace(/\/+$/, '');
  const resolveRel = (p: string) => {
    const clean = p.replace(/^\.\//, '').replace(/\/+$/, '');
    return normBase ? `${normBase}/${clean}` : clean;
  };
  if (dockerfile) {
    const dfDir = path.posix.dirname(resolveRel(dockerfile));
    if (dfDir && dfDir !== '.') prefixes.push(dfDir);
  }
  if (buildContext && buildContext !== '.') {
    prefixes.push(resolveRel(buildContext));
  }
  if (serviceName) {
    const slug = serviceName.toLowerCase();
    prefixes.push(resolveRel(`src/${slug}`), resolveRel(`src/${slug.replace(/_/g, '-')}`), resolveRel(slug));
  }

  const extCounts = new Map<string, number>();
  for (const pref of prefixes) {
    if (!pref) continue;
    const prefixSlash = `${pref}/`;
    for (const f of files) {
      if (!f.relPath.startsWith(prefixSlash)) continue;
      const base = path.posix.basename(f.relPath).toLowerCase();
      if (base === 'go.mod' || base.endsWith('.go')) extCounts.set('Go', (extCounts.get('Go') ?? 0) + 3);
      else if (base === 'cargo.toml' || base.endsWith('.rs')) extCounts.set('Rust', (extCounts.get('Rust') ?? 0) + 3);
      else if (base.endsWith('.csproj') || base.endsWith('.cs')) extCounts.set('C# / .NET', (extCounts.get('C# / .NET') ?? 0) + 3);
      else if (base.endsWith('.kt')) extCounts.set('Kotlin / JVM', (extCounts.get('Kotlin / JVM') ?? 0) + 3);
      else if (base === 'pom.xml' || base.endsWith('.gradle') || base.endsWith('.java')) extCounts.set('Java', (extCounts.get('Java') ?? 0) + 2);
      else if (base === 'requirements.txt' || base === 'pyproject.toml' || base.endsWith('.py')) extCounts.set('Python', (extCounts.get('Python') ?? 0) + 2);
      else if (base.endsWith('.ts') || base.endsWith('.tsx')) extCounts.set('TypeScript / Node', (extCounts.get('TypeScript / Node') ?? 0) + 2);
      else if (base.endsWith('.js') || base.endsWith('.mjs')) extCounts.set('Node.js', (extCounts.get('Node.js') ?? 0) + 1);
      else if (base === 'composer.json' || base.endsWith('.php')) extCounts.set('PHP', (extCounts.get('PHP') ?? 0) + 3);
      else if (base === 'gemfile' || base.endsWith('.rb')) extCounts.set('Ruby', (extCounts.get('Ruby') ?? 0) + 3);
      else if (base === 'cmakelists.txt' || base.endsWith('.cpp') || base.endsWith('.cc')) extCounts.set('C++', (extCounts.get('C++') ?? 0) + 3);
    }
    if (extCounts.size > 0) break;
  }

  let bestTech: string | undefined;
  let bestScore = 0;
  for (const [tech, sc] of extCounts.entries()) {
    if (sc > bestScore) {
      bestScore = sc;
      bestTech = tech;
    }
  }
  return bestTech;
}

export interface ParsedUrlTarget {
  protocol?: string;
  host?: string;
  port?: string;
  inferredKind?: IngestedElementKind;
  inferredTech?: string;
  relKind: IngestedRelationshipKind;
}

/**
 * Extracts host, protocol, and inferred target kind from a URL or connection string
 * (handles `${VAR:-http://host:8080}` compose interpolation too).
 */
export function parseConnectionUrl(rawVal: string): ParsedUrlTarget | null {
  let val = rawVal.trim();
  // Unwrap Docker Compose interpolation default: ${VAR:-http://foo:8080}
  const interpMatch = /^\$\{[A-Z0-9_]+:-([^}]+)\}$/.exec(val);
  if (interpMatch) {
    val = interpMatch[1].trim();
  }
  if (!val || val.startsWith('${')) return null;

  const urlMatch = /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/\s]+@)?([^:/\s?]+)(?::(\d+))?/i.exec(val);
  if (!urlMatch) return null;

  const scheme = urlMatch[1].toLowerCase();
  const host = urlMatch[2].toLowerCase();
  const port = urlMatch[3];

  if (scheme.startsWith('postgres')) {
    return { protocol: 'PostgreSQL', host, port, inferredKind: 'database', inferredTech: 'PostgreSQL', relKind: 'reads_writes' };
  }
  if (scheme.startsWith('mysql') || scheme.startsWith('mariadb')) {
    return { protocol: 'MySQL', host, port, inferredKind: 'database', inferredTech: 'MySQL', relKind: 'reads_writes' };
  }
  if (scheme.startsWith('mongodb')) {
    return { protocol: 'MongoDB', host, port, inferredKind: 'database', inferredTech: 'MongoDB', relKind: 'reads_writes' };
  }
  if (scheme === 'redis' || scheme === 'rediss') {
    return { protocol: 'Redis', host, port, inferredKind: 'database', inferredTech: 'Redis', relKind: 'reads_writes' };
  }
  if (scheme === 'amqp' || scheme === 'amqps') {
    return { protocol: 'AMQP', host, port, inferredKind: 'queue', inferredTech: 'RabbitMQ', relKind: 'publishes' };
  }
  if (scheme === 'kafka') {
    return { protocol: 'Kafka', host, port, inferredKind: 'queue', inferredTech: 'Apache Kafka', relKind: 'publishes' };
  }
  if (scheme === 'nats') {
    return { protocol: 'NATS', host, port, inferredKind: 'queue', inferredTech: 'NATS', relKind: 'publishes' };
  }
  if (scheme === 'sqlite' || scheme === 'sqlite3') {
    return { protocol: 'SQLite', host, port, inferredKind: 'database', inferredTech: 'SQLite', relKind: 'reads_writes' };
  }
  if (scheme === 'ws' || scheme === 'wss') {
    return { protocol: 'WebSocket', host, port, relKind: 'calls' };
  }
  if (scheme === 'grpc' || scheme === 'grpcs') {
    return { protocol: 'gRPC', host, port, relKind: 'calls' };
  }
  if (scheme === 'http' || scheme === 'https') {
    return { protocol: scheme.toUpperCase(), host, port, relKind: 'calls' };
  }

  return { protocol: scheme.toUpperCase(), host, port, relKind: 'calls' };
}

/**
 * Parses full URLs, `host:port` gRPC/TCP endpoints (`cartservice:7070`, `redis-cart:6379`),
 * or bare service hostnames on endpoint env keys (`POSTGRES_HOST=db`, `FLAGD_HOST=flagd`).
 * Marks `schemeExplicit: false` when matched without a `scheme://` prefix so callers only
 * bind known workspace services and never invent noisy external nodes from arbitrary strings.
 */
export function parseServiceEndpointTarget(
  rawVal: string,
  envKey: string,
): (ParsedUrlTarget & { schemeExplicit: boolean }) | null {
  const urlParsed = parseConnectionUrl(rawVal);
  if (urlParsed && urlParsed.host) {
    return { ...urlParsed, schemeExplicit: true };
  }

  let val = rawVal.trim();
  const interpMatch = /^\$\{[A-Za-z0-9_]+:-([^}]+)\}$/.exec(val);
  if (interpMatch) val = interpMatch[1].trim();
  if (!val || val.includes('${') || val.includes(' ') || val.startsWith('/')) return null;

  // Handle comma-separated broker lists like `kafka:9092,kafka2:9092` -> take primary host:port
  const firstToken = val.split(',')[0].trim();
  const keyUpper = envKey.toUpperCase();

  const inferFromPortOrKey = (hostRaw: string, port?: string): (ParsedUrlTarget & { schemeExplicit: boolean }) => {
    const host = hostRaw.toLowerCase();
    if (port === '5432' || /POSTGRES|PG_|PGHOST/.test(keyUpper)) {
      return { protocol: 'PostgreSQL', host, port, inferredKind: 'database', inferredTech: 'PostgreSQL', relKind: 'reads_writes', schemeExplicit: false };
    }
    if (port === '6379' || /REDIS|VALKEY/.test(keyUpper)) {
      return { protocol: 'Redis', host, port, inferredKind: 'database', inferredTech: 'Redis', relKind: 'reads_writes', schemeExplicit: false };
    }
    if (port === '27017' || /MONGO/.test(keyUpper)) {
      return { protocol: 'MongoDB', host, port, inferredKind: 'database', inferredTech: 'MongoDB', relKind: 'reads_writes', schemeExplicit: false };
    }
    if (port === '3306' || /MYSQL|MARIADB/.test(keyUpper)) {
      return { protocol: 'MySQL', host, port, inferredKind: 'database', inferredTech: 'MySQL', relKind: 'reads_writes', schemeExplicit: false };
    }
    if (port === '9092' || port === '9093' || /KAFKA/.test(keyUpper)) {
      return { protocol: 'Kafka', host, port, inferredKind: 'queue', inferredTech: 'Apache Kafka', relKind: 'publishes', schemeExplicit: false };
    }
    if (port === '5672' || /RABBIT|AMQP/.test(keyUpper)) {
      return { protocol: 'AMQP', host, port, inferredKind: 'queue', inferredTech: 'RabbitMQ', relKind: 'publishes', schemeExplicit: false };
    }
    if (port === '4317' || port === '4318' || /OTEL|OTLP|JAEGER|ZIPKIN/.test(keyUpper)) {
      return { protocol: 'OTLP', host, port, relKind: 'calls', schemeExplicit: false };
    }
    if (
      port === '50051' ||
      port === '7070' ||
      port === '7000' ||
      port === '3550' ||
      port === '9555' ||
      port === '5050' ||
      /GRPC|_SERVICE_ADDR|_ADDR$/.test(keyUpper)
    ) {
      return { protocol: 'gRPC', host, port, relKind: 'calls', schemeExplicit: false };
    }
    return { protocol: 'HTTP', host, port, relKind: 'calls', schemeExplicit: false };
  };

  // Match `service-host:port` (excluding IPv6 / timestamps)
  const hpMatch = /^([a-zA-Z0-9][a-zA-Z0-9._-]{1,62}):(\d{2,5})$/.exec(firstToken);
  if (hpMatch) {
    return inferFromPortOrKey(hpMatch[1], hpMatch[2]);
  }

  // Match bare service hostname on explicit host/service keys (`POSTGRES_HOST=db`, `FLAGD_HOST=flagd`)
  if (
    /(?:_HOST|_ADDR|_ADDRESS|_SERVICE|_SERVER|_BACKEND|_BROKER|_BROKERS|_ENDPOINT)$/.test(keyUpper) &&
    /^[a-zA-Z][a-zA-Z0-9._-]{1,62}$/.test(firstToken) &&
    !/^(?:true|false|local|none|null|info|debug|warn|error|production|development|test)$/i.test(firstToken)
  ) {
    return inferFromPortOrKey(firstToken);
  }

  return null;
}

export function makeRelId(fromId: string, kind: string, toId: string): string {
  return `rel_${fromId}_${kind}_${toId}`;
}

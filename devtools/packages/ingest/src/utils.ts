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
    technology: image ? `Docker (${image.split(':')[0]})` : 'Docker Container',
    tags: ['service'],
  };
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

export function makeRelId(fromId: string, kind: string, toId: string): string {
  return `rel_${fromId}_${kind}_${toId}`;
}

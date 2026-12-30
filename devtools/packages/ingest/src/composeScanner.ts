import * as path from 'node:path';
import type {
  IngestedElement,
  IngestedRelationship,
  ScannerOutput,
} from './types.js';
import {
  canonicalId,
  canonicalName,
  classifyImage,
  findLineNumber,
  makeRelId,
  parseConnectionUrl,
  safeReadText,
  type WalkedFile,
} from './utils.js';
import { parseYaml } from './yamlParser.js';

const COMPOSE_FILE_RE = /^(?:docker-)?compose(?:[._-][a-z0-9._-]+)?\.ya?ml$/i;

function isRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function extractEnvMap(env: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(env)) {
    for (const item of env) {
      if (typeof item !== 'string') continue;
      const eq = item.indexOf('=');
      if (eq > 0) {
        out[item.slice(0, eq).trim()] = item.slice(eq + 1).trim();
      }
    }
  } else if (isRecord(env)) {
    for (const [k, v] of Object.entries(env)) {
      if (v !== null && v !== undefined) {
        out[k] = String(v);
      }
    }
  }
  return out;
}

function extractDependsOn(raw: unknown): Array<{ service: string; condition?: string }> {
  const out: Array<{ service: string; condition?: string }> = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) {
        out.push({ service: item.trim() });
      }
    }
  } else if (isRecord(raw)) {
    for (const [svc, cfg] of Object.entries(raw)) {
      const cond = isRecord(cfg) && typeof cfg.condition === 'string' ? cfg.condition : undefined;
      out.push({ service: svc.trim(), condition: cond });
    }
  }
  return out;
}

function extractServiceNetworks(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  }
  if (isRecord(raw)) {
    return Object.keys(raw);
  }
  return [];
}

function extractPorts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ports: string[] = [];
  for (const p of raw) {
    if (typeof p === 'string' || typeof p === 'number') {
      ports.push(String(p));
    } else if (isRecord(p) && (p.published || p.target)) {
      ports.push(`${p.published ?? ''}:${p.target ?? ''}`);
    }
  }
  return ports;
}

export function scanDockerCompose(files: WalkedFile[]): ScannerOutput {
  const elements: IngestedElement[] = [];
  const relationships: IngestedRelationship[] = [];
  const filesScanned: string[] = [];
  const warnings: string[] = [];

  const composeFiles = files.filter((f) => COMPOSE_FILE_RE.test(path.basename(f.relPath)));

  for (const file of composeFiles) {
    const content = safeReadText(file.absPath);
    if (!content) continue;

    let doc: unknown;
    try {
      doc = parseYaml(content);
    } catch (err) {
      warnings.push(`Failed to parse Docker Compose file ${file.relPath}: ${(err as Error).message}`);
      continue;
    }

    if (!isRecord(doc) || !isRecord(doc.services)) {
      continue;
    }

    filesScanned.push(file.relPath);
    const services = doc.services;
    const serviceIdByName = new Map<string, string>();
    const networkIdByName = new Map<string, string>();
    const localElementsById = new Map<string, IngestedElement>();

    // 1. Networks -> boundary elements
    if (isRecord(doc.networks)) {
      for (const [netName, netCfg] of Object.entries(doc.networks)) {
        const netId = `net_${canonicalId(netName, 'network')}`;
        networkIdByName.set(netName, netId);
        const driver = isRecord(netCfg) && typeof netCfg.driver === 'string' ? netCfg.driver : 'bridge';
        const el: IngestedElement = {
          id: netId,
          kind: 'boundary',
          name: netName,
          technology: `Docker Network (${driver})`,
          tags: ['docker-compose', 'network'],
          confidence: 0.95,
          source: {
            scanner: 'compose',
            file: file.relPath,
            line: findLineNumber(content, new RegExp(`^\\s+${netName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm')),
          },
          metadata: { driver },
        };
        elements.push(el);
        localElementsById.set(netId, el);
      }
    }

    // 2. First pass: services -> elements
    for (const [svcName, svcRaw] of Object.entries(services)) {
      if (!isRecord(svcRaw)) continue;
      const svcId = canonicalId(svcName, 'svc');
      serviceIdByName.set(svcName, svcId);
      serviceIdByName.set(canonicalName(svcName), svcId);

      const image = typeof svcRaw.image === 'string' ? svcRaw.image : '';
      const buildContext =
        typeof svcRaw.build === 'string'
          ? svcRaw.build
          : isRecord(svcRaw.build) && typeof svcRaw.build.context === 'string'
            ? svcRaw.build.context
            : undefined;

      const classified = classifyImage(image, svcName);
      const ports = extractPorts(svcRaw.ports);
      const svcNetworks = extractServiceNetworks(svcRaw.networks);

      // Ensure referenced network exists as a boundary
      let parentId: string | undefined;
      for (const netName of svcNetworks) {
        let netId = networkIdByName.get(netName);
        if (!netId) {
          netId = `net_${canonicalId(netName, 'network')}`;
          networkIdByName.set(netName, netId);
          const netEl: IngestedElement = {
            id: netId,
            kind: 'boundary',
            name: netName,
            technology: 'Docker Network',
            tags: ['docker-compose', 'network'],
            confidence: 0.9,
            source: { scanner: 'compose', file: file.relPath },
          };
          elements.push(netEl);
          localElementsById.set(netId, netEl);
        }
        if (!parentId) parentId = netId;
      }

      const line = findLineNumber(
        content,
        new RegExp(`^\\s{2}${svcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm'),
      );

      const el: IngestedElement = {
        id: svcId,
        kind: classified.kind,
        name: svcName,
        technology: image ? classified.technology : buildContext ? 'Docker Service' : classified.technology,
        ...(parentId ? { parentId } : {}),
        tags: Array.from(new Set(['docker-compose', ...classified.tags])),
        confidence: 0.95,
        source: {
          scanner: 'compose',
          file: file.relPath,
          ...(line ? { line } : {}),
        },
        metadata: {
          ...(image ? { image } : {}),
          ...(buildContext ? { buildContext } : {}),
          ...(ports.length > 0 ? { ports } : {}),
          ...(svcNetworks.length > 0 ? { networks: svcNetworks } : {}),
        },
      };

      elements.push(el);
      localElementsById.set(svcId, el);
    }

    // 3. Second pass: depends_on & URL environment variable dependencies
    const seenRels = new Set<string>();
    const addRel = (rel: IngestedRelationship) => {
      if (rel.fromId === rel.toId) return;
      const key = `${rel.fromId}|${rel.kind}|${rel.toId}`;
      if (seenRels.has(key)) return;
      seenRels.add(key);
      relationships.push(rel);
    };

    for (const [svcName, svcRaw] of Object.entries(services)) {
      if (!isRecord(svcRaw)) continue;
      const fromId = serviceIdByName.get(svcName);
      if (!fromId) continue;

      const line = findLineNumber(
        content,
        new RegExp(`^\\s{2}${svcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm'),
      );

      // depends_on
      for (const dep of extractDependsOn(svcRaw.depends_on)) {
        const toId = serviceIdByName.get(dep.service) ?? serviceIdByName.get(canonicalName(dep.service));
        if (!toId) continue;
        const targetEl = localElementsById.get(toId);
        const relKind =
          targetEl?.kind === 'database'
            ? 'reads_writes'
            : targetEl?.kind === 'queue'
              ? 'publishes'
              : 'depends_on';
        addRel({
          id: makeRelId(fromId, relKind, toId),
          fromId,
          toId,
          kind: relKind,
          label: dep.condition ? `depends_on (${dep.condition})` : 'depends_on',
          confidence: 0.95,
          source: { scanner: 'compose', file: file.relPath, ...(line ? { line } : {}) },
        });
      }

      // environment URLs & DB paths
      const envMap = extractEnvMap(svcRaw.environment);
      for (const [envKey, envVal] of Object.entries(envMap)) {
        const keyUpper = envKey.toUpperCase();

        // Detect SQLite path env vars (e.g. NAKSA_SQLITE_PATH: /data/naksa_core.db)
        if (keyUpper.includes('SQLITE') && envVal.trim()) {
          const dbFileName = path.basename(envVal.trim());
          const dbBase = dbFileName.replace(/\.db$|\.sqlite3?$/i, '') || `${svcName}_sqlite`;
          const dbId = `db_${canonicalId(dbBase, 'sqlite')}_sqlite`;
          if (!localElementsById.has(dbId)) {
            const dbEl: IngestedElement = {
              id: dbId,
              kind: 'database',
              name: dbFileName || `${dbBase}.db`,
              technology: 'SQLite',
              tags: ['docker-compose', 'database', 'sql'],
              confidence: 0.85,
              source: { scanner: 'compose', file: file.relPath, ...(line ? { line } : {}) },
              metadata: { path: envVal.trim(), envVar: envKey },
            };
            elements.push(dbEl);
            localElementsById.set(dbId, dbEl);
          }
          addRel({
            id: makeRelId(fromId, 'reads_writes', dbId),
            fromId,
            toId: dbId,
            kind: 'reads_writes',
            label: envKey,
            protocol: 'SQLite',
            confidence: 0.85,
            source: { scanner: 'compose', file: file.relPath, ...(line ? { line } : {}) },
          });
          continue;
        }

        // URL / URI / BROKERS / ENDPOINT env vars
        if (
          !/(?:_URL|_URI|_HOST|_ENDPOINT|_BROKERS|DATABASE_URL|REDIS_URL|MONGO_URL|AMQP_URL|KAFKA_)/i.test(
            keyUpper,
          )
        ) {
          continue;
        }
        // Skip public self-URLs like NAKSA_PUBLIC_WEB_URL pointing to localhost
        if (keyUpper.includes('PUBLIC_') && /localhost|127\.0\.0\.1/.test(envVal)) {
          continue;
        }

        const parsed = parseConnectionUrl(envVal);
        if (!parsed || !parsed.host) continue;

        // Try matching host against declared compose services
        let targetId =
          serviceIdByName.get(parsed.host) ?? serviceIdByName.get(canonicalName(parsed.host));

        if (!targetId) {
          // Skip localhost / 127.0.0.1 unless it's a known datastore protocol or Ollama port
          if (parsed.host === 'localhost' || parsed.host === '127.0.0.1') {
            if (!parsed.inferredKind) continue;
          }
          // Create inferred external / datastore element (e.g. Ollama on host.docker.internal:11434 or external Postgres)
          const isOllama = keyUpper.includes('OLLAMA') || parsed.port === '11434';
          const inferredName = isOllama
            ? 'ollama'
            : parsed.inferredTech
              ? `${parsed.inferredTech.toLowerCase()}_${parsed.host.replace(/[^a-z0-9]+/g, '_')}`
              : parsed.host;
          const newId = canonicalId(inferredName, 'ext');
          if (!localElementsById.has(newId)) {
            const newEl: IngestedElement = {
              id: newId,
              kind: isOllama ? 'external' : (parsed.inferredKind ?? 'external'),
              name: isOllama ? 'Ollama' : parsed.inferredTech ? `${parsed.inferredTech} (${parsed.host})` : parsed.host,
              technology: isOllama ? 'Ollama LLM' : (parsed.inferredTech ?? parsed.protocol ?? 'External Service'),
              tags: ['docker-compose', 'inferred-from-env'],
              confidence: 0.8,
              source: { scanner: 'compose', file: file.relPath, ...(line ? { line } : {}) },
              metadata: { envVar: envKey, host: parsed.host, ...(parsed.port ? { port: parsed.port } : {}) },
            };
            elements.push(newEl);
            localElementsById.set(newId, newEl);
          }
          targetId = newId;
        }

        const targetEl = localElementsById.get(targetId);
        const relKind =
          targetEl?.kind === 'database'
            ? 'reads_writes'
            : targetEl?.kind === 'queue'
              ? 'publishes'
              : parsed.relKind;

        addRel({
          id: makeRelId(fromId, relKind, targetId),
          fromId,
          toId: targetId,
          kind: relKind,
          label: envKey,
          ...(parsed.protocol ? { protocol: parsed.protocol } : {}),
          confidence: 0.9,
          source: { scanner: 'compose', file: file.relPath, ...(line ? { line } : {}) },
        });
      }
    }
  }

  return {
    scanner: 'compose',
    elements,
    relationships,
    filesScanned,
    warnings,
  };
}

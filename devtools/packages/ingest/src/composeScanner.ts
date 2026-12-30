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
  inferLanguageFromWorkspace,
  interpolateEnvVars,
  loadScopedDotEnv,
  makeRelId,
  parseServiceEndpointTarget,
  safeReadText,
  type WalkedFile,
} from './utils.js';
import { parseYaml } from './yamlParser.js';

const COMPOSE_FILE_RE = /^(?:docker-)?compose(?:[._-][a-z0-9._-]+)?\.ya?ml$/i;
const PRIMARY_COMPOSE_BASE_RE = /^(?:docker-)?compose\.ya?ml$/i;
const AUX_OVERRIDE_COMPOSE_RE =
  /(?:^|\/)(?:dev|tests?|e2e|ci)\/|(?:[._-](?:dev|test|tests|override|s3|minimal|arm64|macos|windows|debug|profiling|extras|agent|caddy|nginx|kong|envoy|pg1[0-9]|pgbouncer|rustfs|weave))\.ya?ml$/i;
const EPHEMERAL_SERVICE_RE = /(?:^|[-_])(?:init|createbucket|create[-_]bucket|migrate|migrations|seed|genproto|setup)(?:$|[-_])|tests?$/i;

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

function extractServiceNetworkAliases(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const aliases: string[] = [];
  for (const netCfg of Object.values(raw)) {
    if (isRecord(netCfg) && Array.isArray(netCfg.aliases)) {
      for (const al of netCfg.aliases) {
        if (typeof al === 'string' && al.trim()) {
          aliases.push(al.trim());
        }
      }
    }
  }
  return aliases;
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

  const allComposeFiles = files.filter((f) => COMPOSE_FILE_RE.test(path.basename(f.relPath)));
  // Honor explicit `COMPOSE_FILE` in `.env`/`.env.example` when present (e.g. Supabase `COMPOSE_FILE=docker-compose.yml`),
  // otherwise load primary + additive feature stacks while skipping driver/proxy/test/dev swap overlays.
  const dirsWithExplicitComposeVar = new Set<string>();
  const explicitComposeRelPaths = new Set<string>();
  let hasPrimaryCompose = false;
  for (const f of allComposeFiles) {
    if (PRIMARY_COMPOSE_BASE_RE.test(path.basename(f.relPath)) && !AUX_OVERRIDE_COMPOSE_RE.test(f.relPath)) {
      hasPrimaryCompose = true;
      const d = path.posix.dirname(f.relPath);
      const env = loadScopedDotEnv(files, d);
      if (env.COMPOSE_FILE) {
        dirsWithExplicitComposeVar.add(d);
        for (const part of env.COMPOSE_FILE.split(/[:;]/)) {
          const clean = part.trim().replace(/^\.\//, '');
          if (clean) {
            explicitComposeRelPaths.add(d === '.' ? clean : `${d}/${clean}`);
          }
        }
      }
    }
  }
  const composeFiles = hasPrimaryCompose
    ? allComposeFiles.filter((f) => {
        const d = path.posix.dirname(f.relPath);
        if (dirsWithExplicitComposeVar.has(d)) {
          return explicitComposeRelPaths.has(f.relPath);
        }
        return !AUX_OVERRIDE_COMPOSE_RE.test(f.relPath);
      })
    : allComposeFiles;

  interface ParsedComposeFile {
    file: WalkedFile;
    content: string;
    composeDir: string;
    dotEnvVars: Record<string, string>;
    doc: Record<string, unknown>;
    services: Record<string, unknown>;
  }

  const parsedFiles: ParsedComposeFile[] = [];
  for (const file of composeFiles) {
    const content = safeReadText(file.absPath);
    if (!content) continue;
    const composeDir = path.posix.dirname(file.relPath);
    const dotEnvVars = loadScopedDotEnv(files, composeDir);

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
    parsedFiles.push({
      file,
      content,
      composeDir,
      dotEnvVars,
      doc,
      services: doc.services,
    });
  }

  // Share service/network lookup tables across co-located Compose files (e.g. `docker-compose.yml` +
  // `docker-compose.logs.yml`) so cross-file references like `postgresql://...@db:5432` or network
  // aliases (`kong`, `envoy`) bind directly to the declared service instead of creating duplicate externals.
  const serviceIdByName = new Map<string, string>();
  const networkIdByName = new Map<string, string>();
  const localElementsById = new Map<string, IngestedElement>();

  // Pass 1: Register all networks & services across all compose files first
  for (const pf of parsedFiles) {
    const { file, content, composeDir, dotEnvVars, doc, services } = pf;

    if (isRecord(doc.networks)) {
      for (const [netName, netCfg] of Object.entries(doc.networks)) {
        const netId = `net_${canonicalId(netName, 'network')}`;
        if (localElementsById.has(netId)) {
          networkIdByName.set(netName, netId);
          continue;
        }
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

    for (const [svcName, svcRaw] of Object.entries(services)) {
      if (!isRecord(svcRaw)) continue;
      const svcId = canonicalId(svcName, 'svc');
      serviceIdByName.set(svcName, svcId);
      serviceIdByName.set(canonicalName(svcName), svcId);

      if (typeof svcRaw.container_name === 'string') {
        const cName = interpolateEnvVars(svcRaw.container_name, dotEnvVars).trim();
        if (cName && !cName.includes('$')) {
          if (!serviceIdByName.has(cName)) serviceIdByName.set(cName, svcId);
          if (!serviceIdByName.has(canonicalName(cName))) serviceIdByName.set(canonicalName(cName), svcId);
        }
      }
      for (const alias of extractServiceNetworkAliases(svcRaw.networks)) {
        if (!serviceIdByName.has(alias)) serviceIdByName.set(alias, svcId);
        if (!serviceIdByName.has(canonicalName(alias))) serviceIdByName.set(canonicalName(alias), svcId);
      }

      if (localElementsById.has(svcId)) continue;

      const rawImage = typeof svcRaw.image === 'string' ? svcRaw.image : '';
      const image = rawImage ? interpolateEnvVars(rawImage, dotEnvVars) : '';
      const rawBuildContext =
        typeof svcRaw.build === 'string'
          ? svcRaw.build
          : isRecord(svcRaw.build) && typeof svcRaw.build.context === 'string'
            ? svcRaw.build.context
            : undefined;
      const buildContext = rawBuildContext ? interpolateEnvVars(rawBuildContext, dotEnvVars) : undefined;
      const rawDockerfile =
        isRecord(svcRaw.build) && typeof svcRaw.build.dockerfile === 'string'
          ? interpolateEnvVars(svcRaw.build.dockerfile, dotEnvVars)
          : undefined;

      const classified = classifyImage(image, svcName);
      const inferredLang =
        classified.kind === 'container' &&
        (classified.technology === 'Docker Container' ||
          classified.technology.startsWith('Docker ('))
          ? inferLanguageFromWorkspace(files, composeDir, buildContext, rawDockerfile, svcName)
          : undefined;

      const restartPolicy = typeof svcRaw.restart === 'string' ? svcRaw.restart.trim().toLowerCase() : '';
      const profiles = Array.isArray(svcRaw.profiles) ? svcRaw.profiles.map(String) : [];
      const isEphemeralInit =
        EPHEMERAL_SERVICE_RE.test(svcName) ||
        restartPolicy === 'no' ||
        (profiles.length > 0 && profiles.every((p) => /^(?:test|debug|tools|init)$/i.test(p)));

      const ports = extractPorts(svcRaw.ports);
      const svcNetworks = extractServiceNetworks(svcRaw.networks);

      let parentId: string | undefined;
      for (const netName of svcNetworks) {
        let netId = networkIdByName.get(netName);
        if (!netId) {
          netId = `net_${canonicalId(netName, 'network')}`;
          networkIdByName.set(netName, netId);
          if (!localElementsById.has(netId)) {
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
        technology: inferredLang ?? (image ? classified.technology : buildContext ? 'Docker Service' : classified.technology),
        ...(parentId ? { parentId } : {}),
        tags: Array.from(
          new Set([
            'docker-compose',
            ...classified.tags,
            ...(isEphemeralInit ? ['ephemeral-init'] : []),
          ]),
        ),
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
  }

  // Pass 2: Extract depends_on & URL/host:port environment variable dependencies across all compose files
  const seenRels = new Set<string>();
  const addRel = (rel: IngestedRelationship) => {
    if (rel.fromId === rel.toId) return;
    const key = `${rel.fromId}|${rel.kind}|${rel.toId}`;
    if (seenRels.has(key)) return;
    seenRels.add(key);
    relationships.push(rel);
  };

  for (const pf of parsedFiles) {
    const { file, content, composeDir, dotEnvVars, services } = pf;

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

      // Gateway reverse-proxy mounted config upstream discovery (Envoy cds.yaml, Kong kong.yml, Nginx nginx.conf)
      const fromEl = localElementsById.get(fromId);
      if (fromEl?.kind === 'gateway' && Array.isArray(svcRaw.volumes)) {
        const hostPrefixes: string[] = [];
        for (const vol of svcRaw.volumes) {
          const volStr =
            typeof vol === 'string'
              ? vol
              : isRecord(vol) && typeof vol.source === 'string'
                ? vol.source
                : '';
          if (!volStr || (!volStr.startsWith('./') && !volStr.startsWith('../'))) continue;
          const hostPart = interpolateEnvVars(volStr.split(':')[0], dotEnvVars).replace(/^\.\//, '');
          if (!hostPart || hostPart.includes('$')) continue;
          const relTarget = composeDir === '.' ? hostPart : `${composeDir}/${hostPart}`;
          hostPrefixes.push(path.posix.normalize(relTarget));
        }
        if (hostPrefixes.length > 0) {
          const cfgFiles = files.filter(
            (cf) =>
              /\.(?:ya?ml|conf|json|toml)$/i.test(cf.relPath) &&
              hostPrefixes.some((hp) => cf.relPath === hp || cf.relPath.startsWith(`${hp}/`)),
          );
          for (const cf of cfgFiles.slice(0, 8)) {
            const cfgTxt = safeReadText(cf.absPath);
            if (!cfgTxt) continue;
            const upstreamRe =
              /(?:\baddress\s*:\s*|\bproxy_pass\s+https?:\/\/|\burl\s*:\s*https?:\/\/)([a-zA-Z0-9][a-zA-Z0-9_-]{1,48})\b/g;
            let um: RegExpExecArray | null;
            while ((um = upstreamRe.exec(cfgTxt)) !== null) {
              const candHost = um[1];
              const toId =
                serviceIdByName.get(candHost) ?? serviceIdByName.get(canonicalName(candHost));
              if (toId && toId !== fromId) {
                addRel({
                  id: makeRelId(fromId, 'routes_to', toId),
                  fromId,
                  toId,
                  kind: 'routes_to',
                  label: 'HTTP',
                  protocol: 'HTTP',
                  confidence: 0.92,
                  source: { scanner: 'compose', file: cf.relPath },
                });
              }
            }
          }
        }
      }

      // environment URLs, host:port endpoints & DB paths (with `.env` + service-local interpolation)
      const rawEnvMap = extractEnvMap(svcRaw.environment);
      const combinedEnvVars: Record<string, string> = { ...dotEnvVars, ...rawEnvMap };
      for (let pass = 0; pass < 2; pass++) {
        for (const k of Object.keys(combinedEnvVars)) {
          combinedEnvVars[k] = interpolateEnvVars(combinedEnvVars[k], combinedEnvVars);
        }
      }
      const envMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawEnvMap)) {
        envMap[k] = interpolateEnvVars(v, combinedEnvVars);
      }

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

        // URL / URI / ADDR / HOST / SERVICE / BROKERS / ENDPOINT env vars
        if (
          !/(?:_URL|_URI|_HOST|_ADDR|_ADDRESS|_SERVICE|_SERVER|_BACKEND|_ENDPOINT|_BROKERS|DATABASE_URL|REDIS_URL|MONGO_URL|AMQP_URL|KAFKA_)/i.test(
            keyUpper,
          )
        ) {
          continue;
        }
        // Skip public self-URLs like NAKSA_PUBLIC_WEB_URL pointing to localhost
        if (keyUpper.includes('PUBLIC_') && /localhost|127\.0\.0\.1/.test(envVal)) {
          continue;
        }
        const parsed = parseServiceEndpointTarget(envVal, envKey);
        if (!parsed || !parsed.host || parsed.host.includes('$') || parsed.host.includes('{')) continue;

        const hostShort = parsed.host.split('.')[0];
        // Try matching host against declared compose services
        let targetId =
          serviceIdByName.get(parsed.host) ??
          serviceIdByName.get(canonicalName(parsed.host)) ??
          serviceIdByName.get(hostShort) ??
          serviceIdByName.get(canonicalName(hostShort));

        if (!targetId) {
          // For implicit non-URL values (`host:port` or bare `host`), ONLY bind known compose services
          if (!parsed.schemeExplicit) continue;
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
          label: parsed.protocol ?? envKey,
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

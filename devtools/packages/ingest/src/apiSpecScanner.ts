import * as path from 'node:path';
import type {
  IngestedElement,
  IngestedRelationship,
  ScannerOutput,
} from './types.js';
import {
  canonicalId,
  makeRelId,
  safeReadText,
  type WalkedFile,
} from './utils.js';
import { parseYaml } from './yamlParser.js';

const API_SPEC_NAME_RE = /^(?:openapi|swagger|asyncapi)(?:[._-][a-z0-9._-]+)?\.(?:json|ya?ml)$/i;
const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);

function isRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function parseSpecDoc(file: WalkedFile, content: string): unknown {
  const ext = path.extname(file.relPath).toLowerCase();
  if (ext === '.json') {
    return JSON.parse(content);
  }
  return parseYaml(content);
}

export function scanApiSpecs(files: WalkedFile[]): ScannerOutput {
  const elements: IngestedElement[] = [];
  const relationships: IngestedRelationship[] = [];
  const filesScanned: string[] = [];
  const warnings: string[] = [];

  const candidateFiles = files.filter((f) => API_SPEC_NAME_RE.test(path.basename(f.relPath)));

  for (const file of candidateFiles) {
    const content = safeReadText(file.absPath);
    if (!content) continue;

    let doc: unknown;
    try {
      doc = parseSpecDoc(file, content);
    } catch (err) {
      warnings.push(`Failed to parse API spec ${file.relPath}: ${(err as Error).message}`);
      continue;
    }

    if (!isRecord(doc)) continue;

    const isOpenApi = typeof doc.openapi === 'string' || typeof doc.swagger === 'string';
    const isAsyncApi = typeof doc.asyncapi === 'string';
    if (!isOpenApi && !isAsyncApi) continue;

    filesScanned.push(file.relPath);

    const info = isRecord(doc.info) ? doc.info : {};
    const title =
      typeof info.title === 'string' && info.title.trim()
        ? info.title.trim()
        : path.basename(file.relPath, path.extname(file.relPath));
    const version = typeof info.version === 'string' ? info.version : undefined;

    if (isOpenApi) {
      const specVer = typeof doc.openapi === 'string' ? `OpenAPI ${doc.openapi}` : `Swagger ${doc.swagger}`;
      const servers: string[] = [];
      if (Array.isArray(doc.servers)) {
        for (const s of doc.servers) {
          if (isRecord(s) && typeof s.url === 'string') servers.push(s.url);
        }
      }

      const apiId = `api_${canonicalId(title, 'api')}`;
      elements.push({
        id: apiId,
        kind: 'gateway',
        name: title,
        technology: specVer,
        tags: ['openapi', 'api', 'gateway'],
        confidence: 0.95,
        source: { scanner: 'apispec', file: file.relPath },
        metadata: {
          ...(version ? { version } : {}),
          ...(servers.length > 0 ? { servers } : {}),
        },
      });

      // Collect endpoint groups by tag
      const tagEndpoints = new Map<string, string[]>();
      if (Array.isArray(doc.tags)) {
        for (const t of doc.tags) {
          if (isRecord(t) && typeof t.name === 'string' && t.name.trim()) {
            tagEndpoints.set(t.name.trim(), []);
          }
        }
      }

      if (isRecord(doc.paths)) {
        for (const [routePath, pathItem] of Object.entries(doc.paths)) {
          if (!isRecord(pathItem)) continue;
          for (const [method, op] of Object.entries(pathItem)) {
            if (!HTTP_METHODS.has(method.toLowerCase()) || !isRecord(op)) continue;
            const endpointSig = `${method.toUpperCase()} ${routePath}`;
            const opTags = Array.isArray(op.tags)
              ? op.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
              : [];
            const assignedTags = opTags.length > 0 ? opTags : [routePath.split('/').filter(Boolean)[0] || 'default'];
            for (const tagName of assignedTags) {
              const list = tagEndpoints.get(tagName) ?? [];
              list.push(endpointSig);
              tagEndpoints.set(tagName, list);
            }
          }
        }
      }

      for (const [tagName, endpoints] of tagEndpoints.entries()) {
        const compId = `${apiId}_${canonicalId(tagName, 'group')}`;
        elements.push({
          id: compId,
          kind: 'component',
          name: `${tagName} API`,
          technology: `REST (${endpoints.length} endpoints)`,
          parentId: apiId,
          tags: ['openapi', 'endpoint-group'],
          confidence: 0.9,
          source: { scanner: 'apispec', file: file.relPath },
          metadata: { tag: tagName, endpoints },
        });
        relationships.push({
          id: makeRelId(apiId, 'exposes', compId),
          fromId: apiId,
          toId: compId,
          kind: 'exposes',
          label: `${endpoints.length} route${endpoints.length === 1 ? '' : 's'}`,
          protocol: 'HTTP',
          confidence: 0.9,
          source: { scanner: 'apispec', file: file.relPath },
        });
      }
    } else if (isAsyncApi) {
      const specVer = `AsyncAPI ${doc.asyncapi}`;
      const svcId = `async_${canonicalId(title, 'service')}`;
      elements.push({
        id: svcId,
        kind: 'container',
        name: title,
        technology: specVer,
        tags: ['asyncapi', 'event-driven'],
        confidence: 0.95,
        source: { scanner: 'apispec', file: file.relPath },
        metadata: {
          ...(version ? { version } : {}),
        },
      });

      const channelIdByName = new Map<string, string>();
      if (isRecord(doc.channels)) {
        for (const [chanName, chanDef] of Object.entries(doc.channels)) {
          const chanId = `topic_${canonicalId(chanName, 'channel')}`;
          channelIdByName.set(chanName, chanId);
          const address = isRecord(chanDef) && typeof chanDef.address === 'string' ? chanDef.address : chanName;

          elements.push({
            id: chanId,
            kind: 'queue',
            name: address,
            technology: 'AsyncAPI Channel',
            tags: ['asyncapi', 'queue', 'channel'],
            confidence: 0.92,
            source: { scanner: 'apispec', file: file.relPath },
            metadata: { channel: chanName },
          });

          // AsyncAPI v2: channel.publish / channel.subscribe
          if (isRecord(chanDef)) {
            if (isRecord(chanDef.publish)) {
              relationships.push({
                id: makeRelId(svcId, 'publishes', chanId),
                fromId: svcId,
                toId: chanId,
                kind: 'publishes',
                label: typeof chanDef.publish.operationId === 'string' ? chanDef.publish.operationId : 'publishes',
                protocol: 'AsyncAPI',
                confidence: 0.92,
                source: { scanner: 'apispec', file: file.relPath },
              });
            }
            if (isRecord(chanDef.subscribe)) {
              relationships.push({
                id: makeRelId(svcId, 'subscribes', chanId),
                fromId: svcId,
                toId: chanId,
                kind: 'subscribes',
                label: typeof chanDef.subscribe.operationId === 'string' ? chanDef.subscribe.operationId : 'subscribes',
                protocol: 'AsyncAPI',
                confidence: 0.92,
                source: { scanner: 'apispec', file: file.relPath },
              });
            }
          }
        }
      }

      // AsyncAPI v3: operations.{opName}.{action: 'send'|'receive', channel: { $ref: '#/channels/...' }}
      if (isRecord(doc.operations)) {
        for (const [opName, opDef] of Object.entries(doc.operations)) {
          if (!isRecord(opDef)) continue;
          const action = typeof opDef.action === 'string' ? opDef.action.toLowerCase() : '';
          const chanRef =
            isRecord(opDef.channel) && typeof opDef.channel.$ref === 'string'
              ? opDef.channel.$ref.split('/').pop() ?? ''
              : '';
          const chanId = channelIdByName.get(chanRef);
          if (!chanId) continue;

          const relKind = action === 'send' ? 'publishes' : action === 'receive' ? 'subscribes' : null;
          if (!relKind) continue;
          relationships.push({
            id: makeRelId(svcId, relKind, chanId),
            fromId: svcId,
            toId: chanId,
            kind: relKind,
            label: opName,
            protocol: 'AsyncAPI',
            confidence: 0.92,
            source: { scanner: 'apispec', file: file.relPath },
          });
        }
      }
    }
  }

  return {
    scanner: 'apispec',
    elements,
    relationships,
    filesScanned,
    warnings,
  };
}

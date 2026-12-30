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
  makeRelId,
  parseServiceEndpointTarget,
  safeReadText,
  type WalkedFile,
} from './utils.js';
import { parseYamlDocuments } from './yamlParser.js';

const K8S_WORKLOAD_KINDS = new Set([
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'Job',
  'CronJob',
]);

const K8S_ALL_SUPPORTED_KINDS = new Set([
  ...K8S_WORKLOAD_KINDS,
  'Service',
  'Ingress',
  'PersistentVolumeClaim',
  'Namespace',
]);

const COMPOSE_OR_API_RE = /^(?:docker-)?compose|^(?:openapi|swagger|asyncapi)/i;

function isRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function getStringMap(val: unknown): Record<string, string> {
  if (!isRecord(val)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val)) {
    if (v !== null && v !== undefined) out[k] = String(v);
  }
  return out;
}

function selectorMatchesLabels(selector: Record<string, string>, labels: Record<string, string>): boolean {
  const entries = Object.entries(selector);
  if (entries.length === 0) return false;
  return entries.every(([k, v]) => labels[k] === v);
}

interface ParsedWorkload {
  id: string;
  name: string;
  namespace: string;
  kind: string;
  labels: Record<string, string>;
  pvcClaims: string[];
  envUrls: Array<{ envKey: string; value: string }>;
  file: string;
  line?: number;
}

interface ParsedService {
  id: string;
  name: string;
  namespace: string;
  selector: Record<string, string>;
  ports: number[];
  file: string;
  line?: number;
}

interface ParsedIngress {
  id: string;
  name: string;
  namespace: string;
  backendServices: string[];
  hosts: string[];
  file: string;
  line?: number;
}

export function scanKubernetes(files: WalkedFile[]): ScannerOutput {
  const elements: IngestedElement[] = [];
  const relationships: IngestedRelationship[] = [];
  const filesScanned: string[] = [];
  const warnings: string[] = [];

  const yamlFiles = files.filter((f) => {
    const ext = path.extname(f.relPath).toLowerCase();
    if (ext !== '.yaml' && ext !== '.yml') return false;
    const base = path.basename(f.relPath);
    if (COMPOSE_OR_API_RE.test(base)) return false;
    return true;
  });

  const namespaceIds = new Map<string, string>();
  const workloads: ParsedWorkload[] = [];
  const services: ParsedService[] = [];
  const ingresses: ParsedIngress[] = [];
  const pvcsByNsName = new Map<string, string>();
  const elementById = new Map<string, IngestedElement>();

  const ensureNamespace = (ns: string, file: string): string => {
    const existing = namespaceIds.get(ns);
    if (existing) return existing;
    const id = `k8s_ns_${canonicalId(ns, 'ns')}`;
    namespaceIds.set(ns, id);
    const el: IngestedElement = {
      id,
      kind: 'boundary',
      name: ns,
      technology: 'Kubernetes Namespace',
      tags: ['k8s', 'namespace'],
      confidence: 0.95,
      source: { scanner: 'k8s', file },
    };
    elements.push(el);
    elementById.set(id, el);
    return id;
  };

  for (const file of yamlFiles) {
    const content = safeReadText(file.absPath);
    if (!content) continue;
    // Fast pre-check before YAML parsing
    if (!/\bapiVersion\s*:/.test(content) || !/\bkind\s*:/.test(content)) {
      continue;
    }

    let docs: unknown[];
    try {
      docs = parseYamlDocuments(content);
    } catch (err) {
      warnings.push(`Failed to parse K8s YAML ${file.relPath}: ${(err as Error).message}`);
      continue;
    }

    let matchedAny = false;

    for (const rawDoc of docs) {
      if (!isRecord(rawDoc)) continue;
      const k8sKind = typeof rawDoc.kind === 'string' ? rawDoc.kind : '';
      if (!K8S_ALL_SUPPORTED_KINDS.has(k8sKind)) continue;

      const metadata = isRecord(rawDoc.metadata) ? rawDoc.metadata : {};
      const name = typeof metadata.name === 'string' ? metadata.name.trim() : '';
      if (!name) continue;
      // Skip unresolved Helm templates like {{ include "chart.fullname" . }}
      if (name.includes('{{')) continue;

      matchedAny = true;
      const namespace =
        k8sKind === 'Namespace'
          ? name
          : typeof metadata.namespace === 'string' && metadata.namespace.trim()
            ? metadata.namespace.trim()
            : 'default';

      const line = findLineNumber(content, new RegExp(`\\bname:\\s*["']?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?`));

      if (k8sKind === 'Namespace') {
        ensureNamespace(name, file.relPath);
        continue;
      }

      const nsId = ensureNamespace(namespace, file.relPath);
      const spec = isRecord(rawDoc.spec) ? rawDoc.spec : {};

      if (K8S_WORKLOAD_KINDS.has(k8sKind)) {
        // Extract pod template
        let podTemplate: Record<string, unknown> = {};
        if (k8sKind === 'CronJob' && isRecord(spec.jobTemplate) && isRecord(spec.jobTemplate.spec) && isRecord(spec.jobTemplate.spec.template)) {
          podTemplate = spec.jobTemplate.spec.template;
        } else if (isRecord(spec.template)) {
          podTemplate = spec.template;
        }

        const podMeta = isRecord(podTemplate.metadata) ? podTemplate.metadata : {};
        const podLabels = {
          ...getStringMap(metadata.labels),
          ...getStringMap(podMeta.labels),
        };
        const podSpec = isRecord(podTemplate.spec) ? podTemplate.spec : {};
        const containers = Array.isArray(podSpec.containers) ? podSpec.containers : [];

        const images: string[] = [];
        const ports: number[] = [];
        const envUrls: Array<{ envKey: string; value: string }> = [];

        for (const c of containers) {
          if (!isRecord(c)) continue;
          if (typeof c.image === 'string') images.push(c.image);
          if (Array.isArray(c.ports)) {
            for (const p of c.ports) {
              if (isRecord(p) && typeof p.containerPort === 'number') {
                ports.push(p.containerPort);
              }
            }
          }
          if (Array.isArray(c.env)) {
            for (const e of c.env) {
              if (isRecord(e) && typeof e.name === 'string' && typeof e.value === 'string') {
                envUrls.push({ envKey: e.name, value: e.value });
              }
            }
          }
        }

        const pvcClaims: string[] = [];
        if (Array.isArray(podSpec.volumes)) {
          for (const v of podSpec.volumes) {
            if (isRecord(v) && isRecord(v.persistentVolumeClaim) && typeof v.persistentVolumeClaim.claimName === 'string') {
              pvcClaims.push(v.persistentVolumeClaim.claimName);
            }
          }
        }

        const primaryImage = images[0] ?? '';
        const classified = classifyImage(primaryImage, name);
        const inferredLang =
          classified.kind === 'container' &&
          (classified.technology === 'Docker Container' ||
            classified.technology.startsWith('Docker ('))
            ? inferLanguageFromWorkspace(files, '.', undefined, undefined, name)
            : undefined;
        const id = `k8s_${canonicalId(`${namespace}_${name}`, 'workload')}`;

        const el: IngestedElement = {
          id,
          kind: classified.kind,
          name,
          technology: inferredLang
            ? `${inferredLang} (K8s ${k8sKind})`
            : primaryImage
              ? `${classified.technology} (K8s ${k8sKind})`
              : `K8s ${k8sKind}`,
          parentId: nsId,
          tags: Array.from(
            new Set([
              'k8s',
              k8sKind.toLowerCase(),
              ...classified.tags,
              ...(k8sKind === 'Job' ? ['ephemeral-init'] : []),
            ]),
          ),
          confidence: 0.95,
          source: { scanner: 'k8s', file: file.relPath, ...(line ? { line } : {}) },
          metadata: {
            k8sKind,
            namespace,
            ...(images.length > 0 ? { images } : {}),
            ...(ports.length > 0 ? { ports } : {}),
            ...(Object.keys(podLabels).length > 0 ? { labels: podLabels } : {}),
          },
        };
        elements.push(el);
        elementById.set(id, el);
        workloads.push({
          id,
          name,
          namespace,
          kind: k8sKind,
          labels: podLabels,
          pvcClaims,
          envUrls,
          file: file.relPath,
          line,
        });
      } else if (k8sKind === 'Service') {
        const selector = getStringMap(spec.selector);
        const ports: number[] = [];
        if (Array.isArray(spec.ports)) {
          for (const p of spec.ports) {
            if (isRecord(p) && typeof p.port === 'number') ports.push(p.port);
          }
        }
        const svcType = typeof spec.type === 'string' ? spec.type : 'ClusterIP';
        const id = `k8s_svc_${canonicalId(`${namespace}_${name}`, 'svc')}`;
        const el: IngestedElement = {
          id,
          kind: 'gateway',
          name,
          technology: `K8s Service (${svcType})`,
          parentId: nsId,
          tags: ['k8s', 'service'],
          confidence: 0.95,
          source: { scanner: 'k8s', file: file.relPath, ...(line ? { line } : {}) },
          metadata: { k8sKind, namespace, serviceType: svcType, ports, selector },
        };
        elements.push(el);
        elementById.set(id, el);
        services.push({ id, name, namespace, selector, ports, file: file.relPath, line });
      } else if (k8sKind === 'Ingress') {
        const backendServices: string[] = [];
        const hosts: string[] = [];
        const rules = Array.isArray(spec.rules) ? spec.rules : [];
        for (const rule of rules) {
          if (!isRecord(rule)) continue;
          if (typeof rule.host === 'string') hosts.push(rule.host);
          const http = isRecord(rule.http) ? rule.http : {};
          const paths = Array.isArray(http.paths) ? http.paths : [];
          for (const p of paths) {
            if (!isRecord(p) || !isRecord(p.backend)) continue;
            const backend = p.backend;
            // networking.k8s.io/v1
            if (isRecord(backend.service) && typeof backend.service.name === 'string') {
              backendServices.push(backend.service.name);
            }
            // extensions/v1beta1
            if (typeof backend.serviceName === 'string') {
              backendServices.push(backend.serviceName);
            }
          }
        }
        const id = `k8s_ing_${canonicalId(`${namespace}_${name}`, 'ing')}`;
        const el: IngestedElement = {
          id,
          kind: 'gateway',
          name,
          technology: 'K8s Ingress',
          parentId: nsId,
          tags: ['k8s', 'ingress', 'gateway'],
          confidence: 0.95,
          source: { scanner: 'k8s', file: file.relPath, ...(line ? { line } : {}) },
          metadata: { k8sKind, namespace, hosts, backendServices },
        };
        elements.push(el);
        elementById.set(id, el);
        ingresses.push({ id, name, namespace, backendServices, hosts, file: file.relPath, line });
      } else if (k8sKind === 'PersistentVolumeClaim') {
        const id = `k8s_pvc_${canonicalId(`${namespace}_${name}`, 'pvc')}`;
        const el: IngestedElement = {
          id,
          kind: 'database',
          name,
          technology: 'K8s PersistentVolumeClaim',
          parentId: nsId,
          tags: ['k8s', 'storage', 'pvc'],
          confidence: 0.9,
          source: { scanner: 'k8s', file: file.relPath, ...(line ? { line } : {}) },
          metadata: { k8sKind, namespace },
        };
        elements.push(el);
        elementById.set(id, el);
        pvcsByNsName.set(`${namespace}/${name}`, id);
      }
    }

    if (matchedAny) {
      filesScanned.push(file.relPath);
    }
  }

  // Wiring relationships
  const seenRels = new Set<string>();
  const addRel = (rel: IngestedRelationship) => {
    if (rel.fromId === rel.toId) return;
    const key = `${rel.fromId}|${rel.kind}|${rel.toId}`;
    if (seenRels.has(key)) return;
    seenRels.add(key);
    relationships.push(rel);
  };

  // Coalesce 1-to-1 ClusterIP/NodePort K8s Services that share the exact canonical name of their
  // backing Workload (Deployment/StatefulSet) in the same namespace so `redis-cart` or `cartservice`
  // is not rendered twice as twin boxes, while distinct external LoadBalancer services (e.g. `frontend-external`) remain separate.
  const coalescedServiceToWorkload = new Map<string, string>();
  for (const svc of services) {
    const matchingWls = workloads.filter(
      (wl) => wl.namespace === svc.namespace && selectorMatchesLabels(svc.selector, wl.labels),
    );
    if (
      matchingWls.length === 1 &&
      canonicalName(matchingWls[0].name) === canonicalName(svc.name)
    ) {
      const wl = matchingWls[0];
      coalescedServiceToWorkload.set(svc.id, wl.id);
      const wlEl = elementById.get(wl.id);
      const svcEl = elementById.get(svc.id);
      if (wlEl && svcEl) {
        if (svc.ports.length > 0) {
          wlEl.metadata = { ...(wlEl.metadata ?? {}), servicePorts: svc.ports };
        }
        const idx = elements.indexOf(svcEl);
        if (idx >= 0) elements.splice(idx, 1);
        elementById.delete(svc.id);
      }
    }
  }

  const resolveServiceTargetId = (svc: ParsedService | undefined): string | undefined => {
    if (!svc) return undefined;
    return coalescedServiceToWorkload.get(svc.id) ?? svc.id;
  };

  // 1. Ingress -> Service (or coalesced Workload)
  const svcByNsName = new Map<string, ParsedService>();
  const svcByNsCanon = new Map<string, ParsedService>();
  for (const svc of services) {
    svcByNsName.set(`${svc.namespace}/${svc.name}`, svc);
    svcByNsCanon.set(`${svc.namespace}/${canonicalName(svc.name)}`, svc);
  }
  const wlByNsCanon = new Map<string, ParsedWorkload>();
  for (const wl of workloads) {
    wlByNsCanon.set(`${wl.namespace}/${canonicalName(wl.name)}`, wl);
  }

  for (const ing of ingresses) {
    for (const backendSvc of ing.backendServices) {
      const targetSvc =
        svcByNsName.get(`${ing.namespace}/${backendSvc}`) ??
        svcByNsCanon.get(`${ing.namespace}/${canonicalName(backendSvc)}`);
      const targetId = resolveServiceTargetId(targetSvc);
      if (!targetId) continue;
      addRel({
        id: makeRelId(ing.id, 'routes_to', targetId),
        fromId: ing.id,
        toId: targetId,
        kind: 'routes_to',
        label: ing.hosts[0] ? `HTTP (${ing.hosts[0]})` : 'HTTP',
        protocol: 'HTTP',
        confidence: 0.95,
        source: { scanner: 'k8s', file: ing.file, ...(ing.line ? { line: ing.line } : {}) },
      });
    }
  }

  // 2. Remaining non-coalesced Service -> Deployment / StatefulSet via selector matching
  for (const svc of services) {
    if (coalescedServiceToWorkload.has(svc.id)) continue;
    for (const wl of workloads) {
      if (wl.namespace !== svc.namespace) continue;
      if (selectorMatchesLabels(svc.selector, wl.labels)) {
        addRel({
          id: makeRelId(svc.id, 'routes_to', wl.id),
          fromId: svc.id,
          toId: wl.id,
          kind: 'routes_to',
          label: svc.ports.length > 0 ? `port ${svc.ports.join(',')}` : 'selector',
          confidence: 0.95,
          source: { scanner: 'k8s', file: svc.file, ...(svc.line ? { line: svc.line } : {}) },
        });
      }
    }
  }

  // 3. Workload -> PVC & env URLs / host:port endpoints to sibling K8s Services or Workloads
  for (const wl of workloads) {
    for (const claim of wl.pvcClaims) {
      const pvcId = pvcsByNsName.get(`${wl.namespace}/${claim}`);
      if (!pvcId) continue;
      addRel({
        id: makeRelId(wl.id, 'reads_writes', pvcId),
        fromId: wl.id,
        toId: pvcId,
        kind: 'reads_writes',
        label: 'mounts PVC',
        confidence: 0.92,
        source: { scanner: 'k8s', file: wl.file, ...(wl.line ? { line: wl.line } : {}) },
      });
    }

    for (const { envKey, value } of wl.envUrls) {
      const parsed = parseServiceEndpointTarget(value, envKey);
      if (!parsed || !parsed.host) continue;
      const hostParts = parsed.host.split('.');
      const hostShort = hostParts[0];
      const targetNs = hostParts.length >= 2 && namespaceIds.has(hostParts[1]) ? hostParts[1] : wl.namespace;
      const canonHost = canonicalName(hostShort);
      const targetSvc =
        svcByNsName.get(`${targetNs}/${hostShort}`) ??
        svcByNsCanon.get(`${targetNs}/${canonHost}`);
      const targetWl =
        workloads.find((w) => w.namespace === targetNs && w.name === hostShort) ??
        wlByNsCanon.get(`${targetNs}/${canonHost}`);
      const targetId = resolveServiceTargetId(targetSvc) ?? targetWl?.id;
      if (!targetId) continue;

      const targetEl = elementById.get(targetId);
      const relKind =
        targetEl?.kind === 'database'
          ? 'reads_writes'
          : targetEl?.kind === 'queue'
            ? 'publishes'
            : parsed.relKind;

      addRel({
        id: makeRelId(wl.id, relKind, targetId),
        fromId: wl.id,
        toId: targetId,
        kind: relKind,
        label: parsed.protocol ?? envKey,
        ...(parsed.protocol ? { protocol: parsed.protocol } : {}),
        confidence: 0.88,
        source: { scanner: 'k8s', file: wl.file, ...(wl.line ? { line: wl.line } : {}) },
      });
    }
  }

  return {
    scanner: 'k8s',
    elements,
    relationships,
    filesScanned,
    warnings,
  };
}

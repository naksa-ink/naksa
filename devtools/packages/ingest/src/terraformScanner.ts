import * as path from 'node:path';
import type {
  IngestedElement,
  IngestedElementKind,
  IngestedRelationship,
  IngestedRelationshipKind,
  ScannerOutput,
} from './types.js';
import {
  canonicalId,
  makeRelId,
  safeReadText,
  type WalkedFile,
} from './utils.js';

interface TfTypeMapping {
  kind: IngestedElementKind;
  technology: string;
  tags: string[];
}

const TF_RESOURCE_MAP: Record<string, TfTypeMapping> = {
  // AWS
  aws_db_instance: { kind: 'database', technology: 'AWS RDS', tags: ['aws', 'database', 'sql'] },
  aws_rds_cluster: { kind: 'database', technology: 'AWS Aurora RDS', tags: ['aws', 'database', 'sql'] },
  aws_dynamodb_table: { kind: 'database', technology: 'AWS DynamoDB', tags: ['aws', 'database', 'nosql'] },
  aws_elasticache_cluster: { kind: 'database', technology: 'AWS ElastiCache', tags: ['aws', 'cache'] },
  aws_elasticache_replication_group: { kind: 'database', technology: 'AWS ElastiCache', tags: ['aws', 'cache'] },
  aws_docdb_cluster: { kind: 'database', technology: 'AWS DocumentDB', tags: ['aws', 'database'] },
  aws_neptune_cluster: { kind: 'database', technology: 'AWS Neptune', tags: ['aws', 'database', 'graph'] },
  aws_redshift_cluster: { kind: 'database', technology: 'AWS Redshift', tags: ['aws', 'database', 'analytics'] },
  aws_opensearch_domain: { kind: 'database', technology: 'AWS OpenSearch', tags: ['aws', 'search'] },
  aws_sqs_queue: { kind: 'queue', technology: 'AWS SQS', tags: ['aws', 'queue'] },
  aws_sns_topic: { kind: 'queue', technology: 'AWS SNS', tags: ['aws', 'pubsub'] },
  aws_msk_cluster: { kind: 'queue', technology: 'AWS MSK (Kafka)', tags: ['aws', 'queue', 'streaming'] },
  aws_kinesis_stream: { kind: 'queue', technology: 'AWS Kinesis', tags: ['aws', 'streaming'] },
  aws_cloudwatch_event_bus: { kind: 'queue', technology: 'AWS EventBridge', tags: ['aws', 'events'] },
  aws_s3_bucket: { kind: 'cloud_resource', technology: 'AWS S3', tags: ['aws', 'storage'] },
  aws_lambda_function: { kind: 'container', technology: 'AWS Lambda', tags: ['aws', 'serverless'] },
  aws_ecs_service: { kind: 'container', technology: 'AWS ECS', tags: ['aws', 'container'] },
  aws_ecs_cluster: { kind: 'boundary', technology: 'AWS ECS Cluster', tags: ['aws', 'cluster'] },
  aws_eks_cluster: { kind: 'boundary', technology: 'AWS EKS', tags: ['aws', 'kubernetes'] },
  aws_apprunner_service: { kind: 'container', technology: 'AWS App Runner', tags: ['aws', 'container'] },
  aws_instance: { kind: 'container', technology: 'AWS EC2', tags: ['aws', 'compute'] },
  aws_apigatewayv2_api: { kind: 'gateway', technology: 'AWS API Gateway', tags: ['aws', 'gateway'] },
  aws_api_gateway_rest_api: { kind: 'gateway', technology: 'AWS API Gateway', tags: ['aws', 'gateway'] },
  aws_lb: { kind: 'gateway', technology: 'AWS Load Balancer', tags: ['aws', 'gateway'] },
  aws_alb: { kind: 'gateway', technology: 'AWS ALB', tags: ['aws', 'gateway'] },
  aws_cloudfront_distribution: { kind: 'gateway', technology: 'AWS CloudFront', tags: ['aws', 'cdn'] },
  aws_vpc: { kind: 'boundary', technology: 'AWS VPC', tags: ['aws', 'network'] },
  aws_subnet: { kind: 'boundary', technology: 'AWS Subnet', tags: ['aws', 'network'] },
  aws_cognito_user_pool: { kind: 'cloud_resource', technology: 'AWS Cognito', tags: ['aws', 'auth'] },
  aws_secretsmanager_secret: { kind: 'cloud_resource', technology: 'AWS Secrets Manager', tags: ['aws', 'security'] },

  // GCP
  google_cloud_run_v2_service: { kind: 'container', technology: 'GCP Cloud Run', tags: ['gcp', 'serverless', 'container'] },
  google_cloud_run_service: { kind: 'container', technology: 'GCP Cloud Run', tags: ['gcp', 'serverless', 'container'] },
  google_cloudfunctions2_function: { kind: 'container', technology: 'GCP Cloud Functions', tags: ['gcp', 'serverless'] },
  google_cloudfunctions_function: { kind: 'container', technology: 'GCP Cloud Functions', tags: ['gcp', 'serverless'] },
  google_compute_instance: { kind: 'container', technology: 'GCP Compute Engine', tags: ['gcp', 'compute'] },
  google_container_cluster: { kind: 'boundary', technology: 'GCP GKE', tags: ['gcp', 'kubernetes'] },
  google_sql_database_instance: { kind: 'database', technology: 'GCP Cloud SQL', tags: ['gcp', 'database', 'sql'] },
  google_firestore_database: { kind: 'database', technology: 'GCP Firestore', tags: ['gcp', 'database', 'nosql'] },
  google_spanner_instance: { kind: 'database', technology: 'GCP Cloud Spanner', tags: ['gcp', 'database', 'sql'] },
  google_redis_instance: { kind: 'database', technology: 'GCP Memorystore Redis', tags: ['gcp', 'cache'] },
  google_bigquery_dataset: { kind: 'database', technology: 'GCP BigQuery', tags: ['gcp', 'analytics'] },
  google_pubsub_topic: { kind: 'queue', technology: 'GCP Pub/Sub', tags: ['gcp', 'queue', 'pubsub'] },
  google_pubsub_subscription: { kind: 'queue', technology: 'GCP Pub/Sub Subscription', tags: ['gcp', 'queue', 'pubsub'] },
  google_cloud_tasks_queue: { kind: 'queue', technology: 'GCP Cloud Tasks', tags: ['gcp', 'queue'] },
  google_storage_bucket: { kind: 'cloud_resource', technology: 'GCP Cloud Storage', tags: ['gcp', 'storage'] },
  google_secret_manager_secret: { kind: 'cloud_resource', technology: 'GCP Secret Manager', tags: ['gcp', 'security'] },
  google_compute_network: { kind: 'boundary', technology: 'GCP VPC', tags: ['gcp', 'network'] },
  google_compute_subnetwork: { kind: 'boundary', technology: 'GCP Subnet', tags: ['gcp', 'network'] },
  google_api_gateway_api: { kind: 'gateway', technology: 'GCP API Gateway', tags: ['gcp', 'gateway'] },
  google_compute_global_forwarding_rule: { kind: 'gateway', technology: 'GCP Load Balancer', tags: ['gcp', 'gateway'] },

  // Azure
  azurerm_kubernetes_cluster: { kind: 'boundary', technology: 'Azure AKS', tags: ['azure', 'kubernetes'] },
  azurerm_container_app: { kind: 'container', technology: 'Azure Container Apps', tags: ['azure', 'container'] },
  azurerm_linux_web_app: { kind: 'container', technology: 'Azure App Service', tags: ['azure', 'container'] },
  azurerm_linux_function_app: { kind: 'container', technology: 'Azure Functions', tags: ['azure', 'serverless'] },
  azurerm_function_app: { kind: 'container', technology: 'Azure Functions', tags: ['azure', 'serverless'] },
  azurerm_postgresql_flexible_server: { kind: 'database', technology: 'Azure PostgreSQL', tags: ['azure', 'database', 'sql'] },
  azurerm_mssql_database: { kind: 'database', technology: 'Azure SQL', tags: ['azure', 'database', 'sql'] },
  azurerm_cosmosdb_account: { kind: 'database', technology: 'Azure Cosmos DB', tags: ['azure', 'database', 'nosql'] },
  azurerm_redis_cache: { kind: 'database', technology: 'Azure Cache for Redis', tags: ['azure', 'cache'] },
  azurerm_servicebus_queue: { kind: 'queue', technology: 'Azure Service Bus', tags: ['azure', 'queue'] },
  azurerm_servicebus_namespace: { kind: 'queue', technology: 'Azure Service Bus', tags: ['azure', 'queue'] },
  azurerm_eventhub: { kind: 'queue', technology: 'Azure Event Hubs', tags: ['azure', 'streaming'] },
  azurerm_storage_account: { kind: 'cloud_resource', technology: 'Azure Storage', tags: ['azure', 'storage'] },
  azurerm_virtual_network: { kind: 'boundary', technology: 'Azure VNet', tags: ['azure', 'network'] },
  azurerm_subnet: { kind: 'boundary', technology: 'Azure Subnet', tags: ['azure', 'network'] },
  azurerm_api_management: { kind: 'gateway', technology: 'Azure API Management', tags: ['azure', 'gateway'] },
  azurerm_application_gateway: { kind: 'gateway', technology: 'Azure Application Gateway', tags: ['azure', 'gateway'] },

  // Kubernetes provider in Terraform
  kubernetes_deployment: { kind: 'container', technology: 'Kubernetes Deployment', tags: ['k8s', 'terraform'] },
  kubernetes_deployment_v1: { kind: 'container', technology: 'Kubernetes Deployment', tags: ['k8s', 'terraform'] },
  kubernetes_stateful_set: { kind: 'container', technology: 'Kubernetes StatefulSet', tags: ['k8s', 'terraform'] },
  kubernetes_service: { kind: 'gateway', technology: 'Kubernetes Service', tags: ['k8s', 'terraform'] },
  kubernetes_ingress_v1: { kind: 'gateway', technology: 'Kubernetes Ingress', tags: ['k8s', 'terraform'] },
  kubernetes_namespace: { kind: 'boundary', technology: 'Kubernetes Namespace', tags: ['k8s', 'terraform'] },
};

function classifyTfResource(resourceType: string): TfTypeMapping {
  const exact = TF_RESOURCE_MAP[resourceType];
  if (exact) return exact;

  const provider = resourceType.startsWith('aws_')
    ? 'AWS'
    : resourceType.startsWith('google_')
      ? 'GCP'
      : resourceType.startsWith('azurerm_')
        ? 'Azure'
        : resourceType.startsWith('kubernetes_')
          ? 'Kubernetes'
          : 'Cloud';
  const tag = provider.toLowerCase();

  if (/(?:_db_|_sql_|_rds_|_dynamo|_firestore|_spanner|_cosmos|_redis|_cache|_mongo|_postgres)/.test(resourceType)) {
    return { kind: 'database', technology: `${provider} Database (${resourceType})`, tags: [tag, 'database'] };
  }
  if (/(?:_queue|_sqs|_sns|_pubsub|_kafka|_msk|_kinesis|_servicebus|_eventhub)/.test(resourceType)) {
    return { kind: 'queue', technology: `${provider} Queue (${resourceType})`, tags: [tag, 'queue'] };
  }
  if (/(?:_vpc|_subnet|_network|_vnet|_namespace|_cluster)/.test(resourceType)) {
    return { kind: 'boundary', technology: `${provider} Network (${resourceType})`, tags: [tag, 'network'] };
  }
  if (/(?:_gateway|_alb|_lb|_ingress|_cloudfront|_cdn)/.test(resourceType)) {
    return { kind: 'gateway', technology: `${provider} Gateway (${resourceType})`, tags: [tag, 'gateway'] };
  }
  if (/(?:_lambda|_function|_cloud_run|_ecs_service|_container_app|_instance|_deployment)/.test(resourceType)) {
    return { kind: 'container', technology: `${provider} Compute (${resourceType})`, tags: [tag, 'compute'] };
  }
  return { kind: 'cloud_resource', technology: `${provider} (${resourceType})`, tags: [tag, 'cloud'] };
}

interface HclBlock {
  blockType: 'resource' | 'module';
  resourceType?: string;
  name: string;
  body: string;
  line: number;
}

/**
 * Brace-balanced HCL top-level block extractor for `resource "..." "..." { ... }` and `module "..." { ... }`.
 */
function extractHclBlocks(content: string): HclBlock[] {
  const blocks: HclBlock[] = [];
  const headerRe = /^[ \t]*(resource|module)\s+"([^"]+)"(?:\s+"([^"]+)")?\s*\{/gm;
  let match: RegExpExecArray | null;

  while ((match = headerRe.exec(content)) !== null) {
    const blockType = match[1] as 'resource' | 'module';
    const label1 = match[2];
    const label2 = match[3];
    if (blockType === 'resource' && !label2) continue;

    // Count 1-based line number of match start
    let line = 1;
    for (let i = 0; i < match.index; i++) {
      if (content.charCodeAt(i) === 10) line++;
    }

    // Find matching closing brace
    const openBraceIdx = match.index + match[0].length - 1;
    let depth = 1;
    let i = openBraceIdx + 1;
    let inString = false;
    let inLineComment = false;

    while (i < content.length && depth > 0) {
      const ch = content[i];
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
      } else if (inString) {
        if (ch === '\\') {
          i++; // skip escaped char
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '#') {
          inLineComment = true;
        } else if (ch === '/' && content[i + 1] === '/') {
          inLineComment = true;
          i++;
        } else if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
        }
      }
      i++;
    }

    const body = content.slice(openBraceIdx + 1, Math.max(openBraceIdx + 1, i - 1));
    blocks.push({
      blockType,
      ...(blockType === 'resource' ? { resourceType: label1, name: label2! } : { name: label1 }),
      body,
      line,
    });
  }

  return blocks;
}

function inferRelKind(fromEl: IngestedElement, toEl: IngestedElement): IngestedRelationshipKind {
  if (toEl.kind === 'database') return 'reads_writes';
  if (toEl.kind === 'queue') return 'publishes';
  if (fromEl.kind === 'gateway') return 'routes_to';
  return 'depends_on';
}

function isSupportedTfResource(resourceType: string): boolean {
  return (
    resourceType.startsWith('aws_') ||
    resourceType.startsWith('google_') ||
    resourceType.startsWith('azurerm_') ||
    resourceType.startsWith('kubernetes_') ||
    resourceType in TF_RESOURCE_MAP
  );
}

function scanHclFiles(
  tfFiles: WalkedFile[],
  elements: IngestedElement[],
  relationships: IngestedRelationship[],
  filesScanned: string[],
): void {
  interface ParsedBlockEntry {
    address: string;
    element: IngestedElement;
    body: string;
    file: string;
    line: number;
  }

  const parsedEntries: ParsedBlockEntry[] = [];
  const byAddress = new Map<string, IngestedElement>();

  for (const file of tfFiles) {
    const content = safeReadText(file.absPath);
    if (!content) continue;
    filesScanned.push(file.relPath);

    const blocks = extractHclBlocks(content);
    for (const blk of blocks) {
      if (blk.blockType === 'resource' && blk.resourceType) {
        if (!isSupportedTfResource(blk.resourceType)) continue;
        const address = `${blk.resourceType}.${blk.name}`;
        const mapped = classifyTfResource(blk.resourceType);
        const id = `tf_${canonicalId(address, 'res')}`;

        // Try extracting human-friendly display name from body (`name = "..."` or `bucket = "..."`)
        const nameAttr = /\b(?:name|bucket|function_name|identifier|cluster_name)\s*=\s*"([^"${]+)"/.exec(blk.body);
        const displayName = nameAttr ? nameAttr[1] : `${blk.name} (${blk.resourceType})`;

        const el: IngestedElement = {
          id,
          kind: mapped.kind,
          name: displayName,
          technology: mapped.technology,
          tags: Array.from(new Set(['terraform', ...mapped.tags])),
          confidence: 0.95,
          source: {
            scanner: 'terraform',
            file: file.relPath,
            line: blk.line,
          },
          metadata: {
            terraformAddress: address,
            resourceType: blk.resourceType,
            resourceName: blk.name,
          },
        };
        elements.push(el);
        byAddress.set(address, el);
        parsedEntries.push({ address, element: el, body: blk.body, file: file.relPath, line: blk.line });
      } else if (blk.blockType === 'module') {
        const address = `module.${blk.name}`;
        const sourceMatch = /\bsource\s*=\s*"([^"]+)"/.exec(blk.body);
        const id = `tf_mod_${canonicalId(blk.name, 'mod')}`;
        const el: IngestedElement = {
          id,
          kind: 'boundary',
          name: blk.name,
          technology: sourceMatch ? `Terraform Module (${sourceMatch[1]})` : 'Terraform Module',
          tags: ['terraform', 'module'],
          confidence: 0.9,
          source: {
            scanner: 'terraform',
            file: file.relPath,
            line: blk.line,
          },
          metadata: {
            terraformAddress: address,
            ...(sourceMatch ? { moduleSource: sourceMatch[1] } : {}),
          },
        };
        elements.push(el);
        byAddress.set(address, el);
        parsedEntries.push({ address, element: el, body: blk.body, file: file.relPath, line: blk.line });
      }
    }
  }

  // Second pass: VPC/subnet nesting + cross-resource references
  const seenRels = new Set<string>();
  const refRe = /\b((?:aws|google|azurerm|kubernetes)_[a-z0-9_]+\.[a-zA-Z0-9_-]+|module\.[a-zA-Z0-9_-]+)(?:\.([a-zA-Z0-9_]+))?/g;
  const parentAttrRe = /\b(vpc_id|subnet_id|subnet_ids|network|subnetwork|virtual_network_name|cluster_name|namespace)\s*=\s*([^\n]+)/g;

  for (const entry of parsedEntries) {
    // Check explicit parent nesting (VPC / subnet / network / namespace)
    parentAttrRe.lastIndex = 0;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = parentAttrRe.exec(entry.body)) !== null) {
      const rhs = pMatch[2];
      const addrMatch = /\b((?:aws|google|azurerm|kubernetes)_[a-z0-9_]+\.[a-zA-Z0-9_-]+)/.exec(rhs);
      if (addrMatch) {
        const parentEl = byAddress.get(addrMatch[1]);
        if (parentEl && parentEl.id !== entry.element.id && parentEl.kind === 'boundary') {
          entry.element.parentId = parentEl.id;
          break;
        }
      }
    }

    // Cross-resource references
    refRe.lastIndex = 0;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = refRe.exec(entry.body)) !== null) {
      const targetAddr = rMatch[1];
      const attr = rMatch[2];
      if (targetAddr === entry.address) continue;
      const targetEl = byAddress.get(targetAddr);
      if (!targetEl) continue;

      // If target is our VPC/subnet parent boundary, nesting already captures it
      if (entry.element.parentId === targetEl.id) continue;

      const relKind = inferRelKind(entry.element, targetEl);
      const dedupKey = `${entry.element.id}|${relKind}|${targetEl.id}`;
      if (seenRels.has(dedupKey)) continue;
      seenRels.add(dedupKey);

      relationships.push({
        id: makeRelId(entry.element.id, relKind, targetEl.id),
        fromId: entry.element.id,
        toId: targetEl.id,
        kind: relKind,
        label: attr ? `${targetAddr}.${attr}` : targetAddr,
        confidence: 0.9,
        source: {
          scanner: 'terraform',
          file: entry.file,
          line: entry.line,
        },
      });
    }
  }
}

interface TfStateResource {
  mode?: string;
  type?: string;
  name?: string;
  instances?: Array<{
    attributes?: Record<string, unknown>;
    dependencies?: string[];
  }>;
}

interface TfPlanResource {
  address?: string;
  mode?: string;
  type?: string;
  name?: string;
  values?: Record<string, unknown>;
}

interface TfPlanModule {
  resources?: TfPlanResource[];
  child_modules?: TfPlanModule[];
}

function collectPlanResources(mod: TfPlanModule | undefined, out: TfPlanResource[]): void {
  if (!mod) return;
  if (Array.isArray(mod.resources)) {
    for (const r of mod.resources) out.push(r);
  }
  if (Array.isArray(mod.child_modules)) {
    for (const child of mod.child_modules) collectPlanResources(child, out);
  }
}

function scanTfJsonFiles(
  jsonFiles: WalkedFile[],
  elements: IngestedElement[],
  relationships: IngestedRelationship[],
  filesScanned: string[],
  warnings: string[],
): void {
  for (const file of jsonFiles) {
    const content = safeReadText(file.absPath);
    if (!content) continue;

    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(content);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      parsed = raw as Record<string, unknown>;
    } catch (err) {
      warnings.push(`Failed to parse Terraform JSON ${file.relPath}: ${(err as Error).message}`);
      continue;
    }

    const byAddress = new Map<string, IngestedElement>();
    const seenRels = new Set<string>();

    // Case A: terraform.tfstate
    if (Array.isArray(parsed.resources) && (typeof parsed.terraform_version === 'string' || typeof parsed.version === 'number')) {
      filesScanned.push(file.relPath);
      const resources = parsed.resources as TfStateResource[];

      for (const res of resources) {
        if (res.mode === 'data' || !res.type || !res.name) continue;
        if (!isSupportedTfResource(res.type)) continue;
        const address = `${res.type}.${res.name}`;
        const mapped = classifyTfResource(res.type);
        const firstAttrs = res.instances?.[0]?.attributes;
        const displayName =
          (typeof firstAttrs?.name === 'string' && firstAttrs.name) ||
          (typeof firstAttrs?.bucket === 'string' && firstAttrs.bucket) ||
          `${res.name} (${res.type})`;

        const el: IngestedElement = {
          id: `tf_${canonicalId(address, 'res')}`,
          kind: mapped.kind,
          name: displayName,
          technology: mapped.technology,
          tags: Array.from(new Set(['terraform', 'tfstate', ...mapped.tags])),
          confidence: 0.98,
          source: { scanner: 'terraform', file: file.relPath },
          metadata: {
            terraformAddress: address,
            resourceType: res.type,
            resourceName: res.name,
          },
        };
        elements.push(el);
        byAddress.set(address, el);
      }

      for (const res of resources) {
        if (res.mode === 'data' || !res.type || !res.name) continue;
        const fromEl = byAddress.get(`${res.type}.${res.name}`);
        if (!fromEl) continue;

        for (const inst of res.instances ?? []) {
          for (const depAddr of inst.dependencies ?? []) {
            const toEl = byAddress.get(depAddr);
            if (!toEl || toEl.id === fromEl.id) continue;
            if (toEl.kind === 'boundary' && !fromEl.parentId) {
              fromEl.parentId = toEl.id;
              continue;
            }
            const relKind = inferRelKind(fromEl, toEl);
            const key = `${fromEl.id}|${relKind}|${toEl.id}`;
            if (seenRels.has(key)) continue;
            seenRels.add(key);
            relationships.push({
              id: makeRelId(fromEl.id, relKind, toEl.id),
              fromId: fromEl.id,
              toId: toEl.id,
              kind: relKind,
              label: depAddr,
              confidence: 0.95,
              source: { scanner: 'terraform', file: file.relPath },
            });
          }
        }
      }
      continue;
    }

    // Case B: terraform plan.json
    const plannedValues = parsed.planned_values as { root_module?: TfPlanModule } | undefined;
    if (plannedValues && typeof plannedValues === 'object' && plannedValues.root_module) {
      filesScanned.push(file.relPath);
      const planResources: TfPlanResource[] = [];
      collectPlanResources(plannedValues.root_module, planResources);

      for (const res of planResources) {
        if (res.mode === 'data' || !res.type || !res.name) continue;
        if (!isSupportedTfResource(res.type)) continue;
        const address = res.address || `${res.type}.${res.name}`;
        const mapped = classifyTfResource(res.type);
        const vals = res.values ?? {};
        const displayName =
          (typeof vals.name === 'string' && vals.name) ||
          (typeof vals.bucket === 'string' && vals.bucket) ||
          `${res.name} (${res.type})`;

        const el: IngestedElement = {
          id: `tf_${canonicalId(address, 'res')}`,
          kind: mapped.kind,
          name: displayName,
          technology: mapped.technology,
          tags: Array.from(new Set(['terraform', 'tfplan', ...mapped.tags])),
          confidence: 0.95,
          source: { scanner: 'terraform', file: file.relPath },
          metadata: {
            terraformAddress: address,
            resourceType: res.type,
            resourceName: res.name,
          },
        };
        elements.push(el);
        byAddress.set(address, el);
      }

      // Extract expression references from configuration.root_module.resources
      const config = parsed.configuration as {
        root_module?: { resources?: Array<{ address?: string; expressions?: Record<string, { references?: string[] }> }> };
      } | undefined;
      for (const cfgRes of config?.root_module?.resources ?? []) {
        if (!cfgRes.address || !cfgRes.expressions) continue;
        const fromEl = byAddress.get(cfgRes.address);
        if (!fromEl) continue;

        for (const expr of Object.values(cfgRes.expressions)) {
          for (const ref of expr?.references ?? []) {
            const parts = ref.split('.');
            if (parts.length < 2) continue;
            const targetAddr = `${parts[0]}.${parts[1]}`;
            const toEl = byAddress.get(targetAddr);
            if (!toEl || toEl.id === fromEl.id) continue;
            if (toEl.kind === 'boundary' && !fromEl.parentId) {
              fromEl.parentId = toEl.id;
              continue;
            }
            const relKind = inferRelKind(fromEl, toEl);
            const key = `${fromEl.id}|${relKind}|${toEl.id}`;
            if (seenRels.has(key)) continue;
            seenRels.add(key);
            relationships.push({
              id: makeRelId(fromEl.id, relKind, toEl.id),
              fromId: fromEl.id,
              toId: toEl.id,
              kind: relKind,
              label: ref,
              confidence: 0.92,
              source: { scanner: 'terraform', file: file.relPath },
            });
          }
        }
      }
    }
  }
}

export function scanTerraform(files: WalkedFile[]): ScannerOutput {
  const elements: IngestedElement[] = [];
  const relationships: IngestedRelationship[] = [];
  const filesScanned: string[] = [];
  const warnings: string[] = [];

  const tfFiles = files.filter((f) => f.relPath.endsWith('.tf'));
  const tfJsonFiles = files.filter((f) => {
    const base = path.basename(f.relPath).toLowerCase();
    return (
      base.endsWith('.tfstate') ||
      base === 'terraform.tfstate' ||
      base === 'plan.json' ||
      base.endsWith('.tfplan.json') ||
      base.includes('tfplan') && base.endsWith('.json')
    );
  });

  if (tfFiles.length > 0) {
    scanHclFiles(tfFiles, elements, relationships, filesScanned);
  }
  if (tfJsonFiles.length > 0) {
    scanTfJsonFiles(tfJsonFiles, elements, relationships, filesScanned, warnings);
  }

  return {
    scanner: 'terraform',
    elements,
    relationships,
    filesScanned,
    warnings,
  };
}

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectBoardDrift,
  detectDrift,
  ingestedToBoardSnapshot,
  ingestedToNaksaFile,
  ingestWorkspace,
  parseYaml,
  parseYamlDocuments,
} from '../src/index.js';

const tempDirs: string[] = [];

function makeTempWorkspace(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-ingest-test-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@naksa/ingest — YAML parser', () => {
  it('parses nested mappings, sequences of mappings, flow arrays, and multi-doc streams', () => {
    const raw = `
---
apiVersion: v1
kind: Namespace
metadata:
  name: prod
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
  labels: { app: api, tier: backend }
spec:
  replicas: 3
  template:
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/api:1.2.3
          ports: [8080, 9090]
`;
    const docs = parseYamlDocuments(raw);
    expect(docs).toHaveLength(2);
    expect((docs[0] as Record<string, unknown>).kind).toBe('Namespace');
    const dep = docs[1] as Record<string, any>;
    expect(dep.kind).toBe('Deployment');
    expect(dep.metadata.labels).toEqual({ app: 'api', tier: 'backend' });
    expect(dep.spec.replicas).toBe(3);
    expect(dep.spec.template.spec.containers[0].image).toBe('ghcr.io/acme/api:1.2.3');
    expect(dep.spec.template.spec.containers[0].ports).toEqual([8080, 9090]);
  });

  it('handles inline compose interpolation and quoted strings', () => {
    const doc = parseYaml(`
services:
  web:
    ports:
      - "\${PORT:-8080}:8080"
    environment:
      API_URL: \${API_URL:-http://api:8081}
`) as Record<string, any>;
    expect(doc.services.web.ports).toEqual(['${PORT:-8080}:8080']);
    expect(doc.services.web.environment.API_URL).toBe('${API_URL:-http://api:8081}');
  });
});

describe('@naksa/ingest — Docker Compose scanner', () => {
  it('extracts services, auto-classified datastores/queues/gateways, networks, ports, depends_on, and env URLs', () => {
    const dir = makeTempWorkspace({
      'docker-compose.yml': `
services:
  edge:
    image: nginx:1.27-alpine
    ports:
      - "80:80"
    depends_on:
      - api
    networks:
      - backend_net

  api:
    build:
      context: ./api
    ports:
      - "8080:8080"
    environment:
      DATABASE_URL: postgres://app:secret@postgres:5432/appdb
      REDIS_URL: redis://cache:6379/0
      KAFKA_BROKERS: kafka://events:9092
      OLLAMA_BASE_URL: \${OLLAMA_BASE_URL:-http://ollama:11434}
    depends_on:
      postgres:
        condition: service_healthy
      cache:
        condition: service_started
    networks:
      - backend_net

  postgres:
    image: postgres:16-alpine
    networks:
      - backend_net

  cache:
    image: redis:7-alpine
    networks:
      - backend_net

  events:
    image: redpanda/redpanda:latest
    networks:
      - backend_net

  ollama:
    image: ollama/ollama:latest
    networks:
      - backend_net

networks:
  backend_net:
    driver: bridge
`,
    });

    const result = ingestWorkspace(dir, { scanners: ['compose'] });
    expect(result.stats.byScanner.compose.files).toBe(1);

    const byName = new Map(result.elements.map((e) => [e.name, e]));
    expect(byName.get('backend_net')?.kind).toBe('boundary');
    expect(byName.get('edge')?.kind).toBe('gateway');
    expect(byName.get('edge')?.technology).toBe('Nginx');
    expect(byName.get('api')?.kind).toBe('container');
    expect(byName.get('api')?.parentId).toBe(byName.get('backend_net')?.id);
    expect(byName.get('api')?.metadata?.ports).toEqual(['8080:8080']);
    expect(byName.get('postgres')?.kind).toBe('database');
    expect(byName.get('postgres')?.technology).toBe('PostgreSQL');
    expect(byName.get('cache')?.kind).toBe('database');
    expect(byName.get('cache')?.technology).toBe('Redis');
    expect(byName.get('events')?.kind).toBe('queue');
    expect(byName.get('ollama')?.technology).toBe('Ollama LLM');

    const relSummary = result.relationships.map((r) => `${r.fromId}->${r.kind}->${r.toId}`);
    expect(relSummary).toContain('edge->depends_on->api');
    expect(relSummary).toContain('api->reads_writes->postgres');
    expect(relSummary).toContain('api->reads_writes->cache');
    expect(relSummary).toContain('api->publishes->events');
    expect(relSummary).toContain('api->calls->ollama');
  });
});

describe('@naksa/ingest — Terraform / OpenTofu scanner', () => {
  it('parses HCL resources, modules, VPC nesting, cross-resource refs, and file:line provenance', () => {
    const dir = makeTempWorkspace({
      'infra/main.tf': `
resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}

resource "aws_subnet" "app" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.1.0/24"
}

resource "aws_db_instance" "primary" {
  identifier = "orders-db"
  engine     = "postgres"
  vpc_id     = aws_vpc.main.id
}

resource "aws_sqs_queue" "events" {
  name = "order-events"
}

resource "aws_s3_bucket" "uploads" {
  bucket = "acme-uploads"
}

resource "aws_lambda_function" "worker" {
  function_name = "order-worker"
  subnet_id     = aws_subnet.app.id
  environment {
    variables = {
      DB_HOST   = aws_db_instance.primary.endpoint
      QUEUE_URL = aws_sqs_queue.events.url
      BUCKET    = aws_s3_bucket.uploads.bucket
    }
  }
}

resource "google_cloud_run_v2_service" "core" {
  name = "naksa-core-run"
}

resource "google_sql_database_instance" "core_db" {
  name = "naksa-core-sql"
}

resource "google_pubsub_topic" "updates" {
  name = "board-updates"
}

resource "azurerm_kubernetes_cluster" "aks" {
  name = "prod-aks"
}

module "observability" {
  source = "./modules/otel"
}
`,
    });

    const result = ingestWorkspace(dir, { scanners: ['terraform'] });
    const byTech = new Map(result.elements.map((e) => [e.technology, e]));

    expect(byTech.get('AWS VPC')?.kind).toBe('boundary');
    expect(byTech.get('AWS RDS')?.kind).toBe('database');
    expect(byTech.get('AWS RDS')?.name).toBe('orders-db');
    expect(byTech.get('AWS RDS')?.source.file).toBe('infra/main.tf');
    expect(byTech.get('AWS RDS')?.source.line).toBeGreaterThan(5);
    expect(byTech.get('AWS SQS')?.kind).toBe('queue');
    expect(byTech.get('AWS S3')?.kind).toBe('cloud_resource');
    expect(byTech.get('AWS Lambda')?.kind).toBe('container');
    expect(byTech.get('AWS Lambda')?.parentId).toBe(byTech.get('AWS Subnet')?.id);
    expect(byTech.get('GCP Cloud Run')?.kind).toBe('container');
    expect(byTech.get('GCP Cloud SQL')?.kind).toBe('database');
    expect(byTech.get('GCP Pub/Sub')?.kind).toBe('queue');
    expect(byTech.get('Azure AKS')?.kind).toBe('boundary');

    const workerId = byTech.get('AWS Lambda')!.id;
    const rdsId = byTech.get('AWS RDS')!.id;
    const sqsId = byTech.get('AWS SQS')!.id;
    const s3Id = byTech.get('AWS S3')!.id;

    expect(result.relationships.some((r) => r.fromId === workerId && r.toId === rdsId && r.kind === 'reads_writes')).toBe(true);
    expect(result.relationships.some((r) => r.fromId === workerId && r.toId === sqsId && r.kind === 'publishes')).toBe(true);
    expect(result.relationships.some((r) => r.fromId === workerId && r.toId === s3Id)).toBe(true);
  });

  it('parses terraform.tfstate and plan.json files', () => {
    const dir = makeTempWorkspace({
      'terraform.tfstate': JSON.stringify({
        version: 4,
        terraform_version: '1.9.0',
        resources: [
          {
            mode: 'managed',
            type: 'google_sql_database_instance',
            name: 'main',
            instances: [{ attributes: { name: 'prod-sql' }, dependencies: [] }],
          },
          {
            mode: 'managed',
            type: 'google_cloud_run_v2_service',
            name: 'api',
            instances: [
              {
                attributes: { name: 'prod-api' },
                dependencies: ['google_sql_database_instance.main'],
              },
            ],
          },
        ],
      }),
      'plan.json': JSON.stringify({
        planned_values: {
          root_module: {
            resources: [
              {
                address: 'aws_s3_bucket.assets',
                mode: 'managed',
                type: 'aws_s3_bucket',
                name: 'assets',
                values: { bucket: 'my-assets-bucket' },
              },
            ],
          },
        },
      }),
    });

    const result = ingestWorkspace(dir, { scanners: ['terraform'] });
    expect(result.stats.byScanner.terraform.files).toBe(2);
    expect(result.elements.some((e) => e.name === 'prod-sql' && e.technology === 'GCP Cloud SQL')).toBe(true);
    expect(result.elements.some((e) => e.name === 'prod-api' && e.technology === 'GCP Cloud Run')).toBe(true);
    expect(result.elements.some((e) => e.name === 'my-assets-bucket' && e.technology === 'AWS S3')).toBe(true);
    expect(result.relationships.some((r) => r.kind === 'reads_writes')).toBe(true);
  });
});

describe('@naksa/ingest — Kubernetes YAML scanner', () => {
  it('groups workloads in namespace boundaries and wires Ingress -> Service -> Deployment/StatefulSet -> PVC', () => {
    const dir = makeTempWorkspace({
      'k8s/stack.yaml': `
apiVersion: v1
kind: Namespace
metadata:
  name: payments
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: payments-ingress
  namespace: payments
spec:
  rules:
    - host: pay.example.com
      http:
        paths:
          - path: /
            backend:
              service:
                name: payments-svc
                port:
                  number: 80
---
apiVersion: v1
kind: Service
metadata:
  name: payments-svc
  namespace: payments
spec:
  selector:
    app: payments-api
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: payments-api
  namespace: payments
spec:
  template:
    metadata:
      labels:
        app: payments-api
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/payments:2.0
          ports:
            - containerPort: 8080
          env:
            - name: DATABASE_URL
              value: postgres://user:pw@payments-db:5432/pay
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: payments-db
  namespace: payments
spec:
  template:
    metadata:
      labels:
        app: payments-db
    spec:
      containers:
        - name: postgres
          image: postgres:16
          ports:
            - containerPort: 5432
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: payments-pg-data
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: payments-pg-data
  namespace: payments
spec:
  accessModes: [ReadWriteOnce]
`,
    });

    const result = ingestWorkspace(dir, { scanners: ['k8s'] });
    const byName = new Map(result.elements.map((e) => [e.name, e]));

    expect(byName.get('payments')?.kind).toBe('boundary');
    expect(byName.get('payments-ingress')?.kind).toBe('gateway');
    expect(byName.get('payments-svc')?.kind).toBe('gateway');
    expect(byName.get('payments-api')?.kind).toBe('container');
    expect(byName.get('payments-api')?.parentId).toBe(byName.get('payments')?.id);
    expect(byName.get('payments-db')?.kind).toBe('database');
    expect(byName.get('payments-pg-data')?.kind).toBe('database');

    const ingId = byName.get('payments-ingress')!.id;
    const svcId = byName.get('payments-svc')!.id;
    const apiId = byName.get('payments-api')!.id;
    const dbId = byName.get('payments-db')!.id;
    const pvcId = byName.get('payments-pg-data')!.id;

    expect(result.relationships.some((r) => r.fromId === ingId && r.toId === svcId && r.kind === 'routes_to')).toBe(true);
    expect(result.relationships.some((r) => r.fromId === svcId && r.toId === apiId && r.kind === 'routes_to')).toBe(true);
    expect(result.relationships.some((r) => r.fromId === apiId && r.toId === dbId && r.kind === 'reads_writes')).toBe(true);
    expect(result.relationships.some((r) => r.fromId === dbId && r.toId === pvcId && r.kind === 'reads_writes')).toBe(true);
  });
});

describe('@naksa/ingest — OpenAPI & AsyncAPI scanner', () => {
  it('extracts OpenAPI gateway, endpoint tag groups, and AsyncAPI topics/pub-sub flows', () => {
    const dir = makeTempWorkspace({
      'specs/openapi.yaml': `
openapi: "3.0.3"
info:
  title: Billing API
  version: "1.4.0"
servers:
  - url: https://api.acme.dev
paths:
  /invoices:
    get:
      tags: [Invoices]
    post:
      tags: [Invoices]
  /customers/{id}:
    get:
      tags: [Customers]
`,
      'specs/asyncapi.yaml': `
asyncapi: "2.6.0"
info:
  title: Order Events Service
  version: "1.0.0"
channels:
  orders.created:
    publish:
      operationId: publishOrderCreated
  payments.settled:
    subscribe:
      operationId: onPaymentSettled
`,
    });

    const result = ingestWorkspace(dir, { scanners: ['apispec'] });
    expect(result.stats.byScanner.apispec.files).toBe(2);

    const billing = result.elements.find((e) => e.name === 'Billing API');
    expect(billing?.kind).toBe('gateway');
    expect(result.elements.some((e) => e.name === 'Invoices API' && e.kind === 'component')).toBe(true);
    expect(result.elements.some((e) => e.name === 'Customers API' && e.kind === 'component')).toBe(true);

    const eventsSvc = result.elements.find((e) => e.name === 'Order Events Service');
    const createdTopic = result.elements.find((e) => e.name === 'orders.created');
    const settledTopic = result.elements.find((e) => e.name === 'payments.settled');
    expect(createdTopic?.kind).toBe('queue');
    expect(settledTopic?.kind).toBe('queue');

    expect(
      result.relationships.some((r) => r.fromId === eventsSvc?.id && r.toId === createdTopic?.id && r.kind === 'publishes'),
    ).toBe(true);
    expect(
      result.relationships.some((r) => r.fromId === eventsSvc?.id && r.toId === settledTopic?.id && r.kind === 'subscribes'),
    ).toBe(true);
  });
});

describe('@naksa/ingest — Multi-Language Codebase scanner', () => {
  it('detects Python FastAPI, TypeScript Express/MCP, Go Gin, datastores, and cross-service env URL wiring', () => {
    const dir = makeTempWorkspace({
      'services/auth-api/pyproject.toml': `
[project]
name = "auth-api"
dependencies = ["fastapi", "httpx", "redis"]
`,
      'services/auth-api/src/main.py': `
import os
from fastapi import FastAPI
import redis

app = FastAPI()
BILLING_URL = os.getenv("BILLING_API_URL", "http://billing-api:8082")

@app.get("/health")
def health():
    return {"ok": True}

@app.post("/tokens")
def issue_token():
    return {}
`,
      'services/billing-api/package.json': JSON.stringify({
        name: 'billing-api',
        dependencies: { express: '^4.19.0', pg: '^8.12.0', kafkajs: '^2.2.4' },
      }),
      'services/billing-api/src/index.ts': `
import express from 'express';
import { Pool } from 'pg';
const app = express();
const authUrl = process.env.AUTH_API_URL;
app.get('/invoices', () => {});
`,
      'services/ledger-go/go.mod': `
module github.com/acme/ledger-go

require (
  github.com/gin-gonic/gin v1.10.0
  github.com/jackc/pgx/v5 v5.6.0
)
`,
      'services/ledger-go/main.go': `
package main
import "github.com/gin-gonic/gin"
func main() {
  r := gin.Default()
  _ = r
}
`,
    });

    const result = ingestWorkspace(dir, { scanners: ['code'] });
    const byName = new Map(result.elements.map((e) => [e.name, e]));

    expect(byName.get('auth-api')?.technology).toContain('Python');
    expect(byName.get('auth-api')?.technology).toContain('FastAPI');
    expect(byName.get('auth-api')?.metadata?.endpointCount).toBe(2);

    expect(byName.get('billing-api')?.technology).toContain('Express');
    expect(byName.get('ledger-go')?.technology).toContain('Go');
    expect(byName.get('ledger-go')?.technology).toContain('Gin');

    const authId = byName.get('auth-api')!.id;
    const billingId = byName.get('billing-api')!.id;

    // Cross-service env URL wiring
    expect(result.relationships.some((r) => r.fromId === authId && r.toId === billingId && r.kind === 'calls')).toBe(true);
    expect(result.relationships.some((r) => r.fromId === billingId && r.toId === authId && r.kind === 'calls')).toBe(true);
    // Inferred datastores & queues
    expect(result.elements.some((e) => e.kind === 'database' && e.name === 'PostgreSQL')).toBe(true);
    expect(result.elements.some((e) => e.kind === 'database' && e.name === 'Redis')).toBe(true);
    expect(result.elements.some((e) => e.kind === 'queue' && e.name === 'Apache Kafka')).toBe(true);
  });
});

describe('@naksa/ingest — Architecture Drift Detection & Board Snapshot', () => {
  it('catches added service, removed service, and undocumented DB dependency with accurate suggestedOps', () => {
    const dir = makeTempWorkspace({
      'docker-compose.yml': `
services:
  web:
    image: acme/web:1.0
    depends_on:
      - api
  api:
    image: acme/api:1.0
    depends_on:
      - postgres
  worker:
    image: acme/worker:1.0
    depends_on:
      - postgres
  postgres:
    image: postgres:16
`,
    });

    const ingested = ingestWorkspace(dir, { scanners: ['compose'] });

    // Curated board is missing `worker`, still has stale `legacy-cron`, and is missing `api -> postgres` edge
    const curatedElements = [
      { id: 'n_web', label: 'web', shape: 'c4_container' },
      { id: 'n_api', label: 'api', shape: 'c4_container' },
      { id: 'n_pg', label: 'postgres', shape: 'database' },
      { id: 'n_legacy', label: 'legacy-cron', shape: 'c4_container' },
    ];
    const curatedEdges = [{ id: 'e1', fromId: 'n_web', toId: 'n_api', label: 'HTTP' }];

    const drift = detectDrift(curatedElements, curatedEdges, ingested);

    expect(drift.addedElements.map((e) => e.name)).toEqual(['worker']);
    expect(drift.removedElements.map((e) => e.label)).toEqual(['legacy-cron']);
    // Undocumented DB dependencies: api -> postgres and worker -> postgres
    expect(drift.addedRelationships).toHaveLength(2);
    expect(drift.removedRelationships).toHaveLength(0);
    expect(drift.inSyncCount).toBe(4); // 3 matched nodes + 1 matched edge
    expect(drift.driftScore).toBeGreaterThan(0);
    expect(drift.driftScore).toBeLessThan(100);
    expect(drift.markdownReport).toContain('Architecture Drift Report');
    expect(drift.markdownReport).toContain('worker');
    expect(drift.markdownReport).toContain('legacy-cron');

    // Verify suggestedOps ready for applyBoardOps
    expect(drift.suggestedOps.some((op) => op.op === 'addNode' && op.label === 'worker')).toBe(true);
    expect(drift.suggestedOps.some((op) => op.op === 'removeNode' && op.id === 'n_legacy')).toBe(true);
    expect(drift.suggestedOps.some((op) => op.op === 'connect' && op.from === 'n_api' && op.to === 'n_pg')).toBe(true);
    expect(drift.suggestedOps.some((op) => op.op === 'connect' && op.from === 'worker' && op.to === 'n_pg')).toBe(true);

    // When board matches snapshot generated from ingestion, driftScore === 0
    const boardFile = ingestedToNaksaFile(ingested, { view: 'container', title: 'Synced Board' });
    expect(boardFile.schema).toBe(1);
    expect(boardFile.snapshot.diagramNodes.length).toBeGreaterThanOrEqual(4);
    const zeroDrift = detectBoardDrift(boardFile, ingested);
    expect(zeroDrift.driftScore).toBe(0);
    expect(zeroDrift.addedElements).toHaveLength(0);
    expect(zeroDrift.removedElements).toHaveLength(0);
  });
});

describe('@naksa/ingest — Real Naksa Monorepo Dogfood Test (0 network calls)', () => {
  it('ingests the real Naksa monorepo and discovers naksa-web, naksa-core, naksa-media, naksa-bots and docker-compose topology', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Network call attempted during local-first ingestion!');
    });

    const naksaRoot = path.resolve(__dirname, '../../../..');
    const result = ingestWorkspace(naksaRoot);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.stats.filesScanned).toBeGreaterThan(20);
    expect(result.stats.byScanner.compose.files).toBeGreaterThanOrEqual(1);
    expect(result.stats.byScanner.code.files).toBeGreaterThan(10);

    const names = new Set(result.elements.map((e) => e.name.toLowerCase()));
    expect(names.has('naksa-web')).toBe(true);
    expect(names.has('naksa-core')).toBe(true);
    expect(names.has('naksa-media')).toBe(true);
    expect(names.has('naksa-bots')).toBe(true);
    expect(names.has('naksa_net')).toBe(true);

    // Verify corroboration boosted confidence and preserved container kind + Python/FastAPI tech
    const core = result.elements.find((e) => e.name.toLowerCase() === 'naksa-core');
    const media = result.elements.find((e) => e.name.toLowerCase() === 'naksa-media');
    const bots = result.elements.find((e) => e.name.toLowerCase() === 'naksa-bots');
    const web = result.elements.find((e) => e.name.toLowerCase() === 'naksa-web');
    expect(core).toBeDefined();
    expect(core!.kind).toBe('container');
    expect(media!.kind).toBe('container');
    expect(bots!.kind).toBe('container');
    expect(web!.kind).toBe('container');
    expect(core!.confidence).toBeGreaterThanOrEqual(0.95);
    expect(core!.technology).toContain('Python');

    // Verify real docker-compose topology edges: naksa-web -> naksa-core, naksa-media, naksa-bots
    const webId = result.elements.find((e) => e.name.toLowerCase() === 'naksa-web')!.id;
    const coreId = core!.id;
    const mediaId = result.elements.find((e) => e.name.toLowerCase() === 'naksa-media')!.id;
    const botsId = result.elements.find((e) => e.name.toLowerCase() === 'naksa-bots')!.id;

    expect(result.relationships.some((r) => r.fromId === webId && r.toId === coreId)).toBe(true);
    expect(result.relationships.some((r) => r.fromId === webId && r.toId === mediaId)).toBe(true);
    expect(result.relationships.some((r) => r.fromId === webId && r.toId === botsId)).toBe(true);
    expect(result.relationships.some((r) => r.fromId === mediaId && r.toId === coreId)).toBe(true);
    expect(result.relationships.some((r) => r.fromId === botsId && r.toId === coreId)).toBe(true);

    // Verify view projections produce valid snapshots
    const containerSnap = ingestedToBoardSnapshot(result, { view: 'container' });
    const deploySnap = ingestedToBoardSnapshot(result, { view: 'deployment' });
    const contextSnap = ingestedToBoardSnapshot(result, { view: 'context' });
    expect(containerSnap.diagramNodes.length).toBeGreaterThanOrEqual(5);
    expect(containerSnap.connectors.length).toBeGreaterThanOrEqual(5);
    expect(deploySnap.diagramNodes.some((n) => n.shape === 'frame')).toBe(true);
    expect(contextSnap.diagramNodes.every((n) => n.shape !== 'frame')).toBe(true);
  });
});

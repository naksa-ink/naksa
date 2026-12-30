import { describe, expect, it } from 'vitest';
import {
  autoLayoutNodes,
  layoutGrid,
  layoutRadial,
  layoutSequence,
  layoutSugiyama,
  lintArchitecture,
  optimizeLayout,
  parseNaksaFile,
  projectModelToBoard,
  renderBoardToSvg,
  scoreDiagramLayout,
  serializeNaksaFile,
  type ArchitectureModel,
  type BoardSnapshot,
  type DiagramNode,
  type NaksaBoardFile,
} from '../src/index.js';

interface BenchmarkArch {
  id: string;
  name: string;
  direction: 'LR' | 'TB';
  model: ArchitectureModel;
}

const REFERENCE_ARCHITECTURES: BenchmarkArch[] = [
  {
    id: 'aws-3-tier-vpc',
    name: 'AWS 3-Tier VPC',
    direction: 'LR',
    model: {
      elements: [
        { id: 'user', kind: 'person', name: 'End User' },
        { id: 'cf', kind: 'cloud_resource', name: 'CloudFront CDN', technology: 'AWS CloudFront' },
        { id: 'vpc', kind: 'boundary', name: 'Production VPC', technology: '10.0.0.0/16' },
        { id: 'pub_sub', kind: 'deployment_node', name: 'Public Subnet', parentId: 'vpc' },
        { id: 'alb', kind: 'cloud_resource', name: 'Application LB', technology: 'AWS ALB', parentId: 'pub_sub' },
        { id: 'app_sub', kind: 'deployment_node', name: 'Private App Subnet', parentId: 'vpc' },
        { id: 'web_ecs', kind: 'container', name: 'Web Frontend', technology: 'Next.js / ECS', owner: 'team-web', parentId: 'app_sub', tags: ['production'] },
        { id: 'api_ecs', kind: 'container', name: 'Core API', technology: 'Node 22 / ECS', owner: 'team-core', parentId: 'app_sub', tags: ['production'] },
        { id: 'data_sub', kind: 'deployment_node', name: 'Private Data Subnet', parentId: 'vpc' },
        { id: 'rds_pri', kind: 'database', name: 'RDS Primary', technology: 'PostgreSQL 16', owner: 'team-data', parentId: 'data_sub', tags: ['production'] },
        { id: 'rds_rep', kind: 'database', name: 'RDS Read Replica', technology: 'PostgreSQL 16', owner: 'team-data', parentId: 'data_sub', tags: ['production'] },
        { id: 'redis', kind: 'database', name: 'ElastiCache', technology: 'Redis 7', owner: 'team-core', parentId: 'data_sub', tags: ['production'] },
      ],
      relationships: [
        { id: 'r1', fromId: 'user', toId: 'cf', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'cf', toId: 'alb', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r3', fromId: 'alb', toId: 'web_ecs', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r4', fromId: 'alb', toId: 'api_ecs', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r5', fromId: 'web_ecs', toId: 'api_ecs', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r6', fromId: 'api_ecs', toId: 'rds_pri', kind: 'writes', protocol: 'TLS/SQL' },
        { id: 'r7', fromId: 'api_ecs', toId: 'rds_rep', kind: 'reads', protocol: 'TLS/SQL' },
        { id: 'r8', fromId: 'api_ecs', toId: 'redis', kind: 'reads', protocol: 'RESP/TLS' },
        { id: 'r9', fromId: 'rds_pri', toId: 'rds_rep', kind: 'calls_async', label: 'Replication' },
      ],
      views: [{ id: 'v1', name: 'AWS 3-Tier', kind: 'deployment', direction: 'LR' }],
    },
  },
  {
    id: 'gcp-cloud-run-mesh',
    name: 'GCP Cloud Run Mesh',
    direction: 'LR',
    model: {
      elements: [
        { id: 'client', kind: 'person', name: 'Mobile & Web' },
        { id: 'armor', kind: 'cloud_resource', name: 'Cloud Armor + LB', technology: 'GCP HTTPS LB' },
        { id: 'gcp', kind: 'boundary', name: 'GCP Project', technology: 'us-central1' },
        { id: 'gw', kind: 'container', name: 'API Gateway', technology: 'Cloud Run', parentId: 'gcp' },
        { id: 'catalog', kind: 'container', name: 'Catalog Service', technology: 'Go / Cloud Run', parentId: 'gcp' },
        { id: 'orders', kind: 'container', name: 'Orders Service', technology: 'Node / Cloud Run', parentId: 'gcp' },
        { id: 'pubsub', kind: 'queue', name: 'Order Events', technology: 'Cloud Pub/Sub', parentId: 'gcp' },
        { id: 'sql', kind: 'database', name: 'Cloud SQL', technology: 'PostgreSQL', parentId: 'gcp' },
        { id: 'bq', kind: 'database', name: 'BigQuery', technology: 'Analytics DW', parentId: 'gcp' },
      ],
      relationships: [
        { id: 'r1', fromId: 'client', toId: 'armor', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'armor', toId: 'gw', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r3', fromId: 'gw', toId: 'catalog', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r4', fromId: 'gw', toId: 'orders', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r5', fromId: 'catalog', toId: 'sql', kind: 'reads', protocol: 'SQL' },
        { id: 'r6', fromId: 'orders', toId: 'sql', kind: 'writes', protocol: 'SQL' },
        { id: 'r7', fromId: 'orders', toId: 'pubsub', kind: 'publishes', label: 'OrderCreated' },
        { id: 'r8', fromId: 'pubsub', toId: 'bq', kind: 'calls_async', label: 'Stream' },
      ],
      views: [{ id: 'v1', name: 'Cloud Run Mesh', kind: 'container', direction: 'LR' }],
    },
  },
  {
    id: 'event-driven-payments-kafka',
    name: 'Event-Driven Payments + Kafka',
    direction: 'LR',
    model: {
      elements: [
        { id: 'buyer', kind: 'person', name: 'Customer' },
        { id: 'gw', kind: 'cloud_resource', name: 'Edge Gateway', technology: 'Kong / TLS' },
        { id: 'checkout', kind: 'container', name: 'Checkout API', technology: 'TypeScript' },
        { id: 'kafka', kind: 'queue', name: 'Payments Bus', technology: 'Apache Kafka' },
        { id: 'ledger', kind: 'container', name: 'Ledger Service', technology: 'Java' },
        { id: 'fraud', kind: 'container', name: 'Fraud Engine', technology: 'Python' },
        { id: 'notify', kind: 'container', name: 'Notifier', technology: 'Go' },
        { id: 'pg', kind: 'database', name: 'Ledger DB', technology: 'PostgreSQL' },
        { id: 'ch', kind: 'database', name: 'Risk Analytics', technology: 'ClickHouse' },
        { id: 'stripe', kind: 'external', name: 'Payment Processor', technology: 'Stripe API' },
      ],
      relationships: [
        { id: 'r1', fromId: 'buyer', toId: 'gw', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'gw', toId: 'checkout', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r3', fromId: 'checkout', toId: 'stripe', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r4', fromId: 'checkout', toId: 'kafka', kind: 'publishes', label: 'PaymentAuth' },
        { id: 'r5', fromId: 'kafka', toId: 'ledger', kind: 'subscribes', label: 'Commit' },
        { id: 'r6', fromId: 'kafka', toId: 'fraud', kind: 'subscribes', label: 'Score' },
        { id: 'r7', fromId: 'kafka', toId: 'notify', kind: 'subscribes', label: 'Receipt' },
        { id: 'r8', fromId: 'ledger', toId: 'pg', kind: 'writes', protocol: 'SQL' },
        { id: 'r9', fromId: 'fraud', toId: 'ch', kind: 'writes', protocol: 'HTTPS' },
      ],
      views: [{ id: 'v1', name: 'Payments Kafka', kind: 'data_flow', direction: 'LR' }],
    },
  },
  {
    id: 'k8s-ingress-statefulset',
    name: 'Kubernetes Ingress + StatefulSet',
    direction: 'TB',
    model: {
      elements: [
        { id: 'ext', kind: 'external', name: 'External Traffic' },
        { id: 'cluster', kind: 'deployment_node', name: 'EKS Cluster', technology: 'Kubernetes 1.31' },
        { id: 'ing', kind: 'cloud_resource', name: 'NGINX Ingress', technology: 'Ingress Controller', parentId: 'cluster' },
        { id: 'api_dep', kind: 'container', name: 'API Deployment', technology: '3 Pods', parentId: 'cluster' },
        { id: 'wrk_dep', kind: 'container', name: 'Worker Deployment', technology: '4 Pods', parentId: 'cluster' },
        { id: 'nats', kind: 'queue', name: 'NATS JetStream', technology: 'StatefulSet', parentId: 'cluster' },
        { id: 'sts_db', kind: 'database', name: 'Postgres StatefulSet', technology: 'CNPG + PVC', parentId: 'cluster' },
        { id: 'prom', kind: 'container', name: 'Prometheus', technology: 'Metrics', parentId: 'cluster' },
      ],
      relationships: [
        { id: 'r1', fromId: 'ext', toId: 'ing', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'ing', toId: 'api_dep', kind: 'calls_sync', protocol: 'mTLS' },
        { id: 'r3', fromId: 'api_dep', toId: 'nats', kind: 'publishes', label: 'Jobs' },
        { id: 'r4', fromId: 'nats', toId: 'wrk_dep', kind: 'subscribes', label: 'Consume' },
        { id: 'r5', fromId: 'api_dep', toId: 'sts_db', kind: 'reads', protocol: 'TLS/SQL' },
        { id: 'r6', fromId: 'wrk_dep', toId: 'sts_db', kind: 'writes', protocol: 'TLS/SQL' },
        { id: 'r7', fromId: 'prom', toId: 'api_dep', kind: 'reads', label: 'Scrape' },
      ],
      views: [{ id: 'v1', name: 'K8s Cluster', kind: 'deployment', direction: 'TB' }],
    },
  },
  {
    id: 'c4-banking-system',
    name: 'C4 Banking System',
    direction: 'TB',
    model: {
      elements: [
        { id: 'cust', kind: 'person', name: 'Banking Customer' },
        { id: 'bank', kind: 'boundary', name: 'Internet Banking System' },
        { id: 'spa', kind: 'container', name: 'Web SPA', technology: 'React', parentId: 'bank' },
        { id: 'mob', kind: 'container', name: 'Mobile App', technology: 'Flutter', parentId: 'bank' },
        { id: 'api', kind: 'container', name: 'API Application', technology: 'Spring Boot', parentId: 'bank' },
        { id: 'db', kind: 'database', name: 'Customer DB', technology: 'Oracle', parentId: 'bank' },
        { id: 'mainframe', kind: 'external', name: 'Core Mainframe', technology: 'COBOL / MQ' },
        { id: 'mail', kind: 'external', name: 'Email System', technology: 'SendGrid' },
      ],
      relationships: [
        { id: 'r1', fromId: 'cust', toId: 'spa', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'cust', toId: 'mob', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r3', fromId: 'spa', toId: 'api', kind: 'calls_sync', protocol: 'HTTPS/JSON' },
        { id: 'r4', fromId: 'mob', toId: 'api', kind: 'calls_sync', protocol: 'HTTPS/JSON' },
        { id: 'r5', fromId: 'api', toId: 'db', kind: 'reads', protocol: 'JDBC/TLS' },
        { id: 'r6', fromId: 'api', toId: 'mainframe', kind: 'calls_sync', protocol: 'XML/TLS' },
        { id: 'r7', fromId: 'api', toId: 'mail', kind: 'calls_async', protocol: 'SMTP/TLS' },
      ],
      views: [{ id: 'v1', name: 'C4 Containers', kind: 'container', direction: 'TB' }],
    },
  },
  {
    id: 'microservices-auth-redis',
    name: 'Microservices Auth + Redis',
    direction: 'LR',
    model: {
      elements: [
        { id: 'browser', kind: 'person', name: 'Browser Client' },
        { id: 'edge', kind: 'cloud_resource', name: 'Envoy Edge Proxy', technology: 'TLS / Rate Limit' },
        { id: 'auth', kind: 'container', name: 'Auth Service', technology: 'OAuth2 / JWT' },
        { id: 'users', kind: 'container', name: 'User Service', technology: 'Go' },
        { id: 'orders', kind: 'container', name: 'Order Service', technology: 'Node.js' },
        { id: 'billing', kind: 'container', name: 'Billing Service', technology: 'Python' },
        { id: 'redis', kind: 'database', name: 'Redis Cluster', technology: 'Sessions & Cache' },
        { id: 'pg', kind: 'database', name: 'Primary Postgres', technology: 'PostgreSQL 16' },
        { id: 'idp', kind: 'external', name: 'Enterprise IdP', technology: 'Okta OIDC' },
      ],
      relationships: [
        { id: 'r1', fromId: 'browser', toId: 'edge', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'edge', toId: 'auth', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r3', fromId: 'edge', toId: 'users', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r4', fromId: 'edge', toId: 'orders', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r5', fromId: 'auth', toId: 'idp', kind: 'calls_sync', protocol: 'OIDC/HTTPS' },
        { id: 'r6', fromId: 'auth', toId: 'redis', kind: 'writes', protocol: 'RESP' },
        { id: 'r7', fromId: 'users', toId: 'pg', kind: 'reads', protocol: 'SQL' },
        { id: 'r8', fromId: 'orders', toId: 'billing', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r9', fromId: 'orders', toId: 'pg', kind: 'writes', protocol: 'SQL' },
        { id: 'r10', fromId: 'billing', toId: 'pg', kind: 'writes', protocol: 'SQL' },
      ],
      views: [{ id: 'v1', name: 'Auth Mesh', kind: 'container', direction: 'LR' }],
    },
  },
  {
    id: 'data-lakehouse-pipeline',
    name: 'Data Lakehouse Pipeline',
    direction: 'LR',
    model: {
      elements: [
        { id: 'cdc', kind: 'container', name: 'Debezium CDC', technology: 'Postgres WAL' },
        { id: 'iot', kind: 'external', name: 'IoT Telemetry', technology: 'MQTT/TLS' },
        { id: 'kafka', kind: 'queue', name: 'Ingest Kafka', technology: 'MSK' },
        { id: 'flink', kind: 'container', name: 'Stream Processor', technology: 'Apache Flink' },
        { id: 'bronze', kind: 'database', name: 'Bronze Layer', technology: 'S3 Iceberg' },
        { id: 'spark', kind: 'container', name: 'Batch ETL', technology: 'Apache Spark' },
        { id: 'silver', kind: 'database', name: 'Silver Layer', technology: 'S3 Iceberg' },
        { id: 'gold', kind: 'database', name: 'Gold Marts', technology: 'S3 Iceberg' },
        { id: 'trino', kind: 'container', name: 'Query Engine', technology: 'Trino' },
        { id: 'bi', kind: 'container', name: 'BI Dashboards', technology: 'Superset' },
      ],
      relationships: [
        { id: 'r1', fromId: 'cdc', toId: 'kafka', kind: 'publishes' },
        { id: 'r2', fromId: 'iot', toId: 'kafka', kind: 'publishes', protocol: 'TLS' },
        { id: 'r3', fromId: 'kafka', toId: 'flink', kind: 'subscribes' },
        { id: 'r4', fromId: 'flink', toId: 'bronze', kind: 'writes', label: 'Parquet' },
        { id: 'r5', fromId: 'bronze', toId: 'spark', kind: 'reads' },
        { id: 'r6', fromId: 'spark', toId: 'silver', kind: 'writes' },
        { id: 'r7', fromId: 'silver', toId: 'gold', kind: 'writes', label: 'dbt' },
        { id: 'r8', fromId: 'gold', toId: 'trino', kind: 'reads' },
        { id: 'r9', fromId: 'trino', toId: 'bi', kind: 'calls_sync', protocol: 'HTTPS' },
      ],
      views: [{ id: 'v1', name: 'Lakehouse', kind: 'data_flow', direction: 'LR' }],
    },
  },
  {
    id: 'multi-region-active-active',
    name: 'Multi-Region Active-Active',
    direction: 'TB',
    model: {
      elements: [
        { id: 'dns', kind: 'cloud_resource', name: 'Global Anycast DNS', technology: 'Route53 Latency' },
        { id: 'us', kind: 'deployment_node', name: 'US-East Region' },
        { id: 'us_lb', kind: 'cloud_resource', name: 'US ALB', parentId: 'us' },
        { id: 'us_app', kind: 'container', name: 'US App Cluster', technology: 'EKS', parentId: 'us' },
        { id: 'us_cache', kind: 'database', name: 'US Redis', parentId: 'us' },
        { id: 'eu', kind: 'deployment_node', name: 'EU-West Region' },
        { id: 'eu_lb', kind: 'cloud_resource', name: 'EU ALB', parentId: 'eu' },
        { id: 'eu_app', kind: 'container', name: 'EU App Cluster', technology: 'EKS', parentId: 'eu' },
        { id: 'eu_cache', kind: 'database', name: 'EU Redis', parentId: 'eu' },
        { id: 'crdb', kind: 'database', name: 'Global CockroachDB', technology: 'Multi-Region Raft' },
      ],
      relationships: [
        { id: 'r1', fromId: 'dns', toId: 'us_lb', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'dns', toId: 'eu_lb', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r3', fromId: 'us_lb', toId: 'us_app', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r4', fromId: 'us_app', toId: 'us_cache', kind: 'reads' },
        { id: 'r5', fromId: 'eu_lb', toId: 'eu_app', kind: 'calls_sync', protocol: 'HTTPS' },
        { id: 'r6', fromId: 'eu_app', toId: 'eu_cache', kind: 'reads' },
        { id: 'r7', fromId: 'us_app', toId: 'crdb', kind: 'writes', protocol: 'TLS/SQL' },
        { id: 'r8', fromId: 'eu_app', toId: 'crdb', kind: 'writes', protocol: 'TLS/SQL' },
      ],
      views: [{ id: 'v1', name: 'Active-Active', kind: 'deployment', direction: 'TB' }],
    },
  },
  {
    id: 'ml-inference-platform',
    name: 'ML Inference & Feature Platform',
    direction: 'LR',
    model: {
      elements: [
        { id: 'app', kind: 'person', name: 'Product Client' },
        { id: 'gw', kind: 'cloud_resource', name: 'AI Gateway', technology: 'Rate Limit & Guardrails' },
        { id: 'router', kind: 'container', name: 'Model Router', technology: 'Rust' },
        { id: 'feat', kind: 'database', name: 'Feature Store', technology: 'Feast / Redis' },
        { id: 'vllm', kind: 'container', name: 'LLM Serving', technology: 'vLLM / H100' },
        { id: 'triton', kind: 'container', name: 'Embedder', technology: 'Triton GPU' },
        { id: 'vec', kind: 'database', name: 'Vector DB', technology: 'Qdrant' },
        { id: 'otel', kind: 'queue', name: 'Inference Logs', technology: 'Kafka' },
      ],
      relationships: [
        { id: 'r1', fromId: 'app', toId: 'gw', kind: 'uses', protocol: 'HTTPS' },
        { id: 'r2', fromId: 'gw', toId: 'router', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r3', fromId: 'router', toId: 'feat', kind: 'reads', protocol: 'gRPC' },
        { id: 'r4', fromId: 'router', toId: 'triton', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r5', fromId: 'triton', toId: 'vec', kind: 'reads', protocol: 'gRPC' },
        { id: 'r6', fromId: 'router', toId: 'vllm', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r7', fromId: 'vllm', toId: 'otel', kind: 'publishes', label: 'Eval Traces' },
      ],
      views: [{ id: 'v1', name: 'ML Inference', kind: 'container', direction: 'LR' }],
    },
  },
  {
    id: 'saas-observability-stack',
    name: 'SaaS Multi-Tenant Observability Stack',
    direction: 'LR',
    model: {
      elements: [
        { id: 'agents', kind: 'external', name: 'Tenant OTel Agents', technology: 'OTLP/gRPC' },
        { id: 'col', kind: 'container', name: 'OTel Collector', technology: 'Autoscaled Fleet' },
        { id: 'traces_q', kind: 'queue', name: 'Traces Topic', technology: 'Kafka' },
        { id: 'metrics_q', kind: 'queue', name: 'Metrics Topic', technology: 'Kafka' },
        { id: 'logs_q', kind: 'queue', name: 'Logs Topic', technology: 'Kafka' },
        { id: 'tempo', kind: 'database', name: 'Tempo', technology: 'Traces Store' },
        { id: 'mimir', kind: 'database', name: 'Mimir', technology: 'Metrics Store' },
        { id: 'loki', kind: 'database', name: 'Loki', technology: 'Logs Store' },
        { id: 'grafana', kind: 'container', name: 'Grafana Portal', technology: 'Dashboards & Alerts' },
      ],
      relationships: [
        { id: 'r1', fromId: 'agents', toId: 'col', kind: 'calls_sync', protocol: 'TLS/gRPC' },
        { id: 'r2', fromId: 'col', toId: 'traces_q', kind: 'publishes' },
        { id: 'r3', fromId: 'col', toId: 'metrics_q', kind: 'publishes' },
        { id: 'r4', fromId: 'col', toId: 'logs_q', kind: 'publishes' },
        { id: 'r5', fromId: 'traces_q', toId: 'tempo', kind: 'subscribes' },
        { id: 'r6', fromId: 'metrics_q', toId: 'mimir', kind: 'subscribes' },
        { id: 'r7', fromId: 'logs_q', toId: 'loki', kind: 'subscribes' },
        { id: 'r8', fromId: 'tempo', toId: 'grafana', kind: 'reads' },
        { id: 'r9', fromId: 'mimir', toId: 'grafana', kind: 'reads' },
        { id: 'r10', fromId: 'loki', toId: 'grafana', kind: 'reads' },
      ],
      views: [{ id: 'v1', name: 'Observability', kind: 'data_flow', direction: 'LR' }],
    },
  },
];

describe('Phase P1 — Naksa Diagram Benchmark Suite (10 Reference Architectures)', () => {
  it('optimizes all 10 reference architectures with 0 node overlaps and >= 80/100 score', async () => {
    const rows: Array<{
      id: string;
      engine: string;
      score: number;
      naiveScore: number;
      crossings: number;
      naiveCrossings: number;
      overlaps: number;
      compactness: number;
      ms: number;
    }> = [];

    for (const arch of REFERENCE_ARCHITECTURES) {
      const projected = projectModelToBoard(arch.model);

      // Baseline naive single-pass placement (legacy autoLayoutNodes leaves frames unplaced at 0,0)
      const naiveSnapshot: BoardSnapshot = {
        ...projected,
        diagramNodes: autoLayoutNodes(
          projected.diagramNodes.map((n) => ({ ...n, x: 0, y: 0 })),
          projected.connectors,
          arch.direction,
        ),
      };
      const naiveScore = scoreDiagramLayout(naiveSnapshot);

      const optimized = await optimizeLayout(projected, {
        algorithm: 'auto',
        direction: arch.direction,
      });

      expect(optimized.score.nodeOverlaps, `${arch.id} must have 0 node overlaps`).toBe(0);
      expect(
        optimized.score.overallScore,
        `${arch.id} score ${optimized.score.overallScore} must be >= 80`,
      ).toBeGreaterThanOrEqual(80);
      expect(optimized.candidates.length).toBeGreaterThanOrEqual(2);

      rows.push({
        id: arch.id,
        engine: optimized.engineUsed,
        score: optimized.score.overallScore,
        naiveScore: naiveScore.overallScore,
        crossings: optimized.score.edgeCrossings,
        naiveCrossings: naiveScore.edgeCrossings,
        overlaps: optimized.score.nodeOverlaps,
        compactness: optimized.score.compactness,
        ms: Math.round(optimized.candidates.reduce((a, c) => a + c.durationMs, 0) * 10) / 10,
      });
    }

    // Verify aggregate improvement over naive single-pass
    const avgOpt = rows.reduce((a, r) => a + r.score, 0) / rows.length;
    const avgNaive = rows.reduce((a, r) => a + r.naiveScore, 0) / rows.length;
    expect(avgOpt).toBeGreaterThan(avgNaive);

    // Emit readable benchmark summary
    console.log('\n[Naksa Benchmark Results]');
    for (const r of rows) {
      console.log(
        `  ${r.id.padEnd(28)} engine=${r.engine.padEnd(8)} score=${String(r.score).padStart(5)} (naive=${String(r.naiveScore).padStart(5)}) crossings=${r.crossings} (naive=${r.naiveCrossings}) overlaps=${r.overlaps} compact=${r.compactness} time=${r.ms}ms`,
      );
    }
    console.log(`  AVERAGE: optimizeLayout=${avgOpt.toFixed(1)} vs naive=${avgNaive.toFixed(1)}\n`);
  });

  it('beats naive single-pass on a deliberately tangled bipartite crossing graph', async () => {
    // 2 layers of 5 nodes with reversed edges: naive ordering causes 10 crossings; barycenter/ELK eliminates them!
    const nodes: DiagramNode[] = [];
    for (let i = 0; i < 5; i++) {
      nodes.push({ id: `a${i}`, kind: 'diagram_node', shape: 'process', label: `Source ${i}`, x: 0, y: 0, w: 140, h: 56 });
      nodes.push({ id: `b${i}`, kind: 'diagram_node', shape: 'database', label: `Target ${i}`, x: 0, y: 0, w: 140, h: 56 });
    }
    const connectors = [
      { id: 'e0', kind: 'connector' as const, fromId: 'a0', toId: 'b4', routing: 'ortho' },
      { id: 'e1', kind: 'connector' as const, fromId: 'a1', toId: 'b3', routing: 'ortho' },
      { id: 'e2', kind: 'connector' as const, fromId: 'a2', toId: 'b2', routing: 'ortho' },
      { id: 'e3', kind: 'connector' as const, fromId: 'a3', toId: 'b1', routing: 'ortho' },
      { id: 'e4', kind: 'connector' as const, fromId: 'a4', toId: 'b0', routing: 'ortho' },
    ];
    const snap: BoardSnapshot = {
      diagramNodes: nodes,
      connectors,
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    };

    const naive = { ...snap, diagramNodes: autoLayoutNodes(nodes, connectors, 'LR') };
    const naiveScore = scoreDiagramLayout(naive);
    const opt = await optimizeLayout(snap, { algorithm: 'auto', direction: 'LR' });

    expect(naiveScore.edgeCrossings).toBeGreaterThan(0);
    expect(opt.score.edgeCrossings).toBe(0);
    expect(opt.score.nodeOverlaps).toBe(0);
    expect(opt.score.overallScore).toBeGreaterThan(naiveScore.overallScore);
  });

  it('completes 100-node layout in < 500ms with 0 node overlaps', async () => {
    const nodes: DiagramNode[] = [];
    const connectors = [];
    const layers = 10;
    const perLayer = 10;
    for (let l = 0; l < layers; l++) {
      for (let i = 0; i < perLayer; i++) {
        const id = `n_${l}_${i}`;
        nodes.push({
          id,
          kind: 'diagram_node',
          shape: l === layers - 1 ? 'database' : 'c4_container',
          label: `Svc ${l}-${i}`,
          x: 0,
          y: 0,
          w: 140,
          h: 56,
        });
        if (l > 0) {
          connectors.push({
            id: `e_${l}_${i}_a`,
            kind: 'connector' as const,
            fromId: `n_${l - 1}_${i}`,
            toId: id,
            routing: 'ortho',
          });
          if (i % 3 === 0 && i + 1 < perLayer) {
            connectors.push({
              id: `e_${l}_${i}_b`,
              kind: 'connector' as const,
              fromId: `n_${l - 1}_${i + 1}`,
              toId: id,
              routing: 'ortho',
            });
          }
        }
      }
    }

    const snap: BoardSnapshot = {
      diagramNodes: nodes,
      connectors,
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    };

    const t0 = performance.now();
    const res = await optimizeLayout(snap, { algorithm: 'auto', direction: 'LR' });
    const elapsed = performance.now() - t0;

    console.log(
      `[100-node Benchmark] engine=${res.engineUsed} elapsed=${elapsed.toFixed(1)}ms overlaps=${res.score.nodeOverlaps} score=${res.score.overallScore}`,
    );

    expect(res.score.nodeOverlaps).toBe(0);
    expect(elapsed).toBeLessThan(500);
  });
});

describe('Phase P1 — Schema v2, Layout Engines, Constraints, Linter & SVG Rendering', () => {
  it('round-trips Schema v2 .naksa files deterministically while preserving v1 compatibility', () => {
    const arch = REFERENCE_ARCHITECTURES[0];
    const snapshot = projectModelToBoard(arch.model, 'v1');
    const docV2: NaksaBoardFile = {
      schema: 2,
      meta: {
        title: 'AWS 3-Tier VPC',
        theme: 'light',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      snapshot,
      model: arch.model,
      activeViewId: 'v1',
    };

    const serialized = serializeNaksaFile(docV2);
    const reparsed = parseNaksaFile(serialized);
    expect(reparsed.schema).toBe(2);
    expect(reparsed.activeViewId).toBe('v1');
    expect(reparsed.model?.elements).toHaveLength(arch.model.elements.length);
    expect(reparsed.model?.relationships).toHaveLength(arch.model.relationships.length);
    expect(serializeNaksaFile(reparsed)).toBe(serialized);
  });

  it('marks low-confidence elements as inferred and filters views by tags/focus', () => {
    const model: ArchitectureModel = {
      elements: [
        { id: 'a', kind: 'container', name: 'API', technology: 'Node', tags: ['core'] },
        { id: 'b', kind: 'database', name: 'Cache', technology: 'Redis', confidence: 0.65, tags: ['core'] },
        { id: 'c', kind: 'external', name: 'Legacy Billing', tags: ['legacy'] },
      ],
      relationships: [
        { id: 'r1', fromId: 'a', toId: 'b', kind: 'calls_async', protocol: 'RESP' },
        { id: 'r2', fromId: 'a', toId: 'c', kind: 'calls_sync', protocol: 'HTTPS' },
      ],
      views: [
        { id: 'core_only', name: 'Core Only', kind: 'container', includeTags: ['core'] },
      ],
    };

    const snap = projectModelToBoard(model, 'core_only');
    expect(snap.diagramNodes.map((n) => n.id)).toEqual(['a', 'b']);
    const cacheNode = snap.diagramNodes.find((n) => n.id === 'b')!;
    expect(cacheNode.subtitle).toContain('inferred');
    expect(cacheNode.tags).toContain('inferred');
    expect(snap.connectors).toHaveLength(1);
    expect(snap.connectors[0].dash).toBe('dashed');
  });

  it('handles cyclic graphs and supports radial, grid, sequence, and constraints', () => {
    const nodes: DiagramNode[] = [
      { id: 'a', kind: 'diagram_node', shape: 'process', label: 'A', x: 10, y: 20, w: 120, h: 56 },
      { id: 'b', kind: 'diagram_node', shape: 'process', label: 'B', x: 0, y: 0, w: 120, h: 56 },
      { id: 'c', kind: 'diagram_node', shape: 'process', label: 'C', x: 0, y: 0, w: 120, h: 56 },
      { id: 'd', kind: 'diagram_node', shape: 'process', label: 'D', x: 0, y: 0, w: 120, h: 56 },
    ];
    const connectors = [
      { id: 'e1', kind: 'connector' as const, fromId: 'a', toId: 'b', routing: 'ortho' },
      { id: 'e2', kind: 'connector' as const, fromId: 'b', toId: 'c', routing: 'ortho' },
      { id: 'e3', kind: 'connector' as const, fromId: 'c', toId: 'a', routing: 'ortho' }, // cycle!
      { id: 'e4', kind: 'connector' as const, fromId: 'c', toId: 'd', routing: 'ortho' },
    ];

    const sugi = layoutSugiyama(nodes, connectors, {
      direction: 'LR',
      constraints: [
        { kind: 'sameRank', nodeIds: ['b', 'd'] },
        { kind: 'pin', nodeId: 'a', x: -300, y: 0 },
      ],
    });
    const nodeA = sugi.find((n) => n.id === 'a')!;
    const nodeB = sugi.find((n) => n.id === 'b')!;
    const nodeD = sugi.find((n) => n.id === 'd')!;
    expect(nodeA.x).toBe(-300);
    expect(nodeB.x).toBe(nodeD.x);
    expect(scoreDiagramLayout({ diagramNodes: sugi, connectors, strokes: [], stickies: [], boxes: [], mediaItems: [] }).nodeOverlaps).toBe(0);

    for (const laid of [
      layoutRadial(nodes, connectors, 'a'),
      layoutGrid(nodes),
      layoutSequence(nodes, connectors),
    ]) {
      const s = scoreDiagramLayout({ diagramNodes: laid, connectors, strokes: [], stickies: [], boxes: [], mediaItems: [] });
      expect(s.nodeOverlaps).toBe(0);
    }
  });

  it('lintArchitecture detects STRIDE security smells, cycles, orphans, overlaps, and missing metadata', () => {
    const model: ArchitectureModel = {
      elements: [
        { id: 'user', kind: 'person', name: 'Public User' },
        { id: 'api', kind: 'container', name: 'Orders API', tags: ['production'] }, // missing technology & owner
        { id: 'billing', kind: 'container', name: 'Billing API', technology: 'Go', owner: 'fin' },
        { id: 'db', kind: 'database', name: 'Orders DB', technology: 'Postgres', owner: 'data', tags: ['production'] },
        { id: 'orphan', kind: 'container', name: 'Unused Worker', technology: 'Python' },
      ],
      relationships: [
        { id: 'r1', fromId: 'user', toId: 'db', kind: 'reads', protocol: 'HTTP' }, // STRIDE direct DB + HTTP!
        { id: 'r2', fromId: 'api', toId: 'billing', kind: 'calls_sync', protocol: 'gRPC' },
        { id: 'r3', fromId: 'billing', toId: 'api', kind: 'calls_sync', protocol: 'gRPC' }, // cycle!
      ],
      views: [{ id: 'v1', name: 'Bad Arch', kind: 'container' }],
    };

    const snap = projectModelToBoard(model);
    const report = lintArchitecture({ model, snapshot: snap });

    expect(report.passed).toBe(false);
    const ids = new Set(report.issues.map((i) => i.id));
    expect(ids.has('STRIDE_DIRECT_DB_ACCESS')).toBe(true);
    expect(ids.has('STRIDE_UNENCRYPTED_EXTERNAL')).toBe(true);
    expect(ids.has('GRAPH_ORPHAN_NODE')).toBe(true);
    expect(ids.has('GRAPH_CIRCULAR_DEPENDENCY')).toBe(true);
    expect(ids.has('META_MISSING_TECHNOLOGY')).toBe(true);
    expect(ids.has('META_MISSING_OWNER')).toBe(true);
  });

  it('renders nested frame boundaries behind child nodes with title pill, subtitle badge, and inline iconSvg', () => {
    const snap: BoardSnapshot = {
      diagramNodes: [
        { id: 'child', kind: 'diagram_node', shape: 'c4_container', label: 'API Service', subtitle: 'Node 22', parentId: 'vpc', iconSvg: '<circle cx="10" cy="10" r="7"/>', x: 40, y: 60, w: 180, h: 72 },
        { id: 'vpc', kind: 'diagram_node', shape: 'frame', label: 'Production VPC', strokeStyle: 'dashed', x: 0, y: 0, w: 260, h: 160 },
      ],
      connectors: [],
      strokes: [],
      stickies: [],
      boxes: [],
      mediaItems: [],
    };

    const svg = renderBoardToSvg(snap, { theme: 'light' });
    const frameIdx = svg.indexOf('data-boundary-id="vpc"');
    const childIdx = svg.indexOf('API Service');
    expect(frameIdx).toBeGreaterThan(-1);
    expect(childIdx).toBeGreaterThan(frameIdx); // Frame rendered BEFORE (behind) child!
    expect(svg).toContain('Production VPC');
    expect(svg).toContain('Node 22');
    expect(svg).toContain('<circle cx="10" cy="10" r="7"/>');
  });
});

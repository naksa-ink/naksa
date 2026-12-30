import { describe, expect, it } from 'vitest';
import {
  ICON_REGISTRY,
  getIconById,
  listCategories,
  renderIconSvg,
  resolveIconForTech,
  searchIcons,
} from '../src/index.js';

describe('@naksa/icons', () => {
  it('contains 75+ unique curated icons across all 12 architecture categories', () => {
    expect(ICON_REGISTRY.length).toBeGreaterThanOrEqual(75);
    const ids = new Set(ICON_REGISTRY.map((i) => i.id));
    expect(ids.size).toBe(ICON_REGISTRY.length);

    const categories = listCategories();
    const expected = [
      'aws',
      'gcp',
      'azure',
      'k8s',
      'networking',
      'database',
      'messaging',
      'runtime',
      'security',
      'observability',
      'ai',
      'generic',
    ];
    for (const cat of expected) {
      expect(categories).toContain(cat);
    }
  });

  it('renders valid 24x24 <svg> markup for every icon in the registry', () => {
    for (const icon of ICON_REGISTRY) {
      const svg = renderIconSvg(icon.id);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).toContain('viewBox="0 0 24 24"');
      expect(svg).toContain(`stroke="${icon.color}"`);
      expect(svg.length).toBeGreaterThan(80);
    }

    const custom = renderIconSvg('postgres', { size: 48, color: '#ffffff' });
    expect(custom).toContain('width="48"');
    expect(custom).toContain('height="48"');
    expect(custom).toContain('stroke="#ffffff"');

    expect(renderIconSvg('does-not-exist')).toBe('');
    expect(getIconById('aws-lambda')?.label).toBe('AWS Lambda');
  });

  it('accurately resolves >= 95% of common architecture technology strings', () => {
    const cases: Array<[string, string]> = [
      ['Cloud SQL Postgres', 'postgres'],
      ['PostgreSQL Primary', 'postgres'],
      ['Apache Kafka', 'kafka'],
      ['Amazon S3', 'aws-s3'],
      ['S3 Bucket', 's3-bucket'],
      ['Cloud Run', 'gcp-cloudrun'],
      ['AWS Lambda', 'aws-lambda'],
      ['Amazon RDS', 'aws-rds'],
      ['Amazon DynamoDB', 'aws-dynamodb'],
      ['AWS SQS Queue', 'aws-sqs'],
      ['Amazon SNS', 'aws-sns'],
      ['AWS API Gateway', 'aws-apigateway'],
      ['CloudFront CDN', 'aws-cloudfront'],
      ['AWS IAM Role', 'aws-iam'],
      ['Amazon EventBridge', 'aws-eventbridge'],
      ['Google Cloud Storage', 'gcp-gcs'],
      ['Cloud Pub/Sub', 'gcp-pubsub'],
      ['Google BigQuery', 'gcp-bigquery'],
      ['Vertex AI', 'gcp-vertexai'],
      ['Azure Functions', 'azure-functions'],
      ['Azure Cosmos DB', 'azure-cosmos'],
      ['Microsoft Entra ID', 'azure-entra'],
      ['Kubernetes Cluster', 'k8s-cluster'],
      ['K8s Pod', 'k8s-pod'],
      ['Docker Container', 'docker'],
      ['Terraform IaC', 'terraform'],
      ['NGINX Reverse Proxy', 'nginx'],
      ['Envoy Proxy', 'envoy'],
      ['Cloudflare Workers', 'cloudflare'],
      ['Redis Cache', 'redis'],
      ['MongoDB Atlas', 'mongodb'],
      ['Elasticsearch', 'elasticsearch'],
      ['ClickHouse OLAP', 'clickhouse'],
      ['Snowflake DWH', 'snowflake'],
      ['Pinecone Vector DB', 'vector-db'],
      ['RabbitMQ Broker', 'rabbitmq'],
      ['GraphQL API', 'graphql'],
      ['gRPC Service', 'grpc'],
      ['Node.js API', 'nodejs'],
      ['FastAPI Backend', 'fastapi'],
      ['Next.js Frontend', 'nextjs'],
      ['React SPA', 'react'],
      ['Prometheus Metrics', 'prometheus'],
      ['Grafana Dashboard', 'grafana'],
      ['OpenTelemetry Collector', 'otel'],
      ['AI Agent', 'agent-bot'],
      ['Claude LLM', 'llm-spark'],
      ['OAuth2 / OIDC', 'oauth'],
      ['Stripe Billing', 'stripe'],
      ['GitHub Actions', 'github'],
    ];

    let hits = 0;
    const misses: string[] = [];
    for (const [query, expectedId] of cases) {
      const match = resolveIconForTech(query);
      if (match?.id === expectedId) {
        hits++;
      } else {
        misses.push(`${query} -> got ${match?.id ?? 'null'}, expected ${expectedId}`);
      }
    }

    const accuracy = hits / cases.length;
    expect(misses).toEqual([]);
    expect(accuracy).toBeGreaterThanOrEqual(0.95);
  });

  it('returns null for empty or unrelated strings', () => {
    expect(resolveIconForTech('')).toBeNull();
    expect(resolveIconForTech('   ')).toBeNull();
    expect(resolveIconForTech('zxqjv blorb widget 999')).toBeNull();
  });

  it('supports searchIcons with query and category filtering', () => {
    const awsIcons = searchIcons('', 'aws');
    expect(awsIcons.length).toBe(15);
    expect(awsIcons.every((i) => i.category === 'aws')).toBe(true);

    const dbResults = searchIcons('postgres', 'database');
    expect(dbResults[0]?.id).toBe('postgres');

    const cloudResults = searchIcons('cloud');
    expect(cloudResults.length).toBeGreaterThan(3);
  });
});

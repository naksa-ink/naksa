/**
 * Zero-dependency 24x24 architectural vector glyph resolver & semantic zone palette inference
 * built directly into @naksa/engine so every diagram renders crisp technology badges out-of-the-box.
 */

interface TechGlyphRule {
  pattern: RegExp;
  svg: string;
}

const TECH_GLYPH_RULES: TechGlyphRule[] = [
  {
    // Cloudflare / WAF / Shield / Firewall / Zero-Trust
    pattern: /\b(cloudflare|waf|ddos|firewall|shield|zero[- ]?trust|armor)\b/i,
    svg: '<path d="M12 2.8 4.8 6v5.4c0 5 3.1 8.8 7.2 9.8 4.1-1 7.2-4.8 7.2-9.8V6L12 2.8z"/><path d="m9.2 12.1 2 2 3.8-4"/>',
  },
  {
    // Auth / OIDC / OAuth / Passkey / IAM / KMS
    pattern: /\b(auth|oauth|oidc|saml|jwt|pkce|passkey|iam|kms|sso|okta|clerk)\b/i,
    svg: '<rect x="5" y="11" width="14" height="9.5" rx="2.2"/><path d="M8 11V7.8a4 4 0 0 1 8 0V11"/><circle cx="12" cy="15.8" r="1.3"/>',
  },
  {
    // API Gateway / Envoy / Ingress / Load Balancer / Proxy
    pattern: /\b(envoy|gateway|ingress|nginx|traefik|haproxy|router|proxy|alb)\b/i,
    svg: '<circle cx="6" cy="12" r="2.2"/><circle cx="18" cy="6.5" r="2"/><circle cx="18" cy="12" r="2"/><circle cx="18" cy="17.5" r="2"/><path d="M8.2 11.2 16 7.2M8.2 12H16M8.2 12.8l7.8 4"/>',
  },
  {
    // Kafka / Event Bus / Stream / Pulsar / NATS / PubSub
    pattern: /\b(kafka|event\s*bus|event\s*mesh|pubsub|pulsar|nats|kinesis|redpanda|stream)\b/i,
    svg: '<circle cx="12" cy="12" r="2.4"/><circle cx="6" cy="6.5" r="1.8"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="18" cy="6.5" r="1.8"/><circle cx="18" cy="17.5" r="1.8"/><path d="m7.5 7.7 2.8 2.6M7.5 16.3l2.8-2.6M16.5 7.7l-2.8 2.6M16.5 16.3l-2.8-2.6"/>',
  },
  {
    // Dead-Letter Queue / RabbitMQ / SQS / Queue
    pattern: /\b(dlq|dead[- ]?letter|queue|sqs|rabbitmq|bullmq|celery)\b/i,
    svg: '<rect x="3.5" y="6.5" width="17" height="11" rx="2.5"/><line x1="8.5" y1="6.5" x2="8.5" y2="17.5"/><line x1="14" y1="6.5" x2="14" y2="17.5"/><path d="m16.5 10.2 1.8 1.8-1.8 1.8"/>',
  },
  {
    // Redis / Memcached / In-Memory Cache
    pattern: /\b(redis|valkey|memcached|dragonfly|cache|rate\s*limit)\b/i,
    svg: '<polygon points="12 3.5 20 8 12 12.5 4 8"/><path d="m4 12 8 4.5 8-4.5M4 16l8 4.5 8-4.5"/>',
  },
  {
    // ClickHouse / Columnar OLAP / BigQuery / Snowflake / Analytics
    pattern: /\b(clickhouse|olap|columnar|bigquery|snowflake|duckdb|analytics|warehouse)\b/i,
    svg: '<rect x="4" y="4" width="3" height="16" rx="1"/><rect x="9.5" y="4" width="3" height="16" rx="1"/><rect x="15" y="4" width="3" height="11" rx="1"/><rect x="15" y="17.2" width="3" height="2.8" rx="0.9"/>',
  },
  {
    // S3 / Object Vault / Blob Storage / GCS / R2
    pattern: /\b(s3|object\s*vault|bucket|blob|r2|gcs|minio|archive)\b/i,
    svg: '<path d="M5 7.5 12 4l7 3.5v9L12 20l-7-3.5v-9z"/><path d="m5 7.5 7 3.5 7-3.5M12 11v9"/>',
  },
  {
    // PostgreSQL / SQL / Database / Replica / Ledger DB
    pattern: /\b(postgres|postgresql|mysql|sqlite|cockroach|spanner|sql|primary\s*db|replica|ledger\s*db)\b/i,
    svg: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6"/><path d="M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/>',
  },
  {
    // OpenTelemetry / Grafana / Prometheus / Traces / Observability
    pattern: /\b(otel|opentelemetry|grafana|prometheus|datadog|sentry|trace|telemetry|observability)\b/i,
    svg: '<path d="M3.5 12h3.2l2.1-5.2 3.4 10.4 2.4-6.4 1.8 1.2h4.1"/><circle cx="19.5" cy="12" r="1.4"/>',
  },
  {
    // AI / ML / Fraud Scoring / ONNX / LLM / PyTorch
    pattern: /\b(ml|onnx|fraud|ai|llm|neural|embedding|inference|model|scoring)\b/i,
    svg: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.2 2.2M15.8 15.8 18 18M18 6l-2.2 2.2M8.2 15.8 6 18"/>',
  },
  {
    // Payments / Stripe / UPI / Ledger / Checkout / Billing
    pattern: /\b(stripe|upi|acquirer|payment|ledger|checkout|billing|razorpay|journal)\b/i,
    svg: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.4"/><line x1="3.5" y1="10" x2="20.5" y2="10"/><line x1="7" y1="14.5" x2="11.5" y2="14.5"/>',
  },
  {
    // PDF / PAdES / Invoice / Signer / Document
    pattern: /\b(pdf|pades|invoice|signer|document|contract)\b/i,
    svg: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14.5 3.5V8H19"/><path d="M9 13h6M9 16.5h4"/>',
  },
  {
    // Temporal / Saga / Orchestrator / Workflow
    pattern: /\b(temporal|saga|orchestrator|workflow|step\s*functions|cadence)\b/i,
    svg: '<circle cx="6.5" cy="7" r="2.2"/><circle cx="17.5" cy="7" r="2.2"/><circle cx="12" cy="17" r="2.2"/><path d="M8.7 7h6.6M7.7 9l3.1 6M16.3 9l-3.1 6"/>',
  },
  {
    // Search / Tantivy / Elasticsearch / Meilisearch
    pattern: /\b(search|tantivy|elastic|opensearch|algolia|indexer)\b/i,
    svg: '<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15.2 15.2 4.6 4.6"/>',
  },
  {
    // Mobile Apps / iOS / Android
    pattern: /\b(mobile|ios|android|iphone|ipad)\b/i,
    svg: '<rect x="6.5" y="3" width="11" height="18" rx="2.4"/><line x1="10.5" y1="17.8" x2="13.5" y2="17.8"/>',
  },
  {
    // Web / Browser / React / Next.js / Storefront
    pattern: /\b(web|storefront|react|next\.?js|browser|frontend|spa|vite)\b/i,
    svg: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.4"/><line x1="3.5" y1="9" x2="20.5" y2="9"/><circle cx="6.5" cy="6.8" r="0.8"/><circle cx="9" cy="6.8" r="0.8"/>',
  },
  {
    // Webhook / Partner API / External Integration
    pattern: /\b(webhook|partner|b2b|callback|external)\b/i,
    svg: '<path d="M10 14a3.5 3.5 0 0 1 0-5l2-2a3.5 3.5 0 0 1 5 5l-1 1"/><path d="M14 10a3.5 3.5 0 0 1 0 5l-2 2a3.5 3.5 0 0 1-5-5l1-1"/>',
  },
  {
    // Email / Push Notifier / Messaging
    pattern: /\b(email|push|notifier|notification|sms|twilio)\b/i,
    svg: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path d="m4.5 7 7.5 5.5L19.5 7"/>',
  },
  {
    // Rust / Go / Python / Node / TypeScript microservice fallback
    pattern: /\b(rust|golang|\bgo\b|python|fastapi|node|typescript|service|worker|api)\b/i,
    svg: '<polygon points="12 3.5 19.5 7.8 19.5 16.2 12 20.5 4.5 16.2 4.5 7.8"/><circle cx="12" cy="12" r="2.6"/>',
  },
];

export function resolveBuiltInTechGlyph(
  label: string,
  subtitle?: string,
  shape?: string,
): string | undefined {
  if (
    shape === 'frame' ||
    shape === 'swimlane' ||
    shape === 'decision' ||
    shape === 'c4_person' ||
    shape === 'text' ||
    shape === 'circle_event'
  ) {
    return undefined;
  }
  const combined = `${label} ${subtitle ?? ''}`;
  for (const rule of TECH_GLYPH_RULES) {
    if (rule.pattern.test(combined)) {
      return rule.svg;
    }
  }
  return undefined;
}

const ZONE_COLOR_CYCLE = ['indigo', 'blue', 'rose', 'violet', 'emerald', 'amber', 'teal'] as const;

export function inferBoundarySemanticColor(
  label: string,
  subtitle?: string,
  index = 0,
): string {
  const text = `${label} ${subtitle ?? ''}`;
  if (/\b(pci|payment|risk|fraud|security|iam|vault|secret)\b/i.test(text)) {
    return 'rose';
  }
  if (/\b(edge|dmz|ingress|identity|gateway|cdn|public)\b/i.test(text)) {
    return 'indigo';
  }
  if (/\b(event|kafka|async|stream|queue|worker|mesh)\b/i.test(text)) {
    return 'violet';
  }
  if (/\b(data|stateful|db|database|storage|warehouse|replica|observability)\b/i.test(text)) {
    return 'emerald';
  }
  if (/\b(telemetry|otel|monitoring|logging|audit)\b/i.test(text)) {
    return 'amber';
  }
  if (/\b(core|commerce|domain|compute|app|service)\b/i.test(text)) {
    return 'blue';
  }
  return ZONE_COLOR_CYCLE[index % ZONE_COLOR_CYCLE.length];
}

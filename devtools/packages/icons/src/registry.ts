export type IconCategory =
  | 'aws'
  | 'gcp'
  | 'azure'
  | 'k8s'
  | 'database'
  | 'messaging'
  | 'runtime'
  | 'networking'
  | 'security'
  | 'observability'
  | 'ai'
  | 'generic';

export interface IconDef {
  id: string;
  label: string;
  category: IconCategory;
  color: string;
  keywords: string[];
  /** Inner SVG primitives designed for a 24x24 viewBox */
  svgInner: string;
}

export const ICON_REGISTRY: readonly IconDef[] = [
  // =========================================================================
  // AWS (15)
  // =========================================================================
  {
    id: 'aws-lambda',
    label: 'AWS Lambda',
    category: 'aws',
    color: '#FF9900',
    keywords: ['aws lambda', 'lambda', 'serverless', 'faas', 'amazon lambda', 'function'],
    svgInner:
      '<rect x="3" y="3" width="18" height="18" rx="3" /><path d="M8 7h2.5l5.5 10" /><path d="M11.5 12.5L8 17" />',
  },
  {
    id: 'aws-s3',
    label: 'Amazon S3',
    category: 'aws',
    color: '#569A31',
    keywords: ['amazon s3', 'aws s3', 's3', 'simple storage service', 'object storage aws'],
    svgInner:
      '<ellipse cx="12" cy="6.5" rx="7" ry="2.5" /><path d="M5 6.5l1.5 11.5c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5L19 6.5" /><path d="M5.6 11.5c1.6 1.2 4 1.8 6.4 1.8s4.8-.6 6.4-1.8" />',
  },
  {
    id: 'aws-rds',
    label: 'Amazon RDS',
    category: 'aws',
    color: '#3B48CC',
    keywords: ['amazon rds', 'aws rds', 'rds', 'relational database service', 'aurora'],
    svgInner:
      '<ellipse cx="12" cy="6" rx="6.5" ry="2.5" /><path d="M5.5 6v12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5V6" /><path d="M5.5 12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5" /><path d="M3 10l2 2-2 2M21 10l-2 2 2 2" />',
  },
  {
    id: 'aws-ecs',
    label: 'Amazon ECS',
    category: 'aws',
    color: '#FF9900',
    keywords: ['amazon ecs', 'aws ecs', 'ecs', 'fargate', 'elastic container service'],
    svgInner:
      '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" /><rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />',
  },
  {
    id: 'aws-eks',
    label: 'Amazon EKS',
    category: 'aws',
    color: '#FF9900',
    keywords: ['amazon eks', 'aws eks', 'eks', 'elastic kubernetes service'],
    svgInner:
      '<polygon points="12,2.5 20,7 20,17 12,21.5 4,17 4,7" /><circle cx="12" cy="12" r="3" /><path d="M12 6v3M12 15v3M6.8 9l2.6 1.5M14.6 13.5l2.6 1.5M17.2 9l-2.6 1.5M9.4 13.5L6.8 15" />',
  },
  {
    id: 'aws-ec2',
    label: 'Amazon EC2',
    category: 'aws',
    color: '#FF9900',
    keywords: ['amazon ec2', 'aws ec2', 'ec2', 'elastic compute cloud', 'vm', 'instance'],
    svgInner:
      '<rect x="6" y="6" width="12" height="12" rx="2" /><rect x="9.5" y="9.5" width="5" height="5" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />',
  },
  {
    id: 'aws-sqs',
    label: 'Amazon SQS',
    category: 'aws',
    color: '#E7157B',
    keywords: ['amazon sqs', 'aws sqs', 'sqs', 'simple queue service', 'queue aws'],
    svgInner:
      '<rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10v4M11 10v4M15 10v4" /><path d="M17.5 12h2M18.5 10.5L20 12l-1.5 1.5" />',
  },
  {
    id: 'aws-sns',
    label: 'Amazon SNS',
    category: 'aws',
    color: '#E7157B',
    keywords: ['amazon sns', 'aws sns', 'sns', 'simple notification service', 'pubsub aws'],
    svgInner:
      '<circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2" /><circle cx="18" cy="12" r="2" /><circle cx="18" cy="18" r="2" /><path d="M8.5 11L16 7M8.5 12H16M8.5 13L16 17" />',
  },
  {
    id: 'aws-apigateway',
    label: 'API Gateway',
    category: 'aws',
    color: '#E7157B',
    keywords: ['aws api gateway', 'amazon api gateway', 'api gateway', 'apigateway', 'apigw'],
    svgInner:
      '<path d="M4 7v10M20 7v10M7 5l5-2 5 2v14l-5 2-5-2V5z" /><path d="M9.5 10l-1.5 2 1.5 2M14.5 10l1.5 2-1.5 2M12.5 9.5l-1 5" />',
  },
  {
    id: 'aws-cloudfront',
    label: 'Amazon CloudFront',
    category: 'aws',
    color: '#8C4FFF',
    keywords: ['amazon cloudfront', 'aws cloudfront', 'cloudfront', 'cdn aws', 'edge distribution'],
    svgInner:
      '<circle cx="12" cy="12" r="8.5" /><ellipse cx="12" cy="12" rx="3.8" ry="8.5" /><path d="M3.8 9.5h16.4M3.8 14.5h16.4" />',
  },
  {
    id: 'aws-dynamodb',
    label: 'Amazon DynamoDB',
    category: 'aws',
    color: '#3B48CC',
    keywords: ['amazon dynamodb', 'aws dynamodb', 'dynamodb', 'dynamo', 'nosql aws'],
    svgInner:
      '<ellipse cx="11" cy="6" rx="6" ry="2.2" /><path d="M5 6v12c0 1.2 2.7 2.2 6 2.2" /><path d="M5 12c0 1.2 2.7 2.2 6 2.2" /><path d="M17 6v5" /><path d="M16 11l-3 5h3.5l-1.5 5 5-6.5h-3.5L18 11z" />',
  },
  {
    id: 'aws-vpc',
    label: 'Amazon VPC',
    category: 'aws',
    color: '#8C4FFF',
    keywords: ['amazon vpc', 'aws vpc', 'vpc', 'virtual private cloud', 'subnet'],
    svgInner:
      '<path d="M6.5 18h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.6 8.5 3.8 3.8 0 0 0 6.5 18z" /><rect x="9.5" y="11" width="5" height="4" rx="0.8" /><path d="M10.5 11V9.8a1.5 1.5 0 0 1 3 0V11" />',
  },
  {
    id: 'aws-kms',
    label: 'AWS KMS',
    category: 'aws',
    color: '#DD344C',
    keywords: ['aws kms', 'kms', 'key management service', 'encryption key aws'],
    svgInner:
      '<circle cx="8.5" cy="12" r="3.5" /><path d="M12 12h9M17 12v3M20 12v2" /><circle cx="8.5" cy="12" r="1" />',
  },
  {
    id: 'aws-iam',
    label: 'AWS IAM',
    category: 'aws',
    color: '#DD344C',
    keywords: ['aws iam', 'iam', 'identity access management', 'role', 'policy'],
    svgInner:
      '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" /><circle cx="12" cy="10" r="2" /><path d="M8.8 15.5c.8-1.5 2-2.2 3.2-2.2s2.4.7 3.2 2.2" />',
  },
  {
    id: 'aws-eventbridge',
    label: 'Amazon EventBridge',
    category: 'aws',
    color: '#E7157B',
    keywords: ['amazon eventbridge', 'aws eventbridge', 'eventbridge', 'event bus', 'cloudwatch events'],
    svgInner:
      '<circle cx="12" cy="12" r="3" /><circle cx="5" cy="6" r="1.8" /><circle cx="5" cy="18" r="1.8" /><circle cx="19" cy="6" r="1.8" /><circle cx="19" cy="18" r="1.8" /><path d="M6.5 7.3L9.8 10M6.5 16.7L9.8 14M17.5 7.3L14.2 10M17.5 16.7L14.2 14" />',
  },

  // =========================================================================
  // GCP (11)
  // =========================================================================
  {
    id: 'gcp-cloudrun',
    label: 'Cloud Run',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp cloud run', 'google cloud run', 'cloud run', 'cloudrun', 'serverless container'],
    svgInner:
      '<polygon points="6,4 19,12 6,20 9.5,12" /><path d="M3 8l3 4-3 4" />',
  },
  {
    id: 'gcp-gcs',
    label: 'Cloud Storage',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp cloud storage', 'google cloud storage', 'gcs', 'cloud storage', 'gcp bucket'],
    svgInner:
      '<rect x="3.5" y="4.5" width="17" height="6" rx="1.5" /><rect x="3.5" y="13.5" width="17" height="6" rx="1.5" /><circle cx="16.5" cy="7.5" r="1" /><circle cx="16.5" cy="16.5" r="1" /><path d="M7 7.5h5M7 16.5h5" />',
  },
  {
    id: 'gcp-cloudsql',
    label: 'Cloud SQL',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp cloud sql', 'google cloud sql', 'cloud sql', 'cloudsql'],
    svgInner:
      '<ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" /><path d="M5 10.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /><path d="M5 15c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />',
  },
  {
    id: 'gcp-pubsub',
    label: 'Cloud Pub/Sub',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp pubsub', 'google pubsub', 'cloud pub/sub', 'pub/sub', 'pubsub'],
    svgInner:
      '<circle cx="12" cy="12" r="2.8" /><circle cx="12" cy="4.5" r="1.6" /><circle cx="5.5" cy="16" r="1.6" /><circle cx="18.5" cy="16" r="1.6" /><path d="M12 6.1v3.1M6.9 15.1l2.7-1.6M17.1 15.1l-2.7-1.6" />',
  },
  {
    id: 'gcp-gke',
    label: 'Google Kubernetes Engine',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp gke', 'google kubernetes engine', 'gke', 'kubernetes gcp'],
    svgInner:
      '<polygon points="12,3 19.8,7.5 19.8,16.5 12,21 4.2,16.5 4.2,7.5" /><polygon points="12,7.5 16,9.8 16,14.2 12,16.5 8,14.2 8,9.8" />',
  },
  {
    id: 'gcp-lb',
    label: 'Cloud Load Balancing',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp load balancer', 'cloud load balancing', 'gcp lb', 'load balancer', 'alb', 'nlb'],
    svgInner:
      '<rect x="9" y="3" width="6" height="4" rx="1" /><rect x="3" y="17" width="4.5" height="4" rx="1" /><rect x="9.75" y="17" width="4.5" height="4" rx="1" /><rect x="16.5" y="17" width="4.5" height="4" rx="1" /><path d="M12 7v5M5.25 17v-5h13.5v5M12 12v5" />',
  },
  {
    id: 'gcp-bigquery',
    label: 'BigQuery',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp bigquery', 'google bigquery', 'bigquery', 'bq', 'data warehouse gcp'],
    svgInner:
      '<circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L20.5 20.5" /><path d="M8 13v-2.5M10.5 13V8.5M13 13v-3.5" />',
  },
  {
    id: 'gcp-firestore',
    label: 'Cloud Firestore',
    category: 'gcp',
    color: '#FBBC04',
    keywords: ['gcp firestore', 'google firestore', 'firestore', 'firebase', 'datastore'],
    svgInner:
      '<path d="M5 7l7-3 7 3-7 3-7-3z" /><path d="M5 12l7 3 7-3" /><path d="M5 17l7 3 7-3" />',
  },
  {
    id: 'gcp-kms',
    label: 'Cloud KMS',
    category: 'gcp',
    color: '#EA4335',
    keywords: ['gcp kms', 'cloud kms', 'google kms', 'secret manager'],
    svgInner:
      '<rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="10" cy="12" r="2.5" /><path d="M12.5 12H17M15.5 12v2" />',
  },
  {
    id: 'gcp-vpc',
    label: 'GCP VPC',
    category: 'gcp',
    color: '#34A853',
    keywords: ['gcp vpc', 'google vpc', 'cloud vpc', 'vpc network'],
    svgInner:
      '<rect x="3" y="4" width="18" height="16" rx="2.5" stroke-dasharray="3 2" /><circle cx="8" cy="12" r="2" /><circle cx="16" cy="12" r="2" /><path d="M10 12h4" />',
  },
  {
    id: 'gcp-vertexai',
    label: 'Vertex AI',
    category: 'gcp',
    color: '#4285F4',
    keywords: ['gcp vertex ai', 'google vertex ai', 'vertex ai', 'vertexai', 'gemini', 'ml platform'],
    svgInner:
      '<polygon points="12,3 20,8 20,16 12,21 4,16 4,8" /><circle cx="12" cy="12" r="2.2" /><path d="M12 3v6.8M4 8l6 2.8M20 8l-6 2.8M12 14.2V21" />',
  },

  // =========================================================================
  // Azure (8)
  // =========================================================================
  {
    id: 'azure-functions',
    label: 'Azure Functions',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure functions', 'azure function', 'serverless azure'],
    svgInner:
      '<path d="M13 3L6 13h5l-1 8 8-10h-5l0-8z" /><path d="M4 9l-2 3 2 3M20 9l2 3-2 3" />',
  },
  {
    id: 'azure-aks',
    label: 'Azure AKS',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure aks', 'aks', 'azure kubernetes service'],
    svgInner:
      '<polygon points="12,3 19.5,7.2 19.5,16.8 12,21 4.5,16.8 4.5,7.2" /><path d="M8.5 12h7M12 8.5v7" />',
  },
  {
    id: 'azure-cosmos',
    label: 'Azure Cosmos DB',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure cosmos', 'cosmos db', 'cosmosdb', 'nosql azure'],
    svgInner:
      '<circle cx="12" cy="12" r="4.5" /><ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-25 12 12)" /><circle cx="18" cy="7.5" r="1.2" />',
  },
  {
    id: 'azure-sql',
    label: 'Azure SQL',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure sql', 'sql server', 'mssql', 'azure database'],
    svgInner:
      '<ellipse cx="12" cy="6" rx="6.5" ry="2.5" /><path d="M5.5 6v12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5V6" /><path d="M9 12.5h6M9 15.5h4" />',
  },
  {
    id: 'azure-blob',
    label: 'Azure Blob Storage',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure blob', 'blob storage', 'azure storage'],
    svgInner:
      '<rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17" /><rect x="6.5" y="12" width="4" height="4.5" rx="0.6" /><rect x="13.5" y="12" width="4" height="4.5" rx="0.6" />',
  },
  {
    id: 'azure-servicebus',
    label: 'Azure Service Bus',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure service bus', 'service bus', 'servicebus', 'azure queue'],
    svgInner:
      '<path d="M4 6h16M4 18h16" /><rect x="6" y="9.5" width="12" height="5" rx="1" /><path d="M9.5 12h5" />',
  },
  {
    id: 'azure-frontdoor',
    label: 'Azure Front Door',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure front door', 'front door', 'frontdoor', 'azure cdn'],
    svgInner:
      '<path d="M6 19V7a6 6 0 0 1 12 0v12" /><path d="M3 19h18" /><circle cx="14.5" cy="13" r="1" />',
  },
  {
    id: 'azure-entra',
    label: 'Microsoft Entra ID',
    category: 'azure',
    color: '#0078D4',
    keywords: ['azure entra', 'entra id', 'azure ad', 'active directory', 'microsoft entra'],
    svgInner:
      '<polygon points="12,3 20,16 12,21 4,16" /><path d="M12 3v18M4 16l8-4 8 4" />',
  },

  // =========================================================================
  // K8s & Infra (7)
  // =========================================================================
  {
    id: 'k8s-cluster',
    label: 'Kubernetes Cluster',
    category: 'k8s',
    color: '#326CE5',
    keywords: ['kubernetes', 'k8s', 'k8s cluster', 'kubernetes cluster', 'cluster'],
    svgInner:
      '<polygon points="12,2.5 19.5,6.5 21,14.5 15.5,20.5 8.5,20.5 3,14.5 4.5,6.5" /><circle cx="12" cy="12" r="3.2" /><path d="M12 5.5v3.3M12 15.2v3.3M6.2 9.2l3 1.5M14.8 13.3l3 1.5M17.8 9.2l-3 1.5M9.2 13.3l-3 1.5" />',
  },
  {
    id: 'k8s-pod',
    label: 'Kubernetes Pod',
    category: 'k8s',
    color: '#326CE5',
    keywords: ['kubernetes pod', 'k8s pod', 'pod', 'workload'],
    svgInner:
      '<path d="M12 3l7.5 4.3v8.4L12 20l-7.5-4.3V7.3L12 3z" /><circle cx="12" cy="11.5" r="3" />',
  },
  {
    id: 'k8s-service',
    label: 'Kubernetes Service',
    category: 'k8s',
    color: '#326CE5',
    keywords: ['kubernetes service', 'k8s service', 'k8s svc', 'clusterip'],
    svgInner:
      '<circle cx="12" cy="6" r="2.5" /><circle cx="6" cy="17.5" r="2.5" /><circle cx="18" cy="17.5" r="2.5" /><path d="M10.5 8.2L7.3 15.2M13.5 8.2l3.2 7M8.5 17.5h7" />',
  },
  {
    id: 'k8s-ingress',
    label: 'Kubernetes Ingress',
    category: 'k8s',
    color: '#326CE5',
    keywords: ['kubernetes ingress', 'k8s ingress', 'ingress', 'ingress controller'],
    svgInner:
      '<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 12h9M9 9l3 3-3 3M15 8h3M15 12h3M15 16h3" />',
  },
  {
    id: 'docker',
    label: 'Docker',
    category: 'k8s',
    color: '#2496ED',
    keywords: ['docker', 'container', 'dockerfile', 'docker compose', 'oci'],
    svgInner:
      '<rect x="5" y="10" width="3" height="3" /><rect x="9" y="10" width="3" height="3" /><rect x="13" y="10" width="3" height="3" /><rect x="9" y="6.5" width="3" height="3" /><path d="M3 13.5h16.5c-.5 3.5-3.2 6-7.5 6-4.8 0-8.2-2.2-9-6z" />',
  },
  {
    id: 'terraform',
    label: 'Terraform',
    category: 'k8s',
    color: '#7B42BC',
    keywords: ['terraform', 'opentofu', 'iac', 'infrastructure as code', 'hcl'],
    svgInner:
      '<polygon points="4,4 9.5,7.2 9.5,13.5 4,10.3" /><polygon points="10.5,7.8 16,11 16,17.3 10.5,14.1" /><polygon points="10.5,15.2 16,18.4 16,21.5 10.5,18.3" /><polygon points="17,11 21,8.7 21,15 17,17.3" />',
  },
  {
    id: 'helm',
    label: 'Helm',
    category: 'k8s',
    color: '#0F1689',
    keywords: ['helm', 'helm chart', 'k8s package'],
    svgInner:
      '<circle cx="12" cy="12" r="5.5" /><circle cx="12" cy="12" r="2" /><path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21M5.6 5.6l2.5 2.5M15.9 15.9l2.5 2.5M18.4 5.6l-2.5 2.5M8.1 15.9l-2.5 2.5" />',
  },

  // =========================================================================
  // Networking (3)
  // =========================================================================
  {
    id: 'nginx',
    label: 'NGINX',
    category: 'networking',
    color: '#009639',
    keywords: ['nginx', 'reverse proxy', 'web server', 'openresty'],
    svgInner:
      '<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" /><path d="M9 15.5V8.5l6 7V8.5" />',
  },
  {
    id: 'envoy',
    label: 'Envoy Proxy',
    category: 'networking',
    color: '#AC6199',
    keywords: ['envoy', 'envoy proxy', 'service mesh', 'istio', 'proxy'],
    svgInner:
      '<polygon points="12,3 20,12 12,21 4,12" /><path d="M9 9.5h6M9 12h5M9 14.5h6" />',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare',
    category: 'networking',
    color: '#F38020',
    keywords: ['cloudflare', 'cloudflare workers', 'cdn', 'waf cloudflare', 'edge'],
    svgInner:
      '<path d="M6.5 17.5h11.5a3.5 3.5 0 0 0 .5-6.96A5.2 5.2 0 0 0 8.2 9.4 3.6 3.6 0 0 0 6.5 17.5z" /><path d="M14 14l4-2-4-2" />',
  },

  // =========================================================================
  // Databases & Storage (10)
  // =========================================================================
  {
    id: 'postgres',
    label: 'PostgreSQL',
    category: 'database',
    color: '#336791',
    keywords: ['postgres', 'postgresql', 'psql', 'pg', 'supabase', 'neon', 'cockroachdb'],
    svgInner:
      '<ellipse cx="12" cy="6" rx="7" ry="2.6" /><path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6" /><path d="M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" /><path d="M10 15.5v3M14 15.5v3" />',
  },
  {
    id: 'mysql',
    label: 'MySQL',
    category: 'database',
    color: '#00758F',
    keywords: ['mysql', 'mariadb', 'planetscale', 'innodb'],
    svgInner:
      '<ellipse cx="12" cy="6" rx="7" ry="2.6" /><path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6" /><path d="M8.5 13.5l2-3 1.5 2 1.5-2 2 3" />',
  },
  {
    id: 'sqlite',
    label: 'SQLite',
    category: 'database',
    color: '#003B57',
    keywords: ['sqlite', 'sqlite3', 'libsql', 'turso', 'd1', 'embedded db'],
    svgInner:
      '<rect x="5" y="4" width="14" height="16" rx="2.5" /><path d="M5 9h14M5 14h14M10 9v11" />',
  },
  {
    id: 'redis',
    label: 'Redis',
    category: 'database',
    color: '#DC382D',
    keywords: ['redis', 'valkey', 'cache', 'elasticache', 'upstash', 'in-memory', 'memcached'],
    svgInner:
      '<polygon points="12,4 20,8 12,12 4,8" /><path d="M4 12l8 4 8-4" /><path d="M4 16l8 4 8-4" />',
  },
  {
    id: 'mongodb',
    label: 'MongoDB',
    category: 'database',
    color: '#47A248',
    keywords: ['mongodb', 'mongo', 'document db', 'documentdb', 'atlas'],
    svgInner:
      '<path d="M12 3c3.5 3.2 5.5 6.8 5.5 10.2 0 3.3-2.3 5.8-5.5 7.3-3.2-1.5-5.5-4-5.5-7.3C6.5 9.8 8.5 6.2 12 3z" /><path d="M12 7v14" />',
  },
  {
    id: 'elasticsearch',
    label: 'Elasticsearch',
    category: 'database',
    color: '#005571',
    keywords: ['elasticsearch', 'elastic', 'opensearch', 'search engine', 'full-text search', 'algolia'],
    svgInner:
      '<circle cx="11" cy="11" r="6.5" /><path d="M15.8 15.8L20.5 20.5" /><path d="M7.5 9h7M7.5 12.5h5" />',
  },
  {
    id: 'clickhouse',
    label: 'ClickHouse',
    category: 'database',
    color: '#FFCC01',
    keywords: ['clickhouse', 'olap', 'analytics db', 'columnar'],
    svgInner:
      '<path d="M5 5v14M8.5 5v14M12 5v14M15.5 5v14M19 9v6" />',
  },
  {
    id: 'snowflake',
    label: 'Snowflake',
    category: 'database',
    color: '#29B5E8',
    keywords: ['snowflake', 'data warehouse', 'dwh', 'databricks', 'redshift'],
    svgInner:
      '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" /><path d="M10 5l2 2 2-2M10 19l2-2 2 2M5 10l2-1-1-2M19 14l-2 1 1 2" />',
  },
  {
    id: 's3-bucket',
    label: 'Object Storage Bucket',
    category: 'database',
    color: '#10B981',
    keywords: ['s3 bucket', 'bucket', 'object storage', 'minio', 'r2', 'blob'],
    svgInner:
      '<ellipse cx="12" cy="7" rx="7" ry="2.5" /><path d="M5 7l1.2 10.5c0 1.4 2.6 2.5 5.8 2.5s5.8-1.1 5.8-2.5L19 7" /><path d="M8.5 4.5a3.5 3.5 0 0 1 7 0" />',
  },
  {
    id: 'vector-db',
    label: 'Vector Database',
    category: 'database',
    color: '#8B5CF6',
    keywords: ['vector db', 'vector database', 'pinecone', 'qdrant', 'weaviate', 'pgvector', 'milvus', 'chroma', 'embeddings'],
    svgInner:
      '<ellipse cx="12" cy="5.5" rx="6.5" ry="2.2" /><path d="M5.5 5.5v13c0 1.2 2.9 2.2 6.5 2.2s6.5-1 6.5-2.2v-13" /><circle cx="9.5" cy="12" r="1" /><circle cx="14.5" cy="11" r="1" /><circle cx="12" cy="15.5" r="1" /><path d="M9.5 12l5-1-2.5 4.5z" />',
  },

  // =========================================================================
  // Messaging & APIs (8)
  // =========================================================================
  {
    id: 'kafka',
    label: 'Apache Kafka',
    category: 'messaging',
    color: '#0EA5E9',
    keywords: ['kafka', 'apache kafka', 'confluent', 'redpanda', 'event streaming', 'stream', 'topic', 'flink', 'debezium', 'cdc', 'outbox'],
    svgInner:
      '<circle cx="9" cy="12" r="2.5" /><circle cx="9" cy="5" r="1.8" /><circle cx="9" cy="19" r="1.8" /><circle cx="17" cy="8" r="1.8" /><circle cx="17" cy="16" r="1.8" /><path d="M9 6.8v2.7M9 14.5v2.7M11.2 10.8l4.1-2M11.2 13.2l4.1 2" />',
  },
  {
    id: 'rabbitmq',
    label: 'RabbitMQ',
    category: 'messaging',
    color: '#FF6600',
    keywords: ['rabbitmq', 'rabbit', 'amqp', 'message broker', 'celery'],
    svgInner:
      '<path d="M5 5v14h14v-8h-5V5h-2.5v6H9V5H5z" /><rect x="13" y="13.5" width="3" height="2.5" rx="0.5" />',
  },
  {
    id: 'nats',
    label: 'NATS',
    category: 'messaging',
    color: '#27AAE1',
    keywords: ['nats', 'nats jetstream', 'jetstream', 'messaging'],
    svgInner:
      '<rect x="3.5" y="4.5" width="17" height="12.5" rx="2" /><path d="M8 17l-2.5 3.5V17" /><path d="M8.5 13.5v-5l7 5v-5" />',
  },
  {
    id: 'graphql',
    label: 'GraphQL',
    category: 'messaging',
    color: '#E10098',
    keywords: ['graphql', 'gql', 'apollo', 'hasura', 'graphql relay'],
    svgInner:
      '<polygon points="12,3 19.8,7.5 19.8,16.5 12,21 4.2,16.5 4.2,7.5" /><polygon points="12,3 19.8,16.5 4.2,16.5" /><circle cx="12" cy="3" r="1.2" /><circle cx="19.8" cy="16.5" r="1.2" /><circle cx="4.2" cy="16.5" r="1.2" />',
  },
  {
    id: 'grpc',
    label: 'gRPC',
    category: 'messaging',
    color: '#244C5A',
    keywords: ['grpc', 'protobuf', 'protocol buffers', 'rpc', 'trpc'],
    svgInner:
      '<path d="M4 9h14M14 5l4 4-4 4" /><path d="M20 15H6M10 11l-4 4 4 4" />',
  },
  {
    id: 'rest-api',
    label: 'REST API',
    category: 'messaging',
    color: '#2563EB',
    keywords: ['rest api', 'rest', 'http api', 'openapi', 'swagger', 'json api', 'api'],
    svgInner:
      '<path d="M8 6C6.5 6 6 6.8 6 8v2.5C6 11.4 5.2 12 4 12c1.2 0 2 .6 2 1.5V16c0 1.2.5 2 2 2" /><path d="M16 6c1.5 0 2 .8 2 2v2.5c0 .9.8 1.5 2 1.5-1.2 0-2 .6-2 1.5V16c0 1.2-.5 2-2 2" /><circle cx="10" cy="12" r="0.8" /><circle cx="14" cy="12" r="0.8" />',
  },
  {
    id: 'websocket',
    label: 'WebSocket',
    category: 'messaging',
    color: '#0EA5E9',
    keywords: ['websocket', 'websockets', 'ws', 'wss', 'socket.io', 'realtime', 'sse'],
    svgInner:
      '<path d="M7 8l-4 4 4 4M17 8l4 4-4 4" /><path d="M8 12h8" /><circle cx="12" cy="12" r="1.5" />',
  },
  {
    id: 'webhook',
    label: 'Webhook',
    category: 'messaging',
    color: '#6366F1',
    keywords: ['webhook', 'webhooks', 'callback', 'http hook'],
    svgInner:
      '<circle cx="12" cy="6" r="2.2" /><circle cx="6.5" cy="16.5" r="2.2" /><circle cx="17.5" cy="16.5" r="2.2" /><path d="M10.8 7.9L7.6 14.5M14.2 16.5H8.7M13.2 7.9l3.2 6.6" />',
  },

  // =========================================================================
  // Runtimes & Apps (12)
  // =========================================================================
  {
    id: 'nodejs',
    label: 'Node.js',
    category: 'runtime',
    color: '#339933',
    keywords: ['nodejs', 'node.js', 'node', 'express', 'nestjs', 'fastify', 'typescript', 'javascript', 'bun', 'deno'],
    svgInner:
      '<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" /><path d="M9.5 15V9l5 6V9" />',
  },
  {
    id: 'python',
    label: 'Python',
    category: 'runtime',
    color: '#3776AB',
    keywords: ['python', 'django', 'flask', 'pytorch', 'pandas', 'py'],
    svgInner:
      '<path d="M12 4H9a2.5 2.5 0 0 0-2.5 2.5V9h6v1.5H6.5A2.5 2.5 0 0 0 4 13v2a2.5 2.5 0 0 0 2.5 2.5H8" /><path d="M12 20h3a2.5 2.5 0 0 0 2.5-2.5V15h-6v-1.5h6A2.5 2.5 0 0 0 20 11V9a2.5 2.5 0 0 0-2.5-2.5H16" /><circle cx="9.2" cy="6.5" r="0.7" /><circle cx="14.8" cy="17.5" r="0.7" />',
  },
  {
    id: 'fastapi',
    label: 'FastAPI',
    category: 'runtime',
    color: '#009688',
    keywords: ['fastapi', 'fast api', 'uvicorn', 'starlette', 'pydantic'],
    svgInner:
      '<circle cx="12" cy="12" r="9" /><path d="M13 6.5L8.5 13h3.5l-1 4.5 4.5-6.5H12l1-4.5z" />',
  },
  {
    id: 'go',
    label: 'Go',
    category: 'runtime',
    color: '#00ADD8',
    keywords: ['go', 'golang', 'gin', 'fiber', 'echo'],
    svgInner:
      '<path d="M3 9h3.5M2.5 12h3M3.5 15h3" /><path d="M12.5 8.5A3.5 3.5 0 1 0 13 15h-2.5v-2.5H14" /><circle cx="18" cy="12" r="3" />',
  },
  {
    id: 'rust',
    label: 'Rust',
    category: 'runtime',
    color: '#CE422B',
    keywords: ['rust', 'rustlang', 'cargo', 'actix', 'axum', 'tokio'],
    svgInner:
      '<circle cx="12" cy="12" r="7" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" /><path d="M9.5 15V9h3.2a1.8 1.8 0 0 1 0 3.6H9.5M12.5 12.6L14.8 15" />',
  },
  {
    id: 'java',
    label: 'Java',
    category: 'runtime',
    color: '#ED8B00',
    keywords: ['java', 'jvm', 'spring', 'spring boot', 'springboot', 'kotlin', 'scala'],
    svgInner:
      '<path d="M6 10h10v5a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4v-5z" /><path d="M16 11h2a2 2 0 0 1 0 4h-2" /><path d="M9 7c0-1 .8-1.5.8-2.5M13 7c0-1 .8-1.5.8-2.5" /><path d="M5 21h12" />',
  },
  {
    id: 'react',
    label: 'React',
    category: 'runtime',
    color: '#61DAFB',
    keywords: ['react', 'reactjs', 'react.js', 'react native', 'vite', 'frontend', 'spa'],
    svgInner:
      '<circle cx="12" cy="12" r="1.8" /><ellipse cx="12" cy="12" rx="9" ry="3.6" /><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)" />',
  },
  {
    id: 'nextjs',
    label: 'Next.js',
    category: 'runtime',
    color: '#111827',
    keywords: ['nextjs', 'next.js', 'next', 'vercel', 'ssr'],
    svgInner:
      '<circle cx="12" cy="12" r="9" /><path d="M8.5 16V8l8.5 10.5M15.5 8v5.5" />',
  },
  {
    id: 'mobile-app',
    label: 'Mobile App',
    category: 'runtime',
    color: '#6366F1',
    keywords: ['mobile app', 'mobile', 'ios', 'android', 'iphone', 'flutter', 'swift'],
    svgInner:
      '<rect x="7" y="2.5" width="10" height="19" rx="2.2" /><path d="M10.5 5.5h3M11.5 18.5h1" />',
  },
  {
    id: 'desktop-app',
    label: 'Desktop App',
    category: 'runtime',
    color: '#475569',
    keywords: ['desktop app', 'desktop', 'electron', 'tauri', 'macos', 'windows', 'workstation'],
    svgInner:
      '<rect x="3" y="4" width="18" height="12.5" rx="2" /><path d="M8.5 20h7M12 16.5V20" />',
  },
  {
    id: 'browser',
    label: 'Web Browser',
    category: 'runtime',
    color: '#3B82F6',
    keywords: ['browser', 'web browser', 'web app', 'webapp', 'chrome', 'client', 'web client'],
    svgInner:
      '<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 8.5h18" /><circle cx="6" cy="6.25" r="0.6" /><circle cx="8.5" cy="6.25" r="0.6" /><circle cx="11" cy="6.25" r="0.6" />',
  },
  {
    id: 'cli',
    label: 'CLI / Terminal',
    category: 'runtime',
    color: '#1E293B',
    keywords: ['cli', 'terminal', 'shell', 'bash', 'command line', 'console', 'sdk'],
    svgInner:
      '<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 10l3 2.5L7 15M12 15h5" />',
  },

  // =========================================================================
  // Security (3)
  // =========================================================================
  {
    id: 'auth-lock',
    label: 'Auth / Security',
    category: 'security',
    color: '#DC2626',
    keywords: ['auth', 'authentication', 'authorization', 'jwt', 'lock', 'security', 'vault', 'secrets'],
    svgInner:
      '<rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /><circle cx="12" cy="15.2" r="1.2" /><path d="M12 16.4v1.6" />',
  },
  {
    id: 'oauth',
    label: 'OAuth / OIDC',
    category: 'security',
    color: '#EA580C',
    keywords: ['oauth', 'oauth2', 'oidc', 'sso', 'auth0', 'okta', 'keycloak', 'clerk', 'cognito'],
    svgInner:
      '<circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /><path d="M12 3.5v4.5M12 16v4.5M3.5 12H8M16 12h4.5" />',
  },
  {
    id: 'firewall',
    label: 'Firewall / WAF',
    category: 'security',
    color: '#B91C1C',
    keywords: ['firewall', 'waf', 'security group', 'ddos', 'shield', 'ids'],
    svgInner:
      '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.4-7.5 10-4.3-1.6-7.5-5.4-7.5-10V6L12 3z" /><path d="M7 10h10M7 13.5h10M12 10v3.5" />',
  },

  // =========================================================================
  // Observability (3)
  // =========================================================================
  {
    id: 'prometheus',
    label: 'Prometheus',
    category: 'observability',
    color: '#E6522C',
    keywords: ['prometheus', 'metrics', 'alertmanager', 'monitoring', 'datadog'],
    svgInner:
      '<circle cx="12" cy="11" r="7" /><path d="M9 14c0-2 1.5-3.5 3-5.5 1.5 2 3 3.5 3 5.5" /><path d="M8 20h8M10 18h4" />',
  },
  {
    id: 'grafana',
    label: 'Grafana',
    category: 'observability',
    color: '#F46800',
    keywords: ['grafana', 'dashboard', 'loki', 'tempo', 'kibana', 'charts'],
    svgInner:
      '<rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M7 15l3-4 3 2.5 4-5.5" /><circle cx="17" cy="8" r="1" />',
  },
  {
    id: 'otel',
    label: 'OpenTelemetry',
    category: 'observability',
    color: '#4F46E5',
    keywords: ['otel', 'opentelemetry', 'tracing', 'jaeger', 'zipkin', 'telemetry', 'observability', 'logging'],
    svgInner:
      '<circle cx="7" cy="17" r="2.5" /><circle cx="17" cy="7" r="2.5" /><path d="M9 15l6-6M13 5l6 6M5 11l6 6" />',
  },

  // =========================================================================
  // AI (2)
  // =========================================================================
  {
    id: 'llm-spark',
    label: 'LLM / Foundation Model',
    category: 'ai',
    color: '#7C3AED',
    keywords: ['llm', 'ai', 'openai', 'gpt', 'claude', 'anthropic', 'gemini', 'model', 'inference', 'spark'],
    svgInner:
      '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3z" /><circle cx="18.5" cy="5.5" r="1" />',
  },
  {
    id: 'agent-bot',
    label: 'AI Agent',
    category: 'ai',
    color: '#8B5CF6',
    keywords: ['agent', 'ai agent', 'bot', 'chatbot', 'copilot', 'mcp', 'autonomous agent'],
    svgInner:
      '<rect x="5" y="8" width="14" height="11" rx="2.5" /><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" /><circle cx="12" cy="3.5" r="1" />',
  },

  // =========================================================================
  // Generic (4)
  // =========================================================================
  {
    id: 'user-person',
    label: 'User / Person',
    category: 'generic',
    color: '#475569',
    keywords: ['user', 'person', 'customer', 'actor', 'developer', 'admin', 'end user'],
    svgInner:
      '<circle cx="12" cy="7.5" r="3.5" /><path d="M5 20c0-3.8 3.1-6.5 7-6.5s7 2.7 7 6.5" />',
  },
  {
    id: 'team-users',
    label: 'Team / Users',
    category: 'generic',
    color: '#475569',
    keywords: ['team', 'users', 'group', 'organization', 'org', 'customers', 'stakeholders'],
    svgInner:
      '<circle cx="9" cy="8" r="3" /><path d="M3.5 19.5c0-3.2 2.5-5.5 5.5-5.5s5.5 2.3 5.5 5.5" /><circle cx="16.5" cy="9" r="2.2" /><path d="M16 14.2c2.4.4 4.5 2.2 4.5 5.3" />',
  },
  {
    id: 'github',
    label: 'GitHub',
    category: 'generic',
    color: '#181717',
    keywords: ['github', 'git', 'github actions', 'gitlab', 'bitbucket', 'ci/cd', 'repo', 'repository'],
    svgInner:
      '<circle cx="7" cy="6" r="2" /><circle cx="17" cy="6" r="2" /><circle cx="7" cy="18" r="2" /><path d="M7 8v8M17 8c0 4-3 5-10 5" />',
  },
  {
    id: 'stripe',
    label: 'Stripe',
    category: 'generic',
    color: '#635BFF',
    keywords: ['stripe', 'stripe api', 'stripe checkout'],
    svgInner:
      '<rect x="3" y="5.5" width="18" height="13" rx="2.2" /><path d="M3 10h18M7 14.5h4M15 14.5h2" />',
  },
  {
    id: 'payments',
    label: 'Payments / Checkout',
    category: 'generic',
    color: '#0D9488',
    keywords: ['payments', 'payment gateway', 'checkout', 'paypal', 'visa', 'mastercard', 'fednow', 'sepa', 'upi', 'iso-8583', 'settlement', 'clearing', 'fx'],
    svgInner:
      '<rect x="3" y="5.5" width="18" height="13" rx="2.2" /><path d="M3 10h18M7 14.5h4M15 14.5h2" />',
  },
  {
    id: 'dns-globe',
    label: 'Global DNS / Routing',
    category: 'networking',
    color: '#0284C7',
    keywords: ['dns', 'anycast', 'route53', 'router', 'smart router', 'load balancer', 'ingress', 'cdn'],
    svgInner:
      '<circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />',
  },
  {
    id: 'dlq-queue',
    label: 'Message / Dead-Letter Queue',
    category: 'messaging',
    color: '#F59E0B',
    keywords: ['dlq', 'dead letter', 'dead-letter', 'replay queue', 'sqs', 'message queue', 'idempotency', 'dedup'],
    svgInner:
      '<rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 9v6M11 9v6M15 9v6M18 12h3" />',
  },
  {
    id: 'graph-db',
    label: 'Graph Database / Neo4j',
    category: 'database',
    color: '#10B981',
    keywords: ['neo4j', 'graph', 'fraud ring', 'feature store', 'feast', 'knowledge graph'],
    svgInner:
      '<circle cx="6" cy="12" r="2.5" /><circle cx="17" cy="6" r="2.5" /><circle cx="17" cy="18" r="2.5" /><path d="M8.3 11l6.4-3.8M8.3 13l6.4 3.8M17 8.5v7" />',
  },
  {
    id: 'hsm-shield',
    label: 'Cloud HSM / Security',
    category: 'security',
    color: '#EF4444',
    keywords: ['hsm', 'fips', 'kms', 'velocity rules', 'rules', 'guard', 'firewall', 'sanctions', 'aml'],
    svgInner:
      '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" /><path d="M9.5 12l1.8 1.8 3.5-3.8" />',
  },
  {
    id: 'orchestrator-ledger',
    label: 'Orchestrator / Ledger',
    category: 'generic',
    color: '#8B5CF6',
    keywords: ['orchestrator', 'saga', 'ledger', 'double-entry', 'workflow', 'temporal', 'step functions'],
    svgInner:
      '<rect x="3" y="4" width="7" height="6" rx="1.5" /><rect x="14" y="4" width="7" height="6" rx="1.5" /><rect x="8.5" y="14" width="7" height="6" rx="1.5" /><path d="M6.5 10v2h11v-2M12 12v2" />',
  },
  {
    id: 'alert-bell',
    label: 'Incident & SLO Alerting',
    category: 'observability',
    color: '#F43F5E',
    keywords: ['pagerduty', 'alerting', 'incident', 'slo', 'opsgenie', 'oncall', 'alarm'],
    svgInner:
      '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" />',
  },
];

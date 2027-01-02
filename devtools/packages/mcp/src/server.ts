import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { parseNaksaFile } from '@naksa/engine';
import { WorkspaceSandbox } from './sandbox.js';
import { getToolDefinitions, executeTool, type ToolProfile } from './tools.js';

export interface CreateServerOptions {
  rootDir?: string;
  /** Toolset profile: "full" (all 27 tools, default) or "core" (6 ultra-lean architecture tools, ~780 schema tokens). */
  profile?: ToolProfile;
}

const PROMPTS = [
  {
    name: 'diagram-architecture-from-codebase',
    description:
      'Analyze a local codebase and create a clean layered architecture diagram (.naksa + rendered SVG/PNG).',
    arguments: [
      {
        name: 'scope',
        description: 'Directory, service, or subsystem to diagram (optional).',
        required: false,
      },
      {
        name: 'outputPath',
        description: 'Target .naksa file path (default: docs/architecture.naksa).',
        required: false,
      },
    ],
  },
  {
    name: 'sequence-diagram-from-api',
    description:
      'Map an API endpoint or request lifecycle into a Naksa diagram showing actors, gateways, services, and data stores.',
    arguments: [
      {
        name: 'endpoint',
        description: 'API endpoint or workflow name (e.g. POST /checkout).',
        required: true,
      },
      {
        name: 'outputPath',
        description: 'Target .naksa file path (default: docs/api-flow.naksa).',
        required: false,
      },
    ],
  },
];

export function createNaksaMcpServer(opts: CreateServerOptions = {}): Server {
  const sandbox = new WorkspaceSandbox(opts.rootDir);
  const activeProfile: ToolProfile =
    opts.profile ?? (process.env.NAKSA_TOOL_PROFILE === 'core' ? 'core' : 'full');

  const server = new Server(
    {
      name: 'naksa-mcp',
      version: '2.3.1',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: getToolDefinitions(activeProfile),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    return executeTool(name, args as Record<string, unknown> | undefined, sandbox);
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const files = sandbox.listFilesByExtension('.naksa');
    const resources = files.map((absPath) => {
      const rel = sandbox.toRelative(absPath);
      let title = rel;
      try {
        const doc = parseNaksaFile(fs.readFileSync(absPath, 'utf8'));
        title = doc.meta.title || rel;
      } catch {
        // fallback to relative path
      }
      return {
        uri: `naksa://board/${rel}`,
        name: title,
        description: `Local Naksa diagram (${rel})`,
        mimeType: 'application/vnd.naksa.board+json',
      };
    });
    return { resources };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const prefix = 'naksa://board/';
    if (!uri.startsWith(prefix)) {
      throw new Error(`Unsupported resource URI: ${uri}`);
    }
    const relPath = decodeURIComponent(uri.slice(prefix.length));
    const absPath = sandbox.resolveReadPath(relPath);
    const text = fs.readFileSync(absPath, 'utf8');
    return {
      contents: [
        {
          uri,
          mimeType: 'application/vnd.naksa.board+json',
          text,
        },
      ],
    };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: PROMPTS,
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const { name, arguments: promptArgs } = request.params;
    if (name === 'diagram-architecture-from-codebase') {
      const scope = promptArgs?.scope || 'the entire workspace';
      const outputPath = promptArgs?.outputPath || 'docs/architecture.naksa';
      return {
        description: 'Generate a clean Naksa architecture diagram from the codebase.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `First call \`naksa_model_ingest\` on ${scope} with \`outputPath: "${outputPath}"\` and \`renderPng: true\` (use \`granularity: "module"\` for single-package codebases or \`"auto"\` by default) to recover the real subsystem/service architecture with file:line dependency provenance.`,
                `Inspect the returned \`architectureDigest\` and inline PNG, then refine or annotate with \`naksa_diagram_edit\` if needed and re-render via \`naksa_diagram_render\` (format "png").`,
              ].join('\n'),
            },
          },
        ],
      };
    }

    if (name === 'sequence-diagram-from-api') {
      const endpoint = promptArgs?.endpoint || 'the primary API endpoint';
      const outputPath = promptArgs?.outputPath || 'docs/api-flow.naksa';
      return {
        description: 'Generate a request/response flow diagram for an API endpoint.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Trace the request lifecycle for ${endpoint}, including client call, authentication/validation, service calls, async events, and persistence.`,
                `Call \`naksa_diagram_create\` with direction "LR" to save the flow to \`${outputPath}\`, then call \`naksa_diagram_render\` (format "png") to preview it.`,
              ].join('\n'),
            },
          },
        ],
      };
    }

    throw new Error(`Unknown prompt: ${name}`);
  });

  return server;
}

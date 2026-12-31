import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { WorkspaceSandbox } from './sandbox.js';
import { executeTool, getToolDefinitions, TOOL_DEFINITIONS, type ToolProfile } from './tools.js';

/**
 * Hosted-safe diagram tool allowlist for the multi-tenant HTTP MCP sidecar behind `naksa-bots` `/mcp`.
 * Excludes local filesystem ingestion (`naksa_model_ingest`, `naksa_drift_check`), local PDF/note tools
 * (already served natively by `naksa-media` / `naksa-core`), and local CLI auth/share tools.
 */
export const HOSTED_DIAGRAM_TOOL_ALLOWLIST = new Set<string>([
  'naksa_diagram_create',
  'naksa_diagram_read',
  'naksa_diagram_edit',
  'naksa_diagram_render',
  'naksa_diagram_convert',
  'naksa_diagram_list',
  'naksa_layout_optimize',
  'naksa_diagram_critique',
  'naksa_diagram_import_any',
  'naksa_diagram_export_any',
  'naksa_icon_search',
  'naksa_explain_diagram',
  'naksa_diagram_simulate',
]);

export interface HttpSidecarOptions {
  port?: number;
  host?: string;
  tenantsRoot: string;
  internalSecret: string;
  profile?: ToolProfile;
  maxBodyBytes?: number;
  maxConcurrent?: number;
}

export function getHostedDiagramTools(profile: ToolProfile = 'full'): Tool[] {
  const base = profile === 'core' ? getToolDefinitions('core') : TOOL_DEFINITIONS;
  return base.filter((t) => HOSTED_DIAGRAM_TOOL_ALLOWLIST.has(t.name));
}

function constantTimeSecretMatch(provided: string, expected: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractInternalSecret(req: http.IncomingMessage): string {
  const headerSecret = req.headers['x-naksa-internal-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim()) {
    return headerSecret.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function resolveTenantSandbox(tenantsRoot: string, rawTenant: string): WorkspaceSandbox {
  const cleaned = rawTenant.trim();
  if (!cleaned) {
    throw new Error('Missing X-Naksa-Tenant header');
  }
  const tenantHash = crypto.createHash('sha256').update(cleaned, 'utf8').digest('hex').slice(0, 32);
  const tenantDir = path.join(tenantsRoot, tenantHash);
  fs.mkdirSync(tenantDir, { recursive: true });
  return new WorkspaceSandbox(tenantDir);
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(data.byteLength),
  });
  res.end(data);
}

export function createNaksaMcpHttpSidecar(opts: HttpSidecarOptions): http.Server {
  if (!opts.internalSecret || opts.internalSecret.trim().length < 8) {
    throw new Error('createNaksaMcpHttpSidecar requires a non-empty internalSecret (>= 8 chars).');
  }
  const expectedSecret = opts.internalSecret.trim();
  const tenantsRoot = path.resolve(opts.tenantsRoot);
  fs.mkdirSync(tenantsRoot, { recursive: true });
  const maxBodyBytes = opts.maxBodyBytes ?? 4 * 1024 * 1024;
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? 4);
  const defaultProfile: ToolProfile = opts.profile ?? 'full';
  let activeCalls = 0;

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/healthz') {
        sendJson(res, 200, { ok: true, service: 'naksa-mcp-http', version: '2.3.0' });
        return;
      }

      if (req.method !== 'POST' || url.pathname !== '/rpc') {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      const providedSecret = extractInternalSecret(req);
      if (!constantTimeSecretMatch(providedSecret, expectedSecret)) {
        sendJson(res, 401, { error: 'Unauthorized sidecar caller' });
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > maxBodyBytes) {
          sendJson(res, 413, {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'Request payload exceeds sidecar limit' },
          });
          return;
        }
        chunks.push(buf);
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      } catch {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        });
        return;
      }

      const reqId = payload.id ?? null;
      const method = typeof payload.method === 'string' ? payload.method : '';
      const params =
        payload.params && typeof payload.params === 'object' && !Array.isArray(payload.params)
          ? (payload.params as Record<string, unknown>)
          : {};

      if (method === 'tools/list') {
        const prof: ToolProfile = params.profile === 'core' ? 'core' : defaultProfile;
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: reqId,
          result: { tools: getHostedDiagramTools(prof) },
        });
        return;
      }

      const rawTenant = typeof req.headers['x-naksa-tenant'] === 'string' ? req.headers['x-naksa-tenant'] : '';
      let sandbox: WorkspaceSandbox;
      try {
        sandbox = resolveTenantSandbox(tenantsRoot, rawTenant);
      } catch (err) {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32602, message: (err as Error).message },
        });
        return;
      }

      // Internal board staging helpers for `whiteboard:<board_id>` bridge in naksa-bots
      if (method === 'internal/stage_board') {
        const relPath = String(params.path ?? '');
        const content = String(params.content ?? '');
        const abs = sandbox.resolveWritePath(relPath);
        fs.writeFileSync(abs, content, 'utf8');
        sendJson(res, 200, { jsonrpc: '2.0', id: reqId, result: { staged: sandbox.toRelative(abs) } });
        return;
      }

      if (method === 'internal/read_board') {
        const relPath = String(params.path ?? '');
        const abs = sandbox.resolveReadPath(relPath);
        const content = fs.readFileSync(abs, 'utf8');
        sendJson(res, 200, { jsonrpc: '2.0', id: reqId, result: { content } });
        return;
      }

      if (method !== 'tools/call') {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
        return;
      }

      const toolName = typeof params.name === 'string' ? params.name : '';
      if (!HOSTED_DIAGRAM_TOOL_ALLOWLIST.has(toolName)) {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32601, message: `Tool not permitted in hosted sidecar: ${toolName}` },
        });
        return;
      }

      if (activeCalls >= maxConcurrent) {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32000, message: 'Sidecar busy; retry shortly' },
        });
        return;
      }

      const toolArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? { ...(params.arguments as Record<string, unknown>) }
          : {};
      // Hosted render defaults to SVG unless PNG/HTML/PDF is requested; keep renderPng safe
      activeCalls++;
      try {
        const result = await executeTool(toolName, toolArgs, sandbox);
        sendJson(res, 200, { jsonrpc: '2.0', id: reqId, result });
      } finally {
        activeCalls--;
      }
    } catch (err) {
      sendJson(res, 500, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: (err as Error).message || 'Internal sidecar error' },
      });
    }
  });
}

export async function startNaksaMcpHttpSidecar(opts: HttpSidecarOptions): Promise<{
  server: http.Server;
  port: number;
  host: string;
}> {
  const host = opts.host ?? '127.0.0.1';
  const requestedPort = opts.port ?? 8089;
  const server = createNaksaMcpHttpSidecar(opts);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  return { server, port: actualPort, host };
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startNaksaMcpHttpSidecar } from '../src/httpSidecar.js';

describe('Hosted Naksa MCP HTTP Sidecar (multi-tenant diagram RPC)', () => {
  const secret = 'test-internal-secret-naksa-221';
  const tenantsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-http-tenants-'));
  let baseUrl = '';
  let closeServer: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const started = await startNaksaMcpHttpSidecar({
      host: '127.0.0.1',
      port: 0,
      tenantsRoot,
      internalSecret: secret,
    });
    baseUrl = `http://127.0.0.1:${started.port}`;
    closeServer = () =>
      new Promise<void>((resolve) => {
        started.server.close(() => resolve());
      });
  });

  afterAll(async () => {
    await closeServer();
    fs.rmSync(tenantsRoot, { recursive: true, force: true });
  });

  async function rpc(
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await fetch(`${baseUrl}/rpc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Naksa-Internal-Secret': secret,
        'X-Naksa-Tenant': 'tenant-alpha',
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  it('serves /healthz and rejects unauthorized /rpc calls with 401', async () => {
    const h = await fetch(`${baseUrl}/healthz`);
    expect(h.status).toBe(200);
    expect(await h.json()).toMatchObject({ ok: true, service: 'naksa-mcp-http' });

    const unauth = await fetch(`${baseUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Naksa-Internal-Secret': 'wrong' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(unauth.status).toBe(401);
  });

  it('exposes only hosted-safe diagram tools (excluding filesystem ingest/drift and local pdf/note tools)', async () => {
    const { status, json } = await rpc({ method: 'tools/list' });
    expect(status).toBe(200);
    const tools = ((json.result as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name);
    expect(tools).toContain('naksa_diagram_create');
    expect(tools).toContain('naksa_diagram_edit');
    expect(tools).toContain('naksa_diagram_critique');
    expect(tools).toContain('naksa_diagram_simulate');
    expect(tools).not.toContain('naksa_model_ingest');
    expect(tools).not.toContain('naksa_drift_check');
    expect(tools).not.toContain('naksa_pdf_merge');
    expect(tools).not.toContain('naksa_note_create');

    const denied = await rpc({
      method: 'tools/call',
      params: { name: 'naksa_model_ingest', arguments: { path: '.' } },
    });
    expect((denied.json.error as { code: number }).code).toBe(-32601);
  });

  it('isolates tenant sandboxes and executes create -> edit (~ edge relabel) -> critique -> simulate', async () => {
    const created = await rpc({
      method: 'tools/call',
      params: {
        name: 'naksa_diagram_create',
        arguments: {
          path: 'arch.naksa',
          title: 'Tenant Alpha Architecture',
          patch: '+ [gateway] gw: API Gateway\n+ [service] auth: Auth API\n+ [db] db: Users Postgres\ngw -> auth: Plain HTTP\nauth -> db: SQL',
        },
      },
    });
    expect(created.status).toBe(200);
    const cRes = created.json.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(cRes.isError).toBeUndefined();

    // Edit edge label in place via 2.2.1 `~ gw -> auth: HTTPS / mTLS`
    const edited = await rpc({
      method: 'tools/call',
      params: {
        name: 'naksa_diagram_edit',
        arguments: {
          path: 'arch.naksa',
          patch: '~ gw -> auth: HTTPS / mTLS',
          responseMode: 'critique',
        },
      },
    });
    const ePayload = JSON.parse((edited.json.result as { content: Array<{ text: string }> }).content[0].text);
    expect(ePayload.appliedOps).toBe(1);
    expect(ePayload.critique.deltaPassed).toBe(true);

    // Tenant B cannot read Tenant A's board
    const tenantBRead = await rpc(
      {
        method: 'tools/call',
        params: { name: 'naksa_diagram_read', arguments: { path: 'arch.naksa' } },
      },
      { 'X-Naksa-Tenant': 'tenant-beta' },
    );
    expect((tenantBRead.json.result as { isError?: boolean }).isError).toBe(true);

    // Outage simulation works for Tenant A
    const sim = await rpc({
      method: 'tools/call',
      params: { name: 'naksa_diagram_simulate', arguments: { path: 'arch.naksa', failedNodeId: 'db' } },
    });
    const simPayload = JSON.parse((sim.json.result as { content: Array<{ text: string }> }).content[0].text);
    expect(simPayload.outageSimulation.hardFailedNodeIds).toContain('auth');
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../dist/cli.js');

describe('Live Stdio MCP Client E2E', () => {
  let tmpDir: string;
  let credsPath: string;
  let client: Client;
  let transport: StdioClientTransport;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-mcp-e2e-'));
    credsPath = path.join(tmpDir, '.creds-nonexistent.json');

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH],
      env: {
        ...process.env,
        NAKSA_ROOT: tmpDir,
        NAKSA_CREDENTIALS_PATH: credsPath,
        NAKSA_API_KEY: '',
      },
    });

    client = new Client({ name: 'naksa-e2e-test', version: '0.1.0' }, { capabilities: {} });
    await client.connect(transport);
  });

  afterEach(async () => {
    await client.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('completes full create -> edit (add Redis) -> render SVG/PNG/PDF -> stamp PDF -> signed-out share flow', async () => {
    // Verify 27 tools & 2 prompts
    const toolsList = await client.listTools();
    expect(toolsList.tools).toHaveLength(27);

    const promptsList = await client.listPrompts();
    expect(promptsList.prompts.map((p) => p.name)).toEqual([
      'diagram-architecture-from-codebase',
      'sequence-diagram-from-api',
    ]);

    // 1. Create board
    const created = await client.callTool({
      name: 'naksa_diagram_create',
      arguments: {
        path: 'diagrams/app.naksa',
        title: 'Payments API',
        mermaid: 'flowchart LR\n  Client([Web]) --> API[Payments API]\n  API --> DB[(PostgreSQL)]',
      },
    });
    expect(created.isError).toBeFalsy();

    // Verify MCP Resource listing & reading
    const resources = await client.listResources();
    expect(resources.resources.some((r) => r.uri === 'naksa://board/diagrams/app.naksa')).toBe(true);
    const readRes = await client.readResource({ uri: 'naksa://board/diagrams/app.naksa' });
    expect((readRes.contents[0] as { text: string }).text).toContain('Payments API');

    // 2. Edit board: add Redis + connect (default compact delta mode + HLC + coordinate preservation)
    const beforeDoc = JSON.parse(fs.readFileSync(path.join(tmpDir, 'diagrams/app.naksa'), 'utf8'));
    const beforeCoords = new Map(
      beforeDoc.snapshot.diagramNodes.map((n: { id: string; x: number; y: number }) => [
        n.id,
        { x: n.x, y: n.y },
      ]),
    );

    const edited = await client.callTool({
      name: 'naksa_diagram_edit',
      arguments: {
        path: 'diagrams/app.naksa',
        ops: [
          {
            op: 'addNode',
            id: 'redis',
            label: 'Redis Cache',
            shape: 'database',
            color: 'rose',
            anchorNear: { nodeId: 'API', dy: 128 },
          },
          { op: 'connect', from: 'API', to: 'redis', label: 'Cache Lookup', dash: 'dashed' },
        ],
      },
    });
    expect(edited.isError).toBeFalsy();
    const editPayload = JSON.parse((edited.content as Array<{ text: string }>)[0].text);
    expect(editPayload.nodeCount).toBe(4);
    expect(editPayload.edgeCount).toBe(3);
    expect(typeof editPayload.hlc).toBe('string');
    expect(editPayload.addedNodeIds).toEqual(['redis']);

    const afterDoc = JSON.parse(fs.readFileSync(path.join(tmpDir, 'diagrams/app.naksa'), 'utf8'));
    for (const [nid, orig] of beforeCoords.entries()) {
      const cur = afterDoc.snapshot.diagramNodes.find((n: { id: string }) => n.id === nid);
      expect({ x: cur.x, y: cur.y }).toEqual(orig);
    }

    // Also verify responseMode: "summary" and responseMode: "critique"
    const editedSummary = await client.callTool({
      name: 'naksa_diagram_edit',
      arguments: {
        path: 'diagrams/app.naksa',
        responseMode: 'summary',
        ops: [{ op: 'updateNode', id: 'redis', subtitle: 'Redis 7' }],
      },
    });
    const summaryPayload = JSON.parse((editedSummary.content as Array<{ text: string }>)[0].text);
    expect(summaryPayload.summary.nodeCount).toBe(4);

    const editedCritique = await client.callTool({
      name: 'naksa_diagram_edit',
      arguments: {
        path: 'diagrams/app.naksa',
        responseMode: 'critique',
        ops: [{ op: 'updateNode', id: 'API', subtitle: 'Go 1.24' }],
      },
    });
    const critiquePayload = JSON.parse((editedCritique.content as Array<{ text: string }>)[0].text);
    expect(critiquePayload.critique.layoutMetrics.nodeOverlaps).toBe(0);

    // 3. Render SVG & PNG & PDF
    const svgRes = await client.callTool({
      name: 'naksa_diagram_render',
      arguments: { path: 'diagrams/app.naksa', format: 'svg' },
    });
    expect(svgRes.isError).toBeFalsy();
    expect(fs.existsSync(path.join(tmpDir, 'diagrams/app.svg'))).toBe(true);

    const pngRes = await client.callTool({
      name: 'naksa_diagram_render',
      arguments: { path: 'diagrams/app.naksa', format: 'png' },
    });
    expect(pngRes.isError).toBeFalsy();
    const pngContent = pngRes.content as Array<{ type: string; data?: string; mimeType?: string }>;
    expect(pngContent).toHaveLength(2);
    expect(pngContent[1].type).toBe('image');
    expect(pngContent[1].mimeType).toBe('image/png');
    expect((pngContent[1].data || '').length).toBeGreaterThan(200);

    const pdfRes = await client.callTool({
      name: 'naksa_diagram_render',
      arguments: { path: 'diagrams/app.naksa', format: 'pdf' },
    });
    expect(pdfRes.isError).toBeFalsy();

    const htmlRes = await client.callTool({
      name: 'naksa_diagram_render',
      arguments: { path: 'diagrams/app.naksa', format: 'html' },
    });
    expect(htmlRes.isError).toBeFalsy();
    const htmlOut = fs.readFileSync(path.join(tmpDir, 'diagrams/app.html'), 'utf8');
    expect(htmlOut).toContain('Naksa Living Blueprint');
    expect(htmlOut).toContain('3D Spatial');

    const simRes = await client.callTool({
      name: 'naksa_diagram_simulate',
      arguments: { path: 'diagrams/app.naksa', failedNodeId: 'DB' },
    });
    expect(simRes.isError).toBeFalsy();
    const simPayload = JSON.parse((simRes.content as Array<{ text: string }>)[0].text);
    expect(simPayload.outageSimulation.hardFailedNodeIds).toContain('API');

    // 4. Stamp signature onto rendered PDF
    const stamped = await client.callTool({
      name: 'naksa_pdf_stamp_signature',
      arguments: {
        path: 'diagrams/app.pdf',
        signerName: 'Principal Architect',
        outputPath: 'diagrams/app-signed.pdf',
      },
    });
    expect(stamped.isError).toBeFalsy();
    expect(fs.existsSync(path.join(tmpDir, 'diagrams/app-signed.pdf'))).toBe(true);

    // 5. Call naksa_share while signed out -> structured auth_required: true
    const shareRes = await client.callTool({
      name: 'naksa_share',
      arguments: { path: 'diagrams/app.naksa' },
    });
    expect(shareRes.isError).toBeFalsy();
    const shareBody = JSON.parse((shareRes.content as Array<{ text: string }>)[0].text);
    expect(shareBody.auth_required).toBe(true);
    expect(shareBody.message).toContain('npx naksa-mcp login');
  });

  it('completes v2.0 E2E: model_ingest -> critique -> layout_optimize -> export_any (d2/plantuml/svg) -> drift_check -> import_any -> icon_search -> explain_diagram', async () => {
    // Seed a realistic multi-service docker-compose workspace
    fs.writeFileSync(
      path.join(tmpDir, 'docker-compose.yml'),
      [
        'services:',
        '  gateway:',
        '    image: nginx:alpine',
        '    depends_on:',
        '      - orders-api',
        '  orders-api:',
        '    image: node:22',
        '    depends_on:',
        '      - postgres',
        '      - kafka',
        '  postgres:',
        '    image: postgres:16',
        '  kafka:',
        '    image: confluentinc/cp-kafka:7.6',
      ].join('\n'),
      'utf8',
    );

    // 1. naksa_model_ingest
    const ingested = await client.callTool({
      name: 'naksa_model_ingest',
      arguments: {
        subpath: '.',
        view: 'container',
        outputPath: 'docs/arch.naksa',
      },
    });
    expect(ingested.isError).toBeFalsy();
    const ingestBody = JSON.parse((ingested.content as Array<{ text: string }>)[0].text);
    expect(ingestBody.path).toBe('docs/arch.naksa');
    expect(ingestBody.elementsCount).toBeGreaterThanOrEqual(4);
    expect(['elk', 'sugiyama']).toContain(ingestBody.engineUsed);
    expect(ingestBody.score.nodeOverlaps).toBe(0);

    // Verify icons were auto-assigned to nodes
    const savedBoard = JSON.parse(fs.readFileSync(path.join(tmpDir, 'docs/arch.naksa'), 'utf8'));
    const nodesWithIcons = savedBoard.snapshot.diagramNodes.filter(
      (n: { iconSvg?: string }) => Boolean(n.iconSvg),
    );
    expect(nodesWithIcons.length).toBeGreaterThan(0);

    // 2. naksa_diagram_critique
    const critique = await client.callTool({
      name: 'naksa_diagram_critique',
      arguments: { path: 'docs/arch.naksa' },
    });
    expect(critique.isError).toBeFalsy();
    const critiqueBody = JSON.parse((critique.content as Array<{ text: string }>)[0].text);
    expect(critiqueBody.passed).toBe(true);
    expect(critiqueBody.layoutMetrics.nodeOverlaps).toBe(0);

    // 3. naksa_layout_optimize
    const optimized = await client.callTool({
      name: 'naksa_layout_optimize',
      arguments: { path: 'docs/arch.naksa', algorithm: 'auto', direction: 'TB' },
    });
    expect(optimized.isError).toBeFalsy();
    const optBody = JSON.parse((optimized.content as Array<{ text: string }>)[0].text);
    expect(['elk', 'sugiyama']).toContain(optBody.engineUsed);
    expect(typeof optBody.beforeScore.overallScore).toBe('number');
    expect(typeof optBody.score.overallScore).toBe('number');

    // 4. naksa_diagram_export_any (d2, plantuml, svg)
    const d2Export = await client.callTool({
      name: 'naksa_diagram_export_any',
      arguments: { path: 'docs/arch.naksa', format: 'd2', outputPath: 'docs/arch.d2' },
    });
    expect(d2Export.isError).toBeFalsy();
    const d2Body = JSON.parse((d2Export.content as Array<{ text: string }>)[0].text);
    expect(d2Body.outputPath).toBe('docs/arch.d2');
    expect(d2Body.content).toContain('->');

    const pumlExport = await client.callTool({
      name: 'naksa_diagram_export_any',
      arguments: { path: 'docs/arch.naksa', format: 'plantuml' },
    });
    expect(pumlExport.isError).toBeFalsy();
    const pumlBody = JSON.parse((pumlExport.content as Array<{ text: string }>)[0].text);
    expect(pumlBody.content).toContain('@startuml');

    const svgExport = await client.callTool({
      name: 'naksa_diagram_export_any',
      arguments: { path: 'docs/arch.naksa', format: 'svg', outputPath: 'docs/arch.svg' },
    });
    expect(svgExport.isError).toBeFalsy();
    const svgBody = JSON.parse((svgExport.content as Array<{ text: string }>)[0].text);
    expect(svgBody.content).toContain('<svg');

    // 5. Introduce real drift in docker-compose.yml (add billing-worker) and run naksa_drift_check
    const preDriftDoc = JSON.parse(fs.readFileSync(path.join(tmpDir, 'docs/arch.naksa'), 'utf8'));
    const preDriftLeaves = new Map(
      preDriftDoc.snapshot.diagramNodes
        .filter((n: { shape: string }) => n.shape !== 'frame' && n.shape !== 'swimlane')
        .map((n: { id: string; x: number; y: number }) => [n.id, { x: n.x, y: n.y }]),
    );

    fs.appendFileSync(
      path.join(tmpDir, 'docker-compose.yml'),
      '\n  billing-worker:\n    image: python:3.12\n    depends_on:\n      - kafka\n',
      'utf8',
    );
    const driftRes = await client.callTool({
      name: 'naksa_drift_check',
      arguments: { path: 'docs/arch.naksa', subpath: '.', autoApply: true },
    });
    expect(driftRes.isError).toBeFalsy();
    const driftBody = JSON.parse((driftRes.content as Array<{ text: string }>)[0].text);
    expect(driftBody.driftScore).toBeGreaterThan(0);
    expect(driftBody.addedElements.some((e: { name: string }) => e.name === 'billing-worker')).toBe(true);
    expect(driftBody.autoApplied).toBe(true);
    expect(driftBody.preserveLayout).toBe(true);

    // Surviving leaf coordinates must remain invariant when preserveLayout is true
    const postDriftDoc = JSON.parse(fs.readFileSync(path.join(tmpDir, 'docs/arch.naksa'), 'utf8'));
    for (const [nid, orig] of preDriftLeaves.entries()) {
      const cur = postDriftDoc.snapshot.diagramNodes.find((n: { id: string }) => n.id === nid);
      expect({ x: cur.x, y: cur.y }).toEqual(orig);
    }

    // Re-checking drift after autoApply should now be 0!
    const driftAfter = await client.callTool({
      name: 'naksa_drift_check',
      arguments: { path: 'docs/arch.naksa', subpath: '.' },
    });
    const driftAfterBody = JSON.parse((driftAfter.content as Array<{ text: string }>)[0].text);
    expect(driftAfterBody.driftScore).toBe(0);

    // 6. naksa_diagram_import_any (roundtrip exported D2 file)
    const importRes = await client.callTool({
      name: 'naksa_diagram_import_any',
      arguments: { inputPath: 'docs/arch.d2', outputPath: 'docs/from-d2.naksa' },
    });
    expect(importRes.isError).toBeFalsy();
    const importBody = JSON.parse((importRes.content as Array<{ text: string }>)[0].text);
    expect(importBody.detectedFormat).toBe('d2');
    expect(importBody.nodeCount).toBeGreaterThanOrEqual(4);

    // 7. naksa_icon_search & naksa_explain_diagram
    const iconsRes = await client.callTool({
      name: 'naksa_icon_search',
      arguments: { query: 'kafka' },
    });
    expect(iconsRes.isError).toBeFalsy();
    const iconsBody = JSON.parse((iconsRes.content as Array<{ text: string }>)[0].text);
    expect(iconsBody.bestMatch).toBeTruthy();

    const explainRes = await client.callTool({
      name: 'naksa_explain_diagram',
      arguments: { path: 'docs/arch.naksa' },
    });
    expect(explainRes.isError).toBeFalsy();
    const explainBody = JSON.parse((explainRes.content as Array<{ text: string }>)[0].text);
    expect(explainBody.components.length).toBeGreaterThanOrEqual(5);
    expect(explainBody.walkthrough).toContain('Data Flows');
  });

  it('supports CLI subcommands: status, ingest, lint, drift, render, convert', () => {
    const cliEnv = {
      ...process.env,
      NAKSA_ROOT: tmpDir,
      NAKSA_CREDENTIALS_PATH: credsPath,
      NAKSA_API_KEY: '',
    };

    const out = execFileSync(process.execPath, [CLI_PATH, 'status'], {
      env: cliEnv,
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out);
    expect(parsed.signedIn).toBe(false);
    expect(parsed.method).toBe('none');
    expect(parsed.workspaceRoot).toBe(fs.realpathSync(tmpDir));

    // Seed compose for CLI ingest/lint/drift/render/convert
    fs.writeFileSync(
      path.join(tmpDir, 'docker-compose.yml'),
      'services:\n  web:\n    image: node:22\n    depends_on:\n      - db\n  db:\n    image: postgres:16\n',
      'utf8',
    );

    const ingestOut = JSON.parse(
      execFileSync(process.execPath, [CLI_PATH, 'ingest', '.', '--out', 'cli.naksa', '--view', 'container'], {
        env: cliEnv,
        encoding: 'utf8',
      }),
    );
    expect(ingestOut.path).toBe('cli.naksa');

    const lintOut = JSON.parse(
      execFileSync(process.execPath, [CLI_PATH, 'lint', 'cli.naksa', '--strict'], {
        env: cliEnv,
        encoding: 'utf8',
      }),
    );
    expect(lintOut.passed).toBe(true);

    const driftOut = execFileSync(process.execPath, [CLI_PATH, 'drift', 'cli.naksa', '.'], {
      env: cliEnv,
      encoding: 'utf8',
    });
    expect(driftOut).toContain('Architecture Drift Report');

    const renderOut = JSON.parse(
      execFileSync(process.execPath, [CLI_PATH, 'render', 'cli.naksa', '--format', 'svg', '--out', 'cli.svg'], {
        env: cliEnv,
        encoding: 'utf8',
      }),
    );
    expect(renderOut.path).toBe('cli.svg');
    expect(fs.existsSync(path.join(tmpDir, 'cli.svg'))).toBe(true);

    const convertOut = JSON.parse(
      execFileSync(process.execPath, [CLI_PATH, 'convert', 'cli.naksa', '--to', 'd2', '--out', 'cli.d2'], {
        env: cliEnv,
        encoding: 'utf8',
      }),
    );
    expect(convertOut.outputPath).toBe('cli.d2');
    expect(fs.existsSync(path.join(tmpDir, 'cli.d2'))).toBe(true);

    const simCliOut = JSON.parse(
      execFileSync(process.execPath, [CLI_PATH, 'simulate', 'cli.naksa'], {
        env: cliEnv,
        encoding: 'utf8',
      }),
    );
    expect(Array.isArray(simCliOut.spofLeaderboard)).toBe(true);

    fs.copyFileSync(path.join(tmpDir, 'cli.naksa'), path.join(tmpDir, 'cli-copy.naksa'));
    const mergeCliOut = JSON.parse(
      execFileSync(
        process.execPath,
        [CLI_PATH, 'merge', 'cli.naksa', 'cli-copy.naksa', '--out', 'cli-merged.naksa'],
        { env: cliEnv, encoding: 'utf8' },
      ),
    );
    expect(mergeCliOut.path).toBe('cli-merged.naksa');
    expect(typeof mergeCliOut.hlc).toBe('string');
  });

  it('recovers multi-layer module architecture from a single-package codebase, supports groups + differential critique, and allows safe user/tmp paths when NAKSA_ROOT is unset', async () => {
    // 1. Seed a single-package TypeScript codebase (1 package.json, 6 source files across 3 folders)
    const repoDir = path.join(tmpDir, 'single-pkg-app');
    const writeRepoFile = (rel: string, txt: string) => {
      const abs = path.join(repoDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, txt, 'utf8');
    };
    writeRepoFile('package.json', JSON.stringify({ name: 'acme-engine', version: '1.0.0' }));
    writeRepoFile(
      'src/server/api.ts',
      'import { runCheckout } from "../workflows/checkout.js";\nexport function startServer() { return runCheckout(); }\n',
    );
    writeRepoFile(
      'src/workflows/checkout.ts',
      'import { priceOrder } from "../domain/pricing.js";\nimport { saveOrder } from "../adapters/pgRepo.js";\nexport function runCheckout() { return saveOrder(priceOrder()); }\n',
    );
    writeRepoFile(
      'src/domain/pricing.ts',
      'import { computeTax } from "./tax.js";\nexport function priceOrder() { return computeTax(100); }\n',
    );
    writeRepoFile(
      'src/domain/tax.ts',
      'export function computeTax(amount: number) { return amount * 1.18; }\n',
    );
    writeRepoFile(
      'src/adapters/pgRepo.ts',
      'import { Pool } from "pg";\nexport function saveOrder(v: number) { const p = new Pool(); return [p, v]; }\n',
    );

    const ingestRes = await client.callTool({
      name: 'naksa_model_ingest',
      arguments: {
        path: 'single-pkg-app',
        outputPath: 'single-pkg-app/arch.naksa',
        renderPng: true,
      },
    });
    expect(ingestRes.isError).toBeFalsy();
    const contentBlocks = ingestRes.content as Array<{ type: string; text?: string; mimeType?: string }>;
    expect(contentBlocks).toHaveLength(2);
    expect(contentBlocks[1].type).toBe('image');
    expect(contentBlocks[1].mimeType).toBe('image/png');

    const ingestPayload = JSON.parse(contentBlocks[0].text!);
    expect(ingestPayload.elementsCount).toBeGreaterThanOrEqual(5);
    expect(ingestPayload.relationshipsCount).toBeGreaterThanOrEqual(4);
    expect(ingestPayload.architectureDigest.recoveryMode).toBe('module-ast-lar');
    expect(ingestPayload.architectureDigest.boundaries.length).toBeGreaterThanOrEqual(2);
    expect(
      ingestPayload.architectureDigest.evidenceEdges.some((e: { evidence: string }) =>
        /\.ts:\d+$/.test(e.evidence),
      ),
    ).toBe(true);
    expect(ingestPayload.score.nodeOverlaps).toBe(0);

    // 2. Create hierarchical board via `groups` + `parentId` + differential critique + frame saturation
    const groupedRes = await client.callTool({
      name: 'naksa_diagram_create',
      arguments: {
        path: 'grouped.naksa',
        title: 'Grouped Architecture',
        groups: [
          { id: 'g_edge', label: 'Edge Tier', color: 'blue' },
          { id: 'g_core', label: 'Core Tier', color: 'indigo' },
        ],
        nodes: [
          { id: 'gw', label: 'API Gateway', shape: 'sw_gateway', parentId: 'g_edge' },
          { id: 'waf', label: 'Edge WAF', shape: 'c4_container', parentId: 'g_edge' },
          { id: 'auth', label: 'Auth Service', shape: 'c4_container', parentId: 'g_core' },
          { id: 'orders', label: 'Orders Service', shape: 'c4_container', parentId: 'g_core' },
          { id: 'db', label: 'Orders DB', shape: 'database', parentId: 'g_core' },
        ],
        edges: [
          { from: 'waf', to: 'gw', label: 'HTTPS' },
          { from: 'gw', to: 'auth', label: 'gRPC' },
          { from: 'gw', to: 'orders', label: 'HTTP' }, // intentional unencrypted HTTP pre-existing warning
          { from: 'orders', to: 'db', label: 'PostgreSQL' },
        ],
      },
    });
    expect(groupedRes.isError).toBeFalsy();
    const groupedPayload = JSON.parse((groupedRes.content as Array<{ text: string }>)[0].text);
    expect(groupedPayload.score.aspectRatio).toBeLessThan(3.8);
    expect(groupedPayload.score.containmentViolations).toBe(0);

    // Differential critique: benign edit should have deltaPassed === true and 0 newIssues even with pre-existing HTTP edge
    const diffCrit = await client.callTool({
      name: 'naksa_diagram_edit',
      arguments: {
        path: 'grouped.naksa',
        responseMode: 'critique',
        ops: [
          { op: 'addNode', id: 'billing', label: 'Billing Service', shape: 'c4_container', parentId: 'g_core' },
          { op: 'connect', from: 'orders', to: 'billing', label: 'mTLS gRPC' },
        ],
      },
    });
    expect(diffCrit.isError).toBeFalsy();
    const diffPayload = JSON.parse((diffCrit.content as Array<{ text: string }>)[0].text);
    expect(diffPayload.critique.deltaPassed).toBe(true);
    expect(diffPayload.critique.newIssues).toHaveLength(0);
    expect(diffPayload.critique.layoutMetrics.containmentViolations).toBe(0);
    expect(diffPayload.critique.layoutMetrics.nodeOverlaps).toBe(0);

    // 3. Verify unpinned default mode (NAKSA_ROOT unset) allows external tmp dir while blocking /etc/passwd
    const externalOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-opus-ext-'));
    const unpinnedTransport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH],
      env: {
        ...process.env,
        NAKSA_ROOT: '',
        NAKSA_CREDENTIALS_PATH: credsPath,
        NAKSA_API_KEY: '',
      },
    });
    const unpinnedClient = new Client({ name: 'naksa-unpinned-test', version: '0.1.0' }, { capabilities: {} });
    await unpinnedClient.connect(unpinnedTransport);
    try {
      const extOutPath = path.join(externalOutDir, 'ext-arch.naksa');
      const extRes = await unpinnedClient.callTool({
        name: 'naksa_model_ingest',
        arguments: {
          path: repoDir,
          outputPath: extOutPath,
          renderPng: true,
        },
      });
      expect(extRes.isError).toBeFalsy();
      expect(fs.existsSync(extOutPath)).toBe(true);
      expect(fs.existsSync(path.join(externalOutDir, 'ext-arch.png'))).toBe(true);

      const blockedEtc = await unpinnedClient.callTool({
        name: 'naksa_diagram_read',
        arguments: { path: '/etc/passwd' },
      });
      expect(blockedEtc.isError).toBe(true);
    } finally {
      await unpinnedClient.close().catch(() => {});
      fs.rmSync(externalOutDir, { recursive: true, force: true });
    }

    // 4. Verify Naksa Patch Micro-DSL (`patch` on create & edit), backplane badge compression, and `--profile core`
    const patchCreate = await client.callTool({
      name: 'naksa_diagram_create',
      arguments: {
        path: 'patch-demo.naksa',
        title: 'Patch DSL Architecture',
        patch: [
          '+ [group] core: Core Services #indigo',
          '+ [gateway] gw: API Gateway (Envoy)',
          '+ [service] orders: Orders API (Go 1.24) @core',
          '+ [service] billing: Billing API (Rust) @core',
          '+ [db] orders_db: Orders Postgres (PG 16) @core',
          '+ otel: otel-collector (Observability)',
          'gw -> orders: HTTPS',
          'gw -> billing: HTTPS',
          'orders <-> billing: mTLS gRPC',
          'orders -> orders_db: SQL',
        ].join('\n'),
      },
    });
    expect(patchCreate.isError).toBeFalsy();
    const patchCreatePayload = JSON.parse((patchCreate.content as Array<{ text: string }>)[0].text);
    expect(patchCreatePayload.summary.nodeCount).toBe(6);
    expect(patchCreatePayload.score.nodeOverlaps).toBe(0);

    // Edit via 2-line patch DSL using fuzzy label match ("Orders API") + auto-vivified Redis cache + 6 OTLP callers
    const patchEdit = await client.callTool({
      name: 'naksa_diagram_edit',
      arguments: {
        path: 'patch-demo.naksa',
        patch: [
          '+ [db] redis: Redis Cache @core ~near(orders, 0, 120)',
          '+ s3: Auth Service',
          '+ s4: Shipping Service',
          '+ s5: Cart Service',
          '+ s6: Email Service',
          'Orders API ~> redis: Cache Lookup',
          'gw ~> otel: OTLP',
          'orders ~> otel: OTLP',
          'billing ~> otel: OTLP',
          's3 ~> otel: OTLP',
          's4 ~> otel: OTLP',
          's5 ~> otel: OTLP',
          's6 ~> otel: OTLP',
        ].join('\n'),
      },
    });
    expect(patchEdit.isError).toBeFalsy();
    const patchEditPayload = JSON.parse((patchEdit.content as Array<{ text: string }>)[0].text);
    expect(patchEditPayload.addedNodeIds).toContain('redis');

    const backplanePng = await client.callTool({
      name: 'naksa_diagram_render',
      arguments: {
        path: 'patch-demo.naksa',
        format: 'png',
        backplane: 'badges',
      },
    });
    expect(backplanePng.isError).toBeFalsy();
    const bpMeta = JSON.parse((backplanePng.content as Array<{ text: string }>)[0].text);
    expect(bpMeta.foldedBackplaneSinks).toHaveLength(1);
    expect(bpMeta.foldedBackplaneSinks[0].callerCount).toBeGreaterThanOrEqual(6);

    // Verify `--profile core` exposes exactly 6 hyper-lean agent tools (< 1,400 schema tokens)
    const coreTransport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH, '--profile', 'core'],
      env: {
        ...process.env,
        NAKSA_ROOT: tmpDir,
        NAKSA_CREDENTIALS_PATH: credsPath,
        NAKSA_API_KEY: '',
      },
    });
    const coreClient = new Client({ name: 'naksa-core-profile-test', version: '0.1.0' }, { capabilities: {} });
    await coreClient.connect(coreTransport);
    try {
      const coreTools = await coreClient.listTools();
      expect(coreTools.tools).toHaveLength(6);
      const schemaChars = JSON.stringify(coreTools.tools).length;
      expect(schemaChars).toBeLessThan(6500);
    } finally {
      await coreClient.close().catch(() => {});
    }
  });
});

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { WorkspaceSandbox, executeTool } from '../src/index.js';

describe('Offline-Guarantee: zero network calls for all local MCP tools', () => {
  let tmpDir: string;
  let origFetch: typeof globalThis.fetch;
  let origHttpRequest: typeof http.request;
  let origHttpGet: typeof http.get;
  let origHttpsRequest: typeof https.request;
  let origHttpsGet: typeof https.get;
  let networkAttempts: string[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-offline-test-'));
    networkAttempts = [];

    origFetch = globalThis.fetch;
    origHttpRequest = http.request;
    origHttpGet = http.get;
    origHttpsRequest = https.request;
    origHttpsGet = https.get;

    const fail = (kind: string) => (...args: unknown[]) => {
      networkAttempts.push(`${kind}(${String(args[0])})`);
      throw new Error(`NETWORK_FORBIDDEN: ${kind} must not be called by local tools`);
    };

    globalThis.fetch = fail('fetch') as unknown as typeof globalThis.fetch;
    http.request = fail('http.request') as unknown as typeof http.request;
    http.get = fail('http.get') as unknown as typeof http.get;
    https.request = fail('https.request') as unknown as typeof https.request;
    https.get = fail('https.get') as unknown as typeof https.get;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    http.request = origHttpRequest;
    http.get = origHttpGet;
    https.request = origHttpsRequest;
    https.get = origHttpsGet;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs every local diagram, note, pdf, and auth_status tool with 0 network calls', async () => {
    const sandbox = new WorkspaceSandbox(tmpDir);

    // Seed two small PDFs locally
    const pdf1 = await PDFDocument.create();
    pdf1.addPage([500, 700]);
    pdf1.addPage([500, 700]);
    fs.writeFileSync(path.join(tmpDir, 'a.pdf'), await pdf1.save());

    const pdf2 = await PDFDocument.create();
    pdf2.addPage([500, 700]);
    fs.writeFileSync(path.join(tmpDir, 'b.pdf'), await pdf2.save());

    // 1. diagram_create
    const createRes = await executeTool(
      'naksa_diagram_create',
      {
        path: 'arch.naksa',
        title: 'Offline Arch',
        mermaid: 'flowchart LR\n  A[Client] --> B[API]\n  B --> C[(Postgres)]',
      },
      sandbox,
    );
    expect(createRes.isError).toBeUndefined();

    // 2. diagram_read
    const readRes = await executeTool('naksa_diagram_read', { path: 'arch.naksa' }, sandbox);
    expect(readRes.isError).toBeUndefined();
    expect((readRes.content[0] as { text: string }).text).toContain('Offline Arch');

    // 3. diagram_edit
    const editRes = await executeTool(
      'naksa_diagram_edit',
      {
        path: 'arch.naksa',
        ops: [
          { op: 'addNode', id: 'redis', label: 'Redis', shape: 'database', color: 'rose' },
          { op: 'connect', from: 'B', to: 'redis', label: 'Cache' },
        ],
      },
      sandbox,
    );
    expect(editRes.isError).toBeUndefined();

    // 4. diagram_render (svg, png, pdf)
    const svgRes = await executeTool('naksa_diagram_render', { path: 'arch.naksa', format: 'svg' }, sandbox);
    expect(svgRes.isError).toBeUndefined();
    expect(fs.existsSync(path.join(tmpDir, 'arch.svg'))).toBe(true);

    const pngRes = await executeTool('naksa_diagram_render', { path: 'arch.naksa', format: 'png' }, sandbox);
    expect(pngRes.isError).toBeUndefined();
    expect(pngRes.content).toHaveLength(2);
    expect(pngRes.content[1].type).toBe('image');

    const pdfRenderRes = await executeTool('naksa_diagram_render', { path: 'arch.naksa', format: 'pdf' }, sandbox);
    expect(pdfRenderRes.isError).toBeUndefined();
    expect(fs.existsSync(path.join(tmpDir, 'arch.pdf'))).toBe(true);

    const htmlRenderRes = await executeTool('naksa_diagram_render', { path: 'arch.naksa', format: 'html' }, sandbox);
    expect(htmlRenderRes.isError).toBeUndefined();
    expect(fs.existsSync(path.join(tmpDir, 'arch.html'))).toBe(true);

    const simLocalRes = await executeTool('naksa_diagram_simulate', { path: 'arch.naksa', failedNodeId: 'C' }, sandbox);
    expect(simLocalRes.isError).toBeUndefined();

    // 5. diagram_convert (naksa -> mermaid -> naksa, naksa -> drawio -> naksa)
    const toMmd = await executeTool(
      'naksa_diagram_convert',
      { inputPath: 'arch.naksa', outputPath: 'arch.mmd', to: 'mermaid' },
      sandbox,
    );
    expect(toMmd.isError).toBeUndefined();

    const toDrawio = await executeTool(
      'naksa_diagram_convert',
      { inputPath: 'arch.naksa', outputPath: 'arch.drawio', to: 'drawio' },
      sandbox,
    );
    expect(toDrawio.isError).toBeUndefined();

    const fromDrawio = await executeTool(
      'naksa_diagram_convert',
      { inputPath: 'arch.drawio', outputPath: 'reimported.naksa', to: 'naksa' },
      sandbox,
    );
    expect(fromDrawio.isError).toBeUndefined();

    // 6. diagram_list
    const listRes = await executeTool('naksa_diagram_list', {}, sandbox);
    expect(listRes.isError).toBeUndefined();
    expect((listRes.content[0] as { text: string }).text).toContain('reimported.naksa');

    // 7 & 8. note_create & note_append
    const noteCreate = await executeTool(
      'naksa_note_create',
      { path: 'notes/design.md', title: 'Design Doc', body: 'Initial overview.', diagramPath: '../arch.svg' },
      sandbox,
    );
    expect(noteCreate.isError).toBeUndefined();

    const noteAppend = await executeTool(
      'naksa_note_append',
      { path: 'notes/design.md', heading: 'Caching', content: 'Added Redis cache.' },
      sandbox,
    );
    expect(noteAppend.isError).toBeUndefined();

    // 9..14. PDF tools
    expect((await executeTool('naksa_pdf_info', { path: 'a.pdf' }, sandbox)).isError).toBeUndefined();
    expect(
      (await executeTool('naksa_pdf_merge', { inputPaths: ['a.pdf', 'b.pdf'], outputPath: 'merged.pdf' }, sandbox))
        .isError,
    ).toBeUndefined();
    expect(
      (await executeTool('naksa_pdf_split', { path: 'merged.pdf', pageRanges: '1,3', outputPath: 'split.pdf' }, sandbox))
        .isError,
    ).toBeUndefined();
    expect(
      (await executeTool('naksa_pdf_rotate', { path: 'split.pdf', degrees: 90, outputPath: 'rot.pdf' }, sandbox))
        .isError,
    ).toBeUndefined();
    expect(
      (
        await executeTool(
          'naksa_pdf_stamp_signature',
          { path: 'rot.pdf', signerName: 'Local User', outputPath: 'signed.pdf' },
          sandbox,
        )
      ).isError,
    ).toBeUndefined();
    expect(
      (
        await executeTool(
          'naksa_pdf_watermark',
          { path: 'signed.pdf', text: 'DRAFT', outputPath: 'watermarked.pdf' },
          sandbox,
        )
      ).isError,
    ).toBeUndefined();

    // 15. auth_status (local only)
    const authRes = await executeTool('naksa_auth_status', {}, sandbox);
    expect(authRes.isError).toBeUndefined();

    // Seed a docker-compose.yml for local ingestion & drift checks
    fs.writeFileSync(
      path.join(tmpDir, 'docker-compose.yml'),
      [
        'services:',
        '  api:',
        '    image: node:22',
        '    depends_on:',
        '      - db',
        '      - redis',
        '  db:',
        '    image: postgres:16',
        '  redis:',
        '    image: redis:7',
      ].join('\n'),
      'utf8',
    );

    // 16. naksa_model_ingest
    const ingestRes = await executeTool(
      'naksa_model_ingest',
      { subpath: '.', view: 'container', outputPath: 'ingested.naksa' },
      sandbox,
    );
    expect(ingestRes.isError).toBeUndefined();
    const ingestJson = JSON.parse((ingestRes.content[0] as { text: string }).text);
    expect(ingestJson.elementsCount).toBeGreaterThanOrEqual(3);
    expect(fs.existsSync(path.join(tmpDir, 'ingested.naksa'))).toBe(true);

    // 17. naksa_layout_optimize
    const optRes = await executeTool(
      'naksa_layout_optimize',
      { path: 'ingested.naksa', algorithm: 'auto', direction: 'LR' },
      sandbox,
    );
    expect(optRes.isError).toBeUndefined();
    const optJson = JSON.parse((optRes.content[0] as { text: string }).text);
    expect(['elk', 'sugiyama']).toContain(optJson.engineUsed);
    expect(optJson.score.overallScore).toBeGreaterThan(0);

    // 18. naksa_diagram_critique
    const critiqueRes = await executeTool('naksa_diagram_critique', { path: 'ingested.naksa' }, sandbox);
    expect(critiqueRes.isError).toBeUndefined();
    const critiqueJson = JSON.parse((critiqueRes.content[0] as { text: string }).text);
    expect(typeof critiqueJson.score).toBe('number');
    expect(Array.isArray(critiqueJson.issues)).toBe(true);

    // 19. naksa_drift_check
    const driftRes = await executeTool(
      'naksa_drift_check',
      { path: 'ingested.naksa', subpath: '.' },
      sandbox,
    );
    expect(driftRes.isError).toBeUndefined();
    const driftJson = JSON.parse((driftRes.content[0] as { text: string }).text);
    expect(driftJson.driftScore).toBe(0);
    expect(driftJson.markdownReport).toContain('Architecture Drift Report');

    // 20. naksa_diagram_import_any (D2)
    const importAnyRes = await executeTool(
      'naksa_diagram_import_any',
      {
        input: 'direction: right\ngateway: API Gateway\nworker: Payment Worker\ngateway -> worker: gRPC',
        outputPath: 'imported-d2.naksa',
      },
      sandbox,
    );
    expect(importAnyRes.isError).toBeUndefined();
    const importAnyJson = JSON.parse((importAnyRes.content[0] as { text: string }).text);
    expect(importAnyJson.detectedFormat).toBe('d2');
    expect(importAnyJson.nodeCount).toBe(2);

    // 21. naksa_diagram_export_any (d2, plantuml, svg)
    const exportD2Res = await executeTool(
      'naksa_diagram_export_any',
      { path: 'imported-d2.naksa', format: 'd2', outputPath: 'out.d2' },
      sandbox,
    );
    expect(exportD2Res.isError).toBeUndefined();
    expect(fs.existsSync(path.join(tmpDir, 'out.d2'))).toBe(true);

    const exportPumlRes = await executeTool(
      'naksa_diagram_export_any',
      { path: 'imported-d2.naksa', format: 'plantuml' },
      sandbox,
    );
    expect(exportPumlRes.isError).toBeUndefined();
    expect((exportPumlRes.content[0] as { text: string }).text).toContain('@startuml');

    // 22. naksa_icon_search
    const iconRes = await executeTool('naksa_icon_search', { query: 'postgres' }, sandbox);
    expect(iconRes.isError).toBeUndefined();
    const iconJson = JSON.parse((iconRes.content[0] as { text: string }).text);
    expect(iconJson.totalMatches).toBeGreaterThan(0);

    // 23. naksa_explain_diagram
    const explainRes = await executeTool('naksa_explain_diagram', { path: 'ingested.naksa' }, sandbox);
    expect(explainRes.isError).toBeUndefined();
    const explainJson = JSON.parse((explainRes.content[0] as { text: string }).text);
    expect(explainJson.walkthrough).toContain('Layout quality score');

    // Sandbox security: reject .. escape and symlinks pointing outside root
    const escapeRes = await executeTool('naksa_diagram_read', { path: '../etc/passwd' }, sandbox);
    expect(escapeRes.isError).toBe(true);

    const outsideFile = path.join(os.tmpdir(), `naksa-outside-${Date.now()}.naksa`);
    fs.writeFileSync(outsideFile, '{}');
    const symlinkPath = path.join(tmpDir, 'evil.naksa');
    fs.symlinkSync(outsideFile, symlinkPath);
    try {
      const symlinkRes = await executeTool('naksa_diagram_read', { path: 'evil.naksa' }, sandbox);
      expect(symlinkRes.isError).toBe(true);
    } finally {
      fs.unlinkSync(outsideFile);
    }

    // ZERO network calls across all 23 local tools!
    expect(networkAttempts).toEqual([]);
  });
});

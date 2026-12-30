#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { getAuthStatus, loginWithBrowserPkce, logout } from '@naksa/auth';
import { mergeNaksaBoards, parseNaksaFile, serializeNaksaFile } from '@naksa/engine';
import { createNaksaMcpServer } from './server.js';
import { startNaksaMcpHttpSidecar } from './httpSidecar.js';
import { WorkspaceSandbox } from './sandbox.js';
import { executeTool } from './tools.js';

interface ParsedFlags {
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedFlags {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx > 2) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (token.startsWith('-') && token.length === 2) {
      const key = token.slice(1);
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function extractToolJson(res: { content: Array<{ type: string; text?: string }>; isError?: boolean }): Record<string, unknown> {
  const firstText = res.content.find((c) => c.type === 'text' && typeof c.text === 'string')?.text ?? '{}';
  const parsed = JSON.parse(firstText) as Record<string, unknown>;
  if (res.isError) {
    throw new Error(typeof parsed.error === 'string' ? parsed.error : firstText);
  }
  return parsed;
}

const FORMAT_EXT: Record<string, string> = {
  naksa: '.naksa',
  mermaid: '.mmd',
  d2: '.d2',
  plantuml: '.puml',
  structurizr: '.dsl',
  dot: '.dot',
  excalidraw: '.excalidraw',
  drawio: '.drawio',
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const parsedTop = parseArgs(args);
  const wsFlag = parsedTop.flags.workspace || parsedTop.flags.root;
  if (typeof wsFlag === 'string' && wsFlag.trim()) {
    const resolvedWs = path.resolve(wsFlag.trim());
    process.env.NAKSA_ROOT = resolvedWs;
    if (fs.existsSync(resolvedWs)) {
      try {
        process.chdir(resolvedWs);
      } catch {
        // Ignore chdir errors when sandboxed
      }
    }
  }
  const cmd = parsedTop.positional[0];

  if (cmd === 'login') {
    process.stderr.write('Opening browser for Naksa sign-in (PKCE)...\n');
    const status = await loginWithBrowserPkce({ clientName: 'mcp' });
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    return;
  }

  if (cmd === 'logout') {
    const result = logout();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (cmd === 'status') {
    const sandbox = new WorkspaceSandbox();
    const status = {
      ...getAuthStatus(),
      workspaceRoot: sandbox.rootDir,
    };
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    return;
  }

  if (cmd === 'ingest') {
    const { positional, flags } = parseArgs(args.slice(1));
    const sandbox = new WorkspaceSandbox();
    const subpath = positional[0] || '.';
    const outputPath =
      typeof flags.out === 'string'
        ? flags.out
        : typeof flags.o === 'string'
          ? flags.o
          : 'architecture.naksa';
    const view =
      flags.view === 'deployment' || flags.view === 'context' ? flags.view : 'container';
    const granularity =
      flags.granularity === 'module' || flags.granularity === 'service'
        ? flags.granularity
        : 'auto';
    const res = await executeTool(
      'naksa_model_ingest',
      { subpath, outputPath, view, granularity },
      sandbox,
    );
    const payload = extractToolJson(res as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  if (cmd === 'lint') {
    const { positional, flags } = parseArgs(args.slice(1));
    const target = positional[0];
    if (!target) {
      throw new Error('Usage: naksa-mcp lint <file.naksa> [--strict]');
    }
    const sandbox = new WorkspaceSandbox();
    const res = await executeTool('naksa_diagram_critique', { path: target }, sandbox);
    const payload = extractToolJson(res as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    const issues = Array.isArray(payload.issues)
      ? (payload.issues as Array<{ severity?: string }>)
      : [];
    const errorCount = issues.filter((i) => i.severity === 'error').length;
    if (flags.strict && errorCount > 0) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'drift') {
    const { positional, flags } = parseArgs(args.slice(1));
    const target = positional[0];
    if (!target) {
      throw new Error('Usage: naksa-mcp drift <file.naksa> [dir]');
    }
    const subpath = positional[1] || '.';
    const sandbox = new WorkspaceSandbox();
    const res = await executeTool(
      'naksa_drift_check',
      { path: target, subpath, autoApply: Boolean(flags.apply || flags['auto-apply']) },
      sandbox,
    );
    const payload = extractToolJson(res as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    process.stdout.write(`${String(payload.markdownReport ?? '')}\n`);
    return;
  }

  if (cmd === 'render') {
    const { positional, flags } = parseArgs(args.slice(1));
    const target = positional[0];
    if (!target) {
      throw new Error('Usage: naksa-mcp render <file.naksa> [--format svg|png|pdf|html] [--out <path>]');
    }
    const format =
      flags.format === 'png' ||
      flags.format === 'pdf' ||
      flags.format === 'html' ||
      flags.format === 'svg'
        ? flags.format
        : 'svg';
    const outputPath =
      typeof flags.out === 'string'
        ? flags.out
        : typeof flags.o === 'string'
          ? flags.o
          : undefined;
    const sandbox = new WorkspaceSandbox();
    const res = await executeTool(
      'naksa_diagram_render',
      { path: target, format, ...(outputPath ? { outputPath } : {}) },
      sandbox,
    );
    const payload = extractToolJson(res as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  if (cmd === 'simulate') {
    const { positional, flags } = parseArgs(args.slice(1));
    const target = positional[0];
    if (!target) {
      throw new Error('Usage: naksa-mcp simulate <file.naksa> [--kill <nodeId>]');
    }
    const failedNodeId = typeof flags.kill === 'string' ? flags.kill : undefined;
    const sandbox = new WorkspaceSandbox();
    const res = await executeTool(
      'naksa_diagram_simulate',
      { path: target, ...(failedNodeId ? { failedNodeId } : {}) },
      sandbox,
    );
    const payload = extractToolJson(res as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  if (cmd === 'convert') {
    const { positional, flags } = parseArgs(args.slice(1));
    const inputFile = positional[0];
    const to = typeof flags.to === 'string' ? flags.to.toLowerCase() : '';
    if (!inputFile || !to) {
      throw new Error(
        'Usage: naksa-mcp convert <inputFile> --to <mermaid|d2|plantuml|structurizr|dot|excalidraw|drawio|naksa> [--out <path>]',
      );
    }
    const ext = FORMAT_EXT[to];
    if (!ext) {
      throw new Error(
        `Unsupported --to format "${to}". Expected one of: ${Object.keys(FORMAT_EXT).join(', ')}`,
      );
    }
    const sandbox = new WorkspaceSandbox();
    const parsedIn = path.parse(inputFile);
    const outPath =
      typeof flags.out === 'string'
        ? flags.out
        : typeof flags.o === 'string'
          ? flags.o
          : path.join(parsedIn.dir, `${parsedIn.name}${ext}`);
    const res = await executeTool(
      'naksa_diagram_convert',
      { inputPath: inputFile, outputPath: outPath, to },
      sandbox,
    );
    const payload = extractToolJson(res as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  if (cmd === 'merge') {
    const { positional, flags } = parseArgs(args.slice(1));
    const fileA = positional[0];
    const fileB = positional[1];
    if (!fileA || !fileB) {
      throw new Error('Usage: naksa-mcp merge <fileA.naksa> <fileB.naksa> [--out <merged.naksa>]');
    }
    const sandbox = new WorkspaceSandbox();
    const absA = sandbox.resolveReadPath(fileA);
    const absB = sandbox.resolveReadPath(fileB);
    const docA = parseNaksaFile(fs.readFileSync(absA, 'utf8'));
    const docB = parseNaksaFile(fs.readFileSync(absB, 'utf8'));
    const merged = mergeNaksaBoards(docA, docB);
    const outRel =
      typeof flags.out === 'string'
        ? flags.out
        : typeof flags.o === 'string'
          ? flags.o
          : fileA;
    const absOut = sandbox.resolveWritePath(outRel);
    fs.writeFileSync(absOut, serializeNaksaFile(merged), 'utf8');
    process.stdout.write(
      `${JSON.stringify(
        {
          path: sandbox.toRelative(absOut),
          hlc: merged.meta.hlc,
          nodeCount: merged.snapshot.diagramNodes.length,
          edgeCount: merged.snapshot.connectors.length,
          pinnedCount: merged.meta.pinnedNodeIds?.length ?? 0,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  if (cmd === 'serve-http') {
    const { flags } = parseArgs(args.slice(1));
    const host = typeof flags.host === 'string' ? flags.host : (process.env.NAKSA_MCP_HTTP_HOST || '127.0.0.1');
    const port = typeof flags.port === 'string' ? Number(flags.port) : Number(process.env.NAKSA_MCP_HTTP_PORT || '8089');
    const tenantsRoot =
      typeof flags['tenants-root'] === 'string'
        ? flags['tenants-root']
        : (process.env.NAKSA_MCP_TENANTS_ROOT || path.join(process.cwd(), '.naksa-mcp-tenants'));
    const internalSecret =
      typeof flags.secret === 'string' ? flags.secret : (process.env.NAKSA_INTERNAL_SECRET || '');
    const profileFlag = flags.profile === 'core' ? 'core' : 'full';
    const started = await startNaksaMcpHttpSidecar({
      host,
      port,
      tenantsRoot,
      internalSecret,
      profile: profileFlag,
    });
    process.stderr.write(`naksa-mcp-http listening on http://${started.host}:${started.port}/rpc\n`);
    return;
  }

  if (parsedTop.flags.version || parsedTop.flags.v || cmd === 'version') {
    process.stdout.write('2.2.1\n');
    return;
  }

  if (parsedTop.flags.help || parsedTop.flags.h || cmd === 'help') {
    process.stdout.write(
      [
        'naksa-mcp v2.2.1 — Local-first MCP server & CLI for Naksa diagrams, architecture ingestion, notes, and offline PDF tools',
        '',
        'Usage:',
        '  naksa-mcp                                                Start the MCP stdio server (default)',
        '  naksa-mcp ingest [dir] [--out architecture.naksa] [--view container|deployment|context]',
        '                                                           Ingest codebase/infra into a .naksa architecture diagram',
        '  naksa-mcp lint <file.naksa> [--strict]                   Score layout & run STRIDE/architecture lint (JSON)',
        '  naksa-mcp simulate <file.naksa> [--kill <nodeId>]        Run reverse-sync vs async outage blast-radius simulation',
        '  naksa-mcp drift <file.naksa> [dir] [--apply]             Detect or auto-reconcile architecture drift',
        '  naksa-mcp merge <a.naksa> <b.naksa> [--out <out.naksa>]  Merge concurrent .naksa replicas via Hybrid Logical Clocks',
        '  naksa-mcp render <file.naksa> [--format svg|png|pdf|html] [--out <path>]',
        '                                                           Render a .naksa diagram locally',
        '  naksa-mcp convert <inputFile> --to <format> [--out <path>]',
        '                                                           Convert between naksa, mermaid, d2, plantuml, structurizr, dot, excalidraw, drawio',
        '  naksa-mcp login                                          Sign in via browser PKCE (only needed for naksa_share)',
        '  naksa-mcp logout                                         Clear stored Naksa credentials',
        '  naksa-mcp status                                         Print auth status and workspace root as JSON',
        '',
        'Environment:',
        '  NAKSA_ROOT              Workspace root directory (defaults to cwd)',
        '  NAKSA_API_KEY           Optional API key for cloud share tools',
        '  NAKSA_CREDENTIALS_PATH  Optional override for ~/.naksa/credentials.json',
      ].join('\n') + '\n',
    );
    return;
  }

  // Ensure fs is referenced cleanly if needed; default: start MCP stdio server
  void fs;
  const profileFlag =
    parsedTop.flags.profile === 'core' || process.env.NAKSA_TOOL_PROFILE === 'core'
      ? 'core'
      : 'full';
  const server = createNaksaMcpServer({ profile: profileFlag });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`naksa-mcp error: ${(err as Error).stack || String(err)}\n`);
  process.exit(1);
});

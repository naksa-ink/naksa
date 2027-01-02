import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'publish', 'naksa-mcp', 'dist');

fs.mkdirSync(OUT_DIR, { recursive: true });

const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node18',
  external: ['@resvg/resvg-js'],
  logLevel: 'info',
};

// 1. CLI & MCP stdio binary (strip source file's shebang if duplicated by esbuild; packages/mcp/src/cli.ts already starts with #!/usr/bin/env node)
await esbuild.build({
  ...sharedOptions,
  entryPoints: [path.join(ROOT, 'packages/mcp/src/cli.ts')],
  outfile: path.join(OUT_DIR, 'cli.cjs'),
  format: 'cjs',
});
fs.chmodSync(path.join(OUT_DIR, 'cli.cjs'), 0o755);

// 2. Programmatic ESM & CJS library entrypoints so `import { ... } from 'naksa-mcp'` exposes all engine, codec, ingest, and MCP functions
await esbuild.build({
  ...sharedOptions,
  entryPoints: [path.join(ROOT, 'packages/mcp/src/index.ts')],
  outfile: path.join(OUT_DIR, 'index.mjs'),
  format: 'esm',
});

await esbuild.build({
  ...sharedOptions,
  entryPoints: [path.join(ROOT, 'packages/mcp/src/index.ts')],
  outfile: path.join(OUT_DIR, 'index.cjs'),
  format: 'cjs',
});

console.log('Bundled naksa-mcp@2.3.2 dist/{cli.cjs,index.mjs,index.cjs} in', OUT_DIR);

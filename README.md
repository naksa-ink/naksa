<div align="center">

<img src="https://naksa.ink/assets/favicon.svg" width="64" height="64" alt="Naksa Logo" />

# Naksa (`naksa-mcp` & `@naksa/engine`)

**Deterministic C4 & Software Architecture Diagramming Engine + Local-First MCP Server for Coding Agents**

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](./LICENSE)
[![npm naksa-mcp](https://img.shields.io/npm/v/naksa-mcp?style=flat-square&logo=npm&label=naksa-mcp)](https://www.npmjs.com/package/naksa-mcp)
[![Engine Tests](https://img.shields.io/badge/Vitest-70%2F70%20passing-0284c7?style=flat-square)](./devtools)
[![Glama MCP](https://img.shields.io/badge/Glama-MCP%20Server-6366f1?style=flat-square)](https://glama.ai/mcp/servers/naksa-ink/naksa)
[![Live Whiteboard](https://img.shields.io/badge/Live%20Canvas-app.naksa.ink-059669?style=flat-square)](https://app.naksa.ink/whiteboard)
[![VS Code](https://img.shields.io/badge/VS%20Code-Extension-007acc?style=flat-square&logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=naksa.naksa-canvas)
[![Research](https://img.shields.io/badge/Technical%20Reports-naksa.ink%2Fresearch-4f46e5?style=flat-square)](https://naksa.ink/research)

*Give Claude Code, Cursor, Antigravity, and Windsurf a persistent, coordinate-preserving `.naksa` spatial graph with multi-solver ELK + Sugiyama layout, sweep-line A\* orthogonal routing, geometric critique, and single-pass outage reachability simulation — zero API keys, zero network calls required.*

</div>

---

## Install in 10 Seconds

**Claude Code:**
```bash
claude mcp add naksa -- npx -y naksa-mcp
```

**Cursor / Claude Desktop / Windsurf / Antigravity (`mcp_config.json` or `.cursor/mcp.json`):**
```json
{
  "mcpServers": {
    "naksa": {
      "command": "npx",
      "args": ["-y", "naksa-mcp"]
    }
  }
}
```

Or run directly from source in this repository:
```bash
cd devtools && npm install && npm test
```

---

## Why `naksa-mcp` Exists: Raw Mermaid Collapses Above ~20 Nodes

When LLMs regenerate raw Mermaid or SVG text on microservice topologies, global rank reassignment scrambles existing node positions on every edit and produces dense edge-crossing hairballs with zero geometric feedback to the agent.

<p align="center">
  <img src="docs/otel-4way-comparison.png" alt="OpenTelemetry 25-Service Demo: Raw Mermaid (31 crossings) vs Naksa Engine (0 crossings + backplane badges)" width="100%" />
</p>

**25-Service OpenTelemetry Demo (`devtools/benchmarks`):**
- **Raw Mermaid (`dagre`):** `31` edge crossings, overlapping edge labels, and unaligned container ranks.
- **`@naksa/engine` (`v2.3.0`):** **`0` edge crossings**, `0` node overlaps, automatic fan-in **backplane badges** for high-in-degree telemetry/logging sinks (`otel-collector`, `kafka`), orthogonal trunk bundling, and coordinate-pinned incremental edits (`0 px` displacement on pinned nodes by construction).

<p align="center">
  <img src="docs/sock-shop-blueprint.png" alt="Weaveworks Sock Shop Microservices rendered by @naksa/engine" width="88%" />
</p>

---

## Core Capabilities (`naksa-mcp@2.3.0` — 27 MCP Tools)

1. **Incremental Patch Micro-DSL (`naksa_diagram_edit`):**
   - Mutate persistent `.naksa` boards (`addNode`, `updateNode`, `removeNode`, `addEdge`, `updateEdge`, `removeEdge`, `pinNodes`, `groupNodes`, `reLayout`) with incremental `FastNodeIndex` maps (`126.4 ms` for a 500-op burst patch).
   - Auto-resolves human node names to internal IDs and accepts shorthand properties (`kind`, `subtitle`, `zone`, `tech`, `dashed`).
2. **Multi-Solver Layout & Sweep-Line A\* Orthogonal Routing (`naksa_layout_optimize`):**
   - Evaluates candidate layouts across `elkjs` layered configurations and deterministic Sugiyama ordering under a unified aesthetic loss objective (containment violations, node overlaps, segment intersections, bend count, label collisions, and aspect ratio).
   - Visibility-grid A\* connector routing with X-sorted binary-searched crossing bridges ($O(S \log S + k)$) and shared trunk bundling.
3. **Deterministic Geometric & Architectural Critique (`naksa_diagram_critique`, `naksa_drift_check`):**
   - Spatial-hash overlap/collision detection, iterative heap-stack 3-color DFS cycle detection (verified zero stack overflow up to `15,000`-node chain depth), SPOF and trust-boundary lint checks, and translation-aligned mental-map drift measurement.
4. **Outage Blast-Radius Simulation (`naksa_diagram_simulate`):**
   - Single-pass integer-indexed visited-stamp BFS (`rankNodeOutages`) ranks every service by downstream impact and resilience score (`11.2 ms` across `1,000` nodes / `2,200` edges; `20.0 ms` across `2,000` nodes).
5. **Polyglot Codebase Ingestion (`naksa_model_ingest`):**
   - Static AST/manifest extraction for TypeScript/JavaScript, Python, Go, Rust, Docker Compose, Kubernetes YAML, and Terraform HCL directly into C4 container/component `.naksa` boards.
6. **8-Format Bidirectional Codecs & Interactive HTML Blueprints (`naksa_diagram_convert`, `naksa_diagram_render`):**
   - Import and export across `naksa`, `mermaid`, `d2`, `plantuml`, `structurizr`, `dot` (Graphviz), `excalidraw`, and `drawio`, plus standalone zero-dependency SVG and interactive 2D/orthographic-3D HTML Living Blueprints.
7. **Concurrent Hybrid Logical Clock Merge & Local PDF/Notes Utilities:**
   - Causally ordered HLC merge for concurrent human + agent `.naksa` edits, plus offline Markdown note creation and local PDF merge/split/rotate/watermark/signature-stamping (`@naksa/pdf-local`).

---

## Verified Engine Performance (`v2.3.0`, Apple M3 Pro 18 GB, Node v22)

All benchmarks and Paper 2 evaluation tables are reproducible from committed scripts in `./devtools`:

| Operation | Scale | Median Latency (`v2.3.0`) | Notes |
| --- | --- | ---: | --- |
| `naksa_diagram_edit` (500-op patch burst) | `500` ops | `126.4 ms` | Incremental `FastNodeIndex` + $O(N)$ containment check |
| `naksa_diagram_critique` (spatial hash + sweep-line + lint) | `1,000` nodes / `2,200` edges | `22.7 ms` | 256 px uniform grid hash + 1D X-interval sweep-line |
| `naksa_diagram_simulate` (`rankNodeOutages` all-nodes BFS) | `1,000` nodes / `2,200` edges | `11.2 ms` | Zero-allocation `Int32Array` visited-stamp BFS (`20.0 ms` at `2,000` nodes) |
| `routeAllConnectors` (visibility-grid A\* + bridge sweep) | `500` nodes / `1,100` edges | `98.8 ms` | Local corridor obstacle filtering + $O(S \log S + k)$ bridges |
| `layoutWithOptimization` (full ELK + A\* + scoring) | `500` nodes / `1,100` edges | `940.1 ms` | `182.9 ms` at `100` nodes / `220` edges |
| Interactive Web Worker Canvas ([app.naksa.ink/whiteboard](https://app.naksa.ink/whiteboard)) | `165`–`330` nodes (`1,100` max tested) | `118–120 FPS` pan/zoom | `54 FPS` & `236 ms` mount at `1,100` nodes via ES-module Web Worker |

Reproduce the benchmark suite locally:
```bash
cd devtools
npm install
npm test
npm run bench:paper2
```

---

## Repository Structure & Open-Core Model

Naksa follows a transparent **open-core** architecture: every developer tool, engine package, codec, browser/IDE extension, and benchmark script in this repository is **100% open-source under the MIT License**, while Naksa Cloud (`app.naksa.ink`), native desktop/mobile apps, and sealed multi-tenant server images fund ongoing engineering.

| Path / Distribution | What It Contains | License |
| --- | --- | --- |
| [`./devtools`](./devtools) | Full TypeScript monorepo: `@naksa/engine`, `@naksa/codecs`, `@naksa/ingest`, `@naksa/icons`, `@naksa/pdf-local`, `@naksa/auth`, `naksa-mcp`, Vitest suite (`64/64`), and benchmark scripts | [MIT](./LICENSE) |
| [`./mcp-server`](./mcp-server) | Published `naksa-mcp` CLI & SDK package (`npx -y naksa-mcp`) | [MIT](./LICENSE) |
| [`./vscode-extension`](./vscode-extension) | Naksa Studio sidebar & `.naksa`/`.mmd` launcher for VS Code & Cursor | [MIT](./LICENSE) |
| [`./chrome-extension`](./chrome-extension), [`./firefox-extension`](./firefox-extension) | Local-first browser extension for diagram rendering & client-side PDF tools | [MIT](./LICENSE) |
| [`./research`](./research) | Technical report artifacts and reproducibility manifests ([naksa.ink/research](https://naksa.ink/research)) | [MIT](./LICENSE) |
| [`docker-compose.yml`](./docker-compose.yml) & [`./scripts/self-host.sh`](./scripts/self-host.sh) | Self-hosted Docker Community Edition launcher (`naksa-web`, `naksa-core`, `naksa-media`, `naksa-bots` air-gapped server stack with PAdES X.509 PDF signing, CRDT real-time sync, and local Ollama support) | [Self-Host Community License](./DOCKER-COMMUNITY-LICENSE.md) |

---

## Visual Whiteboard, Native Apps & Self-Hosted Docker Workspace

 `.naksa` files created by `naksa-mcp` open natively with zero conversion loss in the **Naksa Infinite Vector Whiteboard** ([https://app.naksa.ink/whiteboard](https://app.naksa.ink/whiteboard)):

<p align="center">
  <img src="docs/whiteboard.png" alt="Naksa Infinite Vector Whiteboard" width="100%" />
</p>

- **Zero-Login Web Canvas:** Open, drag, auto-layout, critique, and simulate outages on `.naksa` and Mermaid diagrams at [app.naksa.ink/whiteboard](https://app.naksa.ink/whiteboard) (dedicated ES-module Web Worker keeps pan/zoom at 120 FPS).
- **Native Desktop & Mobile Apps:** Silicon-native builds for macOS (Apple Silicon + Intel), Windows (`x64` + `arm64`), iOS/iPadOS, and Android at [naksa.ink/downloads](https://naksa.ink/downloads).
- **10-Second Self-Hosted Docker Edition (Air-Gapped Ready):**
  Run the full workspace (Whiteboard, Markdown Notes + Knowledge Graph, PAdES X.509 PDF Signing, and local Ollama integration) on your own server with `NAKSA_AIR_GAP_MODE=true`:
  ```bash
  curl -fsSL https://raw.githubusercontent.com/naksa-ink/naksa/main/scripts/self-host.sh | bash
  ```
  See the [Self-Hosting Guide](https://naksa.ink/self-hosted) and [DOCKER-COMMUNITY-LICENSE.md](./DOCKER-COMMUNITY-LICENSE.md) (free for personal and internal company deployment; commercial SaaS resale requires a commercial license).

---

## Links & Technical Reports

- **Live Whiteboard (Zero Login):** [https://app.naksa.ink/whiteboard](https://app.naksa.ink/whiteboard)
- **Research & Technical Reports (`NAKSA-TR-2026-01`, `NAKSA-TR-2026-02`):** [https://naksa.ink/research](https://naksa.ink/research)
- **25+ Editable C4, Kubernetes, RAG & MCP Templates:** [https://naksa.ink/templates](https://naksa.ink/templates)
- **npm Package (`naksa-mcp`):** [https://www.npmjs.com/package/naksa-mcp](https://www.npmjs.com/package/naksa-mcp)
- **Developer & MCP Documentation:** [https://naksa.ink/developer-api](https://naksa.ink/developer-api)
- **Native Downloads (macOS, Windows, iOS, Android):** [https://naksa.ink/downloads](https://naksa.ink/downloads)

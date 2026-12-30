# naksa-mcp (v2.2.1)

Local-first Model Context Protocol (MCP) server and programmatic diagram engine for **Naksa** (`@naksa/engine`, `@naksa/codecs`, `@naksa/ingest`, `@naksa/icons`, and `@naksa/pdf-local` bundled).

- **Polyglot codebase & infrastructure architecture recovery (`naksa_model_ingest`):** Recovers layered internal module architectures on single-package repositories (TypeScript/JS + `tsconfig` aliases + barrel forwarding, Python, Go, Rust) via static file-import ASTs, Louvain modularity clustering with directory priors, and Combinatorial Layered Architecture Recovery (LAR) strata with `file:line` dependency witnesses; scans multi-service Docker Compose (with `.env` interpolation and reverse-proxy config upstreams), Kubernetes YAML, Terraform HCL/tfstate, and OpenAPI/AsyncAPI manifests, automatically grouping flat service topologies into `Edge & Ingress`, `Core Services`, `Data & Messaging`, and `Observability & Config` zone frames.
- **Multi-solver layout & edge-disjoint power-confluent orthogonal routing:** Evaluates simultaneous hierarchical ELK, two-level Bento column-rack ELK, and compound Sugiyama layout candidates; coalesces high-fan-in and high-fan-out corridors onto edge-disjoint power-confluent star collector trunks and peripheral telemetry rails with protocol multiplicity badge deduplication (`gRPC · 6×`, `HTTP · 6×`, `OTLP · 14×`) and inline `@2x` PNG rendering (`@resvg/resvg-js`).
- **Incremental `.naksa` state with Hybrid Logical Clocks (HLC) & differential critique:** Applies typed `BoardOp` deltas (`addNode`, `updateNode`, `removeNode`, `connect`, `disconnect`, `relayout`, `setTheme`, `setTitle`), preserves existing node coordinates by default with automatic semi-interactive ELK frame expansion on container saturation, reports differential critique (`newIssues` vs. `preExistingIssueCount`), and supports deterministic multi-writer `.naksa` merges (`naksa-mcp merge`).
- **Deterministic geometry, security, outage & 8-format codecs:** Computes exact 2D segment intersections, AABB node/label overlaps, 3-color DFS cycle detection, security lint rules, reverse-synchronous vs. async-buffered outage reachability (`naksa_diagram_simulate`), workspace drift detection (`naksa_drift_check`), and offline conversion across `naksa`, `mermaid`, `d2`, `plantuml`, `structurizr`, `dot`, `excalidraw`, and `drawio`.

All 24 local diagram, simulation, ingestion, lint, drift, icon, note, and PDF tools run offline with zero network requests and zero sign-in. Sign-in (`npx naksa-mcp login` or `NAKSA_API_KEY`) is required only for the 3 optional cloud share tools (`naksa_share`, `naksa_share_list`, `naksa_share_revoke`).

## Quick Start

### Claude Code
```bash
claude mcp add naksa -- npx -y naksa-mcp
```

### Cursor / Antigravity / Windsurf / Claude Desktop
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

### Programmatic Node.js API
```js
import {
  createBoard,
  applyBoardOps,
  optimizeLayout,
  scoreDiagramLayout,
  lintArchitecture,
  simulateNodeOutage,
  projectSnapshotAtLod,
  mergeNaksaBoards,
  exportDiagram,
  ingestWorkspace,
  detectDrift,
} from 'naksa-mcp';
```

## CLI Subcommands

```bash
# Start MCP stdio server (default)
npx naksa-mcp

# Ingest codebase & infra manifests into a .naksa diagram
npx naksa-mcp ingest [dir] [--out architecture.naksa] [--view container|deployment|context] [--granularity auto|module|service]

# Score layout geometry & run structural/security lint rules
npx naksa-mcp lint <file.naksa> [--strict]

# Run reverse-synchronous vs. async outage reachability & trace discovery
npx naksa-mcp simulate <file.naksa> [--kill <nodeId>]

# Detect or reconcile drift between live workspace manifests and a .naksa board
npx naksa-mcp drift <file.naksa> [dir] [--apply]

# Merge two concurrently edited .naksa files via Hybrid Logical Clocks
npx naksa-mcp merge <fileA.naksa> <fileB.naksa> [--out merged.naksa]

# Render .naksa to SVG, PNG, PDF, or interactive 2D/3D HTML offline
npx naksa-mcp render <file.naksa> [--format svg|png|pdf|html] [--out <path>]

# Convert offline across naksa, mermaid, d2, plantuml, structurizr, dot, excalidraw, drawio
npx naksa-mcp convert <inputFile> --to <format> [--out <path>]
```

## Source Code, Tests & Reproducible Benchmarks

Full TypeScript source (`devtools/packages/*`), Vitest unit & stdio E2E suites, fixtures, and single-command benchmark reproduction scripts (`bash benchmarks/paper2/reproduce_all.sh`) are published in the repository: https://github.com/naksa-ink/naksa (`devtools/`).

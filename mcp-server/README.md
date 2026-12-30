# naksa-mcp (v2.1.0)

Local-first Model Context Protocol (MCP) server and programmatic diagram engine for **Naksa** (`@naksa/engine`, `@naksa/codecs`, `@naksa/ingest`, `@naksa/icons`, and `@naksa/pdf-local` bundled).

- **Incremental `.naksa` state with Hybrid Logical Clocks (HLC):** Applies typed `BoardOp` deltas (`addNode`, `updateNode`, `removeNode`, `connect`, `disconnect`, `relayout`, `setTheme`, `setTitle`), keeps existing positioned node coordinates pinned by default during incremental insertions (`anchorNear` or automatic overlap-avoiding neighbor placement), stamps mutations with Kulkarni et al. (OPODIS 2014) Hybrid Logical Clocks, and supports deterministic multi-writer `.naksa` merges (`naksa-mcp merge`).
- **Dual-solver layout & A* orthogonal routing:** Runs native compound Sugiyama and Eclipse Layout Kernel (`elkjs`) layered layout engines (plus `radial`, `grid`, `sequence`, and ELK semi-interactive mode), routes connectors over a non-uniform Hanan visibility grid, and supports quotient-graph level-of-detail folding (`L1`, `L2`, `L3`) and parallel orthographic 3D SVG rendering.
- **Deterministic geometry, topology, security & outage checks:** Computes exact 2D segment intersections, AABB node/label overlaps, 3-color DFS cycle detection, degree-0 orphan checks, two security lint rules (`STRIDE_DIRECT_DB_ACCESS`, `STRIDE_UNENCRYPTED_EXTERNAL`), and reverse-synchronous vs. async-buffered outage reachability (`naksa_diagram_simulate`).
- **Polyglot repository ingestion & 8-format codecs:** Parses local Docker Compose, Kubernetes YAML, Terraform HCL/tfstate, OpenAPI/AsyncAPI, and source imports to detect and patch diagram drift (`naksa_drift_check`), and converts offline across `naksa`, `mermaid`, `d2`, `plantuml`, `structurizr`, `dot`, `excalidraw`, and `drawio`.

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
npx naksa-mcp ingest [dir] [--out architecture.naksa] [--view container|deployment|context]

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

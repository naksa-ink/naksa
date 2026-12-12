# naksa-mcp (v2.0.0)

Local-first Model Context Protocol (MCP) server & CLI for **Naksa** — ingest real codebases & infrastructure into C4/deployment architecture diagrams, optimize layouts with dual **ELK + Sugiyama** engines, audit diagrams with **STRIDE security & layout linting**, detect architecture drift, convert across **8 diagram formats** (`naksa`, `mermaid`, `d2`, `plantuml`, `structurizr`, `dot`, `excalidraw`, `drawio`), manage Markdown notes, and run offline PDF operations from plain-language prompts in **Claude Code, Claude Desktop, Cursor, Antigravity, Windsurf, or any MCP client**.

**Zero sign-in and zero network calls** for all 23 local diagram, ingestion, critique, drift, icon, note, and PDF tools. Sign-in (`npx naksa-mcp login` or `NAKSA_API_KEY`) is only required for the 3 cloud share tools (`naksa_share`, `naksa_share_list`, `naksa_share_revoke`) on `https://naksa.ink/s/{slug}`.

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

## CLI Subcommands (Local Dev & CI/CD)

```bash
# Start the MCP stdio server (default)
npx naksa-mcp

# Ingest codebase & infra (Compose, Terraform, K8s, OpenAPI/AsyncAPI, TS/Py/Go/Rust/Java)
npx naksa-mcp ingest [dir] [--out architecture.naksa] [--view container|deployment|context]

# Score layout & run STRIDE/architecture lint (exits non-zero with --strict on errors)
npx naksa-mcp lint <file.naksa> [--strict]

# Detect architecture drift between live workspace and curated .naksa board
npx naksa-mcp drift <file.naksa> [dir]

# Render .naksa to SVG, PNG, or PDF offline
npx naksa-mcp render <file.naksa> [--format svg|png|pdf] [--out <path>]

# Convert between naksa, mermaid, d2, plantuml, structurizr, dot, excalidraw, drawio
npx naksa-mcp convert <inputFile> --to <format> [--out <path>]

# Auth (only needed for cloud sharing)
npx naksa-mcp login
npx naksa-mcp logout
npx naksa-mcp status
```

## 26 MCP Tools (23 Local Zero-Network + 3 Optional Cloud Share)

### Diagrams, Ingestion, Layout & Drift (Local)
- `naksa_diagram_create` — Create `.naksa` from Mermaid or nodes/edges with auto-icons & ELK/Sugiyama layout
- `naksa_diagram_read` — Token-efficient summary + Mermaid representation
- `naksa_diagram_edit` — Batch graph edits (`addNode`, `updateNode`, `removeNode`, `connect`, `disconnect`, `relayout`, `setTheme`, `setTitle`)
- `naksa_diagram_render` — Render `.naksa` to SVG, PNG (inline preview), or PDF
- `naksa_diagram_convert` — Offline conversion across all 8 diagram formats
- `naksa_diagram_list` — List `.naksa` boards in workspace
- `naksa_model_ingest` — Scan workspace code & infra into a C4/deployment `.naksa` board with vector icons & optimized layout
- `naksa_layout_optimize` — Dual ELK + Sugiyama (or radial/grid/sequence) layout optimizer with geometric quality scoring
- `naksa_diagram_critique` — Layout quality metrics + STRIDE security & structural architecture lint
- `naksa_drift_check` — Compare live workspace against a curated `.naksa` board (with optional `autoApply`)
- `naksa_diagram_import_any` — Auto-detect & import Mermaid, D2, PlantUML, Structurizr, DOT, Excalidraw, draw.io, or Naksa
- `naksa_diagram_export_any` — Export `.naksa` to Mermaid, D2, PlantUML, Structurizr, DOT, Excalidraw, draw.io, SVG, PNG, or PDF
- `naksa_icon_search` — Search curated AWS, GCP, Azure, K8s, database, AI/ML, and framework vector icons
- `naksa_explain_diagram` — Structured architectural walkthrough (boundaries, components, entrypoints, data flows, STRIDE findings)

### Markdown Notes & Offline PDF Studio (Local)
- `naksa_note_create`, `naksa_note_append`
- `naksa_pdf_info`, `naksa_pdf_merge`, `naksa_pdf_split`, `naksa_pdf_rotate`, `naksa_pdf_stamp_signature`, `naksa_pdf_watermark`
- `naksa_auth_status`

### Optional Cloud Sharing (Sign-In Required)
- `naksa_share`, `naksa_share_list`, `naksa_share_revoke`

Docs & VS Code / Open VSX extension (`naksa-canvas`): https://naksa.ink/developer-api

<div align="center">

<img src="https://naksa.ink/assets/favicon.svg" width="68" height="68" alt="Naksa Logo" />

# Naksa

**Free Self-Hostable PDF Signing (PAdES), Infinite Vector Whiteboard, Local-First MCP Server & Document Workspace**

[![Featured on Product Hunt](https://img.shields.io/badge/Product%20Hunt-Featured-da552f?style=flat-square&logo=producthunt&logoColor=white)](https://www.producthunt.com/products/naksa)
[![Verified on Naksa](https://naksa.ink/badge/verified.svg?label=Local-First%20Studio)](https://naksa.ink)
[![npm naksa-mcp](https://img.shields.io/npm/v/naksa-mcp?style=flat-square&logo=npm&label=naksa-mcp)](https://www.npmjs.com/package/naksa-mcp)
[![25+ Templates](https://img.shields.io/badge/Templates-25%2B%20Free%20Blueprints-1d4ed8?style=flat-square)](https://naksa.ink/templates)
[![Whiteboard](https://img.shields.io/badge/Try%20Whiteboard-Zero%20Login-059669?style=flat-square)](https://app.naksa.ink/whiteboard)
[![PDF Studio](https://img.shields.io/badge/Try%20PDF%20Studio-Zero%20Login-6366f1?style=flat-square)](https://app.naksa.ink/media-studio)
[![VS Code](https://img.shields.io/badge/VS%20Code-Extension-007acc?style=flat-square&logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=naksa.naksa-canvas)

*Replace DocuSign, Draw.io/Lucidchart, and Adobe Acrobat with one fast, privacy-first workspace — `$0` Personal web plan, `npx -y naksa-mcp` local MCP engine, & free self-hosted Docker community edition.*

</div>

---

<p align="center">
  <img src="docs/whiteboard.png" alt="Naksa Vector Whiteboard" width="100%" />
</p>

## What's Inside Naksa

- **Cryptographic PDF Signing (PAdES / X.509) & eSign Envelopes** — Draw or store signatures in an AES-256-GCM encrypted Signature Vault, send multi-party signing links with tamper-evident SHA-256 audit certificates, permanently redact sensitive text, lock PDFs with ISO 32000-2 AES-256 encryption, or compress PDFs under 100 KB.
- **Obstacle-Avoiding Vector Whiteboard & Diagram Studio** — Infinite SVG canvas with visibility-grid **A\* orthogonal connector routing**, bidirectional **Mermaid** & **`.drawio` import**, hand-drawn sketch mode, pressure-sensitive stylus ink, 40+ domain shapes, and [25+ 1-click editable C4, Kubernetes, RAG, MCP, OAuth PKCE & ERD templates](https://naksa.ink/templates).
- **Local-First MCP Server & CLI (`naksa-mcp`)** — 27 MCP tools (24 zero-network offline tools) to ingest TS/Python/Go/Rust/Terraform/K8s codebases into ELK-laid-out C4 diagrams, run **outage reachability simulation & architecture linting**, merge concurrent `.naksa` boards via **Hybrid Logical Clocks**, convert across 8 diagram formats (`mermaid`, `d2`, `plantuml`, `structurizr`, `dot`, `excalidraw`, `drawio`, `naksa`), manage Markdown notes, and stamp/merge/split local PDFs inside Claude Code, Cursor, Antigravity, or Windsurf.
- **Zero-Login Instant Web Tools & Self-Hostable Docker Edition** — Launch [Whiteboard](https://app.naksa.ink/whiteboard) or [PDF Studio](https://app.naksa.ink/media-studio) with zero signup, or run Naksa air-gapped on your own infrastructure with [local Ollama models](https://naksa.ink/ollama-workspace).

<p align="center">
  <img src="docs/pdf-sign.png" alt="Naksa Cryptographic PDF Signing" width="49%" />
  <img src="docs/workspace.png" alt="Naksa Workspace" width="49%" />
</p>

---

## Quick Start (10-Second Self-Hosted Docker)

**One-command launcher** (downloads `docker-compose.yml`, generates 256-bit secrets, and starts all 4 containers):

```bash
curl -fsSL https://raw.githubusercontent.com/naksa-ink/naksa/main/scripts/self-host.sh | bash
```

Or manually with `git clone`:

```bash
git clone https://github.com/naksa-ink/naksa.git
cd naksa
./scripts/self-host.sh
```

Open `http://localhost:8080` in your browser. See the full [Self-Hosting Guide](https://naksa.ink/self-hosted) for HTTPS reverse-proxy and Ollama local-AI configuration.

---

## Connect `naksa-mcp` (Claude Code, Cursor, Antigravity, Windsurf)

```bash
claude mcp add naksa -- npx -y naksa-mcp
```

Or add to `mcp_config.json` / `.cursor/mcp.json` / `claude_desktop_config.json`:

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

---

## Connect Desktop Apps & Private Company Hosting

### 1. Connect Native Desktop Apps to Your Docker Server
You don't have to stay in the browser — both native desktop apps can point directly at your self-hosted Docker URL instead of `app.naksa.ink`:

- **macOS (`Naksa.app`):**
  1. Open **Naksa** on macOS.
  2. In the top menu bar, click **`Naksa` → `Server Endpoint…`** (or press **`⌘,`**).
  3. Paste your server URL (e.g. `http://localhost:8080` or `https://naksa.internal.company.com`) and click **Save & Connect**.
- **Windows (`Naksa.exe`):**
  1. Open the **Naksa** Settings dialog.
  2. Enter your server URL (`http://localhost:8080` or `https://naksa.internal.company.com`) and click **Save & Connect**.
- **Web / PWA (zero install):**
  - Open `http://localhost:8080` (or your company URL) in Chrome/Edge/Safari and click **Install App** in the address bar.

### 2. Private Company / Air-Gapped Deployment (Zero Phone-Home)
Self-hosted Naksa runs with **`NAKSA_AIR_GAP_MODE=true`** by default — **zero telemetry, zero external network calls, and local Username/Password + Passkey accounts** stored inside your own Docker volumes.

- **Single server for the whole company:** Deploy once on an internal VM behind Nginx, Caddy, Traefik, Tailscale, or your corporate VPN, and set in `.env`:
  ```env
  NAKSA_PUBLIC_WEB_URL=https://naksa.internal.company.com
  NAKSA_COOKIE_SECURE=true
  OLLAMA_BASE_URL=http://10.0.1.50:11434   # optional: your internal Ollama GPU server
  ```
- **100% offline / air-gapped networks:** Export the 4 sealed images once on a staging machine and load them inside your offline network:
  ```bash
  docker save ghcr.io/naksa-ink/naksa-{web,core,media,bots}:latest -o naksa-airgap.tar
  # Inside the air-gapped network:
  docker load -i naksa-airgap.tar
  docker compose up -d
  ```

---

## Official Extensions & Packages (Included in This Repo)

- **MCP Server & CLI (`./mcp-server` / [`naksa-mcp` on npm](https://www.npmjs.com/package/naksa-mcp))** — 27 MCP tools for local codebase architecture ingestion, ELK + Sugiyama layout, incremental coordinate-preserving edits, outage reachability simulation, HLC `.naksa` merge, 8-format diagram conversion, Markdown notes, and offline PDF tools.
- **Engine, Codecs, Ingest & Reproducible Benchmarks (`./devtools`)** — Full TypeScript source for `@naksa/engine`, `@naksa/codecs`, `@naksa/ingest`, `@naksa/icons`, `@naksa/pdf-local`, `@naksa/auth`, and `naksa-mcp`, plus Vitest suites and single-command benchmark/figure reproduction (`bash devtools/benchmarks/paper2/reproduce_all.sh`).
- **Chrome / Edge / Firefox Extension v2.0 (`./chrome-extension`)** — 100% local-first PDF signing, redaction & editing, in-page Mermaid/D2/PlantUML rendering on GitHub/ChatGPT/Claude/Gemini, screenshot annotation, and persistent side-panel canvas.
- **VS Code & Cursor Extension (`./vscode-extension`)** — Install from [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=naksa.naksa-canvas) to get a native Naksa Studio sidebar, Mermaid scratchpad, and 1-click active `.mmd`/`.md` diagram launcher.

---

## Free Interactive Architecture & Flowchart Templates (Zero Login)

- [RAG Pipeline & Hybrid Vector Retrieval Architecture](https://naksa.ink/templates/rag-pipeline-architecture-diagram)
- [Model Context Protocol (MCP) Host–Client–Server Flow](https://naksa.ink/templates/mcp-agent-tool-calling-flowchart)
- [Local Ollama + Cloud Hybrid AI Router](https://naksa.ink/templates/ollama-local-llm-routing-diagram)
- [Microservices & API Gateway C4 Container Diagram](https://naksa.ink/templates/microservices-api-gateway-c4-diagram)
- [Kubernetes Ingress, HPA & StatefulSet Topology](https://naksa.ink/templates/kubernetes-ingress-deployment-architecture)
- [OAuth 2.0 + OIDC Authorization Code with PKCE](https://naksa.ink/templates/oauth2-pkce-auth-flowchart)
- [Stripe & Razorpay Idempotent Webhook Flowchart](https://naksa.ink/templates/stripe-webhook-idempotency-flowchart)
- [Multi-Tenant SaaS RBAC & Billing Database ERD](https://naksa.ink/templates/multi-tenant-saas-database-erd)
- **[Browse All 25+ Interactive Templates &rarr;](https://naksa.ink/templates)**

---

## License

- **Docker Community Self-Host Edition:** Free for personal and internal organizational self-hosting under the Naksa Self-Host Community License (see [LICENSE](./LICENSE)). Commercial white-label/resale or managed SaaS redistribution requires a commercial license (`shreyas@naksa.ink`).
- **Devtools Monorepo, MCP Server, Chrome & VS Code Extensions (`./devtools`, `./mcp-server`, `./chrome-extension`, `./vscode-extension`):** MIT License.

---

## Links

- **Website:** [https://naksa.ink](https://naksa.ink)
- **25+ Editable Diagram Templates:** [https://naksa.ink/templates](https://naksa.ink/templates)
- **Local Ollama Workspace:** [https://naksa.ink/ollama-workspace](https://naksa.ink/ollama-workspace)
- **Developer API & MCP Docs:** [https://naksa.ink/developer-api](https://naksa.ink/developer-api)
- **Zero-Login Whiteboard:** [https://app.naksa.ink/whiteboard](https://app.naksa.ink/whiteboard)
- **Zero-Login PDF Studio:** [https://app.naksa.ink/media-studio](https://app.naksa.ink/media-studio)
- **Sign PDF Online:** [https://naksa.ink/sign-pdf](https://naksa.ink/sign-pdf)
- **Mermaid to Flowchart:** [https://naksa.ink/mermaid-to-flowchart](https://naksa.ink/mermaid-to-flowchart)
- **Security & Privacy:** [https://naksa.ink/security](https://naksa.ink/security)

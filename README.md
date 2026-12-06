<div align="center">

<img src="https://naksa.ink/assets/favicon.svg" width="68" height="68" alt="Naksa Logo" />

# Naksa

**Free Self-Hostable PDF Signing (PAdES), Infinite Vector Whiteboard & Document Workspace**

[![Featured on Product Hunt](https://img.shields.io/badge/Product%20Hunt-Featured-da552f?style=flat-square&logo=producthunt&logoColor=white)](https://www.producthunt.com/products/naksa)
[![Live Demo](https://img.shields.io/badge/Website-naksa.ink-0071e3?style=flat-square)](https://naksa.ink)
[![Whiteboard](https://img.shields.io/badge/Try%20Whiteboard-Zero%20Login-059669?style=flat-square)](https://app.naksa.ink/whiteboard)
[![PDF Studio](https://img.shields.io/badge/Try%20PDF%20Studio-Zero%20Login-6366f1?style=flat-square)](https://app.naksa.ink/media-studio)
[![VS Code](https://img.shields.io/badge/VS%20Code-Extension-007acc?style=flat-square&logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=naksa.naksa-canvas)

*Replace DocuSign, Draw.io/Lucidchart, and Adobe Acrobat with one fast, privacy-first workspace — `$0` Personal web plan & free self-hosted Docker community edition.*

</div>

---

<p align="center">
  <img src="docs/whiteboard.png" alt="Naksa Vector Whiteboard" width="100%" />
</p>

## What's Inside Naksa

- **Cryptographic PDF Signing (PAdES / X.509) & eSign Envelopes** — Draw or store signatures in an AES-256-GCM encrypted Signature Vault, send multi-party signing links with tamper-evident SHA-256 audit certificates, permanently redact sensitive text, lock PDFs with ISO 32000-2 AES-256 encryption, or compress PDFs under 100 KB.
- **Obstacle-Avoiding Vector Whiteboard & Diagram Studio** — Infinite SVG canvas with visibility-grid **A\* orthogonal connector routing**, bidirectional **Mermaid** & **`.drawio` import**, hand-drawn sketch mode, pressure-sensitive stylus ink, and 40+ domain shapes across **Software Architecture**, **Civil & Structural Engineering**, and **Legal Timelines**.
- **Zero-Login Instant Web Tools** — Launch [Whiteboard](https://app.naksa.ink/whiteboard) or [PDF Studio](https://app.naksa.ink/media-studio) directly in your browser with zero signup wall.
- **Self-Hostable Docker Community Edition** — Run Naksa on your own infrastructure with SQLite/Postgres and optional local Ollama models so confidential contracts and engineering drawings never leave your network.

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

## Official Extensions (Included in This Repo)

- **VS Code & Cursor Extension (`./vscode-extension`)** — Install from [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=naksa.naksa-canvas) to get a native Naksa Studio sidebar, Mermaid scratchpad, and 1-click active `.mmd`/`.md` diagram launcher.
- **Chrome / Edge Browser Extension (`./chrome-extension`)** — Auto-detects open PDF tabs for 1-click PAdES signing, AES-256 locking, redaction, web clipping, and instant whiteboard access.

---

## License

- **Docker Community Self-Host Edition:** Free for personal and internal organizational self-hosting under the Naksa Self-Host Community License (see [LICENSE](./LICENSE)). Commercial white-label/resale or managed SaaS redistribution requires a commercial license (`shreyas@naksa.ink`).
- **Chrome & VS Code Extensions (`./chrome-extension`, `./vscode-extension`):** MIT License.

---

## Links

- **Website:** [https://naksa.ink](https://naksa.ink)
- **Zero-Login Whiteboard:** [https://app.naksa.ink/whiteboard](https://app.naksa.ink/whiteboard)
- **Zero-Login PDF Studio:** [https://app.naksa.ink/media-studio](https://app.naksa.ink/media-studio)
- **Sign PDF Online:** [https://naksa.ink/sign-pdf](https://naksa.ink/sign-pdf)
- **Mermaid to Flowchart:** [https://naksa.ink/mermaid-to-flowchart](https://naksa.ink/mermaid-to-flowchart)
- **Security & Privacy:** [https://naksa.ink/security](https://naksa.ink/security)

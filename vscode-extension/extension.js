const vscode = require("vscode");

const NAKSA_APP = "https://app.naksa.ink";

function getActiveDiagramSnippet() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return { filename: "", snippet: "" };
  const sel = editor.selection;
  const raw = !sel.isEmpty
    ? editor.document.getText(sel)
    : editor.document.getText().slice(0, 6000);
  const parts = editor.document.fileName.split(/[\\/]/);
  return { filename: parts[parts.length - 1] || "", snippet: raw.trim() };
}

async function openDiagramInNaksa(customSnippet) {
  const snippet = (customSnippet || getActiveDiagramSnippet().snippet || "").trim();
  if (snippet) {
    await vscode.env.clipboard.writeText(snippet);
    vscode.window.showInformationMessage(
      "Diagram copied to clipboard — press ⌘K → Mermaid in Naksa Whiteboard to paste."
    );
  }
  vscode.env.openExternal(vscode.Uri.parse(`${NAKSA_APP}/whiteboard?utm_source=vscode_diagram`));
}

class NaksaSidebarProvider {
  resolveWebviewView(webviewView) {
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._getHtml();

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      if (!msg || !msg.type) return;
      if (msg.type === "whiteboard") {
        vscode.env.openExternal(vscode.Uri.parse(`${NAKSA_APP}/whiteboard?utm_source=vscode_sidebar`));
      } else if (msg.type === "pdf") {
        vscode.env.openExternal(vscode.Uri.parse(`${NAKSA_APP}/media-studio?utm_source=vscode_sidebar`));
      } else if (msg.type === "activeDiagram") {
        await openDiagramInNaksa();
      } else if (msg.type === "customMermaid") {
        await openDiagramInNaksa(msg.text || "");
      } else if (msg.type === "web") {
        vscode.env.openExternal(vscode.Uri.parse("https://naksa.ink?utm_source=vscode_sidebar"));
      }
    });
  }

  _getHtml() {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 12px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: transparent;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 9px;
      margin-bottom: 14px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.2));
    }
    .brand-icon {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    .brand-title { font-weight: 600; font-size: 13px; line-height: 1.2; }
    .brand-sub { font-size: 11px; color: var(--vscode-descriptionForeground); }
    .card {
      width: 100%;
      text-align: left;
      background: var(--vscode-editor-background);
      color: var(--vscode-foreground);
      border: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.25));
      border-radius: 8px;
      padding: 10px 11px;
      margin-bottom: 8px;
      cursor: pointer;
      display: block;
    }
    .card:hover {
      border-color: var(--vscode-focusBorder);
      background: var(--vscode-list-hoverBackground);
    }
    .card-title { font-weight: 600; font-size: 12.5px; margin-bottom: 3px; }
    .card-desc { font-size: 11px; color: var(--vscode-descriptionForeground); line-height: 1.35; }
    .section-label {
      font-size: 10.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--vscode-descriptionForeground);
      margin: 14px 0 6px;
    }
    textarea {
      width: 100%;
      min-height: 88px;
      resize: vertical;
      border-radius: 6px;
      border: 1px solid var(--vscode-input-border, rgba(128,128,128,0.3));
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11.5px;
      padding: 8px;
      margin-bottom: 8px;
    }
    .primary-btn {
      width: 100%;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      font-weight: 600;
      font-size: 12px;
      cursor: pointer;
    }
    .primary-btn:hover { background: var(--vscode-button-hoverBackground); }
    .footer {
      margin-top: 14px;
      padding-top: 10px;
      border-top: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.2));
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }
    .link {
      color: var(--vscode-textLink-foreground);
      cursor: pointer;
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div class="brand">
    <div class="brand-icon">
      <svg width="14" height="14" viewBox="0 0 100 100" fill="none">
        <polygon points="15,31 38,13 38,67 15,85" fill="currentColor"/>
        <polygon points="38,13 62,33 62,87 38,67" fill="currentColor" fill-opacity="0.5"/>
        <polygon points="62,33 85,15 85,69 62,87" fill="currentColor"/>
      </svg>
    </div>
    <div>
      <div class="brand-title">Naksa Studio</div>
      <div class="brand-sub">Zero-login diagrams &amp; PDF signing</div>
    </div>
  </div>

  <button class="card" onclick="send('whiteboard')">
    <div class="card-title">Infinite Whiteboard &amp; Flowcharts</div>
    <div class="card-desc">Obstacle-avoiding A* routing, Mermaid &amp; .drawio import, Software/Civil/Legal shapes.</div>
  </button>

  <button class="card" onclick="send('activeDiagram')">
    <div class="card-title">Send Active File / Selection</div>
    <div class="card-desc">Copies your active Mermaid, Markdown, or diagram selection and opens Naksa Whiteboard.</div>
  </button>

  <button class="card" onclick="send('pdf')">
    <div class="card-title">PDF Studio (PAdES Sign &amp; Lock)</div>
    <div class="card-desc">Cryptographic PDF signing, AES-256 encryption, redaction &amp; compression.</div>
  </button>

  <div class="section-label">Quick Mermaid Scratchpad</div>
  <textarea id="mermaid-input" placeholder="graph LR&#10;  Client --> API[Naksa API]&#10;  API --> DB[(Postgres)]"></textarea>
  <button class="primary-btn" onclick="sendCustom()">Open Diagram in Naksa</button>

  <div class="footer">
    <span>Free web &amp; Docker</span>
    <a class="link" onclick="send('web')">naksa.ink ↗</a>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    function send(type) { vscode.postMessage({ type }); }
    function sendCustom() {
      const text = document.getElementById('mermaid-input').value;
      vscode.postMessage({ type: 'customMermaid', text });
    }
  </script>
</body>
</html>`;
  }
}

function activate(context) {
  const sidebarProvider = new NaksaSidebarProvider();

  const statusBtn = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBtn.text = "$(edit) Naksa";
  statusBtn.tooltip = "Open Naksa Infinite Whiteboard & PDF Studio";
  statusBtn.command = "naksa.openWhiteboard";
  statusBtn.show();

  context.subscriptions.push(
    statusBtn,
    vscode.window.registerWebviewViewProvider("naksa.studioView", sidebarProvider),
    vscode.commands.registerCommand("naksa.openWhiteboard", () => {
      vscode.env.openExternal(vscode.Uri.parse(`${NAKSA_APP}/whiteboard?utm_source=vscode`));
    }),
    vscode.commands.registerCommand("naksa.openPdfStudio", () => {
      vscode.env.openExternal(vscode.Uri.parse(`${NAKSA_APP}/media-studio?utm_source=vscode`));
    }),
    vscode.commands.registerCommand("naksa.openCurrentDiagram", async () => {
      await openDiagramInNaksa();
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };

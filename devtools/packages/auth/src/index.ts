import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export interface StoredCredentials {
  accessToken: string;
  refreshToken?: string;
  email?: string;
  expiresAt?: string;
  apiBase?: string;
  updatedAt: string;
}

export interface AuthStatus {
  signedIn: boolean;
  method: 'api_key' | 'oauth' | 'none';
  apiBase: string;
  email?: string;
  expiresAt?: string;
}

export interface LoginPkceOptions {
  apiBase?: string;
  clientName?: string;
  openUrl?: (url: string) => void | Promise<void>;
  timeoutMs?: number;
}

export interface ShareSnapshotPayload {
  kind: 'board' | 'note' | 'pdf';
  title: string;
  visibility?: 'unlisted' | 'public';
  snapshotJson?: unknown;
  svgPreview?: string;
  markdown?: string;
  pdfBase64?: string;
}

export interface ShareSnapshotRecord {
  id: string;
  slug: string;
  url: string;
  title: string;
  kind: 'board' | 'note' | 'pdf';
  visibility: 'unlisted' | 'public';
  createdAt?: string;
  updatedAt: string;
}

const DEFAULT_API_BASE = 'https://app.naksa.ink';

export function getApiBase(override?: string): string {
  return (override || process.env.NAKSA_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');
}

export function getCredentialsPath(): string {
  if (process.env.NAKSA_CREDENTIALS_PATH && process.env.NAKSA_CREDENTIALS_PATH.trim()) {
    return path.resolve(process.env.NAKSA_CREDENTIALS_PATH.trim());
  }
  return path.join(os.homedir(), '.naksa', 'credentials.json');
}

export function loadCredentials(): StoredCredentials | null {
  const filePath = getCredentialsPath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredCredentials>;
    if (!parsed || typeof parsed.accessToken !== 'string' || !parsed.accessToken) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      email: parsed.email,
      expiresAt: parsed.expiresAt,
      apiBase: parsed.apiBase,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Writes credentials atomically with 0600 permissions.
 */
export function saveCredentials(creds: StoredCredentials): void {
  const filePath = getCredentialsPath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = path.join(
    dir,
    `.credentials.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  const payload = `${JSON.stringify(creds, null, 2)}\n`;
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, filePath);
  fs.chmodSync(filePath, 0o600);
}

export function logout(): { cleared: boolean; path: string } {
  const filePath = getCredentialsPath();
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return { cleared: true, path: filePath };
  }
  return { cleared: false, path: filePath };
}

export function getAuthStatus(): AuthStatus {
  const envKey = process.env.NAKSA_API_KEY?.trim();
  if (envKey) {
    return {
      signedIn: true,
      method: 'api_key',
      apiBase: getApiBase(),
    };
  }

  const creds = loadCredentials();
  if (creds) {
    const expired = creds.expiresAt ? Date.parse(creds.expiresAt) <= Date.now() : false;
    if (!expired) {
      return {
        signedIn: true,
        method: 'oauth',
        apiBase: getApiBase(creds.apiBase),
        email: creds.email,
        expiresAt: creds.expiresAt,
      };
    }
  }

  return {
    signedIn: false,
    method: 'none',
    apiBase: getApiBase(),
  };
}

function getAuthHeaders(): { apiBase: string; headers: Record<string, string> } {
  const envKey = process.env.NAKSA_API_KEY?.trim();
  if (envKey) {
    return {
      apiBase: getApiBase(),
      headers: {
        'X-API-Key': envKey,
        'Content-Type': 'application/json',
      },
    };
  }
  const creds = loadCredentials();
  if (!creds) {
    throw new Error(
      'Not signed in. Run `npx naksa-mcp login` or set NAKSA_API_KEY to use Naksa Cloud Share.',
    );
  }
  return {
    apiBase: getApiBase(creds.apiBase),
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json',
    },
  };
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function defaultOpenBrowser(url: string): void {
  const platform = process.platform;
  if (platform === 'darwin') {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  } else if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  }
}

/**
 * Interactive RFC 7636 PKCE browser sign-in flow using an ephemeral 127.0.0.1 callback server.
 */
export async function loginWithBrowserPkce(
  opts: LoginPkceOptions = {},
): Promise<AuthStatus> {
  const apiBase = getApiBase(opts.apiBase);
  const rawClient = (opts.clientName || 'mcp').trim().toLowerCase();
  const ALLOWED_CLIENTS = new Set(['desktop', 'vscode', 'cursor', 'antigravity', 'mcp']);
  const clientName = ALLOWED_CLIENTS.has(rawClient)
    ? rawClient
    : rawClient.includes('cursor')
      ? 'cursor'
      : rawClient.includes('antigravity')
        ? 'antigravity'
        : rawClient.includes('vscode')
          ? 'vscode'
          : 'mcp';
  const timeoutMs = opts.timeoutMs ?? 180_000;

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  let resolveCallback!: (handoffCode: string) => void;
  let rejectCallback!: (err: Error) => void;
  const callbackPromise = new Promise<string>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const receivedState = reqUrl.searchParams.get('state') || '';
    const handoffCode = reqUrl.searchParams.get('handoff_code') || reqUrl.searchParams.get('code') || '';
    const errParam = reqUrl.searchParams.get('error');

    if (errParam) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h2>Naksa sign-in cancelled</h2><p>You can close this tab.</p></body></html>');
      rejectCallback(new Error(`Sign-in error: ${errParam}`));
      return;
    }

    if (receivedState !== state || !handoffCode) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h2>Invalid sign-in callback</h2><p>State mismatch or missing code.</p></body></html>');
      rejectCallback(new Error('Invalid PKCE callback state or missing handoff_code'));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#0e0e0d;color:#eceae4;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;"><div style="text-align:center;padding:36px 40px;border-radius:16px;background:#161614;border:1px solid rgba(255,255,255,0.12);max-width:420px;"><h2 style="margin:0 0 8px;font-size:20px;">Signed in to Naksa</h2><p style="margin:0;color:#a8a49c;font-size:14px;">You can close this tab and return to your editor.</p></div></body></html>',
    );
    resolveCallback(handoffCode);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral localhost callback port');
  }

  const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
  const loginUrl =
    `${apiBase}/login?desktop_handoff=1` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${encodeURIComponent(codeChallenge)}` +
    `&code_challenge_method=S256` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&client=${encodeURIComponent(clientName)}`;

  const timer = setTimeout(() => {
    rejectCallback(new Error(`Login timed out after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);

  try {
    if (opts.openUrl) {
      await opts.openUrl(loginUrl);
    } else {
      defaultOpenBrowser(loginUrl);
    }

    const handoffCode = await callbackPromise;

    const exchangeRes = await fetch(`${apiBase}/auth/desktop-handoff/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state,
        handoff_code: handoffCode,
        code_verifier: codeVerifier,
      }),
    });

    if (!exchangeRes.ok) {
      const body = await exchangeRes.text().catch(() => '');
      throw new Error(`Token exchange failed (${exchangeRes.status}): ${body || exchangeRes.statusText}`);
    }

    const data = (await exchangeRes.json()) as {
      id_token?: string;
      access_token?: string;
      accessToken?: string;
      refresh_token?: string;
      refreshToken?: string;
      email?: string;
      expires_at?: string;
      expiresAt?: string;
      expires_in?: number;
    };

    const accessToken = data.id_token || data.access_token || data.accessToken;
    if (!accessToken) {
      throw new Error('Token exchange response missing id_token / access_token');
    }

    const expiresAt =
      data.expires_at ||
      data.expiresAt ||
      (typeof data.expires_in === 'number' && data.expires_in > 0
        ? new Date(Date.now() + data.expires_in * 1000).toISOString()
        : undefined);

    const creds: StoredCredentials = {
      accessToken,
      refreshToken: data.refresh_token || data.refreshToken,
      email: data.email,
      expiresAt,
      apiBase,
      updatedAt: new Date().toISOString(),
    };
    saveCredentials(creds);

    return getAuthStatus();
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

async function apiJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Naksa API error (${res.status}): ${body || res.statusText}`);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export async function createShareSnapshot(
  payload: ShareSnapshotPayload,
): Promise<ShareSnapshotRecord> {
  const { apiBase, headers } = getAuthHeaders();
  return apiJson<ShareSnapshotRecord>(`${apiBase}/share/snapshots`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function updateShareSnapshot(
  id: string,
  payload: Partial<ShareSnapshotPayload>,
): Promise<ShareSnapshotRecord> {
  const { apiBase, headers } = getAuthHeaders();
  return apiJson<ShareSnapshotRecord>(`${apiBase}/share/snapshots/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function revokeShareSnapshot(id: string): Promise<{ revoked: boolean; id: string }> {
  const { apiBase, headers } = getAuthHeaders();
  await apiJson<unknown>(`${apiBase}/share/snapshots/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
  });
  return { revoked: true, id };
}

export async function listMyShares(): Promise<ShareSnapshotRecord[]> {
  const { apiBase, headers } = getAuthHeaders();
  const data = await apiJson<ShareSnapshotRecord[] | { items: ShareSnapshotRecord[] }>(
    `${apiBase}/share/snapshots`,
    {
      method: 'GET',
      headers,
    },
  );
  return Array.isArray(data) ? data : data.items ?? [];
}

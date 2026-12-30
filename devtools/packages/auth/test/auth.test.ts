import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getAuthStatus,
  loginWithBrowserPkce,
  logout,
  saveCredentials,
} from '../src/index.js';

describe('@naksa/auth', () => {
  let tmpDir: string;
  let origCredsPath: string | undefined;
  let origApiKey: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naksa-auth-test-'));
    origCredsPath = process.env.NAKSA_CREDENTIALS_PATH;
    origApiKey = process.env.NAKSA_API_KEY;
    process.env.NAKSA_CREDENTIALS_PATH = path.join(tmpDir, 'credentials.json');
    delete process.env.NAKSA_API_KEY;
  });

  afterEach(() => {
    if (origCredsPath === undefined) delete process.env.NAKSA_CREDENTIALS_PATH;
    else process.env.NAKSA_CREDENTIALS_PATH = origCredsPath;
    if (origApiKey === undefined) delete process.env.NAKSA_API_KEY;
    else process.env.NAKSA_API_KEY = origApiKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes credentials atomically with 0600 permissions and supports logout + NAKSA_API_KEY', () => {
    expect(getAuthStatus().signedIn).toBe(false);

    saveCredentials({
      accessToken: 'tok_test_123',
      email: 'dev@naksa.ink',
      updatedAt: new Date().toISOString(),
    });

    const stat = fs.statSync(process.env.NAKSA_CREDENTIALS_PATH!);
    expect(stat.mode & 0o777).toBe(0o600);

    const status = getAuthStatus();
    expect(status.signedIn).toBe(true);
    expect(status.method).toBe('oauth');
    expect(status.email).toBe('dev@naksa.ink');

    process.env.NAKSA_API_KEY = 'nk_live_test';
    expect(getAuthStatus().method).toBe('api_key');
    delete process.env.NAKSA_API_KEY;

    const cleared = logout();
    expect(cleared.cleared).toBe(true);
    expect(getAuthStatus().signedIn).toBe(false);
  });

  it('completes RFC 7636 PKCE callback and desktop-handoff exchange against a local mock API', async () => {
    let receivedExchangeBody: Record<string, unknown> | null = null;
    const mockApi = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/auth/desktop-handoff/exchange') {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          receivedExchangeBody = JSON.parse(raw);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'pkce_access_token_xyz',
              email: 'pkce@naksa.ink',
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockApi.listen(0, '127.0.0.1', resolve));
    const addr = mockApi.address();
    if (!addr || typeof addr === 'string') throw new Error('Mock server failed');
    const apiBase = `http://127.0.0.1:${addr.port}`;

    try {
      const status = await loginWithBrowserPkce({
        apiBase,
        clientName: 'naksa-test',
        openUrl: async (loginUrl) => {
          const parsed = new URL(loginUrl);
          const redirectUri = parsed.searchParams.get('redirect_uri')!;
          const state = parsed.searchParams.get('state')!;
          const challenge = parsed.searchParams.get('code_challenge')!;
          expect(challenge.length).toBeGreaterThan(20);
          // Simulate browser redirect back to localhost callback
          const cbRes = await fetch(
            `${redirectUri}?state=${encodeURIComponent(state)}&handoff_code=hc_999`,
          );
          expect(cbRes.status).toBe(200);
        },
      });

      expect(status.signedIn).toBe(true);
      expect(status.method).toBe('oauth');
      expect(status.email).toBe('pkce@naksa.ink');
      expect(receivedExchangeBody?.handoff_code).toBe('hc_999');
      expect(typeof receivedExchangeBody?.code_verifier).toBe('string');
    } finally {
      mockApi.close();
    }
  });
});

/**
 * Unified Phase 4 Model Clients for Vertex AI (`gemini-4-carbon`, `gemini-helium`)
 * and CUDA A100 Sandbox Ollama (`muse-glimmer-1.5:30b`, `gemma4:12b`, `qwen3.5:9b`),
 * with exact raw provider token accounting and a hard USD budget circuit breaker.
 */
import { execSync } from 'node:child_process';

export const MODEL_SPECS = {
  'gemini-4-carbon': {
    id: 'gemini-4-carbon',
    family: 'Google Gemini 4',
    provider: 'vertex-gemini',
    location: 'global',
    pricingPer1M: { input: 4.0, cachedInput: 0.2, output: 20.0 },
  },
  'gemini-helium': {
    id: 'gemini-helium',
    family: 'Google Gemini Helium',
    provider: 'vertex-gemini',
    location: 'global',
    pricingPer1M: { input: 1.5, cachedInput: 0.075, output: 7.5 },
  },
  'gemini-3.1-pro-preview': {
    id: 'gemini-3.1-pro-preview',
    family: 'Google Gemini 3.1 Pro',
    provider: 'vertex-gemini',
    location: 'global',
    pricingPer1M: { input: 2.0, cachedInput: 0.2, output: 12.0 },
  },
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash',
    family: 'Google Gemini 3.8 Flash',
    provider: 'vertex-gemini',
    location: 'global',
    pricingPer1M: { input: 0.35, cachedInput: 0.035, output: 2.5 },
  },
  'muse-glimmer-1.5:30b': {
    id: 'muse-glimmer-1.5:30b',
    family: 'Meta Muse Glimmer 1.5 (30B Open-Weight)',
    provider: 'ollama',
    pricingPer1M: { input: 0.0, cachedInput: 0.0, output: 0.0 },
  },
  'gemma4:12b': {
    id: 'gemma4:12b',
    family: 'Google Gemma 4 (12B Open-Weight)',
    provider: 'ollama',
    pricingPer1M: { input: 0.0, cachedInput: 0.0, output: 0.0 },
  },
  'qwen3.5:9b': {
    id: 'qwen3.5:9b',
    family: 'Alibaba Qwen 3.5 (9B Open-Weight)',
    provider: 'ollama',
    pricingPer1M: { input: 0.0, cachedInput: 0.0, output: 0.0 },
  },
};

export class BudgetCircuitBreaker {
  constructor(hardCapUsd = 36.0) {
    this.hardCapUsd = hardCapUsd;
    this.spentUsd = 0;
    this.calls = 0;
    this.byModel = {};
  }

  record(modelId, usage) {
    const spec = MODEL_SPECS[modelId];
    if (!spec) return 0;
    const p = spec.pricingPer1M;
    const cached = usage.cachedInputTokens ?? 0;
    const uncachedIn = Math.max(0, (usage.inputTokens ?? 0) - cached);
    const out = (usage.outputTokens ?? 0) + (usage.reasoningTokens ?? 0);
    const cost =
      (uncachedIn / 1_000_000) * p.input +
      (cached / 1_000_000) * p.cachedInput +
      (out / 1_000_000) * p.output;
    this.spentUsd += cost;
    this.calls += 1;
    if (!this.byModel[modelId]) {
      this.byModel[modelId] = { calls: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, imageTokens: 0, usd: 0 };
    }
    const m = this.byModel[modelId];
    m.calls += 1;
    m.inputTokens += usage.inputTokens ?? 0;
    m.cachedTokens += cached;
    m.outputTokens += usage.outputTokens ?? 0;
    m.reasoningTokens += usage.reasoningTokens ?? 0;
    m.imageTokens += usage.imageTokens ?? 0;
    m.usd += cost;
    if (this.spentUsd >= this.hardCapUsd) {
      throw new Error(
        `HARD_BUDGET_CAP_REACHED: cumulative spend $${this.spentUsd.toFixed(2)} >= cap $${this.hardCapUsd.toFixed(2)}`,
      );
    }
    return cost;
  }
}

let cachedAccessToken = null;
let cachedTokenExpiresAt = 0;

export async function getGcpAccessToken() {
  const now = Date.now();
  if (cachedAccessToken && now < cachedTokenExpiresAt - 120_000) {
    return cachedAccessToken;
  }
  // 1. Try GCE / Vertex AI metadata server first (inside GCP Custom Job VM)
  try {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(2500) },
    );
    if (res.ok) {
      const data = await res.json();
      cachedAccessToken = data.access_token;
      cachedTokenExpiresAt = now + (data.expires_in ?? 3000) * 1000;
      return cachedAccessToken;
    }
  } catch {
    // Fallback to gcloud CLI outside GCE metadata environment
  }
  const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  cachedAccessToken = tok;
  cachedTokenExpiresAt = now + 40 * 60 * 1000;
  return tok;
}

function sanitizeJsonSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeJsonSchemaForGemini);
  const out = {};
  const isNonStringEnum =
    Array.isArray(schema.enum) && schema.type && schema.type !== 'string';
  for (const [k, v] of Object.entries(schema)) {
    if (k === '$schema' || k === 'additionalProperties' || k === 'default') continue;
    if (k === 'enum' && isNonStringEnum) continue;
    out[k] = sanitizeJsonSchemaForGemini(v);
  }
  if (isNonStringEnum) {
    out.description = `${out.description ? `${out.description} ` : ''}(Allowed values: ${schema.enum.join(', ')})`;
  }
  return out;
}

function extractFallbackToolCallFromText(text, allowedToolNames) {
  if (!text) return null;
  const candidates = [];
  const tcMatches = text.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi);
  for (const m of tcMatches) candidates.push(m[1]);
  const jsonFences = text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
  for (const m of jsonFences) candidates.push(m[1]);
  candidates.push(text.trim());

  for (const raw of candidates) {
    try {
      const parsed = JSON.parse(raw);
      const name = parsed.name ?? parsed.tool ?? parsed.function?.name;
      const args = parsed.arguments ?? parsed.args ?? parsed.parameters ?? parsed.function?.arguments;
      if (name && (!allowedToolNames.length || allowedToolNames.includes(name))) {
        return {
          name,
          arguments: typeof args === 'string' ? JSON.parse(args) : (args ?? {}),
        };
      }
      // Also handle when model directly emits `{ "ops": [...] }` or `{ "hunks": [...] }` when only 1 edit tool is requested
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.ops) && allowedToolNames.includes('naksa_diagram_edit')) {
        return { name: 'naksa_diagram_edit', arguments: parsed };
      }
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.edits) && allowedToolNames.includes('patch_diagram')) {
        return { name: 'patch_diagram', arguments: parsed };
      }
    } catch {
      // ignore non-JSON candidate
    }
  }
  return null;
}

/**
 * Unified multi-turn chat / tool / vision call across Vertex AI Gemini and Ollama CUDA.
 *
 * `messages` format:
 *   { role: 'system' | 'user' | 'assistant' | 'tool', content: string, imageBase64?: string, toolCalls?: Array<{id?, name, arguments}>, toolName?: string, toolCallId?: string }
 * `tools` format (MCP Tool[] or `{ name, description, inputSchema }[]`).
 */
export async function invokeModelChat({
  modelId,
  messages,
  tools = [],
  seed = 101,
  temperature = 0.2,
  maxOutputTokens = 6144,
  projectId = process.env.GCP_PROJECT_ID || 'project-b696c0c8-7e97-4763-8bd',
  ollamaBaseUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
  budget,
}) {
  const spec = MODEL_SPECS[modelId];
  if (!spec) throw new Error(`Unknown modelId: ${modelId}`);
  const allowedToolNames = tools.map((t) => t.name);
  const tStart = performance.now();

  if (spec.provider === 'vertex-gemini') {
    const sysMsgs = messages.filter((m) => m.role === 'system').map((m) => m.content);
    const contents = [];
    for (const m of messages) {
      if (m.role === 'system') continue;
      if (m.role === 'user') {
        const parts = [];
        if (m.imageBase64) {
          parts.push({ inlineData: { mimeType: 'image/png', data: m.imageBase64 } });
        }
        parts.push({ text: m.content || ' ' });
        contents.push({ role: 'user', parts });
      } else if (m.role === 'assistant') {
        const parts = [];
        if (m.rawGeminiParts && m.rawGeminiParts.length > 0) {
          parts.push(...m.rawGeminiParts);
        } else {
          if (m.content) parts.push({ text: m.content });
          for (const tc of m.toolCalls ?? []) {
            parts.push({ functionCall: { name: tc.name, args: tc.arguments ?? {} } });
          }
          if (parts.length === 0) parts.push({ text: ' ' });
        }
        contents.push({ role: 'model', parts });
      } else if (m.role === 'tool') {
        let respObj;
        try {
          respObj = JSON.parse(m.content);
          if (typeof respObj !== 'object' || respObj === null || Array.isArray(respObj)) {
            respObj = { result: respObj };
          }
        } catch {
          respObj = { result: String(m.content) };
        }
        contents.push({
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: m.toolName || 'tool',
                response: respObj,
              },
            },
          ],
        });
      }
    }

    const body = {
      ...(sysMsgs.length > 0
        ? { systemInstruction: { parts: [{ text: sysMsgs.join('\n\n') }] } }
        : {}),
      contents,
      ...(tools.length > 0
        ? {
            tools: [
              {
                functionDeclarations: tools.map((t) => ({
                  name: t.name,
                  description: t.description || t.name,
                  parameters: sanitizeJsonSchemaForGemini(t.inputSchema),
                })),
              },
            ],
          }
        : {}),
      generationConfig: {
        temperature,
        seed,
        maxOutputTokens,
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    };

    const host =
      spec.location === 'global'
        ? 'aiplatform.googleapis.com'
        : `${spec.location}-aiplatform.googleapis.com`;
    const url = `https://${host}/v1/projects/${projectId}/locations/${spec.location}/publishers/google/models/${spec.id}:generateContent`;

    let lastErr = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const token = await getGcpAccessToken();
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'x-goog-user-project': projectId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && !data.error) {
        const elapsedMs = performance.now() - tStart;
        const cand = data.candidates?.[0];
        const parts = cand?.content?.parts ?? [];
        const textParts = [];
        const toolCalls = [];
        for (const p of parts) {
          if (p.thought) continue;
          if (typeof p.text === 'string') textParts.push(p.text);
          if (p.functionCall) {
            toolCalls.push({
              name: p.functionCall.name,
              arguments: p.functionCall.args ?? {},
            });
          }
        }
        const text = textParts.join('\n').trim();
        if (toolCalls.length === 0 && tools.length > 0) {
          const fb = extractFallbackToolCallFromText(text, allowedToolNames);
          if (fb) toolCalls.push(fb);
        }
        const u = data.usageMetadata ?? {};
        const imgDetail = (u.promptTokensDetails ?? []).find((d) => d.modality === 'IMAGE');
        const usage = {
          inputTokens: u.promptTokenCount ?? 0,
          cachedInputTokens: u.cachedContentTokenCount ?? 0,
          outputTokens: u.candidatesTokenCount ?? 0,
          reasoningTokens: u.thoughtsTokenCount ?? 0,
          imageTokens: imgDetail?.tokenCount ?? 0,
          totalTokens: u.totalTokenCount ?? 0,
          rawUsage: u,
        };
        const costUsd = budget ? budget.record(modelId, usage) : 0;
        return {
          text,
          toolCalls,
          rawGeminiParts: parts,
          usage,
          costUsd,
          elapsedMs,
          finishReason: cand?.finishReason ?? 'STOP',
        };
      }
      lastErr = new Error(
        `Vertex ${modelId} HTTP ${res.status}: ${data.error?.message || JSON.stringify(data).slice(0, 240)}`,
      );
      if (res.status === 429 || res.status >= 500) {
        const waitMs = Math.min(45_000, 2200 * Math.pow(1.85, attempt));
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      break;
    }
    throw lastErr;
  }

  // Ollama CUDA provider (`muse-glimmer-1.5:30b`, `gemma4:12b`, `qwen3.5:9b`)
  const ollamaMessages = messages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_name: m.toolName || 'tool',
        content: String(m.content),
      };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content || '',
        tool_calls: m.toolCalls.map((tc) => ({
          function: { name: tc.name, arguments: tc.arguments ?? {} },
        })),
      };
    }
    return {
      role: m.role,
      content: m.content || '',
      ...(m.imageBase64 ? { images: [m.imageBase64] } : {}),
    };
  });

  const ollamaTools = tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description || t.name,
      parameters: t.inputSchema,
    },
  }));

  const body = {
    model: spec.id,
    stream: false,
    think: false,
    messages: ollamaMessages,
    ...(ollamaTools.length > 0 ? { tools: ollamaTools } : {}),
    options: {
      temperature,
      seed,
      num_ctx: 32768,
      num_predict: maxOutputTokens,
    },
  };

  const res = await fetch(`${ollamaBaseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Ollama ${modelId} HTTP ${res.status}: ${data.error || 'unknown error'}`);
  }
  const elapsedMs = performance.now() - tStart;
  const msg = data.message ?? {};
  const text = String(msg.content ?? '').trim();
  const toolCalls = (msg.tool_calls ?? []).map((tc) => ({
    name: tc.function?.name,
    arguments:
      typeof tc.function?.arguments === 'string'
        ? JSON.parse(tc.function.arguments)
        : (tc.function?.arguments ?? {}),
  }));
  if (toolCalls.length === 0 && tools.length > 0) {
    const fb = extractFallbackToolCallFromText(text, allowedToolNames);
    if (fb) toolCalls.push(fb);
  }
  const usage = {
    inputTokens: data.prompt_eval_count ?? 0,
    cachedInputTokens: 0,
    outputTokens: data.eval_count ?? 0,
    reasoningTokens: 0,
    imageTokens: 0, // populated via text-only differential on VLM calls
    totalTokens: (data.prompt_eval_count ?? 0) + (data.eval_count ?? 0),
    rawUsage: {
      prompt_eval_count: data.prompt_eval_count ?? 0,
      eval_count: data.eval_count ?? 0,
      total_duration_ns: data.total_duration ?? 0,
      eval_duration_ns: data.eval_duration ?? 0,
    },
  };
  if (budget) budget.record(modelId, usage);
  return {
    text,
    toolCalls,
    usage,
    costUsd: 0,
    elapsedMs,
    finishReason: data.done_reason ?? 'stop',
  };
}

export async function getOllamaModelDigest(modelId, ollamaBaseUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434') {
  try {
    const tagsRes = await fetch(`${ollamaBaseUrl}/api/tags`);
    const tagsData = await tagsRes.json();
    const match = (tagsData.models ?? []).find(
      (m) => m.name === modelId || m.model === modelId || m.name.startsWith(`${modelId.split(':')[0]}:`),
    );
    return match
      ? { name: match.name, digest: match.digest, sizeBytes: match.size, details: match.details }
      : null;
  } catch {
    return null;
  }
}

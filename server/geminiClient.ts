import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export { ThinkingLevel, Type };

export const GEMINI_MODELS = {
  reasoning: 'gemini-4-hydrogen',
  fastLite: 'gemini-3.5-flash-lite',
  embedding: 'gemini-embedding-2',
  transcribe: 'gemini-3.5-transcribe',
  tts: 'gemini-3.8-flash-lite-tts',
  live: 'gemini-4-live',
} as const;

let sharedAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;
let sharedLiveAi: GoogleGenAI | null = null;

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in AI Studio Secrets or environment variables.'
    );
  }
  return key;
}

export function getAiClient(): GoogleGenAI {
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey: requireApiKey(),
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

// speechMetadata and speechConfig require v1beta on @google/genai >= 3.0.0
export function getTtsClient(): GoogleGenAI {
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey: requireApiKey(),
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

// Live API (BidiGenerateContent) requires a dedicated v1beta client
export function getLiveClient(): GoogleGenAI {
  if (!sharedLiveAi) {
    sharedLiveAi = new GoogleGenAI({
      apiKey: requireApiKey(),
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedLiveAi;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export function initAiUsageTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id TEXT PRIMARY KEY,
      operation TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

export function recordAiUsage(
  db: DatabaseSync,
  entry: {
    operation: string;
    model: string;
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    latencyMs: number;
    status: 'ok' | 'error';
    errorMessage?: string;
  }
): void {
  try {
    const promptTokens = Number(entry.promptTokens || 0);
    const outputTokens = Number(entry.outputTokens || 0);
    const totalTokens = Number(entry.totalTokens || promptTokens + outputTokens);
    db.prepare(
      `INSERT INTO ai_usage_logs (
        id, operation, model, prompt_tokens, output_tokens, total_tokens,
        latency_ms, status, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `use-${crypto.randomUUID().slice(0, 8)}`,
      entry.operation,
      entry.model,
      promptTokens,
      outputTokens,
      totalTokens,
      Math.max(0, Math.round(entry.latencyMs)),
      entry.status,
      entry.errorMessage ? entry.errorMessage.slice(0, 400) : null,
      new Date().toISOString()
    );
  } catch (err) {
    console.error('[MetaMate Usage] Failed to record token usage:', err);
  }
}

export function getAiUsageSummary(db: DatabaseSync) {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) as total_calls,
        SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as ok_calls,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_calls,
        COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
        COALESCE(SUM(output_tokens), 0) as output_tokens,
        COALESCE(SUM(total_tokens), 0) as total_tokens,
        COALESCE(AVG(latency_ms), 0) as avg_latency_ms
      FROM ai_usage_logs`
    )
    .get() as Record<string, unknown>;

  const recent = db
    .prepare(
      `SELECT id, operation, model, prompt_tokens, output_tokens, total_tokens, latency_ms, status, error_message, created_at
       FROM ai_usage_logs ORDER BY created_at DESC LIMIT 20`
    )
    .all() as Array<Record<string, unknown>>;

  return {
    geminiConfigured: isGeminiConfigured(),
    models: GEMINI_MODELS,
    totalCalls: Number(totals.total_calls || 0),
    okCalls: Number(totals.ok_calls || 0),
    errorCalls: Number(totals.error_calls || 0),
    promptTokens: Number(totals.prompt_tokens || 0),
    outputTokens: Number(totals.output_tokens || 0),
    totalTokens: Number(totals.total_tokens || 0),
    avgLatencyMs: Math.round(Number(totals.avg_latency_ms || 0)),
    recent: recent.map((r) => ({
      id: String(r.id),
      operation: String(r.operation),
      model: String(r.model),
      promptTokens: Number(r.prompt_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      totalTokens: Number(r.total_tokens || 0),
      latencyMs: Number(r.latency_ms || 0),
      status: String(r.status),
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: String(r.created_at),
    })),
  };
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED)\b/i.test(msg);
}

export async function withGeminiRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 600
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts || !isRetryableError(err)) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export function extractUsageTokens(response: unknown): {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  const meta = (response as { usageMetadata?: Record<string, unknown> })?.usageMetadata;
  if (!meta) return { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
  return {
    promptTokens: Number(meta.promptTokenCount || 0),
    outputTokens: Number(meta.candidatesTokenCount || 0),
    totalTokens: Number(meta.totalTokenCount || 0),
  };
}

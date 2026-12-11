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

export type GeminiTaskType =
  | 'reasoning'
  | 'fastLite'
  | 'transcribe'
  | 'tts'
  | 'live'
  | 'embedding';

export const GEMINI_MODEL_CHAINS: Record<GeminiTaskType, readonly string[]> = {
  reasoning: [
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
    'gemini-4-neon',
    'gemini-4-argon',
    'gemini-4-carbon',
  ],
  fastLite: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-neon'],
  transcribe: ['gemini-3.5-transcribe', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  tts: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
  live: ['gemini-4-live', 'gemini-4-live-translate'],
  embedding: ['gemini-embedding-2'],
};

interface ModelHealthEntry {
  downUntil: number;
  lastError: string;
  lastFailedAt: number;
  failureCount: number;
}

interface FailoverEventEntry {
  id: string;
  operation: string;
  fromModel: string;
  toModel: string;
  reason: string;
  createdAt: string;
}

const DEFAULT_MODEL_COOLDOWN_MS = 90_000;
const modelHealthMap = new Map<string, ModelHealthEntry>();
const recentFailovers: FailoverEventEntry[] = [];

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

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function isModelUnavailableError(err: unknown): boolean {
  const msg = extractErrorMessage(err);
  return (
    /\b(429|500|502|503|504|404)\b/i.test(msg) ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|INTERNAL|NOT_FOUND|high demand|overloaded|temporarily unavailable|capacity|try again later|model.*not found/i.test(
      msg
    )
  );
}

export function isImmediateModelSwitchError(err: unknown): boolean {
  const msg = extractErrorMessage(err);
  return (
    /\b(503|502|504|429|404|403)\b/i.test(msg) ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND|PERMISSION_DENIED|high demand|overloaded|temporarily unavailable|capacity|quota|model.*not found|paid/i.test(
      msg
    )
  );
}

export function isApiKeyInvalidError(err: unknown): boolean {
  const msg = extractErrorMessage(err);
  return /API_KEY_INVALID|GEMINI_API_KEY is not configured|API key not valid/i.test(msg);
}

export function markModelTemporarilyDown(
  model: string,
  reason: string,
  cooldownMs = DEFAULT_MODEL_COOLDOWN_MS
): void {
  const now = Date.now();
  const prev = modelHealthMap.get(model);
  modelHealthMap.set(model, {
    downUntil: now + cooldownMs,
    lastError: reason.slice(0, 320),
    lastFailedAt: now,
    failureCount: (prev?.failureCount || 0) + 1,
  });
}

export function markModelHealthy(model: string): void {
  modelHealthMap.delete(model);
}

export function recordModelFailover(
  operation: string,
  fromModel: string,
  toModel: string,
  reason: string
): void {
  const entry: FailoverEventEntry = {
    id: `fov-${crypto.randomUUID().slice(0, 8)}`,
    operation,
    fromModel,
    toModel,
    reason: reason.slice(0, 260),
    createdAt: new Date().toISOString(),
  };
  recentFailovers.unshift(entry);
  if (recentFailovers.length > 25) recentFailovers.length = 25;
  console.warn(
    `[MetaMate AI Failover] ${operation}: "${fromModel}" unavailable (${entry.reason}). Switched automatically to "${toModel}".`
  );
}

export function getOrderedCandidateModels(
  taskOrModels: GeminiTaskType | readonly string[]
): string[] {
  const baseList = Array.isArray(taskOrModels)
    ? [...taskOrModels]
    : [...(GEMINI_MODEL_CHAINS[taskOrModels as GeminiTaskType] || GEMINI_MODEL_CHAINS.reasoning)];

  const unique: string[] = [];
  for (const m of baseList) {
    if (m && !unique.includes(m)) unique.push(m);
  }

  const now = Date.now();
  const healthy: string[] = [];
  const coolingDown: Array<{ model: string; downUntil: number }> = [];

  for (const model of unique) {
    const entry = modelHealthMap.get(model);
    if (!entry || entry.downUntil <= now) {
      if (entry && entry.downUntil <= now) {
        modelHealthMap.delete(model);
      }
      healthy.push(model);
    } else {
      coolingDown.push({ model, downUntil: entry.downUntil });
    }
  }

  coolingDown.sort((a, b) => a.downUntil - b.downUntil);
  return [...healthy, ...coolingDown.map((c) => c.model)];
}

export function getModelFailoverStatus() {
  const now = Date.now();
  const downModels: Array<{
    model: string;
    cooldownRemainingMs: number;
    lastError: string;
    failureCount: number;
  }> = [];

  for (const [model, entry] of modelHealthMap.entries()) {
    if (entry.downUntil > now) {
      downModels.push({
        model,
        cooldownRemainingMs: entry.downUntil - now,
        lastError: entry.lastError,
        failureCount: entry.failureCount,
      });
    } else {
      modelHealthMap.delete(model);
    }
  }

  return {
    chains: GEMINI_MODEL_CHAINS,
    activePreferredModels: {
      reasoning: getOrderedCandidateModels('reasoning')[0],
      fastLite: getOrderedCandidateModels('fastLite')[0],
      transcribe: getOrderedCandidateModels('transcribe')[0],
      tts: getOrderedCandidateModels('tts')[0],
      live: getOrderedCandidateModels('live')[0],
      embedding: getOrderedCandidateModels('embedding')[0],
    },
    downModels,
    recentFailovers: recentFailovers.slice(0, 12),
  };
}

export function resetModelHealthForTests(): void {
  modelHealthMap.clear();
  recentFailovers.length = 0;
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
    failover: getModelFailoverStatus(),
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
  const msg = extractErrorMessage(err);
  return /\b(429|500|502|503|504)\b/i.test(msg) ||
    /RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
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

export async function executeGeminiWithModelFallback<T>(options: {
  db?: DatabaseSync;
  operation: string;
  task?: GeminiTaskType;
  models?: readonly string[];
  invoke: (modelName: string) => Promise<T>;
  maxTransientRetriesPerModel?: number;
  skipUsageLog?: boolean;
}): Promise<{
  result: T;
  modelUsed: string;
  failovers: Array<{ model: string; error: string }>;
}> {
  const candidates = getOrderedCandidateModels(
    options.models && options.models.length > 0
      ? options.models
      : options.task || 'reasoning'
  );
  const failovers: Array<{ model: string; error: string }> = [];
  let lastError: unknown = new Error(`No Gemini models available for ${options.operation}.`);
  const retriesPerModel = options.maxTransientRetriesPerModel ?? 2;

  for (let idx = 0; idx < candidates.length; idx++) {
    const modelName = candidates[idx];
    const started = Date.now();

    for (let attempt = 1; attempt <= retriesPerModel; attempt++) {
      try {
        const result = await options.invoke(modelName);
        markModelHealthy(modelName);

        if (options.db && !options.skipUsageLog) {
          const tokens = extractUsageTokens(result);
          recordAiUsage(options.db, {
            operation: options.operation,
            model: modelName,
            ...tokens,
            latencyMs: Date.now() - started,
            status: 'ok',
          });
        }

        return { result, modelUsed: modelName, failovers };
      } catch (err) {
        lastError = err;
        const errMsg = extractErrorMessage(err);

        // API key invalid applies to all models identically — abort immediately
        if (isApiKeyInvalidError(err)) {
          if (options.db && !options.skipUsageLog) {
            recordAiUsage(options.db, {
              operation: options.operation,
              model: modelName,
              latencyMs: Date.now() - started,
              status: 'error',
              errorMessage: errMsg,
            });
          }
          throw err;
        }

        const hasNextModel = idx < candidates.length - 1;
        const switchNow = isImmediateModelSwitchError(err) || isModelUnavailableError(err);

        if (switchNow && hasNextModel) {
          markModelTemporarilyDown(modelName, errMsg);
          failovers.push({ model: modelName, error: errMsg });
          recordModelFailover(options.operation, modelName, candidates[idx + 1], errMsg);
          if (options.db && !options.skipUsageLog) {
            recordAiUsage(options.db, {
              operation: `${options.operation}_failover`,
              model: modelName,
              latencyMs: Date.now() - started,
              status: 'error',
              errorMessage: errMsg,
            });
          }
          break; // Immediately move to next healthy candidate model
        }

        if (attempt < retriesPerModel && isRetryableError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
          continue;
        }

        if (hasNextModel) {
          markModelTemporarilyDown(modelName, errMsg, 45_000);
          failovers.push({ model: modelName, error: errMsg });
          recordModelFailover(options.operation, modelName, candidates[idx + 1], errMsg);
          break;
        }

        if (options.db && !options.skipUsageLog) {
          recordAiUsage(options.db, {
            operation: options.operation,
            model: modelName,
            latencyMs: Date.now() - started,
            status: 'error',
            errorMessage: errMsg,
          });
        }
        throw err;
      }
    }
  }

  throw lastError;
}

export async function connectLiveWithModelFallback<TSession>(options: {
  operation: string;
  models?: readonly string[];
  connect: (modelName: string) => Promise<TSession>;
}): Promise<{
  session: TSession;
  modelUsed: string;
  failovers: Array<{ model: string; error: string }>;
}> {
  const candidates = getOrderedCandidateModels(options.models || 'live');
  const failovers: Array<{ model: string; error: string }> = [];
  let lastError: unknown = new Error('No Gemini Live models available.');

  for (let idx = 0; idx < candidates.length; idx++) {
    const modelName = candidates[idx];
    try {
      const session = await options.connect(modelName);
      markModelHealthy(modelName);
      return { session, modelUsed: modelName, failovers };
    } catch (err) {
      lastError = err;
      const errMsg = extractErrorMessage(err);
      if (isApiKeyInvalidError(err)) {
        throw err;
      }
      if (idx < candidates.length - 1 && (isImmediateModelSwitchError(err) || isModelUnavailableError(err))) {
        markModelTemporarilyDown(modelName, errMsg);
        failovers.push({ model: modelName, error: errMsg });
        recordModelFailover(options.operation, modelName, candidates[idx + 1], errMsg);
        continue;
      }
      throw err;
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

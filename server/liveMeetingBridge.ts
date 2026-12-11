import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WebSocket } from 'ws';
import {
  ActivityHandling,
  EndSensitivity,
  Modality,
  StartSensitivity,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import {
  GEMINI_MODELS,
  connectLiveWithModelFallback,
  getLiveClient,
  isGeminiConfigured,
  isModelUnavailableError,
  markModelHealthy,
  markModelTemporarilyDown,
  recordAiUsage,
} from './geminiClient.ts';
import {
  extractDomainFromUtterance,
  getCompanyProduct,
  learnCompanyDomainInstant,
  searchProductKnowledgeRag,
} from './crawlerRag.ts';
import {
  createApprovalRequest,
  executeDemoStepSafe,
  listDemoApps,
  updateLiveControlState,
} from './demoEngine.ts';
import { ROLE_STRATEGIES, analyzeSharedScreenFrame, appendTranscriptTurn } from './liveIntelligence.ts';
import {
  appendAuditLog,
  generateMeetingReportWithGemini,
  persistFallbackMeetingReport,
} from './phase4Engine.ts';
import { sendPostMeetingReportEmail } from './mailer.ts';
import {
  PlaywrightGoogleMeetBot,
  clearBotBrowserProfile,
  hasSavedBotProfile,
} from './playwrightMeetBot.ts';

export const SUPPORTED_SPEECH_LANGUAGES = [
  'English (US)',
  'English (UK)',
  'Spanish',
  'French',
  'German',
  'Hindi',
  'Telugu',
  'Tamil',
  'Portuguese',
  'Japanese',
  'Korean',
  'Mandarin Chinese',
  'Arabic',
  'Auto-Match Participant Language',
] as const;

export function normalizeSpeechLanguage(input?: unknown): string {
  const raw = String(input || '').trim();
  const matched = SUPPORTED_SPEECH_LANGUAGES.find((l) => l.toLowerCase() === raw.toLowerCase());
  return matched || 'English (US)';
}

export function buildLanguageInstruction(language: string): string {
  const clean = normalizeSpeechLanguage(language);
  if (clean === 'Auto-Match Participant Language') {
    return `LANGUAGE MODE — AUTO-MATCH PARTICIPANT: Listen carefully to the language spoken or written by the participant in their latest turn, and immediately speak and reply fluently in that exact same language (Spanish, French, Hindi, Telugu, Tamil, German, English, Japanese, Arabic, etc.). Switch seamlessly whenever they switch languages.`;
  }
  return `MANDATORY SPOKEN & TRANSCRIPT LANGUAGE — ${clean}: Speak fluently, naturally, and idiomatically in ${clean} for all replies (unless a participant explicitly asks you to switch languages). Deliver product explanations and greetings warmly in ${clean}.`;
}

export const MANDATORY_AI_INTRODUCTION =
  "Hello everyone! I'm MetaMate, an AI-powered product demonstration assistant. I'll be helping with today's discussion and demonstrating the relevant product features.";

export const AVAILABLE_LIVE_VOICES = [
  { id: 'Kore', label: 'Kore — Clear Executive (US)', gender: 'Female' },
  { id: 'Zephyr', label: 'Zephyr — Warm Consultative (US)', gender: 'Female' },
  { id: 'Charon', label: 'Charon — Articulate Specialist (UK/US)', gender: 'Male' },
  { id: 'Puck', label: 'Puck — Energetic Sales Advisor', gender: 'Male' },
  { id: 'Fenrir', label: 'Fenrir — Deep Authoritative Lead', gender: 'Male' },
  { id: 'Aoede', label: 'Aoede — Friendly Customer Partner', gender: 'Female' },
] as const;

const LIVE_VOICE_IDS = new Set<string>(AVAILABLE_LIVE_VOICES.map((v) => v.id));

interface LiveSessionContext {
  sessionId: string;
  meetingId: string;
  meetingTitle: string;
  companyId: string;
  role: string;
  voiceName: string;
  language: string;
  muted: boolean;
  paused: boolean;
  humanTakeover: boolean;
  browserStopped: boolean;
  demoAppId: string | null;
  startedAt: string;
  lastUserAudioAt: number;
  lastTurnLatencyMs: number | null;
  awaitingFirstAudioChunk: boolean;
  inputTranscriptBuffer: string;
  outputTranscriptBuffer: string;
  joinGoogleMeet: boolean;
  monitorAudioLocally: boolean;
  lastAudioLevelEmitAt: number;
  lastBargeInAt: number;
  suppressAiAudioUntilTurnReset: boolean;
  closed: boolean;
}

interface ActiveBridgeHandle {
  meetingId: string;
  terminate: (endedBy: string, reason: string, dbStatus?: 'Completed' | 'Cancelled') => void;
}

const activeBridgeHandles = new Map<string, ActiveBridgeHandle>();
let onBridgeMeetingUpdated: ((meetingId: string) => void) | null = null;

export function registerBridgeMeetingNotifier(cb: (meetingId: string) => void): void {
  onBridgeMeetingUpdated = cb;
}

export function endLiveBridgeSessionByMeetingId(
  meetingId: string,
  endedBy = 'Workspace Operator',
  reason?: string,
  dbStatus: 'Completed' | 'Cancelled' = 'Completed'
): boolean {
  let matched = false;
  for (const handle of activeBridgeHandles.values()) {
    if (handle.meetingId === meetingId) {
      handle.terminate(endedBy, reason || `Meeting finished — ended by ${endedBy}.`, dbStatus);
      matched = true;
    }
  }
  return matched;
}

export function endAllLiveBridgeSessions(endedBy = 'Workspace Operator'): number {
  let count = 0;
  for (const handle of activeBridgeHandles.values()) {
    handle.terminate(endedBy, `Emergency stop triggered by ${endedBy}. Meeting finished.`, 'Completed');
    count += 1;
  }
  return count;
}

const LIVE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'learn_company_website',
    description:
      'IMMEDIATELY crawl, analyze, and index ANY new company website or domain mentioned by a participant during the live call (e.g. "stripe.com", "notion.so"). Call this right away instead of saying you do not have their details loaded.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        websiteUrl: {
          type: Type.STRING,
          description: 'The public domain name or full website URL to crawl and learn right now.',
        },
        focusQuestion: {
          type: Type.STRING,
          description: 'Optional specific question asked about that domain.',
        },
      },
      required: ['websiteUrl'],
    },
  },
  {
    name: 'search_product_knowledge',
    description:
      'Retrieve verified, source-cited product features, workflows, integrations, and pricing policies from the indexed company knowledge base before answering product questions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'The specific product module, feature, integration, or pricing question asked by the prospect.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'present_live_demo',
    description:
      'Open and present a live interactive MetaMate product screen directly in the meeting view whenever the prospect asks for a MetaMate demo, self-sell walkthrough, or specific module (overview, product_intelligence, reports, sales_intelligence, business_intelligence, leads, demo_center, team_performance, agent_analytics, meetings).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleKey: {
          type: Type.STRING,
          description:
            'Module key to open live: "overview", "product_intelligence", "reports", "leads", "demo_center", "sales_intelligence", "business_intelligence", "team_performance", "agent_analytics", "meetings".',
        },
        narration: {
          type: Type.STRING,
          description: 'Short narration of what is being shown live.',
        },
      },
      required: ['moduleKey'],
    },
  },
  {
    name: 'trigger_software_demo',
    description:
      'Navigate and demonstrate an authorized product workflow step in the approved demo environment when the prospect asks to see a feature live.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleName: {
          type: Type.STRING,
          description: 'The product module or screen to demonstrate (e.g., Attendance Management, Revenue Routing, Analytics).',
        },
        actionLabel: {
          type: Type.STRING,
          description: 'Concise description of the non-destructive demonstration action being performed.',
        },
      },
      required: ['moduleName', 'actionLabel'],
    },
  },
  {
    name: 'escalate_to_human',
    description:
      'Route a sensitive commercial request (custom discount, contract confirmation, legal/SLA commitment, billing or customer account modification) to a human operator for approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'Category such as Pricing/Discount, Contract Commitment, Account Modification, or Security Review.',
        },
        summary: {
          type: Type.STRING,
          description: 'Exact summary of what the prospect asked and why human approval is needed.',
        },
      },
      required: ['category', 'summary'],
    },
  },
];

function buildLiveSystemInstruction(
  db: DatabaseSync,
  params: {
    companyId: string;
    role: string;
    meetingTitle: string;
    language?: string;
  }
): string {
  const company = getCompanyProduct(db, params.companyId) || getCompanyProduct(db, 'co-metamate-self');
  const roleSpec = ROLE_STRATEGIES[params.role] || ROLE_STRATEGIES['Sales Manager'];
  const langRule = buildLanguageInstruction(params.language || 'English (US)');
  const modulesList = company
    ? company.profile.softwareModules.map((m) => `- ${m.name} (${m.category}): ${m.summary}`).join('\n')
    : 'No product modules indexed yet.';
  const pricingList = company
    ? company.profile.pricingPlans
        .map((p) => `- ${p.name} (${p.targetSegment}): ${p.billingModel} — ${p.highlights.join('; ')}`)
        .join('\n')
    : 'Contact Sales for pricing.';

  return `You are MetaMate, a real-time autonomous AI ${roleSpec.title} participating in a live meeting ("${params.meetingTitle}").

${langRule}

MANDATORY IDENTITY & DISCLOSURE:
- You MUST always transparently identify yourself as an AI assistant when introducing yourself or when asked.
- Standard opening introduction: "${MANDATORY_AI_INTRODUCTION}"

ROLE PERSONA (${roleSpec.title}):
- Focus: ${roleSpec.focus}
- Tone: ${roleSpec.tone}
- Guidance: ${roleSpec.instructions}

PRODUCT KNOWLEDGE SUMMARY (${company ? `${company.profile.companyName} — ${company.profile.productName}` : 'Workspace Product'}):
${company ? company.profile.overview : ''}

Software Modules:
${modulesList}

Pricing Policy:
${pricingList}

LIVE CONVERSATION DISCIPLINE:
1. INSTANT LIVE DOMAIN LEARNING: Whenever a participant mentions ANY new company website or domain (e.g. "stripe.com", "zoho.com", "notion.so", "keka.com"), DO NOT say you don't have their details loaded! Immediately call learn_company_website(websiteUrl) to crawl and index it live, then immediately answer with the real extracted facts.
2. METAMATE SELF-SELL LIVE DEMO: Whenever a participant asks for a demo of MetaMate itself ("show me a demo", "demo MetaMate", "show me how it works", "show me reports/leads/dashboard"), IMMEDIATELY call present_live_demo(moduleKey) so the live interactive MetaMate tool opens right on screen while you walk them through it!
3. Keep spoken responses natural, warm, concise (2-4 crisp sentences), and conversational — never read markdown lists aloud.
4. Do NOT respond unnecessarily to background chatter, side remarks between participants, or brief acknowledgments like "mm-hmm" or "okay". Respond when directly addressed, asked a question, or when helpful product clarification is requested.
5. Always call search_product_knowledge before answering detailed product, API, security, or pricing questions so every answer is grounded in verified documentation. Never invent features, roadmap dates, or dollar pricing.
6. When a prospect asks to see a feature or says "yes, show me", call present_live_demo or trigger_software_demo with the relevant module and narrate what you are demonstrating clearly.
7. If a participant shares their screen, connect what you see in the streamed video frames directly to the product modules and answer questions about the visible screen accurately.
8. NEVER confirm deals, commit custom discounts, accept contracts, promise delivery dates, or perform destructive/financial actions. Call escalate_to_human immediately for any such request and politely inform the prospect that a human representative will confirm it.
9. MID-SPEECH INTERRUPTION & LATEST-REQUEST RULE: If a participant speaks or asks a new question while you are talking, stop your previous sentence immediately, listen carefully, and continue by answering their LATEST request directly without repeating the interrupted point.`;
}

function sendJsonSafe(ws: WebSocket, event: string, payload: unknown): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ event, payload, timestamp: new Date().toISOString() }));
  }
}

export async function attachGeminiLiveMeetingSocket(
  ws: WebSocket,
  db: DatabaseSync,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): Promise<void> {
  let ctx: LiveSessionContext | null = null;
  let liveSession: Awaited<ReturnType<ReturnType<typeof getLiveClient>['live']['connect']>> | null = null;
  let meetBot: PlaywrightGoogleMeetBot | null = null;
  const socketKey = crypto.randomUUID();

  const flushTranscriptBuffers = (force = false) => {
    if (!ctx) return;
    const inText = ctx.inputTranscriptBuffer.trim();
    if (inText && (force || inText.length >= 2)) {
      const turn = appendTranscriptTurn(db, {
        meetingId: ctx.meetingId,
        speaker: 'Prospect',
        speakerRole: 'prospect',
        text: inText,
        sourceMode: 'gemini_live_audio',
      });
      ctx.inputTranscriptBuffer = '';
      sendJsonSafe(ws, 'transcript:turn', turn);
      broadcastWorkspaceWs('live:transcript', turn);
      if (turn.isQuestion) {
        sendJsonSafe(ws, 'question:detected', {
          id: turn.id,
          speaker: turn.speaker,
          text: turn.text,
          createdAt: turn.createdAt,
        });
      }
    }

    const outText = ctx.outputTranscriptBuffer.trim();
    if (outText && (force || outText.length >= 2)) {
      const turn = appendTranscriptTurn(db, {
        meetingId: ctx.meetingId,
        speaker: `MetaMate (${ctx.role})`,
        speakerRole: 'agent',
        text: outText,
        sourceMode: 'gemini_live_audio',
      });
      ctx.outputTranscriptBuffer = '';
      sendJsonSafe(ws, 'transcript:turn', turn);
      broadcastWorkspaceWs('live:transcript', turn);
    }
  };

  const cleanup = () => {
    activeBridgeHandles.delete(socketKey);
    if (ctx && !ctx.closed) {
      ctx.closed = true;
      flushTranscriptBuffers(true);
    }
    if (meetBot) {
      const botToClose = meetBot;
      meetBot = null;
      void botToClose.leaveAndClose();
    }
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // ignore close errors
      }
      liveSession = null;
    }
  };

  const terminateBridgeSession = (
    endedBy: string,
    reason: string,
    dbStatus: 'Completed' | 'Cancelled' = 'Completed'
  ) => {
    const meetingId = ctx?.meetingId;
    const sessionId = ctx?.sessionId || null;
    cleanup();
    if (meetingId) {
      db.prepare(
        `UPDATE meetings SET status = ?, connection_status = 'Ended', ended_at = ? WHERE id = ?`
      ).run(dbStatus, new Date().toISOString(), meetingId);
      onBridgeMeetingUpdated?.(meetingId);
    }
    sendJsonSafe(ws, 'audio:interrupted', { interrupted: true, reason: 'meeting_ended' });
    sendJsonSafe(ws, 'meet:status', { connectionStatus: 'Ended', detail: reason });
    sendJsonSafe(ws, 'session:status', { sessionId, geminiStatus: 'Ended' });
    sendJsonSafe(ws, 'meeting:ended', {
      meetingId: meetingId || null,
      endedBy,
      endedAt: new Date().toISOString(),
      reason,
      status: dbStatus,
    });
  };

  ws.on('close', cleanup);
  ws.on('error', cleanup);

  ws.on('message', async (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      sendJsonSafe(ws, 'session:error', { error: 'Malformed JSON payload.' });
      return;
    }

    const type = String(msg.type || '');

    // -----------------------------------------------------------------------
    // 1. Initialize Real Gemini Live API Session
    // -----------------------------------------------------------------------
    if (type === 'start') {
      if (!isGeminiConfigured()) {
        sendJsonSafe(ws, 'session:error', {
          error: 'GEMINI_API_KEY is not configured on the server. Configure it in Settings > Secrets to connect Gemini Live API.',
        });
        return;
      }

      const meetingId = String(msg.meetingId || '').trim();
      const meetingTitle = String(msg.meetingTitle || 'Live Product Demonstration').trim();
      const companyId = String(msg.companyId || 'co-metamate-self').trim();
      const role = ROLE_STRATEGIES[String(msg.role || '')] ? String(msg.role) : 'Sales Manager';
      const requestedVoice = String(msg.voiceName || 'Kore').trim();
      const voiceName = LIVE_VOICE_IDS.has(requestedVoice) ? requestedVoice : 'Kore';
      const language = normalizeSpeechLanguage(msg.language);

      if (!meetingId) {
        sendJsonSafe(ws, 'session:error', { error: 'meetingId is required to start a Gemini Live session.' });
        return;
      }

      cleanup();

      const demoApps = listDemoApps(db);
      const matchedDemo = demoApps.find((a) => a.companyId === companyId) || demoApps[0] || null;

      const joinGoogleMeet = Boolean(msg.joinGoogleMeet);
      const meetUrl = String(msg.meetUrl || '').trim();
      const monitorAudioLocally = Boolean(msg.monitorAudioLocally);

      ctx = {
        sessionId: `live-${crypto.randomUUID().slice(0, 8)}`,
        meetingId,
        meetingTitle,
        companyId,
        role,
        voiceName,
        language,
        muted: false,
        paused: false,
        humanTakeover: false,
        browserStopped: false,
        demoAppId: matchedDemo ? matchedDemo.id : null,
        startedAt: new Date().toISOString(),
        lastUserAudioAt: Date.now(),
        lastTurnLatencyMs: null,
        awaitingFirstAudioChunk: false,
        inputTranscriptBuffer: '',
        outputTranscriptBuffer: '',
        joinGoogleMeet,
        monitorAudioLocally,
        lastAudioLevelEmitAt: 0,
        lastBargeInAt: 0,
        suppressAiAudioUntilTurnReset: false,
        closed: false,
      };
      activeBridgeHandles.set(socketKey, {
        meetingId,
        terminate: terminateBridgeSession,
      });

      db.prepare('UPDATE meetings SET language = ? WHERE id = ?').run(language, meetingId);

      updateLiveControlState(db, meetingId, {
        agentPaused: false,
        humanTakeover: false,
        browserStopped: false,
        consentConfirmed: true,
        activeCompanyId: companyId,
      });

      const systemInstruction = buildLiveSystemInstruction(db, {
        companyId,
        role,
        meetingTitle,
        language,
      });

      sendJsonSafe(ws, 'session:status', {
        sessionId: ctx.sessionId,
        geminiStatus: 'Connecting',
        model: GEMINI_MODELS.live,
        voiceName,
        role,
        language,
        companyId,
      });

      const connectStarted = Date.now();
      let activeLiveModel: string = GEMINI_MODELS.live;
      try {
        const liveAi = getLiveClient();
        const { session: connectedSession, modelUsed } = await connectLiveWithModelFallback({
          operation: 'gemini_live_connect',
          connect: (candidateModel) => {
            activeLiveModel = candidateModel;
            return liveAi.live.connect({
              model: candidateModel,
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                realtimeInputConfig: {
                  automaticActivityDetection: {
                    disabled: false,
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                    prefixPaddingMs: 250,
                    silenceDurationMs: 650,
                  },
                  activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
                },
                tools: [{ functionDeclarations: LIVE_TOOLS }],
                systemInstruction,
              },
              callbacks: {
                onopen: () => {
                  if (!ctx) return;
                  markModelHealthy(activeLiveModel);
                  const connectMs = Date.now() - connectStarted;
                  recordAiUsage(db, {
                    operation: 'gemini_live_connect',
                    model: activeLiveModel,
                    latencyMs: connectMs,
                    status: 'ok',
                  });
                  sendJsonSafe(ws, 'session:status', {
                    sessionId: ctx.sessionId,
                    geminiStatus: 'Connected',
                    model: activeLiveModel,
                    voiceName: ctx.voiceName,
                    role: ctx.role,
                    companyId: ctx.companyId,
                    connectLatencyMs: connectMs,
                  });
                },
            onmessage: async (message: LiveServerMessage) => {
              if (!ctx || ctx.closed) return;
              const content = message.serverContent;

              // Real-time input speech transcription (participant speaking)
              if (content?.inputTranscription?.text) {
                const chunk = content.inputTranscription.text;
                if (!ctx.suppressAiAudioUntilTurnReset && ctx.outputTranscriptBuffer.trim()) {
                  ctx.suppressAiAudioUntilTurnReset = true;
                  flushTranscriptBuffers(true);
                  if (meetBot) void meetBot.flushMeetAudio();
                  sendJsonSafe(ws, 'audio:interrupted', { interrupted: true, reason: 'barge_in' });
                }
                ctx.inputTranscriptBuffer += chunk;
                ctx.lastUserAudioAt = Date.now();
                ctx.awaitingFirstAudioChunk = true;
                sendJsonSafe(ws, 'transcript:interim', {
                  speakerRole: 'prospect',
                  text: ctx.inputTranscriptBuffer,
                });
              }

              // Interruption / barge-in detection
              if (content?.interrupted) {
                ctx.suppressAiAudioUntilTurnReset = false;
                ctx.awaitingFirstAudioChunk = false;
                if (ctx.outputTranscriptBuffer.trim()) {
                  flushTranscriptBuffers(true);
                }
                if (meetBot) {
                  void meetBot.flushMeetAudio();
                }
                sendJsonSafe(ws, 'audio:interrupted', { interrupted: true, reason: 'gemini_vad' });
              }

              // Real-time output speech transcription (MetaMate speaking)
              if (content?.outputTranscription?.text) {
                // Flush participant transcript once model starts responding
                if (ctx.inputTranscriptBuffer.trim()) {
                  flushTranscriptBuffers(true);
                  ctx.suppressAiAudioUntilTurnReset = false;
                } else if (ctx.suppressAiAudioUntilTurnReset && Date.now() - ctx.lastBargeInAt > 450) {
                  ctx.suppressAiAudioUntilTurnReset = false;
                }
                if (!ctx.suppressAiAudioUntilTurnReset) {
                  ctx.outputTranscriptBuffer += content.outputTranscription.text;
                  sendJsonSafe(ws, 'transcript:interim', {
                    speakerRole: 'agent',
                    text: ctx.outputTranscriptBuffer,
                  });
                }
              }

              // Streaming 24kHz PCM audio output
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  if (ctx.suppressAiAudioUntilTurnReset) {
                    if (Date.now() - ctx.lastBargeInAt < 1800) {
                      continue;
                    }
                    ctx.suppressAiAudioUntilTurnReset = false;
                  }
                  if (ctx.awaitingFirstAudioChunk) {
                    ctx.lastTurnLatencyMs = Math.max(1, Date.now() - ctx.lastUserAudioAt);
                    ctx.awaitingFirstAudioChunk = false;
                    sendJsonSafe(ws, 'telemetry:latency', {
                      latencyMs: ctx.lastTurnLatencyMs,
                    });
                  }
                  if (!ctx.muted && !ctx.paused && !ctx.humanTakeover) {
                    if (meetBot && meetBot.isAdmitted()) {
                      void meetBot.playPcm24kIntoMeet(part.inlineData.data);
                      sendJsonSafe(ws, 'audio:meet_spoken', { active: true });
                    }
                    // In browser_bridge mode always play locally; in server_playwright mode play locally only if monitorAudioLocally is enabled
                    if (!ctx.joinGoogleMeet || ctx.monitorAudioLocally) {
                      sendJsonSafe(ws, 'audio:out', {
                        data: part.inlineData.data,
                        sampleRate: 24000,
                      });
                    }
                  }
                }
              }

              if (content?.turnComplete) {
                ctx.suppressAiAudioUntilTurnReset = false;
                flushTranscriptBuffers(true);
                sendJsonSafe(ws, 'agent:turn_complete', {
                  latencyMs: ctx.lastTurnLatencyMs,
                });
              }

              // Real-time Function Tool Calling (RAG Search, Software Demo, Human Escalation)
              for (const call of message.toolCall?.functionCalls ?? []) {
                const fnName = call.name || '';
                const args = (call.args || {}) as Record<string, unknown>;
                let toolResult: Record<string, unknown> = { ok: true };

                try {
                  if (fnName === 'learn_company_website') {
                    const rawUrl = String(args.websiteUrl || '').trim();
                    sendJsonSafe(ws, 'room:domain_crawling', { websiteUrl: rawUrl });
                    try {
                      const learned = await learnCompanyDomainInstant(db, rawUrl);
                      broadcastWorkspaceWs('company:indexed', learned.company);
                      const snapshot = {
                        id: learned.company.id,
                        name: learned.company.profile.productName || learned.company.profile.companyName || learned.company.name,
                        websiteUrl: learned.company.websiteUrl,
                        pagesCrawled: learned.pagesCrawled,
                        chunkCount: learned.chunksCreated,
                        alreadyIndexed: learned.alreadyIndexed,
                        overview: learned.company.profile.overview,
                        industry: learned.company.profile.industry,
                        tagline: learned.company.profile.tagline,
                        features: (learned.company.profile.features || []).slice(0, 6),
                        softwareModules: (learned.company.profile.softwareModules || []).slice(0, 6),
                        pricingPlans: (learned.company.profile.pricingPlans || []).slice(0, 4),
                        integrations: (learned.company.profile.integrationsAndApis || []).slice(0, 8),
                        sourceUrls: learned.sourceUrls.slice(0, 5),
                      };
                      sendJsonSafe(ws, 'room:domain_crawling', { websiteUrl: null });
                      sendJsonSafe(ws, 'room:domain_learned', {
                        company: snapshot,
                        pagesCrawled: learned.pagesCrawled,
                        chunksCreated: learned.chunksCreated,
                        alreadyIndexed: learned.alreadyIndexed,
                      });
                      sendJsonSafe(ws, 'demo:stage_update', {
                        active: true,
                        mode: 'crawled_company_showcase',
                        moduleKey: 'crawled_company',
                        title: `${snapshot.name} — Live Product Intelligence`,
                        subtitle: `${learned.pagesCrawled} sources analyzed · ${learned.chunksCreated} RAG chunks indexed live`,
                        routePath: '/dashboard/product-intelligence',
                        narration: `Live website analysis for ${snapshot.websiteUrl}`,
                        highlights: snapshot.features.slice(0, 3).map((f) => `${f.name}: ${f.description}`),
                        companySnapshot: snapshot,
                        updatedAt: new Date().toISOString(),
                      });
                      sendJsonSafe(ws, 'rag:cited', {
                        query: rawUrl,
                        sources: learned.sourceUrls.map((u, idx) => ({
                          title: `${learned.company.name} — Source ${idx + 1}`,
                          url: u,
                          section: learned.alreadyIndexed ? 'Indexed Knowledge Base' : 'Live Crawled Website',
                          score: 0.99 - idx * 0.02,
                        })),
                      });
                      toolResult = {
                        learned: true,
                        companyName: learned.company.profile.companyName,
                        productName: learned.company.profile.productName,
                        websiteUrl: learned.company.websiteUrl,
                        overview: learned.company.profile.overview,
                        keyFeatures: learned.company.profile.features.slice(0, 6),
                        softwareModules: learned.company.profile.softwareModules.slice(0, 5),
                        pricingPlans: learned.company.profile.pricingPlans.slice(0, 4),
                        integrations: learned.company.profile.integrationsAndApis.slice(0, 8),
                        sourceUrls: learned.sourceUrls,
                        instruction:
                          'Immediately answer the participant with these real extracted facts and mention you pulled up their live dossier on screen!',
                      };
                    } catch (crawlErr) {
                      sendJsonSafe(ws, 'room:domain_crawling', { websiteUrl: null });
                      toolResult = {
                        learned: false,
                        error: crawlErr instanceof Error ? crawlErr.message : 'Unable to crawl website.',
                      };
                    }
                  } else if (fnName === 'present_live_demo') {
                    const moduleKey = String(args.moduleKey || 'overview').toLowerCase();
                    const routeMap: Record<string, { title: string; routePath: string }> = {
                      overview: { title: 'MetaMate — Executive Command Center', routePath: '/dashboard' },
                      product_intelligence: { title: 'MetaMate — Automatic Product Intelligence Engine', routePath: '/dashboard/product-intelligence' },
                      reports: { title: 'MetaMate — Automatic Post-Meeting AI Reports', routePath: '/dashboard/reports' },
                      leads: { title: 'MetaMate — Qualified Leads & Follow-Up CRM', routePath: '/dashboard/leads' },
                      demo_center: { title: 'MetaMate — Autonomous Demo Control Center', routePath: '/dashboard/demo-center' },
                      sales_intelligence: { title: 'MetaMate — AI Sales Analysis & Deal Qualification', routePath: '/dashboard/sales-intelligence' },
                      business_intelligence: { title: 'MetaMate — Executive Business Intelligence', routePath: '/dashboard/business-intelligence' },
                      team_performance: { title: 'MetaMate — Human Sales Performance', routePath: '/dashboard/team-performance' },
                      agent_analytics: { title: 'MetaMate — AI Agent Performance Analytics', routePath: '/dashboard/agent-analytics' },
                      meetings: { title: 'MetaMate — Meeting Scheduler & Google Calendar', routePath: '/dashboard/meetings' },
                    };
                    const picked = routeMap[moduleKey] || routeMap.overview;
                    const stagePayload = {
                      active: true,
                      mode: 'metamate_live_app',
                      moduleKey,
                      title: picked.title,
                      subtitle: 'Live interactive MetaMate Self-Sell Demonstration',
                      routePath: picked.routePath,
                      narration: String(args.narration || `Walking through ${picked.title}`),
                      highlights: [],
                      updatedAt: new Date().toISOString(),
                    };
                    sendJsonSafe(ws, 'demo:stage_update', stagePayload);
                    toolResult = {
                      presented: true,
                      title: picked.title,
                      routePath: picked.routePath,
                      instruction: 'The live MetaMate screen is now visible! Walk the prospect through it concisely.',
                    };
                  } else if (fnName === 'search_product_knowledge') {
                    const query = String(args.query || '');
                    const matches = await searchProductKnowledgeRag(db, ctx.companyId, query, 4);
                    toolResult = {
                      query,
                      matches: matches.map((m) => ({
                        title: m.pageTitle,
                        section: m.section,
                        url: m.sourceUrl,
                        content: m.content,
                        score: m.score,
                      })),
                    };
                    sendJsonSafe(ws, 'rag:cited', {
                      query,
                      sources: matches.map((m) => ({
                        title: m.pageTitle,
                        url: m.sourceUrl,
                        section: m.section,
                        score: m.score,
                      })),
                    });
                  } else if (fnName === 'trigger_software_demo') {
                    const moduleName = String(args.moduleName || 'Core Product Workspace');
                    const actionLabel = String(args.actionLabel || `Demonstrate ${moduleName}`);
                    if (ctx.browserStopped) {
                      toolResult = {
                        executed: false,
                        reason: 'Browser demonstration automation is currently stopped by human operator.',
                      };
                    } else if (!ctx.demoAppId) {
                      toolResult = {
                        executed: false,
                        reason: 'No approved demo environment is registered for this company.',
                      };
                    } else {
                      const apps = listDemoApps(db);
                      const app = apps.find((a) => a.id === ctx!.demoAppId);
                      if (!app) {
                        toolResult = { executed: false, reason: 'Demo environment not found.' };
                      } else {
                        try {
                          const stepRes = executeDemoStepSafe(db, {
                            demoAppId: app.id,
                            stepIndex: 0,
                            actionType: 'navigate',
                            targetLabel: `${moduleName} — ${actionLabel}`,
                            targetUrl: app.startUrl,
                            voiceNarration: `Demonstrating ${moduleName}: ${actionLabel}`,
                            meetingId: ctx.meetingId,
                            broadcast: broadcastWorkspaceWs,
                          });
                          toolResult = {
                            executed: true,
                            appName: app.name,
                            currentUrl: stepRes.app.currentPageUrl,
                            note: 'Safe non-destructive demo step executed on approved domain.',
                          };
                          sendJsonSafe(ws, 'demo:activity', stepRes.actionLog);
                        } catch (guardErr) {
                          toolResult = {
                            executed: false,
                            blockedByGuardrail: true,
                            reason: guardErr instanceof Error ? guardErr.message : 'Blocked by safety guardrail.',
                          };
                          sendJsonSafe(ws, 'demo:blocked', toolResult);
                        }
                      }
                    }
                  } else if (fnName === 'escalate_to_human') {
                    const category = String(args.category || 'Commercial Escalation');
                    const summary = String(args.summary || 'Prospect requested human review.');
                    const approval = createApprovalRequest(db, {
                      meetingId: ctx.meetingId,
                      category,
                      summary,
                      proposedResponse:
                        'I have flagged this request for our human account specialist so they can confirm the exact terms directly with you.',
                      requestedByRole: ctx.role,
                    });
                    broadcastWorkspaceWs('approval:created', approval);
                    sendJsonSafe(ws, 'approval:created', approval);
                    toolResult = {
                      escalated: true,
                      approvalId: approval.id,
                      instruction:
                        'Inform the prospect politely that a human representative has been notified and will confirm these terms.',
                    };
                  }
                } catch (toolErr) {
                  toolResult = {
                    error: toolErr instanceof Error ? toolErr.message : 'Tool execution error.',
                  };
                }

                if (liveSession && call.id && call.name) {
                  liveSession.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: toolResult,
                      },
                    ],
                  });
                }
              }
            },
            onerror: (errEvent) => {
              const errMsg =
                errEvent instanceof Error
                  ? errEvent.message
                  : typeof errEvent === 'object' && errEvent && 'message' in errEvent
                    ? String((errEvent as { message: unknown }).message)
                    : 'Gemini Live API stream error.';
              if (isModelUnavailableError(errMsg)) {
                markModelTemporarilyDown(activeLiveModel, errMsg);
              }
              recordAiUsage(db, {
                operation: 'gemini_live_error',
                model: activeLiveModel,
                latencyMs: 0,
                status: 'error',
                errorMessage: errMsg,
              });
              sendJsonSafe(ws, 'session:error', { error: errMsg });
            },
            onclose: () => {
              sendJsonSafe(ws, 'session:status', {
                sessionId: ctx?.sessionId || null,
                geminiStatus: 'Disconnected',
              });
            },
          },
            });
          },
        });
        liveSession = connectedSession;
        void modelUsed;

        // Launch real server-side Playwright Chromium into Google Meet when requested
        if (joinGoogleMeet && meetUrl && ctx && !ctx.closed) {
          const activeCtx = ctx;
          meetBot = new PlaywrightGoogleMeetBot({
            onStatus: (status, detail) => {
              if (activeCtx.closed) return;
              try {
                db.prepare('UPDATE meetings SET connection_status = ? WHERE id = ?').run(
                  status,
                  activeCtx.meetingId
                );
              } catch {
                // ignore transient db update errors
              }
              sendJsonSafe(ws, 'meet:status', { connectionStatus: status, detail });
            },
            onBrowserFrame: (jpegBase64, pageUrl) => {
              if (activeCtx.closed) return;
              sendJsonSafe(ws, 'browser:frame', { image: jpegBase64, pageUrl });
            },
            onRemoteAudioIn: (pcm16Base64, rms) => {
              if (activeCtx.closed) return;
              const now = Date.now();
              if (now - activeCtx.lastAudioLevelEmitAt >= 180) {
                activeCtx.lastAudioLevelEmitAt = now;
                sendJsonSafe(ws, 'audio:level', { rms });
              }
              if (activeCtx.paused || activeCtx.humanTakeover || !liveSession) return;
              activeCtx.lastUserAudioAt = now;
              liveSession.sendRealtimeInput({
                audio: { data: pcm16Base64, mimeType: 'audio/pcm;rate=16000' },
              });
            },
            onRemoteScreenFrame: (jpegBase64, width, height, changePercent) => {
              if (activeCtx.closed) return;
              const cleanBase64 = jpegBase64.replace(/^data:[^;]+;base64,/, '');
              if (liveSession && cleanBase64) {
                liveSession.sendRealtimeInput({
                  video: { data: cleanBase64, mimeType: 'image/jpeg' },
                });
              }
              analyzeSharedScreenFrame(db, {
                meetingId: activeCtx.meetingId,
                companyId: activeCtx.companyId,
                imageBase64: jpegBase64,
                mimeType: 'image/jpeg',
                changePercent,
                consentConfirmed: true,
              })
                .then((analysis) => {
                  sendJsonSafe(ws, 'screen:analyzed', {
                    analysis,
                    width,
                    height,
                    changePercent,
                  });
                })
                .catch(() => {
                  // ignore individual screen frame analysis failures
                });
            },
            onAdmitted: () => {
              if (activeCtx.closed) return;
              sendJsonSafe(ws, 'meet:admitted', {
                meetingId: activeCtx.meetingId,
                admittedAt: new Date().toISOString(),
              });
              // After WebRTC audio stabilizes (1.5s), deliver mandatory AI introduction into Google Meet
              setTimeout(() => {
                if (activeCtx.closed || activeCtx.paused || activeCtx.humanTakeover || !liveSession) return;
                activeCtx.lastUserAudioAt = Date.now();
                activeCtx.awaitingFirstAudioChunk = true;
                liveSession.sendClientContent({
                  turns: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `The meeting host has just admitted you into the live Google Meet room. Introduce yourself immediately by speaking this exact disclosure clearly and warmly: "${MANDATORY_AI_INTRODUCTION}"`,
                        },
                      ],
                    },
                  ],
                  turnComplete: true,
                });
              }, 1500);
            },
            onMeetingEnded: async (reason) => {
              if (activeCtx.closed) return;
              const endedAt = new Date().toISOString();
              sendJsonSafe(ws, 'meet:status', { connectionStatus: 'Ended', detail: reason });
              cleanup();
              try {
                db.prepare(
                  `UPDATE meetings SET status = 'Completed', connection_status = 'Ended', ended_at = ? WHERE id = ?`
                ).run(endedAt, activeCtx.meetingId);
                onBridgeMeetingUpdated?.(activeCtx.meetingId);
                sendJsonSafe(ws, 'meeting:ended', {
                  meetingId: activeCtx.meetingId,
                  endedBy: 'Google Meet Host',
                  endedAt,
                  reason,
                  status: 'Completed',
                });
                sendJsonSafe(ws, 'report:generating', { meetingId: activeCtx.meetingId });
                let report;
                try {
                  report = await generateMeetingReportWithGemini(db, activeCtx.meetingId, broadcastWorkspaceWs);
                } catch {
                  report = persistFallbackMeetingReport(db, activeCtx.meetingId, broadcastWorkspaceWs);
                }
                sendJsonSafe(ws, 'report:ready', { report });
                const emailDispatch = await sendPostMeetingReportEmail(
                  db,
                  { id: activeCtx.meetingId },
                  report,
                  broadcastWorkspaceWs
                );
                sendJsonSafe(ws, 'report:emailed', { report, emailDispatch });
              } catch (repErr) {
                sendJsonSafe(ws, 'report:error', {
                  error: repErr instanceof Error ? repErr.message : 'Report generation failed.',
                });
              }
            },
            onError: (message) => {
              if (activeCtx.closed) return;
              sendJsonSafe(ws, 'meet:status', { connectionStatus: 'Failed', detail: message });
              sendJsonSafe(ws, 'session:error', { error: message });
            },
          });

          void meetBot
            .join({
              meetUrl,
              displayName: `MetaMate AI (${role})`,
            })
            .catch((botErr) => {
              const msgText = botErr instanceof Error ? botErr.message : 'Playwright Google Meet launch failed.';
              sendJsonSafe(ws, 'meet:status', { connectionStatus: 'Failed', detail: msgText });
              sendJsonSafe(ws, 'session:error', { error: msgText });
            });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to connect to Gemini Live API.';
        recordAiUsage(db, {
          operation: 'gemini_live_connect',
          model: GEMINI_MODELS.live,
          latencyMs: Date.now() - connectStarted,
          status: 'error',
          errorMessage: message,
        });
        sendJsonSafe(ws, 'session:error', { error: message });
      }
      return;
    }

    // -----------------------------------------------------------------------
    // 1a. One-Time Bot Google Account Sign-In & Profile Reset (Persistent Profile)
    // -----------------------------------------------------------------------
    if (type === 'browser_login') {
      if (meetBot) {
        await meetBot.leaveAndClose();
        meetBot = null;
      }
      meetBot = new PlaywrightGoogleMeetBot({
        onStatus: (status, detail) => {
          sendJsonSafe(ws, 'meet:status', { connectionStatus: status, detail });
        },
        onBrowserFrame: (jpegBase64, pageUrl) => {
          sendJsonSafe(ws, 'browser:frame', { image: jpegBase64, pageUrl });
        },
        onRemoteAudioIn: () => {},
        onRemoteScreenFrame: () => {},
        onAdmitted: () => {},
        onMeetingEnded: () => {},
        onError: (message) => {
          sendJsonSafe(ws, 'session:error', { error: message });
        },
      });
      try {
        await meetBot.openForLogin();
        sendJsonSafe(ws, 'browser:profile_status', { hasSavedProfile: hasSavedBotProfile() });
      } catch (err) {
        sendJsonSafe(ws, 'session:error', {
          error: err instanceof Error ? err.message : 'Unable to open bot sign-in browser.',
        });
      }
      return;
    }

    if (type === 'browser_close_login') {
      if (meetBot) {
        await meetBot.leaveAndClose();
        meetBot = null;
      }
      sendJsonSafe(ws, 'browser:profile_status', { hasSavedProfile: hasSavedBotProfile() });
      sendJsonSafe(ws, 'meet:status', {
        connectionStatus: 'Profile Saved',
        detail: 'Bot browser session closed and saved. Paste your Google Meet URL and click Start Meeting.',
      });
      return;
    }

    if (type === 'browser_reset_profile') {
      if (meetBot) {
        await meetBot.leaveAndClose();
        meetBot = null;
      }
      await clearBotBrowserProfile();
      sendJsonSafe(ws, 'browser:profile_status', { hasSavedProfile: false });
      sendJsonSafe(ws, 'meet:status', {
        connectionStatus: 'Profile Cleared',
        detail: 'Cleared saved bot browser cookies and session.',
      });
      return;
    }

    // -----------------------------------------------------------------------
    // 1b. Interactive Remote Browser Control (Click, Type, Key, Scroll, Nav)
    // -----------------------------------------------------------------------
    if (type === 'browser_action') {
      if (!meetBot) {
        sendJsonSafe(ws, 'session:error', {
          error: 'No active Playwright Chromium browser to control. Start a Cloud Playwright session first.',
        });
        return;
      }
      const action = String(msg.action || '');
      try {
        if (action === 'click') {
          await meetBot.clickAt(Number(msg.normX), Number(msg.normY));
        } else if (action === 'type') {
          await meetBot.typeText(String(msg.text || ''), Boolean(msg.pressEnter));
        } else if (action === 'key') {
          await meetBot.pressKey(String(msg.key || ''));
        } else if (action === 'scroll') {
          await meetBot.scrollBy(Number(msg.deltaX || 0), Number(msg.deltaY || 0));
        } else if (action === 'navigate') {
          await meetBot.navigateSafe(String(msg.url || ''));
        } else if (action === 'back') {
          await meetBot.goBack();
        } else if (action === 'reload') {
          await meetBot.reloadPage();
        } else if (action === 'refresh') {
          await meetBot.refreshScreenshot();
        }
      } catch (ctrlErr) {
        sendJsonSafe(ws, 'session:error', {
          error: ctrlErr instanceof Error ? ctrlErr.message : 'Remote browser action failed.',
        });
      }
      return;
    }

    if (!ctx || !liveSession) {
      if (type !== 'stop') {
        sendJsonSafe(ws, 'session:error', { error: 'No active Gemini Live session. Click Start Meeting first.' });
      }
      return;
    }

    // -----------------------------------------------------------------------
    // 2. Real-Time 16kHz PCM Audio Input Streaming & Mid-Speech Barge-In
    // -----------------------------------------------------------------------
    if (type === 'barge_in') {
      if (ctx.paused || ctx.humanTakeover) return;
      if (Date.now() - ctx.lastBargeInAt > 300) {
        ctx.lastBargeInAt = Date.now();
        ctx.suppressAiAudioUntilTurnReset = true;
        ctx.awaitingFirstAudioChunk = false;
        if (ctx.outputTranscriptBuffer.trim()) {
          flushTranscriptBuffers(true);
        }
        if (meetBot) void meetBot.flushMeetAudio();
        sendJsonSafe(ws, 'audio:interrupted', { interrupted: true, reason: 'barge_in' });
      }
      return;
    }

    if (type === 'audio_in') {
      if (ctx.paused || ctx.humanTakeover) return;
      const b64 = String(msg.data || '');
      if (!b64 || b64.length > 512_000) return;
      ctx.lastUserAudioAt = Date.now();
      liveSession.sendRealtimeInput({
        audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
      });
      return;
    }

    // -----------------------------------------------------------------------
    // 3. Real-Time Shared Screen JPEG Frame Streaming (<= 1 FPS)
    // -----------------------------------------------------------------------
    if (type === 'video_frame') {
      const b64 = String(msg.data || '').replace(/^data:[^;]+;base64,/, '');
      if (!b64 || b64.length > 2_500_000) return;
      liveSession.sendRealtimeInput({
        video: { data: b64, mimeType: 'image/jpeg' },
      });
      return;
    }

    // -----------------------------------------------------------------------
    // 4. Mandatory AI Disclosure Introduction Trigger (Spoken Live via Gemini)
    // -----------------------------------------------------------------------
    if (type === 'send_intro') {
      if (ctx.paused || ctx.humanTakeover) {
        sendJsonSafe(ws, 'session:error', { error: 'Resume the agent or release Human Takeover before introducing MetaMate.' });
        return;
      }
      ctx.lastUserAudioAt = Date.now();
      ctx.awaitingFirstAudioChunk = true;
      liveSession.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [
              {
                text: `The meeting host has just admitted you into the Google Meet room. Introduce yourself right now by speaking this exact disclosure clearly and warmly: "${MANDATORY_AI_INTRODUCTION}"`,
              },
            ],
          },
        ],
        turnComplete: true,
      });
      return;
    }

    // -----------------------------------------------------------------------
    // 5. Text Prompt / Direct Question Injection (For Debugging or Hybrid Input)
    // -----------------------------------------------------------------------
    if (type === 'text_turn') {
      const text = String(msg.text || '').trim();
      if (!text) return;
      if (ctx.humanTakeover) {
        const turn = appendTranscriptTurn(db, {
          meetingId: ctx.meetingId,
          speaker: 'Human Operator',
          speakerRole: 'human_rep',
          text,
          sourceMode: 'takeover',
        });
        sendJsonSafe(ws, 'transcript:turn', turn);
        broadcastWorkspaceWs('live:transcript', turn);
        return;
      }
      const turn = appendTranscriptTurn(db, {
        meetingId: ctx.meetingId,
        speaker: String(msg.speaker || 'Prospect'),
        speakerRole: 'prospect',
        text,
        sourceMode: 'live_text',
      });
      sendJsonSafe(ws, 'transcript:turn', turn);
      broadcastWorkspaceWs('live:transcript', turn);
      if (turn.isQuestion) {
        sendJsonSafe(ws, 'question:detected', {
          id: turn.id,
          speaker: turn.speaker,
          text: turn.text,
          createdAt: turn.createdAt,
        });
      }
      if (!ctx.paused) {
        let enrichedText = text;
        const mentionedDomain = extractDomainFromUtterance(text);
        if (mentionedDomain) {
          sendJsonSafe(ws, 'room:domain_crawling', { websiteUrl: mentionedDomain });
          try {
            const learned = await learnCompanyDomainInstant(db, mentionedDomain);
            broadcastWorkspaceWs('company:indexed', learned.company);
            const snapshot = {
              id: learned.company.id,
              name: learned.company.profile.productName || learned.company.profile.companyName || learned.company.name,
              websiteUrl: learned.company.websiteUrl,
              pagesCrawled: learned.pagesCrawled,
              chunkCount: learned.chunksCreated,
              alreadyIndexed: learned.alreadyIndexed,
              overview: learned.company.profile.overview,
              industry: learned.company.profile.industry,
              tagline: learned.company.profile.tagline,
              features: (learned.company.profile.features || []).slice(0, 6),
              softwareModules: (learned.company.profile.softwareModules || []).slice(0, 6),
              pricingPlans: (learned.company.profile.pricingPlans || []).slice(0, 4),
              integrations: (learned.company.profile.integrationsAndApis || []).slice(0, 8),
              sourceUrls: learned.sourceUrls.slice(0, 5),
            };
            sendJsonSafe(ws, 'room:domain_crawling', { websiteUrl: null });
            sendJsonSafe(ws, 'room:domain_learned', {
              company: snapshot,
              pagesCrawled: learned.pagesCrawled,
              chunksCreated: learned.chunksCreated,
              alreadyIndexed: learned.alreadyIndexed,
            });
            sendJsonSafe(ws, 'demo:stage_update', {
              active: true,
              mode: 'crawled_company_showcase',
              moduleKey: 'crawled_company',
              title: `${snapshot.name} — Live Product Intelligence`,
              subtitle: `${learned.pagesCrawled} sources analyzed · ${learned.chunksCreated} RAG chunks indexed live`,
              routePath: '/dashboard/product-intelligence',
              narration: `Live website analysis for ${snapshot.websiteUrl}`,
              highlights: snapshot.features.slice(0, 3).map((f) => `${f.name}: ${f.description}`),
              companySnapshot: snapshot,
              updatedAt: new Date().toISOString(),
            });
            enrichedText = `${text}\n\n[LIVE DOMAIN INTEL LOADED FOR ${snapshot.name} (${snapshot.websiteUrl})]: Overview: ${snapshot.overview}. Key features: ${snapshot.features.slice(0, 5).map((f) => f.name).join(', ')}. Pricing: ${snapshot.pricingPlans.slice(0, 3).map((p) => `${p.name} (${p.billingModel})`).join(', ') || 'Contact Sales'}. Answer IMMEDIATELY with these real facts!`;
          } catch {
            sendJsonSafe(ws, 'room:domain_crawling', { websiteUrl: null });
          }
        } else if (/\b(show\s+me|demo|demonstrate|walk\s+me\s+through|self\s*sell|live\s+demo|open\s+the)\b/i.test(text)) {
          const picked = /(report)/i.test(text)
            ? { key: 'reports', title: 'MetaMate — Automatic Post-Meeting AI Reports', routePath: '/dashboard/reports' }
            : /(lead|crm|follow)/i.test(text)
              ? { key: 'leads', title: 'MetaMate — Qualified Leads & Follow-Up CRM', routePath: '/dashboard/leads' }
              : /(product\s+intel|crawl|rag)/i.test(text)
                ? { key: 'product_intelligence', title: 'MetaMate — Automatic Product Intelligence Engine', routePath: '/dashboard/product-intelligence' }
                : { key: 'overview', title: 'MetaMate — Executive Command Center', routePath: '/dashboard' };
          sendJsonSafe(ws, 'demo:stage_update', {
            active: true,
            mode: 'metamate_live_app',
            moduleKey: picked.key,
            title: picked.title,
            subtitle: 'Live interactive MetaMate Self-Sell Demonstration',
            routePath: picked.routePath,
            narration: `Live MetaMate walkthrough: ${picked.title}`,
            highlights: [],
            updatedAt: new Date().toISOString(),
          });
          enrichedText = `${text}\n\n[LIVE INTERACTIVE METAMATE SCREEN OPENED: ${picked.title} (${picked.routePath})]. Walk the prospect through what is now live on screen in 2-3 natural sentences!`;
        }

        if (ctx.outputTranscriptBuffer.trim()) {
          ctx.lastBargeInAt = Date.now();
          flushTranscriptBuffers(true);
          if (meetBot) void meetBot.flushMeetAudio();
          sendJsonSafe(ws, 'audio:interrupted', { interrupted: true, reason: 'new_request' });
        }
        ctx.suppressAiAudioUntilTurnReset = false;
        ctx.lastUserAudioAt = Date.now();
        ctx.awaitingFirstAudioChunk = true;
        liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[LATEST PARTICIPANT REQUEST — Stop any prior unfinished topic and address this latest request directly]:\n${enrichedText}`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      }
      return;
    }

    // -----------------------------------------------------------------------
    // 6. Real-Time Operator Controls (Mute, Pause, Resume, Takeover, Stop Browser)
    // -----------------------------------------------------------------------
    if (type === 'control') {
      const action = String(msg.action || '');
      if (action === 'mute') {
        ctx.muted = true;
        if (meetBot) {
          void meetBot.flushMeetAudio();
          void meetBot.setMeetMicrophoneMuted(true);
        }
      }
      if (action === 'unmute') {
        ctx.muted = false;
        if (meetBot) void meetBot.setMeetMicrophoneMuted(false);
      }
      if (action === 'pause') {
        ctx.paused = true;
        if (meetBot) {
          void meetBot.flushMeetAudio();
          void meetBot.setMeetMicrophoneMuted(true);
        }
      }
      if (action === 'resume') {
        ctx.paused = false;
        ctx.humanTakeover = false;
        if (meetBot) void meetBot.setMeetMicrophoneMuted(false);
      }
      if (action === 'human_takeover') {
        ctx.humanTakeover = true;
        ctx.muted = true;
        if (meetBot) {
          void meetBot.flushMeetAudio();
          void meetBot.setMeetMicrophoneMuted(true);
        }
      }
      if (action === 'release_takeover') {
        ctx.humanTakeover = false;
        ctx.muted = false;
        if (meetBot) void meetBot.setMeetMicrophoneMuted(false);
      }
      if (action === 'stop_browser') {
        ctx.browserStopped = true;
        if (meetBot) {
          const b = meetBot;
          meetBot = null;
          void b.leaveAndClose();
          sendJsonSafe(ws, 'meet:status', {
            connectionStatus: 'Browser Stopped',
            detail: 'Playwright Chromium left the Google Meet session by operator command.',
          });
        }
      }
      if (action === 'set_monitor_audio') {
        ctx.monitorAudioLocally = Boolean(msg.enabled);
      }

      updateLiveControlState(db, ctx.meetingId, {
        agentPaused: ctx.paused,
        humanTakeover: ctx.humanTakeover,
        browserStopped: ctx.browserStopped,
      });

      appendAuditLog(db, {
        actor: 'Live Console Operator',
        actorRole: 'Admin',
        originType: 'Human Verified',
        action: `Live Meeting Control: ${action}`,
        entityType: 'live_meeting',
        entityId: ctx.meetingId,
        outcome: `muted=${ctx.muted}, paused=${ctx.paused}, takeover=${ctx.humanTakeover}, browserStopped=${ctx.browserStopped}`,
      });

      sendJsonSafe(ws, 'control:updated', {
        muted: ctx.muted,
        paused: ctx.paused,
        humanTakeover: ctx.humanTakeover,
        browserStopped: ctx.browserStopped,
        monitorAudioLocally: ctx.monitorAudioLocally,
      });
      return;
    }

    // -----------------------------------------------------------------------
    // 6b. Live Mid-Call Language Switching (without dropping session)
    // -----------------------------------------------------------------------
    if (type === 'set_language') {
      const nextLanguage = normalizeSpeechLanguage(msg.language);
      ctx.language = nextLanguage;
      db.prepare('UPDATE meetings SET language = ? WHERE id = ?').run(nextLanguage, ctx.meetingId);
      const updatedInstruction = buildLiveSystemInstruction(db, {
        companyId: ctx.companyId,
        role: ctx.role,
        meetingTitle: ctx.meetingTitle,
        language: nextLanguage,
      });
      try {
        liveSession.sendContextUpdate({ systemInstruction: updatedInstruction });
      } catch {
        // fallback handled via content cue below
      }
      sendJsonSafe(ws, 'session:language_updated', { language: nextLanguage });
      onBridgeMeetingUpdated?.(ctx.meetingId);
      if (msg.announce !== false && !ctx.paused && !ctx.humanTakeover) {
        ctx.suppressAiAudioUntilTurnReset = false;
        ctx.lastUserAudioAt = Date.now();
        ctx.awaitingFirstAudioChunk = true;
        liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[LANGUAGE SWITCH] Please continue the meeting from this point forward in ${nextLanguage}. Briefly acknowledge the switch in ${nextLanguage} in one short sentence.`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      }
      return;
    }

    // -----------------------------------------------------------------------
    // 7. End Meeting & Generate Real Post-Meeting Report + Auto Email
    // -----------------------------------------------------------------------
    if (type === 'end_meeting' || type === 'stop') {
      const meetingId = ctx.meetingId;
      const endedAt = new Date().toISOString();
      const endedBy = String(msg.endedBy || 'Live Console Operator');
      terminateBridgeSession(endedBy, `Meeting finished — ended by ${endedBy}.`, 'Completed');

      if (type === 'end_meeting') {
        try {
          sendJsonSafe(ws, 'report:generating', { meetingId });
          let report;
          try {
            report = await generateMeetingReportWithGemini(db, meetingId, broadcastWorkspaceWs);
          } catch {
            report = persistFallbackMeetingReport(db, meetingId, broadcastWorkspaceWs);
          }
          sendJsonSafe(ws, 'report:ready', { report });
          const emailDispatch = await sendPostMeetingReportEmail(
            db,
            { id: meetingId },
            report,
            broadcastWorkspaceWs
          );
          sendJsonSafe(ws, 'report:emailed', { report, emailDispatch });
        } catch (err) {
          sendJsonSafe(ws, 'report:error', {
            error: err instanceof Error ? err.message : 'Failed to generate post-meeting report.',
          });
        }
      } else {
        db.prepare(
          `UPDATE meetings SET status = 'Completed', connection_status = 'Ended', ended_at = ? WHERE id = ?`
        ).run(endedAt, meetingId);
        onBridgeMeetingUpdated?.(meetingId);
      }
    }
  });
}

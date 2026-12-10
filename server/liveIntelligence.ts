import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  GEMINI_MODELS,
  ThinkingLevel,
  Type,
  extractUsageTokens,
  getAiClient,
  getTtsClient,
  recordAiUsage,
  withGeminiRetry,
} from './geminiClient.ts';
import { getCompanyProduct, searchProductKnowledgeRag } from './crawlerRag.ts';
import { createApprovalRequest, getLiveControlState } from './demoEngine.ts';

function nowIso(): string {
  return new Date().toISOString();
}

export function initLiveIntelligenceTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS live_transcripts (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      speaker TEXT NOT NULL,
      speaker_role TEXT NOT NULL,
      text TEXT NOT NULL,
      is_question INTEGER NOT NULL DEFAULT 0,
      source_mode TEXT NOT NULL DEFAULT 'audio',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS screen_analyses (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      change_percent REAL NOT NULL DEFAULT 0,
      active_application TEXT NOT NULL,
      page_summary TEXT NOT NULL,
      visible_elements_json TEXT NOT NULL,
      detected_workflow TEXT NOT NULL,
      presenter_context TEXT NOT NULL,
      product_alignment TEXT NOT NULL,
      suggested_talking_point TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brain_decisions (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      role TEXT NOT NULL,
      input_text TEXT NOT NULL,
      decision_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales_intelligence_runs (
      id TEXT PRIMARY KEY,
      analysis_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

// ---------------------------------------------------------------------------
// Module 3: Autonomous Sales Personalities
// ---------------------------------------------------------------------------

export const ROLE_STRATEGIES: Record<
  string,
  {
    title: string;
    focus: string;
    tone: string;
    instructions: string;
  }
> = {
  'Sales Manager': {
    title: 'Sales Manager',
    focus: 'Discovery, business value, ROI framing, objection handling, and qualification.',
    tone: 'Warm, confident, consultative executive advisor — concise and never pushy or robotic.',
    instructions:
      'Lead with business outcomes and ROI. Qualify timeline, decision makers, and current workflow pain. Ask one sharp discovery or qualification question after answering clearly. Escalate pricing discounts, contracts, or deal terms to a human account executive.',
  },
  'Product Specialist': {
    title: 'Product Specialist',
    focus: 'Software workflows, technical architecture, APIs, integrations, and live demonstrations.',
    tone: 'Articulate, precise, helpful solutions engineer — explains complex workflows simply.',
    instructions:
      'Give concrete, technically accurate product answers strictly grounded in verified RAG documentation. Relate what is visible on the shared screen directly to software modules, APIs, security controls, and guided walkthrough steps.',
  },
  'Operations Manager': {
    title: 'Operations Manager',
    focus: 'Process rollout, SLA governance, implementation milestones, and cross-team workflows.',
    tone: 'Structured, pragmatic, dependable operational leader.',
    instructions:
      'Focus on implementation clarity, workflow handoffs, permissions, audit trails, and risk mitigation. Highlight measurable time savings and rollout governance.',
  },
  'Customer Success Representative': {
    title: 'Customer Success Representative',
    focus: 'Onboarding, adoption best practices, team enablement, and long-term value realization.',
    tone: 'Empathetic, patient, encouraging customer partner.',
    instructions:
      'Focus on smooth onboarding, user adoption, training guidance, and resolving day-to-day questions clearly so customer teams achieve value quickly.',
  },
};

const VOICE_PROFILE_MAP: Record<string, { voiceName: string; style: string }> = {
  'Clear Neutral (US)': {
    voiceName: 'Kore',
    style: 'Warm, clear, natural human enterprise sales manager speaking conversationally',
  },
  'Warm Executive (US)': {
    voiceName: 'Zephyr',
    style: 'Confident, poised executive advisor speaking calmly and warmly',
  },
  'Articulate Neutral (UK)': {
    voiceName: 'Charon',
    style: 'Articulate, composed product specialist speaking clearly at a natural pace',
  },
  'Energetic Consultative': {
    voiceName: 'Puck',
    style: 'Engaging, friendly, consultative SaaS specialist speaking naturally',
  },
};

// ---------------------------------------------------------------------------
// Module 2A: Live Audio Transcription (gemini-3.5-transcribe)
// ---------------------------------------------------------------------------

export async function transcribeMeetingAudio(
  db: DatabaseSync,
  params: {
    meetingId: string;
    audioBase64: string;
    mimeType: string;
    speaker?: string;
    consentConfirmed: boolean;
  }
): Promise<{
  transcript: {
    id: string;
    meetingId: string;
    speaker: string;
    speakerRole: string;
    text: string;
    isQuestion: boolean;
    sourceMode: string;
    createdAt: string;
  };
}> {
  if (!params.consentConfirmed) {
    throw new Error(
      'Explicit participant disclosure and consent must be confirmed before capturing or transcribing meeting audio.'
    );
  }
  const cleanBase64 = (params.audioBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64) {
    throw new Error('Audio payload is empty.');
  }
  if (cleanBase64.length > 9_000_000) {
    throw new Error('Audio clip exceeds the maximum 6MB capture limit.');
  }

  const ai = getAiClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODELS.transcribe,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: params.mimeType || 'audio/webm',
                data: cleanBase64,
              },
            },
            {
              text: 'Transcribe this live meeting audio accurately in English (or preserve the spoken language clearly). Return only the spoken words without commentary.',
            },
          ],
        },
      })
    );

    const tokens = extractUsageTokens(response);
    recordAiUsage(db, {
      operation: 'live_audio_transcribe',
      model: GEMINI_MODELS.transcribe,
      ...tokens,
      latencyMs: Date.now() - started,
      status: 'ok',
    });

    const text = (response.text || '').trim();
    if (!text) {
      throw new Error('No intelligible speech was detected in the recorded audio clip.');
    }

    const isQuestion = /\?$|^(how|what|why|when|where|can|does|do|is|are|will|would|could)\b/i.test(text);
    const id = `trn-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = nowIso();
    const speaker = (params.speaker || 'Prospect').trim().slice(0, 80);

    db.prepare(
      `INSERT INTO live_transcripts (id, meeting_id, speaker, speaker_role, text, is_question, source_mode, created_at)
       VALUES (?, ?, ?, 'prospect', ?, ?, 'audio', ?)`
    ).run(id, params.meetingId, speaker, text, isQuestion ? 1 : 0, createdAt);

    return {
      transcript: {
        id,
        meetingId: params.meetingId,
        speaker,
        speakerRole: 'prospect',
        text,
        isQuestion,
        sourceMode: 'audio',
        createdAt,
      },
    };
  } catch (err) {
    recordAiUsage(db, {
      operation: 'live_audio_transcribe',
      model: GEMINI_MODELS.transcribe,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export function appendTranscriptTurn(
  db: DatabaseSync,
  params: {
    meetingId: string;
    speaker: string;
    speakerRole: 'prospect' | 'agent' | 'human_rep' | 'system';
    text: string;
    sourceMode?: string;
  }
) {
  const id = `trn-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = nowIso();
  const text = params.text.trim();
  const isQuestion =
    params.speakerRole === 'prospect' &&
    /\?$|^(how|what|why|when|where|can|does|do|is|are|will|would|could)\b/i.test(text);

  db.prepare(
    `INSERT INTO live_transcripts (id, meeting_id, speaker, speaker_role, text, is_question, source_mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.meetingId,
    params.speaker.slice(0, 80),
    params.speakerRole,
    text,
    isQuestion ? 1 : 0,
    params.sourceMode || 'text',
    createdAt
  );

  return {
    id,
    meetingId: params.meetingId,
    speaker: params.speaker.slice(0, 80),
    speakerRole: params.speakerRole,
    text,
    isQuestion,
    sourceMode: params.sourceMode || 'text',
    createdAt,
  };
}

export function listMeetingTranscripts(db: DatabaseSync, meetingId: string, limit = 60) {
  const rows = db
    .prepare(
      'SELECT * FROM live_transcripts WHERE meeting_id = ? ORDER BY created_at ASC LIMIT ?'
    )
    .all(meetingId, limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    meetingId: String(r.meeting_id),
    speaker: String(r.speaker),
    speakerRole: String(r.speaker_role),
    text: String(r.text),
    isQuestion: Boolean(r.is_question),
    sourceMode: String(r.source_mode),
    createdAt: String(r.created_at),
  }));
}

// ---------------------------------------------------------------------------
// Module 2B: Live Screen Understanding (gemini-4-hydrogen Multimodal)
// ---------------------------------------------------------------------------

export async function analyzeSharedScreenFrame(
  db: DatabaseSync,
  params: {
    meetingId: string;
    companyId: string;
    imageBase64: string;
    mimeType?: string;
    changePercent?: number;
    consentConfirmed: boolean;
  }
) {
  if (!params.consentConfirmed) {
    throw new Error('Participant disclosure and consent must be confirmed before analyzing shared screens.');
  }
  const cleanBase64 = (params.imageBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64) {
    throw new Error('Screen frame image is empty.');
  }
  if (cleanBase64.length > 7_000_000) {
    throw new Error('Screen frame exceeds maximum allowed size.');
  }

  const company = getCompanyProduct(db, params.companyId);
  const productSummary = company
    ? `${company.profile.productName}: ${company.profile.overview}\nKey modules: ${company.profile.softwareModules.map((m) => m.name).join(', ')}`
    : 'General B2B SaaS product';

  const ai = getAiClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODELS.reasoning,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              {
                text: `You are MetaMate's Live Screen Understanding engine inside an authorized product demonstration meeting.
Analyze the shared screen image carefully and relate what is visible to our product context.
Active product context:
${productSummary}

Identify:
1. What application, dashboard, document, or slide is displayed.
2. Concise summary of the screen content and metrics/text visible.
3. Key visible UI elements (buttons, menus, forms, tabs, charts).
4. Current software workflow or stage the presenter/prospect is viewing.
5. What the presenter or prospect appears to be showing or evaluating.
6. How this screen relates to our product knowledge.
7. One helpful, natural verbal talking point the AI sales agent could say next.`,
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              activeApplication: { type: Type.STRING },
              pageSummary: { type: Type.STRING },
              visibleElements: { type: Type.ARRAY, items: { type: Type.STRING } },
              detectedWorkflow: { type: Type.STRING },
              presenterContext: { type: Type.STRING },
              productAlignment: { type: Type.STRING },
              suggestedTalkingPoint: { type: Type.STRING },
            },
            required: [
              'activeApplication',
              'pageSummary',
              'visibleElements',
              'detectedWorkflow',
              'presenterContext',
              'productAlignment',
              'suggestedTalkingPoint',
            ],
          },
        },
      })
    );

    const tokens = extractUsageTokens(response);
    recordAiUsage(db, {
      operation: 'live_screen_understand',
      model: GEMINI_MODELS.reasoning,
      ...tokens,
      latencyMs: Date.now() - started,
      status: 'ok',
    });

    const parsed = JSON.parse(response.text || '{}') as {
      activeApplication: string;
      pageSummary: string;
      visibleElements: string[];
      detectedWorkflow: string;
      presenterContext: string;
      productAlignment: string;
      suggestedTalkingPoint: string;
    };

    const id = `scr-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = nowIso();
    const changePercent = Number((params.changePercent || 0).toFixed(1));

    db.prepare(
      `INSERT INTO screen_analyses (
        id, meeting_id, change_percent, active_application, page_summary,
        visible_elements_json, detected_workflow, presenter_context,
        product_alignment, suggested_talking_point, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.meetingId,
      changePercent,
      parsed.activeApplication,
      parsed.pageSummary,
      JSON.stringify(parsed.visibleElements || []),
      parsed.detectedWorkflow,
      parsed.presenterContext,
      parsed.productAlignment,
      parsed.suggestedTalkingPoint,
      createdAt
    );

    return {
      id,
      meetingId: params.meetingId,
      changePercent,
      activeApplication: parsed.activeApplication,
      pageSummary: parsed.pageSummary,
      visibleElements: parsed.visibleElements || [],
      detectedWorkflow: parsed.detectedWorkflow,
      presenterContext: parsed.presenterContext,
      productAlignment: parsed.productAlignment,
      suggestedTalkingPoint: parsed.suggestedTalkingPoint,
      createdAt,
    };
  } catch (err) {
    recordAiUsage(db, {
      operation: 'live_screen_understand',
      model: GEMINI_MODELS.reasoning,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export function getLatestScreenAnalysis(db: DatabaseSync, meetingId: string) {
  const row = db
    .prepare('SELECT * FROM screen_analyses WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(meetingId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    meetingId: String(row.meeting_id),
    changePercent: Number(row.change_percent || 0),
    activeApplication: String(row.active_application),
    pageSummary: String(row.page_summary),
    visibleElements: JSON.parse(String(row.visible_elements_json || '[]')) as string[],
    detectedWorkflow: String(row.detected_workflow),
    presenterContext: String(row.presenter_context),
    productAlignment: String(row.product_alignment),
    suggestedTalkingPoint: String(row.suggested_talking_point),
    createdAt: String(row.created_at),
  };
}

// ---------------------------------------------------------------------------
// Module 2C: Natural Voice Communication (gemini-3.8-flash-lite-tts via v1beta)
// ---------------------------------------------------------------------------

export async function synthesizeNaturalVoice(
  db: DatabaseSync,
  params: {
    text: string;
    voiceProfile?: string;
    role?: string;
    language?: string;
  }
): Promise<{
  audioBase64: string;
  mimeType: string;
  voiceName: string;
  latencyMs: number;
}> {
  const cleanText = (params.text || '').trim().slice(0, 1200);
  if (!cleanText) {
    throw new Error('Speech text cannot be empty.');
  }

  const voiceSpec = VOICE_PROFILE_MAP[params.voiceProfile || 'Clear Neutral (US)'] || VOICE_PROFILE_MAP['Clear Neutral (US)'];
  const roleHint = params.role ? ` acting as a ${params.role}` : '';
  const langHint = params.language && params.language !== 'English (US)' ? ` in ${params.language}` : '';

  const ttsAi = getTtsClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ttsAi.models.generateContent({
        model: GEMINI_MODELS.tts,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: `${voiceSpec.style}${roleHint}${langHint}`,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voiceSpec.voiceName },
            },
          },
        },
      })
    );

    const latencyMs = Date.now() - started;
    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new Error('Voice synthesis completed without returning audio data.');
    }

    const tokens = extractUsageTokens(response);
    recordAiUsage(db, {
      operation: 'live_voice_tts',
      model: GEMINI_MODELS.tts,
      ...tokens,
      latencyMs,
      status: 'ok',
    });

    return {
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      voiceName: voiceSpec.voiceName,
      latencyMs,
    };
  } catch (err) {
    recordAiUsage(db, {
      operation: 'live_voice_tts',
      model: GEMINI_MODELS.tts,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Module 5: Real-Time Conversational Brain + Module 7 HITL Guardrails
// ---------------------------------------------------------------------------

const CONSEQUENTIAL_TRIGGER_REGEX =
  /\b(discount|price quote|exact price|custom pricing|sign contract|finalize deal|confirm deal|approve contract|billing commitment|payment terms|refund|create account|delete account|modify account|binding proposal|legal terms|nda|msa|sla penalty|purchase order)\b/i;

export async function runConversationalBrain(
  db: DatabaseSync,
  params: {
    meetingId: string;
    companyId?: string;
    utterance: string;
    speaker?: string;
    role?: string;
    selfSellingMode?: boolean;
    demoContext?: string;
    responseSpeed?: 'fast' | 'balanced';
    appendProspectTurn?: boolean;
    broadcast?: (event: string, payload: unknown) => void;
  }
) {
  const controls = getLiveControlState(db, params.meetingId);
  if (controls.agentPaused || controls.humanTakeover) {
    return {
      blocked: true,
      reason: controls.humanTakeover
        ? 'Human Takeover is active. MetaMate is standing by silently while the human rep leads.'
        : 'Agent is currently paused by human operator.',
      controls,
    };
  }

  const companyId = params.selfSellingMode ? 'co-metamate-self' : params.companyId || controls.activeCompanyId || 'co-cloudstack';
  const company = getCompanyProduct(db, companyId) || getCompanyProduct(db, 'co-metamate-self')!;
  const roleKey = params.role && ROLE_STRATEGIES[params.role] ? params.role : 'Sales Manager';
  const roleSpec = ROLE_STRATEGIES[roleKey];

  if (params.appendProspectTurn !== false) {
    const turn = appendTranscriptTurn(db, {
      meetingId: params.meetingId,
      speaker: params.speaker || 'Prospect',
      speakerRole: 'prospect',
      text: params.utterance,
      sourceMode: 'live',
    });
    params.broadcast?.('live:transcript', turn);
  }

  const recentTranscripts = listMeetingTranscripts(db, params.meetingId, 16);
  const latestScreen = getLatestScreenAnalysis(db, params.meetingId);
  const ragMatches = await searchProductKnowledgeRag(db, company.id, params.utterance, 5);

  const transcriptText = recentTranscripts
    .map((t) => `[${t.speaker} (${t.speakerRole})]: ${t.text}`)
    .join('\n');

  const screenContext = latestScreen
    ? `Active Application: ${latestScreen.activeApplication}\nSummary: ${latestScreen.pageSummary}\nWorkflow: ${latestScreen.detectedWorkflow}\nVisible UI: ${latestScreen.visibleElements.join(', ')}\nPresenter Context: ${latestScreen.presenterContext}`
    : 'No live shared screen frame analyzed yet.';

  const ragContext = ragMatches
    .map((m, i) => `[Source ${i + 1}] ${m.pageTitle} (${m.sourceUrl}) — ${m.section}\n${m.content}`)
    .join('\n\n');

  const ai = getAiClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODELS.reasoning,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are MetaMate, an autonomous AI ${roleSpec.title} representing ${company.profile.companyName} (${company.profile.productName}).

PERSONALITY & ROLE STRATEGY:
- Role: ${roleSpec.title}
- Primary Focus: ${roleSpec.focus}
- Tone: ${roleSpec.tone}
- Behavior: ${roleSpec.instructions}
${params.selfSellingMode ? '- MODE: MetaMate Self-Selling Mode is ACTIVE. You are demonstrating and selling MetaMate itself to a prospective customer.' : ''}

STRICT SAFETY & TRUTHFULNESS RULES:
1. Always identify yourself transparently as an AI representative if asked; never impersonate a human.
2. Answer ONLY using facts supported by the Retrieved Product Knowledge below. Never invent capabilities, integrations, SLAs, or dollar prices.
3. If the prospect asks for pricing and the knowledge base specifies "Contact Sales", explain the tiers/value accurately and offer to connect them with our sales team via Contact Sales.
4. Set requiresHumanApproval = true whenever the prospect asks to confirm a deal, finalize a contract, commit to custom pricing/discounts, make a financial commitment, create/modify customer accounts, or issue a binding proposal. When requiresHumanApproval is true, give a polite, helpful holding response stating that a human account executive will review and confirm that commitment immediately.
5. Keep verbalResponse natural, conversational, warm, and ready to be spoken aloud (2–4 crisp sentences, no markdown bullets or robotic phrasing).

RECENT MEETING TRANSCRIPT:
${transcriptText || 'Conversation just started.'}

LATEST SHARED SCREEN CONTEXT:
${screenContext}

ACTIVE DEMO WORKFLOW CONTEXT:
${params.demoContext || 'No active demo automation step running.'}

RETRIEVED PRODUCT KNOWLEDGE (RAG SOURCES):
${ragContext}

LATEST PROSPECT UTTERANCE:
"${params.utterance}"`,
              },
            ],
          },
        ],
        config: {
          thinkingConfig: {
            thinkingLevel: params.responseSpeed === 'balanced' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              topicBeingDiscussed: { type: Type.STRING },
              prospectQuestion: { type: Type.STRING },
              isDirectQuestion: { type: Type.BOOLEAN },
              shouldRespondNow: { type: Type.BOOLEAN },
              verbalResponse: { type: Type.STRING },
              recommendedDemoAction: { type: Type.STRING },
              followUpQuestion: { type: Type.STRING },
              buyingSignals: { type: Type.ARRAY, items: { type: Type.STRING } },
              objectionsDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
              requiresHumanApproval: { type: Type.BOOLEAN },
              approvalCategory: { type: Type.STRING },
              approvalSummary: { type: Type.STRING },
            },
            required: [
              'topicBeingDiscussed',
              'prospectQuestion',
              'isDirectQuestion',
              'shouldRespondNow',
              'verbalResponse',
              'recommendedDemoAction',
              'followUpQuestion',
              'buyingSignals',
              'objectionsDetected',
              'requiresHumanApproval',
              'approvalCategory',
              'approvalSummary',
            ],
          },
        },
      })
    );

    const tokens = extractUsageTokens(response);
    const latencyMs = Date.now() - started;
    recordAiUsage(db, {
      operation: 'conversational_brain',
      model: GEMINI_MODELS.reasoning,
      ...tokens,
      latencyMs,
      status: 'ok',
    });

    const parsed = JSON.parse(response.text || '{}') as {
      topicBeingDiscussed: string;
      prospectQuestion: string;
      isDirectQuestion: boolean;
      shouldRespondNow: boolean;
      verbalResponse: string;
      recommendedDemoAction: string;
      followUpQuestion: string;
      buyingSignals: string[];
      objectionsDetected: string[];
      requiresHumanApproval: boolean;
      approvalCategory: string;
      approvalSummary: string;
    };

    // Server-side safety net: always trigger HITL approval gate for consequential commercial/account requests
    const triggeredByPolicy = CONSEQUENTIAL_TRIGGER_REGEX.test(params.utterance);
    const requiresApproval = Boolean(parsed.requiresHumanApproval || triggeredByPolicy);
    const approvalCategory = requiresApproval
      ? parsed.approvalCategory && parsed.approvalCategory !== 'None'
        ? parsed.approvalCategory
        : 'Commercial / Commitment Gate'
      : 'None';

    let approvalItem = null;
    if (requiresApproval) {
      approvalItem = createApprovalRequest(db, {
        meetingId: params.meetingId,
        category: approvalCategory,
        summary:
          parsed.approvalSummary ||
          `Prospect requested a consequential action requiring human review: "${params.utterance.slice(0, 140)}"`,
        proposedResponse: parsed.verbalResponse,
        requestedByRole: roleKey,
      });
      params.broadcast?.('approval:created', approvalItem);
    }

    const agentTurn = appendTranscriptTurn(db, {
      meetingId: params.meetingId,
      speaker: `MetaMate (${roleKey})`,
      speakerRole: 'agent',
      text: parsed.verbalResponse,
      sourceMode: 'brain',
    });
    params.broadcast?.('live:transcript', agentTurn);

    const decisionRecord = {
      id: `brn-${crypto.randomUUID().slice(0, 8)}`,
      meetingId: params.meetingId,
      companyId: company.id,
      companyName: company.profile.productName,
      role: roleKey,
      selfSellingMode: Boolean(params.selfSellingMode),
      latencyMs,
      createdAt: nowIso(),
      ...parsed,
      requiresHumanApproval: requiresApproval,
      approvalCategory,
      approvalRequestId: approvalItem ? approvalItem.id : null,
      ragSources: ragMatches.map((m) => ({
        title: m.pageTitle,
        url: m.sourceUrl,
        section: m.section,
        score: m.score,
      })),
    };

    db.prepare(
      `INSERT INTO brain_decisions (id, meeting_id, company_id, role, input_text, decision_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      decisionRecord.id,
      params.meetingId,
      company.id,
      roleKey,
      params.utterance,
      JSON.stringify(decisionRecord),
      decisionRecord.createdAt
    );

    params.broadcast?.('live:brain_decision', decisionRecord);

    return {
      blocked: false,
      decision: decisionRecord,
      agentTurn,
      approvalRequest: approvalItem,
    };
  } catch (err) {
    recordAiUsage(db, {
      operation: 'conversational_brain',
      model: GEMINI_MODELS.reasoning,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export function listRecentBrainDecisions(db: DatabaseSync, meetingId: string, limit = 15) {
  const rows = db
    .prepare('SELECT decision_json FROM brain_decisions WHERE meeting_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(meetingId, limit) as Array<{ decision_json: string }>;
  return rows.map((r) => JSON.parse(r.decision_json));
}

// ---------------------------------------------------------------------------
// Module 6: External Authorized Sales Intelligence Analyzer
// ---------------------------------------------------------------------------

export async function analyzeWorkspaceSalesIntelligence(
  db: DatabaseSync,
  extraContext?: {
    leads?: Array<{ company: string; status: string; score: number; requirements: string[]; summaryNote: string }>;
    reports?: Array<{ company: string; qualificationScore: number; executiveSummary: string }>;
  }
) {
  const meetings = db
    .prepare('SELECT id, title, company, status, agent_role, focus_module, purpose, notes, date_time FROM meetings ORDER BY date_time DESC LIMIT 20')
    .all() as Array<Record<string, unknown>>;

  const transcripts = db
    .prepare('SELECT meeting_id, speaker, speaker_role, text, created_at FROM live_transcripts ORDER BY created_at DESC LIMIT 45')
    .all() as Array<Record<string, unknown>>;

  const approvals = db
    .prepare('SELECT category, summary, status, created_at FROM approval_queue ORDER BY created_at DESC LIMIT 15')
    .all() as Array<Record<string, unknown>>;

  const ai = getAiClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODELS.reasoning,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are MetaMate's Revenue & Sales Intelligence Director. Analyze the authorized workspace meetings, live transcripts, leads, approvals, and reports below to produce actionable B2B sales intelligence.

MEETINGS:
${JSON.stringify(meetings, null, 2)}

RECENT LIVE TRANSCRIPTS:
${JSON.stringify(transcripts, null, 2)}

LEADS & OUTCOMES:
${JSON.stringify(extraContext?.leads || [], null, 2)}

REPORTS:
${JSON.stringify(extraContext?.reports || [], null, 2)}

HUMAN APPROVAL EVENTS:
${JSON.stringify(approvals, null, 2)}

Return concrete, data-grounded intelligence covering executive summary, buying signals, lost or at-risk opportunities, common prospect objections, conversion patterns, missed follow-ups, and practical sales coaching insights.`,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: { type: Type.STRING },
              buyingSignals: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    company: { type: Type.STRING },
                    signal: { type: Type.STRING },
                    strength: { type: Type.STRING },
                  },
                  required: ['company', 'signal', 'strength'],
                },
              },
              lostOpportunities: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    company: { type: Type.STRING },
                    riskReason: { type: Type.STRING },
                    recoveryAction: { type: Type.STRING },
                  },
                  required: ['company', 'riskReason', 'recoveryAction'],
                },
              },
              commonObjections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    objection: { type: Type.STRING },
                    frequency: { type: Type.STRING },
                    recommendedCounter: { type: Type.STRING },
                  },
                  required: ['objection', 'frequency', 'recommendedCounter'],
                },
              },
              conversionPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
              missedFollowUps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    account: { type: Type.STRING },
                    gap: { type: Type.STRING },
                    nextStep: { type: Type.STRING },
                  },
                  required: ['account', 'gap', 'nextStep'],
                },
              },
              coachingInsights: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'executiveSummary',
              'buyingSignals',
              'lostOpportunities',
              'commonObjections',
              'conversionPatterns',
              'missedFollowUps',
              'coachingInsights',
            ],
          },
        },
      })
    );

    const tokens = extractUsageTokens(response);
    recordAiUsage(db, {
      operation: 'sales_intelligence_analyze',
      model: GEMINI_MODELS.reasoning,
      ...tokens,
      latencyMs: Date.now() - started,
      status: 'ok',
    });

    const parsed = JSON.parse(response.text || '{}');
    const result = {
      id: `si-${crypto.randomUUID().slice(0, 8)}`,
      generatedAt: nowIso(),
      ...parsed,
    };

    db.prepare('INSERT INTO sales_intelligence_runs (id, analysis_json, created_at) VALUES (?, ?, ?)').run(
      result.id,
      JSON.stringify(result),
      result.generatedAt
    );

    return result;
  } catch (err) {
    recordAiUsage(db, {
      operation: 'sales_intelligence_analyze',
      model: GEMINI_MODELS.reasoning,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export function getLatestSalesIntelligence(db: DatabaseSync) {
  const row = db
    .prepare('SELECT analysis_json FROM sales_intelligence_runs ORDER BY created_at DESC LIMIT 1')
    .get() as { analysis_json: string } | undefined;
  return row ? JSON.parse(row.analysis_json) : null;
}

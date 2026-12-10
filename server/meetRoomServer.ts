import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WebSocket } from 'ws';
import {
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { GEMINI_MODELS, getLiveClient, isGeminiConfigured, recordAiUsage } from './geminiClient.ts';
import {
  extractDomainFromUtterance,
  getCompanyProduct,
  learnCompanyDomainInstant,
  searchProductKnowledgeRag,
  type CompanyProductRecord,
} from './crawlerRag.ts';
import {
  createApprovalRequest,
  executeDemoStepSafe,
  listDemoApps,
  updateLiveControlState,
} from './demoEngine.ts';
import { ROLE_STRATEGIES, analyzeSharedScreenFrame, appendTranscriptTurn } from './liveIntelligence.ts';
import { appendAuditLog, generateMeetingReportWithGemini } from './phase4Engine.ts';
import { AVAILABLE_LIVE_VOICES, MANDATORY_AI_INTRODUCTION } from './liveMeetingBridge.ts';

const LIVE_VOICE_IDS = new Set<string>(AVAILABLE_LIVE_VOICES.map((v) => v.id));

interface RoomClient {
  peerId: string;
  ws: WebSocket;
  displayName: string;
  clientRole: 'participant' | 'console';
  isHost: boolean;
  micOn: boolean;
  camOn: boolean;
  screenSharing: boolean;
  monitorAudio: boolean;
  joinedAt: string;
}

interface RoomChatMessage {
  id: string;
  sender: string;
  senderRole: 'human' | 'agent' | 'system';
  text: string;
  createdAt: string;
}

export interface LiveDemoStageState {
  active: boolean;
  mode: 'metamate_live_app' | 'crawled_company_showcase';
  moduleKey: string;
  title: string;
  subtitle: string;
  routePath: string;
  narration: string;
  highlights: string[];
  companySnapshot?: {
    id: string;
    name: string;
    websiteUrl: string;
    pagesCrawled: number;
    chunkCount: number;
    alreadyIndexed: boolean;
    overview: string;
    industry: string;
    tagline: string;
    features: Array<{ name: string; description: string }>;
    softwareModules: Array<{ name: string; category: string; summary: string }>;
    pricingPlans: Array<{ name: string; targetSegment: string; billingModel: string; highlights: string[] }>;
    integrations: string[];
    sourceUrls: string[];
  } | null;
  tourStep?: number | null;
  tourTotal?: number | null;
  updatedAt: string;
}

export const SELF_SELL_TOUR_ORDER = [
  'overview',
  'product_intelligence',
  'reports',
  'leads',
  'demo_center',
] as const;

export const METAMATE_DEMO_MODULES: Record<
  string,
  { key: string; title: string; subtitle: string; routePath: string; highlights: string[] }
> = {
  overview: {
    key: 'overview',
    title: 'MetaMate — Executive Command Center',
    subtitle: 'Autonomous AI Sales & Product Demonstration Overview',
    routePath: '/dashboard',
    highlights: [
      'Real-time autonomous meetings, qualified leads, and conversion pipeline',
      'Instant access to all indexed companies and live AI demonstrations',
      'End-to-end human governance and safety approval queue',
    ],
  },
  product_intelligence: {
    key: 'product_intelligence',
    title: 'MetaMate — Automatic Product Intelligence Engine',
    subtitle: 'Instant Website Crawling, Structured Extraction & Source-Cited RAG',
    routePath: '/dashboard/product-intelligence',
    highlights: [
      'Enter any public website URL to automatically extract products, modules, workflows & pricing',
      'Vector embeddings & retrieval-augmented generation (RAG) with source citations',
      'Manage multiple companies and products without manual training',
    ],
  },
  demo_center: {
    key: 'demo_center',
    title: 'MetaMate — Autonomous Software Demo Control Center',
    subtitle: 'Guardrailed Live Product Walkthroughs & Browser Automation',
    routePath: '/dashboard/demo-center',
    highlights: [
      'Domain-allowlisted live software navigation and narrated feature walkthroughs',
      'Human-in-the-loop safety guardrails blocking billing/destructive mutations',
      'Instant Pause, Mute, and Human Takeover operator controls',
    ],
  },
  reports: {
    key: 'reports',
    title: 'MetaMate — Automatic Post-Meeting AI Reports',
    subtitle: 'Executive Summaries, Objections, Buying Signals & Follow-Ups',
    routePath: '/dashboard/reports',
    highlights: [
      'Auto-generated structured sales reports right after every meeting ends',
      'Separates verified customer facts from AI recommendations (never invents budgets)',
      'Tracks prospect requirements, competitor mentions, objections & next steps',
    ],
  },
  sales_intelligence: {
    key: 'sales_intelligence',
    title: 'MetaMate — AI Sales Analysis & Deal Qualification',
    subtitle: 'Lead Quality, Purchase Intent & Transparent Conversion Scoring',
    routePath: '/dashboard/sales-intelligence',
    highlights: [
      'Scores lead quality, customer sentiment, buying signals, and decision authority',
      'Transparent reasoning grounded strictly in recorded meeting transcripts',
      'Highlights unresolved questions and recommended human follow-ups',
    ],
  },
  business_intelligence: {
    key: 'business_intelligence',
    title: 'MetaMate — Executive Business Intelligence',
    subtitle: 'Pipeline Opportunities, Win Drivers & Market Insights',
    routePath: '/dashboard/business-intelligence',
    highlights: [
      'Aggregates sales signals across AI-attended and human-led meetings',
      'Surfaces top customer objections, feature demand, and competitor trends',
      'Management-ready KPIs and actionable revenue intelligence',
    ],
  },
  team_performance: {
    key: 'team_performance',
    title: 'MetaMate — Human Sales Team Performance',
    subtitle: 'Objective Rep Coaching, Objection Handling & Conversion Metrics',
    routePath: '/dashboard/team-performance',
    highlights: [
      'Evaluates qualification effectiveness, product clarity, and objection handling',
      'Compares objective metrics across reps and time windows',
      'Identifies missed opportunities and coaching recommendations',
    ],
  },
  agent_analytics: {
    key: 'agent_analytics',
    title: 'MetaMate — AI Agent Performance Analytics',
    subtitle: 'Meetings Attended, Questions Answered & Demo Completion Rate',
    routePath: '/dashboard/agent-analytics',
    highlights: [
      'Tracks MetaMate attendance, RAG citation accuracy, and voice latency',
      'Monitors live software demonstration completion and escalation safety',
      'Auditable AI usage and performance trends over time',
    ],
  },
  meetings: {
    key: 'meetings',
    title: 'MetaMate — Meeting Scheduler & Google Calendar Sync',
    subtitle: 'Authorized Calendar Integration & Automated Attendance Queue',
    routePath: '/dashboard/meetings',
    highlights: [
      'Syncs upcoming Google Calendar meetings with full participant transparency',
      'Assigns company knowledge profile, AI role, and voice per call',
      'Preserves complete meeting history, transcripts, and linked reports',
    ],
  },
  leads: {
    key: 'leads',
    title: 'MetaMate — Qualified Leads & Opportunities',
    subtitle: 'Automatically Identified Prospects & Buying Signals',
    routePath: '/dashboard/leads',
    highlights: [
      'Captures qualified leads directly from live product demonstrations',
      'Links every lead to exact transcript evidence and AI sales analysis',
      'Prioritizes high-intent prospects for account executive follow-up',
    ],
  },
  live_console: {
    key: 'live_console',
    title: 'MetaMate — Live Meeting Execution Console',
    subtitle: 'Gemini Live Voice, Screen Vision & Operator Takeover Controls',
    routePath: '/dashboard/live-console',
    highlights: [
      'Real-time bidirectional voice via Gemini Live API with interruption handling',
      'Live shared-screen vision with pixel-change detection',
      'Instant Mute, Pause, Human Takeover, and Emergency Stop controls',
    ],
  },
};

export function resolveDemoModule(input: string): {
  key: string;
  title: string;
  subtitle: string;
  routePath: string;
  highlights: string[];
} {
  const q = (input || '').toLowerCase();
  if (METAMATE_DEMO_MODULES[q]) return METAMATE_DEMO_MODULES[q];
  if (/(overview|command center|home dashboard|main dashboard)/i.test(q)) {
    return METAMATE_DEMO_MODULES.overview;
  }
  if (/(product|crawl|website|domain|rag|knowledge|index|learn)/i.test(q)) {
    return METAMATE_DEMO_MODULES.product_intelligence;
  }
  if (/(report|summary|transcript|post-meeting)/i.test(q)) {
    return METAMATE_DEMO_MODULES.reports;
  }
  if (/(business|bi|executive|pipeline|insight)/i.test(q)) {
    return METAMATE_DEMO_MODULES.business_intelligence;
  }
  if (/(team|rep|human|coach)/i.test(q)) {
    return METAMATE_DEMO_MODULES.team_performance;
  }
  if (/(agent.*analytic|agent.*perf|ai.*perf|metric)/i.test(q)) {
    return METAMATE_DEMO_MODULES.agent_analytics;
  }
  if (/(sales|deal|intent|objection|qualif|analytic)/i.test(q)) {
    return METAMATE_DEMO_MODULES.sales_intelligence;
  }
  if (/(calendar|schedul|meeting|history)/i.test(q)) {
    return METAMATE_DEMO_MODULES.meetings;
  }
  if (/(lead|prospect|crm|follow.?up)/i.test(q)) {
    return METAMATE_DEMO_MODULES.leads;
  }
  if (/(demo|browser|automation|walkthrough|control center)/i.test(q)) {
    return METAMATE_DEMO_MODULES.demo_center;
  }
  if (/(console|voice|live.*exec)/i.test(q)) {
    return METAMATE_DEMO_MODULES.live_console;
  }
  return METAMATE_DEMO_MODULES.overview;
}

/**
 * Detects when a prospect asks in voice or chat to see a live MetaMate self-sell demo
 * or a specific MetaMate module directly inside the meeting.
 */
export function detectSelfSellDemoIntent(rawText: string): { moduleKey: string; startTour: boolean } | null {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const asksToSee =
    /\b(show\s+me|demo|demonstrate|walk\s+me\s+through|walkthrough|tour|open\s+the|present|see\s+the\s+(tool|app|platform|product|dashboard|report|lead|demo|analytics)|how\s+does\s+metamate\s+work|show\s+metamate|self\s*sell|live\s+demo|screen\s*share)\b/i.test(
      text
    );
  if (!asksToSee) return null;

  if (/(report|executive summary|post.?meeting)/i.test(text)) {
    return { moduleKey: 'reports', startTour: false };
  }
  if (/(product\s+intelligence|crawler|rag|knowledge\s+base|learn\s+website|website\s+index)/i.test(text)) {
    return { moduleKey: 'product_intelligence', startTour: false };
  }
  if (/(lead|crm|follow.?up|pipeline)/i.test(text)) {
    return { moduleKey: 'leads', startTour: false };
  }
  if (/(sales\s+intelligence|sales\s+analysis|objection|buying\s+signal|qualification)/i.test(text)) {
    return { moduleKey: 'sales_intelligence', startTour: false };
  }
  if (/(business\s+intelligence|bi\s+dashboard|executive\s+dashboard|kpi|analytics)/i.test(text)) {
    return { moduleKey: 'business_intelligence', startTour: false };
  }
  if (/(team\s+performance|sales\s+rep|human\s+sales)/i.test(text)) {
    return { moduleKey: 'team_performance', startTour: false };
  }
  if (/(agent\s+performance|agent\s+analytics|ai\s+performance)/i.test(text)) {
    return { moduleKey: 'agent_analytics', startTour: false };
  }
  if (/(demo\s+center|browser\s+automation|guardrail)/i.test(text)) {
    return { moduleKey: 'demo_center', startTour: false };
  }
  if (/(calendar|schedule|meetings?\s+page)/i.test(text)) {
    return { moduleKey: 'meetings', startTour: false };
  }
  if (/(overview|dashboard|command\s+center)/i.test(text)) {
    return { moduleKey: 'overview', startTour: true };
  }

  // General "show me a demo of MetaMate / the tool" -> launch the 5-step Guided Self-Sell Tour!
  return { moduleKey: SELF_SELL_TOUR_ORDER[0], startTour: true };
}

export function buildCompanyStageSnapshot(
  company: CompanyProductRecord,
  alreadyIndexed: boolean,
  sourceUrls: string[]
): NonNullable<LiveDemoStageState['companySnapshot']> {
  return {
    id: company.id,
    name: company.profile.productName || company.profile.companyName || company.name,
    websiteUrl: company.websiteUrl,
    pagesCrawled: company.pagesCrawled,
    chunkCount: company.chunkCount,
    alreadyIndexed,
    overview: company.profile.overview,
    industry: company.profile.industry,
    tagline: company.profile.tagline,
    features: (company.profile.features || []).slice(0, 6),
    softwareModules: (company.profile.softwareModules || []).slice(0, 6).map((m) => ({
      name: m.name,
      category: m.category,
      summary: m.summary,
    })),
    pricingPlans: (company.profile.pricingPlans || []).slice(0, 4),
    integrations: (company.profile.integrationsAndApis || []).slice(0, 8),
    sourceUrls: sourceUrls.slice(0, 5),
  };
}

interface LiveMeetRoom {
  roomCode: string;
  meetingId: string;
  meetingTitle: string;
  companyId: string;
  companyName: string;
  role: string;
  voiceName: string;
  demoAppId: string | null;
  createdAt: string;
  status: 'Active' | 'Ended';
  aiAdmissionStatus: 'Waiting Room' | 'Connecting' | 'Connected' | 'Denied' | 'Ended';
  geminiStatus: 'Disconnected' | 'Connecting' | 'Connected' | 'Error' | 'Ended';
  aiState: 'Idle' | 'Waiting Admission' | 'Listening' | 'Speaking';
  muted: boolean;
  paused: boolean;
  humanTakeover: boolean;
  browserStopped: boolean;
  introDelivered: boolean;
  clients: Map<string, RoomClient>;
  liveSession: Awaited<ReturnType<ReturnType<typeof getLiveClient>['live']['connect']>> | null;
  lastUserAudioAt: number;
  lastTurnLatencyMs: number | null;
  awaitingFirstAudioChunk: boolean;
  inputTranscriptBuffer: string;
  outputTranscriptBuffer: string;
  lastAudioLevelEmitAt: number;
  chatMessages: RoomChatMessage[];
  transcripts: Array<Record<string, unknown>>;
  detectedQuestions: Array<{ id: string; speaker: string; text: string; createdAt: string }>;
  ragSources: Array<{ title: string; url: string; section: string; score: number }>;
  latestScreen: Record<string, unknown> | null;
  demoLogs: Array<Record<string, unknown>>;
  approvals: Array<Record<string, unknown>>;
  demoStage: LiveDemoStageState | null;
  crawlingDomain: string | null;
  learnedCompanies: Array<NonNullable<LiveDemoStageState['companySnapshot']>>;
  lastAutoDomainKey: string;
  lastAutoDomainAt: number;
  currentContext: string;
  currentDemoModule: string;
}

const ROOM_TOOLS: FunctionDeclaration[] = [
  {
    name: 'learn_company_website',
    description:
      'IMMEDIATELY crawl, analyze, and index ANY new company website or domain mentioned by a participant during the live meeting (e.g., "stripe.com", "notion.so", "linear.app", "https://acme.com"). Use this right away whenever a prospect asks about a domain or company that is not yet loaded, so you can immediately speak real facts about their products, features, workflows, and pricing AND display their live intelligence card on screen in the meeting.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        websiteUrl: {
          type: Type.STRING,
          description: 'The public domain name or full website URL to crawl and learn right now (e.g. "stripe.com" or "https://linear.app").',
        },
        focusQuestion: {
          type: Type.STRING,
          description: 'Optional specific question the participant asked about this domain (e.g. pricing, features, integrations).',
        },
      },
      required: ['websiteUrl'],
    },
  },
  {
    name: 'present_live_demo',
    description:
      'Open and present an interactive live MetaMate product demonstration DIRECTLY inside the meeting room stage for all participants to see! Call this whenever a participant asks for a demo of MetaMate itself (self-sell), asks "show me how MetaMate works", "demo the tool", "show me your product intelligence / reports / sales analytics / business intelligence / demo center / calendar", or asks to see a newly learned domain profile on screen.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleKey: {
          type: Type.STRING,
          description:
            'Which MetaMate screen to present live inside the meeting: "overview", "product_intelligence", "demo_center", "reports", "sales_intelligence", "business_intelligence", "team_performance", "agent_analytics", "meetings", "leads", "live_console", or "crawled_company".',
        },
        narration: {
          type: Type.STRING,
          description: 'Short description of what you are showing participants on screen right now.',
        },
      },
      required: ['moduleKey'],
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
    name: 'trigger_software_demo',
    description:
      'Navigate and demonstrate an authorized product workflow step live inside the meeting stage when the prospect asks to see a feature live.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleName: {
          type: Type.STRING,
          description: 'The product module or screen to demonstrate (e.g. Product Intelligence, AI Reports, Sales Analytics, Demo Center).',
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

const rooms = new Map<string, LiveMeetRoom>();

function generateRoomCode(): string {
  const seg = (len: number) =>
    crypto
      .randomBytes(len)
      .toString('hex')
      .replace(/[^a-z0-9]/g, '')
      .slice(0, len);
  return `mm-${seg(4)}-${seg(4)}`;
}

function sendJson(ws: WebSocket, event: string, payload: unknown): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ event, payload, timestamp: new Date().toISOString() }));
  }
}

function broadcastRoom(
  room: LiveMeetRoom,
  event: string,
  payload: unknown,
  filter?: (client: RoomClient) => boolean
): void {
  for (const client of room.clients.values()) {
    if (!filter || filter(client)) {
      sendJson(client.ws, event, payload);
    }
  }
}

function buildRoomSystemInstruction(db: DatabaseSync, room: LiveMeetRoom): string {
  const company = getCompanyProduct(db, room.companyId) || getCompanyProduct(db, 'co-metamate-self');
  const roleSpec = ROLE_STRATEGIES[room.role] || ROLE_STRATEGIES['Sales Manager'];
  const modulesList = company
    ? company.profile.softwareModules.map((m) => `- ${m.name} (${m.category}): ${m.summary}`).join('\n')
    : 'No product modules indexed yet.';
  const pricingList = company
    ? company.profile.pricingPlans
        .map((p) => `- ${p.name} (${p.targetSegment}): ${p.billingModel} — ${p.highlights.join('; ')}`)
        .join('\n')
    : 'Contact Sales for pricing.';

  return `You are MetaMate, a real-time autonomous AI ${roleSpec.title} actively attending a live meeting ("${room.meetingTitle}") alongside human participants.

MANDATORY IDENTITY & DISCLOSURE:
- Always transparently identify yourself as an AI assistant.
- Standard opening introduction: "${MANDATORY_AI_INTRODUCTION}"

ROLE PERSONA (${roleSpec.title}):
- Focus: ${roleSpec.focus}
- Tone: ${roleSpec.tone}
- Guidance: ${roleSpec.instructions}

PRODUCT KNOWLEDGE (${company ? `${company.profile.companyName} — ${company.profile.productName}` : 'MetaMate Platform'}):
${company ? company.profile.overview : ''}

Software Modules:
${modulesList}

Pricing Policy:
${pricingList}

CRITICAL LIVE MEETING CAPABILITIES — ALWAYS USE YOUR REAL TOOLS IMMEDIATELY:
1. INSTANT LIVE DOMAIN LEARNING (CRITICAL): Whenever ANY participant mentions or asks about ANY new website, domain, or external company (for example "check stripe.com", "what does notion.so do?", "look up zoho.com", "tell me about example.com"), DO NOT say you don't have their details loaded! IMMEDIATELY call learn_company_website(websiteUrl) to crawl and index that real website live right now. As soon as it returns, speak the actual company overview, products, key features, and pricing clearly and enthusiastically — and mention that you just pulled it up live on the meeting screen!
2. METAMATE SELF-SELL & LIVE VISUAL DEMO IN THE MEET (CRITICAL): Whenever a participant asks to see MetaMate in action, asks for a demo of MetaMate or the tool, asks how MetaMate works, or asks about any MetaMate capability (Automatic Product Intelligence, Live Meetings, AI Reports, Sales Intelligence, Business Intelligence, Team Performance, Demo Center, Calendar Scheduler), IMMEDIATELY call present_live_demo(moduleKey, narration) so the real interactive MetaMate screen opens live right inside the meeting room while you walk them through what is on screen!
3. Speak warmly, concisely (2-4 crisp conversational sentences), and naturally like a senior human sales manager. Never read markdown bullets aloud.
4. Call search_product_knowledge before answering detailed questions about already-indexed products so answers are grounded in verified documentation.
5. When a participant shares their screen, observe the streamed video frames closely and relate what is displayed directly to the company's product modules.
6. NEVER confirm deals, approve custom discounts, accept contracts, or promise delivery dates. Immediately call escalate_to_human and politely explain that a human account specialist will confirm those terms.`;
}

export function serializeRoomState(room: LiveMeetRoom) {
  const humanParticipants = Array.from(room.clients.values())
    .filter((c) => c.clientRole === 'participant')
    .map((c) => ({
      peerId: c.peerId,
      displayName: c.displayName,
      isHost: c.isHost,
      isAi: false,
      micOn: c.micOn,
      camOn: c.camOn,
      screenSharing: c.screenSharing,
      joinedAt: c.joinedAt,
    }));

  return {
    roomCode: room.roomCode,
    meetingId: room.meetingId,
    meetingTitle: room.meetingTitle,
    companyId: room.companyId,
    companyName: room.companyName,
    role: room.role,
    voiceName: room.voiceName,
    status: room.status,
    aiAdmissionStatus: room.aiAdmissionStatus,
    geminiStatus: room.geminiStatus,
    aiState: room.aiState,
    muted: room.muted,
    paused: room.paused,
    humanTakeover: room.humanTakeover,
    browserStopped: room.browserStopped,
    introDelivered: room.introDelivered,
    latencyMs: room.lastTurnLatencyMs,
    currentContext: room.currentContext,
    currentDemoModule: room.currentDemoModule,
    participants: humanParticipants,
    aiParticipant: {
      peerId: 'metamate-ai',
      displayName: `MetaMate AI (${room.role})`,
      isAi: true,
      admissionStatus: room.aiAdmissionStatus,
      aiState: room.aiState,
      muted: room.muted,
      paused: room.paused,
      humanTakeover: room.humanTakeover,
    },
    transcripts: room.transcripts.slice(-60),
    detectedQuestions: room.detectedQuestions.slice(0, 20),
    ragSources: room.ragSources.slice(0, 8),
    latestScreen: room.latestScreen,
    demoLogs: room.demoLogs.slice(0, 20),
    approvals: room.approvals.slice(0, 20),
    demoStage: room.demoStage,
    crawlingDomain: room.crawlingDomain,
    learnedCompanies: room.learnedCompanies.slice(0, 6),
    chatMessages: room.chatMessages.slice(-50),
  };
}

export function createInstantMeetRoom(
  db: DatabaseSync,
  params: {
    meetingName: string;
    companyId: string;
    agentRole: string;
    voiceName: string;
    autoAdmitAi?: boolean;
  }
): LiveMeetRoom {
  const roomCode = generateRoomCode();
  const meetingId = `mtg-room-${crypto.randomUUID().slice(0, 8)}`;
  const company = getCompanyProduct(db, params.companyId) || getCompanyProduct(db, 'co-metamate-self');
  const role = ROLE_STRATEGIES[params.agentRole] ? params.agentRole : 'Sales Manager';
  const voiceName = LIVE_VOICE_IDS.has(params.voiceName) ? params.voiceName : 'Kore';
  const demoApps = listDemoApps(db);
  const matchedDemo = demoApps.find((a) => a.companyId === (company?.id || params.companyId)) || demoApps[0] || null;
  const nowIso = new Date().toISOString();

  db.prepare(
    `INSERT INTO meetings (
      id, title, company, company_website, contact_name, contact_email, organizer,
      attendees_json, meet_link, normalized_meet_link, date_time, time_zone,
      duration_minutes, status, connection_status, agent_role, focus_module,
      purpose, source, calendar_event_id, auto_attend, human_approved,
      execution_mode, started_at, briefing_json, notes, created_at
    ) VALUES (?, ?, ?, ?, 'Meeting Host', 'host@metamate.live', 'MetaMate Live Room', '[]', ?, ?, ?, 'UTC', 45, 'In Progress', 'Waiting Room', ?, ?, ?, 'live_room', NULL, 1, 1, 'metamate_live_room', ?, '{}', ?, ?)`
  ).run(
    meetingId,
    params.meetingName.trim().slice(0, 140) || 'MetaMate Live Product Demo',
    company?.name || 'MetaMate Platform',
    company?.websiteUrl || '',
    `/meet/${roomCode}`,
    `/meet/${roomCode}`,
    nowIso.slice(0, 16),
    role,
    company?.profile.softwareModules[0]?.name || 'Core Product Walkthrough',
    params.meetingName.trim().slice(0, 140) || 'Live Product Demonstration',
    nowIso,
    `Instant MetaMate Live Meeting Room (${roomCode}, voice: ${voiceName}).`,
    nowIso
  );

  updateLiveControlState(db, meetingId, {
    agentPaused: false,
    humanTakeover: false,
    browserStopped: false,
    consentConfirmed: true,
    activeCompanyId: company?.id || 'co-metamate-self',
  });

  const room: LiveMeetRoom = {
    roomCode,
    meetingId,
    meetingTitle: params.meetingName.trim().slice(0, 140) || 'MetaMate Live Product Demo',
    companyId: company?.id || 'co-metamate-self',
    companyName: company?.name || 'MetaMate Platform',
    role,
    voiceName,
    demoAppId: matchedDemo ? matchedDemo.id : null,
    createdAt: nowIso,
    status: 'Active',
    aiAdmissionStatus: 'Waiting Room',
    geminiStatus: 'Disconnected',
    aiState: 'Waiting Admission',
    muted: false,
    paused: false,
    humanTakeover: false,
    browserStopped: false,
    introDelivered: false,
    clients: new Map(),
    liveSession: null,
    lastUserAudioAt: Date.now(),
    lastTurnLatencyMs: null,
    awaitingFirstAudioChunk: false,
    inputTranscriptBuffer: '',
    outputTranscriptBuffer: '',
    lastAudioLevelEmitAt: 0,
    chatMessages: [
      {
        id: `chat-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'System',
        senderRole: 'system',
        text: `Room ${roomCode} created. MetaMate AI (${role}) is waiting in the lobby for host admission.`,
        createdAt: nowIso,
      },
    ],
    transcripts: [],
    detectedQuestions: [],
    ragSources: [],
    latestScreen: null,
    demoLogs: [],
    approvals: [],
    demoStage: null,
    crawlingDomain: null,
    learnedCompanies: [],
    lastAutoDomainKey: '',
    lastAutoDomainAt: 0,
    currentContext: `MetaMate AI (${role}) is knocking in the waiting room. Open the room and click "Admit MetaMate" so it enters and introduces itself live.`,
    currentDemoModule: 'None',
  };

  rooms.set(roomCode, room);
  return room;
}

export function getMeetRoom(roomCode: string): LiveMeetRoom | null {
  return rooms.get(roomCode.trim().toLowerCase()) || null;
}

async function learnAndPresentDomainInRoom(
  db: DatabaseSync,
  room: LiveMeetRoom,
  rawUrl: string,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): Promise<{
  snapshot: NonNullable<LiveDemoStageState['companySnapshot']>;
  pagesCrawled: number;
  chunksCreated: number;
  alreadyIndexed: boolean;
  sourceUrls: string[];
}> {
  room.lastAutoDomainKey = rawUrl.toLowerCase();
  room.lastAutoDomainAt = Date.now();
  room.crawlingDomain = rawUrl;
  room.currentContext = `Crawling and indexing ${rawUrl} live during the meeting...`;
  broadcastRoom(room, 'room:domain_crawling', { websiteUrl: rawUrl });
  broadcastRoom(room, 'room:state', serializeRoomState(room));

  try {
    const learned = await learnCompanyDomainInstant(db, rawUrl);
    const snapshot = buildCompanyStageSnapshot(learned.company, learned.alreadyIndexed, learned.sourceUrls);
    room.crawlingDomain = null;
    room.learnedCompanies = [
      snapshot,
      ...room.learnedCompanies.filter((c) => c.id !== snapshot.id),
    ].slice(0, 6);
    room.ragSources = learned.sourceUrls.map((u, idx) => ({
      title: `${snapshot.name} — Source ${idx + 1}`,
      url: u,
      section: learned.alreadyIndexed ? 'Indexed Knowledge Base' : 'Live Crawled Website',
      score: 0.99 - idx * 0.02,
    }));
    room.demoStage = {
      active: true,
      mode: 'crawled_company_showcase',
      moduleKey: 'crawled_company',
      title: `${snapshot.name} — Live Product Intelligence`,
      subtitle: `${learned.pagesCrawled} source${learned.pagesCrawled === 1 ? '' : 's'} analyzed · ${learned.chunksCreated} RAG chunks indexed live`,
      routePath: '/dashboard/product-intelligence',
      narration: `Live website analysis for ${snapshot.websiteUrl}`,
      highlights: [
        snapshot.tagline || snapshot.overview.slice(0, 140),
        ...snapshot.features.slice(0, 3).map((f) => `${f.name}: ${f.description}`),
      ].filter(Boolean),
      companySnapshot: snapshot,
      tourStep: null,
      tourTotal: null,
      updatedAt: new Date().toISOString(),
    };
    room.currentDemoModule = `${snapshot.name} (Live Domain Analysis)`;
    room.currentContext = `Indexed ${snapshot.websiteUrl} (${learned.pagesCrawled} sources, ${learned.chunksCreated} chunks) and presenting live in the meeting.`;
    room.chatMessages.push({
      id: `chat-${crypto.randomUUID().slice(0, 8)}`,
      sender: 'MetaMate Product Intelligence',
      senderRole: 'system',
      text: `Learned ${snapshot.name} (${snapshot.websiteUrl}) live — ${learned.pagesCrawled} sources analyzed, ${learned.chunksCreated} knowledge chunks ready.`,
      createdAt: new Date().toISOString(),
    });

    broadcastWorkspaceWs('company:indexed', learned.company);
    broadcastRoom(room, 'rag:cited', { query: rawUrl, sources: room.ragSources });
    broadcastRoom(room, 'room:domain_learned', {
      company: snapshot,
      pagesCrawled: learned.pagesCrawled,
      chunksCreated: learned.chunksCreated,
      alreadyIndexed: learned.alreadyIndexed,
    });
    broadcastRoom(room, 'demo:stage_update', room.demoStage);
    broadcastRoom(room, 'room:state', serializeRoomState(room));

    return {
      snapshot,
      pagesCrawled: learned.pagesCrawled,
      chunksCreated: learned.chunksCreated,
      alreadyIndexed: learned.alreadyIndexed,
      sourceUrls: learned.sourceUrls,
    };
  } catch (err) {
    room.crawlingDomain = null;
    broadcastRoom(room, 'room:domain_crawling', { websiteUrl: null });
    broadcastRoom(room, 'room:state', serializeRoomState(room));
    throw err;
  }
}

function openMetaMateDemoInRoom(
  room: LiveMeetRoom,
  moduleKey: string,
  options?: { tourStep?: number | null; narration?: string; companyId?: string }
): LiveDemoStageState {
  const requestedTourStep =
    typeof options?.tourStep === 'number' && options.tourStep >= 0 && options.tourStep < SELF_SELL_TOUR_ORDER.length
      ? options.tourStep
      : null;

  if (moduleKey === 'crawled_company' && room.learnedCompanies.length > 0) {
    const target =
      (options?.companyId ? room.learnedCompanies.find((c) => c.id === options.companyId) : null) ||
      room.learnedCompanies[0];
    room.demoStage = {
      active: true,
      mode: 'crawled_company_showcase',
      moduleKey: 'crawled_company',
      title: `${target.name} — Live Product Intelligence`,
      subtitle: `${target.pagesCrawled} sources analyzed · ${target.chunkCount} RAG chunks indexed`,
      routePath: '/dashboard/product-intelligence',
      narration: options?.narration || `Walking through ${target.name}'s live extracted capabilities.`,
      highlights: target.features.slice(0, 4).map((f) => `${f.name}: ${f.description}`),
      companySnapshot: target,
      tourStep: null,
      tourTotal: null,
      updatedAt: new Date().toISOString(),
    };
  } else {
    const effectiveKey = requestedTourStep !== null ? SELF_SELL_TOUR_ORDER[requestedTourStep] : moduleKey;
    const mod = resolveDemoModule(effectiveKey);
    const inferredTourIndex =
      requestedTourStep !== null
        ? requestedTourStep
        : SELF_SELL_TOUR_ORDER.indexOf(mod.key as (typeof SELF_SELL_TOUR_ORDER)[number]);

    room.demoStage = {
      active: true,
      mode: 'metamate_live_app',
      moduleKey: mod.key,
      title: mod.title,
      subtitle: mod.subtitle,
      routePath: mod.routePath,
      narration: options?.narration || `Live interactive MetaMate demo: ${mod.title}`,
      highlights: mod.highlights,
      companySnapshot: room.learnedCompanies[0] || null,
      tourStep: inferredTourIndex >= 0 ? inferredTourIndex : null,
      tourTotal: inferredTourIndex >= 0 ? SELF_SELL_TOUR_ORDER.length : null,
      updatedAt: new Date().toISOString(),
    };
  }

  room.currentDemoModule = room.demoStage.title;
  room.currentContext = `Presenting live inside the meeting: ${room.demoStage.title}`;
  const demoLog = {
    id: `demo-${crypto.randomUUID().slice(0, 8)}`,
    actionType: 'present_live_demo',
    targetLabel: room.demoStage.title,
    targetUrl: room.demoStage.routePath,
    voiceNarration: room.demoStage.narration,
    status: 'Executed',
    createdAt: new Date().toISOString(),
  };
  room.demoLogs.unshift(demoLog);
  broadcastRoom(room, 'demo:activity', demoLog);
  broadcastRoom(room, 'demo:stage_update', room.demoStage);
  broadcastRoom(room, 'room:state', serializeRoomState(room));
  return room.demoStage;
}

function flushRoomTranscripts(
  db: DatabaseSync,
  room: LiveMeetRoom,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  force = false
) {
  const inText = room.inputTranscriptBuffer.trim();
  if (inText && (force || inText.length >= 2)) {
    const turn = appendTranscriptTurn(db, {
      meetingId: room.meetingId,
      speaker: 'Participant',
      speakerRole: 'prospect',
      text: inText,
      sourceMode: 'live_room_audio',
    });
    room.inputTranscriptBuffer = '';
    room.transcripts.push(turn);
    broadcastRoom(room, 'transcript:turn', turn);
    broadcastWorkspaceWs('live:transcript', turn);
    if (turn.isQuestion) {
      const q = { id: turn.id, speaker: turn.speaker, text: turn.text, createdAt: turn.createdAt };
      room.detectedQuestions.unshift(q);
      broadcastRoom(room, 'question:detected', q);
    }

    // Proactive voice trigger #1: if participant spoke any new domain ("stripe.com" or "keka dot com"),
    // crawl & present it immediately even before/without waiting for a tool call!
    const spokenDomain = extractDomainFromUtterance(inText);
    const recentlyCrawledSame =
      spokenDomain &&
      room.lastAutoDomainKey === spokenDomain.toLowerCase() &&
      Date.now() - room.lastAutoDomainAt < 15_000;

    if (spokenDomain && !recentlyCrawledSame && !room.crawlingDomain) {
      void learnAndPresentDomainInRoom(db, room, spokenDomain, broadcastWorkspaceWs)
        .then(({ snapshot }) => {
          if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
            room.lastUserAudioAt = Date.now();
            room.awaitingFirstAudioChunk = true;
            room.liveSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[LIVE DOMAIN INTEL READY] You just crawled and pulled up ${snapshot.name} (${snapshot.websiteUrl}) live on the meeting screen in response to: "${inText}".
Real verified facts:
- Overview: ${snapshot.overview}
- Industry: ${snapshot.industry}
- Key features: ${snapshot.features.slice(0, 5).map((f) => `${f.name} (${f.description})`).join('; ')}
- Pricing: ${snapshot.pricingPlans.slice(0, 3).map((p) => `${p.name}: ${p.billingModel}`).join('; ') || 'Contact Sales'}
- Integrations: ${snapshot.integrations.slice(0, 6).join(', ')}
Immediately answer the participant's question about ${snapshot.name} using these real facts in 2-4 natural spoken sentences, and mention you pulled their live product dossier onto the meeting screen!`,
                    },
                  ],
                },
              ],
              turnComplete: true,
            });
          }
        })
        .catch(() => {
          // Tool handler or honest error notice handles unreachable domains
        });
    } else {
      // Proactive voice trigger #2: if participant asked for a live MetaMate self-sell demo or module,
      // open the interactive MetaMate screen right inside the meeting immediately!
      const demoIntent = detectSelfSellDemoIntent(inText);
      if (demoIntent && !room.browserStopped) {
        const alreadyShowingSame =
          room.demoStage?.active &&
          room.demoStage.mode === 'metamate_live_app' &&
          room.demoStage.moduleKey === demoIntent.moduleKey;
        if (!alreadyShowingSame) {
          openMetaMateDemoInRoom(room, demoIntent.moduleKey, {
            tourStep: demoIntent.startTour ? 0 : null,
            narration: `Live MetaMate self-sell walkthrough opened in response to: "${inText}"`,
          });
        }
      }
    }
  }

  const outText = room.outputTranscriptBuffer.trim();
  if (outText && (force || outText.length >= 2)) {
    const turn = appendTranscriptTurn(db, {
      meetingId: room.meetingId,
      speaker: `MetaMate (${room.role})`,
      speakerRole: 'agent',
      text: outText,
      sourceMode: 'gemini_live_audio',
    });
    room.outputTranscriptBuffer = '';
    room.transcripts.push(turn);
    if (/MetaMate/i.test(outText) && /AI/i.test(outText)) {
      room.introDelivered = true;
    }
    broadcastRoom(room, 'transcript:turn', turn);
    broadcastWorkspaceWs('live:transcript', turn);
  }
}

async function connectGeminiLiveToRoom(
  db: DatabaseSync,
  room: LiveMeetRoom,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): Promise<void> {
  if (!isGeminiConfigured()) {
    room.geminiStatus = 'Error';
    room.aiAdmissionStatus = 'Waiting Room';
    broadcastRoom(room, 'session:error', {
      error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
    });
    broadcastRoom(room, 'room:state', serializeRoomState(room));
    return;
  }

  if (room.liveSession) {
    return;
  }

  room.aiAdmissionStatus = 'Connecting';
  room.geminiStatus = 'Connecting';
  room.aiState = 'Listening';
  room.currentContext = `Admitting MetaMate AI (${room.role}) and connecting Gemini Live (${GEMINI_MODELS.live})...`;
  broadcastRoom(room, 'room:state', serializeRoomState(room));

  const startedAt = Date.now();
  const systemInstruction = buildRoomSystemInstruction(db, room);

  try {
    const liveAi = getLiveClient();
    room.liveSession = await liveAi.live.connect({
      model: GEMINI_MODELS.live,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: room.voiceName },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        tools: [{ functionDeclarations: ROOM_TOOLS }],
        systemInstruction,
      },
      callbacks: {
        onopen: () => {
          const connectMs = Date.now() - startedAt;
          recordAiUsage(db, {
            operation: 'gemini_live_room_connect',
            model: GEMINI_MODELS.live,
            latencyMs: connectMs,
            status: 'ok',
          });
          room.aiAdmissionStatus = 'Connected';
          room.geminiStatus = 'Connected';
          room.aiState = 'Listening';
          room.currentContext = `MetaMate AI (${room.role}) joined the meeting room live and is speaking its disclosure introduction.`;
          db.prepare('UPDATE meetings SET connection_status = ? WHERE id = ?').run('Connected', room.meetingId);
          room.chatMessages.push({
            id: `chat-${crypto.randomUUID().slice(0, 8)}`,
            sender: 'System',
            senderRole: 'system',
            text: `MetaMate AI (${room.role}) was admitted to the meeting room.`,
            createdAt: new Date().toISOString(),
          });
          broadcastRoom(room, 'ai:admitted', {
            roomCode: room.roomCode,
            meetingId: room.meetingId,
            connectLatencyMs: connectMs,
          });
          broadcastRoom(room, 'room:state', serializeRoomState(room));

          // Automatically deliver mandatory AI introduction right after joining!
          setTimeout(() => {
            if (room.status !== 'Active' || room.paused || room.humanTakeover || !room.liveSession) return;
            room.lastUserAudioAt = Date.now();
            room.awaitingFirstAudioChunk = true;
            room.liveSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `The meeting host just admitted you into the live meeting room. Greet everyone warmly right now by speaking this exact disclosure: "${MANDATORY_AI_INTRODUCTION}"`,
                    },
                  ],
                },
              ],
              turnComplete: true,
            });
          }, 900);
        },
        onmessage: async (message: LiveServerMessage) => {
          if (room.status !== 'Active') return;
          const content = message.serverContent;

          if (content?.inputTranscription?.text) {
            room.inputTranscriptBuffer += content.inputTranscription.text;
            room.lastUserAudioAt = Date.now();
            room.awaitingFirstAudioChunk = true;
            broadcastRoom(room, 'transcript:interim', {
              speakerRole: 'prospect',
              text: room.inputTranscriptBuffer,
            });
          }

          if (content?.outputTranscription?.text) {
            if (room.inputTranscriptBuffer.trim()) {
              flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
            }
            room.outputTranscriptBuffer += content.outputTranscription.text;
            broadcastRoom(room, 'transcript:interim', {
              speakerRole: 'agent',
              text: room.outputTranscriptBuffer,
            });
          }

          if (content?.interrupted) {
            room.awaitingFirstAudioChunk = false;
            room.aiState = 'Listening';
            if (room.outputTranscriptBuffer.trim()) {
              flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
            }
            broadcastRoom(room, 'ai:interrupted', { interrupted: true });
          }

          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              if (room.awaitingFirstAudioChunk) {
                room.lastTurnLatencyMs = Math.max(1, Date.now() - room.lastUserAudioAt);
                room.awaitingFirstAudioChunk = false;
                broadcastRoom(room, 'telemetry:latency', { latencyMs: room.lastTurnLatencyMs });
              }
              if (!room.muted && !room.paused && !room.humanTakeover) {
                room.aiState = 'Speaking';
                broadcastRoom(
                  room,
                  'ai:audio_out',
                  { data: part.inlineData.data, sampleRate: 24000 },
                  (c) => c.clientRole === 'participant' || c.monitorAudio
                );
              }
            }
          }

          if (content?.turnComplete) {
            flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
            room.aiState = 'Listening';
            broadcastRoom(room, 'ai:turn_complete', { latencyMs: room.lastTurnLatencyMs });
          }

          // Real-time RAG, Demo, and Human Escalation Function Tools
          for (const call of message.toolCall?.functionCalls ?? []) {
            const fnName = call.name || '';
            const args = (call.args || {}) as Record<string, unknown>;
            let toolResult: Record<string, unknown> = { ok: true };

            try {
              if (fnName === 'learn_company_website') {
                const rawUrl = String(args.websiteUrl || '').trim();
                const focusQuestion = String(args.focusQuestion || '').trim();
                room.crawlingDomain = rawUrl;
                room.currentContext = `Crawling and indexing ${rawUrl} live during the meeting...`;
                broadcastRoom(room, 'room:domain_crawling', { websiteUrl: rawUrl });
                broadcastRoom(room, 'room:state', serializeRoomState(room));

                try {
                  const learned = await learnCompanyDomainInstant(db, rawUrl);
                  const snapshot = buildCompanyStageSnapshot(
                    learned.company,
                    learned.alreadyIndexed,
                    learned.sourceUrls
                  );
                  room.crawlingDomain = null;
                  room.learnedCompanies = [
                    snapshot,
                    ...room.learnedCompanies.filter((c) => c.id !== snapshot.id),
                  ].slice(0, 6);
                  room.ragSources = learned.sourceUrls.map((u, idx) => ({
                    title: `${snapshot.name} — Source ${idx + 1}`,
                    url: u,
                    section: learned.alreadyIndexed ? 'Indexed Knowledge Base' : 'Live Crawled Website',
                    score: 0.99 - idx * 0.02,
                  }));
                  room.demoStage = {
                    active: true,
                    mode: 'crawled_company_showcase',
                    moduleKey: 'crawled_company',
                    title: `${snapshot.name} — Live Product Intelligence`,
                    subtitle: `${learned.pagesCrawled} page${learned.pagesCrawled === 1 ? '' : 's'} crawled · ${learned.chunksCreated} RAG chunks indexed live`,
                    routePath: '/dashboard/product-intelligence',
                    narration: `Live website analysis for ${snapshot.websiteUrl}`,
                    highlights: [
                      snapshot.tagline || snapshot.overview.slice(0, 140),
                      ...snapshot.features.slice(0, 3).map((f) => `${f.name}: ${f.description}`),
                    ].filter(Boolean),
                    companySnapshot: snapshot,
                    updatedAt: new Date().toISOString(),
                  };
                  room.currentDemoModule = `${snapshot.name} (Live Domain Analysis)`;
                  room.currentContext = `Indexed ${snapshot.websiteUrl} (${learned.pagesCrawled} pages, ${learned.chunksCreated} chunks) and presenting live in the meeting.`;
                  room.chatMessages.push({
                    id: `chat-${crypto.randomUUID().slice(0, 8)}`,
                    sender: 'MetaMate Product Intelligence',
                    senderRole: 'system',
                    text: `Learned ${snapshot.name} (${snapshot.websiteUrl}) live — ${learned.pagesCrawled} pages crawled, ${learned.chunksCreated} knowledge chunks stored.`,
                    createdAt: new Date().toISOString(),
                  });

                  broadcastWorkspaceWs('company:indexed', learned.company);
                  broadcastRoom(room, 'rag:cited', { query: rawUrl, sources: room.ragSources });
                  broadcastRoom(room, 'room:domain_learned', {
                    company: snapshot,
                    pagesCrawled: learned.pagesCrawled,
                    chunksCreated: learned.chunksCreated,
                    alreadyIndexed: learned.alreadyIndexed,
                  });
                  broadcastRoom(room, 'demo:stage_update', room.demoStage);
                  broadcastRoom(room, 'room:state', serializeRoomState(room));

                  toolResult = {
                    learned: true,
                    alreadyIndexed: learned.alreadyIndexed,
                    presentedOnMeetingScreen: true,
                    companyName: learned.company.profile.companyName,
                    productName: learned.company.profile.productName,
                    websiteUrl: learned.company.websiteUrl,
                    industry: learned.company.profile.industry,
                    tagline: learned.company.profile.tagline,
                    overview: learned.company.profile.overview,
                    productsAndServices: learned.company.profile.productsAndServices.slice(0, 6),
                    keyFeatures: learned.company.profile.features.slice(0, 6),
                    softwareModules: learned.company.profile.softwareModules.slice(0, 5),
                    pricingPlans: learned.company.profile.pricingPlans.slice(0, 4),
                    integrations: learned.company.profile.integrationsAndApis.slice(0, 8),
                    targetCustomers: learned.company.profile.targetCustomers.slice(0, 5),
                    sourceUrls: learned.sourceUrls,
                    focusQuestion,
                    instruction:
                      'Immediately answer the participant with these real extracted facts from the website you just crawled live, and let them know you have pulled up the live product dossier right on their meeting screen!',
                  };
                } catch (crawlErr) {
                  room.crawlingDomain = null;
                  const errMsg = crawlErr instanceof Error ? crawlErr.message : 'Unable to crawl website.';
                  room.currentContext = `Live crawl notice for ${rawUrl}: ${errMsg}`;
                  broadcastRoom(room, 'room:domain_crawling', { websiteUrl: null });
                  broadcastRoom(room, 'room:state', serializeRoomState(room));
                  toolResult = {
                    learned: false,
                    websiteUrl: rawUrl,
                    error: errMsg,
                    instruction:
                      'Honest transparency: tell the participant the public website could not be reached automatically right now (e.g. blocked or offline) and offer to analyze another public URL or show MetaMate live.',
                  };
                }
              } else if (fnName === 'present_live_demo') {
                const requestedKey = String(args.moduleKey || 'product_intelligence');
                const narration = String(args.narration || '').trim();

                if (requestedKey === 'crawled_company' && room.learnedCompanies.length > 0) {
                  const latest = room.learnedCompanies[0];
                  room.demoStage = {
                    active: true,
                    mode: 'crawled_company_showcase',
                    moduleKey: 'crawled_company',
                    title: `${latest.name} — Live Product Intelligence`,
                    subtitle: `${latest.pagesCrawled} pages crawled · ${latest.chunkCount} RAG chunks indexed`,
                    routePath: '/dashboard/product-intelligence',
                    narration: narration || `Walking through ${latest.name}'s live extracted capabilities.`,
                    highlights: latest.features.slice(0, 4).map((f) => `${f.name}: ${f.description}`),
                    companySnapshot: latest,
                    updatedAt: new Date().toISOString(),
                  };
                  room.currentDemoModule = `${latest.name} (Live Dossier)`;
                } else {
                  const mod = resolveDemoModule(requestedKey);
                  room.demoStage = {
                    active: true,
                    mode: 'metamate_live_app',
                    moduleKey: mod.key,
                    title: mod.title,
                    subtitle: mod.subtitle,
                    routePath: mod.routePath,
                    narration: narration || `Live interactive MetaMate walkthrough: ${mod.title}`,
                    highlights: mod.highlights,
                    companySnapshot: room.learnedCompanies[0] || null,
                    updatedAt: new Date().toISOString(),
                  };
                  room.currentDemoModule = mod.title;
                }

                room.currentContext = `Presenting live inside the meeting: ${room.demoStage.title}`;
                const demoLog = {
                  id: `demo-${crypto.randomUUID().slice(0, 8)}`,
                  actionType: 'present_live_demo',
                  targetLabel: room.demoStage.title,
                  targetUrl: room.demoStage.routePath,
                  voiceNarration: room.demoStage.narration,
                  status: 'Executed',
                  createdAt: new Date().toISOString(),
                };
                room.demoLogs.unshift(demoLog);
                broadcastRoom(room, 'demo:activity', demoLog);
                broadcastRoom(room, 'demo:stage_update', room.demoStage);
                broadcastRoom(room, 'room:state', serializeRoomState(room));

                toolResult = {
                  presented: true,
                  title: room.demoStage.title,
                  routePath: room.demoStage.routePath,
                  highlights: room.demoStage.highlights,
                  instruction:
                    'The live interactive MetaMate screen is now visible right in the meeting room! Walk the participant through what is displayed on screen in 2-4 crisp conversational sentences and ask which module or website they want to try next.',
                };
              } else if (fnName === 'search_product_knowledge') {
                const query = String(args.query || '');
                // Search across active company AND any newly learned companies in this call
                const candidateCompanyIds = [
                  ...room.learnedCompanies.map((c) => c.id),
                  room.companyId,
                ];
                const uniqueIds = Array.from(new Set(candidateCompanyIds));
                const allMatches = (
                  await Promise.all(uniqueIds.map((cid) => searchProductKnowledgeRag(db, cid, query, 3)))
                )
                  .flat()
                  .sort((a, b) => b.score - a.score)
                  .slice(0, 4);

                const sources = allMatches.map((m) => ({
                  title: m.pageTitle,
                  url: m.sourceUrl,
                  section: m.section,
                  score: m.score,
                }));
                room.ragSources = sources;
                room.currentContext = `Retrieved ${sources.length} verified product sources for "${query}".`;
                toolResult = {
                  query,
                  matches: allMatches.map((m) => ({
                    title: m.pageTitle,
                    section: m.section,
                    url: m.sourceUrl,
                    content: m.content,
                    score: m.score,
                  })),
                };
                broadcastRoom(room, 'rag:cited', { query, sources });
              } else if (fnName === 'trigger_software_demo') {
                const moduleName = String(args.moduleName || 'Product Intelligence');
                const actionLabel = String(args.actionLabel || `Demonstrate ${moduleName}`);
                if (room.browserStopped) {
                  toolResult = { executed: false, reason: 'Demo automation is stopped by operator.' };
                } else {
                  // Open the live interactive MetaMate module directly inside the meeting room stage!
                  const mod = resolveDemoModule(`${moduleName} ${actionLabel}`);
                  room.demoStage = {
                    active: true,
                    mode: 'metamate_live_app',
                    moduleKey: mod.key,
                    title: mod.title,
                    subtitle: mod.subtitle,
                    routePath: mod.routePath,
                    narration: `Demonstrating ${moduleName}: ${actionLabel}`,
                    highlights: mod.highlights,
                    companySnapshot: room.learnedCompanies[0] || null,
                    updatedAt: new Date().toISOString(),
                  };
                  room.currentDemoModule = `${moduleName} — ${actionLabel}`;
                  room.currentContext = `Presenting live inside the meeting: ${mod.title}`;

                  const apps = listDemoApps(db);
                  const app = room.demoAppId ? apps.find((a) => a.id === room.demoAppId) : apps[0];
                  if (app) {
                    try {
                      const stepRes = executeDemoStepSafe(db, {
                        demoAppId: app.id,
                        stepIndex: 0,
                        actionType: 'navigate',
                        targetLabel: `${moduleName} — ${actionLabel}`,
                        targetUrl: app.startUrl,
                        voiceNarration: `Demonstrating ${moduleName}: ${actionLabel}`,
                        meetingId: room.meetingId,
                        broadcast: broadcastWorkspaceWs,
                      });
                      room.demoLogs.unshift(stepRes.actionLog as unknown as Record<string, unknown>);
                      broadcastRoom(room, 'demo:activity', stepRes.actionLog);
                    } catch (guardErr) {
                      const blocked = {
                        executed: false,
                        blockedByGuardrail: true,
                        reason: guardErr instanceof Error ? guardErr.message : 'Blocked by guardrail.',
                      };
                      broadcastRoom(room, 'demo:blocked', blocked);
                    }
                  } else {
                    const demoLog = {
                      id: `demo-${crypto.randomUUID().slice(0, 8)}`,
                      actionType: 'navigate',
                      targetLabel: `${moduleName} — ${actionLabel}`,
                      targetUrl: mod.routePath,
                      voiceNarration: `Demonstrating ${moduleName}: ${actionLabel}`,
                      status: 'Executed',
                      createdAt: new Date().toISOString(),
                    };
                    room.demoLogs.unshift(demoLog);
                    broadcastRoom(room, 'demo:activity', demoLog);
                  }

                  broadcastRoom(room, 'demo:stage_update', room.demoStage);
                  broadcastRoom(room, 'room:state', serializeRoomState(room));
                  toolResult = {
                    executed: true,
                    presentedOnMeetingScreen: true,
                    title: mod.title,
                    routePath: mod.routePath,
                    highlights: mod.highlights,
                  };
                }
              } else if (fnName === 'escalate_to_human') {
                const category = String(args.category || 'Commercial Escalation');
                const summary = String(args.summary || 'Prospect requested human confirmation.');
                const approval = createApprovalRequest(db, {
                  meetingId: room.meetingId,
                  category,
                  summary,
                  proposedResponse:
                    'I have routed this request to our human account specialist so they can confirm the exact terms directly.',
                  requestedByRole: room.role,
                });
                room.approvals.unshift(approval as unknown as Record<string, unknown>);
                broadcastWorkspaceWs('approval:created', approval);
                broadcastRoom(room, 'approval:created', approval);
                toolResult = {
                  escalated: true,
                  approvalId: approval.id,
                  instruction: 'Politely let the participant know a human specialist will confirm these terms.',
                };
              }
            } catch (toolErr) {
              toolResult = { error: toolErr instanceof Error ? toolErr.message : 'Tool error' };
            }

            if (room.liveSession && call.id && call.name) {
              room.liveSession.sendToolResponse({
                functionResponses: [{ id: call.id, name: call.name, response: toolResult }],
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
          room.geminiStatus = 'Error';
          broadcastRoom(room, 'session:error', { error: errMsg });
          broadcastRoom(room, 'room:state', serializeRoomState(room));
        },
        onclose: () => {
          room.liveSession = null;
          if (room.status === 'Active') {
            room.geminiStatus = 'Disconnected';
            room.aiState = 'Idle';
            broadcastRoom(room, 'room:state', serializeRoomState(room));
          }
        },
      },
    });
  } catch (err) {
    room.geminiStatus = 'Error';
    room.aiAdmissionStatus = 'Waiting Room';
    broadcastRoom(room, 'session:error', {
      error: err instanceof Error ? err.message : 'Failed to connect Gemini Live API.',
    });
    broadcastRoom(room, 'room:state', serializeRoomState(room));
  }
}

export function attachMeetRoomSocket(
  ws: WebSocket,
  db: DatabaseSync,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): void {
  let joinedRoom: LiveMeetRoom | null = null;
  let myPeerId: string | null = null;

  const leaveCurrentRoom = () => {
    if (!joinedRoom || !myPeerId) return;
    const removed = joinedRoom.clients.get(myPeerId);
    joinedRoom.clients.delete(myPeerId);
    if (removed && removed.clientRole === 'participant') {
      broadcastRoom(joinedRoom, 'rtc:peer_left', { peerId: myPeerId });
      broadcastRoom(joinedRoom, 'room:state', serializeRoomState(joinedRoom));
    }
    joinedRoom = null;
    myPeerId = null;
  };

  ws.on('close', leaveCurrentRoom);
  ws.on('error', leaveCurrentRoom);

  ws.on('message', async (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      sendJson(ws, 'session:error', { error: 'Malformed WebSocket payload.' });
      return;
    }

    const type = String(msg.type || '');

    // 1. Join an active MetaMate Live Room
    if (type === 'join_room') {
      const code = String(msg.roomCode || '').trim().toLowerCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, 'session:error', {
          error: `Meeting room "${code}" was not found or has expired. Create a new Instant MetaMate Room from Live Meeting Console.`,
        });
        return;
      }

      leaveCurrentRoom();

      const clientRole = msg.clientRole === 'console' ? 'console' : 'participant';
      const displayName = String(msg.displayName || (clientRole === 'console' ? 'Console Operator' : 'Guest')).trim().slice(0, 60);
      const existingParticipants = Array.from(room.clients.values()).filter((c) => c.clientRole === 'participant');
      const isHost = clientRole === 'participant' && (Boolean(msg.isHost) || existingParticipants.length === 0);
      const peerId = `peer-${crypto.randomUUID().slice(0, 8)}`;

      const client: RoomClient = {
        peerId,
        ws,
        displayName,
        clientRole,
        isHost,
        micOn: Boolean(msg.micOn ?? true),
        camOn: Boolean(msg.camOn ?? false),
        screenSharing: false,
        monitorAudio: Boolean(msg.monitorAudio ?? false),
        joinedAt: new Date().toISOString(),
      };

      room.clients.set(peerId, client);
      joinedRoom = room;
      myPeerId = peerId;

      sendJson(ws, 'room:joined', {
        peerId,
        isHost,
        room: serializeRoomState(room),
      });

      if (clientRole === 'participant') {
        // Notify existing participants to establish WebRTC peer connection
        broadcastRoom(
          room,
          'rtc:peer_joined',
          { peerId, displayName, isHost },
          (c) => c.clientRole === 'participant' && c.peerId !== peerId
        );
        broadcastRoom(room, 'room:state', serializeRoomState(room));
      }
      return;
    }

    if (!joinedRoom || !myPeerId) {
      sendJson(ws, 'session:error', { error: 'Join a meeting room first.' });
      return;
    }

    const room = joinedRoom;
    const sender = room.clients.get(myPeerId);
    if (!sender) return;

    // 2. Peer-to-Peer WebRTC Signaling Relay (Offer / Answer / ICE)
    if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
      const targetPeerId = String(msg.targetPeerId || '');
      const target = room.clients.get(targetPeerId);
      if (target && target.clientRole === 'participant') {
        sendJson(target.ws, type, {
          fromPeerId: myPeerId,
          fromDisplayName: sender.displayName,
          sdp: msg.sdp,
          candidate: msg.candidate,
        });
      }
      return;
    }

    // 3. Participant Media State Update (mic/cam/screen badge)
    if (type === 'media_state') {
      if (typeof msg.micOn === 'boolean') sender.micOn = msg.micOn;
      if (typeof msg.camOn === 'boolean') sender.camOn = msg.camOn;
      if (typeof msg.screenSharing === 'boolean') sender.screenSharing = msg.screenSharing;
      if (typeof msg.monitorAudio === 'boolean') sender.monitorAudio = msg.monitorAudio;
      broadcastRoom(room, 'room:state', serializeRoomState(room));
      return;
    }

    // 4. Admit or Deny MetaMate AI from Waiting Room
    if (type === 'admit_ai') {
      if (room.aiAdmissionStatus === 'Connected' || room.aiAdmissionStatus === 'Connecting') return;
      await connectGeminiLiveToRoom(db, room, broadcastWorkspaceWs);
      return;
    }

    if (type === 'deny_ai') {
      room.aiAdmissionStatus = 'Denied';
      room.aiState = 'Idle';
      room.currentContext = 'Host denied MetaMate AI admission from the waiting room.';
      broadcastRoom(room, 'room:state', serializeRoomState(room));
      return;
    }

    // 5. Real-Time 16kHz PCM Audio from Any Participant -> Gemini Live API
    if (type === 'audio_in') {
      const rms = Number(msg.rms || 0);
      const now = Date.now();
      if (now - room.lastAudioLevelEmitAt >= 180) {
        room.lastAudioLevelEmitAt = now;
        broadcastRoom(room, 'audio:level', { rms, speaker: sender.displayName });
      }
      if (room.paused || room.humanTakeover || !room.liveSession || room.aiAdmissionStatus !== 'Connected') return;
      const b64 = String(msg.data || '');
      if (!b64 || b64.length > 512_000) return;
      room.lastUserAudioAt = now;
      room.liveSession.sendRealtimeInput({
        audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
      });
      return;
    }

    // 6. Real-Time Shared Screen JPEG Frame -> Gemini Live + Structured Product Alignment
    if (type === 'video_frame') {
      const dataUrl = String(msg.data || '');
      const cleanBase64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      const changePercent = Number(msg.changePercent || 100);
      if (!cleanBase64 || cleanBase64.length > 2_500_000) return;

      if (room.liveSession && room.aiAdmissionStatus === 'Connected') {
        room.liveSession.sendRealtimeInput({
          video: { data: cleanBase64, mimeType: 'image/jpeg' },
        });
      }

      if (msg.runAnalysis !== false) {
        analyzeSharedScreenFrame(db, {
          meetingId: room.meetingId,
          companyId: room.companyId,
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          changePercent,
          consentConfirmed: true,
        })
          .then((analysis) => {
            room.latestScreen = analysis as unknown as Record<string, unknown>;
            broadcastRoom(room, 'screen:analyzed', { analysis, changePercent });
          })
          .catch(() => {
            // ignore individual screen frame analysis failure
          });
      }
      return;
    }

    // 7. Trigger Mandatory AI Disclosure Introduction
    if (type === 'send_intro') {
      if (!room.liveSession) {
        await connectGeminiLiveToRoom(db, room, broadcastWorkspaceWs);
        return;
      }
      if (room.paused || room.humanTakeover) {
        sendJson(ws, 'session:error', { error: 'Resume agent or release Human Takeover first.' });
        return;
      }
      room.lastUserAudioAt = Date.now();
      room.awaitingFirstAudioChunk = true;
      room.liveSession.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [
              {
                text: `Introduce yourself to everyone in the meeting right now by speaking this exact disclosure clearly and warmly: "${MANDATORY_AI_INTRODUCTION}"`,
              },
            ],
          },
        ],
        turnComplete: true,
      });
      return;
    }

    // 8. Chat Message or Live Text Question to MetaMate
    if (type === 'chat_message' || type === 'text_turn') {
      const text = String(msg.text || '').trim();
      if (!text) return;
      const speakerLabel = String(msg.speaker || sender.displayName || 'Participant');

      const chatEntry: RoomChatMessage = {
        id: `chat-${crypto.randomUUID().slice(0, 8)}`,
        sender: speakerLabel,
        senderRole: 'human',
        text,
        createdAt: new Date().toISOString(),
      };
      room.chatMessages.push(chatEntry);
      broadcastRoom(room, 'room:chat', chatEntry);

      if (room.humanTakeover && sender.clientRole === 'console') {
        const turn = appendTranscriptTurn(db, {
          meetingId: room.meetingId,
          speaker: 'Human Operator',
          speakerRole: 'human_rep',
          text,
          sourceMode: 'takeover',
        });
        room.transcripts.push(turn);
        broadcastRoom(room, 'transcript:turn', turn);
        broadcastWorkspaceWs('live:transcript', turn);
        return;
      }

      const shouldAskAi = type === 'text_turn' || Boolean(msg.addressAi);
      if (shouldAskAi) {
        const turn = appendTranscriptTurn(db, {
          meetingId: room.meetingId,
          speaker: speakerLabel,
          speakerRole: 'prospect',
          text,
          sourceMode: 'live_room_text',
        });
        room.transcripts.push(turn);
        broadcastRoom(room, 'transcript:turn', turn);
        broadcastWorkspaceWs('live:transcript', turn);
        if (turn.isQuestion) {
          const q = { id: turn.id, speaker: turn.speaker, text: turn.text, createdAt: turn.createdAt };
          room.detectedQuestions.unshift(q);
          broadcastRoom(room, 'question:detected', q);
        }

        // Proactive chat/text trigger #1: if message mentions ANY new domain ("zoho.com", "stripe dot com", "https://..."),
        // immediately crawl/ground it and show it live on the meeting screen BEFORE Gemini speaks!
        const mentionedDomain = extractDomainFromUtterance(text);
        let enrichedPrompt = `${speakerLabel} asks: ${text}`;

        if (mentionedDomain) {
          try {
            const { snapshot } = await learnAndPresentDomainInRoom(db, room, mentionedDomain, broadcastWorkspaceWs);
            enrichedPrompt = `${speakerLabel} asks: "${text}"

[INSTANT LIVE DOMAIN INTELLIGENCE LOADED ON MEETING SCREEN FOR ${snapshot.name} (${snapshot.websiteUrl})]:
- Industry: ${snapshot.industry}
- Overview: ${snapshot.overview}
- Key features: ${snapshot.features.slice(0, 5).map((f) => `${f.name}: ${f.description}`).join(' | ')}
- Software modules: ${snapshot.softwareModules.slice(0, 4).map((m) => `${m.name}: ${m.summary}`).join(' | ')}
- Pricing plans: ${snapshot.pricingPlans.slice(0, 3).map((p) => `${p.name} (${p.billingModel})`).join(' | ') || 'Contact Sales'}
- Integrations: ${snapshot.integrations.slice(0, 8).join(', ')}

Respond IMMEDIATELY using these real extracted facts (never say you don't have details loaded!). Let ${speakerLabel} know you just analyzed ${snapshot.websiteUrl} live and pulled the interactive product dossier right onto their meeting screen.`;
          } catch (crawlErr) {
            const errMsg = crawlErr instanceof Error ? crawlErr.message : 'Unable to reach public website.';
            enrichedPrompt = `${speakerLabel} asks: "${text}"\n[Note: Automated crawl of ${mentionedDomain} returned: ${errMsg}. Be transparent and offer to analyze another public URL or show a live demo of MetaMate right now.]`;
          }
        } else {
          // Proactive chat/text trigger #2: if message asks for a MetaMate self-sell demo or any MetaMate module,
          // immediately open the live interactive MetaMate app directly inside the meeting stage!
          const demoIntent = detectSelfSellDemoIntent(text);
          if (demoIntent && !room.browserStopped) {
            const stage = openMetaMateDemoInRoom(room, demoIntent.moduleKey, {
              tourStep: demoIntent.startTour ? 0 : null,
              narration: `Live interactive MetaMate demo opened for ${speakerLabel}`,
            });
            enrichedPrompt = `${speakerLabel} asks: "${text}"

[LIVE INTERACTIVE METAMATE DEMO IS NOW OPEN ON THE MEETING SCREEN]:
- Screen showing right now: ${stage.title} (${stage.routePath})
- Subtitle: ${stage.subtitle}
- Key highlights visible to participants: ${stage.highlights.join(' | ')}
${stage.tourTotal ? `- Guided Self-Sell Tour Step ${(stage.tourStep ?? 0) + 1} of ${stage.tourTotal}` : ''}

Give ${speakerLabel} a crisp, natural 2-4 sentence live product walkthrough of what is now open right on their meeting screen, and invite them to click through it or ask to jump to the next MetaMate module (Product Intelligence, AI Reports, Leads, or Demo Center)!`;
          }
        }

        if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
          room.lastUserAudioAt = Date.now();
          room.awaitingFirstAudioChunk = true;
          room.liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: enrichedPrompt }] }],
            turnComplete: true,
          });
        }
      }
      return;
    }

    // 9. Real-Time Operator Controls (Mute, Pause, Resume, Human Takeover, Stop Browser)
    if (type === 'control') {
      const action = String(msg.action || '');
      if (action === 'mute') {
        room.muted = true;
        broadcastRoom(room, 'ai:interrupted', { interrupted: true });
      }
      if (action === 'unmute') room.muted = false;
      if (action === 'pause') {
        room.paused = true;
        room.aiState = 'Idle';
        broadcastRoom(room, 'ai:interrupted', { interrupted: true });
      }
      if (action === 'resume') {
        room.paused = false;
        room.humanTakeover = false;
        room.aiState = 'Listening';
      }
      if (action === 'human_takeover') {
        room.humanTakeover = true;
        room.muted = true;
        room.aiState = 'Idle';
        broadcastRoom(room, 'ai:interrupted', { interrupted: true });
      }
      if (action === 'release_takeover') {
        room.humanTakeover = false;
        room.muted = false;
        room.aiState = 'Listening';
      }
      if (action === 'stop_browser') {
        room.browserStopped = true;
      }
      if (action === 'set_monitor_audio') {
        sender.monitorAudio = Boolean(msg.enabled);
      }

      updateLiveControlState(db, room.meetingId, {
        agentPaused: room.paused,
        humanTakeover: room.humanTakeover,
        browserStopped: room.browserStopped,
      });

      appendAuditLog(db, {
        actor: sender.displayName,
        actorRole: 'Admin',
        originType: 'Human Verified',
        action: `Live Room Control: ${action}`,
        entityType: 'live_room',
        entityId: room.meetingId,
        outcome: `muted=${room.muted}, paused=${room.paused}, takeover=${room.humanTakeover}`,
      });

      broadcastRoom(room, 'control:updated', {
        muted: room.muted,
        paused: room.paused,
        humanTakeover: room.humanTakeover,
        browserStopped: room.browserStopped,
        monitorAudioLocally: sender.monitorAudio,
      });
      broadcastRoom(room, 'room:state', serializeRoomState(room));
      return;
    }

    // 9b. Direct In-Meeting Live Demo Presentation Controls (Self-Sell, Guided Tour & Module Switching)
    if (type === 'present_demo') {
      const startTour = Boolean(msg.startTour);
      const tourStep =
        typeof msg.tourStep === 'number'
          ? msg.tourStep
          : startTour
            ? 0
            : null;
      const moduleKey =
        tourStep !== null && tourStep >= 0 && tourStep < SELF_SELL_TOUR_ORDER.length
          ? SELF_SELL_TOUR_ORDER[tourStep]
          : String(msg.moduleKey || 'overview');
      const askAiToNarrate = Boolean(msg.askAiToNarrate);
      const companyId = msg.companyId ? String(msg.companyId) : undefined;

      const stage = openMetaMateDemoInRoom(room, moduleKey, {
        tourStep,
        companyId,
      });

      if (askAiToNarrate && room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
        room.lastUserAudioAt = Date.now();
        room.awaitingFirstAudioChunk = true;
        room.liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `We just opened "${stage.title}" (${stage.routePath}) live on the meeting screen${stage.tourTotal ? ` (Step ${(stage.tourStep ?? 0) + 1} of ${stage.tourTotal} in our MetaMate Self-Sell Demo Tour)` : ''}. Highlights visible on screen: ${stage.highlights.join(' | ')}. Give a crisp, engaging 2-3 sentence live product walkthrough of what everyone is seeing right now.`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      }
      return;
    }

    if (type === 'close_demo') {
      room.demoStage = null;
      broadcastRoom(room, 'demo:stage_update', null);
      broadcastRoom(room, 'room:state', serializeRoomState(room));
      return;
    }

    // 9c. Direct In-Meeting Instant Domain Crawl (Type any domain right in the meet!)
    if (type === 'learn_domain') {
      const websiteUrl = String(msg.websiteUrl || '').trim();
      if (!websiteUrl) return;

      try {
        const { snapshot } = await learnAndPresentDomainInRoom(db, room, websiteUrl, broadcastWorkspaceWs);

        if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
          room.lastUserAudioAt = Date.now();
          room.awaitingFirstAudioChunk = true;
          room.liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `I just crawled and loaded ${snapshot.name} (${snapshot.websiteUrl}) live onto our meeting screen. Overview: ${snapshot.overview}. Key features: ${snapshot.features
                      .slice(0, 4)
                      .map((f) => f.name)
                      .join(', ')}. Pricing: ${snapshot.pricingPlans
                      .slice(0, 3)
                      .map((p) => `${p.name} (${p.billingModel})`)
                      .join(', ')}. Immediately present a crisp 3-sentence spoken summary of what ${snapshot.name} offers and ask if they want to explore how MetaMate can demonstrate it live!`,
                  },
                ],
              },
            ],
            turnComplete: true,
          });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Unable to crawl website.';
        broadcastRoom(room, 'room:domain_crawling', { websiteUrl: null });
        broadcastRoom(room, 'session:error', { error: errMsg });
        broadcastRoom(room, 'room:state', serializeRoomState(room));
      }
      return;
    }

    // 10. End Meeting & Generate Real Post-Meeting Sales Report
    if (type === 'end_meeting') {
      if (room.status === 'Ended') return;
      room.status = 'Ended';
      room.aiAdmissionStatus = 'Ended';
      room.geminiStatus = 'Ended';
      room.aiState = 'Idle';
      flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
      if (room.liveSession) {
        try {
          room.liveSession.close();
        } catch {
          // ignore
        }
        room.liveSession = null;
      }

      db.prepare(
        `UPDATE meetings SET status = 'Completed', connection_status = 'Ended', ended_at = ? WHERE id = ?`
      ).run(new Date().toISOString(), room.meetingId);

      broadcastRoom(room, 'room:state', serializeRoomState(room));
      broadcastRoom(room, 'report:generating', { meetingId: room.meetingId });

      try {
        const report = await generateMeetingReportWithGemini(db, room.meetingId, broadcastWorkspaceWs);
        broadcastRoom(room, 'report:ready', { report });
      } catch (err) {
        broadcastRoom(room, 'report:error', {
          error: err instanceof Error ? err.message : 'Failed to generate post-meeting report.',
        });
      }
    }
  });
}

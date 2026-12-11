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
  type CompanyProductRecord,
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
import {
  AVAILABLE_LIVE_VOICES,
  MANDATORY_AI_INTRODUCTION,
  buildLanguageInstruction,
  normalizeSpeechLanguage,
} from './liveMeetingBridge.ts';
import { normalizeEmailList, sendPostMeetingReportEmail } from './mailer.ts';
import { dispatchCompletedMeetingToConnectedIntegrations } from './phase3Adapters.ts';

const LIVE_VOICE_IDS = new Set<string>(AVAILABLE_LIVE_VOICES.map((v) => v.id));

interface RoomInvitePayload {
  v: 1;
  c: string;
  m: string;
  t: string;
  ci: string;
  cn: string;
  r: string;
  vn: string;
  l: string;
  d: string | null;
  iat: number;
}

function getCandidateSigningKeys(): string[] {
  const custom = (process.env.METAMATE_INVITE_SECRET || '').trim();
  const gemini = (process.env.GEMINI_API_KEY || '').trim();
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const hostMatch = appUrl.match(/([a-z0-9-]+-[0-9]+\.[a-z0-9-]+\.run\.app)/i);
  const baseHost = hostMatch ? hostMatch[1] : appUrl.replace(/^https?:\/\//, '');

  const keys = new Set<string>();
  if (custom) keys.add(custom);
  keys.add(
    crypto.createHash('sha256').update(`metamate-invite-key-v1:${baseHost}:${gemini}`).digest('hex')
  );
  keys.add(
    crypto.createHash('sha256').update(`metamate-invite-key-v1:https://ais-pre-${baseHost}:${gemini}`).digest('hex')
  );
  keys.add(
    crypto.createHash('sha256').update(`metamate-invite-key-v1:https://ais-dev-${baseHost}:${gemini}`).digest('hex')
  );
  keys.add('metamate-enterprise-fallback-secret-2026-secure');
  return Array.from(keys);
}

function getPrimarySigningKey(): string {
  const candidates = getCandidateSigningKeys();
  return candidates[0] || 'metamate-enterprise-fallback-secret-2026-secure';
}

export function normalizeRoomCodeSlug(rawCode: string): string {
  return String(rawCode || '')
    .trim()
    .split(/[?#]/)[0]
    .replace(/^\/+|\/+$/g, '')
    .replace(/^meet\//i, '')
    .toLowerCase();
}

export function createRoomInviteToken(params: {
  roomCode: string;
  meetingId: string;
  meetingTitle: string;
  companyId?: string;
  companyName?: string;
  role?: string;
  voiceName?: string;
  language?: string;
  demoAppId?: string | null;
}): string {
  const payload: RoomInvitePayload = {
    v: 1,
    c: normalizeRoomCodeSlug(params.roomCode),
    m: String(params.meetingId || `mtg-room-${params.roomCode}`).slice(0, 64),
    t: String(params.meetingTitle || 'MetaMate Live Product Demo').slice(0, 140),
    ci: String(params.companyId || 'co-metamate-self').slice(0, 64),
    cn: String(params.companyName || 'MetaMate Platform').slice(0, 100),
    r: String(params.role || 'Sales Manager').slice(0, 50),
    vn: String(params.voiceName || 'Kore').slice(0, 32),
    l: normalizeSpeechLanguage(params.language),
    d: params.demoAppId ? String(params.demoAppId).slice(0, 64) : null,
    iat: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getPrimarySigningKey())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyRoomInviteToken(
  roomCode: string,
  token?: string | null
): RoomInvitePayload | null {
  const cleanCode = normalizeRoomCodeSlug(roomCode);
  const raw = String(token || '').trim();
  if (!cleanCode || !raw) return null;
  const dotIdx = raw.indexOf('.');
  const encoded = dotIdx > 0 ? raw.slice(0, dotIdx) : raw;
  if (!encoded) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as RoomInvitePayload;
    if (!parsed || parsed.v !== 1 || normalizeRoomCodeSlug(parsed.c) !== cleanCode) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface HumanJoinRequestRecord {
  id: string;
  meetingId: string;
  roomCode: string;
  meetingTitle: string;
  company: string;
  requestedBy: string;
  reason: 'human_requested' | 'technical_escalation';
  topicSummary: string;
  status: 'Ringing' | 'Accepted' | 'Declined' | 'Ended';
  acceptedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface SpecialistAgentState {
  active: boolean;
  agentName: string;
  role: string;
  specialty: string;
  voiceName: string;
  triggeredTopic: string;
  triggeredBy: string;
  joinedAt: string | null;
}

export function initHumanEscalationTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS human_join_requests (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      room_code TEXT NOT NULL,
      meeting_title TEXT NOT NULL,
      company TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      reason TEXT NOT NULL,
      topic_summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Ringing',
      accepted_by TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_human_join_requests_status ON human_join_requests(status, created_at DESC);
  `);
}

function mapHumanRequestRow(row: Record<string, unknown>): HumanJoinRequestRecord {
  return {
    id: String(row.id),
    meetingId: String(row.meeting_id),
    roomCode: String(row.room_code),
    meetingTitle: String(row.meeting_title),
    company: String(row.company),
    requestedBy: String(row.requested_by),
    reason: String(row.reason) === 'technical_escalation' ? 'technical_escalation' : 'human_requested',
    topicSummary: String(row.topic_summary || ''),
    status: (String(row.status || 'Ringing') as HumanJoinRequestRecord['status']),
    acceptedBy: row.accepted_by ? String(row.accepted_by) : null,
    createdAt: String(row.created_at || ''),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

export function listHumanJoinRequests(db: DatabaseSync, limit = 40): HumanJoinRequestRecord[] {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  const rows = db
    .prepare(`SELECT * FROM human_join_requests ORDER BY created_at DESC LIMIT ?`)
    .all(safeLimit) as Record<string, unknown>[];
  return rows.map(mapHumanRequestRow);
}

export function detectHumanJoinIntent(rawText: string): boolean {
  const text = String(rawText || '').trim();
  if (!text) return false;
  return /\b(human|real\s+person|live\s+agent|talk\s+to\s+(someone|a\s+rep|a\s+person|sales|an?\s+engineer|support|manager)|speak\s+(to|with)\s+(a\s+)?(human|person|rep|engineer|specialist|agent)|connect\s+me\s+(to|with)\s+(a\s+)?(human|person|agent|specialist)|transfer\s+(me\s+)?to\s+(a\s+)?human|need\s+(a\s+)?human|bring\s+in\s+(a\s+)?(human|person|engineer|specialist)|request\s+(a\s+)?human)\b/i.test(
    text
  );
}

export function detectTechnicalTopicIntent(rawText: string): string | null {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const match = text.match(
    /\b(api|apis|webhook|webhooks|sdk|architecture|micro.?service|saml|sso|oauth|rbac|encryption|soc\s*2|iso\s*27001|gdpr|hipaa|compliance|penetration\s+test|security\s+architecture|data\s+residency|latency|throughput|kubernetes|deployment\s+topology|on.?prem|vpc|rate\s*limit|graphql|rest\s+endpoint|technical\s+(deep.?dive|architecture|question|topic|details|spec|explanation|specialist|engineer))\b/i
  );
  return match ? match[0] : null;
}

interface RoomClient {
  peerId: string;
  ws: WebSocket;
  displayName: string;
  clientRole: 'participant' | 'console';
  isHost: boolean;
  isHumanSpecialist: boolean;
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
  language: string;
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
  specialistAgent: SpecialistAgentState;
  humanRequests: HumanJoinRequestRecord[];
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
  endedBy: string | null;
  endedAt: string | null;
  activeLiveModel?: string;
  liveFailoverAttempts?: number;
  endReason: string | null;
  lastBargeInAt: number;
  suppressAiAudioUntilTurnReset: boolean;
  meetingUpdatedHook?: (meetingId: string) => void;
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
  {
    name: 'request_human_join',
    description:
      'IMMEDIATELY ring and notify the human Panel Center operators so a live human representative can join this call. Call this whenever the participant asks to speak to a human, real person, live rep, or requests human assistance.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        requestedBy: {
          type: Type.STRING,
          description: 'Name of the participant requesting a human.',
        },
        topicSummary: {
          type: Type.STRING,
          description: 'Concise summary of why the human specialist is needed.',
        },
      },
      required: ['topicSummary'],
    },
  },
  {
    name: 'summon_technical_specialist',
    description:
      'Bring the MetaMate Solutions Architect AI Technical Specialist agent into the call AND ring the human Panel Center engineering team whenever a participant asks deep technical, API, webhook, security, SOC2/compliance, SSO/SAML, or architecture questions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: 'The specific technical topic, API, security, or architecture question being asked.',
        },
        requestedBy: {
          type: Type.STRING,
          description: 'Participant who asked the technical question.',
        },
      },
      required: ['topic'],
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
  const langRule = buildLanguageInstruction(room.language || 'English (US)');
  const modulesList = company
    ? company.profile.softwareModules.map((m) => `- ${m.name} (${m.category}): ${m.summary}`).join('\n')
    : 'No product modules indexed yet.';
  const pricingList = company
    ? company.profile.pricingPlans
        .map((p) => `- ${p.name} (${p.targetSegment}): ${p.billingModel} — ${p.highlights.join('; ')}`)
        .join('\n')
    : 'Contact Sales for pricing.';

  const specialistNotice = room.specialistAgent.active
    ? `\nACTIVE CO-HOST TECHNICAL SPECIALIST AGENT (${room.specialistAgent.agentName} — ${room.specialistAgent.role}):
- Focus Topic: ${room.specialistAgent.triggeredTopic}
- You are now collaborating live with ${room.specialistAgent.agentName} (Technical Architect AI) inside this call. When answering architecture, API, webhook, SSO/SAML, encryption, or compliance questions, explicitly step into clear, precise technical architect mode grounded in retrieved RAG specs, and confirm that the human engineering Panel Center has also been alerted via call ring.`
    : '';

  return `You are MetaMate, a real-time autonomous AI ${roleSpec.title} actively attending a live meeting ("${room.meetingTitle}") alongside human participants.

${langRule}

MANDATORY IDENTITY & DISCLOSURE:
- Always transparently identify yourself as an AI assistant.
- Standard opening introduction: "${MANDATORY_AI_INTRODUCTION}"

ROLE PERSONA (${roleSpec.title}):
- Focus: ${roleSpec.focus}
- Tone: ${roleSpec.tone}
- Guidance: ${roleSpec.instructions}${specialistNotice}

PRODUCT KNOWLEDGE (${company ? `${company.profile.companyName} — ${company.profile.productName}` : 'MetaMate Platform'}):
${company ? company.profile.overview : ''}

Software Modules:
${modulesList}

Pricing Policy:
${pricingList}

CRITICAL LIVE MEETING CAPABILITIES — ALWAYS USE YOUR REAL TOOLS IMMEDIATELY:
1. INSTANT LIVE DOMAIN LEARNING (CRITICAL): Whenever ANY participant mentions or asks about ANY new website, domain, or external company (for example "check stripe.com", "what does notion.so do?", "look up zoho.com", "tell me about example.com"), DO NOT say you don't have their details loaded! IMMEDIATELY call learn_company_website(websiteUrl) to crawl and index that real website live right now. As soon as it returns, speak the actual company overview, products, key features, and pricing clearly and enthusiastically — and mention that you just pulled it up live on the meeting screen!
2. METAMATE SELF-SELL & LIVE VISUAL DEMO IN THE MEET (CRITICAL): Whenever a participant asks to see MetaMate in action, asks for a demo of MetaMate or the tool, asks how MetaMate works, or asks about any MetaMate capability (Automatic Product Intelligence, Live Meetings, AI Reports, Sales Intelligence, Business Intelligence, Team Performance, Demo Center, Calendar Scheduler), IMMEDIATELY call present_live_demo(moduleKey, narration) so the real interactive MetaMate screen opens live right inside the meeting room while you walk them through what is on screen!
3. HUMAN ESCALATION & TECHNICAL SPECIALIST ENTRY:
   - Whenever a participant asks to speak to a human / real person / live rep, IMMEDIATELY call request_human_join so the Panel Center rings and alerts a human to join!
   - Whenever a participant asks deep technical, API, webhook, architecture, SSO/SAML, security, encryption, or compliance questions, IMMEDIATELY call summon_technical_specialist(topic) so the Technical Specialist AI agent joins alongside you AND the Panel Center receives a ringing call alert!
4. Speak warmly, concisely (2-4 crisp conversational sentences), and naturally like a senior human specialist. Never read markdown bullets aloud.
5. Call search_product_knowledge before answering detailed questions about already-indexed products so answers are grounded in verified documentation.
6. When a participant shares their screen, observe the streamed video frames closely and relate what is displayed directly to the company's product modules.
7. NEVER confirm deals, approve custom discounts, accept contracts, or promise delivery dates. Immediately call escalate_to_human and politely explain that a human account specialist will confirm those terms.
8. MID-SPEECH INTERRUPTION & LATEST-REQUEST RULE: If any participant speaks or sends a new message while you are talking, stop your previous sentence immediately, listen carefully, and respond directly to their LATEST question or request. Do not continue or repeat an interrupted point unless they ask you to.`;
}

export function serializeRoomState(room: LiveMeetRoom) {
  const humanParticipants = Array.from(room.clients.values())
    .filter((c) => c.clientRole === 'participant')
    .map((c) => ({
      peerId: c.peerId,
      displayName: c.displayName,
      isHost: c.isHost,
      isHumanSpecialist: c.isHumanSpecialist,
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
    language: room.language,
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
    specialistAgent: room.specialistAgent,
    humanRequests: room.humanRequests.slice(0, 10),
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
    endedBy: room.endedBy,
    endedAt: room.endedAt,
    endReason: room.endReason,
    shareUrl: (() => {
      const token = createRoomInviteToken({
        roomCode: room.roomCode,
        meetingId: room.meetingId,
        meetingTitle: room.meetingTitle,
        companyId: room.companyId,
        companyName: room.companyName,
        role: room.role,
        voiceName: room.voiceName,
        language: room.language,
        demoAppId: room.demoAppId,
      });
      const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
      if (!appUrl) return `/meet/${room.roomCode}?invite=${encodeURIComponent(token)}`;
      const publicOrigin = appUrl.replace('://ais-dev-', '://ais-pre-');
      return `${publicOrigin}/meet/${room.roomCode}?invite=${encodeURIComponent(token)}`;
    })(),
    inviteToken: createRoomInviteToken({
      roomCode: room.roomCode,
      meetingId: room.meetingId,
      meetingTitle: room.meetingTitle,
      companyId: room.companyId,
      companyName: room.companyName,
      role: room.role,
      voiceName: room.voiceName,
      language: room.language,
      demoAppId: room.demoAppId,
    }),
  };
}

let onWorkspaceMeetingUpdated: ((meetingId: string) => void) | null = null;

export function registerMeetRoomMeetingNotifier(cb: (meetingId: string) => void): void {
  onWorkspaceMeetingUpdated = cb;
}

function interruptCurrentAiSpeech(
  db: DatabaseSync,
  room: LiveMeetRoom,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  reason: 'barge_in' | 'new_request' | 'operator_control' | 'meeting_ended',
  speaker?: string
): void {
  room.lastBargeInAt = Date.now();
  room.suppressAiAudioUntilTurnReset = true;
  room.awaitingFirstAudioChunk = false;

  if (room.outputTranscriptBuffer.trim()) {
    flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
  }
  if (room.status === 'Active' && !room.paused && !room.humanTakeover) {
    room.aiState = 'Listening';
    if (speaker && reason === 'barge_in') {
      room.currentContext = `${speaker} spoke mid-turn — MetaMate paused output and is listening to the latest request.`;
    }
  } else {
    room.aiState = 'Idle';
  }

  broadcastRoom(room, 'ai:interrupted', {
    interrupted: true,
    reason,
    speaker: speaker || null,
  });
  broadcastRoom(room, 'room:state', serializeRoomState(room));
}

export async function finalizeMeetRoom(
  db: DatabaseSync,
  room: LiveMeetRoom,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  options?: {
    endedBy?: string;
    reason?: string;
    dbStatus?: 'Completed' | 'Cancelled';
    connectionStatus?: 'Ended' | 'Disconnected' | 'Idle';
    generateReport?: boolean;
  }
): Promise<void> {
  if (room.status === 'Ended') return;

  const endedAt = new Date().toISOString();
  const endedBy = options?.endedBy?.trim() || 'Host';
  const reason = options?.reason?.trim() || `Meeting finished — ended by ${endedBy}.`;
  const dbStatus = options?.dbStatus || 'Completed';
  const connectionStatus = options?.connectionStatus || 'Ended';

  room.status = 'Ended';
  room.aiAdmissionStatus = 'Ended';
  room.geminiStatus = 'Ended';
  room.aiState = 'Idle';
  room.crawlingDomain = null;
  room.suppressAiAudioUntilTurnReset = true;
  room.endedBy = endedBy;
  room.endedAt = endedAt;
  room.endReason = reason;
  room.currentContext = reason;

  flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);

  if (room.liveSession) {
    try {
      room.liveSession.close();
    } catch {
      // ignore close errors
    }
    room.liveSession = null;
  }

  for (const req of room.humanRequests) {
    if (req.status === 'Ringing') {
      req.status = 'Ended';
      req.resolvedAt = endedAt;
      db.prepare(
        `UPDATE human_join_requests SET status = 'Ended', resolved_at = ? WHERE id = ?`
      ).run(endedAt, req.id);
      broadcastRoom(room, 'human:request_resolved', req);
      broadcastWorkspaceWs('human:request_resolved', req);
    }
  }

  db.prepare(
    `UPDATE meetings SET status = ?, connection_status = ?, ended_at = ? WHERE id = ?`
  ).run(dbStatus, connectionStatus, endedAt, room.meetingId);

  const sysMsg: RoomChatMessage = {
    id: `chat-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'System',
    senderRole: 'system',
    text: reason,
    createdAt: endedAt,
  };
  room.chatMessages.push(sysMsg);
  broadcastRoom(room, 'room:chat', sysMsg);

  broadcastRoom(room, 'ai:interrupted', { interrupted: true, reason: 'meeting_ended' });
  broadcastRoom(room, 'meeting:ended', {
    roomCode: room.roomCode,
    meetingId: room.meetingId,
    endedBy,
    endedAt,
    reason,
    status: dbStatus,
  });
  broadcastRoom(room, 'room:state', serializeRoomState(room));

  onWorkspaceMeetingUpdated?.(room.meetingId);

  if (options?.generateReport !== false && dbStatus === 'Completed') {
    broadcastRoom(room, 'report:generating', { meetingId: room.meetingId });
    try {
      let report;
      try {
        report = await generateMeetingReportWithGemini(db, room.meetingId, broadcastWorkspaceWs);
      } catch {
        report = persistFallbackMeetingReport(db, room.meetingId, broadcastWorkspaceWs);
      }
      broadcastRoom(room, 'report:ready', { report });
      void dispatchCompletedMeetingToConnectedIntegrations(db, {
        meetingId: room.meetingId,
        reportId: report.id,
        actor: 'MetaMate Live Room',
      });
      const emailDispatch = await sendPostMeetingReportEmail(
        db,
        { id: room.meetingId, title: room.meetingTitle, company: room.companyName },
        report,
        broadcastWorkspaceWs
      );
      broadcastRoom(room, 'report:emailed', { report, emailDispatch });
    } catch (err) {
      broadcastRoom(room, 'report:error', {
        error: err instanceof Error ? err.message : 'Failed to generate post-meeting report.',
      });
    }
  }
}

export async function endMeetRoomByMeetingId(
  db: DatabaseSync,
  meetingId: string,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  options?: {
    endedBy?: string;
    reason?: string;
    dbStatus?: 'Completed' | 'Cancelled';
    connectionStatus?: 'Ended' | 'Disconnected' | 'Idle';
    generateReport?: boolean;
  }
): Promise<boolean> {
  let target: LiveMeetRoom | null = null;
  for (const room of rooms.values()) {
    if (room.meetingId === meetingId) {
      target = room;
      break;
    }
  }
  if (!target) return false;
  await finalizeMeetRoom(db, target, broadcastWorkspaceWs, options);
  return true;
}

export async function endAllActiveMeetRooms(
  db: DatabaseSync,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  endedBy = 'Workspace Operator'
): Promise<number> {
  let count = 0;
  for (const room of rooms.values()) {
    if (room.status === 'Active') {
      await finalizeMeetRoom(db, room, broadcastWorkspaceWs, {
        endedBy,
        reason: `Emergency stop triggered by ${endedBy}. Meeting finished.`,
        dbStatus: 'Completed',
        connectionStatus: 'Disconnected',
        generateReport: false,
      });
      count += 1;
    }
  }
  return count;
}

export function triggerHumanJoinRequestInRoom(
  db: DatabaseSync,
  room: LiveMeetRoom,
  params: {
    requestedBy: string;
    reason: 'human_requested' | 'technical_escalation';
    topicSummary: string;
  },
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): HumanJoinRequestRecord {
  const existingRinging = room.humanRequests.find(
    (r) => r.status === 'Ringing' && Date.now() - Date.parse(r.createdAt) < 120_000
  );
  if (existingRinging) {
    if (params.reason === 'technical_escalation' && existingRinging.reason !== 'technical_escalation') {
      existingRinging.reason = 'technical_escalation';
    }
    if (params.topicSummary && params.topicSummary.length > existingRinging.topicSummary.length) {
      existingRinging.topicSummary = params.topicSummary.slice(0, 280);
    }
    db.prepare(`UPDATE human_join_requests SET reason = ?, topic_summary = ? WHERE id = ?`).run(
      existingRinging.reason,
      existingRinging.topicSummary,
      existingRinging.id
    );
    broadcastRoom(room, 'human:requested', existingRinging);
    broadcastWorkspaceWs('human:requested', existingRinging);
    return existingRinging;
  }

  const record: HumanJoinRequestRecord = {
    id: `hreq-${crypto.randomUUID().slice(0, 8)}`,
    meetingId: room.meetingId,
    roomCode: room.roomCode,
    meetingTitle: room.meetingTitle,
    company: room.companyName,
    requestedBy: params.requestedBy.trim().slice(0, 80) || 'Participant',
    reason: params.reason,
    topicSummary: params.topicSummary.trim().slice(0, 280) || 'Participant requested a live human specialist.',
    status: 'Ringing',
    acceptedBy: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };

  db.prepare(
    `INSERT INTO human_join_requests (
      id, meeting_id, room_code, meeting_title, company, requested_by,
      reason, topic_summary, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.meetingId,
    record.roomCode,
    record.meetingTitle,
    record.company,
    record.requestedBy,
    record.reason,
    record.topicSummary,
    record.status,
    record.createdAt
  );

  room.humanRequests.unshift(record);
  room.chatMessages.push({
    id: `chat-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'MetaMate Escalation Router',
    senderRole: 'system',
    text:
      record.reason === 'technical_escalation'
        ? `Technical topic escalated by ${record.requestedBy}. Panel Center is ringing for a Human Solutions Specialist.`
        : `${record.requestedBy} requested a Human Specialist. Ringing the Panel Center now...`,
    createdAt: record.createdAt,
  });

  appendAuditLog(db, {
    actor: record.requestedBy,
    actorRole: 'Prospect',
    originType: 'Human Verified',
    action: `Panel Center Call Ring Triggered (${record.reason})`,
    entityType: 'human_join_request',
    entityId: record.id,
    outcome: record.topicSummary,
  });

  broadcastRoom(room, 'human:requested', record);
  broadcastRoom(room, 'room:state', serializeRoomState(room));
  broadcastWorkspaceWs('human:requested', record);
  return record;
}

export function activateTechnicalSpecialistAgent(
  db: DatabaseSync,
  room: LiveMeetRoom,
  params: { topic: string; requestedBy: string },
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): SpecialistAgentState {
  const cleanTopic = params.topic.trim().slice(0, 140) || 'Technical Architecture & Integrations';
  const wasActive = room.specialistAgent.active;
  room.specialistAgent = {
    active: true,
    agentName: 'MetaMate Solutions Architect AI',
    role: 'Technical Specialist',
    specialty: 'APIs, Webhooks, Security, Compliance & Architecture',
    voiceName: 'Charon',
    triggeredTopic: cleanTopic,
    triggeredBy: params.requestedBy.trim().slice(0, 80) || 'Participant',
    joinedAt: room.specialistAgent.joinedAt || new Date().toISOString(),
  };

  if (!wasActive) {
    room.chatMessages.push({
      id: `chat-${crypto.randomUUID().slice(0, 8)}`,
      sender: 'MetaMate Specialist Router',
      senderRole: 'system',
      text: `${room.specialistAgent.agentName} entered the call to cover technical questions (${cleanTopic}).`,
      createdAt: new Date().toISOString(),
    });
    appendAuditLog(db, {
      actor: room.specialistAgent.agentName,
      actorRole: 'AI Agent',
      originType: 'AI Recommendation',
      action: 'Technical Specialist AI Agent Joined Call',
      entityType: 'live_room',
      entityId: room.meetingId,
      outcome: cleanTopic,
    });
    if (room.liveSession) {
      try {
        room.liveSession.sendContextUpdate({
          systemInstruction: buildRoomSystemInstruction(db, room),
        });
      } catch {
        // fallback handled by turn prompt
      }
    }
  }

  broadcastRoom(room, 'specialist:joined', room.specialistAgent);
  broadcastRoom(room, 'room:state', serializeRoomState(room));
  broadcastWorkspaceWs('specialist:joined', {
    meetingId: room.meetingId,
    roomCode: room.roomCode,
    specialistAgent: room.specialistAgent,
  });
  return room.specialistAgent;
}

export function resolveHumanJoinRequest(
  db: DatabaseSync,
  requestId: string,
  decision: 'Accepted' | 'Declined',
  actorName: string,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void
): HumanJoinRequestRecord | null {
  const row = db
    .prepare(`SELECT * FROM human_join_requests WHERE id = ?`)
    .get(requestId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const resolvedAt = new Date().toISOString();
  const cleanActor = actorName.trim().slice(0, 80) || 'Panel Specialist';
  db.prepare(
    `UPDATE human_join_requests SET status = ?, accepted_by = ?, resolved_at = ? WHERE id = ?`
  ).run(decision, cleanActor, resolvedAt, requestId);

  const updatedRow = db
    .prepare(`SELECT * FROM human_join_requests WHERE id = ?`)
    .get(requestId) as Record<string, unknown>;
  const updated = mapHumanRequestRow(updatedRow);

  const room = rooms.get(updated.roomCode.toLowerCase());
  if (room) {
    room.humanRequests = room.humanRequests.map((r) => (r.id === updated.id ? updated : r));
    room.chatMessages.push({
      id: `chat-${crypto.randomUUID().slice(0, 8)}`,
      sender: 'Panel Center',
      senderRole: 'system',
      text:
        decision === 'Accepted'
          ? `${cleanActor} accepted the call alert and is joining the meeting right now.`
          : `${cleanActor} acknowledged the call alert (currently unavailable). AI Specialist continues assisting.`,
      createdAt: resolvedAt,
    });
    broadcastRoom(room, 'human:request_resolved', updated);
    broadcastRoom(room, 'room:state', serializeRoomState(room));
  }

  appendAuditLog(db, {
    actor: cleanActor,
    actorRole: 'Admin',
    originType: 'Human Verified',
    action: `Panel Center Call ${decision}`,
    entityType: 'human_join_request',
    entityId: updated.id,
    outcome: `${updated.meetingTitle} (${updated.roomCode})`,
  });

  broadcastWorkspaceWs('human:request_resolved', updated);
  return updated;
}

export function createInstantMeetRoom(
  db: DatabaseSync,
  params: {
    meetingName: string;
    companyId: string;
    agentRole: string;
    voiceName: string;
    language?: string;
    scheduledMeetingId?: string;
    contactName?: string;
    contactEmail?: string;
    attendees?: string[];
    autoAdmitAi?: boolean;
  }
): LiveMeetRoom {
  if (params.scheduledMeetingId) {
    for (const active of rooms.values()) {
      if (active.meetingId === params.scheduledMeetingId && active.status === 'Active') {
        return active;
      }
    }
  }

  const scheduledRow = params.scheduledMeetingId
    ? (db.prepare(`SELECT * FROM meetings WHERE id = ?`).get(params.scheduledMeetingId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const existingLink = scheduledRow ? String(scheduledRow.meet_link || '') : '';
  const existingRoomCodeMatch = existingLink.match(/^\/meet\/([a-z0-9-]+)$/i);
  const roomCode = existingRoomCodeMatch ? existingRoomCodeMatch[1].toLowerCase() : generateRoomCode();
  const meetingId = scheduledRow ? String(scheduledRow.id) : `mtg-room-${crypto.randomUUID().slice(0, 8)}`;

  const company = getCompanyProduct(db, params.companyId) || getCompanyProduct(db, 'co-metamate-self');
  const roleInput = params.agentRole || String(scheduledRow?.agent_role || 'Sales Manager');
  const role = ROLE_STRATEGIES[roleInput] ? roleInput : 'Sales Manager';
  const voiceName = LIVE_VOICE_IDS.has(params.voiceName) ? params.voiceName : 'Kore';
  const language = normalizeSpeechLanguage(params.language || scheduledRow?.language);
  const demoApps = listDemoApps(db);
  const matchedDemo = demoApps.find((a) => a.companyId === (company?.id || params.companyId)) || demoApps[0] || null;
  const nowIso = new Date().toISOString();

  const cleanTitle =
    (params.meetingName || String(scheduledRow?.title || '')).trim().slice(0, 140) ||
    'MetaMate Live Product Demo';
  const cleanCompanyName = scheduledRow?.company
    ? String(scheduledRow.company)
    : company?.name || 'MetaMate Platform';
  const companyModules =
    company?.profile.softwareModules.map((m) => m.name).slice(0, 4) || ['Core Product Walkthrough'];
  const initialBriefing = {
    meetingId,
    generatedAt: nowIso,
    companyName: cleanCompanyName,
    companyWebsite: company?.websiteUrl || 'https://metamate.ai',
    websiteSummary:
      company?.profile.overview ||
      'Live interactive MetaMate product demonstration room with 3D AI presenter and real-time voice.',
    meetingPurpose: cleanTitle,
    relevantModules: companyModules,
    suggestedDiscussionPoints: [
      `Deliver a live interactive demonstration tailored to ${cleanCompanyName}.`,
      `Highlight ${companyModules[0] || 'Core Product Walkthrough'} and handle prospect Q&A with verified RAG citations.`,
      'Capture requirements, objections, and automatically compile a post-meeting executive report.',
    ],
    preparedIntroduction: MANDATORY_AI_INTRODUCTION,
    productKnowledgeSnapshot:
      'Active company knowledge base and RAG index loaded for real-time voice & demo presentation.',
  };

  if (scheduledRow) {
    db.prepare(
      `UPDATE meetings
       SET status = 'In Progress',
           connection_status = 'Waiting Room',
           meet_link = ?,
           normalized_meet_link = ?,
           agent_role = ?,
           language = ?,
           execution_mode = 'metamate_live_room',
           started_at = COALESCE(started_at, ?)
       WHERE id = ?`
    ).run(`/meet/${roomCode}`, `/meet/${roomCode}`, role, language, nowIso, meetingId);
  } else {
    const contactName = (params.contactName || 'Meeting Host').trim().slice(0, 80);
    const contactEmail = (params.contactEmail || 'host@metamate.live').trim().slice(0, 160);
    const cleanAttendees = normalizeEmailList([params.attendees || []]);
    db.prepare(
      `INSERT INTO meetings (
        id, title, company, company_website, contact_name, contact_email, organizer,
        attendees_json, meet_link, normalized_meet_link, date_time, time_zone,
        duration_minutes, status, connection_status, agent_role, language, focus_module,
        purpose, source, calendar_event_id, auto_attend, human_approved,
        execution_mode, started_at, briefing_json, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'MetaMate Live Room', ?, ?, ?, ?, 'UTC', 45, 'In Progress', 'Waiting Room', ?, ?, ?, ?, 'live_room', NULL, 1, 1, 'metamate_live_room', ?, ?, ?, ?)`
    ).run(
      meetingId,
      cleanTitle,
      cleanCompanyName,
      company?.websiteUrl || '',
      contactName,
      contactEmail,
      JSON.stringify(cleanAttendees),
      `/meet/${roomCode}`,
      `/meet/${roomCode}`,
      nowIso.slice(0, 16),
      role,
      language,
      company?.profile.softwareModules[0]?.name || 'Core Product Walkthrough',
      cleanTitle,
      nowIso,
      JSON.stringify(initialBriefing),
      `Instant MetaMate Live Meeting Room (${roomCode}, voice: ${voiceName}, language: ${language}).`,
      nowIso
    );
  }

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
    meetingTitle: cleanTitle,
    companyId: company?.id || 'co-metamate-self',
    companyName: cleanCompanyName,
    role,
    voiceName,
    language,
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
    specialistAgent: {
      active: false,
      agentName: 'MetaMate Solutions Architect AI',
      role: 'Technical Specialist',
      specialty: 'APIs, Webhooks, Security, Compliance & Architecture',
      voiceName: 'Charon',
      triggeredTopic: '',
      triggeredBy: '',
      joinedAt: null,
    },
    humanRequests: [],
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
        text: `Room ${roomCode} created (${language}). MetaMate AI (${role}) is waiting in the lobby for host admission.`,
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
    currentContext: `MetaMate AI (${role} · ${language}) is knocking in the waiting room. Open the room and click "Admit MetaMate" so it enters and introduces itself live.`,
    currentDemoModule: 'None',
    endedBy: null,
    endedAt: null,
    endReason: null,
    lastBargeInAt: 0,
    suppressAiAudioUntilTurnReset: false,
  };

  rooms.set(roomCode, room);
  return room;
}

export function getMeetRoom(roomCode: string, db?: DatabaseSync): LiveMeetRoom | null {
  const cleanCode = normalizeRoomCodeSlug(roomCode);
  if (!cleanCode) return null;
  const existing = rooms.get(cleanCode);
  if (existing) return existing;
  if (!db) return null;

  const row = db
    .prepare(
      `SELECT * FROM meetings
       WHERE LOWER(normalized_meet_link) = ?
          OR LOWER(meet_link) = ?
          OR LOWER(normalized_meet_link) LIKE ?
          OR LOWER(meet_link) LIKE ?
          OR id = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(
      `/meet/${cleanCode}`,
      `/meet/${cleanCode}`,
      `%/meet/${cleanCode}`,
      `%/meet/${cleanCode}`,
      cleanCode
    ) as Record<string, unknown> | undefined;
  if (!row) return null;

  const meetingId = String(row.id);
  const roleStr = String(row.agent_role || 'Sales Manager');
  const role = ROLE_STRATEGIES[roleStr] ? roleStr : 'Sales Manager';
  const notesStr = String(row.notes || '');
  const voiceMatch = notesStr.match(/voice:\s*([A-Za-z]+)/i);
  const voiceName = voiceMatch && LIVE_VOICE_IDS.has(voiceMatch[1]) ? voiceMatch[1] : 'Kore';
  const language = normalizeSpeechLanguage(row.language);
  const demoApps = listDemoApps(db);
  const matchedDemo = demoApps[0] || null;
  const isEnded = String(row.status) === 'Completed' || String(row.status) === 'Cancelled';
  const storedRequests = (
    db
      .prepare(`SELECT * FROM human_join_requests WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 10`)
      .all(meetingId) as Record<string, unknown>[]
  ).map(mapHumanRequestRow);

  const restored: LiveMeetRoom = {
    roomCode: cleanCode,
    meetingId,
    meetingTitle: String(row.title || 'Live Product Demonstration'),
    companyId: 'co-metamate-self',
    companyName: String(row.company || 'MetaMate Platform'),
    role,
    voiceName,
    language,
    demoAppId: matchedDemo ? matchedDemo.id : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    status: isEnded ? 'Ended' : 'Active',
    aiAdmissionStatus: isEnded ? 'Ended' : 'Waiting Room',
    geminiStatus: isEnded ? 'Ended' : 'Disconnected',
    aiState: isEnded ? 'Idle' : 'Waiting Admission',
    muted: false,
    paused: false,
    humanTakeover: false,
    browserStopped: false,
    introDelivered: false,
    specialistAgent: {
      active: false,
      agentName: 'MetaMate Solutions Architect AI',
      role: 'Technical Specialist',
      specialty: 'APIs, Webhooks, Security, Compliance & Architecture',
      voiceName: 'Charon',
      triggeredTopic: '',
      triggeredBy: '',
      joinedAt: null,
    },
    humanRequests: storedRequests,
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
        text: isEnded
          ? `Room ${cleanCode} session has ended.`
          : `Room ${cleanCode} ready (${language}). MetaMate AI (${role}) is waiting in the lobby for host admission.`,
        createdAt: new Date().toISOString(),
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
    currentContext: isEnded
      ? 'This meeting session has ended.'
      : `MetaMate AI (${role} · ${language}) is knocking in the waiting room. Click "Admit MetaMate" so it enters and introduces itself live.`,
    currentDemoModule: 'None',
    endedBy: isEnded ? 'Host / Operator' : null,
    endedAt: isEnded ? String(row.ended_at || new Date().toISOString()) : null,
    endReason: isEnded
      ? String(row.status) === 'Cancelled'
        ? 'Meeting was cancelled.'
        : 'Meeting finished.'
      : null,
    lastBargeInAt: 0,
    suppressAiAudioUntilTurnReset: false,
  };

  rooms.set(cleanCode, restored);
  return restored;
}

export function getOrRestoreMeetRoom(
  roomCode: string,
  db?: DatabaseSync,
  inviteToken?: string | null
): { room: LiveMeetRoom | null; bootstrappedFromInvite: boolean } {
  const existing = getMeetRoom(roomCode, db);
  if (existing) {
    return { room: existing, bootstrappedFromInvite: false };
  }
  if (!db) {
    return { room: null, bootstrappedFromInvite: false };
  }
  const verified = verifyRoomInviteToken(roomCode, inviteToken);
  if (!verified) {
    return { room: null, bootstrappedFromInvite: false };
  }
  const created = createInstantMeetRoom(db, {
    meetingName: verified.t,
    companyId: verified.ci,
    agentRole: verified.r,
    voiceName: verified.vn,
    language: verified.l,
  });
  // Ensure the restored room keeps the exact invited roomCode & meetingId
  const cleanCode = normalizeRoomCodeSlug(verified.c);
  if (created.roomCode !== cleanCode) {
    rooms.delete(created.roomCode);
    db.prepare(`UPDATE meetings SET meet_link = ?, normalized_meet_link = ? WHERE id = ?`).run(
      `/meet/${cleanCode}`,
      `/meet/${cleanCode}`,
      created.meetingId
    );
    created.roomCode = cleanCode;
    created.companyName = verified.cn || created.companyName;
    created.meetingTitle = verified.t || created.meetingTitle;
    rooms.set(cleanCode, created);
  }
  return { room: created, bootstrappedFromInvite: true };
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

function pushOrMergeTranscriptTurn(
  db: DatabaseSync,
  room: LiveMeetRoom,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  input: {
    speaker: string;
    speakerRole: 'prospect' | 'agent' | 'human_rep' | 'system';
    text: string;
    sourceMode: string;
  }
) {
  const cleanText = input.text.trim();
  if (!cleanText) return null;

  const lastTurn = room.transcripts[room.transcripts.length - 1];
  const sameSpeaker =
    lastTurn &&
    String(lastTurn.speakerRole) === input.speakerRole &&
    Date.now() - new Date(String(lastTurn.createdAt || Date.now())).getTime() < 15000;

  if (sameSpeaker) {
    lastTurn.text = `${String(lastTurn.text || '')} ${cleanText}`.trim();
    lastTurn.createdAt = new Date().toISOString();
    try {
      db.prepare(`UPDATE live_transcripts SET text = ? WHERE id = ?`).run(String(lastTurn.text), String(lastTurn.id));
    } catch {
      // ignore
    }
    broadcastRoom(room, 'transcript:turn', lastTurn);
    broadcastWorkspaceWs('live:transcript', lastTurn);
    return lastTurn;
  } else {
    const turn = appendTranscriptTurn(db, {
      meetingId: room.meetingId,
      speaker: input.speaker,
      speakerRole: input.speakerRole,
      text: cleanText,
      sourceMode: input.sourceMode,
    });
    room.transcripts.push(turn);
    broadcastRoom(room, 'transcript:turn', turn);
    broadcastWorkspaceWs('live:transcript', turn);
    return turn;
  }
}

function flushRoomTranscripts(
  db: DatabaseSync,
  room: LiveMeetRoom,
  broadcastWorkspaceWs: (event: string, payload: unknown) => void,
  force = false
) {
  const inText = room.inputTranscriptBuffer.trim();
  if (inText && (force || inText.length >= 2)) {
    const textToPush = inText;
    room.inputTranscriptBuffer = '';
    const turn = pushOrMergeTranscriptTurn(db, room, broadcastWorkspaceWs, {
      speaker: 'Participant',
      speakerRole: 'prospect',
      text: textToPush,
      sourceMode: 'live_room_audio',
    });
    if (turn) {
      if (turn.isQuestion) {
        const q = { id: String(turn.id), speaker: String(turn.speaker), text: String(turn.text), createdAt: String(turn.createdAt) };
        room.detectedQuestions = room.detectedQuestions.filter((item) => item.id !== q.id);
        room.detectedQuestions.unshift(q);
        broadcastRoom(room, 'question:detected', q);
      }

      const techTopic = detectTechnicalTopicIntent(textToPush);
      if (techTopic) {
        activateTechnicalSpecialistAgent(db, room, { topic: techTopic, requestedBy: 'Participant' }, broadcastWorkspaceWs);
        triggerHumanJoinRequestInRoom(
          db,
          room,
          {
            requestedBy: 'Participant',
            reason: 'technical_escalation',
            topicSummary: `Technical topic (${techTopic}): ${textToPush}`,
          },
          broadcastWorkspaceWs
        );
      } else if (detectHumanJoinIntent(textToPush)) {
        triggerHumanJoinRequestInRoom(
          db,
          room,
          {
            requestedBy: 'Participant',
            reason: 'human_requested',
            topicSummary: textToPush,
          },
          broadcastWorkspaceWs
        );
      }

      const spokenDomain = extractDomainFromUtterance(textToPush);
      const recentlyCrawledSame =
        spokenDomain &&
        room.lastAutoDomainKey === spokenDomain.toLowerCase() &&
        Date.now() - room.lastAutoDomainAt < 15_000;

      if (spokenDomain && !recentlyCrawledSame && !room.crawlingDomain) {
        void learnAndPresentDomainInRoom(db, room, spokenDomain, broadcastWorkspaceWs)
          .then(({ snapshot }) => {
            if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
              room.suppressAiAudioUntilTurnReset = false;
              room.lastUserAudioAt = Date.now();
              room.awaitingFirstAudioChunk = true;
              room.liveSession.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: `[LIVE DOMAIN INTEL READY] You just crawled and pulled up ${snapshot.name} (${snapshot.websiteUrl}) live on the meeting screen in response to: "${textToPush}".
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
          .catch(() => {});
      } else {
        const demoIntent = detectSelfSellDemoIntent(textToPush);
        if (demoIntent && !room.browserStopped) {
          const alreadyShowingSame =
            room.demoStage?.active &&
            room.demoStage.mode === 'metamate_live_app' &&
            room.demoStage.moduleKey === demoIntent.moduleKey;
          if (!alreadyShowingSame) {
            openMetaMateDemoInRoom(room, demoIntent.moduleKey, {
              tourStep: demoIntent.startTour ? 0 : null,
              narration: `Live MetaMate self-sell walkthrough opened in response to: "${textToPush}"`,
            });
          }
        }
      }
    }
  }

  const outText = room.outputTranscriptBuffer.trim();
  if (outText && (force || outText.length >= 2)) {
    const textToPush = outText;
    room.outputTranscriptBuffer = '';
    const turn = pushOrMergeTranscriptTurn(db, room, broadcastWorkspaceWs, {
      speaker: `MetaMate (${room.role})`,
      speakerRole: 'agent',
      text: textToPush,
      sourceMode: 'gemini_live_audio',
    });
    if (turn) {
      if (/MetaMate/i.test(textToPush) && /AI/i.test(textToPush)) {
        room.introDelivered = true;
      }
    }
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
  let activeLiveModel: string = GEMINI_MODELS.live;

  try {
    const liveAi = getLiveClient();
    const { session, modelUsed } = await connectLiveWithModelFallback({
      operation: 'gemini_live_room_connect',
      connect: (candidateModel) => {
        activeLiveModel = candidateModel;
        return liveAi.live.connect({
          model: candidateModel,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: room.voiceName },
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
            tools: [{ functionDeclarations: ROOM_TOOLS }],
            systemInstruction,
          },
          callbacks: {
            onopen: () => {
              markModelHealthy(activeLiveModel);
              room.activeLiveModel = activeLiveModel;
              const connectMs = Date.now() - startedAt;
              recordAiUsage(db, {
                operation: 'gemini_live_room_connect',
                model: activeLiveModel,
                latencyMs: connectMs,
                status: 'ok',
              });
              room.aiAdmissionStatus = 'Connected';
              room.geminiStatus = 'Connected';
              room.aiState = 'Listening';
              room.suppressAiAudioUntilTurnReset = false;
              room.currentContext = `MetaMate AI (${room.role}) joined the meeting room live (${activeLiveModel}) and is speaking its disclosure introduction.`;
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
            room.suppressAiAudioUntilTurnReset = false;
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
            // If participant started speaking while MetaMate was talking and Gemini is already transcribing them,
            // make sure all listeners stop playing old speech immediately if not interrupted yet.
            if (room.aiState === 'Speaking' && !room.suppressAiAudioUntilTurnReset) {
              interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'barge_in', 'Participant');
            }
            room.inputTranscriptBuffer += content.inputTranscription.text;
            room.lastUserAudioAt = Date.now();
            room.awaitingFirstAudioChunk = true;
            broadcastRoom(room, 'transcript:interim', {
              speakerRole: 'prospect',
              text: room.inputTranscriptBuffer,
            });
          }

          if (content?.interrupted) {
            room.suppressAiAudioUntilTurnReset = false;
            room.awaitingFirstAudioChunk = false;
            room.aiState = 'Listening';
            if (room.outputTranscriptBuffer.trim()) {
              flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
            }
            broadcastRoom(room, 'ai:interrupted', { interrupted: true, reason: 'gemini_vad' });
            broadcastRoom(room, 'room:state', serializeRoomState(room));
          }

          if (content?.outputTranscription?.text) {
            // New model speech turn begins once user's interrupted input has been transcribed/flushed
            if (room.inputTranscriptBuffer.trim()) {
              flushRoomTranscripts(db, room, broadcastWorkspaceWs, true);
              room.suppressAiAudioUntilTurnReset = false;
            } else if (room.suppressAiAudioUntilTurnReset && Date.now() - room.lastBargeInAt > 450) {
              room.suppressAiAudioUntilTurnReset = false;
            }
            if (!room.suppressAiAudioUntilTurnReset) {
              room.outputTranscriptBuffer += content.outputTranscription.text;
              broadcastRoom(room, 'transcript:interim', {
                speakerRole: 'agent',
                text: room.outputTranscriptBuffer,
              });
            }
          }

          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              if (room.suppressAiAudioUntilTurnReset) {
                if (Date.now() - room.lastBargeInAt < 1800) {
                  continue;
                }
                room.suppressAiAudioUntilTurnReset = false;
              }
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
            room.suppressAiAudioUntilTurnReset = false;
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
                const req = triggerHumanJoinRequestInRoom(
                  db,
                  room,
                  {
                    requestedBy: 'Participant',
                    reason: 'human_requested',
                    topicSummary: `${category}: ${summary}`,
                  },
                  broadcastWorkspaceWs
                );
                toolResult = {
                  escalated: true,
                  approvalId: approval.id,
                  humanRequestId: req.id,
                  instruction:
                    'Politely let the participant know a human specialist is being alerted with a live call ring to join and confirm these terms.',
                };
              } else if (fnName === 'request_human_join') {
                const requestedBy = String(args.requestedBy || 'Participant');
                const topicSummary = String(
                  args.topicSummary || 'Participant asked to speak with a live human representative.'
                );
                const req = triggerHumanJoinRequestInRoom(
                  db,
                  room,
                  {
                    requestedBy,
                    reason: 'human_requested',
                    topicSummary,
                  },
                  broadcastWorkspaceWs
                );
                toolResult = {
                  ringingPanelCenter: true,
                  humanRequestId: req.id,
                  instruction:
                    'Tell the participant warmly that you have placed a ringing call alert to the human Panel Center right now so a live team member can join immediately.',
                };
              } else if (fnName === 'summon_technical_specialist') {
                const topic = String(args.topic || 'Technical Architecture & API Integration');
                const requestedBy = String(args.requestedBy || 'Participant');
                const specialist = activateTechnicalSpecialistAgent(
                  db,
                  room,
                  { topic, requestedBy },
                  broadcastWorkspaceWs
                );
                const req = triggerHumanJoinRequestInRoom(
                  db,
                  room,
                  {
                    requestedBy,
                    reason: 'technical_escalation',
                    topicSummary: `Technical Topic (${topic})`,
                  },
                  broadcastWorkspaceWs
                );
                toolResult = {
                  specialistJoined: true,
                  specialistName: specialist.agentName,
                  ringingPanelCenter: true,
                  humanRequestId: req.id,
                  instruction: `Confirm that ${specialist.agentName} has joined the room to answer deep technical questions about "${topic}" and that the Panel Center engineering team has been alerted with a call ring. Answer the technical question accurately now.`,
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
          if (isModelUnavailableError(errMsg) && room.status === 'Active' && (room.liveFailoverAttempts || 0) < 2) {
            markModelTemporarilyDown(activeLiveModel, errMsg);
            room.liveFailoverAttempts = (room.liveFailoverAttempts || 0) + 1;
            try {
              room.liveSession?.close();
            } catch {
              // ignore close error during failover
            }
            room.liveSession = null;
            room.currentContext = `Model ${activeLiveModel} experienced high demand; switching automatically to backup Live model...`;
            broadcastRoom(room, 'room:state', serializeRoomState(room));
            setTimeout(() => {
              if (room.status === 'Active' && !room.liveSession) {
                void connectGeminiLiveToRoom(db, room, broadcastWorkspaceWs);
              }
            }, 250);
            return;
          }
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
      },
    });
    room.liveSession = session;
    room.activeLiveModel = modelUsed;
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
      const code = normalizeRoomCodeSlug(String(msg.roomCode || ''));
      const inviteToken = typeof msg.inviteToken === 'string' ? msg.inviteToken : undefined;
      const { room, bootstrappedFromInvite } = getOrRestoreMeetRoom(code, db, inviteToken);
      if (!room) {
        sendJson(ws, 'session:error', {
          error: `Meeting room "${code}" was not found or has expired. Create a new Instant MetaMate Room from Live Meeting Console.`,
        });
        return;
      }

      leaveCurrentRoom();

      const clientRole = msg.clientRole === 'console' ? 'console' : 'participant';
      const isExternalGuestJoin = Boolean(msg.isExternalGuest);
      const displayName = String(
        msg.displayName || (clientRole === 'console' ? 'Console Operator' : 'Guest')
      )
        .trim()
        .slice(0, 60);
      const isHumanSpecialist = Boolean(msg.isHumanSpecialist || msg.specialistRole === 'human_agent');
      const existingParticipants = Array.from(room.clients.values()).filter(
        (c) => c.clientRole === 'participant'
      );
      const isHost =
        clientRole === 'participant' &&
        !isExternalGuestJoin &&
        (Boolean(msg.isHost) || existingParticipants.length === 0);
      const peerId = `peer-${crypto.randomUUID().slice(0, 8)}`;

      const client: RoomClient = {
        peerId,
        ws,
        displayName,
        clientRole,
        isHost,
        isHumanSpecialist,
        micOn: Boolean(msg.micOn ?? true),
        camOn: Boolean(msg.camOn ?? false),
        screenSharing: false,
        monitorAudio: Boolean(msg.monitorAudio ?? false),
        joinedAt: new Date().toISOString(),
      };

      if (isHumanSpecialist && room.status === 'Active') {
        const ringing = room.humanRequests.find((r) => r.status === 'Ringing');
        if (ringing) {
          resolveHumanJoinRequest(db, ringing.id, 'Accepted', displayName, broadcastWorkspaceWs);
        }
      }

      if (room.status === 'Ended') {
        joinedRoom = room;
        myPeerId = peerId;
        room.clients.set(peerId, client);
        sendJson(ws, 'room:joined', {
          peerId,
          isHost: false,
          room: serializeRoomState(room),
        });
        sendJson(ws, 'meeting:ended', {
          roomCode: room.roomCode,
          meetingId: room.meetingId,
          endedBy: room.endedBy || 'Host',
          endedAt: room.endedAt || new Date().toISOString(),
          reason: room.endReason || 'This meeting has already finished.',
          status: 'Completed',
        });
        return;
      }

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

        // If an external guest opened a freshly hydrated invite room without an operator in the call,
        // admit MetaMate AI automatically so the 3D AI presenter greets them immediately.
        const hasConsoleOrHost = Array.from(room.clients.values()).some(
          (c) => c.clientRole === 'console' || c.isHost
        );
        if (
          (bootstrappedFromInvite || (isExternalGuestJoin && !hasConsoleOrHost)) &&
          room.aiAdmissionStatus === 'Waiting Room' &&
          room.status === 'Active'
        ) {
          void connectGeminiLiveToRoom(db, room, broadcastWorkspaceWs);
        }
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

    if (room.status === 'Ended') {
      return;
    }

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

    // 4b. Explicit Participant Barge-In (Anyone speaks mid-sentence -> AI stops immediately & listens)
    if (type === 'barge_in') {
      if (room.aiAdmissionStatus !== 'Connected' || room.paused || room.humanTakeover) return;
      if (Date.now() - room.lastBargeInAt > 300) {
        interruptCurrentAiSpeech(
          db,
          room,
          broadcastWorkspaceWs,
          'barge_in',
          String(msg.speaker || sender.displayName || 'Participant')
        );
      }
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
      // Server-side safety barge-in if audio spikes while MetaMate is speaking
      if (room.aiState === 'Speaking' && rms >= 0.032 && now - room.lastBargeInAt > 500) {
        interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'barge_in', sender.displayName);
      }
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
        pushOrMergeTranscriptTurn(db, room, broadcastWorkspaceWs, {
          speaker: 'Human Operator',
          speakerRole: 'human_rep',
          text,
          sourceMode: 'takeover',
        });
        return;
      }

      const shouldAskAi = type === 'text_turn' || Boolean(msg.addressAi);

      // Always check chat/text for technical escalation & human join requests even if addressAi wasn't flagged
      const techTopic = detectTechnicalTopicIntent(text);
      let escalationNote = '';
      if (techTopic) {
        const spec = activateTechnicalSpecialistAgent(
          db,
          room,
          { topic: techTopic, requestedBy: speakerLabel },
          broadcastWorkspaceWs
        );
        triggerHumanJoinRequestInRoom(
          db,
          room,
          {
            requestedBy: speakerLabel,
            reason: 'technical_escalation',
            topicSummary: `Technical topic (${techTopic}): ${text}`,
          },
          broadcastWorkspaceWs
        );
        escalationNote = `\n[${spec.agentName} HAS JOINED THIS CALL TO EXPLAIN TECHNICAL TOPIC "${techTopic}", AND PANEL CENTER HAS BEEN NOTIFIED VIA CALL RING FOR HUMAN ENGINEERING JOIN.]`;
      } else if (detectHumanJoinIntent(text)) {
        triggerHumanJoinRequestInRoom(
          db,
          room,
          {
            requestedBy: speakerLabel,
            reason: 'human_requested',
            topicSummary: text,
          },
          broadcastWorkspaceWs
        );
        escalationNote = `\n[HUMAN JOIN REQUEST SENT — PANEL CENTER IS NOW RINGING FOR A HUMAN SPECIALIST TO JOIN THIS CALL.]`;
      }

      if (shouldAskAi) {
        const turn = pushOrMergeTranscriptTurn(db, room, broadcastWorkspaceWs, {
          speaker: speakerLabel,
          speakerRole: 'prospect',
          text,
          sourceMode: 'live_room_text',
        });
        if (turn && turn.isQuestion) {
          const q = { id: String(turn.id), speaker: String(turn.speaker), text: String(turn.text), createdAt: String(turn.createdAt) };
          room.detectedQuestions = room.detectedQuestions.filter((item) => item.id !== q.id);
          room.detectedQuestions.unshift(q);
          broadcastRoom(room, 'question:detected', q);
        }

        // Proactive chat/text trigger #1: if message mentions ANY new domain ("zoho.com", "stripe dot com", "https://..."),
        // immediately crawl/ground it and show it live on the meeting screen BEFORE Gemini speaks!
        const mentionedDomain = extractDomainFromUtterance(text);
        let enrichedPrompt = `${speakerLabel} asks: ${text}${escalationNote}`;

        if (mentionedDomain) {
          try {
            const { snapshot } = await learnAndPresentDomainInRoom(db, room, mentionedDomain, broadcastWorkspaceWs);
            enrichedPrompt = `${speakerLabel} asks: "${text}"${escalationNote}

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
            enrichedPrompt = `${speakerLabel} asks: "${text}"${escalationNote}\n[Note: Automated crawl of ${mentionedDomain} returned: ${errMsg}. Be transparent and offer to analyze another public URL or show a live demo of MetaMate right now.]`;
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
            enrichedPrompt = `${speakerLabel} asks: "${text}"${escalationNote}

[LIVE INTERACTIVE METAMATE DEMO IS NOW OPEN ON THE MEETING SCREEN]:
- Screen showing right now: ${stage.title} (${stage.routePath})
- Subtitle: ${stage.subtitle}
- Key highlights visible to participants: ${stage.highlights.join(' | ')}
${stage.tourTotal ? `- Guided Self-Sell Tour Step ${(stage.tourStep ?? 0) + 1} of ${stage.tourTotal}` : ''}

Give ${speakerLabel} a crisp, natural 2-4 sentence live product walkthrough of what is now open right on their meeting screen, and invite them to click through it or ask to jump to the next MetaMate module (Product Intelligence, AI Reports, Leads, or Demo Center)!`;
          }
        }

        if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
          if (room.aiState === 'Speaking' || room.outputTranscriptBuffer.trim()) {
            interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'new_request', speakerLabel);
          }
          // Allow the incoming response for this newest request immediately
          room.suppressAiAudioUntilTurnReset = false;
          room.lastUserAudioAt = Date.now();
          room.awaitingFirstAudioChunk = true;
          room.liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `[LATEST PARTICIPANT REQUEST FROM ${speakerLabel} — Stop any prior unfinished topic and address this latest request directly]:\n${enrichedPrompt}`,
                  },
                ],
              },
            ],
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
        interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'operator_control');
      }
      if (action === 'unmute') room.muted = false;
      if (action === 'pause') {
        room.paused = true;
        interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'operator_control');
      }
      if (action === 'resume') {
        room.paused = false;
        room.humanTakeover = false;
        room.suppressAiAudioUntilTurnReset = false;
        room.aiState = 'Listening';
      }
      if (action === 'human_takeover') {
        room.humanTakeover = true;
        room.muted = true;
        interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'operator_control');
      }
      if (action === 'release_takeover') {
        room.humanTakeover = false;
        room.muted = false;
        room.suppressAiAudioUntilTurnReset = false;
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
        if (room.aiState === 'Speaking' || room.outputTranscriptBuffer.trim()) {
          interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'new_request', sender.displayName);
        }
        room.suppressAiAudioUntilTurnReset = false;
        room.lastUserAudioAt = Date.now();
        room.awaitingFirstAudioChunk = true;
        room.liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[LATEST DEMO REQUEST] We just opened "${stage.title}" (${stage.routePath}) live on the meeting screen${stage.tourTotal ? ` (Step ${(stage.tourStep ?? 0) + 1} of ${stage.tourTotal} in our MetaMate Self-Sell Demo Tour)` : ''}. Highlights visible on screen: ${stage.highlights.join(' | ')}. Stop any previous topic and give a crisp, engaging 2-3 sentence live product walkthrough of what everyone is seeing right now.`,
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

      if (room.aiState === 'Speaking' || room.outputTranscriptBuffer.trim()) {
        interruptCurrentAiSpeech(db, room, broadcastWorkspaceWs, 'new_request', sender.displayName);
      }

      try {
        const { snapshot } = await learnAndPresentDomainInRoom(db, room, websiteUrl, broadcastWorkspaceWs);

        if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
          room.suppressAiAudioUntilTurnReset = false;
          room.lastUserAudioAt = Date.now();
          room.awaitingFirstAudioChunk = true;
          room.liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `[LATEST DOMAIN REQUEST] I just crawled and loaded ${snapshot.name} (${snapshot.websiteUrl}) live onto our meeting screen. Overview: ${snapshot.overview}. Key features: ${snapshot.features
                      .slice(0, 4)
                      .map((f) => f.name)
                      .join(', ')}. Pricing: ${snapshot.pricingPlans
                      .slice(0, 3)
                      .map((p) => `${p.name} (${p.billingModel})`)
                      .join(', ')}. Stop any prior topic and immediately present a crisp 3-sentence spoken summary of what ${snapshot.name} offers and ask if they want to explore how MetaMate can demonstrate it live!`,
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

    // 9d. Live Multi-Language Switching Inside Meeting Room
    if (type === 'set_language') {
      const nextLang = normalizeSpeechLanguage(msg.language);
      room.language = nextLang;
      room.currentContext = `Spoken language switched to ${nextLang}.`;
      db.prepare(`UPDATE meetings SET language = ? WHERE id = ?`).run(nextLang, room.meetingId);
      if (room.liveSession) {
        try {
          room.liveSession.sendContextUpdate({
            systemInstruction: buildRoomSystemInstruction(db, room),
          });
        } catch {
          // fallback via content turn below
        }
      }
      room.chatMessages.push({
        id: `chat-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'System',
        senderRole: 'system',
        text: `Meeting spoken language switched to ${nextLang}.`,
        createdAt: new Date().toISOString(),
      });
      broadcastRoom(room, 'room:language_updated', { language: nextLang });
      broadcastRoom(room, 'room:state', serializeRoomState(room));
      onWorkspaceMeetingUpdated?.(room.meetingId);

      if (msg.announce !== false && room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
        room.suppressAiAudioUntilTurnReset = false;
        room.lastUserAudioAt = Date.now();
        room.awaitingFirstAudioChunk = true;
        room.liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[LANGUAGE SWITCH] Please switch immediately to speaking ${nextLang} from now on. Briefly confirm in ${nextLang} (1 short sentence).`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      }
      return;
    }

    // 9e. Manual Human Join Request / Technical Specialist Escalation from Room UI
    if (type === 'request_human' || type === 'summon_specialist') {
      const requestedBy = String(msg.requestedBy || sender.displayName || 'Participant').trim();
      const reasonText = String(msg.reason || msg.topic || '').trim();
      const isTech = type === 'summon_specialist' || Boolean(msg.technical);
      if (isTech) {
        activateTechnicalSpecialistAgent(
          db,
          room,
          { topic: reasonText || 'Technical Architecture & API Deep-Dive', requestedBy },
          broadcastWorkspaceWs
        );
      }
      const req = triggerHumanJoinRequestInRoom(
        db,
        room,
        {
          requestedBy,
          reason: isTech ? 'technical_escalation' : 'human_requested',
          topicSummary: reasonText || `${requestedBy} requested a live human specialist.`,
        },
        broadcastWorkspaceWs
      );

      if (room.liveSession && !room.paused && !room.humanTakeover && room.aiAdmissionStatus === 'Connected') {
        room.suppressAiAudioUntilTurnReset = false;
        room.lastUserAudioAt = Date.now();
        room.awaitingFirstAudioChunk = true;
        room.liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: isTech
                    ? `[TECHNICAL SPECIALIST & HUMAN CALL RING] ${requestedBy} requested a technical specialist (${req.topicSummary}). ${room.specialistAgent.agentName} has joined the call AND the human Panel Center is ringing now. Acknowledge warmly in 1-2 sentences and begin explaining the technical topic.`
                    : `[HUMAN CALL RING TRIGGERED] ${requestedBy} clicked Request Human Specialist ("${req.topicSummary}"). Inform them warmly in 1-2 sentences that you have placed a ringing call alert to the Panel Center and a human team member will join momentarily.`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      }
      return;
    }

    if (type === 'resolve_human_request') {
      const requestId = String(msg.requestId || '');
      const decision = String(msg.decision) === 'Declined' ? 'Declined' : 'Accepted';
      const actorName = String(msg.actorName || sender.displayName || 'Panel Specialist');
      resolveHumanJoinRequest(db, requestId, decision, actorName, broadcastWorkspaceWs);
      return;
    }

    // 10. End Meeting & Generate Real Post-Meeting Sales Report + Auto Email
    if (type === 'end_meeting') {
      const endedBy = String(msg.endedBy || sender.displayName || 'Meeting Host').trim();
      const isClientEnd = Boolean(msg.clientSideEnd);
      await finalizeMeetRoom(db, room, broadcastWorkspaceWs, {
        endedBy,
        reason: isClientEnd
          ? `Call ended by client (${endedBy}). Report generated & emailed automatically.`
          : `Meeting finished — ended by ${endedBy}.`,
        dbStatus: 'Completed',
        connectionStatus: 'Ended',
        generateReport: true,
      });
    }
  });
}

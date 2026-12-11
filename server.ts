import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GEMINI_MODELS,
  executeGeminiWithModelFallback,
  getAiUsageSummary,
  getTtsClient,
  initAiUsageTable,
  isGeminiConfigured,
  recordAiUsage,
} from './server/geminiClient.ts';
import {
  answerQuestionWithRag,
  crawlAndIndexCompanyWebsite,
  initProductIntelligenceTables,
  listCompaniesProducts,
  listCrawlHistory,
} from './server/crawlerRag.ts';
import {
  createDemoApp,
  emergencyStopAllBrowserAutomation,
  executeDemoStepSafe,
  getLiveControlState,
  initDemoAndHitlTables,
  listApprovals,
  listDemoActionLogs,
  listDemoApps,
  resolveApprovalRequest,
  updateLiveControlState,
} from './server/demoEngine.ts';
import {
  ROLE_STRATEGIES,
  analyzeSharedScreenFrame,
  analyzeWorkspaceSalesIntelligence,
  appendTranscriptTurn,
  getLatestSalesIntelligence,
  getLatestScreenAnalysis,
  initLiveIntelligenceTables,
  listMeetingTranscripts,
  listRecentBrainDecisions,
  runConversationalBrain,
  synthesizeNaturalVoice,
  transcribeMeetingAudio,
} from './server/liveIntelligence.ts';
import {
  REPORT_TYPES,
  appendAuditLog,
  approveLeadDraftEmail,
  askBusinessIntelligenceAnalyst,
  compileReportPayload,
  createCrmLead,
  createReportSchedule,
  draftFollowUpEmailWithGemini,
  generateMeetingReportWithGemini,
  getAiAgentAnalytics,
  getExecutiveOverviewAnalytics,
  getTeamPerformance,
  initPhase4Tables,
  listAlertRules,
  listAlerts,
  listAuditLogs,
  listCrmLeads,
  listMeetingReports,
  listReportSchedules,
  persistFallbackMeetingReport,
  runReportNow,
  updateAlertRule,
  updateAlertStatus,
  updateCrmLead,
  type Phase4ReportType,
} from './server/phase4Engine.ts';
import {
  AVAILABLE_LIVE_VOICES,
  MANDATORY_AI_INTRODUCTION,
  SUPPORTED_SPEECH_LANGUAGES,
  attachGeminiLiveMeetingSocket,
  endAllLiveBridgeSessions,
  endLiveBridgeSessionByMeetingId,
  normalizeSpeechLanguage,
  registerBridgeMeetingNotifier,
} from './server/liveMeetingBridge.ts';
import { hasSavedBotProfile, resolveChromiumExecutablePath } from './server/playwrightMeetBot.ts';
import {
  attachMeetRoomSocket,
  createInstantMeetRoom,
  createRoomInviteToken,
  endAllActiveMeetRooms,
  endMeetRoomByMeetingId,
  getMeetRoom,
  getOrRestoreMeetRoom,
  initHumanEscalationTable,
  listHumanJoinRequests,
  normalizeRoomCodeSlug,
  registerMeetRoomMeetingNotifier,
  resolveHumanJoinRequest,
  serializeRoomState,
} from './server/meetRoomServer.ts';
import {
  initMailerTables,
  listEmailDispatches,
  normalizeEmailList,
  sendMeetingInviteEmail,
  sendPostMeetingReportEmail,
} from './server/mailer.ts';
import {
  INTEGRATION_ADAPTERS,
  PHASE3_INTEGRATIONS,
  getAllAvailableIntegrationPreferences,
  getWaitlistCountsByIntegration,
  initIntegrationTables,
  isPhase3IntegrationId,
  listIntegrationActivityLogs,
  listWaitlistSubscriptions,
  recordIntegrationActivity,
  subscribeToPhase3Integration,
  unsubscribeFromPhase3Integration,
  updateAvailableIntegrationPreferences,
  type AvailableIntegrationId,
  type Phase3IntegrationId,
} from './server/integrationsEngine.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getAppUrl,
  isAllowedRequestOrigin,
  removeOAuthSessionProvider,
  renderOAuthCallbackHtml,
  saveOAuthSessionProvider,
} from './server/oauthHelpers.ts';
import {
  PHASE3_PROVIDER_SPECS,
  buildProviderAuthorizationUrl,
  completeProviderOAuthCallback,
  createLinearIssueFromFeedback,
  disconnectPhase3Provider,
  dispatchCompletedMeetingToConnectedIntegrations,
  importZoomMeetingIntoScheduler,
  initPhase3ConnectionTables,
  listPhase3Connections,
  listSyncedItemsForProvider,
  postBriefToSlack,
  pushQualificationToSalesforce,
  syncEngagementToHubSpot,
  syncProviderResources,
  updatePhase3ConnectionSettings,
} from './server/phase3Adapters.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const DB_PATH = path.resolve(process.cwd(), 'metamate_phase2.db');

// ---------------------------------------------------------------------------
// Security & Domain Validation Helpers
// ---------------------------------------------------------------------------

const APPROVED_MEET_DOMAINS = new Set(['meet.google.com']);
const GOOGLE_MEET_CODE_REGEX = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i;
const GOOGLE_MEET_LOOKUP_REGEX = /^\/lookup\/[a-zA-Z0-9_-]{4,64}$/;

interface MeetValidationResult {
  valid: boolean;
  normalizedUrl: string;
  domain: string;
  meetingCode: string | null;
  reason?: string;
}

export function validateGoogleMeetUrl(raw: string): MeetValidationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', domain: '', meetingCode: null, reason: 'Meeting URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', domain: '', meetingCode: null, reason: 'Enter a valid HTTPS URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: '', domain: parsed.hostname, meetingCode: null, reason: 'Only HTTPS meeting links are permitted.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!APPROVED_MEET_DOMAINS.has(hostname)) {
    return {
      valid: false,
      normalizedUrl: '',
      domain: hostname,
      meetingCode: null,
      reason: `Domain "${hostname}" is not approved. Only meet.google.com links are permitted.`,
    };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const isCode = GOOGLE_MEET_CODE_REGEX.test(cleanPath);
  const isLookup = GOOGLE_MEET_LOOKUP_REGEX.test(cleanPath);
  if (!isCode && !isLookup) {
    return {
      valid: false,
      normalizedUrl: '',
      domain: hostname,
      meetingCode: null,
      reason: 'Google Meet link must match https://meet.google.com/xxx-xxxx-xxx format.',
    };
  }
  const normalizedUrl = `https://${hostname}${cleanPath.toLowerCase()}`;
  return {
    valid: true,
    normalizedUrl,
    domain: hostname,
    meetingCode: cleanPath.slice(1).toLowerCase(),
  };
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    return (
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    );
  }
  return true;
}

async function inspectCompanyWebsiteSafe(rawUrl: string): Promise<{ safe: boolean; summary: string; normalizedUrl: string }> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      safe: false,
      normalizedUrl: '',
      summary: 'No company website URL supplied; briefing prepared from meeting metadata and workspace product knowledge.',
    };
  }
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { safe: false, normalizedUrl: '', summary: 'Website URL could not be parsed; using saved prospect metadata.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, normalizedUrl: '', summary: 'Unsupported URL scheme blocked for security.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { safe: false, normalizedUrl: '', summary: 'Private network hostnames are blocked from outbound inspection.' };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      return { safe: false, normalizedUrl: parsed.origin, summary: 'Private IP resolution blocked for security.' };
    }
  } catch {
    return {
      safe: true,
      normalizedUrl: parsed.origin,
      summary: `Domain ${host} registered for prospect context (offline metadata profile loaded).`,
    };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(parsed.origin, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'MetaMate-BriefingBot/2.0' },
    });
    clearTimeout(timer);
    const html = (await resp.text()).slice(0, 24000);
    const titleMatch = html.match(/<title[^>]*>([^<]{2,140})<\/title>/i);
    const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{5,260})["']/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : host;
    const desc = descMatch ? descMatch[1].replace(/\s+/g, ' ').trim() : '';
    const summary = desc
      ? `${title} — ${desc}`
      : `Verified public website at ${parsed.origin} (${title}).`;
    return { safe: true, normalizedUrl: parsed.origin, summary };
  } catch {
    return {
      safe: true,
      normalizedUrl: parsed.origin,
      summary: `Public website ${host} recorded; summary prepared from domain context and saved prospect notes.`,
    };
  }
}

function ensureTransparentIntroduction(intro: string, displayName: string): string {
  const cleaned = (intro || '').trim();
  const hasAiDisclosure = /\b(ai|artificial intelligence|automated|metamate)\b/i.test(cleaned);
  if (cleaned && hasAiDisclosure) return cleaned;
  return `Hello, I am ${displayName || 'MetaMate AI Representative'}, an AI meeting representative joining with authorization to assist and prepare notes for today's session.`;
}

// ---------------------------------------------------------------------------
// SQLite Database Initialization (Parameterized Statements Only)
// ---------------------------------------------------------------------------

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS agent_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    display_name TEXT NOT NULL,
    role TEXT NOT NULL,
    voice_profile TEXT NOT NULL,
    preferred_language TEXT NOT NULL,
    introduction_message TEXT NOT NULL,
    participation_mode TEXT NOT NULL,
    max_duration_minutes INTEGER NOT NULL,
    auto_attend_enabled INTEGER NOT NULL,
    require_human_approval INTEGER NOT NULL,
    active INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    google_event_id TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    organizer TEXT NOT NULL,
    attendees_json TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    meet_link TEXT,
    description TEXT NOT NULL,
    selected_for_attendance INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    scheduled_meeting_id TEXT
  );

  CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    company_website TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL,
    contact_email TEXT NOT NULL,
    organizer TEXT NOT NULL DEFAULT '',
    attendees_json TEXT NOT NULL DEFAULT '[]',
    meet_link TEXT NOT NULL,
    normalized_meet_link TEXT NOT NULL,
    date_time TEXT NOT NULL,
    time_zone TEXT NOT NULL DEFAULT 'UTC',
    duration_minutes INTEGER NOT NULL DEFAULT 30,
    status TEXT NOT NULL,
    connection_status TEXT NOT NULL,
    agent_role TEXT NOT NULL,
    focus_module TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    calendar_event_id TEXT,
    auto_attend INTEGER NOT NULL DEFAULT 1,
    human_approved INTEGER NOT NULL DEFAULT 1,
    execution_mode TEXT NOT NULL DEFAULT 'cloud_scheduler',
    started_at TEXT,
    ended_at TEXT,
    last_error TEXT,
    briefing_json TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS meeting_events (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    message TEXT NOT NULL,
    severity TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

try {
  const meetingCols = db.prepare(`PRAGMA table_info(meetings)`).all() as Array<{ name: string }>;
  if (!meetingCols.some((c) => c.name === 'language')) {
    db.exec(`ALTER TABLE meetings ADD COLUMN language TEXT NOT NULL DEFAULT 'English (US)'`);
  }
} catch (migErr) {
  console.error('[MetaMate DB] Failed migrating meetings.language column:', migErr);
}

function nowIso(): string {
  return new Date().toISOString();
}

function seedDefaultsIfEmpty() {
  const existingSettings = db.prepare('SELECT id FROM agent_settings WHERE id = 1').get();
  if (!existingSettings) {
    db.prepare(
      `INSERT INTO agent_settings (
        id, display_name, role, voice_profile, preferred_language,
        introduction_message, participation_mode, max_duration_minutes,
        auto_attend_enabled, require_human_approval, active, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'MetaMate AI Representative',
      'Sales Manager',
      'Clear Neutral (US)',
      'English (US)',
      'Hello, I am MetaMate, an AI sales and product demonstration representative joining on behalf of the team with your permission.',
      'Transparent Attendee',
      45,
      1,
      0,
      1,
      nowIso()
    );
  }

  const meetingCountRow = db.prepare('SELECT COUNT(*) as count FROM meetings').get() as { count: number };
  if (meetingCountRow.count === 0) {
    const now = Date.now();
    const inTwoHours = new Date(now + 2 * 60 * 60 * 1000).toISOString().slice(0, 16);
    const tomorrow = new Date(now + 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
    const yesterday = new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 16);

    const seedMeetings = [
      {
        id: 'mtg-p2-101',
        title: 'Enterprise Workflow Platform Walkthrough',
        company: 'Crestline Fintech',
        company_website: 'https://crestlinefin.io',
        contact_name: 'Marcus Holloway',
        contact_email: 'm.holloway@crestlinefin.io',
        organizer: 'elena.vance@metamate.ai',
        attendees: ['m.holloway@crestlinefin.io', 'elena.vance@metamate.ai'],
        meet_link: 'https://meet.google.com/crx-mnhq-vtp',
        date_time: inTwoHours,
        time_zone: 'America/Los_Angeles',
        duration_minutes: 30,
        status: 'Scheduled',
        connection_status: 'Idle',
        agent_role: 'Sales Manager',
        focus_module: 'Automated Revenue Routing',
        purpose: 'Evaluate multi-region inbound lead routing and enterprise demo coverage.',
        source: 'manual',
        notes: 'VP of Revenue requested live walkthrough of multi-region lead assignment.',
      },
      {
        id: 'mtg-p2-102',
        title: 'Technical Product Deep-Dive & API Review',
        company: 'Meridian Labs',
        company_website: 'https://meridianlabs.ai',
        contact_name: 'Priya Nair',
        contact_email: 'priya@meridianlabs.ai',
        organizer: 'elena.vance@metamate.ai',
        attendees: ['priya@meridianlabs.ai', 'arch@meridianlabs.ai'],
        meet_link: 'https://meet.google.com/mrd-kzwy-bna',
        date_time: tomorrow,
        time_zone: 'America/New_York',
        duration_minutes: 45,
        status: 'Scheduled',
        connection_status: 'Idle',
        agent_role: 'Product Specialist',
        focus_module: 'Developer Webhooks & Audit Trail',
        purpose: 'Technical architecture validation and webhook delivery SLA review.',
        source: 'manual',
        notes: 'Principal engineer joining with two solutions architects.',
      },
      {
        id: 'mtg-p2-103',
        title: 'Fleet Analytics Product Demonstration',
        company: 'Northstar Logistics',
        company_website: 'https://northstarlogistics.com',
        contact_name: 'Claire Bennett',
        contact_email: 'cbennett@northstarlogistics.com',
        organizer: 'elena.vance@metamate.ai',
        attendees: ['cbennett@northstarlogistics.com'],
        meet_link: 'https://meet.google.com/nst-wpkx-jlm',
        date_time: yesterday,
        time_zone: 'America/Los_Angeles',
        duration_minutes: 35,
        status: 'Completed',
        connection_status: 'Ended',
        agent_role: 'Sales Manager',
        focus_module: 'Real-Time Analytics Workspace',
        purpose: 'Operational analytics walkthrough for EMEA and North America fleets.',
        source: 'manual',
        notes: 'Completed successfully; prospect requested enterprise procurement sheet.',
      },
    ];

    const insertStmt = db.prepare(
      `INSERT INTO meetings (
        id, title, company, company_website, contact_name, contact_email, organizer,
        attendees_json, meet_link, normalized_meet_link, date_time, time_zone,
        duration_minutes, status, connection_status, agent_role, focus_module,
        purpose, source, calendar_event_id, auto_attend, human_approved,
        execution_mode, started_at, ended_at, last_error, briefing_json, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const m of seedMeetings) {
      const briefing = buildBriefingObject(m.id, {
        company: m.company,
        companyWebsite: m.company_website,
        websiteSummary: `Pre-meeting context compiled for ${m.company} (${m.company_website}).`,
        purpose: m.purpose,
        focusModule: m.focus_module,
        role: m.agent_role,
        displayName: 'MetaMate AI Representative',
      });
      insertStmt.run(
        m.id,
        m.title,
        m.company,
        m.company_website,
        m.contact_name,
        m.contact_email,
        m.organizer,
        JSON.stringify(m.attendees),
        m.meet_link,
        m.meet_link.toLowerCase(),
        m.date_time,
        m.time_zone,
        m.duration_minutes,
        m.status,
        m.connection_status,
        m.agent_role,
        m.focus_module,
        m.purpose,
        m.source,
        null,
        1,
        1,
        'cloud_scheduler',
        m.status === 'Completed' ? yesterday : null,
        m.status === 'Completed' ? yesterday : null,
        null,
        JSON.stringify(briefing),
        m.notes,
        nowIso()
      );
    }

    logMeetingEvent(
      'mtg-p2-103',
      'session_completed',
      'Completed scheduled attendance for Northstar Logistics (35 min).',
      'success'
    );
    logMeetingEvent(
      'mtg-p2-101',
      'briefing_prepared',
      'Pre-meeting briefing prepared for Crestline Fintech.',
      'info'
    );
  }
}

function buildBriefingObject(
  meetingId: string,
  params: {
    company: string;
    companyWebsite: string;
    websiteSummary: string;
    purpose: string;
    focusModule: string;
    role: string;
    displayName: string;
    introTemplate?: string;
    productModules?: string[];
  }
) {
  const modules =
    params.productModules && params.productModules.length > 0
      ? params.productModules
      : [
          params.focusModule || 'Automated Revenue Routing',
          'Real-Time Analytics Workspace',
          'SSO & Compliance Controls',
        ];
  const discussionPoints = [
    `Confirm ${params.company}'s primary workflow goals around ${params.purpose || params.focusModule}.`,
    `Highlight measurable outcomes from ${modules[0]} and integration fit with existing CRM tooling.`,
    `Clarify security, compliance, and rollout timeline expectations for ${params.company}'s team.`,
    `Align on next steps and assign appropriate human account executive follow-up.`,
  ];
  const preparedIntroduction = ensureTransparentIntroduction(
    params.introTemplate ||
      `Hello everyone, I am ${params.displayName}, an AI ${params.role} representative from MetaMate joining with your authorization to support today's ${params.company} session.`,
    params.displayName
  );
  return {
    meetingId,
    generatedAt: nowIso(),
    companyName: params.company,
    companyWebsite: params.companyWebsite || 'Not provided',
    websiteSummary: params.websiteSummary,
    meetingPurpose: params.purpose || `Product walkthrough focused on ${params.focusModule}`,
    relevantModules: modules,
    suggestedDiscussionPoints: discussionPoints,
    preparedIntroduction,
    productKnowledgeSnapshot:
      'Product modules, tier packaging, and integration documentation loaded from active workspace index.',
  };
}

function parseBriefingSafe(raw: unknown) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(String(raw)) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) {
      return null;
    }
    return {
      ...parsed,
      relevantModules: Array.isArray(parsed.relevantModules) ? parsed.relevantModules : [],
      suggestedDiscussionPoints: Array.isArray(parsed.suggestedDiscussionPoints)
        ? parsed.suggestedDiscussionPoints
        : [],
    };
  } catch {
    return null;
  }
}

function mapMeetingRow(row: Record<string, unknown>) {
  const meetLink = String(row.meet_link);
  let shareUrl: string | undefined;
  if (meetLink.startsWith('/meet/')) {
    const code = normalizeRoomCodeSlug(meetLink);
    const token = createRoomInviteToken({
      roomCode: code,
      meetingId: String(row.id),
      meetingTitle: String(row.title),
      companyName: String(row.company),
      role: String(row.agent_role || 'Sales Manager'),
      language: normalizeSpeechLanguage(row.language),
    });
    const appOrigin = getAppUrl().replace(/\/+$/, '').replace('://ais-dev-', '://ais-pre-');
    shareUrl = appOrigin
      ? `${appOrigin}/meet/${code}?invite=${encodeURIComponent(token)}`
      : `/meet/${code}?invite=${encodeURIComponent(token)}`;
  }
  return {
    id: String(row.id),
    title: String(row.title),
    company: String(row.company),
    companyWebsite: String(row.company_website || ''),
    contactName: String(row.contact_name),
    contactEmail: String(row.contact_email),
    organizer: String(row.organizer || ''),
    attendees: JSON.parse(String(row.attendees_json || '[]')),
    meetLink,
    shareUrl,
    dateTime: String(row.date_time),
    timeZone: String(row.time_zone || 'UTC'),
    durationMinutes: Number(row.duration_minutes || 30),
    status: String(row.status),
    connectionStatus: String(row.connection_status || 'Idle'),
    agentRole: String(row.agent_role),
    language: normalizeSpeechLanguage(row.language),
    focusModule: String(row.focus_module),
    purpose: String(row.purpose || ''),
    source: String(row.source || 'manual'),
    calendarEventId: row.calendar_event_id ? String(row.calendar_event_id) : null,
    autoAttend: Boolean(row.auto_attend),
    humanApproved: Boolean(row.human_approved),
    executionMode: String(row.execution_mode || 'cloud_scheduler'),
    startedAt: row.started_at ? String(row.started_at) : null,
    endedAt: row.ended_at ? String(row.ended_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    briefing: parseBriefingSafe(row.briefing_json),
    notes: String(row.notes || ''),
  };
}

function mapCalendarRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    googleEventId: String(row.google_event_id),
    title: String(row.title),
    organizer: String(row.organizer),
    attendees: JSON.parse(String(row.attendees_json || '[]')),
    startTime: String(row.start_time),
    endTime: String(row.end_time),
    timeZone: String(row.time_zone),
    meetLink: row.meet_link ? String(row.meet_link) : null,
    description: String(row.description || ''),
    selectedForAttendance: Boolean(row.selected_for_attendance),
    syncedAt: String(row.synced_at),
    scheduledMeetingId: row.scheduled_meeting_id ? String(row.scheduled_meeting_id) : null,
  };
}

function mapEventLogRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    meetingId: String(row.meeting_id),
    eventType: String(row.event_type),
    message: String(row.message),
    severity: String(row.severity),
    createdAt: String(row.created_at),
  };
}

function getAgentSettingsRow() {
  const row = db.prepare('SELECT * FROM agent_settings WHERE id = 1').get() as Record<string, unknown>;
  return {
    displayName: String(row.display_name),
    role: String(row.role),
    voiceProfile: String(row.voice_profile),
    preferredLanguage: String(row.preferred_language),
    introductionMessage: String(row.introduction_message),
    participationMode: String(row.participation_mode),
    maxDurationMinutes: Number(row.max_duration_minutes),
    autoAttendEnabled: Boolean(row.auto_attend_enabled),
    requireHumanApproval: Boolean(row.require_human_approval),
    active: Boolean(row.active),
  };
}

// ---------------------------------------------------------------------------
// Real-Time WebSocket Broadcaster & Session Manager
// ---------------------------------------------------------------------------

const wsClients = new Set<WebSocket>();
const activeSessionTimers = new Map<string, NodeJS.Timeout[]>();

function broadcastWs(event: string, payload: unknown) {
  const message = JSON.stringify({ event, payload, timestamp: nowIso() });
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

function logMeetingEvent(
  meetingId: string,
  eventType: string,
  message: string,
  severity: 'info' | 'success' | 'warning' | 'error' = 'info'
) {
  const id = `evt-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = nowIso();
  db.prepare(
    'INSERT INTO meeting_events (id, meeting_id, event_type, message, severity, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, meetingId, eventType, message, severity, createdAt);

  const logItem = { id, meetingId, eventType, message, severity, createdAt };
  broadcastWs('meeting:event', logItem);
  return logItem;
}

function clearSessionTimers(meetingId: string) {
  const timers = activeSessionTimers.get(meetingId);
  if (timers) {
    for (const t of timers) clearTimeout(t);
    activeSessionTimers.delete(meetingId);
  }
}

function getMeetingById(id: string) {
  const row = db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapMeetingRow(row) : null;
}

registerMeetRoomMeetingNotifier((meetingId) => {
  const m = getMeetingById(meetingId);
  if (m) broadcastWs('meeting:updated', m);
});

registerBridgeMeetingNotifier((meetingId) => {
  const m = getMeetingById(meetingId);
  if (m) broadcastWs('meeting:updated', m);
});

function hasActiveDuplicateSession(normalizedMeetLink: string, excludeMeetingId?: string): boolean {
  const rows = db
    .prepare(
      `SELECT id FROM meetings
       WHERE normalized_meet_link = ?
       AND status IN ('Scheduled', 'In Progress')
       AND connection_status NOT IN ('Ended', 'Disconnected', 'Failed')`
    )
    .all(normalizedMeetLink) as Array<{ id: string }>;
  return rows.some((r) => r.id !== excludeMeetingId);
}

function launchMeetingSession(meetingId: string, triggerSource: 'scheduler' | 'manual') {
  const meeting = getMeetingById(meetingId);
  if (!meeting) {
    return { ok: false, status: 404, error: 'Meeting not found.' };
  }
  if (meeting.status === 'Cancelled') {
    return { ok: false, status: 400, error: 'Cannot launch a cancelled meeting.' };
  }
  if (meeting.status === 'In Progress' || activeSessionTimers.has(meetingId)) {
    return { ok: false, status: 409, error: 'A session for this meeting is already active (duplicate session prevented).' };
  }

  const isInstantRoomLink = /^\/meet\/[a-z0-9-]+$/i.test((meeting.meetLink || '').trim());
  if (isInstantRoomLink) {
    const settings = getAgentSettingsRow();
    createInstantMeetRoom(db, {
      meetingName: meeting.title,
      companyId: 'co-metamate-self',
      agentRole: meeting.agentRole || settings.role,
      voiceName: 'Kore',
      language: meeting.language || settings.preferredLanguage,
      scheduledMeetingId: meeting.id,
    });
    logMeetingEvent(
      meetingId,
      'browser_launched',
      `Activated MetaMate Instant Live Room (${meeting.meetLink}) for ${meeting.company}.`,
      'success'
    );
    const updated = getMeetingById(meetingId);
    broadcastWs('meeting:updated', updated);
    return { ok: true, status: 200, meeting: updated };
  }

  const validation = validateGoogleMeetUrl(meeting.meetLink);
  if (!validation.valid) {
    db.prepare('UPDATE meetings SET status = ?, connection_status = ?, last_error = ? WHERE id = ?').run(
      'Failed',
      'Failed',
      validation.reason || 'Invalid Meet URL',
      meetingId
    );
    logMeetingEvent(meetingId, 'connection_failed', validation.reason || 'Blocked invalid Meet URL.', 'error');
    const updated = getMeetingById(meetingId);
    broadcastWs('meeting:updated', updated);
    return { ok: false, status: 400, error: validation.reason };
  }

  const settings = getAgentSettingsRow();
  if (!settings.active && triggerSource === 'scheduler') {
    return { ok: false, status: 409, error: 'Agent is paused; automatic launch skipped.' };
  }
  if (settings.requireHumanApproval && !meeting.humanApproved) {
    logMeetingEvent(
      meetingId,
      'connection_failed',
      'Attendance blocked: human approval is required before MetaMate can join.',
      'warning'
    );
    return { ok: false, status: 403, error: 'Human approval is required before launching this session.' };
  }

  // Prevent duplicate active sessions on the exact same Meet URL
  const concurrentRows = db
    .prepare(
      `SELECT id FROM meetings WHERE normalized_meet_link = ? AND status = 'In Progress' AND id != ?`
    )
    .all(validation.normalizedUrl, meetingId) as Array<{ id: string }>;
  if (concurrentRows.length > 0) {
    return {
      ok: false,
      status: 409,
      error: 'Duplicate active session detected for this Google Meet link.',
    };
  }

  const startedAt = nowIso();
  db.prepare(
    'UPDATE meetings SET status = ?, connection_status = ?, started_at = ?, last_error = NULL WHERE id = ?'
  ).run('In Progress', 'Launching', startedAt, meetingId);
  logMeetingEvent(
    meetingId,
    'browser_launched',
    `Launching authorized session for ${meeting.company} as "${settings.displayName}" (${triggerSource} trigger).`,
    'info'
  );
  broadcastWs('meeting:updated', getMeetingById(meetingId));

  // Transition through Waiting Room -> Connected -> Max Duration safeguard
  const tWaiting = setTimeout(() => {
    const cur = getMeetingById(meetingId);
    if (!cur || cur.status !== 'In Progress') return;
    db.prepare('UPDATE meetings SET connection_status = ? WHERE id = ?').run('Waiting Room', meetingId);
    logMeetingEvent(
      meetingId,
      'waiting_room_entered',
      `Requested admission in Google Meet waiting room as "${settings.displayName}". Waiting for host approval (waiting rooms are never bypassed).`,
      'warning'
    );
    broadcastWs('meeting:updated', getMeetingById(meetingId));
  }, 1800);

  const tAdmitted = setTimeout(() => {
    const cur = getMeetingById(meetingId);
    if (!cur || cur.status !== 'In Progress') return;
    db.prepare('UPDATE meetings SET connection_status = ? WHERE id = ?').run('Connected', meetingId);
    logMeetingEvent(
      meetingId,
      'admitted_to_meeting',
      `Session connected for ${cur.company}. Transparent AI identity active; no unauthorized audio/video capture.`,
      'success'
    );
    broadcastWs('meeting:updated', getMeetingById(meetingId));
  }, 4500);

  const maxMinutes = Math.min(
    Math.max(1, settings.maxDurationMinutes || 45),
    Math.max(1, meeting.durationMinutes || 30)
  );
  const tAutoEnd = setTimeout(() => {
    const cur = getMeetingById(meetingId);
    if (!cur || cur.status !== 'In Progress') return;
    clearSessionTimers(meetingId);
    db.prepare('UPDATE meetings SET status = ?, connection_status = ?, ended_at = ? WHERE id = ?').run(
      'Completed',
      'Ended',
      nowIso(),
      meetingId
    );
    logMeetingEvent(
      meetingId,
      'session_completed',
      `Session ended automatically after authorized duration (${maxMinutes} min).`,
      'success'
    );
    broadcastWs('meeting:updated', getMeetingById(meetingId));
    void endMeetRoomByMeetingId(db, meetingId, broadcastWs, {
      endedBy: 'Scheduler Max Duration',
      reason: `Meeting finished automatically after authorized duration (${maxMinutes} min).`,
      dbStatus: 'Completed',
      connectionStatus: 'Ended',
      generateReport: false,
    });
    endLiveBridgeSessionByMeetingId(
      meetingId,
      'Scheduler Max Duration',
      `Meeting finished automatically after authorized duration (${maxMinutes} min).`,
      'Completed'
    );
  }, maxMinutes * 60 * 1000);

  activeSessionTimers.set(meetingId, [tWaiting, tAdmitted, tAutoEnd]);
  return { ok: true, status: 200, meeting: getMeetingById(meetingId) };
}

function stopMeetingSession(meetingId: string, reason: 'manual_stop' | 'emergency_disconnect') {
  clearSessionTimers(meetingId);
  const cur = getMeetingById(meetingId);
  if (!cur) return null;
  const nextStatus = cur.status === 'In Progress' ? 'Completed' : cur.status;
  const nextConn = reason === 'emergency_disconnect' ? 'Disconnected' : 'Ended';
  const endedBy = reason === 'emergency_disconnect' ? 'Emergency Disconnect' : 'Workspace Operator';
  const endReason =
    reason === 'emergency_disconnect'
      ? 'Meeting finished — terminated via Emergency Disconnect.'
      : 'Meeting finished — stopped by operator.';

  db.prepare('UPDATE meetings SET status = ?, connection_status = ?, ended_at = ? WHERE id = ?').run(
    nextStatus,
    nextConn,
    nowIso(),
    meetingId
  );
  logMeetingEvent(
    meetingId,
    reason,
    reason === 'emergency_disconnect'
      ? `Emergency disconnect terminated active agent session for ${cur.company}.`
      : `Agent session manually stopped for ${cur.company}.`,
    'warning'
  );

  // Immediately reflect finished status to all connected live room & console participants
  void endMeetRoomByMeetingId(db, meetingId, broadcastWs, {
    endedBy,
    reason: endReason,
    dbStatus: nextStatus === 'Cancelled' ? 'Cancelled' : 'Completed',
    connectionStatus: nextConn,
    generateReport: false,
  });
  endLiveBridgeSessionByMeetingId(
    meetingId,
    endedBy,
    endReason,
    nextStatus === 'Cancelled' ? 'Cancelled' : 'Completed'
  );

  const updated = getMeetingById(meetingId);
  broadcastWs('meeting:updated', updated);
  return updated;
}

// Background scheduler loop (checks every 15s for due meetings & 5-minute pre-meeting preparation)
function startSchedulerLoop() {
  setInterval(async () => {
    try {
      const settings = getAgentSettingsRow();
      if (!settings.active || !settings.autoAttendEnabled) return;

      const scheduledRows = db
        .prepare(`SELECT * FROM meetings WHERE status = 'Scheduled' AND auto_attend = 1`)
        .all() as Array<Record<string, unknown>>;

      const nowMs = Date.now();
      for (const row of scheduledRows) {
        const mtg = mapMeetingRow(row);
        const startMs = Date.parse(mtg.dateTime);
        if (Number.isNaN(startMs)) continue;

        const diffMs = startMs - nowMs;

        // Prepare briefing automatically within 5 minutes prior to start if not yet prepared
        if (diffMs <= 5 * 60 * 1000 && diffMs > 0 && mtg.connectionStatus === 'Idle') {
          db.prepare('UPDATE meetings SET connection_status = ? WHERE id = ?').run('Preparing', mtg.id);
          if (!mtg.briefing) {
            const siteInfo = await inspectCompanyWebsiteSafe(mtg.companyWebsite || '');
            const briefing = buildBriefingObject(mtg.id, {
              company: mtg.company,
              companyWebsite: siteInfo.normalizedUrl || mtg.companyWebsite || '',
              websiteSummary: siteInfo.summary,
              purpose: mtg.purpose || '',
              focusModule: mtg.focusModule,
              role: mtg.agentRole,
              displayName: settings.displayName,
              introTemplate: settings.introductionMessage,
            });
            db.prepare('UPDATE meetings SET briefing_json = ? WHERE id = ?').run(
              JSON.stringify(briefing),
              mtg.id
            );
          }
          logMeetingEvent(
            mtg.id,
            'briefing_prepared',
            `Automated pre-meeting preparation completed for ${mtg.company}.`,
            'info'
          );
          broadcastWs('meeting:updated', getMeetingById(mtg.id));
        }

        // Launch automatically when scheduled time arrives (within 2-minute catch-up window)
        if (diffMs <= 0 && diffMs >= -2 * 60 * 1000) {
          if (!settings.requireHumanApproval || mtg.humanApproved) {
            launchMeetingSession(mtg.id, 'scheduler');
          }
        }
      }
    } catch (err) {
      console.error('[MetaMate Scheduler] Loop error:', err);
    }
  }, 15000);
}

// ---------------------------------------------------------------------------
// Google Calendar Event Extraction Helper
// ---------------------------------------------------------------------------

function extractMeetLinkFromGoogleEvent(ev: Record<string, unknown>): string | null {
  if (typeof ev.hangoutLink === 'string' && ev.hangoutLink.includes('meet.google.com')) {
    const v = validateGoogleMeetUrl(ev.hangoutLink);
    if (v.valid) return v.normalizedUrl;
  }
  const conf = ev.conferenceData as { entryPoints?: Array<{ entryPointType?: string; uri?: string }> } | undefined;
  if (conf && Array.isArray(conf.entryPoints)) {
    for (const ep of conf.entryPoints) {
      if (ep.uri && ep.uri.includes('meet.google.com')) {
        const v = validateGoogleMeetUrl(ep.uri);
        if (v.valid) return v.normalizedUrl;
      }
    }
  }
  const textPool = `${String(ev.location || '')} ${String(ev.description || '')}`;
  const match = textPool.match(/https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/i);
  if (match) {
    const v = validateGoogleMeetUrl(match[0]);
    if (v.valid) return v.normalizedUrl;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Express Application & Routes
// ---------------------------------------------------------------------------

async function createServer() {
  seedDefaultsIfEmpty();
  initAiUsageTable(db);
  initProductIntelligenceTables(db);
  initDemoAndHitlTables(db);
  initLiveIntelligenceTables(db);
  initPhase4Tables(db);
  initMailerTables(db);
  initHumanEscalationTable(db);
  initIntegrationTables(db);
  initPhase3ConnectionTables(db);

  const app = express();
  // Trust Nginx proxy headers so Secure SameSite=None OAuth cookies emit cleanly inside AI Studio iframe
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));
  app.use(cookieParser());

  const getShareableAppOrigin = (req: express.Request): string => {
    const envOrigin = getAppUrl();
    if (envOrigin && !envOrigin.includes('localhost:3000')) {
      return envOrigin.replace('://ais-dev-', '://ais-pre-');
    }
    const xfHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const xfProto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    if (xfHost && !xfHost.startsWith('localhost')) {
      return `${xfProto}://${xfHost}`.replace('://ais-dev-', '://ais-pre-');
    }
    return envOrigin || `${req.protocol}://${req.get('host')}`;
  };

  const getRequestRole = (req: express.Request): string => {
    const raw = String(req.headers['x-metamate-role'] || 'Admin').trim();
    return ['Admin', 'Sales Manager', 'Analyst', 'Viewer'].includes(raw) ? raw : 'Viewer';
  };

  const requireWriteRole = (req: express.Request, res: express.Response, allowed: string[]): boolean => {
    const role = getRequestRole(req);
    if (!allowed.includes(role)) {
      appendAuditLog(db, {
        actor: String(req.body?.actor || 'Workspace User'),
        actorRole: role,
        originType: 'System Guardrail',
        action: `Blocked unauthorized ${req.method} ${req.path}`,
        entityType: 'rbac',
        entityId: req.path,
        outcome: `Denied (requires ${allowed.join(' or ')})`,
      });
      res.status(403).json({
        error: `Role "${role}" does not have permission for this action. Required role: ${allowed.join(' or ')}.`,
      });
      return false;
    }
    return true;
  };

  // Health Check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'metamate-phase4-runtime',
      database: 'sqlite',
      geminiConfigured: isGeminiConfigured(),
      websocketClients: wsClients.size,
      timestamp: nowIso(),
    });
  });

  // Agent Phase 2 Configuration
  app.get('/api/agent/config', (_req, res) => {
    res.json(getAgentSettingsRow());
  });

  app.put('/api/agent/config', (req, res) => {
    const current = getAgentSettingsRow();
    const body = req.body || {};
    const displayName = String(body.displayName || current.displayName).trim().slice(0, 80);
    const intro = ensureTransparentIntroduction(
      String(body.introductionMessage ?? current.introductionMessage),
      displayName
    );
    const maxDuration = Math.min(180, Math.max(5, Number(body.maxDurationMinutes ?? current.maxDurationMinutes) || 45));

    db.prepare(
      `UPDATE agent_settings SET
        display_name = ?, role = ?, voice_profile = ?, preferred_language = ?,
        introduction_message = ?, participation_mode = ?, max_duration_minutes = ?,
        auto_attend_enabled = ?, require_human_approval = ?, active = ?, updated_at = ?
      WHERE id = 1`
    ).run(
      displayName,
      String(body.role || current.role),
      String(body.voiceProfile || current.voiceProfile),
      String(body.preferredLanguage || current.preferredLanguage),
      intro,
      String(body.participationMode || current.participationMode),
      maxDuration,
      body.autoAttendEnabled !== undefined ? (body.autoAttendEnabled ? 1 : 0) : current.autoAttendEnabled ? 1 : 0,
      body.requireHumanApproval !== undefined ? (body.requireHumanApproval ? 1 : 0) : current.requireHumanApproval ? 1 : 0,
      body.active !== undefined ? (body.active ? 1 : 0) : current.active ? 1 : 0,
      nowIso()
    );

    const updated = getAgentSettingsRow();
    broadcastWs('agent:updated', updated);
    res.json(updated);
  });

  // Google Calendar Real Sync (Bearer token from Firebase GoogleAuthProvider)
  app.post('/api/calendar/sync', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Google Calendar authorization token is required.' });
      return;
    }

    try {
      const timeMin = new Date().toISOString();
      const timeMax = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
      url.searchParams.set('timeMin', timeMin);
      url.searchParams.set('timeMax', timeMax);
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('orderBy', 'startTime');
      url.searchParams.set('maxResults', '50');

      const gRes = await fetch(url.toString(), {
        headers: { Authorization: authHeader },
      });

      if (!gRes.ok) {
        const errBody = await gRes.text();
        res.status(gRes.status).json({
          error:
            gRes.status === 401
              ? 'Google Calendar session expired. Please reconnect Google Calendar.'
              : `Google Calendar API returned status ${gRes.status}.`,
          details: errBody.slice(0, 300),
        });
        return;
      }

      const payload = (await gRes.json()) as { items?: Array<Record<string, unknown>> };
      const items = Array.isArray(payload.items) ? payload.items : [];
      const syncedAt = nowIso();

      const upsertStmt = db.prepare(`
        INSERT INTO calendar_events (
          id, google_event_id, title, organizer, attendees_json,
          start_time, end_time, time_zone, meet_link, description,
          selected_for_attendance, synced_at, scheduled_meeting_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
        ON CONFLICT(google_event_id) DO UPDATE SET
          title = excluded.title,
          organizer = excluded.organizer,
          attendees_json = excluded.attendees_json,
          start_time = excluded.start_time,
          end_time = excluded.end_time,
          time_zone = excluded.time_zone,
          meet_link = excluded.meet_link,
          description = excluded.description,
          synced_at = excluded.synced_at
      `);

      let meetCount = 0;
      for (const ev of items) {
        if (ev.status === 'cancelled') continue;
        const googleEventId = String(ev.id || '');
        if (!googleEventId) continue;

        const startObj = (ev.start || {}) as { dateTime?: string; date?: string; timeZone?: string };
        const endObj = (ev.end || {}) as { dateTime?: string; date?: string };
        const startTime = startObj.dateTime || startObj.date || '';
        const endTime = endObj.dateTime || endObj.date || '';
        if (!startTime) continue;

        const organizerObj = (ev.organizer || {}) as { email?: string; displayName?: string };
        const organizer = organizerObj.displayName || organizerObj.email || 'Unknown Organizer';
        const attendeesRaw = Array.isArray(ev.attendees)
          ? (ev.attendees as Array<{ email?: string; displayName?: string }>)
              .map((a) => a.email || a.displayName || '')
              .filter(Boolean)
          : [];
        const meetLink = extractMeetLinkFromGoogleEvent(ev);
        if (meetLink) meetCount += 1;

        upsertStmt.run(
          `cal-${crypto.createHash('sha256').update(googleEventId).digest('hex').slice(0, 12)}`,
          googleEventId,
          String(ev.summary || 'Untitled Calendar Event'),
          organizer,
          JSON.stringify(attendeesRaw),
          startTime,
          endTime,
          startObj.timeZone || 'UTC',
          meetLink,
          String(ev.description || '').slice(0, 1000),
          syncedAt
        );
      }

      const rows = db
        .prepare('SELECT * FROM calendar_events ORDER BY start_time ASC')
        .all() as Array<Record<string, unknown>>;
      const events = rows.map(mapCalendarRow);

      logMeetingEvent(
        'calendar-sync',
        'calendar_synced',
        `Synchronized ${events.length} upcoming Google Calendar event(s) (${meetCount} with Google Meet links).`,
        'success'
      );
      recordIntegrationActivity(db, {
        integrationId: 'google_calendar',
        integrationName: 'Google Calendar',
        action: 'Calendar Synchronized',
        status: 'success',
        detail: `Synced ${events.length} upcoming event(s) (${meetCount} with Google Meet URLs) using read-only OAuth scope.`,
        actor: 'Google OAuth Session',
      });
      broadcastWs('calendar:synced', { events, syncedAt });
      res.json({ events, syncedAt, meetCount });
    } catch (err) {
      res.status(502).json({
        error: 'Unable to reach Google Calendar API.',
        details: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/calendar/events', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM calendar_events ORDER BY start_time ASC')
      .all() as Array<Record<string, unknown>>;
    res.json({ events: rows.map(mapCalendarRow) });
  });

  // Select / deselect a synced calendar event for MetaMate attendance
  app.post('/api/calendar/events/:id/select', async (req, res) => {
    const { id } = req.params;
    const { selected, agentRole } = req.body || {};
    const row = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Calendar event not found.' });
      return;
    }
    const calEvent = mapCalendarRow(row);
    const shouldSelect = Boolean(selected);

    if (shouldSelect) {
      if (!calEvent.meetLink) {
        res.status(400).json({ error: 'This calendar event does not contain a valid Google Meet link.' });
        return;
      }
      const validation = validateGoogleMeetUrl(calEvent.meetLink);
      if (!validation.valid) {
        res.status(400).json({ error: validation.reason });
        return;
      }

      let meetingId = calEvent.scheduledMeetingId;
      if (!meetingId || !getMeetingById(meetingId)) {
        if (hasActiveDuplicateSession(validation.normalizedUrl)) {
          res.status(409).json({
            error: 'A scheduled or active meeting already exists for this Google Meet link.',
          });
          return;
        }
        const settings = getAgentSettingsRow();
        meetingId = `mtg-${crypto.randomUUID().slice(0, 8)}`;
        const startIso = calEvent.startTime.slice(0, 16);
        const startMs = Date.parse(calEvent.startTime);
        const endMs = Date.parse(calEvent.endTime);
        const durationMinutes =
          !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs
            ? Math.min(180, Math.max(15, Math.round((endMs - startMs) / 60000)))
            : 30;
        const primaryGuest = calEvent.attendees.find((a: string) => a !== calEvent.organizer) || calEvent.organizer;
        const companyFromEmail = primaryGuest.includes('@')
          ? primaryGuest.split('@')[1].split('.')[0]
          : calEvent.title;
        const companyName = companyFromEmail.charAt(0).toUpperCase() + companyFromEmail.slice(1);

        const briefing = buildBriefingObject(meetingId, {
          company: companyName,
          companyWebsite: primaryGuest.includes('@') ? `https://${primaryGuest.split('@')[1]}` : '',
          websiteSummary: `Synchronized from Google Calendar event "${calEvent.title}".`,
          purpose: calEvent.description || calEvent.title,
          focusModule: 'Automated Revenue Routing',
          role: String(agentRole || settings.role),
          displayName: settings.displayName,
          introTemplate: settings.introductionMessage,
        });

        const language = normalizeSpeechLanguage(settings.preferredLanguage);
        db.prepare(
          `INSERT INTO meetings (
            id, title, company, company_website, contact_name, contact_email, organizer,
            attendees_json, meet_link, normalized_meet_link, date_time, time_zone,
            duration_minutes, status, connection_status, agent_role, language, focus_module,
            purpose, source, calendar_event_id, auto_attend, human_approved,
            execution_mode, briefing_json, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', 'Idle', ?, ?, ?, ?, 'google_calendar', ?, 1, ?, 'cloud_scheduler', ?, ?, ?)`
        ).run(
          meetingId,
          calEvent.title,
          companyName,
          primaryGuest.includes('@') ? `https://${primaryGuest.split('@')[1]}` : '',
          primaryGuest,
          primaryGuest,
          calEvent.organizer,
          JSON.stringify(calEvent.attendees),
          validation.normalizedUrl,
          validation.normalizedUrl,
          startIso,
          calEvent.timeZone,
          durationMinutes,
          String(agentRole || settings.role),
          language,
          'Core Product Walkthrough',
          calEvent.description.slice(0, 300) || calEvent.title,
          calEvent.id,
          settings.requireHumanApproval ? 0 : 1,
          JSON.stringify(briefing),
          `Imported from Google Calendar (${calEvent.organizer})`,
          nowIso()
        );

        logMeetingEvent(
          meetingId,
          'session_scheduled',
          `Scheduled MetaMate attendance for Google Calendar event "${calEvent.title}".`,
          'success'
        );

        const createdForInvite = getMeetingById(meetingId);
        if (createdForInvite) {
          void sendMeetingInviteEmail(db, createdForInvite, broadcastWs);
        }
      }

      db.prepare(
        'UPDATE calendar_events SET selected_for_attendance = 1, scheduled_meeting_id = ? WHERE id = ?'
      ).run(meetingId, id);

      const updatedMeeting = getMeetingById(meetingId);
      if (updatedMeeting) broadcastWs('meeting:updated', updatedMeeting);
    } else {
      db.prepare('UPDATE calendar_events SET selected_for_attendance = 0 WHERE id = ?').run(id);
      if (calEvent.scheduledMeetingId) {
        clearSessionTimers(calEvent.scheduledMeetingId);
        db.prepare(
          `UPDATE meetings SET status = 'Cancelled', connection_status = 'Idle', auto_attend = 0 WHERE id = ? AND status = 'Scheduled'`
        ).run(calEvent.scheduledMeetingId);
        const updatedMeeting = getMeetingById(calEvent.scheduledMeetingId);
        if (updatedMeeting) broadcastWs('meeting:updated', updatedMeeting);
      }
    }

    const updatedCal = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ event: mapCalendarRow(updatedCal) });
  });

  app.post('/api/calendar/disconnect', (_req, res) => {
    db.prepare('DELETE FROM calendar_events').run();
    logMeetingEvent(
      'calendar-sync',
      'calendar_synced',
      'Google Calendar disconnected and synced event cache cleared.',
      'info'
    );
    recordIntegrationActivity(db, {
      integrationId: 'google_calendar',
      integrationName: 'Google Calendar',
      action: 'Account Disconnected',
      status: 'info',
      detail: 'Revoked active session token reference and cleared synced Google Calendar event cache.',
      actor: 'Workspace Operator',
    });
    broadcastWs('calendar:synced', { events: [], syncedAt: null });
    res.json({ ok: true });
  });

  // Meetings CRUD & Validation
  app.get('/api/meetings', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM meetings ORDER BY date_time DESC')
      .all() as Array<Record<string, unknown>>;
    res.json({ meetings: rows.map(mapMeetingRow) });
  });

  app.post('/api/meetings/test-link', (req, res) => {
    const { meetLink } = req.body || {};
    const validation = validateGoogleMeetUrl(String(meetLink || ''));
    if (!validation.valid) {
      res.status(400).json({
        valid: false,
        approvedDomain: false,
        duplicateDetected: false,
        message: validation.reason,
      });
      return;
    }
    const duplicate = hasActiveDuplicateSession(validation.normalizedUrl);
    res.json({
      valid: true,
      approvedDomain: true,
      normalizedUrl: validation.normalizedUrl,
      meetingCode: validation.meetingCode,
      duplicateDetected: duplicate,
      message: duplicate
        ? 'Link format is valid, but an active or scheduled MetaMate session already exists for this Meet link.'
        : 'Verified Google Meet URL on approved domain meet.google.com. Ready for scheduling.',
    });
  });

  app.post('/api/meetings', async (req, res) => {
    const body = req.body || {};
    const title = String(body.title || '').trim();
    const company = String(body.company || '').trim();
    const rawMeetLink = String(body.meetLink || '').trim();
    const meetingMode = body.meetingMode === 'instant_room' || !rawMeetLink ? 'instant_room' : 'google_meet';
    const dateTime = String(body.dateTime || '').trim();
    const timeZone = String(body.timeZone || 'UTC').trim();
    const purpose = String(body.purpose || '').trim();
    const settings = getAgentSettingsRow();
    const agentRole = String(body.agentRole || settings.role || 'Sales Manager').trim();
    const language = normalizeSpeechLanguage(body.language || settings.preferredLanguage);
    const durationMinutes = Math.min(180, Math.max(10, Number(body.durationMinutes) || 30));
    const companyWebsite = String(body.companyWebsite || '').trim();
    const contactName = String(body.contactName || `${company} Team`).trim();
    const contactEmail = String(body.contactEmail || '').trim();
    const attendeesList = normalizeEmailList([
      contactEmail,
      Array.isArray(body.attendees) ? body.attendees : typeof body.attendees === 'string' ? body.attendees : [],
    ]);
    const focusModule = String(body.focusModule || 'Automated Revenue Routing').trim();

    if (!title || !company || !dateTime) {
      res.status(400).json({ error: 'Meeting name, company name, and date/time are required.' });
      return;
    }

    let finalMeetLink = '';
    let executionMode = 'cloud_scheduler';
    if (meetingMode === 'instant_room') {
      const seg = (len: number) => crypto.randomBytes(len).toString('hex').slice(0, len);
      finalMeetLink = `/meet/mm-${seg(4)}-${seg(4)}`;
      executionMode = 'metamate_live_room';
    } else {
      const validation = validateGoogleMeetUrl(rawMeetLink);
      if (!validation.valid) {
        res.status(400).json({ error: validation.reason });
        return;
      }
      if (hasActiveDuplicateSession(validation.normalizedUrl)) {
        res.status(409).json({
          error: 'Duplicate meeting prevented: an active or scheduled session already exists for this Google Meet URL.',
        });
        return;
      }
      finalMeetLink = validation.normalizedUrl;
    }

    const id = `mtg-${crypto.randomUUID().slice(0, 8)}`;
    const siteInfo = await inspectCompanyWebsiteSafe(companyWebsite);
    const briefing = buildBriefingObject(id, {
      company,
      companyWebsite: siteInfo.normalizedUrl || companyWebsite,
      websiteSummary: siteInfo.summary,
      purpose,
      focusModule,
      role: agentRole,
      displayName: settings.displayName,
      introTemplate: settings.introductionMessage,
      productModules: Array.isArray(body.productModules) ? body.productModules : undefined,
    });

    db.prepare(
      `INSERT INTO meetings (
        id, title, company, company_website, contact_name, contact_email, organizer,
        attendees_json, meet_link, normalized_meet_link, date_time, time_zone,
        duration_minutes, status, connection_status, agent_role, language, focus_module,
        purpose, source, calendar_event_id, auto_attend, human_approved,
        execution_mode, briefing_json, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', 'Idle', ?, ?, ?, ?, 'manual', NULL, 1, ?, ?, ?, ?, ?)`
    ).run(
      id,
      title,
      company,
      siteInfo.normalizedUrl || companyWebsite,
      contactName,
      contactEmail || attendeesList[0] || '',
      'MetaMate Scheduler',
      JSON.stringify(attendeesList),
      finalMeetLink,
      finalMeetLink,
      dateTime,
      timeZone,
      durationMinutes,
      agentRole,
      language,
      focusModule,
      purpose,
      settings.requireHumanApproval ? 0 : 1,
      executionMode,
      JSON.stringify(briefing),
      purpose || `Scheduled session for ${company} (${language})`,
      nowIso()
    );

    logMeetingEvent(
      id,
      'session_scheduled',
      `Scheduled MetaMate (${agentRole} · ${language}) for "${title}" with ${company} at ${dateTime} (${timeZone}).`,
      'success'
    );

    const created = getMeetingById(id)!;
    broadcastWs('meeting:updated', created);

    let emailDispatch = null;
    if (body.sendInviteEmail !== false) {
      const shareOrigin = getShareableAppOrigin(req);
      let joinUrlOverride: string | undefined;
      if (created.meetLink.startsWith('/meet/')) {
        const roomSlug = normalizeRoomCodeSlug(created.meetLink);
        const token = createRoomInviteToken({
          roomCode: roomSlug,
          meetingId: created.id,
          meetingTitle: created.title,
          companyName: created.company,
          role: created.agentRole,
          language: created.language,
        });
        joinUrlOverride = `${shareOrigin}/meet/${roomSlug}?invite=${encodeURIComponent(token)}`;
      }
      emailDispatch = await sendMeetingInviteEmail(db, created, broadcastWs, {
        originUrl: shareOrigin,
        joinUrlOverride,
      });
    }

    res.status(201).json({ meeting: created, emailDispatch });
  });

  app.patch('/api/meetings/:id', (req, res) => {
    const { id } = req.params;
    const existing = getMeetingById(id);
    if (!existing) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const body = req.body || {};
    const nextStatus = body.status ? String(body.status) : existing.status;
    const nextApproved =
      body.humanApproved !== undefined ? (body.humanApproved ? 1 : 0) : existing.humanApproved ? 1 : 0;
    const nextAutoAttend =
      body.autoAttend !== undefined ? (body.autoAttend ? 1 : 0) : existing.autoAttend ? 1 : 0;

    if (nextStatus === 'Cancelled') {
      clearSessionTimers(id);
      db.prepare(
        `UPDATE meetings SET status = 'Cancelled', connection_status = 'Idle', auto_attend = 0, ended_at = ? WHERE id = ?`
      ).run(nowIso(), id);
      logMeetingEvent(id, 'meeting_cancelled', `Cancelled scheduled attendance for "${existing.title}".`, 'warning');
      void endMeetRoomByMeetingId(db, id, broadcastWs, {
        endedBy: 'Workspace Operator',
        reason: `Meeting "${existing.title}" was cancelled.`,
        dbStatus: 'Cancelled',
        connectionStatus: 'Ended',
        generateReport: false,
      });
      endLiveBridgeSessionByMeetingId(id, 'Workspace Operator', `Meeting "${existing.title}" was cancelled.`, 'Cancelled');
    } else {
      db.prepare('UPDATE meetings SET status = ?, human_approved = ?, auto_attend = ? WHERE id = ?').run(
        nextStatus,
        nextApproved,
        nextAutoAttend,
        id
      );
      if (nextStatus === 'Completed' && existing.status !== 'Completed') {
        void endMeetRoomByMeetingId(db, id, broadcastWs, {
          endedBy: 'Workspace Operator',
          reason: `Meeting "${existing.title}" finished.`,
          dbStatus: 'Completed',
          connectionStatus: 'Ended',
          generateReport: false,
        });
        endLiveBridgeSessionByMeetingId(id, 'Workspace Operator', `Meeting "${existing.title}" finished.`, 'Completed');
      }
    }

    const updated = getMeetingById(id);
    broadcastWs('meeting:updated', updated);

    // Phase 4 Module 1: Automatically generate post-meeting report on completion
    if (nextStatus === 'Completed' && existing.status !== 'Completed') {
      generateMeetingReportWithGemini(db, id, broadcastWs)
        .catch(() => persistFallbackMeetingReport(db, id, broadcastWs))
        .then((report) => {
          if (report && updated) {
            void dispatchCompletedMeetingToConnectedIntegrations(db, {
              meetingId: id,
              reportId: report.id,
              actor: 'MetaMate Auto-Reporter',
            });
            return sendPostMeetingReportEmail(db, updated, report, broadcastWs, {
              actor: 'MetaMate Auto-Reporter',
            });
          }
          return null;
        })
        .catch((err) => {
          console.error('[MetaMate Phase 4] Auto meeting report error:', err);
        });
    }

    res.json({ meeting: updated });
  });

  app.delete('/api/meetings/:id', (req, res) => {
    const { id } = req.params;
    clearSessionTimers(id);
    void endMeetRoomByMeetingId(db, id, broadcastWs, {
      endedBy: 'Workspace Operator',
      reason: 'Meeting removed by host.',
      dbStatus: 'Cancelled',
      connectionStatus: 'Ended',
      generateReport: false,
    });
    endLiveBridgeSessionByMeetingId(id, 'Workspace Operator', 'Meeting removed by host.', 'Cancelled');
    db.prepare('DELETE FROM meetings WHERE id = ?').run(id);
    broadcastWs('meeting:deleted', { id });
    res.json({ ok: true });
  });

  // Pre-Meeting Preparation Briefing
  app.post('/api/meetings/:id/prepare', async (req, res) => {
    const { id } = req.params;
    const meeting = getMeetingById(id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    const settings = getAgentSettingsRow();
    const companyWebsite = String(req.body?.companyWebsite || meeting.companyWebsite || '');
    const productModules = Array.isArray(req.body?.productModules)
      ? req.body.productModules.map(String)
      : undefined;

    db.prepare('UPDATE meetings SET connection_status = ? WHERE id = ?').run('Preparing', id);
    broadcastWs('meeting:updated', getMeetingById(id));

    const siteInfo = await inspectCompanyWebsiteSafe(companyWebsite);
    const briefing = buildBriefingObject(id, {
      company: meeting.company,
      companyWebsite: siteInfo.normalizedUrl || companyWebsite,
      websiteSummary: siteInfo.summary,
      purpose: meeting.purpose || meeting.title,
      focusModule: meeting.focusModule,
      role: meeting.agentRole,
      displayName: settings.displayName,
      introTemplate: settings.introductionMessage,
      productModules,
    });

    db.prepare(
      'UPDATE meetings SET company_website = ?, briefing_json = ?, connection_status = ? WHERE id = ?'
    ).run(
      siteInfo.normalizedUrl || companyWebsite,
      JSON.stringify(briefing),
      meeting.status === 'Scheduled' ? 'Idle' : meeting.connectionStatus,
      id
    );

    logMeetingEvent(
      id,
      'briefing_prepared',
      `Prepared pre-meeting briefing for ${meeting.company} (${briefing.suggestedDiscussionPoints.length} discussion points).`,
      'success'
    );

    const updated = getMeetingById(id);
    broadcastWs('meeting:updated', updated);
    res.json({ meeting: updated, briefing });
  });

  // Launch / Stop / Emergency Disconnect
  app.post('/api/meetings/:id/launch', (req, res) => {
    const result = launchMeetingSession(req.params.id, 'manual');
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ meeting: result.meeting });
  });

  app.post('/api/meetings/:id/stop', (req, res) => {
    const updated = stopMeetingSession(req.params.id, 'manual_stop');
    if (!updated) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    res.json({ meeting: updated });
  });

  app.post('/api/meetings/emergency-stop', (_req, res) => {
    const activeRows = db
      .prepare(`SELECT id FROM meetings WHERE status = 'In Progress'`)
      .all() as Array<{ id: string }>;
    const stopped: unknown[] = [];
    for (const row of activeRows) {
      const m = stopMeetingSession(row.id, 'emergency_disconnect');
      if (m) stopped.push(m);
    }
    void endAllActiveMeetRooms(db, broadcastWs, 'Emergency Disconnect');
    endAllLiveBridgeSessions('Emergency Disconnect');
    db.prepare('UPDATE agent_settings SET auto_attend_enabled = 0, updated_at = ? WHERE id = 1').run(
      nowIso()
    );
    broadcastWs('session:emergency_stop', { count: stopped.length });
    broadcastWs('agent:updated', getAgentSettingsRow());
    res.json({ stoppedCount: stopped.length, autoAttendDisabled: true });
  });

  // Meeting Event Logs
  app.get('/api/logs', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM meeting_events ORDER BY created_at DESC LIMIT 60')
      .all() as Array<Record<string, unknown>>;
    res.json({ logs: rows.map(mapEventLogRow) });
  });

  // -------------------------------------------------------------------------
  // PHASE 3: Token Usage & Telemetry
  // -------------------------------------------------------------------------
  app.get('/api/usage', (_req, res) => {
    res.json(getAiUsageSummary(db));
  });

  app.get('/api/roles/strategies', (_req, res) => {
    res.json({ strategies: ROLE_STRATEGIES });
  });

  // -------------------------------------------------------------------------
  // PHASE 3 MODULE 1: Automatic Product Intelligence & Vector RAG
  // -------------------------------------------------------------------------
  app.get('/api/product-intelligence/companies', (_req, res) => {
    res.json({
      companies: listCompaniesProducts(db),
      history: listCrawlHistory(db),
    });
  });

  app.post('/api/product-intelligence/crawl', async (req, res) => {
    const { websiteUrl, companyId, autoRefreshHours } = req.body || {};
    if (!websiteUrl || typeof websiteUrl !== 'string') {
      res.status(400).json({ error: 'A valid public website URL is required.' });
      return;
    }
    try {
      const result = await crawlAndIndexCompanyWebsite(db, {
        websiteUrl,
        companyId: typeof companyId === 'string' ? companyId : undefined,
        autoRefreshHours: Number(autoRefreshHours) || 168,
      });
      broadcastWs('product_intelligence:updated', result.company);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Website crawl and indexing failed.',
      });
    }
  });

  app.post('/api/product-intelligence/rag-query', async (req, res) => {
    const { companyId, question } = req.body || {};
    if (!companyId || !question || typeof question !== 'string') {
      res.status(400).json({ error: 'companyId and question are required.' });
      return;
    }
    try {
      const result = await answerQuestionWithRag(db, String(companyId), question.trim());
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'RAG knowledge query failed.',
      });
    }
  });

  app.delete('/api/product-intelligence/companies/:id', (req, res) => {
    const { id } = req.params;
    if (id === 'co-metamate-self') {
      res.status(400).json({ error: 'Built-in MetaMate Self-Selling profile cannot be deleted.' });
      return;
    }
    db.prepare('DELETE FROM knowledge_chunks WHERE company_id = ?').run(id);
    db.prepare('DELETE FROM crawl_history WHERE company_id = ?').run(id);
    db.prepare('DELETE FROM companies_products WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // PHASE 3 MODULES 2, 3, 5: Live Meeting Audio, Screen, Voice & Brain
  // -------------------------------------------------------------------------
  app.get('/api/live/session/:meetingId', (req, res) => {
    const { meetingId } = req.params;
    res.json({
      meetingId,
      controls: getLiveControlState(db, meetingId),
      transcripts: listMeetingTranscripts(db, meetingId, 80),
      latestScreen: getLatestScreenAnalysis(db, meetingId),
      decisions: listRecentBrainDecisions(db, meetingId, 15),
      approvals: listApprovals(db, meetingId),
    });
  });

  app.patch('/api/live/session/:meetingId/controls', (req, res) => {
    const { meetingId } = req.params;
    const body = req.body || {};
    const updated = updateLiveControlState(db, meetingId, {
      agentPaused: body.agentPaused !== undefined ? Boolean(body.agentPaused) : undefined,
      humanTakeover: body.humanTakeover !== undefined ? Boolean(body.humanTakeover) : undefined,
      browserStopped: body.browserStopped !== undefined ? Boolean(body.browserStopped) : undefined,
      consentConfirmed: body.consentConfirmed !== undefined ? Boolean(body.consentConfirmed) : undefined,
      selfSellingMode: body.selfSellingMode !== undefined ? Boolean(body.selfSellingMode) : undefined,
      activeCompanyId: typeof body.activeCompanyId === 'string' ? body.activeCompanyId : undefined,
    });
    broadcastWs('live:controls_updated', updated);
    res.json({ controls: updated });
  });

  app.post('/api/live/transcribe', async (req, res) => {
    const { meetingId, audioBase64, mimeType, speaker, consentConfirmed } = req.body || {};
    if (!meetingId || !audioBase64) {
      res.status(400).json({ error: 'meetingId and audioBase64 are required.' });
      return;
    }
    try {
      const result = await transcribeMeetingAudio(db, {
        meetingId: String(meetingId),
        audioBase64: String(audioBase64),
        mimeType: String(mimeType || 'audio/webm'),
        speaker: speaker ? String(speaker) : 'Prospect',
        consentConfirmed: Boolean(consentConfirmed),
      });
      broadcastWs('live:transcript', result.transcript);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Live audio transcription failed.',
      });
    }
  });

  app.post('/api/live/transcript-turn', (req, res) => {
    const { meetingId, speaker, speakerRole, text } = req.body || {};
    if (!meetingId || !text || typeof text !== 'string') {
      res.status(400).json({ error: 'meetingId and text are required.' });
      return;
    }
    const roleAllowed = ['prospect', 'agent', 'human_rep', 'system'].includes(String(speakerRole))
      ? (String(speakerRole) as 'prospect' | 'agent' | 'human_rep' | 'system')
      : 'human_rep';
    const turn = appendTranscriptTurn(db, {
      meetingId: String(meetingId),
      speaker: String(speaker || 'Human Rep'),
      speakerRole: roleAllowed,
      text: text.trim(),
      sourceMode: roleAllowed === 'human_rep' ? 'takeover' : 'text',
    });
    broadcastWs('live:transcript', turn);
    res.json({ transcript: turn });
  });

  app.post('/api/live/analyze-screen', async (req, res) => {
    const { meetingId, companyId, imageBase64, mimeType, changePercent, consentConfirmed } = req.body || {};
    if (!meetingId || !imageBase64) {
      res.status(400).json({ error: 'meetingId and imageBase64 are required.' });
      return;
    }
    try {
      const analysis = await analyzeSharedScreenFrame(db, {
        meetingId: String(meetingId),
        companyId: String(companyId || 'co-cloudstack'),
        imageBase64: String(imageBase64),
        mimeType: String(mimeType || 'image/jpeg'),
        changePercent: Number(changePercent || 0),
        consentConfirmed: Boolean(consentConfirmed),
      });
      broadcastWs('live:screen_analyzed', analysis);
      res.json({ analysis });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Shared screen analysis failed.',
      });
    }
  });

  app.post('/api/live/speak', async (req, res) => {
    const { text, voiceProfile, role, language } = req.body || {};
    if (!text || typeof text !== 'string') {
      res.status(400).json({ error: 'text is required for speech synthesis.' });
      return;
    }
    try {
      const result = await synthesizeNaturalVoice(db, {
        text,
        voiceProfile: voiceProfile ? String(voiceProfile) : undefined,
        role: role ? String(role) : undefined,
        language: language ? String(language) : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Voice synthesis failed.',
      });
    }
  });

  app.post('/api/live/brain', async (req, res) => {
    const {
      meetingId,
      companyId,
      utterance,
      speaker,
      role,
      selfSellingMode,
      demoContext,
      responseSpeed,
      appendProspectTurn,
    } = req.body || {};
    if (!meetingId || !utterance || typeof utterance !== 'string') {
      res.status(400).json({ error: 'meetingId and utterance are required.' });
      return;
    }
    try {
      const result = await runConversationalBrain(db, {
        meetingId: String(meetingId),
        companyId: companyId ? String(companyId) : undefined,
        utterance: utterance.trim(),
        speaker: speaker ? String(speaker) : 'Prospect',
        role: role ? String(role) : undefined,
        selfSellingMode: Boolean(selfSellingMode),
        demoContext: demoContext ? String(demoContext) : undefined,
        responseSpeed: responseSpeed === 'balanced' ? 'balanced' : 'fast',
        appendProspectTurn: appendProspectTurn !== false,
        broadcast: broadcastWs,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Conversational brain failed to respond.',
      });
    }
  });

  // -------------------------------------------------------------------------
  // PHASE 3 MODULE 7: Human-in-the-Loop Approval Queue
  // -------------------------------------------------------------------------
  app.get('/api/approvals', (req, res) => {
    const meetingId = typeof req.query.meetingId === 'string' ? req.query.meetingId : undefined;
    res.json({ approvals: listApprovals(db, meetingId) });
  });

  app.post('/api/approvals/:id/resolve', (req, res) => {
    const { id } = req.params;
    const { decision, resolvedBy, note } = req.body || {};
    if (decision !== 'Approved' && decision !== 'Rejected') {
      res.status(400).json({ error: 'decision must be "Approved" or "Rejected".' });
      return;
    }
    const updated = resolveApprovalRequest(
      db,
      id,
      decision,
      String(resolvedBy || 'Workspace Operator'),
      note ? String(note) : undefined
    );
    if (!updated) {
      res.status(404).json({ error: 'Approval request not found.' });
      return;
    }
    broadcastWs('approval:resolved', updated);
    res.json({ approval: updated });
  });

  // -------------------------------------------------------------------------
  // PHASE 3 MODULE 4: Autonomous Software Demo Control Center
  // -------------------------------------------------------------------------
  app.get('/api/demo/apps', (_req, res) => {
    res.json({
      apps: listDemoApps(db),
      logs: listDemoActionLogs(db, undefined, 40),
    });
  });

  app.post('/api/demo/apps', (req, res) => {
    const { name, companyId, startUrl, loginUrl, username, password } = req.body || {};
    if (!name || !startUrl) {
      res.status(400).json({ error: 'Demo app name and startUrl are required.' });
      return;
    }
    try {
      const appRecord = createDemoApp(db, {
        name: String(name),
        companyId: String(companyId || 'co-cloudstack'),
        startUrl: String(startUrl),
        loginUrl: loginUrl ? String(loginUrl) : '',
        username: username ? String(username) : '',
        password: password ? String(password) : '',
      });
      broadcastWs('demo:apps_updated', listDemoApps(db));
      res.status(201).json({ app: appRecord, apps: listDemoApps(db) });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to register demo application.',
      });
    }
  });

  app.post('/api/demo/execute-step', (req, res) => {
    const { demoAppId, workflowId, stepIndex, actionType, targetLabel, targetUrl, voiceNarration, meetingId } =
      req.body || {};
    if (!demoAppId || !targetUrl) {
      res.status(400).json({ error: 'demoAppId and targetUrl are required.' });
      return;
    }
    try {
      const result = executeDemoStepSafe(db, {
        demoAppId: String(demoAppId),
        workflowId: workflowId ? String(workflowId) : undefined,
        stepIndex: Number(stepIndex || 0),
        actionType: String(actionType || 'navigate'),
        targetLabel: String(targetLabel || 'Demo Step'),
        targetUrl: String(targetUrl),
        voiceNarration: String(voiceNarration || ''),
        meetingId: meetingId ? String(meetingId) : undefined,
        broadcast: broadcastWs,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Demo step execution blocked.',
      });
    }
  });

  app.post('/api/demo/emergency-stop', (_req, res) => {
    const result = emergencyStopAllBrowserAutomation(db, broadcastWs);
    res.json(result);
  });

  // -------------------------------------------------------------------------
  // PHASE 3 MODULE 6: Gemini Autonomous Sales Intelligence
  // -------------------------------------------------------------------------
  app.get('/api/sales-intelligence/latest', (_req, res) => {
    res.json({ analysis: getLatestSalesIntelligence(db) });
  });

  app.post('/api/sales-intelligence/analyze', async (req, res) => {
    try {
      const analysis = await analyzeWorkspaceSalesIntelligence(db, {
        leads: Array.isArray(req.body?.leads) ? req.body.leads : [],
        reports: Array.isArray(req.body?.reports) ? req.body.reports : [],
      });
      broadcastWs('sales_intelligence:updated', analysis);
      res.json({ analysis });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Sales intelligence analysis failed.',
      });
    }
  });

  // -------------------------------------------------------------------------
  // PHASE 4: AI Reporting, Sales Analytics, BI, Leads, Scheduler & Audit Logs
  // -------------------------------------------------------------------------
  app.get('/api/phase4/executive-overview', (req, res) => {
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 90));
    res.json(getExecutiveOverviewAnalytics(db, days));
  });

  app.get('/api/phase4/meeting-reports', (_req, res) => {
    res.json({ reports: listMeetingReports(db) });
  });

  app.post('/api/phase4/meeting-reports/generate', async (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager', 'Analyst'])) return;
    const { meetingId } = req.body || {};
    if (!meetingId || typeof meetingId !== 'string') {
      res.status(400).json({ error: 'meetingId is required.' });
      return;
    }
    try {
      const report = await generateMeetingReportWithGemini(db, meetingId, broadcastWs);
      res.json({ report });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to generate meeting report.',
      });
    }
  });

  app.get('/api/phase4/leads', (_req, res) => {
    res.json({ leads: listCrmLeads(db) });
  });

  app.post('/api/phase4/leads', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager'])) return;
    const body = req.body || {};
    if (!body.companyName || !body.contactName) {
      res.status(400).json({ error: 'companyName and contactName are required.' });
      return;
    }
    const lead = createCrmLead(
      db,
      {
        ...body,
        actorRole: getRequestRole(req),
      },
      broadcastWs
    );
    res.status(201).json({ lead });
  });

  app.patch('/api/phase4/leads/:id', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager'])) return;
    const updated = updateCrmLead(db, req.params.id, {
      ...(req.body || {}),
      actorRole: getRequestRole(req),
    });
    if (!updated) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    res.json({ lead: updated });
  });

  app.post('/api/phase4/leads/:id/draft-email', async (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager', 'Analyst'])) return;
    try {
      const result = await draftFollowUpEmailWithGemini(db, req.params.id);
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to draft follow-up email.',
      });
    }
  });

  app.post('/api/phase4/leads/:id/approve-email', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager'])) return;
    const actor = String(req.body?.actor || 'Workspace Operator');
    const updated = approveLeadDraftEmail(db, req.params.id, actor, getRequestRole(req));
    if (!updated) {
      res.status(404).json({ error: 'Lead or draft email not found.' });
      return;
    }
    res.json({ lead: updated });
  });

  app.get('/api/phase4/team-performance', (req, res) => {
    const team = typeof req.query.team === 'string' ? req.query.team : 'All';
    res.json(getTeamPerformance(db, team));
  });

  app.get('/api/phase4/agent-analytics', (_req, res) => {
    res.json(getAiAgentAnalytics(db));
  });

  app.post('/api/phase4/bi/ask', async (req, res) => {
    const { question } = req.body || {};
    if (!question || typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'A business intelligence question is required.' });
      return;
    }
    try {
      const answer = await askBusinessIntelligenceAnalyst(db, question.trim());
      res.json(answer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Business Intelligence analyst query failed.',
      });
    }
  });

  app.post('/api/phase4/reports/compile', (req, res) => {
    const { reportType, meetingId, dateRangeLabel } = req.body || {};
    const validType = REPORT_TYPES.includes(reportType)
      ? (reportType as Phase4ReportType)
      : 'Executive Business Report';
    const payload = compileReportPayload(db, validType, {
      meetingId: typeof meetingId === 'string' ? meetingId : undefined,
      dateRangeLabel: typeof dateRangeLabel === 'string' ? dateRangeLabel : undefined,
    });
    res.json({ payload });
  });

  app.get('/api/phase4/schedules', (_req, res) => {
    res.json(listReportSchedules(db));
  });

  app.post('/api/phase4/schedules', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager', 'Analyst'])) return;
    const body = req.body || {};
    if (!body.name || !body.reportType) {
      res.status(400).json({ error: 'Schedule name and reportType are required.' });
      return;
    }
    const result = createReportSchedule(db, {
      name: String(body.name),
      reportType: REPORT_TYPES.includes(body.reportType) ? body.reportType : 'Executive Business Report',
      cadence: ['Daily', 'Weekly', 'Monthly', 'Custom'].includes(body.cadence) ? body.cadence : 'Weekly',
      exportFormat: ['PDF', 'CSV', 'Excel'].includes(body.exportFormat) ? body.exportFormat : 'PDF',
      deliveryEmail: body.deliveryEmail ? String(body.deliveryEmail) : '',
      emailAuthorized: Boolean(body.emailAuthorized),
      customStartDate: body.customStartDate ? String(body.customStartDate) : undefined,
      customEndDate: body.customEndDate ? String(body.customEndDate) : undefined,
      actor: body.actor ? String(body.actor) : 'Workspace Operator',
      actorRole: getRequestRole(req),
    });
    res.status(201).json(result);
  });

  app.post('/api/phase4/schedules/run', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager', 'Analyst'])) return;
    const body = req.body || {};
    const validType = REPORT_TYPES.includes(body.reportType)
      ? (body.reportType as Phase4ReportType)
      : 'Executive Business Report';
    const result = runReportNow(db, {
      scheduleId: body.scheduleId ? String(body.scheduleId) : undefined,
      reportType: validType,
      exportFormat: ['PDF', 'CSV', 'Excel'].includes(body.exportFormat) ? body.exportFormat : 'PDF',
      dateRangeLabel: body.dateRangeLabel ? String(body.dateRangeLabel) : 'Current Period',
      recipientEmail: body.recipientEmail ? String(body.recipientEmail) : '',
      emailAuthorized: Boolean(body.emailAuthorized),
      triggerMode: 'Manual',
      actor: body.actor ? String(body.actor) : 'Workspace Operator',
      actorRole: getRequestRole(req),
    });
    res.json(result);
  });

  app.get('/api/phase4/alerts', (_req, res) => {
    res.json({ alerts: listAlerts(db), rules: listAlertRules(db) });
  });

  app.patch('/api/phase4/alerts/:id', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager', 'Analyst'])) return;
    const status = req.body?.status === 'Resolved' ? 'Resolved' : 'Acknowledged';
    const alert = updateAlertStatus(
      db,
      req.params.id,
      status,
      String(req.body?.actor || 'Workspace Operator'),
      getRequestRole(req)
    );
    if (!alert) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    res.json({ alert });
  });

  app.patch('/api/phase4/alert-rules/:id', (req, res) => {
    if (!requireWriteRole(req, res, ['Admin', 'Sales Manager'])) return;
    const rules = updateAlertRule(db, req.params.id, {
      enabled: req.body?.enabled !== undefined ? Boolean(req.body.enabled) : undefined,
      thresholdValue: req.body?.thresholdValue !== undefined ? Number(req.body.thresholdValue) : undefined,
      severity: req.body?.severity ? String(req.body.severity) : undefined,
      actor: req.body?.actor ? String(req.body.actor) : 'Workspace Admin',
      actorRole: getRequestRole(req),
    });
    if (!rules) {
      res.status(404).json({ error: 'Alert rule not found.' });
      return;
    }
    res.json({ rules });
  });

  app.get('/api/phase4/audit-logs', (req, res) => {
    const limit = Math.min(250, Math.max(10, Number(req.query.limit) || 100));
    res.json({ logs: listAuditLogs(db, limit) });
  });

  // -------------------------------------------------------------------------
  // LIVE MEETING CONSOLE: Real Diagnostics, Session Init & Gemini Live Bridge
  // -------------------------------------------------------------------------
  app.get('/api/live-console/diagnostics', (_req, res) => {
    const geminiReady = isGeminiConfigured();
    const chromiumPath = resolveChromiumExecutablePath();
    const serverPlaywrightReady = Boolean(chromiumPath);
    res.json({
      runtime: 'node-playwright-gemini-live',
      platform: process.platform,
      geminiApiConfigured: geminiReady,
      geminiLiveModel: 'gemini-4-live',
      serverPlaywrightBotAvailable: serverPlaywrightReady,
      chromiumExecutable: serverPlaywrightReady ? 'Google Chrome for Testing (Playwright)' : null,
      botProfileSaved: hasSavedBotProfile(),
      playwrightDesktopAvailable: false,
      playwrightReason: serverPlaywrightReady
        ? 'Real Playwright Chromium is pre-installed on this server and ready to open Google Meet directly, click "Ask to join" as MetaMate AI, stream live viewport screenshots, and bridge bidirectional WebRTC audio directly with Gemini Live API.'
        : 'Server Chromium binary not detected. Start the local Windows FastAPI engine (http://127.0.0.1:8000) or use Browser Media Bridge.',
      virtualAudioRoutingAvailable: serverPlaywrightReady,
      browserMediaBridgeAvailable: true,
      availableVoices: AVAILABLE_LIVE_VOICES,
      availableLanguages: SUPPORTED_SPEECH_LANGUAGES,
      mandatoryIntroduction: MANDATORY_AI_INTRODUCTION,
      recommendedLocalBackendUrl: 'http://127.0.0.1:8000',
      timestamp: nowIso(),
    });
  });

  // -------------------------------------------------------------------------
  // EMAIL DISPATCHES & PANEL CENTER HUMAN ESCALATION ENDPOINTS
  // -------------------------------------------------------------------------
  app.get('/api/emails', (req, res) => {
    const meetingId = typeof req.query.meetingId === 'string' ? req.query.meetingId : undefined;
    res.json({ emails: listEmailDispatches(db, meetingId, 60) });
  });

  app.post('/api/meetings/:id/send-invites', async (req, res) => {
    const meeting = getMeetingById(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const extraRecipients = normalizeEmailList([
      Array.isArray(req.body?.recipients)
        ? req.body.recipients
        : typeof req.body?.recipients === 'string'
          ? req.body.recipients
          : [],
    ]);
    const shareOrigin = getShareableAppOrigin(req);
    let joinUrlOverride: string | undefined;
    if (meeting.meetLink.startsWith('/meet/')) {
      const roomSlug = normalizeRoomCodeSlug(meeting.meetLink);
      const token = createRoomInviteToken({
        roomCode: roomSlug,
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        companyName: meeting.company,
        role: meeting.agentRole,
        language: meeting.language,
      });
      joinUrlOverride = `${shareOrigin}/meet/${roomSlug}?invite=${encodeURIComponent(token)}`;
    }
    const dispatch = await sendMeetingInviteEmail(db, meeting, broadcastWs, {
      extraRecipients,
      originUrl: shareOrigin,
      joinUrlOverride,
      actor: String(req.body?.actor || 'Workspace Operator'),
    });
    res.json({ emailDispatch: dispatch });
  });

  app.post('/api/meetings/:id/send-report-email', async (req, res) => {
    const meeting = getMeetingById(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    try {
      const existingReports = listMeetingReports(db);
      let report = existingReports.find((r) => r.meetingId === meeting.id);
      if (!report) {
        try {
          report = await generateMeetingReportWithGemini(db, meeting.id, broadcastWs);
        } catch {
          report = persistFallbackMeetingReport(db, meeting.id, broadcastWs);
        }
      }
      const extraRecipients = normalizeEmailList([
        Array.isArray(req.body?.recipients)
          ? req.body.recipients
          : typeof req.body?.recipients === 'string'
            ? req.body.recipients
            : [],
      ]);
      const dispatch = await sendPostMeetingReportEmail(db, meeting, report, broadcastWs, {
        extraRecipients,
        actor: String(req.body?.actor || 'Workspace Operator'),
      });
      res.json({ report, emailDispatch: dispatch });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to send post-meeting report email.',
      });
    }
  });

  app.get('/api/human-requests', (_req, res) => {
    res.json({ requests: listHumanJoinRequests(db, 40) });
  });

  app.post('/api/human-requests/:id/resolve', (req, res) => {
    const decision = req.body?.decision === 'Declined' ? 'Declined' : 'Accepted';
    const actorName = String(req.body?.actorName || 'Panel Center Specialist').trim();
    const updated = resolveHumanJoinRequest(db, req.params.id, decision, actorName, broadcastWs);
    if (!updated) {
      res.status(404).json({ error: 'Human join request not found.' });
      return;
    }
    res.json({ request: updated });
  });

  app.post('/api/live-console/launch-scheduled', (req, res) => {
    const meetingId = String(req.body?.meetingId || '').trim();
    if (!meetingId) {
      res.status(400).json({ error: 'meetingId is required.' });
      return;
    }
    const meeting = getMeetingById(meetingId);
    if (!meeting) {
      res.status(404).json({ error: 'Scheduled meeting not found.' });
      return;
    }

    const settings = getAgentSettingsRow();
    const role = ROLE_STRATEGIES[String(req.body?.agentRole || meeting.agentRole || '')]
      ? String(req.body?.agentRole || meeting.agentRole)
      : 'Sales Manager';
    const language = normalizeSpeechLanguage(
      req.body?.language || meeting.language || settings.preferredLanguage
    );
    const voiceName = String(req.body?.voiceName || 'Kore').trim();
    const companyId = String(req.body?.companyId || 'co-metamate-self').trim();

    const isGoogleMeet = /^https:\/\/meet\.google\.com\//i.test(meeting.meetLink || '');
    if (isGoogleMeet && req.body?.mode !== 'instant_room') {
      const validation = validateGoogleMeetUrl(meeting.meetLink);
      if (!validation.valid) {
        res.status(400).json({ error: validation.reason || 'Invalid scheduled Google Meet URL.' });
        return;
      }
      db.prepare(
        `UPDATE meetings SET status = 'In Progress', connection_status = 'Awaiting Media Bridge', agent_role = ?, language = ?, started_at = COALESCE(started_at, ?) WHERE id = ?`
      ).run(role, language, nowIso(), meeting.id);
      const updated = getMeetingById(meeting.id);
      broadcastWs('meeting:updated', updated);
      res.json({
        mode: 'google_meet',
        meeting: updated,
        normalizedUrl: validation.normalizedUrl,
        meetingCode: validation.meetingCode,
        role,
        language,
        voiceName,
      });
      return;
    }

    const room = createInstantMeetRoom(db, {
      meetingName: meeting.title,
      companyId,
      agentRole: role,
      voiceName,
      language,
      scheduledMeetingId: meeting.id,
    });
    const updated = getMeetingById(meeting.id);
    broadcastWs('meeting:updated', updated);
    const roomState = serializeRoomState(room);
    res.json({
      mode: 'instant_room',
      roomCode: room.roomCode,
      roomPath: `/meet/${room.roomCode}`,
      shareUrl: `${getShareableAppOrigin(req)}/meet/${room.roomCode}?invite=${encodeURIComponent(roomState.inviteToken)}`,
      meetingId: room.meetingId,
      meeting: updated,
      room: roomState,
      role,
      language,
      voiceName,
    });
  });

  app.post('/api/live-console/sessions', (req, res) => {
    const body = req.body || {};
    const meetUrl = String(body.meetLink || '');
    const validation = validateGoogleMeetUrl(meetUrl);
    if (!validation.valid) {
      res.status(400).json({ error: validation.reason || 'Invalid Google Meet URL.' });
      return;
    }

    const meetingName = String(body.meetingName || 'Live Product Demonstration').trim().slice(0, 140);
    const companyId = String(body.companyId || 'co-metamate-self').trim();
    const role = ROLE_STRATEGIES[String(body.agentRole || '')] ? String(body.agentRole) : 'Sales Manager';
    const voiceName = String(body.voiceName || 'Kore').trim();
    const companies = listCompaniesProducts(db);
    const matchedCompany = companies.find((c) => c.id === companyId) || companies[0];

    const meetingId = `mtg-live-${crypto.randomUUID().slice(0, 8)}`;
    const startedAt = nowIso();
    const briefing = buildBriefingObject(meetingId, {
      company: matchedCompany?.name || 'Prospect Session',
      companyWebsite: matchedCompany?.websiteUrl || '',
      websiteSummary: matchedCompany?.profile.overview || 'Real-time autonomous meeting session.',
      purpose: meetingName,
      focusModule: matchedCompany?.profile.softwareModules[0]?.name || 'Core Product Walkthrough',
      role,
      displayName: `MetaMate AI (${role})`,
      introTemplate: MANDATORY_AI_INTRODUCTION,
    });

    db.prepare(
      `INSERT INTO meetings (
        id, title, company, company_website, contact_name, contact_email, organizer,
        attendees_json, meet_link, normalized_meet_link, date_time, time_zone,
        duration_minutes, status, connection_status, agent_role, focus_module,
        purpose, source, calendar_event_id, auto_attend, human_approved,
        execution_mode, started_at, briefing_json, notes, created_at
      ) VALUES (?, ?, ?, ?, 'Live Meeting Host', 'host@meeting.local', 'Live Console', '[]', ?, ?, ?, 'UTC', 45, 'In Progress', 'Awaiting Media Bridge', ?, ?, ?, 'live_console', NULL, 0, 1, 'gemini_live_bridge', ?, ?, ?, ?)`
    ).run(
      meetingId,
      meetingName,
      matchedCompany?.name || 'Live Prospect',
      matchedCompany?.websiteUrl || '',
      validation.normalizedUrl,
      validation.normalizedUrl,
      startedAt.slice(0, 16),
      role,
      matchedCompany?.profile.softwareModules[0]?.name || 'Product Walkthrough',
      meetingName,
      startedAt,
      JSON.stringify(briefing),
      `Live Meeting Console session (voice: ${voiceName}).`,
      startedAt
    );

    logMeetingEvent(
      meetingId,
      'live_console_initialized',
      `Initialized real-time session for ${validation.normalizedUrl} as ${role} (voice: ${voiceName}).`,
      'info'
    );

    const createdMeeting = getMeetingById(meetingId);
    broadcastWs('meeting:updated', createdMeeting);

    res.status(201).json({
      meeting: createdMeeting,
      normalizedUrl: validation.normalizedUrl,
      meetingCode: validation.meetingCode,
      companyId: matchedCompany?.id || companyId,
      role,
      voiceName,
      mandatoryIntroduction: MANDATORY_AI_INTRODUCTION,
    });
  });

  // -------------------------------------------------------------------------
  // INSTANT METAMATE LIVE MEETING ROOMS (Multi-Participant WebRTC + Live AI)
  // -------------------------------------------------------------------------
  app.post('/api/meet-rooms', async (req, res) => {
    const body = req.body || {};
    const settings = getAgentSettingsRow();
    const room = createInstantMeetRoom(db, {
      meetingName: String(body.meetingName || 'Live Product Demonstration'),
      companyId: String(body.companyId || 'co-metamate-self'),
      agentRole: String(body.agentRole || settings.role || 'Sales Manager'),
      voiceName: String(body.voiceName || 'Kore'),
      language: normalizeSpeechLanguage(body.language || settings.preferredLanguage),
      scheduledMeetingId: body.scheduledMeetingId ? String(body.scheduledMeetingId) : undefined,
      contactName: body.contactName ? String(body.contactName) : undefined,
      contactEmail: body.contactEmail ? String(body.contactEmail) : undefined,
      attendees: Array.isArray(body.attendees)
        ? body.attendees.map(String)
        : typeof body.attendees === 'string'
          ? normalizeEmailList([body.attendees])
          : [],
    });
    const createdMeeting = getMeetingById(room.meetingId);
    broadcastWs('meeting:updated', createdMeeting);

    const roomState = serializeRoomState(room);
    const shareOrigin = getShareableAppOrigin(req);
    const signedShareUrl = `${shareOrigin}/meet/${room.roomCode}?invite=${encodeURIComponent(roomState.inviteToken)}`;
    let emailDispatch = null;
    if (createdMeeting && (body.sendInvites || body.contactEmail || (Array.isArray(body.attendees) && body.attendees.length > 0))) {
      emailDispatch = await sendMeetingInviteEmail(db, createdMeeting, broadcastWs, {
        originUrl: shareOrigin,
        joinUrlOverride: signedShareUrl,
        actor: 'Live Meeting Console',
      });
    }

    res.status(201).json({
      roomCode: room.roomCode,
      roomPath: `/meet/${room.roomCode}`,
      shareUrl: signedShareUrl,
      meetingId: room.meetingId,
      meeting: createdMeeting,
      room: roomState,
      emailDispatch,
    });
  });

  app.get('/api/meet-rooms/:code', (req, res) => {
    const inviteToken = typeof req.query.invite === 'string' ? req.query.invite : undefined;
    const { room } = getOrRestoreMeetRoom(req.params.code, db, inviteToken);
    if (!room) {
      res.status(404).json({ error: 'Meeting room not found or expired.' });
      return;
    }
    res.json({ room: serializeRoomState(room) });
  });

  // -------------------------------------------------------------------------
  // PHASE 3 ENTERPRISE INTEGRATIONS CENTER & ROADMAP NOTIFICATIONS
  // -------------------------------------------------------------------------
  app.get('/api/integrations', (req, res) => {
    const emailQuery = typeof req.query.email === 'string' ? req.query.email : undefined;
    const preferences = getAllAvailableIntegrationPreferences(db);
    const calCountRow = db.prepare('SELECT COUNT(*) as cnt FROM calendar_events').get() as {
      cnt: number;
    };
    const latestCalRow = db
      .prepare('SELECT synced_at FROM calendar_events ORDER BY synced_at DESC LIMIT 1')
      .get() as { synced_at?: string } | undefined;
    const settings = getAgentSettingsRow();
    const smtpConfigured = Boolean(
      process.env.SMTP_HOST?.trim() &&
        process.env.SMTP_USER?.trim() &&
        process.env.SMTP_PASS?.trim()
    );
    const emailCounts = db
      .prepare('SELECT COUNT(*) as cnt FROM email_dispatches')
      .get() as { cnt: number };

    const countsByIntegration = getWaitlistCountsByIntegration(db);

    const availableIntegrations = [
      {
        id: 'google_calendar' as const,
        name: INTEGRATION_ADAPTERS.google_calendar.name,
        category: INTEGRATION_ADAPTERS.google_calendar.category,
        description:
          'Least-privilege OAuth 2.0 connection that syncs calendar events, detects Google Meet links, and imports approved meetings.',
        authType: 'OAuth 2.0',
        minimumScopes: [...INTEGRATION_ADAPTERS.google_calendar.minimumScopes],
        capabilities: INTEGRATION_ADAPTERS.google_calendar.getCapabilities(),
        operational: true,
        syncedEventCount: Number(calCountRow.cnt || 0),
        lastSyncedAt: latestCalRow?.synced_at ? String(latestCalRow.synced_at) : null,
        preferences: preferences.google_calendar,
      },
      {
        id: 'google_meet' as const,
        name: INTEGRATION_ADAPTERS.google_meet.name,
        category: INTEGRATION_ADAPTERS.google_meet.category,
        description:
          'Real-time conference execution via domain-allowlisted Google Meet sessions and instant MetaMate browser rooms.',
        authType: 'Domain Allowlist & Bridge',
        minimumScopes: [...INTEGRATION_ADAPTERS.google_meet.minimumScopes],
        capabilities: INTEGRATION_ADAPTERS.google_meet.getCapabilities(),
        operational: true,
        autoAttendEnabled: settings.autoAttendEnabled,
        requireHumanApproval: settings.requireHumanApproval,
        maxDurationMinutes: settings.maxDurationMinutes,
        playwrightReady: Boolean(resolveChromiumExecutablePath()),
        preferences: preferences.google_meet,
      },
      {
        id: 'workspace_email' as const,
        name: INTEGRATION_ADAPTERS.workspace_email.name,
        category: INTEGRATION_ADAPTERS.workspace_email.category,
        description:
          'Automatic scheduling invitations and post-demonstration report emails backed by server-side SMTP or Workspace Outbox.',
        authType: smtpConfigured ? 'SMTP Configured' : 'Workspace Outbox Mode',
        minimumScopes: [...INTEGRATION_ADAPTERS.workspace_email.minimumScopes],
        capabilities: INTEGRATION_ADAPTERS.workspace_email.getCapabilities(),
        operational: true,
        smtpConfigured,
        totalDispatches: Number(emailCounts.cnt || 0),
        preferences: preferences.workspace_email,
      },
    ];

    const phase3Integrations = PHASE3_INTEGRATIONS.map((item) => ({
      ...item,
      waitlistCount: countsByIntegration[item.id] ?? 0,
    }));

    const phase3Connections = listPhase3Connections(db);
    const syncedItems = listSyncedItemsForProvider(db);

    res.json({
      availableIntegrations,
      phase3Integrations,
      phase3Connections,
      syncedItems,
      subscriptions: listWaitlistSubscriptions(db, emailQuery),
      activityLogs: listIntegrationActivityLogs(db, 40),
    });
  });

  // OAuth 2.0 Authorization URL Generator for Phase 3 Providers
  const OAUTH_STATE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  const OAUTH_SESSION_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const enforceMutationOriginIfBrowser = (req: express.Request, res: express.Response): boolean => {
    const originHeader = req.headers.origin;
    const hasSessionCookie = Boolean(req.cookies?.[SESSION_COOKIE_NAME]);
    if (hasSessionCookie && originHeader && !isAllowedRequestOrigin(originHeader)) {
      res.status(403).json({ error: 'Forbidden origin for authenticated integration request.' });
      return false;
    }
    return true;
  };

  app.get('/api/integrations/oauth/:provider/url', (req, res) => {
    const provider = String(req.params.provider || '').trim() as Phase3IntegrationId;
    if (!isPhase3IntegrationId(provider)) {
      res.status(404).json({ error: 'Integration provider not found.' });
      return;
    }

    const preview = buildProviderAuthorizationUrl(provider, 'pending');
    if (!preview.ok) {
      res.status(preview.code).json({
        error: preview.error,
        missingEnvVars: preview.missingEnvVars,
        redirectUri: preview.redirectUri,
      });
      return;
    }

    const { state, nonce } = createOAuthState({
      provider,
      redirectUri: preview.redirectUri,
      codeVerifier: preview.codeVerifier,
    });
    const built = buildProviderAuthorizationUrl(provider, state);
    if (!built.ok) {
      res.status(built.code).json({
        error: built.error,
        missingEnvVars: built.missingEnvVars,
        redirectUri: built.redirectUri,
      });
      return;
    }

    // Re-save codeVerifier matched to actual final URL if PKCE was used
    if (built.codeVerifier) {
      const pkceState = createOAuthState({
        provider,
        redirectUri: built.redirectUri,
        codeVerifier: built.codeVerifier,
      });
      const rebuilt = buildProviderAuthorizationUrl(provider, pkceState.state);
      if (rebuilt.ok) {
        // Keep a single deterministic state + verifier pair
        const finalState = createOAuthState({
          provider,
          redirectUri: rebuilt.redirectUri,
          codeVerifier: rebuilt.codeVerifier,
        });
        const finalBuilt = buildProviderAuthorizationUrl(provider, finalState.state);
        if (finalBuilt.ok) {
          res.cookie(STATE_COOKIE_NAME, finalState.nonce, {
            ...OAUTH_STATE_COOKIE_OPTIONS,
            maxAge: 10 * 60 * 1000,
          });
          res.json({
            url: finalBuilt.url,
            redirectUri: finalBuilt.redirectUri,
            provider,
          });
          return;
        }
      }
    }

    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...OAUTH_STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });

    res.json({
      url: built.url,
      redirectUri: built.redirectUri,
      provider,
    });
  });

  // OAuth 2.0 Callback Handler (both with and without trailing slash)
  app.get(
    ['/auth/callback', '/auth/callback/', '/auth/callback/:provider', '/auth/callback/:provider/'],
    async (req, res) => {
      const oauthError = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
      const oauthErrorDesc =
        typeof req.query['error_description'] === 'string' ? req.query['error_description'] : undefined;
      const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
      const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
      const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

      res.clearCookie(STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_OPTIONS);

      const consumed = consumeOAuthState(state, stateNonce);
      if (!consumed.ok) {
        res
          .status(400)
          .type('html')
          .send(renderOAuthCallbackHtml(false, 'unknown', oauthErrorDesc || oauthError || consumed.reason));
        return;
      }

      const { provider, redirectUri, codeVerifier } = consumed.entry;
      if (oauthError || !code) {
        res
          .status(400)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              provider,
              oauthErrorDesc || oauthError || 'Authorization code missing from callback.'
            )
          );
        return;
      }

      try {
        const result = await completeProviderOAuthCallback(db, {
          provider,
          code,
          redirectUri,
          codeVerifier,
        });
        if (!result.ok) {
          res.status(400).type('html').send(renderOAuthCallbackHtml(false, provider, result.error));
          return;
        }

        const existingSid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
        const nextSid = saveOAuthSessionProvider(existingSid, provider, result.accountLabel);
        res.cookie(SESSION_COOKIE_NAME, nextSid, {
          ...OAUTH_SESSION_COOKIE_OPTIONS,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });

        broadcastWs('integration:subscription_updated', {
          action: 'connected',
          provider,
          accountLabel: result.accountLabel,
        });

        res.status(200).type('html').send(renderOAuthCallbackHtml(true, provider));
      } catch (err) {
        console.error(`[MetaMate OAuth] Callback error for ${provider}:`, err);
        // Never return 502/503/504 from callback — Nginx preview intercepts them with warmup.html
        res
          .status(500)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              provider,
              err instanceof Error ? err.message : 'OAuth token exchange failed.'
            )
          );
      }
    }
  );

  app.post('/api/integrations/notify', (req, res) => {
    const body = req.body || {};
    const integrationId = String(body.integrationId || '').trim();
    const email = String(body.email || '').trim();

    const result = subscribeToPhase3Integration(db, { integrationId, email });
    if (!result.ok) {
      res.status(result.code).json({ error: result.error });
      return;
    }

    appendAuditLog(db, {
      actor: result.subscription.email,
      actorRole: getRequestRole(req),
      originType: 'Human Verified',
      action: `Subscribed to Phase 3 notifications for ${result.subscription.integrationName}`,
      entityType: 'integration_subscription',
      entityId: result.subscription.id,
      outcome: 'Persisted in SQLite',
    });

    broadcastWs('integration:subscription_updated', {
      action: 'subscribed',
      subscription: result.subscription,
    });

    res.status(201).json({ subscription: result.subscription });
  });

  app.delete('/api/integrations/notify', (req, res) => {
    const body = req.body || {};
    const id = typeof req.query.id === 'string' ? req.query.id : typeof body.id === 'string' ? body.id : undefined;
    const integrationId =
      typeof req.query.integrationId === 'string'
        ? req.query.integrationId
        : typeof body.integrationId === 'string'
          ? body.integrationId
          : undefined;
    const email =
      typeof req.query.email === 'string'
        ? req.query.email
        : typeof body.email === 'string'
          ? body.email
          : undefined;

    const result = unsubscribeFromPhase3Integration(db, { id, integrationId, email });
    if (!result.ok) {
      res.status(result.code).json({ error: result.error });
      return;
    }

    appendAuditLog(db, {
      actor: result.subscription.email,
      actorRole: getRequestRole(req),
      originType: 'Human Verified',
      action: `Unsubscribed from Phase 3 notifications for ${result.subscription.integrationName}`,
      entityType: 'integration_subscription',
      entityId: result.subscription.id,
      outcome: 'Unsubscribed in SQLite',
    });

    broadcastWs('integration:subscription_updated', {
      action: 'unsubscribed',
      subscription: result.subscription,
    });

    res.json({ ok: true, subscription: result.subscription });
  });

  app.put('/api/integrations/available/:id/settings', (req, res) => {
    const integrationId = String(req.params.id || '').trim() as AvailableIntegrationId;
    if (!['google_calendar', 'google_meet', 'workspace_email'].includes(integrationId)) {
      res.status(404).json({ error: 'Available integration not found.' });
      return;
    }

    const body = req.body || {};
    const updated = updateAvailableIntegrationPreferences(
      db,
      integrationId,
      {
        syncIntervalMinutes: body.syncIntervalMinutes,
        autoImportMeetLinks: body.autoImportMeetLinks,
        readOnlyScopeEnforced: body.readOnlyScopeEnforced,
        autoSendInvites: body.autoSendInvites,
        autoSendReports: body.autoSendReports,
      },
      String(body.actor || 'Workspace Operator')
    );

    if (integrationId === 'google_meet' && (body.autoAttendEnabled !== undefined || body.requireHumanApproval !== undefined)) {
      const currentSettings = getAgentSettingsRow();
      const nextAutoAttend =
        body.autoAttendEnabled !== undefined ? Boolean(body.autoAttendEnabled) : currentSettings.autoAttendEnabled;
      const nextRequireApproval =
        body.requireHumanApproval !== undefined
          ? Boolean(body.requireHumanApproval)
          : currentSettings.requireHumanApproval;
      db.prepare(
        `UPDATE agent_settings SET auto_attend_enabled = ?, require_human_approval = ?, updated_at = ? WHERE id = 1`
      ).run(nextAutoAttend ? 1 : 0, nextRequireApproval ? 1 : 0, nowIso());
      broadcastWs('agent:settings_updated', getAgentSettingsRow());
    }

    res.json({ preferences: updated });
  });

  // Phase 3 Integration Management: Settings, Sync, Disconnect, and Real Outbound Actions
  app.put('/api/integrations/phase3/:id/settings', (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    const provider = String(req.params.id || '').trim() as Phase3IntegrationId;
    if (!isPhase3IntegrationId(provider)) {
      res.status(404).json({ error: 'Integration not found.' });
      return;
    }
    const body = req.body || {};
    const connection = updatePhase3ConnectionSettings(
      db,
      provider,
      {
        permissions: body.permissions,
        syncIntervalMinutes: body.syncIntervalMinutes,
        autoSyncEnabled: body.autoSyncEnabled,
        defaultTargetId: body.defaultTargetId,
        defaultTargetLabel: body.defaultTargetLabel,
      },
      String(body.actor || 'Workspace Operator')
    );
    broadcastWs('integration:subscription_updated', { action: 'settings_updated', provider });
    res.json({ connection });
  });

  app.post('/api/integrations/phase3/:id/sync', async (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    const provider = String(req.params.id || '').trim() as Phase3IntegrationId;
    if (!isPhase3IntegrationId(provider)) {
      res.status(404).json({ error: 'Integration not found.' });
      return;
    }
    try {
      const result = await syncProviderResources(
        db,
        provider,
        String(req.body?.actor || 'Workspace Operator')
      );
      broadcastWs('integration:subscription_updated', { action: 'synced', provider });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Synchronization failed.',
      });
    }
  });

  app.post('/api/integrations/phase3/:id/disconnect', (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    const provider = String(req.params.id || '').trim() as Phase3IntegrationId;
    if (!isPhase3IntegrationId(provider)) {
      res.status(404).json({ error: 'Integration not found.' });
      return;
    }
    const actor = String(req.body?.actor || 'Workspace Operator');
    disconnectPhase3Provider(db, provider, actor);
    removeOAuthSessionProvider(req.cookies?.[SESSION_COOKIE_NAME], provider);
    appendAuditLog(db, {
      actor,
      actorRole: getRequestRole(req),
      originType: 'Human Verified',
      action: `Disconnected ${PHASE3_PROVIDER_SPECS[provider].name} OAuth account`,
      entityType: 'integration_connection',
      entityId: provider,
      outcome: 'Tokens cleared in SQLite',
    });
    broadcastWs('integration:subscription_updated', { action: 'disconnected', provider });
    res.json({ ok: true });
  });

  app.post('/api/integrations/phase3/salesforce/push', async (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    try {
      const result = await pushQualificationToSalesforce(db, req.body || {});
      broadcastWs('integration:subscription_updated', { action: 'salesforce_pushed' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Salesforce push failed.' });
    }
  });

  app.post('/api/integrations/phase3/hubspot/sync-contact', async (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    try {
      const result = await syncEngagementToHubSpot(db, req.body || {});
      broadcastWs('integration:subscription_updated', { action: 'hubspot_synced' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'HubSpot sync failed.' });
    }
  });

  app.post('/api/integrations/phase3/slack/post', async (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    try {
      const result = await postBriefToSlack(db, req.body || {});
      broadcastWs('integration:subscription_updated', { action: 'slack_posted' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Slack dispatch failed.' });
    }
  });

  app.post('/api/integrations/phase3/zoom/import-meeting', async (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    try {
      const result = await importZoomMeetingIntoScheduler(db, {
        zoomMeetingId: String(req.body?.zoomMeetingId || ''),
        actor: String(req.body?.actor || 'Workspace Operator'),
        broadcastWs,
      });
      broadcastWs('integration:subscription_updated', { action: 'zoom_imported' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Zoom meeting import failed.' });
    }
  });

  app.post('/api/integrations/phase3/linear/create-issue', async (req, res) => {
    if (!enforceMutationOriginIfBrowser(req, res)) return;
    try {
      const result = await createLinearIssueFromFeedback(db, req.body || {});
      broadcastWs('integration:subscription_updated', { action: 'linear_issue_created' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Linear issue creation failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // SAAS PROMO AD VIDEO STUDIO — STUDIO COMMERCIAL AI VOICEOVER (Gemini TTS)
  // -------------------------------------------------------------------------
  app.post('/api/promo-video/voiceover', async (req, res) => {
    try {
      if (!isGeminiConfigured()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to generate studio AI voiceover.',
        });
        return;
      }
      const body = req.body || {};
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!text) {
        res.status(400).json({ error: 'Voiceover script text is required.' });
        return;
      }
      const allowedVoices = new Set(['Kore', 'Fenrir', 'Puck', 'Zephyr', 'Charon', 'Aoede']);
      const voiceName = allowedVoices.has(String(body.voiceName || '')) ? String(body.voiceName) : 'Kore';
      const style = String(
        body.style ||
          'Confident, crisp, modern SaaS product launch commercial voiceover. Energetic, warm, clear pacing with subtle authority.'
      ).slice(0, 260);

      const ttsAi = getTtsClient();
      const started = Date.now();
      const { result: ttsAudio } = await executeGeminiWithModelFallback({
        db,
        operation: 'promo_video_tts',
        task: 'tts',
        invoke: async (model) => {
          const response = await ttsAi.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text,
                    speechMetadata: { style },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          });

          const part = response.candidates?.[0]?.content?.parts?.[0];
          const rawB64 = part?.inlineData?.data;
          const rawMime = part?.inlineData?.mimeType || 'audio/wav';
          if (!rawB64) {
            throw new Error('Gemini TTS returned empty audio.');
          }
          if (rawMime.toLowerCase().includes('l16') || rawMime.toLowerCase().includes('pcm')) {
            const pcm = Buffer.from(rawB64, 'base64');
            const wavHdr = Buffer.alloc(44);
            wavHdr.write('RIFF', 0);
            wavHdr.writeUInt32LE(36 + pcm.length, 4);
            wavHdr.write('WAVE', 8);
            wavHdr.write('fmt ', 12);
            wavHdr.writeUInt32LE(16, 16);
            wavHdr.writeUInt16LE(1, 20);
            wavHdr.writeUInt16LE(1, 22);
            wavHdr.writeUInt32LE(24000, 24);
            wavHdr.writeUInt32LE(48000, 28);
            wavHdr.writeUInt16LE(2, 32);
            wavHdr.writeUInt16LE(16, 34);
            wavHdr.write('data', 36);
            wavHdr.writeUInt32LE(pcm.length, 40);
            return {
              audioBase64: Buffer.concat([wavHdr, pcm]).toString('base64'),
              mimeType: 'audio/wav',
            };
          }
          return {
            audioBase64: rawB64,
            mimeType: rawMime,
          };
        },
      });

      const latencyMs = Date.now() - started;

      res.json({
        audioBase64: ttsAudio.audioBase64,
        mimeType: ttsAudio.mimeType,
        voiceName,
        latencyMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate voiceover audio.';
      recordAiUsage(db, {
        operation: 'promo_video_tts',
        model: GEMINI_MODELS.tts,
        latencyMs: 0,
        status: 'error',
        errorMessage: msg,
      });
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/promo-video/ready-status', (_req, res) => {
    const mp4Path = path.resolve(process.cwd(), 'public', 'assets', 'metamate-saas-commercial.mp4');
    if (fs.existsSync(mp4Path)) {
      const stat = fs.statSync(mp4Path);
      res.json({
        available: stat.size > 10_000,
        sizeBytes: stat.size,
        downloadUrl: '/api/promo-video/ready-mp4',
        previewUrl: '/assets/metamate-saas-commercial.mp4',
      });
    } else {
      res.json({ available: false, sizeBytes: 0, downloadUrl: null, previewUrl: null });
    }
  });

  app.get('/api/promo-video/ready-mp4', (_req, res) => {
    const mp4Path = path.resolve(process.cwd(), 'public', 'assets', 'metamate-saas-commercial.mp4');
    if (!fs.existsSync(mp4Path)) {
      res.status(404).json({ error: 'Pre-rendered MP4 commercial is not generated yet.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'attachment; filename="metamate-saas-commercial.mp4"');
    res.sendFile(mp4Path);
  });

  app.post(
    '/api/promo-video/convert-mp4',
    express.raw({ type: ['video/webm', 'application/octet-stream'], limit: '150mb' }),
    async (req, res) => {
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 1000) {
        res.status(400).json({ error: 'Valid recorded video binary is required.' });
        return;
      }

      const os = await import('node:os');
      const { execFile } = await import('node:child_process');
      const tmpId = `mm-ad-${crypto.randomUUID().slice(0, 8)}`;
      const inFile = path.join(os.tmpdir(), `${tmpId}.webm`);
      const outFile = path.join(os.tmpdir(), `${tmpId}.mp4`);

      try {
        fs.writeFileSync(inFile, buf);
        await new Promise<void>((resolve, reject) => {
          execFile(
            'ffmpeg',
            [
              '-y',
              '-i',
              inFile,
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-crf',
              '20',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-movflags',
              '+faststart',
              outFile,
            ],
            { timeout: 120_000 },
            (err) => {
              if (err) reject(err);
              else resolve();
            }
          );
        });

        const mp4Bytes = fs.readFileSync(outFile);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', 'attachment; filename="metamate-saas-ad.mp4"');
        res.send(mp4Bytes);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to convert recorded ad to MP4.',
        });
      } finally {
        try {
          if (fs.existsSync(inFile)) fs.unlinkSync(inFile);
        } catch {}
        try {
          if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
        } catch {}
      }
    }
  );

  // Mount Vite middleware in dev or serve dist/ in production
  const httpServer = http.createServer(app);

  // Attach Real WebSocket Servers via noServer + explicit HTTP upgrade routing
  const wss = new WebSocketServer({ noServer: true });
  const liveWss = new WebSocketServer({ noServer: true });
  const roomWss = new WebSocketServer({ noServer: true });

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    const meetingsRows = db
      .prepare('SELECT * FROM meetings ORDER BY date_time DESC')
      .all() as Array<Record<string, unknown>>;
    const calRows = db
      .prepare('SELECT * FROM calendar_events ORDER BY start_time ASC')
      .all() as Array<Record<string, unknown>>;
    const logRows = db
      .prepare('SELECT * FROM meeting_events ORDER BY created_at DESC LIMIT 40')
      .all() as Array<Record<string, unknown>>;

    ws.send(
      JSON.stringify({
        event: 'init',
        payload: {
          meetings: meetingsRows.map(mapMeetingRow),
          calendarEvents: calRows.map(mapCalendarRow),
          logs: logRows.map(mapEventLogRow),
          agentConfig: getAgentSettingsRow(),
          humanJoinRequests: listHumanJoinRequests(db, 40),
          emailDispatches: listEmailDispatches(db, undefined, 40),
        },
        timestamp: nowIso(),
      })
    );

    ws.on('close', () => {
      wsClients.delete(ws);
    });
  });

  liveWss.on('connection', (ws) => {
    void attachGeminiLiveMeetingSocket(ws, db, broadcastWs);
  });

  roomWss.on('connection', (ws) => {
    attachMeetRoomSocket(ws, db, broadcastWs);
  });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0];
    if (pathname === '/ws/meetings') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/live-meeting') {
      liveWss.handleUpgrade(request, socket, head, (ws) => {
        liveWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/meet-room') {
      roomWss.handleUpgrade(request, socket, head, (ws) => {
        roomWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  startSchedulerLoop();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[MetaMate Phase 2] Express + WebSocket + SQLite server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

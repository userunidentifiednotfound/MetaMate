export type AgentRole =
  | 'Sales Manager'
  | 'Product Specialist'
  | 'Operations Manager'
  | 'Customer Success Representative';

export type MeetingStatus =
  | 'Scheduled'
  | 'In Progress'
  | 'Completed'
  | 'Failed'
  | 'Cancelled'
  | 'In Review';

export type MeetingConnectionStatus =
  | 'Idle'
  | 'Preparing'
  | 'Launching'
  | 'Waiting Room'
  | 'Connected'
  | 'Ended'
  | 'Failed'
  | 'Disconnected';

export type ParticipationMode =
  | 'Listen & Observe'
  | 'Transparent Attendee'
  | 'Guided Demo Ready';

export type LeadStatus = 'Qualified' | 'In Review' | 'Follow-Up' | 'Disqualified';

export type ReportCategory =
  | 'Meeting Summary'
  | 'Demonstration Report'
  | 'Lead Qualification';

export interface AgentConfig {
  name: string;
  displayName: string;
  active: boolean;
  role: AgentRole;
  websiteUrl: string;
  knowledgeStatus: 'Indexed' | 'Needs Update' | 'Scanning';
  lastSyncedAt: string;
  voiceProfile: string;
  preferredLanguage: string;
  speakingPace: 'Measured' | 'Conversational' | 'Concise';
  introductionMessage: string;
  participationMode: ParticipationMode;
  maxDurationMinutes: number;
  autoAttendEnabled: boolean;
  requireHumanApproval: boolean;
  autoQualifyLeads: boolean;
  demoRecordingNotice: boolean;
}

export interface AgentActivity {
  id: string;
  timestamp: string;
  action: string;
  target: string;
  outcome: string;
  category: 'Demo' | 'Discovery' | 'Qualification' | 'Report';
}

export interface MeetingJoinConfig {
  joinMinutesBefore: number;
  autoShareScreen: boolean;
  greetingMessage: string;
  fallbackOwnerEmail: string;
  calendarConnectedPreview: boolean;
}

export interface PreMeetingBriefing {
  meetingId: string;
  generatedAt: string;
  companyName: string;
  companyWebsite: string;
  websiteSummary: string;
  meetingPurpose: string;
  relevantModules: string[];
  suggestedDiscussionPoints: string[];
  preparedIntroduction: string;
  productKnowledgeSnapshot: string;
}

export interface CalendarEventRecord {
  id: string;
  googleEventId: string;
  title: string;
  organizer: string;
  attendees: string[];
  startTime: string;
  endTime: string;
  timeZone: string;
  meetLink: string | null;
  description: string;
  selectedForAttendance: boolean;
  syncedAt: string;
  scheduledMeetingId?: string | null;
}

export interface MeetingEventLog {
  id: string;
  meetingId: string;
  eventType:
    | 'session_scheduled'
    | 'briefing_prepared'
    | 'browser_launched'
    | 'waiting_room_entered'
    | 'admitted_to_meeting'
    | 'connection_monitored'
    | 'connection_retry'
    | 'connection_failed'
    | 'manual_stop'
    | 'emergency_disconnect'
    | 'session_completed'
    | 'meeting_cancelled'
    | 'calendar_synced';
  message: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  createdAt: string;
}

export interface Meeting {
  id: string;
  title: string;
  company: string;
  companyWebsite?: string;
  contactName: string;
  contactEmail: string;
  organizer?: string;
  attendees?: string[];
  meetLink: string;
  dateTime: string;
  timeZone?: string;
  durationMinutes: number;
  status: MeetingStatus;
  connectionStatus?: MeetingConnectionStatus;
  agentRole: AgentRole;
  focusModule: string;
  purpose?: string;
  source?: 'manual' | 'google_calendar' | 'live_room' | 'live_console';
  calendarEventId?: string | null;
  autoAttend?: boolean;
  humanApproved?: boolean;
  executionMode?: 'cloud_scheduler' | 'local_playwright' | 'metamate_live_room' | 'gemini_live_bridge';
  startedAt?: string | null;
  endedAt?: string | null;
  lastError?: string | null;
  briefing?: PreMeetingBriefing | null;
  notes?: string;
  language?: string;
}

export const SPEECH_LANGUAGES = [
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

export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number];

export interface EmailDispatchRecord {
  id: string;
  meetingId: string;
  emailType: 'meeting_invite' | 'meeting_report' | 'human_alert';
  recipients: string[];
  subject: string;
  bodyText: string;
  bodyHtml: string;
  deliveryStatus: 'Sent' | 'Queued (SMTP Not Configured)' | 'Failed';
  transportMode: 'smtp' | 'workspace_outbox';
  providerMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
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

export interface ProductModule {
  id: string;
  name: string;
  category: string;
  summary: string;
  demoReady: boolean;
  keyTalkTrack: string;
}

export interface ProductPricingTier {
  name: string;
  targetSegment: string;
  billingModel: string;
  highlights: string[];
}

export interface ProductKnowledge {
  url: string;
  productName: string;
  tagline: string;
  lastAnalyzedAt: string;
  confidenceCoverage: number;
  overview: string;
  modules: ProductModule[];
  pricingTiers: ProductPricingTier[];
  integrations: string[];
  targetPersonas: string[];
}

export interface Lead {
  id: string;
  contactName: string;
  contactRole: string;
  email: string;
  company: string;
  industry: string;
  companySize: string;
  website: string;
  score: number;
  status: LeadStatus;
  requirements: string[];
  estimatedTimeline: string;
  lastMeetingDate: string;
  summaryNote: string;
}

export interface ReportItem {
  id: string;
  title: string;
  category: ReportCategory;
  company: string;
  createdAt: string;
  durationLabel: string;
  qualificationScore: number;
  executiveSummary: string;
  keyFindings: string[];
  recommendedActions: string[];
  prospectQuestions: string[];
}

export interface IntegrationItem {
  id: string;
  name: string;
  category:
    | 'Calendar'
    | 'Conferencing'
    | 'CRM'
    | 'Messaging'
    | 'Knowledge'
    | 'Knowledge Management'
    | 'Product Management';
  description: string;
  phaseLabel: 'Live · Phase 2' | 'Local Runner · Phase 2' | 'Roadmap · Phase 3' | 'Phase 3';
  waitlistRequested: boolean;
}

export interface UserSettings {
  fullName: string;
  jobTitle: string;
  email: string;
  companyName: string;
  companyWebsite: string;
  industry: string;
  teamSize: string;
  aiResponseTone: 'Consultative' | 'Direct' | 'Technical';
  aiReasoningDepth: 'Standard' | 'Deep Product Context';
  aiLanguage: string;
  calendarAutoSyncPreview: boolean;
  weeklyDigestEmail: boolean;
}

export interface SalesInquiry {
  id: string;
  name: string;
  email: string;
  company: string;
  teamSize: string;
  plan: 'Starter' | 'Professional' | 'Enterprise';
  notes: string;
  submittedAt: string;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: 'success' | 'info' | 'error';
}

export interface MetaMateState {
  isAuthenticated: boolean;
  agent: AgentConfig;
  activities: AgentActivity[];
  meetings: Meeting[];
  joinConfig: MeetingJoinConfig;
  productKnowledge: ProductKnowledge;
  leads: Lead[];
  reports: ReportItem[];
  integrations: IntegrationItem[];
  settings: UserSettings;
  inquiries: SalesInquiry[];
}

// ---------------------------------------------------------------------------
// Phase 3 Types: Autonomous Product Intelligence, Live Monitor, Demo & Brain
// ---------------------------------------------------------------------------

export interface StructuredProductProfile {
  companyName: string;
  productName: string;
  tagline: string;
  industry: string;
  overview: string;
  productsAndServices: string[];
  features: Array<{ name: string; description: string }>;
  softwareModules: ProductModule[];
  businessWorkflows: string[];
  pricingPlans: ProductPricingTier[];
  integrationsAndApis: string[];
  targetCustomers: string[];
  useCases: string[];
  productBenefits: string[];
  faqs: Array<{ question: string; answer: string }>;
  documentationLinks: Array<{ title: string; url: string }>;
}

export interface CompanyProductRecord {
  id: string;
  name: string;
  websiteUrl: string;
  isSelfProfile: boolean;
  autoRefreshHours: number;
  status: 'Indexed' | 'Crawling' | 'Error';
  pagesCrawled: number;
  chunkCount: number;
  confidenceCoverage: number;
  lastCrawledAt: string;
  profile: StructuredProductProfile;
}

export interface CrawlHistoryRecord {
  id: string;
  companyId: string;
  websiteUrl: string;
  sitemapFound: boolean;
  pagesCrawled: number;
  chunksCreated: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface RagQueryResult {
  answer: string;
  grounded: boolean;
  sources: Array<{
    title: string;
    url: string;
    section: string;
    score: number;
    excerpt: string;
  }>;
}

export interface LiveSessionControls {
  meetingId: string;
  agentPaused: boolean;
  humanTakeover: boolean;
  browserStopped: boolean;
  consentConfirmed: boolean;
  selfSellingMode: boolean;
  activeCompanyId: string;
  updatedAt: string;
}

export interface LiveTranscriptTurn {
  id: string;
  meetingId: string;
  speaker: string;
  speakerRole: 'prospect' | 'agent' | 'human_rep' | 'system' | string;
  text: string;
  isQuestion: boolean;
  sourceMode: string;
  createdAt: string;
}

export interface ScreenAnalysisRecord {
  id: string;
  meetingId: string;
  changePercent: number;
  activeApplication: string;
  pageSummary: string;
  visibleElements: string[];
  detectedWorkflow: string;
  presenterContext: string;
  productAlignment: string;
  suggestedTalkingPoint: string;
  createdAt: string;
}

export interface BrainDecisionRecord {
  id: string;
  meetingId: string;
  companyId: string;
  companyName: string;
  role: string;
  selfSellingMode: boolean;
  latencyMs: number;
  createdAt: string;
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
  approvalRequestId: string | null;
  ragSources: Array<{
    title: string;
    url: string;
    section: string;
    score: number;
  }>;
}

export interface ApprovalRequestRecord {
  id: string;
  meetingId: string;
  category: string;
  summary: string;
  proposedResponse: string;
  requestedByRole: string;
  status: 'Pending' | 'Approved' | 'Rejected' | string;
  resolvedBy: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface DemoWorkflowStep {
  actionType: 'navigate' | 'click' | 'highlight' | 'scroll' | string;
  targetLabel: string;
  targetUrl: string;
  voiceNarration: string;
  consequential?: boolean;
}

export interface DemoWorkflowRecord {
  id: string;
  demoAppId: string;
  name: string;
  description: string;
  steps: DemoWorkflowStep[];
  createdAt: string;
}

export interface DemoAppRecord {
  id: string;
  name: string;
  companyId: string;
  approvedDomain: string;
  startUrl: string;
  loginUrl: string;
  usernameMasked: string;
  hasEncryptedCredentials: boolean;
  sessionStatus: string;
  currentPageUrl: string;
  allowNonDestructiveOnly: boolean;
  updatedAt: string;
  workflows: DemoWorkflowRecord[];
}

export interface DemoActionLogRecord {
  id: string;
  demoAppId: string;
  workflowId: string | null;
  stepIndex: number;
  actionType: string;
  targetLabel: string;
  targetUrl: string;
  voiceNarration: string;
  status: string;
  createdAt: string;
}

export interface SalesIntelAnalysisRecord {
  id: string;
  generatedAt: string;
  executiveSummary: string;
  buyingSignals: Array<{ company: string; signal: string; strength: string }>;
  lostOpportunities: Array<{ company: string; riskReason: string; recoveryAction: string }>;
  commonObjections: Array<{ objection: string; frequency: string; recommendedCounter: string }>;
  conversionPatterns: string[];
  missedFollowUps: Array<{ account: string; gap: string; nextStep: string }>;
  coachingInsights: string[];
}

export interface AiUsageSummaryRecord {
  geminiConfigured: boolean;
  models: {
    reasoning: string;
    embedding: string;
    transcribe: string;
    tts: string;
  };
  totalCalls: number;
  okCalls: number;
  errorCalls: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  avgLatencyMs: number;
}


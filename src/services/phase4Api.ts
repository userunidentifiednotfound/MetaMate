import type { ExportableReportPayload } from '../utils/reportExporter';

export type WorkspaceRbacRole = 'Admin' | 'Sales Manager' | 'Analyst' | 'Viewer';

export type Phase4LeadStage =
  | 'New'
  | 'Contacted'
  | 'Meeting Scheduled'
  | 'Demonstration Completed'
  | 'Qualified'
  | 'Proposal Pending'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export const PHASE4_LEAD_STAGES: Phase4LeadStage[] = [
  'New',
  'Contacted',
  'Meeting Scheduled',
  'Demonstration Completed',
  'Qualified',
  'Proposal Pending',
  'Negotiation',
  'Won',
  'Lost',
];

export type Phase4ReportType =
  | 'Individual Meeting Report'
  | 'Weekly Sales Report'
  | 'Monthly Sales Report'
  | 'Lead Analysis Report'
  | 'Product Interest Report'
  | 'Sales Representative Performance Report'
  | 'AI Agent Performance Report'
  | 'Executive Business Report';

export const PHASE4_REPORT_TYPES: Phase4ReportType[] = [
  'Individual Meeting Report',
  'Weekly Sales Report',
  'Monthly Sales Report',
  'Lead Analysis Report',
  'Product Interest Report',
  'Sales Representative Performance Report',
  'AI Agent Performance Report',
  'Executive Business Report',
];

export interface MeetingReportRecord {
  id: string;
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  companyName: string;
  prospectName: string;
  prospectEmail: string;
  participants: string[];
  durationMinutes: number;
  transcript: Array<{ speaker: string; speakerRole: string; text: string; createdAt: string }>;
  executiveSummary: string;
  detailedSummary: string;
  requirements: string[];
  questionsAsked: string[];
  featuresDemonstrated: string[];
  productsDiscussed: string[];
  pricingDiscussed: string;
  objectionsRaised: string[];
  competitorMentions: string[];
  customerSentiment: string;
  buyingSignals: string[];
  unresolvedQuestions: string[];
  followUpRecommendations: string[];
  salesAnalysis: {
    leadQuality: string;
    customerInterest: string;
    purchaseIntent: string;
    budgetInformation: string;
    decisionMakingAuthority: string;
    businessRequirements: string[];
    potentialDealValue: string;
    objectionsAndConcerns: string[];
    competitorComparisons: string[];
    conversionProbabilityPct: number;
    conversionReasoning: string;
    recommendedNextSteps: string[];
  };
  missingFields: string[];
  generationSource: string;
  generatedAt: string;
}

export interface CrmLeadRecord {
  id: string;
  companyName: string;
  contactName: string;
  contactRole: string;
  contactEmail: string;
  contactAuthorized: boolean;
  industry: string;
  website: string;
  requirements: string[];
  meetingHistory: Array<{ meetingId: string; title: string; date: string; outcome: string }>;
  productInterests: string[];
  qualificationScore: number;
  stage: Phase4LeadStage;
  assignedRep: string;
  followUpDate: string;
  recommendedAction: string;
  disclosedBudget: string;
  disclosedDealValue: string;
  draftEmail: {
    subject: string;
    body: string;
    status: string;
    generatedAt: string;
    approvedBy?: string;
    approvedAt?: string;
  } | null;
  lastActivityAt: string;
  createdAt: string;
}

export interface SalesRepRecord {
  id: string;
  name: string;
  team: string;
  roleTitle: string;
  meetingsConducted: number;
  demosCompleted: number;
  qualifiedLeads: number;
  wonDeals: number;
  lostDeals: number;
  qualificationRate: number;
  conversionRate: number;
  productExplanationScore: number;
  objectionHandlingScore: number;
  customerEngagementScore: number;
  followUpSlaRate: number;
  missedOpportunities: number;
  commonMistakes: string[];
  periodLabel: string;
}

export interface AiAgentAnalyticsRecord {
  meetingsAttended: number;
  meetingsCompleted: number;
  meetingsFailed: number;
  meetingSuccessRate: number;
  questionsAnswered: number;
  demosConducted: number;
  successfulBrowserActions: number;
  failedOrBlockedBrowserActions: number;
  avgResponseLatencyMs: number;
  productKnowledgeAccuracyPct: number;
  humanInterventions: number;
  pendingHumanApprovals: number;
  unansweredQuestions: number;
  agentErrors: number;
  totalApiCalls: number;
  totalTokens: number;
  estimatedApiCostUsd: number;
  improvementAreas: string[];
}

export interface ExecutiveOverviewData {
  rangeDays: number;
  generatedAt: string;
  kpis: {
    totalMeetings: number;
    qualifiedLeads: number;
    demonstrationsCompleted: number;
    salesOpportunities: number;
    wonDeals: number;
    conversionRate: number;
    followUpPending: number;
    aiAgentSuccessRate: number;
  };
  weeklyTrends: Array<{ week: string; meetings: number; demos: number; qualified: number }>;
  stageFunnel: Array<{ stage: string; count: number }>;
  productInterest: Array<{ product: string; count: number }>;
  industryOpportunities: Array<{ industry: string; opportunities: number; avgScore: number }>;
  meetingOutcomes: Array<{ outcome: string; count: number }>;
  objectionDistribution: Array<{ objection: string; count: number }>;
  agentVsHuman: Array<{ metric: string; human: number; aiAgent: number }>;
  teamComparison: SalesRepRecord[];
}

export interface BiAnalystAnswer {
  question: string;
  generatedAt: string;
  executiveAnswer: string;
  reasoning: string;
  verifiedFacts: string[];
  aiRecommendations: string[];
  supportingRecords: Array<{ recordType: string; recordId: string; label: string; metric: string }>;
  dataGapsNoted: string[];
}

export interface ReportScheduleRecord {
  id: string;
  name: string;
  reportType: Phase4ReportType;
  cadence: string;
  exportFormat: 'PDF' | 'CSV' | 'Excel';
  deliveryEmail: string;
  emailAuthorized: boolean;
  customStartDate: string | null;
  customEndDate: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ReportHistoryRecord {
  id: string;
  scheduleId: string | null;
  reportType: Phase4ReportType;
  title: string;
  exportFormat: 'PDF' | 'CSV' | 'Excel';
  triggerMode: string;
  dateRangeLabel: string;
  deliveryStatus: string;
  recipientEmail: string;
  payload: ExportableReportPayload;
  generatedAt: string;
}

export interface AlertRecord {
  id: string;
  category: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Info' | string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  status: 'Unread' | 'Acknowledged' | 'Resolved' | string;
  requiresHumanAction: boolean;
  createdAt: string;
  acknowledgedAt: string | null;
}

export interface AlertRuleRecord {
  id: string;
  ruleKey: string;
  label: string;
  description: string;
  enabled: boolean;
  thresholdValue: number;
  severity: string;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  actor: string;
  actorRole: string;
  originType: 'Human Verified' | 'AI Recommendation' | 'System Guardrail' | string;
  action: string;
  entityType: string;
  entityId: string;
  outcome: string;
  details: Record<string, unknown>;
  createdAt: string;
}

const RBAC_STORAGE_KEY = 'metamate_rbac_role_v4';

export function getActiveRbacRole(): WorkspaceRbacRole {
  try {
    const v = window.localStorage.getItem(RBAC_STORAGE_KEY);
    if (v === 'Admin' || v === 'Sales Manager' || v === 'Analyst' || v === 'Viewer') return v;
  } catch {
    // ignore
  }
  return 'Admin';
}

export function setActiveRbacRole(role: WorkspaceRbacRole): void {
  try {
    window.localStorage.setItem(RBAC_STORAGE_KEY, role);
  } catch {
    // ignore
  }
}

function authHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-metamate-role': getActiveRbacRole(),
  };
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const phase4Api = {
  async getExecutiveOverview(rangeDays = 90): Promise<ExecutiveOverviewData> {
    const res = await fetch(`/api/phase4/executive-overview?days=${rangeDays}`);
    return parseJson(res);
  },

  async listMeetingReports(): Promise<{ reports: MeetingReportRecord[] }> {
    const res = await fetch('/api/phase4/meeting-reports');
    return parseJson(res);
  },

  async generateMeetingReport(meetingId: string): Promise<{ report: MeetingReportRecord }> {
    const res = await fetch('/api/phase4/meeting-reports/generate', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ meetingId }),
    });
    return parseJson(res);
  },

  async listLeads(): Promise<{ leads: CrmLeadRecord[] }> {
    const res = await fetch('/api/phase4/leads');
    return parseJson(res);
  },

  async createLead(payload: {
    companyName: string;
    contactName: string;
    contactRole?: string;
    contactEmail?: string;
    industry?: string;
    website?: string;
    requirements?: string[];
    productInterests?: string[];
    qualificationScore?: number;
    stage?: Phase4LeadStage;
    assignedRep?: string;
    followUpDate?: string;
    recommendedAction?: string;
    actor?: string;
  }): Promise<{ lead: CrmLeadRecord }> {
    const res = await fetch('/api/phase4/leads', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async updateLead(
    id: string,
    patch: Partial<{
      stage: Phase4LeadStage;
      assignedRep: string;
      followUpDate: string;
      recommendedAction: string;
      qualificationScore: number;
      actor: string;
    }>
  ): Promise<{ lead: CrmLeadRecord }> {
    const res = await fetch(`/api/phase4/leads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify(patch),
    });
    return parseJson(res);
  },

  async draftFollowUpEmail(leadId: string): Promise<{ lead: CrmLeadRecord }> {
    const res = await fetch(`/api/phase4/leads/${encodeURIComponent(leadId)}/draft-email`, {
      method: 'POST',
      headers: authHeaders(),
    });
    return parseJson(res);
  },

  async approveLeadEmail(leadId: string, actor: string): Promise<{ lead: CrmLeadRecord }> {
    const res = await fetch(`/api/phase4/leads/${encodeURIComponent(leadId)}/approve-email`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ actor }),
    });
    return parseJson(res);
  },

  async getTeamPerformance(team = 'All'): Promise<{ reps: SalesRepRecord[]; teams: string[] }> {
    const res = await fetch(`/api/phase4/team-performance?team=${encodeURIComponent(team)}`);
    return parseJson(res);
  },

  async getAiAgentAnalytics(): Promise<AiAgentAnalyticsRecord> {
    const res = await fetch('/api/phase4/agent-analytics');
    return parseJson(res);
  },

  async askBiAnalyst(question: string): Promise<BiAnalystAnswer> {
    const res = await fetch('/api/phase4/bi/ask', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ question }),
    });
    return parseJson(res);
  },

  async compileReport(
    reportType: Phase4ReportType,
    options?: { meetingId?: string; dateRangeLabel?: string }
  ): Promise<{ payload: ExportableReportPayload }> {
    const res = await fetch('/api/phase4/reports/compile', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ reportType, ...options }),
    });
    return parseJson(res);
  },

  async listSchedules(): Promise<{ schedules: ReportScheduleRecord[]; history: ReportHistoryRecord[] }> {
    const res = await fetch('/api/phase4/schedules');
    return parseJson(res);
  },

  async createSchedule(payload: {
    name: string;
    reportType: Phase4ReportType;
    cadence: 'Daily' | 'Weekly' | 'Monthly' | 'Custom';
    exportFormat: 'PDF' | 'CSV' | 'Excel';
    deliveryEmail?: string;
    emailAuthorized?: boolean;
    customStartDate?: string;
    customEndDate?: string;
    actor?: string;
  }): Promise<{ schedules: ReportScheduleRecord[]; history: ReportHistoryRecord[] }> {
    const res = await fetch('/api/phase4/schedules', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async runReportNow(payload: {
    scheduleId?: string;
    reportType: Phase4ReportType;
    exportFormat: 'PDF' | 'CSV' | 'Excel';
    dateRangeLabel?: string;
    recipientEmail?: string;
    emailAuthorized?: boolean;
    actor?: string;
  }): Promise<{ id: string; payload: ExportableReportPayload; deliveryStatus: string; generatedAt: string }> {
    const res = await fetch('/api/phase4/schedules/run', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async listAlerts(): Promise<{ alerts: AlertRecord[]; rules: AlertRuleRecord[] }> {
    const res = await fetch('/api/phase4/alerts');
    return parseJson(res);
  },

  async updateAlertStatus(
    id: string,
    status: 'Acknowledged' | 'Resolved',
    actor: string
  ): Promise<{ alert: AlertRecord }> {
    const res = await fetch(`/api/phase4/alerts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ status, actor }),
    });
    return parseJson(res);
  },

  async updateAlertRule(
    id: string,
    patch: { enabled?: boolean; thresholdValue?: number; severity?: string; actor?: string }
  ): Promise<{ rules: AlertRuleRecord[] }> {
    const res = await fetch(`/api/phase4/alert-rules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify(patch),
    });
    return parseJson(res);
  },

  async listAuditLogs(limit = 100): Promise<{ logs: AuditLogRecord[] }> {
    const res = await fetch(`/api/phase4/audit-logs?limit=${limit}`);
    return parseJson(res);
  },
};

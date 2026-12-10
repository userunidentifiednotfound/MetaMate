import type {
  AiUsageSummaryRecord,
  ApprovalRequestRecord,
  BrainDecisionRecord,
  CompanyProductRecord,
  CrawlHistoryRecord,
  DemoActionLogRecord,
  DemoAppRecord,
  LiveSessionControls,
  LiveTranscriptTurn,
  RagQueryResult,
  SalesIntelAnalysisRecord,
  ScreenAnalysisRecord,
} from '../types/metamate';

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

export const phase3Api = {
  // Usage & Telemetry
  async getUsage(): Promise<AiUsageSummaryRecord> {
    const res = await fetch('/api/usage');
    return parseJson<AiUsageSummaryRecord>(res);
  },

  // Module 1: Product Intelligence Crawler & Vector RAG
  async listCompanies(): Promise<{ companies: CompanyProductRecord[]; history: CrawlHistoryRecord[] }> {
    const res = await fetch('/api/product-intelligence/companies');
    return parseJson(res);
  },

  async crawlWebsite(payload: {
    websiteUrl: string;
    companyId?: string;
    autoRefreshHours?: number;
  }): Promise<{
    company: CompanyProductRecord;
    sitemapFound: boolean;
    pagesCrawled: number;
    chunksCreated: number;
  }> {
    const res = await fetch('/api/product-intelligence/crawl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async queryRag(companyId: string, question: string): Promise<RagQueryResult> {
    const res = await fetch('/api/product-intelligence/rag-query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, question }),
    });
    return parseJson(res);
  },

  async deleteCompany(companyId: string): Promise<{ ok: boolean }> {
    const res = await fetch(`/api/product-intelligence/companies/${encodeURIComponent(companyId)}`, {
      method: 'DELETE',
    });
    return parseJson(res);
  },

  // Module 2, 3, 5: Live Meeting Intelligence, Audio, Screen, Voice & Brain
  async getLiveSession(meetingId: string): Promise<{
    meetingId: string;
    controls: LiveSessionControls;
    transcripts: LiveTranscriptTurn[];
    latestScreen: ScreenAnalysisRecord | null;
    decisions: BrainDecisionRecord[];
    approvals: ApprovalRequestRecord[];
  }> {
    const res = await fetch(`/api/live/session/${encodeURIComponent(meetingId)}`);
    return parseJson(res);
  },

  async updateLiveControls(
    meetingId: string,
    patch: Partial<LiveSessionControls>
  ): Promise<{ controls: LiveSessionControls }> {
    const res = await fetch(`/api/live/session/${encodeURIComponent(meetingId)}/controls`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return parseJson(res);
  },

  async transcribeAudio(payload: {
    meetingId: string;
    audioBase64: string;
    mimeType: string;
    speaker?: string;
    consentConfirmed: boolean;
  }): Promise<{ transcript: LiveTranscriptTurn }> {
    const res = await fetch('/api/live/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async appendTranscriptTurn(payload: {
    meetingId: string;
    speaker: string;
    speakerRole: 'prospect' | 'agent' | 'human_rep' | 'system';
    text: string;
  }): Promise<{ transcript: LiveTranscriptTurn }> {
    const res = await fetch('/api/live/transcript-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async analyzeScreen(payload: {
    meetingId: string;
    companyId: string;
    imageBase64: string;
    mimeType?: string;
    changePercent?: number;
    consentConfirmed: boolean;
  }): Promise<{ analysis: ScreenAnalysisRecord }> {
    const res = await fetch('/api/live/analyze-screen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async synthesizeVoice(payload: {
    text: string;
    voiceProfile?: string;
    role?: string;
    language?: string;
  }): Promise<{ audioBase64: string; mimeType: string; voiceName: string; latencyMs: number }> {
    const res = await fetch('/api/live/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async runBrain(payload: {
    meetingId: string;
    companyId?: string;
    utterance: string;
    speaker?: string;
    role?: string;
    selfSellingMode?: boolean;
    demoContext?: string;
    responseSpeed?: 'fast' | 'balanced';
    appendProspectTurn?: boolean;
  }): Promise<{
    blocked: boolean;
    reason?: string;
    decision?: BrainDecisionRecord;
    agentTurn?: LiveTranscriptTurn;
    approvalRequest?: ApprovalRequestRecord | null;
  }> {
    const res = await fetch('/api/live/brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  // Module 7: Human-in-the-Loop Approvals
  async listApprovals(meetingId?: string): Promise<{ approvals: ApprovalRequestRecord[] }> {
    const qs = meetingId ? `?meetingId=${encodeURIComponent(meetingId)}` : '';
    const res = await fetch(`/api/approvals${qs}`);
    return parseJson(res);
  },

  async resolveApproval(
    id: string,
    decision: 'Approved' | 'Rejected',
    resolvedBy: string,
    note?: string
  ): Promise<{ approval: ApprovalRequestRecord }> {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, resolvedBy, note }),
    });
    return parseJson(res);
  },

  // Module 4: Demo Control Center
  async listDemoApps(): Promise<{ apps: DemoAppRecord[]; logs: DemoActionLogRecord[] }> {
    const res = await fetch('/api/demo/apps');
    return parseJson(res);
  },

  async createDemoApp(payload: {
    name: string;
    companyId: string;
    startUrl: string;
    loginUrl?: string;
    username?: string;
    password?: string;
  }): Promise<{ app: DemoAppRecord; apps: DemoAppRecord[] }> {
    const res = await fetch('/api/demo/apps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async executeDemoStep(payload: {
    demoAppId: string;
    workflowId?: string;
    stepIndex: number;
    actionType: string;
    targetLabel: string;
    targetUrl: string;
    voiceNarration: string;
    meetingId?: string;
  }): Promise<{ app: DemoAppRecord; actionLog: DemoActionLogRecord }> {
    const res = await fetch('/api/demo/execute-step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async emergencyStopDemo(): Promise<{ stoppedAt: string; apps: DemoAppRecord[] }> {
    const res = await fetch('/api/demo/emergency-stop', { method: 'POST' });
    return parseJson(res);
  },

  // Module 6: Gemini Sales Intelligence
  async getLatestSalesIntelligence(): Promise<{ analysis: SalesIntelAnalysisRecord | null }> {
    const res = await fetch('/api/sales-intelligence/latest');
    return parseJson(res);
  },

  async runSalesIntelligence(payload: {
    leads: Array<{ company: string; status: string; score: number; requirements: string[]; summaryNote: string }>;
    reports: Array<{ company: string; qualificationScore: number; executiveSummary: string }>;
  }): Promise<{ analysis: SalesIntelAnalysisRecord }> {
    const res = await fetch('/api/sales-intelligence/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },
};

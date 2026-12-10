import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// AES-256-GCM Encryption for Stored Demo Credentials (Never Returned Plaintext)
// ---------------------------------------------------------------------------

const DERIVED_KEY = crypto.scryptSync(
  process.env.METAMATE_CREDENTIAL_KEY || `metamate-demo-vault-${process.cwd()}`,
  'metamate-phase3-demo-salt',
  32
);

function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DERIVED_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split(':');
  if (parts.length !== 3) return '';
  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const data = Buffer.from(parts[2], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', DERIVED_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function maskEmailOrUser(raw: string): string {
  if (!raw) return 'Not configured';
  if (raw.includes('@')) {
    const [local, domain] = raw.split('@');
    return `${local.slice(0, 2)}***@${domain}`;
  }
  return `${raw.slice(0, 2)}***`;
}

const DESTRUCTIVE_ACTION_REGEX =
  /\b(delete|drop|destroy|purge|terminate|charge|payment|wire|transfer|checkout|purchase|billing|revoke all|wipe)\b/i;

export function initDemoAndHitlTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_apps (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      company_id TEXT NOT NULL,
      approved_domain TEXT NOT NULL,
      start_url TEXT NOT NULL,
      login_url TEXT NOT NULL DEFAULT '',
      username_masked TEXT NOT NULL DEFAULT '',
      username_enc TEXT NOT NULL DEFAULT '',
      password_enc TEXT NOT NULL DEFAULT '',
      session_status TEXT NOT NULL DEFAULT 'Idle',
      current_page_url TEXT NOT NULL DEFAULT '',
      allow_non_destructive_only INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS demo_workflows (
      id TEXT PRIMARY KEY,
      demo_app_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS demo_action_logs (
      id TEXT PRIMARY KEY,
      demo_app_id TEXT NOT NULL,
      workflow_id TEXT,
      step_index INTEGER NOT NULL DEFAULT 0,
      action_type TEXT NOT NULL,
      target_label TEXT NOT NULL,
      target_url TEXT NOT NULL,
      voice_narration TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_queue (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      category TEXT NOT NULL,
      summary TEXT NOT NULL,
      proposed_response TEXT NOT NULL,
      requested_by_role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      resolved_by TEXT,
      resolution_note TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS live_session_controls (
      meeting_id TEXT PRIMARY KEY,
      agent_paused INTEGER NOT NULL DEFAULT 0,
      human_takeover INTEGER NOT NULL DEFAULT 0,
      browser_stopped INTEGER NOT NULL DEFAULT 0,
      consent_confirmed INTEGER NOT NULL DEFAULT 0,
      self_selling_mode INTEGER NOT NULL DEFAULT 0,
      active_company_id TEXT NOT NULL DEFAULT 'co-cloudstack',
      updated_at TEXT NOT NULL
    );
  `);

  seedDemoAppsIfEmpty(db);
}

function seedDemoAppsIfEmpty(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as c FROM demo_apps').get() as { c: number };
  if (existing.c > 0) return;

  const ts = nowIso();
  const apps = [
    {
      id: 'demo-metamate-self',
      name: 'MetaMate Live SaaS Workspace',
      company_id: 'co-metamate-self',
      approved_domain: 'metamate.ai',
      start_url: 'https://metamate.ai/dashboard/overview',
      login_url: 'https://metamate.ai/login',
      username_masked: 'de***@metamate.ai',
      username_enc: encryptSecret('demo-agent@metamate.ai'),
      password_enc: encryptSecret('sandbox-demo-token-non-prod'),
    },
    {
      id: 'demo-cloudstack-sandbox',
      name: 'CloudStack Revenue OS Sandbox',
      company_id: 'co-cloudstack',
      approved_domain: 'demo.cloudstack.example.com',
      start_url: 'https://demo.cloudstack.example.com/routing',
      login_url: 'https://demo.cloudstack.example.com/auth',
      username_masked: 'se***@cloudstack.example.com',
      username_enc: encryptSecret('se-sandbox@cloudstack.example.com'),
      password_enc: encryptSecret('sandbox-read-only-demo'),
    },
  ];

  const insApp = db.prepare(
    `INSERT INTO demo_apps (
      id, name, company_id, approved_domain, start_url, login_url,
      username_masked, username_enc, password_enc, session_status,
      current_page_url, allow_non_destructive_only, updated_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Idle', ?, 1, ?, ?)`
  );

  for (const a of apps) {
    insApp.run(
      a.id,
      a.name,
      a.company_id,
      a.approved_domain,
      a.start_url,
      a.login_url,
      a.username_masked,
      a.username_enc,
      a.password_enc,
      a.start_url,
      ts,
      ts
    );
  }

  const insWf = db.prepare(
    `INSERT INTO demo_workflows (id, demo_app_id, name, description, steps_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  insWf.run(
    'wf-mm-self-pitch',
    'demo-metamate-self',
    'MetaMate End-to-End Self-Demo Walkthrough',
    'Demonstrates how MetaMate learns a product website, attends meetings, understands shared screens, and enforces human-in-the-loop governance.',
    JSON.stringify([
      {
        actionType: 'navigate',
        targetLabel: 'Product Intelligence Engine',
        targetUrl: 'https://metamate.ai/dashboard/product-intelligence',
        voiceNarration:
          'First, let me show you Product Intelligence. You enter your website URL once, and MetaMate crawls your public pages and sitemap into a source-cited knowledge base.',
        consequential: false,
      },
      {
        actionType: 'highlight',
        targetLabel: 'Calendar & Autonomous Scheduler',
        targetUrl: 'https://metamate.ai/dashboard/meetings',
        voiceNarration:
          'Next, Google Calendar sync automatically identifies upcoming Google Meet sessions and prepares pre-meeting briefings with transparent AI identity.',
        consequential: false,
      },
      {
        actionType: 'click',
        targetLabel: 'Live Agent Monitor & Screen Understanding',
        targetUrl: 'https://metamate.ai/dashboard/live-monitor',
        voiceNarration:
          'During the live meeting, MetaMate listens with participant consent, analyzes shared screen changes in real time, and answers questions with verified citations.',
        consequential: false,
      },
      {
        actionType: 'scroll',
        targetLabel: 'Human-in-the-Loop Governance Queue',
        targetUrl: 'https://metamate.ai/dashboard/live-monitor#approvals',
        voiceNarration:
          'Finally, any pricing commitment, discount, or contract step routes directly to your human-in-the-loop approval queue—and your rep can take over in one click.',
        consequential: false,
      },
    ]),
    ts
  );

  insWf.run(
    'wf-cs-routing',
    'demo-cloudstack-sandbox',
    'Multi-Region Inbound Lead Routing Walkthrough',
    'Walks a prospect through territory assignment rules, SLA timers, and CRM attribution inside the CloudStack sandbox.',
    JSON.stringify([
      {
        actionType: 'navigate',
        targetLabel: 'Automated Revenue Routing Canvas',
        targetUrl: 'https://demo.cloudstack.example.com/routing',
        voiceNarration:
          'Here in the Automated Revenue Routing workspace, inbound enterprise leads are matched to territory and named-account rules in under 300 milliseconds.',
        consequential: false,
      },
      {
        actionType: 'click',
        targetLabel: 'EMEA & North America Territory Matrix',
        targetUrl: 'https://demo.cloudstack.example.com/routing/territories',
        voiceNarration:
          'Notice how round-robin queues automatically honor rep capacity and timezone hours without manual spreadsheet maintenance.',
        consequential: false,
      },
      {
        actionType: 'navigate',
        targetLabel: 'Real-Time Analytics & Audit Trail',
        targetUrl: 'https://demo.cloudstack.example.com/analytics',
        voiceNarration:
          'Every routing decision emits a signed webhook and updates pipeline attribution in real time so RevOps leaders have a single source of truth.',
        consequential: false,
      },
    ]),
    ts
  );
}

// ---------------------------------------------------------------------------
// Live Session Control State (Pause, Resume, Takeover, Emergency Stop)
// ---------------------------------------------------------------------------

export function getLiveControlState(db: DatabaseSync, meetingId: string) {
  const row = db
    .prepare('SELECT * FROM live_session_controls WHERE meeting_id = ?')
    .get(meetingId) as Record<string, unknown> | undefined;
  if (!row) {
    return {
      meetingId,
      agentPaused: false,
      humanTakeover: false,
      browserStopped: false,
      consentConfirmed: false,
      selfSellingMode: false,
      activeCompanyId: 'co-cloudstack',
      updatedAt: nowIso(),
    };
  }
  return {
    meetingId: String(row.meeting_id),
    agentPaused: Boolean(row.agent_paused),
    humanTakeover: Boolean(row.human_takeover),
    browserStopped: Boolean(row.browser_stopped),
    consentConfirmed: Boolean(row.consent_confirmed),
    selfSellingMode: Boolean(row.self_selling_mode),
    activeCompanyId: String(row.active_company_id),
    updatedAt: String(row.updated_at),
  };
}

export function updateLiveControlState(
  db: DatabaseSync,
  meetingId: string,
  patch: Partial<{
    agentPaused: boolean;
    humanTakeover: boolean;
    browserStopped: boolean;
    consentConfirmed: boolean;
    selfSellingMode: boolean;
    activeCompanyId: string;
  }>
) {
  const current = getLiveControlState(db, meetingId);
  const next = {
    agentPaused: patch.agentPaused ?? current.agentPaused,
    humanTakeover: patch.humanTakeover ?? current.humanTakeover,
    browserStopped: patch.browserStopped ?? current.browserStopped,
    consentConfirmed: patch.consentConfirmed ?? current.consentConfirmed,
    selfSellingMode: patch.selfSellingMode ?? current.selfSellingMode,
    activeCompanyId: patch.activeCompanyId ?? current.activeCompanyId,
  };
  const ts = nowIso();
  db.prepare(
    `INSERT INTO live_session_controls (
      meeting_id, agent_paused, human_takeover, browser_stopped,
      consent_confirmed, self_selling_mode, active_company_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(meeting_id) DO UPDATE SET
      agent_paused = excluded.agent_paused,
      human_takeover = excluded.human_takeover,
      browser_stopped = excluded.browser_stopped,
      consent_confirmed = excluded.consent_confirmed,
      self_selling_mode = excluded.self_selling_mode,
      active_company_id = excluded.active_company_id,
      updated_at = excluded.updated_at`
  ).run(
    meetingId,
    next.agentPaused ? 1 : 0,
    next.humanTakeover ? 1 : 0,
    next.browserStopped ? 1 : 0,
    next.consentConfirmed ? 1 : 0,
    next.selfSellingMode ? 1 : 0,
    next.activeCompanyId,
    ts
  );
  return getLiveControlState(db, meetingId);
}

// ---------------------------------------------------------------------------
// Human-in-the-Loop Approval Queue (Module 7)
// ---------------------------------------------------------------------------

export function createApprovalRequest(
  db: DatabaseSync,
  params: {
    meetingId: string;
    category: string;
    summary: string;
    proposedResponse: string;
    requestedByRole: string;
  }
) {
  const id = `apr-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO approval_queue (
      id, meeting_id, category, summary, proposed_response, requested_by_role, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`
  ).run(
    id,
    params.meetingId,
    params.category.slice(0, 80),
    params.summary.slice(0, 500),
    params.proposedResponse.slice(0, 1200),
    params.requestedByRole,
    createdAt
  );
  return {
    id,
    meetingId: params.meetingId,
    category: params.category.slice(0, 80),
    summary: params.summary.slice(0, 500),
    proposedResponse: params.proposedResponse.slice(0, 1200),
    requestedByRole: params.requestedByRole,
    status: 'Pending',
    resolvedBy: null,
    resolutionNote: null,
    createdAt,
    resolvedAt: null,
  };
}

export function listApprovals(db: DatabaseSync, meetingId?: string) {
  const rows = meetingId
    ? (db
        .prepare('SELECT * FROM approval_queue WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 40')
        .all(meetingId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM approval_queue ORDER BY created_at DESC LIMIT 40')
        .all() as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: String(r.id),
    meetingId: String(r.meeting_id),
    category: String(r.category),
    summary: String(r.summary),
    proposedResponse: String(r.proposed_response),
    requestedByRole: String(r.requested_by_role),
    status: String(r.status),
    resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  }));
}

export function resolveApprovalRequest(
  db: DatabaseSync,
  id: string,
  decision: 'Approved' | 'Rejected',
  resolvedBy: string,
  note?: string
) {
  const existing = db.prepare('SELECT * FROM approval_queue WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const resolvedAt = nowIso();
  db.prepare(
    'UPDATE approval_queue SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = ? WHERE id = ?'
  ).run(decision, resolvedBy.slice(0, 80), (note || '').slice(0, 400), resolvedAt, id);

  const updated = db.prepare('SELECT * FROM approval_queue WHERE id = ?').get(id) as Record<string, unknown>;
  return {
    id: String(updated.id),
    meetingId: String(updated.meeting_id),
    category: String(updated.category),
    summary: String(updated.summary),
    proposedResponse: String(updated.proposed_response),
    requestedByRole: String(updated.requested_by_role),
    status: String(updated.status),
    resolvedBy: updated.resolved_by ? String(updated.resolved_by) : null,
    resolutionNote: updated.resolution_note ? String(updated.resolution_note) : null,
    createdAt: String(updated.created_at),
    resolvedAt: updated.resolved_at ? String(updated.resolved_at) : null,
  };
}

// ---------------------------------------------------------------------------
// Demo Control Center: Apps, Workflows, Domain Guardrails & Action Execution
// ---------------------------------------------------------------------------

function mapDemoAppRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name),
    companyId: String(row.company_id),
    approvedDomain: String(row.approved_domain),
    startUrl: String(row.start_url),
    loginUrl: String(row.login_url),
    usernameMasked: String(row.username_masked || 'Not configured'),
    hasEncryptedCredentials: Boolean(row.password_enc),
    sessionStatus: String(row.session_status || 'Idle'),
    currentPageUrl: String(row.current_page_url || row.start_url),
    allowNonDestructiveOnly: Boolean(row.allow_non_destructive_only),
    updatedAt: String(row.updated_at),
  };
}

export function listDemoApps(db: DatabaseSync) {
  const appRows = db.prepare('SELECT * FROM demo_apps ORDER BY created_at ASC').all() as Array<
    Record<string, unknown>
  >;
  const wfRows = db.prepare('SELECT * FROM demo_workflows ORDER BY created_at ASC').all() as Array<
    Record<string, unknown>
  >;
  const workflowsByApp = new Map<string, unknown[]>();
  for (const w of wfRows) {
    const appId = String(w.demo_app_id);
    const list = workflowsByApp.get(appId) || [];
    list.push({
      id: String(w.id),
      demoAppId: appId,
      name: String(w.name),
      description: String(w.description),
      steps: JSON.parse(String(w.steps_json || '[]')),
      createdAt: String(w.created_at),
    });
    workflowsByApp.set(appId, list);
  }
  return appRows.map((row) => ({
    ...mapDemoAppRow(row),
    workflows: workflowsByApp.get(String(row.id)) || [],
  }));
}

export function createDemoApp(
  db: DatabaseSync,
  params: {
    name: string;
    companyId: string;
    startUrl: string;
    loginUrl?: string;
    username?: string;
    password?: string;
  }
) {
  let parsed: URL;
  try {
    parsed = new URL(params.startUrl.trim());
  } catch {
    throw new Error('Start URL must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS demo environments are permitted.');
  }
  const approvedDomain = parsed.hostname.toLowerCase();
  if (approvedDomain === 'localhost' || approvedDomain.endsWith('.internal')) {
    throw new Error('Local or internal hostnames cannot be registered as cloud demo apps.');
  }

  const id = `demo-${crypto.randomUUID().slice(0, 8)}`;
  const ts = nowIso();
  const userMasked = maskEmailOrUser((params.username || '').trim());
  const userEnc = params.username ? encryptSecret(params.username.trim()) : '';
  const passEnc = params.password ? encryptSecret(params.password) : '';

  db.prepare(
    `INSERT INTO demo_apps (
      id, name, company_id, approved_domain, start_url, login_url,
      username_masked, username_enc, password_enc, session_status,
      current_page_url, allow_non_destructive_only, updated_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Idle', ?, 1, ?, ?)`
  ).run(
    id,
    params.name.trim().slice(0, 100),
    params.companyId || 'co-cloudstack',
    approvedDomain,
    parsed.toString(),
    (params.loginUrl || '').trim(),
    userMasked,
    userEnc,
    passEnc,
    parsed.toString(),
    ts,
    ts
  );

  // Create a default starter workflow for the newly registered demo app
  const wfId = `wf-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO demo_workflows (id, demo_app_id, name, description, steps_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    wfId,
    id,
    `${params.name.trim()} — Core Product Overview`,
    'Non-destructive guided tour starting from the approved application landing workspace.',
    JSON.stringify([
      {
        actionType: 'navigate',
        targetLabel: `${params.name.trim()} Workspace`,
        targetUrl: parsed.toString(),
        voiceNarration: `Welcome to ${params.name.trim()}. I am navigating to the main workspace to highlight the core capabilities relevant to your team.`,
        consequential: false,
      },
      {
        actionType: 'highlight',
        targetLabel: 'Primary Navigation & Key Controls',
        targetUrl: parsed.toString(),
        voiceNarration:
          'Here you can see the primary workflow navigation and live status panels that teams use day-to-day.',
        consequential: false,
      },
    ]),
    ts
  );

  const row = db.prepare('SELECT * FROM demo_apps WHERE id = ?').get(id) as Record<string, unknown>;
  return mapDemoAppRow(row);
}

export function listDemoActionLogs(db: DatabaseSync, demoAppId?: string, limit = 40) {
  const rows = demoAppId
    ? (db
        .prepare('SELECT * FROM demo_action_logs WHERE demo_app_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(demoAppId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM demo_action_logs ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: String(r.id),
    demoAppId: String(r.demo_app_id),
    workflowId: r.workflow_id ? String(r.workflow_id) : null,
    stepIndex: Number(r.step_index || 0),
    actionType: String(r.action_type),
    targetLabel: String(r.target_label),
    targetUrl: String(r.target_url),
    voiceNarration: String(r.voice_narration),
    status: String(r.status),
    createdAt: String(r.created_at),
  }));
}

export function executeDemoStepSafe(
  db: DatabaseSync,
  params: {
    demoAppId: string;
    workflowId?: string;
    stepIndex: number;
    actionType: string;
    targetLabel: string;
    targetUrl: string;
    voiceNarration: string;
    meetingId?: string;
    broadcast?: (event: string, payload: unknown) => void;
  }
) {
  const appRow = db.prepare('SELECT * FROM demo_apps WHERE id = ?').get(params.demoAppId) as
    | Record<string, unknown>
    | undefined;
  if (!appRow) {
    throw new Error('Demo application not found.');
  }
  const app = mapDemoAppRow(appRow);

  // Domain Allowlist Validation
  let targetParsed: URL;
  try {
    targetParsed = new URL(params.targetUrl);
  } catch {
    throw new Error('Demo step target URL is invalid.');
  }
  const host = targetParsed.hostname.toLowerCase();
  if (host !== app.approvedDomain && !host.endsWith(`.${app.approvedDomain}`)) {
    const blockedLog = logDemoAction(db, {
      ...params,
      status: 'Blocked (Unapproved Domain)',
    });
    params.broadcast?.('demo:action', blockedLog);
    throw new Error(
      `Security guardrail blocked navigation to "${host}". Only approved domain "${app.approvedDomain}" is allowed.`
    );
  }

  // Non-Destructive Guardrail Check
  if (DESTRUCTIVE_ACTION_REGEX.test(`${params.actionType} ${params.targetLabel}`)) {
    const blockedLog = logDemoAction(db, {
      ...params,
      status: 'Blocked (Destructive Action Policy)',
    });
    params.broadcast?.('demo:action', blockedLog);
    if (params.meetingId) {
      const apr = createApprovalRequest(db, {
        meetingId: params.meetingId,
        category: 'Demo Safety Guardrail',
        summary: `Blocked potentially destructive demo action "${params.targetLabel}" on ${app.approvedDomain}.`,
        proposedResponse: 'Skipping destructive action per non-destructive demo policy.',
        requestedByRole: 'Product Specialist',
      });
      params.broadcast?.('approval:created', apr);
    }
    throw new Error(
      `Non-destructive guardrail blocked "${params.targetLabel}". Destructive or financial actions are disabled during autonomous demos.`
    );
  }

  const ts = nowIso();
  db.prepare(
    'UPDATE demo_apps SET session_status = ?, current_page_url = ?, updated_at = ? WHERE id = ?'
  ).run('Running Demo', targetParsed.toString(), ts, app.id);

  const actionLog = logDemoAction(db, {
    ...params,
    targetUrl: targetParsed.toString(),
    status: 'Executed',
  });

  const updatedRow = db.prepare('SELECT * FROM demo_apps WHERE id = ?').get(app.id) as Record<string, unknown>;
  const updatedApp = mapDemoAppRow(updatedRow);
  params.broadcast?.('demo:status', updatedApp);
  params.broadcast?.('demo:action', actionLog);

  return { app: updatedApp, actionLog };
}

function logDemoAction(
  db: DatabaseSync,
  params: {
    demoAppId: string;
    workflowId?: string;
    stepIndex: number;
    actionType: string;
    targetLabel: string;
    targetUrl: string;
    voiceNarration: string;
    status: string;
  }
) {
  const id = `act-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO demo_action_logs (
      id, demo_app_id, workflow_id, step_index, action_type,
      target_label, target_url, voice_narration, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.demoAppId,
    params.workflowId || null,
    params.stepIndex,
    params.actionType,
    params.targetLabel,
    params.targetUrl,
    params.voiceNarration,
    params.status,
    createdAt
  );
  return {
    id,
    demoAppId: params.demoAppId,
    workflowId: params.workflowId || null,
    stepIndex: params.stepIndex,
    actionType: params.actionType,
    targetLabel: params.targetLabel,
    targetUrl: params.targetUrl,
    voiceNarration: params.voiceNarration,
    status: params.status,
    createdAt,
  };
}

export function emergencyStopAllBrowserAutomation(
  db: DatabaseSync,
  broadcast?: (event: string, payload: unknown) => void
) {
  const ts = nowIso();
  db.prepare(`UPDATE demo_apps SET session_status = 'Stopped (Emergency)', updated_at = ?`).run(ts);
  db.prepare(`UPDATE live_session_controls SET browser_stopped = 1, updated_at = ?`).run(ts);

  const actionLog = logDemoAction(db, {
    demoAppId: 'all',
    stepIndex: 0,
    actionType: 'emergency_stop',
    targetLabel: 'All Browser Demo Sessions',
    targetUrl: 'about:blank',
    voiceNarration: 'Emergency browser automation stop triggered by human operator.',
    status: 'Stopped',
  });

  broadcast?.('demo:emergency_stop', { stoppedAt: ts });
  broadcast?.('demo:action', actionLog);
  return { stoppedAt: ts, apps: listDemoApps(db) };
}

import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type Phase3IntegrationId =
  | 'salesforce'
  | 'hubspot'
  | 'slack'
  | 'zoom'
  | 'notion'
  | 'linear';

export type AvailableIntegrationId =
  | 'google_calendar'
  | 'google_meet'
  | 'workspace_email';

export type IntegrationCategory =
  | 'Calendar'
  | 'Conferencing'
  | 'CRM'
  | 'Messaging'
  | 'Knowledge Management'
  | 'Product Management';

export interface Phase3IntegrationDefinition {
  id: Phase3IntegrationId;
  name: string;
  category: IntegrationCategory;
  shortDescription: string;
  plannedCapabilities: string[];
  minimumOAuthScopes: string[];
  authMethod: 'OAuth 2.0 (Least Privilege)';
  phaseLabel: 'Phase 3';
  status: 'planned';
}

export interface IntegrationAdapter {
  readonly id: string;
  readonly name: string;
  readonly category: IntegrationCategory;
  readonly phase: 'available' | 'phase3';
  readonly authType: 'oauth2' | 'local_runner' | 'smtp_env';
  readonly minimumScopes: readonly string[];
  getCapabilities(): string[];
  getAuthorizationPreview(): {
    supported: boolean;
    authType: string;
    minimumScopes: readonly string[];
    operational: boolean;
    note: string;
  };
}

export interface IntegrationWaitlistSubscription {
  id: string;
  integrationId: Phase3IntegrationId;
  integrationName: string;
  email: string;
  status: 'Subscribed' | 'Unsubscribed';
  createdAt: string;
  updatedAt: string;
}

export interface AvailableIntegrationSettings {
  integrationId: AvailableIntegrationId;
  syncIntervalMinutes: number;
  autoImportMeetLinks: boolean;
  readOnlyScopeEnforced: boolean;
  autoSendInvites: boolean;
  autoSendReports: boolean;
  updatedAt: string;
}

export interface IntegrationActivityLog {
  id: string;
  integrationId: string;
  integrationName: string;
  action: string;
  status: 'success' | 'info' | 'warning' | 'error';
  detail: string;
  actor: string;
  createdAt: string;
}

export const PHASE3_INTEGRATIONS: readonly Phase3IntegrationDefinition[] = [
  {
    id: 'salesforce',
    name: 'Salesforce CRM',
    category: 'CRM',
    shortDescription:
      'Bi-directional Opportunity synchronization for AI qualification scores, prospect requirements, and executive demo summaries.',
    plannedCapabilities: [
      'Push AI qualification scores into Salesforce Opportunity records.',
      'Synchronize prospect requirements.',
      'Attach executive demonstration summaries.',
      'Update opportunity information.',
      'Track sales pipeline activity.',
    ],
    minimumOAuthScopes: ['api', 'refresh_token', 'offline_access'],
    authMethod: 'OAuth 2.0 (Least Privilege)',
    phaseLabel: 'Phase 3',
    status: 'planned',
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    category: 'CRM',
    shortDescription:
      'Synchronize contact lifecycle stages, attach demo transcripts, and automate follow-up workflows tied to real engagement.',
    plannedCapabilities: [
      'Synchronize contact lifecycle stages.',
      'Attach meeting transcripts and demonstration summaries.',
      'Synchronize prospect information.',
      'Trigger automated follow-up sequences.',
      'Track lead engagement and conversion.',
    ],
    minimumOAuthScopes: [
      'crm.objects.contacts.read',
      'crm.objects.contacts.write',
      'crm.objects.deals.read',
    ],
    authMethod: 'OAuth 2.0 (Least Privilege)',
    phaseLabel: 'Phase 3',
    status: 'planned',
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'Messaging',
    shortDescription:
      'Deliver instant qualification briefs, high-intent prospect notifications, and configurable channel alerts for revenue teams.',
    plannedCapabilities: [
      'Send post-demonstration qualification briefs.',
      'Notify revenue teams about high-intent prospects.',
      'Send important meeting summaries.',
      'Generate real-time sales opportunity alerts.',
      'Support configurable notification channels.',
    ],
    minimumOAuthScopes: ['chat:write', 'channels:read'],
    authMethod: 'OAuth 2.0 (Least Privilege)',
    phaseLabel: 'Phase 3',
    status: 'planned',
  },
  {
    id: 'zoom',
    name: 'Zoom Meetings',
    category: 'Conferencing',
    shortDescription:
      'Join authorized external Zoom calls with transparent AI participant identity, screen comprehension, and live demonstrations.',
    plannedCapabilities: [
      'Join authorized Zoom prospect meetings.',
      'Transparent AI participant identity.',
      'Real-time meeting intelligence.',
      'Conversation and screen understanding.',
      'Session activity logging.',
      'Product demonstrations.',
    ],
    minimumOAuthScopes: ['meeting:read', 'meeting_token:read:local_recording'],
    authMethod: 'OAuth 2.0 (Least Privilege)',
    phaseLabel: 'Phase 3',
    status: 'planned',
  },
  {
    id: 'notion',
    name: 'Notion Knowledge Base',
    category: 'Knowledge Management',
    shortDescription:
      'Keep agent RAG memory current by indexing company docs, release notes, sales battlecards, and objection playbooks.',
    plannedCapabilities: [
      'Index company documentation.',
      'Synchronize product release notes.',
      'Import sales battlecards.',
      'Learn objection-handling playbooks.',
      "Update the agent's searchable knowledge base.",
      'Maintain source references and synchronization history.',
    ],
    minimumOAuthScopes: ['read_content'],
    authMethod: 'OAuth 2.0 (Least Privilege)',
    phaseLabel: 'Phase 3',
    status: 'planned',
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'Product Management',
    shortDescription:
      'Transform prospect feature requests and demo feedback into categorized draft Linear issues with recurring demand tracking.',
    plannedCapabilities: [
      'Capture prospect feature requests.',
      'Convert demonstration feedback into structured product insights.',
      'Create draft Linear issues.',
      'Categorize feature requests.',
      'Identify recurring customer requirements.',
      'Track product feedback and issue status.',
    ],
    minimumOAuthScopes: ['read', 'issues:create'],
    authMethod: 'OAuth 2.0 (Least Privilege)',
    phaseLabel: 'Phase 3',
    status: 'planned',
  },
];

// Independent modular adapter registry so each Phase 3 connector can be implemented & enabled autonomously
function createPlannedPhase3Adapter(def: Phase3IntegrationDefinition): IntegrationAdapter {
  return {
    id: def.id,
    name: def.name,
    category: def.category,
    phase: 'phase3',
    authType: 'oauth2',
    minimumScopes: def.minimumOAuthScopes,
    getCapabilities: () => [...def.plannedCapabilities],
    getAuthorizationPreview: () => ({
      supported: true,
      authType: def.authMethod,
      minimumScopes: def.minimumOAuthScopes,
      operational: false,
      note: `${def.name} OAuth adapter is scheduled for Phase 3 release and is not yet active.`,
    }),
  };
}

export const INTEGRATION_ADAPTERS: Record<string, IntegrationAdapter> = {
  google_calendar: {
    id: 'google_calendar',
    name: 'Google Calendar',
    category: 'Calendar',
    phase: 'available',
    authType: 'oauth2',
    minimumScopes: ['https://www.googleapis.com/auth/calendar.events.readonly'],
    getCapabilities: () => [
      'Read upcoming calendar events using read-only least-privilege OAuth.',
      'Extract valid Google Meet URLs automatically.',
      'Schedule authorized AI attendance with human-approval controls.',
    ],
    getAuthorizationPreview: () => ({
      supported: true,
      authType: 'OAuth 2.0 (Firebase GoogleAuthProvider)',
      minimumScopes: ['https://www.googleapis.com/auth/calendar.events.readonly'],
      operational: true,
      note: 'Client-side OAuth token passed via Bearer header per session; never stored in plaintext DB.',
    }),
  },
  google_meet: {
    id: 'google_meet',
    name: 'Google Meet & Instant Rooms',
    category: 'Conferencing',
    phase: 'available',
    authType: 'local_runner',
    minimumScopes: ['Authorized Google Meet URL allowlist'],
    getCapabilities: () => [
      'Strict meet.google.com URL validation and duplicate session prevention.',
      'Live browser media bridge and Instant MetaMate Rooms with transparent AI identity.',
      'Live screen understanding, multi-language voice, and post-call reporting.',
    ],
    getAuthorizationPreview: () => ({
      supported: false,
      authType: 'Domain-Allowlisted Meeting Runner',
      minimumScopes: ['meet.google.com URL validation', 'Operator admission controls'],
      operational: true,
      note: 'Active in workspace. Configured via Agent Governance & Live Console.',
    }),
  },
  workspace_email: {
    id: 'workspace_email',
    name: 'Automated Scheduling & Report Emails',
    category: 'Messaging',
    phase: 'available',
    authType: 'smtp_env',
    minimumScopes: ['SMTP_HOST / server-side transport'],
    getCapabilities: () => [
      'Send meeting invitation emails to scheduled prospects and attendees.',
      'Automatically dispatch executive post-call reports when sessions end.',
      'Record complete delivery receipts in Automated Email Dispatches.',
    ],
    getAuthorizationPreview: () => ({
      supported: false,
      authType: 'Server-Side SMTP / Workspace Outbox',
      minimumScopes: ['Server environment SMTP credentials only'],
      operational: true,
      note: 'Server-side credentials only; outbox fallback persists every dispatch safely.',
    }),
  },
  salesforce: createPlannedPhase3Adapter(PHASE3_INTEGRATIONS[0]),
  hubspot: createPlannedPhase3Adapter(PHASE3_INTEGRATIONS[1]),
  slack: createPlannedPhase3Adapter(PHASE3_INTEGRATIONS[2]),
  zoom: createPlannedPhase3Adapter(PHASE3_INTEGRATIONS[3]),
  notion: createPlannedPhase3Adapter(PHASE3_INTEGRATIONS[4]),
  linear: createPlannedPhase3Adapter(PHASE3_INTEGRATIONS[5]),
};

export function initIntegrationTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS integration_waitlist_subscriptions (
      id TEXT PRIMARY KEY,
      integration_id TEXT NOT NULL,
      integration_name TEXT NOT NULL,
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Subscribed',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(integration_id, email)
    );

    CREATE TABLE IF NOT EXISTS integration_preferences (
      integration_id TEXT PRIMARY KEY,
      sync_interval_minutes INTEGER NOT NULL DEFAULT 15,
      auto_import_meet_links INTEGER NOT NULL DEFAULT 1,
      read_only_scope_enforced INTEGER NOT NULL DEFAULT 1,
      auto_send_invites INTEGER NOT NULL DEFAULT 1,
      auto_send_reports INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integration_activity_logs (
      id TEXT PRIMARY KEY,
      integration_id TEXT NOT NULL,
      integration_name TEXT NOT NULL,
      action TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'info',
      detail TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const now = new Date().toISOString();
  const seedPref = db.prepare(
    `INSERT OR IGNORE INTO integration_preferences (
      integration_id, sync_interval_minutes, auto_import_meet_links,
      read_only_scope_enforced, auto_send_invites, auto_send_reports, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  seedPref.run('google_calendar', 15, 1, 1, 1, 1, now);
  seedPref.run('google_meet', 5, 1, 1, 1, 1, now);
  seedPref.run('workspace_email', 5, 1, 1, 1, 1, now);
}

export function normalizeEmailAddress(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function isPhase3IntegrationId(id: string): id is Phase3IntegrationId {
  return PHASE3_INTEGRATIONS.some((item) => item.id === id);
}

export function getPhase3Definition(id: string): Phase3IntegrationDefinition | undefined {
  return PHASE3_INTEGRATIONS.find((item) => item.id === id);
}

function mapSubscriptionRow(row: Record<string, unknown>): IntegrationWaitlistSubscription {
  return {
    id: String(row.id),
    integrationId: String(row.integration_id) as Phase3IntegrationId,
    integrationName: String(row.integration_name),
    email: String(row.email),
    status: String(row.status) === 'Unsubscribed' ? 'Unsubscribed' : 'Subscribed',
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapActivityLogRow(row: Record<string, unknown>): IntegrationActivityLog {
  const rawStatus = String(row.status || 'info');
  const status: IntegrationActivityLog['status'] =
    rawStatus === 'success' || rawStatus === 'warning' || rawStatus === 'error'
      ? rawStatus
      : 'info';
  return {
    id: String(row.id),
    integrationId: String(row.integration_id),
    integrationName: String(row.integration_name),
    action: String(row.action),
    status,
    detail: String(row.detail),
    actor: String(row.actor),
    createdAt: String(row.created_at),
  };
}

export function recordIntegrationActivity(
  db: DatabaseSync,
  entry: {
    integrationId: string;
    integrationName: string;
    action: string;
    status?: 'success' | 'info' | 'warning' | 'error';
    detail: string;
    actor?: string;
  }
): IntegrationActivityLog {
  const id = `intlog-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  const status = entry.status || 'info';
  const actor = String(entry.actor || 'Workspace Operator').slice(0, 80);

  db.prepare(
    `INSERT INTO integration_activity_logs (
      id, integration_id, integration_name, action, status, detail, actor, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    entry.integrationId,
    entry.integrationName,
    entry.action,
    status,
    entry.detail.slice(0, 400),
    actor,
    createdAt
  );

  return {
    id,
    integrationId: entry.integrationId,
    integrationName: entry.integrationName,
    action: entry.action,
    status,
    detail: entry.detail.slice(0, 400),
    actor,
    createdAt,
  };
}

export function listIntegrationActivityLogs(db: DatabaseSync, limit = 25): IntegrationActivityLog[] {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT id, integration_id, integration_name, action, status, detail, actor, created_at
       FROM integration_activity_logs ORDER BY created_at DESC LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapActivityLogRow);
}

export function listWaitlistSubscriptions(
  db: DatabaseSync,
  emailFilter?: string
): IntegrationWaitlistSubscription[] {
  const cleanEmail = normalizeEmailAddress(emailFilter);
  const rows = cleanEmail
    ? (db
        .prepare(
          `SELECT * FROM integration_waitlist_subscriptions
           WHERE email = ? AND status = 'Subscribed'
           ORDER BY updated_at DESC`
        )
        .all(cleanEmail) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT * FROM integration_waitlist_subscriptions
           WHERE status = 'Subscribed'
           ORDER BY updated_at DESC LIMIT 200`
        )
        .all() as Array<Record<string, unknown>>);
  return rows.map(mapSubscriptionRow);
}

export function getWaitlistCountsByIntegration(db: DatabaseSync): Record<string, number> {
  const rows = db
    .prepare(
      `SELECT integration_id, COUNT(*) as cnt
       FROM integration_waitlist_subscriptions
       WHERE status = 'Subscribed'
       GROUP BY integration_id`
    )
    .all() as Array<{ integration_id: string; cnt: number }>;

  const counts: Record<string, number> = {};
  for (const r of rows) {
    counts[String(r.integration_id)] = Number(r.cnt || 0);
  }
  return counts;
}

export function subscribeToPhase3Integration(
  db: DatabaseSync,
  params: { integrationId: string; email: string }
): {
  ok: true;
  subscription: IntegrationWaitlistSubscription;
} | {
  ok: false;
  code: 400 | 404 | 409;
  error: string;
} {
  const def = getPhase3Definition(params.integrationId);
  if (!def) {
    return {
      ok: false,
      code: 404,
      error: 'Selected Phase 3 integration was not found.',
    };
  }

  const normalizedEmail = normalizeEmailAddress(params.email);
  if (!isValidEmailAddress(normalizedEmail)) {
    return {
      ok: false,
      code: 400,
      error: 'Please enter a valid work or personal email address.',
    };
  }

  const existing = db
    .prepare(
      `SELECT * FROM integration_waitlist_subscriptions
       WHERE integration_id = ? AND email = ?`
    )
    .get(def.id, normalizedEmail) as Record<string, unknown> | undefined;

  if (existing && String(existing.status) === 'Subscribed') {
    return {
      ok: false,
      code: 409,
      error: `${normalizedEmail} is already registered for ${def.name} notifications.`,
    };
  }

  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      `UPDATE integration_waitlist_subscriptions
       SET status = 'Subscribed', integration_name = ?, updated_at = ?
       WHERE id = ?`
    ).run(def.name, now, String(existing.id));

    const updated = db
      .prepare('SELECT * FROM integration_waitlist_subscriptions WHERE id = ?')
      .get(String(existing.id)) as Record<string, unknown>;

    recordIntegrationActivity(db, {
      integrationId: def.id,
      integrationName: def.name,
      action: 'Notification Registered',
      status: 'success',
      detail: `Re-subscribed ${normalizedEmail} for ${def.name} Phase 3 release updates.`,
      actor: normalizedEmail,
    });

    return { ok: true, subscription: mapSubscriptionRow(updated) };
  }

  const id = `sub-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO integration_waitlist_subscriptions (
      id, integration_id, integration_name, email, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'Subscribed', ?, ?)`
  ).run(id, def.id, def.name, normalizedEmail, now, now);

  const created = db
    .prepare('SELECT * FROM integration_waitlist_subscriptions WHERE id = ?')
    .get(id) as Record<string, unknown>;

  recordIntegrationActivity(db, {
    integrationId: def.id,
    integrationName: def.name,
    action: 'Notification Registered',
    status: 'success',
    detail: `Registered ${normalizedEmail} to be notified when ${def.name} launches in Phase 3.`,
    actor: normalizedEmail,
  });

  return { ok: true, subscription: mapSubscriptionRow(created) };
}

export function unsubscribeFromPhase3Integration(
  db: DatabaseSync,
  params: { id?: string; integrationId?: string; email?: string }
): {
  ok: true;
  subscription: IntegrationWaitlistSubscription;
} | {
  ok: false;
  code: 400 | 404;
  error: string;
} {
  let row: Record<string, unknown> | undefined;

  if (params.id) {
    row = db
      .prepare('SELECT * FROM integration_waitlist_subscriptions WHERE id = ?')
      .get(String(params.id).trim()) as Record<string, unknown> | undefined;
  } else {
    const cleanEmail = normalizeEmailAddress(params.email);
    const integrationId = String(params.integrationId || '').trim();
    if (!integrationId || !isValidEmailAddress(cleanEmail)) {
      return {
        ok: false,
        code: 400,
        error: 'integrationId and a valid email address are required to unsubscribe.',
      };
    }
    row = db
      .prepare(
        `SELECT * FROM integration_waitlist_subscriptions
         WHERE integration_id = ? AND email = ?`
      )
      .get(integrationId, cleanEmail) as Record<string, unknown> | undefined;
  }

  if (!row || String(row.status) === 'Unsubscribed') {
    return {
      ok: false,
      code: 404,
      error: 'No active notification subscription was found for that email and integration.',
    };
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE integration_waitlist_subscriptions
     SET status = 'Unsubscribed', updated_at = ?
     WHERE id = ?`
  ).run(now, String(row.id));

  const updated = db
    .prepare('SELECT * FROM integration_waitlist_subscriptions WHERE id = ?')
    .get(String(row.id)) as Record<string, unknown>;
  const mapped = mapSubscriptionRow(updated);

  recordIntegrationActivity(db, {
    integrationId: mapped.integrationId,
    integrationName: mapped.integrationName,
    action: 'Notification Unsubscribed',
    status: 'info',
    detail: `Removed ${mapped.email} from ${mapped.integrationName} Phase 3 release alerts.`,
    actor: mapped.email,
  });

  return { ok: true, subscription: mapped };
}

export function getAllAvailableIntegrationPreferences(
  db: DatabaseSync
): Record<AvailableIntegrationId, AvailableIntegrationSettings> {
  const rows = db
    .prepare('SELECT * FROM integration_preferences')
    .all() as Array<Record<string, unknown>>;

  const map: Record<string, AvailableIntegrationSettings> = {};
  for (const r of rows) {
    const id = String(r.integration_id) as AvailableIntegrationId;
    map[id] = {
      integrationId: id,
      syncIntervalMinutes: Number(r.sync_interval_minutes || 15),
      autoImportMeetLinks: Boolean(r.auto_import_meet_links),
      readOnlyScopeEnforced: Boolean(r.read_only_scope_enforced),
      autoSendInvites: Boolean(r.auto_send_invites),
      autoSendReports: Boolean(r.auto_send_reports),
      updatedAt: String(r.updated_at || ''),
    };
  }

  const fallbackNow = new Date().toISOString();
  return {
    google_calendar: map.google_calendar || {
      integrationId: 'google_calendar',
      syncIntervalMinutes: 15,
      autoImportMeetLinks: true,
      readOnlyScopeEnforced: true,
      autoSendInvites: true,
      autoSendReports: true,
      updatedAt: fallbackNow,
    },
    google_meet: map.google_meet || {
      integrationId: 'google_meet',
      syncIntervalMinutes: 5,
      autoImportMeetLinks: true,
      readOnlyScopeEnforced: true,
      autoSendInvites: true,
      autoSendReports: true,
      updatedAt: fallbackNow,
    },
    workspace_email: map.workspace_email || {
      integrationId: 'workspace_email',
      syncIntervalMinutes: 5,
      autoImportMeetLinks: true,
      readOnlyScopeEnforced: true,
      autoSendInvites: true,
      autoSendReports: true,
      updatedAt: fallbackNow,
    },
  };
}

export function updateAvailableIntegrationPreferences(
  db: DatabaseSync,
  integrationId: AvailableIntegrationId,
  patch: Partial<{
    syncIntervalMinutes: number;
    autoImportMeetLinks: boolean;
    readOnlyScopeEnforced: boolean;
    autoSendInvites: boolean;
    autoSendReports: boolean;
  }>,
  actor = 'Workspace Operator'
): AvailableIntegrationSettings {
  const current = getAllAvailableIntegrationPreferences(db)[integrationId];
  const next: AvailableIntegrationSettings = {
    integrationId,
    syncIntervalMinutes:
      patch.syncIntervalMinutes !== undefined
        ? Math.min(120, Math.max(5, Math.round(Number(patch.syncIntervalMinutes) || 15)))
        : current.syncIntervalMinutes,
    autoImportMeetLinks:
      patch.autoImportMeetLinks !== undefined
        ? Boolean(patch.autoImportMeetLinks)
        : current.autoImportMeetLinks,
    readOnlyScopeEnforced:
      patch.readOnlyScopeEnforced !== undefined
        ? Boolean(patch.readOnlyScopeEnforced)
        : current.readOnlyScopeEnforced,
    autoSendInvites:
      patch.autoSendInvites !== undefined ? Boolean(patch.autoSendInvites) : current.autoSendInvites,
    autoSendReports:
      patch.autoSendReports !== undefined ? Boolean(patch.autoSendReports) : current.autoSendReports,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO integration_preferences (
      integration_id, sync_interval_minutes, auto_import_meet_links,
      read_only_scope_enforced, auto_send_invites, auto_send_reports, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(integration_id) DO UPDATE SET
      sync_interval_minutes = excluded.sync_interval_minutes,
      auto_import_meet_links = excluded.auto_import_meet_links,
      read_only_scope_enforced = excluded.read_only_scope_enforced,
      auto_send_invites = excluded.auto_send_invites,
      auto_send_reports = excluded.auto_send_reports,
      updated_at = excluded.updated_at`
  ).run(
    integrationId,
    next.syncIntervalMinutes,
    next.autoImportMeetLinks ? 1 : 0,
    next.readOnlyScopeEnforced ? 1 : 0,
    next.autoSendInvites ? 1 : 0,
    next.autoSendReports ? 1 : 0,
    next.updatedAt
  );

  const displayName = INTEGRATION_ADAPTERS[integrationId]?.name || integrationId;
  recordIntegrationActivity(db, {
    integrationId,
    integrationName: displayName,
    action: 'Configuration Updated',
    status: 'success',
    detail: `Updated sync & permission preferences (${next.syncIntervalMinutes}m interval, read-only guard ${next.readOnlyScopeEnforced ? 'enabled' : 'disabled'}).`,
    actor,
  });

  return next;
}

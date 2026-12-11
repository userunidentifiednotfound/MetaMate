import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  executeGeminiWithModelFallback,
  getAiClient,
  isGeminiConfigured,
  Type,
} from './geminiClient.ts';
import {
  PHASE3_INTEGRATIONS,
  recordIntegrationActivity,
  type Phase3IntegrationId,
} from './integrationsEngine.ts';
import {
  decryptTokenPayload,
  encryptTokenPayload,
  generatePkceChallenge,
  getRedirectUri,
} from './oauthHelpers.ts';

export interface ProviderOAuthEnvSpec {
  id: Phase3IntegrationId;
  name: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  authorizeUrl: () => string;
  tokenUrl: () => string;
  defaultScopes: string[];
  scopeSeparator: string;
  usesPkce?: boolean;
  tokenAuthStyle: 'body' | 'basic_form' | 'basic_json';
  extraAuthorizeParams?: Record<string, string>;
  developerPortalUrl: string;
  setupSteps: string[];
  defaultPermissions: Record<string, boolean>;
  permissionLabels: Array<{ key: string; label: string; description: string }>;
}

export interface StoredOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  instanceUrl?: string;
  teamId?: string;
  teamName?: string;
  workspaceName?: string;
  botId?: string;
  rawScope?: string;
}

export interface Phase3ConnectionSummary {
  integrationId: Phase3IntegrationId;
  oauthConfigured: boolean;
  missingEnvVars: string[];
  redirectUri: string;
  developerPortalUrl: string;
  setupSteps: string[];
  status: 'connected' | 'disconnected' | 'error';
  accountLabel: string | null;
  externalOrgId: string | null;
  instanceUrl: string | null;
  grantedScopes: string[];
  permissions: Record<string, boolean>;
  permissionDefinitions: Array<{ key: string; label: string; description: string }>;
  syncIntervalMinutes: number;
  autoSyncEnabled: boolean;
  defaultTargetId: string | null;
  defaultTargetLabel: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  connectedAt: string | null;
  syncedItemsCount: number;
}

export interface SyncedIntegrationItemRecord {
  id: string;
  integrationId: Phase3IntegrationId;
  itemType: string;
  externalId: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  externalUrl: string | null;
  metadata: Record<string, unknown>;
  syncedAt: string;
}

export const PHASE3_PROVIDER_SPECS: Record<Phase3IntegrationId, ProviderOAuthEnvSpec> = {
  salesforce: {
    id: 'salesforce',
    name: 'Salesforce CRM',
    clientIdEnv: 'SALESFORCE_CLIENT_ID',
    clientSecretEnv: 'SALESFORCE_CLIENT_SECRET',
    authorizeUrl: () =>
      `${(process.env['SALESFORCE_LOGIN_URL'] || 'https://login.salesforce.com').replace(/\/+$/, '')}/services/oauth2/authorize`,
    tokenUrl: () =>
      `${(process.env['SALESFORCE_LOGIN_URL'] || 'https://login.salesforce.com').replace(/\/+$/, '')}/services/oauth2/token`,
    defaultScopes: ['api', 'refresh_token', 'offline_access'],
    scopeSeparator: ' ',
    usesPkce: true,
    tokenAuthStyle: 'body',
    extraAuthorizeParams: { prompt: 'login consent' },
    developerPortalUrl: 'https://login.salesforce.com',
    setupSteps: [
      'Create an External Client App / Connected App in Salesforce Setup -> App Manager.',
      'Enable OAuth Settings with scopes: api, refresh_token, offline_access.',
      'Add the exact Callback URL below and copy Consumer Key & Consumer Secret into Settings > Secrets.',
    ],
    defaultPermissions: {
      pushQualificationScores: true,
      syncProspectRequirements: true,
      attachDemoSummaries: true,
      updateOpportunities: true,
      trackPipelineActivity: true,
    },
    permissionLabels: [
      {
        key: 'pushQualificationScores',
        label: 'Push AI qualification scores',
        description: 'Write structured qualification scorecards to Salesforce Opportunities.',
      },
      {
        key: 'syncProspectRequirements',
        label: 'Synchronize prospect requirements',
        description: 'Sync discovered technical & buying requirements into CRM notes.',
      },
      {
        key: 'attachDemoSummaries',
        label: 'Attach executive demo summaries',
        description: 'Log completed demonstration summaries as CRM Tasks/Notes.',
      },
      {
        key: 'updateOpportunities',
        label: 'Update opportunity information',
        description: 'Update Opportunity NextStep and description fields after demos.',
      },
      {
        key: 'trackPipelineActivity',
        label: 'Track sales pipeline activity',
        description: 'Pull recent Opportunities and monitor stage status in MetaMate.',
      },
    ],
  },
  hubspot: {
    id: 'hubspot',
    name: 'HubSpot',
    clientIdEnv: 'HUBSPOT_CLIENT_ID',
    clientSecretEnv: 'HUBSPOT_CLIENT_SECRET',
    authorizeUrl: () => 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: () => 'https://api.hubapi.com/oauth/v1/token',
    defaultScopes: [
      'crm.objects.contacts.read',
      'crm.objects.contacts.write',
      'crm.objects.deals.read',
    ],
    scopeSeparator: ' ',
    tokenAuthStyle: 'body',
    developerPortalUrl: 'https://developers.hubspot.com',
    setupSteps: [
      'Open HubSpot Developer Portal -> Apps -> Create Public App.',
      'Under Auth, add scopes crm.objects.contacts.read, crm.objects.contacts.write, crm.objects.deals.read.',
      'Add the exact Redirect URL below and store HUBSPOT_CLIENT_ID & HUBSPOT_CLIENT_SECRET in Settings > Secrets.',
    ],
    defaultPermissions: {
      syncLifecycleStages: true,
      attachMeetingTranscripts: true,
      syncProspectInfo: true,
      triggerFollowUpSequences: false,
      trackLeadEngagement: true,
    },
    permissionLabels: [
      {
        key: 'syncLifecycleStages',
        label: 'Synchronize contact lifecycle stages',
        description: 'Update HubSpot lifecycle stage based on live qualification outcome.',
      },
      {
        key: 'attachMeetingTranscripts',
        label: 'Attach meeting transcripts & summaries',
        description: 'Create HubSpot CRM engagement notes linked to prospect contacts.',
      },
      {
        key: 'syncProspectInfo',
        label: 'Synchronize prospect information',
        description: 'Create or update contact company, role, and qualification metadata.',
      },
      {
        key: 'triggerFollowUpSequences',
        label: 'Trigger automated follow-up workflows',
        description: 'Enroll high-intent contacts via engagement property triggers.',
      },
      {
        key: 'trackLeadEngagement',
        label: 'Track lead engagement & conversion',
        description: 'Sync HubSpot contacts and deals into MetaMate CRM overview.',
      },
    ],
  },
  slack: {
    id: 'slack',
    name: 'Slack',
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    authorizeUrl: () => 'https://slack.com/oauth/v2/authorize',
    tokenUrl: () => 'https://slack.com/api/oauth.v2.access',
    defaultScopes: ['chat:write', 'channels:read', 'groups:read'],
    scopeSeparator: ',',
    tokenAuthStyle: 'body',
    developerPortalUrl: 'https://api.slack.com/apps',
    setupSteps: [
      'Create a Slack App at api.slack.com/apps -> OAuth & Permissions.',
      'Add Bot Token Scopes: chat:write, channels:read, groups:read.',
      'Add the exact Redirect URL below and save SLACK_CLIENT_ID & SLACK_CLIENT_SECRET in Settings > Secrets.',
    ],
    defaultPermissions: {
      sendQualificationBriefs: true,
      notifyHighIntentProspects: true,
      sendMeetingSummaries: true,
      sendOpportunityAlerts: true,
      configurableChannels: true,
    },
    permissionLabels: [
      {
        key: 'sendQualificationBriefs',
        label: 'Post-demonstration qualification briefs',
        description: 'Send AI qualification scorecards to the selected revenue channel.',
      },
      {
        key: 'notifyHighIntentProspects',
        label: 'High-intent prospect alerts',
        description: 'Alert revenue teams immediately when qualification score >= 80%.',
      },
      {
        key: 'sendMeetingSummaries',
        label: 'Important meeting summaries',
        description: 'Post executive call takeaways and next steps after calls end.',
      },
      {
        key: 'sendOpportunityAlerts',
        label: 'Real-time sales opportunity alerts',
        description: 'Notify team channels on urgent pricing or human escalation requests.',
      },
      {
        key: 'configurableChannels',
        label: 'Configurable notification channels',
        description: 'Select specific public or private Slack channels per workspace.',
      },
    ],
  },
  zoom: {
    id: 'zoom',
    name: 'Zoom Meetings',
    clientIdEnv: 'ZOOM_CLIENT_ID',
    clientSecretEnv: 'ZOOM_CLIENT_SECRET',
    authorizeUrl: () => 'https://zoom.us/oauth/authorize',
    tokenUrl: () => 'https://zoom.us/oauth/token',
    defaultScopes: ['meeting:read:list_meetings', 'user:read:user'],
    scopeSeparator: ' ',
    tokenAuthStyle: 'basic_form',
    developerPortalUrl: 'https://marketplace.zoom.us',
    setupSteps: [
      'Open Zoom App Marketplace -> Build App -> General App (OAuth).',
      'Add minimum scopes for listing upcoming user meetings & reading profile.',
      'Add the exact Redirect URI below and save ZOOM_CLIENT_ID & ZOOM_CLIENT_SECRET in Settings > Secrets.',
    ],
    defaultPermissions: {
      joinAuthorizedMeetings: true,
      transparentAiIdentity: true,
      realTimeIntelligence: true,
      conversationScreenUnderstanding: true,
      sessionActivityLogging: true,
      productDemonstrations: true,
    },
    permissionLabels: [
      {
        key: 'joinAuthorizedMeetings',
        label: 'Import & attend authorized Zoom meetings',
        description: 'Sync upcoming Zoom meetings for operator-approved AI attendance.',
      },
      {
        key: 'transparentAiIdentity',
        label: 'Transparent AI participant identity',
        description: 'Enforce clear AI representative naming and disclosure on every call.',
      },
      {
        key: 'realTimeIntelligence',
        label: 'Real-time meeting intelligence',
        description: 'Enable live qualification analysis & next-best action guidance.',
      },
      {
        key: 'conversationScreenUnderstanding',
        label: 'Conversation & screen understanding',
        description: 'Analyze live audio and shared screen context during Zoom demos.',
      },
      {
        key: 'sessionActivityLogging',
        label: 'Session activity logging',
        description: 'Persist transcript turns, escalations, and integration audit events.',
      },
      {
        key: 'productDemonstrations',
        label: 'Interactive product demonstrations',
        description: 'Allow guided walkthrough scripts prepared from workspace product knowledge.',
      },
    ],
  },
  notion: {
    id: 'notion',
    name: 'Notion Knowledge Base',
    clientIdEnv: 'NOTION_CLIENT_ID',
    clientSecretEnv: 'NOTION_CLIENT_SECRET',
    authorizeUrl: () => 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: () => 'https://api.notion.com/v1/oauth/token',
    defaultScopes: ['read_content'],
    scopeSeparator: ' ',
    tokenAuthStyle: 'basic_json',
    extraAuthorizeParams: { owner: 'user' },
    developerPortalUrl: 'https://www.notion.so/my-integrations',
    setupSteps: [
      'Create a Public Integration at notion.so/my-integrations with Read content capability.',
      'Add the exact Redirect URI below under OAuth Domain & URIs.',
      'Save NOTION_CLIENT_ID & NOTION_CLIENT_SECRET in Settings > Secrets, then select pages during authorization.',
    ],
    defaultPermissions: {
      indexCompanyDocs: true,
      syncReleaseNotes: true,
      importSalesBattlecards: true,
      learnObjectionPlaybooks: true,
      updateSearchableKb: true,
      maintainSourceHistory: true,
    },
    permissionLabels: [
      {
        key: 'indexCompanyDocs',
        label: 'Index company documentation',
        description: 'Extract authorized Notion pages into searchable RAG knowledge chunks.',
      },
      {
        key: 'syncReleaseNotes',
        label: 'Synchronize product release notes',
        description: 'Keep newly launched features accessible in live product demonstrations.',
      },
      {
        key: 'importSalesBattlecards',
        label: 'Import sales battlecards',
        description: 'Load competitive positioning & differentiation guidance for live Q&A.',
      },
      {
        key: 'learnObjectionPlaybooks',
        label: 'Learn objection-handling playbooks',
        description: 'Ground AI responses on approved security, pricing, and ROI playbooks.',
      },
      {
        key: 'updateSearchableKb',
        label: 'Update searchable knowledge base',
        description: 'Publish synced Notion chunks directly to MetaMate live RAG retrieval.',
      },
      {
        key: 'maintainSourceHistory',
        label: 'Maintain source references & history',
        description: 'Retain original Notion page URLs and sync timestamps on every chunk.',
      },
    ],
  },
  linear: {
    id: 'linear',
    name: 'Linear',
    clientIdEnv: 'LINEAR_CLIENT_ID',
    clientSecretEnv: 'LINEAR_CLIENT_SECRET',
    authorizeUrl: () => 'https://linear.app/oauth/authorize',
    tokenUrl: () => 'https://api.linear.app/oauth/token',
    defaultScopes: ['read', 'issues:create'],
    scopeSeparator: ',',
    tokenAuthStyle: 'body',
    developerPortalUrl: 'https://linear.app/settings/api',
    setupSteps: [
      'Open Linear Settings -> API -> OAuth Applications -> Create OAuth Application.',
      'Add the exact Callback URL below and request scopes: read, issues:create.',
      'Save LINEAR_CLIENT_ID & LINEAR_CLIENT_SECRET in Settings > Secrets.',
    ],
    defaultPermissions: {
      captureFeatureRequests: true,
      convertDemoFeedback: true,
      createDraftIssues: true,
      categorizeRequests: true,
      identifyRecurringNeeds: true,
      trackIssueStatus: true,
    },
    permissionLabels: [
      {
        key: 'captureFeatureRequests',
        label: 'Capture prospect feature requests',
        description: 'Identify requested product capabilities during live sales calls.',
      },
      {
        key: 'convertDemoFeedback',
        label: 'Convert demonstration feedback into insights',
        description: 'Summarize customer context and urgency into structured issue bodies.',
      },
      {
        key: 'createDraftIssues',
        label: 'Create draft Linear issues',
        description: 'Create categorized triage issues in the selected Linear engineering team.',
      },
      {
        key: 'categorizeRequests',
        label: 'Categorize feature requests',
        description: 'Tag issues cleanly by product module, priority, and customer demand.',
      },
      {
        key: 'identifyRecurringNeeds',
        label: 'Identify recurring customer requirements',
        description: 'Surface repeated prospect asks across synchronized workspace issues.',
      },
      {
        key: 'trackIssueStatus',
        label: 'Track product feedback & issue status',
        description: 'Pull live Linear workflow state updates into Integration Center.',
      },
    ],
  },
};

export function initPhase3ConnectionTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS integration_connections (
      integration_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'disconnected',
      account_label TEXT,
      external_org_id TEXT,
      instance_url TEXT,
      granted_scopes TEXT NOT NULL DEFAULT '',
      encrypted_tokens_json TEXT,
      permissions_json TEXT NOT NULL,
      sync_interval_minutes INTEGER NOT NULL DEFAULT 15,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
      default_target_id TEXT,
      default_target_label TEXT,
      last_synced_at TEXT,
      last_error TEXT,
      connected_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integration_synced_items (
      id TEXT PRIMARY KEY,
      integration_id TEXT NOT NULL,
      item_type TEXT NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      status_label TEXT NOT NULL DEFAULT '',
      external_url TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      synced_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_integration_synced_items_provider
      ON integration_synced_items (integration_id, synced_at DESC);
  `);

  const now = new Date().toISOString();
  const seed = db.prepare(`
    INSERT OR IGNORE INTO integration_connections (
      integration_id, status, granted_scopes, permissions_json,
      sync_interval_minutes, auto_sync_enabled, updated_at
    ) VALUES (?, 'disconnected', '', ?, 15, 1, ?)
  `);

  for (const def of PHASE3_INTEGRATIONS) {
    const spec = PHASE3_PROVIDER_SPECS[def.id];
    seed.run(def.id, JSON.stringify(spec.defaultPermissions), now);
  }
}

export function isProviderOAuthConfigured(id: Phase3IntegrationId): {
  configured: boolean;
  missingEnvVars: string[];
  clientId: string;
  clientSecret: string;
} {
  const spec = PHASE3_PROVIDER_SPECS[id];
  const clientId = (process.env[spec.clientIdEnv] || '').trim();
  const clientSecret = (process.env[spec.clientSecretEnv] || '').trim();
  const missingEnvVars: string[] = [];
  if (!clientId) missingEnvVars.push(spec.clientIdEnv);
  if (!clientSecret) missingEnvVars.push(spec.clientSecretEnv);
  return {
    configured: missingEnvVars.length === 0,
    missingEnvVars,
    clientId,
    clientSecret,
  };
}

function getConnectionRow(db: DatabaseSync, id: Phase3IntegrationId): Record<string, unknown> | null {
  return (
    (db.prepare('SELECT * FROM integration_connections WHERE integration_id = ?').get(id) as
      | Record<string, unknown>
      | undefined) || null
  );
}

function parseStoredTokens(row: Record<string, unknown> | null): StoredOAuthTokens | null {
  if (!row || !row.encrypted_tokens_json) return null;
  const raw = decryptTokenPayload(String(row.encrypted_tokens_json));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredOAuthTokens;
  } catch {
    return null;
  }
}

function saveEncryptedTokens(
  db: DatabaseSync,
  id: Phase3IntegrationId,
  tokens: StoredOAuthTokens,
  meta?: {
    accountLabel?: string;
    externalOrgId?: string;
    instanceUrl?: string;
    grantedScopes?: string;
    connectedAt?: string;
  }
): void {
  const now = new Date().toISOString();
  const encrypted = encryptTokenPayload(JSON.stringify(tokens));
  const row = getConnectionRow(db, id);
  const spec = PHASE3_PROVIDER_SPECS[id];

  if (!row) {
    db.prepare(
      `INSERT INTO integration_connections (
        integration_id, status, account_label, external_org_id, instance_url,
        granted_scopes, encrypted_tokens_json, permissions_json,
        sync_interval_minutes, auto_sync_enabled, connected_at, updated_at
      ) VALUES (?, 'connected', ?, ?, ?, ?, ?, ?, 15, 1, ?, ?)`
    ).run(
      id,
      meta?.accountLabel || spec.name,
      meta?.externalOrgId || null,
      meta?.instanceUrl || tokens.instanceUrl || null,
      meta?.grantedScopes || tokens.rawScope || spec.defaultScopes.join(' '),
      encrypted,
      JSON.stringify(spec.defaultPermissions),
      meta?.connectedAt || now,
      now
    );
    return;
  }

  db.prepare(
    `UPDATE integration_connections
     SET status = 'connected',
         account_label = COALESCE(?, account_label),
         external_org_id = COALESCE(?, external_org_id),
         instance_url = COALESCE(?, instance_url),
         granted_scopes = COALESCE(?, granted_scopes),
         encrypted_tokens_json = ?,
         last_error = NULL,
         connected_at = COALESCE(connected_at, ?),
         updated_at = ?
     WHERE integration_id = ?`
  ).run(
    meta?.accountLabel ?? null,
    meta?.externalOrgId ?? null,
    meta?.instanceUrl ?? tokens.instanceUrl ?? null,
    meta?.grantedScopes ?? tokens.rawScope ?? null,
    encrypted,
    meta?.connectedAt || now,
    now,
    id
  );
}

export function listPhase3Connections(db: DatabaseSync): Phase3ConnectionSummary[] {
  const rows = db
    .prepare('SELECT * FROM integration_connections')
    .all() as Array<Record<string, unknown>>;
  const byId = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    byId.set(String(r.integration_id), r);
  }

  const countsRows = db
    .prepare(
      'SELECT integration_id, COUNT(*) as cnt FROM integration_synced_items GROUP BY integration_id'
    )
    .all() as Array<{ integration_id: string; cnt: number }>;
  const countMap = new Map<string, number>();
  for (const c of countsRows) {
    countMap.set(String(c.integration_id), Number(c.cnt || 0));
  }

  const redirectUri = getRedirectUri('/auth/callback');

  return PHASE3_INTEGRATIONS.map((def) => {
    const spec = PHASE3_PROVIDER_SPECS[def.id];
    const row = byId.get(def.id);
    const oauthCheck = isProviderOAuthConfigured(def.id);
    let parsedPermissions: Record<string, boolean> = { ...spec.defaultPermissions };
    if (row?.permissions_json) {
      try {
        parsedPermissions = {
          ...spec.defaultPermissions,
          ...(JSON.parse(String(row.permissions_json)) as Record<string, boolean>),
        };
      } catch {
        // Fallback to default permissions
      }
    }

    // Verify encrypted tokens remain readable if marked connected
    let effectiveStatus: 'connected' | 'disconnected' | 'error' = 'disconnected';
    let lastError = row?.last_error ? String(row.last_error) : null;
    const rawStatus = String(row?.status || 'disconnected');
    if (rawStatus === 'connected') {
      const tokens = parseStoredTokens(row || null);
      if (tokens?.accessToken) {
        effectiveStatus = 'connected';
      } else {
        effectiveStatus = 'error';
        lastError =
          lastError ||
          'OAuth session key rotated after restart. Reconnect your account to restore API access.';
      }
    } else if (rawStatus === 'error') {
      effectiveStatus = 'error';
    }

    const grantedScopes = String(row?.granted_scopes || '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    return {
      integrationId: def.id,
      oauthConfigured: oauthCheck.configured,
      missingEnvVars: oauthCheck.missingEnvVars,
      redirectUri,
      developerPortalUrl: spec.developerPortalUrl,
      setupSteps: spec.setupSteps,
      status: effectiveStatus,
      accountLabel: row?.account_label ? String(row.account_label) : null,
      externalOrgId: row?.external_org_id ? String(row.external_org_id) : null,
      instanceUrl: row?.instance_url ? String(row.instance_url) : null,
      grantedScopes,
      permissions: parsedPermissions,
      permissionDefinitions: spec.permissionLabels,
      syncIntervalMinutes: Number(row?.sync_interval_minutes || 15),
      autoSyncEnabled: row?.auto_sync_enabled === undefined ? true : Boolean(row.auto_sync_enabled),
      defaultTargetId: row?.default_target_id ? String(row.default_target_id) : null,
      defaultTargetLabel: row?.default_target_label ? String(row.default_target_label) : null,
      lastSyncedAt: row?.last_synced_at ? String(row.last_synced_at) : null,
      lastError,
      connectedAt: row?.connected_at ? String(row.connected_at) : null,
      syncedItemsCount: countMap.get(def.id) || 0,
    };
  });
}

export function listSyncedItemsForProvider(
  db: DatabaseSync,
  integrationId?: Phase3IntegrationId
): SyncedIntegrationItemRecord[] {
  const rows = integrationId
    ? (db
        .prepare(
          'SELECT * FROM integration_synced_items WHERE integration_id = ? ORDER BY synced_at DESC LIMIT 60'
        )
        .all(integrationId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM integration_synced_items ORDER BY synced_at DESC LIMIT 120')
        .all() as Array<Record<string, unknown>>);

  return rows.map((r) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(String(r.metadata_json || '{}')) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
    return {
      id: String(r.id),
      integrationId: String(r.integration_id) as Phase3IntegrationId,
      itemType: String(r.item_type),
      externalId: String(r.external_id),
      title: String(r.title),
      subtitle: String(r.subtitle || ''),
      statusLabel: String(r.status_label || ''),
      externalUrl: r.external_url ? String(r.external_url) : null,
      metadata,
      syncedAt: String(r.synced_at),
    };
  });
}

function replaceSyncedItemsByType(
  db: DatabaseSync,
  integrationId: Phase3IntegrationId,
  itemType: string,
  items: Array<{
    externalId: string;
    title: string;
    subtitle?: string;
    statusLabel?: string;
    externalUrl?: string | null;
    metadata?: Record<string, unknown>;
  }>
): SyncedIntegrationItemRecord[] {
  const now = new Date().toISOString();
  db.prepare(
    'DELETE FROM integration_synced_items WHERE integration_id = ? AND item_type = ?'
  ).run(integrationId, itemType);

  const insert = db.prepare(`
    INSERT INTO integration_synced_items (
      id, integration_id, item_type, external_id, title, subtitle,
      status_label, external_url, metadata_json, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const out: SyncedIntegrationItemRecord[] = [];
  for (const item of items) {
    const id = `sync-${crypto.randomUUID().slice(0, 10)}`;
    const subtitle = String(item.subtitle || '').slice(0, 240);
    const statusLabel = String(item.statusLabel || '').slice(0, 80);
    const metadata = item.metadata || {};
    insert.run(
      id,
      integrationId,
      itemType,
      item.externalId,
      item.title.slice(0, 200),
      subtitle,
      statusLabel,
      item.externalUrl || null,
      JSON.stringify(metadata),
      now
    );
    out.push({
      id,
      integrationId,
      itemType,
      externalId: item.externalId,
      title: item.title.slice(0, 200),
      subtitle,
      statusLabel,
      externalUrl: item.externalUrl || null,
      metadata,
      syncedAt: now,
    });
  }
  return out;
}

export function buildProviderAuthorizationUrl(
  id: Phase3IntegrationId,
  state: string
): {
  ok: true;
  url: string;
  redirectUri: string;
  codeVerifier?: string;
} | {
  ok: false;
  code: number;
  error: string;
  missingEnvVars: string[];
  redirectUri: string;
} {
  const spec = PHASE3_PROVIDER_SPECS[id];
  const redirectUri = getRedirectUri('/auth/callback');
  const oauthCheck = isProviderOAuthConfigured(id);
  if (!oauthCheck.configured) {
    return {
      ok: false,
      code: 400,
      error: `${spec.name} OAuth credentials (${oauthCheck.missingEnvVars.join(', ')}) are not configured in Settings > Secrets.`,
      missingEnvVars: oauthCheck.missingEnvVars,
      redirectUri,
    };
  }

  const params = new URLSearchParams({
    client_id: oauthCheck.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: spec.defaultScopes.join(spec.scopeSeparator),
    state,
  });

  if (spec.extraAuthorizeParams) {
    for (const [k, v] of Object.entries(spec.extraAuthorizeParams)) {
      params.set(k, v);
    }
  }

  let codeVerifier: string | undefined;
  if (spec.usesPkce) {
    const pkce = generatePkceChallenge();
    codeVerifier = pkce.codeVerifier;
    params.set('code_challenge', pkce.codeChallenge);
    params.set('code_challenge_method', 'S256');
  }

  return {
    ok: true,
    url: `${spec.authorizeUrl()}?${params.toString()}`,
    redirectUri,
    codeVerifier,
  };
}

export async function completeProviderOAuthCallback(
  db: DatabaseSync,
  params: {
    provider: Phase3IntegrationId;
    code: string;
    redirectUri: string;
    codeVerifier?: string;
  }
): Promise<{
  ok: true;
  accountLabel: string;
} | {
  ok: false;
  error: string;
}> {
  const { provider, code, redirectUri, codeVerifier } = params;
  const spec = PHASE3_PROVIDER_SPECS[provider];
  const oauthCheck = isProviderOAuthConfigured(provider);
  if (!oauthCheck.configured) {
    return {
      ok: false,
      error: `${spec.name} OAuth credentials (${oauthCheck.missingEnvVars.join(', ')}) are missing on the server.`,
    };
  }

  let headers: Record<string, string> = { Accept: 'application/json' };
  let body: string;

  if (spec.tokenAuthStyle === 'basic_json') {
    const basic = Buffer.from(`${oauthCheck.clientId}:${oauthCheck.clientSecret}`).toString('base64');
    headers = {
      ...headers,
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/json',
    };
    body = JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });
  } else if (spec.tokenAuthStyle === 'basic_form') {
    const basic = Buffer.from(`${oauthCheck.clientId}:${oauthCheck.clientSecret}`).toString('base64');
    headers = {
      ...headers,
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }).toString();
  } else {
    headers = {
      ...headers,
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: oauthCheck.clientId,
      client_secret: oauthCheck.clientSecret,
      code,
      redirect_uri: redirectUri,
    });
    if (codeVerifier) form.set('code_verifier', codeVerifier);
    body = form.toString();
  }

  const tokenResp = await fetch(spec.tokenUrl(), {
    method: 'POST',
    headers,
    body,
  });

  const tokenJson = (await tokenResp.json().catch(() => ({}))) as Record<string, unknown>;

  if (provider === 'slack') {
    if (!tokenResp.ok || tokenJson.ok !== true || !tokenJson.access_token) {
      return {
        ok: false,
        error: String(tokenJson.error || tokenJson.message || 'Slack OAuth token exchange failed.'),
      };
    }
  } else if (!tokenResp.ok || !tokenJson.access_token) {
    return {
      ok: false,
      error: String(
        tokenJson.error_description ||
          tokenJson.error ||
          tokenJson.message ||
          `${spec.name} OAuth token exchange failed (${tokenResp.status}).`
      ),
    };
  }

  const accessToken = String(tokenJson.access_token);
  const refreshToken = tokenJson.refresh_token ? String(tokenJson.refresh_token) : undefined;
  const expiresIn = Number(tokenJson.expires_in || 0);
  const expiresAt = expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined;

  let accountLabel = `${spec.name} Workspace`;
  let externalOrgId: string | undefined;
  let instanceUrl: string | undefined;
  let grantedScopes = String(tokenJson.scope || spec.defaultScopes.join(' '));

  // Fetch verified account/workspace identity from provider using newly exchanged access token
  try {
    if (provider === 'salesforce') {
      instanceUrl = tokenJson.instance_url ? String(tokenJson.instance_url) : undefined;
      const idUrl = tokenJson.id ? String(tokenJson.id) : null;
      if (idUrl) {
        const idResp = await fetch(idUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (idResp.ok) {
          const idData = (await idResp.json()) as {
            username?: string;
            display_name?: string;
            organization_id?: string;
          };
          accountLabel = idData.username || idData.display_name || instanceUrl || accountLabel;
          externalOrgId = idData.organization_id;
        }
      }
    } else if (provider === 'hubspot') {
      const infoResp = await fetch(
        `https://api.hubapi.com/oauth/v1/access-tokens/${encodeURIComponent(accessToken)}`
      );
      if (infoResp.ok) {
        const info = (await infoResp.json()) as {
          hub_domain?: string;
          user?: string;
          hub_id?: number;
          scopes?: string[];
        };
        accountLabel = info.hub_domain
          ? `${info.hub_domain} (${info.user || 'HubSpot'})`
          : info.user || accountLabel;
        if (info.hub_id) externalOrgId = String(info.hub_id);
        if (Array.isArray(info.scopes)) grantedScopes = info.scopes.join(' ');
      }
    } else if (provider === 'slack') {
      const team = tokenJson.team as { id?: string; name?: string } | undefined;
      accountLabel = team?.name ? `${team.name} (Slack)` : accountLabel;
      externalOrgId = team?.id;
    } else if (provider === 'zoom') {
      const meResp = await fetch('https://api.zoom.us/v2/users/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (meResp.ok) {
        const me = (await meResp.json()) as {
          email?: string;
          first_name?: string;
          last_name?: string;
          account_id?: string;
        };
        accountLabel = me.email || `${me.first_name || ''} ${me.last_name || ''}`.trim() || accountLabel;
        externalOrgId = me.account_id;
      }
    } else if (provider === 'notion') {
      const wsName = tokenJson.workspace_name ? String(tokenJson.workspace_name) : '';
      accountLabel = wsName ? `${wsName} (Notion)` : accountLabel;
      externalOrgId = tokenJson.workspace_id ? String(tokenJson.workspace_id) : undefined;
    } else if (provider === 'linear') {
      const gqlResp = await fetch('https://api.linear.app/graphql', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: 'query { viewer { name email } organization { id name } }',
        }),
      });
      if (gqlResp.ok) {
        const gql = (await gqlResp.json()) as {
          data?: {
            viewer?: { name?: string; email?: string };
            organization?: { id?: string; name?: string };
          };
        };
        const orgName = gql.data?.organization?.name;
        const viewerEmail = gql.data?.viewer?.email || gql.data?.viewer?.name;
        accountLabel = orgName ? `${orgName} (${viewerEmail || 'Linear'})` : viewerEmail || accountLabel;
        externalOrgId = gql.data?.organization?.id;
      }
    }
  } catch {
    // Keep default label if identity call encounters non-fatal delay
  }

  saveEncryptedTokens(
    db,
    provider,
    {
      accessToken,
      refreshToken,
      expiresAt,
      instanceUrl,
      rawScope: grantedScopes,
    },
    {
      accountLabel,
      externalOrgId,
      instanceUrl,
      grantedScopes,
    }
  );

  recordIntegrationActivity(db, {
    integrationId: provider,
    integrationName: spec.name,
    action: 'OAuth Connected',
    status: 'success',
    detail: `Connected ${accountLabel} via OAuth 2.0 with scopes: ${grantedScopes}.`,
    actor: accountLabel,
  });

  // Trigger initial resource sync non-blocking so channels/teams/opportunities populate immediately
  void syncProviderResources(db, provider, accountLabel).catch((err) => {
    console.warn(`[MetaMate Phase3] Initial sync warning for ${provider}:`, err);
  });

  return { ok: true, accountLabel };
}

async function getValidProviderToken(
  db: DatabaseSync,
  provider: Phase3IntegrationId
): Promise<{ tokens: StoredOAuthTokens; accountLabel: string }> {
  const row = getConnectionRow(db, provider);
  const spec = PHASE3_PROVIDER_SPECS[provider];
  if (!row || String(row.status) !== 'connected') {
    throw new Error(`${spec.name} is not connected. Authorize an account first.`);
  }
  const tokens = parseStoredTokens(row);
  if (!tokens || !tokens.accessToken) {
    throw new Error(`${spec.name} OAuth session expired or key rotated. Please reconnect your account.`);
  }

  const accountLabel = String(row.account_label || spec.name);
  const isNearExpiry =
    tokens.expiresAt && tokens.expiresAt <= Date.now() + 60_000 && Boolean(tokens.refreshToken);

  if (!isNearExpiry) {
    return { tokens, accountLabel };
  }

  const refreshed = await refreshProviderAccessToken(db, provider, tokens, accountLabel);
  return { tokens: refreshed, accountLabel };
}

async function refreshProviderAccessToken(
  db: DatabaseSync,
  provider: Phase3IntegrationId,
  tokens: StoredOAuthTokens,
  accountLabel: string
): Promise<StoredOAuthTokens> {
  const spec = PHASE3_PROVIDER_SPECS[provider];
  const oauthCheck = isProviderOAuthConfigured(provider);
  if (!tokens.refreshToken || !oauthCheck.configured) {
    return tokens;
  }

  let headers: Record<string, string> = { Accept: 'application/json' };
  let body: string;

  if (spec.tokenAuthStyle === 'basic_form') {
    const basic = Buffer.from(`${oauthCheck.clientId}:${oauthCheck.clientSecret}`).toString('base64');
    headers = {
      ...headers,
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    }).toString();
  } else {
    headers = { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' };
    body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: oauthCheck.clientId,
      client_secret: oauthCheck.clientSecret,
      refresh_token: tokens.refreshToken,
    }).toString();
  }

  const resp = await fetch(spec.tokenUrl(), { method: 'POST', headers, body });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok || !data.access_token) {
    const msg = String(data.error_description || data.error || 'OAuth token refresh failed.');
    db.prepare(
      `UPDATE integration_connections SET status = 'error', last_error = ?, updated_at = ? WHERE integration_id = ?`
    ).run(msg, new Date().toISOString(), provider);
    throw new Error(`${spec.name} token refresh failed: ${msg}`);
  }

  const nextTokens: StoredOAuthTokens = {
    ...tokens,
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : tokens.refreshToken,
    expiresAt:
      Number(data.expires_in || 0) > 0
        ? Date.now() + Number(data.expires_in) * 1000
        : tokens.expiresAt,
    instanceUrl: data.instance_url ? String(data.instance_url) : tokens.instanceUrl,
  };
  saveEncryptedTokens(db, provider, nextTokens, { accountLabel });
  return nextTokens;
}

export function updatePhase3ConnectionSettings(
  db: DatabaseSync,
  provider: Phase3IntegrationId,
  patch: Partial<{
    permissions: Record<string, boolean>;
    syncIntervalMinutes: number;
    autoSyncEnabled: boolean;
    defaultTargetId: string | null;
    defaultTargetLabel: string | null;
  }>,
  actor = 'Workspace Operator'
): Phase3ConnectionSummary {
  const spec = PHASE3_PROVIDER_SPECS[provider];
  const row = getConnectionRow(db, provider);
  const now = new Date().toISOString();

  let currentPerms = { ...spec.defaultPermissions };
  if (row?.permissions_json) {
    try {
      currentPerms = {
        ...currentPerms,
        ...(JSON.parse(String(row.permissions_json)) as Record<string, boolean>),
      };
    } catch {
      // keep defaults
    }
  }

  const nextPerms: Record<string, boolean> = { ...currentPerms };
  if (patch.permissions) {
    for (const def of spec.permissionLabels) {
      if (patch.permissions[def.key] !== undefined) {
        nextPerms[def.key] = Boolean(patch.permissions[def.key]);
      }
    }
  }

  const nextInterval =
    patch.syncIntervalMinutes !== undefined
      ? Math.min(240, Math.max(5, Math.round(Number(patch.syncIntervalMinutes) || 15)))
      : Number(row?.sync_interval_minutes || 15);
  const nextAutoSync =
    patch.autoSyncEnabled !== undefined
      ? Boolean(patch.autoSyncEnabled)
      : row?.auto_sync_enabled === undefined
        ? true
        : Boolean(row.auto_sync_enabled);
  const nextTargetId =
    patch.defaultTargetId !== undefined
      ? patch.defaultTargetId || null
      : row?.default_target_id
        ? String(row.default_target_id)
        : null;
  const nextTargetLabel =
    patch.defaultTargetLabel !== undefined
      ? patch.defaultTargetLabel || null
      : row?.default_target_label
        ? String(row.default_target_label)
        : null;

  db.prepare(
    `UPDATE integration_connections
     SET permissions_json = ?,
         sync_interval_minutes = ?,
         auto_sync_enabled = ?,
         default_target_id = ?,
         default_target_label = ?,
         updated_at = ?
     WHERE integration_id = ?`
  ).run(
    JSON.stringify(nextPerms),
    nextInterval,
    nextAutoSync ? 1 : 0,
    nextTargetId,
    nextTargetLabel,
    now,
    provider
  );

  recordIntegrationActivity(db, {
    integrationId: provider,
    integrationName: spec.name,
    action: 'Settings Updated',
    status: 'success',
    detail: `Updated permissions & sync settings (${nextInterval}m interval, auto-sync ${nextAutoSync ? 'enabled' : 'disabled'}${nextTargetLabel ? `, target: ${nextTargetLabel}` : ''}).`,
    actor,
  });

  return listPhase3Connections(db).find((c) => c.integrationId === provider)!;
}

export function disconnectPhase3Provider(
  db: DatabaseSync,
  provider: Phase3IntegrationId,
  actor = 'Workspace Operator'
): void {
  const spec = PHASE3_PROVIDER_SPECS[provider];
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE integration_connections
     SET status = 'disconnected',
         account_label = NULL,
         external_org_id = NULL,
         instance_url = NULL,
         granted_scopes = '',
         encrypted_tokens_json = NULL,
         default_target_id = NULL,
         default_target_label = NULL,
         last_error = NULL,
         connected_at = NULL,
         updated_at = ?
     WHERE integration_id = ?`
  ).run(now, provider);

  db.prepare('DELETE FROM integration_synced_items WHERE integration_id = ?').run(provider);

  recordIntegrationActivity(db, {
    integrationId: provider,
    integrationName: spec.name,
    action: 'Account Disconnected',
    status: 'info',
    detail: `Disconnected ${spec.name} OAuth session and cleared cached sync items.`,
    actor,
  });
}

function extractNotionRichText(richTextArr: unknown): string {
  if (!Array.isArray(richTextArr)) return '';
  return richTextArr
    .map((item) => String((item as { plain_text?: string }).plain_text || ''))
    .join('')
    .trim();
}

function getNotionPageTitle(page: Record<string, unknown>): string {
  const props = page.properties as Record<string, Record<string, unknown>> | undefined;
  if (props) {
    for (const val of Object.values(props)) {
      if (val && val.type === 'title' && Array.isArray(val.title)) {
        const t = extractNotionRichText(val.title);
        if (t) return t;
      }
    }
  }
  return `Notion Page ${String(page.id || '').slice(0, 8)}`;
}

// ---------------------------------------------------------------------------
// Real Provider Synchronization Implementations
// ---------------------------------------------------------------------------

export async function syncProviderResources(
  db: DatabaseSync,
  provider: Phase3IntegrationId,
  actor = 'Workspace Operator'
): Promise<{
  syncedCount: number;
  items: SyncedIntegrationItemRecord[];
  summary: string;
}> {
  const spec = PHASE3_PROVIDER_SPECS[provider];
  const now = new Date().toISOString();

  try {
    const { tokens } = await getValidProviderToken(db, provider);
    let syncedItems: SyncedIntegrationItemRecord[] = [];
    let summary = '';

    if (provider === 'salesforce') {
      const baseUrl = (tokens.instanceUrl || '').replace(/\/+$/, '');
      if (!baseUrl) {
        throw new Error('Salesforce instance URL missing. Reconnect your Salesforce org.');
      }
      const soql = encodeURIComponent(
        'SELECT Id, Name, StageName, Amount, CloseDate, Account.Name FROM Opportunity ORDER BY LastModifiedDate DESC LIMIT 12'
      );
      const resp = await fetch(`${baseUrl}/services/data/v60.0/query/?q=${soql}`, {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      });
      if (!resp.ok) {
        const errBody = await resp.text();
        throw new Error(`Salesforce API error (${resp.status}): ${errBody.slice(0, 180)}`);
      }
      const data = (await resp.json()) as {
        records?: Array<{
          Id: string;
          Name: string;
          StageName?: string;
          Amount?: number;
          CloseDate?: string;
          Account?: { Name?: string };
        }>;
      };
      const records = data.records || [];
      syncedItems = replaceSyncedItemsByType(
        db,
        'salesforce',
        'opportunity',
        records.map((opp) => ({
          externalId: opp.Id,
          title: opp.Name,
          subtitle: `${opp.Account?.Name || 'Account'} · Close ${opp.CloseDate || 'TBD'}`,
          statusLabel: opp.StageName || 'Open',
          externalUrl: `${baseUrl}/${opp.Id}`,
          metadata: { amount: opp.Amount ?? null, stageName: opp.StageName || 'Open' },
        }))
      );
      summary = `Synchronized ${syncedItems.length} Salesforce Opportunities.`;
    } else if (provider === 'hubspot') {
      const [contactsResp, dealsResp] = await Promise.all([
        fetch(
          'https://api.hubapi.com/crm/v3/objects/contacts?limit=10&properties=email,firstname,lastname,lifecyclestage,company',
          { headers: { Authorization: `Bearer ${tokens.accessToken}` } }
        ),
        fetch(
          'https://api.hubapi.com/crm/v3/objects/deals?limit=10&properties=dealname,dealstage,amount',
          { headers: { Authorization: `Bearer ${tokens.accessToken}` } }
        ),
      ]);

      if (!contactsResp.ok) {
        const errTxt = await contactsResp.text();
        throw new Error(`HubSpot Contacts API (${contactsResp.status}): ${errTxt.slice(0, 180)}`);
      }

      const contactsData = (await contactsResp.json()) as {
        results?: Array<{ id: string; properties?: Record<string, string | null> }>;
      };
      const contactItems = replaceSyncedItemsByType(
        db,
        'hubspot',
        'contact',
        (contactsData.results || []).map((c) => {
          const p = c.properties || {};
          const fullName = `${p.firstname || ''} ${p.lastname || ''}`.trim() || p.email || `Contact ${c.id}`;
          return {
            externalId: c.id,
            title: fullName,
            subtitle: `${p.company || 'Company'} · ${p.email || 'No email'}`,
            statusLabel: p.lifecyclestage || 'lead',
            metadata: { email: p.email || '', company: p.company || '' },
          };
        })
      );

      let dealItems: SyncedIntegrationItemRecord[] = [];
      if (dealsResp.ok) {
        const dealsData = (await dealsResp.json()) as {
          results?: Array<{ id: string; properties?: Record<string, string | null> }>;
        };
        dealItems = replaceSyncedItemsByType(
          db,
          'hubspot',
          'deal',
          (dealsData.results || []).map((d) => {
            const p = d.properties || {};
            return {
              externalId: d.id,
              title: p.dealname || `Deal ${d.id}`,
              subtitle: p.amount ? `Amount: $${p.amount}` : 'HubSpot Deal',
              statusLabel: p.dealstage || 'active',
              metadata: { amount: p.amount || null },
            };
          })
        );
      }

      syncedItems = [...contactItems, ...dealItems];
      summary = `Synchronized ${contactItems.length} HubSpot contacts and ${dealItems.length} deals.`;
    } else if (provider === 'slack') {
      const resp = await fetch(
        'https://slack.com/api/conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=60',
        { headers: { Authorization: `Bearer ${tokens.accessToken}` } }
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        channels?: Array<{ id: string; name: string; is_private?: boolean; num_members?: number }>;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(`Slack API error: ${data.error || resp.statusText}`);
      }
      syncedItems = replaceSyncedItemsByType(
        db,
        'slack',
        'channel',
        (data.channels || []).map((ch) => ({
          externalId: ch.id,
          title: `#${ch.name}`,
          subtitle: `${ch.is_private ? 'Private channel' : 'Public channel'} · ${ch.num_members ?? 0} members`,
          statusLabel: 'Ready',
          metadata: { channelName: ch.name, isPrivate: Boolean(ch.is_private) },
        }))
      );
      summary = `Synchronized ${syncedItems.length} Slack notification channels.`;
    } else if (provider === 'zoom') {
      const resp = await fetch(
        'https://api.zoom.us/v2/users/me/meetings?type=upcoming&page_size=15',
        { headers: { Authorization: `Bearer ${tokens.accessToken}` } }
      );
      if (!resp.ok) {
        const errTxt = await resp.text();
        throw new Error(`Zoom API (${resp.status}): ${errTxt.slice(0, 180)}`);
      }
      const data = (await resp.json()) as {
        meetings?: Array<{
          id: number | string;
          topic?: string;
          start_time?: string;
          duration?: number;
          join_url?: string;
        }>;
      };
      syncedItems = replaceSyncedItemsByType(
        db,
        'zoom',
        'meeting',
        (data.meetings || []).map((m) => ({
          externalId: String(m.id),
          title: m.topic || `Zoom Meeting ${m.id}`,
          subtitle: `${m.start_time || 'Scheduled'} · ${m.duration || 30} min`,
          statusLabel: 'Upcoming',
          externalUrl: m.join_url || null,
          metadata: { startTime: m.start_time || null, duration: m.duration || 30, joinUrl: m.join_url || null },
        }))
      );
      summary = `Synchronized ${syncedItems.length} upcoming Zoom meetings.`;
    } else if (provider === 'notion') {
      const searchResp = await fetch('https://api.notion.com/v1/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.accessToken}`,
          'Notion-Version': '2022-06-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          filter: { value: 'page', property: 'object' },
          page_size: 10,
        }),
      });
      if (!searchResp.ok) {
        const errTxt = await searchResp.text();
        throw new Error(`Notion Search API (${searchResp.status}): ${errTxt.slice(0, 180)}`);
      }
      const searchData = (await searchResp.json()) as {
        results?: Array<Record<string, unknown>>;
      };
      const pages = searchData.results || [];
      const notionChunks: Array<{
        pageId: string;
        title: string;
        url: string;
        content: string;
        lastEdited: string;
      }> = [];

      for (const p of pages) {
        const pageId = String(p.id || '');
        const title = getNotionPageTitle(p);
        const pageUrl = String(p.url || `https://notion.so/${pageId.replace(/-/g, '')}`);
        const lastEdited = String(p.last_edited_time || now);
        let snippet = '';

        try {
          const blocksResp = await fetch(
            `https://api.notion.com/v1/blocks/${encodeURIComponent(pageId)}/children?page_size=25`,
            {
              headers: {
                Authorization: `Bearer ${tokens.accessToken}`,
                'Notion-Version': '2022-06-28',
              },
            }
          );
          if (blocksResp.ok) {
            const blocksData = (await blocksResp.json()) as {
              results?: Array<Record<string, unknown>>;
            };
            const lines: string[] = [];
            for (const b of blocksData.results || []) {
              const type = String(b.type || '');
              const payload = b[type] as { rich_text?: unknown } | undefined;
              const txt = extractNotionRichText(payload?.rich_text);
              if (txt) lines.push(txt);
            }
            snippet = lines.join('\n').slice(0, 1800);
          }
        } catch {
          // Non-fatal per page
        }

        notionChunks.push({
          pageId,
          title,
          url: pageUrl,
          content: snippet || `${title} — synchronized from Notion Knowledge Base.`,
          lastEdited,
        });
      }

      // Index extracted Notion pages into MetaMate's existing searchable RAG knowledge store
      if (notionChunks.length > 0) {
        const notionCompanyId = 'notion-kb-sync';
        const kbProfile = {
          companyName: 'Notion Knowledge Base',
          productName: 'Synced Playbooks, Release Notes & Battlecards',
          tagline: `Live Notion RAG index (${notionChunks.length} pages synced).`,
          industry: 'Workspace Knowledge Management',
          overview: notionChunks.map((c) => `${c.title}: ${c.content.slice(0, 160)}`).join(' | '),
          productsAndServices: notionChunks.map((c) => c.title),
          features: notionChunks.map((c) => ({
            name: c.title,
            description: c.content.slice(0, 260),
          })),
          softwareModules: [],
          businessWorkflows: [],
          pricingPlans: [],
          integrationsAndApis: ['Notion Knowledge Base'],
          targetCustomers: [],
          useCases: ['Sales Battlecards', 'Objection Handling', 'Release Notes'],
          productBenefits: [],
          faqs: [],
          documentationLinks: notionChunks.map((c) => ({ title: c.title, url: c.url })),
        };

        db.prepare(
          `INSERT INTO companies_products (
            id, name, website_url, is_self_profile, auto_refresh_hours,
            status, pages_crawled, confidence_coverage, profile_json, last_crawled_at, created_at
          ) VALUES (?, ?, ?, 0, 24, 'Indexed', ?, 95, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = 'Indexed',
            pages_crawled = excluded.pages_crawled,
            profile_json = excluded.profile_json,
            last_crawled_at = excluded.last_crawled_at`
        ).run(
          notionCompanyId,
          'Notion Knowledge Base',
          notionChunks[0].url,
          notionChunks.length,
          JSON.stringify(kbProfile),
          now,
          now
        );

        db.prepare('DELETE FROM knowledge_chunks WHERE company_id = ?').run(notionCompanyId);
        const insertChunk = db.prepare(
          `INSERT INTO knowledge_chunks (
            id, company_id, source_url, page_title, section, content, embedding_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
        );
        for (const chunk of notionChunks) {
          insertChunk.run(
            `nchunk-${crypto.randomUUID().slice(0, 8)}`,
            notionCompanyId,
            chunk.url,
            chunk.title,
            'Notion Sync',
            chunk.content,
            now
          );
        }
      }

      syncedItems = replaceSyncedItemsByType(
        db,
        'notion',
        'page',
        notionChunks.map((p) => ({
          externalId: p.pageId,
          title: p.title,
          subtitle: `${p.content.slice(0, 110)}${p.content.length > 110 ? '...' : ''}`,
          statusLabel: 'Indexed in RAG',
          externalUrl: p.url,
          metadata: { lastEdited: p.lastEdited, chars: p.content.length },
        }))
      );
      summary = `Indexed ${syncedItems.length} Notion pages into MetaMate searchable RAG memory.`;
    } else if (provider === 'linear') {
      const resp = await fetch('https://api.linear.app/graphql', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: `query {
            teams(first: 20) { nodes { id name key } }
            issues(first: 12, orderBy: updatedAt) {
              nodes { id identifier title url priorityLabel state { name } team { id name } }
            }
          }`,
        }),
      });
      const gql = (await resp.json()) as {
        errors?: Array<{ message: string }>;
        data?: {
          teams?: { nodes: Array<{ id: string; name: string; key: string }> };
          issues?: {
            nodes: Array<{
              id: string;
              identifier: string;
              title: string;
              url: string;
              priorityLabel?: string;
              state?: { name?: string };
              team?: { id?: string; name?: string };
            }>;
          };
        };
      };
      if (!resp.ok || gql.errors?.length) {
        throw new Error(gql.errors?.[0]?.message || `Linear GraphQL failed (${resp.status})`);
      }

      const teamItems = replaceSyncedItemsByType(
        db,
        'linear',
        'team',
        (gql.data?.teams?.nodes || []).map((t) => ({
          externalId: t.id,
          title: t.name,
          subtitle: `Team Key: ${t.key}`,
          statusLabel: 'Active Team',
          metadata: { key: t.key },
        }))
      );

      const issueItems = replaceSyncedItemsByType(
        db,
        'linear',
        'issue',
        (gql.data?.issues?.nodes || []).map((iss) => ({
          externalId: iss.id,
          title: `${iss.identifier}: ${iss.title}`,
          subtitle: `${iss.team?.name || 'Linear'} · ${iss.priorityLabel || 'Normal'}`,
          statusLabel: iss.state?.name || 'Triage',
          externalUrl: iss.url,
          metadata: { identifier: iss.identifier, teamId: iss.team?.id || null },
        }))
      );

      syncedItems = [...teamItems, ...issueItems];
      summary = `Synchronized ${teamItems.length} Linear teams and ${issueItems.length} issues.`;
    }

    db.prepare(
      `UPDATE integration_connections
       SET last_synced_at = ?, last_error = NULL, updated_at = ?
       WHERE integration_id = ?`
    ).run(now, now, provider);

    recordIntegrationActivity(db, {
      integrationId: provider,
      integrationName: spec.name,
      action: 'Sync Completed',
      status: 'success',
      detail: summary,
      actor,
    });

    return { syncedCount: syncedItems.length, items: syncedItems, summary };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Synchronization failed.';
    db.prepare(
      `UPDATE integration_connections SET last_error = ?, updated_at = ? WHERE integration_id = ?`
    ).run(message.slice(0, 300), now, provider);

    recordIntegrationActivity(db, {
      integrationId: provider,
      integrationName: spec.name,
      action: 'Sync Failed',
      status: 'error',
      detail: message,
      actor,
    });

    throw err;
  }
}

// ---------------------------------------------------------------------------
// Real Outbound Actions (Push CRM Records, Post Slack Briefs, Import Zoom, Create Linear Issues)
// ---------------------------------------------------------------------------

export async function pushQualificationToSalesforce(
  db: DatabaseSync,
  params: {
    opportunityId?: string;
    meetingId?: string;
    reportId?: string;
    actor?: string;
  }
): Promise<{ taskId: string; opportunityId: string; summary: string }> {
  const { tokens, accountLabel } = await getValidProviderToken(db, 'salesforce');
  const row = getConnectionRow(db, 'salesforce');
  const opportunityId = (params.opportunityId || (row?.default_target_id ? String(row.default_target_id) : '')).trim();
  if (!opportunityId) {
    throw new Error('Select a Salesforce Opportunity ID before pushing qualification records.');
  }

  const baseUrl = (tokens.instanceUrl || '').replace(/\/+$/, '');
  const report = loadReportOrLatest(db, params.reportId, params.meetingId);
  const title = report?.title || 'MetaMate AI Product Demonstration';
  const score = report?.qualificationScore ?? 85;
  const execSummary = report?.executiveSummary || 'AI-guided product demonstration completed.';
  const findings = Array.isArray(report?.keyFindings) ? report.keyFindings : [];

  const descriptionText = [
    `MetaMate AI Qualification Score: ${score}%`,
    `Executive Summary: ${execSummary}`,
    findings.length > 0 ? `Prospect Requirements & Findings:\n- ${findings.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  // Create Salesforce Task linked to Opportunity
  const taskResp = await fetch(`${baseUrl}/services/data/v60.0/sobjects/Task`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      WhatId: opportunityId,
      Subject: `MetaMate AI Demo (${score}% Qualified): ${title}`.slice(0, 255),
      Status: 'Completed',
      Priority: score >= 80 ? 'High' : 'Normal',
      Description: descriptionText.slice(0, 32000),
    }),
  });
  const taskData = (await taskResp.json().catch(() => ({}))) as { id?: string; message?: string } | Array<{ message?: string }>;
  if (!taskResp.ok) {
    const errMsg = Array.isArray(taskData) ? taskData[0]?.message : taskData.message;
    throw new Error(errMsg || `Salesforce Task creation failed (${taskResp.status}).`);
  }

  const taskId = Array.isArray(taskData) ? 'created' : String(taskData.id || 'created');

  // Update Opportunity NextStep
  await fetch(`${baseUrl}/services/data/v60.0/sobjects/Opportunity/${encodeURIComponent(opportunityId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      NextStep: `MetaMate Qualified (${score}%): ${(report?.recommendedActions?.[0] || 'Schedule next evaluation step').slice(0, 180)}`,
    }),
  }).catch(() => {});

  recordIntegrationActivity(db, {
    integrationId: 'salesforce',
    integrationName: 'Salesforce CRM',
    action: 'Opportunity Updated',
    status: 'success',
    detail: `Logged AI qualification (${score}%) & executive summary task (${taskId}) to Opportunity ${opportunityId}.`,
    actor: params.actor || accountLabel,
  });

  return {
    taskId,
    opportunityId,
    summary: `Pushed ${score}% qualification score & summary to Salesforce Opportunity ${opportunityId}.`,
  };
}

export async function syncEngagementToHubSpot(
  db: DatabaseSync,
  params: {
    contactEmail?: string;
    meetingId?: string;
    reportId?: string;
    actor?: string;
  }
): Promise<{ contactId: string; noteId: string; summary: string }> {
  const { tokens, accountLabel } = await getValidProviderToken(db, 'hubspot');
  const report = loadReportOrLatest(db, params.reportId, params.meetingId);
  const meeting = params.meetingId
    ? (db.prepare('SELECT * FROM meetings WHERE id = ?').get(params.meetingId) as Record<string, unknown> | undefined)
    : undefined;

  const targetEmail = (
    params.contactEmail ||
    (meeting?.contact_email ? String(meeting.contact_email) : '')
  )
    .trim()
    .toLowerCase();

  if (!targetEmail) {
    throw new Error('Provide a prospect contact email to sync summary & lifecycle stage to HubSpot.');
  }

  // Search existing contact by email
  const searchResp = await fetch('https://api.hubapi.com/crm/v3/objects/contacts/search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filterGroups: [
        {
          filters: [{ propertyName: 'email', operator: 'EQ', value: targetEmail }],
        },
      ],
      limit: 1,
    }),
  });
  const searchData = (await searchResp.json().catch(() => ({}))) as {
    results?: Array<{ id: string }>;
  };

  let contactId = searchData.results?.[0]?.id;
  const score = report?.qualificationScore ?? 80;
  const lifecycleStage = score >= 75 ? 'salesqualifiedlead' : 'marketingqualifiedlead';

  if (contactId) {
    await fetch(`https://api.hubapi.com/crm/v3/objects/contacts/${encodeURIComponent(contactId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { lifecyclestage: lifecycleStage },
      }),
    });
  } else {
    const createResp = await fetch('https://api.hubapi.com/crm/v3/objects/contacts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: {
          email: targetEmail,
          company: report?.company || String(meeting?.company || ''),
          lifecyclestage: lifecycleStage,
        },
      }),
    });
    const created = (await createResp.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!createResp.ok || !created.id) {
      throw new Error(created.message || `HubSpot contact upsert failed (${createResp.status}).`);
    }
    contactId = created.id;
  }

  // Create Note engagement on contact
  const noteBody = [
    `<strong>MetaMate AI Demonstration Summary (${score}% Qualified)</strong>`,
    `<p>${report?.executiveSummary || 'Product demonstration completed via MetaMate.'}</p>`,
    report?.keyFindings?.length
      ? `<ul>${report.keyFindings.map((f) => `<li>${f}</li>`).join('')}</ul>`
      : '',
  ].join('');

  const noteResp = await fetch('https://api.hubapi.com/crm/v3/objects/notes', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        hs_timestamp: String(Date.now()),
        hs_note_body: noteBody,
      },
      associations: [
        {
          to: { id: contactId },
          types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }],
        },
      ],
    }),
  });
  const noteData = (await noteResp.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!noteResp.ok || !noteData.id) {
    throw new Error(noteData.message || `HubSpot note creation failed (${noteResp.status}).`);
  }

  recordIntegrationActivity(db, {
    integrationId: 'hubspot',
    integrationName: 'HubSpot',
    action: 'Contact & Note Synced',
    status: 'success',
    detail: `Synced ${targetEmail} (${lifecycleStage}) and attached summary note ${noteData.id}.`,
    actor: params.actor || accountLabel,
  });

  return {
    contactId,
    noteId: noteData.id,
    summary: `Synced ${targetEmail} (${lifecycleStage}) and attached demo summary note in HubSpot.`,
  };
}

export async function postBriefToSlack(
  db: DatabaseSync,
  params: {
    channelId?: string;
    messageType?: 'qualification_brief' | 'high_intent_alert' | 'meeting_summary';
    meetingId?: string;
    reportId?: string;
    customText?: string;
    actor?: string;
  }
): Promise<{ channelId: string; ts: string; summary: string }> {
  const { tokens, accountLabel } = await getValidProviderToken(db, 'slack');
  const conn = getConnectionRow(db, 'slack');
  const channelId = (
    params.channelId ||
    (conn?.default_target_id ? String(conn.default_target_id) : '')
  ).trim();

  if (!channelId) {
    throw new Error('Select a Slack notification channel before posting.');
  }

  const report = loadReportOrLatest(db, params.reportId, params.meetingId);
  const company = report?.company || 'Prospect Demo';
  const score = report?.qualificationScore ?? 84;
  const labelMap = {
    qualification_brief: 'Post-Demo Qualification Brief',
    high_intent_alert: 'High-Intent Sales Opportunity Alert',
    meeting_summary: 'Executive Meeting Summary',
  };
  const header = labelMap[params.messageType || 'qualification_brief'];
  const text =
    params.customText?.trim() ||
    `*${header} — ${company}* (Qualification Score: *${score}%*)\n${
      report?.executiveSummary || 'MetaMate AI demonstration brief ready for revenue review.'
    }${
      report?.recommendedActions?.length
        ? `\n*Recommended Actions:*\n• ${report.recommendedActions.slice(0, 3).join('\n• ')}`
        : ''
    }`;

  const resp = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      channel: channelId,
      text,
    }),
  });
  const data = (await resp.json()) as { ok?: boolean; error?: string; ts?: string };
  if (!resp.ok || !data.ok) {
    throw new Error(`Slack postMessage failed: ${data.error || resp.statusText}`);
  }

  recordIntegrationActivity(db, {
    integrationId: 'slack',
    integrationName: 'Slack',
    action: header,
    status: 'success',
    detail: `Posted "${header}" for ${company} (${score}%) to channel ${channelId}.`,
    actor: params.actor || accountLabel,
  });

  return {
    channelId,
    ts: String(data.ts || ''),
    summary: `Sent "${header}" to Slack channel ${channelId}.`,
  };
}

export async function importZoomMeetingIntoScheduler(
  db: DatabaseSync,
  params: {
    zoomMeetingId: string;
    actor?: string;
    broadcastWs?: (event: string, payload: unknown) => void;
  }
): Promise<{ meetingId: string; title: string; joinUrl: string }> {
  await getValidProviderToken(db, 'zoom');
  const item = db
    .prepare(
      `SELECT * FROM integration_synced_items
       WHERE integration_id = 'zoom' AND item_type = 'meeting' AND external_id = ?`
    )
    .get(params.zoomMeetingId) as Record<string, unknown> | undefined;

  if (!item) {
    throw new Error('Zoom meeting not found in synced records. Sync Zoom Meetings first.');
  }

  const meta = JSON.parse(String(item.metadata_json || '{}')) as {
    startTime?: string;
    duration?: number;
    joinUrl?: string;
  };
  const joinUrl = meta.joinUrl || (item.external_url ? String(item.external_url) : '');
  if (!joinUrl || !/^https:\/\/([a-z0-9-]+\.)?zoom\.us\//i.test(joinUrl)) {
    throw new Error('Synced Zoom meeting does not contain a valid HTTPS Zoom join URL.');
  }

  const title = String(item.title || `Zoom Meeting ${params.zoomMeetingId}`);
  const existing = db
    .prepare('SELECT id FROM meetings WHERE normalized_meet_link = ?')
    .get(joinUrl.toLowerCase()) as { id: string } | undefined;
  if (existing) {
    throw new Error('This Zoom meeting is already imported in the MetaMate Meeting Scheduler.');
  }

  const id = `mtg-zm-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const dateTime = meta.startTime || now;
  const durationMinutes = Number(meta.duration || 30);

  db.prepare(
    `INSERT INTO meetings (
      id, title, company, company_website, contact_name, contact_email,
      attendees_json, meet_link, normalized_meet_link, meeting_mode,
      date_time, time_zone, duration_minutes, purpose, agent_role, focus_module,
      notes, status, connection_status, human_approved, auto_attend, source,
      language, created_at
    ) VALUES (?, ?, ?, '', '', '', '[]', ?, ?, 'zoom_meeting', ?, 'UTC', ?, ?, 'Sales Manager', 'Zoom Product Demo', ?, 'Scheduled', 'Idle', 1, 1, 'zoom', 'English (US)', ?)`
  ).run(
    id,
    title,
    'Zoom Prospect',
    joinUrl,
    joinUrl.toLowerCase(),
    dateTime,
    durationMinutes,
    'Imported from connected Zoom Meetings integration with transparent AI identity.',
    'Zoom authorized demonstration session.',
    now
  );

  recordIntegrationActivity(db, {
    integrationId: 'zoom',
    integrationName: 'Zoom Meetings',
    action: 'Meeting Imported',
    status: 'success',
    detail: `Imported Zoom meeting "${title}" (${params.zoomMeetingId}) into MetaMate scheduler.`,
    actor: params.actor || 'Workspace Operator',
  });

  if (params.broadcastWs) {
    const inserted = db.prepare('SELECT * FROM meetings WHERE id = ?').get(id);
    if (inserted) params.broadcastWs('meeting:updated', inserted);
  }

  return { meetingId: id, title, joinUrl };
}

export async function createLinearIssueFromFeedback(
  db: DatabaseSync,
  params: {
    teamId?: string;
    title?: string;
    description?: string;
    category?: string;
    meetingId?: string;
    reportId?: string;
    actor?: string;
  }
): Promise<{ id: string; identifier: string; title: string; url: string }> {
  const { tokens, accountLabel } = await getValidProviderToken(db, 'linear');
  const conn = getConnectionRow(db, 'linear');
  const teamId = (
    params.teamId ||
    (conn?.default_target_id ? String(conn.default_target_id) : '')
  ).trim();

  if (!teamId) {
    throw new Error('Select a Linear Team before creating draft product feedback issues.');
  }

  let issueTitle = String(params.title || '').trim();
  let issueDesc = String(params.description || '').trim();

  // If no custom title provided, derive structured feature insight from meeting/report using Gemini
  if (!issueTitle) {
    const report = loadReportOrLatest(db, params.reportId, params.meetingId);
    const contextText = report
      ? `${report.company}: ${report.executiveSummary}\nFindings: ${report.keyFindings.join('; ')}\nQuestions: ${report.prospectQuestions.join('; ')}`
      : 'Customer requested enhanced workflow automation and CRM field mapping during product demo.';

    if (isGeminiConfigured()) {
      try {
        const ai = getAiClient();
        const { result: aiResult } = await executeGeminiWithModelFallback<{
          title?: string;
          category?: string;
          description?: string;
        }>({
          db,
          operation: 'linear_issue_extraction',
          task: 'fastLite',
          invoke: async (model) => {
            const r = await ai.models.generateContent({
              model,
              contents: `Extract one concrete, concise product feature request or feedback issue from this sales demo summary:\n${contextText}`,
              config: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    category: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['title', 'category', 'description'],
                },
              },
            });
            return JSON.parse(r.text || '{}') as {
              title?: string;
              category?: string;
              description?: string;
            };
          },
        });
        issueTitle = `[Draft] ${aiResult.title || 'Customer Feature Request'}`;
        issueDesc = `Category: ${params.category || aiResult.category || 'Product Feedback'}\n\n${aiResult.description || contextText}`;
      } catch {
        issueTitle = `[Draft] Product Feedback: ${report?.company || 'Customer Demo'}`;
        issueDesc = contextText;
      }
    } else {
      issueTitle = `[Draft] Product Feedback: ${report?.company || 'Customer Demo'}`;
      issueDesc = contextText;
    }
  }

  const resp = await fetch('https://api.linear.app/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: `mutation IssueCreate($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          issue { id identifier title url state { name } }
        }
      }`,
      variables: {
        input: {
          teamId,
          title: issueTitle.slice(0, 200),
          description: issueDesc.slice(0, 4000),
        },
      },
    }),
  });

  const gql = (await resp.json()) as {
    errors?: Array<{ message: string }>;
    data?: {
      issueCreate?: {
        success: boolean;
        issue?: { id: string; identifier: string; title: string; url: string; state?: { name?: string } };
      };
    };
  };

  if (!resp.ok || gql.errors?.length || !gql.data?.issueCreate?.issue) {
    throw new Error(gql.errors?.[0]?.message || 'Linear issue creation failed.');
  }

  const created = gql.data.issueCreate.issue;
  db.prepare(
    `INSERT INTO integration_synced_items (
      id, integration_id, item_type, external_id, title, subtitle,
      status_label, external_url, metadata_json, synced_at
    ) VALUES (?, 'linear', 'issue', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `sync-${crypto.randomUUID().slice(0, 10)}`,
    created.id,
    `${created.identifier}: ${created.title}`,
    `Created via MetaMate (${params.category || 'Feature Request'})`,
    created.state?.name || 'Draft',
    created.url,
    JSON.stringify({ identifier: created.identifier, teamId }),
    new Date().toISOString()
  );

  recordIntegrationActivity(db, {
    integrationId: 'linear',
    integrationName: 'Linear',
    action: 'Draft Issue Created',
    status: 'success',
    detail: `Created Linear issue ${created.identifier}: ${created.title}`,
    actor: params.actor || accountLabel,
  });

  return {
    id: created.id,
    identifier: created.identifier,
    title: created.title,
    url: created.url,
  };
}

// ---------------------------------------------------------------------------
// Automatic Post-Meeting Ecosystem Dispatch (Triggered Non-Blocking on Report Completion)
// ---------------------------------------------------------------------------

export async function dispatchCompletedMeetingToConnectedIntegrations(
  db: DatabaseSync,
  params: { meetingId: string; reportId?: string; actor?: string }
): Promise<void> {
  const connections = listPhase3Connections(db);

  for (const conn of connections) {
    if (conn.status !== 'connected' || !conn.autoSyncEnabled) continue;

    try {
      if (conn.integrationId === 'slack' && conn.defaultTargetId && conn.permissions.sendMeetingSummaries) {
        await postBriefToSlack(db, {
          channelId: conn.defaultTargetId,
          messageType: 'qualification_brief',
          meetingId: params.meetingId,
          reportId: params.reportId,
          actor: params.actor || 'MetaMate Post-Call Sync',
        });
      } else if (conn.integrationId === 'salesforce' && conn.defaultTargetId && conn.permissions.attachDemoSummaries) {
        await pushQualificationToSalesforce(db, {
          opportunityId: conn.defaultTargetId,
          meetingId: params.meetingId,
          reportId: params.reportId,
          actor: params.actor || 'MetaMate Post-Call Sync',
        });
      } else if (conn.integrationId === 'hubspot' && conn.permissions.attachMeetingTranscripts) {
        const meeting = db
          .prepare('SELECT contact_email FROM meetings WHERE id = ?')
          .get(params.meetingId) as { contact_email?: string } | undefined;
        if (meeting?.contact_email) {
          await syncEngagementToHubSpot(db, {
            contactEmail: meeting.contact_email,
            meetingId: params.meetingId,
            reportId: params.reportId,
            actor: params.actor || 'MetaMate Post-Call Sync',
          });
        }
      }
    } catch (err) {
      recordIntegrationActivity(db, {
        integrationId: conn.integrationId,
        integrationName: PHASE3_PROVIDER_SPECS[conn.integrationId].name,
        action: 'Auto-Sync Warning',
        status: 'warning',
        detail: err instanceof Error ? err.message : 'Automated post-meeting sync failed.',
        actor: params.actor || 'MetaMate Post-Call Sync',
      });
    }
  }
}

function loadReportOrLatest(
  db: DatabaseSync,
  reportId?: string,
  meetingId?: string
): {
  id: string;
  title: string;
  company: string;
  qualificationScore: number;
  executiveSummary: string;
  keyFindings: string[];
  recommendedActions: string[];
  prospectQuestions: string[];
} | null {
  let row: Record<string, unknown> | undefined;
  if (reportId) {
    row = db.prepare('SELECT * FROM meeting_reports WHERE id = ?').get(reportId) as
      | Record<string, unknown>
      | undefined;
  } else if (meetingId) {
    row = db
      .prepare('SELECT * FROM meeting_reports WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(meetingId) as Record<string, unknown> | undefined;
  } else {
    row = db
      .prepare('SELECT * FROM meeting_reports ORDER BY created_at DESC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
  }
  if (!row) return null;

  const parseArr = (v: unknown): string[] => {
    try {
      const a = JSON.parse(String(v || '[]'));
      return Array.isArray(a) ? a.map(String) : [];
    } catch {
      return [];
    }
  };

  return {
    id: String(row.id),
    title: String(row.title || 'Product Demonstration Report'),
    company: String(row.company || 'Prospect'),
    qualificationScore: Number(row.qualification_score || 80),
    executiveSummary: String(row.executive_summary || ''),
    keyFindings: parseArr(row.key_findings_json),
    recommendedActions: parseArr(row.recommended_actions_json),
    prospectQuestions: parseArr(row.prospect_questions_json),
  };
}

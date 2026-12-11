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

export type EnterpriseIntegrationCategory =
  | 'Calendar'
  | 'Conferencing'
  | 'CRM'
  | 'Messaging'
  | 'Knowledge Management'
  | 'Product Management';

export interface AvailableIntegrationPreferences {
  integrationId: AvailableIntegrationId;
  syncIntervalMinutes: number;
  autoImportMeetLinks: boolean;
  readOnlyScopeEnforced: boolean;
  autoSendInvites: boolean;
  autoSendReports: boolean;
  updatedAt: string;
}

export interface AvailableIntegrationRecord {
  id: AvailableIntegrationId;
  name: string;
  category: EnterpriseIntegrationCategory;
  description: string;
  authType: string;
  minimumScopes: string[];
  capabilities: string[];
  operational: boolean;
  syncedEventCount?: number;
  lastSyncedAt?: string | null;
  autoAttendEnabled?: boolean;
  requireHumanApproval?: boolean;
  maxDurationMinutes?: number;
  playwrightReady?: boolean;
  smtpConfigured?: boolean;
  totalDispatches?: number;
  preferences: AvailableIntegrationPreferences;
}

export interface Phase3IntegrationRecord {
  id: Phase3IntegrationId;
  name: string;
  category: EnterpriseIntegrationCategory;
  shortDescription: string;
  plannedCapabilities: string[];
  minimumOAuthScopes: string[];
  authMethod: string;
  phaseLabel: 'Phase 3';
  status: 'planned';
  waitlistCount: number;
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

export interface IntegrationWaitlistSubscription {
  id: string;
  integrationId: Phase3IntegrationId;
  integrationName: string;
  email: string;
  status: 'Subscribed' | 'Unsubscribed';
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationActivityLogRecord {
  id: string;
  integrationId: string;
  integrationName: string;
  action: string;
  status: 'success' | 'info' | 'warning' | 'error';
  detail: string;
  actor: string;
  createdAt: string;
}

export interface IntegrationsOverviewResponse {
  availableIntegrations: AvailableIntegrationRecord[];
  phase3Integrations: Phase3IntegrationRecord[];
  phase3Connections: Phase3ConnectionSummary[];
  syncedItems: SyncedIntegrationItemRecord[];
  subscriptions: IntegrationWaitlistSubscription[];
  activityLogs: IntegrationActivityLogRecord[];
}

export interface OAuthUrlResponse {
  url: string;
  redirectUri: string;
  provider: Phase3IntegrationId;
}

export interface Phase3SyncResponse {
  syncedCount: number;
  items: SyncedIntegrationItemRecord[];
  summary: string;
}

export class IntegrationApiError extends Error {
  status: number;
  missingEnvVars?: string[];
  redirectUri?: string;

  constructor(
    message: string,
    status: number,
    details?: { missingEnvVars?: string[]; redirectUri?: string }
  ) {
    super(message);
    this.name = 'IntegrationApiError';
    this.status = status;
    this.missingEnvVars = details?.missingEnvVars;
    this.redirectUri = details?.redirectUri;
  }
}

async function integrationFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    missingEnvVars?: string[];
    redirectUri?: string;
  };
  if (!res.ok) {
    throw new IntegrationApiError(
      data.error || data.message || `Request failed (${res.status})`,
      res.status,
      {
        missingEnvVars: Array.isArray(data.missingEnvVars) ? data.missingEnvVars : undefined,
        redirectUri: typeof data.redirectUri === 'string' ? data.redirectUri : undefined,
      }
    );
  }
  return data as T;
}

export const integrationsApi = {
  getOverview: (email?: string) =>
    integrationFetch<IntegrationsOverviewResponse>(
      email ? `/api/integrations?email=${encodeURIComponent(email)}` : '/api/integrations'
    ),

  getOAuthUrl: (provider: Phase3IntegrationId) =>
    integrationFetch<OAuthUrlResponse>(
      `/api/integrations/oauth/${encodeURIComponent(provider)}/url`
    ),

  updatePhase3Settings: (
    provider: Phase3IntegrationId,
    payload: {
      permissions?: Record<string, boolean>;
      syncIntervalMinutes?: number;
      autoSyncEnabled?: boolean;
      defaultTargetId?: string | null;
      defaultTargetLabel?: string | null;
      actor?: string;
    }
  ) =>
    integrationFetch<{ connection: Phase3ConnectionSummary }>(
      `/api/integrations/phase3/${encodeURIComponent(provider)}/settings`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  syncPhase3Provider: (provider: Phase3IntegrationId, actor?: string) =>
    integrationFetch<Phase3SyncResponse>(
      `/api/integrations/phase3/${encodeURIComponent(provider)}/sync`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      }
    ),

  disconnectPhase3Provider: (provider: Phase3IntegrationId, actor?: string) =>
    integrationFetch<{ ok: boolean }>(
      `/api/integrations/phase3/${encodeURIComponent(provider)}/disconnect`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      }
    ),

  pushToSalesforce: (payload: {
    opportunityId?: string;
    meetingId?: string;
    reportId?: string;
    actor?: string;
  }) =>
    integrationFetch<{ taskId: string; opportunityId: string; summary: string }>(
      '/api/integrations/phase3/salesforce/push',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  syncHubSpotContact: (payload: {
    contactEmail: string;
    meetingId?: string;
    reportId?: string;
    actor?: string;
  }) =>
    integrationFetch<{ contactId: string; noteId: string; summary: string }>(
      '/api/integrations/phase3/hubspot/sync-contact',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  postToSlack: (payload: {
    channelId?: string;
    messageType?: 'qualification_brief' | 'high_intent_alert' | 'meeting_summary';
    meetingId?: string;
    reportId?: string;
    customText?: string;
    actor?: string;
  }) =>
    integrationFetch<{ channelId: string; ts: string; summary: string }>(
      '/api/integrations/phase3/slack/post',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  importZoomMeeting: (payload: { zoomMeetingId: string; actor?: string }) =>
    integrationFetch<{ meetingId: string; title: string; joinUrl: string }>(
      '/api/integrations/phase3/zoom/import-meeting',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  createLinearIssue: (payload: {
    teamId?: string;
    title?: string;
    description?: string;
    category?: string;
    meetingId?: string;
    reportId?: string;
    actor?: string;
  }) =>
    integrationFetch<{ id: string; identifier: string; title: string; url: string }>(
      '/api/integrations/phase3/linear/create-issue',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  subscribePhase3: (integrationId: Phase3IntegrationId, email: string) =>
    integrationFetch<{ subscription: IntegrationWaitlistSubscription }>('/api/integrations/notify', {
      method: 'POST',
      body: JSON.stringify({ integrationId, email }),
    }),

  unsubscribePhase3: (params: {
    id?: string;
    integrationId?: Phase3IntegrationId;
    email?: string;
  }) =>
    integrationFetch<{ ok: boolean; subscription: IntegrationWaitlistSubscription }>(
      '/api/integrations/notify',
      {
        method: 'DELETE',
        body: JSON.stringify(params),
      }
    ),

  updateAvailableSettings: (
    id: AvailableIntegrationId,
    payload: Partial<{
      syncIntervalMinutes: number;
      autoImportMeetLinks: boolean;
      readOnlyScopeEnforced: boolean;
      autoSendInvites: boolean;
      autoSendReports: boolean;
      autoAttendEnabled: boolean;
      requireHumanApproval: boolean;
      actor: string;
    }>
  ) =>
    integrationFetch<{ preferences: AvailableIntegrationPreferences }>(
      `/api/integrations/available/${encodeURIComponent(id)}/settings`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
};

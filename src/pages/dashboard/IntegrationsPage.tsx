import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unplug,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { IntegrationIcon } from '../../components/integrations/IntegrationIcon';
import { NotifyMeModal } from '../../components/integrations/NotifyMeModal';
import { Phase3ManageModal } from '../../components/integrations/Phase3ManageModal';
import {
  IntegrationApiError,
  integrationsApi,
  type AvailableIntegrationId,
  type AvailableIntegrationRecord,
  type IntegrationActivityLogRecord,
  type IntegrationWaitlistSubscription,
  type Phase3ConnectionSummary,
  type Phase3IntegrationId,
  type Phase3IntegrationRecord,
  type SyncedIntegrationItemRecord,
} from '../../services/integrationsApi';
import { createMeetingsWebSocket } from '../../services/phase2Api';

type Phase3CategoryFilter =
  | 'All'
  | 'CRM'
  | 'Messaging'
  | 'Conferencing'
  | 'Knowledge Management'
  | 'Product Management';

const PHASE3_CATEGORIES: readonly Phase3CategoryFilter[] = [
  'All',
  'CRM',
  'Messaging',
  'Conferencing',
  'Knowledge Management',
  'Product Management',
];

const LAST_NOTIFY_EMAIL_STORAGE_KEY = 'metamate_phase3_notify_email';

function readStoredNotifyEmail(): string {
  try {
    return window.localStorage.getItem(LAST_NOTIFY_EMAIL_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function saveStoredNotifyEmail(email: string) {
  try {
    if (email.trim()) {
      window.localStorage.setItem(LAST_NOTIFY_EMAIL_STORAGE_KEY, email.trim().toLowerCase());
    }
  } catch {
    // Ignore storage unavailability
  }
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return 'Never';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function IntegrationsPage() {
  const navigate = useNavigate();
  const {
    state,
    googleUser,
    calendarSyncing,
    lastCalendarSyncAt,
    connectGoogleCalendarFlow,
    syncGoogleCalendarNow,
    disconnectGoogleCalendarFlow,
  } = useApp();

  const [availableIntegrations, setAvailableIntegrations] = useState<AvailableIntegrationRecord[]>(
    []
  );
  const [phase3Integrations, setPhase3Integrations] = useState<Phase3IntegrationRecord[]>([]);
  const [phase3Connections, setPhase3Connections] = useState<Phase3ConnectionSummary[]>([]);
  const [syncedItems, setSyncedItems] = useState<SyncedIntegrationItemRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<IntegrationWaitlistSubscription[]>([]);
  const [activityLogs, setActivityLogs] = useState<IntegrationActivityLogRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<Phase3CategoryFilter>('All');
  const [selectedNotifyPhase3, setSelectedNotifyPhase3] = useState<Phase3IntegrationRecord | null>(
    null
  );
  const [managedPhase3Id, setManagedPhase3Id] = useState<Phase3IntegrationId | null>(null);
  const [unsubscribingId, setUnsubscribingId] = useState<string | null>(null);

  const [connectingProviderId, setConnectingProviderId] = useState<Phase3IntegrationId | null>(
    null
  );
  const [syncingProviderId, setSyncingProviderId] = useState<Phase3IntegrationId | null>(null);
  const [disconnectingProviderId, setDisconnectingProviderId] =
    useState<Phase3IntegrationId | null>(null);

  const oauthPopupTimerRef = useRef<number | null>(null);

  // Settings drawer state for Available Integrations
  const [expandedConfigId, setExpandedConfigId] = useState<AvailableIntegrationId | null>(null);
  const [savingSettingsId, setSavingSettingsId] = useState<AvailableIntegrationId | null>(null);
  const [draftConfig, setDraftConfig] = useState<{
    syncIntervalMinutes: number;
    autoImportMeetLinks: boolean;
    readOnlyScopeEnforced: boolean;
    autoSendInvites: boolean;
    autoSendReports: boolean;
    autoAttendEnabled: boolean;
    requireHumanApproval: boolean;
  }>({
    syncIntervalMinutes: 15,
    autoImportMeetLinks: true,
    readOnlyScopeEnforced: true,
    autoSendInvites: true,
    autoSendReports: true,
    autoAttendEnabled: true,
    requireHumanApproval: true,
  });

  const [activeSubscriberEmail, setActiveSubscriberEmail] = useState<string>(() => {
    return readStoredNotifyEmail() || googleUser?.email || state.settings.email || '';
  });

  useEffect(() => {
    if (!activeSubscriberEmail && (googleUser?.email || state.settings.email)) {
      setActiveSubscriberEmail(googleUser?.email || state.settings.email || '');
    }
  }, [activeSubscriberEmail, googleUser?.email, state.settings.email]);

  const actorName = googleUser?.email || state.settings.fullName || 'Workspace Operator';

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const data = await integrationsApi.getOverview();
      setAvailableIntegrations(data.availableIntegrations);
      setPhase3Integrations(data.phase3Integrations);
      setPhase3Connections(data.phase3Connections || []);
      setSyncedItems(data.syncedItems || []);
      setSubscriptions(data.subscriptions);
      setActivityLogs(data.activityLogs);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load Integration Center state.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, googleUser?.email, lastCalendarSyncAt]);

  // Real-time WebSocket updates for integration syncs & connections
  useEffect(() => {
    const cleanup = createMeetingsWebSocket({
      onStatusChange: () => {},
      onInit: () => {},
      onMeetingUpdated: () => {},
      onMeetingDeleted: () => {},
      onMeetingEvent: () => {},
      onCalendarSynced: () => {
        void loadOverview(true);
      },
      onAgentUpdated: () => {
        void loadOverview(true);
      },
      onEmergencyStop: () => {},
      onIntegrationUpdated: () => {
        void loadOverview(true);
      },
    });
    return cleanup;
  }, [loadOverview]);

  // Listen to same-origin OAuth 2.0 popup postMessage callbacks
  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data as
        | { type?: string; provider?: Phase3IntegrationId; error?: string }
        | undefined;
      if (!payload || typeof payload.type !== 'string') return;

      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        if (oauthPopupTimerRef.current) {
          window.clearInterval(oauthPopupTimerRef.current);
          oauthPopupTimerRef.current = null;
        }
        setConnectingProviderId(null);
        const providerName =
          phase3Integrations.find((p) => p.id === payload.provider)?.name ||
          payload.provider ||
          'Integration';
        setActionNotice({
          type: 'success',
          text: `${providerName} authorized via OAuth 2.0 and synced with MetaMate.`,
        });
        void loadOverview(true);
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        if (oauthPopupTimerRef.current) {
          window.clearInterval(oauthPopupTimerRef.current);
          oauthPopupTimerRef.current = null;
        }
        setConnectingProviderId(null);
        setActionNotice({
          type: 'error',
          text: payload.error || 'OAuth authorization was cancelled or declined.',
        });
        void loadOverview(true);
      }
    };

    window.addEventListener('message', handleOAuthMessage);
    return () => {
      window.removeEventListener('message', handleOAuthMessage);
      if (oauthPopupTimerRef.current) {
        window.clearInterval(oauthPopupTimerRef.current);
      }
    };
  }, [loadOverview, phase3Integrations]);

  const normalizedSubscriberEmail = activeSubscriberEmail.trim().toLowerCase();

  const subscriptionByIntegration = useMemo(() => {
    const map = new Map<string, IntegrationWaitlistSubscription>();
    for (const sub of subscriptions) {
      if (sub.status !== 'Subscribed') continue;
      if (normalizedSubscriberEmail && sub.email.toLowerCase() === normalizedSubscriberEmail) {
        map.set(sub.integrationId, sub);
      }
    }
    return map;
  }, [subscriptions, normalizedSubscriberEmail]);

  const connectionById = useMemo(() => {
    const map = new Map<Phase3IntegrationId, Phase3ConnectionSummary>();
    for (const conn of phase3Connections) {
      map.set(conn.integrationId, conn);
    }
    return map;
  }, [phase3Connections]);

  const connectedPhase3Count = useMemo(
    () => phase3Connections.filter((c) => c.status === 'connected').length,
    [phase3Connections]
  );

  const filteredPhase3 = useMemo(() => {
    if (categoryFilter === 'All') return phase3Integrations;
    return phase3Integrations.filter((item) => item.category === categoryFilter);
  }, [phase3Integrations, categoryFilter]);

  const managedPhase3 = useMemo(
    () => phase3Integrations.find((p) => p.id === managedPhase3Id) || null,
    [phase3Integrations, managedPhase3Id]
  );
  const managedConnection = useMemo(
    () => (managedPhase3Id ? connectionById.get(managedPhase3Id) || null : null),
    [connectionById, managedPhase3Id]
  );

  const openConfigDrawer = (item: AvailableIntegrationRecord) => {
    if (expandedConfigId === item.id) {
      setExpandedConfigId(null);
      return;
    }
    setDraftConfig({
      syncIntervalMinutes: item.preferences.syncIntervalMinutes,
      autoImportMeetLinks: item.preferences.autoImportMeetLinks,
      readOnlyScopeEnforced: item.preferences.readOnlyScopeEnforced,
      autoSendInvites: item.preferences.autoSendInvites,
      autoSendReports: item.preferences.autoSendReports,
      autoAttendEnabled: item.autoAttendEnabled ?? true,
      requireHumanApproval: item.requireHumanApproval ?? true,
    });
    setExpandedConfigId(item.id);
  };

  const handleSaveAvailableSettings = async (id: AvailableIntegrationId) => {
    setSavingSettingsId(id);
    setActionNotice(null);
    try {
      await integrationsApi.updateAvailableSettings(id, {
        ...draftConfig,
        actor: actorName,
      });
      await loadOverview(true);
      setExpandedConfigId(null);
      setActionNotice({
        type: 'success',
        text: 'Integration permissions and synchronization settings updated.',
      });
    } catch (err) {
      setActionNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save integration settings.',
      });
    } finally {
      setSavingSettingsId(null);
    }
  };

  const handleConnectCalendar = async () => {
    setActionNotice(null);
    await connectGoogleCalendarFlow();
    await loadOverview(true);
  };

  const handleSyncCalendar = async () => {
    setActionNotice(null);
    await syncGoogleCalendarNow();
    await loadOverview(true);
  };

  const handleDisconnectCalendar = async () => {
    setActionNotice(null);
    await disconnectGoogleCalendarFlow();
    await loadOverview(true);
  };

  // Real OAuth 2.0 Popup Connect Handler for Phase 3 Providers
  const handleConnectPhase3OAuth = async (item: Phase3IntegrationRecord) => {
    setActionNotice(null);
    const conn = connectionById.get(item.id);

    // If OAuth secrets are not configured on the backend yet, show exact setup checklist (no fake connect)
    if (conn && !conn.oauthConfigured) {
      setManagedPhase3Id(item.id);
      return;
    }

    // Open blank popup synchronously from user click gesture to prevent browser popup-blocker interference
    const width = 600;
    const height = 700;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
    const popup = window.open(
      'about:blank',
      `metamate_oauth_${item.id}`,
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );

    if (!popup) {
      setActionNotice({
        type: 'error',
        text: `Popup blocked while launching ${item.name} OAuth. Please allow popups for this site and click Connect Account again.`,
      });
      return;
    }

    setConnectingProviderId(item.id);
    try {
      const oauthRes = await integrationsApi.getOAuthUrl(item.id);
      popup.location.href = oauthRes.url;

      if (oauthPopupTimerRef.current) {
        window.clearInterval(oauthPopupTimerRef.current);
      }
      oauthPopupTimerRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (oauthPopupTimerRef.current) {
            window.clearInterval(oauthPopupTimerRef.current);
            oauthPopupTimerRef.current = null;
          }
          setConnectingProviderId(null);
          void loadOverview(true);
        }
      }, 600);
    } catch (err) {
      try {
        popup.close();
      } catch {
        // Ignore close error
      }
      setConnectingProviderId(null);
      if (err instanceof IntegrationApiError && err.missingEnvVars?.length) {
        setManagedPhase3Id(item.id);
        setActionNotice({
          type: 'error',
          text: `${item.name} requires ${err.missingEnvVars.join(' and ')} in Settings > Secrets before connecting.`,
        });
      } else {
        setActionNotice({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : `Unable to start OAuth 2.0 authorization for ${item.name}.`,
        });
      }
    }
  };

  const handleSyncPhase3 = async (item: Phase3IntegrationRecord) => {
    setSyncingProviderId(item.id);
    setActionNotice(null);
    try {
      const res = await integrationsApi.syncPhase3Provider(item.id, actorName);
      await loadOverview(true);
      setActionNotice({
        type: 'success',
        text: res.summary,
      });
    } catch (err) {
      setActionNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to sync ${item.name}.`,
      });
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleDisconnectPhase3 = async (item: Phase3IntegrationRecord) => {
    setDisconnectingProviderId(item.id);
    setActionNotice(null);
    try {
      await integrationsApi.disconnectPhase3Provider(item.id, actorName);
      await loadOverview(true);
      setActionNotice({
        type: 'success',
        text: `Disconnected ${item.name} OAuth account and cleared stored tokens.`,
      });
    } catch (err) {
      setActionNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to disconnect ${item.name}.`,
      });
    } finally {
      setDisconnectingProviderId(null);
    }
  };

  const handleQuickUnsubscribe = async (sub: IntegrationWaitlistSubscription) => {
    setUnsubscribingId(sub.id);
    setActionNotice(null);
    try {
      await integrationsApi.unsubscribePhase3({
        id: sub.id,
        integrationId: sub.integrationId,
        email: sub.email,
      });
      await loadOverview(true);
      setActionNotice({
        type: 'success',
        text: `Unsubscribed ${sub.email} from ${sub.integrationName} release notifications.`,
      });
    } catch (err) {
      setActionNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to unsubscribe notification alert.',
      });
    } finally {
      setUnsubscribingId(null);
    }
  };

  const handleModalSubscriptionChanged = async (email: string) => {
    saveStoredNotifyEmail(email);
    setActiveSubscriberEmail(email);
    await loadOverview(true);
  };

  return (
    <div className="space-y-10 pb-10">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-neutral-200">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#FF6B1A] mb-1.5">
            Integration Center &amp; Phase 3 Enterprise Adapters
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">
            Enterprise Integrations &amp; Ecosystem
          </h2>
          <p className="text-sm text-neutral-600 mt-1.5 max-w-2xl">
            Connect Workspace Calendar, CRM, Messaging, Conferencing, Knowledge Base, and Product
            Feedback adapters via least-privilege OAuth 2.0 with encrypted server-side tokens.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-600">
          <div className="flex items-center gap-2 bg-white border border-neutral-200 rounded-lg px-3.5 py-2">
            <span
              className={`w-2 h-2 rounded-full ${
                googleUser ? 'bg-green-600' : 'bg-neutral-400'
              }`}
            />
            <span className="font-medium text-[#0A0A0A]">
              Google Calendar:{' '}
              {googleUser ? `Connected (${googleUser.email})` : 'Not connected'}
            </span>
          </div>
          <div className="bg-white border border-neutral-200 rounded-lg px-3.5 py-2 tabular-nums">
            <span className="font-semibold text-[#0A0A0A]">{availableIntegrations.length}</span>{' '}
            Core ·{' '}
            <span className="font-semibold text-[#FF6B1A]">
              {connectedPhase3Count}/{phase3Integrations.length}
            </span>{' '}
            Enterprise OAuth Connected
          </div>
        </div>
      </div>

      {/* Inline Action Feedback */}
      {actionNotice && (
        <div
          role={actionNotice.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            actionNotice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-white border-neutral-200 text-[#0A0A0A]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {actionNotice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#FF6B1A] shrink-0" />
            )}
            <span>{actionNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-neutral-500 hover:text-[#0A0A0A] text-xs font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Backend Load Error */}
      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 rounded-lg bg-white border border-red-200 font-semibold text-red-800 hover:bg-red-100 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* SECTION 1: AVAILABLE CORE INTEGRATIONS */}
      <section aria-labelledby="available-integrations-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h3
              id="available-integrations-heading"
              className="text-lg font-bold tracking-tight text-[#0A0A0A]"
            >
              Core Operational Integrations
            </h3>
            <p className="text-xs text-neutral-600 mt-0.5">
              Calendar, live room bridging, and transactional report dispatch currently operational in
              MetaMate with least-privilege permissions and disconnect support.
            </p>
          </div>
          <span className="text-xs font-medium text-neutral-500">
            Operational · OAuth 2.0 &amp; Server-Side Credentials
          </span>
        </div>

        {loading && availableIntegrations.length === 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-64 bg-white border border-neutral-200 rounded-xl p-6 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {availableIntegrations.map((item) => {
              const isCalendar = item.id === 'google_calendar';
              const isMeet = item.id === 'google_meet';
              const isEmail = item.id === 'workspace_email';
              const isConnected = isCalendar ? Boolean(googleUser) : item.operational;
              const isConfigOpen = expandedConfigId === item.id;

              return (
                <div
                  key={item.id}
                  className="bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between transition-all duration-200 hover:border-[#0A0A0A]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg border border-neutral-200 bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A] shrink-0">
                          <IntegrationIcon id={item.id} className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-[11px] font-medium text-neutral-500">
                            {item.category} · {item.authType}
                          </p>
                          <h4 className="text-base font-bold text-[#0A0A0A]">{item.name}</h4>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                          isConnected ? 'text-green-700' : 'text-neutral-600'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isConnected ? 'bg-green-600' : 'bg-neutral-400'
                          }`}
                        />
                        {isCalendar
                          ? googleUser
                            ? 'Connected'
                            : 'Ready'
                          : isEmail
                            ? item.smtpConfigured
                              ? 'SMTP Active'
                              : 'Outbox Ready'
                            : 'Operational'}
                      </span>
                    </div>

                    <p className="text-xs text-neutral-600 leading-relaxed mb-4">
                      {item.description}
                    </p>

                    <div className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200 space-y-2 mb-4">
                      {isCalendar && (
                        <>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Account</span>
                            <span className="font-medium text-[#0A0A0A] truncate max-w-[180px]">
                              {googleUser?.email || 'Not connected'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Synced Events</span>
                            <span className="font-semibold text-[#0A0A0A] tabular-nums">
                              {item.syncedEventCount ?? 0}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Last Sync</span>
                            <span className="font-medium text-[#0A0A0A] tabular-nums">
                              {formatTimestamp(lastCalendarSyncAt || item.lastSyncedAt)}
                            </span>
                          </div>
                        </>
                      )}

                      {isMeet && (
                        <>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Auto-Attend</span>
                            <span className="font-semibold text-[#0A0A0A]">
                              {item.autoAttendEnabled ? 'Enabled' : 'Paused'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Human Approval Gate</span>
                            <span className="font-semibold text-[#0A0A0A]">
                              {item.requireHumanApproval ? 'Required' : 'Bypassed'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Chromium Bridge</span>
                            <span className="font-medium text-[#0A0A0A]">
                              {item.playwrightReady
                                ? 'Playwright + Instant Room'
                                : 'Instant Room Live'}
                            </span>
                          </div>
                        </>
                      )}

                      {isEmail && (
                        <>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Delivery Mode</span>
                            <span className="font-semibold text-[#0A0A0A]">{item.authType}</span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Dispatches Logged</span>
                            <span className="font-semibold text-[#0A0A0A] tabular-nums">
                              {item.totalDispatches ?? 0}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Auto-Invites / Reports</span>
                            <span className="font-medium text-[#0A0A0A]">
                              {item.preferences.autoSendInvites ? 'On' : 'Off'} /{' '}
                              {item.preferences.autoSendReports ? 'On' : 'Off'}
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex items-start gap-1.5 text-[11px] text-neutral-500 mb-4">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                      <span className="break-all">
                        Minimum scope: {item.minimumScopes.join(', ')}
                      </span>
                    </div>

                    {isConfigOpen && (
                      <div className="mb-4 p-3.5 rounded-lg border border-neutral-200 bg-[#FAFAFA] space-y-3">
                        <p className="text-xs font-bold text-[#0A0A0A]">
                          Permissions &amp; Sync Settings
                        </p>

                        {isCalendar && (
                          <>
                            <div className="space-y-1">
                              <label className="block text-[11px] font-medium text-neutral-600">
                                Sync Interval
                              </label>
                              <select
                                value={draftConfig.syncIntervalMinutes}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    syncIntervalMinutes: Number(e.target.value),
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-md text-[#0A0A0A]"
                              >
                                <option value={5}>Every 5 minutes</option>
                                <option value={15}>Every 15 minutes</option>
                                <option value={30}>Every 30 minutes</option>
                                <option value={60}>Every 60 minutes</option>
                              </select>
                            </div>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Auto-extract Google Meet URLs</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.autoImportMeetLinks}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    autoImportMeetLinks: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Enforce read-only OAuth scope</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.readOnlyScopeEnforced}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    readOnlyScopeEnforced: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                          </>
                        )}

                        {isMeet && (
                          <>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Auto-attend scheduled demos</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.autoAttendEnabled}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    autoAttendEnabled: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Require human approval gate</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.requireHumanApproval}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    requireHumanApproval: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Enforce domain allowlist check</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.readOnlyScopeEnforced}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    readOnlyScopeEnforced: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                          </>
                        )}

                        {isEmail && (
                          <>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Send invite emails when scheduling</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.autoSendInvites}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    autoSendInvites: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                            <label className="flex items-center justify-between gap-2 text-xs text-neutral-700 cursor-pointer">
                              <span>Auto-send executive reports on call end</span>
                              <input
                                type="checkbox"
                                checked={draftConfig.autoSendReports}
                                onChange={(e) =>
                                  setDraftConfig((prev) => ({
                                    ...prev,
                                    autoSendReports: e.target.checked,
                                  }))
                                }
                                className="accent-[#FF6B1A]"
                              />
                            </label>
                          </>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setExpandedConfigId(null)}
                            className="px-3 py-1.5 text-xs font-medium text-neutral-600 hover:text-[#0A0A0A]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingSettingsId === item.id}
                            onClick={() => void handleSaveAvailableSettings(item.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                          >
                            {savingSettingsId === item.id && (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            )}
                            <span>Save Settings</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-neutral-100 space-y-2">
                    {isCalendar ? (
                      googleUser ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSyncCalendar()}
                            disabled={calendarSyncing}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60 whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${calendarSyncing ? 'animate-spin' : ''}`}
                            />
                            <span>{calendarSyncing ? 'Syncing...' : 'Sync Now'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openConfigDrawer(item)}
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors whitespace-nowrap"
                            title="Configure permissions & sync settings"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>Configure</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDisconnectCalendar()}
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:border-red-300 hover:text-red-700 transition-colors whitespace-nowrap"
                            title="Disconnect Google Calendar account"
                          >
                            <Unplug className="w-3.5 h-3.5" />
                            <span>Disconnect</span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <GoogleSignInButton
                            onClick={() => void handleConnectCalendar()}
                            loading={calendarSyncing}
                            label="Connect Account"
                            className="flex-1 text-xs py-2"
                          />
                          <button
                            type="button"
                            onClick={() => openConfigDrawer(item)}
                            aria-label="Configure calendar settings"
                            className="inline-flex items-center justify-center p-2.5 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors shrink-0"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => navigate('/dashboard/meetings')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors whitespace-nowrap"
                        >
                          <span>{isMeet ? 'Open Scheduler' : 'View Outbox'}</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openConfigDrawer(item)}
                          className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Configure</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: PHASE 3 ENTERPRISE INTEGRATIONS (REAL OAUTH 2.0 ADAPTERS) */}
      <section aria-labelledby="phase3-roadmap-heading" className="space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-bold uppercase tracking-wider text-[#FF6B1A]">
                Phase 3 Enterprise Ecosystem
              </span>
              <span className="text-xs text-neutral-400">·</span>
              <span className="text-xs font-medium text-neutral-500">
                Real OAuth 2.0 Adapters &amp; Live Synchronization
              </span>
            </div>
            <h3
              id="phase3-roadmap-heading"
              className="text-lg font-bold tracking-tight text-[#0A0A0A]"
            >
              CRM, Messaging, Conferencing, Knowledge &amp; Product Integrations
            </h3>
            <p className="text-xs text-neutral-600 mt-1 max-w-2xl">
              Authorize each enterprise platform via OAuth 2.0 to synchronize live records, index
              Notion playbooks into MetaMate RAG, import Zoom meetings, post Slack revenue alerts,
              or push CRM summaries after demonstrations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="subscriber-filter-email" className="text-xs font-medium text-neutral-500">
              Alert email:
            </label>
            <input
              id="subscriber-filter-email"
              type="email"
              value={activeSubscriberEmail}
              onChange={(e) => {
                setActiveSubscriberEmail(e.target.value);
                if (e.target.value.includes('@')) {
                  saveStoredNotifyEmail(e.target.value);
                }
              }}
              placeholder="you@company.com"
              className="px-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A] w-52"
            />
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="inline-flex items-center gap-1 p-1 bg-white border border-neutral-200 rounded-lg overflow-x-auto max-w-full">
          {PHASE3_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => setCategoryFilter(category)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                categoryFilter === category
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-neutral-600 hover:text-[#0A0A0A]'
              }`}
            >
              {category}
            </button>
          ))}
        </div>

        {/* 6 Enterprise Adapter Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredPhase3.map((item) => {
            const conn = connectionById.get(item.id) || null;
            const isConnected = conn?.status === 'connected';
            const oauthConfigured = Boolean(conn?.oauthConfigured);
            const activeSub = subscriptionByIntegration.get(item.id) || null;
            const isRemovingSub = activeSub ? unsubscribingId === activeSub.id : false;
            const isConnecting = connectingProviderId === item.id;
            const isSyncing = syncingProviderId === item.id;
            const isDisconnecting = disconnectingProviderId === item.id;

            return (
              <article
                key={item.id}
                className="bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between transition-all duration-200 hover:border-[#0A0A0A] hover:shadow-sm"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg border border-neutral-200 bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A] shrink-0">
                        <IntegrationIcon id={item.id} className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-neutral-500 truncate">
                          {item.category} · Phase 3
                        </p>
                        <h4 className="text-base font-bold text-[#0A0A0A] truncate">
                          {item.name}
                        </h4>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 whitespace-nowrap ${
                        isConnected
                          ? 'text-green-700'
                          : oauthConfigured
                            ? 'text-[#0A0A0A]'
                            : 'text-[#FF6B1A]'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isConnected
                            ? 'bg-green-600'
                            : oauthConfigured
                              ? 'bg-[#0A0A0A]'
                              : 'bg-[#FF6B1A]'
                        }`}
                      />
                      <span>
                        {isConnected
                          ? 'Connected'
                          : oauthConfigured
                            ? 'Ready for OAuth'
                            : 'Secrets Needed'}
                      </span>
                    </span>
                  </div>

                  {/* Short Description */}
                  <p className="text-xs text-neutral-600 leading-relaxed mb-4">
                    {item.shortDescription}
                  </p>

                  {/* Live Connection Telemetry Box (only when connected or configured) */}
                  <div className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200 space-y-1.5 mb-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-neutral-500">Account</span>
                      <span className="font-semibold text-[#0A0A0A] truncate max-w-[175px]">
                        {isConnected
                          ? conn?.accountLabel || 'Authorized Workspace'
                          : 'Not connected'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-neutral-500">Synced Objects</span>
                      <span className="font-semibold text-[#0A0A0A] tabular-nums">
                        {conn?.syncedItemsCount ?? 0}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-neutral-500">Last Sync</span>
                      <span className="font-medium text-[#0A0A0A] tabular-nums">
                        {formatTimestamp(conn?.lastSyncedAt)}
                      </span>
                    </div>
                  </div>

                  {/* Capabilities */}
                  <div className="mb-5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2">
                      Adapter Capabilities
                    </p>
                    <ul className="space-y-1.5">
                      {item.plannedCapabilities.map((cap) => (
                        <li
                          key={cap}
                          className="flex items-start gap-2 text-xs text-neutral-700 leading-snug"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#FF6B1A] shrink-0 mt-1.5" />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Card Footer Actions */}
                <div className="pt-4 border-t border-neutral-100 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500">
                    <span className="truncate">{item.authMethod}</span>
                    {!isConnected && conn && !oauthConfigured && (
                      <span className="font-mono text-[#FF6B1A] truncate">
                        Needs {conn.missingEnvVars[0]}
                      </span>
                    )}
                  </div>

                  {isConnected ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setManagedPhase3Id(item.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>Manage &amp; Actions</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() => void handleSyncPhase3(item)}
                        className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors disabled:opacity-60 whitespace-nowrap"
                        title="Run live provider synchronization"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                        <span>{isSyncing ? 'Syncing' : 'Sync'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDisconnecting}
                        onClick={() => void handleDisconnectPhase3(item)}
                        className="inline-flex items-center justify-center p-2 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:border-red-300 hover:text-red-700 transition-colors disabled:opacity-60"
                        title={`Disconnect ${item.name}`}
                        aria-label={`Disconnect ${item.name}`}
                      >
                        {isDisconnecting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Unplug className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isConnecting}
                          onClick={() => void handleConnectPhase3OAuth(item)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60 whitespace-nowrap"
                        >
                          {isConnecting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <KeyRound className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isConnecting
                              ? 'Authorizing...'
                              : oauthConfigured
                                ? 'Connect Account'
                                : 'Setup OAuth Secrets'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setManagedPhase3Id(item.id)}
                          aria-label={`Configure ${item.name} permissions`}
                          title="Permissions, Callback URI & OAuth Setup"
                          className="inline-flex items-center justify-center p-2.5 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors shrink-0"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            activeSub
                              ? void handleQuickUnsubscribe(activeSub)
                              : setSelectedNotifyPhase3(item)
                          }
                          disabled={isRemovingSub}
                          aria-label={
                            activeSub
                              ? `Unsubscribe ${item.name} alerts`
                              : `Notify me about ${item.name}`
                          }
                          title={
                            activeSub
                              ? `Alert active for ${activeSub.email} (click to unsubscribe)`
                              : 'Email alert preferences'
                          }
                          className={`inline-flex items-center justify-center p-2.5 text-xs font-semibold rounded-lg border transition-colors shrink-0 ${
                            activeSub
                              ? 'border-[#FF6B1A] bg-white text-[#FF6B1A] hover:border-red-300 hover:text-red-700'
                              : 'border-neutral-200 bg-white text-neutral-700 hover:border-[#0A0A0A] hover:text-[#0A0A0A]'
                          }`}
                        >
                          {isRemovingSub ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : activeSub ? (
                            <Trash2 className="w-3.5 h-3.5" />
                          ) : (
                            <Bell className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* SECTION 3: INTEGRATION ACTIVITY LOGS */}
      <section aria-labelledby="integration-activity-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h3
              id="integration-activity-heading"
              className="text-lg font-bold tracking-tight text-[#0A0A0A]"
            >
              Integration Activity Logs
            </h3>
            <p className="text-xs text-neutral-600 mt-0.5">
              Persistent audit trail of OAuth authorizations, live provider synchronizations,
              outbound CRM/Slack dispatches, permission updates, and alert subscriptions.
            </p>
          </div>
          <span className="text-xs font-medium text-neutral-500 tabular-nums">
            Showing latest {Math.min(activityLogs.length, 15)} events
          </span>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          {activityLogs.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-neutral-500">
              No integration activity recorded yet. Connect an integration, sync records, or update
              permissions to record persistent activity events.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 bg-[#FAFAFA] text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Integration</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Detail</th>
                    <th className="py-3 px-4">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {activityLogs.slice(0, 15).map((log) => (
                    <tr key={log.id} className="hover:bg-[#FAFAFA] transition-colors">
                      <td className="py-3 px-4 text-neutral-500 whitespace-nowrap tabular-nums">
                        {formatTimestamp(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#0A0A0A] whitespace-nowrap">
                        {log.integrationName}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 font-medium ${
                            log.status === 'error'
                              ? 'text-red-700'
                              : log.status === 'warning'
                                ? 'text-[#FF6B1A]'
                                : 'text-[#0A0A0A]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              log.status === 'error'
                                ? 'bg-red-600'
                                : log.status === 'warning'
                                  ? 'bg-[#FF6B1A]'
                                  : 'bg-green-600'
                            }`}
                          />
                          {log.action}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-neutral-600 max-w-md truncate">
                        {log.detail}
                      </td>
                      <td className="py-3 px-4 text-neutral-500 whitespace-nowrap">{log.actor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Manage & Actions Modal for Phase 3 Integrations */}
      <Phase3ManageModal
        integration={managedPhase3}
        connection={managedConnection}
        syncedItems={syncedItems}
        actorName={actorName}
        onClose={() => setManagedPhase3Id(null)}
        onConnectOAuth={handleConnectPhase3OAuth}
        onRefreshOverview={() => loadOverview(true)}
        onNotify={(type, text) => setActionNotice({ type, text })}
      />

      {/* Email Alert Modal */}
      <NotifyMeModal
        integration={selectedNotifyPhase3}
        defaultEmail={activeSubscriberEmail || googleUser?.email || state.settings.email || ''}
        subscriptions={subscriptions}
        onClose={() => setSelectedNotifyPhase3(null)}
        onSubscriptionChanged={handleModalSubscriptionChanged}
      />
    </div>
  );
}

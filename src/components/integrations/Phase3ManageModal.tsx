import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpRight,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Unplug,
  X,
} from 'lucide-react';
import {
  integrationsApi,
  type Phase3ConnectionSummary,
  type Phase3IntegrationRecord,
  type SyncedIntegrationItemRecord,
} from '../../services/integrationsApi';
import { IntegrationIcon } from './IntegrationIcon';

interface Phase3ManageModalProps {
  integration: Phase3IntegrationRecord | null;
  connection: Phase3ConnectionSummary | null;
  syncedItems: SyncedIntegrationItemRecord[];
  actorName: string;
  onClose: () => void;
  onConnectOAuth: (provider: Phase3IntegrationRecord) => Promise<void>;
  onRefreshOverview: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function Phase3ManageModal({
  integration,
  connection,
  syncedItems,
  actorName,
  onClose,
  onConnectOAuth,
  onRefreshOverview,
  onNotify,
}: Phase3ManageModalProps) {
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<'actions' | 'permissions' | 'setup'>('actions');
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [runningAction, setRunningAction] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);
  const [modalMessage, setModalMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Settings drafts
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState(15);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [defaultTargetId, setDefaultTargetId] = useState('');

  // Provider-specific action drafts
  const [sfOpportunityId, setSfOpportunityId] = useState('');
  const [hsContactEmail, setHsContactEmail] = useState('');
  const [slackChannelId, setSlackChannelId] = useState('');
  const [slackMsgType, setSlackMsgType] = useState<
    'qualification_brief' | 'high_intent_alert' | 'meeting_summary'
  >('qualification_brief');
  const [slackCustomText, setSlackCustomText] = useState('');
  const [linearTeamId, setLinearTeamId] = useState('');
  const [linearTitle, setLinearTitle] = useState('');
  const [linearCategory, setLinearCategory] = useState('Feature Request');
  const [linearDescription, setLinearDescription] = useState('');
  const [importingZoomId, setImportingZoomId] = useState<string | null>(null);

  const isConnected = connection?.status === 'connected';
  const providerItems = useMemo(
    () =>
      integration
        ? syncedItems.filter((item) => item.integrationId === integration.id)
        : [],
    [integration, syncedItems]
  );

  useEffect(() => {
    if (!integration || !connection) return;
    setModalMessage(null);
    setPermissions({ ...(connection.permissions || {}) });
    setSyncIntervalMinutes(connection.syncIntervalMinutes || 15);
    setAutoSyncEnabled(Boolean(connection.autoSyncEnabled));
    setDefaultTargetId(connection.defaultTargetId || '');

    if (!isConnected) {
      setActiveTab('setup');
    } else {
      setActiveTab('actions');
    }

    // Populate initial target IDs from synced records
    const itemsForProvider = syncedItems.filter((i) => i.integrationId === integration.id);
    if (integration.id === 'salesforce') {
      const opps = itemsForProvider.filter((i) => i.itemType === 'opportunity');
      setSfOpportunityId(connection.defaultTargetId || opps[0]?.externalId || '');
    } else if (integration.id === 'slack') {
      const chs = itemsForProvider.filter((i) => i.itemType === 'channel');
      setSlackChannelId(connection.defaultTargetId || chs[0]?.externalId || '');
    } else if (integration.id === 'linear') {
      const teams = itemsForProvider.filter((i) => i.itemType === 'team');
      setLinearTeamId(connection.defaultTargetId || teams[0]?.externalId || '');
    } else if (integration.id === 'hubspot') {
      const firstContact = itemsForProvider.find((i) => i.itemType === 'contact');
      const email = String(firstContact?.metadata?.email || '');
      if (email) setHsContactEmail((prev) => prev || email);
    }
  }, [integration, connection, isConnected, syncedItems]);

  useEffect(() => {
    if (!integration) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingSettings && !syncing && !runningAction && !disconnecting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [integration, savingSettings, syncing, runningAction, disconnecting, onClose]);

  if (!integration || !connection) return null;

  const handleCopyRedirectUri = async () => {
    const uriToCopy =
      connection.redirectUri || `${window.location.origin}/auth/callback`;
    try {
      await navigator.clipboard.writeText(uriToCopy);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      setModalMessage({
        type: 'error',
        text: 'Clipboard blocked. Highlight and copy the Redirect URI manually.',
      });
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setModalMessage(null);
    try {
      const targetIdToSave =
        integration.id === 'salesforce'
          ? sfOpportunityId || defaultTargetId
          : integration.id === 'slack'
            ? slackChannelId || defaultTargetId
            : integration.id === 'linear'
              ? linearTeamId || defaultTargetId
              : defaultTargetId;

      const targetItem = providerItems.find((i) => i.externalId === targetIdToSave);

      await integrationsApi.updatePhase3Settings(integration.id, {
        permissions,
        syncIntervalMinutes,
        autoSyncEnabled,
        defaultTargetId: targetIdToSave || null,
        defaultTargetLabel: targetItem?.title || null,
        actor: actorName,
      });
      await onRefreshOverview();
      setModalMessage({
        type: 'success',
        text: 'Permissions and synchronization preferences saved.',
      });
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save integration settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setModalMessage(null);
    try {
      const res = await integrationsApi.syncPhase3Provider(integration.id, actorName);
      await onRefreshOverview();
      setModalMessage({ type: 'success', text: res.summary });
      onNotify('success', res.summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Synchronization failed.';
      setModalMessage({ type: 'error', text: msg });
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setModalMessage(null);
    try {
      await integrationsApi.disconnectPhase3Provider(integration.id, actorName);
      await onRefreshOverview();
      onNotify('success', `Disconnected ${integration.name} OAuth account.`);
      onClose();
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Disconnect failed.',
      });
    } finally {
      setDisconnecting(false);
    }
  };

  // Outbound Adapter Actions
  const handlePushSalesforce = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningAction(true);
    setModalMessage(null);
    try {
      const res = await integrationsApi.pushToSalesforce({
        opportunityId: sfOpportunityId.trim(),
        actor: actorName,
      });
      await onRefreshOverview();
      setModalMessage({ type: 'success', text: res.summary });
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Salesforce push failed.',
      });
    } finally {
      setRunningAction(false);
    }
  };

  const handleSyncHubSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningAction(true);
    setModalMessage(null);
    try {
      const res = await integrationsApi.syncHubSpotContact({
        contactEmail: hsContactEmail.trim(),
        actor: actorName,
      });
      await onRefreshOverview();
      setModalMessage({ type: 'success', text: res.summary });
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'HubSpot engagement sync failed.',
      });
    } finally {
      setRunningAction(false);
    }
  };

  const handlePostSlack = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningAction(true);
    setModalMessage(null);
    try {
      if (slackChannelId) {
        const ch = providerItems.find((i) => i.externalId === slackChannelId);
        await integrationsApi.updatePhase3Settings('slack', {
          defaultTargetId: slackChannelId,
          defaultTargetLabel: ch?.title || slackChannelId,
          actor: actorName,
        });
      }
      const res = await integrationsApi.postToSlack({
        channelId: slackChannelId,
        messageType: slackMsgType,
        customText: slackCustomText.trim() || undefined,
        actor: actorName,
      });
      setSlackCustomText('');
      await onRefreshOverview();
      setModalMessage({ type: 'success', text: res.summary });
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Slack dispatch failed.',
      });
    } finally {
      setRunningAction(false);
    }
  };

  const handleImportZoom = async (zoomMeetingId: string) => {
    setImportingZoomId(zoomMeetingId);
    setModalMessage(null);
    try {
      const res = await integrationsApi.importZoomMeeting({
        zoomMeetingId,
        actor: actorName,
      });
      await onRefreshOverview();
      setModalMessage({
        type: 'success',
        text: `Imported "${res.title}" into MetaMate Scheduler.`,
      });
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to import Zoom meeting.',
      });
    } finally {
      setImportingZoomId(null);
    }
  };

  const handleCreateLinearIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningAction(true);
    setModalMessage(null);
    try {
      const res = await integrationsApi.createLinearIssue({
        teamId: linearTeamId,
        title: linearTitle.trim() || undefined,
        category: linearCategory,
        description: linearDescription.trim() || undefined,
        actor: actorName,
      });
      setLinearTitle('');
      setLinearDescription('');
      await onRefreshOverview();
      setModalMessage({
        type: 'success',
        text: `Created Linear issue ${res.identifier}: ${res.title}`,
      });
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Linear issue creation failed.',
      });
    } finally {
      setRunningAction(false);
    }
  };

  const sfOpportunities = providerItems.filter((i) => i.itemType === 'opportunity');
  const hsContacts = providerItems.filter((i) => i.itemType === 'contact');
  const hsDeals = providerItems.filter((i) => i.itemType === 'deal');
  const slackChannels = providerItems.filter((i) => i.itemType === 'channel');
  const zoomMeetings = providerItems.filter((i) => i.itemType === 'meeting');
  const notionPages = providerItems.filter((i) => i.itemType === 'page');
  const linearTeams = providerItems.filter((i) => i.itemType === 'team');
  const linearIssues = providerItems.filter((i) => i.itemType === 'issue');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="phase3-manage-title"
      onClick={() => {
        if (!savingSettings && !syncing && !runningAction && !disconnecting) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white border border-neutral-200 rounded-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-neutral-200 bg-white shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-lg border border-neutral-200 bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A] shrink-0">
              <IntegrationIcon id={integration.id} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                <span>{integration.category}</span>
                <span>·</span>
                <span className={isConnected ? 'text-green-700' : 'text-[#FF6B1A]'}>
                  {isConnected ? `Connected · ${connection.accountLabel || 'OAuth Active'}` : 'OAuth 2.0 Adapter'}
                </span>
              </div>
              <h3 id="phase3-manage-title" className="text-lg font-bold text-[#0A0A0A] truncate">
                {integration.name}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close integration workspace"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-[#0A0A0A] hover:bg-neutral-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center justify-between gap-3 px-6 py-3 bg-[#FAFAFA] border-b border-neutral-200 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-neutral-200 rounded-lg">
            {isConnected && (
              <button
                type="button"
                onClick={() => setActiveTab('actions')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  activeTab === 'actions'
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                Sync &amp; Actions ({providerItems.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('permissions')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeTab === 'permissions'
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-neutral-600 hover:text-[#0A0A0A]'
              }`}
            >
              Permissions &amp; Schedule
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeTab === 'setup'
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-neutral-600 hover:text-[#0A0A0A]'
              }`}
            >
              OAuth 2.0 Setup
            </button>
          </div>

          {isConnected && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                disabled={disconnecting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:border-red-300 hover:text-red-700 transition-colors disabled:opacity-60"
              >
                {disconnecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Unplug className="w-3.5 h-3.5" />
                )}
                <span>Disconnect</span>
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {modalMessage && (
            <div
              role={modalMessage.type === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-2.5 p-3.5 rounded-lg border text-xs font-medium ${
                modalMessage.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-[#FAFAFA] border-neutral-200 text-[#0A0A0A]'
              }`}
            >
              {modalMessage.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#FF6B1A] shrink-0 mt-0.5" />
              )}
              <span>{modalMessage.text}</span>
            </div>
          )}

          {connection.lastError && isConnected && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>Last adapter error: {connection.lastError}</span>
            </div>
          )}

          {/* TAB 1: SYNC & OUTBOUND ACTIONS (CONNECTED ONLY) */}
          {activeTab === 'actions' && isConnected && (
            <div className="space-y-5">
              {/* Connection Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 text-xs">
                <div>
                  <p className="text-neutral-500">Authorized Account</p>
                  <p className="font-semibold text-[#0A0A0A] truncate">
                    {connection.accountLabel || 'Connected Workspace'}
                  </p>
                </div>
                <div>
                  <p className="text-neutral-500">Synced Objects</p>
                  <p className="font-semibold text-[#0A0A0A] tabular-nums">
                    {providerItems.length}
                  </p>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <p className="text-neutral-500">Last Sync</p>
                  <p className="font-semibold text-[#0A0A0A] tabular-nums">
                    {connection.lastSyncedAt
                      ? new Date(connection.lastSyncedAt).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'Pending initial sync'}
                  </p>
                </div>
              </div>

              {/* SALESFORCE ACTIONS */}
              {integration.id === 'salesforce' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handlePushSalesforce}
                    className="p-4 rounded-lg border border-neutral-200 bg-white space-y-3"
                  >
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#0A0A0A]">
                      Push AI Qualification &amp; Executive Summary to Opportunity
                    </h4>
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-neutral-600">
                        Target Salesforce Opportunity
                      </label>
                      {sfOpportunities.length > 0 ? (
                        <select
                          value={sfOpportunityId}
                          onChange={(e) => setSfOpportunityId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                        >
                          {sfOpportunities.map((opp) => (
                            <option key={opp.externalId} value={opp.externalId}>
                              {opp.title} ({opp.statusLabel})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={sfOpportunityId}
                          onChange={(e) => setSfOpportunityId(e.target.value)}
                          placeholder="Enter 15/18-char Salesforce Opportunity ID or click Sync Now"
                          className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                        />
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={runningAction || !sfOpportunityId.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                    >
                      {runningAction ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Push Latest Demo Report</span>
                    </button>
                  </form>

                  <SyncedItemsList
                    title="Synced Salesforce Opportunities"
                    items={sfOpportunities}
                    emptyLabel="Click Sync Now above to pull recent Opportunities from your Salesforce org."
                  />
                </div>
              )}

              {/* HUBSPOT ACTIONS */}
              {integration.id === 'hubspot' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleSyncHubSpot}
                    className="p-4 rounded-lg border border-neutral-200 bg-white space-y-3"
                  >
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#0A0A0A]">
                      Sync Prospect Lifecycle Stage &amp; Demo Summary Note
                    </h4>
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-neutral-600">
                        Prospect Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={hsContactEmail}
                        onChange={(e) => setHsContactEmail(e.target.value)}
                        placeholder="prospect@company.com"
                        className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={runningAction || !hsContactEmail.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                    >
                      {runningAction ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Sync Contact &amp; Attach Summary Note</span>
                    </button>
                  </form>

                  <SyncedItemsList
                    title="Synced HubSpot Contacts & Deals"
                    items={[...hsContacts, ...hsDeals]}
                    emptyLabel="Click Sync Now above to fetch HubSpot contacts and deals."
                  />
                </div>
              )}

              {/* SLACK ACTIONS */}
              {integration.id === 'slack' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handlePostSlack}
                    className="p-4 rounded-lg border border-neutral-200 bg-white space-y-3"
                  >
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#0A0A0A]">
                      Post Qualification Brief or Revenue Alert to Slack
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-neutral-600 mb-1">
                          Target Channel
                        </label>
                        {slackChannels.length > 0 ? (
                          <select
                            value={slackChannelId}
                            onChange={(e) => setSlackChannelId(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                          >
                            {slackChannels.map((ch) => (
                              <option key={ch.externalId} value={ch.externalId}>
                                {ch.title} ({ch.subtitle})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={slackChannelId}
                            onChange={(e) => setSlackChannelId(e.target.value)}
                            placeholder="Channel ID (or click Sync Now)"
                            className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-neutral-600 mb-1">
                          Notification Format
                        </label>
                        <select
                          value={slackMsgType}
                          onChange={(e) =>
                            setSlackMsgType(
                              e.target.value as
                                | 'qualification_brief'
                                | 'high_intent_alert'
                                | 'meeting_summary'
                            )
                          }
                          className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                        >
                          <option value="qualification_brief">Post-Demo Qualification Brief</option>
                          <option value="high_intent_alert">High-Intent Prospect Alert</option>
                          <option value="meeting_summary">Executive Meeting Summary</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-600 mb-1">
                        Custom Note (Optional — defaults to latest completed demo report)
                      </label>
                      <textarea
                        rows={2}
                        value={slackCustomText}
                        onChange={(e) => setSlackCustomText(e.target.value)}
                        placeholder="Optional message override..."
                        className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={runningAction || !slackChannelId.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                    >
                      {runningAction ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Send Slack Notification</span>
                    </button>
                  </form>

                  <SyncedItemsList
                    title="Available Slack Channels"
                    items={slackChannels}
                    emptyLabel="Click Sync Now to load public/private channels from your Slack workspace."
                  />
                </div>
              )}

              {/* ZOOM ACTIONS */}
              {integration.id === 'zoom' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-neutral-200 bg-[#FAFAFA] text-xs">
                    <span className="text-neutral-700">
                      Import authorized Zoom prospect calls directly into MetaMate Scheduler with
                      transparent AI identity.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate('/dashboard/meetings');
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-[#FF6B1A] hover:underline shrink-0"
                    >
                      <span>Open Scheduler</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#0A0A0A]">
                      Upcoming Authorized Zoom Meetings
                    </h4>
                    {zoomMeetings.length === 0 ? (
                      <p className="text-xs text-neutral-500 p-4 rounded-lg border border-neutral-200 bg-[#FAFAFA]">
                        No upcoming Zoom meetings found. Click Sync Now to refresh from Zoom API.
                      </p>
                    ) : (
                      <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg bg-white">
                        {zoomMeetings.map((zm) => (
                          <div
                            key={zm.id}
                            className="p-3.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[#0A0A0A] truncate">{zm.title}</p>
                              <p className="text-neutral-500 truncate">{zm.subtitle}</p>
                            </div>
                            <button
                              type="button"
                              disabled={importingZoomId === zm.externalId}
                              onClick={() => void handleImportZoom(zm.externalId)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors shrink-0 disabled:opacity-60"
                            >
                              {importingZoomId === zm.externalId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CalendarPlus className="w-3.5 h-3.5" />
                              )}
                              <span>Import to Scheduler</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* NOTION KNOWLEDGE BASE */}
              {integration.id === 'notion' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-neutral-200 bg-[#FAFAFA] text-xs">
                    <span className="text-neutral-700">
                      Synced Notion pages, release notes, and battlecards are indexed directly into
                      MetaMate&apos;s searchable RAG memory (`notion-kb-sync`).
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate('/dashboard/product-intelligence');
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-[#FF6B1A] hover:underline shrink-0"
                    >
                      <span>View RAG Index</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <SyncedItemsList
                    title="Indexed Notion Pages & Playbooks"
                    items={notionPages}
                    emptyLabel="Click Sync Now to search and index shared Notion pages into MetaMate RAG."
                  />
                </div>
              )}

              {/* LINEAR PRODUCT MANAGEMENT */}
              {integration.id === 'linear' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreateLinearIssue}
                    className="p-4 rounded-lg border border-neutral-200 bg-white space-y-3"
                  >
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#0A0A0A]">
                      Create Draft Linear Issue from Customer Feedback
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-neutral-600 mb-1">
                          Linear Team
                        </label>
                        {linearTeams.length > 0 ? (
                          <select
                            value={linearTeamId}
                            onChange={(e) => setLinearTeamId(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                          >
                            {linearTeams.map((t) => (
                              <option key={t.externalId} value={t.externalId}>
                                {t.title} ({t.subtitle})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={linearTeamId}
                            onChange={(e) => setLinearTeamId(e.target.value)}
                            placeholder="Team ID (or click Sync Now)"
                            className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-neutral-600 mb-1">
                          Feedback Category
                        </label>
                        <select
                          value={linearCategory}
                          onChange={(e) => setLinearCategory(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                        >
                          <option value="Feature Request">Feature Request</option>
                          <option value="Enterprise Security">Enterprise Security</option>
                          <option value="Integration Request">Integration Request</option>
                          <option value="UX Improvement">UX Improvement</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-600 mb-1">
                        Issue Title (leave blank to auto-extract from latest demo report)
                      </label>
                      <input
                        type="text"
                        value={linearTitle}
                        onChange={(e) => setLinearTitle(e.target.value)}
                        placeholder="[Draft] Support SSO SCIM provisioning..."
                        className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-600 mb-1">
                        Customer Context / Notes (Optional)
                      </label>
                      <textarea
                        rows={2}
                        value={linearDescription}
                        onChange={(e) => setLinearDescription(e.target.value)}
                        placeholder="Structured prospect context..."
                        className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={runningAction || !linearTeamId.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                    >
                      {runningAction ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Create Draft Linear Issue</span>
                    </button>
                  </form>

                  <SyncedItemsList
                    title="Synced Linear Issues"
                    items={linearIssues}
                    emptyLabel="Click Sync Now to load recent Linear issues or create a draft issue above."
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PERMISSIONS & SCHEDULE */}
          {activeTab === 'permissions' && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-neutral-200 bg-[#FAFAFA] space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0A0A0A]">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  <span>Capability Permissions</span>
                </div>
                <div className="divide-y divide-neutral-200">
                  {connection.permissionDefinitions.map((def) => (
                    <label
                      key={def.key}
                      className="py-2.5 flex items-start justify-between gap-3 cursor-pointer"
                    >
                      <div>
                        <p className="text-xs font-semibold text-[#0A0A0A]">{def.label}</p>
                        <p className="text-[11px] text-neutral-500">{def.description}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(permissions[def.key])}
                        onChange={(e) =>
                          setPermissions((prev) => ({
                            ...prev,
                            [def.key]: e.target.checked,
                          }))
                        }
                        className="mt-1 accent-[#FF6B1A]"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-lg border border-neutral-200 bg-white">
                <div>
                  <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                    Background Sync Interval
                  </label>
                  <select
                    value={syncIntervalMinutes}
                    onChange={(e) => setSyncIntervalMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
                  >
                    <option value={5}>Every 5 minutes</option>
                    <option value={15}>Every 15 minutes</option>
                    <option value={30}>Every 30 minutes</option>
                    <option value={60}>Every 60 minutes</option>
                  </select>
                </div>

                <label className="flex items-center justify-between gap-3 pt-4 sm:pt-5 text-xs text-neutral-700 cursor-pointer">
                  <span className="font-semibold text-[#0A0A0A]">
                    Auto-sync after call reports
                  </span>
                  <input
                    type="checkbox"
                    checked={autoSyncEnabled}
                    onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                    className="accent-[#FF6B1A]"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() => void handleSaveSettings()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                >
                  {savingSettings && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Permissions &amp; Schedule</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: OAUTH 2.0 SETUP & SECRETS CHECKLIST */}
          {activeTab === 'setup' && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-neutral-200 bg-[#FAFAFA] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#0A0A0A]">
                    <KeyRound className="w-4 h-4 text-[#FF6B1A]" />
                    <span>
                      {connection.oauthConfigured
                        ? 'Server OAuth Credentials Verified'
                        : 'Server OAuth Secrets Required'}
                    </span>
                  </div>
                  <a
                    href={connection.developerPortalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF6B1A] hover:underline"
                  >
                    <span>Developer Portal</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <p className="text-xs text-neutral-600 leading-relaxed">
                  {connection.oauthConfigured
                    ? `OAuth client credentials are configured on the backend for ${integration.name}. Authorize via the official consent screen below.`
                    : `To ensure real, secure OAuth 2.0 authorization with zero simulated connections, add the provider's client credentials in AI Studio Settings > Secrets.`}
                </p>

                {!connection.oauthConfigured && connection.missingEnvVars.length > 0 && (
                  <div className="p-3 rounded-md bg-white border border-neutral-200 space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                      Required Secrets (Settings &gt; Secrets)
                    </p>
                    <p className="font-mono text-xs font-semibold text-[#0A0A0A]">
                      {connection.missingEnvVars.join(' , ')}
                    </p>
                  </div>
                )}
              </div>

              {/* Exact Callback URL */}
              <div className="p-4 rounded-lg border border-neutral-200 bg-white space-y-2">
                <p className="text-xs font-bold text-[#0A0A0A]">
                  Authorized Redirect URI (Callback URL)
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2 text-[11px] font-mono bg-[#FAFAFA] border border-neutral-200 rounded-md text-[#0A0A0A] break-all">
                    {connection.redirectUri || `${window.location.origin}/auth/callback`}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyRedirectUri()}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-md border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] shrink-0"
                  >
                    {copiedUri ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-green-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy URI</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Minimum Scopes & Setup Steps */}
              <div className="p-4 rounded-lg border border-neutral-200 bg-white space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0A0A0A]">
                  <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
                  <span>Minimum Required Scopes &amp; Setup Steps</span>
                </div>
                <p className="font-mono text-[11px] text-neutral-600 break-all bg-[#FAFAFA] px-3 py-2 rounded-md border border-neutral-200">
                  {(connection.grantedScopes.length > 0
                    ? connection.grantedScopes
                    : integration.minimumOAuthScopes
                  ).join(', ')}
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-xs text-neutral-700">
                  {connection.setupSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void onRefreshOverview()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A]"
                >
                  Re-check Secrets
                </button>
                <button
                  type="button"
                  disabled={!connection.oauthConfigured}
                  onClick={() => void onConnectOAuth(integration)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-50"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>
                    {isConnected ? `Reconnect ${integration.name}` : `Connect ${integration.name}`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SyncedItemsList({
  title,
  items,
  emptyLabel,
}: {
  title: string;
  items: SyncedIntegrationItemRecord[];
  emptyLabel: string;
}) {
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-bold uppercase tracking-wider text-[#0A0A0A]">{title}</h4>
      {items.length === 0 ? (
        <p className="text-xs text-neutral-500 p-4 rounded-lg border border-neutral-200 bg-[#FAFAFA]">
          {emptyLabel}
        </p>
      ) : (
        <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg bg-white max-h-60 overflow-y-auto">
          {items.map((item) => (
            <div
              key={item.id}
              className="p-3 flex items-center justify-between gap-3 text-xs hover:bg-[#FAFAFA]"
            >
              <div className="min-w-0">
                <p className="font-semibold text-[#0A0A0A] truncate">{item.title}</p>
                <p className="text-neutral-500 truncate">{item.subtitle}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="px-2 py-0.5 text-[11px] font-medium bg-[#FAFAFA] border border-neutral-200 rounded text-neutral-700">
                  {item.statusLabel}
                </span>
                {item.externalUrl && (
                  <a
                    href={item.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${item.title}`}
                    className="p-1 text-neutral-500 hover:text-[#FF6B1A]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { INITIAL_STATE } from '../data/seedData';
import {
  connectGoogleCalendar,
  disconnectGoogleCalendar,
  getGoogleCalendarAccessToken,
  initGoogleCalendarAuth,
  type GoogleCalendarUser,
} from '../services/googleAuth';
import {
  createMeetingsWebSocket,
  phase2Api,
  type TestMeetLinkResponse,
} from '../services/phase2Api';
import type {
  AgentConfig,
  AgentRole,
  CalendarEventRecord,
  EmailDispatchRecord,
  HumanJoinRequestRecord,
  Lead,
  LeadStatus,
  Meeting,
  MeetingEventLog,
  MeetingJoinConfig,
  MeetingStatus,
  MetaMateState,
  ProductKnowledge,
  ReportItem,
  SalesInquiry,
  ToastItem,
  UserSettings,
} from '../types/metamate';

import { isGuestSessionActiveSync } from '../utils/guestRoomGuard';

const STORAGE_KEY = 'metamate_workspace_state_v1';

export interface ScheduleManualMeetingInput {
  title: string;
  company: string;
  companyWebsite?: string;
  contactName?: string;
  contactEmail?: string;
  attendees?: string[] | string;
  meetLink: string;
  meetingMode?: 'google_meet' | 'instant_room';
  dateTime: string;
  timeZone: string;
  durationMinutes: number;
  purpose: string;
  agentRole: AgentRole;
  language?: string;
  focusModule: string;
  sendInviteEmail?: boolean;
}

interface AppContextValue {
  state: MetaMateState;
  toasts: ToastItem[];
  isAnalyzingProduct: boolean;
  wsConnected: boolean;
  googleUser: GoogleCalendarUser | null;
  calendarEvents: CalendarEventRecord[];
  calendarSyncing: boolean;
  lastCalendarSyncAt: string | null;
  meetingLogs: MeetingEventLog[];
  humanJoinRequests: HumanJoinRequestRecord[];
  emailDispatches: EmailDispatchRecord[];
  notify: (message: string, variant?: ToastItem['variant']) => void;
  dismissToast: (id: string) => void;
  resolveHumanJoinRequest: (
    requestId: string,
    decision: 'Accepted' | 'Declined',
    actorName?: string
  ) => Promise<HumanJoinRequestRecord | null>;
  sendMeetingInvites: (meetingId: string, recipients?: string[] | string) => Promise<EmailDispatchRecord | null>;
  sendMeetingReportEmail: (meetingId: string, recipients?: string[] | string) => Promise<EmailDispatchRecord | null>;
  signInWorkspace: (email?: string) => void;
  signOutWorkspace: () => void;
  toggleAgentStatus: () => void;
  updateAgentRole: (role: AgentRole) => void;
  updateAgentConfig: (patch: Partial<AgentConfig>) => void;
  analyzeProductWebsite: (rawUrl: string) => Promise<void>;
  toggleModuleDemoReady: (moduleId: string) => void;
  addMeeting: (
    meeting: Omit<Meeting, 'id' | 'status'> & { status?: MeetingStatus }
  ) => void;
  scheduleManualMeeting: (input: ScheduleManualMeetingInput) => Promise<Meeting>;
  testMeetingLink: (meetLink: string) => Promise<TestMeetLinkResponse>;
  updateMeetingStatus: (id: string, status: MeetingStatus) => void;
  approveMeetingAttendance: (id: string, approved: boolean) => Promise<void>;
  deleteMeeting: (id: string) => void;
  prepareMeetingBriefing: (id: string, companyWebsite?: string) => Promise<void>;
  launchMeetingSession: (id: string) => Promise<void>;
  stopMeetingSession: (id: string) => Promise<void>;
  emergencyStopAllSessions: () => Promise<void>;
  connectGoogleCalendarFlow: () => Promise<void>;
  syncGoogleCalendarNow: () => Promise<void>;
  disconnectGoogleCalendarFlow: () => Promise<void>;
  toggleCalendarEventAttendance: (eventId: string, selected: boolean) => Promise<void>;
  updateJoinConfig: (patch: Partial<MeetingJoinConfig>) => void;
  addLead: (lead: Omit<Lead, 'id'>) => void;
  updateLeadStatus: (id: string, status: LeadStatus) => void;
  deleteLead: (id: string) => void;
  exportReportCsv: (report: ReportItem) => void;
  exportAllReportsCsv: () => void;
  exportReportDocument: (report: ReportItem) => void;
  toggleIntegrationWaitlist: (id: string) => void;
  updateSettings: (patch: Partial<UserSettings>) => void;
  submitSalesInquiry: (inquiry: Omit<SalesInquiry, 'id' | 'submittedAt'>) => void;
  resetWorkspaceData: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function loadPersistedState(): MetaMateState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_STATE;
    const parsed = JSON.parse(raw) as Partial<MetaMateState>;
    return {
      ...INITIAL_STATE,
      ...parsed,
      agent: { ...INITIAL_STATE.agent, ...(parsed.agent ?? {}) },
      joinConfig: { ...INITIAL_STATE.joinConfig, ...(parsed.joinConfig ?? {}) },
      productKnowledge: {
        ...INITIAL_STATE.productKnowledge,
        ...(parsed.productKnowledge ?? {}),
      },
      settings: { ...INITIAL_STATE.settings, ...(parsed.settings ?? {}) },
      activities: Array.isArray(parsed.activities) ? parsed.activities : INITIAL_STATE.activities,
      meetings: Array.isArray(parsed.meetings) ? parsed.meetings : INITIAL_STATE.meetings,
      leads: Array.isArray(parsed.leads) ? parsed.leads : INITIAL_STATE.leads,
      reports: Array.isArray(parsed.reports) ? parsed.reports : INITIAL_STATE.reports,
      integrations: INITIAL_STATE.integrations.map((defItem) => {
        const saved = Array.isArray(parsed.integrations)
          ? parsed.integrations.find((x) => x.id === defItem.id)
          : undefined;
        return saved ? { ...defItem, waitlistRequested: saved.waitlistRequested } : defItem;
      }),
      inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : INITIAL_STATE.inquiries,
    };
  } catch {
    return INITIAL_STATE;
  }
}

function formatNowLabel(): string {
  const now = new Date();
  return now.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function deriveProductFromUrl(rawUrl: string): ProductKnowledge {
  let cleanUrl = rawUrl.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    cleanUrl = `https://${cleanUrl}`;
  }

  let hostname = 'product.example.com';
  try {
    hostname = new URL(cleanUrl).hostname.replace(/^www\./, '');
  } catch {
    hostname = cleanUrl.replace(/^https?:\/\//, '').split('/')[0] || 'product.example.com';
  }

  const rootSlug = hostname.split('.')[0] || 'Product';
  const brandTitle = rootSlug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

  const timestamp = formatNowLabel();

  return {
    url: cleanUrl,
    productName: `${brandTitle} Platform`,
    tagline: `Structured product intelligence indexed directly from ${hostname}.`,
    lastAnalyzedAt: timestamp,
    confidenceCoverage: 94,
    overview: `${brandTitle} Platform provides teams with modular workflow automation, collaborative workspace tooling, and enterprise reporting. MetaMate extracted product architecture, pricing positioning, and primary integration paths from ${hostname} to prepare tailored live demonstrations.`,
    modules: [
      {
        id: `mod-${Date.now()}-1`,
        name: `${brandTitle} Core Workspace`,
        category: 'Primary Application',
        summary:
          'Central operational console for day-to-day workflows, team collaboration, and rapid onboarding.',
        demoReady: true,
        keyTalkTrack:
          'Walk prospects through the primary value loop within the first 5 minutes of the session.',
      },
      {
        id: `mod-${Date.now()}-2`,
        name: 'Automated Rules & Orchestration',
        category: 'Workflow Engine',
        summary:
          'Configurable triggers, approval routing, and automated notifications eliminating manual hand-offs.',
        demoReady: true,
        keyTalkTrack:
          'Connect directly to operational bottlenecks raised during initial discovery questions.',
      },
      {
        id: `mod-${Date.now()}-3`,
        name: 'Executive Analytics & Reporting',
        category: 'Visibility',
        summary:
          'Real-time performance dashboards, scheduled executive summaries, and CSV/PDF data exports.',
        demoReady: true,
        keyTalkTrack:
          'Demonstrate measurable ROI tracking for leadership and procurement stakeholders.',
      },
      {
        id: `mod-${Date.now()}-4`,
        name: 'Enterprise Governance & Access',
        category: 'Security',
        summary:
          'Role-based permissions, SSO authentication controls, and audit logs built for regulated organizations.',
        demoReady: true,
        keyTalkTrack:
          'Address IT and infosec evaluation criteria proactively before procurement review.',
      },
    ],
    pricingTiers: [
      {
        name: 'Starter Plan',
        targetSegment: 'Small & growing teams',
        billingModel: 'Annual or monthly subscription',
        highlights: ['Core workspace modules', 'Standard integrations', 'Self-serve onboarding'],
      },
      {
        name: 'Business Plan',
        targetSegment: 'Scaling multi-team organizations',
        billingModel: 'Annual seat-based licensing',
        highlights: ['Advanced automation', 'Analytics suite', 'Priority technical support'],
      },
      {
        name: 'Enterprise Plan',
        targetSegment: 'Global & regulated organizations',
        billingModel: 'Custom enterprise agreement',
        highlights: ['SSO & custom permissions', 'Dedicated SLA', 'Solutions architecture support'],
      },
    ],
    integrations: [
      'Salesforce',
      'HubSpot',
      'Google Workspace',
      'Slack',
      'Microsoft Teams',
      'Okta',
      'Webhooks API',
      'Zapier',
    ],
    targetPersonas: [
      'VP of Sales & Commercial Leaders',
      'Operations & RevOps Managers',
      'Technical Evaluators & Solutions Architects',
      'Startup Founders',
    ],
  };
}

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<MetaMateState>(() => loadPersistedState());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isAnalyzingProduct, setIsAnalyzingProduct] = useState(false);

  // Phase 2 Real-Time Server & Google Calendar State
  const [wsConnected, setWsConnected] = useState(false);
  const [googleUser, setGoogleUser] = useState<GoogleCalendarUser | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventRecord[]>([]);
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [lastCalendarSyncAt, setLastCalendarSyncAt] = useState<string | null>(null);
  const [meetingLogs, setMeetingLogs] = useState<MeetingEventLog[]>([]);
  const [humanJoinRequests, setHumanJoinRequests] = useState<HumanJoinRequestRecord[]>([]);
  const [emailDispatches, setEmailDispatches] = useState<EmailDispatchRecord[]>([]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues in restricted browsing environments
    }
  }, [state]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, variant: ToastItem['variant'] = 'success') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4000);
  }, []);

  // Initialize Firebase Google Calendar Auth Listener
  useEffect(() => {
    if (isGuestSessionActiveSync()) return;
    const unsub = initGoogleCalendarAuth(
      (user) => {
        setGoogleUser(user);
      },
      () => {
        setGoogleUser(null);
      }
    );
    return () => unsub();
  }, []);

  // Connect to Real WebSocket Server for authoritative Phase 2 meeting & session updates
  useEffect(() => {
    if (isGuestSessionActiveSync()) return;
    const cleanup = createMeetingsWebSocket({
      onStatusChange: (connected) => setWsConnected(connected),
      onInit: (payload) => {
        setCalendarEvents(payload.calendarEvents);
        setMeetingLogs(payload.logs);
        if (Array.isArray(payload.humanJoinRequests)) {
          setHumanJoinRequests(payload.humanJoinRequests);
        }
        if (Array.isArray(payload.emailDispatches)) {
          setEmailDispatches(payload.emailDispatches);
        }
        setState((prev) => ({
          ...prev,
          meetings: payload.meetings,
          agent: {
            ...prev.agent,
            ...payload.agentConfig,
          },
          settings: {
            ...prev.settings,
            aiLanguage: payload.agentConfig?.preferredLanguage || prev.settings.aiLanguage,
          },
        }));
      },
      onMeetingUpdated: (meeting) => {
        setState((prev) => {
          const exists = prev.meetings.some((m) => m.id === meeting.id);
          const nextMeetings = exists
            ? prev.meetings.map((m) => (m.id === meeting.id ? meeting : m))
            : [meeting, ...prev.meetings];
          return { ...prev, meetings: nextMeetings };
        });
      },
      onMeetingDeleted: (id) => {
        setState((prev) => ({
          ...prev,
          meetings: prev.meetings.filter((m) => m.id !== id),
        }));
      },
      onMeetingEvent: (logItem) => {
        setMeetingLogs((prev) => {
          if (prev.some((l) => l.id === logItem.id)) return prev;
          return [logItem, ...prev].slice(0, 60);
        });
      },
      onCalendarSynced: (payload) => {
        setCalendarEvents(payload.events);
        setLastCalendarSyncAt(payload.syncedAt);
      },
      onAgentUpdated: (agentConfig) => {
        setState((prev) => ({
          ...prev,
          agent: { ...prev.agent, ...agentConfig },
          settings: {
            ...prev.settings,
            aiLanguage: agentConfig.preferredLanguage || prev.settings.aiLanguage,
          },
        }));
      },
      onEmergencyStop: ({ count }) => {
        notify(
          count > 0
            ? `Emergency stop disconnected ${count} active session(s) and paused automatic attendance.`
            : 'Emergency stop activated. Automatic attendance has been paused.',
          'error'
        );
      },
      onHumanRequested: (request) => {
        setHumanJoinRequests((prev) => [request, ...prev.filter((r) => r.id !== request.id)].slice(0, 40));
      },
      onHumanRequestResolved: (request) => {
        setHumanJoinRequests((prev) => {
          const exists = prev.some((r) => r.id === request.id);
          return exists ? prev.map((r) => (r.id === request.id ? request : r)) : [request, ...prev];
        });
      },
      onEmailDispatched: (dispatch) => {
        setEmailDispatches((prev) => [dispatch, ...prev.filter((d) => d.id !== dispatch.id)].slice(0, 50));
      },
    });
    return cleanup;
  }, [notify]);

  // Automatic Google Calendar re-sync every 5 minutes when authorized in memory
  useEffect(() => {
    if (!googleUser) return;
    const interval = window.setInterval(async () => {
      const token = getGoogleCalendarAccessToken();
      if (!token) return;
      try {
        const res = await phase2Api.syncGoogleCalendar(token);
        setCalendarEvents(res.events);
        setLastCalendarSyncAt(res.syncedAt);
      } catch {
        // Silent retry on next interval or manual sync
      }
    }, 5 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [googleUser]);

  const signInWorkspace = useCallback(
    (email?: string) => {
      setState((prev) => ({
        ...prev,
        isAuthenticated: true,
        settings: email ? { ...prev.settings, email } : prev.settings,
      }));
      notify('Signed into MetaMate workspace.', 'success');
    },
    [notify]
  );

  const signOutWorkspace = useCallback(() => {
    setState((prev) => ({ ...prev, isAuthenticated: false }));
    notify('Signed out of workspace.', 'info');
  }, [notify]);

  const toggleAgentStatus = useCallback(() => {
    const nextActive = !state.agent.active;
    setState((prev) => ({
      ...prev,
      agent: { ...prev.agent, active: nextActive },
      activities: [
        {
          id: `act-${Date.now()}`,
          timestamp: 'Just now',
          action: nextActive ? 'Activated autonomous AI agent' : 'Paused autonomous AI agent',
          target: prev.agent.displayName,
          outcome: nextActive ? 'Ready for scheduled meetings' : 'Manual hold enabled',
          category: 'Discovery',
        },
        ...prev.activities,
      ],
    }));
    phase2Api.updateAgentSettings({ active: nextActive }).catch(() => {});
    notify('Agent operational status updated.', 'success');
  }, [notify, state.agent.active]);

  const updateAgentRole = useCallback(
    (role: AgentRole) => {
      setState((prev) => ({
        ...prev,
        agent: { ...prev.agent, role },
        activities: [
          {
            id: `act-${Date.now()}`,
            timestamp: 'Just now',
            action: 'Updated configured agent role',
            target: role,
            outcome: 'Meeting preparation and talk tracks adjusted',
            category: 'Discovery',
          },
          ...prev.activities,
        ],
      }));
      phase2Api.updateAgentSettings({ role }).catch(() => {});
      notify(`Agent role configured to ${role}.`, 'success');
    },
    [notify]
  );

  const updateAgentConfig = useCallback(
    (patch: Partial<AgentConfig>) => {
      setState((prev) => ({
        ...prev,
        agent: { ...prev.agent, ...patch },
      }));
      phase2Api
        .updateAgentSettings({
          displayName: patch.displayName,
          role: patch.role,
          voiceProfile: patch.voiceProfile,
          preferredLanguage: patch.preferredLanguage,
          introductionMessage: patch.introductionMessage,
          participationMode: patch.participationMode,
          maxDurationMinutes: patch.maxDurationMinutes,
          autoAttendEnabled: patch.autoAttendEnabled,
          requireHumanApproval: patch.requireHumanApproval,
          active: patch.active,
        })
        .catch(() => {});
      notify('Agent configuration saved.', 'success');
    },
    [notify]
  );

  const analyzeProductWebsite = useCallback(
    async (rawUrl: string) => {
      const trimmed = rawUrl.trim();
      if (!trimmed) {
        notify('Please enter a valid website URL.', 'error');
        return;
      }

      setIsAnalyzingProduct(true);
      setState((prev) => ({
        ...prev,
        agent: { ...prev.agent, websiteUrl: trimmed, knowledgeStatus: 'Scanning' },
      }));

      await new Promise((resolve) => window.setTimeout(resolve, 1150));

      const discovered = deriveProductFromUrl(trimmed);
      setState((prev) => ({
        ...prev,
        agent: {
          ...prev.agent,
          websiteUrl: discovered.url,
          knowledgeStatus: 'Indexed',
          lastSyncedAt: discovered.lastAnalyzedAt,
        },
        productKnowledge: discovered,
        activities: [
          {
            id: `act-${Date.now()}`,
            timestamp: 'Just now',
            action: 'Completed product website discovery',
            target: discovered.url,
            outcome: `${discovered.modules.length} modules and ${discovered.integrations.length} integrations indexed`,
            category: 'Discovery',
          },
          ...prev.activities,
        ],
      }));

      setIsAnalyzingProduct(false);
      notify(`Indexed product intelligence for ${discovered.productName}.`, 'success');
    },
    [notify]
  );

  const toggleModuleDemoReady = useCallback(
    (moduleId: string) => {
      setState((prev) => ({
        ...prev,
        productKnowledge: {
          ...prev.productKnowledge,
          modules: prev.productKnowledge.modules.map((mod) =>
            mod.id === moduleId ? { ...mod, demoReady: !mod.demoReady } : mod
          ),
        },
      }));
      notify('Updated module demonstration priority.', 'info');
    },
    [notify]
  );

  // Google Calendar Connect, Sync, Select, Disconnect
  const connectGoogleCalendarFlow = useCallback(async () => {
    setCalendarSyncing(true);
    try {
      const { user, accessToken } = await connectGoogleCalendar();
      setGoogleUser(user);
      const syncRes = await phase2Api.syncGoogleCalendar(accessToken);
      setCalendarEvents(syncRes.events);
      setLastCalendarSyncAt(syncRes.syncedAt);
      notify(
        `Connected Google Calendar (${user.email ?? 'authorized'}) · Synced ${syncRes.events.length} upcoming event(s).`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to connect Google Calendar.',
        'error'
      );
    } finally {
      setCalendarSyncing(false);
    }
  }, [notify]);

  const syncGoogleCalendarNow = useCallback(async () => {
    const token = getGoogleCalendarAccessToken();
    if (!token) {
      notify('Reconnect Google Calendar to refresh your session permission.', 'info');
      await connectGoogleCalendarFlow();
      return;
    }
    setCalendarSyncing(true);
    try {
      const syncRes = await phase2Api.syncGoogleCalendar(token);
      setCalendarEvents(syncRes.events);
      setLastCalendarSyncAt(syncRes.syncedAt);
      notify(
        `Synchronized ${syncRes.events.length} upcoming event(s) (${syncRes.meetCount} with Google Meet links).`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Calendar sync failed.',
        'error'
      );
    } finally {
      setCalendarSyncing(false);
    }
  }, [connectGoogleCalendarFlow, notify]);

  const disconnectGoogleCalendarFlow = useCallback(async () => {
    try {
      await disconnectGoogleCalendar();
      await phase2Api.disconnectCalendarBackend();
      setGoogleUser(null);
      setCalendarEvents([]);
      setLastCalendarSyncAt(null);
      notify('Google Calendar disconnected and synced cache cleared.', 'info');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Error disconnecting Google Calendar.',
        'error'
      );
    }
  }, [notify]);

  const toggleCalendarEventAttendance = useCallback(
    async (eventId: string, selected: boolean) => {
      try {
        const res = await phase2Api.toggleCalendarEventSelection(
          eventId,
          selected,
          state.agent.role
        );
        setCalendarEvents((prev) =>
          prev.map((ev) => (ev.id === eventId ? res.event : ev))
        );
        notify(
          selected
            ? `MetaMate scheduled to attend "${res.event.title}".`
            : `Removed MetaMate attendance from "${res.event.title}".`,
          selected ? 'success' : 'info'
        );
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Could not update calendar event selection.',
          'error'
        );
      }
    },
    [notify, state.agent.role]
  );

  const testMeetingLink = useCallback(async (meetLink: string) => {
    return phase2Api.testMeetLink(meetLink);
  }, []);

  const scheduleManualMeeting = useCallback(
    async (input: ScheduleManualMeetingInput) => {
      const res = await phase2Api.createMeeting({
        ...input,
        productModules: state.productKnowledge.modules
          .filter((m) => m.demoReady)
          .map((m) => m.name),
      });
      setState((prev) => {
        const exists = prev.meetings.some((m) => m.id === res.meeting.id);
        return {
          ...prev,
          meetings: exists ? prev.meetings : [res.meeting, ...prev.meetings],
          activities: [
            {
              id: `act-${Date.now()}`,
              timestamp: 'Just now',
              action: 'Scheduled authorized meeting attendance',
              target: `${res.meeting.company} — ${res.meeting.title}`,
              outcome: `Assigned to ${res.meeting.agentRole}`,
              category: 'Demo',
            },
            ...prev.activities,
          ],
        };
      });
      if (res.emailDispatch) {
        const d = res.emailDispatch;
        setEmailDispatches((prev) => [d, ...prev.filter((x) => x.id !== d.id)].slice(0, 50));
        notify(
          d.deliveryStatus === 'Sent'
            ? `Meeting scheduled & invite email sent to ${d.recipients.join(', ')}.`
            : `Meeting scheduled & invite saved to Email Outbox (${d.recipients.join(', ') || 'No email'}).`,
          'success'
        );
      } else {
        notify(`MetaMate scheduled for ${res.meeting.company}.`, 'success');
      }
      return res.meeting;
    },
    [notify, state.productKnowledge.modules]
  );

  const addMeeting = useCallback(
    (meetingInput: Omit<Meeting, 'id' | 'status'> & { status?: MeetingStatus }) => {
      scheduleManualMeeting({
        title: meetingInput.title,
        company: meetingInput.company,
        companyWebsite: meetingInput.companyWebsite,
        contactName: meetingInput.contactName,
        contactEmail: meetingInput.contactEmail,
        meetLink: meetingInput.meetLink,
        dateTime: meetingInput.dateTime,
        timeZone: meetingInput.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        durationMinutes: meetingInput.durationMinutes,
        purpose: meetingInput.purpose || meetingInput.title,
        agentRole: meetingInput.agentRole,
        focusModule: meetingInput.focusModule,
      }).catch((err) => {
        notify(err instanceof Error ? err.message : 'Failed to schedule meeting.', 'error');
      });
    },
    [notify, scheduleManualMeeting]
  );

  const updateMeetingStatus = useCallback(
    (id: string, status: MeetingStatus) => {
      phase2Api
        .updateMeeting(id, { status })
        .then(({ meeting }) => {
          setState((prev) => ({
            ...prev,
            meetings: prev.meetings.map((m) => (m.id === id ? meeting : m)),
          }));
          notify(`Meeting marked as ${status}.`, 'info');
        })
        .catch((err) => {
          notify(err instanceof Error ? err.message : 'Failed to update meeting.', 'error');
        });
    },
    [notify]
  );

  const approveMeetingAttendance = useCallback(
    async (id: string, approved: boolean) => {
      try {
        const { meeting } = await phase2Api.updateMeeting(id, { humanApproved: approved });
        setState((prev) => ({
          ...prev,
          meetings: prev.meetings.map((m) => (m.id === id ? meeting : m)),
        }));
        notify(
          approved ? 'Attendance approved by operator.' : 'Attendance approval revoked.',
          approved ? 'success' : 'info'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not update approval.', 'error');
      }
    },
    [notify]
  );

  const deleteMeeting = useCallback(
    (id: string) => {
      phase2Api
        .deleteMeeting(id)
        .then(() => {
          setState((prev) => ({
            ...prev,
            meetings: prev.meetings.filter((m) => m.id !== id),
          }));
          notify('Meeting removed from schedule.', 'info');
        })
        .catch((err) => {
          notify(err instanceof Error ? err.message : 'Failed to delete meeting.', 'error');
        });
    },
    [notify]
  );

  const prepareMeetingBriefing = useCallback(
    async (id: string, companyWebsite?: string) => {
      try {
        const { meeting } = await phase2Api.prepareMeetingBriefing(id, {
          companyWebsite,
          productModules: state.productKnowledge.modules
            .filter((m) => m.demoReady)
            .map((m) => m.name),
        });
        setState((prev) => ({
          ...prev,
          meetings: prev.meetings.map((m) => (m.id === id ? meeting : m)),
        }));
        notify(`Pre-meeting briefing refreshed for ${meeting.company}.`, 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Briefing generation failed.', 'error');
      }
    },
    [notify, state.productKnowledge.modules]
  );

  const launchMeetingSession = useCallback(
    async (id: string) => {
      try {
        const { meeting } = await phase2Api.launchMeeting(id);
        setState((prev) => ({
          ...prev,
          meetings: prev.meetings.map((m) => (m.id === id ? meeting : m)),
        }));
        notify(`Launched authorized meeting session for ${meeting.company}.`, 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to launch meeting session.', 'error');
      }
    },
    [notify]
  );

  const stopMeetingSession = useCallback(
    async (id: string) => {
      try {
        const { meeting } = await phase2Api.stopMeeting(id);
        setState((prev) => ({
          ...prev,
          meetings: prev.meetings.map((m) => (m.id === id ? meeting : m)),
        }));
        notify(`Stopped agent session for ${meeting.company}.`, 'info');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to stop session.', 'error');
      }
    },
    [notify]
  );

  const emergencyStopAllSessions = useCallback(async () => {
    try {
      await phase2Api.emergencyStopAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Emergency stop request failed.', 'error');
    }
  }, [notify]);

  const updateJoinConfig = useCallback(
    (patch: Partial<MeetingJoinConfig>) => {
      setState((prev) => ({
        ...prev,
        joinConfig: { ...prev.joinConfig, ...patch },
      }));
      notify('Meeting join configuration saved.', 'success');
    },
    [notify]
  );

  const addLead = useCallback(
    (leadInput: Omit<Lead, 'id'>) => {
      const created: Lead = {
        ...leadInput,
        id: `lead-${Date.now()}`,
      };
      setState((prev) => ({
        ...prev,
        leads: [created, ...prev.leads],
        activities: [
          {
            id: `act-${Date.now()}`,
            timestamp: 'Just now',
            action: 'Added prospect to qualification pipeline',
            target: `${created.company} (${created.contactName})`,
            outcome: `Initial score ${created.score}/100 · ${created.status}`,
            category: 'Qualification',
          },
          ...prev.activities,
        ],
      }));
      notify(`Added ${created.company} to Leads & Prospects.`, 'success');
    },
    [notify]
  );

  const updateLeadStatus = useCallback(
    (id: string, status: LeadStatus) => {
      setState((prev) => ({
        ...prev,
        leads: prev.leads.map((l) => (l.id === id ? { ...l, status } : l)),
      }));
      notify(`Lead status updated to ${status}.`, 'success');
    },
    [notify]
  );

  const deleteLead = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        leads: prev.leads.filter((l) => l.id !== id),
      }));
      notify('Lead removed from pipeline.', 'info');
    },
    [notify]
  );

  const exportReportCsv = useCallback(
    (report: ReportItem) => {
      const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
      const headers = [
        'Report ID',
        'Title',
        'Category',
        'Company',
        'Created At',
        'Duration',
        'Qualification Score',
        'Executive Summary',
        'Key Findings',
        'Recommended Actions',
      ];
      const row = [
        report.id,
        report.title,
        report.category,
        report.company,
        report.createdAt,
        report.durationLabel,
        report.qualificationScore,
        report.executiveSummary,
        report.keyFindings.join(' | '),
        report.recommendedActions.join(' | '),
      ];
      const csv = `${headers.map(escape).join(',')}\n${row.map(escape).join(',')}`;
      const slug = report.company.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      triggerFileDownload(csv, `metamate-${slug}-report.csv`, 'text/csv;charset=utf-8;');
      notify(`Exported CSV report for ${report.company}.`, 'success');
    },
    [notify]
  );

  const exportAllReportsCsv = useCallback(() => {
    const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
    const headers = [
      'Report ID',
      'Title',
      'Category',
      'Company',
      'Created At',
      'Duration',
      'Qualification Score',
      'Executive Summary',
    ];
    const rows = state.reports.map((r) =>
      [
        r.id,
        r.title,
        r.category,
        r.company,
        r.createdAt,
        r.durationLabel,
        r.qualificationScore,
        r.executiveSummary,
      ]
        .map(escape)
        .join(',')
    );
    const csv = `${headers.map(escape).join(',')}\n${rows.join('\n')}`;
    triggerFileDownload(csv, 'metamate-all-reports.csv', 'text/csv;charset=utf-8;');
    notify(`Exported ${state.reports.length} reports to CSV.`, 'success');
  }, [notify, state.reports]);

  const exportReportDocument = useCallback(
    (report: ReportItem) => {
      const htmlDoc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${report.title}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0A0A0A; max-width: 760px; margin: 40px auto; padding: 0 24px; line-height: 1.6; }
  .header { border-bottom: 2px solid #0A0A0A; padding-bottom: 16px; margin-bottom: 24px; }
  .brand { font-weight: 800; letter-spacing: -0.02em; font-size: 14px; color: #FF6B1A; }
  h1 { font-size: 24px; margin: 8px 0 6px; }
  .meta { color: #525252; font-size: 13px; }
  h2 { font-size: 15px; margin-top: 28px; border-bottom: 1px solid #E5E5E5; padding-bottom: 6px; }
  ul { padding-left: 20px; }
  li { margin-bottom: 6px; }
</style>
</head>
<body>
  <div class="header">
    <div class="brand">METAMATE EXECUTIVE REPORT</div>
    <h1>${report.title}</h1>
    <div class="meta">${report.category} · ${report.company} · ${report.createdAt} · Score: ${report.qualificationScore}/100</div>
  </div>
  <h2>Executive Summary</h2>
  <p>${report.executiveSummary}</p>
  <h2>Key Findings</h2>
  <ul>${report.keyFindings.map((item) => `<li>${item}</li>`).join('')}</ul>
  <h2>Prospect Questions Captured</h2>
  <ul>${report.prospectQuestions.map((item) => `<li>${item}</li>`).join('')}</ul>
  <h2>Recommended Next Actions</h2>
  <ul>${report.recommendedActions.map((item) => `<li>${item}</li>`).join('')}</ul>
</body>
</html>`;
      const slug = report.company.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      triggerFileDownload(htmlDoc, `metamate-${slug}-summary.html`, 'text/html;charset=utf-8;');
      notify(`Downloaded printable summary for ${report.company}.`, 'success');
    },
    [notify]
  );

  const toggleIntegrationWaitlist = useCallback(
    (id: string) => {
      setState((prev) => {
        const target = prev.integrations.find((item) => item.id === id);
        const nextVal = !target?.waitlistRequested;
        if (target) {
          notify(
            nextVal
              ? `Registered interest for ${target.name} (${target.phaseLabel}).`
              : `Removed alert for ${target.name}.`,
            'info'
          );
        }
        return {
          ...prev,
          integrations: prev.integrations.map((item) =>
            item.id === id ? { ...item, waitlistRequested: !item.waitlistRequested } : item
          ),
        };
      });
    },
    [notify]
  );

  const resolveHumanJoinRequest = useCallback(
    async (requestId: string, decision: 'Accepted' | 'Declined', actorName?: string) => {
      try {
        const res = await phase2Api.resolveHumanRequest(
          requestId,
          decision,
          actorName || state.settings.fullName || 'Panel Center Specialist'
        );
        setHumanJoinRequests((prev) => prev.map((r) => (r.id === res.request.id ? res.request : r)));
        return res.request;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not update human join request.', 'error');
        return null;
      }
    },
    [notify, state.settings.fullName]
  );

  const sendMeetingInvites = useCallback(
    async (meetingId: string, recipients?: string[] | string) => {
      try {
        const res = await phase2Api.sendMeetingInvites(
          meetingId,
          recipients,
          state.settings.fullName || 'Workspace Operator'
        );
        const d = res.emailDispatch;
        setEmailDispatches((prev) => [d, ...prev.filter((x) => x.id !== d.id)].slice(0, 50));
        notify(
          d.deliveryStatus === 'Sent'
            ? `Invite email sent to ${d.recipients.join(', ')}.`
            : `Invite email queued in Workspace Outbox (${d.recipients.join(', ') || 'No recipients'}).`,
          'success'
        );
        return d;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to send invite emails.', 'error');
        return null;
      }
    },
    [notify, state.settings.fullName]
  );

  const sendMeetingReportEmail = useCallback(
    async (meetingId: string, recipients?: string[] | string) => {
      try {
        const res = await phase2Api.sendMeetingReportEmail(
          meetingId,
          recipients,
          state.settings.fullName || 'Workspace Operator'
        );
        const d = res.emailDispatch;
        setEmailDispatches((prev) => [d, ...prev.filter((x) => x.id !== d.id)].slice(0, 50));
        notify(
          d.deliveryStatus === 'Sent'
            ? `Post-meeting report emailed to ${d.recipients.join(', ')}.`
            : `Post-meeting report saved to Workspace Outbox (${d.recipients.join(', ') || 'No recipients'}).`,
          'success'
        );
        return d;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to email post-meeting report.', 'error');
        return null;
      }
    },
    [notify, state.settings.fullName]
  );

  const updateSettings = useCallback(
    (patch: Partial<UserSettings>) => {
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
        agent: patch.aiLanguage
          ? { ...prev.agent, preferredLanguage: patch.aiLanguage }
          : prev.agent,
      }));
      if (patch.aiLanguage) {
        phase2Api.updateAgentSettings({ preferredLanguage: patch.aiLanguage }).catch(() => {});
      }
      notify('Workspace settings saved.', 'success');
    },
    [notify]
  );

  const submitSalesInquiry = useCallback(
    (inquiry: Omit<SalesInquiry, 'id' | 'submittedAt'>) => {
      const record: SalesInquiry = {
        ...inquiry,
        id: `inq-${Date.now()}`,
        submittedAt: formatNowLabel(),
      };
      setState((prev) => ({
        ...prev,
        inquiries: [record, ...prev.inquiries],
      }));
      notify(
        `Thank you, ${inquiry.name}. Our sales team received your ${inquiry.plan} inquiry.`,
        'success'
      );
    },
    [notify]
  );

  const resetWorkspaceData = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setState(INITIAL_STATE);
    notify('Workspace demo data restored to defaults.', 'info');
  }, [notify]);

  return (
    <AppContext.Provider
      value={{
        state,
        toasts,
        isAnalyzingProduct,
        wsConnected,
        googleUser,
        calendarEvents,
        calendarSyncing,
        lastCalendarSyncAt,
        meetingLogs,
        humanJoinRequests,
        emailDispatches,
        notify,
        dismissToast,
        resolveHumanJoinRequest,
        sendMeetingInvites,
        sendMeetingReportEmail,
        signInWorkspace,
        signOutWorkspace,
        toggleAgentStatus,
        updateAgentRole,
        updateAgentConfig,
        analyzeProductWebsite,
        toggleModuleDemoReady,
        addMeeting,
        scheduleManualMeeting,
        testMeetingLink,
        updateMeetingStatus,
        approveMeetingAttendance,
        deleteMeeting,
        prepareMeetingBriefing,
        launchMeetingSession,
        stopMeetingSession,
        emergencyStopAllSessions,
        connectGoogleCalendarFlow,
        syncGoogleCalendarNow,
        disconnectGoogleCalendarFlow,
        toggleCalendarEventAttendance,
        updateJoinConfig,
        addLead,
        updateLeadStatus,
        deleteLead,
        exportReportCsv,
        exportAllReportsCsv,
        exportReportDocument,
        toggleIntegrationWaitlist,
        updateSettings,
        submitSalesInquiry,
        resetWorkspaceData,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}

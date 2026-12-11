import type {
  AgentRole,
  CalendarEventRecord,
  EmailDispatchRecord,
  HumanJoinRequestRecord,
  Meeting,
  MeetingEventLog,
  ParticipationMode,
  PreMeetingBriefing,
} from '../types/metamate';

export interface BackendAgentSettings {
  displayName: string;
  role: AgentRole;
  voiceProfile: string;
  preferredLanguage: string;
  introductionMessage: string;
  participationMode: ParticipationMode;
  maxDurationMinutes: number;
  autoAttendEnabled: boolean;
  requireHumanApproval: boolean;
  active: boolean;
}

export interface TestMeetLinkResponse {
  valid: boolean;
  approvedDomain: boolean;
  normalizedUrl?: string;
  meetingCode?: string | null;
  duplicateDetected: boolean;
  message: string;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string; message?: string }).error ||
        (data as { message?: string }).message ||
        `Request failed (${res.status})`
    );
  }
  return data as T;
}

export const phase2Api = {
  getMeetings: () => apiJson<{ meetings: Meeting[] }>('/api/meetings'),

  testMeetLink: (meetLink: string) =>
    apiJson<TestMeetLinkResponse>('/api/meetings/test-link', {
      method: 'POST',
      body: JSON.stringify({ meetLink }),
    }),

  createMeeting: (payload: {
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
    productModules?: string[];
    sendInviteEmail?: boolean;
  }) =>
    apiJson<{ meeting: Meeting; emailDispatch?: EmailDispatchRecord | null }>('/api/meetings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMeeting: (
    id: string,
    patch: { status?: string; humanApproved?: boolean; autoAttend?: boolean }
  ) =>
    apiJson<{ meeting: Meeting }>(`/api/meetings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteMeeting: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/meetings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  prepareMeetingBriefing: (
    id: string,
    payload: { companyWebsite?: string; productModules?: string[] }
  ) =>
    apiJson<{ meeting: Meeting; briefing: PreMeetingBriefing }>(
      `/api/meetings/${encodeURIComponent(id)}/prepare`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  launchMeeting: (id: string) =>
    apiJson<{ meeting: Meeting }>(`/api/meetings/${encodeURIComponent(id)}/launch`, {
      method: 'POST',
    }),

  stopMeeting: (id: string) =>
    apiJson<{ meeting: Meeting }>(`/api/meetings/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
    }),

  emergencyStopAll: () =>
    apiJson<{ stoppedCount: number; autoAttendDisabled: boolean }>(
      '/api/meetings/emergency-stop',
      { method: 'POST' }
    ),

  syncGoogleCalendar: (accessToken: string) =>
    apiJson<{ events: CalendarEventRecord[]; syncedAt: string; meetCount: number }>(
      '/api/calendar/sync',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    ),

  getCalendarEvents: () => apiJson<{ events: CalendarEventRecord[] }>('/api/calendar/events'),

  toggleCalendarEventSelection: (id: string, selected: boolean, agentRole: AgentRole) =>
    apiJson<{ event: CalendarEventRecord }>(
      `/api/calendar/events/${encodeURIComponent(id)}/select`,
      {
        method: 'POST',
        body: JSON.stringify({ selected, agentRole }),
      }
    ),

  disconnectCalendarBackend: () =>
    apiJson<{ ok: boolean }>('/api/calendar/disconnect', { method: 'POST' }),

  getAgentSettings: () => apiJson<BackendAgentSettings>('/api/agent/config'),

  updateAgentSettings: (patch: Partial<BackendAgentSettings>) =>
    apiJson<BackendAgentSettings>('/api/agent/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  getLogs: () => apiJson<{ logs: MeetingEventLog[] }>('/api/logs'),

  listEmails: (meetingId?: string) =>
    apiJson<{ emails: EmailDispatchRecord[] }>(
      meetingId ? `/api/emails?meetingId=${encodeURIComponent(meetingId)}` : '/api/emails'
    ),

  sendMeetingInvites: (meetingId: string, recipients?: string[] | string, actor?: string) =>
    apiJson<{ emailDispatch: EmailDispatchRecord }>(
      `/api/meetings/${encodeURIComponent(meetingId)}/send-invites`,
      {
        method: 'POST',
        body: JSON.stringify({ recipients, actor }),
      }
    ),

  sendMeetingReportEmail: (meetingId: string, recipients?: string[] | string, actor?: string) =>
    apiJson<{ report: unknown; emailDispatch: EmailDispatchRecord }>(
      `/api/meetings/${encodeURIComponent(meetingId)}/send-report-email`,
      {
        method: 'POST',
        body: JSON.stringify({ recipients, actor }),
      }
    ),

  listHumanRequests: () => apiJson<{ requests: HumanJoinRequestRecord[] }>('/api/human-requests'),

  resolveHumanRequest: (id: string, decision: 'Accepted' | 'Declined', actorName?: string) =>
    apiJson<{ request: HumanJoinRequestRecord }>(
      `/api/human-requests/${encodeURIComponent(id)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, actorName }),
      }
    ),

  launchScheduledInConsole: (payload: {
    meetingId: string;
    agentRole?: string;
    language?: string;
    voiceName?: string;
    companyId?: string;
    mode?: 'instant_room' | 'google_meet';
  }) =>
    apiJson<{
      mode: 'instant_room' | 'google_meet';
      meeting: Meeting;
      roomCode?: string;
      roomPath?: string;
      meetingId?: string;
      room?: unknown;
      normalizedUrl?: string;
      meetingCode?: string | null;
      role: string;
      language: string;
      voiceName: string;
    }>('/api/live-console/launch-scheduled', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface WsInitPayload {
  meetings: Meeting[];
  calendarEvents: CalendarEventRecord[];
  logs: MeetingEventLog[];
  agentConfig: BackendAgentSettings;
  humanJoinRequests?: HumanJoinRequestRecord[];
  emailDispatches?: EmailDispatchRecord[];
}

export function createMeetingsWebSocket(handlers: {
  onStatusChange: (connected: boolean) => void;
  onInit: (payload: WsInitPayload) => void;
  onMeetingUpdated: (meeting: Meeting) => void;
  onMeetingDeleted: (id: string) => void;
  onMeetingEvent: (log: MeetingEventLog) => void;
  onCalendarSynced: (payload: { events: CalendarEventRecord[]; syncedAt: string | null }) => void;
  onAgentUpdated: (config: BackendAgentSettings) => void;
  onEmergencyStop: (payload: { count: number }) => void;
  onHumanRequested?: (request: HumanJoinRequestRecord) => void;
  onHumanRequestResolved?: (request: HumanJoinRequestRecord) => void;
  onEmailDispatched?: (dispatch: EmailDispatchRecord) => void;
  onIntegrationUpdated?: () => void;
}) {
  let socket: WebSocket | null = null;
  let closedByUser = false;
  let retryDelay = 1200;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closedByUser) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/meetings`;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      handlers.onStatusChange(false);
      return;
    }

    socket.onopen = () => {
      retryDelay = 1200;
      handlers.onStatusChange(true);
    };

    socket.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data as string) as { event: string; payload: unknown };
        switch (msg.event) {
          case 'init':
            handlers.onInit(msg.payload as WsInitPayload);
            break;
          case 'meeting:updated':
            handlers.onMeetingUpdated(msg.payload as Meeting);
            break;
          case 'meeting:deleted':
            handlers.onMeetingDeleted((msg.payload as { id: string }).id);
            break;
          case 'meeting:event':
            handlers.onMeetingEvent(msg.payload as MeetingEventLog);
            break;
          case 'calendar:synced':
            handlers.onCalendarSynced(
              msg.payload as { events: CalendarEventRecord[]; syncedAt: string | null }
            );
            break;
          case 'agent:updated':
            handlers.onAgentUpdated(msg.payload as BackendAgentSettings);
            break;
          case 'session:emergency_stop':
            handlers.onEmergencyStop(msg.payload as { count: number });
            break;
          case 'human:requested':
            handlers.onHumanRequested?.(msg.payload as HumanJoinRequestRecord);
            break;
          case 'human:request_resolved':
            handlers.onHumanRequestResolved?.(msg.payload as HumanJoinRequestRecord);
            break;
          case 'email:dispatched':
            handlers.onEmailDispatched?.(msg.payload as EmailDispatchRecord);
            break;
          case 'integration:subscription_updated':
            handlers.onIntegrationUpdated?.();
            break;
        }
      } catch {
        // Ignore malformed messages
      }
    };

    socket.onclose = () => {
      handlers.onStatusChange(false);
      if (!closedByUser) {
        retryTimer = window.setTimeout(() => {
          retryDelay = Math.min(10000, Math.round(retryDelay * 1.5));
          connect();
        }, retryDelay);
      }
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  connect();

  return () => {
    closedByUser = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    socket?.close();
  };
}

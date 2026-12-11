import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Calendar,
  Link2,
  Trash2,
  Copy,
  Check,
  RefreshCw,
  AlertOctagon,
  List,
  CalendarDays,
  Play,
  Square,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  LogOut,
  Loader2,
  ExternalLink,
  Video,
  Mail,
  Radio,
  Globe,
  Send,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { MeetingCalendarView } from '../../components/meetings/MeetingCalendarView';
import { PreMeetingBriefingPanel } from '../../components/meetings/PreMeetingBriefingPanel';
import type { TestMeetLinkResponse } from '../../services/phase2Api';
import { SPEECH_LANGUAGES, type AgentRole, type Meeting } from '../../types/metamate';

type DashboardFilter =
  | 'All'
  | 'Today'
  | 'Upcoming'
  | 'In Progress'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

const TIME_ZONES = [
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Singapore',
  'UTC',
];

export function MeetingsPage() {
  const {
    state,
    wsConnected,
    googleUser,
    calendarEvents,
    calendarSyncing,
    lastCalendarSyncAt,
    meetingLogs,
    emailDispatches,
    scheduleManualMeeting,
    testMeetingLink,
    updateMeetingStatus,
    deleteMeeting,
    launchMeetingSession,
    stopMeetingSession,
    emergencyStopAllSessions,
    connectGoogleCalendarFlow,
    syncGoogleCalendarNow,
    disconnectGoogleCalendarFlow,
    toggleCalendarEventAttendance,
    sendMeetingInvites,
    sendMeetingReportEmail,
    notify,
  } = useApp();

  // Manual Meeting Form State (All required Phase 2 + Scheduling Email + Multi-Language fields)
  const [meetingMode, setMeetingMode] = useState<'instant_room' | 'google_meet'>('instant_room');
  const [title, setTitle] = useState('');
  const [meetLink, setMeetLink] = useState('');
  const [meetingDate, setMeetingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('14:00');
  const [timeZone, setTimeZone] = useState(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return TIME_ZONES.includes(detected) ? detected : 'America/Los_Angeles';
  });
  const [company, setCompany] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [contactName, setContactName] = useState('');
  const [attendeeEmails, setAttendeeEmails] = useState('');
  const [language, setLanguage] = useState(
    () => state.agent.preferredLanguage || state.settings.aiLanguage || 'English (US)'
  );
  const [purpose, setPurpose] = useState('');
  const [agentRole, setAgentRole] = useState<AgentRole>(state.agent.role);
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [testingLink, setTestingLink] = useState(false);
  const [linkTestResult, setLinkTestResult] = useState<TestMeetLinkResponse | null>(null);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);

  // Dashboard View & Filter State
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [activeFilter, setActiveFilter] = useState<DashboardFilter>('All');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(
    state.meetings[0]?.id ?? null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Confirmation dialogs for destructive actions
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [confirmEmergencyOpen, setConfirmEmergencyOpen] = useState(false);
  const [meetingToCancel, setMeetingToCancel] = useState<Meeting | null>(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const navigate = useNavigate();

  const handleStartInstantRoom = async () => {
    setCreatingRoom(true);
    try {
      const res = await fetch('/api/meet-rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meetingName: 'Live Product Demonstration',
          agentRole: state.agent.role,
          voiceName: 'Kore',
          language: state.agent.preferredLanguage || state.settings.aiLanguage || 'English (US)',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.roomPath) {
        throw new Error(data.error || 'Unable to start instant meeting room.');
      }
      navigate(data.roomPath);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start instant meeting room.', 'error');
    } finally {
      setCreatingRoom(false);
    }
  };

  const activeSessions = state.meetings.filter((m) => m.status === 'In Progress');

  const filteredMeetings = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const nowMs = Date.now();
    return state.meetings.filter((m) => {
      switch (activeFilter) {
        case 'Today':
          return m.dateTime.slice(0, 10) === todayStr;
        case 'Upcoming': {
          const ts = Date.parse(m.dateTime);
          return m.status === 'Scheduled' && (Number.isNaN(ts) || ts >= nowMs - 60 * 60 * 1000);
        }
        case 'In Progress':
          return m.status === 'In Progress';
        case 'Completed':
          return m.status === 'Completed';
        case 'Failed':
          return m.status === 'Failed';
        case 'Cancelled':
          return m.status === 'Cancelled';
        default:
          return true;
      }
    });
  }, [activeFilter, state.meetings]);

  const selectedMeeting =
    state.meetings.find((m) => m.id === selectedMeetingId) ?? filteredMeetings[0] ?? null;

  const handleTestMeetingLink = async () => {
    setTestingLink(true);
    setLinkTestResult(null);
    setErrors((prev) => ({ ...prev, meetLink: '' }));
    try {
      const res = await testMeetingLink(meetLink);
      setLinkTestResult(res);
      if (res.normalizedUrl) {
        setMeetLink(res.normalizedUrl);
      }
      notify(res.message, res.duplicateDetected ? 'info' : 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid Google Meet link.';
      setLinkTestResult({
        valid: false,
        approvedDomain: false,
        duplicateDetected: false,
        message: msg,
      });
      setErrors((prev) => ({ ...prev, meetLink: msg }));
    } finally {
      setTestingLink(false);
    }
  };

  const handleScheduleAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!title.trim()) nextErrors.title = 'Enter a meeting name.';
    if (!company.trim()) nextErrors.company = 'Enter prospect or company name.';
    if (!meetingDate) nextErrors.meetingDate = 'Select a meeting date.';
    if (!startTime) nextErrors.startTime = 'Select a start time.';
    if (!purpose.trim()) nextErrors.purpose = 'Enter the meeting purpose.';
    if (
      meetingMode === 'google_meet' &&
      !/^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[a-zA-Z0-9_-]+)$/i.test(
        meetLink.trim()
      )
    ) {
      nextErrors.meetLink =
        'Enter an approved Google Meet link (https://meet.google.com/xxx-xxxx-xxx).';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const parsedAttendees = attendeeEmails
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setSubmitting(true);
    try {
      const created = await scheduleManualMeeting({
        title: title.trim(),
        company: company.trim(),
        companyWebsite: companyWebsite.trim(),
        contactName: contactName.trim(),
        contactEmail: parsedAttendees[0] || '',
        attendees: parsedAttendees,
        meetLink: meetingMode === 'google_meet' ? meetLink.trim() : '',
        meetingMode,
        dateTime: `${meetingDate}T${startTime}`,
        timeZone,
        durationMinutes,
        purpose: purpose.trim(),
        agentRole,
        language,
        focusModule: state.productKnowledge.modules[0]?.name || 'Automated Revenue Routing',
        sendInviteEmail: true,
      });
      setSelectedMeetingId(created.id);
      setTitle('');
      setMeetLink('');
      setCompany('');
      setCompanyWebsite('');
      setContactName('');
      setAttendeeEmails('');
      setPurpose('');
      setLinkTestResult(null);
      setErrors({});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to schedule meeting.';
      setErrors((prev) => ({ ...prev, form: msg }));
      notify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetManualForm = () => {
    setTitle('');
    setMeetLink('');
    setCompany('');
    setCompanyWebsite('');
    setContactName('');
    setAttendeeEmails('');
    setPurpose('');
    setErrors({});
    setLinkTestResult(null);
    notify('Manual meeting form cleared.', 'info');
  };

  const handleCopy = (id: string, url: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setCopiedId(id);
    notify('Google Meet link copied.', 'info');
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="space-y-8">
      {/* Page Header & Emergency Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">
            Meeting Integration &amp; Autonomous Attendance
          </h2>
          <p className="text-sm text-neutral-600 mt-1">
            Connect Google Calendar or add Google Meet links, inspect pre-meeting briefings, and
            control live agent attendance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs text-neutral-600 flex items-center gap-2 whitespace-nowrap">
            <span
              className={`w-2 h-2 rounded-full ${
                wsConnected ? 'bg-green-600' : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
            <span>{wsConnected ? 'Live Scheduler Connected' : 'Reconnecting WebSocket...'}</span>
            {activeSessions.length > 0 && (
              <>
                <span className="text-neutral-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-semibold text-[#FF6B1A] font-mono tabular-nums">
                  {activeSessions.length} Active
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={creatingRoom}
            onClick={handleStartInstantRoom}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            {creatingRoom ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Video className="w-3.5 h-3.5" />
            )}
            <span>Start Instant AI Room</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmEmergencyOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-600 hover:text-white hover:border-red-600 rounded-lg transition-colors whitespace-nowrap"
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            <span>Emergency Stop All</span>
          </button>
        </div>
      </div>

      {/* SECTION 1: GOOGLE CALENDAR OAUTH INTEGRATION + MANUAL MEETING LINK */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Google Calendar Integration Card */}
        <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-base font-bold text-[#0A0A0A]">Google Calendar Sync</h3>
              </div>
              <p className="text-xs text-neutral-500 mt-1">
                Read-only calendar access to detect upcoming Google Meet links.
              </p>
            </div>
            <span className="text-xs font-semibold text-green-700 whitespace-nowrap">
              {googleUser ? 'Connected' : 'Ready'}
            </span>
          </div>

          {!googleUser ? (
            <div className="space-y-4">
              <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs text-neutral-600 leading-relaxed">
                Connect your Google account with read-only Calendar permission. MetaMate retrieves
                upcoming events, detects <span className="font-mono">meet.google.com</span> links,
                and lets you choose exactly which meetings the AI agent may attend.
              </div>
              <GoogleSignInButton
                onClick={connectGoogleCalendarFlow}
                loading={calendarSyncing}
                label="Connect Google Calendar"
                className="w-full"
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#0A0A0A] truncate">
                    {googleUser.displayName || 'Authorized Google Account'}
                  </p>
                  <p className="text-[11px] font-mono text-neutral-500 truncate">
                    {googleUser.email}
                  </p>
                  {lastCalendarSyncAt && (
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      Last synced: {new Date(lastCalendarSyncAt).toLocaleTimeString()} · Auto-sync
                      every 5m
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={calendarSyncing}
                    onClick={syncGoogleCalendarNow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-md transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${calendarSyncing ? 'animate-spin' : ''}`} />
                    <span>Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnectOpen(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-neutral-600 hover:text-red-700 border border-neutral-200 hover:border-red-300 rounded-md transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>

              {/* Synced Google Calendar Events Selection List */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-[#0A0A0A]">
                    Upcoming Calendar Events ({calendarEvents.length})
                  </h4>
                  <span className="text-[11px] text-neutral-500">
                    Select events for MetaMate attendance
                  </span>
                </div>

                {calendarEvents.length === 0 ? (
                  <div className="p-5 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-center text-xs text-neutral-500">
                    No upcoming events found in the next 30 days on your primary Google Calendar.
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg max-h-80 overflow-y-auto">
                    {calendarEvents.map((ev) => (
                      <div key={ev.id} className="p-3.5 bg-white hover:bg-[#FAFAFA] transition-colors">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#0A0A0A] truncate">{ev.title}</p>
                            <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
                              Organizer: {ev.organizer} · {ev.attendees.length} attendee(s)
                            </p>
                            <p className="text-[11px] font-mono text-neutral-500 tabular-nums mt-0.5">
                              {ev.startTime.slice(0, 16).replace('T', ' ')} ({ev.timeZone})
                            </p>
                            {ev.meetLink ? (
                              <p className="text-[11px] font-mono text-[#FF6B1A] truncate mt-1">
                                {ev.meetLink}
                              </p>
                            ) : (
                              <p className="text-[11px] text-neutral-400 mt-1">
                                No Google Meet link detected
                              </p>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={!ev.meetLink}
                            onClick={() =>
                              toggleCalendarEventAttendance(ev.id, !ev.selectedForAttendance)
                            }
                            className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                              ev.selectedForAttendance
                                ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                                : 'bg-white text-[#0A0A0A] border-neutral-300 hover:border-[#0A0A0A]'
                            }`}
                          >
                            {ev.selectedForAttendance ? 'Selected' : 'Attend'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Manual Meeting & Auto-Invite Scheduler Form */}
        <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-base font-bold text-[#0A0A0A]">
                Schedule Meeting &amp; Auto-Send Invites
              </h3>
            </div>
            <div className="inline-flex items-center p-0.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMeetingMode('instant_room');
                  setErrors((p) => ({ ...p, meetLink: '' }));
                }}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  meetingMode === 'instant_room'
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                MetaMate Instant Room
              </button>
              <button
                type="button"
                onClick={() => setMeetingMode('google_meet')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  meetingMode === 'google_meet'
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                Google Meet URL
              </button>
            </div>
          </div>
          <p className="text-xs text-neutral-500 mb-5">
            {meetingMode === 'instant_room'
              ? 'Creates a shareable MetaMate Live Room automatically, emails calendar invites to attendees, and syncs directly with the Live Meeting Console.'
              : 'Validate any Google Meet URL, auto-email meeting invites to attendees, and queue MetaMate for autonomous attendance.'}
          </p>

          <form onSubmit={handleScheduleAgent} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Meeting Name
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setErrors((p) => ({ ...p, title: '' }));
                  }}
                  placeholder="Enterprise Platform Walkthrough"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
                {errors.title && <p className="text-xs text-red-600 mt-1">{errors.title}</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Prospect / Company Name
                </label>
                <input
                  type="text"
                  value={company}
                  onChange={(e) => {
                    setCompany(e.target.value);
                    setErrors((p) => ({ ...p, company: '' }));
                  }}
                  placeholder="Stratos Analytics"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
                {errors.company && <p className="text-xs text-red-600 mt-1">{errors.company}</p>}
              </div>
            </div>

            {meetingMode === 'google_meet' ? (
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Google Meet URL
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="url"
                    value={meetLink}
                    onChange={(e) => {
                      setMeetLink(e.target.value);
                      setLinkTestResult(null);
                      setErrors((p) => ({ ...p, meetLink: '' }));
                    }}
                    placeholder="https://meet.google.com/abc-defg-hij"
                    className="flex-1 px-3.5 py-2.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={testingLink}
                    onClick={handleTestMeetingLink}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {testingLink ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span>Test Meeting Link</span>
                  </button>
                </div>
                {errors.meetLink && <p className="text-xs text-red-600 mt-1">{errors.meetLink}</p>}
                {linkTestResult && (
                  <div
                    className={`mt-2 p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                      linkTestResult.valid && !linkTestResult.duplicateDetected
                        ? 'bg-[#FAFAFA] border-green-700/30 text-green-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {linkTestResult.valid && !linkTestResult.duplicateDetected ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-green-700" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    )}
                    <span>{linkTestResult.message}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs text-neutral-600 flex items-center justify-between gap-3">
                <span>
                  A dedicated <span className="font-mono text-[#0A0A0A] font-semibold">/meet/mm-xxxx-xxxx</span> room link will be auto-generated and included in all email invites.
                </span>
                <Video className="w-4 h-4 text-[#FF6B1A] shrink-0" />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Primary Contact Name (Optional)
                </label>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Priya Nair"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Attendee Emails (Auto-Sent Invites &amp; Reports)
                </label>
                <input
                  type="text"
                  value={attendeeEmails}
                  onChange={(e) => setAttendeeEmails(e.target.value)}
                  placeholder="priya@stratos.io, ops@stratos.io"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Meeting Date
                </label>
                <input
                  type="date"
                  value={meetingDate}
                  onChange={(e) => setMeetingDate(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
                {errors.meetingDate && (
                  <p className="text-xs text-red-600 mt-1">{errors.meetingDate}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Start Time
                </label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
                {errors.startTime && (
                  <p className="text-xs text-red-600 mt-1">{errors.startTime}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Time Zone
                </label>
                <select
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                >
                  {TIME_ZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Agent Role
                </label>
                <select
                  value={agentRole}
                  onChange={(e) => setAgentRole(e.target.value as AgentRole)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                >
                  <option value="Sales Manager">Sales Manager</option>
                  <option value="Product Specialist">Product Specialist</option>
                  <option value="Operations Manager">Operations Manager</option>
                  <option value="Customer Success Representative">
                    Customer Success Representative
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Spoken Language
                </label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                >
                  {SPEECH_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Duration
                </label>
                <select
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                >
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                  <option value={60}>60 minutes</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Prospect Website (Optional)
                </label>
                <input
                  type="url"
                  value={companyWebsite}
                  onChange={(e) => setCompanyWebsite(e.target.value)}
                  placeholder="https://stratos.io"
                  className="w-full px-3 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                Meeting Purpose
              </label>
              <input
                type="text"
                value={purpose}
                onChange={(e) => {
                  setPurpose(e.target.value);
                  setErrors((p) => ({ ...p, purpose: '' }));
                }}
                placeholder="Walk through automated revenue routing and answer enterprise security questions"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
              />
              {errors.purpose && <p className="text-xs text-red-600 mt-1">{errors.purpose}</p>}
            </div>

            {errors.form && <p className="text-xs text-red-600">{errors.form}</p>}

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-60 rounded-lg transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Schedule &amp; Send Invites</span>
              </button>
              <button
                type="button"
                onClick={handleResetManualForm}
                className="px-4 py-2.5 text-sm font-medium text-neutral-700 border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors"
              >
                Cancel Meeting Draft
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* SECTION 2: MEETING MANAGEMENT DASHBOARD (LIST & CALENDAR VIEWS + BRIEFING PANEL) */}
      <div className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          {/* Status Filters */}
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-neutral-200 rounded-lg overflow-x-auto max-w-full">
            {(
              ['All', 'Today', 'Upcoming', 'In Progress', 'Completed', 'Failed', 'Cancelled'] as const
            ).map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => setActiveFilter(filter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeFilter === filter
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                {filter}
              </button>
            ))}
          </div>

          {/* List vs Calendar Switcher */}
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-neutral-200 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-neutral-600 hover:text-[#0A0A0A]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List View</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-neutral-600 hover:text-[#0A0A0A]'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Calendar View</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Meetings List or Calendar Grid */}
          <div className="xl:col-span-7">
            {viewMode === 'calendar' ? (
              <MeetingCalendarView
                meetings={filteredMeetings}
                selectedMeetingId={selectedMeeting?.id ?? null}
                onSelectMeeting={(m) => setSelectedMeetingId(m.id)}
              />
            ) : (
              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                {filteredMeetings.length === 0 ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-semibold text-[#0A0A0A]">
                      No meetings in &ldquo;{activeFilter}&rdquo;
                    </p>
                    <p className="text-xs text-neutral-500 mt-1">
                      Sync Google Calendar or schedule a manual Google Meet link above.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-neutral-200 bg-[#FAFAFA] text-xs font-semibold text-neutral-500">
                          <th className="py-3 px-5">Meeting &amp; Prospect</th>
                          <th className="py-3 px-3">Join Time</th>
                          <th className="py-3 px-3">Connection</th>
                          <th className="py-3 px-5 text-right">Controls</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 text-sm">
                        {filteredMeetings.map((mtg) => {
                          const isSelected = selectedMeeting?.id === mtg.id;
                          return (
                            <tr
                              key={mtg.id}
                              onClick={() => setSelectedMeetingId(mtg.id)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-[#FFF4ED]' : 'hover:bg-[#FAFAFA]'
                              }`}
                            >
                              <td className="py-4 px-5">
                                <p className="font-semibold text-[#0A0A0A] leading-snug">
                                  {mtg.title}
                                </p>
                                <p className="text-xs text-neutral-600 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                                  <span>
                                    {mtg.company} · {mtg.agentRole} · {mtg.durationMinutes}m
                                  </span>
                                  {mtg.language && (
                                    <span className="inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 bg-[#FAFAFA] border border-neutral-200 rounded text-[#0A0A0A]">
                                      <Globe className="w-2.5 h-2.5 text-[#FF6B1A]" />
                                      <span>{mtg.language}</span>
                                    </span>
                                  )}
                                </p>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopy(mtg.id, mtg.meetLink);
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-500 hover:text-[#0A0A0A] mt-1"
                                >
                                  {copiedId === mtg.id ? (
                                    <Check className="w-3 h-3 text-green-700" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span className="max-w-[190px] truncate">{mtg.meetLink}</span>
                                </button>
                              </td>

                              <td className="py-4 px-3 font-mono text-xs text-neutral-600 tabular-nums whitespace-nowrap">
                                <div>{mtg.dateTime.replace('T', ' ')}</div>
                                <div className="text-[11px] text-neutral-400">
                                  {mtg.timeZone || 'UTC'}
                                </div>
                              </td>

                              <td className="py-4 px-3 whitespace-nowrap">
                                <div
                                  className={`text-xs font-semibold ${
                                    mtg.status === 'In Progress'
                                      ? 'text-[#FF6B1A]'
                                      : mtg.status === 'Completed'
                                      ? 'text-green-700'
                                      : mtg.status === 'Failed'
                                      ? 'text-red-700'
                                      : mtg.status === 'Cancelled'
                                      ? 'text-neutral-400'
                                      : 'text-[#0A0A0A]'
                                  }`}
                                >
                                  {mtg.status}
                                </div>
                                <div className="text-[11px] font-mono text-neutral-500 mt-0.5">
                                  {mtg.connectionStatus || 'Idle'}
                                </div>
                              </td>

                              <td
                                className="py-4 px-5 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                  {mtg.status !== 'Cancelled' && mtg.status !== 'Completed' && (
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/dashboard/live-console?meetingId=${encodeURIComponent(mtg.id)}`)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-md transition-colors"
                                      title="Open directly in Live Meeting Console"
                                    >
                                      <Radio className="w-3 h-3 text-[#FF6B1A]" />
                                      <span>Console</span>
                                    </button>
                                  )}

                                  {mtg.meetLink.startsWith('/meet/') && mtg.status !== 'Cancelled' && (
                                    <Link
                                      to={mtg.meetLink}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-md transition-colors"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      <span>Open</span>
                                    </Link>
                                  )}
                                  {mtg.status === 'In Progress' ? (
                                    <button
                                      type="button"
                                      onClick={() => stopMeetingSession(mtg.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors"
                                    >
                                      <Square className="w-3 h-3" />
                                      <span>Stop</span>
                                    </button>
                                  ) : mtg.status === 'Scheduled' && !mtg.meetLink.startsWith('/meet/') ? (
                                    <button
                                      type="button"
                                      onClick={() => launchMeetingSession(mtg.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-md transition-colors"
                                    >
                                      <Play className="w-3 h-3" />
                                      <span>Join</span>
                                    </button>
                                  ) : null}

                                  {mtg.status === 'Completed' ? (
                                    <button
                                      type="button"
                                      disabled={sendingEmailId === mtg.id}
                                      onClick={async () => {
                                        setSendingEmailId(mtg.id);
                                        await sendMeetingReportEmail(mtg.id);
                                        setSendingEmailId(null);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-neutral-300 bg-white hover:border-[#0A0A0A] text-[#0A0A0A] rounded-md transition-colors disabled:opacity-50"
                                      title="Send post-meeting report email to attendees"
                                    >
                                      <Send className="w-3 h-3 text-[#FF6B1A]" />
                                      <span>Email Report</span>
                                    </button>
                                  ) : (
                                    mtg.status !== 'Cancelled' && (
                                      <button
                                        type="button"
                                        disabled={sendingEmailId === mtg.id}
                                        onClick={async () => {
                                          setSendingEmailId(mtg.id);
                                          await sendMeetingInvites(mtg.id);
                                          setSendingEmailId(null);
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-neutral-300 bg-white hover:border-[#0A0A0A] text-[#0A0A0A] rounded-md transition-colors disabled:opacity-50"
                                        title="Send calendar invite email to attendees"
                                      >
                                        <Mail className="w-3 h-3 text-[#FF6B1A]" />
                                        <span>Invite</span>
                                      </button>
                                    )
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => deleteMeeting(mtg.id)}
                                    aria-label={`Delete ${mtg.title}`}
                                    className="p-1.5 text-neutral-400 hover:text-red-600 rounded-md transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Pre-Meeting Preparation Briefing Panel */}
          <div className="xl:col-span-5">
            <PreMeetingBriefingPanel
              meeting={selectedMeeting}
              onRequestCancel={(m) => setMeetingToCancel(m)}
            />
          </div>
        </div>
      </div>

      {/* SECTION 3: LIVE MEETING EVENT AUDIT LOG */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A]">
              Meeting Connection &amp; Session Event Log
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Server-recorded start, waiting room, admission, sync, and termination events stored in
              SQLite
            </p>
          </div>
          <span className="text-xs font-mono text-neutral-500 tabular-nums">
            {meetingLogs.length} events
          </span>
        </div>

        {meetingLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Session and calendar events will stream here in real time.
          </div>
        ) : (
          <div className="divide-y divide-neutral-200 max-h-72 overflow-y-auto">
            {meetingLogs.slice(0, 20).map((evt) => (
              <div
                key={evt.id}
                className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-[#FAFAFA]"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`font-mono font-semibold shrink-0 ${
                      evt.severity === 'error'
                        ? 'text-red-700'
                        : evt.severity === 'warning'
                        ? 'text-amber-700'
                        : evt.severity === 'success'
                        ? 'text-green-700'
                        : 'text-neutral-600'
                    }`}
                  >
                    {evt.eventType}
                  </span>
                  <span className="text-neutral-300 hidden sm:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[#0A0A0A]">{evt.message}</span>
                </div>
                <span className="font-mono text-[11px] text-neutral-400 tabular-nums whitespace-nowrap shrink-0">
                  {new Date(evt.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 4: AUTOMATED SCHEDULING INVITES & REPORT EMAIL DISPATCHES */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#FF6B1A]" />
            <div>
              <h3 className="text-base font-bold text-[#0A0A0A]">Automated Email Dispatches</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Automatic scheduling invites and post-meeting reports sent to respective participants
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-neutral-500 tabular-nums">
            {emailDispatches.length} dispatches
          </span>
        </div>

        {emailDispatches.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Schedule a meeting with attendee emails or end a live call to inspect automated email delivery receipts here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-[#FAFAFA] text-[11px] font-mono uppercase text-neutral-500">
                  <th className="py-2.5 px-5">Type</th>
                  <th className="py-2.5 px-3">Subject</th>
                  <th className="py-2.5 px-3">Recipients</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-xs">
                {emailDispatches.slice(0, 15).map((d) => (
                  <tr key={d.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3 px-5 font-mono font-semibold text-[#0A0A0A] whitespace-nowrap">
                      {d.emailType === 'meeting_report'
                        ? 'Post-Call Report'
                        : d.emailType === 'human_alert'
                          ? 'Human Alert'
                          : 'Meeting Invite'}
                    </td>
                    <td className="py-3 px-3 text-[#0A0A0A] max-w-[280px] truncate" title={d.subject}>
                      {d.subject}
                    </td>
                    <td className="py-3 px-3 font-mono text-neutral-600 max-w-[240px] truncate">
                      {d.recipients.join(', ')}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          d.deliveryStatus === 'Sent'
                            ? 'text-green-700'
                            : d.deliveryStatus === 'Failed'
                              ? 'text-red-700'
                              : 'text-[#FF6B1A]'
                        }`}
                        title={d.errorMessage || d.transportMode}
                      >
                        {d.deliveryStatus}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right font-mono text-[11px] text-neutral-400 tabular-nums whitespace-nowrap">
                      {new Date(d.createdAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={confirmDisconnectOpen}
        title="Disconnect Google Calendar?"
        description="This revokes your active Google Calendar session in MetaMate and clears the synced calendar event cache. Manually scheduled meetings will remain intact."
        confirmLabel="Disconnect Calendar"
        destructive
        onCancel={() => setConfirmDisconnectOpen(false)}
        onConfirm={async () => {
          setConfirmDisconnectOpen(false);
          await disconnectGoogleCalendarFlow();
        }}
      />

      <ConfirmDialog
        open={confirmEmergencyOpen}
        title="Trigger Emergency Disconnect?"
        description="This immediately terminates all active AI meeting sessions and disables automatic meeting attendance until you re-enable it."
        confirmLabel="Emergency Stop All"
        destructive
        onCancel={() => setConfirmEmergencyOpen(false)}
        onConfirm={async () => {
          setConfirmEmergencyOpen(false);
          await emergencyStopAllSessions();
        }}
      />

      <ConfirmDialog
        open={Boolean(meetingToCancel)}
        title={`Cancel "${meetingToCancel?.title ?? ''}"?`}
        description="MetaMate will be removed from automatic attendance for this scheduled meeting. This updates your local MetaMate schedule and does not delete the Google Calendar event."
        confirmLabel="Cancel Meeting"
        destructive
        onCancel={() => setMeetingToCancel(null)}
        onConfirm={() => {
          if (meetingToCancel) {
            updateMeetingStatus(meetingToCancel.id, 'Cancelled');
          }
          setMeetingToCancel(null);
        }}
      />
    </div>
  );
}

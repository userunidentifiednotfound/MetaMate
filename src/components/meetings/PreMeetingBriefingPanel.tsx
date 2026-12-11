import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ExternalLink,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';
import type { Meeting } from '../../types/metamate';
import { useApp } from '../../context/AppContext';

interface PreMeetingBriefingPanelProps {
  meeting: Meeting | null;
  onRequestCancel: (meeting: Meeting) => void;
}

export function PreMeetingBriefingPanel({
  meeting,
  onRequestCancel,
}: PreMeetingBriefingPanelProps) {
  const {
    state,
    prepareMeetingBriefing,
    launchMeetingSession,
    stopMeetingSession,
    approveMeetingAttendance,
  } = useApp();

  const [websiteInput, setWebsiteInput] = useState(meeting?.companyWebsite || '');
  const [preparing, setPreparing] = useState(false);
  const [launching, setLaunching] = useState(false);

  useEffect(() => {
    setWebsiteInput(meeting?.companyWebsite || '');
  }, [meeting?.id, meeting?.companyWebsite]);

  if (!meeting) {
    return (
      <div className="bg-white border border-neutral-200 rounded-xl p-6 text-center">
        <p className="text-sm font-semibold text-[#0A0A0A]">Pre-Meeting Preparation Panel</p>
        <p className="text-xs text-neutral-500 mt-1">
          Select any scheduled or active meeting to inspect its pre-meeting briefing, website
          context, discussion points, and session controls.
        </p>
      </div>
    );
  }

  const handleRefreshBriefing = async () => {
    setPreparing(true);
    await prepareMeetingBriefing(meeting.id, websiteInput);
    setPreparing(false);
  };

  const handleLaunch = async () => {
    setLaunching(true);
    await launchMeetingSession(meeting.id);
    setLaunching(false);
  };

  const briefing = meeting.briefing;
  const relevantModules = Array.isArray(briefing?.relevantModules) ? briefing.relevantModules : [];
  const discussionPoints = Array.isArray(briefing?.suggestedDiscussionPoints)
    ? briefing.suggestedDiscussionPoints
    : [];
  const hasBriefing = Boolean(
    briefing &&
      (briefing.websiteSummary ||
        briefing.meetingPurpose ||
        relevantModules.length > 0 ||
        discussionPoints.length > 0)
  );
  const isInstantRoom = meeting.meetLink.startsWith('/meet/');
  const isInProgress = meeting.status === 'In Progress';
  const isCancelled = meeting.status === 'Cancelled';
  const needsApproval = state.agent.requireHumanApproval && !meeting.humanApproved;
  const sourceLabel =
    meeting.source === 'google_calendar'
      ? 'Google Calendar'
      : meeting.source === 'live_room'
        ? 'Instant Live Room'
        : meeting.source === 'live_console'
          ? 'Live Console'
          : 'Manual Link';

  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
      {/* Header */}
      <div className="pb-4 border-b border-neutral-200">
        <div className="flex items-center justify-between gap-2 text-xs text-neutral-500 mb-1">
          <span>Pre-Meeting Briefing · {sourceLabel}</span>
          <span className="font-mono font-semibold text-[#0A0A0A]">
            {meeting.connectionStatus || 'Idle'}
          </span>
        </div>
        <h3 className="text-lg font-bold text-[#0A0A0A] leading-snug">{meeting.title}</h3>
        <p className="text-xs text-neutral-600 mt-1">
          {meeting.company} · {meeting.agentRole} · {meeting.dateTime.replace('T', ' ')} (
          {meeting.timeZone || 'UTC'}) · {meeting.durationMinutes} min
        </p>
      </div>

      {/* Session Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        {isInstantRoom && !isCancelled && (
          <Link
            to={meeting.meetLink}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Live Room</span>
          </Link>
        )}
        {isInProgress ? (
          <button
            type="button"
            onClick={() => stopMeetingSession(meeting.id)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop Agent Session</span>
          </button>
        ) : !isInstantRoom ? (
          <button
            type="button"
            disabled={launching || isCancelled || needsApproval}
            onClick={handleLaunch}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {launching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>Launch Authorized Session</span>
          </button>
        ) : null}

        {state.agent.requireHumanApproval && !isCancelled && !isInProgress && (
          <button
            type="button"
            onClick={() => approveMeetingAttendance(meeting.id, !meeting.humanApproved)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              meeting.humanApproved
                ? 'bg-[#FAFAFA] text-green-700 border-green-700'
                : 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{meeting.humanApproved ? 'Human Approved' : 'Approve Attendance'}</span>
          </button>
        )}

        {meeting.status === 'Scheduled' && (
          <button
            type="button"
            onClick={() => onRequestCancel(meeting)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-neutral-700 border border-neutral-300 hover:border-red-600 hover:text-red-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>Cancel Meeting</span>
          </button>
        )}
      </div>

      {/* Transparent Runtime Note */}
      <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[11px] text-neutral-600 leading-relaxed">
        <strong className="font-semibold text-[#0A0A0A]">Attendance Safeguards:</strong> Joins as{' '}
        <span className="font-medium text-[#0A0A0A]">{state.agent.displayName}</span> on approved
        domain <span className="font-mono">meet.google.com</span>. Waiting rooms and authentication
        are never bypassed. For live Chromium browser join on Windows, run the included local
        FastAPI + Playwright runner.
      </div>

      {/* Prospect Website Review Input */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-[#0A0A0A]">
          Prospect Company Website (for Briefing Context)
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Globe className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              value={websiteInput}
              onChange={(e) => setWebsiteInput(e.target.value)}
              placeholder="https://prospectcompany.com"
              className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={preparing}
            onClick={handleRefreshBriefing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {preparing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{hasBriefing ? 'Refresh Briefing' : 'Prepare Briefing'}</span>
          </button>
        </div>
      </div>

      {/* Briefing Content */}
      {hasBriefing && briefing ? (
        <div className="space-y-4 pt-2 border-t border-neutral-200 text-xs">
          {briefing.websiteSummary && (
            <div>
              <p className="font-semibold text-neutral-500 mb-1">Company &amp; Website Review</p>
              <p className="text-neutral-700 leading-relaxed">{briefing.websiteSummary}</p>
            </div>
          )}

          {briefing.meetingPurpose && (
            <div>
              <p className="font-semibold text-neutral-500 mb-1">Meeting Purpose</p>
              <p className="text-[#0A0A0A] font-medium leading-relaxed">{briefing.meetingPurpose}</p>
            </div>
          )}

          {(briefing.productKnowledgeSnapshot || relevantModules.length > 0) && (
            <div>
              <p className="font-semibold text-neutral-500 mb-1.5">Loaded Product Knowledge</p>
              {briefing.productKnowledgeSnapshot && (
                <p className="text-neutral-600 mb-2">{briefing.productKnowledgeSnapshot}</p>
              )}
              {relevantModules.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[#0A0A0A] font-medium">
                  {relevantModules.map((mod, idx) => (
                    <span key={mod}>
                      {idx > 0 && <span className="text-neutral-300 mr-3">·</span>}
                      {mod}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {discussionPoints.length > 0 && (
            <div>
              <p className="font-semibold text-neutral-500 mb-1.5">Suggested Discussion Points</p>
              <ul className="space-y-1.5 text-neutral-700">
                {discussionPoints.map((point) => (
                  <li key={point} className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {briefing.preparedIntroduction && (
            <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
              <p className="font-semibold text-[#0A0A0A] mb-1">
                Prepared AI Representative Introduction
              </p>
              <p className="text-neutral-700 leading-relaxed italic">
                &ldquo;{briefing.preparedIntroduction}&rdquo;
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 text-center border-t border-neutral-200">
          <p className="text-xs text-neutral-500">
            No pre-meeting briefing generated yet. Click Prepare Briefing above to compile prospect
            and product context.
          </p>
        </div>
      )}
    </div>
  );
}

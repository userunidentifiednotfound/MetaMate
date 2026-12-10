import React, { useState } from 'react';
import { ShieldCheck, Calendar, RotateCcw } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ResilientImage } from '../../components/ResilientImage';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { ASSETS } from '../../data/seedData';
import type { AgentConfig, UserSettings } from '../../types/metamate';

export function SettingsPage() {
  const {
    state,
    googleUser,
    calendarSyncing,
    connectGoogleCalendarFlow,
    syncGoogleCalendarNow,
    disconnectGoogleCalendarFlow,
    updateSettings,
    updateAgentConfig,
    resetWorkspaceData,
  } = useApp();

  const [fullName, setFullName] = useState(state.settings.fullName);
  const [jobTitle, setJobTitle] = useState(state.settings.jobTitle);
  const [email, setEmail] = useState(state.settings.email);
  const [companyName, setCompanyName] = useState(state.settings.companyName);
  const [companyWebsite, setCompanyWebsite] = useState(state.settings.companyWebsite);
  const [industry, setIndustry] = useState(state.settings.industry);
  const [teamSize, setTeamSize] = useState(state.settings.teamSize);

  const [aiResponseTone, setAiResponseTone] = useState<UserSettings['aiResponseTone']>(
    state.settings.aiResponseTone
  );
  const [aiReasoningDepth, setAiReasoningDepth] = useState<UserSettings['aiReasoningDepth']>(
    state.settings.aiReasoningDepth
  );
  const [aiLanguage, setAiLanguage] = useState(state.settings.aiLanguage);

  const [voiceProfile, setVoiceProfile] = useState(state.agent.voiceProfile);
  const [speakingPace, setSpeakingPace] = useState<AgentConfig['speakingPace']>(
    state.agent.speakingPace
  );
  const [autoQualifyLeads, setAutoQualifyLeads] = useState(state.agent.autoQualifyLeads);
  const [demoRecordingNotice, setDemoRecordingNotice] = useState(state.agent.demoRecordingNotice);

  const [profileError, setProfileError] = useState('');

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setProfileError('Full name is required.');
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setProfileError('Enter a valid work email.');
      return;
    }
    setProfileError('');
    updateSettings({
      fullName: fullName.trim(),
      jobTitle: jobTitle.trim(),
      email: email.trim(),
      companyName: companyName.trim(),
      companyWebsite: companyWebsite.trim(),
      industry: industry.trim(),
      teamSize,
    });
  };

  const handleSaveAiConfig = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      aiResponseTone,
      aiReasoningDepth,
      aiLanguage,
    });
  };

  const handleSaveAgentPrefs = (e: React.FormEvent) => {
    e.preventDefault();
    updateAgentConfig({
      voiceProfile,
      speakingPace,
      autoQualifyLeads,
      demoRecordingNotice,
    });
  };

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">Workspace Settings</h2>
          <p className="text-sm text-neutral-600 mt-1">
            Manage account profile, company metadata, AI engine preferences, and agent behavior.
          </p>
        </div>

        <button
          type="button"
          onClick={resetWorkspaceData}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-700 bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Demo Data</span>
        </button>
      </div>

      {/* 1. Profile & Company Information */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white border border-neutral-200 rounded-xl p-6 space-y-6"
        noValidate
      >
        <div className="flex items-center gap-4 pb-5 border-b border-neutral-200">
          <ResilientImage
            src={ASSETS.ownerAvatar}
            alt={fullName}
            fallbackTitle={fullName}
            className="w-14 h-14 rounded-xl object-cover border border-neutral-200 shrink-0"
          />
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A]">Profile &amp; Company</h3>
            <p className="text-xs text-neutral-500">
              Displayed on executive demonstration reports and account hand-offs.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">Job Title</label>
            <input
              type="text"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">Work Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-neutral-100">
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Company Name
            </label>
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Company Website
            </label>
            <input
              type="url"
              value={companyWebsite}
              onChange={(e) => setCompanyWebsite(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">Industry</label>
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Organization Size
            </label>
            <select
              value={teamSize}
              onChange={(e) => setTeamSize(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="1–20 employees">1–20 employees</option>
              <option value="20–50 employees">20–50 employees</option>
              <option value="50–200 employees">50–200 employees</option>
              <option value="200+ employees">200+ employees</option>
            </select>
          </div>
        </div>

        {profileError && <p className="text-xs text-red-600">{profileError}</p>}

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors"
          >
            Save Profile &amp; Company
          </button>
        </div>
      </form>

      {/* 2. Gemini AI Configuration (Secure Server-Managed Pattern) */}
      <form
        onSubmit={handleSaveAiConfig}
        className="bg-white border border-neutral-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-neutral-200">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-base font-bold text-[#0A0A0A]">Gemini AI Engine Configuration</h3>
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              Credentials are managed securely on the server side in Phase 2—no client-side secret
              keys are stored in the browser.
            </p>
          </div>
          <span className="text-xs font-medium text-[#FF6B1A] whitespace-nowrap">
            Server-Managed · Phase 2 Live API
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Conversation Tone
            </label>
            <select
              value={aiResponseTone}
              onChange={(e) =>
                setAiResponseTone(e.target.value as UserSettings['aiResponseTone'])
              }
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="Consultative">Consultative</option>
              <option value="Direct">Direct &amp; Executive</option>
              <option value="Technical">Technical Precision</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Product Context Depth
            </label>
            <select
              value={aiReasoningDepth}
              onChange={(e) =>
                setAiReasoningDepth(e.target.value as UserSettings['aiReasoningDepth'])
              }
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="Standard">Standard Fast Response</option>
              <option value="Deep Product Context">Deep Product Context</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Primary Language
            </label>
            <select
              value={aiLanguage}
              onChange={(e) => setAiLanguage(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="English (US)">English (US)</option>
              <option value="English (UK)">English (UK)</option>
              <option value="German">German</option>
              <option value="French">French</option>
              <option value="Spanish">Spanish</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors"
          >
            Save AI Configuration
          </button>
        </div>
      </form>

      {/* 3. Google Calendar Integration (Live Phase 2) */}
      <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-base font-bold text-[#0A0A0A]">
                Google Calendar Integration (Live)
              </h3>
            </div>
            <p className="text-xs text-neutral-600 mt-1 max-w-xl leading-relaxed">
              {googleUser
                ? `Connected as ${googleUser.email}. Upcoming calendar events with Google Meet links are synced automatically every 5 minutes using read-only scope.`
                : 'Authorize read-only Google Calendar access to automatically detect upcoming Google Meet links and select meetings for MetaMate attendance.'}
            </p>
          </div>

          {googleUser ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={calendarSyncing}
                onClick={syncGoogleCalendarNow}
                className="px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap"
              >
                {calendarSyncing ? 'Syncing...' : 'Sync Now'}
              </button>
              <button
                type="button"
                onClick={disconnectGoogleCalendarFlow}
                className="px-3.5 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:border-red-600 rounded-lg transition-colors whitespace-nowrap"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <GoogleSignInButton
              onClick={connectGoogleCalendarFlow}
              loading={calendarSyncing}
              label="Connect Google Calendar"
            />
          )}
        </div>
      </div>

      {/* 4. Agent Preferences */}
      <form
        onSubmit={handleSaveAgentPrefs}
        className="bg-white border border-neutral-200 rounded-xl p-6 space-y-5"
      >
        <div className="pb-4 border-b border-neutral-200">
          <h3 className="text-base font-bold text-[#0A0A0A]">Agent Preferences</h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            Fine-tune voice delivery, automated lead qualification, and compliance disclosures.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Voice Profile
            </label>
            <select
              value={voiceProfile}
              onChange={(e) => setVoiceProfile(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="Clear Neutral (US)">Clear Neutral (US)</option>
              <option value="Executive Warm (US)">Executive Warm (US)</option>
              <option value="Crisp Studio (UK)">Crisp Studio (UK)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Speaking Pace
            </label>
            <select
              value={speakingPace}
              onChange={(e) => setSpeakingPace(e.target.value as AgentConfig['speakingPace'])}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="Measured">Measured</option>
              <option value="Conversational">Conversational</option>
              <option value="Concise">Concise</option>
            </select>
          </div>
        </div>

        <div className="space-y-3 pt-2">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={autoQualifyLeads}
              onChange={(e) => setAutoQualifyLeads(e.target.checked)}
              className="mt-0.5 accent-[#FF6B1A] w-4 h-4"
            />
            <span className="text-xs text-neutral-700 leading-relaxed">
              <strong className="font-semibold text-[#0A0A0A] block">
                Automatic Lead Qualification Scoring
              </strong>
              Calculate 0–100 qualification scores and extract buyer requirements after every demo.
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={demoRecordingNotice}
              onChange={(e) => setDemoRecordingNotice(e.target.checked)}
              className="mt-0.5 accent-[#FF6B1A] w-4 h-4"
            />
            <span className="text-xs text-neutral-700 leading-relaxed">
              <strong className="font-semibold text-[#0A0A0A] block">
                Opening AI &amp; Summary Disclosure Notice
              </strong>
              Inform prospects transparently at the beginning of each demonstration session.
            </span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors"
          >
            Save Agent Preferences
          </button>
        </div>
      </form>
    </div>
  );
}

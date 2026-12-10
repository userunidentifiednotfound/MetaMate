import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Loader2,
  ArrowUpRight,
  Globe,
  Mic,
  Monitor,
  UserCheck,
  Power,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ResilientImage } from '../../components/ResilientImage';
import { ASSETS } from '../../data/seedData';
import type { AgentActivity, AgentRole, ParticipationMode } from '../../types/metamate';

const ROLE_OPTIONS: Array<{
  role: AgentRole;
  summary: string;
  focus: string;
}> = [
  {
    role: 'Sales Manager',
    summary:
      'Focuses on business ROI, pipeline qualification, stakeholder alignment, and commercial next steps.',
    focus: 'Discovery · Value Framing · Lead Qualification',
  },
  {
    role: 'Product Specialist',
    summary:
      'Delivers deep technical walkthroughs, architecture explanations, API integrations, and live Q&A.',
    focus: 'Feature Walkthroughs · Technical Objections · Security',
  },
  {
    role: 'Operations Manager',
    summary:
      'Guides onboarding readiness, team permissions, rollout milestones, and workflow governance.',
    focus: 'Implementation Plans · SLAs · Team Enablement',
  },
  {
    role: 'Customer Success Representative',
    summary:
      'Supports client onboarding reviews, adoption check-ins, renewal planning, and account health follow-ups.',
    focus: 'Onboarding · Adoption Reviews · Renewal Readiness',
  },
];

const AGENT_CAPABILITIES = [
  {
    title: 'Autonomous Meeting Coverage',
    detail: 'Prepares tailored briefings and joins scheduled Google Meet links with authorization.',
    icon: Monitor,
  },
  {
    title: 'Transparent AI Identity',
    detail: 'Displays an approved AI representative name and never bypasses waiting rooms.',
    icon: Mic,
  },
  {
    title: 'Website Product Memory',
    detail: 'Maintains structured knowledge of modules, pricing tiers, and integrations.',
    icon: Globe,
  },
  {
    title: 'Structured Qualification',
    detail: 'Captures meeting purpose, requirements, and structured post-call summaries.',
    icon: UserCheck,
  },
];

export function AgentPage() {
  const {
    state,
    isAnalyzingProduct,
    toggleAgentStatus,
    updateAgentRole,
    updateAgentConfig,
    analyzeProductWebsite,
  } = useApp();

  const [urlInput, setUrlInput] = useState(state.agent.websiteUrl);
  const [urlError, setUrlError] = useState('');
  const [activityFilter, setActivityFilter] = useState<'All' | AgentActivity['category']>('All');

  // Phase 2 Meeting Agent Configuration form state
  const [displayName, setDisplayName] = useState(state.agent.displayName);
  const [voiceProfile, setVoiceProfile] = useState(state.agent.voiceProfile);
  const [preferredLanguage, setPreferredLanguage] = useState(state.agent.preferredLanguage);
  const [introductionMessage, setIntroductionMessage] = useState(state.agent.introductionMessage);
  const [participationMode, setParticipationMode] = useState<ParticipationMode>(
    state.agent.participationMode
  );
  const [maxDurationMinutes, setMaxDurationMinutes] = useState(state.agent.maxDurationMinutes);
  const [autoAttendEnabled, setAutoAttendEnabled] = useState(state.agent.autoAttendEnabled);
  const [requireHumanApproval, setRequireHumanApproval] = useState(
    state.agent.requireHumanApproval
  );
  const [responseSpeed, setResponseSpeed] = useState<'Fast (Low Latency)' | 'Balanced Reasoning'>('Fast (Low Latency)');
  const [autonomyLevel, setAutonomyLevel] = useState<'Co-Pilot' | 'Guided Autonomous' | 'Supervised Autonomous'>(
    'Supervised Autonomous'
  );
  const [hitlGates, setHitlGates] = useState({
    deals: true,
    contracts: true,
    pricing: true,
    discounts: true,
    financial: true,
    accountChanges: true,
    proposals: true,
  });
  const [configError, setConfigError] = useState('');

  useEffect(() => {
    setDisplayName(state.agent.displayName);
    setVoiceProfile(state.agent.voiceProfile);
    setPreferredLanguage(state.agent.preferredLanguage);
    setIntroductionMessage(state.agent.introductionMessage);
    setParticipationMode(state.agent.participationMode);
    setMaxDurationMinutes(state.agent.maxDurationMinutes);
    setAutoAttendEnabled(state.agent.autoAttendEnabled);
    setRequireHumanApproval(state.agent.requireHumanApproval);
  }, [state.agent]);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned || !/^(https?:\/\/)?[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(cleaned)) {
      setUrlError('Enter a valid product website domain (e.g., https://acme.io).');
      return;
    }
    setUrlError('');
    await analyzeProductWebsite(cleaned);
  };

  const handleSaveMeetingConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = displayName.trim();
    const cleanedIntro = introductionMessage.trim();
    if (!cleanedName) {
      setConfigError('Agent display name is required.');
      return;
    }
    if (!/\b(ai|artificial intelligence|automated|metamate)\b/i.test(cleanedIntro)) {
      setConfigError(
        'Introduction message must transparently disclose that the attendee is an AI representative (include "AI" or "MetaMate").'
      );
      return;
    }
    setConfigError('');
    updateAgentConfig({
      displayName: cleanedName,
      voiceProfile,
      preferredLanguage,
      introductionMessage: cleanedIntro,
      participationMode,
      maxDurationMinutes,
      autoAttendEnabled,
      requireHumanApproval,
    });
  };

  const filteredActivities =
    activityFilter === 'All'
      ? state.activities
      : state.activities.filter((a) => a.category === activityFilter);

  return (
    <div className="space-y-8">
      {/* Page Header & Active Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">AI Agent Studio</h2>
          <p className="text-sm text-neutral-600 mt-1">
            Configure operational state, transparent AI meeting identity, product knowledge, and
            attendance rules.
          </p>
        </div>

        <button
          type="button"
          onClick={toggleAgentStatus}
          className={`inline-flex items-center gap-2.5 px-4 py-2.5 text-sm font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            state.agent.active
              ? 'bg-[#0A0A0A] text-white border-[#0A0A0A] hover:bg-neutral-800'
              : 'bg-white text-[#0A0A0A] border-neutral-300 hover:border-[#0A0A0A]'
          }`}
        >
          <Power className={`w-4 h-4 ${state.agent.active ? 'text-[#FF6B1A]' : 'text-neutral-500'}`} />
          <span>{state.agent.active ? 'Agent Active — Pause' : 'Agent Inactive — Activate'}</span>
        </button>
      </div>

      {/* Agent Profile & Product Website Analyzer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Profile Card */}
        <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-start gap-4 pb-6 border-b border-neutral-200">
              <ResilientImage
                src={ASSETS.agentAvatar}
                alt="MetaMate AI Agent sculptural emblem"
                fallbackTitle="MetaMate Agent"
                className="w-20 h-20 rounded-xl object-cover border border-neutral-200 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-neutral-500">
                  Status:{' '}
                  <span
                    className={
                      state.agent.active
                        ? 'text-green-700 font-semibold'
                        : 'text-neutral-600 font-semibold'
                    }
                  >
                    {state.agent.active ? 'Active' : 'Inactive'}
                  </span>
                  {' · '}
                  {state.agent.role}
                </p>
                <h3 className="text-lg font-bold text-[#0A0A0A] mt-1 truncate">
                  {state.agent.displayName}
                </h3>
                <p className="text-xs text-neutral-600 mt-1">
                  {state.agent.voiceProfile} · {state.agent.preferredLanguage} · Max{' '}
                  {state.agent.maxDurationMinutes}m
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {AGENT_CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div key={cap.title} className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#0A0A0A]">
                      <Icon className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                      <span>{cap.title}</span>
                    </div>
                    <p className="text-xs text-neutral-600 leading-relaxed">{cap.detail}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-neutral-200 flex items-center justify-between text-xs">
            <span className="text-neutral-500">Attendance Mode</span>
            <span className="font-semibold text-[#0A0A0A]">
              {state.agent.autoAttendEnabled ? 'Auto-Attend Enabled' : 'Manual Launch Only'}
            </span>
          </div>
        </div>

        {/* Website Ingestion & Product Knowledge Status */}
        <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-base font-bold text-[#0A0A0A]">
                Product Website &amp; Knowledge Base
              </h3>
              <span className="text-xs font-mono text-neutral-500 tabular-nums">
                Status:{' '}
                <strong className={isAnalyzingProduct ? 'text-[#FF6B1A]' : 'text-green-700'}>
                  {isAnalyzingProduct ? 'Scanning...' : state.agent.knowledgeStatus}
                </strong>
              </span>
            </div>
            <p className="text-sm text-neutral-600 mb-5">
              Enter your company or product website URL so MetaMate extracts modules, pricing
              structure, and buyer messaging for pre-meeting preparation briefings.
            </p>

            <form onSubmit={handleAnalyze} className="flex flex-col sm:flex-row gap-3" noValidate>
              <div className="flex-1">
                <label htmlFor="agent-website-url" className="sr-only">
                  Company or product website URL
                </label>
                <input
                  id="agent-website-url"
                  type="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    setUrlError('');
                  }}
                  placeholder="https://yourproduct.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
                {urlError && <p className="text-xs text-red-600 mt-1.5">{urlError}</p>}
              </div>
              <button
                type="submit"
                disabled={isAnalyzingProduct}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 h-[42px]"
              >
                {isAnalyzingProduct ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Analyzing...</span>
                  </>
                ) : (
                  <span>Analyze Product</span>
                )}
              </button>
            </form>

            {/* Indexed Summary Strip */}
            <div className="mt-6 pt-6 border-t border-neutral-200 grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-neutral-500">Active Product</p>
                <p className="text-sm font-bold text-[#0A0A0A] mt-1 truncate">
                  {state.productKnowledge.productName}
                </p>
              </div>
              <div>
                <p className="text-xs text-neutral-500">Modules Indexed</p>
                <p className="text-sm font-bold text-[#0A0A0A] font-mono tabular-nums mt-1">
                  {state.productKnowledge.modules.length} modules
                </p>
              </div>
              <div>
                <p className="text-xs text-neutral-500">Integrations</p>
                <p className="text-sm font-bold text-[#0A0A0A] font-mono tabular-nums mt-1">
                  {state.productKnowledge.integrations.length} mapped
                </p>
              </div>
              <div>
                <p className="text-xs text-neutral-500">Coverage</p>
                <p className="text-sm font-bold text-green-700 font-mono tabular-nums mt-1">
                  {state.productKnowledge.confidenceCoverage}% ready
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-neutral-500">
              Last synchronized: {state.productKnowledge.lastAnalyzedAt}
            </span>
            <Link
              to="/dashboard/product-intelligence"
              className="inline-flex items-center gap-1 font-semibold text-[#0A0A0A] hover:text-[#FF6B1A]"
            >
              <span>Inspect Full Product Intelligence</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* Configure Agent Role (All 4 Phase 2 Roles) */}
      <div className="bg-white border border-neutral-200 rounded-xl p-6">
        <div className="mb-5">
          <h3 className="text-base font-bold text-[#0A0A0A]">Configure Agent Role</h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            Select how MetaMate structures pre-meeting briefings, discovery points, and customer
            follow-ups.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {ROLE_OPTIONS.map((option) => {
            const selected = state.agent.role === option.role;
            return (
              <button
                key={option.role}
                type="button"
                onClick={() => updateAgentRole(option.role)}
                className={`text-left p-5 rounded-xl border transition-colors flex flex-col justify-between ${
                  selected
                    ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                    : 'border-neutral-200 bg-white hover:border-neutral-400'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-sm font-bold text-[#0A0A0A] leading-snug">
                      {option.role}
                    </span>
                    {selected && (
                      <span className="w-5 h-5 rounded-full bg-[#FF6B1A] text-white flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed mb-4">{option.summary}</p>
                </div>
                <p className="text-[11px] font-medium text-neutral-500 pt-3 border-t border-neutral-200">
                  {option.focus}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Phase 2 Meeting Attendance & Identity Configuration */}
      <form
        onSubmit={handleSaveMeetingConfig}
        className="bg-white border border-neutral-200 rounded-xl p-6 space-y-5"
        noValidate
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-neutral-200">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-base font-bold text-[#0A0A0A]">
                Meeting Identity &amp; Attendance Controls
              </h3>
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              MetaMate always identifies itself transparently as an AI representative and never
              impersonates human attendees.
            </p>
          </div>
          <span className="text-xs font-mono text-neutral-500">Synced with SQLite Backend</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Agent Display Name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setConfigError('');
              }}
              placeholder="MetaMate AI Representative"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Voice Preference
            </label>
            <select
              value={voiceProfile}
              onChange={(e) => setVoiceProfile(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="Clear Neutral (US)">Clear Neutral (US) · Gemini Kore</option>
              <option value="Warm Executive (US)">Warm Executive (US) · Gemini Zephyr</option>
              <option value="Articulate Neutral (UK)">Articulate Neutral (UK) · Gemini Charon</option>
              <option value="Energetic Consultative">Energetic Consultative · Gemini Puck</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Preferred Language
            </label>
            <select
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value)}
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Meeting Participation Mode
            </label>
            <select
              value={participationMode}
              onChange={(e) => setParticipationMode(e.target.value as ParticipationMode)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value="Listen & Observe">Listen &amp; Observe (Silent Attendance)</option>
              <option value="Transparent Attendee">Transparent Attendee (Introduction Only)</option>
              <option value="Guided Demo Ready">Guided Demo Ready (Phase 3 Prep)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Maximum Meeting Duration (Minutes)
            </label>
            <select
              value={maxDurationMinutes}
              onChange={(e) => setMaxDurationMinutes(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            >
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={45}>45 minutes</option>
              <option value={60}>60 minutes</option>
              <option value={90}>90 minutes</option>
              <option value={120}>120 minutes</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
            AI Representative Introduction Message
          </label>
          <textarea
            rows={2}
            value={introductionMessage}
            onChange={(e) => {
              setIntroductionMessage(e.target.value);
              setConfigError('');
            }}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none resize-none"
          />
          <p className="text-[11px] text-neutral-500 mt-1">
            Required transparency policy: message must identify the agent as an AI representative.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-neutral-100">
          <label className="flex items-start gap-3 p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={autoAttendEnabled}
              onChange={(e) => setAutoAttendEnabled(e.target.checked)}
              className="mt-0.5 accent-[#FF6B1A] w-4 h-4"
            />
            <span className="text-xs text-neutral-700 leading-relaxed">
              <strong className="font-semibold text-[#0A0A0A] block">
                Automatic Meeting Attendance
              </strong>
              Allow the scheduler to prepare briefings and launch sessions automatically at the
              scheduled start time.
            </span>
          </label>

          <label className="flex items-start gap-3 p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={requireHumanApproval}
              onChange={(e) => setRequireHumanApproval(e.target.checked)}
              className="mt-0.5 accent-[#FF6B1A] w-4 h-4"
            />
            <span className="text-xs text-neutral-700 leading-relaxed">
              <strong className="font-semibold text-[#0A0A0A] block">
                Require Human Approval Before Joining
              </strong>
              Hold automatic session launch until an operator explicitly approves each scheduled
              meeting.
            </span>
          </label>
        </div>

        {/* Phase 3 Autonomy & Mandatory Human-in-the-Loop Approval Gates */}
        <div className="pt-4 border-t border-neutral-200 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                Live Conversational Response Speed
              </label>
              <select
                value={responseSpeed}
                onChange={(e) =>
                  setResponseSpeed(e.target.value as 'Fast (Low Latency)' | 'Balanced Reasoning')
                }
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
              >
                <option value="Fast (Low Latency)">Fast (Low Latency · Live Conversations)</option>
                <option value="Balanced Reasoning">Balanced Reasoning (Deep Technical Q&amp;A)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                Agent Autonomy Level
              </label>
              <select
                value={autonomyLevel}
                onChange={(e) =>
                  setAutonomyLevel(
                    e.target.value as 'Co-Pilot' | 'Guided Autonomous' | 'Supervised Autonomous'
                  )
                }
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
              >
                <option value="Co-Pilot">Co-Pilot (Suggests Answers Only)</option>
                <option value="Guided Autonomous">Guided Autonomous (Answers + Approved Demos)</option>
                <option value="Supervised Autonomous">
                  Supervised Autonomous (Full Live Sales + HITL Gates)
                </option>
              </select>
            </div>
          </div>

          <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2.5">
            <p className="text-xs font-semibold text-[#0A0A0A]">
              Mandatory Human Approval Requirements (Phase 3 Governance)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs text-neutral-700">
              {(
                [
                  ['deals', 'Confirming Deals'],
                  ['contracts', 'Contracts & Legal Terms'],
                  ['pricing', 'Custom Pricing Commitments'],
                  ['discounts', 'Discount Approvals'],
                  ['financial', 'Financial Commitments'],
                  ['accountChanges', 'Account Creation / Changes'],
                  ['proposals', 'Binding Proposals'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hitlGates[key]}
                    onChange={(e) =>
                      setHitlGates((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="accent-[#FF6B1A]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {configError && <p className="text-xs text-red-600">{configError}</p>}

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-5 py-2.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors"
          >
            Save Meeting Agent Configuration
          </button>
        </div>
      </form>

      {/* Agent Activity History */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A]">Agent Activity History</h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Chronological audit trail of demonstrations, product scans, and qualifications
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-[#FAFAFA] border border-neutral-200 rounded-lg overflow-x-auto max-w-full">
            {(['All', 'Demo', 'Discovery', 'Qualification', 'Report'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActivityFilter(cat)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activityFilter === cat
                    ? 'bg-white text-[#0A0A0A] border border-neutral-200'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {filteredActivities.length === 0 ? (
          <div className="p-10 text-center text-sm text-neutral-500">
            No activity recorded under the {activityFilter} filter yet.
          </div>
        ) : (
          <div className="divide-y divide-neutral-200">
            {filteredActivities.map((item) => (
              <div
                key={item.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#FAFAFA] transition-colors"
              >
                <div>
                  <p className="text-sm font-semibold text-[#0A0A0A]">{item.action}</p>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    {item.category} · {item.target} · {item.outcome}
                  </p>
                </div>
                <span className="text-xs font-mono text-neutral-500 tabular-nums whitespace-nowrap">
                  {item.timestamp}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

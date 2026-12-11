import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Bot,
  Calendar,
  Globe,
  Users,
  TrendingUp,
  FileText,
  Blocks,
  Settings,
  Menu,
  X,
  ArrowLeft,
  Plus,
  Radio,
  MonitorPlay,
  Award,
  Cpu,
  Sparkles,
  Bell,
  CalendarClock,
  ShieldCheck,
  Video,
  Film,
  PhoneIncoming,
  PhoneOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BrandMark } from '../BrandMark';
import { ResilientImage } from '../ResilientImage';
import { useApp } from '../../context/AppContext';
import { ASSETS } from '../../data/seedData';
import { getActiveRbacRole, type WorkspaceRbacRole } from '../../services/phase4Api';

const NAV_SECTIONS = [
  {
    heading: 'Operations',
    items: [
      { to: '/dashboard', label: 'Executive Overview', icon: LayoutDashboard, end: true },
      { to: '/dashboard/live-console', label: 'Live Meeting Console', icon: Video, end: false },
      { to: '/dashboard/live-monitor', label: 'Live Agent Monitor', icon: Radio, end: false },
      { to: '/dashboard/agent', label: 'AI Agent', icon: Bot, end: false },
      { to: '/dashboard/meetings', label: 'Meetings', icon: Calendar, end: false },
      { to: '/dashboard/demo-center', label: 'Demo Control Center', icon: MonitorPlay, end: false },
      { to: '/dashboard/product-intelligence', label: 'Product Intelligence', icon: Globe, end: false },
    ],
  },
  {
    heading: 'Analytics & BI',
    items: [
      { to: '/dashboard/reports', label: 'Meeting Reports', icon: FileText, end: false },
      { to: '/dashboard/sales-intelligence', label: 'Sales Analytics', icon: TrendingUp, end: false },
      { to: '/dashboard/leads', label: 'Lead Intelligence', icon: Users, end: false },
      { to: '/dashboard/team-performance', label: 'Team Performance', icon: Award, end: false },
      { to: '/dashboard/agent-analytics', label: 'AI Agent Analytics', icon: Cpu, end: false },
      { to: '/dashboard/business-intelligence', label: 'Business Intelligence', icon: Sparkles, end: false },
    ],
  },
  {
    heading: 'Governance & System',
    items: [
      { to: '/dashboard/alerts', label: 'Alerts & Notifications', icon: Bell, end: false },
      { to: '/dashboard/report-scheduler', label: 'Report Scheduler', icon: CalendarClock, end: false },
      { to: '/dashboard/audit-logs', label: 'Audit Logs', icon: ShieldCheck, end: false },
      { to: '/dashboard/integrations', label: 'Integrations', icon: Blocks, end: false },
      { to: '/dashboard/settings', label: 'Settings', icon: Settings, end: false },
    ],
  },
] as const;

const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Executive Overview',
  '/dashboard/live-console': 'Live Meeting Console',
  '/dashboard/live-monitor': 'Live Agent Monitor',
  '/dashboard/agent': 'AI Agent',
  '/dashboard/meetings': 'Meetings',
  '/dashboard/demo-center': 'Demo Control Center',
  '/dashboard/product-intelligence': 'Product Intelligence',
  '/dashboard/leads': 'Lead Intelligence',
  '/dashboard/sales-intelligence': 'Sales Analytics',
  '/dashboard/reports': 'Meeting Reports',
  '/dashboard/team-performance': 'Team Performance',
  '/dashboard/agent-analytics': 'AI Agent Analytics',
  '/dashboard/business-intelligence': 'Business Intelligence',
  '/dashboard/alerts': 'Alerts & Notifications',
  '/dashboard/report-scheduler': 'Report Scheduler',
  '/dashboard/audit-logs': 'Audit Logs',
  '/dashboard/integrations': 'Integrations',
  '/dashboard/settings': 'Settings',
};

export function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [ringMuted, setRingMuted] = useState(false);
  const [resolvingReqId, setResolvingReqId] = useState<string | null>(null);
  const [rbacRole, setRbacRole] = useState<WorkspaceRbacRole>(getActiveRbacRole());
  const location = useLocation();
  const navigate = useNavigate();
  const { state, humanJoinRequests, resolveHumanJoinRequest } = useApp();

  const activeRingingRequests = humanJoinRequests.filter((r) => r.status === 'Ringing');
  const activeRingRequest = activeRingingRequests[0] || null;
  const activeRingId = activeRingRequest?.id || null;

  useEffect(() => {
    setRingMuted(false);
  }, [activeRingId]);

  useEffect(() => {
    if (!activeRingId || ringMuted) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let audioCtx: AudioContext | null = null;
    try {
      audioCtx = new AudioCtx();
    } catch {
      return;
    }

    const playRingBurst = () => {
      if (!audioCtx || audioCtx.state === 'closed') return;
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
      const now = audioCtx.currentTime;
      const playTonePair = (offsetSec: number, durSec: number) => {
        if (!audioCtx) return;
        const gain = audioCtx.createGain();
        const osc1 = audioCtx.createOscillator();
        const osc2 = audioCtx.createOscillator();
        osc1.type = 'sine';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(523.25, now + offsetSec);
        osc2.frequency.setValueAtTime(659.25, now + offsetSec);
        gain.gain.setValueAtTime(0.0001, now + offsetSec);
        gain.gain.exponentialRampToValueAtTime(0.08, now + offsetSec + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offsetSec + durSec);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(audioCtx.destination);
        osc1.start(now + offsetSec);
        osc2.start(now + offsetSec);
        osc1.stop(now + offsetSec + durSec + 0.02);
        osc2.stop(now + offsetSec + durSec + 0.02);
      };
      playTonePair(0, 0.32);
      playTonePair(0.4, 0.38);
    };

    const unlock = () => {
      if (audioCtx && audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    playRingBurst();
    const timer = window.setInterval(playRingBurst, 2200);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', unlock);
      if (audioCtx && audioCtx.state !== 'closed') {
        void audioCtx.close().catch(() => {});
      }
    };
  }, [activeRingId, ringMuted]);

  const handleAcceptIncomingCall = async () => {
    if (!activeRingRequest) return;
    setResolvingReqId(activeRingRequest.id);
    const specialistName = state.settings.fullName || 'Panel Center Specialist';
    await resolveHumanJoinRequest(activeRingRequest.id, 'Accepted', specialistName);
    setResolvingReqId(null);
    navigate(
      `/meet/${activeRingRequest.roomCode}?role=human_agent&name=${encodeURIComponent(specialistName)}`
    );
  };

  const handleDeclineIncomingCall = async () => {
    if (!activeRingRequest) return;
    setResolvingReqId(activeRingRequest.id);
    await resolveHumanJoinRequest(
      activeRingRequest.id,
      'Declined',
      state.settings.fullName || 'Panel Center Specialist'
    );
    setResolvingReqId(null);
  };

  useEffect(() => {
    const onRoleChange = (ev: Event) => {
      const detail = (ev as CustomEvent<WorkspaceRbacRole>).detail;
      if (detail) setRbacRole(detail);
      else setRbacRole(getActiveRbacRole());
    };
    window.addEventListener('metamate-rbac-change', onRoleChange);
    return () => window.removeEventListener('metamate-rbac-change', onRoleChange);
  }, []);

  const currentTitle = ROUTE_TITLES[location.pathname] ?? 'Executive Overview';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-neutral-200">
      {/* Sidebar Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-neutral-200 shrink-0">
        <Link to="/" aria-label="MetaMate Home">
          <BrandMark size="sm" />
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden p-1.5 text-neutral-500 hover:text-[#0A0A0A] rounded-md"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Dashboard navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_SECTIONS.map((section) => (
          <div key={section.heading} className="space-y-1">
            <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              {section.heading}
            </p>
            {section.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#0A0A0A] text-white'
                        : 'text-neutral-600 hover:text-[#0A0A0A] hover:bg-[#FAFAFA]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#FF6B1A]' : 'text-neutral-500'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Workspace User & Return to Website */}
      <div className="p-4 border-t border-neutral-200 space-y-3 shrink-0 bg-[#FAFAFA]">
        <Link
          to="/dashboard/settings"
          onClick={() => setSidebarOpen(false)}
          className="flex items-center gap-3 p-1.5 rounded-lg hover:bg-white transition-colors"
        >
          <ResilientImage
            src={ASSETS.ownerAvatar}
            alt={state.settings.fullName}
            fallbackTitle={state.settings.fullName}
            className="w-9 h-9 rounded-lg object-cover border border-neutral-200 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0A0A0A] truncate">
              {state.settings.fullName}
            </p>
            <p className="text-[11px] text-neutral-500 truncate">{state.settings.companyName}</p>
          </div>
        </Link>

        <Link
          to="/"
          className="flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-neutral-600 hover:text-[#0A0A0A] rounded-md hover:bg-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Website</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#0A0A0A] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/35"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[82vw] h-full z-10">{SidebarContent}</div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb left, Contextual Actions right */}
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-neutral-200 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 text-neutral-700 hover:bg-neutral-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-neutral-400 hidden sm:inline">Workspace</span>
              <span className="text-neutral-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#0A0A0A] truncate">{currentTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {activeRingRequest && (
              <button
                type="button"
                onClick={() => setRingMuted((m) => !m)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0A0A0A] bg-[#FFF5EE] border border-[#FF6B1A] rounded-lg whitespace-nowrap"
              >
                <PhoneIncoming className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Incoming Call Ringing</span>
              </button>
            )}

            <Link
              to="/dashboard/audit-logs"
              className="hidden md:inline-flex items-center gap-1.5 text-xs text-neutral-600 hover:text-[#0A0A0A] transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF6B1A]" />
              <span>Role:</span>
              <strong className="text-[#0A0A0A] font-semibold">{rbacRole}</strong>
            </Link>

            <Link
              to="/dashboard/agent"
              className="hidden sm:inline-flex items-center gap-2 text-xs text-neutral-600 hover:text-[#0A0A0A] transition-colors whitespace-nowrap"
            >
              <span>
                Agent:{' '}
                <strong
                  className={
                    state.agent.active ? 'text-green-700 font-semibold' : 'text-neutral-500 font-semibold'
                  }
                >
                  {state.agent.active ? 'Active' : 'Inactive'}
                </strong>
              </span>
              <span className="text-neutral-300" aria-hidden="true">
                ·
              </span>
              <span>{state.agent.role}</span>
            </Link>

            <button
              type="button"
              onClick={() => navigate('/dashboard/meetings')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Schedule Demo</span>
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 p-5 sm:p-8 max-w-[1400px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Global Panel Center Incoming Call Ringing Alert */}
      {activeRingRequest && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Panel Center incoming human join request"
          className="fixed inset-0 z-[70] bg-black/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white border-2 border-[#0A0A0A] rounded-xl shadow-2xl overflow-hidden">
            <div className="bg-[#0A0A0A] text-white px-6 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-[#FF6B1A] text-white flex items-center justify-center shrink-0">
                  <PhoneIncoming className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-[#FF6B1A]">
                    Panel Center Call Ringing ·{' '}
                    {activeRingRequest.reason === 'technical_escalation'
                      ? 'Technical Escalation'
                      : 'Human Requested'}
                  </p>
                  <h2 className="text-base font-bold truncate">{activeRingRequest.meetingTitle}</h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRingMuted((m) => !m)}
                title={ringMuted ? 'Unmute ringtone' : 'Mute ringtone'}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0"
              >
                {ringMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg p-3.5">
                <div>
                  <span className="text-neutral-500 block">Organization</span>
                  <strong className="text-[#0A0A0A] font-semibold">{activeRingRequest.company}</strong>
                </div>
                <div>
                  <span className="text-neutral-500 block">Requested By</span>
                  <strong className="text-[#0A0A0A] font-semibold">
                    {activeRingRequest.requestedBy} · Room {activeRingRequest.roomCode}
                  </strong>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 mb-1">
                  Topic &amp; Reason
                </p>
                <p className="text-sm text-[#0A0A0A] leading-relaxed bg-neutral-50 border border-neutral-200 rounded-lg p-3">
                  {activeRingRequest.topicSummary}
                </p>
              </div>

              {activeRingRequest.reason === 'technical_escalation' && (
                <p className="text-xs text-neutral-700">
                  MetaMate Solutions Architect AI has entered the meeting to explain technical questions while waiting for a human specialist to join.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-neutral-200">
                <button
                  type="button"
                  disabled={resolvingReqId === activeRingRequest.id}
                  onClick={() => void handleDeclineIncomingCall()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-neutral-700 bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  <span>Decline</span>
                </button>
                <button
                  type="button"
                  disabled={resolvingReqId === activeRingRequest.id}
                  onClick={() => void handleAcceptIncomingCall()}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg"
                >
                  <PhoneIncoming className="w-3.5 h-3.5" />
                  <span>
                    {resolvingReqId === activeRingRequest.id
                      ? 'Joining Call...'
                      : 'Accept & Join Call Now'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

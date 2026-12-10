import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { ArrowUpRight, ShieldCheck, FileText, Sparkles } from 'lucide-react';
import { MONTHLY_PERFORMANCE_DATA } from '../../data/seedData';
import { useApp } from '../../context/AppContext';
import { EASE_OUT_EXPO } from './MotionPrimitives';

type PreviewTab = 'overview' | 'meetings' | 'activity' | 'leads' | 'bi';

export function ProductPreviewWidget() {
  const navigate = useNavigate();
  const { state } = useApp();
  const [activeTab, setActiveTab] = useState<PreviewTab>('overview');
  const prefersReduced = useReducedMotion();

  const upcomingMeetings = state.meetings.filter((m) => m.status === 'Scheduled').slice(0, 3);
  const completedCount = state.meetings.filter((m) => m.status === 'Completed').length;
  const qualifiedCount = state.leads.filter((l) => l.status === 'Qualified').length;

  return (
    <div className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
      {/* Top Workspace Preview Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 bg-[#FAFAFA] border-b border-neutral-200">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-neutral-300" />
            <span className="w-2.5 h-2.5 rounded-full bg-neutral-300" />
            <span className="w-2.5 h-2.5 rounded-full bg-neutral-300" />
          </div>
          <span className="text-xs font-mono text-neutral-500 truncate">
            app.metamate.ai / workspace / {state.productKnowledge.productName.toLowerCase().replace(/\s+/g, '-')}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-neutral-600 whitespace-nowrap">
            Agent: <strong className="font-semibold text-[#0A0A0A]">{state.agent.active ? 'Active' : 'Paused'}</strong>
            {' · '}
            {state.agent.role}
          </span>
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <span>Open Dashboard</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Segmented Interactive Preview Switcher with Sliding Active Indicator */}
      <div className="flex items-center justify-between flex-wrap gap-3 px-5 py-3 border-b border-neutral-200 bg-white">
        <div className="inline-flex items-center gap-1 p-1 bg-[#FAFAFA] border border-neutral-200 rounded-lg overflow-x-auto max-w-full">
          {(
            [
              { id: 'overview', label: 'Analytics & Status' },
              { id: 'meetings', label: 'Upcoming Demos' },
              { id: 'activity', label: 'AI Agent Activity' },
              { id: 'leads', label: 'Qualified Leads' },
              { id: 'bi', label: 'BI & Governance' },
            ] as const
          ).map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  isSelected ? 'text-[#0A0A0A] font-semibold' : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                {isSelected && (
                  <motion.span
                    layoutId="previewActiveTab"
                    transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                    className="absolute inset-0 bg-white border border-neutral-200 rounded-md"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="text-xs text-neutral-500 font-mono tabular-nums whitespace-nowrap">
          Product Knowledge: {state.productKnowledge.confidenceCoverage}% Indexed
        </div>
      </div>

      {/* Preview Viewport Content with Smooth Crossfade */}
      <div className="p-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={prefersReduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
          >
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                <p className="text-xs text-neutral-500 mb-1">Total Meetings</p>
                <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums">
                  {state.meetings.length + 142}
                </p>
                <p className="text-xs text-neutral-600 mt-1">
                  {completedCount + 118} completed this quarter
                </p>
              </div>
              <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                <p className="text-xs text-neutral-500 mb-1">Demos Conducted</p>
                <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums">124</p>
                <p className="text-xs text-neutral-600 mt-1">Autonomous live walkthroughs</p>
              </div>
              <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                <p className="text-xs text-neutral-500 mb-1">Qualified Leads</p>
                <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums">
                  {qualifiedCount + 79}
                </p>
                <p className="text-xs text-[#FF6B1A] font-medium mt-1">+24% vs prior 30 days</p>
              </div>
              <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                <p className="text-xs text-neutral-500 mb-1">Conversion Rate</p>
                <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums">65.6%</p>
                <p className="text-xs text-neutral-600 mt-1">Demo to qualified hand-off</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 border border-neutral-200 rounded-lg p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h4 className="text-sm font-semibold text-[#0A0A0A]">
                      Monthly Demonstrations &amp; Qualified Leads
                    </h4>
                    <p className="text-xs text-neutral-500">Last 6 months across autonomous sessions</p>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-neutral-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-[#0A0A0A] inline-block rounded-xs" />
                      Demos
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-[#FF6B1A] inline-block rounded-xs" />
                      Qualified
                    </span>
                  </div>
                </div>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={MONTHLY_PERFORMANCE_DATA}
                      margin={{ top: 4, right: 8, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                      <XAxis
                        dataKey="month"
                        tick={{ fontSize: 12, fill: '#525252' }}
                        axisLine={{ stroke: '#E5E5E5' }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 12, fill: '#525252' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderColor: '#E5E5E5',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="demos" name="Demonstrations" fill="#0A0A0A" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="qualified" name="Qualified Leads" fill="#FF6B1A" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-5 border border-neutral-200 rounded-lg p-5 flex flex-col justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-[#0A0A0A] mb-1">
                    Live Demonstration Queue
                  </h4>
                  <p className="text-xs text-neutral-500 mb-4">
                    Next scheduled product walkthroughs prepared by MetaMate
                  </p>
                  <div className="divide-y divide-neutral-200">
                    {upcomingMeetings.map((mtg) => (
                      <div key={mtg.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#0A0A0A] truncate">
                            {mtg.company}
                          </span>
                          <span className="text-xs font-mono text-neutral-500 tabular-nums shrink-0">
                            {mtg.dateTime.replace('T', ' · ')}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-600 mt-0.5 truncate">
                          {mtg.focusModule} · {mtg.agentRole}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="pt-4 mt-4 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
                  <span>Product Source: {state.productKnowledge.productName}</span>
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard/meetings')}
                    className="font-semibold text-[#FF6B1A] hover:text-[#E55A0F] whitespace-nowrap"
                  >
                    Manage Schedule
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'meetings' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 text-xs font-semibold text-neutral-500">
                  <th className="pb-3 pr-4">Company</th>
                  <th className="pb-3 pr-4">Session Title</th>
                  <th className="pb-3 pr-4">Assigned Role</th>
                  <th className="pb-3 pr-4">Scheduled Time</th>
                  <th className="pb-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-sm">
                {state.meetings.slice(0, 5).map((mtg) => (
                  <tr key={mtg.id} className="hover:bg-[#FAFAFA] transition-colors">
                    <td className="py-3.5 pr-4 font-semibold text-[#0A0A0A] whitespace-nowrap">
                      {mtg.company}
                    </td>
                    <td className="py-3.5 pr-4 text-neutral-700">{mtg.title}</td>
                    <td className="py-3.5 pr-4 text-neutral-600 whitespace-nowrap">
                      {mtg.agentRole}
                    </td>
                    <td className="py-3.5 pr-4 font-mono text-xs text-neutral-500 tabular-nums whitespace-nowrap">
                      {mtg.dateTime.replace('T', ' ')}
                    </td>
                    <td className="py-3.5 text-right whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold ${
                          mtg.status === 'Completed'
                            ? 'text-green-700'
                            : mtg.status === 'Scheduled'
                            ? 'text-[#FF6B1A]'
                            : 'text-neutral-500'
                        }`}
                      >
                        {mtg.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'activity' && (
          <div className="divide-y divide-neutral-200">
            {state.activities.slice(0, 5).map((item) => (
              <div
                key={item.id}
                className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <p className="text-sm font-semibold text-[#0A0A0A]">{item.action}</p>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    {item.target} · {item.outcome}
                  </p>
                </div>
                <span className="text-xs font-mono text-neutral-500 tabular-nums whitespace-nowrap">
                  {item.timestamp}
                </span>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'leads' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 text-xs font-semibold text-neutral-500">
                  <th className="pb-3 pr-4">Company</th>
                  <th className="pb-3 pr-4">Contact</th>
                  <th className="pb-3 pr-4">Primary Requirement</th>
                  <th className="pb-3 pr-4 text-right">Score</th>
                  <th className="pb-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-sm">
                {state.leads.slice(0, 5).map((lead) => (
                  <tr key={lead.id} className="hover:bg-[#FAFAFA] transition-colors">
                    <td className="py-3.5 pr-4 font-semibold text-[#0A0A0A] whitespace-nowrap">
                      {lead.company}
                    </td>
                    <td className="py-3.5 pr-4 text-neutral-600 whitespace-nowrap">
                      {lead.contactName} · {lead.contactRole}
                    </td>
                    <td className="py-3.5 pr-4 text-neutral-700 max-w-xs truncate">
                      {lead.requirements[0]}
                    </td>
                    <td className="py-3.5 pr-4 text-right font-mono font-semibold text-[#0A0A0A] tabular-nums">
                      {lead.score}/100
                    </td>
                    <td className="py-3.5 text-right whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold ${
                          lead.status === 'Qualified'
                            ? 'text-green-700'
                            : lead.status === 'In Review'
                            ? 'text-[#FF6B1A]'
                            : 'text-neutral-600'
                        }`}
                      >
                        {lead.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'bi' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Grounded AI Business Analyst Readout */}
              <div className="lg:col-span-7 border border-neutral-200 rounded-lg p-5 bg-[#FAFAFA] flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#FF6B1A] shrink-0" />
                      <h4 className="text-sm font-semibold text-[#0A0A0A]">
                        AI Business Intelligence Analyst
                      </h4>
                    </div>
                    <span className="text-xs font-mono text-neutral-500 whitespace-nowrap">
                      Grounded Evidence Only
                    </span>
                  </div>

                  <div className="p-3.5 bg-white border border-neutral-200 rounded-md mb-4">
                    <p className="text-[11px] font-mono uppercase tracking-wider text-neutral-500 mb-1">
                      Executive Query
                    </p>
                    <p className="text-sm font-medium text-[#0A0A0A]">
                      &ldquo;Which product objections most frequently slow enterprise deals this quarter?&rdquo;
                    </p>
                  </div>

                  <div className="space-y-2.5 text-xs text-neutral-700 leading-relaxed">
                    <p>
                      <strong className="text-[#0A0A0A] font-semibold">Finding 01:</strong>{' '}
                      SSO/SAML &amp; SOC 2 audit trail questions appeared in{' '}
                      <span className="font-mono font-semibold text-[#0A0A0A] tabular-nums">38%</span> of
                      mid-market and enterprise sessions; demonstrating live Role-Based Access &amp; Audit Logs
                      shortened follow-up cycles.
                    </p>
                    <p>
                      <strong className="text-[#0A0A0A] font-semibold">Finding 02:</strong>{' '}
                      Custom CRM field mapping was raised across{' '}
                      <span className="font-mono font-semibold text-[#0A0A0A] tabular-nums">5</span> active
                      opportunities with verified deal scopes; zero unverified budget figures inferred.
                    </p>
                  </div>
                </div>

                <div className="pt-4 mt-4 border-t border-neutral-200 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-neutral-500">
                    Citations: 14 transcripts · 6 CRM records
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard/business-intelligence')}
                    className="font-semibold text-[#FF6B1A] hover:text-[#E55A0F] whitespace-nowrap"
                  >
                    Open BI Workspace
                  </button>
                </div>
              </div>

              {/* Branded Exports & Human Decision Control */}
              <div className="lg:col-span-5 flex flex-col gap-4">
                <div className="border border-neutral-200 rounded-lg p-5 bg-white">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-[#0A0A0A] shrink-0" />
                      <h4 className="text-sm font-semibold text-[#0A0A0A]">
                        Automated Executive Exports
                      </h4>
                    </div>
                    <span className="text-xs font-mono text-neutral-500">PDF · XLSX · CSV</span>
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed mb-3">
                    Schedule weekly executive digests, sales rep coaching scorecards, and post-meeting
                    transcript packets with zero manual formatting.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard/report-scheduler')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A0A0A] hover:text-[#FF6B1A] transition-colors whitespace-nowrap"
                  >
                    <span>Configure Report Schedules</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="border border-neutral-200 rounded-lg p-5 bg-white">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#FF6B1A] shrink-0" />
                      <h4 className="text-sm font-semibold text-[#0A0A0A]">
                        Human Decision Control &amp; Audit
                      </h4>
                    </div>
                    <span className="text-xs font-mono text-green-700 font-semibold">Enforced</span>
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed mb-3">
                    MetaMate strictly separates AI recommendations from human authority—never finalizing
                    pricing, legal terms, or HR actions autonomously.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard/audit-logs')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A0A0A] hover:text-[#FF6B1A] transition-colors whitespace-nowrap"
                  >
                    <span>Inspect Immutable Audit Log</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

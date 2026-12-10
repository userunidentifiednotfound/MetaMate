import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { ArrowUpRight, Copy, Check, Download, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { MONTHLY_PERFORMANCE_DATA } from '../../data/seedData';
import { phase4Api, type ExecutiveOverviewData } from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';

export function OverviewPage() {
  const { state, notify, updateMeetingStatus } = useApp();
  const [chartView, setChartView] = useState<'weekly' | 'monthly' | 'conversion'>('weekly');
  const [rangeDays, setRangeDays] = useState<number>(90);
  const [execData, setExecData] = useState<ExecutiveOverviewData | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    phase4Api
      .getExecutiveOverview(rangeDays)
      .then((res) => setExecData(res))
      .catch(() => {
        // Fallback gracefully to workspace state if offline
      });
  }, [rangeDays, state.meetings.length]);

  const upcomingMeetings = state.meetings.filter((m) => m.status === 'Scheduled');
  const completedMeetingsCount = state.meetings.filter((m) => m.status === 'Completed').length;
  const qualifiedLeadsCount = state.leads.filter((l) => l.status === 'Qualified').length;

  const kpis = execData?.kpis ?? {
    totalMeetings: state.meetings.length,
    qualifiedLeads: qualifiedLeadsCount,
    demonstrationsCompleted: completedMeetingsCount,
    salesOpportunities: state.leads.length,
    wonDeals: 1,
    conversionRate: 36.5,
    followUpPending: 2,
    aiAgentSuccessRate: 92,
  };

  const handleExportExec = async (format: 'PDF' | 'Excel') => {
    setExporting(true);
    try {
      const { payload } = await phase4Api.compileReport('Executive Business Report', {
        dateRangeLabel: `Last ${rangeDays} Days`,
      });
      exportReportInFormat(payload, format);
      notify(`Downloaded Executive Business Report (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleCopyLink = (id: string, link: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(link).catch(() => {});
    }
    setCopiedId(id);
    notify('Meeting link copied to clipboard.', 'info');
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-7">
      {/* Header Summary & Executive Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">
            Executive Sales &amp; AI Performance Overview
          </h2>
          <p className="text-sm text-neutral-600 mt-1">
            Live SQLite operational telemetry across meetings, lead pipeline, demonstrations, and AI agent effectiveness for {state.productKnowledge.productName}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-0.5 bg-white border border-neutral-200 rounded-lg">
            {[30, 90, 365].map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  rangeDays === days
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                {days}d
              </button>
            ))}
          </div>

          <Link
            to="/dashboard/business-intelligence"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-200 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FF6B1A]" />
            <span>Ask BI Analyst</span>
          </Link>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportExec('PDF')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Executive PDF</span>
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportExec('Excel')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:bg-[#FAFAFA] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
        </div>
      </div>

      {/* 7 Executive KPI Tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3.5">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">Total Meetings</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-1.5">
            {kpis.totalMeetings}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">{upcomingMeetings.length} scheduled</p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">Qualified Leads</p>
          <p className="text-2xl font-bold text-[#FF6B1A] font-mono tabular-nums mt-1.5">
            {kpis.qualifiedLeads}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">Active pipeline</p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">Demos Completed</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-1.5">
            {kpis.demonstrationsCompleted}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">Verified sessions</p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">Sales Opportunities</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-1.5">
            {kpis.salesOpportunities}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">{kpis.wonDeals} won</p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">Conversion Rate</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-1.5">
            {kpis.conversionRate}%
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">Qualified &amp; won</p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">Follow-Up Pending</p>
          <p className="text-2xl font-bold text-[#FF6B1A] font-mono tabular-nums mt-1.5">
            {kpis.followUpPending}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">Action required</p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-neutral-500">AI Success Rate</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-1.5">
            {kpis.aiAgentSuccessRate}%
          </p>
          <p className="text-[11px] text-green-700 font-medium mt-1">Autonomous runs</p>
        </div>
      </div>

      {/* Main Chart + Agent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Sales Performance Chart */}
        <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div>
              <h3 className="text-base font-bold text-[#0A0A0A]">Meeting &amp; Conversion Trends</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                {chartView === 'weekly'
                  ? 'Weekly meetings, live demos, and qualified hand-offs from stored records'
                  : chartView === 'monthly'
                  ? 'Monthly demonstrations conducted vs. qualified prospects'
                  : 'Monthly demo-to-qualified conversion percentage trend'}
              </p>
            </div>

            <div className="inline-flex items-center p-1 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
              <button
                type="button"
                onClick={() => setChartView('weekly')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartView === 'weekly'
                    ? 'bg-white text-[#0A0A0A] border border-neutral-200'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                Weekly Trends
              </button>
              <button
                type="button"
                onClick={() => setChartView('monthly')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartView === 'monthly'
                    ? 'bg-white text-[#0A0A0A] border border-neutral-200'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                Monthly Volume
              </button>
              <button
                type="button"
                onClick={() => setChartView('conversion')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartView === 'conversion'
                    ? 'bg-white text-[#0A0A0A] border border-neutral-200'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                Conversion %
              </button>
            </div>
          </div>

          <div className="h-72 w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              {chartView === 'weekly' ? (
                <BarChart
                  data={execData?.weeklyTrends ?? []}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                  <XAxis
                    dataKey="week"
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
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="meetings" name="Meetings" fill="#D4D4D4" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="demos" name="Demos" fill="#0A0A0A" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="qualified" name="Qualified" fill="#FF6B1A" radius={[3, 3, 0, 0]} />
                </BarChart>
              ) : chartView === 'monthly' ? (
                <BarChart
                  data={MONTHLY_PERFORMANCE_DATA}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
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
                  <Bar dataKey="meetings" name="Total Meetings" fill="#D4D4D4" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="demos" name="Demonstrations" fill="#0A0A0A" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="qualified" name="Qualified Leads" fill="#FF6B1A" radius={[3, 3, 0, 0]} />
                </BarChart>
              ) : (
                <LineChart
                  data={MONTHLY_PERFORMANCE_DATA}
                  margin={{ top: 8, right: 16, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 12, fill: '#525252' }}
                    axisLine={{ stroke: '#E5E5E5' }}
                    tickLine={false}
                  />
                  <YAxis
                    unit="%"
                    domain={[30, 80]}
                    tick={{ fontSize: 12, fill: '#525252' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value) => [`${value}%`, 'Conversion Rate']}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="conversionRate"
                    name="Conversion Rate"
                    stroke="#FF6B1A"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: '#FF6B1A', strokeWidth: 0 }}
                    activeDot={{ r: 6, fill: '#0A0A0A' }}
                  />
                </LineChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recent Agent Activity */}
        <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-bold text-[#0A0A0A]">Recent Agent Activity</h3>
              <Link
                to="/dashboard/agent-analytics"
                className="text-xs font-semibold text-[#FF6B1A] hover:text-[#E55A0F] inline-flex items-center gap-1"
              >
                <span>Agent Telemetry</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="divide-y divide-neutral-200">
              {state.activities.slice(0, 5).map((activity) => (
                <div key={activity.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-semibold text-[#0A0A0A]">
                      {activity.action}
                    </span>
                    <span className="text-[11px] font-mono text-neutral-400 tabular-nums shrink-0">
                      {activity.timestamp}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600">{activity.target}</p>
                  <p className="text-xs text-neutral-500 mt-0.5">{activity.outcome}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-neutral-200 flex items-center justify-between text-xs">
            <span className="text-neutral-500">Configured Persona</span>
            <span className="font-semibold text-[#0A0A0A]">{state.agent.role}</span>
          </div>
        </div>
      </div>

      {/* Live Pipeline Stage Funnel + AI Agent vs Human Comparison */}
      {execData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-neutral-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-[#0A0A0A]">Live Lead Pipeline Stages</h3>
                <p className="text-xs text-neutral-500">Distribution across the 9 centralized CRM stages</p>
              </div>
              <Link
                to="/dashboard/leads"
                className="text-xs font-semibold text-[#FF6B1A] inline-flex items-center gap-1"
              >
                <span>Manage Pipeline</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={execData.stageFunnel.filter((s) => s.count > 0)}
                  margin={{ top: 8, right: 8, left: -18, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                  <XAxis
                    dataKey="stage"
                    tick={{ fontSize: 10, fill: '#525252' }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                    angle={-15}
                    textAnchor="end"
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Leads" fill="#0A0A0A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-neutral-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-[#0A0A0A]">AI Agent vs. Human Sales Team</h3>
                <p className="text-xs text-neutral-500">Objective comparison on qualification, explanation, and SLA</p>
              </div>
              <Link
                to="/dashboard/team-performance"
                className="text-xs font-semibold text-[#FF6B1A] inline-flex items-center gap-1"
              >
                <span>Team Scorecards</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={execData.agentVsHuman} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                  <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#525252' }} axisLine={false} tickLine={false} />
                  <YAxis unit="%" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="human" name="Human Reps" fill="#0A0A0A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="aiAgent" name="MetaMate AI" fill="#FF6B1A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Upcoming Meetings Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A]">Upcoming Meetings</h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Scheduled Google Meet sessions queued for MetaMate demonstration coverage
            </p>
          </div>
          <Link
            to="/dashboard/meetings"
            className="text-xs font-semibold text-[#0A0A0A] hover:text-[#FF6B1A] inline-flex items-center gap-1 transition-colors"
          >
            <span>View All Meetings</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {upcomingMeetings.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-semibold text-[#0A0A0A] mb-1">
              No upcoming demonstrations scheduled
            </p>
            <p className="text-xs text-neutral-500 mb-4">
              Add a Google Meet link to queue your next autonomous walkthrough.
            </p>
            <Link
              to="/dashboard/meetings"
              className="inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-[#0A0A0A] rounded-lg"
            >
              Add Meeting Link
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-[#FAFAFA] text-xs font-semibold text-neutral-500">
                  <th className="py-3 px-6">Company &amp; Contact</th>
                  <th className="py-3 px-4">Demonstration Focus</th>
                  <th className="py-3 px-4">Agent Role</th>
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-sm">
                {upcomingMeetings.map((mtg) => (
                  <tr key={mtg.id} className="hover:bg-[#FAFAFA] transition-colors">
                    <td className="py-4 px-6 whitespace-nowrap">
                      <p className="font-semibold text-[#0A0A0A]">{mtg.company}</p>
                      <p className="text-xs text-neutral-500">{mtg.contactName}</p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="text-sm text-[#0A0A0A] font-medium">{mtg.title}</p>
                      <p className="text-xs text-neutral-500">{mtg.focusModule}</p>
                    </td>
                    <td className="py-4 px-4 text-xs text-neutral-700 whitespace-nowrap">
                      {mtg.agentRole}
                    </td>
                    <td className="py-4 px-4 font-mono text-xs text-neutral-600 tabular-nums whitespace-nowrap">
                      {mtg.dateTime.replace('T', ' · ')} ({mtg.durationMinutes}m)
                    </td>
                    <td className="py-4 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyLink(mtg.id, mtg.meetLink)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-700 border border-neutral-200 hover:border-[#0A0A0A] rounded-md transition-colors"
                        >
                          {copiedId === mtg.id ? (
                            <Check className="w-3.5 h-3.5 text-green-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>Copy Link</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => updateMeetingStatus(mtg.id, 'Completed')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-200 hover:bg-[#0A0A0A] hover:text-white rounded-md transition-colors"
                        >
                          Mark Complete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { Download, RefreshCw, Users, Award, AlertCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  phase4Api,
  type ExecutiveOverviewData,
  type SalesRepRecord,
} from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';

export function TeamPerformancePage() {
  const { notify } = useApp();
  const [selectedTeam, setSelectedTeam] = useState<string>('All');
  const [teams, setTeams] = useState<string[]>(['All']);
  const [reps, setReps] = useState<SalesRepRecord[]>([]);
  const [overview, setOverview] = useState<ExecutiveOverviewData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);

  const loadData = async (teamFilter: string) => {
    setLoading(true);
    try {
      const [teamRes, overviewRes] = await Promise.all([
        phase4Api.getTeamPerformance(teamFilter),
        phase4Api.getExecutiveOverview(90),
      ]);
      setReps(teamRes.reps);
      setTeams(teamRes.teams);
      setOverview(overviewRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load team performance.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(selectedTeam);
  }, [selectedTeam]);

  const handleExport = async (format: 'PDF' | 'CSV' | 'Excel') => {
    setExporting(true);
    try {
      const { payload } = await phase4Api.compileReport('Sales Representative Performance Report', {
        dateRangeLabel: selectedTeam === 'All' ? 'All Teams · Last 90 Days' : `${selectedTeam} · Last 90 Days`,
      });
      exportReportInFormat(payload, format);
      notify(`Exported Sales Representative Performance Report (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const totalMeetings = reps.reduce((acc, r) => acc + r.meetingsConducted, 0);
  const totalWon = reps.reduce((acc, r) => acc + r.wonDeals, 0);
  const avgQualification = reps.length
    ? Math.round(reps.reduce((acc, r) => acc + r.qualificationRate, 0) / reps.length)
    : 0;
  const avgFollowUpSla = reps.length
    ? Math.round(reps.reduce((acc, r) => acc + r.followUpSlaRate, 0) / reps.length)
    : 0;

  const repChartData = reps.map((r) => ({
    name: r.name.split(' ')[0],
    Qualification: r.qualificationRate,
    Conversion: r.conversionRate,
    FollowUpSLA: r.followUpSlaRate,
  }));

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0A0A0A] tracking-tight">
            Human Sales Performance
          </h2>
          <p className="text-sm text-neutral-500 mt-0.5">
            Objective representative scorecards, qualification rates, objection handling, and AI agent benchmarks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData(selectedTeam)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:border-neutral-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('PDF')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('Excel')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:bg-[#FAFAFA] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('CSV')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:bg-[#FAFAFA] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Team Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-3">
        {teams.map((team) => {
          const active = selectedTeam === team;
          return (
            <button
              key={team}
              type="button"
              onClick={() => setSelectedTeam(team)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0A0A0A] text-white'
                  : 'bg-white text-neutral-600 border border-neutral-200 hover:text-[#0A0A0A]'
              }`}
            >
              {team}
            </button>
          );
        })}
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <p className="text-xs font-medium text-neutral-500">Meetings Conducted</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {totalMeetings}
          </p>
          <p className="text-xs text-neutral-500 mt-1">Across {reps.length} active reps</p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <p className="text-xs font-medium text-neutral-500">Avg Qualification Rate</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {avgQualification}%
          </p>
          <p className="text-xs text-neutral-500 mt-1">Verified discovery milestones</p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <p className="text-xs font-medium text-neutral-500">Closed-Won Deals</p>
          <p className="text-2xl font-bold text-[#FF6B1A] font-mono tabular-nums mt-2">
            {totalWon}
          </p>
          <p className="text-xs text-neutral-500 mt-1">Human-approved outcomes</p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <p className="text-xs font-medium text-neutral-500">Follow-Up Consistency</p>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {avgFollowUpSla}%
          </p>
          <p className="text-xs text-neutral-500 mt-1">Within 24h SLA window</p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#0A0A0A]">
                Representative Qualification & Conversion (%)
              </h3>
              <p className="text-xs text-neutral-500">
                Direct comparison of qualification rate, conversion rate, and follow-up SLA
              </p>
            </div>
            <Users className="w-4 h-4 text-neutral-400" />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={repChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#525252' }} axisLine={false} tickLine={false} />
                <YAxis unit="%" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5E5E5',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="Qualification" fill="#0A0A0A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Conversion" fill="#FF6B1A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="FollowUpSLA" name="Follow-Up SLA" fill="#A3A3A3" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#0A0A0A]">
                AI Agent vs. Human Sales Benchmark
              </h3>
              <p className="text-xs text-neutral-500">
                Measured performance across core meeting and discovery criteria
              </p>
            </div>
            <Award className="w-4 h-4 text-[#FF6B1A]" />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={overview?.agentVsHuman ?? []}
                margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#525252' }} axisLine={false} tickLine={false} />
                <YAxis unit="%" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5E5E5',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="human" name="Human Reps" fill="#0A0A0A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="aiAgent" name="MetaMate AI Agent" fill="#FF6B1A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Detailed Objective Scorecard Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Representative Scorecards</h3>
            <p className="text-xs text-neutral-500">
              All metrics derived objectively from stored meeting, qualification, and follow-up records.
            </p>
          </div>
          <span className="text-xs font-mono text-neutral-500">{reps.length} records</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FAFAFA] border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">
                <th className="py-3 px-4">Representative</th>
                <th className="py-3 px-3 text-right">Meetings</th>
                <th className="py-3 px-3 text-right">Qual %</th>
                <th className="py-3 px-3 text-right">Product Expl.</th>
                <th className="py-3 px-3 text-right">Objection Score</th>
                <th className="py-3 px-3 text-right">Engagement</th>
                <th className="py-3 px-3 text-right">Follow-Up SLA</th>
                <th className="py-3 px-3 text-right">Win %</th>
                <th className="py-3 px-4 text-right">Missed Opps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 text-sm">
              {reps.map((rep) => (
                <tr key={rep.id} className="hover:bg-[#FAFAFA] transition-colors">
                  <td className="py-3.5 px-4">
                    <p className="font-semibold text-[#0A0A0A]">{rep.name}</p>
                    <p className="text-xs text-neutral-500">
                      {rep.roleTitle} · {rep.team}
                    </p>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0A0A0A]">
                    {rep.meetingsConducted}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0A0A0A]">
                    {rep.qualificationRate}%
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0A0A0A]">
                    {rep.productExplanationScore}/100
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0A0A0A]">
                    {rep.objectionHandlingScore}/100
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0A0A0A]">
                    {rep.customerEngagementScore}/100
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0A0A0A]">
                    {rep.followUpSlaRate}%
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-[#FF6B1A]">
                    {rep.conversionRate}%
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-neutral-700">
                    {rep.missedOpportunities}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Coaching Observations & Common Mistakes */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <AlertCircle className="w-4 h-4 text-[#FF6B1A]" />
          <h3 className="text-sm font-semibold text-[#0A0A0A]">
            Coaching Opportunities & Common Conversation Gaps
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reps.map((rep) => (
            <div key={rep.id} className="border border-neutral-200 rounded-lg p-4 bg-[#FAFAFA]">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-sm font-semibold text-[#0A0A0A]">{rep.name}</p>
                <span className="text-xs font-mono text-neutral-500">
                  {rep.missedOpportunities} missed opps · {rep.periodLabel}
                </span>
              </div>
              <ul className="space-y-1.5 text-xs text-neutral-700">
                {rep.commonMistakes.map((mistake, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-[#FF6B1A] font-bold mt-0.5">•</span>
                    <span>{mistake}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

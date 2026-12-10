import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  Bot,
  Download,
  RefreshCw,
  ShieldAlert,
  Clock,
  Cpu,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { phase4Api, type AiAgentAnalyticsRecord } from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';

export function AgentAnalyticsPage() {
  const { notify } = useApp();
  const [analytics, setAnalytics] = useState<AiAgentAnalyticsRecord | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const data = await phase4Api.getAiAgentAnalytics();
      setAnalytics(data);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load AI agent analytics.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, []);

  const handleExport = async (format: 'PDF' | 'CSV' | 'Excel') => {
    setExporting(true);
    try {
      const { payload } = await phase4Api.compileReport('AI Agent Performance Report', {
        dateRangeLabel: 'Live SQLite Runtime Telemetry',
      });
      exportReportInFormat(payload, format);
      notify(`Exported AI Agent Performance Report (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const chartMetrics = analytics
    ? [
        { name: 'Meetings Attended', value: analytics.meetingsAttended },
        { name: 'Completed', value: analytics.meetingsCompleted },
        { name: 'Questions Answered', value: analytics.questionsAnswered },
        { name: 'Demos Run', value: analytics.demosConducted },
        { name: 'Actions OK', value: analytics.successfulBrowserActions },
        { name: 'Blocked/Failed', value: analytics.failedOrBlockedBrowserActions },
        { name: 'Human Escalations', value: analytics.humanInterventions },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0A0A0A] tracking-tight">
            AI Agent Performance & Telemetry
          </h2>
          <p className="text-sm text-neutral-500 mt-0.5">
            Live operational metrics from stored meetings, browser demonstrations, RAG answers, human escalations, and Gemini token cost.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAnalytics()}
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

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-neutral-500">Meeting Success Rate</p>
            <CheckCircle2 className="w-4 h-4 text-[#FF6B1A]" />
          </div>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {analytics ? `${analytics.meetingSuccessRate}%` : '—'}
          </p>
          <p className="text-xs text-neutral-500 mt-1 font-mono tabular-nums">
            {analytics
              ? `${analytics.meetingsCompleted} completed / ${analytics.meetingsAttended} attended`
              : 'Loading...'}
          </p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-neutral-500">Product Knowledge Accuracy</p>
            <Bot className="w-4 h-4 text-neutral-500" />
          </div>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {analytics ? `${analytics.productKnowledgeAccuracyPct}%` : '—'}
          </p>
          <p className="text-xs text-neutral-500 mt-1 font-mono tabular-nums">
            {analytics ? `${analytics.questionsAnswered} verified RAG answers` : 'Loading...'}
          </p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-neutral-500">Avg Response Latency</p>
            <Clock className="w-4 h-4 text-neutral-500" />
          </div>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {analytics ? `${analytics.avgResponseLatencyMs} ms` : '—'}
          </p>
          <p className="text-xs text-neutral-500 mt-1 font-mono tabular-nums">
            {analytics ? `${analytics.totalApiCalls} Gemini API calls` : 'Loading...'}
          </p>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-neutral-500">Estimated API Cost</p>
            <Cpu className="w-4 h-4 text-[#FF6B1A]" />
          </div>
          <p className="text-2xl font-bold text-[#0A0A0A] font-mono tabular-nums mt-2">
            {analytics ? `$${analytics.estimatedApiCostUsd.toFixed(4)}` : '—'}
          </p>
          <p className="text-xs text-neutral-500 mt-1 font-mono tabular-nums">
            {analytics ? `${analytics.totalTokens.toLocaleString()} total tokens` : 'Loading...'}
          </p>
        </div>
      </div>

      {/* Secondary Operational Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Demos Conducted</p>
          <p className="text-xl font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {analytics?.demosConducted ?? 0}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Browser Actions OK</p>
          <p className="text-xl font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {analytics?.successfulBrowserActions ?? 0}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Blocked / Failed Actions</p>
          <p className="text-xl font-bold font-mono tabular-nums text-[#FF6B1A] mt-1">
            {analytics?.failedOrBlockedBrowserActions ?? 0}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Human Interventions</p>
          <p className="text-xl font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {analytics?.humanInterventions ?? 0}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Unanswered Questions</p>
          <p className="text-xl font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {analytics?.unansweredQuestions ?? 0}
          </p>
        </div>
      </div>

      {/* Activity Volume Chart + Improvement Areas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-[#0A0A0A]">
              Autonomous Agent Activity Breakdown
            </h3>
            <p className="text-xs text-neutral-500">
              Verified counts across live meetings, demo steps, Q&A turns, and safety escalations
            </p>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartMetrics} margin={{ top: 8, right: 12, left: -16, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: '#525252' }}
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                  angle={-15}
                  textAnchor="end"
                />
                <YAxis tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5E5E5',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="value" name="Observed Count" fill="#0A0A0A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-sm font-semibold text-[#0A0A0A]">
                Detected Improvement Areas
              </h3>
            </div>
            <p className="text-xs text-neutral-500 mb-4">
              System-identified reliability and knowledge optimization priorities.
            </p>
            <ul className="space-y-3">
              {(analytics?.improvementAreas ?? []).map((item, idx) => (
                <li
                  key={idx}
                  className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200 text-xs text-neutral-700 leading-relaxed"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-5 pt-4 border-t border-neutral-200 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-neutral-600">
              <ShieldAlert className="w-3.5 h-3.5 text-[#FF6B1A]" />
              <span>Pending Human Approvals</span>
            </span>
            <span className="font-mono font-semibold text-[#0A0A0A]">
              {analytics?.pendingHumanApprovals ?? 0}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

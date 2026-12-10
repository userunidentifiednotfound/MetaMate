import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { AlertTriangle, ArrowUpRight, CheckCircle2, Download, Loader2, Sparkles } from 'lucide-react';
import {
  MONTHLY_PERFORMANCE_DATA,
  CONVERSION_FUNNEL_DATA,
  OBJECTION_ANALYSIS_DATA,
  ROLE_PERFORMANCE_DATA,
} from '../../data/seedData';
import { useApp } from '../../context/AppContext';
import { phase3Api } from '../../services/phase3Api';
import { phase4Api, type ExecutiveOverviewData } from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';
import type { SalesIntelAnalysisRecord } from '../../types/metamate';

export function SalesIntelligencePage() {
  const { state, notify } = useApp();
  const [aiAnalysis, setAiAnalysis] = useState<SalesIntelAnalysisRecord | null>(null);
  const [execData, setExecData] = useState<ExecutiveOverviewData | null>(null);
  const [rangeDays, setRangeDays] = useState<number>(90);
  const [isRunningAi, setIsRunningAi] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    phase3Api
      .getLatestSalesIntelligence()
      .then((res) => {
        if (res.analysis) setAiAnalysis(res.analysis);
      })
      .catch(() => {
        // Non-blocking initial load
      });
  }, []);

  useEffect(() => {
    phase4Api
      .getExecutiveOverview(rangeDays)
      .then((res) => setExecData(res))
      .catch(() => {});
  }, [rangeDays]);

  const handleExportProductReport = async (format: 'PDF' | 'Excel') => {
    setExporting(true);
    try {
      const { payload } = await phase4Api.compileReport('Product Interest Report', {
        dateRangeLabel: `Last ${rangeDays} Days`,
      });
      exportReportInFormat(payload, format);
      notify(`Exported Product Interest Report (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleRunGeminiAnalysis = async () => {
    setIsRunningAi(true);
    try {
      const res = await phase3Api.runSalesIntelligence({
        leads: state.leads.map((l) => ({
          company: l.company,
          status: l.status,
          score: l.score,
          requirements: l.requirements,
          summaryNote: l.summaryNote,
        })),
        reports: state.reports.map((r) => ({
          company: r.company,
          qualificationScore: r.qualificationScore,
          executiveSummary: r.executiveSummary,
        })),
      });
      setAiAnalysis(res.analysis);
      notify('Gemini Sales Intelligence analysis completed across meetings, transcripts, and leads.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sales intelligence analysis failed.', 'error');
    } finally {
      setIsRunningAi(false);
    }
  };

  const topOpportunities = [...state.leads]
    .filter((l) => l.status === 'Qualified' || l.status === 'In Review')
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  return (
    <div className="space-y-8">
      {/* Header & Gemini Analysis Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">Sales Analytics &amp; Intelligence</h2>
          <p className="text-sm text-neutral-600 mt-1">
            Analyze live transcripts, product demand, industry opportunities, meeting outcomes, recurring objections, and AI coaching insights.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-0.5 bg-white border border-neutral-200 rounded-lg">
            {[30, 90, 365].map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                  rangeDays === days ? 'bg-[#0A0A0A] text-white' : 'text-neutral-600'
                }`}
              >
                {days}d
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportProductReport('PDF')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-neutral-200 hover:border-[#0A0A0A] text-[#0A0A0A] rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Product PDF</span>
          </button>
          <Link
            to="/dashboard/live-monitor"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap"
          >
            <span>Self-Selling Mode</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#FF6B1A]" />
          </Link>
          <button
            type="button"
            onClick={handleRunGeminiAnalysis}
            disabled={isRunningAi}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#FF6B1A] hover:bg-[#E55A0F] text-white rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {isRunningAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>{isRunningAi ? 'Analyzing Workspace Data...' : 'Run Gemini Sales Intelligence'}</span>
          </button>
        </div>
      </div>

      {/* Live Gemini Sales Intelligence Output */}
      {aiAnalysis && (
        <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-neutral-200">
            <div>
              <p className="text-xs font-mono uppercase text-[#FF6B1A]">
                Gemini Autonomous Revenue Intelligence
              </p>
              <h3 className="text-base font-bold text-[#0A0A0A] mt-0.5">
                Executive Pipeline &amp; Conversation Analysis
              </h3>
            </div>
            <span className="text-xs font-mono text-neutral-500">
              Generated {new Date(aiAnalysis.generatedAt).toLocaleString()}
            </span>
          </div>

          <p className="text-sm text-neutral-800 leading-relaxed">{aiAnalysis.executiveSummary}</p>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2.5">
              <p className="font-mono uppercase text-[11px] font-semibold text-[#0A0A0A]">
                Buying Signals Surfaced
              </p>
              {aiAnalysis.buyingSignals.map((item, idx) => (
                <div key={idx} className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0A0A0A]">{item.company}</span>
                    <span className="font-mono text-[10px] text-green-700">{item.strength}</span>
                  </div>
                  <p className="text-neutral-600">{item.signal}</p>
                </div>
              ))}
            </div>

            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2.5">
              <p className="font-mono uppercase text-[11px] font-semibold text-[#0A0A0A]">
                Lost / At-Risk Opportunities
              </p>
              {aiAnalysis.lostOpportunities.map((item, idx) => (
                <div key={idx} className="space-y-0.5">
                  <div className="flex items-center gap-1.5 font-semibold text-[#0A0A0A]">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                    <span>{item.company}</span>
                  </div>
                  <p className="text-neutral-600">{item.riskReason}</p>
                  <p className="text-neutral-800 font-medium">Recovery: {item.recoveryAction}</p>
                </div>
              ))}
            </div>

            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2.5">
              <p className="font-mono uppercase text-[11px] font-semibold text-[#0A0A0A]">
                Missed Follow-Ups &amp; Action Gaps
              </p>
              {aiAnalysis.missedFollowUps.map((item, idx) => (
                <div key={idx} className="space-y-0.5">
                  <p className="font-semibold text-[#0A0A0A]">{item.account}</p>
                  <p className="text-neutral-600">{item.gap}</p>
                  <p className="text-[#FF6B1A] font-medium">Next: {item.nextStep}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs pt-2">
            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2">
              <p className="font-mono uppercase text-[11px] font-semibold text-[#0A0A0A]">
                Conversion Patterns
              </p>
              <ul className="space-y-1.5 text-neutral-700">
                {aiAnalysis.conversionPatterns.map((p, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2">
              <p className="font-mono uppercase text-[11px] font-semibold text-[#0A0A0A]">
                AI Sales Coaching Insights
              </p>
              <ul className="space-y-1.5 text-neutral-700">
                {aiAnalysis.coachingInsights.map((c, i) => (
                  <li key={i}>• {c}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Top Row: Sales Performance + Lead Conversion Funnel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Monthly Sales Performance */}
        <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-bold text-[#0A0A0A]">
                Demonstration to Qualification Velocity
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Six-month breakdown of total meetings, live demos, and qualified hand-offs
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-neutral-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#0A0A0A] rounded-xs inline-block" />
                Demos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#FF6B1A] rounded-xs inline-block" />
                Qualified
              </span>
            </div>
          </div>

          <div className="h-72 w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={MONTHLY_PERFORMANCE_DATA}
                margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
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
                <Bar dataKey="demos" name="Demos Delivered" fill="#0A0A0A" radius={[3, 3, 0, 0]} />
                <Bar
                  dataKey="qualified"
                  name="Qualified Leads"
                  fill="#FF6B1A"
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Lead Conversion Funnel */}
        <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A] mb-1">Lead Conversion Funnel</h3>
            <p className="text-xs text-neutral-500 mb-6">
              Stage-by-stage progression across quarterly AI-handled sessions
            </p>

            <div className="space-y-4">
              {CONVERSION_FUNNEL_DATA.map((stage, idx) => (
                <div key={stage.stage}>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-[#0A0A0A]">{stage.stage}</span>
                    <span className="font-mono text-neutral-600 tabular-nums">
                      {stage.count} ({stage.rate}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-[#FAFAFA] border border-neutral-200 rounded-xs overflow-hidden">
                    <div
                      className={idx >= 3 ? 'h-full bg-[#FF6B1A]' : 'h-full bg-[#0A0A0A]'}
                      style={{ width: `${stage.rate}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-neutral-200 flex items-center justify-between text-xs">
            <span className="text-neutral-500">End-to-End Hand-Off Yield</span>
            <span className="font-mono font-bold text-[#0A0A0A] tabular-nums">36.5%</span>
          </div>
        </div>
      </div>

      {/* Middle Row: Objection Analysis + Agent Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Objection Analysis */}
        <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6">
          <h3 className="text-base font-bold text-[#0A0A0A] mb-1">Objection Analysis</h3>
          <p className="text-xs text-neutral-500 mb-5">
            Most frequent prospect questions captured during live walkthroughs with agent
            resolution rates
          </p>

          <div className="divide-y divide-neutral-200">
            {OBJECTION_ANALYSIS_DATA.map((obj) => (
              <div key={obj.topic} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <h4 className="text-sm font-bold text-[#0A0A0A]">{obj.topic}</h4>
                  <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                    <span className="text-neutral-500">{obj.frequency}% of calls</span>
                    <span className="text-green-700 font-semibold">
                      {obj.resolutionRate}% resolved
                    </span>
                  </div>
                </div>
                <p className="text-xs text-neutral-600 leading-relaxed">
                  {obj.recommendedResponse}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Agent Performance by Role */}
        <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A] mb-1">
              Agent Performance by Persona
            </h3>
            <p className="text-xs text-neutral-500 mb-5">
              Qualification score and conversion effectiveness across configured agent roles
            </p>

            <div className="h-52 w-full mb-5">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={ROLE_PERFORMANCE_DATA}
                  layout="vertical"
                  margin={{ top: 0, right: 16, left: 10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: '#525252' }}
                    axisLine={{ stroke: '#E5E5E5' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="role"
                    width={118}
                    tick={{ fontSize: 11, fill: '#0A0A0A' }}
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
                  <Bar
                    dataKey="avgScore"
                    name="Avg Lead Score"
                    fill="#0A0A0A"
                    radius={[0, 3, 3, 0]}
                    barSize={14}
                  />
                  <Bar
                    dataKey="conversion"
                    name="Conversion %"
                    fill="#FF6B1A"
                    radius={[0, 3, 3, 0]}
                    barSize={14}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pt-4 border-t border-neutral-200 grid grid-cols-3 gap-2 text-center">
            {ROLE_PERFORMANCE_DATA.map((row) => (
              <div key={row.role} className="p-2 bg-[#FAFAFA] rounded-lg border border-neutral-200">
                <p className="text-[11px] text-neutral-500 truncate">{row.role}</p>
                <p className="text-sm font-bold font-mono text-[#0A0A0A] tabular-nums mt-0.5">
                  {row.demos} demos
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Phase 4 Live SQLite Analytics: Product Interest, Industry Opportunities & Meeting Outcomes */}
      {execData && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-neutral-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-[#0A0A0A]">Product-Wise Interest</h3>
            <p className="text-xs text-neutral-500 mt-0.5 mb-4">
              Most requested modules across CRM leads and reports
            </p>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={execData.productInterest}
                  layout="vertical"
                  margin={{ top: 0, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="product" width={115} tick={{ fontSize: 10, fill: '#0A0A0A' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Prospects" fill="#FF6B1A" radius={[0, 3, 3, 0]} barSize={14} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-neutral-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-[#0A0A0A]">Industry-Wise Opportunities</h3>
            <p className="text-xs text-neutral-500 mt-0.5 mb-4">
              Active opportunities and average lead score by vertical
            </p>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={execData.industryOpportunities}
                  margin={{ top: 4, right: 8, left: -20, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                  <XAxis
                    dataKey="industry"
                    tick={{ fontSize: 10, fill: '#525252' }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                    angle={-15}
                    textAnchor="end"
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="opportunities" name="Opportunities" fill="#0A0A0A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-neutral-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-[#0A0A0A]">Meeting Outcome Distribution</h3>
            <p className="text-xs text-neutral-500 mt-0.5 mb-4">
              Live status breakdown across stored meetings ({rangeDays}d)
            </p>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={execData.meetingOutcomes}
                  margin={{ top: 4, right: 8, left: -20, bottom: 16 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECECEC" vertical={false} />
                  <XAxis dataKey="outcome" tick={{ fontSize: 11, fill: '#525252' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Sessions" fill="#737373" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Sales Opportunity Insights */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-neutral-200">
          <h3 className="text-base font-bold text-[#0A0A0A]">Sales Opportunity Insights</h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            Highest-priority accounts surfaced from recent qualification scores and buyer signals
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-neutral-200">
          {topOpportunities.map((lead, idx) => (
            <div
              key={lead.id}
              className={`p-6 ${idx >= 2 ? 'border-t border-neutral-200' : ''}`}
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <div>
                  <h4 className="text-sm font-bold text-[#0A0A0A]">{lead.company}</h4>
                  <p className="text-xs text-neutral-500">
                    {lead.contactName} · {lead.contactRole} · {lead.estimatedTimeline}
                  </p>
                </div>
                <span className="font-mono text-sm font-bold text-[#FF6B1A] tabular-nums">
                  {lead.score}/100
                </span>
              </div>
              <p className="text-xs text-neutral-700 leading-relaxed mb-3">{lead.summaryNote}</p>
              <p className="text-xs text-neutral-500">
                Key need: <span className="text-[#0A0A0A]">{lead.requirements[0]}</span>
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

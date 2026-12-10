import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  FileText,
  Check,
  Sparkles,
  Loader2,
  ChevronDown,
  ChevronUp,
  CalendarClock,
  FileSpreadsheet,
  AlertCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { Meeting, ReportCategory } from '../../types/metamate';
import { phase2Api } from '../../services/phase2Api';
import { phase4Api, type MeetingReportRecord } from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';

export function ReportsPage() {
  const { state, notify, exportReportCsv, exportAllReportsCsv, exportReportDocument } = useApp();
  const [activeTab, setActiveTab] = useState<'phase4' | 'archive'>('phase4');

  // Phase 4 Auto-Generated SQLite Meeting Reports
  const [meetingReports, setMeetingReports] = useState<MeetingReportRecord[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [selectedMeetingReportId, setSelectedMeetingReportId] = useState<string>('');
  const [targetMeetingId, setTargetMeetingId] = useState<string>('');
  const [generating, setGenerating] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [showTranscript, setShowTranscript] = useState<boolean>(false);
  const [summaryMode, setSummaryMode] = useState<'executive' | 'detailed'>('executive');

  // Legacy Archive Filter State
  const [categoryFilter, setCategoryFilter] = useState<'All' | ReportCategory>('All');
  const [selectedArchiveId, setSelectedArchiveId] = useState<string>(state.reports[0]?.id ?? '');

  const loadPhase4Reports = async () => {
    try {
      const [repRes, mtgRes] = await Promise.all([
        phase4Api.listMeetingReports(),
        phase2Api.getMeetings(),
      ]);
      setMeetingReports(repRes.reports);
      setMeetings(mtgRes.meetings);
      if (repRes.reports.length > 0 && !selectedMeetingReportId) {
        setSelectedMeetingReportId(repRes.reports[0].id);
      }
      if (mtgRes.meetings.length > 0 && !targetMeetingId) {
        setTargetMeetingId(mtgRes.meetings[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load meeting reports.', 'error');
    }
  };

  useEffect(() => {
    void loadPhase4Reports();
  }, []);

  const handleGenerateForMeeting = async () => {
    if (!targetMeetingId) return;
    setGenerating(true);
    try {
      const { report } = await phase4Api.generateMeetingReport(targetMeetingId);
      setMeetingReports((prev) => [report, ...prev.filter((r) => r.id !== report.id)]);
      setSelectedMeetingReportId(report.id);
      notify(`Generated structured AI meeting report for ${report.companyName}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Report generation failed.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleExportMeetingReport = async (
    report: MeetingReportRecord,
    format: 'PDF' | 'Excel' | 'CSV'
  ) => {
    setExporting(true);
    try {
      const { payload } = await phase4Api.compileReport('Individual Meeting Report', {
        meetingId: report.meetingId,
        dateRangeLabel: report.meetingDate,
      });
      exportReportInFormat(payload, format);
      notify(`Exported ${report.meetingTitle} (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const activeMeetingReport =
    meetingReports.find((r) => r.id === selectedMeetingReportId) ?? meetingReports[0] ?? null;

  const filteredArchive =
    categoryFilter === 'All'
      ? state.reports
      : state.reports.filter((r) => r.category === categoryFilter);

  const activeArchiveReport =
    filteredArchive.find((r) => r.id === selectedArchiveId) ?? filteredArchive[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">
            Automatic Meeting Reports &amp; AI Sales Analysis
          </h2>
          <p className="text-sm text-neutral-600 mt-1">
            Auto-generated post-meeting reports with transcripts, objection audits, transparent conversion scoring, and branded PDF/Excel/CSV exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/dashboard/report-scheduler"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-200 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <CalendarClock className="w-3.5 h-3.5 text-[#FF6B1A]" />
            <span>8-Report Studio &amp; Scheduler</span>
          </Link>
          <button
            type="button"
            onClick={exportAllReportsCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-200 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Archive CSV</span>
          </button>
        </div>
      </div>

      {/* Mode Switcher + On-Demand Gemini Meeting Report Generator */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-white border border-neutral-200 rounded-xl p-4">
        <div className="inline-flex items-center gap-1 p-1 bg-[#FAFAFA] border border-neutral-200 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('phase4')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'phase4'
                ? 'bg-[#0A0A0A] text-white'
                : 'text-neutral-600 hover:text-[#0A0A0A]'
            }`}
          >
            AI Meeting Reports ({meetingReports.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('archive')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'archive'
                ? 'bg-[#0A0A0A] text-white'
                : 'text-neutral-600 hover:text-[#0A0A0A]'
            }`}
          >
            Workspace Brief Archive ({state.reports.length})
          </button>
        </div>

        {activeTab === 'phase4' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={targetMeetingId}
              onChange={(e) => setTargetMeetingId(e.target.value)}
              className="px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A] max-w-xs"
            >
              {meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.company} — {m.title} ({m.status})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={generating || !targetMeetingId}
              onClick={() => void handleGenerateForMeeting()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {generating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{generating ? 'Generating AI Report...' : 'Generate Meeting Report'}</span>
            </button>
          </div>
        )}
      </div>

      {/* PHASE 4 AUTO-GENERATED MEETING REPORTS VIEW */}
      {activeTab === 'phase4' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Master List */}
          <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl divide-y divide-neutral-200 overflow-hidden">
            {meetingReports.length === 0 ? (
              <div className="p-8 text-center text-sm text-neutral-500">
                No AI meeting reports yet. Complete a meeting or click &quot;Generate Meeting Report&quot; above.
              </div>
            ) : (
              meetingReports.map((rep) => {
                const selected = activeMeetingReport?.id === rep.id;
                return (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => {
                      setSelectedMeetingReportId(rep.id);
                      setShowTranscript(false);
                    }}
                    className={`w-full text-left p-4 transition-colors block ${
                      selected ? 'bg-[#FFF4ED]' : 'bg-white hover:bg-[#FAFAFA]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                      <span className="font-semibold text-[#FF6B1A] truncate">{rep.companyName}</span>
                      <span className="font-mono text-neutral-500 shrink-0">{rep.durationMinutes}m</span>
                    </div>
                    <h3 className="text-sm font-bold text-[#0A0A0A] leading-snug">
                      {rep.meetingTitle}
                    </h3>
                    <div className="mt-2 flex items-center justify-between text-xs text-neutral-500">
                      <span className="font-mono">{rep.meetingDate.slice(0, 10)}</span>
                      <span className="font-mono font-semibold text-[#0A0A0A]">
                        {rep.salesAnalysis.conversionProbabilityPct}% conv.
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Detailed Inspector (17 Meeting Fields + 11 AI Sales Analysis Fields) */}
          <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-6 space-y-6">
            {!activeMeetingReport ? (
              <div className="py-12 text-center text-sm text-neutral-500">
                Select a meeting report to inspect executive summary, sales analysis, and transcript.
              </div>
            ) : (
              <>
                {/* Title & Export Buttons */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-neutral-200">
                  <div>
                    <p className="text-xs font-mono text-neutral-500">
                      {activeMeetingReport.companyName} · {activeMeetingReport.meetingDate} ·{' '}
                      {activeMeetingReport.durationMinutes} min · {activeMeetingReport.generationSource}
                    </p>
                    <h3 className="text-xl font-bold text-[#0A0A0A] mt-1">
                      {activeMeetingReport.meetingTitle}
                    </h3>
                    <p className="text-xs text-neutral-600 mt-1">
                      Prospect: <strong className="text-[#0A0A0A]">{activeMeetingReport.prospectName}</strong>{' '}
                      ({activeMeetingReport.prospectEmail || 'Email not disclosed'})
                    </p>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Participants: {activeMeetingReport.participants.join(', ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleExportMeetingReport(activeMeetingReport, 'PDF')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleExportMeetingReport(activeMeetingReport, 'Excel')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleExportMeetingReport(activeMeetingReport, 'CSV')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-200 hover:border-[#0A0A0A] rounded-lg whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>

                {/* Executive vs Detailed Summary Toggle */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center p-0.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setSummaryMode('executive')}
                        className={`px-3 py-1 text-xs font-semibold rounded-md ${
                          summaryMode === 'executive'
                            ? 'bg-white text-[#0A0A0A] border border-neutral-200'
                            : 'text-neutral-500'
                        }`}
                      >
                        Concise Executive Summary
                      </button>
                      <button
                        type="button"
                        onClick={() => setSummaryMode('detailed')}
                        className={`px-3 py-1 text-xs font-semibold rounded-md ${
                          summaryMode === 'detailed'
                            ? 'bg-white text-[#0A0A0A] border border-neutral-200'
                            : 'text-neutral-500'
                        }`}
                      >
                        Detailed Meeting Narrative
                      </button>
                    </div>
                    <span className="text-xs font-mono text-neutral-600">
                      Sentiment: <strong className="text-[#0A0A0A]">{activeMeetingReport.customerSentiment}</strong>
                    </span>
                  </div>
                  <p className="text-sm text-neutral-700 leading-relaxed bg-[#FAFAFA] border border-neutral-200 rounded-lg p-4">
                    {summaryMode === 'executive'
                      ? activeMeetingReport.executiveSummary
                      : activeMeetingReport.detailedSummary}
                  </p>
                </div>

                {/* Module 2: AI Sales Analysis (11 Fields — Never Fabricates Budget/Deal Value) */}
                <div className="border border-neutral-200 rounded-xl p-5 space-y-4 bg-[#FAFAFA]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
                    <div>
                      <p className="text-[11px] font-mono uppercase font-semibold text-[#FF6B1A]">
                        Module 2 · AI Sales Analysis (Advisory)
                      </p>
                      <h4 className="text-sm font-bold text-[#0A0A0A]">
                        Qualification, Budget Disclosure &amp; Conversion Reasoning
                      </h4>
                    </div>
                    <span className="font-mono text-lg font-bold text-[#FF6B1A] tabular-nums">
                      {activeMeetingReport.salesAnalysis.conversionProbabilityPct}% Conversion Prob.
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div className="bg-white border border-neutral-200 rounded-lg p-3">
                      <p className="text-neutral-500">Lead Quality</p>
                      <p className="font-semibold text-[#0A0A0A] mt-0.5">
                        {activeMeetingReport.salesAnalysis.leadQuality}
                      </p>
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-lg p-3">
                      <p className="text-neutral-500">Customer Interest</p>
                      <p className="font-semibold text-[#0A0A0A] mt-0.5">
                        {activeMeetingReport.salesAnalysis.customerInterest}
                      </p>
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-lg p-3">
                      <p className="text-neutral-500">Purchase Intent</p>
                      <p className="font-semibold text-[#0A0A0A] mt-0.5">
                        {activeMeetingReport.salesAnalysis.purchaseIntent}
                      </p>
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-lg p-3">
                      <p className="text-neutral-500">Disclosed Budget</p>
                      <p className="font-semibold text-[#0A0A0A] mt-0.5">
                        {activeMeetingReport.salesAnalysis.budgetInformation}
                      </p>
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-lg p-3">
                      <p className="text-neutral-500">Decision Authority</p>
                      <p className="font-semibold text-[#0A0A0A] mt-0.5">
                        {activeMeetingReport.salesAnalysis.decisionMakingAuthority}
                      </p>
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-lg p-3">
                      <p className="text-neutral-500">Potential Deal Value</p>
                      <p className="font-semibold text-[#0A0A0A] mt-0.5">
                        {activeMeetingReport.salesAnalysis.potentialDealValue}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-neutral-200 rounded-lg p-3.5 text-xs">
                    <p className="font-semibold text-[#0A0A0A] mb-1">Transparent Conversion Reasoning</p>
                    <p className="text-neutral-700 leading-relaxed">
                      {activeMeetingReport.salesAnalysis.conversionReasoning}
                    </p>
                  </div>
                </div>

                {/* Structured 17-Field Breakdown Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                  <div className="space-y-2">
                    <h4 className="font-semibold text-[#0A0A0A] uppercase tracking-wider text-[11px]">
                      Prospect Requirements
                    </h4>
                    <ul className="space-y-1.5 text-neutral-700">
                      {activeMeetingReport.requirements.map((item, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-semibold text-[#0A0A0A] uppercase tracking-wider text-[11px]">
                      Buying Signals Detected
                    </h4>
                    <ul className="space-y-1.5 text-neutral-700">
                      {activeMeetingReport.buyingSignals.map((item, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-semibold text-[#0A0A0A] uppercase tracking-wider text-[11px]">
                      Features Demonstrated &amp; Products Discussed
                    </h4>
                    <p className="text-neutral-700">
                      <strong>Products:</strong> {activeMeetingReport.productsDiscussed.join(', ') || 'None noted'}
                    </p>
                    <p className="text-neutral-700">
                      <strong>Pricing Discussed:</strong> {activeMeetingReport.pricingDiscussed}
                    </p>
                    <ul className="space-y-1 text-neutral-600 pt-1">
                      {activeMeetingReport.featuresDemonstrated.map((f, i) => (
                        <li key={i}>• {f}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-semibold text-[#0A0A0A] uppercase tracking-wider text-[11px]">
                      Objections, Competitors &amp; Unresolved Questions
                    </h4>
                    <p className="text-neutral-700">
                      <strong>Competitors:</strong>{' '}
                      {activeMeetingReport.competitorMentions.length
                        ? activeMeetingReport.competitorMentions.join(', ')
                        : 'None mentioned'}
                    </p>
                    <ul className="space-y-1 text-neutral-700">
                      {activeMeetingReport.objectionsRaised.map((o, i) => (
                        <li key={i}>• Objection: {o}</li>
                      ))}
                      {activeMeetingReport.unresolvedQuestions.map((u, i) => (
                        <li key={`u-${i}`} className="text-[#FF6B1A]">
                          • Unresolved: {u}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Questions Asked & Follow-Up Recommendations */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-neutral-200 text-xs">
                  <div>
                    <h4 className="font-semibold text-neutral-500 uppercase tracking-wider text-[11px] mb-2">
                      Questions Asked
                    </h4>
                    <ul className="space-y-1.5 text-neutral-700">
                      {activeMeetingReport.questionsAsked.map((q, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="font-mono text-neutral-400">0{i + 1}.</span>
                          <span>{q}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h4 className="font-semibold text-neutral-500 uppercase tracking-wider text-[11px] mb-2">
                      Follow-Up Recommendations (Human Approval Required)
                    </h4>
                    <ul className="space-y-1.5 text-neutral-700">
                      {activeMeetingReport.followUpRecommendations.map((rec, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                          <span>{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Missing Information Disclosure */}
                {activeMeetingReport.missingFields.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 flex items-start gap-2 text-xs text-neutral-600">
                    <AlertCircle className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
                    <div>
                      <strong className="text-[#0A0A0A]">Missing / Undisclosed Data Noted:</strong>{' '}
                      {activeMeetingReport.missingFields.join(' · ')}
                    </div>
                  </div>
                )}

                {/* Complete Transcript Accordion */}
                <div className="border border-neutral-200 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowTranscript((prev) => !prev)}
                    className="w-full px-4 py-3 bg-[#FAFAFA] flex items-center justify-between text-xs font-semibold text-[#0A0A0A]"
                  >
                    <span>
                      Complete Meeting Transcript ({activeMeetingReport.transcript.length} recorded turns)
                    </span>
                    {showTranscript ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                  {showTranscript && (
                    <div className="p-4 space-y-2.5 max-h-72 overflow-y-auto bg-white text-xs">
                      {activeMeetingReport.transcript.length === 0 ? (
                        <p className="text-neutral-500">
                          No live transcript turns were captured for this session.
                        </p>
                      ) : (
                        activeMeetingReport.transcript.map((turn, idx) => (
                          <div key={idx} className="pb-2 border-b border-neutral-100 last:border-b-0">
                            <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-0.5">
                              <span className="font-semibold text-[#0A0A0A]">
                                {turn.speaker} ({turn.speakerRole})
                              </span>
                              <span className="font-mono">
                                {turn.createdAt ? new Date(turn.createdAt).toLocaleTimeString() : ''}
                              </span>
                            </div>
                            <p className="text-neutral-700 leading-relaxed">{turn.text}</p>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* PRESERVED PHASE 1 WORKSPACE BRIEF ARCHIVE */
        <div className="space-y-5">
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-neutral-200 rounded-lg overflow-x-auto max-w-full">
            {(
              ['All', 'Meeting Summary', 'Demonstration Report', 'Lead Qualification'] as const
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  categoryFilter === cat
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-neutral-600 hover:text-[#0A0A0A]'
                }`}
              >
                {cat === 'All' ? 'All Reports' : `${cat}s`}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl divide-y divide-neutral-200 overflow-hidden">
              {filteredArchive.map((report) => {
                const selected = activeArchiveReport?.id === report.id;
                return (
                  <button
                    key={report.id}
                    type="button"
                    onClick={() => setSelectedArchiveId(report.id)}
                    className={`w-full text-left p-5 transition-colors block ${
                      selected ? 'bg-[#FFF4ED]' : 'bg-white hover:bg-[#FAFAFA]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-neutral-500 mb-1">
                      <span className="font-medium text-[#FF6B1A]">{report.category}</span>
                      <span className="font-mono tabular-nums">{report.durationLabel}</span>
                    </div>
                    <h3 className="text-sm font-bold text-[#0A0A0A] leading-snug">{report.title}</h3>
                    <div className="mt-2 flex items-center justify-between text-xs text-neutral-500">
                      <span>{report.createdAt}</span>
                      <span className="font-mono font-semibold text-[#0A0A0A] tabular-nums">
                        Score {report.qualificationScore}/100
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6 sm:p-7">
              {activeArchiveReport && (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-neutral-200">
                    <div>
                      <p className="text-xs font-medium text-neutral-500">
                        {activeArchiveReport.category} · {activeArchiveReport.company} ·{' '}
                        {activeArchiveReport.createdAt}
                      </p>
                      <h3 className="text-xl font-bold text-[#0A0A0A] mt-1">
                        {activeArchiveReport.title}
                      </h3>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => exportReportCsv(activeArchiveReport)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-300 hover:border-[#0A0A0A] rounded-lg whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => exportReportDocument(activeArchiveReport)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Export PDF Brief</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-sm text-neutral-700 leading-relaxed">
                    {activeArchiveReport.executiveSummary}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-neutral-200">
                    <div>
                      <h4 className="text-xs font-semibold text-neutral-500 mb-2">Key Findings</h4>
                      <ul className="space-y-2 text-xs text-neutral-700">
                        {activeArchiveReport.keyFindings.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <Check className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-neutral-500 mb-2">
                        Recommended Next Actions
                      </h4>
                      <ul className="space-y-2 text-xs text-neutral-700">
                        {activeArchiveReport.recommendedActions.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


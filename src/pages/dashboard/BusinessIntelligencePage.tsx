import React, { useState } from 'react';
import {
  Sparkles,
  Send,
  FileCheck2,
  Lightbulb,
  AlertCircle,
  Database,
  Loader2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { phase4Api, type BiAnalystAnswer } from '../../services/phase4Api';

const PRESET_QUESTIONS = [
  'How many meetings did we have this month?',
  'Which prospects are most likely to convert?',
  'What are the top customer objections?',
  'Which features are prospects asking for most?',
  'Which sales representative has the highest conversion rate?',
  'How effective is the AI agent compared to human reps?',
  'Which leads need urgent follow-up?',
  'What industries show the highest buying interest?',
  'Which deals are stuck and why?',
];

export function BusinessIntelligencePage() {
  const { notify } = useApp();
  const [question, setQuestion] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [history, setHistory] = useState<BiAnalystAnswer[]>([]);
  const [activeAnswer, setActiveAnswer] = useState<BiAnalystAnswer | null>(null);

  const askQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setQuestion(trimmed);
    try {
      const result = await phase4Api.askBiAnalyst(trimmed);
      setActiveAnswer(result);
      setHistory((prev) => [result, ...prev.slice(0, 9)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'BI Analyst query failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void askQuestion(question);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0A0A0A] tracking-tight">
            AI Business Intelligence Analyst
          </h2>
          <p className="text-sm text-neutral-500 mt-0.5">
            Ask management questions directly against stored meetings, CRM leads, sales rep scorecards, and AI agent telemetry.
          </p>
        </div>
        <div className="text-xs text-neutral-600 bg-white border border-neutral-200 px-3 py-2 rounded-lg shrink-0">
          Grounded strictly in verified SQLite records · Zero fabricated figures
        </div>
      </div>

      {/* Query Console */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Sparkles className="w-4 h-4 text-[#FF6B1A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask MetaMate BI Analyst about conversion rates, objections, rep performance, or stuck deals..."
              className="w-full pl-10 pr-4 py-2.5 text-sm text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-200 rounded-lg focus:outline-none focus:border-[#0A0A0A]"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{loading ? 'Analyzing Records...' : 'Analyze Data'}</span>
          </button>
        </form>

        {/* Quick Executive Questions */}
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2">
            Executive Question Templates
          </p>
          <div className="flex flex-wrap gap-2">
            {PRESET_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void askQuestion(q)}
                className="text-left text-xs px-3 py-1.5 rounded-md bg-[#FAFAFA] hover:bg-neutral-100 text-neutral-700 border border-neutral-200 transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Answer Display */}
      {activeAnswer ? (
        <div className="space-y-5">
          {/* Executive Summary Card */}
          <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
              <h3 className="text-base font-bold text-[#0A0A0A]">{activeAnswer.question}</h3>
              <span className="text-xs font-mono text-neutral-500">
                Analyzed {new Date(activeAnswer.generatedAt).toLocaleString()}
              </span>
            </div>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#FF6B1A] mb-1.5">
                Executive Answer
              </p>
              <p className="text-sm text-[#0A0A0A] leading-relaxed whitespace-pre-line">
                {activeAnswer.executiveAnswer}
              </p>
            </div>

            <div className="p-4 rounded-lg bg-[#FAFAFA] border border-neutral-200">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                Transparent Reasoning
              </p>
              <p className="text-xs text-neutral-700 leading-relaxed">{activeAnswer.reasoning}</p>
            </div>
          </div>

          {/* Verified Facts vs AI Recommendations (Strictly Separated) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-neutral-200 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <FileCheck2 className="w-4 h-4 text-[#0A0A0A]" />
                <h4 className="text-sm font-semibold text-[#0A0A0A]">
                  Verified Stored Facts
                </h4>
              </div>
              <ul className="space-y-2 text-xs text-neutral-700">
                {activeAnswer.verifiedFacts.map((fact, idx) => (
                  <li key={idx} className="flex items-start gap-2 p-2.5 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                    <span className="font-mono text-[11px] font-bold text-[#0A0A0A]">0{idx + 1}</span>
                    <span>{fact}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white border border-neutral-200 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-[#FF6B1A]" />
                  <h4 className="text-sm font-semibold text-[#0A0A0A]">
                    AI Recommendations (Advisory Only)
                  </h4>
                </div>
                <span className="text-[11px] font-mono text-neutral-500">Human approval required</span>
              </div>
              <ul className="space-y-2 text-xs text-neutral-700">
                {activeAnswer.aiRecommendations.map((rec, idx) => (
                  <li key={idx} className="flex items-start gap-2 p-2.5 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                    <span className="text-[#FF6B1A] font-bold">•</span>
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Supporting Record Citations & Data Gaps */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center gap-2">
                <Database className="w-4 h-4 text-neutral-500" />
                <h4 className="text-sm font-semibold text-[#0A0A0A]">
                  Supporting Database Citations
                </h4>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAFAFA] border-b border-neutral-200 text-neutral-500 uppercase text-[11px]">
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-3">Record ID</th>
                      <th className="py-2.5 px-3">Entity</th>
                      <th className="py-2.5 px-4 text-right">Observed Metric</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {activeAnswer.supportingRecords.map((rec, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-4 font-medium text-neutral-700">{rec.recordType}</td>
                        <td className="py-2.5 px-3 font-mono text-neutral-500">{rec.recordId}</td>
                        <td className="py-2.5 px-3 font-semibold text-[#0A0A0A]">{rec.label}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-[#0A0A0A]">{rec.metric}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-neutral-200 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle className="w-4 h-4 text-neutral-500" />
                <h4 className="text-sm font-semibold text-[#0A0A0A]">Data Gaps Noted</h4>
              </div>
              {activeAnswer.dataGapsNoted.length > 0 ? (
                <ul className="space-y-2 text-xs text-neutral-600">
                  {activeAnswer.dataGapsNoted.map((gap, idx) => (
                    <li key={idx} className="p-2.5 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                      {gap}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-neutral-500">
                  All fields referenced in this query were present in stored records.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <Sparkles className="w-7 h-7 text-[#FF6B1A] mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-[#0A0A0A]">
            Select an executive question or ask your own above
          </h3>
          <p className="text-xs text-neutral-500 mt-1 max-w-md mx-auto">
            MetaMate inspects live SQLite records for meetings, leads, sales representatives, and AI agent sessions, separating verified facts from advisory estimates.
          </p>
        </div>
      )}

      {/* Session Query History */}
      {history.length > 1 && (
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-3">
            Recent Queries This Session
          </h4>
          <div className="space-y-2">
            {history.map((item, idx) => (
              <button
                key={`${item.generatedAt}-${idx}`}
                type="button"
                onClick={() => setActiveAnswer(item)}
                className="w-full text-left flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#FAFAFA] hover:bg-neutral-100 border border-neutral-200 transition-colors"
              >
                <span className="text-xs font-medium text-[#0A0A0A] truncate">{item.question}</span>
                <span className="text-[11px] font-mono text-neutral-500 shrink-0">
                  {new Date(item.generatedAt).toLocaleTimeString()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

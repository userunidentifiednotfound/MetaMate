import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  Globe,
  HelpCircle,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { phase3Api } from '../../services/phase3Api';
import type {
  CompanyProductRecord,
  CrawlHistoryRecord,
  RagQueryResult,
} from '../../types/metamate';

export function ProductIntelligencePage() {
  const { notify } = useApp();
  const [companies, setCompanies] = useState<CompanyProductRecord[]>([]);
  const [history, setHistory] = useState<CrawlHistoryRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('co-metamate-self');
  const [urlInput, setUrlInput] = useState('');
  const [autoRefreshHours, setAutoRefreshHours] = useState<number>(168);
  const [error, setError] = useState('');
  const [isCrawling, setIsCrawling] = useState(false);

  // RAG Q&A state
  const [ragQuestion, setRagQuestion] = useState('');
  const [isQueryingRag, setIsQueryingRag] = useState(false);
  const [ragResult, setRagResult] = useState<RagQueryResult | null>(null);

  const loadCompanies = useCallback(async () => {
    try {
      const res = await phase3Api.listCompanies();
      setCompanies(res.companies);
      setHistory(res.history);
      if (res.companies.length > 0 && !res.companies.some((c) => c.id === selectedId)) {
        setSelectedId(res.companies[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load product knowledge bases.', 'error');
    }
  }, [notify, selectedId]);

  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);

  const activeCompany = companies.find((c) => c.id === selectedId) || companies[0] || null;

  const handleCrawl = async (e: React.FormEvent, targetUrl?: string, existingCompanyId?: string) => {
    e.preventDefault();
    const cleaned = (targetUrl ?? urlInput).trim();
    if (!cleaned || !/^(https?:\/\/)?[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(cleaned)) {
      setError('Enter a valid public website URL (for example, https://stripe.com or https://linear.app).');
      return;
    }
    setError('');
    setIsCrawling(true);
    setRagResult(null);
    try {
      const res = await phase3Api.crawlWebsite({
        websiteUrl: cleaned,
        companyId: existingCompanyId,
        autoRefreshHours,
      });
      await loadCompanies();
      setSelectedId(res.company.id);
      setUrlInput('');
      notify(
        `Indexed ${res.company.name}: ${res.pagesCrawled} page(s), ${res.chunksCreated} RAG chunks${
          res.sitemapFound ? ' (sitemap discovered)' : ''
        }.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Website crawl failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setIsCrawling(false);
    }
  };

  const handleRagQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !ragQuestion.trim()) return;
    setIsQueryingRag(true);
    try {
      const res = await phase3Api.queryRag(activeCompany.id, ragQuestion.trim());
      setRagResult(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'RAG knowledge query failed.', 'error');
    } finally {
      setIsQueryingRag(false);
    }
  };

  const handleDeleteCompany = async (id: string, name: string) => {
    try {
      await phase3Api.deleteCompany(id);
      notify(`Removed knowledge base "${name}".`, 'info');
      setSelectedId('co-metamate-self');
      await loadCompanies();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete company profile.', 'error');
    }
  };

  const profile = activeCompany?.profile;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-neutral-500">
            Automatic Website Crawler · Sitemap Discovery · Vector RAG Engine
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A] mt-0.5">
            Product Intelligence
          </h2>
          <p className="text-sm text-neutral-600 mt-1">
            Automatically learn any company product from its public website. Manage multiple companies, test
            source-cited RAG answers, and power MetaMate Self-Selling mode.
          </p>
        </div>
        <span className="text-xs font-mono text-neutral-500 tabular-nums">
          {companies.length} Indexed Knowledge Base{companies.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Multi-Company Switcher */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#0A0A0A]">Managed Companies &amp; Products</h3>
          <span className="text-xs text-neutral-500">
            Select a product knowledge base to inspect or query with RAG
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {companies.map((c) => {
            const active = activeCompany?.id === c.id;
            return (
              <div
                key={c.id}
                className={`p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${
                  active
                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                    : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-neutral-400'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    setRagResult(null);
                  }}
                  className="text-left w-full"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold truncate">{c.name}</span>
                    {c.isSelfProfile && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase text-[#FF6B1A] shrink-0">
                        <Sparkles className="w-3 h-3" />
                        Self-Sell
                      </span>
                    )}
                  </div>
                  <p
                    className={`text-xs font-mono truncate mt-1 ${
                      active ? 'text-neutral-300' : 'text-neutral-500'
                    }`}
                  >
                    {c.websiteUrl}
                  </p>
                  <div
                    className={`flex items-center gap-3 mt-2.5 text-[11px] font-mono tabular-nums ${
                      active ? 'text-neutral-300' : 'text-neutral-600'
                    }`}
                  >
                    <span>{c.pagesCrawled} pages</span>
                    <span>·</span>
                    <span>{c.chunkCount} chunks</span>
                    <span>·</span>
                    <span>{c.confidenceCoverage}% coverage</span>
                  </div>
                </button>

                <div className="flex items-center justify-between pt-2.5 border-t border-neutral-700/20 text-xs">
                  <button
                    type="button"
                    disabled={isCrawling || c.isSelfProfile}
                    onClick={(e) => handleCrawl(e, c.websiteUrl, c.id)}
                    className={`inline-flex items-center gap-1 text-[11px] font-medium disabled:opacity-40 ${
                      active ? 'text-neutral-200 hover:text-white' : 'text-neutral-600 hover:text-[#0A0A0A]'
                    }`}
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{c.isSelfProfile ? 'Built-in Core' : 'Refresh Crawl'}</span>
                  </button>
                  {!c.isSelfProfile && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCompany(c.id, c.name)}
                      aria-label={`Delete ${c.name}`}
                      className={`p-1 rounded hover:bg-red-500/15 ${
                        active ? 'text-neutral-400 hover:text-red-300' : 'text-neutral-400 hover:text-red-600'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Crawl New Website Form */}
      <div className="bg-white border border-neutral-200 rounded-xl p-6">
        <form onSubmit={(e) => handleCrawl(e)} className="grid grid-cols-1 lg:grid-cols-12 gap-3" noValidate>
          <div className="lg:col-span-7">
            <label htmlFor="pi-url-input" className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Crawl &amp; Learn Any Public Company Website
            </label>
            <div className="relative">
              <Globe className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="pi-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setError('');
                }}
                placeholder="https://linear.app or https://stripe.com"
                className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
              />
            </div>
            {error && <p className="text-xs text-red-600 mt-1.5">{error}</p>}
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="pi-refresh" className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Auto-Refresh
            </label>
            <select
              id="pi-refresh"
              value={autoRefreshHours}
              onChange={(e) => setAutoRefreshHours(Number(e.target.value))}
              className="w-full px-3 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none h-[42px]"
            >
              <option value={24}>Every 24h</option>
              <option value={168}>Weekly (7d)</option>
              <option value={720}>Monthly (30d)</option>
            </select>
          </div>

          <div className="lg:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={isCrawling}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap h-[42px]"
            >
              {isCrawling ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Crawling &amp; Indexing...</span>
                </>
              ) : (
                <span>Crawl &amp; Build RAG Index</span>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* RAG Vector Search & Grounded Q&A Tester */}
      {activeCompany && (
        <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="text-base font-bold text-[#0A0A0A]">
              Source-Cited RAG Knowledge Tester — {activeCompany.name}
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Ask any prospect question to verify Gemini vector retrieval (`gemini-embedding-2`) and factual source
              grounding before live meetings.
            </p>
          </div>

          <form onSubmit={handleRagQuery} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ragQuestion}
                onChange={(e) => setRagQuestion(e.target.value)}
                placeholder={`Ask about ${activeCompany.profile.productName} (e.g. "What integrations and pricing plans are available?")`}
                className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={isQueryingRag || !ragQuestion.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              {isQueryingRag ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>{isQueryingRag ? 'Searching Embeddings...' : 'Query Knowledge Base'}</span>
            </button>
          </form>

          {ragResult && (
            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-xl space-y-3">
              <p className="text-sm text-[#0A0A0A] leading-relaxed">{ragResult.answer}</p>
              <div className="pt-3 border-t border-neutral-200 space-y-1.5">
                <p className="text-[11px] font-mono uppercase text-neutral-500">Retrieved Source Citations</p>
                {ragResult.sources.map((src, i) => (
                  <div
                    key={i}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white border border-neutral-200 rounded-lg px-3 py-2"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#0A0A0A]">{src.title}</span>
                      <span className="text-neutral-500"> · {src.section}</span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                        {(src.score * 100).toFixed(0)}% match
                      </span>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#FF6B1A] hover:underline font-medium"
                      >
                        <span>View Source</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Structured 12-Category Product Profile */}
      {activeCompany && profile && (
        <>
          <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-neutral-200">
              <div>
                <p className="text-xs font-medium text-[#FF6B1A] mb-1">
                  {profile.industry} · {activeCompany.websiteUrl}
                </p>
                <h3 className="text-xl font-bold text-[#0A0A0A]">{profile.productName}</h3>
                <p className="text-sm text-neutral-600 mt-1">{profile.tagline}</p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs text-neutral-500">Vector Coverage</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#0A0A0A]">
                  {activeCompany.confidenceCoverage}%
                </p>
                <p className="text-[11px] font-mono text-neutral-500">
                  {activeCompany.chunkCount} chunks · Indexed{' '}
                  {new Date(activeCompany.lastCrawledAt).toLocaleDateString()}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-5">
                <div>
                  <h4 className="text-xs font-semibold uppercase font-mono text-neutral-500 mb-2">
                    Company &amp; Product Overview
                  </h4>
                  <p className="text-sm text-neutral-700 leading-relaxed">{profile.overview}</p>
                </div>

                {profile.businessWorkflows.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase font-mono text-neutral-500 mb-2">
                      Extracted Business Workflows
                    </h4>
                    <ul className="space-y-1.5 text-sm text-neutral-700">
                      {profile.businessWorkflows.map((wf, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="font-mono text-xs text-[#FF6B1A] font-semibold mt-0.5">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span>{wf}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {profile.productBenefits.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase font-mono text-neutral-500 mb-2">
                      Key Product Benefits
                    </h4>
                    <ul className="space-y-1.5 text-sm text-neutral-700">
                      {profile.productBenefits.map((b, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-[#FF6B1A] shrink-0 mt-0.5" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="lg:col-span-4 lg:border-l lg:border-neutral-200 lg:pl-6 space-y-5">
                <div>
                  <h4 className="text-xs font-semibold uppercase font-mono text-neutral-500 mb-2">
                    Target Customers
                  </h4>
                  <ul className="space-y-1.5 text-sm text-[#0A0A0A]">
                    {profile.targetCustomers.map((persona, idx) => (
                      <li key={idx} className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                        <span>{persona}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {profile.useCases.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase font-mono text-neutral-500 mb-2">
                      Primary Use Cases
                    </h4>
                    <ul className="space-y-1.5 text-xs text-neutral-700">
                      {profile.useCases.map((uc, idx) => (
                        <li key={idx}>• {uc}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Software Modules */}
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#0A0A0A]">Software Modules &amp; Talk Tracks</h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Structured modules available to MetaMate during live demonstrations and screen walkthroughs
                </p>
              </div>
              <span className="text-xs font-mono text-neutral-500 tabular-nums">
                {profile.softwareModules.length} modules
              </span>
            </div>
            <div className="divide-y divide-neutral-200">
              {profile.softwareModules.map((mod, idx) => (
                <div key={mod.id || idx} className="p-5 hover:bg-[#FAFAFA] transition-colors">
                  <p className="text-xs font-mono text-neutral-500">{mod.category}</p>
                  <h4 className="text-sm font-bold text-[#0A0A0A] mt-0.5">{mod.name}</h4>
                  <p className="text-xs text-neutral-600 mt-1 leading-relaxed">{mod.summary}</p>
                  <p className="text-xs text-neutral-500 mt-2">
                    <strong className="font-semibold text-[#0A0A0A]">Talk track:</strong> {mod.keyTalkTrack}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Pricing Plans & Integrations */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-6">
              <h3 className="text-base font-bold text-[#0A0A0A] mb-1">Pricing &amp; Subscription Plans</h3>
              <p className="text-xs text-neutral-500 mb-5">
                Factual packaging tiers extracted for accurate commercial Q&amp;A
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {profile.pricingPlans.map((tier, idx) => (
                  <div
                    key={tier.name || idx}
                    className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2"
                  >
                    <h4 className="text-sm font-bold text-[#0A0A0A]">{tier.name}</h4>
                    <p className="text-xs text-neutral-500">{tier.targetSegment}</p>
                    <p className="text-xs font-semibold text-[#FF6B1A]">{tier.billingModel}</p>
                    <ul className="space-y-1 text-xs text-neutral-700 pt-1">
                      {tier.highlights.map((h, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0 mt-0.5" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
              <div>
                <h3 className="text-base font-bold text-[#0A0A0A] mb-1">Integrations &amp; APIs</h3>
                <div className="divide-y divide-neutral-200 mt-3">
                  {profile.integrationsAndApis.map((name, idx) => (
                    <div key={idx} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between text-xs">
                      <span className="font-medium text-[#0A0A0A]">{name}</span>
                      <span className="font-mono text-neutral-400 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {profile.documentationLinks.length > 0 && (
                <div className="pt-4 border-t border-neutral-200">
                  <h4 className="text-xs font-semibold uppercase font-mono text-neutral-500 mb-2">
                    Documentation References
                  </h4>
                  <ul className="space-y-1.5 text-xs">
                    {profile.documentationLinks.map((doc, idx) => (
                      <li key={idx}>
                        <a
                          href={doc.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#0A0A0A] hover:text-[#FF6B1A]"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{doc.title}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {/* Extracted FAQs */}
          {profile.faqs.length > 0 && (
            <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-base font-bold text-[#0A0A0A]">Frequently Asked Questions</h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {profile.faqs.map((faq, idx) => (
                  <div key={idx} className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-1.5">
                    <h4 className="text-xs font-bold text-[#0A0A0A]">{faq.question}</h4>
                    <p className="text-xs text-neutral-600 leading-relaxed">{faq.answer}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Crawl History Table */}
      {history.length > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-bold text-[#0A0A0A]">Website Crawl &amp; Indexing History</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 font-mono uppercase text-[11px] text-neutral-500">
                  <th className="py-2 pr-3">Website</th>
                  <th className="py-2 pr-3">Sitemap</th>
                  <th className="py-2 pr-3">Pages</th>
                  <th className="py-2 pr-3">Chunks</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Indexed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 pr-3 font-mono text-[#0A0A0A]">{h.websiteUrl}</td>
                    <td className="py-2.5 pr-3">{h.sitemapFound ? 'Discovered' : 'Link Discovery'}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums">{h.pagesCrawled}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums">{h.chunksCreated}</td>
                    <td className="py-2.5 pr-3 text-green-700 font-medium">{h.status}</td>
                    <td className="py-2.5 font-mono text-neutral-500 tabular-nums">
                      {new Date(h.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

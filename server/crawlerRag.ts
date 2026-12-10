import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import {
  GEMINI_MODELS,
  Type,
  extractUsageTokens,
  getAiClient,
  recordAiUsage,
  withGeminiRetry,
} from './geminiClient.ts';

export interface StructuredProductProfile {
  companyName: string;
  productName: string;
  tagline: string;
  industry: string;
  overview: string;
  productsAndServices: string[];
  features: Array<{ name: string; description: string }>;
  softwareModules: Array<{
    id: string;
    name: string;
    category: string;
    summary: string;
    demoReady: boolean;
    keyTalkTrack: string;
  }>;
  businessWorkflows: string[];
  pricingPlans: Array<{
    name: string;
    targetSegment: string;
    billingModel: string;
    highlights: string[];
  }>;
  integrationsAndApis: string[];
  targetCustomers: string[];
  useCases: string[];
  productBenefits: string[];
  faqs: Array<{ question: string; answer: string }>;
  documentationLinks: Array<{ title: string; url: string }>;
}

export interface CompanyProductRecord {
  id: string;
  name: string;
  websiteUrl: string;
  isSelfProfile: boolean;
  autoRefreshHours: number;
  status: 'Indexed' | 'Crawling' | 'Error';
  pagesCrawled: number;
  chunkCount: number;
  confidenceCoverage: number;
  lastCrawledAt: string;
  profile: StructuredProductProfile;
}

export interface RagChunkMatch {
  id: string;
  companyId: string;
  sourceUrl: string;
  pageTitle: string;
  section: string;
  content: string;
  score: number;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// SSRF-Safe URL Validation & Website Crawler
// ---------------------------------------------------------------------------

function isPrivateIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const n = ip.toLowerCase();
    return n === '::1' || n === '::' || n.startsWith('fc') || n.startsWith('fd') || n.startsWith('fe80');
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let candidate = (rawUrl || '').trim();
  if (!candidate) throw new Error('Website URL is required.');
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Enter a valid website URL (e.g., https://example.com).');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS websites are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    net.isIP(host) !== 0
  ) {
    if (net.isIP(host) !== 0 && !isPrivateIpAddress(host)) {
      return parsed;
    }
    throw new Error('Private or loopback network hosts are blocked for security.');
  }

  const records = await dns.lookup(host, { all: true });
  if (records.length === 0 || records.some((r) => isPrivateIpAddress(r.address))) {
    throw new Error('Target domain resolved to a private IP address and was blocked.');
  }
  return parsed;
}

function stripHtmlToText(html: string): { title: string; metaDescription: string; text: string; links: string[] } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 180) : '';
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{3,400})["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']{3,400})["'][^>]+name=["']description["']/i);
  const metaDescription = descMatch ? descMatch[1].replace(/\s+/g, ' ').trim() : '';

  const links: string[] = [];
  const hrefRegex = /href=["']([^"'#]{1,300})["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    links.push(match[1]);
  }

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|section|article|header|footer)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, metaDescription, text: cleaned.slice(0, 16000), links };
}

async function fetchTextSafe(url: string, timeoutMs = 6500, maxBytes = 240_000): Promise<string | null> {
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'MetaMate-ProductIntelligenceBot/3.0 (+https://metamate.ai)',
  ];
  for (let i = 0; i < userAgents.length; i++) {
    try {
      await assertSafePublicUrl(url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': userAgents[i],
          Accept: 'text/html,application/xml,text/xml,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timer);
      if (!res.ok) {
        if (res.status === 403 || res.status === 406) continue;
        return null;
      }
      if (res.url) {
        await assertSafePublicUrl(res.url);
      }
      const text = await res.text();
      return text.slice(0, maxBytes);
    } catch {
      if (i === userAgents.length - 1) return null;
    }
  }
  return null;
}

interface CrawledPage {
  url: string;
  title: string;
  metaDescription: string;
  text: string;
}

const PRIORITY_PATH_KEYWORDS = [
  'product',
  'feature',
  'platform',
  'solution',
  'pricing',
  'plan',
  'integration',
  'api',
  'doc',
  'faq',
  'about',
  'use-case',
  'customer',
];

function scoreCandidateUrl(urlStr: string): number {
  const lower = urlStr.toLowerCase();
  if (/\.(png|jpg|jpeg|gif|svg|pdf|zip|css|js|ico|woff|woff2|mp4)$/i.test(lower)) return -100;
  if (/(login|signin|signup|register|cart|checkout|privacy|terms|cookie|careers|jobs|blog\/\d)/i.test(lower)) {
    return -20;
  }
  let score = 0;
  for (const kw of PRIORITY_PATH_KEYWORDS) {
    if (lower.includes(kw)) score += 10;
  }
  const pathDepth = new URL(urlStr).pathname.split('/').filter(Boolean).length;
  score -= pathDepth * 2;
  return score;
}

async function discoverSitemapUrls(origin: string, hostname: string): Promise<string[]> {
  const found: string[] = [];
  const sitemapXml = await fetchTextSafe(`${origin}/sitemap.xml`, 4500, 180_000);
  if (!sitemapXml) return found;
  const locRegex = /<loc>\s*(https?:\/\/[^<\s]+)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = locRegex.exec(sitemapXml)) !== null) {
    try {
      const u = new URL(m[1]);
      if (u.hostname.toLowerCase() === hostname.toLowerCase()) {
        found.push(u.toString());
      }
    } catch {
      // ignore malformed URL
    }
    if (found.length >= 60) break;
  }
  return found;
}

export async function crawlWebsite(rawUrl: string, maxPages = 6): Promise<{
  normalizedOrigin: string;
  sitemapFound: boolean;
  discoveredCount: number;
  pages: CrawledPage[];
}> {
  const rootUrl = await assertSafePublicUrl(rawUrl);
  const origin = rootUrl.origin;
  const hostname = rootUrl.hostname.toLowerCase();

  const sitemapUrls = await discoverSitemapUrls(origin, hostname);
  const rootHtml = await fetchTextSafe(rootUrl.toString(), 8000);
  if (!rootHtml) {
    throw new Error(
      `Could not retrieve ${rootUrl.toString()}. The website may be unreachable or blocking automated requests.`
    );
  }

  const rootParsed = stripHtmlToText(rootHtml);
  const pages: CrawledPage[] = [
    {
      url: rootUrl.toString(),
      title: rootParsed.title || hostname,
      metaDescription: rootParsed.metaDescription,
      text: rootParsed.text,
    },
  ];

  const candidateSet = new Set<string>(sitemapUrls);
  for (const link of rootParsed.links) {
    try {
      const resolved = new URL(link, origin);
      if (
        (resolved.protocol === 'https:' || resolved.protocol === 'http:') &&
        resolved.hostname.toLowerCase() === hostname
      ) {
        resolved.hash = '';
        resolved.search = '';
        if (resolved.toString() !== rootUrl.toString()) {
          candidateSet.add(resolved.toString());
        }
      }
    } catch {
      // skip invalid relative link
    }
  }

  const ranked = Array.from(candidateSet)
    .map((u) => ({ url: u, score: scoreCandidateUrl(u) }))
    .filter((item) => item.score >= -5)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, maxPages - 1));

  const fetchedPages = await Promise.all(
    ranked.map(async (item) => {
      const html = await fetchTextSafe(item.url, 5500);
      if (!html) return null;
      const parsed = stripHtmlToText(html);
      if (parsed.text.length < 120) return null;
      return {
        url: item.url,
        title: parsed.title || item.url,
        metaDescription: parsed.metaDescription,
        text: parsed.text,
      } satisfies CrawledPage;
    })
  );

  for (const p of fetchedPages) {
    if (p) pages.push(p);
  }

  return {
    normalizedOrigin: origin,
    sitemapFound: sitemapUrls.length > 0,
    discoveredCount: candidateSet.size + 1,
    pages,
  };
}

// ---------------------------------------------------------------------------
// Text Chunking & Cosine Similarity Vector Search
// ---------------------------------------------------------------------------

function chunkText(text: string, maxChars = 900, overlap = 120): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < 24) {
    const end = Math.min(clean.length, start + maxChars);
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function lexicalScore(query: string, text: string): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  if (!tokens.length) return 0;
  const hay = text.toLowerCase();
  let hits = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) hits += 1;
  }
  return hits / tokens.length;
}

async function generateEmbeddingsBatch(db: DatabaseSync, texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const ai = getAiClient();
  const started = Date.now();
  try {
    const result = await withGeminiRetry(() =>
      ai.models.embedContent({
        model: GEMINI_MODELS.embedding,
        contents: texts,
      })
    );
    const embeddings = (result.embeddings || []).map((e) => e.values || []);
    recordAiUsage(db, {
      operation: 'rag_embed_chunks',
      model: GEMINI_MODELS.embedding,
      promptTokens: Math.round(texts.join(' ').length / 4),
      outputTokens: 0,
      totalTokens: Math.round(texts.join(' ').length / 4),
      latencyMs: Date.now() - started,
      status: 'ok',
    });
    return embeddings;
  } catch (err) {
    recordAiUsage(db, {
      operation: 'rag_embed_chunks',
      model: GEMINI_MODELS.embedding,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Database Schema & Built-in Pre-Indexed Profiles (MetaMate Self-Selling + CloudStack)
// ---------------------------------------------------------------------------

export function initProductIntelligenceTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies_products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      website_url TEXT NOT NULL,
      is_self_profile INTEGER NOT NULL DEFAULT 0,
      auto_refresh_hours INTEGER NOT NULL DEFAULT 168,
      status TEXT NOT NULL DEFAULT 'Indexed',
      pages_crawled INTEGER NOT NULL DEFAULT 0,
      confidence_coverage INTEGER NOT NULL DEFAULT 0,
      profile_json TEXT NOT NULL,
      last_crawled_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      source_url TEXT NOT NULL,
      page_title TEXT NOT NULL,
      section TEXT NOT NULL,
      content TEXT NOT NULL,
      embedding_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS crawl_history (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      website_url TEXT NOT NULL,
      sitemap_found INTEGER NOT NULL DEFAULT 0,
      pages_crawled INTEGER NOT NULL DEFAULT 0,
      chunks_created INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL
    );
  `);

  seedBuiltInProductProfiles(db);
}

const METAMATE_SELF_PROFILE: StructuredProductProfile = {
  companyName: 'MetaMate',
  productName: 'MetaMate Autonomous AI Sales & Demo Agent',
  tagline: 'Your AI. Your Product. Your Next Customer.',
  industry: 'Enterprise B2B SaaS / Autonomous Revenue & Product Demonstration AI',
  overview:
    'MetaMate is an autonomous AI sales and product demonstration platform that automatically learns any company product from its website, connects to Google Calendar or Google Meet links, joins authorized meetings transparently as an AI representative, understands live audio and shared screens in real time, speaks naturally like a seasoned sales manager, demonstrates software workflows safely under human-in-the-loop guardrails, qualifies prospects, and delivers structured sales intelligence reports.',
  productsAndServices: [
    'Autonomous Meeting Attendance & Google Calendar Sync',
    'Automatic Product Intelligence Crawler & Vector RAG Engine',
    'Live Meeting Audio, Screen Understanding & Natural Voice Agent',
    'Autonomous Software Demonstration Control Center',
    'Sales Intelligence, Lead Qualification & Executive Reporting',
  ],
  features: [
    {
      name: 'Automatic Product Intelligence',
      description:
        'Crawls company websites and sitemaps to extract structured features, modules, pricing policies, integrations, workflows, FAQs, and documentation into a vector RAG knowledge base with source citations.',
    },
    {
      name: 'Live Screen & Audio Understanding',
      description:
        'Captures authorized meeting audio and detects shared screen changes in real time so MetaMate understands what prospects see on screen and responds contextually.',
    },
    {
      name: 'Natural Human-Like Voice Communication',
      description:
        'Delivers clear, warm, consultative voice responses with turn-taking, interruption handling, and transparent AI disclosure.',
    },
    {
      name: 'Autonomous Software Demonstrations',
      description:
        'Executes guided workflows inside approved demo environments with encrypted demo credentials, domain allowlists, non-destructive safety rules, and emergency browser stop.',
    },
    {
      name: 'Human-in-the-Loop Governance',
      description:
        'Requires explicit human approval before confirming deals, contracts, discounts, custom pricing commitments, financial commitments, or account modifications.',
    },
    {
      name: 'Multi-Role Sales Personalities',
      description:
        'Operates as Sales Manager, Product Specialist, Operations Manager, or Customer Success Representative depending on meeting goals.',
    },
  ],
  softwareModules: [
    {
      id: 'mm-mod-1',
      name: 'Live Agent Monitor',
      category: 'Real-Time Meetings',
      summary:
        'Monitors live audio transcripts, shared screen analysis with change detection, conversational brain decisions, and human-in-the-loop takeover controls.',
      demoReady: true,
      keyTalkTrack:
        'Teams watch MetaMate listen, understand the shared screen, cite exact documentation, and hand control back to a human rep in one click.',
    },
    {
      id: 'mm-mod-2',
      name: 'Automatic Product Intelligence Engine',
      category: 'Knowledge & RAG',
      summary:
        'Indexes any public product URL and sitemap into semantic embeddings with source-grounded Retrieval-Augmented Generation.',
      demoReady: true,
      keyTalkTrack:
        'Connect your website once—MetaMate learns every module, workflow, integration, and FAQ automatically without manual training scripts.',
    },
    {
      id: 'mm-mod-3',
      name: 'Demo Control Center',
      category: 'Browser Automation',
      summary:
        'Manages approved demo domains, encrypted demo credentials, runnable walkthrough steps, and instant emergency stop.',
      demoReady: true,
      keyTalkTrack:
        'Run repeatable, non-destructive live product walkthroughs restricted strictly to approved demo domains.',
    },
    {
      id: 'mm-mod-4',
      name: 'Sales Intelligence & Qualification',
      category: 'Revenue Analytics',
      summary:
        'Extracts buying signals, lost opportunities, recurring objections, missed follow-ups, and coaching insights across meetings.',
      demoReady: true,
      keyTalkTrack:
        'Every demo automatically produces qualification scores, objection intelligence, and executive follow-up briefs.',
    },
  ],
  businessWorkflows: [
    '1. Connect product website -> MetaMate crawls sitemap & pages and builds vector RAG index.',
    '2. Connect Google Calendar or paste Google Meet link -> Pre-meeting briefing prepared automatically.',
    '3. MetaMate joins authorized meeting transparently -> Listens, analyzes shared screens, answers grounded questions, and demonstrates approved workflows.',
    '4. Human-in-the-Loop approval queue gates pricing, contracts, and commitments -> Executive summary & lead qualification synced immediately.',
  ],
  pricingPlans: [
    {
      name: 'Starter',
      targetSegment: 'Early-stage SaaS founders & lean revenue teams',
      billingModel: 'Contact Sales (Custom plan tailored to meeting volume)',
      highlights: [
        'Autonomous meeting attendance & Google Calendar sync',
        'Automatic website product intelligence indexing',
        'Structured meeting summaries & lead qualification',
      ],
    },
    {
      name: 'Professional',
      targetSegment: 'Scaling B2B SaaS sales & solutions engineering teams',
      billingModel: 'Contact Sales (Custom seat & demo volume pricing)',
      highlights: [
        'Live audio, shared screen understanding & natural voice',
        'Multi-company product RAG & Demo Control Center',
        'Sales intelligence analytics & human-in-the-loop governance',
      ],
    },
    {
      name: 'Enterprise',
      targetSegment: 'Global multi-product revenue organizations',
      billingModel: 'Contact Sales (Dedicated enterprise agreement)',
      highlights: [
        'Custom compliance, SSO/SAML, and dedicated deployment options',
        'Unlimited product knowledge bases & custom demo environments',
        'Dedicated customer success & security review support',
      ],
    },
  ],
  integrationsAndApis: [
    'Google Calendar OAuth 2.0 (Live Read-Only Event Sync)',
    'Google Meet Authorized Session Attendance',
    'Server-Side Gemini Multimodal, Embeddings & Speech APIs',
    'WebSocket Real-Time Telemetry & Audit Stream',
    'CRM & Webhook Pipeline Architecture (HubSpot / Salesforce / Slack)',
  ],
  targetCustomers: [
    'B2B SaaS Sales Teams',
    'Solutions Engineers & Pre-Sales Leaders',
    'Startup Founders Running Product Demos',
    'Customer Success & Onboarding Teams',
    'Revenue Operations Leaders',
  ],
  useCases: [
    '24/7 inbound product demonstrations across global time zones',
    'Technical discovery and documentation-grounded Q&A',
    'Automated lead qualification before human AE handoff',
    'Customer onboarding walkthroughs and renewal reviews',
    'Sales coaching and objection trend intelligence',
  ],
  productBenefits: [
    'Eliminates demo scheduling bottlenecks with instant, knowledgeable product specialists.',
    'Zero manual script maintenance—automatically refreshes knowledge from company websites.',
    'Strict truthfulness and enterprise safety: cites real sources and never fabricates pricing or contracts.',
    'Accelerates pipeline conversion while keeping human account executives in complete control.',
  ],
  faqs: [
    {
      question: 'Does MetaMate ever impersonate a human or bypass waiting rooms?',
      answer:
        'Never. MetaMate always discloses its AI identity transparently upon joining, respects Google Meet waiting rooms and host admission, and requires explicit participant consent before capturing audio or screen context.',
    },
    {
      question: 'How is MetaMate priced?',
      answer:
        'MetaMate offers Starter, Professional, and Enterprise tiers with custom pricing via Contact Sales based on meeting volume, demo environments, and compliance requirements. MetaMate will never invent or commit to unauthorized prices.',
    },
    {
      question: 'Can a human salesperson step in during a live call?',
      answer:
        'Yes. From the Live Agent Monitor, a human rep can pause the agent, take over the conversation immediately, stop browser automation, or trigger an emergency disconnect at any time.',
    },
    {
      question: 'How does MetaMate learn our software?',
      answer:
        'Provide your company website URL in Product Intelligence. MetaMate crawls your public pages and sitemap, extracts structured product knowledge, and indexes embeddings for source-backed RAG answers.',
    },
  ],
  documentationLinks: [
    { title: 'MetaMate Product Overview & Architecture', url: 'https://metamate.ai/platform' },
    { title: 'Security, Consent & Human-in-the-Loop Governance', url: 'https://metamate.ai/security' },
    { title: 'Autonomous Software Demonstration Guide', url: 'https://metamate.ai/docs/demo-center' },
  ],
};

const CLOUDSTACK_DEFAULT_PROFILE: StructuredProductProfile = {
  companyName: 'CloudStack',
  productName: 'CloudStack Revenue OS',
  tagline: 'Unified revenue routing, real-time analytics, and enterprise governance.',
  industry: 'B2B Revenue Operations SaaS',
  overview:
    'CloudStack Revenue OS unifies inbound lead routing, multi-region attribution analytics, enterprise SSO/SCIM compliance, and reliable webhook delivery for high-growth revenue teams.',
  productsAndServices: [
    'Automated Revenue Routing Engine',
    'Real-Time Analytics Workspace',
    'Enterprise SSO & Compliance Controls',
    'Developer Webhooks & Audit Trail',
  ],
  features: [
    {
      name: 'Automated Revenue Routing',
      description: 'Routes inbound leads across territories, named accounts, and round-robin queues in under 300ms.',
    },
    {
      name: 'Real-Time Analytics Workspace',
      description: 'Live pipeline velocity, demo-to-close conversion, and territory attribution without BI lag.',
    },
    {
      name: 'SSO & Compliance Controls',
      description: 'SAML 2.0 SSO, SCIM provisioning, and field-level permissions with audit logging.',
    },
    {
      name: 'Developer Webhooks & Audit Trail',
      description: 'Signed outbound webhooks with exponential retry and immutable audit logs.',
    },
  ],
  softwareModules: [
    {
      id: 'cs-mod-1',
      name: 'Automated Revenue Routing',
      category: 'Core Workflow',
      summary: 'Routes inbound leads across territory rules, named accounts, and round-robin queues in under 300ms.',
      demoReady: true,
      keyTalkTrack: 'Eliminates manual lead assignment lag and cuts response time from hours to seconds.',
    },
    {
      id: 'cs-mod-2',
      name: 'Real-Time Analytics Workspace',
      category: 'Intelligence',
      summary: 'Live pipeline velocity, demo conversion, and territory attribution built for RevOps leaders.',
      demoReady: true,
      keyTalkTrack: 'Gives CROs live visibility without waiting on weekly BI refreshes.',
    },
    {
      id: 'cs-mod-3',
      name: 'SSO & Compliance Controls',
      category: 'Security',
      summary: 'SAML 2.0, SCIM directory sync, and SOC 2 aligned audit logging.',
      demoReady: true,
      keyTalkTrack: 'Built for enterprise security reviews from day one.',
    },
  ],
  businessWorkflows: [
    'Inbound lead capture -> territory rule matching -> instant CRM assignment -> Slack alert.',
    'Deal stage progression -> webhook event emission -> attribution update in real-time workspace.',
  ],
  pricingPlans: [
    {
      name: 'Growth',
      targetSegment: 'Teams of 15–50 reps',
      billingModel: 'Contact Sales · Annual subscription',
      highlights: ['Automated Routing', 'HubSpot & Salesforce Sync', 'Standard Analytics'],
    },
    {
      name: 'Scale',
      targetSegment: 'Teams of 50–250 reps',
      billingModel: 'Contact Sales · Annual subscription',
      highlights: ['Multi-region Routing', 'Custom Attribution', 'Priority SLA'],
    },
    {
      name: 'Enterprise',
      targetSegment: 'Global revenue organizations',
      billingModel: 'Contact Sales · Custom contract',
      highlights: ['SAML/SCIM', 'Dedicated VPC Option', '24/7 Technical Account Manager'],
    },
  ],
  integrationsAndApis: ['Salesforce', 'HubSpot', 'Slack', 'Google Workspace', 'Snowflake', 'Okta', 'Signed REST Webhooks'],
  targetCustomers: ['VP of Revenue Operations', 'Enterprise Sales Director', 'Head of Solutions Engineering'],
  useCases: ['Multi-region lead assignment', 'Executive pipeline forecasting', 'Enterprise security compliance'],
  productBenefits: [
    'Sub-second lead routing improves speed-to-lead conversion.',
    'Single source of truth across CRM, analytics, and audit logs.',
  ],
  faqs: [
    {
      question: 'Does CloudStack integrate with Salesforce and HubSpot simultaneously?',
      answer: 'Yes, CloudStack supports bidirectional sync across Salesforce and HubSpot with conflict-resolution rules.',
    },
    {
      question: 'What security standards are supported?',
      answer: 'CloudStack includes SAML 2.0 SSO, SCIM provisioning, role-based access controls, and immutable audit trails.',
    },
  ],
  documentationLinks: [
    { title: 'CloudStack Routing Rules Guide', url: 'https://cloudstack.example.com/docs/routing' },
    { title: 'Webhook Signatures & Delivery SLA', url: 'https://cloudstack.example.com/docs/webhooks' },
  ],
};

function profileToKnowledgeChunks(
  companyId: string,
  baseUrl: string,
  profile: StructuredProductProfile
): Array<{ sourceUrl: string; pageTitle: string; section: string; content: string }> {
  const chunks: Array<{ sourceUrl: string; pageTitle: string; section: string; content: string }> = [];
  chunks.push({
    sourceUrl: baseUrl,
    pageTitle: `${profile.companyName} — Overview`,
    section: 'Company & Product Overview',
    content: `${profile.companyName} (${profile.productName}): ${profile.tagline}. Industry: ${profile.industry}. ${profile.overview} Products & Services: ${profile.productsAndServices.join('; ')}.`,
  });
  if (profile.features.length) {
    chunks.push({
      sourceUrl: `${baseUrl.replace(/\/$/, '')}/features`,
      pageTitle: `${profile.productName} — Features`,
      section: 'Product Features',
      content: profile.features.map((f) => `${f.name}: ${f.description}`).join(' | '),
    });
  }
  if (profile.softwareModules.length) {
    chunks.push({
      sourceUrl: `${baseUrl.replace(/\/$/, '')}/modules`,
      pageTitle: `${profile.productName} — Software Modules`,
      section: 'Software Modules',
      content: profile.softwareModules
        .map((m) => `${m.name} (${m.category}): ${m.summary} Key value: ${m.keyTalkTrack}`)
        .join(' | '),
    });
  }
  if (profile.businessWorkflows.length || profile.useCases.length) {
    chunks.push({
      sourceUrl: `${baseUrl.replace(/\/$/, '')}/workflows`,
      pageTitle: `${profile.productName} — Workflows & Use Cases`,
      section: 'Business Workflows & Use Cases',
      content: `Workflows: ${profile.businessWorkflows.join(' ')} Target Customers: ${profile.targetCustomers.join(', ')}. Use Cases: ${profile.useCases.join('; ')}. Benefits: ${profile.productBenefits.join('; ')}.`,
    });
  }
  if (profile.pricingPlans.length) {
    chunks.push({
      sourceUrl: `${baseUrl.replace(/\/$/, '')}/pricing`,
      pageTitle: `${profile.productName} — Pricing & Plans`,
      section: 'Pricing & Subscription Plans',
      content: profile.pricingPlans
        .map((p) => `${p.name} (${p.targetSegment}, ${p.billingModel}): ${p.highlights.join(', ')}`)
        .join(' | '),
    });
  }
  if (profile.integrationsAndApis.length) {
    chunks.push({
      sourceUrl: `${baseUrl.replace(/\/$/, '')}/integrations`,
      pageTitle: `${profile.productName} — Integrations & APIs`,
      section: 'Integrations & APIs',
      content: `Supported integrations and APIs for ${profile.productName}: ${profile.integrationsAndApis.join(', ')}.`,
    });
  }
  for (const faq of profile.faqs) {
    chunks.push({
      sourceUrl: `${baseUrl.replace(/\/$/, '')}/faq`,
      pageTitle: `${profile.productName} — FAQ`,
      section: 'Frequently Asked Questions',
      content: `Q: ${faq.question} A: ${faq.answer}`,
    });
  }
  return chunks;
}

function seedBuiltInProductProfiles(db: DatabaseSync): void {
  const existingSelf = db.prepare('SELECT id FROM companies_products WHERE id = ?').get('co-metamate-self');
  if (!existingSelf) {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO companies_products (
        id, name, website_url, is_self_profile, auto_refresh_hours, status,
        pages_crawled, confidence_coverage, profile_json, last_crawled_at, created_at
      ) VALUES (?, ?, ?, 1, 168, 'Indexed', 8, 99, ?, ?, ?)`
    ).run('co-metamate-self', 'MetaMate (Self-Selling Mode)', 'https://metamate.ai', JSON.stringify(METAMATE_SELF_PROFILE), ts, ts);

    const chunks = profileToKnowledgeChunks('co-metamate-self', 'https://metamate.ai', METAMATE_SELF_PROFILE);
    const insChunk = db.prepare(
      `INSERT INTO knowledge_chunks (id, company_id, source_url, page_title, section, content, embedding_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    );
    for (const c of chunks) {
      insChunk.run(`chk-${crypto.randomUUID().slice(0, 8)}`, 'co-metamate-self', c.sourceUrl, c.pageTitle, c.section, c.content, ts);
    }
  }

  const existingDefault = db.prepare('SELECT id FROM companies_products WHERE id = ?').get('co-cloudstack');
  if (!existingDefault) {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO companies_products (
        id, name, website_url, is_self_profile, auto_refresh_hours, status,
        pages_crawled, confidence_coverage, profile_json, last_crawled_at, created_at
      ) VALUES (?, ?, ?, 0, 168, 'Indexed', 5, 94, ?, ?, ?)`
    ).run('co-cloudstack', 'CloudStack Revenue OS', 'https://cloudstack.example.com', JSON.stringify(CLOUDSTACK_DEFAULT_PROFILE), ts, ts);

    const chunks = profileToKnowledgeChunks('co-cloudstack', 'https://cloudstack.example.com', CLOUDSTACK_DEFAULT_PROFILE);
    const insChunk = db.prepare(
      `INSERT INTO knowledge_chunks (id, company_id, source_url, page_title, section, content, embedding_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    );
    for (const c of chunks) {
      insChunk.run(`chk-${crypto.randomUUID().slice(0, 8)}`, 'co-cloudstack', c.sourceUrl, c.pageTitle, c.section, c.content, ts);
    }
  }
}

function mapCompanyRow(db: DatabaseSync, row: Record<string, unknown>): CompanyProductRecord {
  const id = String(row.id);
  const countRow = db.prepare('SELECT COUNT(*) as c FROM knowledge_chunks WHERE company_id = ?').get(id) as {
    c: number;
  };
  return {
    id,
    name: String(row.name),
    websiteUrl: String(row.website_url),
    isSelfProfile: Boolean(row.is_self_profile),
    autoRefreshHours: Number(row.auto_refresh_hours || 168),
    status: (String(row.status) as 'Indexed' | 'Crawling' | 'Error') || 'Indexed',
    pagesCrawled: Number(row.pages_crawled || 0),
    chunkCount: Number(countRow?.c || 0),
    confidenceCoverage: Number(row.confidence_coverage || 0),
    lastCrawledAt: String(row.last_crawled_at),
    profile: JSON.parse(String(row.profile_json)) as StructuredProductProfile,
  };
}

export function listCompaniesProducts(db: DatabaseSync): CompanyProductRecord[] {
  const rows = db
    .prepare('SELECT * FROM companies_products ORDER BY is_self_profile DESC, last_crawled_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => mapCompanyRow(db, r));
}

export function getCompanyProduct(db: DatabaseSync, companyId: string): CompanyProductRecord | null {
  const row = db.prepare('SELECT * FROM companies_products WHERE id = ?').get(companyId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapCompanyRow(db, row) : null;
}

export function listCrawlHistory(db: DatabaseSync, companyId?: string) {
  const rows = companyId
    ? (db
        .prepare('SELECT * FROM crawl_history WHERE company_id = ? ORDER BY created_at DESC LIMIT 20')
        .all(companyId) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM crawl_history ORDER BY created_at DESC LIMIT 25')
        .all() as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: String(r.id),
    companyId: String(r.company_id),
    websiteUrl: String(r.website_url),
    sitemapFound: Boolean(r.sitemap_found),
    pagesCrawled: Number(r.pages_crawled || 0),
    chunksCreated: Number(r.chunks_created || 0),
    status: String(r.status),
    errorMessage: r.error_message ? String(r.error_message) : null,
    createdAt: String(r.created_at),
  }));
}

// ---------------------------------------------------------------------------
// Gemini Structured Extraction & Full Crawl + Embedding Pipeline
// ---------------------------------------------------------------------------

function buildProfileFromCrawledPages(
  websiteUrl: string,
  pages: CrawledPage[]
): StructuredProductProfile {
  const root = pages[0];
  let hostLabel = websiteUrl;
  try {
    hostLabel = new URL(websiteUrl).hostname.replace(/^www\./, '');
  } catch {
    // keep raw
  }
  const cleanTitle = (root?.title || hostLabel).split(/[|\-–—]/)[0]?.trim() || hostLabel;
  const fullText = pages.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();
  const sentences = fullText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28 && s.length <= 260);

  const overview =
    (root?.metaDescription && root.metaDescription.length >= 30
      ? root.metaDescription
      : sentences.slice(0, 3).join(' ')) ||
    `Public website crawled live from ${websiteUrl}.`;

  const featureSnippets = sentences.slice(0, 5).map((s, idx) => ({
    name: pages[idx]?.title?.split(/[|\-–—]/)[0]?.trim() || `Key Capability ${idx + 1}`,
    description: s,
  }));

  const docLinks = pages.slice(0, 5).map((p) => ({
    title: p.title || p.url,
    url: p.url,
  }));

  return {
    companyName: cleanTitle,
    productName: cleanTitle,
    tagline: root?.metaDescription?.slice(0, 140) || sentences[0]?.slice(0, 140) || `Live crawled profile for ${hostLabel}`,
    industry: 'Software & Technology (Live Crawled)',
    overview,
    productsAndServices: pages.map((p) => p.title || p.url).slice(0, 5),
    features: featureSnippets,
    softwareModules: pages.slice(0, 4).map((p, idx) => ({
      id: `live-mod-${idx + 1}`,
      name: (p.title || `Module ${idx + 1}`).split(/[|\-–—]/)[0]?.trim() || `Page ${idx + 1}`,
      category: 'Crawled Web Page',
      summary: (p.metaDescription || p.text.slice(0, 220)).trim(),
      demoReady: true,
      keyTalkTrack: p.metaDescription || p.text.slice(0, 180),
    })),
    businessWorkflows: sentences.slice(0, 3),
    pricingPlans: [
      {
        name: 'Public Pricing / Plans',
        targetSegment: 'See official website',
        billingModel: 'Contact Sales / See website',
        highlights: [
          `Pricing details are verified directly from ${websiteUrl}`,
        ],
      },
    ],
    integrationsAndApis: [],
    targetCustomers: ['Businesses evaluating ' + cleanTitle],
    useCases: sentences.slice(0, 3),
    productBenefits: sentences.slice(0, 3),
    faqs: [],
    documentationLinks: docLinks,
  };
}

async function extractProductProfileWithGemini(
  db: DatabaseSync,
  websiteUrl: string,
  pages: CrawledPage[]
): Promise<StructuredProductProfile> {
  const ai = getAiClient();
  const corpus = pages
    .map(
      (p, i) =>
        `--- PAGE ${i + 1}: ${p.url} ---\nTITLE: ${p.title}\nDESCRIPTION: ${p.metaDescription}\nCONTENT:\n${p.text.slice(0, 5500)}`
    )
    .join('\n\n');

  const promptText = `Analyze the crawled website pages from ${websiteUrl} and extract structured, strictly factual B2B product intelligence.
Rules:
- Only state facts directly supported by the crawled pages.
- Never invent specific dollar prices if none are stated; use "Contact Sales / See website" when pricing is unstated.
- Provide concise, sales-ready descriptions suitable for a live product demonstration agent.

CRAWLED WEBSITE CONTENT:
${corpus}`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      companyName: { type: Type.STRING },
      productName: { type: Type.STRING },
      tagline: { type: Type.STRING },
      industry: { type: Type.STRING },
      overview: { type: Type.STRING },
      productsAndServices: { type: Type.ARRAY, items: { type: Type.STRING } },
      features: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            description: { type: Type.STRING },
          },
          required: ['name', 'description'],
        },
      },
      softwareModules: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            name: { type: Type.STRING },
            category: { type: Type.STRING },
            summary: { type: Type.STRING },
            demoReady: { type: Type.BOOLEAN },
            keyTalkTrack: { type: Type.STRING },
          },
          required: ['id', 'name', 'category', 'summary', 'demoReady', 'keyTalkTrack'],
        },
      },
      businessWorkflows: { type: Type.ARRAY, items: { type: Type.STRING } },
      pricingPlans: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            targetSegment: { type: Type.STRING },
            billingModel: { type: Type.STRING },
            highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['name', 'targetSegment', 'billingModel', 'highlights'],
        },
      },
      integrationsAndApis: { type: Type.ARRAY, items: { type: Type.STRING } },
      targetCustomers: { type: Type.ARRAY, items: { type: Type.STRING } },
      useCases: { type: Type.ARRAY, items: { type: Type.STRING } },
      productBenefits: { type: Type.ARRAY, items: { type: Type.STRING } },
      faqs: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            question: { type: Type.STRING },
            answer: { type: Type.STRING },
          },
          required: ['question', 'answer'],
        },
      },
      documentationLinks: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            url: { type: Type.STRING },
          },
          required: ['title', 'url'],
        },
      },
    },
    required: [
      'companyName',
      'productName',
      'tagline',
      'industry',
      'overview',
      'productsAndServices',
      'features',
      'softwareModules',
      'businessWorkflows',
      'pricingPlans',
      'integrationsAndApis',
      'targetCustomers',
      'useCases',
      'productBenefits',
      'faqs',
      'documentationLinks',
    ],
  };

  const modelsToTry = [GEMINI_MODELS.reasoning, GEMINI_MODELS.fastLite] as const;
  let lastError: unknown = null;

  for (const modelName of modelsToTry) {
    const started = Date.now();
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        config: {
          responseMimeType: 'application/json',
          responseSchema,
        },
      });

      const tokens = extractUsageTokens(response);
      recordAiUsage(db, {
        operation: 'product_intelligence_extract',
        model: modelName,
        ...tokens,
        latencyMs: Date.now() - started,
        status: 'ok',
      });

      const parsed = JSON.parse(response.text || '{}') as StructuredProductProfile;
      return parsed;
    } catch (err) {
      lastError = err;
      recordAiUsage(db, {
        operation: 'product_intelligence_extract',
        model: modelName,
        latencyMs: Date.now() - started,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // If Gemini text quota is momentarily rate-limited (429) during a live meeting,
  // still return a strictly factual profile parsed directly from the real crawled HTML pages!
  const errMsg = lastError instanceof Error ? lastError.message : String(lastError || '');
  if (pages.length > 0 && /429|RESOURCE_EXHAUSTED|quota|rate/i.test(errMsg)) {
    return buildProfileFromCrawledPages(websiteUrl, pages);
  }
  throw lastError;
}

export async function crawlAndIndexCompanyWebsite(
  db: DatabaseSync,
  params: { websiteUrl: string; companyId?: string; autoRefreshHours?: number }
): Promise<{
  company: CompanyProductRecord;
  sitemapFound: boolean;
  pagesCrawled: number;
  chunksCreated: number;
}> {
  const crawlResult = await crawlWebsite(params.websiteUrl, 6);
  const profile = await extractProductProfileWithGemini(db, crawlResult.normalizedOrigin, crawlResult.pages);

  const companyId =
    params.companyId ||
    `co-${crypto.createHash('sha256').update(crawlResult.normalizedOrigin).digest('hex').slice(0, 10)}`;
  const ts = nowIso();
  const autoRefreshHours = Math.min(720, Math.max(6, Number(params.autoRefreshHours) || 168));
  const confidence = Math.min(99, 72 + crawlResult.pages.length * 4 + (crawlResult.sitemapFound ? 5 : 0));

  db.prepare(
    `INSERT INTO companies_products (
      id, name, website_url, is_self_profile, auto_refresh_hours, status,
      pages_crawled, confidence_coverage, profile_json, last_crawled_at, created_at
    ) VALUES (?, ?, ?, 0, ?, 'Indexed', ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      website_url = excluded.website_url,
      auto_refresh_hours = excluded.auto_refresh_hours,
      status = 'Indexed',
      pages_crawled = excluded.pages_crawled,
      confidence_coverage = excluded.confidence_coverage,
      profile_json = excluded.profile_json,
      last_crawled_at = excluded.last_crawled_at`
  ).run(
    companyId,
    profile.productName || profile.companyName || crawlResult.normalizedOrigin,
    crawlResult.normalizedOrigin,
    autoRefreshHours,
    crawlResult.pages.length,
    confidence,
    JSON.stringify(profile),
    ts,
    ts
  );

  // Build RAG chunks from crawled pages + structured synthesis
  const rawChunks: Array<{ sourceUrl: string; pageTitle: string; section: string; content: string }> = [
    ...profileToKnowledgeChunks(companyId, crawlResult.normalizedOrigin, profile),
  ];
  for (const page of crawlResult.pages) {
    const pieces = chunkText(page.text, 900, 120).slice(0, 5);
    for (const piece of pieces) {
      rawChunks.push({
        sourceUrl: page.url,
        pageTitle: page.title || page.url,
        section: 'Crawled Page Content',
        content: piece,
      });
    }
  }

  const cappedChunks = rawChunks.slice(0, 32);
  let embeddings: number[][] = [];
  try {
    embeddings = await generateEmbeddingsBatch(
      db,
      cappedChunks.map((c) => `${c.section} | ${c.pageTitle}\n${c.content}`)
    );
  } catch (embedErr) {
    console.warn('[MetaMate RAG] Embedding call failed; storing chunks with lexical fallback:', embedErr);
  }

  db.prepare('DELETE FROM knowledge_chunks WHERE company_id = ?').run(companyId);
  const insertChunk = db.prepare(
    `INSERT INTO knowledge_chunks (id, company_id, source_url, page_title, section, content, embedding_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  cappedChunks.forEach((c, idx) => {
    const vec = embeddings[idx] && embeddings[idx].length > 0 ? JSON.stringify(embeddings[idx]) : null;
    insertChunk.run(
      `chk-${crypto.randomUUID().slice(0, 8)}`,
      companyId,
      c.sourceUrl,
      c.pageTitle,
      c.section,
      c.content,
      vec,
      ts
    );
  });

  db.prepare(
    `INSERT INTO crawl_history (id, company_id, website_url, sitemap_found, pages_crawled, chunks_created, status, error_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'Completed', NULL, ?)`
  ).run(
    `crw-${crypto.randomUUID().slice(0, 8)}`,
    companyId,
    crawlResult.normalizedOrigin,
    crawlResult.sitemapFound ? 1 : 0,
    crawlResult.pages.length,
    cappedChunks.length,
    ts
  );

  const company = getCompanyProduct(db, companyId)!;
  return {
    company,
    sitemapFound: crawlResult.sitemapFound,
    pagesCrawled: crawlResult.pages.length,
    chunksCreated: cappedChunks.length,
  };
}

function normalizeHostname(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^["'`(<]+|["'`>),.!?]+$/g, '')
    .replace(/\s+/g, '');
  const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    return new URL(withProto).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return cleaned.toLowerCase().replace(/^www\./, '');
  }
}

export function findCompanyByDomain(db: DatabaseSync, rawDomainOrUrl: string): CompanyProductRecord | null {
  const targetHost = normalizeHostname(rawDomainOrUrl);
  if (!targetHost) return null;
  const all = listCompaniesProducts(db);
  for (const co of all) {
    if (normalizeHostname(co.websiteUrl) === targetHost) {
      return co;
    }
  }
  return null;
}

const KNOWN_PUBLIC_TLDS =
  'com|io|ai|app|so|co|in|org|net|dev|cloud|tech|biz|us|uk|ca|au|de|fr|sg|me|tv|gg|xyz|pro|sh|hq|tools|systems|software|digital|agency|studio|solutions|finance|health|store|shop|site|online|info|edu';

const IGNORED_MEETING_DOMAINS = new Set([
  'meet.google.com',
  'calendar.google.com',
  'localhost',
  '127.0.0.1',
  'metamate.ai',
  'www.metamate.ai',
]);

/**
 * Extracts a public website domain or URL from typed chat OR live voice ASR transcripts.
 * Supports full URLs ("https://stripe.com"), bare domains ("keka.com", "linear.app"),
 * and spoken voice transcripts ("stripe dot com", "notion dot so").
 */
export function extractDomainFromUtterance(rawText: string): string | null {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // 1. Explicit http(s):// URL
  const urlMatch = text.match(/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s"'<>)]*)?)/i);
  if (urlMatch) {
    try {
      const parsed = new URL(urlMatch[0].replace(/[.,!?;:)\]]+$/, ''));
      const host = parsed.hostname.toLowerCase();
      if (!IGNORED_MEETING_DOMAINS.has(host) && !host.endsWith('.run.app')) {
        return parsed.origin + (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '');
      }
    } catch {
      // fall through
    }
  }

  // 2. Bare domain like "zoho.com", "linear.app", "www.freshworks.com" (exclude email addresses)
  const bareRegex = new RegExp(
    `(?:^|[\\s(\\[{"'/:,])((?:www\\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9-]{1,63})*\\.(?:${KNOWN_PUBLIC_TLDS}))(?=$|[\\s)\\]}"',!?;:/])`,
    'gi'
  );
  let bareMatch: RegExpExecArray | null;
  while ((bareMatch = bareRegex.exec(text)) !== null) {
    const startIdx = bareMatch.index;
    const prefixChar = startIdx > 0 ? text[startIdx] : '';
    if (prefixChar === '@') continue;
    const candidate = bareMatch[1].toLowerCase().replace(/[.,!?;:]+$/, '');
    if (!IGNORED_MEETING_DOMAINS.has(candidate) && !candidate.endsWith('.run.app')) {
      return candidate;
    }
  }

  // 3. Spoken voice transcription like "tell me about keka dot com" or "check stripe dot io"
  const spokenRegex = new RegExp(
    `\\b([a-z0-9][a-z0-9-]{1,35})\\s+dot\\s+(${KNOWN_PUBLIC_TLDS})\\b`,
    'i'
  );
  const spokenMatch = text.match(spokenRegex);
  if (spokenMatch) {
    const candidate = `${spokenMatch[1].toLowerCase()}.${spokenMatch[2].toLowerCase()}`;
    if (!IGNORED_MEETING_DOMAINS.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Uses Gemini with live Google Search grounding when a target domain blocks direct
 * server HTTP crawlers (e.g. Cloudflare/WAF) or renders purely via client-side JavaScript.
 */
async function researchDomainWithGeminiSearch(
  db: DatabaseSync,
  hostname: string,
  effectiveOrigin: string
): Promise<CrawledPage[]> {
  const ai = getAiClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODELS.reasoning,
        contents: `Research the official public website ${effectiveOrigin} (domain: ${hostname}) using live Google Search.
Provide a factual, structured briefing covering:
1. Official company name, product name, tagline, and industry.
2. Clear overview of what the product/company does and who its target customers are.
3. Core products, software modules, and key features.
4. Pricing tiers or billing model ONLY if publicly listed (otherwise state "Contact Sales / Public pricing not listed").
5. Key integrations, APIs, and typical business workflows.
6. Common customer FAQs.
Be strictly factual and grounded in current public web information from ${hostname} and authoritative sources.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      })
    );

    const tokens = extractUsageTokens(response);
    recordAiUsage(db, {
      operation: 'domain_live_search_grounding',
      model: GEMINI_MODELS.reasoning,
      ...tokens,
      latencyMs: Date.now() - started,
      status: 'ok',
    });

    const summaryText = (response.text || '').trim();
    if (!summaryText) return [];

    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const groundedPages: CrawledPage[] = [
      {
        url: effectiveOrigin,
        title: `${hostname} — Live Grounded Web Intelligence`,
        metaDescription: `Live search-grounded profile of ${effectiveOrigin}`,
        text: summaryText,
      },
    ];

    const seenUrls = new Set<string>([effectiveOrigin]);
    for (const chunk of chunks) {
      const web = (chunk as { web?: { uri?: string; title?: string } }).web;
      if (web?.uri && !seenUrls.has(web.uri)) {
        seenUrls.add(web.uri);
        groundedPages.push({
          url: web.uri,
          title: web.title || hostname,
          metaDescription: '',
          text: `Grounded source reference for ${hostname}: ${web.title || web.uri}`,
        });
      }
      if (groundedPages.length >= 4) break;
    }

    return groundedPages;
  } catch (err) {
    recordAiUsage(db, {
      operation: 'domain_live_search_grounding',
      model: GEMINI_MODELS.reasoning,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

/**
 * Low-latency live-meeting domain crawler:
 * - Instant cache hit if domain is already indexed in SQLite.
 * - Fast parallel crawl (homepage + up to 2 high-value pages) + automatic Gemini Search grounding
 *   fallback for Cloudflare/WAF/JS-rendered sites so ANY real public domain is learned immediately.
 * - Saves immediately to SQLite and populates vector embeddings asynchronously so voice response has zero extra delay.
 */
export async function learnCompanyDomainInstant(
  db: DatabaseSync,
  rawDomainOrUrl: string
): Promise<{
  company: CompanyProductRecord;
  alreadyIndexed: boolean;
  pagesCrawled: number;
  chunksCreated: number;
  sourceUrls: string[];
}> {
  const cleaned = rawDomainOrUrl
    .trim()
    .replace(/^["'`(<]+|["'`>),.!?]+$/g, '')
    .replace(/\s+/g, '');

  const existing = findCompanyByDomain(db, cleaned);
  if (existing) {
    return {
      company: existing,
      alreadyIndexed: true,
      pagesCrawled: existing.pagesCrawled,
      chunksCreated: existing.chunkCount,
      sourceUrls: [existing.websiteUrl, ...existing.profile.documentationLinks.map((d) => d.url).slice(0, 3)],
    };
  }

  const rootUrl = await assertSafePublicUrl(cleaned);
  const origin = rootUrl.origin;
  const hostname = rootUrl.hostname.toLowerCase();
  const baseHostBare = hostname.replace(/^www\./, '');

  // Fetch homepage (and try www. fallback if bare domain fails) with tight live-call timeout
  let rootHtml = await fetchTextSafe(rootUrl.toString(), 3800, 180_000);
  let effectiveOrigin = origin;
  let effectiveRoot = rootUrl.toString();
  if (!rootHtml && !hostname.startsWith('www.')) {
    const wwwUrl = `${rootUrl.protocol}//www.${hostname}${rootUrl.pathname}`;
    rootHtml = await fetchTextSafe(wwwUrl, 3800, 180_000);
    if (rootHtml) {
      effectiveOrigin = `${rootUrl.protocol}//www.${hostname}`;
      effectiveRoot = wwwUrl;
    }
  }

  const pages: CrawledPage[] = [];

  if (rootHtml) {
    const rootParsed = stripHtmlToText(rootHtml);
    if (rootParsed.text.length >= 60) {
      pages.push({
        url: effectiveRoot,
        title: rootParsed.title || hostname,
        metaDescription: rootParsed.metaDescription,
        text: rootParsed.text,
      });
    }

    // Pick up to 2 highest-value internal links (e.g. pricing, features, product, about) in parallel
    const candidateSet = new Set<string>();
    for (const link of rootParsed.links) {
      try {
        const resolved = new URL(link, effectiveOrigin);
        if (
          (resolved.protocol === 'https:' || resolved.protocol === 'http:') &&
          resolved.hostname.toLowerCase().replace(/^www\./, '') === baseHostBare
        ) {
          resolved.hash = '';
          resolved.search = '';
          if (resolved.toString() !== effectiveRoot) {
            candidateSet.add(resolved.toString());
          }
        }
      } catch {
        // ignore invalid relative links
      }
    }

    const topInternal = Array.from(candidateSet)
      .map((u) => ({ url: u, score: scoreCandidateUrl(u) }))
      .filter((item) => item.score >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);

    const subPages = await Promise.all(
      topInternal.map(async (item) => {
        const html = await fetchTextSafe(item.url, 3200, 150_000);
        if (!html) return null;
        const parsed = stripHtmlToText(html);
        if (parsed.text.length < 100) return null;
        return {
          url: item.url,
          title: parsed.title || item.url,
          metaDescription: parsed.metaDescription,
          text: parsed.text,
        } satisfies CrawledPage;
      })
    );
    for (const p of subPages) {
      if (p) pages.push(p);
    }
  }

  // If direct HTTP fetch was blocked (Cloudflare/WAF) or returned thin JS-shell HTML,
  // immediately enrich with live Google Search grounded research so MetaMate answers right away!
  const totalExtractedChars = pages.reduce((acc, p) => acc + p.text.length, 0);
  if (totalExtractedChars < 280) {
    const groundedPages = await researchDomainWithGeminiSearch(db, baseHostBare, effectiveOrigin);
    if (groundedPages.length > 0) {
      pages.unshift(...groundedPages);
    }
  }

  if (pages.length === 0) {
    throw new Error(
      `Could not retrieve public product information for ${rootUrl.hostname}. Please verify the domain name.`
    );
  }

  const profile = await extractProductProfileWithGemini(db, effectiveOrigin, pages);
  const companyId = `co-${crypto.createHash('sha256').update(baseHostBare).digest('hex').slice(0, 10)}`;
  const ts = nowIso();
  const confidence = Math.min(97, 74 + pages.length * 6);

  db.prepare(
    `INSERT INTO companies_products (
      id, name, website_url, is_self_profile, auto_refresh_hours, status,
      pages_crawled, confidence_coverage, profile_json, last_crawled_at, created_at
    ) VALUES (?, ?, ?, 0, 168, 'Indexed', ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      website_url = excluded.website_url,
      status = 'Indexed',
      pages_crawled = excluded.pages_crawled,
      confidence_coverage = excluded.confidence_coverage,
      profile_json = excluded.profile_json,
      last_crawled_at = excluded.last_crawled_at`
  ).run(
    companyId,
    profile.productName || profile.companyName || hostname,
    effectiveOrigin,
    pages.length,
    confidence,
    JSON.stringify(profile),
    ts,
    ts
  );

  const rawChunks: Array<{ sourceUrl: string; pageTitle: string; section: string; content: string }> = [
    ...profileToKnowledgeChunks(companyId, effectiveOrigin, profile),
  ];
  for (const page of pages) {
    const pieces = chunkText(page.text, 900, 120).slice(0, 4);
    for (const piece of pieces) {
      rawChunks.push({
        sourceUrl: page.url,
        pageTitle: page.title || page.url,
        section: 'Live Crawled Page',
        content: piece,
      });
    }
  }
  const cappedChunks = rawChunks.slice(0, 24);

  db.prepare('DELETE FROM knowledge_chunks WHERE company_id = ?').run(companyId);
  const insertChunk = db.prepare(
    `INSERT INTO knowledge_chunks (id, company_id, source_url, page_title, section, content, embedding_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
  );
  const insertedIds: string[] = [];
  for (const c of cappedChunks) {
    const id = `chk-${crypto.randomUUID().slice(0, 8)}`;
    insertedIds.push(id);
    insertChunk.run(id, companyId, c.sourceUrl, c.pageTitle, c.section, c.content, ts);
  }

  db.prepare(
    `INSERT INTO crawl_history (id, company_id, website_url, sitemap_found, pages_crawled, chunks_created, status, error_message, created_at)
     VALUES (?, ?, ?, 0, ?, ?, 'Completed', NULL, ?)`
  ).run(`crw-${crypto.randomUUID().slice(0, 8)}`, companyId, effectiveOrigin, pages.length, cappedChunks.length, ts);

  // Fire vector embeddings in the background so live voice call responds immediately
  void generateEmbeddingsBatch(
    db,
    cappedChunks.map((c) => `${c.section} | ${c.pageTitle}\n${c.content}`)
  )
    .then((vecs) => {
      const upd = db.prepare('UPDATE knowledge_chunks SET embedding_json = ? WHERE id = ?');
      insertedIds.forEach((id, idx) => {
        if (vecs[idx] && vecs[idx].length > 0) {
          upd.run(JSON.stringify(vecs[idx]), id);
        }
      });
    })
    .catch(() => {
      // Lexical search remains active if embedding generation fails
    });

  const company = getCompanyProduct(db, companyId)!;
  return {
    company,
    alreadyIndexed: false,
    pagesCrawled: pages.length,
    chunksCreated: cappedChunks.length,
    sourceUrls: pages.map((p) => p.url),
  };
}

// ---------------------------------------------------------------------------
// Vector Similarity Search + Source-Cited RAG Retrieval
// ---------------------------------------------------------------------------

export async function searchProductKnowledgeRag(
  db: DatabaseSync,
  companyId: string,
  query: string,
  topK = 5
): Promise<RagChunkMatch[]> {
  const rows = db
    .prepare(
      'SELECT id, company_id, source_url, page_title, section, content, embedding_json FROM knowledge_chunks WHERE company_id = ?'
    )
    .all(companyId) as Array<Record<string, unknown>>;

  if (rows.length === 0) return [];

  // Lazily embed any seeded chunks that don't have vectors yet
  const unembeddedRows = rows.filter((r) => !r.embedding_json);
  if (unembeddedRows.length > 0) {
    try {
      const vecs = await generateEmbeddingsBatch(
        db,
        unembeddedRows.map((r) => `${String(r.section)} | ${String(r.page_title)}\n${String(r.content)}`)
      );
      const upd = db.prepare('UPDATE knowledge_chunks SET embedding_json = ? WHERE id = ?');
      unembeddedRows.forEach((r, idx) => {
        if (vecs[idx] && vecs[idx].length > 0) {
          const serialized = JSON.stringify(vecs[idx]);
          upd.run(serialized, String(r.id));
          r.embedding_json = serialized;
        }
      });
    } catch {
      // Proceed with lexical scoring if embedding service temporarily unavailable
    }
  }

  let queryVector: number[] | null = null;
  try {
    const qVecs = await generateEmbeddingsBatch(db, [query]);
    if (qVecs[0] && qVecs[0].length > 0) {
      queryVector = qVecs[0];
    }
  } catch {
    queryVector = null;
  }

  const scored: RagChunkMatch[] = rows.map((r) => {
    const content = String(r.content);
    const title = String(r.page_title);
    const section = String(r.section);
    let score = lexicalScore(query, `${title} ${section} ${content}`) * 0.45;
    if (queryVector && r.embedding_json) {
      try {
        const vec = JSON.parse(String(r.embedding_json)) as number[];
        const cos = cosineSimilarity(queryVector, vec);
        score = cos * 0.78 + lexicalScore(query, `${title} ${section} ${content}`) * 0.22;
      } catch {
        // fallback to lexical score
      }
    }
    return {
      id: String(r.id),
      companyId: String(r.company_id),
      sourceUrl: String(r.source_url),
      pageTitle: title,
      section,
      content,
      score: Number(score.toFixed(4)),
    };
  });

  return scored.sort((a, b) => b.score - a.score).slice(0, topK);
}

export async function answerQuestionWithRag(
  db: DatabaseSync,
  companyId: string,
  question: string
): Promise<{
  answer: string;
  grounded: boolean;
  sources: Array<{ title: string; url: string; section: string; score: number; excerpt: string }>;
}> {
  const company = getCompanyProduct(db, companyId);
  if (!company) {
    throw new Error('Selected company/product knowledge base was not found.');
  }
  const matches = await searchProductKnowledgeRag(db, companyId, question, 5);
  const contextText = matches
    .map(
      (m, idx) =>
        `[Source ${idx + 1}] ${m.pageTitle} (${m.sourceUrl}) — ${m.section}\n${m.content}`
    )
    .join('\n\n');

  const ai = getAiClient();
  const started = Date.now();
  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODELS.reasoning,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are MetaMate's Product Knowledge Specialist answering a prospect question about ${company.profile.productName} (${company.websiteUrl}).
Strict rules:
- Base your answer ONLY on the retrieved knowledge sources below.
- Never invent features, dollar prices, compliance certifications, or integrations not present in the sources.
- If pricing is requested and only Contact Sales is listed, state clearly that pricing is customized via Contact Sales.
- If the sources do not contain the answer, clearly state that you do not have verified documentation on that specific detail and offer to connect a human specialist.
- Keep your answer clear, natural, and concise (2–4 sentences), citing [Source N] inline where appropriate.

RETRIEVED KNOWLEDGE SOURCES:
${contextText}

QUESTION:
${question}`,
              },
            ],
          },
        ],
      })
    );

    const tokens = extractUsageTokens(response);
    recordAiUsage(db, {
      operation: 'rag_answer_question',
      model: GEMINI_MODELS.reasoning,
      ...tokens,
      latencyMs: Date.now() - started,
      status: 'ok',
    });

    return {
      answer: (response.text || '').trim(),
      grounded: matches.length > 0,
      sources: matches.map((m) => ({
        title: m.pageTitle,
        url: m.sourceUrl,
        section: m.section,
        score: m.score,
        excerpt: m.content.slice(0, 220),
      })),
    };
  } catch (err) {
    recordAiUsage(db, {
      operation: 'rag_answer_question',
      model: GEMINI_MODELS.reasoning,
      latencyMs: Date.now() - started,
      status: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

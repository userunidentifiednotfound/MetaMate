import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Check,
  FileText,
  Globe,
  Menu,
  Mic,
  Monitor,
  Play,
  Shield,
  Target,
  TrendingUp,
  Users,
  X,
  Zap,
  ClipboardCheck,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { ContactSalesModal } from '../components/ContactSalesModal';
import { AuthModal } from '../components/AuthModal';
import type { SalesInquiry } from '../types/metamate';

const EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface InvoiceDemoRow {
  id: string;
  client: string;
  amount: string;
  status: 'Approved' | 'In review' | 'Duplicate';
  cursorLabel: string;
  stepLabel: string;
  stepPercent: number;
  nextLabel: string;
  leadScore: number;
  leadDelta: string;
  messages: Array<{ speaker: 'Sara' | 'MetaMate'; text: string }>;
}

const DEMO_INVOICES: InvoiceDemoRow[] = [
  {
    id: 'INV-2041',
    client: 'Northwind Labs',
    amount: '$18,400',
    status: 'Approved',
    cursorLabel: 'MetaMate · inspecting auto-approval',
    stepLabel: '1 / 5',
    stepPercent: 22,
    nextLabel: 'Next: review threshold policy',
    leadScore: 76,
    leadDelta: '+3',
    messages: [
      { speaker: 'Sara', text: 'How does Ledgerly approve clean invoices?' },
      {
        speaker: 'MetaMate',
        text: 'Invoices matching an existing PO under $25k clear automatically with a full audit record.',
      },
      { speaker: 'Sara', text: 'What happens if someone submits a duplicate?' },
    ],
  },
  {
    id: 'INV-2042',
    client: 'Acme Corp',
    amount: '$7,250',
    status: 'In review',
    cursorLabel: 'MetaMate · opening approval queue',
    stepLabel: '2 / 5',
    stepPercent: 44,
    nextLabel: 'Next: duplicate invoice check',
    leadScore: 79,
    leadDelta: '+4',
    messages: [
      { speaker: 'Sara', text: 'Why is the Acme Corp invoice paused in review?' },
      {
        speaker: 'MetaMate',
        text: 'Its cost center changed from last month, so Ledgerly routed it to finance for one-click sign-off.',
      },
      { speaker: 'Sara', text: 'Can it block duplicate invoices too?' },
    ],
  },
  {
    id: 'INV-2043',
    client: 'Lumen Health',
    amount: '$12,900',
    status: 'Duplicate',
    cursorLabel: 'MetaMate · opening rule editor',
    stepLabel: '3 / 5',
    stepPercent: 60,
    nextLabel: 'Next: approval escalation',
    leadScore: 82,
    leadDelta: '+6',
    messages: [
      { speaker: 'Sara', text: 'Can it block duplicate invoices?' },
      {
        speaker: 'MetaMate',
        text: 'It does. I raised a duplicate and it stopped at approval.',
      },
      { speaker: 'Sara', text: 'Show me the rule that does that.' },
    ],
  },
  {
    id: 'INV-2044',
    client: 'Vector Studio',
    amount: '$3,100',
    status: 'Approved',
    cursorLabel: 'MetaMate · exporting ERP journal',
    stepLabel: '4 / 5',
    stepPercent: 80,
    nextLabel: 'Next: post-call summary report',
    leadScore: 86,
    leadDelta: '+8',
    messages: [
      { speaker: 'Sara', text: 'Does this sync straight back to NetSuite?' },
      {
        speaker: 'MetaMate',
        text: 'Yes—approved invoices sync on a two-way webhook so your ledger stays reconciled.',
      },
      { speaker: 'Sara', text: 'Can you share a summary with our CFO?' },
    ],
  },
];

const LOGO_PARTNERS = ['Vector', 'Lumen', 'Brightline', 'Northwind', 'Ledgerly', 'Cobalt'];

const HOW_IT_WORKS_STEPS = [
  {
    num: '01',
    title: 'Teach it your product',
    body: 'Add one URL. MetaMate crawls pages, extracts features and pricing, and builds demo flows you can review.',
  },
  {
    num: '02',
    title: 'Connect the calendar',
    body: 'Authorize Google Calendar and Meet. Only meetings you approve can be joined, and you can revoke access at any time.',
  },
  {
    num: '03',
    title: 'Let it run the meeting',
    body: 'The agent joins on time, prepares from the CRM record, answers questions and demonstrates live software.',
  },
  {
    num: '04',
    title: 'Read the report',
    body: 'Summary, objections, buying signals, budget notes and next steps land in your dashboard as PDF or CSV.',
  },
];

const GOVERNANCE_CARDS = [
  {
    title: 'Meetings need your approval',
    body: 'The agent joins only events you authorize in the dashboard or the calendar rule you set.',
  },
  {
    title: 'No prices, no promises',
    body: 'It never confirms pricing, discounts, contracts or delivery dates. Those requests go to a human.',
  },
  {
    title: 'No account changes',
    body: 'Demo accounts are read-only by default. Writes need an explicit, per-flow approval.',
  },
  {
    title: 'Full audit trail',
    body: 'Every action, click, question and answer is logged with a timestamp and the source it used.',
  },
];

const USE_CASES = [
  {
    id: 'saas-sales',
    title: 'SaaS sales',
    body: 'Absorb repetitive introductory product walkthroughs so account executives focus their calendar on late-stage closes.',
    outcome: 'Instant qualification & structured hand-off',
  },
  {
    id: 'agencies',
    title: 'Agencies',
    body: 'Index multiple client products from their public websites and deliver accurate, tailored demos across every engagement.',
    outcome: 'Multi-company knowledge switching in seconds',
  },
  {
    id: 'pre-sales',
    title: 'Pre-sales',
    body: 'Standardize technical feature demonstrations across every time zone with live screen understanding and source-cited answers.',
    outcome: 'Consistent walkthroughs without SE bottlenecks',
  },
  {
    id: 'founders',
    title: 'Founders',
    body: 'Run founder-quality live demos around the clock while keeping leadership focused on shipping product and closing enterprise deals.',
    outcome: 'Automated post-call reports & buying signals',
  },
];

const PRICING_PLANS: Array<{
  name: SalesInquiry['plan'];
  audience: string;
  description: string;
  featured: boolean;
  bullets: string[];
}> = [
  {
    name: 'Starter',
    audience: 'Focused product teams',
    description: 'Crawl one product website, connect Google Calendar, and run live autonomous demonstrations.',
    featured: false,
    bullets: [
      '1 indexed product & RAG knowledge base',
      'Live voice & screen-aware product demos',
      'Google Calendar & Meet scheduling',
      'Automatic post-meeting reports (PDF/CSV)',
    ],
  },
  {
    name: 'Professional',
    audience: 'Scaling revenue teams',
    description: 'Multi-product intelligence, live browser demos, AI sales analytics, and full governance controls.',
    featured: true,
    bullets: [
      'Unlimited company & product URLs',
      'Live software demo control center',
      'Lead qualification & rep performance analytics',
      'Human approval queue & immutable audit log',
    ],
  },
  {
    name: 'Enterprise',
    audience: 'Global GTM organizations',
    description: 'Custom CRM integrations, dedicated security guardrails, role-based access, and tailored onboarding.',
    featured: false,
    bullets: [
      'Custom SSO, RBAC & read-only demo policies',
      'Dedicated multi-region deployment options',
      'Custom CRM & executive BI report exports',
      'Solutions engineering onboarding support',
    ],
  },
];

export function LandingPage() {
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeRowIndex, setActiveRowIndex] = useState(2); // Default INV-2043 Duplicate matching PDF
  const [authModal, setAuthModal] = useState<{ open: boolean; mode: 'signin' | 'getstarted' }>({
    open: false,
    mode: 'signin',
  });
  const [salesModal, setSalesModal] = useState<{ open: boolean; plan: SalesInquiry['plan'] }>({
    open: false,
    plan: 'Professional',
  });

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const activeDemo = DEMO_INVOICES[activeRowIndex];

  const fadeUp = (delay = 0) =>
    prefersReducedMotion
      ? {}
      : {
          initial: { opacity: 0, y: 18 },
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true, amount: 0.2 as const },
          transition: { duration: 0.55, delay, ease: EASE_OUT },
        };

  return (
    <div id="top" className="min-h-screen bg-[#FFFFFF] text-[#0A0A0A] antialiased selection:bg-[#FFF0E6] selection:text-[#0A0A0A]">
      {/* Top Navigation — Clean 3-Zone Contract matching PDF */}
      <header
        className={`sticky top-0 z-40 bg-white/95 backdrop-blur-md transition-colors duration-200 ${
          scrolled ? 'border-b border-neutral-200/80' : 'border-b border-transparent'
        }`}
      >
        <div className="max-w-[1120px] mx-auto px-6 h-[72px] flex items-center justify-between gap-8">
          <a href="#top" className="focus-visible:outline-none">
            <BrandMark size="sm" />
          </a>

          <nav className="hidden md:flex items-center gap-8 text-[14px] font-medium text-neutral-600">
            <a href="#product" className="hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0">
              Product
            </a>
            <a href="#how-it-works" className="hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0">
              How it works
            </a>
            <a href="#use-cases" className="hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0">
              Use cases
            </a>
            <a href="#pricing" className="hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-5 shrink-0">
            <button
              type="button"
              onClick={() => setAuthModal({ open: true, mode: 'signin' })}
              className="text-[14px] font-medium text-neutral-700 hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0"
            >
              Sign in
            </button>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-full transition-colors whitespace-nowrap shrink-0"
            >
              <span>Open dashboard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 text-neutral-700 hover:text-[#0A0A0A] rounded-lg"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-neutral-200 bg-white px-6 py-4 space-y-3">
            <div className="flex flex-col gap-2.5 text-sm font-medium text-neutral-700">
              <a href="#product" onClick={() => setMobileMenuOpen(false)} className="py-1">
                Product
              </a>
              <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} className="py-1">
                How it works
              </a>
              <a href="#use-cases" onClick={() => setMobileMenuOpen(false)} className="py-1">
                Use cases
              </a>
              <a href="#pricing" onClick={() => setMobileMenuOpen(false)} className="py-1">
                Pricing
              </a>
            </div>
            <div className="pt-3 border-t border-neutral-100 flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setAuthModal({ open: true, mode: 'signin' });
                }}
                className="px-4 py-2 text-xs font-semibold text-neutral-700 border border-neutral-300 rounded-full"
              >
                Sign in
              </button>
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0A0A0A] rounded-full"
              >
                <span>Open dashboard</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* ================================================================= */}
        {/* HERO SECTION (Exact Page 1 Match)                                 */}
        {/* ================================================================= */}
        <section className="pt-12 sm:pt-16 pb-16 px-6">
          <div className="max-w-[1040px] mx-auto text-center">
            {/* Subtle Preview Eyebrow Link */}
            <motion.div
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EASE_OUT }}
              className="flex justify-center"
            >
              <Link
                to="/dashboard/live-console"
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-[12px] font-medium text-neutral-600 bg-white border border-neutral-200 rounded-full hover:border-neutral-300 transition-colors"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF6B1A]" aria-hidden="true" />
                <span>Live meeting console — product interface</span>
                <ArrowRight className="w-3 h-3 text-neutral-400" />
              </Link>
            </motion.div>

            {/* Dominant Editorial Hero Headline */}
            <motion.h1
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.06, ease: EASE_OUT }}
              className="mt-7 text-[40px] sm:text-[56px] lg:text-[64px] font-extrabold tracking-[-0.038em] leading-[1.06] text-[#0A0A0A] text-balance max-w-[780px] mx-auto"
            >
              The AI sales engineer
              <br />
              that{' '}
              <span className="relative inline-block">
                <span className="relative z-10">demos your product</span>
                <span
                  aria-hidden="true"
                  className="absolute left-0 right-0 bottom-1 sm:bottom-1.5 h-[7px] sm:h-[9px] rounded-full bg-[#FF6B1A]/30 -z-0"
                />
              </span>
            </motion.h1>

            {/* Concise Value Proposition */}
            <motion.p
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.12, ease: EASE_OUT }}
              className="mt-6 text-[16px] sm:text-[18px] text-neutral-500 leading-[1.6] max-w-[590px] mx-auto"
            >
              MetaMate learns your product from one URL, joins your meetings, understands the
              conversation and the shared screen, then runs the demonstration itself — and writes
              the report when it ends.
            </motion.p>

            {/* Primary & Secondary Action Pills */}
            <motion.div
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.18, ease: EASE_OUT }}
              className="mt-8 flex flex-wrap items-center justify-center gap-3.5"
            >
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-2 px-6 py-3 text-[14px] font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-full transition-all shadow-[0_6px_20px_rgba(10,10,10,0.14)] whitespace-nowrap"
              >
                <span>Open the dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 px-6 py-3 text-[14px] font-semibold text-[#0A0A0A] bg-white border border-neutral-200 hover:border-neutral-400 rounded-full transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>See how it works</span>
              </a>
            </motion.div>

            {/* Three Subtle Checkmark Proof Points */}
            <motion.div
              initial={prefersReducedMotion ? undefined : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.55, delay: 0.24, ease: EASE_OUT }}
              className="mt-7 flex flex-wrap items-center justify-center gap-x-7 gap-y-2 text-[13px] text-neutral-500"
            >
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Joins Google Meet</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Reads shared screens</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Demos real software</span>
              </span>
            </motion.div>

            {/* =============================================================== */}
            {/* INTERACTIVE HERO DEMO WINDOW (Ledgerly / Invoices — Exact PDF)  */}
            {/* =============================================================== */}
            <motion.div
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.22, ease: EASE_OUT }}
              className="relative mt-12 sm:mt-14 max-w-[920px] mx-auto text-left"
            >
              {/* Soft Warm Peach Ambient Halo behind the Window (exact Page 1 glow) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-8 -inset-y-6 rounded-[40px] blur-3xl opacity-75"
                style={{
                  background:
                    'radial-gradient(60% 55% at 50% 48%, rgba(255, 138, 76, 0.16) 0%, rgba(255, 198, 165, 0.08) 55%, rgba(255, 255, 255, 0) 100%)',
                }}
              />

              {/* Floating Top-Right Lead Score Card */}
              <div className="hidden lg:block absolute -top-5 -right-5 z-20 bg-white border border-neutral-200/90 rounded-2xl px-4 py-3 shadow-[0_12px_32px_rgba(10,10,10,0.08)]">
                <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">Lead score</p>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-[22px] font-bold tracking-tight text-[#0A0A0A] tabular-nums">
                    {activeDemo.leadScore}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-600 tabular-nums">
                    <TrendingUp className="w-3 h-3" />
                    <span>{activeDemo.leadDelta}</span>
                  </span>
                </div>
              </div>

              {/* Floating Bottom-Left Report Ready Card */}
              <div className="hidden lg:flex items-center gap-2.5 absolute -bottom-5 left-3 z-20 bg-white border border-neutral-200/90 rounded-2xl px-3.5 py-2.5 shadow-[0_12px_32px_rgba(10,10,10,0.08)]">
                <div className="w-8 h-8 rounded-lg bg-[#FFF4ED] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 text-[#FF6B1A]" />
                </div>
                <div>
                  <p className="text-[12px] font-semibold text-[#0A0A0A] leading-tight">Report ready</p>
                  <p className="text-[11px] text-neutral-400 leading-tight mt-0.5">PDF · sent to Ava</p>
                </div>
              </div>

              {/* Floating Bottom-Right No Commitments Made Card */}
              <div className="hidden lg:flex items-start gap-2 absolute bottom-5 -right-5 z-20 bg-white border border-neutral-200/90 rounded-2xl px-3.5 py-2.5 shadow-[0_12px_32px_rgba(10,10,10,0.08)]">
                <Check className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <p className="text-[12px] font-semibold text-[#0A0A0A] leading-tight">No commitments made</p>
                  <p className="text-[11px] text-neutral-400 leading-tight mt-0.5">Pricing needs your approval</p>
                </div>
              </div>

              {/* Main Browser Window Frame */}
              <div className="relative z-10 bg-white border border-neutral-200/90 rounded-[22px] shadow-[0_24px_64px_rgba(15,15,15,0.08)] overflow-hidden">
                {/* Browser Top Bar */}
                <div className="px-4 py-3 border-b border-neutral-100 bg-[#FCFCFC] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-neutral-200" />
                    <span className="w-2.5 h-2.5 rounded-full bg-neutral-200" />
                    <span className="w-2.5 h-2.5 rounded-full bg-neutral-200" />
                  </div>

                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-neutral-200/80 text-[11px] font-mono text-neutral-500">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>meet.google.com/acme-discovery</span>
                  </div>

                  <span className="text-[10px] font-mono font-semibold tracking-wider text-neutral-400">LIVE</span>
                </div>

                {/* Browser Body Split: Left Shared App Canvas + Right MetaMate Agent Panel */}
                <div className="grid grid-cols-1 lg:grid-cols-12">
                  {/* Left 7 Columns: Ledgerly / Invoices Live Demo Canvas */}
                  <div className="lg:col-span-7 p-5 sm:p-6 border-b lg:border-b-0 lg:border-r border-neutral-100 bg-white flex flex-col justify-between gap-5">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-4">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-md bg-[#0A0A0A] text-white text-[11px] font-bold flex items-center justify-center">
                            L
                          </span>
                          <span className="text-[13px] font-semibold text-[#0A0A0A]">Ledgerly</span>
                          <span className="text-[13px] text-neutral-300">/</span>
                          <span className="text-[13px] text-neutral-500">Invoices</span>
                        </div>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFF5EE] border border-[#FFE0CC] text-[11px] font-medium text-[#D95511]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#FF6B1A]" />
                          <span>MetaMate is sharing</span>
                        </span>
                      </div>

                      {/* Interactive Invoice Table */}
                      <div className="rounded-xl border border-neutral-200/80 overflow-hidden">
                        <div className="grid grid-cols-12 px-3.5 py-2 bg-[#FAFAFA] border-b border-neutral-100 text-[10px] font-mono uppercase tracking-wider text-neutral-400">
                          <span className="col-span-3">Invoice</span>
                          <span className="col-span-6">Client</span>
                          <span className="col-span-3 text-right">Status</span>
                        </div>
                        <div className="divide-y divide-neutral-100">
                          {DEMO_INVOICES.map((row, idx) => {
                            const selected = idx === activeRowIndex;
                            const statusStyles =
                              row.status === 'Approved'
                                ? 'bg-emerald-50 text-emerald-700'
                                : row.status === 'In review'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-red-50 text-red-600';
                            return (
                              <button
                                key={row.id}
                                type="button"
                                onClick={() => setActiveRowIndex(idx)}
                                className={`w-full grid grid-cols-12 items-center px-3.5 py-2.5 text-left transition-colors ${
                                  selected ? 'bg-[#FFF9F5]' : 'bg-white hover:bg-neutral-50/70'
                                }`}
                              >
                                <span className="col-span-3 text-[12px] font-mono font-medium text-[#0A0A0A] tabular-nums">
                                  {row.id}
                                </span>
                                <span className="col-span-6 text-[12px] text-neutral-700 truncate pr-2">
                                  {row.client}{' '}
                                  <span className="text-neutral-400 font-mono tabular-nums ml-1">{row.amount}</span>
                                </span>
                                <span className="col-span-3 flex justify-end">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusStyles}`}
                                  >
                                    {row.status}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Cursor Action Pill */}
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0A0A0A] text-white text-[11px] font-medium shadow-sm">
                          <span className="text-[#FF6B1A]">▸</span>
                          <span>{activeDemo.cursorLabel}</span>
                        </span>
                        <span className="text-[11px] text-neutral-400 hidden sm:inline">
                          Click any row to inspect step
                        </span>
                      </div>
                    </div>

                    {/* Bottom 3 Compact Telemetry Cards */}
                    <div className="grid grid-cols-3 gap-2.5 pt-2">
                      <div className="p-2.5 rounded-xl bg-[#FAFAFA] border border-neutral-200/70">
                        <p className="text-[9px] font-mono uppercase tracking-wider text-neutral-400">Steps shown</p>
                        <p className="text-[13px] font-bold text-[#0A0A0A] mt-0.5 font-mono tabular-nums">
                          {activeDemo.stepLabel}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#FAFAFA] border border-neutral-200/70">
                        <p className="text-[9px] font-mono uppercase tracking-wider text-neutral-400">
                          Duplicate blocked
                        </p>
                        <p className="text-[13px] font-bold text-[#0A0A0A] mt-0.5 font-mono tabular-nums">1</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#FAFAFA] border border-neutral-200/70">
                        <p className="text-[9px] font-mono uppercase tracking-wider text-neutral-400">Call length</p>
                        <p className="text-[13px] font-bold text-[#0A0A0A] mt-0.5 font-mono tabular-nums">18:42</p>
                      </div>
                    </div>
                  </div>

                  {/* Right 5 Columns: MetaMate Live Demo Agent Panel */}
                  <div className="lg:col-span-5 p-5 sm:p-6 bg-[#FAFAFA]/70 flex flex-col justify-between gap-5">
                    <div className="space-y-4">
                      {/* Agent Header + Animated Orange Waveform */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-[#0A0A0A] text-white flex items-center justify-center font-bold text-xs shrink-0">
                            M
                          </div>
                          <div>
                            <p className="text-[13px] font-bold text-[#0A0A0A] leading-tight">MetaMate</p>
                            <p className="text-[11px] text-neutral-500 leading-tight mt-0.5">
                              Demo agent · speaking
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 h-4" aria-hidden="true">
                          {[0.55, 1, 0.7, 0.9, 0.45, 0.8].map((h, i) => (
                            <span
                              key={i}
                              className="w-[2.5px] rounded-full bg-[#FF6B1A] animate-metamate-wave"
                              style={{
                                height: `${Math.round(h * 16)}px`,
                                animationDelay: `${i * 0.12}s`,
                              }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Live Transcript Snippets */}
                      <div className="space-y-2.5">
                        {activeDemo.messages.map((msg, i) => (
                          <div
                            key={i}
                            className={`rounded-xl px-3.5 py-2.5 text-[12px] leading-relaxed border ${
                              msg.speaker === 'MetaMate'
                                ? 'bg-[#FFF5EE] border-[#FFE0CC] text-neutral-800'
                                : 'bg-white border-neutral-200/75 text-neutral-700'
                            }`}
                          >
                            <span
                              className={`font-semibold mr-1.5 ${
                                msg.speaker === 'MetaMate' ? 'text-[#D95511]' : 'text-[#0A0A0A]'
                              }`}
                            >
                              {msg.speaker}
                            </span>
                            <span>{msg.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Demo Flow Progress Footer */}
                    <div className="p-3.5 rounded-xl bg-white border border-neutral-200/80 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#0A0A0A]">Demo flow</span>
                        <span className="font-mono text-neutral-400 tabular-nums">{activeDemo.stepLabel}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#FF6B1A] transition-all duration-300"
                          style={{ width: `${activeDemo.stepPercent}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-neutral-500 flex items-center gap-1">
                        <Zap className="w-3 h-3 text-[#FF6B1A]" />
                        <span>{activeDemo.nextLabel}</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* =============================================================== */}
            {/* CUSTOMER LOGO STRIP (Exact Page 1 Match)                        */}
            {/* =============================================================== */}
            <div className="mt-16 pt-4">
              <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-neutral-400">
                Built for teams that sell software
              </p>
              <div className="relative mt-5 overflow-hidden max-w-[820px] mx-auto">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-20 z-10 bg-gradient-to-r from-white to-transparent"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-20 z-10 bg-gradient-to-l from-white to-transparent"
                />
                <div className="flex items-center gap-12 w-max animate-metamate-marquee">
                  {[...LOGO_PARTNERS, ...LOGO_PARTNERS, ...LOGO_PARTNERS].map((name, idx) => (
                    <span
                      key={`${name}-${idx}`}
                      className="text-[16px] font-semibold tracking-tight text-neutral-400/80 select-none whitespace-nowrap"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* PRODUCT BENTO GRID (Exact Page 1 Bottom Match)                    */}
        {/* ================================================================= */}
        <section id="product" className="py-24 px-6">
          <div className="max-w-[1040px] mx-auto">
            <motion.div {...fadeUp(0)} className="max-w-[540px]">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] font-semibold text-[#FF6B1A]">
                Product
              </p>
              <h2 className="mt-3 text-[34px] sm:text-[42px] font-extrabold tracking-[-0.032em] leading-[1.1] text-[#0A0A0A]">
                One agent, from first
                <br />
                call to signed report
              </h2>
              <p className="mt-4 text-[15px] text-neutral-500 leading-relaxed">
                Each part works on its own. Together they cover the work a sales engineer does
                before, during and after a demonstration.
              </p>
            </motion.div>

            {/* Row 1: 2 Wide Cards */}
            <div className="mt-11 grid grid-cols-1 md:grid-cols-2 gap-4">
              <motion.button
                {...fadeUp(0.05)}
                type="button"
                onClick={() => navigate('/dashboard/product-intelligence')}
                className="group text-left p-7 rounded-2xl bg-white border border-neutral-200/90 hover:border-neutral-300 transition-all hover:-translate-y-0.5 flex flex-col justify-between min-h-[210px]"
              >
                <div className="w-10 h-10 rounded-xl bg-[#FAFAFA] border border-neutral-200/80 flex items-center justify-center text-neutral-700 group-hover:border-[#FF6B1A]/40 group-hover:text-[#FF6B1A] transition-colors">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="mt-8">
                  <h3 className="text-[16px] font-bold tracking-tight text-[#0A0A0A]">
                    Learns your product from a URL
                  </h3>
                  <p className="mt-2 text-[14px] text-neutral-500 leading-relaxed">
                    Point the agent at your website or docs. It maps features, modules, plans and
                    pricing into a searchable knowledge base. No training session needed.
                  </p>
                </div>
              </motion.button>

              <motion.button
                {...fadeUp(0.1)}
                type="button"
                onClick={() => navigate('/dashboard/live-console')}
                className="group text-left p-7 rounded-2xl bg-white border border-neutral-200/90 hover:border-neutral-300 transition-all hover:-translate-y-0.5 flex flex-col justify-between min-h-[210px]"
              >
                <div className="w-10 h-10 rounded-xl bg-[#FAFAFA] border border-neutral-200/80 flex items-center justify-center text-neutral-700 group-hover:border-[#FF6B1A]/40 group-hover:text-[#FF6B1A] transition-colors">
                  <Monitor className="w-4 h-4" />
                </div>
                <div className="mt-8">
                  <h3 className="text-[16px] font-bold tracking-tight text-[#0A0A0A]">
                    Watches the shared screen
                  </h3>
                  <p className="mt-2 text-[14px] text-neutral-500 leading-relaxed">
                    It reads the conversation and the application on screen, then connects the two.
                  </p>
                </div>
              </motion.button>
            </div>

            {/* Row 2: 3 Cards (Card 1 Dark Obsidian Signature Anchor + 2 Clean White Cards) */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              <motion.button
                {...fadeUp(0.14)}
                type="button"
                onClick={() => navigate('/dashboard/demo-center')}
                className="group relative overflow-hidden text-left p-7 rounded-2xl bg-[#0B0B0D] border border-neutral-900 hover:-translate-y-0.5 transition-all flex flex-col justify-between min-h-[220px]"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-12 -left-12 w-48 h-48 rounded-full opacity-55 blur-2xl"
                  style={{
                    background: 'radial-gradient(circle, rgba(255,107,26,0.36) 0%, rgba(11,11,13,0) 72%)',
                  }}
                />
                <div className="relative z-10 w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center text-[#FF6B1A]">
                  <Play className="w-4 h-4" />
                </div>
                <div className="relative z-10 mt-8">
                  <h3 className="text-[16px] font-bold tracking-tight text-white">Runs the demo itself</h3>
                  <p className="mt-2 text-[14px] text-neutral-400 leading-relaxed">
                    Authorized demo accounts only. Playwright clicks, fills and navigates while the
                    agent explains every step.
                  </p>
                </div>
              </motion.button>

              <motion.button
                {...fadeUp(0.18)}
                type="button"
                onClick={() => navigate('/dashboard/live-console')}
                className="group text-left p-7 rounded-2xl bg-white border border-neutral-200/90 hover:border-neutral-300 transition-all hover:-translate-y-0.5 flex flex-col justify-between min-h-[220px]"
              >
                <div className="w-10 h-10 rounded-xl bg-[#FAFAFA] border border-neutral-200/80 flex items-center justify-center text-neutral-700 group-hover:border-[#FF6B1A]/40 group-hover:text-[#FF6B1A] transition-colors">
                  <Mic className="w-4 h-4" />
                </div>
                <div className="mt-8">
                  <h3 className="text-[16px] font-bold tracking-tight text-[#0A0A0A]">Speaks like your best rep</h3>
                  <p className="mt-2 text-[14px] text-neutral-500 leading-relaxed">
                    Natural voice, short answers, real follow-up questions. It handles objections
                    and qualifies as it goes.
                  </p>
                </div>
              </motion.button>

              <motion.button
                {...fadeUp(0.22)}
                type="button"
                onClick={() => navigate('/dashboard/sales-intelligence')}
                className="group text-left p-7 rounded-2xl bg-white border border-neutral-200/90 hover:border-neutral-300 transition-all hover:-translate-y-0.5 flex flex-col justify-between min-h-[220px]"
              >
                <div className="w-10 h-10 rounded-xl bg-[#FAFAFA] border border-neutral-200/80 flex items-center justify-center text-neutral-700 group-hover:border-[#FF6B1A]/40 group-hover:text-[#FF6B1A] transition-colors">
                  <Target className="w-4 h-4" />
                </div>
                <div className="mt-8">
                  <h3 className="text-[16px] font-bold tracking-tight text-[#0A0A0A]">Scores and qualifies</h3>
                  <p className="mt-2 text-[14px] text-neutral-500 leading-relaxed">
                    Budget, authority, need and timing signals become a lead score with the evidence
                    behind it.
                  </p>
                </div>
              </motion.button>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* HOW IT WORKS TIMELINE (Exact Page 2 Top Match)                    */}
        {/* ================================================================= */}
        <section id="how-it-works" className="py-24 px-6">
          <div className="max-w-[1040px] mx-auto">
            <motion.div {...fadeUp(0)} className="text-center max-w-[560px] mx-auto">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] font-semibold text-[#FF6B1A]">
                How it works
              </p>
              <h2 className="mt-3 text-[34px] sm:text-[42px] font-extrabold tracking-[-0.032em] leading-[1.1] text-[#0A0A0A]">
                Set it up once. Then let it sell.
              </h2>
              <p className="mt-4 text-[15px] text-neutral-500 leading-relaxed">
                No prompt library, no recorded scripts. The agent builds its own knowledge and demo
                flows from your product.
              </p>
            </motion.div>

            {/* Connected 4-Step Horizontal Row */}
            <div className="relative mt-16">
              <div
                aria-hidden="true"
                className="hidden lg:block absolute top-[21px] left-6 right-6 h-px bg-neutral-200/80"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
                {HOW_IT_WORKS_STEPS.map((step, idx) => (
                  <motion.div key={step.num} {...fadeUp(idx * 0.06)} className="relative">
                    <div className="relative inline-flex items-center justify-center w-11 h-11 rounded-xl bg-white border border-neutral-200 text-[13px] font-bold font-mono text-[#0A0A0A] shadow-[0_2px_8px_rgba(10,10,10,0.03)]">
                      <span>{step.num}</span>
                      <span
                        aria-hidden="true"
                        className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#FF6B1A] ring-2 ring-white"
                      />
                    </div>
                    <h3 className="mt-5 text-[15px] font-bold tracking-tight text-[#0A0A0A]">{step.title}</h3>
                    <p className="mt-2 text-[13.5px] text-neutral-500 leading-relaxed">{step.body}</p>
                  </motion.div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* HUMAN IN THE LOOP DARK PANEL (Exact Page 2 Centerpiece Match)     */}
        {/* ================================================================= */}
        <section id="security" className="py-12 px-6">
          <motion.div
            {...fadeUp(0)}
            className="relative max-w-[1040px] mx-auto rounded-[28px] bg-[#0B0B0D] border border-neutral-900 p-8 sm:p-12 lg:p-14 overflow-hidden"
          >
            {/* Subtle Architectural Grid + Warm Top-Right Amber Ember Glow */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-[0.06]"
              style={{
                backgroundImage:
                  'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
                backgroundSize: '48px 48px',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-24 w-[420px] h-[420px] rounded-full blur-3xl opacity-55"
              style={{
                background: 'radial-gradient(circle, rgba(255,107,26,0.34) 0%, rgba(11,11,13,0) 70%)',
              }}
            />

            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left 5 Columns */}
              <div className="lg:col-span-5 space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-mono uppercase tracking-[0.14em] text-neutral-300">
                  <Shield className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  <span>Human in the loop</span>
                </div>

                <h2 className="text-[32px] sm:text-[38px] font-extrabold tracking-[-0.03em] leading-[1.1] text-white">
                  Autonomous
                  <br />
                  in the demo.
                  <br />
                  <span className="text-neutral-500">Yours in the deal.</span>
                </h2>

                <p className="text-[14px] text-neutral-400 leading-relaxed max-w-[360px]">
                  MetaMate is an assistant, not a decision maker. It demonstrates, qualifies and
                  recommends. Every commitment stays with a person on your team.
                </p>

                <div className="pt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-[11px] font-medium text-neutral-300">
                    <Users className="w-3 h-3 text-[#FF6B1A]" />
                    <span>Role-based access</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-[11px] font-medium text-neutral-300">
                    <Zap className="w-3 h-3 text-[#FF6B1A]" />
                    <span>Approval queue</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-[11px] font-medium text-neutral-300">
                    <ClipboardCheck className="w-3 h-3 text-[#FF6B1A]" />
                    <span>Action log</span>
                  </span>
                </div>
              </div>

              {/* Right 7 Columns: 2x2 Governance Grid */}
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {GOVERNANCE_CARDS.map((card) => (
                  <div
                    key={card.title}
                    className="p-5 rounded-2xl bg-white/[0.035] border border-white/[0.08] backdrop-blur-sm space-y-2"
                  >
                    <p className="text-[13.5px] font-semibold text-white flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                      <span>{card.title}</span>
                    </p>
                    <p className="text-[12.5px] text-neutral-400 leading-relaxed">{card.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        </section>

        {/* ================================================================= */}
        {/* USE CASES (Clean Restrained 4-Card Section for Nav & Footer)      */}
        {/* ================================================================= */}
        <section id="use-cases" className="py-24 px-6">
          <div className="max-w-[1040px] mx-auto">
            <motion.div {...fadeUp(0)} className="max-w-[520px]">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] font-semibold text-[#FF6B1A]">
                Use cases
              </p>
              <h2 className="mt-3 text-[32px] sm:text-[38px] font-extrabold tracking-[-0.032em] leading-[1.12] text-[#0A0A0A]">
                Built for every team that runs demos
              </h2>
            </motion.div>

            <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {USE_CASES.map((item, idx) => (
                <motion.div
                  key={item.id}
                  {...fadeUp(idx * 0.05)}
                  className="p-6 rounded-2xl bg-white border border-neutral-200/90 flex flex-col justify-between gap-6"
                >
                  <div>
                    <h3 className="text-[15px] font-bold tracking-tight text-[#0A0A0A]">{item.title}</h3>
                    <p className="mt-2 text-[13.5px] text-neutral-500 leading-relaxed">{item.body}</p>
                  </div>
                  <p className="text-[12px] font-medium text-[#0A0A0A] pt-3 border-t border-neutral-100">
                    {item.outcome}
                  </p>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* PRICING (Clean 3-Tier Editorial Cards matching PDF Aesthetic)     */}
        {/* ================================================================= */}
        <section id="pricing" className="pb-24 pt-6 px-6">
          <div className="max-w-[1040px] mx-auto">
            <motion.div {...fadeUp(0)} className="text-center max-w-[540px] mx-auto">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] font-semibold text-[#FF6B1A]">
                Pricing
              </p>
              <h2 className="mt-3 text-[32px] sm:text-[38px] font-extrabold tracking-[-0.032em] leading-[1.12] text-[#0A0A0A]">
                Simple plans, human confirmation
              </h2>
              <p className="mt-3 text-[15px] text-neutral-500">
                Start inside the live dashboard immediately or talk to our team for enterprise deployment.
              </p>
            </motion.div>

            <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
              {PRICING_PLANS.map((tier, idx) => (
                <motion.div
                  key={tier.name}
                  {...fadeUp(idx * 0.06)}
                  className={`p-7 rounded-2xl border flex flex-col justify-between gap-7 ${
                    tier.featured
                      ? 'bg-[#0B0B0D] border-neutral-900 text-white'
                      : 'bg-white border-neutral-200/90 text-[#0A0A0A]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[17px] font-bold tracking-tight">{tier.name}</h3>
                      <span
                        className={`text-[11px] font-mono ${
                          tier.featured ? 'text-[#FF6B1A]' : 'text-neutral-400'
                        }`}
                      >
                        {tier.audience}
                      </span>
                    </div>
                    <p
                      className={`mt-2.5 text-[13.5px] leading-relaxed ${
                        tier.featured ? 'text-neutral-400' : 'text-neutral-500'
                      }`}
                    >
                      {tier.description}
                    </p>
                    <ul className="mt-6 space-y-2.5 text-[13px]">
                      {tier.bullets.map((b) => (
                        <li key={b} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-[#FF6B1A] shrink-0 mt-0.5" />
                          <span className={tier.featured ? 'text-neutral-300' : 'text-neutral-600'}>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSalesModal({ open: true, plan: tier.name })}
                    className={`w-full py-2.5 px-4 rounded-full text-[13px] font-semibold transition-colors ${
                      tier.featured
                        ? 'bg-[#FF6B1A] hover:bg-[#E55A0F] text-white'
                        : 'bg-[#0A0A0A] hover:bg-neutral-800 text-white'
                    }`}
                  >
                    Contact sales
                  </button>
                </motion.div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* =================================================================== */}
      {/* QUIET EDITORIAL FOOTER (Exact Page 3 Match)                         */}
      {/* =================================================================== */}
      <footer className="border-t border-neutral-200/80 bg-white pt-14 pb-10 px-6">
        <div className="max-w-[1040px] mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 pb-12">
            {/* Brand Column */}
            <div className="lg:col-span-4 space-y-4">
              <BrandMark size="sm" />
              <p className="text-[13px] text-neutral-500 leading-relaxed max-w-[270px]">
                An autonomous sales and product demonstration agent. It learns your product, joins
                your meetings and reports what happened.
              </p>
              <Link
                to="/dashboard/live-console"
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FAFAFA] border border-neutral-200 text-[11px] font-medium text-neutral-600 hover:border-neutral-300 transition-colors"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>All systems normal</span>
              </Link>
            </div>

            {/* 4 Link Columns (Exact Page 3 labels) */}
            <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-8 text-[13px]">
              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.14em] font-semibold text-[#0A0A0A] mb-3.5">
                  Product
                </p>
                <ul className="space-y-2.5 text-neutral-500">
                  <li>
                    <a href="#product" className="hover:text-[#0A0A0A] transition-colors">
                      Overview
                    </a>
                  </li>
                  <li>
                    <a href="#how-it-works" className="hover:text-[#0A0A0A] transition-colors">
                      How it works
                    </a>
                  </li>
                  <li>
                    <a href="#pricing" className="hover:text-[#0A0A0A] transition-colors">
                      Pricing
                    </a>
                  </li>
                  <li>
                    <Link to="/dashboard" className="hover:text-[#0A0A0A] transition-colors">
                      Dashboard
                    </Link>
                  </li>
                </ul>
              </div>

              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.14em] font-semibold text-[#0A0A0A] mb-3.5">
                  Use cases
                </p>
                <ul className="space-y-2.5 text-neutral-500">
                  <li>
                    <a href="#use-cases" className="hover:text-[#0A0A0A] transition-colors">
                      SaaS sales
                    </a>
                  </li>
                  <li>
                    <a href="#use-cases" className="hover:text-[#0A0A0A] transition-colors">
                      Agencies
                    </a>
                  </li>
                  <li>
                    <a href="#use-cases" className="hover:text-[#0A0A0A] transition-colors">
                      Pre-sales
                    </a>
                  </li>
                  <li>
                    <a href="#use-cases" className="hover:text-[#0A0A0A] transition-colors">
                      Founders
                    </a>
                  </li>
                </ul>
              </div>

              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.14em] font-semibold text-[#0A0A0A] mb-3.5">
                  Company
                </p>
                <ul className="space-y-2.5 text-neutral-500">
                  <li>
                    <a href="#product" className="hover:text-[#0A0A0A] transition-colors">
                      About
                    </a>
                  </li>
                  <li>
                    <Link to="/dashboard/product-intelligence" className="hover:text-[#0A0A0A] transition-colors">
                      Docs
                    </Link>
                  </li>
                  <li>
                    <Link to="/dashboard/audit-logs" className="hover:text-[#0A0A0A] transition-colors">
                      Changelog
                    </Link>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => setSalesModal({ open: true, plan: 'Professional' })}
                      className="hover:text-[#0A0A0A] transition-colors"
                    >
                      Contact
                    </button>
                  </li>
                </ul>
              </div>

              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.14em] font-semibold text-[#0A0A0A] mb-3.5">
                  Trust
                </p>
                <ul className="space-y-2.5 text-neutral-500">
                  <li>
                    <a href="#security" className="hover:text-[#0A0A0A] transition-colors">
                      Security
                    </a>
                  </li>
                  <li>
                    <a href="#security" className="hover:text-[#0A0A0A] transition-colors">
                      Privacy
                    </a>
                  </li>
                  <li>
                    <a href="#security" className="hover:text-[#0A0A0A] transition-colors">
                      Terms
                    </a>
                  </li>
                  <li>
                    <a href="#security" className="hover:text-[#0A0A0A] transition-colors">
                      Responsible AI
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-neutral-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-[12px] text-neutral-400">
            <p>© 2026 MetaMate. All rights reserved.</p>
            <p>MetaMate never makes final business decisions. A human always confirms.</p>
          </div>
        </div>
      </footer>

      <AuthModal
        open={authModal.open}
        mode={authModal.mode}
        onClose={() => setAuthModal((prev) => ({ ...prev, open: false }))}
      />
      <ContactSalesModal
        open={salesModal.open}
        initialPlan={salesModal.plan}
        onClose={() => setSalesModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}

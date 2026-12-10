import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Check, Lock, FileText, Calendar, Globe, Monitor } from 'lucide-react';
import { ResilientImage } from '../ResilientImage';
import { ASSETS } from '../../data/seedData';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface WalkthroughStep {
  number: string;
  id: string;
  title: string;
  description: string;
  highlights: string[];
  route: string;
  ctaLabel: string;
  caption: string;
}

const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    number: '01',
    id: 'index',
    title: 'Connect your product website.',
    description:
      'Provide your company URL so MetaMate crawls sitemaps, maps software modules, extracts pricing architecture, and indexes vector RAG knowledge with verifiable citations.',
    highlights: [
      'Automatic sitemap discovery and page content extraction',
      'Structured features, workflows, integrations, and FAQ indexing',
      'Scheduled refreshes keep agent memory aligned with product releases',
    ],
    route: '/dashboard/product-intelligence',
    ctaLabel: 'Open Product Intelligence',
    caption: 'Sitemap Discovery · Vector RAG Indexing · Source Citations',
  },
  {
    number: '02',
    id: 'calendar',
    title: 'Connect Google Calendar or provide a meeting link.',
    description:
      'Authorize read-only Google Calendar access or submit a Google Meet URL manually. MetaMate validates domains, builds a pre-meeting briefing, and prepares role-specific talking points.',
    highlights: [
      'Minimum-scope OAuth 2.0 Google Calendar synchronization',
      'Manual Google Meet link validation and duplicate protection',
      'Pre-meeting account briefings generated before join time',
    ],
    route: '/dashboard/meetings',
    ctaLabel: 'Open Meeting Scheduler',
    caption: 'Google Calendar OAuth · Pre-Meeting Briefings · Join Rules',
  },
  {
    number: '03',
    id: 'live-demo',
    title: 'AI joins, understands, communicates and demonstrates.',
    description:
      'MetaMate attends live calls, interprets shared screens in real time, speaks naturally like a seasoned sales manager, and walks prospects through actual software workflows safely.',
    highlights: [
      'Real-time screen change detection and UI workflow awareness',
      'Natural spoken dialogue with turn-taking and objection handling',
      'Instant human takeover, pause, and emergency stop controls',
    ],
    route: '/dashboard/live-monitor',
    ctaLabel: 'Open Live Agent Monitor',
    caption: 'Live Screen Vision · Natural Voice · Safe Demo Execution',
  },
  {
    number: '04',
    id: 'reports',
    title: 'Receive detailed reports and sales insights.',
    description:
      'Seconds after wrap-up, MetaMate compiles transcripts, buying signals, transparent conversion reasoning, and human-approved follow-up drafts—ready to query or export in PDF, Excel, and CSV.',
    highlights: [
      '17-field post-meeting reports and 11-field AI sales analysis',
      'Natural-language BI analyst grounded strictly in stored records',
      'RBAC governance and immutable audit logs for every action',
    ],
    route: '/dashboard/reports',
    ctaLabel: 'Explore Meeting Reports',
    caption: 'Executive Reports · AI BI Analyst · Human Decision Control',
  },
];

export function InteractiveWalkthrough({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const prefersReduced = useReducedMotion();
  const activeStep = WALKTHROUGH_STEPS[activeIndex];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
      {/* Left Interactive Step Selector */}
      <div className="lg:col-span-5 space-y-3">
        {WALKTHROUGH_STEPS.map((step, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => setActiveIndex(idx)}
              className={`w-full text-left rounded-xl p-5 border transition-colors relative ${
                isActive
                  ? 'bg-[#FAFAFA] border-[#0A0A0A]'
                  : 'bg-white border-neutral-200 hover:border-neutral-400'
              }`}
            >
              <div className="flex items-start gap-4">
                <span
                  className={`font-mono text-lg font-bold tabular-nums shrink-0 mt-0.5 transition-colors ${
                    isActive ? 'text-[#FF6B1A]' : 'text-neutral-400'
                  }`}
                >
                  {step.number}
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-bold text-[#0A0A0A] leading-snug">
                    {step.title}
                  </h3>
                  <p className="text-sm text-neutral-600 leading-relaxed mt-1.5">
                    {step.description}
                  </p>

                  <AnimatePresence initial={false}>
                    {isActive && (
                      <motion.div
                        initial={prefersReduced ? false : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={prefersReduced ? undefined : { opacity: 0, height: 0 }}
                        transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
                        className="overflow-hidden"
                      >
                        <ul className="mt-4 pt-3.5 border-t border-neutral-200 space-y-2">
                          {step.highlights.map((h) => (
                            <li
                              key={h}
                              className="flex items-start gap-2 text-xs text-neutral-700"
                            >
                              <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Right Sticky Visual Architecture Stage */}
      <div className="lg:col-span-7 lg:sticky lg:top-24">
        <div className="bg-[#FAFAFA] border border-neutral-200 rounded-2xl overflow-hidden">
          {/* Top Bar */}
          <div className="px-6 py-4 bg-white border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <span className="font-mono font-bold text-[#FF6B1A] tabular-nums">
                Step {activeStep.number}
              </span>
              <span className="text-neutral-300" aria-hidden="true">
                /
              </span>
              <span className="text-neutral-600 font-medium">{activeStep.caption}</span>
            </div>

            <button
              type="button"
              onClick={() => onNavigate(activeStep.route)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0A0A0A] hover:text-[#FF6B1A] transition-colors whitespace-nowrap shrink-0"
            >
              <span>{activeStep.ctaLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Stage Visual Viewport */}
          <div className="p-6 sm:p-8 min-h-[430px] flex flex-col justify-between">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeStep.id}
                initial={prefersReduced ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? undefined : { opacity: 0, y: -10 }}
                transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
                className="space-y-6"
              >
                {activeStep.id === 'index' && (
                  <>
                    <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-200">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#0A0A0A]">
                          <Globe className="w-4 h-4 text-[#FF6B1A]" />
                          <span>Product Knowledge Engine</span>
                        </div>
                        <span className="text-xs font-mono text-neutral-500 tabular-nums">
                          18 pages · 64 vector chunks
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        {[
                          { label: 'Core Modules', count: '6 mapped', detail: 'Workflows & APIs' },
                          { label: 'Pricing Plans', count: '3 tiers', detail: 'Verified boundaries' },
                          { label: 'FAQ Citations', count: '24 grounded', detail: 'Source-linked answers' },
                        ].map((item) => (
                          <div
                            key={item.label}
                            className="p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200"
                          >
                            <p className="text-neutral-500">{item.label}</p>
                            <p className="text-sm font-bold font-mono text-[#0A0A0A] mt-1 tabular-nums">
                              {item.count}
                            </p>
                            <p className="text-[11px] text-neutral-500 mt-0.5">{item.detail}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl overflow-hidden border border-neutral-200 aspect-[16/9] bg-white">
                      <ResilientImage
                        src={ASSETS.visionScreen}
                        alt="Minimalist studio display showcasing structured product layout architecture"
                        fallbackTitle="Structured Product Knowledge Graph"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </>
                )}

                {activeStep.id === 'calendar' && (
                  <div className="space-y-4">
                    <div className="bg-white border border-neutral-200 rounded-xl p-5">
                      <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-neutral-200">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#0A0A0A]">
                          <Calendar className="w-4 h-4 text-[#FF6B1A]" />
                          <span>Synchronized Google Meet Schedule</span>
                        </div>
                        <span className="text-xs font-mono text-neutral-500">
                          Read-only OAuth scope
                        </span>
                      </div>

                      <div className="divide-y divide-neutral-200 text-xs">
                        {[
                          {
                            company: 'Northstar Logistics',
                            title: 'Fleet Analytics Product Demonstration',
                            time: '10:30 AM PST · 30m',
                            status: 'Briefing Ready',
                          },
                          {
                            company: 'Helios Cloud Systems',
                            title: 'Enterprise Security & API Walkthrough',
                            time: '1:00 PM PST · 45m',
                            status: 'Auto-Attend Armed',
                          },
                          {
                            company: 'Meridian FinTech',
                            title: 'Discovery & Workflow Qualification',
                            time: '3:15 PM PST · 30m',
                            status: 'Meet Link Validated',
                          },
                        ].map((row) => (
                          <div
                            key={row.company}
                            className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-[#0A0A0A] truncate">{row.company}</p>
                              <p className="text-neutral-600 truncate mt-0.5">{row.title}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-mono text-[#0A0A0A] tabular-nums">{row.time}</p>
                              <p className="text-[#FF6B1A] font-semibold mt-0.5">{row.status}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="bg-white border border-neutral-200 rounded-xl p-5 flex items-center justify-between gap-4 text-xs">
                      <div>
                        <p className="font-semibold text-[#0A0A0A]">Pre-Meeting Briefing Prepared</p>
                        <p className="text-neutral-500 mt-0.5">
                          Prospect company website, industry context, and tailored demo sequence queued automatically.
                        </p>
                      </div>
                      <span className="font-mono font-semibold text-[#0A0A0A] shrink-0">
                        T-15 min
                      </span>
                    </div>
                  </div>
                )}

                {activeStep.id === 'live-demo' && (
                  <div className="space-y-4">
                    <div className="rounded-xl overflow-hidden border border-neutral-200 aspect-[16/9] bg-white">
                      <ResilientImage
                        src={ASSETS.visionScreen}
                        alt="Live screen understanding workspace in sunlit San Francisco studio"
                        fallbackTitle="Live Screen Understanding"
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0A0A0A]">
                          <Monitor className="w-4 h-4 text-[#FF6B1A]" />
                          <span>Live Screen &amp; Conversational Turn</span>
                        </span>
                        <span className="font-mono text-neutral-500">
                          Voice · Screen Vision · HITL Guard
                        </span>
                      </div>

                      <div className="space-y-2.5 text-xs">
                        <div className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                          <p className="font-semibold text-[#0A0A0A]">Prospect (VP Operations)</p>
                          <p className="text-neutral-600 mt-0.5">
                            &ldquo;Can your routing module sync live vehicle exceptions back into our existing ERP?&rdquo;
                          </p>
                        </div>
                        <div className="p-3 rounded-lg bg-[#FFF4ED] border border-neutral-200">
                          <p className="font-semibold text-[#0A0A0A]">MetaMate AI Agent</p>
                          <p className="text-neutral-700 mt-0.5">
                            &ldquo;Yes—looking at the Webhook Connectors tab on screen now, bi-directional exception payloads map directly to ERP endpoints with retry guarantees. Let me highlight the mapping panel.&rdquo;
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeStep.id === 'reports' && (
                  <div className="space-y-4">
                    <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-200">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#0A0A0A]">
                          <FileText className="w-4 h-4 text-[#FF6B1A]" />
                          <span>Post-Meeting Executive Report &amp; Sales Analysis</span>
                        </div>
                        <span className="font-mono text-xs text-neutral-500">PDF · Excel · CSV</span>
                      </div>

                      <div className="grid grid-cols-3 gap-3 text-xs">
                        <div className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                          <p className="text-neutral-500">Lead Quality</p>
                          <p className="font-bold text-[#0A0A0A] mt-1">High Fit</p>
                        </div>
                        <div className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                          <p className="text-neutral-500">Disclosed Budget</p>
                          <p className="font-bold text-[#0A0A0A] mt-1">Not disclosed</p>
                        </div>
                        <div className="p-3 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                          <p className="text-neutral-500">Conversion Prob.</p>
                          <p className="font-bold font-mono text-[#FF6B1A] mt-1 tabular-nums">74%</p>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 flex items-start gap-2.5 text-xs">
                        <Lock className="w-4 h-4 text-[#0A0A0A] shrink-0 mt-0.5" />
                        <p className="text-neutral-700 leading-relaxed">
                          <strong className="text-[#0A0A0A]">Human Decision Control:</strong> Follow-up
                          email drafted and held as <span className="font-mono">Pending Human Approval</span>.
                          No binding pricing or contract terms committed autonomously.
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl overflow-hidden border border-neutral-200 aspect-[16/7] bg-white">
                      <ResilientImage
                        src={ASSETS.governanceArchitecture}
                        alt="Precision architectural blocks representing structured enterprise governance"
                        fallbackTitle="Human Decision Control"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}

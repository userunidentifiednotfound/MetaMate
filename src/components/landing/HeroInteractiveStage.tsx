import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import { ArrowUpRight, Globe, Calendar, Monitor, ShieldCheck } from 'lucide-react';
import { ResilientImage } from '../ResilientImage';
import { ASSETS } from '../../data/seedData';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface StageItem {
  id: string;
  index: string;
  label: string;
  headline: string;
  detail: string;
  metricLabel: string;
  metricValue: string;
  route: string;
  icon: React.ComponentType<{ className?: string }>;
}

const STAGES: StageItem[] = [
  {
    id: 'discovery',
    index: '01',
    label: 'Product Discovery',
    headline: 'Crawls sitemaps, modules, pricing, and docs automatically',
    detail:
      'Builds structured vector RAG memory with source citations so every live answer stays grounded in verified documentation.',
    metricLabel: 'Indexing Coverage',
    metricValue: '98.4% verified',
    route: '/dashboard/product-intelligence',
    icon: Globe,
  },
  {
    id: 'calendar',
    index: '02',
    label: 'Calendar Join',
    headline: 'Syncs Google Calendar and attends authorized Google Meet sessions',
    detail:
      'Prepares account-specific briefings ahead of time, validates approved meeting domains, and joins punctually across time zones.',
    metricLabel: 'Attendance SLA',
    metricValue: '100% punctual',
    route: '/dashboard/meetings',
    icon: Calendar,
  },
  {
    id: 'demo',
    index: '03',
    label: 'Live Screen Demo',
    headline: 'Understands shared screens and speaks naturally with buyers',
    detail:
      'Detects active UI workflows, answers technical questions with low-latency voice turn-taking, and adapts walkthrough depth.',
    metricLabel: 'Response Cadence',
    metricValue: 'Low-latency voice',
    route: '/dashboard/live-monitor',
    icon: Monitor,
  },
  {
    id: 'governance',
    index: '04',
    label: 'BI & Governance',
    headline: 'Delivers post-meeting reports under strict human decision control',
    detail:
      'Separates verified facts from advisory recommendations, drafts follow-ups for approval, and exports branded PDF and Excel suites.',
    metricLabel: 'Commercial Control',
    metricValue: 'Human-approved',
    route: '/dashboard/reports',
    icon: ShieldCheck,
  },
];

export function HeroInteractiveStage({
  onInspectWorkspace,
  onNavigate,
}: {
  onInspectWorkspace: () => void;
  onNavigate: (path: string) => void;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const prefersReduced = useReducedMotion();
  const frameRef = useRef<HTMLDivElement | null>(null);

  const { scrollYProgress } = useScroll({
    target: frameRef,
    offset: ['start end', 'end start'],
  });
  const imageY = useTransform(scrollYProgress, [0, 1], prefersReduced ? [0, 0] : [-14, 14]);

  useEffect(() => {
    if (paused || prefersReduced) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % STAGES.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [paused, prefersReduced]);

  const activeStage = STAGES[activeIdx];
  const ActiveIcon = activeStage.icon;

  return (
    <div
      ref={frameRef}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="rounded-2xl overflow-hidden border border-neutral-200 bg-white flex-1 flex flex-col"
    >
      {/* Architectural Studio Image Frame with Subtle Compositor Parallax */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#FAFAFA] border-b border-neutral-200">
        <motion.div
          style={{ y: imageY, scale: prefersReduced ? 1 : 1.05 }}
          className="w-full h-full will-change-transform"
        >
          <ResilientImage
            src={ASSETS.heroStage}
            alt="MetaMate architectural modular studio sculpture in matte white, anodized black, and orange"
            fallbackTitle="MetaMate Autonomous Sales System"
            className="w-full h-full object-cover"
          />
        </motion.div>

        {/* Quiet Top-Right Action Affordance */}
        <button
          type="button"
          onClick={onInspectWorkspace}
          className="absolute top-4 right-4 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0A0A0A] bg-white/95 hover:bg-white border border-neutral-200 rounded-lg transition-transform duration-150 active:scale-98 whitespace-nowrap"
        >
          <span>Inspect Live Workspace</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-[#FF6B1A]" />
        </button>
      </div>

      {/* Interactive 4-Capability Switcher */}
      <div className="border-b border-neutral-200 bg-[#FAFAFA] px-3 pt-2 flex items-center gap-1 overflow-x-auto">
        {STAGES.map((stage, idx) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => {
                setActiveIdx(idx);
                setPaused(true);
              }}
              className={`relative px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive ? 'text-[#0A0A0A] font-semibold' : 'text-neutral-500 hover:text-[#0A0A0A]'
              }`}
            >
              <span className="font-mono text-[11px] text-neutral-400 mr-1.5 tabular-nums">
                {stage.index}
              </span>
              <span>{stage.label}</span>
              {isActive && (
                <motion.span
                  layoutId="heroStageTab"
                  transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                  className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#FF6B1A]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Animated Stage Readout */}
      <div className="p-5 sm:p-6 bg-white flex-1 flex flex-col justify-between min-h-[156px]">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeStage.id}
            initial={prefersReduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className="flex flex-col justify-between h-full gap-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 text-xs text-neutral-500">
                  <ActiveIcon className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                  <span className="font-medium text-[#0A0A0A]">{activeStage.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeStage.metricLabel}</span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-[#0A0A0A] leading-snug">
                  {activeStage.headline}
                </h3>
                <p className="text-xs text-neutral-600 leading-relaxed">{activeStage.detail}</p>
              </div>
            </div>

            <div className="pt-3 border-t border-neutral-100 flex items-center justify-between gap-3 text-xs">
              <span className="font-mono font-semibold text-[#0A0A0A] tabular-nums">
                {activeStage.metricValue}
              </span>
              <button
                type="button"
                onClick={() => onNavigate(activeStage.route)}
                className="inline-flex items-center gap-1 font-semibold text-[#FF6B1A] hover:text-[#E55A0F] transition-colors whitespace-nowrap"
              >
                <span>Open Module</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

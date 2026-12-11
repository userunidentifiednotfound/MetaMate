import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  CornerDownLeft,
  Cpu,
  ExternalLink,
  FileText,
  Globe,
  Hand,
  Keyboard,
  Loader2,
  Mail,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  MousePointerClick,
  Pause,
  PhoneIncoming,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  UserPlus,
  Users,
  Video,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { phase2Api } from '../../services/phase2Api';
import { phase3Api } from '../../services/phase3Api';
import { FemalePresenter3D } from '../../components/meeting/FemalePresenter3D';
import {
  SPEECH_LANGUAGES,
  type AgentRole,
  type ApprovalRequestRecord,
  type CompanyProductRecord,
  type DemoAppRecord,
  type EmailDispatchRecord,
  type SpecialistAgentState,
} from '../../types/metamate';

type ExecutionEngine = 'instant_room' | 'browser_bridge' | 'local_playwright' | 'server_playwright';

interface VoiceOption {
  id: string;
  label: string;
  gender: string;
}

interface AudioDeviceOption {
  id: number;
  name: string;
  channels: number;
}

interface DiagnosticsPayload {
  runtime: string;
  platform: string;
  geminiApiConfigured: boolean;
  genaiSdkInstalled?: boolean;
  geminiLiveModel: string;
  serverPlaywrightBotAvailable?: boolean;
  chromiumExecutable?: string | null;
  botProfileSaved?: boolean;
  playwrightDesktopAvailable: boolean;
  playwrightReason: string;
  virtualAudioRoutingAvailable: boolean;
  audioSubsystemAvailable?: boolean;
  audioReason?: string;
  browserMediaBridgeAvailable?: boolean;
  inputDevices?: AudioDeviceOption[];
  outputDevices?: AudioDeviceOption[];
  recommendedInputDeviceId?: number | null;
  recommendedOutputDeviceId?: number | null;
  availableVoices?: VoiceOption[];
  mandatoryIntroduction?: string;
}

interface TranscriptEntry {
  id: string;
  speaker: string;
  speakerRole: string;
  text: string;
  isQuestion: boolean;
  sourceMode: string;
  createdAt: string;
}

interface RagCitation {
  title: string;
  url: string;
  section: string;
  score: number;
}

interface ScreenSummary {
  id: string;
  changePercent: number;
  activeApplication: string;
  pageSummary: string;
  visibleElements: string[];
  detectedWorkflow: string;
  productAlignment: string;
  suggestedTalkingPoint: string;
  createdAt: string;
}

interface DemoActivityEntry {
  id?: string;
  actionType?: string;
  action_type?: string;
  targetLabel?: string;
  target_label?: string;
  targetUrl?: string;
  url?: string;
  voiceNarration?: string;
  voice_narration?: string;
  status: string;
  createdAt?: string;
  timestamp?: string;
}

interface GeneratedMeetingReport {
  id: string;
  meetingId: string;
  meetingTitle?: string;
  executiveSummary: string;
  prospectRequirements?: string[];
  questionsAsked?: string[];
  featuresDemonstrated?: string[];
  objectionsRaised?: string[];
  buyingSignals?: string[];
  customerSentiment?: string;
  followUpRecommendations?: string[];
  leadQuality?: string;
}

const ROLES: AgentRole[] = [
  'Sales Manager',
  'Product Specialist',
  'Operations Manager',
  'Customer Success Representative',
];

const DEFAULT_VOICES: VoiceOption[] = [
  { id: 'Kore', label: 'Kore — Clear Executive (US)', gender: 'Female' },
  { id: 'Zephyr', label: 'Zephyr — Warm Consultative (US)', gender: 'Female' },
  { id: 'Charon', label: 'Charon — Articulate Specialist (UK/US)', gender: 'Male' },
  { id: 'Puck', label: 'Puck — Energetic Sales Advisor', gender: 'Male' },
  { id: 'Fenrir', label: 'Fenrir — Deep Authoritative Lead', gender: 'Male' },
  { id: 'Aoede', label: 'Aoede — Friendly Customer Partner', gender: 'Female' },
];

const MEET_URL_REGEX = /^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[a-zA-Z0-9_-]{4,64})\/?$/i;

const E2E_MILESTONES: Array<{ id: string; step: string; label: string }> = [
  { id: 'url_validated', step: '01', label: 'Meeting session or Google Meet link initialized & validated' },
  { id: 'session_started', step: '02', label: 'Actual meeting room opened (Instant Room, Chrome CDP, or Meet tab)' },
  { id: 'gemini_connected', step: '03', label: 'Gemini Live API (gemini-4-live v1beta) streaming socket connected' },
  { id: 'admitted', step: '04', label: 'Meeting admission verified (waiting room never bypassed)' },
  { id: 'intro_spoken', step: '05', label: 'Mandatory AI participant disclosure introduction delivered' },
  { id: 'audio_in_verified', step: '06', label: 'Live participant speech captured & transcribed in real time' },
  { id: 'audio_out_verified', step: '07', label: 'Live Gemini spoken response delivered over real audio stream' },
  { id: 'rag_used', step: '08', label: 'Product knowledge RAG retrieved with source citations' },
  { id: 'screen_analyzed', step: '09', label: 'Shared screen frame captured & analyzed with change detection' },
  { id: 'demo_executed', step: '10', label: 'Authorized software demonstration step executed safely' },
  { id: 'takeover_tested', step: '11', label: 'Human takeover / operator pause verified' },
  { id: 'report_generated', step: '12', label: 'Session ended cleanly & post-meeting report saved to SQLite' },
];

// PCM Float32 [-1, 1] -> Int16 LE -> Base64
function float32ToBase64Pcm16(input: Float32Array): { base64: string; rms: number } {
  let sumSq = 0;
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    sumSq += sample * sample;
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return {
    base64: btoa(binary),
    rms: Math.sqrt(sumSq / Math.max(1, input.length)),
  };
}

// Base64 Int16 LE 24kHz PCM -> Float32Array
function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLength = binary.length;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(byteLength / 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export function LiveMeetingConsolePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    notify,
    state,
    humanJoinRequests,
    emailDispatches,
    resolveHumanJoinRequest,
    scheduleManualMeeting,
  } = useApp();

  // Diagnostics & Configuration State
  const [engine, setEngine] = useState<ExecutionEngine>('instant_room');
  const [localBackendUrl, setLocalBackendUrl] = useState('http://127.0.0.1:8000');
  const [cloudDiag, setCloudDiag] = useState<DiagnosticsPayload | null>(null);
  const [localDiag, setLocalDiag] = useState<DiagnosticsPayload | null>(null);
  const [localDiagError, setLocalDiagError] = useState<string | null>(null);
  const [probingDiag, setProbingDiag] = useState(false);

  const [companies, setCompanies] = useState<CompanyProductRecord[]>([]);
  const [demoApps, setDemoApps] = useState<DemoAppRecord[]>([]);

  // Module 1 Connection Form State
  const [meetUrl, setMeetUrl] = useState('');
  const [meetingName, setMeetingName] = useState('Live Product Demonstration Test');
  const [companyId, setCompanyId] = useState('co-metamate-self');
  const [agentRole, setAgentRole] = useState<AgentRole>(state.agent.role || 'Sales Manager');
  const [voiceName, setVoiceName] = useState('Kore');
  const [language, setLanguage] = useState(
    () => state.agent.preferredLanguage || state.settings.aiLanguage || 'English (US)'
  );
  const [inviteEmails, setInviteEmails] = useState('');
  const [selectedInputDeviceId, setSelectedInputDeviceId] = useState<string>('');
  const [selectedOutputDeviceId, setSelectedOutputDeviceId] = useState<string>('');

  // Inline Schedule Meeting & Email Drawer State (Bidirectional Console <-> Meetings link)
  const [showScheduleDrawer, setShowScheduleDrawer] = useState(false);
  const [schedMode, setSchedMode] = useState<'instant_room' | 'google_meet'>('instant_room');
  const [schedTitle, setSchedTitle] = useState('');
  const [schedCompany, setSchedCompany] = useState('');
  const [schedMeetLink, setSchedMeetLink] = useState('');
  const [schedContactName, setSchedContactName] = useState('');
  const [schedEmails, setSchedEmails] = useState('');
  const [schedDate, setSchedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [schedTime, setSchedTime] = useState('15:00');
  const [schedPurpose, setSchedPurpose] = useState('');
  const [schedSubmitting, setSchedSubmitting] = useState(false);
  const [launchingScheduledId, setLaunchingScheduledId] = useState<string | null>(null);

  // Instant Live Meeting Room State (Zero Google Blocks)
  const [instantRoomCode, setInstantRoomCode] = useState<string | null>(null);
  const [instantRoomPath, setInstantRoomPath] = useState<string | null>(null);
  const [instantShareUrl, setInstantShareUrl] = useState<string | null>(null);
  const [instantAiAdmission, setInstantAiAdmission] = useState<string>('Waiting Room');
  const [instantParticipantCount, setInstantParticipantCount] = useState<number>(0);
  const [copiedRoomLink, setCopiedRoomLink] = useState<boolean>(false);
  const [specialistAgent, setSpecialistAgent] = useState<SpecialistAgentState | null>(null);
  const [latestEmailDispatch, setLatestEmailDispatch] = useState<EmailDispatchRecord | null>(null);
  const autoLaunchedMeetingIdRef = useRef<string | null>(null);

  // Live Runtime State (Never Faked)
  const [sessionActive, setSessionActive] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<string>('Disconnected');
  const [meetDetail, setMeetDetail] = useState<string>('');
  const [browserFrame, setBrowserFrame] = useState<string | null>(null);
  const [browserPageUrl, setBrowserPageUrl] = useState<string>('');
  const [browserUrlInput, setBrowserUrlInput] = useState<string>('');
  const [browserInteractive, setBrowserInteractive] = useState<boolean>(true);
  const [browserTypeInput, setBrowserTypeInput] = useState<string>('');
  const [loginBrowserActive, setLoginBrowserActive] = useState<boolean>(false);
  const [botProfileSaved, setBotProfileSaved] = useState<boolean>(false);
  const [clickMarker, setClickMarker] = useState<{ xPct: number; yPct: number; id: number } | null>(null);
  const [monitorAudioLocally, setMonitorAudioLocally] = useState<boolean>(false);
  const lastWheelSentRef = useRef<number>(0);
  const [geminiStatus, setGeminiStatus] = useState<string>('Disconnected');
  const [aiState, setAiState] = useState<string>('Idle');
  const [consoleCrawlingDomain, setConsoleCrawlingDomain] = useState<string | null>(null);
  const [consoleDemoStage, setConsoleDemoStage] = useState<{
    active: boolean;
    mode: 'metamate_live_app' | 'crawled_company_showcase';
    moduleKey: string;
    title: string;
    subtitle: string;
    routePath: string;
    highlights?: string[];
    companySnapshot?: {
      name: string;
      websiteUrl: string;
      industry: string;
      overview: string;
      features: Array<{ name: string; description: string }>;
      pricingPlans: Array<{ name: string; billingModel: string; targetSegment: string }>;
      integrations: string[];
    } | null;
  } | null>(null);
  const [audioStatus, setAudioStatus] = useState<string>('Not Started');
  const [audioRms, setAudioRms] = useState<number>(0);
  const [screenStatus, setScreenStatus] = useState<string>('Not Capturing');
  const [lastFrameDelta, setLastFrameDelta] = useState<number>(0);
  const [framesSkipped, setFramesSkipped] = useState<number>(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [currentContext, setCurrentContext] = useState<string>(
    'Click Start Meeting to launch a live Instant MetaMate Room where MetaMate genuinely attends, listens, speaks via Gemini Live, and analyzes shared screens with zero Google bot blocks.'
  );
  const [currentDemoModule, setCurrentDemoModule] = useState<string>('None');
  const [lastError, setLastError] = useState<string | null>(null);

  // Operator Controls
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [humanTakeover, setHumanTakeover] = useState(false);
  const [browserStopped, setBrowserStopped] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [screenCaptureActive, setScreenCaptureActive] = useState(false);

  // Transcripts, Questions, RAG, Screen, Demo Logs, Approvals, Report
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [interimProspect, setInterimProspect] = useState('');
  const [interimAgent, setInterimAgent] = useState('');
  const [detectedQuestions, setDetectedQuestions] = useState<Array<{ id: string; speaker: string; text: string; createdAt: string }>>([]);
  const [ragSources, setRagSources] = useState<RagCitation[]>([]);
  const [latestScreen, setLatestScreen] = useState<ScreenSummary | null>(null);
  const [demoLogs, setDemoLogs] = useState<DemoActivityEntry[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [finalReport, setFinalReport] = useState<GeneratedMeetingReport | null>(null);

  // Hybrid text / demo quick controls
  const [textInput, setTextInput] = useState('');
  const [demoModuleInput, setDemoModuleInput] = useState('Product Intelligence Engine');
  const [verifiedSteps, setVerifiedSteps] = useState<Record<string, boolean>>({});

  // Refs for real-time audio/video/WebSocket callbacks (prevent stale closures)
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeAudioSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenIntervalRef = useRef<number | null>(null);
  const prevFramePixelsRef = useRef<Uint8ClampedArray | null>(null);
  const mutedRef = useRef<boolean>(false);
  const pausedRef = useRef<boolean>(false);
  const takeoverRef = useRef<boolean>(false);
  const activeMeetingIdRef = useRef<string | null>(null);
  const companyIdRef = useRef<string>(companyId);
  const aiStateRef = useRef<string>(aiState);
  const sessionActiveRef = useRef<boolean>(sessionActive);
  const speechBurstFramesRef = useRef<number>(0);
  const lastBargeInSentAtRef = useRef<number>(0);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    takeoverRef.current = humanTakeover;
  }, [humanTakeover]);
  useEffect(() => {
    activeMeetingIdRef.current = activeMeetingId;
  }, [activeMeetingId]);
  useEffect(() => {
    companyIdRef.current = companyId;
  }, [companyId]);
  useEffect(() => {
    aiStateRef.current = aiState;
  }, [aiState]);
  useEffect(() => {
    sessionActiveRef.current = sessionActive;
  }, [sessionActive]);

  const markMilestone = useCallback((id: string) => {
    setVerifiedSteps((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, []);

  // Probe both Node Cloud Runtime and Local Windows FastAPI Engine honestly
  const runDiagnostics = useCallback(async () => {
    setProbingDiag(true);
    try {
      const [cloudRes, compRes, demoRes] = await Promise.all([
        fetch('/api/live-console/diagnostics').then((r) => r.json() as Promise<DiagnosticsPayload>),
        phase3Api.listCompanies(),
        phase3Api.listDemoApps(),
      ]);
      setCloudDiag(cloudRes);
      if (typeof cloudRes.botProfileSaved === 'boolean') {
        setBotProfileSaved(cloudRes.botProfileSaved);
      }
      if (!cloudRes.serverPlaywrightBotAvailable) {
        setEngine((cur) => (cur === 'server_playwright' ? 'browser_bridge' : cur));
      }
      setCompanies(compRes.companies);
      setDemoApps(demoRes.apps);
      if (compRes.companies.length > 0 && !compRes.companies.some((c) => c.id === companyId)) {
        setCompanyId(compRes.companies[0].id);
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Unable to probe server diagnostics.');
    }

    // Probe local Windows FastAPI engine (timeout 1.8s so UI stays snappy)
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1800);
      const cleanBase = localBackendUrl.replace(/\/+$/, '');
      const localRes = await fetch(`${cleanBase}/api/live-console/diagnostics`, {
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (!localRes.ok) throw new Error(`HTTP ${localRes.status}`);
      const payload = (await localRes.json()) as DiagnosticsPayload;
      setLocalDiag(payload);
      setLocalDiagError(null);
      if (payload.recommendedInputDeviceId !== null && payload.recommendedInputDeviceId !== undefined) {
        setSelectedInputDeviceId(String(payload.recommendedInputDeviceId));
      }
      if (payload.recommendedOutputDeviceId !== null && payload.recommendedOutputDeviceId !== undefined) {
        setSelectedOutputDeviceId(String(payload.recommendedOutputDeviceId));
      }
    } catch {
      setLocalDiag(null);
      setLocalDiagError(
        `Optional local Windows runner offline at ${localBackendUrl}. Use Cloud Playwright Meet Bot right here instead.`
      );
    } finally {
      setProbingDiag(false);
    }
  }, [companyId, localBackendUrl]);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics]);

  // Stop scheduled 24kHz audio playback immediately (barge-in interruption / mute / stop)
  const flushPlaybackQueue = useCallback(() => {
    for (const src of activeAudioSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore already stopped sources
      }
    }
    activeAudioSourcesRef.current = [];
    if (outputAudioCtxRef.current) {
      nextPlayTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  }, []);

  // Schedule 24kHz PCM chunk gaplessly via AudioBufferSourceNode
  const schedulePcm24kChunk = useCallback((base64Pcm: string) => {
    if (mutedRef.current || pausedRef.current || takeoverRef.current) return;
    if (!outputAudioCtxRef.current) {
      outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
      nextPlayTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
    const ctx = outputAudioCtxRef.current;
    if (!outputAnalyserRef.current) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.45;
      analyser.connect(ctx.destination);
      outputAnalyserRef.current = analyser;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const floats = base64Pcm16ToFloat32(base64Pcm);
    if (floats.length === 0) return;

    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.getChannelData(0).set(floats);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(outputAnalyserRef.current);

    const startTime = Math.max(ctx.currentTime + 0.01, nextPlayTimeRef.current);
    source.start(startTime);
    nextPlayTimeRef.current = startTime + buffer.duration;
    activeAudioSourcesRef.current.push(source);
    setAiState('Speaking');
    markMilestone('audio_out_verified');

    source.onended = () => {
      activeAudioSourcesRef.current = activeAudioSourcesRef.current.filter((s) => s !== source);
      if (activeAudioSourcesRef.current.length === 0 && !pausedRef.current && !takeoverRef.current) {
        setAiState('Listening');
      }
    };
  }, [markMilestone]);

  // Stop local browser media streams (mic + tab capture) cleanly
  const stopBrowserMedia = useCallback(() => {
    if (screenIntervalRef.current) {
      window.clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close();
      inputAudioCtxRef.current = null;
    }
    flushPlaybackQueue();
    prevFramePixelsRef.current = null;
    setMicActive(false);
    setScreenCaptureActive(false);
    setAudioRms(0);
    setAudioStatus('Stopped');
    setScreenStatus('Not Capturing');
  }, [flushPlaybackQueue]);

  // If the active meeting is ended or cancelled from /dashboard/meetings or a participant tab, reflect it immediately
  useEffect(() => {
    if (!sessionActive || !activeMeetingId) return;
    const matched = state.meetings.find((m) => m.id === activeMeetingId);
    if (matched && (matched.status === 'Completed' || matched.status === 'Cancelled')) {
      stopBrowserMedia();
      setSessionActive(false);
      setConnectionStatus('Ended');
      setGeminiStatus('Ended');
      setAiState('Idle');
      setInstantAiAdmission('Ended');
    }
  }, [activeMeetingId, sessionActive, state.meetings, stopBrowserMedia]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      stopBrowserMedia();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
      if (outputAudioCtxRef.current) {
        void outputAudioCtxRef.current.close();
      }
    };
  }, [stopBrowserMedia]);

  // Pipe a MediaStream audio track into 16kHz PCM -> WebSocket
  const attachAudioStreamToLiveSocket = useCallback(
    (stream: MediaStream, label: string) => {
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        notify(`${label} does not contain an audio track.`, 'info');
        return false;
      }
      if (!inputAudioCtxRef.current) {
        inputAudioCtxRef.current = new AudioContext({ sampleRate: 16000 });
      }
      const ctx = inputAudioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      // Zero-gain node prevents mic echo feedback while keeping ScriptProcessor alive
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      processor.onaudioprocess = (ev) => {
        const channel = ev.inputBuffer.getChannelData(0);
        const { base64, rms } = float32ToBase64Pcm16(channel);
        setAudioRms(rms);
        if (pausedRef.current || takeoverRef.current) return;

        const aiCurrentlySpeaking =
          aiStateRef.current === 'Speaking' || activeAudioSourcesRef.current.length > 0;
        if (aiCurrentlySpeaking) {
          if (rms >= 0.02) {
            speechBurstFramesRef.current += 1;
          } else {
            speechBurstFramesRef.current = 0;
          }
          const now = Date.now();
          if ((rms >= 0.036 || speechBurstFramesRef.current >= 2) && now - lastBargeInSentAtRef.current > 400) {
            lastBargeInSentAtRef.current = now;
            speechBurstFramesRef.current = 0;
            flushPlaybackQueue();
            setAiState('Listening');
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'barge_in', speaker: 'Participant', rms }));
            }
          }
        } else {
          speechBurstFramesRef.current = 0;
        }

        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'audio_in', data: base64, rms }));
        }
      };

      setAudioStatus(`Live 16kHz PCM (${label}) + 24kHz Playback`);
      return true;
    },
    [flushPlaybackQueue, notify]
  );

  // Start real browser microphone streaming
  const handleEnableMicrophone = async () => {
    if (!sessionActive || engine !== 'browser_bridge') return;
    if (micActive && micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      setMicActive(false);
      setAudioStatus(screenCaptureActive ? 'Meet Tab Audio Active' : 'Audio Input Disconnected');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;
      attachAudioStreamToLiveSocket(stream, 'Microphone');
      setMicActive(true);
      setAiState('Listening');
      notify('Live 16kHz microphone audio connected to Gemini Live API.', 'success');
    } catch {
      notify('Microphone permission was denied or unavailable in this browser.', 'error');
    }
  };

  // Capture Google Meet tab video + tab audio via getDisplayMedia with real pixel-diff change detection
  const captureAndSendScreenFrame = useCallback(
    async (forceAnalyze = false) => {
      const video = screenVideoRef.current;
      if (!video || video.readyState < 2) return;

      const diffCanvas = document.createElement('canvas');
      diffCanvas.width = 160;
      diffCanvas.height = 90;
      const dCtx = diffCanvas.getContext('2d');
      if (!dCtx) return;
      dCtx.drawImage(video, 0, 0, 160, 90);
      const pixels = dCtx.getImageData(0, 0, 160, 90).data;

      let changePct = 100;
      if (prevFramePixelsRef.current && prevFramePixelsRef.current.length === pixels.length) {
        let changed = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const delta =
            Math.abs(pixels[i] - prevFramePixelsRef.current[i]) +
            Math.abs(pixels[i + 1] - prevFramePixelsRef.current[i + 1]) +
            Math.abs(pixels[i + 2] - prevFramePixelsRef.current[i + 2]);
          if (delta > 42) changed += 1;
        }
        changePct = (changed / (160 * 90)) * 100;
      }

      setLastFrameDelta(Number(changePct.toFixed(1)));
      if (!forceAnalyze && changePct < 5.5) {
        setFramesSkipped((n) => n + 1);
        setScreenStatus(`Monitoring Meet Tab — static (${changePct.toFixed(1)}% delta skipped)`);
        return;
      }
      prevFramePixelsRef.current = new Uint8ClampedArray(pixels);

      const capCanvas = document.createElement('canvas');
      const aspect = video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      capCanvas.width = 960;
      capCanvas.height = Math.round(960 / aspect);
      const cCtx = capCanvas.getContext('2d');
      if (!cCtx) return;
      cCtx.drawImage(video, 0, 0, capCanvas.width, capCanvas.height);
      const jpegDataUrl = capCanvas.toDataURL('image/jpeg', 0.74);

      // 1. Stream directly into Gemini Live API video channel (<= 1 FPS)
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'video_frame', data: jpegDataUrl }));
      }

      // 2. Run structured screen analysis connected to product knowledge
      if (activeMeetingIdRef.current) {
        setScreenStatus(`Analyzing shared screen (${changePct.toFixed(1)}% change)...`);
        try {
          const res = await phase3Api.analyzeScreen({
            meetingId: activeMeetingIdRef.current,
            companyId: companyIdRef.current,
            imageBase64: jpegDataUrl,
            mimeType: 'image/jpeg',
            changePercent: changePct,
            consentConfirmed: true,
          });
          setLatestScreen(res.analysis);
          setScreenStatus(`Analyzed: ${res.analysis.activeApplication} (${changePct.toFixed(1)}% delta)`);
          markMilestone('screen_analyzed');
        } catch (err) {
          setScreenStatus(err instanceof Error ? err.message : 'Screen analysis error');
        }
      }
    },
    [markMilestone]
  );

  const handleAttachMeetTabCapture = async () => {
    if (!sessionActive || engine !== 'browser_bridge') return;
    if (screenCaptureActive) {
      if (screenIntervalRef.current) {
        window.clearInterval(screenIntervalRef.current);
        screenIntervalRef.current = null;
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
      setScreenCaptureActive(false);
      setScreenStatus('Not Capturing');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 4, max: 8 } },
        audio: true, // Captures Google Meet tab audio when user checks "Share tab audio"!
      });
      screenStreamRef.current = stream;
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream;
        await screenVideoRef.current.play();
      }
      stream.getVideoTracks()[0].onended = () => {
        setScreenCaptureActive(false);
        setScreenStatus('Screen share ended');
      };

      const hasTabAudio = stream.getAudioTracks().length > 0;
      if (hasTabAudio) {
        attachAudioStreamToLiveSocket(stream, 'Google Meet Tab Audio');
      }

      setScreenCaptureActive(true);
      setFramesSkipped(0);
      setScreenStatus(
        hasTabAudio
          ? 'Capturing Google Meet Tab Video + Tab Audio (change detection active)'
          : 'Capturing Shared Screen Video (enable "Share tab audio" to capture remote participants)'
      );
      markMilestone('admitted');
      notify(
        hasTabAudio
          ? 'Google Meet tab video + participant audio connected to Gemini Live API.'
          : 'Shared screen video connected. Tip: check "Share tab audio" in browser picker to stream Meet participant audio.',
        'success'
      );

      window.setTimeout(() => {
        void captureAndSendScreenFrame(true);
      }, 800);
      screenIntervalRef.current = window.setInterval(() => {
        void captureAndSendScreenFrame(false);
      }, 3000);
    } catch {
      notify('Tab/screen capture was cancelled.', 'info');
    }
  };

  // Shared Instant Room WebSocket binder (used by both Start Meeting and Scheduled Queue Launch)
  const attachInstantRoomSocket = useCallback(
    (roomCode: string, createdMeetingId: string, titleText: string, chosenLang: string, shareUrl?: string) => {
      const joinPath = `/meet/${roomCode}`;
      const fallbackShare = window.location.origin.replace('://ais-dev-', '://ais-pre-') + joinPath;
      setInstantRoomCode(roomCode);
      setInstantRoomPath(joinPath);
      setInstantShareUrl(shareUrl || fallbackShare);
      setActiveMeetingId(createdMeetingId);
      setActiveSessionId(roomCode);
      setMeetingName(titleText);
      setLanguage(chosenLang);
      setSessionActive(true);
      setConnectionStatus('Room Live — Waiting Room');
      setInstantAiAdmission('Waiting Room');
      setAiState('Waiting Admission');
      setSpecialistAgent(null);
      setLatestEmailDispatch(null);
      setCurrentContext(
        `Instant Live Room ${roomCode} (${chosenLang}) is open! Click "Join & Open Live Room" to enter right here, or share the public link with prospects.`
      );
      markMilestone('url_validated');
      markMilestone('session_started');

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }

      const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${wsProto}://${window.location.host}/ws/meet-room`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'join_room',
            roomCode,
            displayName: state.settings.fullName || 'Console Operator',
            clientRole: 'console',
            monitorAudio: monitorAudioLocally,
          })
        );
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
        if (msg.event === 'room:joined' || msg.event === 'room:state') {
          const r = (msg.event === 'room:joined' ? msg.payload.room : msg.payload) as Record<string, unknown> | undefined;
          if (!r) return;
          const admission = String(r.aiAdmissionStatus || 'Waiting Room');
          const gStatus = String(r.geminiStatus || 'Disconnected');
          const participants = Array.isArray(r.participants) ? r.participants : [];
          setInstantAiAdmission(admission);
          setInstantParticipantCount(participants.length);
          setGeminiStatus(gStatus);
          setAiState(String(r.aiState || 'Idle'));
          setMuted(Boolean(r.muted));
          setPaused(Boolean(r.paused));
          setHumanTakeover(Boolean(r.humanTakeover));
          setBrowserStopped(Boolean(r.browserStopped));
          if (r.language) setLanguage(String(r.language));
          if (r.specialistAgent) setSpecialistAgent(r.specialistAgent as SpecialistAgentState);
          if (r.currentContext) setCurrentContext(String(r.currentContext));
          if (r.currentDemoModule) setCurrentDemoModule(String(r.currentDemoModule));
          if (Array.isArray(r.transcripts)) setTranscripts(r.transcripts as TranscriptEntry[]);
          if (Array.isArray(r.detectedQuestions)) setDetectedQuestions(r.detectedQuestions as typeof detectedQuestions);
          if (Array.isArray(r.ragSources)) setRagSources(r.ragSources as RagCitation[]);
          if (r.latestScreen) setLatestScreen(r.latestScreen as ScreenSummary);
          if (Array.isArray(r.demoLogs)) setDemoLogs(r.demoLogs as DemoActivityEntry[]);
          if (Array.isArray(r.approvals)) setApprovals(r.approvals as ApprovalRequestRecord[]);
          if (admission === 'Connected') {
            setConnectionStatus(`Connected (${participants.length} human + MetaMate AI)`);
            markMilestone('admitted');
          } else if (admission === 'Ended' || r.status === 'Ended') {
            stopBrowserMedia();
            setConnectionStatus('Ended');
            setGeminiStatus('Ended');
            setAiState('Idle');
            setSessionActive(false);
          } else {
            setConnectionStatus(`Room Live (${participants.length} joined) — AI ${admission}`);
          }
          if (gStatus === 'Connected') markMilestone('gemini_connected');
          if (Boolean(r.introDelivered)) markMilestone('intro_spoken');
        } else if (msg.event === 'room:language_updated') {
          const updatedLang = String(msg.payload.language || '');
          if (updatedLang) {
            setLanguage(updatedLang);
            notify(`Live call language switched to ${updatedLang}.`, 'info');
          }
        } else if (msg.event === 'specialist:joined' || msg.event === 'specialist:activated') {
          const spec = msg.payload as unknown as SpecialistAgentState;
          setSpecialistAgent(spec);
          notify(`Technical specialist entered: ${spec.agentName}`, 'info');
        } else if (msg.event === 'human:requested') {
          const req = msg.payload as { requestedBy?: string; topicSummary?: string };
          notify(`Incoming call ring: ${req.requestedBy || 'Participant'} requested a human.`, 'info');
        } else if (msg.event === 'meeting:ended') {
          stopBrowserMedia();
          setConnectionStatus('Ended');
          setGeminiStatus('Ended');
          setAiState('Idle');
          setSessionActive(false);
          setInstantAiAdmission('Ended');
          setInterimProspect('');
          setInterimAgent('');
          notify(String(msg.payload.reason || 'Meeting finished.'), 'info');
        } else if (msg.event === 'ai:admitted') {
          markMilestone('admitted');
          markMilestone('gemini_connected');
          setGeminiStatus('Connected');
          setInstantAiAdmission('Connected');
          setAiState('Listening');
          setAudioStatus('Live Room Audio Bridge Active (Participants <-> Gemini Live)');
          notify('MetaMate AI was admitted into the Live Meeting Room and is introducing itself!', 'success');
        } else if (msg.event === 'ai:audio_out') {
          schedulePcm24kChunk(String(msg.payload.data || ''));
        } else if (msg.event === 'ai:interrupted') {
          flushPlaybackQueue();
          setInterimAgent('');
          setAiState('Listening');
        } else if (msg.event === 'ai:turn_complete') {
          setAiState('Listening');
        } else if (msg.event === 'audio:level') {
          setAudioRms(Number(msg.payload.rms || 0));
          setAudioStatus(`Receiving Live Audio from ${String(msg.payload.speaker || 'Participant')} (16kHz PCM)`);
        } else if (msg.event === 'telemetry:latency') {
          setLatencyMs(Number(msg.payload.latencyMs || 0));
        } else if (msg.event === 'transcript:interim') {
          if (msg.payload.speakerRole === 'prospect') setInterimProspect(String(msg.payload.text || ''));
          else setInterimAgent(String(msg.payload.text || ''));
        } else if (msg.event === 'transcript:turn') {
          const turn = msg.payload as unknown as TranscriptEntry;
          setTranscripts((prev) => (prev.some((t) => t.id === turn.id) ? prev : [...prev, turn]));
          if (turn.speakerRole === 'prospect') {
            setInterimProspect('');
            markMilestone('audio_in_verified');
          } else if (turn.speakerRole === 'agent') {
            setInterimAgent('');
            markMilestone('audio_out_verified');
            if (/MetaMate/i.test(turn.text) && /AI/i.test(turn.text)) {
              markMilestone('intro_spoken');
            }
          }
        } else if (msg.event === 'question:detected') {
          const q = msg.payload as { id: string; speaker: string; text: string; createdAt: string };
          setDetectedQuestions((prev) => (prev.some((item) => item.id === q.id) ? prev : [q, ...prev]));
        } else if (msg.event === 'rag:cited') {
          const sources = (msg.payload.sources || []) as RagCitation[];
          setRagSources(sources);
          setCurrentContext(`Retrieved ${sources.length} verified product knowledge sources for "${String(msg.payload.query || '')}".`);
          markMilestone('rag_used');
        } else if (msg.event === 'screen:analyzed') {
          const analysis = msg.payload.analysis as ScreenSummary | undefined;
          if (analysis) {
            setLatestScreen(analysis);
            setLastFrameDelta(Number(msg.payload.changePercent || analysis.changePercent || 0));
            setScreenStatus(`Analyzed shared screen: ${analysis.activeApplication}`);
            markMilestone('screen_analyzed');
          }
        } else if (msg.event === 'demo:activity') {
          const act = msg.payload as unknown as DemoActivityEntry;
          setDemoLogs((prev) => [act, ...prev]);
          setCurrentDemoModule(String(act.targetLabel || 'Active Demo'));
          markMilestone('demo_executed');
        } else if (msg.event === 'demo:stage_update') {
          const stage = msg.payload as unknown as typeof consoleDemoStage;
          setConsoleDemoStage(stage && stage.active ? stage : null);
          if (stage?.active) markMilestone('demo_executed');
        } else if (msg.event === 'room:domain_crawling') {
          setConsoleCrawlingDomain((msg.payload.websiteUrl as string | null) || null);
        } else if (msg.event === 'room:domain_learned') {
          setConsoleCrawlingDomain(null);
          markMilestone('rag_used');
        } else if (msg.event === 'demo:blocked') {
          notify(String(msg.payload.reason || 'Demo step blocked by safety guardrail.'), 'info');
        } else if (msg.event === 'approval:created') {
          const apr = msg.payload as unknown as ApprovalRequestRecord;
          setApprovals((prev) => [apr, ...prev]);
          notify(`Human Approval Required: ${apr.category}`, 'info');
        } else if (msg.event === 'control:updated') {
          setMuted(Boolean(msg.payload.muted));
          setPaused(Boolean(msg.payload.paused));
          setHumanTakeover(Boolean(msg.payload.humanTakeover));
          setBrowserStopped(Boolean(msg.payload.browserStopped));
          if (typeof msg.payload.monitorAudioLocally === 'boolean') {
            setMonitorAudioLocally(msg.payload.monitorAudioLocally);
          }
        } else if (msg.event === 'report:generating') {
          setIsGeneratingReport(true);
        } else if (msg.event === 'report:ready') {
          setIsGeneratingReport(false);
          setFinalReport((msg.payload.report as GeneratedMeetingReport) || null);
          markMilestone('report_generated');
          notify('Post-meeting AI report generated and persisted to SQLite.', 'success');
        } else if (msg.event === 'report:emailed') {
          const dispatch = msg.payload.emailDispatch as EmailDispatchRecord | undefined;
          if (dispatch) {
            setLatestEmailDispatch(dispatch);
            notify(
              dispatch.deliveryStatus === 'Sent'
                ? `Report emailed automatically to ${dispatch.recipients.join(', ')}.`
                : `Report saved to workspace email outbox (${dispatch.recipients.join(', ')}).`,
              'success'
            );
          }
        } else if (msg.event === 'report:error') {
          setIsGeneratingReport(false);
          setLastError(String(msg.payload.error || 'Report generation failed.'));
        } else if (msg.event === 'session:error') {
          const errMsg = String(msg.payload.error || 'Live room error.');
          setLastError(errMsg);
          notify(errMsg, 'error');
        }
      };

      ws.onclose = () => {
        setGeminiStatus((cur) => (cur === 'Ended' ? 'Ended' : 'Disconnected'));
      };
    },
    [flushPlaybackQueue, markMilestone, monitorAudioLocally, notify, schedulePcm24kChunk, state.settings.fullName, stopBrowserMedia]
  );

  // Launch any scheduled meeting from /dashboard/meetings directly into the Live Meeting Console
  const handleLaunchScheduledMeeting = useCallback(
    async (meetingId: string) => {
      if (sessionActive) {
        notify('End the active live call before launching another scheduled meeting.', 'info');
        return;
      }
      setLaunchingScheduledId(meetingId);
      setLastError(null);
      try {
        const res = await phase2Api.launchScheduledInConsole({
          meetingId,
          agentRole,
          language,
          voiceName,
          companyId,
        });
        setFinalReport(null);
        setTranscripts([]);
        setDetectedQuestions([]);
        setRagSources([]);
        setLatestScreen(null);
        setDemoLogs([]);
        setApprovals([]);
        if (res.mode === 'instant_room' && res.roomCode) {
          setEngine('instant_room');
          attachInstantRoomSocket(
            res.roomCode,
            res.meeting.id,
            res.meeting.title,
            res.language || language,
            (res as { shareUrl?: string; room?: { shareUrl?: string } }).shareUrl ||
              (res as { room?: { shareUrl?: string } }).room?.shareUrl
          );
          notify(`Launched scheduled Instant Room (${res.roomCode}) in Live Console.`, 'success');
        } else {
          setEngine('browser_bridge');
          setMeetUrl(res.normalizedUrl || res.meeting.meetLink);
          setMeetingName(res.meeting.title);
          setLanguage(res.language || language);
          setActiveMeetingId(res.meeting.id);
          setConnectionStatus('Scheduled Google Meet Loaded — Click Start Meeting');
          notify(`Loaded scheduled Google Meet "${res.meeting.title}" into Live Console.`, 'success');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to launch scheduled meeting.';
        setLastError(msg);
        notify(msg, 'error');
      } finally {
        setLaunchingScheduledId(null);
      }
    },
    [agentRole, attachInstantRoomSocket, companyId, language, notify, sessionActive, voiceName]
  );

  // Auto-load ?meetingId=... when navigated from MeetingsPage ("Console" button)
  useEffect(() => {
    const paramId = searchParams.get('meetingId');
    if (!paramId || autoLaunchedMeetingIdRef.current === paramId) return;
    if (sessionActive) return;
    autoLaunchedMeetingIdRef.current = paramId;
    setSearchParams({}, { replace: true });
    void handleLaunchScheduledMeeting(paramId);
  }, [handleLaunchScheduledMeeting, searchParams, sessionActive, setSearchParams]);

  // -------------------------------------------------------------------------
  // Start Real Live Meeting Session (Instant Room, Local Chrome CDP, Bridge, or Cloud Playwright)
  // -------------------------------------------------------------------------
  const handleStartMeeting = async () => {
    const trimmedUrl = meetUrl.trim();
    if (engine !== 'instant_room' && !MEET_URL_REGEX.test(trimmedUrl)) {
      const msg = 'Enter a valid Google Meet link (https://meet.google.com/xxx-xxxx-xxx).';
      setLastError(msg);
      notify(msg, 'error');
      return;
    }

    setLastError(null);
    setFinalReport(null);
    setTranscripts([]);
    setDetectedQuestions([]);
    setRagSources([]);
    setLatestScreen(null);
    setDemoLogs([]);
    setApprovals([]);
    setBrowserFrame(null);
    setBrowserPageUrl('');
    setBrowserUrlInput('');
    setBrowserTypeInput('');
    setLoginBrowserActive(false);
    setMeetDetail('');
    setInstantRoomCode(null);
    setInstantRoomPath(null);
    setInstantAiAdmission('Waiting Room');
    setInstantParticipantCount(0);
    setCopiedRoomLink(false);
    setSpecialistAgent(null);
    setLatestEmailDispatch(null);
    setVerifiedSteps({ url_validated: true });
    setMuted(false);
    setPaused(false);
    setHumanTakeover(false);
    setBrowserStopped(false);

    // ENGINE 0 (RECOMMENDED): Instant MetaMate Live Meeting Room — Real AI Attendee, Zero Google Blocks
    if (engine === 'instant_room') {
      if (!cloudDiag?.geminiApiConfigured) {
        const msg = 'GEMINI_API_KEY is not configured on the server. Configure it in Settings > Secrets first.';
        setLastError(msg);
        notify(msg, 'error');
        return;
      }

      try {
        setConnectionStatus('Creating Live Meeting Room...');
        setGeminiStatus('Waiting Room');
        setAudioStatus('Awaiting participant room join');
        setScreenStatus('Ready for live screen sharing');

        const parsedInvites = inviteEmails
          .split(/[,;\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);

        const res = await fetch('/api/meet-rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            meetingName: meetingName.trim() || 'Live Product Demonstration',
            companyId,
            agentRole,
            voiceName,
            language,
            attendees: parsedInvites,
            contactEmail: parsedInvites[0] || undefined,
            sendInvites: parsedInvites.length > 0,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to create Instant MetaMate Live Room.');
        }

        if (data.emailDispatch) {
          setLatestEmailDispatch(data.emailDispatch as EmailDispatchRecord);
        }

        const roomCode = String(data.roomCode);
        const createdMeetingId = String(data.meetingId);
        attachInstantRoomSocket(
          roomCode,
          createdMeetingId,
          meetingName.trim() || 'Live Product Demonstration',
          language,
          data.shareUrl || data.room?.shareUrl
        );

        notify(
          parsedInvites.length > 0
            ? `Instant Live Room ${roomCode} created & invite email sent to ${parsedInvites.join(', ')}.`
            : `Instant Live Room ${roomCode} created! Open the room link and click Admit MetaMate.`,
          'success'
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to create Instant MetaMate Live Room.';
        setLastError(message);
        setConnectionStatus('Failed');
        setGeminiStatus('Error');
        notify(message, 'error');
      }
      return;
    }

    // ENGINE A: Local Windows FastAPI + Visible Playwright Chromium + VB-Cable Audio
    if (engine === 'local_playwright') {
      if (!localDiag || !localDiag.playwrightDesktopAvailable) {
        const msg =
          'Local Windows Playwright engine is offline. Start the Python FastAPI backend on Windows (see setup commands below) or switch to Browser Media Bridge.';
        setLastError(msg);
        notify(msg, 'error');
        return;
      }

      try {
        const cleanBase = localBackendUrl.replace(/\/+$/, '');
        setConnectionStatus('Launching Playwright Chromium...');
        const res = await fetch(`${cleanBase}/api/live-console/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            meetLink: trimmedUrl,
            meetingName: meetingName.trim() || 'Live Product Demonstration',
            companyId,
            agentRole,
            voiceName,
            inputDeviceId: selectedInputDeviceId ? Number(selectedInputDeviceId) : null,
            outputDeviceId: selectedOutputDeviceId ? Number(selectedOutputDeviceId) : null,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || 'Failed to start Playwright live meeting session.');
        }

        const snap = data.session;
        setActiveSessionId(snap.sessionId);
        setActiveMeetingId(snap.meetingId);
        setSessionActive(true);
        markMilestone('session_started');

        const wsProto = cleanBase.startsWith('https') ? 'wss' : 'ws';
        const wsHost = cleanBase.replace(/^https?:\/\//, '');
        const ws = new WebSocket(`${wsProto}://${wsHost}/ws/live-console/${snap.sessionId}`);
        wsRef.current = ws;

        ws.onmessage = (ev) => {
          const msg = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
          if (msg.event === 'state:snapshot') {
            const p = msg.payload;
            setConnectionStatus(String(p.connectionStatus || 'Unknown'));
            setGeminiStatus(String(p.geminiStatus || 'Idle'));
            setAudioStatus(String(p.audioStatus || 'Inactive'));
            setAudioRms(Number(p.audioInputRms || 0));
            setScreenStatus(String(p.screenStatus || 'Idle'));
            setAiState(String(p.aiState || 'Idle'));
            setMuted(Boolean(p.muted));
            setPaused(Boolean(p.paused));
            setHumanTakeover(Boolean(p.humanTakeover));
            setBrowserStopped(Boolean(p.browserStopped));
            setCurrentContext(String(p.currentContext || ''));
            setCurrentDemoModule(String(p.currentDemoModule || 'None'));
            if (p.lastLatencyMs) setLatencyMs(Number(p.lastLatencyMs));
            if (p.lastError) setLastError(String(p.lastError));
            if (Array.isArray(p.transcripts)) setTranscripts(p.transcripts as TranscriptEntry[]);
            if (Array.isArray(p.detectedQuestions)) setDetectedQuestions(p.detectedQuestions as typeof detectedQuestions);
            if (Array.isArray(p.ragSources)) setRagSources(p.ragSources as RagCitation[]);
            if (p.latestScreen) setLatestScreen(p.latestScreen as ScreenSummary);
            if (Array.isArray(p.demoLogs)) setDemoLogs(p.demoLogs as DemoActivityEntry[]);
            if (Array.isArray(p.approvals)) setApprovals(p.approvals as ApprovalRequestRecord[]);
            if (p.report) {
              setFinalReport(p.report as GeneratedMeetingReport);
              markMilestone('report_generated');
            }
            if (p.geminiStatus === 'Connected') markMilestone('gemini_connected');
            if (p.connectionStatus === 'Connected') markMilestone('admitted');
            if (p.introDelivered) markMilestone('intro_spoken');
            if (p.connectionStatus === 'Ended' || p.connectionStatus === 'Failed') {
              setSessionActive(false);
            }
          } else if (msg.event === 'transcript:interim') {
            const role = String(msg.payload.speakerRole);
            if (role === 'prospect') setInterimProspect(String(msg.payload.text || ''));
            else setInterimAgent(String(msg.payload.text || ''));
          } else if (msg.event === 'transcript:turn') {
            const turn = msg.payload as unknown as TranscriptEntry;
            if (turn.speakerRole === 'prospect') {
              setInterimProspect('');
              markMilestone('audio_in_verified');
            } else if (turn.speakerRole === 'agent') {
              setInterimAgent('');
              markMilestone('audio_out_verified');
            }
          } else if (msg.event === 'rag:cited') {
            markMilestone('rag_used');
          } else if (msg.event === 'screen:analyzed') {
            markMilestone('screen_analyzed');
          } else if (msg.event === 'demo:activity') {
            markMilestone('demo_executed');
          } else if (msg.event === 'report:ready') {
            setIsGeneratingReport(false);
            setFinalReport((msg.payload.report as GeneratedMeetingReport) || null);
            markMilestone('report_generated');
            notify('Post-meeting report generated and saved to SQLite.', 'success');
          }
        };

        ws.onerror = () => {
          setLastError('WebSocket connection to local FastAPI engine dropped.');
        };
        notify('Visible Playwright Chromium launched toward Google Meet.', 'success');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to start local Playwright meeting.';
        setLastError(message);
        setConnectionStatus('Failed');
        notify(message, 'error');
      }
      return;
    }

    // ENGINE B & C: Cloud Playwright Meet Bot (Autonomous Join) OR Browser Media Bridge -> /ws/live-meeting
    if (!cloudDiag?.geminiApiConfigured) {
      const msg = 'GEMINI_API_KEY is not configured on the server. Configure it in Settings > Secrets first.';
      setLastError(msg);
      notify(msg, 'error');
      return;
    }

    const useServerPlaywright = engine === 'server_playwright';
    if (useServerPlaywright && !cloudDiag?.serverPlaywrightBotAvailable) {
      const msg = 'Server Playwright Chromium is not available on this host. Switch to Browser Media Bridge or Local Windows Engine.';
      setLastError(msg);
      notify(msg, 'error');
      return;
    }

    try {
      setConnectionStatus(useServerPlaywright ? 'Launching Playwright Chromium...' : 'Initializing Session...');
      setGeminiStatus('Connecting');
      if (useServerPlaywright) {
        setAudioStatus('Initializing WebRTC Virtual Mic & Remote Audio Tap...');
        setScreenStatus('Awaiting admission & remote shared screen');
      }

      const res = await fetch('/api/live-console/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meetLink: trimmedUrl,
          meetingName: meetingName.trim() || 'Live Product Demonstration',
          companyId,
          agentRole,
          voiceName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initialize live meeting session.');
      }

      const createdMeetingId = String(data.meeting.id);
      setActiveMeetingId(createdMeetingId);
      setActiveSessionId(createdMeetingId);
      setSessionActive(true);
      if (useServerPlaywright) {
        setConnectionStatus('Launching Playwright Chromium...');
        setMeetDetail(`Launching real server-side Chromium toward ${data.normalizedUrl} as "MetaMate AI (${agentRole})"...`);
        setCurrentContext(`MetaMate is opening ${data.normalizedUrl} in Chromium and requesting admission from the Google Meet host.`);
      } else {
        setConnectionStatus('Meet URL Validated — Open Google Meet & Attach Tab/Mic');
        setCurrentContext(
          `Session ready for ${data.normalizedUrl}. Open the Google Meet link in a new browser tab, join the call, then click "Capture Meet Tab Audio & Screen" and/or "Enable Live Mic" to stream real audio into Gemini Live API.`
        );
      }
      markMilestone('session_started');

      const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${wsProto}://${window.location.host}/ws/live-meeting`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            meetingId: createdMeetingId,
            meetingTitle: meetingName.trim() || 'Live Product Demonstration',
            companyId,
            role: agentRole,
            voiceName,
            language,
            joinGoogleMeet: useServerPlaywright,
            meetUrl: data.normalizedUrl,
            monitorAudioLocally,
          })
        );
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
        if (msg.event === 'session:status') {
          const gStatus = String(msg.payload.geminiStatus || 'Idle');
          setGeminiStatus(gStatus);
          if (gStatus === 'Connected') {
            setAiState('Listening');
            markMilestone('gemini_connected');
            notify(`Gemini Live API (${String(msg.payload.model || 'gemini-4-live')}) connected.`, 'success');
          } else if (gStatus === 'Ended' || gStatus === 'Disconnected') {
            setAiState('Idle');
          }
        } else if (msg.event === 'meet:status') {
          const status = String(msg.payload.connectionStatus || 'Connecting');
          const detail = String(msg.payload.detail || '');
          setConnectionStatus(status);
          if (detail) {
            setMeetDetail(detail);
            setCurrentContext(detail);
          }
          if (status === 'Waiting Room') {
            notify('MetaMate clicked Ask to join — click Admit in your Google Meet window!', 'info');
          } else if (status === 'Connected') {
            markMilestone('admitted');
            setAudioStatus('Live WebRTC Audio Bridge Active (Meet <-> Gemini Live)');
          } else if (status === 'Ended') {
            setSessionActive(false);
            setAiState('Idle');
          } else if (status === 'Google Sign-In Required' || status === 'Host Access Gate' || status === 'Pre-Join Gate Encountered') {
            notify(status, 'info');
          }
        } else if (msg.event === 'meeting:ended') {
          stopBrowserMedia();
          setConnectionStatus('Ended');
          setGeminiStatus('Ended');
          setAiState('Idle');
          setSessionActive(false);
          setInterimProspect('');
          setInterimAgent('');
          notify(String(msg.payload.reason || 'Meeting finished.'), 'info');
        } else if (msg.event === 'meet:admitted') {
          markMilestone('admitted');
          setAiState('Listening');
          setAudioStatus('Live WebRTC Audio Bridge Active (Meet <-> Gemini Live)');
          notify('MetaMate was admitted into Google Meet and is delivering its AI introduction!', 'success');
        } else if (msg.event === 'browser:frame') {
          const img = String(msg.payload.image || '');
          if (img) setBrowserFrame(img);
          if (msg.payload.pageUrl) {
            const nextUrl = String(msg.payload.pageUrl);
            setBrowserPageUrl((prevPage) => {
              if (prevPage !== nextUrl) {
                setBrowserUrlInput(nextUrl);
              }
              return nextUrl;
            });
          }
        } else if (msg.event === 'audio:level') {
          setAudioRms(Number(msg.payload.rms || 0));
          setAudioStatus('Receiving Live Google Meet Participant Audio (16kHz PCM)');
        } else if (msg.event === 'audio:meet_spoken') {
          setAiState('Speaking');
          markMilestone('audio_out_verified');
        } else if (msg.event === 'audio:out') {
          schedulePcm24kChunk(String(msg.payload.data || ''));
        } else if (msg.event === 'audio:interrupted') {
          flushPlaybackQueue();
          setInterimAgent('');
          setAiState('Listening');
        } else if (msg.event === 'agent:turn_complete') {
          setAiState('Listening');
        } else if (msg.event === 'telemetry:latency') {
          setLatencyMs(Number(msg.payload.latencyMs || 0));
        } else if (msg.event === 'transcript:interim') {
          if (msg.payload.speakerRole === 'prospect') {
            setInterimProspect(String(msg.payload.text || ''));
          } else {
            setInterimAgent(String(msg.payload.text || ''));
          }
        } else if (msg.event === 'transcript:turn') {
          const turn = msg.payload as unknown as TranscriptEntry;
          setTranscripts((prev) => (prev.some((t) => t.id === turn.id) ? prev : [...prev, turn]));
          if (turn.speakerRole === 'prospect') {
            setInterimProspect('');
            markMilestone('audio_in_verified');
          } else if (turn.speakerRole === 'agent') {
            setInterimAgent('');
            if (/MetaMate/i.test(turn.text) && /AI/i.test(turn.text)) {
              markMilestone('intro_spoken');
            }
          }
        } else if (msg.event === 'question:detected') {
          const q = msg.payload as { id: string; speaker: string; text: string; createdAt: string };
          setDetectedQuestions((prev) => [q, ...prev]);
        } else if (msg.event === 'rag:cited') {
          const sources = (msg.payload.sources || []) as RagCitation[];
          setRagSources(sources);
          setCurrentContext(`Retrieved ${sources.length} verified product knowledge sources for "${String(msg.payload.query || '')}".`);
          markMilestone('rag_used');
        } else if (msg.event === 'screen:analyzed') {
          const analysis = msg.payload.analysis as ScreenSummary | undefined;
          if (analysis) {
            setLatestScreen(analysis);
            setLastFrameDelta(Number(msg.payload.changePercent || analysis.changePercent || 0));
            setScreenStatus(`Analyzed remote screen: ${analysis.activeApplication}`);
            markMilestone('screen_analyzed');
          }
        } else if (msg.event === 'demo:activity') {
          const act = msg.payload as unknown as DemoActivityEntry;
          setDemoLogs((prev) => [act, ...prev]);
          setCurrentDemoModule(String(act.targetLabel || 'Active Demo'));
          markMilestone('demo_executed');
        } else if (msg.event === 'demo:stage_update') {
          const stage = msg.payload as unknown as typeof consoleDemoStage;
          setConsoleDemoStage(stage && stage.active ? stage : null);
          if (stage?.active) markMilestone('demo_executed');
        } else if (msg.event === 'room:domain_crawling') {
          setConsoleCrawlingDomain((msg.payload.websiteUrl as string | null) || null);
        } else if (msg.event === 'room:domain_learned') {
          setConsoleCrawlingDomain(null);
          markMilestone('rag_used');
        } else if (msg.event === 'demo:blocked') {
          notify(String(msg.payload.reason || 'Demo step blocked by safety guardrail.'), 'info');
        } else if (msg.event === 'approval:created') {
          const apr = msg.payload as unknown as ApprovalRequestRecord;
          setApprovals((prev) => [apr, ...prev]);
          notify(`Human Approval Required: ${apr.category}`, 'info');
        } else if (msg.event === 'control:updated') {
          setMuted(Boolean(msg.payload.muted));
          setPaused(Boolean(msg.payload.paused));
          setHumanTakeover(Boolean(msg.payload.humanTakeover));
          setBrowserStopped(Boolean(msg.payload.browserStopped));
          if (typeof msg.payload.monitorAudioLocally === 'boolean') {
            setMonitorAudioLocally(msg.payload.monitorAudioLocally);
          }
        } else if (msg.event === 'session:language_updated') {
          const updatedLang = String(msg.payload.language || '');
          if (updatedLang) {
            setLanguage(updatedLang);
            notify(`Live call language switched to ${updatedLang}.`, 'info');
          }
        } else if (msg.event === 'report:generating') {
          setIsGeneratingReport(true);
        } else if (msg.event === 'report:ready') {
          setIsGeneratingReport(false);
          setFinalReport((msg.payload.report as GeneratedMeetingReport) || null);
          markMilestone('report_generated');
          notify('Post-meeting AI report generated and persisted to SQLite.', 'success');
        } else if (msg.event === 'report:emailed') {
          const dispatch = msg.payload.emailDispatch as EmailDispatchRecord | undefined;
          if (dispatch) {
            setLatestEmailDispatch(dispatch);
            notify(
              dispatch.deliveryStatus === 'Sent'
                ? `Report emailed automatically to ${dispatch.recipients.join(', ')}.`
                : `Report saved to workspace email outbox (${dispatch.recipients.join(', ')}).`,
              'success'
            );
          }
        } else if (msg.event === 'report:error') {
          setIsGeneratingReport(false);
          setLastError(String(msg.payload.error || 'Report generation failed.'));
        } else if (msg.event === 'session:error') {
          const errMsg = String(msg.payload.error || 'Live session error.');
          setLastError(errMsg);
          notify(errMsg, 'error');
        }
      };

      ws.onclose = () => {
        setGeminiStatus((cur) => (cur === 'Ended' ? 'Ended' : 'Disconnected'));
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to start live session.';
      setLastError(message);
      setConnectionStatus('Failed');
      setGeminiStatus('Error');
      notify(message, 'error');
    }
  };

  // Unified Control Sender (works for BOTH Local Playwright Engine and Browser Media Bridge)
  const sendControl = async (action: string, payload: Record<string, unknown> = {}) => {
    if (!sessionActive) return;

    if (action === 'mute' || action === 'pause' || action === 'human_takeover') {
      flushPlaybackQueue();
    }
    if (action === 'human_takeover' || action === 'pause') {
      markMilestone('takeover_tested');
    }

    if (engine === 'local_playwright' && activeSessionId) {
      try {
        const cleanBase = localBackendUrl.replace(/\/+$/, '');
        const res = await fetch(`${cleanBase}/api/live-console/sessions/${activeSessionId}/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, payload }),
        });
        if (!res.ok) {
          const errBody = await res.json();
          throw new Error(errBody.detail || 'Control command failed.');
        }
        if (action === 'end_meeting') {
          setIsGeneratingReport(true);
          setSessionActive(false);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to send control.', 'error');
      }
      return;
    }

    // Instant Live Room / Cloud Playwright / Browser Media Bridge WebSocket control
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      if (action === 'admit_ai') {
        wsRef.current.send(JSON.stringify({ type: 'admit_ai' }));
      } else if (action === 'send_intro') {
        wsRef.current.send(JSON.stringify({ type: 'send_intro' }));
        markMilestone('intro_spoken');
      } else if (action === 'text_turn') {
        flushPlaybackQueue();
        wsRef.current.send(JSON.stringify({ type: 'text_turn', text: payload.text, speaker: 'Meeting Host' }));
      } else if (action === 'trigger_demo') {
        flushPlaybackQueue();
        wsRef.current.send(
          JSON.stringify({
            type: 'text_turn',
            text: `Please demonstrate the ${String(payload.moduleName || demoModuleInput)} feature now.`,
            speaker: 'Meeting Host',
          })
        );
      } else if (action === 'end_meeting') {
        stopBrowserMedia();
        setIsGeneratingReport(true);
        setConnectionStatus('Ended');
        setGeminiStatus('Ended');
        setAiState('Idle');
        setSessionActive(false);
        wsRef.current.send(
          JSON.stringify({
            type: 'end_meeting',
            endedBy: state.settings.fullName || 'Live Console Operator',
          })
        );
      } else if (action === 'set_monitor_audio') {
        wsRef.current.send(JSON.stringify({ type: 'control', action, enabled: Boolean(payload.enabled) }));
      } else {
        wsRef.current.send(JSON.stringify({ type: 'control', action }));
      }
    }
  };

  const handleStopAgentImmediate = async () => {
    await sendControl('end_meeting');
    stopBrowserMedia();
    setSessionActive(false);
    setConnectionStatus('Stopped');
    setAiState('Idle');
  };

  // Send real-time interactive control event directly to Playwright Chromium
  const canControlBrowser = (sessionActive || loginBrowserActive) && engine === 'server_playwright';

  const sendBrowserAction = useCallback(
    (payload: Record<string, unknown>) => {
      if (!canControlBrowser) return;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'browser_action', ...payload }));
      }
    },
    [canControlBrowser]
  );

  // Open persistent Chromium profile to Google Sign-In inside the interactive viewport
  const handleOpenBotSignIn = () => {
    if (sessionActive) return;
    setLastError(null);
    setBrowserFrame(null);
    setLoginBrowserActive(true);
    setConnectionStatus('Launching Bot Sign-In...');
    setMeetDetail('Opening Google Sign-In in the persistent MetaMate browser profile...');

    const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
    }
    const ws = new WebSocket(`${wsProto}://${window.location.host}/ws/live-meeting`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'browser_login' }));
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
      if (msg.event === 'browser:frame') {
        const img = String(msg.payload.image || '');
        if (img) setBrowserFrame(img);
        if (msg.payload.pageUrl) {
          const nextUrl = String(msg.payload.pageUrl);
          setBrowserPageUrl((prev) => {
            if (prev !== nextUrl) setBrowserUrlInput(nextUrl);
            return nextUrl;
          });
        }
      } else if (msg.event === 'meet:status') {
        setConnectionStatus(String(msg.payload.connectionStatus || 'Bot Account Sign-In'));
        if (msg.payload.detail) setMeetDetail(String(msg.payload.detail));
      } else if (msg.event === 'browser:profile_status') {
        setBotProfileSaved(Boolean(msg.payload.hasSavedProfile));
      } else if (msg.event === 'session:error') {
        const errMsg = String(msg.payload.error || 'Bot browser error.');
        setLastError(errMsg);
        notify(errMsg, 'error');
      }
    };
  };

  const handleSaveCloseBotSignIn = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'browser_close_login' }));
      window.setTimeout(() => {
        try {
          wsRef.current?.close();
        } catch {
          // ignore
        }
      }, 400);
    }
    setLoginBrowserActive(false);
    setBotProfileSaved(true);
    notify('Saved persistent bot browser profile. Now click Start Meeting!', 'success');
  };

  const handleResetBotProfile = () => {
    const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${wsProto}://${window.location.host}/ws/live-meeting`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'browser_reset_profile' }));
      window.setTimeout(() => ws.close(), 500);
    };
    setLoginBrowserActive(false);
    setBotProfileSaved(false);
    setBrowserFrame(null);
    notify('Cleared saved bot Google browser profile.', 'info');
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canControlBrowser || !browserInteractive || !browserFrame) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const markerId = Date.now();
    setClickMarker({ xPct: normX * 100, yPct: normY * 100, id: markerId });
    window.setTimeout(() => {
      setClickMarker((cur) => (cur && cur.id === markerId ? null : cur));
    }, 650);
    sendBrowserAction({ action: 'click', normX, normY });
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!canControlBrowser || !browserInteractive || !browserFrame) return;
    const now = Date.now();
    if (now - lastWheelSentRef.current < 220) return;
    lastWheelSentRef.current = now;
    sendBrowserAction({ action: 'scroll', deltaX: e.deltaX, deltaY: e.deltaY });
  };

  const handleViewportKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canControlBrowser || !browserInteractive || !browserFrame) return;
    const specialKeys = new Set([
      'Enter',
      'Backspace',
      'Escape',
      'Tab',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Delete',
      'PageUp',
      'PageDown',
    ]);
    if (specialKeys.has(e.key)) {
      e.preventDefault();
      sendBrowserAction({ action: 'key', key: e.key });
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      sendBrowserAction({ action: 'key', key: 'Space' });
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      sendBrowserAction({ action: 'key', key: 'Control+a' });
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      sendBrowserAction({ action: 'type', text: e.key, pressEnter: false });
    }
  };

  const handleResolveApproval = async (id: string, decision: 'Approved' | 'Rejected') => {
    try {
      const res = await phase3Api.resolveApproval(id, decision, state.settings.fullName || 'Live Console Operator');
      setApprovals((prev) => prev.map((a) => (a.id === id ? res.approval : a)));
      notify(`Escalation ${decision.toLowerCase()}.`, decision === 'Approved' ? 'success' : 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update approval.', 'error');
    }
  };

  const selectedCompany = companies.find((c) => c.id === companyId);
  const voiceOptions = localDiag?.availableVoices || cloudDiag?.availableVoices || DEFAULT_VOICES;
  const completedMilestones = E2E_MILESTONES.filter((m) => verifiedSteps[m.id]).length;
  const isUrlValid = MEET_URL_REGEX.test(meetUrl.trim());
  const scheduledMeetingsQueue = state.meetings.filter(
    (m) => m.status === 'Scheduled' || m.status === 'In Progress'
  );
  const activeRingingRequests = humanJoinRequests.filter((r) => r.status === 'Ringing');

  const handleLanguageChange = (nextLang: string) => {
    setLanguage(nextLang);
    if (sessionActive && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'set_language', language: nextLang }));
    }
  };

  const handleScheduleFromConsole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedTitle.trim() || !schedCompany.trim()) {
      notify('Enter both a meeting name and prospect company.', 'error');
      return;
    }
    if (schedMode === 'google_meet' && !MEET_URL_REGEX.test(schedMeetLink.trim())) {
      notify('Enter a valid https://meet.google.com/xxx-xxxx-xxx link.', 'error');
      return;
    }
    const parsedAttendees = schedEmails
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setSchedSubmitting(true);
    try {
      await scheduleManualMeeting({
        title: schedTitle.trim(),
        company: schedCompany.trim(),
        contactName: schedContactName.trim(),
        contactEmail: parsedAttendees[0] || '',
        attendees: parsedAttendees,
        meetLink: schedMode === 'google_meet' ? schedMeetLink.trim() : '',
        meetingMode: schedMode,
        dateTime: `${schedDate}T${schedTime}`,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        durationMinutes: 30,
        purpose: schedPurpose.trim() || 'Live AI product walkthrough and technical Q&A',
        agentRole,
        language,
        focusModule: state.productKnowledge.modules[0]?.name || 'Automated Revenue Routing',
        sendInviteEmail: true,
      });
      setShowScheduleDrawer(false);
      setSchedTitle('');
      setSchedCompany('');
      setSchedMeetLink('');
      setSchedContactName('');
      setSchedEmails('');
      setSchedPurpose('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to schedule meeting.', 'error');
    } finally {
      setSchedSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Execution Engine Mode Switcher */}
      <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-[#FF6B1A] font-semibold">
              Real-Time Autonomous Meeting Execution · Gemini Live API + Playwright
            </p>
            <h2 className="text-2xl font-bold text-[#0A0A0A] mt-1 tracking-tight">Live Meeting Console</h2>
            <p className="text-sm text-neutral-600 mt-1 max-w-3xl">
              Launch Instant Live Rooms or scheduled meetings, switch spoken languages live mid-call, answer human &amp;
              technical escalations, and send automated scheduling &amp; report emails.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowScheduleDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0A0A0A] hover:bg-neutral-800 text-white rounded-lg transition-colors whitespace-nowrap"
            >
              <Calendar className="w-3.5 h-3.5 text-[#FF6B1A]" />
              <span>{showScheduleDrawer ? 'Close Scheduler' : 'Schedule & Send Invites'}</span>
            </button>
            <Link
              to="/dashboard/meetings"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap"
            >
              <span>All Meetings</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
            <button
              type="button"
              onClick={() => void runDiagnostics()}
              disabled={probingDiag}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probingDiag ? 'animate-spin' : ''}`} />
              <span>Re-check Runtime</span>
            </button>
          </div>
        </div>

        {/* Inline Meeting Scheduler & Auto-Email Drawer */}
        {showScheduleDrawer && (
          <form
            onSubmit={handleScheduleFromConsole}
            className="p-5 bg-[#FAFAFA] border border-neutral-200 rounded-xl space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-bold text-[#0A0A0A]">
                  Schedule Meeting Directly from Live Console &amp; Email Attendees
                </h3>
              </div>
              <div className="inline-flex items-center p-0.5 bg-white border border-neutral-200 rounded-lg text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setSchedMode('instant_room')}
                  className={`px-2.5 py-1 rounded-md ${
                    schedMode === 'instant_room' ? 'bg-[#0A0A0A] text-white' : 'text-neutral-600'
                  }`}
                >
                  Instant Room
                </button>
                <button
                  type="button"
                  onClick={() => setSchedMode('google_meet')}
                  className={`px-2.5 py-1 rounded-md ${
                    schedMode === 'google_meet' ? 'bg-[#0A0A0A] text-white' : 'text-neutral-600'
                  }`}
                >
                  Google Meet
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                value={schedTitle}
                onChange={(e) => setSchedTitle(e.target.value)}
                placeholder="Meeting Name *"
                className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
              <input
                type="text"
                value={schedCompany}
                onChange={(e) => setSchedCompany(e.target.value)}
                placeholder="Prospect / Company Name *"
                className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
              <input
                type="text"
                value={schedContactName}
                onChange={(e) => setSchedContactName(e.target.value)}
                placeholder="Contact Name (Optional)"
                className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                value={schedEmails}
                onChange={(e) => setSchedEmails(e.target.value)}
                placeholder="Attendee emails (comma-separated)"
                className="md:col-span-2 px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
              <input
                type="date"
                value={schedDate}
                onChange={(e) => setSchedDate(e.target.value)}
                className="px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
              <input
                type="time"
                value={schedTime}
                onChange={(e) => setSchedTime(e.target.value)}
                className="px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
            </div>

            {schedMode === 'google_meet' && (
              <input
                type="url"
                value={schedMeetLink}
                onChange={(e) => setSchedMeetLink(e.target.value)}
                placeholder="https://meet.google.com/abc-defg-hij"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
            )}

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={schedPurpose}
                onChange={(e) => setSchedPurpose(e.target.value)}
                placeholder="Agenda / Meeting Purpose"
                className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
              <button
                type="submit"
                disabled={schedSubmitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg disabled:opacity-50"
              >
                {schedSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Create Meeting &amp; Email Invites</span>
              </button>
            </div>
          </form>
        )}

        {/* Scheduled Meetings Queue (Synced with /dashboard/meetings) */}
        {scheduledMeetingsQueue.length > 0 && (
          <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-mono uppercase tracking-wider font-semibold text-neutral-600">
                Scheduled Meetings Queue ({scheduledMeetingsQueue.length})
              </p>
              <span className="text-[11px] text-neutral-500">
                Launch any scheduled meeting straight into this console
              </span>
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {scheduledMeetingsQueue.slice(0, 6).map((mtg) => (
                <div
                  key={mtg.id}
                  className={`min-w-[240px] max-w-[290px] p-3 rounded-lg border bg-white flex items-center justify-between gap-2.5 shrink-0 ${
                    activeMeetingId === mtg.id ? 'border-[#FF6B1A]' : 'border-neutral-200'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0A0A0A] truncate">{mtg.title}</p>
                    <p className="text-[11px] text-neutral-500 truncate">
                      {mtg.company} · {mtg.language || 'English (US)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={sessionActive || launchingScheduledId === mtg.id}
                    onClick={() => void handleLaunchScheduledMeeting(mtg.id)}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#0A0A0A] hover:bg-neutral-800 text-white rounded-md whitespace-nowrap disabled:opacity-45 shrink-0"
                  >
                    {launchingScheduledId === mtg.id ? 'Launching...' : 'Launch'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Active Incoming Human Call Alert + Technical Specialist AI Indicator */}
        {(activeRingingRequests.length > 0 || specialistAgent?.active) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {activeRingingRequests.map((req) => (
              <div
                key={req.id}
                className="p-4 bg-[#FFF4ED] border-2 border-[#FF6B1A] rounded-xl flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <PhoneIncoming className="w-5 h-5 text-[#FF6B1A] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0A0A0A]">
                      Ringing Panel Center · {req.requestedBy} requested a human
                    </p>
                    <p className="text-xs text-neutral-700 truncate">{req.topicSummary}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    to={`/meet/${encodeURIComponent(req.roomCode)}?role=human_agent&name=${encodeURIComponent(
                      state.settings.fullName || 'Solutions Engineer'
                    )}`}
                    onClick={() =>
                      void resolveHumanJoinRequest(
                        req.id,
                        'Accepted',
                        state.settings.fullName || 'Solutions Engineer'
                      )
                    }
                    className="px-3 py-1.5 text-xs font-semibold bg-[#FF6B1A] hover:bg-[#E55A0F] text-white rounded-lg"
                  >
                    Accept &amp; Join Call
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      void resolveHumanJoinRequest(
                        req.id,
                        'Declined',
                        state.settings.fullName || 'Console Operator'
                      )
                    }
                    className="px-2.5 py-1.5 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] rounded-lg"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}

            {specialistAgent?.active && (
              <div className="p-4 bg-[#FAFAFA] border border-[#0A0A0A] rounded-xl flex items-center gap-3">
                <Cpu className="w-5 h-5 text-[#FF6B1A] shrink-0" />
                <div>
                  <p className="text-xs font-bold text-[#0A0A0A]">
                    {specialistAgent.agentName} Entered Call
                  </p>
                  <p className="text-xs text-neutral-600">
                    Handling technical topic: {specialistAgent.triggeredTopic || specialistAgent.specialty}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Real Pre-Flight Execution Engine Selector (Honest Capability Reporting — Never Faked) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <button
            type="button"
            disabled={sessionActive}
            onClick={() => setEngine('instant_room')}
            className={`text-left p-4 rounded-xl border transition-colors disabled:opacity-70 ${
              engine === 'instant_room'
                ? 'border-[#FF6B1A] bg-[#FAFAFA]'
                : 'border-neutral-200 bg-white hover:border-neutral-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-bold text-[#0A0A0A]">
                1. Instant MetaMate Live Room (Real AI Attendee — Works Right Here)
              </span>
              <span
                className={`text-[11px] font-mono font-semibold shrink-0 ${
                  cloudDiag?.geminiApiConfigured ? 'text-green-700' : 'text-red-700'
                }`}
              >
                {cloudDiag?.geminiApiConfigured ? 'RECOMMENDED' : 'API KEY REQUIRED'}
              </span>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Creates a real shareable WebRTC meeting room (<code className="font-mono">/meet/mm-...</code>) with{' '}
              <strong>zero Google anti-bot blocks</strong>. Admit MetaMate AI from the waiting room, talk naturally
              with live Gemini voice, share your screen, and auto-generate SQLite reports.
            </p>
          </button>

          <button
            type="button"
            disabled={sessionActive}
            onClick={() => setEngine('browser_bridge')}
            className={`text-left p-4 rounded-xl border transition-colors disabled:opacity-70 ${
              engine === 'browser_bridge'
                ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                : 'border-neutral-200 bg-white hover:border-neutral-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-bold text-[#0A0A0A]">
                2. Google Meet — Browser Media Bridge (Your Own Chrome Tab)
              </span>
              <span
                className={`text-[11px] font-mono font-semibold shrink-0 ${
                  cloudDiag?.geminiApiConfigured ? 'text-green-700' : 'text-red-700'
                }`}
              >
                {cloudDiag?.geminiApiConfigured ? 'READY' : 'API KEY REQUIRED'}
              </span>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Open real <code className="font-mono">meet.google.com</code> in your normal signed-in Chrome browser (no
              Playwright block), then stream tab audio + shared screen directly into server-side{' '}
              <code className="font-mono">gemini-4-live</code>.
            </p>
          </button>

          <button
            type="button"
            disabled={sessionActive}
            onClick={() => setEngine('local_playwright')}
            className={`text-left p-4 rounded-xl border transition-colors disabled:opacity-70 ${
              engine === 'local_playwright'
                ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                : 'border-neutral-200 bg-white hover:border-neutral-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-bold text-[#0A0A0A]">
                3. Google Meet — Local Windows Real Chrome (CDP Attach)
              </span>
              <span
                className={`text-[11px] font-mono font-semibold shrink-0 ${
                  localDiag?.playwrightDesktopAvailable ? 'text-green-700' : 'text-neutral-500'
                }`}
              >
                {localDiag?.playwrightDesktopAvailable ? 'ONLINE' : 'LOCAL RUNNER'}
              </span>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              {localDiag
                ? `${localDiag.playwrightReason} ${localDiag.audioReason || ''}`
                : 'Attaches via CHROME_CDP_URL=http://127.0.0.1:9222 to your genuine signed-in Google Chrome on Windows — avoids Google’s Playwright login block.'}
            </p>
          </button>

          <button
            type="button"
            disabled={sessionActive}
            onClick={() => setEngine('server_playwright')}
            className={`text-left p-4 rounded-xl border transition-colors disabled:opacity-70 ${
              engine === 'server_playwright'
                ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                : 'border-neutral-200 bg-white hover:border-neutral-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-bold text-[#0A0A0A]">
                4. Google Meet — Cloud Playwright Chromium (Interactive)
              </span>
              <span
                className={`text-[11px] font-mono font-semibold shrink-0 ${
                  cloudDiag?.serverPlaywrightBotAvailable && cloudDiag?.geminiApiConfigured
                    ? 'text-amber-700'
                    : 'text-red-700'
                }`}
              >
                {cloudDiag?.serverPlaywrightBotAvailable ? 'GOOGLE BLOCKS CLOUD HEADLESS' : 'UNAVAILABLE'}
              </span>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Server-side headless Chromium with remote click/type control. Note: Google Meet currently blocks anonymous
              headless joins and Playwright sign-in from cloud data-center IPs — use Option 1, 2, or 3 instead.
            </p>
          </button>
        </div>

        {/* Module 1: Live Meeting Connection Configuration Form */}
        <div className="pt-4 border-t border-neutral-200 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
            <div className="xl:col-span-2">
              {engine === 'instant_room' ? (
                <div>
                  <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                    Instant Meeting Room Link (Auto-Generated)
                  </label>
                  <div className="w-full px-3 py-2 text-xs font-mono bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] flex items-center justify-between gap-2">
                    <span className="truncate">
                      {instantShareUrl ||
                        (instantRoomPath
                          ? `${window.location.origin.replace('://ais-dev-', '://ais-pre-')}${instantRoomPath}`
                          : `${window.location.origin.replace('://ais-dev-', '://ais-pre-')}/meet/mm-xxxx-xxxx (generated on Start)`)}
                    </span>
                    <Video className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                  </div>
                  <p className="text-[11px] mt-1 text-neutral-500">
                    Shareable multi-participant WebRTC room with MetaMate AI attending live.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                    Google Meet URL *
                  </label>
                  <input
                    type="url"
                    value={meetUrl}
                    onChange={(e) => setMeetUrl(e.target.value)}
                    disabled={sessionActive}
                    placeholder="https://meet.google.com/abc-defg-hij"
                    className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A] disabled:opacity-60"
                  />
                  {meetUrl.trim().length > 0 && (
                    <p className={`text-[11px] mt-1 font-medium ${isUrlValid ? 'text-green-700' : 'text-red-600'}`}>
                      {isUrlValid
                        ? 'Valid meet.google.com link verified.'
                        : 'Must match https://meet.google.com/xxx-xxxx-xxx format.'}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                Meeting Name
              </label>
              <input
                type="text"
                value={meetingName}
                onChange={(e) => setMeetingName(e.target.value)}
                disabled={sessionActive}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                Company / Product Knowledge
              </label>
              <select
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                disabled={sessionActive}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] disabled:opacity-60"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.chunkCount} chunks)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                Agent Role
              </label>
              <select
                value={agentRole}
                onChange={(e) => setAgentRole(e.target.value as AgentRole)}
                disabled={sessionActive}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] disabled:opacity-60"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                Gemini Live Voice
              </label>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                disabled={sessionActive}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] disabled:opacity-60"
              >
                {voiceOptions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3 h-3 text-[#FF6B1A]" />
                  <span>Spoken Language {sessionActive ? '(Live Switch)' : ''}</span>
                </span>
              </label>
              <select
                value={language}
                onChange={(e) => handleLanguageChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A]"
              >
                {SPEECH_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            {engine === 'instant_room' && (
              <div className="md:col-span-2">
                <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                  Invite Participant Emails (Optional · Auto-Sent with Room Link)
                </label>
                <input
                  type="text"
                  value={inviteEmails}
                  onChange={(e) => setInviteEmails(e.target.value)}
                  disabled={sessionActive}
                  placeholder="client@company.com, lead@partner.io"
                  className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] disabled:opacity-60"
                />
              </div>
            )}

            {engine === 'local_playwright' && (
              <>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                    Local FastAPI Engine URL
                  </label>
                  <input
                    type="url"
                    value={localBackendUrl}
                    onChange={(e) => setLocalBackendUrl(e.target.value)}
                    disabled={sessionActive}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                    Meeting Audio Input (e.g. CABLE Output)
                  </label>
                  <select
                    value={selectedInputDeviceId}
                    onChange={(e) => setSelectedInputDeviceId(e.target.value)}
                    disabled={sessionActive || !localDiag?.inputDevices?.length}
                    className="w-full px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A]"
                  >
                    <option value="">Default System Input</option>
                    {(localDiag?.inputDevices || []).map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        [{d.id}] {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
                    Voice Output to Meet (e.g. CABLE Input)
                  </label>
                  <select
                    value={selectedOutputDeviceId}
                    onChange={(e) => setSelectedOutputDeviceId(e.target.value)}
                    disabled={sessionActive || !localDiag?.outputDevices?.length}
                    className="w-full px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A]"
                  >
                    <option value="">Default System Output</option>
                    {(localDiag?.outputDevices || []).map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        [{d.id}] {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div className="flex flex-wrap items-center gap-2 xl:col-span-3">
              {!sessionActive ? (
                <button
                  type="button"
                  onClick={() => void handleStartMeeting()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Radio className="w-4 h-4" />
                  <span>Start Meeting</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStopAgentImmediate()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="w-4 h-4" />
                  <span>Stop Agent &amp; End Meeting</span>
                </button>
              )}

              {isUrlValid && engine === 'browser_bridge' && (
                <a
                  href={meetUrl.trim()}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Open Google Meet Tab</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              {sessionActive && (
                <button
                  type="button"
                  onClick={() => void sendControl('send_intro')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  <span>Speak AI Disclosure Intro</span>
                </button>
              )}
            </div>
          </div>

          {lastError && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{lastError}</span>
            </div>
          )}
        </div>
      </div>

      {/* Module 6: Real-Time Telemetry Bar & Operator Controls */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-mono uppercase text-neutral-500">Meeting Connection</p>
          <p className="text-sm font-bold text-[#0A0A0A] mt-1 truncate" title={connectionStatus}>
            {connectionStatus}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-mono uppercase text-neutral-500">Gemini Live API</p>
          <p
            className={`text-sm font-bold mt-1 ${
              geminiStatus === 'Connected'
                ? 'text-green-700'
                : geminiStatus === 'Error'
                  ? 'text-red-700'
                  : 'text-[#0A0A0A]'
            }`}
          >
            {geminiStatus}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-mono uppercase text-neutral-500">AI Voice State</p>
          <p className="text-sm font-bold text-[#0A0A0A] mt-1">
            {humanTakeover ? 'Human Takeover' : paused ? 'Paused' : muted ? 'Muted' : aiState}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-mono uppercase text-neutral-500">Audio Input Level</p>
          <div className="mt-2 h-2 w-full bg-neutral-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#FF6B1A] transition-[width] duration-75"
              style={{ width: `${Math.min(100, Math.round(audioRms * 350))}%` }}
            />
          </div>
          <p className="text-[11px] text-neutral-500 mt-1 truncate" title={audioStatus}>
            {audioStatus}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-mono uppercase text-neutral-500">Gemini Latency</p>
          <p className="text-sm font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {latencyMs !== null ? `${latencyMs} ms` : '—'}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-[11px] font-mono uppercase text-neutral-500">Active Demo Product</p>
          <p className="text-sm font-bold text-[#0A0A0A] mt-1 truncate">
            {currentDemoModule !== 'None' ? currentDemoModule : selectedCompany?.name || 'None'}
          </p>
        </div>
      </div>

      {/* Live Operator Controls Strip */}
      <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!sessionActive}
            onClick={() => void sendControl(muted ? 'unmute' : 'mute')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap disabled:opacity-45 ${
              muted
                ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                : 'bg-white text-[#0A0A0A] border-neutral-300 hover:bg-neutral-50'
            }`}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-[#FF6B1A]" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{muted ? 'Unmute Agent' : 'Mute Agent'}</span>
          </button>

          {paused ? (
            <button
              type="button"
              disabled={!sessionActive}
              onClick={() => void sendControl('resume')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#0A0A0A] text-white rounded-lg hover:bg-neutral-800 whitespace-nowrap disabled:opacity-45"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Resume Agent</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!sessionActive}
              onClick={() => void sendControl('pause')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] hover:bg-neutral-50 rounded-lg whitespace-nowrap disabled:opacity-45"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause Agent</span>
            </button>
          )}

          <button
            type="button"
            disabled={!sessionActive}
            onClick={() => void sendControl(humanTakeover ? 'release_takeover' : 'human_takeover')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 ${
              humanTakeover
                ? 'bg-[#FF6B1A] text-white hover:bg-[#E55A0F]'
                : 'border border-neutral-300 bg-white text-[#0A0A0A] hover:bg-neutral-50'
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>{humanTakeover ? 'Release Takeover' : 'Human Takeover'}</span>
          </button>

          <button
            type="button"
            disabled={!sessionActive || browserStopped}
            onClick={() => void sendControl('stop_browser')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] hover:bg-neutral-50 rounded-lg whitespace-nowrap disabled:opacity-45"
          >
            <Square className="w-3.5 h-3.5" />
            <span>{browserStopped ? 'Browser Stopped' : 'Stop Browser'}</span>
          </button>

          <button
            type="button"
            disabled={!sessionActive}
            onClick={() => void sendControl('end_meeting')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-red-600 text-white hover:bg-red-700 rounded-lg whitespace-nowrap disabled:opacity-45"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>End Meeting &amp; Generate Report</span>
          </button>
        </div>

        {/* Local Audio Monitor Toggle for Instant Room & Cloud Playwright Modes */}
        {(engine === 'instant_room' || engine === 'server_playwright') && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !monitorAudioLocally;
                setMonitorAudioLocally(next);
                if (sessionActive) {
                  void sendControl('set_monitor_audio', { enabled: next });
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                monitorAudioLocally
                  ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                  : 'bg-white text-[#0A0A0A] border-neutral-300 hover:bg-neutral-50'
              }`}
            >
              {monitorAudioLocally ? <Volume2 className="w-3.5 h-3.5 text-[#FF6B1A]" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>
                {monitorAudioLocally
                  ? 'Console Monitor Audio: ON'
                  : 'Console Monitor Audio: OFF (Speaks in Room)'}
              </span>
            </button>
          </div>
        )}

        {/* Browser Media Bridge Hardware Capture Buttons */}
        {engine === 'browser_bridge' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!sessionActive}
              onClick={() => void handleEnableMicrophone()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 ${
                micActive
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-[#FF6B1A] text-white hover:bg-[#E55A0F]'
              }`}
            >
              {micActive ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span>{micActive ? 'Disconnect Mic' : 'Stream Live Mic (16kHz)'}</span>
            </button>

            <button
              type="button"
              disabled={!sessionActive}
              onClick={() => void handleAttachMeetTabCapture()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 ${
                screenCaptureActive
                  ? 'bg-[#0A0A0A] text-white hover:bg-neutral-800'
                  : 'border border-neutral-300 bg-white text-[#0A0A0A] hover:border-[#0A0A0A]'
              }`}
            >
              {screenCaptureActive ? <MonitorOff className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
              <span>{screenCaptureActive ? 'Stop Meet Tab Capture' : 'Capture Meet Tab Audio & Screen'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Active Instant MetaMate Live Meeting Room Banner */}
      {engine === 'instant_room' && instantRoomPath && (
        <div className="bg-white border-2 border-[#0A0A0A] rounded-xl p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Video className="w-4 h-4 text-[#FF6B1A]" />
                <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#FF6B1A]">
                  Instant Live Meeting Room · {instantRoomCode}
                </span>
              </div>
              <h3 className="text-base font-bold text-[#0A0A0A]">
                Room is Live — Join &amp; Talk with MetaMate AI in Real Time
              </h3>
              <p className="text-xs text-neutral-600">
                Open the live meeting room in a new tab (or share the link with a prospect), join with your microphone
                and camera, then click <strong>Admit MetaMate</strong> so MetaMate joins as a speaking AI attendee.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                to={instantRoomPath}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors whitespace-nowrap"
              >
                <Video className="w-4 h-4" />
                <span>Join &amp; Open Live Room</span>
              </Link>

              <a
                href={instantShareUrl || instantRoomPath}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap"
                title="Open shareable external guest URL in a new tab"
              >
                <span>Open Share Link</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <button
                type="button"
                onClick={() => {
                  const fullUrl =
                    instantShareUrl ||
                    `${window.location.origin.replace('://ais-dev-', '://ais-pre-')}${instantRoomPath}`;
                  void navigator.clipboard.writeText(fullUrl);
                  setCopiedRoomLink(true);
                  notify('Shareable live meeting room link copied to clipboard.', 'success');
                  window.setTimeout(() => setCopiedRoomLink(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#0A0A0A] bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg transition-colors whitespace-nowrap"
              >
                {copiedRoomLink ? <Check className="w-3.5 h-3.5 text-green-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedRoomLink ? 'Invite Link Copied' : 'Copy Invite Link'}</span>
              </button>

              {sessionActive && instantAiAdmission === 'Waiting Room' && (
                <button
                  type="button"
                  onClick={() => void sendControl('admit_ai')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  <span>Admit MetaMate Now</span>
                </button>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-mono text-neutral-700">
                <Users className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>
                  Human Participants: <strong className="text-[#0A0A0A]">{instantParticipantCount}</strong>
                </span>
              </span>
              <span className="font-mono text-neutral-700">
                MetaMate AI Status:{' '}
                <strong
                  className={
                    instantAiAdmission === 'Connected'
                      ? 'text-green-700'
                      : instantAiAdmission === 'Waiting Room'
                        ? 'text-[#FF6B1A]'
                        : 'text-[#0A0A0A]'
                  }
                >
                  {instantAiAdmission}
                </strong>
              </span>
            </div>
            <span className="font-mono text-[11px] text-neutral-500 truncate">
              {instantShareUrl || `${window.location.origin.replace('://ais-dev-', '://ais-pre-')}${instantRoomPath}`}
            </span>
          </div>
        </div>
      )}

      {/* Local Windows Real Chrome CDP Quick Setup Guide */}
      {engine === 'local_playwright' && !localDiag?.playwrightDesktopAvailable && (
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#FF6B1A]" />
            <h3 className="text-sm font-bold text-[#0A0A0A]">
              How to Join Real Google Meet via Your Own Signed-In Chrome on Windows (No Playwright Login Block)
            </h3>
          </div>
          <p className="text-xs text-neutral-600 leading-relaxed">
            Google blocks automated Playwright browsers from signing into Google accounts. Instead, start your genuine
            installed Google Chrome with remote debugging enabled, sign into Google normally once, and let MetaMate&apos;s
            local FastAPI runner attach to it over CDP:
          </p>
          <div className="bg-[#FAFAFA] border border-neutral-200 rounded-lg p-3 font-mono text-[11px] text-[#0A0A0A] space-y-1.5 overflow-x-auto">
            <div>1. &quot;C:\Program Files\Google\Chrome\Application\chrome.exe&quot; --remote-debugging-port=9222 --user-data-dir=&quot;C:\MetaMateChrome&quot;</div>
            <div>2. Sign into your Google account normally inside that Chrome window</div>
            <div>3. set CHROME_CDP_URL=http://127.0.0.1:9222 &amp;&amp; uvicorn backend.app.main:app --host 127.0.0.1 --port 8000</div>
          </div>
        </div>
      )}

      {/* Live Playwright Chromium Browser Viewport (Interactive Remote Control) */}
      {engine === 'server_playwright' && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          {/* Top Header */}
          <div className="px-5 py-3.5 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Monitor className="w-4 h-4 text-[#FF6B1A] shrink-0" />
              <h3 className="text-sm font-semibold text-[#0A0A0A] whitespace-nowrap">
                Live Google Meet Browser View (Interactive Playwright Chromium)
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!sessionActive && !loginBrowserActive && (
                <button
                  type="button"
                  onClick={handleOpenBotSignIn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#FF6B1A] hover:bg-[#E55A0F] text-white transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{botProfileSaved ? 'Manage Bot Google Login' : 'Sign In Bot Account (Once)'}</span>
                </button>
              )}
              {loginBrowserActive && (
                <button
                  type="button"
                  onClick={handleSaveCloseBotSignIn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-green-700 hover:bg-green-800 text-white transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Done Signing In (Save Session)</span>
                </button>
              )}
              {botProfileSaved && !sessionActive && !loginBrowserActive && (
                <button
                  type="button"
                  onClick={handleResetBotProfile}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 whitespace-nowrap"
                >
                  Clear Profile
                </button>
              )}
              <button
                type="button"
                onClick={() => setBrowserInteractive((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  browserInteractive
                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                    : 'bg-white text-[#0A0A0A] border-neutral-300 hover:bg-neutral-50'
                }`}
              >
                <MousePointerClick className={`w-3.5 h-3.5 ${browserInteractive ? 'text-[#FF6B1A]' : ''}`} />
                <span>{browserInteractive ? 'Interactive Control: ON' : 'Interactive Control: OFF'}</span>
              </button>
              <span className="text-xs font-mono font-semibold text-[#0A0A0A] px-2.5 py-1 bg-[#FAFAFA] border border-neutral-200 rounded-md">
                {connectionStatus}
              </span>
            </div>
          </div>

          {/* Browser Navigation & Quick Action Toolbar */}
          <div className="px-4 py-2.5 bg-[#FAFAFA] border-b border-neutral-200 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canControlBrowser || !browserFrame}
              onClick={() => sendBrowserAction({ action: 'back' })}
              title="Back"
              className="inline-flex items-center justify-center p-2 text-xs border border-neutral-300 bg-white hover:bg-neutral-100 text-[#0A0A0A] rounded-lg disabled:opacity-45"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canControlBrowser || !browserFrame}
              onClick={() => sendBrowserAction({ action: 'reload' })}
              title="Reload page"
              className="inline-flex items-center justify-center p-2 text-xs border border-neutral-300 bg-white hover:bg-neutral-100 text-[#0A0A0A] rounded-lg disabled:opacity-45"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!browserUrlInput.trim()) return;
                sendBrowserAction({ action: 'navigate', url: browserUrlInput.trim() });
              }}
              className="flex-1 min-w-[220px] flex items-center gap-1.5"
            >
              <input
                type="url"
                value={browserUrlInput || browserPageUrl}
                onChange={(e) => setBrowserUrlInput(e.target.value)}
                disabled={!canControlBrowser}
                placeholder="https://meet.google.com/... or https://demo-app.example.com"
                className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A] disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!canControlBrowser || !(browserUrlInput || browserPageUrl).trim()}
                className="px-3 py-1.5 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg whitespace-nowrap disabled:opacity-45"
              >
                Go
              </button>
            </form>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!canControlBrowser || !browserFrame}
                onClick={() => sendBrowserAction({ action: 'key', key: 'Enter' })}
                className="px-2.5 py-1.5 text-[11px] font-mono font-semibold border border-neutral-300 bg-white hover:bg-neutral-100 text-[#0A0A0A] rounded-lg disabled:opacity-45"
              >
                Enter
              </button>
              <button
                type="button"
                disabled={!canControlBrowser || !browserFrame}
                onClick={() => sendBrowserAction({ action: 'key', key: 'Tab' })}
                className="px-2.5 py-1.5 text-[11px] font-mono font-semibold border border-neutral-300 bg-white hover:bg-neutral-100 text-[#0A0A0A] rounded-lg disabled:opacity-45"
              >
                Tab
              </button>
              <button
                type="button"
                disabled={!canControlBrowser || !browserFrame}
                onClick={() => sendBrowserAction({ action: 'key', key: 'Backspace' })}
                className="px-2.5 py-1.5 text-[11px] font-mono font-semibold border border-neutral-300 bg-white hover:bg-neutral-100 text-[#0A0A0A] rounded-lg disabled:opacity-45"
              >
                Bksp
              </button>
              <button
                type="button"
                disabled={!canControlBrowser || !browserFrame}
                onClick={() => sendBrowserAction({ action: 'key', key: 'Escape' })}
                className="px-2.5 py-1.5 text-[11px] font-mono font-semibold border border-neutral-300 bg-white hover:bg-neutral-100 text-[#0A0A0A] rounded-lg disabled:opacity-45"
              >
                Esc
              </button>
            </div>
          </div>

          <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-8 space-y-2.5">
              {/* Clickable + Scrollable + Keyboard-Focusable 16:9 Viewport (1280x720) */}
              <div
                tabIndex={0}
                onClick={handleViewportClick}
                onWheel={handleViewportWheel}
                onKeyDown={handleViewportKeyDown}
                className={`relative aspect-video bg-[#FAFAFA] border rounded-lg overflow-hidden flex items-center justify-center select-none outline-none focus:ring-2 focus:ring-[#FF6B1A] ${
                  canControlBrowser && browserInteractive && browserFrame
                    ? 'border-[#0A0A0A] cursor-crosshair'
                    : 'border-neutral-200'
                }`}
              >
                {browserFrame ? (
                  <>
                    <img
                      src={browserFrame}
                      alt="Live Playwright Chromium Google Meet viewport"
                      draggable={false}
                      className="w-full h-full object-fill pointer-events-none"
                    />
                    {clickMarker && (
                      <span
                        className="pointer-events-none absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-[#FF6B1A] bg-[#FF6B1A]/25 animate-ping"
                        style={{ left: `${clickMarker.xPct}%`, top: `${clickMarker.yPct}%` }}
                      />
                    )}
                  </>
                ) : (
                  <div className="text-center px-6 py-8">
                    <Monitor className="w-7 h-7 text-neutral-400 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-[#0A0A0A]">Playwright Chromium Idle</p>
                    <p className="text-xs text-neutral-500 mt-1 max-w-md mx-auto">
                      Click <strong>Sign In Bot Account (Once)</strong> to authenticate the persistent bot browser with
                      a Google account (prevents Google Meet&apos;s anonymous guest block), then click{' '}
                      <strong>Start Meeting</strong>.
                    </p>
                  </div>
                )}
              </div>

              {/* Direct Text Input Bar for Typing into Focused Browser Fields */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!browserTypeInput) return;
                  sendBrowserAction({ action: 'type', text: browserTypeInput, pressEnter: true });
                  setBrowserTypeInput('');
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <div className="flex-1 min-w-[200px] relative">
                  <Keyboard className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={browserTypeInput}
                    onChange={(e) => setBrowserTypeInput(e.target.value)}
                    disabled={!canControlBrowser || !browserFrame}
                    placeholder="Click a field in the browser above, then type here (or type directly while viewport is focused)..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A] disabled:opacity-50"
                  />
                </div>
                <button
                  type="button"
                  disabled={!canControlBrowser || !browserFrame || !browserTypeInput}
                  onClick={() => {
                    sendBrowserAction({ action: 'type', text: browserTypeInput, pressEnter: false });
                    setBrowserTypeInput('');
                  }}
                  className="px-3 py-2 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg whitespace-nowrap disabled:opacity-45"
                >
                  Type Text
                </button>
                <button
                  type="submit"
                  disabled={!canControlBrowser || !browserFrame || !browserTypeInput}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg whitespace-nowrap disabled:opacity-45"
                >
                  <span>Type + Enter</span>
                  <CornerDownLeft className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>

            <div className="lg:col-span-4 space-y-3 text-xs">
              <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-1.5">
                <p className="font-mono text-[10px] uppercase text-neutral-500">Live Bot Status</p>
                <p className="font-semibold text-[#0A0A0A]">{connectionStatus}</p>
                <p className="text-neutral-600 leading-relaxed">
                  {meetDetail ||
                    'Ready to launch Chromium and join your Google Meet room as an identifiable AI attendee.'}
                </p>
              </div>

              <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-1.5">
                <p className="font-mono text-[10px] uppercase text-neutral-500">Interactive Control Guide</p>
                <p className="text-neutral-600 leading-relaxed">
                  <strong>Click</strong> anywhere on the browser screen to click buttons or focus fields,{' '}
                  <strong>scroll</strong> with your mouse wheel, or use the <strong>Type</strong> bar and address bar to
                  steer the live browser directly (e.g. click Google Meet buttons, open chat, or navigate a demo app).
                </p>
              </div>

              <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-1.5">
                <p className="font-mono text-[10px] uppercase text-neutral-500">Google Meet Host Access Tip</p>
                <p className="text-neutral-600 leading-relaxed">
                  MetaMate automatically clicks <strong>Continue as guest</strong>, fills its AI name, and clicks{' '}
                  <strong>Ask to join</strong>. When it knocks, click <strong>Admit</strong> inside your Google Meet
                  window and MetaMate will introduce itself and speak live.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live 3D Female AI Presenter Video Stage (Active Whenever Agent Attends a Meeting) */}
      {sessionActive && (
        <div className="bg-white border border-neutral-200 rounded-xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-5">
            <FemalePresenter3D
              displayName={`MetaMate AI (${agentRole})`}
              voiceName={voiceName}
              statusLabel={
                humanTakeover
                  ? 'Human Takeover Active'
                  : paused
                    ? 'Paused by Operator'
                    : muted
                      ? 'Muted'
                      : aiState === 'Speaking'
                        ? 'Speaking Live in Call'
                        : connectionStatus
              }
              admitted={
                engine === 'instant_room'
                  ? instantAiAdmission === 'Connected'
                  : connectionStatus === 'Connected' || connectionStatus === 'In Meeting'
              }
              isSpeaking={aiState === 'Speaking'}
              isListening={aiState === 'Listening'}
              isPresentingDemo={Boolean(consoleDemoStage?.active)}
              isMuted={muted}
              isPaused={paused || humanTakeover}
              getAnalyser={() => outputAnalyserRef.current}
              initialPreset="portrait"
              initialTheme="executive"
            />
          </div>
          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-mono uppercase tracking-wider text-[#FF6B1A] font-semibold">
                Live 3D Video Presenter Active
              </p>
              <span className="text-xs font-mono text-neutral-500">
                Real-Time Lip-Sync · {voiceName} Voice
              </span>
            </div>
            <h3 className="text-base font-bold text-[#0A0A0A]">
              MetaMate AI ({agentRole}) is presenting live on camera
            </h3>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Your 3D female presenter animates in real time directly from Gemini Live speech audio—blinking naturally,
              articulating lips to every syllable, nodding while listening, and gesturing during live product demos.
              Switch between Portrait, Desk, and interactive 3D Orbit views directly on her video tile.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-neutral-600">
              <span>Status: <strong className="text-[#0A0A0A]">{humanTakeover ? 'Human Takeover' : paused ? 'Paused' : muted ? 'Muted' : aiState}</strong></span>
              <span aria-hidden="true">·</span>
              <span>Connection: <strong className="text-[#0A0A0A]">{connectionStatus}</strong></span>
              {engine === 'server_playwright' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Google Meet Virtual Camera: <strong className="text-[#0A0A0A]">Streaming Live</strong></span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main 12-Column Live Console Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 7 Columns: Live Interactive Demo Stage + Live Transcript + Detected Questions */}
        <div className="xl:col-span-7 space-y-6">
          {consoleCrawlingDomain && (
            <div className="bg-white border-2 border-[#FF6B1A] rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs">
              <Loader2 className="w-4 h-4 text-[#FF6B1A] animate-spin shrink-0" />
              <div>
                <p className="font-bold text-[#0A0A0A]">
                  Learning <span className="font-mono text-[#FF6B1A]">{consoleCrawlingDomain}</span> live...
                </p>
                <p className="text-neutral-600">
                  Extracting verified product facts &amp; pricing so MetaMate can answer immediately.
                </p>
              </div>
            </div>
          )}

          {consoleDemoStage?.active && (
            <div className="bg-white border-2 border-[#0A0A0A] rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-[#0A0A0A] text-white flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">Live In-Meeting Presentation: {consoleDemoStage.title}</p>
                  <p className="text-[11px] text-neutral-300 truncate">{consoleDemoStage.subtitle}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={consoleDemoStage.routePath}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 text-[11px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-white rounded-md"
                  >
                    Open Full Tab
                  </a>
                  <button
                    type="button"
                    onClick={() => setConsoleDemoStage(null)}
                    className="px-2 py-1 text-[11px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded-md"
                  >
                    Close
                  </button>
                </div>
              </div>
              {consoleDemoStage.mode === 'crawled_company_showcase' && consoleDemoStage.companySnapshot ? (
                <div className="p-4 space-y-3 bg-white text-xs max-h-[360px] overflow-y-auto">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm text-[#0A0A0A]">{consoleDemoStage.companySnapshot.name}</p>
                      <p className="font-mono text-[11px] text-[#FF6B1A]">{consoleDemoStage.companySnapshot.websiteUrl}</p>
                    </div>
                    <span className="font-mono text-[10px] uppercase text-neutral-500">
                      {consoleDemoStage.companySnapshot.industry}
                    </span>
                  </div>
                  <p className="text-neutral-700 leading-relaxed">{consoleDemoStage.companySnapshot.overview}</p>
                  {consoleDemoStage.companySnapshot.features.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {consoleDemoStage.companySnapshot.features.slice(0, 4).map((f, idx) => (
                        <div key={idx} className="p-2.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                          <p className="font-semibold text-[#0A0A0A]">{f.name}</p>
                          <p className="text-neutral-600 mt-0.5">{f.description}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="h-[400px] w-full bg-white">
                  <iframe
                    key={consoleDemoStage.routePath}
                    src={consoleDemoStage.routePath}
                    title={consoleDemoStage.title}
                    className="w-full h-full border-0"
                  />
                </div>
              )}
            </div>
          )}

          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Real-Time Meeting Transcript</h3>
              </div>
              <span className="text-xs font-mono text-neutral-500 tabular-nums">
                {transcripts.length} turns recorded
              </span>
            </div>

            <div className="p-5 space-y-3 max-h-[380px] overflow-y-auto bg-[#FAFAFA]">
              {transcripts.length === 0 && !interimProspect && !interimAgent ? (
                <div className="py-10 text-center text-xs text-neutral-500">
                  No real transcript events yet. Start a meeting and speak through your microphone or Google Meet audio
                  bridge to observe live transcription and Gemini Live spoken responses.
                </div>
              ) : (
                <>
                  {transcripts.map((t) => (
                    <div
                      key={t.id}
                      className={`p-3.5 rounded-lg border ${
                        t.speakerRole === 'human_rep'
                          ? 'bg-orange-50/50 border-orange-200'
                          : 'bg-white border-neutral-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-[#0A0A0A]">{t.speaker}</span>
                          <span className="font-mono text-[10px] uppercase text-neutral-500">{t.sourceMode}</span>
                          {t.isQuestion && (
                            <span className="font-mono text-[10px] uppercase font-semibold text-[#FF6B1A]">
                              Question
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-neutral-400 tabular-nums">
                          {new Date(t.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-sm text-neutral-800 leading-relaxed">{t.text}</p>
                    </div>
                  ))}

                  {interimProspect && (
                    <div className="p-3 rounded-lg border border-dashed border-neutral-300 bg-white text-xs text-neutral-600">
                      <span className="font-semibold text-[#0A0A0A]">Prospect (live audio): </span>
                      {interimProspect}
                    </div>
                  )}
                  {interimAgent && (
                    <div className="p-3 rounded-lg border border-dashed border-[#FF6B1A] bg-white text-xs text-neutral-700">
                      <span className="font-semibold text-[#FF6B1A]">MetaMate (speaking): </span>
                      {interimAgent}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Direct Live Prompt / Takeover Text Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = textInput.trim();
                if (!clean || !sessionActive) return;
                void sendControl('text_turn', { text: clean });
                setTextInput('');
              }}
              className="p-4 border-t border-neutral-200 bg-white flex gap-2"
            >
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                disabled={!sessionActive}
                placeholder={
                  humanTakeover
                    ? 'Human Takeover active — type your live note to save to transcript...'
                    : 'Ask about ANY domain (e.g. "Tell me about stripe.com") or ask "Show me a live demo of MetaMate"...'
                }
                className="flex-1 px-3.5 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A] disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!sessionActive || !textInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg whitespace-nowrap disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send Live</span>
              </button>
            </form>
          </div>

          {/* Current Context, Detected Questions & RAG Citations */}
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div>
              <p className="text-[11px] font-mono uppercase text-neutral-500">Current Conversation Context</p>
              <p className="text-sm text-[#0A0A0A] font-medium mt-1">{currentContext}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-neutral-200">
              <div>
                <p className="text-[11px] font-mono uppercase text-neutral-500 mb-2">
                  Detected Prospect Questions ({detectedQuestions.length})
                </p>
                {detectedQuestions.length === 0 ? (
                  <p className="text-xs text-neutral-400">No prospect questions detected yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {detectedQuestions.slice(0, 6).map((q) => (
                      <li key={q.id} className="p-2.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs text-neutral-800">
                        <span className="font-semibold text-[#0A0A0A]">{q.speaker}: </span>
                        {q.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <p className="text-[11px] font-mono uppercase text-neutral-500 mb-2">
                  Verified RAG Product Citations ({ragSources.length})
                </p>
                {ragSources.length === 0 ? (
                  <p className="text-xs text-neutral-400">
                    When MetaMate invokes <code className="font-mono">search_product_knowledge</code>, cited sources appear here.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {ragSources.slice(0, 5).map((src, i) => (
                      <div
                        key={`${src.url}-${i}`}
                        className="p-2.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-[#0A0A0A]">{src.title}</span>
                          <span className="text-neutral-500"> · {src.section}</span>
                        </div>
                        <span className="font-mono text-[10px] text-neutral-500 shrink-0 tabular-nums">
                          {Math.round(src.score * 100)}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Columns: Live Screen Understanding + Software Demo Activity + Approvals */}
        <div className="xl:col-span-5 space-y-6">
          {/* Module 3: Live Screen Understanding */}
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Live Screen Understanding</h3>
              </div>
              {screenCaptureActive && (
                <button
                  type="button"
                  onClick={() => void captureAndSendScreenFrame(true)}
                  className="px-2.5 py-1 text-xs font-semibold border border-neutral-300 rounded-md hover:bg-neutral-50"
                >
                  Analyze Now
                </button>
              )}
            </div>

            <div className="p-4 space-y-3">
              {engine === 'browser_bridge' && (
                <div className="aspect-video bg-[#FAFAFA] border border-neutral-200 rounded-lg overflow-hidden flex items-center justify-center">
                  <video
                    ref={screenVideoRef}
                    muted
                    playsInline
                    className={`w-full h-full object-contain ${screenCaptureActive ? 'block' : 'hidden'}`}
                  />
                  {!screenCaptureActive && (
                    <div className="text-center px-5">
                      <Monitor className="w-6 h-6 text-neutral-400 mx-auto mb-1.5" />
                      <p className="text-xs font-medium text-[#0A0A0A]">Shared Screen Stream Inactive</p>
                      <p className="text-[11px] text-neutral-500 mt-1">
                        Click <strong>Capture Meet Tab Audio &amp; Screen</strong> to capture the Google Meet tab with
                        pixel-diff change detection.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-500 tabular-nums">
                <span className="truncate">{screenStatus}</span>
                {engine === 'browser_bridge' && (
                  <span className="shrink-0">
                    Delta: {lastFrameDelta}% · Skipped: {framesSkipped}
                  </span>
                )}
              </div>

              {latestScreen && (
                <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2 text-xs">
                  <p className="font-semibold text-[#0A0A0A]">
                    {latestScreen.activeApplication} — {latestScreen.detectedWorkflow}
                  </p>
                  <p className="text-neutral-700 leading-relaxed">{latestScreen.pageSummary}</p>
                  {latestScreen.visibleElements.length > 0 && (
                    <p className="text-[11px] text-neutral-500">
                      UI Detected: {latestScreen.visibleElements.slice(0, 6).join(' · ')}
                    </p>
                  )}
                  <p className="text-[#0A0A0A] pt-1 border-t border-neutral-200">
                    <strong>Suggested Talking Point:</strong> {latestScreen.suggestedTalkingPoint}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Module 5: Real Software Demonstration & Browser Automation Activity */}
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Browser Automation &amp; Live Demo</h3>
              </div>
              <Link
                to="/dashboard/demo-center"
                className="text-xs font-semibold text-[#FF6B1A] hover:underline whitespace-nowrap"
              >
                Manage Demo Apps ({demoApps.length})
              </Link>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={demoModuleInput}
                onChange={(e) => setDemoModuleInput(e.target.value)}
                disabled={!sessionActive || browserStopped}
                placeholder="Module to demonstrate..."
                className="flex-1 px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
              />
              <button
                type="button"
                disabled={!sessionActive || browserStopped || !demoModuleInput.trim()}
                onClick={() =>
                  void sendControl('trigger_demo', {
                    moduleName: demoModuleInput.trim(),
                    actionLabel: `Live walkthrough of ${demoModuleInput.trim()}`,
                  })
                }
                className="px-3.5 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg whitespace-nowrap disabled:opacity-45"
              >
                Run Safe Demo Step
              </button>
            </div>

            {demoLogs.length === 0 ? (
              <p className="text-xs text-neutral-500">
                When a prospect requests a demonstration or you trigger a module above, verified non-destructive browser
                steps appear here.
              </p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {demoLogs.map((log, i) => (
                  <div
                    key={log.id || i}
                    className="p-2.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0A0A0A]">
                        {log.targetLabel || log.target_label || 'Demo Action'}
                      </span>
                      <span className="font-mono text-[10px] text-green-700 font-semibold">{log.status}</span>
                    </div>
                    <p className="text-[11px] font-mono text-neutral-500 truncate">
                      {log.targetUrl || log.url || ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Human Approval Gate (Consequential Actions / Pricing / Contracts) */}
          {approvals.length > 0 && (
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">
                  Human Approval Gate ({approvals.filter((a) => a.status === 'Pending').length} Pending)
                </h3>
              </div>
              <div className="space-y-2.5">
                {approvals.map((apr) => (
                  <div key={apr.id} className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0A0A0A]">{apr.category}</span>
                      <span className="font-mono text-[10px] uppercase text-[#FF6B1A] font-semibold">
                        {apr.status}
                      </span>
                    </div>
                    <p className="text-neutral-700">{apr.summary}</p>
                    {apr.status === 'Pending' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleResolveApproval(apr.id, 'Approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-[#0A0A0A] text-white rounded-md"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResolveApproval(apr.id, 'Rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] rounded-md"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Module 7: Automatically Generated Post-Meeting Report */}
      {(isGeneratingReport || finalReport) && (
        <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-[#FF6B1A]" />
              <div>
                <h3 className="text-base font-bold text-[#0A0A0A]">Post-Meeting AI Sales &amp; Demo Report</h3>
                <p className="text-xs text-neutral-500">
                  Saved to SQLite · Verified facts separated from recommendations · Zero autonomous deal commitments
                </p>
              </div>
            </div>
            <Link
              to="/dashboard/reports"
              className="text-xs font-semibold text-[#FF6B1A] hover:underline whitespace-nowrap"
            >
              Open Full Reports Archive
            </Link>
          </div>

          {isGeneratingReport ? (
            <p className="text-sm text-neutral-600 py-4">
              Compiling live transcript, objections, buying signals, and follow-up recommendations with Gemini...
            </p>
          ) : (
            finalReport && (
              <div className="space-y-4 text-sm">
                <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                  <p className="text-[11px] font-mono uppercase text-neutral-500 mb-1">Executive Summary</p>
                  <p className="text-neutral-800 leading-relaxed">{finalReport.executiveSummary}</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                    <p className="font-mono uppercase text-[10px] text-neutral-500 mb-2">Prospect Requirements</p>
                    <ul className="space-y-1 text-neutral-700 list-disc pl-4">
                      {(finalReport.prospectRequirements || ['None disclosed']).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                    <p className="font-mono uppercase text-[10px] text-neutral-500 mb-2">Buying Signals &amp; Objections</p>
                    <ul className="space-y-1 text-neutral-700 list-disc pl-4">
                      {[...(finalReport.buyingSignals || []), ...(finalReport.objectionsRaised || [])].slice(0, 6).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                    <p className="font-mono uppercase text-[10px] text-neutral-500 mb-2">Follow-Up Recommendations</p>
                    <ul className="space-y-1 text-neutral-700 list-disc pl-4">
                      {(finalReport.followUpRecommendations || ['Schedule human account executive follow-up']).map(
                        (item, idx) => (
                          <li key={idx}>{item}</li>
                        )
                      )}
                    </ul>
                  </div>
                </div>

                {latestEmailDispatch && (
                  <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <Mail className="w-4 h-4 text-[#FF6B1A]" />
                      <span className="font-semibold text-[#0A0A0A]">
                        Post-Call Email ({latestEmailDispatch.deliveryStatus}):
                      </span>
                      <span className="text-neutral-700 font-mono">
                        {latestEmailDispatch.recipients.join(', ')}
                      </span>
                    </div>
                    <span className="text-neutral-500">
                      {latestEmailDispatch.deliveryStatus === 'Sent'
                        ? 'Delivered via SMTP'
                        : latestEmailDispatch.errorMessage || 'Saved in Workspace Email Outbox'}
                    </span>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}

      {emailDispatches.length > 0 && !sessionActive && !finalReport && (
        <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#FF6B1A]" />
            <span className="font-semibold text-[#0A0A0A]">Latest Automated Email:</span>
            <span className="text-neutral-700 truncate max-w-md">{emailDispatches[0].subject}</span>
            <span className="font-mono text-neutral-500">({emailDispatches[0].deliveryStatus})</span>
          </div>
          <Link to="/dashboard/meetings" className="font-semibold text-[#FF6B1A] hover:underline">
            View Dispatch Log &rarr;
          </Link>
        </div>
      )}

      {/* Module 9: Live End-to-End Real-World Verification Checklist */}
      <div className="bg-white border border-neutral-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-mono uppercase text-[#FF6B1A] font-semibold">
              Module 9 · Real-World Two-Participant Test Verification
            </p>
            <h3 className="text-base font-bold text-[#0A0A0A] mt-0.5">
              Live Execution Milestones (Checked Automatically by Real Runtime Events)
            </h3>
          </div>
          <span className="text-xs font-mono font-semibold text-[#0A0A0A] tabular-nums">
            {completedMilestones} / {E2E_MILESTONES.length} Verified
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {E2E_MILESTONES.map((m) => {
            const done = Boolean(verifiedSteps[m.id]);
            return (
              <div
                key={m.id}
                className={`p-3 rounded-lg border flex items-start gap-2.5 text-xs ${
                  done ? 'bg-[#FAFAFA] border-[#0A0A0A]' : 'bg-white border-neutral-200'
                }`}
              >
                <span
                  className={`font-mono font-bold text-[11px] tabular-nums shrink-0 mt-0.5 ${
                    done ? 'text-[#FF6B1A]' : 'text-neutral-400'
                  }`}
                >
                  {done ? 'OK' : m.step}
                </span>
                <span className={done ? 'text-[#0A0A0A] font-medium' : 'text-neutral-600'}>{m.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

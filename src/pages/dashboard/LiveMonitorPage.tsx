import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Hand,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Pause,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { phase3Api } from '../../services/phase3Api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import type {
  AgentRole,
  AiUsageSummaryRecord,
  ApprovalRequestRecord,
  BrainDecisionRecord,
  CompanyProductRecord,
  LiveSessionControls,
  LiveTranscriptTurn,
  ScreenAnalysisRecord,
} from '../../types/metamate';

const ROLES: AgentRole[] = [
  'Sales Manager',
  'Product Specialist',
  'Operations Manager',
  'Customer Success Representative',
];

export function LiveMonitorPage() {
  const { state, notify, emergencyStopAllSessions } = useApp();
  const meetings = state.meetings;

  const [selectedMeetingId, setSelectedMeetingId] = useState<string>(
    meetings.find((m) => m.status === 'In Progress')?.id || meetings[0]?.id || 'mtg-p2-101'
  );
  const [companies, setCompanies] = useState<CompanyProductRecord[]>([]);
  const [controls, setControls] = useState<LiveSessionControls | null>(null);
  const [transcripts, setTranscripts] = useState<LiveTranscriptTurn[]>([]);
  const [latestScreen, setLatestScreen] = useState<ScreenAnalysisRecord | null>(null);
  const [decisions, setDecisions] = useState<BrainDecisionRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [usage, setUsage] = useState<AiUsageSummaryRecord | null>(null);

  const [activeRole, setActiveRole] = useState<AgentRole>(state.agent.role);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [responseSpeed, setResponseSpeed] = useState<'fast' | 'balanced'>('fast');
  const [utteranceInput, setUtteranceInput] = useState('');
  const [speakerInput, setSpeakerInput] = useState('Prospect');

  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isProcessingBrain, setIsProcessingBrain] = useState(false);
  const [isSynthesizingVoice, setIsSynthesizingVoice] = useState(false);
  const [isSpeakingAudio, setIsSpeakingAudio] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isAnalyzingScreen, setIsAnalyzingScreen] = useState(false);
  const [lastChangePct, setLastChangePct] = useState<number>(0);
  const [framesSkipped, setFramesSkipped] = useState<number>(0);
  const [confirmEmergencyOpen, setConfirmEmergencyOpen] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const prevPixelSampleRef = useRef<Uint8ClampedArray | null>(null);
  const screenIntervalRef = useRef<number | null>(null);

  const activeMeeting = meetings.find((m) => m.id === selectedMeetingId) || meetings[0];

  const loadSessionData = useCallback(async (meetingId: string) => {
    try {
      const [session, compRes, usageRes] = await Promise.all([
        phase3Api.getLiveSession(meetingId),
        phase3Api.listCompanies(),
        phase3Api.getUsage(),
      ]);
      setControls(session.controls);
      setTranscripts(session.transcripts);
      setLatestScreen(session.latestScreen);
      setDecisions(session.decisions);
      setApprovals(session.approvals);
      setCompanies(compRes.companies);
      setUsage(usageRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load live session data.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    if (selectedMeetingId) {
      loadSessionData(selectedMeetingId);
    }
  }, [selectedMeetingId, loadSessionData]);

  // Clean up screen stream & audio player on unmount
  useEffect(() => {
    return () => {
      if (screenIntervalRef.current) window.clearInterval(screenIntervalRef.current);
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
      }
    };
  }, []);

  const stopSpeakingNow = useCallback(() => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
      audioPlayerRef.current = null;
    }
    setIsSpeakingAudio(false);
  }, []);

  const playNaturalVoice = useCallback(
    async (text: string) => {
      stopSpeakingNow();
      setIsSynthesizingVoice(true);
      try {
        const res = await phase3Api.synthesizeVoice({
          text,
          voiceProfile: state.agent.voiceProfile,
          role: activeRole,
          language: state.agent.preferredLanguage,
        });
        const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
        audioPlayerRef.current = audio;
        audio.onplay = () => setIsSpeakingAudio(true);
        audio.onended = () => setIsSpeakingAudio(false);
        audio.onerror = () => setIsSpeakingAudio(false);
        await audio.play();
        const u = await phase3Api.getUsage();
        setUsage(u);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Gemini voice synthesis failed.', 'error');
      } finally {
        setIsSynthesizingVoice(false);
      }
    },
    [activeRole, notify, state.agent.preferredLanguage, state.agent.voiceProfile, stopSpeakingNow]
  );

  const updateControl = async (patch: Partial<LiveSessionControls>, toastMsg?: string) => {
    try {
      const res = await phase3Api.updateLiveControls(selectedMeetingId, patch);
      setControls(res.controls);
      if (patch.agentPaused || patch.humanTakeover) {
        stopSpeakingNow();
      }
      if (toastMsg) notify(toastMsg, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update session controls.', 'error');
    }
  };

  // -------------------------------------------------------------------------
  // Live Audio Recording (MediaRecorder -> gemini-3.5-transcribe -> Brain)
  // -------------------------------------------------------------------------
  const handleToggleAudioCapture = async () => {
    if (!controls?.consentConfirmed) {
      notify('Confirm participant disclosure and consent before capturing audio.', 'error');
      return;
    }
    if (isRecordingAudio && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecordingAudio(false);
      return;
    }

    stopSpeakingNow(); // Interruption support: stop AI speech immediately when prospect speaks
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 400) {
          notify('Recording was too short to transcribe.', 'info');
          return;
        }
        setIsProcessingBrain(true);
        try {
          const reader = new FileReader();
          const base64: string = await new Promise((resolve, reject) => {
            reader.onloadend = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
            reader.readAsDataURL(blob);
          });

          const tr = await phase3Api.transcribeAudio({
            meetingId: selectedMeetingId,
            audioBase64: base64,
            mimeType,
            speaker: speakerInput || 'Prospect',
            consentConfirmed: true,
          });
          setTranscripts((prev) => [...prev, tr.transcript]);

          if (!controls.agentPaused && !controls.humanTakeover) {
            await invokeConversationalBrain(tr.transcript.text, false);
          }
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Audio transcription failed.', 'error');
        } finally {
          setIsProcessingBrain(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingAudio(true);
      notify('Listening to live audio — click Stop & Process when prospect finishes speaking.', 'info');
    } catch {
      notify('Microphone permission was denied or unavailable in this browser.', 'error');
    }
  };

  // -------------------------------------------------------------------------
  // Conversational Brain Invocation
  // -------------------------------------------------------------------------
  const invokeConversationalBrain = async (text: string, appendProspectTurn = true) => {
    const clean = text.trim();
    if (!clean) return;

    if (controls?.humanTakeover) {
      const turnRes = await phase3Api.appendTranscriptTurn({
        meetingId: selectedMeetingId,
        speaker: state.settings.fullName || 'Human Rep',
        speakerRole: 'human_rep',
        text: clean,
      });
      setTranscripts((prev) => [...prev, turnRes.transcript]);
      setUtteranceInput('');
      notify('Human takeover message logged to meeting transcript.', 'success');
      return;
    }

    stopSpeakingNow();
    setIsProcessingBrain(true);
    try {
      const res = await phase3Api.runBrain({
        meetingId: selectedMeetingId,
        companyId: controls?.activeCompanyId || 'co-cloudstack',
        utterance: clean,
        speaker: speakerInput || 'Prospect',
        role: activeRole,
        selfSellingMode: Boolean(controls?.selfSellingMode),
        responseSpeed,
        appendProspectTurn,
      });

      if (res.blocked) {
        notify(res.reason || 'Agent is paused.', 'info');
        return;
      }

      if (res.decision) {
        setDecisions((prev) => [res.decision!, ...prev]);
        const refreshed = await phase3Api.getLiveSession(selectedMeetingId);
        setTranscripts(refreshed.transcripts);
        setApprovals(refreshed.approvals);
        const u = await phase3Api.getUsage();
        setUsage(u);

        if (res.decision.requiresHumanApproval) {
          notify(`Human Approval Required: ${res.decision.approvalCategory}`, 'info');
        }
        if (autoSpeak && res.decision.verbalResponse) {
          await playNaturalVoice(res.decision.verbalResponse);
        }
      }
      setUtteranceInput('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Conversational brain failed.', 'error');
    } finally {
      setIsProcessingBrain(false);
    }
  };

  // -------------------------------------------------------------------------
  // Live Shared Screen Capture + Pixel-Difference Change Detection
  // -------------------------------------------------------------------------
  const captureAndAnalyzeFrame = useCallback(
    async (forceAnalyze = false) => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !controls?.consentConfirmed) return;

      // Downscaled canvas for fast pixel-diff change detection (160x90)
      const diffCanvas = document.createElement('canvas');
      diffCanvas.width = 160;
      diffCanvas.height = 90;
      const dCtx = diffCanvas.getContext('2d');
      if (!dCtx) return;
      dCtx.drawImage(video, 0, 0, 160, 90);
      const currentData = dCtx.getImageData(0, 0, 160, 90).data;

      let changePct = 100;
      if (prevPixelSampleRef.current && prevPixelSampleRef.current.length === currentData.length) {
        let changedPixels = 0;
        const totalPixels = 160 * 90;
        for (let i = 0; i < currentData.length; i += 4) {
          const dr = Math.abs(currentData[i] - prevPixelSampleRef.current[i]);
          const dg = Math.abs(currentData[i + 1] - prevPixelSampleRef.current[i + 1]);
          const db = Math.abs(currentData[i + 2] - prevPixelSampleRef.current[i + 2]);
          if (dr + dg + db > 42) changedPixels += 1;
        }
        changePct = (changedPixels / totalPixels) * 100;
      }
      setLastChangePct(Number(changePct.toFixed(1)));

      if (!forceAnalyze && changePct < 6.0) {
        setFramesSkipped((n) => n + 1);
        return;
      }

      prevPixelSampleRef.current = new Uint8ClampedArray(currentData);

      // Capture crisp 960px wide JPEG frame for Gemini multimodal understanding
      const capCanvas = document.createElement('canvas');
      const ratio = video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      capCanvas.width = 960;
      capCanvas.height = Math.round(960 / ratio);
      const cCtx = capCanvas.getContext('2d');
      if (!cCtx) return;
      cCtx.drawImage(video, 0, 0, capCanvas.width, capCanvas.height);
      const dataUrl = capCanvas.toDataURL('image/jpeg', 0.78);

      setIsAnalyzingScreen(true);
      try {
        const res = await phase3Api.analyzeScreen({
          meetingId: selectedMeetingId,
          companyId: controls.selfSellingMode ? 'co-metamate-self' : controls.activeCompanyId || 'co-cloudstack',
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          changePercent: changePct,
          consentConfirmed: true,
        });
        setLatestScreen(res.analysis);
        const u = await phase3Api.getUsage();
        setUsage(u);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Screen analysis failed.', 'error');
      } finally {
        setIsAnalyzingScreen(false);
      }
    },
    [notify, controls, selectedMeetingId]
  );

  const stopScreenShare = useCallback(() => {
    if (screenIntervalRef.current) {
      window.clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    prevPixelSampleRef.current = null;
    setIsScreenSharing(false);
  }, []);

  const handleToggleScreenShare = async () => {
    if (isScreenSharing) {
      stopScreenShare();
      notify('Shared screen understanding stopped.', 'info');
      return;
    }
    if (!controls?.consentConfirmed) {
      notify('Confirm participant disclosure and consent before starting screen capture.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 10 } },
        audio: false,
      });
      screenStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      stream.getVideoTracks()[0].onended = () => stopScreenShare();
      setIsScreenSharing(true);
      setFramesSkipped(0);
      notify('Live screen share connected. Change detection active (5s interval).', 'success');

      // Initial frame analysis after stream settles
      window.setTimeout(() => {
        captureAndAnalyzeFrame(true);
      }, 900);

      screenIntervalRef.current = window.setInterval(() => {
        captureAndAnalyzeFrame(false);
      }, 5000);
    } catch {
      notify('Screen sharing was cancelled or unavailable.', 'info');
    }
  };

  // -------------------------------------------------------------------------
  // Human-in-the-Loop Approval & Emergency Disconnect
  // -------------------------------------------------------------------------
  const handleResolveApproval = async (id: string, decision: 'Approved' | 'Rejected') => {
    try {
      const res = await phase3Api.resolveApproval(
        id,
        decision,
        state.settings.fullName || 'Workspace Operator'
      );
      setApprovals((prev) => prev.map((a) => (a.id === id ? res.approval : a)));
      notify(`Approval request ${decision.toLowerCase()}.`, decision === 'Approved' ? 'success' : 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to resolve approval.', 'error');
    }
  };

  const handleEmergencyDisconnect = async () => {
    setConfirmEmergencyOpen(false);
    stopSpeakingNow();
    stopScreenShare();
    try {
      await Promise.all([
        emergencyStopAllSessions(),
        phase3Api.emergencyStopDemo(),
        phase3Api.updateLiveControls(selectedMeetingId, {
          agentPaused: true,
          humanTakeover: true,
          browserStopped: true,
        }),
      ]);
      await loadSessionData(selectedMeetingId);
      notify('Emergency disconnect completed. All live sessions and demo automation halted.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Emergency stop encountered an error.', 'error');
    }
  };

  const pendingApprovals = approvals.filter((a) => a.status === 'Pending');
  const latestDecision = decisions[0] || null;

  return (
    <div className="space-y-6">
      {/* Header & Session Controls */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-neutral-500">
              Live Meeting Intelligence · Real-Time Oversight
            </p>
            <h2 className="text-xl font-bold text-[#0A0A0A] mt-0.5">Live Agent Monitor</h2>
            <p className="text-sm text-neutral-600 mt-1">
              Monitor live audio transcription, shared screen understanding, natural voice responses, and human-in-the-loop governance.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {controls?.agentPaused ? (
              <button
                type="button"
                onClick={() => updateControl({ agentPaused: false, humanTakeover: false }, 'Agent resumed.')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Resume Agent</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => updateControl({ agentPaused: true }, 'Agent paused.')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] hover:bg-neutral-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Pause Agent</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                updateControl(
                  { humanTakeover: !controls?.humanTakeover },
                  controls?.humanTakeover
                    ? 'Returned conversation control to MetaMate.'
                    : 'Human Takeover active — MetaMate standing by silently.'
                )
              }
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                controls?.humanTakeover
                  ? 'bg-[#FF6B1A] text-white hover:bg-[#E55A0F]'
                  : 'border border-neutral-300 bg-white text-[#0A0A0A] hover:bg-neutral-50'
              }`}
            >
              <Hand className="w-3.5 h-3.5" />
              <span>{controls?.humanTakeover ? 'Release Takeover' : 'Take Over Conversation'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await phase3Api.emergencyStopDemo();
                await updateControl({ browserStopped: true }, 'Browser demo automation stopped.');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-neutral-300 bg-white text-[#0A0A0A] hover:bg-neutral-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop Browser Automation</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmEmergencyOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-red-600 text-white hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Emergency Disconnect</span>
            </button>
          </div>
        </div>

        {/* Configuration Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-4 border-t border-neutral-200">
          <div>
            <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
              Active Meeting Session
            </label>
            <select
              value={selectedMeetingId}
              onChange={(e) => setSelectedMeetingId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-medium bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            >
              {meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.company} — {m.title} ({m.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
              Autonomous Sales Role
            </label>
            <select
              value={activeRole}
              onChange={(e) => setActiveRole(e.target.value as AgentRole)}
              className="w-full px-3 py-2 text-xs font-medium bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase text-neutral-500 mb-1">
              Active Product Knowledge Base
            </label>
            <select
              value={controls?.selfSellingMode ? 'co-metamate-self' : controls?.activeCompanyId || 'co-cloudstack'}
              disabled={Boolean(controls?.selfSellingMode)}
              onChange={(e) =>
                updateControl({ activeCompanyId: e.target.value }, 'Switched active RAG product knowledge.')
              }
              className="w-full px-3 py-2 text-xs font-medium bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A] disabled:opacity-60"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.chunkCount} chunks)
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() =>
                updateControl(
                  {
                    selfSellingMode: !controls?.selfSellingMode,
                    activeCompanyId: !controls?.selfSellingMode ? 'co-metamate-self' : 'co-cloudstack',
                  },
                  !controls?.selfSellingMode
                    ? 'MetaMate Self-Selling Mode activated — agent now pitches MetaMate itself.'
                    : 'Switched back to workspace product profile.'
                )
              }
              className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                controls?.selfSellingMode
                  ? 'bg-[#FF6B1A] border-[#FF6B1A] text-white'
                  : 'bg-[#FAFAFA] border-neutral-200 text-[#0A0A0A] hover:border-neutral-400'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {controls?.selfSellingMode ? 'MetaMate Self-Selling: ON' : 'Enable MetaMate Self-Selling'}
              </span>
            </button>
          </div>
        </div>

        {/* Explicit Consent & Transparency Disclosure Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
          <label className="flex items-start gap-2.5 cursor-pointer text-xs text-neutral-700">
            <input
              type="checkbox"
              checked={Boolean(controls?.consentConfirmed)}
              onChange={(e) =>
                updateControl(
                  { consentConfirmed: e.target.checked },
                  e.target.checked
                    ? 'Participant disclosure & consent confirmed for audio and screen capture.'
                    : 'Consent withdrawn — live audio & screen capture locked.'
                )
              }
              className="mt-0.5 rounded border-neutral-300 accent-[#FF6B1A]"
            />
            <span>
              <strong className="text-[#0A0A0A]">Transparent AI Disclosure & Consent Confirmed:</strong> All meeting
              participants have been informed that MetaMate is an AI representative and have consented to live audio
              and shared screen understanding.
            </span>
          </label>
          <div className="flex items-center gap-3 shrink-0 text-xs font-mono text-neutral-600">
            <span>
              State:{' '}
              <strong className="text-[#0A0A0A]">
                {controls?.humanTakeover
                  ? 'Human Takeover'
                  : controls?.agentPaused
                    ? 'Paused'
                    : isSpeakingAudio
                      ? 'Speaking'
                      : isRecordingAudio
                        ? 'Listening'
                        : 'Ready'}
              </strong>
            </span>
            {activeMeeting && (
              <>
                <span className="text-neutral-300">|</span>
                <span>{activeMeeting.connectionStatus || activeMeeting.status}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main 12-Column Live Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 7 Columns: Live Transcript + Audio/Voice + Brain */}
        <div className="xl:col-span-7 space-y-6">
          {/* Live Audio & Conversation Console */}
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Live Conversation & Audio Transcript</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (autoSpeak) stopSpeakingNow();
                    setAutoSpeak((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    autoSpeak
                      ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                      : 'bg-white text-neutral-700 border-neutral-200'
                  }`}
                >
                  {autoSpeak ? <Volume2 className="w-3.5 h-3.5 text-[#FF6B1A]" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{autoSpeak ? 'Natural Voice ON' : 'Voice Muted'}</span>
                </button>
                {isSpeakingAudio && (
                  <button
                    type="button"
                    onClick={stopSpeakingNow}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-red-50 text-red-700 border border-red-200 rounded-lg whitespace-nowrap"
                  >
                    <Square className="w-3 h-3" />
                    <span>Interrupt</span>
                  </button>
                )}
              </div>
            </div>

            {/* Transcript Feed */}
            <div className="p-5 space-y-3 max-h-[380px] overflow-y-auto bg-[#FAFAFA]">
              {transcripts.length === 0 ? (
                <div className="text-center py-10 text-xs text-neutral-500">
                  No live transcript turns yet. Confirm consent and click <strong>Listen to Prospect</strong> or enter a
                  prospect question below to test the real-time Gemini conversational brain.
                </div>
              ) : (
                transcripts.map((t) => {
                  const isAgent = t.speakerRole === 'agent';
                  const isHumanRep = t.speakerRole === 'human_rep';
                  return (
                    <div
                      key={t.id}
                      className={`p-3.5 rounded-lg border ${
                        isAgent
                          ? 'bg-white border-neutral-200'
                          : isHumanRep
                            ? 'bg-orange-50/50 border-orange-200'
                            : 'bg-white border-neutral-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-[#0A0A0A]">{t.speaker}</span>
                          <span className="font-mono text-[10px] uppercase text-neutral-500">
                            {isAgent ? 'AI Agent' : isHumanRep ? 'Human Takeover' : 'Prospect'}
                          </span>
                          {t.isQuestion && (
                            <span className="text-[10px] font-mono uppercase text-[#FF6B1A] font-semibold">
                              Question Detected
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {isAgent && (
                            <button
                              type="button"
                              onClick={() => playNaturalVoice(t.text)}
                              disabled={isSynthesizingVoice}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-[#FF6B1A]"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>Speak</span>
                            </button>
                          )}
                          <span className="text-[10px] font-mono text-neutral-400 tabular-nums">
                            {new Date(t.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                      <p className="text-sm text-neutral-800 leading-relaxed">{t.text}</p>
                    </div>
                  );
                })
              )}
            </div>

            {/* Live Input + Mic Bar */}
            <div className="p-4 border-t border-neutral-200 bg-white space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleAudioCapture}
                  disabled={isProcessingBrain}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    isRecordingAudio
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'bg-[#FF6B1A] text-white hover:bg-[#E55A0F]'
                  } disabled:opacity-50`}
                >
                  {isRecordingAudio ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  <span>{isRecordingAudio ? 'Stop & Transcribe Audio' : 'Listen to Prospect (Mic)'}</span>
                </button>

                <input
                  type="text"
                  value={speakerInput}
                  onChange={(e) => setSpeakerInput(e.target.value)}
                  placeholder="Speaker name"
                  className="w-36 px-2.5 py-2 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
                />

                <select
                  value={responseSpeed}
                  onChange={(e) => setResponseSpeed(e.target.value as 'fast' | 'balanced')}
                  className="px-2.5 py-2 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
                >
                  <option value="fast">Response Speed: Fast (Low Latency)</option>
                  <option value="balanced">Response Speed: Balanced Reasoning</option>
                </select>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  invokeConversationalBrain(utteranceInput, true);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={utteranceInput}
                  onChange={(e) => setUtteranceInput(e.target.value)}
                  placeholder={
                    controls?.humanTakeover
                      ? 'Human Takeover active — type your reply to log in transcript...'
                      : 'Ask a live prospect question (e.g. "How does MetaMate handle security?" or "Can you give us a 30% discount?")'
                  }
                  className="flex-1 px-3.5 py-2.5 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                />
                <button
                  type="submit"
                  disabled={isProcessingBrain || !utteranceInput.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isProcessingBrain ? 'Thinking...' : controls?.humanTakeover ? 'Log Reply' : 'Send to Brain'}</span>
                </button>
              </form>
            </div>
          </div>

          {/* Conversational Brain Decision Inspector */}
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Real-Time Conversational Brain Output</h3>
                <p className="text-xs text-neutral-500">
                  Combines transcript memory, live screen context, RAG knowledge citations, and {activeRole} strategy.
                </p>
              </div>
              {latestDecision && (
                <span className="text-xs font-mono text-neutral-500 tabular-nums">
                  {latestDecision.latencyMs}ms · {latestDecision.companyName}
                </span>
              )}
            </div>

            {!latestDecision ? (
              <p className="text-xs text-neutral-500 py-4">
                Send a prospect utterance or speak via microphone to inspect structured RAG grounding, buying signals,
                and recommended demo steps.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                    <p className="font-mono uppercase text-[10px] text-neutral-500">Topic Discussed</p>
                    <p className="font-semibold text-[#0A0A0A] mt-1">{latestDecision.topicBeingDiscussed}</p>
                  </div>
                  <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                    <p className="font-mono uppercase text-[10px] text-neutral-500">Recommended Demo Action</p>
                    <p className="font-semibold text-[#0A0A0A] mt-1">
                      {latestDecision.recommendedDemoAction || 'Continue verbal discovery'}
                    </p>
                  </div>
                </div>

                {latestDecision.followUpQuestion && (
                  <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs">
                    <p className="font-mono uppercase text-[10px] text-neutral-500">Suggested Follow-Up Question</p>
                    <p className="text-neutral-800 mt-1">{latestDecision.followUpQuestion}</p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="font-mono uppercase text-[10px] text-neutral-500 mb-1.5">Buying Signals</p>
                    {latestDecision.buyingSignals.length ? (
                      <ul className="space-y-1 text-neutral-700">
                        {latestDecision.buyingSignals.map((s, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-green-700 shrink-0 mt-0.5" />
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-neutral-400">None detected in latest turn</p>
                    )}
                  </div>
                  <div>
                    <p className="font-mono uppercase text-[10px] text-neutral-500 mb-1.5">Objections Detected</p>
                    {latestDecision.objectionsDetected.length ? (
                      <ul className="space-y-1 text-neutral-700">
                        {latestDecision.objectionsDetected.map((o, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                            <span>{o}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-neutral-400">No objections flagged</p>
                    )}
                  </div>
                </div>

                {latestDecision.ragSources.length > 0 && (
                  <div className="pt-3 border-t border-neutral-200">
                    <p className="font-mono uppercase text-[10px] text-neutral-500 mb-2">
                      Verified RAG Knowledge Sources Cited
                    </p>
                    <div className="space-y-1.5">
                      {latestDecision.ragSources.map((src, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 bg-[#FAFAFA] border border-neutral-200 rounded-md"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-medium text-[#0A0A0A]">{src.title}</span>
                            <span className="text-neutral-400"> · {src.section}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-[10px] text-neutral-500 tabular-nums">
                              {(src.score * 100).toFixed(0)}% match
                            </span>
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#FF6B1A] hover:underline inline-flex items-center gap-0.5"
                            >
                              <span>Source</span>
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
          </div>
        </div>

        {/* Right 5 Columns: Live Screen Understanding + HITL Approval Queue */}
        <div className="xl:col-span-5 space-y-6">
          {/* Live Shared Screen Understanding */}
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Live Screen Understanding</h3>
              </div>
              <div className="flex items-center gap-2">
                {isScreenSharing && (
                  <button
                    type="button"
                    onClick={() => captureAndAnalyzeFrame(true)}
                    disabled={isAnalyzingScreen}
                    className="px-2.5 py-1.5 text-xs font-semibold border border-neutral-200 bg-white hover:bg-neutral-50 rounded-lg whitespace-nowrap"
                  >
                    {isAnalyzingScreen ? 'Analyzing...' : 'Analyze Now'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleToggleScreenShare}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    isScreenSharing
                      ? 'bg-[#0A0A0A] text-white hover:bg-neutral-800'
                      : 'bg-[#FF6B1A] text-white hover:bg-[#E55A0F]'
                  }`}
                >
                  {isScreenSharing ? <MonitorOff className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
                  <span>{isScreenSharing ? 'Stop Share' : 'Capture Shared Screen'}</span>
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4">
              <div className="relative aspect-video bg-[#FAFAFA] border border-neutral-200 rounded-lg overflow-hidden flex items-center justify-center">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className={`w-full h-full object-contain ${isScreenSharing ? 'block' : 'hidden'}`}
                />
                {!isScreenSharing && (
                  <div className="text-center px-6">
                    <Monitor className="w-7 h-7 text-neutral-400 mx-auto mb-2" />
                    <p className="text-xs font-medium text-[#0A0A0A]">Shared Screen Preview Inactive</p>
                    <p className="text-[11px] text-neutral-500 mt-1">
                      Share a meeting tab, product window, or slide deck. Pixel-diff change detection skips static frames
                      automatically to optimize token usage.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500 px-1 tabular-nums">
                <span>Last Frame Delta: {lastChangePct}%</span>
                <span>Static Frames Skipped: {framesSkipped}</span>
              </div>

              {latestScreen ? (
                <div className="space-y-3 pt-3 border-t border-neutral-200 text-xs">
                  <div>
                    <p className="font-mono uppercase text-[10px] text-neutral-500">Detected Application & Workflow</p>
                    <p className="font-semibold text-[#0A0A0A] mt-0.5">
                      {latestScreen.activeApplication} — {latestScreen.detectedWorkflow}
                    </p>
                  </div>
                  <p className="text-neutral-700 leading-relaxed">{latestScreen.pageSummary}</p>
                  {latestScreen.visibleElements.length > 0 && (
                    <div>
                      <p className="font-mono uppercase text-[10px] text-neutral-500 mb-1">Visible UI Elements</p>
                      <p className="text-neutral-700">{latestScreen.visibleElements.slice(0, 8).join(' · ')}</p>
                    </div>
                  )}
                  <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg">
                    <p className="font-mono uppercase text-[10px] text-neutral-500">Product Alignment & Talking Point</p>
                    <p className="text-neutral-800 mt-1">{latestScreen.suggestedTalkingPoint}</p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-neutral-500">
                  No screen analysis recorded for this session yet.
                </p>
              )}
            </div>
          </div>

          {/* Module 7: Human-in-the-Loop Approval Queue */}
          <div id="approvals" className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Human-in-the-Loop Approval Queue</h3>
              </div>
              <span className="text-xs font-mono text-neutral-600 tabular-nums">
                {pendingApprovals.length} Pending
              </span>
            </div>

            <p className="text-xs text-neutral-500">
              Deals, contracts, custom pricing, discounts, financial commitments, and account changes automatically pause
              for human approval.
            </p>

            {approvals.length === 0 ? (
              <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs text-neutral-500">
                No consequential approval requests triggered in this meeting.
              </div>
            ) : (
              <div className="space-y-3 max-h-[300px] overflow-y-auto">
                {approvals.map((item) => (
                  <div key={item.id} className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#0A0A0A]">{item.category}</span>
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          item.status === 'Pending'
                            ? 'text-[#FF6B1A]'
                            : item.status === 'Approved'
                              ? 'text-green-700'
                              : 'text-red-600'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-700">{item.summary}</p>
                    {item.status === 'Pending' ? (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleResolveApproval(item.id, 'Approved')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-md"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveApproval(item.id, 'Rejected')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50 rounded-md"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] font-mono text-neutral-500">
                        Resolved by {item.resolvedBy}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Token & Latency Monitoring Strip */}
      {usage && (
        <div className="bg-white border border-neutral-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs text-neutral-600">
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span>
              Gemini Calls: <strong className="text-[#0A0A0A]">{usage.totalCalls}</strong>
            </span>
            <span>
              Total Tokens: <strong className="text-[#0A0A0A]">{usage.totalTokens.toLocaleString()}</strong>
            </span>
            <span>
              Avg Latency: <strong className="text-[#0A0A0A]">{usage.avgLatencyMs}ms</strong>
            </span>
          </div>
          <span className="font-mono text-[11px] text-neutral-500">
            Models: {usage.models.reasoning} · {usage.models.transcribe} · {usage.models.tts}
          </span>
        </div>
      )}

      <ConfirmDialog
        open={confirmEmergencyOpen}
        title="Trigger Emergency Disconnect?"
        description="This immediately stops live audio, screen capture, active meeting sessions, and all autonomous browser demonstrations."
        confirmLabel="Emergency Disconnect"
        destructive
        onCancel={() => setConfirmEmergencyOpen(false)}
        onConfirm={handleEmergencyDisconnect}
      />
    </div>
  );
}

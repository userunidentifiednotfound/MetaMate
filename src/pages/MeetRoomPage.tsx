import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Pause,
  PhoneCall,
  PhoneOff,
  Play,
  Presentation,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FemalePresenter3D } from '../components/meeting/FemalePresenter3D';
import { SPEECH_LANGUAGES, type EmailDispatchRecord, type HumanJoinRequestRecord, type SpecialistAgentState } from '../types/metamate';
import { evaluateMeetRouteGuestMode } from '../utils/guestRoomGuard';

interface ParticipantInfo {
  peerId: string;
  displayName: string;
  isHost: boolean;
  isHumanSpecialist?: boolean;
  isAi: boolean;
  micOn: boolean;
  camOn: boolean;
  screenSharing: boolean;
}

interface AiParticipantInfo {
  peerId: string;
  displayName: string;
  isAi: boolean;
  admissionStatus: string;
  aiState: string;
  muted: boolean;
  paused: boolean;
  humanTakeover: boolean;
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

interface ChatEntry {
  id: string;
  sender: string;
  senderRole: string;
  text: string;
  createdAt: string;
}

interface RagCitation {
  title: string;
  url: string;
  section: string;
  score: number;
}

interface ScreenSummary {
  activeApplication?: string;
  detectedWorkflow?: string;
  pageSummary?: string;
  suggestedTalkingPoint?: string;
}

interface LearnedCompanySnapshot {
  id: string;
  name: string;
  websiteUrl: string;
  pagesCrawled: number;
  chunkCount: number;
  alreadyIndexed: boolean;
  overview: string;
  industry: string;
  tagline: string;
  features: Array<{ name: string; description: string }>;
  softwareModules: Array<{ name: string; category: string; summary: string }>;
  pricingPlans: Array<{ name: string; targetSegment: string; billingModel: string; highlights: string[] }>;
  integrations: string[];
  sourceUrls: string[];
}

interface LiveDemoStageState {
  active: boolean;
  mode: 'metamate_live_app' | 'crawled_company_showcase';
  moduleKey: string;
  title: string;
  subtitle: string;
  routePath: string;
  narration: string;
  highlights: string[];
  companySnapshot?: LearnedCompanySnapshot | null;
  tourStep?: number | null;
  tourTotal?: number | null;
  updatedAt: string;
}

const DEMO_STAGE_TABS: Array<{ key: string; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'product_intelligence', label: 'Product Intelligence' },
  { key: 'reports', label: 'AI Reports' },
  { key: 'leads', label: 'Leads & Follow-Up' },
  { key: 'demo_center', label: 'Demo Center' },
  { key: 'sales_intelligence', label: 'Sales Analysis' },
  { key: 'business_intelligence', label: 'Business Intel' },
  { key: 'team_performance', label: 'Sales Team' },
  { key: 'agent_analytics', label: 'AI Metrics' },
  { key: 'meetings', label: 'Meetings' },
];

interface RoomSnapshot {
  roomCode: string;
  meetingId: string;
  meetingTitle: string;
  companyId: string;
  companyName: string;
  role: string;
  voiceName: string;
  language?: string;
  status: string;
  aiAdmissionStatus: string;
  geminiStatus: string;
  aiState: string;
  muted: boolean;
  paused: boolean;
  humanTakeover: boolean;
  browserStopped: boolean;
  latencyMs: number | null;
  currentContext: string;
  currentDemoModule: string;
  participants: ParticipantInfo[];
  aiParticipant: AiParticipantInfo;
  specialistAgent?: SpecialistAgentState | null;
  humanRequests?: HumanJoinRequestRecord[];
  transcripts: TranscriptEntry[];
  ragSources: RagCitation[];
  latestScreen: ScreenSummary | null;
  demoStage?: LiveDemoStageState | null;
  crawlingDomain?: string | null;
  learnedCompanies?: LearnedCompanySnapshot[];
  chatMessages: ChatEntry[];
  endedBy?: string | null;
  endedAt?: string | null;
  endReason?: string | null;
  shareUrl?: string;
}

interface FinalReport {
  id: string;
  executiveSummary: string;
  prospectRequirements?: string[];
  buyingSignals?: string[];
  followUpRecommendations?: string[];
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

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
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return { base64: btoa(binary), rms: Math.sqrt(sumSq / Math.max(1, input.length)) };
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const count = Math.floor(bytes.byteLength / 2);
  const floats = new Float32Array(count);
  for (let i = 0; i < count; i++) floats[i] = view.getInt16(i * 2, true) / 32768;
  return floats;
}

function RemoteVideoTile({ stream, label }: { stream: MediaStream; label: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="relative aspect-video bg-[#0A0A0A] border border-neutral-200 rounded-xl overflow-hidden flex items-center justify-center">
      <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />
      <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-white/95 border border-neutral-200 text-xs font-semibold text-[#0A0A0A]">
        {label}
      </div>
    </div>
  );
}

export function MeetRoomPage() {
  const { roomCode = '' } = useParams();
  const [searchParams] = useSearchParams();
  const guestEval = evaluateMeetRouteGuestMode(window.location.pathname, window.location.search);
  const isExternalGuest = guestEval.isExternalGuest;
  const inviteToken = searchParams.get('invite') || '';
  const isHumanSpecialistRole = searchParams.get('role') === 'human_agent';
  const presetSpecialistName = searchParams.get('name');
  const { notify, state } = useApp();

  const [loadingRoom, setLoadingRoom] = useState(true);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);

  // Pre-join lobby state
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(
    presetSpecialistName || state.settings.fullName || (isHumanSpecialistRole ? 'Human Specialist' : 'Meeting Host')
  );
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Live audio / transcript / chat / report / email / tab-close state
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [localRms, setLocalRms] = useState(0);
  const [aiSpeakingNow, setAiSpeakingNow] = useState(false);
  const [interimProspect, setInterimProspect] = useState('');
  const [interimAgent, setInterimAgent] = useState('');
  const [sideTab, setSideTab] = useState<'transcript' | 'chat'>('transcript');
  const [chatInput, setChatInput] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Record<string, { stream: MediaStream; name: string }>>({});
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [finalReport, setFinalReport] = useState<FinalReport | null>(null);
  const [emailedReportDispatch, setEmailedReportDispatch] = useState<EmailDispatchRecord | null>(null);
  const [clientCallEnded, setClientCallEnded] = useState(false);
  const [tabCloseAttempted, setTabCloseAttempted] = useState(false);
  const [domainInput, setDomainInput] = useState('');
  const [showDomainBar, setShowDomainBar] = useState(false);
  const closeFallbackTimerRef = useRef<number | null>(null);

  // Refs
  const wsRef = useRef<WebSocket | null>(null);
  const localMediaStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenIntervalRef = useRef<number | null>(null);
  const prevScreenPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const micOnRef = useRef<boolean>(true);
  const aiSpeakingRef = useRef<boolean>(false);
  const roomAiSpeakingRef = useRef<boolean>(false);
  const displayNameRef = useRef<string>(displayName);
  const endedLocallyRef = useRef<boolean>(false);
  const speechBurstFramesRef = useRef<number>(0);
  const lastBargeInSentAtRef = useRef<number>(0);

  useEffect(() => {
    micOnRef.current = micOn;
  }, [micOn]);

  useEffect(() => {
    displayNameRef.current = displayName;
  }, [displayName]);

  useEffect(() => {
    roomAiSpeakingRef.current = room?.aiState === 'Speaking';
  }, [room?.aiState]);

  // Fetch initial room info for pre-join lobby (and refresh while sitting in lobby so ended meetings reflect immediately)
  useEffect(() => {
    let active = true;
    const fetchRoomSnapshot = (isInitial: boolean) => {
      if (isInitial) setLoadingRoom(true);
      const inviteQuery = inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : '';
      fetch(`/api/meet-rooms/${encodeURIComponent(roomCode)}${inviteQuery}`)
        .then(async (r) => {
          const data = await r.json();
          if (!r.ok) throw new Error(data.error || 'Meeting room not found.');
          return data.room as RoomSnapshot;
        })
        .then((snap) => {
          if (!active) return;
          setRoom(snap);
          setRoomError(null);
        })
        .catch((err) => {
          if (!active) return;
          if (isInitial) {
            setRoomError(err instanceof Error ? err.message : 'Unable to load meeting room.');
          }
        })
        .finally(() => {
          if (active && isInitial) setLoadingRoom(false);
        });
    };

    fetchRoomSnapshot(true);
    const poll = !joined
      ? window.setInterval(() => {
          fetchRoomSnapshot(false);
        }, 3000)
      : null;

    return () => {
      active = false;
      if (poll) window.clearInterval(poll);
    };
  }, [roomCode, joined]);

  const flushPlayback = useCallback(() => {
    for (const s of activeSourcesRef.current) {
      try {
        s.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    aiSpeakingRef.current = false;
    setAiSpeakingNow(false);
    if (outputAudioCtxRef.current) {
      nextPlayTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  }, []);

  const playPcm24k = useCallback((base64Pcm: string) => {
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
    if (ctx.state === 'suspended') void ctx.resume();

    const floats = base64Pcm16ToFloat32(base64Pcm);
    if (floats.length === 0) return;

    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.getChannelData(0).set(floats);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(outputAnalyserRef.current);

    const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
    src.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(src);
    aiSpeakingRef.current = true;
    setAiSpeakingNow(true);

    src.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((x) => x !== src);
      if (activeSourcesRef.current.length === 0) {
        aiSpeakingRef.current = false;
        setAiSpeakingNow(false);
      }
    };
  }, []);

  const stopAllMedia = useCallback(() => {
    if (screenIntervalRef.current) {
      window.clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
    }
    if (localMediaStreamRef.current) {
      localMediaStreamRef.current.getTracks().forEach((t) => t.stop());
      localMediaStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close();
      inputAudioCtxRef.current = null;
    }
    for (const pc of peersRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    peersRef.current.clear();
    setRemoteStreams({});
    flushPlayback();
    setScreenSharing(false);
  }, [flushPlayback]);

  useEffect(() => {
    return () => {
      if (closeFallbackTimerRef.current) {
        window.clearTimeout(closeFallbackTimerRef.current);
      }
      stopAllMedia();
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
  }, [stopAllMedia]);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  // Create WebRTC peer connection for another human participant
  const getOrCreatePeer = useCallback(
    (targetPeerId: string, targetName: string) => {
      const existing = peersRef.current.get(targetPeerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      peersRef.current.set(targetPeerId, pc);

      if (localMediaStreamRef.current) {
        for (const track of localMediaStreamRef.current.getTracks()) {
          pc.addTrack(track, localMediaStreamRef.current);
        }
      }
      if (screenStreamRef.current) {
        for (const track of screenStreamRef.current.getVideoTracks()) {
          pc.addTrack(track, screenStreamRef.current);
        }
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendWs({ type: 'rtc:ice', targetPeerId, candidate: ev.candidate });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        setRemoteStreams((prev) => ({
          ...prev,
          [targetPeerId]: { stream, name: targetName },
        }));
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          peersRef.current.delete(targetPeerId);
          setRemoteStreams((prev) => {
            const next = { ...prev };
            delete next[targetPeerId];
            return next;
          });
        }
      };

      return pc;
    },
    [sendWs]
  );

  // Start capturing local mic -> 16kHz PCM -> /ws/meet-room -> Gemini Live API
  const startLocalAudioCapture = useCallback(
    (stream: MediaStream) => {
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) return;

      const ctx = new AudioContext({ sampleRate: 16000 });
      inputAudioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(new MediaStream(audioTracks));
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const silent = ctx.createGain();
      silent.gain.value = 0;

      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      proc.onaudioprocess = (ev) => {
        if (!micOnRef.current) {
          setLocalRms(0);
          speechBurstFramesRef.current = 0;
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        const { base64, rms } = float32ToBase64Pcm16(input);
        setLocalRms(rms);

        // Natural mid-speech barge-in: browser AEC strips AI speaker echo, so normal speech energy triggers
        // immediate playback flush + barge_in notification while keeping the full audio stream intact for Gemini Live.
        const aiCurrentlyTalking = aiSpeakingRef.current || roomAiSpeakingRef.current;
        if (aiCurrentlyTalking) {
          if (rms >= 0.02) {
            speechBurstFramesRef.current += 1;
          } else {
            speechBurstFramesRef.current = 0;
          }

          const now = Date.now();
          if ((rms >= 0.036 || speechBurstFramesRef.current >= 2) && now - lastBargeInSentAtRef.current > 400) {
            lastBargeInSentAtRef.current = now;
            speechBurstFramesRef.current = 0;
            flushPlayback();
            setRoom((prev) => (prev && prev.aiState === 'Speaking' ? { ...prev, aiState: 'Listening' } : prev));
            sendWs({
              type: 'barge_in',
              speaker: displayNameRef.current.trim() || 'Participant',
              rms,
            });
          }
        } else {
          speechBurstFramesRef.current = 0;
        }

        sendWs({ type: 'audio_in', data: base64, rms });
      };
    },
    [flushPlayback, sendWs]
  );

  // Join the Live Meeting Room
  const handleJoinRoom = async () => {
    if (!room || room.status === 'Ended' || joining) return;
    setJoinError(null);
    setJoining(true);

    // Unlock playback AudioContext on user gesture without blocking room entry in muted/headless browsers
    try {
      if (!outputAudioCtxRef.current) {
        try {
          outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
        } catch {
          outputAudioCtxRef.current = new AudioContext();
        }
        nextPlayTimeRef.current = outputAudioCtxRef.current.currentTime;
      }
      if (outputAudioCtxRef.current.state === 'suspended') {
        void outputAudioCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Ignore AudioContext init issues in restricted environments
    }

    // Request browser microphone/camera with non-blocking fallback so room join is always immediate
    const mediaRequest = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices
          .getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: camOn,
          })
          .then((stream) => {
            if (wsRef.current === null && endedLocallyRef.current) {
              stream.getTracks().forEach((t) => t.stop());
              return;
            }
            localMediaStreamRef.current = stream;
            stream.getAudioTracks().forEach((t) => {
              t.enabled = micOnRef.current;
            });
            startLocalAudioCapture(stream);
            if (localVideoRef.current && camOn) {
              localVideoRef.current.srcObject = stream;
            }
            for (const pc of peersRef.current.values()) {
              const existingTracks = new Set(pc.getSenders().map((s) => s.track).filter(Boolean));
              for (const track of stream.getTracks()) {
                if (!existingTracks.has(track)) {
                  pc.addTrack(track, stream);
                }
              }
            }
          })
          .catch(() => {
            notify('Joined without microphone/camera access — you can still hear MetaMate and chat live.', 'info');
            setMicOn(false);
            setCamOn(false);
          })
      : Promise.resolve().then(() => {
          setMicOn(false);
          setCamOn(false);
        });

    // Give fast permission auto-grants a brief head start without ever blocking the join flow
    await Promise.race([mediaRequest, new Promise<void>((resolve) => setTimeout(resolve, 350))]);

    const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${wsProto}://${window.location.host}/ws/meet-room`);
    wsRef.current = ws;

    let didJoinRoom = false;
    const connectWatchdog = window.setTimeout(() => {
      if (!didJoinRoom) {
        setJoining(false);
        setJoinError('Live room WebSocket connection timed out. Please click "Join Meeting Now" again.');
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    }, 8000);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'join_room',
          roomCode: room.roomCode,
          displayName: displayName.trim() || (isExternalGuest ? 'Guest' : 'Participant'),
          clientRole: 'participant',
          specialistRole: isHumanSpecialistRole ? 'human_agent' : undefined,
          isHumanSpecialist: isHumanSpecialistRole,
          isHost: !isExternalGuest,
          isExternalGuest,
          inviteToken,
          micOn: micOnRef.current,
          camOn,
        })
      );
    };

    ws.onerror = () => {
      window.clearTimeout(connectWatchdog);
      if (!didJoinRoom) {
        setJoining(false);
        setJoinError('Could not connect to the live room server. Please refresh or retry joining.');
      }
    };

    ws.onclose = () => {
      window.clearTimeout(connectWatchdog);
      if (!didJoinRoom) {
        setJoining(false);
      }
    };

    ws.onmessage = async (ev) => {
      let msg: { event: string; payload: Record<string, unknown> };
      try {
        msg = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
      } catch {
        return;
      }
      if (msg.event === 'room:joined') {
        didJoinRoom = true;
        window.clearTimeout(connectWatchdog);
        setJoining(false);
        setJoined(true);
        const joinedRoom = msg.payload.room as unknown as RoomSnapshot;
        setMyPeerId(String(msg.payload.peerId || ''));
        setRoom(joinedRoom);
        if (joinedRoom?.status === 'Ended') {
          stopAllMedia();
        }
      } else if (msg.event === 'room:state') {
        const nextRoom = msg.payload as unknown as RoomSnapshot;
        setRoom((prev) => {
          if (nextRoom.status === 'Ended' && prev?.status !== 'Ended') {
            stopAllMedia();
            setInterimProspect('');
            setInterimAgent('');
            if (!endedLocallyRef.current) {
              notify(nextRoom.endReason || 'This meeting has finished.', 'info');
            }
          }
          return nextRoom;
        });
      } else if (msg.event === 'meeting:ended') {
        const endedBy = String(msg.payload.endedBy || 'Host');
        const endedAt = String(msg.payload.endedAt || new Date().toISOString());
        const reason = String(msg.payload.reason || `Meeting finished — ended by ${endedBy}.`);
        stopAllMedia();
        setInterimProspect('');
        setInterimAgent('');
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                status: 'Ended',
                aiAdmissionStatus: 'Ended',
                geminiStatus: 'Ended',
                aiState: 'Idle',
                crawlingDomain: null,
                endedBy,
                endedAt,
                endReason: reason,
                currentContext: reason,
              }
            : prev
        );
        if (!endedLocallyRef.current) {
          notify(reason, 'info');
        }
      } else if (msg.event === 'rtc:peer_joined') {
        const peerId = String(msg.payload.peerId || '');
        const peerName = String(msg.payload.displayName || 'Participant');
        const pc = getOrCreatePeer(peerId, peerName);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendWs({ type: 'rtc:offer', targetPeerId: peerId, sdp: offer });
      } else if (msg.event === 'rtc:offer') {
        const fromId = String(msg.payload.fromPeerId || '');
        const fromName = String(msg.payload.fromDisplayName || 'Participant');
        const pc = getOrCreatePeer(fromId, fromName);
        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({ type: 'rtc:answer', targetPeerId: fromId, sdp: answer });
      } else if (msg.event === 'rtc:answer') {
        const fromId = String(msg.payload.fromPeerId || '');
        const pc = peersRef.current.get(fromId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp as RTCSessionDescriptionInit));
        }
      } else if (msg.event === 'rtc:ice') {
        const fromId = String(msg.payload.fromPeerId || '');
        const pc = peersRef.current.get(fromId);
        if (pc && msg.payload.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate as RTCIceCandidateInit)).catch(() => {});
        }
      } else if (msg.event === 'rtc:peer_left') {
        const peerId = String(msg.payload.peerId || '');
        const pc = peersRef.current.get(peerId);
        if (pc) pc.close();
        peersRef.current.delete(peerId);
        setRemoteStreams((prev) => {
          const next = { ...prev };
          delete next[peerId];
          return next;
        });
      } else if (msg.event === 'ai:admitted') {
        notify('MetaMate AI joined the meeting room and is introducing itself live!', 'success');
      } else if (msg.event === 'ai:audio_out') {
        playPcm24k(String(msg.payload.data || ''));
      } else if (msg.event === 'ai:interrupted') {
        flushPlayback();
        setInterimAgent('');
        setRoom((prev) => (prev ? { ...prev, aiState: prev.paused || prev.humanTakeover || prev.status === 'Ended' ? 'Idle' : 'Listening' } : prev));
      } else if (msg.event === 'ai:turn_complete') {
        setRoom((prev) => (prev && prev.status === 'Active' ? { ...prev, aiState: 'Listening' } : prev));
      } else if (msg.event === 'transcript:interim') {
        if (msg.payload.speakerRole === 'prospect') setInterimProspect(String(msg.payload.text || ''));
        else setInterimAgent(String(msg.payload.text || ''));
      } else if (msg.event === 'transcript:turn') {
        const turn = msg.payload as unknown as TranscriptEntry;
        if (turn.speakerRole === 'prospect') setInterimProspect('');
        else setInterimAgent('');
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                transcripts: prev.transcripts.some((t) => t.id === turn.id)
                  ? prev.transcripts
                  : [...prev.transcripts, turn],
              }
            : prev
        );
      } else if (msg.event === 'room:chat') {
        const c = msg.payload as unknown as ChatEntry;
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                chatMessages: prev.chatMessages.some((x) => x.id === c.id)
                  ? prev.chatMessages
                  : [...prev.chatMessages, c],
              }
            : prev
        );
      } else if (msg.event === 'rag:cited') {
        const sources = (msg.payload.sources || []) as RagCitation[];
        setRoom((prev) => (prev ? { ...prev, ragSources: sources } : prev));
      } else if (msg.event === 'screen:analyzed') {
        const analysis = msg.payload.analysis as ScreenSummary | undefined;
        if (analysis) {
          setRoom((prev) => (prev ? { ...prev, latestScreen: analysis } : prev));
        }
      } else if (msg.event === 'demo:stage_update') {
        const stage = (msg.payload as unknown as LiveDemoStageState | null) || null;
        setRoom((prev) => (prev ? { ...prev, demoStage: stage } : prev));
      } else if (msg.event === 'room:domain_crawling') {
        const domain = msg.payload.websiteUrl ? String(msg.payload.websiteUrl) : null;
        setRoom((prev) => (prev ? { ...prev, crawlingDomain: domain } : prev));
        if (domain) {
          notify(`MetaMate is crawling & learning ${domain} live...`, 'info');
        }
      } else if (msg.event === 'room:domain_learned') {
        const learned = msg.payload.company as LearnedCompanySnapshot | undefined;
        if (learned) {
          notify(`MetaMate learned ${learned.name} (${learned.websiteUrl}) live and opened it on screen!`, 'success');
        }
      } else if (msg.event === 'room:language_updated') {
        const nextLang = String(msg.payload.language || '');
        if (nextLang) {
          setRoom((prev) => (prev ? { ...prev, language: nextLang } : prev));
          notify(`AI spoken language switched to ${nextLang}.`, 'info');
        }
      } else if (msg.event === 'specialist:joined' || msg.event === 'specialist:activated') {
        const spec = msg.payload as unknown as SpecialistAgentState;
        setRoom((prev) => (prev ? { ...prev, specialistAgent: spec } : prev));
        notify(`${spec.agentName} joined to assist with ${spec.triggeredTopic || spec.specialty}.`, 'info');
      } else if (msg.event === 'human:requested') {
        const req = msg.payload as unknown as HumanJoinRequestRecord;
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                humanRequests: [req, ...(prev.humanRequests || []).filter((x) => x.id !== req.id)],
              }
            : prev
        );
        notify(`Panel Center ringing — ${req.requestedBy} requested a human specialist.`, 'info');
      } else if (msg.event === 'human:request_resolved') {
        const req = msg.payload as unknown as HumanJoinRequestRecord;
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                humanRequests: (prev.humanRequests || []).map((x) => (x.id === req.id ? req : x)),
              }
            : prev
        );
        notify(`Panel Center ${req.status.toLowerCase()} the human join request.`, 'info');
      } else if (msg.event === 'report:generating') {
        setIsGeneratingReport(true);
      } else if (msg.event === 'report:ready') {
        setIsGeneratingReport(false);
        setFinalReport((msg.payload.report as FinalReport) || null);
        notify('Post-meeting AI sales report generated and saved.', 'success');
      } else if (msg.event === 'report:emailed') {
        setIsGeneratingReport(false);
        if (msg.payload.report) {
          setFinalReport(msg.payload.report as FinalReport);
        }
        const dispatch = (msg.payload.emailDispatch as EmailDispatchRecord) || null;
        setEmailedReportDispatch(dispatch);
        if (dispatch) {
          notify(
            dispatch.deliveryStatus === 'Sent'
              ? `Post-meeting report emailed automatically to ${dispatch.recipients.join(', ')}.`
              : `Post-meeting report saved to email outbox (${dispatch.recipients.join(', ')}).`,
            'success'
          );
        }
        if (endedLocallyRef.current) {
          if (closeFallbackTimerRef.current) {
            window.clearTimeout(closeFallbackTimerRef.current);
            closeFallbackTimerRef.current = null;
          }
          setTabCloseAttempted(true);
          try {
            window.close();
          } catch {
            // Browsers block closing tabs not opened via script; confirmation screen remains visible
          }
        }
      } else if (msg.event === 'session:error') {
        const errText = String(msg.payload.error || 'Meeting room error.');
        if (!didJoinRoom) {
          setJoining(false);
          setJoinError(errText);
        }
        notify(errText, 'error');
      }
    };
  };

  // Attach local video stream whenever ref mounts
  useEffect(() => {
    if (joined && camOn && localVideoRef.current && localMediaStreamRef.current) {
      localVideoRef.current.srcObject = localMediaStreamRef.current;
    }
  }, [joined, camOn]);

  const handleToggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    if (localMediaStreamRef.current) {
      localMediaStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
    }
    sendWs({ type: 'media_state', micOn: next });
  };

  const handleToggleCam = async () => {
    const next = !camOn;
    if (next && localMediaStreamRef.current && localMediaStreamRef.current.getVideoTracks().length === 0) {
      try {
        const vid = await navigator.mediaDevices.getUserMedia({ video: true });
        const track = vid.getVideoTracks()[0];
        localMediaStreamRef.current.addTrack(track);
        if (localVideoRef.current) localVideoRef.current.srcObject = localMediaStreamRef.current;
      } catch {
        notify('Camera permission denied.', 'error');
        return;
      }
    } else if (localMediaStreamRef.current) {
      localMediaStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
    }
    setCamOn(next);
    sendWs({ type: 'media_state', camOn: next });
  };

  // Share screen to both peers AND Gemini Live API (with pixel-diff change detection)
  const captureAndSendScreenFrame = useCallback(
    (force = false) => {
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
      if (prevScreenPixelsRef.current && prevScreenPixelsRef.current.length === pixels.length) {
        let changed = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const d =
            Math.abs(pixels[i] - prevScreenPixelsRef.current[i]) +
            Math.abs(pixels[i + 1] - prevScreenPixelsRef.current[i + 1]) +
            Math.abs(pixels[i + 2] - prevScreenPixelsRef.current[i + 2]);
          if (d > 42) changed++;
        }
        changePct = (changed / (160 * 90)) * 100;
      }
      if (!force && changePct < 5.5) return;
      prevScreenPixelsRef.current = new Uint8ClampedArray(pixels);

      const cap = document.createElement('canvas');
      const aspect = video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      cap.width = 960;
      cap.height = Math.round(960 / aspect);
      const cCtx = cap.getContext('2d');
      if (!cCtx) return;
      cCtx.drawImage(video, 0, 0, cap.width, cap.height);
      const jpegDataUrl = cap.toDataURL('image/jpeg', 0.72);
      sendWs({
        type: 'video_frame',
        data: jpegDataUrl,
        changePercent: Number(changePct.toFixed(1)),
        runAnalysis: true,
      });
    },
    [sendWs]
  );

  const handleToggleScreenShare = async () => {
    if (screenSharing) {
      if (screenIntervalRef.current) window.clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
      prevScreenPixelsRef.current = null;
      setScreenSharing(false);
      sendWs({ type: 'media_state', screenSharing: false });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 10 } },
        audio: false,
      });
      screenStreamRef.current = stream;
      setScreenSharing(true);
      sendWs({ type: 'media_state', screenSharing: true });
      stream.getVideoTracks()[0].onended = () => {
        if (screenIntervalRef.current) window.clearInterval(screenIntervalRef.current);
        screenIntervalRef.current = null;
        setScreenSharing(false);
        sendWs({ type: 'media_state', screenSharing: false });
      };

      window.setTimeout(() => {
        if (screenVideoRef.current && screenStreamRef.current) {
          screenVideoRef.current.srcObject = screenStreamRef.current;
          void screenVideoRef.current.play();
        }
      }, 100);
      window.setTimeout(() => captureAndSendScreenFrame(true), 900);
      screenIntervalRef.current = window.setInterval(() => captureAndSendScreenFrame(false), 3000);
      notify('Shared screen connected directly to MetaMate AI live vision.', 'success');
    } catch {
      notify('Screen share cancelled.', 'info');
    }
  };

  const handleCopyInviteLink = () => {
    const shareUrl =
      room?.shareUrl && /^https?:\/\//i.test(room.shareUrl)
        ? room.shareUrl
        : `${window.location.origin.replace('://ais-dev-', '://ais-pre-')}/meet/${roomCode}`;
    void navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    notify('Copied shareable meeting room link!', 'success');
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleAttemptCloseTab = () => {
    setTabCloseAttempted(true);
    try {
      window.close();
    } catch {
      // ignore browser restriction
    }
  };

  const handleEndMeeting = () => {
    endedLocallyRef.current = true;
    setClientCallEnded(true);
    stopAllMedia();
    sendWs({
      type: 'end_meeting',
      endedBy: displayName.trim() || 'Meeting Host',
      clientSideEnd: true,
    });
    setIsGeneratingReport(true);
    if (closeFallbackTimerRef.current) {
      window.clearTimeout(closeFallbackTimerRef.current);
    }
    closeFallbackTimerRef.current = window.setTimeout(() => {
      setIsGeneratingReport(false);
      handleAttemptCloseTab();
    }, 5500);
  };

  if (loadingRoom) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
        <div className="bg-white border border-neutral-200 rounded-2xl p-8 max-w-md w-full text-center space-y-2">
          <p className="text-xs font-mono uppercase text-[#FF6B1A] font-semibold">MetaMate Live Room</p>
          <h1 className="text-xl font-bold text-[#0A0A0A]">Loading meeting room {roomCode}...</h1>
        </div>
      </div>
    );
  }

  if (roomError || !room) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
        <div className="bg-white border border-neutral-200 rounded-2xl p-8 max-w-md w-full text-center space-y-4">
          <AlertTriangle className="w-8 h-8 text-[#FF6B1A] mx-auto" />
          <h1 className="text-xl font-bold text-[#0A0A0A]">Meeting Room Unavailable</h1>
          <p className="text-sm text-neutral-600">{roomError || 'This room code does not exist.'}</p>
          <Link
            to="/dashboard/live-console"
            className="inline-flex items-center justify-center px-4 py-2.5 text-sm font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg"
          >
            Back to Live Meeting Console
          </Link>
        </div>
      </div>
    );
  }

  // PRE-JOIN LOBBY (or Meeting Finished screen if room has already ended)
  if (!joined) {
    if (room.status === 'Ended') {
      return (
        <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
          <div className="bg-white border border-neutral-200 rounded-2xl p-8 max-w-lg w-full text-center space-y-5">
            <div className="w-12 h-12 rounded-full bg-neutral-100 border border-neutral-200 flex items-center justify-center mx-auto">
              <PhoneOff className="w-5 h-5 text-neutral-700" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-mono uppercase tracking-wider text-neutral-500 font-semibold">
                MetaMate Live Room · {room.roomCode}
              </p>
              <h1 className="text-2xl font-bold text-[#0A0A0A]">Meeting Finished</h1>
              <p className="text-sm text-neutral-600">{room.meetingTitle}</p>
            </div>
            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-xl text-xs text-neutral-700 space-y-1">
              <p className="font-semibold text-[#0A0A0A]">
                {room.endReason || 'This meeting session has ended.'}
              </p>
              {room.endedAt && (
                <p className="font-mono text-[11px] text-neutral-500">
                  Finished at {new Date(room.endedAt).toLocaleString()}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link
                to="/dashboard/reports"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg"
              >
                <FileText className="w-4 h-4 text-[#FF6B1A]" />
                <span>View Post-Meeting Report</span>
              </Link>
              <Link
                to="/dashboard/meetings"
                className="inline-flex items-center justify-center px-4 py-2.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
              >
                Back to Meetings
              </Link>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
        <div className="bg-white border border-neutral-200 rounded-2xl p-8 max-w-xl w-full space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-mono uppercase tracking-wider text-[#FF6B1A] font-semibold">
                MetaMate Live Meeting Room · {room.roomCode}
              </p>
              <h1 className="text-2xl font-bold text-[#0A0A0A] mt-1">{room.meetingTitle}</h1>
              <p className="text-sm text-neutral-600 mt-1">
                AI Attendee Ready: <strong>MetaMate AI ({room.role})</strong> · Product Knowledge:{' '}
                <strong>{room.companyName}</strong>
              </p>
            </div>
            {!isExternalGuest && (
              <Link
                to="/dashboard/live-console"
                className="text-xs font-semibold text-neutral-600 hover:text-[#0A0A0A] whitespace-nowrap"
              >
                Console &rarr;
              </Link>
            )}
          </div>

          <FemalePresenter3D
            displayName={room.aiParticipant.displayName}
            voiceName={room.voiceName}
            statusLabel="3D Live Video Presenter · Ready to Join"
            admitted={false}
            isSpeaking={false}
            isListening={true}
            compact={false}
            initialPreset="portrait"
            initialTheme="executive"
          />

          <div className="space-y-4 pt-2 border-t border-neutral-200">
            <div>
              <label className="block text-xs font-mono uppercase text-neutral-500 mb-1.5">Your Display Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Enter your name"
                className="w-full px-3.5 py-2.5 text-sm bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setMicOn((v) => !v)}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                  micOn
                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                    : 'bg-white text-neutral-700 border-neutral-300'
                }`}
              >
                {micOn ? <Mic className="w-4 h-4 text-[#FF6B1A]" /> : <MicOff className="w-4 h-4" />}
                <span>{micOn ? 'Microphone ON' : 'Microphone OFF'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCamOn((v) => !v)}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                  camOn
                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                    : 'bg-white text-neutral-700 border-neutral-300'
                }`}
              >
                {camOn ? <Video className="w-4 h-4 text-[#FF6B1A]" /> : <VideoOff className="w-4 h-4" />}
                <span>{camOn ? 'Camera ON' : 'Camera OFF'}</span>
              </button>
            </div>

            <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs text-neutral-600 leading-relaxed">
              <strong>Real Bidirectional Voice &amp; Screen Intelligence:</strong> Once you join and click{' '}
              <strong>Admit MetaMate</strong>, MetaMate AI enters as a live attendee, introduces itself aloud via
              Gemini Live, listens to all participants, sees your shared screen, answers product questions with RAG
              citations, and generates a post-meeting report automatically.
            </div>

            {joinError && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{joinError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={joining}
                onClick={() => void handleJoinRoom()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors disabled:opacity-60"
              >
                {joining ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Joining Meeting...</span>
                  </>
                ) : (
                  <span>Join Meeting Now</span>
                )}
              </button>
              <button
                type="button"
                onClick={handleCopyInviteLink}
                className="inline-flex items-center gap-1.5 px-4 py-3 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
              >
                {copiedLink ? <Check className="w-4 h-4 text-green-700" /> : <Copy className="w-4 h-4" />}
                <span>{copiedLink ? 'Copied' : 'Copy Invite Link'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const aiAdmitted = room.aiAdmissionStatus === 'Connected';
  const aiWaiting = room.aiAdmissionStatus === 'Waiting Room';
  const isMeetingFinished = room.status === 'Ended';
  const isAiSpeaking = !isMeetingFinished && (aiSpeakingNow || room.aiState === 'Speaking');
  const remoteEntries = Object.entries(remoteStreams);
  const activeRingingRequest = (room.humanRequests || []).find((r) => r.status === 'Ringing') || null;
  const specialistAgent = room.specialistAgent?.active ? room.specialistAgent : null;

  // Client-side End Call -> Auto-Report Email + Close Tab Confirmation View
  if (clientCallEnded) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
        <div className="bg-white border border-neutral-200 rounded-2xl p-8 max-w-xl w-full space-y-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#0A0A0A] text-white flex items-center justify-center shrink-0">
              {isGeneratingReport ? (
                <Loader2 className="w-5 h-5 text-[#FF6B1A] animate-spin" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-[#FF6B1A]" />
              )}
            </div>
            <div>
              <p className="text-xs font-mono uppercase tracking-wider text-[#FF6B1A] font-semibold">
                Client Call Ended · {room.roomCode}
              </p>
              <h1 className="text-2xl font-bold text-[#0A0A0A] mt-0.5">
                {isGeneratingReport
                  ? 'Finalizing Call & Sending Report Automatically...'
                  : 'Call Ended & Report Emailed Automatically'}
              </h1>
              <p className="text-sm text-neutral-600 mt-1">
                {tabCloseAttempted
                  ? 'Your browser prevented automatic script closing of this tab. Your meeting report has already been saved and emailed.'
                  : 'Generating your structured post-meeting report and emailing all registered attendees...'}
              </p>
            </div>
          </div>

          {finalReport && (
            <div className="p-4 bg-[#FAFAFA] border border-neutral-200 rounded-xl space-y-2 text-xs">
              <p className="font-mono uppercase text-[10px] text-neutral-500 font-semibold">
                Executive Summary
              </p>
              <p className="text-neutral-800 leading-relaxed">{finalReport.executiveSummary}</p>
            </div>
          )}

          {emailedReportDispatch && (
            <div className="p-4 bg-[#FFF4ED] border border-[#FF6B1A]/40 rounded-xl space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#0A0A0A]">
                  <Mail className="w-4 h-4 text-[#FF6B1A]" />
                  <span>Automated Email Dispatch ({emailedReportDispatch.deliveryStatus})</span>
                </span>
                <span className="font-mono text-[10px] text-neutral-600">
                  {new Date(emailedReportDispatch.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <p className="text-neutral-700 font-mono">
                Recipients: {emailedReportDispatch.recipients.join(', ')}
              </p>
              <p className="text-neutral-600">
                {emailedReportDispatch.deliveryStatus === 'Sent'
                  ? 'Delivered via SMTP'
                  : emailedReportDispatch.errorMessage || 'Saved in persistent Workspace Email Outbox'}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleAttemptCloseTab}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg"
            >
              <X className="w-4 h-4" />
              <span>Close Tab Now</span>
            </button>
            {!isExternalGuest && (
              <>
                <Link
                  to="/dashboard/reports"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg"
                >
                  <FileText className="w-4 h-4 text-[#FF6B1A]" />
                  <span>View Full Reports</span>
                </Link>
                <Link
                  to="/dashboard/meetings"
                  className="inline-flex items-center justify-center px-4 py-2.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
                >
                  Back to Meetings
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex flex-col">
      {/* Top Room Header */}
      <header className="bg-white border-b border-neutral-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0A0A0A] text-white flex items-center justify-center font-bold text-sm shrink-0">
            M
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-[#0A0A0A] truncate">{room.meetingTitle}</h1>
            <p className="text-[11px] font-mono text-neutral-500">
              Room {room.roomCode} · {room.companyName} ·{' '}
              {isMeetingFinished ? 'Meeting Finished' : `Gemini Live (${room.geminiStatus})`}
              {room.latencyMs && !isMeetingFinished ? ` · ${room.latencyMs}ms` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isMeetingFinished && (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-xs text-[#0A0A0A]">
              <Globe className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
              <select
                aria-label="AI Spoken Language"
                value={room.language || 'English (US)'}
                onChange={(e) => sendWs({ type: 'set_language', language: e.target.value })}
                className="bg-transparent text-xs font-medium text-[#0A0A0A] focus:outline-none pr-1"
              >
                {SPEECH_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono bg-[#FAFAFA] border border-neutral-200 rounded-md text-[#0A0A0A]">
            <Users className="w-3.5 h-3.5 text-[#FF6B1A]" />
            <span>
              {isMeetingFinished
                ? 'Call Ended'
                : `${room.participants.length + (aiAdmitted ? 1 : 0) + (specialistAgent ? 1 : 0)} in call`}
            </span>
          </span>
          {!isExternalGuest && !isMeetingFinished && (
            <button
              type="button"
              onClick={handleCopyInviteLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-green-700" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'Link Copied' : 'Invite Participant'}</span>
            </button>
          )}
          {!isExternalGuest && (
            <Link
              to="/dashboard/live-console"
              className="px-3 py-1.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
            >
              Operator Console
            </Link>
          )}
        </div>
      </header>

      {/* Cross-Participant Meeting Finished Banner */}
      {isMeetingFinished && (
        <div
          data-testid="meeting-finished-banner"
          className="bg-[#0A0A0A] text-white px-5 py-4 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-red-600/20 border border-red-500/40 flex items-center justify-center shrink-0">
              <PhoneOff className="w-4 h-4 text-red-400" />
            </div>
            <div>
              <p className="text-sm font-bold">Meeting Finished</p>
              <p className="text-xs text-neutral-300">
                {room.endReason || `Ended by ${room.endedBy || 'Host'}`}{' '}
                {room.endedAt ? `· ${new Date(room.endedAt).toLocaleTimeString()}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/dashboard/reports"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#FF6B1A] hover:bg-[#E55A0F] text-white rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>View Post-Meeting Report</span>
            </Link>
            <Link
              to="/dashboard/meetings"
              className="px-3.5 py-2 text-xs font-semibold bg-neutral-800 hover:bg-neutral-700 text-white rounded-lg"
            >
              Back to Meetings
            </Link>
          </div>
        </div>
      )}

      {/* Google-Meet-Style Waiting Room Admission Banner for MetaMate AI */}
      {aiWaiting && room.status === 'Active' && (
        <div className="bg-white border-b border-neutral-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-[#FF6B1A]/10 border border-[#FF6B1A]/30 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-[#FF6B1A]" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#0A0A0A]">
                {room.aiParticipant.displayName} wants to join this meeting
              </p>
              <p className="text-xs text-neutral-600">
                Transparent AI participant · Will introduce itself aloud upon admission
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => sendWs({ type: 'deny_ai' })}
              className="px-3.5 py-2 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
            >
              Deny
            </button>
            <button
              type="button"
              onClick={() => sendWs({ type: 'admit_ai' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Admit MetaMate</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Meeting Stage + Live Side Panel */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 gap-5 p-5 max-w-[1600px] w-full mx-auto">
        {/* Left 8 Columns: MetaMate Live Demo Stage + Shared Screen + Participant Tiles */}
        <div className="xl:col-span-8 flex flex-col gap-4">
          {/* Live Domain Crawling Banner */}
          {room.crawlingDomain && (
            <div className="bg-white border-2 border-[#FF6B1A] rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Loader2 className="w-4 h-4 text-[#FF6B1A] animate-spin shrink-0" />
                <div>
                  <p className="font-bold text-[#0A0A0A]">
                    MetaMate Product Intelligence is crawling &amp; learning{' '}
                    <span className="font-mono text-[#FF6B1A]">{room.crawlingDomain}</span> live...
                  </p>
                  <p className="text-neutral-600">
                    Extracting products, features, workflows &amp; pricing — MetaMate will present and speak right away.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Always-Ready In-Meeting Self-Sell Demo & Instant Domain Intelligence Bar */}
          {room.status === 'Active' && (showDomainBar || !room.demoStage?.active) && (
            <div className="bg-white border border-neutral-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  sendWs({
                    type: 'present_demo',
                    startTour: true,
                    tourStep: 0,
                    askAiToNarrate: aiAdmitted,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg shrink-0"
              >
                <Presentation className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Start MetaMate Self-Sell Demo</span>
              </button>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleaned = domainInput.trim();
                  if (!cleaned) return;
                  flushPlayback();
                  sendWs({ type: 'learn_domain', websiteUrl: cleaned });
                  setDomainInput('');
                  setShowDomainBar(false);
                }}
                className="flex-1 min-w-[240px] flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <Globe className="w-3.5 h-3.5 text-[#FF6B1A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={domainInput}
                    onChange={(e) => setDomainInput(e.target.value)}
                    placeholder="Ask about any company domain live (e.g. zoho.com, stripe.com, keka.com)..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!domainInput.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg disabled:opacity-45 shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Learn Live</span>
                </button>
              </form>
            </div>
          )}

          {/* MetaMate AI Live Interactive Self-Sell & Product Intelligence Presentation Stage */}
          {room.demoStage?.active && (
            <div className="bg-white border-2 border-[#0A0A0A] rounded-xl overflow-hidden">
              {/* Presenter Header */}
              <div className="px-4 py-3 bg-[#0A0A0A] text-white flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#FF6B1A] shrink-0 animate-pulse" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">
                      MetaMate AI is presenting: {room.demoStage.title}
                    </p>
                    <p className="text-[11px] text-neutral-300 truncate">{room.demoStage.subtitle}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  {room.demoStage.mode === 'metamate_live_app' &&
                    typeof room.demoStage.tourStep === 'number' &&
                    typeof room.demoStage.tourTotal === 'number' && (
                      <div className="inline-flex items-center gap-1 bg-neutral-900 border border-neutral-700 rounded-md px-1.5 py-0.5 mr-1">
                        <button
                          type="button"
                          disabled={room.demoStage.tourStep <= 0}
                          onClick={() =>
                            sendWs({
                              type: 'present_demo',
                              tourStep: Math.max(0, (room.demoStage?.tourStep ?? 1) - 1),
                              askAiToNarrate: aiAdmitted,
                            })
                          }
                          className="px-1.5 py-0.5 text-[11px] font-semibold text-neutral-200 hover:text-white disabled:opacity-35"
                        >
                          Prev
                        </button>
                        <span className="text-[10px] font-mono text-neutral-300 px-1">
                          Tour {room.demoStage.tourStep + 1}/{room.demoStage.tourTotal}
                        </span>
                        <button
                          type="button"
                          disabled={room.demoStage.tourStep >= room.demoStage.tourTotal - 1}
                          onClick={() =>
                            sendWs({
                              type: 'present_demo',
                              tourStep: Math.min(
                                (room.demoStage?.tourTotal ?? 5) - 1,
                                (room.demoStage?.tourStep ?? 0) + 1
                              ),
                              askAiToNarrate: aiAdmitted,
                            })
                          }
                          className="px-1.5 py-0.5 text-[11px] font-semibold text-[#FF6B1A] hover:text-white disabled:opacity-35"
                        >
                          Next Step →
                        </button>
                      </div>
                    )}
                  {aiAdmitted && (
                    <button
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'present_demo',
                          moduleKey: room.demoStage?.moduleKey || 'overview',
                          tourStep: room.demoStage?.tourStep ?? undefined,
                          askAiToNarrate: true,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#FF6B1A] hover:bg-[#E55A0F] text-white rounded-md"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Walk Me Through This</span>
                    </button>
                  )}
                  <Link
                    to={room.demoStage.routePath}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-white rounded-md"
                  >
                    <span>Full Tab</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => sendWs({ type: 'close_demo' })}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded-md"
                    title="Close Presentation"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Live Module Switcher Bar (Interactive Self-Sell Demo Tabs + Learned Domains) */}
              <div className="px-3 py-2 bg-[#FAFAFA] border-b border-neutral-200 flex items-center gap-1.5 overflow-x-auto">
                {(room.learnedCompanies || []).map((co) => {
                  const isSelected =
                    room.demoStage?.mode === 'crawled_company_showcase' &&
                    room.demoStage?.companySnapshot?.id === co.id;
                  return (
                    <button
                      key={co.id}
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'present_demo',
                          moduleKey: 'crawled_company',
                          companyId: co.id,
                          askAiToNarrate: false,
                        })
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border whitespace-nowrap transition-colors ${
                        isSelected
                          ? 'bg-[#FF6B1A] text-white border-[#FF6B1A]'
                          : 'bg-white text-[#0A0A0A] border-[#FF6B1A]/40 hover:border-[#FF6B1A]'
                      }`}
                    >
                      <Globe className="w-3 h-3" />
                      <span>{co.name}</span>
                    </button>
                  );
                })}
                {DEMO_STAGE_TABS.map((tab) => {
                  const isSelected =
                    room.demoStage?.mode === 'metamate_live_app' && room.demoStage?.moduleKey === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'present_demo',
                          moduleKey: tab.key,
                          askAiToNarrate: false,
                        })
                      }
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border whitespace-nowrap transition-colors ${
                        isSelected
                          ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                          : 'bg-white text-neutral-700 border-neutral-200 hover:border-[#0A0A0A]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Stage Viewport: Crawled Domain Live Dossier OR Real Interactive MetaMate Dashboard */}
              {room.demoStage.mode === 'crawled_company_showcase' && room.demoStage.companySnapshot ? (
                <div className="p-5 space-y-4 bg-white max-h-[540px] overflow-y-auto">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-neutral-200">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#FF6B1A]/10 text-[#FF6B1A] font-semibold">
                          {room.demoStage.companySnapshot.alreadyIndexed ? 'Indexed Knowledge Base' : 'Crawled Live Just Now'}
                        </span>
                        <span className="text-[11px] font-mono text-neutral-500">
                          {room.demoStage.companySnapshot.industry}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-[#0A0A0A]">{room.demoStage.companySnapshot.name}</h3>
                      <a
                        href={room.demoStage.companySnapshot.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-mono text-[#FF6B1A] hover:underline"
                      >
                        <span>{room.demoStage.companySnapshot.websiteUrl}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'present_demo',
                          moduleKey: 'product_intelligence',
                          askAiToNarrate: false,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg"
                    >
                      <Presentation className="w-3.5 h-3.5 text-[#FF6B1A]" />
                      <span>Open in Live MetaMate App</span>
                    </button>
                  </div>

                  <p className="text-xs text-neutral-700 leading-relaxed">
                    {room.demoStage.companySnapshot.overview}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {room.demoStage.companySnapshot.features.length > 0 && (
                      <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2">
                        <p className="text-[10px] font-mono uppercase text-neutral-500 font-semibold">
                          Key Capabilities &amp; Features
                        </p>
                        <ul className="space-y-1.5 text-xs">
                          {room.demoStage.companySnapshot.features.slice(0, 5).map((f, idx) => (
                            <li key={idx} className="text-neutral-700">
                              <strong className="text-[#0A0A0A]">{f.name}:</strong> {f.description}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="space-y-3.5">
                      {room.demoStage.companySnapshot.pricingPlans.length > 0 && (
                        <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-2">
                          <p className="text-[10px] font-mono uppercase text-neutral-500 font-semibold">
                            Pricing &amp; Plans Extracted
                          </p>
                          <div className="space-y-1.5 text-xs">
                            {room.demoStage.companySnapshot.pricingPlans.slice(0, 3).map((p, idx) => (
                              <div key={idx} className="text-neutral-700">
                                <strong className="text-[#0A0A0A]">{p.name}</strong> ({p.billingModel}) —{' '}
                                {p.targetSegment}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {room.demoStage.companySnapshot.integrations.length > 0 && (
                        <div className="p-3.5 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-1.5">
                          <p className="text-[10px] font-mono uppercase text-neutral-500 font-semibold">
                            Integrations &amp; APIs
                          </p>
                          <p className="text-xs text-neutral-700">
                            {room.demoStage.companySnapshot.integrations.join(' · ')}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Instant Follow-Up Prompts Directly Inside the Meeting */}
                  <div className="pt-3 border-t border-neutral-200 flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-mono uppercase text-neutral-500 font-semibold mr-1">
                      Ask MetaMate Live:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'chat_message',
                          text: `Summarize ${room.demoStage?.companySnapshot?.name}'s key strengths and pricing for us.`,
                          speaker: displayName,
                          addressAi: true,
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-[#FAFAFA] hover:bg-neutral-100 border border-neutral-200 rounded-md text-[#0A0A0A]"
                    >
                      Summarize Strengths &amp; Pricing
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'chat_message',
                          text: `How would MetaMate run an autonomous product demo for ${room.demoStage?.companySnapshot?.name}?`,
                          speaker: displayName,
                          addressAi: true,
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-[#FAFAFA] hover:bg-neutral-100 border border-neutral-200 rounded-md text-[#0A0A0A]"
                    >
                      How MetaMate Demos This
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendWs({
                          type: 'present_demo',
                          startTour: true,
                          tourStep: 0,
                          askAiToNarrate: aiAdmitted,
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold bg-[#FF6B1A]/10 hover:bg-[#FF6B1A]/20 border border-[#FF6B1A]/30 rounded-md text-[#FF6B1A]"
                    >
                      Show Live MetaMate Tool Tour →
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-[#FAFAFA]">
                  <div className="h-[460px] w-full bg-white">
                    <iframe
                      key={room.demoStage.routePath}
                      src={room.demoStage.routePath}
                      title={room.demoStage.title}
                      className="w-full h-full border-0"
                    />
                  </div>
                  {room.demoStage.highlights.length > 0 && (
                    <div className="px-4 py-2.5 border-t border-neutral-200 bg-[#FAFAFA] flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-neutral-700">
                      {room.demoStage.highlights.slice(0, 3).map((h, i) => (
                        <span key={i} className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#FF6B1A] shrink-0" />
                          <span>{h}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Active Shared Screen Stage */}
          {screenSharing && (
            <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-neutral-200 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0A0A0A] flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-[#FF6B1A]" />
                  <span>You are presenting your screen (MetaMate AI live vision active)</span>
                </span>
                <button
                  type="button"
                  onClick={() => captureAndSendScreenFrame(true)}
                  className="px-2.5 py-1 text-[11px] font-semibold border border-neutral-300 rounded-md hover:bg-neutral-50"
                >
                  Analyze Frame Now
                </button>
              </div>
              <div className="aspect-video bg-[#0A0A0A] flex items-center justify-center">
                <video ref={screenVideoRef} muted autoPlay playsInline className="w-full h-full object-contain" />
              </div>
              {room.latestScreen?.pageSummary && (
                <div className="px-4 py-3 bg-[#FAFAFA] border-t border-neutral-200 text-xs space-y-1">
                  <p className="font-semibold text-[#0A0A0A]">
                    MetaMate Screen Vision: {room.latestScreen.activeApplication} — {room.latestScreen.detectedWorkflow}
                  </p>
                  <p className="text-neutral-700">{room.latestScreen.pageSummary}</p>
                </div>
              )}
            </div>
          )}

          {/* Participant Video / Audio Grid */}
          <div className={`grid grid-cols-1 ${room.demoStage?.active ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2'} gap-4`}>
            {/* MetaMate AI Live 3D Female Video Presenter Tile */}
            <FemalePresenter3D
              displayName={room.aiParticipant.displayName}
              voiceName={room.voiceName}
              statusLabel={
                isMeetingFinished
                  ? 'Meeting Finished'
                  : !aiAdmitted
                    ? room.aiAdmissionStatus
                    : room.humanTakeover
                      ? 'Human Takeover Active'
                      : room.paused
                        ? 'Paused by Operator'
                        : room.muted
                          ? 'Muted'
                          : isAiSpeaking
                            ? 'Speaking Live'
                            : 'Listening Live (Gemini Live)'
              }
              admitted={!isMeetingFinished && aiAdmitted}
              isSpeaking={isAiSpeaking}
              isListening={!isMeetingFinished && aiAdmitted && !isAiSpeaking && !room.paused && !room.humanTakeover}
              isPresentingDemo={!isMeetingFinished && Boolean(room.demoStage?.active)}
              isMuted={room.muted}
              isPaused={isMeetingFinished || room.paused || room.humanTakeover}
              listenerRms={isMeetingFinished ? 0 : localRms}
              getAnalyser={() => outputAnalyserRef.current}
              initialPreset="portrait"
              initialTheme="executive"
            />

            {/* New Technical Specialist AI Agent Card (Auto-Entered on Deep Technical Topics) */}
            {specialistAgent && (
              <div
                data-testid="technical-specialist-tile"
                className="relative aspect-video bg-[#0A0A0A] text-white border-2 border-[#FF6B1A] rounded-xl overflow-hidden flex flex-col justify-between p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-[#FF6B1A] font-semibold">
                    <Cpu className="w-3.5 h-3.5" />
                    <span>Technical Specialist AI Entered</span>
                  </span>
                  <span className="text-[10px] font-mono text-neutral-400">
                    {specialistAgent.joinedAt
                      ? new Date(specialistAgent.joinedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                      : 'Live'}
                  </span>
                </div>

                <div className="space-y-1.5 my-auto py-2">
                  <div className="w-11 h-11 rounded-xl bg-[#FF6B1A]/15 border border-[#FF6B1A] flex items-center justify-center">
                    <Cpu className="w-5 h-5 text-[#FF6B1A]" />
                  </div>
                  <p className="text-sm font-bold text-white">{specialistAgent.agentName}</p>
                  <p className="text-xs text-neutral-300 line-clamp-2">
                    Topic: {specialistAgent.triggeredTopic || specialistAgent.specialty}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-300 pt-2 border-t border-neutral-800">
                  <span>Triggered by {specialistAgent.triggeredBy}</span>
                  <span className="text-[#FF6B1A]">Architecture &amp; Security</span>
                </div>
              </div>
            )}

            {/* Local Participant Tile */}
            <div className="relative aspect-video bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col items-center justify-center">
              {camOn ? (
                <video ref={localVideoRef} muted autoPlay playsInline className="w-full h-full object-cover" />
              ) : (
                <div className="text-center p-6">
                  <div className="w-14 h-14 rounded-full bg-[#FAFAFA] border border-neutral-300 flex items-center justify-center text-lg font-bold text-[#0A0A0A] mx-auto mb-2">
                    {(displayName.trim()[0] || 'Y').toUpperCase()}
                  </div>
                  <p className="text-sm font-semibold text-[#0A0A0A]">
                    {displayName} (You){isHumanSpecialistRole ? ' · Human Specialist' : ''}
                  </p>
                  <p className="text-xs text-neutral-500 mt-0.5">{micOn ? 'Microphone Active' : 'Muted'}</p>
                  {/* Live mic level meter */}
                  <div className="mt-3 w-36 h-1.5 bg-neutral-100 rounded-full overflow-hidden mx-auto">
                    <div
                      className="h-full bg-[#FF6B1A] transition-[width] duration-75"
                      style={{ width: `${Math.min(100, Math.round(localRms * 420))}%` }}
                    />
                  </div>
                </div>
              )}
              <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-white/95 border border-neutral-200 text-xs font-semibold text-[#0A0A0A]">
                {displayName} (You){isHumanSpecialistRole ? ' · Human Specialist' : ''}
              </div>
            </div>

            {/* Joined Human Specialists (Visible Across Participants) */}
            {room.participants
              .filter((p) => p.peerId !== myPeerId && p.isHumanSpecialist && !remoteStreams[p.peerId])
              .map((specPeer) => (
                <div
                  key={specPeer.peerId}
                  className="relative aspect-video bg-white border-2 border-[#0A0A0A] rounded-xl overflow-hidden flex flex-col items-center justify-center p-5 text-center"
                >
                  <div className="w-12 h-12 rounded-full bg-[#0A0A0A] text-white flex items-center justify-center font-bold text-base mb-2">
                    {(specPeer.displayName[0] || 'H').toUpperCase()}
                  </div>
                  <p className="text-sm font-bold text-[#0A0A0A]">{specPeer.displayName}</p>
                  <p className="text-xs text-[#FF6B1A] font-mono mt-0.5">Human Specialist Joined Call</p>
                </div>
              ))}

            {/* Remote Human Participants (WebRTC Mesh) */}
            {remoteEntries.map(([peerId, info]) => (
              <RemoteVideoTile key={peerId} stream={info.stream} label={info.name} />
            ))}
          </div>

          {/* Post-Meeting Report Banner if Ended */}
          {(isGeneratingReport || finalReport) && (
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#FF6B1A]" />
                  <h3 className="text-sm font-bold text-[#0A0A0A]">Post-Meeting AI Sales Report</h3>
                </div>
                <Link to="/dashboard/reports" className="text-xs font-semibold text-[#FF6B1A] hover:underline">
                  View Full Reports Archive
                </Link>
              </div>
              {isGeneratingReport ? (
                <p className="text-xs text-neutral-600">Generating structured report from live transcript...</p>
              ) : (
                finalReport && (
                  <div className="space-y-2 text-xs text-neutral-700">
                    <p className="leading-relaxed">{finalReport.executiveSummary}</p>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        {/* Right 4 Columns: Real-Time Transcript + RAG Citations + Direct Chat */}
        <div className="xl:col-span-4 bg-white border border-neutral-200 rounded-xl flex flex-col overflow-hidden max-h-[720px]">
          <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSideTab('transcript')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  sideTab === 'transcript' ? 'bg-[#0A0A0A] text-white' : 'text-neutral-600 hover:bg-neutral-100'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Live Transcript ({room.transcripts.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSideTab('chat')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  sideTab === 'chat' ? 'bg-[#0A0A0A] text-white' : 'text-neutral-600 hover:bg-neutral-100'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chat ({room.chatMessages.length})</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFAFA]">
            {sideTab === 'transcript' ? (
              <>
                {room.transcripts.length === 0 && !interimProspect && !interimAgent ? (
                  <p className="text-xs text-neutral-500 text-center py-8">
                    {aiAdmitted
                      ? 'Speak naturally into your microphone or type a question below. MetaMate is listening live.'
                      : 'Click "Admit MetaMate" above so MetaMate joins and introduces itself.'}
                  </p>
                ) : (
                  <>
                    {room.transcripts.map((t) => (
                      <div key={t.id} className="p-3 bg-white border border-neutral-200 rounded-lg text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0A0A0A]">{t.speaker}</span>
                          <span className="font-mono text-[10px] text-neutral-400">
                            {new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-neutral-800 leading-relaxed">{t.text}</p>
                      </div>
                    ))}
                    {interimProspect && (
                      <div className="p-2.5 bg-white border border-dashed border-neutral-300 rounded-lg text-xs text-neutral-600">
                        <strong>Participant:</strong> {interimProspect}
                      </div>
                    )}
                    {interimAgent && (
                      <div className="p-2.5 bg-white border border-dashed border-[#FF6B1A] rounded-lg text-xs text-neutral-800">
                        <strong className="text-[#FF6B1A]">MetaMate:</strong> {interimAgent}
                      </div>
                    )}
                  </>
                )}

                {room.ragSources.length > 0 && (
                  <div className="pt-3 border-t border-neutral-200 space-y-1.5">
                    <p className="text-[10px] font-mono uppercase text-neutral-500">Verified RAG Sources Cited</p>
                    {room.ragSources.slice(0, 4).map((s, i) => (
                      <div key={i} className="p-2 bg-white border border-neutral-200 rounded text-[11px] truncate">
                        <span className="font-semibold text-[#0A0A0A]">{s.title}</span>
                        <span className="text-neutral-500"> · {s.section}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              room.chatMessages.map((c) => (
                <div key={c.id} className="p-3 bg-white border border-neutral-200 rounded-lg text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0A0A0A]">{c.sender}</span>
                    <span className="font-mono text-[10px] text-neutral-400">
                      {new Date(c.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-neutral-800 leading-relaxed">{c.text}</p>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = chatInput.trim();
              if (!clean || room.status !== 'Active') return;
              flushPlayback();
              sendWs({ type: 'chat_message', text: clean, speaker: displayName, addressAi: true });
              setChatInput('');
            }}
            className="p-3 border-t border-neutral-200 bg-white flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              disabled={room.status !== 'Active'}
              placeholder={
                room.status === 'Ended'
                  ? 'Meeting finished — chat is read-only'
                  : 'Ask MetaMate a question or send chat...'
              }
              className="flex-1 px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!chatInput.trim() || room.status !== 'Active'}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg disabled:opacity-45"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      </div>

      {/* Bottom Call Control Dock */}
      {isMeetingFinished ? (
        <footer className="bg-white border-t border-neutral-200 px-5 py-3.5 flex flex-wrap items-center justify-center gap-3">
          <span className="text-xs font-semibold text-neutral-700">
            This meeting has finished. Audio, microphone, and live sharing have stopped.
          </span>
          <Link
            to="/dashboard/reports"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0A0A0A] hover:bg-neutral-800 text-white rounded-lg"
          >
            <FileText className="w-3.5 h-3.5 text-[#FF6B1A]" />
            <span>View Post-Meeting Report</span>
          </Link>
          <Link
            to="/dashboard/meetings"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
          >
            <span>Back to Meetings</span>
          </Link>
        </footer>
      ) : (
        <footer className="bg-white border-t border-neutral-200 px-5 py-3.5 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={handleToggleMic}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
            micOn
              ? 'bg-white text-[#0A0A0A] border-neutral-300 hover:bg-neutral-50'
              : 'bg-red-600 text-white border-red-600'
          }`}
        >
          {micOn ? <Mic className="w-4 h-4 text-[#FF6B1A]" /> : <MicOff className="w-4 h-4" />}
          <span>{micOn ? 'Mic On' : 'Mic Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleCam()}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
            camOn
              ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
              : 'bg-white text-[#0A0A0A] border-neutral-300 hover:bg-neutral-50'
          }`}
        >
          {camOn ? <Video className="w-4 h-4 text-[#FF6B1A]" /> : <VideoOff className="w-4 h-4" />}
          <span>{camOn ? 'Cam On' : 'Cam Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleScreenShare()}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
            screenSharing
              ? 'bg-[#FF6B1A] text-white border-[#FF6B1A]'
              : 'bg-white text-[#0A0A0A] border-neutral-300 hover:bg-neutral-50'
          }`}
        >
          {screenSharing ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
          <span>{screenSharing ? 'Stop Sharing Screen' : 'Share Screen to AI'}</span>
        </button>

        {!isExternalGuest && (
          <>
            <button
              type="button"
              onClick={() => {
                if (room.demoStage?.active) {
                  sendWs({ type: 'close_demo' });
                } else {
                  sendWs({ type: 'present_demo', startTour: true, tourStep: 0, askAiToNarrate: aiAdmitted });
                }
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
                room.demoStage?.active
                  ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                  : 'bg-white text-[#0A0A0A] border-neutral-300 hover:border-[#0A0A0A]'
              }`}
            >
              <Presentation className="w-4 h-4 text-[#FF6B1A]" />
              <span>{room.demoStage?.active ? 'Stop MetaMate Demo' : 'Demo MetaMate Live'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDomainBar((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
                showDomainBar
                  ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                  : 'bg-white text-[#0A0A0A] border-neutral-300 hover:border-[#0A0A0A]'
              }`}
            >
              <Globe className="w-4 h-4 text-[#FF6B1A]" />
              <span>Learn Domain Live</span>
            </button>
          </>
        )}

        {aiAdmitted && !isExternalGuest && (
          <>
            <button
              type="button"
              onClick={() => sendWs({ type: 'send_intro' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
            >
              <Sparkles className="w-4 h-4 text-[#FF6B1A]" />
              <span>AI Intro</span>
            </button>

            <button
              type="button"
              onClick={() => sendWs({ type: 'control', action: room.muted ? 'unmute' : 'mute' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
            >
              {room.muted ? <VolumeX className="w-4 h-4 text-red-600" /> : <Volume2 className="w-4 h-4" />}
              <span>{room.muted ? 'Unmute AI' : 'Mute AI'}</span>
            </button>

            <button
              type="button"
              onClick={() => sendWs({ type: 'control', action: room.paused ? 'resume' : 'pause' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-[#0A0A0A] rounded-lg"
            >
              {room.paused ? <Play className="w-4 h-4 text-[#FF6B1A]" /> : <Pause className="w-4 h-4" />}
              <span>{room.paused ? 'Resume AI' : 'Pause AI'}</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() =>
            sendWs({
              type: 'request_human',
              requestedBy: displayName.trim() || 'Participant',
              reason: 'Participant clicked Request Human inside the live room.',
            })
          }
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
            activeRingingRequest
              ? 'bg-[#FFF4ED] text-[#0A0A0A] border-[#FF6B1A]'
              : 'bg-white text-[#0A0A0A] border-neutral-300 hover:border-[#0A0A0A]'
          }`}
        >
          <PhoneCall className="w-4 h-4 text-[#FF6B1A]" />
          <span>{activeRingingRequest ? 'Panel Center Ringing...' : 'Request Human'}</span>
        </button>

        <button
          type="button"
          onClick={() =>
            sendWs({
              type: 'summon_specialist',
              requestedBy: displayName.trim() || 'Participant',
              topic: 'Technical Architecture, API & Security Deep-Dive',
            })
          }
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
            specialistAgent
              ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
              : 'bg-white text-[#0A0A0A] border-neutral-300 hover:border-[#0A0A0A]'
          }`}
        >
          <Cpu className="w-4 h-4 text-[#FF6B1A]" />
          <span>{specialistAgent ? 'Tech Specialist Active' : 'Summon Tech Specialist'}</span>
        </button>

        <button
          type="button"
          onClick={handleEndMeeting}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg"
        >
          <PhoneOff className="w-4 h-4" />
          <span>End Call &amp; Email Report</span>
        </button>
      </footer>
      )}
    </div>
  );
}

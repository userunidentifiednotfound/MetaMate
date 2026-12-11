import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useApp } from '../context/AppContext';
import {
  PROMO_MUSIC_PRESETS,
  PromoMusicEngine,
  type PromoMusicTrackId,
} from '../utils/promoMusicEngine';
import {
  DEFAULT_PROMO_SCENES,
  getCanvasDimensions,
  renderPromoVideoFrame,
  type PromoSceneConfig,
  type VideoAspectFormat,
} from '../utils/promoVideoRenderer';

const COMMERCIAL_VOICES = [
  { id: 'Kore', label: 'Kore', desc: 'Crisp Executive (Apple-style)' },
  { id: 'Fenrir', label: 'Fenrir', desc: 'Bold Launch Trailer' },
  { id: 'Puck', label: 'Puck', desc: 'Energetic Startup Founder' },
  { id: 'Zephyr', label: 'Zephyr', desc: 'Warm Modern SaaS' },
  { id: 'Charon', label: 'Charon', desc: 'Authoritative Studio' },
] as const;

const VOICE_STYLES = [
  {
    id: 'keynote',
    label: 'Apple Keynote',
    prompt:
      'Confident, crisp, modern Silicon Valley SaaS launch commercial narrator. Clean pacing, inspiring, polished studio tone.',
  },
  {
    id: 'social_energy',
    label: 'High-Energy Ad',
    prompt:
      'Upbeat, punchy social media product ad voiceover. Fast engaging hook, vibrant energy, clear articulation for Reels and LinkedIn.',
  },
  {
    id: 'executive',
    label: 'Executive B2B',
    prompt:
      'Calm, authoritative B2B enterprise product film narrator. Trustworthy, measured cadence, warm clarity.',
  },
] as const;

interface SceneAudioClip {
  audioBuffer: AudioBuffer;
  durationSec: number;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function PromoVideoStudioPage() {
  const { notify } = useApp();

  // Creative Configuration State
  const [aspectFormat, setAspectFormat] = useState<VideoAspectFormat>('16:9');
  const [scenes, setScenes] = useState<PromoSceneConfig[]>(DEFAULT_PROMO_SCENES);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [voiceName, setVoiceName] = useState<string>('Kore');
  const [voiceStyleId, setVoiceStyleId] = useState<string>('keynote');
  const [musicTrack, setMusicTrack] = useState<PromoMusicTrackId>('velocity_launch');
  const [musicEnabled, setMusicEnabled] = useState<boolean>(true);
  const [musicVolume, setMusicVolume] = useState<number>(0.42);
  const [showCaptions, setShowCaptions] = useState<boolean>(true);

  // Voiceover Generation & Audio Clips State
  const [voiceClips, setVoiceClips] = useState<Record<string, SceneAudioClip>>({});
  const [generatingVoice, setGeneratingVoice] = useState<boolean>(false);
  const [voiceGenProgress, setVoiceGenProgress] = useState<string>('');
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(null);

  // Playback & Export Recording State
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isConvertingMp4, setIsConvertingMp4] = useState<boolean>(false);
  const [exportProgressPct, setExportProgressPct] = useState<number>(0);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [lastExportUrl, setLastExportUrl] = useState<string | null>(null);
  const [lastExportFilename, setLastExportFilename] = useState<string>('');
  const [readyMp4Info, setReadyMp4Info] = useState<{
    available: boolean;
    sizeBytes: number;
    downloadUrl: string | null;
    previewUrl: string | null;
  } | null>(null);

  // Canvas & Web Audio Engine Refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const musicEngineRef = useRef<PromoMusicEngine | null>(null);
  const voiceGainRef = useRef<GainNode | null>(null);
  const mixDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const activeVoiceSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playOffsetSecRef = useRef<number>(0);
  const lastTriggeredSceneRef = useRef<number>(-1);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const exportingRef = useRef<boolean>(false);

  // Compute exact timeline windows (auto-syncing to generated TTS WAV durations when available!)
  const sceneTimeline = useMemo(() => {
    let cursor = 0;
    return scenes.map((scene) => {
      const clip = voiceClips[scene.id];
      const duration = clip ? Math.max(3.6, clip.durationSec + 0.65) : scene.defaultDurationSec;
      const start = cursor;
      const end = cursor + duration;
      cursor = end;
      return { scene, start, end, duration };
    });
  }, [scenes, voiceClips]);

  const totalDurationSec = useMemo(
    () => (sceneTimeline.length > 0 ? sceneTimeline[sceneTimeline.length - 1].end : 32),
    [sceneTimeline]
  );

  const voiceReadyCount = useMemo(
    () => scenes.filter((s) => Boolean(voiceClips[s.id])).length,
    [scenes, voiceClips]
  );

  const ensureAudioGraph = useCallback(() => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const mixDest = ctx.createMediaStreamDestination();

      // Master bus goes to BOTH speakers AND MediaStreamDestination (for HD export with mixed audio)
      const masterBus = ctx.createGain();
      masterBus.gain.value = 1.0;
      masterBus.connect(ctx.destination);
      masterBus.connect(mixDest);

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 1.08;
      voiceGain.connect(masterBus);

      const musicEngine = new PromoMusicEngine(ctx, masterBus);
      musicEngine.setTrack(musicTrack);
      musicEngine.setVolume(musicEnabled ? musicVolume : 0);

      audioCtxRef.current = ctx;
      mixDestRef.current = mixDest;
      voiceGainRef.current = voiceGain;
      musicEngineRef.current = musicEngine;
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, [musicEnabled, musicTrack, musicVolume]);

  useEffect(() => {
    if (musicEngineRef.current) {
      musicEngineRef.current.setTrack(musicTrack);
      musicEngineRef.current.setVolume(musicEnabled ? musicVolume : 0);
    }
  }, [musicTrack, musicEnabled, musicVolume]);

  const stopActiveVoice = useCallback(() => {
    if (activeVoiceSourceRef.current) {
      try {
        activeVoiceSourceRef.current.stop();
        activeVoiceSourceRef.current.disconnect();
      } catch {
        // ignore if already stopped
      }
      activeVoiceSourceRef.current = null;
    }
    musicEngineRef.current?.setDucked(false);
  }, []);

  const playVoiceForScene = useCallback(
    (sceneId: string) => {
      stopActiveVoice();
      const clip = voiceClips[sceneId];
      if (!clip || !audioCtxRef.current || !voiceGainRef.current) return;
      try {
        const src = audioCtxRef.current.createBufferSource();
        src.buffer = clip.audioBuffer;
        src.connect(voiceGainRef.current);
        musicEngineRef.current?.setDucked(true);
        src.onended = () => {
          if (activeVoiceSourceRef.current === src) {
            activeVoiceSourceRef.current = null;
            musicEngineRef.current?.setDucked(false);
          }
        };
        activeVoiceSourceRef.current = src;
        src.start(0);
      } catch {
        // ignore playback errors
      }
    },
    [stopActiveVoice, voiceClips]
  );

  // Draw a specific timestamp onto the Hi-DPI canvas
  const drawAtTime = useCallback(
    (timeSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { width, height } = getCanvasDimensions(aspectFormat);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const clampedT = Math.max(0, Math.min(totalDurationSec - 0.001, timeSec));
      let idx = sceneTimeline.findIndex((item) => clampedT >= item.start && clampedT < item.end);
      if (idx === -1) idx = sceneTimeline.length - 1;
      const entry = sceneTimeline[idx];
      const sceneProgress = Math.max(0, Math.min(1, (clampedT - entry.start) / Math.max(0.01, entry.duration)));

      renderPromoVideoFrame({
        ctx,
        width,
        height,
        scene: entry.scene,
        sceneIndex: idx,
        totalScenes: sceneTimeline.length,
        sceneProgress,
        globalTimeSec: clampedT,
        showCaptions,
      });

      return idx;
    },
    [aspectFormat, sceneTimeline, showCaptions, totalDurationSec]
  );

  // Render initial/static preview frame whenever config or scrubber changes while paused
  useEffect(() => {
    if (!isPlaying && !isExporting) {
      drawAtTime(currentTimeSec);
    }
  }, [currentTimeSec, drawAtTime, isPlaying, isExporting]);

  const stopPlayback = useCallback(
    (resetToStart = false) => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      stopActiveVoice();
      musicEngineRef.current?.stop();
      setIsPlaying(false);
      lastTriggeredSceneRef.current = -1;
      if (resetToStart) {
        playOffsetSecRef.current = 0;
        setCurrentTimeSec(0);
        drawAtTime(0);
      }
    },
    [drawAtTime, stopActiveVoice]
  );

  useEffect(() => {
    fetch('/api/promo-video/ready-status')
      .then((r) => r.json())
      .then((data) => {
        if (data && typeof data.available === 'boolean') {
          setReadyMp4Info(data);
        }
      })
      .catch(() => {});

    return () => {
      stopPlayback(false);
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
      }
      if (lastExportUrl) {
        URL.revokeObjectURL(lastExportUrl);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startPlayback = useCallback(
    (fromSec?: number, onFinished?: () => void) => {
      const startFrom = typeof fromSec === 'number' ? fromSec : currentTimeSec >= totalDurationSec - 0.15 ? 0 : currentTimeSec;
      ensureAudioGraph();
      stopActiveVoice();

      playOffsetSecRef.current = startFrom;
      playStartWallRef.current = performance.now();
      lastTriggeredSceneRef.current = -1;

      if (musicEnabled) {
        musicEngineRef.current?.start(musicTrack);
      }
      setIsPlaying(true);

      const tick = (nowMs: number) => {
        const elapsed = (nowMs - playStartWallRef.current) / 1000;
        const t = playOffsetSecRef.current + elapsed;

        if (t >= totalDurationSec) {
          drawAtTime(totalDurationSec - 0.01);
          setCurrentTimeSec(totalDurationSec);
          stopActiveVoice();
          musicEngineRef.current?.stop();
          setIsPlaying(false);
          rafRef.current = null;
          if (onFinished) onFinished();
          return;
        }

        const activeIdx = drawAtTime(t);
        setCurrentTimeSec(t);
        if (exportingRef.current) {
          setExportProgressPct(Math.min(99, Math.round((t / totalDurationSec) * 100)));
        }

        if (typeof activeIdx === 'number' && activeIdx !== lastTriggeredSceneRef.current) {
          lastTriggeredSceneRef.current = activeIdx;
          setSelectedSceneIdx(activeIdx);
          if (activeIdx > 0 && musicEnabled) {
            musicEngineRef.current?.triggerSceneSwoosh();
          }
          if (activeIdx === sceneTimeline.length - 1 && musicEnabled) {
            musicEngineRef.current?.triggerFinaleHit();
          }
          const sceneId = sceneTimeline[activeIdx]?.scene.id;
          if (sceneId) {
            playVoiceForScene(sceneId);
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [
      currentTimeSec,
      drawAtTime,
      ensureAudioGraph,
      isExporting,
      musicEnabled,
      musicTrack,
      playVoiceForScene,
      sceneTimeline,
      stopActiveVoice,
      totalDurationSec,
    ]
  );

  // Generate Studio AI Voiceover via Server-Side Gemini 3.8 TTS
  const generateSceneVoice = useCallback(
    async (scene: PromoSceneConfig, ctx: AudioContext): Promise<SceneAudioClip> => {
      const styleObj = VOICE_STYLES.find((s) => s.id === voiceStyleId) || VOICE_STYLES[0];
      const res = await fetch('/api/promo-video/voiceover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: scene.voiceScript,
          voiceName,
          style: styleObj.prompt,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Voiceover generation failed.');
      }
      const arrBuf = base64ToArrayBuffer(String(data.audioBase64));
      const audioBuffer = await ctx.decodeAudioData(arrBuf.slice(0));
      return {
        audioBuffer,
        durationSec: audioBuffer.duration,
      };
    },
    [voiceName, voiceStyleId]
  );

  const handleGenerateAllVoiceovers = async () => {
    stopPlayback(false);
    const ctx = ensureAudioGraph();
    setGeneratingVoice(true);
    const nextClips: Record<string, SceneAudioClip> = { ...voiceClips };

    try {
      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        setVoiceGenProgress(`Generating studio voiceover ${i + 1} / ${scenes.length} (${sc.label})...`);
        const clip = await generateSceneVoice(sc, ctx);
        nextClips[sc.id] = clip;
        setVoiceClips({ ...nextClips });
      }
      notify(`Studio AI voiceover ready (${voiceName}) for all ${scenes.length} scenes!`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to generate voiceover right now.', 'error');
    } finally {
      setGeneratingVoice(false);
      setVoiceGenProgress('');
    }
  };

  const handleRegenerateSingleScene = async (scene: PromoSceneConfig) => {
    stopPlayback(false);
    const ctx = ensureAudioGraph();
    setRegeneratingSceneId(scene.id);
    try {
      const clip = await generateSceneVoice(scene, ctx);
      setVoiceClips((prev) => ({ ...prev, [scene.id]: clip }));
      notify(`Updated voiceover for "${scene.label}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to regenerate scene voiceover.', 'error');
    } finally {
      setRegeneratingSceneId(null);
    }
  };

  // Real HD Video + Mixed Audio Export (MediaRecorder -> Server FFmpeg MP4 transcode -> Download .mp4!)
  const handleExportVideo = () => {
    if (exportingRef.current || isExporting) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    stopPlayback(true);
    ensureAudioGraph();

    if (typeof MediaRecorder === 'undefined') {
      notify('MediaRecorder is not supported in this browser. Use the Instant Download 1080p MP4 button instead.', 'error');
      return;
    }

    const videoStream = canvas.captureStream(60);
    const audioStream = mixDestRef.current?.stream;
    const combinedTracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    if (audioStream) {
      combinedTracks.push(...audioStream.getAudioTracks());
    }
    const combinedStream = new MediaStream(combinedTracks);

    const candidateMimes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const supportedMime = candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(
        combinedStream,
        supportedMime
          ? { mimeType: supportedMime, videoBitsPerSecond: 6_500_000, audioBitsPerSecond: 192_000 }
          : { videoBitsPerSecond: 6_500_000 }
      );
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        exportingRef.current = false;
        const rawBlob = new Blob(recordedChunksRef.current, { type: supportedMime || 'video/webm' });
        let finalBlob = rawBlob;
        let ext = supportedMime.includes('mp4') ? 'mp4' : 'webm';

        if (ext !== 'mp4') {
          setIsConvertingMp4(true);
          try {
            const convertRes = await fetch('/api/promo-video/convert-mp4', {
              method: 'POST',
              headers: { 'Content-Type': 'video/webm' },
              body: rawBlob,
            });
            if (convertRes.ok) {
              finalBlob = await convertRes.blob();
              ext = 'mp4';
            }
          } catch {
            // Fall back to direct WebM download cleanly
          } finally {
            setIsConvertingMp4(false);
          }
        }

        if (lastExportUrl) URL.revokeObjectURL(lastExportUrl);
        const url = URL.createObjectURL(finalBlob);
        const filename = `metamate-saas-ad-${aspectFormat.replace(':', 'x')}.${ext}`;
        setLastExportUrl(url);
        setLastExportFilename(filename);
        setIsExporting(false);
        setExportProgressPct(100);

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        notify(`HD Social Ad Video exported (${filename}) with voiceover & music!`, 'success');
      };

      exportingRef.current = true;
      setIsExporting(true);
      setExportProgressPct(1);
      recorder.start(250);

      // Play full ad from 0:00 and auto-stop recorder when finished
      startPlayback(0, () => {
        setTimeout(() => {
          if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
          }
        }, 250);
      });
    } catch (err) {
      exportingRef.current = false;
      setIsExporting(false);
      notify(err instanceof Error ? err.message : 'Unable to start HD video export.', 'error');
    }
  };

  const handleJumpToScene = (idx: number) => {
    const entry = sceneTimeline[idx];
    if (!entry) return;
    setSelectedSceneIdx(idx);
    if (isPlaying) {
      stopPlayback(false);
      startPlayback(entry.start);
    } else {
      playOffsetSecRef.current = entry.start;
      setCurrentTimeSec(entry.start);
      drawAtTime(entry.start + 0.6);
    }
  };

  const activeScene = scenes[selectedSceneIdx] || scenes[0];

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#0A0A0A] flex flex-col">
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-neutral-200 px-5 py-3.5">
        <div className="max-w-[1520px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Link to="/" className="flex items-center gap-2 hover:opacity-90">
              <BrandMark size="sm" />
            </Link>
            <div className="h-5 w-px bg-neutral-200 hidden sm:block" />
            <div>
              <h1 className="text-sm font-bold text-[#0A0A0A] flex items-center gap-2">
                <Film className="w-4 h-4 text-[#FF6B1A]" />
                <span>MetaMate Social Ad Video Studio</span>
              </h1>
              <p className="text-[11px] text-neutral-500">
                Broadcast-ready SaaS launch commercial · Gemini AI Voiceover + Multi-Track Music + Live App Showcase
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </Link>

            <button
              type="button"
              onClick={() => void handleGenerateAllVoiceovers()}
              disabled={generatingVoice || isExporting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0A0A0A] bg-white border-2 border-[#0A0A0A] hover:bg-neutral-100 rounded-lg disabled:opacity-50"
            >
              {generatingVoice ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF6B1A]" />
              ) : (
                <Mic className="w-3.5 h-3.5 text-[#FF6B1A]" />
              )}
              <span>
                {generatingVoice
                  ? 'Synthesizing Voice...'
                  : voiceReadyCount === scenes.length
                    ? `Regenerate AI Voice (${voiceName})`
                    : `Generate Studio AI Voice (${voiceReadyCount}/${scenes.length})`}
              </span>
            </button>

            {readyMp4Info?.available && readyMp4Info.downloadUrl && (
              <a
                href={readyMp4Info.downloadUrl}
                download="metamate-saas-commercial.mp4"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg"
              >
                <Download className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Download Instant 1080p MP4</span>
              </a>
            )}

            <button
              type="button"
              onClick={handleExportVideo}
              disabled={isExporting || isConvertingMp4 || generatingVoice}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg disabled:opacity-50"
            >
              {isExporting || isConvertingMp4 ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {isConvertingMp4
                  ? 'Encoding MP4...'
                  : isExporting
                    ? `Recording HD Video (${exportProgressPct}%)`
                    : `Render Custom ${aspectFormat} MP4`}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main className="flex-1 max-w-[1520px] w-full mx-auto p-5 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 8 Columns: Cinema Canvas Stage + Transport Controls + Scene Strip */}
        <div className="xl:col-span-8 flex flex-col gap-4">
          {readyMp4Info?.available && readyMp4Info.downloadUrl && !lastExportUrl && (
            <div className="bg-white border border-neutral-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[#0A0A0A]">
                <CheckCircle2 className="w-4 h-4 text-[#FF6B1A] shrink-0" />
                <span>
                  <strong>Pre-Rendered 1080p Launch Commercial Ready:</strong> Studio Gemini AI voiceover + Velocity Launch music ({(readyMp4Info.sizeBytes / (1024 * 1024)).toFixed(1)} MB MP4).
                </span>
              </div>
              <a
                href={readyMp4Info.downloadUrl}
                download="metamate-saas-commercial.mp4"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0A0A0A] text-white rounded-lg hover:bg-neutral-800 shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>Download MP4</span>
              </a>
            </div>
          )}

          {generatingVoice && (
            <div className="bg-white border-2 border-[#FF6B1A] rounded-xl px-4 py-3 flex items-center gap-3 text-xs">
              <Loader2 className="w-4 h-4 text-[#FF6B1A] animate-spin shrink-0" />
              <div className="flex-1">
                <p className="font-semibold text-[#0A0A0A]">{voiceGenProgress}</p>
                <p className="text-neutral-500">
                  Using Gemini 3.8 Studio TTS — scene durations will automatically lock to the exact voice timing.
                </p>
              </div>
            </div>
          )}

          {lastExportUrl && !isExporting && (
            <div className="bg-white border border-neutral-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[#0A0A0A] font-semibold">
                <CheckCircle2 className="w-4 h-4 text-[#FF6B1A]" />
                <span>Export ready: {lastExportFilename} (HD + Voiceover + Music)</span>
              </div>
              <a
                href={lastExportUrl}
                download={lastExportFilename}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0A0A0A] text-white rounded-lg hover:bg-neutral-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Again</span>
              </a>
            </div>
          )}

          {/* HD Cinema Preview Frame */}
          <div className="bg-[#09090B] rounded-2xl border border-neutral-800 p-4 flex flex-col items-center justify-center relative overflow-hidden">
            <div
              className={`w-full flex items-center justify-center ${
                aspectFormat === '9:16'
                  ? 'max-w-[330px] aspect-[9/16]'
                  : aspectFormat === '1:1'
                    ? 'max-w-[540px] aspect-square'
                    : 'aspect-video'
              }`}
            >
              <canvas
                ref={canvasRef}
                className="w-full h-full rounded-xl shadow-2xl border border-white/10 bg-[#09090B]"
              />
            </div>

            {isExporting && (
              <div className="mt-3 w-full max-w-xl bg-neutral-900 border border-neutral-700 rounded-lg px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-white">
                <span className="flex items-center gap-2 font-semibold">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#FF6B1A] animate-pulse" />
                  <span>Recording Real-Time HD Commercial + Audio Mix...</span>
                </span>
                <span className="font-mono text-[#FF7A2F] font-bold">{exportProgressPct}%</span>
              </div>
            )}
          </div>

          {/* Playback & Timeline Scrubber Bar */}
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => {
                    if (isPlaying) {
                      stopPlayback(false);
                    } else {
                      startPlayback();
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg disabled:opacity-50"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5 text-[#FF6B1A]" /> : <Play className="w-3.5 h-3.5 text-[#FF6B1A]" />}
                  <span>{isPlaying ? 'Pause' : 'Play Commercial'}</span>
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => {
                    stopPlayback(true);
                    startPlayback(0);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-neutral-300 hover:border-[#0A0A0A] rounded-lg disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restart</span>
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => setShowCaptions((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium ${
                    showCaptions
                      ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                      : 'bg-white text-neutral-700 border-neutral-300'
                  }`}
                >
                  <Subtitles className="w-3.5 h-3.5" />
                  <span>Social Captions {showCaptions ? 'On' : 'Off'}</span>
                </button>
                <span className="font-mono text-neutral-600 tabular-nums">
                  {formatTime(currentTimeSec)} / {formatTime(totalDurationSec)}
                </span>
              </div>
            </div>

            {/* Scrubbable Range Input */}
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDurationSec)}
              step={0.05}
              value={Math.min(currentTimeSec, totalDurationSec)}
              disabled={isExporting}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (isPlaying) stopPlayback(false);
                playOffsetSecRef.current = v;
                setCurrentTimeSec(v);
              }}
              className="w-full accent-[#FF6B1A] cursor-pointer"
            />

            {/* Clickable 6-Scene Storyboard Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {sceneTimeline.map((item, idx) => {
                const isSelected = idx === selectedSceneIdx;
                const hasVoice = Boolean(voiceClips[item.scene.id]);
                return (
                  <button
                    key={item.scene.id}
                    type="button"
                    disabled={isExporting}
                    onClick={() => handleJumpToScene(idx)}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      isSelected
                        ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                        : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-[#0A0A0A]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`text-[10px] font-mono font-bold ${isSelected ? 'text-[#FF7A2F]' : 'text-[#FF6B1A]'}`}>
                        0{idx + 1}
                      </span>
                      <span className={`text-[10px] font-mono ${isSelected ? 'text-neutral-300' : 'text-neutral-500'}`}>
                        {item.duration.toFixed(1)}s
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold truncate mt-1">
                      {item.scene.label.replace(/^0\d\s*·\s*/, '')}
                    </p>
                    <p className={`text-[10px] mt-0.5 ${isSelected ? 'text-neutral-400' : 'text-neutral-500'}`}>
                      {hasVoice ? '✓ AI Voice Synced' : 'Click Generate Voice'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right 4 Columns: Social Format, Voiceover Persona, Music Mixer & Scene Script Editor */}
        <div className="xl:col-span-4 space-y-4">
          {/* 1. Social Media Aspect Ratio */}
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
            <p className="text-[11px] font-mono uppercase font-bold text-neutral-500">1. Social Ad Format</p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: '16:9', title: '16:9 HD', sub: 'YouTube · LinkedIn' },
                  { id: '9:16', title: '9:16 Reels', sub: 'IG · Shorts · TikTok' },
                  { id: '1:1', title: '1:1 Square', sub: 'Feed · X Ads' },
                ] as Array<{ id: VideoAspectFormat; title: string; sub: string }>
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  disabled={isExporting}
                  onClick={() => setAspectFormat(fmt.id)}
                  className={`p-2.5 rounded-lg border text-left transition-colors ${
                    aspectFormat === fmt.id
                      ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                      : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-[#0A0A0A]'
                  }`}
                >
                  <p className="text-xs font-bold">{fmt.title}</p>
                  <p className={`text-[10px] mt-0.5 ${aspectFormat === fmt.id ? 'text-neutral-300' : 'text-neutral-500'}`}>
                    {fmt.sub}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* 2. Studio AI Voiceover Controls */}
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-mono uppercase font-bold text-neutral-500">
                2. Studio AI Voiceover (Gemini 3.8 TTS)
              </p>
              <span className="text-[11px] font-mono text-[#FF6B1A] font-semibold">
                {voiceReadyCount}/{scenes.length} ready
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">Narrator Voice</label>
                <select
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg"
                >
                  {COMMERCIAL_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} — {v.desc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">Delivery Tone</label>
                <select
                  value={voiceStyleId}
                  onChange={(e) => setVoiceStyleId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg"
                >
                  {VOICE_STYLES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateAllVoiceovers()}
              disabled={generatingVoice || isExporting}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg disabled:opacity-50"
            >
              {generatingVoice ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF6B1A]" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-[#FF6B1A]" />
              )}
              <span>
                {generatingVoice ? 'Generating All 6 Scenes...' : 'Generate Full Studio Voiceover Now'}
              </span>
            </button>
          </div>

          {/* 3. Upbeat SaaS Ad Music Mixer */}
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-mono uppercase font-bold text-neutral-500 flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span>3. Commercial Soundtrack</span>
              </p>
              <button
                type="button"
                onClick={() => setMusicEnabled((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-700 hover:text-[#0A0A0A]"
              >
                {musicEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#FF6B1A]" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{musicEnabled ? 'Music On' : 'Muted'}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              {PROMO_MUSIC_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setMusicTrack(preset.id)}
                  className={`w-full p-2.5 rounded-lg border text-left transition-colors ${
                    musicTrack === preset.id
                      ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                      : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-[#0A0A0A]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{preset.name}</span>
                    <span className={`text-[10px] font-mono ${musicTrack === preset.id ? 'text-[#FF7A2F]' : 'text-neutral-500'}`}>
                      {preset.bpm} BPM
                    </span>
                  </div>
                  <p className={`text-[10px] mt-0.5 ${musicTrack === preset.id ? 'text-neutral-300' : 'text-neutral-500'}`}>
                    {preset.vibe}
                  </p>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 pt-1">
              <span className="text-[11px] text-neutral-600 shrink-0">Music Mix</span>
              <input
                type="range"
                min={0}
                max={0.85}
                step={0.02}
                value={musicVolume}
                onChange={(e) => setMusicVolume(Number(e.target.value))}
                className="flex-1 accent-[#FF6B1A]"
              />
              <span className="text-[11px] font-mono text-neutral-500 w-9 text-right">
                {Math.round((musicVolume / 0.85) * 100)}%
              </span>
            </div>
            <p className="text-[10px] text-neutral-500">
              Auto-ducking enabled: music lowers cleanly whenever the AI narrator speaks, then swells on transitions.
            </p>
          </div>

          {/* 4. Active Scene Copy & Voice Script Editor */}
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-mono uppercase font-bold text-neutral-500">
                4. Edit Scene: {activeScene.label}
              </p>
              <button
                type="button"
                disabled={regeneratingSceneId === activeScene.id || generatingVoice}
                onClick={() => void handleRegenerateSingleScene(activeScene)}
                className="text-[11px] font-semibold text-[#FF6B1A] hover:underline disabled:opacity-45"
              >
                {regeneratingSceneId === activeScene.id ? 'Generating...' : 'Sync Scene Voice'}
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">On-Screen Headline</label>
              <input
                type="text"
                value={activeScene.headline}
                onChange={(e) => {
                  const val = e.target.value;
                  setScenes((prev) => prev.map((s, idx) => (idx === selectedSceneIdx ? { ...s, headline: val } : s)));
                }}
                className="w-full px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                Voiceover Script &amp; Captions
              </label>
              <textarea
                rows={3}
                value={activeScene.voiceScript}
                onChange={(e) => {
                  const val = e.target.value;
                  setScenes((prev) => prev.map((s, idx) => (idx === selectedSceneIdx ? { ...s, voiceScript: val } : s)));
                }}
                className="w-full px-3 py-2 text-xs bg-[#FAFAFA] border border-neutral-300 rounded-lg text-[#0A0A0A] leading-relaxed"
              />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { Camera, Sun, Volume2, VolumeX } from 'lucide-react';
import {
  createFemalePresenterScene,
  type FemalePresenterRig,
  type PresenterCameraPreset,
  type PresenterStudioTheme,
} from '../../utils/femalePresenterScene';

export interface FemalePresenter3DProps {
  displayName: string;
  voiceName?: string;
  statusLabel: string;
  admitted?: boolean;
  isSpeaking: boolean;
  isListening?: boolean;
  isPresentingDemo?: boolean;
  isMuted?: boolean;
  isPaused?: boolean;
  listenerRms?: number;
  /** Optional getter returning the live Web Audio AnalyserNode connected to AI voice output */
  getAnalyser?: () => AnalyserNode | null;
  /** Compact mode for lobby or console side previews */
  compact?: boolean;
  initialPreset?: PresenterCameraPreset;
  initialTheme?: PresenterStudioTheme;
  className?: string;
}

const CAMERA_CYCLE: PresenterCameraPreset[] = ['portrait', 'desk', 'orbit'];
const CAMERA_LABELS: Record<PresenterCameraPreset, string> = {
  portrait: 'Portrait',
  desk: 'Desk',
  orbit: '3D Orbit',
};

const THEME_CYCLE: PresenterStudioTheme[] = ['executive', 'daylight', 'keynote'];
const THEME_LABELS: Record<PresenterStudioTheme, string> = {
  executive: 'Executive',
  daylight: 'Daylight',
  keynote: 'Keynote',
};

export function FemalePresenter3D({
  displayName,
  voiceName = 'Kore',
  statusLabel,
  admitted = true,
  isSpeaking,
  isListening = true,
  isPresentingDemo = false,
  isMuted = false,
  isPaused = false,
  listenerRms = 0,
  getAnalyser,
  compact = false,
  initialPreset = 'portrait',
  initialTheme = 'executive',
  className = '',
}: FemalePresenter3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rigRef = useRef<FemalePresenterRig | null>(null);
  const getAnalyserRef = useRef(getAnalyser);
  getAnalyserRef.current = getAnalyser;

  const prevAdmittedRef = useRef<boolean>(admitted);

  const [cameraPreset, setCameraPreset] = useState<PresenterCameraPreset>(initialPreset);
  const [studioTheme, setStudioTheme] = useState<PresenterStudioTheme>(initialTheme);
  const [webglFailed, setWebglFailed] = useState(false);
  const [liveMeter, setLiveMeter] = useState(0);

  // Initialize Three.js 3D presenter once in isolated mount container
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    let rig: FemalePresenterRig | null = null;
    try {
      rig = createFemalePresenterScene(el, initialPreset, initialTheme);
      rigRef.current = rig;
      setWebglFailed(false);
    } catch {
      setWebglFailed(true);
      return;
    }

    const canvas = rig.canvas;
    const onLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onRestored = () => {
      setWebglFailed(false);
    };
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        if (cr.width > 20 && cr.height > 20) {
          rig?.resize(cr.width, cr.height);
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      rig?.dispose();
      rigRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push discrete speaking / listening / demo / pause props into rig
  useEffect(() => {
    rigRef.current?.setDriveState({
      isSpeaking,
      isListening,
      isPresentingDemo,
      isMuted,
      isPaused,
      listenerRms,
    });
  }, [isSpeaking, isListening, isPresentingDemo, isMuted, isPaused, listenerRms]);

  // Trigger welcoming greeting wave right when admitted into the call
  useEffect(() => {
    if (!prevAdmittedRef.current && admitted) {
      rigRef.current?.triggerGreetingWave();
    }
    prevAdmittedRef.current = admitted;
  }, [admitted]);

  // Real-time Web Audio AnalyserNode -> multi-band lip-sync & speech meter sampler
  useEffect(() => {
    let timerId = 0;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    let timeData: Uint8Array<ArrayBuffer> | null = null;

    const sampleAudio = () => {
      const rig = rigRef.current;
      const analyser = getAnalyserRef.current?.() || null;

      if (rig && analyser && isSpeaking && !isMuted && !isPaused) {
        if (!freqData || freqData.length !== analyser.frequencyBinCount) {
          freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        }
        analyser.getByteFrequencyData(freqData);
        if (timeData) analyser.getByteTimeDomainData(timeData);

        // Compute RMS from time domain
        let sumSq = 0;
        if (timeData) {
          for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            sumSq += v * v;
          }
        }
        const rms = timeData ? Math.sqrt(sumSq / timeData.length) : 0;

        // Low-mid speech formants (300Hz–1.4kHz) drive jaw openness; higher formants drive lip width
        const bins = freqData.length;
        const lowStart = Math.max(1, Math.floor(bins * 0.03));
        const lowEnd = Math.max(lowStart + 2, Math.floor(bins * 0.16));
        const highEnd = Math.max(lowEnd + 2, Math.floor(bins * 0.42));

        let lowSum = 0;
        for (let i = lowStart; i < lowEnd; i++) lowSum += freqData[i];
        let highSum = 0;
        for (let i = lowEnd; i < highEnd; i++) highSum += freqData[i];

        const vowelOpenness = Math.min(1, lowSum / ((lowEnd - lowStart) * 140));
        const lipSpread = Math.min(1, highSum / ((highEnd - lowEnd) * 125));
        const audioLevel = Math.min(1, rms * 3.4);

        rig.setDriveState({
          audioLevel,
          vowelOpenness,
          lipSpread,
        });
        setLiveMeter(Math.max(audioLevel, vowelOpenness * 0.85));
      } else {
        rig?.setDriveState({
          audioLevel: 0,
          vowelOpenness: 0,
          lipSpread: 0,
        });
        setLiveMeter(isSpeaking && !isMuted && !isPaused ? 0.48 : 0);
      }

      timerId = window.setTimeout(sampleAudio, 40);
    };

    timerId = window.setTimeout(sampleAudio, 40);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [isSpeaking, isMuted, isPaused]);

  const handleCycleCamera = () => {
    const next = CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(cameraPreset) + 1) % CAMERA_CYCLE.length];
    setCameraPreset(next);
    rigRef.current?.setCameraPreset(next);
  };

  const handleCycleTheme = () => {
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(studioTheme) + 1) % THEME_CYCLE.length];
    setStudioTheme(next);
    rigRef.current?.setStudioTheme(next);
  };

  return (
    <div
      className={`relative aspect-video rounded-xl overflow-hidden bg-[#18191f] border-2 transition-colors select-none ${
        isSpeaking && !isMuted
          ? 'border-[#FF6B1A]'
          : admitted
            ? 'border-[#0A0A0A]'
            : 'border-neutral-300'
      } ${className}`}
    >
      {/* Isolated Three.js WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Graceful fallback if WebGL context unavailable */}
      {webglFailed && (
        <div className="absolute inset-0 bg-[#18191f] text-white flex flex-col items-center justify-center p-4 text-center">
          <p className="text-sm font-bold">{displayName}</p>
          <p className="text-xs text-neutral-300 mt-1">{statusLabel}</p>
        </div>
      )}

      {/* Subtle top-right minimal camera & lighting controls (solid dark rgba, zero backdrop-blur over WebGL) */}
      <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5">
        {!compact && (
          <>
            <button
              type="button"
              onClick={handleCycleCamera}
              title="Switch 3D camera framing (Portrait / Desk / Interactive Orbit)"
              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-white bg-black/75 hover:bg-black/90 border border-white/15 rounded-md transition-colors whitespace-nowrap"
            >
              <Camera className="w-3 h-3 text-[#FF6B1A]" />
              <span>{CAMERA_LABELS[cameraPreset]}</span>
            </button>
            <button
              type="button"
              onClick={handleCycleTheme}
              title="Switch studio lighting preset"
              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-white bg-black/75 hover:bg-black/90 border border-white/15 rounded-md transition-colors whitespace-nowrap"
            >
              <Sun className="w-3 h-3 text-[#FF6B1A]" />
              <span>{THEME_LABELS[studioTheme]}</span>
            </button>
          </>
        )}
        <span className="px-2 py-1 text-[10px] font-mono text-neutral-200 bg-black/75 border border-white/15 rounded-md whitespace-nowrap">
          3D Live · {voiceName}
        </span>
      </div>

      {/* Hint only when in interactive 3D Orbit mode */}
      {cameraPreset === 'orbit' && !compact && (
        <div className="absolute top-2.5 left-2.5 z-10 px-2 py-1 text-[10px] font-medium text-neutral-200 bg-black/70 border border-white/15 rounded-md pointer-events-none">
          Drag to orbit 3D view
        </div>
      )}

      {/* Clean bottom scrim with presenter nameplate + live reactive voice bars (no pulsing dots) */}
      <div className="absolute inset-x-0 bottom-0 z-10 px-3 py-2.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-end justify-between gap-2 pointer-events-none">
        <div className="min-w-0">
          <p className="text-xs font-bold text-white truncate">{displayName}</p>
          <p className="text-[11px] font-mono text-neutral-300 truncate">{statusLabel}</p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 bg-black/70 border border-white/15 rounded-md px-2 py-1">
          {isMuted ? (
            <VolumeX className="w-3.5 h-3.5 text-red-400" />
          ) : (
            <Volume2 className={`w-3.5 h-3.5 ${isSpeaking ? 'text-[#FF6B1A]' : 'text-neutral-300'}`} />
          )}
          <div className="flex items-end gap-0.5 h-3.5">
            {[0.55, 1.0, 0.72, 0.9, 0.5].map((weight, i) => {
              const barH = isSpeaking && !isMuted && !isPaused
                ? Math.max(3, Math.round((0.25 + liveMeter * 0.75) * weight * 14))
                : 3;
              return (
                <span
                  key={i}
                  className={`w-0.5 rounded-full transition-[height] duration-75 ${
                    isSpeaking && !isMuted ? 'bg-[#FF6B1A]' : 'bg-neutral-500'
                  }`}
                  style={{ height: `${barH}px` }}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

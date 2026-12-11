import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

export const BOT_PROFILE_DIR = path.resolve(process.cwd(), '.metamate-browser-profile');
let activeBotInstance: PlaywrightGoogleMeetBot | null = null;

export function hasSavedBotProfile(): boolean {
  try {
    return fs.existsSync(path.join(BOT_PROFILE_DIR, 'Default', 'Cookies'));
  } catch {
    return false;
  }
}

export async function clearBotBrowserProfile(): Promise<void> {
  if (activeBotInstance) {
    await activeBotInstance.leaveAndClose();
  }
  try {
    fs.rmSync(BOT_PROFILE_DIR, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
}

const GOOGLE_MEET_CODE_REGEX = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i;
const GOOGLE_MEET_LOOKUP_REGEX = /^lookup\/[a-zA-Z0-9_-]{4,64}$/;

function validateGoogleMeetUrlStrict(raw: string): {
  valid: boolean;
  normalizedUrl: string;
  reason?: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', reason: 'Google Meet URL is required.' };
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'meet.google.com') {
      return {
        valid: false,
        normalizedUrl: '',
        reason: 'Only official https://meet.google.com links are permitted.',
      };
    }
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!GOOGLE_MEET_CODE_REGEX.test(cleanPath) && !GOOGLE_MEET_LOOKUP_REGEX.test(cleanPath)) {
      return {
        valid: false,
        normalizedUrl: '',
        reason: 'Google Meet code must follow xxx-xxxx-xxx format (e.g., https://meet.google.com/abc-defg-hij).',
      };
    }
    return {
      valid: true,
      normalizedUrl: `https://meet.google.com/${cleanPath.toLowerCase()}`,
    };
  } catch {
    return { valid: false, normalizedUrl: '', reason: 'Malformed Google Meet URL.' };
  }
}

export const PLAYWRIGHT_CHROMIUM_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

export function resolveChromiumExecutablePath(): string | null {
  for (const candidate of PLAYWRIGHT_CHROMIUM_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore fs access errors
    }
  }
  return null;
}

export interface MeetBotCallbacks {
  onStatus: (status: string, detail: string) => void;
  onBrowserFrame: (jpegBase64: string, pageUrl: string) => void;
  onRemoteAudioIn: (pcm16Base64: string, rms: number) => void;
  onRemoteScreenFrame: (jpegBase64: string, width: number, height: number, changePercent: number) => void;
  onAdmitted: () => void;
  onMeetingEnded: (reason: string) => void;
  onError: (message: string) => void;
}

/**
 * Injected BEFORE Google Meet loads:
 * 1. Overrides navigator.mediaDevices.getUserMedia so Google Meet's microphone track is
 *    backed by a real Web Audio MediaStreamAudioDestinationNode fed with 24kHz PCM audio
 *    from Gemini Live API (real spoken audio transmitted directly into Google Meet WebRTC!).
 * 2. Hooks RTCPeerConnection remote audio tracks + DOM media elements to tap incoming
 *    participant audio at 16kHz Int16 PCM and forward it to Node via window.__metamateAudioIn.
 * 3. Provides a safe remote shared-screen inspector that captures the largest high-res
 *    remote presentation <video> element with client-side 160x90 pixel-diff change detection.
 */
const MEET_AUDIO_VIDEO_BRIDGE_INIT_SCRIPT = `
(() => {
  try {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  } catch {}

  let outCtx = null;
  let outDest = null;
  let outCarrierStarted = false;
  let nextPlayTime = 0;
  let activeSources = [];
  const outgoingTrackIds = new Set();

  function ensureOutgoingMicPipeline() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!outCtx) {
      outCtx = new AC({ sampleRate: 24000 });
      nextPlayTime = outCtx.currentTime;
    }
    const existingTrack = outDest && outDest.stream.getAudioTracks()[0];
    if (!outDest || !existingTrack || existingTrack.readyState === 'ended') {
      outDest = outCtx.createMediaStreamDestination();
      outCarrierStarted = false;
    }
    if (!outCarrierStarted) {
      // Subtle near-silent carrier keeps WebRTC audio encoder active across silence gaps
      const osc = outCtx.createOscillator();
      const gain = outCtx.createGain();
      gain.gain.value = 0.00002;
      osc.connect(gain);
      gain.connect(outDest);
      osc.start();
      outCarrierStarted = true;
    }
    if (outCtx.state === 'suspended') {
      outCtx.resume().catch(() => {});
    }
    const masterTrack = outDest.stream.getAudioTracks()[0];
    if (masterTrack) outgoingTrackIds.add(masterTrack.id);
    // Clone track so if Google Meet stops the pre-join preview track, the main pipeline stays alive!
    const cloned = masterTrack.clone();
    outgoingTrackIds.add(cloned.id);
    return cloned;
  }

  let currentSpeechEnergy = 0;
  let lastSpeechAt = 0;
  let virtualCamCanvas = null;
  let virtualCamStream = null;
  let virtualCamTimer = null;

  function ensureVirtualCameraPipeline() {
    if (virtualCamStream && virtualCamStream.getVideoTracks()[0]?.readyState === 'live') {
      return virtualCamStream.getVideoTracks()[0].clone();
    }
    virtualCamCanvas = document.createElement('canvas');
    virtualCamCanvas.width = 640;
    virtualCamCanvas.height = 360;
    const ctx = virtualCamCanvas.getContext('2d');
    let phase = 0;
    let blinkTimer = 0;
    let smoothMouth = 0;

    const drawFrame = () => {
      if (!ctx || !virtualCamCanvas) return;
      phase += 0.042;
      blinkTimer = (blinkTimer + 1) % 92;
      const isBlinking = blinkTimer > 87;
      const isSpeakingNow = activeSources.length > 0 || (Date.now() - lastSpeechAt < 260);
      const targetMouth = isSpeakingNow
        ? Math.min(1, Math.max(0.18, currentSpeechEnergy * 1.45 + 0.28 * Math.abs(Math.sin(phase * 4.4))))
        : 0;
      smoothMouth += (targetMouth - smoothMouth) * 0.42;

      const w = 640;
      const h = 360;
      // Studio backdrop
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#171920');
      bg.addColorStop(1, '#232632');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Right architectural walnut wood panel + warm recessed LED accent
      ctx.fillStyle = '#3b291e';
      ctx.fillRect(w * 0.64, 0, w * 0.36, h);
      for (let sx = w * 0.65; sx < w; sx += 18) {
        ctx.fillStyle = 'rgba(20,12,8,0.42)';
        ctx.fillRect(sx, 0, 4, h);
      }
      ctx.fillStyle = '#ff8e47';
      ctx.fillRect(w * 0.635, 16, 4, h - 32);

      // Warm rim spotlight behind presenter
      const glow = ctx.createRadialGradient(w * 0.5, h * 0.44, 15, w * 0.5, h * 0.44, 210);
      glow.addColorStop(0, 'rgba(255, 142, 71, 0.24)');
      glow.addColorStop(1, 'rgba(255, 142, 71, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      const bob = Math.sin(phase * 0.9) * 2.5;
      const swayX = isSpeakingNow ? Math.sin(phase * 1.4) * 3.5 : Math.sin(phase * 0.5) * 1.5;
      const cx = w * 0.5 + swayX;
      const headY = h * 0.41 + bob;

      // Back flowing hair silhouette
      ctx.fillStyle = '#2d1c14';
      ctx.beginPath();
      ctx.ellipse(cx, headY + 34, 86, 118, 0, 0, Math.PI * 2);
      ctx.fill();

      // Structured executive navy-slate blazer shoulders
      const blazerGrad = ctx.createLinearGradient(cx - 125, headY + 95, cx + 125, h);
      blazerGrad.addColorStop(0, '#2c323e');
      blazerGrad.addColorStop(1, '#181b22');
      ctx.fillStyle = blazerGrad;
      ctx.beginPath();
      ctx.moveTo(cx - 135, h + 10);
      ctx.quadraticCurveTo(cx - 120, headY + 112, cx - 42, headY + 95);
      ctx.lineTo(cx + 42, headY + 95);
      ctx.quadraticCurveTo(cx + 120, headY + 112, cx + 135, h + 10);
      ctx.closePath();
      ctx.fill();

      // Ivory silk blouse V-neck + neck
      ctx.fillStyle = '#f4efe9';
      ctx.beginPath();
      ctx.moveTo(cx - 34, headY + 95);
      ctx.lineTo(cx, headY + 162);
      ctx.lineTo(cx + 34, headY + 95);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#dfb094';
      ctx.fillRect(cx - 21, headY + 46, 42, 62);

      // Gold pendant accent
      ctx.strokeStyle = '#e6b96c';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, headY + 92, 24, 0.25, Math.PI - 0.25);
      ctx.stroke();

      // Sculpted oval face with radial skin shading
      const faceGrad = ctx.createRadialGradient(cx - 12, headY - 12, 8, cx, headY, 74);
      faceGrad.addColorStop(0, '#f3cbb2');
      faceGrad.addColorStop(0.7, '#e2b194');
      faceGrad.addColorStop(1, '#c99377');
      ctx.fillStyle = faceGrad;
      ctx.beginPath();
      ctx.ellipse(cx, headY, 55, 69, 0, 0, Math.PI * 2);
      ctx.fill();

      // Soft cheek warmth
      ctx.fillStyle = 'rgba(214, 112, 102, 0.20)';
      ctx.beginPath();
      ctx.ellipse(cx - 28, headY + 12, 14, 9, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + 28, headY + 12, 14, 9, 0, 0, Math.PI * 2);
      ctx.fill();

      // Expressive eyes + blinking eyelids
      for (const side of [-1, 1]) {
        const ex = cx + side * 21;
        const ey = headY - 8;
        if (isBlinking) {
          ctx.strokeStyle = '#261710';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(ex, ey + 1, 9, 0.15, Math.PI - 0.15);
          ctx.stroke();
        } else {
          ctx.fillStyle = '#f8f5f1';
          ctx.beginPath();
          ctx.ellipse(ex, ey, 9.5, 6.2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#754824';
          ctx.beginPath();
          ctx.arc(ex, ey, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#09090b';
          ctx.beginPath();
          ctx.arc(ex, ey, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(ex - 1.6, ey - 1.5, 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
        // Arched brow
        ctx.strokeStyle = '#2a1a12';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(ex - 12 * side, ey - 13 - smoothMouth * 2.5);
        ctx.quadraticCurveTo(ex, ey - 17 - smoothMouth * 3, ex + 12 * side, ey - 11);
        ctx.stroke();
      }

      // Delicate nose contour
      ctx.strokeStyle = 'rgba(155, 102, 78, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, headY - 6);
      ctx.lineTo(cx - 2, headY + 14);
      ctx.lineTo(cx + 3, headY + 16);
      ctx.stroke();

      // Articulated lip-synced mouth
      const my = headY + 34;
      const openH = smoothMouth * 9.5;
      if (openH > 1.2) {
        ctx.fillStyle = '#3c1317';
        ctx.beginPath();
        ctx.ellipse(cx, my + openH * 0.35, 13.5, openH * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f7f3ed';
        ctx.fillRect(cx - 8, my - 1, 16, Math.min(3.5, openH * 0.45));
      }
      ctx.strokeStyle = '#be5d58';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cx - 15, my);
      ctx.quadraticCurveTo(cx, my - 3.5, cx + 15, my);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 13, my + 1);
      ctx.quadraticCurveTo(cx, my + 4.5 + openH * 0.9, cx + 13, my + 1);
      ctx.stroke();

      // Side-swept executive chestnut hair locks framing face
      const hairGrad = ctx.createLinearGradient(cx - 75, headY - 82, cx + 75, headY + 95);
      hairGrad.addColorStop(0, '#3a2419');
      hairGrad.addColorStop(0.5, '#4b3022');
      hairGrad.addColorStop(1, '#241610');
      ctx.fillStyle = hairGrad;
      ctx.beginPath();
      ctx.moveTo(cx - 58, headY - 20);
      ctx.quadraticCurveTo(cx - 48, headY - 86, cx + 14, headY - 82);
      ctx.quadraticCurveTo(cx + 76, headY - 68, cx + 72, headY + 40);
      ctx.quadraticCurveTo(cx + 58, headY + 98, cx + 44, headY + 110);
      ctx.quadraticCurveTo(cx + 52, headY + 25, cx + 48, headY - 26);
      ctx.quadraticCurveTo(cx + 4, headY - 52, cx - 44, headY - 32);
      ctx.quadraticCurveTo(cx - 58, headY + 22, cx - 46, headY + 104);
      ctx.quadraticCurveTo(cx - 74, headY + 70, cx - 64, headY - 6);
      ctx.closePath();
      ctx.fill();

      // Clean broadcast nameplate + speaking bars
      ctx.fillStyle = 'rgba(10, 10, 14, 0.72)';
      ctx.fillRect(14, h - 42, 224, 28);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText('MetaMate AI Presenter', 24, h - 24);
      for (let b = 0; b < 4; b++) {
        const bh = isSpeakingNow ? Math.max(4, Math.round((0.35 + smoothMouth * 0.65) * (8 + (b % 2) * 6))) : 3;
        ctx.fillStyle = isSpeakingNow ? '#ff6b1a' : '#6b7280';
        ctx.fillRect(190 + b * 7, h - 22 - bh / 2, 4, bh);
      }
    };

    drawFrame();
    virtualCamTimer = window.setInterval(drawFrame, 42);
    virtualCamStream = virtualCamCanvas.captureStream(24);
    return virtualCamStream.getVideoTracks()[0].clone();
  }

  // Expose function for Node server to inject Gemini Live 24kHz PCM directly into Meet microphone
  window.__metamatePlayPcm24k = (base64Pcm) => {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!outCtx || !outDest) {
        ensureOutgoingMicPipeline();
      }
      if (!outCtx || !outDest) return;
      if (outCtx.state === 'suspended') outCtx.resume().catch(() => {});
      const binary = atob(base64Pcm);
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
      const view = new DataView(bytes.buffer);
      const samples = Math.floor(len / 2);
      if (samples === 0) return;
      const floats = new Float32Array(samples);
      let sumSq = 0;
      for (let i = 0; i < samples; i++) {
        const s = view.getInt16(i * 2, true) / 32768;
        floats[i] = s;
        sumSq += s * s;
      }
      currentSpeechEnergy = Math.min(1, Math.sqrt(sumSq / samples) * 3.8);
      lastSpeechAt = Date.now();
      const buf = outCtx.createBuffer(1, samples, 24000);
      buf.getChannelData(0).set(floats);
      const src = outCtx.createBufferSource();
      src.buffer = buf;
      // Boost clarity slightly while avoiding clipping
      const gainNode = outCtx.createGain();
      gainNode.gain.value = 1.0;
      src.connect(gainNode);
      gainNode.connect(outDest);
      const startAt = Math.max(outCtx.currentTime + 0.015, nextPlayTime);
      src.start(startAt);
      nextPlayTime = startAt + buf.duration;
      activeSources.push(src);
      src.onended = () => {
        activeSources = activeSources.filter((s) => s !== src);
        if (activeSources.length === 0) currentSpeechEnergy = 0;
      };
    } catch {}
  };

  window.__metamateFlushAudio = () => {
    for (const src of activeSources) {
      try { src.stop(); } catch {}
    }
    activeSources = [];
    currentSpeechEnergy = 0;
    if (outCtx) nextPlayTime = outCtx.currentTime;
  };

  // Override getUserMedia so Google Meet receives BOTH our live WebAudio mic AND animated 3D female presenter camera!
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const wantsAudio = Boolean(constraints && constraints.audio);
      const wantsVideo = Boolean(constraints && constraints.video);
      if (!wantsAudio && !wantsVideo) {
        return origGetUserMedia(constraints);
      }
      const tracks = [];
      if (wantsAudio) {
        tracks.push(ensureOutgoingMicPipeline());
      }
      if (wantsVideo) {
        try {
          tracks.push(ensureVirtualCameraPipeline());
        } catch {
          try {
            const vidStream = await origGetUserMedia({ video: constraints.video, audio: false });
            for (const vt of vidStream.getVideoTracks()) tracks.push(vt);
          } catch {}
        }
      }
      return new MediaStream(tracks);
    };
  }

  // Incoming Remote Participant Audio Tap (WebRTC RTCPeerConnection ontrack -> continuous 16kHz PCM -> Node)
  let inCtx = null;
  let inMixer = null;
  let inProcessor = null;
  const tappedTrackIds = new Set();
  const hiddenAudioSinks = [];

  function ensureIncomingTap() {
    if (inCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    inCtx = new AC({ sampleRate: 16000 });
    inMixer = inCtx.createGain();
    inMixer.gain.value = 1.0;
    inProcessor = inCtx.createScriptProcessor(4096, 1, 1);
    const silentOut = inCtx.createGain();
    silentOut.gain.value = 0;

    inMixer.connect(inProcessor);
    inProcessor.connect(silentOut);
    silentOut.connect(inCtx.destination);

    // Stream continuous 16kHz PCM frames (including silence!) whenever remote tracks are tapped
    // so Gemini Live API's built-in VAD reliably detects speech start, barge-in, and end-of-turn.
    inProcessor.onaudioprocess = (ev) => {
      if (typeof window.__metamateAudioIn !== 'function') return;
      if (tappedTrackIds.size === 0) return;
      const input = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      const buf = new ArrayBuffer(input.length * 2);
      const view = new DataView(buf);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        sumSq += s * s;
        view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      }
      const rms = Math.sqrt(sumSq / Math.max(1, input.length));
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
      window.__metamateAudioIn(btoa(bin), rms);
    };
  }

  function tapRemoteAudioTrack(track) {
    if (!track || track.kind !== 'audio') return;
    if (track.readyState === 'ended') return;
    if (tappedTrackIds.has(track.id) || outgoingTrackIds.has(track.id)) return;
    tappedTrackIds.add(track.id);
    try {
      ensureIncomingTap();
      if (inCtx.state === 'suspended') inCtx.resume().catch(() => {});
      const stream = new MediaStream([track]);
      // Workaround for Chromium WebRTC bug (#933677): a muted <audio> sink forces WebRTC decoding into WebAudio
      const sink = new Audio();
      sink.muted = true;
      sink.autoplay = true;
      sink.srcObject = stream;
      sink.play().catch(() => {});
      hiddenAudioSinks.push(sink);

      const src = inCtx.createMediaStreamSource(stream);
      src.connect(inMixer);

      track.addEventListener('ended', () => {
        tappedTrackIds.delete(track.id);
      });
    } catch {}
  }

  // Hook RTCPeerConnection to automatically tap every remote participant audio track
  const OrigRTCPC = window.RTCPeerConnection;
  if (OrigRTCPC) {
    window.RTCPeerConnection = function (...args) {
      const pc = new OrigRTCPC(...args);
      pc.addEventListener('track', (ev) => {
        if (ev.track && ev.track.kind === 'audio') {
          tapRemoteAudioTrack(ev.track);
        }
      });
      return pc;
    };
    window.RTCPeerConnection.prototype = OrigRTCPC.prototype;
  }

  // Fallback periodic scan for any <audio>/<video> elements with remote audio tracks
  window.__metamateScanRemoteAudio = () => {
    let count = 0;
    document.querySelectorAll('audio, video').forEach((el) => {
      const stream = el.srcObject;
      if (stream && typeof stream.getAudioTracks === 'function') {
        for (const tr of stream.getAudioTracks()) {
          tapRemoteAudioTrack(tr);
          count++;
        }
      }
    });
    return {
      tappedCount: tappedTrackIds.size,
      scannedElements: count,
      outCtxState: outCtx ? outCtx.state : 'none',
      inCtxState: inCtx ? inCtx.state : 'none',
    };
  };

  // Remote Shared Screen Capture with 160x90 pixel-diff change detection
  let prevScreenPixels = null;
  window.__metamateCaptureRemoteScreen = () => {
    const videos = Array.from(document.querySelectorAll('video')).filter(
      (v) => v.readyState >= 2 && v.videoWidth >= 640 && v.videoHeight >= 360
    );
    if (videos.length === 0) return null;
    videos.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const scoreA = ra.width * ra.height + a.videoWidth * a.videoHeight * 0.25;
      const scoreB = rb.width * rb.height + b.videoWidth * b.videoHeight * 0.25;
      return scoreB - scoreA;
    });
    const target = videos[0];
    const diffCanvas = document.createElement('canvas');
    diffCanvas.width = 160;
    diffCanvas.height = 90;
    const dCtx = diffCanvas.getContext('2d');
    if (!dCtx) return null;
    dCtx.drawImage(target, 0, 0, 160, 90);
    const pixels = dCtx.getImageData(0, 0, 160, 90).data;

    let changePercent = 100;
    if (prevScreenPixels && prevScreenPixels.length === pixels.length) {
      let changed = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const delta =
          Math.abs(pixels[i] - prevScreenPixels[i]) +
          Math.abs(pixels[i + 1] - prevScreenPixels[i + 1]) +
          Math.abs(pixels[i + 2] - prevScreenPixels[i + 2]);
        if (delta > 42) changed++;
      }
      changePercent = (changed / (160 * 90)) * 100;
    }

    if (changePercent < 5.5) {
      return { skipped: true, changePercent: Number(changePercent.toFixed(1)), width: target.videoWidth, height: target.videoHeight };
    }
    prevScreenPixels = new Uint8ClampedArray(pixels);

    const cap = document.createElement('canvas');
    const scale = Math.min(1, 960 / target.videoWidth);
    cap.width = Math.round(target.videoWidth * scale);
    cap.height = Math.round(target.videoHeight * scale);
    const cCtx = cap.getContext('2d');
    if (!cCtx) return null;
    cCtx.drawImage(target, 0, 0, cap.width, cap.height);
    return {
      skipped: false,
      changePercent: Number(changePercent.toFixed(1)),
      width: target.videoWidth,
      height: target.videoHeight,
      jpegBase64: cap.toDataURL('image/jpeg', 0.72),
    };
  };
})();
`;

export class PlaywrightGoogleMeetBot {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private stopped = false;
  private admitted = false;
  private screenshotTimer: NodeJS.Timeout | null = null;
  private monitorTimer: NodeJS.Timeout | null = null;
  private screenTimer: NodeJS.Timeout | null = null;
  private callbacks: MeetBotCallbacks;

  constructor(callbacks: MeetBotCallbacks) {
    this.callbacks = callbacks;
  }

  public isAdmitted(): boolean {
    return this.admitted;
  }

  private async launchPersistentBrowser(statusLabel: string, statusDetail: string): Promise<void> {
    const execPath = resolveChromiumExecutablePath();
    if (!execPath) {
      throw new Error('Chromium executable was not found on this server.');
    }

    // Close any prior bot instance cleanly so persistent Chromium profile never hits SingletonLock
    if (activeBotInstance && activeBotInstance !== this) {
      await activeBotInstance.leaveAndClose();
    }
    activeBotInstance = this;

    fs.mkdirSync(BOT_PROFILE_DIR, { recursive: true });
    // Remove stale SingletonLock if present after an unexpected container restart
    for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      try {
        fs.unlinkSync(path.join(BOT_PROFILE_DIR, lockName));
      } catch {
        // ignore if absent
      }
    }

    this.stopped = false;
    this.admitted = false;
    this.callbacks.onStatus(statusLabel, statusDetail);

    // Match actual Linux x86_64 Chromium 155 engine so User-Agent & Sec-CH-UA headers stay consistent
    this.context = await chromium.launchPersistentContext(BOT_PROFILE_DIR, {
      executablePath: execPath,
      headless: true,
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 720 },
      locale: 'en-US',
      permissions: ['microphone', 'camera'],
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-blink-features=AutomationControlled',
        '--disable-notifications',
        '--window-size=1280,720',
      ],
    });

    await this.context.addInitScript(MEET_AUDIO_VIDEO_BRIDGE_INIT_SCRIPT);
    const existingPages = this.context.pages();
    this.page = existingPages[0] || (await this.context.newPage());

    await this.page.exposeFunction('__metamateAudioIn', (pcm16Base64: string, rms: number) => {
      if (!this.stopped && this.admitted) {
        this.callbacks.onRemoteAudioIn(pcm16Base64, rms);
      }
    });

    this.startScreenshotLoop();
  }

  /**
   * Opens the persistent Chromium profile to Google Sign-In -> Google Meet inside the
   * Interactive Live Browser View so the user can sign in once with their MetaMate bot account.
   */
  public async openForLogin(): Promise<void> {
    await this.launchPersistentBrowser(
      'Bot Account Sign-In',
      'Opening Google Sign-In in the persistent MetaMate browser profile. Sign in once using the interactive viewport, then click Start Meeting.'
    );
    if (!this.page || this.stopped) return;
    await this.page.goto('https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com%2F', {
      waitUntil: 'domcontentloaded',
      timeout: 35000,
    });
    await this.delay(1800);
    await this.emitScreenshotNow();
    const curUrl = this.page.url();
    if (/^https:\/\/meet\.google\.com/i.test(curUrl)) {
      this.callbacks.onStatus(
        'Bot Account Signed In',
        'MetaMate browser profile is already signed into Google Meet! Paste a Meet URL and click Start Meeting.'
      );
    } else {
      this.callbacks.onStatus(
        'Bot Account Sign-In',
        'Click the email field in the live browser above and sign in with a Google account for MetaMate. Your session is saved automatically for future meetings.'
      );
    }
  }

  public async join(params: { meetUrl: string; displayName: string }): Promise<void> {
    const validation = validateGoogleMeetUrlStrict(params.meetUrl);
    if (!validation.valid) {
      throw new Error(validation.reason || 'Invalid Google Meet URL.');
    }

    await this.launchPersistentBrowser(
      'Launching Chromium',
      `Opening ${validation.normalizedUrl} in persistent Playwright Chromium...`
    );
    if (!this.page || this.stopped) return;

    this.callbacks.onStatus('Loading Google Meet', `Navigating to ${validation.normalizedUrl}...`);
    await this.page.goto(validation.normalizedUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await this.delay(2500);
    if (this.stopped || !this.page) return;

    // Start admission & in-call watcher immediately so manual clicks in interactive view also trigger AI voice
    this.startAdmissionAndSessionWatcher();
    await this.emitScreenshotNow();

    // Check if redirected to Google Sign-In (never bypass auth!)
    const currentUrl = this.page.url();
    if (/accounts\.google\.com/i.test(currentUrl)) {
      this.callbacks.onStatus(
        'Google Sign-In Required',
        'Google Meet redirected to Sign-In. Sign in directly inside the interactive browser viewport above (saved automatically in MetaMate profile) and MetaMate will continue automatically.'
      );
      return;
    }

    // Dismiss optional pre-join dialogs ("Got it", "Continue without camera", etc.)
    const dismissSelectors = [
      'button:has-text("Got it")',
      'button:has-text("Dismiss")',
      'button:has-text("Continue without camera")',
      'button:has-text("Continue without microphone and camera")',
    ];
    for (const sel of dismissSelectors) {
      const btn = this.page.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click().catch(() => {});
        await this.delay(500);
      }
    }

    // Keep our animated virtual presenter camera ON along with the virtual microphone!

    // Fast-path: If bot profile is ALREADY signed into a Google account, "Join now" or "Ask to join" is immediately ready without guest input!
    const joinBtn = this.page
      .locator(
        'button:has-text("Ask to join"), button:has-text("Join now"), [role="button"]:has-text("Ask to join"), [role="button"]:has-text("Join now")'
      )
      .first();
    const nameInputQuick = this.page
      .locator('input[placeholder*="Your name" i], input[aria-label*="Your name" i], input[name="name"]')
      .first();

    const alreadySignedInReady =
      (await joinBtn.count()) > 0 &&
      (await joinBtn.isVisible().catch(() => false)) &&
      !((await nameInputQuick.count()) > 0 && (await nameInputQuick.isVisible().catch(() => false)));

    let filledName = false;
    if (!alreadySignedInReady) {
      // STEP 1: Automatically click Google Meet's official "Continue as guest" button if presented!
      const guestBtn = this.page
        .locator(
          'button:has-text("Continue as guest"), [role="button"]:has-text("Continue as guest"), a:has-text("Continue as guest"), button:has-text("Use without an account")'
        )
        .first();
      for (let i = 0; i < 4 && !this.stopped; i++) {
        if ((await guestBtn.count()) > 0 && (await guestBtn.isVisible().catch(() => false))) {
          this.callbacks.onStatus(
            'Continuing as Guest',
            'Clicked "Continue as guest" on Google Meet pre-join screen. Waiting for guest name & Join...'
          );
          await guestBtn.click().catch(() => {});
          await this.delay(2000);
          await this.emitScreenshotNow();
          break;
        }
        const quickCheck = this.page
          .locator('input[placeholder*="Your name" i], button:has-text("Ask to join"), button:has-text("Join now")')
          .first();
        if ((await quickCheck.count()) > 0 && (await quickCheck.isVisible().catch(() => false))) {
          break;
        }
        await this.delay(800);
      }

      if (this.stopped || !this.page) return;

      // STEP 2: Fill transparent AI participant name ("MetaMate AI (Role)") if guest name input is shown
      const nameSelectors = [
        'input[placeholder*="Your name" i]',
        'input[aria-label*="Your name" i]',
        'input[placeholder*="name" i]',
        'input[name="name"]',
        'input[type="text"]',
      ];
      for (let attempt = 0; attempt < 5 && !filledName && !this.stopped; attempt++) {
        // Stop waiting for name input if Join Now / Ask to join is already visible without it
        if (
          (await joinBtn.count()) > 0 &&
          (await joinBtn.isVisible().catch(() => false)) &&
          !((await nameInputQuick.count()) > 0 && (await nameInputQuick.isVisible().catch(() => false)))
        ) {
          break;
        }
        for (const sel of nameSelectors) {
          const inp = this.page.locator(sel).first();
          if ((await inp.count()) > 0 && (await inp.isVisible().catch(() => false))) {
            await inp.click().catch(() => {});
            await inp.fill(params.displayName);
            await this.delay(500);
            filledName = true;
            break;
          }
        }
        if (!filledName) {
          await this.delay(900);
        }
      }
    }

    await this.emitScreenshotNow();

    // STEP 3: Click "Ask to join" or "Join now"
    let joinFound = false;
    for (let i = 0; i < 8 && !this.stopped; i++) {
      if ((await joinBtn.count()) > 0 && (await joinBtn.isVisible().catch(() => false))) {
        joinFound = true;
        break;
      }
      await this.delay(1000);
    }

    if (!joinFound) {
      await this.emitScreenshotNow();
      const hardBlock = this.page
        .locator(
          'text=/You can\'t join this video call|Check your meeting code|Invalid video call name|must be signed in|requires a Google account/i'
        )
        .first();
      const gateText =
        (await hardBlock.count()) > 0 && (await hardBlock.isVisible().catch(() => false))
          ? ((await hardBlock.innerText().catch(() => '')) || '').trim()
          : '';
      this.callbacks.onStatus(
        gateText ? 'Guest Blocked — Sign In Needed' : 'Pre-Join Gate Encountered',
        gateText
          ? `Google Meet displayed: "${gateText}". Click "Sign In Bot Account (Once)" above to sign the embedded browser into a Google account so Google Meet allows entry.`
          : 'Google Meet did not expose an "Ask to join" or "Join now" button (see live browser preview). Click inside the viewport or use "Sign In Bot Account (Once)".'
      );
      return;
    }

    const joinText = ((await joinBtn.innerText().catch(() => '')) || '').trim();
    await joinBtn.click();
    await this.delay(2200);
    await this.emitScreenshotNow();

    // Immediately verify whether Google Meet blocked the anonymous guest join right after click
    const immediateBlock = this.page
      .locator('text=/You can\'t join this video call|You can\'t join this call|denied your request/i')
      .first();
    if ((await immediateBlock.count()) > 0 && (await immediateBlock.isVisible().catch(() => false))) {
      this.callbacks.onStatus(
        'Guest Blocked — Sign In Needed',
        'Google Meet rejected anonymous guest entry from this cloud headless browser ("You can\'t join this video call"). Click "Sign In Bot Account (Once)" above to sign the embedded browser into a Google account, or switch to Browser Media Bridge.'
      );
      return;
    }

    this.callbacks.onStatus(
      'Waiting Room',
      filledName
        ? `Entered guest name "${params.displayName}" and clicked "${joinText}". Look for MetaMate in your Google Meet window and click Admit!`
        : `Signed-in profile clicked "${joinText}". Waiting for room entry / host admission...`
    );
  }

  public async playPcm24kIntoMeet(base64Pcm: string): Promise<void> {
    if (this.stopped || !this.page || !this.admitted) return;
    try {
      await this.page.evaluate((b64) => {
        const win = window as unknown as { __metamatePlayPcm24k?: (d: string) => void };
        win.__metamatePlayPcm24k?.(b64);
      }, base64Pcm);
    } catch {
      // page closed or navigating
    }
  }

  public async flushMeetAudio(): Promise<void> {
    if (!this.page) return;
    try {
      await this.page.evaluate(() => {
        const win = window as unknown as { __metamateFlushAudio?: () => void };
        win.__metamateFlushAudio?.();
      });
    } catch {
      // ignore
    }
  }

  public async setMeetMicrophoneMuted(shouldMute: boolean): Promise<void> {
    if (!this.page || !this.admitted) return;
    try {
      const selector = shouldMute
        ? 'button[aria-label*="Turn off microphone" i]'
        : 'button[aria-label*="Turn on microphone" i]';
      const btn = this.page.locator(selector).first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click().catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  // -------------------------------------------------------------------------
  // Interactive Remote Browser Controls (Click, Type, Key, Scroll, Navigate)
  // -------------------------------------------------------------------------
  public async clickAt(normX: number, normY: number): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    const clampedX = Math.max(0, Math.min(1, Number(normX) || 0));
    const clampedY = Math.max(0, Math.min(1, Number(normY) || 0));
    const x = Math.round(clampedX * 1280);
    const y = Math.round(clampedY * 720);
    await this.page.mouse.click(x, y);
    await this.delay(260);
    await this.emitScreenshotNow();
  }

  public async typeText(text: string, pressEnter = false): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    const clean = String(text || '').slice(0, 500);
    if (clean) {
      await this.page.keyboard.type(clean, { delay: 18 });
    }
    if (pressEnter) {
      await this.page.keyboard.press('Enter');
    }
    await this.delay(220);
    await this.emitScreenshotNow();
  }

  public async pressKey(key: string): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    const allowedKeys = new Set([
      'Enter',
      'Backspace',
      'Escape',
      'Tab',
      'Space',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Delete',
      'PageUp',
      'PageDown',
      'Control+a',
    ]);
    if (!allowedKeys.has(key)) return;
    await this.page.keyboard.press(key);
    await this.delay(220);
    await this.emitScreenshotNow();
  }

  public async scrollBy(deltaX: number, deltaY: number): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    const dx = Math.max(-1200, Math.min(1200, Math.round(Number(deltaX) || 0)));
    const dy = Math.max(-1200, Math.min(1200, Math.round(Number(deltaY) || 0)));
    await this.page.mouse.wheel(dx, dy);
    await this.delay(200);
    await this.emitScreenshotNow();
  }

  public async navigateSafe(rawUrl: string): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return;
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(withScheme);
    } catch {
      throw new Error('Enter a valid https:// URL.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Only secure https:// URLs are permitted in remote browser control.');
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^0\.|^\[?::1\]?$/.test(host)
    ) {
      throw new Error('Navigation to local or private network addresses is blocked.');
    }
    await this.page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 25000 });
    await this.delay(800);
    await this.emitScreenshotNow();
  }

  public async goBack(): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
    await this.delay(400);
    await this.emitScreenshotNow();
  }

  public async reloadPage(): Promise<void> {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    await this.delay(800);
    await this.emitScreenshotNow();
  }

  public async refreshScreenshot(): Promise<void> {
    await this.emitScreenshotNow();
  }

  public async leaveAndClose(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.clearTimers();

    if (this.page && !this.page.isClosed()) {
      try {
        await this.flushMeetAudio();
        const leaveBtn = this.page.locator('button[aria-label*="Leave call" i]').first();
        if ((await leaveBtn.count()) > 0 && (await leaveBtn.isVisible().catch(() => false))) {
          await leaveBtn.click({ timeout: 2000 }).catch(() => {});
          await this.delay(500);
        }
      } catch {
        // ignore
      }
    }

    try {
      if (this.context) await this.context.close();
    } catch {
      // ignore
    }
    try {
      if (this.browser) await this.browser.close();
    } catch {
      // ignore
    }
    this.page = null;
    this.context = null;
    this.browser = null;
    if (activeBotInstance === this) {
      activeBotInstance = null;
    }
  }

  private clearTimers() {
    if (this.screenshotTimer) clearInterval(this.screenshotTimer);
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    if (this.screenTimer) clearInterval(this.screenTimer);
    this.screenshotTimer = null;
    this.monitorTimer = null;
    this.screenTimer = null;
  }

  private startScreenshotLoop() {
    if (this.screenshotTimer) clearInterval(this.screenshotTimer);
    this.screenshotTimer = setInterval(() => {
      void this.emitScreenshotNow();
    }, 1200);
  }

  private async emitScreenshotNow() {
    if (this.stopped || !this.page || this.page.isClosed()) return;
    try {
      const buf = await this.page.screenshot({ type: 'jpeg', quality: 55 });
      this.callbacks.onBrowserFrame(`data:image/jpeg;base64,${buf.toString('base64')}`, this.page.url());
    } catch {
      // ignore transient navigation screenshot errors
    }
  }

  private startAdmissionAndSessionWatcher() {
    if (this.monitorTimer) return;
    let waitedSec = 0;
    this.monitorTimer = setInterval(async () => {
      if (this.stopped || !this.page) return;
      if (this.page.isClosed()) {
        this.callbacks.onMeetingEnded('Browser window was closed.');
        await this.leaveAndClose();
        return;
      }

      try {
        if (!this.admitted) {
          waitedSec += 2;
          const leaveBtn = this.page.locator('button[aria-label*="Leave call" i]').first();
          const peopleBtn = this.page
            .locator('button[aria-label*="Show everyone" i], button[aria-label*="People" i]')
            .first();
          const inCall =
            ((await leaveBtn.count()) > 0 && (await leaveBtn.isVisible().catch(() => false))) ||
            ((await peopleBtn.count()) > 0 && (await peopleBtn.isVisible().catch(() => false)));

          if (inCall) {
            this.admitted = true;
            this.callbacks.onStatus('Connected', 'Host admitted MetaMate into the live Google Meet session!');
            // Ensure Google Meet did not auto-mute the guest microphone upon entering the room
            await this.setMeetMicrophoneMuted(false);
            await this.emitScreenshotNow();
            // Ensure remote audio elements are tapped
            await this.page
              .evaluate(() => {
                const win = window as unknown as { __metamateScanRemoteAudio?: () => unknown };
                return win.__metamateScanRemoteAudio?.();
              })
              .catch(() => {});
            this.startRemoteScreenCaptureLoop();
            this.callbacks.onAdmitted();
            return;
          }

          const denied = this.page
            .locator(
              'text=/You can\'t join this video call|You can\'t join this call|denied your request|removed from the meeting|Meeting has ended/i'
            )
            .first();
          if ((await denied.count()) > 0 && (await denied.isVisible().catch(() => false))) {
            const msg = ((await denied.innerText().catch(() => '')) || "You can't join this video call").trim();
            this.callbacks.onStatus(
              'Guest Blocked — Sign In Needed',
              `Google Meet displayed "${msg}". Google Meet blocks anonymous headless guests from cloud servers even on Open rooms. Click "Sign In Bot Account (Once)" above to sign the embedded browser into a Google account, or use Browser Media Bridge.`
            );
            this.callbacks.onError(
              `Google Meet blocked anonymous guest entry ("${msg}"). Click "Sign In Bot Account (Once)" to authenticate the bot browser profile, then start the meeting again.`
            );
            // Keep browser open so user can inspect or navigate, just stop waiting-room polling loop
            if (this.monitorTimer) {
              clearInterval(this.monitorTimer);
              this.monitorTimer = null;
            }
            return;
          }

          if (waitedSec >= 300) {
            this.callbacks.onError('Waiting room admission timed out after 5 minutes.');
            await this.leaveAndClose();
          }
        } else {
          // Periodically scan for newly joined participants' audio tracks
          await this.page
            .evaluate(() => {
              const win = window as unknown as { __metamateScanRemoteAudio?: () => unknown };
              return win.__metamateScanRemoteAudio?.();
            })
            .catch(() => {});

          const ended = this.page
            .locator('text=/You left the meeting|The meeting has ended|Return to home screen|removed from the meeting/i')
            .first();
          if ((await ended.count()) > 0 && (await ended.isVisible().catch(() => false))) {
            this.callbacks.onMeetingEnded('Google Meet call ended.');
            await this.leaveAndClose();
          }
        }
      } catch {
        // ignore transient evaluation errors
      }
    }, 2000);
  }

  private startRemoteScreenCaptureLoop() {
    this.screenTimer = setInterval(async () => {
      if (this.stopped || !this.admitted || !this.page || this.page.isClosed()) return;
      try {
        const res = (await this.page.evaluate(() => {
          const win = window as unknown as {
            __metamateCaptureRemoteScreen?: () => {
              skipped: boolean;
              changePercent: number;
              width: number;
              height: number;
              jpegBase64?: string;
            } | null;
          };
          return win.__metamateCaptureRemoteScreen?.() ?? null;
        })) as {
          skipped: boolean;
          changePercent: number;
          width: number;
          height: number;
          jpegBase64?: string;
        } | null;

        if (res && !res.skipped && res.jpegBase64) {
          this.callbacks.onRemoteScreenFrame(res.jpegBase64, res.width, res.height, res.changePercent);
        }
      } catch {
        // ignore
      }
    }, 3000);
  }

  private delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

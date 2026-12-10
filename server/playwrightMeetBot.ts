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
      for (let i = 0; i < samples; i++) {
        floats[i] = view.getInt16(i * 2, true) / 32768;
      }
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
      };
    } catch {}
  };

  window.__metamateFlushAudio = () => {
    for (const src of activeSources) {
      try { src.stop(); } catch {}
    }
    activeSources = [];
    if (outCtx) nextPlayTime = outCtx.currentTime;
  };

  // Override getUserMedia so Google Meet uses our real WebAudio virtual mic track
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const wantsAudio = Boolean(constraints && constraints.audio);
      const wantsVideo = Boolean(constraints && constraints.video);
      if (!wantsAudio) {
        return origGetUserMedia(constraints);
      }
      const audioTrack = ensureOutgoingMicPipeline();
      const tracks = [audioTrack];
      if (wantsVideo) {
        try {
          const vidStream = await origGetUserMedia({ video: constraints.video, audio: false });
          for (const vt of vidStream.getVideoTracks()) tracks.push(vt);
        } catch {}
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

    // Turn camera OFF while keeping our virtual microphone ON so MetaMate can speak
    const camOffSelectors = [
      'button[aria-label*="Turn off camera" i]',
      'div[role="button"][aria-label*="Turn off camera" i]',
    ];
    for (const sel of camOffSelectors) {
      const camBtn = this.page.locator(sel).first();
      if ((await camBtn.count()) > 0 && (await camBtn.isVisible().catch(() => false))) {
        await camBtn.click().catch(() => {});
        await this.delay(400);
        break;
      }
    }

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

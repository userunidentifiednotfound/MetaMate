// Studio-Grade Web Audio Multi-Track SaaS Commercial Music Synthesizer
// Produces modern Apple / Stripe / Linear style upbeat electronic commercial music
// with zero external royalties and clean AudioContext routing for MediaRecorder export.

export type PromoMusicTrackId = 'velocity_launch' | 'executive_pulse' | 'keynote_uplift';

export interface PromoMusicPreset {
  id: PromoMusicTrackId;
  name: string;
  bpm: number;
  vibe: string;
  chords: number[][]; // MIDI note numbers per bar (4-bar loop)
  bassNotes: number[];
  arpPattern: number[];
  synthType: OscillatorType;
  padFilterHz: number;
}

export const PROMO_MUSIC_PRESETS: PromoMusicPreset[] = [
  {
    id: 'velocity_launch',
    name: 'Velocity Launch',
    bpm: 122,
    vibe: 'Bright Modern SaaS · Stripe / Linear Energy',
    // Fmaj7 -> G6 -> Em7 -> Am9 (uplifting major-7th tech progression)
    chords: [
      [53, 57, 60, 64],
      [55, 59, 62, 64],
      [52, 55, 59, 62],
      [57, 60, 64, 67, 71],
    ],
    bassNotes: [41, 43, 40, 45],
    arpPattern: [0, 1, 2, 3, 2, 1, 3, 2],
    synthType: 'triangle',
    padFilterHz: 1850,
  },
  {
    id: 'executive_pulse',
    name: 'Executive Pulse',
    bpm: 114,
    vibe: 'Minimal Deep Tech · Confident & Sleek',
    // Dm9 -> Bbmaj7 -> Fmaj7 -> Csus4
    chords: [
      [50, 53, 57, 60, 64],
      [46, 50, 53, 57],
      [53, 57, 60, 64],
      [48, 53, 55, 60],
    ],
    bassNotes: [38, 34, 41, 36],
    arpPattern: [0, 2, 1, 3, 0, 3, 2, 1],
    synthType: 'sine',
    padFilterHz: 1350,
  },
  {
    id: 'keynote_uplift',
    name: 'Keynote Uplift',
    bpm: 126,
    vibe: 'High-Energy Social Reels & Product Launch',
    // Cmaj7 -> Gmaj7 -> Am7 -> Fmaj7
    chords: [
      [48, 52, 55, 59],
      [55, 59, 62, 66],
      [57, 60, 64, 67],
      [53, 57, 60, 64],
    ],
    bassNotes: [36, 43, 45, 41],
    arpPattern: [0, 2, 3, 1, 2, 3, 1, 0],
    synthType: 'sawtooth',
    padFilterHz: 2100,
  },
];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class PromoMusicEngine {
  private ctx: AudioContext;
  private masterGain: GainNode;
  private duckGain: GainNode;
  private compressor: DynamicsCompressorNode;
  private noiseBuffer: AudioBuffer;
  private timerId: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private running = false;
  private preset: PromoMusicPreset = PROMO_MUSIC_PRESETS[0];
  private baseVolume = 0.42;

  constructor(audioContext: AudioContext, destination: AudioNode) {
    this.ctx = audioContext;

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.14;

    this.duckGain = this.ctx.createGain();
    this.duckGain.gain.value = 1.0;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.baseVolume;

    this.compressor.connect(this.duckGain);
    this.duckGain.connect(this.masterGain);
    this.masterGain.connect(destination);

    // Pre-build short stereo white-noise buffer for crisp hi-hats, claps & transition risers
    const bufferSize = this.ctx.sampleRate * 1.5;
    this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  setTrack(trackId: PromoMusicTrackId) {
    this.preset = PROMO_MUSIC_PRESETS.find((p) => p.id === trackId) || PROMO_MUSIC_PRESETS[0];
  }

  setVolume(vol: number) {
    this.baseVolume = Math.max(0, Math.min(1, vol));
    this.masterGain.gain.setTargetAtTime(this.baseVolume, this.ctx.currentTime, 0.05);
  }

  /** Smoothly duck music under voiceover narration */
  setDucked(ducked: boolean) {
    const target = ducked ? 0.34 : 0.96;
    this.duckGain.gain.setTargetAtTime(target, this.ctx.currentTime, ducked ? 0.08 : 0.25);
  }

  /** Play a crisp modern swoosh/riser at scene transitions */
  triggerSceneSwoosh() {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.4;
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(2800, now + 0.26);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);
    src.start(now);
    src.stop(now + 0.35);
  }

  /** Play a warm resonant finale chime at the MetaMate CTA outro */
  triggerFinaleHit() {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    const chord = [60, 64, 67, 72];
    for (const note of chord) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(note), now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
      osc.connect(gain);
      gain.connect(this.compressor);
      osc.start(now);
      osc.stop(now + 1.85);
    }
  }

  start(trackId?: PromoMusicTrackId) {
    if (trackId) this.setTrack(trackId);
    this.stop();
    this.running = true;
    this.currentStep = 0;
    this.nextStepTime = this.ctx.currentTime + 0.04;
    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.masterGain.gain.setValueAtTime(0.001, this.ctx.currentTime);
    this.masterGain.gain.linearRampToValueAtTime(this.baseVolume, this.ctx.currentTime + 0.35);

    this.timerId = window.setInterval(() => {
      if (!this.running) return;
      const stepDur = 60 / this.preset.bpm / 4; // 16th-note resolution
      while (this.nextStepTime < this.ctx.currentTime + 0.16) {
        this.scheduleStep(this.currentStep, this.nextStepTime, stepDur);
        this.nextStepTime += stepDur;
        this.currentStep = (this.currentStep + 1) % 64; // 4 bars x 16 steps
      }
    }, 35);
  }

  stop() {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.06);
    } catch {
      // ignore if AudioContext already closed
    }
  }

  private scheduleStep(step: number, time: number, stepDur: number) {
    const barIndex = Math.floor(step / 16) % this.preset.chords.length;
    const stepInBar = step % 16;
    const chord = this.preset.chords[barIndex];
    const bassMidi = this.preset.bassNotes[barIndex];

    // 1. Tight Modern Four-on-the-Floor Kick (steps 0, 4, 8, 12)
    if (stepInBar % 4 === 0) {
      this.playKick(time);
    }

    // 2. Crisp Clap / Rimshot on beats 2 & 4 (steps 4, 12)
    if (stepInBar === 4 || stepInBar === 12) {
      this.playClap(time);
    }

    // 3. Driving Off-Beat & 16th Hi-Hat Groove
    if (stepInBar % 2 === 0) {
      const accent = stepInBar % 4 === 2 ? 0.095 : 0.045;
      this.playHiHat(time, accent, stepInBar % 4 === 2 ? 0.07 : 0.035);
    } else if (stepInBar === 15) {
      this.playHiHat(time, 0.055, 0.05);
    }

    // 4. Warm Analog Chord Pad Swell on bar downbeat + rhythmic stab on step 10
    if (stepInBar === 0) {
      this.playChordPad(chord, time, stepDur * 15.2, 0.075);
    } else if (stepInBar === 10) {
      this.playChordPad(chord, time, stepDur * 4.2, 0.05);
    }

    // 5. Punchy Sidechained Sub/Synth Bass
    if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 8 || stepInBar === 11 || stepInBar === 14) {
      const octaveBoost = stepInBar === 14 ? 12 : 0;
      this.playBass(midiToFreq(bassMidi + octaveBoost), time, stepDur * 2.1);
    }

    // 6. Sparkling Tech Pluck Arpeggiator (8th-note modern SaaS shimmer)
    if (stepInBar % 2 === 0) {
      const arpSlot = Math.floor(stepInBar / 2) % this.preset.arpPattern.length;
      const noteIdx = this.preset.arpPattern[arpSlot] % chord.length;
      const arpMidi = chord[noteIdx] + 12;
      this.playPluck(midiToFreq(arpMidi), time, stepDur * 1.8);
    }
  }

  private playKick(time: number) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(142, time);
    osc.frequency.exponentialRampToValueAtTime(44, time + 0.085);

    gain.gain.setValueAtTime(0.48, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);

    osc.connect(gain);
    gain.connect(this.compressor);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  private playClap(time: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1450;
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.14, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);
    src.start(time);
    src.stop(time + 0.15);
  }

  private playHiHat(time: number, level: number, decay: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 7800;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);
    src.start(time);
    src.stop(time + decay + 0.02);
  }

  private playBass(freq: number, time: number, dur: number) {
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, time);
    filter.frequency.exponentialRampToValueAtTime(160, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.24, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  private playChordPad(chord: number[], time: number, dur: number, level: number) {
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(this.preset.padFilterHz * 0.55, time);
    filter.frequency.linearRampToValueAtTime(this.preset.padFilterHz, time + dur * 0.35);
    filter.frequency.exponentialRampToValueAtTime(600, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.08);
    gain.gain.setValueAtTime(level * 0.85, time + dur * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    filter.connect(gain);
    gain.connect(this.compressor);

    for (const midi of chord) {
      const osc = this.ctx.createOscillator();
      osc.type = this.preset.synthType;
      osc.frequency.setValueAtTime(midiToFreq(midi), time);
      osc.detune.setValueAtTime((Math.random() - 0.5) * 6, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.04);
    }
  }

  private playPluck(freq: number, time: number, dur: number) {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3400, time);
    filter.frequency.exponentialRampToValueAtTime(900, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.085, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }
}

// Web Audio mixer, procedural library soundscape, music loop, and synthesized game/UI effects.
import {
  readAudioSettings,
  sanitizeAudioSettings,
  subscribeAudioSettings,
  writeAudioSettings,
  type AudioSettings,
} from './settings';

export type SfxCue =
  | 'ui-click'
  | 'book-pickup'
  | 'score-bank'
  | 'globe-lift'
  | 'globe-drop'
  | 'dash'
  | 'tag-transfer'
  | 'shush'
  | 'stamp'
  | 'squawk';

type StoppableSource = AudioBufferSourceNode | OscillatorNode;

const TAU = Math.PI * 2;
const MIN_GAIN = 0.0001;
const WAVETABLE_SIZE = 4096;
const SINE_WAVE = Float32Array.from(
  { length: WAVETABLE_SIZE },
  (_, index) => Math.sin((TAU * index) / WAVETABLE_SIZE),
);

function midiFrequency(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function disconnectOnEnd(source: StoppableSource, nodes: AudioNode[]): void {
  source.addEventListener(
    'ended',
    () => {
      source.disconnect();
      for (const node of nodes) node.disconnect();
    },
    { once: true },
  );
}

export class Sfx {
  private readonly ctx: AudioContext;
  private readonly ownsContext: boolean;
  private readonly masterBus: GainNode;
  private readonly musicBus: GainNode;
  private readonly sfxBus: GainNode;
  private readonly ambienceBus: GainNode;
  private readonly scoreBus: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private settings: AudioSettings;
  private ambienceSource: AudioBufferSourceNode | null = null;
  private scoreSource: AudioBufferSourceNode | null = null;
  private ambienceBuffer: AudioBuffer | null = null;
  private scoreBuffer: AudioBuffer | null = null;
  private readonly cueLastAt = new Map<SfxCue, number>();
  private unsubscribeSettings: (() => void) | null = null;
  private visibilityTimer: number | null = null;
  private manuallySuspended = false;
  private destroyed = false;

  private readonly onUserGesture = () => {
    if (!this.manuallySuspended && !document.hidden && this.ctx.state === 'suspended') void this.resume();
  };

  private readonly onVisibilityChange = () => {
    if (document.hidden) {
      this.fadeMasterTo(0, 0.08);
      if (this.ownsContext) {
        this.clearVisibilityTimer();
        this.visibilityTimer = window.setTimeout(() => {
          this.visibilityTimer = null;
          if (document.hidden && this.ctx.state === 'running') void this.ctx.suspend();
        }, 120);
      }
      return;
    }
    this.clearVisibilityTimer();
    if (!this.manuallySuspended) void this.resume();
  };

  constructor(ctx?: AudioContext) {
    this.ownsContext = !ctx;
    this.ctx = ctx ?? new AudioContext();
    this.settings = readAudioSettings();

    this.masterBus = this.ctx.createGain();
    this.musicBus = this.ctx.createGain();
    this.sfxBus = this.ctx.createGain();
    this.ambienceBus = this.ctx.createGain();
    this.scoreBus = this.ctx.createGain();
    this.limiter = this.ctx.createDynamicsCompressor();

    this.limiter.threshold.value = -10;
    this.limiter.knee.value = 8;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.2;
    this.ambienceBus.gain.value = 0.46;
    this.scoreBus.gain.value = 0.62;

    this.ambienceBus.connect(this.musicBus);
    this.scoreBus.connect(this.musicBus);
    this.musicBus.connect(this.masterBus);
    this.sfxBus.connect(this.masterBus);
    this.masterBus.connect(this.limiter).connect(this.ctx.destination);
    this.applySettings(this.settings, true);

    this.unsubscribeSettings = subscribeAudioSettings((settings) => this.applySettings(settings));
    window.addEventListener('pointerdown', this.onUserGesture);
    window.addEventListener('keydown', this.onUserGesture);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    // Sources can be scheduled while suspended; they begin sample-accurately when a gesture resumes the context.
    this.startSoundscape();
    if (!document.hidden && this.ctx.state === 'running') void this.resume();
  }

  get audioCtx(): AudioContext {
    return this.ctx;
  }

  get audioSettings(): Readonly<AudioSettings> {
    return this.settings;
  }

  setAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
    return writeAudioSettings(patch);
  }

  setMuted(muted: boolean): void {
    this.setAudioSettings({ muted });
  }

  // Route externally-created local effects (the parrot's private mic snapshot) through the same
  // SFX volume, master volume and limiter as every synthesized cue.
  connectEffect(node: AudioNode): void {
    if (!this.destroyed) node.connect(this.sfxBus);
  }

  async resume(): Promise<void> {
    if (this.destroyed || document.hidden) return;
    this.manuallySuspended = false;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Autoplay policy may still require the next pointer/key gesture; listeners remain attached.
        return;
      }
    }
    if (this.destroyed) return;
    this.startSoundscape();
    this.applySettings(this.settings);
  }

  async suspend(): Promise<void> {
    if (this.destroyed) return;
    this.manuallySuspended = true;
    this.fadeMasterTo(0, 0.04);
    if (this.ctx.state === 'running') {
      try {
        await this.ctx.suspend();
      } catch {
        // A closed/shared context may reject; the output bus is already silent.
      }
    }
  }

  startSoundscape(): void {
    if (this.destroyed) return;
    if (!this.ambienceSource) {
      this.ambienceBuffer ??= this.createLibraryAmbienceBuffer(8);
      const source = this.ctx.createBufferSource();
      source.buffer = this.ambienceBuffer;
      source.loop = true;
      source.connect(this.ambienceBus);
      source.start();
      this.ambienceSource = source;
    }
    if (!this.scoreSource) {
      this.scoreBuffer ??= this.createMusicBuffer(12);
      const source = this.ctx.createBufferSource();
      source.buffer = this.scoreBuffer;
      source.loop = true;
      source.connect(this.scoreBus);
      source.start();
      this.scoreSource = source;
    }
  }

  stopSoundscape(): void {
    const ambience = this.ambienceSource;
    const score = this.scoreSource;
    this.ambienceSource = null;
    this.scoreSource = null;
    for (const source of [ambience, score]) {
      if (!source) continue;
      try {
        source.stop();
      } catch {
        // Already-stopped sources are harmless during teardown.
      }
      source.disconnect();
    }
  }

  play(cue: SfxCue): void {
    switch (cue) {
      case 'ui-click':
        this.uiClick();
        break;
      case 'book-pickup':
        this.bookPickup();
        break;
      case 'score-bank':
        this.scoreBank();
        break;
      case 'globe-lift':
        this.globeLift();
        break;
      case 'globe-drop':
        this.globeDrop();
        break;
      case 'dash':
        this.dash();
        break;
      case 'tag-transfer':
        this.tagTransfer();
        break;
      case 'shush':
        this.shush();
        break;
      case 'stamp':
        this.thump();
        break;
      case 'squawk':
        this.squawk();
        break;
    }
  }

  uiClick(emphasis = false): void {
    if (!this.allow('ui-click', 0.025)) return;
    const t = this.ctx.currentTime;
    this.tone(t, emphasis ? 520 : 430, emphasis ? 720 : 560, 0.055, 0.075, 'triangle');
  }

  bookPickup(): void {
    if (!this.allow('book-pickup', 0.08)) return;
    const t = this.ctx.currentTime;
    this.tone(t, 620, 930, 0.11, 0.13, 'triangle');
    this.tone(t + 0.055, 930, 1240, 0.13, 0.1, 'sine');
  }

  scoreBank(): void {
    if (!this.allow('score-bank', 0.12)) return;
    const t = this.ctx.currentTime;
    [72, 76, 79, 84].forEach((note, index) => {
      const start = t + index * 0.065;
      this.tone(start, midiFrequency(note), midiFrequency(note) * 1.015, 0.22, 0.11, 'triangle');
    });
  }

  globeLift(): void {
    if (!this.allow('globe-lift', 0.35)) return;
    const t = this.ctx.currentTime;
    [48, 55, 60, 64].forEach((note, index) => {
      this.tone(t + index * 0.045, midiFrequency(note) * 0.75, midiFrequency(note), 0.55, 0.105, 'sine');
    });
    this.noiseSweep(t, 0.42, 500, 1800, 0.075, 'bandpass');
  }

  globeDrop(): void {
    if (!this.allow('globe-drop', 0.25)) return;
    const t = this.ctx.currentTime;
    this.impact(t, 105, 32, 0.55, 0.72);
    this.noiseSweep(t, 0.28, 2400, 420, 0.28, 'bandpass');
    [310, 425, 575].forEach((frequency, index) => {
      this.tone(t + 0.025, frequency, frequency * (0.84 + index * 0.02), 0.62, 0.08, 'sine');
    });
  }

  dash(): void {
    if (!this.allow('dash', 0.1)) return;
    const t = this.ctx.currentTime;
    this.noiseSweep(t, 0.24, 700, 5200, 0.16, 'bandpass');
    this.tone(t, 135, 250, 0.16, 0.085, 'sine');
  }

  // Role transfer: the stamp impact lands first, followed by a short comic alarm flourish.
  tagTransfer(): void {
    if (!this.allow('tag-transfer', 0.22)) return;
    const t = this.ctx.currentTime;
    this.impact(t, 165, 38, 0.42, 0.68);
    this.noiseSweep(t, 0.1, 2400, 650, 0.24, 'lowpass');
    [67, 64, 60].forEach((note, index) => {
      const start = t + 0.08 + index * 0.08;
      this.tone(start, midiFrequency(note), midiFrequency(note) * 0.97, 0.14, 0.09, 'square');
    });
  }

  // "쉿—!": breath noise, a short voiced onset, and a descending focus sweep.
  shush(): void {
    if (!this.allow('shush', 0.45)) return;
    const t = this.ctx.currentTime;
    this.noiseSweep(t, 0.82, 5400, 2500, 0.48, 'bandpass', 2.6);
    this.noiseSweep(t + 0.035, 0.58, 1500, 900, 0.16, 'lowpass');
    this.tone(t, 185, 128, 0.24, 0.09, 'sawtooth');
  }

  // Arrest stamp: weighty low impact plus a dry paper/wood crack.
  thump(): void {
    if (!this.allow('stamp', 0.2)) return;
    const t = this.ctx.currentTime;
    this.impact(t, 150, 35, 0.42, 0.78);
    this.noiseSweep(t, 0.09, 2100, 520, 0.38, 'lowpass');
  }

  // Parrot call for remote players/fakemic; recorded local playback remains in Parrot.
  squawk(): void {
    if (!this.allow('squawk', 0.14)) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const start = t + i * 0.115;
      const base = i === 1 ? 1050 : 820;
      this.tone(start, base, base * (i === 2 ? 0.72 : 1.65), 0.15, 0.18, i === 1 ? 'square' : 'sawtooth');
    }
    this.noiseSweep(t, 0.4, 3600, 1200, 0.1, 'bandpass', 4);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearVisibilityTimer();
    this.stopSoundscape();
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    window.removeEventListener('pointerdown', this.onUserGesture);
    window.removeEventListener('keydown', this.onUserGesture);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.ambienceBus.disconnect();
    this.scoreBus.disconnect();
    this.musicBus.disconnect();
    this.sfxBus.disconnect();
    this.masterBus.disconnect();
    this.limiter.disconnect();
    if (this.ownsContext && this.ctx.state !== 'closed') void this.ctx.close();
  }

  private allow(cue: SfxCue, cooldownSec: number): boolean {
    if (this.destroyed) return false;
    if (this.ctx.state === 'suspended' && !this.manuallySuspended && !document.hidden) void this.resume();
    const now = this.ctx.currentTime;
    const last = this.cueLastAt.get(cue) ?? -Infinity;
    if (now - last < cooldownSec) return false;
    this.cueLastAt.set(cue, now);
    return true;
  }

  private applySettings(settings: AudioSettings, immediate = false): void {
    this.settings = sanitizeAudioSettings(settings, this.settings);
    const t = this.ctx.currentTime;
    const ramp = immediate ? 0 : 0.025;
    const master = this.settings.muted || document.hidden ? 0 : this.settings.master;
    this.setGain(this.masterBus.gain, master, t, ramp);
    this.setGain(this.musicBus.gain, this.settings.music, t, ramp);
    this.setGain(this.sfxBus.gain, this.settings.sfx, t, ramp);
  }

  private fadeMasterTo(value: number, seconds: number): void {
    this.setGain(this.masterBus.gain, value, this.ctx.currentTime, seconds);
  }

  private setGain(param: AudioParam, value: number, at: number, smoothing: number): void {
    param.cancelScheduledValues(at);
    if (smoothing <= 0) param.setValueAtTime(value, at);
    else param.setTargetAtTime(value, at, smoothing);
  }

  private clearVisibilityTimer(): void {
    if (this.visibilityTimer === null) return;
    window.clearTimeout(this.visibilityTimer);
    this.visibilityTimer = null;
  }

  private tone(
    start: number,
    fromHz: number,
    toHz: number,
    duration: number,
    level: number,
    type: OscillatorType,
  ): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, fromHz), start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), start + duration);
    gain.gain.setValueAtTime(MIN_GAIN, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, level), start + Math.min(0.012, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(MIN_GAIN, start + duration);
    osc.connect(gain).connect(this.sfxBus);
    disconnectOnEnd(osc, [gain]);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  private impact(start: number, fromHz: number, toHz: number, duration: number, level: number): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fromHz, start);
    osc.frequency.exponentialRampToValueAtTime(toHz, start + duration * 0.75);
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    gain.gain.setValueAtTime(Math.max(MIN_GAIN, level), start);
    gain.gain.exponentialRampToValueAtTime(MIN_GAIN, start + duration);
    osc.connect(filter).connect(gain).connect(this.sfxBus);
    disconnectOnEnd(osc, [filter, gain]);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  private noiseSweep(
    start: number,
    duration: number,
    fromHz: number,
    toHz: number,
    level: number,
    type: BiquadFilterType,
    q = 1.2,
  ): void {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const frames = Math.max(1, Math.ceil(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const random = seededRandom((Math.floor(start * 1000) ^ frames ^ 0x51f15e) >>> 0);
    for (let i = 0; i < frames; i++) data[i] = random() * 2 - 1;
    source.buffer = buffer;
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(20, fromHz), start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), start + duration);
    gain.gain.setValueAtTime(MIN_GAIN, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, level), start + Math.min(0.02, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(MIN_GAIN, start + duration);
    source.connect(filter).connect(gain).connect(this.sfxBus);
    disconnectOnEnd(source, [filter, gain]);
    source.start(start);
    source.stop(start + duration + 0.01);
  }

  private createLibraryAmbienceBuffer(durationSec: number): AudioBuffer {
    const frames = Math.ceil(this.ctx.sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(2, frames, this.ctx.sampleRate);
    const crossfadeFrames = Math.min(frames >> 2, Math.ceil(this.ctx.sampleRate * 0.75));
    const rawFrames = frames + crossfadeFrames;
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      const raw = new Float32Array(rawFrames);
      const random = seededRandom(0x51a17e + channel * 0x9e3779b9);
      let warmAir = random() * 2 - 1;
      let roomBody = warmAir;
      // Warm the filters before recording so the loop has no startup transient.
      for (let i = 0; i < 2048; i++) {
        const white = random() * 2 - 1;
        warmAir += (white - warmAir) * 0.08;
        roomBody += (warmAir - roomBody) * 0.008;
      }
      for (let i = 0; i < rawFrames; i++) {
        const white = random() * 2 - 1;
        warmAir += (white - warmAir) * 0.08;
        roomBody += (warmAir - roomBody) * 0.008;
        raw[i] = roomBody * 0.17 + warmAir * 0.055 + white * 0.007;
      }
      for (let i = 0; i < frames; i++) {
        let sample: number;
        if (i < frames - crossfadeFrames) {
          sample = raw[crossfadeFrames + i];
        } else {
          const crossfadeIndex = i - (frames - crossfadeFrames);
          const mix = (crossfadeIndex + 1) / crossfadeFrames;
          sample = raw[frames + crossfadeIndex] * (1 - mix) + raw[crossfadeIndex] * mix;
        }
        // A soft mains hum makes the space legible as a cozy building, not a horror drone.
        sample += Math.sin((TAU * Math.round(60 * durationSec) * i) / frames + channel * 0.3) * 0.008;
        data[i] = sample;
      }
    }
    return buffer;
  }

  private createMusicBuffer(durationSec: number): AudioBuffer {
    const frames = Math.ceil(this.ctx.sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(2, frames, this.ctx.sampleRate);
    const chords = [
      [60, 64, 67, 71], // Cmaj7
      [57, 60, 64, 67], // Am7
      [53, 57, 60, 64], // Fmaj7
      [55, 59, 62, 69], // G6
    ];
    const chordSec = durationSec / chords.length;
    const notes = chords.flatMap((chord, chordIndex) =>
      chord.map((note, voice) => ({
        note: note + (voice === 3 ? 12 : 0),
        start: chordIndex * chordSec + voice * 0.17,
        life: Math.min(chordSec * 1.55, durationSec * 0.48),
        level: voice === 0 ? 0.034 : 0.024,
        pan: (voice / 3) * 1.2 - 0.6,
      })),
    );
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    const attackFrames = Math.max(1, Math.round(this.ctx.sampleRate * 0.035));
    for (const note of notes) {
      const lifeFrames = Math.min(frames, Math.ceil(note.life * this.ctx.sampleRate));
      const frequency = midiFrequency(note.note);
      const baseStep = (frequency * WAVETABLE_SIZE) / this.ctx.sampleRate;
      const leftGain = (1 - note.pan) * 0.5;
      const rightGain = (1 + note.pan) * 0.5;
      const harmonicTwoDecay = Math.exp(-2.2 / this.ctx.sampleRate);
      const harmonicFourDecay = Math.exp(-3.4 / this.ctx.sampleRate);
      let harmonicTwoLevel = 0.23;
      let harmonicFourLevel = 0.08;
      let basePhase = 0;
      let harmonicTwoPhase = 0;
      let harmonicFourPhase = 0;
      let frame = Math.round(note.start * this.ctx.sampleRate) % frames;
      for (let ageFrame = 0; ageFrame < lifeFrames; ageFrame++) {
        const attack = Math.min(1, ageFrame / attackFrames);
        const release = 1 - ageFrame / lifeFrames;
        const envelope = attack * release * release * note.level;
        const bell =
          SINE_WAVE[Math.floor(basePhase)] +
          SINE_WAVE[Math.floor(harmonicTwoPhase)] * harmonicTwoLevel +
          SINE_WAVE[Math.floor(harmonicFourPhase)] * harmonicFourLevel;
        left[frame] += bell * envelope * leftGain;
        right[frame] += bell * envelope * rightGain;

        basePhase += baseStep;
        harmonicTwoPhase += baseStep * 2.01;
        harmonicFourPhase += baseStep * 3.98;
        if (basePhase >= WAVETABLE_SIZE) basePhase %= WAVETABLE_SIZE;
        if (harmonicTwoPhase >= WAVETABLE_SIZE) harmonicTwoPhase %= WAVETABLE_SIZE;
        if (harmonicFourPhase >= WAVETABLE_SIZE) harmonicFourPhase %= WAVETABLE_SIZE;
        harmonicTwoLevel *= harmonicTwoDecay;
        harmonicFourLevel *= harmonicFourDecay;
        frame++;
        if (frame === frames) frame = 0;
      }
    }
    return buffer;
  }
}

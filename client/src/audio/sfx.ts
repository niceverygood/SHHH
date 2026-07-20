// Web Audio synthesized SFX (no asset files): librarian "shhh!", arrest stamp thump, parrot squawk.
export class Sfx {
  private ctx: AudioContext;
  private master: GainNode;
  private resumeOnGesture: () => void;

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.ctx.destination);
    // fakemic path has no mic-driven context; resume on first gesture just in case
    this.resumeOnGesture = () => {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    };
    window.addEventListener('keydown', this.resumeOnGesture, { once: true });
    window.addEventListener('click', this.resumeOnGesture, { once: true });
  }

  // "쉿—!": band-passed noise burst sweeping down, like an aggressive shush.
  shush(): void {
    const t0 = this.ctx.currentTime;
    const dur = 0.7;
    const noise = this.ctx.createBufferSource();
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(5200, t0);
    bp.frequency.exponentialRampToValueAtTime(3000, t0 + dur);
    bp.Q.value = 2.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.5, t0 + 0.05);
    g.gain.setValueAtTime(0.5, t0 + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    noise.connect(bp).connect(g).connect(this.master);
    noise.start(t0);
    noise.stop(t0 + dur);
  }

  // stamp thump: low sine with fast pitch drop.
  thump(): void {
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t0);
    osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.25);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.9, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 0.4);
  }

  // parrot squawk (used for remote players / fakemic — real playback is the recorded buffer).
  squawk(): void {
    const t0 = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      const s = t0 + i * 0.18;
      osc.frequency.setValueAtTime(900, s);
      osc.frequency.exponentialRampToValueAtTime(1500, s + 0.06);
      osc.frequency.exponentialRampToValueAtTime(700, s + 0.14);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.25, s);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.15);
      osc.connect(g).connect(this.master);
      osc.start(s);
      osc.stop(s + 0.16);
    }
  }

  // Proximity heartbeat thump-thump: intensity (0..1) scales volume + pitch urgency.
  heartbeat(intensity: number): void {
    const t0 = this.ctx.currentTime;
    const vol = 0.12 + intensity * 0.5;
    for (const [off, gainK] of [
      [0, 1],
      [0.16, 0.6],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(65 + intensity * 25, t0 + off);
      osc.frequency.exponentialRampToValueAtTime(35, t0 + off + 0.1);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol * gainK, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + off + 0.13);
      osc.connect(g).connect(this.master);
      osc.start(t0 + off);
      osc.stop(t0 + off + 0.15);
    }
  }

  // Librarian high-heel click — danger you can HEAR approaching (volume = proximity).
  heel(vol: number): void {
    const t0 = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.03, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    noise.buffer = buf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const g = this.ctx.createGain();
    g.gain.value = Math.min(0.5, vol);
    noise.connect(hp).connect(g).connect(this.master);
    noise.start(t0);
  }

  // Creaky floorboard squeak.
  creak(): void {
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, t0);
    osc.frequency.linearRampToValueAtTime(180 + Math.random() * 80, t0 + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.26);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 0.3);
  }

  // Vase shatter: bright noise burst with a resonant ring.
  crash(): void {
    const t0 = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.4, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
    noise.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3800;
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.value = 0.55;
    noise.connect(bp).connect(g).connect(this.master);
    noise.start(t0);
  }

  // Combo bank chime — pitch climbs with the multiplier.
  chime(combo: number): void {
    const t0 = this.ctx.currentTime;
    const base = 520 * Math.pow(1.26, Math.min(4, combo - 1));
    for (const [off, f] of [
      [0, base],
      [0.09, base * 1.5],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.25, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + off + 0.35);
      osc.connect(g).connect(this.master);
      osc.start(t0 + off);
      osc.stop(t0 + off + 0.4);
    }
  }

  // Woodblock tick (countdown / final seconds).
  tick(high = false): void {
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = high ? 1320 : 880;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.07);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 0.08);
  }

  // Chase sting: two urgent dissonant stabs — "SHE SAW YOU".
  chaseSting(): void {
    const t0 = this.ctx.currentTime;
    for (const [off, f] of [
      [0, 466],
      [0.12, 622],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + off + 0.28);
      osc.connect(g).connect(this.master);
      osc.start(t0 + off);
      osc.stop(t0 + off + 0.3);
    }
  }

  // Finale riser: slow low sweep announcing closing time.
  finaleSting(): void {
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(70, t0);
    osc.frequency.exponentialRampToValueAtTime(200, t0 + 1.4);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.4);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.6);
    osc.connect(lp).connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 1.7);
  }

  get audioCtx(): AudioContext {
    return this.ctx;
  }

  setVolume(volume: number): void {
    const v = Math.max(0, Math.min(1, volume));
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.resumeOnGesture);
    window.removeEventListener('click', this.resumeOnGesture);
    try {
      this.master.disconnect();
    } catch {
      // Already disconnected.
    }
  }
}

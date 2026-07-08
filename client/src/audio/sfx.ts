// Web Audio synthesized SFX (no asset files): librarian "shhh!", arrest stamp thump, parrot squawk.
export class Sfx {
  private ctx: AudioContext;

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext();
    // fakemic path has no mic-driven context; resume on first gesture just in case
    const resume = () => {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    };
    window.addEventListener('keydown', resume, { once: true });
    window.addEventListener('click', resume, { once: true });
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
    noise.connect(bp).connect(g).connect(this.ctx.destination);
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
    osc.connect(g).connect(this.ctx.destination);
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
      osc.connect(g).connect(this.ctx.destination);
      osc.start(s);
      osc.stop(s + 0.16);
    }
  }

  get audioCtx(): AudioContext {
    return this.ctx;
  }
}

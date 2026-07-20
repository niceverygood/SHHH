// Synth-only adaptive ambience (no asset files): a quiet night-library bed (ventilation hum +
// wall clock) with a tension drone that swells as danger rises and a pulsing sub while chased.
// Kept deliberately quiet — headphones are required anyway, and game audio must never drown
// the players' own voices (the mic only reads volume, but psychology matters).
export interface MusicMood {
  running: boolean;
  danger: number; // 0..1 — max(librarian proximity, heat)
  chase: boolean; // she's locked onto ME
  finale: boolean; // closing time
}

export class Music {
  private master: GainNode;
  private volume = 1;
  private droneGain: GainNode;
  private pulseGain: GainNode;
  private humGain: GainNode;
  private persistentNodes: AudioNode[] = [];
  private pulseLfo: OscillatorNode;
  private nextTickAt = 0;
  private started = false;

  constructor(private ctx: AudioContext) {
    this.master = ctx.createGain();
    this.master.gain.value = this.masterLevel(); // ambience, not soundtrack
    this.master.connect(ctx.destination);

    // ventilation hum: lowpassed noise loop
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < d.length; i++) {
      brown = (brown + (Math.random() * 2 - 1) * 0.02) * 0.996;
      d[i] = brown * 3;
    }
    noise.buffer = buf;
    noise.loop = true;
    this.persistentNodes.push(noise);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 240;
    noise.connect(lp).connect(this.humGain).connect(this.master);
    noise.start();

    // tension drone: two detuned saws, swells with danger
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 320;
    for (const f of [55, 55.7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(dlp);
      o.start();
      this.persistentNodes.push(o);
    }
    dlp.connect(this.droneGain).connect(this.master);

    // chase pulse: tremolo'd sub square — the "she's right behind you" throb
    this.pulseGain = ctx.createGain();
    this.pulseGain.gain.value = 0;
    const sub = ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 110;
    this.persistentNodes.push(sub);
    const trem = ctx.createGain();
    trem.gain.value = 0;
    this.pulseLfo = ctx.createOscillator();
    this.pulseLfo.frequency.value = 4;
    this.persistentNodes.push(this.pulseLfo);
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.5;
    this.pulseLfo.connect(lfoDepth).connect(trem.gain);
    sub.connect(trem).connect(this.pulseGain).connect(this.master);
    sub.start();
    this.pulseLfo.start();
  }

  // Smoothly steer the layers toward the current mood; call every frame.
  update(mood: MusicMood): void {
    if (!this.started && this.ctx.state === 'running') this.started = true;
    const t = this.ctx.currentTime;
    const ease = 0.4;
    const set = (g: GainNode, v: number) => g.gain.setTargetAtTime(v, t, ease);

    set(this.humGain, mood.running ? 0.35 : 0.12);
    set(this.droneGain, mood.running ? mood.danger * 0.32 + (mood.finale ? 0.1 : 0) : 0);
    set(this.pulseGain, mood.running && mood.chase ? 0.22 : 0);
    this.pulseLfo.frequency.setTargetAtTime(mood.chase ? 6.5 : 4, t, ease);

    // wall clock: soft tick, twice as urgent during the finale
    const tickEvery = mood.finale ? 1.0 : 2.0;
    if (mood.running && t >= this.nextTickAt) {
      this.nextTickAt = t + tickEvery;
      this.tick(t, mood.finale);
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.master.gain.setTargetAtTime(this.masterLevel(), this.ctx.currentTime, 0.08);
  }

  private masterLevel(): number {
    return 0.13 * this.volume;
  }

  private tick(t: number, urgent: boolean): void {
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = urgent ? 2200 : 1800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(urgent ? 0.05 : 0.03, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.04);
  }

  dispose(): void {
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(0, t, 0.03);
    for (const node of this.persistentNodes) {
      if ('stop' in node && typeof node.stop === 'function') {
        try {
          node.stop(t + 0.08);
        } catch {
          // Oscillator/source nodes may already be stopped by the browser.
        }
      }
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.persistentNodes = [];
    window.setTimeout(() => {
      try {
        this.master.disconnect();
      } catch {
        // Already disconnected.
      }
    }, 120);
  }
}

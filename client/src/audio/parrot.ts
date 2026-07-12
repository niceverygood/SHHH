// Parrot: keeps a LOCAL-ONLY 4s rolling buffer of the raw mic (this buffer NEVER leaves the client).
// Talking near the perch snapshots it; 10s later it plays back loudly on THIS client's speakers and a
// loudness-1.0 squawk noise event is synced to everyone (visual + librarian aggro).
import type { GameConfig } from '../../../shared/config';
import { parrotPerch } from '../../../shared/map';
import type { Band } from '../../../shared/logic/volume';
import { CONFIG_BOUNDS } from '../../../shared/config-validation';
import type { Sfx } from './sfx';

const BUFFER_BOUNDS = CONFIG_BOUNDS['parrot.bufferSec'];

export class Parrot {
  private ring: Float32Array | null = null;
  private writeIdx = 0;
  private proc: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private playbackSource: AudioBufferSourceNode | null = null;
  private armed: { playAtMs: number; snapshot: Float32Array | null } | null = null;
  private cooldownUntil = 0;
  private bufferSec: number;

  constructor(
    private micNode: { ctx: AudioContext; source: MediaStreamAudioSourceNode } | null,
    private sfx: Sfx,
    bufferSec: number,
  ) {
    this.bufferSec = bufferSec >= BUFFER_BOUNDS.min && bufferSec <= BUFFER_BOUNDS.max ? bufferSec : 4;
    if (micNode) {
      const { ctx, source } = micNode;
      this.ring = new Float32Array(Math.floor(ctx.sampleRate * this.bufferSec));
      // ScriptProcessor is deprecated but universally supported and by far the simplest ring recorder.
      this.proc = ctx.createScriptProcessor(4096, 1, 1);
      this.proc.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const ring = this.ring!;
        for (let i = 0; i < input.length; i++) {
          ring[this.writeIdx] = input[i];
          this.writeIdx = (this.writeIdx + 1) % ring.length;
        }
      };
      source.connect(this.proc);
      // ScriptProcessor needs a destination connection to run; route through a zero-gain sink
      const mute = ctx.createGain();
      mute.gain.value = 0;
      this.proc.connect(mute).connect(ctx.destination);
      this.sink = mute;
    }
  }

  // Resize the local-only rolling buffer when the host tunes parrot.bufferSec live.
  setBufferSec(bufferSec: number): void {
    if (
      !this.micNode ||
      !Number.isFinite(bufferSec) ||
      bufferSec < BUFFER_BOUNDS.min ||
      bufferSec > BUFFER_BOUNDS.max ||
      bufferSec === this.bufferSec
    ) return;
    this.bufferSec = bufferSec;
    this.ring = new Float32Array(Math.floor(this.micNode.ctx.sampleRate * bufferSec));
    this.writeIdx = 0;
    this.armed = null;
  }

  // Returns seconds until playback if armed, else null. Emits squawk via callbacks at fire time.
  update(
    nowMs: number,
    myPos: { x: number; y: number },
    myBand: Band,
    cfg: GameConfig,
    sendSquawkNoise: () => void,
    showMemorized: () => void,
  ): number | null {
    if (this.armed) {
      const remain = (this.armed.playAtMs - nowMs) / 1000;
      if (remain <= 0) {
        this.playback();
        sendSquawkNoise();
        this.armed = null;
        this.cooldownUntil = nowMs + 4000;
        return null;
      }
      return remain;
    }
    if (nowMs < this.cooldownUntil) return null;
    const near = Math.hypot(myPos.x - parrotPerch.x, myPos.y - parrotPerch.y) <= cfg.parrot.triggerRadius;
    if (near && (myBand === 'talk' || myBand === 'shout')) {
      this.armed = { playAtMs: nowMs + cfg.parrot.delaySec * 1000, snapshot: this.snapshotRing() };
      showMemorized();
    }
    return this.armed ? cfg.parrot.delaySec : null;
  }

  // Cancel pending playback and discard the previous run's local-only recording.
  reset(): void {
    this.armed = null;
    this.cooldownUntil = 0;
    this.writeIdx = 0;
    this.ring?.fill(0);
    const playback = this.playbackSource;
    this.playbackSource = null;
    if (playback) {
      try {
        playback.stop();
      } catch {
        // It may have naturally ended between frames.
      }
    }
  }

  destroy(): void {
    this.reset();
    if (this.proc) {
      this.proc.onaudioprocess = null;
      try {
        this.micNode?.source.disconnect(this.proc);
      } catch {
        // The stream may already be closed during page teardown.
      }
      this.proc.disconnect();
      this.proc = null;
    }
    this.sink?.disconnect();
    this.sink = null;
    this.ring = null;
  }

  private snapshotRing(): Float32Array | null {
    if (!this.ring) return null;
    const out = new Float32Array(this.ring.length);
    // unroll ring so playback starts at the oldest sample
    out.set(this.ring.subarray(this.writeIdx));
    out.set(this.ring.subarray(0, this.writeIdx), this.ring.length - this.writeIdx);
    return out;
  }

  // Loud local playback of the snapshot (fakemic has no audio -> synth squawk instead).
  private playback(): void {
    if (!this.micNode || !this.armed?.snapshot) {
      this.sfx.squawk();
      return;
    }
    const { ctx } = this.micNode;
    const buf = ctx.createBuffer(1, this.armed.snapshot.length, ctx.sampleRate);
    buf.getChannelData(0).set(this.armed.snapshot);
    const src = ctx.createBufferSource();
    this.playbackSource = src;
    src.buffer = buf;
    src.playbackRate.value = 1.18; // slightly pitched up = more parrot-like
    const g = ctx.createGain();
    g.gain.value = 2.2; // LOUD — the point is that your own words betray you
    src.connect(g);
    this.sfx.connectEffect(g);
    src.addEventListener('ended', () => {
      if (this.playbackSource === src) this.playbackSource = null;
      src.disconnect();
      g.disconnect();
    }, { once: true });
    src.start();
    this.sfx.squawk();
  }
}

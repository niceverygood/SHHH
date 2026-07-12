// Player-seeker hearing: schedule the strongest runner cue and synthesize a private HRTF paper-whisper locally.
import type { GameConfig } from '../../../shared/config';
import {
  audibleRunners,
  hearingCueIntervalSec,
  selectHearingTarget,
  type AudibleRunner,
  type HearingPoint,
  type HearingRunner,
} from '../../../shared/logic/seeker-hearing';
import type { Sfx } from './sfx';

export class SeekerHearingTracker {
  private targetId: string | null = null;
  private targetLockedUntilMs = 0;
  private nextCueAtMs = 0;

  update(
    nowMs: number,
    listener: HearingPoint,
    runners: HearingRunner[],
    cfg: GameConfig,
    minEffective = cfg.shift.hearingMinEffective,
    cadenceScale = 1,
  ): AudibleRunner | null {
    const candidates = audibleRunners(listener, runners, cfg, minEffective);
    if (candidates.length === 0) {
      this.reset();
      return null;
    }

    const locked = nowMs < this.targetLockedUntilMs
      ? candidates.find((candidate) => candidate.id === this.targetId) ?? null
      : null;
    const target = locked ?? selectHearingTarget(candidates, this.targetId);
    if (!target) return null;

    if (target.id !== this.targetId) {
      this.targetId = target.id;
      this.targetLockedUntilMs = nowMs + cfg.shift.hearingTargetHoldSec * 1000;
      this.nextCueAtMs = nowMs; // a newly dominant voice is heard immediately
    }
    if (nowMs < this.nextCueAtMs) return null;
    this.nextCueAtMs = nowMs + hearingCueIntervalSec(target.effective, cfg, minEffective, cadenceScale) * 1000;
    return target;
  }

  reset(): void {
    this.targetId = null;
    this.targetLockedUntilMs = 0;
    this.nextCueAtMs = 0;
  }
}

interface ActiveCue {
  source: AudioBufferSourceNode;
  nodes: AudioNode[];
}

class SpatialWhisperOutput {
  private noiseBuffer: AudioBuffer | null = null;
  private active = new Set<ActiveCue>();

  constructor(private readonly sfx: Sfx) {}

  play(cue: AudibleRunner, baseGain: number): void {
    const ctx = this.sfx.audioCtx;
    const settings = this.sfx.audioSettings;
    if (
      ctx.state === 'closed' ||
      document.hidden ||
      settings.muted ||
      settings.master <= 0 ||
      settings.sfx <= 0 ||
      baseGain <= 0
    ) return;
    // Never schedule one-shots on a suspended clock: they would pile up until the
    // next user gesture and all play together when the context finally resumes.
    if (ctx.state !== 'running') {
      void this.sfx.resume();
      return;
    }

    this.noiseBuffer ??= this.createNoiseBuffer(ctx);
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const panner = ctx.createPanner();
    const start = ctx.currentTime;
    const duration = 0.13 + cue.intensity * 0.07;
    const peak = Math.max(0.0001, baseGain * (0.28 + cue.intensity * 0.72));

    source.buffer = this.noiseBuffer;
    filter.type = 'bandpass';
    filter.Q.value = 1.35;
    filter.frequency.setValueAtTime(850 + cue.sourceLoudness * 1050, start);
    filter.frequency.exponentialRampToValueAtTime(620 + cue.sourceLoudness * 720, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 2;
    panner.rolloffFactor = 0;
    panner.positionX.setValueAtTime(cue.dx, start);
    panner.positionY.setValueAtTime(0, start);
    // Web Audio's default listener faces -Z; world-up (negative Y) therefore sounds in front.
    panner.positionZ.setValueAtTime(cue.dy, start);

    source.connect(filter).connect(gain).connect(panner);
    this.sfx.connectEffect(panner);
    const activeCue: ActiveCue = { source, nodes: [filter, gain, panner] };
    this.active.add(activeCue);
    const cleanup = () => this.cleanup(activeCue);
    source.addEventListener('ended', cleanup, { once: true });
    const maxOffset = Math.max(0, this.noiseBuffer.duration - duration);
    const offset = maxOffset > 0 ? (cue.sourceLoudness * 0.731 + cue.intensity * 0.269) % maxOffset : 0;
    source.start(start, offset, duration);
  }

  stopAll(): void {
    for (const cue of [...this.active]) {
      try {
        cue.source.stop();
      } catch {
        // An already-ended one-shot is harmless.
      }
      this.cleanup(cue);
    }
  }

  destroy(): void {
    this.stopAll();
    this.noiseBuffer = null;
  }

  private cleanup(cue: ActiveCue): void {
    if (!this.active.delete(cue)) return;
    cue.source.disconnect();
    for (const node of cue.nodes) node.disconnect();
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const frames = Math.ceil(ctx.sampleRate);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let state = 0x5e3e_4a91;
    for (let i = 0; i < data.length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      data[i] = ((state >>> 0) / 0x1_0000_0000) * 2 - 1;
    }
    return buffer;
  }
}

export class SeekerHearing {
  private readonly tracker = new SeekerHearingTracker();
  private readonly output: SpatialWhisperOutput;
  private active = false;

  constructor(sfx: Sfx) {
    this.output = new SpatialWhisperOutput(sfx);
  }

  update(
    enabled: boolean,
    nowMs: number,
    listener: HearingPoint,
    runners: HearingRunner[],
    cfg: GameConfig,
    minEffective = cfg.shift.hearingMinEffective,
    cadenceScale = 1,
  ): AudibleRunner | null {
    if (!enabled) {
      if (this.active) this.reset();
      return null;
    }
    this.active = true;
    const cue = this.tracker.update(nowMs, listener, runners, cfg, minEffective, cadenceScale);
    if (cue) this.output.play(cue, cfg.shift.hearingGain);
    return cue;
  }

  reset(): void {
    this.active = false;
    this.tracker.reset();
    this.output.stopAll();
  }

  destroy(): void {
    this.reset();
    this.output.destroy();
  }
}

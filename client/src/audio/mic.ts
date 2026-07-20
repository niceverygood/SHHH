// Mic sources: RealMic (getUserMedia + AnalyserNode RMS) and FakeMic (keyboard/script V injection).
// Only the volume scalar V ever leaves this module toward the network — raw audio never does.
import { stepSmoothed, normalizeVolume } from '../../../shared/logic/volume';
import type { GameConfig } from '../../../shared/config';

export interface MicDevice {
  deviceId: string;
  label: string;
}

export interface MicSource {
  readonly kind: 'real' | 'fake';
  start(): Promise<void>;
  // Called once per frame; updates rawRms + smoothed and returns normalized V.
  update(dtMs: number, cfg: GameConfig): number;
  rawRms: number;
  smoothed: number;
  floor: number;
  calibSpeech: number;
  calibrated: boolean;
  // Timestamp (performance.now) of the most recent silence->loud raw onset, for latency instrumentation.
  lastSpikeAtMs: number | null;
  // Raw audio stream for the parrot's local-only rolling buffer (null for FakeMic).
  getStreamNode(): { ctx: AudioContext; source: MediaStreamAudioSourceNode } | null;
}

export async function listAudioInputDevices(): Promise<MicDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === 'audioinput')
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `마이크 ${index + 1}`,
    }));
}

export class RealMic implements MicSource {
  readonly kind = 'real' as const;
  rawRms = 0;
  smoothed = 0;
  floor = 0;
  calibSpeech = 0.2;
  calibrated = false;
  lastSpikeAtMs: number | null = null;

  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private buf = new Float32Array(new ArrayBuffer(2048 * 4));
  private wasQuiet = true;

  constructor(private readonly deviceId = '') {}

  // Must be called from a user gesture (button click) so the AudioContext can start.
  async start(): Promise<void> {
    if (this.ctx) return;
    const audio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: false,
      // autoGainControl MUST stay false: browser AGC would flatten the whisper/shout
      // dynamic range that the entire game design depends on.
      autoGainControl: false,
    };
    if (this.deviceId) audio.deviceId = { exact: this.deviceId };
    const stream = await navigator.mediaDevices.getUserMedia({
      audio,
    });
    this.ctx = new AudioContext();
    await this.ctx.resume();
    this.source = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.source.connect(this.analyser);
  }

  update(dtMs: number, cfg: GameConfig): number {
    if (this.analyser) {
      this.analyser.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
      this.rawRms = Math.sqrt(sum / this.buf.length);
    }
    // Latency instrumentation: mark the raw onset the moment rawRms jumps from quiet to loud.
    const loudRaw = this.rawRms > this.floor + (this.calibSpeech - this.floor) * 0.8;
    if (loudRaw && this.wasQuiet) this.lastSpikeAtMs = performance.now();
    this.wasQuiet = !loudRaw;

    this.smoothed = stepSmoothed(this.smoothed, this.rawRms, dtMs, cfg.mic);
    return normalizeVolume(this.smoothed, this.floor, this.calibSpeech);
  }

  getStreamNode() {
    return this.ctx && this.source ? { ctx: this.ctx, source: this.source } : null;
  }
}

// Scripted volume patterns for ?fakescript=<name> (self-verification harness).
export const FAKE_SCRIPTS: Record<string, Array<{ durSec: number; v: number }>> = {
  quiet: [{ durSec: 9999, v: 0 }],
  // 5s silence -> 2s shout -> silence (librarian lure test)
  lure: [
    { durSec: 5, v: 0 },
    { durSec: 2, v: 0.9 },
    { durSec: 9999, v: 0 },
  ],
  // continuous talk-level wandering fuel
  talker: [{ durSec: 9999, v: 0.5 }],
  shouter: [{ durSec: 9999, v: 0.9 }],
};

export class FakeMic implements MicSource {
  readonly kind = 'fake' as const;
  rawRms = 0;
  smoothed = 0;
  floor = 0;
  calibSpeech = 0.6; // scale = 0.6/0.6 = 1 -> V == smoothed (identity mapping)
  calibrated = true; // fakemic auto-passes calibration
  lastSpikeAtMs: number | null = null;

  private held: { talk: boolean; shout: boolean } = { talk: false, shout: false };
  private script: Array<{ durSec: number; v: number }> | null = null;
  private scriptT = 0;

  constructor(scriptName?: string) {
    if (scriptName && FAKE_SCRIPTS[scriptName]) this.script = FAKE_SCRIPTS[scriptName];
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'KeyJ') {
        this.held.talk = true;
        this.lastSpikeAtMs = performance.now();
      }
      if (e.code === 'KeyK') {
        this.held.shout = true;
        this.lastSpikeAtMs = performance.now();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyJ') this.held.talk = false;
      if (e.code === 'KeyK') this.held.shout = false;
    });
  }

  async start(): Promise<void> {
    /* no mic needed */
  }

  update(dtMs: number, cfg: GameConfig): number {
    let target = 0;
    if (this.script) {
      this.scriptT += dtMs / 1000;
      let t = this.scriptT;
      for (const seg of this.script) {
        if (t < seg.durSec) {
          target = seg.v;
          break;
        }
        t -= seg.durSec;
      }
    }
    if (this.held.shout) target = Math.max(target, 0.85);
    else if (this.held.talk) target = Math.max(target, 0.5);
    this.rawRms = target;
    this.smoothed = stepSmoothed(this.smoothed, target, dtMs, cfg.mic);
    return normalizeVolume(this.smoothed, this.floor, this.calibSpeech);
  }

  getStreamNode() {
    return null;
  }
}

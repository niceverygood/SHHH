// Latency instrumentation: raw mic onset -> character acceleration, in ms and frames (spec: <=3 frames / ~50ms).
export class LatencyMeter {
  lastMs: number | null = null;
  lastFrames: number | null = null;
  private armedAtMs: number | null = null;
  private frames = 0;
  private prevSpikeStamp: number | null = null;

  // Call every frame with the mic's latest onset stamp and the player's current speed.
  onFrame(spikeAtMs: number | null, playerSpeedPxs: number): void {
    if (spikeAtMs !== null && spikeAtMs !== this.prevSpikeStamp) {
      this.prevSpikeStamp = spikeAtMs;
      // Only arm when starting from (near) standstill, otherwise "acceleration" is ambiguous.
      if (playerSpeedPxs < 20) {
        this.armedAtMs = spikeAtMs;
        this.frames = 0;
      }
    }
    if (this.armedAtMs !== null) {
      this.frames++;
      if (playerSpeedPxs > 40) {
        this.lastMs = performance.now() - this.armedAtMs;
        this.lastFrames = this.frames;
        this.armedAtMs = null;
      } else if (this.frames > 120) {
        this.armedAtMs = null; // player never moved (no WASD held) — discard
      }
    }
  }

  get text(): string {
    if (this.lastMs === null) return '지연: 측정 대기 (정지 상태에서 소리+방향키)';
    return `지연: ${this.lastMs.toFixed(0)}ms / ${this.lastFrames}프레임`;
  }
}

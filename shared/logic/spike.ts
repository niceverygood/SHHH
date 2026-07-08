// Collective laughter-spike detector: N+ players with V >= threshold inside a sliding window.
// The mic is always open, so the volume log itself is the laughter/scream proxy.
import type { GameConfig } from '../config';

export function spikeMinPlayers(playerCount: number, cfg: GameConfig): number {
  return Math.max(1, Math.min(cfg.spike.minPlayersCap, playerCount));
}

export class SpikeDetector {
  private lastAbove = new Map<string, number>(); // player id -> last time V crossed threshold
  private lastSpikeAt = -Infinity;
  readonly spikeTimesSec: number[] = [];

  // Call regularly with every (human) player's current V. Returns true when a new spike fires.
  update(
    nowSec: number,
    vols: Array<{ id: string; v: number }>,
    minPlayers: number,
    cfg: GameConfig,
  ): boolean {
    for (const { id, v } of vols) {
      if (v >= cfg.spike.threshold) this.lastAbove.set(id, nowSec);
    }
    let count = 0;
    for (const { id } of vols) {
      const t = this.lastAbove.get(id);
      if (t !== undefined && nowSec - t <= cfg.spike.windowSec) count++;
    }
    if (count >= minPlayers && nowSec - this.lastSpikeAt >= cfg.spike.refractorySec) {
      this.lastSpikeAt = nowSec;
      this.spikeTimesSec.push(nowSec);
      return true;
    }
    return false;
  }
}

// Shared live-tuning bounds and cross-field validation used by both the host UI and server.
import type { GameConfig } from './config';

export interface NumericBounds {
  min: number;
  max: number;
  step: number;
}

export const CONFIG_BOUNDS: Record<string, NumericBounds> = {
  'mic.attackTauMs': { min: 5, max: 1000, step: 5 },
  'mic.releaseTauMs': { min: 5, max: 1500, step: 5 },
  'band.whisper': { min: 0, max: 1, step: 0.01 },
  'band.talk': { min: 0, max: 1, step: 0.01 },
  'band.shout': { min: 0, max: 1, step: 0.01 },
  'move.deadzone': { min: 0, max: 0.95, step: 0.01 },
  'move.gamma': { min: 0.1, max: 4, step: 0.05 },
  'move.maxSpeed': { min: 0, max: 800, step: 5 },
  'move.dashImpulse': { min: 0, max: 1200, step: 10 },
  'move.dashDecaySec': { min: 0.05, max: 3, step: 0.05 },
  'move.dashCooldownSec': { min: 0, max: 6, step: 0.05 },
  'move.silentWalkSpeed': { min: 0, max: 200, step: 5 },
  'noise.rangeWhisper': { min: 0, max: 2000, step: 10 },
  'noise.rangeTalk': { min: 0, max: 2000, step: 10 },
  'noise.rangeShout': { min: 0, max: 2400, step: 10 },
  'librarian.patrolSpeed': { min: 0, max: 500, step: 5 },
  'librarian.investigateSpeed': { min: 0, max: 700, step: 5 },
  'librarian.lingerSec': { min: 0, max: 20, step: 0.1 },
  'librarian.forgetSec': { min: 0, max: 30, step: 0.1 },
  'librarian.arrestRadius': { min: 1, max: 120, step: 1 },
  'librarian.soundMemorySec': { min: 0.1, max: 10, step: 0.1 },
  'arrest.graceSec': { min: 0, max: 20, step: 0.1 },
  'arrest.sequenceSec': { min: 0.1, max: 6, step: 0.1 },
  'shift.tagRadius': { min: 10, max: 160, step: 1 },
  'shift.transferFreezeSec': { min: 0.1, max: 2, step: 0.05 },
  'shift.formerGraceSec': { min: 0, max: 15, step: 0.1 },
  'shift.duoFormerGraceSec': { min: 0, max: 15, step: 0.1 },
  'shift.bystanderGraceSec': { min: 0, max: 5, step: 0.1 },
  'shift.seekerSpeedFactor': { min: 0.5, max: 2, step: 0.05 },
  'shift.duoSeekerSpeedFactor': { min: 0.5, max: 2, step: 0.01 },
  'shift.duoTimerSec': { min: 1, max: 1200, step: 1 },
  'shift.trioTimerSec': { min: 1, max: 1200, step: 1 },
  'shift.duoHearingMinEffective': { min: 0, max: 0.5, step: 0.005 },
  'shift.duoHearingCadenceScale': { min: 1, max: 2, step: 0.05 },
  'shift.disconnectTransferSec': { min: 0, max: 15, step: 0.5 },
  'shift.hearingMinEffective': { min: 0, max: 0.5, step: 0.005 },
  'shift.hearingCueMinSec': { min: 0.05, max: 2, step: 0.05 },
  'shift.hearingCueMaxSec': { min: 0.1, max: 4, step: 0.05 },
  'shift.hearingTargetHoldSec': { min: 0, max: 2, step: 0.05 },
  'shift.hearingGain': { min: 0, max: 1, step: 0.05 },
  'shift.hearingVisualSec': { min: 0.1, max: 3, step: 0.05 },
  'shift.duoCarrySpeedFactor': { min: 0, max: 1, step: 0.05 },
  'lift.players': { min: 1, max: 4, step: 1 },
  'lift.radius': { min: 10, max: 500, step: 5 },
  'lift.holdSec': { min: 0.1, max: 5, step: 0.05 },
  'lift.carrySpeedFactor': { min: 0, max: 1, step: 0.05 },
  'lift.dropBelowTalkSec': { min: 0, max: 5, step: 0.05 },
  'lift.dropCrashLoudness': { min: 0, max: 1, step: 0.05 },
  'parrot.bufferSec': { min: 1, max: 10, step: 0.5 },
  'parrot.delaySec': { min: 0, max: 30, step: 0.5 },
  'parrot.triggerRadius': { min: 10, max: 500, step: 5 },
  'spike.windowSec': { min: 0.1, max: 10, step: 0.1 },
  'spike.threshold': { min: 0, max: 1, step: 0.05 },
  'spike.refractorySec': { min: 0, max: 30, step: 0.5 },
  'spike.minPlayersCap': { min: 1, max: 4, step: 1 },
  'run.timerSec': { min: 1, max: 1200, step: 1 },
  'run.lightBookScore': { min: 0, max: 2000, step: 50 },
  'run.globeScore': { min: 0, max: 3000, step: 50 },
  'net.sendHz': { min: 1, max: 60, step: 1 },
  'net.interpBufferMs': { min: 0, max: 500, step: 10 },
  'world.playerRadius': { min: 5, max: 50, step: 1 },
  'world.mapW': { min: 500, max: 5000, step: 100 },
  'world.mapH': { min: 500, max: 5000, step: 100 },
  'world.pickupRadius': { min: 5, max: 100, step: 1 },
};

const INTEGER_PATHS = new Set([
  'shift.duoTimerSec',
  'shift.trioTimerSec',
  'lift.players',
  'spike.minPlayersCap',
  'net.sendHz',
]);

export function isGameConfigWithinBounds(config: GameConfig): boolean {
  if (!numericLeavesAreBounded(config as unknown as Record<string, unknown>)) return false;
  if (![config.flag.anchorEnabled, config.flag.silentWalkEnabled].every((value) => typeof value === 'boolean')) return false;
  if (!(config.band.whisper < config.band.talk && config.band.talk < config.band.shout)) return false;
  if (!(config.noise.rangeWhisper <= config.noise.rangeTalk && config.noise.rangeTalk <= config.noise.rangeShout)) {
    return false;
  }
  if (config.shift.hearingCueMinSec > config.shift.hearingCueMaxSec) return false;
  return true;
}

function numericLeavesAreBounded(value: Record<string, unknown>, prefix = ''): boolean {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'number') {
      const bounds = CONFIG_BOUNDS[path];
      if (!bounds || !Number.isFinite(child) || child < bounds.min || child > bounds.max) return false;
      if (INTEGER_PATHS.has(path) && !Number.isInteger(child)) return false;
      continue;
    }
    if (typeof child === 'boolean') continue;
    if (!child || typeof child !== 'object' || Array.isArray(child)) return false;
    if (!numericLeavesAreBounded(child as Record<string, unknown>, path)) return false;
  }
  return true;
}

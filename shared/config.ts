// Single source of truth for every tunable number in the prototype (spec section 8).
// The debug panel edits this shape live; host changes propagate via server to everyone.

export interface GameConfig {
  mic: {
    attackTauMs: number; // asymmetric EMA: fast attack
    releaseTauMs: number; // slow release
  };
  band: {
    // thresholds on normalized V in [0,1]: silence < whisper < talk < shout
    whisper: number;
    talk: number;
    shout: number;
  };
  move: {
    deadzone: number; // V below this produces no propulsion
    gamma: number; // propulsion curve exponent
    maxSpeed: number; // px/s
    dashImpulse: number; // px/s added on shout-band entry
    dashDecaySec: number; // impulse decay time
    dashCooldownSec: number;
    silentWalkSpeed: number; // px/s when flag.silentWalkEnabled
  };
  flag: {
    anchorEnabled: boolean; // Space hold = speed 0 (noise still emitted)
    silentWalkEnabled: boolean; // default OFF — live-toggle design question
  };
  noise: {
    // audible range interpolation anchors (px), keyed to band thresholds
    rangeWhisper: number;
    rangeTalk: number;
    rangeShout: number;
  };
  librarian: {
    patrolSpeed: number; // px/s
    investigateSpeed: number; // px/s
    lingerSec: number; // wait at investigated spot
    forgetSec: number; // no new sound -> back to PATROL
    arrestRadius: number; // px
    soundMemorySec: number; // "loudest sound within last N sec" window
  };
  arrest: {
    graceSec: number; // arrest immunity after respawn
    sequenceSec: number; // freeze+stamp+throw duration before respawn (client-driven)
  };
  shift: {
    tagRadius: number; // center-to-center contact distance that passes the seeker role
    transferFreezeSec: number; // global comedy beat after a successful tag
    formerGraceSec: number; // 4p endpoint: former seeker cannot be tagged back immediately
    duoFormerGraceSec: number; // 2p endpoint; 3p interpolates
    bystanderGraceSec: number; // non-tagged runners can disperse after the global tag freeze
    seekerSpeedFactor: number; // 4p endpoint voice propulsion multiplier for the seeker
    duoSeekerSpeedFactor: number; // 2p endpoint; 3p interpolates
    duoTimerSec: number; // compact 2p tag-relay round
    trioTimerSec: number; // 3p round; run.timerSec remains the 4p endpoint
    duoHearingMinEffective: number; // reduce the lone runner's audible distance
    duoHearingCadenceScale: number; // slow directional cue cadence at 2p; 3p interpolates
    disconnectTransferSec: number; // disconnected seeker is replaced after this delay
    hearingMinEffective: number; // minimum distance-attenuated runner voice the seeker can hear
    hearingCueMinSec: number; // repeat interval for a loud/near runner
    hearingCueMaxSec: number; // repeat interval for a faint/far runner
    hearingTargetHoldSec: number; // target lock prevents stereo cues flickering between runners
    hearingGain: number; // procedural directional whisper level before local SFX settings
    hearingVisualSec: number; // lifetime of the matching direction-only visual cue
    duoCarrySpeedFactor: number; // 2p shift has no spare runner to bait, so the carrier gets relief
  };
  lift: {
    players: number; // 4-player co-op target; scales to active crew size and shift mode
    radius: number; // px around the globe
    holdSec: number; // sustained shout required
    carrySpeedFactor: number;
    dropBelowTalkSec: number; // carrier below talk band this long -> drop
    dropCrashLoudness: number;
  };
  parrot: {
    bufferSec: number; // local-only rolling mic buffer (never leaves the client)
    delaySec: number; // playback delay after snapshot
    triggerRadius: number; // px
  };
  spike: {
    windowSec: number;
    threshold: number; // V >= this counts
    refractorySec: number;
    minPlayersCap: number; // minPlayers = min(cap, current player count)
  };
  run: {
    timerSec: number;
    lightBookScore: number;
    globeScore: number;
  };
  net: {
    sendHz: number;
    interpBufferMs: number;
  };
  world: {
    playerRadius: number;
    mapW: number;
    mapH: number;
    pickupRadius: number; // walk-over auto pickup distance for light books
  };
}

export const defaultConfig: GameConfig = {
  mic: { attackTauMs: 50, releaseTauMs: 250 },
  band: { whisper: 0.12, talk: 0.35, shout: 0.7 },
  move: {
    // Balanced baseline: quiet humming is visibly useful, while ordinary speech remains the
    // most time-efficient way to cross the map once its larger noise footprint is considered.
    deadzone: 0.03,
    gamma: 1,
    maxSpeed: 270,
    dashImpulse: 300,
    dashDecaySec: 0.4,
    dashCooldownSec: 3,
    silentWalkSpeed: 40,
  },
  flag: { anchorEnabled: true, silentWalkEnabled: false },
  noise: { rangeWhisper: 250, rangeTalk: 400, rangeShout: 1000 },
  librarian: {
    patrolSpeed: 105,
    investigateSpeed: 235,
    lingerSec: 3,
    forgetSec: 6,
    arrestRadius: 26,
    soundMemorySec: 1.5,
  },
  arrest: { graceSec: 5, sequenceSec: 2 },
  shift: {
    tagRadius: 52,
    transferFreezeSec: 0.65,
    formerGraceSec: 5,
    duoFormerGraceSec: 4,
    bystanderGraceSec: 1.5,
    seekerSpeedFactor: 1.18,
    duoSeekerSpeedFactor: 1.12,
    duoTimerSec: 180,
    trioTimerSec: 180,
    duoHearingMinEffective: 0.03,
    duoHearingCadenceScale: 1.25,
    disconnectTransferSec: 3,
    hearingMinEffective: 0.02,
    hearingCueMinSec: 0.3,
    hearingCueMaxSec: 0.8,
    hearingTargetHoldSec: 0.35,
    hearingGain: 0.12,
    hearingVisualSec: 0.5,
    duoCarrySpeedFactor: 0.65,
  },
  lift: {
    players: 3, // 4p co-op target; helper scales to 1/2/2/3 and shift 1/1/2
    radius: 140,
    holdSec: 0.5,
    carrySpeedFactor: 0.5,
    dropBelowTalkSec: 1,
    dropCrashLoudness: 1.0,
  },
  parrot: { bufferSec: 4, delaySec: 10, triggerRadius: 120 },
  spike: { windowSec: 1.5, threshold: 0.7, refractorySec: 5, minPlayersCap: 3 },
  run: { timerSec: 240, lightBookScore: 100, globeScore: 500 },
  net: { sendHz: 15, interpBufferMs: 100 },
  world: { playerRadius: 18, mapW: 2400, mapH: 1600, pickupRadius: 30 },
};

// Deep-clone helper so rooms can own a mutable copy of the defaults.
export function cloneConfig(cfg: GameConfig): GameConfig {
  return JSON.parse(JSON.stringify(cfg)) as GameConfig;
}

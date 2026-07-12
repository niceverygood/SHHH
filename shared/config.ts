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
    formerGraceSec: number; // former seeker cannot be tagged back immediately
    seekerSpeedFactor: number; // voice propulsion multiplier for the seeker
    disconnectTransferSec: number; // disconnected seeker is replaced after this delay
    hearingMinEffective: number; // minimum distance-attenuated runner voice the seeker can hear
    hearingCueMinSec: number; // repeat interval for a loud/near runner
    hearingCueMaxSec: number; // repeat interval for a faint/far runner
    hearingTargetHoldSec: number; // target lock prevents stereo cues flickering between runners
    hearingGain: number; // procedural directional whisper level before local SFX settings
    hearingVisualSec: number; // lifetime of the matching direction-only visual cue
  };
  lift: {
    players: number; // min simultaneous shouters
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
    // A whisper must create visible motion. The previous 0.08/1.6 curve produced only 1.7px/s
    // at the whisper threshold, which felt stationary even though the microphone was working.
    deadzone: 0.04,
    gamma: 1.15,
    maxSpeed: 260,
    dashImpulse: 420,
    dashDecaySec: 0.4,
    dashCooldownSec: 1.2,
    silentWalkSpeed: 40,
  },
  flag: { anchorEnabled: true, silentWalkEnabled: false },
  noise: { rangeWhisper: 140, rangeTalk: 380, rangeShout: 950 },
  librarian: {
    patrolSpeed: 90,
    investigateSpeed: 175,
    lingerSec: 3,
    forgetSec: 6,
    arrestRadius: 26,
    soundMemorySec: 2,
  },
  arrest: { graceSec: 5, sequenceSec: 2 },
  shift: {
    tagRadius: 46,
    transferFreezeSec: 0.65,
    formerGraceSec: 5,
    seekerSpeedFactor: 1.15,
    disconnectTransferSec: 3,
    hearingMinEffective: 0.01,
    hearingCueMinSec: 0.22,
    hearingCueMaxSec: 0.8,
    hearingTargetHoldSec: 0.25,
    hearingGain: 0.12,
    hearingVisualSec: 0.75,
  },
  lift: {
    players: 2, // raise to 3 for 4p tests
    radius: 140,
    holdSec: 0.5,
    carrySpeedFactor: 0.5,
    dropBelowTalkSec: 1,
    dropCrashLoudness: 1.0,
  },
  parrot: { bufferSec: 4, delaySec: 10, triggerRadius: 120 },
  spike: { windowSec: 1.5, threshold: 0.7, refractorySec: 5, minPlayersCap: 3 },
  run: { timerSec: 300, lightBookScore: 100, globeScore: 500 },
  net: { sendHz: 15, interpBufferMs: 100 },
  world: { playerRadius: 18, mapW: 2400, mapH: 1600, pickupRadius: 30 },
};

// Deep-clone helper so rooms can own a mutable copy of the defaults.
export function cloneConfig(cfg: GameConfig): GameConfig {
  return JSON.parse(JSON.stringify(cfg)) as GameConfig;
}

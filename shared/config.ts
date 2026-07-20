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
    // CHASE: she locks onto a player she can hear up close — going dead silent is the only way to shake her
    chaseEnabled: boolean;
    chaseSpeed: number; // px/s — between talk-band and shout-band player speed: sprint-outrunnable while LOUD
    chaseMaxSpeed: number; // hard cap after heat scaling, so max-rage chases stay escapable
    chaseHearThreshold: number; // effective loudness needed to lock on / keep the lock
    chaseLoseSec: number; // target silent this long -> she loses the trail
    // the gasp: she freezes for a beat when locking on. This head start is what makes the
    // documented counterplay (go silent + crawl) mathematically possible at talk-lock range.
    chaseFreezeSec: number;
    // heat (rage): rises on new investigations, VENTS on arrest (pacing breath), decays over time;
    // scales all her speeds
    heatPerInvestigate: number;
    heatVentOnArrest: number; // heat released when she catches someone
    heatDecayPerSec: number;
    heatSpeedBoost: number; // speed multiplier at heat=1 is (1 + this)
  };
  finale: {
    // closing time: last N seconds the librarian is enraged and the screen says so
    lastSec: number;
    heatFloor: number; // heat is clamped up to at least this during the finale
  };
  nearMiss: {
    radius: number; // librarian passes within this without arresting -> "almost caught" moment
    refractorySec: number;
  };
  combo: {
    windowSec: number; // consecutive book banks within this window escalate the multiplier
    maxMult: number;
    daringRadius: number; // librarian within this of the banking spot -> "daring bank" bonus
    daringMult: number;
  };
  throwBook: {
    range: number; // px — max throw distance (aimable decoy noise)
    loudness: number;
  };
  creak: {
    minSpeed: number; // px/s crossing a creaky floorboard faster than this squeaks
    loudness: number; // base loudness (scaled up slightly with speed)
    cooldownSec: number;
  };
  vase: {
    breakSpeed: number; // px/s player speed needed to knock one over
    crashLoudness: number;
  };
  arrest: {
    graceSec: number; // arrest immunity after respawn
    sequenceSec: number; // freeze+stamp+throw duration before respawn (client-driven)
  };
  lift: {
    players: number; // min simultaneous shouters
    radius: number; // px around the globe
    holdSec: number; // sustained shout required
    carrySpeedFactor: number;
    dropBelowTalkSec: number; // carrier below talk band this long -> drop
    dropCrashLoudness: number;
    // carry fatigue: the volume needed to keep holding rises over fatigueSec toward fatigueMaxThreshold
    // (persists across drops within a run — every globe attempt gets LOUDER; resets only on banking)
    fatigueSec: number;
    fatigueMaxThreshold: number;
    // truck finish: banking the globe demands one final sustained group scream in the exit zone
    bankHoldSec: number;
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
    deadzone: 0.08,
    gamma: 1.6,
    maxSpeed: 260,
    dashImpulse: 420,
    dashDecaySec: 0.4,
    dashCooldownSec: 1.2,
    silentWalkSpeed: 40,
  },
  // silentWalk ON by default: silence must be a usable verb (crawl away mid-chase), not a pure penalty
  flag: { anchorEnabled: true, silentWalkEnabled: true },
  noise: { rangeWhisper: 140, rangeTalk: 380, rangeShout: 950 },
  librarian: {
    patrolSpeed: 90,
    investigateSpeed: 175,
    lingerSec: 3,
    forgetSec: 6,
    arrestRadius: 26,
    soundMemorySec: 2,
    chaseEnabled: true,
    chaseSpeed: 190,
    chaseMaxSpeed: 230,
    chaseHearThreshold: 0.2,
    chaseLoseSec: 2.2,
    chaseFreezeSec: 0.5,
    // heat economy: one investigate cycle takes >=~6s (linger 3 + forget 6), so the gain must
    // clearly beat 6s of decay or heat can never climb (0.25 - 6*0.01 = net +0.19 per cycle)
    heatPerInvestigate: 0.25,
    heatVentOnArrest: 0.4,
    heatDecayPerSec: 0.01,
    heatSpeedBoost: 0.45,
  },
  finale: { lastSec: 60, heatFloor: 0.7 },
  nearMiss: { radius: 110, refractorySec: 6 },
  combo: { windowSec: 15, maxMult: 3, daringRadius: 400, daringMult: 2 },
  throwBook: { range: 420, loudness: 0.55 },
  creak: { minSpeed: 150, loudness: 0.4, cooldownSec: 0.8 },
  vase: { breakSpeed: 120, crashLoudness: 0.85 },
  arrest: { graceSec: 5, sequenceSec: 2 },
  lift: {
    players: 2, // raise to 3 for 4p tests
    radius: 140,
    holdSec: 0.5,
    carrySpeedFactor: 0.5,
    dropBelowTalkSec: 1,
    dropCrashLoudness: 1.0,
    fatigueSec: 25,
    fatigueMaxThreshold: 0.55,
    bankHoldSec: 2,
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

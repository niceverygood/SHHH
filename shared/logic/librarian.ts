// Pure librarian AI: PATROL / INVESTIGATE / CHASE, server-authoritative, no physics.
// She glides between waypoints and toward sounds (no pathfinding — greybox tradeoff).
// CHASE: she locks onto a player she can hear up close; going dead silent (below the hear
// threshold for chaseLoseSec) is the only way to shake her — but silence barely moves you.
// heat (rage): rises on new investigations and arrests, decays slowly, scales all her speeds.
import type { GameConfig } from '../config';
import type { Vec2 } from '../map';
import type { LibMode } from '../protocol';
import { effectiveLoudness } from './noise';

export interface LibrarianState {
  mode: LibMode;
  x: number;
  y: number;
  targetWp: number; // patrol waypoint index
  investigatePos: Vec2 | null;
  lingerRemain: number; // wait at investigated spot after arrival
  forgetRemain: number; // time since last heard sound until she gives up
  arrived: boolean;
  heat: number; // 0..1 rage level
  chaseTargetId: string | null;
  chaseLostRemain: number; // time left before she loses a silent chase target
  chaseFreezeRemain: number; // lock-on gasp: she stands still for a beat before pursuing
  causeId: string | null; // who made the sound she's reacting to (attribution = comedy)
}

export interface HeardSound {
  x: number;
  y: number;
  loudness: number; // raw loudness at source (0..1)
  by?: string; // emitting player id (attribution for the "whose fault" ticker)
}

// Player info the chase logic needs (positions are client-authoritative, relayed by the server).
export interface ChaseCandidate {
  id: string;
  x: number;
  y: number;
  v: number;
  arrested: boolean;
}

export function createLibrarian(waypoints: Vec2[]): LibrarianState {
  return {
    mode: 'PATROL',
    x: waypoints[0].x,
    y: waypoints[0].y,
    targetWp: 1 % waypoints.length,
    investigatePos: null,
    lingerRemain: 0,
    forgetRemain: 0,
    arrived: false,
    heat: 0,
    chaseTargetId: null,
    chaseLostRemain: 0,
    chaseFreezeRemain: 0,
    causeId: null,
  };
}

// Loudest *effective* (distance-attenuated) sound she can hear right now, or null.
export function loudestHeard(
  s: { x: number; y: number },
  sounds: HeardSound[],
  cfg: GameConfig,
): HeardSound | null {
  let best: HeardSound | null = null;
  let bestEff = 0;
  for (const snd of sounds) {
    const eff = effectiveLoudness(snd.loudness, Math.hypot(snd.x - s.x, snd.y - s.y), cfg);
    if (eff > bestEff) {
      bestEff = eff;
      best = snd;
    }
  }
  return best;
}

// Speed multiplier at the current rage level.
export function heatSpeedMult(heat: number, cfg: GameConfig): number {
  return 1 + Math.min(1, Math.max(0, heat)) * cfg.librarian.heatSpeedBoost;
}

// Audible chase candidate: effective (distance-attenuated) voice loudness reaching her.
function hearableTarget(
  s: { x: number; y: number },
  players: ChaseCandidate[],
  cfg: GameConfig,
): ChaseCandidate | null {
  let best: ChaseCandidate | null = null;
  let bestEff = 0;
  for (const p of players) {
    if (p.arrested) continue;
    const eff = effectiveLoudness(p.v, Math.hypot(p.x - s.x, p.y - s.y), cfg);
    if (eff >= cfg.librarian.chaseHearThreshold && eff > bestEff) {
      bestEff = eff;
      best = p;
    }
  }
  return best;
}

const ARRIVE_DIST = 10;

export interface LibrarianStepOpts {
  heatFloor?: number; // finale: clamp heat up to at least this
}

export function librarianStep(
  s: LibrarianState,
  sounds: HeardSound[], // sounds emitted within cfg.librarian.soundMemorySec
  dtSec: number,
  cfg: GameConfig,
  waypoints: Vec2[],
  rng: () => number = Math.random,
  players: ChaseCandidate[] = [],
  opts: LibrarianStepOpts = {},
): LibrarianState {
  const n: LibrarianState = { ...s };

  // rage decays slowly; the finale clamps it up so the last stretch is always spicy
  n.heat = Math.max(0, n.heat - cfg.librarian.heatDecayPerSec * dtSec);
  if (opts.heatFloor !== undefined) n.heat = Math.max(n.heat, Math.min(1, opts.heatFloor));
  const mult = heatSpeedMult(n.heat, cfg);

  // CHASE lock-on: any player she can hear up close snaps her onto them, from any mode
  if (cfg.librarian.chaseEnabled && n.mode !== 'CHASE') {
    const target = hearableTarget(n, players, cfg);
    if (target) {
      n.mode = 'CHASE';
      n.chaseTargetId = target.id;
      n.causeId = target.id;
      n.chaseLostRemain = cfg.librarian.chaseLoseSec;
      n.chaseFreezeRemain = cfg.librarian.chaseFreezeSec; // the gasp — target's escape head start
      n.investigatePos = { x: target.x, y: target.y };
      n.arrived = false;
      n.heat = Math.min(1, n.heat + cfg.librarian.heatPerInvestigate); // a spotted prey enrages her
    }
  }

  if (n.mode === 'CHASE') {
    const target = players.find((p) => p.id === n.chaseTargetId);
    if (!target || target.arrested) {
      // target gone (arrested/left): cool down into INVESTIGATE at the last known spot
      return dropChase(n, cfg);
    }
    const dist = Math.hypot(target.x - n.x, target.y - n.y);
    const eff = effectiveLoudness(target.v, dist, cfg);
    if (eff >= cfg.librarian.chaseHearThreshold) {
      n.chaseLostRemain = cfg.librarian.chaseLoseSec;
      n.investigatePos = { x: target.x, y: target.y }; // last known position
    } else {
      n.chaseLostRemain -= dtSec;
      if (n.chaseLostRemain <= 0) return dropChase(n, cfg); // they went silent — trail lost
    }
    if (n.chaseFreezeRemain > 0) {
      // lock-on gasp: she winds up before charging (still listening, not yet moving)
      n.chaseFreezeRemain -= dtSec;
      return n;
    }
    // pursue the live position while the trail is warm, else the last known one;
    // heat scales her but the hard cap keeps max-rage chases escapable (comedy needs escapes)
    const dest = n.chaseLostRemain >= cfg.librarian.chaseLoseSec ? target : n.investigatePos!;
    const spd = Math.min(cfg.librarian.chaseSpeed * mult, cfg.librarian.chaseMaxSpeed);
    moveToward(n, { x: dest.x, y: dest.y }, spd * dtSec);
    return n;
  }

  const heard = loudestHeard(n, sounds, cfg);
  if (heard) {
    // any audible sound (re)targets the investigation — loudest wins upstream
    if (n.mode === 'PATROL') n.heat = Math.min(1, n.heat + cfg.librarian.heatPerInvestigate);
    n.mode = 'INVESTIGATE';
    n.investigatePos = { x: heard.x, y: heard.y };
    n.causeId = heard.by ?? n.causeId;
    n.forgetRemain = cfg.librarian.forgetSec;
    if (!s.arrived || s.investigatePos?.x !== heard.x || s.investigatePos?.y !== heard.y) {
      n.arrived = false;
      n.lingerRemain = cfg.librarian.lingerSec;
    }
  }

  if (n.mode === 'INVESTIGATE' && n.investigatePos) {
    n.forgetRemain -= dtSec;
    if (!n.arrived) {
      const moved = moveToward(n, n.investigatePos, cfg.librarian.investigateSpeed * mult * dtSec);
      if (moved <= ARRIVE_DIST) {
        n.arrived = true;
        n.lingerRemain = cfg.librarian.lingerSec;
      }
    } else {
      n.lingerRemain -= dtSec;
    }
    // give up: lingered out AND nothing new heard for forgetSec
    if (n.arrived && n.lingerRemain <= 0 && n.forgetRemain <= 0) {
      n.mode = 'PATROL';
      n.investigatePos = null;
      n.causeId = null;
      n.arrived = false;
      n.targetWp = nearestWaypoint(n, waypoints);
    }
    return n;
  }

  // PATROL: random walk over the waypoint graph (outer ring + center cross)
  const wp = waypoints[n.targetWp];
  const remain = moveToward(n, wp, cfg.librarian.patrolSpeed * mult * dtSec);
  if (remain <= ARRIVE_DIST) {
    let next = Math.floor(rng() * waypoints.length);
    if (next === n.targetWp) next = (next + 1) % waypoints.length;
    n.targetWp = next;
  }
  return n;
}

// Chase over: she stalks to the last known position as a fresh investigation.
function dropChase(n: LibrarianState, cfg: GameConfig): LibrarianState {
  n.mode = 'INVESTIGATE';
  n.chaseTargetId = null;
  n.chaseLostRemain = 0;
  n.chaseFreezeRemain = 0;
  n.arrived = false;
  n.lingerRemain = cfg.librarian.lingerSec;
  n.forgetRemain = cfg.librarian.forgetSec;
  if (!n.investigatePos) n.investigatePos = { x: n.x, y: n.y };
  return n;
}

// Moves state toward target by maxDist; returns remaining distance after the move.
function moveToward(s: { x: number; y: number }, target: Vec2, maxDist: number): number {
  const dx = target.x - s.x;
  const dy = target.y - s.y;
  const d = Math.hypot(dx, dy);
  if (d <= maxDist) {
    s.x = target.x;
    s.y = target.y;
    return 0;
  }
  s.x += (dx / d) * maxDist;
  s.y += (dy / d) * maxDist;
  return d - maxDist;
}

function nearestWaypoint(s: { x: number; y: number }, waypoints: Vec2[]): number {
  let best = 0;
  let bestD = Infinity;
  waypoints.forEach((w, i) => {
    const d = Math.hypot(w.x - s.x, w.y - s.y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

// Pure librarian AI: exactly two states (PATROL / INVESTIGATE), server-authoritative, no physics.
import type { GameConfig } from '../config';
import type { Vec2 } from '../map';
import { findNavigationPath } from './navigation';
import { effectiveLoudness } from './noise';

export interface LibrarianState {
  mode: 'PATROL' | 'INVESTIGATE';
  x: number;
  y: number;
  targetWp: number; // patrol waypoint index
  investigatePos: Vec2 | null;
  lingerRemain: number; // wait at investigated spot after arrival
  forgetRemain: number; // time since last heard sound until she gives up
  arrived: boolean;
  path: Vec2[];
  pathIndex: number;
  navTarget: Vec2 | null;
}

export interface HeardSound {
  x: number;
  y: number;
  loudness: number; // raw loudness at source (0..1)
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
    path: [],
    pathIndex: 0,
    navTarget: null,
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

const ARRIVE_DIST = 10;

export function librarianStep(
  s: LibrarianState,
  sounds: HeardSound[], // sounds emitted within cfg.librarian.soundMemorySec
  dtSec: number,
  cfg: GameConfig,
  waypoints: Vec2[],
  rng: () => number = Math.random,
): LibrarianState {
  const n: LibrarianState = { ...s, path: [...s.path] };
  const heard = loudestHeard(s, sounds, cfg);

  if (heard) {
    // any audible sound (re)targets the investigation — loudest wins upstream
    n.mode = 'INVESTIGATE';
    n.investigatePos = { x: heard.x, y: heard.y };
    n.forgetRemain = cfg.librarian.forgetSec;
    if (!s.arrived || s.investigatePos?.x !== heard.x || s.investigatePos?.y !== heard.y) {
      n.arrived = false;
      n.lingerRemain = cfg.librarian.lingerSec;
    }
    // Stay tighter than the 44px player+librarian contact distance so a slowly moving shouter
    // cannot park just beyond arrest range while keeping an old investigation target alive.
    if (!n.navTarget || Math.hypot(heard.x - n.navTarget.x, heard.y - n.navTarget.y) >= 28) {
      setNavigationTarget(n, heard);
    }
  }

  if (n.mode === 'INVESTIGATE' && n.investigatePos) {
    n.forgetRemain -= dtSec;
    if (!n.arrived) {
      const remaining = moveAlongPath(n, n.investigatePos, cfg.librarian.investigateSpeed * dtSec);
      if (remaining <= ARRIVE_DIST) {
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
      n.arrived = false;
      n.targetWp = nearestWaypoint(n, waypoints);
      setNavigationTarget(n, waypoints[n.targetWp]);
    }
    return n;
  }

  // PATROL: random walk over the waypoint graph (outer ring + center cross)
  const wp = waypoints[n.targetWp];
  if (!n.navTarget || n.navTarget.x !== wp.x || n.navTarget.y !== wp.y) setNavigationTarget(n, wp);
  const remain = moveAlongPath(n, wp, cfg.librarian.patrolSpeed * dtSec);
  if (remain <= ARRIVE_DIST) {
    let next = Math.floor(rng() * waypoints.length);
    if (next === n.targetWp) next = (next + 1) % waypoints.length;
    n.targetWp = next;
    setNavigationTarget(n, waypoints[next]);
  }
  return n;
}

function setNavigationTarget(s: LibrarianState, target: Vec2): void {
  s.path = findNavigationPath(s, target);
  s.pathIndex = 0;
  s.navTarget = { x: target.x, y: target.y };
}

function moveAlongPath(s: LibrarianState, fallbackTarget: Vec2, maxDist: number): number {
  let budget = maxDist;
  while (budget > 0 && s.pathIndex < s.path.length) {
    const target = s.path[s.pathIndex];
    const before = Math.hypot(target.x - s.x, target.y - s.y);
    const remain = moveToward(s, target, budget);
    budget -= Math.min(before, budget);
    if (remain > 0) break;
    s.pathIndex += 1;
  }
  if (s.pathIndex < s.path.length) {
    const final = s.path.at(-1) ?? fallbackTarget;
    return Math.hypot(final.x - s.x, final.y - s.y);
  }
  // The final node may be the closest reachable cell when a sound sits inside geometry.
  return 0;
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

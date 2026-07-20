// Unit tests: librarian state transitions (PATROL / INVESTIGATE / CHASE), linger/forget timers,
// chase lock-on + silent escape, heat rise/decay/speed-cap.
import { describe, it, expect } from 'vitest';
import { createLibrarian, librarianStep, loudestHeard, heatSpeedMult, type LibrarianState, type ChaseCandidate } from './librarian';
import { cloneConfig, defaultConfig as cfg } from '../config';
import { patrolWaypoints } from '../map';

const rng = () => 0.5; // deterministic

function stepN(s: LibrarianState, n: number, sounds: Parameters<typeof librarianStep>[1], dt = 1 / 30) {
  for (let i = 0; i < n; i++) s = librarianStep(s, sounds, dt, cfg, patrolWaypoints, rng);
  return s;
}

describe('librarian AI', () => {
  it('starts patrolling and moves between waypoints', () => {
    let s = createLibrarian(patrolWaypoints);
    const x0 = s.x;
    const y0 = s.y;
    s = stepN(s, 30, []);
    expect(s.mode).toBe('PATROL');
    expect(Math.hypot(s.x - x0, s.y - y0)).toBeCloseTo(cfg.librarian.patrolSpeed, 0);
  });

  it('switches to INVESTIGATE on an audible sound and heads to it', () => {
    let s = createLibrarian(patrolWaypoints);
    const sound = { x: s.x + 300, y: s.y, loudness: 0.9 };
    const d0 = 300;
    s = stepN(s, 30, [sound]); // 1s hearing it
    expect(s.mode).toBe('INVESTIGATE');
    const d1 = Math.hypot(sound.x - s.x, sound.y - s.y);
    expect(d1).toBeLessThan(d0 - cfg.librarian.investigateSpeed * 0.8); // investigate speed, not patrol
  });

  it('ignores sounds out of audible range', () => {
    let s = createLibrarian(patrolWaypoints);
    s = stepN(s, 10, [{ x: s.x + 2000, y: s.y, loudness: 0.3 }]);
    expect(s.mode).toBe('PATROL');
  });

  it('louder-at-her-position sound wins', () => {
    const s = createLibrarian(patrolWaypoints);
    const near = { x: s.x + 50, y: s.y, loudness: 0.4 };
    const far = { x: s.x + 800, y: s.y, loudness: 0.9 };
    expect(loudestHeard(s, [near, far], cfg)).toBe(near);
  });

  it('arrives, lingers, then returns to PATROL after forgetSec of silence', () => {
    let s = createLibrarian(patrolWaypoints);
    const sound = { x: s.x + 100, y: s.y, loudness: 0.9 };
    s = stepN(s, 30, [sound]); // hears once for 1s, then silence
    expect(s.mode).toBe('INVESTIGATE');
    // travel + linger(3s) + forget(6s): after 12s of silence she must be patrolling again
    s = stepN(s, 12 * 30, []);
    expect(s.mode).toBe('PATROL');
    expect(s.investigatePos).toBeNull();
  });

  it('new sound re-targets and resets the forget timer', () => {
    let s = createLibrarian(patrolWaypoints);
    s = stepN(s, 30, [{ x: s.x + 100, y: s.y, loudness: 0.9 }]);
    s = stepN(s, 120, []); // 4s quiet — still investigating (forget=6s)
    expect(s.mode).toBe('INVESTIGATE');
    const newSound = { x: s.x - 200, y: s.y, loudness: 0.9 };
    s = librarianStep(s, [newSound], 1 / 30, cfg, patrolWaypoints, rng);
    expect(s.investigatePos).toEqual({ x: newSound.x, y: newSound.y });
    expect(s.forgetRemain).toBeCloseTo(cfg.librarian.forgetSec, 1);
  });
});

function chaseStepN(
  s: LibrarianState,
  n: number,
  players: ChaseCandidate[],
  heatFloor?: number,
  dt = 1 / 30,
) {
  for (let i = 0; i < n; i++)
    s = librarianStep(s, [], dt, cfg, patrolWaypoints, rng, players, heatFloor !== undefined ? { heatFloor } : {});
  return s;
}

describe('librarian CHASE', () => {
  it('locks onto a loud player she can hear up close and moves toward them', () => {
    let s = createLibrarian(patrolWaypoints);
    const prey: ChaseCandidate = { id: 'p1', x: s.x + 200, y: s.y, v: 0.9, arrested: false };
    s = chaseStepN(s, 5, [prey]);
    expect(s.mode).toBe('CHASE');
    expect(s.chaseTargetId).toBe('p1');
    expect(s.causeId).toBe('p1');
    const d0 = Math.hypot(prey.x - s.x, prey.y - s.y);
    s = chaseStepN(s, 30, [prey]); // 1s of pursuit
    expect(Math.hypot(prey.x - s.x, prey.y - s.y)).toBeLessThan(d0);
  });

  it('does NOT lock onto a whispering player at the same distance', () => {
    let s = createLibrarian(patrolWaypoints);
    s = chaseStepN(s, 10, [{ id: 'p1', x: s.x + 200, y: s.y, v: 0.1, arrested: false }]);
    expect(s.mode).toBe('PATROL');
  });

  it('loses the trail when the target goes silent for chaseLoseSec, then investigates last known spot', () => {
    let s = createLibrarian(patrolWaypoints);
    const prey: ChaseCandidate = { id: 'p1', x: s.x + 300, y: s.y, v: 0.9, arrested: false };
    s = chaseStepN(s, 5, [prey]);
    expect(s.mode).toBe('CHASE');
    const silent = { ...prey, v: 0 };
    s = chaseStepN(s, Math.ceil((cfg.librarian.chaseLoseSec + 0.2) * 30), [silent]);
    expect(s.mode).toBe('INVESTIGATE');
    expect(s.chaseTargetId).toBeNull();
  });

  it('drops the chase when the target is arrested', () => {
    let s = createLibrarian(patrolWaypoints);
    const prey: ChaseCandidate = { id: 'p1', x: s.x + 300, y: s.y, v: 0.9, arrested: false };
    s = chaseStepN(s, 5, [prey]);
    s = chaseStepN(s, 1, [{ ...prey, arrested: true }]);
    expect(s.mode).toBe('INVESTIGATE');
  });

  it('never chases when the flag is off', () => {
    const cfg2 = cloneConfig(cfg);
    cfg2.librarian.chaseEnabled = false;
    let s = createLibrarian(patrolWaypoints);
    const prey: ChaseCandidate = { id: 'p1', x: s.x + 100, y: s.y, v: 0.95, arrested: false };
    for (let i = 0; i < 10; i++) s = librarianStep(s, [], 1 / 30, cfg2, patrolWaypoints, rng, [prey]);
    expect(s.mode).not.toBe('CHASE');
  });
});

describe('librarian heat (rage)', () => {
  it('rises on a new investigation and decays back over time', () => {
    let s = createLibrarian(patrolWaypoints);
    s = librarianStep(s, [{ x: s.x + 100, y: s.y, loudness: 0.9 }], 1 / 30, cfg, patrolWaypoints, rng);
    expect(s.heat).toBeCloseTo(cfg.librarian.heatPerInvestigate, 3);
    const h0 = s.heat;
    s = stepN(s, 60, []); // 2s of silence
    expect(s.heat).toBeLessThan(h0);
  });

  it('heatFloor (finale) clamps heat up and speeds her patrol', () => {
    let s = createLibrarian(patrolWaypoints);
    s = chaseStepN(s, 1, [], 0.8);
    expect(s.heat).toBeGreaterThanOrEqual(0.8 - 0.01);
    expect(heatSpeedMult(s.heat, cfg)).toBeGreaterThan(1.3);
  });

  it('chase speed respects the hard cap at max heat', () => {
    let s = createLibrarian(patrolWaypoints);
    const prey: ChaseCandidate = { id: 'p1', x: s.x + 2000, y: s.y, v: 1, arrested: false };
    // lock on and let the lock-on freeze fully expire (30 steps = 1s > chaseFreezeSec)
    s = chaseStepN(s, 30, [{ ...prey, x: s.x + 200 }], 1);
    const x0 = s.x;
    const y0 = s.y;
    s = librarianStep(s, [], 1, cfg, patrolWaypoints, rng, [prey], { heatFloor: 1 });
    const moved = Math.hypot(s.x - x0, s.y - y0);
    expect(moved).toBeLessThanOrEqual(cfg.librarian.chaseMaxSpeed + 0.001);
  });

  // THE contract of the chase design: "go silent and crawl" must actually work at talk-lock
  // range, even at max rage. If a tuning change breaks this, every close chase becomes a
  // guaranteed arrest (a cutscene, not a comedy escape) — this test is the tripwire.
  it('instant silence + silent-walk crawl escapes a talk-range lock-on even at heat=1', () => {
    let s = createLibrarian(patrolWaypoints);
    const contact = cfg.librarian.arrestRadius + cfg.world.playerRadius; // server arrest distance
    // player talks right at the lock-on edge for talk volume
    const px0 = s.x + 160;
    const py = s.y;
    s = librarianStep(s, [], 1 / 30, cfg, patrolWaypoints, rng, [{ id: 'p1', x: px0, y: py, v: 0.35, arrested: false }], {
      heatFloor: 1,
    });
    expect(s.mode).toBe('CHASE');
    // from the next instant: dead silence + crawl straight away at silentWalkSpeed
    let px = px0;
    let minGap = Infinity;
    for (let i = 0; i < 10 * 30; i++) {
      px += cfg.move.silentWalkSpeed / 30;
      s = librarianStep(s, [], 1 / 30, cfg, patrolWaypoints, rng, [{ id: 'p1', x: px, y: py, v: 0, arrested: false }], {
        heatFloor: 1,
      });
      minGap = Math.min(minGap, Math.hypot(px - s.x, py - s.y));
    }
    expect(minGap).toBeGreaterThan(contact);
    expect(s.mode).not.toBe('CHASE'); // she lost the trail
  });
});

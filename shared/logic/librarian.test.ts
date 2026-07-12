// Unit tests: librarian 2-state transitions (PATROL <-> INVESTIGATE), linger/forget timers.
import { describe, it, expect } from 'vitest';
import { createLibrarian, librarianStep, loudestHeard, type LibrarianState } from './librarian';
import { defaultConfig as cfg } from '../config';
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

  it('keeps tracking a moving loud source inside the arrest-distance scale', () => {
    let s = createLibrarian(patrolWaypoints);
    const first = { x: 600, y: 560, loudness: 0.9 };
    s = stepN(s, 90, [first]);
    expect(Math.hypot(first.x - s.x, first.y - s.y)).toBeLessThan(12);

    const moved = { x: 650, y: 560, loudness: 0.9 };
    s = stepN(s, 60, [moved]);
    expect(Math.hypot(moved.x - s.x, moved.y - s.y)).toBeLessThan(12);
    expect(s.navTarget).toEqual({ x: moved.x, y: moved.y });
  });
});

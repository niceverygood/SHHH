// Headless harness: voice-propelled movement runs without a browser (fakemic-level V injection).
import { describe, it, expect } from 'vitest';
import { World } from '../client/src/game/world';
import { LocalPlayer } from '../client/src/game/player';
import { defaultConfig, cloneConfig } from '../shared/config';

function run(steps: number, world: World, fn: () => void) {
  for (let i = 0; i < steps; i++) world.step(1000 / 60, fn);
}

describe('voice propulsion (headless)', () => {
  it('moves at talk volume with WASD dir, stops in silence', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    world.add(p.body);
    const x0 = p.pos.x;
    run(60, world, () => p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.5, cfg));
    const moved = p.pos.x - x0;
    expect(moved).toBeGreaterThan(50); // 1s at talk-level V should cover real distance
    const x1 = p.pos.x;
    run(60, world, () => p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0, cfg));
    expect(p.pos.x - x1).toBeLessThan(10); // silence = no propulsion
  });

  it('moves visibly for one second at a quiet humming level', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    world.add(p.body);
    const x0 = p.pos.x;

    run(60, world, () => p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.2, cfg));

    expect(p.pos.x - x0).toBeGreaterThan(20);
  });

  it('does not move on WASD alone when silentWalk is off, crawls when on', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    world.add(p.body);
    const x0 = p.pos.x;
    run(60, world, () => p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0, cfg));
    expect(Math.abs(p.pos.x - x0)).toBeLessThan(1);

    cfg.flag.silentWalkEnabled = true;
    const x1 = p.pos.x;
    run(60, world, () => p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0, cfg));
    const crawled = p.pos.x - x1;
    expect(crawled).toBeGreaterThan(20);
    expect(crawled).toBeLessThan(80); // "very slow"
  });

  it('anchor (Space) pins the player even while shouting', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    world.add(p.body);
    const x0 = p.pos.x;
    run(60, world, () => p.update(1 / 60, { dx: 1, dy: 0, anchor: true }, 0.9, cfg));
    expect(Math.abs(p.pos.x - x0)).toBeLessThan(1);
  });

  it('dash fires on shout-band entry and respects cooldown', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    world.add(p.body);
    let dashes = 0;
    // enter shout, drop out, re-enter within cooldown
    run(5, world, () => (dashes += p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.9, cfg) ? 1 : 0));
    run(5, world, () => (dashes += p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.2, cfg) ? 1 : 0));
    run(5, world, () => (dashes += p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.9, cfg) ? 1 : 0));
    expect(dashes).toBe(1); // second entry blocked by 1.2s cooldown
    // after cooldown expires, dash again
    run(80, world, () => (dashes += p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.2, cfg) ? 1 : 0));
    run(5, world, () => (dashes += p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.9, cfg) ? 1 : 0));
    expect(dashes).toBe(2);
  });

  it('applies the seeker speed factor to propulsion and the shout dash', () => {
    const cfg = cloneConfig(defaultConfig);
    const normal = new LocalPlayer(cfg, { x: 1200, y: 800 });
    const seeker = new LocalPlayer(cfg, { x: 1200, y: 800 });

    normal.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.9, cfg, 1);
    seeker.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.9, cfg, cfg.shift.seekerSpeedFactor);

    expect(seeker.speedPxs / normal.speedPxs).toBeCloseTo(cfg.shift.seekerSpeedFactor, 5);
  });

  it('does not dash on shout-band entry without a WASD direction', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    world.add(p.body);
    const start = { x: p.pos.x, y: p.pos.y };

    let dashes = 0;
    run(5, world, () => (dashes += p.update(1 / 60, { dx: 0, dy: 0, anchor: false }, 0.9, cfg) ? 1 : 0));

    expect(dashes).toBe(0);
    expect(Math.hypot(p.pos.x - start.x, p.pos.y - start.y)).toBeLessThan(1);

    // A direction-bearing shout entry still works afterward; the ignored entry did not spend cooldown.
    run(5, world, () => p.update(1 / 60, { dx: 0, dy: 0, anchor: false }, 0.2, cfg));
    run(5, world, () => (dashes += p.update(1 / 60, { dx: 1, dy: 0, anchor: false }, 0.9, cfg) ? 1 : 0));
    expect(dashes).toBe(1);
  });

  it('walls block movement (map border)', () => {
    const cfg = cloneConfig(defaultConfig);
    const world = new World();
    const p = new LocalPlayer(cfg, { x: 100, y: 800 });
    world.add(p.body);
    run(240, world, () => p.update(1 / 60, { dx: -1, dy: 0, anchor: false }, 0.9, cfg));
    expect(p.pos.x).toBeGreaterThan(40); // stopped by west wall, not through it
  });

  it('updates collision geometry when player radius is tuned live', () => {
    const cfg = cloneConfig(defaultConfig);
    const p = new LocalPlayer(cfg, { x: 1200, y: 800 });
    const before = p.body.bounds.max.x - p.body.bounds.min.x;

    p.setRadius(cfg.world.playerRadius * 1.5);

    expect(p.body.bounds.max.x - p.body.bounds.min.x).toBeCloseTo(before * 1.5, 3);
  });
});

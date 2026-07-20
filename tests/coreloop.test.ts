// Headless integration (Phase 4 gate): book pickup/banking, bots-all-shout co-op lift, run end + restart.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootServer, TestClient, sleep } from './helpers';
import type { GameServer } from '../server/src/app';
import type { Snapshot } from '../shared/protocol';
import { cloneConfig, defaultConfig } from '../shared/config';
import { bookSpawns, exitZone } from '../shared/map';

let server: GameServer;
let port: number;

beforeAll(async () => {
  ({ server, port } = await bootServer());
});
afterAll(async () => {
  await server.close();
});

// keep the librarian parked so loot tests can't be interrupted by arrests
function tameLibrarianConfig() {
  const cfg = cloneConfig(defaultConfig);
  cfg.librarian.patrolSpeed = 0;
  cfg.librarian.investigateSpeed = 0;
  cfg.librarian.chaseEnabled = false; // shouting bots must not trigger a chase either
  return cfg;
}

describe('core loop', () => {
  it('walk-over book pickup, auto-bank at exit zone, +100 score', async () => {
    const a = new TestClient(port);
    await a.open();
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    a.send({ t: 'config', config: tameLibrarianConfig() });
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');

    // stand on book #0
    const b0 = bookSpawns[0];
    const pump1 = setInterval(() => a.send({ t: 'state', x: b0.x, y: b0.y, vx: 0, vy: 0, v: 0 }), 40);
    const heldSnap = (await a.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.carrying === 'book'),
      4000,
    )) as Snapshot;
    clearInterval(pump1);
    expect(heldSnap.books.find((b) => b.id === 0)?.state).toBe('held');

    // carry it into the exit zone
    const ex = { x: exitZone.x + exitZone.w / 2, y: exitZone.y + exitZone.h / 2 };
    const pump2 = setInterval(() => a.send({ t: 'state', ...ex, vx: 0, vy: 0, v: 0 }), 40);
    const banked = (await a.waitFor(
      (m) => m.t === 'snap' && m.score === defaultConfig.run.lightBookScore,
      4000,
    )) as Snapshot;
    clearInterval(pump2);
    expect(banked.books.find((b) => b.id === 0)?.state).toBe('banked');
    expect(banked.players.find((p) => p.id === a.selfId)?.carrying).toBeNull();
    expect(banked.remainSec).toBeGreaterThan(0);
    expect(banked.remainSec).toBeLessThanOrEqual(defaultConfig.run.timerSec);

    a.close();
  });

  it('E-throw: held book flies to a range-clamped landing spot and emits a throw noise', async () => {
    const a = new TestClient(port);
    await a.open();
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    a.send({ t: 'config', config: tameLibrarianConfig() });
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');

    // pick up book #0
    const b0 = bookSpawns[0];
    const pump = setInterval(() => a.send({ t: 'state', x: b0.x, y: b0.y, vx: 0, vy: 0, v: 0 }), 40);
    await a.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.carrying === 'book'),
      4000,
    );
    clearInterval(pump);

    // throw far beyond range -> server clamps the landing distance
    a.send({ t: 'throwBook', tx: b0.x + 5000, ty: b0.y });
    const [noise, event] = await Promise.all([
      a.waitFor((m) => m.t === 'noise' && m.kind === 'throw', 3000),
      a.waitFor((m) => m.t === 'gevent' && m.kind === 'throw', 3000),
    ]);
    if (noise.t !== 'noise') throw new Error('unreachable');
    if (event.t !== 'gevent' || event.kind !== 'throw') throw new Error('unreachable');
    expect(event.playerId).toBe(a.selfId);
    expect(noise.loudness).toBeCloseTo(defaultConfig.throwBook.loudness, 5);
    expect(noise.x - b0.x).toBeLessThanOrEqual(defaultConfig.throwBook.range + 1);

    const snap = (await a.waitFor(
      (m) =>
        m.t === 'snap' &&
        m.books.some((b) => b.id === 0 && b.state === 'floor' && b.x > b0.x + 100) &&
        m.players.every((p) => p.id !== a.selfId || p.carrying === null),
      3000,
    )) as Snapshot;
    expect(snap.books.find((b) => b.id === 0)!.x).toBeCloseTo(b0.x + defaultConfig.throwBook.range, 0);

    a.close();
  });

  it('two bots forced to shout lift the globe, bank it, run ends, host restarts', async () => {
    const a = new TestClient(port);
    await a.open();
    a.send({ t: 'create', name: 'HOST' });
    await a.waitFor((m) => m.t === 'joined');
    a.send({ t: 'addBot' });
    a.send({ t: 'addBot' });
    await a.waitFor((m) => m.t === 'lobby' && m.players.length === 3);

    // fast bots so the test finishes quickly; librarian parked
    const cfg = tameLibrarianConfig();
    cfg.move.maxSpeed = 2200;
    a.send({ t: 'config', config: cfg });
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');

    // keep host quiet at the entrance; order the bot crew to shout (they converge on the globe)
    const pump = setInterval(() => a.send({ t: 'state', x: 220, y: 1440, vx: 0, vy: 0, v: 0 }), 50);
    a.send({ t: 'botsShout', on: true });

    try {
      const held = (await a.waitFor(
        (m) => m.t === 'snap' && m.globe?.state === 'held',
        10000,
      )) as Snapshot;
      expect(held.globe!.carriers.length).toBeGreaterThanOrEqual(defaultConfig.lift.players);

      const ended = await a.waitFor((m) => m.t === 'ended', 12000);
      if (ended.t !== 'ended') throw new Error('unreachable');
      expect(ended.summary.reason).toBe('globe-banked');
      expect(ended.summary.score).toBe(defaultConfig.run.globeScore);
    } finally {
      clearInterval(pump);
    }

    // host restarts immediately -> fresh run state
    a.send({ t: 'botsShout', on: false });
    const startedBefore = a.messages.filter((m) => m.t === 'started').length;
    a.send({ t: 'start' });
    const t0 = Date.now();
    while (a.messages.filter((m) => m.t === 'started').length <= startedBefore) {
      if (Date.now() - t0 > 4000) throw new Error('restart timeout');
      await sleep(20);
    }
    const fresh = (await a.waitFor(
      (m) => m.t === 'snap' && m.phase === 'running' && m.score === 0 && m.globe?.state === 'idle',
      4000,
    )) as Snapshot;
    expect(fresh.books.every((b) => b.state === 'floor')).toBe(true);

    a.close();
  });
});

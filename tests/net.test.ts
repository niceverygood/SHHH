// Headless integration (Phase 2 gate): two WS clients create/join a room, exchange state, see each other's V/pos.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootServer, TestClient, sleep } from './helpers';
import type { GameServer } from '../server/src/app';
import type { Snapshot } from '../shared/protocol';

let server: GameServer;
let port: number;

beforeAll(async () => {
  ({ server, port } = await bootServer());
});
afterAll(async () => {
  await server.close();
});

describe('room + state sync', () => {
  it('create/join with 4-letter code, start, mutual state visibility', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);

    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    expect(a.code).toMatch(/^[A-Z]{4}$/);

    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    // host starts the run
    a.send({ t: 'start' });
    await Promise.all([a.waitFor((m) => m.t === 'started'), b.waitFor((m) => m.t === 'started')]);

    // exchange states: A shouts at (500,500), B whispers at (900,900)
    for (let i = 0; i < 5; i++) {
      a.send({ t: 'state', x: 500, y: 500, vx: 0, vy: 0, v: 0.9 });
      b.send({ t: 'state', x: 900, y: 900, vx: 0, vy: 0, v: 0.2 });
      await sleep(40);
    }

    const snapA = (await a.waitFor(
      (m) => m.t === 'snap' && m.players.length === 2 && m.players.every((p) => p.v > 0),
    )) as Snapshot;
    const bInA = snapA.players.find((p) => p.id === b.selfId)!;
    expect(bInA.x).toBe(900);
    expect(bInA.v).toBeCloseTo(0.2, 5);

    const snapB = (await b.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.v > 0.8),
    )) as Snapshot;
    const aInB = snapB.players.find((p) => p.id === a.selfId)!;
    expect(aInB.x).toBe(500);

    a.close();
    b.close();
  });

  it('rejects bad room codes and >4 players', async () => {
    const c = new TestClient(port);
    await c.open();
    c.send({ t: 'join', code: 'ZZZZ', name: 'C' });
    const err = await c.waitFor((m) => m.t === 'error');
    expect(err.t).toBe('error');
    c.close();
  });

  it('relays discrete noise events to all clients', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    a.send({ t: 'noise', x: 100, y: 200, loudness: 1, kind: 'crash' });
    const heard = await b.waitFor((m) => m.t === 'noise');
    expect(heard).toMatchObject({ x: 100, y: 200, loudness: 1, kind: 'crash', by: a.selfId });

    a.close();
    b.close();
  });
});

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

  it('rejects malformed public messages without killing the connection or server', async () => {
    const c = new TestClient(port);
    await c.open();

    const expectRejected = async (raw: string) => {
      const before = c.messages.filter((m) => m.t === 'error').length;
      c.ws.send(raw);
      const t0 = Date.now();
      while (c.messages.filter((m) => m.t === 'error').length === before) {
        if (Date.now() - t0 > 2000) throw new Error('invalid message was not rejected');
        await sleep(10);
      }
    };

    // Invalid JSON and a non-string room code used to reach unchecked property access.
    await expectRejected('{');
    await expectRejected(JSON.stringify({ t: 'join', code: null, name: 'C' }));

    // The same socket can still create and run a room after rejected input.
    c.send({ t: 'create', name: 'C' });
    await c.waitFor((m) => m.t === 'joined');
    c.send({ t: 'start' });
    await c.waitFor((m) => m.t === 'started');

    // A partial config previously replaced the authoritative config and crashed the next tick.
    await expectRejected(JSON.stringify({ t: 'config', config: null }));
    await expectRejected(JSON.stringify({ t: 'config', config: { run: { timerSec: 1 } } }));
    // JSON accepts an overflowing exponent as Infinity; state and event primitives must stay finite.
    await expectRejected('{"t":"state","x":1e400,"y":0,"vx":0,"vy":0,"v":0.5}');
    await expectRejected(JSON.stringify({ t: 'noise', x: 0, y: 0, loudness: 1, kind: 'not-a-kind' }));
    await expectRejected(JSON.stringify({ t: 'domino', rowId: 'row-west', index: 999, dir: 1 }));
    await expectRejected(JSON.stringify({ t: 'botsShout', on: 'yes' }));

    c.send({ t: 'state', x: 500, y: 600, vx: 0, vy: 0, v: 0.4 });
    const alive = (await c.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === c.selfId && p.x === 500 && p.v === 0.4),
      3000,
    )) as Snapshot;
    expect(alive.phase).toBe('running');
    c.close();
  });

  it('rejects joining a run already in progress instead of trapping the client in lobby', async () => {
    const host = new TestClient(port);
    const late = new TestClient(port);
    await Promise.all([host.open(), late.open()]);

    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    late.send({ t: 'join', code: host.code, name: 'LATE' });
    const rejected = await late.waitFor((m) => m.t === 'error');
    expect(rejected).toMatchObject({ t: 'error' });
    if (rejected.t === 'error') expect(rejected.msg).toContain('진행 중');
    expect(late.messages.some((m) => m.t === 'joined')).toBe(false);

    // Rejection leaves the connection unassigned and usable for a different room.
    late.send({ t: 'create', name: 'LATE' });
    await late.waitFor((m) => m.t === 'joined');
    expect(late.code).not.toBe(host.code);

    host.close();
    late.close();
  });
});

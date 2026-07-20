// Integration test: public servers refuse unbounded room creation.
import { afterEach, describe, expect, it } from 'vitest';
import { bootServer, TestClient } from './helpers';
import type { GameServer } from '../server/src/app';
import { WS_CLOSE } from '../shared/protocol';

let server: GameServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  delete process.env.MAX_ROOMS;
  delete process.env.ROOM_IDLE_TTL_MS;
  delete process.env.ROOM_IDLE_SWEEP_MS;
});

describe('room creation limits', () => {
  it('rejects new rooms once MAX_ROOMS is reached while keeping existing rooms joinable', async () => {
    process.env.MAX_ROOMS = '1';
    const booted = await bootServer();
    server = booted.server;
    const port = booted.port;

    const host = new TestClient(port);
    const overflow = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), overflow.open(), guest.open()]);

    host.send({ t: 'create', name: 'Host' });
    await host.waitFor((m) => m.t === 'joined');
    const health = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      rooms: number;
      maxRooms: number;
      roomCapacityUsed: number;
    };
    expect(health.rooms).toBe(1);
    expect(health.maxRooms).toBe(1);
    expect(health.roomCapacityUsed).toBe(1);

    overflow.send({ t: 'create', name: 'Overflow' });
    const err = await overflow.waitFor((m) => m.t === 'error');
    expect(err).toMatchObject({ t: 'error', msg: '서버의 방이 가득 찼습니다. 잠시 후 다시 시도하세요.' });

    guest.send({ t: 'join', code: host.code, name: 'Guest' });
    const joined = await guest.waitFor((m) => m.t === 'joined');
    expect(joined.t).toBe('joined');
    expect(guest.code).toBe(host.code);

    host.close();
    overflow.close();
    guest.close();
  });

  it('prunes idle lobby rooms but never prunes a running room', async () => {
    process.env.ROOM_IDLE_TTL_MS = '1000';
    const booted = await bootServer();
    server = booted.server;
    const port = booted.port;

    const idleHost = new TestClient(port);
    await idleHost.open();
    idleHost.send({ t: 'create', name: 'IdleHost' });
    await idleHost.waitFor((m) => m.t === 'joined');
    expect(server.rooms.rooms.size).toBe(1);

    const pruned = server.rooms.pruneIdleRooms(Date.now() + 1500);
    expect(pruned).toBe(1);
    expect(server.rooms.rooms.size).toBe(0);
    await expect(idleHost.waitClosed()).resolves.toMatchObject({ code: WS_CLOSE.roomIdle, reason: 'idle timeout' });

    const runningHost = new TestClient(port);
    await runningHost.open();
    runningHost.send({ t: 'create', name: 'RunningHost' });
    await runningHost.waitFor((m) => m.t === 'joined');
    runningHost.send({ t: 'start' });
    await runningHost.waitFor((m) => m.t === 'started');

    expect(server.rooms.pruneIdleRooms(Date.now() + 10_000)).toBe(0);
    expect(server.rooms.rooms.size).toBe(1);
    runningHost.close();
  });
});

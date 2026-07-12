// Headless (Phase 5 gate): host config change instantly alters server behavior (librarian speed);
// non-host changes are rejected; everyone receives the config broadcast.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootServer, TestClient, sleep } from './helpers';
import type { GameServer } from '../server/src/app';
import type { Snapshot } from '../shared/protocol';
import { cloneConfig, defaultConfig } from '../shared/config';

let server: GameServer;
let port: number;

beforeAll(async () => {
  ({ server, port } = await bootServer());
});
afterAll(async () => {
  await server.close();
});

// median librarian speed (px/s) measured over live snapshots
async function measureLibSpeed(c: TestClient, ms: number): Promise<number> {
  const start = c.messages.length;
  await sleep(ms);
  const snaps = c.messages.slice(start).filter((m): m is Snapshot => m.t === 'snap' && !!m.lib);
  const speeds: number[] = [];
  for (let i = 1; i < snaps.length; i++) {
    const dt = (snaps[i].at - snaps[i - 1].at) / 1000;
    if (dt <= 0) continue;
    speeds.push(Math.hypot(snaps[i].lib!.x - snaps[i - 1].lib!.x, snaps[i].lib!.y - snaps[i - 1].lib!.y) / dt);
  }
  speeds.sort((a, b) => a - b);
  return speeds[Math.floor(speeds.length / 2)] ?? 0;
}

describe('live config tuning', () => {
  it('host patrolSpeed change takes effect immediately on the server', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);
    host.send({ t: 'create', name: 'H' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'G' });
    await guest.waitFor((m) => m.t === 'joined');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    const before = await measureLibSpeed(host, 900);
    expect(before).toBeGreaterThan(defaultConfig.librarian.patrolSpeed * 0.5);
    expect(before).toBeLessThan(defaultConfig.librarian.patrolSpeed * 1.5);

    const cfg = cloneConfig(defaultConfig);
    cfg.librarian.patrolSpeed = 500;
    host.send({ t: 'config', config: cfg });

    // guest receives the broadcast config
    const cfgMsg = await guest.waitFor((m) => m.t === 'config');
    if (cfgMsg.t !== 'config') throw new Error('unreachable');
    expect(cfgMsg.config.librarian.patrolSpeed).toBe(500);

    const after = await measureLibSpeed(host, 900);
    expect(after).toBeGreaterThan(before * 2.5); // 90 -> 500 px/s

    // non-host change is ignored
    const cfg2 = cloneConfig(defaultConfig);
    cfg2.librarian.patrolSpeed = 5;
    guest.send({ t: 'config', config: cfg2 });
    await sleep(300);
    const still = await measureLibSpeed(host, 700);
    expect(still).toBeGreaterThan(200);

    const room = server.rooms.rooms.get(host.code);
    expect(room).toBeDefined();
    guest.send({ t: 'botsShout', on: true });
    await sleep(50);
    expect(room?.botsShouting).toBe(false);
    host.send({ t: 'botsShout', on: true });
    await sleep(50);
    expect(room?.botsShouting).toBe(true);

    host.close();
    guest.close();
  });
});

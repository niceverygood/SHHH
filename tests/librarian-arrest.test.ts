// Headless integration (Phase 3 gate): sustained shout lures the librarian to the shouter -> arrest sequence.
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

describe('librarian lure + arrest', () => {
  it('shouting player attracts INVESTIGATE and gets arrested on contact', async () => {
    const a = new TestClient(port);
    await a.open();
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');

    // speed the librarian up via live config so the test stays fast (also exercises host tuning)
    const cfg = cloneConfig(defaultConfig);
    cfg.librarian.investigateSpeed = 1500;
    a.send({ t: 'config', config: cfg });

    // shout continuously from a fixed spot (fakescript 'shouter' equivalent)
    const shoutPos = { x: 1200, y: 800 };
    const pump = setInterval(() => a.send({ t: 'state', ...shoutPos, vx: 0, vy: 0, v: 0.95 }), 50);

    try {
      // she leaves PATROL to hunt the sound (INVESTIGATE, then CHASE once she's close enough to hear)
      const investigating = (await a.waitFor(
        (m) => m.t === 'snap' && !!m.lib && m.lib.mode !== 'PATROL',
        5000,
      )) as Snapshot;
      expect(['INVESTIGATE', 'CHASE']).toContain(investigating.lib!.mode);

      const arrest = await a.waitFor((m) => m.t === 'arrest', 8000);
      expect(arrest).toMatchObject({ t: 'arrest', playerId: a.selfId });

      // snapshot marks the player as arrested during the sequence
      const snapArrested = (await a.waitFor(
        (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.arrested),
        3000,
      )) as Snapshot;
      expect(snapArrested.players[0].arrested).toBe(true);
    } finally {
      clearInterval(pump);
    }

    // client finishes its throw/respawn sequence -> arrested flag clears, grace protects
    a.send({ t: 'respawned' });
    const snapBack = (await a.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && !p.arrested),
      3000,
    )) as Snapshot;
    expect(snapBack.players[0].arrested).toBe(false);

    a.close();
  });

  it('quiet player is not arrested (librarian keeps patrolling)', async () => {
    const b = new TestClient(port);
    await b.open();
    b.send({ t: 'create', name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    b.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'started');

    // silent, far from patrol path
    const pump = setInterval(() => b.send({ t: 'state', x: 2200, y: 700, vx: 0, vy: 0, v: 0 }), 50);
    await sleep(1500);
    clearInterval(pump);

    const arrests = b.messages.filter((m) => m.t === 'arrest');
    expect(arrests.length).toBe(0);
    const snaps = b.messages.filter((m): m is Snapshot => m.t === 'snap');
    expect(snaps.every((s) => s.lib === null || s.lib.mode === 'PATROL')).toBe(true);

    b.close();
  });
});

// Server profile integration: 2p/3p/4p shift snapshots expose matching timers, roles, grace, and lift crews.
import { describe, expect, it } from 'vitest';
import { Room } from '../server/src/rooms';

describe.each([
  { players: 2, timerSec: 180, graceSec: 4, requiredPlayers: 1 },
  { players: 3, timerSec: 180, graceSec: 4.5, requiredPlayers: 1 },
  { players: 4, timerSec: 240, graceSec: 5, requiredPlayers: 2 },
])('$players-player adaptive shift snapshot', ({ players, timerSec, graceSec, requiredPlayers }) => {
  it('applies one coherent authoritative profile', () => {
    const room = new Room(() => undefined);
    for (let index = 0; index < players; index++) room.addPlayer(null, `BOT-${index + 1}`, true);
    room.mode = 'shift';
    room.startRun();
    try {
      const snap = room.makeSnapshot(Date.now());
      expect(snap.mode).toBe('shift');
      expect(snap.runPlayerCount).toBe(players);
      expect(snap.lib).toBeNull();
      expect(snap.players.filter((player) => player.role === 'seeker')).toHaveLength(1);
      expect(snap.players.filter((player) => player.role === 'runner')).toHaveLength(players - 1);
      expect(snap.globe?.requiredPlayers).toBe(requiredPlayers);
      expect(snap.remainSec).toBeGreaterThan(timerSec - 0.2);
      expect(snap.remainSec).toBeLessThanOrEqual(timerSec);
      for (const runner of snap.players.filter((player) => player.role === 'runner')) {
        const remainingGrace = (runner.tagImmuneUntil - snap.at) / 1000;
        expect(remainingGrace).toBeGreaterThan(graceSec - 0.2);
        expect(remainingGrace).toBeLessThanOrEqual(graceSec);
      }
    } finally {
      room.stop();
    }
  });
});

it('keeps co-op lift scaling on the live roster after permanent departures', () => {
  const room = new Room(() => undefined);
  room.addPlayer(null, 'RESERVED-HUMAN');
  const bots = [1, 2, 3].map((index) => room.addPlayer(null, `BOT-${index}`, true)!);
  room.mode = 'coop';
  room.startRun();
  try {
    expect(room.makeSnapshot(Date.now()).globe?.requiredPlayers).toBe(3);
    room.removePlayer(bots[0].id);
    room.removePlayer(bots[1].id);
    const reduced = room.makeSnapshot(Date.now());
    expect(reduced.phase).toBe('running');
    expect(reduced.globe?.requiredPlayers).toBe(2);
  } finally {
    room.stop();
  }
});

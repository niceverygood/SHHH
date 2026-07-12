// WS protocol: the only things synced are position/dir, volume scalar V, discrete noise events,
// plus minimal server-authoritative game state (librarian, loot, timer, score). No audio, ever.
import type { GameConfig } from './config';

export interface PlayerInfo {
  id: string;
  name: string;
  bot: boolean;
}

export type NoiseKind = 'domino' | 'drop' | 'squawk' | 'crash';

export type ClientMsg =
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string }
  | { t: 'reconnect'; code: string; token: string }
  | { t: 'addBot' }
  | { t: 'botsShout'; on: boolean }
  | { t: 'start' }
  | { t: 'state'; x: number; y: number; vx: number; vy: number; v: number }
  | { t: 'noise'; x: number; y: number; loudness: number; kind: NoiseKind }
  | { t: 'domino'; rowId: string; index: number; dir: number } // trigger only; physics replayed locally
  | { t: 'config'; config: GameConfig } // host live-tuning
  | { t: 'respawned' }; // arrest sequence finished, walking back from entrance

export interface PlayerSnap {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  v: number;
  carrying: 'book' | 'globe' | null;
  arrested: boolean; // mid arrest-sequence
}

export interface BookSnap {
  id: number;
  x: number;
  y: number;
  state: 'floor' | 'held' | 'banked';
  holder: string | null;
}

export interface GlobeSnap {
  x: number;
  y: number;
  state: 'idle' | 'held' | 'banked';
  holdProgress: number; // 0..1 toward liftSec
  inZone: number; // players currently in lift radius
  carriers: string[];
}

export interface Snapshot {
  t: 'snap';
  at: number; // server clock ms
  runStartedAt: number | null; // stable run generation for reconnecting clients
  players: PlayerSnap[];
  lib: { x: number; y: number; mode: 'PATROL' | 'INVESTIGATE' } | null;
  books: BookSnap[];
  globe: GlobeSnap | null;
  remainSec: number;
  score: number;
  phase: 'lobby' | 'running' | 'ended';
}

export interface EndSummary {
  sessionId: string;
  score: number;
  arrests: number;
  spikeTimesSec: number[];
  spikesPer10Min: number;
  durationSec: number;
  reason: 'timer' | 'globe-banked';
  // downsampled group-max V series for the end-screen sparkline
  vSeries: number[];
  vSeriesHz: number;
}

export type ServerMsg =
  | {
      t: 'joined';
      code: string;
      selfId: string;
      players: PlayerInfo[];
      hostId: string;
      config: GameConfig;
      // Opaque credential only. It restores a player slot after a transient socket loss;
      // microphone audio is never part of the protocol.
      reconnectToken: string;
      resumed: boolean;
    }
  | { t: 'lobby'; players: PlayerInfo[]; hostId: string }
  | { t: 'started'; at: number }
  | Snapshot
  | { t: 'noise'; x: number; y: number; loudness: number; kind: NoiseKind; by: string }
  | { t: 'domino'; rowId: string; index: number; dir: number; by: string }
  | { t: 'arrest'; playerId: string; x: number; y: number }
  | { t: 'config'; config: GameConfig }
  | { t: 'ended'; summary: EndSummary }
  | { t: 'error'; msg: string };

export function parseClientMsg(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw);
    return typeof m === 'object' && m !== null && typeof m.t === 'string' ? (m as ClientMsg) : null;
  } catch {
    return null;
  }
}

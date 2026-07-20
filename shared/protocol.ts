// WS protocol: the only things synced are position/dir, volume scalar V, discrete noise events,
// plus minimal server-authoritative game state (librarian, loot, timer, score). No audio, ever.
import type { GameConfig } from './config';
import type { MapId } from './map';

export const WS_CLOSE = {
  superseded: 4001,
  roomIdle: 4002,
} as const;

export interface PlayerInfo {
  id: string;
  name: string;
  bot: boolean;
  ready: boolean;
}

export type NoiseKind = 'domino' | 'drop' | 'squawk' | 'crash' | 'creak' | 'throw';

export type LibMode = 'PATROL' | 'INVESTIGATE' | 'CHASE';

// Broadcast game events that feed the on-screen ticker (viewer legibility) and clip-moment log.
export type GameEvent =
  | { t: 'gevent'; kind: 'nearmiss'; playerId: string }
  | { t: 'gevent'; kind: 'bank'; playerId: string; points: number; combo: number; daring: boolean }
  | { t: 'gevent'; kind: 'lifted'; carriers: string[] }
  | { t: 'gevent'; kind: 'globedrop'; culprit: string | null }
  | { t: 'gevent'; kind: 'chase'; playerId: string }
  | { t: 'gevent'; kind: 'finale' }
  | { t: 'gevent'; kind: 'domino'; playerId: string }
  | { t: 'gevent'; kind: 'vase'; playerId: string }
  | { t: 'gevent'; kind: 'throw'; playerId: string }
  | { t: 'gevent'; kind: 'squawk'; playerId: string }
  | { t: 'gevent'; kind: 'clipmark'; playerId: string };

export type ClientMsg =
  | { t: 'create'; name: string; clientId?: string }
  | { t: 'join'; code: string; name: string; clientId?: string }
  | { t: 'addBot' }
  | { t: 'botsShout'; on: boolean }
  | { t: 'ready'; on: boolean }
  | { t: 'selectMap'; mapId: MapId }
  | { t: 'start' }
  | { t: 'backToLobby' }
  | { t: 'state'; x: number; y: number; vx: number; vy: number; v: number }
  | { t: 'noise'; x: number; y: number; loudness: number; kind: NoiseKind }
  | { t: 'domino'; rowId: string; index: number; dir: number } // trigger only; physics replayed locally
  | { t: 'vase'; id: number } // I bumped vase #id (server flags it broken once, for everyone)
  | { t: 'throwBook'; tx: number; ty: number } // aimable decoy: throw my held book (range-clamped server-side)
  | { t: 'markClip' } // manual streamer bookmark: timestamp only, no audio/video payload
  | { t: 'config'; config: GameConfig } // host live-tuning
  | { t: 'respawned' } // arrest sequence finished, walking back from entrance
  | { t: 'ping'; id: number; at: number }; // app-level RTT sample; no gameplay authority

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
  bankProgress: number; // 0..1 truck-finish scream gauge (held + in exit zone)
  fatigueThreshold: number; // current carry volume floor (rises with fatigue)
}

export interface Snapshot {
  t: 'snap';
  at: number; // server clock ms
  players: PlayerSnap[];
  lib: {
    x: number;
    y: number;
    mode: LibMode;
    heat: number;
    chaseTargetId: string | null;
    investigatePos: { x: number; y: number } | null; // where she's headed (aggro causality line)
    causeId: string | null; // whose noise sent her there
  } | null;
  books: BookSnap[];
  globe: GlobeSnap | null;
  vases: boolean[]; // broken flags, indexed like vaseSpawns
  combo: { count: number; remainSec: number }; // team book-bank combo
  remainSec: number;
  score: number;
  phase: 'lobby' | 'running' | 'ended';
  mapId: MapId;
}

// End-screen award: computed server-side from per-player telemetry accumulators.
export interface Award {
  emoji: string;
  title: string;
  playerId: string;
  playerName: string;
  detail: string;
}

// Timestamped highlight for the end-screen "clip candidates" list (streamers scrub to these).
export interface ClipMoment {
  tSec: number;
  label: string;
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
  awards: Award[];
  clipMoments: ClipMoment[];
}

export type ServerMsg =
  | { t: 'joined'; code: string; selfId: string; players: PlayerInfo[]; hostId: string; config: GameConfig; mapId: MapId; phase: Snapshot['phase'] }
  | { t: 'lobby'; players: PlayerInfo[]; hostId: string; mapId: MapId; phase: Snapshot['phase'] }
  | { t: 'started'; at: number }
  | Snapshot
  | { t: 'noise'; x: number; y: number; loudness: number; kind: NoiseKind; by: string }
  | { t: 'domino'; rowId: string; index: number; dir: number; by: string }
  | { t: 'arrest'; playerId: string; x: number; y: number }
  | GameEvent
  | { t: 'config'; config: GameConfig }
  | { t: 'ended'; summary: EndSummary }
  | { t: 'pong'; id: number; at: number; serverAt: number }
  | { t: 'error'; msg: string };

export function parseClientMsg(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw);
    return typeof m === 'object' && m !== null && typeof m.t === 'string' ? (m as ClientMsg) : null;
  } catch {
    return null;
  }
}

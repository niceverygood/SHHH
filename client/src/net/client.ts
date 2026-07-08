// WS client: room join, 15Hz state send, snapshot interpolation buffer (100ms) for remote entities.
import type {
  ClientMsg,
  ServerMsg,
  PlayerInfo,
  Snapshot,
  PlayerSnap,
  EndSummary,
  NoiseKind,
} from '../../../shared/protocol';
import type { GameConfig } from '../../../shared/config';

export interface InterpolatedState {
  players: Map<string, PlayerSnap>;
  lib: { x: number; y: number; mode: 'PATROL' | 'INVESTIGATE' } | null;
  snap: Snapshot | null; // latest raw snapshot (books/globe/timer/score read directly)
}

export interface NetHandlers {
  onLobby?(players: PlayerInfo[], hostId: string): void;
  onStarted?(): void;
  onNoise?(x: number, y: number, loudness: number, kind: NoiseKind, by: string): void;
  onDomino?(rowId: string, index: number, dir: number, by: string): void;
  onArrest?(playerId: string, x: number, y: number): void;
  onConfig?(config: GameConfig): void;
  onEnded?(summary: EndSummary): void;
  onError?(msg: string): void;
}

export class NetClient {
  ws!: WebSocket;
  selfId = '';
  code = '';
  hostId = '';
  players: PlayerInfo[] = [];
  config: GameConfig | null = null;
  handlers: NetHandlers = {};
  private buffer: Array<{ rxAt: number; snap: Snapshot }> = [];
  private lastSend = 0;

  connect(): Promise<void> {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (e) => reject(e));
      this.ws.addEventListener('message', (ev) => this.onMessage(ev.data as string));
    });
  }

  private send(msg: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  createRoom(name: string): Promise<void> {
    this.send({ t: 'create', name });
    return this.waitJoined();
  }

  joinRoom(code: string, name: string): Promise<void> {
    this.send({ t: 'join', code, name });
    return this.waitJoined();
  }

  private waitJoined(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pendingJoin = { resolve, reject };
    });
  }
  private pendingJoin: { resolve: () => void; reject: (e: Error) => void } | null = null;

  start(): void {
    this.send({ t: 'start' });
  }
  addBot(): void {
    this.send({ t: 'addBot' });
  }
  botsShout(on: boolean): void {
    this.send({ t: 'botsShout', on });
  }
  sendConfig(config: GameConfig): void {
    this.send({ t: 'config', config });
  }
  sendNoise(x: number, y: number, loudness: number, kind: NoiseKind): void {
    this.send({ t: 'noise', x, y, loudness, kind });
  }
  sendDomino(rowId: string, index: number, dir: number): void {
    this.send({ t: 'domino', rowId, index, dir });
  }
  sendRespawned(): void {
    this.send({ t: 'respawned' });
  }

  // Throttled to cfg.net.sendHz by the caller's frame loop.
  maybeSendState(nowMs: number, x: number, y: number, vx: number, vy: number, v: number, sendHz: number): void {
    if (nowMs - this.lastSend < 1000 / sendHz) return;
    this.lastSend = nowMs;
    this.send({ t: 'state', x, y, vx, vy, v });
  }

  private onMessage(raw: string): void {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    switch (msg.t) {
      case 'joined':
        this.selfId = msg.selfId;
        this.code = msg.code;
        this.players = msg.players;
        this.hostId = msg.hostId;
        this.config = msg.config;
        this.pendingJoin?.resolve();
        this.pendingJoin = null;
        break;
      case 'lobby':
        this.players = msg.players;
        this.hostId = msg.hostId;
        this.handlers.onLobby?.(msg.players, msg.hostId);
        break;
      case 'started':
        this.buffer = [];
        this.handlers.onStarted?.();
        break;
      case 'snap':
        this.buffer.push({ rxAt: performance.now(), snap: msg });
        if (this.buffer.length > 40) this.buffer.shift();
        break;
      case 'noise':
        this.handlers.onNoise?.(msg.x, msg.y, msg.loudness, msg.kind, msg.by);
        break;
      case 'domino':
        this.handlers.onDomino?.(msg.rowId, msg.index, msg.dir, msg.by);
        break;
      case 'arrest':
        this.handlers.onArrest?.(msg.playerId, msg.x, msg.y);
        break;
      case 'config':
        this.config = msg.config;
        this.handlers.onConfig?.(msg.config);
        break;
      case 'ended':
        this.handlers.onEnded?.(msg.summary);
        break;
      case 'error':
        this.pendingJoin?.reject(new Error(msg.msg));
        this.pendingJoin = null;
        this.handlers.onError?.(msg.msg);
        break;
    }
  }

  get isHost(): boolean {
    return this.selfId === this.hostId;
  }

  // Render remote entities interpBufferMs in the past, lerped between surrounding snapshots.
  sample(interpBufferMs: number): InterpolatedState {
    const latest = this.buffer[this.buffer.length - 1]?.snap ?? null;
    const target = performance.now() - interpBufferMs;
    let a = this.buffer[0];
    let b = this.buffer[this.buffer.length - 1];
    for (let i = 0; i < this.buffer.length - 1; i++) {
      if (this.buffer[i].rxAt <= target && this.buffer[i + 1].rxAt >= target) {
        a = this.buffer[i];
        b = this.buffer[i + 1];
        break;
      }
    }
    const players = new Map<string, PlayerSnap>();
    let lib: InterpolatedState['lib'] = null;
    if (a && b) {
      const span = b.rxAt - a.rxAt;
      const k = span > 0 ? Math.min(1, Math.max(0, (target - a.rxAt) / span)) : 1;
      for (const pb of b.snap.players) {
        const pa = a.snap.players.find((p) => p.id === pb.id) ?? pb;
        players.set(pb.id, {
          ...pb,
          x: pa.x + (pb.x - pa.x) * k,
          y: pa.y + (pb.y - pa.y) * k,
          v: pa.v + (pb.v - pa.v) * k,
        });
      }
      if (b.snap.lib) {
        const la = a.snap.lib ?? b.snap.lib;
        lib = {
          x: la.x + (b.snap.lib.x - la.x) * k,
          y: la.y + (b.snap.lib.y - la.y) * k,
          mode: b.snap.lib.mode,
        };
      }
    }
    return { players, lib, snap: latest };
  }
}

// WS client: room join, 15Hz state send, snapshot interpolation buffer (100ms) for remote entities.
import type {
  ClientMsg,
  ServerMsg,
  PlayerInfo,
  Snapshot,
  PlayerSnap,
  EndSummary,
  NoiseKind,
  GameMode,
} from '../../../shared/protocol';
import type { GameConfig } from '../../../shared/config';

export interface InterpolatedState {
  players: Map<string, PlayerSnap>;
  lib: { x: number; y: number; mode: 'PATROL' | 'INVESTIGATE' } | null;
  snap: Snapshot | null; // latest raw snapshot (books/globe/timer/score read directly)
}

export type ConnectionState = 'connected' | 'reconnecting' | 'failed';

const RECONNECT_WINDOW_MS = 15_000;
const RECONNECT_ATTEMPT_TIMEOUT_MS = 3_000;
const RECONNECT_STORAGE_KEY = 'shhh.reconnect.v1';

export interface NetHandlers {
  onLobby?(players: PlayerInfo[], hostId: string, mode: GameMode): void;
  onStarted?(): void;
  onNoise?(x: number, y: number, loudness: number, kind: NoiseKind, by: string): void;
  onDomino?(rowId: string, index: number, dir: number, by: string): void;
  onArrest?(playerId: string, x: number, y: number): void;
  onTag?(fromId: string, toId: string, x: number, y: number, at: number, freezeUntil: number): void;
  onConfig?(config: GameConfig): void;
  onEnded?(summary: EndSummary): void;
  onError?(msg: string): void;
  onConnectionState?(state: ConnectionState): void;
}

export class NetClient {
  ws!: WebSocket;
  selfId = '';
  code = '';
  hostId = '';
  mode: GameMode = 'coop';
  seekerId: string | null = null;
  transferFreezeUntil = 0;
  runPlayerCount = 0;
  players: PlayerInfo[] = [];
  config: GameConfig | null = null;
  handlers: NetHandlers = {};
  connectionState: ConnectionState = 'failed';
  private buffer: Array<{ rxAt: number; snap: Snapshot }> = [];
  private lastSend = 0;
  private reconnectToken = '';
  private reconnectActive = false;
  private reconnectStartedAt = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttemptTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAllowed = true;
  private runActive = false;
  private runStartedAt = 0;
  private awaitingResumeSnapshot = false;

  connect(): Promise<void> {
    this.reconnectAllowed = true;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = socket;
    return new Promise((resolve, reject) => {
      let settled = false;
      socket.addEventListener('open', () => {
        settled = true;
        this.setConnectionState('connected');
        resolve();
      });
      socket.addEventListener('error', (e) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      });
      socket.addEventListener('message', (ev) => this.onMessage(ev.data as string));
      socket.addEventListener('close', () => {
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket 연결이 종료되었습니다.'));
        }
        this.onSocketClosed(socket);
      });
    });
  }

  private send(msg: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  disconnect(): void {
    this.reconnectAllowed = false;
    this.reconnectActive = false;
    this.awaitingResumeSnapshot = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearReconnectAttemptTimer();
    this.clearReconnectDeadlineTimer();
    this.clearReconnectCredentials();
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.ws.close();
    }
    this.setConnectionState('failed');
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
  setMode(mode: GameMode): void {
    this.send({ t: 'setMode', mode });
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
        this.mode = msg.mode;
        if (msg.mode === 'coop') {
          this.seekerId = null;
          this.transferFreezeUntil = 0;
        }
        this.config = msg.config;
        this.reconnectToken = msg.reconnectToken;
        this.storeReconnectCredentials(msg.code, msg.reconnectToken);
        if (msg.resumed) {
          this.awaitingResumeSnapshot = true;
          this.handlers.onConfig?.(msg.config);
        }
        if (this.reconnectActive) this.finishReconnect();
        this.pendingJoin?.resolve();
        this.pendingJoin = null;
        break;
      case 'lobby':
        this.players = msg.players;
        this.hostId = msg.hostId;
        this.mode = msg.mode;
        if (msg.mode === 'coop') {
          this.seekerId = null;
          this.transferFreezeUntil = 0;
        }
        this.handlers.onLobby?.(msg.players, msg.hostId, msg.mode);
        break;
      case 'started':
        this.buffer = [];
        this.runActive = true;
        this.runStartedAt = msg.at;
        this.runPlayerCount = msg.runPlayerCount;
        this.handlers.onStarted?.();
        break;
      case 'snap':
        this.mode = msg.mode;
        this.seekerId = msg.seekerId;
        this.transferFreezeUntil = msg.transferFreezeUntil;
        this.runPlayerCount = msg.runPlayerCount;
        if (this.awaitingResumeSnapshot) {
          this.awaitingResumeSnapshot = false;
          // Keep the last authoritative frame visible while offline, then atomically replace it
          // with the fresh resume snapshot so entities/HUD never disappear between attempts.
          this.buffer = [];
          // If the run began while this tab was offline, advance its lobby flow exactly once.
          // A client that was already playing keeps its local scene intact.
          const missedNewRun =
            msg.phase === 'running' &&
            msg.runStartedAt !== null &&
            msg.runStartedAt !== this.runStartedAt;
          if (msg.phase === 'running' && (!this.runActive || missedNewRun)) {
            this.runActive = true;
            this.runStartedAt = msg.runStartedAt ?? this.runStartedAt;
            this.handlers.onStarted?.();
          } else if (msg.phase !== 'running') {
            this.runActive = false;
          }
        }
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
      case 'tag':
        this.seekerId = msg.toId;
        this.transferFreezeUntil = msg.freezeUntil;
        this.handlers.onTag?.(msg.fromId, msg.toId, msg.x, msg.y, msg.at, msg.freezeUntil);
        break;
      case 'config':
        this.config = msg.config;
        this.handlers.onConfig?.(msg.config);
        break;
      case 'ended':
        this.runActive = false;
        this.handlers.onEnded?.(msg.summary);
        break;
      case 'error':
        if (this.reconnectActive) {
          this.clearReconnectCredentials();
          this.failReconnect();
          this.ws.close();
        }
        this.pendingJoin?.reject(new Error(msg.msg));
        this.pendingJoin = null;
        this.handlers.onError?.(msg.msg);
        break;
    }
  }

  private onSocketClosed(socket: WebSocket): void {
    if (socket !== this.ws) return;
    if (!this.reconnectAllowed) {
      this.setConnectionState('failed');
      return;
    }
    if (this.reconnectActive) {
      this.clearReconnectAttemptTimer();
      this.scheduleReconnect();
      return;
    }
    if (this.getReconnectCredentials()) {
      this.reconnectActive = true;
      this.reconnectStartedAt = Date.now();
      this.reconnectAttempt = 0;
      this.setConnectionState('reconnecting');
      this.reconnectDeadlineTimer = setTimeout(() => {
        if (!this.reconnectActive) return;
        const activeSocket = this.ws;
        this.failReconnect();
        if (activeSocket.readyState === WebSocket.OPEN || activeSocket.readyState === WebSocket.CONNECTING) {
          activeSocket.close();
        }
      }, RECONNECT_WINDOW_MS);
      this.scheduleReconnect(0);
      return;
    }
    this.pendingJoin?.reject(new Error('서버 연결이 종료되었습니다.'));
    this.pendingJoin = null;
    this.setConnectionState('failed');
  }

  private scheduleReconnect(delayMs?: number): void {
    if (!this.reconnectActive) return;
    const elapsed = Date.now() - this.reconnectStartedAt;
    if (elapsed >= RECONNECT_WINDOW_MS) {
      this.failReconnect();
      return;
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const backoff = delayMs ?? Math.min(2_000, 250 * 2 ** Math.min(this.reconnectAttempt, 3));
    this.reconnectTimer = setTimeout(() => this.openReconnectSocket(), Math.min(backoff, RECONNECT_WINDOW_MS - elapsed));
  }

  private openReconnectSocket(): void {
    this.reconnectTimer = null;
    if (!this.reconnectActive || Date.now() - this.reconnectStartedAt >= RECONNECT_WINDOW_MS) {
      this.failReconnect();
      return;
    }
    const credentials = this.getReconnectCredentials();
    if (!credentials) {
      this.failReconnect();
      return;
    }

    this.reconnectAttempt++;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = socket;
    socket.addEventListener('open', () => {
      if (!this.reconnectActive || socket !== this.ws) return;
      socket.send(JSON.stringify({ t: 'reconnect', code: credentials.code, token: credentials.token } satisfies ClientMsg));
    });
    socket.addEventListener('message', (ev) => this.onMessage(ev.data as string));
    socket.addEventListener('error', () => {
      // Browsers follow connection errors with close; that single path schedules the retry.
    });
    socket.addEventListener('close', () => this.onSocketClosed(socket));
    this.clearReconnectAttemptTimer();
    this.reconnectAttemptTimer = setTimeout(() => {
      if (socket === this.ws && this.reconnectActive) socket.close();
    }, RECONNECT_ATTEMPT_TIMEOUT_MS);
  }

  private finishReconnect(): void {
    this.reconnectActive = false;
    this.reconnectAllowed = true;
    this.reconnectStartedAt = 0;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearReconnectAttemptTimer();
    this.clearReconnectDeadlineTimer();
    this.setConnectionState('connected');
  }

  private failReconnect(): void {
    this.reconnectActive = false;
    this.reconnectAllowed = false;
    this.awaitingResumeSnapshot = false;
    this.reconnectStartedAt = 0;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearReconnectAttemptTimer();
    this.clearReconnectDeadlineTimer();
    this.clearReconnectCredentials();
    this.setConnectionState('failed');
  }

  private clearReconnectAttemptTimer(): void {
    if (this.reconnectAttemptTimer) clearTimeout(this.reconnectAttemptTimer);
    this.reconnectAttemptTimer = null;
  }

  private clearReconnectDeadlineTimer(): void {
    if (this.reconnectDeadlineTimer) clearTimeout(this.reconnectDeadlineTimer);
    this.reconnectDeadlineTimer = null;
  }

  private setConnectionState(state: ConnectionState): void {
    if (this.connectionState === state) return;
    this.connectionState = state;
    this.handlers.onConnectionState?.(state);
  }

  private getReconnectCredentials(): { code: string; token: string } | null {
    if (this.code && this.reconnectToken) return { code: this.code, token: this.reconnectToken };
    if (!this.code) return null;
    try {
      const raw = sessionStorage.getItem(RECONNECT_STORAGE_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw) as { code?: unknown; token?: unknown };
      return value.code === this.code && typeof value.token === 'string'
        ? { code: this.code, token: value.token }
        : null;
    } catch {
      return null;
    }
  }

  private storeReconnectCredentials(code: string, token: string): void {
    try {
      sessionStorage.setItem(RECONNECT_STORAGE_KEY, JSON.stringify({ code, token }));
    } catch {
      // Storage can be disabled; in-memory credentials still cover the active game tab.
    }
  }

  private clearReconnectCredentials(): void {
    this.reconnectToken = '';
    try {
      sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    } catch {
      // Ignore disabled storage.
    }
  }

  get isHost(): boolean {
    return this.selfId === this.hostId;
  }

  // During an in-place reconnect, `joined(resumed)` arrives before the first fresh snapshot.
  // Consumers that reveal authoritative spatial information must wait for this to become true.
  get hasFreshSnapshot(): boolean {
    return !this.awaitingResumeSnapshot && this.buffer.length > 0;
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

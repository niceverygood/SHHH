// Shared helpers for headless WS integration tests.
import WebSocket from 'ws';
import type { AddressInfo } from 'net';
import { createGameServer, type GameServer } from '../server/src/app';
import type { ClientMsg, ServerMsg } from '../shared/protocol';

export async function bootServer(): Promise<{ server: GameServer; port: number }> {
  const server = createGameServer();
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  return { server, port };
}

// Minimal headless client: records every server message, exposes await-style helpers.
export class TestClient {
  ws: WebSocket;
  messages: ServerMsg[] = [];
  selfId = '';
  code = '';

  constructor(port: number) {
    this.ws = new WebSocket(`ws://localhost:${port}/ws`);
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMsg;
      this.messages.push(msg);
      if (msg.t === 'joined') {
        this.selfId = msg.selfId;
        this.code = msg.code;
      }
    });
  }

  open(): Promise<void> {
    return new Promise((r) => this.ws.on('open', () => r()));
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  // Wait until a message matching pred arrives (checks history first).
  waitFor<T extends ServerMsg>(pred: (m: ServerMsg) => m is T, timeoutMs = 8000): Promise<T>;
  waitFor(pred: (m: ServerMsg) => boolean, timeoutMs?: number): Promise<ServerMsg>;
  waitFor(pred: (m: ServerMsg) => boolean, timeoutMs = 8000): Promise<ServerMsg> {
    const hit = this.messages.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const m = this.messages.find(pred);
        if (m) {
          clearInterval(iv);
          resolve(m);
        } else if (Date.now() - t0 > timeoutMs) {
          clearInterval(iv);
          reject(new Error('waitFor timeout'));
        }
      }, 10);
    });
  }

  snapsAfter(n: number) {
    return this.messages.filter((m) => m.t === 'snap').slice(n);
  }

  close(): void {
    this.ws.close();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

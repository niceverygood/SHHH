// Headless integration: boots the server on an ephemeral port and verifies WS echo (Phase 0 gate).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import type { AddressInfo } from 'net';
import { createGameServer, GameServer } from '../server/src/app';

let server: GameServer;
let port: number;

beforeAll(async () => {
  server = createGameServer();
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  port = (server.httpServer.address() as AddressInfo).port;
});

afterAll(async () => {
  await server.close();
});

describe('ws echo', () => {
  it('echoes a message back', async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    const echoed = await new Promise<string>((resolve, reject) => {
      ws.on('open', () => ws.send('hello-shhh'));
      ws.on('message', (data) => resolve(data.toString()));
      ws.on('error', reject);
    });
    expect(echoed).toBe('hello-shhh');
    ws.close();
  });
});

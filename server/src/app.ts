// Creates the HTTP + WebSocket server (exported separately so headless tests can boot it on any port).
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import { RoomManager } from './rooms';

export interface GameServer {
  httpServer: http.Server;
  wss: WebSocketServer;
  rooms: RoomManager;
  close(): Promise<void>;
}

export function createGameServer(): GameServer {
  const app = express();
  app.use(express.json());

  // Serve the built client (production). In dev, Vite serves the client and proxies /ws + /api here.
  const clientDist = path.resolve(__dirname, '../../../../client/dist');
  app.use(express.static(clientDist));

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const rooms = new RoomManager();
  wss.on('connection', (ws) => rooms.handleConnection(ws));

  return {
    httpServer,
    wss,
    rooms,
    close: () =>
      new Promise<void>((resolve) => {
        for (const room of rooms.rooms.values()) room.stop();
        for (const client of wss.clients) client.terminate();
        wss.close();
        httpServer.close(() => resolve());
      }),
  };
}

// Creates the HTTP + WebSocket server (exported separately so headless tests can boot it on any port).
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';

export interface GameServer {
  httpServer: http.Server;
  wss: WebSocketServer;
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

  // Phase 0: pure echo. Later phases replace this with room/game handling.
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      ws.send(data.toString());
    });
  });

  return {
    httpServer,
    wss,
    close: () =>
      new Promise<void>((resolve) => {
        wss.close();
        httpServer.close(() => resolve());
      }),
  };
}

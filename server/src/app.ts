// Creates the HTTP + WebSocket server (exported separately so headless tests can boot it on any port).
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import { RoomManager } from './rooms';
import { listSessions, sessionFilePath, appendSurvey } from './telemetry';
import type { Request, Response, NextFunction } from 'express';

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

  // Log retrieval. If ADMIN_TOKEN is set, reads require the x-admin-token header;
  // otherwise open — acceptable for this prototype only (no real user data beyond volume scalars).
  const adminGuard = (req: Request, res: Response, next: NextFunction) => {
    const token = process.env.ADMIN_TOKEN;
    if (token && req.header('x-admin-token') !== token) {
      res.status(401).json({ error: 'x-admin-token required' });
      return;
    }
    next();
  };

  app.get('/api/sessions', adminGuard, (_req, res) => {
    res.json(listSessions());
  });

  app.get('/api/sessions/:id', adminGuard, (req, res) => {
    const file = sessionFilePath(req.params.id);
    if (!file) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.download(file);
  });

  // Post-run survey (per player): clip-worthy moment (free text) + fun 1..5.
  app.post('/api/survey', (req, res) => {
    const { sessionId, playerId, clipMoment, fun } = req.body ?? {};
    if (typeof sessionId !== 'string' || typeof fun !== 'number' || fun < 1 || fun > 5) {
      res.status(400).json({ error: 'sessionId + fun(1..5) required' });
      return;
    }
    const ok = appendSurvey(sessionId, {
      playerId: String(playerId ?? ''),
      clipMoment: String(clipMoment ?? '').slice(0, 2000),
      fun,
      at: new Date().toISOString(),
    });
    if (!ok) {
      res.status(404).json({ error: 'unknown session' });
      return;
    }
    res.json({ ok: true });
  });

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

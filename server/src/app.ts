// Creates the HTTP + WebSocket server (exported separately so headless tests can boot it on any port).
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { WebSocketServer } from 'ws';
import { RoomManager, maxRooms, reconnectGraceMs, roomIdleSweepMs, roomIdleTtlMs } from './rooms';
import { listSessions, sessionFilePath, appendSurvey, telemetryStatus } from './telemetry';
import type { Request, Response, NextFunction } from 'express';

export interface GameServer {
  httpServer: http.Server;
  wss: WebSocketServer;
  rooms: RoomManager;
  close(): Promise<void>;
}

function buildInfo() {
  return {
    version: process.env.SHHH_VERSION ?? process.env.npm_package_version ?? '0.1.0',
    buildId: process.env.SHHH_BUILD_ID ?? null,
    node: process.version,
    platform: process.platform,
    pid: process.pid,
  };
}

function clientAssetInfo(clientDist: string) {
  const indexPath = path.join(clientDist, 'index.html');
  const pruneReportPath = path.join(clientDist, 'asset-prune-report.json');
  const distExists = fs.existsSync(clientDist);
  const indexExists = fs.existsSync(indexPath);
  const indexStat = indexExists ? fs.statSync(indexPath) : null;
  const assetsDir = path.join(clientDist, 'assets');
  const assetFiles = distExists && fs.existsSync(assetsDir) ? listFiles(assetsDir) : [];
  const pruneReport = readPruneReport(pruneReportPath);
  return {
    distExists,
    indexExists,
    distName: path.basename(clientDist),
    indexBytes: indexStat?.size ?? 0,
    indexMtime: indexStat?.mtime.toISOString() ?? null,
    assetFiles: assetFiles.length,
    assetBytes: assetFiles.reduce((sum, file) => sum + fs.statSync(file).size, 0),
    pruned: pruneReport !== null,
    prune: pruneReport,
  };
}

function readPruneReport(file: string) {
  if (!fs.existsSync(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      generatedAt?: unknown;
      before?: { count?: unknown; bytes?: unknown };
      after?: { count?: unknown; bytes?: unknown };
      removedFiles?: unknown;
      removedBytes?: unknown;
    };
    return {
      generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : null,
      beforeFiles: Number(raw.before?.count ?? 0),
      beforeBytes: Number(raw.before?.bytes ?? 0),
      afterFiles: Number(raw.after?.count ?? 0),
      afterBytes: Number(raw.after?.bytes ?? 0),
      removedFiles: Number(raw.removedFiles ?? 0),
      removedBytes: Number(raw.removedBytes ?? 0),
    };
  } catch {
    return null;
  }
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const st = fs.statSync(file);
    if (st.isDirectory()) out.push(...listFiles(file));
    else out.push(file);
  }
  return out;
}

export function createGameServer(): GameServer {
  const app = express();
  app.use(express.json());

  // Serve the built client (production). In dev, Vite serves the client and proxies /ws + /api here.
  const clientDist = process.env.CLIENT_DIST
    ? path.resolve(process.env.CLIENT_DIST)
    : path.resolve(process.cwd(), 'client/dist');
  app.use(
    express.static(clientDist, {
      setHeaders(res, filePath) {
        const rel = path.relative(clientDist, filePath).replaceAll(path.sep, '/');
        if (rel === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (rel.startsWith('assets/') || rel.startsWith('models/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    }),
  );

  app.get('/api/health', (_req, res) => {
    const roomList = [...rooms.rooms.values()].map((room) => room.diagnostics);
    const telemetry = telemetryStatus();
    const roomCapacityUsed = roomList.length / maxRooms();
    const reconnectingPlayers = roomList.reduce((sum, room) => sum + room.reconnectingPlayers, 0);
    const openPlayerSlots = roomList.reduce((sum, room) => sum + room.openSlots, 0);
    const replaceablePlayerSlots = roomList.reduce((sum, room) => sum + room.replaceableSlots, 0);
    const fullRooms = roomList.filter((room) => room.full).length;
    const warnings = [
      roomCapacityUsed >= 0.8 ? 'room-capacity-high' : null,
      reconnectingPlayers > 0 ? 'players-reconnecting' : null,
      telemetry.writable ? null : 'telemetry-unwritable',
      process.env.ADMIN_TOKEN ? null : 'admin-token-disabled',
    ].filter((v): v is string => !!v);
    const byPhase = roomList.reduce(
      (acc, room) => {
        acc[room.phase]++;
        return acc;
      },
      { lobby: 0, running: 0, ended: 0 },
    );
    res.json({
      ok: true,
      rooms: roomList.length,
      maxRooms: maxRooms(),
      roomCapacityUsed,
      players: roomList.reduce((sum, room) => sum + room.connectedPlayers, 0),
      totalPlayers: roomList.reduce((sum, room) => sum + room.totalPlayers, 0),
      connectedPlayers: roomList.reduce((sum, room) => sum + room.connectedPlayers, 0),
      humans: roomList.reduce((sum, room) => sum + room.humans, 0),
      connectedHumans: roomList.reduce((sum, room) => sum + room.connectedHumans, 0),
      bots: roomList.reduce((sum, room) => sum + room.bots, 0),
      reconnectingPlayers,
      openPlayerSlots,
      replaceablePlayerSlots,
      fullRooms,
      maxRoomAgeSec: roomList.reduce((max, room) => Math.max(max, room.ageSec), 0),
      maxRoomIdleSec: roomList.reduce((max, room) => Math.max(max, room.idleSec), 0),
      reconnectGraceMs: reconnectGraceMs(),
      roomIdleTtlMs: roomIdleTtlMs(),
      roomIdleSweepMs: roomIdleSweepMs(),
      adminTokenEnabled: !!process.env.ADMIN_TOKEN,
      telemetry,
      warnings,
      roomsDetail: roomList.map((room) => ({
        phase: room.phase,
        connectedPlayers: room.connectedPlayers,
        totalPlayers: room.totalPlayers,
        maxPlayers: room.maxPlayers,
        reconnectingPlayers: room.reconnectingPlayers,
        openSlots: room.openSlots,
        replaceableSlots: room.replaceableSlots,
        full: room.full,
        ageSec: room.ageSec,
        idleSec: room.idleSec,
      })),
      byPhase,
      build: buildInfo(),
      client: clientAssetInfo(clientDist),
      uptimeSec: Math.round(process.uptime()),
    });
  });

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
        rooms.dispose();
        for (const client of wss.clients) client.terminate();
        wss.close();
        httpServer.close(() => resolve());
      }),
  };
}

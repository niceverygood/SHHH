// JSONL session telemetry: V time series (10Hz), discrete events, arrests, spikes, surveys.
// One file per run under DATA_DIR (default server/data/sessions), retrievable via /api/sessions.
import fs from 'fs';
import path from 'path';

// Read env lazily so tests can point DATA_DIR at a scratch directory.
export function sessionsDir(): string {
  return process.env.DATA_DIR ?? path.resolve(__dirname, '../../../data/sessions');
}

export class SessionLog {
  private stream: fs.WriteStream | null;
  readonly file: string;

  constructor(public readonly id: string) {
    fs.mkdirSync(sessionsDir(), { recursive: true });
    this.file = path.join(sessionsDir(), sanitizeId(id) + '.jsonl');
    this.stream = fs.createWriteStream(this.file, { flags: 'a' });
  }

  write(obj: Record<string, unknown>): void {
    this.stream?.write(JSON.stringify(obj) + '\n');
  }

  close(): void {
    this.stream?.end();
    this.stream = null;
  }
}

export function listSessions(): Array<{ id: string; bytes: number; mtime: string }> {
  if (!fs.existsSync(sessionsDir())) return [];
  return fs
    .readdirSync(sessionsDir())
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => {
      const st = fs.statSync(path.join(sessionsDir(), f));
      return { id: f.replace(/\.jsonl$/, ''), bytes: st.size, mtime: st.mtime.toISOString() };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

export type TelemetryHealthStatus = {
  writable: boolean;
  sessionCount: number;
  latestSession: { bytes: number; mtime: string } | null;
  error: string | null;
};

export function telemetryStatus(): TelemetryHealthStatus {
  try {
    fs.mkdirSync(sessionsDir(), { recursive: true });
    fs.accessSync(sessionsDir(), fs.constants.W_OK);
    const sessions = listSessions();
    const latest = sessions[0];
    return {
      writable: true,
      sessionCount: sessions.length,
      latestSession: latest ? { bytes: latest.bytes, mtime: latest.mtime } : null,
      error: null,
    };
  } catch (e) {
    return {
      writable: false,
      sessionCount: 0,
      latestSession: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export function sessionFilePath(id: string): string | null {
  const file = path.join(sessionsDir(), sanitizeId(id) + '.jsonl');
  return fs.existsSync(file) ? file : null;
}

// Appends a survey line to an existing session file (post-run, stream already closed).
export function appendSurvey(sessionId: string, entry: Record<string, unknown>): boolean {
  const file = sessionFilePath(sessionId);
  if (!file) return false;
  fs.appendFileSync(file, JSON.stringify({ type: 'survey', ...entry }) + '\n');
  return true;
}

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

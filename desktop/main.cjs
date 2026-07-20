// Electron shell for the Steam build: embeds the Node game server in-process for offline solo testing,
// then loads the bundled client from that local server.
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const fs = require('fs');

// Mic-driven game: never gate the AudioContext behind a browser gesture inside the desktop shell.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let gameServer = null;
let mainWindow = null;
let startupFailed = false;

function defaultServer() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'default-server.json'), 'utf8'));
    return process.env.SHHH_SERVER || cfg.server || '';
  } catch {
    return process.env.SHHH_SERVER || '';
  }
}

function userLogPath() {
  return path.join(app.getPath('userData'), 'desktop.log');
}

function writeSmokeStatus(status, detail = '') {
  const target = process.env.SHHH_SMOKE_FILE;
  if (!target) return;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${status}${detail ? `\n${detail}` : ''}\n`, 'utf8');
  } catch {
    // Smoke status is best-effort; desktop.log remains the primary diagnostic file.
  }
}

function logDesktop(message, error) {
  const line = `[${new Date().toISOString()}] ${message}${error ? `\n${error.stack || error.message || String(error)}` : ''}\n`;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.appendFileSync(userLogPath(), line, 'utf8');
  } catch {
    // Keep trying to show a usable window even if logging fails.
  }
  console.log(`[shhh-desktop] ${message}`);
  if (error) console.error(error);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function showStartupError(error) {
  startupFailed = true;
  logDesktop('startup failed', error);
  const msg = error && (error.stack || error.message) ? error.stack || error.message : String(error);
  const html = `<!doctype html>
    <meta charset="utf-8" />
    <title>SHHH startup error</title>
    <style>
      body { margin:0; min-height:100vh; display:grid; place-items:center; background:#101014; color:#f6efe5; font-family:Segoe UI, Malgun Gothic, sans-serif; }
      section { width:min(720px, calc(100vw - 48px)); border:1px solid rgba(255,226,188,.18); border-radius:12px; padding:28px; background:rgba(22,19,22,.92); box-shadow:0 24px 80px rgba(0,0,0,.42); }
      h1 { margin:0 0 10px; font-size:34px; }
      p { color:#b7a89a; line-height:1.6; }
      pre { color:#ffd8d8; white-space:pre-wrap; word-break:break-word; }
      .path { color:#7ab0e0; }
    </style>
    <section>
      <h1>SHHH를 시작하지 못했습니다</h1>
      <p>내장 게임 서버를 시작하는 중 문제가 생겼습니다. 아래 로그를 개발자에게 전달하세요.</p>
      <p class="path">${escapeHtml(userLogPath())}</p>
      <pre>${escapeHtml(msg)}</pre>
    </section>`;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  }
  if (process.env.SHHH_SMOKE === '1') {
    writeSmokeStatus('startup failed', msg);
    app.exit(1);
  }
}

async function finishSmokeProbe() {
  try {
    const result = await mainWindow.webContents.executeJavaScript(
      `(() => fetch('/api/health', { cache: 'no-store' })
        .then((res) => res.ok ? res.json() : Promise.reject(new Error('health ' + res.status)))
        .then((health) => ({
          ok: health && health.ok === true,
          clientReady: document.body && document.body.innerText.length > 20,
          title: document.title,
          warnings: health && health.warnings || [],
          client: health && health.client || null,
        })))()`,
      true,
    );
    if (!result.ok || !result.clientReady || !result.client?.indexExists) {
      throw new Error(`smoke probe failed: ${JSON.stringify(result)}`);
    }
    logDesktop(`smoke load complete ${JSON.stringify(result)}`);
    writeSmokeStatus('smoke load complete', JSON.stringify(result));
    setTimeout(() => app.quit(), 300);
  } catch (error) {
    showStartupError(error);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    autoHideMenuBar: true,
    backgroundColor: '#101014',
    title: 'SHHH',
    webPreferences: {
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    showStartupError(new Error(`renderer failed to load ${url}: ${code} ${description}`));
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (process.env.SHHH_SMOKE === '1' && !startupFailed) {
      void finishSmokeProbe();
    }
  });
}

process.on('uncaughtException', (error) => showStartupError(error));
process.on('unhandledRejection', (reason) => showStartupError(reason instanceof Error ? reason : new Error(String(reason))));

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    const url = wc.getURL();
    const localGame = /^http:\/\/127\.0\.0\.1:\d+\//.test(url);
    cb(localGame && (permission === 'media' || permission === 'clipboard-sanitized-write'));
  });

  // Session telemetry must live in the writable user-data dir, not the install dir.
  process.env.DATA_DIR = path.join(app.getPath('userData'), 'sessions');
  process.env.CLIENT_DIST = path.join(__dirname, 'app', 'client', 'dist');

  createWindow();

  try {
    const { createGameServer } = require(path.join(__dirname, 'app', 'server', 'dist', 'server', 'src', 'app.js'));
    gameServer = createGameServer();
    gameServer.httpServer.once('error', (error) => showStartupError(error));
    gameServer.httpServer.listen(0, '127.0.0.1', () => {
      const addr = gameServer.httpServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      logDesktop(`embedded server on 127.0.0.1:${port}`);
      const srv = defaultServer();
      mainWindow.loadURL(`http://127.0.0.1:${port}/?desktop=1${srv ? `&server=${encodeURIComponent(srv)}` : ''}`);
    });
  } catch (error) {
    showStartupError(error);
  }
});

app.on('window-all-closed', () => {
  try {
    void gameServer?.close();
  } catch {
    // Shutting down anyway.
  }
  app.quit();
});

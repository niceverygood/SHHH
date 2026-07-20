// Store screenshot capture: builds a Steam-ready screenshot set with Chrome DevTools Protocol.
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tmp', 'store-captures');
mkdirSync(outDir, { recursive: true });

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const chrome = chromeCandidates.find((p) => existsSync(p));
if (!chrome) {
  console.error('Chrome executable not found. Set CHROME_PATH to run store capture.');
  process.exit(1);
}

const suppliedBase = process.env.STORE_CAPTURE_BASE_URL ?? process.env.SMOKE_BASE_URL ?? '';
let server = null;

function storeTargets(baseUrl) {
  return [
  {
    name: '01-lobby-invite-ready',
    url: `${baseUrl}/?fakemic=1&create=1&name=StoreHost&map=office`,
    texts: ['대기실', '초대 패킷', '전송 문구 미리보기', '런 시트 복사', '런 브리핑', '첫 20초 작전'],
  },
  {
    name: '02-hud-noise-rings',
    url: `${baseUrl}/?demo=1&map=office&name=StoreHUD&2d=1`,
    waitMs: 5200,
    afterNavigateEval: `
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
    `,
    texts: ['현재 목표', '작전 레이더', '목소리 코치', '첫 플레이 체크'],
  },
  {
    name: '03-miss-shhh-chase',
    url: `${baseUrl}/?fakemic=1&create=1&name=StoreChase&autostart=1&2d=1`,
    waitMs: 7200,
    afterNavigateEval: `
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
    `,
    texts: ['미스 쉿', '목소리 코치'],
  },
  {
    name: '04-golden-globe-coop',
    url: `${baseUrl}/?demo=1&map=warehouse&name=StoreGlobe&2d=1`,
    waitMs: 6000,
    texts: ['현재 목표', '황금 지구본', '반출 진행'],
  },
  {
    name: '05-help-rules',
    url: `${baseUrl}/?demo=1&map=office&name=StoreHelp&2d=1`,
    waitMs: 5200,
    afterWaitEval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', bubbles: true }))",
    texts: ['빠른 도움말', '목소리 = 추진력', '소음', '지구본'],
  },
  {
    name: '06-returned-stamp-arrest',
    url: `${baseUrl}/?fakemic=1&create=1&name=StoreStamp&autostart=1&2d=1`,
    waitMs: 8800,
    afterNavigateEval: `
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
    `,
    texts: ['현재 목표', '목소리 코치'],
  },
  {
    name: '07-result-clip-report',
    url: `${baseUrl}/?summary=1`,
    waitMs: 2200,
    afterWaitEval: `
      document.scrollingElement?.scrollTo(0, 0);
      const style = document.createElement('style');
      style.textContent = '::-webkit-scrollbar{display:none!important} html,body{scrollbar-width:none!important;}';
      document.head.appendChild(style);
    `,
    texts: ['클립 리포트', '실험 판정 근거', '쇼츠 컷 리스트 복사', '업로드 패키지 복사', '빠른 선택', '재시작 준비'],
  },
  ];
}

async function main() {
  const port = suppliedBase ? null : await pickPort(Number(process.env.PORT || 8787));
  const baseUrl = (suppliedBase || `http://localhost:${port}`).replace(/\/$/, '');
  const targets = storeTargets(baseUrl);
  try {
    if (!suppliedBase) {
      server = spawn(process.execPath, ['server/dist/server/src/index.js'], {
        cwd: root,
        env: { ...process.env, PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      server.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`));
      server.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
      await waitForHealth(port);
    }
    removeStaleCaptures(targets);
    const manifest = [];
    for (let i = 0; i < targets.length; i++) {
      manifest.push(await captureTarget(targets[i], 9630 + i));
    }
    const manifestPath = join(outDir, 'manifest.json');
    writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          capturedAt: new Date().toISOString(),
          baseUrl,
          size: '1920x1080',
          files: manifest,
        },
        null,
        2,
      ),
    );
    console.log(`Store captures OK (${outDir})`);
  } finally {
    if (server && !server.killed) server.kill();
  }
}

function removeStaleCaptures(targets) {
  const current = new Set(targets.map((target) => `${target.name}.png`));
  for (const entry of readdirSync(outDir)) {
    if (!entry.endsWith('.png')) continue;
    if (current.has(entry)) continue;
    unlinkSync(join(outDir, entry));
    console.log(`[store-capture] removed stale ${entry}`);
  }
}

async function captureTarget(target, port) {
  const profile = join(outDir, `profile-${target.name}`);
  const shot = join(outDir, `${target.name}.png`);
  await rm(profile, { recursive: true, force: true });
  await rm(shot, { force: true });

  const chromeProc = spawn(
    chrome,
    [
      '--headless=new',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      '--window-size=1920,1080',
      `--remote-debugging-port=${port}`,
      'about:blank',
    ],
    { cwd: root, stdio: 'ignore' },
  );

  const errors = [];
  let cdp = null;
  try {
    const browserWsUrl = await waitForBrowserWs(port);
    cdp = await Cdp.connect(browserWsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    cdp.onMessage((msg) => collectRuntimeErrors(msg, sessionId, errors));

    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    }, sessionId);
    await cdp.send('Page.navigate', { url: target.url }, sessionId);
    if (target.afterNavigateEval) {
      await sleep(1200);
      await cdp.send('Runtime.evaluate', { expression: target.afterNavigateEval, returnByValue: true }, sessionId);
    }
    await sleep(target.waitMs ?? 5000);
    if (target.afterWaitEval) {
      await cdp.send('Runtime.evaluate', { expression: target.afterWaitEval, returnByValue: true }, sessionId);
      await sleep(350);
    }
    for (const text of target.texts ?? []) {
      const expr = `document.body && document.body.innerText.includes(${JSON.stringify(text)})`;
      const result = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId);
      if (!result.result?.value) errors.push(`Missing expected text: ${text}`);
    }
    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    writeFileSync(shot, Buffer.from(screenshot.data, 'base64'));
    const bytes = statSync(shot).size;
    if (bytes < 90_000) errors.push(`Screenshot is suspiciously small: ${bytes} bytes`);
    if (errors.length) {
      console.error(`Store capture failed for ${target.name}:`);
      for (const e of errors) console.error(`- ${e}`);
      process.exitCode = 1;
    } else {
      console.log(`${target.name}: ${bytes} bytes`);
    }
    return { name: target.name, file: shot, url: target.url, bytes };
  } finally {
    try {
      await cdp?.send('Browser.close');
    } catch {
      // process cleanup below is the fallback
    }
    chromeProc.kill();
    await sleep(150);
  }
}

function collectRuntimeErrors(msg, sessionId, errors) {
  if (msg.sessionId !== sessionId) return;
  if (msg.method === 'Runtime.exceptionThrown') {
    const text = msg.params?.exceptionDetails?.text ?? 'Runtime exception';
    const desc = msg.params?.exceptionDetails?.exception?.description ?? '';
    errors.push(`${text}${desc ? `: ${desc}` : ''}`);
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
    const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (!text.includes('WebSocket')) errors.push(`console.error: ${text}`);
  }
  if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
    const entry = msg.params.entry;
    const text = entry.text ?? '';
    const url = entry.url ?? '';
    if (url.endsWith('/favicon.ico')) return;
    if (!text.includes('WebSocket')) errors.push(`log.error: ${text}${url ? ` (${url})` : ''}`);
  }
}

async function waitForHealth(port) {
  const url = `http://localhost:${port}/api/health`;
  const started = Date.now();
  while (Date.now() - started < 10_000) {
    if (server?.exitCode !== null) throw new Error(`Server exited before health check: ${server.exitCode}`);
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.ok) return;
      }
    } catch {
      // Server is still booting.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function pickPort(start) {
  for (let p = start; p < start + 20; p++) {
    if (await canListen(p)) return p;
  }
  throw new Error(`No free port from ${start} to ${start + 19}`);
}

function canListen(port) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port);
  });
}

async function waitForBrowserWs(port) {
  const url = `http://127.0.0.1:${port}/json/version`;
  const started = Date.now();
  while (Date.now() - started < 8000) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        if (json.webSocketDebuggerUrl) return json.webSocketDebuggerUrl;
      }
    } catch {
      // Chrome is still starting.
    }
    await sleep(100);
  }
  throw new Error(`Chrome DevTools did not start on port ${port}`);
}

class Cdp {
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const cdp = new Cdp(ws);
      ws.once('open', () => resolve(cdp));
      ws.once('error', reject);
    });
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    ws.on('message', (buf) => {
      const msg = JSON.parse(String(buf));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result ?? {});
      }
      for (const listener of this.listeners) listener(msg);
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  onMessage(fn) {
    this.listeners.push(fn);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

await main();

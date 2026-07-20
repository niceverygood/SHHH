// Launches the Electron shell in smoke mode and fails if the bundled client does not load.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const electron = require('electron');
const logPath = path.join(__dirname, 'electron-smoke.log');
const env = { ...process.env, SHHH_SMOKE: '1' };
const child = spawn(electron, ['.'], { cwd: __dirname, env, windowsHide: true });
const chunks = [];
let done = false;

const finish = (code, reason) => {
  if (done) return;
  done = true;
  clearTimeout(timer);
  const text = chunks.join('');
  fs.writeFileSync(logPath, text, 'utf8');
  if (code !== 0) {
    console.error(`[desktop-smoke] failed${reason ? `: ${reason}` : ''}`);
    if (text) console.error(text);
    process.exit(code || 1);
  }
  if (!text.includes('smoke load complete')) {
    console.error('[desktop-smoke] renderer did not report smoke load complete');
    if (text) console.error(text);
    process.exit(1);
  }
  const smokeResult = parseSmokeResult(text);
  const assetError = validateClientAssets(smokeResult);
  if (assetError) {
    console.error(`[desktop-smoke] ${assetError}`);
    if (text) console.error(text);
    process.exit(1);
  }
  console.log(`[desktop-smoke] OK (${logPath})`);
};

function parseSmokeResult(text) {
  const match = text.match(/smoke load complete\s+(\{[^\n]+\})/i);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function validateClientAssets(result) {
  if (!result?.title || /그레이박스|greybox|prototype/i.test(result.title)) return 'release branding is invalid (' + (result?.title || 'missing title') + ')';
  if (!result?.client) return 'smoke result did not include client diagnostics';
  if (result.client.pruned !== true) return 'desktop client is not a pruned release build; run npm run build again';
  const files = Number(result.client.assetFiles ?? NaN);
  const bytes = Number(result.client.assetBytes ?? NaN);
  if (!Number.isFinite(files) || files > 4000) return `desktop client asset count is too high (${files})`;
  if (!Number.isFinite(bytes) || bytes > 70 * 1024 * 1024) {
    return `desktop client assets are too large (${Math.round(bytes / 1024 / 1024)}MB)`;
  }
  return '';
}

const timer = setTimeout(() => {
  child.kill();
  finish(1, 'timeout');
}, 20_000);

child.stdout.on('data', (buf) => chunks.push(buf.toString()));
child.stderr.on('data', (buf) => chunks.push(buf.toString()));
child.on('error', (error) => {
  chunks.push(String(error.stack || error));
  finish(1, 'spawn error');
});
child.on('exit', (code) => finish(code ?? 1));

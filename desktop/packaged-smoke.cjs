// Launches the packaged Windows app in smoke mode and verifies the bundled client loads.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const exePath = path.join(__dirname, 'dist', 'win-unpacked', 'SHHH.exe');
const asarPath = path.join(__dirname, 'dist', 'win-unpacked', 'resources', 'app.asar');
const logPath = path.join(__dirname, 'packaged-smoke.log');
const smokeStatusPath = path.join(__dirname, 'packaged-smoke.status');

if (!fs.existsSync(exePath)) {
  console.error(`[packaged-smoke] missing ${exePath}`);
  console.error('[packaged-smoke] run "npm run desktop:dist" at the repo root first.');
  process.exit(1);
}
if (!fs.existsSync(asarPath)) {
  console.error(`[packaged-smoke] missing ${asarPath}`);
  console.error('[packaged-smoke] packaged build is incomplete; run "npm run desktop:dist" again.');
  process.exit(1);
}

const exeStat = fs.statSync(exePath);
const asarStat = fs.statSync(asarPath);
const signature = readSignature(exePath);
const header = [
  `[packaged-smoke] exe=${exePath}`,
  `[packaged-smoke] exeBytes=${exeStat.size} exeMtime=${exeStat.mtime.toISOString()}`,
  `[packaged-smoke] asarBytes=${asarStat.size} asarMtime=${asarStat.mtime.toISOString()}`,
  `[packaged-smoke] signatureStatus=${signature.statusName} trusted=${signature.trusted ? 'true' : 'false'} subject=${signature.subject || 'none'} thumbprint=${signature.thumbprint || 'none'}`,
  `[packaged-smoke] signature=${signature.raw}`,
  '',
].join('\n');

try {
  fs.rmSync(smokeStatusPath, { force: true });
} catch {
  // A stale smoke status file should not decide this run.
}

const env = { ...process.env, SHHH_SMOKE: '1', SHHH_SMOKE_FILE: smokeStatusPath };
const chunks = [header];
let done = false;
let child = null;
let appPid = 0;

const finish = (code, reason) => {
  if (done) return;
  done = true;
  clearTimeout(timer);
  const text = chunks.join('');
  fs.writeFileSync(logPath, text, 'utf8');
  if (code !== 0) {
    console.error(`[packaged-smoke] failed${reason ? `: ${reason}` : ''}`);
    if (/Application Control policy|blocked this file|AppLocker|WDAC|not trusted|Status":2|Start-Process/i.test(text)) {
      console.error(
        [
          '[packaged-smoke] Windows blocked the packaged executable before the app could start.',
          '[packaged-smoke] On locked-down Windows installs, the packaged app must be signed with a trusted code-signing certificate.',
          '[packaged-smoke] The dev Electron smoke can still be checked with "npm run desktop:smoke"; release builds need trusted signing before packaged smoke can pass.',
        ].join('\n'),
      );
    }
    if (text) console.error(text);
    process.exit(code || 1);
  }
  if (!text.includes('smoke load complete')) {
    console.error('[packaged-smoke] renderer did not report smoke load complete');
    if (text) console.error(text);
    process.exit(1);
  }
  const smokeResult = parseSmokeResult(text);
  const assetError = validateClientAssets(smokeResult);
  if (assetError) {
    console.error(`[packaged-smoke] ${assetError}`);
    if (text) console.error(text);
    process.exit(1);
  }
  if (process.env.REQUIRE_TRUSTED_SIGNATURE === '1' && !signature.trusted) {
    console.error('[packaged-smoke] trusted signature required but Authenticode status is not Valid.');
    console.error('[packaged-smoke] Set WINDOWS_CERT_PATH/WINDOWS_CERT_PASSWORD to a trusted code-signing PFX before running this gate.');
    if (text) console.error(text);
    process.exit(1);
  }
  console.log(`[packaged-smoke] OK (${logPath})`);
  console.log(`[packaged-smoke] exe ${Math.round(exeStat.size / 1024 / 1024)}MB, app.asar ${Math.round(asarStat.size / 1024 / 1024)}MB`);
  console.log(`[packaged-smoke] signature ${signature.statusName} trusted=${signature.trusted ? 'true' : 'false'}`);
  if (!signature.trusted) {
    console.log('[packaged-smoke] warning: production release should be signed with a trusted code-signing certificate.');
  }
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
  if (result.client.pruned !== true) return 'packaged client is not a pruned release build; run npm run desktop:dist again';
  const files = Number(result.client.assetFiles ?? NaN);
  const bytes = Number(result.client.assetBytes ?? NaN);
  if (!Number.isFinite(files) || files > 4000) return `packaged client asset count is too high (${files})`;
  if (!Number.isFinite(bytes) || bytes > 70 * 1024 * 1024) {
    return `packaged client assets are too large (${Math.round(bytes / 1024 / 1024)}MB)`;
  }
  return '';
}

const timer = setTimeout(() => {
  child?.kill();
  if (appPid) {
    spawn('powershell.exe', ['-NoProfile', '-Command', `Stop-Process -Id ${appPid} -Force -ErrorAction SilentlyContinue`], { windowsHide: true });
  }
  finish(1, 'timeout');
}, 35_000);

function pollSmokeStatus() {
  if (done) return;
  try {
    const status = fs.readFileSync(smokeStatusPath, 'utf8');
    chunks.push(`[packaged-smoke] status=${status.trim()}\n`);
    if (/smoke load complete/i.test(status)) {
      finish(0);
      return;
    }
    finish(1, 'app reported startup failure');
    return;
  } catch {
    setTimeout(pollSmokeStatus, 250);
  }
}

function launch(attempt = 1) {
  try {
    child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "& { param([string]$exe) $ErrorActionPreference='Stop'; $p = Start-Process -FilePath $exe -PassThru; $p.Id }",
        exePath,
      ],
      { cwd: path.dirname(exePath), env, windowsHide: true },
    );
  } catch (error) {
    if (attempt < 4) {
      chunks.push(`[packaged-smoke] spawn attempt ${attempt} failed: ${error.code || error.message}; retrying\n`);
      setTimeout(() => launch(attempt + 1), attempt * 750);
      return;
    }
    chunks.push(String(error.stack || error));
    finish(1, 'spawn error');
    return;
  }

  child.stdout.on('data', (buf) => {
    const text = buf.toString();
    chunks.push(text);
    const pid = Number(text.trim().split(/\s+/).find((part) => /^\d+$/.test(part)));
    if (pid) appPid = pid;
  });
  child.stderr.on('data', (buf) => chunks.push(buf.toString()));
  child.on('error', (error) => {
    if (attempt < 4 && (error.code === 'UNKNOWN' || error.code === 'EBUSY' || error.code === 'EPERM')) {
      chunks.push(`[packaged-smoke] spawn attempt ${attempt} emitted ${error.code}; retrying\n`);
      setTimeout(() => launch(attempt + 1), attempt * 750);
      return;
    }
    chunks.push(String(error.stack || error));
    finish(1, 'spawn error');
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      finish(code);
      return;
    }
    if (/Start-Process|Application Control policy|blocked this file|AppLocker|WDAC/i.test(chunks.join(''))) {
      finish(1, 'Windows blocked packaged executable');
      return;
    }
    pollSmokeStatus();
  });
}

launch();

function readSignature(file) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      [
        '& {',
        'param([string]$exe)',
        '$s = Get-AuthenticodeSignature -LiteralPath $exe;',
        '$cert = $s.SignerCertificate;',
        '[pscustomobject]@{',
        'Status = [int]$s.Status;',
        'StatusName = [string]$s.Status;',
        'StatusMessage = [string]$s.StatusMessage;',
        'Subject = if ($cert) { [string]$cert.Subject } else { "" };',
        'Thumbprint = if ($cert) { [string]$cert.Thumbprint } else { "" }',
        '} | ConvertTo-Json -Compress',
        '}',
      ].join(' '),
      file,
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  const raw = (result.stdout || result.stderr || 'unavailable').trim();
  try {
    const parsed = JSON.parse(raw);
    return {
      raw,
      statusName: String(parsed.StatusName || 'Unknown'),
      trusted: String(parsed.StatusName || '') === 'Valid',
      subject: String(parsed.Subject || ''),
      thumbprint: String(parsed.Thumbprint || ''),
    };
  } catch {
    return { raw, statusName: 'Unavailable', trusted: false, subject: '', thumbprint: '' };
  }
}

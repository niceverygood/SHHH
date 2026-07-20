// Release readiness audit: checks non-code launch assets that normal tests do not cover.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];

const requiredFiles = [
  'README.md',
  'PLAYTEST.md',
  'STEAM.md',
  'STORE_PAGE.md',
  'PRESS_KIT.md',
  'scripts/capture-store.mjs',
  'scripts/prune-dist-assets.mjs',
  'scripts/release-ready.mjs',
  'scripts/release-preflight.mjs',
  'scripts/release-check.mjs',
  'scripts/browser-smoke.mjs',
];

const requiredStoreCaptureNames = [
  '01-lobby-invite-ready',
  '02-hud-noise-rings',
  '03-miss-shhh-chase',
  '04-golden-globe-coop',
  '05-help-rules',
  '06-returned-stamp-arrest',
  '07-result-clip-report',
];

const requiredRuntimeAssetFiles = [
  'client/dist/assets/cohesive/screens/lobby-background.png',
  'client/dist/assets/cohesive/expanded/characters/players/cyan/idle/player-cyan-e-idle-00.png',
  'client/dist/assets/cohesive/expanded/characters/librarian/patrol/miss-shhh-e-patrol-00.png',
  'client/dist/assets/cohesive/loot/book-01-idle.png',
  'client/dist/assets/cohesive/loot/golden-globe-idle.png',
  'client/dist/assets/cohesive/props/truck-top.png',
  'client/dist/assets/cohesive/map/floors/floor-00.png',
  'client/dist/assets/cohesive/map/walls/wall-00.png',
  'client/dist/assets/cohesive/addon/mapkit/decals/floor-crack/floor-crack-00.png',
  'client/dist/assets/cohesive/addon/mapkit/decals/rubber-stamp-mark/rubber-stamp-mark-00.png',
];

const storeCaptureFreshnessInputs = [
  'client/index.html',
  'client/public',
  'client/src',
  'shared',
  'scripts/capture-store.mjs',
  'scripts/prune-dist-assets.mjs',
];

const requiredText = {
  'client/index.html': ['목소리 협동 잠입 코미디', 'meta name="description"', 'meta name="theme-color"'],
  'README.md': ['release:ready', 'release:check', 'store:capture', 'PRESS_KIT.md', 'STORE_PAGE.md', '업로드 패키지 복사', '2D 안전 모드'],
  'PLAYTEST.md': ['헤드폰 필수', 'Go:', 'Pivot:', 'Kill:', '진단 복사', '업로드 패키지 복사'],
  'STEAM.md': ['release:ready', 'desktop:release', 'REQUIRE_TRUSTED_SIGNATURE', 'STORE_PAGE.md', 'PRESS_KIT.md', 'Steamworks', '2D 안전 모드', 'prune-dist-assets'],
  'STORE_PAGE.md': ['Voice-powered', 'Raw voice', 'npm run store:capture', 'Screenshot Shot List', 'Trailer Structure', 'upload-ready'],
  'PRESS_KIT.md': ['Quick Pitch', 'Privacy Line', '30-Second Host Briefing', 'Recommended Capture Flow', 'upload-ready'],
  'package.json': ['"release:preflight"', '"release:check"', '"release:ready"', '"store:capture"', '"desktop:release"', 'prune-dist-assets', 'release-ready.mjs'],
  'scripts/release-ready.mjs': ['release:preflight', 'REQUIRE_TRUSTED_SIGNATURE', 'desktop:release', 'release:check', 'store:capture', 'release:audit'],
  'scripts/release-preflight.mjs': ['default-server.json', 'WINDOWS_CERT_PATH', 'WINDOWS_CERT_THUMBPRINT', 'ADMIN_TOKEN', '/api/health'],
  'scripts/prune-dist-assets.mjs': ['keptRuntimePrefixes', 'asset-prune-report.json', 'removedFiles'],
  'desktop/copy-app.cjs': ['build-manifest.json', 'sha256', 'manifest mismatch'],
  'desktop/smoke.cjs': ['release branding is invalid', 'validateClientAssets', 'pruned release build', 'asset count is too high'],
  'desktop/packaged-smoke.cjs': ['release branding is invalid', 'REQUIRE_TRUSTED_SIGNATURE', 'signatureStatus', 'trusted signature required', 'validateClientAssets', 'pruned release build'],
};

for (const rel of requiredFiles) {
  if (!fs.existsSync(path.join(root, rel))) failures.push(`Missing required file: ${rel}`);
}

for (const [rel, needles] of Object.entries(requiredText)) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) {
    failures.push(`Missing text target: ${rel}`);
    continue;
  }
  const text = fs.readFileSync(file, 'utf8');
  for (const needle of needles) {
    if (!text.includes(needle)) failures.push(`${rel}: missing "${needle}"`);
  }
}

for (const rel of requiredRuntimeAssetFiles) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) failures.push(`Missing runtime asset after dist prune: ${rel}`);
}

const manifestPath = path.join(root, 'tmp', 'store-captures', 'manifest.json');
if (fs.existsSync(manifestPath)) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const capturedAt = Date.parse(String(manifest.capturedAt ?? ''));
    if (!Number.isFinite(capturedAt)) {
      failures.push('store capture manifest: capturedAt is missing or invalid');
    } else {
      const newestInput = newestMtime(storeCaptureFreshnessInputs);
      if (newestInput && capturedAt < newestInput.mtimeMs) {
        failures.push(
          `store capture manifest is stale: captured ${new Date(capturedAt).toISOString()}, but ${newestInput.rel} changed at ${new Date(newestInput.mtimeMs).toISOString()}. Run npm run store:capture.`,
        );
      }
    }
    if (manifest.size !== '1920x1080') failures.push('store capture manifest: expected size 1920x1080');
    if (!Array.isArray(manifest.files) || manifest.files.length < 7) {
      failures.push('store capture manifest: expected at least 7 files');
    } else {
      const captureNames = new Set(manifest.files.map((item) => item.name));
      for (const name of requiredStoreCaptureNames) {
        if (!captureNames.has(name)) failures.push(`store capture manifest: missing required shot ${name}`);
      }
      for (const item of manifest.files) {
        if (!item.file || !fs.existsSync(item.file)) failures.push(`store capture missing file: ${item.name ?? item.file}`);
        if (!Number.isFinite(item.bytes) || item.bytes < 90_000) failures.push(`store capture too small: ${item.name ?? item.file}`);
      }
    }
  } catch (error) {
    failures.push(`store capture manifest unreadable: ${String(error)}`);
  }
} else {
  failures.push('store capture manifest missing: run npm run store:capture before release:audit');
}

const pruneReportPath = path.join(root, 'client', 'dist', 'asset-prune-report.json');
if (fs.existsSync(pruneReportPath)) {
  try {
    const report = JSON.parse(fs.readFileSync(pruneReportPath, 'utf8'));
    const afterBytes = Number(report.after?.bytes ?? NaN);
    const removedFiles = Number(report.removedFiles ?? NaN);
    if (!Number.isFinite(afterBytes)) failures.push('asset prune report: after.bytes is missing or invalid');
    if (!Number.isFinite(removedFiles) || removedFiles <= 0) failures.push('asset prune report: expected removedFiles > 0');
    if (afterBytes > 70 * 1024 * 1024) {
      failures.push(`asset prune report: dist assets are too large (${Math.round(afterBytes / 1024 / 1024)}MB > 70MB)`);
    }
  } catch (error) {
    failures.push(`asset prune report unreadable: ${String(error)}`);
  }
} else {
  failures.push('asset prune report missing: run npm run build before release:audit');
}

if (failures.length > 0) {
  console.error('Release audit failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('Release audit OK');

function newestMtime(relPaths) {
  let newest = null;
  for (const rel of relPaths) {
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) continue;
    for (const item of walk(full, rel)) {
      if (!newest || item.mtimeMs > newest.mtimeMs) newest = item;
    }
  }
  return newest;
}

function* walk(full, rel) {
  const st = fs.statSync(full);
  if (st.isDirectory()) {
    for (const child of fs.readdirSync(full)) {
      if (child === 'dist' || child === 'node_modules') continue;
      yield* walk(path.join(full, child), path.join(rel, child));
    }
    return;
  }
  yield { rel: rel.replaceAll(path.sep, '/'), mtimeMs: st.mtimeMs };
}

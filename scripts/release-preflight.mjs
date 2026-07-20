// Commercial release preflight: verifies a public multiplayer server and trusted signing inputs before expensive gates.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const failures = [];
const serverConfigPath = path.join(root, 'desktop', 'default-server.json');
let serverInput = '';

if (!serverInput) {
  try {
    const config = JSON.parse(fs.readFileSync(serverConfigPath, 'utf8'));
    serverInput = String(config.server ?? '').trim();
  } catch (error) {
    failures.push(`desktop/default-server.json is missing or invalid: ${String(error)}`);
  }
}

let healthUrl = null;
if (!serverInput) {
  failures.push('public multiplayer server is not configured: set desktop/default-server.json "server" and rebuild');
} else {
  try {
    healthUrl = releaseHealthUrl(serverInput);
    const hostname = healthUrl.hostname.toLowerCase();
    if (healthUrl.protocol !== 'https:') {
      failures.push(`public multiplayer server must use HTTPS/WSS: ${serverInput}`);
    }
    if (isLocalHostname(hostname)) {
      failures.push(`public multiplayer server cannot be a local/private address: ${hostname}`);
    }
  } catch (error) {
    failures.push(`public multiplayer server address is invalid: ${serverInput} (${String(error)})`);
  }
}

const certPath = String(process.env.WINDOWS_CERT_PATH ?? '').trim();
const certPassword = String(process.env.WINDOWS_CERT_PASSWORD ?? '');
const thumbprint = String(process.env.WINDOWS_CERT_THUMBPRINT ?? '').trim();
if (!certPath && !thumbprint) {
  failures.push('trusted Windows signing input is not configured: set WINDOWS_CERT_PATH or WINDOWS_CERT_THUMBPRINT');
}
if (certPath) {
  const resolvedCertPath = path.resolve(certPath);
  if (!fs.existsSync(resolvedCertPath)) failures.push(`WINDOWS_CERT_PATH does not exist: ${resolvedCertPath}`);
  if (!certPassword) failures.push('WINDOWS_CERT_PASSWORD is required when WINDOWS_CERT_PATH is used');
}

if (failures.length === 0 && healthUrl) {
  try {
    const response = await fetch(healthUrl, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
      failures.push(`public server health check returned HTTP ${response.status}: ${healthUrl}`);
    } else {
      const health = await response.json();
      if (health?.ok !== true) failures.push(`public server health payload is not healthy: ${healthUrl}`);
      if (health?.adminTokenEnabled !== true) {
        failures.push('public server ADMIN_TOKEN is disabled; session logs would be publicly downloadable');
      }
      if (health?.client?.indexExists !== true) failures.push('public server is not serving the built client');
      const capacity = Number(health?.roomCapacityUsed ?? 0);
      if (Number.isFinite(capacity) && capacity >= 0.9) failures.push(`public server room capacity is already ${Math.round(capacity * 100)}%`);
    }
  } catch (error) {
    failures.push(`public server health check failed: ${healthUrl} (${String(error)})`);
  }
}

if (failures.length > 0) {
  console.error('Commercial release preflight failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Commercial release preflight OK (${healthUrl.origin})`);

function releaseHealthUrl(input) {
  let value = input.trim();
  if (/^wss:/i.test(value)) value = value.replace(/^wss:/i, 'https:');
  else if (/^ws:/i.test(value)) value = value.replace(/^ws:/i, 'http:');
  else if (!/^https?:/i.test(value)) value = `https://${value}`;
  const url = new URL(value);
  url.pathname = '/api/health';
  url.search = '';
  url.hash = '';
  return url;
}

function isLocalHostname(hostname) {
  if (hostname === 'localhost' || hostname === '0.0.0.0' || hostname === '::1' || hostname.endsWith('.local')) return true;
  if (/^127\./.test(hostname) || /^10\./.test(hostname) || /^192\.168\./.test(hostname)) return true;
  const match = hostname.match(/^172\.(\d{1,2})\./);
  return !!match && Number(match[1]) >= 16 && Number(match[1]) <= 31;
}

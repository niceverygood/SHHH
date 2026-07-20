// Builds an isolated local runtime for browser smoke tests so stale dev servers cannot affect results.
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requestedBaseUrl = process.env.SMOKE_BASE_URL?.replace(/\/$/, '');

if (requestedBaseUrl) {
  process.exitCode = await runBrowserSmoke(requestedBaseUrl);
} else {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server/dist/server/src/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const serverOutput = [];
  server.stdout.on('data', (chunk) => serverOutput.push(chunk.toString()));
  server.stderr.on('data', (chunk) => serverOutput.push(chunk.toString()));

  try {
    await waitForHealth(baseUrl, server, serverOutput);
    process.exitCode = await runBrowserSmoke(baseUrl);
  } finally {
    await stopProcess(server);
  }
}

function runBrowserSmoke(baseUrl) {
  return new Promise((resolveCode, reject) => {
    const child = spawn(process.execPath, ['scripts/browser-smoke.mjs'], {
      cwd: root,
      env: { ...process.env, SMOKE_BASE_URL: baseUrl },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) reject(new Error(`Browser smoke terminated by ${signal}`));
      else resolveCode(code ?? 1);
    });
  });
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        probe.close();
        reject(new Error('Could not reserve a browser smoke port'));
        return;
      }
      const port = address.port;
      probe.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

async function waitForHealth(baseUrl, server, output) {
  const started = Date.now();
  while (Date.now() - started < 10_000) {
    if (server.exitCode !== null) {
      throw new Error(`Smoke server exited early (${server.exitCode})\n${output.join('')}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // The isolated server is still starting.
    }
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
  }
  throw new Error(`Smoke server did not become healthy\n${output.join('')}`);
}

function stopProcess(child) {
  return new Promise((resolveStop) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolveStop();
      return;
    }
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolveStop();
    }, 2_000);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolveStop();
    });
    child.kill();
  });
}

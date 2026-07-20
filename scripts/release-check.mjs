// Release gate runner: verify first, then smoke a fresh single-process server.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const nodeBin = process.execPath;
const port = await pickPort(Number(process.env.PORT || 8787));
let server = null;

try {
  await run(npmBin, ['run', 'verify']);
  server = spawn(nodeBin, ['server/dist/server/src/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`));
  server.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  await waitForHealth(port);
  await run(npmBin, ['run', 'smoke:browser'], {
    ...process.env,
    SMOKE_BASE_URL: `http://localhost:${port}`,
  });
  console.log(`Release check OK on http://localhost:${port}`);
} finally {
  if (server && !server.killed) server.kill();
}

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const useCmd = process.platform === 'win32' && command.endsWith('.cmd');
    const child = spawn(useCmd ? 'cmd.exe' : command, useCmd ? ['/d', '/s', '/c', [command, ...args].join(' ')] : args, {
      cwd: process.cwd(),
      env,
      stdio: 'inherit',
      shell: false,
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed with exit code ${code}`));
    });
  });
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

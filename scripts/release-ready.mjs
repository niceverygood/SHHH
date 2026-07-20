// Final commercial release gate: external prerequisites, web checks, launch audit, and trusted desktop smoke.
import { spawn } from 'node:child_process';
import process from 'node:process';

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const steps = [
  { label: 'release:preflight', command: npmBin, args: ['run', 'release:preflight'] },
  { label: 'release:check', command: npmBin, args: ['run', 'release:check'] },
  { label: 'store:capture', command: npmBin, args: ['run', 'store:capture'] },
  { label: 'release:audit', command: npmBin, args: ['run', 'release:audit'] },
  {
    label: 'desktop:release (trusted signature required)',
    command: npmBin,
    args: ['run', 'desktop:release'],
    env: { REQUIRE_TRUSTED_SIGNATURE: '1' },
  },
];

for (const step of steps) {
  console.log(`[release-ready] ${step.label}`);
  const code = await run(step.command, step.args, step.env);
  if (code !== 0) {
    console.error(`[release-ready] failed at ${step.label} (exit ${code})`);
    process.exit(code);
  }
}

console.log('[release-ready] OK');

function run(command, args, extraEnv = {}) {
  return new Promise((resolve) => {
    const useCmd = process.platform === 'win32' && command.endsWith('.cmd');
    const executable = useCmd ? 'cmd.exe' : command;
    const executableArgs = useCmd ? ['/d', '/s', '/c', [command, ...args].join(' ')] : args;
    const child = spawn(executable, executableArgs, {
      stdio: 'inherit',
      shell: false,
      env: { ...process.env, ...extraEnv },
    });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

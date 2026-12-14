import { spawn } from 'node:child_process';

const target = process.argv[2] || process.env.E2E_BASE_URL || 'http://127.0.0.1:8080';
const npmCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const child = spawn(npmCommand, ['playwright', 'test', 'e2e/performance-smoke.spec.ts'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    E2E_BASE_URL: target,
  },
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

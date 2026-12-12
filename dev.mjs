import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const browser = process.argv.includes('--browser');
const lan = browser && process.argv.includes('--lan');
const frontendHost = lan ? process.env.MATCH_DEV_LAN_HOST || '0.0.0.0' : '127.0.0.1';
const frontendPort = process.env.MATCH_DEV_CLIENT_PORT || '5173';
const workerPort = process.env.MATCH_DEV_WORKER_PORT || '8787';
const services = [
  {
    name: 'Frontend',
    directory: 'client',
    args: browser
      ? ['--mode', 'browser', '--host', frontendHost, '--port', frontendPort]
      : ['--port', frontendPort, '--strictPort'],
  },
  { name: 'Backend', directory: 'server', args: browser
    ? ['--ip', '127.0.0.1', '--port', workerPort, '--local', '--var', 'LOCAL_MATCHES:true']
    : ['--port', workerPort] },
];
for (const { name, directory, args } of services) {
  const npmArgs = ['run', 'dev', '--', ...args];
  const child = spawn(
    windows ? process.env.ComSpec || 'cmd.exe' : 'npm',
    windows ? ['/d', '/c', 'npm.cmd', ...npmArgs] : npmArgs,
    {
      cwd: fileURLToPath(new URL(`./${directory}/`, import.meta.url)),
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
  child.on('error', (error) => {
    console.error(`${name} could not start. ${error.message}`);
    process.exitCode = 1;
  });

  child.on('exit', (code, signal) => {
    if (code === 0) return;
    console.error(`${name} stopped (${signal ?? `exit code ${code}`}).`);
    process.exitCode = code || 1;
  });
}

import { spawn } from 'node:child_process';
import process from 'node:process';

const isWindows = process.platform === 'win32';

const services = [
  {
    name: 'SERVER',
    color: '\x1b[36m',
    cwd: 'server',
    args: ['--watch', 'src/index.js'],
  },
  {
    name: 'WEB',
    color: '\x1b[35m',
    cwd: 'web',
    args: ['node_modules/vite/bin/vite.js'],
  },
];

const reset = '\x1b[0m';
const children = [];
let shuttingDown = false;

function prefixStream(stream, label, color, output) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      output.write(`${color}[${label}]${reset} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer) {
      output.write(`${color}[${label}]${reset} ${buffer}\n`);
    }
  });
}

function killChild(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (isWindows) {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    killChild(child);
  }
  setTimeout(() => process.exit(exitCode), 300).unref();
}

for (const svc of services) {
  const child = spawn(process.execPath, svc.args, {
    cwd: svc.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '1' },
  });

  children.push(child);
  prefixStream(child.stdout, svc.name, svc.color, process.stdout);
  prefixStream(child.stderr, svc.name, svc.color, process.stderr);

  child.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`${svc.color}[${svc.name}]${reset} exited with code ${code}`);
      shutdown(code);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(
  '\x1b[32m[TASKFLOW]\x1b[0m Đang khởi chạy Backend (http://localhost:4000) và Web (http://localhost:5173)... Nhấn Ctrl+C để dừng cả hai.\n'
);

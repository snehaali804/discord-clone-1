'use strict';
const fs = require('fs');
const { spawn } = require('child_process');

function getArg(name) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '';
}

const exe = getArg('exe');
const cwd = getArg('cwd') || process.cwd();
const outPath = getArg('out');
const errPath = getArg('err');
const argsB64 = getArg('args-b64');
const argsJson = getArg('args-json') || '[]';

if (!exe) {
  console.error('Missing --exe');
  process.exit(2);
}

const args = argsB64
  ? JSON.parse(Buffer.from(argsB64, 'base64').toString('utf8'))
  : JSON.parse(argsJson);
const outFd = outPath ? fs.openSync(outPath, 'a') : 'ignore';
const errFd = errPath ? fs.openSync(errPath, 'a') : 'ignore';

const child = spawn(exe, args, {
  cwd,
  env: process.env,
  detached: true,
  windowsHide: true,
  stdio: ['ignore', outFd, errFd],
});

child.unref();
process.stdout.write(JSON.stringify({ pid: child.pid }) + '\n');
process.exit(0);

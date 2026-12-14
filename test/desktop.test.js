'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { hostModules } = require('../studio-build');

const root = path.join(__dirname, '..');

test('the Windows download includes a native x64 GUI launcher and its source', () => {
  const exe = fs.readFileSync(path.join(root, 'SCPH-ROT.exe'));
  const pe = exe.readUInt32LE(0x3c);
  assert.equal(exe.readUInt32LE(pe), 0x4550);
  assert.equal(exe.readUInt16LE(pe + 4), 0x8664);
  assert.equal(exe.readUInt16LE(pe + 24 + 68), 2, 'Windows GUI subsystem');
  for (const file of ['Desktop.cs', 'build-desktop.ps1', 'desktop-host.js']) {
    assert.ok(fs.statSync(path.join(root, 'scripts', file)).isFile());
  }
});

test('desktop startup refuses a busy port and only the owning window controls shutdown', { timeout: 20000 }, async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'SCPH desktop '));
  const children = [];
  t.after(async () => {
    for (const { child, done } of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await done;
    }
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  for (const file of [...hostModules, 'public/quick-effects.js', 'public/synth-routing.js',
    'public/vram-map.js', 'scripts/launch.js', 'scripts/desktop-host.js']) {
    const dest = path.join(cwd, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, file), dest);
  }

  async function launch(port) {
    const child = spawn(process.execPath, ['scripts/desktop-host.js'], {
      cwd, windowsHide: true,
      env: { ...process.env, PORT: port, STREAM_PORT: '0', PCSX_HOST: '127.0.0.1', PCSX_PORT: '0' },
    });
    const done = once(child, 'close');
    children.push({ child, done });
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    const output = createInterface({ input: child.stdout });
    for await (const line of output) {
      if (line.startsWith('SCPH_')) return { child, done, line };
    }
    assert.fail('Desktop host quit without a startup result. ' + errors);
  }

  const first = await launch('0');
  assert.match(first.line, /^SCPH_READY [1-9]\d*$/);
  const port = first.line.split(' ')[1];
  const second = await launch(port);
  assert.ok(second.line.startsWith('SCPH_ERROR Port ' + port + ' is busy.'), second.line);
  assert.deepEqual(await second.done, [1, null]);
  const response = await fetch('http://127.0.0.1:' + port + '/api/status');
  assert.equal((await response.json()).ok, true);
  first.child.stdin.end();
  assert.deepEqual(await first.done, [0, null]);
});

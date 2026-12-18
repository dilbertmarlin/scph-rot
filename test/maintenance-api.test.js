'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { hostModules } = require('../studio-build');
const { MAX_BACKUP_BYTES } = require('../backup');

const root = path.join(__dirname, '..');
const guide = fs.readFileSync(path.join(root, 'Guide.html'), 'utf8');
const media = new Set([...guide.matchAll(/ (?:src|poster)="([^"]+)"/g)].map(match => match[1]));

async function studio(t, bridge) {
  // Never test maintenance operations against an installed studio or emulator.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'scph-maintenance-'));
  let child, done;
  const pcsx = http.createServer(bridge || ((req, res) => {
    res.writeHead(pcsx.online && req.url === '/api/v1/execution-flow' ? 200 : 503);
    res.end('{}');
  }));
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    await done;
    pcsx.close();
    pcsx.closeAllConnections?.();
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  for (const file of [...hostModules, 'public/quick-effects.js', 'public/vram-map.js', 'public/synth-routing.js',
    'Guide.html', 'docs/guide.css', 'docs/Home.md']) {
    const dest = path.join(cwd, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, file), dest);
  }
  pcsx.listen(0, '127.0.0.1');
  await once(pcsx, 'listening');
  child = spawn(process.execPath, ['-e', [
    "process.once('disconnect', () => process.exit(0))",
    "const {server, tcpServer} = require('./server')",
    "server.once('listening', () => process.send([server.address().port, tcpServer.address().port]))",
  ].join(';')], {
    cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, PORT: '0', STREAM_PORT: '0', PCSX_HOST: '127.0.0.1', PCSX_PORT: String(pcsx.address().port),
      APPDATA: cwd, HOME: cwd, USERPROFILE: cwd, PCSX_REDUX_STATES: path.join(cwd, 'pcsx-redux'), PSX_BIOS: '' },
  });
  done = once(child, 'close');
  const [[port, streamPort]] = await Promise.race([once(child, 'message'), done.then(() => assert.fail('Studio exited during startup'))]);
  const origin = 'http://127.0.0.1:' + port;
  const headers = { origin, 'x-scph-rot': 'backup' };
  function request(url, body, extra = {}) {
    const method = body === undefined ? 'GET' : 'POST';
    const data = Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const options = { method, agent: false, headers: { ...extra } };
    if (data && !extra['content-length']) options.headers['content-length'] = Buffer.byteLength(data);
    return new Promise((resolve, reject) => {
      const req = http.request(origin + url, options, res => {
        const chunks = [];
        res.on('error', reject);
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body) });
        });
      });
      req.on('error', reject);
      req.end(data);
    });
  }
  return { cwd, pcsx, request, port, streamPort, headers };
}

test('Chaos refuses a first roll without a checkpoint and preserves a prior anchor on save failure',
  { timeout: 15000 }, async t => {
    let anchor = false, gpuEdits = 0;
    const { request } = await studio(t, (req, res) => {
      if (req.url.startsWith('/api/v1/state/save')) res.writeHead(503);
      if (req.url.startsWith('/api/v1/lua/anchor_save')) return res.end(JSON.stringify({ ok: anchor }));
      if (req.url.startsWith('/api/v1/lua/circuit_gpu_add')) gpuEdits++;
      res.end('{"ok":true,"modules":[]}');
    });
    const { sessionId, gameIdentity } = (await request('/api/status')).json();
    const roll = await request('/api/rack/chaos', { mode: 'video', seed: 42, intensity: 40,
      sessionId, gameKey: gameIdentity.gameKey });
    assert.equal(roll.status, 409);
    assert.match(roll.json().error, /checkpoint/);
    assert.equal(gpuEdits, 0);
    assert.equal((await request('/api/status')).json().hasCheckpoint, false);
    anchor = true;
    assert.equal((await request('/api/checkpoint/save', {})).json().ok, true);
    anchor = false;
    assert.equal((await request('/api/checkpoint/save', {})).json().ok, false);
    assert.equal((await request('/api/status')).json().hasCheckpoint, true);
  });

test('reconnected video restores held layers, ignoring stale rack replies and old feedback',
  { timeout: 15000, skip: typeof WebSocket === 'undefined' }, async t => {
    let status, stream, frameNum = 0;
    const { request, port, streamPort } = await studio(t, (req, res) => {
      if (req.url === '/api/v1/lua/circuit_status' && status) return status(res);
      res.end('{"ok":true}');
    });
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws/video');
    ws.binaryType = 'arraybuffer';
    await once(ws, 'open');
    async function connect() {
      const response = new Promise(resolve => { status = resolve; });
      stream = net.connect(streamPort, '127.0.0.1');
      await once(stream, 'connect');
      return response;
    }
    async function frame(fill, processed) {
      const packet = Buffer.alloc(16 + 8 * 4 * 2, fill);
      packet.write('PSXF');
      [8, 4, 0, ++frameNum].forEach((n, i) => packet.writeUInt16LE(n, 4 + 2*i));
      packet.writeUInt32LE(packet.length - 16, 12);
      const reply = once(ws, 'message');
      stream.write(packet);
      assert.equal(Buffer.from((await reply)[0].data).equals(packet), !processed);
    }
    const layer = { id: 1, fx: 'gt2_slip', kind: 'gpu', strength: 95, speed: 20, spread: 100 };
    const resume = async response => {
      response.end(JSON.stringify({ ok: true, modules: [layer] }));
      // Wait behind the reconnect in the serial queue without reading the rack.
      assert.equal((await request('/api/seed', { seed: 12 })).json().ok, true);
    };
    await resume(await connect());
    await frame(0x11, false);
    await frame(0x33, true);
    const stale = await connect();
    const current = connect();
    await frame(0x22, false);
    stale.end(JSON.stringify({ ok: true, modules: [{ ...layer, fx: 'gt2_chrome' }] }));
    const response = await current;
    await frame(0x23, false);
    await resume(response);
    await frame(0x44, false);
    await frame(0x55, true);
    stream.destroy();
    ws.close();
  });

test('maintenance and Help APIs in an isolated studio', { timeout: 20000 }, async t => {
  const { cwd, pcsx, request, port, headers } = await studio(t);
  const download = '/api/backup/export', upload = '/api/backup/restore';

  await t.test('Help serves the guide, stylesheet, images and clips without exposing the project root', async () => {
    const page = await request('/Guide.html');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.equal(page.body.toString(), guide);
    for (const file of media) {
      assert.match(file, /^(?:docs\/(?:screenshots|clips)|public)\/[\w-]+\.(?:png|jpg|gif|mp4)$/);
      const dest = path.join(cwd, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(root, file), dest);
    }
    const types = { '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.mp4': 'video/mp4' };
    for (const file of ['docs/guide.css', ...media]) {
      const result = await request('/' + file);
      assert.equal(result.status, 200, file);
      assert.equal(result.headers['content-type'].split(';')[0], types[path.extname(file)], file);
      assert.deepEqual(result.body, fs.readFileSync(path.join(cwd, file)), file);
    }
    for (const file of ['server.js', 'package.json', 'docs/Home.md', 'docs/screenshots/../../server.js',
      'docs/clips/../Home.md', 'docs/clips/..%2fHome.md']) {
      assert.equal((await request('/' + file)).status, 404, file);
    }
  });

  await t.test('Help supports single byte ranges for MP4 seeking', async () => {
    const dir = path.join(cwd, 'docs/clips');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'seek-test.mp4'), 'abcdefghij');
    fs.writeFileSync(path.join(dir, 'private.txt'), 'private');
    assert.equal((await request('/docs/clips/private.txt')).status, 404);
    const url = '/docs/clips/seek-test.mp4';
    const full = await request(url);
    assert.equal(full.status, 200);
    assert.equal(full.headers['content-type'], 'video/mp4');
    assert.equal(full.headers['accept-ranges'], 'bytes');
    assert.equal(full.headers['content-length'], '10');
    assert.equal(full.body.toString(), 'abcdefghij');
    for (const [range, bounds, text] of [['2-4', '2-4', 'cde'], ['7-', '7-9', 'hij'],
      ['-2', '8-9', 'ij'], ['9-99', '9-9', 'j'], ['-12', '0-9', 'abcdefghij']]) {
      const result = await request(url, undefined, { range: 'bytes=' + range });
      assert.equal(result.status, 206, range);
      assert.equal(result.headers['content-range'], 'bytes ' + bounds + '/10');
      assert.equal(result.headers['content-length'], String(text.length));
      assert.equal(result.body.toString(), text);
    }
    for (const range of ['10-', '6-2', '-0', '-', 'x-7', '0-1,3-4', '0-9007199254740992']) {
      const result = await request(url, undefined, { range: 'bytes=' + range });
      assert.equal(result.status, 416, range);
      assert.equal(result.headers['content-range'], 'bytes */10');
      assert.equal(result.body.length, 0);
    }
  });

  await t.test('backup requires an explicit local request and refuses oversized uploads before reading the body', async () => {
    for (const route of [download, upload]) {
      assert.equal((await request(route, undefined, headers)).status, 403);
      for (const invalid of [{ origin: headers.origin }, { 'x-scph-rot': 'backup' },
        { ...headers, origin: 'http://localhost:' + port },
        { ...headers, host: 'example.org', origin: 'http://example.org' }]) {
        assert.equal((await request(route, {}, invalid)).status, 403);
      }
      const limit = route === download ? 1024 * 1024 : MAX_BACKUP_BYTES;
      const oversized = await request(route, Buffer.alloc(0), { ...headers, 'content-length': limit + 1 });
      assert.equal(oversized.status, 413);
    }
    assert.equal((await request(download, { unrelated: 'true' }, headers)).status, 400);
    assert.equal((await request(upload, Buffer.from('not a backup'), headers)).status, 400);
  });

  await t.test('restore protects a live emulator and refreshes settings and browser preferences when offline', async () => {
    const config = { gamesDir: path.join(cwd, '東京 Games'), bios: 'OPENBIOS' };
    const prefs = { 'scph-rot.2.advanced': 'true', 'scph-rot.2.favorites': '["Wave"]' };
    assert.equal((await request('/api/settings', config)).json().ok, true);
    const archive = await request(download, prefs, { ...headers, host: 'localhost:' + port, origin: 'http://localhost:' + port });
    assert.equal(archive.status, 200);
    assert.equal(archive.headers['content-type'], 'application/octet-stream');
    assert.match(archive.headers['content-disposition'], /^attachment; filename="scph-rot-[\d-]+\.scphrot-backup"$/);
    assert.equal(archive.headers['x-backup-files'], '2');
    assert.equal(archive.headers['x-missing-states'], '0');
    assert.equal(archive.headers['x-missing-thumbnails'], '0');
    const changed = { gamesDir: path.join(cwd, 'Other games'), bios: '' };
    assert.equal((await request('/api/settings', changed)).json().ok, true);
    pcsx.online = true;
    const busy = await request(upload, archive.body, headers);
    assert.equal(busy.status, 409);
    assert.match(busy.json().error, /Close PCSX-Redux/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd, 'config.json'))), changed);
    pcsx.online = false;
    const restored = await request(upload, archive.body, headers);
    assert.equal(restored.status, 200);
    assert.deepEqual(restored.json().preferences, prefs);
    assert.equal(fs.existsSync(path.join(cwd, 'browser.json')), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd, 'config.json'))), config);
    assert.equal((await request('/config.json')).status, 404);
    const status = (await request('/api/status')).json();
    assert.equal(status.gamesDir, config.gamesDir);
    assert.equal(status.launchConfig.bios, config.bios);
  });
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { hostModules } = require('../studio-build');
const { MAX_BACKUP_BYTES } = require('../backup');

const root = path.join(__dirname, '..');
const guide = fs.readFileSync(path.join(root, 'Guide.html'), 'utf8');
const images = new Set([...guide.matchAll(/<img src="([^"]+)"/g)].map(match => match[1]));

async function studio(t) {
  // Never test maintenance operations against an installed studio or emulator.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'scph-maintenance-'));
  let child, done;
  const pcsx = http.createServer((req, res) => {
    res.writeHead(pcsx.online && req.url === '/api/v1/execution-flow' ? 200 : 503);
    res.end('{}');
  });
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    await done;
    pcsx.close();
    pcsx.closeAllConnections?.();
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  for (const file of [...hostModules, 'public/quick-effects.js', 'public/vram-map.js', 'public/synth-routing.js',
    'Guide.html', 'docs/guide.css', 'docs/Home.md', ...images]) {
    const dest = path.join(cwd, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, file), dest);
  }
  pcsx.listen(0, '127.0.0.1');
  await once(pcsx, 'listening');
  child = spawn(process.execPath, ['-e', [
    "process.once('disconnect', () => process.exit(0))",
    "const {server} = require('./server')",
    "server.once('listening', () => process.send(server.address().port))",
  ].join(';')], {
    cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, PORT: '0', STREAM_PORT: '0', PCSX_HOST: '127.0.0.1', PCSX_PORT: String(pcsx.address().port),
      APPDATA: cwd, HOME: cwd, USERPROFILE: cwd, PCSX_REDUX_STATES: path.join(cwd, 'pcsx-redux'), PSX_BIOS: '' },
  });
  done = once(child, 'close');
  const [port] = await Promise.race([once(child, 'message'), done.then(() => assert.fail('Studio exited during startup'))]);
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
  return { cwd, pcsx, request, port, headers };
}

test('maintenance and Help APIs in an isolated studio', { timeout: 20000 }, async t => {
  const { cwd, pcsx, request, port, headers } = await studio(t);
  const download = '/api/backup/export', upload = '/api/backup/restore';

  await t.test('Help serves the guide, stylesheet and every illustration without exposing the project root', async () => {
    const page = await request('/Guide.html');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.equal(page.body.toString(), guide);
    for (const file of ['docs/guide.css', ...images]) {
      const result = await request('/' + file);
      assert.equal(result.status, 200, file);
      assert.match(result.headers['content-type'], file.endsWith('.css') ? /^text\/css/ : /^image\/(jpeg|png)$/);
      assert.deepEqual(result.body, fs.readFileSync(path.join(cwd, file)), file);
    }
    for (const file of ['server.js', 'package.json', 'docs/Home.md', 'docs/screenshots/../../server.js']) {
      assert.equal((await request('/' + file)).status, 404, file);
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

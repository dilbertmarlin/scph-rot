'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { exportBackup, restoreBackup } = require('../backup');

function install(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'scph-rot-backup-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'new studio');
  fs.mkdirSync(root);
  return { root, statesRoot: path.join(base, 'emulator data') };
}

function put(root, name, value) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.isBuffer(value) ? value : JSON.stringify(value));
}

const get = (root, name) => fs.readFileSync(path.join(root, name));
const bookmark = { id: 'ss_1', name: 'Level 1', stateName: 'psxgs_ss_1', gameKey: 'SLUS_001.52', hasThumb: true };
const state = 'slus00152/psxgs_ss_1.sstate';
const settings = { gamesDir: '/home/DJ/東京 Games', bios: 'OPENBIOS' };

test('upgrade carries the catalogs, linked media and states into a fresh installation', t => {
  const source = install(t), target = install(t);
  put(source.root, 'config.json', settings);
  put(source.root, 'recipes.json', [{ name: 'Twist', id: 'rcp_1', modules: [] }]);
  put(source.root, 'user-profiles.json', [{ gameKey: 'demo', name: 'Profile', regions: [] }]);
  for (const type of ['scenes', 'tracks']) {
    const item = { id: randomUUID(), name: type, gameKey: bookmark.gameKey,
      ...(type === 'scenes' ? { bookmark: bookmark.id } : { duration: 120, count: 0 }) };
    put(source.root, 'studio-data/' + type + '/catalog.json', [item]);
    put(source.root, 'studio-data/' + type + '/' + item.id + '.json', {
      ...item, version: 1, start: { values: {}, rack: { modules: [] } }, events: [],
    });
  }
  put(source.root, 'savestates/catalog.json', [bookmark,
    { ...bookmark, id: 'ss_2', stateName: 'psxgs_ss_2', gameKey: 'scene3d', hasThumb: false }]);
  put(source.root, 'savestates/ss_1.png', Buffer.from('89504e470d0a1a0a', 'hex'));
  put(source.statesRoot, state, Buffer.alloc(2048, 1));
  put(source.statesRoot, 'psxgs_ss_2.sstate', Buffer.alloc(2048, 2));
  for (const name of ['openbios.bin', 'homebrew/scene3d.exe', 'disc.iso', 'studio-data/tracks/orphan.json',
    'savestates/ss_unused.png', 'config.json.bak', 'studio-data/recovery-test/config.json']) {
    put(source.root, name, 'private data');
  }
  for (const name of ['memcard1.mcd', 'psxgs_ss_orphan.sstate', 'pcsx.json']) put(source.statesRoot, name, 'private data');
  fs.mkdirSync(path.join(target.statesRoot, 'SLUS00152'), { recursive: true });
  const backup = exportBackup(source);
  assert.match(backup.filename, /\.scphrot-backup$/);
  assert.equal(backup.buffer.includes('private data'), false);
  assert.deepEqual(restoreBackup(target, backup.buffer), {
    files: 11, recovery: null, missingStates: 0, missingThumbnails: 0,
  });
  assert.deepEqual(get(target.statesRoot, 'SLUS00152/psxgs_ss_1.sstate'), get(source.statesRoot, state));
  assert.deepEqual(get(target.statesRoot, 'psxgs_ss_2.sstate'), get(source.statesRoot, 'psxgs_ss_2.sstate'));
  assert.deepEqual(get(target.root, 'config.json.bak'), get(source.root, 'config.json'));
  assert.deepEqual(get(target.root, 'savestates/ss_1.png'), get(source.root, 'savestates/ss_1.png'));
  assert.equal(exportBackup(target).files, backup.files);
  assert.equal(restoreBackup(target, backup.buffer).recovery, null);
});

test('missing emulator saves and thumbnails are reported on both sides, preserving bookmarks', t => {
  const source = install(t), target = install(t);
  assert.throws(() => exportBackup(source), /No saved studio data/);
  put(source.root, 'savestates/catalog.json', [bookmark]);
  put(source.root, 'config.json.bak', settings);
  const backup = exportBackup(source);
  assert.equal(backup.missingStates, 1);
  assert.equal(backup.missingThumbnails, 1);
  const result = restoreBackup(target, backup.buffer);
  assert.equal(result.missingStates, 1);
  assert.equal(result.missingThumbnails, 1);
  assert.deepEqual(JSON.parse(get(target.root, 'config.json')), settings);
  assert.deepEqual(JSON.parse(get(target.root, 'savestates/catalog.json')), [bookmark]);
});

test('unreadable emulator data and scenes with deleted bookmarks produce explicit missing counts', t => {
  const source = install(t), target = install(t);
  const item = { id: randomUUID(), name: 'Old', gameKey: 'scene3d', bookmark: 'ss_gone' };
  put(source.root, 'studio-data/scenes/catalog.json', [item]);
  put(source.root, 'studio-data/scenes/' + item.id + '.json',
    { ...item, start: { rack: { modules: [] }, values: {} }, version: 1 });
  put(source.root, 'savestates/catalog.json', [bookmark]);
  put(source.statesRoot, state, Buffer.alloc(2048));
  const read = fs.readFileSync;
  fs.readFileSync = (file, ...args) => {
    if (file === path.join(source.statesRoot, state)) throw Object.assign(Error('Denied'), { code: 'EACCES' });
    return read(file, ...args);
  };
  let backup;
  try { backup = exportBackup(source); }
  finally { fs.readFileSync = read; }
  assert.equal(backup.missingStates, 2);
  assert.equal(restoreBackup(target, backup.buffer).missingStates, 2);
});

test('browser preferences travel only in memory and cannot set unrelated browser keys', t => {
  const source = install(t), target = install(t);
  const preferences = { 'scph-rot.2.advanced': 'true' };
  const backup = exportBackup({ ...source, preferences });
  const result = restoreBackup(target, backup.buffer);
  assert.deepEqual(result.preferences, preferences);
  assert.deepEqual(fs.readdirSync(target.root), []);
  const invalid = { unrelated: 'true' };
  assert.throws(() => exportBackup({ ...source, preferences: invalid }), /preferences/);
  assert.throws(() => restoreBackup(target, archive([['browser.json', JSON.stringify(invalid)]])), /preferences/);
  put(source.root, 'browser.json', invalid);
  put(source.root, 'config.json', settings);
  const empty = exportBackup({ ...source, preferences: {} });
  assert.equal(empty.files, 1);
  assert.equal(restoreBackup(target, empty.buffer).preferences, undefined);
});

test('restore retains local recovery copies across both roots and leaves unrelated data alone', t => {
  const source = install(t), target = install(t);
  put(source.root, 'config.json', settings);
  put(source.root, 'savestates/catalog.json', [bookmark]);
  put(source.statesRoot, state, Buffer.alloc(2048, 1));
  put(target.root, 'config.json', { gamesDir: 'old' });
  put(target.root, 'config.json.bak', { gamesDir: 'older' });
  put(target.root, 'recipes.json', [{ name: 'Existing' }]);
  put(target.statesRoot, state, Buffer.alloc(2048, 2));
  const { recovery } = restoreBackup(target, exportBackup(source).buffer);
  assert.match(recovery, /^studio-data\/recovery-[a-z0-9-]+$/);
  const dir = path.join(target.root, recovery);
  assert.deepEqual(JSON.parse(get(dir, 'config.json')), { gamesDir: 'old' });
  assert.deepEqual(JSON.parse(get(dir, 'config.json.bak')), { gamesDir: 'older' });
  assert.deepEqual(get(dir, 'pcsx-redux/' + state), Buffer.alloc(2048, 2));
  assert.deepEqual(get(target.statesRoot, state), Buffer.alloc(2048, 1));
  assert.deepEqual(JSON.parse(get(target.root, 'recipes.json')), [{ name: 'Existing' }]);
});

// Construct correctly checksummed but untrusted archives, bypassing the exporter.
function archive(files, version = 1) {
  const entries = files.map(([name, bytes]) => [name, Buffer.byteLength(bytes)]);
  const header = JSON.stringify({ format: 'scph-rot-backup', version, entries }) + '\n';
  const body = Buffer.concat([Buffer.from(header), ...files.map(([, bytes]) => Buffer.from(bytes))]);
  return Buffer.concat([body, createHash('sha256').update(body).digest()]);
}

test('reject damaged, unsafe or incomplete input before replacing any files', t => {
  const target = install(t);
  put(target.root, 'config.json', settings);
  const config = ['config.json', '{}'];
  const saves = ['savestates/catalog.json', JSON.stringify([bookmark])];
  const studio = ['studio-data/scenes/catalog.json', JSON.stringify([{ name: 'Missing', id: randomUUID() }])];
  const damaged = archive([config]);
  damaged[damaged.length - 33] ^= 1;
  for (const buffer of [
    Buffer.from('hello'), damaged, archive([config], 2), archive([config, config]),
    archive([['config.json', '{}'.padEnd(1024 * 1024 + 1)]]),
    archive([config, studio]), archive([config, ['../../server.js', 'hello']]),
    archive([config, ['config.json.bak', '{}']]), archive([config, ['recipes.json', '{}']]),
    archive([['config.json', '{"__proto__":{}}']]), archive([['config.json', '{"gamesDir":"//remote/path"}']]),
    archive([config, ['savestates/catalog.json', JSON.stringify([{ ...bookmark, stateName: '../other' }])]]),
    ...['../', 'CON/', 'outside\\', 'a/b/', 'c:/'].map(dir =>
      archive([config, saves, ['pcsx-redux/' + dir + 'psxgs_ss_1.sstate', 'bytes']])),
  ]) {
    assert.throws(() => restoreBackup(target, buffer), { status: 400 });
    assert.deepEqual(fs.readdirSync(target.root), ['config.json']);
    assert.deepEqual(JSON.parse(get(target.root, 'config.json')), settings);
    assert.equal(fs.existsSync(target.statesRoot), false);
  }
});

test('linked files and parent folders cannot redirect backup or restore', t => {
  const source = install(t), target = install(t);
  put(source.root, 'config.json', settings);
  put(source.root, 'savestates/catalog.json', [bookmark]);
  put(source.statesRoot, state, Buffer.alloc(2048, 1));
  const { buffer } = exportBackup(source);
  fs.linkSync(path.join(source.root, 'config.json'), path.join(target.root, 'config.json'));
  assert.throws(() => exportBackup(target), /Unsafe/);
  assert.throws(() => restoreBackup(target, buffer), /Unsafe/);
  fs.unlinkSync(path.join(target.root, 'config.json'));
  const link = path.join(target.root, 'savestates');
  fs.symlinkSync(source.root, link, 'junction');
  assert.throws(() => exportBackup(target), /Unsafe/);
  assert.throws(() => restoreBackup(target, buffer), /Unsafe/);
  fs.unlinkSync(link);
  fs.mkdirSync(target.statesRoot);
  fs.symlinkSync(source.root, path.join(target.statesRoot, 'slus00152'), 'junction');
  assert.throws(() => restoreBackup(target, buffer), /Unsafe/);
  assert.deepEqual(fs.readdirSync(target.root), []);
  assert.equal(fs.existsSync(path.join(source.root, 'psxgs_ss_1.sstate')), false);
});

test('failure partway through replacement rolls back new and existing files', t => {
  const source = install(t), target = install(t);
  put(source.root, 'config.json', settings);
  put(source.root, 'recipes.json', []);
  put(target.root, 'config.json', { gamesDir: 'original' });
  const { buffer } = exportBackup(source);
  const rename = fs.renameSync;
  fs.renameSync = (file, dest) => {
    if (dest === path.join(target.root, 'recipes.json')) throw Error('Simulated rename failure');
    return rename(file, dest);
  };
  try {
    assert.throws(() => restoreBackup(target, buffer), /Simulated rename failure/);
  } finally { fs.renameSync = rename; }
  assert.deepEqual(JSON.parse(get(target.root, 'config.json')), { gamesDir: 'original' });
  assert.deepEqual(fs.readdirSync(target.root).sort(), ['config.json', 'studio-data']);
});

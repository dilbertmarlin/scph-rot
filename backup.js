'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { validate } = require('./studio-store');
const { validatePreferences } = require('./public/preferences');

const MiB = 1024 * 1024;
const MAX_BACKUP_BYTES = 256 * MiB;
const MAX_FILES = 8192;
const FORMAT = 'scph-rot-backup';
const STATE_PREFIX = 'pcsx-redux/';
const BOOKMARK = /^ss_[a-zA-Z0-9_-]{1,80}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const utf8 = new TextDecoder('utf-8', { fatal: true });

function check(ok, message = 'Invalid SCPH-ROT backup.', status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

function parseJson(bytes, name) {
  try {
    return JSON.parse(utf8.decode(bytes), (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype' ||
          (typeof value === 'number' && !Number.isFinite(value))) throw Error();
      return value;
    });
  } catch { check(false, 'Invalid JSON in ' + name + '.'); }
}

// A bounded JSON index, raw file bytes in index order, then a digest of both.
// No decompression, base64 expansion or user-supplied extraction paths.
const digest = data => createHash('sha256').update(data).digest();
function pack(files) {
  const entries = Array.from(files, ([name, data]) => [name, data.length]);
  const header = Buffer.from(JSON.stringify({ format: FORMAT, version: 1, entries }) + '\n');
  const size = entries.reduce((n, [, length]) => n + length, header.length + 32);
  check(header.length <= MiB && size <= MAX_BACKUP_BYTES, 'Backup exceeds 256 MiB. Copy your data manually.', 413);
  const buffer = Buffer.concat([header, ...files.values()], size);
  digest(buffer.subarray(0, -32)).copy(buffer, size - 32);
  return buffer;
}

function unpack(buffer) {
  check(Buffer.isBuffer(buffer) && buffer.length > 32, 'Select a .scphrot-backup file.');
  check(buffer.length <= MAX_BACKUP_BYTES, 'Backup exceeds 256 MiB.', 413);
  const body = buffer.subarray(0, -32);
  const start = body.subarray(0, MiB).indexOf(10) + 1;
  check(start && digest(body).equals(buffer.subarray(-32)), 'Invalid or damaged .scphrot-backup file.');
  const index = parseJson(body.subarray(0, start), 'backup index');
  check(index?.format === FORMAT && index.version === 1, 'Unsupported backup format or version.');
  check(Array.isArray(index.entries) && index.entries.length <= MAX_FILES);
  const files = new Map();
  let offset = start;
  for (const item of index.entries) {
    check(Array.isArray(item) && item.length === 2);
    const [name, size] = item;
    check(typeof name === 'string' && name.length <= 200 && !files.has(name));
    check(Number.isSafeInteger(size) && size > 0 && offset + size <= body.length);
    files.set(name, body.subarray(offset, offset + size));
    offset += size;
  }
  check(offset === body.length);
  return files;
}

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
function directory(dir, create = false) {
  const info = stat(dir);
  if (info) check(info.isDirectory() && !info.isSymbolicLink(), 'Unsafe backup directory. Check for linked folders.');
  else if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return Boolean(info);
}

// Every component below either configured root is checked on both read and
// write. Never follow a symlink, junction or linked file into unrelated data.
function location(root, name, create = false) {
  const parts = name.split('/');
  let dir = root;
  for (const part of parts) {
    check(/^[\w-]+(?:\.[\w-]+)*$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part));
    directory(dir, create);
    dir = path.join(dir, part);
  }
  const info = stat(dir);
  check(!info || (info.isFile() && info.nlink === 1), 'Unsafe backup file. Check for links or folders.');
  return { file: dir, info };
}

function destination({ root, statesRoot }, name, create) {
  return name.startsWith(STATE_PREFIX)
    ? location(statesRoot, name.slice(STATE_PREFIX.length), create)
    : location(root, name, create);
}

// Unlike the studio catalogs, optional emulator files can live on an
// unmounted or unreadable volume. Report them in the missing counts.
function optionalMedia(load) {
  try { return load(); }
  catch (error) {
    if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
  }
}

function stateLookup({ statesRoot }, incoming) {
  // PCSX-Redux writes either directly under its data folder or in a serial
  // subfolder. Reuse the local spelling on case-sensitive filesystems.
  const folders = optionalMedia(() => directory(statesRoot) && fs.readdirSync(statesRoot, { withFileTypes: true })
    .filter(item => item.isDirectory() && /^[\w-]{1,64}$/.test(item.name)).map(item => item.name)) || [];
  const names = new Map();
  if (incoming) {
    for (const name of incoming.keys()) {
      if (!name.startsWith(STATE_PREFIX)) continue;
      const match = /^pcsx-redux\/(?:([\w-]{1,64})\/)?(psxgs_ss_[\w-]{1,80}\.sstate)$/.exec(name);
      check(match && !names.has(match[2]), 'Invalid save state path in backup.');
      const serial = match[1];
      const local = serial && folders.find(dir => dir.toLowerCase() === serial.toLowerCase());
      names.set(match[2], { name, target: local ? STATE_PREFIX + local + '/' + match[2] : name });
    }
  }
  return entry => {
    const file = entry.stateName + '.sstate';
    if (incoming) return names.get(file);
    const serial = entry.gameKey.replace(/[^a-z0-9]/gi, '').toLowerCase();
    const preferred = folders.find(dir => dir.toLowerCase() === serial);
    for (const dir of new Set([preferred, '', ...folders])) {
      if (dir === undefined) continue;
      const relative = dir ? dir + '/' + file : file;
      if (optionalMedia(() => location(statesRoot, relative).info)) return { name: STATE_PREFIX + relative };
    }
  };
}

function localPath(value) {
  return value === undefined || (typeof value === 'string' && !/^[\\/]{2}|\0/.test(value));
}

// Export and import walk exactly the same allowlist. IDs come from validated
// catalogs, never from directory globs or untrusted filenames in the index.
function collect(roots, incoming) {
  const files = new Map();
  let total = 0, missingStates = 0, missingThumbnails = 0;
  function read(name, limit, target = name) {
    let bytes = incoming?.get(name);
    if (!incoming) {
      let source = destination(roots, name);
      if (!source.info && name.endsWith('.json')) source = destination(roots, name + '.bak');
      if (!source.info) return;
      check(source.info.size <= limit && total + source.info.size <= MAX_BACKUP_BYTES,
        'Data too large for a backup. Copy your data manually.', 413);
      bytes = fs.readFileSync(source.file);
    }
    if (!bytes) return;
    total += bytes.length;
    check(bytes.length && bytes.length <= limit && total <= MAX_BACKUP_BYTES, 'Invalid file size in backup.');
    check(files.size < MAX_FILES && !files.has(target), 'Duplicate or excessive backup entries.');
    files.set(target, bytes);
    return bytes;
  }
  function catalog(name) {
    const bytes = read(name, 8 * MiB);
    if (!bytes) return [];
    const data = parseJson(bytes, name);
    check(Array.isArray(data) && data.length <= MAX_FILES &&
      data.every(item => item && typeof item.name === 'string'), 'Invalid catalog in ' + name + '.');
    return data;
  }
  // Browser storage travels as one virtual entry, never as a local file.
  let preferences;
  if (incoming?.has('browser.json')) {
    preferences = parseJson(read('browser.json', MiB), 'browser.json');
    check(validatePreferences(preferences), 'Invalid browser preferences.');
  } else if (!incoming && roots.preferences !== undefined) {
    check(validatePreferences(roots.preferences), 'Invalid browser preferences.');
    if (Object.keys(roots.preferences).length) {
      const data = Buffer.from(JSON.stringify(roots.preferences));
      check(data.length <= MiB, 'Browser preferences exceed 1 MiB.', 413);
      total += data.length;
      files.set('browser.json', data);
    }
  }
  const config = read('config.json', MiB);
  if (config) {
    const data = parseJson(config, 'config.json');
    check(data && typeof data === 'object' && !Array.isArray(data) &&
      Object.keys(data).every(key => ['gamesDir', 'bios'].includes(key) && localPath(data[key])), 'Invalid settings.');
  }
  for (const recipe of catalog('recipes.json')) {
    check(typeof recipe.id === 'string' && /^rcp_[\w-]+$/.test(recipe.id) &&
      Array.isArray(recipe.modules), 'Invalid recipe.');
  }
  for (const profile of catalog('user-profiles.json')) {
    check(typeof profile.gameKey === 'string' && Array.isArray(profile.regions), 'Invalid custom profile.');
  }
  const linked = new Set();
  for (const type of ['scenes', 'tracks']) {
    const folder = 'studio-data/' + type + '/';
    for (const item of catalog(folder + 'catalog.json')) {
      check(typeof item.id === 'string' && UUID.test(item.id), 'Invalid studio item ID.');
      const name = folder + item.id + '.json';
      const bytes = read(name, 64 * MiB);
      check(bytes, 'Missing studio item in ' + type + '.');
      const data = parseJson(bytes, name);
      check(data?.id === item.id && data.version === 1 && data.gameKey === item.gameKey &&
        (type === 'scenes' ? typeof item.bookmark === 'string' && BOOKMARK.test(item.bookmark) && data.bookmark === item.bookmark :
          data.duration === item.duration && data.events?.length === item.count), 'Inconsistent ' + type + ' catalog.');
      try { validate(type, data); } catch { check(false, 'Invalid studio item in ' + type + '.'); }
      if (type === 'scenes') linked.add(item.bookmark);
    }
  }
  const saves = catalog('savestates/catalog.json');
  const find = saves.length && stateLookup(roots, incoming);
  const ids = new Set();
  for (const entry of saves) {
    check(typeof entry.id === 'string' && BOOKMARK.test(entry.id) && entry.stateName === 'psxgs_' + entry.id &&
      !ids.has(entry.id.toLowerCase()) && typeof entry.gameKey === 'string' &&
      (!entry.discHash || typeof entry.discHash === 'string' && /^[a-f0-9]{64}$/.test(entry.discHash)) &&
      [entry.iso, entry.bios, entry.exe].every(localPath), 'Invalid bookmark.');
    ids.add(entry.id.toLowerCase());
    linked.delete(entry.id);
    if (entry.hasThumb) {
      const thumb = optionalMedia(() => read('savestates/' + entry.id + '.png', 4 * MiB));
      if (!thumb) missingThumbnails++;
      else check(thumb.subarray(0, PNG.length).equals(PNG), 'Invalid bookmark thumbnail.');
    }
    const state = find(entry);
    if (!state || !optionalMedia(() => read(state.name, 32 * MiB, state.target))) missingStates++;
  }
  missingStates += linked.size;
  check(!incoming || files.size === incoming.size, 'Backup contains unexpected files.');
  check(files.size, 'No saved studio data to back up or restore.');
  return { files, missingStates, missingThumbnails, ...(preferences && { preferences }) };
}

function exportBackup(roots) {
  const { files, ...counts } = collect(roots);
  const today = new Date();
  const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const filename = 'scph-rot-' + date + '.scphrot-backup';
  return { buffer: pack(files), filename, files: files.size, ...counts };
}

function restoreBackup(roots, buffer) {
  const { files, ...counts } = collect(roots, unpack(buffer));
  const changes = [];
  for (const [name, data] of files) {
    if (name === 'browser.json') continue;
    // Seed both revisions so readJsonStore cannot resurrect a previous install.
    for (const key of name.endsWith('.json') ? [name, name + '.bak'] : [name]) {
      const { file, info } = destination(roots, key);
      if (info?.size === data.length && fs.readFileSync(file).equals(data)) continue;
      changes.push({ key, file, data, exists: Boolean(info) });
    }
  }
  // Stage on the target volume, including when PCSX-Redux lives on another
  // disk. Finish every recovery copy before replacing the first live file.
  const recovery = changes.some(item => item.exists) ? 'studio-data/recovery-' + randomUUID() : null;
  const committed = [];
  try {
    for (const item of changes) {
      destination(roots, item.key, true);
      if (item.exists) {
        item.original = location(roots.root, recovery + '/' + item.key, true).file;
        fs.copyFileSync(item.file, item.original, fs.constants.COPYFILE_EXCL);
      }
      const temp = item.file + '.' + randomUUID() + '.tmp';
      const fd = fs.openSync(temp, 'wx', 0o600);
      item.temp = temp;
      try {
        fs.writeFileSync(fd, item.data);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
    }
    for (const item of changes) {
      fs.renameSync(item.temp, item.file);
      committed.push(item);
    }
  } catch (error) {
    let failed = false;
    for (const item of committed.reverse()) {
      try {
        if (!item.exists) fs.unlinkSync(item.file);
        else {
          fs.copyFileSync(item.original, item.temp, fs.constants.COPYFILE_EXCL);
          fs.renameSync(item.temp, item.file);
        }
      } catch { failed = true; }
    }
    if (failed) throw Error('Restore interrupted. Check your files before continuing.' +
      (recovery ? ' Previous versions are in ' + recovery + '.' : ''));
    throw error;
  } finally {
    for (const { temp } of changes) {
      if (temp) try { fs.unlinkSync(temp); } catch { /* Already renamed or locked. */ }
    }
  }
  return { files: files.size, ...counts, recovery };
}

module.exports = { exportBackup, restoreBackup, MAX_BACKUP_BYTES };

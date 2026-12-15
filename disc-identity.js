'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function canonicalSerial(value) {
  const match = /^([A-Z]{4})[_-]?(\d{3})\.?(\d{2})$/.exec(String(value || '').trim().toUpperCase());
  return match ? match[1] + '_' + match[2] + '.' + match[3] : '';
}

// A CUE is the track layout, not the game data. Keep file names out of the
// digest so renaming a rip and updating its FILE lines preserves identity.
async function imageLayout(image) {
  if (!/\.cue$/i.test(image)) return { tracks: [image], layout: '' };
  const tracks = [], lines = [];
  const folder = path.dirname(image);
  for (const line of (await fs.promises.readFile(image, 'utf8')).split(/\r?\n/)) {
    const file = /^\s*FILE\s+(?:"([^"]+)"|(\S+))\s+(\w+)/i.exec(line);
    if (file) {
      const name = (file[1] || file[2]).replace(/\\/g, '/');
      const target = path.resolve(folder, name);
      const rel = path.relative(folder, target);
      if (path.isAbsolute(rel) || rel.split(path.sep)[0] === '..') throw Error('Keep CUE tracks in the disc folder.');
      tracks.push(target);
      lines.push('FILE ' + file[3].toUpperCase());
    } else if (/^\s*(TRACK|INDEX|PREGAP|POSTGAP|FLAGS)\s/i.test(line)) {
      lines.push(line.trim().replace(/\s+/g,' ').toUpperCase());
    }
  }
  if (!tracks.length) throw Error('No tracks listed in the CUE sheet.');
  return { tracks, layout: lines.join('\n') };
}

// Physical sector size and offset of the 2048-byte ISO payload.
const formats = {
  'MODE2/2352': [2352, 24],
  'MODE1/2352': [2352, 16],
  'MODE1/2048': [2048, 0],
  'MODE2/2336': [2336, 8],
};

function bootTrack({ tracks, layout }) {
  if (!layout) return { file: tracks[0], index: 0 };
  let file = -1, track;
  for (const line of layout.split('\n')) {
    if (line.startsWith('FILE ')) {
      if (track) break;
      file++;
    } else if (line.startsWith('TRACK ')) {
      if (track) break;
      const format = formats[line.split(' ')[2]];
      if (format && tracks[file]) track = { file: tracks[file], format, index: 0 };
    } else if (track && line.startsWith('INDEX 01 ')) {
      const time = /^INDEX 01 (\d{1,3}):([0-5]\d):(\d{2})$/.exec(line);
      if (!time) return;
      const [minutes, seconds, frames] = time.slice(1).map(Number);
      if (frames >= 75) return;
      track.index = (minutes * 60 + seconds) * 75 + frames;
      break;
    }
  }
  return track;
}

function bootSerial(bytes) {
  const boot = /(?:^|[\r\n\0])[ \t]*BOOT\s*=\s*cdrom:\s*[\\/]*([A-Z]{4}[_-]?\d{3}\.?\d{2})(?=[;\s\0]|$)/i
    .exec(bytes.toString('latin1'));
  return canonicalSerial(boot?.[1]);
}

// SYSTEM.CNF may be tens of MB into a disc. Follow the root directory entry
// rather than guessing from another executable name or scanning track data.
async function isoBootSerial(fd, size, index, [stride, header]) {
  const offset = block => (index + block) * stride + header;
  async function sector(block) {
    if (offset(block) + 2048 > size) return null;
    const data = Buffer.alloc(2048);
    const { bytesRead } = await fd.read(data, 0, 2048, offset(block));
    return bytesRead === 2048 ? data : null;
  }
  let volume = await sector(16);
  if (!volume || volume.toString('latin1', 1, 6) !== 'CD001') return null;
  // A boot record may precede the primary volume descriptor.
  if (volume[0] === 0) volume = await sector(17);
  if (!volume || volume[0] !== 1 || volume.toString('latin1', 1, 6) !== 'CD001' ||
      volume[6] !== 1 || volume.readUInt16LE(128) !== 2048 || volume[156] < 34 || !(volume[181] & 2)) return '';
  const blocks = volume.readUInt32LE(80);
  function validExtent(block, bytes) {
    const last = block + Math.ceil(bytes / 2048) - 1;
    return bytes > 0 && block >= 17 && last < blocks && offset(last) + 2048 <= size;
  }
  const root = volume.readUInt32LE(158), length = volume.readUInt32LE(166);
  if (length > 256 * 1024 || !validExtent(root, length)) return '';
  for (let pos = 0; pos < length; pos += 2048) {
    const data = await sector(root + pos / 2048);
    if (!data) return '';
    const limit = Math.min(length - pos, 2048);
    for (let i = 0; i < limit && data[i]; i += data[i]) {
      const len = data[i];
      if (len < 34 || i + len > limit || 33 + data[i + 32] > len) return '';
      const name = data.toString('latin1', i + 33, i + 33 + data[i + 32]);
      if (!/^SYSTEM\.CNF(?:;1)?$/i.test(name)) continue;
      const block = data.readUInt32LE(i + 2), bytes = data.readUInt32LE(i + 10);
      if ((data[i + 25] & 2) || !validExtent(block, bytes)) return '';
      // The PS1 boot directive fits in the first logical sector of the file.
      const config = await sector(block);
      return config ? bootSerial(config.subarray(0, bytes)) : '';
    }
  }
  return '';
}

async function readBootSerial(image) {
  if (!image || /\.(chd|pbp)$/i.test(image)) return '';
  const track = bootTrack(await imageLayout(image));
  if (!track) return '';
  const fd = await fs.promises.open(track.file, 'r');
  try {
    const { size } = await fd.stat();
    for (const format of track.format ? [track.format] : Object.values(formats)) {
      const serial = await isoBootSerial(fd, size, track.index, format);
      // A recognized ISO with no valid BOOT line must stay unidentified.
      if (serial !== null) return serial;
    }
    // Preserve the bounded fallback for images without an ISO descriptor.
    const start = track.index * (track.format?.[0] || 0);
    if (start >= size) return '';
    const data = Buffer.alloc(Math.min(size - start, 2 * 1024 * 1024));
    const { bytesRead } = await fd.read(data, 0, data.length, start);
    return bootSerial(data.subarray(0, bytesRead));
  } finally { await fd.close(); }
}

const cache = new Map();
async function discHash(image) {
  const { tracks, layout } = await imageLayout(image);
  const describe = () => Promise.all(tracks.map(async file => {
    const { size, mtimeMs, ctimeMs, ino } = await fs.promises.stat(file);
    return [file, size, mtimeMs, ctimeMs, ino];
  }));
  const files = await describe();
  const key = JSON.stringify([layout, files]);
  if (cache.has(key)) return cache.get(key);
  const pending = (async () => {
    const digest = createHash('sha256');
    if (layout) digest.update(layout + '\n');
    for (const [file, size] of files) {
      if (layout) digest.update(size + '\n');
      for await (const chunk of fs.createReadStream(file, { highWaterMark: 512 * 1024 })) digest.update(chunk);
    }
    if (JSON.stringify(files) !== JSON.stringify(await describe())) throw Error('Disc changed while checking the save.');
    return digest.digest('hex');
  })();
  cache.set(key, pending);
  if (cache.size > 32) cache.delete(cache.keys().next().value);
  try { return await pending; }
  catch (error) { cache.delete(key); throw error; }
}

function compatibleDisc(entry, candidate) {
  const serial = canonicalSerial(entry.gameKey);
  const actual = canonicalSerial(candidate.serial);
  if (serial && actual && serial !== actual) return false;
  if (entry.discHash) return /^[0-9a-f]{64}$/.test(entry.discHash) && entry.discHash === candidate.hash;
  // Pre-hash bookmarks can only establish a serial match. A local, unmarked
  // disc can still be reopened at the original path, never by similar title.
  if (serial) return serial === actual;
  return !entry.imported && Boolean(entry.iso) && entry.iso === candidate.iso;
}

module.exports = { canonicalSerial, readBootSerial, discHash, compatibleDisc };

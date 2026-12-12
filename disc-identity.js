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

async function readBootSerial(image) {
  if (!image || /\.(chd|pbp)$/i.test(image)) return '';
  const { tracks } = await imageLayout(image);
  const fd = await fs.promises.open(tracks[0], 'r');
  try {
    const data = Buffer.alloc(2 * 1024 * 1024);
    const { bytesRead } = await fd.read(data, 0, data.length, 0);
    const boot = /\bBOOT\s*=\s*cdrom:\s*[\\/]*([A-Z]{4}[_-]?\d{3}\.?\d{2})(?=[;\s\0])/i
      .exec(data.toString('latin1', 0, bytesRead));
    return canonicalSerial(boot?.[1]);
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

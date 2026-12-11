'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ReplayBuffer, Gif, webm, readVP8, gifLzw, quantize } = require('../public/capture-worker');

// An opaque 8 × 8 black WebP frame.
const black = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoIAAgAAgA0JaQAA3AA/vv9UAA=', 'base64');

test('replay enforces time, frame count and byte caps independently', () => {
  const ring = new ReplayBuffer(10, 100);
  for (const at of [0, 100, 200, 300]) ring.add({ at, bytes: black });
  assert.equal(ring.bytes, 2 * black.length);
  assert.deepEqual(ring.frames.map(f => f.at), [200, 300]);
  ring.add({ at: 10300, bytes: black });
  assert.equal(ring.frames.length, 1);
  ring.add({ at: 10400, bytes: new Uint8Array(101) });
  assert.equal(ring.bytes, 0);
  assert.equal(ring.duration, 0);
  const full = new ReplayBuffer(30);
  for (let at = 0; at < 1300; at++) full.add({ at, bytes: black });
  assert.equal(full.frames.length, 450);
});

test('replay exports standalone VP8 WebM clips after eviction', async () => {
  const ring = new ReplayBuffer(10);
  for (let n = 0; n < 305; n++) ring.add({ at: n * 1000 / 15, bytes: black });
  const clip = webm(ring.frames, 8, 8);
  assert.equal(clip.type, 'video/webm');
  const data = Buffer.from(await clip.arrayBuffer());
  assert.equal(data.readUInt32BE(0), 0x1a45dfa3);
  assert.ok(data.includes('V_VP8'));
  assert.ok(data.includes(Buffer.from('1c53bb6b', 'hex'))); // Cues
  const duration = data.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3;
  assert.equal(Math.round(data.readDoubleBE(duration)), 10000);
  let count = 0;
  const key = readVP8(black);
  for (let at = data.indexOf(key); at >= 0; at = data.indexOf(key, at + key.length)) count++;
  assert.equal(count, 150);
  assert.throws(() => webm([], 8, 8), /empty/);
  assert.throws(() => readVP8(black.subarray(0, 32)), /WebP/);
});

test('GIF has local 256-color palettes, frame delays and a loop extension', async () => {
  const rgba = Uint8Array.from([248, 0, 0, 255, 0, 248, 0, 255]);
  const { palette, raster } = quantize(rgba);
  assert.notEqual(raster[0], raster[1]);
  assert.equal(palette[raster[0] * 3], 248);
  assert.equal(palette[raster[1] * 3 + 1], 248);
  const gif = new Gif(2, 1);
  gif.append(rgba, 100);
  gif.append(rgba, 250);
  const data = Buffer.from(await gif.finish().arrayBuffer());
  assert.equal(data.subarray(0, 6).toString(), 'GIF89a');
  assert.ok(data.includes('NETSCAPE2.0'));
  assert.ok(data.includes(Buffer.from([0x21, 0xf9, 4, 4, 10, 0])));
  assert.ok(data.includes(Buffer.from([0x21, 0xf9, 4, 4, 25, 0])));
  assert.equal(data.at(-1), 0x3b);
});

test('GIF LZW round-trips noisy pixels through width changes and dictionary resets', () => {
  let seed = 37;
  const pixels = Uint8Array.from({ length: 320 * 240 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  });
  const blocks = gifLzw(pixels);
  const bytes = [];
  for (let i = 1; blocks[i]; i += blocks[i] + 1) bytes.push(...blocks.subarray(i + 1, i + 1 + blocks[i]));
  let width = 9, pos = 0, previous, dict, clears = 0;
  const decoded = [];
  while (pos < bytes.length * 8) {
    let code = 0;
    for (let bit = 0; bit < width; bit++, pos++) code |= ((bytes[pos >> 3] >> (pos & 7)) & 1) << bit;
    if (code === 257) break;
    if (code === 256) {
      clears++;
      dict = Array.from({ length: 258 }, (_, c) => [c]);
      previous = null;
      width = 9;
      continue;
    }
    const entry = code === dict.length ? previous.concat(previous[0]) : dict[code];
    decoded.push(...entry);
    if (previous) dict.push(previous.concat(entry[0]));
    if (dict.length === (1 << width) && width < 12) width++;
    previous = entry;
  }
  assert.ok(clears > 1);
  assert.deepEqual(Uint8Array.from(decoded), pixels);
});

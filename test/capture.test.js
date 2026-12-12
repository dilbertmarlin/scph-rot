'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { ReplayBuffer, Gif, webm, readVP8, gifLzw, quantize, replayPcm } = require('../public/capture-worker');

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

test('replay rate is bounded and PCM shares the video byte budget', () => {
  for (const fps of [15, 30, 60]) {
    const ring = new ReplayBuffer(1, 65536, fps);
    for (let at = 0; at < 100; at++) ring.add({ at, bytes:black });
    assert.equal(ring.frames.length, fps);
    assert.equal(ring.interval, 1000 / fps);
  }
  const ring = new ReplayBuffer(1, 16384, 240);
  assert.equal(ring.fps, 15);
  ring.add({ at:0, bytes:new Uint8Array(14000) });
  const pcm = new Int16Array(1920);
  ring.addAudio({ pcm, rate:48000, at:0 });
  assert.equal(ring.frames.length, 0);
  assert.equal(ring.audioBytes, pcm.byteLength);
  ring.addAudio({ pcm, rate:48000, at:20 });
  assert.equal(ring.audio.length, 1);
  assert.equal(ring.audio[0].at, 20);
  ring.addAudio({ pcm, rate:44100, at:40 }); // rejects inconsistent block sizes
  assert.equal(ring.audio[0].at, 20);
  ring.add({ at:1100, bytes:black });
  assert.equal(ring.audioBytes, 0);
  ring.addAudio({ pcm, rate:48000, at:1101 });
  ring.clearAudio();
  assert.equal(ring.audio.length, 0);
  assert.equal(ring.audioBytes, 0);
  assert.equal(ring.frames.length, 1);
});

test('replay PCM aligns song blocks with the trimmed video and leaves gaps silent', () => {
  const pcm = new Int16Array(2 * 882);
  for (let i = 0; i < pcm.length; i += 2) { pcm[i] = i; pcm[i+1] = -i; }
  const blocks = [{ at:980, pcm, rate:44100 }, { at:1020, pcm, rate:44100 }];
  const sound = replayPcm(blocks, 990, 1050);
  assert.equal(sound.length, 60 * 96);
  assert.equal(sound[0], 882);
  assert.equal(sound[1], -882);
  assert.ok(sound.subarray(10 * 96, 30 * 96).every(n => n === 0));
  assert.equal(sound[40 * 96], 882);
  assert.ok(sound.subarray(50 * 96).every(n => n === 0));
  assert.equal(replayPcm(blocks, 1100, 1200), null);
});

test('audio worklet timestamps stereo blocks at the first sample without monitoring its own output', () => {
  const messages = [];
  let Processor;
  const context = {
    sampleRate:48000, currentFrame:48000,
    AudioWorkletProcessor:class {
      port = { postMessage(data, transfer) {
        assert.equal(transfer[0], data.pcm.buffer);
        messages.push(structuredClone(data, { transfer }));
      } };
    },
    registerProcessor(name, value) {
      assert.equal(name, 'scph-replay-input');
      Processor = value;
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/capture-audio'), 'utf8'), context);
  const processor = new Processor();
  const output = new Float32Array(128);
  for (let i=0; i<15; i++) {
    const left = new Float32Array(128).fill(0.5);
    const right = new Float32Array(128).fill(-1.5);
    assert.ok(processor.process([[left, right]], [[output]]));
    context.currentFrame += 128;
  }
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map(m => m.time), [1, 1.02]);
  assert.equal(messages[0].rate, 48000);
  assert.equal(messages[0].pcm.length, 1920);
  assert.equal(messages[0].pcm[0], 16384);
  assert.equal(messages[0].pcm[1], -32768);
  assert.ok(output.every(value => value === 0));
});

test('WebM interleaves Opus blocks with video on the normalized presentation timeline', async () => {
  const frames = [300, 333.33].map(at => ({ at, bytes:black }));
  const sound = [{ at:20, bytes:Uint8Array.of(0xf8,0xff,0xfe) }];
  const bytes = Buffer.from(await webm(frames, 8, 8, 1000/30, sound).arrayBuffer());
  assert.ok(bytes.includes('A_OPUS'));
  const opus = bytes.indexOf('OpusHead');
  assert.ok(opus > 0);
  assert.equal(bytes[opus+9], 2);
  assert.equal(bytes.readUInt32LE(opus+12), 48000);
  const a = bytes.indexOf(Buffer.from([0x82,0,20,0x80,0xf8,0xff,0xfe]));
  assert.ok(a > bytes.indexOf(readVP8(black)) && a < bytes.lastIndexOf(readVP8(black)));
  assert.equal(bytes.readUInt32BE(bytes.indexOf(Buffer.from('23e38384','hex')) + 4), 33333333);
});

test('replay exports standalone VP8 WebM clips after eviction', async () => {
  const ring = new ReplayBuffer(10);
  for (let n = 0; n < 305; n++) ring.add({ at: n * 1000 / 15, bytes: black });
  const clip = webm(ring.frames, 8, 8);
  assert.equal(clip.type, 'video/webm');
  const data = Buffer.from(await clip.arrayBuffer());
  assert.equal(data.readUInt32BE(0), 0x1a45dfa3);
  assert.ok(data.includes('V_VP8'));
  assert.ok(!data.includes('A_OPUS'));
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

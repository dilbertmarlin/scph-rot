'use strict';

// WebP's lossy payload is a standalone VP8 keyframe. Keeping independent
// frames lets the replay window slide without losing its video header or
// leaving the next clip dependent on discarded frames.
const SAMPLE_MS = 1000 / 15;
const MAX_BYTES = 64 * 1024 * 1024;

class ReplayBuffer {
  constructor(seconds, limit = MAX_BYTES, fps = 15) {
    this.seconds = seconds;
    this.fps = [15, 30, 60].includes(fps) ? fps : 15;
    this.limit = limit;
    this.frames = [];
    this.audio = [];
    this.audioBytes = 0;
    this.bytes = 0;
  }

  add(frame) {
    this.frames.push(frame);
    this.bytes += frame.bytes.length;
    this.trim(frame.at);
  }

  addAudio({ pcm, rate, at }) {
    if (!(pcm instanceof Int16Array) || !Number.isFinite(at) || !Number.isFinite(rate) ||
        rate < 8000 || rate > 192000 || pcm.length !== 2 * Math.round(rate / 50)) return;
    this.audio.push({ pcm, rate, at });
    this.audioBytes += pcm.byteLength;
    this.trim(at);
  }

  clearAudio() {
    this.audio.length = this.audioBytes = 0;
  }

  trim(at) {
    const cutoff = at - this.seconds * 1000;
    while (this.audio.length && (this.audio[0].at + 20 <= cutoff ||
           this.audioBytes > this.limit / 4 || this.audio.length > this.seconds * 50 + 1)) {
      this.audioBytes -= this.audio.shift().pcm.byteLength;
    }
    while (this.frames.length && (this.frames[0].at <= cutoff ||
      this.bytes + this.audioBytes > this.limit || this.frames.length > this.seconds * this.fps)) {
      this.bytes -= this.frames.shift().bytes.length;
    }
  }

  get interval() { return 1000 / this.fps; }
  get duration() {
    const f = this.frames;
    return f.length ? f[f.length - 1].at - f[0].at + this.interval : 0;
  }
}

// Resample input blocks to stereo Opus at 48 kHz. Timestamps are measured
// on the same clock as the video. Missing or disarmed time stays silent.
function replayPcm(blocks, start, end) {
  const available = blocks.filter(b => b.at < end && b.at + 20 > start);
  if (!available.length) return null;
  const pcm = new Int16Array(2 * Math.ceil((end - start) * 48));
  for (const b of available) {
    const offset = Math.round((b.at - start) * 48);
    const length = b.pcm.length / 2;
    for (let i = Math.max(0, -offset); i < 960 && offset + i < pcm.length / 2; i++) {
      const x = i * length / 960;
      const a = Math.floor(x), k = x - a, c = Math.min(a + 1, length - 1);
      pcm[2*(i+offset)] = (1-k)*b.pcm[2*a] + k*b.pcm[2*c];
      pcm[2*(i+offset)+1] = (1-k)*b.pcm[2*a+1] + k*b.pcm[2*c+1];
    }
  }
  return pcm;
}

async function encodeOpus(pcm, cancelled) {
  if (!pcm) return [];
  if (typeof AudioEncoder === 'undefined') throw Error('Replay audio requires WebCodecs Opus. Choose Silent to export video alone.');
  const chunks = [];
  let failure;
  const encoder = new AudioEncoder({
    output(chunk) {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      chunks.push({ at: chunk.timestamp / 1000, bytes });
    },
    error(error) { failure = error; },
  });
  try {
    encoder.configure({ codec:'opus', sampleRate:48000, numberOfChannels:2, bitrate:128000 });
    for (let offset = 0; offset < pcm.length; offset += 1920) {
      if (cancelled()) return [];
      if (failure) throw failure;
      const data = new Int16Array(1920);
      data.set(pcm.subarray(offset, offset + 1920));
      const sample = new AudioData({ format:'s16', sampleRate:48000, numberOfFrames:960,
        numberOfChannels:2, timestamp:Math.round(offset / 1920) * 20000, data });
      try { encoder.encode(sample); } finally { sample.close(); }
      if (encoder.encodeQueueSize > 48) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    }
    await encoder.flush();
    if (failure) throw failure;
    if (!chunks.length) throw Error('Opus encoder produced no audio.');
    const first = chunks[0].at;
    for (const chunk of chunks) chunk.at -= first;
    return chunks.filter(chunk => chunk.at < pcm.length / 96);
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

function readVP8(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 12 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    for (let i = 12; i + 8 <= bytes.length;) {
      const size = view.getUint32(i + 4, true);
      if (i + 8 + size > bytes.length) break;
      if (view.getUint32(i) === 0x56503820 && size >= 10 &&
          bytes[i + 11] === 0x9d && bytes[i + 12] === 1 && bytes[i + 13] === 0x2a) {
        return bytes.subarray(i + 8, i + 8 + size);
      }
      i += 8 + size + (size & 1);
    }
  }
  throw new Error('Replay needs a browser with lossy WebP encoding.');
}

const text = (s) => new TextEncoder().encode(s);
function uint(n) {
  const out = [n & 255];
  while ((n = Math.floor(n / 256)) > 0) out.unshift(n & 255);
  return Uint8Array.from(out);
}

// EBML sizes reserve the all-ones value for unknown length.
function element(id, ...parts) {
  const data = new Blob(parts);
  let marker = 128;
  while (data.size >= marker - 1) marker *= 128;
  return new Blob([uint(id), uint(marker + data.size), data]);
}

function webm(frames, width, height, interval = SAMPLE_MS, audio = []) {
  if (!frames.length) throw new Error('The replay buffer is empty.');
  const el = element;
  const writer = text('SCPH-ROT');
  const header = el(0x1a45dfa3,
    el(0x4286, uint(1)), el(0x42f7, uint(1)), el(0x42f2, uint(4)), el(0x42f3, uint(8)),
    el(0x4282, text('webm')), el(0x4287, uint(2)), el(0x4285, uint(2)));
  const duration = new Uint8Array(8);
  const start = frames[0].at;
  new DataView(duration.buffer).setFloat64(0, frames[frames.length - 1].at - start + interval);
  const info = el(0x1549a966, el(0x2ad7b1, uint(1000000)), el(0x4489, duration),
    el(0x4d80, writer), el(0x5741, writer));
  const tracks = [el(0xae,
    el(0xd7, uint(1)), el(0x73c5, uint(1)), el(0x83, uint(1)), el(0x86, text('V_VP8')),
    el(0x23e383, uint(Math.round(interval * 1e6))),
    el(0xe0, el(0xb0, uint(width)), el(0xba, uint(height))))];
  if (audio.length) {
    const rate = new Uint8Array(8);
    new DataView(rate.buffer).setFloat64(0, 48000);
    const head = new Uint8Array(19);
    head.set(text('OpusHead'));
    head[8] = 1; head[9] = 2;
    const view = new DataView(head.buffer);
    view.setUint16(10, 312, true);
    view.setUint32(12, 48000, true);
    tracks.push(el(0xae, el(0xd7,uint(2)), el(0x73c5,uint(2)), el(0x83,uint(2)),
      el(0x86,text('A_OPUS')), el(0x63a2,head), el(0x56aa,uint(6500000)), el(0x56bb,uint(80000000)),
      el(0xe1,el(0xb5,rate),el(0x9f,uint(2)))));
  }
  const track = el(0x1654ae6b, ...tracks);
  const clusters = [], cues = [];
  let offset = info.size + track.size;
  const packets = frames.map(frame => ({ track:0x81, at:frame.at-start, bytes:readVP8(frame.bytes) }));
  for (const part of audio) packets.push({ ...part, track:0x82 });
  packets.sort((a,b) => a.at - b.at);
  let index = 0;
  while (index < packets.length) {
    const origin = Math.round(packets[index].at);
    const blocks = [];
    while (index < packets.length) {
      const frame = packets[index];
      const relative = Math.round(frame.at) - origin;
      if (relative >= 1000) break;
      blocks.push(el(0xa3, Uint8Array.of(frame.track, relative >>> 8, relative & 255, 0x80), frame.bytes));
      index++;
    }
    const cluster = el(0x1f43b675, el(0xe7, uint(origin)), ...blocks);
    clusters.push(cluster);
    cues.push(el(0xbb, el(0xb3, uint(origin)), el(0xb7, el(0xf7, uint(1)), el(0xf1, uint(offset)))));
    offset += cluster.size;
  }
  return new Blob([header, el(0x18538067, info, track, ...clusters, el(0x1c53bb6b, ...cues))],
    { type: 'video/webm' });
}

// Median cut in the PS1's 15-bit color space. Per-frame local palettes keep
// radically different colors from adjacent effects out of each other's way.
function quantize(rgba) {
  const histogram = new Uint32Array(32768);
  const colors = [];
  const pixels = new Uint16Array(rgba.length / 4);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const color = ((rgba[i] >>> 3) << 10) | ((rgba[i + 1] >>> 3) << 5) | (rgba[i + 2] >>> 3);
    pixels[p] = color;
    if (histogram[color]++ === 0) colors.push(color);
  }

  function box(values) {
    let population = 0;
    let loR = 31, loG = 31, loB = 31, hiR = 0, hiG = 0, hiB = 0;
    for (const color of values) {
      const r = color >>> 10, g = (color >> 5) & 31, b = color & 31;
      population += histogram[color];
      loR = Math.min(loR, r); hiR = Math.max(hiR, r);
      loG = Math.min(loG, g); hiG = Math.max(hiG, g);
      loB = Math.min(loB, b); hiB = Math.max(hiB, b);
    }
    const span = Math.max(hiR - loR, hiG - loG, hiB - loB);
    const shift = span === hiG - loG ? 5 : span === hiR - loR ? 10 : 0;
    return { values, population, shift, score: span * span * population };
  }

  const boxes = [box(colors)];
  while (boxes.length < 256) {
    let largest = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[largest].score) largest = i;
    const { values, population, shift, score } = boxes[largest];
    if (!score) break;
    const counts = new Uint32Array(32);
    let max = 0;
    for (const color of values) {
      const v = (color >>> shift) & 31;
      counts[v] += histogram[color];
      max = Math.max(v, max);
    }
    let split = 0, sum = counts[0];
    while (sum * 2 < population && split < max - 1) sum += counts[++split];
    const low = [], high = [];
    for (const color of values) (((color >>> shift) & 31) <= split ? low : high).push(color);
    boxes[largest] = box(low);
    boxes.push(box(high));
  }

  const palette = new Uint8Array(768);
  const indices = new Uint8Array(32768);
  boxes.forEach(({ values, population }, i) => {
    let r = 0, g = 0, b = 0;
    for (const color of values) {
      indices[color] = i;
      r += (color >>> 10) * histogram[color];
      g += ((color >>> 5) & 31) * histogram[color];
      b += (color & 31) * histogram[color];
    }
    palette[i * 3] = Math.round(r * 8 / population);
    palette[i * 3 + 1] = Math.round(g * 8 / population);
    palette[i * 3 + 2] = Math.round(b * 8 / population);
  });
  return { palette, raster: Uint8Array.from(pixels, (color) => indices[color]) };
}

function gifLzw(pixels) {
  const dict = new Map();
  const bytes = [];
  let width = 9, next = 258, bits = 0, count = 0;
  function emit(code) {
    bits |= code << count;
    count += width;
    while (count >= 8) {
      bytes.push(bits & 255);
      bits >>>= 8;
      count -= 8;
    }
    // The decoder builds its dictionary one entry behind the encoder.
    if (next === (1 << width) && width < 12) width++;
  }
  emit(256);
  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const pair = (prefix << 8) | pixels[i];
    const found = dict.get(pair);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next < 4096) dict.set(pair, next++);
    else {
      emit(256);
      dict.clear();
      width = 9;
      next = 258;
    }
    prefix = pixels[i];
  }
  emit(prefix);
  emit(257);
  if (count) bytes.push(bits & 255);
  const out = new Uint8Array(2 + bytes.length + Math.ceil(bytes.length / 255));
  out[0] = 8;
  for (let i = 0, p = 1; i < bytes.length; i += 255) {
    out[p++] = Math.min(255, bytes.length - i);
    out.set(bytes.slice(i, i + 255), p);
    p += 255;
  }
  return out;
}

class Gif {
  constructor(w, h) {
    this.size = Uint8Array.of(w, w >>> 8, h, h >>> 8);
    this.parts = [text('GIF89a'), this.size, Uint8Array.of(0x70, 0, 0, 0x21, 0xff, 11),
      text('NETSCAPE2.0'), Uint8Array.of(3, 1, 0, 0, 0)];
  }
  append(rgba, delayMs) {
    const { palette, raster } = quantize(rgba);
    const delay = Math.max(2, Math.round(delayMs / 10));
    this.parts.push(Uint8Array.of(0x21, 0xf9, 4, 4, delay, delay >>> 8, 0, 0, 0x2c, 0, 0, 0, 0),
      this.size, Uint8Array.of(0x87), palette, gifLzw(raster));
  }
  finish() {
    return new Blob([...this.parts, Uint8Array.of(0x3b)], { type: 'image/gif' });
  }
}

// All rendering and encoding for replay runs away from the live preview.
// Only one sample can be in flight, and exporting holds one bounded snapshot.
function runWorker() {
  let ring, canvas, ctx, stopping = false;

  async function sample({ image, at }) {
    try {
      const target = ring;
      if (!canvas) {
        const scale = Math.min(1, Math.sqrt(160000 / (image.width * image.height)));
        const dim = (x) => Math.max(2, Math.round(x * scale / 2) * 2);
        canvas = new OffscreenCanvas(dim(image.width), dim(image.height));
        ctx = canvas.getContext('2d', { alpha: false });
        ctx.imageSmoothingEnabled = false;
      }
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.87 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      readVP8(bytes);
      if (target === ring) target.add({ at, bytes });
      postMessage({ type: 'sampled', duration: ring.duration, count: ring.frames.length,
        width: canvas?.width, height: canvas?.height });
    } finally {
      image.close();
    }
  }

  async function exportGif(frames, width, height, interval) {
    const scale = Math.min(1, 360 / width, 320 / height);
    const w = Math.round(width * scale), h = Math.round(height * scale);
    const out = new OffscreenCanvas(w, h);
    const context = out.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    const gif = new Gif(w, h);
    // Use 10 centisecond ticks with the actual sample timestamps, keeping
    // time through frame skips rather than speeding up a busy session.
    const start = frames[0].at;
    const end = frames[frames.length - 1].at + interval;
    let index = 0;
    for (let at = start; at < end; at += 100) {
      if (stopping) return null;
      while (index + 1 < frames.length && frames[index + 1].at <= at + 1) index++;
      const bitmap = await createImageBitmap(new Blob([frames[index].bytes], { type: 'image/webp' }));
      context.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      gif.append(context.getImageData(0, 0, w, h).data, Math.min(100, end - at));
      postMessage({ type: 'progress', percent: Math.min(100, Math.round(100 * (at + 100 - start) / (end - start))) });
    }
    return gif.finish();
  }

  self.onmessage = async ({ data }) => {
    try {
      if (data.type === 'reset') {
        ring = new ReplayBuffer(data.seconds, MAX_BYTES, data.fps);
        canvas = ctx = null;
      } else if (data.type === 'audio') {
        ring.addAudio(data);
      } else if (data.type === 'clearAudio') {
        ring.clearAudio();
      } else if (data.type === 'sample') {
        await sample(data);
      } else if (data.type === 'cancel') {
        stopping = true;
      } else if (data.type === 'export') {
        stopping = false;
        if (!ring.frames.length) throw new Error('No replay frames yet.');
        const cutoff = ring.frames[ring.frames.length - 1].at - data.seconds * 1000;
        const frames = ring.frames.filter((frame) => frame.at > cutoff);
        const { width, height } = canvas;
        const interval = ring.interval;
        const isGif = data.format === 'gif';
        const pcm = isGif ? null : replayPcm(ring.audio, frames[0].at, frames.at(-1).at + interval);
        const audio = pcm ? await encodeOpus(pcm, () => stopping) : [];
        const blob = stopping ? null : isGif ? await exportGif(frames, width, height, interval)
          : webm(frames, width, height, interval, audio);
        postMessage({ type: 'exported', blob: stopping ? null : blob, format: data.format, audio: !!audio.length });
      }
    } catch (e) {
      postMessage({ type: 'error', action: data.type, message: e.message });
    }
  };
}

if (typeof module !== 'undefined') module.exports = { ReplayBuffer, readVP8, webm, Gif, gifLzw, quantize, replayPcm };
else runWorker();

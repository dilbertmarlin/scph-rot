'use strict';

// The five live passes process the RGB555 copy on its way to the studio
// and recorder. The preset thumbnails use this same signal path.
const GT2Signal = (() => {
  const gpu = typeof module !== 'undefined' ? require('./gpu-effects') : GpuEffects;
  const effects = gpu.all.filter(e => e.family === 'video').map(e => e.id);
  const nativeEffects = gpu.all.filter(e => e.family === 'geometry').map(e => e.id);
  const { sin, cos, floor, abs, min, max } = Math;
  const mirror = (x, size) => {
    x = floor(x) % (2 * size);
    if (x < 0) x += 2 * size;
    return x < size ? x : 2 * size - 1 - x;
  };
  function hash(x) {
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }
  // Weight is in 32nds. Separate the lanes so carries never cross channels.
  function mix(a, b, weight) {
    return ((((a & 0x7c1f) * (32 - weight) + (b & 0x7c1f) * weight) >>> 5) & 0x7c1f) |
      ((((a & 0x3e0) * (32 - weight) + (b & 0x3e0) * weight) >>> 5) & 0x3e0);
  }

  // The road rushes out of a moving vanishing point. Deliberately lose
  // vertical sync on a few bands so the asphalt peels away in slabs.
  function fault(src, out, w, h, top, a, t) {
    const horizon = max(top, floor(h * (0.455 + 0.04 * sin(t))));
    out.set(src.subarray(top * w, horizon * w), top * w);
    const pivot = w * (0.5 + 0.14 * sin(t * 0.57));
    for (let y = horizon; y < h; y++) {
      const z = (y - horizon) / (h - horizon);
      const phase = 12 * z - 2 * t;
      const bend = sin(phase + 2 * sin(4 * z + t));
      const split = hash(floor(z * 21 - 4 * t));
      const shift = w * a * z * (bend * 0.51 + (split > 0.78 ? split - 0.6 : 0));
      const zoom = 1 + a * z * (1.4 * cos(phase) - 0.75);
      const sy = horizon + mirror((y - horizon) * (1 + 0.64 * a * sin(phase + t)), h - horizon);
      for (let x = 0; x < w; x++) {
        out[y*w+x] = src[sy*w + mirror(pivot + (x - pivot) * zoom + shift, w)];
      }
    }
  }

  // Reflect into a 60° wedge around the horizon, then wind the projected
  // triangles through the centre. No per-pixel atan2 or animated lookup table.
  function fold(src, out, w, h, top, a, t) {
    const cx = w * 0.5, cy = h * 0.46;
    const tilt = t * 0.43, c = cos(tilt), s = sin(tilt);
    const zoom = 1.35 + 0.55 * sin(1.5 * t);
    for (let y = top; y < h; y++) {
      const dy = y - cy;
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        let u = abs(dx * c + dy * s), v = abs(dy * c - dx * s);
        if (v > 1.73205 * u) {
          const f = 0.866025 * v - 0.5 * u;
          v = 0.866025 * u + 0.5 * v;
          u = f;
        }
        const scale = zoom + (u + v) / w;
        const sx = mirror(x + a * (cx - x + (u - v * 0.6) * scale), w);
        const sy = mirror(y + a * (cy - y + (v - u * 0.32) * scale), h);
        out[y*w+x] = src[sy*w + sx];
      }
    }
  }

  function slip(src, out, w, h, top, a, t, prev) {
    const cx = w * (0.5 + 0.21 * sin(t)), cy = h * 0.46;
    const zoom = 1 - a * (0.085 + 0.035 * sin(t * 1.7));
    const weight = Math.round(29 * a);
    for (let y = top; y < h; y++) {
      const line = floor(cy + (y - cy) * zoom) * w;
      const split = floor(a * (0.018 * w + abs(y - cy) * 0.08));
      for (let x = 0; x < w; x++) {
        const j = floor(cx + (x - cx) * zoom);
        const color = (prev[line + max(0, j - split)] & 31) | (prev[line + j] & 992) |
          (prev[line + min(w - 1, j + split)] & 31744);
        const i = y*w+x;
        out[i] = mix(src[i], color, weight);
      }
    }
  }

  // Keep blocks from older frames and drag them sideways. Holes continually
  // expose fresh pixels, even at maximum strength.
  function mosh(src, out, w, h, top, a, t, prev) {
    const size = max(4, Math.round(w / 24));
    const tick = floor(t * 6);
    for (let y = top; y < h; y++) {
      const strip = floor(y / size);
      const slide = Math.round(size * a * (hash(strip + tick * 301) - 0.5));
      for (let x = 0; x < w; x += size) {
        const key = strip * 391 + x + tick * 997;
        const stuck = hash(key) < a * 0.93;
        const shift = slide + (hash(key + 75) > 0.85 ? 2 * size : 0);
        const row = y * w, end = min(x + size, w);
        for (let k = x; k < end; k++) {
          out[row+k] = stuck ? prev[row + mirror(k + shift, w)] : src[row+k];
        }
      }
    }
  }

  const spectrum = new Uint16Array(256);
  for (let i = 0; i < spectrum.length; i++) {
    const wave = d => Math.round(31 * Math.pow(0.5 + 0.5 * cos(i * Math.PI / 128 + d), 2));
    spectrum[i] = wave(0) | (wave(2.0944) << 5) | (wave(4.1888) << 10);
  }
  const luma = c => (c & 31) + ((c >> 4) & 62) + ((c >> 10) & 31);
  function chrome(src, out, w, h, top, a, t) {
    const weight = Math.round(32 * a), spin = floor(t * 32);
    for (let y = top; y < h; y++) {
      let last = luma(src[y*w]);
      for (let i = y*w; i < (y+1)*w; i++) {
        const light = luma(src[i]);
        const edge = abs(light - last) + (y ? abs(light - luma(src[i-w])) : 0);
        const color = edge > 48 ? 0x7fff : light < 5 ? 0 : spectrum[(light * 5 + edge * 3 + spin) & 255];
        out[i] = mix(src[i], color, weight);
        last = light;
      }
    }
  }
  const passes = {gt2_fault:fault, gt2_fold:fold, gt2_slip:slip, gt2_mosh:mosh, gt2_chrome:chrome};

  function create() {
    let layers = [], width = 0, height = 0, lastFrame, scratch;
    function release() {
      width = height = 0;
      scratch = lastFrame = undefined;
      for (const layer of layers) layer.prev = undefined;
    }
    function sync(modules, previousVideoIds) {
      const active = modules.filter(m => m.kind === 'gpu' && m.enabled !== false && gpu.lookup(m.fx)?.family === 'video');
      layers = active.map(m => {
        // An unmapped Chaos pass is fresh even if the bridge reused its ID.
        const id = previousVideoIds ? previousVideoIds.get(m.id) : m.id;
        const old = layers.find(l => l.id === id && l.fx === m.fx);
        return { ...m, phase: old?.phase ?? 0, prev: old?.prev };
      });
      if (!layers.length) release();
    }
    function mod(id, strength, speed, spread) {
      const layer = layers.find(l => l.id === id);
      if (!layer) return;
      if (strength >= 0) layer.strength = min(100, strength);
      if (speed >= 0) layer.speed = min(100, speed);
      if (spread >= 5) layer.spread = min(100, spread);
    }
    // Report processed frames so the host never feeds Studio pixels into VRAM.
    function process({width:w, height:h, bpp, frameNum, pixels}) {
      if (!layers.length) return false;
      if (w !== width || h !== height || bpp !== 0) release();
      if (bpp !== 0 || !w || !h || pixels.byteLength < w*h*2) return false;
      width = w;
      height = h;
      scratch ??= new Uint16Array(w*h);
      const source = new Uint16Array(pixels.buffer, pixels.byteOffset, w*h);
      const dt = lastFrame == null ? 1 : min(4, (frameNum - lastFrame) & 65535);
      lastFrame = frameNum;
      for (const layer of layers) {
        const a = min(1, max(0, (layer.strength ?? 70) / 100));
        if (!a) continue;
        const top = floor(h * (1 - min(100, max(0, layer.spread ?? 100)) / 100));
        layer.phase += dt * (layer.speed ?? 35) * 0.0012;
        const temporal = layer.fx === 'gt2_slip' || layer.fx === 'gt2_mosh';
        if (temporal && !layer.prev) layer.prev = source.slice();
        passes[layer.fx](source, scratch, w, h, top, a, layer.phase, layer.prev);
        for (let i = top*w; i < source.length; i++) {
          source[i] = (source[i] & 0x8000) | (scratch[i] & 0x7fff);
        }
        if (temporal) layer.prev.set(source);
      }
      return true;
    }
    return { sync, mod, process };
  }
  // The two one-shot presets are separate from the stream. Their PS1 pages
  // hold four 4-bit palette indices per VRAM word. The title and movie modes
  // use different layouts. Require a recent matching texture page as well.
  function pageAvailable(rect, frame, gpu) {
    return frame?.bpp === 0 && frame.width === 320 && frame.height === 240 &&
      gpu?.dispW === 320 && gpu.dispH === 240 && Array.isArray(gpu.tpages) &&
      gpu.tpages.some(p => p.x === rect.x && p.y === rect.y && p.bpp === 0 && p.count >= 3);
  }

  function textureWord(id, x, y) {
    if (id === 'gt2_paint') return ((x + (y >> 3)) & 2) ? 0xffff : 0x3333;
    if (id === 'gt2_zebra') return ((x + Math.round(4 * sin(y * 0.12))) & 2) ? 0x3333 : 0xffff;
    throw new Error('Unknown GT2 texture pattern');
  }
  return { create, effects, nativeEffects, pageAvailable, textureWord };
})();

if (typeof module !== 'undefined') module.exports = GT2Signal;

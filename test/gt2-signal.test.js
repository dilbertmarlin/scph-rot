'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { create, effects } = require('../public/gt2-signal');
const { createVideoDecoder } = require('../video-stream');

function layer(fx, id = 1) {
  return { id, kind: 'gpu', fx, enabled: true, strength: 85, speed: 72, spread: 100 };
}

function signal(...layers) {
  const instance = create();
  instance.sync(layers);
  return instance;
}

// Vary all three RGB555 channels independently and alternate the mask bit.
function picture(frameNum, width = 96, height = 48, color) {
  const pixels = Buffer.alloc(width * height * 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = ((x + frameNum) & 31) | (((x + 2*y - frameNum) & 31) << 5) |
        (((y + 5*x + frameNum) & 31) << 10) | (((x + y) & 1) << 15);
      pixels.writeUInt16LE(color ?? rgb, 2 * (y * width + x));
    }
  }
  return { width, height, pixels, bpp: 0, frameNum };
}

function render(instance, frame) {
  instance.process(frame);
  return frame.pixels;
}

test('the five Studio passes produce distinct repeatable pictures and preserve each destination mask', () => {
  const outputs = new Set();
  for (const fx of effects) {
    const a = signal(layer(fx)), b = signal(layer(fx));
    for (const n of [65534, 65535, 0, 3]) {
      const clean = picture(n).pixels;
      const result = render(a, picture(n));
      // Periodic status polls replace module objects and should preserve their feedback history.
      b.sync([layer(fx)]);
      assert.deepEqual(render(b, picture(n)), result, fx);
      assert.ok(!result.equals(clean), fx);
      for (let i = 1; i < result.length; i += 2) {
        assert.equal((result[i] ^ clean[i]) & 0x80, 0, fx);
      }
      if (n === 3) outputs.add(result.toString('hex'));
    }
  }
  assert.equal(outputs.size, 5);
});

test('Studio video respects rack order and ignores native, disabled, unknown and non-GPU modules', () => {
  const a = layer('gt2_fold'), b = layer('gt2_chrome', 2);
  const ignored = [layer('vortex'), layer('gt2_unknown'), { ...a, enabled: false }, { ...b, kind: 'vram' }];
  assert.deepEqual(render(signal(...ignored), picture(1)), picture(1).pixels);
  const combined = render(signal(a, ...ignored, b), picture(1));
  const sequential = picture(1);
  render(signal(a), sequential);
  assert.deepEqual(combined, render(signal(b), sequential));
  assert.ok(!combined.equals(render(signal(b, a), picture(1))));
});

test('coverage starts at the bottom and live controls target the intended layer', () => {
  for (const fx of effects) {
    const active = signal(layer(fx, 20));
    active.mod(99, 0, 0, 100);
    active.mod(20, -1, -1, 25);
    const clean = picture(1).pixels;
    const result = render(active, picture(1));
    const top = clean.length * 3 / 4;
    assert.deepEqual(result.subarray(0, top), clean.subarray(0, top), fx);
    assert.ok(!result.subarray(top).equals(clean.subarray(top)), fx);
    active.mod(20, 0, -1);
    assert.deepEqual(render(active, picture(2)), picture(2).pixels, fx);
  }
  const active = signal(layer('gt2_fold'));
  active.mod(1, 32, 0);
  const still = render(active, picture(8));
  assert.deepEqual(render(active, { ...picture(8), frameNum: 9 }), still);
  active.mod(1, 95, -1);
  const stronger = render(active, { ...picture(8), frameNum: 10 });
  assert.ok(!stronger.equals(still));
  active.mod(1, -1, 85);
  assert.ok(!render(active, { ...picture(8), frameNum: 11 }).equals(stronger));
});

test('phase advances across the frame counter wrap and caps long gaps at four frames', () => {
  const after = (start, end) => {
    const active = signal(layer('gt2_fold'));
    render(active, picture(start));
    return render(active, { ...picture(7), frameNum: end });
  };
  assert.deepEqual(after(65535, 0), after(7, 8));
  assert.deepEqual(after(2, 100), after(2, 6));
  assert.ok(!after(2, 6).equals(after(2, 3)));
});

test('Slipstream and Time Crash discard old frames on bypass, replacement, resize and format changes', () => {
  for (const fx of ['gt2_slip', 'gt2_mosh']) {
    const m = layer(fx);
    const red = () => picture(1, 96, 48, 0x001f);
    const blue = () => picture(2, 96, 48, 0x7c00);
    const warmed = () => {
      const active = signal(m);
      render(active, red());
      return active;
    };
    assert.ok(!render(warmed(), blue()).equals(blue().pixels), fx + ' uses prior frames');
    const bypass = warmed();
    bypass.sync([{ ...m, enabled: false }]);
    assert.deepEqual(render(bypass, blue()), blue().pixels);
    bypass.sync([m]);
    assert.deepEqual(render(bypass, blue()), blue().pixels, fx + ' bypass');

    const replaced = warmed();
    replaced.sync([layer(fx, 2)]);
    assert.deepEqual(render(replaced, blue()), blue().pixels, fx + ' new ID');
    const reused = warmed();
    reused.sync([layer(fx === 'gt2_slip' ? 'gt2_mosh' : 'gt2_slip')]);
    assert.deepEqual(render(reused, blue()), blue().pixels, fx + ' new effect');

    // The new width and height have the same pixel count.
    const resized = picture(2, 128, 36, 0x7c00);
    assert.deepEqual(render(warmed(), resized), blue().pixels, fx + ' resize');
    const switched = warmed();
    const rgb24 = Buffer.alloc(96 * 48 * 3, 0x82);
    const expected = Buffer.from(rgb24);
    switched.process({ ...blue(), bpp: 1, pixels: rgb24 });
    assert.deepEqual(rgb24, expected);
    assert.deepEqual(render(switched, blue()), blue().pixels, fx + ' resume RGB555');
  }
});

function packet({ width, height, bpp, frameNum, pixels }) {
  const header = Buffer.alloc(16);
  header.write('PSXF');
  [width, height, bpp, frameNum].forEach((n, i) => header.writeUInt16LE(n, 4 + 2*i));
  header.writeUInt32LE(pixels.length, 12);
  return Buffer.concat([header, pixels]);
}

test('stream processing changes only the RGB555 body inside each shared WebSocket frame', () => {
  const active = signal(layer('gt2_chrome'));
  const packets = [packet(picture(5, 6, 6)), packet(picture(6)), packet(picture(7, 320, 224)),
    packet({ ...picture(8), bpp: 1, pixels: Buffer.alloc(96 * 48 * 3, 0x45) })];
  const incoming = Buffer.concat(packets);
  let next = 0;
  const decode = createVideoDecoder(frame => {
    const offset = [2, 4, 10, 4][next], original = packets[next++];
    const prefix = Buffer.from(frame.frame.subarray(0, offset));
    assert.equal(active.process(frame), frame.bpp === 0);
    assert.deepEqual(frame.frame.subarray(0, offset), prefix);
    assert.deepEqual(frame.frame.subarray(offset, offset + 16), original.subarray(0, 16));
    assert.deepEqual(frame.frame.subarray(offset + 16), frame.pixels);
    assert.equal(frame.pixels.equals(original.subarray(16)), frame.bpp !== 0);
  });
  for (let i = 0; i < incoming.length; i += 773) decode(incoming.subarray(i, i + 773));
  assert.equal(next, packets.length);
  assert.deepEqual(incoming, Buffer.concat(packets));
});

test('disconnecting clears feedback even when a new session reuses the same layer ID', () => {
  const feedback = layer('gt2_slip');
  const active = signal(feedback);
  const red = picture(1, 96, 48, 0x001f);
  const blue = () => picture(2, 96, 48, 0x7c00);
  assert.equal(active.process(red), true);
  assert.notDeepEqual(render(active, blue()), blue().pixels);
  active.sync([]);
  assert.equal(active.process(blue()), false);
  active.sync([feedback]);
  assert.deepEqual(render(active, blue()), blue().pixels);
});

test('invalid frames are ignored and the decoder resumes on the next valid picture', () => {
  const active = signal(...effects.map(layer));
  const short = Buffer.alloc(8, 0x27);
  active.process({ ...picture(2), pixels: short });
  active.process({ ...picture(2), height: 0, pixels: short });
  assert.deepEqual(short, Buffer.alloc(8, 0x27));
  const decoded = [];
  const decode = createVideoDecoder(frame => decoded.push(render(active, frame)));
  const header = packet(picture(3)).subarray(0, 16);
  for (const length of [0, 7, 0xffffffff]) {
    header.writeUInt32LE(length, 12);
    decode(header);
  }
  const good = packet(picture(4));
  decode(good.subarray(0, -1));
  assert.equal(decoded.length, 0);
  decode(good.subarray(-1));
  assert.equal(decoded.length, 1);
  assert.deepEqual(decoded[0], render(signal(...effects.map(layer)), picture(4)));
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buffers, full, split, locate, project, unpack15 } = require('../public/vram-map');

test('the monitor and inspector preserve all PS1 colors regardless of the mask bit', () => {
  const words = Uint16Array.from({ length: 65536 }, (_, i) => i);
  const expected = new Uint8ClampedArray(words.length * 4);
  for (const word of words) {
    expected[word * 4] = (word & 31) * 8;
    expected[word * 4 + 1] = (word >> 5 & 31) * 8;
    expected[word * 4 + 2] = (word >> 10 & 31) * 8;
    expected[word * 4 + 3] = 255;
  }
  const storage = new Uint8ClampedArray(expected.length + 8);
  const image = storage.subarray(4, -4);
  unpack15(words, image);
  assert.deepEqual(image, expected);
  assert.equal(storage[3] + storage.at(-1), 0);
});

test('synth layout reads only the two real 320 × 240 VRAM pages', () => {
  assert.deepEqual(buffers.map(b => b.rect), [
    { x: 0, y: 0, width: 320, height: 240 },
    { x: 0, y: 240, width: 320, height: 240 },
  ]);
  for (const [i, { rect }] of buffers.entries()) {
    assert.deepEqual(project(full, rect), [rect]);
    assert.deepEqual(project(split, rect), [{ ...rect, x: i * 320, y: 0 }]);
  }
  const atlas = { x: 320, y: 0, width: 640, height: 128 };
  assert.deepEqual(project(split, atlas), []);
  assert.deepEqual(project(full, atlas), [atlas]);
});

test('split-view pointer positions map to the exact physical words for the Inspector', () => {
  const bounds = { left: 15, top: 30, width: 1280, height: 720 };
  const at = (x, y, tile) => locate(split, bounds, { clientX: x + 15, clientY: y + 30 }, tile);
  assert.equal(at(80, 119), null); // above the image
  assert.equal(at(80, 600), null);
  assert.deepEqual(at(639, 599), { x: 319, y: 239, tile: split.tiles[0] });
  assert.deepEqual(at(640, 120), { x: 0, y: 240, tile: split.tiles[1] });
  assert.deepEqual(at(1279, 599), { x: 319, y: 479, tile: split.tiles[1] });
  // Dragging past the divider remains constrained to the original frame.
  assert.deepEqual(at(740, 120, split.tiles[0]), { x: 319, y: 0, tile: split.tiles[0] });
  assert.deepEqual(at(300, 599, split.tiles[1]), { x: 0, y: 479, tile: split.tiles[1] });
});

test('physical VRAM selections project onto both pages without including inactive texture data', () => {
  const box = { x: 300, y: 230, width: 60, height: 30 };
  assert.deepEqual(project(full, box), [box]);
  assert.deepEqual(project(split, box), [
    { x: 300, y: 230, width: 20, height: 10 },
    { x: 620, y: 0, width: 20, height: 20 },
  ]);
  const bounds = { left: 0, top: 0, width: 1324, height: 512 };
  assert.equal(locate(full, bounds, { clientX: 149, clientY: 220 }), null);
  assert.deepEqual(locate(full, bounds, { clientX: 1173, clientY: 511 }),
    { x: 1023, y: 511, tile: full.tiles[0] });
});

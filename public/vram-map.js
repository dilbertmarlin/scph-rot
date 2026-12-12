'use strict';

// The synth flips the display and draw pages every frame. Both also feed
// trails and RGB echo. Keep selections in physical VRAM coordinates in
// both views so the Inspector always reads the same words.
const VramMap = (() => {
  // The screen and the VRAM inspector decode the same PS1 color words.
  // Build once in native ImageData byte order, including both mask-bit states.
  const colors = new Uint32Array(65536);
  const rgba = new Uint8Array(colors.buffer);
  for (let word = 0; word < colors.length; word++) {
    rgba[word * 4] = (word & 31) << 3;
    rgba[word * 4 + 1] = ((word >>> 5) & 31) << 3;
    rgba[word * 4 + 2] = ((word >>> 10) & 31) << 3;
    rgba[word * 4 + 3] = 255;
  }
  function unpack15(words, image) {
    const pixels = new Uint32Array(image.buffer, image.byteOffset, image.byteLength / 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = colors[words[i]];
  }

  const buffers = ['A', 'B'].map((letter, i) => ({
    id: 'buffer' + letter,
    label: 'Buffer ' + letter,
    overlayLabel: 'BUFFER ' + letter + '   (0, ' + i * 240 + ')',
    overlayColor: '#c4d8fa',
    rect: { x: 0, y: i * 240, width: 320, height: 240 },
  }));
  const full = { width: 1024, height: 512, tiles: [{ x: 0, y: 0, width: 1024, height: 512, dx: 0, dy: 0 }] };
  const split = {
    width: 640, height: 240,
    tiles: buffers.map(({rect}, i) => ({ ...rect, dx: i * 320, dy: -rect.y })),
  };

  // Clip overlays at page boundaries before translating to monitor pixels.
  function project(view, box) {
    const boxes = [];
    for (const tile of view.tiles) {
      const x = Math.max(box.x, tile.x);
      const y = Math.max(box.y, tile.y);
      const width = Math.min(box.x + box.width, tile.x + tile.width) - x;
      const height = Math.min(box.y + box.height, tile.y + tile.height) - y;
      if (width > 0 && height > 0) boxes.push({ x: x + tile.dx, y: y + tile.dy, width, height });
    }
    return boxes;
  }

  // Ignore clicks in the letterbox. While dragging, clamp to the page
  // the user started on, even if the pointer crosses the visible seam.
  function locate(view, bounds, pointer, tile) {
    const scale = Math.min(bounds.width / view.width, bounds.height / view.height);
    if (!scale) return null;
    const x = Math.floor((pointer.clientX - bounds.left - (bounds.width - view.width * scale) / 2) / scale);
    const y = Math.floor((pointer.clientY - bounds.top - (bounds.height - view.height * scale) / 2) / scale);
    tile ??= view.tiles.find(t => x >= t.x + t.dx && x < t.x + t.dx + t.width &&
      y >= t.y + t.dy && y < t.y + t.dy + t.height);
    if (!tile) return null;
    return {
      x: Math.max(tile.x, Math.min(tile.x + tile.width - 1, x - tile.dx)),
      y: Math.max(tile.y, Math.min(tile.y + tile.height - 1, y - tile.dy)),
      tile,
    };
  }

  return { buffers, full, split, project, locate, unpack15 };
})();

if (typeof module !== 'undefined') module.exports = VramMap;

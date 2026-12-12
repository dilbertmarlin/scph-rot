'use strict';

const magic = Buffer.from('PSXF');
const headerSize = 16;

// Reserve both protocol headers up front. The decoder copies each incoming
// pixel only once, regardless of how many TCP chunks or browser tabs we get.
function allocateFrame(size, opcode) {
  const offset = size < 126 ? 2 : size < 65536 ? 4 : 10;
  const frame = Buffer.allocUnsafe(offset + size);
  frame[0] = 0x80 | opcode;
  frame[1] = offset === 2 ? size : offset === 4 ? 126 : 127;
  if (offset === 4) frame.writeUInt16BE(size, 2);
  if (offset === 10) {
    frame.writeUInt32BE(0, 2);
    frame.writeUInt32BE(size, 6);
  }
  return { frame, payload: frame.subarray(offset) };
}

function createVideoDecoder(onFrame) {
  const header = Buffer.allocUnsafe(headerSize);
  let received = 0, current = null;
  return function receive(chunk) {
    let pos = 0;
    while (pos < chunk.length) {
      if (!current) {
        const copied = chunk.copy(header, received, pos);
        pos += copied;
        received += copied;
        if (received < headerSize) return;
        const width = header.readUInt16LE(4), height = header.readUInt16LE(6);
        const bpp = header.readUInt16LE(8), frameNum = header.readUInt16LE(10);
        const size = header.readUInt32LE(12);
        if (header.indexOf(magic) !== 0 || !width || width > 1024 || !height || height > 512 ||
            size < width * height * (bpp === 0 ? 2 : 3) || size > 4 * 1024 * 1024) {
          // A malformed header can end with only part of the next magic.
          const start = header.indexOf(magic, 1);
          received = header.copy(header, 0, start < 0 ? headerSize - 3 : start);
          continue;
        }
        const { frame, payload } = allocateFrame(headerSize + size, 2);
        header.copy(payload);
        current = { width, height, bpp, frameNum, frame, pixels: payload.subarray(headerSize) };
        received = 0;
      }
      const copied = chunk.copy(current.pixels, received, pos);
      pos += copied;
      received += copied;
      if (received === current.pixels.length) {
        onFrame(current);
        current = null;
        received = 0;
      }
    }
  };
}

module.exports = { allocateFrame, createVideoDecoder };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { studioPair, releaseEmulatorPort } = require('../emulator-process');
const { createVideoDecoder } = require('../video-stream');

const config = {
  exe: 'C:\\PS1 Studio\\emulator\\pcsx-redux.exe',
  lua: 'C:\\PS1 Studio\\lua\\glitch_bridge.lua',
  port: 8080,
};
function processInfo(path, pid, parent) {
  return {
    ExecutablePath: path, ProcessId: pid, ParentProcessId: parent,
    CommandLine: '"' + path + '" -webserver -webserver-port 8080 -dofile "' + config.lua + '" -run -bios "openbios.bin"',
  };
}

test('recovering ownership requires the exact launcher, child, project bridge and port owner', () => {
  const launcher = processInfo(config.exe, 30, 10);
  const window = processInfo(config.exe.replace('.exe', '.main'), 40, 30);
  const processes = [launcher, window];
  const listeners = [40];
  assert.deepEqual(studioPair({ processes, listeners }, config), { launcher: 30, window: 40 });
  assert.equal(studioPair({ processes, listeners: [60] }, config), null);
  assert.equal(studioPair({ processes, listeners }, { ...config, port: 8081 }), null);
  assert.equal(studioPair({ processes, listeners }, { ...config, lua: 'other.lua' }), null);
  for (const other of [
    { ...window, ParentProcessId: 17 },
    { ...window, ExecutablePath: 'D:\\Another Installation\\pcsx-redux.main' },
    { ...window, CommandLine: window.CommandLine.replace('-run ', '-runner ') },
    { ...window, CommandLine: null },
  ]) assert.equal(studioPair({ processes: [launcher, other], listeners }, config), null);
});

test('launch replaces only the tracked tree or a verified orphan, and leaves a busy unknown listener alone', async () => {
  const child = { pid: 30, exitCode: null, signalCode: null, killed: false };
  const stopped = [];
  const stop = async pid => { stopped.push(pid); };
  await releaseEmulatorPort(config, child, { stop, busy: () => false, identify: assert.fail });
  assert.deepEqual(stopped, [30]);
  child.exitCode = 0;
  await assert.rejects(releaseEmulatorPort(config, child,
    { stop: assert.fail, busy: () => true, identify: () => null }),
    error => error.status === 409 && error.message.includes('8080'));
  let busy = true;
  await releaseEmulatorPort(config, child, {
    busy: () => busy, identify: () => ({ launcher: 51 }), stop: pid => { busy = false; stopped.push(pid); },
  });
  assert.deepEqual(stopped, [30, 51]);
  await releaseEmulatorPort(config, null, { stop: assert.fail, busy: () => false, identify: assert.fail });
});

function packet(width, height, frameNum, bpp = 0) {
  const pixels = width * height * (bpp === 0 ? 2 : 3);
  const p = Buffer.alloc(16 + pixels, frameNum & 255);
  p.write('PSXF');
  [width, height, bpp, frameNum].forEach((v, i) => p.writeUInt16LE(v, 4 + i * 2));
  p.writeUInt32LE(pixels, 12);
  return p;
}

test('arbitrary TCP chunk boundaries yield exact PSXF packets and shared browser frames at all WebSocket lengths', () => {
  const packets = [packet(1, 1, 0), packet(16, 16, 1, 1), packet(320, 240, 65535), packet(640, 480, 0, 1)];
  const frames = [];
  const decode = createVideoDecoder(value => frames.push(value));
  const stream = Buffer.concat(packets);
  let offset = 0;
  for (const size of [1, 1, 2, 11, 1, 1, 4, 12, 64000, 51200]) {
    decode(stream.subarray(offset, offset + size));
    offset += size;
  }
  decode(stream.subarray(offset));
  assert.equal(frames.length, packets.length);
  frames.forEach(({ frame, pixels, frameNum }, i) => {
    const packet = packets[i];
    const prefix = [2, 4, 10, 10][i];
    assert.equal(frameNum, packet.readUInt16LE(10));
    assert.equal(frame[0], 0x82);
    assert.equal(frame[1], prefix === 2 ? packet.length : prefix === 4 ? 126 : 127);
    if (prefix === 4) assert.equal(frame.readUInt16BE(2), packet.length);
    if (prefix === 10) assert.equal(frame.readBigUInt64BE(2), BigInt(packet.length));
    assert.deepEqual(frame.subarray(prefix), packet);
    assert.deepEqual(pixels, packet.subarray(16));
    assert.equal(frame.buffer, pixels.buffer);
  });
});

test('oversized, truncated and noisy frame headers recover even with split magic', () => {
  const frames = [];
  const decode = createVideoDecoder(v => frames.push(v));
  const bad = packet(10, 10, 1).subarray(0, 16);
  bad.writeUInt32LE(0xffffffff, 12);
  decode(bad);
  bad.writeUInt32LE(1, 12);
  decode(bad);
  const good = packet(8, 8, 42);
  decode(Buffer.concat([Buffer.alloc(13), good.subarray(0, 3)]));
  for (const b of good.subarray(3)) decode(Buffer.from([b]));
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0].pixels, good.subarray(16));
});

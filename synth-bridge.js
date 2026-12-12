'use strict';

// Wire order skips audio telemetry (words 21–25 of the PS1 control block).
const legacyCount = 7;
const fields = [
  ['mode', 0, 6], ['speed', 0, 100], ['warp', 0, 100], ['symmetry', 3, 16],
  ['hue', 0, 255], ['trails', 0, 100], ['response', 0, 100],
  ...['tear', 'drop', 'crush', 'slip', 'splice', 'echo'].map(name => [name, 0, 100]),
  ...Array.from({ length: 8 }, (_, i) => ['route' + (i + 1)]),
];
const extrasOff = Object.fromEntries(fields.slice(legacyCount).map(([key]) => [key, 0]));

function validValue(value, index) {
  if (!Number.isInteger(value)) return false;
  const [, lo, hi] = fields[index];
  if (lo !== undefined) return value >= lo && value <= hi;
  if (value === 0) return true;
  // An enabled route packs source, target and signed depth (biased by 100).
  const source = Math.floor(value / 100000);
  const target = Math.floor(value / 1000) % 100;
  return source >= 1 && source <= 4 && target >= 1 && target <= 11 && value % 1000 <= 200;
}

function supported(patch) {
  return !!patch && Object.keys(patch).length === fields.length &&
    fields.every(([key], i) => validValue(patch[key], i));
}

function legacy(patch) {
  return !!patch && patch.mode <= 4 && Object.keys(patch).length === legacyCount &&
    fields.slice(0, legacyCount).every(([key], i) => validValue(patch[key], i));
}

function createSynthBridge({ sendControlToLua, pcsxLua, stopAllEffects, resetToClean }) {
  // Each WebSocket message must produce at most one line on the Lua stream.
  function forwardControl(line) {
    if (/[\r\n]/.test(line)) return;
    let msg = line.trim();
    if (!msg) return;
    if (msg.startsWith('SYN')) {
      const parts = msg.split(' ');
      if (parts.shift() !== 'SYN' || (parts.length !== legacyCount && parts.length !== fields.length)) return;
      if (!parts.every((part, i) => /^[0-9]{1,6}$/.test(part) && validValue(Number(part), i))) return;
      // A SYN1 Lua script must ignore even legacy packets from this host.
      if (parts.length === legacyCount) msg += ' 0'.repeat(fields.length - legacyCount);
    }
    sendControlToLua(msg);
    return msg;
  }

  async function set(body) {
    if (body && Object.keys(body).length === legacyCount) body = { ...body, ...extrasOff };
    if (!supported(body)) {
      return { status: 400, data: { ok: false, error: 'Expected 7 or 21 valid integer synth controls.' } };
    }
    const result = await pcsxLua('scene3d_synth2', body);
    if (result.status === 404 || (result.ok && !supported(result.data?.synth))) {
      return { status: 409, data: { ok: false, error: 'Start the updated built-in 3D scene to use Video Synth.' } };
    }
    return result;
  }

  // Only explicit Stop All and Reset to Clean exit the synth. Replacing
  // effects and undoing edits may also stop the rack, but keep the picture.
  async function exit() {
    await pcsxLua('scene3d_synth2', { stopSynth: 1 }).catch(() => {});
  }

  async function stop() {
    await stopAllEffects();
    await exit();
  }

  async function reset(slot) {
    const restored = await resetToClean(slot);
    // The restored checkpoint can itself contain an active synth.
    if (restored.ok) await exit();
    return restored;
  }

  return { supported, legacy, forwardControl, set, stop, reset };
}

module.exports = { createSynthBridge };

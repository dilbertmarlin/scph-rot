'use strict';

// In wire order, matching words 14–20 in the homebrew's scene control block.
const fields = [
  ['mode', 0, 4], ['speed', 0, 100], ['warp', 0, 100], ['symmetry', 3, 16],
  ['hue', 0, 255], ['trails', 0, 100], ['response', 0, 100],
];

function validValues(values) {
  return values.length === fields.length && fields.every(([, lo, hi], i) =>
    Number.isInteger(values[i]) && values[i] >= lo && values[i] <= hi);
}

function createSynthBridge({ sendControlToLua, pcsxLua, stopAllEffects, resetToClean }) {
  // Each WebSocket message must produce at most one line on the Lua stream.
  function forwardControl(line) {
    if (/[\r\n]/.test(line)) return;
    const msg = line.trim();
    if (!msg) return;
    if (msg.startsWith('SYN')) {
      if (!/^SYN(?: [0-9]{1,3}){7}$/.test(msg) ||
          !validValues(msg.split(' ').slice(1).map(Number))) return;
    }
    sendControlToLua(msg);
    return msg;
  }

  async function set(body) {
    if (!body || Object.keys(body).length !== fields.length ||
        !validValues(fields.map(([key]) => body[key]))) {
      return { status: 400, data: { ok: false, error: 'Expected seven integer synth controls in range.' } };
    }
    const result = await pcsxLua('scene3d_synth', body);
    if (result.status === 404 || (result.ok && !result.data?.synth)) {
      return { status: 409, data: { ok: false, error: 'Start the updated built-in 3D scene to use Video Synth.' } };
    }
    return result;
  }

  // Only explicit Stop All and Reset to Clean exit the synth. Replacing
  // effects and undoing edits may also stop the rack, but keep the picture.
  async function exit() {
    await pcsxLua('scene3d_set', { stopSynth: 1 }).catch(() => {});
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

  return { forwardControl, set, stop, reset };
}

module.exports = { createSynthBridge };

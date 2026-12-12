'use strict';

const routing = require('./public/synth-routing');
// Wire order skips audio telemetry (words 8–12 of the SYN4 control block).
const legacyCount = 7;
const fields = [
  ['mode', 1, 11], ['speed', 0, 100], ['warp', 0, 100], ['symmetry', 3, 16],
  ['hue', 0, 255], ['trails', 0, 100], ['response', 0, 100],
  ...['tear', 'drop', 'crush', 'slip', 'splice', 'echo'].map(name => [name, 0, 100]),
  ...Array.from({ length: 8 }, (_, i) => ['route' + (i + 1)]),
];
const extrasOff = Object.fromEntries(fields.slice(legacyCount).map(([key]) => [key, 0]));
const baseCount = fields.length;
fields.push(...routing.controls);

function validValue(value, index) {
  if (!Number.isInteger(value)) return false;
  const [, lo, hi] = fields[index];
  if (lo !== undefined) return value >= lo && value <= hi;
  if (value === 0) return true;
  return !!routing.decode(value);
}

function supported(patch) {
  const count = patch && Object.keys(patch).length;
  return (count === baseCount || count === fields.length) &&
    fields.slice(0, count).every(([key], i) => validValue(patch[key], i));
}

// Only the standalone program publishes a top-level patch. The older
// combined binaries may still be present in an emulator or a bookmark.
function readStatus(lua) {
  const synth = supported(lua.synth) ? lua.synth : null;
  const scene3d = synth || !lua.scene3d?.active ? { active: false } : { ...lua.scene3d };
  const old = scene3d.legacySynth || scene3d.synth;
  delete scene3d.synth;
  delete scene3d.legacySynth;
  if (scene3d.active && old && (supported(old) ||
      (old.mode <= 4 && Object.keys(old).length === legacyCount &&
        fields.slice(0, legacyCount).every(([key], i) => validValue(old[key], i))))) {
    scene3d.legacySynth = old;
  }
  return { synth, scene3d };
}

function createSynthBridge({ sendControlToLua, pcsxLua, stopAllEffects, resetToClean, isActive }) {
  // Each WebSocket message must produce at most one line on the Lua stream.
  function forwardControl(line) {
    if (/[\r\n]/.test(line)) return;
    let msg = line.trim();
    if (!msg) return;
    if (msg.startsWith('SYN')) {
      if (!isActive()) return;
      const parts = msg.split(' ');
      if (parts.shift() !== 'SYN' || ![legacyCount, baseCount, fields.length].includes(parts.length)) return;
      if (!parts.every((part, i) => /^[0-9]{1,6}$/.test(part) && validValue(Number(part), i))) return;
      // Short patches explicitly clear all previous damage and routing.
      if (parts.length === legacyCount) msg += ' 0'.repeat(baseCount - legacyCount);
    }
    sendControlToLua(msg);
    return msg;
  }

  async function set(body) {
    if (body && Object.keys(body).length === legacyCount) body = { ...body, ...extrasOff };
    if (!supported(body)) {
      return { status: 400, data: { ok: false, error: 'Expected 7, 21 or 37 valid integer synth controls.' } };
    }
    const result = await pcsxLua('synth_set', body);
    if (result.status === 404 || (result.ok && !supported(result.data?.synth))) {
      return { status: 409, data: { ok: false, error: 'Start Video Synth to use these controls.' } };
    }
    return result;
  }

  // Only explicit Stop All and Reset to Clean clear native FX and routes.
  // Replacing rack modules and undoing edits must keep the entire patch.
  async function clearEffects() {
    const result = await pcsxLua('synth_set', { stopSynth: 1 });
    if (!result.ok || !supported(result.data?.synth)) throw new Error('Could not clear Video Synth effects.');
  }

  async function stop() {
    await stopAllEffects();
    if (isActive()) await clearEffects();
  }

  async function reset(slot) {
    // Emergency recovery can restart Redux and clear the cached status.
    const wasActive = isActive();
    const restored = await resetToClean(slot);
    if (restored.ok && wasActive) await clearEffects();
    return restored;
  }

  return { supported, readStatus, forwardControl, set, stop, reset };
}

module.exports = { createSynthBridge };

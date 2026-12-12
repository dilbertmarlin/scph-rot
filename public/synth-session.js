'use strict';

// Only the standalone program exposes a writable patch. Older saved states
// still need the synth display and memory map while they are on screen.
const SynthSession = (() => {
  function read(data) {
    const native = data.connected && (data.synth || data.lua?.synth);
    const scene = data.connected && (data.scene3d?.active ? data.scene3d : data.lua?.scene3d);
    const patch = native || (data.connected && data.lua?.legacySynth) || (scene?.active && (scene.legacySynth || scene.synth));
    const modern = !!patch && Number.isInteger(patch.echo) && Number.isInteger(patch.route8);
    const oldHost = data.synthSupported !== 4;
    const mode = Number.isInteger(patch?.mode) && patch.mode > 0 && patch.mode <= (native && !oldHost ? 11 : modern ? 6 : 4)
      ? patch.mode : 0;
    const full = !!(native && mode && modern && !oldHost);
    // Mode 3 meant Wave Terrain on SYN1. Never label it Julia Bloom.
    const upgrade = oldHost ? 'host' : mode && !full ? 'legacy' : '';
    return { patch, mode, full, upgrade, oldPattern: !modern && mode === 3 };
  }

  function canChoose(session, target) {
    return !session.upgrade && Number.isInteger(target) && target >= 1 && target <= 11;
  }

  return { read, canChoose };
})();
if (typeof module !== 'undefined') module.exports = SynthSession;

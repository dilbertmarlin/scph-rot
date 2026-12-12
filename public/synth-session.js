'use strict';

// The picture and the controls have different requirements. A running SYN1
// scene is a synth, even when this host cannot write its control block.
const SynthSession = (() => {
  function read(data) {
    const scene = data.connected && (data.scene3d?.active ? data.scene3d : data.lua?.scene3d);
    const patch = scene?.active && (scene.synth || scene.legacySynth);
    const modern = !!patch && Number.isInteger(patch.echo) && Number.isInteger(patch.route8);
    const oldHost = data.synthSupported !== 2;
    const full = modern && !oldHost;
    const basic = data.synthSupported === true && !!scene?.synth && !modern;
    const mode = Number.isInteger(patch?.mode) && patch.mode > 0 && patch.mode <= (modern ? 6 : 4)
      ? patch.mode : 0;
    const upgrade = oldHost ? 'host' : scene?.active && !full ? 'scene' : '';
    return { patch, mode, full, basic, upgrade, oldPattern: !modern && mode === 3 };
  }

  function canChoose(session, target) {
    if (!session.upgrade) return true;
    // Mode 3 meant Wave Terrain on SYN1. Never label it Julia Bloom.
    return session.basic && [0, 1, 2, 4].includes(target);
  }

  return { read, canChoose };
})();
if (typeof module !== 'undefined') module.exports = SynthSession;

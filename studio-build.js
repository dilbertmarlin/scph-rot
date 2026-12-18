'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Snapshot the files an already running Node or PCSX process cannot reload.
// The browser fetches its own UI on navigation. User settings are not code.
const hostModules = ['package.json', 'studio-build.js', 'server.js', 'synth-bridge.js', 'profiles.js', 'emulator-process.js',
  'video-stream.js', 'rack.js', 'analyze.js', 'studio-store.js', 'surfaces.js', 'disc-identity.js', 'platform.js',
  'backup.js', 'ape-escape.js', 'doa-texture.js', 'profile-textures.js', 'texture-roll.js', 'public/preferences.js', 'public/gpu-effects.js', 'public/gt2-signal.js',
  'public/studio-core.js', 'public/chaos-effects.js'];

function studioBuild() {
  const hash = crypto.createHash('sha256');
  for (const file of [...hostModules, 'public/vram-map.js', 'public/synth-routing.js', 'public/quick-effects.js',
    'lua/glitch_bridge.lua', 'homebrew/scene3d.exe', 'homebrew/synth.exe']) {
    const full = path.join(__dirname, file);
    hash.update(file);
    if (fs.existsSync(full)) hash.update(fs.readFileSync(full));
  }
  return hash.digest('hex').slice(0, 16);
}

module.exports = { hostModules, studioBuild };

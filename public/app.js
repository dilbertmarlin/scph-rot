/**
 * SCPH-ROT - 60 FPS WebSocket Video Engine & Interactive 3D PS1 Controller
 */

const VRAM_W = VramMap.full.width;
const VRAM_H = VramMap.full.height;

const BAYER4 = [
  [-4,  0, -3,  1],
  [ 2, -2,  3, -1],
  [-3,  1, -4,  0],
  [ 3, -1,  2, -2],
];

const app = {
  connected: false,
  scene3dActive: false,
  defaultBios: '',
  gamesDir: '',
  gamesLibrary: [],
  gamesLoadedOnce: false,
  viewMode: 'screen',
  targetKind: 'screen',
  targetRect: { x: 0, y: 0, width: 320, height: 240 },
  smartRegions: {
    screen:     { x: 0,   y: 0, width: 320, height: 240 },
    ground:     { x: 320, y: 0, width: 128, height: 128 },
    house:      { x: 448, y: 0, width: 128, height: 128 },
    trees:      { x: 576, y: 0, width: 128, height: 128 },
    mountain:   { x: 704, y: 0, width: 256, height: 128 },
    textures:   { x: 320, y: 0, width: 640, height: 128 },
    palettes:   { x: 0,   y: 480, width: 1024, height: 32 },
    everything: { x: 0,   y: 0, width: 1024, height: 512 },
  },
  fxMode: 'feedback',
  shapeMode: 'add',
  shapeTarget: 'safe',
  circuitSubtab: 'gpu',
  circuitGpuFx: 'tpage_hijack',
  circuitSpuFx: 'reverb_cavern',
  circuitWave: 'sine',
  circuitVramFx: 'hsync_tear',
  organMode: 'replace',
  organs: [],
  circuitModules: [],
  circuitTr1Modes: [],
  circuitDoaModes: [],
  circuitGermsModes: [],
  circuitRecipes: [],
  circuitTabOpen: false,
  extAudio: {
    active: false,
    starting: false,
    mode: 'off',
    ctx: null,
    analyser: null,
    gainNode: null,
    audioEl: null,
    objectUrl: '',
    trackName: '',
    seeking: false,
    stream: null,
    rafId: 0,
    synthTimer: null,
    data: null,
    bassAvg: 0.12,
    lastBeatAt: 0,
    beatEnv: 0,
    lastSentAt: 0,
    selectedBand: 'bass',
    draggingCanvas: false,
    bands: {
      bass: { freq: 75,   widthOct: 1.8, thresh: 0.22 },
      mid:  { freq: 800,  widthOct: 2.2, thresh: 0.20 },
      high: { freq: 5800, widthOct: 1.8, thresh: 0.18 },
    },
  },
  profile: null,
  profileId: '',
  profileSig: '',
  currentGame: null,
  savestates: [],
  ssFilter: 'current',
  ssDrawerTab: 'bookmarks',
  warps: [],
  warping: false,
  imgFit: 'stretch',
  imgSource: null,
  imgBuffer: null,
  imgName: 'My Image',
  vramBusy: false,
  lastRescueCount: 0,
  autoDetectedOnce: false,
  // 60 FPS WebSocket & live camera state
  ws: null,
  wsFrames: 0,
  displayFps: 0,
  cam: {
    x: 0, y: -235, z: -180,
    yaw: 0, pitch: 72,
    autoOrbit: 0,
    vertJitter: 0, uvWarp: 0, colorTint: 0,
  },
  tr1: {
    wallMelt: 0,
    worldWave: 0,
    lightBias: 0,
    laraWarp: 0,
    headScale: 100,
    propWarp: 0,
    lightPulse: 0,
  },
  doa: {
    p1Warp: 0,
    p2Warp: 0,
    skelStretch: 0,
    bodyScale: 100,
    limbScale: 100,
    lightBias: 0,
    arenaWave: 0,
    neonLights: 0,
  },
  germs: {
    archMelt: 0,
    cityWave: 0,
    propWarp: 0,
    skyWarp: 0,
    lightBias: 0,
    fovShift: 0,
    acidFog: 0,
    giantProps: 0,
  },
  rackSig: '',
  rackDragging: false,
  keysDown: new Set(),
  lastPadMask: 0,
  padConnectedId: '',
};

const $ = (id) => document.getElementById(id);

function notify(msg, level = 'ok') {
  $('toastMsg').textContent = msg;
  const dot = $('toastDot');
  dot.className = 'status-pill-dot' + (level === 'warn' ? ' warn' : level === 'err' ? ' err' : '');
  const logEl = $('advLog');
  const row = document.createElement('div');
  row.textContent = `[${new Date().toTimeString().slice(0, 8)}] ${msg}`;
  logEl.prepend(row);
  while (logEl.children.length > 40) logEl.removeChild(logEl.lastChild);
}

async function api(url, body = null, method = null) {
  const session = app.sessionId;
  const opts = { method: method || (body !== null ? 'POST' : 'GET'), headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  if (opts.method !== 'GET' && session === app.sessionId) window.Studio?.onAction(url, body, data);
  return data;
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// =========================================================================
// TRUE 60 FPS WEBSOCKET RAW GPU VIDEO RECEIVER (<canvas id="screenCanvas">)
// =========================================================================
const screenCanvas = $('screenCanvas');
const screenCtx = screenCanvas.getContext('2d', { alpha: false });
let screenImgData = screenCtx.createImageData(320, 240);

function renderRawPs1Frame(arrayBuf) {
  if (arrayBuf.byteLength < 16) return;
  const dv = new DataView(arrayBuf);
  // Check 'PSXF'
  if (dv.getUint8(0) !== 0x50 || dv.getUint8(1) !== 0x53 || dv.getUint8(2) !== 0x58 || dv.getUint8(3) !== 0x46) return;

  const w = dv.getUint16(4, true);
  const h = dv.getUint16(6, true);
  const bpp = dv.getUint16(8, true);
  const dataLen = dv.getUint32(12, true);
  if (!w || !h || w > 1024 || h > 512 || arrayBuf.byteLength < 16 + dataLen ||
      dataLen < w * h * (bpp === 0 ? 2 : 3)) return;

  if (screenCanvas.width !== w || screenCanvas.height !== h) {
    screenCanvas.width = w;
    screenCanvas.height = h;
    screenImgData = screenCtx.createImageData(w, h);
  }

  const dst = screenImgData.data;
  const pxCount = w * h;

  if (bpp === 0) {
    VramMap.unpack15(new Uint16Array(arrayBuf, 16, pxCount), dst);
  } else {
    // 24-bit RGB888 (3 bytes/px)
    const u8 = new Uint8Array(arrayBuf, 16, Math.min(pxCount * 3, dataLen));
    for (let i = 0, j = 0; i < u8.length; i += 3, j += 4) {
      dst[j]     = u8[i];
      dst[j + 1] = u8[i + 1];
      dst[j + 2] = u8[i + 2];
      dst[j + 3] = 255;
    }
  }

  screenCtx.putImageData(screenImgData, 0, 0);
  if (!screenCanvas.classList.contains('loaded')) {
    screenCanvas.classList.add('loaded');
    $('screenPlaceholder').classList.add('hidden');
  }
  app.wsFrames++;
  window.CaptureStudio?.onFrame?.();
}

function connectVideoWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws/video`);
  ws.binaryType = 'arraybuffer';
  app.ws = ws;
  ws.onopen = () => { app.lastPadMask = -1; };

  ws.onmessage = (ev) => {
    if (ev.data instanceof ArrayBuffer) {
      renderRawPs1Frame(ev.data);
    }
  };
  ws.onclose = () => {
    setTimeout(connectVideoWebSocket, 1000);
  };
  ws.onerror = () => {
    ws.close();
  };
}

// Live 60 FPS counter update
setInterval(() => {
  app.displayFps = app.wsFrames;
  app.wsFrames = 0;
  $('fpsBadge').textContent = app.connected ? `${app.displayFps} FPS` : '-- FPS';
}, 1000);

// =========================================================================
// 60 FPS ZERO-LATENCY 3D CAMERA & HARDWARE FX PUMP
// =========================================================================
function sendCamToPs1(resetGeom = 0) {
  if (!app.scene3dActive || !app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const c = app.cam;
  const line = `CAM ${Math.round(c.x)} ${Math.round(c.y)} ${Math.round(c.z)} ${Math.round(c.yaw)} ${Math.round(c.pitch)} ${c.autoOrbit ? 1 : 0} ${c.vertJitter} ${c.uvWarp} ${c.colorTint} ${resetGeom}`;
  app.ws.send(line);
}

function sendTr1SlidersToPs1() {
  if (!app.connected || app.profileId !== 'tomb_raider_1') return;
  const t = app.tr1;
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(`TR1 ${Math.round(t.wallMelt)} ${Math.round(t.worldWave)} ${Math.round(t.lightBias)} ${Math.round(t.laraWarp)} ${Math.round(t.headScale)} ${Math.round(t.propWarp)} ${t.lightPulse ? 1 : 0}`);
  } else {
    api('/api/tr1/sliders', t).catch(() => {});
  }
}

function resetTr1SlidersUI(sendReset = false) {
  Object.assign(app.tr1, { wallMelt: 0, worldWave: 0, lightBias: 0, laraWarp: 0, headScale: 100, propWarp: 0, lightPulse: 0 });
  if ($('tr1WallMelt')) {
    $('tr1WallMelt').value = 0;
    $('tr1WorldWave').value = 0;
    $('tr1LightBias').value = 0;
    $('tr1LaraWarp').value = 0;
    $('tr1HeadScale').value = 100;
    $('tr1PropWarp').value = 0;
    $('chkTr1LightPulse').checked = false;
  }
  syncSliderLabels();
  if (sendReset && app.connected && app.profileId === 'tomb_raider_1') {
    sendTr1SlidersToPs1();
    api('/api/tr1/sliders', { reset: 1 }).catch(() => {});
  }
}

function sendDoaSlidersToPs1() {
  if (!app.connected || app.profileId !== 'dead_or_alive') return;
  const d = app.doa;
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(`DOA ${Math.round(d.p1Warp)} ${Math.round(d.p2Warp)} ${Math.round(d.skelStretch)} ${Math.round(d.bodyScale)} ${Math.round(d.limbScale)} ${Math.round(d.lightBias)} ${d.arenaWave ? 1 : 0} ${d.neonLights ? 1 : 0}`);
  } else {
    api('/api/doa/sliders', d).catch(() => {});
  }
}

function resetDoaSlidersUI(sendReset = false) {
  Object.assign(app.doa, { p1Warp: 0, p2Warp: 0, skelStretch: 0, bodyScale: 100, limbScale: 100, lightBias: 0, arenaWave: 0, neonLights: 0 });
  if ($('doaP1Warp')) {
    $('doaP1Warp').value = 0;
    $('doaP2Warp').value = 0;
    $('doaSkelStretch').value = 0;
    $('doaBodyScale').value = 100;
    $('doaLimbScale').value = 100;
    $('doaLightBias').value = 0;
    $('chkDoaArenaWave').checked = false;
    $('chkDoaNeonLights').checked = false;
  }
  syncSliderLabels();
  if (sendReset && app.connected && app.profileId === 'dead_or_alive') {
    sendDoaSlidersToPs1();
    api('/api/doa/sliders', { reset: 1 }).catch(() => {});
  }
}

function sendGermsSlidersToPs1() {
  if (!app.connected || app.profileId !== 'germs') return;
  const g = app.germs;
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(`GERMS ${Math.round(g.archMelt)} ${Math.round(g.cityWave)} ${Math.round(g.propWarp)} ${Math.round(g.skyWarp)} ${Math.round(g.lightBias)} ${Math.round(g.fovShift)} ${g.acidFog ? 1 : 0} ${g.giantProps ? 1 : 0}`);
  } else {
    api('/api/germs/sliders', g).catch(() => {});
  }
}

function resetGermsSlidersUI(sendReset = false) {
  Object.assign(app.germs, { archMelt: 0, cityWave: 0, propWarp: 0, skyWarp: 0, lightBias: 0, fovShift: 0, acidFog: 0, giantProps: 0 });
  if ($('germsArchMelt')) {
    $('germsArchMelt').value = 0;
    $('germsCityWave').value = 0;
    $('germsPropWarp').value = 0;
    $('germsSkyWarp').value = 0;
    $('germsLightBias').value = 0;
    $('germsFovShift').value = 0;
    $('chkGermsAcidFog').checked = false;
    $('chkGermsGiantProps').checked = false;
  }
  syncSliderLabels();
  if (sendReset && app.connected && app.profileId === 'germs') {
    sendGermsSlidersToPs1();
    api('/api/germs/sliders', { reset: 1 }).catch(() => {});
  }
}

// 60 FPS WASD + Xbox/Gamepad Controller Bridge (drives PS1 games & 3D scene!)
function sendPadMaskToPs1(mask) {
  mask = mask & 0xFFFF;
  if (mask === app.lastPadMask) return;
  app.lastPadMask = mask;
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(`PAD ${mask}`);
  }
  // Highlight live button test pills when Controller Settings drawer is open
  if ($('settingsDrawer').open) {
    document.querySelectorAll('#padLivePills .pad-btn-pill').forEach((el) => {
      const bit = Number(el.dataset.bit);
      el.classList.toggle('pressed', (mask & (1 << bit)) !== 0);
    });
  }
}

let gamepadAvailable = !!navigator.getGamepads;
function pollGamepadAndCamera() {
  // 1. Poll browser Gamepad API (Xbox / PlayStation / USB / Bluetooth controllers)
  let pads = [];
  if (gamepadAvailable) {
    try { pads = navigator.getGamepads(); }
    catch {
      gamepadAvailable = false;
      $('padStatusSub').textContent = 'Gamepad access is unavailable. Keyboard controls are still available.';
    }
  }
  let gp = null;
  for (let i = 0; i < pads.length; i++) {
    if (pads[i] && pads[i].connected) { gp = pads[i]; break; }
  }

  const gpId = gp ? gp.id : '';
  if (gpId !== app.padConnectedId) {
    app.padConnectedId = gpId;
    $('padDot').classList.toggle('connected', Boolean(gp));
    if (gp) {
      $('padStatusTitle').textContent = `Connected: ${gp.id}`;
      $('padStatusSub').textContent = 'Ready! Your controller drives PS1 Port 1 (and 3D scene camera sticks) at 60 FPS.';
      notify(`Controller connected: ${gp.id}`);
    } else {
      $('padStatusTitle').textContent = 'No Controller Detected Yet';
      $('padStatusSub').textContent = 'Connect your Xbox controller (USB or Bluetooth) and press A / Start to activate.';
    }
  }

  // 2. Drive PS1 Gamepad Port 1 (when enabled)
  let mask = 0;
  if (gp && $('chkPadEnabled').checked) {
    const b = gp.buttons;
    const pressed = (idx) => Boolean(b[idx] && (b[idx].pressed || b[idx].value > 0.35));
    const swapAB = $('chkSwapAB').checked;
    const stickToDpad = $('chkStickToDpad').checked;

    // Standard Xbox -> PS1 Mapping (indices match PCSX-Redux pad.cc)
    if (pressed(8))  mask |= (1 << 0);  // View/Back -> SELECT
    if (pressed(10)) mask |= (1 << 1);  // L3
    if (pressed(11)) mask |= (1 << 2);  // R3
    if (pressed(9))  mask |= (1 << 3);  // Menu/Start -> START
    if (pressed(12)) mask |= (1 << 4);  // D-Pad UP
    if (pressed(15)) mask |= (1 << 5);  // D-Pad RIGHT
    if (pressed(13)) mask |= (1 << 6);  // D-Pad DOWN
    if (pressed(14)) mask |= (1 << 7);  // D-Pad LEFT
    if (pressed(6))  mask |= (1 << 8);  // LT -> L2
    if (pressed(7))  mask |= (1 << 9);  // RT -> R2
    if (pressed(4))  mask |= (1 << 10); // LB -> L1
    if (pressed(5))  mask |= (1 << 11); // RB -> R1
    if (pressed(3))  mask |= (1 << 12); // Y -> TRIANGLE
    if (pressed(swapAB ? 0 : 1)) mask |= (1 << 13); // B -> CIRCLE
    if (pressed(swapAB ? 1 : 0)) mask |= (1 << 14); // A -> CROSS
    if (pressed(2))  mask |= (1 << 15); // X -> SQUARE

    if (stickToDpad && !app.scene3dActive && gp.axes && gp.axes.length >= 2) {
      const lx = gp.axes[0] || 0;
      const ly = gp.axes[1] || 0;
      if (ly < -0.35) mask |= (1 << 4); // UP
      if (ly >  0.35) mask |= (1 << 6); // DOWN
      if (lx < -0.35) mask |= (1 << 7); // LEFT
      if (lx >  0.35) mask |= (1 << 5); // RIGHT
    }
  }

  // Optional Keyboard-to-PS1 Play Mode (for retail PS1 games)
  if (!app.scene3dActive && !VideoSynth.active() && $('chkKbPlay').checked && app.keysDown.size > 0) {
    if (app.keysDown.has('ArrowUp'))    mask |= (1 << 4);
    if (app.keysDown.has('ArrowRight')) mask |= (1 << 5);
    if (app.keysDown.has('ArrowDown'))  mask |= (1 << 6);
    if (app.keysDown.has('ArrowLeft'))  mask |= (1 << 7);
    if (app.keysDown.has('KeyX'))       mask |= (1 << 14); // Cross
    if (app.keysDown.has('KeyD'))       mask |= (1 << 13); // Circle
    if (app.keysDown.has('KeyZ'))       mask |= (1 << 15); // Square
    if (app.keysDown.has('KeyS'))       mask |= (1 << 12); // Triangle
    if (app.keysDown.has('KeyQ'))       mask |= (1 << 10); // L1
    if (app.keysDown.has('KeyE'))       mask |= (1 << 11); // R1
    if (app.keysDown.has('KeyA'))       mask |= (1 << 8);  // L2
    if (app.keysDown.has('KeyW'))       mask |= (1 << 9);  // R2
    if (app.keysDown.has('Enter'))      mask |= (1 << 3);  // Start
    if (app.keysDown.has('Backspace'))  mask |= (1 << 0);  // Select
  }

  sendPadMaskToPs1(mask);

  // 3. Drive 3D Test Scene Camera (WASD + Xbox Left/Right thumbsticks!)
  if (app.scene3dActive && !VideoSynth.active()) {
    const speed = 7;
    const turnSpeed = 14;
    let moved = false;

    const rad = (app.cam.yaw * Math.PI * 2) / 4096;
    const fx = Math.sin(rad);
    const fz = Math.cos(rad);
    const rx = Math.cos(rad);
    const rz = -Math.sin(rad);

    if (app.keysDown.has('KeyW') || app.keysDown.has('ArrowUp'))    { app.cam.x += fx * speed; app.cam.z += fz * speed; moved = true; }
    if (app.keysDown.has('KeyS') || app.keysDown.has('ArrowDown'))  { app.cam.x -= fx * speed; app.cam.z -= fz * speed; moved = true; }
    if (app.keysDown.has('KeyD'))                                   { app.cam.x += rx * speed; app.cam.z += rz * speed; moved = true; }
    if (app.keysDown.has('KeyA'))                                   { app.cam.x -= rx * speed; app.cam.z -= rz * speed; moved = true; }
    if (app.keysDown.has('ArrowRight'))                             { app.cam.yaw = (app.cam.yaw + turnSpeed) & 4095; moved = true; }
    if (app.keysDown.has('ArrowLeft'))                              { app.cam.yaw = (app.cam.yaw - turnSpeed) & 4095; moved = true; }
    if (app.keysDown.has('KeyE'))                                   { app.cam.y = Math.max(-850, app.cam.y - 6); moved = true; }
    if (app.keysDown.has('KeyQ'))                                   { app.cam.y = Math.min(-60, app.cam.y + 6); moved = true; }

    // Xbox controller twin-stick 3D flight!
    if (gp && $('chkPadEnabled').checked && gp.axes) {
      const dz = (v) => (Math.abs(v) > 0.16 ? v : 0);
      const lx = dz(gp.axes[0] || 0);
      const ly = dz(gp.axes[1] || 0);
      const rxAxis = dz(gp.axes[2] || 0);
      const ryAxis = dz(gp.axes[3] || 0);
      if (lx !== 0 || ly !== 0) {
        app.cam.x += (rx * lx - fx * ly) * (speed * 1.15);
        app.cam.z += (rz * lx - fz * ly) * (speed * 1.15);
        moved = true;
      }
      if (rxAxis !== 0 || ryAxis !== 0) {
        app.cam.yaw = (app.cam.yaw + rxAxis * 22) & 4095;
        app.cam.pitch = Math.max(-550, Math.min(550, app.cam.pitch - ryAxis * 16));
        moved = true;
      }
      const lt = gp.buttons[6] ? gp.buttons[6].value : 0;
      const rt = gp.buttons[7] ? gp.buttons[7].value : 0;
      if (lt > 0.15) { app.cam.y = Math.min(-60, app.cam.y + lt * 7); moved = true; }
      if (rt > 0.15) { app.cam.y = Math.max(-850, app.cam.y - rt * 7); moved = true; }
    }

    if (moved) {
      if (app.cam.autoOrbit) {
        app.cam.autoOrbit = 0;
        $('chkAutoOrbit').checked = false;
      }
      sendCamToPs1(0);
    }
  }
  requestAnimationFrame(pollGamepadAndCamera);
}

// Mouse drag directly on Live PS1 Screen to look around smoothly at 60 FPS
let camDragging = false;
let lastMouse = { x: 0, y: 0 };

$('screenStage').addEventListener('mousedown', (e) => {
  if (!app.scene3dActive || VideoSynth.active()) return;
  camDragging = true;
  lastMouse = { x: e.clientX, y: e.clientY };
  if (app.cam.autoOrbit) {
    app.cam.autoOrbit = 0;
    $('chkAutoOrbit').checked = false;
  }
});

window.addEventListener('mousemove', (e) => {
  if (!camDragging || !app.scene3dActive || VideoSynth.active()) return;
  const dx = e.clientX - lastMouse.x;
  const dy = e.clientY - lastMouse.y;
  lastMouse = { x: e.clientX, y: e.clientY };
  app.cam.yaw = (app.cam.yaw + dx * 1.6) & 4095;
  app.cam.pitch = Math.max(-550, Math.min(550, app.cam.pitch - dy * 1.3));
  sendCamToPs1(0);
});

window.addEventListener('mouseup', () => { camDragging = false; });

// =========================================================================
// TARGET REGION MANAGEMENT & DYNAMIC GAME PROFILE RENDERING
// =========================================================================
const TARGET_LABELS = {
  screen: 'Screen',
  house: '3D House Texture',
  trees: '3D Pine Trees Texture',
  ground: '3D Ground Grass Texture',
  mountain: '3D Mountain Texture',
  world_tex: 'Cave & Wall Textures',
  lara_tex: 'Lara & Enemy Textures',
  p1_tex: 'Fighter 1 Textures',
  p2_tex: 'Fighter 2 Textures',
  stage_tex: 'Arena Sky & Floor',
  fx_tex: 'Hit Sparks & FX',
  hud_tex: 'HUD & Fonts',
  textures: 'Active Textures',
  palettes: 'Color Palettes (CLUT)',
  everything: 'Full VRAM',
  custom: 'Custom Box',
};

function applyProfileToUI(profile) {
  if (!profile) return;
  const sig = JSON.stringify({
    game: app.currentGame?.gameKey,
    id: profile.id,
    badge: profile.badge,
    vt: (profile.vramTargets || []).map((t) => [t.id, t.label, t.rect, t.secondary]),
    rt: (profile.ramTargets || []).map((r) => [r.id, r.label]),
    pr: (profile.presets || []).map((p) => p.id),
  });
  const profileChanged = profile.id !== app.profileId || app.profileGame !== app.currentGame?.gameKey;
  app.profileGame=app.currentGame?.gameKey;
  app.profile = profile;
  if (sig === app.profileSig) return;
  app.profileSig = sig;
  app.profileId = profile.id;
  if (profileChanged) app.gt2View = 'geometry';
  $('presetHint').textContent = presetHint();

  syncVideoMemory(profileChanged);

  // Render dynamic 3D & RAM target pills in Glitch & Warp tab
  const ramPillsEl = $('shapeTargetPills');
  ramPillsEl.innerHTML = '';
  const ramTargets = profile.ramTargets || [];
  if (profileChanged || (app.shapeTarget !== 'custom' && !ramTargets.some((r) => r.id === app.shapeTarget))) {
    app.shapeTarget = profile.defaultRamTarget || (ramTargets[0] ? ramTargets[0].id : 'safe');
  }
  for (const rt of ramTargets) {
    const btn = document.createElement('button');
    btn.className = 'mini-pill' + (rt.id === app.shapeTarget ? ' active' : '');
    btn.dataset.ramtarget = rt.id;
    btn.textContent = rt.label;
    btn.title = rt.desc || rt.label;
    btn.addEventListener('click', () => {
      document.querySelectorAll('#shapeTargetPills .mini-pill').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      app.shapeTarget = rt.id;
      $('shapeSubText').textContent = rt.desc || 'Mutates active PS1 3D geometry & memory.';
      if ($('chkShapeLoop').checked) syncShapeLoop();
    });
    ramPillsEl.appendChild(btn);
  }
  const activeRamObj = ramTargets.find((r) => r.id === app.shapeTarget);
  if (activeRamObj && activeRamObj.desc) {
    $('shapeSubText').textContent = activeRamObj.desc;
  }

  // Render dynamic self-explaining Presets Grid
  const presetsEl = $('instantPresets');
  presetsEl.innerHTML = '';
  if (profile.id === 'gt2') {
    const views = document.createElement('div');
    views.className = 'gt2-views';
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', 'GT2 effect type');
    for (const [id, label] of [['geometry','PS1 geometry'], ['video','Studio video'], ['vram','VRAM']]) {
      const choice = document.createElement('button');
      choice.className = 'mini-pill';
      choice.dataset.view = id;
      choice.textContent = label;
      choice.addEventListener('click', () => showGt2Effects(id));
      views.appendChild(choice);
    }
    presetsEl.appendChild(views);
  }
  for (const p of (profile.presets || [])) {
    const btn = document.createElement('button');
    btn.className = 'preset-btn';
    btn.dataset.preset = p.id;
    btn.title = p.desc;
    const nm = document.createElement('span');
    nm.className = 'preset-name';
    nm.textContent = p.name;
    const ds = document.createElement('span');
    ds.className = 'preset-desc';
    ds.textContent = p.desc;
    btn.appendChild(Previews.preset(p));
    btn.appendChild(nm);
    btn.appendChild(ds);
    btn.addEventListener('click', () => runInstantPreset(p.id));
    const tile = Studio.decoratePreset(btn, p);
    if (profile.id === 'gt2') {
      const action = p.action;
      tile.dataset.group = action.type === 'gt2_texture' ? 'vram'
        : GT2Signal.nativeEffects.includes(action.fx || action.bends?.[0].fx) ? 'geometry' : 'video';
    }
    presetsEl.appendChild(tile);
  }
  if (profile.id === 'gt2') showGt2Effects(app.gt2View || 'geometry');

  if (profileChanged && !VideoSynth.active()) {
    if (profile.id === 'gt2') {
      notify('Gran Turismo 2 loaded. In a race replay, save a clean checkpoint and try Total Wreck.');
    } else if (profile.id === 'tomb_raider_1') {
      notify('Tomb Raider profile loaded with VRAM pages, CLUT palettes and 3D presets.');
    } else if (profile.id === 'dead_or_alive') {
      notify('Dead or Alive Profile loaded — exact 512x480 VRAM pages, fighter/skeleton 3D sliders & arena presets ready!');
    }
  }
}

function showGt2Effects(view) {
  app.gt2View = view;
  const grid = $('instantPresets');
  for (const button of grid.querySelectorAll('[data-view]')) {
    const selected = button.dataset.view === view;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  for (const tile of grid.querySelectorAll('[data-group]')) tile.hidden = tile.dataset.group !== view;
  $('presetHint').textContent = presetHint();
}

function presetHint() {
  if (app.profileId !== 'gt2') return 'Hover for details. Star to pin in Performance.';
  if (app.gt2View === 'video') return 'Intense motion and color in the studio and recordings. Stop All clears live effects.';
  if (app.gt2View === 'vram') return 'One-time texture edits. Use Undo right away or reload a clean checkpoint.';
  return 'Changes 3D models in the PS1. Save a clean checkpoint first. Tune Strength and Speed in Circuit Lab.';
}

let synthMemoryActive = false;
let vramView = VramMap.full;
let vramDrag = null;

// The synth uses two fixed framebuffers, including in legacy saved states.
function syncVideoMemory(profileChanged = false) {
  const synth = VideoSynth.active();
  const profile = app.profile;
  const switched = synth !== synthMemoryActive;
  if (!switched && synth) return;
  synthMemoryActive = synth;
  if (switched) {
    vramImgData.data.fill(0);
    setVramView(synth ? VramMap.split : VramMap.full);
  }
  const badge = synth ? 'Video Synth' : profile?.badge || profile?.name || 'Auto-Detect';
  $('profileBadge').textContent = badge.replace(/^Hardware GPU /, 'GPU ').replace(/ Profile( Active)?$/, '');
  $('profileBadge').title = badge;

  const targets = synth ? VramMap.buffers : profile?.vramTargets || [];
  const pillsEl = $('targetPills');
  pillsEl.replaceChildren();
  app.smartRegions = {};
  for (const t of targets) {
    app.smartRegions[t.id] = { ...t.rect, secondary: t.secondary };
    TARGET_LABELS[t.id] = t.label;
    const btn = document.createElement('button');
    btn.className = 'target-pill';
    btn.dataset.target = t.id;
    btn.textContent = t.label;
    btn.title = `${t.desc || t.label} (${t.rect.x},${t.rect.y} ${t.rect.width}x${t.rect.height})`;
    btn.addEventListener('click', () => selectNamedTarget(t.id));
    pillsEl.appendChild(btn);
  }

  // Changing modes is a display update. Don't move a running texture
  // injector or RAM stream onto the synth's live framebuffers.
  if (synth) return selectNamedTarget('bufferA', true);
  if (switched || profileChanged) {
    selectNamedTarget(profile?.defaultTarget || 'screen', switched);
  } else if (app.targetKind !== 'custom' && app.smartRegions[app.targetKind]) {
    selectNamedTarget(app.targetKind);
  } else {
    drawVramOverlay();
  }
  if (switched) {
    window.LabStudio?.syncVramBounds?.();
    if (app.imgSource) renderImagePreview();
  }
}

function setTargetRect(x, y, w, h, kind = null, silent = false) {
  // Older synth snapshots may still carry the house or texture atlas.
  if (synthMemoryActive && kind && kind !== 'custom' && !app.smartRegions[kind]) {
    return selectNamedTarget('bufferA', true);
  }
  const cx = Math.max(0, Math.min(VRAM_W - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(VRAM_H - 1, Math.round(y)));
  const cw = Math.max(1, Math.min(VRAM_W - cx, Math.round(w)));
  const ch = Math.max(1, Math.min(VRAM_H - cy, Math.round(h)));
  app.targetRect = { x: cx, y: cy, width: cw, height: ch };
  if (kind) app.targetKind = kind;

  $('rectX').value = cx; $('rectY').value = cy;
  $('rectW').value = cw; $('rectH').value = ch;
  if ($('valRectX')) {
    $('valRectX').textContent = String(cx);
    $('valRectY').textContent = String(cy);
    $('valRectW').textContent = String(cw);
    $('valRectH').textContent = String(ch);
  }

  document.querySelectorAll('#targetPills .target-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.target === app.targetKind);
  });

  $('activeTargetBadge').textContent = `Targeting: ${TARGET_LABELS[app.targetKind] || 'Custom'}`;
  drawVramOverlay();

  if (synthMemoryActive) window.LabStudio?.syncVramBounds?.();
  if (silent || synthMemoryActive) return;
  if (app.imgSource) renderImagePreview();
  if ($('chkImageLive').checked) pushImageLiveDebounced();
  if ($('chkVideoLive').checked) syncVideoFxLive();
  if ($('chkRamStream').checked) syncRamStreamLive();
}

function selectNamedTarget(kind, silent = false) {
  const box = app.smartRegions[kind] || app.smartRegions.screen || { x: 0, y: 0, width: 320, height: 240 };
  setTargetRect(box.x, box.y, box.width, box.height, kind, silent);
}

async function autoDetectRegions(silent = false) {
  if (!app.connected || VideoSynth.active()) return;
  const session = app.sessionId;
  try {
    const r = await api('/api/auto/vram');
    if (session !== app.sessionId || VideoSynth.active()) return;
    if (r.profile) applyProfileToUI(r.profile);
    if (!silent) {
      const pName = (r.profile && r.profile.name) || 'PS1 GPU';
      const polys = r.gpuInfo && r.gpuInfo.totalPolys ? ` (${r.gpuInfo.totalPolys} live GPU polygons scanned)` : '';
      notify(`Mapped exact VRAM zones for ${pName}${polys}!`);
    }
  } catch {}
}

// =========================================================================
// FULL VIDEO MEMORY (VRAM) VIEWER (100% HARDWARE-ACCURATE OVERLAY BOXES!)
// =========================================================================
const vramCanvas = $('vramCanvas');
const vramCtx = vramCanvas.getContext('2d');
const vramImgData = vramCtx.createImageData(VRAM_W, VRAM_H);
const vramOverlay = $('vramOverlay');
const ovCtx = vramOverlay.getContext('2d');

function setVramView(view) {
  vramDrag = null;
  vramView = view;
  for (const canvas of [vramCanvas, vramOverlay]) {
    canvas.width = view.width;
    canvas.height = view.height;
  }
  $('synthMemory').hidden = !synthMemoryActive;
  for (const [id, layout] of [['vramBuffers', VramMap.split], ['vramFull', VramMap.full]]) {
    $(id).classList.toggle('active', layout === view);
    $(id).setAttribute('aria-pressed', layout === view);
  }
  paintVram();
  drawVramOverlay();
}

function paintVram() {
  for (const t of vramView.tiles) {
    vramCtx.putImageData(vramImgData, t.dx, t.dy, t.x, t.y, t.width, t.height);
  }
}

$('vramBuffers').onclick = () => setVramView(VramMap.split);
$('vramFull').onclick = () => setVramView(VramMap.full);

function drawVramOverlay() {
  ovCtx.clearRect(0, 0, vramView.width, vramView.height);
  const drawZone = (box, title, color) => {
    if (!box) return;
    ovCtx.strokeStyle = color;
    ovCtx.lineWidth = 1.5;
    ovCtx.setLineDash(synthMemoryActive ? [] : [5, 5]);
    ovCtx.strokeRect(box.x + 1, box.y + 1, Math.max(1, box.width - 2), Math.max(1, box.height - 2));
    ovCtx.setLineDash([]);
    ovCtx.save();
    ovCtx.beginPath();
    ovCtx.rect(box.x + 1, box.y + 1, Math.max(1, box.width - 2), Math.max(1, box.height - 2));
    ovCtx.clip();
    ovCtx.font = box.width < 90 ? 'bold 10.5px Segoe UI, sans-serif' : 'bold 12px Segoe UI, sans-serif';
    ovCtx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    const tw = ovCtx.measureText(title).width;
    ovCtx.fillRect(box.x + 3, Math.max(2, box.y + 3), Math.min(box.width - 6, tw + 6), 15);
    ovCtx.fillStyle = color;
    ovCtx.fillText(title, box.x + 6, Math.max(14, box.y + 14));
    ovCtx.restore();
  };

  const vTargets = synthMemoryActive ? [...VramMap.buffers, ...(window.SynthLab?.regions() || [])] : app.profile?.vramTargets || [];
  for (const t of vTargets) {
    if (!t.overlayLabel || t.id === 'everything' || t.id === 'textures') continue;
    for (const box of VramMap.project(vramView, t.rect)) {
      drawZone(box, t.overlayLabel, t.overlayColor || 'rgba(130, 200, 255, 0.7)');
    }
    if (t.secondary) {
      drawZone(t.secondary, `${t.overlayLabel} #2`, t.overlayColor || 'rgba(130, 200, 255, 0.55)');
    }
  }
  // If generic profile only has 'textures' (no split sub-pages), draw 'textures' box too
  const hasSplitTex = vTargets.some((t) => ['world_tex', 'house', 'p1_tex'].includes(t.id));
  if (!hasSplitTex) {
    const texT = vTargets.find((t) => t.id === 'textures');
    if (texT) drawZone(texT.rect, texT.overlayLabel || 'ACTIVE TEXTURES', texT.overlayColor || 'rgba(0, 232, 198, 0.7)');
  }

  // Highlight the user's currently selected target box (and its secondary mirror if active!)
  const { x, y, width, height } = app.targetRect;
  const selectedBoxes = VramMap.project(vramView, app.targetRect);
  if (synthMemoryActive) {
    $('vramSelection').textContent = `${x},${y} · ${width} × ${height}`;
    $('vramHint').textContent = vramView === VramMap.full ? '1024 × 512 · Display, feedback and source pages.'
      : selectedBoxes.length ? 'Display and draw swap each frame. Click a buffer or drag to select.'
      : 'Selection outside the buffers. Choose Full VRAM to see it.';
  }
  const drawHighlight = (rx, ry, rw, rh) => {
    if (!synthMemoryActive || app.targetKind === 'custom') {
      ovCtx.fillStyle = 'rgba(0, 232, 198, 0.14)';
      ovCtx.fillRect(rx, ry, rw, rh);
    }
    ovCtx.strokeStyle = '#00e8c6';
    ovCtx.lineWidth = 2.5;
    ovCtx.strokeRect(rx + 1, ry + 1, Math.max(1, rw - 2), Math.max(1, rh - 2));
  };
  for (const box of selectedBoxes) {
    drawHighlight(box.x, box.y, box.width, box.height);
  }
  const activeRegion = app.smartRegions[app.targetKind];
  if (app.targetKind !== 'custom' && activeRegion && activeRegion.secondary) {
    const s = activeRegion.secondary;
    drawHighlight(s.x, s.y, s.width, s.height);
  }
}

async function pullVram() {
  if (!app.connected || app.vramBusy || app.viewMode !== 'vram' || document.hidden) return;
  app.vramBusy = true;
  const session = app.sessionId;
  try {
    const res = await fetch('/api/vram/raw');
    if (!res.ok) return;
    const buf = await res.arrayBuffer();
    if (buf.byteLength !== VRAM_W * VRAM_H * 2 || !app.connected ||
        session !== app.sessionId || app.viewMode !== 'vram') return;
    VramMap.unpack15(new Uint16Array(buf), vramImgData.data);
    paintVram();
  } catch {} finally { app.vramBusy = false; }
}

vramOverlay.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  const point = VramMap.locate(vramView, vramOverlay.getBoundingClientRect(), e);
  if (!point) return;
  vramOverlay.setPointerCapture(e.pointerId);
  vramDrag = point;
  if (!synthMemoryActive) setTargetRect(point.x, point.y, 32, 32, 'custom');
});
vramOverlay.addEventListener('pointermove', (e) => {
  if (!vramDrag || !vramOverlay.hasPointerCapture(e.pointerId)) return;
  const cur = VramMap.locate(vramView, vramOverlay.getBoundingClientRect(), e, vramDrag.tile);
  if (!cur) return;
  const dx = Math.abs(cur.x - vramDrag.x), dy = Math.abs(cur.y - vramDrag.y);
  if (!vramDrag.moved && dx + dy < 3) return;
  vramDrag.moved = true;
  setTargetRect(Math.min(vramDrag.x, cur.x), Math.min(vramDrag.y, cur.y),
    synthMemoryActive ? dx + 1 : Math.max(16, dx), synthMemoryActive ? dy + 1 : Math.max(16, dy), 'custom');
});
vramOverlay.addEventListener('pointerup', (e) => {
  if (!vramDrag || vramDrag.moved || !synthMemoryActive || !vramOverlay.hasPointerCapture(e.pointerId)) return;
  const { x, y } = vramDrag;
  const hit = VramMap.buffers.find(({rect}) => x < rect.width && y >= rect.y && y < rect.y + rect.height);
  if (hit) selectNamedTarget(hit.id);
  else setTargetRect(x, y, 32, 32, 'custom');
});
vramOverlay.addEventListener('lostpointercapture', () => { vramDrag = null; });

// =========================================================================
// TAB 1: SHAPE WARP & VIDEO FX
// =========================================================================
function getVideoFxPayload(continuous) {
  const intensity = Number($('fxIntensity').value);
  const colorShift = Number($('fxColor').value);
  const payload = {
    ...app.targetRect,
    mode: app.fxMode,
    amount: intensity,
    shift: colorShift,
    driftX: Math.round((intensity / 100) * 10),
    driftY: Math.round((intensity / 100) * 5),
    srcX: 0, srcY: 0,
    xorMask: colorShift > 7 ? (colorShift * 0x1111) & 0xFFFF : 0,
    blockSize: 16,
  };
  if (continuous !== undefined) payload.continuous = continuous;
  return payload;
}

const syncVideoFxLive = debounce(async () => {
  if (!app.connected || synthMemoryActive) return;
  try { await api('/api/vram/glitch', getVideoFxPayload($('chkVideoLive').checked)); }
  catch (e) { notify(e.message, 'err'); }
}, 70);

function getShapePayload() {
  const s = Number($('shapeStrength').value);
  const maxBytes = 180;
  const minBytes = app.scene3dActive ? 6 : 3;
  const intensity = Math.max(minBytes, Math.round(Math.pow(s / 100, 1.85) * maxBytes));
  const step = Math.max(2, Math.round((s / 100) * (app.scene3dActive ? 70 : 38)));
  const payload = {
    target: app.shapeTarget,
    mode: app.shapeMode,
    strength: s,
    intensity,
    step,
    align: app.shapeMode === 'add' ? 2 : 1,
    skipZero: true,
  };
  if (app.shapeTarget === 'custom') {
    payload.start = parseInt($('advRamStart').value, 16);
    payload.end = parseInt($('advRamEnd').value, 16);
    if (!Number.isFinite(payload.start) || !Number.isFinite(payload.end) || payload.start < 0 || payload.end > 0x1fffff || payload.start >= payload.end) throw Error('Invalid RAM range');
  }
  return payload;
}

async function warpShapesOnce() {
  try {
    const r = await api('/api/ram/blast', getShapePayload());
    if (r.surgical3d) {
      const eng = r.engineName || '3D Engine';
      notify(`Warped ${r.affected || r.mutated} ${eng} vertices/meshes. Use Reset to Clean to restore.`);
    } else {
      notify(app.scene3dActive
        ? `Warped ${r.mutated} live 3D scene vertices! Use Undo or Reset to Clean.`
        : `Warped ${r.mutated} active PS1 memory bytes! Use Undo or Reset to Clean.`);
    }
    pollStatus();
  } catch (e) { notify(`Shape warp failed: ${e.message}`, 'err'); }
}

const syncShapeLoop = debounce(async () => {
  if (!app.connected || VideoSynth.active()) return;
  const on = $('chkShapeLoop').checked;
  try {
    const everyN = app.scene3dActive ? 4 : 6;
    const strobeFrames = app.scene3dActive ? 120 : 90;
    await api('/api/ram/live', { ...getShapePayload(), enabled: on, everyN, strobeFrames });
    notify(on ? '60 FPS Auto-Warp Loop running! (Auto-Rescue & Undo ready)' : 'Auto-Warp Loop stopped.');
  } catch (e) { notify(e.message, 'err'); }
}, 80);

// =========================================================================
// TAB 2: YOUR IMAGES (LIVE AUTO-UPDATING PS1 TEXTURE INJECTOR)
// =========================================================================
const offCanvas = document.createElement('canvas');
const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });

function loadImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      app.imgSource = img;
      app.imgName = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || 'My Image';
      renderImagePreview();
      $('chkImageLive').checked = true;
      pushImageToPs1(true);
      notify(`Applied "${app.imgName}" live onto ${TARGET_LABELS[app.targetKind]}!`);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function generateStarterImage(kind, autoPush = false) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(256, 256);
  const d = img.data;
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      let r = 0, g = 0, b = 0;
      if (kind === 'plasma') {
        const v = Math.sin(x * 0.055) + Math.sin(y * 0.05) + Math.cos(Math.hypot(x - 128, y - 128) * 0.075);
        r = Math.floor((Math.sin(v * 1.4) * 0.5 + 0.5) * 255);
        g = Math.floor((Math.sin(v * 1.4 + 2.1) * 0.5 + 0.5) * 255);
        b = Math.floor((Math.sin(v * 1.4 + 4.2) * 0.5 + 0.5) * 255);
      } else if (kind === 'grid') {
        const tile = ((x >> 4) ^ (y >> 4)) & 1;
        const ring = Math.hypot(x - 128, y - 128) % 36 < 18;
        r = tile ? 255 : (ring ? 255 : 22);
        g = tile ? (ring ? 50 : 235) : 30;
        b = tile ? 210 : (ring ? 130 : 255);
      } else {
        const band = Math.floor(y / 14);
        const px = (x + band * 41) % 256;
        r = (px & 128) ? 255 : (band * 37) % 255;
        g = (px & 64) ? 235 : 30;
        b = (px & 32) ? 255 : 70;
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  app.imgSource = c;
  app.imgName = kind === 'plasma' ? 'Neon Plasma' : kind === 'grid' ? 'Retro Grid' : 'Glitch Bars';
  renderImagePreview();
  if (autoPush) {
    $('chkImageLive').checked = true;
    pushImageToPs1(true);
    notify(`Applied "${app.imgName}" live onto ${TARGET_LABELS[app.targetKind]}!`);
  }
}

function renderImagePreview() {
  if (!app.imgSource) return;
  const { width: w, height: h } = app.targetRect;
  offCanvas.width = w; offCanvas.height = h;
  offCtx.fillStyle = '#000';
  offCtx.fillRect(0, 0, w, h);

  const src = app.imgSource;
  if (app.imgFit === 'stretch') {
    offCtx.drawImage(src, 0, 0, w, h);
  } else if (app.imgFit === 'tile') {
    const sw = Math.min(src.width, Math.max(64, Math.floor(w / 2)));
    const sh = Math.min(src.height, Math.max(64, Math.floor(h / 2)));
    for (let ty = 0; ty < h; ty += sh) for (let tx = 0; tx < w; tx += sw) offCtx.drawImage(src, tx, ty, sw, sh);
  } else {
    const scale = Math.min(w / src.width, h / src.height);
    const dw = Math.max(1, Math.round(src.width * scale));
    const dh = Math.max(1, Math.round(src.height * scale));
    offCtx.drawImage(src, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
  }

  const rgba = offCtx.getImageData(0, 0, w, h).data;
  const u16 = new Uint16Array(w * h);
  const bits = 5 - Number($('imgCrunch').value);
  const bitMask = (0x1F << (5 - bits)) & 0x1F;
  const shift = Number($('imgShift').value);
  const tear = Number($('imgTear').value);

  const prevCanvas = $('imagePreview');
  prevCanvas.width = w; prevCanvas.height = h;
  const pCtx = prevCanvas.getContext('2d');
  const pImg = pCtx.createImageData(w, h);
  const pDst = pImg.data;

  for (let y = 0; y < h; y++) {
    const tearOff = tear > 0
      ? Math.round(Math.sin(y * 0.22) * tear * 0.45 + (((y * 73) % 19) < (tear / 6) ? ((y * 53) % (tear + 1)) : 0))
      : 0;
    for (let x = 0; x < w; x++) {
      const sx = ((x + tearOff) % w + w) % w;
      const si = (y * w + sx) * 4;
      const dm = BAYER4[y & 3][x & 3] * 2;
      const r5 = (Math.max(0, Math.min(255, rgba[si] + dm)) >> 3) & bitMask;
      const g5 = (Math.max(0, Math.min(255, rgba[si + 1] + dm)) >> 3) & bitMask;
      const b5 = (Math.max(0, Math.min(255, rgba[si + 2] + dm)) >> 3) & bitMask;
      let px = (b5 << 10) | (g5 << 5) | r5;
      if (shift !== 0) px = ((px << shift) | (px >>> (16 - shift))) & 0xFFFF;
      if (px === 0) px = 0x0421;
      const di = y * w + x;
      u16[di] = px;
      const pi = di * 4;
      pDst[pi] = (px & 0x1F) << 3;
      pDst[pi + 1] = ((px >> 5) & 0x1F) << 3;
      pDst[pi + 2] = ((px >> 10) & 0x1F) << 3;
      pDst[pi + 3] = 255;
    }
  }
  pCtx.putImageData(pImg, 0, 0);
  app.imgBuffer = u16;
}

async function pushImageToPs1(keepLive, rect = app.targetRect, propagate = false) {
  if (!app.connected) {
    if (propagate) throw Error('The emulator disconnected while restoring the image.');
    return;
  }
  if (!app.imgBuffer) renderImagePreview();
  const { x, y, width, height } = rect;
  const pixels = app.imgBuffer, name = app.imgName;
  const url = `/api/vram/inject?x=${x}&y=${y}&width=${width}&height=${height}&pin=${keepLive ? 1 : 0}&name=LiveImage`;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: pixels.buffer });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    app.pinnedImage = keepLive ? {x, y, width, height, pixels, name} : null;
  } catch (e) {
    if (propagate) throw e;
    notify(`Image update failed: ${e.message}`, 'err');
  }
}

const pushImageLiveDebounced = debounce(() => {
  if (!synthMemoryActive && $('chkImageLive').checked) pushImageToPs1(true);
}, 55);

// =========================================================================
// TAB 3: GAME RAM ART
// =========================================================================
function getRamArtPayload(continuous) {
  const noise = Number($('ramNoise').value);
  const payload = {
    ...app.targetRect,
    source: $('ramArtSource').value,
    offset: Number($('ramScrub').value),
    stride: 1,
    scrollSpeed: Number($('ramScroll').value),
    bitShift: Math.floor((noise / 100) * 6),
    xorMask: noise > 50 ? 0x3C3C : 0,
    corruptPct: Math.round(noise * 0.5),
  };
  if (continuous !== undefined) payload.continuous = continuous;
  return payload;
}

const syncRamStreamLive = debounce(async () => {
  if (!app.connected || synthMemoryActive) return;
  try { await api('/api/vram/ram-feed', getRamArtPayload($('chkRamStream').checked)); }
  catch (e) { notify(e.message, 'err'); }
}, 60);

// =========================================================================
// ONE-CLICK PROFILE-DRIVEN INSTANT PRESETS (STACKS BY DEFAULT!)
// =========================================================================
async function runInstantPreset(presetId) {
  if (!app.connected) { notify('Click "3D Test Scene", "Load Game / BIOS", or "Save States" first!', 'warn'); return; }
  const stack = $('chkStackPresets') ? $('chkStackPresets').checked : true;
  try {
    const r = await api('/api/preset/run', { presetId, stack });
    // A rejected texture edit must leave the current effects selected.
    document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => {
      const match = b.dataset.preset === presetId;
      if (!stack || match) b.classList.toggle('active', match && r.preset?.action?.type !== 'gt2_texture');
    });
    if (!stack) {
      $('chkVideoLive').checked = false;
      $('chkShapeLoop').checked = false;
      $('chkImageLive').checked = false;
      $('chkRamStream').checked = false;
    }
    const rect = r.rect || app.smartRegions[r.targetId];
    if (r.targetId && rect) {
      // The host already started this preset. A normal target change would
      // immediately replace it with the previously selected video effect.
      setTargetRect(rect.x, rect.y, rect.width, rect.height, r.targetId, true);
    }
    if (r.liveKind === 'vram_fx') {
      $('chkVideoLive').checked = true;
      setFxChip(r.preset.action.mode || 'bitshift');
      $('fxIntensity').value = r.preset.action.amount ?? 80;
      $('fxColor').value = r.preset.action.shift ?? 2;
      syncSliderLabels();
    }
    if (r.liveKind === 'ram_loop' || r.liveKind === 'tr1_loop' || r.liveKind === 'doa_loop' || r.liveKind === 'germs_loop') $('chkShapeLoop').checked = true;
    if (r.liveKind === 'ram_feed') $('chkRamStream').checked = true;
    if (r.liveKind === 'circuit_gpu' || r.liveKind === 'doa_loop' || r.liveKind === 'tr1_loop' || r.liveKind === 'germs_loop') refreshCircuitStatus();

    const p = r.preset || {};
    if (p.action?.type === 'gt2_texture') {
      await refreshCircuitStatus();
      notify(p.name + ' applied once. Use Undo to restore the original texture.');
    } else {
      notify(`${stack ? 'Stacked: ' : ''}${p.name || 'Preset'} — ${p.desc || 'Use Undo or Reset to Clean.'}`);
    }
    pollStatus();
  } catch (e) {
    Studio.fetchRack().catch(() => {});
    notify(e.message, 'err');
  }
}

// =========================================================================
// PSX CIRCUIT LAB (GPU PIPELINE, GTE RADAR WAVES, PATCHBAY, 60 FPS VRAM & RECIPES)
// =========================================================================
const GPU_FX_DESCS = {
  tpage_hijack: 'TPage VRAM Hijack: Rewires live PS1 GP0 TPAGE page pointers & 4/8/15-bit color depths so 3D surfaces pull live screen mirrors, HUD sheets & raw VRAM bitmaps!',
  clut_rot: 'CLUT Memory Rot: XORs & offsets polygon CLUT addresses into raw VRAM rows — authentic broken-BIOS dark/phosphor/inverted palette decay (zero generic rainbow).',
  uv_barcode: 'UV Barcode Tear: Collapses, swaps & bit-crushes polygon UV coordinates in-place into stretched affine pixel barcodes & torn texture sheets.',
  poly_bitcrush: 'Poly Bit-Crush & Spikes: Drops integer screen-coordinate bit-planes & shoots classic PS1 stray razor triangle shards across the viewport.',
  subtractive_ghost: 'Subtractive Dark-Matter: Forces PS1 GP0 semi-transparency + abr=2 subtractive blending (Back - Front) for inverted dark-matter shadows & X-ray walls.',
  sky_void_drop: 'Sky Void Drop: Neutralizes untextured sky/backdrop polygons into GP0 NOP so No-Clear burns infinite PS1 out-of-bounds trails into the sky.',
  wireframe: 'Hardware Wireframe: Rewrites live solid 3D triangles & quads into genuine PS1 GP0 0x48/0x58 vector wireframe polylines right inside PCSX-Redux!',
  point_cloud: 'Hardware Point Cloud: Converts 3D polygon vertices into real PS1 GP0 0x60/0x68 hardware dots & holographic voxel points inside PCSX-Redux!',
  z_reverse: 'Inside-Out 3D: Physically reverses the PS1 DMA2 Ordering Table linked list so distant cave rooms draw IN FRONT of Lara & foreground walls!',
  z_scramble: 'Z-Scramble Cubism: Shuffles real PS1 polygon Z-order pointers into impossible overlapping M.C. Escher depth collages!',
  no_clear: 'Hall of Mirrors: Patches real PS1 DRAWENV.isbg=0 & drops GP0 0x02 clears inside PCSX-Redux so 3D scenes paint real hardware trails!',
  xray_glass: 'X-Ray Glass: Forces the PlayStation hardware semi-transparency bit on every 3D polygon for glowing translucent worlds.',
  mirror_world: 'Screen Mirror Tex: Redirects every 3D polygon Texture Page straight onto the live PS1 framebuffer — recursive mirrors!',
  lowpoly_flat: 'Flat Low-Poly: Collapses per-polygon UVs to a single texel for crisp, bold untextured brutalist low-poly shading.',
  vortex: 'Vortex Swirl: Twists live screen-space polygons around viewport center like a spinning whirlpool.',
  hsync_poly: 'H-Sync Wave: Horizontally wave-shears real PS1 polygon vertices directly in the GPU display list inside PCSX-Redux!',
  gravity_melt: 'Gravity Melt: Drips 3D vertices downward in organic flowing sine curtains like wet wax.',
  shatter: 'Polygon Shatter: Detaches and explodes triangles & quads outward into floating crystalline shards!',
  cubist_snap: 'Cubist Snap: Quantizes every polygon vertex onto a coarse spatial grid for chunky Picasso-style 3D.',
  kaleidoscope: 'Kaleidoscope: Mirrors & folds all 3D polygon geometry symmetrically across center axes.',
  liquid_uv: 'Liquid UVs: Flows texture coordinates continuously across 3D walls & characters like liquid oil.',
  gouraud_acid: 'Gouraud Acid: Rewrites PS1 per-vertex RGB lighting into flowing psychedelic rainbow plasma.',
  spike_extrude: 'Geo Spikes: Stretches polygon shards into dramatic geometric starburst spikes across the screen.',
  tpage_roulette: 'TPage Roulette: Scrambles polygon Texture Page & CLUT palette pointers across all 1 MB of VRAM.',
  void_sky: 'Acid Void Sky: Cycles the real PS1 DRAWENV GP0 0x02 hardware background clear color directly inside PCSX-Redux!',
  tex_window: 'Tex Window Tile: Modulates the real PS1 GP0 0xE2 Hardware Texture Window register to tile & scroll every 3D texture in hardware!',
};

const SPU_FX_DESCS = {
  reverb_cavern: 'Infinite Reverb: Writes real PS1 SPU Reverb Enable (EON) & DSP depth/feedback registers inside PCSX-Redux for cavernous metallic echoes!',
  pitch_melt: '24-Voice Pitch Melt: Continuously bends all 24 real PlayStation SPU voice pitch registers (0x1F801C04) via our MIPS SPU Commander!',
  fm_synth: 'Hardware FM Synth: Enables real PS1 Pitch Modulation (PMON 0x1F801D90) so neighboring sound voices frequency-modulate each other!',
  noise_crush: 'Hardware Noise Crush: Switches SPU voices onto the real PS1 white-noise generator (NON 0x1F801D94) with sweeping noise clock!',
  adsr_drone: 'ADSR Infinite Drone: Stretches real SPU ADSR sustain & release registers so footsteps, wind, & SFX turn into haunting endless drones!',
  loop_hijack: 'Voice Loop Hijack: Redirects active voice repeat addresses across 512 KB SPU Sound RAM so samples stutter & glitch in real hardware!',
  vram_to_spu: 'TRUE SYNESTHESIA: Feeds live 3D VRAM Texture pixels straight into PCSX-Redux\'s real PS1 SPU ADPCM decoder — hear your glitched 3D textures!',
};

// =========================================================================
// SONG / AUDIO FILE / MIC / DEMO BEAT 3-BAND TUNABLE FFT & SPECTRUM VISUALIZER
// =========================================================================
const FFT_FMIN = 20;
const FFT_FMAX = 16000;
const FFT_LOG_MIN = Math.log2(FFT_FMIN);
const FFT_LOG_MAX = Math.log2(FFT_FMAX);
const FFT_DEFAULT_BANDS = {
  bass: { freq: 75,   widthOct: 1.8, thresh: 0.22 },
  mid:  { freq: 800,  widthOct: 2.2, thresh: 0.20 },
  high: { freq: 5800, widthOct: 1.8, thresh: 0.18 },
};
const FFT_BAND_COLORS = {
  bass: { fill: 'rgba(255, 78, 122, 0.20)', hot: 'rgba(255, 78, 122, 0.36)', stroke: '#ff4e7a', label: 'BASS' },
  mid:  { fill: 'rgba(255, 184, 77, 0.18)', hot: 'rgba(255, 184, 77, 0.34)', stroke: '#ffb84d', label: 'MID' },
  high: { fill: 'rgba(0, 232, 198, 0.17)',  hot: 'rgba(0, 232, 198, 0.33)',  stroke: '#00e8c6', label: 'HIGH' },
};

function freqToNorm(hz) {
  const c = Math.max(FFT_FMIN, Math.min(FFT_FMAX, hz));
  return (Math.log2(c) - FFT_LOG_MIN) / (FFT_LOG_MAX - FFT_LOG_MIN);
}

function normToFreq(norm) {
  const n = Math.max(0, Math.min(1, norm));
  return Math.pow(2, FFT_LOG_MIN + n * (FFT_LOG_MAX - FFT_LOG_MIN));
}

function getBandBounds(band) {
  const half = Math.pow(2, (band.widthOct || 1.5) * 0.5);
  return {
    loHz: Math.max(FFT_FMIN, band.freq / half),
    hiHz: Math.min(FFT_FMAX, band.freq * half),
  };
}

function formatHz(hz) {
  if (hz >= 1000) return `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2).replace(/\.?0+$/, '')} kHz`;
  return `${Math.round(hz)} Hz`;
}

function syncFftBandControls() {
  const ea = app.extAudio;
  const key = ea.selectedBand || 'bass';
  const b = ea.bands[key];
  if (!b) return;
  const { loHz, hiHz } = getBandBounds(b);
  document.querySelectorAll('#fftBandPills .mini-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.band === key);
  });
  if ($('bandFreq') && document.activeElement !== $('bandFreq')) {
    $('bandFreq').value = String(Math.round(freqToNorm(b.freq) * 1000));
  }
  if ($('bandWidth') && document.activeElement !== $('bandWidth')) {
    $('bandWidth').value = String(Math.round(b.widthOct * 100));
  }
  if ($('bandThresh') && document.activeElement !== $('bandThresh')) {
    $('bandThresh').value = String(Math.round(b.thresh * 100));
  }
  if ($('valBandFreq')) $('valBandFreq').textContent = formatHz(b.freq);
  if ($('valBandWidth')) $('valBandWidth').textContent = `${b.widthOct.toFixed(1)} oct`;
  if ($('valBandThresh')) $('valBandThresh').textContent = `${Math.round(b.thresh * 100)}%`;
  if ($('fftRangeReadout')) $('fftRangeReadout').textContent = `${formatHz(loHz)} – ${formatHz(hiHz)}`;
  if (!ea.active) drawFftSpectrum();
}

function drawFftSpectrum(rawLevels = { bass: 0, mid: 0, high: 0 }, gatedLevels = { bass: 0, mid: 0, high: 0 }) {
  const cv = $('fftSpecCanvas');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const w = cv.width;
  const h = cv.height;
  const padTop = 6;
  const padBot = 16;
  const plotH = h - padTop - padBot;
  const baseY = padTop + plotH;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#080b13';
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal & logarithmic frequency grid lines
  ctx.strokeStyle = 'rgba(130, 150, 195, 0.14)';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const gy = padTop + plotH * frac;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }
  ctx.font = '9px ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#6f7c99';
  ctx.textAlign = 'center';
  for (const hz of [60, 250, 1000, 4000, 12000]) {
    const gx = Math.round(freqToNorm(hz) * w) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, padTop);
    ctx.lineTo(gx, baseY);
    ctx.stroke();
    ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, gx, h - 4);
  }

  // Draw live FFT spectrum waveform if active
  const ea = app.extAudio;
  if (ea.active && ea.data && ea.analyser) {
    const sr = ea.ctx ? ea.ctx.sampleRate : 48000;
    const binHz = sr / ea.analyser.fftSize;
    const grad = ctx.createLinearGradient(0, padTop, 0, baseY);
    grad.addColorStop(0, 'rgba(162, 134, 255, 0.65)');
    grad.addColorStop(1, 'rgba(0, 232, 198, 0.08)');

    ctx.beginPath();
    ctx.moveTo(0, baseY);
    for (let x = 0; x < w; x += 2) {
      const f0 = normToFreq(x / w);
      const f1 = normToFreq((x + 2) / w);
      const b0 = Math.max(1, Math.floor(f0 / binHz));
      const b1 = Math.min(ea.data.length - 1, Math.max(b0, Math.ceil(f1 / binHz)));
      let pk = 0;
      for (let i = b0; i <= b1; i++) {
        if (ea.data[i] > pk) pk = ea.data[i];
      }
      const py = baseY - (pk / 255) * plotH;
      ctx.lineTo(x, py);
    }
    ctx.lineTo(w, baseY);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = 'rgba(205, 222, 255, 0.72)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let x = 0; x < w; x += 2) {
      const f0 = normToFreq(x / w);
      const f1 = normToFreq((x + 2) / w);
      const b0 = Math.max(1, Math.floor(f0 / binHz));
      const b1 = Math.min(ea.data.length - 1, Math.max(b0, Math.ceil(f1 / binHz)));
      let pk = 0;
      for (let i = b0; i <= b1; i++) {
        if (ea.data[i] > pk) pk = ea.data[i];
      }
      const py = baseY - (pk / 255) * plotH;
      if (x === 0) ctx.moveTo(x, py);
      else ctx.lineTo(x, py);
    }
    ctx.stroke();
  }

  // Draw the 3 tunable frequency band windows + live level fill + horizontal threshold lines!
  for (const key of ['bass', 'mid', 'high']) {
    const b = ea.bands[key];
    const col = FFT_BAND_COLORS[key];
    const { loHz, hiHz } = getBandBounds(b);
    const xLo = freqToNorm(loHz) * w;
    const xHi = freqToNorm(hiHz) * w;
    const xMid = freqToNorm(b.freq) * w;
    const bw = Math.max(4, xHi - xLo);
    const isSel = (ea.selectedBand === key);
    const raw = rawLevels[key] || 0;
    const gated = gatedLevels[key] || 0;
    const triggered = gated > 0.01;
    const threshY = baseY - b.thresh * plotH;

    // Shaded band frequency window
    ctx.fillStyle = triggered ? col.hot : col.fill;
    ctx.fillRect(xLo, padTop, bw, plotH);

    // Live raw band energy column rising from bottom inside the window
    if (raw > 0.005) {
      const lvH = raw * plotH;
      ctx.fillStyle = triggered ? col.stroke : 'rgba(255,255,255,0.12)';
      ctx.globalAlpha = triggered ? 0.34 : 0.45;
      ctx.fillRect(xLo, baseY - lvH, bw, lvH);
      ctx.globalAlpha = 1;
    }

    // Window side borders (stronger when selected or triggered)
    ctx.strokeStyle = col.stroke;
    ctx.globalAlpha = isSel ? 0.95 : (triggered ? 0.78 : 0.42);
    ctx.lineWidth = isSel ? 1.6 : 1;
    ctx.strokeRect(xLo + 0.5, padTop + 0.5, bw - 1, plotH - 1);

    // Center frequency guide line
    ctx.globalAlpha = isSel ? 0.65 : 0.25;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(xMid, padTop);
    ctx.lineTo(xMid, baseY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Horizontal THRESHOLD line across the band window!
    ctx.globalAlpha = 1;
    ctx.strokeStyle = triggered ? '#ffffff' : col.stroke;
    ctx.lineWidth = isSel ? 2 : 1.4;
    ctx.beginPath();
    ctx.moveTo(xLo, threshY);
    ctx.lineTo(xHi, threshY);
    ctx.stroke();

    // Draggable handle dot at (Center Freq, Threshold)
    ctx.fillStyle = isSel ? '#ffffff' : col.stroke;
    ctx.beginPath();
    ctx.arc(xMid, threshY, isSel ? 4.2 : 2.8, 0, Math.PI * 2);
    ctx.fill();
    if (isSel) {
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Band tag at top of window
    ctx.fillStyle = isSel ? '#ffffff' : col.stroke;
    ctx.font = 'bold 9px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(col.label, Math.max(16, Math.min(w - 16, xMid)), padTop + 10);
  }
}

function setFftMeters(bass, mid, high, beat) {
  SynthEffects.meters([bass, mid, high, beat]);
  if ($('fftBass')) $('fftBass').style.width = `${Math.round(Math.min(1, Math.max(0, bass)) * 100)}%`;
  if ($('fftMid')) $('fftMid').style.width = `${Math.round(Math.min(1, Math.max(0, mid)) * 100)}%`;
  if ($('fftHigh')) $('fftHigh').style.width = `${Math.round(Math.min(1, Math.max(0, high)) * 100)}%`;
  if ($('fftBeat')) $('fftBeat').style.width = `${Math.round(Math.min(1, Math.max(0, beat)) * 100)}%`;
}

function formatAudioTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function updateExtAudioButtons() {
  const ea = app.extAudio;
  const m = ea.mode;
  if ($('btnAudioFile')) $('btnAudioFile').classList.toggle('on', m === 'file');
  if ($('btnAudioMic')) $('btnAudioMic').classList.toggle('on', m === 'mic');
  if ($('btnAudioSynth')) $('btnAudioSynth').classList.toggle('on', m === 'synth');
  if ($('btnAudioStop')) $('btnAudioStop').classList.toggle('hidden', !ea.active && !ea.starting);
  if ($('audioTrackBar')) $('audioTrackBar').classList.toggle('hidden', m !== 'file' || !ea.audioEl);
  if ($('btnAudioPlayPause') && ea.audioEl) {
    const playing = !ea.audioEl.paused;
    $('btnAudioPlayPause').innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
    $('btnAudioPlayPause').classList.toggle('on', playing);
  }
  if ($('extAudioStatus')) {
    const labels = {
      off: 'Audio off · Drop a song here',
      file: ea.trackName ? `Song: ${ea.trackName}` : 'Song File → PS1 (60 Hz)',
      mic: 'Live Mic FFT → PS1 (60 Hz)',
      synth: 'Demo Beat 128 BPM → PS1 (60 Hz)',
    };
    $('extAudioStatus').textContent = ea.starting ? 'Starting audio…' : labels[m] || 'Audio input active';
    $('extAudioStatus').title = labels[m] || '';
  }
}

function stopExtAudio(silent = false) {
  const ea = app.extAudio;
  if (ea.analyser) window.CaptureStudio?.onAudioStop(ea.analyser);
  ea.starting = false;
  ea.active = false;
  ea.mode = 'off';
  if (ea.rafId) { cancelAnimationFrame(ea.rafId); ea.rafId = 0; }
  if (ea.synthTimer) { clearInterval(ea.synthTimer); ea.synthTimer = null; }
  if (ea.audioEl) {
    ea.audioEl.pause();
    ea.audioEl.removeAttribute('src');
    ea.audioEl.load();
    ea.audioEl = null;
  }
  if (ea.objectUrl) {
    try { URL.revokeObjectURL(ea.objectUrl); } catch {}
    ea.objectUrl = '';
  }
  ea.trackName = '';
  ea.gainNode = null;
  ea.seeking = false;
  if (ea.stream) {
    ea.stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
    ea.stream = null;
  }
  if (ea.ctx) {
    ea.ctx.close().catch(() => {});
    ea.ctx = null;
  }
  ea.analyser = null;
  ea.data = null;
  ea.beatEnv = 0;
  ea.lastBeatAt = ea.lastSentAt = 0;
  setFftMeters(0, 0, 0, 0);
  updateExtAudioButtons();
  drawFftSpectrum();
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send('AUD 0 0 0 0');
  }
  if (!silent) notify('Audio FFT stopped.');
}

function tickExtAudio() {
  const ea = app.extAudio;
  if (!ea.active || !ea.analyser || !ea.data) return;

  // Keep feeding the emulator when the analyser panel is closed, but don't
  // repaint a hidden spectrum or update its transport every animation frame.
  const visible = !$('synthWorkspace').hidden || !$('synthFxWorkspace').hidden ||
    (app.circuitTabOpen && app.circuitSubtab === 'patch');
  if (visible && ea.mode === 'file' && ea.audioEl && !ea.seeking) {
    const dur = ea.audioEl.duration;
    const cur = ea.audioEl.currentTime || 0;
    if (Number.isFinite(dur) && dur > 0) {
      if ($('audioSeek')) $('audioSeek').value = String(Math.round((cur / dur) * 1000));
      const time = `${formatAudioTime(cur)} / ${formatAudioTime(dur)}`;
      if ($('audioTime').textContent !== time) $('audioTime').textContent = time;
    }
  }

  ea.analyser.getByteFrequencyData(ea.data);

  const binHz = (ea.ctx ? ea.ctx.sampleRate : 48000) / ea.analyser.fftSize;
  const evalBand = (band) => {
    const { loHz, hiHz } = getBandBounds(band);
    const lo = Math.min(ea.data.length - 1, Math.max(1, Math.floor(loHz / binHz)));
    const hi = Math.min(ea.data.length - 1, Math.max(lo, Math.ceil(hiHz / binHz)));
    let sum = 0;
    let peak = 0;
    for (let i = lo; i <= hi; i++) {
      const v = ea.data[i] / 255;
      sum += v;
      if (v > peak) peak = v;
    }
    const avg = sum / (hi - lo + 1);
    const raw = Math.min(1, avg * 0.58 + peak * 0.52);
    const th = band.thresh || 0;
    const gated = raw <= th ? 0 : Math.min(1, (raw - th) / Math.max(0.05, 1 - th));
    return { raw, gated };
  };

  const bRes = evalBand(ea.bands.bass);
  const mRes = evalBand(ea.bands.mid);
  const hRes = evalBand(ea.bands.high);
  const bass = bRes.gated;
  const mid = mRes.gated;
  const high = hRes.gated;

  ea.bassAvg = ea.bassAvg * 0.92 + bRes.raw * 0.08;
  const now = performance.now();
  const beatGate = Math.max(ea.bands.bass.thresh + 0.06, ea.bassAvg * 1.28 + 0.05);
  if (bRes.raw > beatGate && bRes.gated > 0.12 && (now - ea.lastBeatAt) > 165) {
    ea.beatEnv = 1.0;
    ea.lastBeatAt = now;
  } else {
    ea.beatEnv = Math.max(0, ea.beatEnv * 0.86 - 0.01);
  }
  const beat = Math.min(1, Math.max(ea.beatEnv, bass > 0.80 ? bass : 0));

  if (visible) {
    setFftMeters(bass, mid, high, beat);
    drawFftSpectrum(
      { bass: bRes.raw, mid: mRes.raw, high: hRes.raw },
      { bass, mid, high }
    );
  }

  if (app.ws && app.ws.readyState === WebSocket.OPEN && (now - ea.lastSentAt) >= 16) {
    ea.lastSentAt = now;
    app.ws.send(`AUD ${bass.toFixed(2)} ${mid.toFixed(2)} ${high.toFixed(2)} ${beat.toFixed(2)}`);
  }
  ea.rafId = requestAnimationFrame(tickExtAudio);
}

async function startExtAudio(mode, file = null) {
  stopExtAudio(true);
  const ea = app.extAudio;
  let ctx = null;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    ctx = new AudioCtx();
    // Claim the context before the first await. A later source or Stop All
    // invalidates it, including while a microphone prompt is outstanding.
    ea.ctx = ctx;
    ea.starting = true;
    updateExtAudioButtons();
    if (ctx.state === 'suspended') await ctx.resume();
    if (ea.ctx !== ctx) return;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.68;

    if (mode === 'file') {
      if (!file) throw new Error('No audio file selected.');
      const url = ea.objectUrl = URL.createObjectURL(file);
      const audioEl = ea.audioEl = new Audio();
      audioEl.src = url;
      audioEl.loop = true;
      audioEl.preload = 'auto';
      const src = ctx.createMediaElementSource(audioEl);
      const gainNode = ctx.createGain();
      const volPct = $('audioVol') ? Number($('audioVol').value) : 75;
      gainNode.gain.value = volPct / 100;
      // Tap AnalyserNode PRE-FADER so muting speaker volume still drives PS1 FFT at 100%!
      src.connect(analyser);
      analyser.connect(gainNode);
      gainNode.connect(ctx.destination);
      ea.trackName = file.name;
      ea.gainNode = gainNode;
      await audioEl.play();
      if (ea.ctx !== ctx) return;
    } else if (mode === 'mic') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Microphone input is not available in this browser view — use Load Song... or Demo Beat!');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (ea.ctx !== ctx) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      ea.stream = stream;
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
        if (ea.stream !== stream) return;
        stopExtAudio(true);
        notify('Microphone disconnected.', 'warn');
      }, { once: true });
      const src = ctx.createMediaStreamSource(stream);
      src.connect(analyser);
    } else if (mode === 'synth') {
      // Built-in 128 BPM industrial/breakcore pulse synth -> AnalyserNode + gentle speaker monitor
      const bus = ctx.createGain();
      bus.gain.value = 0.95;
      bus.connect(analyser);
      const mon = ctx.createGain();
      mon.gain.value = 0.14;
      bus.connect(mon);
      mon.connect(ctx.destination);

      // Noise buffer for crisp snare/hat
      const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.25), ctx.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;

      let step = 0;
      const fireStep = () => {
        if (ea.ctx !== ctx) return;
        const t = ctx.currentTime;
        const s = step % 16;
        // Punchy 4-on-the-floor + syncopated kick
        if (s === 0 || s === 4 || s === 8 || s === 12 || s === 14) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(145, t);
          osc.frequency.exponentialRampToValueAtTime(36, t + 0.12);
          g.gain.setValueAtTime(s === 14 ? 0.55 : 0.95, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
          osc.connect(g);
          g.connect(bus);
          osc.start(t);
          osc.stop(t + 0.22);
        }
        // Mid synth stab on off-beats
        if (s === 2 || s === 6 || s === 10 || s === 15) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          const notes = [220, 261.6, 329.6, 440, 293.7];
          osc.frequency.setValueAtTime(notes[step % notes.length], t);
          g.gain.setValueAtTime(0.32, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
          osc.connect(g);
          g.connect(bus);
          osc.start(t);
          osc.stop(t + 0.12);
        }
        // Crisp high-frequency hat on odd 16ths + snare crack on 4/12
        if (s % 2 === 1 || s === 4 || s === 12) {
          const n = ctx.createBufferSource();
          n.buffer = noiseBuf;
          const hp = ctx.createBiquadFilter();
          hp.type = (s === 4 || s === 12) ? 'bandpass' : 'highpass';
          hp.frequency.value = (s === 4 || s === 12) ? 1800 : 6500;
          const g = ctx.createGain();
          g.gain.setValueAtTime((s === 4 || s === 12) ? 0.5 : 0.28, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + ((s === 4 || s === 12) ? 0.12 : 0.05));
          n.connect(hp);
          hp.connect(g);
          g.connect(bus);
          n.start(t);
          n.stop(t + 0.14);
        }
        step++;
      };
      fireStep();
      ea.synthTimer = setInterval(fireStep, 117); // 128 BPM 16th notes!
    }

    ea.starting = false;
    ea.analyser = analyser;
    ea.data = new Uint8Array(analyser.frequencyBinCount);
    ea.active = true;
    ea.mode = mode;
    ea.bassAvg = 0.12;
    ea.beatEnv = 0;
    updateExtAudioButtons();
    ea.rafId = requestAnimationFrame(tickExtAudio);
    notify(mode === 'synth'
      ? 'Demo Beat at 128 BPM. Audio levels are available to Video Synth and Patchbay.'
      : (mode === 'file'
        ? `Playing "${ea.trackName}" — 60 Hz 3-Band FFT streaming straight into PS1 hardware!`
        : 'Live Microphone 3-Band FFT streaming straight into PS1 hardware!'));
  } catch (e) {
    if (ea.ctx !== ctx) return;
    stopExtAudio(true);
    notify(`Audio input error: ${e.message}`, 'warn');
  }
}

// =========================================================================
// CROSS-GAME ORGAN SAMPLER (HARVEST & GRAFT REAL PS1 TEXTURES & PALETTES!)
// =========================================================================
async function fetchOrgans() {
  try {
    const r = await api('/api/organs');
    app.organs = r.organs || [];
    renderOrgans();
  } catch {}
}

async function graftOrgan(organ, part) {
  if (!app.connected) { notify('Launch a PS1 game first before grafting!', 'warn'); return; }
  try {
    const r = await api('/api/organs/graft', { id: organ.id, part, mode: app.organMode });
    const partsLabel = (r.graftedParts || [part]).join(' + ');
    notify(`Grafted "${organ.name}" (${partsLabel}, ${app.organMode}) straight into live PS1 VRAM!`);
  } catch (e) {
    notify(`Organ graft failed: ${e.message}`, 'err');
  }
}

function renderOrgans() {
  const listEl = $('organList');
  if (!listEl) return;
  const items = app.organs || [];
  if (items.length === 0) {
    listEl.innerHTML = '<div class="rack-empty">Boot any PS1 game and click <strong>Harvest</strong> to capture its real 3D textures &amp; palettes into your Organ Bank!</div>';
    return;
  }
  listEl.innerHTML = '';
  for (const o of items) {
    const card = document.createElement('div');
    card.className = 'organ-card';

    if (o.hasThumb) {
      const img = document.createElement('img');
      img.className = 'organ-thumb';
      img.src = `/api/organs/thumb/${encodeURIComponent(o.id)}.png`;
      img.alt = o.name;
      card.appendChild(img);
    }

    const info = document.createElement('div');
    info.className = 'organ-info';
    const nameEl = document.createElement('div');
    nameEl.className = 'organ-name';
    nameEl.textContent = o.name;
    const metaEl = document.createElement('div');
    metaEl.className = 'organ-meta';
    metaEl.textContent = `${o.gameTitle || 'PS1'} · ${o.texW}×${o.texH}`;
    info.appendChild(nameEl);
    info.appendChild(metaEl);

    const btns = document.createElement('div');
    btns.className = 'row-gap';

    const mkBtn = (txt, title, fn, cls = 'rack-mini-btn') => {
      const b = document.createElement('button');
      b.className = cls;
      b.textContent = txt;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };

    btns.appendChild(mkBtn('Tex', `Graft 3D Textures from "${o.name}" into the running game`, () => graftOrgan(o, 'textures')));
    btns.appendChild(mkBtn('Pal', `Graft Color Palettes (CLUTs) from "${o.name}" into the running game`, () => graftOrgan(o, 'palettes')));
    btns.appendChild(mkBtn('Both', `Graft BOTH Textures & Color Palettes from "${o.name}"`, () => graftOrgan(o, 'both'), 'rack-mini-btn on'));
    btns.appendChild(mkBtn('×', 'Delete this harvested organ', async () => {
      try {
        const res = await api(`/api/organs/${encodeURIComponent(o.id)}`, null, 'DELETE');
        app.organs = res.organs || [];
        renderOrgans();
        notify(`Deleted organ "${o.name}".`);
      } catch (e) { notify(e.message, 'err'); }
    }));

    card.appendChild(info);
    card.appendChild(btns);
    listEl.appendChild(card);
  }
}

// Circuit Lab moves between the game effects card and the synth drawer.
// The selected tab can survive navigation while its controls are hidden.
function syncCircuitVisibility() {
  const visible = !document.hidden && !document.querySelector('.studio').classList.contains('theater') &&
    ((!$('studioWorkspace').hidden && $('tab-circuit').classList.contains('active')) ||
     (!$('synthFxWorkspace').hidden && $('vsRack').open));
  if (visible === app.circuitTabOpen) return;
  app.circuitTabOpen = visible;
  if (visible) {
    if (app.connected) refreshCircuitStatus();
    if (app.circuitSubtab === 'hw') fetchOrgans();
  }
}

let circuitRequest = 0, circuitBusy = false;
async function refreshCircuitStatus() {
  const request = ++circuitRequest;
  const session = app.sessionId;
  circuitBusy = true;
  try {
    const r = await api('/api/circuit/status');
    if (request !== circuitRequest || !app.connected || session !== app.sessionId) return;
    app.circuitModules = r.modules || [];
    app.circuitTr1Modes = r.tr1Modes || [];
    app.circuitDoaModes = r.doaModes || [];
    app.circuitGermsModes = r.germsModes || [];
    app.circuitRecipes = r.recipes || [];

    const tel = r.telemetry || {};
    if ($('meterSpu')) $('meterSpu').style.width = `${Math.round((tel.spuEnergy || 0) * 100)}%`;
    if ($('meterMotion')) $('meterMotion').style.width = `${Math.round((tel.motionEnergy || 0) * 100)}%`;
    if ($('statPolysBent')) $('statPolysBent').textContent = String(tel.lastPolysBent || 0);
    if ($('spuHookBadge')) {
      const hooked = Boolean(tel.spuHooked);
      $('spuHookBadge').textContent = hooked ? `SPU Hook Live · ${tel.spuCmdTicks || 0}t` : 'SPU Ready';
      $('spuHookBadge').classList.toggle('found', hooked);
    }

    const rad = r.radar || {};
    if (rad.gteMatrices || rad.hotMotion || rad.vertexClusters) {
      updateRadarPills(rad);
    }

    const hm = r.hwMods || {};
    if ($('hwCdScratch') && document.activeElement !== $('hwCdScratch')) {
      $('hwCdScratch').value = hm.cdScratchRate || 0;
      $('valCdScratch').textContent = `${hm.cdScratchRate || 0}%`;
    }
    if ($('hwDither') && document.activeElement !== $('hwDither')) {
      $('hwDither').value = String(hm.ditherMode ?? 1);
    }
    if ($('chkHwBnwMdec')) $('chkHwBnwMdec').checked = Boolean(hm.bnwMdec);
    if ($('hwSpuSpeed') && document.activeElement !== $('hwSpuSpeed')) {
      $('hwSpuSpeed').value = hm.spuSpeed ?? 100;
      if ($('valSpuTapeSpeed')) $('valSpuTapeSpeed').textContent = `${hm.spuSpeed ?? 100}%`;
    }
    if ($('hwSpuInterp') && document.activeElement !== $('hwSpuInterp')) {
      $('hwSpuInterp').value = String(hm.spuInterp ?? 2);
    }
    if ($('chkHwSpuMono')) $('chkHwSpuMono').checked = Boolean(hm.spuMono);

    renderCircuitRack();
    renderCircuitRecipes();
  } catch (error) {
    if (request === circuitRequest && app.connected && app.circuitTabOpen) {
      notify('Could not refresh Circuit Lab. ' + error.message, 'warn');
    }
  } finally {
    if (request === circuitRequest) circuitBusy = false;
  }
}

function updateRadarPills(rad) {
  const m = $('radarMatCount');
  const h = $('radarHotCount');
  const v = $('radarVertCount');
  if (m) { m.textContent = `GTE Matrices: ${rad.gteMatrices || 0}`; m.classList.toggle('found', (rad.gteMatrices || 0) > 0); }
  if (h) { h.textContent = `Hot Motion: ${rad.hotMotion || 0}`; h.classList.toggle('found', (rad.hotMotion || 0) > 0); }
  if (v) { v.textContent = `3D Verts: ${rad.vertexClusters || 0}`; v.classList.toggle('found', (rad.vertexClusters || 0) > 0); }
}

function renderCircuitRack() {
  const listEl = $('circuitRackList');
  if (!listEl) return;
  const mods = app.circuitModules || [];
  const tr1 = app.circuitTr1Modes || [];
  const doa = app.circuitDoaModes || [];
  const germs = app.circuitGermsModes || [];
  const total = mods.length + tr1.length + doa.length + germs.length;
  $('circuitRackCount').textContent = `(${total})`;

  if (total === 0) {
    if (app.rackSig !== 'EMPTY') {
      app.rackSig = 'EMPTY';
      listEl.innerHTML = '<div class="rack-empty">Stack GPU Bends, Living Waves, Patch Cables, SPU Audio, or VRAM FX above — drag their live sliders right here!</div>';
    }
    return;
  }

  // Structural signature: only rebuild DOM when module list or bypass states change (never interrupt slider drags!)
  const sig = mods.map((m) => `${m.id}:${m.kind}:${m.enabled ? 1 : 0}:${m.label}:${m.count ?? ''}`).join('|')
    + '||' + tr1.map((t) => `tr1:${t.mode}`).join('|')
    + '||' + doa.map((d) => `doa:${d.mode}`).join('|')
    + '||' + germs.map((g) => `germs:${g.mode}`).join('|');

  if (sig === app.rackSig) {
    if (app.rackDragging) return;
    // Smoothly update non-focused slider values & labels in-place
    for (const m of mods) {
      const sIn = listEl.querySelector(`input[data-rack-id="${m.id}"][data-param="strength"]`);
      if (sIn && document.activeElement !== sIn) {
        sIn.value = m.strength ?? 65;
        const lbl = listEl.querySelector(`[data-rack-val="${m.id}:strength"]`);
        if (lbl) lbl.textContent = `${m.strength ?? 65}%`;
      }
      const pIn = listEl.querySelector(`input[data-rack-id="${m.id}"][data-param="speed"]`);
      if (pIn && document.activeElement !== pIn) {
        pIn.value = m.speed ?? 0;
        const lbl = listEl.querySelector(`[data-rack-val="${m.id}:speed"]`);
        if (lbl) lbl.textContent = `${m.speed ?? 0}`;
      }
      const coverage = listEl.querySelector(`input[data-rack-id="${m.id}"][data-param="spread"]`);
      if (coverage && document.activeElement !== coverage) {
        coverage.value = m.spread;
        listEl.querySelector(`[data-rack-val="${m.id}:spread"]`).textContent = m.spread + '%';
      }
    }
    for (const tm of tr1) {
      const tIn = listEl.querySelector(`input[data-rack-tr1="${tm.mode}"]`);
      if (tIn && document.activeElement !== tIn) {
        tIn.value = tm.strength ?? 55;
        const lbl = listEl.querySelector(`[data-rack-tr1-val="${tm.mode}"]`);
        if (lbl) lbl.textContent = `${tm.strength ?? 55}%`;
      }
    }
    for (const dm of doa) {
      const dIn = listEl.querySelector(`input[data-rack-doa="${dm.mode}"]`);
      if (dIn && document.activeElement !== dIn) {
        dIn.value = dm.strength ?? 60;
        const lbl = listEl.querySelector(`[data-rack-doa-val="${dm.mode}"]`);
        if (lbl) lbl.textContent = `${dm.strength ?? 60}%`;
      }
    }
    for (const gm of germs) {
      const gIn = listEl.querySelector(`input[data-rack-germs="${gm.mode}"]`);
      if (gIn && document.activeElement !== gIn) {
        gIn.value = gm.strength ?? 60;
        const lbl = listEl.querySelector(`[data-rack-germs-val="${gm.mode}"]`);
        if (lbl) lbl.textContent = `${gm.strength ?? 60}%`;
      }
    }
    return;
  }
  app.rackSig = sig;

  const mkRackSlider = ({ label, min, max, value, suffix, dataAttrs, onInput, onChange }) => {
    const item = document.createElement('div');
    item.className = 'rack-slider-item';
    const head = document.createElement('div');
    head.className = 'rack-slider-head';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = label;
    const valSpan = document.createElement('span');
    valSpan.className = 'rack-slider-val';
    valSpan.textContent = `${value}${suffix}`;
    if (dataAttrs.valKey) valSpan.dataset.rackVal = dataAttrs.valKey;
    if (dataAttrs.tr1ValKey) valSpan.dataset.rackTr1Val = dataAttrs.tr1ValKey;
    if (dataAttrs.doaValKey) valSpan.dataset.rackDoaVal = dataAttrs.doaValKey;
    if (dataAttrs.germsValKey) valSpan.dataset.rackGermsVal = dataAttrs.germsValKey;
    head.appendChild(nameSpan);
    head.appendChild(valSpan);

    const input = document.createElement('input');
    input.type = 'range';
    input.setAttribute('aria-label', label);
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    if (dataAttrs.id !== undefined) input.dataset.rackId = String(dataAttrs.id);
    if (dataAttrs.param) input.dataset.param = dataAttrs.param;
    if (dataAttrs.tr1Mode) input.dataset.rackTr1 = dataAttrs.tr1Mode;
    if (dataAttrs.doaMode) input.dataset.rackDoa = dataAttrs.doaMode;
    if (dataAttrs.germsMode) input.dataset.rackGerms = dataAttrs.germsMode;

    let previousValue = Number(input.value);
    const startDrag = () => { previousValue = Number(input.value); app.rackDragging = true; };
    input.addEventListener('pointerdown', startDrag);
    input.addEventListener('keydown', () => { if (!app.rackDragging) startDrag(); });
    const endDrag = () => { app.rackDragging = false; };
    input.addEventListener('pointerup', endDrag);
    input.addEventListener('pointercancel', endDrag);
    input.addEventListener('blur', endDrag);

    input.addEventListener('input', () => {
      valSpan.textContent = `${input.value}${suffix}`;
      onInput(Number(input.value));
    });
    input.addEventListener('change', () => {
      app.rackDragging = false;
      onChange(Number(input.value), previousValue);
      previousValue = Number(input.value);
    });

    item.appendChild(head);
    item.appendChild(input);
    return item;
  };

  listEl.innerHTML = '';
  for (let i = mods.length - 1; i >= 0; i--) {
    const m = mods[i];
    const row = document.createElement('div');
    row.className = `rack-row kind-${m.kind}` + (m.enabled ? '' : ' disabled');

    const top = document.createElement('div');
    top.className = 'rack-row-top';

    const info = document.createElement('div');
    info.className = 'rack-row-info';
    const title = document.createElement('div');
    title.className = 'rack-row-title';
    title.textContent = m.label;
    info.appendChild(title);
    if (m.kind === 'wave' && m.count) {
      const meta = document.createElement('div');
      meta.className = 'rack-row-meta';
      meta.textContent = `${m.count} live targets`;
      info.appendChild(meta);
    }

    const btns = document.createElement('div');
    btns.className = 'row-gap';

    const btnOn = document.createElement('button');
    btnOn.className = 'rack-mini-btn' + (m.enabled ? ' on' : '');
    btnOn.textContent = m.enabled ? 'ON' : 'BYP';
    btnOn.title = 'Bypass or re-enable this module live';
    btnOn.addEventListener('click', async () => {
      try { await api('/api/circuit/mod/update', { id: m.id, action: 'toggle' }); }
      catch (error) { notify(error.message, 'err'); }
      refreshCircuitStatus();
    });

    const btnDel = document.createElement('button');
    btnDel.className = 'rack-mini-btn';
    btnDel.textContent = '×';
    btnDel.title = 'Unplug & restore this module cleanly';
    btnDel.addEventListener('click', async () => {
      await api('/api/circuit/mod/remove', { id: m.id });
      refreshCircuitStatus();
    });

    btns.appendChild(btnOn);
    btns.appendChild(btnDel);
    top.appendChild(info);
    top.appendChild(btns);
    row.appendChild(top);

    const hasSpeed = (m.kind !== 'cable');
    const sliders = document.createElement('div');
    sliders.className = 'rack-sliders' + (hasSpeed ? '' : ' single');

    const strLabel = m.kind === 'wave' ? 'Depth' : (m.kind === 'cable' ? 'Gain' : (m.kind === 'spu' ? 'SPU Depth' : 'Strength'));
    sliders.appendChild(mkRackSlider({
      label: strLabel,
      min: 5,
      max: 100,
      value: m.strength ?? 65,
      suffix: '%',
      dataAttrs: { id: m.id, param: 'strength', valKey: `${m.id}:strength` },
      onInput: (val) => {
        m.strength = val;
        if (app.ws && app.ws.readyState === WebSocket.OPEN) app.ws.send(`MOD ${m.id} ${val} -1`);
      },
      onChange: (val, previousValue) => {
        api('/api/circuit/mod/update', { id: m.id, action: 'set', strength: val, previousValue }).catch(() => {});
      },
    }));

    if (hasSpeed) {
      sliders.appendChild(mkRackSlider({
        label: 'Speed',
        min: m.kind === 'wave' ? 1 : 0,
        max: 100,
        value: m.speed ?? 35,
        suffix: '',
        dataAttrs: { id: m.id, param: 'speed', valKey: `${m.id}:speed` },
        onInput: (val) => {
          m.speed = val;
          if (app.ws && app.ws.readyState === WebSocket.OPEN) app.ws.send(`MOD ${m.id} -1 ${val}`);
        },
        onChange: (val, previousValue) => {
          api('/api/circuit/mod/update', { id: m.id, action: 'set', speed: val, previousValue }).catch(() => {});
        },
      }));
    }

    if (m.kind === 'gpu' && GT2Signal.effects.includes(m.fx)) {
      const coverage = mkRackSlider({
        label: 'Coverage from bottom', min: 5, max: 100, value: m.spread ?? 100, suffix: '%',
        dataAttrs: { id: m.id, param: 'spread', valKey: m.id + ':spread' },
        onInput: (val) => {
          m.spread = val;
          if (app.ws && app.ws.readyState === WebSocket.OPEN) app.ws.send(`MOD ${m.id} -1 -1 ${val}`);
        },
        onChange: (val, previousValue) => {
          api('/api/circuit/mod/update', { id: m.id, action: 'set', spread: val, previousValue }).catch(() => {});
        },
      });
      coverage.style.gridColumn = '1 / -1';
      sliders.appendChild(coverage);
    }
    row.appendChild(sliders);
    listEl.appendChild(row);
  }

  for (const tm of tr1) {
    const row = document.createElement('div');
    row.className = 'rack-row kind-tr1';
    const top = document.createElement('div');
    top.className = 'rack-row-top';
    const info = document.createElement('div');
    info.className = 'rack-row-info';
    info.innerHTML = `<div class="rack-row-title">3D Engine Loop: ${tm.mode}</div>`;
    const btnDel = document.createElement('button');
    btnDel.className = 'rack-mini-btn';
    btnDel.textContent = '×';
    btnDel.title = 'Stop this stacked 3D loop';
    btnDel.addEventListener('click', async () => {
      await api('/api/circuit/mod/remove', { tr1Mode: tm.mode });
      refreshCircuitStatus();
    });
    top.appendChild(info);
    top.appendChild(btnDel);
    row.appendChild(top);

    const sliders = document.createElement('div');
    sliders.className = 'rack-sliders single';
    sliders.appendChild(mkRackSlider({
      label: 'Strength',
      min: 5,
      max: 100,
      value: tm.strength ?? 55,
      suffix: '%',
      dataAttrs: { tr1Mode: tm.mode, tr1ValKey: tm.mode },
      onInput: (val) => {
        tm.strength = val;
        if (app.ws && app.ws.readyState === WebSocket.OPEN) app.ws.send(`TR1M ${tm.mode} ${val}`);
      },
      onChange: (val, previousValue) => {
        api('/api/circuit/mod/update', { tr1Mode: tm.mode, strength: val, previousValue }).catch(() => {});
      },
    }));
    row.appendChild(sliders);
    listEl.appendChild(row);
  }

  for (const dm of doa) {
    const row = document.createElement('div');
    row.className = 'rack-row kind-tr1';
    const top = document.createElement('div');
    top.className = 'rack-row-top';
    const info = document.createElement('div');
    info.className = 'rack-row-info';
    info.innerHTML = `<div class="rack-row-title">DOA 3D Loop: ${dm.mode}</div>`;
    const btnDel = document.createElement('button');
    btnDel.className = 'rack-mini-btn';
    btnDel.textContent = '×';
    btnDel.title = 'Stop this stacked Dead or Alive 3D loop';
    btnDel.addEventListener('click', async () => {
      await api('/api/circuit/mod/remove', { doaMode: dm.mode });
      refreshCircuitStatus();
    });
    top.appendChild(info);
    top.appendChild(btnDel);
    row.appendChild(top);

    const sliders = document.createElement('div');
    sliders.className = 'rack-sliders single';
    sliders.appendChild(mkRackSlider({
      label: 'Strength',
      min: 5,
      max: 100,
      value: dm.strength ?? 60,
      suffix: '%',
      dataAttrs: { doaMode: dm.mode, doaValKey: dm.mode },
      onInput: (val) => {
        dm.strength = val;
        if (app.ws && app.ws.readyState === WebSocket.OPEN) app.ws.send(`DOAM ${dm.mode} ${val}`);
      },
      onChange: (val, previousValue) => {
        api('/api/circuit/mod/update', { doaMode: dm.mode, strength: val, previousValue }).catch(() => {});
      },
    }));
    row.appendChild(sliders);
    listEl.appendChild(row);
  }

  for (const gm of germs) {
    const row = document.createElement('div');
    row.className = 'rack-row kind-tr1';
    const top = document.createElement('div');
    top.className = 'rack-row-top';
    const info = document.createElement('div');
    info.className = 'rack-row-info';
    info.innerHTML = `<div class="rack-row-title">Germs 3D Loop: ${gm.mode}</div>`;
    const btnDel = document.createElement('button');
    btnDel.className = 'rack-mini-btn';
    btnDel.textContent = '×';
    btnDel.title = 'Stop this stacked Germs 3D loop';
    btnDel.addEventListener('click', async () => {
      await api('/api/circuit/mod/remove', { germsMode: gm.mode });
      refreshCircuitStatus();
    });
    top.appendChild(info);
    top.appendChild(btnDel);
    row.appendChild(top);

    const sliders = document.createElement('div');
    sliders.className = 'rack-sliders single';
    sliders.appendChild(mkRackSlider({
      label: 'Strength',
      min: 5,
      max: 100,
      value: gm.strength ?? 60,
      suffix: '%',
      dataAttrs: { germsMode: gm.mode, germsValKey: gm.mode },
      onInput: (val) => {
        gm.strength = val;
        if (app.ws && app.ws.readyState === WebSocket.OPEN) app.ws.send(`GERMM ${gm.mode} ${val}`);
      },
      onChange: (val, previousValue) => {
        api('/api/circuit/mod/update', { germsMode: gm.mode, strength: val, previousValue }).catch(() => {});
      },
    }));
    row.appendChild(sliders);
    listEl.appendChild(row);
  }
}

let recipeSignature;
function renderCircuitRecipes() {
  const listEl = $('circuitRecipeList');
  if (!listEl) return;
  const items = app.circuitRecipes || [];
  const signature = JSON.stringify(items);
  if (recipeSignature === signature) return;
  recipeSignature = signature;
  if (items.length === 0) {
    listEl.innerHTML = '<div class="rack-empty">Build a wild multi-hardware stack and save it as a reusable 1-click Recipe!</div>';
    return;
  }
  listEl.innerHTML = '';
  for (const rcp of items) {
    const row = document.createElement('div');
    row.className = 'rack-row';
    const count = (rcp.modules ? rcp.modules.length : 0) + (rcp.tr1Modes ? rcp.tr1Modes.length : 0) + (rcp.doaModes ? rcp.doaModes.length : 0) + (rcp.germsModes ? rcp.germsModes.length : 0)
      + Number(!!rcp.vramFxLoop?.enabled) + Number(!!rcp.ramFeedLoop?.enabled)
      + Number(Object.entries({cdScratchRate:0,ditherMode:1,bnwMdec:false,spuInterp:2,spuSpeed:100,spuMono:false}).some(([k,v]) => rcp.hwMods?.[k]!=null && rcp.hwMods[k]!==v));

    const info = document.createElement('div');
    info.className = 'rack-row-info';
    const title = document.createElement('div');
    title.className = 'rack-row-title';
    title.textContent = rcp.name;
    const meta = document.createElement('div');
    meta.className = 'rack-row-meta';
    meta.textContent = `${count} stacked module${count === 1 ? '' : 's'} · ${rcp.gameTitle || 'Universal PS1'}`;
    info.appendChild(title);
    info.appendChild(meta);

    const btns = document.createElement('div');
    btns.className = 'row-gap';

    for (const replace of [false,true]) {
      const button = document.createElement('button');
      button.className = 'btn btn-sm' + (replace ? '' : ' btn-teal');
      button.textContent = replace ? 'Replace' : 'Stack';
      button.addEventListener('click', async () => {
        try {
          const res = await api('/api/circuit/recipes/apply', { id: rcp.id, replace });
          Studio.reflectRack(res.rack);
          notify(`Applied "${rcp.name}" · ${res.appliedCount} effects`);
          await refreshCircuitStatus();
        } catch (e) { notify(e.message, 'err'); }
      });
      btns.appendChild(button);
    }

    const btnDel = document.createElement('button');
    btnDel.className = 'rack-mini-btn';
    btnDel.textContent = '×';
    btnDel.title = 'Delete this Recipe';
    btnDel.addEventListener('click', async () => {
      await api(`/api/circuit/recipes/${encodeURIComponent(rcp.id)}`, null, 'DELETE');
      refreshCircuitStatus();
    });

    btns.appendChild(btnDel);
    row.appendChild(info);
    row.appendChild(btns);
    listEl.appendChild(row);
  }
}

// =========================================================================
// PER-GAME NAMED SAVE STATES, BUILT-IN CHAPTER WARPER & PORTABLE PACKS
// =========================================================================
function setSavestateDrawerTab(tab) {
  app.ssDrawerTab = (tab === 'warps') ? 'warps' : 'bookmarks';
  document.querySelectorAll('#ssDrawerTabSwitch .seg').forEach((b) => {
    b.classList.toggle('active', b.dataset.sstab === app.ssDrawerTab);
  });
  if ($('ssBookmarksPanel')) $('ssBookmarksPanel').classList.toggle('hidden', app.ssDrawerTab !== 'bookmarks');
  if ($('ssWarpsPanel')) $('ssWarpsPanel').classList.toggle('hidden', app.ssDrawerTab !== 'warps');
}

async function fetchSavestates(autoPickTab = false) {
  try {
    const r = await api('/api/savestates');
    app.savestates = r.savestates || [];
    app.warps = r.warps || [];
    if (r.currentGame) app.currentGame = r.currentGame;
    renderSavestates();
    renderWarps();
    if (autoPickTab && app.warps.length > 0) {
      const curKey = app.currentGame ? app.currentGame.gameKey : '';
      const hasForCur = curKey && app.savestates.some(currentDiscSave);
      if (!hasForCur) setSavestateDrawerTab('warps');
    }
  } catch {}
}

function renderWarps() {
  const el = $('warpList');
  if (!el) return;
  const warps = app.warps || [];
  const badge = $('warpCountBadge');
  if (badge) {
    badge.textContent = String(warps.length);
    badge.classList.toggle('hidden', warps.length === 0);
  }
  if (warps.length === 0) {
    el.innerHTML = `<div class="game-list-empty">Built-in 1-click Chapter &amp; Level Warps are available when running <strong>Germs: Nerawareta Machi</strong> (12 chapters) or <strong>Tomb Raider (PS1)</strong> (16 levels). Load either disc to unlock!</div>`;
    return;
  }
  el.innerHTML = '';
  for (const w of warps) {
    const card = document.createElement('div');
    card.className = 'warp-card';

    const head = document.createElement('div');
    head.className = 'warp-card-head';
    const nameEl = document.createElement('div');
    nameEl.className = 'warp-name';
    nameEl.textContent = w.name;
    const areaEl = document.createElement('span');
    areaEl.className = 'warp-area';
    areaEl.textContent = w.area || 'Warp';
    head.appendChild(nameEl);
    head.appendChild(areaEl);

    const descEl = document.createElement('div');
    descEl.className = 'warp-desc';
    descEl.textContent = w.desc || '';

    const btn = document.createElement('button');
    btn.className = 'btn btn-teal btn-sm full';
    btn.textContent = app.warping ? 'Warping...' : 'Warp Here';
    btn.disabled = Boolean(app.warping);
    btn.addEventListener('click', () => triggerChapterWarp(w));

    card.appendChild(head);
    card.appendChild(descEl);
    card.appendChild(btn);
    el.appendChild(card);
  }
}

async function triggerChapterWarp(w) {
  if (!app.connected) { notify('Launch your disc first before warping!', 'warn'); return; }
  if (app.warping) return;
  app.warping = true;
  renderWarps();
  const banner = $('warpStatusBanner');
  if (banner) {
    banner.textContent = `Warping to ${w.name}... (streaming directly from your disc)`;
    banner.classList.remove('hidden');
  }
  notify(`Warping to "${w.name}"...`, 'warn');

  const pollTimer = setInterval(async () => {
    try {
      const st = await api('/api/warp/status');
      if (st && st.detail && banner) banner.textContent = st.detail;
    } catch {}
  }, 550);

  try {
    const r = await api('/api/warp/jump', { warpId: w.id });
    clearInterval(pollTimer);
    if (!r || !r.ok) throw new Error((r && r.error) || 'Chapter warp failed');
    $('chkVideoLive').checked = false;
    $('chkShapeLoop').checked = false;
    $('chkImageLive').checked = false;
    $('chkRamStream').checked = false;
    resetTr1SlidersUI(false);
    resetDoaSlidersUI(false);
    resetGermsSlidersUI(false);
    document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => b.classList.remove('active'));
    $('savestatesDrawer').close();
    notify(`Warped straight to "${w.name}"! (Checkpoint updated)`);
    await pollStatus();
    autoDetectRegions(true);
  } catch (e) {
    clearInterval(pollTimer);
    notify(`Chapter warp failed: ${e.message}`, 'err');
  } finally {
    app.warping = false;
    if (banner) banner.classList.add('hidden');
    renderWarps();
  }
}

async function exportSavestatePackUI() {
  try {
    const scope = app.ssFilter === 'all' ? 'all' : 'current';
    const curKey = app.currentGame ? app.currentGame.gameKey : '';
    const qs = new URLSearchParams({
      scope,
      profileId: app.profileId || '',
      gameKey: curKey || '',
    });
    notify('Packing portable .scphrot-pack (local PC paths stripped)...', 'warn');
    const resp = await fetch(`/api/savestates/export?${qs.toString()}`);
    if (!resp.ok) {
      let msg = `Export failed (HTTP ${resp.status})`;
      try { const j = await resp.json(); if (j.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    const blob = await resp.blob();
    const disp = resp.headers.get('Content-Disposition') || '';
    const m = disp.match(/filename="([^"]+)"/);
    const filename = m ? m[1] : 'scph-rot-savestates.scphrot-pack';
    const count = resp.headers.get('X-Pack-Count') || '?';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    notify(`Exported ${count} portable save states to ${filename}!`);
  } catch (e) {
    notify(`Export failed: ${e.message}`, 'err');
  }
}

async function importSavestatePackUI(file) {
  if (!file) return;
  try {
    notify(`Importing ${file.name}...`, 'warn');
    const buf = await file.arrayBuffer();
    const resp = await fetch('/api/savestates/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf,
    });
    const r = await resp.json();
    if (!resp.ok || !r.ok) throw new Error(r.error || `Import failed (HTTP ${resp.status})`);
    app.savestates = r.savestates || [];
    renderSavestates();
    const extra = r.autoLinked > 0 ? ` (${r.autoLinked} auto-linked to your local discs!)` : '';
    const skipNote = r.skipped > 0 ? `, ${r.skipped} duplicate(s) skipped` : '';
    notify(`Imported ${r.imported} save state(s)${skipNote}${extra}`);
  } catch (e) {
    notify(`Import failed: ${e.message}`, 'err');
  } finally {
    if ($('inputImportPack')) $('inputImportPack').value = '';
  }
}

function currentDiscSave(entry) {
  const game = app.currentGame;
  if (!game) return false;
  if (game.discHash && entry.discHash) return game.discHash === entry.discHash;
  return game.gameKey === entry.gameKey;
}

function renderSavestates() {
  const el = $('savestateList');
  const all = app.savestates || [];
  const curKey = app.currentGame ? app.currentGame.gameKey : '';
  const filtered = (app.ssFilter === 'current' && curKey && app.connected)
    ? all.filter(currentDiscSave)
    : all;

  $('ssCountLabel').textContent = `${filtered.length} saved`;
  const badge = $('savestateCountBadge');
  badge.textContent = String(all.length);
  badge.classList.toggle('hidden', all.length === 0);

  if (filtered.length === 0) {
    el.innerHTML = `<div class="game-list-empty">${app.ssFilter === 'current' && all.length > 0
      ? 'No save states for this game yet. Click <strong>Save Current Spot</strong> above, or switch to <strong>All Games</strong>.'
      : 'No save states saved yet. Enter any part of a game and click <strong>Save Current Spot</strong> above!'}</div>`;
    return;
  }

  el.innerHTML = '';
  for (const s of filtered) {
    const card = document.createElement('div');
    card.className = 'ss-card';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'ss-thumb-wrap';
    thumbWrap.title = `Click to jump straight to "${s.name}"`;
    thumbWrap.addEventListener('click', () => loadBookmark(s));

    if (s.hasThumb) {
      const img = document.createElement('img');
      img.className = 'ss-thumb';
      img.src = `/api/savestates/thumb/${encodeURIComponent(s.id)}.png`;
      img.alt = s.name;
      thumbWrap.appendChild(img);
    }
    const gTag = document.createElement('span');
    gTag.className = 'ss-game-tag';
    gTag.textContent = s.gameTitle || s.gameKey;
    gTag.title = gTag.textContent;
    thumbWrap.appendChild(gTag);

    const body = document.createElement('div');
    body.className = 'ss-body';

    const meta = document.createElement('div');
    meta.className = 'ss-meta';
    const nameEl = document.createElement('div');
    nameEl.className = 'ss-name';
    nameEl.textContent = s.name;
    nameEl.title = s.name;
    const timeEl = document.createElement('div');
    timeEl.className = 'ss-time';
    timeEl.textContent = s.createdAt ? new Date(s.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    if (s.discHash) {
      timeEl.textContent += ' · Disc ' + s.discHash.slice(0,8);
      timeEl.title = 'Disc fingerprint · ' + s.discHash;
    }
    meta.appendChild(nameEl);
    meta.appendChild(timeEl);

    const actions = document.createElement('div');
    actions.className = 'row-gap';

    const loadBtn = document.createElement('button');
    loadBtn.className = 'btn btn-teal btn-sm';
    loadBtn.textContent = 'Load';
    loadBtn.addEventListener('click', () => loadBookmark(s));

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-ghost btn-sm';
    delBtn.textContent = '×';
    delBtn.title = 'Delete this save state';
    delBtn.addEventListener('click', async () => {
      try {
        await api(`/api/savestates/${encodeURIComponent(s.id)}`, null, 'DELETE');
        notify(`Deleted save state "${s.name}".`);
        fetchSavestates();
      } catch (e) { notify(e.message, 'err'); }
    });

    actions.appendChild(loadBtn);
    actions.appendChild(delBtn);
    body.appendChild(meta);
    body.appendChild(actions);
    card.appendChild(thumbWrap);
    card.appendChild(body);
    el.appendChild(card);
  }
}

async function loadBookmark(s) {
  try {
    notify(`Jumping to "${s.name}" (${s.gameTitle})...`, 'warn');
    $('savestatesDrawer').close();
    const r = await api('/api/savestates/load', { id: s.id });
    $('chkVideoLive').checked = false;
    $('chkShapeLoop').checked = false;
    $('chkImageLive').checked = false;
    $('chkRamStream').checked = false;
    resetTr1SlidersUI(false);
    resetDoaSlidersUI(false);
    resetGermsSlidersUI(false);
    document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => b.classList.remove('active'));
    notify(r.relaunched
      ? `Launched ${s.gameTitle} & loaded "${s.name}"!`
      : `Teleported to "${s.name}"! (Checkpoint updated)`);
    await pollStatus();
    autoDetectRegions(true);
  } catch (e) { notify(`Load save state failed: ${e.message}`, 'err'); }
}

function setFxChip(mode) {
  app.fxMode = mode;
  document.querySelectorAll('#fxStyleChips .chip').forEach((c) => c.classList.toggle('active', c.dataset.mode === mode));
}

function setShapeChip(mode) {
  app.shapeMode = mode;
  document.querySelectorAll('#shapeStyleChips .chip').forEach((c) => c.classList.toggle('active', c.dataset.mode === mode));
}

function syncSliderLabels() {
  $('valFxIntensity').textContent = `${$('fxIntensity').value}%`;
  const c = Number($('fxColor').value);
  $('valFxColor').textContent = c === 0 ? 'Off' : `Shift ${c}`;

  const s = Number($('shapeStrength').value);
  $('valShapeStrength').textContent = s < 25 ? 'Subtle' : s < 60 ? 'Medium' : s < 85 ? 'Heavy' : 'Extreme';

  const crunchNames = ['Classic 15-bit', '12-bit Retro', '9-bit Poster', '6-bit Harsh', '3-bit Punk'];
  $('valImgCrunch').textContent = crunchNames[Number($('imgCrunch').value)] || 'Classic';
  const ishift = Number($('imgShift').value);
  $('valImgShift').textContent = ishift === 0 ? 'Off' : `Shift ${ishift}`;
  $('valImgTear').textContent = `${$('imgTear').value}%`;

  $('valRamScrub').textContent = `${Math.round((Number($('ramScrub').value) / 2080000) * 100)}%`;
  const spd = Number($('ramScroll').value);
  $('valRamScroll').textContent = spd === 0 ? 'Still' : spd < 3000 ? 'Slow' : spd < 10000 ? 'Medium' : 'Fast';
  $('valRamNoise').textContent = `${$('ramNoise').value}%`;

  const j = Number($('s3dJitter').value);
  $('val3dJitter').textContent = j === 0 ? 'Off' : `${j}`;
  const uv = Number($('s3dUv').value);
  $('val3dUv').textContent = uv === 0 ? 'Off' : `${uv}`;
  const ti = Number($('s3dTint').value);
  $('val3dTint').textContent = ti === 0 ? 'Off' : `${ti}`;

  if ($('valGpuStrength')) {
    $('valGpuStrength').textContent = `${$('gpuStrength').value}%`;
    $('valGpuSpeed').textContent = $('gpuSpeed').value;
    $('valGpuSpread').textContent = `${$('gpuSpread').value}%`;
    $('valWaveDepth').textContent = `${$('waveDepth').value}%`;
    $('valWaveSpeed').textContent = $('waveSpeed').value;
    $('valWaveSpread').textContent = $('waveSpread').value;
    $('valPatchGain').textContent = `${$('patchGain').value}%`;
    $('valVramSigStrength').textContent = `${$('vramSigStrength').value}%`;
    $('valVramSigSpeed').textContent = $('vramSigSpeed').value;
    $('valCdScratch').textContent = `${$('hwCdScratch').value}%`;
  }
  if ($('valSpuStrength')) {
    $('valSpuStrength').textContent = `${$('spuStrength').value}%`;
    $('valSpuSpeed').textContent = $('spuSpeed').value;
    $('valSpuTapeSpeed').textContent = `${$('hwSpuSpeed').value}%`;
  }
  if ($('valTr1WallMelt')) {
    const wm = Number($('tr1WallMelt').value);
    $('valTr1WallMelt').textContent = wm === 0 ? 'Off' : `${wm}%`;
    const ww = Number($('tr1WorldWave').value);
    $('valTr1WorldWave').textContent = ww === 0 ? 'Off' : `${ww}%`;
    const lb = Number($('tr1LightBias').value);
    $('valTr1LightBias').textContent = lb === 0 ? 'Normal' : (lb < 0 ? `Dark ${Math.abs(lb)}%` : `Bright +${lb}%`);
    const lw = Number($('tr1LaraWarp').value);
    $('valTr1LaraWarp').textContent = lw === 0 ? 'Off' : `${lw}%`;
    $('valTr1HeadScale').textContent = `${$('tr1HeadScale').value}%`;
    const pw = Number($('tr1PropWarp').value);
    $('valTr1PropWarp').textContent = pw === 0 ? 'Off' : `${pw}%`;
  }
  if ($('valDoaP1Warp')) {
    const p1 = Number($('doaP1Warp').value);
    $('valDoaP1Warp').textContent = p1 === 0 ? 'Off' : `${p1}%`;
    const p2 = Number($('doaP2Warp').value);
    $('valDoaP2Warp').textContent = p2 === 0 ? 'Off' : `${p2}%`;
    const sk = Number($('doaSkelStretch').value);
    $('valDoaSkelStretch').textContent = sk === 0 ? 'Off' : `${sk}%`;
    $('valDoaBodyScale').textContent = `${$('doaBodyScale').value}%`;
    $('valDoaLimbScale').textContent = `${$('doaLimbScale').value}%`;
    const dl = Number($('doaLightBias').value);
    $('valDoaLightBias').textContent = dl === 0 ? 'Normal' : (dl < 0 ? `Dark ${Math.abs(dl)}%` : `Bright +${dl}%`);
  }
  if ($('valGermsArchMelt')) {
    const am = Number($('germsArchMelt').value);
    $('valGermsArchMelt').textContent = am === 0 ? 'Off' : `${am}%`;
    const cw = Number($('germsCityWave').value);
    $('valGermsCityWave').textContent = cw === 0 ? 'Off' : `${cw}%`;
    const pw = Number($('germsPropWarp').value);
    $('valGermsPropWarp').textContent = pw === 0 ? 'Off' : `${pw}%`;
    const sw = Number($('germsSkyWarp').value);
    $('valGermsSkyWarp').textContent = sw === 0 ? 'Off' : `${sw}%`;
    const gl = Number($('germsLightBias').value);
    $('valGermsLightBias').textContent = gl === 0 ? 'Off' : `${gl}%`;
    const fv = Number($('germsFovShift').value);
    $('valGermsFovShift').textContent = fv === 0 ? 'Normal' : (fv < 0 ? `Wide ${Math.abs(fv)}%` : `Tunnel +${fv}%`);
  }
  if ($('valRectX')) {
    $('valRectX').textContent = $('rectX').value;
    $('valRectY').textContent = $('rectY').value;
    $('valRectW').textContent = $('rectW').value;
    $('valRectH').textContent = $('rectH').value;
  }
}

// =========================================================================
// PS1 GAME LIBRARY SCANNER & CLICK-TO-LAUNCH MENU
// =========================================================================
function formatBytesMB(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

async function launchFromLibrary(path, config, title) {
  if (VideoSynth.active() && !confirm('Close Video Synth and start ' + title + '? Unsaved changes will be lost.')) return;
  try {
    Studio.stopAutomation();
    notify('Starting ' + title + '…');
    await api(path, config);
    $('launcherDrawer').close();
    if (!$('synthWorkspace').hidden) Studio.show('studio', 'main');
    notify(`Launching ${title} in PCSX-Redux...`);
    setTimeout(() => { pollStatus(); autoDetectRegions(true); }, 2200);
  } catch (e) {
    notify(`Launch failed: ${e.message}`, 'err');
  }
}

function launchGameFromLibrary(game) {
  return launchFromLibrary('/api/emulator/launch', { bios: $('inputBios').value.trim(), iso: game.path }, game.title);
}

function renderGamesList() {
  const el = $('gameList');
  const q = ($('inputGameSearch').value || '').trim().toLowerCase();
  const filtered = q
    ? app.gamesLibrary.filter((g) => g.title.toLowerCase().includes(q) || g.folder.toLowerCase().includes(q))
    : app.gamesLibrary;

  $('gameCountBadge').textContent = `${filtered.length} game${filtered.length === 1 ? '' : 's'}`;

  if (!app.gamesDir) {
    el.innerHTML = '<div class="game-list-empty">Click <strong>Choose Folder...</strong> to select where your PS1 games are stored.</div>';
    return;
  }
  if (filtered.length === 0) {
    el.innerHTML = `<div class="game-list-empty">${q ? 'No games match your search.' : 'No PS1 games (.cue, .chd, .iso, .pbp, .bin) found in this folder.'}</div>`;
    return;
  }

  el.innerHTML = '';
  for (const game of filtered) {
    const card = document.createElement('div');
    card.className = 'game-card';
    card.title = game.path;

    const info = document.createElement('div');
    info.className = 'game-info';

    const title = document.createElement('div');
    title.className = 'game-title';
    title.textContent = game.title;
    title.title = game.title;

    const meta = document.createElement('div');
    meta.className = 'game-meta';
    const extTag = document.createElement('span');
    extTag.className = 'ext-tag';
    extTag.textContent = game.ext;
    meta.appendChild(extTag);

    const sizeStr = formatBytesMB(game.size);
    if (sizeStr) {
      const sz = document.createElement('span');
      sz.textContent = sizeStr;
      meta.appendChild(sz);
    }
    if (game.folder) {
      const fld = document.createElement('span');
      fld.textContent = `· ${game.folder}`;
      meta.appendChild(fld);
    }

    info.appendChild(title);
    info.appendChild(meta);

    const playBtn = document.createElement('button');
    playBtn.className = 'btn btn-teal btn-sm';
    playBtn.textContent = 'Play';
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      launchGameFromLibrary(game);
    });

    card.addEventListener('dblclick', () => launchGameFromLibrary(game));
    card.appendChild(info);
    card.appendChild(playBtn);
    el.appendChild(card);
  }
}

async function scanGamesLibrary(dir, silent = false) {
  try {
    const r = await api(`/api/games/scan?dir=${encodeURIComponent(dir)}`);
    app.gamesDir = r.dir || dir;
    app.gamesLibrary = r.games || [];
    renderGamesList();
    if (!silent) notify(`Scanned "${app.gamesDir}" — found ${app.gamesLibrary.length} PS1 game(s).`);
  } catch (e) {
    if (!silent) notify(`Scan failed: ${e.message}`, 'err');
  }
}

// =========================================================================
// STATUS POLLING & 3D SCENE AUTO-SYNC
// =========================================================================
function updatePlayback({ connected, canRebirth: canRewind, flow }) {
  app.paused = connected && flow?.running === false;
  $('playback').hidden = !connected && !canRewind;
  for (const id of ['btnPlayPause', 'btnRestart', 'btnSaveCheckpoint']) {
    $(id).hidden = !connected;
  }
  $('playLabel').hidden = !!flow?.running;
  $('pauseLabel').hidden = !flow?.running;
}

function updateSceneLabel() {
  if (!app.connected) return;
  if (document.body.dataset?.workspace === 'quick') {
    const title = VideoSynth.active() ? 'Video Synth · ' + VideoSynth.name()
      : app.scene3dActive ? '3D Test Scene' : app.currentGame?.gameTitle || 'PS1 game';
    $('connLabel').textContent = title + (app.paused ? ' (Paused)' : '');
    return;
  }
  $('connLabel').textContent = VideoSynth.active()
    ? 'Video Synth · ' + VideoSynth.name() + (app.paused ? ' (Paused)' : '')
    : app.paused ? 'PS1 Connected (Paused)' : app.scene3dActive
      ? 'PS1 3D Scene Running · Drag Screen or WASD to Explore'
      : 'PS1 Connected & Running';
}

// These controls can have keyboard focus while status arrives. Replacing
// them once a second used to close the dump menu and lose focused buttons.
let dumpSignature, layerSignature;
function updateMemoryLists(dumps, layers) {
  const names = JSON.stringify(dumps.map(d => d.name));
  if (names !== dumpSignature) {
    const sel = $('ramArtSource'), previous = sel.value;
    sel.replaceChildren(new Option('Live Running PS1 Memory', 'live'),
      ...dumps.map(d => new Option('Saved dump · ' + d.name, d.name)));
    if (dumps.some(d => d.name === previous)) sel.value = previous;
    dumpSignature = names;
  }
  const signature = JSON.stringify(layers);
  if (signature === layerSignature) return;
  const target = $('advLayers');
  target.textContent = layers.length ? '' : 'None active';
  for (const layer of layers) {
    const row = document.createElement('div'), label = document.createElement('span');
    row.className = 'adv-layer-row';
    label.textContent = `${layer.name} (${layer.x},${layer.y} ${layer.width}×${layer.height})`;
    const remove = document.createElement('button');
    remove.className = 'btn btn-sm';
    remove.textContent = 'Remove';
    remove.onclick = async () => {
      remove.disabled = true;
      try {
        await api('/api/vram/layers/' + encodeURIComponent(layer.id), null, 'DELETE');
        $('chkImageLive').checked = false;
        await pollStatus();
      } catch (e) { notify(e.message, 'err'); }
      finally { remove.disabled = false; }
    };
    row.append(label, remove);
    target.append(row);
  }
  layerSignature = signature;
}

let statusRequest = 0, lastStatus = 0;
async function pollStatus() {
  const request = ++statusRequest;
  const requestedAt = performance.now();
  let data;
  try {
    data = await api('/api/status');
    if (request < lastStatus) return;
    lastStatus = request;
    const wasConnected = app.connected;
    const was3D = app.scene3dActive;
    app.connected = Boolean(data.connected);
    if (app.sessionId !== data.sessionId || (wasConnected && !app.connected)) {
      ++circuitRequest;
      circuitBusy = false;
      app.lastPadMask = -1;
      app.keysDown.clear();
      if (app.sessionId !== data.sessionId) {
        for (const id of ['chkImageLive', 'chkShapeLoop', 'chkVideoLive', 'chkRamStream']) $(id).checked = false;
      }
    }
    app.sessionId = data.sessionId;
    updatePlayback(data);
    VideoSynth.onStatus(data, requestedAt);
    app.scene3dActive = Boolean(app.connected && data.scene3d?.active && !VideoSynth.active());
    app.defaultBios = data.defaultBios || '';
    if (data.gameIdentity) app.currentGame = data.gameIdentity;
    if (data.profile) applyProfileToUI(data.profile);
    window.SurfaceTools?.onStatus(data);
    window.SynthLab?.onStatus(data);
    window.LabStudio?.onStatus?.(data);
    window.Studio?.onStatus(data);
    window.QuickStudio?.onStatus(data);
    if (data.studioVersion && !$('aboutVersion').textContent) {
      $('aboutVersion').textContent = ', version ' + data.studioVersion;
      window.Maintenance?.start(data.studioVersion);
    }

    const ssBadge = $('savestateCountBadge');
    const ssCnt = Number(data.savestateCount || 0);
    ssBadge.textContent = String(ssCnt);
    ssBadge.classList.toggle('hidden', ssCnt === 0);
    if (!$('inputBios').value) {
      $('inputBios').value = (data.launchConfig && data.launchConfig.bios) || app.defaultBios || '';
    }
    if (!app.gamesLoadedOnce) {
      app.gamesLoadedOnce = true;
      if (data.gamesDir) {
        app.gamesDir = data.gamesDir;
        $('inputGamesDir').value = data.gamesDir;
        scanGamesLibrary(data.gamesDir, true);
      }
    }

    const dot = $('connDot');
    const lbl = $('connLabel');
    const badge = $('checkpointBadge');
    const undoBadge = $('undoCountBadge');
    const undoDepth = Number(data.undoDepth || 0);
    undoBadge.textContent = String(undoDepth);
    undoBadge.classList.toggle('hidden', undoDepth <= 0);

    if (data.recovering) {
      dot.className = 'status-dot warn';
      lbl.textContent = 'Auto-Rebirth: Relaunching PCSX-Redux & restoring your saved game...';
      badge.textContent = 'Auto-Rebirth Recovering...';
      badge.className = 'status-hint recovering';
    } else if (app.connected) {
      dot.className = 'status-dot online';
      updateSceneLabel();
      if (data.hasDiskCheckpoint) {
        badge.textContent = 'Checkpoint on disk';
        badge.className = 'status-hint protected';
      } else if (data.hasCheckpoint) {
        badge.textContent = 'Clean Checkpoint Saved';
        badge.className = 'status-hint';
      } else {
        badge.textContent = 'Auto-Checkpoint Ready';
        badge.className = 'status-hint';
      }

      if (!wasConnected || !app.autoDetectedOnce || app.scene3dActive !== was3D) {
        app.autoDetectedOnce = true;
        autoDetectRegions(true);
      }

      // Sync 3D Scene, Tomb Raider, and Dead or Alive live slider bars visibility
      $('scene3dBar').classList.toggle('hidden', !app.scene3dActive);
      if ($('tr1Bar')) $('tr1Bar').classList.toggle('hidden', app.scene3dActive || app.profileId !== 'tomb_raider_1');
      if ($('doaBar')) $('doaBar').classList.toggle('hidden', app.scene3dActive || app.profileId !== 'dead_or_alive');
      if ($('germsBar')) $('germsBar').classList.toggle('hidden', app.scene3dActive || app.profileId !== 'germs');
      $('camHint').classList.toggle('hidden', !app.scene3dActive);
      $('screenStage').classList.toggle('interactive', app.scene3dActive);

      if (app.scene3dActive && !was3D && !VideoSynth.starting()) {
        notify('3D Test Scene ready. Drag to look around or use WASD to move.');
      }

      // Only pull camera back from PS1 if Gentle Pan is active (never fight manual camera!)
      if (app.scene3dActive && data.scene3d && data.scene3d.autoOrbit && !camDragging && app.keysDown.size === 0) {
        app.cam.x = data.scene3d.camX;
        app.cam.y = data.scene3d.camY;
        app.cam.z = data.scene3d.camZ;
        app.cam.yaw = data.scene3d.camYaw;
        app.cam.pitch = data.scene3d.camPitch;
      }

      if (data.rescueCount > app.lastRescueCount) {
        app.lastRescueCount = data.rescueCount;
        $('chkShapeLoop').checked = false;
        $('chkVideoLive').checked = false;
        notify(data.lastRescueReason || 'Auto-Rescue caught a PS1 crash/freeze and restored your game!', 'warn');
      }
    } else {
      dot.className = 'status-dot';
      lbl.textContent = data.canRebirth
        ? 'Disconnected · Undo or Reset to restore'
        : 'Emulator offline';
      badge.textContent = data.hasDiskCheckpoint ? 'Disk Backup Ready' : 'Auto-Checkpoint Ready';
      badge.className = data.hasDiskCheckpoint ? 'status-hint protected' : 'status-hint';
      $('screenPlaceholder').classList.remove('hidden');
      screenCanvas.classList.remove('loaded');
      $('scene3dBar').classList.add('hidden');
      if ($('tr1Bar')) $('tr1Bar').classList.add('hidden');
      if ($('doaBar')) $('doaBar').classList.add('hidden');
      if ($('germsBar')) $('germsBar').classList.add('hidden');
      $('camHint').classList.add('hidden');
    }

    updateMemoryLists(data.dumps || [], data.pinnedLayers || []);
  } catch (error) {
    if (request < lastStatus) return;
    lastStatus = request;
    if (data) {
      console.error('Studio status rendering failed', error);
      notify('Could not refresh the studio controls. ' + error.message, 'err');
      return;
    }
    app.connected = false;
    app.scene3dActive = false;
    app.keysDown.clear();
    screenCanvas.classList.remove('loaded');
    $('screenPlaceholder').classList.remove('hidden');
    VideoSynth.onStatus({ connected: false });
    window.SurfaceTools?.onStatus({connected:false});
    window.SynthLab?.onStatus({connected:false});
    window.LabStudio?.onStatus({ connected: false });
    window.Studio?.onStatus({ connected: false, autoRescue: $('chkAutoRescue').checked });
    window.QuickStudio?.onStatus({connected:false});
    updatePlayback({ connected: false });
    $('connDot').className = 'status-dot';
    $('connLabel').textContent = 'Controller Server Offline';
  }
}

// =========================================================================
// INIT
// =========================================================================
function init() {
  document.addEventListener('visibilitychange', syncCircuitVisibility);
  syncSliderLabels();
  drawVramOverlay();
  generateStarterImage('plasma', false);
  connectVideoWebSocket();
  requestAnimationFrame(pollGamepadAndCamera);

  document.querySelectorAll('#viewSwitch .seg').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#viewSwitch .seg').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      app.viewMode = btn.dataset.view;
      $('screenStage').classList.toggle('hidden', app.viewMode !== 'screen');
      $('vramStage').classList.toggle('hidden', app.viewMode !== 'vram');
      if (app.viewMode === 'vram') pullVram();
    });
  });

  document.querySelectorAll('#targetPills .target-pill').forEach((pill) => {
    pill.addEventListener('click', () => selectNamedTarget(pill.dataset.target));
  });
  $('btnAutoDetect').addEventListener('click', () => autoDetectRegions(false));

  // Theater / Expand & Fullscreen toggles
  $('btnToggleTheater').addEventListener('click', () => {
    const studio = document.querySelector('.studio');
    const expanded = studio.classList.toggle('theater');
    syncCircuitVisibility();
    const label = expanded ? 'Show Controls' : 'Expand';
    $('btnToggleTheater').setAttribute('aria-label', label);
    $('btnToggleTheater').title = label + ' (' + Studio.shortcutKey('expand') + ')';
  });
  $('btnFullscreen').addEventListener('click', () => {
    const stage = $(app.viewMode === 'vram' ? 'vramStage' : 'screenStage');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (stage.requestFullscreen) stage.requestFullscreen();
  });

  $('btnLaunch3D').addEventListener('click', () => launchFromLibrary('/api/emulator/launch-3d', {}, '3D Test Scene'));

  // Native dialogs take keyboard focus and return it to the opener on Escape.
  $('btnOpenLauncher').addEventListener('click', () => {
    $('launcherDrawer').showModal();
    if (app.gamesDir && app.gamesLibrary.length === 0) {
      scanGamesLibrary(app.gamesDir, true);
    }
  });
  $('btnCloseLauncher').addEventListener('click', () => $('launcherDrawer').close());

  // Save States / Scene Bookmarks Drawer
  $('btnOpenSavestates').addEventListener('click', () => {
    $('savestatesDrawer').showModal();
    fetchSavestates(true);
  });
  $('btnCloseSavestates').addEventListener('click', () => $('savestatesDrawer').close());
  document.querySelectorAll('#ssDrawerTabSwitch .seg').forEach((btn) => {
    btn.addEventListener('click', () => setSavestateDrawerTab(btn.dataset.sstab));
  });
  if ($('btnExportPack')) {
    $('btnExportPack').addEventListener('click', () => exportSavestatePackUI());
  }
  if ($('btnImportPack') && $('inputImportPack')) {
    $('btnImportPack').addEventListener('click', () => $('inputImportPack').click());
    $('inputImportPack').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importSavestatePackUI(file);
    });
  }
  $('btnSaveBookmark').addEventListener('click', async () => {
    if (!app.connected) { notify('Launch a PS1 game first before saving a state!', 'warn'); return; }
    const name = $('inputSavestateName').value.trim();
    try {
      const r = await api('/api/savestates/save', { name });
      $('inputSavestateName').value = '';
      app.savestates = r.savestates || [];
      renderSavestates();
      notify(`Saved "${r.entry.name}" (${r.entry.gameTitle})!`);
      pollStatus();
    } catch (e) { notify(`Save state failed: ${e.message}`, 'err'); }
  });
  $('inputSavestateName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnSaveBookmark').click();
  });
  document.querySelectorAll('#ssFilterSwitch .seg').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#ssFilterSwitch .seg').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      app.ssFilter = btn.dataset.filter;
      renderSavestates();
    });
  });

  // Controller & Emulator Settings Drawer
  $('btnOpenSettings').addEventListener('click', () => $('settingsDrawer').showModal());
  $('btnCloseSettings').addEventListener('click', () => $('settingsDrawer').close());
  $('btnFocusEmu').addEventListener('click', async () => {
    try {
      await api('/api/emulator/focus', {});
      notify('Brought PCSX-Redux Settings window to the front!');
    } catch (e) { notify(e.message, 'warn'); }
  });
  $('chkPadEnabled').addEventListener('change', () => {
    if (!$('chkPadEnabled').checked) sendPadMaskToPs1(0);
  });

  $('btnChooseFolder').addEventListener('click', async () => {
    try {
      notify('Opening folder picker...');
      const r = await api('/api/dialog/folder', { initialDir: $('inputGamesDir').value.trim() });
      if (r.cancelled) { notify('Folder selection cancelled.'); return; }
      app.gamesDir = r.dir || '';
      $('inputGamesDir').value = app.gamesDir;
      app.gamesLibrary = r.games || [];
      renderGamesList();
      notify(`Found ${app.gamesLibrary.length} PS1 game(s) in "${app.gamesDir}"!`);
    } catch (e) { notify(`Folder picker error: ${e.message}`, 'err'); }
  });

  $('btnRescanGames').addEventListener('click', () => {
    const dir = $('inputGamesDir').value.trim();
    if (!dir) { notify('Pick or enter a PS1 games folder first.', 'warn'); return; }
    scanGamesLibrary(dir, false);
  });

  $('inputGamesDir').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnRescanGames').click();
  });

  $('inputGameSearch').addEventListener('input', renderGamesList);

  $('btnBrowseBios').addEventListener('click', async () => {
    try {
      notify('Opening BIOS file picker...');
      const r = await api('/api/dialog/bios', {});
      if (r.cancelled || !r.bios) { notify('BIOS selection cancelled.'); return; }
      $('inputBios').value = r.bios;
      notify(`Selected BIOS: ${r.bios}`);
    } catch (e) { notify(`BIOS picker error: ${e.message}`, 'err'); }
  });

  $('btnUseRetailBios').addEventListener('click', () => {
    $('inputBios').value = app.defaultBios || '';
    api('/api/settings', { bios: $('inputBios').value }).catch(() => {});
  });
  $('btnUseOpenBios').addEventListener('click', () => {
    $('inputBios').value = 'OPENBIOS';
    api('/api/settings', { bios: 'OPENBIOS' }).catch(() => {});
  });
  $('btnBootBiosOnly').addEventListener('click', () =>
    launchFromLibrary('/api/emulator/launch', { bios: $('inputBios').value.trim(), iso: '' }, 'PS1 BIOS'));

  // 3D Scene Bar controls
  $('chkAutoOrbit').addEventListener('change', () => {
    app.cam.autoOrbit = $('chkAutoOrbit').checked ? 1 : 0;
    sendCamToPs1(0);
  });
  $('btnResetCam').addEventListener('click', () => {
    Object.assign(app.cam, { x: 0, y: -235, z: -180, yaw: 0, pitch: 72, autoOrbit: 0 });
    $('chkAutoOrbit').checked = false;
    sendCamToPs1(0);
    notify('Camera reset to clean front view.');
  });
  ['s3dJitter', 's3dUv', 's3dTint'].forEach((id) => {
    $(id).addEventListener('input', () => {
      syncSliderLabels();
      app.cam.vertJitter = Number($('s3dJitter').value);
      app.cam.uvWarp = Number($('s3dUv').value);
      app.cam.colorTint = Number($('s3dTint').value);
      sendCamToPs1(0);
    });
  });

  // Tomb Raider Live 3D Engine Sliders (60 FPS WebSocket -> real PS1 RAM!)
  ['tr1WallMelt', 'tr1WorldWave', 'tr1LightBias', 'tr1LaraWarp', 'tr1HeadScale', 'tr1PropWarp'].forEach((id) => {
    if (!$(id)) return;
    $(id).addEventListener('input', () => {
      syncSliderLabels();
      app.tr1.wallMelt = Number($('tr1WallMelt').value);
      app.tr1.worldWave = Number($('tr1WorldWave').value);
      app.tr1.lightBias = Number($('tr1LightBias').value);
      app.tr1.laraWarp = Number($('tr1LaraWarp').value);
      app.tr1.headScale = Number($('tr1HeadScale').value);
      app.tr1.propWarp = Number($('tr1PropWarp').value);
      sendTr1SlidersToPs1();
    });
  });
  if ($('chkTr1LightPulse')) {
    $('chkTr1LightPulse').addEventListener('change', () => {
      app.tr1.lightPulse = $('chkTr1LightPulse').checked ? 1 : 0;
      sendTr1SlidersToPs1();
    });
  }
  if ($('btnResetTr1Sliders')) {
    $('btnResetTr1Sliders').addEventListener('click', () => {
      resetTr1SlidersUI(true);
      notify('Tomb Raider 3D sliders reset cleanly.');
    });
  }

  // Dead or Alive Live 3D Engine Sliders (60 FPS WebSocket -> real PS1 RAM & GPU!)
  ['doaP1Warp', 'doaP2Warp', 'doaSkelStretch', 'doaBodyScale', 'doaLimbScale', 'doaLightBias'].forEach((id) => {
    if (!$(id)) return;
    $(id).addEventListener('input', () => {
      syncSliderLabels();
      app.doa.p1Warp = Number($('doaP1Warp').value);
      app.doa.p2Warp = Number($('doaP2Warp').value);
      app.doa.skelStretch = Number($('doaSkelStretch').value);
      app.doa.bodyScale = Number($('doaBodyScale').value);
      app.doa.limbScale = Number($('doaLimbScale').value);
      app.doa.lightBias = Number($('doaLightBias').value);
      sendDoaSlidersToPs1();
    });
  });
  if ($('chkDoaArenaWave')) {
    $('chkDoaArenaWave').addEventListener('change', () => {
      app.doa.arenaWave = $('chkDoaArenaWave').checked ? 1 : 0;
      sendDoaSlidersToPs1();
    });
  }
  if ($('chkDoaNeonLights')) {
    $('chkDoaNeonLights').addEventListener('change', () => {
      app.doa.neonLights = $('chkDoaNeonLights').checked ? 1 : 0;
      sendDoaSlidersToPs1();
    });
  }
  if ($('btnResetDoaSliders')) {
    $('btnResetDoaSliders').addEventListener('click', () => {
      resetDoaSlidersUI(true);
      notify('Dead or Alive 3D sliders reset cleanly.');
    });
  }

  // Germs Live 3D Town Engine Sliders (60 FPS WebSocket -> real PS1 TMD vertices, Sky Dome, GPU Fog & GTE FOV!)
  ['germsArchMelt', 'germsCityWave', 'germsPropWarp', 'germsSkyWarp', 'germsLightBias', 'germsFovShift'].forEach((id) => {
    if (!$(id)) return;
    $(id).addEventListener('input', () => {
      syncSliderLabels();
      app.germs.archMelt = Number($('germsArchMelt').value);
      app.germs.cityWave = Number($('germsCityWave').value);
      app.germs.propWarp = Number($('germsPropWarp').value);
      app.germs.skyWarp = Number($('germsSkyWarp').value);
      app.germs.lightBias = Number($('germsLightBias').value);
      app.germs.fovShift = Number($('germsFovShift').value);
      sendGermsSlidersToPs1();
    });
  });
  if ($('chkGermsAcidFog')) {
    $('chkGermsAcidFog').addEventListener('change', () => {
      app.germs.acidFog = $('chkGermsAcidFog').checked ? 1 : 0;
      sendGermsSlidersToPs1();
    });
  }
  if ($('chkGermsGiantProps')) {
    $('chkGermsGiantProps').addEventListener('change', () => {
      app.germs.giantProps = $('chkGermsGiantProps').checked ? 1 : 0;
      sendGermsSlidersToPs1();
    });
  }
  if ($('btnResetGermsSliders')) {
    $('btnResetGermsSliders').addEventListener('click', () => {
      resetGermsSlidersUI(true);
      notify('Germs hardware corruption sliders reset cleanly.');
    });
  }

  // Transport & Safety
  $('btnPlayPause').addEventListener('click', async () => {
    const pause = !$('pauseLabel').hidden;
    try {
      $('btnPlayPause').disabled = true;
      await api('/api/flow', { function: pause ? 'pause' : 'resume' });
      notify(pause ? 'PS1 paused.' : 'PS1 running.');
      await pollStatus();
    } catch (e) { notify(e.message, 'err'); }
    finally { $('btnPlayPause').disabled = false; }
  });
  $('btnRestart').addEventListener('click', () => api('/api/flow', { function: 'reset', type: 'soft' })
    .then(() => notify('PS1 restarted.', 'warn')).catch(e => notify(e.message, 'err')));
  $('chkAutoRescue').addEventListener('change', async (e) => {
    const box = e.target, enabled = box.checked;
    box.disabled = true;
    try { await api('/api/settings', { autoRescue: enabled }); }
    catch (error) { box.checked = !enabled; notify(error.message, 'err'); }
    finally { box.disabled = false; }
  });
  $('btnSaveCheckpoint').addEventListener('click', () => api('/api/checkpoint/save', {}).then((r) => {
    notify(r.diskSaved ? 'Checkpoint saved in memory and on disk.' : 'Checkpoint saved in memory.');
    pollStatus();
  }).catch((e) => notify(e.message, 'err')));

  $('btnUndoGlitch').addEventListener('click', async () => {
    try {
      notify('Stepping back before your last glitch...', 'warn');
      const r = await api('/api/undo', {});
      if (r.method === 'rack') {
        await refreshCircuitStatus();
        Studio.reflectRack(r.rack);
        Studio.restoreGesture(r.gesture);
        notify(r.pixelsRestored ? 'Restored the previous texture pixels.' : 'Undid the last rack edit. Gameplay continues.');
        pollStatus();
        return;
      }
      $('chkShapeLoop').checked = false;
      $('chkVideoLive').checked = false;
      $('chkRamStream').checked = false;
      resetTr1SlidersUI(false);
      resetDoaSlidersUI(false);
      resetGermsSlidersUI(false);
      document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => b.classList.remove('active'));
      if (r.rebirthed) {
        notify(r.reason || 'PCSX-Redux had crashed — automatically relaunched & restored your game!', 'warn');
      } else if (r.method === 'undo_memory') {
        if (r.rack) {
          await refreshCircuitStatus();
          Studio.reflectRack(r.rack);
        }
        notify(`Undid last glitch! (${r.undoDepth || 0} undo step${(r.undoDepth || 0) === 1 ? '' : 's'} left)`);
      } else {
        notify('Restored your last saved clean state!', 'warn');
      }
      pollStatus();
    } catch (e) { notify(`Undo failed: ${e.message}`, 'err'); }
  });

  $('btnRewind').addEventListener('click', async () => {
    try {
      notify('Rewinding ~3 seconds to a healthy state...', 'warn');
      const r = await api('/api/rewind', {});
      $('chkShapeLoop').checked = false;
      $('chkVideoLive').checked = false;
      $('chkRamStream').checked = false;
      resetTr1SlidersUI(false);
      resetDoaSlidersUI(false);
      resetGermsSlidersUI(false);
      document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => b.classList.remove('active'));
      notify(r.rebirthed ? (r.reason || 'Automatically relaunched & restored your game!') : 'Rewound to a clean healthy moment!', 'warn');
      pollStatus();
    } catch (e) { notify(`Rewind failed: ${e.message}`, 'err'); }
  });

  $('btnResetClean').addEventListener('click', async () => {
    try {
      const r = await api('/api/reset-clean', {});
      $('chkVideoLive').checked = false;
      $('chkShapeLoop').checked = false;
      $('chkImageLive').checked = false;
      $('chkRamStream').checked = false;
      $('s3dJitter').value = 0; $('s3dUv').value = 0; $('s3dTint').value = 0;
      app.cam.vertJitter = 0; app.cam.uvWarp = 0; app.cam.colorTint = 0;
      resetTr1SlidersUI(false);
      resetDoaSlidersUI(false);
      resetGermsSlidersUI(false);
      syncSliderLabels();
      document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => b.classList.remove('active'));
      notify(r.rebirthed ? (r.reason || 'Automatically relaunched & restored your clean checkpoint!') : 'Reset to clean checkpoint!', 'warn');
      pollStatus();
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  });

  $('btnStopAll').addEventListener('click', async () => {
    stopExtAudio(true);
    try {
      await api('/api/stop-all', {});
      if (app.scene3dActive) {
        $('s3dJitter').value = 0; $('s3dUv').value = 0; $('s3dTint').value = 0;
        Object.assign(app.cam, {vertJitter:0, uvWarp:0, colorTint:0});
        sendCamToPs1();
        syncSliderLabels();
      }
      $('chkVideoLive').checked = false;
      $('chkShapeLoop').checked = false;
      $('chkImageLive').checked = false;
      $('chkRamStream').checked = false;
      resetTr1SlidersUI(false);
      resetDoaSlidersUI(false);
      resetGermsSlidersUI(false);
      document.querySelectorAll('#instantPresets .preset-btn').forEach((b) => b.classList.remove('active'));
      notify('All live effects stopped.');
      pollStatus();
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  });

  const effectTabs = document.querySelectorAll('#studioWorkspace [data-tab]');
  effectTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      for (const item of effectTabs) {
        item.classList.toggle('active', item === tab);
        item.setAttribute('aria-pressed', item === tab);
        $('tab-' + item.dataset.tab).classList.toggle('active', item === tab);
      }
      syncCircuitVisibility();
    });
  });

  // ---- PSX CIRCUIT LAB CONTROLS ----
  document.querySelectorAll('#circuitSubtabs .csub').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#circuitSubtabs .csub').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.csub-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      app.circuitSubtab = btn.dataset.csub;
      $(`csub-${btn.dataset.csub}`).classList.add('active');
      if (btn.dataset.csub === 'hw') fetchOrgans();
    });
  });

  // 1. GPU Pipeline Bend Pads (click to select, double-click to instant-stack!)
  async function stackSelectedGpuBend() {
    if (!app.connected) { notify('Launch a PS1 game first!', 'warn'); return; }
    try {
      const r = await api('/api/circuit/gpu/add', {
        fx: app.circuitGpuFx,
        strength: Number($('gpuStrength').value),
        speed: Number($('gpuSpeed').value),
        spread: Number($('gpuSpread').value),
      });
      notify(`Stacked ${r.label} onto live PS1 GPU pipeline!`);
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  }

  document.querySelectorAll('#gpuBendPads .bend-pad').forEach((pad) => {
    pad.addEventListener('click', () => {
      document.querySelectorAll('#gpuBendPads .bend-pad').forEach((p) => p.classList.remove('active'));
      pad.classList.add('active');
      app.circuitGpuFx = pad.dataset.fx;
      $('circuitGpuDesc').textContent = GPU_FX_DESCS[app.circuitGpuFx] || '';
    });
    pad.addEventListener('dblclick', () => {
      app.circuitGpuFx = pad.dataset.fx;
      stackSelectedGpuBend();
    });
  });
  $('btnAddGpuBend').addEventListener('click', stackSelectedGpuBend);

  // 2. PS1 Memory Radar + Living LFO Waves
  $('btnRadarScan').addEventListener('click', async () => {
    if (!app.connected) { notify('Launch a PS1 game first!', 'warn'); return; }
    try {
      const r = await api('/api/circuit/radar', {});
      updateRadarPills(r);
      notify(`Radar locked on: ${r.gteMatrices} GTE 3D Matrices · ${r.hotMotion} Hot Motion bytes · ${r.vertexClusters} 3D Vertices!`);
    } catch (e) { notify(e.message, 'err'); }
  });
  $('waveZone').addEventListener('change', () => {
    $('waveCustomRangeRow').classList.toggle('hidden', $('waveZone').value !== 'wild_ram');
  });
  document.querySelectorAll('#waveformChips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#waveformChips .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      app.circuitWave = chip.dataset.wf;
    });
  });
  async function addLivingWave(bake) {
    if (!app.connected) { notify('Launch a PS1 game first!', 'warn'); return; }
    try {
      const r = await api('/api/circuit/wave/add', {
        zone: $('waveZone').value,
        waveform: app.circuitWave,
        depth: Number($('waveDepth').value),
        speed: Number($('waveSpeed').value),
        spread: Number($('waveSpread').value),
        start: parseInt($('waveStartHex').value, 16) || 0x080000,
        end: parseInt($('waveEndHex').value, 16) || 0x1EFFFF,
        bake,
      });
      if (r.baked) notify(`Wrote a warp to ${r.count} targets in ${r.zone}. Use Undo to restore.`);
      else notify(`Stacked ${r.label}!`);
      refreshCircuitStatus();
      pollStatus();
    } catch (e) { notify(e.message, 'warn'); }
  }
  $('btnAddWave').addEventListener('click', () => addLivingWave(false));
  $('btnBakeWave').addEventListener('click', () => addLivingWave(true));

  // 3. Modular Hardware Patchbay + Song / Audio File / Mic / Demo Beat FFT
  $('btnAudioFile').addEventListener('click', () => {
    $('audioFileInput').value = '';
    $('audioFileInput').click();
  });
  $('audioFileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) startExtAudio('file', f);
  });
  const audioBox = $('extAudioBox');
  if (audioBox) {
    audioBox.addEventListener('dragover', (e) => { e.preventDefault(); audioBox.classList.add('dragover'); });
    audioBox.addEventListener('dragleave', () => audioBox.classList.remove('dragover'));
    audioBox.addEventListener('drop', (e) => {
      e.preventDefault();
      audioBox.classList.remove('dragover');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) startExtAudio('file', f);
    });
  }
  $('btnAudioPlayPause').addEventListener('click', async () => {
    const ea = app.extAudio;
    const player = ea.audioEl;
    if (!player) return;
    try {
      if (player.paused) {
        if (ea.ctx?.state === 'suspended') await ea.ctx.resume();
        if (ea.audioEl === player) await player.play();
      } else {
        player.pause();
      }
    } catch (error) {
      if (ea.audioEl === player) notify(error.message, 'err');
    }
    updateExtAudioButtons();
  });
  $('audioSeek').addEventListener('pointerdown', () => { app.extAudio.seeking = true; });
  const endSeek = () => { app.extAudio.seeking = false; };
  $('audioSeek').addEventListener('pointerup', endSeek);
  $('audioSeek').addEventListener('pointercancel', endSeek);
  $('audioSeek').addEventListener('input', () => {
    const ea = app.extAudio;
    if (!ea.audioEl || !Number.isFinite(ea.audioEl.duration) || ea.audioEl.duration <= 0) return;
    const t = (Number($('audioSeek').value) / 1000) * ea.audioEl.duration;
    ea.audioEl.currentTime = t;
    if ($('audioTime')) $('audioTime').textContent = `${formatAudioTime(t)} / ${formatAudioTime(ea.audioEl.duration)}`;
  });
  $('audioVol').addEventListener('input', () => {
    const pct = Number($('audioVol').value);
    if ($('valAudioVol')) $('valAudioVol').textContent = `${pct}%`;
    if (app.extAudio.gainNode) app.extAudio.gainNode.gain.value = pct / 100;
  });
  $('btnAudioMic').addEventListener('click', () => startExtAudio('mic'));
  $('btnAudioSynth').addEventListener('click', () => startExtAudio('synth'));
  $('btnAudioStop').addEventListener('click', () => stopExtAudio(false));

  // Tunable 3-Band Frequency, Width & Threshold Controls + Direct Interactive Spectrum Dragging!
  document.querySelectorAll('#fftBandPills .mini-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      app.extAudio.selectedBand = pill.dataset.band;
      syncFftBandControls();
    });
  });
  $('bandFreq').addEventListener('input', () => {
    const b = app.extAudio.bands[app.extAudio.selectedBand];
    if (!b) return;
    b.freq = Math.round(normToFreq(Number($('bandFreq').value) / 1000));
    syncFftBandControls();
  });
  $('bandWidth').addEventListener('input', () => {
    const b = app.extAudio.bands[app.extAudio.selectedBand];
    if (!b) return;
    b.widthOct = Number($('bandWidth').value) / 100;
    syncFftBandControls();
  });
  $('bandThresh').addEventListener('input', () => {
    const b = app.extAudio.bands[app.extAudio.selectedBand];
    if (!b) return;
    b.thresh = Number($('bandThresh').value) / 100;
    syncFftBandControls();
  });
  $('btnFftReset').addEventListener('click', () => {
    for (const k of ['bass', 'mid', 'high']) {
      app.extAudio.bands[k] = { ...FFT_DEFAULT_BANDS[k] };
    }
    syncFftBandControls();
    notify('Reset Bass, Mid, and High frequency bands to defaults.');
  });

  const specCv = $('fftSpecCanvas');
  if (specCv) {
    const applyCanvasPoint = (e, pickBand) => {
      const r = specCv.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const padTopFrac = 6 / specCv.height;
      const plotFrac = (specCv.height - 22) / specCv.height;
      const ny = Math.max(0, Math.min(1, ((e.clientY - r.top) / r.height - padTopFrac) / plotFrac));
      const clickFreq = normToFreq(nx);
      if (pickBand) {
        // Select whichever band's center frequency is closest horizontally
        let bestK = app.extAudio.selectedBand;
        let bestD = Infinity;
        for (const k of ['bass', 'mid', 'high']) {
          const d = Math.abs(freqToNorm(app.extAudio.bands[k].freq) - nx);
          if (d < bestD) { bestD = d; bestK = k; }
        }
        app.extAudio.selectedBand = bestK;
      }
      const b = app.extAudio.bands[app.extAudio.selectedBand];
      if (!b) return;
      b.freq = Math.round(clickFreq);
      b.thresh = Math.max(0, Math.min(0.92, 1 - ny));
      syncFftBandControls();
    };
    specCv.addEventListener('pointerdown', (e) => {
      app.extAudio.draggingCanvas = true;
      try { specCv.setPointerCapture(e.pointerId); } catch {}
      applyCanvasPoint(e, true);
    });
    specCv.addEventListener('pointermove', (e) => {
      if (!app.extAudio.draggingCanvas) return;
      applyCanvasPoint(e, false);
    });
    const endSpecDrag = () => { app.extAudio.draggingCanvas = false; };
    specCv.addEventListener('pointerup', endSpecDrag);
    specCv.addEventListener('pointercancel', endSpecDrag);
    specCv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const b = app.extAudio.bands[app.extAudio.selectedBand];
      if (!b) return;
      b.widthOct = Math.max(0.2, Math.min(3.2, b.widthOct + (e.deltaY < 0 ? 0.15 : -0.15)));
      syncFftBandControls();
    }, { passive: false });
  }
  syncFftBandControls();

  $('patchDest').addEventListener('change', () => {
    $('patchModeWrap').classList.toggle('hidden', $('patchDest').value !== 'ram_crosswire');
  });
  $('btnAddCable').addEventListener('click', async () => {
    if (!app.connected) { notify('Launch a PS1 game first!', 'warn'); return; }
    try {
      const r = await api('/api/circuit/cable/add', {
        source: $('patchSource').value,
        dest: $('patchDest').value,
        gain: Number($('patchGain').value),
        mode: $('patchMode').value,
      });
      notify(`Plugged ${r.label} into the PS1!`);
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  });

  // 4. Real PS1 SPU Sound-Chip Circuit Bender & 3D Textures -> Audio Synesthesia
  async function stackSelectedSpuBend() {
    if (!app.connected) { notify('Launch a PS1 game first!', 'warn'); return; }
    try {
      const r = await api('/api/circuit/spu/add', {
        fx: app.circuitSpuFx,
        strength: Number($('spuStrength').value),
        speed: Number($('spuSpeed').value),
      });
      notify(`Stacked ${r.label} onto real PS1 SPU hardware!`);
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  }
  document.querySelectorAll('#spuBendPads .bend-pad').forEach((pad) => {
    pad.addEventListener('click', () => {
      document.querySelectorAll('#spuBendPads .bend-pad').forEach((p) => p.classList.remove('active'));
      pad.classList.add('active');
      app.circuitSpuFx = pad.dataset.spufx;
      if ($('circuitSpuDesc')) $('circuitSpuDesc').textContent = SPU_FX_DESCS[app.circuitSpuFx] || '';
    });
    pad.addEventListener('dblclick', () => {
      app.circuitSpuFx = pad.dataset.spufx;
      stackSelectedSpuBend();
    });
  });
  $('btnAddSpuBend').addEventListener('click', stackSelectedSpuBend);

  // 5. Cross-Game Organ Sampler + Real PS1 VRAM FX & Silicon Switches
  document.querySelectorAll('#organModePills .mini-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#organModePills .mini-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      app.organMode = pill.dataset.omode;
    });
  });
  $('btnHarvestOrgan').addEventListener('click', async () => {
    if (!app.connected) { notify('Launch a PS1 game first before harvesting!', 'warn'); return; }
    try {
      const name = $('inputOrganName').value.trim();
      const r = await api('/api/organs/harvest', { name });
      $('inputOrganName').value = '';
      app.organs = r.organs || [];
      renderOrgans();
      notify(`Harvested "${r.entry.name}" (${r.entry.texW}×${r.entry.texH} textures + CLUTs) into Organ Bank!`);
    } catch (e) { notify(`Harvest failed: ${e.message}`, 'err'); }
  });
  $('inputOrganName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnHarvestOrgan').click();
  });
  $('btnOrganRestore').addEventListener('click', async () => {
    if (!app.connected) return;
    try {
      await api('/api/organs/restore', {});
      notify('Restored original un-grafted PS1 textures & palettes!');
    } catch (e) { notify(e.message, 'err'); }
  });

  document.querySelectorAll('#vramSigChips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#vramSigChips .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      app.circuitVramFx = chip.dataset.vfx;
    });
  });
  $('btnAddVramSig').addEventListener('click', async () => {
    if (!app.connected) { notify('Launch a PS1 game first!', 'warn'); return; }
    try {
      const r = await api('/api/circuit/vram/add', {
        fx: app.circuitVramFx,
        strength: Number($('vramSigStrength').value),
        speed: Number($('vramSigSpeed').value),
      });
      notify(`Stacked 60 FPS ${r.label}!`);
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  });
  async function syncHwSilicon() {
    if (!app.connected) return;
    try {
      await api('/api/circuit/hw', {
        cdScratchRate: Number($('hwCdScratch').value),
        ditherMode: Number($('hwDither').value),
        bnwMdec: $('chkHwBnwMdec').checked,
        spuInterp: Number($('hwSpuInterp').value),
        spuSpeed: Number($('hwSpuSpeed').value),
        spuMono: $('chkHwSpuMono').checked,
      });
    } catch {}
  }
  $('hwCdScratch').addEventListener('change', () => { syncHwSilicon(); notify(`CD-ROM Disc Scratch set to ${$('hwCdScratch').value}%!`); });
  $('hwDither').addEventListener('change', () => { syncHwSilicon(); notify('Updated PS1 hardware dithering!'); });
  $('chkHwBnwMdec').addEventListener('change', () => { syncHwSilicon(); notify($('chkHwBnwMdec').checked ? 'B&W FMV decoder enabled!' : 'Color FMV decoder restored.'); });
  $('hwSpuSpeed').addEventListener('change', () => { syncHwSilicon(); notify(`PS1 SPU Tape Speed set to ${$('hwSpuSpeed').value}%!`); });
  $('hwSpuInterp').addEventListener('change', () => { syncHwSilicon(); notify('Updated real PS1 SPU hardware interpolation filter!'); });
  $('chkHwSpuMono').addEventListener('change', () => { syncHwSilicon(); notify($('chkHwSpuMono').checked ? 'PS1 SPU Mono downmix enabled!' : 'PS1 SPU Stereo restored.'); });

  ['gpuStrength', 'gpuSpeed', 'gpuSpread', 'waveDepth', 'waveSpeed', 'waveSpread', 'patchGain', 'vramSigStrength', 'vramSigSpeed', 'hwCdScratch', 'spuStrength', 'spuSpeed', 'hwSpuSpeed'].forEach((id) => {
    if ($(id)) $(id).addEventListener('input', syncSliderLabels);
  });

  // 5. Active Signal Rack & Glitch Recipes
  $('btnCircuitClear').addEventListener('click', async () => {
    try {
      await api('/api/circuit/clear', { restore: true });
      notify('Unplugged & cleanly restored all Circuit Lab modules.');
      refreshCircuitStatus();
    } catch (e) { notify(e.message, 'err'); }
  });

  $('btnSaveRecipe').addEventListener('click', async () => {
    try {
      const name = $('inputRecipeName').value.trim();
      const r = await api('/api/circuit/recipes/save', { name });
      $('inputRecipeName').value = '';
      app.circuitRecipes = r.recipes || [];
      renderCircuitRecipes();
      notify(`Saved Recipe "${r.entry.name}" to disk!`);
    } catch (e) { notify(e.message, 'warn'); }
  });
  $('inputRecipeName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnSaveRecipe').click();
  });
  setInterval(() => { if (app.connected && app.circuitTabOpen && !circuitBusy) refreshCircuitStatus(); }, 600);

  // Video FX
  document.querySelectorAll('#fxStyleChips .chip').forEach((c) => {
    c.addEventListener('click', () => { setFxChip(c.dataset.mode); if ($('chkVideoLive').checked) syncVideoFxLive(); });
  });
  ['fxIntensity', 'fxColor'].forEach((id) => {
    $(id).addEventListener('input', () => { syncSliderLabels(); if ($('chkVideoLive').checked) syncVideoFxLive(); });
  });
  $('chkVideoLive').addEventListener('change', () => { syncVideoFxLive(); notify($('chkVideoLive').checked ? '60 FPS Live FX started!' : 'Live FX stopped.'); });
  $('btnFxPulse').addEventListener('click', () => api('/api/vram/glitch', getVideoFxPayload(undefined)).then(() => notify(`Applied FX to ${TARGET_LABELS[app.targetKind]}!`)).catch((e) => notify(e.message, 'err')));

  // Shapes (target pills are rendered dynamically by applyProfileToUI)
  document.querySelectorAll('#shapeStyleChips .chip').forEach((c) => {
    c.addEventListener('click', () => { setShapeChip(c.dataset.mode); if ($('chkShapeLoop').checked) syncShapeLoop(); });
  });
  $('shapeStrength').addEventListener('input', () => { syncSliderLabels(); if ($('chkShapeLoop').checked) syncShapeLoop(); });
  $('chkShapeLoop').addEventListener('change', syncShapeLoop);
  $('btnWarpShapes').addEventListener('click', warpShapesOnce);
  $('btnUnfreeze').addEventListener('click', () => api('/api/ram/freeze-clear', {}).then(() => notify('Released frozen memory locks.')));

  // Images
  const dz = $('imageDropzone');
  const fi = $('imageFileInput');
  dz.addEventListener('click', () => fi.click());
  fi.addEventListener('change', (e) => { if (e.target.files[0]) loadImageFile(e.target.files[0]); });
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('dragover'); if (e.dataTransfer.files[0]) loadImageFile(e.dataTransfer.files[0]); });

  $('btnGenPlasma').addEventListener('click', () => generateStarterImage('plasma', true));
  $('btnGenGrid').addEventListener('click', () => generateStarterImage('grid', true));
  $('btnGenBars').addEventListener('click', () => generateStarterImage('bars', true));

  document.querySelectorAll('#imgFitPills .mini-pill').forEach((p) => {
    p.addEventListener('click', () => {
      document.querySelectorAll('#imgFitPills .mini-pill').forEach((x) => x.classList.remove('active'));
      p.classList.add('active');
      app.imgFit = p.dataset.fit;
      renderImagePreview();
      pushImageLiveDebounced();
    });
  });
  ['imgCrunch', 'imgShift', 'imgTear'].forEach((id) => {
    $(id).addEventListener('input', () => { syncSliderLabels(); renderImagePreview(); pushImageLiveDebounced(); });
  });
  $('chkImageLive').addEventListener('change', async () => {
    if ($('chkImageLive').checked) {
      await pushImageToPs1(true);
      notify(`Showing "${app.imgName}" live on ${TARGET_LABELS[app.targetKind]}!`);
    } else {
      await api('/api/vram/layers/clear', {});
      notify('Live image lock turned OFF.');
    }
    pollStatus();
  });
  $('btnImageBake').addEventListener('click', async () => {
    $('chkImageLive').checked = false;
    await api('/api/vram/layers/clear', {});
    await pushImageToPs1(false);
    notify(`Stamped "${app.imgName}" onto ${TARGET_LABELS[app.targetKind]}!`);
  });

  // Game RAM Art
  ['ramScrub', 'ramScroll', 'ramNoise', 'ramArtSource'].forEach((id) => {
    $(id).addEventListener('input', () => { syncSliderLabels(); if ($('chkRamStream').checked) syncRamStreamLive(); });
  });
  $('chkRamStream').addEventListener('change', () => { syncRamStreamLive(); notify($('chkRamStream').checked ? `60 FPS RAM stream onto ${TARGET_LABELS[app.targetKind]}!` : 'Memory stream stopped.'); });
  $('btnRamPaintOnce').addEventListener('click', () => api('/api/vram/ram-feed', getRamArtPayload(undefined)).then(() => notify(`Painted RAM onto ${TARGET_LABELS[app.targetKind]}!`)).catch((e) => notify(e.message, 'err')));
  $('btnCaptureDump').addEventListener('click', async () => {
    try { const r = await api('/api/dumps/capture', {}); notify(`Saved 2 MB RAM as "${r.name}"!`); await pollStatus(); $('ramArtSource').value = r.name; }
    catch (e) { notify(e.message, 'err'); }
  });
  $('btnImportDump').addEventListener('click', () => $('dumpUploadInput').click());
  $('dumpUploadInput').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const res = await fetch(`/api/dumps/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await file.arrayBuffer() });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      notify(`Imported "${data.name}"!`); await pollStatus(); $('ramArtSource').value = data.name;
    } catch (err) { notify(err.message, 'err'); }
  });
  $('btnMixIntoGame').addEventListener('click', async () => {
    const src = $('ramArtSource').value;
    if (src === 'live') { notify('Save or import a .bin dump first, then select it above.', 'warn'); return; }
    try { await api('/api/dumps/graft-ram', { source: src, srcOffset: Number($('ramScrub').value), size: 2048 }); notify(`Mixed 2 KB from "${src}" into live 3D/game memory!`); }
    catch (e) { notify(e.message, 'err'); }
  });

  ['rectX', 'rectY', 'rectW', 'rectH'].forEach((id) => {
    $(id).addEventListener('input', () => setTargetRect($('rectX').value, $('rectY').value, $('rectW').value, $('rectH').value, 'custom'));
  });
  ['advRamStart', 'advRamEnd'].forEach((id) => {
    $(id).addEventListener('change', () => { app.shapeTarget = 'custom'; });
  });

  // Keyboard shortcuts + 60 FPS WASD 3D camera + optional Keyboard-to-PS1 Play Mode
  const KB_PLAY_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyX', 'KeyD', 'KeyZ', 'KeyS', 'KeyQ', 'KeyE', 'KeyA', 'KeyW', 'Enter', 'Backspace']);
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || document.querySelector('dialog[open]') || e.altKey || e.metaKey || e.ctrlKey ||
        e.target.isContentEditable || e.target.matches('textarea,select,input:not([type=range]):not([type=checkbox])')) return;
    if (Studio.shortcut(e)) return;
    if (e.key === 'Enter' && e.target.matches('button:focus-visible')) return;
    if (e.target.matches('input[type=range]') && e.code.startsWith('Arrow')) return;
    if (app.scene3dActive && !VideoSynth.active() && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      app.keysDown.add(e.code);
      return;
    }
    if (!app.scene3dActive && !VideoSynth.active() && $('chkKbPlay').checked && KB_PLAY_CODES.has(e.code)) {
      e.preventDefault();
      app.keysDown.add(e.code);
      return;
    }
  });
  window.addEventListener('keyup', (e) => { app.keysDown.delete(e.code); });
  window.addEventListener('blur', () => { app.keysDown.clear(); sendPadMaskToPs1(0); });

  pollStatus();
  // A slow emulator must not build up an unbounded queue of status calls.
  setInterval(() => { if (statusRequest === lastStatus) pollStatus(); }, 1000);
  setInterval(pullVram, 250);
}

// studio.js starts the app once all workspace modules have loaded.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ChaosEffects = require('../public/chaos-effects');
const GpuEffects = require('../public/gpu-effects');

// Exercise the real panel with independently controlled timers and host
// acknowledgements. No emulator, audio device or wall-clock delays required.
function panel() {
  const nodes = new Map(), timers = new Map(), requests = [], errors = [];
  function element(tag) {
    return {
      tag, children: [], dataset: {}, value: '', style: { setProperty() {} },
      setAttribute(key, value) { this[key] = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelectorAll(tag) { return this.children.flatMap(row => row.children.filter(child => child.tag === tag)); },
      click() { if (!this.disabled) this.onclick(); },
    };
  }
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  $('chaosMode').value = 'video';
  $('chaosRate').value = '2000';
  $('chaosIntensity').value = '45';
  const app = { connected: true, profileId: 'generic', currentGame: { gameKey: 'game' },
    sessionId: 7, circuitModules: [], extAudio: { active: false } };
  const window = {}, document = { createElement: element, addEventListener(key, fn) { this[key] = fn; } };
  const context = vm.createContext({
    $, window, document, app, ChaosEffects, GpuEffects,
    crypto: { getRandomValues: values => values.fill(requests.length) },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    VideoSynth: { active: () => app.profileId === 'synth', starting: () => false },
    GlitchHistory: { busy: () => false, schedule() {} },
    Studio: {
      reflectRack(rack) { app.circuitModules = rack.modules; window.ChaosStudio.sync(); },
      async fetchRack() {},
    },
    PerformanceDeck: { sync() {} }, renderCircuitRecipes() {},
    notify(text, type) { if (type === 'err') errors.push(text); },
    api(path, body) {
      window.ChaosStudio.beforeWrite(path, body);
      return new Promise((resolve, reject) => requests.push({
        path, body: structuredClone(body),
        reply(data = { rack: { modules: ChaosEffects.change(app.circuitModules, body) } }) {
          if (data instanceof Error) reject(data);
          else resolve(data);
          return new Promise(done => setImmediate(done));
        },
      }));
    },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/chaos'), 'utf8'), context);
  const chaos = window.ChaosStudio;
  chaos.init(() => false);
  chaos.sync();
  function fire(delay) {
    assert.deepEqual([...timers.values()], [delay]);
    const [fn] = timers.keys();
    timers.delete(fn);
    fn();
  }
  return { $, app, chaos, requests, timers, fire, errors, document };
}

test('auto rolls immediately, waits for each response, and stops on a failed write', async () => {
  const { $, requests, timers, fire, errors } = panel();
  $('chaosRun').click();
  assert.equal(requests[0].path, '/api/rack/chaos');
  assert.deepEqual(requests[0].body, { sessionId: 7, gameKey: 'game', mode: 'video', intensity: 45, locks: [], seed: 0 });
  assert.equal(timers.size, 0);
  await requests[0].reply();
  fire(2000);
  $('chaosRoll').click();
  assert.equal(requests.length, 2);
  assert.equal(timers.size, 0);
  await requests[1].reply();
  $('chaosRate').value = '500';
  $('chaosRate').onchange();
  fire(500);
  await requests[2].reply(new Error('Rack is full'));
  assert.deepEqual(errors, ['Rack is full']);
  assert.equal(timers.size, 0);
  assert.equal($('chaosRun')['aria-pressed'], 'false');
});

test('beat mode counts distinct beats and drops events during writes or paused audio', async () => {
  const { $, app, chaos, requests, timers } = panel();
  $('chaosRate').value = 'b2';
  $('chaosRate').onchange();
  assert.equal($('chaosRun').disabled, true);
  app.extAudio = { active: true, audioEl: { paused: false } };
  chaos.sync();
  $('chaosRun').click();
  chaos.beat(1000);
  chaos.beat(1030);
  assert.equal(requests.length, 0);
  chaos.beat(1300);
  chaos.beat(1600);
  await requests[0].reply();
  chaos.beat(1900);
  assert.equal(requests.length, 1);
  chaos.beat(2200);
  await requests[1].reply();
  assert.equal(timers.size, 0);
  app.extAudio.audioEl.paused = true;
  chaos.sync();
  app.extAudio.audioEl.paused = false;
  chaos.sync();
  chaos.beat(2500);
  chaos.beat(2800);
  assert.equal(requests.length, 2);
});

test('locks follow the next roll, saving pauses auto, and clearing releases locks', async () => {
  const { $, app, requests, timers } = panel();
  const manual = { kind: 'gpu', fx: 'vortex', label: 'Custom' };
  app.circuitModules = [manual];
  $('chaosRoll').click();
  await requests[0].reply();
  const [lock] = $('chaosLayers').querySelectorAll('button');
  lock.click();
  $('chaosMode').value = 'hybrid';
  $('chaosRun').click();
  assert.deepEqual(requests[1].body.locks, [lock.dataset.fx]);
  assert.equal(requests[1].body.mode, 'hybrid');
  await requests[1].reply();
  $('chaosName').value = '  Keeper ';
  $('chaosSave').click();
  assert.equal(timers.size, 0);
  assert.equal(requests[2].path, '/api/circuit/recipes/save');
  assert.deepEqual(requests[2].body, { sessionId: 7, gameKey: 'game', name: 'Keeper' });
  const entry = { name: 'Keeper' };
  await requests[2].reply({ entry, recipes: [entry] });
  assert.deepEqual(app.circuitRecipes, [entry]);
  $('chaosClear').click();
  assert.equal(requests[3].body.mode, 'clear');
  await requests[3].reply();
  assert.deepEqual(app.circuitModules, [manual]);
  assert.equal($('chaosSave').disabled, true);
  $('chaosRoll').click();
  assert.deepEqual(requests[4].body.locks, []);
  await requests[4].reply();
});

test('Stop All and Undo invalidate pending writes without unlocking a newer request', async () => {
  for (const path of ['/api/stop-all', '/api/undo', '/api/reset-clean']) {
    const { $, app, chaos, requests, timers } = panel();
    $('chaosRun').click();
    chaos.beforeWrite(path, {});
    $('chaosRoll').click();
    await requests[0].reply();
    assert.deepEqual(app.circuitModules, []);
    assert.equal($('chaosRoll').disabled, true);
    await requests[1].reply();
    assert.ok(app.circuitModules.length);
    assert.equal(timers.size, 0);
  }
});

test('session reset discards late rack replies after disconnect or rescue', async () => {
  for (const recovering of [true, false]) {
    const { $, app, chaos, requests, timers } = panel();
    $('chaosRun').click();
    // Studio.onStatus resets the panel before syncing the new session.
    app.connected = recovering;
    chaos.reset();
    chaos.sync(recovering);
    assert.equal($('chaosRoll').disabled, true);
    app.connected = true;
    app.sessionId++;
    chaos.sync(false);
    await requests[0].reply();
    assert.deepEqual(app.circuitModules, []);
    assert.equal(timers.size, 0);
  }
});

test('pause, tab changes and hidden windows stop auto until deliberately restarted', async () => {
  const { $, app, chaos, document, requests, timers } = panel();
  $('chaosRun').click();
  $('chaosRun').click(); // Pause while the first roll is still in flight.
  await requests[0].reply();
  assert.equal(timers.size, 0);
  for (const toggle of [
    hidden => { app.paused = hidden; chaos.sync(); },
    hidden => { $('chaosWorkspace').hidden = hidden; chaos.sync(); },
    hidden => { document.hidden = hidden; document.visibilitychange(); },
  ]) {
    $('chaosRun').click();
    await requests.at(-1).reply();
    assert.equal(timers.size, 1);
    toggle(true);
    toggle(false);
    assert.equal(timers.size, 0);
    assert.equal($('chaosRun')['aria-pressed'], 'false');
  }
});

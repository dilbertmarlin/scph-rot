'use strict';

const ChaosEffects = (() => {
  const { rng } = typeof module !== 'undefined' ? require('./studio-core') : StudioCore;
  const { games } = typeof module !== 'undefined' ? require('./quick-effects') : QuickEffects;

  // Pick without replacement, then process spatial warps, frame feedback
  // and finally edge color. The ordinary GPU pool uses only the Quick pads.
  const video = new Map([
    ['gt2_fault', 'Frame Rift'], ['gt2_fold', 'Tunnel Vision'],
    ['gt2_mosh', 'Time Crash'], ['gt2_slip', 'Slipstream'], ['gt2_chrome', 'Liquid Chrome'],
  ]);
  const labels = new Map([...video, ...games.map(e => [e.fx, e.name])]);
  const label = fx => 'Chaos: ' + labels.get(fx);
  const isChaos = m => m?.kind === 'gpu' && labels.has(m.fx) && m.label === label(m.fx);

  function check(ok, message, status = 400) {
    if (!ok) throw Object.assign(new Error(message), { status });
  }

  function change(modules, options) {
    check(Array.isArray(modules) && modules.every(m => m && typeof m.kind === 'string') &&
      options && typeof options === 'object', 'Choose a Chaos mix.');
    const { mode, seed, intensity, locks = [] } = options;
    if (mode === 'clear') return modules.some(isChaos) ? modules.filter(m => !isChaos(m)) : modules;
    check(mode === 'video' || mode === 'hybrid', 'Choose Video or Hybrid.');
    check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'Enter a seed from 0 to 4294967295.');
    check(Number.isInteger(intensity) && intensity >= 1 && intensity <= 100, 'Choose an intensity from 1 to 100.');
    check(Array.isArray(locks) && locks.length <= labels.size && new Set(locks).size === locks.length &&
      locks.every(fx => labels.has(fx)), 'Choose distinct Chaos layers to lock.');

    // A stacked recipe can contain duplicate layers. Keep the first locked
    // instance in its original slot, with all its custom settings intact.
    const pending = new Set(locks), keep = new Set();
    let capacity = 16;
    modules.forEach((m, i) => {
      if (isChaos(m)) {
        if (pending.delete(m.fx)) keep.add(i);
      } else if (m.kind === 'gpu') capacity--;
    });
    check(!pending.size, 'A locked layer is missing. Refresh the rack and try again.', 409);

    // Protect bypassed locks as well, but leave at least one live video
    // pass. Hybrid gets the next slot, then intensity fills out the stack.
    const heldVideo = locks.filter(fx => video.has(fx)).length;
    const heldGpu = locks.length - heldVideo;
    const liveVideo = modules.some((m, i) => keep.has(i) && video.has(m.fx) && m.enabled !== false);
    const minVideo = liveVideo ? heldVideo : heldVideo + 1;
    check(minVideo <= video.size, 'Enable or unlock a Chaos video layer first.', 409);
    check(capacity >= minVideo + heldGpu, 'Free a GPU slot for a Chaos video layer.', 409);
    const hybrid = mode === 'hybrid';
    const reserve = hybrid && capacity > minVideo ? Math.max(1, heldGpu) : heldGpu;
    const videoCount = Math.min(capacity - reserve, Math.max(minVideo, 1 + Math.ceil(intensity / 25)));
    const targetGpu = hybrid ? (intensity > 60 ? 2 : 1) : 0;
    const gpuCount = Math.min(capacity - videoCount, Math.max(heldGpu, targetGpu));

    const random = rng(seed);
    function pick(pool, count) {
      const candidates = pool.filter(fx => !locks.includes(fx));
      while (candidates.length > count) candidates.splice(Math.floor(random() * candidates.length), 1);
      return candidates;
    }
    const fresh = [
      ...pick([...video.keys()], videoCount - heldVideo),
      ...pick(games.map(e => e.fx), gpuCount - heldGpu),
    ].map(fx => ({
      kind: 'gpu', fx, label: label(fx), enabled: true,
      strength: Math.round(12 + intensity * (0.52 + random() * 0.36)),
      speed: Math.round(6 + intensity * (0.24 + random() * 0.70)),
      spread: Math.round(45 + intensity * (0.33 + random() * 0.22)),
      skipHud: false, skipLowTx: false,
    }));

    // Reuse unlocked slots before appending new ones. Replaying the same
    // seed on an unchanged rack should not consume a second Undo step.
    const next = [];
    modules.forEach((m, i) => {
      if (!isChaos(m) || keep.has(i)) next.push(m);
      else if (fresh.length) {
        const layer = fresh.shift();
        next.push(Object.keys(layer).every(k => layer[k] === m[k]) ? m : layer);
      }
    });
    next.push(...fresh);
    return next.length === modules.length && next.every((m, i) => m === modules[i]) ? modules : next;
  }

  return { isChaos, change };
})();

if (typeof module !== 'undefined') module.exports = ChaosEffects;

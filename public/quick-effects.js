'use strict';

// Both views edit the same GPU rack. The exact label and effect together
// distinguish the quick slot from a regular instance of the same effect.
const QuickEffects = (() => {
  const games = [
    { fx:'hsync_poly', name:'Wave', desc:'Ripple the picture from side to side.' },
    { fx:'gravity_melt', name:'Melt', desc:'Make surfaces drip down the screen.' },
    { fx:'vortex', name:'Twist', desc:'Swirl the scene around its center.' },
    { fx:'gouraud_acid', name:'Color shift', desc:'Cycle the colors on shaded surfaces.' },
    { fx:'shatter', name:'Shatter', desc:'Pull the scene apart into fragments.' },
    { fx:'spike_extrude', name:'Spikes', desc:'Stretch corners into long spikes.' },
  ];
  const label = effect => 'Quick: ' + effect.name;
  const isQuick = m => m.kind === 'gpu' && games.some(e => e.fx === m.fx && m.label === label(e));
  const current = modules => modules?.find(isQuick);

  // Leave the original array and its modules intact for Undo. Returning the
  // original array signals a no-op, which shouldn't consume a history step.
  function change(modules, fx, strength) {
    const existing = current(modules);
    if (fx === '' && !existing) return modules;
    const kept = modules.filter(m => !isQuick(m));
    if (fx === '') return kept;
    if (existing?.fx === fx && kept.length === modules.length - 1) {
      if (existing.enabled && existing.strength === strength) return modules;
      return modules.map(m => m === existing ? {...m, enabled:true, strength} : m);
    }
    const effect = games.find(e => e.fx === fx);
    return [...kept, {kind:'gpu', fx, label:label(effect), enabled:true, strength, speed:30, spread:100}];
  }

  return { games, current, change };
})();

if (typeof module !== 'undefined') module.exports = QuickEffects;

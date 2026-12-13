'use strict';

const SynthEffects = (() => {
  const {effects, sources, targets, slots, presets, encode, decode, normalize} = SynthRouting;
  let routes = normalize(), beforeEdit, send;
  const rows = $('vsRoutes');
  const circuit = $('tab-circuit'), rack = $('vsRack'), circuitHome = circuit.parentNode;

  // Register these faders before Studio collects its scene and timeline controls.
  const faders = effects.map(([key, name, desc]) => {
    const label = document.createElement('label');
    label.className = 'slider-group';
    label.title = desc;
    label.innerHTML = '<span class="slider-head"><span></span><span class="slider-val"></span></span>' +
      '<input type="range" min="0" max="100" value="0">';
    label.querySelector('span span').textContent = name;
    const input = label.querySelector('input');
    input.id = 'vs' + key[0].toUpperCase() + key.slice(1);
    input.setAttribute('aria-label', name);
    $('vsFxSliders').append(label);
    return input;
  });

  function preview(p) {
    const img = new Image(52,39);
    img.src = p.image;
    img.alt = '';
    return img;
  }

  function mix(values, stack = false) {
    faders.forEach((n, i) => { n.value = stack ? Math.max(+n.value, values[i]) : values[i]; });
  }
  function preset(p) {
    if (!VideoSynth.active() || !presets.includes(p)) return;
    beforeEdit();
    mix(p.values, $('vsStack').checked);
    send();
    notify(p.name + ' · ' + p.desc);
  }
  function quick(values, record = true) {
    if (!VideoSynth.active() || VideoSynth.limited()) return;
    if (record) beforeEdit();
    mix(values);
    send();
  }
  function isDamageRoute(word) {
    const target = decode(word)?.target;
    return target >= 6 && target <= 11;
  }
  function lights() {
    const vals = faders.map(n => +n.value);
    const buttons = $('vsPresets').querySelectorAll('.preset-tile > button:first-child');
    const selected = SynthRouting.matchMix(vals);
    buttons.forEach((button, i) => {
      button.setAttribute('aria-pressed', i === selected);
    });
    $('vsClean').disabled = !vals.some(Boolean) && !routes.some(w => isDamageRoute(w));
    $('vsResetFx').disabled = !vals.some(Boolean);
  }

  function setRoutes(list) {
    const next = normalize(list);
    if (routes.every((word, i) => word === next[i])) return;
    routes = next;
    drawRoutes();
  }
  function replaceRoutes(list) {
    beforeEdit();
    setRoutes(list);
    send();
  }
  function depthText(v) { return (v > 0 ? '+' : '') + v; }
  function drawRoutes() {
    rows.replaceChildren();
    const count = routes.filter(Boolean).length;
    $('vsNoMap').disabled = !count;
    $('vsAddRoute').disabled = count === slots.length;
    $('vsRouteHelp').textContent = count ?
      'Negative depth reverses a route. Set Auto response to 0 in Synth for custom routes only.' :
      'Map audio, oscillators, random steps or the beat envelope to a control.';
    for (const [i, word] of routes.entries()) {
      const route = decode(word);
      if (!route) continue;
      const row = document.createElement('div');
      row.className = 'vs-route';
      row.innerHTML = '<select></select><select></select><label><input type="range" min="-100" max="100"><span></span></label>' +
        '<button class="window-key" title="Remove route">×</button>';
      const [source, target] = row.querySelectorAll('select');
      const depth = row.querySelector('input'), readout = row.querySelector('span'), remove = row.querySelector('button');
      const number = rows.childElementCount + 1;
      for (const [control, label] of [[source,'Source'], [target,'Destination'], [depth,'Depth'], [remove,'Remove']]) {
        control.setAttribute('aria-label', label + ' for route ' + number);
      }
      sources.forEach((name, j) => source.add(new Option(name, j+1)));
      targets.forEach((name, j) => target.add(new Option(name, j+1)));
      source.value = route.source;
      target.value = route.target;
      depth.value = route.depth;
      readout.textContent = depthText(route.depth);
      function update() {
        routes[i] = encode(+source.value, +target.value, +depth.value);
        readout.textContent = depthText(+depth.value);
        row.dataset.source = source.value;
        send();
      }
      row.dataset.source = source.value;
      source.onchange = target.onchange = () => { beforeEdit(); update(); };
      depth.oninput = update;
      remove.onclick = () => replaceRoutes(routes.map((v,j) => i === j ? 0 : v));
      rows.append(row);
    }
  }
  function meters(levels) {
    if (!$('synthFxWorkspace').hidden && rows.childElementCount) {
      for (const row of rows.children) {
        if (!levels && row.dataset.source <= 4) continue;
        row.style.setProperty('--signal', Math.round(Math.abs((row.dataset.source <= 4 ? levels[row.dataset.source - 1] : window.SynthLab?.levels[row.dataset.source - 5] / 255) || 0) * 100) + '%');
      }
    }
  }

  function show(visible) {
    const parent = visible ? rack : circuitHome;
    if (circuit.parentNode !== parent) parent.append(circuit);
    syncCircuitVisibility();
  }
  function init(remember, transmit) {
    beforeEdit = remember;
    send = transmit;
    for (const p of presets) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.append(preview(p), p.name);
      b.title = p.desc;
      b.onclick = () => preset(p);
      $('vsPresets').append(Studio.decoratePreset(b, p));
    }
    $('vsStack').onchange = () => { $('deckStack').checked = $('vsStack').checked; };
    $('vsCorrupt').onclick = () => {
      if (!VideoSynth.active()) return;
      beforeEdit();
      const values = effects.map(() => 0);
      const pool = effects.map((_, i) => i);
      for (const amount of [70, 40, 18]) {
        const [idx] = pool.splice(Math.floor(Math.random() * pool.length), 1);
        values[idx] = amount + Math.floor(Math.random() * 21);
      }
      mix(values);
      send();
      notify('Corrupted ' + VideoSynth.name() + '. Use Undo or Clear FX to recover.');
    };
    $('vsClean').onclick = () => {
      beforeEdit();
      mix(effects.map(() => 0));
      setRoutes(routes.map(w => isDamageRoute(w) ? 0 : w));
      send();
      notify('Synth corruption cleared. Picture controls and motion routes kept.');
    };
    $('vsResetFx').onclick = () => { beforeEdit(); mix(effects.map(() => 0)); send(); };
    function revealRouting() {
      $('vsRouteTitle').scrollIntoView({block: 'start'});
    }
    $('vsMap').onclick = () => {
      Studio.show('studio', 'main');
      revealRouting();
      $('vsAddRoute').focus({preventScroll: true});
    };
    $('vsAddRoute').onclick = () => {
      const next = routes.slice(), i = next.indexOf(0);
      if (i === -1) return;
      next[i] = encode(1 + i % 4, 6 + i % 6, 60);
      replaceRoutes(next);
      rows.children[next.slice(0,i).filter(Boolean).length].querySelector('select').focus();
    };
    $('vsNoMap').onclick = () => replaceRoutes([]);
    $('vsBeatMap').onclick = () => { replaceRoutes(SynthRouting.damage); revealRouting(); };
    $('vsMotionMap').onclick = () => { replaceRoutes(SynthRouting.motion); revealRouting(); };
    $('vsOrbitMap').onclick = () => {
      replaceRoutes([encode(5, 16, 12), encode(6, 15, 10), encode(8, 4, 14), encode(5, 2, 31)]);
      revealRouting();
    };
    $('vsFxSliders').oninput = send;
    rack.ontoggle = syncCircuitVisibility;
    drawRoutes();
  }
  return {init, show, preview, preset, quick, lights, setRoutes, meters, faders, routes: () => routes.slice()};
})();

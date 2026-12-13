'use strict';

window.QuickStudio = (() => {
  const { quickMix, matchMix } = SynthRouting;
  const level = $('quickStrength'), grid = $('quickGrid'), pattern = $('vsPattern');
  let data = {}, session, busy = false, dragging = null, bank, selected = -1, hint = '';
  const simple = () => document.body.dataset.workspace === 'quick';
  const synth = () => VideoSynth.active();
  const context = () => ({sessionId:app.sessionId, gameKey:app.currentGame?.gameKey});
  const enabled = () => simple() && data.connected && !data.recovering && !busy &&
    !VideoSynth.starting() && (synth() ? !VideoSynth.limited() : app.profileId !== 'synth');
  const gameEffect = () => QuickEffects.current(app.circuitModules);
  const message = text => { if ($('quickHint').textContent !== text) $('quickHint').textContent = text; };

  function buildTiles(effects) {
    bank = effects;
    grid.replaceChildren(...bank.map((p,i) => {
      const b = document.createElement('button');
      const img = new Image();
      img.src = p.image || 'quick-' + p.fx + '.png';
      img.alt = '';
      b.className='btn quick-tile';
      b.title=p.desc;
      b.append(img, document.createTextNode(p.name));
      b.onclick = () => choose(i);
      b.onpointerenter = b.onfocus = () => message(p.desc);
      b.onpointerleave = b.onblur = () => message(hint);
      return b;
    }));
  }

  function sync() {
    const usePattern = simple() && synth();
    if (usePattern && pattern.parentNode !== $('quickPatternSlot')) $('quickPatternSlot').append(pattern);
    if (!usePattern && pattern.parentNode !== $('vsQuick')) $('vsQuick').prepend(pattern);
    if (!simple()) return;
    const effects = usePattern ? SynthRouting.presets : QuickEffects.games;
    if (effects !== bank) buildTiles(effects);
    $('quickPattern').hidden = $('quickAudio').hidden = !usePattern;
    let intensity, dirty;
    if (usePattern) {
      const mode = VideoSynth.mode();
      const image = $('quickPatternImage');
      if (image.dataset.mode !== String(mode)) {
        image.dataset.mode = mode;
        image.src = 'synth-' + mode + '.png';
      }
      const values = SynthEffects.faders.map(f => +f.value);
      selected = matchMix(values);
      intensity = Math.max(...values);
      dirty = intensity > 0;
    } else {
      const m = gameEffect();
      selected = m?.enabled ? bank.findIndex(p => p.fx === m.fx) : -1;
      intensity = m?.strength;
      dirty = !!m;
    }
    const ready = enabled();
    $('quickRandom').disabled = !ready;
    $('quickClear').disabled = !ready || !dirty;
    level.disabled = !ready || selected < 0;
    if (!dragging && selected >= 0) level.value = intensity;
    $('quickValue').value = selected < 0 ? '—' : level.value + '%';
    [...grid.children].forEach((b,i) => {
      b.disabled = !ready;
      b.setAttribute('aria-pressed',i === selected);
    });
    hint = !data.connected ? 'Open a session to try an effect.' :
      data.recovering ? 'Restoring the PS1…' :
      app.paused ? 'Press Play to see the effect in motion.' :
      !ready ? (busy ? 'Applying effect…' : 'Waiting for the PS1…') :
      bank[selected]?.desc || (dirty ? 'Custom effect. Choose a tile to replace it.' : 'Choose a picture to try an effect.');
    const hover = [...grid.children].findIndex(b => b.matches(':hover, :focus-visible'));
    message(ready && hover >= 0 ? bank[hover].desc : hint);
    const tip = usePattern ? 'Drag on the screen to change color and shape. Try Demo Beat to add music.' :
      app.scene3dActive ? 'Switch effects with a click. To layer them or save a scene, choose Advanced.' :
      'Try these effects during 3D gameplay. Menus and movies may stay unchanged.';
    if ($('quickTip').textContent !== tip) $('quickTip').textContent = tip;
  }

  // The host replaces only the quick GPU slot. A slider streams the same
  // MOD command as Circuit Lab and commits one undoable change on release.
  async function commit(path, body, label) {
    const activeSession = session;
    const focus = document.activeElement;
    busy = true;
    sync();
    try {
      const result = await api(path,body);
      if (activeSession !== session || body.sessionId !== app.sessionId) return;
      if (result.rack) {
        Studio.reflectRack(result.rack);
        GlitchHistory.schedule(label);
      }
      notify(label);
    } catch (error) {
      if (activeSession !== session) return;
      notify(error.message,'err');
      Studio.fetchRack().catch(()=>{});
    } finally {
      if (activeSession === session) {
        busy = false;
        sync();
        if (simple() && document.activeElement === document.body && focus && focus !== document.body) {
          focus.focus({preventScroll:true});
        }
      }
    }
  }
  function choose(i) {
    if (!enabled()) return;
    const effect = bank[i];
    const label = effect ? effect.name + ' · ' + level.value + '%' : 'Quick effect cleared.';
    if (synth()) {
      const values = effect ? quickMix(effect,+level.value) : SynthEffects.faders.map(()=>0);
      if (values.every((v,j)=>v === +SynthEffects.faders[j].value)) return;
      SynthEffects.quick(values);
      sync();
      notify(label);
    } else {
      commit('/api/rack/quick',{...context(),fx:effect?.fx || '',strength:+level.value},label);
    }
  }
  function init() {
    $('quickClear').onclick = () => choose(-1);
    $('quickRandom').onclick = () => {
      const options = bank.map((_,i) => i).filter(i => i !== selected);
      choose(options[Math.floor(Math.random()*options.length)]);
    };
    level.oninput = () => {
      if (!enabled() || selected < 0) return;
      const amount = +level.value;
      $('quickValue').value = amount + '%';
      if (synth()) {
        SynthEffects.quick(quickMix(bank[selected],amount), !dragging);
        dragging = {synth:true};
        return;
      }
      const m = gameEffect();
      if (!m) return;
      dragging ||= { ...context(), id:m.id, previousValue:m.strength };
      if (m.id === dragging.id && app.ws?.readyState === WebSocket.OPEN) {
        app.ws.send('MOD ' + m.id + ' ' + amount + ' -1');
      }
    };
    level.onchange = () => {
      const change=dragging;
      dragging=null;
      if (!change || !enabled()) return;
      if (change.synth) {
        sync();
        notify('Strength · '+level.value+'%');
        return;
      }
      if (change.id !== gameEffect()?.id) return;
      const amount = +level.value;
      gameEffect().strength = amount;
      commit('/api/circuit/mod/update',{...change,action:'set',strength:amount},'Strength · '+amount+'%');
    };
  }

  function onStatus(status) {
    data=status;
    document.body.toggleAttribute('data-standby', !data.connected && !data.canRebirth && !data.recovering);
    const key = data.connected ? [data.sessionId, app.currentGame?.gameKey, synth()].join('|') : '';
    if (session !== key) {
      session=key;
      busy=false;
      dragging=null;
      level.value=55;
    }
    sync();
  }
  return {init,sync,onStatus};
})();

// Pure, deterministic functions shared with the Node tests.
(function(root) {
  'use strict';
  const gpu = typeof module !== 'undefined' ? require('./gpu-effects') : GpuEffects;
  const copy = x => structuredClone(x);
  const groups = ['modules','tr1Modes','doaModes','germsModes'];
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
  const blend = (a,b,p) => a + (b-a)*p;
  function rng(seed) {
    let x = seed >>> 0;
    return () => {
      x = (x + 0x6d2b79f5) >>> 0;
      let t = Math.imul(x ^ x >>> 15, 1 | x);
      t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function descriptor(m) {
    return JSON.stringify([m.kind,m.fx,m.zone,m.waveform,m.source,m.dest,m.mode,m.target,
      !!m.skipHud,!!m.skipLowTx,m.enabled !== false,m.count]);
  }
  function topology(rack) {
    // The bridge stores separate lists for each module kind. Only the order
    // within each list matters, even when morphing between mixed racks.
    return JSON.stringify(groups.map(k => [...rack[k]||[]]
      .sort((a,b) => k==='modules' ? a.kind.localeCompare(b.kind) : a.mode.localeCompare(b.mode))
      .map(descriptor)));
  }
  function liveIds(rack,current) {
    const out=copy(rack), lists=new Map();
    for (const m of current.modules) {
      if(!lists.has(m.kind)) lists.set(m.kind,[]);
      lists.get(m.kind).push(m.id);
    }
    for (const m of out.modules) m.id=lists.get(m.kind)?.shift();
    return out;
  }
  function controls(s, ranges, { includeBypassed = false } = {}) {
    const list = [];
    for (const k of groups) {
      for (const [i,m] of (s.rack[k] || []).entries()) {
        if (!includeBypassed && m.enabled === false) continue;
        for (const field of ['strength','speed','spread']) {
          if (!Number.isFinite(m[field])) continue;
          if (field==='spread' && (m.kind!=='gpu' || gpu.lookup(m.fx)?.editableSpread === false)) continue;
          const label = m.label || m.fx || m.mode || m.kind;
          const bounds = field === 'speed' ? (k === 'modules' ? [m.kind === 'wave' ? 1 : 0,100] : [0.2,5]) : [5,100];
          list.push({path:['rack',k,i,field],label:label+' · '+field,bounds});
        }
      }
    }
    for (const [field,range] of Object.entries(ranges)) {
      if (Number.isFinite(s.values[field])) list.push({path:['values',field],label:range[2],bounds:range});
    }
    if (s.rack.vramFxLoop?.enabled) list.push({path:['rack','vramFxLoop','amount'],label:'Video FX intensity',bounds:[1,100]});
    if (s.rack.ramFeedLoop?.enabled) list.push({path:['rack','ramFeedLoop','corruptPct'],label:'RAM texture noise',bounds:[0,100]});
    return list;
  }
  function vary(parent,targets,seed,amount) {
    const random = rng(seed);
    return Array.from({length:9}, () => {
      const child = copy(parent);
      child.seed = 1 + Math.floor(random()*4294967294);
      for (const {path,bounds:[lo,hi]} of targets) {
        const obj = path.slice(0,-1).reduce((o,k)=>o[k],child);
        const k = path.at(-1);
        const v = obj[k];
        if (!Number.isFinite(v)) continue;
        const step = hi === 5 && lo === 0.2 ? 0.05 : 1;
        const offset = (random()*2-1)*(hi-lo)*amount/100;
        const moved = v+offset;
        const reflected = moved>hi ? hi-(moved-hi) : moved<lo ? lo+(lo-moved) : moved;
        obj[k] = clamp(Number((Math.round(reflected/step)*step).toFixed(2)),lo,hi);
        if (amount > 0 && obj[k] === v) obj[k] = clamp(v+(v>=hi ? -step : step),lo,hi);
      }
      return child;
    });
  }
  function interpolate(out,a,b,p,keys,precise=[]) {
    for(const key of keys) {
      if (!Number.isFinite(a?.[key]) || !Number.isFinite(b?.[key])) continue;
      const v = blend(a[key],b[key],p);
      out[key] = precise.includes(key) ? Number(v.toFixed(3)) : Math.round(v);
    }
  }
  function morph(a,b,p) {
    if (p<=0) return copy(a);
    if (p>=1) return copy(b);
    const out = copy(p<0.5 ? a : b);
    interpolate(out.values,a.values,b.values,p,Object.keys(a.values));
    if (out.synthLab) {
      const continuous = Object.keys(out.synthLab).filter(key => key !== 'layer' && key !== 'blend');
      interpolate(out.synthLab,a.synthLab,b.synthLab,p,continuous);
    }
    if (out.cam) interpolate(out.cam,a.cam,b.cam,p,['x','y','z','pitch','yaw']);
    for (const k of Object.keys(out.bands||{})) interpolate(out.bands[k],a.bands[k],b.bands[k],p,['freq','widthOct','thresh'],['widthOct','thresh']);
    for (const k of groups) {
      const remaining = [...b.rack[k]||[]];
      const result = [];
      for (const left of a.rack[k]||[]) {
        const idx = remaining.findIndex(m=>descriptor(m)===descriptor(left));
        const right = idx<0 ? null : remaining.splice(idx,1)[0];
        const m = copy(left);
        if (right) interpolate(m,left,right,p,['strength','speed','spread'],k==='modules'?[]:['speed']);
        else if (Number.isFinite(m.strength)) m.strength = Math.max(1,Math.round(m.strength*(1-p)));
        result.push(m);
      }
      for (const right of remaining) {
        const m = copy(right);
        if (Number.isFinite(m.strength)) m.strength = Math.max(1,Math.round(m.strength*p));
        result.push(m);
      }
      out.rack[k] = result;
    }
    if (out.rack.hwMods) interpolate(out.rack.hwMods,a.rack.hwMods,b.rack.hwMods,p,['cdScratchRate','spuSpeed']);
    for (const [name,keys] of [['vramFxLoop',['amount','driftX','driftY','shift']],['ramFeedLoop',['corruptPct','scrollSpeed']]]) {
      const l=a.rack[name], r=b.rack[name];
      if (l?.enabled && r?.enabled) interpolate(out.rack[name],l,r,p,keys);
    }
    return out;
  }

  // Track just the values that actually moved. Replace lists when their
  // sizes change, so deleting an effect doesn't leave a stale module.
  function diff(a,b) {
    if (a===b) return undefined;
    if (a==null || b==null || typeof a!=='object' || typeof b!=='object' ||
        Array.isArray(a)!==Array.isArray(b) || (Array.isArray(b) && a.length!==b.length) ||
        Object.keys(a).some(k=>!Object.hasOwn(b,k))) return [b];
    const patch = Object.create(null);
    for (const k of Object.keys(b)) {
      const delta = diff(a[k],b[k]);
      if (delta !== undefined) patch[k] = delta;
    }
    return Object.keys(patch).length ? patch : undefined;
  }
  function applyDelta(value,delta) {
    if (Array.isArray(delta)) return copy(delta[0]);
    for(const [k,d] of Object.entries(delta)) {
      if (['__proto__','constructor','prototype'].includes(k)) throw Error('Invalid track key');
      value[k] = applyDelta(value[k],d);
    }
    return value;
  }
  // Earlier releases recorded the cabin and the synth under one program ID.
  // Inspect the whole take before playback can send its first rack or RAM edit.
  function prepareTrack(track) {
    if (track.gameKey !== 'scene3d') return track;
    const synth = !!track.start.synthMode;
    const out = synth ? copy(track) : track;
    let state = copy(track.start);
    const mixed = () => {
      throw Error('This timeline mixes 3D Test Scene and Video Synth. Record a separate take for each program.');
    };
    function check() {
      if (!!state.synthMode !== synth) mixed();
      if (!synth) return;
      if (state.live?.enabled || state.rack.vramFxLoop?.enabled || state.rack.ramFeedLoop?.enabled) mixed();
      if (state.synthMode === 3 && !Array.isArray(state.synthRoutes)) {
        throw Error('This timeline uses the retired Wave Terrain pattern. Choose a newer synth take.');
      }
    }
    check();
    for (const event of out.events) {
      if (event.type !== 'state') {
        if (synth && event.type !== 'seed') mixed();
        continue;
      }
      state = applyDelta(state,event.data);
      check();
      // A change in snapshot shape can replace the entire object.
      if (synth && Array.isArray(event.data)) event.data[0].profile = 'synth';
    }
    if (synth) out.start.profile = out.gameKey = 'synth';
    return out;
  }
  const exports = {rng,controls,vary,morph,topology,liveIds,diff,applyDelta,prepareTrack,clamp};
  if (typeof module !== 'undefined') module.exports=exports;
  else root.StudioCore=exports;
})(globalThis);

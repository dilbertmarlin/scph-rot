// Start each preset from the clean capture so the menu's corruption
// doesn't stack with the effect being previewed.
window.Previews = (() => {
  const make = (w,h) => Object.assign(document.createElement('canvas'),{width:w,height:h});
  const art = new Image();
  art.src = 'alpine-dusk.png';

  function study(name,seed,amount=1,source=art) {
    const canvas=make(128,80);
    const draw=()=>drawStudy(canvas,name,seed,amount,source);
    if(source===art && !art.complete) art.addEventListener('load',draw,{once:true});
    else draw();
    return canvas;
  }

  function drawStudy(canvas,name,seed,amount,source) {
    const ctx=canvas.getContext('2d');
    const rnd=StudioCore.rng(seed);
    const low=make(128,80),lc=low.getContext('2d');
    if(source===art) {
      if(!art.naturalWidth) return;
      // Keep the cabin, its foundation and the approach in the 8:5 crop.
      lc.drawImage(art,104,49,216,135,0,0,128,80);
    } else {
      lc.imageSmoothingEnabled=false;
      lc.drawImage(source,0,0,128,80);
    }
    const tone=/clut|acid|light|palette/.test(name);
    const texture=/tpage|\bram\b|ram_feed|hijack/.test(name);
    const spikes=/spike|poly|mesh|warp|rot|melt/.test(name);
    const tear=/uv|bar|tear|vhs/.test(name);
    if(/wire/.test(name)){
      ctx.fillStyle='#0c1329';ctx.fillRect(0,0,128,80);ctx.strokeStyle='#58edec';ctx.lineWidth=.7;
      for(let i=-10;i<=15;i++){
        const x=i*10, y=42-33*Math.abs(Math.sin(i*.53));
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+12,48);ctx.lineTo(x-9,47);ctx.closePath();ctx.stroke();
        ctx.beginPath();ctx.moveTo(64+(x-64)*.3,48);ctx.lineTo(x*3,80);ctx.stroke();
        ctx.strokeRect(0,48+i*i*.17,128,1);
      }
      return;
    }
    if(tone) ctx.filter='hue-rotate(152deg) saturate(280%) contrast(170%)';
    else if(/depth|dark|ghost/.test(name)) ctx.filter='invert(1) hue-rotate(230deg) contrast(160%)';
    else if(name==='variation') ctx.filter='hue-rotate('+Math.floor(rnd()*320*amount)+'deg) saturate(165%)';
    ctx.drawImage(low,0,0);
    if (/mirror|void|feedback/.test(name)) {
      for(let i=0;i<7;i++) ctx.drawImage(canvas,13,7,102,66);
    } else if (tear) {
      for(let i=0;i<27;i++){
        const x=rnd()*126;
        ctx.drawImage(low,x,rnd()*60,2,4,x,0,1+rnd()*10,80);
      }
    } else if (texture) {
      for(let i=0;i<58;i++){
        const x=Math.floor(rnd()*9)*15,y=Math.floor(rnd()*6)*14;
        ctx.filter='hue-rotate('+Math.floor(rnd()*270)+'deg) saturate(200%)';
        ctx.drawImage(low,rnd()*75,rnd()*56,34,24,x,y,16,14);
      }
    } else if (spikes && !tone) {
      for(let i=0;i<32;i++){
        const x=rnd()*128,y=35+rnd()*40;
        ctx.fillStyle=['#1c2248','#ffc896','#4e5490','#a37486'][i%4];ctx.beginPath();
        ctx.moveTo(x,y);ctx.lineTo(x+12,y+2);ctx.lineTo(x+35-rnd()*70,rnd()*80);ctx.fill();
      }
    } else {
      for(let i=0;i<23;i++){
        const y=rnd()*80;
        ctx.drawImage(low,0,y,128,2,(rnd()-.5)*70*amount,y,128,2);
      }
    }
  }
  // Original pixel art in PS1 color words. Keep the clean frames separate
  // from each effect's history so feedback can never leak between the pads.
  function twilightRun(t, pattern) {
    const words = new Uint16Array(128 * 80);
    const wreck = pattern === 'gt2_quake';
    function rect(x,y,w,h,color) {
      const rgb = (color >> 19 & 31) | (color >> 6 & 992) | (color << 7 & 31744);
      const left = Math.max(0, x), right = Math.min(128, x+w);
      if (left >= right) return;
      for (let row=Math.max(0,y); row<Math.min(80,y+h); row++) {
        words.fill(rgb, row*128 + left, row*128 + right);
      }
    }
    const center = 60 + t;
    for (let y=0; y<38; y++) {
      rect(0,y,128,1, (45+Math.min(31,y)*6 << 16) | (14+y*3 << 8) | (113+y));
      if (y>=6 && (y<21 || y%4)) {
        const radius = Math.round(Math.sqrt(16*16 - (y-22)**2));
        rect(center-radius,y,radius*2,1,0xfff99a-(y-6)*0x0503);
      }
    }
    for (let i=0;i<26;i++) {
      const x = i*29%128;
      if (Math.abs(x-center)>16) rect(x,i*i%13,1,1,0xffbaef);
    }

    // A jagged ridge with a second, darker range above the guardrails.
    const peaks = [24,16,23,13,22,25,32,30,35,31,26,29,16,21,11,19,14];
    for (let x=0;x<128;x++) {
      const i = x>>3, y = peaks[i] + Math.floor((x%8)*(peaks[i+1]-peaks[i])/8) + (x%3===0);
      rect(x,y,1,38-y,0x762b82);
      rect(x,y,1,1,0xff78a2);
      const front = y+3+Math.floor(3*Math.sin(x*.25+t*.07));
      rect(x,front,1,38-front,0x24204d);
      if (x%4===0) rect(x,35+(x%3),2,1,0xffaa55);
    }
    if (pattern === 'gt2_camera') {
      // High replay angle. Move the horizon up and show the roof on a bend.
      words.copyWithin(0,23*128,38*128);
      const bend = d => 65+Math.round(16*Math.cos(d*.069));
      for (let d=0;d<66;d++) {
        const y = d+14, x = bend(d), half = 9+Math.floor(d*.74);
        rect(0,y,128,1,d%14<7 ? 0x30204e : 0x291944);
        rect(x-half,y,2*half,1,0x525496-d*0x010101);
        for (const side of [-1,1]) {
          rect(x+side*half-2,y,5,1,d%10<5 ? 0xff407b : 0xffdc9e);
          rect(x+side*(half+6),y,2,1,0x61fcff);
          if (d%12<7) rect(x+side*(half>>1),y,2,1,0xaefaff);
        }
      }
      for (let i=0;i<35;i++) {
        const y = 36+i, x = bend(39)+Math.round((i-17)*.46);
        const w = i<3 ? 6+i : i>31 ? 41-i : 9;
        rect(x-w+2,y+3,w*2,1,0x130d29);
        rect(x-w,y,w*2,1,0xff9628);
        if (i<9 || (i>=15 && i<22)) rect(x-2,y,4,1,0xffedba);
        if (i===2) for (const side of [-1,1]) rect(x+side*5-2,y,4,2,0xfff7d0);
        if (i===10 || i===11) rect(x-11,y,22,1,0xff6535);
        if ((i>=9 && i<15) || (i>=22 && i<28)) rect(x-7,y,14,1,i<11 ? 0x5bf7ff : 0x23163b);
        if (i===29 || i===30) rect(x-12,y,24,1,0x100f23);
        if (i>31) for (const side of [-1,1]) rect(x+side*6-2,y,4,1,0xff1651);
      }
      return new Uint8Array(words.buffer);
    }
    if (pattern === 'gt2_scenery' || wreck) {
      // Draw long pointed facets and pull the lit windows up with them.
      for (const [base,tip,lean] of [[3,17,11],[14,3,7],[25,14,10],[36,6,13],[47,24,8],
          [82,20,-7],[93,2,-12],[104,14,-9],[115,8,5],[126,18,-8]]) {
        for (let y=tip;y<37;y++) {
          const f = (y-tip)/(37-tip);
          const x = base+Math.round(lean*(1-f)), w = Math.round(6*f);
          rect(x-w,y,w+1,1,0x155b93);
          rect(x+1,y,w,1,0x211434);
          rect(x-w,y,1,1,0x58faff);
          rect(x+w,y,1,1,0xff60ac);
          if (w>=3 && y%5<2) rect(x,y,w-1,1,0xffce7e);
        }
      }
    }
    for (let d=0;d<43;d++) {
      const y = 37+d, half = 4+2*d, dash = 58/(d+4) + t*.08;
      rect(0,y,128,1,0x471757);
      rect(center-half,y,half*2,1,0x484784-d*0x010102);
      if (pattern === 'gt2_zebra') {
        for (let x=center-half;x<center+half;x++) {
          const stripe = GT2Signal.textureWord(pattern, Math.floor(16*(x-center)/half), d);
          rect(x, y, 1, 1, stripe === 0xffff ? 0xffd18a : 0x231644);
        }
      }
      for (const side of [-1,1]) {
        const curb = center+side*half;
        rect(curb-1,y,3,1,Math.floor(dash*2)%2 ? 0xff387d : 0xffdfbc);
        if (dash%1 < .58) rect(center+side*d-1,y,1+(d>>4),1,0x94faff);
      }
    }
    for (const side of [-1,1]) {
      for (let i=5;i<70;i++) {
        const x = center+side*i, y = 36+(i>>4);
        if ((190/i+t*.1)%1 < .16) rect(x,y-2,2,3+(i>>2),0xe578ff);
        rect(x,y,1,1+(i>>3),0x1757b9);
        rect(x,y,1,1+(i>>5),0x61fcff);
        rect(x,y+(i>>3),1,1,0xff63be);
      }
    }

    if (pattern === 'gt2_road' || wreck) {
      // Bend the pavement and barriers before drawing the untouched car.
      const road = words.slice();
      for (let x=0;x<128;x++) {
        const lift = Math.round(12+12*Math.cos((x-17)*.116));
        for (let y=36-lift;y<80;y++) {
          const depth = (y-36+lift)/(44+lift);
          const bend = Math.round(17*Math.sin(depth*11)*(1-Math.abs(x-64)/64));
          words[y*128+x] = road[(36+Math.floor(depth*44))*128+x+bend];
        }
      }
    }

    // Low coupe, stepped rear glass, wing, twin lamps and reflected light.
    const background = (pattern === 'gt2_car' || wreck) && words.slice();
    const car = 60 + Math.floor(t*.8);
    rect(car-25,69,50,4,0x0b0a26);
    rect(car-15,72,30,2,0x454bba);
    for (let y=0;y<15;y++) {
      const width = Math.min(22,12+y);
      rect(car-width,45+y,width*2,1,0xff9628);
      if (y>1 && y<9) rect(car-width+3,45+y,width*2-6,1,y<4 ? 0xbf4690 : 0x241943);
    }
    rect(car-22,59,44,10,0x150f31);
    if (pattern === 'gt2_paint') {
      for (let y=0;y<16;y++) for (let x=0;x<40;x++) {
        const stripe = GT2Signal.textureWord(pattern, x, y*2);
        rect(car-20+x,52+y,1,1,stripe === 0xffff ? 0x78faff : 0x21123a);
      }
    }
    rect(car-22,64,44,3,0xf95a30);
    rect(car-10,55,20,2,0xffce74);
    rect(car-12,62,24,4,0x42152e);
    rect(car-4,63,8,3,0xa0faff);
    for (const side of [-1,1]) {
      const lamp = car+side*15;
      rect(lamp-1,52,2,6,0x320f35);
      rect(lamp-5,58,10,5,0xff164c);
      rect(lamp-4,59,8,2,0xfff9b2);
      rect(lamp-1,58,2,5,0xae0a43);
      rect(car+side*18-4,67,8,4,0x070b1c);
      rect(lamp-2,67,4,1,0x889ad9);
      for (let i=0;i<7;i++) rect(lamp+side*i-3,73+i,6,1,0xac2869-i*0x100407);
    }
    rect(car-24,51,48,3,0x120d24);
    rect(car-24,51,48,1,0xffef95);
    if (background) {
      // Stretch only the chassis. Keep the road visible through the folds.
      const body = words.slice();
      words.set(background);
      for (let y=30;y<74;y++) {
        const row = 45+Math.floor((y-30)*29/44);
        const scale = 1.46+.72*Math.cos((y-30)*.44), sway = Math.round(10*Math.sin(y*.25));
        for (let x=0;x<128;x++) {
          const dx = Math.round((x-car-sway)/scale);
          if (Math.abs(dx)>25) continue;
          const source = row*128 + car + dx;
          if (body[source] !== background[source]) words[y*128+x] = body[source];
        }
      }
    }
    if (pattern === 'gt2_wheels' || wreck) {
      for (const side of [-1,1]) {
        const hub = car+side*34;
        for (let y=-18;y<=18;y+=2) for (let x=-18;x<=18;x+=2) {
          const r = Math.hypot(x,y);
          if (r>18) continue;
          const spoke = Math.abs(x*y)<7 || Math.abs(Math.abs(x)-Math.abs(y))<2;
          const color = r>16 ? 0x0b0a25 : r>14 ? 0xfb4593 : r>11 ? 0x201332 :
            r>9 ? 0x77faff : r<4 ? 0xffcc5e : spoke ? 0x557ed8 : 0x160f36;
          rect(hub+x,58+y,2,2,color);
        }
      }
    }
    if (pattern === 'gt2_lens') {
      const view = words.slice();
      for (let y=0;y<80;y++) for (let x=0;x<128;x++) {
        const dx = x-64, dy = y-48;
        const zoom = .45+.6*((dx/64)**2+(dy/44)**2);
        const u = 64+Math.round(dx*zoom), v = 48+Math.round(dy*zoom);
        words[y*128+x] = u>=0 && u<128 && v>=0 && v<80 ? view[v*128+u] : 0x1002;
      }
    }
    return new Uint8Array(words.buffer);
  }

  // Pan into the same crop as the other pads. Moving footage gives the
  // temporal effects a history to sample. Read the artwork only once.
  function alpinePan() {
    const ctx = make(156,80).getContext('2d');
    ctx.drawImage(art,57,49,263,135,0,0,156,80);
    const { data } = ctx.getImageData(0,0,156,80);
    return Array.from({length:8}, (_,t) => {
      const words = new Uint16Array(128*80);
      for (let y=0; y<80; y++) {
        for (let x=0; x<128; x++) {
          const i = (y*156 + x + 4*t)*4;
          words[y*128+x] = (data[i] >> 3) | ((data[i+1] >> 3) << 5) | ((data[i+2] >> 3) << 10);
        }
      }
      return new Uint8Array(words.buffer);
    });
  }

  let roadFrames, alpineFrames;
  function videoPreview(p) {
    const frames = p.preview === 'alpine' ? (alpineFrames ??= alpinePan())
      : (roadFrames ??= Array.from({length:8}, (_,i) => twilightRun(i)));
    const bends = p.action.bends || [p.action];
    const signal = GT2Signal.create();
    signal.sync(bends.map((bend,i) => ({ ...bend, id:i+1, kind:'gpu', enabled:true })));
    const pixels = new Uint8Array(128*80*2);
    frames.forEach((frame,i) => {
      pixels.set(frame);
      signal.process({width:128, height:80, bpp:0, frameNum:i+1, pixels});
    });
    return pixels;
  }

  const previews = new Map();
  // Examples taken from the emulator, including the stereo waveforms. These
  // are illustrations. Pressing the button generates a fresh variation.
  const sheets = new Map();
  function preset(p) {
    if (p.action?.variable || p.action?.type === 'ape_texture' || p.action?.type === 'ape_glitch') {
      const canvas = make(128,80);
      const file = p.sheet || (p.action.type === 'spu_glitch' ? 'sound-ram.png' : 'ape-escape.png');
      if (!sheets.has(file)) {
        const sheet = new Image();
        sheets.set(file,sheet);
        sheet.src = file;
      }
      const sheet = sheets.get(file);
      const draw = () => canvas.getContext('2d').drawImage(sheet, 128*p.preview, 0, 128, 80, 0, 0, 128, 80);
      if (sheet.naturalWidth) draw();
      else sheet.addEventListener('load', draw, { once:true });
      return canvas;
    }
    const group = p.action && GpuEffects.presetGroup(p.action);
    if (!group || group === 'ordinary') {
      return study((p.id+' '+p.name).toLowerCase(),
        [...p.id].reduce((hash,c)=>Math.imul(hash,31)+c.charCodeAt(0),185));
    }
    const canvas = make(128,80), ctx = canvas.getContext('2d');
    const key = (p.preview || 'road') + ':' + p.id;
    function draw() {
      let image = previews.get(key);
      if (!image) {
        // Geometry and VRAM pads illustrate changes made in the emulator.
        const pixels = group === 'video' ? videoPreview(p) : twilightRun(5, p.id);
        image = ctx.createImageData(128,80);
        VramMap.unpack15(new Uint16Array(pixels.buffer), image.data);
        previews.set(key,image);
      }
      ctx.putImageData(image,0,0);
    }
    if (p.preview === 'alpine' && !art.complete) art.addEventListener('load',draw,{once:true});
    else if (p.preview !== 'alpine' || art.naturalWidth) draw();
    return canvas;
  }

  return {study, preset};
})();

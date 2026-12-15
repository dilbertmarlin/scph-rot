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

    // Low coupe, stepped rear glass, wing, twin lamps and reflected light.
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
    return new Uint8Array(words.buffer);
  }

  let roadFrames;
  const roadPreviews = new Map();
  function racingPreset(p) {
    const canvas = make(128,80), ctx = canvas.getContext('2d');
    let image = roadPreviews.get(p.id);
    if (!image) {
      roadFrames ??= Array.from({length:8}, (_,i) => twilightRun(i));
      const bends = p.action.type === 'circuit_gpu_combo' ? p.action.bends : [p.action];
      const signal = GT2Signal.create();
      signal.sync(bends.map((bend,i) => ({ ...bend, id:i+1, kind:'gpu', enabled:true })));
      const pixels = new Uint8Array(128*80*2);
      const frames = p.action.type === 'gt2_texture' ? [twilightRun(5,p.id)] : roadFrames;
      frames.forEach((frame,i) => {
        pixels.set(frame);
        signal.process({width:128, height:80, bpp:0, frameNum:i+1, pixels});
      });
      image = ctx.createImageData(128,80);
      VramMap.unpack15(new Uint16Array(pixels.buffer), image.data);
      roadPreviews.set(p.id,image);
    }
    ctx.putImageData(image,0,0);
    return canvas;
  }

  return {study,preset:p=>p.id.startsWith('gt2_') ? racingPreset(p) : study((p.id+' '+p.name).toLowerCase(),
    [...p.id].reduce((hash,c)=>Math.imul(hash,31)+c.charCodeAt(0),185))};
})();

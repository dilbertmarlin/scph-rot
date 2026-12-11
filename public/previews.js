// The menu and presets share a 320x240 PCSX-Redux capture of the homebrew
// scene at dusk. Evolution passes its own live canvas instead.
window.Previews = (() => {
  const make = (w,h) => Object.assign(document.createElement('canvas'),{width:w,height:h});
  const art = document.getElementById('idleArt');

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
  return {study,preset:p=>study((p.id+' '+p.name).toLowerCase(),
    [...p.id].reduce((hash,c)=>Math.imul(hash,31)+c.charCodeAt(0),185))};
})();

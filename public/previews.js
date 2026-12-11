// The standby illustration and thumbnail studies are generated locally.
// They never touch a game frame or change emulator memory.
window.Previews = (() => {
  const make = (w,h) => Object.assign(document.createElement('canvas'),{width:w,height:h});
  const art = make(512,288);
  const c = art.getContext('2d');
  const random = StudioCore.rng(7601);
  function poly(col,...vertices) {
    c.fillStyle=col; c.beginPath();
    for(let i=0;i<vertices.length;i+=2) c.lineTo(Math.round(vertices[i]),Math.round(vertices[i+1]));
    c.closePath(); c.fill();
  }
  function paint() {
    const sky = c.createLinearGradient(0,0,0,205);
    ['#171b47','#394688','#9576aa','#ff9c85','#fcd199'].forEach((v,i)=>sky.addColorStop(i/4,v));
    c.fillStyle=sky; c.fillRect(0,0,512,288);
    c.fillStyle='#fff3b8';
    for(let y=-32;y<=32;y++) {
      const x=Math.round(Math.sqrt(32**2-y**2));
      c.fillRect(367-x,95+y,2*x,1);
    }
    for(let i=0;i<72;i++){
      c.fillStyle=i%3===0?'#ffbbb455':'#ffc6b73c';
      c.fillRect(random()*510,45+random()*94,4+random()*70,1+random()*2);
    }
    for(let i=0;i<106;i++){
      c.fillStyle='#fffde4a6'; c.fillRect(Math.floor(random()*512),Math.floor(random()*72),1,1);
    }
    for (let i=0;i<19;i++) {
      const x=32*i, y=112+random()*46;
      poly('#575281',x-65,198,x,y,x+78,198);
      poly('#a57291',x,y,x+20,y+19,x+9,y+15,x+60,198);
    }
    function mountain(x,y,w,h) {
      const l=x-w*.85,r=x+w,base=y+h;
      poly('#313c6a',l,base,x,y,r,base);
      poly('#69749c',x,y,x-w*.18,base-18,x-w*.49,base);
      poly('#dd97a4',x,y,x+w*.64,base,x+w*.26,base-12);
      poly('#f9cbb7',x,y,x+w*.39,y+h*.39,x+w*.28,y+h*.32,x+w*.34,y+h*.42);
      poly('#cbc3d2',x,y,x-w*.32,y+h*.38,x-w*.17,y+h*.29,x-w*.18,y+h*.35,x-w*.065,y+h*.22);
      poly('#485983',x-w*.14,y+h*.4,x-w*.09,y+h*.33,x-w*.25,base-23);
      poly('#835f89',x+w*.39,y+h*.5,r,base,x+w*.51,base);
    }
    mountain(210,77,109,108);mountain(290,65,129,124);mountain(494,49,-138,137);
    mountain(430,101,-90,81);mountain(239,114,100,81);
    for(let i=0;i<3;i++){
      const col=['#394570','#273969','#1b3053'][i];
      for(let x=0;x<512;x++) {
        const y=144+i*12+Math.sin(x*.044+i)*7+Math.sin(x*.025)*10+random()*8;
        c.fillStyle=col;c.fillRect(x,y,1,199-y);
      }
    }
    // Mirror the ridge into the lake, keeping the sky above the shore intact.
    c.save(); c.translate(0,368); c.scale(1,-1); c.drawImage(art,0,80,512,104,0,80,512,104); c.restore();
    c.fillStyle='#195d8599'; c.fillRect(0,184,512,103);
    for(let i=0;i<500;i++){
      const y=random()*100;
      c.fillStyle=['#9bb7e554','#7771ac66','#213a6766','#ffe1965c'][i%4];
      c.fillRect(512*random(),184+y,random()*20,1);
      if (i%4===0) c.fillRect(363+(random()-.5)*(y*.6+26),184+y,2+random()*10,1);
    }
    function pine(x,y,h,col) {
      c.fillStyle=col; c.fillRect(x,y-h,Math.max(h/38,1),h);
      for(let i=1;i<=5;i++){
        const w=h*(.035+.021*i), bottom=y-h*(1-i*.17);
        poly(col,x-w,bottom,x,bottom-h*(.14+i*.041),x+w,bottom);
      }
    }
    for (let i=0;i<2;i++) {
      const col=['#0c243c','#091729'][i];
      for(let x=0;x<512;x++) {
        const y=209+i*45-Math.cos(x*.026+1)*8+Math.sin(x*.031)*9-((x-332)**2)/1120;
        c.fillStyle=col;c.fillRect(x,y,1,288-y);
        if(random()<.24) pine(x,y+3,random()*(i?46:28)+5,col);
      }
    }
    for(const [x,y,h] of [[244,264,146],[211,243,70],[276,265,75],[481,247,126],[513,262,174],[454,260,83],[178,204,142]]) pine(x,y,h,'#080e20');
    // Small timber cabin with lit windows.
    poly('#201a35',357,226,357,203,373,187,394,204,394,226);
    c.fillStyle='#311e37'; c.fillRect(394,201,30,25);
    poly('#835268',373,186,406,186,430,205,392,205);
    poly('#141530',351,205,373,183,396,205,390,205,373,190,358,205);
    c.fillStyle='#191830'; c.fillRect(401,178,6,16);
    c.fillRect(383,212,6,14);
    c.fillStyle='#ffd07d'; for(const x of [363,370,399,411]) c.fillRect(x,210,5,7);
    for(const x of [320,343,436]) pine(x,234,25+random()*38,'#10152b');
    const pixels=c.getImageData(0,0,512,288);
    for(let i=0;i<pixels.data.length;i+=4) {
      const d=((i>>2)^(i>>11))&1 ? 3 : -2;
      for(let k=0;k<3;k++) pixels.data[i+k]=Math.max(0,Math.min(255,pixels.data[i+k]+d))&248;
    }
    c.putImageData(pixels,0,0);
    for(let j=0;j<13;j++){
      const y=14+Math.round(random()*250),x=Math.round(202+random()*255);
      c.drawImage(art,x,y,58,2,x+12,y,58,2);
      if(j%3===0){c.fillStyle='#51f8d1b0';c.fillRect(x+29,y,26,1);}
    }
    $('idleArt').getContext('2d').drawImage(art,0,0);
  }
  function study(name,seed,amount=1,source=art) {
    const canvas=make(128,80),ctx=canvas.getContext('2d');
    const rnd=StudioCore.rng(seed);
    const low=make(128,80),lc=low.getContext('2d');
    lc.imageSmoothingEnabled=false;
    lc.drawImage(source,source===art?245:0,0,source===art?255:source.width,source.height,0,0,128,80);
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
      return canvas;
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
    return canvas;
  }
  return {paint,study,preset:p=>study((p.id+' '+p.name).toLowerCase(),
    [...p.id].reduce((hash,c)=>Math.imul(hash,31)+c.charCodeAt(0),185)),art};
})();

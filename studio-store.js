'use strict';

// Local scene and automation metadata. Heavy emulator state stays in the
// existing bookmark system, and listing a library never reads the tracks.
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { readJsonStore, writeJsonStore } = require('./rack');

function validate(type, data) {
  if (!data || !data.gameKey || typeof data.gameKey !== 'string') throw Error('Missing game identity');
  const snap = data.start;
  if (!snap?.rack || !Array.isArray(snap.rack.modules) || !snap.values) throw Error('Missing control snapshot');
  if (type === 'scenes') {
    if (!/^ss_[\w-]+$/.test(data.bookmark)) throw Error('Missing save state');
  } else {
    if (!Number.isFinite(data.duration) || data.duration < 1 || data.duration > 600000 ||
        !Array.isArray(data.events) || data.events.length > 18000) throw Error('Invalid timeline');
    let prev = 0;
    for (const event of data.events) {
      if (!Number.isFinite(event.t) || event.t < prev || event.t > data.duration ||
          !['state','blast','pulse','paint','preset','seed'].includes(event.type)) throw Error('Invalid timeline event');
      prev = event.t;
    }
  }
}

async function handle({req,res,pathname,readJson,sendJson,root}) {
  const match = /^\/api\/studio\/(scenes|tracks)(?:\/([a-f0-9-]{36}))?$/.exec(pathname);
  const fail = (error, status = 400) => sendJson(res, {ok:false,error}, status);
  if (!match) return fail('Unknown library',404);
  const [,type,id] = match;
  const folder = path.join(root,'studio-data',type);
  const catalog = path.join(folder,'catalog.json');
  const file = key => path.join(folder,key + '.json');
  const body = req.method === 'POST' ? await readJson(req) : null;
  const items = readJsonStore(catalog, []);
  if (id && !items.some(item => item.id === id)) return fail('Missing library item',404);
  if (req.method === 'GET') {
    if (!id) return sendJson(res,{ok:true,items});
    const data = readJsonStore(file(id), {});
    validate(type,data);
    return sendJson(res,{ok:true,data});
  }
  if (req.method === 'DELETE' && id) {
    const keep = items.filter(item => item.id !== id);
    writeJsonStore(catalog, keep);
    // Never delete an emulator bookmark together with its linked scene.
    for (const name of [file(id),file(id)+'.bak']) {
      if (fs.existsSync(name)) fs.unlinkSync(name);
    }
    return sendJson(res,{ok:true,items:keep});
  }
  if (req.method !== 'POST' || id) return fail('Unsupported library action',405);
  try { validate(type,body); } catch (err) { return fail(err.message); }
  const entry = {
    id: randomUUID(), name: String(body.name || '').trim().slice(0,64) || (type === 'scenes' ? 'Scene ' : 'Take ') + (items.length+1),
    gameKey: body.gameKey.slice(0,160), gameTitle:String(body.gameTitle || body.gameKey).slice(0,160),
    saved: new Date().toISOString(),
    ...(type === 'scenes' ? {bookmark:body.bookmark} : {duration:body.duration, count:body.events.length})
  };
  fs.mkdirSync(folder,{recursive:true});
  writeJsonStore(file(entry.id), {...body,...entry,version:1});
  items.unshift(entry);
  writeJsonStore(catalog, items);
  return sendJson(res,{ok:true,entry,items});
}

module.exports = {handle,validate};

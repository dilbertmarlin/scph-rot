-- From the project root: luajit test-support/tr1-geometry.lua
-- Exercise the production cache, slider and roll code on synthetic PS1 RAM.
local ffi, bit = require('ffi'), require('bit')
local size = 2*1024*1024
local mem = ffi.new('uint8_t[?]',size)
local u32,i16 = ffi.cast('uint32_t*',mem), ffi.cast('int16_t*',mem)
local function snapshot() return ffi.string(mem,size) end
local state = {tr1Cache={key=''},tr1Live={enabled=false,modes={}},tr1Sliders={},frameCount=0,undoStamp=0}
local handlers = {}
local serial, healthy, captures = 'SLUS_001.52', true, 0
state.undoStack, state.health = {}, {badPcFrames=0}
state.live,state.doaLive,state.doaCache,state.germsLive,state.germsCache = {},{},{},{},{}
state.gt2 = {snapshot=function()
    captures = captures+1
    return healthy, healthy and snapshot()
end}
local file = assert(io.open('lua/glitch_bridge.lua','r'))
local src = file:read('*a')
file:close()
local cache = assert(src:match('(local function isPs1RamPtr.-)\n%-%- =+\n%-%- DEAD OR ALIVE'))
local roll = assert(src:match('\n(do\n    local tr1Modes = {.-\nend)\n\nPCSX%.WebServer%.Handlers%[\'tr1_status\'%]'))
local undo = assert(src:match('(local function captureUndoSnapshot.-)\nlocal function loadRewindSnapshot'))
local code = assert(loadstring(undo..cache..'\n'..roll..'\nresetTr1SlidersState()\nreturn restoreTr1Geometry,popUndoSnapshot', '@tr1_roll'))
local env = setmetatable({
    state=state, ffi=ffi, bit=bit, RAM_SIZE=size, MAX_UNDO=6,
    PCSX={WebServer={Handlers=handlers}, loadSaveState=function(data) ffi.copy(mem,data,size) return true end},
    safeInvalidateCache=function() end, safeResume=function() end,
    clearAllCircuitModules=function() state.tr1Cache.key = '' end,
    getMem=function() return mem end,
    detectDiscSerial=function() return serial end,
    wrapHandler=function(fn) return fn end,
    parseParams=function(req) return req end,
    parseBool=function(v) return v == '1' end,
    clamp=function(v,lo,hi) return math.max(lo,math.min(hi,v)) end,
    jsonResponse=function(body,status) return status or '200 OK',body end,
},{__index=_G})
local restore,pop = setfenv(code,env)()
local function hostUndo()
    -- Stop All disables the loops, resets sliders, then clears the circuit.
    state.tr1Cache.key = ''
    restore()
    env.clearAllCircuitModules()
    assert(pop())
end

-- One room, fifteen articulated parts, repeated pointers, two replacement
-- meshes and one prelit object. The fourth mesh halfword must be preserved.
local rooms,data,meshes,first,prop,lara = 0xc0000,0xc1000,0x110000,0xe0000,0xf0000,0x150000
local function pointer(at,value) u32[at/4] = 0x80000000+value end
pointer(0x89a7c,rooms)
pointer(0x86d74,rooms)
pointer(0x89ca8,meshes)
pointer(0x89fa8,first)
pointer(0x89fac,lara)
pointer(rooms,data)
pointer(rooms+8,data+0x1000)
i16[rooms/2+22] = 4096
local function vertices(at,n)
    for j=0,n-1 do
        local k = at/2+j*4
        i16[k],i16[k+1],i16[k+2],i16[k+3] = j*33-90,38-j*27,j*11,255-j
    end
end
i16[data/2],i16[data/2+1] = 20,20
vertices(data+4,20)
local counts = {20,26,23,16,26,23,16,30,16,13,8,16,13,8,46,0,34,0,0,34}
for i,n in ipairs(counts) do
    local m = first+(i-1)*0x400
    pointer(meshes+(i-1)*4,n == 0 and first or m)
    if n > 0 then
        i16[m/2+5] = n
        vertices(m+12,n)
    end
end
pointer(meshes+80,prop)
i16[prop/2+5] = -24
vertices(prop+12,24)
local clean = snapshot()

local function run(mode,seed,strength,check)
    return handlers.tr1_roll({mode=mode,seed=tostring(seed or 9817),strength=tostring(strength or 85),checkOnly=check})
end
local function reject(mode,seed,strength,expected)
    local before, stamp, attempts = snapshot(),state.undoStamp,captures
    local status = run(mode,seed,strength)
    assert(status == (expected or '409 Conflict'),status)
    assert(snapshot() == before and stamp == state.undoStamp)
    assert(captures == attempts+(healthy and 0 or 1))
end
local function apply(mode,seed,strength)
    local before, stamp = snapshot(),state.undoStamp
    local status,body = run(mode,seed,strength)
    assert(status == '200 OK',body)
    assert(state.undoStamp == stamp+1 and state.undoStack[#state.undoStack].saveState == before)
    assert(#state.undoStack <= 6)
    assert(body:find('"undoStamp":'..state.undoStamp,1,true))
    assert(snapshot() ~= before)
    return snapshot()
end
for _,s in ipairs({0,-1,'bad',1.1,4294967296}) do reject('fold',s,50,'400 Bad Request') end
for _,a in ipairs({0,101,2.2,'bad'}) do reject('flicker',1,a,'400 Bad Request') end
reject('other',1,50,'400 Bad Request')
assert(handlers.tr1_roll({mode='fold'}) == '400 Bad Request')
serial = 'SLUS_000.01'
reject('lara_coil')
serial = 'SLUS_001.52'
healthy = false
reject('lara_coil')
healthy = true
for _,at in ipairs({0x89a7c,0x86d74,0x89ca8,0x89fa8,0x89fac,lara+24,rooms,rooms+8,
    data+2,meshes+4,first+10,meshes+80,prop+8,prop+10}) do
    local saved = mem[at]
    mem[at] = 253
    reject('prop_spines')
    mem[at] = saved
end
pointer(0x89fac,data+4)
i16[data/2+14] = 0
reject('fold')
ffi.copy(mem,clean,size)
local function bytes(at,n) return ffi.string(mem+at,n) end
for _,mode in ipairs({'lara_coil','lara_splay','fold','shear','flicker','prop_spines'}) do
    local attempts = captures
    assert(run(mode,1,100,'1') == '200 OK')
    assert(captures == attempts and snapshot() == clean)
    local a = apply(mode,1,100)
    reject(mode,1,100)
    local b = apply(mode,4294967295,100)
    local c = apply(mode,1,1)
    assert(a ~= b and a ~= c)
    assert(apply(mode,1,100) == a)
    hostUndo()
    assert(snapshot() == c and apply(mode,1,100) == a)
    assert(restore() and snapshot() == clean)
end

apply('lara_splay')
local laraBytes = bytes(first,0x5000)
apply('prop_spines')
local objectBytes = bytes(prop,256)
apply('fold')
local points = bytes(data+4,160)
apply('flicker')
assert(bytes(first,0x5000) == laraBytes and bytes(prop,256) == objectBytes)
for i=0,19 do assert(bytes(data+4+i*8,6) == points:sub(i*8+1,i*8+6)) end
local lights = bytes(data+4,160)
apply('shear')
for i=0,19 do assert(bytes(data+10+i*8,2) == lights:sub(i*8+7,i*8+8)) end
for _,m in pairs(state.tr1Cache.meshes) do
    for i=0,m.numVerts-1 do assert(i16[m.meshOff/2+9+i*4] == 255-i) end
end
for i=0,23 do assert(i16[prop/2+9+i*4] == 255-i) end
local stacked = snapshot()
env.setTr1Sliders(36,40,12,20,170,0,1)
env.tickTr1Sliders()
assert(snapshot() ~= stacked)
local live = snapshot()
apply('lara_coil')
hostUndo()
assert(snapshot() == live)
env.setTr1Sliders(36,40,12,20,170,0,1)
env.tickTr1Sliders()
env.setTr1Sliders(0,0,0,0,100,0,0)
env.tickTr1Sliders()
assert(snapshot() == stacked)
serial = ''
assert(not restore() and snapshot() == stacked)
env.setTr1Sliders(15,30,0,40,100,0,0)
env.tickTr1Sliders()
assert(snapshot() == stacked)
serial = 'SLUS_001.52'
pointer(0x89ca8,meshes+4)
local stale = snapshot()
assert(not restore() and snapshot() == stale)
pointer(0x89ca8,meshes)
assert(restore() and snapshot() == clean)
apply('lara_coil')
i16[first/2+9] = 17
state.tr1Cache.key = ''
reject('lara_coil')
apply('lara_splay')
assert(i16[first/2+9] == 17)
assert(restore() and i16[first/2+9] == 17)
i16[first/2+9] = 255
assert(snapshot() == clean)
print('Tomb Raider rolls, live slider layering, guarded restore and undo passed')

-- Optional from the project root: luajit test-support/gt2-geometry.lua
-- Run the bridge's own geometry logic against a synthetic 2 MiB address space.
local ffi = require('ffi')
local size = 2 * 1024 * 1024
local ram = ffi.new('uint8_t[?]', size)
local words, shorts = ffi.cast('uint32_t*', ram), ffi.cast('int16_t*', ram)
local screen = {width=320, height=240, bpp=0}
local state = {frameCount=42, circuit={gpuBends={}}}
local handlers = {}
local pcsx = {GPU={takeScreenShot=function() return screen end}, WebServer={Handlers=handlers}}
local serial = 'SCUS_944.55'
state.health, state.undoStack, state.undoStamp = {badPcFrames=0}, {}, 0
state.live, state.tr1Live, state.doaLive, state.doaCache, state.germsLive, state.germsCache = {},{},{},{},{},{}
local file = assert(io.open('lua/glitch_bridge.lua', 'r'))
local src = file:read('*a')
file:close()
local block = src:match('\n(state%.gt2 = %(function%(%)%s.-\nend%)%(%))')
local undo = assert(src:match('(local function captureUndoSnapshot.-)\nlocal function loadRewindSnapshot'))
assert(block, 'Cannot find state.gt2 in the bridge')
local pop = setfenv(assert(loadstring(undo..block..'\nreturn popUndoSnapshot', '@state.gt2')), setmetatable({
    state=state, RAM_SIZE=size, ffi=ffi, bit=require('bit'),
    PCSX=pcsx, MAX_UNDO=6,
    safeResume=function() end, safeInvalidateCache=function() end,
    clearAllCircuitModules=function(restore)
        state.gt2.clear(restore)
        state.circuit.gpuBends = {}
    end,
    wrapHandler=function(fn) return fn end,
    parseParams=function(req) return req end,
    parseBool=function(v) return v=='1' end,
    detectDiscSerial=function() return serial end,
    jsonResponse=function(body,status) return status or '200 OK',body end,
    getMem=function() return ram end,
    clamp=function(x, lo, hi) return math.max(lo, math.min(x, hi)) end,
}, {__index=_G}))()
local gt = state.gt2
local effects = {'gt2_car','gt2_wheels','gt2_road','gt2_scenery','gt2_camera','gt2_lens'}
local function snapshot() return ffi.string(ram, size) end
local function word(p, value) words[p/4] = value end
local function ptr(p, target) word(p, 0x80000000 + target) end
local allowed = {}
local function field(fx, p, value, width)
    if width == 4 then word(p,value) else shorts[p/2] = value end
    for i = p, p + (width or 2) - 1 do allowed[i] = fx end
end
local function vertices(fx, p)
    for j = 1, 3 do
        local x, y = 100*j, 300-j*40
        if fx == 'gt2_road' then
            shorts[p/2], shorts[p/2+1] = x,y
            field(fx,p+4,350)
        else
            field(fx,p,x)
            field(fx,p+2,y)
            shorts[p/2+2] = -700
        end
        p = p + 8
    end
end

-- Two car slots with three tiny body meshes and six wheel sets each.
local car1, car2 = 0x90000, 0xa0000
for _, base in ipairs({car1,car2}) do
    word(base,0x25447)
    word(base+0x868,3)
    for lod = 0, 2 do
        local h = base+0x884+lod*0x80
        word(h,3)
        ptr(base+0x870+lod*8,h)
        ptr(h+0x14,h+80)
        ptr(h+0x18,h+104)
        ptr(h+0x34,h+0x80)
        vertices('gt2_car',h+80)
    end
    for _, offset in ipairs({0x48,0x5c}) do
        for i = 0, 14, 2 do field('gt2_wheels',base+offset+i,180) end
    end
    local p = base+0x70
    for _, n in ipairs({17,17,9,9,7,7}) do
        for _, count in ipairs({n,n,(n-1)/2}) do
            word(p,count)
            p = p+4
            for j = 1, count do
                for _, offset in ipairs({0,2,8,10}) do field('gt2_wheels',p+offset,125) end
                p = p+12
            end
        end
        p = p+4
    end
    assert(p == base+0x868)
end

-- Two linked road chunks, two scenery meshes and three different shot types.
local course, road, scenery, cameras = 0x74000, 0x75000, 0x77000, 0x79000
ffi.copy(ram+course, '@(#)GT-PS')
ptr(course+16,road)
ptr(course+24,scenery)
ptr(course+28,cameras)
word(road+4,2)
ptr(road+8,scenery)
word(scenery,2)
for _, fx in ipairs({'gt2_road','gt2_scenery'}) do
    local track = fx == 'gt2_road'
    local list = track and road+12 or scenery+4
    for j = 0, 1 do
        local p = list+8+j*0x180
        ptr(list+4*j,p)
        if track then
            local other = list+8+(1-j)*0x180
            ptr(p+4,other)
            ptr(p+8,other)
            p = p+0xa4
        end
        local v = p+(track and 68 or 88)
        ptr(p,v)
        ptr(p+4,v+24)
        ptr(p+40,v+24)
        word(p+44,3)
        vertices(fx,v)
    end
end
word(cameras,3)
local shot = cameras+16
for i, spec in ipairs({{1,40,24},{0,60,36},{3,64,40}}) do
    local mode, length, height = unpack(spec)
    ptr(cameras+i*4,shot)
    word(shot,mode)
    field('gt2_lens',shot+16,400)
    field('gt2_camera',shot+height,0x10000,4)
    if mode ~= 1 then
        field('gt2_lens',shot+18,600)
        field('gt2_camera',shot+height+16,0x20000,4)
    end
    shot = shot+length
end
ptr(course+32,shot)
local clean = snapshot()
local function reject(fx, p, bad)
    local original = words[p/4]
    word(p,bad)
    assert(not gt.prepare(fx) and not gt.active(), 'Accepted malformed '..fx)
    word(p,original)
    assert(snapshot() == clean, 'Changed RAM while preparing '..fx)
end
assert(not gt.native('gt2_fault'))
local validScreen = screen
screen = nil
assert(not gt.prepare('gt2_camera'))
screen = validScreen
screen.bpp = 1
assert(not gt.prepare('gt2_car'))
screen.bpp, screen.height = 0,480
assert(not gt.prepare('gt2_road'))
screen.height = 240
for _, bad in ipairs({0,road,0x80000010,0x80075001,0x801ffffc,0x80200000,0xffffffff}) do
    reject('gt2_road',course+16,bad)
end
reject('gt2_car',car2+0x884+0x100,513) -- fail after parsing the first car
reject('gt2_car',car1+0x884+0x14,0x801ffffc)
reject('gt2_wheels',car2+0x70,18)
reject('gt2_road',road+20+4,0x80000000+road+20) -- broken circular link
reject('gt2_road',road+8,0x80000000+scenery+4) -- road extends into scenery
reject('gt2_scenery',scenery+8,0x80000000+scenery+12) -- overlapping chunks
reject('gt2_camera',cameras,0xffff)
reject('gt2_lens',cameras+16+16,0)

local function layer(fx)
    assert(gt.native(fx) and gt.prepare(fx), 'Failed to prepare '..fx)
    local m = {fx=fx, enabled=true, strength=80, speed=40, phase=1}
    table.insert(state.circuit.gpuBends,m)
    return m
end
for _, fx in ipairs(effects) do
    layer(fx)
    gt.tick(true)
    assert(snapshot() ~= clean, 'No changes from '..fx)
    for i = 0, size-1 do
        if ram[i] ~= clean:byte(i+1) then
            assert(allowed[i] == fx, 'Write outside approved fields for '..fx)
        end
    end
    state.circuit.gpuBends = {}
    gt.tick(false)
    assert(not gt.active() and snapshot() == clean, 'Removal did not restore '..fx)
end
for _, fx in ipairs(effects) do layer(fx) end
assert(snapshot() == clean)
gt.tick(true)
local bent = snapshot()
for _, base in ipairs({car1,car2}) do
    for lod = 0, 2 do assert(shorts[(base+0x884+lod*0x80+80)/2] ~= 100) end
end
gt.tick(false)
assert(snapshot() == bent, 'Repeated draw accumulated deformation')
for _, m in ipairs(state.circuit.gpuBends) do m.enabled = false end
gt.tick(true)
assert(gt.active() and snapshot() == clean, 'Bypass did not restore all fields')
for _, m in ipairs(state.circuit.gpuBends) do m.enabled = true end
gt.tick(false)
assert(snapshot() == bent, 'Bypass changed phase')

-- The save callback must see clean geometry, even when saving fails.
local function checkpoints(expected)
    for _, fail in ipairs({false,true}) do
        local saved
        pcsx.createSaveState = function()
            saved = snapshot()
            if fail then error('Synthetic save failure',0) end
            return saved
        end
        local ok, slice = gt.snapshot()
        assert(saved == clean, 'Checkpoint included live geometry changes')
        assert(ok == (not fail) and slice == (fail and 'Synthetic save failure' or clean))
        assert(snapshot() == expected, 'Checkpoint changed the active hold or layer phase')
    end
end
checkpoints(bent)
gt.hold(true)
assert(snapshot() == clean, 'Hold did not hide the bends')
checkpoints(clean)
gt.hold(false)
assert(snapshot() == bent, 'Explicit release did not reapply the bends')

-- A nested snapshot must neither release nor extend the outer hold.
gt.hold(true)
state.frameCount = state.frameCount + 599
gt.tick(true)
assert(snapshot() == clean, 'Hold expired early')
checkpoints(clean)
state.frameCount = state.frameCount + 2
gt.tick(false)
assert(snapshot() == bent, 'Abandoned hold failed to resume at the same phase')

-- A failed history load resumes immediately. A successful one can return
-- while Redux is still replacing the old frame's geometry.
local pending
pcsx.loadSaveState = function(slice)
    assert(snapshot() == clean, 'History load started with bent geometry')
    if slice == 'throw' then error('Synthetic load failure',0) end
    if slice == 'reject' then return false end
    pending = slice
    return true
end
local ok, result = gt.loadHistory('throw')
assert(not ok and result == 'Synthetic load failure' and snapshot() == bent)
ok, result = gt.loadHistory('reject')
assert(ok and result == false and snapshot() == bent)
ok, result = gt.loadHistory(clean)
assert(ok and result and pending == clean and snapshot() == clean)
local vertex = (car1+0x884+80)/2
shorts[vertex] = 999
state.frameCount = state.frameCount + 1
gt.tick(false)
assert(shorts[vertex] == 999, 'A layer edited the partially loaded frame')
ffi.copy(ram,pending,size)
state.frameCount = state.frameCount + 1
gt.tick(false)
assert(snapshot() == bent, 'History did not resume at the same phase after two frames')
assert(gt.active() and #state.circuit.gpuBends == #effects)
for i, m in ipairs(state.circuit.gpuBends) do assert(m.enabled and m.fx == effects[i]) end
gt.clear(true)
assert(not gt.active() and snapshot() == clean, 'Stop did not restore RAM')

-- A layer owns only values that still match its own last write.
state.circuit.gpuBends = {}
local first, second = layer('gt2_car'), layer('gt2_car')
gt.tick(true)
first.enabled = false
gt.tick(false)
assert(snapshot() ~= clean, 'Bypassing one duplicate stopped both')
local x = (car2+0x884+80)/2
shorts[x] = 12345
gt.tick(true)
assert(not gt.active() and not second.enabled and shorts[x] == 12345)
shorts[x] = 100
assert(snapshot() == clean, 'Stale layer left other edits behind')

-- A different RAM allocation can contain identical headers after a reset.
state.circuit.gpuBends = {}
local camera = layer('gt2_camera')
gt.tick(true)
local old, oldFrame = ram, snapshot()
ram = ffi.new('uint8_t[?]', size)
ffi.copy(ram,clean,size)
gt.tick(true)
assert(not camera.enabled and not gt.active() and snapshot() == clean)
ram = old
assert(snapshot() == oldFrame, 'Reset wrote into a previous RAM allocation')
ffi.copy(ram,clean,size)

-- Replaced headers invalidate the whole group. Never write a stale baseline.
state.circuit.gpuBends = {}
local m = layer('gt2_road')
gt.tick(true)
word(course+16,0)
local replaced = snapshot()
gt.tick(true)
assert(not m.enabled and not gt.active() and snapshot() == replaced)

-- Seeded edits are the model baseline beneath animated layers. Compare the
-- entire address space to detect writes to normals, padding and other banks.
ffi.copy(ram,clean,size)
state.circuit.gpuBends = {}
local captures = 0
pcsx.createSaveState = function()
    captures = captures+1
    return snapshot()
end
pcsx.loadSaveState = function(slice) ffi.copy(ram,slice,size) return true end
local function roll(mode, seed, strength, check)
    return handlers.gt2_roll({mode=mode,seed=tostring(seed or 9817),strength=tostring(strength or 85),checkOnly=check})
end
local function refuse(mode, seed, strength, expected)
    local initial, stamp, saves = snapshot(), state.undoStamp, captures
    local status = roll(mode,seed,strength)
    assert(status == (expected or '409 Conflict'), mode..' '..status)
    assert(snapshot()==initial and state.undoStamp==stamp and captures==saves)
end
local function apply(mode, seed, strength)
    local stamp = state.undoStamp
    local status,body = roll(mode,seed,strength)
    assert(status=='200 OK',body)
    assert(state.undoStamp==stamp+1 and body:find('"undoStamp":'..state.undoStamp,1,true))
    assert(tonumber(body:match('"affected":(%d+)')) > 0)
    assert(#state.undoStack<=6)
    return snapshot()
end
refuse('bad',1,50,'400 Bad Request')
assert(handlers.gt2_roll({mode='faults'}) == '400 Bad Request')
for _, s in ipairs({0,-1,'bad',1.2,4294967296}) do refuse('shred',s,50,'400 Bad Request') end
for _, v in ipairs({0,101,2.2,'bad'}) do refuse('rims',1,v,'400 Bad Request') end
serial='SCUS_944.23'
refuse('shred')
serial='SCUS_944.88'
screen.height=480
refuse('faults')
screen.height=240
state.health.badPcFrames=5
refuse('sprawl')
state.health.badPcFrames=0
word(car2+0x70,18)
refuse('rims')
word(car2+0x70,17)
local seeded = {shred='gt2_car',torsion='gt2_car',rims='gt2_wheels',faults='gt2_road',sprawl='gt2_scenery'}
for _, mode in ipairs({'shred','torsion','rims','faults','sprawl'}) do
    local fx, saves = seeded[mode], captures
    assert(roll(mode,1,100,'1')=='200 OK')
    assert(captures==saves and snapshot()==clean and not gt.active())
    local a = apply(mode,1,100)
    assert(a~=clean and state.undoStack[#state.undoStack].saveState==clean)
    for i=0,size-1 do
        if ram[i]~=clean:byte(i+1) then assert(allowed[i]==fx,'Unexpected field in '..mode) end
    end
    refuse(mode,1,100)
    local b = apply(mode,4294967295,100)
    assert(a~=b and apply(mode,1,1)~=a)
    assert(apply(mode,1,100)==a)
    local live = layer(fx)
    gt.tick(false)
    assert(snapshot()~=a)
    gt.hold(true)
    assert(snapshot()==a)
    refuse(mode,1,20)
    gt.hold(false)
    local animated = apply(mode,4294967295,100)
    assert(state.undoStack[#state.undoStack].saveState==a)
    live.enabled=false
    gt.tick(false)
    assert(snapshot()==b,'Bypass lost roll '..mode)
    live.enabled=true
    gt.tick(false)
    assert(snapshot()==animated)
    gt.clear(true)
    assert(snapshot()==b and pop() and snapshot()==a)
    assert(apply(mode,4294967295,100)==b and pop() and snapshot()==a)
    ffi.copy(ram,clean,size)
end

serial='SCUS_944.55'
local single=apply('shred')
local tandem=apply('rims')
assert(single~=tandem and apply('torsion')~=tandem)
assert(pop() and snapshot()==tandem)
assert(pop() and snapshot()==single)
shorts[vertex+2]=123
refuse('torsion')
shorts[vertex+2]=-700
shorts[vertex]=shorts[vertex]+1
refuse('torsion')
ffi.copy(ram,single,size)
local live=layer('gt2_car')
gt.tick(false)
shorts[vertex]=shorts[vertex]+1
refuse('shred',1,100)
assert(live.enabled)
gt.clear(true)

-- A saved History frame can predate all of Undo's recent seeds. Restoring
-- it with a live layer must not bake that layer in or switch it off.
state.circuit.gpuBends = {}
ffi.copy(ram,clean,size)
local oldRoll=apply('shred',123,91)
local active=layer('gt2_car')
gt.tick(false)
local oldLive=snapshot()
local saved,frame=gt.snapshot()
assert(saved and frame==oldRoll)
for seed=101,110 do apply('torsion',seed,80) end
assert(gt.loadHistory(frame))
refuse('shred',20,80)
state.frameCount=state.frameCount+2
gt.tick(false)
assert(active.enabled and snapshot()==oldLive)
active.enabled=false
gt.tick(false)
assert(snapshot()==oldRoll)
active.enabled=true
gt.tick(false)
assert(snapshot()==oldLive)

-- The SPU editor loads a separate copy with identical model bytes. This
-- must preserve animation, phases, unrelated RAM and the seeded baseline.
local staged=oldRoll:sub(1,17)..'x'..oldRoll:sub(19)
assert(gt.loadHistory(staged))
state.frameCount=state.frameCount+2
gt.tick(false)
assert(active.enabled and snapshot():sub(19)==oldLive:sub(19))
gt.clear(true)
assert(snapshot()==staged)
state.circuit.gpuBends = {}
assert(gt.loadHistory(frame))
state.frameCount=state.frameCount+2
gt.tick(false)
local newer=apply('torsion',45,86)
assert(newer~=oldRoll)
-- Reset to Clean reloads the checkpoint saved before the first roll.
ffi.copy(ram,clean,size)
assert(apply('torsion',45,86)==newer)
-- A manual checkpoint can deliberately contain a previous roll. Reloading
-- it must still allow a deterministic reroll after the Undo window expires.
local anchor=ffi.new('uint8_t[?]',size)
ffi.copy(anchor,ram,size)
state.anchors={[0]={ramCopy=anchor}}
for seed=201,210 do apply('shred',seed,50) end
ffi.copy(ram,anchor,size)
assert(apply('shred',123,91)==oldRoll)
print('GT2 geometry passed with synthetic RAM')

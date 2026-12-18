-- From the project root: luajit test-support/doa-geometry.lua
-- Only the emulator boundary is simulated. Use the bridge's real table
-- parser, bank cache, sliders, roll handler and bounded Undo stack.
local ffi,bit = require('ffi'),require('bit')
local size = 2*1024*1024
local mem = ffi.new('uint8_t[?]',size)
local u32,i16 = ffi.cast('uint32_t*',mem),ffi.cast('int16_t*',mem)
local function snapshot() return ffi.string(mem,size) end
local serial, healthy, captures = 'SLUS_006.06',true,0
local screen = {width=512,height=480,bpp=0}
local state = {
    doaCache={key='',p1VertTotal=0,p2VertTotal=0}, doaLive={modes={}}, doaSliders={},
    live={}, tr1Live={}, tr1Cache={}, germsLive={}, germsCache={}, frameCount=0, undoStamp=0,
    circuit={waves={}, cables={}, spuHook={}, radar={}, telemetry={}, hwMods={}},
    health={badPcFrames=0}, undoStack={}, gt2={snapshot=function()
        captures = captures+1
        return healthy,healthy and snapshot()
    end},
}
local handlers = {}
local f = assert(io.open('lua/glitch_bridge.lua','r'))
local src = f:read('*a')
f:close()
assert(loadstring(src,'@glitch_bridge'))
local undo = assert(src:match('(local function captureUndoSnapshot.-)\nlocal function loadRewindSnapshot'))
local cache = assert(src:match('(local function isDoaGpuActive.-)\n%-%- =+\n%-%- GERMS:'))
local roll = assert(src:match('\n(do\n    local doaModes = {.-\nend)\n\nPCSX%.WebServer%.Handlers%[\'doa_status\'%]'))
local history = assert(src:match("(PCSX%.WebServer%.Handlers%['history_state'%].-\nend%))"))
local clear = assert(src:match('(function clearAllCircuitModules%(restore%).-\nend)\n'))
local controls = assert(src:match("(PCSX%.WebServer%.Handlers%['doa_loop'%].-)\n%-%- %-%-%-%- GERMS:"))
local code = assert(loadstring(table.concat({undo,cache,roll,history,clear,controls,
    'resetDoaSlidersState()', 'return restoreDoaGeometry,popUndoSnapshot'},'\n'),'@doa_roll'))
local function noop() end
local function loadState(data) ffi.copy(mem,data,size) return true end
state.gt2.clear = noop
state.gt2.loadHistory = function(data) return true,loadState(data) end
local env = setmetatable({
    state=state, ffi=ffi, bit=bit, RAM_SIZE=size, MAX_UNDO=6,
    PCSX={WebServer={Handlers=handlers}, GPU={takeScreenShot=function() return screen end},
        loadSaveState=loadState},
    safeInvalidateCache=noop, safeResume=noop, applyHardwareMods=noop,
    restoreDrawEnvs=noop, uninstallSpuMipsHook=noop,
    getMem=function() return mem end,
    detectDiscSerial=function() return serial end,
    wrapHandler=function(fn) return fn end,
    parseParams=function(req) return req end,
    parseBool=function(v,default) return v=='1' or (v==nil and default) end,
    parseNum=function(v,default) return tonumber(v) or default end,
    jsonEscape=function(v) return string.format('%q',v) end,
    clamp=function(v,lo,hi) return math.max(lo,math.min(hi,v)) end,
    jsonResponse=function(body,status) return status or '200 OK',body end,
},{__index=_G})
local restore,pop = setfenv(code,env)()

-- A root group, 21 part descriptors, two fully bounded vertex arrays and
-- a short tail without a following mesh header, deliberately left alone.
local function model(t,base,n)
    local head, prev, row = base,nil,0
    local ranges = {}
    for index,groups in ipairs({11,6,5}) do
        local vertices = head+0x200
        local count = index==1 and n or (index==2 and 46 or 16)
        local cursor = 16
        u32[head/4],u32[head/4+1] = 0x42,16+8*groups
        u32[head/4+2],u32[head/4+3] = 0x200,groups
        for group=1,groups do
            u32[(head+cursor)/4],u32[(head+cursor)/4+1] = 1,16+8*groups
            if index ~= 1 or group ~= 1 then
                local k = (t+row*24)/4
                u32[k] = 0x80000000+(prev or vertices)
                u32[k+4],u32[k+5] = 0x80000000+head,0x80000000+head+cursor
                prev,row = vertices,row+1
            end
            cursor = cursor+8
        end
        for i=0,count-1 do
            local k = vertices/2+i*4
            i16[k],i16[k+1],i16[k+2] = i*3-n, 137-i*2, i+n
        end
        head = vertices+count*8
        local skip = index==1 and 32 or 0
        if index<3 then ranges[index] = {vertices+8*skip,head} end
    end
    u32[(t+21*24)/4] = 0x80000000+prev
    u32[head/4] = 0x42
    return ranges
end
local t1,t2 = 0x102868,0x102da0
local first,second = 0x160000,0x1a0000
local p1,p2 = model(t1,first,140),model(t2,second,115)
u32[0x5dcc8/4] = 0x800e6000
for k=0,39 do i16[0xe6000/2+4*k] = 18+k end
local clean = snapshot()
local function run(mode,seed,strength,check)
    return handlers.doa_roll({mode=mode,seed=tostring(seed or 9817),strength=tostring(strength or 85),checkOnly=check})
end
local function reject(mode,seed,strength,expected)
    local before, stamp, attempts = snapshot(),state.undoStamp,captures
    local status = run(mode,seed,strength)
    assert(status == (expected or '409 Conflict'),status)
    assert(snapshot()==before and state.undoStamp==stamp and captures==attempts+(healthy and 0 or 1))
end
local function apply(mode,seed,strength)
    local before, stamp = snapshot(),state.undoStamp
    local status,body = run(mode,seed,strength)
    assert(status=='200 OK',body)
    assert(state.undoStamp==stamp+1 and body:find('"undoStamp":'..state.undoStamp,1,true))
    assert(#state.undoStack<=6 and state.undoStack[#state.undoStack].saveState==before)
    return snapshot()
end
local function hostUndo()
    assert(handlers.doa_loop({enabled='0'})=='200 OK')
    assert(handlers.doa_sliders({reset='1'})=='200 OK')
    env.clearAllCircuitModules(true)
    assert(pop())
end

reject('bad',1,50,'400 Bad Request')
assert(handlers.doa_roll({mode='crossover'})=='400 Bad Request')
for _,s in ipairs({0,-1,'bad',1.1,4294967296}) do reject('p1_fan',s,50,'400 Bad Request') end
for _,a in ipairs({0,101,2.2,'bad'}) do reject('p2_knot',1,a,'400 Bad Request') end
serial='SLUS_000.01'
reject('p1_fan')
serial='SLUS_006.06'
screen.height=240
reject('p1_fan')
screen.height=480
healthy=false
reject('p2_fan')
healthy=true
for _,off in ipairs({t1,t2,t1+16,t2+20,t2+24*11,first,first+4,first+8,first+12,second+16,
    0x5dcc8,first+0x200+6,second+0x200+6}) do
    local old=mem[off]
    mem[off]=253
    reject('crossover')
    mem[off]=old
end
local function onlyBanks(changed,lists)
    local last=0
    for _,list in ipairs(lists) do
        for _,range in ipairs(list) do
            assert(changed:sub(last+1,range[1])==clean:sub(last+1,range[1]))
            for off=range[1],range[2]-1,8 do assert(changed:sub(off+7,off+8)=='\0\0') end
            last=range[2]
        end
    end
    assert(changed:sub(last+1)==clean:sub(last+1))
end
for _,mode in ipairs({'p1_fan','p2_fan','p1_knot','p2_knot','crossover'}) do
    local attempts=captures
    assert(run(mode,1,100,'1')=='200 OK')
    assert(captures==attempts and snapshot()==clean)
    local a=apply(mode,1,100)
    assert(a~=clean)
    onlyBanks(a,mode=='crossover' and {p1,p2} or {mode:match('^p1') and p1 or p2})
    reject(mode,1,100)
    local b=apply(mode,4294967295,100)
    local c=apply(mode,1,1)
    assert(a~=b and a~=c)
    assert(apply(mode,1,100)==a)
    hostUndo()
    assert(snapshot()==c and apply(mode,1,100)==a)
    assert(restore() and snapshot()==clean)
end
local one=apply('p1_fan')
local both=apply('p2_knot')
assert(one:sub(first,second)==both:sub(first,second))
env.setDoaSliders(55,45,0,130,115,0,0,0)
env.tickDoaSliders()
local live=snapshot()
local rerolled=apply('p1_knot')
assert(live~=both and live~=rerolled and live:sub(second)==rerolled:sub(second))
hostUndo()
assert(snapshot()==live)
env.setDoaSliders(55,45,0,130,115,0,0,0)
env.tickDoaSliders()
env.setDoaSliders(0,0,0,100,100,0,0,0)
env.tickDoaSliders()
assert(snapshot()==both)
mem[first+20]=17
local stale=snapshot()
reject('p1_fan')
env.setDoaSliders(30,40,0,120,100,0,0,0)
env.tickDoaSliders()
assert(not restore() and snapshot()==stale)
mem[first+20]=104
serial=''
assert(not restore() and snapshot()==both)
serial='SLUS_006.06'
assert(restore() and snapshot()==clean)

-- Start each ordering test before the cache has ever seen a seeded fighter.
local function newMatch()
    loadState(clean)
    state.doaCache={key='',p1VertTotal=0,p2VertTotal=0}
    state.doaLive={modes={}}
    state.undoStack={}
    env.resetDoaSlidersState()
end
local function sliders(amount)
    assert(handlers.doa_sliders({p1Warp=amount})=='200 OK')
end
local function prefix(t)
    local off = u32[t/4]-0x80000000
    return ffi.string(mem+off,32*8)
end
newMatch()
local animated1,animated2 = prefix(t1),prefix(t2)
local fan = apply('p1_fan')
newMatch()
sliders(55)
assert(snapshot()~=clean and prefix(t1)==animated1)
apply('p1_fan')
sliders(0)
assert(snapshot()==fan and prefix(t2)==animated2)
assert(restore() and snapshot()==clean)

-- Undo reloads the moving frame, then the rack may restart its legacy loop.
-- Neither that replay nor a later roll may treat warped RAM as its source.
for _,start in ipairs({
    function() sliders(55) end,
    function() assert(handlers.doa_loop({enabled='1',mode='p1_wave'})=='200 OK') end,
}) do
    newMatch()
    start()
    local moving = snapshot()
    assert(moving~=clean and prefix(t1)==animated1)
    apply('p1_fan')
    hostUndo()
    assert(snapshot()==moving)
    start()
    assert(snapshot()==moving)
    apply('p1_knot')
    assert(restore() and snapshot()==clean)
end

-- Clearing only the circuit rack leaves the fighter warp active.
newMatch()
apply('p1_fan')
sliders(55)
local warped = snapshot()
env.clearAllCircuitModules(true)
env.tickDoaSliders()
assert(snapshot()~=warped)
sliders(0)
assert(snapshot()==fan)
assert(restore() and snapshot()==clean)

-- A history entry holds both the RAM frame and the clean model source.
-- A frame from before any roll must also evict the most recent variation.
newMatch()
local function historyFrame(op,id)
    assert(handlers.history_state({op=op,id=string.rep(id,36)})=='200 OK')
end
historyFrame('snapshot','a')
apply('p1_fan')
historyFrame('snapshot','b')
local knot = apply('p1_knot')
for _=1,2 do
    historyFrame('restore','b')
    assert(snapshot()==fan and apply('p1_knot')==knot)
end
historyFrame('restore','a')
assert(snapshot()==clean and apply('p1_knot')==knot)
assert(restore() and snapshot()==clean)

-- A new animation pose must survive slider changes, a reroll and Restore.
newMatch()
apply('p1_fan')
local off = u32[t1/4]-0x80000000
mem[off]=bit.bxor(mem[off],1)
local pose=prefix(t1)
sliders(55)
apply('p1_knot')
sliders(0)
assert(restore() and prefix(t1)==pose)
mem[off]=bit.bxor(mem[off],1)
assert(snapshot()==clean)
print('Dead or Alive player isolation, deterministic rolls, layout guards, live sliders and undo passed')

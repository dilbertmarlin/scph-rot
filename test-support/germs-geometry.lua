-- From the project root: luajit test-support/germs-geometry.lua
-- Synthetic relocated TMDs drive the production scanner, shape algorithms,
-- live controls and snapshot handlers. No game files are needed.
local ffi,bit = require('ffi'),require('bit')
local size = 2*1024*1024
local mem = ffi.new('uint8_t[?]',size)
local words = ffi.cast('uint32_t*',mem)
local shorts = ffi.cast('int16_t*',mem)
local function snapshot() return ffi.string(mem,size) end
local function load(data) ffi.copy(mem,data,size) return true end
local serial,healthy,captures = 'SLPS_021.07',true,0
local screen = {width=320,height=240,bpp=0}
local function empty()
    return {key='',archBanks={},propBanks={},skyBanks={},archVertTotal=0,propVertTotal=0,skyVertTotal=0}
end
local state = {
    germsCache=empty(),germsLive={modes={}},germsSliders={},
    live={},tr1Live={},doaLive={},doaCache={},health={badPcFrames=0},
    frameCount=0,undoStack={},undoStamp=0,
    gt2={snapshot=function()
        captures=captures+1
        return healthy,healthy and snapshot()
    end,loadHistory=function(data) return true,load(data) end},
}
local handlers = {}
local f = assert(io.open('lua/glitch_bridge.lua','r'))
local src = f:read('*a')
f:close()
assert(loadstring(src,'@glitch_bridge'))
local undo = assert(src:match('(local function captureUndoSnapshot.-)\nlocal function loadRewindSnapshot'))
local history = assert(src:match("(PCSX%.WebServer%.Handlers%['history_state'%].-\nend%))"))
local rot = assert(src:match('(local function rotBitI16.-\nend)\n'))
local cache = assert(src:match('(local function isGermsGpuActive.-)\n%-%- =+\n%-%- PSX CIRCUIT LAB'))
local controls = assert(src:match("(do\n    local modes = {corkscrew=.-)\nPCSX%.WebServer%.Handlers%['scene3d_set'%]"))
local code = assert(loadstring(table.concat({undo,history,rot,cache,controls,
    'resetGermsSlidersState()', 'return restoreGermsGeometry,popUndoSnapshot'},'\n'),'@germs_roll'))
local env = setmetatable({
    state=state,ffi=ffi,bit=bit,RAM_SIZE=size,MAX_UNDO=6,
    PCSX={WebServer={Handlers=handlers},GPU={takeScreenShot=function() return screen end},loadSaveState=load},
    getMem=function() return mem end,
    detectDiscSerial=function() return serial end,
    safeInvalidateCache=function() end,safeResume=function() end,
    wrapHandler=function(fn) return fn end,
    parseParams=function(req) return req end,
    parseBool=function(v,default) return v=='1' or (v==nil and default) end,
    parseNum=function(v,default) return tonumber(v) or default end,
    clamp=function(v,lo,hi) return math.max(lo,math.min(hi,v)) end,
    jsonResponse=function(body,status) return status or '200 OK',body end,
    jsonEscape=function(v) return string.format('%q',v) end,
},{__index=_G})
local restore,pop = setfenv(code,env)()

local function word(at,value) words[at/4]=value end
local function ptr(at,off) word(at,off+0x80000000) end
word(0x1e0340,0x20002)
word(0x1e0344,1)
ptr(0x1e034c,0x170000)
ffi.copy(mem+0x170000,'\\S\\TWN.S;1',10)

-- mode, face count, byte stride. The car uses the observed six-group
-- layout with generated faces and positions spanning its local bounds.
local function model(t,count,height,normals,groups)
    word(t,65);word(t+4,1);word(t+8,1)
    local at,faces = t+40,0
    ptr(t+28,at)
    for _,g in ipairs(groups) do
        local mode,n,stride=unpack(g)
        for j=1,n do
            word(at,mode*65536+(j==1 and n or (stride/4-1)*256))
            local start = at+(mode%2==1 and stride-8 or 10)
            for k=0,2 do shorts[start/2+k]=(j+k)%count end
            at=at+stride
        end
        faces=faces+n
    end
    ptr(t+12,at);word(t+16,count)
    ptr(t+20,at+count*8);word(t+24,normals)
    word(t+32,faces)
    for i=0,count-1 do
        local k = at/2+i*4
        shorts[k],shorts[k+1],shorts[k+2] = i%2*150-75,-(i%3==0 and height or 0),i%2*478-215
    end
    return {t=t,off=at,tail=at+count*8}
end
local walls=model(0x50000,180,1800,32,{{0x2d01,32,32}})
local roads=model(0x54000,64,25,13,{{0x2501,13,28}})
model(0x56000,50,25,16,{{0x2800,16,20}}) -- non-rendered floor
model(0xd0000,30,100,10,{{0x2d01,10,32}}) -- unrelated prop
local car=model(0xe0000,102,155,110,{{0x2501,10,28},{0x2d01,16,32},{0x3101,39,24},
    {0x3301,2,24},{0x3901,37,28},{0x3b01,6,28}})
local clean=snapshot()
local function run(mode,seed,strength,check)
    return handlers.germs_roll({mode=mode,seed=seed or 9817,strength=strength or 85,checkOnly=check})
end
local function reject(mode,seed,strength,expected)
    local before,stamp,count = snapshot(),state.undoStamp,captures
    assert(run(mode,seed,strength)==(expected or '409 Conflict'))
    assert(snapshot()==before and state.undoStamp==stamp and captures==count+(healthy and 0 or 1))
end
local function apply(mode,seed,strength)
    local before,stamp=snapshot(),state.undoStamp
    local status,body=run(mode,seed,strength)
    assert(status=='200 OK',body)
    assert(state.undoStamp==stamp+1 and body:find('"undoStamp":'..state.undoStamp,1,true))
    assert(#state.undoStack<=6 and state.undoStack[#state.undoStack].saveState==before)
    return snapshot()
end
local function undoHost()
    assert(handlers.germs_loop({enabled='0'})=='200 OK')
    assert(handlers.germs_sliders({reset='1'})=='200 OK')
    state.germsCache.key=''
    assert(pop())
end
for _,seed in ipairs({-1,0,'bad',1.5,4294967296}) do reject('quills',seed,85,'400 Bad Request') end
for _,strength in ipairs({0,101,1.5}) do reject('concertina',7,strength,'400 Bad Request') end
reject('other',1,50,'400 Bad Request')
reject('marionette')
serial='SLUS_001.52'
reject('quills')
serial='SLPS_021.07'
screen.width=640
reject('subsidence')
screen.width=320
healthy=false
reject('corkscrew')
healthy=true
for _,off in ipairs({0x1e0340,0x1e034a,0x170000,walls.t+4,walls.t+12,walls.t+20,walls.t+28,
    walls.t+36,walls.t+40,walls.t+43,walls.t+65,walls.off+6,roads.t+32,car.t+24,car.t+40,car.off+1}) do
    state.germsCache=empty()
    local value=mem[off]
    mem[off]=bit.bxor(value,0x80)
    reject('concertina')
    mem[off]=value
end
state.germsCache=empty()
for mode,only in pairs({corkscrew=walls,concertina=walls,subsidence=roads,quills=car}) do
    local n=captures
    assert(run(mode,1,85,'1')=='200 OK' and snapshot()==clean and captures==n)
    local a=apply(mode,1,100)
    assert(a~=clean and a:sub(1,only.off)==clean:sub(1,only.off) and a:sub(only.tail+1)==clean:sub(only.tail+1))
    for i=only.off+6,only.tail-1,8 do assert(shorts[i/2]==0) end
    reject(mode,1,100)
    local b=apply(mode,4294967295,100)
    local c=apply(mode,1,1)
    assert(a~=b and a~=c and apply(mode,1,100)==a)
    undoHost()
    assert(snapshot()==c and apply(mode,1,100)==a)
    assert(restore() and snapshot()==clean)
end

local function controls()
    local fan=apply('corkscrew')
    local streets=apply('subsidence')
    local all=apply('quills')
    assert(fan~=streets and all~=streets)
    assert(handlers.germs_sliders({archMelt=55,giantProps=1})=='200 OK')
    local moving=snapshot()
    assert(moving~=all and apply('concertina')~=moving)
    undoHost()
    assert(snapshot()==moving)
    handlers.germs_sliders({archMelt=55,giantProps=1})
    handlers.germs_sliders({archMelt=0,giantProps=0})
    assert(snapshot()==all)
    local id = string.rep('a',36)
    assert(handlers.history_state({op='snapshot',id=id})=='200 OK')
    local folded=apply('concertina')
    assert(handlers.history_state({op='restore',id=id})=='200 OK')
    assert(snapshot()==all and apply('concertina')==folded)
    assert(restore() and snapshot()==clean)
end
controls()
-- PCSX-Redux can return success before the saved RAM becomes visible.
-- A request during the gap must not adopt that outgoing frame as clean.
local first=apply('corkscrew')
local second=apply('concertina')
local pending
env.PCSX.loadSaveState=function(data) pending=data return true end
undoHost()
assert(pending==first and snapshot()==clean)
reject('concertina')
state.frameCount=state.frameCount+1
load(pending)
env.PCSX.loadSaveState=load
assert(apply('concertina')==second)
assert(restore() and snapshot()==clean)

apply('quills')
mem[car.off]=bit.bxor(mem[car.off],1)
local stale=snapshot()
reject('quills',88)
assert(not restore() and snapshot()==stale)

-- Build a twelve-object TMD with synthetic positions and grouped faces.
-- All primitive lists precede all vertex lists, unlike the town models.
local function buildClerk()
    ffi.fill(mem,size,0)
    state.germsCache=empty()
    word(0x1e0340,0x10001);word(0x1e0344,0x1000e)
    word(0x452f8,65);word(0x452fc,1);word(0x45300,10)
    local t=0x60bc0
    word(t,65);word(t+4,1);word(t+8,12)
    local obj,at,vertices,normals=t+12,t+12+28*12,0x634f0,0x63d40
    local function part(n,nn,w,h,d,groups)
        ptr(obj,vertices);word(obj+4,n)
        ptr(obj+8,normals);word(obj+12,nn)
        ptr(obj+16,at)
        local faces=0
        for _,g in ipairs(groups) do
            local mode,count,stride=unpack(g)
            for j=1,count do
                word(at,mode*65536+(j==1 and count or (stride/4-1)*256))
                for k=0,2 do shorts[(at+stride-8)/2+k]=(j+k)%n end
                at=at+stride
            end
            faces=faces+count
        end
        word(obj+20,faces)
        for j=0,n-1 do
            local k=vertices/2+j*4
            shorts[k],shorts[k+1],shorts[k+2]=j%2*w,-(j%3==0 and h or 0),j%2*d
        end
        obj,vertices,normals=obj+28,vertices+n*8,normals+nn*8
    end
    for _=1,2 do
        part(12,16,115,330,120,{{0x2101,7,16},{0x3101,4,24},{0x3901,3,28}})
        part(25,29,85,405,135,{{0x3101,18,24},{0x3901,14,28}})
        part(19,33,91,440,190,{{0x3101,22,24},{0x3901,6,28}})
        part(11,11,90,300,100,{{0x3101,16,24},{0x3901,1,28}})
    end
    part(51,64,185,256,243,{{0x2501,33,28},{0x3501,57,36},{0x2d01,4,32}})
    part(22,20,1751,1455,1968,{{0x2301,20,16}})
    part(19,19,310,400,230,{{0x3101,26,24},{0x3901,4,28}})
    part(40,46,310,440,215,{{0x3101,58,24},{0x3901,7,28}})
    assert(at==0x634f0 and vertices==0x63d40 and normals==0x64778)
    return snapshot()
end
local clerk=buildClerk()
for _,mode in ipairs({'corkscrew','concertina','subsidence','quills'}) do reject(mode) end
for _,off in ipairs({0x1e0344,0x452fc,0x60bc8,0x60bcc,0x60bd4,0x60bdc,0x60d18,
    0x60d1c,0x60d24,0x634f6,0x634f9,0x63c01}) do
    state.germsCache=empty()
    mem[off]=bit.bxor(mem[off],128)
    reject('marionette')
    load(clerk)
end
state.germsCache=empty()
assert(run('marionette',9817,85,'1')=='200 OK' and snapshot()==clerk)
local pulled=apply('marionette')
assert(pulled~=clerk and pulled:sub(1,0x634f0)==clerk:sub(1,0x634f0)
    and pulled:sub(0x63ab9,0x63b68)==clerk:sub(0x63ab9,0x63b68) -- skip object ten
    and pulled:sub(0x63d41)==clerk:sub(0x63d41))
for i=0x634f6,0x63d40,8 do assert(shorts[i/2]==0) end
reject('marionette')
local other=apply('marionette',8314)
assert(other~=pulled and apply('marionette',8314,10)~=other)
undoHost()
assert(snapshot()==other and apply('marionette')==pulled)
assert(restore() and snapshot()==clerk)
print('Germs town and receptionist model validation, shape isolation, seeded rerolls, sliders, history and Undo passed')

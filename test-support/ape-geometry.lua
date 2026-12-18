-- From the project root: luajit test-support/ape-geometry.lua
-- Run the production handler against synthetic RAM. No disc data is needed.
local ffi = require('ffi')
local size = 2 * 1024 * 1024
local ram = ffi.new('uint8_t[?]', size)
local words = ffi.cast('uint32_t*', ram)
local function snapshot() return ffi.string(ram, size) end
local screen = {width=384, height=240, bpp=0}
local serial = 'SCUS_944.23'
local state = {undoStamp=0}
local handlers, undo = {}, {}
local captures, healthy = 0, true
local file = assert(io.open('lua/glitch_bridge.lua', 'r'))
local block = file:read('*a'):match('\ndo\n(    local apeGroups = {.-\n    end%))\nend')
file:close()
assert(block, 'Cannot find the Ape Escape handler')
local load = assert(loadstring(block..'\nreturn apeGroups', '@ape_glitch'))
local groups = setfenv(load, setmetatable({
    state=state, ffi=ffi, bit=require('bit'), MAX_UNDO=6,
    PCSX={GPU={takeScreenShot=function() return screen end}, WebServer={Handlers=handlers}},
    getMem=function() return ram end,
    detectDiscSerial=function() return serial end,
    wrapHandler=function(fn) return fn end,
    parseParams=function(req) return req end,
    parseBool=function(value) return value == '1' end,
    jsonResponse=function(body, status) return status or '200 OK', body end,
    captureUndoSnapshot=function()
        captures = captures+1
        return healthy and snapshot()
    end,
    commitUndoSnapshot=function(before)
        assert(before)
        state.undoStamp = state.undoStamp+1
        undo[state.undoStamp] = before
    end,
}, {__index=_G}))()

local function put(offset, values)
    for i, value in ipairs(values) do words[offset/4+i-1] = value end
end
put(0xec1e0, {0x801030bc, 0x801030c8, 0x80104748, 0x80103208, 0x801032c8})
put(0x1030bc, {0x0168001c, 0x01480010, 0x00010050})
put(0x10322c, {0x00320046, 0x41, 0x00020000})
put(0x103238, {0x0078001d, 0x32, 0x0002001d, 0x0095001d, 0x32, 0x0002ffe3})
put(0x103298, {0x010a0013, 0x24, 0x000b0000, 0x011d0013, 0x24, 0x000c0000})
local function vertices(mem) return ffi.cast('int16_t*', mem + 0x1032c8) end
for i = 0, 327 do
    for j = 0, 2 do vertices(ram)[4*i+j] = i%39-j*13-6 end
end
-- Substitute only the CRCs, independently calculated for the synthetic XYZs.
groups.head.crc, groups.arms.crc, groups.boots.crc = 0xcfb9c392, 0x4d27d133, 0xe3ace5b2
-- All four whole-mesh effects share a clean baseline. The synthetic skeleton
-- has only the five records above, with zeroes in the other ten slots.
groups.burst.crc, groups.burst.bonesCrc = 0x9fbf8c4d, 0xeafe9be9

local function reject(mode, expected, failure)
    local before, stamp, attempts = snapshot(), state.undoStamp, captures
    local status = handlers.ape_glitch(type(mode) == 'table' and mode or {mode=mode})
    assert(status == (expected or '409 Conflict'), status)
    assert(snapshot() == before and stamp == state.undoStamp)
    assert(captures == attempts + (failure and 1 or 0))
end
reject('body', '400 Bad Request')
reject(nil, '400 Bad Request')
serial = 'SCUS_944.55'
reject('head')
serial = 'SCUS_944.23'
screen.width = 320
reject('arms')
screen.width, screen.height = 384, 480
reject('boots')
screen.height, screen.bpp = 240, 1
reject('head')
screen.bpp = 0
healthy = false
reject('head', '409 Conflict', true)
reject('burst', '409 Conflict', true)
healthy = true
for _, test in ipairs({
    {'head',0xec1e0}, {'head',0xec1f0}, {'arms',0x1030bc}, {'head',0x10322c},
    {'arms',0x103244}, {'boots',0x1032a4}, {'head',0x103458}, {'boots',0x103c46},
    {'burst',0x103214}, {'ribbons',0x1032c7}, {'scatter',0x1032e8}, {'twist',0x103d07},
}) do
    local addr = test[2]
    local original = ram[addr]
    ram[addr] = original+1
    reject(test[1])
    ram[addr] = original
end

-- Check repeatability, seed variation, strength and the write boundary
-- across the full RAM image. The four root vertices and all padding stay put.
local clean = snapshot()
for _, params in ipairs({
    {seed='0'}, {seed='4294967296'}, {seed='1.5'}, {seed='bad'},
    {strength='0'}, {strength='101'}, {strength='2.5'}, {strength='bad'},
}) do
    params.mode = 'burst'
    local attempts = captures
    assert(handlers.ape_glitch(params) == '400 Bad Request')
    assert(captures == attempts and snapshot() == clean)
end
local function roll(mode, seed, strength)
    local stamp, attempts = state.undoStamp+1, captures
    local p = {mode=mode, seed=tostring(seed), strength=tostring(strength), checkOnly='1'}
    assert(handlers.ape_glitch(p) == '200 OK')
    assert(captures == attempts and snapshot() == clean)
    p.checkOnly = nil
    local status, reply = handlers.ape_glitch(p)
    assert(status == '200 OK' and reply:find('"affected":324', 1, true))
    assert(reply:find('"undoStamp":'..stamp, 1, true) and undo[stamp] == clean)
    local changed, xyz = snapshot(), vertices(ram)
    assert(changed:sub(1,0x1032e8) == clean:sub(1,0x1032e8))
    assert(changed:sub(0x103d08+1) == clean:sub(0x103d08+1))
    local delta = {}
    for i = 4, 327 do
        assert(xyz[i*4+3] == 0)
        for j = 0, 2 do
            local value = xyz[4*i+j]
            assert(math.abs(value) < 640)
            delta[#delta+1] = value - (i%39-j*13-6)
        end
    end
    if strength == 100 then
        reject(p)
        reject('head')
        reject('arms')
        reject('boots')
    end
    ffi.copy(ram, undo[stamp], size)
    return delta
end
for _, mode in ipairs({'burst','ribbons','scatter','twist'}) do
    local full, same = roll(mode,27,100), roll(mode,27,100)
    local half, other = roll(mode,27,50), roll(mode,28,100)
    local changed, flips = 0, 0
    for i, n in ipairs(full) do
        assert(n == same[i] and math.abs(2*half[i]-n) <= 1, mode)
        if n ~= 0 then changed = changed+1 end
        if n*other[i] < 0 then flips = flips+1 end
    end
    -- A different seed must reverse some directions, not just resize the mesh.
    assert(changed > 500 and flips > 20, mode)
    roll(mode,4294967295,1)
end

-- Replace a roll without resetting. Every replacement must use the clean
-- baseline but the undo snapshot must retain the exact previous result.
local function reroll(mode, seed, strength)
    local before, attempts = snapshot(), captures
    local p = {mode=mode, seed=seed, strength=strength, checkOnly='1'}
    assert(handlers.ape_glitch(p) == '200 OK')
    assert(captures == attempts and snapshot() == before)
    p.checkOnly = nil
    assert(handlers.ape_glitch(p) == '200 OK')
    assert(undo[state.undoStamp] == before and snapshot() ~= before)
    reject(p)
    return snapshot()
end
local first = reroll('burst',27,100)
local second = reroll('burst',28,100)
local third = reroll('burst',28,50)
reroll('twist',28,50)
ffi.copy(ram, undo[state.undoStamp], size)
assert(snapshot() == third)
assert(reroll('burst',27,100) == first)
assert(reroll('burst',28,100) == second)
healthy = false
reject('twist', '409 Conflict', true)
healthy = true
for _, addr in ipairs({0xec1e0,0x1030bc,0x103214,0x1032e8,0x103d07}) do
    local byte = ram[addr]
    ram[addr] = byte+1
    reject('scatter')
    ram[addr] = byte
end
-- Only the current roll and the six undoable results are retained.
for seed = 1, 7 do reroll('ribbons',seed,85) end
ffi.copy(ram, second, size)
reject('twist')
ffi.copy(ram, undo[state.undoStamp-5], size)
assert(reroll('burst',27,100) == first)
ffi.copy(ram, clean, size)

-- Check the whole address space after each edit, including padding, adjacent
-- groups and the rest of RAM. Each group should be editable exactly once.
local expected = ffi.new('uint8_t[?]', size)
ffi.copy(expected, ram, size)
local xyz = vertices(expected)
for _, spec in ipairs({{'head',50,70,3}, {'arms',120,58,3}, {'boots',266,38,4}}) do
    local stamp = state.undoStamp+1
    local mode, first, count, scale = unpack(spec)
    local before, attempts = snapshot(), captures
    assert(handlers.ape_glitch({mode=mode, checkOnly='1'}) == '200 OK')
    assert(snapshot() == before and captures == attempts and state.undoStamp == stamp-1)
    local status, body = handlers.ape_glitch({mode=mode, scale='9', first='0'})
    assert(status == '200 OK' and body:find('"affected":'..count, 1, true))
    assert(body:find('"undoStamp":'..stamp, 1, true) and undo[stamp] == before)
    for i = first, first+count-1 do
        for j = 4*i, 4*i+2 do xyz[j] = xyz[j]*scale end
    end
    assert(snapshot() == ffi.string(expected, size))
    reject(mode)
    reject('scatter')
end
print('Ape Escape mesh guards, distortions, independent scaling and undo snapshots passed')

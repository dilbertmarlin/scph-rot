-- From the project root: luajit test-support/sound-ram.lua
-- Execute the bridge handler against synthetic PCSX-Redux protobuf snapshots.
local ffi = require('ffi')
local function varint(n)
    local parts = {}
    while n >= 128 do
        parts[#parts+1] = string.char(128 + n%128)
        n = math.floor(n/128)
    end
    return table.concat(parts)..string.char(n)
end
local function field(id, bytes)
    return varint(id*8+2)..varint(#bytes)..bytes
end
local function replace(str, offset, bytes)
    return str:sub(1,offset)..bytes..str:sub(offset+#bytes+1)
end
local function u16(value)
    return string.char(value%256, math.floor(value/256))
end
local function sample(seed, loop)
    local blocks = {}
    for i = 1, 48 do
        local flag = (loop and 2 or 0) + (i == 1 and loop and 4 or 0) + (i == 48 and 1 or 0)
        local data = {}
        for j = 1, 14 do data[j] = string.char((seed+i*17+j*31)%256) end
        blocks[i] = string.char((i%5)*16+i%13, flag)..table.concat(data)
    end
    return table.concat(blocks)
end
local bank = sample(0,true)..sample(64,false)..sample(128,true)..sample(192,false)
local blank = string.rep('\255',0x80000)
local ram = replace(blank, 0x1000, bank)
-- Valid-looking ADPCM outside the sample area must survive all four edits.
ram = replace(replace(ram, 0, bank), 0x70000, bank)
local ports = replace(replace(string.rep('\0',512), 6, u16(0x200)), 0x1a2, u16(0xe000))
local function save(audio, regs)
    local spu = field(1,audio)..field(2,regs)..field(3,'voice state')
    return field(1,'metadata')..field(6,spu)..field(7,'other devices')
end
local original = save(ram,ports)
local pixels = string.rep(string.char(17,95,221,198,35,149,48,23),0x100000/8)
local function slice(data)
    return {size=#data, data=ffi.cast('const uint8_t*',data), source=data}
end

local state = {undoStamp=0, gt2={}}
local handlers, snapshots = {}, {}
local captures, loads = 0, 0
local source, sound, graphics = original, nil, slice(pixels)
local shortWrite
local function buffer()
    local file = {bytes=''}
    function file:write(data)
        if type(data) ~= 'string' then data = ffi.string(data.data,data.size) end
        self.bytes = self.bytes..data
        return shortWrite == 1 and #data-1 or #data
    end
    function file:writeAt(data, offset)
        assert(offset >= 0 and offset+#data <= #self.bytes)
        self.bytes = replace(self.bytes, offset, data)
        return shortWrite == 2 and #data-1 or #data
    end
    return file
end
local loadOK = true
function state.gt2.loadHistory(file)
    loads = loads+1
    if loadOK then sound = file.bytes end
    return true, loadOK
end
local file = assert(io.open('lua/glitch_bridge.lua','r'))
local block = file:read('*a'):match('\ndo\n(    local sampleModes = {.-\n    end%))\nend')
file:close()
assert(block,'Cannot find the SPU RAM handler')
setfenv(assert(loadstring(block, '@spu_glitch')), setmetatable({
    state=state, ffi=ffi, bit=require('bit'), Support={File={buffer=buffer}},
    PCSX={GPU={getVRAM=function() return graphics end}, WebServer={Handlers=handlers}},
    wrapHandler=function(fn) return fn end,
    parseParams=function(req) return req end,
    parseBool=function(value) return value == '1' end,
    jsonResponse=function(body,status) return status or '200 OK',body end,
    captureUndoSnapshot=function()
        captures = captures+1
        return source and {saveState=slice(source)}
    end,
    commitUndoSnapshot=function(entry)
        state.undoStamp = state.undoStamp+1
        snapshots[state.undoStamp] = entry.saveState
        return true
    end,
}, {__index=_G}))()

local bankAt = assert(original:find(ram,1,true)) + 0x1000
local function run(mode, seed, strength)
    local p = {mode=mode, seed=tostring(seed), strength=tostring(strength), checkOnly='1'}
    local attempts, stamp = loads, state.undoStamp
    local ready, msg = handlers.spu_glitch(p)
    assert(ready == '200 OK', msg)
    assert(loads == attempts and state.undoStamp == stamp)
    p.checkOnly = nil
    local status, body = handlers.spu_glitch(p)
    assert(status == '200 OK', body)
    local blocks = 4*math.max(1, math.floor(48*strength/100))
    assert(body:find('"blocks":'..blocks..',',1,true) and body:find('"samples":4,',1,true))
    assert(state.undoStamp == stamp+1 and loads == attempts+1)
    assert(body:find('"undoStamp":'..state.undoStamp,1,true))
    local before = snapshots[state.undoStamp]
    assert(ffi.string(before.data,before.size) == original, 'Damaged undo snapshot')
    -- Byte-for-byte outside the bank, including the capture buffer,
    -- reverb workspace, all voice registers and unrelated devices.
    assert(sound:sub(1,bankAt-1) == original:sub(1,bankAt-1))
    assert(sound:sub(bankAt+#bank) == original:sub(bankAt+#bank))
    local edited = sound:sub(bankAt,bankAt+#bank-1)
    assert(edited ~= bank)
    local changes = 0
    for start = 1, #bank, 16 do
        assert(edited:byte(start+1) == bank:byte(start+1), mode..' moved a loop/end flag')
        local header = edited:byte(start)
        assert(header <= 0x4c and header%16 <= 12)
        if edited:sub(start,start+15) ~= bank:sub(start,start+15) then changes = changes+1 end
    end
    assert(changes > 0 and changes <= blocks)
    return edited
end

for _, mode in ipairs({'splice','repeat','reverse','texture'}) do
    local edited = run(mode,27,100)
    assert(edited == run(mode,27,100))
    assert(edited ~= run(mode,28,100))
    run(mode,4294967295,1)
    for i = 0, 3 do
        local first = i*48*16+1
        local localBank, seen, unique = bank:sub(first,first+48*16-1), {}, 0
        for start = first, first+47*16, 16 do
            local payload = edited:sub(start+2,start+15)
            if not seen[payload] then unique = unique+1; seen[payload] = true end
            if mode == 'splice' then
                assert(bank:find(payload,1,true) and not localBank:find(payload,1,true))
            elseif mode == 'repeat' then
                assert(localBank:find(payload,1,true))
            elseif mode == 'reverse' then
                local restored = payload:reverse():gsub('.',function(c)
                    local byte = c:byte()
                    return string.char(byte%16*16+math.floor(byte/16))
                end)
                assert(localBank:find(restored,1,true))
            else
                assert(pixels:find(payload,1,true))
                local header = edited:byte(start)
                assert(header >= 3 and header <= 5)
            end
        end
        if mode == 'repeat' then assert(unique <= 20) end
    end
end

local function reject(data, mode, failedLoad)
    local previous, stamp, attempts = sound, state.undoStamp, loads
    source = data
    assert(handlers.spu_glitch({mode=mode or 'splice'}) == '409 Conflict')
    assert(state.undoStamp == stamp and sound == previous)
    assert(loads == attempts + (failedLoad and 1 or 0))
    source = original
end
for _, p in ipairs({
    {mode='unknown'}, {mode='splice',seed='0'}, {mode='texture',seed='4294967296'},
    {mode='reverse',strength='0'}, {mode='repeat',strength='101'}, {mode='reverse',strength='1.5'},
}) do
    local attempts = captures
    assert(handlers.spu_glitch(p) == '400 Bad Request' and captures == attempts)
end
reject(nil)
reject('')
reject(field(1,'no SPU'))
reject(field(6,field(1,ram)))
reject(field(6,'\10\128'))
reject(original:sub(1,-2))
reject(original..field(6,'duplicate'))
reject(save(ram:sub(2),ports))
reject(save(ram,ports:sub(2)))
reject(save(blank,ports))
reject(save(ram,replace(ports,6,u16(0)))) -- No voice refers to this bank.
reject(save(ram,replace(ports,0x1a2,u16(0x200)))) -- Entire bank in reverb area.
graphics = slice('short')
reject(original,'texture')
shortWrite = 1
reject(original)
shortWrite = 2
reject(original)
shortWrite, loadOK = nil, false
reject(original,'reverse',true)
print('SPU RAM presets, protected ranges, sample flags and undo snapshots passed')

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
local disc = 'SLUS_001.52'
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
    detectDiscSerial=function() return disc end,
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

-- Artificial samples, with no game assets. Use seven base-33 digits to
-- satisfy the fingerprint over the marker block and end block.
local movement = {
    {0x1010, 23, 0xbb525e09}, {0x1190, 30, 0x7ec09e91},
    {0x1380, 24, 0x78d0b7b8}, {0x1510, 34, 0x6fa1d359},
    {0x51b0, 34, 0x3656200a}, {0xb050, 127, 0xb8fd9f93},
}
local strikes = {
    {0xfb90, 123, 0x8673a41d}, {0x1010, 161, 0xfd1d5edf},
    {0x24e0, 124, 0xa379b155}, {0x13440, 74, 0x8eea333a},
    {0xdb60, 265, 0x4456888e}, {0xd310, 132, 0x7ef613da},
}
local function ending(signature,marker)
    local hash = marker
    for i=1,15 do hash = (hash*33)%4294967296 end
    hash = (hash*33+1)%4294967296
    for i=1,14 do hash = (hash*33)%4294967296 end
    local n, digits = (signature-hash)%4294967296, ''
    for i=1,7 do
        digits = string.char(n%33)..digits
        n = math.floor(n/33)
    end
    return '\0\1'..string.rep('\0',7)..digits
end
local function fixture(layout,marker)
    local audio = replace(blank, 0x9000, bank) -- Extra valid samples must survive.
    local editable = {}
    for i, entry in ipairs(layout) do
        local start, size, signature = unpack(entry)
        local bytes = string.rep('\0',17)..string.char(marker)..string.rep('\0',14)
        local donor = sample(i,false)
        for j=2,size-2 do
            local pos = (j%47)*16
            bytes = bytes..donor:sub(pos+1,pos+16)
            editable[start+j*16] = i
        end
        audio = replace(audio,start,bytes..ending(signature,marker))
    end
    return audio,editable,replace(ports,6,u16(layout[1][1]/8))
end
local home,editable,voice = fixture(movement,0)
local manor = save(home,voice)
local function press(mode,seed,strength,data)
    source = data or save(home,voice)
    local previous = state.undoStamp
    local p = {mode=mode, seed=seed, strength=strength, checkOnly='1'}
    local ready, message = handlers.spu_glitch(p)
    assert(ready == '200 OK' and state.undoStamp == previous, message)
    p.checkOnly = nil
    local status, body = handlers.spu_glitch(p)
    assert(status == '200 OK' and body:find('"samples":6,',1,true), body)
    assert(snapshots[previous+1].source == source)
    local offset = assert(save(home,voice):find(home,1,true))
    local prior = source:sub(offset,offset+#home-1)
    local edited = sound:sub(offset,offset+#home-1)
    assert(save(edited,voice) == sound and edited ~= prior)
    local count = 0
    for at=0,#home-16,16 do
        if edited:sub(at+1,at+16) ~= prior:sub(at+1,at+16) then
            assert(editable[at] and edited:byte(at+2) == 0)
            if mode == 'doa_exchange' then
                local block = edited:sub(at+1,at+16)
                local donor = assert(prior:find(block,1,true))-1
                assert(editable[donor] and (editable[donor] <= 3) ~= (editable[at] <= 3))
            elseif mode == 'doa_ring' then
                assert(edited:byte(at+1) == 1)
            else
                assert(edited:byte(at+1) >= 1 and edited:byte(at+1) <= 3)
            end
            count = count+1
        end
    end
    return sound,count
end
local first
for _, mode in ipairs({'tr1_scratch','tr1_chime'}) do
    disc = 'SCUS_944.23'
    reject(manor,mode)
    disc = 'SLUS_001.52'
    reject(original,mode)
    reject(save(home,replace(voice,0x1a2,u16(0xb080/8))),mode)
    reject(save(replace(home,0x1010,'\4'),voice),mode) -- wrong leading block
    reject(save(replace(home,0x13a1,'\2'),voice),mode) -- unexpected loop
    reject(save(replace(home,0x11a2,'\4'),voice),mode) -- wrong fingerprint
    reject(save(replace(home,0x53b1,'\1'),voice),mode) -- early end
    local full,max = press(mode,13,100)
    assert(max == 254 and full ~= first)
    first = full
    assert(full == press(mode,13,100))
    assert(full ~= press(mode,67654,100))
    local _,min = press(mode,4294967295,1)
    assert(min == 6)
    assert(full ~= press(mode,88,100,full)) -- re-roll with the same guards
end
home,editable,voice = fixture(strikes,4)
local fight = save(home,voice)
for _,mode in ipairs({'doa_exchange','doa_ring'}) do
    disc = 'SLUS_001.52'
    reject(fight,mode)
    disc = 'SLUS_006.06'
    reject(manor,mode)
    reject(save(replace(home,0x1021,'\0'),voice),mode) -- missing loop start
    reject(save(replace(home,0xdb72,'\5'),voice),mode) -- wrong fingerprint
    reject(save(replace(home,0xd351,'\1'),voice),mode) -- truncated strike
    reject(save(home,replace(voice,0x1a2,u16(0x13440/8))),mode)
    local full,max = press(mode,13,100)
    assert(max == 861 and full ~= first)
    first = full
    assert(full == press(mode,13,100))
    assert(full ~= press(mode,9817,100))
    local _,min = press(mode,4294967295,1)
    assert(min == 7)
    local _,typical = press(mode,9817,85)
    assert(typical == 729)
    assert(full ~= press(mode,9817,100,full))
end
source = original
graphics = slice('short')
reject(original,'texture')
shortWrite = 1
reject(original)
shortWrite = 2
reject(original)
shortWrite, loadOK = nil, false
reject(original,'reverse',true)
print('SPU RAM presets, protected ranges, sample flags and undo snapshots passed')

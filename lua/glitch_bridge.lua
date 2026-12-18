-- SCPH-ROT - 60 FPS PCSX-Redux Lua Bridge
-- Features:
--   - 60 FPS raw GPU frame streaming over persistent luv TCP (127.0.0.1:3334)
--   - Full-duplex 0.1ms Xbox/Gamepad PAD injection & 3D Scene camera control
--   - Standalone PS1 Video Synth controls and audio envelopes
--   - Multi-step Pre-Glitch Undo Stack (up to 6 in-memory savestates)
--   - Automatic Rolling Clean Rewind Ring Buffer (captures clean states every ~3s while playing)
--   - MIPS Exception / Soft-Freeze Health Telemetry (RAM activity + CPU PC monitoring)

local ffi = require('ffi')
local bit = require('bit')

local RAM_SIZE = 2 * 1024 * 1024
local CTRL_OFFSET = 0x1E0000
local SCENE3D_MAGIC = 0x33445850
local SYNTH_MAGIC = 0x53594E34
local STREAM_PORT = 3334
-- Some Redux builds sandbox Lua's OS library. Keep the default when
-- getenv is unavailable or the launcher supplied an invalid port.
pcall(function()
    local port = tonumber(os.getenv('STREAM_PORT'))
    if port and port >= 1 and port <= 65535 and port == math.floor(port) then STREAM_PORT = port end
end)
local MAX_UNDO = 6
local MAX_REWIND = 5

if _G.PSXGlitchBridge then
    pcall(function()
        if _G.PSXGlitchBridge.gt2 then _G.PSXGlitchBridge.gt2.clear(true) end
        if _G.PSXGlitchBridge.vsyncListener then _G.PSXGlitchBridge.vsyncListener:remove() end
        if _G.PSXGlitchBridge.circuit and _G.PSXGlitchBridge.circuit.dmaBp then
            _G.PSXGlitchBridge.circuit.dmaBp:remove()
        end
        if _G.PSXGlitchBridge.stream and _G.PSXGlitchBridge.stream.sock then
            _G.PSXGlitchBridge.stream.sock:close()
        end
    end)
end

local state = {
    version = '5.1.0',
    frameCount = 0,
    streamedFrames = 0,
    totalBlasts = 0,
    lastBlastBytes = 0,
    anchors = {},          -- slot 0..3 -> { saveState = Slice, ramCopy = uint8_t[2MB], savedAtFrame = N }
    activeAnchor = 0,
    undoStamp = 0,
    undoStack = {},        -- LIFO stack of { saveState = Slice, savedAtFrame = N } captured right BEFORE each blast
    rewindRing = {},       -- Rolling clean states captured automatically every ~180 frames while playing healthy
    lastRewindFrame = 0,
    frozen = {},
    frozenCount = 0,
    tr1Cache = {
        key = '',
        roomsPtr = 0,
        roomCount = 0,
        meshesPtr = 0,
        meshCount = 0,
        rooms = {},        -- [r] = { dataOff, numVerts, origVerts, baseVerts, origAmbient }
        meshes = {},       -- [m] = { meshOff, numVerts, origVerts, baseVerts }
    },
    tr1Live = {
        enabled = false,
        modes = {},        -- [modeName] = { strength, speed, tick } -> multiple TR1 loops STACK simultaneously!
    },
    tr1Sliders = {
        active = false,
        dirty = false,
        wasRoomActive = false,
        wasMeshActive = false,
        phase = 0,
        wallMelt = 0,      -- 0..100
        worldWave = 0,     -- 0..100
        lightBias = 0,     -- -100..100 (Dark <-> Bright)
        laraWarp = 0,      -- 0..100
        headScale = 100,   -- 40..320 (%)
        propWarp = 0,      -- 0..100
        lightPulse = 0,    -- 0 or 1
    },
    doaCache = {
        key = '',
        p1Banks = {},      -- [i] = { off, numVerts, origVerts, baseVerts, role }
        p2Banks = {},
        p1VertTotal = 0,
        p2VertTotal = 0,
        skelPtr = 0,
        skelBones = {},    -- [i] = { off, ox, oy, oz, bx, by, bz }
    },
    doaLive = {
        enabled = false,
        modes = {},        -- [modeName] = { strength, speed, tick } -> stackable DOA 3D loops!
    },
    doaSliders = {
        active = false,
        dirty = false,
        wasGeomActive = false,
        phase = 0,
        gpuPhase = 0,
        p1Warp = 0,        -- 0..100
        p2Warp = 0,        -- 0..100
        skelStretch = 0,   -- 0..100
        bodyScale = 100,   -- 40..240 (%)
        limbScale = 100,   -- 50..300 (%)
        lightBias = 0,     -- -100..100 (Noir Dark <-> Neon Bright)
        arenaWave = 0,     -- 0 or 1 (GPU stage floor & sky ripple)
        neonLights = 0,    -- 0 or 1 (GPU Gouraud rainbow lights)
    },
    germsCache = {
        key = '',
        archBanks = {},    -- [i] = { off, numVerts, origVerts, baseVerts, tmdAddr }
        propBanks = {},    -- [i] = { off, numVerts, origVerts, baseVerts, tmdAddr }
        skyBanks = {},     -- [i] = { off, numVerts, origVerts, baseVerts, tmdAddr }
        archVertTotal = 0,
        propVertTotal = 0,
        skyVertTotal = 0,
        lastScanFrame = -999,
    },
    germsLive = {
        enabled = false,
        modes = {},        -- [modeName] = { strength, speed, tick } -> stackable Germs 3D loops!
    },
    germsSliders = {
        active = false,
        dirty = false,
        wasGeomActive = false,
        wasFovActive = false,
        origH = 228,
        phase = 0,
        gpuPhase = 0,
        archMelt = 0,      -- 0..100 (static multi-harmonic brutalist building/room bend)
        cityWave = 0,      -- 0..100 (60 FPS breathing concrete wave across town & rooms)
        propWarp = 0,      -- 0..100 (60 FPS warp on cars, NPCs, floating arrows & CRT office gear)
        skyWarp = 0,       -- 0..100 (3D Sky Dome vertex fold + surreal horizon sky tint!)
        lightBias = 0,     -- -100..100 (Midnight Pitch Black <-> Fever Whiteout)
        fovShift = 0,      -- -80..80 (PS1 GTE hardware CP2C.n.h Fisheye <-> Telephoto Tunnel!)
        acidFog = 0,       -- 0 or 1 (GPU iridescent Gouraud fog & buildings, crisp HUD)
        giantProps = 0,    -- 0 or 1 (2.2x giant cars, NPCs, boss & props!)
    },
    circuit = {
        nextId = 1,
        gpuBends = {},     -- Stack of real-time PS1 GPU Ordering Table shaders (0% crash, ANY PS1 game!)
        waves = {},        -- Stack of Living LFO Memory Waves (GTE Matrices, Hot Motion, Vertices, Scratchpad, Wild RAM)
        cables = {},       -- Stack of Hardware Patchbay Cables (SPU / External FFT / Joypad / Motion -> GPU / VRAM / RAM / SPU)
        vramFx = {},       -- Stack of real PS1 VRAM Signal Bends (synced with server.js postVramRect)
        spuBends = {},     -- Stack of real PS1 SPU Sound-Chip Circuit Bends (MIPS SPU Commander + ADPCM Synesthesia!)
        spuHook = {
            installed = false,
            hookAddr = 0,
            origIns = 0,
            heartbeat = 0,
            pendingUninstall = 0,
            synSound = nil,
            lastSynFrame = -999,
        },
        hwMods = {
            cdScratchRate = 0,
            ditherMode = 1,
            bnwMdec = false,
            spuInterp = 2,
            spuSpeed = 100, -- percent (25..250 -> 0.25..2.5)
            spuMono = false,
        },
        telemetry = {
            spuEnergy = 0,       -- 0.0..1.0 live PS1 SPU audio envelope (from SPUKeyOn HWEvents)
            padEnergy = 0,       -- 0.0..1.0 live controller / joypad activity
            motionEnergy = 0,    -- 0.0..1.0 live RAM motion intensity
            extBass = 0,         -- 0.0..1.0 external Music/Mic/Synth Bass FFT
            extMid = 0,          -- 0.0..1.0 external Mid FFT
            extHigh = 0,         -- 0.0..1.0 external Treble FFT
            extBeat = 0,         -- 0.0..1.0 external Beat kick transient
            extAudioAt = -999,
            spuTriggers = 0,
            spuCmdTicks = 0,
            otHeads = {},        -- Auto-discovered live DMA2 Ordering Table head addresses
            dma2KickPc = 0,
            dmaHookHits = 0,
            lastPolysBent = 0,
            lastPolysBentFrame = 0,
            zRevLastSig = {},
            lastNoClearDrops = 0,
            vramTicks = 0,
            lastVramErr = '',
            dispW = 320,
            dispH = 240,
            fb2Y = 240,
            clutBox = { x = 384, y = 0, w = 64, h = 256 },
            texBox = { x = 448, y = 0, w = 576, h = 256 },
        },
        radar = {
            gteMatrices = {},    -- Discovered PS1 GTE 3x3 rotation matrix offsets
            hotMotion = {},      -- Discovered live changing RAM offsets (2-frame diff)
            vertexClusters = {}, -- Discovered PS1 SVECTOR 3D vertex offsets
            drawEnvs = {},       -- Discovered Sony PsyQ DRAWENV hardware clear/offset/texwin blocks!
            lastScanFrame = 0,
        },
        dmaBp = nil,
        hwEventsArmed = false,
        vramBuf = ffi.new('uint8_t[1048576]'),
        vramGhost = ffi.new('uint8_t[1048576]'),
        vramGhostReady = false,
        ramPrev = ffi.new('uint8_t[2097152]'),
        ramPrevReady = false,
        lastMotionSample = ffi.new('uint8_t[8192]'),
        lastMotionSampleReady = false,
    },
    health = {
        badPcFrames = 0,
        lastRamHash = 0,
        staticRamFrames = 0,
        lastBlastFrame = -9999,
    },
    live = {
        enabled = false,
        everyN = 4,
        startAddr = 0x080000,
        endAddr = 0x1FFFFF,
        intensity = 16,
        mode = 'add',
        step = 12,
        align = 2,
        skipZero = true,
        strobeFrames = 0,
        strobeCounter = 0,
    },
    stream = {
        sock = nil,
        connected = false,
        connecting = false,
        busy = false,
        lastRetryFrame = -999,
        rxBuf = '',
    },
    seed = 0x1337BEEF,
    lastPadMask = 0,
    lastPadMask2 = 0,
    vsyncListener = nil,
}

_G.PSXGlitchBridge = state

local function nextRand()
    local x = state.seed
    x = bit.bxor(x, bit.lshift(x, 13))
    x = bit.bxor(x, bit.rshift(x, 17))
    x = bit.bxor(x, bit.lshift(x, 5))
    if x == 0 then x = 0xCAFEBABE end
    state.seed = x
    if x < 0 then x = x + 4294967296 end
    return x
end

local function randInt(lo, hi)
    if hi <= lo then return lo end
    return lo + (nextRand() % (hi - lo + 1))
end

local function clamp(v, lo, hi)
    if v < lo then return lo end
    if v > hi then return hi end
    return v
end

local function u16le(n)
    n = bit.band(math.floor(n or 0), 0xFFFF)
    return string.char(bit.band(n, 0xFF), bit.band(bit.rshift(n, 8), 0xFF))
end

local function u32le(n)
    n = math.floor(n or 0)
    return string.char(
        bit.band(n, 0xFF),
        bit.band(bit.rshift(n, 8), 0xFF),
        bit.band(bit.rshift(n, 16), 0xFF),
        bit.band(bit.rshift(n, 24), 0xFF)
    )
end

local function urlDecode(s)
    if not s then return '' end
    s = s:gsub('+', ' ')
    s = s:gsub('%%(%x%x)', function(h) return string.char(tonumber(h, 16)) end)
    return s
end

local function parseParams(req)
    local params = {}
    local function parseStr(str)
        if not str or str == '' then return end
        for pair in str:gmatch('[^&]+') do
            local k, v = pair:match('^([^=]+)=?(.*)$')
            if k then params[urlDecode(k)] = urlDecode(v or '') end
        end
    end
    if req and req.urlData and req.urlData.query then parseStr(req.urlData.query) end
    if req and req.body and #req.body > 0 and #req.body < 4096 then parseStr(req.body) end
    return params
end

local function parseNum(val, fallback)
    if val == nil or val == '' then return fallback end
    local s = tostring(val)
    if s:match('^0[xX][%da-fA-F]+$') then return tonumber(s:sub(3), 16) or fallback end
    return tonumber(s) or fallback
end

local function parseBool(val, fallback)
    if val == nil or val == '' then return fallback end
    local s = tostring(val):lower()
    if s == '1' or s == 'true' or s == 'yes' or s == 'on' then return true end
    if s == '0' or s == 'false' or s == 'no' or s == 'off' then return false end
    return fallback
end

local function jsonEscape(s)
    s = tostring(s or ''):gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('\n', '\\n'):gsub('\r', '\\r')
    s = s:gsub('%c', function(c) return string.format('\\u%04x', c:byte()) end)
    return '"' .. s .. '"'
end

local function jsonResponse(body, status)
    status = status or '200 OK'
    return 'HTTP/1.1 ' .. status .. '\r\n'
        .. 'Content-Type: application/json\r\n'
        .. 'Access-Control-Allow-Origin: *\r\n'
        .. 'Cache-Control: no-store\r\n'
        .. 'Content-Length: ' .. tostring(#body) .. '\r\n\r\n'
        .. body
end

local function safeInvalidateCache()
    pcall(function() if PCSX.invalidateCache then PCSX.invalidateCache() end end)
end

local function safeResume()
    pcall(function() if PCSX.resumeEmulator then PCSX.resumeEmulator() end end)
end

local function getMem() return PCSX.getMemPtr() end

local function getRawPC()
    local ok, pc = pcall(function()
        local regs = PCSX.getRegisters()
        return regs ~= nil and tonumber(regs.rawPC) or 0
    end)
    return ok and (pc or 0) or 0
end

local function computeQuickRamHash()
    local u32 = ffi.cast('uint32_t*', getMem())
    local h1, h2 = 0x811c9dc5, 0x9e3779b9
    -- Hash 100% of user PS1 RAM (0x008000..0x1FFFFC) in native LuaJIT speed (~0.2ms, zero blind spots!)
    for i = 0x2000, 0x7FFFE, 2 do
        h1 = bit.bxor(h1, u32[i])
        h2 = bit.bxor(h2 + u32[i + 1], bit.rshift(h1, 7))
    end
    return bit.bxor(h1, h2)
end

local function isPcTrapped(pc)
    if pc == 0 then return true end
    -- General exception handler / BIOS panic loop vectors
    if pc == 0x80000080 or pc == 0xBFC00180 or pc == 0xA0000080 then return true end
    -- Wild non-PS1 address
    if pc < 0x80000000 and pc > 0x00200000 then return true end
    return false
end

-- The two PS-X executables own the same RAM address in separate sessions.
-- Check the current signature on every command, including after state loads.
local function controlBlock(signature)
    local ctrl = ffi.cast('int32_t*', getMem() + CTRL_OFFSET)
    if ctrl[0] == signature then return ctrl end
end

local function resetSceneGeometry()
    local ctrl = controlBlock(SCENE3D_MAGIC)
    if not ctrl then return false end
    ctrl[10] = 1
    return true
end

-- SynthControl wire order skips audio envelopes and their tick (words 8–12).
local synthFields = {
    { 'mode', 1, 1, 11 }, { 'speed', 2, 0, 100 }, { 'warp', 3, 0, 100 }, { 'symmetry', 4, 3, 16 },
    { 'hue', 5, 0, 255 }, { 'trails', 6, 0, 100 }, { 'response', 7, 0, 100 },
    { 'tear', 13, 0, 100 }, { 'drop', 14, 0, 100 }, { 'crush', 15, 0, 100 },
    { 'slip', 16, 0, 100 }, { 'splice', 17, 0, 100 }, { 'echo', 18, 0, 100 },
}
for i = 1, 8 do synthFields[#synthFields + 1] = { 'route' .. i, 18 + i } end
for _, field in ipairs({
    { 'layer', 27, 0, 11, 0 },
    { 'blend', 28, 0, 3, 0 },
    { 'opacity', 29, 0, 100, 65 },
    { 'layerSpeed', 30, 0, 100, 40 },
    { 'layerHue', 31, 0, 255, 110 },
    { 'zoom', 32, 0, 100, 50 },
    { 'rotate', 33, 0, 100, 50 },
    { 'decay', 34, 0, 100, 0 },
    { 'shift', 35, 0, 100, 0 },
    { 'displace', 36, 0, 100, 0 },
    { 'material', 37, 0, 100, 0 },
    { 'lfo1', 38, 1, 100, 23 },
    { 'lfo2', 39, 1, 100, 41 },
    { 'attack', 40, 1, 100, 10 },
    { 'release', 41, 1, 100, 55 },
    { 'layerWarp', 42, 0, 100, 65 },
}) do synthFields[#synthFields + 1] = field end

local function validSynthValue(field, v)
    if field[3] then return v >= field[3] and v <= field[4] end
    if v == 0 then return true end
    local source, target = math.floor(v / 100000), math.floor(v / 1000) % 100
    return source >= 1 and source <= 9 and target >= 1 and target <= 21 and v % 1000 <= 200
end

local function synthJson(ctrl, legacyCount)
    if not ctrl then return nil end
    local fields = {}
    for i, field in ipairs(synthFields) do
        if legacyCount and i > legacyCount then break end
        local v = tonumber(ctrl[field[2]])
        if not validSynthValue(field, v) then return nil end
        fields[i] = string.format('"%s":%d', field[1], v)
    end
    return '{' .. table.concat(fields, ',') .. '}'
end

local function writeSynth(ctrl, values, count)
    count = count or #values
    if count ~= 7 and count ~= 21 and count ~= #synthFields then return false end
    for i, field in ipairs(synthFields) do
        local v = i > count and tostring(field[5] or 0) or values[i]
        if not v or #v > 6 or not v:match('^%d+$') then return false end
        v = tonumber(v)
        if not validSynthValue(field, v) then return false end
        values[i] = v
    end
    -- Validate the entire packet before writing anything, and publish mode last.
    for i = #synthFields, 1, -1 do ctrl[synthFields[i][2]] = values[i] end
    return true
end

local function clearSynthEffects(ctrl)
    for word = 13, 26 do ctrl[word] = 0 end
end

local function scene3dJson(ctrl)
    if not ctrl then return '{"active":false}' end
    -- Old combined saves place SYN1 or SYN2 after 13 camera/mesh words.
    -- Report the picture for migration, never use this address for writes.
    local old = ctrl + 13
    local basic = old[0] == 0x53594E31
    local legacyInfo = ''
    if (basic and old[1] <= 4) or old[0] == 0x53594E32 then
        local legacy = synthJson(old, basic and 7 or 21)
        if legacy then legacyInfo = ',"legacySynth":' .. legacy end
    end
    return string.format(
        '{"active":true,"camX":%d,"camY":%d,"camZ":%d,"camYaw":%d,"camPitch":%d,"autoOrbit":%d,"vertJitter":%d,"uvWarp":%d,"colorTint":%d,"meshAddr":%d,"meshBytes":%d%s}',
        ctrl[1], ctrl[2], ctrl[3], ctrl[4], ctrl[5], ctrl[6], ctrl[7], ctrl[8], ctrl[9],
        ctrl[11], ctrl[12], legacyInfo
    )
end

local function saveAnchor(slot)
    slot = clamp(math.floor(slot or 0), 0, 3)
    local mem = getMem()
    local ramCopy = ffi.new('uint8_t[?]', RAM_SIZE)
    ffi.copy(ramCopy, mem, RAM_SIZE)
    state.anchors[slot] = {
        saveState = PCSX.createSaveState(),
        ramCopy = ramCopy,
        savedAtFrame = state.frameCount,
    }
    state.activeAnchor = slot
    return true
end

local function captureUndoSnapshot()
    -- Only push healthy snapshots onto the Undo stack!
    if state.health.badPcFrames > 4 then return false end
    local ok, slice = state.gt2.snapshot()
    if not ok or not slice then return false end
    local tr, doa = state.tr1Cache, state.doaCache
    return { saveState = slice, savedAtFrame = state.frameCount,
        restoreRolls = (tr and tr.saveRolls and tr.saveRolls(tr))
            or (state.saveDoaRolls and state.saveDoaRolls(doa))
            or (state.saveGermsRolls and state.saveGermsRolls()) }
end

local function commitUndoSnapshot(entry)
    if not entry then return false end
    state.undoStamp = state.undoStamp + 1
    entry.stamp = state.undoStamp
    table.insert(state.undoStack, entry)
    while #state.undoStack > MAX_UNDO do
        table.remove(state.undoStack, 1)
    end
    return true
end

local function pushUndoSnapshot()
    return commitUndoSnapshot(captureUndoSnapshot())
end

local function popUndoSnapshot()
    state.live.enabled = false
    state.tr1Live.enabled = false
    state.tr1Live.modes = {}
    if resetTr1SlidersState then resetTr1SlidersState() end
    state.doaLive.enabled = false
    state.doaLive.modes = {}
    if resetDoaSlidersState then resetDoaSlidersState() end
    state.doaCache.key = ''
    state.germsLive.enabled = false
    state.germsLive.modes = {}
    if resetGermsSlidersState then resetGermsSlidersState() end
    state.germsCache.key,state.germsCache.pending = '',nil
    if clearAllCircuitModules then clearAllCircuitModules(false) end
    state.frozen = {}
    state.frozenCount = 0
    local entry = table.remove(state.undoStack)
    if not entry then
        -- Fallback to newest rolling rewind snapshot if undo stack is empty
        entry = table.remove(state.rewindRing)
    end
    if not entry or not entry.saveState then
        -- Final fallback to Anchor 0
        local anchor = state.anchors[state.activeAnchor] or state.anchors[0]
        if not anchor or not anchor.saveState then
            return false, 'No undo or checkpoint state available'
        end
        entry = anchor
    end
    local ok, err = pcall(function() return PCSX.loadSaveState(entry.saveState) end)
    if not ok then return false, tostring(err) end
    if entry.restoreRolls then entry.restoreRolls() end
    state.health.badPcFrames = 0
    state.health.staticRamFrames = 0
    state.health.lastBlastFrame = -9999
    safeInvalidateCache()
    safeResume()
    return true, entry.savedAtFrame, entry.stamp or 0
end

local function loadRewindSnapshot()
    state.live.enabled = false
    state.tr1Live.enabled = false
    state.tr1Live.modes = {}
    if resetTr1SlidersState then resetTr1SlidersState() end
    state.doaLive.enabled = false
    state.doaLive.modes = {}
    if resetDoaSlidersState then resetDoaSlidersState() end
    state.doaCache.key = ''
    state.germsLive.enabled = false
    state.germsLive.modes = {}
    if resetGermsSlidersState then resetGermsSlidersState() end
    state.germsCache.key,state.germsCache.pending = '',nil
    if clearAllCircuitModules then clearAllCircuitModules(false) end
    state.frozen = {}
    state.frozenCount = 0
    -- Prefer the second-newest rewind state if available (in case newest was right as freeze started)
    local entry = nil
    if #state.rewindRing >= 2 then
        table.remove(state.rewindRing) -- drop potentially stale newest
        entry = table.remove(state.rewindRing)
    elseif #state.rewindRing == 1 then
        entry = table.remove(state.rewindRing)
    end
    if not entry then
        return popUndoSnapshot()
    end
    local ok, err = pcall(function() return PCSX.loadSaveState(entry.saveState) end)
    if not ok then return false, tostring(err) end
    state.health.badPcFrames = 0
    state.health.staticRamFrames = 0
    state.health.lastBlastFrame = -9999
    safeInvalidateCache()
    safeResume()
    return true, entry.savedAtFrame
end

local function restoreAnchorRamSlice(slot, startAddr, endAddr)
    local anchor = state.anchors[slot]
    if not anchor or not anchor.ramCopy then return false end
    startAddr = clamp(math.floor(startAddr or 0), 0, RAM_SIZE - 1)
    endAddr = clamp(math.floor(endAddr or (RAM_SIZE - 1)), startAddr, RAM_SIZE - 1)
    ffi.copy(getMem() + startAddr, anchor.ramCopy + startAddr, endAddr - startAddr + 1)
    safeInvalidateCache()
    return true
end

local function loadAnchor(slot, keepFreeze)
    slot = clamp(math.floor(slot or state.activeAnchor), 0, 3)
    local anchor = state.anchors[slot]
    if not anchor or not anchor.saveState then
        return false, 'Anchor slot ' .. tostring(slot) .. ' is empty'
    end
    state.live.enabled = false
    state.tr1Live.enabled = false
    state.tr1Live.modes = {}
    if resetTr1SlidersState then resetTr1SlidersState() end
    state.doaLive.enabled = false
    state.doaLive.modes = {}
    if resetDoaSlidersState then resetDoaSlidersState() end
    state.doaCache.key = ''
    state.germsLive.enabled = false
    state.germsLive.modes = {}
    if resetGermsSlidersState then resetGermsSlidersState() end
    state.germsCache.key,state.germsCache.pending = '',nil
    if clearAllCircuitModules then clearAllCircuitModules(false) end
    if not keepFreeze then
        state.frozen = {}
        state.frozenCount = 0
    end
    local ok, res = pcall(function() return PCSX.loadSaveState(anchor.saveState) end)
    if not ok then return false, tostring(res) end
    state.activeAnchor = slot
    state.health.badPcFrames = 0
    state.health.staticRamFrames = 0
    state.health.lastBlastFrame = -9999
    safeInvalidateCache()
    safeResume()
    return true
end

local function clearFreeze(restoreOriginals)
    local mem = getMem()
    if restoreOriginals then
        for addr, entry in pairs(state.frozen) do
            if addr >= 0 and addr < RAM_SIZE then mem[addr] = entry.original end
        end
        safeInvalidateCache()
    end
    state.frozen = {}
    state.frozenCount = 0
end

local function pickAddress(mem, startAddr, endAddr, align, skipZero)
    local span = endAddr - startAddr
    if span <= 0 then return startAddr end
    local maxAttempts = skipZero and 16 or 1
    local chosen = startAddr
    for _ = 1, maxAttempts do
        local offset = randInt(0, span)
        if align > 1 then offset = offset - (offset % align) end
        local addr = startAddr + offset
        if addr >= RAM_SIZE then addr = RAM_SIZE - 1 end
        chosen = addr
        if not skipZero or mem[addr] ~= 0 then return addr end
    end
    return chosen
end

local function applyRamBlast(opts)
    local mem = getMem()
    local startAddr = clamp(math.floor(opts.startAddr or 0x080000), 0, RAM_SIZE - 4)
    local endAddr = clamp(math.floor(opts.endAddr or (RAM_SIZE - 1)), startAddr + 1, RAM_SIZE - 1)
    local intensity = clamp(math.floor(opts.intensity or 16), 1, 50000)
    local mode = opts.mode or 'add'
    local step = clamp(math.floor(opts.step or 12), 1, 255)
    local align = opts.align or 2
    if align ~= 1 and align ~= 2 and align ~= 4 then align = 1 end
    local skipZero = opts.skipZero ~= false
    local freezeAfter = (mode == 'freeze_blast') or (opts.freeze == true)

    -- Automatically capture a Pre-Glitch Undo state right before manual blasts!
    if opts.saveUndo then
        pushUndoSnapshot()
    end

    if opts.restoreFirst and state.anchors[state.activeAnchor] then
        restoreAnchorRamSlice(state.activeAnchor, startAddr, endAddr)
    end

    local mutated = 0
    if mode == 'chunk_copy' then
        local chunks = clamp(math.floor(math.max(1, intensity / 16)), 1, 64)
        local chunkLen = clamp(step * 4, 8, 2048)
        for _ = 1, chunks do
            local src = pickAddress(mem, startAddr, math.max(startAddr, endAddr - chunkLen), align, skipZero)
            local dst = pickAddress(mem, startAddr, math.max(startAddr, endAddr - chunkLen), align, skipZero)
            if src + chunkLen < RAM_SIZE and dst + chunkLen < RAM_SIZE then
                ffi.copy(mem + dst, mem + src, chunkLen)
                mutated = mutated + chunkLen
            end
        end
    else
        for _ = 1, intensity do
            local addr = pickAddress(mem, startAddr, endAddr, align, skipZero)
            local oldVal = mem[addr]
            local newVal = oldVal
            if mode == 'random' then
                newVal = randInt(0, 255)
            elseif mode == 'add' or mode == 'freeze_blast' then
                local delta = randInt(-step, step)
                if delta == 0 then delta = 1 end
                newVal = bit.band(oldVal + delta, 0xFF)
            elseif mode == 'bitflip' then
                newVal = bit.bxor(oldVal, bit.lshift(1, randInt(0, 7)))
            elseif mode == 'zero' then
                newVal = 0
            elseif mode == 'xor' then
                local mask = bit.band(step, 0xFF)
                if mask == 0 then mask = 0xAA end
                newVal = bit.bxor(oldVal, mask)
            elseif mode == 'swap' then
                local other = clamp(addr + randInt(-step * 4, step * 4), startAddr, endAddr)
                local otherVal = mem[other]
                mem[addr] = otherVal
                mem[other] = oldVal
                newVal = otherVal
                mutated = mutated + 1
            end
            if mode ~= 'swap' then mem[addr] = newVal end
            mutated = mutated + 1
            if freezeAfter then
                if not state.frozen[addr] then
                    state.frozen[addr] = { original = oldVal, value = newVal }
                    state.frozenCount = state.frozenCount + 1
                else
                    state.frozen[addr].value = newVal
                end
            end
        end
    end

    state.totalBlasts = state.totalBlasts + 1
    state.lastBlastBytes = mutated
    state.health.lastBlastFrame = state.frameCount
    state.health.staticRamFrames = 0
    state.health.lastRamHash = computeQuickRamHash()
    safeInvalidateCache()
    return mutated
end

-- =========================================================================
-- 60 FPS FULL-DUPLEX LUV TCP VIDEO STREAMER + CONTROLLER/CAMERA CHANNEL
-- =========================================================================
local function closeStream()
    local st = state.stream
    st.connected = false
    st.connecting = false
    st.busy = false
    st.rxBuf = ''
    if st.sock then
        pcall(function() st.sock:read_stop() end)
        pcall(function() st.sock:close() end)
        st.sock = nil
    end
end

local function applyPadMask(mask, port)
    mask = bit.band(math.floor(mask or 0), 0xFFFF)
    port = (port == 2) and 2 or 1
    local prev = (port == 2) and (state.lastPadMask2 or 0) or state.lastPadMask
    if mask == prev then return end
    local ok, pad = pcall(function() return PCSX.SIO0.slots[port].pads[1] end)
    if not ok or not pad then return end
    local diff = bit.bxor(mask, prev)
    for b = 0, 15 do
        local bitVal = bit.lshift(1, b)
        if bit.band(diff, bitVal) ~= 0 then
            if bit.band(mask, bitVal) ~= 0 then pad.setOverride(b)
            else pad.clearOverride(b) end
        end
    end
    if port == 2 then state.lastPadMask2 = mask else state.lastPadMask = mask end
end

local function handleControlLine(line)
    local cmd = line:match('^(%S+)')
    if cmd == 'PAD' then
        local m = tonumber(line:match('^PAD%s+(%d+)'))
        if m ~= nil then applyPadMask(m) end
    elseif cmd == 'CAM' then
        local vals = {}
        for tok in line:gmatch('%S+') do table.insert(vals, tok) end
        if #vals >= 11 then
            local ctrl = controlBlock(SCENE3D_MAGIC)
            if ctrl then
                for i = 1, 10 do
                    local n = tonumber(vals[i + 1])
                    if n ~= nil then ctrl[i] = math.floor(n) end
                end
            end
        end
    elseif cmd == 'RESET_GEOM' then
        resetSceneGeometry()
    elseif cmd == 'SYN' then
        local ctrl = controlBlock(SYNTH_MAGIC)
        if ctrl then
            local values = {}
            for token in line:sub(4):gmatch('%S+') do values[#values + 1] = token end
            writeSynth(ctrl, values)
        end
    elseif cmd == 'AUD' then
        -- 0.1ms External Audio 3-Band FFT + Beat Transient stream from Browser WebAudio!
        local b, m, h, bt = line:match('^AUD%s+([%d%.]+)%s+([%d%.]+)%s+([%d%.]+)%s+([%d%.]+)')
        if b and state.circuit and state.circuit.telemetry then
            local tel = state.circuit.telemetry
            tel.extBass = clamp(tonumber(b) or 0, 0, 1)
            tel.extMid  = clamp(tonumber(m) or 0, 0, 1)
            tel.extHigh = clamp(tonumber(h) or 0, 0, 1)
            tel.extBeat = clamp(tonumber(bt) or 0, 0, 1)
            tel.extAudioAt = state.frameCount
            local ctrl = controlBlock(SYNTH_MAGIC)
            if ctrl then
                ctrl[8]  = math.floor(tel.extBass * 255 + 0.5)
                ctrl[9]  = math.floor(tel.extMid * 255 + 0.5)
                ctrl[10] = math.floor(tel.extHigh * 255 + 0.5)
                ctrl[11] = math.floor(tel.extBeat * 255 + 0.5)
                ctrl[12] = bit.band(ctrl[12] + 1, 0x7FFFFFFF)
            end
        end
    elseif cmd == 'TR1' then
        -- 0.1ms Real-Time Tomb Raider 1 3D Engine Sliders (mirroring 3D Test Scene CAM pipe!)
        local vals = {}
        for tok in line:gmatch('%S+') do table.insert(vals, tok) end
        if #vals >= 8 and setTr1Sliders then
            setTr1Sliders(
                tonumber(vals[2]), tonumber(vals[3]), tonumber(vals[4]),
                tonumber(vals[5]), tonumber(vals[6]), tonumber(vals[7]), tonumber(vals[8])
            )
        end
    elseif cmd == 'MOD' then
        -- 0.1ms Active Signal Rack direct slider updates (no +/- clicking!)
        local idS, strS, spdS, spreadS = line:match('^MOD%s+(%d+)%s+([%-]?%d+)%s+([%-]?%d+)%s*(%d*)')
        local id = tonumber(idS)
        local strV = tonumber(strS)
        local spdV = tonumber(spdS)
        if id and state.circuit then
            local c = state.circuit
            local lists = { c.gpuBends, c.waves, c.cables, c.vramFx, c.spuBends }
            for _, list in ipairs(lists) do
                for _, m in ipairs(list) do
                    if m.id == id then
                        if m.kind == 'gpu' and tonumber(spreadS) then
                            m.spread = clamp(tonumber(spreadS), 5, 100)
                        end
                        if strV and strV >= 0 then
                            if m.kind == 'wave' then m.depth = clamp(math.floor(strV), 5, 100)
                            elseif m.kind == 'cable' then m.gain = clamp(math.floor(strV), 5, 100)
                            else m.strength = clamp(math.floor(strV), 5, 100) end
                        end
                        if spdV and spdV >= 0 then
                            if m.kind == 'wave' then m.speed = clamp(math.floor(spdV), 1, 100)
                            elseif m.kind ~= 'cable' then m.speed = clamp(math.floor(spdV), 0, 100) end
                        end
                        break
                    end
                end
            end
        end
    elseif cmd == 'TR1M' then
        local modeName, strS = line:match('^TR1M%s+(%S+)%s+(%d+)')
        if modeName and state.tr1Live.modes[modeName] then
            state.tr1Live.modes[modeName].strength = clamp(math.floor(tonumber(strS) or 55), 5, 100)
        end
    elseif cmd == 'DOA' then
        -- 0.1ms Real-Time Dead or Alive 3D Engine Sliders!
        local vals = {}
        for tok in line:gmatch('%S+') do table.insert(vals, tok) end
        if #vals >= 9 and setDoaSliders then
            setDoaSliders(
                tonumber(vals[2]), tonumber(vals[3]), tonumber(vals[4]),
                tonumber(vals[5]), tonumber(vals[6]), tonumber(vals[7]),
                tonumber(vals[8]), tonumber(vals[9])
            )
        end
    elseif cmd == 'DOAM' then
        local modeName, strS = line:match('^DOAM%s+(%S+)%s+(%d+)')
        if modeName and state.doaLive.modes[modeName] then
            state.doaLive.modes[modeName].strength = clamp(math.floor(tonumber(strS) or 60), 5, 100)
        end
    elseif cmd == 'GERMS' then
        -- 0.1ms Real-Time Germs 3D Town, Sky Dome & GTE FOV Sliders!
        local vals = {}
        for tok in line:gmatch('%S+') do table.insert(vals, tok) end
        if #vals >= 9 and setGermsSliders then
            setGermsSliders(
                tonumber(vals[2]), tonumber(vals[3]), tonumber(vals[4]),
                tonumber(vals[5]), tonumber(vals[6]), tonumber(vals[7]),
                tonumber(vals[8]), tonumber(vals[9])
            )
        end
    elseif cmd == 'GERMM' then
        local modeName, strS = line:match('^GERMM%s+(%S+)%s+(%d+)')
        if modeName and state.germsLive.modes[modeName] then
            state.germsLive.modes[modeName].strength = clamp(math.floor(tonumber(strS) or 60), 5, 100)
        end
    end
end

local function ensureStreamConnected()
    if type(luv) ~= 'table' or not luv.new_tcp then return end
    local st = state.stream
    if st.connected or st.connecting then return end
    if (state.frameCount - st.lastRetryFrame) < 35 then return end

    st.lastRetryFrame = state.frameCount
    st.connecting = true
    local sock = luv.new_tcp()
    st.sock = sock

    sock:connect('127.0.0.1', STREAM_PORT, function(err)
        st.connecting = false
        if err then closeStream(); return end
        st.connected = true
        st.busy = false
        pcall(function() sock:nodelay(true) end)
        sock:read_start(function(rerr, chunk)
            if rerr or not chunk then closeStream(); return end
            st.rxBuf = st.rxBuf .. chunk
            while true do
                local nl = st.rxBuf:find('\n', 1, true)
                if not nl then break end
                local line = st.rxBuf:sub(1, nl - 1)
                st.rxBuf = st.rxBuf:sub(nl + 1)
                pcall(handleControlLine, line)
            end
        end)
    end)
end

local function pushVideoFrame()
    local st = state.stream
    if not st.connected then ensureStreamConnected(); return end
    if st.busy or not st.sock then return end
    local ok = pcall(function()
        local ss = PCSX.GPU.takeScreenShot()
        if not ss or not ss.data or ss.width <= 0 or ss.height <= 0 then return end
        local raw = tostring(ss.data)
        if not raw or #raw == 0 then return end
        local bppNum = tonumber(ss.bpp) or 0
        state.gt2.screen = ss.width == 320 and ss.height == 240 and bppNum == 0
        local header = 'PSXF'
            .. u16le(ss.width) .. u16le(ss.height)
            .. u16le(bppNum) .. u16le(bit.band(state.frameCount, 0xFFFF))
            .. u32le(#raw)
        st.busy = true
        st.sock:write({ header, raw }, function(werr)
            st.busy = false
            if werr then closeStream() else state.streamedFrames = state.streamedFrames + 1 end
        end)
    end)
    if not ok then st.busy = false end
end

-- =========================================================================
-- VSYNC 60 FPS HOOK + HEALTH MONITOR + ROLLING CLEAN REWIND BUFFER
-- =========================================================================
state.vsyncListener = PCSX.Events.createEventListener('GPU::Vsync', function()
    state.frameCount = state.frameCount + 1

    -- 1. PSX Circuit Lab: Live Hardware Telemetry (SPU Audio + DMA2 + Motion), GPU Pipeline Bends, Living LFO Waves, Patchbay Cables, & 60 FPS VRAM Signal FX
    --    Runs BEFORE pushVideoFrame() so direct 60 FPS VRAM signal bends appear immediately in the live video stream!
    if tickCircuitLab then pcall(tickCircuitLab) end

    -- 2. Stream raw PS1 GPU frame at 60 FPS
    pushVideoFrame()

    -- 2. Monitor CPU exception traps & full-2MB RAM activity every 10 frames
    if (state.frameCount % 10) == 0 then
        local pc = getRawPC()
        if isPcTrapped(pc) then
            state.health.badPcFrames = state.health.badPcFrames + 10
        else
            state.health.badPcFrames = 0
        end

        local h = computeQuickRamHash()
        if h == state.health.lastRamHash then
            state.health.staticRamFrames = state.health.staticRamFrames + 10
        else
            state.health.lastRamHash = h
            state.health.staticRamFrames = 0
        end
    end

    -- 3. Automatic Rolling Clean Rewind Snapshot (every ~3.5s while healthy & not actively blasting)
    local framesSinceBlast = state.frameCount - state.health.lastBlastFrame
    if (state.frameCount - state.lastRewindFrame) >= 210
        and (not state.previewUntil or state.frameCount > state.previewUntil)
        and not state.live.enabled
        and state.frozenCount == 0
        and state.health.badPcFrames == 0
        and framesSinceBlast > 180
        and state.frameCount > 120
    then
        state.lastRewindFrame = state.frameCount
        local ok, slice = state.gt2.snapshot()
        if ok and slice then
            table.insert(state.rewindRing, { saveState = slice, savedAtFrame = state.frameCount })
            while #state.rewindRing > MAX_REWIND do
                table.remove(state.rewindRing, 1)
            end
        end
    end

    -- 4. Re-apply frozen RAM pins
    if state.frozenCount > 0 then
        local mem = getMem()
        for addr, entry in pairs(state.frozen) do mem[addr] = entry.value end
    end

    -- 5. Continuous live Tomb Raider 1 & Dead or Alive surgical 3D animation loops & live hardware sliders (100% crash-proof!)
    if state.tr1Live.enabled then
        pcall(tickTr1LiveLoop)
    end
    if state.tr1Sliders and (state.tr1Sliders.active or state.tr1Sliders.dirty) then
        pcall(tickTr1Sliders)
    end
    if state.doaLive.enabled then
        pcall(tickDoaLiveLoop)
    end
    if state.doaSliders and (state.doaSliders.active or state.doaSliders.dirty) then
        pcall(tickDoaSliders)
    end
    if state.germsLive.enabled then
        pcall(tickGermsLiveLoop)
    end
    if state.germsSliders and (state.germsSliders.active or state.germsSliders.dirty) then
        pcall(tickGermsSliders)
    end

    -- 6. Continuous live melt / warp loop
    local live = state.live
    if live.enabled then
        if live.strobeFrames > 0 then
            live.strobeCounter = live.strobeCounter + 1
            if live.strobeCounter >= live.strobeFrames then
                live.strobeCounter = 0
                if not resetSceneGeometry() and state.anchors[state.activeAnchor] then
                    restoreAnchorRamSlice(state.activeAnchor, live.startAddr, live.endAddr)
                end
            end
        end
        if (state.frameCount % math.max(1, live.everyN)) == 0 then
            applyRamBlast({
                startAddr = live.startAddr, endAddr = live.endAddr,
                intensity = live.intensity, mode = live.mode,
                step = live.step, align = live.align,
                skipZero = live.skipZero, restoreFirst = false, saveUndo = false,
            })
        end
    end
end)

-- =========================================================================
-- HTTP HANDLERS (/api/v1/lua/*)
-- =========================================================================
PCSX.WebServer = PCSX.WebServer or {}
PCSX.WebServer.Handlers = PCSX.WebServer.Handlers or {}

local function wrapHandler(fn)
    return function(req)
        local ok, res = pcall(fn, req)
        if not ok then
            return jsonResponse('{"ok":false,"error":' .. jsonEscape(res) .. '}', '500 Internal Server Error')
        end
        return res
    end
end

PCSX.WebServer.Handlers['glitch_seed'] = wrapHandler(function(req)
    local seed = parseNum(parseParams(req).seed, nil)
    if not seed or seed < 0 or seed > 4294967295 or seed ~= math.floor(seed) then
        return jsonResponse('{"ok":false,"error":"Expected a 32-bit unsigned seed"}', '400 Bad Request')
    end
    state.seed = seed == 0 and 0xCAFEBABE or seed
    return jsonResponse('{"ok":true}')
end)

-- A surface bend is a live packet filter. It never stores a RAM pointer:
-- polygons can move or be rebuilt in a different ordering table each frame.
local function surfaceJson()
    local b = state.circuit.surface
    if not b then return 'null' end
    return string.format('{"fx":%s,"strength":%d,"page":%d,"clut":%d,"u":%d,"v":%d,"right":%d,"bottom":%d,"hits":%d}',
        jsonEscape(b.fx), b.strength, b.page, b.clut, b.u, b.v, b.right, b.bottom, b.hits or 0)
end

PCSX.WebServer.Handlers['surface_set'] = wrapHandler(function(req)
    local p = parseParams(req)
    if p.fx == 'off' then
        state.circuit.surface = nil
    elseif p.fx then
        if controlBlock(SYNTH_MAGIC) or controlBlock(0x53594E33) then
            return jsonResponse('{"ok":false,"error":"Video Synth has no game surfaces."}', '409 Conflict')
        end
        local effects = { gravity_melt=true, cubist_snap=true, spike_extrude=true, liquid_uv=true }
        local b = { fx=p.fx, spread=100, speed=24, phase=0 }
        local valid = effects[p.fx]
        for name, upper in pairs({strength=100,page=287,clut=32767,u=255,v=255,right=255,bottom=255}) do
            local value = tonumber(p[name])
            if not value or value < 0 or value > upper or value ~= math.floor(value) then
                valid = false
            end
            b[name] = value
        end
        if not valid or bit.band(b.page, 0x19f) ~= b.page or b.right < b.u or b.bottom < b.v then
            return jsonResponse('{"ok":false,"error":"Invalid surface bend."}', '400 Bad Request')
        end
        state.circuit.surface = b
    end
    return jsonResponse('{"ok":true,"surface":' .. surfaceJson() .. '}')
end)

PCSX.WebServer.Handlers['glitch_status'] = wrapHandler(function()
    local anchorList = {}
    for i = 0, 3 do table.insert(anchorList, state.anchors[i] ~= nil and 'true' or 'false') end
    local s3dJson = scene3dJson(controlBlock(SCENE3D_MAGIC))
    local syn = controlBlock(SYNTH_MAGIC)
    local synth = synthJson(syn)
    local extra = ''
    if syn then
        extra = string.format(',"modLevels":[%d,%d,%d,%d,%d]',syn[43],syn[44],syn[45],syn[46],syn[47])
    else
        local old = synthJson(controlBlock(0x53594E33), 21)
        if old then extra = ',"legacySynth":' .. old end
    end

    extra = extra .. ',"surfaceFx":' .. surfaceJson()
    local live = state.live
    local json = string.format(
        '{"ok":true,"version":%s,"frameCount":%d,"streamedFrames":%d,"streamConnected":%s,"rawPC":%u,"badPcFrames":%d,"staticRamFrames":%d,"undoDepth":%d,"rewindDepth":%d,"totalBlasts":%d,"frozenCount":%d,"activeAnchor":%d,"anchors":[%s],"scene3d":%s,"synth":%s,"live":{"enabled":%s,"everyN":%d,"startAddr":%d,"endAddr":%d,"intensity":%d,"mode":%s,"step":%d,"strobeFrames":%d,"align":%d,"skipZero":%s}}',
        jsonEscape(state.version),
        state.frameCount, state.streamedFrames,
        state.stream.connected and 'true' or 'false',
        getRawPC(),
        state.health.badPcFrames,
        state.health.staticRamFrames,
        #state.undoStack,
        #state.rewindRing,
        state.totalBlasts, state.frozenCount, state.activeAnchor,
        table.concat(anchorList, ','), s3dJson, (synth or 'null') .. extra,
        live.enabled and 'true' or 'false', live.everyN,
        live.startAddr, live.endAddr, live.intensity, jsonEscape(live.mode), live.step, live.strobeFrames,
        live.align, live.skipZero and 'true' or 'false'
    )
    return jsonResponse(json)
end)

PCSX.WebServer.Handlers['anchor_save'] = wrapHandler(function(req)
    local p = parseParams(req)
    local slot = clamp(math.floor(parseNum(p.slot, state.activeAnchor)), 0, 3)
    saveAnchor(slot)
    return jsonResponse(string.format('{"ok":true,"slot":%d,"frame":%d}', slot, state.frameCount))
end)

PCSX.WebServer.Handlers['anchor_load'] = wrapHandler(function(req)
    local p = parseParams(req)
    local slot = clamp(math.floor(parseNum(p.slot, state.activeAnchor)), 0, 3)
    local ok, err = loadAnchor(slot, parseBool(p.keep_freeze, false))
    if not ok then return jsonResponse('{"ok":false,"error":' .. jsonEscape(err) .. '}', '404 Not Found') end
    return jsonResponse(string.format('{"ok":true,"slot":%d}', slot))
end)

-- Session history and the disposable Evolution checkpoint are independent
-- of the user's anchors, undo stack and disk save slots. All slices die with
-- this emulator. UUIDs prevent a different browser tab reusing an old slot.
PCSX.WebServer.Handlers['history_state'] = wrapHandler(function(req)
    local p = parseParams(req)
    local op, id = p.op, p.id or ''
    local function fail(msg)
        return jsonResponse('{"ok":false,"error":' .. jsonEscape(msg) .. '}', '409 Conflict')
    end
    if #id ~= 36 or not id:match('^[a-f0-9%-]+$') then return fail('Invalid history key.') end
    state.history = state.history or {}
    local history = state.history
    if state.preview and state.frameCount > state.previewUntil then
        state.preview, state.previewUntil = nil, nil
    end
    if state.preview and (op == 'preview' or op == 'snapshot' or op == 'restore') then
        return fail('Another preview is rendering. Wait for it to finish.')
    end
    if op == 'snapshot' or op == 'preview' then
        local entry = captureUndoSnapshot()
        if not entry then return fail('No healthy PS1 frame available. Try again after recovery.') end
        entry.id = id
        if op == 'snapshot' then
            table.insert(history, entry)
            if #history > 12 then table.remove(history, 1) end
        else
            entry.lastBlastFrame = state.health.lastBlastFrame
            state.preview = entry
            state.previewUntil = state.frameCount + 900
        end
        return jsonResponse('{"ok":true,"frame":' .. entry.savedAtFrame .. '}')
    end
    if op == 'release' then
        if state.preview and id == state.preview.id then
            -- Freeze the rewind countdown during an audition. Otherwise a
            -- lengthy render would evict a player's previous rewind point
            -- the instant the original frame is restored.
            local elapsed = state.frameCount - state.preview.savedAtFrame
            state.lastRewindFrame = state.lastRewindFrame + elapsed
            state.preview, state.previewUntil = nil, nil
        end
        return jsonResponse('{"ok":true}')
    end
    local entry
    if op == 'return' then
        entry = state.preview
    elseif op == 'restore' then
        for _, item in ipairs(history) do if item.id == id then entry = item; break end end
    end
    if not entry or entry.id ~= id then return fail('That history frame has expired.') end
    local ok, err = state.gt2.loadHistory(entry.saveState)
    if not ok or err == false then return fail('Could not load the saved PS1 frame.') end
    -- The same fighter descriptors can refer to a different saved variation.
    -- Rebuild from the loaded frame even when it predates the first roll.
    state.doaCache.key = ''
    state.germsCache.key,state.germsCache.pending = '',nil
    if entry.restoreRolls then entry.restoreRolls() end
    if op == 'restore' then
        state.live.enabled = false
        state.frozen, state.frozenCount = {}, 0
        state.undoStack = {}
        state.health.lastBlastFrame = -9999
    else
        state.previewUntil = state.frameCount + 900
        state.health.lastBlastFrame = entry.lastBlastFrame + (state.frameCount - entry.savedAtFrame)
    end
    state.health.badPcFrames, state.health.staticRamFrames = 0, 0
    safeInvalidateCache()
    return jsonResponse('{"ok":true,"frame":' .. entry.savedAtFrame .. '}')
end)

PCSX.WebServer.Handlers['undo_push'] = wrapHandler(function()
    local ok = pushUndoSnapshot()
    return jsonResponse(string.format('{"ok":%s,"undoDepth":%d,"undoStamp":%d}', ok and 'true' or 'false', #state.undoStack, state.undoStamp))
end)

PCSX.WebServer.Handlers['undo_pop'] = wrapHandler(function()
    local ok, info, stamp = popUndoSnapshot()
    if not ok then return jsonResponse('{"ok":false,"error":' .. jsonEscape(info) .. '}', '404 Not Found') end
    return jsonResponse(string.format('{"ok":true,"restoredFrame":%d,"undoDepth":%d,"undoStamp":%d}', tonumber(info) or 0, #state.undoStack, stamp))
end)

PCSX.WebServer.Handlers['rewind_back'] = wrapHandler(function()
    local ok, info = loadRewindSnapshot()
    if not ok then return jsonResponse('{"ok":false,"error":' .. jsonEscape(info) .. '}', '404 Not Found') end
    return jsonResponse(string.format('{"ok":true,"restoredFrame":%d,"rewindDepth":%d}', tonumber(info) or 0, #state.rewindRing))
end)

PCSX.WebServer.Handlers['ram_blast'] = wrapHandler(function(req)
    local p = parseParams(req)
    local mutated = applyRamBlast({
        startAddr = parseNum(p.start, 0x080000),
        endAddr = parseNum(p['end'], RAM_SIZE - 1),
        intensity = parseNum(p.intensity, 16),
        mode = p.mode or 'add',
        step = parseNum(p.step, 12),
        align = parseNum(p.align, 2),
        skipZero = parseBool(p.skip_zero, true),
        restoreFirst = parseBool(p.restore_first, false),
        freeze = parseBool(p.freeze, false),
        saveUndo = parseBool(p.save_undo, true),
    })
    return jsonResponse(string.format('{"ok":true,"mutated":%d,"frozenCount":%d,"undoDepth":%d,"undoStamp":%d}', mutated, state.frozenCount, #state.undoStack, state.undoStamp))
end)

PCSX.WebServer.Handlers['ram_live'] = wrapHandler(function(req)
    local p = parseParams(req)
    local live = state.live
    local turningOn = (p.enabled ~= nil) and parseBool(p.enabled, false) and (not live.enabled)
    if turningOn then pushUndoSnapshot() end
    if p.enabled ~= nil then live.enabled = parseBool(p.enabled, live.enabled) end
    if p.every_n ~= nil then live.everyN = clamp(math.floor(parseNum(p.every_n, live.everyN)), 1, 120) end
    if p.start ~= nil then live.startAddr = clamp(math.floor(parseNum(p.start, live.startAddr)), 0, RAM_SIZE - 4) end
    if p['end'] ~= nil then live.endAddr = clamp(math.floor(parseNum(p['end'], live.endAddr)), live.startAddr + 1, RAM_SIZE - 1) end
    if p.intensity ~= nil then live.intensity = clamp(math.floor(parseNum(p.intensity, live.intensity)), 1, 20000) end
    if p.mode ~= nil and p.mode ~= '' then live.mode = p.mode end
    if p.step ~= nil then live.step = clamp(math.floor(parseNum(p.step, live.step)), 1, 255) end
    if p.align ~= nil then live.align = parseNum(p.align, live.align) end
    if p.skip_zero ~= nil then live.skipZero = parseBool(p.skip_zero, live.skipZero) end
    if p.strobe_frames ~= nil then
        live.strobeFrames = clamp(math.floor(parseNum(p.strobe_frames, live.strobeFrames)), 0, 600)
        live.strobeCounter = 0
    end
    return jsonResponse(string.format('{"ok":true,"enabled":%s,"undoDepth":%d,"undoStamp":%d}', live.enabled and 'true' or 'false', #state.undoStack, state.undoStamp))
end)

PCSX.WebServer.Handlers['ram_freeze_clear'] = wrapHandler(function(req)
    local p = parseParams(req)
    clearFreeze(parseBool(p.restore, true))
    return jsonResponse('{"ok":true,"frozenCount":0}')
end)

PCSX.WebServer.Handlers['ram_scan'] = wrapHandler(function()
    local mem = getMem()
    local blocks = {}
    for b = 0, 31 do
        local base = b * 65536
        local nonZero, total = 0, 0
        for i = 0, 65535, 16 do
            total = total + 1
            if mem[base + i] ~= 0 then nonZero = nonZero + 1 end
        end
        table.insert(blocks, tostring(math.floor((nonZero * 100) / total + 0.5)))
    end
    return jsonResponse('{"ok":true,"blockSize":65536,"blocks":[' .. table.concat(blocks, ',') .. ']}')
end)

PCSX.WebServer.Handlers['pad_set'] = wrapHandler(function(req)
    local p = parseParams(req)
    local port = math.floor(parseNum(p.port, 1))
    applyPadMask(parseNum(p.mask, 0), port)
    return jsonResponse(string.format('{"ok":true,"port":%d,"mask":%d}', port, (port == 2) and state.lastPadMask2 or state.lastPadMask))
end)

-- =========================================================================
-- UNIVERSAL PS1 HARDWARE GPU PACKET & DISC SERIAL ANALYZER (ANY PS1 GAME!)
-- =========================================================================
local function detectDiscSerial()
    local mem = getMem()
    -- Fast scan of kernel/boot string area (0x008000..0x014000) for Sony PS1 serials (SLUS_001.52, SCUS_..., SLES_..., SLPS_...)
    local chunk = ffi.string(mem + 0x008000, 0x00C000)
    local serial = chunk:match('([Ss][LlCc][UuEePp][SsMm][_%-]%d%d%d%.%d%d)')
    if serial then return serial:upper():gsub('%-', '_') end
    -- Also check upper static string area if boot block was overwritten
    local chunk2 = ffi.string(mem + 0x080000, 0x010000)
    local serial2 = chunk2:match('([Ss][LlCc][UuEePp][SsMm][_%-]%d%d%d%.%d%d)')
    if serial2 then return serial2:upper():gsub('%-', '_') end
    return ''
end

local function analyzeGpuState()
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local u16 = ffi.cast('uint16_t*', mem)

    local tpages = {}
    local cluts = {}
    local e3Counts = {}
    local e4Counts = {}
    local totalPolys = 0

    -- Scan active RAM (0x010000..0x1FFFF0) for real PS1 DMA2 OT textured polygon packets & GP0 draw area commands!
    for wIdx = 0x4000, 0x7FFFC do
        local hdr = u32[wIdx]
        local op = bit.rshift(hdr, 24)

        -- Track GP0 0xE3 (Draw Area Top-Left) and 0xE4 (Draw Area Bottom-Right)
        if op == 0xE3 and bit.band(hdr, 0x00F00000) == 0 then
            local x = bit.band(hdr, 0x3FF)
            local y = bit.band(bit.rshift(hdr, 10), 0x1FF)
            if (x == 0 or x == 256 or x == 320 or x == 384 or x == 512) and (y == 0 or y == 240 or y == 256) then
                local k = x .. ',' .. y
                e3Counts[k] = (e3Counts[k] or 0) + 1
            end
        elseif op == 0xE4 and bit.band(hdr, 0x00F00000) == 0 then
            local x = bit.band(hdr, 0x3FF) + 1
            local y = bit.band(bit.rshift(hdr, 10), 0x1FF) + 1
            if x >= 256 and x <= 640 and y >= 200 and y <= 512 then
                local k = x .. ',' .. y
                e4Counts[k] = (e4Counts[k] or 0) + 1
            end
        end

        -- Check DMA2 OT packet header: count in 7..12, next pointer in valid RAM or 0xFFFFFF
        local count = op
        if count >= 7 and count <= 12 then
            local nextPtr = bit.band(hdr, 0x00FFFFFF)
            if nextPtr == 0xFFFFFF or (nextPtr >= 0x010000 and nextPtr < 0x1FFFF0 and bit.band(nextPtr, 3) == 0) then
                local cmd = bit.rshift(u32[wIdx + 1], 24)
                local clutWord, tpageWord = -1, -1
                if bit.band(cmd, 0xF4) == 0x24 then
                    local isQuad = bit.band(cmd, 0x08) ~= 0
                    if (not isQuad and count == 7) or (isQuad and count == 9) then
                        clutWord = u16[(wIdx + 3) * 2 + 1]
                        tpageWord = u16[(wIdx + 5) * 2 + 1]
                    end
                elseif bit.band(cmd, 0xF4) == 0x34 then
                    local isQuad = bit.band(cmd, 0x08) ~= 0
                    if (not isQuad and count == 9) or (isQuad and count == 12) then
                        clutWord = u16[(wIdx + 3) * 2 + 1]
                        tpageWord = u16[(wIdx + 6) * 2 + 1]
                    end
                end
                if clutWord >= 0 and tpageWord >= 0
                    and bit.band(clutWord, 0x8000) == 0
                    and bit.band(tpageWord, 0xF800) == 0
                then
                    totalPolys = totalPolys + 1
                    local cx = bit.band(clutWord, 0x3F) * 16
                    local cy = bit.band(bit.rshift(clutWord, 6), 0x1FF)
                    local tx = bit.band(tpageWord, 0x0F) * 64
                    local ty = bit.band(bit.rshift(tpageWord, 4), 1) * 256
                    local bpp = bit.band(bit.rshift(tpageWord, 7), 3)
                    local ck = cx .. ',' .. cy
                    cluts[ck] = (cluts[ck] or 0) + 1
                    local tk = tx .. ',' .. ty .. ',' .. bpp
                    tpages[tk] = (tpages[tk] or 0) + 1
                end
            end
        end
    end

    -- Grab live display screenshot width/height from PCSX-Redux GPU
    local dispW, dispH = 320, 240
    pcall(function()
        local ss = PCSX.GPU.takeScreenShot()
        if ss and ss.width > 0 and ss.height > 0 then
            dispW = ss.width
            dispH = ss.height
        end
    end)

    -- Compute bounding box of active CLUTs (count >= 2 to filter random RAM noise)
    local cMinX, cMinY, cMaxX, cMaxY, clutCount = 1024, 512, 0, 0, 0
    for k, cnt in pairs(cluts) do
        if cnt >= 2 then
            local x, y = k:match('^(%d+),(%d+)$')
            x, y = tonumber(x), tonumber(y)
            clutCount = clutCount + 1
            if x < cMinX then cMinX = x end
            if y < cMinY then cMinY = y end
            if x + 16 > cMaxX then cMaxX = x + 16 end
            if y + 1 > cMaxY then cMaxY = y + 1 end
        end
    end

    -- Collect active Texture Pages (count >= 3, excluding framebuffer page 0,0)
    local tMinX, tMinY, tMaxX, tMaxY = 1024, 512, 0, 0
    local pageJson = {}
    for k, cnt in pairs(tpages) do
        if cnt >= 3 then
            local x, y, bpp = k:match('^(%d+),(%d+),(%d+)$')
            x, y, bpp = tonumber(x), tonumber(y), tonumber(bpp)
            if not (x == 0 and y == 0) then
                local pw = (bpp == 0) and 64 or ((bpp == 1) and 128 or 256)
                local ph = 256
                if x < tMinX then tMinX = x end
                if y < tMinY then tMinY = y end
                if x + pw > tMaxX then tMaxX = math.min(1024, x + pw) end
                if y + ph > tMaxY then tMaxY = math.min(512, y + ph) end
                table.insert(pageJson, string.format('{"x":%d,"y":%d,"w":%d,"h":%d,"bpp":%d,"count":%d}', x, y, pw, ph, bpp, cnt))
            end
        end
    end

    -- Collect detected Draw Areas (framebuffers)
    local fbList = {}
    local hasFb2 = (e3Counts['0,256'] or 0) >= 1 or (e3Counts['0,240'] or 0) >= 1
    local hasFb2Horiz = (e3Counts['320,0'] or 0) >= 1
    table.insert(fbList, string.format('{"x":0,"y":0,"width":%d,"height":%d}', dispW, dispH))
    if hasFb2 and dispH <= 256 then
        local y2 = (e3Counts['0,256'] or 0) >= 1 and 256 or 240
        table.insert(fbList, string.format('{"x":0,"y":%d,"width":%d,"height":%d}', y2, dispW, dispH))
    elseif hasFb2Horiz and dispW <= 320 then
        table.insert(fbList, string.format('{"x":320,"y":0,"width":%d,"height":%d}', dispW, dispH))
    end

    local clutJson = (clutCount > 0)
        and string.format('{"x":%d,"y":%d,"width":%d,"height":%d,"count":%d}', cMinX, cMinY, math.max(16, cMaxX - cMinX), math.max(16, cMaxY - cMinY), clutCount)
        or 'null'
    local texJson = (#pageJson > 0)
        and string.format('{"x":%d,"y":%d,"width":%d,"height":%d}', tMinX, tMinY, math.max(64, tMaxX - tMinX), math.max(64, tMaxY - tMinY))
        or 'null'

    -- Auto-sync live display, CLUT, and Texture coordinates into Circuit Lab telemetry!
    if state.circuit and state.circuit.telemetry then
        local tel = state.circuit.telemetry
        tel.dispW = dispW
        tel.dispH = dispH
        tel.fb2Y = (e3Counts['0,256'] or 0) >= 1 and 256 or dispH
        if clutCount > 0 then
            tel.clutBox = { x = cMinX, y = cMinY, w = math.max(16, cMaxX - cMinX), h = math.max(16, cMaxY - cMinY) }
        end
        if #pageJson > 0 then
            tel.texBox = { x = tMinX, y = tMinY, w = math.max(64, tMaxX - tMinX), h = math.max(64, tMaxY - tMinY) }
        end
    end

    return string.format(
        '{"ok":true,"discSerial":%s,"dispW":%d,"dispH":%d,"totalPolys":%d,"framebuffers":[%s],"cluts":%s,"textures":%s,"tpages":[%s]}',
        jsonEscape(detectDiscSerial()),
        dispW, dispH, totalPolys,
        table.concat(fbList, ','),
        clutJson, texJson,
        table.concat(pageJson, ',')
    )
end

-- =========================================================================
-- TOMB RAIDER 1 (SLUS_001.52) SURGICAL 3D GEOMETRY & LIGHTING ENGINE
-- Dynamic room and mesh tables. Seeded edits validate the loaded layout
-- before writing. The US v1.1 tests cover Lara's Home and Caves.
-- =========================================================================
local function isPs1RamPtr(v)
    return v >= 0x80010000 and v < 0x801FFFF0 and bit.band(v, 1) == 0
end

-- Lara's fourth halfword is recalculated by the game each frame.
local function writeTr1XYZ(mem, mesh, src)
    local dest = ffi.cast('int16_t*', mem + mesh.meshOff + 12)
    for i=0,mesh.numVerts*4-1,4 do
        dest[i],dest[i+1],dest[i+2] = src[i],src[i+1],src[i+2]
    end
end

local function ensureTr1Cache()
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local i16 = ffi.cast('int16_t*', mem)

    -- Verified SLUS-00152 global pointers: room (0x80089a7c / 0x80086d74), meshes (0x80089ca8)
    local roomsPtr = u32[0x089a7c / 4]
    if not isPs1RamPtr(roomsPtr) then roomsPtr = u32[0x086d74 / 4] end
    local meshesPtr = u32[0x089ca8 / 4]

    local key = string.format('%x:%x', roomsPtr, meshesPtr)
    if state.tr1Cache.key == key and (state.tr1Cache.roomCount > 0 or state.tr1Cache.meshCount > 0) then
        return true
    end

    local cache = {
        key = key,
        roomsPtr = roomsPtr,
        roomCount = 0,
        meshesPtr = meshesPtr,
        meshCount = 0,
        rooms = {},
        meshes = {},
        props = {},
    }

    -- Parse ROOM_INFO array (stride 68 bytes)
    if isPs1RamPtr(roomsPtr) then
        local rBase = bit.band(roomsPtr, 0x1FFFFF)
        for r = 0, 127 do
            local off = rBase + r * 68
            if off + 68 >= RAM_SIZE then break end
            local pData = u32[off / 4]
            local pFloor = u32[(off + 8) / 4]
            if not isPs1RamPtr(pData) or not isPs1RamPtr(pFloor) then break end
            local dataOff = bit.band(pData, 0x1FFFFF)
            local numVerts = i16[dataOff / 2]
            if numVerts < 0 or numVerts > 2500 or (dataOff + 4 + numVerts * 8) >= RAM_SIZE then break end

            local origVerts = ffi.new('int16_t[?]', math.max(1, numVerts * 4))
            local baseVerts = ffi.new('int16_t[?]', math.max(1, numVerts * 4))
            if numVerts > 0 then
                ffi.copy(origVerts, mem + dataOff + 4, numVerts * 8)
                ffi.copy(baseVerts, mem + dataOff + 4, numVerts * 8)
            end
            local origAmbient = i16[(off + 44) / 2]
            cache.roomCount = cache.roomCount + 1
            cache.rooms[cache.roomCount] = {
                roomOff = off,
                dataOff = dataOff,
                floorOff = pFloor - 0x80000000,
                numVerts = numVerts,
                origVerts = origVerts,
                baseVerts = baseVerts,
                origAmbient = origAmbient,
            }
        end
    end

    -- Parse meshes[] pointer table (meshes[0..14] = Lara's 15 body parts; meshes[15..] = enemies & 3D objects!)
    if isPs1RamPtr(meshesPtr) then
        local mBase = bit.band(meshesPtr, 0x1FFFFF)
        local seenOff = {}
        for m = 0, 350 do
            local entryOff = mBase + m * 4
            if entryOff + 4 >= RAM_SIZE then break end
            local ptr = u32[entryOff / 4]
            if not isPs1RamPtr(ptr) then break end
            local meshOff = bit.band(ptr, 0x1FFFFF)
            if meshOff + 16 >= RAM_SIZE then break end
            local numVerts = i16[(meshOff + 10) / 2]
            if numVerts < 1 or numVerts > 300 or (meshOff + 12 + numVerts * 8) >= RAM_SIZE then break end

            cache.meshCount = cache.meshCount + 1
            if not seenOff[meshOff] then
                seenOff[meshOff] = true
                local origVerts = ffi.new('int16_t[?]', numVerts * 4)
                local baseVerts = ffi.new('int16_t[?]', numVerts * 4)
                ffi.copy(origVerts, mem + meshOff + 12, numVerts * 8)
                ffi.copy(baseVerts, mem + meshOff + 12, numVerts * 8)
                cache.meshes[cache.meshCount] = {
                    idx = m,
                    meshOff = meshOff,
                    numVerts = numVerts,
                    origVerts = origVerts,
                    baseVerts = baseVerts,
                }
            end
        end
    end

    -- Prelit static objects have negative vertex counts. Read these separately
    -- so the legacy mesh loops keep their existing targets and table indices.
    if cache.meshCount >= 15 and detectDiscSerial() == 'SLUS_001.52' then
        local base = meshesPtr - 0x80000000
        local after = 0
        for i=cache.meshCount,350 do
            if base+i*4+4 > RAM_SIZE then break end
            local off = u32[base/4+i] - 0x80000000
            if off < 0x90000 or off%4 ~= 0 or off+12 > base then break end
            local n = -i16[off/2+5]
            if n > 0 and n <= 300 and off >= after and off+12+n*8 <= base
                and u32[off/4] == 0 and u32[off/4+1] == 0 and bit.band(i16[off/2+4],0xfffe) == 0 then
                local orig, work = ffi.new('int16_t[?]',n*4), ffi.new('int16_t[?]',n*4)
                ffi.copy(orig,mem+off+12,n*8)
                ffi.copy(work,orig,n*8)
                cache.props[#cache.props+1] = {idx=i, meshOff=off, numVerts=n, origVerts=orig,
                    baseVerts=work, flags=i16[off/2+4]}
                after = off+12+n*8
            end
        end
    end
    if state.tr1Cache.recoverRolls then state.tr1Cache.recoverRolls(state.tr1Cache, cache) end
    state.tr1Cache = cache
    return (cache.roomCount > 0 or cache.meshCount > 0)
end

function resetTr1SlidersState()
    local ts = state.tr1Sliders
    ts.active = false
    ts.dirty = false
    ts.wasRoomActive = false
    ts.wasMeshActive = false
    ts.phase = 0
    ts.wallMelt = 0
    ts.worldWave = 0
    ts.lightBias = 0
    ts.laraWarp = 0
    ts.headScale = 100
    ts.propWarp = 0
    ts.lightPulse = 0
end

local function restoreTr1Geometry()
    state.tr1Live.enabled = false
    state.tr1Live.modes = {}
    resetTr1SlidersState()
    local cache = state.tr1Cache
    if not cache or (cache.roomCount == 0 and cache.meshCount == 0) then return false end
    local mem = getMem()
    if cache.validateRolls then
        local words = ffi.cast('uint32_t*',mem)
        if words[0x89a7c/4] ~= cache.roomsPtr or words[0x89ca8/4] ~= cache.meshesPtr then return false end
        cache = cache.validateRolls(ffi.cast('uint8_t*',mem))
        if not cache or not cache.validateRolls then return false end
    end
    local i16 = ffi.cast('int16_t*', mem)
    for _, rm in pairs(cache.rooms) do
        if rm.numVerts > 0 then
            ffi.copy(mem + rm.dataOff + 4, rm.origVerts, rm.numVerts * 8)
            ffi.copy(rm.baseVerts, rm.origVerts, rm.numVerts * 8)
        end
        i16[(rm.roomOff + 44) / 2] = rm.origAmbient
        rm.rollAmbient, rm.rolls = nil, nil
    end
    for _, ms in pairs(cache.meshes) do
        if ms.numVerts > 0 then
            writeTr1XYZ(mem,ms,ms.origVerts)
            ffi.copy(ms.baseVerts, ms.origVerts, ms.numVerts * 8)
            ms.rolls = nil
        end
    end
    for _, ms in ipairs(cache.props or {}) do
        if ms.rolls then
            writeTr1XYZ(mem,ms,ms.origVerts)
            ffi.copy(ms.baseVerts, ms.origVerts, ms.numVerts*8)
            ms.rolls = nil
        end
    end
    return true
end

local function rotBitI16(val, xorMask, dropMask, minV, maxV)
    local u = bit.band(val, 0xFFFF)
    if dropMask and dropMask ~= 0 then
        u = bit.band(u, bit.bnot(dropMask))
    end
    if xorMask and xorMask ~= 0 then
        u = bit.bxor(u, xorMask)
    end
    if u >= 32768 then u = u - 65536 end
    return clamp(u, minV or -32000, maxV or 32000)
end

-- stackMode=true (default for one-shot glitches): accumulates ON TOP of current warped vertices instead of redoing from pristine!
local function applyTr1Glitch(mode, strength, phase, stackMode)
    local guard = state.tr1Cache.validateRolls
    if guard and not guard(ffi.cast('uint8_t*',getMem())) then return false, 'Tomb Raider level changed.' end
    if not ensureTr1Cache() then return false, 'Tomb Raider 3D level data not loaded yet (enter a level first!)' end
    local cache = state.tr1Cache
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    strength = clamp(tonumber(strength) or 50, 1, 100)
    phase = tonumber(phase) or 0
    local isLiveLoop = (phase > 0)
    local shouldStack = (not isLiveLoop) and (stackMode ~= false)
    local amp = (strength / 100)

    if mode == 'rooms_bitrot' then
        local xorMask = (amp >= 0.72) and 0x0380 or ((amp >= 0.42) and 0x01C0 or 0x00C0)
        local dropMask = (amp >= 0.60) and 0x007F or 0x003F
        local stride = math.max(1, math.floor(amp * 7))
        for rIdx, rm in pairs(cache.rooms) do
            local vBase = (rm.dataOff + 4) / 2
            local src = shouldStack and rm.baseVerts or rm.origVerts
            local nv = rm.numVerts
            for v = 0, nv - 1 do
                local idx = v * 4
                local h = bit.band(v * 2654435761 + rIdx * 374761393, 0xFF)
                local nx, ny, nz = src[idx], src[idx + 1], src[idx + 2]
                if h < math.floor(amp * 210) then
                    if (h % 5) == 0 and nv > 4 then
                        -- Vertex-index stride misread: weld triangle to wrong room vertex!
                        local sv = ((v + stride + (h % 5)) % nv) * 4
                        nx, ny, nz = src[sv], src[sv + 1], src[sv + 2]
                    elseif (h % 3) == 0 then
                        nx = rotBitI16(nx, xorMask, dropMask, -32000, 32000)
                        nz = rotBitI16(nz, bit.rshift(xorMask, 1), dropMask, -32000, 32000)
                    else
                        ny = rotBitI16(ny, xorMask, dropMask, -32000, 32000)
                    end
                    i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                    if shouldStack then rm.baseVerts[idx] = nx; rm.baseVerts[idx + 1] = ny; rm.baseVerts[idx + 2] = nz end
                end
            end
        end
        return true, cache.roomCount
    elseif mode == 'lara_fracture' then
        local xorMask = (amp >= 0.65) and 0x00E0 or 0x0060
        local dropMask = 0x001F
        local touched = 0
        for _, ms in pairs(cache.meshes) do
            if ms.idx <= 14 and ms.numVerts > 2 then
                local vBase = (ms.meshOff + 12) / 2
                local src = shouldStack and ms.baseVerts or ms.origVerts
                local nv = ms.numVerts
                for v = 0, nv - 1 do
                    local idx = v * 4
                    local h = bit.band(v * 2246822519 + ms.idx * 3266489917, 0xFF)
                    local nx, ny, nz = src[idx], src[idx + 1], src[idx + 2]
                    if h < math.floor(amp * 220) then
                        if (h % 4) == 0 then
                            local sv = ((v + 2 + (h % 4)) % nv) * 4
                            nx, ny, nz = src[sv], src[sv + 1], src[sv + 2]
                        elseif (h % 3) == 0 then
                            nx, ny, nz = nz, -nx, ny -- broken limb axis swap
                        else
                            nx = rotBitI16(nx, xorMask, dropMask, -4000, 4000)
                            ny = rotBitI16(ny, xorMask, dropMask, -4000, 4000)
                        end
                        i16[vBase + idx] = clamp(nx, -4000, 4000)
                        i16[vBase + idx + 1] = clamp(ny, -4000, 4000)
                        i16[vBase + idx + 2] = clamp(nz, -4000, 4000)
                        if shouldStack then ms.baseVerts[idx] = i16[vBase + idx]; ms.baseVerts[idx + 1] = i16[vBase + idx + 1]; ms.baseVerts[idx + 2] = i16[vBase + idx + 2] end
                    end
                end
                touched = touched + 1
            end
        end
        return true, touched
    elseif mode == 'rooms_melt' or mode == 'rooms_wave' or mode == 'rooms_spike' then
        local maxDelta = math.floor(amp * 360)
        for _, rm in pairs(cache.rooms) do
            local vBase = (rm.dataOff + 4) / 2
            local src = isLiveLoop and rm.baseVerts or (shouldStack and rm.baseVerts or rm.origVerts)
            for v = 0, rm.numVerts - 1 do
                local idx = v * 4
                local ox, oy, oz = src[idx], src[idx + 1], src[idx + 2]
                if mode == 'rooms_wave' then
                    local w1 = math.sin(phase * 0.12 + ox * 0.002 + oz * 0.002) * maxDelta
                    local w2 = math.cos(phase * 0.09 + oy * 0.003 + ox * 0.0015) * (maxDelta * 0.65)
                    i16[vBase + idx]     = clamp(math.floor(ox + w2), -32000, 32000)
                    i16[vBase + idx + 1] = clamp(math.floor(oy + w1), -32000, 32000)
                    i16[vBase + idx + 2] = clamp(math.floor(oz + w2 * 0.7), -32000, 32000)
                elseif mode == 'rooms_spike' then
                    if (v % 3) == 0 then
                        local nx = clamp(ox + randInt(-maxDelta * 2, maxDelta * 2), -32000, 32000)
                        local ny = clamp(oy + randInt(-maxDelta * 2, maxDelta * 2), -32000, 32000)
                        local nz = clamp(oz + randInt(-maxDelta * 2, maxDelta * 2), -32000, 32000)
                        i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                        if shouldStack then rm.baseVerts[idx] = nx; rm.baseVerts[idx + 1] = ny; rm.baseVerts[idx + 2] = nz end
                    end
                else -- rooms_melt (stacks deeper every click!)
                    local nx = clamp(ox + randInt(-maxDelta, maxDelta), -32000, 32000)
                    local ny = clamp(oy + randInt(-maxDelta, maxDelta), -32000, 32000)
                    local nz = clamp(oz + randInt(-maxDelta, maxDelta), -32000, 32000)
                    i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                    if shouldStack then rm.baseVerts[idx] = nx; rm.baseVerts[idx + 1] = ny; rm.baseVerts[idx + 2] = nz end
                end
            end
        end
        return true, cache.roomCount
    elseif mode == 'lara_warp' or mode == 'lara_bighead' or mode == 'objects_warp' then
        local maxDelta = math.floor(amp * 55)
        local touched = 0
        for _, ms in pairs(cache.meshes) do
            local isLara = (ms.idx <= 14)
            local isHead = (ms.idx == 14)
            local vBase = (ms.meshOff + 12) / 2
            local src = isLiveLoop and ms.baseVerts or (shouldStack and ms.baseVerts or ms.origVerts)
            if mode == 'lara_bighead' and isHead then
                local scale = shouldStack and (1.28 + amp * 0.45) or (1.6 + amp * 1.8)
                for v = 0, ms.numVerts - 1 do
                    local idx = v * 4
                    local nx = clamp(math.floor(src[idx] * scale), -4000, 4000)
                    local ny = clamp(math.floor(src[idx + 1] * scale), -4000, 4000)
                    local nz = clamp(math.floor(src[idx + 2] * scale), -4000, 4000)
                    i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                    if shouldStack then ms.baseVerts[idx] = nx; ms.baseVerts[idx + 1] = ny; ms.baseVerts[idx + 2] = nz end
                end
                touched = touched + 1
            elseif (mode == 'lara_warp' and isLara) or ((mode == 'objects_warp' or mode == 'lara_bighead') and not isLara) then
                for v = 0, ms.numVerts - 1 do
                    local idx = v * 4
                    local ox, oy, oz = src[idx], src[idx + 1], src[idx + 2]
                    if isLiveLoop then
                        local w = math.sin(phase * 0.16 + v * 0.6) * maxDelta
                        i16[vBase + idx]     = clamp(math.floor(ox + w), -32000, 32000)
                        i16[vBase + idx + 1] = clamp(math.floor(oy * (1 + amp * 0.45) + w * 0.5), -32000, 32000)
                        i16[vBase + idx + 2] = clamp(math.floor(oz - w * 0.7), -32000, 32000)
                    else
                        local nx = clamp(ox + randInt(-maxDelta, maxDelta), -32000, 32000)
                        local ny = clamp(oy + randInt(-maxDelta, maxDelta), -32000, 32000)
                        local nz = clamp(oz + randInt(-maxDelta, maxDelta), -32000, 32000)
                        i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                        if shouldStack then ms.baseVerts[idx] = nx; ms.baseVerts[idx + 1] = ny; ms.baseVerts[idx + 2] = nz end
                    end
                end
                touched = touched + 1
            end
        end
        return true, touched
    elseif mode == 'lighting_disco' or mode == 'lighting_horror' then
        for rIdx, rm in pairs(cache.rooms) do
            local vBase = (rm.dataOff + 4) / 2
            local orig = rm.origVerts
            if mode == 'lighting_horror' then
                i16[(rm.roomOff + 44) / 2] = 8191
                for v = 0, rm.numVerts - 1 do
                    local idx = v * 4
                    local s = ((v % 7) == 0) and 4 or clamp(math.floor(orig[idx + 3] + amp * 40), 0, 127)
                    i16[vBase + idx + 3] = s
                end
            else
                local amb = math.floor(4096 + math.sin(phase * 0.22 + rIdx) * 4000 * amp)
                i16[(rm.roomOff + 44) / 2] = clamp(amb, 0, 8191)
                for v = 0, rm.numVerts - 1 do
                    local idx = v * 4
                    local wave = math.floor(64 + math.sin(phase * 0.25 + orig[idx] * 0.003 + orig[idx + 2] * 0.003) * 60 * amp)
                    i16[vBase + idx + 3] = clamp(wave, 0, 127)
                end
            end
        end
        return true, cache.roomCount
    end
    return false, 'Unknown Tomb Raider 3D mode'
end

function tickTr1LiveLoop()
    local tl = state.tr1Live
    if not tl.enabled then return end
    if (state.frameCount % 2) ~= 0 then return end
    local anyActive = false
    for modeName, cfg in pairs(tl.modes) do
        anyActive = true
        cfg.tick = (cfg.tick or 0) + (cfg.speed or 1)
        applyTr1Glitch(modeName, cfg.strength or 55, cfg.tick, true)
    end
    if not anyActive then tl.enabled = false end
end

function setTr1Sliders(wallMelt, worldWave, lightBias, laraWarp, headScale, propWarp, lightPulse)
    local ts = state.tr1Sliders
    if wallMelt ~= nil then ts.wallMelt = clamp(math.floor(wallMelt), 0, 100) end
    if worldWave ~= nil then ts.worldWave = clamp(math.floor(worldWave), 0, 100) end
    if lightBias ~= nil then ts.lightBias = clamp(math.floor(lightBias), -100, 100) end
    if laraWarp ~= nil then ts.laraWarp = clamp(math.floor(laraWarp), 0, 100) end
    if headScale ~= nil then ts.headScale = clamp(math.floor(headScale), 40, 320) end
    if propWarp ~= nil then ts.propWarp = clamp(math.floor(propWarp), 0, 100) end
    if lightPulse ~= nil then ts.lightPulse = (tonumber(lightPulse) or 0) ~= 0 and 1 or 0 end
    ts.active = (ts.wallMelt > 0 or ts.worldWave > 0 or ts.lightBias ~= 0
        or ts.laraWarp > 0 or ts.headScale ~= 100 or ts.propWarp > 0 or ts.lightPulse ~= 0)
    ts.dirty = true
end

function tickTr1Sliders()
    local ts = state.tr1Sliders
    if not ts.active and not ts.dirty then return end
    local needsAnim = (ts.worldWave > 0 or ts.laraWarp > 0 or ts.propWarp > 0 or ts.lightPulse ~= 0)
    if not ts.dirty and (not needsAnim or (state.frameCount % 2) ~= 0) then return end
    local guard = state.tr1Cache.validateRolls
    if guard and not guard(ffi.cast('uint8_t*',getMem())) then return end
    if not ensureTr1Cache() then return end

    local cache = state.tr1Cache
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    if needsAnim then ts.phase = ts.phase + 1 end
    local ph = ts.phase
    ts.dirty = false

    local roomActive = (ts.wallMelt > 0 or ts.worldWave > 0 or ts.lightBias ~= 0 or ts.lightPulse ~= 0)
    if roomActive or ts.wasRoomActive then
        local meltAmp = (ts.wallMelt / 100.0) * 340.0
        local waveAmp = (ts.worldWave / 100.0) * 340.0
        local lBias = ts.lightBias
        local lPulse = (ts.lightPulse ~= 0)
        for rIdx, rm in pairs(cache.rooms) do
            local vBase = (rm.dataOff + 4) / 2
            local orig = rm.rolls and rm.baseVerts or rm.origVerts
            local ambient = rm.rollAmbient or rm.origAmbient
            if not roomActive then
                if rm.numVerts > 0 then ffi.copy(mem + rm.dataOff + 4, orig, rm.numVerts * 8) end
                i16[(rm.roomOff + 44) / 2] = ambient
            else
                -- Room ambient light (PS1 TR1: 0 = bright, 8191 = pitch black)
                local amb = ambient - math.floor(lBias * 42)
                if lPulse then
                    amb = amb + math.floor(math.sin(ph * 0.22 + rIdx) * 3200)
                end
                i16[(rm.roomOff + 44) / 2] = clamp(amb, 0, 8191)

                for v = 0, rm.numVerts - 1 do
                    local idx = v * 4
                    local ox, oy, oz, ol = orig[idx], orig[idx + 1], orig[idx + 2], orig[idx + 3]
                    local dx, dy, dz = 0, 0, 0
                    if meltAmp > 0 then
                        dx = dx + math.sin(ox * 0.0048 + oz * 0.0037 + v * 0.73) * meltAmp
                        dy = dy + math.cos(ox * 0.0039 - oy * 0.0055 + v * 0.51) * meltAmp
                        dz = dz + math.sin(oy * 0.0045 + oz * 0.0031 + v * 0.91) * meltAmp
                    end
                    if waveAmp > 0 then
                        local w1 = math.sin(ph * 0.12 + ox * 0.002 + oz * 0.002) * waveAmp
                        local w2 = math.cos(ph * 0.09 + oy * 0.003 + ox * 0.0015) * (waveAmp * 0.65)
                        dx = dx + w2
                        dy = dy + w1
                        dz = dz + w2 * 0.7
                    end
                    i16[vBase + idx]     = clamp(math.floor(ox + dx), -32000, 32000)
                    i16[vBase + idx + 1] = clamp(math.floor(oy + dy), -32000, 32000)
                    i16[vBase + idx + 2] = clamp(math.floor(oz + dz), -32000, 32000)

                    -- Preserve the wider shade range observed at Lara's Home
                    -- for rolls while keeping the original slider response.
                    local vl = ol + math.floor(lBias * 0.85)
                    if lPulse then
                        vl = vl + math.floor(math.sin(ph * 0.25 + ox * 0.003 + oz * 0.003) * 52)
                    end
                    i16[vBase + idx + 3] = clamp(vl, 0, rm.rolls and 255 or 127)
                end
            end
        end
        ts.wasRoomActive = roomActive
    end

    local meshActive = (ts.laraWarp > 0 or ts.headScale ~= 100 or ts.propWarp > 0)
    if meshActive or ts.wasMeshActive then
        local laraAmp = ts.laraWarp / 100.0
        local headMul = ts.headScale / 100.0
        local propAmp = ts.propWarp / 100.0
        for _, ms in pairs(cache.meshes) do
            local vBase = (ms.meshOff + 12) / 2
            local orig = ms.rolls and ms.baseVerts or ms.origVerts
            local isLara = (ms.idx <= 14)
            local isHead = (ms.idx == 14)
            if not meshActive then
                writeTr1XYZ(mem,ms,orig)
            elseif isLara then
                local lMax = laraAmp * 55.0
                for v = 0, ms.numVerts - 1 do
                    local idx = v * 4
                    local ox, oy, oz = orig[idx], orig[idx + 1], orig[idx + 2]
                    if isHead and headMul ~= 1.0 then
                        ox = clamp(math.floor(ox * headMul), -4000, 4000)
                        oy = clamp(math.floor(oy * headMul), -4000, 4000)
                        oz = clamp(math.floor(oz * headMul), -4000, 4000)
                    end
                    if lMax > 0 then
                        local w = math.sin(ph * 0.16 + v * 0.6 + ms.idx * 0.4) * lMax
                        i16[vBase + idx]     = clamp(math.floor(ox + w), -32000, 32000)
                        i16[vBase + idx + 1] = clamp(math.floor(oy * (1.0 + laraAmp * 0.6) + w * 0.5), -32000, 32000)
                        i16[vBase + idx + 2] = clamp(math.floor(oz - w * 0.7), -32000, 32000)
                    else
                        i16[vBase + idx]     = ox
                        i16[vBase + idx + 1] = oy
                        i16[vBase + idx + 2] = oz
                    end
                end
            else
                local pMax = propAmp * 65.0
                if pMax > 0 then
                    for v = 0, ms.numVerts - 1 do
                        local idx = v * 4
                        local ox, oy, oz = orig[idx], orig[idx + 1], orig[idx + 2]
                        local w = math.sin(ph * 0.14 + v * 0.55 + ms.idx * 0.9) * pMax
                        local w2 = math.cos(ph * 0.11 + v * 0.35 + ms.idx * 0.6) * pMax
                        i16[vBase + idx]     = clamp(math.floor(ox + w), -32000, 32000)
                        i16[vBase + idx + 1] = clamp(math.floor(oy + w2 * 0.8), -32000, 32000)
                        i16[vBase + idx + 2] = clamp(math.floor(oz - w * 0.7), -32000, 32000)
                    end
                else
                    writeTr1XYZ(mem,ms,orig)
                end
            end
        end
        ts.wasMeshActive = meshActive
    end
end

-- =========================================================================
-- DEAD OR ALIVE (SLUS_006.06) SURGICAL 3D FIGHTER, SKELETON & ARENA ENGINE
-- 100% Crash-Proof: Dynamically reads verified P1 (0x102868), P2 (0x102DA0),
-- and Skeletal Rig (u32[0x05DCC8]) descriptors across ALL fighters & stages!
-- =========================================================================
local function isDoaGpuActive()
    local ds = state.doaSliders
    return ds ~= nil and (ds.lightBias ~= 0 or ds.arenaWave ~= 0 or ds.neonLights ~= 0)
end

local function scanDoaFighterTable(mem, u32, i16, tableOff, seenGlobal)
    local banks = {}
    local totalVerts = 0
    -- Pass 1: gather all valid w0 vertex pointers & exact w4 end boundaries from the 28-slot descriptor table!
    local ordered = {}
    local metaByOff = {}
    local allW4 = {}
    for slot = 0, 27 do
        local eOff = tableOff + slot * 0x18
        if eOff + 20 >= RAM_SIZE then break end
        local ptr = u32[eOff / 4]
        local w4 = u32[(eOff + 16) / 4]
        if w4 >= 0x80100000 and w4 < 0x801FFFF0 and bit.band(w4, 3) == 0 then
            table.insert(allW4, bit.band(w4, 0x1FFFFF))
        end
        if ptr >= 0x80100000 and ptr < 0x801FFFF0 and bit.band(ptr, 3) == 0 then
            local vOff = bit.band(ptr, 0x1FFFFF)
            if not metaByOff[vOff] and not seenGlobal[vOff] then
                metaByOff[vOff] = { off = vOff }
                table.insert(ordered, metaByOff[vOff])
            end
        end
    end

    -- Pass 2: compute EXACT hardware vertex count per bank (strictly stopping at next w4 header / 0x00000042 magic!)
    for _, item in ipairs(ordered) do
        local vOff = item.off
        local exactEnd = nil
        for _, w4Off in ipairs(allW4) do
            if w4Off > vOff and (w4Off - vOff) <= 480 * 8 then
                if not exactEnd or w4Off < exactEnd then exactEnd = w4Off end
            end
        end
        local cnt = 0
        if exactEnd then
            cnt = math.floor((exactEnd - vOff) / 8)
        else
            -- Tail bank (no following w4): strictly stop at 0x00000042 mesh header magic or invalid SVECTOR, plus 2-vert margin
            local vBase = vOff / 2
            while cnt < 400 and (vOff + cnt * 8 + 8) < RAM_SIZE do
                if u32[(vOff + cnt * 8) / 4] == 0x00000042 then break end
                local x = i16[vBase + cnt * 4]
                local y = i16[vBase + cnt * 4 + 1]
                local z = i16[vBase + cnt * 4 + 2]
                local p = i16[vBase + cnt * 4 + 3]
                if p ~= 0 or math.abs(x) > 2800 or math.abs(y) > 2800 or math.abs(z) > 2800
                    or (x == 0 and y == 0 and z == 0) then
                    break
                end
                cnt = cnt + 1
            end
            cnt = math.max(0, cnt - 2)
        end
        if cnt >= 6 then
            seenGlobal[vOff] = true
            local origVerts = ffi.new('int16_t[?]', cnt * 4)
            local baseVerts = ffi.new('int16_t[?]', cnt * 4)
            ffi.copy(origVerts, mem + vOff, cnt * 8)
            ffi.copy(baseVerts, mem + vOff, cnt * 8)
            table.insert(banks, {
                off = vOff,
                numVerts = cnt,
                origVerts = origVerts,
                baseVerts = baseVerts,
                role = 'limb',
            })
            totalVerts = totalVerts + cnt
        end
    end
    local nb = #banks
    for i = 1, nb do
        -- The game animates the first 32 vertices of the main fighter model.
        -- Sliders, legacy loops, seeded edits and resets must agree on this
        -- boundary even before the first seeded edit has been applied.
        banks[i].skip = i == 1 and banks[i].numVerts >= 96 and 32 or 0
        if i == 1 then
            banks[i].role = 'body'
        elseif nb >= 4 and i == nb then
            banks[i].role = 'hair'
        else
            banks[i].role = 'limb'
        end
    end
    return banks, totalVerts
end

local function ensureDoaCache()
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local i16 = ffi.cast('int16_t*', mem)

    -- Fast key check from P1/P2 table heads & skeletal rig pointer
    local p1Head = u32[0x102868 / 4]
    local p1Tail = u32[(0x102868 + 0x18 * 6) / 4]
    local p2Head = u32[0x102DA0 / 4]
    local p2Tail = u32[(0x102DA0 + 0x18 * 6) / 4]
    local skelPtr = u32[0x05DCC8 / 4]

    local key = string.format('%x:%x:%x:%x:%x', p1Head, p1Tail, p2Head, p2Tail, skelPtr)
    if state.doaCache.key == key and (state.doaCache.p1VertTotal + state.doaCache.p2VertTotal) >= 60
        and (#state.doaCache.skelBones > 0 or skelPtr == 0) then
        return true
    end

    -- Verify we actually have valid DOA fighter mesh descriptors loaded (not BIOS/menu/other game)
    if not (p1Head >= 0x80100000 and p1Head < 0x801FFFF0) and not (p2Head >= 0x80100000 and p2Head < 0x801FFFF0) then
        return false
    end

    local seen = {}
    local p1Banks, p1Total = scanDoaFighterTable(mem, u32, i16, 0x102868, seen)
    local p2Banks, p2Total = scanDoaFighterTable(mem, u32, i16, 0x102DA0, seen)
    if (p1Total + p2Total) < 60 then
        return false
    end

    -- Parse live skeletal joint proportion table (dynamically pointed to by u32[0x05DCC8])
    local skelBones = {}
    if skelPtr >= 0x80080000 and skelPtr < 0x801FFFF0 and bit.band(skelPtr, 3) == 0 then
        local sOff = bit.band(skelPtr, 0x1FFFFF)
        local zeroRun = 0
        for k = 0, 255 do
            local bOff = sOff + k * 8
            if bOff + 8 >= RAM_SIZE then break end
            local bi = bOff / 2
            local x, y, z, p = i16[bi], i16[bi + 1], i16[bi + 2], i16[bi + 3]
            if p ~= 0 or math.abs(x) > 2500 or math.abs(y) > 2500 or math.abs(z) > 2500 then
                break
            end
            if x == 0 and y == 0 and z == 0 then
                zeroRun = zeroRun + 1
                if zeroRun > 8 then break end
            else
                zeroRun = 0
                table.insert(skelBones, { off = bOff, ox = x, oy = y, oz = z, bx = x, by = y, bz = z })
            end
        end
    end

    local previous = state.doaCache
    state.doaCache = {
        key = key,
        p1Banks = p1Banks,
        p2Banks = p2Banks,
        p1VertTotal = p1Total,
        p2VertTotal = p2Total,
        skelPtr = skelPtr,
        skelBones = skelBones,
    }
    if previous.recoverRolls then previous.recoverRolls(previous,state.doaCache) end
    return true
end

function resetDoaSlidersState()
    local ds = state.doaSliders
    ds.active = false
    ds.dirty = false
    ds.wasGeomActive = false
    ds.phase = 0
    ds.gpuPhase = 0
    ds.p1Warp = 0
    ds.p2Warp = 0
    ds.skelStretch = 0
    ds.bodyScale = 100
    ds.limbScale = 100
    ds.lightBias = 0
    ds.arenaWave = 0
    ds.neonLights = 0
end

local function restoreDoaGeometry()
    state.doaLive.enabled = false
    state.doaLive.modes = {}
    resetDoaSlidersState()
    local cache = state.doaCache
    if not cache or (cache.p1VertTotal + cache.p2VertTotal == 0) then return false end
    if cache.validateRolls and not cache.validateRolls(cache) then return false end
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    for _, list in ipairs({ cache.p1Banks, cache.p2Banks }) do
        for _, bk in ipairs(list) do
            if bk.numVerts > 0 and (not cache.rollKey or cache.legacyTouched or bk.rolled) then
                local skip = bk.skip
                ffi.copy(mem + bk.off + skip*8, bk.origVerts + skip*4, (bk.numVerts-skip)*8)
                ffi.copy(bk.baseVerts, bk.origVerts, bk.numVerts * 8)
                bk.rolled = nil
            end
        end
    end
    if cache.rollKey and not cache.legacyTouched then return true end
    for _, bn in ipairs(cache.skelBones) do
        local bi = bn.off / 2
        i16[bi] = bn.ox; i16[bi + 1] = bn.oy; i16[bi + 2] = bn.oz
        bn.bx = bn.ox; bn.by = bn.oy; bn.bz = bn.oz
    end
    cache.legacyTouched = nil
    return true
end

local function applyDoaGlitch(mode, strength, phase, stackMode)
    local guard = state.doaCache.validateRolls
    if guard and not guard(state.doaCache) then return false, 'Dead or Alive match changed.' end
    if not ensureDoaCache() then
        return false, 'Dead or Alive fighters not loaded yet (enter a fight or Training arena first!)'
    end
    local cache = state.doaCache
    cache.legacyTouched = true
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    strength = clamp(tonumber(strength) or 58, 1, 100)
    phase = tonumber(phase) or 0
    local isLiveLoop = (phase > 0)
    local shouldStack = (not isLiveLoop) and (stackMode ~= false)
    local amp = strength / 100.0

    if mode == 'skeleton_snap' then
        local xorMask = (amp >= 0.65) and 0x01C0 or 0x00E0
        local touched = 0
        for idx, bn in ipairs(cache.skelBones) do
            local bi = bn.off / 2
            local sx = shouldStack and bn.bx or bn.ox
            local sy = shouldStack and bn.by or bn.oy
            local sz = shouldStack and bn.bz or bn.oz
            local h = bit.band(idx * 2654435761, 0xFF)
            local nx, ny, nz = sx, sy, sz
            if h < math.floor(amp * 230) then
                if (h % 3) == 0 then
                    nx, ny, nz = -sz, sx, sy -- snapped joint axis permutation!
                else
                    nx = rotBitI16(sx, xorMask, 0x001F, -2100, 2100)
                    ny = rotBitI16(sy, bit.rshift(xorMask, 1), 0x001F, -2100, 2100)
                    nz = rotBitI16(sz, xorMask, 0x001F, -2100, 2100)
                end
                i16[bi] = clamp(nx, -2100, 2100); i16[bi + 1] = clamp(ny, -2100, 2100); i16[bi + 2] = clamp(nz, -2100, 2100)
                if shouldStack then bn.bx = i16[bi]; bn.by = i16[bi + 1]; bn.bz = i16[bi + 2] end
                touched = touched + 1
            end
        end
        return true, touched
    elseif mode == 'fighters_bitrot' then
        local xorMask = (amp >= 0.65) and 0x0180 or 0x00C0
        local dropMask = 0x001F
        local stride = math.max(1, math.floor(amp * 6))
        local touched = 0
        for fIdx, list in ipairs({ cache.p1Banks, cache.p2Banks }) do
            for bIdx, bk in ipairs(list) do
                local vBase = bk.off / 2
                local src = shouldStack and bk.baseVerts or bk.origVerts
                local nv = bk.numVerts
                for v = bk.skip, nv - 1 do
                    local idx = v * 4
                    local h = bit.band(v * 2654435761 + bIdx * 374761393 + fIdx * 97, 0xFF)
                    if h < math.floor(amp * 215) then
                        local nx, ny, nz = src[idx], src[idx + 1], src[idx + 2]
                        if (h % 4) == 0 and nv > 3 then
                            local sv = ((v + stride + (h % 5)) % nv) * 4
                            nx, ny, nz = src[sv], src[sv + 1], src[sv + 2]
                        else
                            nx = rotBitI16(nx, xorMask, dropMask, -2200, 2200)
                            ny = rotBitI16(ny, bit.rshift(xorMask, 1), dropMask, -2200, 2200)
                            nz = rotBitI16(nz, xorMask, dropMask, -2200, 2200)
                        end
                        i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                        if shouldStack then bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz end
                        touched = touched + 1
                    end
                end
            end
        end
        return true, touched
    elseif mode == 'skeleton_wave' or mode == 'skeleton_melt' then
        local maxD = math.floor(amp * 420)
        local touched = 0
        for idx, bn in ipairs(cache.skelBones) do
            local bi = bn.off / 2
            local sx = isLiveLoop and bn.bx or (shouldStack and bn.bx or bn.ox)
            local sy = isLiveLoop and bn.by or (shouldStack and bn.by or bn.oy)
            local sz = isLiveLoop and bn.bz or (shouldStack and bn.bz or bn.oz)
            if isLiveLoop or mode == 'skeleton_wave' then
                local w1 = math.sin(phase * 0.14 + idx * 0.52) * maxD
                local w2 = math.cos(phase * 0.11 + idx * 0.37) * (maxD * 0.75)
                local w3 = math.sin(phase * 0.17 - idx * 0.41) * (maxD * 0.65)
                i16[bi]     = clamp(math.floor(sx + w1), -2100, 2100)
                i16[bi + 1] = clamp(math.floor(sy + w2), -2100, 2100)
                i16[bi + 2] = clamp(math.floor(sz + w3), -2100, 2100)
            else
                local nx = clamp(sx + randInt(-maxD, maxD), -2100, 2100)
                local ny = clamp(sy + randInt(-maxD, maxD), -2100, 2100)
                local nz = clamp(sz + randInt(-maxD, maxD), -2100, 2100)
                i16[bi] = nx; i16[bi + 1] = ny; i16[bi + 2] = nz
                if shouldStack then bn.bx = nx; bn.by = ny; bn.bz = nz end
            end
            touched = touched + 1
        end
        return true, touched
    end

    local lists = {}
    if mode == 'p1_melt' or mode == 'p1_wave' or mode == 'p1_spike' then
        lists = { cache.p1Banks }
    elseif mode == 'p2_melt' or mode == 'p2_wave' or mode == 'p2_spike' then
        lists = { cache.p2Banks }
    else
        lists = { cache.p1Banks, cache.p2Banks }
    end

    local touched = 0
    if mode == 'giant_limbs' then
        local scale = shouldStack and (1.28 + amp * 0.42) or (1.55 + amp * 1.45)
        for _, list in ipairs(lists) do
            for _, bk in ipairs(list) do
                if bk.role == 'limb' then
                    local vBase = bk.off / 2
                    local src = shouldStack and bk.baseVerts or bk.origVerts
                    for v = 0, bk.numVerts - 1 do
                        local idx = v * 4
                        local nx = clamp(math.floor(src[idx] * scale), -2200, 2200)
                        local ny = clamp(math.floor(src[idx + 1] * scale), -2200, 2200)
                        local nz = clamp(math.floor(src[idx + 2] * scale), -2200, 2200)
                        i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                        if shouldStack then bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz end
                    end
                    touched = touched + bk.numVerts
                end
            end
        end
        return true, touched
    end

    local maxD = math.floor(amp * 145)
    local isSpike = (mode == 'fighters_spike' or mode == 'p1_spike' or mode == 'p2_spike')
    local isWave = isLiveLoop or (mode == 'fighters_wave' or mode == 'p1_wave' or mode == 'p2_wave')
    for fIdx, list in ipairs(lists) do
        for bIdx, bk in ipairs(list) do
            local vBase = bk.off / 2
            local src = isLiveLoop and bk.baseVerts or (shouldStack and bk.baseVerts or bk.origVerts)
            for v = bk.skip, bk.numVerts - 1 do
                local idx = v * 4
                local ox, oy, oz = src[idx], src[idx + 1], src[idx + 2]
                if isWave then
                    local w1 = math.sin(phase * 0.16 + v * 0.45 + bIdx * 0.8 + fIdx * 1.7) * maxD
                    local w2 = math.cos(phase * 0.12 + v * 0.31 - bIdx * 0.6) * (maxD * 0.72)
                    i16[vBase + idx]     = clamp(math.floor(ox + w1), -2200, 2200)
                    i16[vBase + idx + 1] = clamp(math.floor(oy + w2), -2200, 2200)
                    i16[vBase + idx + 2] = clamp(math.floor(oz - w1 * 0.7), -2200, 2200)
                elseif isSpike then
                    if (v % 3) == 0 then
                        local nx = clamp(ox + randInt(-maxD * 2, maxD * 2), -2200, 2200)
                        local ny = clamp(oy + randInt(-maxD * 2, maxD * 2), -2200, 2200)
                        local nz = clamp(oz + randInt(-maxD * 2, maxD * 2), -2200, 2200)
                        i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                        if shouldStack then bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz end
                    end
                else
                    local nx = clamp(ox + randInt(-maxD, maxD), -2200, 2200)
                    local ny = clamp(oy + randInt(-maxD, maxD), -2200, 2200)
                    local nz = clamp(oz + randInt(-maxD, maxD), -2200, 2200)
                    i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                    if shouldStack then bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz end
                end
            end
            touched = touched + bk.numVerts - bk.skip
        end
    end
    return true, touched
end

function tickDoaLiveLoop()
    local dl = state.doaLive
    if not dl.enabled then return end
    if (state.frameCount % 2) ~= 0 then return end
    local anyActive = false
    for modeName, cfg in pairs(dl.modes) do
        anyActive = true
        cfg.tick = (cfg.tick or 0) + (cfg.speed or 1.2)
        applyDoaGlitch(modeName, cfg.strength or 60, cfg.tick, true)
    end
    if not anyActive then dl.enabled = false end
end

function setDoaSliders(p1Warp, p2Warp, skelStretch, bodyScale, limbScale, lightBias, arenaWave, neonLights)
    local ds = state.doaSliders
    if p1Warp ~= nil then ds.p1Warp = clamp(math.floor(p1Warp), 0, 100) end
    if p2Warp ~= nil then ds.p2Warp = clamp(math.floor(p2Warp), 0, 100) end
    if skelStretch ~= nil then ds.skelStretch = clamp(math.floor(skelStretch), 0, 100) end
    if bodyScale ~= nil then ds.bodyScale = clamp(math.floor(bodyScale), 40, 200) end
    if limbScale ~= nil then ds.limbScale = clamp(math.floor(limbScale), 50, 260) end
    if lightBias ~= nil then ds.lightBias = clamp(math.floor(lightBias), -100, 100) end
    if arenaWave ~= nil then ds.arenaWave = (tonumber(arenaWave) or 0) ~= 0 and 1 or 0 end
    if neonLights ~= nil then ds.neonLights = (tonumber(neonLights) or 0) ~= 0 and 1 or 0 end
    ds.active = (ds.p1Warp > 0 or ds.p2Warp > 0 or ds.skelStretch > 0
        or ds.bodyScale ~= 100 or ds.limbScale ~= 100
        or ds.lightBias ~= 0 or ds.arenaWave ~= 0 or ds.neonLights ~= 0)
    ds.dirty = true
end

function tickDoaSliders(only)
    local ds = state.doaSliders
    if not ds.active and not ds.dirty then return end
    local geomActive = (ds.p1Warp > 0 or ds.p2Warp > 0 or ds.skelStretch > 0
        or ds.bodyScale ~= 100 or ds.limbScale ~= 100)
    local needsAnim = (ds.p1Warp > 0 or ds.p2Warp > 0 or ds.skelStretch > 0)
    if not only and not ds.dirty and (not needsAnim or (state.frameCount % 2) ~= 0) then return end
    if only and not geomActive then return end
    if not geomActive and not ds.wasGeomActive then
        ds.dirty = false
        return
    end
    local guard = state.doaCache.validateRolls
    if guard and not guard(state.doaCache) then return end
    if not ensureDoaCache() then return end

    local cache = state.doaCache
    if not only then cache.legacyTouched = true end
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    if needsAnim and not only then ds.phase = ds.phase + 1 end
    local ph = ds.phase
    if not only then ds.dirty = false end

    if not geomActive then
        for _, list in ipairs({ cache.p1Banks, cache.p2Banks }) do
            for _, bk in ipairs(list) do
                if bk.numVerts > 0 then
                    local skip = bk.skip
                    local source = bk.rolled and bk.baseVerts or bk.origVerts
                    ffi.copy(mem + bk.off + skip*8, source + skip*4, (bk.numVerts-skip)*8)
                end
            end
        end
        for _, bn in ipairs(cache.skelBones) do
            local bi = bn.off / 2
            i16[bi] = bn.ox; i16[bi + 1] = bn.oy; i16[bi + 2] = bn.oz
        end
        ds.wasGeomActive = false
        return
    end

    local bodyMul = ds.bodyScale / 100.0
    local limbMul = ds.limbScale / 100.0
    local function applyFighterBanks(banks, warpVal, seedOff)
        local wAmp = (warpVal / 100.0) * 145.0
        for bIdx, bk in ipairs(banks) do
            if only and bIdx == #banks then break end
            local vBase = bk.off / 2
            local orig = bk.rolled and bk.baseVerts or bk.origVerts
            local skip = bk.skip
            local scale = clamp(bodyMul * ((bk.role == 'limb') and limbMul or 1.0), 0.35, 2.55)
            if scale == 1.0 and wAmp == 0 then
                ffi.copy(mem + bk.off + skip*8, orig + skip*4, (bk.numVerts-skip)*8)
            else
                for v = skip, bk.numVerts - 1 do
                    local idx = v * 4
                    local ox = orig[idx] * scale
                    local oy = orig[idx + 1] * scale
                    local oz = orig[idx + 2] * scale
                    if wAmp > 0 then
                        local w1 = math.sin(ph * 0.16 + v * 0.45 + bIdx * 0.7 + seedOff) * wAmp
                        local w2 = math.cos(ph * 0.12 + v * 0.33 - bIdx * 0.5 + seedOff) * (wAmp * 0.72)
                        ox = ox + w1
                        oy = oy + w2
                        oz = oz - w1 * 0.7
                    end
                    i16[vBase + idx]     = clamp(math.floor(ox), -2200, 2200)
                    i16[vBase + idx + 1] = clamp(math.floor(oy), -2200, 2200)
                    i16[vBase + idx + 2] = clamp(math.floor(oz), -2200, 2200)
                end
            end
        end
    end

    if only ~= 2 then applyFighterBanks(cache.p1Banks, ds.p1Warp, 0.0) end
    if only ~= 1 then applyFighterBanks(cache.p2Banks, ds.p2Warp, 2.3) end
    if only then return end

    local sAmp = (ds.skelStretch / 100.0) * 380.0
    for idx, bn in ipairs(cache.skelBones) do
        local bi = bn.off / 2
        if sAmp == 0 and bodyMul == 1.0 then
            i16[bi] = bn.ox; i16[bi + 1] = bn.oy; i16[bi + 2] = bn.oz
        else
            local bx = bn.ox * bodyMul
            local by = bn.oy * bodyMul
            local bz = bn.oz * bodyMul
            if sAmp > 0 then
                local w1 = math.sin(ph * 0.14 + idx * 0.52) * sAmp
                local w2 = math.cos(ph * 0.11 + idx * 0.37) * (sAmp * 0.75)
                local w3 = math.sin(ph * 0.17 - idx * 0.41) * (sAmp * 0.65)
                bx = bx + w1; by = by + w2; bz = bz + w3
            end
            i16[bi]     = clamp(math.floor(bx), -2100, 2100)
            i16[bi + 1] = clamp(math.floor(by), -2100, 2100)
            i16[bi + 2] = clamp(math.floor(bz), -2100, 2100)
        end
    end
    ds.wasGeomActive = true
end

-- =========================================================================
-- GERMS: NERAWARETA MACHI (SLPS_021.07) SURGICAL 3D TOWN, SKY & FOV ENGINE
-- Scan live Sony PsyQ .TMD (0x00000041) models. Seeded edits additionally
-- verify the scene request, contiguous relocated tables and face indices.
--   * archBanks  : Streaming town buildings, brutalist blocks, roads & rooms
--   * propBanks  : Blue hatchback car, NPCs, boss, arrows, office CRT & doors
--   * skyBanks   : 144-quad 3D Sky Dome hemisphere (bbox span >= 20000)
-- Plus real PS1 GTE hardware CP2C.n.h Camera FOV & GPU OT Fog/Sky shaders!
-- =========================================================================
local function isGermsGpuActive()
    local gs = state.germsSliders
    return gs and (gs.cityWave > 0 or gs.propWarp > 0 or gs.skyWarp > 0 or gs.lightBias > 0 or gs.acidFog ~= 0)
end

local function isGermsLoaded()
    local s = detectDiscSerial()
    return (s == 'SLPS_021.07')
end

local function computeGermsTmdSig(mem)
    local u32 = ffi.cast('uint32_t*', mem)
    local h = 0
    local count = 0
    for w = 0x040000 / 4, 0x1FBFC0 / 4 do
        if u32[w] == 0x00000041 then
            local flags = u32[w + 1]
            local nobj = u32[w + 2]
            if flags == 1 and nobj >= 1 and nobj <= 64 then
                local vPtr = u32[w + 3]
                local nV = u32[w + 4]
                if vPtr >= 0x80040000 and vPtr < 0x801F8000 and nV > 0 and nV <= 6000 then
                    count = count + 1
                    h = bit.band(h * 33 + w + nV * 7 + nobj * 13, 0x7FFFFFFF)
                end
            end
        end
    end
    return string.format('%d:%d', count, h), count
end

-- A streaming district can reuse the same address and vertex count. Carry
-- edits forward only on an exact descriptor and live vertex match.
local function germsBankMatches(b,mem)
    return ffi.string(mem+b.tmdAddr,12) == b.header
        and ffi.string(mem+b.objectOff,28) == b.descriptor
        and ffi.string(mem+b.off,b.numVerts*8) == (b.live or ffi.string(b.origVerts,b.numVerts*8))
end

local function ensureGermsCache(rescan)
    if not isGermsLoaded() then return false end
    local mem = getMem()
    local cache = state.germsCache
    -- A room change can start between signature scans. Never let a warm
    -- slider or loop keep writing through the old bank descriptors.
    if cache.key ~= '' then
        for _,list in ipairs({cache.archBanks,cache.propBanks,cache.skyBanks}) do
            for _,b in ipairs(list) do
                if not germsBankMatches(b,mem) then
                    cache.key = ''
                    if b.live then return false end
                    break
                end
            end
        end
    end
    -- Fast signature check (at most once every 30 frames if cache already valid)
    if not rescan and cache.key ~= '' and (cache.archVertTotal + cache.propVertTotal + cache.skyVertTotal) >= 32
        and (state.frameCount - (cache.lastScanFrame or -999)) < 30 then
        return true
    end
    local sig, cnt = computeGermsTmdSig(mem)
    cache.lastScanFrame = state.frameCount
    if cnt == 0 then return false end
    if not rescan and cache.key == sig and (cache.archVertTotal + cache.propVertTotal + cache.skyVertTotal) >= 32 then
        return true
    end

    -- Preserve existing clean backups for TMD vertex buffers that stayed in place across chunk loads!
    local prevOrig = {}
    for _, list in ipairs({ cache.archBanks, cache.propBanks, cache.skyBanks }) do
        for _, bk in ipairs(list) do
            if germsBankMatches(bk,mem) then prevOrig[bk.off] = bk end
        end
    end
    -- PCSX-Redux can apply the actual RAM one VSync after loadSaveState
    -- returns. Do not sample the outgoing scene as the restored baseline.
    if cache.pending then
        for _,b in pairs(cache.pending) do
            if not germsBankMatches(b,mem) then
                if state.frameCount-cache.pendingAt > 2 then cache.pending=nil end
                return false
            end
        end
        for off,s in pairs(cache.pending) do
            local b = {}
            for k,v in pairs(s) do b[k]=v end
            b.origVerts = ffi.new('int16_t[?]',s.numVerts*4)
            b.baseVerts = ffi.new('int16_t[?]',s.numVerts*4)
            ffi.copy(b.origVerts,s.origVerts,s.numVerts*8)
            ffi.copy(b.baseVerts,s.baseVerts,s.numVerts*8)
            prevOrig[off] = b
        end
    end

    local u32 = ffi.cast('uint32_t*', mem)
    local i16 = ffi.cast('int16_t*', mem)
    local archBanks, propBanks, skyBanks = {}, {}, {}
    local archTotal, propTotal, skyTotal = 0, 0, 0
    local seenOff = {}

    for w = 0x040000 / 4, 0x1FBFC0 / 4 do
        if u32[w] == 0x00000041 then
            local flags = u32[w + 1]
            local nobj = u32[w + 2]
            if flags == 1 and nobj >= 1 and nobj <= 64 and (w + 3 + nobj * 7) < (RAM_SIZE / 4) then
                local tmdAddr = w * 4
                local allValid = true
                for oi = 0, nobj - 1 do
                    local base = w + 3 + oi * 7
                    local vPtr = u32[base]
                    local nV = u32[base + 1]
                    local pPtr = u32[base + 4]
                    local nP = u32[base + 5]
                    if vPtr < 0x80040000 or vPtr >= 0x801F8000 or nV == 0 or nV > 6000
                        or pPtr < 0x80040000 or pPtr >= 0x801FC000 or nP > 12000 then
                        allValid = false
                        break
                    end
                    local vOff = bit.band(vPtr, 0x1FFFFF)
                    if vOff + nV * 8 > RAM_SIZE then
                        allValid = false
                        break
                    end
                end
                if allValid then
                    for oi = 0, nobj - 1 do
                        local base = w + 3 + oi * 7
                        local vOff = bit.band(u32[base], 0x1FFFFF)
                        local nV = u32[base + 1]
                        if not seenOff[vOff] then
                            seenOff[vOff] = true
                            local bk = prevOrig[vOff]
                            if not bk or bk.numVerts ~= nV or bk.objectOff ~= base*4 then
                                local origV = ffi.new('int16_t[?]', nV * 4)
                                local baseV = ffi.new('int16_t[?]', nV * 4)
                                ffi.copy(origV, mem + vOff, nV * 8)
                                ffi.copy(baseV, mem + vOff, nV * 8)
                                -- Compute bounding span to distinguish Sky Dome vs Architecture vs Props/Cars/NPCs
                                local minX, maxX, minY, maxY, minZ, maxZ = 32767, -32768, 32767, -32768, 32767, -32768
                                for v = 0, nV - 1 do
                                    local vx, vy, vz = origV[v * 4], origV[v * 4 + 1], origV[v * 4 + 2]
                                    if vx < minX then minX = vx end; if vx > maxX then maxX = vx end
                                    if vy < minY then minY = vy end; if vy > maxY then maxY = vy end
                                    if vz < minZ then minZ = vz end; if vz > maxZ then maxZ = vz end
                                end
                                local spanX, spanZ = maxX - minX, maxZ - minZ
                                local role = 'arch'
                                if spanX >= 20000 or spanZ >= 20000 then
                                    role = 'sky'
                                elseif tmdAddr >= 0x048000 and tmdAddr < 0x0C8000 then
                                    role = 'arch'
                                elseif nobj >= 2 or nV < 150 then
                                    role = 'prop'
                                else
                                    role = 'arch'
                                end
                                bk = {
                                    off = vOff,
                                    numVerts = nV,
                                    origVerts = origV,
                                    baseVerts = baseV,
                                    tmdAddr = tmdAddr,
                                    header = ffi.string(mem+tmdAddr,12),
                                    objectOff = base*4,
                                    descriptor = ffi.string(mem+base*4,28),
                                    role = role,
                                    cx = math.floor((minX + maxX) * 0.5),
                                    cy = math.floor((minY + maxY) * 0.5),
                                    cz = math.floor((minZ + maxZ) * 0.5),
                                }
                            end
                            if bk.role == 'sky' then
                                table.insert(skyBanks, bk); skyTotal = skyTotal + nV
                            elseif bk.role == 'prop' then
                                table.insert(propBanks, bk); propTotal = propTotal + nV
                            else
                                table.insert(archBanks, bk); archTotal = archTotal + nV
                            end
                        end
                    end
                end
            end
        end
    end

    if (archTotal + propTotal + skyTotal) < 32 then return false end
    state.germsCache = {
        key = sig,
        archBanks = archBanks,
        propBanks = propBanks,
        skyBanks = skyBanks,
        archVertTotal = archTotal,
        propVertTotal = propTotal,
        skyVertTotal = skyTotal,
        lastScanFrame = state.frameCount,
    }
    return true
end

local function setGermsGteH(val)
    local h = clamp(math.floor(val), 64, 640)
    pcall(function()
        local regs = PCSX.getRegisters()
        if regs and regs.CP2C then
            if regs.CP2C.r then
                regs.CP2C.r[26] = h
            elseif regs.CP2C.n then
                regs.CP2C.n.H = h
            end
        end
    end)
end

local function getGermsGteH()
    local ok, h = pcall(function()
        local regs = PCSX.getRegisters()
        if regs and regs.CP2C then
            if regs.CP2C.r then return tonumber(regs.CP2C.r[26]) end
            if regs.CP2C.n then return tonumber(regs.CP2C.n.H) end
        end
        return 228
    end)
    if ok and h and h >= 64 and h <= 1000 then return h end
    return 228
end

function resetGermsSlidersState()
    local gs = state.germsSliders
    if gs.wasFovActive then
        setGermsGteH(gs.origH or 228)
    end
    if gs.wasVoidActive then
        pcall(restoreDrawEnvs)
    end
    gs.active = false
    gs.dirty = false
    gs.wasGeomActive = false
    gs.wasFovActive = false
    gs.wasVoidActive = false
    gs.archMelt = 0
    gs.cityWave = 0
    gs.propWarp = 0
    gs.skyWarp = 0
    gs.lightBias = 0
    gs.fovShift = 0
    gs.acidFog = 0
    gs.giantProps = 0
end

local function restoreGermsGeometry()
    state.germsLive.enabled = false
    state.germsLive.modes = {}
    resetGermsSlidersState()
    if not isGermsLoaded() then return false end
    if state.germsCache.pending and not ensureGermsCache() then return false end
    local cache = state.germsCache
    local mem = getMem()
    local restored = false
    for _, list in ipairs({ cache.archBanks, cache.propBanks, cache.skyBanks }) do
        for _, bk in ipairs(list) do
            if bk.live and germsBankMatches(bk,mem) then
                ffi.copy(mem + bk.off, bk.origVerts, bk.numVerts * 8)
                ffi.copy(bk.baseVerts, bk.origVerts, bk.numVerts * 8)
                bk.live, bk.rolled = nil, nil
                restored = true
            end
        end
    end
    safeInvalidateCache()
    return restored
end

local function applyGermsGlitch(mode, strength, phase, stackMode)
    if not ensureGermsCache() then
        return false, 'Germs 3D scene not loaded yet (enter the office or Indenco town first!)'
    end
    local cache = state.germsCache
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    strength = clamp(tonumber(strength) or 60, 1, 100)
    local amp = strength / 100.0
    local ph = tonumber(phase) or 0
    local touched = 0
    local isAnim = (mode == 'arch_wave' or mode == 'props_wave' or mode == 'sky_wave')
    local shouldStack = (stackMode ~= false) and (not isAnim)

    if mode == 'arch_bitrot' or mode == 'arch_melt' or mode == 'arch_spike' or mode == 'arch_wave' then
        local xorMask = (amp >= 0.72) and 0x0700 or ((amp >= 0.40) and 0x0380 or 0x0180)
        local dropMask = (amp >= 0.55) and 0x00FF or 0x007F
        local stride = math.max(1, math.floor(amp * 9))
        local maxD = (mode == 'arch_spike') and math.floor(amp * 520) or math.floor(amp * 240)
        for bIdx, bk in ipairs(cache.archBanks) do
            local vBase = bk.off / 2
            local src = (shouldStack or bk.rolled) and bk.baseVerts or bk.origVerts
            local nv = bk.numVerts
            for v = 0, nv - 1 do
                local idx = v * 4
                local ox, oy, oz = src[idx], src[idx + 1], src[idx + 2]
                local nx, ny, nz = ox, oy, oz
                if mode == 'arch_bitrot' then
                    local h = bit.band(v * 2654435761 + bIdx * 374761393 + math.floor(ph) * 97, 0xFF)
                    if h < math.floor(amp * 225) then
                        if (h % 5) == 0 and nv > 6 then
                            -- Vertex-index stride misread: tears buildings into fractured PS1 origami shards!
                            local sv = ((v + stride + (h % 7)) % nv) * 4
                            nx, ny, nz = src[sv], src[sv + 1], src[sv + 2]
                        elseif (h % 4) == 1 then
                            nx = rotBitI16(ox, xorMask, dropMask, -32000, 32000)
                            nz = rotBitI16(oz, bit.rshift(xorMask, 1), dropMask, -32000, 32000)
                        elseif (h % 4) == 2 then
                            ny = rotBitI16(oy, xorMask, dropMask, -32000, 32000)
                        else
                            -- Axis-fold plane glitch
                            nx = rotBitI16(ox, bit.rshift(xorMask, 1), dropMask, -32000, 32000)
                            ny = rotBitI16(oy, 0, dropMask, -32000, 32000)
                            nz = rotBitI16(oz, xorMask, dropMask, -32000, 32000)
                        end
                        if shouldStack then
                            bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz
                        end
                    end
                elseif mode == 'arch_wave' then
                    local w1 = math.sin(ph * 0.12 + ox * 0.0022 + oz * 0.0018 + bIdx * 0.5) * (amp * 220)
                    local w2 = math.cos(ph * 0.10 + oy * 0.0032 - oz * 0.0015 + bIdx * 0.3) * (amp * 175)
                    nx = clamp(math.floor(ox + w1), -32000, 32000)
                    ny = clamp(math.floor(oy + w2), -32000, 32000)
                    nz = clamp(math.floor(oz - w1 * 0.65), -32000, 32000)
                else
                    nx = clamp(ox + randInt(-maxD, maxD), -32000, 32000)
                    ny = clamp(oy + randInt(-maxD, maxD), -32000, 32000)
                    nz = clamp(oz + randInt(-maxD, maxD), -32000, 32000)
                    if shouldStack then
                        bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz
                    end
                end
                i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
            end
            bk.live = ffi.string(mem+bk.off,bk.numVerts*8)
            touched = touched + bk.numVerts
        end

    elseif mode == 'props_fracture' or mode == 'props_melt' or mode == 'props_wave' or mode == 'giant_props' then
        local banks = (#cache.propBanks > 0) and cache.propBanks or cache.archBanks
        local scale = (mode == 'giant_props') and (1.0 + amp * 1.45) or 1.0
        local maxD = math.floor(amp * 145)
        local xorMask = (amp >= 0.6) and 0x01C0 or 0x00C0
        for bIdx, bk in ipairs(banks) do
            local vBase = bk.off / 2
            local src = (shouldStack or bk.rolled) and bk.baseVerts or bk.origVerts
            local nv = bk.numVerts
            for v = 0, nv - 1 do
                local idx = v * 4
                local ox, oy, oz = src[idx], src[idx + 1], src[idx + 2]
                local nx, ny, nz = ox, oy, oz
                if mode == 'props_fracture' then
                    local h = bit.band(v * 2246822519 + bIdx * 3266489917, 0xFF)
                    if h < math.floor(amp * 230) then
                        if (h % 3) == 0 and nv > 3 then
                            local sv = ((v + 3 + (h % 5)) % nv) * 4
                            nx, ny, nz = src[sv], src[sv + 1], src[sv + 2]
                        elseif (h % 3) == 1 then
                            nx = clamp(bk.cx + (oz - bk.cz), -32000, 32000)
                            ny = rotBitI16(oy, xorMask, 0x003F, -32000, 32000)
                            nz = clamp(bk.cz - (ox - bk.cx), -32000, 32000)
                        else
                            nx = rotBitI16(ox, xorMask, 0x003F, -32000, 32000)
                            ny = rotBitI16(oy, bit.rshift(xorMask, 1), 0x003F, -32000, 32000)
                            nz = rotBitI16(oz, xorMask, 0x003F, -32000, 32000)
                        end
                    end
                elseif mode == 'giant_props' then
                    nx = clamp(math.floor(bk.cx + (ox - bk.cx) * scale), -32000, 32000)
                    ny = clamp(math.floor(bk.cy + (oy - bk.cy) * scale), -32000, 32000)
                    nz = clamp(math.floor(bk.cz + (oz - bk.cz) * scale), -32000, 32000)
                elseif mode == 'props_wave' then
                    local w1 = math.sin(ph * 0.16 + v * 0.42 + bIdx * 0.7) * (amp * 125)
                    local w2 = math.cos(ph * 0.13 + v * 0.31 - bIdx * 0.5) * (amp * 95)
                    nx = clamp(math.floor(ox + w1), -32000, 32000)
                    ny = clamp(math.floor(oy + w2), -32000, 32000)
                    nz = clamp(math.floor(oz - w1 * 0.7), -32000, 32000)
                else
                    nx = clamp(ox + randInt(-maxD, maxD), -32000, 32000)
                    ny = clamp(oy + randInt(-maxD, maxD), -32000, 32000)
                    nz = clamp(oz + randInt(-maxD, maxD), -32000, 32000)
                end
                i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                if shouldStack then
                    bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz
                end
            end
            bk.live = ffi.string(mem+bk.off,bk.numVerts*8)
            touched = touched + bk.numVerts
        end

    elseif mode == 'sky_melt' or mode == 'sky_wave' then
        local banks = (#cache.skyBanks > 0) and cache.skyBanks or cache.archBanks
        for bIdx, bk in ipairs(banks) do
            local vBase = bk.off / 2
            local src = (shouldStack or bk.rolled) and bk.baseVerts or bk.origVerts
            for v = 0, bk.numVerts - 1 do
                local idx = v * 4
                local ox, oy, oz = src[idx], src[idx + 1], src[idx + 2]
                local w1 = math.sin(ph * 0.11 + v * 0.38 + bIdx) * (amp * 6500)
                local w2 = math.cos(ph * 0.09 + v * 0.27) * (amp * 5200)
                local nx = clamp(math.floor(ox + w1), -32700, 32700)
                local ny = clamp(math.floor(oy + w2), -32700, 32700)
                local nz = clamp(math.floor(oz - w1 * 0.75), -32700, 32700)
                i16[vBase + idx] = nx; i16[vBase + idx + 1] = ny; i16[vBase + idx + 2] = nz
                if shouldStack then
                    bk.baseVerts[idx] = nx; bk.baseVerts[idx + 1] = ny; bk.baseVerts[idx + 2] = nz
                end
            end
            bk.live = ffi.string(mem+bk.off,bk.numVerts*8)
            touched = touched + bk.numVerts
        end
    end
    return true, touched
end

function tickGermsLiveLoop()
    local gl = state.germsLive
    if not gl.enabled then return end
    if (state.frameCount % 2) ~= 0 then return end
    local anyActive = false
    for modeName, cfg in pairs(gl.modes) do
        anyActive = true
        cfg.tick = (cfg.tick or 0) + (cfg.speed or 1.2)
        applyGermsGlitch(modeName, cfg.strength or 60, cfg.tick, true)
    end
    if not anyActive then gl.enabled = false end
end

function setGermsSliders(archMelt, cityWave, propWarp, skyWarp, lightBias, fovShift, acidFog, giantProps)
    local gs = state.germsSliders
    if archMelt ~= nil then gs.archMelt = clamp(math.floor(archMelt), 0, 100) end
    if cityWave ~= nil then gs.cityWave = clamp(math.floor(cityWave), 0, 100) end
    if propWarp ~= nil then gs.propWarp = clamp(math.floor(propWarp), 0, 100) end
    if skyWarp ~= nil then gs.skyWarp = clamp(math.floor(skyWarp), 0, 100) end
    if lightBias ~= nil then gs.lightBias = clamp(math.floor(lightBias), 0, 100) end
    if fovShift ~= nil then gs.fovShift = clamp(math.floor(fovShift), -80, 80) end
    if acidFog ~= nil then gs.acidFog = (tonumber(acidFog) or 0) ~= 0 and 1 or 0 end
    if giantProps ~= nil then gs.giantProps = (tonumber(giantProps) or 0) ~= 0 and 1 or 0 end
    gs.active = (gs.archMelt > 0 or gs.cityWave > 0 or gs.propWarp > 0 or gs.skyWarp > 0
        or gs.lightBias > 0 or gs.fovShift ~= 0 or gs.acidFog ~= 0 or gs.giantProps ~= 0)
    gs.dirty = true
end

function tickGermsSliders()
    local gs = state.germsSliders
    if not gs.active and not gs.dirty then return end

    -- Restore DRAWENV cleanly when Void Smear (no_clear) turns off!
    if gs.acidFog ~= 0 then
        gs.wasVoidActive = true
    elseif gs.wasVoidActive then
        pcall(restoreDrawEnvs)
        gs.wasVoidActive = false
    end

    -- Real PS1 GTE Hardware Projection (CP2C.r[26] -> live Camera FOV / Fisheye Tunnel!)
    if gs.fovShift ~= 0 then
        if not gs.wasFovActive then
            local curH = getGermsGteH()
            gs.origH = (curH >= 120 and curH <= 400) and curH or 228
            gs.wasFovActive = true
        end
        local baseH = gs.origH or 228
        local targetH
        if gs.fovShift < 0 then
            targetH = math.floor(baseH * (1.0 + gs.fovShift / 118.0))
        else
            targetH = math.floor(baseH * (1.0 + gs.fovShift / 52.0))
        end
        setGermsGteH(targetH)
    elseif gs.wasFovActive then
        setGermsGteH(gs.origH or 228)
        gs.wasFovActive = false
    end

    -- Real PS1 Main-RAM .TMD Vertex Bit-Rot (archMelt) & Entity Fracture (giantProps) — ZERO generic sine-wave wobble!
    local geomActive = (gs.archMelt > 0 or gs.giantProps ~= 0)
    if not gs.dirty then return end
    if not geomActive and not gs.wasGeomActive then
        gs.dirty = false
        return
    end
    if not ensureGermsCache() then return end

    local cache = state.germsCache
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    gs.dirty = false

    if not geomActive then
        for _, list in ipairs({ cache.archBanks, cache.propBanks, cache.skyBanks }) do
            for _, bk in ipairs(list) do
                if bk.live and germsBankMatches(bk,mem) then
                    ffi.copy(mem+bk.off, bk.rolled and bk.baseVerts or bk.origVerts, bk.numVerts*8)
                    bk.live = bk.rolled and ffi.string(mem+bk.off,bk.numVerts*8) or nil
                end
            end
        end
        gs.wasGeomActive = false
        return
    end

    -- 1. Architecture & Rooms: TRUE PS1 BIT-PLANE DROP, XOR FOLD & VERTEX-INDEX STRIDE MISREAD!
    local rotAmp = gs.archMelt / 100.0
    local xorMask = (rotAmp >= 0.72) and 0x0700 or ((rotAmp >= 0.40) and 0x0380 or ((rotAmp >= 0.16) and 0x0180 or 0x0080))
    local dropMask = (rotAmp >= 0.65) and 0x01FF or ((rotAmp >= 0.30) and 0x00FF or 0x003F)
    local stride = math.max(1, math.floor(rotAmp * 9))
    local probThresh = math.floor(rotAmp * 235)
    for bIdx, bk in ipairs(cache.archBanks) do
        local vBase = bk.off / 2
        local orig = bk.rolled and bk.baseVerts or bk.origVerts
        local nv = bk.numVerts
        if rotAmp == 0 then
            ffi.copy(mem + bk.off, orig, nv * 8)
        else
            for v = 0, nv - 1 do
                local idx = v * 4
                local ox, oy, oz = orig[idx], orig[idx + 1], orig[idx + 2]
                local h = bit.band(v * 2654435761 + bIdx * 374761393, 0xFF)
                local nx, ny, nz = ox, oy, oz
                if h < probThresh then
                    if rotAmp >= 0.35 and (h % 6) == 0 and nv > 6 then
                        -- Vertex-index stride misread: welds building quads to WRONG corners!
                        local sv = ((v + stride + (h % 5)) % nv) * 4
                        nx, ny, nz = orig[sv], orig[sv + 1], orig[sv + 2]
                    elseif (h % 3) == 0 then
                        nx = rotBitI16(ox, xorMask, dropMask, -32000, 32000)
                        nz = rotBitI16(oz, bit.rshift(xorMask, 1), dropMask, -32000, 32000)
                    elseif (h % 3) == 1 then
                        ny = rotBitI16(oy, xorMask, dropMask, -32000, 32000)
                    else
                        nx = rotBitI16(ox, 0, dropMask, -32000, 32000)
                        ny = rotBitI16(oy, bit.rshift(xorMask, 1), dropMask, -32000, 32000)
                        nz = rotBitI16(oz, xorMask, dropMask, -32000, 32000)
                    end
                end
                i16[vBase + idx]     = nx
                i16[vBase + idx + 1] = ny
                i16[vBase + idx + 2] = nz
            end
        end
        bk.live = ffi.string(mem+bk.off,bk.numVerts*8)
    end

    -- 2. Entity Fracture (Cars, NPCs, Bosses & Mutants): Vertex-index scramble + broken axis-swap!
    for bIdx, bk in ipairs(cache.propBanks) do
        local vBase = bk.off / 2
        local orig = bk.rolled and bk.baseVerts or bk.origVerts
        local nv = bk.numVerts
        if gs.giantProps == 0 then
            ffi.copy(mem + bk.off, orig, nv * 8)
        else
            for v = 0, nv - 1 do
                local idx = v * 4
                local ox, oy, oz = orig[idx], orig[idx + 1], orig[idx + 2]
                local h = bit.band(v * 2246822519 + bIdx * 3266489917, 0xFF)
                local nx, ny, nz = ox, oy, oz
                if (h % 4) == 0 and nv > 3 then
                    local sv = ((v + 4 + (h % 5)) % nv) * 4
                    nx = clamp(math.floor(bk.cx + (orig[sv] - bk.cx) * 1.65), -32000, 32000)
                    ny = clamp(math.floor(bk.cy + (orig[sv + 1] - bk.cy) * 1.65), -32000, 32000)
                    nz = clamp(math.floor(bk.cz + (orig[sv + 2] - bk.cz) * 1.65), -32000, 32000)
                elseif (h % 4) == 1 then
                    nx = clamp(bk.cx + (oz - bk.cz) * 1.45, -32000, 32000)
                    ny = rotBitI16(oy, 0x0180, 0x003F, -32000, 32000)
                    nz = clamp(bk.cz - (ox - bk.cx) * 1.45, -32000, 32000)
                else
                    nx = rotBitI16(ox, 0x0140, 0x003F, -32000, 32000)
                    ny = rotBitI16(oy, 0x00C0, 0x003F, -32000, 32000)
                    nz = rotBitI16(oz, 0x0140, 0x003F, -32000, 32000)
                end
                i16[vBase + idx]     = clamp(math.floor(nx), -32000, 32000)
                i16[vBase + idx + 1] = clamp(math.floor(ny), -32000, 32000)
                i16[vBase + idx + 2] = clamp(math.floor(nz), -32000, 32000)
            end
        end
        bk.live = ffi.string(mem+bk.off,bk.numVerts*8)
    end

    gs.wasGeomActive = true
end

-- =========================================================================
-- PSX CIRCUIT LAB v3.0 — ORIGINAL PS1 HARDWARE CIRCUIT-BENDING ENGINE
-- 1. Live GPU Pipeline Bender (DMA2 Ordering Table Shaders — 0% crash, ANY PS1 game!)
-- 2. GTE 3D Matrix & Motion Radar + Living LFO Memory Waves (Non-destructive + Bake)
-- 3. Modular Hardware Patchbay (SPU Audio / Joypad / RAM Motion / CPU PC -> GPU / VRAM / RAM)
-- 4. 60 FPS Direct LuaJIT VRAM Signal Bender & Hardware Silicon Mods (CD Scratch, Dither, MDEC)
-- =========================================================================
local function clampI16(v)
    if v > 32767 then return 32767 end
    if v < -32768 then return -32768 end
    return math.floor(v)
end

local function allocCircuitId()
    local id = state.circuit.nextId
    state.circuit.nextId = id + 1
    return id
end

local function restoreWaveTargets(wave)
    if not wave or not wave.targets then return end
    local mem = (wave.zone == 'scratchpad') and PCSX.getScratchPtr() or getMem()
    local maxAddr = (wave.zone == 'scratchpad') and 1022 or (RAM_SIZE - 2)
    local i16 = ffi.cast('int16_t*', mem)
    for _, t in ipairs(wave.targets) do
        if t.addr >= 0 and t.addr <= maxAddr then
            i16[t.addr / 2] = t.orig
        end
    end
    safeInvalidateCache()
end

local function restoreCableTargets(cable)
    if not cable or not cable.pairs then return end
    local mem = getMem()
    local u16 = ffi.cast('uint16_t*', mem)
    for _, pr in ipairs(cable.pairs) do
        if pr.dst >= 0 and pr.dst < RAM_SIZE - 2 then
            u16[pr.dst / 2] = pr.orig
        end
    end
    safeInvalidateCache()
end

local function applyHardwareMods()
    local hm = state.circuit.hwMods
    pcall(function()
        if PCSX.settings and PCSX.settings.emulator then
            PCSX.settings.emulator.StrictCDReadErrorRate = clamp(math.floor(hm.cdScratchRate or 0), 0, 100)
            PCSX.settings.emulator.Dither = clamp(math.floor(hm.ditherMode or 1), 0, 2)
            PCSX.settings.emulator.BnWMdec = (hm.bnwMdec == true)
        end
        if PCSX.settings and PCSX.settings.spu then
            PCSX.settings.spu.Interp = clamp(math.floor(hm.spuInterp or 2), 0, 3)
            PCSX.settings.spu.Speed = clamp((tonumber(hm.spuSpeed) or 100) / 100.0, 0.25, 2.5)
            PCSX.settings.spu.Mono = (hm.spuMono == true)
        end
    end)
end

-- ---- REAL PLAYSTATION 1 MIPS R3000A SPU HARDWARE COMMANDER (0x8000F900) ----
-- Writes ANY real PS1 SPU hardware register (0xBF801C00..0xBF801DFE) & 512KB SPU Sound RAM FIFO
-- directly through the emulated PS1 CPU bus at full 60 FPS Dynarec speed!
local SPU_STUB_OFF = 0x00F900
local SPU_MBOX_OFF = 0x00FA00
-- 100% MIPS I (PS1 R3000A) Load-Delay-Slot-Safe 34-instruction SPU Hardware Commander!
-- Every lw/lhu is separated from its consumer by >=1 independent instruction (zero hazards!).
local SPU_STUB_CODE = {
    0x3C088000, -- [0]  lui   $t0, 0x8000
    0x3508FA00, -- [1]  ori   $t0, $t0, 0xFA00  ; mailbox @ 0x8000FA00
    0x8D09FFF8, -- [2]  lw    $t1, -8($t0)      ; load heartbeat (delay!)
    0x3C0ABF80, -- [3]  lui   $t2, 0xBF80       ; [load delay]
    0x25290001, -- [4]  addiu $t1, $t1, 1       ; heartbeat++
    0xAD09FFF8, -- [5]  sw    $t1, -8($t0)      ; store heartbeat
    0x8D090000, -- [6]  lw    $t1, 0($t0)       ; load regCount (delay!)
    0x354A1C00, -- [7]  ori   $t2, $t2, 0x1C00  ; [load delay] SPU reg base 0xBF801C00
    0x1920000B, -- [8]  blez  $t1, check_sram   ; if regCount <= 0 -> [20]
    0x250B0004, -- [9]  addiu $t3, $t0, 4       ; [branch delay] entries ptr
    0x956C0000, -- [10] lhu   $t4, 0($t3)       ; loop_reg: load regOff (delay!)
    0x956D0002, -- [11] lhu   $t5, 2($t3)       ; [load delay $t4] load val (delay!)
    0x014C6021, -- [12] addu  $t4, $t2, $t4     ; [load delay $t5] $t4 = 0xBF801C00 + regOff
    0xA58D0000, -- [13] sh    $t5, 0($t4)       ; REAL PS1 SPU REGISTER WRITE!
    0x2529FFFF, -- [14] addiu $t1, $t1, -1      ; regCount--
    0x1D20FFFA, -- [15] bgtz  $t1, loop_reg     ; if > 0 -> [10]
    0x256B0004, -- [16] addiu $t3, $t3, 4       ; [branch delay] next entry
    0xAD000000, -- [17] sw    $zero, 0($t0)     ; regCount = 0
    0x00000000, -- [18] nop
    0x00000000, -- [19] nop
    0x8D09FFFC, -- [20] lw    $t1, -4($t0)      ; check_sram: load sramBurstLen (delay!)
    0x3C0ABF80, -- [21] lui   $t2, 0xBF80       ; [load delay]
    0x19200009, -- [22] blez  $t1, exit         ; if <= 0 -> [32]
    0x354A1DA8, -- [23] ori   $t2, $t2, 0x1DA8  ; [branch delay] SPU Data FIFO 0xBF801DA8
    0x250B0100, -- [24] addiu $t3, $t0, 0x100   ; burst data @ 0x8000FB00
    0x956C0000, -- [25] lhu   $t4, 0($t3)       ; loop_sram: load sample (delay!)
    0x256B0002, -- [26] addiu $t3, $t3, 2       ; [load delay $t4] ptr += 2
    0xA54C0000, -- [27] sh    $t4, 0($t2)       ; REAL PS1 SPU SOUND RAM FIFO WRITE!
    0x2529FFFF, -- [28] addiu $t1, $t1, -1
    0x1D20FFFB, -- [29] bgtz  $t1, loop_sram    ; if > 0 -> [25]
    0x00000000, -- [30] nop                     ; [branch delay]
    0xAD00FFFC, -- [31] sw    $zero, -4($t0)    ; sramBurstLen = 0
    0x03E00008, -- [32] jr    $ra               ; exit
    0x00000000, -- [33] nop
}

local function uninstallSpuMipsHook()
    local sh = state.circuit.spuHook
    if sh.synSound then
        pcall(function() sh.synSound:stop() end)
        sh.synSound = nil
    end
    if sh.installed and sh.hookAddr >= 0x010000 and sh.hookAddr < RAM_SIZE - 4 then
        local u32 = ffi.cast('uint32_t*', getMem())
        u32[sh.hookAddr / 4] = sh.origIns
        u32[SPU_MBOX_OFF / 4] = 0
        u32[(SPU_MBOX_OFF - 4) / 4] = 0
        safeInvalidateCache()
    end
    sh.installed = false
    sh.hookAddr = 0
    sh.origIns = 0
    state.circuit.telemetry.spuCmdTicks = 0
end

local function ensureSpuMipsHook()
    local sh = state.circuit.spuHook
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local jumpIns = 0x08003E40 -- j 0x8000F900

    -- Verify existing hook is still intact
    if sh.installed and sh.hookAddr >= 0x010000 then
        if u32[sh.hookAddr / 4] == jumpIns then
            state.circuit.telemetry.spuCmdTicks = u32[(SPU_MBOX_OFF - 8) / 4]
            return true
        end
        sh.installed = false
    end

    -- Find a clean 60Hz `jr $ra; nop` epilogue right after dma2KickPc (auto-discovered from HWEvents DMAStart!)
    local kickPc = state.circuit.telemetry.dma2KickPc or 0
    local searchStart = 0
    if kickPc >= 0x80010000 and kickPc < 0x801F0000 then
        searchStart = bit.band(kickPc, 0x1FFFFC)
    else
        -- Fallback scan for PsyQ DrawOTag `sw $rt, 0x10a8($rs)` in user code!
        for off = 0x010000, 0x0B0000, 4 do
            local ins = u32[off / 4]
            if bit.rshift(ins, 26) == 0x2B and bit.band(ins, 0xFFFF) == 0x10A8 then
                searchStart = off
                break
            end
        end
    end
    if searchStart == 0 then return false end

    local hookOff = 0
    for step = 0, 48 do
        local off = searchStart + step * 4
        if off < RAM_SIZE - 8 then
            if u32[off / 4] == 0x03E00008 and u32[(off + 4) / 4] == 0x00000000 then
                hookOff = off
                break
            end
        end
    end
    if hookOff == 0 then return false end

    -- Write 33-instruction SPU Commander stub into unused zeroed RAM (0x8000F900)
    for i = 1, #SPU_STUB_CODE do
        u32[(SPU_STUB_OFF / 4) + (i - 1)] = SPU_STUB_CODE[i]
    end
    u32[(SPU_MBOX_OFF - 8) / 4] = 0 -- heartbeat
    u32[(SPU_MBOX_OFF - 4) / 4] = 0 -- sramBurstLen
    u32[SPU_MBOX_OFF / 4] = 0       -- count

    sh.origIns = u32[hookOff / 4]
    sh.hookAddr = hookOff
    u32[hookOff / 4] = jumpIns
    sh.installed = true
    state.circuit.telemetry.spuCmdTicks = 0
    safeInvalidateCache()
    return true
end

local function queueSpuRegWrites(cmds)
    if not cmds or #cmds == 0 then return end
    if not ensureSpuMipsHook() then return end
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local u16 = ffi.cast('uint16_t*', mem)
    local n = math.min(#cmds, 60)
    for i = 1, n do
        local base16 = (SPU_MBOX_OFF + 4 + (i - 1) * 4) / 2
        u16[base16]     = bit.band(cmds[i][1], 0x03FE)
        u16[base16 + 1] = bit.band(cmds[i][2], 0xFFFF)
    end
    u32[SPU_MBOX_OFF / 4] = n
end

local function restoreCleanSpuRegs()
    if state.circuit.spuHook.installed then
        queueSpuRegWrites({
            { 0x190, 0x0000 }, { 0x192, 0x0000 }, -- PMON off
            { 0x194, 0x0000 }, { 0x196, 0x0000 }, -- NON off
            { 0x198, 0x0000 }, { 0x19A, 0x0000 }, -- EON off
            { 0x184, 0x0000 }, { 0x186, 0x0000 }, -- Reverb out 0
        })
    end
end

local function restoreDrawEnvs()
    local envs = state.circuit.radar.drawEnvs
    if not envs or #envs == 0 then return end
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    for _, env in ipairs(envs) do
        local w = env.off / 4
        if w >= 2 and w < (RAM_SIZE / 4) - 10 then
            u32[w - 2] = env.origIsbgWord
            u32[w - 1] = env.origTagWord
            u32[w + 2] = env.origE5
            u32[w + 4] = env.origE2
            u32[w + 6] = env.origClear0
            u32[w + 7] = env.origClear1
            u32[w + 8] = env.origClear2
        end
    end
    safeInvalidateCache()
end

local function ensureDrawEnvsFound()
    local r = state.circuit.radar
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    -- Verify cached entries still have E3/E4 at env.off
    if r.drawEnvs and #r.drawEnvs > 0 then
        local ok = true
        for _, env in ipairs(r.drawEnvs) do
            local w = env.off / 4
            if bit.rshift(u32[w], 24) ~= 0xE3 or bit.rshift(u32[w + 1], 24) ~= 0xE4 then
                ok = false; break
            end
        end
        if ok then return r.drawEnvs end
    end
    -- Scan PS1 RAM for Sony PsyQ DR_ENV blocks: E3, E4, E5, E1, E2, E6, (02 or 00)
    local found = {}
    for w = 0x4000, 0x7FFC0 do
        local w0 = u32[w]
        if bit.rshift(w0, 24) == 0xE3 and bit.band(w0, 0x00F00000) == 0 then
            local w1 = u32[w + 1]
            if bit.rshift(w1, 24) == 0xE4 and bit.band(w1, 0x00F00000) == 0 then
                local w2 = u32[w + 2]
                local w3 = u32[w + 3]
                local w4 = u32[w + 4]
                if bit.rshift(w2, 24) == 0xE5 and bit.rshift(w3, 24) == 0xE1 and bit.rshift(w4, 24) == 0xE2 then
                    local x1 = bit.band(w0, 0x3FF)
                    local y1 = bit.band(bit.rshift(w0, 10), 0x1FF)
                    local x2 = bit.band(w1, 0x3FF) + 1
                    local y2 = bit.band(bit.rshift(w1, 10), 0x1FF) + 1
                    if (x2 - x1) >= 240 and (y2 - y1) >= 160 then
                        table.insert(found, {
                            off = w * 4,
                            origIsbgWord = u32[w - 2],
                            origTagWord = u32[w - 1],
                            origE5 = w2,
                            origE2 = w4,
                            origClear0 = u32[w + 6],
                            origClear1 = u32[w + 7],
                            origClear2 = u32[w + 8],
                        })
                        if #found >= 12 then break end
                    end
                end
            end
        end
    end
    r.drawEnvs = found
    return found
end

local function tickDrawEnvHardwareBends(bends)
    local noClearB, voidSkyB, texWinB = nil, nil, nil
    for _, b in ipairs(bends) do
        if b.fx == 'no_clear' then noClearB = b
        elseif b.fx == 'void_sky' then voidSkyB = b
        elseif b.fx == 'tex_window' then texWinB = b end
    end
    if not noClearB and not voidSkyB and not texWinB then return end

    local envs = ensureDrawEnvsFound()
    if #envs == 0 then return end
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local frame = state.frameCount

    for _, env in ipairs(envs) do
        local w = env.off / 4
        if noClearB then
            local drop = (noClearB.strength >= 90) or ((frame % math.max(2, math.floor(noClearB.strength / 5))) ~= 0)
            if drop then
                -- TRUE PS1 HARDWARE NO-CLEAR: set DRAWENV.isbg = 0 AND neutralize GP0 0x02 clear command!
                u32[w - 2] = bit.band(env.origIsbgWord, 0xFFFFFF00)
                if bit.rshift(env.origClear0, 24) == 0x02 then
                    u32[w + 6] = 0x00000000 -- GP0 NOP!
                    u32[w + 7] = 0x00000000
                    u32[w + 8] = 0x00000000
                end
                state.circuit.telemetry.lastNoClearDrops = state.circuit.telemetry.lastNoClearDrops + 1
            else
                u32[w - 2] = env.origIsbgWord
                u32[w + 6] = env.origClear0
                u32[w + 7] = env.origClear1
                u32[w + 8] = env.origClear2
            end
        elseif voidSkyB then
            local amp = (voidSkyB.strength or 75) / 100.0
            local ph = voidSkyB.phase or (frame * 0.08)
            local cr = math.floor((math.sin(ph) * 0.5 + 0.5) * 255 * amp)
            local cg = math.floor((math.sin(ph + 2.094) * 0.5 + 0.5) * 255 * amp)
            local cb = math.floor((math.sin(ph + 4.188) * 0.5 + 0.5) * 255 * amp)
            local rgb24 = bit.bor(cr, bit.lshift(cg, 8), bit.lshift(cb, 16))
            -- Set isbg = 1 + update both DRAWENV r0,g0,b0 AND GP0 0x02RRGGBB!
            u32[w - 2] = bit.bor(1, bit.lshift(cr, 8), bit.lshift(cg, 16), bit.lshift(cb, 24))
            u32[w + 6] = bit.bor(0x02000000, rgb24)
            u32[w + 7] = env.origClear1
            u32[w + 8] = env.origClear2
        end

        if texWinB then
            -- TRUE PS1 HARDWARE GP0 0xE2 TEXTURE WINDOW MASK & OFFSET!
            local amp = (texWinB.strength or 65) / 100.0
            local ph = texWinB.phase or (frame * 0.08)
            local maskX = clamp(math.floor(amp * 28) + 2, 1, 31)
            local maskY = clamp(math.floor(amp * 28) + 2, 1, 31)
            local offX = bit.band(math.floor(math.sin(ph) * 16 + 16), 31)
            local offY = bit.band(math.cos(ph * 0.8) * 16 + 16, 31)
            u32[w + 4] = bit.bor(0xE2000000, maskX, bit.lshift(maskY, 5), bit.lshift(offX, 10), bit.lshift(offY, 15))
        end
    end
end

-- GT2 live geometry. Resolve relocated data from the running game. No fixed
-- disc offsets, emulated instructions, vehicle physics or collision records.
state.gt2 = (function()
    local gt = { screen = false }
    local groups = {}
    local rolls, rollBase = {}, nil
    local historyRolls = setmetatable({}, {__mode='k'})
    local sin, cos, floor = math.sin, math.cos, math.floor
    local entries = ffi.typeof('struct { int index, original, last; float bias, wave, cross; }[?]')
    local builders = {}

    -- All pointers are aligned PS1 KSEG0 addresses within the 2 MiB RAM.
    -- Remember each header word used to establish ownership of a write.
    local function word(g, addr)
        assert(addr >= 0x10000 and addr <= RAM_SIZE - 4 and addr % 4 == 0)
        local value = g.words[addr / 4]
        g.guards[addr / 4] = value
        return value
    end
    local function pointer(g, addr)
        local p = word(g, addr) - 0x80000000
        assert(p >= 0x10000 and p < RAM_SIZE and p % 4 == 0)
        return p
    end
    local function add(g, addr, bias, wave, cross)
        assert(g.n < g.limit and addr >= 0x10000 and addr <= RAM_SIZE - g.size and addr % g.size == 0)
        local t = g.targets[g.n]
        t.index = addr / g.size
        t.original = g.values[t.index]
        t.last = t.original
        t.bias, t.wave, t.cross = bias, wave, cross or 0
        g.n = g.n + 1
    end

    -- Car slots have 3 detail levels with runtime pointers to the vertices,
    -- normals and next mesh. Only edit XYZ components of the render mesh.
    local function car(g, base)
        local first = base + 0x884
        assert(word(g, base) == 0x25447 and word(g, base + 0x868) == 3)
        for lod = 0, 2 do
            local h = pointer(g, base + 0x870 + lod * 8)
            assert(h == first and h + 80 <= base + 0x5000)
            local n = bit.band(word(g, h), 0xffff)
            local v = pointer(g, h + 0x14)
            first = pointer(g, h + 0x34)
            assert(n >= 3 and n <= 512 and v == h + 80 and pointer(g, h + 0x18) == v + n * 8)
            assert(v + n * 8 <= first and first <= base + 0x5000)
            for p = v, v + n * 8 - 1, 8 do
                local i = p / 2
                local x, y, z = g.values[i], g.values[i+1], g.values[i+2]
                assert(g.values[i+3] == 0 and math.abs(x) < 12000 and math.abs(y) < 12000 and math.abs(z) < 16000)
                local a = z * 0.001
                add(g, p, x * 0.36, 1800 * sin(a), 1800 * cos(a))
                add(g, p+2, y * 1.04, z * 0.72, (x + y) * 0.88)
            end
        end
    end

    -- Each front/rear pair has a tread, side and back at each detail
    -- level. Pairs are stored as X0 Y0 Z0 Z1 X1 Y1. Only scale the radii.
    local function wheels(g, base)
        assert(word(g, base) == 0x25447 and word(g, base + 0x868) == 3)
        assert(pointer(g, base + 0x870) == base + 0x884)
        local function radius(p)
            local v = g.values[p / 2]
            assert(math.abs(v) <= 4096)
            add(g, p, v * 1.6, v * 1.52)
        end
        for _, offset in ipairs({0x48, 0x5c}) do
            for j = 0, 14, 2 do radius(base + offset + j) end
        end
        local p = base + 0x70
        for section, count in ipairs({17,17,8, 17,17,8, 9,9,4, 9,9,4, 7,7,3, 7,7,3}) do
            assert(word(g, p) == count)
            p = p + 4
            for j = 1, count do
                radius(p); radius(p+2); radius(p+8); radius(p+10)
                p = p + 12
            end
            if section % 3 == 0 then p = p + 4 end
        end
        assert(p == base + 0x868)
    end
    local function vehicles(g, build)
        for i = 0x80000 / 4, (RAM_SIZE - 0x5000) / 4 do
            if g.words[i] == 0x25447 and g.words[i + 0x870 / 4] == 0x80000884 + i * 4 then
                g.starts[#g.starts+1] = g.n
                build(g, i * 4)
            end
        end
    end
    builders.gt2_car = function(g) vehicles(g, car) end
    builders.gt2_wheels = function(g) vehicles(g, wheels) end

    -- GT-PS course descriptor, followed by relocated chunk, object and
    -- replay tables. A matching string alone never authorizes an edit.
    local function course(g)
        for i = 0x70000 / 4, (RAM_SIZE - 40) / 4 do
            if g.words[i] == 0x29232840 and g.words[i+1] == 0x502d5447 and g.words[i+2] == 0x53 then
                local p = i * 4
                word(g,p); word(g,p+4); word(g,p+8)
                local road, objects = pointer(g,p+16), pointer(g,p+24)
                local cameras, finish = pointer(g,p+28), pointer(g,p+32)
                assert(p < road and road < objects and objects < cameras and cameras < finish)
                return road, objects, cameras, finish
            end
        end
        error('Course unavailable')
    end
    local function meshes(g, road)
        local track, objects, cameras = course(g)
        local list = road and track + 12 or objects + 4
        local count = road and bit.band(word(g,track+4),0xffff) or word(g,objects)
        local finish = road and pointer(g,track+8) or cameras
        assert(count >= 2 and count <= 1024 and list + count * 4 < finish)
        if road then assert(finish <= objects) end
        assert(pointer(g,list) == list + count * 4)
        for j = 0, count - 1 do
            local chunk = pointer(g,list + j*4)
            g.starts[#g.starts+1] = g.n
            local stop = j+1 < count and pointer(g,list + (j+1)*4) or finish
            local h = road and chunk + 0xa4 or chunk
            assert(h + 68 <= stop and stop <= finish)
            if road then
                assert(pointer(g,chunk+4) == pointer(g,list + ((j-1)%count)*4))
                assert(pointer(g,chunk+8) == pointer(g,list + ((j+1)%count)*4))
            end
            local v, n = pointer(g,h), word(g,h+44)
            assert(n > 0 and n <= 1024 and v == h + (road and 68 or 88))
            assert(pointer(g,h+4) == v + 8*n and v + 8*n <= pointer(g,h+40) and pointer(g,h+40) <= stop)
            for p = v, v + n*8 - 1, 8 do
                local k = p / 2
                local x, y = g.values[k], g.values[k+1]
                assert(g.values[k+3] == 0)
                if road then
                    -- Road segments use the third component for elevation.
                    local a = (x + y) * 0.015
                    add(g, p+4, 0, 240 * sin(a), 240 * cos(a))
                else
                    add(g, p, 0, y * 0.96, y * 0.29)
                    add(g, p+2, y * 1.26, y * sin(j) * 1.5, y * cos(j) * 1.5)
                end
            end
        end
    end
    builders.gt2_road = function(g) meshes(g,true) end
    builders.gt2_scenery = function(g) meshes(g,false) end

    -- Fixed and moving replay cameras. Use the authored shot data, never
    -- the renderer's transient matrices on the emulated stack.
    local function shots(g, lens)
        local _, _, list, finish = course(g)
        local count = bit.band(word(g,list),0xffff)
        assert(count >= 2 and count <= 512 and pointer(g,list+4) == list + (count+1)*4)
        local function zoom(p)
            local f = g.values[p/2]
            assert(f > 0 and f < 16384)
            add(g,p,-f*0.12,f*0.64)
        end
        for i = 1, count do
            local p = pointer(g,list+4*i)
            local stop = i < count and pointer(g,list+4*i+4) or finish
            assert(p + 20 <= stop and stop <= finish)
            local mode, length = bit.band(word(g,p),255), stop-p
            local offset
            if mode == 1 and length == 40 then offset = 20
            elseif mode == 0 and (length == 60 or length == 84) then offset = 32
            elseif mode == 3 and (length == 64 or length == 88) then offset = 36 end
            if offset then
                if lens then
                    zoom(p+16)
                    if mode ~= 1 then zoom(p+18) end
                else
                    -- One or two points, Q16 height at +4 in each point.
                    add(g,p+offset+4,0x28000,0x28000)
                    if length == 60 or length == 64 then add(g,p+offset+20,0x28000,0x28000) end
                end
            end
        end
    end
    builders.gt2_camera = function(g) shots(g,false) end
    builders.gt2_lens = function(g) shots(g,true) end

    function gt.native(fx) return builders[fx] ~= nil end
    local function valid(g)
        if g.mem ~= getMem() then return false end
        for index, value in pairs(g.guards) do
            if g.words[index] ~= value then return false end
        end
        return true
    end
    local function release(fx, restore)
        local g = groups[fx]
        groups[fx] = nil
        if not restore or not g or not valid(g) then return end
        for i = 0, g.n-1 do
            local t = g.targets[i]
            if g.values[t.index] == t.last then g.values[t.index] = t.original end
        end
    end
    function gt.clear(restore)
        gt.holdUntil, gt.loadingUntil = nil, nil
        for fx in pairs(groups) do release(fx,restore) end
    end
    local function resolve(fx)
        local mem = getMem()
        local wide = fx == 'gt2_camera'
        local limit = (wide or fx == 'gt2_lens') and 1024 or 32768
        local g = { mem=mem, words=ffi.cast('uint32_t*',mem), guards={}, n=0, limit=limit,
            size=wide and 4 or 2, values=ffi.cast(wide and 'int32_t*' or 'int16_t*',mem),
            targets=entries(limit), starts={} }
        if not pcall(builders[fx],g) or g.n == 0 then return end
        return g
    end
    function gt.prepare(fx)
        local ss = PCSX.GPU.takeScreenShot()
        gt.screen = ss and ss.width == 320 and ss.height == 240 and tonumber(ss.bpp) == 0
        if not gt.screen then return false end
        if groups[fx] then return valid(groups[fx]) end
        local g = resolve(fx)
        if not g then return false end
        groups[fx] = g
        return true
    end

    -- Recompute from the clean baseline, never from a previously bent frame.
    -- Layers with the same target share one original and one owner per word.
    local function draw(g)
        if not gt.screen or not valid(g) then return false end
        local scale = 1 / math.max(1,g.level)
        local a, b, c = g.level*scale, g.s*scale, g.c*scale
        local values = g.values
        for i = 0, g.n-1 do
            local t = g.targets[i]
            if values[t.index] ~= t.last then return false end
            local v = floor(t.original + a*t.bias + b*t.wave + c*t.cross + 0.5)
            if g.size == 2 then v = clamp(v,-32768,32767) end
            values[t.index], t.last = v, v
        end
        return true
    end
    function gt.tick(advance)
        if gt.loadingUntil then
            if state.frameCount < gt.loadingUntil then return end
            gt.loadingUntil = nil
            -- A History frame can contain a different one-shot roll under
            -- the same animated layer. Rebind only on exact saved fields.
            for fx,g in pairs(groups) do
                if rolls[fx] and valid(g) then
                    local loaded = resolve(fx)
                    if loaded and rollBase(fx,loaded,detectDiscSerial()) == rolls[fx] then groups[fx] = loaded end
                end
            end
        end
        if not next(groups) then return end
        if gt.holdUntil and state.frameCount >= gt.holdUntil then gt.holdUntil = nil end
        for _, g in pairs(groups) do g.level, g.s, g.c, g.used = 0, 0, 0, false end
        for _, m in ipairs(state.circuit.gpuBends) do
            local g = groups[m.fx]
            if g then
                g.used = true
                if m.enabled and not gt.holdUntil then
                    if advance then m.phase = m.phase + m.speed * 0.00084 end
                    local level = m.strength / 100
                    g.level = g.level + level
                    g.s = g.s + level * sin(m.phase)
                    g.c = g.c + level * cos(m.phase)
                end
            end
        end
        for fx, g in pairs(groups) do
            if not g.used or not draw(g) then
                release(fx,true)
                for _, m in ipairs(state.circuit.gpuBends) do
                    if m.fx == fx then m.enabled = false end
                end
            end
        end
    end
    function gt.active() return next(groups) ~= nil end

    -- Save original vertices and shot data, so reloading cannot bake in a
    -- distortion. Expire an interrupted disk save even if the host disappears.
    function gt.hold(enabled)
        gt.holdUntil = enabled and gt.active() and state.frameCount + 600 or nil
        gt.tick(false)
    end
    local function baseline(cache,mem)
        local n = #cache.clean/2
        local indices = ffi.cast('const uint32_t*',cache.key)
        local values = ffi.cast('const int16_t*',mem)
        local raw = ffi.new('int16_t[?]',n)
        for i=0,n-1 do raw[i] = values[indices[i]] end
        return ffi.string(raw,n*2)
    end
    local function remember(cache, bytes)
        if bytes == cache.clean then return end
        cache.recent[#cache.recent+1] = bytes
        if #cache.recent > MAX_UNDO+1 then
            local expired = table.remove(cache.recent,1)
            -- A manually saved checkpoint uses a RAM copy, not gt.snapshot.
            -- Keep its roll only if it exactly matches a roll we produced.
            for _,anchor in pairs(state.anchors or {}) do
                if anchor.ramCopy and baseline(cache,anchor.ramCopy) == expired then
                    cache.anchors[anchor] = expired
                end
            end
        end
    end
    local function known(cache,bytes)
        if cache.clean == bytes then return true end
        for _,prior in ipairs(cache.recent) do if prior == bytes then return true end end
        for _,prior in pairs(cache.anchors) do if prior == bytes then return true end end
        return false
    end
    -- History frames can outlive the six-entry Undo cache. Keep only exact
    -- known baselines with their save slices; releasing a slice releases
    -- its reference to the variation too, without copying the save state.
    local function pinRolls(slice)
        if not next(rolls) then return end
        local mem = getMem()
        local serial = detectDiscSerial()
        for fx,cache in pairs(rolls) do
            if cache.mem == mem and cache.serial == serial then
                local bytes = baseline(cache,mem)
                if known(cache,bytes) then
                    historyRolls[slice] = historyRolls[slice] or {}
                    historyRolls[slice][fx] = {cache=cache,bytes=bytes}
                end
            end
        end
    end
    function gt.snapshot()
        local resume = gt.active() and not gt.holdUntil
        if resume then gt.hold(true) end
        local ok, slice = pcall(PCSX.createSaveState)
        if ok and slice then pinRolls(slice) end
        if resume then gt.hold(false) end
        return ok, slice
    end

    -- PCSX-Redux can finish applying a history frame after loadSaveState
    -- returns. Keep the clean baseline until we have a fresh video frame,
    -- then let draw() verify every target before resuming the live rack.
    function gt.loadHistory(slice)
        local resume = gt.active() and not gt.holdUntil
        if resume then gt.hold(true) end
        local ok, err = pcall(PCSX.loadSaveState, slice)
        if ok and err ~= false then
            for fx,saved in pairs(historyRolls[slice] or {}) do
                rolls[fx] = saved.cache
                remember(saved.cache,saved.bytes)
            end
            if resume or next(rolls) then gt.loadingUntil = state.frameCount + 2 end
        end
        if resume then gt.hold(false) end
        return ok, err
    end
    -- A one-shot roll changes the baseline underneath the existing animated
    -- rack. Share its parsed targets and never claim a second owner per word.
    local rollModes = {shred='gt2_car', torsion='gt2_car', rims='gt2_wheels',
        faults='gt2_road', sprawl='gt2_scenery'}
    local function owned(g)
        if not valid(g) then return false end
        for i=0,g.n-1 do
            local t = g.targets[i]
            if g.values[t.index] ~= t.last then return false end
        end
        return true
    end
    rollBase = function(fx, g, serial)
        local indices = ffi.new('uint32_t[?]',g.n)
        local current = ffi.new('int16_t[?]',g.n)
        local fixed = ffi.new('uint32_t[?]',g.n)
        for i=0,g.n-1 do
            local t = g.targets[i]
            indices[i],current[i] = t.index,t.original
            -- A live layer owns only its target words. Validate the untouched
            -- components used by the seeded deformation even when it is on.
            if fx == 'gt2_road' then
                if g.values[t.index+1] ~= 0 then return end
                fixed[i] = g.words[(t.index-2)/2]
            elseif fx ~= 'gt2_wheels' and i%2 == 0 then
                if g.values[t.index+3] ~= 0 then return end
                fixed[i] = g.words[t.index/2+1]
            end
        end
        local key = ffi.string(indices,g.n*4)
        local auxiliary = ffi.string(fixed,g.n*4)
        local bytes = ffi.string(current,g.n*2)
        local old = rolls[fx]
        if old and old.mem == g.mem and old.serial == serial and old.key == key then
            if old.auxiliary ~= auxiliary then return end
            if known(old,bytes) then return old,bytes end
            return
        end
        return {mem=g.mem,serial=serial,key=key,auxiliary=auxiliary,clean=bytes,
            recent={},anchors=setmetatable({}, {__mode='k'})}, bytes
    end

    local function changeGeometry(g, mode, seed, strength, clean)
        local out = ffi.new('int16_t[?]',g.n)
        ffi.copy(out,clean,g.n*2)
        local function random(n)
            seed = bit.bxor(seed,bit.lshift(seed,13))
            seed = bit.bxor(seed,bit.rshift(seed,17))
            seed = bit.bxor(seed,bit.lshift(seed,5))
            return (seed%4294967296)%n
        end
        local function move(i,target,limit)
            out[i] = clamp(floor(out[i]+(target-out[i])*strength/100+0.5),-limit,limit)
        end
        for section,start in ipairs(g.starts) do
            local finish = g.starts[section+1] or g.n
            local angle = random(6283)/1000
            local co,si = cos(angle),sin(angle)
            local direction = random(2)*2-1
            local cuts = 3+random(10)
            local pitch = 280+random(1070)
            local reach = 1700+random(4200)
            local drift = random(2501)-1250
            if mode == 'faults' then
                -- Elevation is the third signed halfword. Leave the two
                -- horizontal coordinates and all collision records alone.
                for i=start,finish-1 do
                    local k = g.targets[i].index
                    local x,y = g.values[k-2],g.values[k-1]
                    local band = floor((x*co+y*si+drift)/pitch)
                    local lift = sin(band*2.4+angle)*(180+reach*0.13)
                    local edge = (band%cuts == 0 and 1 or -0.2)*direction*reach*0.29
                    move(i,out[i]+lift+edge,30000)
                end
            else
                for i=start,finish-1,2 do
                    local x,y = out[i],out[i+1]
                    local u,v,limit
                    if mode == 'rims' then
                        -- Tread and side records both contain two XY radii.
                        -- Warp by direction so each LOD retains the lobes.
                        local a = math.atan2(y,x)
                        local spike = math.max(0,cos(cuts*a+angle))
                        local scale = 1.3+spike*4.7
                        local sweep = direction*0.6*sin(cuts*a+angle)
                        u = (x*cos(sweep)-y*sin(sweep))*scale+drift*1.85
                        v = (x*sin(sweep)+y*cos(sweep))*scale+reach*0.32*si
                        limit = 4096
                    else
                        local z = g.values[g.targets[i].index+2]
                        limit = 11999
                        if mode == 'shred' then
                            -- Separate diagonal slices of the car body. Cut
                            -- in model space so all three detail levels agree.
                            local slab = floor((z+x*si+y*co+drift)/pitch)
                            local side = angle+slab*2.4
                            local r = reach*(slab%3 == 0 and 1.7 or 0.63)
                            u = x+cos(side)*r
                            v = y+sin(side)*r+direction*drift
                        elseif mode == 'torsion' then
                            local turn = angle+direction*z*cuts/4900
                            local dx,dy = x-drift,y-950
                            local r = reach*0.77
                            u = (dx+r)*cos(turn)-dy*sin(turn)+drift
                            v = (dx+r)*sin(turn)+dy*cos(turn)+950
                        else
                            -- Shear objects into tilted fins and fold the
                            -- skyline around an independently rolled axis.
                            local twist = angle+direction*(z*co+y*si)/pitch
                            local lift = reach*cos(twist)+y*(1.4+cuts*0.18)
                            u = x+lift*sin(twist)+drift
                            v = lift*cos(twist)+sin(x/pitch)*reach
                            limit = 30000
                        end
                    end
                    move(i,u,limit)
                    move(i+1,v,limit)
                end
            end
        end
        return out
    end

    PCSX.WebServer.Handlers['gt2_roll'] = wrapHandler(function(req)
        local p = parseParams(req)
        local fx, seed, strength = rollModes[p.mode], tonumber(p.seed), tonumber(p.strength)
        if not fx or not seed or seed%1 ~= 0 or seed < 1 or seed > 4294967295
            or not strength or strength%1 ~= 0 or strength < 1 or strength > 100 then
            return jsonResponse('{"ok":false,"error":"Invalid GT2 mode, seed or strength."}', '400 Bad Request')
        end
        local function unavailable()
            return jsonResponse('{"ok":false,"error":"Wait for a 320 x 240 GT2 race replay on either US disc."}', '409 Conflict')
        end
        local serial = detectDiscSerial()
        if (serial ~= 'SCUS_944.55' and serial ~= 'SCUS_944.88') or gt.loadingUntil or gt.holdUntil then
            return unavailable()
        end
        local ss = PCSX.GPU.takeScreenShot()
        if not ss or ss.width ~= 320 or ss.height ~= 240 or tonumber(ss.bpp) ~= 0 then return unavailable() end
        local g = groups[fx] or resolve(fx)
        if not g or not owned(g) then return unavailable() end
        local cache, current = rollBase(fx,g,serial)
        if not cache then
            return jsonResponse('{"ok":false,"error":"GT2 replaced the geometry. Reload the race checkpoint."}', '409 Conflict')
        end
        local out = changeGeometry(g,p.mode,seed,strength,cache.clean)
        local bytes = ffi.string(out,g.n*2)
        if bytes == current then
            return jsonResponse('{"ok":false,"error":"That GT2 roll is active. Change the seed or strength."}', '409 Conflict')
        end
        if parseBool(p.checkOnly,false) then return jsonResponse('{"ok":true}') end
        local before = captureUndoSnapshot()
        if not before then
            return jsonResponse('{"ok":false,"error":"Could not save an undo point. Wait for gameplay to resume."}', '409 Conflict')
        end
        if not owned(g) then return unavailable() end
        local changed = 0
        for i=0,g.n-1 do
            local t = g.targets[i]
            if out[i] ~= t.original then changed = changed+1 end
            g.values[t.index], t.original, t.last = out[i],out[i],out[i]
        end
        rolls[fx] = cache
        remember(cache,bytes)
        if groups[fx] then
            -- Recompute the live bend coefficients from the replacement
            -- geometry, just as if that layer had been added after the roll.
            groups[fx] = resolve(fx) or g
            gt.tick(false)
        end
        commitUndoSnapshot(before)
        return jsonResponse(string.format('{"ok":true,"affected":%d,"undoStamp":%d}',changed,state.undoStamp))
    end)

    return gt
end)()

function clearAllCircuitModules(restore)
    state.gt2.clear(restore)
    local c = state.circuit
    if restore then
        for i = #c.waves, 1, -1 do restoreWaveTargets(c.waves[i]) end
        for i = #c.cables, 1, -1 do restoreCableTargets(c.cables[i]) end
        restoreDrawEnvs()
        if c.spuHook.installed then
            restoreCleanSpuRegs()
            c.spuHook.pendingUninstall = 3 -- Let PS1 CPU execute clean SPU register restore for 3 frames before unhooking!
        end
        if c.spuHook.synSound then
            pcall(function() c.spuHook.synSound:stop() end)
            c.spuHook.synSound = nil
        end
    else
        uninstallSpuMipsHook()
    end
    c.radar.drawEnvs = {}
    c.telemetry.zRevLastSig = {}
    c.telemetry.otHeads = {}
    c.gpuBends = {}
    c.surface = nil
    c.waves = {}
    c.cables = {}
    c.vramFx = {}
    c.spuBends = {}
    c.vramGhostReady = false
    c.hwMods.cdScratchRate = 0
    c.hwMods.ditherMode = 1
    c.hwMods.bnwMdec = false
    c.hwMods.spuInterp = 2
    c.hwMods.spuSpeed = 100
    c.hwMods.spuMono = false
    applyHardwareMods()
    state.tr1Cache.key = ''
    -- Replacing the circuit rack leaves independent fighter controls running.
    -- Re-parsing their animated RAM as a new baseline would compound the warp.
    -- Actual state loads (restore=false) still invalidate the fighter cache.
    if not restore or not state.doaCache.legacyTouched then state.doaCache.key = '' end
    state.germsCache.key = ''
    if c.dmaBp then
        pcall(function() c.dmaBp:remove() end)
        c.dmaBp = nil
    end
end

-- ---- LIVE HARDWARE RADAR SCANNERS (GTE 3D MATRICES, HOT MOTION, VERTEX CLUSTERS) ----
local function runCircuitRadarScan()
    local mem = getMem()
    local i16 = ffi.cast('int16_t*', mem)
    local u16 = ffi.cast('uint16_t*', mem)
    local r = state.circuit.radar

    -- 1. Universal PS1 GTE 3x3 Rotation Matrix Hunter (row norm^2 ≈ 4096^2 = 16,777,216!)
    --    Scan UPPER active heap (0x060000..0x1EFFFF) FIRST so live 3D camera/object matrices come before static ROM/BIOS tables!
    local matrices = {}
    local activeMats = {}
    local prev16m = state.circuit.ramPrevReady and ffi.cast('int16_t*', state.circuit.ramPrev) or nil
    local function scanMatRange(startByte, endByte)
        local idx = startByte / 2
        local limit = endByte / 2
        while idx < limit and (#matrices + #activeMats) < 260 do
            local m00, m01, m02 = i16[idx], i16[idx + 1], i16[idx + 2]
            local n0 = m00 * m00 + m01 * m01 + m02 * m02
            if n0 >= 11500000 and n0 <= 23000000 then
                local m10, m11, m12 = i16[idx + 3], i16[idx + 4], i16[idx + 5]
                local n1 = m10 * m10 + m11 * m11 + m12 * m12
                if n1 >= 11500000 and n1 <= 23000000 then
                    local dot = math.abs(m00 * m10 + m01 * m11 + m02 * m12)
                    if dot < 5000000 then
                        local changed = false
                        if prev16m then
                            for k = 0, 8 do
                                if i16[idx + k] ~= prev16m[idx + k] then changed = true; break end
                            end
                        end
                        if changed then table.insert(activeMats, idx * 2)
                        else table.insert(matrices, idx * 2) end
                        idx = idx + 9
                    else
                        idx = idx + 1
                    end
                else
                    idx = idx + 1
                end
            else
                idx = idx + 1
            end
        end
    end
    scanMatRange(0x060000, 0x1EFFE0)
    if (#activeMats + #matrices) < 40 then scanMatRange(0x010000, 0x060000) end
    -- Put dynamically moving matrices at the front of the radar pool!
    local combinedMats = {}
    for _, a in ipairs(activeMats) do table.insert(combinedMats, a) end
    for _, a in ipairs(matrices) do table.insert(combinedMats, a) end
    r.gteMatrices = combinedMats

    -- 2. Live Hot Motion RAM Diff (compares current RAM against rolling ramPrev snapshot)
    local hot = {}
    if state.circuit.ramPrevReady then
        local prev16 = ffi.cast('uint16_t*', state.circuit.ramPrev)
        for off = 0x060000, 0x1EFFF0, 2 do
            local w = off / 2
            local cur = u16[w]
            local prv = prev16[w]
            if cur ~= prv and cur ~= 0 then
                if not (cur >= 0x8000 and cur <= 0x801F) and not (prv >= 0x8000 and prv <= 0x801F) then
                    table.insert(hot, off)
                    if #hot >= 1200 then break end
                end
            end
        end
    end
    ffi.copy(state.circuit.ramPrev, mem, RAM_SIZE)
    state.circuit.ramPrevReady = true
    r.hotMotion = hot

    -- 3. PS1 3D SVECTOR Coordinate Cluster Hunter (uses active TR1 room/Lara vertices when in TR1, plus universal SVECTOR scan!)
    local verts = {}
    if ensureTr1Cache() then
        -- Add Lara's real 3D body mesh vertices + visible room vertices!
        for m = 0, math.min(14, state.tr1Cache.meshCount - 1) do
            local mc = state.tr1Cache.meshes[m]
            if mc and mc.numVerts > 0 then
                for v = 0, mc.numVerts - 1, 2 do
                    table.insert(verts, mc.meshOff + 12 + v * 8)
                end
            end
        end
        for rIdx = 0, math.min(state.tr1Cache.roomCount - 1, 40) do
            local rc = state.tr1Cache.rooms[rIdx]
            if rc and rc.numVerts > 0 then
                local step = math.max(1, math.floor(rc.numVerts / 12))
                for v = 0, rc.numVerts - 1, step do
                    table.insert(verts, rc.dataOff + 4 + v * 8)
                    if #verts >= 900 then break end
                end
            end
            if #verts >= 900 then break end
        end
    end
    if #verts < 60 and ensureDoaCache() then
        for _, list in ipairs({ state.doaCache.p1Banks, state.doaCache.p2Banks }) do
            for _, bk in ipairs(list) do
                for v = 0, bk.numVerts - 1, 2 do
                    table.insert(verts, bk.off + v * 8)
                    if #verts >= 900 then break end
                end
                if #verts >= 900 then break end
            end
            if #verts >= 900 then break end
        end
    end
    if #verts < 60 and ensureGermsCache() then
        for _, list in ipairs({ state.germsCache.archBanks, state.germsCache.propBanks }) do
            for _, bk in ipairs(list) do
                for v = 0, bk.numVerts - 1, 2 do
                    table.insert(verts, bk.off + v * 8)
                    if #verts >= 900 then break end
                end
                if #verts >= 900 then break end
            end
            if #verts >= 900 then break end
        end
    end
    if #verts < 60 then
        local vIdx = 0x080000 / 2
        local vLim = 0x1E8000 / 2
        while vIdx < vLim and #verts < 900 do
            local x1, y1, z1, p1 = i16[vIdx], i16[vIdx + 1], i16[vIdx + 2], i16[vIdx + 3]
            if (p1 == 0 or (p1 >= 0 and p1 <= 8192))
                and (x1 ~= 0 or y1 ~= 0 or z1 ~= 0)
                and math.abs(x1) <= 6144 and math.abs(y1) <= 6144 and math.abs(z1) <= 6144
            then
                local x2, y2, z2, p2 = i16[vIdx + 4], i16[vIdx + 5], i16[vIdx + 6], i16[vIdx + 7]
                if (p2 == 0 or (p2 >= 0 and p2 <= 8192))
                    and (x2 ~= 0 or y2 ~= 0 or z2 ~= 0)
                    and math.abs(x2) <= 6144 and math.abs(y2) <= 6144 and math.abs(z2) <= 6144
                    and (math.abs(x2 - x1) + math.abs(y2 - y1) + math.abs(z2 - z1)) < 4096
                then
                    table.insert(verts, vIdx * 2)
                    vIdx = vIdx + 8
                else
                    vIdx = vIdx + 4
                end
            else
                vIdx = vIdx + 4
            end
        end
    end
    r.vertexClusters = verts
    r.lastScanFrame = state.frameCount

    return {
        gteMatrices = #matrices,
        hotMotion = #hot,
        vertexClusters = #verts,
        otHeads = #state.circuit.telemetry.otHeads,
    }
end

-- ---- LIVE TELEMETRY (SPU AUDIO ENVELOPE, DMA2 OT DISCOVERY, JOYPAD, MOTION) ----
local function sampleCircuitTelemetry(needGpu)
    local c = state.circuit
    local tel = c.telemetry

    -- Keep rolling RAM baseline refreshed every 20 frames so Hot Motion Radar is ALWAYS warm!
    if not c.ramPrevReady or (state.frameCount % 20) == 0 then
        ffi.copy(c.ramPrev, getMem(), RAM_SIZE)
        c.ramPrevReady = true
    end

    -- Arm HWEvents for SPU audio triggers & DMA2 OT discovery
    local needHw = needGpu or (#tel.otHeads < 2 and state.frameCount < 180)
    if needHw and not c.hwEventsArmed then
        pcall(function()
            PCSX.HWEvents.clear()
            PCSX.HWEvents.arm('SPU', 'DMA')
            c.hwEventsArmed = true
        end)
    elseif (not needHw) and c.hwEventsArmed then
        pcall(function()
            PCSX.HWEvents.disarm()
            PCSX.HWEvents.clear()
            c.hwEventsArmed = false
        end)
    end

    -- Read live SPU audio key-on triggers & DMA2 OT head pointers
    local spuHits = 0
    if c.hwEventsArmed then
        pcall(function()
            local sz = PCSX.HWEvents.size()
            if sz > 0 then
                local arr, got = PCSX.HWEvents.read(0, math.min(sz, 512))
                if arr and got > 0 then
                    for i = 0, got - 1 do
                        local ev = arr[i]
                        if ev.type == 0x0502 then -- SPUKeyOn!
                            spuHits = spuHits + 1
                        elseif ev.type == 0x0201 and ev.payload[0] == 2 then -- DMA2 GPU!
                            local chcr = ev.payload[3]
                            if bit.band(chcr, 0x00000400) ~= 0 then -- Linked-list OT mode!
                                local madr = bit.band(ev.payload[1], 0x1FFFFC)
                                if madr >= 0x010000 and madr < 0x1FFFF0 then
                                    local found = false
                                    for _, h in ipairs(tel.otHeads) do if h == madr then found = true; break end end
                                    if not found then
                                        table.insert(tel.otHeads, madr)
                                        while #tel.otHeads > 3 do table.remove(tel.otHeads, 1) end
                                    end
                                    if ev.pc >= 0x80000000 and ev.pc < 0x80200000 then
                                        tel.dma2KickPc = ev.pc
                                    end
                                end
                            end
                        end
                    end
                end
                PCSX.HWEvents.clear()
            end
        end)
    end
    tel.spuTriggers = spuHits
    tel.spuEnergy = math.max(tel.spuEnergy * 0.84, math.min(1.0, spuHits / 3.0))

    -- Live Joypad / Controller energy
    local padActive = (state.lastPadMask ~= 0) and 1.0 or 0.0
    tel.padEnergy = tel.padEnergy * 0.80 + padActive * 0.25
    if tel.padEnergy > 1.0 then tel.padEnergy = 1.0 end

    -- Live RAM Motion energy (fast sparse sample across 0x080000..0x1EFFFF)
    local mem = getMem()
    local changed = 0
    local sample = c.lastMotionSample
    local idx = 0
    for off = 0x080000, 0x1EFC00, 256 do
        local b = mem[off]
        if c.lastMotionSampleReady and b ~= sample[idx] then changed = changed + 1 end
        sample[idx] = b
        idx = idx + 1
    end
    c.lastMotionSampleReady = true
    local rawMotion = math.min(1.0, changed / 90.0)
    tel.motionEnergy = tel.motionEnergy * 0.78 + rawMotion * 0.35
    if tel.motionEnergy > 1.0 then tel.motionEnergy = 1.0 end
end

local function readPatchSourceSignal(source, frame)
    local tel = state.circuit.telemetry
    -- Gently decay external FFT signals if browser stopped sending for >15 frames
    if (frame - (tel.extAudioAt or -999)) > 15 then
        tel.extBass = tel.extBass * 0.85
        tel.extMid  = tel.extMid  * 0.85
        tel.extHigh = tel.extHigh * 0.85
        tel.extBeat = tel.extBeat * 0.80
    end
    if source == 'spu_audio' then
        return tel.spuEnergy
    elseif source == 'ext_bass' then
        return tel.extBass
    elseif source == 'ext_mid' then
        return tel.extMid
    elseif source == 'ext_high' then
        return tel.extHigh
    elseif source == 'ext_beat' then
        return tel.extBeat
    elseif source == 'joypad' then
        return tel.padEnergy
    elseif source == 'ram_motion' then
        return tel.motionEnergy
    elseif source == 'cpu_pc' then
        local pc = getRawPC()
        return (bit.band(bit.rshift(pc, 2), 0xFF) / 255.0)
    else -- dual_lfo
        return 0.5 + 0.32 * math.sin(frame * 0.09) + 0.18 * math.cos(frame * 0.23)
    end
end

-- ---- ENGINE 1: LIVE PS1 GPU PIPELINE BENDER (STACKABLE ORDERING TABLE SHADERS!) ----
local function transformSingleGpuPacket(mem, u32, u16, i16, wIdx, count, bends, cx, cy, frame)
    local w1 = u32[wIdx + 1]
    local cmd = bit.rshift(w1, 24)

    -- 1. Handle GP0 0x02 (VRAM Fill / Screen Clear) inside standalone OR PsyQ DR_ENV packets (count 3..16) -> Hall of Mirrors!
    if count >= 3 and count <= 16 then
        local hasNoClear = nil
        for _, b in ipairs(bends) do
            if b.fx == 'no_clear' then hasNoClear = b; break end
        end
        if hasNoClear then
            for k = 1, count - 2 do
                if bit.rshift(u32[wIdx + k], 24) == 0x02 then
                    local dim = u32[wIdx + k + 2]
                    local fw = bit.band(dim, 0x3FF)
                    local fh = bit.band(bit.rshift(dim, 16), 0x1FF)
                    if fw >= 128 and fh >= 96 then
                        local drop = (hasNoClear.strength >= 90) or ((frame % math.max(2, math.floor(hasNoClear.strength / 4))) ~= 0)
                        if drop then
                            u32[wIdx + k] = 0x00000000
                            u32[wIdx + k + 1] = 0x00000000
                            u32[wIdx + k + 2] = 0x00000000
                            state.circuit.telemetry.lastNoClearDrops = state.circuit.telemetry.lastNoClearDrops + 1
                            return true
                        end
                    end
                end
            end
        end
    end

    -- 2. Handle GP0 Polygons (0x20..0x3F: Flat/Gouraud, Untextured/Textured, Tri/Quad)
    if cmd < 0x20 or cmd > 0x3F then return false end
    local isGour = bit.band(cmd, 0x10) ~= 0
    local isQuad = bit.band(cmd, 0x08) ~= 0
    local isTex  = bit.band(cmd, 0x04) ~= 0

    -- Validate exact PS1 packet word count to guarantee 100% real GPU packets!
    local expectedCount
    if not isGour and not isTex then expectedCount = isQuad and 5 or 4
    elseif not isGour and isTex then expectedCount = isQuad and 9 or 7
    elseif isGour and not isTex then expectedCount = isQuad and 8 or 6
    else expectedCount = isQuad and 12 or 9 end
    if count ~= expectedCount then return false end

    -- Validate textured CLUT/TPage sanity if textured
    local clutIdx, tpageIdx = nil, nil
    local tpageTx = -1
    if isTex then
        clutIdx = (wIdx + 3) * 2 + 1
        tpageIdx = (wIdx + (isGour and 6 or 5)) * 2 + 1
        local tpVal = u16[tpageIdx]
        if (bit.band(tpVal, 0x180) ~= 0x100 and bit.band(u16[clutIdx], 0x8000) ~= 0) or bit.band(tpVal, 0xF800) ~= 0 then
            return false
        end
        tpageTx = bit.band(tpVal, 0x0F)
    end

    -- Locate vertex, UV, and color word offsets inside this packet
    local vOffs, uvOffs, colOffs
    if not isGour and not isTex then
        vOffs = isQuad and { 2, 3, 4, 5 } or { 2, 3, 4 }
        colOffs = { 1 }
    elseif not isGour and isTex then
        vOffs = isQuad and { 2, 4, 6, 8 } or { 2, 4, 6 }
        uvOffs = isQuad and { 3, 5, 7, 9 } or { 3, 5, 7 }
        colOffs = { 1 }
    elseif isGour and not isTex then
        vOffs = isQuad and { 2, 4, 6, 8 } or { 2, 4, 6 }
        colOffs = isQuad and { 1, 3, 5, 7 } or { 1, 3, 5 }
    else
        vOffs = isQuad and { 2, 5, 8, 11 } or { 2, 5, 8 }
        uvOffs = isQuad and { 3, 6, 9, 12 } or { 3, 6, 9 }
        colOffs = isQuad and { 1, 4, 7, 10 } or { 1, 4, 7 }
    end

    local polyHash = bit.band(wIdx * 2654435761, 0xFFFF) / 65535.0
    local nv = #vOffs

    -- Limit the local bend to the chosen page, palette and UV footprint.
    -- Ignore blend bits in TPAGE. Direct-color polygons have no palette.
    local surface = state.circuit.surface
    local selected = false
    if surface and isTex and bit.band(u16[tpageIdx], 0x19f) == surface.page
        and (surface.page >= 256 or u16[clutIdx] == surface.clut) then
        local u, v = 0, 0
        for i = 1, nv do
            local p = (wIdx + uvOffs[i]) * 4
            u, v = u + mem[p], v + mem[p + 1]
        end
        selected = u >= surface.u * nv and u <= surface.right * nv
            and v >= surface.v * nv and v <= surface.bottom * nv
        if selected then surface.hits = surface.hits + 1 end
    end
    -- Apply EVERY stacked GPU bend in sequence!
    for _, b in ipairs(bends) do
        local spreadProb = b.spread / 100.0
        if polyHash <= spreadProb and (b ~= surface or selected) then
            local fx = b.fx
            local amp = b.strength / 100.0
            local ph = b.phase

            if fx == 'xray_glass' then
                -- Flip PS1 hardware Semi-Transparency bit (0x02) on polygon command!
                mem[(wIdx + 1) * 4 + 3] = bit.bor(mem[(wIdx + 1) * 4 + 3], 0x02)

            elseif fx == 'mirror_world' and isTex then
                -- Redirect polygon TPage straight to the auto-detected live full-color PS1 framebuffer (e.g., (0,0) or (512,256))!
                local modeBits = (amp > 0.45) and 0x0100 or 0x0080 -- 15-bit true color mirror OR 8-bit psychedelic CLUT mirror
                local useTx = state.circuit.telemetry.liveMirrorTx or 0
                local useTy = state.circuit.telemetry.liveMirrorTy or 0
                local driftX = (b.speed > 0) and (math.floor(ph * 1.2) % 3) or 0
                local tx = clamp(useTx + driftX, 0, 15)
                u16[tpageIdx] = bit.bor(modeBits, bit.lshift(useTy, 4), tx)

            elseif fx == 'lowpoly_flat' and isTex then
                -- Collapse all UVs on this polygon to its first texel -> crisp untextured low-poly!
                local b0 = (wIdx + uvOffs[1]) * 4
                local u0, v0 = mem[b0], mem[b0 + 1]
                for i = 2, nv do
                    local bi = (wIdx + uvOffs[i]) * 4
                    mem[bi] = u0
                    mem[bi + 1] = v0
                end

            elseif fx == 'vortex' then
                local maxAng = amp * 2.2 * math.sin(ph * 0.85)
                if b.speed == 0 then maxAng = amp * 1.4 end
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    local dx = i16[h] - cx
                    local dy = i16[h + 1] - cy
                    local dist = math.sqrt(dx * dx + dy * dy)
                    local ang = maxAng * (dist / 180.0)
                    local cs, sn = math.cos(ang), math.sin(ang)
                    i16[h]     = clamp(math.floor(cx + dx * cs - dy * sn), -512, 1023)
                    i16[h + 1] = clamp(math.floor(cy + dx * sn + dy * cs), -512, 1023)
                end

            elseif fx == 'gravity_melt' then
                local drip = amp * 72
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    local x = i16[h]
                    local y = i16[h + 1]
                    local wave = math.sin(x * 0.045 + ph) * 0.5 + 0.5
                    local dy = math.floor((wave * drip) + ((y / 240.0) * drip * 0.55))
                    i16[h + 1] = clamp(y + dy, -512, 1023)
                end

            elseif fx == 'shatter' then
                local mx, my = 0, 0
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    mx = mx + i16[h]
                    my = my + i16[h + 1]
                end
                mx = mx / nv; my = my / nv
                local pulse = (b.speed > 0) and (0.45 + 0.55 * math.sin(ph + polyHash * 6.28)) or 1.0
                local ox = math.floor((mx - cx) * amp * 0.85 * pulse + math.cos(polyHash * 31.4 + ph) * amp * 28)
                local oy = math.floor((my - cy) * amp * 0.85 * pulse + math.sin(polyHash * 27.1 + ph) * amp * 28)
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    i16[h]     = clamp(i16[h] + ox, -512, 1023)
                    i16[h + 1] = clamp(i16[h + 1] + oy, -512, 1023)
                end

            elseif fx == 'cubist_snap' then
                local grid = math.max(4, math.floor(4 + amp * 44))
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    i16[h]     = clamp(math.floor((i16[h] + grid * 0.5) / grid) * grid, -512, 1023)
                    i16[h + 1] = clamp(math.floor((i16[h + 1] + grid * 0.5) / grid) * grid, -512, 1023)
                end

            elseif fx == 'kaleidoscope' then
                local flipY = (amp > 0.55)
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    local dx = i16[h] - cx
                    if (polyHash > 0.5) then dx = -math.abs(dx) else dx = math.abs(dx) end
                    i16[h] = clamp(math.floor(cx + dx), -512, 1023)
                    if flipY then
                        local dy = i16[h + 1] - cy
                        if (bit.band(wIdx, 2) ~= 0) then dy = -math.abs(dy) else dy = math.abs(dy) end
                        i16[h + 1] = clamp(math.floor(cy + dy), -512, 1023)
                    end
                end

            elseif fx == 'liquid_uv' and isTex then
                local su = math.floor(math.sin(ph + polyHash * 6.28) * amp * 64)
                local sv = math.floor(math.cos(ph * 0.8 + polyHash * 9.42) * amp * 64)
                for i = 1, nv do
                    local bi = (wIdx + uvOffs[i]) * 4
                    mem[bi]     = bit.band(mem[bi] + su, 0xFF)
                    mem[bi + 1] = bit.band(mem[bi + 1] + sv, 0xFF)
                end

            elseif fx == 'gouraud_acid' then
                local skipThis = (b.skipHud and isTex and tpageTx == 15) or (b.skipLowTx and isTex and tpageTx < 6)
                if not skipThis then
                    for i = 1, #colOffs do
                        local cb = (wIdx + colOffs[i]) * 4
                        local t = ph + polyHash * 6.28 + i * 1.1
                        local r = math.floor(128 + 127 * math.sin(t))
                        local g = math.floor(128 + 127 * math.sin(t + 2.094))
                        local bl = math.floor(128 + 127 * math.sin(t + 4.188))
                        mem[cb]     = math.floor(mem[cb] * (1 - amp) + r * amp)
                        mem[cb + 1] = math.floor(mem[cb + 1] * (1 - amp) + g * amp)
                        mem[cb + 2] = math.floor(mem[cb + 2] * (1 - amp) + bl * amp)
                    end
                end

            elseif fx == 'germs_light' then
                -- Real-time Germs per-vertex GPU Fog & Lighting bias (-100 Silent Hill Midnight <-> +100 Fever Whiteout), preserving HUD!
                if not (isTex and tpageTx < 6) then
                    local bias = (b.bias or 0) / 100.0
                    for i = 1, #colOffs do
                        local cb = (wIdx + colOffs[i]) * 4
                        local r, g, bl = mem[cb], mem[cb + 1], mem[cb + 2]
                        if bias < 0 then
                            local sc = 1.0 + bias * 0.90
                            mem[cb]     = clamp(math.floor(r * sc), 0, 255)
                            mem[cb + 1] = clamp(math.floor(g * sc), 0, 255)
                            mem[cb + 2] = clamp(math.floor(bl * sc), 0, 255)
                        else
                            local sc = 1.0 + bias * 0.92
                            local add = math.floor(bias * 120)
                            mem[cb]     = clamp(math.floor(r * sc + add), 0, 255)
                            mem[cb + 1] = clamp(math.floor(g * sc + add), 0, 255)
                            mem[cb + 2] = clamp(math.floor(bl * sc + add), 0, 255)
                        end
                    end
                end

            elseif fx == 'germs_sky_tint' then
                -- Real-time Germs 3D Sky Dome Gouraud Horizon Tint (untextured Gouraud quads/tris 0x38/0x30)!
                if isGour and (not isTex) then
                    for i = 1, #colOffs do
                        local cb = (wIdx + colOffs[i]) * 4
                        local lum = (mem[cb] + mem[cb + 1] + mem[cb + 2]) / 765.0
                        local t = ph * 0.65 + lum * 3.2 + i * 0.35
                        local tr = clamp(math.floor((145 + 105 * math.sin(t)) * (0.45 + lum * 0.75)), 0, 255)
                        local tg = clamp(math.floor((65 + 75 * math.sin(t + 2.3)) * (0.35 + lum * 0.7)), 0, 255)
                        local tb = clamp(math.floor((135 + 115 * math.cos(t * 0.8 + 0.9)) * (0.45 + lum * 0.75)), 0, 255)
                        mem[cb]     = math.floor(mem[cb] * (1 - amp) + tr * amp)
                        mem[cb + 1] = math.floor(mem[cb + 1] * (1 - amp) + tg * amp)
                        mem[cb + 2] = math.floor(mem[cb + 2] * (1 - amp) + tb * amp)
                    end
                end

            elseif fx == 'doa_light' then
                -- Real-time Dead or Alive per-vertex GPU lighting bias (-100 Dark Noir <-> +100 Radiant Glow), preserving HUD (tx=15)!
                if not (isTex and tpageTx == 15) then
                    local bias = (b.bias or 0) / 100.0
                    for i = 1, #colOffs do
                        local cb = (wIdx + colOffs[i]) * 4
                        local r, g, bl = mem[cb], mem[cb + 1], mem[cb + 2]
                        if bias < 0 then
                            local sc = 1.0 + bias * 0.88
                            mem[cb]     = clamp(math.floor(r * sc), 0, 255)
                            mem[cb + 1] = clamp(math.floor(g * sc), 0, 255)
                            mem[cb + 2] = clamp(math.floor(bl * sc), 0, 255)
                        else
                            local sc = 1.0 + bias * 0.90
                            local add = math.floor(bias * 115)
                            mem[cb]     = clamp(math.floor(r * sc + add), 0, 255)
                            mem[cb + 1] = clamp(math.floor(g * sc + add), 0, 255)
                            mem[cb + 2] = clamp(math.floor(bl * sc + add), 0, 255)
                        end
                    end
                end

            elseif fx == 'doa_stage_wave' then
                -- Real-time Dead or Alive Arena Floor & Skybox Ripple (ONLY stage TPages tx=8..10 & 14, keeping fighters & HUD crisp!)
                if isTex and (tpageTx == 14 or (tpageTx >= 8 and tpageTx <= 10)) then
                    local ampY = amp * 26
                    local ampX = amp * 16
                    for i = 1, nv do
                        local h = (wIdx + vOffs[i]) * 2
                        local vx, vy = i16[h], i16[h + 1]
                        local dy = math.floor(math.sin(vx * 0.032 + ph * 1.8) * ampY)
                        local dx = math.floor(math.cos(vy * 0.028 - ph * 1.4) * ampX)
                        i16[h]     = clamp(vx + dx, -512, 1023)
                        i16[h + 1] = clamp(vy + dy, -512, 1023)
                    end
                end

            elseif fx == 'spike_extrude' then
                local targetV = (bit.band(wIdx, 3) % nv) + 1
                local h = (wIdx + vOffs[targetV]) * 2
                local ang = polyHash * 6.28318 + ph * 0.7
                local len = amp * 130 * (0.4 + 0.6 * math.sin(ph * 1.3 + polyHash * 12))
                i16[h]     = clamp(math.floor(i16[h] + math.cos(ang) * len), -512, 1023)
                i16[h + 1] = clamp(math.floor(i16[h + 1] + math.sin(ang) * len), -512, 1023)

            elseif fx == 'hsync_poly' then
                -- TRUE PS1 GPU H-SYNC WAVE: shears polygon X coordinates horizontally as a sine wave of Y!
                local maxShift = math.max(3, amp * 52)
                for i = 1, nv do
                    local h = (wIdx + vOffs[i]) * 2
                    local y = i16[h + 1]
                    local dx = math.floor(math.sin(y * 0.075 + ph * 2.1) * maxShift + math.cos(y * 0.028 - ph * 1.3) * (maxShift * 0.45))
                    i16[h] = clamp(i16[h] + dx, -512, 1023)
                end

            elseif fx == 'tpage_roulette' and isTex then
                local shift = math.floor(amp * 12) + 1
                local tp = u16[tpageIdx]
                local newTx = bit.band(bit.band(tp, 0x0F) + math.floor(polyHash * shift + ph), 0x0F)
                u16[tpageIdx] = bit.bor(bit.band(tp, 0xFFF0), newTx)
                local cl = u16[clutIdx]
                local cyRow = bit.band(bit.rshift(cl, 6) + math.floor(math.sin(ph + polyHash * 15) * amp * 40), 0x1FF)
                u16[clutIdx] = bit.bor(bit.lshift(cyRow, 6), bit.band(cl, 0x3F))

            elseif fx == 'tpage_hijack' and isTex then
                -- TRUE PS1 HARDWARE TPAGE HIJACK: misroutes VRAM texture pages + flips 4-bit/8-bit/15-bit decode depth + live framebuffer mirror!
                local skipThis = (b.skipHud and tpageTx == 15) or (b.skipLowTx and tpageTx < 6)
                if not skipThis then
                    local step = (b.speed > 0) and math.floor(ph * 0.55) or 0
                    local hv = bit.band(wIdx * 2654435761 + step * 374761393, 0xFFFF)
                    if (hv % 100) < math.floor(20 + amp * 80) then
                        local tp = u16[tpageIdx]
                        local modePick = hv % 7
                        local newTx, newTy, newDepth
                        if modePick <= 1 and amp >= 0.35 then
                            -- Steal live framebuffer (tx=0..4) -> instant hall-of-mirrors world-on-walls!
                            newTx = (state.circuit.telemetry.liveMirrorTx or 0) + (hv % 4)
                            newTy = bit.band(bit.rshift(hv, 3), 1)
                            newDepth = (amp >= 0.65 and (hv % 3) == 0) and 2 or 1 -- 15-bit direct RGB or 8-bit raw!
                        else
                            -- Steal wrong VRAM texture page & corrupt color depth (4-bit <-> 8-bit <-> 15-bit)!
                            newTx = bit.band(bit.bxor(bit.band(tp, 0x0F), 1 + (hv % math.max(2, math.floor(amp * 14)))), 0x0F)
                            newTy = bit.band(bit.bxor(bit.band(bit.rshift(tp, 4), 1), bit.band(bit.rshift(hv, 5), 1)), 1)
                            local depthRoll = bit.band(bit.rshift(hv, 7), 3)
                            newDepth = (depthRoll == 3) and 2 or ((amp >= 0.45 and depthRoll == 2) and 1 or bit.band(bit.rshift(tp, 7), 3))
                            if newDepth > 2 then newDepth = 2 end
                        end
                        local keepAbr = bit.band(tp, 0x0660)
                        u16[tpageIdx] = bit.band(bit.bor(keepAbr, bit.lshift(newDepth, 7), bit.lshift(newTy, 4), bit.band(newTx, 0x0F)), 0x07FF)
                    end
                end

            elseif fx == 'clut_rot' and isTex then
                -- TRUE PS1 HARDWARE CLUT MEMORY ROT: XOR/offset polygon CLUT pointers into raw VRAM rows (crusty broken-BIOS palettes, ZERO rainbow!)
                local skipThis = (b.skipHud and tpageTx == 15) or (b.skipLowTx and tpageTx < 6)
                if not skipThis then
                    local step = (b.speed > 0) and math.floor(ph * 0.45) or 0
                    local hv = bit.band(wIdx * 2246822519 + step * 668265263, 0xFFFF)
                    if (hv % 100) < math.floor(25 + amp * 75) then
                        local cl = u16[clutIdx]
                        local cx6 = bit.band(cl, 0x3F)
                        local cy9 = bit.band(bit.rshift(cl, 6), 0x1FF)
                        local yXor = bit.band(math.floor(amp * 255) + bit.band(hv, 0x7F), 0x1FF)
                        local newY = bit.band(bit.bxor(cy9, yXor) + (hv % 17), 0x1FF)
                        local newX = bit.band(bit.bxor(cx6, bit.band(bit.rshift(hv, 8), math.max(1, math.floor(amp * 48)))), 0x3F)
                        u16[clutIdx] = bit.band(bit.bor(bit.lshift(newY, 6), newX), 0x7FFF)
                    end
                end

            elseif fx == 'uv_barcode' and isTex then
                -- TRUE PS1 AFFINE UV BARCODE TEAR: collapses/bit-crushes/swaps UVs into stretched barcode streaks!
                local skipThis = (b.skipHud and tpageTx == 15) or (b.skipLowTx and tpageTx < 6)
                if not skipThis then
                    local step = (b.speed > 0) and math.floor(ph * 0.5) or 0
                    local hv = bit.band(wIdx * 2654435761 + step * 374761393, 0xFFFF)
                    if (hv % 100) < math.floor(25 + amp * 75) then
                        local b0 = (wIdx + uvOffs[1]) * 4
                        local u0, v0 = mem[b0], mem[b0 + 1]
                        local kind = hv % 4
                        local mask = bit.band(math.floor(amp * 192), 0xF8)
                        for i = 1, nv do
                            local bi = (wIdx + uvOffs[i]) * 4
                            if kind == 0 then
                                -- Horizontal barcode stretch: pin all U to u0!
                                mem[bi] = u0
                                mem[bi + 1] = bit.band(bit.bxor(mem[bi + 1], bit.rshift(mask, 2)), 0xFF)
                            elseif kind == 1 then
                                -- Vertical barcode stretch: pin all V to v0!
                                mem[bi] = bit.band(bit.bxor(mem[bi], bit.rshift(mask, 2)), 0xFF)
                                mem[bi + 1] = v0
                            elseif kind == 2 then
                                -- U <-> V axis tear + bit-crush!
                                local tu, tv = mem[bi], mem[bi + 1]
                                mem[bi] = bit.band(tv, bit.bnot(bit.rshift(mask, 3)))
                                mem[bi + 1] = bit.band(tu, bit.bnot(bit.rshift(mask, 3)))
                            else
                                -- Raw UV bit-plane XOR offset into neighboring atlas sheet!
                                mem[bi] = bit.band(bit.bxor(mem[bi], mask), 0xFF)
                                mem[bi + 1] = bit.band(bit.bxor(mem[bi + 1], bit.rshift(mask, 1)), 0xFF)
                            end
                        end
                    end
                end

            elseif fx == 'poly_bitcrush' then
                -- TRUE PS1 SCREEN-SPACE VERTEX BIT-CRUSH & CLASSIC STRAY RAZOR SPIKES!
                local skipThis = (b.skipHud and isTex and tpageTx == 15) or (b.skipLowTx and isTex and tpageTx < 6)
                if not skipThis then
                    local step = (b.speed > 0) and math.floor(ph * 0.55) or 0
                    local hv = bit.band(wIdx * 2654435761 + step * 1597334677, 0xFFFF)
                    -- 1. Quantized bit-plane drop on vertices (authentic broken PS1 fixed-point snap)
                    local dropBits = (amp >= 0.72) and 31 or ((amp >= 0.42) and 15 or ((amp >= 0.18) and 7 or 3))
                    local keepMask = bit.bnot(dropBits)
                    for i = 1, nv do
                        local h = (wIdx + vOffs[i]) * 2
                        i16[h]     = clamp(bit.band(i16[h], keepMask), -512, 1023)
                        i16[h + 1] = clamp(bit.band(i16[h + 1], keepMask), -512, 1023)
                    end
                    -- 2. Classic PS1 stray razor spike tearing a single vertex off across the screen!
                    local spikeMod = math.max(2, math.floor(14 - amp * 11))
                    if (hv % spikeMod) == 0 then
                        local tv = (hv % nv) + 1
                        local h = (wIdx + vOffs[tv]) * 2
                        local xorX = bit.band(math.floor(amp * 240), 0x1E0)
                        local xorY = bit.band(math.floor(amp * 160), 0x0E0)
                        i16[h]     = clamp(bit.bxor(i16[h], xorX), -420, 740)
                        i16[h + 1] = clamp(bit.bxor(i16[h + 1], xorY), -360, 560)
                    end
                end

            elseif fx == 'subtractive_ghost' then
                -- TRUE PS1 GP0 SUBTRACTIVE DARK-MATTER BLENDING (abr=2: Back - Front!) + X-RAY GHOSTING!
                local skipThis = (b.skipHud and isTex and tpageTx == 15) or (b.skipLowTx and isTex and tpageTx < 6)
                if not skipThis then
                    local hv = bit.band(wIdx * 2654435761, 0xFFFF)
                    if (hv % 100) < math.floor(30 + amp * 70) then
                        -- Force GP0 Semi-Transparency bit (0x02) on polygon command!
                        mem[(wIdx + 1) * 4 + 3] = bit.bor(mem[(wIdx + 1) * 4 + 3], 0x02)
                        if isTex and tpageIdx then
                            -- Set PS1 hardware blend rate abr=2 (0x0040: Subtractive Back-Front!) or abr=1 (Additive X-Ray)
                            local abrBits = ((amp >= 0.55) and ((hv % 3) == 0)) and 0x0020 or 0x0040
                            u16[tpageIdx] = bit.band(bit.bor(bit.band(u16[tpageIdx], 0xFF9F), abrBits), 0x07FF)
                        end
                    end
                end

            elseif fx == 'sky_void_drop' then
                -- Neutralizes untextured sky/void backdrop polygons into GP0 NOP so no_clear burns infinite PS1 trails into empty space!
                if not isTex then
                    u32[wIdx] = bit.bor(0x01000000, bit.band(u32[wIdx], 0x00FFFFFF))
                    u32[wIdx + 1] = 0x00000000
                    return true
                end
            end
        end
    end

    -- FINAL STRUCTURAL PASS: Rewrite already-bent polygons in-place into TRUE PS1 HARDWARE WIREFRAME or POINT CLOUD!
    -- Runs AFTER all spatial/color bends so Wireframe & Point Cloud compose cleanly with Vortex, Shatter, Acid, etc.!
    local wfBend, pcBend = nil, nil
    for _, b in ipairs(bends) do
        if polyHash <= (b.spread / 100.0) then
            if b.fx == 'wireframe' then wfBend = b
            elseif b.fx == 'point_cloud' then pcBend = b end
        end
    end

    if wfBend or pcBend then
        local verts = {}
        local cols = {}
        for i = 1, nv do
            verts[i] = u32[wIdx + vOffs[i]]
            local cOff = colOffs[math.min(i, #colOffs)]
            cols[i] = bit.band(u32[wIdx + cOff], 0x00FFFFFF)
        end
        local activeB = wfBend or pcBend
        local amp = (activeB.strength or 75) / 100.0
        local ph = activeB.phase or 0
        -- Boost dark shading into bright neon vector colors proportional to strength!
        local function neonCol(origRgb, idxShift)
            if amp < 0.25 then return origRgb end
            local t = ph + polyHash * 6.283 + idxShift * 0.9
            local nr = math.floor(135 + 120 * math.sin(t))
            local ng = math.floor(135 + 120 * math.sin(t + 2.094))
            local nb = math.floor(135 + 120 * math.sin(t + 4.188))
            local or1 = bit.band(origRgb, 0xFF)
            local og1 = bit.band(bit.rshift(origRgb, 8), 0xFF)
            local ob1 = bit.band(bit.rshift(origRgb, 16), 0xFF)
            local mix = (amp - 0.25) / 0.75
            local rr = clamp(math.floor(or1 * (1 - mix) + nr * mix), 48, 255)
            local gg = clamp(math.floor(og1 * (1 - mix) + ng * mix), 48, 255)
            local bb = clamp(math.floor(ob1 * (1 - mix) + nb * mix), 48, 255)
            return bit.bor(rr, bit.lshift(gg, 8), bit.lshift(bb, 16))
        end

        local nextPtr = bit.band(u32[wIdx], 0x00FFFFFF)
        if wfBend then
            -- PS1 Quads are ordered v0, v1, v2, v3 (Z-order) -> perimeter is v0 -> v1 -> v3 -> v2 -> v0!
            local ring = isQuad and { 1, 2, 4, 3, 1 } or { 1, 2, 3, 1 }
            if count >= (1 + #ring * 2) and isGour then
                -- Gouraud Closed Polyline (GP0 0x58): c0|0x58, v0, c1, v1, ..., 0x55555555 (9 words tri / 11 words quad)
                local wc = 1
                u32[wIdx + wc] = bit.bor(0x58000000, neonCol(cols[ring[1]], 1)); wc = wc + 1
                u32[wIdx + wc] = verts[ring[1]]; wc = wc + 1
                for ri = 2, #ring do
                    u32[wIdx + wc] = neonCol(cols[ring[ri]], ri); wc = wc + 1
                    u32[wIdx + wc] = verts[ring[ri]]; wc = wc + 1
                end
                u32[wIdx + wc] = 0x55555555
                for pad = wc + 1, count do u32[wIdx + pad] = 0x00000000 end
                u32[wIdx] = bit.bor(bit.lshift(wc, 24), nextPtr)
            elseif count >= (2 + #ring) then
                -- Flat Closed Polyline (GP0 0x48): c0|0x48, v0, v1, ..., v0, 0x55555555 (6 words tri / 7 words quad)
                local wc = 1
                u32[wIdx + wc] = bit.bor(0x48000000, neonCol(cols[1], 1)); wc = wc + 1
                for ri = 1, #ring do
                    u32[wIdx + wc] = verts[ring[ri]]; wc = wc + 1
                end
                u32[wIdx + wc] = 0x55555555
                for pad = wc + 1, count do u32[wIdx + pad] = 0x00000000 end
                u32[wIdx] = bit.bor(bit.lshift(wc, 24), nextPtr)
            elseif count >= 4 then
                -- Compact 4-word polygon -> single bright PS1 line (GP0 0x40: 3 words)
                u32[wIdx + 1] = bit.bor(0x40000000, neonCol(cols[1], 1))
                u32[wIdx + 2] = verts[1]
                u32[wIdx + 3] = verts[2]
                for pad = 4, count do u32[wIdx + pad] = 0x00000000 end
                u32[wIdx] = bit.bor(bit.lshift(3, 24), nextPtr)
            end
        elseif pcBend then
            -- TRUE PS1 HARDWARE POINT CLOUD: emit GP0 0x60 (2x2..4x4 blocks) or GP0 0x68 (1x1 pixel dots) at polygon vertices!
            local dotSize = (amp >= 0.65) and 3 or ((amp >= 0.35) and 2 or 1)
            local wc = 0
            if dotSize == 1 then
                local maxDots = math.min(nv, math.floor(count / 2))
                for di = 1, maxDots do
                    u32[wIdx + wc + 1] = bit.bor(0x68000000, neonCol(cols[di], di))
                    u32[wIdx + wc + 2] = verts[di]
                    wc = wc + 2
                end
            else
                local wh = bit.bor(dotSize, bit.lshift(dotSize, 16))
                local maxDots = math.min(nv, math.floor(count / 3))
                for di = 1, maxDots do
                    u32[wIdx + wc + 1] = bit.bor(0x60000000, neonCol(cols[di], di))
                    u32[wIdx + wc + 2] = verts[di]
                    u32[wIdx + wc + 3] = wh
                    wc = wc + 3
                end
            end
            if wc > 0 then
                for pad = wc + 1, count do u32[wIdx + pad] = 0x00000000 end
                u32[wIdx] = bit.bor(bit.lshift(wc, 24), nextPtr)
            end
        end
    end

    return true
end

local function collectEffectiveGpuBends()
    local c = state.circuit
    local active = {}
    if c.surface then
        c.surface.phase = c.surface.phase + 0.108
        c.surface.hits = 0
        table.insert(active, c.surface)
    end
    for _, b in ipairs(c.gpuBends) do
        if b.enabled and not b.studioOnly and not state.gt2.native(b.fx) then
            b.phase = (b.phase or 0) + (b.speed or 30) * 0.0045
            table.insert(active, b)
        end
    end
    -- Also fold in any GPU-targeted Patchbay cables!
    for _, cab in ipairs(c.cables) do
        if cab.enabled then
            local sig = readPatchSourceSignal(cab.source, state.frameCount)
            local effStrength = clamp(math.floor(sig * (cab.gain or 75)), 0, 100)
            if effStrength >= 3 then
                local fxMap = {
                    gpu_tpage_hijack = 'tpage_hijack',
                    gpu_clut_rot = 'clut_rot',
                    gpu_uv_barcode = 'uv_barcode',
                    gpu_poly_bitcrush = 'poly_bitcrush',
                    gpu_subtractive = 'subtractive_ghost',
                    gpu_shatter = 'shatter',
                    gpu_vortex = 'vortex',
                    gpu_uv_tpage = 'liquid_uv',
                    gpu_gouraud = 'gouraud_acid',
                    gpu_spikes = 'spike_extrude',
                    gpu_wireframe = 'wireframe',
                    gpu_hsync = 'hsync_poly',
                    gpu_void_sky = 'void_sky',
                }
                local mappedFx = fxMap[cab.dest]
                if mappedFx then
                    cab.phase = (cab.phase or 0) + 0.14 * (0.2 + sig)
                    table.insert(active, {
                        fx = mappedFx,
                        strength = effStrength,
                        speed = 40,
                        spread = 100,
                        phase = cab.phase,
                    })
                    if cab.dest == 'gpu_uv_tpage' and effStrength > 45 then
                        table.insert(active, {
                            fx = 'tpage_roulette',
                            strength = effStrength,
                            speed = 35,
                            spread = 80,
                            phase = cab.phase,
                        })
                    end
                end
            end
        end
    end
    -- Fold in Dead or Alive live Arena GPU sliders (Arena Lighting, Arena Wave, Neon Lights)!
    if isDoaGpuActive() then
        local ds = state.doaSliders
        ds.gpuPhase = (ds.gpuPhase or 0) + 0.095
        if ds.arenaWave ~= 0 then
            table.insert(active, {
                fx = 'doa_stage_wave',
                strength = 85,
                speed = 40,
                spread = 100,
                phase = ds.gpuPhase,
            })
        end
        if ds.lightBias ~= 0 then
            table.insert(active, {
                fx = 'doa_light',
                strength = math.abs(ds.lightBias),
                bias = ds.lightBias,
                speed = 0,
                spread = 100,
                phase = ds.gpuPhase,
            })
        end
        if ds.neonLights ~= 0 then
            table.insert(active, {
                fx = 'gouraud_acid',
                strength = 78,
                speed = 45,
                spread = 100,
                phase = ds.gpuPhase,
                skipHud = true,
            })
        end
    end
    -- Fold in Germs live Hardware Corruption Deck (TPage Bleed, CLUT Rot, UV/Poly Tear, Depth Dark-Matter, Void Smear)!
    if isGermsGpuActive() then
        local gs = state.germsSliders
        gs.gpuPhase = (gs.gpuPhase or 0) + 0.085
        if gs.cityWave > 0 then
            table.insert(active, {
                fx = 'tpage_hijack',
                strength = gs.cityWave,
                speed = 24,
                spread = 100,
                phase = gs.gpuPhase,
                skipLowTx = true,
            })
        end
        if gs.propWarp > 0 then
            table.insert(active, {
                fx = 'clut_rot',
                strength = gs.propWarp,
                speed = 22,
                spread = 100,
                phase = gs.gpuPhase,
                skipLowTx = true,
            })
        end
        if gs.skyWarp > 0 then
            table.insert(active, {
                fx = 'uv_barcode',
                strength = gs.skyWarp,
                speed = 24,
                spread = 100,
                phase = gs.gpuPhase,
                skipLowTx = true,
            })
            if gs.skyWarp >= 22 then
                table.insert(active, {
                    fx = 'poly_bitcrush',
                    strength = gs.skyWarp,
                    speed = 24,
                    spread = 100,
                    phase = gs.gpuPhase,
                    skipLowTx = true,
                })
            end
        end
        if gs.lightBias > 0 then
            table.insert(active, {
                fx = 'subtractive_ghost',
                strength = gs.lightBias,
                speed = 20,
                spread = 100,
                phase = gs.gpuPhase,
                skipLowTx = true,
            })
            if gs.lightBias >= 35 then
                table.insert(active, {
                    fx = 'z_scramble',
                    strength = gs.lightBias,
                    speed = 20,
                    spread = 100,
                    phase = gs.gpuPhase,
                })
            end
        end
        if gs.acidFog ~= 0 then
            table.insert(active, {
                fx = 'no_clear',
                strength = 96,
                speed = 0,
                spread = 100,
                phase = gs.gpuPhase,
            })
            table.insert(active, {
                fx = 'sky_void_drop',
                strength = 100,
                speed = 0,
                spread = 100,
                phase = gs.gpuPhase,
            })
        end
    end
    return active
end

local function runGpuPipelinePass()
    local bends = collectEffectiveGpuBends()
    if #bends == 0 then
        state.circuit.telemetry.lastPolysBent = 0
        state.circuit.telemetry.lastNoClearDrops = 0
        return
    end

    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local u16 = ffi.cast('uint16_t*', mem)
    local i16 = ffi.cast('int16_t*', mem)
    local tel = state.circuit.telemetry
    local cx = (tel.dispW or 320) * 0.5
    local cy = (tel.dispH or 240) * 0.5
    local touched = 0
    tel.lastNoClearDrops = 0

    -- Apply true PS1 hardware DRAWENV bends (Hall of Mirrors isbg=0, Acid Void Sky, GP0 0xE2 Texture Window!)
    tickDrawEnvHardwareBends(bends)

    -- Check if Z-Order Reversal (Inside-Out 3D!) or Z-Scramble is active
    local zRevBend, zScrBend = nil, nil
    for _, b in ipairs(bends) do
        if b.fx == 'z_reverse' then zRevBend = b
        elseif b.fx == 'z_scramble' then zScrBend = b end
    end

    -- Fast Path: Walk live DMA2 Ordering Table heads discovered from HWEvents!
    if #tel.otHeads > 0 then
        local visitedHeads = {}
        for _, head in ipairs(tel.otHeads) do
            if not visitedHeads[head] and head >= 0x010000 and head < 0x1FFFF0 then
                visitedHeads[head] = true
                local ptr = head
                local steps = 0
                local collectZ = (zRevBend ~= nil or zScrBend ~= nil)
                local chain = collectZ and {} or nil
                local polyPos = collectZ and {} or nil
                local seenPtr = collectZ and {} or nil
                local cleanEnd = false

                while ptr ~= 0xFFFFFF and ptr >= 0x010000 and ptr < 0x1FFFF0 and steps < 5000 do
                    if collectZ then
                        if seenPtr[ptr] then break end
                        seenPtr[ptr] = true
                    end
                    steps = steps + 1
                    local wIdx = bit.rshift(ptr, 2)
                    local hdr = u32[wIdx]
                    local count = bit.rshift(hdr, 24)
                    local nextP = bit.band(hdr, 0x00FFFFFF)
                    local isPoly = false
                    if count >= 3 and count <= 16 then
                        local cmd0 = bit.rshift(u32[wIdx + 1], 24)
                        local didBend = transformSingleGpuPacket(mem, u32, u16, i16, wIdx, count, bends, cx, cy, state.frameCount)
                        if didBend then
                            touched = touched + 1
                            if cmd0 >= 0x20 and cmd0 <= 0x3F then isPoly = true end
                        end
                    end
                    if collectZ then
                        table.insert(chain, ptr)
                        -- Strictly permute ONLY validated 3D polygons (never head, DR_ENV, setup, HUD, or OT buckets!)
                        if isPoly and #chain > 1 then
                            table.insert(polyPos, #chain)
                        end
                    end
                    if nextP == 0xFFFFFF then cleanEnd = true end
                    ptr = nextP
                end

                -- Physically permute ONLY validated 3D polygon slots in-place for 100% crash-free Inside-Out 3D / Z-Scramble!
                if collectZ and cleanEnd and #polyPos >= 8 then
                    local m = #polyPos
                    local curSig = string.format('%x_%x_%d', chain[polyPos[1]], chain[polyPos[m]], m)
                    if not zRevBend or tel.zRevLastSig[head] ~= curSig then
                        local origChain = {}
                        for i = 1, #chain do origChain[i] = chain[i] end
                        if zRevBend then
                            local lo, hi = 1, m
                            while lo < hi do
                                local a, b = polyPos[lo], polyPos[hi]
                                chain[a], chain[b] = chain[b], chain[a]
                                lo = lo + 1; hi = hi - 1
                            end
                            tel.zRevLastSig[head] = string.format('%x_%x_%d', chain[polyPos[1]], chain[polyPos[m]], m)
                        end
                        if zScrBend then
                            local swaps = math.max(2, math.floor(m * ((zScrBend.strength or 65) / 100.0)))
                            for _ = 1, swaps do
                                local a = polyPos[randInt(1, m)]
                                local b = polyPos[randInt(1, m)]
                                chain[a], chain[b] = chain[b], chain[a]
                            end
                        end
                        local nChain = #chain
                        for i = 1, nChain do
                            local curNode = chain[i]
                            local nextNode = (i < nChain) and chain[i + 1] or 0xFFFFFF
                            local origNext = (i < nChain) and origChain[i + 1] or 0xFFFFFF
                            if curNode ~= origChain[i] or nextNode ~= origNext then
                                local pw = bit.rshift(curNode, 2)
                                u32[pw] = bit.bor(bit.band(u32[pw], 0xFF000000), nextNode)
                            end
                        end
                    end
                end
            end
        end
    end

    -- Fallback Path: If OT heads weren't found yet OR stale OT heads yielded 0 polygons (e.g. after save state load), clear stale heads & scan live RAM packets!
    if touched == 0 then
        if #tel.otHeads > 0 then tel.otHeads = {} end
        local wIdx = 0x4000
        local maxW = 0x7FFFC
        while wIdx < maxW do
            local hdr = u32[wIdx]
            local count = bit.rshift(hdr, 24)
            if count >= 3 and count <= 12 then
                local nextPtr = bit.band(hdr, 0x00FFFFFF)
                if nextPtr == 0xFFFFFF or (nextPtr >= 0x010000 and nextPtr < 0x1FFFF0 and bit.band(nextPtr, 3) == 0) then
                    if transformSingleGpuPacket(mem, u32, u16, i16, wIdx, count, bends, cx, cy, state.frameCount) then
                        touched = touched + 1
                        wIdx = wIdx + count
                    end
                end
            end
            wIdx = wIdx + 1
        end
    end

    if touched > 0 then
        tel.lastPolysBent = touched
        tel.lastPolysBentFrame = state.frameCount
    elseif (state.frameCount - (tel.lastPolysBentFrame or 0)) > 8 then
        tel.lastPolysBent = 0
    end
end

-- ---- ENGINE 2: LIVING LFO MEMORY WAVES (GTE MATRICES, HOT MOTION, VERTICES, SCRATCHPAD, WILD) ----
local function buildWaveTargets(zone, spread, customStart, customEnd)
    local r = state.circuit.radar
    local mem = (zone == 'scratchpad') and PCSX.getScratchPtr() or getMem()
    local i16 = ffi.cast('int16_t*', mem)
    local targets = {}
    spread = clamp(math.floor(spread or 24), 1, 400)

    if zone == 'scratchpad' then
        for _ = 1, math.min(spread, 128) do
            local off = randInt(0, 500) * 2
            table.insert(targets, { addr = off, orig = i16[off / 2], phaseOff = randInt(0, 628) * 0.01, sign = (randInt(0, 1) == 0) and 1 or -1 })
        end
        return targets
    end

    local pool = nil
    if zone == 'gte_matrices' then
        if #r.gteMatrices == 0 then runCircuitRadarScan() end
        pool = r.gteMatrices
    elseif zone == 'hot_motion' then
        if #r.hotMotion == 0 then runCircuitRadarScan() end
        pool = r.hotMotion
    elseif zone == 'vertex_clusters' then
        if #r.vertexClusters == 0 then runCircuitRadarScan() end
        pool = r.vertexClusters
    end

    local seen = {}
    if pool and #pool > 0 then
        local count = math.min(spread, #pool)
        for _ = 1, count do
            local base = pool[randInt(1, #pool)]
            -- For GTE matrices, perturb 1..3 entries of the 3x3 matrix; for vertices, perturb x/y/z
            local subOff = 0
            if zone == 'gte_matrices' then subOff = randInt(0, 8) * 2
            elseif zone == 'vertex_clusters' then subOff = randInt(0, 2) * 2 end
            local addr = clamp(base + subOff, 0x010000, RAM_SIZE - 4)
            if not seen[addr] then
                seen[addr] = true
                table.insert(targets, { addr = addr, orig = i16[addr / 2], phaseOff = randInt(0, 628) * 0.01, sign = (randInt(0, 1) == 0) and 1 or -1 })
            end
        end
    else
        -- Wild RAM (or fallback when radar pool is empty)
        local sA = clamp(math.floor(customStart or 0x080000), 0x010000, RAM_SIZE - 8)
        local eA = clamp(math.floor(customEnd or 0x1EFFFF), sA + 8, RAM_SIZE - 4)
        local span = eA - sA
        for _ = 1, spread do
            for _ = 1, 20 do
                local off = randInt(0, span); off = off - (off % 2)
                local addr = sA + off
                local v = i16[addr / 2]
                local uv = bit.band(v, 0xFFFF)
                if not seen[addr] and v ~= 0 and not (uv >= 0x8000 and uv <= 0x801F) then
                    seen[addr] = true
                    table.insert(targets, { addr = addr, orig = v, phaseOff = randInt(0, 628) * 0.01, sign = (randInt(0, 1) == 0) and 1 or -1 })
                    break
                end
            end
        end
    end
    return targets
end

local function tickLivingWaves()
    local waves = state.circuit.waves
    if #waves == 0 then return end
    local mainMem = getMem()
    local mainI16 = ffi.cast('int16_t*', mainMem)
    local scratchI16 = nil
    local touchedAny = false

    for _, w in ipairs(waves) do
        if w.enabled and #w.targets > 0 then
            touchedAny = true
            local i16 = mainI16
            if w.zone == 'scratchpad' then
                if not scratchI16 then scratchI16 = ffi.cast('int16_t*', PCSX.getScratchPtr()) end
                i16 = scratchI16
            end
            w.phase = (w.phase or 0) + (w.speed or 35) * 0.0042
            local amp = (w.zone == 'gte_matrices') and ((w.depth / 100.0) * 1800)
                or (w.zone == 'vertex_clusters' and ((w.depth / 100.0) * 650) or ((w.depth / 100.0) * 240))
            local wf = w.waveform or 'sine'
            local targets = w.targets

            if wf == 'mirror' and #targets >= 2 then
                local doSwap = (math.sin(w.phase) > 0)
                for i = 1, #targets - 1, 2 do
                    local a, b = targets[i], targets[i + 1]
                    if doSwap then
                        i16[a.addr / 2] = b.orig
                        i16[b.addr / 2] = a.orig
                    else
                        i16[a.addr / 2] = a.orig
                        i16[b.addr / 2] = b.orig
                    end
                end
            else
                for _, t in ipairs(targets) do
                    local ph = w.phase + t.phaseOff
                    local val = t.orig
                    if wf == 'sine' then
                        val = clampI16(t.orig + math.sin(ph) * amp * t.sign)
                    elseif wf == 'saw' then
                        local saw = ((ph % 6.28318) / 3.14159) - 1.0
                        val = clampI16(t.orig + saw * amp * t.sign)
                    elseif wf == 'pulse' then
                        local s = math.sin(ph)
                        val = (s > 0.65) and clampI16(t.orig + amp * t.sign) or t.orig
                    elseif wf == 'bitrot' then
                        local bitIdx = math.floor(ph * 1.5) % clamp(math.floor(4 + (w.depth / 100.0) * 11), 4, 15)
                        val = clampI16(bit.bxor(bit.band(t.orig, 0xFFFF), bit.lshift(1, bitIdx)))
                        if val >= 32768 then val = val - 65536 end
                    elseif wf == 'gravity' then
                        local drift = ((w.phase * 18) % math.max(16, amp * 2)) * t.sign
                        val = clampI16(t.orig + drift)
                    end
                    i16[t.addr / 2] = val
                end
            end
        end
    end
    if touchedAny then safeInvalidateCache() end
end

-- ---- ENGINE 3 & 4: MODULAR HARDWARE PATCHBAY (VRAM/RAM) + 60 FPS DIRECT LUAJIT VRAM SIGNAL FX ----
local function tickPatchbayAndVramFx()
    local c = state.circuit
    local tel = c.telemetry

    -- A. Handle RAM Cross-Wire Patchbay Cables
    local mainU16 = ffi.cast('uint16_t*', getMem())
    for _, cab in ipairs(c.cables) do
        if cab.enabled and cab.dest == 'ram_crosswire' and cab.pairs then
            local sig = readPatchSourceSignal(cab.source, state.frameCount)
            local activeCount = math.floor(#cab.pairs * clamp(sig * (cab.gain / 60.0), 0, 1))
            for i = 1, #cab.pairs do
                local pr = cab.pairs[i]
                if i <= activeCount then
                    local sv = mainU16[pr.src / 2]
                    if cab.mode == 'xor' then
                        mainU16[pr.dst / 2] = bit.bxor(pr.orig, sv)
                    elseif cab.mode == 'add' then
                        mainU16[pr.dst / 2] = bit.band(pr.orig + bit.rshift(sv, 2), 0xFFFF)
                    else
                        mainU16[pr.dst / 2] = sv
                    end
                else
                    mainU16[pr.dst / 2] = pr.orig
                end
            end
        end
    end

    -- B. Detect live non-black framebuffer page (tx, ty) for GPU Mirror World (using read-only getVRAM().data!)
    local hasMirrorWorld = false
    for _, b in ipairs(c.gpuBends) do
        if b.enabled and b.fx == 'mirror_world' then hasMirrorWorld = true; break end
    end
    if hasMirrorWorld then
        pcall(function()
            local vramSlice = PCSX.GPU.getVRAM()
            if not vramSlice or not vramSlice.data then return end
            local px16 = ffi.cast('const uint16_t*', vramSlice.data)
            -- Check common PS1 double-buffer framebuffer origins: (0,0), (512,256), (0,256), (320,0), (512,0)
            local candidates = {
                { x = 512, y = 256, tx = 8, ty = 1 },
                { x = 0,   y = 0,   tx = 0, ty = 0 },
                { x = 0,   y = 256, tx = 0, ty = 1 },
                { x = 320, y = 0,   tx = 5, ty = 0 },
                { x = 512, y = 0,   tx = 8, ty = 0 },
            }
            local bestTx, bestTy, bestScore = 0, 0, -1
            for _, cand in ipairs(candidates) do
                local score = 0
                for dy = 32, 200, 24 do
                    local rOff = (cand.y + dy) * 1024 + cand.x
                    for dx = 24, 240, 32 do
                        local rgb = bit.band(px16[rOff + dx], 0x7FFF)
                        if rgb ~= 0 then score = score + 1 end
                    end
                end
                if score > bestScore then
                    bestScore = score
                    bestTx = cand.tx
                    bestTy = cand.ty
                end
            end
            tel.liveMirrorTx = bestTx
            tel.liveMirrorTy = bestTy
        end)
    end
end

-- Change the samples played by the game's own SPU voices. Work on an in-memory
-- copy of this frame's state, keeping the original slice intact for Undo.
do
    local sampleModes = { splice=true, ['repeat']=true, reverse=true, texture=true,
        tr1_scratch='tr1', tr1_chime='tr1', doa_exchange='doa', doa_ring='doa',
        gt2_misfire='gt2', gt2_whine='gt2', germs_echo='germs', germs_wobble='germs' }
    local bankSize = 0x80000

    -- PCSX.getSaveStateProtoSchema(): SaveState.spu (6), SPU.ram (1), SPU.ports (2).
    -- Walk length-delimited fields, never search for a byte signature in RAM.
    local function field(bytes, pos, limit, wanted)
        local function varint()
            local n, scale = 0, 1
            for i=1,10 do
                if pos >= limit then return nil end
                local b = bytes[pos]
                pos = pos + 1
                n = n + (b%128)*scale
                if b < 128 then return n end
                scale = scale * 128
            end
        end
        local found, length
        while pos < limit do
            local tag = varint()
            if not tag or tag < 8 or tag > 0xffffffff then return end
            local kind, id = tag%8, math.floor(tag/8)
            if kind == 2 then
                local size = varint()
                if not size or size > limit-pos then return end
                if id == wanted then
                    if found then return end
                    found, length = pos, size
                end
                pos = pos+size
            elseif id == wanted then return
            elseif kind == 0 then
                if not varint() then return end
            elseif kind == 1 then pos = pos+8
            elseif kind == 5 then pos = pos+4
            else return end
        end
        if pos == limit then return found, length end
    end

    local function sampleBank(slice)
        local bytes = ffi.cast('const uint8_t*', slice.data)
        local spu, size = field(bytes, 0, tonumber(slice.size), 6)
        if not spu then return end
        local ram, count = field(bytes, spu, spu+size, 1)
        local ports, length = field(bytes, spu, spu+size, 2)
        if count ~= bankSize or length ~= 512 then return end
        local function addr(at) return 8*(bytes[ports+at]+256*bytes[ports+at+1]) end
        -- Stay above the capture buffers and below the reverb work area.
        local limit = addr(0x1a2)
        if limit == 0 then limit = bankSize end
        local starts = {}
        for v=0,23 do
            local start = addr(v*16+6)
            starts[start-start%16] = true
        end
        local runs, first, used, matched = {}, nil, false, false
        for at=0x1000,limit-16,16 do
            local header, flag = bytes[ram+at], bytes[ram+at+1]
            if header > 0x4c or header%16 > 12 or flag > 7 then
                first, used = nil, false
            else
                if not first then first = at end
                if starts[at] then used = true end
                if flag%2 == 1 then
                    local blocks = (at-first)/16+1
                    if blocks >= 4 then
                        runs[#runs+1] = { start=first, blocks=blocks }
                        matched = matched or used
                    end
                    first, used = nil, false
                end
            end
        end
        if matched then return ram, runs, starts end
    end

    -- Voice start registers observed in Lara's Home (US v1.1): four steps,
    -- landing and wall impact. Fingerprint the second and final ADPCM blocks
    -- of each sample. They stay intact so a second roll can verify the bank.
    local movement = {
        {0x1010, 23, 0xbb525e09}, {0x1190, 30, 0x7ec09e91},
        {0x1380, 24, 0x78d0b7b8}, {0x1510, 34, 0x6fa1d359},
        {0x51b0, 34, 0x3656200a}, {0xb050, 127, 0xb8fd9f93},
    }
    -- US Tina vs Bass: voice starts during the punches and kick, followed
    -- by the knockdown. Each run has a loop-start marker in block two.
    local strikes = {
        {0xfb90, 123, 0x8673a41d}, {0x1010, 161, 0xfd1d5edf},
        {0x24e0, 124, 0xa379b155}, {0x13440, 74, 0x8eea333a},
        {0xdb60, 265, 0x4456888e}, {0xd310, 132, 0x7ef613da},
    }
    -- These same five pitched loops played throughout the Shelby replay on
    -- both US discs. Check the loop start and every repeat flag before edits.
    local engines = {
        {0x23eb0, 707, 0x3fe3adfa}, {0x2fa40, 477, 0xfb38e6d4},
        {0x3c360, 472, 0x1ee63f13}, {0x3e0e0, 522, 0x2b9bc538},
        {0x40180, 593, 0x6e48b356},
    }
    -- Downtown Newtown: two movement cues and the long sample in progress
    -- by the blue car. The last voice starts two silent blocks into its run.
    local street = {
        {0x1010, 112, 0x97b468a3}, {0x1dee0, 215, 0x709efaef},
        {0x40a50, 838, 0x3fe5d0d7, 2},
    }
    local profiles = {
        tr1 = { samples=movement, marker=0, serials={['SLUS_001.52']=true},
            required='Tomb Raider (USA), SLUS_001.52',
            mismatch="Movement samples do not match. Try Lara's Home in Tomb Raider (USA) v1.1." },
        doa = { samples=strikes, marker=4, serials={['SLUS_006.06']=true},
            required='Dead or Alive (USA), SLUS_006.06',
            mismatch='Strike samples do not match. Try Tina vs Bass in Dead or Alive (USA).' },
        gt2 = { samples=engines, marker=2, loop=true, serials={['SCUS_944.55']=true,['SCUS_944.88']=true},
            required='Gran Turismo 2 (USA), Arcade or Simulation',
            mismatch='Engine loops do not match. Try the Shelby replay on the US Arcade or Simulation disc.' },
        germs = { samples=street, marker=4, serials={['SLPS_021.07']=true},
            required='Germs, SLPS_021.07',
            mismatch='Street samples do not match. Try Downtown Newtown on Day 1.' },
    }
    local function profileBank(slice, ram, runs, starts, profile)
        local original = ffi.cast('const uint8_t*', slice.data)+ram
        local found, targets, playing = {}, {}, false
        for _, run in ipairs(runs) do found[run.start] = run.blocks end
        for _, entry in ipairs(profile.samples) do
            local start, size, signature = unpack(entry)
            local padding = entry[4] or 0
            if found[start-16*padding] ~= size+padding then return end
            if starts[start] then playing = true end
            local last = start+16*(size-1)
            if original[last+1] ~= (profile.loop and 3 or 1) then return end
            for j=-16*padding,15 do if original[start+j] ~= 0 then return end end
            if original[start+17] ~= profile.marker then return end
            for at=start+32,last-16,16 do
                local flag = profile.loop and (at == start+32 and 6 or 2) or 0
                if original[at+1] ~= flag then return end
            end
            local hash = 0
            for _, at in ipairs({start+16,last}) do
                for j=0,15 do hash = (hash*33+original[at+j])%4294967296 end
            end
            if hash ~= signature then return end
            -- Skip the initial silent block, fingerprint and end block.
            targets[#targets+1] = {start=start+32, blocks=size-3}
        end
        if slice.data and (not profile.loop or playing) then return targets end
    end

    -- Read the packed signed deltas, bypassing the header and flags.
    local function sampleDelta(original, run, pos)
        local b = original[run.start+16*math.floor(pos/28)+2+math.floor(pos%28/2)]
        return pos%2 == 0 and b%16 or math.floor(b/16)
    end

    local function rewriteMovement(original, data, run, mode, count, cut, random)
        local length = run.blocks*28
        local chime = mode == 'tr1_chime'
        local grain = chime and 6+random(11) or 2+random(6)
        local origin, period, step
        for i=0,count-1 do
            local at = run.start+16*((cut+i)%run.blocks)
            local phase = i%grain
            if phase == 0 then
                origin = random(length)
                period = 8+random(43)
                step = (1+random(6))*(i%(grain*2) == 0 and 1 or -1)
            end
            local function read(j)
                local offset = 28*phase+j
                -- Loop a short waveform for each note, or shuttle back and
                -- forth through the sample at different speeds per grain.
                local pos = origin+(chime and offset%period or math.floor(offset*step/2))
                return sampleDelta(original, run, pos%length)
            end
            data[at] = chime and 1+math.floor(phase*3/grain) or 1
            for j=0,13 do data[at+2+j] = read(j*2)+16*read(j*2+1) end
        end
    end

    local function rewriteStrike(original, data, runs, index, mode, count, cut, random)
        local run = runs[index]
        if mode == 'doa_exchange' then
            -- Trade bursts between the attack and knockdown groups. Read
            -- only from the unmodified bank and retain the owner's flags.
            local group = index <= 3 and 4 or 1
            local burst = 12+random(39)
            local donor, base
            for i=0,count-1 do
                if i%burst == 0 then
                    donor = runs[group+random(3)]
                    base = random(donor.blocks)
                end
                local source = donor.start+16*((base+i%burst)%donor.blocks)
                local at = run.start+16*((cut+i)%run.blocks)
                data[at] = original[source]
                ffi.copy(data+at+2, original+source+2, 14)
            end
            return
        end

        -- Each strike excites two short feedback delays. Pack their ringing
        -- response back into the sample itself, with no predictor or new loop.
        local function delay(period, feedback)
            local taps, pos = {}, 0
            return function(x)
                local y = math.max(-12,math.min(12,x+feedback*(taps[pos] or 0)))
                taps[pos] = y
                pos = (pos+1)%period
                return y
            end
        end
        local a, b = delay(9+random(43),0.985), delay(7+random(61),-0.975)
        local function ring(n)
            local x = n < 8 and n or n-16
            local y = math.floor((a(x)+b(x))*0.38+0.5)
            return math.max(-7,math.min(7,y))%16
        end
        for i=0,count-1 do
            local at = run.start+16*((cut+i)%run.blocks)
            data[at] = 1
            for j=2,15 do
                local byte = original[at+j]
                local low = ring(byte%16)
                data[at+j] = low+16*ring(math.floor(byte/16))
            end
        end
    end

    local function rewriteEngine(original, data, run, mode, count, cut, random)
        if mode == 'gt2_misfire' then
            -- Short bursts from the same engine, separated by missing firings.
            -- Only change the predictor/shift and deltas, never the loop flags.
            local span, fire, base, phase = 0, 0, 0, 0
            for i=0,count-1 do
                if phase == span then
                    fire, base, phase = 5+random(24), random(run.blocks), 0
                    span = fire+7+random(48)
                end
                local at = run.start+16*((cut+i)%run.blocks)
                if phase < fire then
                    local source = run.start+16*((base+phase)%run.blocks)
                    data[at] = 1+math.floor(phase*3/fire)
                    ffi.copy(data+at+2,original+source+2,14)
                else
                    -- Maximum attenuation leaves the original deltas intact.
                    -- A later whine can still select a cycle from this gap.
                    data[at] = 12
                end
                phase = phase+1
            end
            return
        end
        -- Vary the speed through a tiny cycle of engine deltas. The
        -- game's own RPM/panning still drives each voice reading the result.
        local width = 16+random(56)
        local base = random(run.blocks*28-width)
        local sweep = 18+random(93)
        local phase = 0
        for i=0,count-1 do
            local at = run.start+16*((cut+i)%run.blocks)
            local speed = 0.5+math.abs(i%(2*sweep)-sweep)*2/sweep
            local function nextDelta()
                local delta = sampleDelta(original, run, base+math.floor(phase))
                phase = (phase+speed)%width
                return delta
            end
            data[at] = 2
            for j=2,15 do
                local low = nextDelta()
                data[at+j] = low+16*nextDelta()
            end
        end
    end

    local function rewriteStreet(original, data, run, mode, count, cut, random)
        if mode == 'germs_echo' then
            -- Play each fragment several times, halving the ADPCM deltas
            -- with each repeat. Reset the predictor at each discontinuity.
            local length = 6+random(math.min(42,math.floor(run.blocks/5)))
            local repeats = 3+random(3)
            local base
            for i=0,count-1 do
                local age = math.floor(i/length)%repeats
                if i%(length*repeats) == 0 then base = random(run.blocks) end
                local source = run.start+16*((base+i%length)%run.blocks)
                local at = run.start+16*((cut+i)%run.blocks)
                local header = original[source]
                local predictor = i%length == 0 and 0 or header-header%16
                data[at] = predictor+math.min(12,header%16+age)
                ffi.copy(data+at+2,original+source+2,14)
            end
            return
        end
        -- Stretch and compress the entire street cue in waves, with brief
        -- reversals. Fixed-point steps keep a locked seed reproducible.
        local span, depth = 8+random(48), 18+random(48)
        local pos, length = random(run.blocks*28)*16, run.blocks*28*16
        for i=0,count-1 do
            local at = run.start+16*((cut+i)%run.blocks)
            local scale = math.abs(i%(span*2)-span)
            local step = 16-depth+math.floor(2*depth*scale/span)
            data[at] = 1
            for j=2,15 do
                local low = sampleDelta(original,run,math.floor(pos/16))
                pos = (pos+step)%length
                data[at+j] = low+16*sampleDelta(original,run,math.floor(pos/16))
                pos = (pos+step)%length
            end
        end
    end

    local function rewrite(slice, ram, runs, mode, seed, strength)
        local original = ffi.cast('const uint8_t*', slice.data)+ram
        local data = ffi.new('uint8_t[?]', bankSize)
        ffi.copy(data, original, bankSize)
        local texture
        if mode == 'texture' then
            texture = PCSX.GPU.getVRAM()
            if not texture or not texture.data or (tonumber(texture.size) or 0) < 1048576 then return end
        end
        local pixels = texture and ffi.cast('const uint8_t*', texture.data)
        local function random(n)
            seed = bit.bxor(seed, bit.lshift(seed,13))
            seed = bit.bxor(seed, bit.rshift(seed,17))
            seed = bit.bxor(seed, bit.lshift(seed,5))
            return bit.band(seed,0x7fffffff)%n
        end
        local changed = 0
        local game = sampleModes[mode]
        if profiles[game] then
            for index, run in ipairs(runs) do
                local count = math.max(1, math.floor(run.blocks*strength/100))
                if game == 'germs' then
                    rewriteStreet(original, data, run, mode, count, random(run.blocks), random)
                elseif game == 'gt2' then
                    rewriteEngine(original, data, run, mode, count, random(run.blocks), random)
                elseif game == 'doa' then
                    rewriteStrike(original, data, runs, index, mode, count, random(run.blocks), random)
                else
                    rewriteMovement(original, data, run, mode, count, random(run.blocks), random)
                end
                changed = changed+count
            end
            if slice.data then return ffi.string(data,bankSize), changed end
            return
        end
        for index, run in ipairs(runs) do
            local count = math.max(1, math.floor(run.blocks*strength/100))
            local cut = random(run.blocks)
            local donor = runs[(index+random(math.max(1,#runs-1)))%#runs+1]
            local base, period = random(run.blocks), 1+random(math.min(20,run.blocks))
            local stripe, stride = random(1048576), 1+random(64)
            local grain = 2+random(30)
            for i=0,count-1 do
                local at = run.start+16*((cut+i)%run.blocks)
                local source = run.start
                if mode == 'texture' then
                    -- Feed texel nibbles to the *existing* sample, with no
                    -- feedback filter and attenuated deltas for raw pixel data.
                    data[at] = 3+random(3)
                    for j=2,15 do data[at+j] = pixels[(stripe+j+i*stride)%1048576] end
                else
                    if mode == 'splice' then
                        if i%grain == 0 then base = random(donor.blocks) end
                        source = donor.start+16*((base+i%grain)%donor.blocks)
                    elseif mode == 'repeat' then
                        source = source+16*((base+i%period)%run.blocks)
                    else
                        -- Reverse both the block order and the two signed
                        -- prediction deltas in each byte, in shuffled grains.
                        if i%grain == 0 then base = random(run.blocks) end
                        source = source+16*((base-i%grain)%run.blocks)
                    end
                    local header = original[source]
                    data[at] = header-header%16+math.min(12,header%16+1)
                    if mode == 'reverse' then
                        for j=2,15 do
                            local b = original[source+17-j]
                            data[at+j] = (b%16)*16+math.floor(b/16)
                        end
                    else
                        ffi.copy(data+at+2, original+source+2, 14)
                    end
                end
                -- Byte 1 belongs to the destination. Never move end/loop flags.
                changed = changed+1
            end
        end
        -- Keep the owners of both ffi pointers alive through the last read.
        if not slice.data or (texture and not texture.data) then return end
        return ffi.string(data,bankSize), changed
    end

    PCSX.WebServer.Handlers['spu_glitch'] = wrapHandler(function(req)
        local p = parseParams(req)
        local seed, strength = tonumber(p.seed or 1), tonumber(p.strength or 85)
        if not sampleModes[p.mode] or not seed or seed < 1 or seed > 4294967295 or seed%1 ~= 0
            or not strength or strength < 1 or strength > 100 or strength%1 ~= 0 then
            return jsonResponse('{"ok":false,"error":"Invalid sound RAM edit."}', '400 Bad Request')
        end
        local profile = profiles[sampleModes[p.mode]]
        if profile and not profile.serials[detectDiscSerial()] then
            return jsonResponse('{"ok":false,"error":"Requires '..profile.required..'."}', '409 Conflict')
        end
        local before = captureUndoSnapshot()
        if not before then
            return jsonResponse('{"ok":false,"error":"Wait for gameplay to resume before editing sound RAM."}', '409 Conflict')
        end
        local slice = before.saveState
        local ram, runs, starts = sampleBank(slice)
        if not ram then
            return jsonResponse('{"ok":false,"error":"No compatible sound bank. Trigger a sound in the game and try again."}', '409 Conflict')
        end
        if profile then
            runs = profileBank(slice, ram, runs, starts, profile)
            if not runs then
                return jsonResponse('{"ok":false,"error":"'..profile.mismatch..'"}', '409 Conflict')
            end
        end
        local bytes, count = rewrite(slice, ram, runs, p.mode, seed, strength)
        if not bytes or bytes == ffi.string(ffi.cast('const uint8_t*',slice.data)+ram,bankSize) then
            return jsonResponse('{"ok":false,"error":"No sound samples changed. Try another scene or seed."}', '409 Conflict')
        end
        if parseBool(p.checkOnly, false) then return jsonResponse('{"ok":true}') end
        local copy = Support.File.buffer()
        if tonumber(copy:write(slice)) ~= tonumber(slice.size) or tonumber(copy:writeAt(bytes,ram)) ~= bankSize then
            return jsonResponse('{"ok":false,"error":"Could not stage the sound bank."}', '409 Conflict')
        end
        local ok, loaded = state.gt2.loadHistory(copy)
        if not ok or loaded == false then
            return jsonResponse('{"ok":false,"error":"The emulator declined the sound bank."}', '409 Conflict')
        end
        commitUndoSnapshot(before)
        return jsonResponse(string.format('{"ok":true,"blocks":%d,"samples":%d,"undoStamp":%d}', count,#runs,state.undoStamp))
    end)
end

-- ---- ENGINE 5: REAL PLAYSTATION 1 SPU SOUND-CHIP CIRCUIT BENDER & ADPCM SYNESTHESIA ----
local function tickSpuCircuitEngine()
    local c = state.circuit
    local active = {}
    for _, sb in ipairs(c.spuBends) do
        if sb.enabled then
            sb.phase = (sb.phase or 0) + (sb.speed or 35) * 0.006
            table.insert(active, sb)
        end
    end
    -- Fold in any SPU-targeted Patchbay cables (External Music FFT / Joypad / Motion -> Real SPU Chip!)
    for _, cab in ipairs(c.cables) do
        if cab.enabled then
            local sig = readPatchSourceSignal(cab.source, state.frameCount)
            local eff = clamp(math.floor(sig * (cab.gain or 80)), 0, 100)
            if eff >= 6 then
                if cab.dest == 'spu_pitch' then
                    cab.phase = (cab.phase or 0) + 0.16
                    table.insert(active, { fx = 'pitch_melt', strength = eff, speed = 50, phase = cab.phase })
                elseif cab.dest == 'spu_reverb' then
                    table.insert(active, { fx = 'reverb_cavern', strength = eff, speed = 35, phase = state.frameCount * 0.08 })
                elseif cab.dest == 'spu_fm_noise' then
                    table.insert(active, { fx = (eff > 55) and 'noise_crush' or 'fm_synth', strength = eff, speed = 40, phase = state.frameCount * 0.1 })
                end
            end
        end
    end
    if #active == 0 then return end

    local cmds = {}
    local function pushReg(regOff, val)
        table.insert(cmds, { regOff, bit.band(math.floor(val), 0xFFFF) })
    end

    local synBend = nil
    for _, sb in ipairs(active) do
        local fx = sb.fx
        local amp = (sb.strength or 65) / 100.0
        local ph = sb.phase or (state.frameCount * 0.08)

        if fx == 'pitch_melt' then
            -- Modulate real PS1 SPU Voice Pitch registers (0x1C04 + v*16) across active voices!
            local basePitch = math.floor(0x1000 * (0.45 + 1.35 * (0.5 + 0.5 * math.sin(ph))))
            local spreadAmt = math.floor(amp * 0x0A00)
            local startV = (state.frameCount % 2) * 12
            for v = startV, startV + 11 do
                local vp = clamp(basePitch + math.floor(math.sin(ph + v * 0.65) * spreadAmt), 0x0180, 0x3FFF)
                pushReg(v * 16 + 4, vp)
            end

        elseif fx == 'reverb_cavern' then
            -- Enable PS1 Hardware Reverb on ALL 24 voices + crank Reverb DSP Feedback & Depth!
            local depth = clamp(math.floor(amp * 0x7FFF), 0x1800, 0x7FFF)
            pushReg(0x198, 0xFFFF) -- EON low (voices 0..15 reverb ON!)
            pushReg(0x19A, 0x00FF) -- EON high (voices 16..23 reverb ON!)
            pushReg(0x184, depth)  -- Reverb Output Volume Left
            pushReg(0x186, depth)  -- Reverb Output Volume Right
            pushReg(0x1AA, 0xC080) -- SPUCNT: SPU Enable + Unmute + Reverb Master Enable!
            -- Metallic feedback/comb wall reflections (real PS1 Reverb DSP coefficients!)
            local fb = clamp(math.floor(0x4000 + amp * 0x3800 * (0.6 + 0.4 * math.sin(ph))), 0x3000, 0x7A00)
            pushReg(0x1C0, fb)     -- dAPF1 / IIR feedback
            pushReg(0x1C4, fb)     -- vIIR
            pushReg(0x1C6, 0x6F00) -- vCOMB1
            pushReg(0x1C8, 0xB000) -- vCOMB2 (phase inverted shimmer!)
            pushReg(0x1CA, 0x5A00) -- vCOMB3
            pushReg(0x1CC, 0xA800) -- vCOMB4
            pushReg(0x1CE, fb)     -- vWALL

        elseif fx == 'fm_synth' then
            -- REAL PS1 HARDWARE FM PITCH MODULATION (PMON: Voice N-1 frequency-modulates Voice N!)
            local maskLo = (amp > 0.6) and 0xFFFE or 0x5554
            local maskHi = (amp > 0.6) and 0x00FF or 0x0055
            pushReg(0x190, maskLo)
            pushReg(0x192, maskHi)

        elseif fx == 'noise_crush' then
            -- REAL PS1 HARDWARE WHITE NOISE GENERATOR (NON + sweeping noise clock in SPUCNT bits 13..8!)
            local nMask = (amp > 0.65) and 0xFFFF or 0xAAAA
            local noiseClk = clamp(math.floor((math.sin(ph) * 0.5 + 0.5) * 63), 0, 63)
            pushReg(0x194, nMask)
            pushReg(0x196, (amp > 0.65) and 0x00FF or 0x00AA)
            pushReg(0x1AA, bit.bor(0xC080, bit.lshift(noiseClk, 8)))

        elseif fx == 'adsr_drone' then
            -- Stretch ADSR envelopes into endless haunting metallic drones across voices!
            local adsrLo = bit.bor(0x000F, bit.lshift(clamp(math.floor(amp * 15), 2, 15), 4))
            local adsrHi = 0x7FC0 -- slow exponential release + max sustain
            local startV = (state.frameCount % 3) * 8
            for v = startV, startV + 7 do
                pushReg(v * 16 + 8, adsrLo)
                pushReg(v * 16 + 10, adsrHi)
            end

        elseif fx == 'loop_hijack' then
            -- Redirect voice repeat/loop addresses across 512 KB SPU Sound RAM for wild sample stutters!
            local startV = (state.frameCount % 4) * 6
            for v = startV, startV + 5 do
                local loopAddr = clamp(0x0400 + math.floor(((math.sin(ph + v * 1.7) * 0.5 + 0.5) * amp) * 0xB000), 0x0200, 0xE000)
                pushReg(v * 16 + 14, loopAddr)
            end

        elseif fx == 'vram_to_spu' then
            synBend = sb
        end
    end

    if #cmds > 0 then
        queueSpuRegWrites(cmds)
    end

    -- TRUE PS1 SYNESTHESIA: Decode LIVE 3D VRAM Texture pixels directly through PCSX-Redux's real PS1 SPU ADPCM decoder!
    if synBend then
        local sh = state.circuit.spuHook
        local interval = clamp(math.floor(28 - ((synBend.speed or 40) / 100.0) * 20), 6, 30)
        if (state.frameCount - sh.lastSynFrame) >= interval then
            sh.lastSynFrame = state.frameCount
            pcall(function()
                local vramSlice = PCSX.GPU.getVRAM()
                if not vramSlice or not vramSlice.data then return end
                local v8 = ffi.cast('const uint8_t*', vramSlice.data)
                local tb = state.circuit.telemetry.texBox or { x = 448, y = 0, w = 576, h = 256 }
                local rowY = tb.y + ((state.frameCount * 7) % math.max(1, tb.h - 2))
                local byteOff = clamp(rowY * 2048 + tb.x * 2, 0, 1048576 - 512)
                -- Build valid 16-byte PS1 SPU ADPCM blocks straight from the live 3D VRAM pixels!
                local blocks = 24 -- 24 * 16 = 384 bytes -> ~672 PS1 ADPCM samples!
                local adpcm = ffi.new('uint8_t[384]')
                for b = 0, blocks - 1 do
                    local sOff = byteOff + b * 16
                    local rawHdr = v8[sOff]
                    -- Keep valid PS1 ADPCM shift (0..12) and filter (0..4) so SPU decodes rich harmonic grit!
                    local shift = (rawHdr % 11) + 2
                    local filt = (bit.rshift(rawHdr, 4) % 5)
                    adpcm[b * 16] = bit.bor(shift, bit.lshift(filt, 4))
                    adpcm[b * 16 + 1] = (b == blocks - 1) and 0x01 or 0x00 -- end flag on last block
                    for k = 2, 15 do adpcm[b * 16 + k] = v8[sOff + k] end
                end
                local amp = (synBend.strength or 65) / 100.0
                local pitch = clamp(math.floor(0x0500 + (0.5 + 0.5 * math.sin(synBend.phase or 0)) * 0x1600), 0x0300, 0x2400)
                local gain = clamp(0.08 + amp * 0.34, 0.05, 0.45)
                if sh.synSound then pcall(function() sh.synSound:stop() end) end
                sh.synSound = PCSX.SPU.playAudio(ffi.string(adpcm, 384), { format = 'spu', pitch = pitch, gain = gain })
            end)
        end
    end
end

function tickCircuitLab()
    local c = state.circuit
    state.gt2.tick(true)
    -- GT2 video modules share the rack but never trigger a native packet scan.
    local needGpu = c.surface ~= nil or #c.cables > 0 or isDoaGpuActive() or isGermsGpuActive()
    for _, b in ipairs(c.gpuBends) do
        if not b.studioOnly and not state.gt2.native(b.fx) then needGpu = true; break end
    end
    sampleCircuitTelemetry(needGpu)
    local sh = c.spuHook
    if sh.pendingUninstall and sh.pendingUninstall > 0 then
        sh.pendingUninstall = sh.pendingUninstall - 1
        if sh.pendingUninstall == 0 and #state.circuit.spuBends == 0 then
            uninstallSpuMipsHook()
        end
    end
    if needGpu then
        tickPatchbayAndVramFx()
        runGpuPipelinePass()
    end
    if #state.circuit.waves > 0 then
        tickLivingWaves()
    end
    if #state.circuit.spuBends > 0 or #state.circuit.cables > 0 then
        tickSpuCircuitEngine()
    end
end

-- ---- CIRCUIT LAB HTTP HANDLERS (/api/v1/lua/circuit_*) ----
local function serializeCircuitStatus()
    local c = state.circuit
    local tel = c.telemetry
    local mods = {}

    for _, b in ipairs(c.gpuBends) do
        table.insert(mods, string.format(
            '{"id":%d,"kind":"gpu","fx":%s,"label":%s,"enabled":%s,"strength":%d,"speed":%d,"spread":%d,"skipHud":%s,"skipLowTx":%s}',
            b.id, jsonEscape(b.fx), jsonEscape(b.label), b.enabled and 'true' or 'false', b.strength, b.speed, b.spread,
            b.skipHud and 'true' or 'false', b.skipLowTx and 'true' or 'false'
        ))
    end
    for _, w in ipairs(c.waves) do
        table.insert(mods, string.format(
            '{"id":%d,"kind":"wave","zone":%s,"waveform":%s,"label":%s,"enabled":%s,"strength":%d,"speed":%d,"count":%d,"spread":%d,"start":%d,"end":%d}',
            w.id, jsonEscape(w.zone), jsonEscape(w.waveform), jsonEscape(w.label), w.enabled and 'true' or 'false', w.depth, w.speed,
            #w.targets, w.spread, w.startAddr, w.endAddr
        ))
    end
    for _, cab in ipairs(c.cables) do
        table.insert(mods, string.format(
            '{"id":%d,"kind":"cable","source":%s,"dest":%s,"mode":%s,"label":%s,"enabled":%s,"strength":%d}',
            cab.id, jsonEscape(cab.source), jsonEscape(cab.dest), jsonEscape(cab.mode or 'mix'), jsonEscape(cab.label), cab.enabled and 'true' or 'false', cab.gain
        ))
    end
    for _, vf in ipairs(c.vramFx) do
        table.insert(mods, string.format(
            '{"id":%d,"kind":"vram","fx":%s,"target":%s,"label":%s,"enabled":%s,"strength":%d,"speed":%d}',
            vf.id, jsonEscape(vf.fx), jsonEscape(vf.target or 'auto'), jsonEscape(vf.label), vf.enabled and 'true' or 'false', vf.strength, vf.speed
        ))
    end
    for _, sb in ipairs(c.spuBends) do
        table.insert(mods, string.format(
            '{"id":%d,"kind":"spu","fx":%s,"label":%s,"enabled":%s,"strength":%d,"speed":%d}',
            sb.id, jsonEscape(sb.fx), jsonEscape(sb.label), sb.enabled and 'true' or 'false', sb.strength, sb.speed
        ))
    end

    -- Also expose stacked TR1 & DOA live 3D loops so the Active Signal Rack unifies everything!
    local trModes = {}
    for k, cfg in pairs(state.tr1Live.modes) do
        table.insert(trModes, string.format('{"mode":%s,"strength":%d,"speed":%.6g}', jsonEscape(k), cfg.strength or 55, cfg.speed or 1.2))
    end
    local doaModes = {}
    for k, cfg in pairs(state.doaLive.modes) do
        table.insert(doaModes, string.format('{"mode":%s,"strength":%d,"speed":%.6g}', jsonEscape(k), cfg.strength or 60, cfg.speed or 1.3))
    end
    local germsModes = {}
    for k, cfg in pairs(state.germsLive.modes) do
        table.insert(germsModes, string.format('{"mode":%s,"strength":%d,"speed":%.6g}', jsonEscape(k), cfg.strength or 60, cfg.speed or 1.2))
    end

    if c.spuHook.installed then
        local u32 = ffi.cast('uint32_t*', getMem())
        tel.spuCmdTicks = u32[(SPU_MBOX_OFF - 8) / 4]
    end
    local p1 = string.format(
        '{"ok":true,"undoStamp":%d,"modules":[%s],"tr1Modes":[%s],"doaModes":[%s],"germsModes":[%s],',
        state.undoStamp, table.concat(mods, ','), table.concat(trModes, ','), table.concat(doaModes, ','), table.concat(germsModes, ',')
    )
    local p2 = string.format(
        '"hwMods":{"cdScratchRate":%d,"ditherMode":%d,"bnwMdec":%s,"spuInterp":%d,"spuSpeed":%d,"spuMono":%s},',
        c.hwMods.cdScratchRate, c.hwMods.ditherMode, c.hwMods.bnwMdec and 'true' or 'false',
        c.hwMods.spuInterp or 2, c.hwMods.spuSpeed or 100, c.hwMods.spuMono and 'true' or 'false'
    )
    local p3 = string.format(
        '"telemetry":{"spuEnergy":%.2f,"padEnergy":%.2f,"motionEnergy":%.2f,"extBass":%.2f,"extMid":%.2f,"extHigh":%.2f,"extBeat":%.2f,',
        tonumber(tel.spuEnergy) or 0, tonumber(tel.padEnergy) or 0, tonumber(tel.motionEnergy) or 0,
        tonumber(tel.extBass) or 0, tonumber(tel.extMid) or 0, tonumber(tel.extHigh) or 0, tonumber(tel.extBeat) or 0
    )
    local p4 = string.format(
        '"spuTriggers":%d,"spuCmdTicks":%d,"spuHooked":%s,"otHeads":%d,"lastPolysBent":%d,"lastNoClearDrops":%d},',
        tel.spuTriggers or 0, tel.spuCmdTicks or 0, c.spuHook.installed and 'true' or 'false',
        #tel.otHeads, tel.lastPolysBent or 0, tel.lastNoClearDrops or 0
    )
    local p5 = string.format(
        '"radar":{"gteMatrices":%d,"hotMotion":%d,"vertexClusters":%d}}',
        #c.radar.gteMatrices, #c.radar.hotMotion, #c.radar.vertexClusters
    )
    return p1 .. p2 .. p3 .. p4 .. p5
end

PCSX.WebServer.Handlers['circuit_status'] = wrapHandler(function()
    return jsonResponse(serializeCircuitStatus())
end)

PCSX.WebServer.Handlers['circuit_radar'] = wrapHandler(function()
    local res = runCircuitRadarScan()
    return jsonResponse(string.format(
        '{"ok":true,"gteMatrices":%d,"hotMotion":%d,"vertexClusters":%d,"otHeads":%d}',
        res.gteMatrices, res.hotMotion, res.vertexClusters, res.otHeads
    ))
end)

PCSX.WebServer.Handlers['circuit_vram_boxes'] = wrapHandler(function(req)
    local p = parseParams(req)
    local tel = state.circuit.telemetry
    if p.dispW then tel.dispW = clamp(math.floor(parseNum(p.dispW, 320)), 256, 640) end
    if p.dispH then tel.dispH = clamp(math.floor(parseNum(p.dispH, 240)), 200, 512) end
    if p.clutX then
        tel.clutBox = {
            x = clamp(math.floor(parseNum(p.clutX, 384)), 0, 1008),
            y = clamp(math.floor(parseNum(p.clutY, 0)), 0, 511),
            w = clamp(math.floor(parseNum(p.clutW, 64)), 16, 512),
            h = clamp(math.floor(parseNum(p.clutH, 256)), 1, 512),
        }
    end
    if p.texX then
        tel.texBox = {
            x = clamp(math.floor(parseNum(p.texX, 448)), 0, 960),
            y = clamp(math.floor(parseNum(p.texY, 0)), 0, 511),
            w = clamp(math.floor(parseNum(p.texW, 576)), 64, 1024),
            h = clamp(math.floor(parseNum(p.texH, 256)), 32, 512),
        }
    end
    return jsonResponse('{"ok":true}')
end)

local GPU_FX_LABELS = {
    gt2_car = 'GT2: Accordion Body',
    gt2_wheels = 'GT2: Wheel Bloom',
    gt2_road = 'GT2: Fault Line',
    gt2_scenery = 'GT2: Skyline Melt',
    gt2_camera = 'GT2: Crane Drop',
    gt2_lens = 'GT2: Fisheye',
    gt2_fault = 'GT2: Asphalt Rift',
    gt2_fold = 'GT2: Tunnel Vision',
    gt2_slip = 'GT2: Slipstream',
    gt2_mosh = 'GT2: Time Crash',
    gt2_chrome = 'GT2: Liquid Chrome',
    tpage_hijack = 'GPU: TPage VRAM Hijack',
    clut_rot = 'GPU: CLUT Memory Rot',
    uv_barcode = 'GPU: UV Barcode Tear',
    poly_bitcrush = 'GPU: Poly Bit-Crush & Spikes',
    subtractive_ghost = 'GPU: Subtractive Dark-Matter',
    sky_void_drop = 'GPU: Sky Void Drop',
    no_clear = 'GPU: Hall of Mirrors',
    xray_glass = 'GPU: X-Ray Glass',
    mirror_world = 'GPU: Screen Mirror Tex',
    lowpoly_flat = 'GPU: Flat Low-Poly',
    wireframe = 'GPU: Hardware Wireframe',
    point_cloud = 'GPU: Hardware Point Cloud',
    z_reverse = 'GPU: Inside-Out 3D (Z-Rev)',
    z_scramble = 'GPU: Z-Order Cubism',
    vortex = 'GPU: Vortex Swirl',
    hsync_poly = 'GPU: H-Sync Wave',
    gravity_melt = 'GPU: Gravity Melt',
    shatter = 'GPU: Polygon Shatter',
    cubist_snap = 'GPU: Cubist Snap',
    kaleidoscope = 'GPU: Kaleidoscope',
    liquid_uv = 'GPU: Liquid UVs',
    gouraud_acid = 'GPU: Gouraud Acid',
    spike_extrude = 'GPU: Geometry Spikes',
    tpage_roulette = 'GPU: TPage Roulette',
    void_sky = 'GPU: Acid Void Sky',
    tex_window = 'GPU: Tex Window Tile',
}

PCSX.WebServer.Handlers['circuit_gpu_add'] = wrapHandler(function(req)
    local p = parseParams(req)
    local fx = p.fx or 'tpage_hijack'
    if not GPU_FX_LABELS[fx] then return jsonResponse('{"ok":false,"error":"Unknown GPU effect"}', '400 Bad Request') end
    if #state.circuit.gpuBends >= 16 then return jsonResponse('{"ok":false,"error":"All 16 GPU slots are occupied"}', '409 Conflict') end
    local enabled = parseBool(p.enabled, true)
    if enabled and state.gt2.native(fx) and not state.gt2.prepare(fx) then
        return jsonResponse('{"ok":false,"error":"GT2 geometry unavailable. Wait for the 320 × 240 race replay and try again."}', '409 Conflict')
    end
    local strength = clamp(math.floor(parseNum(p.strength, 65)), 1, 100)
    local speed = clamp(math.floor(parseNum(p.speed, 35)), 0, 100)
    local spread = clamp(math.floor(parseNum(p.spread, 100)), 5, 100)
    local mod = {
        id = allocCircuitId(),
        kind = 'gpu',
        fx = fx,
        studioOnly = fx:sub(1, 4) == 'gt2_' and not state.gt2.native(fx),
        label = (p.label and p.label ~= '') and p.label or (GPU_FX_LABELS[fx] or ('GPU: ' .. fx)),
        enabled = enabled,
        strength = strength,
        speed = speed,
        spread = spread,
        phase = 0,
        skipLowTx = parseBool(p.skipLowTx, false),
        skipHud = parseBool(p.skipHud, false),
    }
    table.insert(state.circuit.gpuBends, mod)
    return jsonResponse(string.format('{"ok":true,"id":%d,"fx":%s,"label":%s}', mod.id, jsonEscape(fx), jsonEscape(mod.label)))
end)

local ZONE_LABELS = {
    gte_matrices = 'GTE Matrices',
    hot_motion = 'Hot Motion',
    vertex_clusters = '3D Vertices',
    scratchpad = 'Scratchpad',
    wild_ram = 'Wild RAM',
}
local WAVE_LABELS = {
    sine = 'Sine Breathe',
    saw = 'Saw Drift',
    pulse = 'Chaos Pulse',
    bitrot = 'Bit-Rot',
    gravity = 'Gravity Pull',
    mirror = 'Harmonic Swap',
}

PCSX.WebServer.Handlers['circuit_wave_add'] = wrapHandler(function(req)
    local p = parseParams(req)
    local zone = p.zone or 'gte_matrices'
    local waveform = p.waveform or 'sine'
    local depth = clamp(math.floor(parseNum(p.depth, 55)), 1, 100)
    local speed = clamp(math.floor(parseNum(p.speed, 35)), 1, 100)
    local spread = clamp(math.floor(parseNum(p.spread, 24)), 1, 400)
    local startAddr = parseNum(p.start, 0x080000)
    local endAddr = parseNum(p['end'], 0x1EFFFF)
    local bake = parseBool(p.bake, false)

    if not ZONE_LABELS[zone] or not WAVE_LABELS[waveform] then
        return jsonResponse('{"ok":false,"error":"Unknown wave or target zone"}', '400 Bad Request')
    end
    if not bake and #state.circuit.waves >= 12 then return jsonResponse('{"ok":false,"error":"All 12 wave slots are occupied"}', '409 Conflict') end
    local targets = buildWaveTargets(zone, spread, startAddr, endAddr)
    if #targets == 0 then
        return jsonResponse('{"ok":false,"error":"Radar found 0 targets in this zone — try moving in-game and scanning again or pick Wild RAM"}', '400 Bad Request')
    end

    if bake then
        -- Permanent cumulative RAM mutation!
        pushUndoSnapshot()
        local mem = (zone == 'scratchpad') and PCSX.getScratchPtr() or getMem()
        local i16 = ffi.cast('int16_t*', mem)
        local amp = (zone == 'gte_matrices') and ((depth / 100.0) * 1600) or ((depth / 100.0) * 500)
        for _, t in ipairs(targets) do
            local nv = clampI16(t.orig + randInt(-math.floor(amp), math.floor(amp)))
            i16[t.addr / 2] = nv
        end
        safeInvalidateCache()
        state.totalBlasts = state.totalBlasts + 1
        state.health.lastBlastFrame = state.frameCount
        return jsonResponse(string.format('{"ok":true,"baked":true,"count":%d,"zone":%s,"undoStamp":%d}', #targets, jsonEscape(zone), state.undoStamp))
    end

    local mod = {
        id = allocCircuitId(),
        kind = 'wave',
        zone = zone,
        waveform = waveform,
        label = string.format('Wave: %s → %s (%d)', WAVE_LABELS[waveform] or waveform, ZONE_LABELS[zone] or zone, #targets),
        enabled = true,
        depth = depth,
        speed = speed,
        spread = spread,
        startAddr = startAddr,
        endAddr = endAddr,
        phase = 0,
        targets = targets,
    }
    table.insert(state.circuit.waves, mod)
    return jsonResponse(string.format('{"ok":true,"id":%d,"count":%d,"label":%s}', mod.id, #targets, jsonEscape(mod.label)))
end)

local SRC_LABELS = {
    spu_audio = 'PS1 SPU Audio',
    ext_bass = 'Music Bass (Kick)',
    ext_mid = 'Music Mids',
    ext_high = 'Music Treble',
    ext_beat = 'Beat Kick Punch',
    joypad = 'Controller',
    ram_motion = 'RAM Motion',
    cpu_pc = 'CPU Clock',
    dual_lfo = 'Dual LFO',
}
local DST_LABELS = {
    gpu_tpage_hijack = 'TPage VRAM Hijack',
    gpu_clut_rot = 'CLUT Memory Rot',
    gpu_uv_barcode = 'UV Barcode Tear',
    gpu_poly_bitcrush = 'Poly Bit-Crush/Spikes',
    gpu_subtractive = 'Subtractive Dark-Matter',
    gpu_shatter = 'Polygon Shatter',
    gpu_vortex = 'Vortex Space',
    gpu_wireframe = 'Wireframe Strobe',
    gpu_hsync = 'H-Sync Wave',
    gpu_void_sky = 'Acid Void Sky',
    gpu_uv_tpage = 'UV + TPages',
    gpu_gouraud = 'Acid Lights',
    gpu_spikes = 'Geo Spikes',
    vram_clut = 'Color Palettes',
    vram_tex_feed = 'Live RAM→Tex',
    ram_crosswire = 'Hot RAM Crosswire',
    spu_pitch = 'SPU Voice Pitch',
    spu_reverb = 'SPU Reverb Cavern',
    spu_fm_noise = 'SPU FM / Noise',
}

PCSX.WebServer.Handlers['circuit_cable_add'] = wrapHandler(function(req)
    local p = parseParams(req)
    local source = p.source or 'spu_audio'
    local dest = p.dest or 'gpu_shatter'
    local gain = clamp(math.floor(parseNum(p.gain, 75)), 5, 100)
    local mode = p.mode or 'mix'
    if not SRC_LABELS[source] or not DST_LABELS[dest] or (mode ~= 'mix' and mode ~= 'add' and mode ~= 'xor') then
        return jsonResponse('{"ok":false,"error":"Unknown patch cable route"}', '400 Bad Request')
    end
    if #state.circuit.cables >= 12 then return jsonResponse('{"ok":false,"error":"All 12 patch slots are occupied"}', '409 Conflict') end

    local pairsList = nil
    if dest == 'ram_crosswire' then
        if not parseBool(p.rack_edit, false) then pushUndoSnapshot() end
        if #state.circuit.radar.hotMotion < 12 then runCircuitRadarScan() end
        local pool = state.circuit.radar.hotMotion
        local mem = getMem()
        local u16 = ffi.cast('uint16_t*', mem)
        pairsList = {}
        local nPairs = clamp(math.floor(gain / 4), 4, 24)
        for _ = 1, nPairs do
            local src, dst
            if #pool >= 4 then
                src = pool[randInt(1, #pool)]
                dst = pool[randInt(1, #pool)]
            else
                src = randInt(0x080000, 0x1EFFF0); src = src - (src % 2)
                dst = randInt(0x080000, 0x1EFFF0); dst = dst - (dst % 2)
            end
            if src ~= dst then
                table.insert(pairsList, { src = src, dst = dst, orig = u16[dst / 2] })
            end
        end
    end

    local mod = {
        id = allocCircuitId(),
        kind = 'cable',
        source = source,
        dest = dest,
        mode = mode,
        gain = gain,
        phase = 0,
        pairs = pairsList,
        label = string.format('Patch: %s → %s', SRC_LABELS[source] or source, DST_LABELS[dest] or dest),
        enabled = true,
    }
    table.insert(state.circuit.cables, mod)
    return jsonResponse(string.format('{"ok":true,"id":%d,"label":%s,"undoStamp":%d}', mod.id, jsonEscape(mod.label), state.undoStamp))
end)

local VRAM_FX_LABELS = {
    rgb555_twist = 'VRAM: RGB555 Palettes',
    hsync_tear = 'VRAM: H-Sync Textures',
    vram_ghost = 'VRAM: Texture Feedback',
    screen_bleed = 'VRAM: Screen→Textures',
    pixel_drip = 'VRAM: Thermal Tex Drip',
}

PCSX.WebServer.Handlers['circuit_vram_add'] = wrapHandler(function(req)
    local p = parseParams(req)
    local fx = p.fx or 'hsync_tear'
    local target = (p.target and p.target ~= '') and p.target or 'auto'
    if not VRAM_FX_LABELS[fx] or (target ~= 'auto' and target ~= 'palettes' and target ~= 'textures') then
        return jsonResponse('{"ok":false,"error":"Unknown VRAM effect or target"}', '400 Bad Request')
    end
    if #state.circuit.vramFx >= 8 then return jsonResponse('{"ok":false,"error":"All 8 VRAM slots are occupied"}', '409 Conflict') end
    local strength = clamp(math.floor(parseNum(p.strength, 65)), 5, 100)
    local speed = clamp(math.floor(parseNum(p.speed, 40)), 0, 100)
    local mod = {
        id = allocCircuitId(),
        kind = 'vram',
        fx = fx,
        target = target,
        label = VRAM_FX_LABELS[fx] or ('VRAM: ' .. fx),
        enabled = true,
        strength = strength,
        speed = speed,
        phase = 0,
    }
    table.insert(state.circuit.vramFx, mod)
    return jsonResponse(string.format('{"ok":true,"id":%d,"fx":%s,"label":%s}', mod.id, jsonEscape(fx), jsonEscape(mod.label)))
end)

local SPU_FX_LABELS = {
    pitch_melt = 'SPU: 24-Voice Pitch Melt',
    reverb_cavern = 'SPU: Infinite Reverb Cavern',
    fm_synth = 'SPU: Hardware FM Synth',
    noise_crush = 'SPU: Hardware Noise Crush',
    adsr_drone = 'SPU: ADSR Infinite Drone',
    loop_hijack = 'SPU: Voice Loop Hijack',
    vram_to_spu = 'Synesthesia: 3D Textures→Audio',
}

PCSX.WebServer.Handlers['circuit_spu_add'] = wrapHandler(function(req)
    local p = parseParams(req)
    local fx = p.fx or 'reverb_cavern'
    if not SPU_FX_LABELS[fx] then return jsonResponse('{"ok":false,"error":"Unknown SPU effect"}', '400 Bad Request') end
    if #state.circuit.spuBends >= 10 then return jsonResponse('{"ok":false,"error":"All 10 SPU slots are occupied"}', '409 Conflict') end
    local strength = clamp(math.floor(parseNum(p.strength, 70)), 5, 100)
    local speed = clamp(math.floor(parseNum(p.speed, 40)), 0, 100)
    local mod = {
        id = allocCircuitId(),
        kind = 'spu',
        fx = fx,
        label = SPU_FX_LABELS[fx] or ('SPU: ' .. fx),
        enabled = true,
        strength = strength,
        speed = speed,
        phase = 0,
    }
    table.insert(state.circuit.spuBends, mod)
    return jsonResponse(string.format('{"ok":true,"id":%d,"fx":%s,"label":%s}', mod.id, jsonEscape(fx), jsonEscape(mod.label)))
end)

local function updateCircuitHardware(p)
    local hm = state.circuit.hwMods
    if p.cd_scratch ~= nil then hm.cdScratchRate = clamp(math.floor(parseNum(p.cd_scratch, 0)), 0, 100) end
    if p.dither ~= nil then hm.ditherMode = clamp(math.floor(parseNum(p.dither, 1)), 0, 2) end
    if p.bnw_mdec ~= nil then hm.bnwMdec = parseBool(p.bnw_mdec, false) end
    if p.spu_interp ~= nil then hm.spuInterp = clamp(math.floor(parseNum(p.spu_interp, 2)), 0, 3) end
    if p.spu_speed ~= nil then hm.spuSpeed = clamp(math.floor(parseNum(p.spu_speed, 100)), 25, 250) end
    if p.spu_mono ~= nil then hm.spuMono = parseBool(p.spu_mono, false) end
    applyHardwareMods()
    return hm
end

PCSX.WebServer.Handlers['circuit_hw_set'] = wrapHandler(function(req)
    local hm = updateCircuitHardware(parseParams(req))
    return jsonResponse(string.format('{"ok":true,"cdScratchRate":%d,"ditherMode":%d,"bnwMdec":%s,"spuInterp":%d,"spuSpeed":%d,"spuMono":%s}',
        hm.cdScratchRate, hm.ditherMode, hm.bnwMdec and 'true' or 'false', hm.spuInterp, hm.spuSpeed, hm.spuMono and 'true' or 'false'))
end)

-- Apply one automation frame atomically. Check the complete routing and order
-- before touching a fader, even when a scene recall has reassigned module IDs.
local function moduleSignature(m)
    if m.kind == 'gpu' then
        return 'gpu:' .. m.fx .. ':' .. (m.skipHud and '1' or '0') .. ':' .. (m.skipLowTx and '1' or '0')
    elseif m.kind == 'wave' then return 'wave:' .. m.zone .. ':' .. m.waveform
    elseif m.kind == 'cable' then return 'cable:' .. m.source .. ':' .. m.dest .. ':' .. m.mode
    elseif m.kind == 'vram' then return 'vram:' .. m.fx .. ':' .. m.target end
    return m.kind .. ':' .. m.fx
end

PCSX.WebServer.Handlers['circuit_controls'] = wrapHandler(function(req)
    local p = parseParams(req)
    local c = state.circuit
    local function mismatch()
        return jsonResponse('{"ok":false,"error":"Live rack changed. Reload the rack to continue."}', '409 Conflict')
    end
    local modules, edits = {}, {}
    for _, list in ipairs({ c.gpuBends, c.waves, c.cables, c.vramFx, c.spuBends }) do
        for _, m in ipairs(list) do table.insert(modules, m) end
    end
    for row in (p.mods or ''):gmatch('[^;]+') do
        local key, depth, speed, spread, enabled = row:match('^([^,]+),(%d+),(%d+),(%d+),([01])$')
        local m = modules[#edits + 1]
        if not m or key ~= moduleSignature(m) or (enabled == '1') ~= m.enabled then return mismatch() end
        table.insert(edits, { mod = m, depth = tonumber(depth), speed = tonumber(speed), spread = tonumber(spread) })
    end
    if #edits ~= #modules then return mismatch() end
    local games = { tr1Modes = state.tr1Live.modes, doaModes = state.doaLive.modes, germsModes = state.germsLive.modes }
    local modeEdits = {}
    for row in (p.modes or ''):gmatch('[^;]+') do
        local game, key, depth, speed = row:match('^([^,]+),([^,]+),(%d+),([%d.]+)$')
        local cfg = games[game] and games[game][key]
        if not cfg or not tonumber(speed) or modeEdits[cfg] then return mismatch() end
        modeEdits[cfg] = { strength = clamp(tonumber(depth), 1, 100), speed = clamp(tonumber(speed), 0.2, 5) }
    end
    for _, modes in pairs(games) do
        for _, cfg in pairs(modes) do if not modeEdits[cfg] then return mismatch() end end
    end
    for _, edit in ipairs(edits) do
        local m = edit.mod
        if m.kind == 'wave' then m.depth = clamp(edit.depth, 1, 100)
        elseif m.kind == 'cable' then m.gain = clamp(edit.depth, 5, 100)
        else m.strength = clamp(edit.depth, m.kind == 'gpu' and 1 or 5, 100) end
        if m.kind ~= 'cable' then m.speed = clamp(edit.speed, m.kind == 'wave' and 1 or 0, 100) end
        if m.kind == 'gpu' then m.spread = clamp(edit.spread, 5, 100) end
    end
    for cfg, edit in pairs(modeEdits) do cfg.strength = edit.strength; cfg.speed = edit.speed end
    state.gt2.tick(false)
    updateCircuitHardware(p)
    return jsonResponse(serializeCircuitStatus())
end)

PCSX.WebServer.Handlers['circuit_mod_update'] = wrapHandler(function(req)
    local p = parseParams(req)
    local id = parseNum(p.id, 0)
    local action = p.action or 'toggle' -- toggle | boost | dialback
    local c = state.circuit
    local lists = { c.gpuBends, c.waves, c.cables, c.vramFx, c.spuBends }
    for _, list in ipairs(lists) do
        for _, m in ipairs(list) do
            if m.id == id then
                if action == 'toggle' then
                    if not m.enabled and state.gt2.native(m.fx) and not state.gt2.prepare(m.fx) then
                        return jsonResponse('{"ok":false,"error":"Load a GT2 replay before restoring this layer."}', '409 Conflict')
                    end
                    m.enabled = not m.enabled
                    if state.gt2.native(m.fx) then state.gt2.tick(false) end
                    if not m.enabled and m.kind == 'wave' then restoreWaveTargets(m) end
                    if not m.enabled and m.kind == 'cable' then restoreCableTargets(m) end
                    if not m.enabled and m.kind == 'spu' then restoreCleanSpuRegs() end
                    if not m.enabled and m.kind == 'gpu' and (m.fx == 'no_clear' or m.fx == 'void_sky' or m.fx == 'tex_window') then
                        restoreDrawEnvs()
                    end
                elseif action == 'set' then
                    if m.kind == 'gpu' and p.spread ~= nil then
                        m.spread = clamp(math.floor(parseNum(p.spread, m.spread)), 5, 100)
                    end
                    if p.strength ~= nil then
                        local v = clamp(math.floor(parseNum(p.strength, 65)), (m.kind == 'gpu' or m.kind == 'wave') and 1 or 5, 100)
                        if m.kind == 'wave' then m.depth = v
                        elseif m.kind == 'cable' then m.gain = v
                        else m.strength = v end
                    end
                    if p.speed ~= nil then
                        if m.kind == 'wave' then m.speed = clamp(math.floor(parseNum(p.speed, 35)), 1, 100)
                        elseif m.kind ~= 'cable' then m.speed = clamp(math.floor(parseNum(p.speed, 35)), 0, 100) end
                    end
                elseif action == 'boost' then
                    if m.kind == 'wave' then m.depth = clamp(m.depth + 20, 5, 100)
                    elseif m.kind == 'cable' then m.gain = clamp(m.gain + 20, 5, 100)
                    else m.strength = clamp((m.strength or 60) + 20, 5, 100) end
                elseif action == 'dialback' then
                    if m.kind == 'wave' then
                        -- Cleanly halve active wave target footprint OR reduce depth!
                        if #m.targets > 4 then
                            local mid = math.floor(#m.targets / 2)
                            local mem = (m.zone == 'scratchpad') and PCSX.getScratchPtr() or getMem()
                            local i16 = ffi.cast('int16_t*', mem)
                            local kept = {}
                            for i, t in ipairs(m.targets) do
                                if i <= mid then table.insert(kept, t)
                                else i16[t.addr / 2] = t.orig end
                            end
                            m.targets = kept
                            m.spread = #kept
                            safeInvalidateCache()
                        else
                            m.depth = clamp(m.depth - 20, 5, 100)
                        end
                    elseif m.kind == 'cable' then
                        m.gain = clamp(m.gain - 20, 5, 100)
                    else
                        m.strength = clamp((m.strength or 60) - 20, 5, 100)
                    end
                end
                return jsonResponse(string.format('{"ok":true,"id":%d,"enabled":%s}', m.id, m.enabled and 'true' or 'false'))
            end
        end
    end
    return jsonResponse('{"ok":false,"error":"Rack module not found"}', '404 Not Found')
end)

PCSX.WebServer.Handlers['circuit_mod_remove'] = wrapHandler(function(req)
    local p = parseParams(req)
    local id = parseNum(p.id, 0)
    local c = state.circuit
    local lists = { c.gpuBends, c.waves, c.cables, c.vramFx, c.spuBends }
    for _, list in ipairs(lists) do
        for i, m in ipairs(list) do
            if m.id == id then
                if m.kind == 'wave' then restoreWaveTargets(m) end
                if m.kind == 'cable' then restoreCableTargets(m) end
                if m.kind == 'spu' then
                    restoreCleanSpuRegs()
                    if m.fx == 'vram_to_spu' and c.spuHook.synSound then
                        pcall(function() c.spuHook.synSound:stop() end)
                        c.spuHook.synSound = nil
                    end
                end
                if m.kind == 'gpu' and (m.fx == 'no_clear' or m.fx == 'void_sky' or m.fx == 'tex_window') then
                    restoreDrawEnvs()
                end
                table.remove(list, i)
                if state.gt2.native(m.fx) then state.gt2.tick(false) end
                if #c.spuBends == 0 then uninstallSpuMipsHook() end
                return jsonResponse(string.format('{"ok":true,"removed":%d}', id))
            end
        end
    end
    return jsonResponse('{"ok":false,"error":"Rack module not found"}', '404 Not Found')
end)

PCSX.WebServer.Handlers['gt2_hold'] = wrapHandler(function(req)
    state.gt2.hold(parseBool(parseParams(req).enabled, false))
    return jsonResponse('{"ok":true}')
end)

PCSX.WebServer.Handlers['circuit_clear'] = wrapHandler(function(req)
    local p = parseParams(req)
    clearAllCircuitModules(parseBool(p.restore, true))
    return jsonResponse('{"ok":true}')
end)

PCSX.WebServer.Handlers['gpu_analyze'] = wrapHandler(function()
    return jsonResponse(analyzeGpuState())
end)

-- Ape Escape (US). Spike's model data can remain resident on the title
-- screen. Require the live five-pointer table as well as the mesh itself.
do
    local apeGroups = {
        -- CRC-32 of each clean group of padded XYZ vertices, in PS1 byte order.
        head = { first=50, count=70, scale=3, crc=0xb853445f, bone=3,
            records={0x00320046, 0x41, 0x00020000} },
        arms = { first=120, count=58, scale=3, crc=0x0988b3db, bone=4,
            records={0x0078001d, 0x32, 0x0002001d, 0x0095001d, 0x32, 0x0002ffe3} },
        boots = { first=266, count=38, scale=4, crc=0x669c3999, bone=12,
            records={0x010a0013, 0x24, 0x000b0000, 0x011d0013, 0x24, 0x000c0000} },
    }
    local model = {0x801030bc, 0x801030c8, 0x80104748, 0x80103208, 0x801032c8}
    local header = {0x0168001c, 0x01480010, 0x00010050}
    -- Preserve the four root vertices. The remaining 15 groups rotate with
    -- Spike's skeleton, so a single edit moves with the game's animation.
    local body = {first=4, count=324, crc=0xd3cefb04, bonesCrc=0x6be08636}
    local boneEnds = {28, 50, 120, 149, 178, 187, 196, 208, 220, 243, 266, 285, 304, 316, 328}
    -- Private xorshift32 stream. Warm it up so neighboring seeds give
    -- different poses without touching the random state of other effects.
    local function apeRandom(seed)
        local function roll()
            seed = bit.bxor(seed, bit.lshift(seed, 13))
            seed = bit.bxor(seed, bit.rshift(seed, 17))
            seed = bit.bxor(seed, bit.lshift(seed, 5))
            return 0.5 + seed/4294967296
        end
        for _ = 1, 4 do roll() end
        return roll
    end

    -- Roll a different transformation for each joint, then move all of
    -- its vertices together. Changing strength keeps the same pattern.
    local distort = {}
    local turn = 2*math.pi
    function distort.burst(roll)
        -- Vary which points become needles, their reach and their direction.
        local spacing, offset = 4 + math.floor(roll()*4), math.floor(roll()*7)
        return function(i, x, y, z)
            if (i+offset) % spacing ~= 0 then return x*2, y*2, z*2 end
            local angle, length = turn*roll(), 310 + 175*roll()
            return x + length*math.sin(angle), y + length*math.cos(angle), z + (roll()-0.5)*870
        end
    end
    function distort.ribbons(roll, bone)
        if bone <= 3 then return function(i, x, y, z) return x, y*2, z end end
        -- Pull alternate strips of a limb to opposite sides of a tilted plane.
        local angle, width = turn*roll(), 2 + math.floor(roll()*3)
        local dx, dy, dz = math.sin(angle), roll()-0.5, math.cos(angle)
        local length = 290 + roll()*115
        return function(i, x, y, z)
            local arm = (i % (2*width) < width and 1 or -1)*(length + x*2)
            return x*2 + dx*arm, y + dy*arm, z + dz*arm
        end
    end
    function distort.scatter(roll)
        -- Separate intact joints in their own frames of reference.
        local angle, radius = turn*roll(), 145 + roll()*120
        local dx, dy, dz = radius*math.sin(angle), (roll()-0.5)*360, radius*math.cos(angle)
        return function(i, x, y, z) return x*2 + dx, y*2 + dy, z*2 + dz end
    end
    function distort.twist(roll)
        -- Vary the axis, pitch and winding direction of each coil.
        local upright, phase = roll() < 0.5, turn*roll()
        local pitch = (0.04 + roll()*0.12)*(roll() < 0.5 and 1 or -1)
        return function(i, x, y, z)
            local angle = phase + (upright and y or x)*pitch
            local c, s = math.cos(angle)*4, math.sin(angle)*4
            if upright then return x*c-z*s, y*3, x*s+z*c end
            return x*3, y*c-z*s, y*s+z*c
        end
    end
    for mode in pairs(distort) do apeGroups[mode] = body end

    -- Keep only the verified clean mesh, the current roll and enough exact
    -- results to recognize an Undo. Never use a distorted mesh as the source.
    local cleanBody, recent = nil, {}
    local function knownBody(bytes)
        if bytes == cleanBody then return true end
        for _, previous in ipairs(recent) do
            if bytes == previous then return true end
        end
        return false
    end
    local function remember(bytes)
        if bytes == cleanBody then return end
        for i, previous in ipairs(recent) do
            if previous == bytes then table.remove(recent, i); break end
        end
        recent[#recent+1] = bytes
        if #recent > MAX_UNDO+1 then table.remove(recent, 1) end
    end
    local function rollBody(mode, seed, strength, original)
        local vertices = ffi.new('int16_t[?]', body.count*4)
        ffi.copy(vertices, original, #original)
        local roll, warp, bone, deform = apeRandom(seed), distort[mode], 0, nil
        for i = 0, body.count-1 do
            if i == 0 or body.first+i == boneEnds[bone] then
                bone = bone+1
                deform = warp(roll, bone)
            end
            local j = i*4
            local x, y, z = vertices[j], vertices[j+1], vertices[j+2]
            local a, b, c = deform(i, x, y, z)
            vertices[j] = x + math.floor((a-x)*strength/100 + 0.5)
            vertices[j+1] = y + math.floor((b-y)*strength/100 + 0.5)
            vertices[j+2] = z + math.floor((c-z)*strength/100 + 0.5)
        end
        return ffi.string(vertices, #original)
    end

    local function crc32(bytes, size)
        local crc = -1
        for i = 0, size-1 do
            crc = bit.bxor(crc, bytes[i])
            for j = 1, 8 do
                crc = bit.bxor(bit.rshift(crc, 1), bit.band(crc, 1) == 1 and 0xedb88320 or 0)
            end
        end
        return bit.bnot(crc)
    end
    local function matches(words, offset, expected)
        for i, value in ipairs(expected) do
            if words[offset/4+i-1] ~= value then return false end
        end
        return true
    end
    local function apeVertices(group)
        if detectDiscSerial() ~= 'SCUS_944.23' then return end
        local ss = PCSX.GPU.takeScreenShot()
        if not ss or ss.width ~= 384 or ss.height ~= 240 or tonumber(ss.bpp) ~= 0 then return end
        local mem = ffi.cast('uint8_t*', getMem())
        local words = ffi.cast('uint32_t*', mem)
        if not matches(words, 0xec1e0, model) or not matches(words, 0x1030bc, header) then return end
        if group == body then
            -- All bone records except the animated root must match.
            if crc32(mem + 0x103214, 15*12) ~= bit.tobit(body.bonesCrc) then return end
        elseif not matches(words, 0x103208 + group.bone*12, group.records) then return end
        local bytes = mem + 0x1032c8 + group.first*8
        local current
        if group == body then current = ffi.string(bytes, group.count*8) end
        if current and cleanBody then
            -- Every byte must match, including padding. A stray edit from
            -- another tool or a different model must not be overwritten.
            if not knownBody(current) then return end
        elseif crc32(bytes, group.count*8) ~= bit.tobit(group.crc) then return end
        return ffi.cast('int16_t*', bytes), current
    end

    PCSX.WebServer.Handlers['ape_glitch'] = wrapHandler(function(req)
        local p = parseParams(req)
        local group = apeGroups[p.mode]
        if not group then
            return jsonResponse('{"ok":false,"error":"Unknown Ape Escape geometry effect."}', '400 Bad Request')
        end
        local seed, strength = tonumber(p.seed or 1), tonumber(p.strength or 100)
        if group == body and (not seed or seed%1 ~= 0 or seed < 1 or seed > 4294967295
            or not strength or strength%1 ~= 0 or strength < 1 or strength > 100) then
            return jsonResponse('{"ok":false,"error":"Invalid geometry seed or strength."}', '400 Bad Request')
        end
        local vertices, current = apeVertices(group)
        if not vertices then
            return jsonResponse('{"ok":false,"error":"Spike\'s model is unavailable or already edited. Enter the first level on the US disc or undo the previous edit."}', '409 Conflict')
        end
        local replacement
        if group == body then
            replacement = rollBody(p.mode, seed, strength, cleanBody or current)
            if replacement == current then
                return jsonResponse('{"ok":false,"error":"That shape is already active. Change the seed or strength."}', '409 Conflict')
            end
        end
        if parseBool(p.checkOnly, false) then return jsonResponse('{"ok":true}') end
        local before = captureUndoSnapshot()
        if not before then
            return jsonResponse('{"ok":false,"error":"Could not save an undo point. Wait for gameplay to resume."}', '409 Conflict')
        end
        if replacement then
            cleanBody = cleanBody or current
            remember(current)
            remember(replacement)
            ffi.copy(vertices, replacement, #replacement)
        else
            -- Each vertex is three signed 16-bit coordinates plus padding.
            for i = 0, group.count-1 do
                for k = i*4, i*4+2 do vertices[k] = vertices[k] * group.scale end
            end
        end
        commitUndoSnapshot(before)
        return jsonResponse(string.format('{"ok":true,"affected":%d,"undoStamp":%d}', group.count, state.undoStamp))
    end)
end

do
    local tr1Modes = { lara_splay='lara', lara_coil='lara', prop_spines='props',
        fold='room', shear='room', flicker='light' }
    -- Identical on the two verified levels, including the alternate thighs.
    local laraCounts = {20,26,23,16,26,23,16,30,16,13,8,16,13,8,46,[17]=34,[20]=34}

    -- Recheck the live level globals, vertex headers and non-overlap before
    -- trusting even a warm cache. A level can change during a rack operation.
    local function tr1Layout(mem)
        if detectDiscSerial() ~= 'SLUS_001.52' then return end
        local u32, i16 = ffi.cast('uint32_t*', mem), ffi.cast('int16_t*', mem)
        local function ptr(off) return u32[off/4] - 0x80000000 end
        local rooms, meshes, lara = ptr(0x89a7c), ptr(0x89ca8), ptr(0x89fac)
        local first = ptr(0x89fa8)
        if rooms < 0x90000 or rooms ~= ptr(0x86d74) or rooms%4 ~= 0 or rooms >= first
            or first%4 ~= 0 or first >= meshes or meshes%4 ~= 0 or meshes+60 > RAM_SIZE
            or lara < 0x90000 or lara+26 > RAM_SIZE or lara%4 ~= 0 or ptr(meshes) ~= first
            or not ensureTr1Cache() then return end
        local c = state.tr1Cache
        local room = i16[lara/2+12]
        if room < 0 or room >= c.roomCount or c.meshCount < 20 or meshes+c.meshCount*4 > RAM_SIZE then return end
        local last = c.props[#c.props]
        local tableEnd = meshes+(last and last.idx+1 or c.meshCount)*4
        if lara < tableEnd and lara+26 > rooms then return end
        local after = rooms + c.roomCount*68
        for i, r in ipairs(c.rooms) do
            local at = rooms+(i-1)*68
            local d, floor = ptr(at), ptr(at+8)
            if at ~= r.roomOff or d ~= r.dataOff or floor ~= r.floorOff or floor%4 ~= 0 or d%4 ~= 0 or d < after
                or d+4+r.numVerts*8 > floor or floor >= first
                or i16[d/2] ~= r.numVerts or i16[d/2+1] ~= r.numVerts then return end
            after = floor
        end
        local seen = {}
        after = first
        for i = 1,c.meshCount do
            local at, m = ptr(meshes+(i-1)*4), c.meshes[i]
            if laraCounts[i] and (not m or m.numVerts ~= laraCounts[i]) then return end
            if m then
                if m.meshOff ~= at or at%4 ~= 0 or at < after or at+12+m.numVerts*8 > meshes
                    or i16[at/2+5] ~= m.numVerts then return end
                after, seen[at] = at+12+m.numVerts*8, true
            elseif i <= 15 or not seen[at] then return end
        end
        for _,m in ipairs(c.props) do
            local at = ptr(meshes+m.idx*4)
            if at ~= m.meshOff or at < after or at+12+m.numVerts*8 > meshes
                or u32[at/4] ~= 0 or u32[at/4+1] ~= 0 or i16[at/2+4] ~= m.flags
                or i16[at/2+5] ~= -m.numVerts then return end
            after = at+12+m.numVerts*8
        end
        return c
    end

    local function rollMesh(mode, mesh, random, amp)
        local n, src = mesh.numVerts, mesh.origVerts
        local out = ffi.new('int16_t[?]', n*4)
        ffi.copy(out, src, n*8)
        local angle = random(6283)/1000
        local turn = (random(2)*2-1)*(3+random(7))
        local radius = 110+random(240)
        local axis = random(3)
        local stride = 2+random(4)
        local split = random(stride)
        local function coord(v) return clamp(math.floor(v+0.5), -4000, 4000) end
        for v=0,n-1 do
            local i = v*4
            local a,b,c = i+axis,i+(axis+1)%3,i+(axis+2)%3
            local x,y,z = src[a],src[b],src[c]
            local dx,dy,dz
            if mode == 'lara_coil' then
                -- Wind rings of one articulated part into a corkscrew.
                local theta = angle + y*turn/150
                local co,si = math.cos(theta),math.sin(theta)
                dx = (radius+x)*co-z*si-x
                dy = y*1.8 + 60*math.sin(theta*2)
                dz = (radius+x)*si+z*co-z
            elseif mode == 'lara_splay' then
                -- Separate alternating strips, stretching their shared faces.
                local piece = (v+split)%stride
                local side = angle + piece*6.283185/stride
                local distance = radius*(piece == 0 and 2.8 or 0.8)
                dx = math.cos(side)*distance+x
                dy = (piece == 0 and 1 or -1)*turn*32
                dz = math.sin(side)*distance+z
            else
                -- Pull selected tips of a prop along opposing local axes.
                local length = ((v+split)%stride == 0 and 7 or -1)*radius
                dx = length*math.cos(angle)
                dy = length*turn/8
                dz = length*math.sin(angle)
            end
            out[a],out[b],out[c] = coord(x+amp*dx),coord(y+amp*dy),coord(z+amp*dz)
        end
        return out
    end

    -- Room vertex stride is four signed halfwords: local XYZ and PS1 shade.
    -- Build from the cached room, never its expanded result from a previous roll.
    local function rollTr1Room(mode, rm, random, amp)
        local src, n = rm.origVerts, rm.numVerts
        local out = ffi.new('int16_t[?]', math.max(1, n*4))
        if n == 0 then return out end
        ffi.copy(out, src, n*8)
        local xMin,yMin,zMin,xMax,yMax,zMax = src[0],src[1],src[2],src[0],src[1],src[2]
        for i=4,n*4-1,4 do
            xMin,yMin,zMin = math.min(xMin,src[i]),math.min(yMin,src[i+1]),math.min(zMin,src[i+2])
            xMax,yMax,zMax = math.max(xMax,src[i]),math.max(yMax,src[i+1]),math.max(zMax,src[i+2])
        end
        local cx,cy,cz = (xMin+xMax)/2,(yMin+yMax)/2,(zMin+zMax)/2
        local angle, phase = random(6283)/1000, random(6283)/1000
        local ux, uz = math.cos(angle), math.sin(angle)
        local step = 460+random(970)
        local slope = (random(241)-120)/100
        local pull = 880+random(1410)
        local spin = (random(2)*2-1)*(0.55+random(110)/100)
        local function coord(v) return math.max(-32000,math.min(32000,math.floor(v+0.5))) end
        for i=0,n*4-1,4 do
            local x,y,z = src[i]-cx,src[i+1]-cy,src[i+2]-cz
            local along = x*ux+z*uz
            local depth = z*ux-x*uz
            local slice = (along+y*slope)/step+phase
            if mode == 'flicker' then
                -- Alternate bright and dark seams across the actual vertex lights.
                local band = math.sin(slice*2.4+math.cos(depth/step+phase)*spin)
                local level = band > 0 and 255 or 0
                out[i+3] = math.max(0,math.min(255,math.floor(src[i+3]*(1-amp)+level*amp+0.5)))
            elseif mode == 'fold' then
                -- Twist successive heights about the room axis and pleat the floor.
                local a = spin*amp*math.sin(y/step+phase+along*0.00038)
                local c,s = math.cos(a),math.sin(a)
                out[i] = coord(cx+x*c-z*s)
                out[i+1] = coord(src[i+1]+amp*pull*0.52*math.sin(along/step*2.1+phase+depth*0.0006))
                out[i+2] = coord(cz+z*c+x*s)
            else
                -- Every vertex on one side of a fault gets the same displacement.
                -- Vertices shared by neighboring faces stay welded inside that slab.
                local slab = math.floor(slice)
                local slide = math.sin(slab*4.1+phase)*pull*amp
                local lift = (slab%2 == 0 and 1 or -1)*amp*pull*0.62
                out[i] = coord(src[i]-uz*slide)
                out[i+1] = coord(src[i+1]+lift)
                out[i+2] = coord(src[i+2]+ux*slide)
            end
        end
        if mode == 'flicker' then
            local ambient = random(2)*8191
            return out, math.max(0, math.min(8191, math.floor(rm.origAmbient*(1-amp)+ambient*amp+0.5)))
        end
        return out
    end

    local function sameGeometry(item, a, b)
        if item.roomOff then return ffi.string(a,item.numVerts*8) == ffi.string(b,item.numVerts*8) end
        for k=0,item.numVerts*4-1,4 do
            if a[k] ~= b[k] or a[k+1] ~= b[k+1] or a[k+2] ~= b[k+2] then return false end
        end
        return true
    end

    -- The host clears all live effects before Undo. Keep immutable copies of
    -- only the rolled banks on the bounded undo stack, including their bases
    -- before any animated sliders, and reattach them to the restored level.
    local function saveRolls(cache)
        if cache.key == '' or detectDiscSerial() ~= 'SLUS_001.52' then return end
        local key, saved = cache.key, {}
        for _,group in ipairs({'rooms','meshes','props'}) do
            for i,item in pairs(cache[group]) do
                if item.rolls then
                    local size = item.numVerts*8
                    saved[#saved+1] = {group=group, i=i, offset=item.meshOff or item.dataOff,
                        original=ffi.string(item.origVerts,size), base=ffi.string(item.baseVerts,size),
                        ambient=item.origAmbient, rollAmbient=item.rollAmbient}
                end
            end
        end
        if #saved == 0 then return end
        local recover = cache.recoverRolls
        return function()
            state.tr1Cache.key = ''
            local fresh = tr1Layout(ffi.cast('uint8_t*',getMem()))
            if not fresh or fresh.key ~= key then return end
            for _,entry in ipairs(saved) do
                local item = fresh[entry.group][entry.i]
                if not item or (item.meshOff or item.dataOff) ~= entry.offset
                    or item.numVerts*8 ~= #entry.base then return end
            end
            for _,entry in ipairs(saved) do
                local item = fresh[entry.group][entry.i]
                ffi.copy(item.origVerts,entry.original,#entry.original)
                ffi.copy(item.baseVerts,entry.base,#entry.base)
                item.origAmbient, item.rollAmbient, item.rolls = entry.ambient, entry.rollAmbient, true
            end
            fresh.saveRolls, fresh.recoverRolls, fresh.validateRolls = saveRolls, recover, tr1Layout
        end
    end

    -- A cache refresh outside Undo can retain only exact matches. The game
    -- continuously relights mesh vertices, so compare their XYZ fields only.
    local function recoverRolls(old, fresh)
        if old.roomsPtr ~= fresh.roomsPtr or old.meshesPtr ~= fresh.meshesPtr then return end
        for _, group in ipairs({'rooms','meshes','props'}) do
            for i,item in pairs(fresh[group]) do
                local prior = old[group][i]
                if prior and prior.rolls and prior.numVerts == item.numVerts
                    and prior.dataOff == item.dataOff and prior.meshOff == item.meshOff
                    and prior.rollAmbient == item.origAmbient and sameGeometry(item,prior.baseVerts,item.origVerts) then
                    item.rolls, item.rollAmbient = true, item.origAmbient
                    item.origVerts, item.origAmbient = prior.origVerts, prior.origAmbient
                    fresh.saveRolls, fresh.recoverRolls, fresh.validateRolls = saveRolls, recoverRolls, tr1Layout
                end
            end
        end
    end

    PCSX.WebServer.Handlers['tr1_roll'] = wrapHandler(function(req)
        local p = parseParams(req)
        local kind, seed, strength = tr1Modes[p.mode], tonumber(p.seed), tonumber(p.strength)
        if not kind or not seed or seed%1 ~= 0 or seed < 1 or seed > 4294967295
            or not strength or strength%1 ~= 0 or strength < 1 or strength > 100 then
            return jsonResponse('{"ok":false,"error":"Invalid Tomb Raider mode, seed or strength."}', '400 Bad Request')
        end
        local mem = ffi.cast('uint8_t*', getMem())
        local cache = tr1Layout(mem)
        if not cache then
            return jsonResponse('{"ok":false,"error":"Enter a playable Tomb Raider level on the US disc first."}', '409 Conflict')
        end
        local amp = strength/100
        local function random(n)
            seed = bit.bxor(seed,bit.lshift(seed,13))
            seed = bit.bxor(seed,bit.rshift(seed,17))
            seed = bit.bxor(seed,bit.lshift(seed,5))
            return (seed%4294967296)%n
        end
        local plans, affected = {}, 0
        local function plan(item, offset, data, ambient)
            if not sameGeometry(item,data,item.baseVerts)
                or ambient ~= (item.rollAmbient or item.origAmbient) then
                plans[#plans+1] = {item=item,offset=offset,data=data,ambient=ambient}
                affected = affected+item.numVerts
            end
        end
        if kind == 'room' or kind == 'light' then
            for _,r in ipairs(cache.rooms) do
                if r.numVerts > 0 then
                    local out, ambient = rollTr1Room(p.mode,r,random,amp)
                    -- Geometry and lighting occupy separate lanes of each vertex.
                    for k=0,r.numVerts*4-1,4 do
                        if kind == 'light' then
                            out[k],out[k+1],out[k+2] = r.baseVerts[k],r.baseVerts[k+1],r.baseVerts[k+2]
                        else
                            out[k+3] = r.baseVerts[k+3]
                        end
                    end
                    plan(r,r.dataOff+4,out,ambient or r.rollAmbient or r.origAmbient)
                end
            end
        elseif kind == 'props' then
            for _,m in ipairs(cache.props) do
                plan(m,m.meshOff+12,rollMesh(p.mode,m,random,amp))
            end
        else
            for i=1,20 do
                local m = cache.meshes[i]
                -- The first weapon variant supplies the equipped thigh meshes.
                -- Do not treat the alternate Lara sets as scenery.
                if laraCounts[i] then
                    plan(m,m.meshOff+12,rollMesh(p.mode,m,random,amp))
                end
            end
        end
        if affected == 0 then
            return jsonResponse('{"ok":false,"error":"No matching geometry changed. Try a new seed or another room."}', '409 Conflict')
        end
        if parseBool(p.checkOnly,false) then return jsonResponse('{"ok":true}') end
        local before = captureUndoSnapshot()
        if not before then
            return jsonResponse('{"ok":false,"error":"Could not save an undo point. Wait for gameplay to resume."}', '409 Conflict')
        end
        cache.saveRolls, cache.recoverRolls, cache.validateRolls = saveRolls, recoverRolls, tr1Layout
        for _,edit in ipairs(plans) do
            local item = edit.item
            item.rolls = true
            ffi.copy(item.baseVerts, edit.data, item.numVerts*8)
            if item.meshOff then writeTr1XYZ(mem,item,edit.data)
            else ffi.copy(mem+edit.offset, edit.data, item.numVerts*8) end
            if edit.ambient then
                item.rollAmbient = edit.ambient
                ffi.cast('int16_t*',mem)[item.roomOff/2+22] = edit.ambient
            end
        end
        if state.tr1Sliders.active then
            state.tr1Sliders.dirty = true
            tickTr1Sliders()
        end
        commitUndoSnapshot(before)
        return jsonResponse(string.format('{"ok":true,"affected":%d,"undoStamp":%d}',affected,state.undoStamp))
    end)
end

PCSX.WebServer.Handlers['tr1_status'] = wrapHandler(function()
    local ok = ensureTr1Cache()
    local mem = getMem()
    local u32 = ffi.cast('uint32_t*', mem)
    local i16 = ffi.cast('int16_t*', mem)
    local laraPtr = u32[0x089fac / 4]
    local laraRoom = -1
    if isPs1RamPtr(laraPtr) then
        laraRoom = i16[(bit.band(laraPtr, 0x1FFFFF) + 24) / 2]
    end
    local activeModes = {}
    for k, _ in pairs(state.tr1Live.modes) do table.insert(activeModes, jsonEscape(k)) end
    return jsonResponse(string.format(
        '{"ok":true,"loaded":%s,"roomCount":%d,"meshCount":%d,"laraRoom":%d,"live":{"enabled":%s,"modes":[%s]}}',
        ok and 'true' or 'false',
        state.tr1Cache.roomCount,
        state.tr1Cache.meshCount,
        laraRoom,
        state.tr1Live.enabled and 'true' or 'false',
        table.concat(activeModes, ',')
    ))
end)

PCSX.WebServer.Handlers['tr1_glitch'] = wrapHandler(function(req)
    local p = parseParams(req)
    local mode = p.mode or 'rooms_melt'
    local strength = parseNum(p.strength, 55)
    local phase = parseNum(p.phase, 0)
    local stackMode = parseBool(p.stack, true)
    local before = captureUndoSnapshot()
    local ok, info = applyTr1Glitch(mode, strength, phase, stackMode)
    if not ok then return jsonResponse('{"ok":false,"error":' .. jsonEscape(info) .. '}', '400 Bad Request') end
    commitUndoSnapshot(before)
    return jsonResponse(string.format('{"ok":true,"mode":%s,"affected":%d,"stacked":%s,"undoStamp":%d}', jsonEscape(mode), tonumber(info) or 0, stackMode and 'true' or 'false', state.undoStamp))
end)

PCSX.WebServer.Handlers['tr1_loop'] = wrapHandler(function(req)
    local p = parseParams(req)
    local tl = state.tr1Live
    local stackMode = parseBool(p.stack, true)
    local mode = (p.mode and p.mode ~= '') and p.mode or nil
    local enabled = parseBool(p.enabled, true)

    if not enabled then
        if mode then
            tl.modes[mode] = nil
            local any = false
            for _ in pairs(tl.modes) do any = true; break end
            tl.enabled = any
        else
            tl.modes = {}
            tl.enabled = false
            if state.tr1Sliders and (state.tr1Sliders.active or state.tr1Sliders.wasRoomActive or state.tr1Sliders.wasMeshActive) then
                restoreTr1Geometry()
            else
                resetTr1SlidersState()
            end
            state.tr1Cache.key = ''
        end
        return jsonResponse(string.format('{"ok":true,"enabled":%s}', tl.enabled and 'true' or 'false'))
    end

    mode = mode or 'rooms_wave'
    if not stackMode then tl.modes = {} end
    local strength = clamp(math.floor(parseNum(p.strength, 55)), 1, 100)
    local speed = clamp(parseNum(p.speed, (tl.modes[mode] and tl.modes[mode].speed) or 1.2), 0.2, 5)
    tl.modes[mode] = { strength = strength, speed = speed, tick = (tl.modes[mode] and tl.modes[mode].tick) or 1 }
    tl.enabled = true
    local ok, err = applyTr1Glitch(mode, strength, tl.modes[mode].tick, true)
    if not ok then
        tl.modes[mode] = nil
        return jsonResponse('{"ok":false,"error":' .. jsonEscape(err) .. '}', '400 Bad Request')
    end
    return jsonResponse(string.format('{"ok":true,"enabled":true,"mode":%s,"strength":%d}', jsonEscape(mode), strength))
end)

PCSX.WebServer.Handlers['tr1_restore'] = wrapHandler(function()
    local restored = restoreTr1Geometry()
    return jsonResponse(string.format('{"ok":true,"restored":%s}', restored and 'true' or 'false'))
end)

PCSX.WebServer.Handlers['tr1_sliders'] = wrapHandler(function(req)
    local p = parseParams(req)
    if p.reset == '1' or p.reset == 'true' then
        restoreTr1Geometry()
    elseif p.wallMelt ~= nil or p.worldWave ~= nil or p.lightBias ~= nil
        or p.laraWarp ~= nil or p.headScale ~= nil or p.propWarp ~= nil or p.lightPulse ~= nil then
        setTr1Sliders(
            p.wallMelt ~= nil and parseNum(p.wallMelt, 0) or nil,
            p.worldWave ~= nil and parseNum(p.worldWave, 0) or nil,
            p.lightBias ~= nil and parseNum(p.lightBias, 0) or nil,
            p.laraWarp ~= nil and parseNum(p.laraWarp, 0) or nil,
            p.headScale ~= nil and parseNum(p.headScale, 100) or nil,
            p.propWarp ~= nil and parseNum(p.propWarp, 0) or nil,
            p.lightPulse ~= nil and parseNum(p.lightPulse, 0) or nil
        )
        tickTr1Sliders()
    end
    local ts = state.tr1Sliders
    return jsonResponse(string.format(
        '{"ok":true,"active":%s,"wallMelt":%d,"worldWave":%d,"lightBias":%d,"laraWarp":%d,"headScale":%d,"propWarp":%d,"lightPulse":%d}',
        ts.active and 'true' or 'false',
        ts.wallMelt, ts.worldWave, ts.lightBias, ts.laraWarp, ts.headScale, ts.propWarp, ts.lightPulse
    ))
end)

do
    local doaModes = {p1_fan=1, p2_fan=2, p1_knot=1, p2_knot=2, crossover=3}
    local bankKeys = {'p1Banks','p2Banks'}

    -- Each row points into a 0x42 model. The model's third word gives the
    -- relative vertex address; the next header supplies the exact end. The
    -- terminal bank lacks that boundary, so leave it out of seeded edits.
    local function layout(mem, cache)
        if detectDiscSerial() ~= 'SLUS_006.06' then return end
        local u32, i16 = ffi.cast('uint32_t*',mem), ffi.cast('int16_t*',mem)
        local function ptr(off) return u32[off/4] - 0x80000000 end
        local rig = ptr(0x5dcc8)
        if rig < 0x80000 or rig+2048 > 0x100000 or rig%4 ~= 0
            or rig ~= cache.skelPtr-0x80000000 or #cache.skelBones < 16 then return end
        local signature = {ffi.string(mem+0x5dcc8,4)}
        for player,t in ipairs({0x102868,0x102da0}) do
            local banks = cache[bankKeys[player]]
            local low = player == 1 and 0x110000 or ptr(0x102da0+16)
            local high = player == 1 and ptr(0x102da0+16) or RAM_SIZE
            if low < 0x110000 or high > RAM_SIZE or low >= high then return end
            local head, vertices, index, nextGroup, groups = 0,0,0,0,0
            for i=0,20 do
                local row = t+i*24
                local h, group = ptr(row+16),ptr(row+20)
                if h < low or h%4 ~= 0 or h+16 > high or u32[h/4] ~= 0x42 then return end
                local descriptors = u32[h/4+1]
                if descriptors < 24 or descriptors > 1024 or h+descriptors > high then return end
                if h ~= head then
                    if index > 0 then
                        local b = banks[index]
                        if not b or b.off ~= vertices or b.numVerts < 6 or b.numVerts > 480
                            or h ~= vertices+b.numVerts*8 or nextGroup ~= head+u32[head/4+1]
                            or groups ~= u32[head/4+3] then return end
                        for k=0,b.numVerts-1 do
                            if i16[vertices/2+k*4+3] ~= 0 then return end
                        end
                    end
                    head, vertices, index = h, h+u32[h/4+2], index+1
                    if vertices%4 ~= 0 or vertices < h+descriptors or vertices+48 > high then return end
                    nextGroup, groups = h+16,0
                    -- The first model has an extra root group before slot zero.
                    if i == 0 then
                        nextGroup = nextGroup+4+4*u32[nextGroup/4]
                        groups = 1
                    end
                    signature[#signature+1] = ffi.string(mem+h,descriptors)
                end
                if group ~= nextGroup or group+8 > h+descriptors or ptr(row+24) ~= vertices
                    or (i == 0 and ptr(row) ~= vertices) then return end
                local count = u32[group/4]
                if count < 1 or count > 32 then return end
                nextGroup = group+4+count*4
                groups = groups+1
                if nextGroup > h+descriptors then return end
            end
            if index < 3 or not banks[1] or banks[1].numVerts < 96 or #banks ~= index
                or banks[index].off ~= vertices or vertices+banks[index].numVerts*8 > high
                or nextGroup ~= head+u32[head/4+1] or groups ~= u32[head/4+3]
                or u32[t/4+21*6+4] ~= 0 then return end
            signature[#signature+1] = ffi.string(mem+t,28*24)
        end
        return table.concat(signature)
    end

    local function validateRolls(c)
        return c.rollKey == layout(ffi.cast('uint8_t*',getMem()),c)
    end
    local function sameBank(b,other)
        local skip = b.skip
        local n = (b.numVerts-skip)*8
        return ffi.string(b.baseVerts+skip*4,n) == ffi.string(other+skip*4,n)
    end
    local function recoverRolls(old,c)
        if old.rollKey ~= layout(ffi.cast('uint8_t*',getMem()),c) then return end
        for _,k in ipairs(bankKeys) do
            for i,b in ipairs(c[k]) do
                local prior = old[k][i]
                if prior and prior.rolled and prior.off == b.off and prior.numVerts == b.numVerts
                    and sameBank(prior,b.origVerts) then
                    b.origVerts, b.rolled = prior.origVerts, true
                    c.rollKey, c.validateRolls = old.rollKey, validateRolls
                    c.recoverRolls = recoverRolls
                end
            end
        end
    end
    -- Legacy controls can already be animating when the first roll takes
    -- its Undo snapshot. Capture their source before installing the roll.
    function state.saveDoaRolls(c)
        if not c.rollKey and not c.legacyTouched then return end
        local key = layout(ffi.cast('uint8_t*',getMem()),c)
        if not key or (c.rollKey and c.rollKey ~= key) then return end
        local saved = {}
        for _,k in ipairs(bankKeys) do
            for i,b in ipairs(c[k]) do
                if b.rolled or c.legacyTouched then
                    saved[#saved+1] = {key=k,index=i,off=b.off,rolled=b.rolled,
                        clean=ffi.string(b.origVerts,b.numVerts*8), base=ffi.string(b.baseVerts,b.numVerts*8)}
                end
            end
        end
        if #saved == 0 then return end
        -- Active sliders also alter the unrolled banks and skeleton. The
        -- emulator snapshot contains the animation frame, not its baseline.
        local bones
        if c.legacyTouched then
            bones = {}
            for i,b in ipairs(c.skelBones) do
                bones[i] = {off=b.off,ox=b.ox,oy=b.oy,oz=b.oz,bx=b.bx,by=b.by,bz=b.bz}
            end
        end
        return function()
            state.doaCache.key = ''
            if not ensureDoaCache() then return end
            local fresh = state.doaCache
            if layout(ffi.cast('uint8_t*',getMem()),fresh) ~= key then return end
            if bones then
                if #bones ~= #fresh.skelBones then return end
                for i,b in ipairs(bones) do if b.off ~= fresh.skelBones[i].off then return end end
            end
            for _,slot in ipairs(saved) do
                local b = fresh[slot.key][slot.index]
                if not b or b.off ~= slot.off or b.numVerts*8 ~= #slot.base then return end
            end
            for _,slot in ipairs(saved) do
                local b = fresh[slot.key][slot.index]
                ffi.copy(b.origVerts,slot.clean,#slot.clean)
                ffi.copy(b.baseVerts,slot.base,#slot.base)
                b.rolled = slot.rolled
            end
            if bones then
                -- History frames can be revisited. Keep the captured bone
                -- coordinates independent of the mutable, live skeleton.
                for i,b in ipairs(bones) do
                    local live = fresh.skelBones[i]
                    live.ox, live.oy, live.oz = b.ox, b.oy, b.oz
                    live.bx, live.by, live.bz = b.bx, b.by, b.bz
                end
                fresh.legacyTouched = true
            end
            fresh.rollKey, fresh.validateRolls = key, validateRolls
            fresh.recoverRolls = recoverRolls
        end
    end

    local function shape(mode, b, skip, donors, random, amp, active)
        local out = ffi.new('int16_t[?]',b.numVerts*4)
        local src = b.origVerts
        ffi.copy(out,src,b.numVerts*8)
        if not active then return out end
        local axis = random(3)
        local phase = random(6283)/1000
        local pitch = (random(2)*2-1)*(2+random(4))
        local width = 9+random(27)
        local radius = 210+random(280)
        local split = 2+random(4)
        local shift = random(width*split)
        local donor = donors[1+random(#donors-1)]
        local start = donor.skip
        local pivot = random(donor.numVerts-start)
        local function coord(x) return clamp(math.floor(x+0.5),-2200,2200) end
        for v=skip,b.numVerts-1 do
            local i=v*4
            local a,d,e = i+axis,i+(axis+1)%3,i+(axis+2)%3
            local x,y,z = src[a],src[d],src[e]
            local u,w,q = x,y,z
            local strip = math.floor((v+shift)/width)
            if mode == 'crossover' then
                -- Interleave strips of the opponent's pristine local mesh.
                -- Use both clean banks even when both are about to change.
                if strip%3 ~= 1 then
                    local at = (start+(pivot+v*pitch)%(donor.numVerts-start))*4
                    local other = donor.origVerts
                    local reach = strip%3 == 0 and 3.8 or -2.4
                    u,w,q = other[at]*reach,other[at+1]*reach,other[at+2]*reach
                end
            elseif mode == 'p1_fan' or mode == 'p2_fan' then
                -- Spread linked sections around the joint. Faces crossing a
                -- section boundary stretch between the displaced fragments.
                local part = strip%split
                local angle = phase+part*6.283185/split
                local r = radius*(part%2 == 0 and 2.4 or 1.3)
                local co,si = math.cos(angle),math.sin(angle)
                u = (x+r)*co-z*si
                w = y+(part-(split-1)/2)*pitch*64
                q = (x+r)*si+z*co
            else
                -- Bend coordinates around a torus knot, with the fighter's
                -- own section depth controlling turns and tube thickness.
                local angle = phase+y*0.006+(strip%split)*0.72
                local r = radius+(x+radius*0.72)*math.cos(pitch*angle)
                u = r*math.cos(2*angle)
                w = (radius+z)*math.sin(pitch*angle)
                q = r*math.sin(2*angle)
            end
            out[a],out[d],out[e] = coord(x+(u-x)*amp),coord(y+(w-y)*amp),coord(z+(q-z)*amp)
        end
        return out
    end

    PCSX.WebServer.Handlers['doa_roll'] = wrapHandler(function(req)
        local p = parseParams(req)
        local target, seed, strength = doaModes[p.mode], tonumber(p.seed), tonumber(p.strength)
        if not target or not seed or seed%1 ~= 0 or seed < 1 or seed > 4294967295
            or not strength or strength%1 ~= 0 or strength < 1 or strength > 100 then
            return jsonResponse('{"ok":false,"error":"Invalid fighter mode, seed or strength."}', '400 Bad Request')
        end
        local function unavailable()
            return jsonResponse('{"ok":false,"error":"Enter a live Dead or Alive match on the US disc first."}', '409 Conflict')
        end
        if detectDiscSerial() ~= 'SLUS_006.06' then return unavailable() end
        local ss = PCSX.GPU.takeScreenShot()
        if not ss or ss.width ~= 512 or ss.height ~= 480 or tonumber(ss.bpp) ~= 0
            or not ensureDoaCache() then return unavailable() end
        local mem = ffi.cast('uint8_t*', getMem())
        local c = state.doaCache
        local key = layout(mem,c)
        if not key or (c.rollKey and key ~= c.rollKey) then return unavailable() end
        local function random(n)
            seed = bit.bxor(seed,bit.lshift(seed,13))
            seed = bit.bxor(seed,bit.rshift(seed,17))
            seed = bit.bxor(seed,bit.lshift(seed,5))
            return (seed%4294967296)%n
        end
        local plans, affected = {}, 0
        for player,k in ipairs(bankKeys) do
            if target == 3 or target == player then
                local banks = c[k]
                local other = c[bankKeys[3-player]]
                for index=1,#banks-1 do
                    local b = banks[index]
                    local skip = b.skip
                    local active = index == 1 or random(4) ~= 0
                    local out = shape(p.mode,b,skip,other,random,strength/100,active)
                    if not sameBank(b,out) then
                        plans[#plans+1] = {bank=b,skip=skip,out=out}
                        affected = affected+b.numVerts-skip
                    end
                end
            end
        end
        if affected == 0 then
            return jsonResponse('{"ok":false,"error":"That fighter variation is active. Change seed or strength."}', '409 Conflict')
        end
        if parseBool(p.checkOnly,false) then return jsonResponse('{"ok":true}') end
        local before = captureUndoSnapshot()
        if not before then
            return jsonResponse('{"ok":false,"error":"Could not save an undo point. Wait for gameplay to resume."}', '409 Conflict')
        end
        c.rollKey, c.validateRolls = key, validateRolls
        c.recoverRolls = recoverRolls
        for _,item in ipairs(plans) do
            local b, skip = item.bank, item.skip
            local n = (b.numVerts-skip)*8
            ffi.copy(b.baseVerts+skip*4,item.out+skip*4,n)
            ffi.copy(mem+b.off+skip*8,item.out+skip*4,n)
            b.rolled = true
        end
        if state.doaSliders.active then tickDoaSliders(target) end
        commitUndoSnapshot(before)
        return jsonResponse(string.format('{"ok":true,"affected":%d,"undoStamp":%d}',affected,state.undoStamp))
    end)
end

PCSX.WebServer.Handlers['doa_status'] = wrapHandler(function()
    local ok = ensureDoaCache()
    local c = state.doaCache
    local activeModes = {}
    for k, _ in pairs(state.doaLive.modes) do table.insert(activeModes, jsonEscape(k)) end
    return jsonResponse(string.format(
        '{"ok":true,"loaded":%s,"p1Banks":%d,"p1Verts":%d,"p2Banks":%d,"p2Verts":%d,"skelBones":%d,"live":{"enabled":%s,"modes":[%s]}}',
        ok and 'true' or 'false',
        #c.p1Banks, c.p1VertTotal, #c.p2Banks, c.p2VertTotal, #c.skelBones,
        state.doaLive.enabled and 'true' or 'false',
        table.concat(activeModes, ',')
    ))
end)

PCSX.WebServer.Handlers['doa_glitch'] = wrapHandler(function(req)
    local p = parseParams(req)
    local mode = p.mode or 'fighters_melt'
    local strength = parseNum(p.strength, 58)
    local phase = parseNum(p.phase, 0)
    local stackMode = parseBool(p.stack, true)
    local before = captureUndoSnapshot()
    local ok, info = applyDoaGlitch(mode, strength, phase, stackMode)
    if not ok then return jsonResponse('{"ok":false,"error":' .. jsonEscape(info) .. '}', '400 Bad Request') end
    commitUndoSnapshot(before)
    return jsonResponse(string.format('{"ok":true,"mode":%s,"affected":%d,"stacked":%s,"undoStamp":%d}', jsonEscape(mode), tonumber(info) or 0, stackMode and 'true' or 'false', state.undoStamp))
end)

PCSX.WebServer.Handlers['doa_loop'] = wrapHandler(function(req)
    local p = parseParams(req)
    local dl = state.doaLive
    local stackMode = parseBool(p.stack, true)
    local mode = (p.mode and p.mode ~= '') and p.mode or nil
    local enabled = parseBool(p.enabled, true)

    if not enabled then
        if mode then
            dl.modes[mode] = nil
            local any = false
            for _ in pairs(dl.modes) do any = true; break end
            dl.enabled = any
        else
            dl.modes = {}
            dl.enabled = false
            if state.doaSliders and (state.doaSliders.active or state.doaSliders.wasGeomActive) then
                restoreDoaGeometry()
            else
                resetDoaSlidersState()
            end
            state.doaCache.key = ''
        end
        return jsonResponse(string.format('{"ok":true,"enabled":%s}', dl.enabled and 'true' or 'false'))
    end

    mode = mode or 'fighters_wave'
    if not stackMode then dl.modes = {} end
    local strength = clamp(math.floor(parseNum(p.strength, 60)), 1, 100)
    local speed = clamp(parseNum(p.speed, (dl.modes[mode] and dl.modes[mode].speed) or 1.3), 0.2, 5)
    dl.modes[mode] = { strength = strength, speed = speed, tick = (dl.modes[mode] and dl.modes[mode].tick) or 1 }
    dl.enabled = true
    local ok, err = applyDoaGlitch(mode, strength, dl.modes[mode].tick, true)
    if not ok then
        dl.modes[mode] = nil
        return jsonResponse('{"ok":false,"error":' .. jsonEscape(err) .. '}', '400 Bad Request')
    end
    return jsonResponse(string.format('{"ok":true,"enabled":true,"mode":%s,"strength":%d}', jsonEscape(mode), strength))
end)

PCSX.WebServer.Handlers['doa_restore'] = wrapHandler(function()
    local restored = restoreDoaGeometry()
    return jsonResponse(string.format('{"ok":true,"restored":%s}', restored and 'true' or 'false'))
end)

PCSX.WebServer.Handlers['doa_sliders'] = wrapHandler(function(req)
    local p = parseParams(req)
    if p.reset == '1' or p.reset == 'true' then
        restoreDoaGeometry()
    elseif p.p1Warp ~= nil or p.p2Warp ~= nil or p.skelStretch ~= nil
        or p.bodyScale ~= nil or p.limbScale ~= nil or p.lightBias ~= nil
        or p.arenaWave ~= nil or p.neonLights ~= nil then
        setDoaSliders(
            p.p1Warp ~= nil and parseNum(p.p1Warp, 0) or nil,
            p.p2Warp ~= nil and parseNum(p.p2Warp, 0) or nil,
            p.skelStretch ~= nil and parseNum(p.skelStretch, 0) or nil,
            p.bodyScale ~= nil and parseNum(p.bodyScale, 100) or nil,
            p.limbScale ~= nil and parseNum(p.limbScale, 100) or nil,
            p.lightBias ~= nil and parseNum(p.lightBias, 0) or nil,
            p.arenaWave ~= nil and parseNum(p.arenaWave, 0) or nil,
            p.neonLights ~= nil and parseNum(p.neonLights, 0) or nil
        )
        tickDoaSliders()
    end
    local ds = state.doaSliders
    return jsonResponse(string.format(
        '{"ok":true,"active":%s,"p1Warp":%d,"p2Warp":%d,"skelStretch":%d,"bodyScale":%d,"limbScale":%d,"lightBias":%d,"arenaWave":%d,"neonLights":%d}',
        ds.active and 'true' or 'false',
        ds.p1Warp, ds.p2Warp, ds.skelStretch, ds.bodyScale, ds.limbScale, ds.lightBias, ds.arenaWave, ds.neonLights
    ))
end)

-- ---- GERMS: NERAWARETA MACHI SURGICAL 3D ENGINE HANDLERS ----
do
    local modes = {corkscrew='walls', concertina='walls', subsidence='roads', quills='car', marionette='clerk'}
    local lists = {'archBanks','propBanks','skyBanks'}
    -- These mapped TMDs group faces by mode. The first
    -- length pair in each group becomes its face count after relocation.
    -- Subsequent packets retain the original TMD input length.
    local strides = {
        [0x2000]=16, [0x2800]=20, [0x2101]=16, [0x2501]=28, [0x2901]=16,
        [0x2d01]=32, [0x2f01]=32, [0x3101]=24, [0x3301]=24, [0x3901]=28,
        [0x3b01]=28, [0x3d01]=44, [0x3f01]=44,
    }
    -- The hatchback moves in memory between day and night. Match its exact
    -- six groups, vertex count, local dimensions and normals instead of an
    -- absolute address. No other street props are targeted.
    local carGroups = {0x2501000a,0x2d010010,0x31010027,0x33010002,0x39010025,0x3b010006}
    local clerkStrides = {[0x2101]=16,[0x2301]=16,[0x2501]=28,[0x2901]=16,
        [0x2d01]=32,[0x3101]=24,[0x3501]=36,[0x3901]=28}
    local function checkFaces(mem,at,limit,faces,n,formats,car)
        local u16 = ffi.cast('uint16_t*',mem)
        local group,textured = 0,false
        while faces > 0 do
            if at+4 > limit then return end
            local count,mode = u16[at/2],u16[at/2+1]
            local stride = formats[mode]
            if not stride or count == 0 or count > faces or at+stride*count > limit then return end
            group = group+1
            if car and mode*65536+count ~= carGroups[group] then car=false end
            if bit.band(mode,0x400) ~= 0 then textured=true end
            local corners = bit.band(mode,0x800) ~= 0 and 4 or 3
            for j=1,count do
                if j > 1 and (u16[at/2+1] ~= mode or (mem[at+1]+1)*4 ~= stride) then return end
                local start = (at+(mode%2 == 1 and stride-8 or 10))/2
                for v=0,corners-1 do if u16[start+v] >= n then return end end
                at = at+stride
            end
            faces = faces-count
        end
        return at,textured,car and group == #carGroups
    end
    local function dimensions(b,mem)
        local u16 = ffi.cast('uint16_t*',mem)
        local lo,hi = {32767,32767,32767},{-32768,-32768,-32768}
        for i=0,b.numVerts*4-1,4 do
            if b.origVerts[i+3] ~= 0 or u16[b.off/2+i+3] ~= 0 then return end
            for axis=1,3 do
                local v = b.origVerts[i+axis-1]
                lo[axis],hi[axis] = math.min(lo[axis],v),math.max(hi[axis],v)
            end
        end
        return hi[1]-lo[1],hi[2]-lo[2],hi[3]-lo[3]
    end

    -- The "Chiropr." desk attendant is a single twelve-object TMD. Each
    -- row is vertex, normal and face counts followed by local X/Y/Z spans.
    -- Tables for all objects precede all faces, then vertices, then normals.
    local clerkParts = {
        {12,16,14,115,330,120}, {25,29,32,85,405,135}, {19,33,28,91,440,190}, {11,11,17,90,300,100},
        {12,16,14,115,330,120}, {25,29,32,85,405,135}, {19,33,28,91,440,190}, {11,11,17,90,300,100},
        {51,64,94,185,256,243}, {22,20,20,1751,1455,1968}, {19,19,30,310,400,230}, {40,46,65,310,440,215},
    }
    local function clerkModel(mem,cache)
        local u32 = ffi.cast('uint32_t*',mem)
        local t = 0x60bc0
        -- The attendant's vertices arrive during the loading screen. Wait
        -- for the later ten-object TMD to finish relocation as well.
        if u32[0x1e0340/4] ~= 0x10001 or u32[0x1e0344/4] ~= 0x1000e or u32[0x1e0348/4] ~= 0
            or u32[0x452f8/4] ~= 0x41 or u32[0x452fc/4] ~= 1 or u32[0x45300/4] ~= 10
            or u32[t/4] ~= 0x41 or u32[t/4+1] ~= 1 or u32[t/4+2] ~= #clerkParts then return end
        local result,idx = {},1
        local at,verts,normals = t+12+#clerkParts*28,0x634f0,0x63d40
        for _,b in ipairs(cache.archBanks) do
            if b.tmdAddr == t then
                local obj = t+12+(idx-1)*28
                local i = obj/4
                local n,nn,faces,sx,sy,sz = unpack(clerkParts[idx])
                if b.objectOff ~= obj or b.off ~= verts or b.numVerts ~= n
                    or u32[i+2] ~= 0x80000000+normals or u32[i+3] ~= nn
                    or u32[i+4] ~= 0x80000000+at or u32[i+5] ~= faces or u32[i+6] ~= 0
                    or not germsBankMatches(b,mem) then return end
                local w,h,d = dimensions(b,mem)
                if w ~= sx or h ~= sy or d ~= sz then return end
                at = checkFaces(mem,at,0x634f0,faces,n,clerkStrides)
                if not at then return end
                -- Isolated probes identified the head, torso and limbs.
                -- Object ten did not move a visible body part.
                if idx ~= 10 then result[#result+1] = b end
                verts,normals,idx = verts+n*8,normals+nn*8,idx+1
            end
        end
        if idx == #clerkParts+1 and at == 0x634f0 and verts == 0x63d40 and normals == 0x64778 then
            return {clerk=result}
        end
    end

    local function townModels(mem,cache)
        local u32 = ffi.cast('uint32_t*',mem)
        local function ptr(at) return u32[at/4]-0x80000000 end
        local path = ptr(0x1e034c)
        if u32[0x1e0340/4] ~= 0x20002 or u32[0x1e0344/4] ~= 1 or u32[0x1e0348/4] ~= 0
            or path < 0x170000 or path+10 > 0x174000 or ffi.string(mem+path,10) ~= '\\S\\TWN.S;1' then return end
        local all,groups = {},{walls={},roads={},car={}}
        for _,key in ipairs(lists) do
            for _,b in ipairs(cache[key]) do all[#all+1]=b end
        end
        table.sort(all,function(a,b) return a.tmdAddr < b.tmdAddr end)
        local after = 0x48000
        for _,b in ipairs(all) do
            local t,n = b.tmdAddr,b.numVerts
            local normals,nn = ptr(t+20),u32[t/4+6]
            local at,faces = ptr(t+28),u32[t/4+8]
            if t < after or u32[t/4] ~= 0x41 or u32[t/4+1] ~= 1 or u32[t/4+2] ~= 1
                or ptr(t+12) ~= b.off or b.off%4 ~= 0 or n > 1024 or at ~= t+40
                or normals ~= b.off+n*8 or nn < 1 or nn > 1200 or faces < 1 or faces > 1200
                or u32[t/4+9] ~= 0 or not germsBankMatches(b,mem) then return end
            after = normals+nn*8
            if after > 0x100000 then return end
            local car = t >= 0xc8000 and n == 102 and nn == 110 and faces == 110
            local finish,textured,hatchback = checkFaces(mem,at,b.off,faces,n,strides,car)
            local width,height,depth = dimensions(b,mem)
            if finish ~= b.off or not width then return end
            if hatchback and width == 150 and height == 155 and depth == 478 then
                groups.car[#groups.car+1]=b
            elseif after <= 0xc8000 and textured then
                if n >= 150 and height >= 500 then groups.walls[#groups.walls+1]=b
                elseif n < 150 and height <= 100 then groups.roads[#groups.roads+1]=b end
            end
        end
        if #groups.walls > 0 and #groups.roads > 0 and #groups.car == 1 then return groups end
    end

    -- Store the original and pre-slider vertices alongside the emulator
    -- snapshot. They cannot be reconstructed from a moving frame alone.
    function state.saveGermsRolls()
        if state.germsCache.archVertTotal == 0 or not isGermsLoaded() then return end
        if state.germsCache.pending and not ensureGermsCache() then return end
        local mem,saved = getMem(),{}
        for _,key in ipairs(lists) do
            for _,b in ipairs(state.germsCache[key]) do
                if b.live and germsBankMatches(b,mem) then
                    local s = {}
                    for k,v in pairs(b) do s[k]=v end
                    s.origVerts = ffi.string(b.origVerts,b.numVerts*8)
                    s.baseVerts = ffi.string(b.baseVerts,b.numVerts*8)
                    saved[b.off] = s
                end
            end
        end
        if not next(saved) then return end
        return function()
            local cache = state.germsCache
            cache.key,cache.pending,cache.pendingAt = '',saved,state.frameCount
        end
    end

    local function shape(mode,b,random,amp)
        local src,out = b.origVerts,ffi.new('int16_t[?]',b.numVerts*4)
        ffi.copy(out,src,b.numVerts*8)
        local phase = random(6283)/1000
        local dx,dz = math.cos(phase),math.sin(phase)
        local pitch = (random(2)*2-1)*(2+random(6))
        local step = 160+random(460)
        local distance = 400+random(780)
        local split,offset = 3+random(5),random(50)
        local function coord(v) return clamp(math.floor(v+0.5),-16000,16000) end
        for v=0,b.numVerts-1 do
            local i=v*4
            local x,y,z = src[i]-b.cx,src[i+1],src[i+2]-b.cz
            local along = x*dx+z*dz
            local u,h,w = x,y,z
            if mode == 'corkscrew' then
                -- Wind the shopfronts about their own footprint as they rise.
                local theta = pitch*y/2100
                local co,si = math.cos(theta),math.sin(theta)
                u,w = x*co-z*si,x*si+z*co
                h = y*(1.65+math.sin(phase+along/550))
            elseif mode == 'concertina' then
                -- Fan neighboring columns apart, sharing a hinge at the base.
                local band = math.floor((along+offset)/step)
                local reach = (band%2 == 0 and 1 or -1)*(distance-y*0.6)
                u,w = x+dz*reach,z-dx*reach
                h = y+distance*math.sin(band*pitch+phase)
            elseif mode == 'subsidence' then
                -- Displace textured paving along a fault. The untextured
                -- floor meshes and the game's collision data stay intact.
                local slab = math.floor(along/step)
                local drop = math.sin(slab*pitch+phase)*distance
                u,w = x+dx*drop*0.6,z+dz*drop*0.6
                h = y+drop*0.72
            elseif mode == 'marionette' then
                -- Pull each section along a different axis, stretching the
                -- mesh from its low end and swinging it around its center.
                local rise = b.cy-y
                local reach = distance+rise*3
                u = dx*reach+x*3+rise*dz*pitch
                h = b.cy-rise*3-step+x*pitch
                w = dz*reach+z*3
            else
                -- Stretch selected hatchback vertices into radial spines.
                if (v+offset)%split == 0 then
                    local angle = phase+v*pitch
                    u,w = x+math.sin(angle)*distance,z+math.cos(angle)*distance
                    h = y-distance*(0.45+0.35*math.cos(angle*2))
                end
            end
            out[i],out[i+1],out[i+2] = coord(src[i]+(u-x)*amp),coord(y+(h-y)*amp),coord(src[i+2]+(w-z)*amp)
        end
        return out
    end

    PCSX.WebServer.Handlers['germs_roll'] = wrapHandler(function(req)
        local p = parseParams(req)
        local target,seed,strength = modes[p.mode],tonumber(p.seed),tonumber(p.strength)
        if not target or not seed or seed%1 ~= 0 or seed < 1 or seed > 4294967295
            or not strength or strength%1 ~= 0 or strength < 1 or strength > 100 then
            return jsonResponse('{"ok":false,"error":"Invalid Germs mode, seed or strength."}', '400 Bad Request')
        end
        local function unavailable()
            if target == 'clerk' then
                return jsonResponse('{"ok":false,"error":"Enter Chiropr. and face the receptionist in Germs (Japan)."}','409 Conflict')
            end
            return jsonResponse('{"ok":false,"error":"Enter the downtown street with the blue car in Germs (Japan)."}','409 Conflict')
        end
        if not isGermsLoaded() then return unavailable() end
        local ss = PCSX.GPU.takeScreenShot()
        if not ss or ss.width ~= 320 or ss.height ~= 240 or tonumber(ss.bpp) ~= 0
            or not ensureGermsCache(true) then return unavailable() end
        local mem = ffi.cast('uint8_t*',getMem())
        local models = target == 'clerk' and clerkModel or townModels
        local groups = models(mem,state.germsCache)
        if not groups then return unavailable() end
        local function random(n)
            seed = bit.bxor(seed,bit.lshift(seed,13))
            seed = bit.bxor(seed,bit.rshift(seed,17))
            seed = bit.bxor(seed,bit.lshift(seed,5))
            return (seed%4294967296)%n
        end
        local plans,affected = {},0
        for _,b in ipairs(groups[target]) do
            local out = shape(p.mode,b,random,strength/100)
            if ffi.string(out,b.numVerts*8) ~= ffi.string(b.baseVerts,b.numVerts*8) then
                plans[#plans+1] = {bank=b,out=out}
                affected = affected+b.numVerts
            end
        end
        if affected == 0 then
            return jsonResponse('{"ok":false,"error":"That variation is active. Change the seed or strength."}', '409 Conflict')
        end
        if parseBool(p.checkOnly,false) then return jsonResponse('{"ok":true}') end
        local before = captureUndoSnapshot()
        if not before then return jsonResponse('{"ok":false,"error":"Could not save an undo point."}','409 Conflict') end
        for _,edit in ipairs(plans) do
            local b = edit.bank
            ffi.copy(b.baseVerts,edit.out,b.numVerts*8)
            ffi.copy(mem+b.off,edit.out,b.numVerts*8)
            b.rolled,b.live = true,ffi.string(edit.out,b.numVerts*8)
        end
        local gs = state.germsSliders
        if gs.archMelt > 0 or gs.giantProps ~= 0 then
            gs.dirty = true
            tickGermsSliders()
        end
        commitUndoSnapshot(before)
        return jsonResponse(string.format('{"ok":true,"affected":%d,"undoStamp":%d}',affected,state.undoStamp))
    end)
end

PCSX.WebServer.Handlers['germs_status'] = wrapHandler(function()
    local ok = ensureGermsCache()
    local c = state.germsCache
    local activeModes = {}
    for k, _ in pairs(state.germsLive.modes) do table.insert(activeModes, jsonEscape(k)) end
    return jsonResponse(string.format(
        '{"ok":true,"ready":%s,"archBanks":%d,"archVerts":%d,"propBanks":%d,"propVerts":%d,"skyBanks":%d,"skyVerts":%d,"gteH":%d,"live":%s,"activeModes":[%s]}',
        ok and 'true' or 'false',
        #c.archBanks, c.archVertTotal, #c.propBanks, c.propVertTotal, #c.skyBanks, c.skyVertTotal,
        getGermsGteH(),
        state.germsLive.enabled and 'true' or 'false',
        table.concat(activeModes, ',')
    ))
end)

PCSX.WebServer.Handlers['germs_glitch'] = wrapHandler(function(req)
    local p = parseParams(req)
    local mode = p.mode or 'arch_melt'
    local strength = parseNum(p.strength, 62)
    local phase = parseNum(p.phase, 0)
    local stackMode = parseBool(p.stack, true)
    local before = captureUndoSnapshot()
    local ok, info = applyGermsGlitch(mode, strength, phase, stackMode)
    if not ok then return jsonResponse('{"ok":false,"error":' .. jsonEscape(info) .. '}', '400 Bad Request') end
    commitUndoSnapshot(before)
    return jsonResponse(string.format('{"ok":true,"mode":%s,"affected":%d,"stacked":%s,"undoStamp":%d}', jsonEscape(mode), tonumber(info) or 0, stackMode and 'true' or 'false', state.undoStamp))
end)

PCSX.WebServer.Handlers['germs_loop'] = wrapHandler(function(req)
    local p = parseParams(req)
    local gl = state.germsLive
    local stackMode = parseBool(p.stack, true)
    local mode = (p.mode and p.mode ~= '') and p.mode or nil
    local enabled = parseBool(p.enabled, true)

    if not enabled then
        if mode then
            gl.modes[mode] = nil
            local any = false
            for _ in pairs(gl.modes) do any = true; break end
            gl.enabled = any
        else
            gl.modes = {}
            gl.enabled = false
            if state.germsSliders and (state.germsSliders.active or state.germsSliders.wasGeomActive or state.germsSliders.wasFovActive) then
                restoreGermsGeometry()
            else
                resetGermsSlidersState()
            end
            state.germsCache.key = ''
        end
        return jsonResponse(string.format('{"ok":true,"enabled":%s}', gl.enabled and 'true' or 'false'))
    end

    mode = mode or 'arch_wave'
    if not stackMode then gl.modes = {} end
    local strength = clamp(math.floor(parseNum(p.strength, 60)), 1, 100)
    local speed = clamp(parseNum(p.speed, (gl.modes[mode] and gl.modes[mode].speed) or 1.2), 0.2, 5)
    gl.modes[mode] = { strength = strength, speed = speed, tick = (gl.modes[mode] and gl.modes[mode].tick) or 1 }
    gl.enabled = true
    local ok, err = applyGermsGlitch(mode, strength, gl.modes[mode].tick, true)
    if not ok then
        gl.modes[mode] = nil
        return jsonResponse('{"ok":false,"error":' .. jsonEscape(err) .. '}', '400 Bad Request')
    end
    return jsonResponse(string.format('{"ok":true,"enabled":true,"mode":%s,"strength":%d}', jsonEscape(mode), strength))
end)

PCSX.WebServer.Handlers['germs_restore'] = wrapHandler(function()
    local restored = restoreGermsGeometry()
    return jsonResponse(string.format('{"ok":true,"restored":%s}', restored and 'true' or 'false'))
end)

PCSX.WebServer.Handlers['germs_sliders'] = wrapHandler(function(req)
    local p = parseParams(req)
    if p.reset == '1' or p.reset == 'true' then
        restoreGermsGeometry()
    elseif p.archMelt ~= nil or p.cityWave ~= nil or p.propWarp ~= nil
        or p.skyWarp ~= nil or p.lightBias ~= nil or p.fovShift ~= nil
        or p.acidFog ~= nil or p.giantProps ~= nil then
        setGermsSliders(
            p.archMelt ~= nil and parseNum(p.archMelt, 0) or nil,
            p.cityWave ~= nil and parseNum(p.cityWave, 0) or nil,
            p.propWarp ~= nil and parseNum(p.propWarp, 0) or nil,
            p.skyWarp ~= nil and parseNum(p.skyWarp, 0) or nil,
            p.lightBias ~= nil and parseNum(p.lightBias, 0) or nil,
            p.fovShift ~= nil and parseNum(p.fovShift, 0) or nil,
            p.acidFog ~= nil and parseNum(p.acidFog, 0) or nil,
            p.giantProps ~= nil and parseNum(p.giantProps, 0) or nil
        )
        tickGermsSliders()
    end
    local gs = state.germsSliders
    return jsonResponse(string.format(
        '{"ok":true,"active":%s,"archMelt":%d,"cityWave":%d,"propWarp":%d,"skyWarp":%d,"lightBias":%d,"fovShift":%d,"acidFog":%d,"giantProps":%d,"gteH":%d}',
        gs.active and 'true' or 'false',
        gs.archMelt, gs.cityWave, gs.propWarp, gs.skyWarp, gs.lightBias, gs.fovShift, gs.acidFog, gs.giantProps,
        getGermsGteH()
    ))
end)

PCSX.WebServer.Handlers['scene3d_set'] = wrapHandler(function(req)
    local ctrl = controlBlock(SCENE3D_MAGIC)
    if not ctrl then
        return jsonResponse('{"ok":false,"error":"The 3D test scene is not running."}', '409 Conflict')
    end
    local p = parseParams(req)
    local fields = {
        camX = 1, camY = 2, camZ = 3, camYaw = 4, camPitch = 5,
        autoOrbit = 6, vertJitter = 7, uvWarp = 8, colorTint = 9, resetGeom = 10
    }
    for k, idx in pairs(fields) do
        if p[k] ~= nil then ctrl[idx] = math.floor(parseNum(p[k], 0)) end
    end
    return jsonResponse('{"ok":true}')
end)

-- Drop handlers from the old combined bridge if this script is hot-reloaded.
PCSX.WebServer.Handlers['scene3d_synth'] = nil
PCSX.WebServer.Handlers['scene3d_synth2'] = nil
PCSX.WebServer.Handlers['synth_set'] = wrapHandler(function(req)
    local ctrl = controlBlock(SYNTH_MAGIC)
    if not ctrl then
        return jsonResponse('{"ok":false,"error":"Start Video Synth to use these controls."}', '409 Conflict')
    end
    local params = parseParams(req)
    local values, count = {}, 0
    for _ in pairs(params) do count = count + 1 end
    if count == 1 and params.stopSynth == '1' then
        clearSynthEffects(ctrl)
    else
        for i, field in ipairs(synthFields) do values[i] = params[field[1]] end
        if not writeSynth(ctrl, values, count) then
            return jsonResponse('{"ok":false,"error":"Invalid Video Synth controls."}', '400 Bad Request')
        end
    end
    local synth = synthJson(ctrl)
    if not synth then return jsonResponse('{"ok":false,"error":"Invalid Video Synth state."}', '409 Conflict') end
    return jsonResponse('{"ok":true,"synth":' .. synth .. '}')
end)

print('[SCPH-ROT] 60 FPS Lua bridge v' .. state.version .. ' ready (Undo + Rolling Rewind + Health Monitor)')

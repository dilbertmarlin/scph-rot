# SCPH-ROT

**Real-time 60 FPS PlayStation 1 circuit-bending, 3D geometry warping, VRAM/RAM/SPU glitch studio for PCSX-Redux.**

SCPH-ROT turns a live emulated PlayStation 1 (MIPS R3000A + GTE + GPU + SPU) into an interactive audiovisual instrument. Instead of external post-processing filters or brute-force ROM corruption, SCPH-ROT injects directly into live PS1 RAM, VRAM, GPU Ordering Tables, and SPU registers at 60 FPS over a zero-dependency Node.js + PCSX-Redux Lua bridge — with crash-proof checkpoints, rolling rewind, and undo stacks.

---

## Features

- **Live 60 FPS PS1 Screen & Full 1024x512 VRAM Canvas** — Streams raw GPU frames from PCSX-Redux over TCP/WebSocket with interactive VRAM region targeting, custom image/GIF injection (with 15-bit PS1 Bayer dithering), and live texture feedback loops.
- **Circuit Lab (Modular PS1 Bending)**
  - **GPU Ordering Table Intercepts** — Real-time PS1 hardware packet corruption (`TPAGE` VRAM hijacking & 4/8/15-bit depth misreads, `CLUT` palette address rot, `UV` affine barcode tearing, polygon bit-crush & stray razor spikes, `abr=2` subtractive dark-matter blending, Z-order reversal/collapse, `GP0 0x02` void smears, `GP0 0x58` vector wireframes) executed inside PCSX-Redux.
  - **SPU Audio Bending** — Live 24-channel PlayStation Sound Processing Unit pitch, reverb, echo feedback, and voice register manipulation.
  - **Wave Lab & Modular Patchbay** — Route LFOs, oscillators, and audio bands directly into PS1 GPU, 3D geometry, VRAM, and SPU parameters.
  - **Audio File FFT Spectrum Analyzer** — Load any local song/audio file and carve draggable frequency bands with live adjustable center frequency, bandwidth, and threshold controls.
- **Organ Sampler** — Harvest live textures, CLUT color palettes, and memory chunks ("organs") from running PS1 games and transplant them into other scenes or games.
- **Game-Aware 3D Engines & Profiles**
  - **Tomb Raider (`SLUS_001.52`)** — Hardware-verified 3D room geometry, Lara skeletal mesh/head warping, lighting strobes, and exact VRAM/CLUT maps with live performance sliders.
  - **Dead or Alive (`SLUS_006.06`)** — Exact `w4`-bounded P1/P2 fighter mesh & dynamic skeletal rig bending, GPU lighting/stage wave controls, and `512x480` VRAM targeting.
  - **Germs: Nerawareta Machi (`SLPS_021.07`)** — Dynamic Sony PsyQ `.TMD` streaming city/interior, prop/car/mutant, and 144-quad 3D sky dome engine, real PS1 GTE `CP2C.r[26]` Camera FOV fisheye/telephoto warp, HUD-preserving GPU fog/lighting & sky dome shaders, and exact `320x240` VRAM/CLUT maps.
  - **Built-in 3D PS1 Homebrew Scene (`homebrew/scene3d.exe`)** — Native MIPS R3000A + GTE 60 FPS 3D cottage, pine forest, and alpine mountain scene with photographic textures and live camera/vertex/UV sliders.
- **Built-in Chapter / Level Warper & Portable Save-State Packs** — Jump straight to **12 Germs chapters** (invaded dungeons, nighttime streets, mutated Coal Mine form, Final Boss Lair) or **all 16 Tomb Raider 1 levels** (Croft Manor through Atlantis & Great Pyramid) directly on your own disc with zero save files required. Save unlimited local bookmarks with live thumbnails, and export/import portable `.scphrot-pack` bundles (local machine paths stripped, auto-linked to your own games folder).
- **Crash-Proof Safety Net** — Automatic freeze/crash rescue, rolling rewind buffer, multi-step undo stack, and instant checkpoint restore.
- **Zero External npm Dependencies** — Pure Node.js standard library backend (`server.js`), vanilla HTML/CSS/JS frontend (`public/`), and PCSX-Redux Lua bridge (`lua/glitch_bridge.lua`).

---

## Architecture

```text
Browser Studio UI (http://127.0.0.1:3333)
        │  HTTP REST + 60 FPS WebSocket Video Stream
        ▼
Node.js Host Server (server.js)
        ├── TCP :3334  ◀──▶  PCSX-Redux Lua Bridge (lua/glitch_bridge.lua)
        └── HTTP :8080 ◀──▶  PCSX-Redux WebServer API
```

---

## Quick Start (Windows)

### Option 1: Download from Releases (Easiest)

1. Install **[Node.js 18+](https://nodejs.org/)**.
2. Download **`scph-rot-v1.0.0-windows.zip`** from the [Releases](https://github.com/dilbertmarlin/scph-rot/releases) page and extract it anywhere.
3. Double-click **`launch.bat`**.
   - On first run, it automatically downloads the latest official Windows x64 build of **[PCSX-Redux](https://github.com/grumpycoders/pcsx-redux)** into `emulator/` and opens **http://127.0.0.1:3333** in your browser.
4. Click **3D Test Scene** to try the built-in 60 FPS PS1 3D scene immediately (no BIOS required), or click **Load Game / BIOS** to point SCPH-ROT at your own legally dumped PS1 BIOS (`.bin`) and game discs (`.cue`/`.bin`, `.chd`, `.iso`, `.pbp`).

### Option 2: Clone from Source

1. Install **Node.js 18+**.
2. Clone the repository:
   ```bash
   git clone https://github.com/dilbertmarlin/scph-rot.git
   cd scph-rot
   ```
3. Run `launch.bat` (auto-installs PCSX-Redux into `emulator/` and launches the studio), **or** download PCSX-Redux manually from [distrib.app](https://distrib.app/pub/org/pcsx-redux/project/dev-win-x64), extract it into `emulator/` so `emulator/pcsx-redux.exe` exists, and run:
   ```bash
   npm start
   ```
   Then open **http://127.0.0.1:3333** in your browser.

*(Note: On Windows, the native Win32 folder/BIOS picker in `scripts/Picker.cs` is automatically compiled to `scripts/Picker.exe` via `.NET Framework csc.exe` the first time you open a browse dialog. Your BIOS and games folder paths are saved locally to gitignored `config.json`.)*

---

## Rebuilding the 3D PS1 Homebrew Scene (Optional)

A precompiled PS1 executable (`homebrew/scene3d.exe`) is included so you can run the 3D Test Scene out of the box. To rebuild it from `homebrew/src/main.c`:

1. Place **PSn00bSDK 0.24 (win32)** at `toolchain/PSn00bSDK-0.24-win32/`.
2. Run:
   ```powershell
   .\homebrew\build.ps1
   ```

---

## Project Layout

| Path | Description |
| --- | --- |
| `server.js` | Zero-dependency Node.js host server, WebSocket video streamer, REST API & PCSX-Redux launcher |
| `profiles.js` | Hardware-verified PS1 game profiles, exact VRAM zones & stackable presets |
| `lua/glitch_bridge.lua` | 60 FPS PCSX-Redux Lua engine (GPU OT hooks, RAM/VRAM/SPU bending, 3D engines, undo/rewind) |
| `public/` | Browser Studio UI (`index.html`, `app.js`, `style.css`) |
| `homebrew/` | Native PS1 MIPS R3000A 3D test scene (`src/main.c`, textures, `build.ps1`, prebuilt `scene3d.exe`) |
| `launch.bat` | One-click Windows launcher (auto-installs PCSX-Redux on first run & opens the studio) |
| `scripts/setup-emulator.ps1` | Fetches the latest official PCSX-Redux Win64 build into `emulator/` |
| `scripts/Picker.cs` | Native Win32 folder & BIOS file picker source |

---

## License

Released under the [MIT License](LICENSE).


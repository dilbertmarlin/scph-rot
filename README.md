# SCPH-ROT

**Real-time 60 FPS PlayStation 1 circuit-bending, 3D geometry warping, VRAM/RAM/SPU glitch studio for PCSX-Redux.**

SCPH-ROT turns a live emulated PlayStation 1 (MIPS R3000A + GTE + GPU + SPU) into an interactive audiovisual instrument. Instead of external post-processing filters or brute-force ROM corruption, SCPH-ROT injects directly into live PS1 RAM, VRAM, GPU Ordering Tables, and SPU registers at 60 FPS over a zero-dependency Node.js + PCSX-Redux Lua bridge — with crash-proof checkpoints, rolling rewind, and undo stacks.

---

## Features

- **Live 60 FPS PS1 Screen & Full 1024x512 VRAM Canvas** — Streams raw GPU frames from PCSX-Redux over TCP/WebSocket with interactive VRAM region targeting, custom image/GIF injection (with 15-bit PS1 Bayer dithering), and live texture feedback loops.
- **Circuit Lab (Modular PS1 Bending)**
  - **GPU Ordering Table Intercepts** — Real-time PS1 hardware polygon/shader corruption (vertex wobble, affine warp, scanline shear, Gouraud acid lighting, stage waves) executed inside the emulator itself.
  - **SPU Audio Bending** — Live 24-channel PlayStation Sound Processing Unit pitch, reverb, echo feedback, and voice register manipulation.
  - **Wave Lab & Modular Patchbay** — Route LFOs, oscillators, and audio bands directly into PS1 GPU, 3D geometry, VRAM, and SPU parameters.
  - **Audio File FFT Spectrum Analyzer** — Load any local song/audio file and carve draggable frequency bands with live adjustable center frequency, bandwidth, and threshold controls.
- **Organ Sampler** — Harvest live textures, CLUT color palettes, and memory chunks ("organs") from running PS1 games and transplant them into other scenes or games.
- **Game-Aware 3D Engines & Profiles**
  - **Tomb Raider (`SLUS_001.52`)** — Hardware-verified 3D room geometry, Lara skeletal mesh/head warping, lighting strobes, and exact VRAM/CLUT maps with live performance sliders.
  - **Dead or Alive (`SLUS_006.06`)** — Exact `w4`-bounded P1/P2 fighter mesh & dynamic skeletal rig bending, GPU lighting/stage wave controls, and `512x480` VRAM targeting.
  - **Built-in 3D PS1 Homebrew Scene (`homebrew/scene3d.exe`)** — Native MIPS R3000A + GTE 60 FPS 3D cottage, pine forest, and alpine mountain scene with photographic textures and live camera/vertex/UV sliders.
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

## Requirements & Setup

1. **Node.js 18+**
2. **PCSX-Redux (Windows)** — Download a recent build of [PCSX-Redux](https://github.com/grumpycoders/pcsx-redux) and extract it into an `emulator/` folder inside this repository so that `emulator/pcsx-redux.exe` exists.
3. **PS1 BIOS & Games (optional)** — Bring your own legally dumped PlayStation 1 BIOS (`.bin`) and disc images (`.cue`/`.bin`, `.chd`, `.iso`, `.pbp`). You can point SCPH-ROT at your BIOS and games folder from the **Load Game / BIOS** modal in the UI (saved locally to gitignored `config.json`), or test right away with the included **3D Test Scene** (`homebrew/scene3d.exe`) using PCSX-Redux's open BIOS.

### Run

```bash
npm start
```

Or on Windows, double-click `launch.bat`. Then open **http://127.0.0.1:3333** in your browser.

*(Note: On Windows, the native Win32 folder/BIOS picker in `scripts/Picker.cs` is automatically compiled to `scripts/Picker.exe` via `.NET Framework csc.exe` the first time you open a browse dialog.)*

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
| `scripts/Picker.cs` | Native Win32 folder & BIOS file picker source |

---

## License

Released under the [MIT License](LICENSE).


# SCPH-ROT 2.0

**Real-time 60 FPS PlayStation 1 circuit-bending, 3D geometry warping, VRAM/RAM/SPU glitch studio for PCSX-Redux.**

SCPH-ROT turns PCSX-Redux into a live audiovisual instrument. The Windows host connects the browser to emulated PS1 RAM, VRAM, GPU ordering tables and SPU registers. Stack effects, evolve a look, record a performance and save a clip, all on your machine.

## Quick start on Windows

1. Install [Node.js 18 or newer](https://nodejs.org/). Extract the project to a writable folder or clone this repository. No npm packages are required.
2. Double-click **`launch.bat`**. It downloads PCSX-Redux to `emulator/` if missing and opens [the studio](http://127.0.0.1:3333). Keep the terminal open. If you installed the emulator yourself, check for `emulator/pcsx-redux.exe` and run `npm start`.
3. Click **3D Test Scene** for the included PS1 homebrew. The launcher looks for `openbios.bin` in the emulator folder, the PCSX-Redux data folder and its configured BIOS path. If the scene fails to start, check your OpenBIOS installation. To use your own BIOS and disc images, open **Load Game / BIOS**. Finish saving any existing emulator session before launching another game.
4. Click **Save Checkpoint**, try **VHS Texture Tear**, then choose **Evolution → Capture parent**. Try a variation and press **L** to download the most recent footage. The replay buffer fills as you play.

The browser, long-running Node host, local files and PCSX-Redux run together on the same PC. A static web deployment cannot run this setup. Launching the native file picker for the first time compiles `scripts/Picker.cs` with the Windows .NET Framework compiler.

## Workspaces

| Workspace | What to do |
| --- | --- |
| **Studio** | Choose a texture or drag on Video Memory. Stack presets, add modules in Circuit Lab and star favorites for performance. Preset pictures illustrate the effect. |
| **Performance** | Play pinned effects on pads beside a larger monitor. Eight macros follow the active controls or can be assigned by name. Use **Connect MIDI**, select a destination, choose **Learn**, then move a CC knob or play a note. Web MIDI requires a compatible browser and permission. |
| **Laboratory** | Choose **Discover → Scan game** and move through a scene. Inspect the RAM heatmap, texture references and possible geometry or lighting data. Results are estimates and can change by level. Save useful RAM ranges or VRAM rectangles to the game's local profile. |

The RAM inspector highlights changes between reads. **Target RAM** selects a range for Glitch & Warp. In the VRAM editor, read a rectangle, paint or invert it, then click **Write changes**. Shift-click samples a color. **Undo write** reverses the last write. Indexed textures may look different in gameplay, and games can redraw over edits.

### Save a look and perform it

- **Scenes** save a gameplay bookmark and thumbnail with the rack, camera, sliders, FFT bands, texture target, pinned image and effect seed. **Recall** restores gameplay. Reconnect local songs or microphones when prompted. Deleting a scene leaves its bookmark intact. Keep the bookmark and any referenced RAM dumps available for recall.
- **Evolution** generates nine variations of the captured settings. Lock parameters, adjust Mutation and regenerate. The same parent and seed repeat the settings. Gameplay and frame timing can still differ. Choosing **Try** replaces the illustration with a live frame. Use **Evolve selected** to continue from that variation.
- **A/B morph** blends two sets of controls in Performance. Choose **Set A** and **Set B** or send matching scenes to A and B without reloading gameplay. Shared faders interpolate, extra modules fade and switches change halfway through.
- **Timeline** records controls, effect triggers and transitions across workspaces for up to ten minutes or about 18,000 events. Press **T** to start and finish. Name and save the take. **Y** plays or stops it, and **Loop** repeats the controls from the current gameplay position. Recall a scene first to revisit a specific location.
- **Recipes** store a reusable rack including hardware settings, live video and RAM feeds, bypass state and HUD exclusions. Use a scene when you also need the game state.

### Capture

Open **Capture** for a native-resolution PNG, silent WebM replay of the last 10, 15, 20 or 30 seconds, or a looping GIF. Replay uses up to 15 fps and a 64 MiB memory limit. Larger frames are scaled down and the available clip may be shorter. Turning replay off clears it.

For longer takes press **V** to start and stop live video. The browser chooses a supported codec and saves the recording at about 256 MiB if left running. Start a song or demo beat in Patchbay and opt in to include it. The PS1 video stream carries no game audio.

### Recovery and shortcuts

Memory edits can freeze or crash a game. Start with a checkpoint. **Undo** reverses recent rack edits, grouped presets and one-shot texture effects. **Stop All** stops active effects. **Rewind** returns to a recent game state, and **Reset to Clean** reloads a checkpoint. Save important moments as bookmarks.

Change these defaults in **Settings**. Keyboard Play keeps **Z** for the PS1 Square button.

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| U | Undo | R | Reset to Clean |
| B | Corrupt shapes | F | Expand preview |
| P | Save PNG | L | Save replay |
| V | Start or stop video | K | Stop All |
| T | Start or finish a take | Y | Play or stop a take |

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
- **Recovery** — Automatic freeze detection, rolling rewind, multi-step undo and checkpoint restore.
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

## Local data and testing

Scenes and timelines use `studio-data/`. Keep `savestates/`, `dumps/` and `organs/` with them when backing up. Game targets live in `user-profiles.json`, recipes in `recipes.json` and launcher preferences in `config.json`. JSON saves use verified file replacement and retain a previous revision in `.bak`. Favorites, shortcuts, macro assignments and MIDI mappings stay in the browser.

Run `npm test` for the automated suite. For UI testing without a disc or BIOS, run `node test-support/demo.js 17333` and open [the isolated demo](http://127.0.0.1:17333). The temporary fixture emulates a subset of the bridge and streams synthetic frames. It does not execute Lua. Press Enter in that terminal to stop it.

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
| `rack.js` | Rack validation, ordered edits, undo and JSON storage |
| `analyze.js` | Memory analysis worker, custom targets and VRAM edits |
| `studio-store.js` | Scene and timeline libraries |
| `profiles.js` | Hardware-verified PS1 game profiles, exact VRAM zones & stackable presets |
| `lua/glitch_bridge.lua` | 60 FPS PCSX-Redux Lua engine (GPU OT hooks, RAM/VRAM/SPU bending, 3D engines, undo/rewind) |
| `public/` | Studio, Performance, Laboratory, automation and capture UI plus the replay worker |
| `homebrew/` | Native PS1 MIPS R3000A 3D test scene (`src/main.c`, textures, `build.ps1`, prebuilt `scene3d.exe`) |
| `launch.bat` | One-click Windows launcher (auto-installs PCSX-Redux on first run & opens the studio) |
| `scripts/setup-emulator.ps1` | Fetches the latest official PCSX-Redux Win64 build into `emulator/` |
| `scripts/Picker.cs` | Native Win32 folder & BIOS file picker source |

---

## License

Released under the [MIT License](LICENSE).


# SCPH-ROT 2.0

**Real-time 60 FPS PlayStation 1 circuit-bending, 3D geometry warping, VRAM/RAM/SPU glitch studio for PCSX-Redux.**

![SCPH-ROT start screen with 3D Test Scene, Video Synth and Load Game / BIOS beside Instant Effects](docs/screenshots/studio.jpg)

SCPH-ROT turns PCSX-Redux into a live audiovisual instrument. The Windows host connects the browser to emulated PS1 RAM, VRAM, GPU ordering tables and SPU registers. Stack effects, evolve a look, record a performance and save a clip, all on your machine.

[Quick start](#quick-start-on-windows) · [PS1 Video Synth](#ps1-video-synth) · [Screenshot walkthrough](#screenshot-walkthrough) · [Workspaces](#workspaces) · [Capture](#capture) · [Keyboard shortcuts](#recovery-and-shortcuts)

## Quick start on Windows

1. Install [Node.js 18 or newer](https://nodejs.org/). Extract the project to a writable folder or clone this repository. No npm packages are required.
2. Double-click **`launch.bat`**. It downloads PCSX-Redux to `emulator/` if missing and opens [the studio](http://127.0.0.1:3333). Keep the terminal open. If you installed the emulator yourself, check for `emulator/pcsx-redux.exe` and run `npm start`.
3. Click **3D Test Scene** for the included PS1 homebrew. The launcher looks for `openbios.bin` in the emulator folder, the PCSX-Redux data folder and its configured BIOS path. If the scene fails to start, check your OpenBIOS installation. To use your own BIOS and disc images, open **Load Game / BIOS**. Finish saving any existing emulator session before launching another game.
4. Once the cabin appears, click **Save Checkpoint** below the monitor. In **Studio → Effects**, choose **VHS Texture Tear** under **Instant Effects**. The textures shear sideways as the scene runs.
5. Choose **Evolution → Capture parent**, then **Try 1** to apply a variation. Press **L** to download the buffered replay. Click **Reset to Clean** to restore your checkpoint.

The browser, Node host, local files and PCSX-Redux run together on the same PC. A static web deployment cannot run this setup. Launching the native file picker for the first time compiles `scripts/Picker.cs` with the Windows .NET Framework compiler.

If the emulator port is busy, SCPH-ROT checks which process owns the session. If it cannot identify the emulator as its own, it leaves the process running. Save your work and close the application using that port before retrying.

| Clean cabin used for preset previews | Corrupted cabin on the title screen |
| :---: | :---: |
| ![Dusk scene with a lit cabin, pine trees and mountains](public/alpine-dusk.png) | ![The same cabin with displaced geometry, shifted colors and torn textures](public/alpine-rot.png) |

## PS1 Video Synth

Choose **Video Synth** on the title screen, then **Demo Beat** for a 128 BPM pulse. From the cabin, open **Synth** and click any pattern to play it immediately. Save your progress first if you're playing a disc game, since starting the built-in scene replaces that session.

[![Crystal Grove with the six synth patterns, Demo Beat and live spectrum](docs/screenshots/synth.jpg)](docs/screenshots/synth.jpg)

The included `homebrew/scene3d.exe` draws the geometry, shading, feedback and corruption on the emulated PS1 GPU. These are 320 × 240 frames from PCSX-Redux.

| Julia Bloom | Crystal Grove | Hypercube |
| :---: | :---: | :---: |
| ![Nested contours of a moving Julia set](public/synth-3.png) | ![Recursively branching crystal prisms](public/synth-5.png) | ![Rotating projections of nested tesseracts](public/synth-6.png) |
| **Spiral Tunnel** | **Kaleidoscope** | **Ribbon Orbit** |
| ![Violet spiral of illuminated rings](public/synth-1.png) | ![Green and blue crystal petals](public/synth-2.png) | ![Intertwined ribbons with rainbow trails](public/synth-4.png) |

Drag horizontally on the PS1 screen to change hue and vertically to change warp. Use the pattern selector under the monitor to switch looks while keeping the current effects and routes. All six patterns animate in silence.

### Corrupt the synth

Press **B** or choose **Corrupt Synth** to try a random combination. Open **Effects** to tear vertices, drop drawing packets, scramble colors, shift scanlines, splice geometry or split the previous frame into colored echoes. Choose **Stack** to layer presets. Stars pin your favorites to **Performance**.

| Hypercube with Bad sync | Julia Bloom driven by five audio routes |
| :---: | :---: |
| [![Synth effects and GPU controls](docs/screenshots/synth-effects.jpg)](docs/screenshots/synth-effects.jpg) | [![Audio routes with signed depths and frequency meters](docs/screenshots/synth-routing.jpg)](docs/screenshots/synth-routing.jpg) |

1. Click **Map Audio...** and choose **Demo Beat**, **Load Song...** or **Mic**. You can also drop a song onto the audio panel.
2. Choose **Beat damage** to send bass to vertex tear, mids to RGB echo, highs to color rot and beats to scan slip. **Motion** replaces the routes with a set of picture controls.
3. Use **+ Add route** to create up to eight connections. Each can drive any of the six glitches or speed, warp, symmetry, hue or trails. Multiple bands can drive one control. Negative depth pulls a control down as the band gets louder.
4. Adjust center frequency, width and threshold for each band below the spectrum. Set **Synth → Auto response** to zero to isolate your custom routes.

**Undo** reverses the last edit. **Reset sliders** zeros the six glitch controls. **Clear FX** also removes routes to those controls, keeping motion routes and the current pattern. **Back to Cabin** keeps the audio available in Patchbay. **Stop All** exits the synth and stops its audio and effects.

**Scenes** saves the pattern, controls and routing. Press **T** to record and finish a control sequence. For video with sound, start a song or demo beat, select **Capture → Include Circuit Lab song or demo beat**, then press **V** to start and stop recording. Microphone input drives the visuals but is excluded from recordings.

### Inspect synth video memory

[![Ribbon Orbit in the two PS1 frame buffers alongside the synth corruption controls](docs/screenshots/synth-memory.jpg)](docs/screenshots/synth-memory.jpg)

Choose **Video Memory → Synth buffers** to see both 320 × 240 pages side by side. The PS1 draws into one page while displaying the other, then swaps them. Click a buffer or drag a rectangle to select it for **Laboratory → VRAM**. The coordinates refer to physical memory in both layouts. **Full VRAM** shows all 1024 × 512 words, including any unused textures left over from the cabin. **Back to Cabin** restores the cabin map and target.

**After an update**, save your work, close PCSX-Redux, stop the old host with Ctrl+C and run `launch.bat`. The launcher checks the running build before opening the studio. If an older PS1 save state brings back an incompatible executable, choose **Restart Video Synth…** to start a fresh session.

## Screenshot walkthrough

The examples below show independent tasks. The two synth views come from PCSX-Redux. The colored waves in Evolution and Capture come from the [isolated demo](http://127.0.0.1:17333), which you can start with `node test-support/demo.js 17333` without a disc or BIOS. Click a screenshot for the full view.

| 1. Try a variation | 2. Blend two looks |
| --- | --- |
| [![Evolution with Live 1 selected in a grid of nine variations beside the monitor](docs/screenshots/evolution.jpg)](docs/screenshots/evolution.jpg) | [![A/B Mix at 50/50 with Spiral Tunnel in A and Julia Bloom in B](docs/screenshots/performance.jpg)](docs/screenshots/performance.jpg) |
| In **Studio → Effects**, click **TPage VRAM Hijack**. Open **Evolution**, choose **Capture parent** and click **Try 1**. The selected tile changes to **Live 1**. | With **Spiral Tunnel** running, choose **Performance → A/B Mix → Set A**. Change the pattern below the monitor to **Julia Bloom** and click **Set B**. Drag the fader to blend the settings. The pattern changes halfway. |

| 3. Inspect a synth buffer | 4. Save a clip |
| --- | --- |
| [![Laboratory with both Julia Bloom buffers visible and the 320 × 240 selection from Buffer A in the VRAM editor](docs/screenshots/laboratory.jpg)](docs/screenshots/laboratory.jpg) | [![Capture dialog with 15 seconds of replay buffered and a five-second GIF selected](docs/screenshots/capture.jpg)](docs/screenshots/capture.jpg) |
| Open **Video Memory** and select **Buffer A**. In **Laboratory → VRAM** click **Read selection**. The preview holds the frame you read while the two buffers keep moving. | Switch back to **PS1 Screen**. Open **Capture…** below the monitor, choose a replay or GIF length and click **Save replay · WebM** or **Save animated GIF**. |

Press **Enter** in the demo terminal to stop it. The demo simulates part of the emulator bridge and does not run the PS1 game code or Lua effects.

## Workspaces

Each workspace remembers the last tab you used while the studio stays open. The monitor, capture tools and recovery buttons stay in place when you switch.

| Workspace | Tools |
| --- | --- |
| **Studio** | Shape the picture in **Effects** and **Synth**. Save looks in **Scenes**, create variations in **Evolution** and record controls in **Timeline**. |
| **Performance** | Play effect pads and eight macros in **Live**. Store and blend looks in **A/B Mix**. Map a controller in **MIDI**. |
| **Laboratory** | Scan the current game or synth in **Discover**. Inspect **RAM** and **VRAM** and manage saved targets in **Profile**. The synth keeps its own targets separate from the cabin. |

[![Performance Live with Spiral Tunnel, six synth effect pads and eight macros](docs/screenshots/performance-live.jpg)](docs/screenshots/performance-live.jpg)

Star presets in **Studio → Effects** to choose the pads on **Live**. The eight macros follow the current controls. Select a name to keep an assignment fixed. In **MIDI**, click **Connect MIDI**, select a destination, choose **Learn**, then move a CC knob or play a note. Leaving the MIDI tab cancels Learn. Existing mappings still work. Web MIDI requires a compatible browser and permission.

In **Discover**, choose **Scan game** or **Scan synth**. Move through a scene to look for changes. The RAM heatmap, texture references and possible geometry or lighting data are estimates and can change by level.

The RAM inspector highlights changes between reads. **Target RAM** selects a range for Glitch & Warp. In the VRAM editor, read a rectangle, paint or invert it, then click **Write changes**. Shift-click samples a color. **Undo write** reverses the last write. Indexed textures may look different in gameplay, and games can redraw over edits.

### Save a look and perform it

- **Scenes** save a gameplay bookmark and thumbnail with the rack, camera, sliders, FFT bands, texture target, pinned image and effect seed. **Recall** restores gameplay. Reconnect local songs or microphones when prompted. Deleting a scene leaves its bookmark intact. Keep the bookmark and any referenced RAM dumps available for recall.
- **Evolution** generates nine variations of the captured settings. Lock parameters, adjust Mutation and regenerate. The same parent and seed repeat the settings. Gameplay and frame timing can still differ. Choosing **Try** replaces the illustration with a live frame. Use **Evolve selected** to continue from that variation.
- **A/B Mix** blends two sets of controls in Performance. Choose **Set A** and **Set B** or send matching scenes to A and B without reloading gameplay. Shared faders interpolate, extra modules fade and switches change halfway through. Once both slots are filled, the same fader is available in **Live**.
- **Timeline** records controls, effect triggers and transitions across workspaces for up to ten minutes or about 18,000 events. Press **T** to start and finish. Click the **REC** or **PLAY** indicator to return to Timeline from any workspace. Name and save the take. **Y** plays or stops it, and **Loop** repeats the controls from the current gameplay position. Recall a scene first to revisit a specific location.
- **Recipes** store a reusable rack including hardware settings, live video and RAM feeds, bypass state and HUD exclusions. Use a scene when you also need the game state.

### Capture

Open **Capture** for a native-resolution PNG, silent WebM replay of the last 10, 15, 20 or 30 seconds, or a looping GIF. Replay uses up to 15 fps and a 64 MiB memory limit. Larger frames are scaled down and the available clip may be shorter. Turning replay off clears it.

For longer takes press **V** to start and stop live video. The browser chooses a supported codec and saves the recording at about 256 MiB if left running. Start a song or demo beat in Synth or Patchbay and opt in to include it. The PS1 video stream carries no game audio.

### Recovery and shortcuts

Memory edits can freeze or crash a game. Start with a checkpoint. **Undo** reverses recent rack edits, grouped presets and one-shot texture effects. **Stop All** stops the timeline, active effects, synth and external audio. A video recording that uses the stopped audio source finishes automatically. **Rewind** returns to a recent game state, and **Reset to Clean** reloads a checkpoint. Save important moments as bookmarks.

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

Run `npm test` for the automated suite. For interactive testing without a disc or BIOS, follow the [screenshot walkthrough](#screenshot-walkthrough).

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
| `emulator-process.js` | Check emulator ownership and release the studio's emulator port on restart |
| `video-stream.js` | Assemble incoming PSXF frames for WebSocket streaming |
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


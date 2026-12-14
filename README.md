# SCPH-ROT 3.1.0

Corrupt a running PlayStation game, dial in the effect and save the moment. SCPH-ROT connects a local studio to PCSX-Redux. You can bend polygons, swap textures, scramble palettes, change sound and edit the PS1's memory while you play.

**[Download for Windows](https://github.com/dilbertmarlin/scph-rot/releases/latest/download/scph-rot-windows.zip)** · [Release notes](https://github.com/dilbertmarlin/scph-rot/releases/latest) · [Screenshot walkthrough](#screenshot-walkthrough)

**Platform setup** · [Windows](#quick-start-on-windows) · [Linux (experimental)](#linux-setup) · [macOS on Apple Silicon (experimental)](#macos-setup)

[Simple mode](#simple-mode) · [Game corruption](#corrupting-games) · [Memory tools](#inspect-and-edit-memory) · [Workspaces](#workspaces) · [Capture](#capture) · [Recovery and shortcuts](#recovery-and-shortcuts) · [PS1 Video Synth](#ps1-video-synth)

[![SCPH-ROT running Tomb Raider with palette corruption, live effect pads, the A/B fader and macros](docs/screenshots/game-live.jpg)](docs/screenshots/game-live.jpg)

## Quick start on Windows

1. Install [Node.js 18 or newer](https://nodejs.org/). Extract the Windows ZIP to a writable folder. No npm packages are required.
2. Double-click **`launch.bat`**. On first run it downloads PCSX-Redux into `emulator/` and opens [the studio](http://127.0.0.1:3333). Keep the terminal open. The browser, Node host and emulator run on the same computer.
3. On the [start screen](docs/screenshots/start.jpg), choose a session.

| Start with | First thing to try |
| --- | --- |
| **Load Game / BIOS** | In the [disc library](docs/screenshots/game-launcher.jpg), set your BIOS and click **Choose Folder...** to scan for games. Click **Play** next to a disc. Once you reach a 3D area, try **Twist**. |
| **3D Test Scene** | Explore the included cabin without a disc. Click **Wave**, move **Strength**, then press **U** to undo. |
| **Video Synth** | Pick a pattern, drag on the monitor and press **B** to corrupt it. See the [synth guide](#ps1-video-synth) for frequency routing and feedback. |

Save your progress before launching another game, the cabin or the synth. They share one emulator session. Supply your own disc images and any retail BIOS you use.

<details>
<summary>Disc formats, BIOS, controls and first launch</summary>

- **Disc library.** The scanner looks up to four folders deep for `.cue`, `.chd`, `.pbp`, `.iso`, `.img`, `.mdf` and `.bin` files. Keep the tracks next to their cue sheet and select the **CUE** entry for a multi-track disc. You can also paste a folder path and choose **Rescan**.
- **BIOS.** Use **Browse BIOS...** to select your own BIOS or choose **OpenBIOS**. If the built-in scene fails to start, check for `openbios.bin` in the emulator folder, the PCSX-Redux data folder or the emulator's configured BIOS path. The first use of the native file picker compiles `scripts/Picker.cs` with the Windows .NET Framework compiler.
- **Controls.** Connect a gamepad and press a button, or enable **Settings → Keyboard Plays Game**. The arrows control the D-pad. **X / D / Z / S** map to Cross / Circle / Square / Triangle, **Q / E** to L1 / R1, **A / W** to L2 / R2 and **Enter / Backspace** to Start / Select.
- **Manual install.** With `emulator/pcsx-redux.exe` already installed, run `npm start` and open [the studio](http://127.0.0.1:3333). If the port is occupied by an application the launcher cannot identify as its own, save your work and close that application before retrying.

</details>

## Simple mode

SCPH-ROT opens in **Simple** on first use. Try **3D Test Scene** for the quickest start. Once the cabin appears, choose a picture under **Quick effects**. Try **Wave** at 55%, then **Melt**. Each click replaces the previous quick effect. **Surprise me** (**B**) picks another one.

[![Simple mode with Wave bending the cabin at 55% strength, six effect previews and Undo below](docs/screenshots/simple.jpg)](docs/screenshots/simple.jpg)

- **Undo** steps back one change. **Clear** removes the quick effect. Both let you keep playing. If you added other effects in Advanced, those can still be running.
- **Advanced** below the monitor opens Studio, Performance and Laboratory. Use it to stack effects, edit memory or save a scene. Return to **Simple** without restarting the PS1. Your browser remembers your choice.
- In a game, try a 3D room. Menus, movies and flat backgrounds may barely change. **Save Checkpoint** gives you a place to return with **Reset to Clean**.

## Linux setup

Linux support is experimental. The launcher and path handling have automated checks. A full desktop run still needs verification on Linux.

1. Extract the source archive or clone the project. Install Node.js 18 or newer and a Linux build of PCSX-Redux with Lua and the web server enabled. The two included `.exe` files under `homebrew/` are PS1 programs. Leave them in place.
2. Put the executable at `emulator/pcsx-redux` or `emulator/pcsx-redux.AppImage`, or install `pcsx-redux` on your PATH. Make sure the executable has execute permission. For a different location, run `PCSX_REDUX="/absolute/path/to/pcsx-redux" sh launch.sh`.
3. Run `sh launch.sh` from the project. If the browser does not open, visit [the studio](http://127.0.0.1:3333). Choose your BIOS and game paths manually or use the optional Zenity or KDialog picker.

PCSX-Redux uses `$XDG_CONFIG_HOME/pcsx-redux` (normally `~/.config/pcsx-redux`). To change it, set `PCSX_REDUX_STATES` before launching. The studio keeps data next to the code when writable and uses `$XDG_DATA_HOME/scph-rot` (normally `~/.local/share/scph-rot`) for a read-only installation. Back up both data folders.

## macOS setup

Support for **Apple Silicon** is experimental. The built-in 3D Test Scene and Video Synth have been tested on an M4. Switch to the emulator manually if it opens in the background.

1. Clone or extract the source into a writable folder. Install Node.js 18 or newer and an Apple Silicon build of PCSX-Redux with Lua and the web server enabled. Keep the two PS1 programs under `homebrew/` in place.
2. Put `PCSX-Redux.app` in the project's `emulator/` folder, `~/Applications/` or `/Applications/`. The studio checks those locations in order, then tries `emulator/pcsx-redux` and `pcsx-redux` on PATH.
3. In Terminal, run `sh launch.sh` from the project folder. For a custom location, point the override at the executable inside the app, for example `PCSX_REDUX="/Volumes/My Apps/PCSX-Redux.app/Contents/MacOS/PCSX-Redux" sh launch.sh`.
4. Keep Terminal open and visit [the studio](http://127.0.0.1:3333) if the browser doesn't open. Choose **3D Test Scene** to try the built-in cabin without a disc. If OpenBIOS is missing, put `openbios.bin` in `emulator/`. For your own games, use **Load Game / BIOS → Choose Folder...** and **Browse BIOS...**. If the native dialogs fail, paste the paths and choose **Rescan** for the games folder.

Redux stores settings and save states in `~/Library/Application Support/pcsx-redux/`. Set `PCSX_REDUX_STATES` to a writable absolute directory before launching to change that location. Back up that directory and the studio data in the project folder, including `config.json` and the `savestates/` catalog and previews.

## Screenshot walkthrough

Choose **Advanced** below the monitor to follow one session from a clean checkpoint to a recorded performance. The screenshots show *Tomb Raider* at Croft Manor running in PCSX-Redux. You can follow along with another disc in a textured 3D room. The game-specific sliders and memory map will vary. Click any image for the full view.

### 1. Save a checkpoint and try your first effect

After **Play**, get past the menus and stand somewhere with distinct surfaces. Click **Save Checkpoint** below the monitor. Look for **Checkpoint on disk** in the status bar. For a spot you want to keep across sessions, use **Save States → My Save States → Save Current Spot** as well.

| Before · clean checkpoint | After · TPage VRAM Hijack |
| --- | --- |
| [![Clean wood panels, rug and twin windows at Croft Manor with the Tomb Raider controls visible](docs/screenshots/game-checkpoint.jpg)](docs/screenshots/game-checkpoint.jpg) | [![The same room with fragments of other textures across the windows, rug and ceiling](docs/screenshots/game-hijack.jpg)](docs/screenshots/game-hijack.jpg) |

In **Studio → Effects → Instant Effects**, click **TPage VRAM Hijack**. Watch the window frames and rug. The game still draws the same polygons, but some now sample different pages of video memory. Press **U** to compare with the original, then reapply the preset if you undid it.

### 2. Build a two-effect stack

Leave **Stack** checked and click **UV Barcode Tear**. The second effect stretches the borrowed textures into bands. Open **Circuit Lab** in the same Effects panel and scroll to **Active Signal Rack**. Click **ON** beside one effect to bypass it, then **BYP** to bring it back. Adjust **Strength** and **Speed** independently.

| Save the effect chain | Save the playable moment |
| --- | --- |
| [![TPage VRAM Hijack and UV Barcode Tear in the rack above the saved Torn wallpaper recipe](docs/screenshots/game-rack.jpg)](docs/screenshots/game-rack.jpg) | [![Scenes library showing the Croft Manor bookmark and its Recall and A and B buttons](docs/screenshots/game-scene.jpg)](docs/screenshots/game-scene.jpg) |
| Under **Glitch Recipes**, name the chain and click **Save**. Later, **Stack** adds it to the rack and **Replace** loads it on its own. | In **Studio → Scenes**, enter a name and click **Save scene**. **Recall** loads the game bookmark and the controls together. |

### 3. Find a variation and mix it live

| Audition nine variations | Blend the original and the variation |
| --- | --- |
| [![Evolution showing Live 1 on the running game alongside eight more variations](docs/screenshots/evolution.jpg)](docs/screenshots/evolution.jpg) | [![A saved Croft Manor scene and a live variation mixed at 50/50 while Timeline records](docs/screenshots/game-mix.jpg)](docs/screenshots/game-mix.jpg) |
| Go to **Studio → Evolution → Capture parent**. Wait for nine PS1 frames to render. Select **Try 1** to apply its settings. **Restore parent** goes back to the original settings. | With the variation active, choose **Performance → A/B Mix → Set B**. In **Studio → Scenes**, click **→ A** on the scene from step 2. Return to **A/B Mix**, click **Play A** and drag toward B. |

Sending a scene to a slot copies its controls without jumping back to its saved position. The fader interpolates shared settings. Switches change halfway through. For a more predictable variation, use **Lock parameters** before **Generate 9**.

### 4. Perform, record and recover

Press **T** to start recording controls. Move the fader, switch to **Performance → Live** and hit **CLUT Memory Rot** to change which palettes the game reads. Press **T** again to finish. The **REC** indicator opens Timeline from any workspace.

| Keep an editable performance | Export a clip |
| --- | --- |
| [![Timeline showing an eight-second take with seven events and the saved take below it](docs/screenshots/game-timeline.jpg)](docs/screenshots/game-timeline.jpg) | [![Capture dialog with a 15-second game replay buffered and a five-second GIF selected](docs/screenshots/capture.jpg)](docs/screenshots/capture.jpg) |
| Open **Studio → Timeline**, name the take and click **Save take**. Press **Y** to play or stop it. **Loop** repeats the control moves from the current game position. | Click **Capture...** below the monitor. Check the buffered time, choose a length and click **Save replay · WebM** or **Save animated GIF**. |

Press **L** to save a replay immediately while the moment is still in the buffer. When you're done, **Reset to Clean** returns to your checkpoint. For a single unwanted edit, try **Undo** first. **Stop All** clears the rack's undo history.

## Corrupting games

Start with the part of the game you want to change. The **Apply to** row, the **Memory Target** buttons and the rack address different parts of the PS1.

| What you want to change | Where to start | What the control affects |
| --- | --- | --- |
| Which textures a surface shows | **Instant Effects → TPage VRAM Hijack** | Redirects texture lookups while the GPU draws. Each preset has its own targets. |
| Colors on indexed surfaces | **Instant Effects → CLUT Memory Rot** | Changes which color lookup table (CLUT) a polygon reads. Direct-color textures may look unchanged. |
| How a texture wraps around a model | **Instant Effects → UV Barcode Tear** | Stretches or repeats strips by changing texture coordinates. |
| Pixels in one texture or screen region | **Apply to → Glitch & Warp → Live Texture & Video FX** | Writes to the selected rectangle in video memory (VRAM). **Images** and **RAM Art** also use this selection. |
| Geometry or game data | **Glitch & Warp → Memory Target** | Changes the selected structure or range in main memory (RAM). Save a checkpoint first. |
| Sound and motion | **Circuit Lab → SPU Audio** or **Patchbay** | Changes the PS1 sound processor (SPU) or uses a signal to drive an effect. |

**Nothing changed?** Resume playback, move into a 3D area and try a different surface. Loading screens, movies and menus can use different drawing paths. For texture edits, click **Auto-Find** after entering a new area. Turn **Stack** off to audition a preset on its own. Turn it back on to combine effects.

### Pick a surface on screen

[![A small wall section selected on the cabin, with the matching PS1 texture and the result of Bit rotate](docs/screenshots/pick-surface.jpg)](docs/screenshots/pick-surface.jpg)

1. Save a checkpoint in a textured scene. In **Studio → Effects → Surfaces**, click **Pick**, then click the PS1 screen. Pause for a moving target. The studio maps textured polygons in RAM to likely texture coordinates. Choose another thumbnail if several polygons overlap.
2. Try **Bit rotate** at a low amount, then **Corrupt**. For one-click edits, enable **Corrupt immediately on pick**. **Brush** paints along the pointer's path with the selected radius. **Unpin** lets you switch textures. The same patch can appear on several objects.
3. Use **Bend live** to distort geometry that uses this area. **Stop bend** ends the live effect. Use **Undo** for texture writes. **To synth** saves a decoded copy to the local texture bank.
4. **Textures** lists the pages and palettes found in the current polygon lists. Indexed textures use a color lookup table (CLUT). **Cycle palette** changes every surface sharing that palette. **Target VRAM** selects the source words for inspection.

Pre-rendered movies, sprites and games that reuse packet memory can leave few matches. Try another frame, or choose **Textures → Decode a Video Memory selection**. Drag over the raw data in Video Memory, choose 4, 8 or 15 bits per pixel and enter the CLUT origin for indexed textures. Check the decoded preview before writing.

### Game profiles and 3D controls

Check the badge beside **Instant Effects**. The studio reads the disc boot serial when available and falls back to serial detection in emulated RAM. A filename alone cannot activate special controls. A recognized game adds controls below the monitor and named memory targets. Other titles use **Hardware GPU Auto-Detect**. Start with the generic GPU presets, then scan for targets in [Laboratory](#inspect-and-edit-memory). Different regions and revisions can store data in different places.

| Profile | Try this in gameplay | Return the sliders to normal |
| --- | --- | --- |
| Tomb Raider · `SLUS_001.52` | Stand near a doorway. Raise **Cave Wall Melt** a little and toggle **Light Pulse**. Compare the walls with **Lara Body Warp** on the character. | **Reset TR1** |
| Dead or Alive · `SLUS_006.06` | In a fight, raise **Fighter 1 Warp** while leaving **Fighter 2 Warp** at zero. Toggle **Arena Wave** to move the stage. | **Reset DOA** |
| Germs · `SLPS_021.07` | On a street, try **TPage / VRAM Bleed** and **CLUT Palette Rot** separately. Change **Camera FOV** to stretch the view. | **Reset Germs** |

**Jump to another area.** With a matching disc running, **Save States → Chapter Warp → Warp Here** offers 16 Tomb Raider destinations and 12 Germs chapters. Save a named spot first. Loading a bookmark or jumping to another chapter updates the clean checkpoint. Use **Export Pack** and **Import Pack** to move bookmarks between installations that have the matching disc.

**Matching a bookmark.** New disc bookmarks include a SHA-256 fingerprint of the image. For a CUE this covers the layout and all referenced tracks. Repacking an image, changing formats or changing revisions can prevent a match. Load your matching copy before importing a pack or retrying a moved bookmark. The studio never guesses from a similar title. Old bookmarks without fingerprints can check only the serial or, for an unidentified local disc, its original path. A serial alone cannot distinguish every revision.

### Tear just the walls

1. Click **Save Checkpoint**. Switch the monitor to **Video Memory**. Choose **Cave & Wall Textures** in Tomb Raider, **Active Textures** where available, or drag a rectangle over a texture page. The status bar shows the target.
2. Return to **PS1 Screen**. Open **Studio → Effects → Glitch & Warp** and scroll to **Live Texture & Video FX**. Choose **VHS Tear**, set **Intensity** to **25%**, leave **Live** off and click **Apply Effect Once**.
3. Look at the window frames and wall panels. At Croft Manor the vertical window detail smears into strips. Press **U** to restore the previous pixels. If a game redraws the texture immediately, try **Live** briefly. Switch it off before changing targets.

| One-shot texture edit | A sound-driven effect |
| --- | --- |
| [![Glitch and Warp with VHS Tear selected, Intensity at 25 percent and Live unchecked](docs/screenshots/game-vhs.jpg)](docs/screenshots/game-vhs.jpg) | [![Patchbay with Music Bass driving GPU Polygon Shatter through a cable at 40 percent gain](docs/screenshots/game-patchbay.jpg)](docs/screenshots/game-patchbay.jpg) |

### Make the room move to the bass

1. In **Studio → Effects → Circuit Lab → Patchbay**, choose **Demo Beat** or **Load Song...**. Watch the three frequency meters. If you prefer in-game effects as the source, skip the song and select **PS1 SPU Audio (In-Game SFX)** in the next step.
2. Set **Live Signal Source** to **Music Bass (20–180 Hz)** and **Hardware Destination** to **GPU: Polygon Shatter**. Start with **Signal Gain** at **40%**. Click **+ Plug Patch Cable**.
3. Watch for breaks in the room geometry on each kick. Select **Bass** and adjust **Center Freq**, **Width** and **Threshold** until the meter responds to the part of the song you want. Change the connected cable's **Gain** in **Active Signal Rack**.
4. Click **ON** to compare the picture with the cable bypassed. Click **×** to remove that cable or **Unplug All** to clear the rack. The audio player's **Stop** button ends the external source.

### More experiments

| Tool in Studio → Effects | Try it |
| --- | --- |
| **Circuit Lab → GPU** | Select **H-Sync Wave** once, set **Bend Strength** to 25%, **Motion Speed** to 35 and **Poly Reach** to 100%. Click **+ Stack GPU Bend**. Adjust the new row in the rack. Double-clicking an effect pad adds it immediately. |
| **Circuit Lab → Radar** | Click **Scan Radar** while moving. Pick **3D Vertex Clusters**, choose **Sine Breathe**, start with low depth and click **+ Stack Living Wave**. The scan is an estimate. Save a checkpoint before trying a wave. |
| **Circuit Lab → SPU Audio** | While sound effects are playing, choose **24-Voice Pitch**. Start with a low **SPU Depth** and click **+ Stack SPU Audio Bend**. Listen in the emulator. Game audio is absent from the browser recording. |
| **Circuit Lab → Organs & VRAM** | Name a sample and click **Harvest**. With a checkpoint saved, try **Tex** for textures, **Pal** for palettes or **Both**. Use **Restore** to bring back the original material. |
| **Images** | Select a small texture region first. Drop in an image or click **Glitch Bars**. This can apply the image immediately. Try **Tile** and **PS1 Retro Crunch**. **Stamp Once & Let PS1 Smear It** releases the live pin and writes a single copy. |
| **RAM Art** | Select a video region, choose **Live Running PS1 Memory** and click **Paint Once**. Move **Scrub Through Memory** to change the source or enable **Stream** to keep painting. **Mix Dump Into Live Game** writes to game RAM and can disrupt gameplay. |

## Inspect and edit memory

**Find RAM by movement.** In **Laboratory → Discover**, expand **Find RAM by movement**. With the game running, stand still and click **1. Sample idle**. Click **2. Sample action** and turn or walk when prompted. Repeat the action pass to keep only addresses that changed on every pass and stayed quiet at idle. The **Activity** list ranks candidate ranges. **Inspect** or **Save** a result before using it as a RAM target. Animation and timers can still cause false matches.

[![Video Memory showing the screen buffers, color palettes and texture pages alongside the Tomb Raider RAM activity scan](docs/screenshots/game-discover.jpg)](docs/screenshots/game-discover.jpg)

Open **Laboratory → Discover → Scan game** during movement. Each block in the heatmap covers 4 KiB of main memory. Brighter blocks changed more during the scan. Use **Textures**, **Geometry**, **Lighting** and **Activity** to narrow the results. A busy block might hold a timer, animation or drawing commands. Scan results are clues, and the same address can serve a different purpose after a level change.

| Inspect a video region | Inspect a range of RAM |
| --- | --- |
| [![VRAM editor with a 256 by 256 selection starting at 448, 0, brush controls, Invert and Undo write](docs/screenshots/game-vram.jpg)](docs/screenshots/game-vram.jpg) | **1.** Click a heatmap block or **Inspect** a RAM result. In **RAM**, turn on **Live · 2 Hz**. Move, then stand still. Amber bytes changed between reads.<br><br>**2.** Click **Use readout** to match the range to the displayed bytes. Narrow the start and end if needed. Name the range and choose **Save target** to keep it in **Profile**.<br><br>**3.** To experiment, save a checkpoint and turn **Auto-Loop** off. Click **Target RAM**, then return to **Studio → Effects → Glitch & Warp**. Choose **Bend Shapes**, lower **Glitch Strength** to **Subtle**, and click **Corrupt Shapes** once. |
| In **Video Memory**, drag a small rectangle and choose **Laboratory → VRAM → Read selection**. Paint, Shift-click to sample a color, or try **Invert**. Edits stay in the preview until **Write changes**. **Undo write** reverses that write. | **Target RAM** only selects the range. Applying an effect to arbitrary RAM can freeze the game or change its state. Keep a named save and avoid saving in-game while experimenting. |

The VRAM preview interprets raw words as 15-bit color. Indexed textures often look like noise because the GPU uses a separate palette to draw them. **Target VRAM** passes the region to Studio. Stop any live texture loop or image pin before switching regions. **Profile** keeps saved game targets separate from synth targets.

## Workspaces

Select **Advanced** below the monitor to see all three workspaces. Each workspace remembers the last tab you used while the studio stays open. The monitor, capture tools and recovery buttons stay in place when you switch.

| Workspace | Tools |
| --- | --- |
| **Studio** | Shape the picture in **Effects** and **Synth**. Save looks in **Scenes**, create variations in **Evolution** and record controls in **Timeline**. |
| **Performance** | Play effect pads and eight macros in **Live**. Store and blend looks in **A/B Mix**. Map a controller in **MIDI**. |
| **Laboratory** | Scan the current game or synth in **Discover**. Inspect **RAM** and **VRAM** and manage saved targets in **Profile**. The synth keeps its own targets separate from the cabin. |

On a narrow window the workspaces move below the monitor. Scroll down to reach the tools. On a wide window, drag the divider to resize the monitor or double-click it to reset.

**Live.** Star presets in **Studio → Effects** to choose your pads. The same mix fader appears in **Performance → Live** once both A/B slots are filled.

**MIDI.** Go to **Performance → MIDI → Connect MIDI**, choose a macro, pad or the A/B fader, click **Learn**, then move a CC knob or play a note. Leaving the tab cancels Learn. Existing mappings keep working. Web MIDI requires a compatible browser and permission. In **Live**, choose a control by name to keep a macro fixed, or let it follow the active controls.

### Restore a recent edit or audition variations

**Studio → Scenes → Corruption history** keeps up to 12 temporary PS1 snapshots with thumbnails. Use **Keep frame** or leave **Auto-capture after edits** on. Restoring a frame replaces the current undo stack. Save a scene before switching programs or reloading the browser if you want to keep it.

[![Nine frame captures rendered by the PS1 in Evolution, with the original two-layer synth restored](docs/screenshots/evolution-live.jpg)](docs/screenshots/evolution-live.jpg)

In **Studio → Evolution**, choose **Capture parent** with the PS1 running. Evolution briefly takes over the emulator, restores the same starting state between variations, then returns to it. Keep the RAM loop and image pin off while rendering. Click a preview to apply its settings. **Lock parameters** preserves selected controls when you choose **Generate 9**.

### What should I save?

| I want to keep… | Use | What comes back |
| --- | --- | --- |
| A quick way out of a bad edit | **Save Checkpoint** | The current recovery point for **Reset to Clean**. |
| A spot in the game | **Save States → Save Current Spot** | A named PS1 bookmark with a thumbnail. |
| A combination of effects | **Circuit Lab → Glitch Recipes** | Rack modules, hardware settings, live feeds, bypass state and HUD exclusions. |
| The game and the look together | **Studio → Scenes** | A bookmark, rack, camera, sliders, frequency bands, target, pinned image and seed. Keep referenced RAM dumps. Reconnect songs and microphones after recall. Deleting a scene leaves its bookmark intact. |
| A sequence of edits | **Studio → Timeline** | Up to ten minutes or about 18,000 events. Recall a scene first if you need the same starting position. |
| The actual pixels | **Capture** | A screenshot, replay, GIF or video file. |

## Capture

[![Capture configured for 30 fps instant replay with the built-in demo beat and an exported WebM with Opus audio](docs/screenshots/replay-sound.jpg)](docs/screenshots/replay-sound.jpg)

Open **Capture...** to save a PNG, a looping GIF or a WebM of the last 10, 15, 20 or 30 seconds. Choose a replay rate of up to 15, 30 or 60 fps before the action. Changing the rate or turning replay off clears the buffer. The 64 MiB video budget can shorten clips or reduce resolution. The actual rate depends on the game, emulator and browser.

**WebM sound** starts silent. Start a song or **Demo Beat** and choose **Song / demo beat** before the moment you want to save. For emulator sound, try **Share system audio…** where supported and enable audio in the browser's sharing dialog. Shared sound can include other apps. The studio discards the shared picture. Select **Silent** to end sharing and clear buffered sound. Audio requires WebCodecs and AudioWorklet support. GIFs are silent.

For longer takes press **V** to start and stop live video. The browser chooses a supported codec and saves the recording at about 256 MiB if left running. Start a song or demo beat in Synth or Patchbay and opt in to include it. The PS1 video stream carries no game audio.

## Recovery and shortcuts

| What happened | First thing to try |
| --- | --- |
| The last effect went too far | **Undo (U)** reverses a rack edit, grouped preset or one-shot texture effect. In the VRAM editor use **Undo write** for the last direct write. |
| A loop is still corrupting the game | **Stop All (K)** ends active effects, timeline playback and external audio. It clears rack undo history and can leave previously written bytes in memory. Video Synth keeps drawing the current pattern. A recording using the stopped audio source finishes automatically. |
| The game just went wrong | **Rewind 3s** tries a recent game state. Use **Reset to Clean (R)** for the checkpoint or load a named save for a specific location. |
| The emulator froze or crashed | Give Auto-Rescue time to respond if enabled. If recovery fails, reopen the game and load a known good bookmark. Keep normal game saves backed up. |

Change these defaults in **Settings**. Keyboard Play keeps **Z** for the PS1 Square button.

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| U | Undo | R | Reset to Clean |
| B | Surprise me in Simple, corrupt shapes or synth in Advanced | F | Expand preview |
| P | Save PNG | L | Save replay |
| V | Start or stop video | K | Stop All |
| T | Start or finish a take in Advanced | Y | Play or stop a take in Advanced |

In Simple, **T** and **Y** open the Timeline so you can see the controls before recording or playing a take.

## Practice without a disc

Choose **3D Test Scene**. Drag the monitor to look around. Choose **Advanced → Studio → Effects** and turn **Stack** off to test the cabin presets separately. **Mirror House Feedback** paints the live view on the house, **RAM Mountain Texture** uses game memory for the mountain and **Twist 3D Mesh** changes geometry. Click **Reset to Clean** to restore the cabin.

| Clean cabin used for preset previews | Corrupted cabin on the title screen |
| :---: | :---: |
| ![Dusk scene with a lit cabin, pine trees and mountains](public/alpine-dusk.png) | ![The same cabin with displaced geometry, shifted colors and torn textures](public/alpine-rot.png) |

## PS1 Video Synth

Choose **Video Synth** on the title screen, then **Demo Beat** for a 128 BPM pulse. If another program is running, save your progress and choose **Load Game / BIOS → Video Synth**. Confirm to replace the current PS1 session. In **Simple**, select **Julia Bloom** under **Visual pattern**, then try **Afterglow**. Drag on the monitor to change the shape and color.

[![Julia Bloom in Simple mode with Afterglow, pattern selector and audio controls](docs/screenshots/simple-synth.jpg)](docs/screenshots/simple-synth.jpg)

The six synth effects adjust the same faders you see in **Advanced → Studio → Effects**. Choosing a tile replaces the manual fader mix. **Clear** zeros those faders and leaves audio routing in place. **Undo** brings the mix back.

Choose **Advanced → Studio → Synth**, then **Originals** or **Fractals & video** to browse eleven patterns.

[![Crystal Grove with the six synth patterns and live Demo Beat levels](docs/screenshots/synth.jpg)](docs/screenshots/synth.jpg)

Video Synth boots its own PS1 program, `homebrew/synth.exe`. It draws the geometry, shading, feedback and corruption on the emulated PS1 GPU at 320 × 240. It has its own profile, bookmarks and recovery saves. The cabin executable and textures stay unloaded.

| Julia Bloom | Crystal Grove | Hypercube |
| :---: | :---: | :---: |
| ![Nested contours of a moving Julia set](public/synth-3.png) | ![Recursively branching crystal prisms](public/synth-5.png) | ![Rotating projections of nested tesseracts](public/synth-6.png) |
| **Spiral Tunnel** | **Kaleidoscope** | **Ribbon Orbit** |
| ![Violet spiral of illuminated rings](public/synth-1.png) | ![Green and blue crystal petals](public/synth-2.png) | ![Intertwined ribbons with rainbow trails](public/synth-4.png) |

Drag horizontally on the PS1 screen to change hue and vertically to change warp. Use the pattern selector under the monitor to switch looks while keeping the current effects and routes. All eleven patterns animate in silence.

| Mandelbulb | Polyhedral Nest | Strange Attractor | Impossible Loop | Video Prism |
| --- | --- | --- | --- | --- |
| ![Mandelbulb](public/synth-7.png) | ![Recursive polyhedra](public/synth-8.png) | ![Lorenz attractor](public/synth-9.png) | ![Impossible triangle](public/synth-10.png) | ![Moving material sheet](public/synth-11.png) |

### Combine generators and feed the picture back

[![Mandelbulb and Polyhedral Nest combined using the PS1 additive blend](docs/screenshots/synth-layers.jpg)](docs/screenshots/synth-layers.jpg)

1. In **Studio → Synth**, choose **Mandelbulb**, then open **Layer B**. Set **Source B** to **Polyhedral Nest** and **Blend** to **Add**. Use **B level**, **B hue**, **B speed** and **B warp** to shape the second generator. Try **Average**, **Subtract** and **Glow**. Two dense generators can draw fewer distinct frames than the monitor refresh rate.
2. Raise **Trails**. Open **Recursive feedback** and try **Zoom** at 55 with **Rotation** at 48. Both controls are neutral at 50. Use **Decay**, **Color shift** and **Displace** to shape the echoes.
3. In **Effects → Modulation matrix**, try **LFO drift** without music. **Oscillators & envelope** sets the rates of the sine/square and triangle/random sources and the beat envelope's attack and release.

### Feed a texture or live video into the PS1

In **Texture & video**, pick a saved game texture, open a local image or video with **File…**, or choose **Camera** or **Screen** and approve the browser prompt. Input frames go to a 256 × 192 PS1 texture at up to 15 fps. **Video Prism** samples it directly. For other patterns, raise **Texture mix**. The emulated GPU renders the result.

**Freeze** releases a live source and holds its last frame. **Save frame** keeps a still in this browser's texture bank. **Clear input** erases the current input page. A PS1 snapshot can contain the displayed frame, including private screen content. Check what is visible before exporting a save. Restoring a snapshot never grants camera or sharing access.

### Corrupt the synth

Press **B** or choose **Corrupt Synth** to try a random combination. Open **Effects** to tear vertices, drop drawing packets, scramble colors, shift scanlines, splice geometry or split the previous frame into colored echoes. Choose **Stack** to layer presets. Stars pin your favorites to **Performance**.

| Hypercube with Bad sync | Julia Bloom driven by five audio routes |
| :---: | :---: |
| [![Synth effects and GPU controls](docs/screenshots/synth-effects.jpg)](docs/screenshots/synth-effects.jpg) | [![Audio routes with signed depths and frequency meters](docs/screenshots/synth-routing.jpg)](docs/screenshots/synth-routing.jpg) |

1. Click **Map Audio...** and choose **Demo Beat**, **Load Song...** or **Mic**. You can also drop a song onto the audio panel.
2. Choose **Beat damage** to send bass to vertex tear, mids to RGB echo, highs to color rot and beats to scan slip. **Motion** replaces the routes with a set of picture controls.
3. Use **+ Add route** to create up to eight connections. Choose from nine sources and 21 destinations across motion, corruption, layer B, feedback and texture mix. Multiple bands can drive one control. Negative depth pulls a control down as the band gets louder.
4. Adjust center frequency, width and threshold for each band below the spectrum. Set **Synth → Auto response** to zero to isolate your custom routes.

**Undo** reverses the last edit. **Reset sliders** zeros the six glitch controls. **Clear FX** also removes routes to those controls, keeping motion routes and the current pattern. **Stop All** stops the audio and clears all effects and routes while the current pattern keeps running. **Reset to Clean** restores the checkpoint if available and clears corruption and routes. To switch programs, save your work and choose **Load Game / BIOS → 3D Test Scene** or open a disc.

Save a **Scene** to keep the pattern, controls and routing. Press **T** to record and finish a control sequence. For video with sound, start a song or demo beat, select **Capture → Include Circuit Lab song or demo beat**, then press **V** to start and stop recording. Microphone input drives the visuals but is excluded from recordings.

### Inspect synth video memory

| Synth buffers | Full VRAM |
| --- | --- |
| [![Ribbon Orbit in the two PS1 frame buffers alongside the synth corruption controls](docs/screenshots/synth-memory.jpg)](docs/screenshots/synth-memory.jpg) | [![The same two pages in physical memory with the remaining VRAM empty](docs/screenshots/synth-full-vram.jpg)](docs/screenshots/synth-full-vram.jpg) |

Choose **Video Memory → Synth buffers** to see both 320 × 240 pages side by side. The PS1 draws into one page while displaying the other, then swaps them. Click a buffer or drag a rectangle to select it for **Laboratory → VRAM**. The coordinates refer to physical memory in both layouts. **Full VRAM** shows all 1024 × 512 words. The two display buffers begin at (0, 0) and (0, 240). **INPUT** begins at (320, 0) and **LAYER B** at (320, 256) when in use.

### Perform with the synth

| Play the six corruption pads | Mix two patterns |
| --- | --- |
| [![Spiral Tunnel with Live macros and effect pads](docs/screenshots/performance-live.jpg)](docs/screenshots/performance-live.jpg) | [![Spiral Tunnel and Julia Bloom in A/B Mix at 50/50](docs/screenshots/performance.jpg)](docs/screenshots/performance.jpg) |
| In **Performance → Live**, try **Afterglow** and use the faders to change speed, warp and trails. | Start **Spiral Tunnel** and choose **Performance → A/B Mix → Set A**. Switch to **Julia Bloom** below the monitor and click **Set B**. The pattern changes halfway across the fader. |

[Inspect Julia Bloom in Laboratory](docs/screenshots/laboratory.jpg) by choosing **Buffer A → Laboratory → VRAM → Read selection**. The preview holds the frame you read while the live buffers keep moving.

## Updating and backing up

1. Save your work, close PCSX-Redux and stop the old host with **Ctrl+C** in its terminal. Closing the browser leaves the host running.
2. Keep your old installation as a backup. Extract the new ZIP into a fresh, writable folder. To bring over local data, copy the folders and files below if present. Leave the new program files in place.
3. Run **`launch.bat`** from the new folder. The launcher checks the host version. Older save states can restore the combined cabin and synth program. Its synth controls are read-only. Choose **Restart Video Synth…** to start the standalone program.

Earlier versions of the standalone synth can also appear read-only when loaded from a bookmark. Start the new Video Synth to use layers, feedback and the new generators. Older synth-only timelines can play in Video Synth. Takes that switch between programs, edit the cabin’s memory, or use the retired Wave Terrain pattern stop with a warning before playback. To view an older combined scene, open its bookmark in **Save States**.

| Location | Data |
| --- | --- |
| `savestates/` and `%APPDATA%\pcsx-redux` | SCPH-ROT's bookmark catalog and thumbnails live in the project. PCSX-Redux stores the corresponding states and memory cards in its own data folder. Back up both. |
| `studio-data/`, `dumps/`, `organs/` | Scenes, timelines, RAM dumps and harvested samples. |
| `config.json`, `recipes.json`, `user-profiles.json` | Launcher preferences, rack recipes and custom targets. |
| Browser storage | The texture bank, favorites, shortcuts, macros and MIDI mappings stay with the browser profile and local address. |

## Features

- **PS1 graphics.** Stream the live display over WebSocket at up to 60 FPS and inspect all 1024 × 512 VRAM words. The GPU tools intercept drawing commands for texture pages, palettes, texture coordinates, vertex positions, draw order and blending.
- **Memory and audio.** Edit selected regions, route oscillators and frequency bands, or bend the 24 voices of the PS1 sound processor. Use the [game examples](#corrupting-games) to try these tools individually.
- **Built-in PS1 software.** PCSX-Redux runs the cabin in `homebrew/scene3d.exe` and Video Synth in `homebrew/synth.exe`. The host uses Node.js built-ins and the browser uses plain HTML, CSS and JavaScript.

## Architecture

```text
Browser Studio UI (http://127.0.0.1:3333)
        │  HTTP REST + 60 FPS WebSocket Video Stream
        ▼
Node.js Host Server (server.js)
        ├── TCP :3334  ◀──▶  PCSX-Redux Lua Bridge (lua/glitch_bridge.lua)
        └── HTTP :8080 ◀──▶  PCSX-Redux WebServer API
```

## Local data and testing

See [Updating and backing up](#updating-and-backing-up) for saved data. Run `npm test` for the automated suite. For an isolated UI session without a BIOS or disc, run `node test-support/demo.js 17333`, open [the demo](http://127.0.0.1:17333) and press **Enter** in the terminal when finished. The demo simulates the emulator bridge with a synthetic video feed. The gameplay screenshots above come from PCSX-Redux.

## Rebuilding the PS1 programs (optional)

Both PS1 executables are included. To rebuild them, place **PSn00bSDK 0.24 (win32)** at `toolchain/PSn00bSDK-0.24-win32/` and run `.\homebrew\build.ps1`. Use `-Target synth` or `-Target scene3d` to build either program independently.

## Project Layout

| Path | Description |
| --- | --- |
| `server.js` | Local Node.js server, REST API and PCSX-Redux launcher |
| `emulator-process.js` | Check emulator ownership and release the studio's emulator port on restart |
| `video-stream.js` | Assemble incoming PSXF frames for WebSocket streaming |
| `rack.js` | Rack validation, ordered edits, undo and JSON storage |
| `analyze.js` | Memory analysis worker, custom targets and VRAM edits |
| `studio-store.js` | Scene and timeline libraries |
| `profiles.js` | Hardware-verified PS1 game profiles, exact VRAM zones & stackable presets |
| `lua/glitch_bridge.lua` | 60 FPS PCSX-Redux Lua engine (GPU OT hooks, RAM/VRAM/SPU bending, 3D engines, undo/rewind) |
| `public/` | Studio, Performance, Laboratory, automation and capture UI plus the replay worker |
| `homebrew/` | Native PS1 programs for the cabin (`src/main.c`) and Video Synth (`src/synth.c`), shared GPU setup, build script and prebuilt executables |
| `launch.bat` | One-click Windows launcher (auto-installs PCSX-Redux on first run & opens the studio) |
| `launch.sh`, `platform.js` | Linux and macOS launcher, cross-platform paths and desktop integration |
| `disc-identity.js`, `surfaces.js` | Disc recognition, save matching, polygon picking and texture decoding |
| `scripts/setup-emulator.ps1` | Fetches the latest official PCSX-Redux Win64 build into `emulator/` |
| `scripts/Picker.cs` | Native Win32 folder & BIOS file picker source |

---

## License

Released under the [MIT License](LICENSE).


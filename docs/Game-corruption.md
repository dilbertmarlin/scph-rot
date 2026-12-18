# Corrupting games

Start with the part of the game you want to change. The **Apply to** row, the **Memory Target** buttons and the rack address different parts of the PS1.

| What you want to change | Where to start | What the control affects |
| --- | --- | --- |
| Which textures a surface shows | **Instant Effects → TPage VRAM Hijack** | Redirects texture lookups while the GPU draws. Each preset has its own targets. |
| Colors on indexed surfaces | **Instant Effects → CLUT Memory Rot** | Changes which color lookup table (CLUT) a polygon reads. Direct-color textures may look unchanged. |
| How a texture wraps around a model | **Instant Effects → UV Barcode Tear** | Stretches or repeats strips by changing texture coordinates. |
| Streaks that move with a surface | **Surfaces → Pixel Sort** | Rearranges the original pixels in the texture the game draws. |
| Pixels in one texture or screen region | **Apply to → Glitch & Warp → Live Texture & Video FX** | Writes to the selected rectangle in video memory (VRAM). **Images** and **RAM Art** also use this selection. |
| Geometry or game data | **Glitch & Warp → Memory Target** | Changes the selected structure or range in main memory (RAM). Save a checkpoint first. |
| Sound and motion | **Circuit Lab → SPU Audio** or **Patchbay** | Changes the PS1 sound processor (SPU) or uses a signal to drive an effect. |

**Nothing changed?** Resume playback, move into a 3D area and try a different surface. Loading screens, movies and menus can use different drawing paths. For texture edits, click **Auto-Find** after entering a new area. Turn **Stack** off to audition a preset on its own. Turn it back on to combine effects.

## Pick a surface on screen

[![A small wall section selected on the cabin, with the matching PS1 texture and the result of Bit rotate](screenshots/pick-surface.jpg)](screenshots/pick-surface.jpg)

1. Save a checkpoint in a textured scene. In **Studio → Effects → Surfaces**, click **Pick**, then click the PS1 screen. Pause for a moving target. The studio maps textured polygons in RAM to likely texture coordinates. Choose another thumbnail if several polygons overlap.
2. Try **Bit rotate** at a low amount, then **Corrupt**. For one-click edits, enable **Corrupt immediately on pick**. **Brush** paints along the pointer's path with the selected radius. **Unpin** lets you switch textures. The same patch can appear on several objects.
3. Use **Bend live** to distort geometry that uses this area. **Stop bend** ends the live effect. Use **Undo** for texture writes. **To synth** saves a decoded copy to the local texture bank.
4. **Textures** lists the pages and palettes found in the current polygon lists. Indexed textures use a color lookup table (CLUT). **Cycle palette** changes every surface sharing that palette. **Target VRAM** selects the source words for inspection.

Pre-rendered movies, sprites and games that reuse packet memory can leave few matches. Try another frame, or choose **Textures → Decode a Video Memory selection**. Drag over the raw data in Video Memory, choose 4, 8 or 15 bits per pixel and enter the CLUT origin for indexed textures. Check the decoded preview before writing.

## Sort a texture

1. In the **3D Test Scene**, save a checkpoint. Open **Advanced → Studio → Effects → Surfaces → Textures**. Choose the thumbnail with the cabin door and windows. The preview should show a 128 × 128 texture at VRAM 448, 0. In a game, use **Pick** to select a textured wall or model.
2. Choose **Pixel Sort**. Set **Bright end** to **Down** and **Amount** to 88. Click **Sort texture**. Resume the game if paused and turn the camera. The streaks stay on the wall in PCSX-Redux. Other objects using the same texture change too.
3. Press **U** to restore the texture. Try **Right** for horizontal streaks, or switch to **Brush** and drag over part of a surface. Directions follow the texture, so a rotated wall can show streaks at a different angle.

Raise **Amount** to include darker pixels. At 100, the sort reaches every brightness level. Transparent pixels, changes in the PS1 transparency bit and gaps in a brush stroke split the streaks. If nothing moves, try the opposite direction or another area.

Each click writes once to video memory. A game can reload the texture and replace your edit. Pixel Sort needs a checkpoint and a current GPU scan. If the selection overlaps a detected screen buffer or its own palette, choose a smaller area or another texture.

## Game profiles and 3D controls

Check the badge beside **Instant Effects**. The studio reads the boot serial from the disc's `SYSTEM.CNF` file when available and falls back to serial detection in emulated RAM. A filename alone cannot activate special controls. See [Game profiles and research](Game-profiles.md) for recognized serials and the editions used to map each game.

A recognized game adds controls below the monitor and named memory targets. Other titles use **GPU Auto-Detect**. Start with the generic GPU presets, then scan for targets in [Laboratory](Memory.md). You can [use an LLM to develop a new profile](Adding-a-game-with-an-LLM.md) from your findings.

| Profile | Try this in gameplay | Reset |
| --- | --- | --- |
| [Ape Escape](Game-profiles.md#ape-escape) · `SCUS_944.23` | Save a checkpoint by the first waterfall. Choose **Corrupt → Mesh stretch**, jump and press **Mesh stretch** again. Try **Sound RAM → Reverse grains** at low volume. | **Undo** the sound first. Another **Undo** restores the previous mesh and moment. |
| [Tomb Raider](Game-profiles.md#tomb-raider) · `SLUS_001.52` | At Lara’s Home, try **Corrupt → Room fold**, then **Mesh coil**. Roll the room again while Lara runs. Add **Sound RAM → Pitch steps** at low volume. | **U** undoes one edit. **R** restores the clean checkpoint, including sound. |
| [Dead or Alive](Game-profiles.md#dead-or-alive) · `SLUS_006.06` | In the arena with portrait screens, try **P1 • Mesh fan** and **Floor rift**. Open **Sound RAM → Impact swap** and land a hit at low volume. | **Reset DOA** restores fighter geometry. **R** restores the arena and sound as well. |
| [Germs](Game-profiles.md#germs) · `SLPS_021.07` | By the blue car, try **Building twist**, **Street palettes** and **Sound RAM → Street echo**. Move to trigger the sounds. | **Reset Germs** restores geometry. **R** restores the whole street and its sounds. |
| [Gran Turismo 2](Game-profiles.md#gran-turismo-2) · `SCUS_944.55`, `SCUS_944.88` | Save a checkpoint in the Shelby replay on either disc. Try **Body splits** with **Sound RAM → Engine misfire**. [Add a live geometry layer](Effects.md#gran-turismo-2). | **Stop All** ends live effects. **U** undoes one edit. **R** restores the checkpoint. |

**Jump to another area.** With a matching disc running, **Save States → Chapter Warp → Warp Here** offers 16 Tomb Raider destinations and 12 Germs chapters. Save a named spot first. Loading a bookmark or jumping to another chapter updates the clean checkpoint. Use **Export Pack** and **Import Pack** to move bookmarks between installations that have the matching disc.

**Matching a bookmark.** New disc bookmarks include a SHA-256 fingerprint of the image. For a CUE this covers the layout and all referenced tracks. Repacking an image, changing formats or changing revisions can prevent a match. Load your matching copy before importing a pack or retrying a moved bookmark. The studio never guesses from a similar title. Old bookmarks without fingerprints can check only the serial or, for an unidentified local disc, its original path. A serial alone cannot distinguish every revision.

## Tear just the walls

1. Click **Save Checkpoint**. Switch the monitor to **Video Memory**. Choose **Cave & Wall Textures** in Tomb Raider, **Active Textures** where available, or drag a rectangle over a texture page. The status bar shows the target.
2. Return to **PS1 Screen**. Open **Studio → Effects → Glitch & Warp** and scroll to **Live Texture & Video FX**. Choose **VHS Tear**, set **Intensity** to **25%**, leave **Live** off and click **Apply Effect Once**.
3. Look at the window frames and wall panels. At Croft Manor the vertical window detail smears into strips. Press **U** to restore the previous pixels. If a game redraws the texture immediately, try **Live** briefly. Switch it off before changing targets.

| One-shot texture edit | A sound-driven effect |
| --- | --- |
| [![Glitch and Warp with VHS Tear selected, Intensity at 25 percent and Live unchecked](screenshots/game-vhs.jpg)](screenshots/game-vhs.jpg) | [![Patchbay with Music Bass driving GPU Polygon Shatter through a cable at 40 percent gain](screenshots/game-patchbay.jpg)](screenshots/game-patchbay.jpg) |

## Make the room move to the bass

1. In **Studio → Effects → Circuit Lab → Patchbay**, choose **Demo Beat** or **Load Song...**. Watch the three frequency meters. If you prefer in-game effects as the source, skip the song and select **PS1 SPU Audio (In-Game SFX)** in the next step.
2. Set **Live Signal Source** to **Music Bass (20–180 Hz)** and **Hardware Destination** to **GPU: Polygon Shatter**. Start with **Signal Gain** at **40%**. Click **+ Plug Patch Cable**.
3. Watch for breaks in the room geometry on each kick. Select **Bass** and adjust **Center Freq**, **Width** and **Threshold** until the meter responds to the part of the song you want. Change the connected cable's **Gain** in **Active Signal Rack**.
4. Click **ON** to compare the picture with the cable bypassed. Click **×** to remove that cable or **Unplug All** to clear the rack. The audio player's **Stop** button ends the external source.

## More experiments

| Tool in Studio → Effects | Try it |
| --- | --- |
| **Circuit Lab → GPU** | Select **H-Sync Wave** once, set **Bend Strength** to 25%, **Motion Speed** to 35 and **Poly Reach** to 100%. Click **+ Stack GPU Bend**. Adjust the new row in the rack. Double-clicking an effect pad adds it immediately. |
| **Circuit Lab → Radar** | Click **Scan Radar** while moving. Pick **3D Vertex Clusters**, choose **Sine Breathe**, start with low depth and click **+ Stack Living Wave**. The scan is an estimate. Save a checkpoint before trying a wave. |
| **Circuit Lab → SPU Audio** | While sound effects are playing, choose **24-Voice Pitch**. Start with a low **SPU Depth** and click **+ Stack SPU Audio Bend**. Listen in the emulator. Game audio is absent from the browser recording. |
| **Circuit Lab → Organs & VRAM** | Name a sample and click **Harvest**. With a checkpoint saved, try **Tex** for textures, **Pal** for palettes or **Both**. Use **Restore** to bring back the original material. |
| **Images** | Select a small texture region first. Drop in an image or click **Glitch Bars**. This can apply the image immediately. Try **Tile** and **PS1 Retro Crunch**. **Stamp Once & Let PS1 Smear It** releases the live pin and writes a single copy. |
| **RAM Art** | Select a video region, choose **Live Running PS1 Memory** and click **Paint Once**. Move **Scrub Through Memory** to change the source or enable **Stream** to keep painting. **Mix Dump Into Live Game** writes to game RAM and can disrupt gameplay. |

Browse the [effects reference](Effects.md) to choose a signal or compare presets. See [Recovery and shortcuts](Recovery-and-shortcuts.md) if the game stops responding.

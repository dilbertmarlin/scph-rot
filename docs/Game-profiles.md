# Game profiles and research

Pick a game to see the effect in motion, repeat it on your disc and get back to a clean picture. Each short clip shows PCSX-Redux running the game. The edits in these clips change PS1 memory. You can leave **Studio video** off.

| Game | Research disc | Other recognized discs | Jump to a test |
| --- | --- | --- | --- |
| Ape Escape | `SCUS_944.23` | None listed | [Change Spike’s shape](Game-profiles.md#ape-escape) |
| Tomb Raider | `SLUS_001.52` | `SLES_000.24`, `SLPS_006.17` | [Fold the manor and change Lara’s footsteps](Game-profiles.md#tomb-raider) |
| Dead or Alive | `SLUS_006.06` | `SLPS_012.89`, `SLES_012.59` | [Twist the fighters, scramble the ring and swap impact sounds](Game-profiles.md#dead-or-alive) |
| Germs: Nerawareta Machi | `SLPS_021.07` | None listed | [Change the street view](Game-profiles.md#germs) |
| Gran Turismo 2 | `SCUS_944.55` (Arcade), `SCUS_944.88` (Simulation) | None listed | [Deform a car in a replay](Game-profiles.md#gran-turismo-2) |

**Before you start**, choose **Load Game / BIOS → Play**, enter the scene and use **Save Checkpoint**. In **Advanced → Laboratory → Hardware**, compare **Disc serial** with the table. Check **Profile** if the controls look different. Another revision can share a serial but load a different model.

**Try sound in any game.** Turn the volume down, open **Advanced → Studio → Effects → Instant Effects → Sound RAM** and try **Buffer repeat**. Trigger the same action before and after the edit. **Undo** rewinds to the moment before that edit. All four shared methods changed samples and passed byte-for-byte Undo checks in Ape Escape, Tomb Raider, Dead or Alive, Germs and Gran Turismo 2 Arcade. The Ape Escape, Tomb Raider and Dead or Alive clips include recorded sound comparisons. Streamed music can keep playing normally.

## Ape Escape

On the US disc, use a dual-stick controller with **Pad 1 → Device type → Analog** in PCSX-Redux. Start a new game and wait for the opening camera to settle behind Spike. Look for a monkey near a waterfall and a tree on the right. Save a checkpoint here.

**Press the same button twice.** In **Advanced → Studio → Effects → Instant Effects → Corrupt**, press **Vertex scatter**, jump with **R1**, then press **Vertex scatter** again. The joints send triangles in different directions each time. **U** brings back the previous shape and rewinds to that moment.

**Start at low volume.** The MP4 has game audio and fast motion. The GIF previews the first three takes.

[![Spike jumps in the clean clearing, then two seeds change his mesh, the terrain and the sound bank. Three more combinations follow.](screenshots/ape-escape.gif)](clips/ape-escape.mp4)

### Try the six takes

Set **Strength** to **85%**. Type the seed to lock it, or leave **Lock seed** off to discover your own. Start each row from the clean checkpoint. Choose the terrain and model under **Corrupt**, then the sample edit under **Sound RAM**. Press **R1** and listen to the same jump.

| Time | Seed | Terrain | Model | Sound RAM |
| --- | --- | --- | --- | --- |
| 0s | — | Clean | Clean | Original |
| 3s | 9817 | Page interleave | Vertex scatter | Sample splice |
| 6s | 49417 | Page interleave | Vertex scatter | Sample splice |
| 9s | 9817 | Terrain dropout | Mesh stretch | Buffer repeat |
| 12s | 49417 | Terrain smear | Mesh twist | Reverse grains |
| 15s | 9817 | Terrain smear | Joint offsets | Texture bleed |

**What varies?** Page interleave changes which tiles supply the ground and water. Terrain dropout exposes the scenery behind missing texels. Terrain smear stretches bands of color across surfaces. The model edits choose different directions, point groups, offsets or winding for each joint. Repeated rolls on a recognized mesh or terrain start from its original data. Generic texture and sound edits operate on the bytes currently loaded, so they can accumulate.

For the shared methods, see [Corrupt and Sound RAM](Effects.md#corrupt-and-sound-ram). The sample bank can change when you enter a new area. A matching seed cannot recover missing data.

### Inspect individual targets

Use **Reset to Clean**, then open **Manual targets**. **Head ×3**, **Upper Arms ×3** and **Shoes ×4** isolate parts of the model. They can be combined with each other. Undo them before trying a whole-body edit.

[![Four views of the clearing with mesh across the ground, mesh on the falls, red water and a blue jacket](screenshots/ape-textures.png)](screenshots/ape-textures.png)

The top row shows **Net on Grass** and **Net on Waterfall**. The bottom row shows **Red Waterfall** and **Blue Jacket**. Each starts clean. Combine **Net on Waterfall** with **Red Waterfall** before changing the jacket palette. Try **Pixel Sort Net** last with the Time Net equipped. It changes the original mesh the other copies need.

**U** restores the last edit while its data is still available. **R** restores the checkpoint. Use it if the game reloads a texture, if the studio no longer recognizes an edit or after **Stop All** clears the rack history.

### What we verified

We repeated the model test after a second boot with a different camera angle. Whole-body rolls change up to 324 vertices and leave four root vertices alone. Six consecutive model rolls each undid exactly. The manual targets cover 70 head vertices, 58 upper arm vertices and 38 shoe vertices. The opening cutscene rejected the edits.

For texture research, look under **Apply to**. The table gives X, Y, width and height in video memory. Four 4-bit pixels fit in one 16-bit VRAM word. A color lookup table (CLUT) gives each index its color.

| Target | X, Y | Words × rows | CLUT X, Y |
| --- | --- | --- | --- |
| Grass tile | 528, 256 | 16 × 64 | 880, 241 |
| Waterfall | 608, 256 | 32 × 192 | 880, 212 |
| Time Net | 928, 256 | 16 × 64 | 944, 508 |
| Spike’s jacket | 984, 64 | 8 × 32 | 1008, 219 |

The presets check the 384 × 240 game scene and the data they need. The named selections are coordinates for inspection. Check the preview before using a manual editor. Later stages, other regions and other disc revisions still need testing.

## Tomb Raider

**Try two versions of the same run.** On the US disc, enter **Lara’s Home** and face the twin windows. Wait for Lara to finish her introduction, then **Save Checkpoint**. Turn the volume down. The clip includes sudden movement, high contrast and sharp sounds.

[![A clean run across Croft Manor followed by two seeds that twist the windows, carpet and Lara’s moving model](screenshots/tomb-raider.gif)](clips/tomb-raider.mp4)

1. Open **Advanced → Studio → Effects → Instant Effects**. Leave **Stack** on and set **Strength** to **85%**. Type **13** in **Seed** to lock it.
2. Under **Corrupt**, press **Room fold**, then **Mesh coil**. Under **Sound RAM**, press **Pitch steps**. Roll with **Circle** and hold **Up** to run across the carpet. Listen to the footsteps.
3. Press **R** to restore the checkpoint. Repeat with **67654**. Compare where the windows end up, how Lara’s arms turn and the notes each step plays. Untick **Lock seed** for a fresh result on every press.

The GIF shows the first three takes. Open the 18-second MP4 for all six with game audio. Each row starts from the same checkpoint.

| Time | Seed | Corrupt, in order | Sound RAM |
| --- | --- | --- | --- |
| 0s | Original | None | Original footsteps |
| 3s | 13 | Room fold, Mesh coil | Pitch steps |
| 6s | 67654 | Room fold, Mesh coil | Pitch steps |
| 9s | 49417 | Fault planes, Light bands, Object spines | Sample scratch |
| 12s | 9817 | Fault planes, Light bands, Object spines | Sample scratch |
| 15s | 13 | Mesh split, Light bands | Sample scratch |

**Keep part of a good roll.** Press **Room fold** again to change just the room while Lara keeps her distorted shape. A wall can pass through the camera. Press **U** to rewind one edit or lower Strength and try another seed. **Reset TR1** restores the geometry and lighting. Use **R** to restore sound too.

### Try the same controls in Caves

[![Caves at the same camera angle, clean and with separate model, room and lighting changes](screenshots/tomb-raider-caves.png)](screenshots/tomb-raider-caves.png)

At the entrance, save a checkpoint and try each method separately at **85%** with seed **9817**. The top row shows the original and **Mesh split**. The bottom row shows **Fault planes** and **Light bands**. Lara still stands on the original floor even when the visible rock pulls away.

**What we verified.** The six [visual methods](Effects.md#tomb-raider) worked in Lara’s Home and Caves on US v1.1 (`SLUS_001.52`). They edit room vertices, lighting, Lara’s moving meshes and fixed scenery in game RAM. **Object spines** affects the chair by the windows and the door at the start of Caves. Other levels and revisions need testing. The European and Japanese profiles retain the original controls and shared rolls.

**Sample scratch** and **Pitch steps** change six movement and impact samples in PS1 sound RAM. We traced them at Lara’s Home by running, jumping, stepping back and hitting a wall. The studio checks for the matching sample bank. If it has changed, return to the checkpoint or try a [shared sound method](Effects.md#corrupt-and-sound-ram). Repeated sound edits use the current samples, so restore the checkpoint before comparing seeds.

**Chapter Warp** offers 16 destinations. The [illustrated walkthrough](Walkthrough.md) shows the original controls and how to record a performance in this room.

## Dead or Alive

**Play the same combo six ways.** On the US disc, choose Tina for Player 1 and Bass for Player 2 in the indoor arena with portrait screens and a blue floor. Save a checkpoint as the round starts. If you see **Paused P2**, check that the second controller is connected in PCSX-Redux. Turn the volume down before playing the clip. Expect rapid flashes and sharp impact sounds.

[![Tina kicks Bass, then repeats the kick with two different shapes and patterns across the wall](screenshots/dead-or-alive.gif)](clips/dead-or-alive.mp4)

1. Open **Advanced → Studio → Effects → Instant Effects**. Leave **Stack** on. Set **Strength** to **65%** and type **9817** in **Seed** to lock it.
2. In **Corrupt**, press **Wall scramble**, then **P1 • Mesh fan**. Switch to **Sound RAM** and press **Impact swap**. Walk toward Bass and tap **Triangle, Triangle, Circle**. Watch Tina’s leg as she kicks and listen for the hit.
3. Press **R** and repeat with seed **8314**. The same moves now pull Tina in a different direction. Untick **Lock seed** and press **P1 • Mesh fan** again to change her shape while keeping Bass and the wall as they are.

The GIF shows the first three takes. Open the 18-second clip for all six with game audio. Each take starts from the same checkpoint with identical inputs.

| Time | Seed | Strength | Corrupt, in order | Sound RAM |
| --- | --- | --- | --- | --- |
| 0s | Original | — | None | Original hits |
| 3s | 9817 | 65% | Wall scramble, P1 • Mesh fan | Impact swap |
| 6s | 8314 | 65% | Wall scramble, P1 • Mesh fan | Impact swap |
| 9s | 49417 | 78% | Floor rift, P2 • Mesh knot | Impact ring |
| 12s | 41414 | 55% | Wall scramble, Floor rift, P2 • Mesh fan, P1 • Mesh knot | Impact ring |
| 15s | 8314 | 85% | Wall scramble, Floor rift, Mesh crossover | Impact swap |

### Change the arena without changing the fighters

[![The clean ring and scrambled wall above, torn floor and both textures changed below](screenshots/doa-arena.png)](screenshots/doa-arena.png)

Try seed **9817** at **85%**. The top row shows the original and **Wall scramble**. The bottom row shows **Floor rift** alone and both together. Walk across the ring to see the altered tiles repeat. Press **U** to undo one edit. **Reset DOA** restores fighter geometry. Use **R** to bring back the whole fight, including the arena and sounds.

**What we verified.** We tested the [nine controls](Effects.md#dead-or-alive) in this US match (`SLUS_006.06`). The fighter controls edit the models in game RAM. Wall and floor edits require the matching textures in video RAM. **Impact swap** and **Impact ring** rewrite six strike and knockdown samples in PS1 sound RAM. Restore the checkpoint before comparing sounds because repeated edits build on the current samples.

Other fighters, stages and disc revisions still need testing. If a texture or sound check fails, return to this match or use a [shared method](Effects.md#corrupt-and-sound-ram). The Japanese and European profiles retain the original sliders and shared effects.

## Germs

**Zoom in on the storefront.** In *Germs: Nerawareta Machi*, find the blue car in Downtown Newtown on Day 1. Face the lit windows and save a checkpoint. The clip uses the English v1.2 translation of `SLPS_021.07`.

[![The storefront fills the view and the blue car disappears off the left edge while the clock and compass stay in place](screenshots/germs.gif)](clips/germs.mp4)

1. Set **Camera FOV** to **Tunnel +50%**. The PS1 projection distance rose from 228 to 447 here. The car disappears while the clock and compass stay fixed.
2. Choose **Reset Germs**. At about 3.4 seconds, the distance returns to 228 and the car reappears. Try **TPage / VRAM Bleed** to compare textures with perspective.

The studio scans loaded PlayStation models (TMDs) and groups them into town geometry, props and sky. Texture targets include buildings, streets, signs, mutants, the clock and the map. **Chapter Warp** offers 12 destinations. Repeat the test indoors to see which targets still work.

## Gran Turismo 2

**Separate the wheels from the bodywork.** Wait at the title screen for the Shelby GT350 ’66 replay. Choose **Save Checkpoint**, open [Advanced → Studio → Effects → Instant Effects](Effects.md#gran-turismo-2) and select **PS1 geometry**. Turn **Stack** off.

[![Wheels swell on passing cars, return to normal, then the green Shelby’s body folds as it passes the camera](screenshots/gran-turismo-2.gif)](clips/gran-turismo-2.mp4)

1. Choose **Wheel Bloom** at its default **72%** strength. Watch the tires grow past the wheel arches. Choose **Stop All**.
2. Choose **Accordion Body** at **74%**. Watch the bodywork twist independently of the wheels, then choose **Stop All** again. In this six-second Arcade clip (`SCUS_944.55`), the wheels change first and the body starts bending around 3.3 seconds.

We verified both controls on the North American Arcade and Simulation (`SCUS_944.88`) discs. **Fault Line** buckled the road and barriers. **Skyline Melt** made repeated scenery lean. In supported 320 × 240 replay shots, **Crane Drop** raised the camera above the cars and **Fisheye** changed the projected zoom. A tree blocked the raised camera after one cut. Other cars, tracks, revisions and shots still need testing.

All seven **Studio video** presets also worked in the Shelby replay on both discs. These affect the studio monitor. **Stop All** cleared them.

### Find a car or the road in video memory

Each region below spans **64 VRAM words × 224 rows**. The first two are **VRAM** presets. We tried temporary stripes at several camera angles on both discs and verified that restoring the textures returned the original bytes. The other two are manual targets. Check which textures occupy them in your race.

| Control | Start (X, Y) | Where the stripes appeared in the Shelby replay |
| --- | --- | --- |
| Body Static | (640, 256) | Green Shelby. The nearby blue car stayed intact. |
| Zebra Road | (768, 0) | Road and some barriers. |
| GT2 Bank A | (512, 256) | Silver car passing on the left about four seconds into the replay. |
| GT2 Bank B | (576, 256) | Orange car approaching the camera just afterward. |

**Save a checkpoint before using either preset.** Choose **Undo** immediately afterward or **Reset to Clean** to reload the checkpoint. **Stop All** leaves texture edits in place.

1. For a manual test, choose **Stop All** and **Save Checkpoint** during the replay. Select **Apply to → GT2 Bank A**, then **Laboratory → VRAM → Read selection**.
2. Pause, paint a short mark in the preview and choose **Write changes**. This writes to the emulator’s video memory. Resume briefly and watch which car picks up the mark.
3. Choose **Undo write** for the last edit. Use **Reset to Clean** and repeat with **GT2 Bank B** from the same camera angle.

## Check your copy

**Advanced → Laboratory → Research** reports what the studio knows. **Research disc** means the serial was used for mapping. **Needs testing** identifies another recognized edition. **Generic controls** means there’s a serial but no matching profile. **Unknown disc** means the serial is missing. **Built-in** identifies the 3D Test Scene or Video Synth. Renaming a file cannot activate a game profile.

If you have generic controls, enter a textured scene, click **Auto-Find** and [pick a surface](Game-corruption.md#pick-a-surface-on-screen). You can [save a local target](Memory.md#find-a-target) for your own sessions. For warps, bookmarks and reset options, see [Game profiles and 3D controls](Game-corruption.md#game-profiles-and-3d-controls).

## Contribute a game or another disc edition

Have a different edition or a favorite PS1 game? Pick one object to change and one nearby object that should stay still. Save a checkpoint and choose **Laboratory → Research → Copy Research Notes**. Ask your coding assistant to [help map the target and draft a pull request](Adding-a-game-with-an-LLM.md). Include what happened after a reload, even if the effect disappeared. A short before-and-after capture helps others repeat your test. Keep game files, BIOS files, saves and memory dumps private.

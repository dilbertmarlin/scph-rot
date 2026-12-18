# Game profiles and research

Pick a game to see the effect in motion, repeat it on your disc and get back to a clean picture. Each short clip shows PCSX-Redux running the game. The edits in these clips change PS1 memory. You can leave **Studio video** off.

| Game | Research disc | Other recognized discs | Jump to a test |
| --- | --- | --- | --- |
| Ape Escape | `SCUS_944.23` | None listed | [Change Spike’s shape](Game-profiles.md#ape-escape) |
| Tomb Raider | `SLUS_001.52` | `SLES_000.24`, `SLPS_006.17` | [Fold the manor and change Lara’s footsteps](Game-profiles.md#tomb-raider) |
| Dead or Alive | `SLUS_006.06` | `SLPS_012.89`, `SLES_012.59` | [Twist the fighters, scramble the ring and swap impact sounds](Game-profiles.md#dead-or-alive) |
| Germs: Nerawareta Machi | `SLPS_021.07` | None listed | [Fold the street and change the sounds](Game-profiles.md#germs) |
| Gran Turismo 2 | `SCUS_944.55` (Arcade), `SCUS_944.88` (Simulation) | None listed | [Split the cars and scramble the engines](Game-profiles.md#gran-turismo-2) |

**Before you start**, choose **Load Game / BIOS → Play**, enter the scene and use **Save Checkpoint**. In **Advanced → Laboratory → Hardware**, compare **Disc serial** with the table. Check **Profile** if the controls look different. Another revision can share a serial but load a different model.

**Try sound in any game.** Turn the volume down, open **Advanced → Studio → Effects → Instant Effects → Sound RAM** and try **Buffer repeat**. Trigger the same action before and after the edit. **Undo** rewinds to the moment before that edit. All four shared methods changed samples and passed byte-for-byte Undo checks in Ape Escape, Tomb Raider, Dead or Alive, Germs and Gran Turismo 2 Arcade. All five games include clips with recorded game audio. Repeated edits build on the current samples. Restore the checkpoint before comparing seeds. Streamed music can keep playing normally.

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

**Walk through a different version of the same street.** In *Germs: Nerawareta Machi*, find the blue car in Downtown Newtown on Day 1. Face the lit windows and save a checkpoint. The capture uses the English v1.2 translation of the Japanese disc (`SLPS_021.07`). Turn down the volume before playing. The scene can flash and sound changes can be abrupt.

[![The blue car and illuminated shop in their original positions, then two seeds that twist the buildings around the car](screenshots/germs.gif)](clips/germs.mp4)

1. Open **Advanced → Studio → Effects → Instant Effects**. Leave **Stack** on and set **Strength** to **65%**. Enter seed **9817**.
2. Under **Corrupt**, press **Window splice**, **Building twist** and **Car spines** in order. Under **Sound RAM**, press **Street echo**. Hold **Cross** for about a second, then **Triangle** for a second. Listen for the sounds that repeat as you move.
3. Press **R** and try **8314**. Watch which way the roof bends and where the car’s points go. To keep the buildings and change only the car, clear **Lock seed** and press **Car spines** again.

Open the 18-second clip for all six takes with audio. Each starts at the same spot. The GIF shows the first three.

| Time | Seed | Strength | Corrupt, in order | Sound RAM |
| --- | --- | --- | --- | --- |
| 0s | Original | — | None | Original street |
| 3s | 9817 | 65% | Window splice, Building twist, Car spines | Street echo |
| 6s | 8314 | 65% | Window splice, Building twist, Car spines | Street echo |
| 9s | 49417 | 78% | Street palettes, Building folds | Street wobble |
| 12s | 8314 | 85% | Pavement slip, Street palettes, Street collapse, Car spines | Street echo |
| 15s | 7 | 90% | Window splice, Pavement slip, Street palettes, Building folds, Car spines, Street collapse | Street wobble |

### Separate the windows from their colors

[![The original store and spliced windows above, altered street palettes and a stack of all three texture edits below](screenshots/germs-shop.png)](screenshots/germs-shop.png)

Compare the top row with seed **8314** at **85%**. **Window splice** moves strips of the window and wall textures. At bottom left, **Street palettes** with **49417** at **85%** replaces colors in six PS1 palettes. At bottom right, all three texture controls use **8314** at **85%**. The clock and map still use their usual colors.

**What we verified.** The four outdoor [geometry controls](Effects.md#germs) worked by day on Day 1 and at night on Day 4. The studio follows the car model when the game moves it in RAM. Texture and sound checks used the Day 1 street. The sound methods change three samples heard here or triggered by movement. No mutant model or music track was identified in these tests. Other translations need testing.

### Pull the receptionist apart

[![The same walk toward the receptionist with the original model and two rolls of Joint pull](screenshots/germs-reception.png)](clips/germs-reception.mp4)

1. Start by the blue car on Day 1. Turn right to face east and walk toward the blue doorway near the shop with **Triangle**. Press **Circle** when the **Chiropr.** prompt appears.
2. Once inside, face the receptionist and save a new checkpoint. Under **Corrupt**, set **Strength** to **85%**, type **9817** and press **Joint pull**. Walk toward the desk with **Triangle**.
3. Press **R** and repeat with **8314**. The nine-second clip shows the original at 0s and the two rolls at 3s and 6s. Watch the moving arm as the receptionist starts talking.

The studio checks for this character’s model. It pulls 11 sections in different directions while the desk, monitor and room stay in place. The street controls target the outdoor scene. Other interiors and characters still need testing.

**Reset Germs** restores geometry. Press **U** for one edit or **R** for the full checkpoint, including textures and sound. The original Camera FOV slider and 12 **Chapter Warp** destinations remain available.

## Gran Turismo 2

**Compare the same pass on two seeds.** On either North American disc, wait at the title screen for the Shelby GT350 ’66 replay. Save a checkpoint while the camera looks down the straight at approaching traffic. The clip starts near 0:03.7 on the lap timer. Lower the volume first. At high Strength, cars or road surfaces can fill the view.

[![The approaching race cars, followed by two different ways the same cars split into strips on the straight](screenshots/gran-turismo-2.gif)](clips/gran-turismo-2.mp4)

1. Choose **Advanced → Studio → Effects → Instant Effects**. Turn **Stack** on, set **Strength** to **55%** and enter seed **9817**.
2. In **Corrupt**, choose **Paint exchange**, **Asphalt slip** and **Body splits**. Open **Sound RAM** and press **Engine misfire**. Watch the blue car pass and listen to the engine pulses.
3. Press **R** and repeat with **8314**. For a different experiment, restore the checkpoint and try **Track fractures** at just **30%** with **49417**. Watch where the road goes as the orange car crosses it.

The GIF shows the first three takes. The 18-second Arcade clip includes the engine audio and all six combinations.

| Time | Seed | Strength | Corrupt, in order | Sound RAM |
| --- | --- | --- | --- | --- |
| 0s | Original | — | None | Original engines |
| 3s | 9817 | 55% | Paint exchange, Asphalt slip, Body splits | Engine misfire |
| 6s | 8314 | 55% | Paint exchange, Asphalt slip, Body splits | Engine misfire |
| 9s | 49417 | 77% | Body twist, Wheel spikes, Scenery folds | Engine whine |
| 12s | 49417 | 30% | Asphalt slip, Track fractures, Scenery folds | Engine misfire |
| 15s | 41414 | 85% | Paint exchange, Asphalt slip, Body twist, Wheel spikes, Scenery folds | Engine whine |

### Watch the Shelby up close

[![A green Shelby on the Simulation disc, then exchanged paint, stretched wheels and both edits together](screenshots/gt2-shelby.png)](screenshots/gt2-shelby.png)

At about 0:08.3 on the Simulation replay’s lap timer, compare the original with **Paint exchange** using seed **9817** at **87%**. The lower row shows **Wheel spikes** with **13** at **86%**, then **Paint exchange**, **Asphalt slip** and **Wheel spikes** with **13** at **68%**. If the car textures are off camera, wait until the cars enter the shot.

**What we verified.** All [nine controls](Effects.md#gran-turismo-2) worked in this replay on US Arcade v1.1 (`SCUS_944.55`) and Simulation v1.2 (`SCUS_944.88`). **Engine misfire** and **Engine whine** rewrite five engine loops in PS1 sound RAM. We haven’t isolated tire or collision sounds. Other cars, tracks and revisions need testing.

**U** undoes one edit. **K** stops the animated layers and leaves any one-time edits in place. **R** reloads the entire checkpoint. The original **PS1 geometry** controls still work over a roll. Try **Wheel Bloom** over **Body splits**, then stop the live layer to see the split body again. The **Crane Drop** and **Fisheye** camera controls need a supported 320 × 240 shot. A tree can block the raised camera after a cut.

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

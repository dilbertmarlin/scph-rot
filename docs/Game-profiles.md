# Game profiles and research

Pick a game to see the effect in motion, repeat it on your disc and get back to a clean picture. Each short clip shows PCSX-Redux running the game. The edits in these clips change PS1 memory. You can leave **Studio video** off.

| Game | Research disc | Other recognized discs | Jump to a test |
| --- | --- | --- | --- |
| Ape Escape | `SCUS_944.23` | None listed | [Change Spike’s shape](Game-profiles.md#ape-escape) |
| Tomb Raider | `SLUS_001.52` | `SLES_000.24`, `SLPS_006.17` | [Bend the manor windows](Game-profiles.md#tomb-raider) |
| Dead or Alive | `SLUS_006.06` | `SLPS_012.89`, `SLES_012.59` | [Isolate one fighter](Game-profiles.md#dead-or-alive) |
| Germs: Nerawareta Machi | `SLPS_021.07` | None listed | [Change the street view](Game-profiles.md#germs) |
| Gran Turismo 2 | `SCUS_944.55` (Arcade), `SCUS_944.88` (Simulation) | None listed | [Deform a car in a replay](Game-profiles.md#gran-turismo-2) |

**Before you start**, choose **Load Game / BIOS → Play**, enter the scene and use **Save Checkpoint**. In **Advanced → Laboratory → Hardware**, compare **Disc serial** with the table. Check **Profile** if the controls look different. Another revision can share a serial but load a different model.

## Ape Escape

On the US disc, use a dual-stick controller with **Pad 1 → Device type → Analog** in PCSX-Redux. Start a new game and wait for the opening camera to settle behind Spike. Look for a monkey near a waterfall and a tree on the right. Save a checkpoint here.

[![Spike jumps with a larger head, then larger shoes and arms. Three Undos restore the original model.](screenshots/ape-escape.gif)](clips/ape-escape.mp4)

### Change the model

1. Open **Advanced → Studio → Effects → Instant Effects → PS1 geometry**. Choose **Head ×3**. Press **R1** to jump. The enlarged hair follows Spike while the tree and the waterfall keep their shape.
2. Leave **Stack** on. Add **Shoes ×4** and **Upper Arms ×3**. Each button changes a different group of vertices once. A second press on the same part is blocked.
3. Press **U** once per edit. Each geometry Undo loads the moment just before that change, including Spike’s position. Press **R** to return to the clean checkpoint.

### Change the textures

Switch to **Instant Effects → VRAM**. The top row shows **Net on Grass** and **Net on Waterfall**. The bottom row shows **Red Waterfall** and **Blue Jacket**. Each picture starts from the same clean view.

[![Four views of the clearing with mesh across the ground, mesh on the falls, red water and a blue jacket](screenshots/ape-textures.png)](screenshots/ape-textures.png)

| Try this | What the game draws |
| --- | --- |
| **Net on Grass** | A mesh repeats on one kind of grass tile. The path and the edges of the clearing keep their textures. |
| **Net on Waterfall** | The water takes on the net’s grid. The original blue palette stays in place. |
| **Red Waterfall** | The water uses Spike’s jacket colors. With Stack on, combine it with **Net on Waterfall** to see the grid in red. |
| **Blue Jacket** | The jacket uses the Time Net’s colors. Leave this until after **Red Waterfall**, which needs the original jacket palette. |
| **Pixel Sort Net** | Equip the Time Net. Its blue mesh turns into streaks. Try this last because the first two presets need the original mesh. |

Each VRAM edit writes once. **U** restores the previous bytes while the target still matches. **Stop All** ends loops and clears rack history. Use **Reset to Clean** to recover the scene after stopping, changing areas or reloading a texture.

### What we verified

We repeated the model test after a second boot with a different camera angle. The head uses 70 vertices, the upper arms 58 and the shoes 38. Undo restored the model exactly. The opening cutscene rejected the edits.

For texture research, look under **Apply to**. The table gives X, Y, width and height in video memory. Four 4-bit pixels fit in one 16-bit VRAM word. A color lookup table (CLUT) gives each index its color.

| Target | X, Y | Words × rows | CLUT X, Y |
| --- | --- | --- | --- |
| Grass tile | 528, 256 | 16 × 64 | 880, 241 |
| Waterfall | 608, 256 | 32 × 192 | 880, 212 |
| Time Net | 928, 256 | 16 × 64 | 944, 508 |
| Spike’s jacket | 984, 64 | 8 × 32 | 1008, 219 |

The presets check the 384 × 240 game scene and the data they need. The named selections are coordinates for inspection. Check the preview before using a manual editor. Later stages, other regions and other disc revisions still need testing.

## Tomb Raider

**Bend the room around Lara.** At Croft Manor, face the twin windows or a doorway and save a checkpoint.

[![The window ledge tilts and the ceiling sags around Lara at Croft Manor, then the room straightens](screenshots/tomb-raider.gif)](clips/tomb-raider.mp4)

1. Raise **Cave Wall Melt** to **48%**. In the US v1.1 clip (`SLUS_001.52`), the ledge lifts on the left while Lara keeps her shape.
2. Choose **Reset TR1**. The windows straighten at about 3.4 seconds. Now try **Lara Body Warp** against the same windows.

Room and mesh tables let the studio isolate walls, lighting, Lara, enemies and props. World and character textures have separate video memory selections. **Chapter Warp** offers 16 destinations, including Lara’s Home. The [illustrated walkthrough](Walkthrough.md) builds a performance in this room.

## Dead or Alive

**Change one fighter.** Pick Tina for Player 1 and Bass for Player 2. Save a checkpoint with space between them. Pause inside the game while PCSX-Redux keeps running.

[![Tina’s shoulders and boots twist on the left while Bass holds his pose on the right in a paused fight](screenshots/dead-or-alive.gif)](clips/dead-or-alive.mp4)

1. Leave **Fighter 2 Warp** off and raise **Fighter 1 Warp** to **45%**. In this US match (`SLUS_006.06`), Tina twists while Bass and the timer stay still.
2. Choose **Reset DOA**. The original pose returns at about 3.4 seconds. Try **Arena Wave** alone to move the stage.

The profile reads separate fighter models and skeletal joints. Selectable textures include either fighter, the arena sky, floor and hit sparks. There are no built-in chapter warps. On other editions, check whether only one fighter changes across rounds.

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

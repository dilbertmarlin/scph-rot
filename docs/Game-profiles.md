# Game profiles and research

Each game profile adds presets and named targets for a particular disc. You can bend a room in **Tomb Raider**, change one fighter in **Dead or Alive**, stretch the view in **Germs: Nerawareta Machi** or buckle the track in **Gran Turismo 2**.

**Want to add your favorite PS1 game?** [Build a game profile with an LLM](Adding-a-game-with-an-LLM.md). Start with one effect you can reproduce, test it in PCSX-Redux and have your assistant draft the pull request description.

## Which discs have we mapped?

| Game | Disc serial used for research | Other serials that select this profile |
| --- | --- | --- |
| Tomb Raider | `SLUS_001.52` | `SLES_000.24`, `SLPS_006.17` |
| Dead or Alive | `SLUS_006.06` | `SLPS_012.89`, `SLES_012.59` |
| Germs: Nerawareta Machi | `SLPS_021.07` | None listed |
| Gran Turismo 2 | `SCUS_944.55` (Arcade), `SCUS_944.88` (Simulation) | None listed |

With a game running, open **Advanced → Laboratory → Hardware**. **Disc serial** shows the detected code and **Profile** identifies the active controls. Renaming a game file won't activate a profile.

Open **Laboratory → Research** to check what we know about your copy.

- **Research disc** means the serial matches the edition used to map the game. Revisions with the same serial can still have different memory layouts.
- **Needs testing** means the serial selects a dedicated profile, but the effects still need gameplay checks on this edition.
- **Generic controls** means the studio detected a serial with no dedicated profile. Try [picking a surface](Game-corruption.md#pick-a-surface-on-screen).
- **Unknown disc** means the studio couldn't identify the serial. Leave it unknown in your notes.
- **Built-in** identifies the 3D Test Scene or Video Synth. Neither uses a game disc.

## What each profile can change

Save a checkpoint in a playable scene before trying the controls below the monitor. Start with one control at a time. Use **Reset to Clean** if a change persists after resetting the sliders.

### Tomb Raider

The studio follows the game's room and mesh tables to separate walls, lighting, Lara, enemies and props. In video memory, the world textures and character textures have their own selections. **Chapter Warp** offers 16 destinations, including Lara's Home.

**Try it at Croft Manor.** Stand by a doorway, raise **Cave Wall Melt** and watch the frame. Choose **Reset TR1**, then raise **Lara Body Warp**. Compare which parts of the picture move. The [illustrated walkthrough](Walkthrough.md) shows how to turn the same room into a performance.

### Dead or Alive

The studio looks up the two fighters' model data separately and follows the joint data for the skeleton. You can also select each fighter's textures, the arena sky and floor, or the hit sparks. There are no built-in chapter warps for this profile.

**Try it during a fight.** Raise **Fighter 1 Warp** with **Fighter 2 Warp** at zero. Use **Reset DOA**, then try **Arena Wave**. If you're checking a different disc edition, report whether the first change affected just one fighter and whether that held in the next round.

### Germs: Nerawareta Machi

The studio scans for loaded PlayStation 3D models (TMDs) and groups them into town geometry, props and sky. Texture targets include buildings, streets, signs, mutants and the clock and map. **Chapter Warp** offers 12 destinations.

**Try it outdoors.** Find a street with a clear skyline. Change **Camera FOV**, choose **Reset Germs**, then try **TPage / VRAM Bleed**. Compare the shift in perspective with the change in textures. Repeat after entering a building to check which targets remain useful.

### Gran Turismo 2

Let the title screen start the Shelby GT350 ’66 replay in PCSX-Redux. Save a checkpoint, then open [Advanced → Studio → Effects → Instant Effects](Effects.md#gran-turismo-2).

**PS1 geometry.** On both North American discs, we stretched the bodywork and enlarged the wheels independently. We also buckled the road and barriers and made repeated scenery lean. On supported 320 × 240 replay shots, **Crane Drop** raised the camera above the cars and **Fisheye** changed the projected zoom. A tree blocked the raised camera after one cut. Other cars, tracks, disc revisions and replay shots still need testing.

**Studio video.** All seven video presets worked on both discs in the Shelby replay, and **Stop All** cleared them.

**VRAM.** We applied temporary stripes to two regions of PS1 video memory on each disc. Each region spans 64 VRAM words by 224 rows. We repeated the test at different camera angles and verified that the original bytes were restored.

| VRAM preset | Start (X, Y) | What we saw in the Shelby replay |
| --- | --- | --- |
| Body Static | (640, 256) | Stripes appeared on the green Shelby. The nearby blue car stayed intact. |
| Zebra Road | (768, 0) | Stripes appeared on the road and some barriers. |

Other races, cars, tracks and camera views may use these regions differently. Save a checkpoint before either VRAM preset. Choose **Undo** right away or **Reset to Clean** to reload the checkpoint. **Stop All** leaves texture edits in place.

**Two more cars to try.** Around four seconds into the Shelby replay, the **GT2 Bank A** texture at (512, 256) put stripes on the silver car passing on the left. **GT2 Bank B** at (576, 256) striped the orange car approaching the camera just afterward. Each region spans 64 VRAM words by 224 rows. These are manual targets. Check which cars use them in your race.

1. Choose **Stop All**, then **Save Checkpoint** during a replay. Under **Apply to**, select **GT2 Bank A**. Choose **Laboratory → VRAM → Read selection** to inspect the contents.
2. For a small test, pause the game, paint a short mark in the preview and choose **Write changes**. This edits emulator video memory. Resume briefly and note what changes.
3. Use **Undo write** for the last edit. Choose **Reset to Clean** to return to the checkpoint. Repeat with **GT2 Bank B** from the same camera angle.

## What about other games?

**GPU Auto-Detect** is the starting point for discs without a dedicated profile. Enter a textured scene, click **Auto-Find** and try [picking a surface](Game-corruption.md#pick-a-surface-on-screen). You can also [save a target in Laboratory](Memory.md#find-a-target) for your own sessions. Local targets stay on your computer until you choose to share your research.

For help with warps, matching bookmarks or resetting a specific game, see [Game profiles and 3D controls](Game-corruption.md#game-profiles-and-3d-controls).

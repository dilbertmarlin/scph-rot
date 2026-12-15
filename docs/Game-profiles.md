# Game profiles and research

SCPH-ROT has dedicated controls for **Tomb Raider**, **Dead or Alive** and **Germs: Nerawareta Machi**. A game profile tells the studio where a game keeps things like walls, character models and textures. That lets you bend the room while leaving the character alone, or change one fighter without changing the other.

**Want to add your favorite PS1 game?** [Build a game profile with an LLM](Adding-a-game-with-an-LLM.md). Start with one effect you can reproduce, test it in PCSX-Redux and have your assistant draft the pull request description.

## Which discs have we mapped?

| Game | Disc serial used for research | Other serials that select this profile |
| --- | --- | --- |
| Tomb Raider | `SLUS_001.52` | `SLES_000.24`, `SLPS_006.17` |
| Dead or Alive | `SLUS_006.06` | `SLPS_012.89`, `SLES_012.59` |
| Germs: Nerawareta Machi | `SLPS_021.07` | None listed |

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

## What about other games?

**GPU Auto-Detect** is the starting point for discs without a dedicated profile. Enter a textured scene, click **Auto-Find** and try [picking a surface](Game-corruption.md#pick-a-surface-on-screen). You can also [save a target in Laboratory](Memory.md#find-a-target) for your own sessions. Local targets stay on your computer until you choose to share your research.

For help with warps, matching bookmarks or resetting a specific game, see [Game profiles and 3D controls](Game-corruption.md#game-profiles-and-3d-controls).

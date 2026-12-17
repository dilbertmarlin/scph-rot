# Updating and backups

## Check for updates

Open **Settings → Updates** and choose **Check now**. The studio also checks GitHub for a stable release when you open it, at most once every 24 hours per browser profile and studio address. Turn off the checkbox to check manually. Offline sessions still work.

The request goes to GitHub's public releases API without credentials, local paths or saved content. When an update is available, the link next to **Settings** opens the release page. You choose when to download and install it.

## Save a backup

1. Save the current scene or timeline, create named bookmarks in **Save States** for positions you want to keep and close PCSX-Redux. Leave the studio running.
2. Choose **Settings → Save backup**. Check the message for missing saves or previews. A bookmark without its emulator state cannot recover the game position.
3. Keep the downloaded `.scphrot-backup` file somewhere private. It can contain personal paths. Keep separate copies of memory cards and any extra files listed below.

The backup includes launcher paths, recipes, custom profiles, scenes, timelines, the bookmark catalog, available previews and corresponding named PCSX-Redux states. It also carries Simple or Advanced mode, shortcuts, favorites, macro assignments and MIDI mappings from this browser when available.

## Move to a new version

1. Keep the old folder. Stop the old host with **Stop studio** or **Ctrl+C** in its terminal. Closing the browser leaves the host running.
2. Extract the [new release](https://github.com/dilbertmarlin/scph-rot/releases/latest) into a fresh, writable folder. **Upgrading from 3.1.1 or earlier?** Those versions have no backup button. Copy the data in the table below before starting the new copy. Leave the new program files in place.
3. Follow [Setup](Setup.md) and open the new studio. Before starting a game or built-in session, choose **Settings → Restore backup...** if you have a backup file. Only use your own trusted files. Confirm the restore and let the studio reload.
4. Verify the games folder and BIOS paths, open a bookmark and check your recipes. Keep the old installation until everything you need is working.

**Upgrading from 3.4.0.** Keep your existing recipes. Version 3.4.1 fixes a jump in the picture when you reroll [Chaos](Effects.md#chaos-mode). Held video layers and those you added by hand now keep their trails during a roll. Recipes still save the settings. The frames that make up a trail stay in the live session.

**Upgrading from before 3.4.0.** Your Gran Turismo 2 video presets keep their saved settings. Try a video-only recipe in another game. **Asphalt Rift** appears as **Frame Rift** in the other games’ preset lists. Recipes with GT2 geometry still require that game. In **Glitch & Warp**, the old **Chaos** button is now **Random RAM**. The new [Chaos tab](Effects.md#chaos-mode) has its own video and polygon controls.

**Saved macros from 3.3.3 or earlier.** Did you assign a [Live macro](Workspaces.md#live-performance-and-midi) while an earlier copy of the same effect was bypassed? Enable all copies and select the intended control again in that slider before using MIDI. Older versions counted only active copies, so the saved number can point to a different layer or show **Offline**.

**Gran Turismo 2 users upgrading from 3.3.2.** Check your [Live macros](Workspaces.md#live-performance-and-midi) before using a MIDI controller. Automatic slots now skip **Spread** on PS1 geometry layers. If a fixed assignment to one of those controls shows **Offline**, choose **Strength** or **Speed** in that slot. Your saved scenes and recipes still work.

A restore replaces each included catalog as a whole. Save a fresh backup first if the destination already has work you want to keep. Replaced files are copied into a new `studio-data/recovery-…/` folder, including any replaced emulator states under `pcsx-redux/`. Browser settings are separate, so keep that fresh backup too.

## Older synth sessions

Older save states can restore the combined cabin and synth program. Its synth controls are read-only. Choose **Restart Video Synth…** to start the standalone program.

Earlier versions of the standalone synth can also appear read-only when loaded from a bookmark. Start the new Video Synth to use layers, feedback and the new generators. Older synth-only timelines can play in Video Synth. Takes that switch between programs, edit the cabin’s memory, or use the retired Wave Terrain pattern stop with a warning before playback. To view an older combined scene, open its bookmark in **Save States**.

## What to copy manually

Use these locations for older releases, network paths or backups larger than 256 MiB. Even with a backup file, keep memory cards, numbered checkpoints, dumps, harvested samples and the browser texture bank separately. Supply your own games and BIOS on the new machine.

| Location | Data |
| --- | --- |
| `savestates/` and the PCSX-Redux data folder | SCPH-ROT's bookmark catalog and thumbnails live in the project. PCSX-Redux stores the corresponding states and memory cards in its own data folder. Back up both. |
| `studio-data/`, `dumps/`, `organs/` | Scenes, timelines, RAM dumps and harvested samples. |
| `config.json`, `recipes.json`, `user-profiles.json` | Launcher preferences, rack recipes and custom targets. |
| Browser storage | Use the same browser profile and address for the texture bank. Before 3.2.0, favorites, shortcuts, macros and MIDI mappings also depended on that profile and address. |

See [Configuration](Configuration.md) for the storage locations on Windows, Linux and macOS. Keep both copies until you can open a bookmark and see your saved recipes in the new version.

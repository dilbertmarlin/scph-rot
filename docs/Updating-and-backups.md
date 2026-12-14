# Updating and backups

## Move to a new version

1. Save your work, close PCSX-Redux and stop the old host with **Ctrl+C** in its terminal. Closing the browser leaves the host running.
2. Keep your old installation as a backup. Extract the new ZIP into a fresh, writable folder. To bring over local data, copy the folders and files below if present. Leave the new program files in place.
3. Launch the new copy with **`launch.bat`** on Windows or **`sh launch.sh`** on Linux and macOS. The launcher checks the host version.

## Older synth sessions

Older save states can restore the combined cabin and synth program. Its synth controls are read-only. Choose **Restart Video Synth…** to start the standalone program.

Earlier versions of the standalone synth can also appear read-only when loaded from a bookmark. Start the new Video Synth to use layers, feedback and the new generators. Older synth-only timelines can play in Video Synth. Takes that switch between programs, edit the cabin’s memory, or use the retired Wave Terrain pattern stop with a warning before playback. To view an older combined scene, open its bookmark in **Save States**.

## What to back up

| Location | Data |
| --- | --- |
| `savestates/` and the PCSX-Redux data folder | SCPH-ROT's bookmark catalog and thumbnails live in the project. PCSX-Redux stores the corresponding states and memory cards in its own data folder. Back up both. |
| `studio-data/`, `dumps/`, `organs/` | Scenes, timelines, RAM dumps and harvested samples. |
| `config.json`, `recipes.json`, `user-profiles.json` | Launcher preferences, rack recipes and custom targets. |
| Browser storage | The texture bank, favorites, shortcuts, macros and MIDI mappings stay with the browser profile and local address. |

See [Configuration](Configuration.md) for the storage locations on Windows, Linux and macOS. Keep both copies until you can open a bookmark and see your saved recipes in the new version.

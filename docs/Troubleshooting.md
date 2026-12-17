# Troubleshooting

Save your progress before closing PCSX-Redux or switching sessions. To test the setup without a disc, choose **3D Test Scene**. If the cabin appears and **Wave** bends it, the studio and emulator can communicate. If only one game fails, skip to the disc checks below.

## The studio won't open

On Windows x64, extract the full ZIP before opening **`SCPH-ROT.exe`**. Allow internet access for the first download. If a file fails verification, follow the launcher message and retry with a fresh download. If the studio window is running, choose **Open studio**. You can also open `Guide.html` directly.

For `launch.bat`, `launch.sh` or a manual installation, run `node --version` in a terminal. If the command fails or the version is below 18, install [Node.js](https://nodejs.org/) and open a new terminal. Follow the [setup steps for your system](Setup.md).

If the terminal says **Opening** but no tab appears, open the address it prints in a browser on the same computer. The default is [http://127.0.0.1:3333](http://127.0.0.1:3333). Keep the terminal open.

| Message | What to do |
| --- | --- |
| **Controller Server Offline** | Check whether the launcher or studio terminal is still running. If it closed, run the launcher again and reload the page. |
| **A different version of SCPH-ROT is running** | Close PCSX-Redux, choose **Stop studio** in the old launcher or press **Ctrl+C** in its terminal, then run the new launcher. Closing the browser leaves the old host running. |
| **Could not verify SCPH-ROT** or **Port … is busy** | Check for another studio using the browser port (3333) or video port (3334). Close only a program you recognize. |
| **PCSX-Redux port 8080 is busy** | Close any separate PCSX-Redux session after saving. Launch your game from the studio. |

## The emulator stays offline or the monitor is blank

**Emulator offline** is normal before you start a session. Launch from the studio so it loads `lua/glitch_bridge.lua` and starts the emulator's web server. If PCSX-Redux opens in the background, switch to its window and check for a prompt or paused game.

- **Windows** — If the emulator folder is incomplete, keep a copy and move it aside before reopening `SCPH-ROT.exe`. For a manual setup, extract a full Windows build so `emulator/pcsx-redux.exe` exists.
- **Linux** — Check that the binary or AppImage has execute permission and that your build supports Lua and the web server.
- **macOS** — If you set `PCSX_REDUX`, point it to the executable inside `PCSX-Redux.app/Contents/MacOS/`. The override takes priority over automatic detection.

On Linux or macOS, **Cannot write PCSX-Redux settings** means the emulator needs a writable folder. Set `PCSX_REDUX_STATES` to its full path before launching. Older saves may still be in the previous folder.

For **Missing PS1 program**, extract a fresh copy of the release. Keep both `homebrew/scene3d.exe` and `homebrew/synth.exe` on every platform. PCSX-Redux runs them.

## A disc or BIOS won't load

If a picker fails, paste the full folder path and click **Rescan**. Clear **Search games**. The scanner looks four folders deep. For a multi-track disc, keep the tracks beside the cue sheet and select the **CUE** entry.

**Missing game controls?** Check **Advanced → Laboratory → Hardware → Disc serial** against the [profile list](Game-profiles.md). The studio now follows the disc directory to find `SYSTEM.CNF` even when it lies beyond the first 2 MB, as it does on the **Dead or Alive** research disc. If you upgraded with a game open, relaunch the disc from the new studio.

For **BIOS not found**, enter the full path to your BIOS file or choose **OpenBIOS**. If OpenBIOS fails to start, check for `openbios.bin` in `emulator/`.

## Studio video or Chaos appears idle

- Look at **PS1 Screen** in the studio. Video layers process 15-bit frames, including the HUD. They pass 24-bit movies through unchanged. Resume the game and try **Tunnel Vision** during gameplay. Video Synth has [its own effects](Video-Synth.md).
- For a beat interval, play **Demo Beat** and check the **BEAT** meter. Click **Start auto** after choosing the source. Quiet passages can leave the current mix in place. Select **2 seconds** for a steady pace.
- **Pause auto** holds a mix. Leaving the tab, pausing the PS1 or saving a recipe also pauses automatic changes. Unlock any layers you want to vary. If the rack is full, remove a GPU module in **Circuit Lab**.
- If Chaos asks for a checkpoint, choose **Save Checkpoint** during gameplay. If that fails, check the connection to PCSX-Redux and the free space in the studio folder before trying again.

## A saved recipe won't load

If **Stack** or **Replace** reports **Unsupported gpu setting**, the recipe contains a GPU effect ID the studio can't read or recognize. Your current rack and undo history stay intact. Try a working recipe, or rebuild the affected recipe in **Circuit Lab** and save it under a new name.

If the message says **Load Gran Turismo 2 to use this effect**, the effect is valid but requires that game. Start Gran Turismo 2 and try the recipe again.

## A session stopped working

If the studio says **Disconnected · Undo or Reset to restore**, try [recovery](Recovery-and-shortcuts.md) before starting another session. For read-only controls after loading an older synth save, see [Updating and backups](Updating-and-backups.md).

## Report a problem

[Open an issue](https://github.com/dilbertmarlin/scph-rot/issues/new) with your operating system, browser, Node.js version, PCSX-Redux build and studio version from **Help → About SCPH-ROT...**. Include the steps, what you expected, what happened and whether the cabin worked.

Copy only the relevant error. Remove personal paths and usernames. Keep your BIOS, game files, saves and memory dumps private.

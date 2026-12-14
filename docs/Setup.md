# Setup

Start with a writable folder. The Windows launcher manages its own copy of Node.js. Linux, macOS and the manual launchers need [Node.js 18 or newer](https://nodejs.org/). Both built-in sessions work without a game disc. For retail games, provide your own disc images and any BIOS you use. See [Updating and backups](Updating-and-backups.md) before replacing an existing copy.

## Windows

1. Extract the [Windows ZIP](https://github.com/dilbertmarlin/scph-rot/releases/latest/download/scph-rot-windows.zip) to a writable folder. No npm packages are required.
2. On Windows x64, double-click **`SCPH-ROT.exe`**. The first time, approve the missing downloads. The launcher verifies each file with SHA-256 and places portable Node.js (91 MB) in `runtime/` and PCSX-Redux (51 MB) in `emulator/`. Later launches can use those files offline.
3. The studio opens in your default browser. Keep the small launcher window open. **Open studio** brings the studio back if you close the tab. Choose **Help → Illustrated guide** for the local manual.
4. To quit, save your work, close PCSX-Redux, then choose **Stop studio** in the launcher.

**Already using Node.js?** Double-click **`launch.bat`** for the terminal launcher. It can download PCSX-Redux on first launch. Keep the terminal open until you finish, then press **Ctrl+C**.

**Manual install.** With `emulator/pcsx-redux.exe` already installed, run `npm start` and open [the studio](http://127.0.0.1:3333). If the port is occupied by an application the launcher cannot identify as its own, save your work and close that application before retrying.

## Linux

Linux support is experimental. The launcher and path handling have automated checks. A full desktop run still needs verification on Linux.

1. Extract the [source archive](https://github.com/dilbertmarlin/scph-rot/releases/latest) or clone the project. Install Node.js 18 or newer and a Linux build of PCSX-Redux with Lua and the web server enabled. The two included `.exe` files under `homebrew/` are PS1 programs. Leave them in place.
2. Put the executable at `emulator/pcsx-redux` or `emulator/pcsx-redux.AppImage`, or install `pcsx-redux` on your PATH. Make sure the executable has execute permission. For a different location, run `PCSX_REDUX="/absolute/path/to/pcsx-redux" sh launch.sh`.
3. Run `sh launch.sh` from the project. If the browser does not open, visit [the studio](http://127.0.0.1:3333). Choose your BIOS and game paths manually or use the optional Zenity or KDialog picker.

PCSX-Redux uses `$XDG_CONFIG_HOME/pcsx-redux` (normally `~/.config/pcsx-redux`). To change it, set `PCSX_REDUX_STATES` before launching. The studio keeps data next to the code when writable and uses `$XDG_DATA_HOME/scph-rot` (normally `~/.local/share/scph-rot`) for a read-only installation. Back up both data folders.

## macOS

Support for **Apple Silicon** is experimental. The built-in 3D Test Scene and Video Synth have been tested on an M4. Switch to the emulator manually if it opens in the background.

1. Clone or extract the [source archive](https://github.com/dilbertmarlin/scph-rot/releases/latest) into a writable folder. Install Node.js 18 or newer and an Apple Silicon build of PCSX-Redux with Lua and the web server enabled. Keep the two PS1 programs under `homebrew/` in place.
2. Put `PCSX-Redux.app` in the project's `emulator/` folder, `~/Applications/` or `/Applications/`. The studio checks those locations in order, then tries `emulator/pcsx-redux` and `pcsx-redux` on PATH.
3. In Terminal, run `sh launch.sh` from the project folder. For a custom location, point the override at the executable inside the app, for example `PCSX_REDUX="/Volumes/My Apps/PCSX-Redux.app/Contents/MacOS/PCSX-Redux" sh launch.sh`.
4. Keep Terminal open and visit [the studio](http://127.0.0.1:3333) if the browser doesn't open. Choose **3D Test Scene** to try the built-in cabin without a disc. If OpenBIOS is missing, put `openbios.bin` in `emulator/`. For your own games, use **Load Game / BIOS → Choose Folder...** and **Browse BIOS...**. If the native dialogs fail, paste the paths and choose **Rescan** for the games folder.

Redux stores settings and save states in `~/Library/Application Support/pcsx-redux/`. Set `PCSX_REDUX_STATES` to a writable absolute directory before launching to change that location. Back up that directory and the studio data in the project folder, including `config.json` and the `savestates/` catalog and previews.

## Choose a session

[![The start screen offers Load Game / BIOS, 3D Test Scene and Video Synth](screenshots/start.jpg)](screenshots/start.jpg)

| Start with | First thing to try |
| --- | --- |
| **Load Game / BIOS** | In the disc library, set your BIOS and click **Choose Folder...** to scan for games. Click **Play** next to a disc. Once you reach a 3D area, try **Twist**. |
| **3D Test Scene** | Explore the included cabin without a disc. Click **Wave**, move **Strength**, then press **U** to undo. |
| **Video Synth** | Pick a pattern, drag on the monitor and press **B** to corrupt it. See the [synth guide](Video-Synth.md) for frequency routing and feedback. |

Save your progress before launching another game, the cabin or the synth. They share one emulator session. Supply your own disc images and any retail BIOS you use.

## Games and controls

[![The disc library with a BIOS selector, folder picker and Play buttons](screenshots/game-launcher.jpg)](screenshots/game-launcher.jpg)

- **Disc library.** The scanner looks up to four folders deep for `.cue`, `.chd`, `.pbp`, `.iso`, `.img`, `.mdf` and `.bin` files. Keep the tracks next to their cue sheet and select the **CUE** entry for a multi-track disc. You can also paste a folder path and choose **Rescan**.
- **BIOS.** Use **Browse BIOS...** to select your own BIOS or choose **OpenBIOS**. If the built-in scene fails to start, check for `openbios.bin` in the emulator folder, the PCSX-Redux data folder or the emulator's configured BIOS path. On Windows, the first use of the native file picker compiles `scripts/Picker.cs` with the Windows .NET Framework compiler.
- **Controls.** Connect a gamepad and press a button, or enable **Settings → Keyboard Plays Game**. The arrows control the D-pad. **X / D / Z / S** map to Cross / Circle / Square / Triangle, **Q / E** to L1 / R1, **A / W** to L2 / R2 and **Enter / Backspace** to Start / Select.

For a different executable, storage folder or port, see [Configuration](Configuration.md). If the studio or a game fails to open, see [Troubleshooting](Troubleshooting.md).

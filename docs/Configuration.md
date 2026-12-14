# Configuration

The defaults work for a standard install. Set an environment variable in the terminal you use to launch the studio if you need a different path or port. Save your work, stop the old host with **Stop studio** or **Ctrl+C** in its terminal and start a new one to pick up changes.

## Find your files

The studio keeps scenes, bookmarks and preferences in the project folder. PCSX-Redux keeps the corresponding save states and memory cards in its own data folder. [Back up both locations](Updating-and-backups.md).

| System | Default PCSX-Redux data folder |
| --- | --- |
| Windows | `%APPDATA%\pcsx-redux` |
| Linux | `$XDG_CONFIG_HOME/pcsx-redux` or `~/.config/pcsx-redux` |
| macOS | `~/Library/Application Support/pcsx-redux` |

On Linux, if the project folder is read-only, look for studio data under `$XDG_DATA_HOME/scph-rot` or `~/.local/share/scph-rot`. Browser favorites and MIDI mappings belong to the browser profile and studio address. Changing the port can make those preferences appear missing. To transfer them, save a backup from the original address and restore it in the new one.

## Use a different emulator or BIOS

| Variable | How to use it |
| --- | --- |
| `PCSX_REDUX` | Path to the PCSX-Redux executable. This takes priority over automatic discovery. On macOS use the binary inside the app bundle. |
| `PCSX_REDUX_STATES` | On Linux and macOS, choose a writable absolute directory for emulator settings and states. Existing saves stay in the old location until you copy them over. |
| `PSX_BIOS` | Path to your own BIOS file to use as a default. You can also select one in **Load Game / BIOS**. |

For example, on Linux you can run the following command in the project folder.

```sh
PCSX_REDUX="/opt/PCSX Redux/pcsx-redux" PCSX_REDUX_STATES="$HOME/PS1/States" sh launch.sh
```

On Windows, start a manual install with `npm start` after setting the override. The normal Windows launcher checks its own emulator folder first and may download a copy.

## Change a port

If port 3333 is already in use, check for [another running studio](Troubleshooting.md) first. To run the studio on port 3433 from PowerShell, open the project folder and run these two lines.

```powershell
$env:PORT = '3433'
.\launch.bat
```

On Linux or macOS use `PORT=3433 sh launch.sh`. Open [the studio on port 3433](http://127.0.0.1:3433) if your browser does not open automatically.

| Variable | Default | What it connects |
| --- | --- | --- |
| `PORT` | `3333` | The browser connects to the studio over HTTP and WebSocket. |
| `PCSX_PORT` | `8080` | The host starts PCSX-Redux with this web server port and sends commands to it. |
| `STREAM_PORT` | `3334` | The host listens for video frames. Set this before starting the host and relaunch PCSX-Redux from the studio. Keep 3334 if your build blocks Lua from reading environment variables. |

Keep the studio, emulator and browser on the same computer. The studio and video listeners use the local address `127.0.0.1`.

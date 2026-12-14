# SCPH-ROT 3.1.1

Bend a PlayStation game's geometry, swap the textures on a wall, or make a room pulse to the bass. SCPH-ROT is a live glitch studio for the original PlayStation. PCSX-Redux runs the game on your computer while you control the effects from a browser.

**[Download for Windows](https://github.com/dilbertmarlin/scph-rot/releases/latest/download/scph-rot-windows.zip)** · [Release notes](https://github.com/dilbertmarlin/scph-rot/releases/latest) · [Illustrated Wiki](https://github.com/dilbertmarlin/scph-rot/wiki) · [Troubleshooting](https://github.com/dilbertmarlin/scph-rot/wiki/Troubleshooting)

[![Tomb Raider at Croft Manor with palette corruption, live effect pads and the A/B fader](docs/screenshots/game-live.jpg)](https://github.com/dilbertmarlin/scph-rot/wiki/Walkthrough)

## Try it without a game

Two PS1 programs come with the studio. Explore a cabin in the **3D Test Scene** or make moving patterns with **Video Synth**. Both work without a disc.

1. On Windows, install [Node.js 18 or newer](https://nodejs.org/) and extract the ZIP to a folder you can write to.
2. Double-click **`launch.bat`**. The first launch downloads PCSX-Redux. Keep the terminal open while you use [the studio](http://127.0.0.1:3333).
3. Choose **3D Test Scene**. Drag the picture to look at the cabin, click **Wave** and move **Strength** to 55%. Watch the roof ripple.
4. Try **Melt** to make the walls drip. Press **U** to undo the change or **B** for a surprise. Press **P** to save a screenshot.

| [Simple mode](https://github.com/dilbertmarlin/scph-rot/wiki/First-session) | [PS1 Video Synth](https://github.com/dilbertmarlin/scph-rot/wiki/Video-Synth) |
| --- | --- |
| [![Wave bending the cabin in Simple mode](docs/screenshots/simple.jpg)](docs/screenshots/simple.jpg) | [![Julia Bloom with Afterglow and audio controls](docs/screenshots/simple-synth.jpg)](docs/screenshots/simple-synth.jpg) |

## Bring your own game

Choose **Load Game / BIOS**, select your BIOS or OpenBIOS and click **Choose Folder...** to scan for discs. Use your own game images and any retail BIOS you need. Click **Play**, get to a 3D area and **Save Checkpoint** before experimenting. Press **R** to return to that checkpoint.

In **Simple**, each picture replaces the previous quick effect. Switch to **Advanced** under the monitor to combine effects, pick a surface on screen, edit video memory or map a MIDI controller. Save a scene to recall the game and its effects together, or record a performance as a GIF or WebM.

## Choose your platform

| System | Getting started |
| --- | --- |
| [Windows](https://github.com/dilbertmarlin/scph-rot/wiki/Setup#windows) | Use the Windows ZIP and launcher above. |
| [Linux](https://github.com/dilbertmarlin/scph-rot/wiki/Setup#linux) · experimental | Install PCSX-Redux with Lua and web server support. Run `sh launch.sh` from the extracted source. |
| [macOS on Apple Silicon](https://github.com/dilbertmarlin/scph-rot/wiki/Setup#macos) · experimental | Put `PCSX-Redux.app` in Applications and run `sh launch.sh` from the extracted source. |

## Learn more

Follow the [illustrated walkthrough](https://github.com/dilbertmarlin/scph-rot/wiki/Walkthrough) from a clean checkpoint to a recorded performance. The [Wiki](https://github.com/dilbertmarlin/scph-rot/wiki) covers effects, audio routing, memory tools and shortcuts. **Offline**, open `Guide.html` in the extracted folder. Keep the `docs` and `public` folders beside it for the pictures.

Upgrading? [Back up your saves and settings](docs/Updating-and-backups.md) before switching folders.

Built by [dilbertmarlin](https://github.com/dilbertmarlin) with [contributors](https://github.com/dilbertmarlin/scph-rot/graphs/contributors). Thanks to [plmn95](https://github.com/plmn95) for Apple Silicon support. [Report a problem](https://github.com/dilbertmarlin/scph-rot/issues) or see the [development guide](docs/Development.md) to contribute.

[MIT License](LICENSE).

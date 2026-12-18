# SCPH-ROT 3.4.4

Bend a PlayStation game's geometry, swap the textures on a wall, or make a room pulse to the bass. SCPH-ROT is a live glitch studio for the original PlayStation. PCSX-Redux runs the game on your computer while you control the effects from a browser.

**[Download for Windows](https://github.com/dilbertmarlin/scph-rot/releases/latest/download/scph-rot-windows.zip)** · [Release notes](https://github.com/dilbertmarlin/scph-rot/releases/latest) · [Illustrated Wiki](https://github.com/dilbertmarlin/scph-rot/wiki) · [Troubleshooting](https://github.com/dilbertmarlin/scph-rot/wiki/Troubleshooting)

[![Rendered preview of Wave, Melt, Color shift and Shatter on the 3D Test Scene cabin](docs/scph-rot-demo.gif)](https://github.com/dilbertmarlin/scph-rot/wiki/First-session)

*Rendered preview of four quick effects. [See the studio in a game](https://github.com/dilbertmarlin/scph-rot/wiki/Walkthrough).*

## Try it without a game

Two PS1 programs come with the studio. Explore a cabin in the **3D Test Scene** or make moving patterns with **Video Synth**. Both work without a disc.

1. On Windows x64, extract the ZIP to a folder you can write to and double-click **`SCPH-ROT.exe`**.
2. On first launch, approve the download of portable Node.js and PCSX-Redux (about 142 MB). The studio opens in your browser. Keep the launcher running.
3. Choose **3D Test Scene**. Drag the picture to look at the cabin, click **Wave** and move **Strength** to 55%. Watch the roof ripple.
4. Try **Melt** to make the walls drip. Press **U** to undo the change or **B** for a surprise. Press **P** to save a screenshot.

| [Simple mode](https://github.com/dilbertmarlin/scph-rot/wiki/First-session) | [PS1 Video Synth](https://github.com/dilbertmarlin/scph-rot/wiki/Video-Synth) |
| --- | --- |
| [![Wave bending the cabin in Simple mode](docs/screenshots/simple.jpg)](docs/screenshots/simple.jpg) | [![Julia Bloom with Afterglow and audio controls](docs/screenshots/simple-synth.jpg)](docs/screenshots/simple-synth.jpg) |

## Bring your own game

Choose **Load Game / BIOS**, select your BIOS or OpenBIOS and click **Choose Folder...** to scan for discs. Use your own game images and any retail BIOS you need. Click **Play**, get to a 3D area and **Save Checkpoint** before experimenting. Press **R** to return to that checkpoint.

To change a texture in the game, open **Advanced → Studio → Effects → Surfaces → Pick** and click a wall. Choose **[Pixel Sort](https://github.com/dilbertmarlin/scph-rot/wiki/Game-corruption#sort-a-texture)** and click **Sort texture**. Press **U** to undo the edit. For trails on the studio monitor, try **Studio video → Pileup**.

**[Chaos mode](https://github.com/dilbertmarlin/scph-rot/wiki/Effects#chaos-mode)** mixes effects on a timer or to music. Open **Studio → Chaos**, choose **Roll once** and lock a favorite video layer. Its trails keep moving as you reroll the others. Strong effects can flash. Press **K** to stop.

**Want a different result every time?** Save a checkpoint and open **Advanced → Studio → Effects → Instant Effects**. Each press in **Corrupt** or **Sound RAM** rolls a new seed unless you lock it. Turn down the volume. Try **Room fold** with **Pitch steps** in [Tomb Raider](https://github.com/dilbertmarlin/scph-rot/wiki/Game-profiles#tomb-raider) or **Mesh crossover** with **Impact ring** in [Dead or Alive](https://github.com/dilbertmarlin/scph-rot/wiki/Game-profiles#dead-or-alive) on the US discs. [Watch all five game profiles in action](https://github.com/dilbertmarlin/scph-rot/wiki/Game-profiles).

## Help us map more PS1 games

See [which games and discs we've researched](https://github.com/dilbertmarlin/scph-rot/wiki/Game-profiles). Pick a game and one object you'd like to change. Open **Advanced → Laboratory → Research** to preview and copy a prompt for your coding assistant. [Build a profile with an LLM](https://github.com/dilbertmarlin/scph-rot/wiki/Adding-a-game-with-an-LLM), test it in PCSX-Redux and have your assistant draft the [pull request](CONTRIBUTING.md).

## Choose your platform

| System | Getting started |
| --- | --- |
| [Windows](https://github.com/dilbertmarlin/scph-rot/wiki/Setup#windows) | Use the Windows ZIP and launcher above. |
| [Linux](https://github.com/dilbertmarlin/scph-rot/wiki/Setup#linux) · experimental | Install PCSX-Redux with Lua and web server support. Run `sh launch.sh` from the extracted source. |
| [macOS on Apple Silicon](https://github.com/dilbertmarlin/scph-rot/wiki/Setup#macos) · experimental | Put `PCSX-Redux.app` in Applications and run `sh launch.sh` from the extracted source. |

## Learn more

Follow the [illustrated walkthrough](https://github.com/dilbertmarlin/scph-rot/wiki/Walkthrough) from a clean checkpoint to a recorded performance. The [Wiki](https://github.com/dilbertmarlin/scph-rot/wiki) covers effects, audio routing, memory tools and shortcuts. Choose **Help → Illustrated guide** in the studio or open `Guide.html` offline. Keep the `docs` and `public` folders beside it for pictures and video clips.

In **Settings**, check for updates or save a backup before upgrading. Follow the [upgrade guide](docs/Updating-and-backups.md) to check saved macros for duplicate effects or copy saves from 3.1.1 and earlier.

Built by [dilbertmarlin](https://github.com/dilbertmarlin) with [contributors](https://github.com/dilbertmarlin/scph-rot/graphs/contributors). Thanks to [plmn95](https://github.com/plmn95) for Apple Silicon support.

[Report a bug or suggest a feature](https://github.com/dilbertmarlin/scph-rot/issues/new/choose) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

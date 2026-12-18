# Architecture and development

- **PS1 graphics.** Stream the live display over WebSocket at up to 60 FPS and inspect all 1024 × 512 VRAM words. The GPU tools intercept drawing commands for texture pages, palettes, texture coordinates, vertex positions, draw order and blending.
- **Memory and audio.** Edit selected regions, route oscillators and frequency bands, or bend the 24 voices of the PS1 sound processor. Use the [game examples](Game-corruption.md) to try these tools individually.
- **Built-in PS1 software.** PCSX-Redux runs the cabin in `homebrew/scene3d.exe` and Video Synth in `homebrew/synth.exe`. The host uses Node.js built-ins and the browser uses plain HTML, CSS and JavaScript.

## Architecture

```text
Browser Studio UI (http://127.0.0.1:3333)
        │  HTTP REST + 60 FPS WebSocket Video Stream
        ▼
Node.js Host Server (server.js)
        ├── TCP :3334  ◀──▶  PCSX-Redux Lua Bridge (lua/glitch_bridge.lua)
        └── HTTP :8080 ◀──▶  PCSX-Redux WebServer API
```

## Local data and testing

See [Updating and backups](Updating-and-backups.md) for saved data. Run `npm test` for the automated suite. For an isolated UI session without a BIOS or disc, run `node test-support/demo.js 17333`, open [the demo](http://127.0.0.1:17333) and press **Enter** in the terminal when finished. The demo simulates the emulator bridge with a synthetic video feed. The [illustrated walkthrough](Walkthrough.md) shows gameplay in PCSX-Redux.

For the GT2 profile, run `node test-support/demo.js 17333 SCUS_944.55` to inspect the controls on a synthetic feed. If you have LuaJIT, run `luajit test-support/gt2-geometry.lua` from the project root to test deformation, recovery and stale data handling on synthetic PS1 memory. Use a real replay to check the visible result. Test both discs. Combine a body roll with an animated layer, stop the layer and compare the remaining vertices with the roll. Revisit a History entry after several other rolls to check that its source survives.

For [Germs](Game-profiles.md#germs), run `luajit test-support/germs-geometry.lua` for the town model and delayed Undo checks. The same car can load at a different address. Check the model layout and test the reset after a scene change. For the receptionist, compare each section with the original, including the part that should stay unchanged. Test both scenes to check that the wrong controls reject the edit.

`profile-textures.js` checks both the destination and a second unchanged texture on the race or street. When testing a reroll, compare the full region with the result from a fresh checkpoint. Check the neighboring textures and any palettes shared with the HUD.

For [Ape Escape](Game-profiles.md#ape-escape), run `luajit test-support/ape-geometry.lua` for model, seed and Undo checks on synthetic RAM. The demo can show the buttons but lacks the matching game data. The Lua bridge checks the skeleton and the clean model or an exact recent result. `ape-escape.js` checks the opening atlas. `texture-roll.js` selects an active page outside reported framebuffers for the shared texture methods.

For [Tomb Raider](Game-profiles.md#tomb-raider), run `luajit test-support/tr1-geometry.lua` for synthetic room, model, lighting and recovery tests. In a game, compare the three coordinate values per model vertex separately from the fourth value, which can change even while Lara stands still. Try another roll after Undo and check it against the same seed from the checkpoint.

For [Dead or Alive](Game-profiles.md#dead-or-alive), run `luajit test-support/doa-geometry.lua` to check player isolation, model boundaries, slider interaction and Undo on synthetic RAM. The emulator updates the start of each fighter’s main model. Seeded changes skip the first 32 vertices and stop before any array without a verified end. In `doa-texture.js`, two palette checks identify the arena. The floor and wall have independent originals for rerolls.

Run `luajit test-support/sound-ram.lua` for the sound bank checks, including movement sounds at Lara’s Home, strikes in Dead or Alive, five GT2 engine loops and three Germs street samples. The Lua bridge reads the SPU fields from an in-memory PCSX-Redux snapshot. It stages edits to sample blocks in a copy, retains the loop and end markers and keeps the original for Undo. A play test should include hearing a sound before and after two seeds, checking the same seed against the same starting state, then restoring the original.

## Rebuilding the Windows launcher

Use Windows x64 with .NET Framework 4.8 and run `pwsh -File scripts/build-desktop.ps1`. Rebuild `SCPH-ROT.exe` when changing `scripts/Desktop.cs` or its icon. The launcher verifies its pinned downloads before use. Check the upstream builds and update the SHA-256 values together when changing those URLs.

## Rebuilding the PS1 programs (optional)

Both PS1 executables are included. To rebuild them, place **PSn00bSDK 0.24 (win32)** at `toolchain/PSn00bSDK-0.24-win32/` and run `.\homebrew\build.ps1`. Use `-Target synth` or `-Target scene3d` to build either program independently.

## Project layout

| Path | Description |
| --- | --- |
| `server.js` | Local Node.js server, REST API and PCSX-Redux launcher |
| `emulator-process.js` | Check emulator ownership and release the studio's emulator port on restart |
| `video-stream.js` | Assemble incoming PSXF frames for WebSocket streaming |
| `rack.js` | Rack validation, ordered edits, undo and JSON storage |
| `analyze.js` | Memory analysis worker, custom targets and VRAM edits |
| `studio-store.js` | Scene and timeline libraries |
| `profiles.js` | Disc serials, research status, memory targets and presets for each game |
| `public/gpu-effects.js` | GPU effect IDs, game restrictions, pad descriptions, editable controls and preset groups shared by the server and browser |
| `public/gt2-signal.js` | **Studio video** processing for 15-bit frames from games and the 3D Test Scene, plus the separate GT2 texture helpers |
| `public/chaos-effects.js` and `public/chaos.js` | Seeded layer selection and locks, panel controls, timer and beat sync for **Chaos** |
| `lua/glitch_bridge.lua` | PCSX-Redux Lua engine, including GPU hooks, memory and audio effects, GT2 geometry and replay camera controls, undo and rewind |
| `public/` | Studio, Performance, Laboratory, automation and capture UI plus the replay worker |
| `homebrew/` | Native PS1 programs for the cabin (`src/main.c`) and Video Synth (`src/synth.c`), shared GPU setup, build script and prebuilt executables |
| `SCPH-ROT.exe`, `scripts/Desktop.cs`, `scripts/desktop-host.js` | Windows launcher, private Node.js runtime setup and studio shutdown |
| `launch.bat` | Windows terminal launcher for a system installation of Node.js |
| `backup.js`, `public/preferences.js`, `public/maintenance.js` | Backup verification and recovery, portable browser preferences and update checks |
| `launch.sh`, `platform.js` | Linux and macOS launcher, cross-platform paths and desktop integration |
| `disc-identity.js`, `surfaces.js` | Disc recognition, save matching, polygon picking and texture decoding |
| `scripts/setup-emulator.ps1` | Fetches the latest official PCSX-Redux Win64 build into `emulator/` |
| `scripts/Picker.cs` | Native Win32 folder & BIOS file picker source |
| `docs/` and `scripts/build-guide.ps1` | Illustrated guide sources and the builder for the offline manual and GitHub Wiki |

For GT2 model and track formats, see Submaniac’s [Gran Turismo 2 – In-depth file info](https://nenkai.github.io/gt-modding-hub/ps1/gt2/documents/Gran_Turismo_2_files_full_documentation.pdf#page=16) (PDF, pp. 15–17 and 23–28). Check how the game loads each structure in PCSX-Redux before using it as a target. See [our replay observations](Game-profiles.md#gran-turismo-2).

## Documentation changes

Keep the quick start in `README.md`. Edit the detailed instructions in `docs/` and list each Markdown chapter once in `docs/Home.md`. Review the screenshots when a control changes. Readers only need a browser to open the offline guide.

1. Run `npm run docs:build` with PowerShell 7. It reads the version from `package.json`, updates the README heading and builds `Guide.html` and the Wiki pages in `dist/wiki/`.
2. Run `npm run docs:check` to compare those files with the sources, then `npm test` to check the links, chapter text and illustrations. Look through the rendered guide before committing.
3. For a release, review changes in the separate Wiki repository before copying in the generated pages and sidebar. Run `npm run docs:check -- -WikiPath dist/wiki-git` with the path to the Wiki checkout to verify it. These commands leave publication to the maintainer.

## Check the Windows ZIP

After committing your changes, run `npm run release:check -- --wiki dist/wiki-git` to compare the packaged guide with your staged Wiki. The command builds a ZIP from the current Git commit, checks its contents and runs the documentation checks and tests in a fresh extraction. Windows CI runs the same check with a temporary Wiki generated from the commit.

On success, the command writes `dist/scph-rot-windows.zip` and prints the commit and SHA-256 checksum. If the check fails, an older ZIP may still be there. Verify the guide and studio from the successful build before publishing.

See [Contributing](https://github.com/dilbertmarlin/scph-rot/blob/main/CONTRIBUTING.md) and the [roadmap](https://github.com/dilbertmarlin/scph-rot/blob/main/ROADMAP.md). When reporting a bug, include your operating system, launcher, any known Node.js and PCSX-Redux versions, and the shortest steps that reproduce it. [Open an issue](https://github.com/dilbertmarlin/scph-rot/issues) or send a pull request with a focused change and the results of `npm test`. Do not attach games, BIOS files or personal saves.

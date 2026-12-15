# SCPH-ROT roadmap

Our next goal is to make it easier to research a PS1 game and contribute a working profile. See the [release notes](https://github.com/dilbertmarlin/scph-rot/releases) for what already ships.

## Test Gran Turismo 2 beyond the Shelby replay

Try one [PS1 geometry preset](docs/Effects.md#gran-turismo-2) on another car or track. Record the disc, replay shot and what happens after a camera cut, bypass and checkpoint reload. For **Crane Drop**, note where scenery blocks the view.

Under **VRAM**, check which textures **Body Static** and **Zebra Road** change in other races. Try a different starting grid and record whether [GT2 Bank A and GT2 Bank B](docs/Game-profiles.md#gran-turismo-2) follow the car, its grid position or the order in which the cars load.

## Test more disc editions

Try one of the [Tomb Raider and Dead or Alive editions that still need testing](docs/Game-profiles.md). In **Advanced → Laboratory → Research**, copy the notes for your disc. Record the scene, disc revision if known, the effect you tried and whether the result repeated after a reload.

## Contribute another game

Pick one object in a repeatable scene. [Investigate a game with an LLM](docs/Adding-a-game-with-an-LLM.md), check the effect after reloading, and document how to undo it.

Send working code in a [pull request](CONTRIBUTING.md). If you need a collaborator, [share a research report](https://github.com/dilbertmarlin/scph-rot/issues/new?template=game_profile.md) with your observations and the next test to try.

## Test the desktop experience on Linux and macOS

The [automated tests](https://github.com/dilbertmarlin/scph-rot/actions/workflows/ci.yml) run on Windows, Linux and macOS. We still need hands-on reports from Linux and Apple Silicon Macs. Follow the [setup guide](docs/Setup.md) on a fresh installation. Check the folder picker, try **Wave** on the cabin, reload a checkpoint after restarting and try **Demo Beat** in Video Synth. Include your OS, processor, browser and PCSX-Redux build in a [bug report](https://github.com/dilbertmarlin/scph-rot/issues/new?template=bug_report.yml) if something fails.

## Automate release checks

Build the Windows ZIP from the merged commit, test a clean extraction and compare the README, Wiki and offline guide before publication. Keep the final release approval with the maintainer.

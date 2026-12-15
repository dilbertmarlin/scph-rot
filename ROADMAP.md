# SCPH-ROT roadmap

Our next goal is to make it easier to research a PS1 game and contribute a working profile. See the [release notes](https://github.com/dilbertmarlin/scph-rot/releases) for what already ships.

## Test more disc editions

Start with the [Tomb Raider and Dead or Alive editions that still need testing](docs/Game-profiles.md). In **Advanced → Laboratory → Research**, copy the notes for your disc. Try one effect in PCSX-Redux and repeat it after reloading a checkpoint. Record the scene, disc revision if known, what changed and whether **Reset to Clean** restored the scene.

Use those reports to show which effects players have reproduced on each edition. A matching serial alone only tells us which profile the studio selects.

## Add a fourth game profile

Pick one object in a repeatable scene. Can you change the grandstands in a racing game while leaving the car alone? [Investigate a game with an LLM](docs/Adding-a-game-with-an-LLM.md), check the effect after reloading, and document how to undo it.

Send working code in a [pull request](CONTRIBUTING.md). If you need a collaborator, [share a research report](https://github.com/dilbertmarlin/scph-rot/issues/new?template=game_profile.md) with your observations and the next test to try.

## Test the desktop experience on Linux and macOS

The [automated tests](https://github.com/dilbertmarlin/scph-rot/actions/workflows/ci.yml) run on Windows, Linux and macOS. We still need hands-on reports from Linux and Apple Silicon Macs. Follow the [setup guide](docs/Setup.md) on a fresh installation. Check the folder picker, try **Wave** on the cabin, reload a checkpoint after restarting and try **Demo Beat** in Video Synth. Include your OS, processor, browser and PCSX-Redux build in a [bug report](https://github.com/dilbertmarlin/scph-rot/issues/new?template=bug_report.yml) if something fails.

## Automate release checks

Build the Windows ZIP from the merged commit, test a clean extraction and compare the README, Wiki and offline guide before publication. Keep the final release approval with the maintainer.

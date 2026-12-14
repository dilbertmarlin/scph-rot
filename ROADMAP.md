# SCPH-ROT roadmap

These are areas where contributions would help. Priorities can change with testing and feedback. See the [release notes](https://github.com/dilbertmarlin/scph-rot/releases) for what already ships.

## Check pull requests on all three platforms

[Issue #3](https://github.com/dilbertmarlin/scph-rot/issues/3) proposes running `npm test` on Windows, Linux and macOS for each pull request. The goal is to see a separate result for each system so contributors can spot a platform regression before merging. Check the discussion before starting a workflow of your own.

## Verify experimental desktop support

Hands-on reports help cover what the automated tests can’t see. On Linux and Apple Silicon, try the [setup guide](docs/Setup.md) on a fresh installation. Check whether the folder picker opens, the cabin responds to **Wave**, a checkpoint survives a restart and Video Synth responds to **Demo Beat**. Include your OS, processor, browser and PCSX-Redux build in a report.

## Expand game profile coverage

Check the [games we've mapped](docs/Game-profiles.md) and help verify another disc edition, or [use an LLM to investigate a new game](docs/Adding-a-game-with-an-LLM.md). Start with one object you can isolate in a repeatable scene. Submit the profile in a pull request. If you need a collaborator, [share your assistant's research report](https://github.com/dilbertmarlin/scph-rot/issues/new?template=game_profile.md).

See [Contributing](CONTRIBUTING.md) for issue forms and local test instructions.

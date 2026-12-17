# Contributing to SCPH-ROT

You can help by reproducing a bug, correcting a guide, testing a platform or sending a focused code change. Start with the [roadmap](ROADMAP.md) and [open issues](https://github.com/dilbertmarlin/scph-rot/issues) to see where someone is already working.

## Reverse engineer a game with an LLM

Choose one object in a game you know. Check the [game profiles](docs/Game-profiles.md). Our [LLM guide](docs/Adding-a-game-with-an-LLM.md) includes starter prompts and traces a Tomb Raider preset from the studio to the emulator.

You can contribute a repeatable observation, test a different disc revision or implement a control. Share what you saw in PCSX-Redux separately from what the model suggested. Keep raw game data out of AI chats and submissions.

For a new profile, add the tested serial and controls to `profiles.js`, cover matching and unrelated discs in `test/disc-identity.test.js`, and document the evidence and limitations in [Game profiles and research](docs/Game-profiles.md).

**Send working code directly as a pull request.** Ask your assistant to complete the [game profile report](.github/ISSUE_TEMPLATE/game_profile.md) from your observations, code changes and test results. Review its draft and use it as the pull request description. If you only have partial findings and want another contributor's help, use the same draft in a [research issue](https://github.com/dilbertmarlin/scph-rot/issues/new?template=game_profile.md) instead.

## Report a problem or suggest a change

- [Report a bug](https://github.com/dilbertmarlin/scph-rot/issues/new?template=bug_report.yml) with the shortest steps that trigger it. If a game fails, try **3D Test Scene** too. That helps separate game-specific problems from launcher or emulator problems.
- [Suggest a feature](https://github.com/dilbertmarlin/scph-rot/issues/new?template=feature_request.yml) with an example of what you want to do. For a larger change, discussing the idea before writing code can save you time.

Issues and pull requests are public. Crop screenshots and remove personal paths, usernames and private data from logs. Keep disc images, BIOS files, saves, memory dumps, backups, local settings, the emulator and the SDK out of submissions.

## Test a change

Fork the repository, clone your fork and create a branch from the latest `main`. Run these commands in the project folder with Node.js 18 or newer. The tests use Node’s built-in modules and run without a game, BIOS or emulator.

```sh
npm test
git diff --check
```

For a browser change, run `node test-support/demo.js 17333`, open [the local demo](http://127.0.0.1:17333) and press **Enter** in the terminal when finished. The demo simulates the video feed and emulator connection.

For changes to the launcher, Lua bridge or PS1 programs, follow [Setup](docs/Setup.md) and check the affected path in PCSX-Redux when possible. Try **3D Test Scene → Wave → Undo** or **Video Synth → Julia Bloom → Afterglow**. Back up any [local data](docs/Updating-and-backups.md) you need before testing. See [Development](docs/Development.md) for the project layout and PS1 build steps.

## Update the guides

Keep the first session in [README.md](README.md) short. Edit the detailed instructions in `docs/*.md`, list each chapter once in [docs/Home.md](docs/Home.md) and update screenshots when a control changes. These files supply both the Wiki and the offline guide.

With PowerShell 7 available as `pwsh`, run the following in the project folder.

```sh
npm run docs:build
npm run docs:check
npm test
```

Open `Guide.html` in a browser with the studio stopped. Follow the changed links and check the pictures. Include the edited sources, illustrations and rebuilt `Guide.html` in your pull request. The maintainer publishes the generated Wiki pages from `dist/wiki/` alongside the release.

## Check the Windows release ZIP

Run `npm run release:check` from the project folder with Git, PowerShell 7 (`pwsh`) and either `tar.exe` on Windows or `unzip` on macOS and Linux. The command packages **committed HEAD only**. Staged, unstaged and untracked changes stay out of the ZIP.

The check validates the archive paths and required files, then runs `docs:check` and `npm test` in a fresh extraction. By default it generates a comparison Wiki in a separate temporary copy. To check a staged Wiki checkout instead, run `npm run release:check -- --wiki dist/wiki-git`. Both checks leave the extracted guide and staged Wiki unchanged.

On success the command writes `dist/scph-rot-windows.zip` and prints the commit and ZIP SHA-256. A previous ZIP may remain after a failed check. Manual guide and studio checks, release approval and publishing remain separate steps in the [release checklist](AGENTS.md).

## Open a pull request

Keep one change per pull request. Link a related issue if one exists and explain what changes for the user. Include a regression test for a fix when practical. Report which tests passed, which platforms you tried and what remains unverified. For a visual change, a cropped before-and-after example from the cabin or synth helps reviewers compare the results.

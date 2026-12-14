# Publishing SCPH-ROT

## Game profile contributions

When helping a contributor research or add a PS1 game profile, prepare the submission for them. Read `.github/ISSUE_TEMPLATE/game_profile.md` and fill in its Markdown body from the actual diff, test output and observations the contributor supplied. Follow the instructions in the template. Return a suggested title and a complete pull request description for working code, or an issue draft for partial findings. A separate issue is optional. Leave unknowns explicit and let the contributor review the draft before posting anything. See `docs/Adding-a-game-with-an-LLM.md` for the research workflow.

## Release process

For every update to `main`, review the README, Wiki and offline guide together. Keep the latest GitHub release in sync with program updates. Ask for approval for the main push, Wiki push, tag and release together. Wait for approval before publishing. A prior release's approval covers only that release.

Use small version increments. Default to the next patch for refinements and fixes, and group new capabilities into minor releases. Keep the current major version unless the user explicitly requests a major release.

## Before asking for approval

1. Compare changes since the last public release with the quick start, features, platform information, controls, screenshots, troubleshooting and upgrade instructions. Update affected prose and pictures. Keep `README.md` short, with working links to the latest Windows ZIP, release notes and Wiki, plus instructions to open `Guide.html`. Put detailed changes in `docs/*.md` and list each chapter once in `docs/Home.md`. These files supply both manuals.
2. Set the release version in `package.json`. Run `npm run docs:build` with PowerShell 7 to update the README heading, `Guide.html` and the Wiki pages and sidebar in `dist/wiki/`. Run `npm run docs:check` and `npm test`. Review the rendered guide and the diff. Commit the sources, illustrations, README and generated guide locally.
3. Fetch the separate Wiki repository at `https://github.com/dilbertmarlin/scph-rot.wiki.git` into a clean checkout such as `dist/wiki-git`. Review any independent Wiki edits and bring them into the Markdown sources before rebuilding. Copy the generated pages including `_Sidebar.md` into that checkout. Resolve obsolete pages explicitly and preserve unrelated work. Review the Wiki diff, run `npm run docs:check -- -WikiPath dist/wiki-git`, and commit the matching Wiki locally. Never force-push.
4. Rebuild `SCPH-ROT.exe` with `pwsh -File scripts/build-desktop.ps1` before committing changes to its source or icon. Build `scph-rot-windows.zip` with `git archive` from the exact release commit under a versioned folder. Check both PS1 executables, `SCPH-ROT.exe`, terminal launchers, Lua bridge, `Guide.html`, stylesheet, chapters and illustrations. Exclude local settings, backups, saves, game images, BIOS files, the downloaded runtime, the emulator and the SDK.
5. From a clean extraction, run `npm test` and `npm run docs:check -- -WikiPath <absolute-path-to-staged-Wiki>`. Open the offline guide and verify its chapter links and images without the studio running. Check the studio and record the archive's SHA-256. Fix any drift and repeat before publishing.

## After approval

1. Push the approved main commit and matching tag, then the reviewed Wiki commit to the Wiki's default branch. Wiki image links use the release tag. Publish the tested ZIP with changes, upgrade notes, guide links and checksum. Preserve older releases.
2. Verify the remote main, tag and Wiki revisions, latest release status, README download checksum, rendered Wiki navigation and tagged images. Confirm the published Wiki matches the extracted guide sources with `docs:check` against a clean checkout of the published Wiki. Report any incomplete step.

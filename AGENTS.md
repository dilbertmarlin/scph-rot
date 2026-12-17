# Publishing SCPH-ROT

## Maintainer updates

Use a pull request for our own updates to `main`, including documentation, CI and maintenance changes.

1. Fetch `origin/main` and start a focused `codex/<topic>` branch from it. Review the README, Wiki and offline guide together. For program updates, prepare the release on this branch as described below.
2. Review the diff, run `git diff --check`, `npm test` and `npm run docs:check`, then commit locally.
3. Ask for approval before pushing the branch and opening a draft pull request against `main`. Summarize the changes, test results and any gaps in the PR. Get approval for further pushes unless already covered.
4. Wait for the Windows, Linux and macOS tests in the [CI workflow](.github/workflows/ci.yml) to pass on the latest PR commit. Investigate missing or failed checks. After any new commit, review the diff and check all three results again.
5. Get explicit approval to merge the tested revision unless the user already authorized that merge. For a release, request the merge, Wiki push, tag and GitHub release together. Mark the PR ready and merge only the reviewed revision.
6. Verify the merged commit on `main` and its automatic CI run. For releases, complete the publishing steps below after all three platforms pass.

Reserve direct pushes to `main` and administrator overrides for emergencies or minor administrative fixes. Use either only with explicit approval for that exception. Never force-push.

## Game corruption effects

New game corruption effects must change data the emulated game uses, such as texture data in VRAM, game state in RAM or PS1 drawing commands. Do not simulate corruption by filtering the finished frame or drawing a browser overlay.

## Game profile contributions

When helping a contributor research or add a PS1 game profile, prepare the submission for them. Read `.github/ISSUE_TEMPLATE/game_profile.md` and fill in its Markdown body from the actual diff, test output and observations the contributor supplied. Follow the instructions in the template. Return a suggested title and a complete pull request description for working code, or an issue draft for partial findings. A separate issue is optional. Leave unknowns explicit and let the contributor review the draft before posting anything. See `docs/Adding-a-game-with-an-LLM.md` for the research workflow.

## Release process

Keep the latest GitHub release in sync with program updates. Changes limited to CI or repository administration need no version bump or release. A prior release's approval covers only that release.

Use small version increments. Default to the next patch for fixes, refinements and individual game profiles, including new presets and controls specific to that game. Reserve minor releases for broader studio features or substantial groups of changes. Keep the current major version unless the user explicitly requests a major release.

### Prepare the release on the branch

1. Compare changes since the last public release with the quick start, features, platform information, controls, screenshots, troubleshooting and upgrade instructions. Update affected prose and pictures. Keep `README.md` short, with working links to the latest Windows ZIP, release notes and Wiki, plus instructions to open `Guide.html`. Put detailed changes in `docs/*.md` and list each chapter once in `docs/Home.md`. These files supply both manuals.
2. Fetch the separate Wiki repository at `https://github.com/dilbertmarlin/scph-rot.wiki.git` into a clean checkout such as `dist/wiki-git`. Review any independent Wiki edits and bring them into the Markdown sources before rebuilding.
3. Set the release version in `package.json`. Run `npm run docs:build` with PowerShell 7 to update the README heading, `Guide.html` and the Wiki pages and sidebar in `dist/wiki/`. Review the rendered guide. Rebuild `SCPH-ROT.exe` with `pwsh -File scripts/build-desktop.ps1` before committing changes to its source or icon. Run the local checks above and commit the sources, illustrations, README and generated guide on the branch.
4. Copy the generated Wiki pages including `_Sidebar.md` into the Wiki checkout. Resolve obsolete pages explicitly and preserve unrelated work. Review the Wiki diff, run `npm run docs:check -- -WikiPath dist/wiki-git`, and commit the matching Wiki locally.
5. Build a candidate `scph-rot-windows.zip` with `git archive` from the branch commit under a versioned folder. Check both PS1 executables, `SCPH-ROT.exe`, terminal launchers, Lua bridge, `Guide.html`, stylesheet, chapters and illustrations. Exclude local settings, backups, saves, game images, BIOS files, the downloaded runtime, the emulator and the SDK.
6. From a clean extraction, run `npm test` and `npm run docs:check -- -WikiPath <absolute-path-to-staged-Wiki>`. Open the offline guide and verify its chapter links and images without the studio running. Check the studio and record the archive's SHA-256. Fix any drift and repeat before publishing.

### Publish after approval and merge

1. Verify the merged files match the reviewed release. Rebuild the ZIP from the exact merged commit, repeat the archive and clean extraction checks above, and calculate the final ZIP's SHA-256. Stop if the contents differ unexpectedly or a check fails.
2. Tag that merged commit and push the tag, then push the reviewed Wiki commit to the Wiki's default branch. Wiki image links use the release tag. Publish the tested ZIP with changes, upgrade notes, guide links and the final checksum. Preserve older releases.
3. Verify the remote main, tag and Wiki revisions, latest release status, README download checksum, rendered Wiki navigation and tagged images. Confirm the published Wiki matches the extracted guide sources with `docs:check` against a clean checkout of the published Wiki. Report any incomplete step.

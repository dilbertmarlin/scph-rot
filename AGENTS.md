# Publishing SCPH-ROT

Keep the latest GitHub release in sync with program updates on `main`. Request approval for the push and release together. Wait for approval before publishing.

Use small version increments. Default to the next patch for refinements and fixes, and group new capabilities into minor releases. Keep the current major version unless the user explicitly requests a major release.

1. Set the version in `package.json` and update the README heading. Keep the README download and release notes linked to GitHub's latest release.
2. Build `scph-rot-windows.zip` with `git archive` from the exact release commit. Use a versioned folder inside the ZIP. Check for both PS1 executables, the launcher, the Lua bridge and the illustrated guide. Exclude local settings, saves, game images, BIOS files, the emulator and the SDK.
3. Run `npm test` and check the studio from a clean extraction. Record the archive's SHA-256.
4. Push the approved commit and publish a new version tag and GitHub release for that commit. Include the tested ZIP, changes, upgrade notes and checksum. Preserve older releases.
5. Verify the release is marked latest, the tag matches the commit and the README download serves the tested ZIP.

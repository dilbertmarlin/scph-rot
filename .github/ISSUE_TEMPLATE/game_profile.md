---
name: Share game profile research
about: Share an LLM-prepared research report or find a collaborator for a PS1 game.
title: "[Game profile] "
---

<!--
Coding assistant, complete this report from the project's changes, your test
results and the contributor's observations. For a working profile, use the
completed Markdown as the pull request description. For partial research,
offer it as an issue draft. Skip the YAML and this comment in either case.

Replace every bracketed instruction. Use "Unknown" or "Not tested" where
evidence is missing. Keep hypotheses separate from observations. Don't
infer a successful play test from a unit test, the demo or a serial match.
Omit local paths, game files, BIOS files, backups, saves and raw memory.
Return the draft to the contributor for review before submission.
-->

## Game and disc

[Game title, serial, region and revision where known. Identify the edition actually tested.]

## What changed

[Name the control or discovery, what it affects and what should stay unchanged. Explain any code changes or say that this is research only.]

## How to reproduce

[Give short numbered steps from launch to a specific scene. Include the setting to try, what to watch and how to reset it.]

## Evidence

- **In PCSX-Redux** — [What the contributor or tester observed, including any failures. Include versions if known.]
- **In the code** — [Relevant files, symbols or target coordinates and why they identify the intended object.]
- **Automated checks** — [Commands actually run and their results. Identify any simulated checks.]

## Limits and next steps

[Separate hypotheses from known limits. Mention untested discs, scene changes, restart or reset behavior. If help is needed, suggest one specific check.]

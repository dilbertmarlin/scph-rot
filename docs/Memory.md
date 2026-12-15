# RAM and video memory

Save a checkpoint and a named bookmark before writing to memory. You can inspect data without changing it.

## Find a target

**Find RAM by movement.** In **Laboratory → Discover**, expand **Find RAM by movement**. With the game running, stand still and click **1. Sample idle**. Click **2. Sample action** and turn or walk when prompted. Repeat the action pass to keep only addresses that changed on every pass and stayed quiet at idle. The **Activity** list ranks candidate ranges. **Inspect** or **Save** a result before using it as a RAM target. Animation and timers can still cause false matches.

[![Video Memory showing the screen buffers, color palettes and texture pages alongside the Tomb Raider RAM activity scan](screenshots/game-discover.jpg)](screenshots/game-discover.jpg)

Open **Laboratory → Discover → Scan game** during movement. Each block in the heatmap covers 4 KiB of main memory. Brighter blocks changed more during the scan. Use **Textures**, **Geometry**, **Lighting** and **Activity** to narrow the results. A busy block might hold a timer, animation or drawing commands. Scan results are clues, and the same address can serve a different purpose after a level change.

To investigate a promising target with a coding assistant, open **Laboratory → Research**. You can [copy the coordinates and a starter prompt](Adding-a-game-with-an-LLM.md) without sharing the contents of memory.

## Edit a texture

[![VRAM editor with a 256 by 256 selection starting at 448, 0, brush controls, Invert and Undo write](screenshots/game-vram.jpg)](screenshots/game-vram.jpg)

In **Video Memory**, drag a small rectangle and choose **Laboratory → VRAM → Read selection**. Paint, Shift-click to sample a color, or try **Invert**. Edits stay in the preview until **Write changes**. **Undo write** reverses that write.

The VRAM preview interprets raw words as 15-bit color. Indexed textures often look like noise because the GPU uses a separate palette to draw them. **Target VRAM** passes the region to Studio. Stop any live texture loop or image pin before switching regions. **Profile** keeps saved game targets separate from synth targets.

## Inspect a range of RAM

1. Click a heatmap block or **Inspect** a RAM result. In **RAM**, turn on **Live · 2 Hz**. Move, then stand still. Amber bytes changed between reads.
2. Click **Use readout** to match the range to the displayed bytes. Narrow the start and end if needed. Name the range and choose **Save target** to keep it in **Profile**.
3. To experiment, save a checkpoint and turn **Auto-Loop** off. Click **Target RAM**, then return to **Studio → Effects → Glitch & Warp**. Choose **Bend Shapes**, lower **Glitch Strength** to **Subtle**, and click **Corrupt Shapes** once.

**Target RAM** only selects the range. Applying an effect to arbitrary RAM can freeze the game or change its state. Keep a named save and avoid saving in-game while experimenting.

For indexed textures, start with [picking a surface](Game-corruption.md#pick-a-surface-on-screen). For buffer addresses in the synth, see [Video Synth](Video-Synth.md#inspect-synth-video-memory).

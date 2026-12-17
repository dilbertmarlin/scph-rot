# Workspaces

Select **Advanced** below the monitor to see all three workspaces. Each workspace remembers the last tab you used while the studio stays open. The monitor, capture tools and recovery buttons stay in place when you switch.

| Workspace | Tools |
| --- | --- |
| **Studio** | Shape the picture in **Effects** and **Synth**. Use [Chaos](Effects.md#chaos-mode) to remix a game on a timer or beat. Save looks in **Scenes**, create variations in **Evolution** and record controls in **Timeline**. |
| **Performance** | Play effect pads and eight macros in **Live**. Store and blend looks in **A/B Mix**. Map a controller in **MIDI**. |
| **Laboratory** | Scan the current game or synth in **Discover**. Inspect **RAM** and **VRAM** and manage saved targets in **Profile**. The synth keeps its own targets separate from the cabin. |

On a narrow window the workspaces move below the monitor. Scroll down to reach the tools. On a wide window, drag the divider to resize the monitor or double-click it to reset.

## Live performance and MIDI

**Live.** Star presets in **Studio → Effects** to choose your pads. The same mix fader appears in **Performance → Live** once both A/B slots are filled.

**Macros.** Each of the eight sliders controls one setting. **↻** follows the active controls, so adding or bypassing a layer can change what a slider does. Choose a control by name to keep the slider assigned to it during bypass. [See how Total Wreck uses all eight sliders](Effects.md#gran-turismo-2).

**Two copies of the same effect.** In Gran Turismo 2, stack **Accordion Body** twice. Assign one slider to **speed** and another to **speed (2)**. Bypass the first copy in the Active Signal Rack. Its slider shows **Offline** and ignores MIDI input. The second slider still controls the second copy. Click **BYP** to bring the first copy and its slider back. If you delete or reorder copies, check the assignments again.

**MIDI.** Go to **Performance → MIDI → Connect MIDI**, choose a macro, pad or the A/B fader, click **Learn**, then move a CC knob or play a note. Leaving the tab cancels Learn. Existing mappings keep working. Web MIDI requires a compatible browser and permission.

## Restore a recent edit or audition variations

**Studio → Scenes → Corruption history** keeps up to 12 temporary PS1 snapshots with thumbnails. Use **Keep frame** or leave **Auto-capture after edits** on. Restoring a frame replaces the current undo stack. Save a scene before switching programs or reloading the browser if you want to keep it.

[![Nine frame captures rendered by the PS1 in Evolution, with the original two-layer synth restored](screenshots/evolution-live.jpg)](screenshots/evolution-live.jpg)

In **Studio → Evolution**, choose **Capture parent** with the PS1 running. Evolution briefly takes over the emulator, restores the same starting state between variations, then returns to it. Keep the RAM loop and image pin off while rendering. Click a preview to apply its settings. **Lock parameters** preserves selected controls when you choose **Generate 9**.

## What should I save?

| I want to keep… | Use | What comes back |
| --- | --- | --- |
| A quick way out of a bad edit | **Save Checkpoint** | The current recovery point for **Reset to Clean**. |
| A spot in the game | **Save States → Save Current Spot** | A named PS1 bookmark with a thumbnail. |
| A combination of effects | **Circuit Lab → Glitch Recipes** | Rack modules, hardware settings, live feeds, bypass state and HUD exclusions. |
| The game and the look together | **Studio → Scenes** | A bookmark, rack, camera, sliders, frequency bands, target, pinned image and seed. Keep referenced RAM dumps. Reconnect songs and microphones after recall. Deleting a scene leaves its bookmark intact. |
| A sequence of edits | **Studio → Timeline** | Up to ten minutes or about 18,000 events. Recall a scene first if you need the same starting position. |
| The actual pixels | **Capture** | A screenshot, replay, GIF or video file. |

To record pixels and sound together, see [Capture](Capture.md). For a step-by-step mix, see the [walkthrough](Walkthrough.md).

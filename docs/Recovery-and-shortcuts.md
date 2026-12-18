# Recovery and shortcuts

## Get back to a playable state

| What happened | First thing to try |
| --- | --- |
| Chaos keeps changing the picture | Choose **Pause auto** to hold this mix or **Clear Chaos** to remove just its layers, including locked ones. **Undo** brings back the previous rack. |
| The last effect went too far | **Undo (U)** reverses a rack edit, grouped preset or one-shot texture effect. In the VRAM editor use **Undo write** for the last direct write. |
| A loop is still corrupting the game | **Stop All (K)** ends active effects, timeline playback and external audio. It clears rack undo history and can leave previously written bytes in memory. Video Synth keeps drawing the current pattern. A recording using the stopped audio source finishes automatically. |
| The game just went wrong | **Rewind 3s** tries a recent game state. Use **Reset to Clean (R)** for the checkpoint or load a named save for a specific location. |
| The emulator froze or crashed | Give Auto-Rescue time to respond if enabled. If recovery fails, reopen the game and load a known good bookmark. Keep normal game saves backed up. |

**Clean Checkpoint Saved** means you can press **R** while the emulator is still running. **Checkpoint on disk** means a disk copy is available. Moving a slider or applying another effect keeps your existing checkpoint even if only one copy succeeded. To replace it, return to a scene you want to keep and choose **Save Checkpoint**.

## Keyboard controls

Change these defaults in **Settings**. Keyboard Play keeps **Z** for the PS1 Square button.

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| U | Undo | R | Reset to Clean |
| B | Surprise me in Simple, corrupt shapes or synth in Advanced | F | Expand preview |
| P | Save PNG | L | Save replay |
| V | Start or stop video | K | Stop All |
| T | Start or finish a take in Advanced | Y | Play or stop a take in Advanced |

In Simple, **T** and **Y** open the Timeline so you can see the controls before recording or playing a take.

If the studio cannot reconnect, see [Troubleshooting](Troubleshooting.md).

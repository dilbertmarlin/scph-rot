# Illustrated walkthrough

Choose **Advanced** below the monitor to follow one session from a clean checkpoint to a recorded performance. The screenshots show *Tomb Raider* at Croft Manor running in PCSX-Redux. You can follow along with another disc in a textured 3D room. The game-specific sliders and memory map will vary. Click any image for the full view.

## 1. Save a checkpoint and try your first effect

After **Play**, get past the menus and stand somewhere with distinct surfaces. Click **Save Checkpoint** below the monitor. Look for **Checkpoint on disk** in the status bar. For a spot you want to keep across sessions, use **Save States → My Save States → Save Current Spot** as well.

| Before · clean checkpoint | After · TPage VRAM Hijack |
| --- | --- |
| [![Clean wood panels, rug and twin windows at Croft Manor with the Tomb Raider controls visible](screenshots/game-checkpoint.jpg)](screenshots/game-checkpoint.jpg) | [![The same room with fragments of other textures across the windows, rug and ceiling](screenshots/game-hijack.jpg)](screenshots/game-hijack.jpg) |

In **Studio → Effects → Instant Effects**, click **TPage VRAM Hijack**. Watch the window frames and rug. The game still draws the same polygons, but some now sample different pages of video memory. Press **U** to compare with the original, then reapply the preset if you undid it.

## 2. Build a two-effect stack

Leave **Stack** checked and click **UV Barcode Tear**. The second effect stretches the borrowed textures into bands. Open **Circuit Lab** in the same Effects panel and scroll to **Active Signal Rack**. Click **ON** beside one effect to bypass it, then **BYP** to bring it back. Adjust **Strength** and **Speed** independently.

| Save the effect chain | Save the playable moment |
| --- | --- |
| [![TPage VRAM Hijack and UV Barcode Tear in the rack above the saved Torn wallpaper recipe](screenshots/game-rack.jpg)](screenshots/game-rack.jpg) | [![Scenes library showing the Croft Manor bookmark and its Recall and A and B buttons](screenshots/game-scene.jpg)](screenshots/game-scene.jpg) |
| Under **Glitch Recipes**, name the chain and click **Save**. Later, **Stack** adds it to the rack and **Replace** loads it on its own. | In **Studio → Scenes**, enter a name and click **Save scene**. **Recall** loads the game bookmark and the controls together. |

## 3. Find a variation and mix it live

| Audition nine variations | Blend the original and the variation |
| --- | --- |
| [![Evolution showing Live 1 on the running game alongside eight more variations](screenshots/evolution.jpg)](screenshots/evolution.jpg) | [![A saved Croft Manor scene and a live variation mixed at 50/50 while Timeline records](screenshots/game-mix.jpg)](screenshots/game-mix.jpg) |
| Go to **Studio → Evolution → Capture parent**. Wait for nine PS1 frames to render. Select **Try 1** to apply its settings. **Restore parent** goes back to the original settings. | With the variation active, choose **Performance → A/B Mix → Set B**. In **Studio → Scenes**, click **→ A** on the scene from step 2. Return to **A/B Mix**, click **Play A** and drag toward B. |

Sending a scene to a slot copies its controls without jumping back to its saved position. The fader interpolates shared settings. Switches change halfway through. For a more predictable variation, use **Lock parameters** before **Generate 9**.

## 4. Perform, record and recover

Press **T** to start recording controls. Move the fader, switch to **Performance → Live** and hit **CLUT Memory Rot** to change which palettes the game reads. Press **T** again to finish. The **REC** indicator opens Timeline from any workspace.

| Keep an editable performance | Export a clip |
| --- | --- |
| [![Timeline showing an eight-second take with seven events and the saved take below it](screenshots/game-timeline.jpg)](screenshots/game-timeline.jpg) | [![Capture dialog with a 15-second game replay buffered and a five-second GIF selected](screenshots/capture.jpg)](screenshots/capture.jpg) |
| Open **Studio → Timeline**, name the take and click **Save take**. Press **Y** to play or stop it. **Loop** repeats the control moves from the current game position. | Click **Capture...** below the monitor. Check the buffered time, choose a length and click **Save replay · WebM** or **Save animated GIF**. |

Press **L** to save a replay immediately while the moment is still in the buffer. When you're done, **Reset to Clean** returns to your checkpoint. For a single unwanted edit, try **Undo** first. **Stop All** clears the rack's undo history.

For the differences between recipes, bookmarks and scenes, see [Workspaces](Workspaces.md). For audio and longer videos, see [Capture](Capture.md).

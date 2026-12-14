# PS1 Video Synth

Choose **Video Synth** on the title screen, then **Demo Beat** for a 128 BPM pulse. If another program is running, save your progress and choose **Load Game / BIOS → Video Synth**. Confirm to replace the current PS1 session. In **Simple**, select **Julia Bloom** under **Visual pattern**, then try **Afterglow**. Drag on the monitor to change the shape and color.

[![Julia Bloom in Simple mode with Afterglow, pattern selector and audio controls](screenshots/simple-synth.jpg)](screenshots/simple-synth.jpg)

The six synth effects adjust the same faders you see in **Advanced → Studio → Effects**. Choosing a tile replaces the manual fader mix. **Clear** zeros those faders and leaves audio routing in place. **Undo** brings the mix back.

Choose **Advanced → Studio → Synth**, then **Originals** or **Fractals & video** to browse eleven patterns.

[![Crystal Grove with the six synth patterns and live Demo Beat levels](screenshots/synth.jpg)](screenshots/synth.jpg)

Video Synth boots its own PS1 program, `homebrew/synth.exe`. It draws the geometry, shading, feedback and corruption on the emulated PS1 GPU at 320 × 240. It has its own profile, bookmarks and recovery saves. The cabin executable and textures stay unloaded.

| Julia Bloom | Crystal Grove | Hypercube |
| :---: | :---: | :---: |
| ![Nested contours of a moving Julia set](../public/synth-3.png) | ![Recursively branching crystal prisms](../public/synth-5.png) | ![Rotating projections of nested tesseracts](../public/synth-6.png) |
| **Spiral Tunnel** | **Kaleidoscope** | **Ribbon Orbit** |
| ![Violet spiral of illuminated rings](../public/synth-1.png) | ![Green and blue crystal petals](../public/synth-2.png) | ![Intertwined ribbons with rainbow trails](../public/synth-4.png) |

Drag horizontally on the PS1 screen to change hue and vertically to change warp. Use the pattern selector under the monitor to switch looks while keeping the current effects and routes. All eleven patterns animate in silence.

| Mandelbulb | Polyhedral Nest | Strange Attractor | Impossible Loop | Video Prism |
| --- | --- | --- | --- | --- |
| ![Mandelbulb](../public/synth-7.png) | ![Recursive polyhedra](../public/synth-8.png) | ![Lorenz attractor](../public/synth-9.png) | ![Impossible triangle](../public/synth-10.png) | ![Moving material sheet](../public/synth-11.png) |

## Combine generators and feed the picture back

[![Mandelbulb and Polyhedral Nest combined using the PS1 additive blend](screenshots/synth-layers.jpg)](screenshots/synth-layers.jpg)

1. In **Studio → Synth**, choose **Mandelbulb**, then open **Layer B**. Set **Source B** to **Polyhedral Nest** and **Blend** to **Add**. Use **B level**, **B hue**, **B speed** and **B warp** to shape the second generator. Try **Average**, **Subtract** and **Glow**. Two dense generators can draw fewer distinct frames than the monitor refresh rate.
2. Raise **Trails**. Open **Recursive feedback** and try **Zoom** at 55 with **Rotation** at 48. Both controls are neutral at 50. Use **Decay**, **Color shift** and **Displace** to shape the echoes.
3. In **Effects → Modulation matrix**, try **LFO drift** without music. **Oscillators & envelope** sets the rates of the sine/square and triangle/random sources and the beat envelope's attack and release.

## Feed a texture or live video into the PS1

In **Texture & video**, pick a saved game texture, open a local image or video with **File…**, or choose **Camera** or **Screen** and approve the browser prompt. Input frames go to a 256 × 192 PS1 texture at up to 15 fps. **Video Prism** samples it directly. For other patterns, raise **Texture mix**. The emulated GPU renders the result.

**Freeze** releases a live source and holds its last frame. **Save frame** keeps a still in this browser's texture bank. **Clear input** erases the current input page. A PS1 snapshot can contain the displayed frame, including private screen content. Check what is visible before exporting a save. Restoring a snapshot never grants camera or sharing access.

## Corrupt the synth

Press **B** or choose **Corrupt Synth** to try a random combination. Open **Effects** to tear vertices, drop drawing packets, scramble colors, shift scanlines, splice geometry or split the previous frame into colored echoes. Choose **Stack** to layer presets. Stars pin your favorites to **Performance**.

| Hypercube with Bad sync | Julia Bloom driven by five audio routes |
| :---: | :---: |
| [![Synth effects and GPU controls](screenshots/synth-effects.jpg)](screenshots/synth-effects.jpg) | [![Audio routes with signed depths and frequency meters](screenshots/synth-routing.jpg)](screenshots/synth-routing.jpg) |

1. Click **Map Audio...** and choose **Demo Beat**, **Load Song...** or **Mic**. You can also drop a song onto the audio panel.
2. Choose **Beat damage** to send bass to vertex tear, mids to RGB echo, highs to color rot and beats to scan slip. **Motion** replaces the routes with a set of picture controls.
3. Use **+ Add route** to create up to eight connections. Choose from nine sources and 21 destinations across motion, corruption, layer B, feedback and texture mix. Multiple bands can drive one control. Negative depth pulls a control down as the band gets louder.
4. Adjust center frequency, width and threshold for each band below the spectrum. Set **Synth → Auto response** to zero to isolate your custom routes.

**Undo** reverses the last edit. **Reset sliders** zeros the six glitch controls. **Clear FX** also removes routes to those controls, keeping motion routes and the current pattern. **Stop All** stops the audio and clears all effects and routes while the current pattern keeps running. **Reset to Clean** restores the checkpoint if available and clears corruption and routes. To switch programs, save your work and choose **Load Game / BIOS → 3D Test Scene** or open a disc.

Save a **Scene** to keep the pattern, controls and routing. Press **T** to record and finish a control sequence. For video with sound, start a song or demo beat, select **Capture → Include Circuit Lab song or demo beat**, then press **V** to start and stop recording. Microphone input drives the visuals but is excluded from recordings.

## Inspect synth video memory

| Synth buffers | Full VRAM |
| --- | --- |
| [![Ribbon Orbit in the two PS1 frame buffers alongside the synth corruption controls](screenshots/synth-memory.jpg)](screenshots/synth-memory.jpg) | [![The same two pages in physical memory with the remaining VRAM empty](screenshots/synth-full-vram.jpg)](screenshots/synth-full-vram.jpg) |

Choose **Video Memory → Synth buffers** to see both 320 × 240 pages side by side. The PS1 draws into one page while displaying the other, then swaps them. Click a buffer or drag a rectangle to select it for **Laboratory → VRAM**. The coordinates refer to physical memory in both layouts. **Full VRAM** shows all 1024 × 512 words. The two display buffers begin at (0, 0) and (0, 240). **INPUT** begins at (320, 0) and **LAYER B** at (320, 256) when in use.

## Perform with the synth

| Play the six corruption pads | Mix two patterns |
| --- | --- |
| [![Spiral Tunnel with Live macros and effect pads](screenshots/performance-live.jpg)](screenshots/performance-live.jpg) | [![Spiral Tunnel and Julia Bloom in A/B Mix at 50/50](screenshots/performance.jpg)](screenshots/performance.jpg) |
| In **Performance → Live**, try **Afterglow** and use the faders to change speed, warp and trails. | Start **Spiral Tunnel** and choose **Performance → A/B Mix → Set A**. Switch to **Julia Bloom** below the monitor and click **Set B**. The pattern changes halfway across the fader. |

Inspect Julia Bloom by choosing **Buffer A → Laboratory → VRAM → Read selection**. The preview holds the frame you read while the live buffers keep moving.

[![Julia Bloom paused in the VRAM preview while the PS1 keeps drawing](screenshots/laboratory.jpg)](screenshots/laboratory.jpg)

For preset and fader descriptions, see [Effects](Effects.md). For recording options, see [Capture](Capture.md).

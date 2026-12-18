# Effects

Try **3D Test Scene → Wave** at 55% and watch the edges of the cabin. Click **Clear**. To keep those edges straight while the paint moves, add **Liquid UVs** in Circuit Lab. The first effect moves the corners of polygons. The second moves the texture on them.

In a game, start in a textured 3D area. Menus and movies may barely respond. **Save Checkpoint** before editing memory. **Undo** reverses the last change and **Reset to Clean** returns to your checkpoint. **Stop All** ends active effects and clears rack history. Some changes to memory can remain.

## Quick effects for games and the cabin

In **Simple**, click a picture and drag **Strength**. Each choice replaces the previous quick effect. **Clear** removes it while keeping any other rack modules you added in Advanced. **Surprise me** chooses a different tile.

| Quick effect | What to watch | Same effect in Circuit Lab |
| --- | --- | --- |
| Wave | Vertical edges ripple from side to side. | H-Sync Wave |
| Melt | Sections of the scene sag at different rates. | Gravity Melt |
| Twist | Corners turn around the center of the screen. | Vortex Swirl |
| Color shift | Colors cycle across shaded faces. | Gouraud Acid |
| Shatter | Whole triangles and quads break away from their neighbors. | Polygon Shatter |
| Spikes | One corner stretches out from each affected face. | Geo Spikes |

## Instant Effects

Open **Advanced → Studio → Effects**. The badge identifies the active game profile. Each preset chooses its own targets. Turn **Stack** off to try presets separately. Leave it on to combine them. In **Circuit Lab → Active Signal Rack**, click **ON** to bypass a module and **BYP** to hear or see it again.

### Corrupt and Sound RAM

These two tabs work in disc games, including games without their own profile. **Save Checkpoint** in a moving scene. Choose a method and press it a few times. Each press generates a new **Seed**. **Strength** controls how much data changes or how far vertices move. The pictures and waveforms are examples.

To repeat a find, note the method, seed and strength. Tick **Lock seed** to keep the displayed number or type a number to lock it. Restore the same checkpoint and repeat the steps in the same order. A seed repeats the decisions. The result still depends on the loaded data, camera and timing. Timeline recordings keep each roll’s seed and strength.

| Under Corrupt | What changes in PS1 video memory |
| --- | --- |
| Texture splice | Copies chunks between different parts of a live texture page. |
| Row slip | Reads bands with a different row length, scattering or shearing patterns. |
| Bitplane swap | Moves selected bits between tiles. Objects can share a palette, so colors may change across a scene. |

The studio looks for textured polygons and excludes pages overlapping reported display buffers. A page can be off camera, shared by several objects or overwritten by the game. Try turning, changing seeds or entering another room. A movie or a mostly 2D scene may have no eligible page.

**Start at low volume.** Open **Sound RAM** and trigger an in-game sound after the edit. These methods change compressed samples used by the PS1 sound processor (SPU). Some games stream dialogue or music directly from the disc. You may hear only impacts, instruments or footsteps change.

| Under Sound RAM | What to listen for |
| --- | --- |
| Sample splice | Fragments of other instruments and effects interrupt a familiar sound. |
| Buffer repeat | A different short slice repeats inside each sample. Hits can turn into buzzes or pitched notes. |
| Reverse grains | Fragments change order and their encoded waveform runs backwards. Listen to the start of a sound. |
| Texture bleed | Video memory supplies new data to the game’s own samples. Change the scene before the next roll. |

**Undo** reverses one edit. Sound and model Undo also rewind the game. Texture Undo needs the same edited data to still be present. **Stack** controls live layers. Switching it off or choosing **Stop All** can leave one-time edits in memory. Use **Reset to Clean** to start over.

### Ape Escape

At the [opening waterfall](Game-profiles.md#ape-escape), try **Mesh stretch** and **Page interleave** together. You can reroll the model while the terrain stays broken. The separate **Manual targets** tab has precise edits for checking a single part or palette on the original data.

### Tomb Raider

Play the [Croft Manor comparison](Game-profiles.md#tomb-raider) on the US disc. With **Stack** on, pick one method from each row. Rolling the same target again replaces that shape or lighting pattern. The sound methods work on the samples currently loaded, so repeated edits can build up.

| Target | What to try |
| --- | --- |
| Rooms | **Room fold** twists walls at different heights. **Fault planes** splits a room into slabs and moves them apart. Collision stays in its original place. |
| Light | **Light bands** changes the ambient light in each room and the shading at individual corners. Try it after a room roll. |
| Lara | **Mesh split** pulls clusters of vertices apart. **Mesh coil** winds each moving part around an axis. Roll or jump to see how each part moves. |
| Scenery | **Object spines** stretches selected points on fixed objects. Try the chair beside the windows or the door at the start of Caves. |
| Sound RAM | At Lara’s Home, **Sample scratch** reads pieces of movement sounds forwards and backwards. **Pitch steps** loops tiny pieces into notes. Run after pressing either button. |

The original **Game effects** and sliders remain available. **Reset TR1** restores geometry and lighting. Use **Reset to Clean** for the whole scene, including sound.

### Dead or Alive

In the [Tina versus Bass fight](Game-profiles.md#dead-or-alive), leave **Stack** on to change each fighter, the wall and the floor independently. The US profile adds seven controls in **Corrupt** and two in **Sound RAM**.

| Target | What to try |
| --- | --- |
| P1 or P2 | **Mesh fan** spreads sections of one fighter around their joints. **Mesh knot** winds sections into loops. Try one of each at 35% before taking Strength to 85%. |
| Both fighters | **Mesh crossover** borrows points from each opponent’s original model. It replaces both shapes. A subsequent P1 or P2 roll changes only that player. |
| Arena | **Wall scramble** breaks up the portrait screens. **Floor rift** pulls strips of the danger zone into the ring. These require the matching stage textures. |
| Sound RAM | **Impact swap** trades fragments of attack and knockdown sounds. **Impact ring** rewrites the samples so each hit resonates at different pitches. Turn the volume down and land a hit after pressing the button. |

**Undo** rewinds the game for a fighter or sound edit. For the arena it restores the edited texture if the game still has that data. Use **Reset to Clean** if the round has changed.

### Germs

At the [blue car in Downtown Newtown](Game-profiles.md#germs), turn on **Stack**. Try one edit at a time and move between presses.

| Target | What to try |
| --- | --- |
| Buildings | **Building twist** turns each building around its base. **Building folds** moves neighboring strips in opposite directions. The latest roll replaces the previous building shape. |
| Street and car | **Street collapse** raises and sinks sections of the road. **Car spines** pulls points out of the parked car. Reroll either without changing the buildings. |
| Receptionist | Inside [Chiropr.](Game-profiles.md#pull-the-receptionist-apart), use **Joint pull** to stretch and separate moving parts of the character. Each seed pulls the parts in different directions. |
| Textures | **Window splice** exchanges strips of walls and windows. **Pavement slip** repeats and reverses pieces of the ground. **Street palettes** changes the colors used by both. |
| Sound RAM | **Street echo** repeats fragments at falling volume. **Street wobble** varies playback speed and reverses short sections within the samples. Walk to trigger the sounds. |

Use the shop scene for outdoor edits and the reception desk for **Joint pull**. **U** undoes one edit. **R** restores the checkpoint, including sound.

### Studio video

Choose **Instant Effects → Studio video** in the cabin or any game, including games without a custom profile. Turn **Stack** off and try **Pileup**. Pan the camera to see old frames break into moving blocks. **Strong effects can flash or change color rapidly.** Start with a single layer and press **K** to stop.

![Pileup folds a synthetic test signal into a tunnel. The seven Studio video pads are on the right.](screenshots/studio-video.jpg)

Watch **PS1 Screen** in the studio. These layers process the incoming 15-bit picture, including the HUD, for the monitor and recordings. The separate emulator window, game memory and 24-bit movies stay unchanged. In **Circuit Lab → Active Signal Rack**, adjust **Strength** and **Speed**. Raise **Coverage from bottom** to extend the effect higher up the picture.

| Preset | What to watch |
| --- | --- |
| Frame Rift | The bottom half of the picture tears into curling strips. In Gran Turismo 2 this pad is called **Asphalt Rift**. |
| Tunnel Vision | A rotating kaleidoscope folds the picture around its center. |
| Slipstream | Earlier frames feed back into the picture as separate red, green and blue trails. |
| Time Crash | Frozen blocks of earlier frames drift across the scene. |
| Liquid Chrome | Colors solarize and bright neon lines trace the edges. |
| Overdrive | Frame Rift, Slipstream and Liquid Chrome leave glowing trails along the torn edges. |
| Pileup | Tunnel Vision, Time Crash and Slipstream spin earlier moments into a tunnel of color. |

### Chaos mode

1. Choose **Save Checkpoint** in a game or the **3D Test Scene**. Open **Advanced → Studio → Chaos**. Leave **Layers** on **Studio video** and try **Roll once** at 45%. Each roll picks a mix and varies strength, speed and coverage.
2. Choose **Lock** beside a layer you like. Its button changes to **Held**. Roll again to vary the others. Held video layers and active video layers you added by hand keep their animation and trails. For example, watch **Slipstream** carry the trail of a moving object across a roll. Each new layer starts fresh, even if it uses the same effect. Click **Held** to release the lock.
3. For a heavier mix, choose **Video + PS1 polygons** and set **Intensity** to 90%. At this level a roll can combine all five video layers with two PS1 effects such as **Twist** and **Shatter**. Watch a moving 3D scene to see the polygon changes. Locked PS1 layers carry over if you switch back to video.
4. Set **Change every** to **2 seconds** and choose **Start auto**. Try **2 beats** with **Demo Beat**, a song or a mic. The meter responds to bass hits. Choose **Start auto** again if you changed the source. **Pause auto** holds the current mix while the effects keep moving.
5. Name the mix and choose **Save recipe**. This pauses automatic changes and saves the entire rack, including your manual layers. To recall it, choose **Studio → Effects → Circuit Lab → Glitch Recipes → Replace**. A recipe restores the layer settings. The live picture, frame history, music, locks and automatic changes depend on the session.

![Chaos at 90% on a synthetic test signal. Tunnel Vision is held while other video and polygon settings can change.](screenshots/chaos.jpg)

**Clear Chaos** removes every Chaos layer, even the locked ones. Other rack effects stay in place. **Undo** steps back one edit. Leaving Chaos pauses automatic changes. Press **K** for **Stop All** or **R** for **Reset to Clean**. Video Synth has [separate controls](Video-Synth.md).

### Games

| Preset | Result |
| --- | --- |
| TPage VRAM Hijack | Surfaces read other texture pages or color depths. Pieces of the screen can appear on walls. |
| CLUT Memory Rot | Indexed textures read colors from other palette locations. Direct-color textures can stay unchanged. |
| UV Barcode Tear | The GPU stretches narrow strips of a texture across a surface. |
| Polygon Razor Spikes | Changes to coordinate bits make corners jump, leaving sharp stray triangles. |
| GP0 Vector Wireframe | Outlines replace filled polygons. |
| Depth Collapse & Dark-Matter | Draw order changes and overlapping surfaces darken each other. |
| Hall of Mirrors (No-Clear) | Old frames linger as the texture pattern repeats. Move the camera to build trails. |
| RAM Texture Storm | A scrolling stream of game memory replaces texture data. |

### Game-specific presets

The presets depend on the disc. Try these after the level or fight has loaded.

| Game | Preset | Result |
| --- | --- | --- |
| Tomb Raider | Cave Vertex Bit-Rot | Flips bits in room coordinates, breaking up walls and floors. |
| Tomb Raider | Skeletal Mesh Fracture | Distorts individual meshes in Lara’s body. |
| Tomb Raider | Inside-Out Dark-Matter | Reverses draw order and darkens overlaps. Look for distant rooms appearing in front of closer walls. |
| Tomb Raider | Hall of Mirrors Void | Combines frame trails with tiling textures. |
| Dead or Alive | Fighter Mesh Bit-Rot | Distorts the shapes of both fighters. |
| Dead or Alive | Broken Rig Joint Snap | Changes the offsets between joints, stretching or displacing limbs. |
| Dead or Alive | Depth Collapse & X-Ray | Shuffles draw order and uses subtractive blending for dark silhouettes. |
| Germs | TMD Vertex Bit-Rot | Displaces vertices in the town’s building and street models. |
| Germs | Void Smear (No-Clear) | Skips screen clears and drops backdrop polygons so previous frames show through. |

### Gran Turismo 2

On either North American disc, wait at the title screen for the [Shelby GT350 ’66 replay](Game-profiles.md#gran-turismo-2). Choose **Save Checkpoint** and open **Advanced → Studio → Effects → Instant Effects**. In **Corrupt**, leave **Stack** on and try 30–55% Strength. Lower the volume before switching to **Sound RAM**.

| Target | What to try |
| --- | --- |
| Cars | **Body splits** separates diagonal strips. **Body twist** winds each body around a different axis. **Wheel spikes** displaces and stretches the wheels separately. |
| Track | **Track fractures** moves sections of road and barriers. **Scenery folds** distorts trackside objects. If a wall fills the view, undo and lower Strength. |
| Textures | **Paint exchange** trades strips between three car texture pages. **Asphalt slip** repeats and reverses sections of the road and barriers. Try these when the cars are in view. |
| Sound RAM | **Engine misfire** breaks the engine loops into uneven bursts. **Engine whine** changes how fast short sections play. Restore the checkpoint before comparing seeds. |

**Expect intense motion and rapid color changes.** Start with **Stack** off and try one preset at a time. Press **K** for **Stop All** or **R** for **Reset to Clean** to reload the checkpoint.

**PS1 geometry** changes the models and replay camera in emulated RAM. Watch the result in both PCSX-Redux and the studio.

![Illustrated comparison of the clean view, stretching bodywork, enlarged wheels, buckled road, leaning scenery, two camera views and Total Wreck.](screenshots/gt2-geometry.png)

| Preset | What to watch |
| --- | --- |
| Accordion Body | The body stretches and contracts independently of the wheels. |
| Wheel Bloom | Wheels swell beyond the wheel arches. |
| Fault Line | The road and barriers buckle together. |
| Skyline Melt | Repeated objects along the track lean sideways. |
| Crane Drop | The replay camera rises above the cars. Trees or other scenery can block the view after a cut. |
| Fisheye | The camera zooms in and out by changing the game’s 3D projection. |
| Total Wreck | The first four effects run together for the most intense geometry changes. |

To control all four layers from one screen, apply **Total Wreck** with **Stack** off. Open [Performance → Live](Workspaces.md#live-performance-and-midi) and leave all eight macros on **↻** for automatic assignment.

| Layer | Strength | Speed |
| --- | --- | --- |
| Accordion Body | 1 | 2 |
| Wheel Bloom | 3 | 4 |
| Fault Line | 5 | 6 |
| Skyline Melt | 7 | 8 |

Try raising **3** to enlarge the wheels, then move **4** to change how quickly they pulse. If the road hides the cars, lower **5**. In **Studio → Evolution**, choose **Capture parent** and open **Lock parameters**. The same eight rack controls appear there. Lock both **Wheel Bloom** controls to keep the wheels consistent while you vary the other layers.

For a chaotic mix, turn on **Stack** and add **Studio video → Overdrive**. Each PS1 geometry layer uses **Strength** and **Speed**. Studio video layers also use **Spread**, called **Coverage from bottom** in **Circuit Lab → Active Signal Rack**.

**Stop All** removes the live geometry and camera layers. One-time **Corrupt** and **Sound RAM** edits stay in the game and can be included in new saves. Use **Undo** for one edit or **Reset to Clean** to reload your earlier checkpoint. The two camera controls need a supported 320 × 240 replay shot. [See what we tested](Game-profiles.md#gran-turismo-2).

The [seven Studio video presets](Effects.md#studio-video) also work in this replay. Try **Asphalt Rift** to curl the road into strips without changing the car models.

![Illustrations of seven Studio video presets followed by Body Static and Zebra Road, the two VRAM edits.](screenshots/gt2-presets.png)

**VRAM** writes directly to the game’s textures once, outside the rack. In a 320 × 240 race or replay in 15-bit color, choose **Stop All**, then **Save Checkpoint**. Select **VRAM** and try **Body Static** on the green Shelby or **Zebra Road** on the track. Use **Undo** immediately after a write or **Reset to Clean** to reload the checkpoint. **Stop All** clears the undo history and leaves texture edits in place.

**Combine geometry and video.** From a clean checkpoint, enable **Stack**. Choose **PS1 geometry → Total Wreck**, then **Studio video → Overdrive**. Compare the buckling road in PCSX-Redux with the neon trails in the studio. Bypass individual layers to see what each contributes.

### 3D Test Scene

| Preset | Result |
| --- | --- |
| Twist 3D Mesh | Bends the cabin, trees and landscape in memory once. |
| Pulsing 3D Melt Loop | Repeatedly warps and restores the scene geometry. |
| Acid Scene Textures | Rotates color bits across all four scene textures once. |
| VHS Texture Tear | Continuously shifts horizontal rows in the scene textures. |
| Mirror House Feedback | Copies the live picture into the house texture. Move closer to see the repeated image. |
| RAM Mountain Texture | Streams scrolling memory data onto the mountain. |

## GPU controls

Open **Circuit Lab → GPU**. Choose a pad, set **Bend Strength**, **Motion Speed** and **Poly Reach**, then click **+ Stack GPU Bend**. Lower **Poly Reach** to affect fewer polygons. The six pads in the Quick effects table are also available here.

### Textures and color

| Pad | What changes |
| --- | --- |
| TPage Hijack | Redirects texture reads to other parts of video memory, sometimes changing the color depth too. |
| TPage Roulette | Cycles texture pages and palette rows together. |
| CLUT Rot | Changes where the GPU looks up palette colors. CLUT means color lookup table. |
| UV Barcodes | Squeezes the texture coordinates (UVs) into bands. |
| Liquid UVs | Slides the texture smoothly over the surface. |
| Flat Low-Poly | Samples a single texture pixel across a face, giving it a flat patch of color. |
| Screen Mirror Tex | Maps the live screen onto polygons. Try a slow camera turn. |
| Tex Window Tile | Repeats and scrolls a smaller window of texture data. |
| Acid Void Sky | Cycles the background clear color. Look for gaps between polygons. |

### Shape, depth and transparency

| Pad | What changes |
| --- | --- |
| Poly Bit-Crush | Alters bits in screen coordinates for sudden jumps and spikes. |
| Cubist Snap | Snaps corners to a coarse grid. |
| Kaleidoscope | Folds geometry across the screen’s center axes. |
| Wireframe | Draws edges around faces. |
| Point Cloud | Shows vertices as dots. |
| Inside-Out 3D | Reverses the draw order, bringing distant objects forward. |
| Z-Scramble | Shuffles which surfaces draw on top. |
| Dark-Matter | Subtracts incoming colors from the picture behind them, creating dark ghosts. |
| X-Ray Glass | Enables translucent drawing so overlapping objects can show through. |
| Hall of Mirrors | Suppresses screen clears. Moving shapes leave trails where the game leaves pixels untouched. |

## Edit a texture or video memory

**Surfaces → Pick** finds a texture under the pointer. Choose **Bit rotate** to alter colors or palette indices, **Row slip** to slide rows sideways, or **Mosaic** to group pixels into blocks. Click **Corrupt** for the texture or use **Brush** on a smaller area. **Cycle palette** changes colors everywhere that palette is shared.

**[Pixel Sort](Game-corruption.md#sort-a-texture)** orders consecutive texture pixels by brightness along a row or column. **Bright end** chooses which way the lighter colors move. For 4-bit and 8-bit textures, the studio looks up colors in the palette and moves the individual indices in VRAM. The palette stays intact. For 15-bit textures, it moves the colors directly. The game draws the changed texture even with every Studio video layer off.

**Bend live** limits **Spikes**, **Gravity melt**, **Liquid UV** or **Cubist snap** to polygons using the selected texture area. **Stop bend** ends the live effect.

### Glitch & Warp

Choose an **Apply to** region. Under **Live Texture & Video FX**, start with **Apply Effect Once**. Try **Live** if the game keeps repainting the area.

| Effect | Result |
| --- | --- |
| Feedback | Blends a shifted copy of the screen area into the selection. |
| VHS Tear | Shifts rows sideways with a mix of waves and jitter. |
| Neon Shift | Rotates bits in the selected pixels. Adjust **Color Warp** to change the rotation. |
| Scramble | Swaps values at random locations. On a palette, this redistributes colors across every texture that uses it. |
| Pixel Melt | Sorts raw 16-bit VRAM words along each row as if they were direct colors. On indexed textures each word holds several pixels. Use **Surfaces → Pixel Sort** to sort those pixels individually. |

**Images** lets you import a picture or generate **Neon Plasma**, **Retro Grid** or **Glitch Bars**. Choose your target first because loading a picture can apply it immediately. **PS1 Retro Crunch** reduces color detail, **Color Glitch** shifts bits and **VHS Tear** offsets rows.

**RAM Art** treats live memory or a saved dump as pixels. **Paint Once** writes one copy and **Stream** keeps updating it. **Mix Dump Into Live Game** writes into game RAM and can interrupt gameplay.

### Circuit Lab → Organs & VRAM

Use **Harvest** to collect textures and palettes. **Replace** copies the sample, **50/50 Blend** mixes it with the current data and **XOR Fuse** combines their bits. **Restore** brings back the original material.

| VRAM effect | Result |
| --- | --- |
| H-Sync Textures | Waves pass across rows in the active textures. |
| RGB555 Palettes | Color channels swap and rotate through different bit positions. |
| Texture Smear | Offset copies of the original texture leave changing traces in the current one. |
| Screen→Tex | A section of the screen moves across texture memory. |
| Thermal Tex Drip | Bright pixels streak downward over darker areas. |

**PS1 Dither** changes the grain in gradients. **B&W FMV** turns decoded movies monochrome. **CD-ROM Disc Scratch** simulates disc read errors and may interrupt loading. Set it to 0% to stop the simulation.

## Game RAM and living waves

In **Glitch & Warp**, choose a **Memory Target** and keep **Auto-Loop** off for a first pass. On ordinary RAM ranges, **Bend Shapes** adds or subtracts small amounts, **Bit Glitch** flips bits and **Random RAM** writes random values. **Freeze Warp** holds changed values in place until **Unfreeze**. Named game targets can translate the same buttons into specific changes to rooms, characters or lighting.

In **Circuit Lab → Radar**, click **Scan Radar** while moving. Choose a target group, keep **Wave Depth** low and click **+ Stack Living Wave**. The scan estimates which addresses control motion. A wrong guess can freeze the game. **Bake Permanent** writes the changes into live RAM.

| Wave | How the values move |
| --- | --- |
| Sine Breathe | Rise and fall smoothly around the starting values. |
| Saw Drift | Ramp from one extreme to the other, then jump back. |
| Chaos Pulse | Switch briefly to a displaced value on each cycle. |
| Bit-Rot | Flip a different bit as the wave advances. |
| Gravity Pull | Drift away from the original value, then start over. |
| Harmonic Swap | Exchange values in pairs for half a cycle, then restore them. |

## Sound and the patchbay

Open **Circuit Lab → SPU Audio** while the game is playing sounds. Start with low **SPU Depth** and click **+ Stack SPU Audio Bend**. Listen in the emulator. The browser’s video stream carries no game audio.

| Effect | What to listen for |
| --- | --- |
| Infinite Reverb | Long metallic echoes across the sound channels. |
| 24-Voice Pitch | Pitches sweep up and down with different offsets per voice. |
| Hardware FM | One voice modulates the pitch of its neighbor. |
| Hardware Noise | Noise replaces samples on affected voices. |
| ADSR Drone | Short sounds linger as their envelopes stretch. |
| Loop Hijack | Samples repeat from new positions and stutter. |
| 3D Tex → Audio | Texture bytes play as short audio samples. |

**PS1 SPU Tape Speed** changes playback speed. **SPU Filter** controls how smoothly the sound chip interpolates samples. **Mono SPU** combines the stereo channels.

In **Patchbay**, choose **Demo Beat**, connect **Music Bass** to **GPU: Polygon Shatter** and click **+ Plug Patch Cable**. Select **Bass** and raise **Threshold** if the scene breaks apart continuously. Lower **Gain** in the rack if each kick moves the pieces too far.

**Hot Motion Crosswire** uses the signal to control how many pairs of changing RAM addresses interact. **Direct Feed** copies one value to another address. **Bitwise XOR** flips matching bit positions in the original destination value. **Wave Blend (+)** adds a quarter of the source value to the original. Save a checkpoint first.

## Video Synth

Choose **Julia Bloom** and try **Afterglow**. In Simple, **Strength** scales the selected mix. Picking a new tile replaces the six effect sliders and keeps modulation routes. In **Advanced → Studio → Effects**, enable **Stack** to keep the higher value of each slider when adding another preset.

| Preset | Main slider | Result |
| --- | --- | --- |
| Razorwire | Vertex tear | Stretches corners into spikes with a few missing and crossed fragments. |
| Dropout | Packet loss | Omits parts of the drawing list and leaves faint colored echoes. |
| Bit rot | Color rot | Breaks up shaded colors with a slight echo. |
| Bad sync | Scan slip | Slides horizontal strips of the previous frame out of alignment. |
| Crosswire | Splice | Swaps endpoints and rearranges draw order, with a small amount of tearing. |
| Afterglow | RGB echo | Offsets the color channels of the previous frame. |

**Corrupt Synth** picks three sliders at random. **Reset sliders** zeros all six. If the pattern still breaks up, a route may be turning an effect back up. **Clear FX** removes those routes too, keeping picture and motion controls.

Under **Modulation matrix**, each routing preset replaces the current routes. **Beat damage** sends bass to tearing, mids to echo, highs to color rot and beats to scan slip. **Motion** drives warp, hue, trails and symmetry. **LFO drift** moves rotation, zoom, hue and warp even in silence. Turn **Auto response** down to zero to isolate your own routes.

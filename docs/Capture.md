# Capture

Use **P** for a still, **L** to save the recent past, or **V** to record from now on. Save a [timeline](Workspaces.md#what-should-i-save) if you want to edit the controls later.

[![Capture configured for 30 fps instant replay with the built-in demo beat and an exported WebM with Opus audio](screenshots/replay-sound.jpg)](screenshots/replay-sound.jpg)

Open **Capture...** to save a PNG, a looping GIF or a WebM of the last 10, 15, 20 or 30 seconds. Choose a replay rate of up to 15, 30 or 60 fps before the action. Changing the rate or turning replay off clears the buffer. The 64 MiB video budget can shorten clips or reduce resolution. The actual rate depends on the game, emulator and browser.

## Include sound

**WebM sound** starts silent. Start a song or **Demo Beat** and choose **Song / demo beat** before the moment you want to save. For emulator sound, try **Share system audio…** where supported and enable audio in the browser's sharing dialog. Shared sound can include other apps. The studio discards the shared picture. Select **Silent** to end sharing and clear buffered sound. Audio requires WebCodecs and AudioWorklet support. GIFs are silent.

For longer takes press **V** to start and stop live video. The browser chooses a supported codec and saves the recording at about 256 MiB if left running. Start a song or demo beat in Synth or Patchbay and opt in to include it. The PS1 video stream carries no game audio.

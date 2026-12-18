# Add a PS1 game with an LLM

**Pick a game you know well and one thing you'd love to control.** Maybe you want to bend the grandstands in a racing game while the car stays intact. An AI coding assistant can help you reverse engineer how the game draws that scene and turn your observations into a control for everyone.

Check the [existing profiles](Game-profiles.md) and [open game research](https://github.com/dilbertmarlin/scph-rot/issues?q=is%3Aissue%20is%3Aopen%20%22Game%20profile%22) to see what others have found. **Working profiles can go straight into a pull request.** Your assistant can prepare the write-up from the work you do together.

## 1. Give the assistant a concrete question

Use your own disc image and a local copy of the [SCPH-ROT repository](https://github.com/dilbertmarlin/scph-rot). Start the game in PCSX-Redux through the studio. Choose **Save Checkpoint** and save a named spot in **Save States**.

1. Open **Advanced → Laboratory → Research**. The read-only preview includes a starter prompt, the [disc and profile details](Game-profiles.md), the studio version and the display resolution when available.
2. Under **Video memory**, choose **Studio selection** for the current rectangle in Video Memory, **VRAM editor** for the coordinates in **Laboratory → VRAM**, or **Omit**. Check **Include RAM range** only if the start and end in **Laboratory → RAM** matter to your question.
3. Choose **Refresh** after changing the scene or selection. Review the preview and click **Copy Research Notes**. If the browser blocks copying, the studio selects the text so you can press **Ctrl+C** or **⌘C**.
4. Open the project in your coding assistant and paste the notes. Describe how to reach the scene, what you want to change, what should stay intact and what you observed. Include the game title, region, disc revision and PCSX-Redux build if known.

The studio copies coordinates without memory contents. It leaves out filenames, paths and saves. Nothing is posted automatically.

**Prefer to start by hand?** Find **Disc serial** under **Laboratory → Hardware**. Leave it as **Unknown** if unavailable. Replace the brackets in this prompt and give your assistant access to the project source or relevant public excerpts.

```text
Help me add a game profile to SCPH-ROT for [game title].
My copy is [disc serial, region or revision if known].
I can repeat this scene by [level and how to reach this view].
I want to change [one object or effect] while keeping [other object] intact.

Design a family of corruptions. Vary the affected parts and pattern
with a seed and give me a strength control. Keep exact research edits
separate. Test Sound RAM in this game too. Identify a repeatable sound
and record whether it changes, reloads or comes from streamed audio.

Read profiles.js and trace one Tomb Raider preset through server.js
and lua/glitch_bridge.lua. Explain which parts we can reuse.
Start with a read-only experiment in the studio. Tell me what to do,
what to record and what result would disprove your idea. Wait for
my observations before proposing edits. Keep confirmed observations
separate from guesses. Never invent an address or assume another
game or disc revision uses the same layout.

Use only the project source and the observations I share. Keep disc
images, BIOS files, saves, backups and memory dumps out of the chat
and the repository. Leave all changes local for review.
```

## 2. Test one idea in the emulator

| If you want to isolate… | Try this first | Tell the assistant what happened |
| --- | --- | --- |
| A texture | In **Studio → Effects → Surfaces**, choose **Pick** and click the object. Inspect the preview. | Which part of the object appears? Does anything else use the same texture? |
| A moving object | In **Laboratory → Discover → Find RAM by movement**, sample idle, then sample one action twice. | Which ranges change during the action and stay quiet at idle? What happens if you only move the camera? |
| A palette | In **Video Memory**, compare a surface and its colors before and after a lighting change. | Does the same texture stay visible while the palette changes? Which other objects change color? |

Repeat the observation after loading the checkpoint and in a second scene or after a restart. Report when the target moves or disappears. A changing number could be an animation timer. Ask the assistant for a comparison that would distinguish it from the object you want.

For example, you could tell the assistant, “The same texture appears on the sign and the pit wall. I only want to change the sign. How can I check whether they share a texture page or just a palette?”

Keep raw files local. Share small observations such as a texture rectangle, a display mode or the name of a control. [RAM and video memory](Memory.md) explains how to inspect a candidate. If you'd like another contributor to take over, skip to step 5.

## 3. Follow a real Tomb Raider preset

**Cave Vertex Bit-Rot** is a useful example of a control that needs game-specific research. Search the project for these names in order.

| Where to look | What to follow |
| --- | --- |
| [profiles.js](https://github.com/dilbertmarlin/scph-rot/blob/main/profiles.js) | `resolveProfile` selects `tomb_raider_1` by serial. The preset `tr1_rooms_bitrot` specifies the action `tr1_glitch` and mode `rooms_bitrot`. |
| [public/app.js](https://github.com/dilbertmarlin/scph-rot/blob/main/public/app.js) and [server.js](https://github.com/dilbertmarlin/scph-rot/blob/main/server.js) | The browser sends the preset ID to `/api/preset/run`. The host looks it up in the active profile and dispatches the action to the Lua bridge. |
| [lua/glitch_bridge.lua](https://github.com/dilbertmarlin/scph-rot/blob/main/lua/glitch_bridge.lua) | The `tr1_glitch` handler captures an undo snapshot. `applyTr1Glitch` calls `ensureTr1Cache` to locate the loaded room data before changing vertices. |
| [test/disc-identity.test.js](https://github.com/dilbertmarlin/scph-rot/blob/main/test/disc-identity.test.js) | The tests show how a matching serial selects a profile and how a similar filename can still lead to generic controls. |

For a variable effect, follow **Room fold** from `tr1_fold` through `runMemoryPreset` to the `tr1_roll` handler. Compare two seeds at the same strength, repeat the first from a clean checkpoint and try Undo between rolls. For sound, follow `tr1_scratch` into `spu_glitch`. Verify which samples the action triggers and check the bank before writing.

A first contribution can be as small as one named texture selection. Look at `world_tex` in `profiles.js`. It gives the **Cave & Wall Textures** button a rectangle in video memory. Record your own selection's X, Y, width and height in VRAM words and rows. Check whether the same rectangle still holds the texture after reloading the level.

Ask the assistant to check `buildDynamicVramTargets` before adding a fixed rectangle. A nonempty `vramTargets` list replaces the automatic list, so check that the screen, texture and palette selections you need are still available. New geometry controls need their own evidence for how the game stores and reloads the model.

## 4. Build and test the control

Once you can repeat the result, give your assistant a second prompt.

```text
I observed [steps, results, exceptions and disc serial].
Propose the smallest change that makes this target available in the
studio. Show me the files you would change and why. Reuse existing
controls where possible. Keep unknown discs on generic detection.
If the target cannot be identified reliably, stop and explain what
evidence is missing.

After I review the plan, implement it locally. Test the intended
serial, an unrelated disc, unavailable targets and reset behavior.
Update the game profiles guide with the tested scope and limitations.
Run npm test. List any checks that still need a real play session.
```

Review the changes and try them in PCSX-Redux. Check a clean launch, a scene change, Undo or reset, and a different game if available. The synthetic demo can check the interface. Only a real session can show whether the effect reaches the right object.

## 5. Have your LLM write the submission

Tell your assistant what happened in the play test, including anything that failed. Give it this last prompt. If it can't read the repository, paste the [game profile report template](https://github.com/dilbertmarlin/scph-rot/blob/main/.github/ISSUE_TEMPLATE/game_profile.md) with the prompt.

```text
Fill out .github/ISSUE_TEMPLATE/game_profile.md for me. Use the
changes we made, actual test output and my play-test notes. Give me
a title and the completed Markdown for my pull request description.
If we only have research so far, write an issue draft instead.

Separate what I saw in PCSX-Redux from simulated tests and your
hypotheses. Mark missing facts as Unknown or Not tested. Remove the
template instructions, private paths and all placeholders. Show me
the draft for review. Do not post it.
```

**Working code.** Check that the draft accurately describes the effect and tests. Follow the [contribution guide](https://github.com/dilbertmarlin/scph-rot/blob/main/CONTRIBUTING.md) to rebuild the manuals and open a pull request from your branch to `main`. Use the draft as its description. You can skip opening an issue.

**Partial research.** If you want help, add the draft to an existing discussion or replace the template text in a [new game research issue](https://github.com/dilbertmarlin/scph-rot/issues/new?template=game_profile.md). Mention the one test or change that would move the investigation forward.

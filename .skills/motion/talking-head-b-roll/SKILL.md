---
name: motion/talking-head-b-roll
description: B-roll graphics over a talking-head recording, timed to the words. Keep the speaker on screen the whole time; on key lines add only a short keyword, a number or a small diagram as an overlay, kept away from the speaker's face, and let each one leave as they move on. Minimal and confident.
version: 0.1.0
---

# Motion: Talking-Head B-Roll

B-roll graphics over a talking-head recording, timed to the words. Keep the speaker on screen the whole time; on key lines add only a short keyword, a number or a small diagram as an overlay, kept away from the speaker's face, and let each one leave as they move on. Minimal and confident.

## When to use

- A talking-head video where the speaker stays on screen the whole time.
- Add graphics only on key lines — keywords, numbers, small diagrams.
- Graphics stay away from the speaker's face.
- Graphics leave when the speaker moves on to the next point.
- Minimal and confident — no clutter, no distractions.

## Rules

- **Keep the speaker visible.** Never cover the speaker's face with graphics.
- **Graphics appear only on key lines.** Not every sentence gets a graphic — only the important ones.
- **Graphics stay away from the face.** Position graphics in corners, bottom third, or sides — never over the face.
- **Graphics leave when the speaker moves on.** Each graphic appears with its line and leaves when the speaker moves to the next point.
- **Minimal.** No extra decoration, no unnecessary animation, no brand watermarks unless the project has them.

## Layout

- **Corner placement:** Top-left, top-right, bottom-left, bottom-right — wherever the speaker's face isn't.
- **Bottom third:** A thin bar at the bottom with a keyword or number, clear of the speaker's chin.
- **Side panel:** If the speaker is on one side of the frame, graphics go on the other side.
- **Small size:** Graphics are small — about 15-25% of frame width — never dominating the speaker.

## Timing

- **Appear with the line:** The graphic appears at the same time as the key word is spoken.
- **Leave when the speaker moves on:** The graphic leaves when the speaker starts the next sentence or point.
- **Hold time:** Each graphic stays for about 1-2 seconds — long enough to read, not so long it lingers.

## Output

- Rendered MP4 with the talking head + graphics composited.
- The source video file (talking head) and the graphics project.
- `facts.md` documenting every graphic, its timing, and what it says.

## Output contract

- Frame-deterministic: all graphics appear/disappear based on frame numbers tied to the speaking timeline.
- Speaker never covered by graphics.
- Graphics appear and disappear in sync with speech.
- Minimal — no unnecessary animation or decoration.
- Consistent style across all graphics (same font, same colours, same positioning style).
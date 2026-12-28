---
name: motion/lower-thirds
description: Transparent lower thirds and stream overlays (WebM alpha, ProRes 4444). Build lower-third graphics that overlay video with transparency, names, titles, and timecodes — designed for streaming and video production workflows.
version: 0.1.0
---

# Motion: Lower Thirds

Transparent lower thirds and stream overlays (WebM alpha, ProRes 4444). Build lower-third graphics that overlay video with transparency, names, titles, and timecodes — designed for streaming and video production workflows.

## When to use

- Lower thirds for interviews, interviews, news, or commentary.
- Stream overlays for OBS, Streamlabs, or other streaming software.
- Name + title overlays for speakers in videos.
- Timecode or progress indicators over video.
- Transparent overlays that work with any background video.

## Layout principles

- **Bottom third.** Lower thirds occupy the bottom portion of the frame (typically bottom 15-25%).
- **Transparent background.** Use WebM with alpha channel or ProRes 4444 with alpha — the lower third has no background, it overlays whatever video is underneath.
- **Name + title.** Name on top line, title/role on second line (optional).
- **Optional elements:** Logo, timecode, progress bar, social media handle.
- **Safe margins:** Keep text within safe margins (10% from edges) so it doesn't get cropped on different displays.

## Animation

- **Slide in from left or right.** The lower third slides in from the side when the speaker starts.
- **Hold.** Stays on screen while the speaker talks (typically 3-5 seconds).
- **Slide out.** Slides out when the speaker finishes or the scene changes.
- **Fade.** Can also fade in/out instead of slide for a more subtle effect.

## Technical specs

| Property | Value |
|---|---|
| Format | WebM with alpha, ProRes 4444 with alpha, or MOV with alpha |
| Resolution | 1920×1080 (or match source video) |
| Background | Transparent (alpha channel) |
| Frame rate | Match source video (24, 25, 30, 60 fps) |
| Duration | Typically 3-5 seconds per lower third |

## Output

- Rendered video with alpha channel (WebM or ProRes 4444).
- The source project so overlays can be re-rendered with different names/titles.
- `facts.md` documenting each lower third's text, timing, and styling.

## Output contract

- Transparent background (alpha channel) — works over any video.
- Frame-deterministic — same inputs, same output every render.
- Text and timing are parameters — change them without rebuilding from scratch.
- Consistent styling across all lower thirds in a project.
- Safe margins — text never touches frame edges.
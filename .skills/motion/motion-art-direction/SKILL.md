---
name: motion/motion-art-direction
description: Motion language, pacing and consistency for a whole piece. Establish and maintain a consistent visual language across an entire video — colour palette, typography, framing, pacing, and transitions that work together as a unified whole.
version: 0.1.0
---

# Motion: Motion Art Direction

Motion language, pacing and consistency for a whole piece. Establish and maintain a consistent visual language across an entire video — colour palette, typography, framing, pacing, and transitions that work together as a unified whole.

## When to use

- Establish a consistent visual language across an entire video or series.
- Ensure all scenes share the same colour palette, typography, and framing.
- Maintain consistent pacing and timing throughout a piece.
- Create transitions that feel like they belong to the same world.
- Avoid the "generated" look where every scene looks different.

## Colour

- **One palette.** Pick 2-4 colours max: one background, one accent, one text, one accent-2 (optional).
- **Derived from subject.** Colours come from the subject matter (company branding, topic mood, etc.), not random.
- **Consistent usage.** Same colour always means the same thing — accent for highlights, text for readability, background for canvas.
- **Accessibility.** Text must have sufficient contrast against background (WCAG AA minimum).

## Typography

- **One or two typefaces max.** One for headings/titles, one for body/captions.
- **Consistent sizing.** Title size, subtitle size, body size — defined once, used everywhere.
- **Readable at small sizes.** Text must be readable at 50% scale (mobile viewing).
- **Left-aligned usually.** Centered only for titles or short emphasis (3 words max).

## Framing & Composition

- **Consistent aspect ratio.** 16:9 (1920×1080) or 9:16 (1080×1920 vertical) — pick one, stick with it.
- **Safe zones.** Keep important content within 90% of frame width/height (avoid edges).
- **Subject placement.** Subject occupies 60-80% of frame width — not too small, not overflowing.
- **Negative space.** Leave breathing room around important elements — don't fill every corner.

## Pacing & Timing

- **Consistent beat length.** Most scenes hold 1.5-3 seconds. Sudden changes feel jarring unless intentional.
- **Entry/exit timing.** Elements enter in ~0.3-0.5s, hold, exit in ~0.3-0.5s.
- **No sudden jumps.** If something moves, it moves smoothly (easing), not teleports.
- **Breathing room.** Between major sections, add a 0.5-1s pause so the viewer can process.

## Transitions

- **Consistent transition style.** Pick one: slide, fade, wipe, scale — and use it throughout.
- **Shared elements.** When possible, the same element persists between scenes and transforms (position, size, colour) rather than disappearing and reappearing.
- **No random transitions.** Every transition has a reason (scene change, topic change, emphasis).

## Output

- Style guide document documenting colours, fonts, spacing, pacing rules.
- Reference frames showing correct and incorrect usage.
- The motion system implemented in code (Remotion components or CSS) so it can be reused.

## Output contract

- Style guide: colours (HEX/RGB), typography (font names, sizes), spacing rules, pacing guidelines.
- Reference frames showing correct application.
- Code implementation so the style can be applied consistently across all scenes.
- Documentation of when to deviate (exceptions) and when not to.
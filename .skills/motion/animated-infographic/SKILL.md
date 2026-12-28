---
name: motion/animated-infographic
description: Stat cards, counters and infographic sequences. Animated numbers, counters that count up, stat cards that build one by one, visual comparisons that animate in sequence.
version: 0.1.0
---

# Motion: Animated Infographic

Stat cards, counters and infographic sequences. Animated numbers, counters that count up, stat cards that build one by one, visual comparisons that animate in sequence.

## When to use

- Animate counter numbers counting up from 0 to their final value.
- Stat cards that appear one by one (not all at once).
- Infographic sequences: title → stat 1 → stat 2 → stat 3 → conclusion.
- Visual comparisons: before/after, this vs that, then vs now.
- Percentages, ratios, counts that change over time.

## Layout principles

- **One stat per card.** Each card shows one number, one label, one optional mini-chart.
- **Cards appear sequentially.** Not all at once — card 1 appears, holds, then card 2 appears, etc.
- **Counters count up.** Numbers animate from 0 to their final value over ~1 second, not snap instantly.
- **Consistent spacing.** Same gap between cards, same padding inside cards, same font sizes throughout.
- **One colour grammar.** Colours come from the data's subject, not a random palette.

## Animation sequence

```
1. Title appears (0.5s)
2. Stat card 1 fades in + number counts up (1.5s)
3. Stat card 2 fades in + number counts up (1.5s)
4. Stat card 3 fades in + number counts up (1.5s)
5. Conclusion/CPA appears (1.5s)
```

## Counter animation

```jsx
const frame = useCurrentFrame();
const progress = interpolate(frame, [startFrame, endFrame], [0, 1]);
const currentValue = Math.round(interpolate(progress, [0, 1], [0, finalValue]));
```

The counter text updates every frame as `currentValue` changes — smooth counting, not jumping.

## Output

- Rendered MP4 (and optional GIF).
- The Remotion project source so data can be swapped and re-rendered.
- `facts.md` documenting every number shown, with its source.

## Output contract

- Frame-deterministic: same input, same output every render.
- Colours from the data's subject.
- Numbers formatted consistently (decimal places, units like %, $, millions).
- Counters count up smoothly, not snap instantly.
- Cards appear sequentially, not all at once.
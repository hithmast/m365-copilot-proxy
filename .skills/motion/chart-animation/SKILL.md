---
name: motion/chart-animation
description: A CSV or numbers into a chart that moves, exact on every frame. Render animated charts with precise timing — every turn lands on the frame, numbers animate smoothly, no jitter or drift between frames.
version: 0.1.0
---

# Motion: Chart Animation

Turn numeric data (CSV, JSON, or inline numbers) into an animated chart that moves — every turn lands on the frame, numbers animate smoothly, no jitter or drift between frames.

## When to use

- Turn a CSV or table of numbers into a chart that moves over time.
- Line charts, bar charts, bar charts racing, area charts, scatter plots — any chart that changes over time.
- Numbers must animate smoothly between states, not snap instantly.
- Every frame must be deterministic — same input, same output every render.

## Setup

1. Parse the data (CSV → array of objects with x/y values).
2. Determine the value range (min/max for scaling).
3. Pick a colour scheme from the data's subject, not a default rainbow.
4. Render each frame: axes → axes labels → data points/lines → labels/tooltips.
5. Export as MP4 or GIF.

## Chart types

| Chart | Best for | Motion pattern |
|---|---|---|
| Line chart | Trends over time | Lines draw from left to right, points appear as they're reached |
| Bar chart | Comparing categories | Bars grow from zero, labels appear after bars finish |
| Bar chart race | Rankings over time | Bars reorder and resize each frame |
| Area chart | Volume over time | Area fills from bottom up |
| Scatter plot | Correlation between two variables | Points appear one by one or fade in together |

## Animation principles

- **No snapping.** Every number transitions from its previous value to its new value over the frame duration.
- **Easing.** Use `easeInOut` (cubic or quartic) for natural motion — linear looks robotic.
- **Staggering.** If multiple elements appear at once, stagger their start by a few frames each so they don't all pop at once.
- **Labels.** Value labels appear after the element finishes animating, not during.
- **Axes.** Draw axes first, then data. Axis labels stay static; data moves.

## Frame determination

Every frame is deterministic — same input data, same output every render. No randomness, no timers, no `Date.now()`.

```jsx
const frame = useCurrentFrame();
const progress = interpolate(frame, [startFrame, endFrame], [0, 1]);
const currentValue = interpolate(progress, [0, 1], [startValue, endValue]);
```

## Output

- Rendered MP4 (and optional GIF).
- The Remotion project source so data can be swapped and re-rendered.
- `facts.md` documenting every number shown, with its source.

## Output contract

- Frame-deterministic: `durationInFrames` and `fps` defined, all motion from `useCurrentFrame()`.
- Colours from the data's subject, not random.
- Numbers formatted consistently (decimal places, units, separators).
- Labels don't overlap — add small offsets or stagger if needed.
---
name: motion/remotion-video
description: Programmatic video in React, rendered to MP4. Build video compositions with React components, frame-driven animation, deterministic output, and export to MP4.
version: 0.1.0
---

# Motion: Remotion Video

Programmatic video in React, rendered to MP4. Build video compositions with React components, frame-driven animation, deterministic output, and export to MP4.

## When to use

- Build video content programmatically with React components.
- Frame-driven animation where every frame is computed from `useCurrentFrame()`.
- Deterministic output — same props, same result every render.
- Export to MP4 for sharing, embedding, or further editing.
- Complex animations with multiple elements, timing, and transitions.

## Core concepts

### Frame-driven animation

Every value in a Remotion composition is a function of the frame number:

```jsx
import { useCurrentFrame, interpolate, Easing } from 'remotion';

const MyComponent = () => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [0, 60], [0, 1]);
  const x = interpolate(progress, [0, 1], [0, 500]);
  return <div style={{ transform: `translateX(${x}px)` }} />;
};
```

### Composition

A Remotion composition registers a component with metadata:

```jsx
<Composition
  id="MyComposition"
  component={MyComponent}
  durationInFrames={90}
  fps={30}
  width={1920}
  height={1080}
/>
```

### Rendering

```bash
npx remotion render MyComposition out/video.mp4 --props='{...}'
npx remotion still MyComposition out/frame.png --frame=0 --props='{...}'
```

## Best practices

- **Frame-driven everything.** No `Date.now()`, `Math.random()`, or timers. Every value derives from `useCurrentFrame()`.
- **Props-driven.** Pass all data as props so the same composition renders differently with different inputs.
- **Deterministic.** Same props → same output every render.
- **Frame-duration budget.** Calculate how many frames each scene needs based on content length, not arbitrary numbers.
- **Keepalive for streaming.** For long renders, use `omitTrailingThinkingSignature` or keepalive mechanisms to prevent client timeouts.

## Output

- Rendered MP4.
- The Remotion project source so it can be re-rendered with different props.
- `facts.md` documenting what the video shows and where each fact comes from.

## Output contract

- Frame-deterministic.
- All values derived from `useCurrentFrame()`.
- Props-driven (not hardcoded values).
- Duration computed from content, not arbitrary.
- Exported as MP4 (and optionally GIF).
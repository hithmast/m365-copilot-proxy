---
name: motion/animation-principles
description: Easing and timing so motion feels natural, not robotic. Learn the classic animation principles applied to coding-agent motion: easing, timing, anticipation, follow-through, and secondary motion — all expressed in code.
version: 0.1.0
---

# Motion: Animation Principles

Easing and timing so motion feels natural, not robotic. Learn the classic animation principles applied to coding-agent motion: easing, timing, anticipation, follow-through, and secondary motion — all expressed in code.

## When to use

- Make motion feel natural, not robotic.
- Apply classic animation principles (squash & stretch, anticipation, follow-through, easing) to code-generated motion.
- Avoid linear motion that feels mechanical.
- Create weight, mass, and physicality in on-screen elements.
- Make object entrances, exits, and movements feel deliberate and purposeful.

## Easing

Linear motion is mechanical — nothing in the real world moves at constant speed. Use easing curves:

| Easing | Use case | Feel |
|---|---|---|
| `easeInOut` (cubic/quartic) | General motion | Smooth start, smooth end — most natural |
| `easeIn` | Objects starting to move | Heavy objects beginning to move |
| `easeOut` | Objects coming to rest | Objects settling into place |
| `linear` | Constant-speed motion | Conveyor belts, metronomes — rare in UI |

```jsx
const easeInOut = (t) => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
```

## Timing

Different actions take different amounts of time:

| Action | Duration | Feel |
|---|---|---|
| Small object enters | 0.3-0.5s | Quick, snappy |
| Large object enters | 0.6-1.0s | Heavier, more deliberate |
| Text appears | 0.4-0.8s | Readable but not slow |
| Camera moves | 0.8-1.5s | Cinematic, deliberate |
| Object bounces | 0.6-1.2s | Playful, energetic |

## Anticipation

Before an action, hint at it:

- An object about to move right moves slightly left first (5-10px).
- A button about to be clicked depresses slightly first.
- A slide-in starts slightly off-screen before entering.

## Follow-through

After an action stops, parts continue moving briefly:

- A button that was pressed stays slightly depressed.
- An object that stops keeps vibrating slightly for a frame or two.
- Hair, cloth, or loose elements continue moving after the main object stops.

## Secondary motion

Secondary elements react to primary motion:

- A banner sliding in has a slight shadow that moves with it.
- Text appearing has a slight glow that fades.
- Objects casting shadows move their shadows in sync.

## Easing functions

```javascript
// Linear (avoid for most motion)
const linear = t => t;

// Ease-in (start slow, end fast)
const easeIn = t => t * t;

// Ease-out (start fast, end slow)
const easeOut = t => 1 - (1 - t) * (1 - t);

// Ease-in-out (start slow, end slow)
const easeInOut = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
```

## Applying in Remotion

```jsx
const frame = useCurrentFrame();
const progress = interpolate(frame, [0, 60], [0, 1]);
const eased = easeInOut(progress);
const x = interpolate(eased, [0, 1], [0, 500]);
```

## Output

- Animation principles applied consistently across all motion.
- Easing functions reused across the project.
- Timing values documented and consistent.
- Code examples showing before/after (robotic vs natural).

## Output contract

- All motion uses easing, never linear (unless intentionally mechanical).
- Timing values are consistent across similar actions.
- Anticipation and follow-through applied where appropriate.
- Secondary motion adds polish without distraction.
- Code demonstrates the principles with before/after comparisons.
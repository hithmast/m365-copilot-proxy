---
name: motion/javascript-animation
description: Every frame drawn in JavaScript on a canvas, with code-made music. Build visuals entirely in code — no video files, no pre-rendered assets, everything generated in real-time on a canvas element.
version: 0.1.0
---

# Motion: JavaScript Animation

Every frame drawn in JavaScript on a canvas, with code-made music. Build visuals entirely in code — no video files, no pre-rendered assets, everything generated in real-time on a canvas element.

## When to use

- Build visuals entirely in code — no video files, no pre-rendered assets.
- Canvas-based animation with full programmatic control.
- Code-made music (Web Audio API) synchronized with visuals.
- Zero-asset videos — everything generated at runtime.
- Interactive or generative art where every frame is computed.

## Canvas setup

```html
<canvas id="canvas" width="1920" height="1080"></canvas>
```

```javascript
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');

const frame = useCurrentFrame(); // or requestAnimationFrame loop
const progress = frame / totalFrames;

// Draw
ctx.clearRect(0, 0, canvas.width, canvas.height);
ctx.fillStyle = '#000000';
ctx.fillRect(0, 0, canvas.width, canvas.height);
```

## Animation loop

```javascript
function animate(frame) {
  const progress = frame / totalFrames;
  
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  
  // Draw your content based on progress
  drawScene(ctx, progress);
  
  if (frame < totalFrames) {
    requestAnimationFrame(() => animate(frame + 1));
  }
}

animate(0);
```

## Code-made music

Use the Web Audio API to generate sound programmatically:

```javascript
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const oscillator = audioCtx.createOscillator();
oscillator.frequency.setValueAtTime(440, audioCtx.currentTime);
oscillator.connect(audioCtx.destination);
oscillator.start();
```

## Best practices

- **Everything in code.** No external images, videos, or audio files — everything generated.
- **Frame-driven.** Every visual element is a function of the frame number.
- **Deterministic.** Same code, same output every render.
- **Efficient.** Canvas drawing is fast — don't over-complexify.
- **Audio sync.** Visuals and audio share the same time base (frame number or audio clock).

## Output

- Rendered video (via screen capture or frame export).
- The JavaScript source code so it can be re-rendered or modified.
- `facts.md` documenting what the animation shows and any parameters.

## Output contract

- Frame-deterministic: same code, same output every render.
- All visuals generated in code — no external assets.
- Audio generated with Web Audio API (optional but recommended).
- Exported as MP4 or playable in browser.
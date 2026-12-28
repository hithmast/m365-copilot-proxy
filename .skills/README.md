# Motion Skills for m365-copilot-proxy

This directory contains OpenCode skills from [iart-ai/motion-skills](https://github.com/iart-ai/motion-skills) that teach Claude Code to generate motion graphics, animation, and video content.

## Skills Available

| Skill | Description |
|-------|-------------|
| `motion/explainer-video` | Script, storyboard and render a narrated 30–90s short explainer video |
| `motion/repo-launch-video` | A 15–30s launch video for a software project from its own repository |
| `motion/chart-animation` | A CSV or numbers into a chart that moves, exact on every frame |
| `motion/animated-infographic` | Stat cards, counters and infographic sequences |
| `motion/talking-head-b-roll` | B-roll graphics over a talking-head recording, timed to the words |
| `motion/remotion-video` | Programmatic video in React, rendered to MP4 |
| `motion/javascript-animation` | Every frame drawn in JavaScript on a canvas, with code-made music |
| `motion/lower-thirds` | Transparent lower thirds and stream overlays (WebM alpha, ProRes 4444) |
| `motion/motion-art-direction` | Motion language, pacing and consistency for a whole piece |
| `motion/animation-principles` | Easing and timing so motion feels natural, not robotic |

## Usage

In Claude Code, invoke a skill by name:

```bash
# In Claude Code:
/skill motion/explainer-video "Make a 30-second explainer video about this project"

/skill motion/repo-launch-video "Create a launch video for this repo from its README"

/skill motion/chart-animation "Animate this CSV data as a chart"

/skill motion/animated-infographic "Create an animated infographic with these stats"
```

## Installation

These skills are bundled with this repository. No additional installation is needed.

## Source

All skills are adapted from [iart-ai/motion-skills](https://github.com/iart-ai/motion-skills) — 56 open-source skills across 19 pack repos. The 10 core skills are included here; additional packs can be added by cloning their repos and adding entries to `skills.sync.json`.

## License

MIT. Use them freely.
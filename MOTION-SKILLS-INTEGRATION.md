# Motion-Skills Integration Plan — m365-copilot-proxy

**Target:** `/home/osiris/m365-copilot-proxy`
**Goal:** Integrate the 10 core motion-skills from the motion-skills repo into this project as OpenCode skills under a new `skills/` directory, wired through `skills.sync.json`, `package.json`, `README.md`, `CLAUDE.md`, and `scripts/init-private-repo.sh`.

**Source reference:** motion-skills repo has skills in `skills/` directory, each with a `SKILL.md` file (YAML frontmatter: name, description, version, then markdown content). `skills.sync.json` maps skill names to source repos.

**Core skills (10):**
1. explainer-video
2. repo-launch-video
3. chart-animation
4. animated-infographic
5. talking-head-b-roll
6. remotion-video
7. javascript-animation
8. lower-thirds
9. motion-art-direction
10. animation-principles

---

## 1. Directory Structure to Create

Create a new top-level `skills/` directory at the repo root. Each skill gets its own subdirectory containing `SKILL.md` and any supporting assets.

```
skills/
├── README.md                      # Skill index: lists all skills, versions, one-line purposes
├── skills.sync.json               # Map: skill name -> source repo URL / path
├── explainer-video/
│   └── SKILL.md
├── repo-launch-video/
│   └── SKILL.md
├── chart-animation/
│   └── SKILL.md
├── animated-infographic/
│   └── SKILL.md
├── talking-head-b-roll/
│   └── SKILL.md
├── remotion-video/
│   └── SKILL.md
├── javascript-animation/
│   └── SKILL.md
├── lower-thirds/
│   └── SKILL.md
├── motion-art-direction/
│   └── SKILL.md
└── animation-principles/
    └── SKILL.md
```

**Rationale:** Follows the OpenCode skill convention (`<skill-name>/SKILL.md` with YAML frontmatter). Keeps skills co-located with the project they serve rather than a separate clone. `skills.sync.json` at the same level as `skills/` mirrors how the motion-skills repo organizes its sync map.

---

## 2. SKILL.md Format Specification (OpenCode Skill Format)

Each `SKILL.md` uses YAML frontmatter followed by markdown body:

```yaml
---
id: <kebab-case skill id, e.g. "explainer-video">
name: <human-readable title>
description: <one-sentence purpose>
version: "0.1.0"
when-to-use: <natural-language trigger the agent should match>
---
```

**Required fields:**
- `id` — unique kebab-case identifier matching the directory name
- `name` — human-readable skill title
- `description` — concise one-liner
- `version` — semantic version string
- `when-to-use` — plain-language conditions under which the agent should invoke this skill (this is the match criterion the agent reads)

**Body sections (recommended):**
- Purpose / overview
- Capabilities (what the skill can produce)
- Inputs (what the agent passes in)
- Outputs (what the skill returns: files, code, commands)
- Example usage (a concrete prompt/turn)
- Related skills (cross-references to other motion skills)

---

## 3. skills.sync.json Content

```json
{
  "version": 1,
  "syncedAt": null,
  "skills": {
    "explainer-video": {
      "source": "motion-skills/skills/explainer-video",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/explainer-video"
    },
    "repo-launch-video": {
      "source": "motion-skills/skills/repo-launch-video",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/repo-launch-video"
    },
    "chart-animation": {
      "source": "motion-skills/skills/chart-animation",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/chart-animation"
    },
    "animated-infographic": {
      "source": "motion-skills/skills/animated-infographic",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/animated-infographic"
    },
    "talking-head-b-roll": {
      "source": "motion-skills/skills/talking-head-b-roll",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/talking-head-b-roll"
    },
    "remotion-video": {
      "source": "motion-skills/skills/remotion-video",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/remotion-video"
    },
    "javascript-animation": {
      "source": "motion-skills/skills/javascript-animation",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/javascript-animation"
    },
    "lower-thirds": {
      "source": "motion-skills/skills/lower-thirds",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/lower-thirds"
    },
    "motion-art-direction": {
      "source": "motion-skills/skills/motion-art-direction",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/motion-art-direction"
    },
    "animation-principles": {
      "source": "motion-skills/skills/animation-principles",
      "repo": "https://github.com/org/motion-skills.git",
      "branch": "main",
      "path": "skills/animation-principles"
    }
  },
  "defaults": {
    "installCommand": "pnpm install",
    "buildCommand": "pnpm build"
  }
}
```

`syncedAt` is null until first sync; a `scripts/sync-skills.js` (or reuse of `scripts/sync-models.js` pattern) would populate it and fetch each skill's `SKILL.md` from its source repo.

---

## 4. SKILL.md Files — Full Content for 3 Examples

### 4.1 explainer-video / SKILL.md

```md
---
id: explainer-video
name: Explainer Video
description: Produces a short, narrated explainer video (30–90s) from a topic outline, including script, scene breakdown, and motion direction notes.
version: "0.1.0"
when-to-use: The user asks for an explainer video, a product demo walkthrough, a feature overview video, or a "how it works" video with voiceover and on-screen motion.
---

# Explainer Video

## Purpose

Generates the complete pre-production package for a short explainer video: a spoken-word script, per-scene visual direction, motion cues, timing estimates, and asset notes. Designed to be handed off to `remotion-video` or `javascript-animation` for rendering.

## Capabilities

- Scriptwriting: hook, problem, solution, CTA structure
- Scene breakdown with timestamps (5–10s per scene)
- Motion direction per scene (fade, slide, scale, reveal)
- Voiceover timing estimates and word counts
- Asset inventory (icons, charts, lower-thirds needed)
- Output: markdown script + scene JSON for downstream renderers

## Inputs

- `topic` (string) — subject of the explainer
- `audience` (string, optional) — target viewer level
- `duration` (string, optional) — target length, default 60s
- `tone` (string, optional) — e.g. "professional", "playful", "technical"

## Outputs

- `script.md` — full voiceover script
- `scenes.json` — per-scene timing, visual direction, motion cues
- `assets.md` — list of needed graphics/lower-thirds/chart animations

## Example Usage

> "Make a 60-second explainer video for our new dashboard feature, audience is product managers, professional tone."

Produces `script.md` + `scenes.json` + `assets.md`, then hands off to `remotion-video` for rendering or `chart-animation` for any data viz segments.

## Related Skills

- `remotion-video` — renders the script into a Remotion video
- `chart-animation` — builds any data viz scenes
- `lower-thirds` — adds speaker/feature name cards
- `animation-principles` — applies easing/timing guidance
```

### 4.2 chart-animation / SKILL.md

```md
---
id: chart-animation
name: Chart Animation
description: Creates animated data visualizations (bar, line, pie, scatter) with motion easing, suitable for explainer videos and infographics.
version: "0.1.0"
when-to-use: The user needs an animated chart or graph for a video or infographic, e.g. "animate this sales data as a bar chart" or "make a line chart showing growth over time."
---

# Chart Animation

## Purpose

Turns tabular or time-series data into animated chart definitions. Outputs animation specs (keyframes, easing, duration) plus the data series, ready for `remotion-video` or `javascript-animation` to render.

## Capabilities

- Chart types: bar, line, pie, scatter, area
- Easing curves: ease-in, ease-out, linear, bounce
- Staggered entry animations per data point/series
- Axis labels, legends, value annotations
- Color palette from `motion-art-direction`
- Output: chart spec JSON + animation keyframes

## Inputs

- `data` (array/object) — the dataset to visualize
- `chartType` (string) — bar | line | pie | scatter | area
- `duration` (string, optional) — animation length
- `easing` (string, optional) — default "ease-out"
- `palette` (string, optional) — reference to motion-art-direction palette

## Outputs

- `chart.json` — chart definition (type, series, axes, styling)
- `animation.json` — keyframes and timing per element
- `renderNotes.md` — instructions for the renderer

## Example Usage

> "Animate our quarterly revenue as a bar chart, 8 seconds, ease-out easing, use the brand palette."

Produces `chart.json` and `animation.json`; hand off to `remotion-video` for video output or `javascript-animation` for a web-embedded animated chart.

## Related Skills

- `remotion-video` — renders chart into video
- `javascript-animation` — renders chart as web animation
- `motion-art-direction` — supplies color/typography palette
- `animated-infographic` — embeds chart in a larger infographic
```

### 4.3 talking-head-b-roll / SKILL.md

```md
---
id: talking-head-b-roll
name: Talking Head B-Roll
description: Plans B-roll cutaways, lower-thirds, and motion overlays for talking-head interview or screencast footage.
version: "0.1.0"
when-to-use: The user has talking-head or screencast footage and wants B-roll cutaway suggestions, lower-third graphics, or motion overlays to break up a static shot.
---

# Talking Head B-Roll

## Purpose

Given a transcript or speaking outline, suggests B-roll cutaway shots, timestamps for each cutaway, lower-third content, and motion overlay directions. Outputs an edit decision list (EDL)-style markdown plus asset notes for `lower-thirds` and `remotion-video`.

## Capabilities

- Transcript-to-cutaway mapping with timestamps
- Shot type suggestions (close-up, medium, B-roll, screen capture)
- Lower-third copy (speaker name, title, key stat)
- Motion overlay cues (fade-in, slide-up, highlight box)
- Pacing recommendations (cut every 4–8s)
- Output: b-roll-plan.md + lower-thirds.md

## Inputs

- `transcript` (string) — spoken-word transcript or outline
- `speakerName` (string, optional)
- `speakerTitle` (string, optional)
- `keyStat` (string, optional) — stat to highlight in a lower-third

## Outputs

- `b-roll-plan.md` — timestamped cutaway list with shot descriptions
- `lower-thirds.md` — lower-third copy and styling notes
- `motion-notes.md` — overlay timing and animation cues

## Example Usage

> "Our CEO just recorded a 3-minute update. Suggest B-roll cutaways and a lower-third with her name and title."

Produces `b-roll-plan.md` (cutaways at :30, :90, :150) and `lower-thirds.md` (name/title card), then hands off to `lower-thirds` for graphics and `remotion-video` for compositing.

## Related Skills

- `lower-thirds` — builds the name/title graphics
- `remotion-video` — composites B-roll into the final edit
- `animation-principles` — timing guidance for cutaways
```

---

## 5. SKILL.md Files — Description for Remaining 7 Skills

For each remaining skill, create `skills/<name>/SKILL.md` using the same frontmatter format (`id`, `name`, `description`, `version`, `when-to-use`) plus body sections matching the pattern above.

### 5.1 repo-launch-video
- **id:** `repo-launch-video`
- **when-to-use:** User wants a launch/trailer video for a GitHub repo or project announcement (e.g. "make a launch video for my new repo").
- **Body:** Repo intro script, feature highlights, call-to-action, motion graphics notes, output `launch-script.md` + `scenes.json`. Hands off to `remotion-video` and `lower-thirds`.

### 5.2 animated-infographic
- **id:** `animated-infographic`
- **when-to-use:** User wants an animated infographic (data story with moving charts, icons, text) for social or presentation.
- **Body:** Layout grid, section breakdown, chart references, icon list, animation sequence, output `infographic-layout.md` + `animation-sequence.json`. References `chart-animation` and `motion-art-direction`.

### 5.3 remotion-video
- **id:** `remotion-video`
- **when-to-use:** User wants an actual rendered video file from a script/scenes spec using Remotion (React-based video library).
- **Body:** Remotion composition setup, frame rendering, output codec/settings, scene stitching, output `remotion-composition.tsx` + `render-config.json`. Consumes output from `explainer-video`, `chart-animation`, `talking-head-b-roll`.

### 5.4 javascript-animation
- **id:** `javascript-animation`
- **when-to-use:** User wants a web-embedded animated graphic (CSS/JS animation, canvas, SVG) rather than a video file.
- **Body:** HTML/CSS/JS animation code, keyframe definitions, interaction triggers, output `animation.html` + `style.css` + `script.js`. Alternative renderer to `remotion-video`.

### 5.5 lower-thirds
- **id:** `lower-thirds`
- **when-to-use:** User needs lower-third graphic overlays (name/title/stat cards) for video content.
- **Body:** Layout templates, safe zones, animation in/out, typography, output `lower-thirds.md` + `lower-third-template.svg` or HTML/CSS. Used by `talking-head-b-roll` and `repo-launch-video`.

### 5.6 motion-art-direction
- **id:** `motion-art-direction`
- **when-to-use:** User needs a unified visual style (color palette, typography, easing, motion language) across multiple motion assets.
- **Body:** Brand palette, type scale, easing reference, motion principles cheat-sheet, output `style-guide.md` + `palette.json`. Referenced by all other motion skills.

### 5.7 animation-principles
- **id:** `animation-principles`
- **when-to-use:** User wants guidance on the 12 classic animation principles applied to motion graphics/video (squash & stretch, anticipation, staging, easing, timing, etc.).
- **Body:** Principle definitions with motion-graphics examples, do/don't guidance, timing reference (frames per ease), output `principles-reference.md`. Educational skill; consults for other skills.

---

## 6. Changes Needed to package.json

Add a `skills` script group and expose skill-related tooling at the workspace root. No new runtime dependencies are required (skills are markdown-based); only dev helper scripts.

Add to the `"scripts"` block:

```json
"skills:list": "node scripts/skills-list.mjs",
"skills:sync": "node scripts/sync-skills.js --write",
"skills:init": "bash scripts/init-skills.sh"
```

Add to `"devDependencies"` (optional, for the sync helper to fetch from remote repos):

```json
"node-fetch": "^3.3.2"
```

Updated `scripts` block (merged with existing):

```json
"scripts": {
  "dev": "pnpm --filter @m365-copilot/proxy dev",
  "build": "pnpm -r build",
  "proxy": "node packages/proxy/bin/m365-proxy.mjs",
  "pi": "bash scripts/pi-local.sh",
  "test": "pnpm test:unit",
  "test:unit": "pnpm build && npx vitest run",
  "test:live": "pnpm build && M365_LIVE=1 npx vitest run",
  "skills:list": "node scripts/skills-list.mjs",
  "skills:sync": "node scripts/sync-skills.js --write",
  "skills:init": "bash scripts/init-skills.sh"
}
```

Also add a `skills` field to package.json metadata for discovery:

```json
"skills": {
  "dir": "skills",
  "syncFile": "skills/skills.sync.json",
  "count": 10
}
```

---

## 7. Changes Needed to README.md

Add a new "Skills" section after "Credit usage" / before "Image generation", or near the end before "Known limitations". Recommended placement: a dedicated "Motion Skills" section after the "Packages" layout diagram.

### New "Motion Skills" section to add

```markdown
## Motion Skills

The proxy ships with 10 motion-production skills under `skills/`. Each skill is an
OpenCode skill (`SKILL.md` with YAML frontmatter: `id`, `name`, `description`,
`version`, `when-to-use`) that the agent can invoke to produce motion assets:
scripts, scene breakdowns, chart animations, B-roll plans, lower-thirds, and
Remotion/JavaScript animation specs.

| Skill | id | Purpose |
|---|---|---|
| Explainer Video | `explainer-video` | Script + scene breakdown for short explainer videos |
| Repo Launch Video | `repo-launch-video` | Launch/trailer video for a repo or project |
| Chart Animation | `chart-animation` | Animated bar/line/pie/scatter charts |
| Animated Infographic | `animated-infographic` | Multi-section animated data story |
| Talking Head B-Roll | `talking-head-b-roll` | Cutaway + lower-third plan for interview footage |
| Remotion Video | `remotion-video` | Rendered video output via Remotion |
| JavaScript Animation | `javascript-animation` | Web-embedded CSS/JS/SVG animation |
| Lower Thirds | `lower-thirds` | Name/title/stat overlay graphics |
| Motion Art Direction | `motion-art-direction` | Unified palette, typography, easing |
| Animation Principles | `animation-principles` | 12 animation principles for motion graphics |

Skills are declared in `skills/skills.sync.json` (maps each skill id to its source
repo/path). List them with:

```sh
pnpm run skills:list
```

Sync from the motion-skills source repo with:

```sh
pnpm run skills:sync
```

Each skill directory contains a `SKILL.md` that the agent reads to decide when to
invoke it (the `when-to-use` frontmatter field is the match criterion).
```

Add `skills/` to the project layout diagram under "Packages":

```
skills/                   — OpenCode motion skills (10 skills, see Motion Skills)
```

Add scripts-table rows:

| `pnpm run skills:list` | List all motion skills |
| `pnpm run skills:sync` | Sync skills from motion-skills source repo |
| `pnpm run skills:init` | Initialize skills directory |

---

## 8. CLAUDE.md Integration

Add a "Motion Skills" section to CLAUDE.md after "Key Enhancements" / before "Model Mappings", and reference the skills in the scripts table.

### New section

```markdown
## Motion Skills

10 motion-production skills live in `skills/`. Each is an OpenCode skill
(`SKILL.md` with frontmatter: `id`, `name`, `description`, `version`,
`when-to-use`). The agent reads `when-to-use` to decide when to invoke a skill.

| Skill | id | when-to-use |
|---|---|---|
| Explainer Video | explainer-video | User wants an explainer/demo video with voiceover |
| Repo Launch Video | repo-launch-video | User wants a launch/trailer video for a repo |
| Chart Animation | chart-animation | User wants an animated chart from data |
| Animated Infographic | animated-infographic | User wants an animated data-story infographic |
| Talking Head B-Roll | talking-head-b-roll | User has interview/screencast footage needing cutaways |
| Remotion Video | remotion-video | User wants a rendered video file via Remotion |
| JavaScript Animation | javascript-animation | User wants a web-embedded CSS/JS animation |
| Lower Thirds | lower-thirds | User needs name/title/stat overlay graphics |
| Motion Art Direction | motion-art-direction | User needs a unified visual style across motion assets |
| Animation Principles | animation-principles | User wants guidance on the 12 animation principles |

Skills are declared in `skills/skills.sync.json`. List/sync:

```sh
pnpm run skills:list
pnpm run skills:sync
```
```

Add scripts table rows:

| `pnpm run skills:list` | List all motion skills |
| `pnpm run skills:sync` | Sync skills from motion-skills source repo |
| `pnpm run skills:init` | Initialize skills directory |

---

## 9. scripts/init-private-repo.sh Updates

Add a step after step 5 (push) that initializes the `skills/` directory and syncs from the motion-skills source. Update step count from 6 to 7 and update the "Next steps" section.

### Changes

1. Rename step `[5/6] Pushing` → `[5/7] Pushing`, `[6/6] Verifying` → `[6/7] Verifying`, add `[7/7] Initializing motion skills`.

2. After step 5 push, add step 7:

```bash
# 7. Initialize motion skills
echo "[7/7] Initializing motion skills..."
if [ -d skills ]; then
  echo "   ⚠ skills/ already exists, skipping init"
else
  mkdir -p skills
  # Create subdirectories for all 10 core skills
  for skill in explainer-video repo-launch-video chart-animation animated-infographic talking-head-b-roll remotion-video javascript-animation lower-thirds motion-art-direction animation-principles; do
    mkdir -p "skills/$skill"
  done
  echo "   ✓ skills/ directory created with 10 skill subdirectories"
fi
echo "   ✓ Motion skills initialized"
```

3. Update "Next steps" to include:

```
  7. Initialize skills:
     pnpm run skills:init
     pnpm run skills:sync
```

4. Update repo description in the `gh repo create` call to mention motion skills:

```bash
--description "M365 Copilot Proxy - OpenAI-compatible backend with throttle queue, auto-heal, dynamic model sync, and motion skills"
```

---

## 10. Full Implementation Steps

### Phase 1 — Create directory structure and skill files

1. `mkdir -p skills/<each of 10 skills>>`
2. Write `skills/skills.sync.json` (content in §3).
3. Write all 10 `SKILL.md` files (full content for 3 in §4; templates for 7 in §5).
4. Write `skills/README.md` skill index.

### Phase 2 — Wire project config

5. Edit `package.json`: add `skills:list`, `skills:sync`, `skills:init` scripts + `skills` metadata field + optional `node-fetch` devDependency.
6. Edit `README.md`: add "Motion Skills" section, layout diagram entry, scripts table entries.
7. Edit `CLAUDE.md`: add "Motion Skills" section + scripts table rows.
8. Edit `scripts/init-private-repo.sh`: add skills init step, update counts and description.

### Phase 3 — Create helper scripts

9. Create `scripts/skills-list.mjs` — reads `skills/skills.sync.json` and prints a table of skills.
10. Create `scripts/sync-skills.js` — fetches each skill's `SKILL.md` from its source repo (per `skills.sync.json`) and writes it locally; updates `syncedAt`.
11. Create `scripts/init-skills.sh` — creates `skills/` subdirectories and copies SKILL.md templates (used by `pnpm run skills:init` and by `init-private-repo.sh`).

### Phase 4 — Verify

12. `pnpm run skills:list` — should print 10 skills.
13. `pnpm run skills:sync` — should populate `syncedAt` and fetch remote SKILL.md files (network permitting).
14. `pnpm build` — ensure no breakage.
15. `pnpm test:unit` — unit tests pass.
16. Commit all changes with a conventional commit: `feat: integrate motion skills (10 skills under skills/)`.

### Rollback / removal

If integration needs to be reverted: delete `skills/`, remove the three `skills:*` scripts from `package.json`, remove the README/CLAUDE.md sections, revert `init-private-repo.sh`, and `pnpm install` again.

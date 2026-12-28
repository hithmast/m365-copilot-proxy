# @hithmast/m365-copilot-proxy

Private whitelabel build of the M365 Copilot Proxy — an OpenAI-compatible
backend for Microsoft 365 Copilot, enhanced with throttle queue, auto-heal,
dynamic model sync, and Claude Code auto-mode support.

## Quick Start

```bash
# 1. Clone
git clone https://github.com/hithmast/m365-copilot-proxy.git
cd m365-copilot-proxy

# 2. Install
pnpm install

# 3. Build
pnpm build

# 4. Start proxy + copilot-api
bash scripts/run-m365-stack.sh

# 5. Configure Claude Code
export ANTHROPIC_BASE_URL=http://localhost:4141
export ANTHROPIC_API_KEY=dummy
claude auth login
claude --tools "Bash,Read,Edit,Write" "your task"
```

## Architecture

```
Claude Code (auto mode)
    ↓ Anthropic Messages API
copilot-api (port 4141)  ← OpenAI-compatible translator
    ↓ OpenAI Chat Completions
m365-proxy (port 4143)   ← M365 Copilot SignalR/WebSocket bridge
    ↓ SignalR WebSocket
M365 Copilot (enterprise)
```

## Key Enhancements (hithmast private build)

| Feature | Description |
|---------|-------------|
| **Throttle Queue** | Pre-emptively queues requests when M365 throttle bucket is low; auto-retries after throttle hold expires |
| **Auto-Heal Monitor** | `scripts/health-monitor.sh` watches proxy + copilot-api, auto-restarts on failure with exponential backoff |
| **Dynamic Model Sync** | `scripts/sync-models.js` discovers all 75 M365 models and builds provider mappings automatically |
| **Circuit Breakers** | Per-service and per-model circuit breakers prevent cascade failures |
| **Auto-Pilot** | `scripts/auto-pilot.js` continuous health monitoring with model testing |
| **Retry-After Headers** | 429 responses include `Retry-After: 4500` (75 min throttle hold) |
| **Graceful Shutdown** | SIGINT/SIGTERM handled with in-flight turn completion |

## Claude Code Auto Mode

Auto mode safety checks require the `claudeAutoModel` and `claudeSafeguardsModel` config. These are pre-configured in `copilot-api/config.json`:

```json
{
  "claudeAutoModel": "m365/claude-sonnet-5",
  "claudeSafeguardsModel": "m365/claude-sonnet-5",
  "smallModels": { "m365": "claude-sonnet-think-deeper" }
}
```

## Model Mappings

All 75 M365 models are auto-mapped. Key mappings:

| Claude Code Model | M365 Model |
|-------------------|------------|
| `opus` | `claude-opus-4.8` |
| `claude-sonnet-5` | `claude-sonnet-5` |
| `claude-sonnet-4.6` | `claude-sonnet-4.6` |
| `gpt-5.5-think-deeper` | `gpt-5.5-think-deeper` |
| `gpt-6.1-sol` | `gpt-6.1-sol` |

Retired `*_quick` tones are re-pointed to `*_chat` equivalents per AGENTS.md.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `M365_ENABLE_INTERACTIVE_APPROVAL` | `1` | Enable browser-based interactive login |
| `M365_HARNESS_PROMPT` | `lean` | Lean harness prompt for Claude Code/Codex |
| `M365_AVOID_THROTTLING` | `1` | Wait for turn budget before sending |
| `M365_DEBUG` | `1` | Enable debug logging |
| `M365_TRANSPORT` | `streamhub` | WebSocket transport (streamhub recommended) |
| `M365_FORCE_AGENT` | `0` | Don't force Copilot Studio agent |
| `M365_FRAMING_VARIANT` | `relay_batch` | Tool-calling framing variant |
| `M365_NO_CODE_INTERPRETER` | `1` | Disable M365 code interpreter sandbox |
| `M365_NO_IMAGE_GEN` | `1` | Disable image generation |

## Scripts

| Script | Purpose |
|--------|---------|
| `scripts/run-m365-stack.sh` | Start proxy + copilot-api |
| `scripts/health-monitor.sh check` | One-time health check + auto-heal |
| `scripts/health-monitor.sh watch` | Continuous monitoring |
| `scripts/auto-pilot.js --watch` | Auto-pilot with circuit breakers |
| `scripts/sync-models.js --write` | Sync model mappings from proxy |
| `scripts/init-private-repo.sh` | Initialize new private repo |

## Motion Skills

Ten motion-graphics skills are bundled in `.skills/motion/`. Invoke them in Claude Code with `/skill motion/<name>`:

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

### Usage

```bash
# In Claude Code:
/skill motion/explainer-video "Make a 30-second explainer video about this project"

/skill motion/repo-launch-video "Create a launch video for this repo from its README"

/skill motion/chart-animation "Animate this CSV data as a chart"
```

## License

MIT License — see LICENSE file.

## Support

Issues: https://github.com/hithmast/m365-copilot-proxy/issues

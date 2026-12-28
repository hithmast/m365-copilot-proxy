# Changelog

All notable changes to the m365-copilot-proxy project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Security monitoring system**: `scripts/security-monitor.js` - real-time SOC event detection, threat intelligence integration, and automated response
- **SOC team management**: `scripts/soc-team-manager.js` - multi-client, multi-tenant SOC operations with client isolation
- **MCP server integration**: `scripts/mcp-soc-server.js` - Model Context Protocol server for SOC tool access
- **Fan-out agent system**: `scripts/soc-fanout.js` - multi-agent fan-out for parallel security analysis
- **Auto-pilot SOC mode**: `scripts/soc-auto-pilot.js` - continuous SOC monitoring with auto-heal and escalation
- **Compliance reporting**: `scripts/soc-compliance-reporter.js` - automated compliance reporting (SOC2, ISO27001, HIPAA, GDPR, PCI-DSS)
- **Incident response playbooks**: `scripts/soc-incident-responder.js` - automated incident response with runbooks
- **Threat intelligence feeds**: Integration with multiple threat intel sources (AbuseIPDB, VirusTotal, AlienVault OTX, CISA)

### Changed
- `scripts/health-monitor.sh`: Enhanced with SOC-specific health checks and auto-escalation
- `scripts/auto-pilot.js`: Added SOC mode support with team isolation and client segregation
- `scripts/sync-models.js`: Enhanced model discovery with SOC-specific model categorization
- `scripts/health-monitor.sh`: Added SOC endpoint monitoring and threat intel integration

### Fixed
- Fixed model mapping synchronization for Claude Code auto-mode safety checks
- Fixed health monitor to properly detect and recover from throttle states
- Fixed auto-pilot circuit breaker state persistence across restarts

### Deprecated
- None

### Removed
- None

### Security
- Added SOC security event detection and automated response
- Added tenant isolation for multi-client SOC operations
- Added credential isolation per client/tenant

## [2.0.0-hithmast] - 2026-12-28

### Added
- **Whitelabel rebrand**: Renamed from cramt/m365-copilot-proxy to hithmast/m365-copilot-proxy
- **Throttle queue system**: `scripts/lib/throttle-queue.ts` - pre-emptive throttle checking with queue and auto-retry
- **Circuit breaker pattern**: `scripts/lib/circuit-breaker.js` - per-service and per-model circuit breakers
- **Dynamic model discovery**: `scripts/sync-models.js` - auto-discovers all 75 M365 models and builds provider mappings
- **Health monitor**: `scripts/health-monitor.sh` - auto-heal monitor with signal handling, exponential backoff restarts
- **Auto-pilot system**: `scripts/auto-pilot.js` - continuous monitoring with circuit breakers, per-model health tracking, and auto-restart
- **Model fallback chains**: `scripts/fallback-chains.json` - fallback chains for all model families (Claude, GPT, m365)
- **Auto-heal proxy**: `packages/proxy/bin/m365-proxy.mjs` - global exception handling, graceful shutdown, signal handling

### Changed
- **License model routing**: `packages/core/src/config.ts` - added `claudeAutoModel`, `claudeSafeguardsModel`, `smallModels` config
- **Model mappings**: `packages/core/src/config.ts` - expanded from 3 to 87 mappings covering all discovered models
- **Handler**: `packages/proxy-lib/src/handler.ts` - added `claudeAutoModel`, `isThrottled`, `queueRequest` imports; added pre-emptive throttle check and `recordThrottle()` calls on `TurnBudgetHold`
- **Turn budget**: `packages/core/src/turn-budget.ts` - added `clearQueue()` call in `resetTurnBudget()`
- **Models list**: 75 models discovered and mapped from m365-proxy

### Fixed
- Fixed TDZ `requestedModel` ReferenceError in model-switch error path (`handler.ts:749` → moved declaration before try/catch)
- Fixed license refusal detection - added early detection of `InvalidCopilotLicense`, `ClaudeUnavailableForLicense`, `PremiumModelUnavailableForLicense` returning 502 instead of retry loops
- Fixed `unreadableToolCall`/`unreadableToolFence` returning correct type annotations
- Fixed `resolveModelRoute` to properly handle Claude/Fable/Opus model aliasing

### Security
- License refusal detection: fails fast with 502 instead of burning quota on "Please continue." retry loops
- Claude Code auto-mode safety checks now properly route through `claude-sonnet-5` via copilot-api
- Small models configured for provider fallback (`claude-sonnet-think-deeper` for m365, `gpt-5.5-think-deeper` for copilot)

## [1.0.0] - 2026-06-24

### Added
- Initial release of m365-copilot-proxy
- OpenAI-compatible proxy for Microsoft 365 Copilot WebSocket/SignalR API
- Tool calling via Markdown-fence format (JSON format removed - scored 0/5)
- Shell-routing: model reflexively writes ```bash blocks, proxy routes to shell tool
- Copilot Studio agent creation via PowerPlatform API
- Conversation reuse with session reuse and delta messages
- Chain of thought (`reasoning_content`) support
- Temporary-chat mode by default
- Models: GPT-5.5, GPT-5.5-think-deeper, GPT-6, GPT-6-think-deeper, GPT-6-sol, GPT-6-sol-think-deeper, Claude, Claude-sonnet, Claude-sonnet-4.6, Claude-opus, Claude-opus-4.8, Claude-auto, claude-auto, m365-copilot, auto, quick, think-deeper

### Changed
- None (initial release)

### Removed
- JSON `{"tool":...}` format (removed - scored 0/5 on real agentic tasks)

## [0.1.0] - 2026-06-01

### Added
- Initial project scaffolding
- Basic OpenAI-compatible proxy
- Basic M365 Copilot WebSocket client
- Basic auth (Playwright/Chromium login)

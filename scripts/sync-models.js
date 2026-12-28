#!/usr/bin/env node
/**
 * sync-models.js
 *
 * Dynamically discovers models from the m365-copilot-proxy and syncs them
 * to copilot-api's config.json with intelligent mappings, fallbacks, and
 * provider aliasing.
 *
 * Features:
 *   - Dynamic model discovery with retry and timeout
 *   - Auto-mapping of ALL discovered models (no fall-through to GitHub Copilot)
 *   - *_quick -> *_chat alias re-pointing (per AGENTS.md retired tones)
 *   - Stable admin API key (doesn't rotate on re-sync)
 *   - Config validation before write
 *   - Dry-run mode
 *   - Watch mode with debounced re-sync
 *
 * Usage:
 *   node scripts/sync-models.js              # Dry run (shows what would change)
 *   node scripts/sync-models.js --write      # Write changes to config
 *   node scripts/sync-models.js --watch      # Watch mode (re-sync on change)
 *   node scripts/sync-models.js --validate   # Validate current config only
 */

import { buildRuntimeConfig, DEFAULTS, stableAdminApiKey } from "./lib/config.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

// ---- Constants ----
const FETCH_TIMEOUT_MS = 15000;
const MAX_FETCH_RETRIES = 3;
const FETCH_RETRY_DELAY_MS = 2000;
const WRITE_DEBOUNCE_MS = 5000;

const CLAUDE_PREFIX = "claude";
const GPT_PREFIX = "gpt";
const M365_PREFIX = "m365";

// Known model family aliases -> m365 model IDs
const MODEL_FAMILY_MAP = {
  // Opus family
  "claude-opus": "claude-opus-4.8",
  "claude-opus-4.5": "claude-opus-4.8",
  "claude-opus-4.8": "claude-opus-4.8",
  "claude-opus-5": "claude-opus-5",
  "claude-opus-5.5": "claude-opus-5.5",
  opus: "claude-opus-4.8",
  "opus-4.8": "claude-opus-4.8",
  "opus-5": "claude-opus-5",
  "opus-5.5": "claude-opus-5.5",

  // Sonnet family
  "claude-sonnet": "claude-sonnet-4.6",
  "claude-sonnet-4": "claude-sonnet-4.6",
  "claude-sonnet-4.5": "claude-sonnet-4.6",
  "claude-sonnet-4.6": "claude-sonnet-4.6",
  "claude-sonnet-5": "claude-sonnet-5",
  "claude-sonnet-5.5": "claude-sonnet-5.5",
  sonnet: "claude-sonnet-4.6",
  "sonnet-4": "claude-sonnet-4.6",
  "sonnet-4.6": "claude-sonnet-4.6",
  "sonnet-5": "claude-sonnet-5",
  "sonnet-5.5": "claude-sonnet-5.5",

  // Generic claude
  claude: "claude-sonnet-5",

  // GPT family
  "gpt-5.5": "gpt-5.5-think-deeper",
  "gpt-5.6": "gpt-5.6-think-deeper",
  "gpt-6": "gpt-6-think-deeper",
  "gpt-6-sol": "gpt-6-sol",
  "gpt-6.1-sol": "gpt-6.1-sol",
  "gpt-6.2-sol": "gpt-6.2-sol",
  "gpt-5.4": "gpt-5.4-think-deeper",
  "gpt-5.3": "gpt-5.3-think-deeper",
  "gpt-5.2": "gpt-5.2-think-deeper",

  // m365-copilot magic
  "m365-copilot": "m365-copilot",
  auto: "m365-copilot",
  magic: "m365-copilot",
};

// Fallback chains: if primary model fails, try these in order
const FALLBACK_CHAINS = {
  "claude-opus-4.8": ["claude-opus-5", "claude-sonnet-5.5", "claude-sonnet-5"],
  "claude-opus-5": ["claude-opus-5.5", "claude-sonnet-5.5", "claude-sonnet-5"],
  "claude-opus-5.5": [
    "claude-sonnet-5.5",
    "claude-sonnet-5",
    "claude-opus-4.8",
  ],
  "claude-sonnet-5.5": [
    "claude-sonnet-5",
    "claude-opus-4.8",
    "claude-opus-5",
  ],
  "claude-sonnet-5": [
    "claude-sonnet-4.6",
    "claude-opus-4.8",
    "claude-sonnet-5.5",
  ],
  "claude-sonnet-4.6": [
    "claude-sonnet-5",
    "claude-opus-4.8",
    "claude-sonnet-5.5",
  ],
  "claude-opus": ["claude-opus-4.8", "claude-opus-5", "claude-sonnet-5"],
  "claude-sonnet": [
    "claude-sonnet-4.6",
    "claude-sonnet-5",
    "claude-opus-4.8",
  ],
  claude: ["claude-sonnet-5", "claude-sonnet-4.6", "claude-opus-4.8"],
  "gpt-5.5-think-deeper": [
    "gpt-5.6-think-deeper",
    "gpt-6-think-deeper",
    "gpt-5.5",
  ],
  "gpt-5.6-think-deeper": [
    "gpt-6-think-deeper",
    "gpt-5.5-think-deeper",
    "gpt-5.6",
  ],
  "gpt-6-think-deeper": [
    "gpt-6-sol",
    "gpt-6.1-sol",
    "gpt-5.5-think-deeper",
  ],
  "gpt-6-sol": [
    "gpt-6.1-sol",
    "gpt-6-think-deeper",
    "gpt-5.5-think-deeper",
  ],
  "gpt-6.1-sol": [
    "gpt-6-sol",
    "gpt-6-think-deeper",
    "gpt-5.5-think-deeper",
  ],
  "gpt-6.2-sol": [
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-5.5-think-deeper",
  ],
  "gpt-5.5": [
    "gpt-5.5-think-deeper",
    "gpt-5.6-think-deeper",
    "gpt-6-think-deeper",
  ],
  "gpt-5.6": [
    "gpt-5.6-think-deeper",
    "gpt-5.5-think-deeper",
    "gpt-6-think-deeper",
  ],
  "m365-copilot": ["claude-sonnet-5", "gpt-5.5-think-deeper"],
  auto: ["claude-sonnet-5", "gpt-5.5-think-deeper"],
};

function log(msg, level = "INFO") {
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [${level}] ${msg}\n`);
}

function normalizeModelId(id) {
  // Strip backend suffixes like (chat)_640k, (cowork)_885k_credit, etc.
  return id.replace(/\((chat|cowork|code)\)_[\dk]+$/, "").replace(/_\d+k$/, "");
}

function isAvailable(modelId, availableModels) {
  const normalized = normalizeModelId(modelId);
  return availableModels.some(
    (m) => normalizeModelId(m.id) === normalized || m.id === modelId
  );
}

async function fetchWithRetry(url, options = {}) {
  const { retries = MAX_FETCH_RETRIES, delayMs = FETCH_RETRY_DELAY_MS } = options;
  let lastError;

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        FETCH_TIMEOUT_MS
      );

      try {
        const res = await fetch(url, {
          ...options,
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${await res.text()}`);
        }
        return await res.json();
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (err) {
      lastError = err;
      if (attempt < retries - 1) {
        log(
          `Fetch attempt ${attempt + 1}/${retries} failed for ${url}: ${err.message}. Retrying in ${delayMs}ms...`,
          "WARN"
        );
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  throw new Error(
    `Failed to fetch ${url} after ${retries} attempts: ${lastError.message}`
  );
}

async function fetchProxyModels(config) {
  const url = `${config.proxyUrl}/v1/models`;
  log(`Fetching models from ${url}...`);
  const data = await fetchWithRetry(url);
  const models = data.data || [];
  log(`Discovered ${models.length} models from m365-proxy`);
  return models;
}

function buildModelMappings(availableModels) {
  const normalizedAvailable = new Map();
  for (const m of availableModels) {
    normalizedAvailable.set(normalizeModelId(m.id), m.id);
  }

  const mappings = {};
  const modelConfigs = {};
  const mappedRawIds = new Set();

  // Build mappings for known family aliases
  for (const [alias, target] of Object.entries(MODEL_FAMILY_MAP)) {
    const actualTarget = normalizedAvailable.get(target) || target;
    if (actualTarget && isAvailable(actualTarget, availableModels)) {
      mappings[alias] = `m365/${actualTarget}`;
    }
  }

  // Auto-map ALL discovered models so nothing falls through to GitHub Copilot
  for (const m of availableModels) {
    const rawId = m.id;
    const normalized = normalizeModelId(rawId);

    // Map raw id
    if (!mappedRawIds.has(rawId)) {
      mappings[rawId] = `m365/${rawId}`;
      mappedRawIds.add(rawId);
    }

    // Map normalized id too (e.g., "claude-sonnet-5" for "claude-sonnet-5(chat)_640k")
    if (normalized !== rawId && !mappedRawIds.has(normalized)) {
      mappings[normalized] = `m365/${normalized}`;
      mappedRawIds.add(normalized);
    }

    // Map *_quick -> *_chat equivalents (retired quick tones re-pointed per AGENTS.md)
    const quickMatch = normalized.match(/^(.+)-quick$/);
    if (quickMatch) {
      const chatEquivalent = quickMatch[1];
      const chatActual =
        normalizedAvailable.get(chatEquivalent) ||
        normalizedAvailable.get(`${chatEquivalent}-chat`);
      if (chatActual && !mappings[normalized]) {
        mappings[normalized] = `m365/${chatActual}`;
      }
    }
  }

  // Build modelConfigs for each available model
  for (const m of availableModels) {
    const id = m.id;
    const normalized = normalizeModelId(id);
    if (
      normalized.startsWith("claude-") ||
      normalized.startsWith("gpt-") ||
      normalized === "m365-copilot"
    ) {
      modelConfigs[normalized] = {
        contextWindow: m.context_window || 450000,
        maxOutputTokens: m.max_output_tokens || 32000,
      };
    }
  }

  return { mappings, modelConfigs, fallbackChains: FALLBACK_CHAINS };
}

function buildSmallModels(availableModels) {
  const smallModels = {};
  const claudeModels = availableModels.filter((m) =>
    normalizeModelId(m.id).startsWith("claude-")
  );
  const gptModels = availableModels.filter((m) =>
    normalizeModelId(m.id).startsWith("gpt-")
  );

  // Prefer think-deeper variants for reasoning, fall back to chat
  const claudeThink =
    claudeModels.find((m) => normalizeModelId(m.id).includes("think-deeper")) ||
    claudeModels[0];
  const gptThink =
    gptModels.find((m) => normalizeModelId(m.id).includes("think-deeper")) ||
    gptModels[0];

  if (claudeThink) smallModels["m365"] = normalizeModelId(claudeThink.id);
  if (gptThink) smallModels["copilot"] = normalizeModelId(gptThink.id);

  return smallModels;
}

function buildClaudeAutoModel(availableModels) {
  for (const candidate of [
    "claude-sonnet-5",
    "claude-sonnet-4.6",
    "claude-sonnet",
    "claude",
  ]) {
    const m = availableModels.find((x) => normalizeModelId(x.id) === candidate);
    if (m) return `m365/${normalizeModelId(m.id)}`;
  }
  return void 0;
}

function buildClaudeSafeguardsModel(availableModels) {
  // Safeguards need a reliable model - prefer sonnet-5, fallback to sonnet-4.6
  for (const candidate of [
    "claude-sonnet-5",
    "claude-sonnet-4.6",
    "claude-sonnet",
    "claude",
  ]) {
    const m = availableModels.find((x) => normalizeModelId(x.id) === candidate);
    if (m) return `m365/${normalizeModelId(m.id)}`;
  }
  return void 0;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function validateConfig(config) {
  const errors = [];

  if (!config.providers || !config.providers.m365) {
    errors.push("Missing providers.m365");
  } else {
    const m365 = config.providers.m365;
    if (!m365.baseUrl) errors.push("Missing providers.m365.baseUrl");
    if (!m365.type) errors.push("Missing providers.m365.type");
    if (!m365.apiKey) errors.push("Missing providers.m365.apiKey");
  }

  if (!config.auth || typeof config.auth !== "object") {
    errors.push("Missing or invalid auth section");
  } else if (!config.auth.adminApiKey) {
    errors.push("Missing auth.adminApiKey");
  }

  if (!config.claudeAutoModel) {
    errors.push("Missing claudeAutoModel (Auto mode safety checks will fail)");
  }

  if (!config.claudeSafeguardsModel) {
    errors.push("Missing claudeSafeguardsModel (Safety check reviewer will fail)");
  }

  if (!config.smallModels || Object.keys(config.smallModels).length === 0) {
    errors.push("Missing or empty smallModels (provider fallbacks will fail)");
  }

  if (errors.length > 0) {
    throw new Error(`Config validation failed: ${errors.join(", ")}`);
  }

  return true;
}

async function loadExistingConfig(configPath) {
  if (!existsSync(configPath)) {
    log(`Config file does not exist: ${configPath}`, "WARN");
    return null;
  }

  try {
    const raw = await readFile(configPath, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    log(`Failed to read existing config: ${err.message}`, "WARN");
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes("--write") || args.includes("-w");
  const watch = args.includes("--watch") || args.includes("-W");
  const validateOnly = args.includes("--validate") || args.includes("-v");
  const dryRun = !write;

  log(`Mode: ${dryRun ? "DRY RUN (no changes)" : "WRITE"}`);
  if (validateOnly) log("Validation-only mode");
  if (watch) log("Watch mode enabled");

  // Load runtime config (env + config file)
  let config;
  try {
    config = await buildRuntimeConfig({
      requireProxy: false,
      requireCopilotApi: false,
      loadConfigFile: true,
    });
  } catch (err) {
    log(`Failed to load runtime config: ${err.message}`, "ERROR");
    process.exit(1);
  }

  log(`Proxy URL: ${config.proxyUrl}`);
  log(`Config path: ${config.configPath}`);

  // Fetch available models from proxy
  let availableModels;
  try {
    availableModels = await fetchProxyModels(config);
  } catch (err) {
    log(`Failed to fetch models from proxy: ${err.message}`, "ERROR");
    log("Is m365-proxy running? Check M365_PROXY_URL.", "ERROR");
    process.exit(1);
  }

  // Build configuration
  const { mappings, modelConfigs, fallbackChains } =
    buildModelMappings(availableModels);
  const smallModels = buildSmallModels(availableModels);
  const claudeAutoModel = buildClaudeAutoModel(availableModels);
  const claudeSafeguardsModel = buildClaudeSafeguardsModel(availableModels);

  log(`Claude auto model: ${claudeAutoModel ?? "none"}`);
  log(`Claude safeguards model: ${claudeSafeguardsModel ?? "none"}`);
  log(`Small models: ${JSON.stringify(smallModels)}`);
  log(`Model mappings: ${Object.keys(mappings).length} entries`);
  log(`Model configs: ${Object.keys(modelConfigs).length} entries`);
  log(`Fallback chains: ${Object.keys(fallbackChains).length} entries`);

  // Load existing config
  const existingConfig = await loadExistingConfig(config.configPath);

  // Build new config
  const newConfig = {
    ...(existingConfig || {}),
    providers: {
      ...(existingConfig?.providers || {}),
      m365: {
        type: "openai-compatible",
        baseUrl: config.proxyUrl,
        apiKey: "not-needed",
        models: modelConfigs,
      },
    },
    auth: {
      ...(existingConfig?.auth || {}),
      adminApiKey: stableAdminApiKey(
        existingConfig?.auth?.adminApiKey
      ),
    },
    claudeAutoModel,
    claudeSafeguardsModel,
    smallModels,
    modelMappings: {
      ...(existingConfig?.modelMappings || {}),
      ...mappings,
    },
    fallbackChains,
    contextManagement:
      existingConfig?.contextManagement || {
        messages: true,
        responses: false,
      },
    extraPrompts: existingConfig?.extraPrompts || {},
    modelResponsesApiCompactThresholds:
      existingConfig?.modelResponsesApiCompactThresholds || {
        "gpt-5.4": 217600,
        "gpt-5.5": 217600,
      },
    modelReasoningEfforts: existingConfig?.modelReasoningEfforts || {},
    upstreamTransport:
      existingConfig?.upstreamTransport || {
        codexCatalogTimeoutMs: 4000,
        headersTimeoutMs: 300000,
        streamInactivityTimeoutMs: 300000,
        websocketMaxBufferedBytes: 8388608,
        websocketMaxBufferedMessages: 1024,
        websocketOpenTimeoutMs: 30000,
        websocketPoolIdleTimeoutMs: 270000,
        zstdMaxOutputBytes: 67108864,
      },
  };

  // Validate the new config
  try {
    validateConfig(newConfig);
    log("Config validation passed");
  } catch (err) {
    log(`Config validation failed: ${err.message}`, "ERROR");
    if (write) {
      log("Aborting write due to validation failure", "ERROR");
      process.exit(1);
    }
  }

  // Check if config changed
  const changed = existingConfig ? !deepEqual(existingConfig, newConfig) : true;

  if (validateOnly) {
    if (changed) {
      log("Config would change (validation-only, no write)");
    } else {
      log("Config is already in sync");
    }
    process.exit(0);
  }

  if (dryRun) {
    if (changed) {
      log("Changes detected (dry run):");
      log(JSON.stringify(newConfig, null, 2));
    } else {
      log("No changes needed - config is already in sync");
    }
    return;
  }

  if (changed) {
    // Ensure directory exists
    const dir = config.configPath.split("/").slice(0, -1).join("/");
    await mkdir(dir, { recursive: true });

    await writeFile(config.configPath, JSON.stringify(newConfig, null, 2) + "\n");
    log("Config written successfully");
  } else {
    log("No changes needed - config is already in sync");
  }

  if (watch) {
    log(`Watch mode: re-syncing every ${WRITE_DEBOUNCE_MS}ms...`);
    let lastModelIds = null;
    let debounceTimer = null;

    const checkAndSync = async () => {
      try {
        const fresh = await fetchProxyModels(config);
        const freshIds = fresh.map((m) => m.id).sort().join(",");
        if (lastModelIds && freshIds !== lastModelIds) {
          log("Model list changed, re-syncing...");
          // Re-run main logic
          await mainOnce(config, true);
        }
        lastModelIds = freshIds;
      } catch (err) {
        log(`Watch sync failed: ${err.message}`, "WARN");
      }
    };

    // Initial check
    lastModelIds = availableModels.map((m) => m.id).sort().join(",");

    const interval = setInterval(checkAndSync, WRITE_DEBOUNCE_MS);

    // Handle graceful shutdown
    const shutdown = () => {
      log("Watch mode shutting down...");
      clearInterval(interval);
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  }
}

async function mainOnce(config, skipFetch = false) {
  let availableModels;
  if (skipFetch) {
    availableModels = await fetchProxyModels(config);
  } else {
    availableModels = await fetchProxyModels(config);
  }

  const { mappings, modelConfigs } = buildModelMappings(availableModels);
  const smallModels = buildSmallModels(availableModels);
  const claudeAutoModel = buildClaudeAutoModel(availableModels);
  const claudeSafeguardsModel = buildClaudeSafeguardsModel(availableModels);

  const existingConfig = await loadExistingConfig(config.configPath);
  const newConfig = {
    ...(existingConfig || {}),
    providers: {
      ...(existingConfig?.providers || {}),
      m365: {
        type: "openai-compatible",
        baseUrl: config.proxyUrl,
        apiKey: "not-needed",
        models: modelConfigs,
      },
    },
    auth: {
      ...(existingConfig?.auth || {}),
      adminApiKey: stableAdminApiKey(existingConfig?.auth?.adminApiKey),
    },
    claudeAutoModel,
    claudeSafeguardsModel,
    smallModels,
    modelMappings: {
      ...(existingConfig?.modelMappings || {}),
      ...mappings,
    },
    contextManagement:
      existingConfig?.contextManagement || {
        messages: true,
        responses: false,
      },
    extraPrompts: existingConfig?.extraPrompts || {},
  };

  try {
    validateConfig(newConfig);
  } catch (err) {
    log(`Config validation failed: ${err.message}`, "ERROR");
    return;
  }

  const changed = existingConfig ? !deepEqual(existingConfig, newConfig) : true;
  if (changed) {
    const dir = config.configPath.split("/").slice(0, -1).join("/");
    await mkdir(dir, { recursive: true });
    await writeFile(config.configPath, JSON.stringify(newConfig, null, 2) + "\n");
    log("Config re-synced successfully");
  }
}

main().catch((err) => {
  log(`Fatal error: ${err.message}`, "ERROR");
  process.exit(1);
});

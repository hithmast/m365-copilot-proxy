#!/usr/bin/env node
/**
 * config.js - Shared configuration loading and validation for all scripts.
 *
 * Provides a single source of truth for environment variable parsing,
 * URL validation, config file loading, and schema validation used by
 * sync-models.js, health-monitor.sh, and auto-pilot.js.
 */

import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

/** Default configuration values */
export const DEFAULTS = {
  PROXY_URL: "http://127.0.0.1:4143",
  COPILOT_API_URL: "http://127.0.0.1:4141",
  PROXY_PORT: "4143",
  COPILOT_API_PORT: "4141",
  PROXY_CMD: "m365-proxy 4143",
  COPILOT_API_CMD:
    "/home/osiris/.npm/_npx/f938ad9b3827e216/node_modules/.bin/copilot-api start --port 4141",
  CONFIG_PATH: join(homedir(), ".local/share/copilot-api/config.json"),
  SYNC_SCRIPT: "/home/osiris/m365-copilot-proxy/scripts/sync-models.js",
  HEALTH_LOG_FILE: "/tmp/m365-health.log",
  HEALTH_WATCH_INTERVAL: "30",
  HEALTH_MAX_RESTARTS: "5",
  HEALTH_CHECK_INTERVAL: "30000",
  MODEL_TEST_INTERVAL: "300000",
  MAX_CONSECUTIVE_FAILURES: "3",
  M365_DEBUG: "0",
  M365_HARNESS_PROMPT: "lean",
  M365_ENABLE_INTERACTIVE_APPROVAL: "0",
};

/** Required config keys that must exist in copilot-api config.json */
export const REQUIRED_CONFIG_KEYS = ["providers", "auth"];

/** Validate a URL string, throwing on invalid input. Strips trailing slash. */
export function parseUrl(envName, defaultValue) {
  const raw = process.env[envName] || defaultValue;
  try {
    const url = new URL(raw);
    let urlStr = url.toString();
    // Strip trailing slash to avoid double-slash when appending paths
    if (urlStr.endsWith("/")) urlStr = urlStr.slice(0, -1);
    return urlStr;
  } catch (err) {
    throw new Error(`Invalid ${envName}="${raw}": ${err.message}`);
  }
}

/** Validate a positive integer from env */
export function parsePositiveInt(envName, defaultValue) {
  const raw = process.env[envName] || defaultValue;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid ${envName}="${raw}": must be a positive integer`);
  }
  return n;
}

/** Validate a non-empty string from env */
export function parseString(envName, defaultValue) {
  const raw = process.env[envName] || defaultValue;
  if (!raw || raw.trim().length === 0) {
    throw new Error(`Invalid ${envName}: must be a non-empty string`);
  }
  return raw.trim();
}

/** Load and validate copilot-api config.json */
export async function loadConfig(configPath) {
  if (!existsSync(configPath)) {
    throw new Error(`Config file not found: ${configPath}`);
  }

  let raw;
  try {
    raw = await readFile(configPath, "utf-8");
  } catch (err) {
    throw new Error(`Failed to read config ${configPath}: ${err.message}`);
  }

  let config;
  try {
    config = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in config ${configPath}: ${err.message}`);
  }

  // Validate required top-level keys
  for (const key of REQUIRED_CONFIG_KEYS) {
    if (!(key in config)) {
      throw new Error(`Config missing required key: ${key}`);
    }
  }

  // Validate providers.m365 exists
  if (!config.providers || !config.providers.m365) {
    throw new Error("Config missing required providers.m365");
  }

  const m365 = config.providers.m365;
  if (!m365.baseUrl) {
    throw new Error("Config providers.m365.baseUrl is required");
  }

  // Validate auth section
  if (!config.auth || typeof config.auth !== "object") {
    throw new Error("Config auth section is required");
  }

  return config;
}

/** Generate a deterministic admin API key (stable across re-syncs) */
export function stableAdminApiKey(existingKey) {
  if (existingKey && typeof existingKey === "string" && existingKey.length >= 32) {
    return existingKey;
  }
  return createHash("sha256")
    .update("copilot-api-admin-key-v1")
    .digest("hex");
}

/** Build a complete runtime config from env + config file */
export async function buildRuntimeConfig(opts = {}) {
  const {
    requireProxy = true,
    requireCopilotApi = true,
    loadConfigFile = true,
  } = opts;

  const config = {
    proxyUrl: parseUrl("M365_PROXY_URL", DEFAULTS.PROXY_URL),
    copilotApiUrl: parseUrl("COPILOT_API_URL", DEFAULTS.COPILOT_API_URL),
    proxyPort: parseString("M365_PROXY_PORT", DEFAULTS.PROXY_PORT),
    copilotApiPort: parseString("COPILOT_API_PORT", DEFAULTS.COPILOT_API_PORT),
    proxyCmd: parseString("M365_PROXY_CMD", DEFAULTS.PROXY_CMD),
    copilotApiCmd: parseString("COPILOT_API_CMD", DEFAULTS.COPILOT_API_CMD),
    configPath: parseString("COPILOT_API_CONFIG", DEFAULTS.CONFIG_PATH),
    syncScript: parseString("SYNC_SCRIPT", DEFAULTS.SYNC_SCRIPT),
    healthLogFile: parseString("HEALTH_LOG_FILE", DEFAULTS.HEALTH_LOG_FILE),
    healthWatchInterval: parsePositiveInt(
      "HEALTH_WATCH_INTERVAL",
      DEFAULTS.HEALTH_WATCH_INTERVAL
    ),
    healthMaxRestarts: parsePositiveInt(
      "HEALTH_MAX_RESTARTS",
      DEFAULTS.HEALTH_MAX_RESTARTS
    ),
    healthCheckIntervalMs: parsePositiveInt(
      "HEALTH_CHECK_INTERVAL",
      DEFAULTS.HEALTH_CHECK_INTERVAL
    ),
    modelTestIntervalMs: parsePositiveInt(
      "MODEL_TEST_INTERVAL",
      DEFAULTS.MODEL_TEST_INTERVAL
    ),
    maxConsecutiveFailures: parsePositiveInt(
      "MAX_CONSECUTIVE_FAILURES",
      DEFAULTS.MAX_CONSECUTIVE_FAILURES
    ),
    m365Debug: parseString("M365_DEBUG", DEFAULTS.M365_DEBUG),
    m365HarnessPrompt: parseString(
      "M365_HARNESS_PROMPT",
      DEFAULTS.M365_HARNESS_PROMPT
    ),
    m365EnableInteractiveApproval: parseString(
      "M365_ENABLE_INTERACTIVE_APPROVAL",
      DEFAULTS.M365_ENABLE_INTERACTIVE_APPROVAL
    ),
  };

  if (loadConfigFile) {
    try {
      config.fileConfig = await loadConfig(config.configPath);
    } catch (err) {
      if (requireProxy || requireCopilotApi) {
        throw err;
      }
      config.fileConfig = null;
    }
  }

  return config;
}

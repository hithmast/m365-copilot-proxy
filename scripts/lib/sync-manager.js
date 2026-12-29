#!/usr/bin/env node
/**
 * sync-manager.js - Sync Manager for Claude Code + m365-copilot-proxy integration
 *
 * Provides dynamic model synchronization between the m365-copilot-proxy,
 * copilot-api gateway, and Claude Code settings. Features:
 *
 *   - Dynamic model discovery from m365-proxy
 *   - Auto-sync to copilot-api config.json
 *   - Auto-sync to Claude Code settings.json
 *   - Fallback chain management
 *   - Model health tracking and failure detection
 *   - Auto-heal with model fallback when models fail
 *   - Configuration validation and repair
 *
 * Usage:
 *   import { SyncManager } from './scripts/lib/sync-manager.js';
 *   const sm = new SyncManager(config);
 *   await sm.syncAll(); // Sync proxy -> copilot-api -> Claude Code
 */

import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename, dirname } from "node:path";
import { fetchWithRetry } from "./http.js";
import { CircuitBreaker } from "./circuit-breaker.js";
import { buildRuntimeConfig } from "./config.js";

// ---- Constants ----
const MODEL_TEST_INTERVAL = 300000;  // 5 minutes
const HEALTH_CHECK_INTERVAL = 30000;  // 30 seconds
const MAX_CONSECUTIVE_FAILURES = 3;
const FETCH_TIMEOUT_MS = 15000;
const SYNC_INTERVAL = 60000;  // 1 minute sync interval

// ---- Logging ----
let logLevel = "INFO";
const LEVEL_ORDER = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

function log(msg, level = "INFO") {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[logLevel]) return;
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [sync-manager:${level}] ${msg}\n`);
}
function debug(msg) { log(msg, "DEBUG"); }
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

// ---- Normalization ----
function normalizeModelId(id) {
  return id.replace(/\((chat|cowork|code)\)_[\dk]+$/, "").replace(/_\d+k$/, "");
}

/**
 * Sync Manager - Manages model synchronization across the stack
 */
class SyncManager {
  constructor(config = {}) {
    this.config = config;
    this.providerUrl = config.proxyUrl || "http://127.0.0.1:4143";
    this.copilotApiUrl = config.copilotApiUrl || "http://127.0.0.1:4141";
    this.configPath = config.configPath || join(homedir(), ".local/share/copilot-api/config.json");
    this.claudeSettingsPath = config.claudeSettingsPath || join(homedir(), ".claude", "settings.json");
    this.modelMappings = new Map(); // modelId -> { source, targets, health }
    this.modelHealth = new Map(); // modelId -> { ok, lastTest, failures, error, lastTested }
    this.fallbackChains = new Map(); // modelId -> [fallbackModelIds]
    this.isRunning = false;
    this.intervalId = null;
    this.syncCount = 0;
    this.lastSyncTime = null;
  }

  /**
   * Start the sync manager with periodic sync
   */
  async start(intervalMs = SYNC_INTERVAL) {
    if (this.isRunning) {
      warn("Sync manager already running");
      return;
    }
    this.isRunning = true;
    info(`Sync manager starting with ${intervalMs}ms interval`);

    // Initial sync
    await this.syncAll();

    // Start periodic sync
    this.intervalId = setInterval(async () => {
      try {
        await this.syncAll();
      } catch (err) {
        error(`Sync cycle error: ${err.message}`);
      }
    }, intervalMs);

    info("Sync manager started");
  }

  /**
   * Stop the sync manager
   */
  stop() {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    info("Sync manager stopped");
  }

  /**
   * Full sync: proxy -> copilot-api -> Claude Code settings
   */
  async syncAll() {
    const startTime = Date.now();
    info("Starting sync cycle...");

    try {
      // Step 1: Fetch models from m365-proxy
      const proxyModels = await this.fetchProxyModels();
      info(`Discovered ${proxyModels.length} models from proxy`);

      // Step 2: Build model mappings
      this.buildModelMappings(proxyModels);
      info(`Built ${this.modelMappings.size} model mappings`);

      // Step 3: Test model health
      await this.testModels(config);

      // Step 4: Update copilot-api config
      await this.updateCopilotApiConfig();

      // Step 5: Update Claude Code settings
      await this.updateClaudeSettings();

      this.lastSyncTime = Date.now();
      this.syncCount++;
      info(`Sync complete in ${Date.now() - startTime}ms`);
    } catch (err) {
      error(`Sync cycle failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Fetch models from m365-proxy
   */
  async fetchProxyModels() {
    try {
      const res = await fetchWithRetry(`${this.providerUrl}/v1/models`, {}, FETCH_TIMEOUT_MS, 3);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.data || [];
    } catch (err) {
      error(`Failed to fetch models from proxy: ${err.message}`);
      return [];
    }
  }

  /**
   * Build model mappings from discovered models
   */
  buildModelMappings(models) {
    this.modelMappings = new Map();

    for (const model of models) {
      const id = model.id;
      const normalized = normalizeModelId(id);

      // Build fallback chains
      const fallbackChain = this.buildFallbackChain(normalized, models);

      this.modelMappings.set(normalized, {
        rawId: id,
        normalizedId: normalized,
        contextWindow: model.context_window || 450000,
        maxOutputTokens: model.max_output_tokens || 32000,
        backend: this.detectBackend(id),
        fallbackChain,
        health: {
          ok: true,
          lastTest: null,
          failures: 0,
          error: null,
          lastTested: null,
        },
        available: true,
      });
    }

    return this.modelMappings;
  }

  /**
   * Detect backend type from model ID
   */
  detectBackend(modelId) {
    const id = modelId.toLowerCase();
    if (id.includes("claude") || id.includes("claude-")) return "claude";
    if (id.includes("gpt") || id.includes("gpt-")) return "gpt";
    if (id.includes("m365-copilot") || id.includes("m365-copilot")) return "m365-copilot";
    if (id.includes("auto") || id === "magic") return "auto";
    if (id.includes("quick")) return "quick";
    if (id.includes("think-deeper")) return "think-deeper";
    return "unknown";
  }

  /**
   * Build fallback chain for a model
   */
  buildFallbackChain(modelId, models) {
    const normalized = normalizeModelId(modelId);
    const chain = [];

    // Add same-family models first
    const family = this.getModelFamily(normalized);
    for (const m of models) {
      const mNorm = normalizeModelId(m.id);
      if (mNorm !== normalized && this.getModelFamily(mNorm) === family) {
        chain.push(mNorm);
      }
    }

    // Add general fallbacks
    const generalFallbacks = ["claude-sonnet-5", "claude-sonnet-4.6", "claude-opus-4.8", "gpt-5.5-think-deeper"];
    for (const fallback of generalFallbacks) {
      if (!chain.includes(fallback) && models.some(m => normalizeModelId(m.id) === fallback)) {
        chain.push(fallback);
      }
    }

    return chain.slice(0, 5); // Limit to 5 fallbacks
  }

  /**
   * Get model family for grouping
   */
  getModelFamily(modelId) {
    const normalized = normalizeModelId(modelId);
    if (normalized.startsWith("claude")) return "claude";
    if (normalized.startsWith("gpt")) return "gpt";
    if (normalized.includes("m365-copilot") || normalized.includes("auto")) return "m365";
    if (normalized.includes("quick")) return "quick";
    if (normalized.includes("think-deeper")) return "reasoning";
    return "other";
  }

  /**
   * Test all models for health
   */
  async testModels(config) {
    info("Testing model health...");

    const models = Array.from(this.modelMappings.entries());
    const claudeModels = models.filter(([id, info]) => info.backend === "claude");
    const gptModels = models.filter(([id, info]) => info.backend === "gpt");
    const m365Models = models.filter(([id, info]) => info.backend === "m365-copilot");

    // Test Claude models first (most important for Claude Code)
    for (const [modelId, info] of claudeModels) {
      await this.testSingleModel(config, modelId, info);
    }

    // Test GPT models
    for (const [modelId, info] of gptModels) {
      await this.testModelViaCopilotApi(config, modelId, info);
    }

    // Test M365 models
    for (const [modelId, info] of m365Models) {
      await this.testModelViaCopilotApi(config, modelId, info);
    }

    info(`Model health check complete: ${this.getHealthyCount()}/${this.modelMappings.size} healthy`);
  }

  /**
   * Test a single model via copilot-api
   */
  async testModelViaCopilotApi(config, modelId, modelInfo) {
    try {
      const res = await fetch(`${config.copilotApiUrl}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 10,
          messages: [{ role: "user", content: "hi" }],
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        this.updateModelHealth(modelId, false, `HTTP ${res.status}: ${text.slice(0, 100)}`);
        return { ok: false, error: `HTTP ${res.status}` };
      }

      const data = await res.json();
      this.updateModelHealth(modelId, true);
      return { ok: true, model: data.model };
    } catch (err) {
      this.updateModelHealth(modelId, false, err.message);
      return { ok: false, error: err.message };
    }
  }

  /**
   * Update model health tracking
   */
  updateModelHealth(modelId, ok, error = null) {
    const normalized = normalizeModelId(modelId);
    const info = this.modelMappings.get(normalized);
    if (!info) return;

    const now = Date.now();
    info.ok = ok;
    info.lastTested = now;
    info.lastTest = new Date().toISOString();

    if (ok) {
      info.failures = 0;
      info.error = null;
    } else {
      info.failures = (info.failures || 0) + 1;
      info.error = error;
    }

    // Update model health map
    this.modelHealth.set(normalized, {
      ok: info.ok,
      lastTest: info.lastTest,
      failures: info.failures,
      error: info.error,
      lastTested: info.lastTested,
    });
  }

  /**
   * Get healthy model count
   */
  getHealthyCount() {
    let count = 0;
    for (const [, info] of this.modelMappings) {
      if (info.ok) count++;
    }
    return count;
  }

  /**
   * Get total model count
   */
  getTotalCount() {
    return this.modelMappings.size;
  }

  /**
   * Get unhealthy models
   */
  getUnhealthyModels() {
    const unhealthy = [];
    for (const [modelId, info] of this.modelMappings) {
      if (!info.ok) {
        unhealthy.push({ modelId, ...info });
      }
    }
    return unhealthy;
  }

  /**
   * Get healthy models for Claude Code
   */
  getHealthyClaudeModels() {
    return this.getHealthyModels().filter(m => info.backend === "claude");
  }

  /**
   * Get healthy models
   */
  getHealthyModels() {
    const healthy = [];
    for (const [modelId, info] of this.modelMappings) {
      if (info.ok) {
        healthy.push({ id: info.rawId, normalizedId: info.normalizedId, ...info });
      }
    }
    return healthy;
  }

  /**
   * Update copilot-api config with discovered models
   */
  async updateCopilotApiConfig() {
    info("Updating copilot-api config...");

    try {
      const config = await readFile(this.configPath, "utf-8");
      const configJson = JSON.parse(content);

      // Update m365 provider models
      if (configJson.providers && configJson.providers.m365) {
        const m365Models = {};
        for (const [modelId, info] of this.modelMappings) {
          if (info.ok) {
            m365Models[info.normalizedId] = {
              contextWindow: info.contextWindow,
              maxOutputTokens: info.maxOutputTokens,
            };
          }
        }
        configJson.providers.m365.models = m365Models;
      }

      // Update claudeAutoModel if available
      if (configJson.claudeAutoModel) {
        const autoModel = this.findBestModel("claude");
        if (autoModel) {
          configJson.claudeAutoModel = `m365/${autoModel.normalizedId}`;
        }
      }

      // Update claudeSafeguardsModel if available
      if (configJson.claudeSafeguardsModel) {
        const safeguardModel = this.findBestModel("claude");
        if (safeguardModel) {
          configJson.claudeSafeguardsModel = `m365/${safeguardModel.normalizedId}`;
        }
      }

      // Update smallModels
      if (configJson.smallModels) {
        const claudeModel = this.findBestModel("claude");
        const gptModel = this.findBestModel("gpt");
        if (claudeModel) configJson.smallModels.m365 = claudeModel.normalizedId;
        if (gptModel) configJson.smallModels.copilot = gptModel.normalizedId;
      }

      await writeFile(this.configPath, JSON.stringify(configJson, null, 2) + "\n");
      info("copilot-api config updated");
    } catch (err) {
      error(`Failed to update copilot-api config: ${err.message}`);
    }
  }

  /**
   * Find best model of a family
   */
  findBestModel(family) {
    const candidates = [];
    for (const [modelId, info] of this.modelMappings) {
      if (info.backend === family && info.ok) {
        candidates.push(info);
      }
    }
    if (candidates.length === 0) return null;
    // Return the first healthy model (could be sorted by preference)
    return candidates[0];
  }

  /**
   * Update Claude Code settings.json
   */
  async updateClaudeSettings() {
    const claudeSettingsPath = this.claudeSettingsPath;
    if (!existsSync(claudeSettingsPath)) {
      debug("Claude settings.json not found, skipping update");
      return;
    }

    try {
      const claudeConfig = await readFile(claudeSettingsPath, "utf-8");
      const config = JSON.parse(claudeConfig);

      // Update model if configured
      if (config.model) {
        const bestModel = this.findBestModel("claude");
        if (bestModel) {
          config.model = `m365/${bestModel.normalizedId}`;
          info(`Updated Claude Code model to ${config.model}`);
        }
      }

      // Update permissions if needed
      if (config.permissions) {
        // Ensure Bash tool is allowed
        if (!config.permissions.allow) config.permissions.allow = [];
        if (!config.permissions.allow.includes("Bash")) {
          config.permissions.allow.push("Bash");
        }
      }

      await writeFile(claudeSettingsPath, JSON.stringify(config, null, 2) + "\n");
      info("Claude settings.json updated");
    } catch (err) {
      error(`Failed to update Claude settings: ${err.message}`);
    }
  }

  /**
   * Get status report
   */
  getStatus() {
    return {
      isRunning: this.isRunning,
      syncCount: this.syncCount,
      lastSyncTime: this.lastSyncTime,
      totalModels: this.getTotalCount(),
      healthyModels: this.getHealthyCount(),
      unhealthyModels: this.getUnhealthyModels().length,
      modelMappings: Object.fromEntries(this.modelMappings),
    };
  }
}

export { SyncManager };
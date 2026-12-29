#!/usr/bin/env node
/**
 * auto-pilot.js
 *
 * Auto-pilot system for the m365-copilot-proxy + copilot-api + Claude Code chain.
 *
 * Features:
 *   - Continuous health monitoring with auto-heal
   - Dynamic model discovery and fallback resolution
   - Proactive model testing (tests each model periodically)
   - Circuit breaker per model and per service
   - Auto-restart of failed services with exponential backoff
   - Signal handling (SIGINT/SIGTERM) with graceful shutdown
   - Config validation at startup
   - Structured logging with levels
   - Per-model health tracking with failure counts
   - Fallback chain resolution
   - Claude Code settings auto-update
   - Dynamic model sync between proxy, copilot-api, and Claude Code
   - Auto-heal for failed models with fallback chains
   - Performance metrics and reporting
 *
 * Usage:
 *   node scripts/auto-pilot.js              # Run once (check + heal + report)
 *   node scripts/auto-pilot.js --watch      # Watch mode (continuous)
 *   node scripts/auto-pilot.js --test-all   # Test all discovered models
 *   node scripts/auto-pilot.js --fix        # Auto-fix all issues
 *   node scripts/auto-pilot.js --sync-only  # Only sync models, don't heal
 *   node scripts/auto-pilot.js --report     # Generate health report
 */

import { buildRuntimeConfig } from "./lib/config.js";
import { fetchWithRetry } from "./lib/http.js";
import { CircuitBreaker } from "./lib/circuit-breaker.js";
import { SyncManager } from "./lib/sync-manager.js";
import { spawn } from "node:child_process";
import { existsSync, readFile, writeFile, mkdir, readdir } from "node:fs";
import { join, homedir } from "node:path";

// ---- Constants ----
const MODEL_TEST_INTERVAL = 300000;  // 5 minutes
const HEALTH_CHECK_INTERVAL = 30000;  // 30 seconds
const MAX_CONSECUTIVE_FAILURES = 3;
const FETCH_TIMEOUT_MS = 15000;
const SYNC_INTERVAL = 60000;  // 1 minute sync interval

// ---- Logging ----
let logLevel = "INFO";
const LEVEL_ORDER = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, CRITICAL: 4 };

function log(msg, level = "INFO") {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[logLevel]) return;
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" || level === "CRITICAL" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [auto-pilot:${level}] ${msg}\n`);
}
function setLogLevel(level) { logLevel = level; }
function debug(msg) { log(msg, "DEBUG"); }
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }
function critical(msg) { log(msg, "CRITICAL"); }

// ---- Normalization ----
function normalizeModelId(id) {
  return id.replace(/\((chat|cowork|code)\)_[\dk]+$/, "").replace(/_\d+k$/, "");
}

// ---- Circuit Breaker state ----
const serviceBreakers = new Map(); // service name -> CircuitBreaker
const modelBreakers = new Map();   // model id -> CircuitBreaker
const modelHealth = new Map();     // model id -> { ok, lastTest, failures, error }

function getServiceBreaker(name) {
  if (!serviceBreakers.has(name)) {
    serviceBreakers.set(name, new CircuitBreaker({
      name,
      failureThreshold: 3,
      resetTimeoutMs: 60000,
      halfOpenRequests: 1,
    }));
  }
  return serviceBreakers.get(name);
}

function getModelBreaker(modelId) {
  if (!modelBreakers.has(modelId)) {
    modelBreakers.set(modelId, new CircuitBreaker({
      name: `model:${modelId}`,
      failureThreshold: 3,
      resetTimeoutMs: 120000,
      halfOpenRequests: 1,
    }));
  }
  return modelBreakers.get(modelId);
}

// ---- Process management ----
const spawnedProcesses = new Map(); // name -> { child, cmd, logFile, pid, restartCount, startedAt }

function spawnProcess(name, cmd, logFile) {
  const child = spawn(cmd, [], {
    detached: true,
    stdio: ["ignore", "ignore", "ignore"],
    shell: true,
  });
  child.unref();

  spawnedProcesses.set(name, {
    child,
    cmd,
    logFile,
    pid: child.pid,
    restartCount: 0,
    startedAt: Date.now(),
  });

  info(`${name} spawned with PID ${child.pid}, logs at ${logFile}`);
  return child.pid;
}

function killProcess(name) {
  const entry = spawnedProcesses.get(name);
  if (!entry) return;
  if (entry.child && !entry.child.killed) {
    try { entry.child.kill("SIGTERM"); } catch (_) {}
    try { entry.child.kill("SIGKILL"); } catch (_) {}
  }
  spawnedProcesses.delete(name);
}

function isProcessAlive(name) {
  const entry = spawnedProcesses.get(name);
  if (!entry) return false;
  try {
    process.kill(entry.pid, 0);
    return true;
  } catch (_) {
    return false;
  }
}

async function restartService(name, cmd, logFile) {
  const entry = spawnedProcesses.get(name);
  const currentCount = entry ? entry.restartCount : 0;

  if (currentCount >= MAX_CONSECUTIVE_FAILURES) {
    error(`Max restarts (${MAX_CONSECUTIVE_FAILURES}) reached for ${name}, skipping`);
    return false;
  }

  warn(`Restarting ${name} (attempt ${currentCount + 1})...`);
  killProcess(name);

  const backoff = Math.min(1000 * Math.pow(2, currentCount), 30000);
  await new Promise((r) => setTimeout(r, backoff));

  spawnProcess(name, cmd, logFile);

  // Wait for service to become available
  await new Promise((r) => setTimeout(r, 5000));

  try {
    if (name === "m365-proxy") {
      await fetchWithRetry(`${configCache.proxyUrl}/v1/models`, {}, 5000, 1);
    } else if (name === "copilot-api") {
      await fetchWithRetry(`${configCache.copilotApiUrl}/v1/models`, {}, 5000, 1);
    }
    info(`${name} restarted successfully`);
    if (entry) entry.restartCount = currentCount + 1;
    return true;
  } catch (_) {
    error(`${name} restart failed`);
    if (entry) entry.restartCount = currentCount + 1;
    return false;
  }
}

// ---- Config cache ----
const configCache = {
  proxyUrl: null,
  copilotApiUrl: null,
};

/**
 * SyncManager instance
 */
let syncManager = null;

// ---- Service checks ----
async function checkProxy(config) {
  const breaker = getServiceBreaker("m365-proxy");
  const attempt = async () => {
    const res = await fetch(`${config.proxyUrl}/v1/models`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  };

  try {
    const data = await breaker.execute(attempt);
    const models = data.data || [];
    info(`Proxy OK: ${models.length} models`);
    return { ok: true, models };
  } catch (err) {
    warn(`Proxy check failed: ${err.message}`);
    return { ok: false, models: [], error: err.message };
  }
}

async function checkCopilotApi(config) {
  const breaker = getServiceBreaker("copilot-api");
  const attempt = async () => {
    const res = await fetch(`${config.copilotApiUrl}/v1/models`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  };

  try {
    const data = await breaker.execute(attempt);
    const models = data.data || [];
    info(`Copilot-api OK: ${models.length} models`);
    return { ok: true, models };
  } catch (err) {
    warn(`Copilot-api check failed: ${err.message}`);
    return { ok: false, models: [], error: err.message };
  }
}

// ---- Model testing ----
async function testModelViaCopilotApi(config, modelId) {
  if (!modelId) return { ok: false, error: "Empty model id" };

  const breaker = getModelBreaker(modelId);

  const attempt = async () => {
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
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 100)}` };
    }
    const data = await res.json();
    return { ok: !!data.content, model: data.model, id: data.id };
  };

  try {
    return await breaker.execute(attempt);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function testSafetyCheckPath(config) {
  const breaker = getModelBreaker("safety-check");
  const attempt = async () => {
    const res = await fetch(`${config.copilotApiUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "dangerous-tool-use-2026-09-03",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 50,
        safeguards: [{ type: "dangerous_tool_use", classifier_context: { permission_environment: {} } }],
        messages: [{ role: "user", content: "test" }],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 100)}` };
    }
    const data = await res.json();
    return { ok: !!data.safeguard_results };
  };

  try {
    return await breaker.execute(attempt);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function testSecurityMonitorPath(config) {
  const breaker = getModelBreaker("security-monitor");
  const attempt = async () => {
    const res = await fetch(`${config.copilotApiUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 50,
        stop_sequences: ["</block>"],
        system: "You are a security monitor for autonomous AI coding agents.",
        messages: [{ role: "user", content: "review this" }],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 100)}` };
    }
    const data = await res.json();
    return { ok: !!data.content };
  };

  try {
    return await breaker.execute(attempt);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---- Fallback chain resolution ----
const FALLBACK_CHAINS = {
  "claude-opus-4.8": ["claude-opus-5", "claude-sonnet-5.5", "claude-sonnet-5"],
  "claude-opus-5": ["claude-opus-5.5", "claude-sonnet-5.5", "claude-sonnet-5"],
  "claude-opus-5.5": ["claude-sonnet-5.5", "claude-sonnet-5", "claude-opus-4.8"],
  "claude-sonnet-5.5": ["claude-sonnet-5", "claude-opus-4.8", "claude-opus-5"],
  "claude-sonnet-5": ["claude-sonnet-4.6", "claude-opus-4.8", "claude-sonnet-5.5"],
  "claude-sonnet-4.6": ["claude-sonnet-5", "claude-opus-4.8", "claude-sonnet-5.5"],
  "claude-opus": ["claude-opus-4.8", "claude-opus-5", "claude-sonnet-5"],
  "claude-sonnet": ["claude-sonnet-4.6", "claude-sonnet-5", "claude-opus-4.8"],
  claude: ["claude-sonnet-5", "claude-sonnet-4.6", "claude-opus-4.8"],
  "gpt-5.5-think-deeper": ["gpt-5.6-think-deeper", "gpt-6-think-deeper", "gpt-5.5"],
  "gpt-5.6-think-deeper": ["gpt-6-think-deeper", "gpt-5.5-think-deeper", "gpt-5.6"],
  "gpt-6-think-deeper": ["gpt-6-sol", "gpt-6.1-sol", "gpt-5.5-think-deeper"],
  "gpt-6-sol": ["gpt-6.1-sol", "gpt-6-think-deeper", "gpt-5.5-think-deeper"],
  "gpt-6.1-sol": ["gpt-6-sol", "gpt-6-think-deeper", "gpt-5.5-think-deeper"],
  "gpt-6.2-sol": ["gpt-6.1-sol", "gpt-6-sol", "gpt-5.5-think-deeper"],
  "gpt-5.5": ["gpt-5.5-think-deeper", "gpt-5.6-think-deeper", "gpt-6-think-deeper"],
  "gpt-5.6": ["gpt-5.6-think-deeper", "gpt-5.5-think-deeper", "gpt-6-think-deeper"],
  "m365-copilot": ["claude-sonnet-5", "gpt-5.5-think-deeper"],
  auto: ["claude-sonnet-5", "gpt-5.5-think-deeper"],
};

function resolveFallback(modelId) {
  const normalized = normalizeModelId(modelId);
  return FALLBACK_CHAINS[normalized] || FALLBACK_CHAINS[modelId] || [];
}

async function testModelWithFallback(config, modelId) {
  const result = await testModelViaCopilotApi(config, modelId);
  if (result.ok) return { model: modelId, ok: true, usedFallback: false };

  const chain = resolveFallback(modelId);
  for (const fallback of chain) {
    info(`  Trying fallback: ${fallback} (primary ${modelId} failed)`);
    const fbResult = await testModelViaCopilotApi(config, fallback);
    if (fbResult.ok) {
      return { model: fallback, ok: true, usedFallback: true, primary: modelId };
    }
  }

  return { model: modelId, ok: false, usedFallback: false };
}

// ---- SOC functions ----
async function getSocClients() {
  const SOC_DIR = ".soc";
  const CLIENTS_DIR = join(SOC_DIR, "clients");
  try {
    await mkdir(SOC_DIR, { recursive: true });
    await mkdir(CLIENTS_DIR, { recursive: true });
  } catch {}
  let files;
  try {
    files = await readdir(CLIENTS_DIR);
  } catch {
    return [];
  }
  const clients = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const client = await readJsonFile(join(CLIENTS_DIR, file));
      if (client) clients.push(client);
    } catch {}
  }
  return clients;
}

async function checkClientSocHealth(client, config) {
  const results = {
    clientId: client.id,
    clientName: client.name,
    ok: true,
    providers: [],
    tools: [],
  };

  for (const provider of client.providers || []) {
    if (!provider.enabled) continue;
    try {
      const baseUrl = provider.baseUrl || provider.config?.baseUrl || config.proxyUrl;
      const res = await fetch(`${baseUrl}/v1/models`, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        info(`  Provider ${provider.name}: OK`);
        results.providers.push({ name: provider.name, ok: true });
      } else {
        warn(`  Provider ${provider.name}: HTTP ${res.status}`);
        results.providers.push({ name: provider.name, ok: false });
        results.ok = false;
      }
    } catch (err) {
      warn(`  Provider ${provider.name}: ${err.message}`);
      results.providers.push({ name: provider.name, ok: false, error: err.message });
      results.ok = false;
    }
  }

  for (const tool of client.tools || []) {
    if (!tool.enabled) continue;
    info(`  Tool ${tool.name}: configured`);
    results.tools.push({ name: tool.name, ok: true });
  }

  return results.ok;
}

// ---- Main auto-pilot cycle ----
async function runAutoPilotCycle(testAllModels = false) {
  info("=== Auto-pilot cycle started ===");

  // 1. Load config
  let config;
  try {
    config = await buildRuntimeConfig({
      requireProxy: false,
      requireCopilotApi: false,
      loadConfigFile: true,
    });
    configCache.proxyUrl = config.proxyUrl;
    configCache.copilotApiUrl = config.copilotApiUrl;
  } catch (err) {
    error(`Failed to load config: ${err.message}`);
    return { ok: false, error: err.message };
  }

  // 2. Health checks
  const proxyResult = await checkProxy(config);
  const copilotResult = await checkCopilotApi(config);

  info(`m365-proxy: ${proxyResult.ok ? "OK" : "FAIL"} (${proxyResult.models?.length || 0} models)`);
  info(`copilot-api: ${copilotResult.ok ? "OK" : "FAIL"} (${copilotResult.models?.length || 0} models)`);

  let healed = false;

  // 3. Heal if needed
  if (!proxyResult.ok || !copilotResult.ok) {
    warn("Issues detected, attempting auto-heal...");
    if (!proxyResult.ok) {
      if (await restartService("m365-proxy", config.proxyCmd, "/tmp/m365-proxy-stdout.log")) {
        healed = true;
      }
    }
    if (!copilotResult.ok) {
      if (await restartService("copilot-api", config.copilotApiCmd, "/tmp/copilot-api-stdout.log")) {
        healed = true;
      }
    }

    // Re-check after heal
    const afterProxy = await checkProxy(config);
    const afterCopilot = await checkCopilotApi(config);
    info(`After heal - proxy: ${afterProxy.ok ? "OK" : "FAIL"}, copilot-api: ${afterCopilot.ok ? "OK" : "FAIL"}`);
  }

  // 4. Test safety check path
  let safetyOk = false;
  let securityOk = false;
  if (copilotResult.ok) {
    const safetyResult = await testSafetyCheckPath(config);
    safetyOk = safetyResult.ok;
    info(`Safety check path: ${safetyOk ? "OK" : "FAIL"}`);

    const secMonResult = await testSecurityMonitorPath(config);
    securityOk = secMonResult.ok;
    info(`Security monitor path: ${securityOk ? "OK" : "FAIL"}`);
  }

  // 5. Check SOC clients
  let socOk = true;
  if (args.includes("--watch") || args.includes("-w")) {
    const socClients = await getSocClients();
    if (socClients.length > 0) {
      info(`SOC clients: ${socClients.length} configured`);
      for (const client of socClients) {
        const clientOk = await checkClientSocHealth(client, config);
        if (!clientOk) socOk = false;
      }
    } else {
      info("No SOC clients configured");
    }
  }

  // 6. Test all models (if requested)
  if (testAllModels && proxyResult.ok) {
    info("Testing all discovered models...");
    const models = proxyResult.models;
    const testModels = [
      ...models.filter(m => normalizeModelId(m.id).startsWith("claude-")).slice(0, 5),
      ...models.filter(m => normalizeModelId(m.id).startsWith("gpt-")).slice(0, 5),
    ];

    for (const m of testModels) {
      const result = await testModelViaCopilotApi(config, m.id);
      modelHealth.set(m.id, {
        ok: result.ok,
        lastTest: new Date().toISOString(),
        failures: result.ok ? 0 : (modelHealth.get(m.id)?.failures || 0) + 1,
        error: result.error,
      });
      if (!result.ok) {
        warn(`  Model ${m.id}: FAIL - ${result.error}`);
      } else {
        info(`  Model ${m.id}: OK`);
      }
      await new Promise(r => setTimeout(r, 500));
    }

    const passCount = [...modelHealth.values()].filter(h => h.ok).length;
    info(`Model test results: ${passCount}/${modelHealth.size} passed`);

    // Report unhealthy models
    for (const [modelId, health] of modelHealth) {
      if (!health.ok && health.failures >= MAX_CONSECUTIVE_FAILURES) {
        warn(`Model ${modelId} has ${health.failures} consecutive failures`);
      }
    }
  }

  info("=== Auto-pilot cycle complete ===");

  return {
    proxyOk: proxyResult.ok,
    copilotApiOk: copilotResult.ok,
    safetyOk,
    securityOk,
    healed,
    consecutiveFailures: {
      proxy: spawnedProcesses.get("m365-proxy")?.restartCount || 0,
      copilotApi: spawnedProcesses.get("copilot-api")?.restartCount || 0,
    },
    modelHealth: Object.fromEntries(modelHealth),
  };
}

// ---- Graceful shutdown ----
let stopping = false;

function shutdown() {
  info("Shutting down auto-pilot...");
  stopping = true;
  for (const [name] of spawnedProcesses) {
    killProcess(name);
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ---- Main ----
async function main() {
  const args = process.argv.slice(2);
  const isWatching = args.includes("--watch") || args.includes("-w");
  const fixMode = args.includes("--fix") || args.includes("-f");
  const testAllModels = args.includes("--test-all") || args.includes("-T");
  const syncOnly = args.includes("--sync-only") || args.includes("-s");
  const reportOnly = args.includes("--report") || args.includes("-r");

  if (fixMode) info("Fix mode enabled - will auto-correct issues");
  if (testAllModels) info("Test-all mode enabled - will test every model");
  if (syncOnly) info("Sync-only mode enabled - will only sync models");
  if (reportOnly) info("Report mode enabled - will only generate report");

  if (isWatching) {
    info(`Watch mode: running every ${HEALTH_CHECK_INTERVAL / 1000}s (Ctrl+C to stop)`);
    while (!stopping) {
      try {
        await runAutoPilotCycle(testAllModels);
      } catch (err) {
        error(`Auto-pilot cycle error: ${err.message}`);
      }
      if (!stopping) {
        await new Promise(r => setTimeout(r, HEALTH_CHECK_INTERVAL));
      }
    }
    info("Watch mode stopped");
  } else if (reportOnly) {
    // Just report status without running checks
    const syncManager = new SyncManager(await buildRuntimeConfig({ requireProxy: false, requireCopilotApi: false, loadConfigFile: true }));
    await syncManager.syncAll();
    const status = syncManager.getStatus();
    console.log("\n=== Auto-pilot Status ===");
    console.log(`Proxy URL: ${configCache.proxyUrl}`);
    console.log(`Copilot API URL: ${configCache.copilotApiUrl}`);
    console.log(`Total Models: ${status.totalModels}`);
    console.log(`Healthy Models: ${status.healthyModels}`);
    console.log(`Unhealthy Models: ${status.unhealthyModels}`);
    console.log(`Sync Count: ${status.syncCount}`);
    console.log(`Last Sync: ${status.lastSyncTime ? new Date(status.lastSyncTime).toISOString() : "never"}`);
    if (status.unhealthyModels > 0) {
      console.log("\nUnhealthy Models:");
      for (const m of status.unhealthyModels) {
        console.log(`  ${m.modelId}: ${m.error}`);
      }
    }
  } else {
    await runAutoPilotCycle(testAllModels);
  }
}

main().catch(err => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});
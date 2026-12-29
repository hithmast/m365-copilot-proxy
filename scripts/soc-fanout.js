#!/usr/bin/env node
/**
 * SOC Fan-out Agent System
 *
 * Distributes security analysis tasks across multiple M365 Copilot proxy
 * instances, models, and agents for parallel processing. Used for:
 *   - Parallel threat analysis across multiple models
 *   - Consensus-based security decision making
 *   - Redundant analysis for critical security events
 *   - Load balancing across multiple proxy instances
 *
 * Features:
 *   - Fan-out security analysis to multiple models simultaneously
 *   - Consensus voting for security decisions
 *   - Failover between providers
 *   - Result aggregation and deduplication
 *   - Timeout and retry handling per agent
 *
 * Usage:
 *   node scripts/soc-fanout.js <command> [args]
 *
 * Commands:
 *   fan-out <analysis-type> <target> [--models <model1,model2>] [--providers <provider1,provider2>]
 *   fan-out-all <analysis-type> <target> [--providers <provider1,provider2>]
 *   consensus <analysis-type> <target> [--threshold <percentage>]
 *   list-providers
 */

import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fetch } from "node:undici";

// ---- Constants ----
const SOC_DIR = ".soc";
const CLIENTS_DIR = join(SOC_DIR, "clients");

// ---- Logging ----
function log(msg, level = "INFO") {
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [soc-fanout:${level}] ${msg}\n`);
}
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

/**
 * Ensure SOC directory exists.
 */
async function ensureSocDirs() {
  await mkdir(SOC_DIR, { recursive: true });
  await mkdir(join(SOC_DIR, "clients"), { recursive: true });
}

/**
 * Read JSON file safely.
 */
async function readJsonFile(filePath) {
  try {
    const content = await readFile(filePath, "utf-8");
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/**
 * Get all SOC clients.
 */
async function getSocClients() {
  await ensureSocDirs();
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

/**
 * Get all enabled providers from all clients.
 */
async function getAllProviders() {
  const clients = await getSocClients();
  const providers = [];

  for (const client of clients) {
    for (const provider of client.providers || []) {
      if (provider.enabled) {
        providers.push({
          ...provider,
          clientId: client.id,
          clientName: client.name,
        });
      }
    }
  }

  return providers;
}

/**
 * Get all enabled tools from all clients.
 */
async function getAllTools() {
  const clients = await getSocClients();
  const tools = [];

  for (const client of clients) {
    for (const tool of client.tools || []) {
      if (tool.enabled) {
        tools.push({
          ...tool,
          clientId: client.id,
          clientName: client.name,
        });
      }
    }
  }

  return tools;
}

/**
 * Send a request to a provider.
 */
async function sendToProvider(provider, payload, options = {}) {
  const startTime = Date.now();

  try {
    const baseUrl = provider.baseUrl || provider.config?.baseUrl || "http://localhost:4143/v1";
    const apiKey = provider.apiKey || provider.config?.apiKey || "not-needed";

    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: payload.model || provider.defaultModel || "m365-copilot",
        messages: payload.messages || [{ role: "user", content: payload.content || payload.query }],
        max_tokens: payload.maxTokens || 1000,
        temperature: payload.temperature ?? 0.7,
        ...(options.extraBody || {}),
      }),
      signal: AbortSignal.timeout(options.timeoutMs || 30000),
    });

    const duration = Date.now() - startTime;

    if (!res.ok) {
      return {
        providerId: provider.id,
        providerName: provider.providerName,
        clientId: provider.clientId,
        clientName: provider.clientName,
        success: false,
        error: `HTTP ${res.status}`,
        duration,
        response: null,
      };
    }

    const data = await res.json();

    return {
      providerId: provider.id,
      providerName: provider.providerName,
      clientId: provider.clientId,
      clientName: provider.clientName,
      success: true,
      error: null,
      duration,
      response: data,
    };
  } catch (err) {
    const duration = Date.now() - startTime;

    return {
      providerId: provider.id,
      providerName: provider.providerName,
      clientId: provider.clientId,
      clientName: provider.clientName,
      success: false,
      error: err.message,
      duration,
      response: null,
    };
  }
}

/**
 * Fan-out a request to multiple providers.
 */
async function fanOut(payload, providers, options = {}) {
  const maxConcurrency = options.maxConcurrency || 5;
  const timeoutMs = options.timeoutMs || 30000;

  info(`Fanning out to ${providers.length} provider(s)`);

  const results = [];
  const semaphore = new Array(maxConcurrency).fill(null);

  async function processProvider(provider) {
    return sendToProvider(provider, payload, { timeoutMs });
  }

  // Process with concurrency limit
  for (let i = 0; i < providers.length; i += maxConcurrency) {
    const batch = providers.slice(i, i + maxConcurrency);
    const batchResults = await Promise.all(batch.map(p => processProvider(p)));
    results.push(...batchResults);
  }

  return results;
}

/**
 * Command: fan-out <analysis-type> <target>
 */
async function fanOutCommand(args) {
  const modelArg = args.find((a) => a.startsWith("--models="));
  const modelsArg = modelArg ? modelArg.split("=")[1] : null;
  const providerArg = args.find((a) => a.startsWith("--providers="));
  const providerArgValue = providerArg ? providerArg.split("=")[1] : null;
  const maxConcurrencyArg = args.find((a) => a.startsWith("--max-concurrency="));
  const maxConcurrency = maxConcurrencyArg ? parseInt(maxConcurrencyArg.split("=")[1]) : 5;

  const analysisType = args[1];
  const target = args[2];

  if (!analysisType || !target) {
    error("Usage: node scripts/soc-fanout.js fan-out <analysis-type> <target> [--models <model1,model2>] [--providers <provider1,provider2>]");
    process.exit(1);
  }

  // Get providers
  let providers;
  if (providerArgValue) {
    const providerNames = providerArgValue.split(",");
    const allProviders = await getAllProviders();
    providers = allProviders.filter(p => providerNames.includes(p.name) || providerNames.includes(p.id));
  } else {
    providers = await getAllProviders();
  }

  if (providers.length === 0) {
    error("No providers available. Add providers to clients first.");
    process.exit(1);
  }

  info(`Fan-out: ${analysisType} targeting ${target} across ${providers.length} provider(s)`);

  // Build payload
  const payload = {
    model: modelsArg ? modelsArg.split(",")[0] : undefined,
    messages: [{
      role: "user",
      content: `Perform ${analysisType} analysis on: ${target}\n\nProvide a detailed security analysis with findings, risk level, and recommendations.`,
    }],
    maxTokens: 2000,
    temperature: 0.3,
  };

  // Fan out
  const results = await fanOut(payload, providers, { maxConcurrency, timeoutMs: 30000 });

  // Report results
  console.log("\nFan-out Results:");
  console.log("================");
  let successCount = 0;
  for (const result of results) {
    const status = result.success ? "✓" : "✗";
    console.log(`  ${status} ${result.providerName} (${result.providerType || "unknown"}) - ${result.duration}ms`);
    if (result.success) successCount++;
    if (result.error) console.log(`    Error: ${result.error}`);
  }
  console.log(`\nSuccessful: ${successCount}/${results.length}`);

  return results;
}

/**
 * Command: consensus <analysis-type> <target>
 */
async function consensusCommand(args) {
  const thresholdArg = args.find((a) => a.startsWith("--threshold="));
  const threshold = thresholdArg ? parseFloat(thresholdArg.split("=")[1]) : 0.5;

  const analysisType = args[1];
  const target = args[2];

  if (!analysisType || !target) {
    error("Usage: node scripts/soc-fanout.js consensus <analysis-type> <target> [--threshold <0-1>]");
    process.exit(1);
  }

  info(`Consensus analysis: ${analysisType} targeting ${target} (threshold: ${threshold * 100}%)`);

  // Get all providers
  const providers = await getAllProviders();
  if (providers.length === 0) {
    error("No providers available.");
    process.exit(1);
  }

  const payload = {
    messages: [{
      role: "user",
      content: `Perform ${analysisType} analysis on: ${target}\n\nRespond with a JSON object containing: {\"verdict\": \"safe|suspicious|malicious\", \"confidence\": <0-1>, \"reasoning\": \"<brief explanation>\", \"recommendations\": [<list>]}`,
    }],
    maxTokens: 1000,
    temperature: 0.3,
  };

  const results = await fanOut(payload, providers, { maxConcurrency: providers.length, timeoutMs: 30000 });

  // Aggregate results
  const successful = results.filter(r => r.success && r.response);
  const verdicts = successful.map(r => {
    try {
      const content = r.response.choices?.[0]?.message?.content || "";
      const parsed = JSON.parse(content);
      return { provider: result.providerName, ...parsed };
    } catch {
      return { provider: result.providerName, verdict: "unknown", confidence: 0, reasoning: "Parse failed" };
    }
  });

  // Calculate consensus
  const verdictCounts = {};
  let totalConfidence = 0;
  for (const v of verdicts) {
    verdictCounts[v.verdict] = (verdictCounts[v.verdict] || 0) + 1;
    totalConfidence += v.confidence || 0;
  }

  const totalVerdicts = verdicts.length;
  const consensusVerdict = Object.entries(verdictCounts).sort((a, b) => b[1] - a[1])[0];
  const consensusPercentage = consensusVerdict ? (consensusVerdict[1] / totalVerdicts) * 100 : 0;
  const avgConfidence = totalVerdicts > 0 ? totalConfidence / totalVerdicts : 0;

  console.log("\nConsensus Results:");
  console.log("==================");
  console.log(`Total responses: ${totalVerdicts}`);
  console.log(`Consensus verdict: ${consensusVerdict?.[0] || "none"} (${consensusPercentage.toFixed(1)}%)`);
  console.log(`Average confidence: ${(avgConfidence * 100).toFixed(1)}%`);
  console.log(`\nVerdict breakdown:`);
  for (const [verdict, count] of Object.entries(verdictCounts)) {
    console.log(`  ${verdict}: ${count} (${((count / totalVerdicts) * 100).toFixed(1)}%)`);
  }

  const meetsThreshold = consensusPercentage >= (threshold * 100);
  console.log(`\nThreshold (${(threshold * 100).toFixed(0)}%): ${meetsThreshold ? "MET" : "NOT MET"}`);

  return {
    consensusVerdict: consensusVerdict?.[0],
    consensusPercentage,
    avgConfidence,
    totalVerdicts,
    verdicts,
    meetsThreshold,
  };
}

// Main
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case "fan-out": {
      await fanOutCommand(args);
      break;
    }
    case "consensus": {
      await consensusCommand(args);
      break;
    }
    case "list-providers": {
      const providers = await getAllProviders();
      console.log("\nAvailable Providers:");
      console.log("===================");
      for (const p of providers) {
        console.log(`  ${p.name} (${p.type}) - Client: ${p.clientName} (${p.clientId})`);
      }
      if (providers.length === 0) {
        console.log("  No providers found.");
      }
      break;
    }
    default:
      console.log(`
Usage: node scripts/soc-fanout.js <command> [args]

Commands:
  fan-out <analysis-type> <target> [--models <model1,model2>] [--providers <provider1,provider2>] [--max-concurrency <n>]
    Fan-out analysis request to multiple providers
  consensus <analysis-type> <target> [--threshold <0-1>]
    Get consensus from all providers on an analysis
  list-providers
    List all available providers

Examples:
  node scripts/soc-fanout.js fan-out threat-analysis "192.168.1.100" --providers m365-proxy-1,m365-proxy-2
  node scripts/soc-fanout.js consensus threat-analysis "suspicious-domain.com" --threshold 0.7
  node scripts/soc-fanout.js list-providers
      `);
      process.exit(1);
  }
}

main().catch((err) => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});
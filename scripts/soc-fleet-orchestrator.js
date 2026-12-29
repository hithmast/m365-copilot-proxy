#!/usr/bin/env node
/**
 * soc-fleet-orchestrator.js
 *
 * SOC Fleet Orchestrator - Multi-tenant SOC automation with MCP connections,
 * fan-out agents and subagents for the full SOC lifecycle.
 *
 * Features:
 *   - Multi-client SOC management (Acme Corp, Globex, Soylent, etc.)
 *   - MCP server connection per client
 *   - Fan-out agent distribution across clients
 *   - Subagent recursion for deep investigation
 *   - Full SOC lifecycle: Detect → Triage → Investigate → Contain → Eradicate → Recover → Report
 *   - Throttle-aware request pacing
 *   - Parallel execution with configurable limits
 *
 * Usage:
 *   node scripts/soc-fleet-orchestrator.js list-clients
 *   node scripts/soc-fleet-orchestrator.js run-playbook <client> <playbook>
 *   node scripts/soc-fleet-orchestrator.js fanout <client> <incident-type>
 *   node scripts/soc-fleet-orchestrator.js health-check
 *   node scripts/soc-fleet-orchestrator.js throttle-status
 */

import { readFile, readdir, stat, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fetchWithRetry } from "./lib/http.js";
import { CircuitBreaker } from "./lib/circuit-breaker.js";

// ---- Constants ----
const SOC_DIR = join(process.cwd(), ".soc");
const CLIENTS_DIR = join(SOC_DIR, "clients");
const MCP_SERVERS_DIR = join(SOC_DIR, "mcp-servers");
const PLAYBOOKS_DIR = join(SOC_DIR, "playbooks");
const INCIDENTS_DIR = join(SOC_DIR, "incidents");
const PROXY_URL = "http://localhost:4143";
const COPILOT_API_URL = "http://localhost:4141";
const MAX_PARALLEL_CLIENTS = 3;
const FANOUT_TIMEOUT = 300000; // 5 minutes

// ---- Logging ----
let logLevel = "INFO";
const LEVEL_ORDER = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

function log(msg, level = "INFO") {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[logLevel]) return;
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [soc-fleet:${level}] ${msg}\n`);
}
function debug(msg) { log(msg, "DEBUG"); }
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

// ---- Circuit Breakers ----
const clientBreakers = new Map();
function getClientBreaker(clientId) {
  if (!clientBreakers.has(clientId)) {
    clientBreakers.set(clientId, new CircuitBreaker({
      name: `client:${clientId}`,
      failureThreshold: 3,
      resetTimeoutMs: 60000,
      halfOpenRequests: 1,
    }));
  }
  return clientBreakers.get(clientId);
}

// ---- SOC Client Management ----
async function loadClients() {
  const clients = [];
  try {
    await mkdir(CLIENTS_DIR, { recursive: true });
  } catch {}
  let files;
  try {
    files = await readdir(CLIENTS_DIR);
  } catch {
    return clients;
  }
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const content = await readFile(join(CLIENTS_DIR, file), "utf-8");
      const client = JSON.parse(content);
      clients.push(client);
    } catch (err) {
      error(`Failed to load client ${file}: ${err.message}`);
    }
  }
  return clients;
}

async function getClient(clientId) {
  const clients = await loadClients();
  return clients.find(c => c.id === clientId);
}

// ---- Throttle Status ----
async function getThrottleStatus() {
  try {
    const res = await fetch(`${PROXY_URL}/v1/models`);
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const models = data.data || [];
    const claudeModels = models.filter(m => m.id.includes("claude"));
    return {
      ok: true,
      proxyUrl: PROXY_URL,
      copilotApiUrl: COPILOT_API_URL,
      totalModels: models.length,
      claudeModels: claudeModels.length,
      throttleNote: "Account may be throttled by M365 - see /tmp/m365-proxy-stdout.log",
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---- MCP Connection Test ----
async function testMcpConnection(client) {
  const results = [];
  for (const mcp of client.mcpServers || []) {
    if (!mcp.enabled) continue;
    try {
      const provider = client.providers?.find(p => p.name === mcp.name.replace("soc-mcp-", ""));
      const baseUrl = provider?.config?.baseUrl || PROXY_URL;
      const res = await fetchWithRetry(`${baseUrl}/v1/models`, {}, 10000, 2);
      results.push({
        name: mcp.name,
        enabled: mcp.enabled,
        baseUrl,
        ok: res.ok,
        status: res.ok ? "connected" : `HTTP ${res.status}`,
      });
    } catch (err) {
      results.push({
        name: mcp.name,
        enabled: mcp.enabled,
        ok: false,
        status: `error: ${err.message}`,
      });
    }
  }
  return results;
}

// ---- Fan-out Agent Execution ----
async function runFanoutAgent(client, stage, context = {}) {
  const breaker = getClientBreaker(client.id);
  const attempt = async () => {
    info(`  Fan-out agent: ${client.id} → stage "${stage}"`);
    // Simulate agent work by calling the proxy
    const res = await fetch(`${COPILOT_API_URL}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: client.providers?.[0]?.config?.model || "claude-sonnet-5",
        max_tokens: 500,
        messages: [{
          role: "user",
          content: `SOC fan-out agent for client ${client.name} (${client.id}). Stage: ${stage}. Context: ${JSON.stringify(context)}. Execute this SOC lifecycle stage and return findings.`,
        }],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return await res.json();
  };

  try {
    return await breaker.execute(attempt);
  } catch (err) {
    error(`  Fan-out agent failed: ${client.id} → ${stage}: ${err.message}`);
    return { ok: false, error: err.message, clientId: client.id, stage };
  }
}

// ---- Subagent Recursion ----
async function runSubagent(client, stage, depth, maxDepth, context = {}) {
  if (depth >= maxDepth) {
    info(`  Subagent max depth reached: ${client.id} → ${stage} (depth ${depth}/${maxDepth})`);
    return { ok: true, depth, stage, clientId: client.id, maxDepthReached: true };
  }

  info(`  Subagent: ${client.id} → ${stage} (depth ${depth}/${maxDepth})`);
  const result = await runFanoutAgent(client, stage, { ...context, subagentDepth: depth });

  // Spawn child subagents for deeper investigation
  if (result.ok && depth < maxDepth - 1) {
    const childStages = ["investigate", "analyze", "correlate"];
    const children = [];
    for (const childStage of childStages) {
      children.push(runSubagent(client, `${stage}:${childStage}`, depth + 1, maxDepth, { ...context, parentStage: stage }));
    }
    const childResults = await Promise.all(children);
    return { ...result, subagents: childResults };
  }

  return result;
}

// ---- Full SOC Lifecycle ----
const SOC_LIFECYCLE_STAGES = [
  "detect",
  "triage",
  "investigate",
  "contain",
  "eradicate",
  "recover",
  "report",
];

async function runSocLifecycle(client, incidentType, context = {}) {
  const { fanoutConfig = {} } = client;
  const maxDepth = fanoutConfig.subagentDepth || 2;
  const results = {
    clientId: client.id,
    clientName: client.name,
    incidentType,
    startedAt: new Date().toISOString(),
    stages: [],
    overall: "pending",
  };

  info(`Starting SOC lifecycle for ${client.name} (${client.id}) - incident: ${incidentType}`);

  for (const stage of SOC_LIFECYCLE_STAGES) {
    const stageResult = await runSubagent(client, stage, 0, maxDepth, {
      ...context,
      incidentType,
      stage,
    });
    results.stages.push({
      stage,
      ok: stageResult.ok,
      error: stageResult.error,
      depth: stageResult.depth,
      subagents: stageResult.subagents?.length || 0,
    });
    if (!stageResult.ok) {
      warn(`Stage "${stage}" failed for ${client.id}: ${stageResult.error}`);
    }
  }

  results.completedAt = new Date().toISOString();
  results.overall = results.stages.every(s => s.ok) ? "success" : "partial";
  info(`SOC lifecycle complete for ${client.id}: ${results.overall} (${results.stages.filter(s => s.ok).length}/${results.stages.length} stages)`);

  return results;
}

// ---- Fan-out Across All Clients ----
async function fanoutAllClients(incidentType, context = {}) {
  const clients = await loadClients();
  info(`Fan-out: distributing incident "${incidentType}" across ${clients.length} clients`);

  const results = [];
  const batchSize = MAX_PARALLEL_CLIENTS;
  for (let i = 0; i < clients.length; i += batchSize) {
    const batch = clients.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(c => runSocLifecycle(c, incidentType, context))
    );
    results.push(...batchResults);
  }

  const successCount = results.filter(r => r.overall === "success").length;
  info(`Fan-out complete: ${successCount}/${results.length} clients successful`);

  return {
    incidentType,
    startedAt: new Date().toISOString(),
    clientCount: results.length,
    successCount,
    failureCount: results.length - successCount,
    results,
  };
}

// ---- Health Check ----
async function healthCheck() {
  info("Running SOC fleet health check...");
  const clients = await loadClients();
  const throttle = await getThrottleStatus();

  const clientHealth = [];
  for (const client of clients) {
    const mcpResults = await testMcpConnection(client);
    const allMcpOk = mcpResults.every(m => m.ok);
    clientHealth.push({
      id: client.id,
      name: client.name,
      tier: client.tier,
      providers: client.providers?.length || 0,
      tools: client.tools?.length || 0,
      mcps: client.mcpServers?.length || 0,
      mcpOk: allMcpOk,
      mcpDetails: mcpResults,
    });
  }

  return {
    throttle,
    clients: clientHealth,
    healthyClients: clientHealth.filter(c => c.mcpOk).length,
    totalClients: clientHealth.length,
    checkedAt: new Date().toISOString(),
  };
}

// ---- List Playbooks ----
async function listPlaybooks() {
  try {
    await mkdir(PLAYBOOKS_DIR, { recursive: true });
  } catch {}
  let files;
  try {
    files = await readdir(PLAYBOOKS_DIR);
  } catch {
    return [];
  }
  const playbooks = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const content = await readFile(join(PLAYBOOKS_DIR, file), "utf-8");
      playbooks.push(JSON.parse(content));
    } catch {}
  }
  return playbooks;
}

// ---- Main ----
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case "list-clients": {
      const clients = await loadClients();
      console.log("SOC Fleet Clients:");
      console.log("==================");
      for (const c of clients) {
        console.log(`  ${c.id} (${c.name}) - ${c.tier} - ${c.industry}`);
        console.log(`    Compliance: ${c.compliance?.join(", ") || "none"}`);
        console.log(`    Providers: ${c.providers?.length || 0}, Tools: ${c.tools?.length || 0}, MCPs: ${c.mcpServers?.length || 0}`);
      }
      break;
    }

    case "health-check": {
      const health = await healthCheck();
      console.log("\nSOC Fleet Health Check:");
      console.log("=======================");
      console.log(`Throttle: ${health.throttle.ok ? "OK" : "FAIL"} - ${health.throttle.error || `${health.throttle.totalModels} models available`}`);
      console.log(`Clients: ${health.healthyClients}/${health.totalClients} healthy`);
      for (const c of health.clients) {
        console.log(`  ${c.id}: MCP ${c.mcpOk ? "OK" : "FAIL"} (${c.mcps} MCP(s), ${c.providers} provider(s))`);
      }
      break;
    }

    case "throttle-status": {
      const throttle = await getThrottleStatus();
      console.log("\nThrottle Status:");
      console.log("=================");
      console.log(JSON.stringify(throttle, null, 2));
      console.log("\nNote: M365 account throttle is server-side. It clears automatically ~75 min after first throttled turn.");
      break;
    }

    case "run-playbook": {
      const clientId = args[1];
      const playbookName = args[2];
      if (!clientId || !playbookName) {
        console.error("Usage: node scripts/soc-fleet-orchestrator.js run-playbook <client-id> <playbook-name>");
        process.exit(1);
      }
      const client = await getClient(clientId);
      if (!client) {
        console.error(`Client not found: ${clientId}`);
        process.exit(1);
      }
      const result = await runSocLifecycle(client, playbookName, { playbook: playbookName });
      console.log("\nSOC Lifecycle Result:");
      console.log("=====================");
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    case "fanout": {
      const incidentType = args[1] || "security-incident";
      const result = await fanoutAllClients(incidentType);
      console.log("\nFan-out Result:");
      console.log("===============");
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    case "list-playbooks": {
      const playbooks = await listPlaybooks();
      console.log("SOC Playbooks:");
      console.log("==============");
      for (const p of playbooks) {
        console.log(`  ${p.id || p.name}: ${p.description || "no description"}`);
      }
      break;
    }

    default:
      console.log("SOC Fleet Orchestrator");
      console.log("======================");
      console.log("Usage: node scripts/soc-fleet-orchestrator.js <command>");
      console.log("");
      console.log("Commands:");
      console.log("  list-clients              List all SOC clients");
      console.log("  health-check              Check health of all clients and MCP connections");
      console.log("  throttle-status           Check M365 throttle status");
      console.log("  run-playbook <client> <playbook>  Run SOC lifecycle playbook for a client");
      console.log("  fanout [incident-type]    Fan-out incident across all clients");
      console.log("  list-playbooks            List available SOC playbooks");
      process.exit(1);
  }
}

main().catch(err => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});

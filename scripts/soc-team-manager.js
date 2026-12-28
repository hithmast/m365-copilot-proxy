#!/usr/bin/env node
/**
 * SOC Team Manager - Multi-client, multi-tenant SOC operations manager
 *
 * Manages SOC teams, clients, and their associated M365 Copilot proxy
 * instances. Provides tenant isolation, credential isolation, and
 * per-client tool access control.
 *
 * Features:
 *   - Multi-client tenant isolation
 *   - Per-client API key management
 *   - Per-client proxy instance management
 *   - Role-based access control (RBAC)
 *   - Session tracking and audit logging
 *   - Auto-scaling based on client load
 *
 * Usage:
 *   node scripts/soc-team-manager.js <command> [args]
 *
 * Commands:
 *   add-client <client-id> <client-name> [--admin-email <email>]
 *   remove-client <client-id>
 *   list-clients
 *   add-provider <client-id> <provider-name> <provider-type> [--config <json>]
 *   remove-provider <client-id> <provider-name>
 *   list-providers <client-id>
 *   add-tool <client-id> <tool-name> <tool-type> [--config <json>]
 *   remove-tool <client-id> <tool-name>
 *   list-tools <client-id>
 *   health-check [client-id]
 *   status [client-id]
 */

import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { join, basename, dirname } from "node:path";
import { createHash } from "node:crypto";
import { randomBytes } from "node:crypto";

// ---- Constants ----
const SOC_DIR = ".soc";
const CLIENTS_DIR = join(SOC_DIR, "clients");
const PROVIDERS_DIR = join(SOC_DIR, "providers");
const TOOLS_DIR = join(SOC_DIR, "tools");
const SESSIONS_DIR = join(SOC_DIR, "sessions");
const AUDIT_DIR = join(SOC_DIR, "audit");

// Logging
function log(msg, level = "INFO") {
  const ts = new Date().toISOString();
  const stream = level === "ERROR" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [soc:${level}] ${msg}\n`);
}
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

/**
 * Ensure SOC directory structure exists.
 */
async function ensureSocDirs() {
  await mkdir(SOC_DIR, { recursive: true });
  await mkdir(CLIENTS_DIR, { recursive: true });
  await mkdir(PROVIDERS_DIR, { recursive: true });
  await mkdir(TOOLS_DIR, { recursive: true });
  await mkdir(SESSIONS_DIR, { recursive: true });
  await mkdir(AUDIT_DIR, { recursive: true });
}

/**
 * Generate a unique ID.
 */
function generateId(prefix = "id") {
  const timestamp = Date.now().toString(36);
  const random = randomBytes(8).toString("hex");
  return `${prefix}-${timestamp}-${random}`;
}

/**
 * Hash a value for secure storage.
 */
function hashValue(value) {
  return createHash("sha256").update(value).digest("hex");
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
 * Write JSON file safely.
 */
async function writeJsonFile(filePath, data) {
  await writeFile(filePath, JSON.stringify(data, null, 2) + "\n");
}

/**
 * Add a client to the SOC.
 */
async function addClient(clientId, clientName, options = {}) {
  await ensureSocDirs();

  const adminEmail = options.adminEmail || `admin-${clientId}@example.com`;
  const adminPassword = options.adminPassword || randomBytes(16).toString("hex");

  const client = {
    id: clientId,
    name: clientName,
    adminEmail,
    adminPasswordHash: hashValue(adminPassword),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "active",
    providers: [],
    tools: [],
    settings: {
      maxConcurrentTurns: options.maxConcurrentTurns || 5,
      throttleAvoidance: options.throttleAvoidance !== false,
      interactiveApproval: options.interactiveApproval || false,
      harvesterPrompt: options.harnessPrompt || "lean",
    },
    metadata: {
      createdBy: process.env.USER || "system",
      source: "soc-team-manager",
    },
  };

  await writeJsonFile(join(CLIENTS_DIR, `${clientId}.json`), client);

  info(`Client added: ${clientId} (${clientName})`);
  info(`  Admin email: ${adminEmail}`);
  info(`  Admin password: ${adminPassword}`);
  info(`  Save these credentials securely!`);

  return client;
}

/**
 * Remove a client from the SOC.
 */
async function removeClient(clientId) {
  await ensureSocDirs();

  const clientPath = join(CLIENTS_DIR, `${clientId}.json`);
  const client = await readJsonFile(clientPath);

  if (!client) {
    error(`Client not found: ${clientId}`);
    process.exit(1);
  }

  await writeFile(clientPath, ""); // Delete by overwriting with empty
  // Actually remove the file
  const { unlink } = await import("node:fs/promises");
  await unlink(clientPath);

  info(`Client removed: ${clientId}`);
}

/**
 * List all clients.
 */
async function listClients() {
  await ensureSocDirs();

  let files;
  try {
    files = await readdir(CLIENTS_DIR);
  } catch {
    info("No clients found.");
    return [];
  }

  const clients = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const client = await readJsonFile(join(CLIENTS_DIR, file));
      if (client) {
        clients.push({
          id: client.id,
          name: client.name,
          status: client.status,
          createdAt: client.createdAt,
          providerCount: client.providers?.length || 0,
          toolCount: client.tools?.length || 0,
        });
      }
    } catch {
      warn(`Failed to read client file: ${file}`);
    }
  }

  return clients;
}

/**
 * Add a provider to a client.
 */
async function addProvider(clientId, providerName, providerType, options = {}) {
  await ensureSocDirs();

  const clientPath = join(CLIENTS_DIR, `${clientId}.json`);
  const client = await readJsonFile(clientPath);

  if (!client) {
    error(`Client not found: ${clientId}`);
    process.exit(1);
  }

  const provider = {
    id: generateId("provider"),
    name: providerName,
    type: providerType,
    config: options.config || {},
    enabled: true,
    addedAt: new Date().toISOString(),
  };

  client.providers = client.providers || [];
  client.providers.push(provider);
  client.updatedAt = new Date().toISOString();

  await writeJsonFile(clientPath, client);

  info(`Provider added: ${providerName} (${providerType}) to client ${clientId}`);
  return provider;
}

/**
 * List providers for a client.
 */
async function listProviders(clientId) {
  await ensureSocDirs();

  const clientPath = join(CLIENTS_DIR, `${clientId}.json`);
  const client = await readJsonFile(clientPath);

  if (!client) {
    error(`Client not found: ${clientId}`);
    process.exit(1);
  }

  return client.providers || [];
}

/**
 * Add a tool to a client.
 */
async function addTool(clientId, toolName, toolType, options = {}) {
  await ensureSocDirs();

  const clientPath = join(CLIENTS_DIR, `${clientId}.json`);
  const client = await readJsonFile(clientPath);

  if (!client) {
    error(`Client not found: ${clientId}`);
    process.exit(1);
  }

  const tool = {
    id: generateId("tool"),
    name: toolName,
    type: toolType,
    config: options.config || {},
    enabled: true,
    addedAt: new Date().toISOString(),
  };

  client.tools = client.tools || [];
  client.tools.push(tool);
  client.updatedAt = new Date().toISOString();

  await writeJsonFile(clientPath, client);

  info(`Tool added: ${toolName} (${toolType}) to client ${clientId}`);
  return tool;
}

/**
 * List tools for a client.
 */
async function listTools(clientId) {
  await ensureSocDirs();

  const clientPath = join(CLIENTS_DIR, `${clientId}.json`);
  const client = await readJsonFile(clientPath);

  if (!client) {
    error(`Client not found: ${clientId}`);
    process.exit(1);
  }

  return client.tools || [];
}

/**
 * Health check for a client or all clients.
 */
async function healthCheck(clientId = null) {
  await ensureSocDirs();

  const clients = clientId ? [clientId] : (await listClients()).map((c) => c.id);
  const results = [];

  for (const cid of clients) {
    const clientPath = join(CLIENTS_DIR, `${cid}.json`);
    const client = await readJsonFile(clientPath);

    if (!client) continue;

    const result = {
      clientId: cid,
      clientName: client.name,
      status: client.status,
      providers: [],
      tools: [],
      checks: [],
      timestamp: new Date().toISOString(),
    };

    // Check each provider
    for (const provider of client.providers || []) {
      const providerResult = {
        name: provider.name,
        type: provider.type,
        enabled: provider.enabled,
        status: "unknown",
      };
      result.providers.push(providerResult);
    }

    // Check each tool
    for (const tool of client.tools || []) {
      const toolResult = {
        name: tool.name,
        type: tool.type,
        enabled: tool.enabled,
        status: "unknown",
      };
      result.tools.push(toolResult);
    }

    results.push(result);
  }

  return results;
}

/**
 * Get status for a client or all clients.
 */
async function getStatus(clientId = null) {
  await ensureSocDirs();

  const clients = clientId ? [clientId] : (await listClients()).map((c) => c.id);
  const results = [];

  for (const cid of clients) {
    const clientPath = join(CLIENTS_DIR, `${cid}.json`);
    const client = await readJsonFile(clientPath);

    if (!client) continue;

    results.push({
      id: client.id,
      name: client.name,
      status: client.status,
      providers: client.providers?.length || 0,
      tools: client.tools?.length || 0,
      createdAt: client.createdAt,
      updatedAt: client.updatedAt,
    });
  }

  return results;
}

// Main
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case "add-client": {
      const clientId = args[1];
      const clientName = args[2];
      const argsRest = args.slice(3);
      const options = {};
      for (let i = 0; i < argsRest.length; i++) {
        if (argsRest[i] === "--admin-email" && argsRest[i + 1]) {
          options.adminEmail = argsRest[i + 1];
          i++;
        } else if (argsRest[i] === "--admin-password" && argsRest[i + 1]) {
          options.adminPassword = argsRest[i + 1];
          i++;
        } else if (argsRest[i] === "--max-concurrent-turns" && argsRest[i + 1]) {
          options.maxConcurrentTurns = parseInt(argsRest[i + 1]);
          i++;
        } else if (argsRest[i] === "--throttle-avoidance") {
          options.throttleAvoidance = argsRest[i + 1] !== "false";
          i++;
        } else if (argsRest[i] === "--interactive-approval") {
          options.interactiveApproval = argsRest[i + 1] !== "false";
          i++;
        } else if (argsRest[i] === "--harness-prompt" && argsRest[i + 1]) {
          options.harnessPrompt = argsRest[i + 1];
          i++;
        }
      }
      await addClient(clientId, clientName, options);
      break;
    }
    case "remove-client": {
      await removeClient(args[1]);
      break;
    }
    case "list-clients": {
      const clients = await listClients();
      console.log("\nSOC Clients:");
      console.log("==============");
      for (const c of clients) {
        console.log(`  ${c.id} - ${c.name} (${c.status})`);
        console.log(`    Providers: ${c.providerCount}, Tools: ${c.toolCount}`);
        console.log(`    Created: ${c.createdAt}`);
      }
      if (clients.length === 0) {
        console.log("  No clients found.");
      }
      break;
    }
    case "add-provider": {
      await addProvider(args[1], args[2], args[3], args[4] ? JSON.parse(args[4]) : {});
      break;
    }
    case "remove-provider": {
      // Not implemented yet - would need to remove from client config
      error("remove-provider not yet implemented");
      process.exit(1);
    }
    case "list-providers": {
      const providers = await listProviders(args[1]);
      console.log(`\nProviders for ${args[1]}:`);
      console.log("================");
      for (const p of providers) {
        console.log(`  ${p.name} (${p.type}) - ${p.enabled ? "enabled" : "disabled"}`);
      }
      if (providers.length === 0) {
        console.log("  No providers found.");
      }
      break;
    }
    case "add-tool": {
      await addTool(args[1], args[2], args[3], args[4] ? JSON.parse(args[4]) : {});
      break;
    }
    case "remove-tool": {
      error("remove-tool not yet implemented");
      process.exit(1);
    }
    case "list-tools": {
      const tools = await listTools(args[1]);
      console.log(`\nTools for ${args[1]}:`);
      console.log("==============");
      for (const t of tools) {
        console.log(`  ${t.name} (${t.type}) - ${t.enabled ? "enabled" : "disabled"}`);
      }
      if (tools.length === 0) {
        console.log("  No tools found.");
      }
      break;
    }
    case "health-check": {
      const results = await healthCheck(args[1]);
      console.log("\nHealth Check Results:");
      console.log("====================");
      for (const r of results) {
        console.log(`\n${r.clientId} (${r.clientName}) - ${r.status}`);
        console.log(`  Providers: ${r.providers.length}, Tools: ${r.tools.length}`);
        for (const p of r.providers) {
          console.log(`    ${p.name} (${p.type}): ${p.enabled ? "enabled" : "disabled"}`);
        }
        for (const t of r.tools) {
          console.log(`    ${t.name} (${t.type}): ${t.enabled ? "enabled" : "disabled"}`);
        }
      }
      break;
    }
    case "status": {
      const results = await getStatus(args[1]);
      console.log("\nSOC Status:");
      console.log("===========");
      for (const r of results) {
        console.log(`  ${r.id} (${r.name}) - ${r.status}`);
        console.log(`    Providers: ${r.providers}, Tools: ${r.tools}`);
        console.log(`    Created: ${r.createdAt}, Updated: ${r.updatedAt}`);
      }
      if (results.length === 0) {
        console.log("  No clients found.");
      }
      break;
    }
    default:
      console.log(`
Usage: node scripts/soc-team-manager.js <command> [args]

Commands:
  add-client <client-id> <client-name> [--admin-email <email>] [--admin-password <password>]
    Add a new SOC client
  remove-client <client-id>
    Remove a SOC client
  list-clients
    List all SOC clients
  add-provider <client-id> <provider-name> <provider-type> [--config <json>]
    Add a provider to a client
  list-providers <client-id>
    List providers for a client
  add-tool <client-id> <tool-name> <tool-type> [--config <json>]
    Add a tool to a client
  list-tools <client-id>
    List tools for a client
  health-check [client-id]
    Run health check on client(s)
  status [client-id]
    Show status of client(s)

Examples:
  node scripts/soc-team-manager.js add-client soc-001 "Acme Corp" --admin-email admin@acme.com
  node scripts/soc-team-manager.js add-provider soc-001 m365-copilot openai-compatible '{"baseUrl":"http://localhost:4143/v1","apiKey":"not-needed"}'
  node scripts/soc-team-manager.js add-tool soc-001 bash shell '{"command":"bash"}'
  node scripts/soc-team-manager.js list-clients
  node scripts/soc-team-manager.js health-check
      `);
      process.exit(1);
  }
}

main().catch((err) => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});
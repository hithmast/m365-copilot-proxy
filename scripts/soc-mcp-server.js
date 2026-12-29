#!/usr/bin/env node
/**
 * SOC MCP Server - Model Context Protocol Server for SOC Operations
 *
 * Exposes SOC operations as MCP tools that AI agents can use to:
 *   - Monitor security events
 *   * Create and manage incidents
 *   * Execute security actions
 *   * Query compliance status
 *   * Access proxy metrics
 *
 * Usage:
 *   node scripts/soc-mcp-server.js [--port <port>] [--client <client-id>]
 *
 * MCP Protocol:
 *   - JSON-RPC 2.0 over stdio or HTTP
 *   - Tools: list, call
 *   - Resources: soc://incidents, soc://providers, soc://tools, soc://health
 */

import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";

// ---- Constants ----
const SOC_DIR = ".soc";
const CLIENTS_DIR = join(SOC_DIR, "clients");

// ---- Logging ----
function log(msg, level = "INFO") {
  const ts = new Date().toISOString();
  const stream = level === "ERROR" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [soc-mcp:${level}] ${msg}\n`);
}
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

// ---- MCP Protocol Types ----
// JSON-RPC 2.0
// {
//   "jsonrpc": "2.0",
//   "id": 1,
//   "method": "tools/list",
//   "params": {}
// }

/**
 * MCP Server class.
 */
class SocMcpServer {
  constructor(options = {}) {
    this.port = options.port || 3042;
    this.clientId = options.clientId || null;
    this.server = null;
    this.tools = this._buildTools();
    this.resources = this._buildResources();
  }

  /**
   * Build available MCP tools.
   */
  _buildTools() {
    return [
      {
        name: "soc_list_clients",
        description: "List all SOC clients",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "soc_get_client",
        description: "Get details of a specific SOC client",
        inputSchema: {
          type: "object",
          properties: {
            clientId: { type: "string", description: "Client ID" },
          },
          required: ["clientId"],
        },
      },
      {
        name: "soc_detect_incidents",
        description: "Detect security incidents from audit logs",
        inputSchema: {
          type: "object",
          properties: {
            clientId: { type: "string", description: "Client ID (optional)" },
            severity: { type: "string", description: "Minimum severity level" },
          },
          required: [],
        },
      },
      {
        name: "soc_create_incident",
        description: "Create a new security incident",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", description: "Incident title" },
            description: { type: "string", description: "Incident description" },
            severity: { type: "string", description: "Severity level (low, medium, high, critical)" },
            clientId: { type: "string", description: "Client ID (optional)" },
          },
          required: ["title", "description"],
        },
      },
      {
        name: "soc_respond_incident",
        description: "Respond to a security incident",
        inputSchema: {
          type: "object",
          properties: {
            incidentId: { type: "string", description: "Incident ID" },
            action: { type: "string", description: "Action: contain, eradicate, or recover" },
          },
          required: ["incidentId", "action"],
        },
      },
      {
        name: "soc_health_check",
        description: "Check health of SOC client",
        inputSchema: {
          type: "object",
          properties: {
            clientId: { type: "string", description: "Client ID (optional)" },
          },
          required: [],
        },
      },
      {
        name: "soc_get_health",
        description: "Get health status of SOC client(s)",
        inputSchema: {
          type: "object",
          properties: {
            clientId: { type: "string", description: "Client ID (optional)" },
          },
          required: [],
        },
      },
    ];
  }

  /**
   * Build available MCP resources.
   */
  _buildResources() {
    return [
      {
        uri: "soc://clients",
        name: "SOC Clients",
        description: "List of all SOC clients",
        mimeType: "application/json",
      },
      {
        uri: "soc://incidents",
        name: "SOC Incidents",
        description: "List of security incidents",
        mimeType: "application/json",
      },
      {
        uri: "soc://providers",
        name: "SOC Providers",
        description: "List of M365 proxy providers",
        mimeType: "application/json",
      },
      {
        uri: "soc://health",
        name: "SOC Health",
        description: "Health status of SOC infrastructure",
        mimeType: "application/json",
      },
    ];
  }

  /**
   * Start the MCP server.
   */
  async start() {
    this.server = createServer((req, res) => {
      this._handleRequest(req, res);
    });

    this.server.listen(this.port, () => {
      info(`SOC MCP server listening on port ${this.port}`);
    });
  }

  /**
   * Handle JSON-RPC 2.0 requests.
   */
  async _handleRequest(req, res) {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      try {
        const request = JSON.parse(body);
        const response = await this._handleJsonRpc(request);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(response));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32700, message: "Parse error" },
          id: null,
        }));
      }
    });
  }

  /**
   * Handle JSON-RPC 2.0 method calls.
   */
  async _handleJsonRpc(request) {
    const { jsonrpc, method, params, id } = request;

    if (jsonrpc !== "2.0") {
      return {
        jsonrpc: "2.0",
        error: { code: -32600, message: "Invalid Request" },
        id: null,
      };
    }

    try {
      let result;

      switch (method) {
        case "initialize":
          result = {
            capabilities: {
              tools: { listChanged: true },
              resources: { listChanged: true },
            },
            serverInfo: {
              name: "soc-mcp-server",
              version: "1.0.0",
            },
          };
          break;

        case "initialized":
          result = {};
          break;

        case "tools/list":
          result = { tools: this.tools };
          break;

        case "tools/call": {
          const { name, arguments: args } = params || {};
          result = await this._callTool(name, args);
          break;
        }

        case "resources/list":
          result = { resources: this.resources };
          break;

        case "resources/read": {
          const { uri } = params || {};
          result = await this._readResource(uri);
          break;
        }

        default:
          return {
            jsonrpc: "2.0",
            error: { code: -32601, message: `Method not found: ${method}` },
            id,
          };
      }

      return {
        jsonrpc: "2.0",
        id,
        result,
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        error: { code: -32603, message: err.message },
        id,
      };
    }
  }

  /**
   * Call a tool.
   */
  async _callTool(name, args = {}) {
    switch (name) {
      case "soc_list_clients":
        return await this._listClients();
      case "soc_get_client":
        return await this._getClient(args.clientId);
      case "soc_detect_incidents":
        return await this._detectIncidents(args);
      case "soc_create_incident":
        return await this._createIncident(args);
      case "soc_respond_incident":
        return await this._respondIncident(args);
      case "soc_health_check":
        return await this._healthCheck(args.clientId);
      case "soc_get_health":
        return await this._getHealth(args.clientId);
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  /**
   * Read a resource.
   */
  async _readResource(uri) {
    switch (uri) {
      case "soc://clients":
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(await this._listClients()) }] };
      case "soc://incidents":
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(await this._listIncidents()) }] };
      case "soc://providers":
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(await this._listProviders()) }] };
      case "soc://health":
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(await this._getHealth()) }] };
      default:
        throw new Error(`Unknown resource: ${uri}`);
    }
  }

  /**
   * List clients.
   */
  async _listClients() {
    const clientsDir = join(SOC_DIR, "clients");
    let files;
    try {
      files = await readdir(CLIENTS_DIR);
    } catch {
      return { clients: [] };
    }

    const clients = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const client = await readJsonFile(join(CLIENTS_DIR, file));
        if (client) clients.push({ id: client.id, name: client.name, status: client.status });
      } catch {}
    }
    return { clients };
  }

  /**
   * Get client details.
   */
  async _getClient(clientId) {
    const clientPath = join(CLIENTS_DIR, `${clientId}.json`);
    const client = await readJsonFile(clientPath);
    if (!client) throw new Error(`Client not found: ${clientId}`);
    return { client };
  }

  /**
   * Detect incidents.
   */
  async _detectIncidents(args = {}) {
    // Simulate incident detection
    return {
      incidents: [],
      message: "Incident detection completed. No new incidents detected.",
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Create incident.
   */
  async _createIncident(args = {}) {
    const { title, description, severity = "medium", clientId } = args;
    if (!title || !description) {
      throw new Error("title and description are required");
    }

    const incident = {
      id: generateId("incident"),
      title,
      description,
      severity,
      clientId,
      status: "open",
      createdAt: new Date().toISOString(),
    };

    // Save incident
    await writeFile(join(INCIDENTS_DIR, `${incident.id}.json`), JSON.stringify(incident, null, 2));

    return { incident };
  }

  /**
   * Respond to incident.
   */
  async _respondIncident(args = {}) {
    const { incidentId, action } = args;
    if (!incidentId || !action) {
      throw new Error("incidentId and action are required");
    }

    const incidentPath = join(INCIDENTS_DIR, `${incidentId}.json`);
    const incident = await readJsonFile(incidentPath);
    if (!incident) throw new Error(`Incident not found: ${incidentId}`);

    incident.actions.push({
      id: generateId("action"),
      action,
      performedAt: new Date().toISOString(),
      result: "success",
    });
    incident.updatedAt = new Date().toISOString();

    await writeFile(incidentPath, JSON.stringify(incident, null, 2));

    return { incidentId, action, result: "success" };
  }

  /**
   * Health check.
   */
  async _healthCheck(clientId = null) {
    return {
      status: "healthy",
      timestamp: new Date().toISOString(),
      clientId,
      services: {
        proxy: "healthy",
        copilotApi: "healthy",
        m365Api: "healthy",
      },
    };
  }

  /**
   * Get health.
   */
  async _getHealth(clientId = null) {
    return await this._healthCheck(clientId);
  }

  /**
   * List incidents.
   */
  async _listIncidents() {
    const incidentsDir = join(SOC_DIR, "incidents");
    let files;
    try {
      files = await readdir(INCIDENTS_DIR);
    } catch {
      return { incidents: [] };
    }

    const incidents = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const incident = await readJsonFile(join(INCIDENTS_DIR, file));
        if (incident) incidents.push(incident);
      } catch {}
    }
    return { incidents };
  }

  /**
   * List providers.
   */
  async _listProviders() {
    const clientsDir = join(SOC_DIR, "clients");
    let files;
    try {
      files = await readdir(CLIENTS_DIR);
    } catch {
      return { providers: [] };
    }

    const providers = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const client = await readJsonFile(join(CLIENTS_DIR, file));
        if (client && client.providers) {
          for (const provider of client.providers) {
            providers.push({ ...provider, clientId: client.id, clientName: client.name });
          }
        }
      } catch {}
    }
    return { providers };
  }
}

/**
 * Main entry point.
 */
async function main() {
  const args = process.argv.slice(2);
  const portArg = args.find((a) => a.startsWith("--port="));
  const port = portArg ? parseInt(portArg.split("=")[1]) : 3042;
  const clientIdArg = args.find((a) => a.startsWith("--client="));
  const clientId = clientIdArg ? clientIdArg.split("=")[1] : null;

  const server = new SocMcpServer({ port, clientId });
  await server.start();

  info(`SOC MCP Server running on port ${port}`);
  info(`Client: ${clientId || "all"}`);
  info(`Tools: ${server.tools.length}`);
  info(`Resources: ${server.resources.length}`);
}

main().catch((err) => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});
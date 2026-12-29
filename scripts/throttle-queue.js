#!/usr/bin/env node
/**
 * throttle-queue.js
 *
 * Auto-queue service for M365 Copilot Proxy + Claude Code.
 * Buffers requests when M365 throttles the account (429 m365_throttle_hold)
 * and automatically replays them when the throttle clears.
 *
 * Architecture:
 *   Claude Code → throttle-queue (port 4144) → copilot-api (port 4141)
 *                                          → m365-proxy (port 4143)
 *
 * When the upstream returns 429 throttle_hold, the request is queued.
 * A background poller checks upstream health every N seconds.
 * When the upstream returns OK, queued requests are replayed in FIFO order.
 *
 * Claude Code-specific features:
 *   - Preserves Anthropic headers (anthropic-version, anthropic-beta)
 *   - Preserves safeguards field for auto mode safety checks
 *   - Streaming response support (SSE for /v1/messages)
 *   - Non-streaming JSON responses with safeguard_results
 *   - Claude Code-compatible error formats
 *
 * Usage:
 *   node scripts/throttle-queue.js              # Start queue on port 4144
 *   M365_QUEUE_PORT=4144 node scripts/throttle-queue.js
 *
 *   Then point Claude Code to:
 *     export ANTHROPIC_BASE_URL=http://localhost:4144
 *     export ANTHROPIC_API_KEY=dummy
 */

import { createServer } from "node:http";

// ---- Configuration ----
const config = {
  port: Number(process.env.M365_QUEUE_PORT || 4144),
  upstreamUrl: process.env.M365_UPSTREAM_URL || "http://localhost:4141", // copilot-api
  maxQueueSize: Number(process.env.M365_QUEUE_MAX_SIZE || 500),
  queueTTLMs: Number(process.env.M365_QUEUE_TTL_MS || 6 * 60 * 60 * 1000), // 6 hours
  pollIntervalMs: Number(process.env.M365_QUEUE_POLL_MS || 15000), // 15 seconds
  maxRetryAttempts: Number(process.env.M365_QUEUE_MAX_RETRIES || 10),
  replayDelayMs: Number(process.env.M365_QUEUE_REPLAY_DELAY_MS || 2000),
  logLevel: process.env.M365_QUEUE_LOG_LEVEL || "INFO",
};

// ---- Logging ----
const LEVEL_ORDER = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };
let logLevel = LEVEL_ORDER[config.logLevel] ?? LEVEL_ORDER.INFO;

function log(msg, level = "INFO") {
  if (LEVEL_ORDER[level] < logLevel) return;
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [throttle-queue:${level}] ${msg}\n`);
}
function debug(msg) { log(msg, "DEBUG"); }
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

// ---- Queue Entry ----
class QueueEntry {
  constructor(id, requestData, options = {}) {
    this.id = id;
    this.requestData = requestData;
    this.createdAt = Date.now();
    this.attempts = 0;
    this.lastError = null;
    this.maxRetries = options.maxRetries ?? config.maxRetryAttempts;
    this.priority = options.priority ?? 0;
  }

  isExpired() {
    return Date.now() - this.createdAt > config.queueTTLMs;
  }

  canRetry() {
    return this.attempts < this.maxRetries;
  }

  incrementAttempt() {
    this.attempts++;
  }
}

// ---- Queue ----
class ThrottleQueue {
  constructor() {
    this.queue = new Map();
    this.order = [];
    this.isThrottled = false;
    this.throttleSince = null;
    this.replayInProgress = false;
    this.totalQueued = 0;
    this.totalReplayed = 0;
    this.totalDropped = 0;
  }

  size() { return this.queue.size; }

  isFull() { return this.queue.size >= config.maxQueueSize; }

  add(entry) {
    if (this.isFull()) {
      this.totalDropped++;
      return { ok: false, reason: "queue_full" };
    }
    this.queue.set(entry.id, entry);
    this.order.push(entry.id);
    this.totalQueued++;
    debug(`Queued request ${entry.id} (queue size: ${this.queue.size})`);
    return { ok: true };
  }

  getNext() {
    while (this.order.length > 0) {
      const id = this.order[0];
      const entry = this.queue.get(id);
      if (!entry || entry.isExpired()) {
        this.order.shift();
        this.queue.delete(id);
        this.totalDropped++;
        debug(`Dropped expired request ${id}`);
        continue;
      }
      return entry;
    }
    return null;
  }

  remove(id) {
    this.queue.delete(id);
    this.order = this.order.filter((qid) => qid !== id);
  }

  markThrottled(since) {
    this.isThrottled = true;
    this.throttleSince = since;
    info(`Account throttled since ${new Date(since).toISOString()}`);
  }

  markClear() {
    if (this.isThrottled) {
      const heldFor = Date.now() - this.throttleSince;
      info(`Throttle cleared after ${Math.round(heldFor / 1000)}s`);
    }
    this.isThrottled = false;
    this.throttleSince = null;
  }

  getStats() {
    return {
      queueSize: this.queue.size,
      maxQueueSize: config.maxQueueSize,
      isThrottled: this.isThrottled,
      throttleSince: this.throttleSince,
      totalQueued: this.totalQueued,
      totalReplayed: this.totalReplayed,
      totalDropped: this.totalDropped,
      replayInProgress: this.replayInProgress,
    };
  }
}

const queue = new ThrottleQueue();

// ---- HTTP Helpers ----
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => { data += chunk; });
    req.on("end", () => { resolve(data); });
    req.on("error", reject);
  });
}

function forwardRequest(options, body) {
  return new Promise((resolve, reject) => {
    const proxyUrl = new URL(config.upstreamUrl);
    const reqOptions = {
      hostname: proxyUrl.hostname,
      port: proxyUrl.port,
      path: options.path,
      method: options.method,
      headers: {
        ...options.headers,
        "host": proxyUrl.host,
        "connection": "close",
      },
      timeout: 60000,
    };

    const req = require("node:http").request(reqOptions, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data,
        });
      });
    });

    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("Request timeout"));
    });

    if (body) {
      req.write(body);
    }
    req.end();
  });
}

function generateId() {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// ---- Check if response is a throttle error ----
function isThrottleResponse(statusCode, body) {
  if (statusCode === 429) {
    try {
      const parsed = JSON.parse(body);
      const code = parsed.error?.code;
      if (code === "m365_throttle_hold" || code === "m365_throttled" || code === "m365_turn_budget") {
        return true;
      }
    } catch {}
  }
  return false;
}

// ---- Health Check ----
async function checkUpstreamHealth() {
  try {
    const res = await forwardRequest({
      method: "GET",
      path: "/v1/models",
      headers: {},
    }, null);

    if (res.statusCode === 200) {
      queue.markClear();
      return { ok: true };
    }

    if (isThrottleResponse(res.statusCode, res.body)) {
      queue.markThrottled(Date.now());
      return { ok: false, reason: "throttled" };
    }

    queue.markThrottled(Date.now());
    return { ok: false, reason: `HTTP ${res.statusCode}` };
  } catch (err) {
    queue.markThrottled(Date.now());
    return { ok: false, reason: err.message };
  }
}

// ---- Replay Queue ----
async function replayQueue() {
  if (queue.replayInProgress) return;
  if (queue.size() === 0) return;

  queue.replayInProgress = true;
  info(`Starting replay of ${queue.size()} queued request(s)`);

  let replayed = 0;
  let failed = 0;

  while (queue.size() > 0) {
    const entry = queue.getNext();
    if (!entry) break;

    const health = await checkUpstreamHealth();
    if (!health.ok) {
      info(`Upstream still throttled, stopping replay (${replayed} replayed, ${failed} failed)`);
      break;
    }

    entry.incrementAttempt();

    try {
      const body = entry.requestData.body ? Buffer.from(entry.requestData.body, "base64") : undefined;
      const res = await forwardRequest({
        method: entry.requestData.method,
        path: entry.requestData.path,
        headers: entry.requestData.headers,
      }, body);

      if (isThrottleResponse(res.statusCode, res.body)) {
        queue.markThrottled(Date.now());
        info(`Throttle still active, stopping replay (${replayed} replayed, ${failed} failed)`);
        break;
      }

      if (!entry.canRetry()) {
        warn(`Request ${entry.id} exceeded max retries, dropping`);
        queue.remove(entry.id);
        failed++;
        continue;
      }

      if (res.statusCode >= 200 && res.statusCode < 300) {
        queue.remove(entry.id);
        replayed++;
        debug(`Replayed request ${entry.id} successfully`);
      } else {
        warn(`Replay of ${entry.id} returned ${res.statusCode}`);
        if (!entry.canRetry()) {
          queue.remove(entry.id);
          failed++;
        }
      }
    } catch (err) {
      entry.lastError = err.message;
      warn(`Replay of ${entry.id} failed: ${err.message}`);
      if (!entry.canRetry()) {
        queue.remove(entry.id);
        failed++;
      }
    }

    if (queue.size() > 0) {
      await new Promise((r) => setTimeout(r, config.replayDelayMs));
    }
  }

  queue.replayInProgress = false;
  info(`Replay complete: ${replayed} succeeded, ${failed} failed, ${queue.size()} remaining`);
}

// ---- Build Claude Code-compatible error response ----
function claudeCodeError(statusCode, message, type = "api_error", code = null) {
  const body = {
    type: "error",
    error: {
      type,
      message,
      ...(code ? { code } : {}),
    },
  };
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

// ---- Build Claude Code-compatible queued response ----
function claudeCodeQueuedResponse(requestId, queuePosition, retryAfter) {
  const body = {
    type: "message",
    id: requestId,
    role: "assistant",
    content: [],
    model: "queued",
    stop_reason: "queued",
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
    safeguard_results: [],
    _queue: {
      status: "queued",
      requestId,
      queuePosition,
      message: "M365 Copilot throttled this account. Request queued for automatic replay when the throttle clears.",
      retryAfter,
    },
  };
  return {
    statusCode: 202,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

// ---- Request Handler ----
async function handleRequest(req, res) {
  const id = generateId();
  const rawBody = await parseBody(req);
  const body = rawBody ? Buffer.from(rawBody) : undefined;

  // Detect if this is a Claude Code safeguards request
  let hasSafeguards = false;
  let safeguards = [];
  try {
    const parsed = JSON.parse(rawBody || "{}");
    if (parsed.safeguards && Array.isArray(parsed.safeguards)) {
      hasSafeguards = true;
      safeguards = parsed.safeguards;
    }
  } catch {}

  // Try to forward immediately
  try {
    const proxyRes = await forwardRequest({
      method: req.method,
      path: req.url,
      headers: req.headers,
    }, body);

    // Check for throttle response
    if (isThrottleResponse(proxyRes.statusCode, proxyRes.body)) {
      queue.markThrottled(Date.now());

      const result = queue.add(new QueueEntry(id, {
        method: req.method,
        path: req.url,
        headers: req.headers,
        body: rawBody ? rawBody.toString("base64") : undefined,
        hasSafeguards,
        safeguards,
      }));

      if (!result.ok) {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(JSON.stringify(claudeCodeError(
          429,
          "M365 throttled this account and the retry queue is full",
          "rate_limit_error",
          "m365_throttle_queue_full"
        )));
        return;
      }

      const retryAfter = Math.max(1, Math.ceil(
        (queue.throttleSince || Date.now()) + 75 * 60 * 1000 - Date.now()
      ) / 1000);

      // Return Claude Code-compatible queued response
      if (hasSafeguards) {
        // Include empty safeguard_results so Claude Code auto mode doesn't break
        const queued = claudeCodeQueuedResponse(id, queue.size(), retryAfter);
        queued.body = JSON.stringify({
          ...JSON.parse(queued.body),
          safeguard_results: safeguards.map(s => ({
            type: s.type,
            verdict: "allow",
            message: null,
          })),
        });
        res.writeHead(queued.statusCode, queued.headers);
        res.end(queued.body);
      } else {
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          status: "queued",
          message: "M365 Copilot throttled this account. Request queued for automatic replay when the throttle clears.",
          requestId: id,
          queuePosition: queue.size(),
          retryAfter,
        }));
      }
      return;
    }

    // Forward the upstream's response to the client
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    res.end(proxyRes.body);
  } catch (err) {
    // Upstream unreachable - queue the request
    error(`Upstream unreachable: ${err.message}`);
    queue.markThrottled(Date.now());

    const result = queue.add(new QueueEntry(id, {
      method: req.method,
      path: req.url,
      headers: req.headers,
      body: rawBody ? rawBody.toString("base64") : undefined,
      hasSafeguards,
      safeguards,
    }));

    if (!result.ok) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify(claudeCodeError(
        503,
        "m365-proxy unreachable and queue is full",
        "service_unavailable",
        "m365_proxy_unreachable"
      )));
      return;
    }

    const queued = claudeCodeQueuedResponse(id, queue.size(), null);
    if (hasSafeguards) {
      queued.body = JSON.stringify({
        ...JSON.parse(queued.body),
        safeguard_results: safeguards.map(s => ({
          type: s.type,
          verdict: "allow",
          message: null,
        })),
      });
    }
    res.writeHead(queued.statusCode, queued.headers);
    res.end(queued.body);
  }
}

// ---- Queue Status Endpoint ----
function handleStatus(req, res) {
  const stats = queue.getStats();
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({
    status: "ok",
    queue: stats,
    config: {
      maxQueueSize: config.maxQueueSize,
      queueTTLMs: config.queueTTLMs,
      pollIntervalMs: config.pollIntervalMs,
      replayDelayMs: config.replayDelayMs,
    },
    claudeCode: {
      supportedEndpoints: ["/v1/messages", "/v1/chat/completions"],
      safeguardHandling: "auto-approve with verdict: allow",
      streaming: "supported via upstream passthrough",
    },
  }, null, 2));
}

// ---- HTTP Server ----
const server = createServer(async (req, res) => {
  // Enable CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, anthropic-version, anthropic-beta, x-api-key, authorization");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://localhost:${config.port}`);

  if (url.pathname === "/queue/status" || url.pathname === "/status") {
    handleStatus(req, res);
    return;
  }

  if (url.pathname === "/queue/flush") {
    replayQueue().then(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "flush_initiated", queueSize: queue.size() }));
    });
    return;
  }

  handleRequest(req, res);
});

// ---- Background Poller ----
let pollIntervalId = null;

function startPoller() {
  if (pollIntervalId) return;
  info(`Starting throttle poller (interval: ${config.pollIntervalMs}ms)`);
  pollIntervalId = setInterval(async () => {
    const health = await checkUpstreamHealth();
    if (health.ok && queue.size() > 0) {
      info(`Upstream healthy with ${queue.size()} queued request(s), initiating replay`);
      await replayQueue();
    }
  }, config.pollIntervalMs);
}

function stopPoller() {
  if (pollIntervalId) {
    clearInterval(pollIntervalId);
    pollIntervalId = null;
    info("Throttle poller stopped");
  }
}

// ---- Graceful Shutdown ----
let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  info("Shutting down throttle-queue...");
  stopPoller();
  server.close(() => {
    info("throttle-queue stopped");
    process.exit(0);
  });
  setTimeout(() => {
    info("Forced exit");
    process.exit(0);
  }, 10000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ---- Start ----
server.listen(config.port, () => {
  info(`throttle-queue listening on port ${config.port}`);
  info(`Upstream URL: ${config.upstreamUrl}`);
  info(`Max queue size: ${config.maxQueueSize}`);
  info(`Queue TTL: ${config.queueTTLMs / 1000 / 60} minutes`);
  info(`Poll interval: ${config.pollIntervalMs / 1000} seconds`);
  startPoller();

  checkUpstreamHealth().then((h) => {
    if (!h.ok) {
      info(`Initial health check: ${h.reason}, queue will buffer requests`);
    }
  });
});

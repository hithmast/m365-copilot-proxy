#!/usr/bin/env node
/**
 * throttle-queue.js
 *
 * Auto-queue service for M365 Copilot Proxy.
 * Buffers requests when M365 throttles the account (429 m365_throttle_hold)
 * and automatically replays them when the throttle clears.
 *
 * Architecture:
 *   Client → throttle-queue (port 4144) → m365-proxy (port 4143)
 *
 * When the proxy returns 429 throttle_hold, the request is queued.
 * A background poller checks proxy health every N seconds.
 * When the proxy returns OK, queued requests are replayed in FIFO order.
 *
 * Features:
 *   - FIFO request queue with TTL expiration
 *   - Automatic replay when throttle clears
 *   - Configurable max queue size, TTL, poll interval
 *   - Priority ordering (older requests first)
 *   - Graceful degradation (queue overflow → 429 to client)
 *   - Health endpoint for monitoring queue depth
 *   - Signal handling for graceful shutdown
 *
 * Usage:
 *   node scripts/throttle-queue.js              # Start queue on port 4144
 *   M365_QUEUE_PORT=4144 node scripts/throttle-queue.js
 *   M365_QUEUE_MAX_SIZE=500 node scripts/throttle-queue.js
 *
 *   Then point Claude Code to: ANTHROPIC_BASE_URL=http://localhost:4144
 */

import { createServer } from "node:http";
import { URL } from "node:url";

// ---- Configuration ----
const config = {
  port: Number(process.env.M365_QUEUE_PORT || 4144),
  upstreamUrl: process.env.M365_UPSTREAM_URL || "http://localhost:4141", // copilot-api handles Anthropic protocol
  copilotApiUrl: process.env.M365_COPILOT_API_URL || "http://localhost:4141",
  maxQueueSize: Number(process.env.M365_QUEUE_MAX_SIZE || 500),
  queueTTLMs: Number(process.env.M365_QUEUE_TTL_MS || 6 * 60 * 60 * 1000), // 6 hours
  pollIntervalMs: Number(process.env.M365_QUEUE_POLL_MS || 15000), // 15 seconds
  maxRetryAttempts: Number(process.env.M365_QUEUE_MAX_RETRIES || 10),
  replayDelayMs: Number(process.env.M365_QUEUE_REPLAY_DELAY_MS || 2000), // 2 seconds between replays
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
    this.requestData = requestData; // { method, url, headers, body }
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
    this.queue = new Map(); // id -> QueueEntry
    this.order = []; // array of ids in FIFO order
    this.isThrottled = false;
    this.throttleSince = null;
    this.replayInProgress = false;
    this.totalQueued = 0;
    this.totalReplayed = 0;
    this.totalDropped = 0;
  }

  size() {
    return this.queue.size;
  }

  isFull() {
    return this.queue.size >= config.maxQueueSize;
  }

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
    // Clean expired entries from the front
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

  getAllIds() {
    return [...this.order];
  }

  getEntry(id) {
    return this.queue.get(id);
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
      },
      timeout: 30000,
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

// ---- Health Check ----
async function checkProxyHealth() {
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

    // Check if it's a throttle response
    try {
      const body = JSON.parse(res.body);
      if (body.error?.code === "m365_throttle_hold" || body.error?.code === "m365_throttled") {
        queue.markThrottled(Date.now());
        return { ok: false, reason: "throttled" };
      }
    } catch {}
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

    // Check if proxy is still healthy before each replay
    const health = await checkProxyHealth();
    if (!health.ok) {
      info(`Proxy still throttled, stopping replay (${replayed} replayed, ${failed} failed)`);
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

      if (res.statusCode === 429) {
        try {
          const body = JSON.parse(res.body);
          if (body.error?.code === "m365_throttle_hold" || body.error?.code === "m365_throttled") {
            queue.markThrottled(Date.now());
            info(`Throttle still active, stopping replay (${replayed} replayed, ${failed} failed)`);
            break;
          }
        } catch {}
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
        warn(`Replay of ${entry.id} returned ${res.statusCode}, will retry`);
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

    // Delay between replays to avoid hammering the proxy
    if (queue.size() > 0) {
      await new Promise((r) => setTimeout(r, config.replayDelayMs));
    }
  }

  queue.replayInProgress = false;
  info(`Replay complete: ${replayed} succeeded, ${failed} failed, ${queue.size()} remaining`);
}

// ---- Request Handler ----
async function handleRequest(req, res) {
  const id = generateId();
  const body = await parseBody(req);

  const entry = new QueueEntry(id, {
    method: req.method,
    path: req.url,
    headers: req.headers,
    body: body ? Buffer.from(body).toString("base64") : undefined,
  });

  // Try to forward immediately
  try {
    const proxyRes = await forwardRequest({
      method: req.method,
      path: req.url,
      headers: req.headers,
    }, body ? Buffer.from(body) : undefined);

    // Check for throttle response
    if (proxyRes.statusCode === 429) {
      try {
        const body = JSON.parse(proxyRes.body);
        if (body.error?.code === "m365_throttle_hold" || body.error?.code === "m365_throttled") {
          queue.markThrottled(Date.now());

          // Queue the request for auto-replay
          const result = queue.add(entry);
          if (!result.ok) {
            res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "900" });
            res.end(JSON.stringify({
              error: {
                message: "M365 throttled this account and the retry queue is full",
                type: "rate_limit_error",
                code: "m365_throttle_queue_full",
              },
            }));
            return;
          }

          res.writeHead(202, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            status: "queued",
            message: "M365 Copilot throttled this account. Request queued for automatic replay when the throttle clears.",
            requestId: id,
            queuePosition: queue.size(),
            retryAfter: Math.max(1, Math.ceil((queue.throttleSince || Date.now()) + 75 * 60 * 1000 - Date.now()) / 1000),
          }));
          return;
        }
      } catch {}
    }

    // Forward the proxy's response to the client
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    res.end(proxyRes.body);
  } catch (err) {
    // Proxy unreachable - queue the request
    error(`Proxy unreachable: ${err.message}`);
    queue.markThrottled(Date.now());

    const result = queue.add(entry);
    if (!result.ok) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        error: {
          message: "m365-proxy unreachable and queue is full",
          type: "service_unavailable",
          code: "m365_proxy_unreachable",
        },
      }));
      return;
    }

    res.writeHead(202, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      status: "queued",
      message: "m365-proxy unreachable. Request queued for automatic replay.",
      requestId: id,
      queuePosition: queue.size(),
    }));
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
  }, null, 2));
}

// ---- HTTP Server ----
const server = createServer(async (req, res) => {
  // Enable CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, anthropic-version, anthropic-beta, x-api-key");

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
    // Force a replay attempt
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
    const health = await checkProxyHealth();
    if (health.ok && queue.size() > 0) {
      info(`Proxy healthy with ${queue.size()} queued request(s), initiating replay`);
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
  // Force exit after 10 seconds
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

  // Initial health check
  checkProxyHealth().then((h) => {
    if (!h.ok) {
      info(`Initial health check: ${h.reason}, queue will buffer requests`);
    }
  });
});

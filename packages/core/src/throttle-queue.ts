import { closeSync, openSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createLogger } from "./log.js";

const log = createLogger("throttle-queue");

/**
 * Throttle queue - prevents PerUserThrottled by pacing conversation starts
 * and auto-retrying queued requests when the throttle hold expires.
 *
 * Design:
 *   - Pre-emptive: checks budget BEFORE starting a conversation, queues if throttled
 *   - Auto-retry: queued requests are retried when throttle hold lifts
 *   - Cross-process file lock serializes access across all proxy instances
 *   - Disk persistence survives restarts
 *   - Non-blocking lock: if lock is held, fail open (assume not throttled)
 */

export interface QueuedRequest {
  id: string;
  model: string;
  createdAt: number;
  attempts: number;
  maxAttempts: number;
  retryAfterSeconds: number;
}

export interface QueueState {
  throttledAt: number | null;
  holdUntil: number | null;
  pending: QueuedRequest[];
}

const CONFIG_DIR = join(homedir(), ".config", "opencode-m365");
const LOCK_FILE = join(CONFIG_DIR, "throttle-queue.lock");
const QUEUE_FILE = join(CONFIG_DIR, "throttle-queue.json");

// Default hold: 75 min (matches M365_BUDGET_HOLD_MIN)
const DEFAULT_HOLD_MIN = 75;
// Max retry attempts before giving up (~12 * 5 min = 1 hour)
const MAX_RETRY_ATTEMPTS = 12;
// Background drain interval
const DRAIN_INTERVAL_MS = 30_000;

/** Background drain loop - retries queued requests when the bucket allows. */
let drainInterval: NodeJS.Timeout | null = null;
let isDraining = false;

/** Start the background drain loop. Call once at proxy startup. */
export function startThrottleQueue(onRetry: (req: QueuedRequest) => Promise<boolean>): void {
  if (drainInterval) return;
  drainInterval = setInterval(async () => {
    if (isDraining) return;
    isDraining = true;
    try {
      await drainQueue(onRetry);
    } catch (err) {
      log.warn(`Throttle queue drain error: ${err.message}`);
    } finally {
      isDraining = false;
    }
  }, DRAIN_INTERVAL_MS);
  drainInterval.unref();
  log.info("Throttle queue: background drain started (every 30s)");
}

/** Stop the background drain loop. Call at proxy shutdown. */
export function stopThrottleQueue(): void {
  if (drainInterval) {
    clearInterval(drainInterval);
    drainInterval = null;
  }
}

/** Try to acquire an exclusive lock file. Non-blocking: returns null if locked. */
function tryAcquireLock(): (() => void) | null {
  try {
    try { openSync(join(CONFIG_DIR, ".keep"), "wx"); } catch { /* exists */ }
  } catch { /* dir exists */ }

  try {
    const fd = openSync(LOCK_FILE, "wx"); // create new, fail if exists
    return () => {
      try { closeSync(fd); } catch { /* ignore */ }
      try { unlinkSync(LOCK_FILE); } catch { /* ignore */ }
    };
  } catch {
    return null; // lock held by another process - fail open
  }
}

/** Read queue state from disk. Non-blocking: returns empty state on error. */
function readQueueState(): QueueState {
  try {
    const fd = openSync(QUEUE_FILE, "r");
    try {
      const stat = statSync(QUEUE_FILE);
      const buf = Buffer.alloc(stat.size);
      const n = readSync(fd, buf, 0, stat.size, 0);
      const parsed = JSON.parse(buf.toString("utf8", 0, n));
      return {
        throttledAt: parsed.throttledAt ?? null,
        holdUntil: parsed.holdUntil ?? null,
        pending: Array.isArray(parsed.pending) ? parsed.pending : [],
      };
    } finally {
      closeSync(fd);
    }
  } catch {
    return { throttledAt: null, holdUntil: null, pending: [] };
  }
}

/** Write queue state to disk atomically. */
function writeQueueState(state: QueueState): void {
  try {
    try { openSync(join(CONFIG_DIR, ".keep"), "wx"); } catch { /* exists */ }
    const tmp = QUEUE_FILE + ".tmp";
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    writeFileSync(QUEUE_FILE, JSON.stringify(state, null, 2));
    try { unlinkSync(tmp); } catch { /* ignore */ }
  } catch (err) {
    log.warn(`Throttle queue: failed to write state: ${err.message}`);
  }
}

/** Record that M365 throttled this account. Sets the hold-until time and
 *  persists it. Returns the hold-until timestamp. */
export function recordThrottle(holdMin: number = DEFAULT_HOLD_MIN): number {
  const now = Date.now();
  const holdUntil = now + holdMin * 60_000;
  const release = tryAcquireLock();
  if (release) {
    try {
      const state = readQueueState();
      state.throttledAt = now;
      state.holdUntil = holdUntil;
      writeQueueState(state);
      log.info(`Throttle queue: account throttled until ${new Date(holdUntil).toISOString()} (${holdMin} min hold)`);
    } finally {
      release();
    }
  }
  return holdUntil;
}

/** Check if the account is currently throttled. Returns holdUntil or null.
 *  Non-blocking: returns null if lock can't be acquired (fail open). */
export function isThrottled(): number | null {
  const release = tryAcquireLock();
  if (!release) return null; // fail open: can't get lock, assume not throttled
  try {
    const state = readQueueState();
    if (state.holdUntil == null) return null;
    const now = Date.now();
    if (now >= state.holdUntil) return null; // hold expired
    return state.holdUntil;
  } finally {
    release();
  }
}

/** Queue a request for later retry. Returns the queued request or null if not
 *  throttled (caller should proceed normally). */
export function queueRequest(model: string, maxAttempts: number = MAX_RETRY_ATTEMPTS): QueuedRequest | null {
  const holdUntil = isThrottled();
  if (holdUntil == null) return null; // not throttled, proceed normally

  const now = Date.now();
  const release = tryAcquireLock();
  if (!release) return null; // fail open: proceed normally
  try {
    const state = readQueueState();
    const id = `req-${now}-${Math.random().toString(36).slice(2)}`;
    const request: QueuedRequest = {
      id,
      model,
      createdAt: now,
      attempts: 0,
      maxAttempts,
      retryAfterSeconds: Math.ceil((holdUntil - now) / 1000),
    };
    state.pending.push(request);
    writeQueueState(state);
    log.info(`Throttle queue: request ${id} (${model}) queued, retry after ${request.retryAfterSeconds}s`);
    return request;
  } finally {
    release();
  }
}

/** Mark a request as attempted. On success, clears the throttle hold. On
 *  failure, increments attempts and removes if maxAttempts reached. */
export function markAttempted(id: string, success: boolean): void {
  const release = tryAcquireLock();
  if (!release) return;
  try {
    const state = readQueueState();
    const idx = state.pending.findIndex((r) => r.id === id);
    if (idx === -1) return;
    const req = state.pending[idx];
    req.attempts += 1;
    if (success) {
      state.throttledAt = null;
      state.holdUntil = null;
      state.pending.splice(idx, 1);
      log.info(`Throttle queue: request ${id} succeeded — throttle hold cleared`);
    } else if (req.attempts >= req.maxAttempts) {
      state.pending.splice(idx, 1);
      log.info(`Throttle queue: request ${id} exhausted ${req.maxAttempts} attempts — removed`);
    }
    writeQueueState(state);
  } finally {
    release();
  }
}

/** Get pending requests that are ready for retry (hold expired, attempts remaining). */
export function getReadyRequests(): QueuedRequest[] {
  const now = Date.now();
  const state = readQueueState();
  if (state.holdUntil != null && now < state.holdUntil) return [];
  return state.pending.filter((r) => r.attempts < r.maxAttempts);
}

/** Get queue status for monitoring/health checks. */
export function getQueueStatus(): {
  throttled: boolean;
  holdUntil: number | null;
  pending: number;
  secondsUntilRetry: number | null;
} {
  const release = tryAcquireLock();
  if (!release) {
    return { throttled: false, holdUntil: null, pending: 0, secondsUntilRetry: null };
  }
  try {
    const state = readQueueState();
    const now = Date.now();
    const secondsUntilRetry = state.holdUntil != null && now < state.holdUntil
      ? Math.ceil((state.holdUntil - now) / 1000)
      : null;
    return {
      throttled: state.holdUntil != null && now < state.holdUntil,
      holdUntil: state.holdUntil,
      pending: state.pending.length,
      secondsUntilRetry,
    };
  } finally {
    release();
  }
}

/** Drain the queue: retry pending requests when the bucket allows. */
async function drainQueue(onRetry: (req: QueuedRequest) => Promise<boolean>): Promise<void> {
  const ready = getReadyRequests();
  if (ready.length === 0) return;

  log.info(`Throttle queue: ${ready.length} pending request(s) ready for retry`);
  for (const req of ready) {
    try {
      const success = await onRetry(req);
      markAttempted(req.id, success);
      if (success) break; // throttle cleared, stop draining
    } catch (err) {
      log.warn(`Throttle queue: retry of ${req.id} failed: ${err.message}`);
      markAttempted(req.id, false);
    }
  }
}

/** Clear all pending requests. */
export function clearQueue(): void {
  const release = tryAcquireLock();
  if (!release) return;
  try {
    writeQueueState({ throttledAt: null, holdUntil: null, pending: [] });
    log.info("Throttle queue: cleared");
  } finally {
    release();
  }
}

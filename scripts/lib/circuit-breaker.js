#!/usr/bin/env node
/**
 * circuit-breaker.js - Simple circuit breaker implementation for resilient service calls.
 * ESM module (package type: "module").
 */

const STATES = { CLOSED: "closed", OPEN: "open", HALF_OPEN: "half-open" };

export class CircuitBreaker {
  /**
   * @param {Object} opts
   * @param {string} opts.name - Circuit breaker name for logging
   * @param {number} opts.failureThreshold - Failures before opening circuit
   * @param {number} opts.resetTimeoutMs - Time before attempting half-open
   * @param {number} opts.halfOpenRequests - Max requests in half-open state
   */
  constructor(opts = {}) {
    this.name = opts.name || "circuit";
    this.failureThreshold = opts.failureThreshold || 3;
    this.resetTimeoutMs = opts.resetTimeoutMs || 60000;
    this.halfOpenRequests = opts.halfOpenRequests || 1;

    this.state = STATES.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = null;
    this.halfOpenCount = 0;
  }

  /**
   * Execute a function through the circuit breaker.
   * @param {Function} fn - Async function to execute
   * @returns {Promise<*>}
   */
  async execute(fn) {
    if (this.state === STATES.OPEN) {
      if (Date.now() - this.lastFailureTime >= this.resetTimeoutMs) {
        this.state = STATES.HALF_OPEN;
        this.halfOpenCount = 0;
      } else {
        throw new Error(`Circuit ${this.name} is OPEN (cooldown)`);
      }
    }

    if (this.state === STATES.HALF_OPEN) {
      if (this.halfOpenCount >= this.halfOpenRequests) {
        throw new Error(`Circuit ${this.name} is HALF_OPEN (busy)`);
      }
      this.halfOpenCount++;
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    }
  }

  onSuccess() {
    this.failureCount = 0;
    if (this.state === STATES.HALF_OPEN) {
      this.successCount++;
      if (this.successCount >= 1) {
        this.state = STATES.CLOSED;
        this.successCount = 0;
      }
    }
  }

  onFailure() {
    this.failureCount++;
    this.lastFailureTime = Date.now();
    if (this.failureCount >= this.failureThreshold) {
      this.state = STATES.OPEN;
    }
  }

  getStatus() {
    return {
      name: this.name,
      state: this.state,
      failureCount: this.failureCount,
      lastFailureTime: this.lastFailureTime,
    };
  }
}

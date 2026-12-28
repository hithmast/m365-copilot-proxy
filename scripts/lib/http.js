#!/usr/bin/env node
/**
 * http.js - Resilient HTTP client with timeout and retry logic.
 * ESM module (package type: "module").
 */

const FETCH_DEFAULT_TIMEOUT_MS = 15000;
const MAX_DEFAULT_RETRIES = 3;
const DEFAULT_RETRY_DELAY_MS = 2000;

/**
 * Fetch with timeout and retry logic using exponential backoff.
 *
 * @param {string} url - URL to fetch
 * @param {Object} options - Fetch options (method, headers, body, signal)
 * @param {number} timeoutMs - Request timeout in milliseconds
 * @param {number} retries - Number of retry attempts
 * @param {number} delayMs - Base delay between retries
 * @returns {Promise<Response>}
 */
export async function fetchWithRetry(
  url,
  options = {},
  timeoutMs = FETCH_DEFAULT_TIMEOUT_MS,
  retries = MAX_DEFAULT_RETRIES,
  delayMs = DEFAULT_RETRY_DELAY_MS
) {
  let lastError;

  for (let attempt = 0; attempt < retries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      return res;
    } catch (err) {
      clearTimeout(timeoutId);
      lastError = err;

      if (attempt < retries - 1 && err.name !== "AbortError") {
        const backoff = delayMs * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
  }

  throw new Error(
    `Failed to fetch ${url} after ${retries} attempts: ${lastError.message}`
  );
}

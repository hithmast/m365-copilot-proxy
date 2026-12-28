import { pool } from "../../server-pool";

export default defineEventHandler(() => {
  const now = Date.now();
  const ttlMs = 24 * 3_600_000; // conversationTtlMs default
  const runtimeTtlMs = 30 * 60_000; // runtimeConversationTtlMs default

  const conversations = [];
  for (const [fingerprint, bucket] of pool.conversations) {
    for (const state of bucket) {
      const idleMs = now - state.lastAccessedAt;
      const ttl = state.runtime ? runtimeTtlMs : ttlMs;
      conversations.push({
        fingerprint,
        conversationId: state.conversationId,
        sessionId: state.session.sessionId,
        backend: state.runtime ? "runtime" : "chat",
        turnCount: state.session.turnCount,
        servedModel: state.servedModel,
        idleMs,
        ttlMs: ttl,
        expiring: idleMs > ttl,
        activeRequests: state.activeRequests,
      });
    }
  }

  return {
    total: conversations.length,
    conversations: conversations.sort((a, b) => a.idleMs - b.idleMs),
  };
});
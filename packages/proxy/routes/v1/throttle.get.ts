import { budgetStatus, proxyBudgetStatus } from "@m365-copilot/core";

export default defineEventHandler(() => {
  const status = budgetStatus();
  const proxyStatus = proxyBudgetStatus();

  return {
    account: {
      currentTurns: status.current,
      maxTurns: status.max,
      waitEstimateMs: status.waitEstimateMs,
      degraded: status.degraded,
      backoffUntil: status.backoffUntil,
    },
    proxy: {
      requestsWaiting: proxyStatus.requestsWaiting,
      maxConcurrent: proxyStatus.maxConcurrent,
    },
    timestamp: Date.now(),
  };
});
import { getToneForModel } from "@m365-copilot/core";
import { createLogger } from "@m365-copilot/core";

const log = createLogger("admin-reload");

export default defineEventHandler(() => {
  // No cache to clear (getToneForModel is a pure function), but we can verify current mappings
  const testModels = ["claude-sonnet-5", "claude-opus-4.8", "gpt-6.1-sol", "gpt-5.5-think-deeper"];
  const results = testModels.map((m) => ({ model: m, tone: getToneForModel(m) }));
  log.info("Admin reload requested - model tone mappings verified", { results });
  return { status: "ok", verified: results };
});
import { buildModelsPayload } from "@m365-copilot/proxy-lib";

export default defineEventHandler(async () => {
  const models = await buildModelsPayload();
  return {
    version: "0.2.0",
    gitSha: process.env.GIT_SHA ?? "unknown",
    buildDate: process.env.BUILD_DATE ?? "unknown",
    toneProbeDate: process.env.TONE_PROBE_DATE ?? "unknown",
    models: models.data.map((m) => ({ id: m.id, context_window: m.context_window })),
    env: {
      M365_BACKENDS: process.env.M365_BACKENDS ?? "chat,cowork,code",
      M365_TRANSPORT: process.env.M365_TRANSPORT ?? "chathub",
      M365_HARNESS_PROMPT: process.env.M365_HARNESS_PROMPT ?? "off",
      M365_AVOID_THROTTLING: process.env.M365_AVOID_THROTTLING ?? "0",
    },
  };
});
import { describe, it, expect, afterEach } from "vitest";
import { createApp, buildModelsPayload } from "./index.js";

// This whole suite hits real M365 (auth, WS, agent creation, ~600-msg quota),
// so it has to be opt-in. Without the guard, `pnpm test` waits 2 min for an
// interactive login that no automated runner can provide. Matches the
// convention in tools.test.ts (none of those tests need M365_LIVE because
// they're pure).
const LIVE = process.env.M365_LIVE === "1";

const tools = [
  {
    type: "function" as const,
    function: {
      name: "bash",
      description: "Run a shell command and return its output",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The command to run" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "read_file",
      description: "Read the contents of a file at the given path",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute path to the file" },
        },
        required: ["path"],
      },
    },
  },
];

function chatRequest(messages: Array<{ role: string; content?: string; tool_calls?: unknown[]; tool_call_id?: string; name?: string }>) {
  return new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "m365-copilot",
      messages,
      tools,
    }),
  });
}

// Pure: the Chat backend skips the runtime-catalog fetch, so no network.
describe("GET /v1/models payload (pure)", () => {
  afterEach(() => {
    delete process.env.M365_BACKENDS;
    delete process.env.M365_CONTEXT_WINDOW;
  });

  it("advertises history-keeping windows for Chat models, per family (§47)", async () => {
    process.env.M365_BACKENDS = "chat";
    const payload = await buildModelsPayload();
    const byId = Object.fromEntries(payload.data.map((m) => [m.id, m.context_window]));
    // Measured families compact before M365 summarizes or drops turns.
    expect(byId["claude-sonnet-5"]).toBe(450_000);
    expect(byId["claude-sonnet-4.5"]).toBe(450_000); // alias follows the family
    expect(byId["claude-opus-4.8"]).toBe(450_000);
    expect(byId["gpt-6.1-sol"]).toBe(225_000);
    expect(byId["gpt-6-think-deeper"]).toBe(80_000);
    // Unmeasured families keep the roomy default.
    expect(byId["gpt-5.5"]).toBe(1_000_000);
    expect(byId["m365-copilot"]).toBe(1_000_000);
  });

  it("keeps the suffixed Chat IDs on their measured one-turn windows", async () => {
    process.env.M365_BACKENDS = "chat";
    const payload = await buildModelsPayload();
    const byId = Object.fromEntries(payload.data.map((m) => [m.id, m.context_window]));
    expect(byId["claude-sonnet-5(chat)_640k"]).toBe(640_000);
    expect(byId["gpt-6.1-sol(chat)_272k"]).toBe(272_000);
  });

  it("M365_CONTEXT_WINDOW still overrides the unmeasured fallback", async () => {
    process.env.M365_BACKENDS = "chat";
    process.env.M365_CONTEXT_WINDOW = "500000";
    const payload = await buildModelsPayload();
    const byId = Object.fromEntries(payload.data.map((m) => [m.id, m.context_window]));
    expect(byId["gpt-5.5"]).toBe(500_000); // unmeasured family
    expect(byId["claude-sonnet-5"]).toBe(450_000); // measured family wins
  });
});

describe.skipIf(!LIVE)("proxy-lib e2e with tools (live)", () => {
  const app = createApp();

  it("should handle a chat completion with tools defined", async () => {
    const res = await app.fetch(
      chatRequest([
        { role: "user", content: "what npm deps do i have in this folder? use your bash and read_file tools to find out. start by running cat package.json" },
      ]),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    console.log("Turn 1:", JSON.stringify(body, null, 2));

    const choice = body.choices[0];
    expect(choice.message.role).toBe("assistant");

    // M365 Copilot may or may not follow our tool-calling protocol.
    // If it does produce a tool call, do a follow-up turn.
    if (choice.finish_reason === "tool_calls" && choice.message.tool_calls?.length > 0) {
      const toolCall = choice.message.tool_calls[0];
      console.log(`Tool call: ${toolCall.function.name}(${toolCall.function.arguments})`);

      // Simulate tool execution
      let toolResult: string;
      if (toolCall.function.name === "bash") {
        const args = JSON.parse(toolCall.function.arguments);
        const { execSync } = await import("node:child_process");
        try {
          toolResult = execSync(args.command, { cwd: process.cwd(), encoding: "utf-8" }).trim();
        } catch (e: any) {
          toolResult = e.stderr || e.message;
        }
      } else if (toolCall.function.name === "read_file") {
        const args = JSON.parse(toolCall.function.arguments);
        const { readFileSync } = await import("node:fs");
        try {
          toolResult = readFileSync(args.path, "utf-8");
        } catch (e: any) {
          toolResult = e.message;
        }
      } else {
        toolResult = `Unknown tool: ${toolCall.function.name}`;
      }
      console.log("Tool result:", toolResult.slice(0, 500));

      // Turn 2: send tool result back
      const res2 = await app.fetch(
        chatRequest([
          { role: "user", content: "what npm deps do i have in this folder? use your bash and read_file tools to find out. start by running cat package.json" },
          {
            role: "assistant",
            content: choice.message.content,
            tool_calls: choice.message.tool_calls,
          },
          {
            role: "tool",
            tool_call_id: toolCall.id,
            name: toolCall.function.name,
            content: toolResult,
          },
        ]),
      );

      expect(res2.status).toBe(200);
      const body2 = await res2.json();
      console.log("Turn 2:", JSON.stringify(body2, null, 2));

      const choice2 = body2.choices[0];
      expect(choice2.message.content).toBeTruthy();
    } else {
      // Model responded with plain text — still a valid response
      console.log("Model responded without tool calls (M365 Copilot overrode tool-calling protocol)");
      expect(choice.message.content).toBeTruthy();
    }
  }, 120_000);

  it("should return models list", async () => {
    const res = await app.fetch(new Request("http://localhost/v1/models"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.object).toBe("list");
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].id).toBeTruthy();
  });

  it("should return health check", async () => {
    const res = await app.fetch(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
  });
});

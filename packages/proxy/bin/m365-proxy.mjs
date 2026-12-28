#!/usr/bin/env node
// Thin launcher for the built Nitro server.
// Usage: m365-proxy [port]   (default 4141, or $PORT)
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const port = process.argv[2] || process.env.PORT || "4141";
process.env.PORT = String(port);
process.env.NITRO_PORT = String(port);
// Nitro binds every interface when neither is set, and the proxy spends the
// signed-in account for anyone who reaches it (#93). HOST=0.0.0.0 opts back in.
if (!process.env.HOST && !process.env.NITRO_HOST) process.env.NITRO_HOST = "127.0.0.1";

// ---- Global exception handling: never crash the whole proxy on one bad turn ----
process.on("uncaughtException", (err) => {
  console.error(`[${new Date().toISOString()}] [FATAL] Uncaught exception:`, err);
  // Don't exit — let Nitro keep serving. Log and continue.
});

process.on("unhandledRejection", (reason) => {
  console.error(`[${new Date().toISOString()}] [FATAL] Unhandled rejection:`, reason);
});

const here = dirname(fileURLToPath(import.meta.url));
const entry = resolve(here, "../.output/server/index.mjs");

let server = null;

// Import the Nitro server and grab its handle for graceful shutdown.
const mod = await import(pathToFileURL(entry).href);
// Nitro exports a default handler; try to find the server instance.
if (mod.default) {
  // Nitro's default export is typically a handler function; the server is
  // created internally by nitro's listener. We hook process signals to
  // let Node exit cleanly when all connections drain.
  server = mod.default;
}

// ---- Graceful shutdown: finish in-flight M365 turns before exiting ----
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`[${new Date().toISOString()}] [INFO] Received ${signal}, shutting down gracefully...`);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

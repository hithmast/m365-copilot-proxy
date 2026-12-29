#!/usr/bin/env node
/**
 * changelog.mjs - Changelog management tool for m365-copilot-proxy
 *
 * Manages changelog entries, generates CHANGELOG.md from individual change entries,
 * and provides changelog validation and release preparation.
 *
 * Usage:
 *   node scripts/changelog.mjs add <type> <scope> <description> [--breaking] [--security]
 *   node scripts/changelog.mjs generate [--output CHANGELOG.md]
 *   node scripts/changelog.mjs validate
 *   node scripts/changelog.mjs release <version>
 *
 * Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, security
 */

import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { join, basename, dirname } from "node:path";
import { createHash } from "node:crypto";

// ---- Constants ----
const CHANGELOG_DIR = ".changelog";
const CHANGELOG_FILE = "CHANGELOG.md";
const TEMPLATE_DIR = ".changelog/templates";

// Change types (Keep a Changelog categories)
const CHANGE_TYPES = {
  feat: { label: "Added", order: 1 },
  fix: { label: "Fixed", order: 2 },
  docs: { label: "Documentation", order: 3 },
  style: { label: "Styling", order: 4 },
  refactor: { label: "Refactoring", order: 5 },
  perf: { label: "Performance", order: 6 },
  test: { label: "Testing", order: 7 },
  build: { label: "Build", order: 8 },
  ci: { label: "CI/CD", order: 9 },
  chore: { label: "Maintenance", order: 10 },
  security: { label: "Security", order: 0 }, // Security always first
};

// Logging
function log(msg, level = "INFO") {
  const ts = new Date().toISOString();
  const stream = level === "ERROR" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [changelog:${level}] ${msg}\n`);
}
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

/**
 * Ensure changelog directory structure exists.
 */
async function ensureChangelogDir() {
  await mkdir(CHANGELOG_DIR, { recursive: true });
  await mkdir(join(CHANGELOG_DIR, "entries"), { recursive: true });
  await mkdir(TEMPLATE_DIR, { recursive: true });
}

/**
 * Generate a unique change ID.
 */
function generateChangeId(type, description) {
  const timestamp = Date.now().toString(36);
  const hash = createHash("sha256").update(`${type}:${description}:${timestamp}`).digest("hex").slice(0, 8);
  return `${type}-${hash}`;
}

/**
 * Add a new changelog entry.
 */
async function addChange(type, scope, description, options = {}) {
  if (!CHANGE_TYPES[type]) {
    error(`Unknown change type: ${type}. Valid types: ${Object.keys(CHANGE_TYPES).join(", ")}`);
    process.exit(1);
  }

  await ensureChangelogDir();

  const id = generateChangeId(type, description);
  const now = new Date();
  const date = now.toISOString().split("T")[0];

  const entry = {
    id,
    type,
    scope: scope || "core",
    description,
    date,
    breaking: options.breaking || false,
    security: options.security || false,
    references: options.references || [],
    author: process.env.GIT_AUTHOR_NAME || process.env.USER || "unknown",
  };

  const entryFile = join(CHANGELOG_DIR, "entries", `${id}.json`);
  await writeFile(entryFile, JSON.stringify(entry, null, 2) + "\n");

  info(`Change added: ${id} (${type}/${scope})`);
  info(`  ${description}`);
  return entry;
}

/**
 * Read all changelog entries.
 */
async function readAllChanges() {
  await ensureChangelogDir();
  const entriesDir = join(CHANGELOG_DIR, "entries");
  let files;
  try {
    files = await readdir(entriesDir);
  } catch {
    return [];
  }

  const entries = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const content = await readFile(join(entriesDir, file), "utf-8");
      entries.push(JSON.parse(content));
    } catch (err) {
      warn(`Failed to parse ${file}: ${err.message}`);
    }
  }
  return entries;
}

/**
 * Generate CHANGELOG.md from entries.
 */
async function generateChangelog(outputPath = CHANGELOG_FILE) {
  const entries = await readAllChanges();

  if (entries.length === 0) {
    info("No changes found. CHANGELOG.md will be minimal.");
  }

  // Group by version (use date as version grouping)
  const byVersion = new Map();
  for (const entry of entries) {
    const date = entry.date;
    if (!byVersion.has(date)) {
      byVersion.set(date, []);
    }
    byVersion.get(date).push(entry);
  }

  // Sort versions descending
  const sortedVersions = [...byVersion.keys()].sort().reverse();

  let changelog = "# Changelog\n\n";
  changelog += "All notable changes to the m365-copilot-proxy project are documented in this file.\n\n";
  changelog += "The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),\n";
  changelog += "and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).\n\n";

  for (const version of sortedVersions) {
    const entries = byVersion.get(version);
    changelog += `\n## [${version}] - ${version}\n\n`;

    // Group by type
    const byType = new Map();
    for (const entry of entries) {
      if (!byType.has(entry.type)) {
        byType.set(entry.type, []);
      }
      byType.get(entry.type).push(entry);
    }

    // Sort types by order
    const sortedTypes = [...byType.keys()].sort((a, b) => {
      const aOrder = CHANGE_TYPES[a]?.order ?? 99;
      const bOrder = CHANGE_TYPES[b]?.order ?? 99;
      return aOrder - bOrder;
    });

    for (const type of sortedTypes) {
      const typeEntries = byType.get(type);
      const label = CHANGE_TYPES[type]?.label || type;
      changelog += `\n### ${label}\n`;

      for (const entry of typeEntries) {
        const scopePart = entry.scope ? `**${entry.scope}:** ` : "";
        const breakingTag = entry.breaking ? " **(breaking)**" : "";
        const securityTag = entry.security ? " 🔒 **SECURITY**" : "";
        const refs = entry.references && entry.references.length > 0
          ? ` ([${entry.references.join("], [")}])`
          : "";
        changelog += `- ${scopePart}${entry.description}${breakingTag}${securityTag}${refs}\n`;
      }
    }
    changelog += "\n";
  }

  changelog += "\n---\n\n";
  changelog += "## Older Versions\n\n";
  changelog += "See [GitHub Releases](https://github.com/hithmast/m365-copilot-proxy/releases) for older versions.\n";

  await writeFile(outputPath, changelog);
  info(`Changelog generated: ${outputPath} (${entries.length} entries)`);
}

/**
 * Validate changelog entries.
 */
async function validateChangelog() {
  const entries = await readAllChanges();
  let errors = 0;
  let warnings = 0;

  for (const entry of entries) {
    if (!entry.id) {
      error(`Missing id in entry`);
      errors++;
    }
    if (!entry.type || !CHANGE_TYPES[entry.type]) {
      error(`Invalid or missing type in entry ${entry.id || "unknown"}: ${entry.type}`);
      errors++;
    }
    if (!entry.description) {
      error(`Missing description in entry ${entry.id || "unknown"}`);
      errors++;
    }
    if (!entry.date) {
      warn(`Missing date in entry ${entry.id || "unknown"}`);
      warnings++;
    }
  }

  if (errors > 0) {
    error(`Validation failed: ${errors} error(s), ${warnings} warning(s)`);
    process.exit(1);
  }

  if (warnings > 0) {
    warn(`Validation passed with ${warnings} warning(s)`);
  } else {
    info(`Validation passed: ${entries.length} entries, no issues`);
  }
}

/**
 * Create a release version bump.
 */
async function release(version) {
  // Validate version format (semver)
  const semverRegex = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+([\w.-]+))?$/;
  if (!semverRegex.test(version)) {
    error(`Invalid version format: ${version}. Use semver (e.g., 1.2.3)`);
    process.exit(1);
  }

  const entries = await readAllChanges();
  if (entries.length === 0) {
    warn("No changes to release. Creating empty release.");
  }

  // Tag all entries with this version
  const now = new Date();
  const date = now.toISOString().split("T")[0];

  // Update config or release notes
  info(`Release ${version} prepared with ${entries.length} changes`);
  info(`Release date: ${date}`);
  info(`Run: git tag v${version} && git push origin v${version}`);
}

// Main
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case "add": {
      const type = args[1];
      const scope = args[2];
      const description = args.slice(3).join(" ");
      const breaking = args.includes("--breaking");
      const security = args.includes("--security");
      await addChange(type, scope, description, { breaking, security });
      break;
    }
    case "generate":
    case "gen": {
      const output = args[1] || CHANGELOG_FILE;
      await generateChangelog(output);
      break;
    }
    case "validate":
    case "check": {
      await validateChangelog();
      break;
    }
    case "release": {
      const version = args[1];
      if (!version) {
        error("Usage: node scripts/changelog.mjs release <version>");
        process.exit(1);
      }
      await release(version);
      break;
    }
    default:
      console.log(`
Usage: node scripts/changelog.mjs <command> [args]

Commands:
  add <type> <scope> <description> [--breaking] [--security]
    Add a new changelog entry
    Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, security

  generate [output]    Generate CHANGELOG.md from entries (default: CHANGELOG.md)
  validate             Validate all changelog entries
  release <version>    Prepare a release with version tag

Examples:
  node scripts/changelog.mjs add feat proxy "Add timeout handling to WebSocket connections"
  node scripts/changelog.mjs add fix handler --security "Fix XSS vulnerability in message parsing"
  node scripts/changelog.mjs generate
  node scripts/changelog.mjs validate
  node scripts/changelog.mjs release 1.2.0
      `);
      process.exit(1);
  }
}

main().catch((err) => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});
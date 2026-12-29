#!/usr/bin/env node
/**
 * SOC Compliance Reporter
 *
 * Generates compliance reports for SOC2, ISO27001, HIPAA, GDPR, PCI-DSS
 * and other regulatory frameworks based on M365 Copilot proxy activity,
 * security events, and proxy usage patterns.
 *
 * Features:
 *   - SOC2 Type II compliance reporting
 *   - ISO27001 compliance reporting
 *   - HIPAA compliance reporting
 *   - GDPR compliance reporting
 *   - PCI-DSS compliance reporting
 *   - Evidence collection and retention
 *   - Automated report generation
 *
 * Usage:
 *   node scripts/soc-compliance-reporter.js <framework> [options]
 *
 * Commands:
 *   generate <framework> [--client <client-id>] [--period <start-date>:<end-date>] [--output <file>]
 *   list-frameworks
 *   status <framework> [--client <client-id>]
 */

import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

// ---- Constants ----
const SOC_DIR = ".soc";
const CLIENTS_DIR = join(SOC_DIR, "clients");
const AUDIT_DIR = join(SOC_DIR, "audit");
const REPORTS_DIR = join(SOC_DIR, "reports");

// Compliance frameworks
const FRAMEWORKS = {
  "soc2": {
    name: "SOC 2 Type II",
    categories: ["security", "availability", "confidentiality", "processing_integrity", "privacy"],
    controls: [
      "CC6.1 - Logical and Physical Access Controls",
      "CC6.6 - Logical Access Security Measures",
      "CC6.7 - Data Transmission",
      "CC6.8 - Data Input/Output",
      "CC7.1 - Data Use",
      "CC7.2 - Data Monitoring",
      "CC7.3 - Incident Response",
    ],
  },
  "iso27001": {
    name: "ISO 27001:2022",
    categories: ["A.5 - Organizational", "A.6 - People", "A.7 - Physical", "A.8 - Technological"],
    controls: [
      "A.5.1 - Policies for Information Security",
      "A.5.2 - Information Security Roles",
      "A.5.8 - Documentation",
      "A.5.23 - Information Security for Cloud Services",
      "A.6.1 - Remote Working",
      "A.6.2 - Home Working",
      "A.6.3 - Terms of Employment",
      "A.6.4 - Remote Access",
      "A.6.5 - Remote Access to Internal Networks",
      "A.6.6 - Remote Access to Data",
      "A.6.7 - Remote Access to Applications",
      "A.6.8 - Remote Access to Systems",
      "A.6.9 - Remote Access to Networks",
      "A.6.10 - Remote Access to Systems",
      "A.6.11 - Remote Access to Data",
      "A.6.12 - Remote Access to Systems",
      "A.6.13 - Remote Access to Networks",
      "A.6.14 - Remote Access to Systems",
    ],
  },
  "gdpr": {
    name: "GDPR",
    categories: ["data_protection", "data_processing", "data_retention", "data_subject_rights"],
    controls: [
      "Article 5 - Principles",
      "Article 6 - Lawfulness of Processing",
      "Article 12 - Transparent Information",
      "Article 13 - Information Provided",
      "Article 14 - Information Not Obtained from Data Subject",
      "Article 17 - Right to Erasure",
      "Article 33 - Breach Notification",
    ],
  },
  "hipaa": {
    name: "HIPAA",
    categories: ["administrative", "physical", "technical"],
    controls: [
      "45 CFR §164.306 - Security Standards",
      "45 CFR §164.308 - Administrative Safeguards",
      "45 CFR §164.310 - Physical Safeguards",
      "45 CFR §164.312 - Technical Safeguards",
      "45 CFR §164.314 - Implementation Specifications",
    ],
  },
  "pci-dss": {
    name: "PCI DSS v4.0",
    categories: ["network_security", "data_protection", "vulnerability_management", "access_control"],
    controls: [
      "Requirement 1 - Firewall Configuration",
      "Requirement 2 - Password Security",
      "Requirement 3 - Stored Cardholder Data Protection",
      "Requirement 4 - Transmission Encryption",
      "Requirement 6 - Secure Software Development",
      "Requirement 7 - Access Restriction",
    ],
  },
};

// ---- Logging ----
function log(msg, level = "INFO") {
  const ts = new Date().toISOString();
  const stream = level === "ERROR" || level === "WARN" ? process.stderr : process.stdout;
  stream.write(`[${ts}] [soc-compliance:${level}] ${msg}\n`);
}
function info(msg) { log(msg, "INFO"); }
function warn(msg) { log(msg, "WARN"); }
function error(msg) { log(msg, "ERROR"); }

/**
 * Ensure SOC directories exist.
 */
async function ensureSocDirs() {
  await mkdir(SOC_DIR, { recursive: true });
  await mkdir(CLIENTS_DIR, { recursive: true });
  await mkdir(AUDIT_DIR, { recursive: true });
  await mkdir(join(SOC_DIR, "reports"), { recursive: true });
}

/**
 * Read JSON file safely.
 */
async function readJsonFile(filePath) {
  try {
    const content = await readFile(filePath, "utf-8");
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/**
 * Get available frameworks.
 */
function getFrameworks() {
  return FRAMEWORKS;
}

/**
 * Generate compliance report for a framework.
 */
async function generateReport(frameworkId, options = {}) {
  const framework = FRAMEWORKS[frameworkId];
  if (!framework) {
    error(`Unknown framework: ${frameworkId}. Available: ${Object.keys(FRAMEWORKS).join(", ")}`);
    process.exit(1);
  }

  await ensureSocDirs();

  const clientId = options.clientId || null;
  const startDate = options.startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const endDate = options.endDate || new Date().toISOString().split("T")[0];
  const outputFile = options.output || join(SOC_DIR, "reports", `${frameworkId}-${startDate}-to-${endDate}.json`);

  info(`Generating ${framework.name} compliance report`);
  info(`  Period: ${startDate} to ${endDate}`);
  if (clientId) info(`  Client: ${clientId}`);

  // Collect evidence
    const evidence = await collectEvidence(frameworkId, clientId, startDate, endDate);

  // Generate report
  const report = {
    framework: frameworkId,
    frameworkName: framework.name,
    reportGenerated: new Date().toISOString(),
    period: { start: startDate, end: endDate },
    clientId,
    clientName: clientId ? (await getClientName(clientId)) : null,
    totalEvidence: evidence.length,
    compliantEvidence: evidence.filter(e => e.compliant).length,
    nonCompliantEvidence: evidence.filter(e => !e.compliant).length,
    evidence,
    summary: computeSummary(evidence),
    recommendations: generateRecommendations(frameworkId, evidence),
  };

  // Write report
  await writeJsonFile(outputFile, report);

  info(`Report generated: ${outputFile}`);
  info(`  Evidence collected: ${evidence.length}`);
  info(`  Compliant: ${report.compliantEvidence}`);
  info(`  Non-compliant: ${report.nonCompliantEvidence}`);

  return report;
}

/**
 * Collect evidence for a framework.
 */
async function collectEvidence(frameworkId, clientId, startDate, endDate) {
  const evidence = [];

  // Collect from audit logs
  const auditFiles = await listAuditFiles(clientId, startDate, endDate);
  try {
    for (const file of auditFiles) {
      try {
        const content = await readJsonFile(file);
        if (content && content.events) {
          for (const event of content.events) {
            if (isRelevantToFramework(frameworkId, event)) {
              evidence.push({
                id: createHash("sha256").update(`${event.timestamp}-${event.type}-${event.source}`).digest("hex").slice(0, 12),
                type: event.type,
                category: categorizeEvent(frameworkId, event),
                description: event.description,
                source: event.source || "system",
                timestamp: event.timestamp,
                clientId: clientId || "system",
                compliant: evaluateCompliance(frameworkId, event),
                evidence: content,
              });
            }
          }
        }
      } catch {}
    }
  } catch {}

  // Collect from proxy logs
  const proxyEvidence = collectProxyEvidence(frameworkId, clientId, startDate, endDate);
  evidence.push(...proxyEvidence);

  return evidence;
}

/**
 * List audit files in date range.
 */
async function listAuditFiles(clientId, startDate, endDate) {
  const files = [];
  try {
    const allFiles = await readdir(AUDIT_DIR);
    for (const file of allFiles) {
      if (!file.endsWith(".json")) continue;
      const filePath = join(AUDIT_DIR, file);
      try {
        const content = await readJsonFile(filePath);
        if (content && content.events) {
          // Check if file falls in date range
          const fileDate = content.timestamp || file.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
          if (fileDate && fileDate >= startDate && fileDate <= endDate) {
            if (!clientId || content.clientId === clientId) {
              files.push(filePath);
            }
          }
        }
      } catch {}
    }
  } catch {}
  return files;
}

/**
 * Check if event is relevant to framework.
 */
function isRelevantToFramework(frameworkId, event) {
  const relevantTypes = {
    "soc2": ["auth", "access", "data_export", "config_change", "security_event", "admin_action"],
    "iso27001": ["auth", "access", "data_export", "config_change", "security_event", "admin_action"],
    "gdpr": ["data_export", "data_access", "data_deletion", "consent_change", "privacy_event"],
    "hipaa": ["phi_access", "phi_export", "security_event", "admin_action", "auth"],
    "pci-dss": ["card_data_access", "card_data_export", "security_event", "admin_action", "auth"],
  };
  const types = relevantTypes[frameworkId] || [];
  return types.includes(event.type);
}

/**
 * Categorize event for framework.
 */
function categorizeEvent(frameworkId, event) {
  const mapping = {
    "soc2": {
      "auth": "CC6.1",
      "access": "CC6.6",
      "data_export": "CC7.1",
      "config_change": "CC7.2",
      "security_event": "CC7.3",
      "admin_action": "CC6.1",
    },
    "iso27001": {
      "auth": "A.5.1",
      "access": "A.6.1",
      "data_export": "A.8.1",
      "config_change": "A.5.2",
      "security_event": "A.5.23",
      "admin_action": "A.5.1",
    },
    "gdpr": {
      "data_export": "Article 15",
      "data_access": "Article 12",
      "data_deletion": "Article 17",
      "consent_change": "Article 6",
      "privacy_event": "Article 33",
    },
    "hipaa": {
      "phi_access": "45 CFR §164.312",
      "phi_export": "45 CFR §164.312",
      "security_event": "45 CFR §164.308",
      "admin_action": "45 CFR §164.308",
      "auth": "45 CFR §164.312",
    },
    "pci-dss": {
      "card_data_access": "Requirement 7",
      "card_data_export": "Requirement 4",
      "security_event": "Requirement 6",
      "admin_action": "Requirement 7",
      "auth": "Requirement 2",
    },
  };
  return mapping[frameworkId]?.[event.type] || "general";
}

/**
 * Evaluate compliance for an event.
 */
function evaluateCompliance(frameworkId, event) {
  // Simple compliance evaluation - in production this would be more complex
  const highRiskEvents = ["credential_theft", "data_exfiltration", "unauthorized_access", "privilege_escalation"];
  if (highRiskEvents.includes(event.type)) return false;
  if (event.severity === "critical" || event.severity === "high") return false;
  return true;
}

/**
 * Collect proxy-specific evidence.
 */
async function collectProxyEvidence(frameworkId, clientId, startDate, endDate) {
  const evidence = [];
  try {
    const proxyLogs = await readJsonFile(join(AUDIT_DIR, "proxy-logs.json")) || [];
    for (const event of proxyLogs) {
      if (event.timestamp >= startDate && event.timestamp <= endDate) {
        if (!clientId || event.clientId === clientId) {
          if (isRelevantToFramework(frameworkId, event)) {
            evidence.push({
              id: createHash("sha256").update(`${event.timestamp}-${event.type}-proxy`).digest("hex").slice(0, 12),
              type: event.type,
              category: categorizeEvent(frameworkId, event),
              description: event.description,
              source: "m365-copilot-proxy",
              timestamp: event.timestamp,
              clientId: clientId || "system",
              compliant: evaluateCompliance(frameworkId, event),
              evidence: event,
            });
          }
        }
      }
    }
  } catch {}
  return evidence;
}

/**
 * Compute summary statistics.
 */
function computeSummary(evidence) {
  const total = evidence.length;
  const compliant = evidence.filter(e => e.compliant).length;
  const nonCompliant = total - compliant;
  const complianceRate = total > 0 ? (compliant / total) * 100 : 100;

  const byCategory = {};
  for (const e of evidence) {
    if (!byCategory[e.category]) byCategory[e.category] = { total: 0, compliant: 0, nonCompliant: 0 };
    byCategory[e.category].total++;
    if (e.compliant) byCategory[e.category].compliant++;
    else byCategory[e.category].nonCompliant++;
  }

  return {
    total,
    compliant,
    nonCompliant,
    complianceRate: Math.round(complianceRate * 100) / 100,
    byCategory,
  };
}

/**
 * Generate recommendations.
 */
function generateRecommendations(frameworkId, evidence) {
  const recommendations = [];
  const nonCompliant = evidence.filter(e => !e.compliant);

  if (nonCompliant.length > 0) {
    recommendations.push({
      priority: "high",
      action: "Review and remediate non-compliant events",
      details: `${nonCompliant.length} non-compliant events detected. Review and remediate immediately.`,
    });
  }

  const byCategory = {};
  for (const e of nonCompliant) {
    if (!byCategory[e.category]) byCategory[e.category] = 0;
    byCategory[e.category]++;
  }

  for (const [category, count] of Object.entries(byCategory)) {
    recommendations.push({
      priority: "medium",
      action: `Address ${category} compliance issues`,
      details: `${count} non-compliant events in ${category} category. Review policies and procedures.`,
    });
  }

  return recommendations;
}

/**
 * Get client name.
 */
async function getClientName(clientId) {
  try {
    const client = await readJsonFile(join(CLIENTS_DIR, `${clientId}.json`));
    return client?.name || clientId;
  } catch {
    return clientId;
  }
}

// Main
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case "generate": {
      const framework = args[1];
      const argsRest = args.slice(2);
      const options = {};
      for (let i = 0; i < argsRest.length; i++) {
        if (argsRest[i] === "--client" && argsRest[i + 1]) {
          options.clientId = argsRest[i + 1];
          i++;
        } else if (argsRest[i] === "--period" && argsRest[i + 1]) {
          const [start, end] = argsRest[i + 1].split(":");
          options.startDate = start;
          options.endDate = end;
          i++;
        } else if (argsRest[i] === "--output" && argsRest[i + 1]) {
          options.output = argsRest[i + 1];
          i++;
        }
      }
      await generateReport(framework, options);
      break;
    }
    case "list-frameworks": {
      console.log("\nAvailable Compliance Frameworks:");
      console.log("================================");
      for (const [id, fw] of Object.entries(FRAMEWORKS)) {
        console.log(`  ${id}: ${fw.name}`);
      }
      break;
    }
    case "status": {
      const framework = args[1];
      const clientId = args.find((a) => a.startsWith("--client="))?.split("=")[1];
      const frameworkInfo = FRAMEWORKS[framework];
      if (!frameworkInfo) {
        error(`Unknown framework: ${framework}`);
        process.exit(1);
      }
      info(`Framework: ${frameworkInfo.name} (${frameworkId})`);
      info(`Categories: ${frameworkInfo.categories.join(", ")}`);
      info(`Controls: ${frameworkInfo.controls.length}`);
      break;
    }
    default:
      console.log(`
Usage: node scripts/soc-compliance-reporter.js <command> [args]

Commands:
  generate <framework> [--client <client-id>] [--period <start:end>] [--output <file>]
    Generate compliance report for a framework
  list-frameworks
    List available compliance frameworks
  status <framework> [--client <client-id>]
    Show framework status

Frameworks: ${Object.keys(FRAMEWORKS).join(", ")}

Examples:
  node scripts/soc-compliance-reporter.js generate soc2 --client soc-001 --period 2026-12-01:2026-12-31
  node scripts/soc-compliance-reporter.js generate iso27001 --output reports/iso27001-2026.json
  node scripts/soc-compliance-reporter.js list-frameworks
  node scripts/soc-compliance-reporter.js status soc2
      `);
      process.exit(1);
  }
}

main().catch((err) => {
  error(`Fatal error: ${err.message}`);
  process.exit(1);
});
# Changelog Guide

This document explains how the m365-copilot-proxy changelog system works, how to add
changelog entries, and how to generate releases.

## Overview

The changelog system uses a **per-entry file** approach. Each change is recorded as a
small JSON file in `.changelog/entries/`. The `CHANGELOG.md` file is generated from
these entries using `scripts/changelog.mjs`.

## Directory Structure

```
.changelog/
├── entries/          # Individual change entries (one JSON file per change)
└── templates/        # Templates for common change types

CHANGELOG.md          # Generated changelog (built from entries)
scripts/changelog.mjs # Changelog management CLI
```

## Change Entry Format

Each changelog entry is a JSON file with the following fields:

```json
{
  "id": "feat-abc12345",
  "type": "feat",
  "scope": "proxy",
  "description": "Add timeout handling to WebSocket connections",
  "date": "2026-12-28",
  "breaking": false,
  "security": false,
  "references": [],
  "author": "osiris"
}
```

### Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | Yes | Unique identifier (auto-generated) |
| `type` | string | Yes | Change type (see below) |
| `scope` | string | No | Area of code affected (e.g., `proxy`, `cli`, `docs`) |
| `description` | string | Yes | Human-readable description |
| `date` | string | Yes | Date in YYYY-MM-DD format |
| `breaking` | boolean | No | Whether this is a breaking change |
| `security` | boolean | No | Whether this is a security fix |
| `references` | string[] | No | Related issue/PR references |
| `author` | string | No | Author name |

### Change Types

| Type | Label | When to use |
|------|-------|-------------|
| `feat` | Added | New feature |
| `fix` | Fixed | Bug fix |
| `docs` | Documentation | Documentation changes |
| `style` | Styling | Code style changes (formatting, etc.) |
| `refactor` | Refactoring | Code refactoring without behavior change |
| `perf` | Performance | Performance improvements |
| `test` | Testing | Adding or fixing tests |
| `build` | Build | Build system changes |
| `ci` | CI/CD | CI/CD configuration changes |
| `chore` | Maintenance | Routine maintenance tasks |
| `security` | Security | Security fixes (always listed first) |

## Usage

### Add a Change

```bash
# Basic feature addition
node scripts/changelog.mjs add feat proxy "Add timeout handling to WebSocket connections"

# Security fix
node scripts/changelog.mjs add security proxy "Fix XSS vulnerability in message parsing" --security

# Breaking change
node scripts/changelog.mjs fix cli "Remove deprecated --legacy flag" --breaking

# With references
node scripts/changelog.mjs feat cli "Add --verbose flag" --breaking --security
```

### Generate CHANGELOG.md

```bash
# Generate CHANGELOG.md from all entries
node scripts/changelog.mjs generate

# Generate to a custom file
node scripts/changelog.mjs generate my-changelog.md
```

### Validate

```bash
# Validate all changelog entries
node scripts/changelog.mjs validate
```

### Release

```bash
# Prepare a release (does not actually create git tag)
node scripts/changelog.mjs release 1.2.0

# Then manually:
git tag v1.2.0
git push origin v1.2.0
```

## Workflow

1. **Make a code change**
2. **Add a changelog entry**: `node scripts/changelog.mjs add <type> <scope> "<description>"`
3. **Before release**: Run `node scripts/changelog.mjs validate` to check all entries
4. **Generate**: `node scripts/changelog.mjs generate` to regenerate CHANGELOG.md
5. **Release**: `node scripts/changelog.mjs release <version>`, then `git tag v<version>`

## Example Workflow

```bash
# 1. Make your code change
# 2. Add changelog entry
node scripts/changelog.mjs add feat proxy "Add WebSocket reconnect with exponential backoff"

# 3. Validate
node scripts/changelog.mjs validate

# 4. Generate CHANGELOG.md
node scripts/changelog.mjs generate

# 5. Commit and push
git add .changelog/ CHANGELOG.md
git commit -m "feat: add WebSocket reconnect with exponential backoff"
git push

# 6. Release (when ready)
node scripts/changelog.mjs release 1.2.0
git tag v1.2.0
git push origin v1.2.0
```

## Integration with Other Tools

The changelog system integrates with:

- **Git commits**: Commit messages should follow conventional commits format
  (`feat:`, `fix:`, `docs:`, etc.) which maps directly to changelog types
- **GitHub Releases**: Tags created with `v<version>` automatically create GitHub releases
- **CI/CD**: The changelog can be generated in CI pipelines using `node scripts/changelog.mjs generate`

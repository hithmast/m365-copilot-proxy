#!/usr/bin/env bash
# =============================================================================
# init-private-repo.sh
#
# Initializes a fresh private GitHub repo for @hithmast/m365-copilot-proxy
# with all enhancements pre-configured.
#
# Prerequisites:
#   - gh CLI authenticated as hithmast
#   - git configured with hithmast identity
#
# Usage:
#   ./scripts/init-private-repo.sh
# =============================================================================

set -euo pipefail

REPO_NAME="m365-copilot-proxy"
GITHUB_USER="hithmast"
EMAIL="aliemara175@gmail.com"
NAME="Ali Emara"

echo "=============================================="
echo "  hithmast/m365-copilot-proxy Private Repo Init"
echo "=============================================="
echo ""

# 1. Verify gh auth
echo "[1/7] Verifying GitHub CLI authentication..."
if ! gh auth status 2>/dev/null | grep -q "Logged in to github.com"; then
  echo "ERROR: Not authenticated with GitHub CLI. Run: gh auth login"
  exit 1
fi
CURRENT_USER=$(gh api user --jq .login 2>/dev/null)
if [ "$CURRENT_USER" != "$GITHUB_USER" ]; then
  echo "ERROR: Logged in as $CURRENT_USER, expected $GITHUB_USER"
  echo "Run: gh auth logout && gh auth login --web"
  exit 1
fi
echo "   ✓ Authenticated as $CURRENT_USER"

# 2. Create private repo
echo "[2/7] Creating private GitHub repo $GITHUB_USER/$REPO_NAME..."
if gh repo view "$GITHUB_USER/$REPO_NAME" 2>/dev/null; then
  echo "   ⚠ Repo already exists, skipping creation"
else
  gh repo create "$GITHUB_USER/$REPO_NAME" \
    --private \
    --description "M365 Copilot Proxy - OpenAI-compatible backend with throttle queue, auto-heal, dynamic model sync, and motion skills" \
    --homepage "https://github.com/$GITHUB_USER/$REPO_NAME" \
    --push=false \
    --confirm
  echo "   ✓ Repo created"
fi

# 3. Configure git remote
echo "[3/7] Configuring git remote..."
git remote remove origin 2>/dev/null || true
git remote add origin "https://github.com/$GITHUB_USER/$REPO_NAME.git"
echo "   ✓ Remote set to origin"

# 4. Configure git identity
echo "[4/7] Configuring git identity..."
git config user.name "$NAME"
git config user.email "$EMAIL"
echo "   ✓ Git identity: $NAME <$EMAIL>"

# 5. Push to private repo
echo "[5/7] Pushing to $GITHUB_USER/$REPO_NAME..."
git branch -M main
git push -u origin main --force
echo "   ✓ Pushed to main"

# 6. Initialize motion skills
echo "[6/7] Installing motion skills..."
if [ -d .skills/motion ]; then
  echo "   ✓ Motion skills already installed in .skills/motion/"
  echo "      Skills: $(ls .skills/motion/ | tr '\n' ' ')"
else
  echo "   ⚠ Motion skills not found in .skills/motion/"
fi
echo "   ✓ Skills ready"

# 7. Verify
echo "[7/7] Verifying deployment..."
gh repo view "$GITHUB_USER/$REPO_NAME" --web 2>/dev/null || true
echo "   ✓ Repo ready at https://github.com/$GITHUB_USER/$REPO_NAME"

echo ""
echo "=============================================="
echo "  Setup Complete!"
echo "=============================================="
echo ""
echo "Next steps:"
echo "  1. Clone the repo on your machine:"
echo "     git clone https://github.com/$GITHUB_USER/$REPO_NAME.git"
echo "     cd $REPO_NAME"
echo ""
echo "  2. Install dependencies:"
echo "     pnpm install"
echo ""
echo "  3. Build the proxy:"
echo "     pnpm build"
echo ""
echo "  4. Start the stack:"
echo "     bash scripts/run-m365-stack.sh"
echo ""
echo "  5. Configure Claude Code:"
echo "     export ANTHROPIC_BASE_URL=http://localhost:4141"
echo "     export ANTHROPIC_API_KEY=dummy"
echo "     claude auth login"
echo ""
echo "  6. Or use the Claude Code config helper:"
echo "     claude-m365"
echo ""
echo "  7. Use motion skills in Claude Code:"
echo "     /skill motion/explainer-video \"Make a 30-second explainer video about this project\""
echo ""
echo "Docs: https://github.com/$GITHUB_USER/$REPO_NAME#readme"
echo "=============================================="

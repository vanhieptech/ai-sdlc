#!/usr/bin/env bash
# scripts/verify-new-machine.sh — One-command E2E verification for a freshly installed machine
# Verifies prerequisites, MCP hygiene, daemon, Suites 1-6, Sample Gate, and isolated CLI E2E flow.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HUB_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CLI_JS="${HUB_DIR}/tools/sdd-brain/cli.mjs"
WORKSPACE_DIR="${SDD_WORKSPACE_ROOT:-$(dirname "${HUB_DIR}")}"
SKIP_DAEMON_CHECK=false
LAUNCHD_LABEL="com.vanhieptech.sdd-brain.daemon"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --workspace)
      [[ $# -ge 2 ]] || { echo "[ERROR] --workspace requires a directory argument" >&2; exit 1; }
      WORKSPACE_DIR="$(cd "$2" && pwd)"
      shift 2
      ;;
    --skip-daemon-check)
      SKIP_DAEMON_CHECK=true
      shift
      ;;
    -h|--help)
      cat <<'EOF'
Usage: ./scripts/verify-new-machine.sh [OPTIONS]

Options:
  --workspace <dir>       Parent workspace directory (default: SDD_WORKSPACE_ROOT or parent of ai-sdlc)
  --skip-daemon-check     Do not warn/check background daemon service status
  -h, --help              Show this help message
EOF
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

export PATH="${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH}"

PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0
SUMMARY_LINES=()

record_pass() { PASS_COUNT=$((PASS_COUNT + 1)); SUMMARY_LINES+=("[PASS] $1"); }
record_warn() { WARN_COUNT=$((WARN_COUNT + 1)); SUMMARY_LINES+=("[WARN] $1"); }
record_fail() { FAIL_COUNT=$((FAIL_COUNT + 1)); SUMMARY_LINES+=("[FAIL] $1"); }

echo "============================================================"
echo " ai-sdlc New-Machine E2E Verification"
echo " Hub:       ${HUB_DIR}"
echo " Workspace: ${WORKSPACE_DIR}"
echo "============================================================"

# 1. Core Prerequisites
echo ""
echo "--- [1/5] Checking Environment, Gitignore, MCP & Daemon ---"
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -e "process.stdout.write(String(process.versions.node.split('.')[0]))")"
  if [[ "${NODE_MAJOR}" -ge 20 ]]; then
    record_pass "Node.js v$(node -v | tr -d 'v') (>= 20)"
  else
    record_fail "Node.js v$(node -v | tr -d 'v') is older than 20"
  fi
else
  record_fail "Node.js not found on PATH"
fi

if command -v git >/dev/null 2>&1; then
  record_pass "git available ($(command -v git))"
else
  record_fail "git not found on PATH"
fi

if command -v codegraph >/dev/null 2>&1; then
  record_pass "Optional codegraph CLI found ($(command -v codegraph))"
else
  record_warn "Optional codegraph CLI not found (install: npm i -g @colbymchenry/codegraph)"
fi

if command -v graphify >/dev/null 2>&1; then
  record_pass "Optional graphify CLI found ($(command -v graphify))"
else
  record_warn "Optional graphify CLI not found (install: uv tool install graphifyy)"
fi

GITIGNORE_GLOBAL="$(git config --global core.excludesfile 2>/dev/null || true)"
GITIGNORE_GLOBAL="${GITIGNORE_GLOBAL/#\~/${HOME}}"
if [[ -n "${GITIGNORE_GLOBAL}" && -f "${GITIGNORE_GLOBAL}" ]]; then
  if node -e "const fs=require('node:fs'); const t=fs.readFileSync(process.argv[1],'utf8'); process.exit(t.includes('.codegraph/') && t.includes('.detached/') ? 0 : 1);" "${GITIGNORE_GLOBAL}"; then
    record_pass "Global gitignore configured (${GITIGNORE_GLOBAL})"
  else
    record_fail "Global gitignore missing .codegraph/ or .detached/ (${GITIGNORE_GLOBAL})"
  fi
else
  record_fail "git config --global core.excludesfile not set or file missing"
fi

MCP_CONFIG="${HOME}/.kiro/settings/mcp.json"
if [[ -f "${MCP_CONFIG}" ]]; then
  if MCP_OUT="$(node - "${MCP_CONFIG}" <<'EOF'
const fs = require('node:fs');
const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const names = Object.keys(data.mcpServers || {});
const hasCg = names.some(s => /codegraph/i.test(s));
const hasSdd = names.some(s => /sdd-brain/i.test(s));
const collisions = names.filter(s => /(graphify|gitnexus|serena|ast-grep)/i.test(s));
if (!hasCg || !hasSdd || collisions.length > 0) {
  console.error(`servers=[${names.join(', ')}] collisions=[${collisions.join(', ')}]`);
  process.exit(1);
}
console.log(names.join(', '));
EOF
  )"; then
    record_pass "Kiro MCP dual-server clean (${MCP_OUT})"
  else
    record_fail "Kiro MCP config invalid or has collisions: ${MCP_OUT}"
  fi
else
  record_warn "Kiro MCP config not found yet (${MCP_CONFIG}); run ./install.sh first"
fi

if [[ "${SKIP_DAEMON_CHECK}" == "false" ]]; then
  OS_NAME="$(uname -s)"
  if [[ "${OS_NAME}" == "Darwin" ]]; then
    if launchctl print "gui/$(id -u)/${LAUNCHD_LABEL}" >/dev/null 2>&1; then
      record_pass "macOS launchd daemon running (${LAUNCHD_LABEL})"
    else
      record_warn "macOS launchd daemon not loaded (${LAUNCHD_LABEL})"
    fi
  elif [[ "${OS_NAME}" == "Linux" ]]; then
    if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet sdd-brain.service 2>/dev/null; then
      record_pass "Linux systemd user daemon active (sdd-brain.service)"
    else
      record_warn "Linux systemd user daemon not active (sdd-brain.service)"
    fi
  fi
fi

# 2. Full automated test suite (Suites 1-6 + RepoMgr + MCP JSON-RPC)
echo ""
echo "--- [2/5] Running cli.mjs test (Suites 1-6 + RepoMgr + MCP) ---"
if SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" node "${CLI_JS}" test; then
  record_pass "cli.mjs test passed (0 failures)"
else
  record_fail "cli.mjs test failed"
fi

# 3. Sample Pre-Code Readiness Gate
echo ""
echo "--- [3/5] Running Sample Pre-Code Readiness Gate ---"
if SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" node "${CLI_JS}" gate SAMPLE-001-fx-quote-lock; then
  record_pass "cli.mjs gate SAMPLE-001-fx-quote-lock passed"
else
  record_fail "cli.mjs gate SAMPLE-001-fx-quote-lock failed"
fi

# 4. Isolated End-to-End CLI Smoke Flow (add-repo -> compile -> partition -> verify-diff -> remove-repo -> warm-restore)
echo ""
echo "--- [4/5] Running Isolated CLI E2E Smoke Flow (mktemp -d) ---"
TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "${TMP_ROOT}"' EXIT

BARE_REPO="${TMP_ROOT}/origin/demo-fx-service.git"
SEED_REPO="${TMP_ROOT}/seed-fx"
TMP_WS="${TMP_ROOT}/workspace"
TMP_HUB="${TMP_WS}/ai-sdlc"

mkdir -p "${BARE_REPO}" "${SEED_REPO}/src/main/java" "${TMP_WS}"
cp -R "${HUB_DIR}" "${TMP_HUB}"
rm -rf "${TMP_HUB}/.kiro/memory" "${TMP_HUB}/sdd/domains/_generated" "${TMP_HUB}/sdd/domains/_archived"

git init --bare -b main "${BARE_REPO}" >/dev/null
git -C "${SEED_REPO}" init -b main >/dev/null
git -C "${SEED_REPO}" config user.name "Verify"
git -C "${SEED_REPO}" config user.email "verify@local"
cat > "${SEED_REPO}/src/main/java/FxQuoteService.java" <<'EOF'
@Service
public class FxQuoteService {
  public void lockQuote() {}
}
EOF
git -C "${SEED_REPO}" add -A
git -C "${SEED_REPO}" commit -m "seed fx service" >/dev/null
git -C "${SEED_REPO}" remote add origin "${BARE_REPO}"
git -C "${SEED_REPO}" push origin HEAD:main >/dev/null

TMP_CLI="${TMP_HUB}/tools/sdd-brain/cli.mjs"

if SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" add-repo "${BARE_REPO}" --workspace demo-domain --skip-tools; then
  record_pass "E2E: add-repo cloned demo-fx-service & created demo-domain.code-workspace"
else
  record_fail "E2E: add-repo clone failed"
fi

if SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" compile; then
  record_pass "E2E: compile generated Blueprint/DNA/shared-primitives"
else
  record_fail "E2E: compile failed"
fi

if PARTITION_OUT="$(SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" partition SAMPLE-001)" && node -e "const d=JSON.parse(process.argv[1]); process.exit(d.matchedBusinessDomains && d.matchedBusinessDomains.length > 0 ? 0 : 1);" "${PARTITION_OUT}"; then
  record_pass "E2E: partition SAMPLE-001 matched fx-payments domain"
else
  record_fail "E2E: partition SAMPLE-001 failed"
fi

# Deliberate banking violation -> verify-diff must exit non-zero
cat > "${TMP_WS}/demo-fx-service/src/main/java/FxQuoteService.java" <<'EOF'
@Service
public class FxQuoteService {
  double amount = 1.0;
  public void lockQuote() {}
}
EOF
if VDIFF_OUT="$(SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" verify-diff SAMPLE-001 2>&1)"; then
  record_fail "E2E: verify-diff failed to block floating-point monetary field"
else
  if node -e "process.exit(process.argv[1].includes('BANKING_INVARIANT') ? 0 : 1);" "${VDIFF_OUT}"; then
    record_pass "E2E: verify-diff blocked double amount (BANKING_INVARIANT)"
  else
    record_fail "E2E: verify-diff exited non-zero but missed BANKING_INVARIANT"
  fi
fi

# Dirty working tree -> remove-repo must block
if SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" remove-repo demo-fx-service --skip-tools >/dev/null 2>&1; then
  record_fail "E2E: remove-repo did not block dirty working tree"
else
  record_pass "E2E: remove-repo blocked uncommitted changes"
fi

# Clean working tree -> detach to .detached/
git -C "${TMP_WS}/demo-fx-service" checkout -- src/main/java/FxQuoteService.java >/dev/null
if SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" remove-repo demo-fx-service --skip-tools && [[ -d "${TMP_WS}/.detached/demo-fx-service" ]]; then
  record_pass "E2E: remove-repo detached cleanly to .detached/"
else
  record_fail "E2E: remove-repo detach failed"
fi

# Warm restore by repo name (0s clone)
if RESTORE_OUT="$(SDD_WORKSPACE_ROOT="${TMP_WS}" node "${TMP_CLI}" add-repo demo-fx-service --workspace demo-domain --skip-tools)" && node -e "process.exit(process.argv[1].includes('Warm-restored') ? 0 : 1);" "${RESTORE_OUT}"; then
  record_pass "E2E: add-repo warm-restored demo-fx-service from .detached/"
else
  record_fail "E2E: add-repo warm-restore failed"
fi

# 5. Summary
echo ""
echo "============================================================"
echo " VERIFICATION SUMMARY"
echo "============================================================"
for line in "${SUMMARY_LINES[@]}"; do
  echo " ${line}"
done
echo "------------------------------------------------------------"
echo " PASS: ${PASS_COUNT} | WARN: ${WARN_COUNT} | FAIL: ${FAIL_COUNT}"
echo "============================================================"

[[ "${FAIL_COUNT}" -eq 0 ]] || exit 1

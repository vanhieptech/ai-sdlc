#!/usr/bin/env bash
# install.sh — One-command portable installer for ai-sdlc (sdd-brain v5+)
# Supports macOS (launchd) & Linux (systemd --user)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_JS="${SCRIPT_DIR}/tools/sdd-brain/cli.mjs"
LAUNCHD_LABEL="com.vanhieptech.sdd-brain.daemon"
PLIST_PATH="${HOME}/Library/LaunchAgents/${LAUNCHD_LABEL}.plist"
SYSTEMD_DIR="${HOME}/.config/systemd/user"
SYSTEMD_SERVICE="${SYSTEMD_DIR}/sdd-brain.service"
MCP_CONFIG="${HOME}/.kiro/settings/mcp.json"
GITIGNORE_GLOBAL="${HOME}/.gitignore_global"

WORKSPACE_DIR="$(dirname "${SCRIPT_DIR}")"
SKIP_OPTIONAL=false
NO_DAEMON=false
DO_UNINSTALL=false
VERIFY_ONLY=false

usage() {
  cat <<'EOF'
Usage: ./install.sh [OPTIONS]

Options:
  --workspace <dir>       Parent directory containing sibling git repos (default: parent of ai-sdlc)
  --skip-optional-tools   Skip optional codegraph / graphifyy CLI checks & installs
  --no-daemon             Do not register or start the background daemon (launchd / systemd)
  --verify-only           Run tests and sample gate without modifying system config
  --uninstall             Unload/remove daemon and strip sdd-brain from Kiro mcp.json
  -h, --help              Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --workspace)
      [[ $# -ge 2 ]] || { echo "[ERROR] --workspace requires a directory argument" >&2; exit 1; }
      WORKSPACE_DIR="$(cd "$2" && pwd)"
      shift 2
      ;;
    --skip-optional-tools)
      SKIP_OPTIONAL=true
      shift
      ;;
    --no-daemon)
      NO_DAEMON=true
      shift
      ;;
    --uninstall)
      DO_UNINSTALL=true
      shift
      ;;
    --verify-only)
      VERIFY_ONLY=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || { echo "[ERROR] Required command not found: $1" >&2; exit 1; }
}

check_node_version() {
  require_cmd node
  local major
  major="$(node -e "process.stdout.write(String(process.versions.node.split('.')[0]))")"
  if [[ "${major}" -lt 20 ]]; then
    echo "[ERROR] Node.js >= 20 is required (found v$(node -v))." >&2
    exit 1
  fi
}

uninstall_all() {
  echo "[ai-sdlc] Uninstalling sdd-brain daemon and Kiro MCP entry..."
  OS_NAME="$(uname -s)"
  if [[ "${OS_NAME}" == "Darwin" ]]; then
    if [[ -f "${PLIST_PATH}" ]]; then
      launchctl bootout "gui/$(id -u)/${LAUNCHD_LABEL}" >/dev/null 2>&1 || launchctl unload "${PLIST_PATH}" >/dev/null 2>&1 || true
      rm -f "${PLIST_PATH}"
      echo "[ai-sdlc] Removed launchd agent: ${PLIST_PATH}"
    fi
  elif [[ "${OS_NAME}" == "Linux" ]]; then
    if [[ -f "${SYSTEMD_SERVICE}" ]]; then
      if command -v systemctl >/dev/null 2>&1; then
        systemctl --user disable --now sdd-brain.service >/dev/null 2>&1 || true
      fi
      rm -f "${SYSTEMD_SERVICE}"
      echo "[ai-sdlc] Removed systemd user service: ${SYSTEMD_SERVICE}"
    fi
  fi

  if [[ -f "${MCP_CONFIG}" ]] && command -v node >/dev/null 2>&1; then
    node - "${MCP_CONFIG}" <<'EOF'
const fs = require('node:fs');
const cfgPath = process.argv[2];
const raw = fs.readFileSync(cfgPath, 'utf8');
const data = JSON.parse(raw);
if (data.mcpServers && Object.prototype.hasOwnProperty.call(data.mcpServers, 'sdd-brain')) {
  delete data.mcpServers['sdd-brain'];
  fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n');
  console.log('[ai-sdlc] Removed sdd-brain from ' + cfgPath + ' (other MCP servers preserved)');
} else {
  console.log('[ai-sdlc] No sdd-brain entry found in ' + cfgPath);
}
EOF
  fi
  echo "[ai-sdlc] Uninstall complete."
}

if [[ "${DO_UNINSTALL}" == "true" ]]; then
  uninstall_all
  exit 0
fi

check_node_version
require_cmd git

INSTALL_DIR="${SCRIPT_DIR}"
LOCAL_BIN="${HOME}/.local/bin"
LOCAL_AST_GREP_PREFIX="${HOME}/.local/lib/ast-grep"
mkdir -p "${LOCAL_BIN}"
export PATH="${LOCAL_BIN}:${PATH}"

ast_grep_bin() {
  if command -v ast-grep >/dev/null 2>&1; then
    command -v ast-grep
    return 0
  fi
  if [[ -x "${LOCAL_BIN}/ast-grep" ]]; then
    echo "${LOCAL_BIN}/ast-grep"
    return 0
  fi
  return 1
}

ast_grep_works() {
  local bin="$1"
  [[ -n "${bin}" ]] && "${bin}" --version >/dev/null 2>&1
}

ensure_local_bin_notice() {
  local rc=""
  if [[ -n "${ZSH_VERSION:-}" ]] || [[ "${SHELL:-}" == *"zsh"* ]]; then
    rc="${HOME}/.zshrc"
  elif [[ -n "${BASH_VERSION:-}" ]] || [[ "${SHELL:-}" == *"bash"* ]]; then
    rc="${HOME}/.bashrc"
  fi
  if [[ -n "${rc}" ]]; then
    local rc_text=""
    [[ -f "${rc}" ]] && rc_text="$(<"${rc}")"
    if [[ "${rc_text}" != *'.local/bin'* ]]; then
      echo "[ai-sdlc] NOTE: add ${LOCAL_BIN} to PATH in ${rc} (export PATH=\"\$HOME/.local/bin:\$PATH\")"
    fi
  fi
}

detect_ast_grep_target() {
  local os arch
  os="$(uname -s)"
  arch="$(uname -m)"
  case "${os}:${arch}" in
    Darwin:arm64) echo "aarch64-apple-darwin" ;;
    Darwin:x86_64) echo "x86_64-apple-darwin" ;;
    Linux:x86_64) echo "x86_64-unknown-linux-gnu" ;;
    Linux:aarch64|Linux:arm64) echo "aarch64-unknown-linux-gnu" ;;
    *) return 1 ;;
  esac
}

extract_zip() {
  local zip_path="$1"
  local dest="$2"
  if command -v unzip >/dev/null 2>&1; then
    unzip -qo "${zip_path}" -d "${dest}"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -m zipfile -e "${zip_path}" "${dest}"
  else
    return 1
  fi
}

install_ast_grep_from_npm() {
  command -v npm >/dev/null 2>&1 || return 1
  mkdir -p "${LOCAL_AST_GREP_PREFIX}" "${LOCAL_BIN}"
  echo "[ai-sdlc] Installing @ast-grep/cli into user prefix ${LOCAL_AST_GREP_PREFIX} (no sudo)..."
  if ! npm install --no-audit --no-fund --prefix "${LOCAL_AST_GREP_PREFIX}" @ast-grep/cli; then
    return 1
  fi
  local npm_bin="${LOCAL_AST_GREP_PREFIX}/node_modules/.bin/ast-grep"
  [[ -e "${npm_bin}" ]] || return 1
  ln -sfn "${npm_bin}" "${LOCAL_BIN}/ast-grep"
  ast_grep_works "${LOCAL_BIN}/ast-grep"
}

install_ast_grep_from_github() {
  local target tmp zip_path url asset_json
  target="$(detect_ast_grep_target)" || return 1
  command -v curl >/dev/null 2>&1 || return 1
  tmp="$(mktemp -d)"
  zip_path="${tmp}/ast-grep.zip"
  url="https://github.com/ast-grep/ast-grep/releases/latest/download/app-${target}.zip"
  echo "[ai-sdlc] Downloading prebuilt ast-grep (${target}) from GitHub Releases..."
  if ! curl -fsSL "${url}" -o "${zip_path}"; then
    asset_json="$(curl -fsSL "https://api.github.com/repos/ast-grep/ast-grep/releases/latest" || true)"
    url="$(printf '%s' "${asset_json}" | tr ',' '\n' | sed -n 's/.*"browser_download_url":[[:space:]]*"\([^"]*app-'"${target}"'\.zip\)".*/\1/p' | head -n 1)"
    if [[ -z "${url}" ]] || ! curl -fsSL "${url}" -o "${zip_path}"; then
      rm -rf "${tmp}"
      return 1
    fi
  fi
  if ! extract_zip "${zip_path}" "${tmp}"; then
    rm -rf "${tmp}"
    return 1
  fi
  local found=""
  if [[ -f "${tmp}/ast-grep" ]]; then
    found="${tmp}/ast-grep"
  else
    found="$(find "${tmp}" -type f -name ast-grep | head -n 1 || true)"
  fi
  if [[ -z "${found}" ]]; then
    rm -rf "${tmp}"
    return 1
  fi
  mkdir -p "${LOCAL_BIN}"
  mv "${found}" "${LOCAL_BIN}/ast-grep"
  chmod +x "${LOCAL_BIN}/ast-grep"
  rm -rf "${tmp}"
  ast_grep_works "${LOCAL_BIN}/ast-grep"
}

install_ast_grep() {
  local existing=""
  existing="$(ast_grep_bin || true)"
  if ast_grep_works "${existing}"; then
    echo "[ai-sdlc] Found ast-grep: ${existing} ($("${existing}" --version))"
    ensure_local_bin_notice
    return 0
  fi

  if install_ast_grep_from_npm; then
    echo "[ai-sdlc] Installed ast-grep via user-space npm: ${LOCAL_BIN}/ast-grep ($("${LOCAL_BIN}/ast-grep" --version))"
    ensure_local_bin_notice
    return 0
  fi
  echo "  [WARN] npm install of @ast-grep/cli failed or npm is unavailable; trying GitHub Releases binary..."

  if install_ast_grep_from_github; then
    echo "[ai-sdlc] Installed ast-grep prebuilt binary: ${LOCAL_BIN}/ast-grep ($("${LOCAL_BIN}/ast-grep" --version))"
    ensure_local_bin_notice
    return 0
  fi

  echo "  [WARN] ast-grep could not be installed automatically (air-gapped or blocked network)."
  echo "         Place a prebuilt binary at ${LOCAL_BIN}/ast-grep and chmod +x."
  echo "         cli.mjs verify-diff will fall back to regex banking checks until ast-grep is available."
  return 0
}

verify_ast_grep() {
  local bin=""
  bin="$(ast_grep_bin || true)"
  if ! ast_grep_works "${bin}"; then
    echo "  [WARN] ast-grep not available; skip ast-grep --version / ast-grep test"
    return 0
  fi
  echo "[ai-sdlc] ast-grep: $("${bin}" --version)"
  if [[ -f "${INSTALL_DIR}/sgconfig.yml" ]]; then
    "${bin}" test -c "${INSTALL_DIR}/sgconfig.yml"
  else
    echo "  [WARN] ${INSTALL_DIR}/sgconfig.yml missing; skip ast-grep test"
  fi
}

if [[ "${VERIFY_ONLY}" == "true" ]]; then
  echo "[ai-sdlc] Running verification-only mode (workspace: ${WORKSPACE_DIR})..."
  verify_ast_grep
  SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" node "${CLI_JS}" test
  SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" node "${CLI_JS}" gate SAMPLE-001-fx-quote-lock
  exit 0
fi

NODE_BIN="$(command -v node)"
NODE_DIR="$(dirname "${NODE_BIN}")"
CODEGRAPH_BIN="$(command -v codegraph || echo "codegraph")"
ENRICHED_PATH="${NODE_DIR}:${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
OS_NAME="$(uname -s)"

echo "[ai-sdlc] Installing sdd-brain v5+"
echo "  Hub:       ${SCRIPT_DIR}"
echo "  Workspace: ${WORKSPACE_DIR}"
echo "  Node:      ${NODE_BIN} ($(node -v))"

# 0. ast-grep CLI (user-space, no Rust / no Homebrew / no sudo)
install_ast_grep

# 1. Optional tools (CodeGraph CLI & Graphify CLI strictly --code-only)
if [[ "${SKIP_OPTIONAL}" == "false" ]]; then
  if ! command -v codegraph >/dev/null 2>&1; then
    echo "[ai-sdlc] Checking CodeGraph CLI..."
    echo "  [WARN] 'codegraph' not found on PATH. Install with: npm i -g @colbymchenry/codegraph"
  else
    echo "[ai-sdlc] Found codegraph: $(command -v codegraph)"
  fi

  if ! command -v graphify >/dev/null 2>&1; then
    if command -v uv >/dev/null 2>&1; then
      echo "[ai-sdlc] Installing graphifyy via uv (strictly --code-only usage, no MCP registration)..."
      uv tool install graphifyy || echo "  [WARN] uv tool install graphifyy failed; continuing without Graphify."
    else
      echo "  [WARN] 'graphify' and 'uv' not found. Optional install: uv tool install graphifyy"
    fi
  else
    echo "[ai-sdlc] Found graphify: $(command -v graphify)"
  fi
fi

# 2. Idempotent global .gitignore & workspace .graphifyignore
touch "${GITIGNORE_GLOBAL}"
node - "${GITIGNORE_GLOBAL}" <<'EOF'
const fs = require('node:fs');
const file = process.argv[2];
const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const lines = new Set(current.split(/\r?\n/).map(l => l.trim()));
const required = [
  '.codegraph/',
  'graphify-out/',
  '.graphifyignore',
  '.detached/',
  '.kiro/',
  '*.code-workspace'
];
const missing = required.filter(r => !lines.has(r));
if (missing.length > 0) {
  const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
  const block = '\n# --- ai-sdlc / sdd-brain (Local Only) ---\n' + missing.join('\n') + '\n';
  fs.writeFileSync(file, current + prefix + block);
  console.log('[ai-sdlc] Updated ' + file + ' (+' + missing.length + ' entries)');
} else {
  console.log('[ai-sdlc] Global gitignore already up to date: ' + file);
}
EOF
git config --global core.excludesfile "${GITIGNORE_GLOBAL}"

GRAPHIFY_IGNORE="${WORKSPACE_DIR}/.graphifyignore"
if [[ ! -f "${GRAPHIFY_IGNORE}" ]]; then
  cat > "${GRAPHIFY_IGNORE}" <<'EOF'
node_modules/
target/
build/
dist/
.angular/
.git/
.codegraph/
graphify-out/
.detached/
**/*.min.js
**/*.map
**/package-lock.json
**/yarn.lock
EOF
  echo "[ai-sdlc] Created ${GRAPHIFY_IGNORE}"
else
  echo "[ai-sdlc] Preserved existing ${GRAPHIFY_IGNORE}"
fi

# 3. Safe merge of Kiro MCP config (~/.kiro/settings/mcp.json)
mkdir -p "$(dirname "${MCP_CONFIG}")"
if [[ -f "${MCP_CONFIG}" ]]; then
  BACKUP_PATH="${MCP_CONFIG}.bak.$(date +%Y%m%d%H%M%S)"
  cp "${MCP_CONFIG}" "${BACKUP_PATH}"
  echo "[ai-sdlc] Backed up existing MCP config to ${BACKUP_PATH}"
fi

node - "${MCP_CONFIG}" "${NODE_BIN}" "${CODEGRAPH_BIN}" "${CLI_JS}" "${ENRICHED_PATH}" "${WORKSPACE_DIR}" <<'EOF'
const fs = require('node:fs');
const [cfgPath, nodeBin, codegraphBin, cliJs, enrichedPath, workspaceDir] = process.argv.slice(2);
let data = { mcpServers: {} };
if (fs.existsSync(cfgPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed && typeof parsed === 'object') data = parsed;
  } catch (err) {
    console.error('[ERROR] Existing MCP config is invalid JSON: ' + cfgPath);
    process.exit(1);
  }
}
if (!data.mcpServers || typeof data.mcpServers !== 'object') data.mcpServers = {};

// Prevent tool collision: never keep Graphify registered as an MCP server
if (Object.prototype.hasOwnProperty.call(data.mcpServers, 'graphify')) {
  delete data.mcpServers.graphify;
  console.log('[ai-sdlc] Removed conflicting graphify MCP entry (use Graphify strictly via CLI --code-only)');
}

const existingCg = data.mcpServers.codegraph;
data.mcpServers.codegraph = existingCg
  ? { ...existingCg, env: { ...(existingCg.env || {}), PATH: enrichedPath } }
  : {
      command: codegraphBin,
      args: ['serve', '--mcp'],
      env: { PATH: enrichedPath }
    };

data.mcpServers['sdd-brain'] = {
  command: nodeBin,
  args: [cliJs, 'mcp'],
  env: {
    PATH: enrichedPath,
    SDD_WORKSPACE_ROOT: workspaceDir
  }
};

fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n');
console.log('[ai-sdlc] Updated Kiro MCP config: ' + cfgPath);
EOF

# 4. Initial compile & sync
mkdir -p "${SCRIPT_DIR}/.kiro/memory"
chmod +x "${CLI_JS}"
SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" "${NODE_BIN}" "${CLI_JS}" sync --compile

if [[ ! -f "${SCRIPT_DIR}/sdd-schema.config.json" ]]; then
  echo "[ai-sdlc] No sdd-schema.config.json yet. Detected SDD architectures (dry-run):"
  SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" "${NODE_BIN}" "${CLI_JS}" init-schema --dry-run || true
  echo "[ai-sdlc] Tip: node tools/sdd-brain/cli.mjs init-schema --force"
else
  echo "[ai-sdlc] Existing sdd-schema.config.json preserved. Preview detection with: node tools/sdd-brain/cli.mjs init-schema --dry-run"
fi

# 5. Background Daemon (macOS launchd / Linux systemd --user)
if [[ "${NO_DAEMON}" == "false" ]]; then
  LOG_OUT="${SCRIPT_DIR}/.kiro/memory/daemon.out.log"
  LOG_ERR="${SCRIPT_DIR}/.kiro/memory/daemon.err.log"

  if [[ "${OS_NAME}" == "Darwin" ]]; then
    mkdir -p "$(dirname "${PLIST_PATH}")"
    cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${CLI_JS}</string>
    <string>daemon</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${ENRICHED_PATH}</string>
    <key>SDD_WORKSPACE_ROOT</key>
    <string>${WORKSPACE_DIR}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_OUT}</string>
  <key>StandardErrorPath</key>
  <string>${LOG_ERR}</string>
</dict>
</plist>
EOF
    launchctl bootout "gui/$(id -u)/${LAUNCHD_LABEL}" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$(id -u)" "${PLIST_PATH}" || launchctl load -w "${PLIST_PATH}"
    echo "[ai-sdlc] Installed & started launchd agent: ${LAUNCHD_LABEL}"
  elif [[ "${OS_NAME}" == "Linux" ]]; then
    mkdir -p "${SYSTEMD_DIR}"
    cat > "${SYSTEMD_SERVICE}" <<EOF
[Unit]
Description=ai-sdlc sdd-brain v5+ Real-Time Daemon
After=default.target

[Service]
Type=simple
Environment="PATH=${ENRICHED_PATH}"
Environment="SDD_WORKSPACE_ROOT=${WORKSPACE_DIR}"
ExecStart=${NODE_BIN} ${CLI_JS} daemon
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
    if command -v systemctl >/dev/null 2>&1; then
      systemctl --user daemon-reload
      systemctl --user enable --now sdd-brain.service
      echo "[ai-sdlc] Installed & started systemd user service: sdd-brain.service"
    else
      echo "  [WARN] systemctl not found; start daemon manually: SDD_WORKSPACE_ROOT=${WORKSPACE_DIR} node ${CLI_JS} daemon"
    fi
  fi
else
  echo "[ai-sdlc] Skipped daemon setup (--no-daemon)."
fi

# 6. Full automated verification (Suites 1-6 + ast-grep)
echo "[ai-sdlc] Running full verification suite..."
verify_ast_grep
SDD_WORKSPACE_ROOT="${WORKSPACE_DIR}" "${NODE_BIN}" "${CLI_JS}" test
echo ""
echo "[ai-sdlc] Installation complete! Restart Kiro IDE to load codegraph + sdd-brain MCP."
echo "[ai-sdlc] Next: node tools/sdd-brain/cli.mjs init-schema --dry-run && node tools/sdd-brain/cli.mjs sync"

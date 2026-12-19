#!/usr/bin/env bash
# scripts/cold-path.sh — 100% Local 0-Token Multi-Repo AST Graph Extraction (Graphify --code-only)
# Strips all Cloud LLM API keys before invoking Graphify.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HUB_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WORKSPACE_DIR="${SDD_WORKSPACE_ROOT:-$(dirname "${HUB_DIR}")}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --workspace)
      [[ $# -ge 2 ]] || { echo "[ERROR] --workspace requires a directory argument" >&2; exit 1; }
      WORKSPACE_DIR="$(cd "$2" && pwd)"
      shift 2
      ;;
    -h|--help)
      echo "Usage: ./scripts/cold-path.sh [--workspace <dir>]"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

export PATH="${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH}"

if ! command -v graphify >/dev/null 2>&1; then
  echo "[ERROR] 'graphify' CLI not found on PATH. Install with: uv tool install graphifyy" >&2
  exit 1
fi

GRAPHIFY_BIN="$(command -v graphify)"
echo "=== Multi-Repo AST Extraction & Clustering (0-Token, Local Tree-sitter) ==="
echo "  Workspace: ${WORKSPACE_DIR}"
echo "  Graphify:  ${GRAPHIFY_BIN}"

cd "${WORKSPACE_DIR}"
env -u GEMINI_API_KEY \
    -u GOOGLE_API_KEY \
    -u OPENAI_API_KEY \
    -u ANTHROPIC_API_KEY \
    "${GRAPHIFY_BIN}" extract . --code-only

env -u GEMINI_API_KEY \
    -u GOOGLE_API_KEY \
    -u OPENAI_API_KEY \
    -u ANTHROPIC_API_KEY \
    "${GRAPHIFY_BIN}" cluster-only . --no-label

echo ""
echo "=== Cold-Path Outputs Ready ==="
ls -lh "${WORKSPACE_DIR}/graphify-out/graph.json" "${WORKSPACE_DIR}/graphify-out/GRAPH_REPORT.md" "${WORKSPACE_DIR}/graphify-out/graph.html"

#!/usr/bin/env bash
# Single-command end-to-end deterministic build, test, benchmark, table, and figure
# regeneration harness for Paper 2 (`naksa-mcp` v2.1.0).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEVTOOLS_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

SEED="${SEED:-20261230}"
WARMUP="${WARMUP:-3}"
REPEATS="${REPEATS:-15}"

echo "[1/7] Building TypeScript workspaces and naksa-mcp bundle..."
cd "${DEVTOOLS_ROOT}"
npm run build
npm run bundle:mcp

echo "[2/7] Running Vitest unit and live stdio MCP E2E test suite..."
npm test

echo "[3/7] Running deterministic benchmarks (seed=${SEED}, warmup=${WARMUP}, repeats=${REPEATS})..."
node "${SCRIPT_DIR}/run_deterministic_benchmarks.mjs" \
  --seed "${SEED}" \
  --warmup "${WARMUP}" \
  --repeats "${REPEATS}"

echo "[4/7] Computing Phase 3 deterministic BPE token stats, medians/IQRs, LaTeX tables, and 300-DPI figures..."
if command -v uv >/dev/null 2>&1; then
  uv run "${SCRIPT_DIR}/analyze_and_plot.py"
elif [ -x "/opt/homebrew/bin/uv" ]; then
  /opt/homebrew/bin/uv run "${SCRIPT_DIR}/analyze_and_plot.py"
else
  python3 "${SCRIPT_DIR}/analyze_and_plot.py"
fi

echo "[5/7] Regenerating Phase 4 deterministic 120-case & 36-step saturation extras and aggregating Phase 4 logs/figures..."
node "${SCRIPT_DIR}/phase4/run_deterministic_phase4_extras.mjs"
if command -v uv >/dev/null 2>&1; then
  uv run "${SCRIPT_DIR}/phase4/analyze_phase4_and_plot.py"
elif [ -x "/opt/homebrew/bin/uv" ]; then
  /opt/homebrew/bin/uv run "${SCRIPT_DIR}/phase4/analyze_phase4_and_plot.py"
else
  python3 "${SCRIPT_DIR}/phase4/analyze_phase4_and_plot.py"
fi

echo "[6/7] v2.2.0 benchmarks (pinned OSS repos, Mermaid/D2 head-to-head, exact-BPE agent protocol payloads)..."
bash "${SCRIPT_DIR}/v22/fetch_repos.sh"
node "${SCRIPT_DIR}/v22/run_v22_oss_geometry.mjs" --repeats 5
node "${SCRIPT_DIR}/v22/run_v22_agent_protocol.mjs"
if command -v uv >/dev/null 2>&1; then
  uv run "${SCRIPT_DIR}/v22/analyze_v22.py"
  uv run "${SCRIPT_DIR}/v22/analyze_v22_live.py"
elif [ -x "/opt/homebrew/bin/uv" ]; then
  /opt/homebrew/bin/uv run "${SCRIPT_DIR}/v22/analyze_v22.py"
  /opt/homebrew/bin/uv run "${SCRIPT_DIR}/v22/analyze_v22_live.py"
else
  python3 "${SCRIPT_DIR}/v22/analyze_v22.py"
  python3 "${SCRIPT_DIR}/v22/analyze_v22_live.py"
fi

echo "[7/7] Regenerating paper_numbers.tex (every measured number in main.tex) from the committed logs..."
python3 "${SCRIPT_DIR}/make_paper_numbers.py"

echo "Reproduction complete. Raw logs, summary stats, LaTeX tables, and figures are in ${SCRIPT_DIR}/results/"

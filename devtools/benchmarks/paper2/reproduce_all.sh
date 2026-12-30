#!/usr/bin/env bash
# Single-command end-to-end deterministic build, test, benchmark, table, and figure
# regeneration harness for Paper 2 (`naksa-mcp` v2.1.0).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEVTOOLS_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

SEED="${SEED:-20261230}"
WARMUP="${WARMUP:-3}"
REPEATS="${REPEATS:-15}"

echo "[1/4] Building TypeScript workspaces and naksa-mcp bundle..."
cd "${DEVTOOLS_ROOT}"
npm run build
npm run bundle:mcp

echo "[2/4] Running Vitest unit and live stdio MCP E2E test suite..."
npm test

echo "[3/4] Running deterministic benchmarks (seed=${SEED}, warmup=${WARMUP}, repeats=${REPEATS})..."
node "${SCRIPT_DIR}/run_deterministic_benchmarks.mjs" \
  --seed "${SEED}" \
  --warmup "${WARMUP}" \
  --repeats "${REPEATS}"

echo "[4/5] Computing Phase 3 deterministic BPE token stats, medians/IQRs, LaTeX tables, and 300-DPI figures..."
if command -v uv >/dev/null 2>&1; then
  uv run "${SCRIPT_DIR}/analyze_and_plot.py"
elif [ -x "/opt/homebrew/bin/uv" ]; then
  /opt/homebrew/bin/uv run "${SCRIPT_DIR}/analyze_and_plot.py"
else
  python3 "${SCRIPT_DIR}/analyze_and_plot.py"
fi

echo "[5/5] Regenerating Phase 4 deterministic 120-case & 36-step saturation extras and aggregating Phase 4 logs/figures..."
node "${SCRIPT_DIR}/phase4/run_deterministic_phase4_extras.mjs"
if command -v uv >/dev/null 2>&1; then
  uv run "${SCRIPT_DIR}/phase4/analyze_phase4_and_plot.py"
elif [ -x "/opt/homebrew/bin/uv" ]; then
  /opt/homebrew/bin/uv run "${SCRIPT_DIR}/phase4/analyze_phase4_and_plot.py"
else
  python3 "${SCRIPT_DIR}/phase4/analyze_phase4_and_plot.py"
fi

echo "Reproduction complete. Raw logs, summary stats, LaTeX tables, and figures are in ${SCRIPT_DIR}/results/"

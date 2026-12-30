# Paper 2 Reproducible Benchmark Suite (`naksa-mcp` v2.1.0)

This directory contains the deterministic fixtures, multi-repeat timing harness, BPE token analyzer, LaTeX table generator, and figure plotting script for `naksa-mcp`.

## Prerequisites

- Node.js `>= 20` (tested on `v24.13.1`) and `npm`
- Playwright Chromium (`npx playwright install chromium`)
- `d2` CLI (`>= 0.12.1`, e.g. `brew install d2`)
- `uv` (`>= 0.5`, PEP 723 inline Python dependency runner for `tiktoken`, `numpy`, `matplotlib`)
- `git` (used by `git diff --no-index` / `git apply --check` to generate and verify lossless unified DSL diffs)

## One-Command Reproduction

From the `devtools/` root directory:

```bash
npm ci
npx playwright install chromium
npm run bench:paper2
```

Or directly:

```bash
bash benchmarks/paper2/reproduce_all.sh
```

Optional environment overrides:

```bash
SEED=20261230 WARMUP=3 REPEATS=15 bash benchmarks/paper2/reproduce_all.sh
```

## Generated Artifacts (`benchmarks/paper2/results/`)

Every statistic, table macro, and figure is computed strictly from `raw_deterministic_runs.json`:

- `raw_deterministic_runs.json` — Raw per-trial latency arrays (`N = 15` repeats after `3` warm-ups), hardware/OS/tool version manifest, exact MCP JSON-RPC requests/responses/schemas, lossless unified Mermaid/D2 patches, translation-aligned and unaligned node centroids across Mermaid v11.17.2, D2 v0.12.1 (`dagre` and `elk`), ELK Semi-Interactive, Unpinned ELK, and `naksa-mcp`, 36-case balanced defect/negative-control outputs, polyglot repo drift runs, and 24-step unpositioned insertion stress runs.
- `summary_stats.json` — Exact `o200k_base` and `cl100k_base` token counts, medians, interquartile ranges (`IQR = p75 - p25`), `[p25, p75]`, `[min, max]`, precision/recall confusion counts, and unfavorable baseline comparisons.
- `generated_tables.tex` — Auto-generated LaTeX macros traceable to `summary_stats.json`.
- `fig2_multiturn_metrics.png`, `fig3_portfolio_tournament.png`, `fig4_insertion_stress.png` — 300-DPI figures regenerated directly from `raw_deterministic_runs.json`.

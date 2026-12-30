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

## v2.2.0 additions (`v22/`)

- `v22/repos.json`, `v22/fetch_repos.sh`: pinned commit SHAs of the four OSS repositories.
- `v22/run_v22_oss_geometry.mjs`: Naksa vs Mermaid 11 vs D2 (Dagre, ELK) on the same ingested graph, one
  Chromium geometry audit for all engines, 1 warm-up + 5 timed repeats, raw log in `results/v22/raw_oss_geometry.json`.
  `naksa_badges` draws a folded graph and is reported separately, never as a head-to-head win.
- `v22/run_v22_agent_protocol.mjs`: zero-model-call scenario; captures raw tool schemas (full and `--profile core`),
  the text an agent must emit per turn under six edit encodings, and raw naksa-mcp responses.
- `v22/analyze_v22.py`: exact `o200k_base` and `cl100k_base` token counts, tables, and figures. No hand-typed numbers.
- Limitations: the scenario and every edit were written by the author; baseline diffs omit file headers; Mermaid/D2
  have no standard edit tool so their envelope is hypothetical and carries zero schema cost (favours baselines).

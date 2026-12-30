#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2.0.0", "matplotlib>=3.9.0"]
# ///
"""Deterministic post-processor for the live-model v2.2.0 and v2.2.1 cloud benchmarks.

Reads ONLY the 8 committed raw logs in `results/v22_live/raw_phase4_v22*.json`
(4 logs from v2.2.0 as published + 4 logs from the post-hoc v2.2.1 edge-relabel
& core-schema fix) and writes `results/v22_live/v22_live_summary_stats.json`
plus `results/v22_live/fig10_v22_live_progression.png`.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

HERE = Path(__file__).resolve().parent
LIVE_DIR = HERE.parent / "results" / "v22_live"
P4_SUMMARY = HERE.parent / "results" / "phase4" / "phase4_summary_stats.json"


def stats(vals: list[float]) -> dict[str, float | int | None]:
    clean = [float(v) for v in vals if v is not None]
    if not clean:
        return {"n": 0, "median": None, "iqr": None, "p25": None, "p75": None, "mean": None}
    arr = np.array(clean, dtype=float)
    p25 = float(np.percentile(arr, 25))
    p75 = float(np.percentile(arr, 75))
    return {
        "n": int(len(clean)),
        "median": round(float(np.median(arr)), 2),
        "iqr": round(p75 - p25, 2),
        "p25": round(p25, 2),
        "p75": round(p75, 2),
        "mean": round(float(np.mean(arr)), 2),
    }


raw_files = sorted(p.name for p in LIVE_DIR.glob("raw_phase4_v22*.json"))
if len(raw_files) != 8:
    raise SystemExit(f"Expected 8 raw logs in {LIVE_DIR}, found {len(raw_files)}: {raw_files}")

all_sessions: list[dict] = []
spend_by_arm = {"v22": 0.0, "v221": 0.0}
calls_by_arm = {"v22": 0, "v221": 0}
budget_by_arm_model: dict[str, dict] = {"v22": {}, "v221": {}}
model_digests: dict[str, dict] = {}

for fname in raw_files:
    arm = "v221" if fname.startswith("raw_phase4_v221_") else "v22"
    data = json.loads((LIVE_DIR / fname).read_text())
    for k, v in (data.get("modelDigests") or {}).items():
        model_digests[k] = v
    b = data.get("budgetSummary") or {}
    spend_by_arm[arm] += float(b.get("spentUsd") or 0.0)
    for m, mb in (b.get("byModel") or {}).items():
        calls_by_arm[arm] += int(mb.get("calls") or 0)
        budget_by_arm_model[arm][m] = mb
    all_sessions.extend(data.get("multiTurnSessions") or [])

grouped: dict[str, dict[str, list[dict]]] = defaultdict(lambda: defaultdict(list))
for s in all_sessions:
    grouped[s["modelId"]][s["conditionId"]].append(s)

summary_cells: dict[str, dict[str, dict]] = {}
for model_id in sorted(grouped):
    summary_cells[model_id] = {}
    for cond_id, sess_list in sorted(grouped[model_id].items()):
        attempted = len(sess_list)
        rl_dropped = [s for s in sess_list if s.get("error") and "429" in str(s["error"])]
        valid = [s for s in sess_list if not (s.get("error") and "429" in str(s["error"]))]
        aborts = [s for s in valid if s.get("error")]
        completed = [s for s in valid if not s.get("error") and len(s.get("turns") or []) == 6]

        valid_n = len(valid)
        total_turns_valid = valid_n * 6
        turns_eval = [t for s in valid for t in (s.get("turns") or [])]

        compile_ok = sum(1 for t in turns_eval if t.get("compiledOk"))
        task_pass = sum(1 for t in turns_eval if t.get("currentTurnPassed"))
        turn_exact = sum(1 for t in turns_eval if t.get("turnExactSuccess"))
        turn_err = sum(1 for t in turns_eval if (t.get("toolErrorCount") or 0) > 0)
        collat_turns = sum(1 for t in turns_eval if (t.get("collateralMutations") or 0) > 0)

        sess_end_pred = sum(1 for s in completed if s["turns"][-1].get("cumulativePredicatesPassed"))
        sess_end_exact = sum(
            1
            for s in completed
            if s["turns"][-1].get("cumulativePredicatesPassed")
            and (s["turns"][-1].get("collateralMutations") or 0) == 0
        )

        uncached_toks = [sum(t["tokens"]["total"] for t in s["turns"]) for s in completed]
        cached_eff_toks = [
            sum(
                (t["tokens"]["input"] - (t["tokens"].get("cachedInput") or 0))
                + t["tokens"]["output"]
                + (t["tokens"].get("reasoning") or 0)
                for t in s["turns"]
            )
            for s in completed
        ]
        llm_lat = [t["timingsMs"]["llmMs"] for s in completed for t in s["turns"]]
        drift_t6 = [
            s["turns"][-1]["drift"]["alignedMeanFromTurn0Px"]
            for s in completed
            if s["turns"][-1].get("drift") and s["turns"][-1]["drift"].get("alignedMeanFromTurn0Px") is not None
        ]

        summary_cells[model_id][cond_id] = {
            "attemptedSessions": attempted,
            "completedSessions": len(completed),
            "rateLimitDroppedSessions": len(rl_dropped),
            "malformedToolAbortSessions": len(aborts),
            "validEvaluatedSessions": valid_n,
            "turnsEvaluatedValid": total_turns_valid,
            "compileRatePct": round(compile_ok / max(1, total_turns_valid) * 100.0, 1),
            "perTurnTaskPassPct": round(task_pass / max(1, total_turns_valid) * 100.0, 1),
            "perTurnExactSuccessPct": round(turn_exact / max(1, total_turns_valid) * 100.0, 1),
            "sessionEndPredicatePassPct": round(sess_end_pred / max(1, valid_n) * 100.0, 1),
            "sessionEndExactSuccessPct": round(sess_end_exact / max(1, valid_n) * 100.0, 1),
            "turnToolOrPatchErrorPct": round(turn_err / max(1, total_turns_valid) * 100.0, 1),
            "collateralMutationTurnPct": round(collat_turns / max(1, total_turns_valid) * 100.0, 1),
            "sessionUncachedTotalTokens": stats(uncached_toks),
            "sessionEffectiveUncachedPlusOutputTokens": stats(cached_eff_toks),
            "perTurnLlmLatencyMs": stats(llm_lat),
            "turn6AlignedDriftPx": stats(drift_t6),
        }

out_obj = {
    "rawFilesMerged": raw_files,
    "callsByArm": calls_by_arm,
    "totalLiveCalls": calls_by_arm["v22"] + calls_by_arm["v221"],
    "vertexSpendUsdByArm": {k: round(v, 4) for k, v in spend_by_arm.items()},
    "totalVertexSpendUsd": round(spend_by_arm["v22"] + spend_by_arm["v221"], 4),
    "budgetByArmModel": budget_by_arm_model,
    "modelDigests": model_digests,
    "multiTurn6Summary": summary_cells,
}
(LIVE_DIR / "v22_live_summary_stats.json").write_text(json.dumps(out_obj, indent=2) + "\n")

# Plot progression figure across v2.1.0 -> v2.2.0 -> v2.2.1 vs Mermaid Diff on the 5 models
p4 = json.loads(P4_SUMMARY.read_text())["multiTurn6Summary"]
models = [
    ("gemini-3.1-pro-preview", "Gemini 3.1\nPro"),
    ("gemini-3.8-flash", "Gemini 3.8\nFlash"),
    ("muse-glimmer-1.5:30b", "Muse-Glimmer\n30B"),
    ("gemma4:12b", "Gemma 4\n12B"),
    ("qwen3.5:9b", "Qwen 3.5\n9B"),
]
series = [
    ("p4", "M1-Core5", "v2.1.0 Core-5"),
    ("v22", "V22-Core6", "v2.2.0 Core-6"),
    ("v221", "V221-Core6", "v2.2.1 Core-6 (post-hoc fix)"),
    ("p4", "M2-Critique", "v2.1.0 Whole Critique"),
    ("v221", "V221-Critique", "v2.2.1 Diff Critique"),
    ("p4", "B-b-mermaid", "Mermaid Diff"),
]

fig, axes = plt.subplots(1, 2, figsize=(10.5, 3.6), dpi=300)
x = np.arange(len(models))
w = 0.13
for idx, (src, ck, label) in enumerate(series):
    exact_vals = []
    tok_vals = []
    for mk, _ in models:
        cell = p4[mk][ck] if src == "p4" else summary_cells[mk][ck]
        exact_vals.append(cell["perTurnExactSuccessPct"])
        tok_vals.append((cell["sessionUncachedTotalTokens"]["median"] or 0) / 1000.0)
    offset = (idx - (len(series) - 1) / 2) * w
    axes[0].bar(x + offset, exact_vals, w, label=label)
    axes[1].bar(x + offset, tok_vals, w, label=label)

axes[0].set_xticks(x, [m[1] for m in models], fontsize=7.5)
axes[0].set_ylabel("Per-turn exact success (%)", fontsize=8)
axes[0].set_ylim(0, 108)
axes[0].set_title("(a) Per-turn exact structural success", fontsize=8.5)

axes[1].set_xticks(x, [m[1] for m in models], fontsize=7.5)
axes[1].set_ylabel("Median uncached session tokens (thousands)", fontsize=8)
axes[1].set_title("(b) Median full-session uncached tokens", fontsize=8.5)
axes[1].legend(fontsize=6.5, loc="upper right")

fig.tight_layout()
fig.savefig(LIVE_DIR / "fig10_v22_live_progression.png")
plt.close(fig)

print(f"Total calls: {out_obj['totalLiveCalls']}, Total Vertex spend: ${out_obj['totalVertexSpendUsd']:.4f}")
for mk, _ in models:
    for ck in ("V22-Core6", "V22-Full27", "V22-Critique", "V221-Core6", "V221-Critique"):
        c = summary_cells[mk][ck]
        print(
            f"{mk:23s} | {ck:13s} | n={c['validEvaluatedSessions']:2d} | turnExact={c['perTurnExactSuccessPct']:5.1f}% | "
            f"sessEnd={c['sessionEndExactSuccessPct']:5.1f}% | uncached={c['sessionUncachedTotalTokens']['median']} | "
            f"cachedEff={c['sessionEffectiveUncachedPlusOutputTokens']['median']}"
        )

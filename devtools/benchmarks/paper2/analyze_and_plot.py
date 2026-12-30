#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "tiktoken>=0.8.0",
#   "matplotlib>=3.9.0",
#   "numpy>=2.0.0",
# ]
# ///
"""
Deterministic post-processor, exact BPE tokenizer, LaTeX table emitter, and figure
plotter for Paper 2 (`naksa-mcp`). Reads ONLY `results/raw_deterministic_runs.json`
and writes `results/summary_stats.json`, `results/generated_tables.tex`, and
300-DPI PNG figures in `results/`.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import tiktoken

HERE = Path(__file__).resolve().parent
RESULTS_DIR = HERE / "results"
RAW_PATH = RESULTS_DIR / "raw_deterministic_runs.json"
SUMMARY_PATH = RESULTS_DIR / "summary_stats.json"
TABLES_TEX_PATH = RESULTS_DIR / "generated_tables.tex"

ENC_O200K = tiktoken.get_encoding("o200k_base")
ENC_CL100K = tiktoken.get_encoding("cl100k_base")


def tok_counts(text: str) -> dict[str, int]:
    raw_bytes = len(text.encode("utf-8"))
    return {
        "bytes": raw_bytes,
        "o200k_base": len(ENC_O200K.encode(text)),
        "cl100k_base": len(ENC_CL100K.encode(text)),
    }


def summarize_timings(samples: list[float]) -> dict[str, float | int]:
    arr = np.asarray(samples, dtype=float)
    p25 = float(np.percentile(arr, 25))
    p50 = float(np.percentile(arr, 50))
    p75 = float(np.percentile(arr, 75))
    return {
        "n": int(arr.size),
        "median_ms": round(p50, 3),
        "iqr_ms": round(p75 - p25, 3),
        "p25_ms": round(p25, 3),
        "p75_ms": round(p75, 3),
        "min_ms": round(float(np.min(arr)), 3),
        "max_ms": round(float(np.max(arr)), 3),
        "mean_ms": round(float(np.mean(arr)), 3),
        "std_ms": round(float(np.std(arr, ddof=1)) if arr.size > 1 else 0.0, 3),
    }


def fmt_med_iqr(stats: dict[str, Any], decimals: int = 2) -> str:
    return f"{stats['median_ms']:.{decimals}f} ({stats['iqr_ms']:.{decimals}f})"


def main() -> None:
    if not RAW_PATH.exists():
        raise FileNotFoundError(f"Missing raw benchmark log: {RAW_PATH}")

    raw = json.loads(RAW_PATH.read_text(encoding="utf-8"))
    env = raw["environment"]

    # 1. MCP Protocol Fixed & Turn-0 Overhead Tokens
    mcp_proto = raw["mcpProtocolPayloads"]
    schema_tok = tok_counts(mcp_proto["toolDefinitionsJson"])
    create_req_tok = tok_counts(mcp_proto["turn0CreateRequestJson"])
    create_res_tok = tok_counts(mcp_proto["turn0CreateResponseJson"])
    read_res_tok = tok_counts(mcp_proto["turn0ReadResponseJson"])

    # 2. Single-Snapshot Format Footprints (Turn 0, 30 services / 48 edges)
    format_summary: dict[str, Any] = {}
    for fmt, payload in raw["formatPayloads"].items():
        format_summary[fmt] = tok_counts(payload)

    # 3. 12-Turn Co-Editing Token, Timing & Mental-Map Aggregation
    turns = raw["multiTurnRows"]
    per_turn_tokens: list[dict[str, Any]] = []

    cum_totals = {
        "naksa_req_only": 0,
        "naksa_compact_roundtrip": 0,
        "naksa_critique_roundtrip": 0,
        "naksa_summary_roundtrip": 0,
        "naksa_compact_plus_12x_schema_and_turn0": (
            create_req_tok["o200k_base"] + create_res_tok["o200k_base"]
        ),
        "mermaid_diff_patch": 0,
        "mermaid_diff_plus_turn0": format_summary["mermaid"]["o200k_base"],
        "d2_diff_patch": 0,
        "d2_diff_plus_turn0": format_summary["d2"]["o200k_base"],
        "mermaid_full_regen": 0,
        "d2_full_regen": 0,
        "raw_svg_full_regen": 0,
        "excalidraw_full_regen": 0,
    }

    all_timings: dict[str, list[float]] = {
        "naksa_edit_compact_ms": [],
        "naksa_edit_critique_ms": [],
        "naksa_svg_render_ms": [],
        "elk_interactive_ms": [],
        "elk_unpinned_ms": [],
        "mermaid_chromium_ms": [],
        "d2_dagre_cli_ms": [],
        "d2_elk_cli_ms": [],
    }

    for row in turns:
        p = row["payloads"]
        t_req = tok_counts(p["mcpEditRequestJson"])
        t_res_compact = tok_counts(p["mcpEditCompactResponseJson"])
        t_res_critique = tok_counts(p["mcpEditCritiqueResponseJson"])
        t_res_summary = tok_counts(p["mcpEditSummaryResponseJson"])
        t_mmd_diff = tok_counts(p["mermaidUnifiedPatch"])
        t_d2_diff = tok_counts(p["d2UnifiedPatch"])
        t_mmd_full = tok_counts(p["mermaidCode"])
        t_d2_full = tok_counts(p["d2Code"])
        t_svg_full = tok_counts(p["rawSvg"])
        t_excal_full = tok_counts(p["excalidrawJson"])

        cum_totals["naksa_req_only"] += t_req["o200k_base"]
        cum_totals["naksa_compact_roundtrip"] += (
            t_req["o200k_base"] + t_res_compact["o200k_base"]
        )
        cum_totals["naksa_critique_roundtrip"] += (
            t_req["o200k_base"] + t_res_critique["o200k_base"]
        )
        cum_totals["naksa_summary_roundtrip"] += (
            t_req["o200k_base"] + t_res_summary["o200k_base"]
        )
        cum_totals["naksa_compact_plus_12x_schema_and_turn0"] += (
            schema_tok["o200k_base"] + t_req["o200k_base"] + t_res_compact["o200k_base"]
        )
        cum_totals["mermaid_diff_patch"] += t_mmd_diff["o200k_base"]
        cum_totals["mermaid_diff_plus_turn0"] += t_mmd_diff["o200k_base"]
        cum_totals["d2_diff_patch"] += t_d2_diff["o200k_base"]
        cum_totals["d2_diff_plus_turn0"] += t_d2_diff["o200k_base"]
        cum_totals["mermaid_full_regen"] += t_mmd_full["o200k_base"]
        cum_totals["d2_full_regen"] += t_d2_full["o200k_base"]
        cum_totals["raw_svg_full_regen"] += t_svg_full["o200k_base"]
        cum_totals["excalidraw_full_regen"] += t_excal_full["o200k_base"]

        for k in all_timings:
            all_timings[k].extend(row["timingsMs"][k])

        per_turn_tokens.append(
            {
                "turn": row["turn"],
                "desc": row["desc"],
                "leafNodes": row["leafNodes"],
                "edges": row["edges"],
                "tokens_o200k": {
                    "naksa_req": t_req["o200k_base"],
                    "naksa_res_compact": t_res_compact["o200k_base"],
                    "naksa_res_critique": t_res_critique["o200k_base"],
                    "naksa_res_summary": t_res_summary["o200k_base"],
                    "naksa_compact_roundtrip": t_req["o200k_base"] + t_res_compact["o200k_base"],
                    "naksa_critique_roundtrip": t_req["o200k_base"] + t_res_critique["o200k_base"],
                    "mermaid_diff_patch": t_mmd_diff["o200k_base"],
                    "d2_diff_patch": t_d2_diff["o200k_base"],
                    "mermaid_full_regen": t_mmd_full["o200k_base"],
                    "d2_full_regen": t_d2_full["o200k_base"],
                    "raw_svg_full_regen": t_svg_full["o200k_base"],
                    "excalidraw_full_regen": t_excal_full["o200k_base"],
                },
                "cumulative_o200k": dict(cum_totals),
                "timings": {k: summarize_timings(row["timingsMs"][k]) for k in all_timings},
                "mentalMap": row["mentalMap"],
                "naksaLayoutQuality": row["naksaLayoutQuality"],
            }
        )

    coedit_timing_summary = {k: summarize_timings(v) for k, v in all_timings.items()}

    # 4. Multi-Solver Layout Comparison (5 Topologies, 15 Repeats Each)
    solver_summary: list[dict[str, Any]] = []
    agg_crossings = {"sugiyama": 0, "elk": 0, "radial": 0, "portfolioAuto": 0}
    for topo in raw["tournamentResults"]:
        entry: dict[str, Any] = {
            "id": topo["id"],
            "name": topo["name"],
            "nodes": topo["nodes"],
            "edges": topo["edges"],
        }
        for solver in ["sugiyama", "elk", "radial", "grid", "portfolioAuto"]:
            sdata = topo[solver]
            entry[solver] = {
                **{k: v for k, v in sdata.items() if k != "timingsMs"},
                "timing": summarize_timings(sdata["timingsMs"]),
            }
            if solver in agg_crossings:
                agg_crossings[solver] += int(sdata["crossings"])
        # Compute crossings reduction vs better single layered solver (min(sugiyama, elk)) AND vs each single solver
        better_layered = min(topo["sugiyama"]["crossings"], topo["elk"]["crossings"])
        worse_layered = max(topo["sugiyama"]["crossings"], topo["elk"]["crossings"])
        auto_cr = topo["portfolioAuto"]["crossings"]
        entry["vsBetterLayeredCrossingReductionPct"] = (
            round((better_layered - auto_cr) / better_layered * 100, 2)
            if better_layered > 0
            else 0.0
        )
        entry["vsWorseLayeredCrossingReductionPct"] = (
            round((worse_layered - auto_cr) / worse_layered * 100, 2)
            if worse_layered > 0
            else 0.0
        )
        solver_summary.append(entry)

    # 5. Quotient-Graph LOD Summary (with explicit L2 unfavorable crossing increase!)
    lod_summary: dict[str, Any] = {}
    for lvl, ldata in raw["lodResults"].items():
        lod_summary[lvl] = {
            **{k: v for k, v in ldata.items() if k != "timingsMs"},
            "timing": summarize_timings(ldata["timingsMs"]),
        }

    # 6. Balanced 36-Case Defect & Negative-Control Suite (TP, FP, TN, FN, Precision, Recall)
    by_cat: dict[str, list[dict[str, Any]]] = {}
    for c in raw["defectResults"]:
        by_cat.setdefault(c["category"], []).append(c)

    defect_category_summary: list[dict[str, Any]] = []
    tot_tp = tot_fp = tot_tn = tot_fn = 0
    tot_unrelated_warnings_on_neg = 0
    all_defect_ms: list[float] = []
    all_defect_tok: list[int] = []

    for cat, items in by_cat.items():
        tp = sum(1 for x in items if x["expectedPositive"] and x["predictedPositive"])
        fn = sum(1 for x in items if x["expectedPositive"] and not x["predictedPositive"])
        fp = sum(1 for x in items if not x["expectedPositive"] and x["predictedPositive"])
        tn = sum(1 for x in items if not x["expectedPositive"] and not x["predictedPositive"])
        unrelated_warn = sum(
            1 for x in items if not x["expectedPositive"] and x.get("otherWarningCount", 0) > 0
        )
        cat_ms = [t for x in items for t in x["timingsMs"]]
        cat_tok = [tok_counts(x["mcpResponseJson"])["o200k_base"] for x in items]
        tot_tp += tp
        tot_fp += fp
        tot_tn += tn
        tot_fn += fn
        tot_unrelated_warnings_on_neg += unrelated_warn
        all_defect_ms.extend(cat_ms)
        all_defect_tok.extend(cat_tok)

        prec = tp / (tp + fp) if (tp + fp) > 0 else 1.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 1.0
        defect_category_summary.append(
            {
                "category": cat,
                "ruleId": items[0]["ruleId"],
                "positives": tp + fn,
                "negatives": tn + fp,
                "tp": tp,
                "fp": fp,
                "tn": tn,
                "fn": fn,
                "precisionPct": round(prec * 100, 1),
                "recallPct": round(rec * 100, 1),
                "ambientCrossingWarningsOnNegatives": unrelated_warn,
                "timing": summarize_timings(cat_ms),
                "medianResponseTokens_o200k": int(round(float(np.median(cat_tok)))),
            }
        )

    overall_prec = tot_tp / (tot_tp + tot_fp) if (tot_tp + tot_fp) > 0 else 1.0
    overall_rec = tot_tp / (tot_tp + tot_fn) if (tot_tp + tot_fn) > 0 else 1.0

    # 7. Polyglot Repository Drift Summary
    drift_raw = raw["driftExperiment"]
    drift_summary = {
        **{
            k: v
            for k, v in drift_raw.items()
            if not k.endswith("TimingsMs") and k != "suggestedOpsPayload"
        },
        "suggestedOpsTokens_o200k": tok_counts(drift_raw["suggestedOpsPayload"])["o200k_base"],
        "mcpDriftResponseTokens_o200k": tok_counts(drift_raw["mcpDriftResponseJson"])["o200k_base"],
        "ingestV1Timing": summarize_timings(drift_raw["ingestV1TimingsMs"]),
        "driftDetectTiming": summarize_timings(drift_raw["driftDetectTimingsMs"]),
        "patchApplyPreserveTiming": summarize_timings(drift_raw["patchApplyPreserveTimingsMs"]),
    }

    # 8. 24-Insertion Stress Test Summary
    stress_rows = raw["insertionStressResults"]

    summary = {
        "generatedFrom": str(RAW_PATH.name),
        "environment": env,
        "mcpProtocolOverhead": {
            "toolCount": mcp_proto["toolCount"],
            "toolDefinitionsSchema": schema_tok,
            "turn0CreateRequest": create_req_tok,
            "turn0CreateResponse": create_res_tok,
            "turn0ReadResponse": read_res_tok,
        },
        "singleSnapshotFormats": format_summary,
        "multiTurn12Summary": {
            "cumulativeTokens_o200k": cum_totals,
            "timings": coedit_timing_summary,
            "turn12MentalMap": turns[-1]["mentalMap"],
            "peakAlignedMermaidJump": max(
                (
                    {
                        "turn": r["turn"],
                        "maxAlignedPx": r["mentalMap"]["mermaid"]["alignedMaxFromTurn0Px"],
                        "maxUnalignedPx": r["mentalMap"]["mermaid"]["unalignedMaxFromTurn0Px"],
                    }
                    for r in turns
                ),
                key=lambda x: x["maxAlignedPx"],
            ),
            "peakUnalignedMermaidJump": max(
                (
                    {
                        "turn": r["turn"],
                        "maxUnalignedPx": r["mentalMap"]["mermaid"]["unalignedMaxFromTurn0Px"],
                        "maxAlignedPx": r["mentalMap"]["mermaid"]["alignedMaxFromTurn0Px"],
                    }
                    for r in turns
                ),
                key=lambda x: x["maxUnalignedPx"],
            ),
            "perTurn": per_turn_tokens,
        },
        "solverComparison": {
            "topologies": solver_summary,
            "aggregateCrossings5Graphs": agg_crossings,
        },
        "quotientLod": lod_summary,
        "defectSuite36": {
            "totalCases": tot_tp + tot_fp + tot_tn + tot_fn,
            "tp": tot_tp,
            "fp": tot_fp,
            "tn": tot_tn,
            "fn": tot_fn,
            "overallRulePrecisionPct": round(overall_prec * 100, 1),
            "overallRuleRecallPct": round(overall_rec * 100, 1),
            "ambientCrossingWarningsOnNegatives": tot_unrelated_warnings_on_neg,
            "overallTiming": summarize_timings(all_defect_ms),
            "medianResponseTokens_o200k": int(round(float(np.median(all_defect_tok)))),
            "categories": defect_category_summary,
        },
        "polyglotDrift": drift_summary,
        "insertionStress24": {
            "stepCount": len(stress_rows),
            "finalStep": stress_rows[-1],
            "steps": stress_rows,
        },
    }

    SUMMARY_PATH.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    # 9. Emit Auto-Generated LaTeX Tables File (traceable to summary_stats.json)
    t12_mm = turns[-1]["mentalMap"]
    tex_lines = [
        "% Auto-generated by benchmarks/paper2/analyze_and_plot.py from raw_deterministic_runs.json",
        f"% Hardware: {env['chip']} ({env['ramGiB']} GiB RAM), {env['osProduct']} {env['osVersion']}, Node {env['nodeVersion']}, Seed {env['seed']}, Repeats N={env['repeatRuns']}",
        "",
        "% --- Summary Macros ---",
        f"\\newcommand{{\\BenchChip}}{{{env['chip']}}}",
        f"\\newcommand{{\\BenchRamGiB}}{{{env['ramGiB']}}}",
        f"\\newcommand{{\\BenchOsVer}}{{{env['osProduct']} {env['osVersion']}}}",
        f"\\newcommand{{\\BenchRepeats}}{{{env['repeatRuns']}}}",
        f"\\newcommand{{\\McpSchemaTokens}}{{{schema_tok['o200k_base']:,}}}",
        f"\\newcommand{{\\CumTokNaksaReq}}{{{cum_totals['naksa_req_only']:,}}}",
        f"\\newcommand{{\\CumTokNaksaCompact}}{{{cum_totals['naksa_compact_roundtrip']:,}}}",
        f"\\newcommand{{\\CumTokNaksaCritique}}{{{cum_totals['naksa_critique_roundtrip']:,}}}",
        f"\\newcommand{{\\CumTokNaksaWithSchema}}{{{cum_totals['naksa_compact_plus_12x_schema_and_turn0']:,}}}",
        f"\\newcommand{{\\CumTokMermaidDiff}}{{{cum_totals['mermaid_diff_patch']:,}}}",
        f"\\newcommand{{\\CumTokMermaidDiffWithInit}}{{{cum_totals['mermaid_diff_plus_turn0']:,}}}",
        f"\\newcommand{{\\CumTokDTwoDiff}}{{{cum_totals['d2_diff_patch']:,}}}",
        f"\\newcommand{{\\CumTokMermaidRegen}}{{{cum_totals['mermaid_full_regen']:,}}}",
        f"\\newcommand{{\\CumTokDTwoRegen}}{{{cum_totals['d2_full_regen']:,}}}",
        f"\\newcommand{{\\MedNaksaEditMs}}{{{fmt_med_iqr(coedit_timing_summary['naksa_edit_compact_ms'])}}}",
        f"\\newcommand{{\\MedMermaidMs}}{{{fmt_med_iqr(coedit_timing_summary['mermaid_chromium_ms'])}}}",
        f"\\newcommand{{\\MedDTwoDagreMs}}{{{fmt_med_iqr(coedit_timing_summary['d2_dagre_cli_ms'])}}}",
        f"\\newcommand{{\\TurnTwelveMermaidAlignedDrift}}{{{t12_mm['mermaid']['alignedMeanFromTurn0Px']:.1f}}}",
        f"\\newcommand{{\\TurnTwelveDTwoAlignedDrift}}{{{t12_mm['d2Dagre']['alignedMeanFromTurn0Px']:.1f}}}",
        f"\\newcommand{{\\TurnTwelveElkInteractiveDrift}}{{{t12_mm['elkInteractive']['alignedMeanFromTurn0Px']:.1f}}}",
        "",
    ]
    TABLES_TEX_PATH.write_text("\n".join(tex_lines) + "\n", encoding="utf-8")

    # 10. Regenerate Figures (300 DPI, clean typography, zero emojis)
    plt.rcParams.update(
        {
            "font.family": "sans-serif",
            "font.size": 9,
            "axes.titlesize": 10,
            "axes.labelsize": 9,
            "xtick.labelsize": 8,
            "ytick.labelsize": 8,
            "legend.fontsize": 7.5,
        }
    )

    # --- Figure 2: 12-Turn Tokens (incl. Diff & Schema), Translation-Aligned Drift, Symmetric Order ---
    x_turns = [r["turn"] for r in per_turn_tokens]
    fig, axes = plt.subplots(1, 3, figsize=(13.2, 3.8), dpi=300)

    ax0 = axes[0]
    ax0.plot(
        x_turns,
        [r["cumulative_o200k"]["mermaid_full_regen"] for r in per_turn_tokens],
        "o-",
        color="#DC2626",
        lw=1.8,
        ms=4,
        label="Mermaid Full Regen",
    )
    ax0.plot(
        x_turns,
        [r["cumulative_o200k"]["naksa_compact_plus_12x_schema_and_turn0"] for r in per_turn_tokens],
        "s--",
        color="#7C3AED",
        lw=1.6,
        ms=3.8,
        label="naksa-mcp (incl. T0 + 12x 27-Tool Schema)",
    )
    ax0.plot(
        x_turns,
        [r["cumulative_o200k"]["naksa_compact_roundtrip"] for r in per_turn_tokens],
        "^-",
        color="#2563EB",
        lw=1.9,
        ms=4.2,
        label="naksa-mcp Compact (Req + Resp)",
    )
    ax0.plot(
        x_turns,
        [r["cumulative_o200k"]["mermaid_diff_plus_turn0"] for r in per_turn_tokens],
        "d-.",
        color="#059669",
        lw=1.7,
        ms=4,
        label="Mermaid Unified Diff (incl. T0)",
    )
    ax0.plot(
        x_turns,
        [r["cumulative_o200k"]["mermaid_diff_patch"] for r in per_turn_tokens],
        "x:",
        color="#0D9488",
        lw=1.5,
        ms=4,
        label="Mermaid Diff Patch Only",
    )
    ax0.set_yscale("log")
    ax0.set_xlabel("Refactoring Turn k")
    ax0.set_ylabel("Cumulative o200k_base Tokens (log)")
    ax0.set_title("(a) Cumulative Payload & Schema Tokens")
    ax0.grid(True, which="both", alpha=0.25)
    ax0.legend(loc="lower right", frameon=True)

    ax1 = axes[1]
    ax1.plot(
        x_turns,
        [r["mentalMap"]["mermaid"]["alignedMeanFromTurn0Px"] for r in turns],
        "o-",
        color="#DC2626",
        lw=1.8,
        ms=4,
        label="Mermaid v11.17.2 (Dagre, Aligned)",
    )
    ax1.plot(
        x_turns,
        [r["mentalMap"]["d2Dagre"]["alignedMeanFromTurn0Px"] for r in turns],
        "v-",
        color="#D97706",
        lw=1.7,
        ms=4,
        label="D2 v0.12.1 (Dagre CLI, Aligned)",
    )
    ax1.plot(
        x_turns,
        [r["mentalMap"]["elkUnpinned"]["alignedMeanFromTurn0Px"] for r in turns],
        "s--",
        color="#64748B",
        lw=1.5,
        ms=3.8,
        label="ELK Layered (Unpinned, Aligned)",
    )
    ax1.plot(
        x_turns,
        [r["mentalMap"]["elkInteractive"]["alignedMeanFromTurn0Px"] for r in turns],
        "d-.",
        color="#059669",
        lw=1.7,
        ms=4,
        label="ELK Semi-Interactive (Aligned)",
    )
    ax1.plot(
        x_turns,
        [r["mentalMap"]["naksaPinned"]["alignedMeanFromTurn0Px"] for r in turns],
        "^-",
        color="#2563EB",
        lw=2.0,
        ms=4.2,
        label="naksa-mcp Pinned (0 px by construction)",
    )
    ax1.set_xlabel("Refactoring Turn k")
    ax1.set_ylabel("Translation-Aligned Mean Drift (px)")
    ax1.set_title("(b) Survivor-Node Aligned Centroid Drift")
    ax1.grid(True, alpha=0.25)
    ax1.legend(loc="upper left", frameon=True)

    ax2 = axes[2]
    ax2.plot(
        x_turns,
        [r["mentalMap"]["naksaPinned"]["orthogonalOrderSymmetricPct"] for r in turns],
        "^-",
        color="#2563EB",
        lw=2.0,
        ms=4.2,
        label="naksa-mcp Pinned (by construction)",
    )
    ax2.plot(
        x_turns,
        [r["mentalMap"]["elkInteractive"]["orthogonalOrderSymmetricPct"] for r in turns],
        "d-.",
        color="#059669",
        lw=1.7,
        ms=4,
        label="ELK Semi-Interactive",
    )
    ax2.plot(
        x_turns,
        [r["mentalMap"]["mermaid"]["orthogonalOrderSymmetricPct"] for r in turns],
        "o-",
        color="#DC2626",
        lw=1.8,
        ms=4,
        label="Mermaid v11.17.2 (Dagre)",
    )
    ax2.plot(
        x_turns,
        [r["mentalMap"]["d2Dagre"]["orthogonalOrderSymmetricPct"] for r in turns],
        "v-",
        color="#D97706",
        lw=1.7,
        ms=4,
        label="D2 v0.12.1 (Dagre CLI)",
    )
    ax2.plot(
        x_turns,
        [r["mentalMap"]["elkUnpinned"]["orthogonalOrderSymmetricPct"] for r in turns],
        "s--",
        color="#64748B",
        lw=1.5,
        ms=3.8,
        label="ELK Layered (Unpinned)",
    )
    ax2.set_ylim(0, 105)
    ax2.set_xlabel("Refactoring Turn k")
    ax2.set_ylabel("Symmetric Orthogonal Order (%)")
    ax2.set_title("(c) Misue Orthogonal Order Survival")
    ax2.grid(True, alpha=0.25)
    ax2.legend(loc="lower left", frameon=True)

    fig.tight_layout()
    fig.savefig(RESULTS_DIR / "fig2_multiturn_metrics.png", dpi=300)
    plt.close(fig)

    # --- Figure 3: Multi-Solver Layout Comparison (Including Radial Unfavorable Win on Star Hub) ---
    fig3, ax3 = plt.subplots(figsize=(7.6, 3.7), dpi=300)
    labels = [t["name"].replace(" ", "\n", 1) for t in solver_summary]
    idx = np.arange(len(solver_summary))
    w = 0.20

    sugi_cr = [t["sugiyama"]["crossings"] for t in solver_summary]
    elk_cr = [t["elk"]["crossings"] for t in solver_summary]
    rad_cr = [t["radial"]["crossings"] for t in solver_summary]
    auto_cr = [t["portfolioAuto"]["crossings"] for t in solver_summary]

    ax3.bar(idx - 1.5 * w, sugi_cr, w, label="Compound Sugiyama", color="#6366F1")
    ax3.bar(idx - 0.5 * w, elk_cr, w, label="ELK Layered", color="#0EA5E9")
    ax3.bar(idx + 0.5 * w, rad_cr, w, label="Radial (* >0 node overlaps on 2/5)", color="#F59E0B")
    ax3.bar(idx + 1.5 * w, auto_cr, w, label="Two-Solver Auto (min{Sugi, ELK})", color="#10B981")

    for i, t in enumerate(solver_summary):
        if t["radial"]["overlaps"] > 0:
            ax3.text(
                idx[i] + 0.5 * w,
                rad_cr[i] + 2.0,
                f"{t['radial']['overlaps']} ovlp",
                ha="center",
                va="bottom",
                fontsize=6.5,
                color="#B45309",
                rotation=90,
            )

    ax3.set_xticks(idx)
    ax3.set_xticklabels(labels)
    ax3.set_ylabel("Strict Interior Edge Crossings")
    ax3.set_title("Multi-Solver Edge Crossings Across 5 Topologies (N=15 Repeats)")
    ax3.grid(True, axis="y", alpha=0.25)
    ax3.legend(loc="upper right", frameon=True)
    fig3.tight_layout()
    fig3.savefig(RESULTS_DIR / "fig3_portfolio_tournament.png", dpi=300)
    plt.close(fig3)

    # --- Figure 4: 24-Step Unpositioned Sequential Insertion Stress Test (30 -> 54 Leaves) ---
    fig4, (ax4a, ax4b) = plt.subplots(1, 2, figsize=(9.6, 3.5), dpi=300)
    steps_x = [s["step"] for s in stress_rows]
    ax4a.plot(
        steps_x,
        [s["incrementalPinned"]["crossings"] for s in stress_rows],
        "o-",
        color="#2563EB",
        lw=1.8,
        ms=3.5,
        label="Incremental Slot Search (0 px drift)",
    )
    ax4a.plot(
        steps_x,
        [s["elkInteractive"]["crossings"] for s in stress_rows],
        "d-.",
        color="#059669",
        lw=1.7,
        ms=3.5,
        label="ELK Semi-Interactive",
    )
    ax4a.plot(
        steps_x,
        [s["fullOptimizeAuto"]["crossings"] for s in stress_rows],
        "s--",
        color="#DC2626",
        lw=1.6,
        ms=3.5,
        label="Full From-Scratch Relayout",
    )
    ax4a.set_xlabel("Sequential Unpositioned Insertions (+1 Service/Step)")
    ax4a.set_ylabel("Edge Crossings")
    ax4a.set_title("(a) Edge Crossings Under 24 Insertions (30 -> 54 Nodes)")
    ax4a.grid(True, alpha=0.25)
    ax4a.legend(loc="upper left", frameon=True)

    ax4b.plot(
        steps_x,
        [s["incrementalPinned"]["nodeOverlaps"] for s in stress_rows],
        "o-",
        color="#2563EB",
        lw=1.8,
        ms=3.5,
        label="Incremental Node Overlaps",
    )
    ax4b.plot(
        steps_x,
        [s["incrementalPinned"]["labelOverlaps"] for s in stress_rows],
        "x--",
        color="#7C3AED",
        lw=1.6,
        ms=3.8,
        label="Incremental Label Overlaps",
    )
    ax4b.plot(
        steps_x,
        [s["fullOptimizeAuto"]["labelOverlaps"] for s in stress_rows],
        "s:",
        color="#DC2626",
        lw=1.5,
        ms=3.5,
        label="Full Relayout Label Overlaps",
    )
    ax4b.set_xlabel("Sequential Unpositioned Insertions (+1 Service/Step)")
    ax4b.set_ylabel("AABB Overlap Count")
    ax4b.set_title("(b) Node & Label Overlaps Under Dense Insertion")
    ax4b.grid(True, alpha=0.25)
    ax4b.legend(loc="upper left", frameon=True)

    fig4.tight_layout()
    fig4.savefig(RESULTS_DIR / "fig4_insertion_stress.png", dpi=300)
    plt.close(fig4)

    print(f"Wrote {SUMMARY_PATH}")
    print(f"Wrote {TABLES_TEX_PATH}")
    print(f"Wrote 3 figures in {RESULTS_DIR}")


if __name__ == "__main__":
    main()

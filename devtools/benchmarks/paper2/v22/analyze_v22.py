#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# dependencies = ["tiktoken>=0.8.0", "matplotlib>=3.9.0", "numpy>=2.0.0", "pillow>=10.3.0"]
# ///
"""Exact-BPE post-processor for the v2.2.0 benchmarks.

Reads ONLY results/v22/raw_agent_protocol.json and results/v22/raw_oss_geometry.json and writes
results/v22/summary_v22.json, results/v22/generated_tables_v22.tex and figures. No number is typed by hand.
"""
from __future__ import annotations

import json
from pathlib import Path
from statistics import median

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import tiktoken

HERE = Path(__file__).resolve().parent
RES = HERE.parent / "results" / "v22"
ENC = {"o200k_base": tiktoken.get_encoding("o200k_base"), "cl100k_base": tiktoken.get_encoding("cl100k_base")}


def tok(text: str) -> dict[str, int]:
    return {k: len(e.encode(text)) for k, e in ENC.items()}


proto = json.loads((RES / "raw_agent_protocol.json").read_text())
geo = json.loads((RES / "raw_oss_geometry.json").read_text())

# ---------------- Agent protocol ----------------
schemas = {k: {"toolCount": v["toolCount"], "bytes": len(v["text"].encode()), **tok(v["text"])} for k, v in proto["schemas"].items()}
schemas["core_vs_full_reduction_o200k"] = round(1 - schemas["core"]["o200k_base"] / schemas["full"]["o200k_base"], 4)

encodings = ["patch", "jsonOps", "mermaidDiff", "d2Diff", "mermaidFull", "d2Full"]
per_turn = {e: [tok(t[e]) for t in proto["turns"]] for e in encodings}
totals = {e: {k: sum(x[k] for x in per_turn[e]) for k in ENC} for e in encodings}
resp = {
    "patch": [tok(t) for t in proto["responses"]["patch"]],
    "jsonOps": [tok(t) for t in proto["responses"]["jsonOps"]],
}
resp_totals = {e: {k: sum(x[k] for x in resp[e]) for k in ENC} for e in resp}
N = len(proto["turns"])
sess = {}
for e, schema_key in (("patch", "core"), ("jsonOps", "core")):
    sess[f"{e}_core_uncached"] = {
        k: N * schemas[schema_key][k] + totals[e][k] + resp_totals[e][k] for k in ENC
    }
for e in ("patch", "jsonOps"):
    sess[f"{e}_full_uncached"] = {k: N * schemas["full"][k] + totals[e][k] + resp_totals[e][k] for k in ENC}
for e in ("mermaidDiff", "d2Diff", "mermaidFull", "d2Full"):
    sess[f"{e}_no_schema_no_response"] = dict(totals[e])  # favours the baselines: zero schema/response cost assumed

ratio = lambda a, b: round(a / b, 3)  # noqa: E731
agent = {
    "scenario": proto["manifest"]["scenario"],
    "turns": N,
    "modelCalls": proto["manifest"]["model_calls"],
    "finalNodeIdsMatch": proto["manifest"]["finalNodeIdsMatch"],
    "schemas": schemas,
    "editRequestTotals": totals,
    "editRequestPerTurn": per_turn,
    "toolResponseTotals": resp_totals,
    "sessionTotals": sess,
    "ratios_o200k": {
        "patch_vs_mermaidDiff_request": ratio(totals["patch"]["o200k_base"], totals["mermaidDiff"]["o200k_base"]),
        "patch_vs_d2Diff_request": ratio(totals["patch"]["o200k_base"], totals["d2Diff"]["o200k_base"]),
        "patch_vs_jsonOps_request": ratio(totals["patch"]["o200k_base"], totals["jsonOps"]["o200k_base"]),
        "patch_vs_mermaidFull_request": ratio(totals["patch"]["o200k_base"], totals["mermaidFull"]["o200k_base"]),
        "patch_core_session_vs_mermaidDiff_session": ratio(
            sess["patch_core_uncached"]["o200k_base"], sess["mermaidDiff_no_schema_no_response"]["o200k_base"]
        ),
        "patch_core_session_vs_mermaidFull_session": ratio(
            sess["patch_core_uncached"]["o200k_base"], sess["mermaidFull_no_schema_no_response"]["o200k_base"]
        ),
    },
}
# Break-even number of turns at which core-profile patch session (schema re-sent every turn, uncached) falls
# below mermaid-diff request-only, if ever, using the per-turn mean slopes observed above.
sp = schemas["core"]["o200k_base"] + totals["patch"]["o200k_base"] / N + resp_totals["patch"]["o200k_base"] / N
sm = totals["mermaidDiff"]["o200k_base"] / N
agent["per_turn_uncached_mean_o200k"] = {"patch_core": round(sp, 1), "mermaidDiff_no_schema": round(sm, 1)}
agent["patch_core_ever_cheaper_than_mermaidDiff_uncached"] = sp < sm

# ---------------- OSS geometry ----------------
engines = ["naksa_wires", "naksa_badges", "mermaid", "d2_dagre", "d2_elk"]
tbl = []
for r in geo["rows"]:
    row = {"repoId": r["repoId"], "leafNodes": r["leafNodes"], "edges": r["edges"], "pin": r["pin"]["sha"][:12]}
    for e in engines:
        x = r["engines"].get(e)
        if not x:
            row[e] = None
            continue
        a = x["svgAudit"]
        row[e] = {
            "crossings": a["sampledEdgePairCrossings"],
            "boxHits": a["edgeThroughNodeHits"],
            "aspect": a["aspectRatio"],
            "paths": a["detectedEdgePaths"],
            "medianMs": x["layoutMs"]["median"],
            "minMs": x["layoutMs"]["min"],
            "maxMs": x["layoutMs"]["max"],
        }
        if e.startswith("naksa"):
            row[e]["waypoints"] = f'{x["waypointCoverage"]["kept"]}/{x["waypointCoverage"]["total"]}'
            row[e]["internalScore"] = x["internalScore"]["overallScore"]
        if e == "naksa_badges":
            row[e]["edgesDrawn"] = x["edgesDrawn"]
            row[e]["edgesTotal"] = x["edgesTotal"]
    # same-graph comparison outcome vs best other engine (wires only)
    others = {e: row[e]["crossings"] for e in ("mermaid", "d2_dagre", "d2_elk") if row[e]}
    best_other = min(others, key=others.get)
    nw = row["naksa_wires"]["crossings"]
    row["naksa_wires_vs_best_other"] = {
        "bestOther": best_other,
        "bestOtherCrossings": others[best_other],
        "outcome": "win" if nw < others[best_other] else ("tie" if nw == others[best_other] else "loss"),
    }
    tbl.append(row)
outcomes = [t["naksa_wires_vs_best_other"]["outcome"] for t in tbl]
geom = {
    "manifest": geo["manifest"],
    "rows": tbl,
    "outcomeCounts": {o: outcomes.count(o) for o in ("win", "tie", "loss")},
}

(RES / "summary_v22.json").write_text(json.dumps({"agentProtocol": agent, "ossGeometry": geom}, indent=2))

# ---------------- LaTeX tables ----------------
def esc(s: str) -> str:
    return s.replace("_", r"\_")


tex = []
tex.append("% Auto-generated by benchmarks/paper2/v22/analyze_v22.py. Do not edit by hand.")
rows_t = [
    ("Naksa patch Micro-DSL", "patch"),
    ("Naksa JSON BoardOps", "jsonOps"),
    ("Mermaid unified diff", "mermaidDiff"),
    ("D2 unified diff", "d2Diff"),
    ("Mermaid full regeneration", "mermaidFull"),
    ("D2 full regeneration", "d2Full"),
]
tex.append(r"\newcommand{\vtwoEditTable}{")
tex.append(r"\begin{tabular}{lrr}\toprule")
tex.append(r"Edit encoding & Request tokens (6 turns) & Per-turn median \\ \midrule")
for name, key in rows_t:
    tex.append(f"{name} & {totals[key]['o200k_base']} & {int(median([x['o200k_base'] for x in per_turn[key]]))} \\\\")
tex.append(r"\bottomrule\end{tabular}}")
tex.append(r"\newcommand{\vtwoSchemaTable}{")
tex.append(r"\begin{tabular}{lrrr}\toprule Tool profile & Tools & Bytes & Tokens/turn (o200k) \\ \midrule")
for key, name in (("full", "full"), ("core", "core")):
    s = schemas[key]
    tex.append(f"{name} & {s['toolCount']} & {s['bytes']} & {s['o200k_base']} \\\\")
tex.append(r"\bottomrule\end{tabular}}")
tex.append(r"\newcommand{\vtwoGeomTable}{")
tex.append(r"\begin{tabular}{lrrrrrr}\toprule")
tex.append(r"Graph & Leaves & Edges & Naksa & Mermaid & D2-Dagre & D2-ELK \\ \midrule")
for t in tbl:
    c = lambda e: str(t[e]["crossings"]) if t[e] else "--"  # noqa: E731
    tex.append(f"{esc(t['repoId'])} & {t['leafNodes']} & {t['edges']} & {c('naksa_wires')} & {c('mermaid')} & {c('d2_dagre')} & {c('d2_elk')} \\\\")
tex.append(r"\bottomrule\end{tabular}}")
(RES / "generated_tables_v22.tex").write_text("\n".join(tex) + "\n")

# ---------------- Figures ----------------
fig, ax = plt.subplots(figsize=(8, 3.6), dpi=300)
labels = [t["repoId"].replace("_", "\n") for t in tbl]
x = np.arange(len(tbl))
w = 0.2
for i, (e, name) in enumerate((("naksa_wires", "Naksa"), ("mermaid", "Mermaid"), ("d2_dagre", "D2 Dagre"), ("d2_elk", "D2 ELK"))):
    ax.bar(x + (i - 1.5) * w, [t[e]["crossings"] for t in tbl], w, label=name)
ax.set_xticks(x, labels, fontsize=7)
ax.set_ylabel("Edge-pair crossings (same graph)")
ax.set_yscale("symlog", linthresh=5)
ax.legend(fontsize=7)
fig.tight_layout()
fig.savefig(RES / "fig8_v22_oss_crossings.png")
plt.close(fig)

fig, ax = plt.subplots(figsize=(6.4, 3.2), dpi=300)
keys = ["patch", "jsonOps", "mermaidDiff", "d2Diff", "mermaidFull", "d2Full"]
ax.bar(range(len(keys)), [totals[k]["o200k_base"] for k in keys])
ax.set_xticks(range(len(keys)), ["patch", "JSON ops", "Mermaid\ndiff", "D2\ndiff", "Mermaid\nfull", "D2\nfull"], fontsize=7)
ax.set_ylabel("Request tokens, 6 turns (o200k_base)")
fig.tight_layout()
fig.savefig(RES / "fig9_v22_edit_tokens.png")
plt.close(fig)

# ---------------- Side-by-side rendered diagram comparison figures ----------------
from PIL import Image, ImageChops, ImageOps


def load_cropped(png_path: Path, pad: int = 18) -> Image.Image:
    im = Image.open(png_path).convert("RGB")
    bg = Image.new("RGB", im.size, (255, 255, 255))
    diff = ImageChops.difference(im, bg)
    bbox = diff.getbbox()
    if bbox:
        x0 = max(0, bbox[0] - pad)
        y0 = max(0, bbox[1] - pad)
        x1 = min(im.width, bbox[2] + pad)
        y1 = min(im.height, bbox[3] + pad)
        im = im.crop((x0, y0, x1, y1))
    return ImageOps.expand(im, border=2, fill=(220, 224, 232))


RENDERS = RES / "renders"
by_id = {t["repoId"]: t for t in tbl}
ot = by_id["otel_demo"]

panels_4way = [
    (
        "otel_demo_mermaid.png",
        f"(a) Mermaid {geo['manifest']['mermaid']} (Dagre) — {ot['mermaid']['crossings']} crossings, {ot['mermaid']['boxHits']} box hits",
    ),
    (
        "otel_demo_d2_dagre.png",
        f"(b) D2 {geo['manifest']['d2']} (Dagre) — {ot['d2_dagre']['crossings']} crossings, {ot['d2_dagre']['boxHits']} box hits",
    ),
    (
        "otel_demo_d2_elk.png",
        f"(c) D2 {geo['manifest']['d2']} (ELK) — {ot['d2_elk']['crossings']} crossings, {ot['d2_elk']['boxHits']} box hits",
    ),
    (
        "otel_demo_naksa_wires.png",
        f"(d) Naksa 2.2 (all {ot['edges']} edges drawn) — {ot['naksa_wires']['crossings']} crossings, {ot['naksa_wires']['boxHits']} box hits",
    ),
]

fig, axes = plt.subplots(2, 2, figsize=(12.4, 9.6), dpi=300)
for ax, (fname, title) in zip(axes.flat, panels_4way):
    ax.imshow(load_cropped(RENDERS / fname))
    ax.set_title(title, fontsize=9.5, fontweight="bold", pad=6)
    ax.axis("off")
fig.tight_layout(pad=0.7)
fig.savefig(RES / "fig11_v22_otel_4way.png")
plt.close(fig)

ne = by_id["naksa_engine"]
ob = ot["naksa_badges"]
fig = plt.figure(figsize=(12.4, 5.2), dpi=300)
gs = fig.add_gridspec(1, 3, width_ratios=[2.15, 1.0, 1.0], wspace=0.06)

ax0 = fig.add_subplot(gs[0, 0])
ax0.imshow(load_cropped(RENDERS / "otel_demo_naksa_badges.png"))
ax0.set_title(
    f"(a) Naksa 2.2 folded badge view ({ob['edgesDrawn']}/{ob['edgesTotal']} edges drawn, {ob['crossings']} crossings; different drawn graph)",
    fontsize=8.6,
    fontweight="bold",
    pad=5,
)
ax0.axis("off")

ax1 = fig.add_subplot(gs[0, 1])
ax1.imshow(load_cropped(RENDERS / "naksa_engine_d2_elk.png"))
ax1.set_title(
    f"(b) @naksa/engine: D2-ELK ({ne['d2_elk']['crossings']} crossing)",
    fontsize=8.6,
    fontweight="bold",
    pad=5,
)
ax1.axis("off")

ax2 = fig.add_subplot(gs[0, 2])
ax2.imshow(load_cropped(RENDERS / "naksa_engine_naksa_wires.png"))
ax2.set_title(
    f"(c) @naksa/engine: Naksa ({ne['naksa_wires']['crossings']} crossings; loss)",
    fontsize=8.6,
    fontweight="bold",
    pad=5,
)
ax2.axis("off")

fig.subplots_adjust(left=0.01, right=0.99, top=0.93, bottom=0.02, wspace=0.05)
fig.savefig(RES / "fig12_v22_badges_and_loss.png")
plt.close(fig)

print(json.dumps({"schemas": schemas, "totals": totals, "ratios": agent["ratios_o200k"], "outcomes": geom["outcomeCounts"]}, indent=2))

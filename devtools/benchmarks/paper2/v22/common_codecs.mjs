// Extracted verbatim from the Phase v2.2 OSS experiment so every engine is
// audited with identical geometric predicates.
export function snapshotToMermaid(snapshot) {
  const lines = ['flowchart LR'];
  const frames = snapshot.diagramNodes.filter((n) => n.shape === 'frame' || n.shape === 'swimlane');
  const leaves = snapshot.diagramNodes.filter((n) => n.shape !== 'frame' && n.shape !== 'swimlane');
  const byParent = new Map();
  for (const f of frames) byParent.set(f.id, []);
  const rootLeaves = [];
  for (const n of leaves) {
    if (n.parentId && byParent.has(n.parentId)) byParent.get(n.parentId).push(n);
    else rootLeaves.push(n);
  }
  const safeId = (s) => String(s).replace(/[^a-zA-Z0-9_]/g, '_');
  const fmtNode = (n) => {
    const id = safeId(n.id);
    const lbl = String(n.label || n.id).replace(/"/g, "'");
    if (n.shape === 'database') return `${id}[("${lbl}")]`;
    if (n.shape === 'sw_queue') return `${id}[["${lbl}"]]`;
    return `${id}["${lbl}"]`;
  };
  for (const f of frames) {
    const kids = byParent.get(f.id) ?? [];
    if (!kids.length) continue;
    lines.push(`  subgraph ${safeId(f.id)}["${String(f.label || f.id).replace(/"/g, "'")}"]`);
    for (const k of kids) lines.push(`    ${fmtNode(k)}`);
    lines.push('  end');
  }
  for (const n of rootLeaves) lines.push(`  ${fmtNode(n)}`);
  for (const c of snapshot.connectors ?? []) {
    if (!c.fromId || !c.toId) continue;
    const arrow = c.dash === 'dashed' || c.dash === 'dotted' ? '-.->' : '-->';
    const lbl = c.label ? `|"${String(c.label).replace(/"/g, "'").replace(/\|/g, '/')}"|` : '';
    lines.push(`  ${safeId(c.fromId)} ${arrow}${lbl} ${safeId(c.toId)}`);
  }
  return lines.join('\n');
}

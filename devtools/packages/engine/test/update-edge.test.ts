import { describe, expect, it } from 'vitest';
import { applyBoardOps, applyBoardPatch, createBoard, parseBoardPatchToOps } from '../src/index.js';

function seedDoc() {
  return createBoard({
    title: 't',
    theme: 'light',
    mermaid: 'flowchart LR\n  gw[GW] -->|Plain HTTP| auth[Auth]',
  });
}

describe('updateEdge (2.2.1)', () => {
  it('parses `~ a -> b: label` as updateEdge and keeps `~ id: label` as updateNode', () => {
    expect(parseBoardPatchToOps('~ gw -> auth: HTTPS / mTLS')).toEqual([
      { op: 'updateEdge', from: 'gw', to: 'auth', label: 'HTTPS / mTLS' },
    ]);
    expect(parseBoardPatchToOps('~ gw ~> auth: async')[0]).toMatchObject({ op: 'updateEdge', dash: 'dashed', label: 'async' });
    expect(parseBoardPatchToOps('~ gw: Gateway')[0]).toMatchObject({ op: 'updateNode', id: 'gw' });
  });

  it('relabels in place without duplicating the edge', () => {
    const res = applyBoardPatch(seedDoc(), '~ gw -> auth: HTTPS / mTLS');
    const edges = res.doc.snapshot.connectors;
    expect(edges).toHaveLength(1);
    expect(edges[0].label).toBe('HTTPS / mTLS');
  });

  it('throws on a missing edge and on unknown ops instead of silently succeeding', () => {
    expect(() => applyBoardPatch(seedDoc(), '~ gw -> nope: x')).toThrow(/no matching edge/);
    expect(() => applyBoardOps(seedDoc(), [{ op: 'bogus' } as never])).toThrow(/Unknown op/);
  });
});

describe('2.2.1 forgiving edge-ID & dialect aliases', () => {
  it('supports `- <edgeId>` and `~ <edgeId>: Label` in patch DSL when id matches an existing connector', () => {
    const base = seedDoc();
    const eid = base.snapshot.connectors[0].id;
    const relabeled = applyBoardPatch(base, `~ ${eid}: mTLS 1.3`).doc;
    expect(relabeled.snapshot.connectors[0].label).toBe('mTLS 1.3');
    const removed = applyBoardPatch(relabeled, `- ${eid}`).doc;
    expect(removed.snapshot.connectors).toHaveLength(0);
  });

  it('normalizes unambiguous JSON op aliases (removeEdge, fromId/toId, source/target, type)', () => {
    const base = seedDoc();
    const d1 = applyBoardOps(base, [
      { type: 'removeEdge', source: 'gw', target: 'auth' } as never,
      { op: 'addEdge', fromId: 'gw', toId: 'auth', label: 'HTTPS / mTLS' } as never,
    ]);
    expect(d1.snapshot.connectors).toHaveLength(1);
    expect(d1.snapshot.connectors[0].label).toBe('HTTPS / mTLS');
  });
});

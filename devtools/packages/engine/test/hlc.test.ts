import { describe, expect, it } from 'vitest';
import {
  HybridLogicalClock,
  MAX_HLC_FUTURE_SKEW_MS,
  applyBoardOps,
  compareHlc,
  createBoard,
  findNodeOverlaps,
  mergeNaksaBoards,
  packHlc64,
  parseHlc,
  parseNaksaFile,
  receiveHlc,
  serializeHlc,
  serializeNaksaFile,
  tickHlc,
  unpackHlc64,
} from '../src/index.js';

describe('Hybrid Logical Clocks (Kulkarni et al., OPODIS 2014) & Multi-Writer .naksa Merge', () => {
  it('maintains strict causal monotonicity across sub-millisecond bursts and backward NTP jumps', () => {
    const clock = new HybridLogicalClock('mcp-dev-1');
    const stamps: string[] = [];

    // 50 events within the exact same physical millisecond
    for (let i = 0; i < 50; i++) {
      stamps.push(serializeHlc(clock.now(1_798_600_000_000)));
    }
    // Physical NTP clock steps BACKWARD by 5,000 ms (NTP kink)
    for (let i = 0; i < 20; i++) {
      const ts = clock.now(1_798_599_995_000);
      expect(ts.wallTimeMs).toBe(1_798_600_000_000);
      stamps.push(serializeHlc(ts));
    }
    // Physical clock catches up and moves ahead -> counter resets to 0
    const caughtUp = clock.now(1_798_600_000_500);
    expect(caughtUp.wallTimeMs).toBe(1_798_600_000_500);
    expect(caughtUp.counter).toBe(0);
    stamps.push(serializeHlc(caughtUp));

    for (let i = 1; i < stamps.length; i++) {
      expect(compareHlc(stamps[i - 1], stamps[i])).toBe(-1);
      expect(stamps[i - 1] < stamps[i]).toBe(true); // lexicographic wire invariant
    }
  });

  it('implements all 4 Fig. 5 receiveHlc branches, 64-bit compact packing, and future skew clamping', () => {
    const t0 = 1_798_600_000_000;
    // Branch 1: l == l' == l_m -> max(c_local, c_m) + 1
    const b1 = receiveHlc(
      { wallTimeMs: t0, counter: 3, deviceId: 'a' },
      { wallTimeMs: t0, counter: 7, deviceId: 'b' },
      t0 - 10,
      'a',
    );
    expect(b1).toEqual({ wallTimeMs: t0, counter: 8, deviceId: 'a' });

    // Branch 2: l == l' > l_m, pt -> c_local + 1
    const b2 = receiveHlc(
      { wallTimeMs: t0 + 20, counter: 4, deviceId: 'a' },
      { wallTimeMs: t0 + 10, counter: 9, deviceId: 'b' },
      t0,
      'a',
    );
    expect(b2).toEqual({ wallTimeMs: t0 + 20, counter: 5, deviceId: 'a' });

    // Branch 3: l == l_m > l', pt -> c_m + 1
    const b3 = receiveHlc(
      { wallTimeMs: t0, counter: 4, deviceId: 'a' },
      { wallTimeMs: t0 + 50, counter: 2, deviceId: 'b' },
      t0 + 10,
      'a',
    );
    expect(b3).toEqual({ wallTimeMs: t0 + 50, counter: 3, deviceId: 'a' });

    // Branch 4: pt > l', l_m -> counter = 0
    const b4 = receiveHlc(
      { wallTimeMs: t0, counter: 4, deviceId: 'a' },
      { wallTimeMs: t0 + 10, counter: 9, deviceId: 'b' },
      t0 + 100,
      'a',
    );
    expect(b4).toEqual({ wallTimeMs: t0 + 100, counter: 0, deviceId: 'a' });

    // Excessive future skew (> 5 minutes) is clamped so runaway clocks cannot poison HLC
    const skewedRemote = {
      wallTimeMs: t0 + MAX_HLC_FUTURE_SKEW_MS + 60_000,
      counter: 5,
      deviceId: 'rogue',
    };
    const clamped = receiveHlc({ wallTimeMs: t0, counter: 1, deviceId: 'a' }, skewedRemote, t0, 'a');
    expect(clamped.wallTimeMs).toBe(t0);
    expect(clamped.counter).toBe(6);

    // 64-bit compact round-trip & wire format interoperability with naksa_core.sync.hlc
    const wire = serializeHlc(b1);
    expect(wire).toBe('1798600000000:00008:a');
    expect(parseHlc(wire)).toEqual(b1);
    const packed = packHlc64(b1);
    expect(unpackHlc64(packed, 'a')).toEqual(b1);
  });

  it('preserves existing leaf node positions (0.00 px movement) during incremental addNode and anchorNear edits', () => {
    const base = createBoard({
      title: 'Payments Core',
      nodes: [
        { id: 'gw', label: 'API Gateway', shape: 'sw_gateway' },
        { id: 'checkout', label: 'Checkout API', shape: 'c4_container' },
        { id: 'pg', label: 'Orders DB', shape: 'database' },
      ],
      edges: [
        { from: 'gw', to: 'checkout', label: 'gRPC' },
        { from: 'checkout', to: 'pg', label: 'SQL' },
      ],
      nowMs: 1_798_600_000_000,
    });

    const origPositions = new Map(
      base.snapshot.diagramNodes.map((n) => [n.id, { x: n.x, y: n.y }]),
    );

    // Edit 1: unpositioned addNode + connect -> must NOT move gw, checkout, or pg, and must have 0 overlaps
    const step1 = applyBoardOps(
      base,
      [
        { op: 'addNode', id: 'redis', label: 'Idempotency Redis', shape: 'database' },
        { op: 'connect', from: 'checkout', to: 'redis', label: 'SETNX' },
      ],
      { nowMs: 1_798_600_000_000 }, // identical ms -> HLC counter ticks!
    );

    expect(compareHlc(base.meta.hlc!, step1.meta.hlc!)).toBe(-1);
    for (const [id, pos] of origPositions.entries()) {
      const cur = step1.snapshot.diagramNodes.find((n) => n.id === id)!;
      expect({ x: cur.x, y: cur.y }).toEqual(pos);
    }
    expect(findNodeOverlaps(step1.snapshot.diagramNodes)).toHaveLength(0);

    // Edit 2: explicit anchorNear on same anchor node -> avoids colliding with redis
    const step2 = applyBoardOps(step1, [
      {
        op: 'addNode',
        id: 'audit_q',
        label: 'Audit Stream',
        shape: 'sw_queue',
        anchorNear: { nodeId: 'checkout', dx: 0, dy: 128 },
      },
      { op: 'connect', from: 'checkout', to: 'audit_q', dash: 'dashed' },
    ]);
    for (const [id, pos] of origPositions.entries()) {
      const cur = step2.snapshot.diagramNodes.find((n) => n.id === id)!;
      expect({ x: cur.x, y: cur.y }).toEqual(pos);
    }
    expect(findNodeOverlaps(step2.snapshot.diagramNodes)).toHaveLength(0);
    expect(step2.meta.pinnedNodeIds).toContain('audit_q');
  });

  it('merges concurrent Human (Studio pin/move + delete) and Agent (MCP addNode + connect) edits deterministically', () => {
    const t0 = 1_798_600_000_000;
    const base = createBoard({
      title: 'Shared Architecture',
      nodes: [
        { id: 'gw', label: 'Gateway', shape: 'sw_gateway' },
        { id: 'api', label: 'Orders API', shape: 'c4_container' },
        { id: 'legacy', label: 'Legacy Worker', shape: 'process' },
      ],
      edges: [
        { id: 'e1', from: 'gw', to: 'api' },
        { id: 'e2', from: 'api', to: 'legacy' },
      ],
      deviceId: 'studio-mac',
      nowMs: t0,
    });

    // Replica A (Human in Studio): drags & pins `api` to (420, 180)
    const humanReplica = applyBoardOps(
      parseNaksaFile(serializeNaksaFile(base)),
      [{ op: 'updateNode', id: 'api', x: 420, y: 180, pinned: true }],
      { deviceId: 'studio-mac', nowMs: t0 + 50 },
    );

    // Replica B (MCP Agent on disk): adds `kafka` connected to `api` and removes stale `legacy`
    const agentReplica = applyBoardOps(
      parseNaksaFile(serializeNaksaFile(base)),
      [
        { op: 'addNode', id: 'kafka', label: 'Event Bus', shape: 'sw_queue' },
        { op: 'connect', id: 'e3', from: 'api', to: 'kafka', dash: 'dashed' },
        { op: 'removeNode', id: 'legacy' },
      ],
      { deviceId: 'naksa-mcp', nowMs: t0 + 40 },
    );

    const mergedAB = mergeNaksaBoards(humanReplica, agentReplica, {
      deviceId: 'naksa-mcp',
      nowMs: t0 + 60,
    });
    const mergedBA = mergeNaksaBoards(agentReplica, humanReplica, {
      deviceId: 'naksa-mcp',
      nowMs: t0 + 60,
    });

    // Commutative node/edge convergence
    const idsAB = mergedAB.snapshot.diagramNodes.map((n) => n.id).sort();
    const idsBA = mergedBA.snapshot.diagramNodes.map((n) => n.id).sort();
    expect(idsAB).toEqual(['api', 'gw', 'kafka']);
    expect(idsBA).toEqual(['api', 'gw', 'kafka']);

    const mergedApi = mergedAB.snapshot.diagramNodes.find((n) => n.id === 'api')!;
    expect(mergedApi.x).toBe(420);
    expect(mergedApi.y).toBe(180);
    expect(mergedApi.pinned).toBe(true);
    expect(mergedAB.snapshot.connectors.map((c) => c.id).sort()).toEqual(['e1', 'e3']);
  });
});

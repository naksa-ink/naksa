import type { BoardSnapshot, Connector, DiagramNode } from '../types.js';

export type BackplaneMode = 'wires' | 'badges' | 'auto';

export interface FoldedBackplaneSink {
  sinkId: string;
  label: string;
  callerCount: number;
  protocol: string;
  callerIds: string[];
}

export interface FoldBackplaneOptions {
  /** Minimum non-observability incoming callers required to treat an infra sink as a cross-cutting backplane. Default 6. */
  minFanIn?: number;
}

const CROSS_CUTTING_INFRA_SINK_RE =
  /\b(otel[-_ ]?collector|opentelemetry[-_ ]?collector|flagd\b|log[-_ ]?server|jaeger|prometheus|loki|tempo|zipkin|vector|fluentd|datadog|sentry)\b/i;

function isCrossCuttingInfraNode(node: DiagramNode): boolean {
  if (
    node.shape === 'frame' ||
    node.shape === 'swimlane' ||
    node.shape === 'database' ||
    node.shape === 'sw_queue' ||
    node.shape === 'sw_gateway' ||
    node.shape === 'c4_person'
  ) {
    return false;
  }
  const text = `${node.id} ${node.label} ${node.subtitle ?? ''}`;
  return CROSS_CUTTING_INFRA_SINK_RE.test(text);
}

/**
 * Losslessly projects dense cross-cutting telemetry, feature-flag, and log-collection star sinks
 * (`inDegree >= minFanIn`, e.g. `otel-collector` with 17 callers, `flagd` with 12 callers, `log-server` with 14 pods)
 * into clean receiver count badges while keeping all primary business, data, queue, gateway, and
 * intra-observability pipeline wires (`otel-collector -> opensearch/jaeger`, `flagd-ui -> flagd`) 100% intact.
 */
export function foldCrossCuttingBackplane(
  snapshot: BoardSnapshot,
  options: FoldBackplaneOptions = {},
): { snapshot: BoardSnapshot; foldedSinks: FoldedBackplaneSink[] } {
  const minFanIn = options.minFanIn ?? 6;
  const nodes = snapshot.diagramNodes ?? [];
  const connectors = snapshot.connectors ?? [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  const incomingFromAppBySink = new Map<string, number[]>();
  for (let i = 0; i < connectors.length; i++) {
    const c = connectors[i];
    if (!c.fromId || !c.toId || c.fromId === c.toId) continue;
    const src = nodeMap.get(c.fromId);
    const dst = nodeMap.get(c.toId);
    if (!src || !dst) continue;
    if (!isCrossCuttingInfraNode(dst)) continue;
    // Keep intra-observability pipeline edges (e.g. `flagd-ui -> flagd`, `otel-collector -> jaeger`, `fluentd -> elasticsearch`) visible!
    if (isCrossCuttingInfraNode(src) || /flagd[-_ ]?ui/i.test(`${src.id} ${src.label}`)) {
      continue;
    }
    if (!incomingFromAppBySink.has(dst.id)) incomingFromAppBySink.set(dst.id, []);
    incomingFromAppBySink.get(dst.id)!.push(i);
  }

  const foldedConnectorIndices = new Set<number>();
  const foldedSinks: FoldedBackplaneSink[] = [];
  const sinkSubtitlePatch = new Map<string, string>();

  for (const [sinkId, edgeIndices] of incomingFromAppBySink.entries()) {
    if (edgeIndices.length < minFanIn) continue;
    const sink = nodeMap.get(sinkId)!;
    const callerIds: string[] = [];
    const protoCounts = new Map<string, number>();

    for (const ei of edgeIndices) {
      foldedConnectorIndices.add(ei);
      const c = connectors[ei];
      if (c.fromId && !callerIds.includes(c.fromId)) callerIds.push(c.fromId);
      const lbl = (c.label ?? '').trim();
      if (lbl) protoCounts.set(lbl, (protoCounts.get(lbl) ?? 0) + 1);
    }

    const topProto =
      Array.from(protoCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ??
      (/flagd/i.test(sink.label)
        ? 'Flag'
        : /log/i.test(sink.label)
          ? 'Log'
          : 'OTLP');

    const baseSub = (sink.subtitle ?? '')
      .replace(/\s*·?\s*←[^·]*/g, '')
      .replace(/^Docker\s*\([^)]*\)$/i, 'Container')
      .trim();
    const badgePrefix = `← ${callerIds.length} ${topProto} sources`;
    sinkSubtitlePatch.set(sinkId, baseSub ? `${badgePrefix} · ${baseSub}` : badgePrefix);

    foldedSinks.push({
      sinkId,
      label: sink.label,
      callerCount: callerIds.length,
      protocol: topProto,
      callerIds,
    });
  }

  if (foldedSinks.length === 0) {
    return { snapshot, foldedSinks: [] };
  }

  const nextNodes: DiagramNode[] = nodes.map((n) => {
    const patchedSub = sinkSubtitlePatch.get(n.id);
    if (!patchedSub) return n;
    const minW = Math.max(n.w, Math.min(276, Math.round(patchedSub.length * 6.0 + 72)));
    return {
      ...n,
      subtitle: patchedSub,
      w: minW,
    };
  });

  const nextConnectors: Connector[] = connectors.filter((_, idx) => !foldedConnectorIndices.has(idx));

  return {
    snapshot: {
      ...snapshot,
      diagramNodes: nextNodes,
      connectors: nextConnectors,
    },
    foldedSinks,
  };
}

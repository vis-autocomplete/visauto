export function buildGraphIndex(graphData) {
  const payload = graphData && typeof graphData === "object" ? graphData : {};
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  const edges = Array.isArray(payload.edges) ? payload.edges : [];
  const nodeFreqById = Object.create(null);
  const outboundBySource = Object.create(null);
  const inboundByTarget = Object.create(null);
  const pairWeight = Object.create(null);

  nodes.forEach((node) => {
    if (!node || typeof node !== "object") return;
    const id = String(node.id || "").trim();
    if (!id) return;
    const frequency = Number(node.frequency);
    nodeFreqById[id] = Number.isFinite(frequency) ? frequency : 0;
  });

  edges.forEach((edge) => {
    if (!edge || typeof edge !== "object") return;
    const source = String(edge.source || "").trim();
    const target = String(edge.target || "").trim();
    if (!source || !target) return;
    const weight = Number(edge.weight);
    const normalized = {
      source,
      target,
      weight: Number.isFinite(weight) ? weight : 0,
    };
    const pairKey = String(edge.pair_key || "").trim();
    const normalizedPairKey = pairKey || (source <= target ? `${source}||${target}` : `${target}||${source}`);
    const currentPairWeight = Number(pairWeight[normalizedPairKey] || 0);
    if (Number(normalized.weight) > currentPairWeight) {
      pairWeight[normalizedPairKey] = Number(normalized.weight);
    }
    if (!Array.isArray(outboundBySource[source])) outboundBySource[source] = [];
    if (!Array.isArray(inboundByTarget[target])) inboundByTarget[target] = [];
    outboundBySource[source].push(normalized);
    inboundByTarget[target].push(normalized);
  });

  return {
    node_count: Object.keys(nodeFreqById).length,
    edge_count: edges.length,
    node_freq_by_id: nodeFreqById,
    pair_weight: pairWeight,
    outbound_by_source: outboundBySource,
    inbound_by_target: inboundByTarget,
  };
}

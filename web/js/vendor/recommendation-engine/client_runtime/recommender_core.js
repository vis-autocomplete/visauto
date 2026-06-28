import { buildAgentTrajectoriesRuntime } from "./agent_planner.js";
import { toToken } from "./dataset_profile_core.js";

const DATASET_PREFIX = "dataset.type.";
const MARK_PREFIX = "mark.add.";
const ENCODE_PREFIX = "encode.map.";
const REPEATABLE_ACTION_IDS = new Set(["transform.apply.filter"]);
const SECONDARY_POSITION_CHANNELS = new Set([
  "x2",
  "y2",
  "longitude2",
  "latitude2",
  "theta2",
  "radius2",
]);
const PRIMARY_BY_SECONDARY_CHANNEL = {
  x2: "x",
  y2: "y",
  longitude2: "longitude",
  latitude2: "latitude",
  theta2: "theta",
  radius2: "radius",
};
const RANGED_MARK_TYPES = new Set(["bar", "rect", "area", "rule", "errorbar", "errorband"]);
const POSITIONAL_BOOTSTRAP_MARKS = new Set([
  "line",
  "trail",
  "point",
  "circle",
  "square",
  "tick",
  "bar",
  "area",
  "rect",
  "rule",
  "text",
  "boxplot",
  "errorbar",
  "errorband",
]);
const PIPELINE_TRANSFORM_BONUS = {
  "transform.apply.filter": 0.03,
  "transform.apply.aggregate": 0.02,
  "transform.apply.bin": 0.02,
  "transform.apply.window": 0.02,
  "transform.apply.joinaggregate": 0.02,
  "transform.apply.regression": 0.02,
  "transform.apply.density": 0.02,
  "transform.apply.flatten": 0.015,
  "transform.apply.impute": 0.015,
  "transform.apply.extent": 0.01,
};
const NON_PIPELINE_TRANSFORM_PENALTY = {
  "transform.apply.sort": -0.01,
  "transform.apply.stack": -0.01,
  "transform.apply.timeUnit": -0.01,
};
const COOCCURRENCE_GEOMEAN_EPS = 1e-6;
const COLLISION_BUCKET_CACHE = new WeakMap();

function normalizePair(a, b) {
  const first = toToken(a);
  const second = toToken(b);
  if (!first || !second) return "";
  return first <= second ? `${first}||${second}` : `${second}||${first}`;
}

// hashFnv1a — numeric variant (returns unsigned int, used as PRNG seed for mulberry32)
function hashFnv1a(raw) {
  const text = String(raw || "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function clampUnitInterval(value) {
  const token = Number(value);
  if (!Number.isFinite(token)) return 0;
  if (token < 0) return 0;
  if (token > 1) return 1;
  return token;
}

function geometricMean(values, eps = COOCCURRENCE_GEOMEAN_EPS) {
  const safe = Array.isArray(values) ? values.map((v) => clampUnitInterval(v)) : [];
  if (safe.length === 0) return 0;
  const safeEps = Math.max(1e-12, Math.min(Number(eps) || COOCCURRENCE_GEOMEAN_EPS, 1));
  let logSum = 0;
  for (let i = 0; i < safe.length; i += 1) {
    logSum += Math.log(Math.max(safe[i], safeEps));
  }
  return Math.exp(logSum / safe.length);
}

function mapValue(mapping, raw) {
  const token = String(raw || "").trim();
  if (!token) return token;
  const lowered = token.toLowerCase();
  if (mapping && Object.prototype.hasOwnProperty.call(mapping, lowered)) {
    return String(mapping[lowered] || token);
  }
  return token;
}

function aliasSignature(aliasMaps = {}) {
  return JSON.stringify({
    position_channel_map: aliasMaps.position_channel_map || {},
    property_channel_map: aliasMaps.property_channel_map || {},
    facet_channel_map: aliasMaps.facet_channel_map || {},
    transform_op_map: aliasMaps.transform_op_map || {},
  });
}

function canonicalizeLegendTitleStyleAction(rawActionId) {
  const token = toToken(rawActionId);
  if (!token.startsWith("guide.configure.legend.")) return token;
  const tail = token.slice("guide.configure.legend.".length);
  const parts = tail.split(".").filter(Boolean);
  const globalBundleSet = new Set(["title_style", "layout"]);
  if (parts.length === 1 && globalBundleSet.has(toToken(parts[0]).toLowerCase())) {
    return `guide.configure.legend.${toToken(parts[0]).toLowerCase()}`;
  }
  const bundle = toToken(parts.slice(1).join(".")).toLowerCase();
  if (parts.length >= 2 && globalBundleSet.has(bundle)) {
    return `guide.configure.legend.${bundle}`;
  }
  return token;
}

function canonicalCollisionBuckets(graphIndex, aliasMaps = {}) {
  if (!graphIndex || typeof graphIndex !== "object") return new Map();
  const signature = aliasSignature(aliasMaps);
  const cached = COLLISION_BUCKET_CACHE.get(graphIndex);
  if (cached && cached.signature === signature && cached.map instanceof Map) {
    return cached.map;
  }
  const nodeMap =
    graphIndex && graphIndex.node_freq_by_id && typeof graphIndex.node_freq_by_id === "object"
      ? graphIndex.node_freq_by_id
      : {};
  const buckets = new Map();
  Object.keys(nodeMap).forEach((rawNodeId) => {
    const canonical = normalizeRuntimeActionId(rawNodeId, aliasMaps);
    if (!canonical) return;
    if (!buckets.has(canonical)) buckets.set(canonical, new Set());
    buckets.get(canonical).add(rawNodeId);
  });
  COLLISION_BUCKET_CACHE.set(graphIndex, { signature, map: buckets });
  return buckets;
}

export function normalizeRuntimeActionId(actionUnitId, aliasMaps = {}) {
  const positionMap = aliasMaps.position_channel_map || {};
  const propertyMap = aliasMaps.property_channel_map || {};
  const facetMap = aliasMaps.facet_channel_map || {};
  const transformMap = aliasMaps.transform_op_map || {};

  let token = toToken(actionUnitId);
  if (!token) return "";
  if (
    token.startsWith("encode.map.") &&
    !token.startsWith("encode.map.position.") &&
    !token.startsWith("encode.map.property.") &&
    !token.startsWith("encode.map.facet.")
  ) {
    const tail = String(token.split(".").slice(2).join(".") || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(positionMap, tail)) {
      token = `encode.map.position.${positionMap[tail]}`;
    } else if (Object.prototype.hasOwnProperty.call(propertyMap, tail)) {
      token = `encode.map.property.${propertyMap[tail]}`;
    } else if (Object.prototype.hasOwnProperty.call(facetMap, tail)) {
      token = `encode.map.facet.${facetMap[tail]}`;
    }
  }
  if (token.startsWith("encode.map.position.")) {
    const tail = token.slice("encode.map.position.".length);
    token = `encode.map.position.${mapValue(positionMap, tail)}`;
  } else if (token.startsWith("encode.map.property.")) {
    const tail = token.slice("encode.map.property.".length);
    token = `encode.map.property.${mapValue(propertyMap, tail)}`;
  } else if (token.startsWith("encode.map.facet.")) {
    const tail = token.slice("encode.map.facet.".length);
    token = `encode.map.facet.${mapValue(facetMap, tail)}`;
  } else if (token.startsWith("transform.apply.")) {
    const tail = token.slice("transform.apply.".length);
    token = `transform.apply.${mapValue(transformMap, tail)}`;
  }
  token = canonicalizeLegendTitleStyleAction(token);
  return token;
}

export function parseRuntimeAction(actionUnitId, aliasMaps = {}) {
  const canonical = normalizeRuntimeActionId(actionUnitId, aliasMaps);
  const out = {
    action_unit_id: toToken(actionUnitId),
    canonical_action_id: canonical,
    supported: false,
    family: "unknown",
    target: "",
  };
  if (!canonical) return out;
  if (canonical.startsWith("mark.add.")) {
    out.supported = true;
    out.family = "mark.add";
    out.target = canonical.slice("mark.add.".length);
    return out;
  }
  if (canonical.startsWith("encode.map.position.")) {
    out.supported = true;
    out.family = "encode.position";
    out.target = canonical.slice("encode.map.position.".length);
    return out;
  }
  if (canonical.startsWith("encode.map.property.")) {
    out.supported = true;
    out.family = "encode.property";
    out.target = canonical.slice("encode.map.property.".length);
    return out;
  }
  if (canonical.startsWith("encode.map.facet.")) {
    out.supported = true;
    out.family = "encode.facet";
    out.target = canonical.slice("encode.map.facet.".length);
    return out;
  }
  if (canonical.startsWith("transform.apply.")) {
    out.supported = true;
    out.family = "transform";
    out.target = canonical.slice("transform.apply.".length);
    return out;
  }
  if (canonical.startsWith("scale.configure.")) {
    out.supported = true;
    out.family = "style.scale";
    out.target = canonical.slice("scale.configure.".length).split(".")[0] || "";
    return out;
  }
  if (canonical.startsWith("guide.configure.axis.")) {
    out.supported = true;
    out.family = "style.axis";
    out.target = canonical.slice("guide.configure.axis.".length).split(".")[0] || "";
    return out;
  }
  if (canonical.startsWith("guide.configure.legend.")) {
    out.supported = true;
    out.family = "style.legend";
    out.target =
      canonical === "guide.configure.legend.title_style" || canonical === "guide.configure.legend.layout"
        ? ""
        : canonical.slice("guide.configure.legend.".length).split(".")[0] || "";
    return out;
  }
  if (canonical.startsWith("guide.add.title")) {
    out.supported = true;
    out.family = "style.title.add";
    out.target = "title";
    return out;
  }
  if (canonical.startsWith("guide.add.annotation.")) {
    out.supported = true;
    out.family = "style.annotation";
    out.target = canonical.slice("guide.add.annotation.".length).split(".")[0] || "";
    return out;
  }
  if (canonical.startsWith("guide.configure.title")) {
    out.supported = true;
    out.family = "style.title.config";
    out.target = "title";
    return out;
  }
  if (canonical.startsWith("coord.configure.")) {
    out.supported = true;
    out.family = "style.coord";
    out.target = canonical.slice("coord.configure.".length).split(".")[0] || "";
    return out;
  }
  if (canonical.startsWith("mark.configure.")) {
    out.supported = true;
    out.family = "style.mark";
    out.target = canonical.slice("mark.configure.".length).split(".")[0] || "";
    return out;
  }
  if (canonical.startsWith("style.configure.")) {
    out.supported = true;
    out.family = "style.style";
    out.target = canonical.slice("style.configure.".length).split(".")[0] || "";
    return out;
  }
  return out;
}

function markTypeFromContext(selectedMark, currentSpec) {
  const mark = currentSpec && typeof currentSpec === "object" ? currentSpec.mark : null;
  if (typeof mark === "string") return String(mark || "").trim().toLowerCase();
  if (mark && typeof mark === "object") return String(mark.type || "").trim().toLowerCase();
  const selected = toToken(selectedMark).toLowerCase();
  if (selected.startsWith("mark.add.")) return selected.slice("mark.add.".length);
  return "";
}

function encodingField(currentSpec, channel) {
  const spec = currentSpec && typeof currentSpec === "object" ? currentSpec : {};
  const encoding = spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return "";
  const cdef = encoding[channel];
  if (!cdef || typeof cdef !== "object") return "";
  return toToken(cdef.field);
}

function encodingType(currentSpec, channel) {
  const spec = currentSpec && typeof currentSpec === "object" ? currentSpec : {};
  const encoding = spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return "";
  const cdef = encoding[channel];
  if (!cdef || typeof cdef !== "object") return "";
  return toToken(cdef.type).toLowerCase();
}

function hasTemporalPositionEncoding(currentSpec) {
  return encodingType(currentSpec, "x") === "temporal" || encodingType(currentSpec, "y") === "temporal";
}

function hasFacetCandidate(currentSpec, datasetColumns) {
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  return columns.some((col) => {
    const inferred = toToken(col && col.inferred_type).toLowerCase();
    return inferred === "categorical" || inferred === "string" || inferred === "temporal";
  });
}

function lineHasSplitContext(currentSpec) {
  return Boolean(
    encodingField(currentSpec, "color") ||
      encodingField(currentSpec, "stroke") ||
      encodingField(currentSpec, "row") ||
      encodingField(currentSpec, "column") ||
      encodingField(currentSpec, "facet")
  );
}

function specHasAggregate(spec) {
  if (!spec || typeof spec !== "object") return false;
  const transforms = Array.isArray(spec.transform) ? spec.transform : [];
  if (transforms.some((t) => t && typeof t === "object" && "aggregate" in t)) return true;
  const enc = spec.encoding;
  if (enc && typeof enc === "object") {
    for (const chDef of Object.values(enc)) {
      if (chDef && typeof chDef === "object" && chDef.aggregate) return true;
    }
  }
  return false;
}

function hasComposition(currentSpec) {
  const spec = currentSpec && typeof currentSpec === "object" ? currentSpec : {};
  return Boolean(spec.layer || spec.hconcat || spec.vconcat || spec.concat || spec.facet);
}

function allowedForScope(parsed, scope) {
  const family = toToken(parsed && parsed.family);
  const recommendationScope = toToken(scope).toLowerCase() || "both";
  if (!family) return false;
  const rowScope = rowScopeForFamily(family);
  if (recommendationScope === "encoding_only") return rowScope === "encoding_only";
  if (recommendationScope === "transform_scale_only") return rowScope === "transform_scale_only";
  if (recommendationScope === "style_only") return rowScope === "style_only";
  if (recommendationScope === "design_only") {
    return rowScope === "encoding_only" || rowScope === "transform_scale_only";
  }
  return true;
}

function rowScopeForFamily(family) {
  const token = toToken(family);
  if (token === "style.scale") return "transform_scale_only";
  if (token.startsWith("style.")) return "style_only";
  if (token === "encode.position" || token === "encode.property" || token === "encode.facet") return "encoding_only";
  return "transform_scale_only";
}

function scopeAcceptsRow(scope, rowScope) {
  const recommendationScope = toToken(scope).toLowerCase() || "both";
  if (recommendationScope === "both") return true;
  if (recommendationScope === "style_only") return rowScope === "style_only";
  if (recommendationScope === "encoding_only") return rowScope === "encoding_only";
  if (recommendationScope === "transform_scale_only") return rowScope === "transform_scale_only";
  if (recommendationScope === "design_only") {
    return rowScope === "encoding_only" || rowScope === "transform_scale_only";
  }
  return true;
}

function canonicalActionAnchors(rawAnchors, aliasMaps, recommendationScope, policyConstants) {
  const integrated = new Set(
    Array.isArray(policyConstants && policyConstants.encode_integrated_transform_ids)
      ? policyConstants.encode_integrated_transform_ids.map((id) => toToken(id))
      : []
  );
  const anchors = new Set();
  const input = Array.isArray(rawAnchors) ? rawAnchors : [];
  input.forEach((member) => {
    const canonical = normalizeRuntimeActionId(member, aliasMaps);
    if (!canonical) return;
    if (canonical.startsWith(DATASET_PREFIX)) return;
    if (canonical.startsWith(MARK_PREFIX)) return;
    if (canonical.endsWith(".unknown")) return;
    if (integrated.has(canonical)) return;
    const parsed = parseRuntimeAction(canonical, aliasMaps);
    if (!parsed.supported) return;
    if (!scopeAcceptsRow(recommendationScope, rowScopeForFamily(parsed.family))) return;
    anchors.add(canonical);
  });
  return anchors;
}

function contextuallyApplicable(parsed, context) {
  const family = toToken(parsed && parsed.family);
  const target = toToken(parsed && parsed.target);
  const currentSpec = context.current_spec && typeof context.current_spec === "object" ? context.current_spec : {};
  const recommendationScope = toToken(context.recommendation_scope || "both").toLowerCase() || "both";
  const markType = markTypeFromContext(context.selected_mark, currentSpec);
  const hasX = Boolean(encodingField(currentSpec, "x"));
  const hasY = Boolean(encodingField(currentSpec, "y"));
  const hasXY = hasX && hasY;
  const lineLike = markType === "line" || markType === "trail";
  const areaLike = markType === "area";
  const continuousMark = lineLike || areaLike;
  const allowNonEncodingWithoutXY =
    recommendationScope === "style_only" ||
    recommendationScope === "transform_scale_only" ||
    recommendationScope === "design_only" ||
    recommendationScope === "both";

  if (continuousMark && !hasXY) {
    // Match Python contextual bootstrap behavior: keep x/y first for line/trail/area,
    // but do not collapse non-positional encoding candidates.
    if (family === "encode.position" && (target === "x" || target === "y")) {
      return true;
    }
    if (family === "encode.position") {
      return false;
    }
    if (family.startsWith("encode.") && family !== "encode.property" && family !== "encode.facet") {
      return false;
    }
    if (!family.startsWith("encode.")) {
      return allowNonEncodingWithoutXY;
    }
  }

  if (POSITIONAL_BOOTSTRAP_MARKS.has(markType) && !hasXY) {
    if (family === "encode.position" && (target === "x" || target === "y")) {
      if (target === "x" && hasX) return false;
      if (target === "y" && hasY) return false;
      return true;
    }
    if (family === "encode.position") {
      return false;
    }
    if (!family.startsWith("encode.")) {
      return allowNonEncodingWithoutXY;
    }
  }

  if (family === "encode.position") {
    if (SECONDARY_POSITION_CHANNELS.has(target)) {
      const primary = PRIMARY_BY_SECONDARY_CHANNEL[target] || "";
      if (!primary || !encodingField(currentSpec, primary)) return false;
      if (markType && !RANGED_MARK_TYPES.has(markType)) return false;
    }
    if (
      (target === "longitude" || target === "latitude" || target === "longitude2" || target === "latitude2") &&
      toToken(context.dataset_type).toLowerCase() !== "dataset.type.geospatial"
    ) {
      return false;
    }
    if ((target === "theta" || target === "theta2" || target === "radius" || target === "radius2") && markType && markType !== "arc") {
      return false;
    }
    return true;
  }

  if (family === "encode.property") {
    const targetLower = target.toLowerCase();
    if (targetLower === "url" || targetLower === "href" || targetLower === "description") return false;
    // Area: suppress text, size, shape, strokeDash, strokeWidth (fill-based mark)
    if (
      areaLike &&
      (targetLower === "text" || targetLower === "size" || targetLower === "shape" ||
       targetLower === "strokedash" || targetLower === "strokewidth")
    ) {
      return false;
    }
    if (continuousMark && targetLower === "angle") return false;
    if (
      (
        targetLower === "xoffset" ||
        targetLower === "xerror" ||
        targetLower === "xerror2" ||
        targetLower === "yoffset" ||
        targetLower === "yerror" ||
        targetLower === "yerror2"
      ) &&
      markType !== "errorbar" &&
      markType !== "errorband"
    ) {
      return false;
    }
    if (lineLike && (target === "fill" || target === "fillOpacity" || target === "text")) return false;
    if (target === "text" && markType && markType !== "text") return false;
    if (lineLike && (target === "detail" || target === "strokeDash" || target === "shape") && !lineHasSplitContext(currentSpec)) {
      return false;
    }
    if (target === "detail") {
      // arc/boxplot/errorbar/errorband: always suppress
      if (markType === "arc" || markType === "boxplot" || markType === "errorbar" || markType === "errorband") {
        return false;
      }
      // line/trail: already gated above (split context)
      // area: allowed (stacked grouping use-case)
      // all other marks: only meaningful in aggregate views
      if (markType && markType !== "line" && markType !== "trail" && markType !== "area") {
        if (!specHasAggregate(currentSpec)) return false;
      }
    }
    // Area & line/trail: suppress opacity without split context (multiple series needed)
    if (continuousMark && target === "opacity" && !lineHasSplitContext(currentSpec)) {
      return false;
    }
    return true;
  }

  if (family === "encode.facet") {
    const hasRow = Boolean(encodingField(currentSpec, "row"));
    const hasColumn = Boolean(encodingField(currentSpec, "column"));
    const hasFacet = Boolean(encodingField(currentSpec, "facet"));
    if (hasRow || hasColumn || hasFacet) return false;
    return hasFacetCandidate(currentSpec, context.dataset_columns);
  }

  if (family === "transform") {
    const op = target.toLowerCase();
    if (op === "timeunit") {
      return hasTemporalPositionEncoding(currentSpec);
    }
    if (op === "regression") {
      // Regression requires x and y to be encoded, with y quantitative
      // (x may be quantitative or temporal). Without this check an ordinal/
      // nominal y produces a broken dual-axis layered spec.
      const xField = encodingField(currentSpec, "x");
      const yField = encodingField(currentSpec, "y");
      if (!xField || !yField) return false;
      const yType = encodingType(currentSpec, "y");
      if (yType && yType !== "quantitative") return false;
      return true;
    }
    if (op === "density") {
      if (markType === "arc" || markType === "errorbar" || markType === "errorband" || markType === "boxplot") {
        return false;
      }
      const numericCount = (context.dataset_columns || []).filter((col) => {
        const t = toToken(col && col.inferred_type).toLowerCase();
        return t === "numeric" || t === "integer" || t === "float" || t === "double" || t === "quantitative" || t === "number";
      }).length;
      return numericCount >= 1;
    }
    if (op === "stack") {
      if (markType !== "bar" && markType !== "area" && markType !== "arc") return false;
      return Boolean(encodingField(currentSpec, "x") || encodingField(currentSpec, "y"));
    }
    return true;
  }

  // Suppress axis style cards when axis is disabled (axis: false)
  if (family === "style.axis") {
    const canonical = toToken(parsed && parsed.canonical_action_id);
    if (canonical.endsWith(".visibility")) return true;
    const enc = currentSpec.encoding && typeof currentSpec.encoding === "object" ? currentSpec.encoding : {};
    const chDef = enc[target] && typeof enc[target] === "object" ? enc[target] : null;
    if (chDef && chDef.axis === false) return false;
    return true;
  }

  return true;
}

function transformScoreAdjustment(canonicalActionId, recommenderConstants) {
  const token = toToken(canonicalActionId);
  if (!token.startsWith("transform.apply.")) return 0;
  const lower = token.toLowerCase();
  const nonPipeline = recommenderConstants && recommenderConstants.non_pipeline_transform_penalty
    ? recommenderConstants.non_pipeline_transform_penalty
    : NON_PIPELINE_TRANSFORM_PENALTY;
  if (Object.prototype.hasOwnProperty.call(nonPipeline, lower)) {
    return Number(nonPipeline[lower]) || 0;
  }
  const pipeline = recommenderConstants && recommenderConstants.pipeline_transform_bonus
    ? recommenderConstants.pipeline_transform_bonus
    : PIPELINE_TRANSFORM_BONUS;
  return Number(pipeline[token]) || Number(pipeline[lower]) || 0;
}

function contextualScoreAdjustment(parsed, context) {
  // All contextual score adjustments removed per user request.
  // Recommendation order is now determined solely by graph frequency
  // and topological level scores.
  return 0;
}

function pairCount(graphIndex, a, b, aliasMaps = {}) {
  if (!graphIndex || typeof graphIndex !== "object") return 0;
  const pairWeight = graphIndex.pair_weight && typeof graphIndex.pair_weight === "object" ? graphIndex.pair_weight : {};
  const buckets = canonicalCollisionBuckets(graphIndex, aliasMaps);
  const left = buckets.get(toToken(a)) || new Set([toToken(a)]);
  const right = buckets.get(toToken(b)) || new Set([toToken(b)]);
  let total = 0;
  left.forEach((leftId) => {
    right.forEach((rightId) => {
      const key = normalizePair(leftId, rightId);
      if (!key) return;
      const value = Number(pairWeight[key]);
      if (Number.isFinite(value)) total += value;
    });
  });
  return total;
}

function nodeFrequency(graphIndex, nodeId, aliasMaps = {}) {
  if (!graphIndex || typeof graphIndex !== "object") return 0;
  const map = graphIndex.node_freq_by_id && typeof graphIndex.node_freq_by_id === "object" ? graphIndex.node_freq_by_id : {};
  const buckets = canonicalCollisionBuckets(graphIndex, aliasMaps);
  const rawIds = buckets.get(toToken(nodeId)) || new Set([toToken(nodeId)]);
  let total = 0;
  rawIds.forEach((rawId) => {
    const value = Number(map[rawId]);
    if (Number.isFinite(value)) total += value;
  });
  return total;
}

function candidateUniverse(graphIndex, aliasMaps, policyConstants) {
  const output = [];
  const nodeMap = graphIndex && graphIndex.node_freq_by_id && typeof graphIndex.node_freq_by_id === "object"
    ? graphIndex.node_freq_by_id
    : {};
  const integrated = new Set(
    Array.isArray(policyConstants && policyConstants.encode_integrated_transform_ids)
      ? policyConstants.encode_integrated_transform_ids.map((id) => toToken(id))
      : []
  );
  Object.keys(nodeMap).forEach((rawNodeId) => {
    const canonical = normalizeRuntimeActionId(rawNodeId, aliasMaps);
    if (!canonical) return;
    if (canonical.endsWith(".unknown")) return;
    if (canonical.startsWith(DATASET_PREFIX)) return;
    if (canonical.startsWith(MARK_PREFIX)) return;
    if (integrated.has(canonical)) return;
    if (!canonical.startsWith(ENCODE_PREFIX) && !canonical.startsWith("transform.apply.") &&
        !canonical.startsWith("scale.configure.") &&
        !canonical.startsWith("guide.configure.") &&
        !canonical.startsWith("guide.add.annotation.") &&
        !canonical.startsWith("guide.add.title") &&
        !canonical.startsWith("coord.configure.") &&
        !canonical.startsWith("mark.configure.") &&
        !canonical.startsWith("style.configure.")) {
      return;
    }
    const parsed = parseRuntimeAction(canonical, aliasMaps);
    if (!parsed.supported) return;
    output.push(canonical);
  });
  return Array.from(new Set(output));
}

function buildTopItems(scored, limit = 20) {
  return scored.slice(0, limit).map((item) => ({
    id: item.canonical_action_id,
    kind: "node",
    members: [item.canonical_action_id],
    score: item.score,
    explain: item.explain,
  }));
}

export function recommendNextRuntime({
  context = {},
  graphIndex = {},
  aliasMaps = {},
  policyConstants = {},
  recommenderConstants = {},
} = {}) {
  const recommendationScope = toToken(context.recommendation_scope || "both").toLowerCase() || "both";
  const recommendationMode = toToken(context.recommendation_mode || "one_step").toLowerCase() || "one_step";
  const selectedMarkAnchor = normalizeRuntimeActionId(context.selected_mark, aliasMaps);
  const scopedSelectedMembers = canonicalActionAnchors(
    context.anchors,
    aliasMaps,
    recommendationScope,
    policyConstants
  );
  const selectedCanonical = canonicalActionAnchors(
    context.anchors,
    aliasMaps,
    "both",
    policyConstants
  );
  if (selectedMarkAnchor) selectedCanonical.add(selectedMarkAnchor);

  const anchorsForScore = new Set();
  if (selectedMarkAnchor) anchorsForScore.add(selectedMarkAnchor);
  scopedSelectedMembers.forEach((anchor) => anchorsForScore.add(anchor));

  const universe = candidateUniverse(graphIndex, aliasMaps, policyConstants);
  const scored = [];
  universe.forEach((canonical) => {
    const parsed = parseRuntimeAction(canonical, aliasMaps);
    if (!parsed.supported) return;
    if (!allowedForScope(parsed, recommendationScope)) return;
    if (!contextuallyApplicable(parsed, context)) return;
    if (selectedCanonical.has(canonical) && !REPEATABLE_ACTION_IDS.has(canonical)) return;

    const candidateFreq = Math.max(1, nodeFrequency(graphIndex, canonical, aliasMaps));
    let score = 0;
    const explain = {};
    const values = [];
    anchorsForScore.forEach((anchor) => {
      const anchorFreq = nodeFrequency(graphIndex, anchor, aliasMaps);
      const cooccurrence = pairCount(graphIndex, anchor, canonical, aliasMaps);
      const sourceRatio = anchorFreq <= 0 ? 0 : cooccurrence / anchorFreq;
      const targetRatio = cooccurrence / candidateFreq;
      explain[anchor] = sourceRatio;
      values.push(sourceRatio);
      values.push(targetRatio);
    });
    score = geometricMean(values);
    score += transformScoreAdjustment(canonical, recommenderConstants);
    score += contextualScoreAdjustment(parsed, context);
    scored.push({
      canonical_action_id: canonical,
      score,
      explain,
      family: parsed.family,
    });
  });

  scored.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    const freqRight = nodeFrequency(graphIndex, right.canonical_action_id, aliasMaps);
    const freqLeft = nodeFrequency(graphIndex, left.canonical_action_id, aliasMaps);
    if (freqRight !== freqLeft) return freqRight - freqLeft;
    return left.canonical_action_id.localeCompare(right.canonical_action_id);
  });

  const activeMarkType = markTypeFromContext(
    context && context.selected_mark,
    context && context.current_spec && typeof context.current_spec === "object" ? context.current_spec : {}
  );
  const orderCandidateId = "encode.map.property.order";
  const orderIndex = scored.findIndex((item) => item.canonical_action_id === orderCandidateId);
  if (orderIndex >= 0) {
    if ((activeMarkType === "line" || activeMarkType === "trail") && orderIndex > 3) {
      const [orderCandidate] = scored.splice(orderIndex, 1);
      scored.splice(3, 0, orderCandidate);
    } else if (activeMarkType === "area" && orderIndex > 4) {
      const [orderCandidate] = scored.splice(orderIndex, 1);
      scored.splice(4, 0, orderCandidate);
    }
  }
  const sizeCandidateIndex = scored.findIndex((item) => item.canonical_action_id === "encode.map.property.size");
  const orderCandidateIndex = scored.findIndex((item) => item.canonical_action_id === orderCandidateId);
  if (sizeCandidateIndex >= 0 && orderCandidateIndex >= 0 && orderCandidateIndex === sizeCandidateIndex + 1 && sizeCandidateIndex <= 3) {
    const [orderCandidate] = scored.splice(orderCandidateIndex, 1);
    scored.splice(sizeCandidateIndex, 0, orderCandidate);
  }

  // Line/trail: promote strokeWidth and strokeDash when split context exists
  // (these are the primary visual differentiators for multi-series lines)
  if (activeMarkType === "line" || activeMarkType === "trail") {
    const currentSpec = context && context.current_spec && typeof context.current_spec === "object" ? context.current_spec : {};
    const hasSplit = lineHasSplitContext(currentSpec);
    if (hasSplit) {
      // Insert strokeWidth at position 3 (within top-5 visible cards)
      const strokeWidthIdx = scored.findIndex((item) => item.canonical_action_id === "encode.map.property.strokeWidth");
      if (strokeWidthIdx >= 0 && strokeWidthIdx > 3) {
        const [swCandidate] = scored.splice(strokeWidthIdx, 1);
        scored.splice(3, 0, swCandidate);
      }
      // Insert strokeDash right after strokeWidth
      const strokeDashIdx = scored.findIndex((item) => item.canonical_action_id === "encode.map.property.strokeDash");
      if (strokeDashIdx >= 0 && strokeDashIdx > 4) {
        const [sdCandidate] = scored.splice(strokeDashIdx, 1);
        scored.splice(4, 0, sdCandidate);
      }
    }
  }

  const preItems = buildTopItems(scored, 20);
  const trajectoryMetaById = {};
  let mergedTop5 = preItems.slice(0, 5);
  if (recommendationMode === "agent") {
    const agentItems = buildAgentTrajectoriesRuntime({
      scored,
      context: { ...context },
      scope: recommendationScope,
      pairCount: (left, right) => pairCount(graphIndex, left, right, aliasMaps),
      hashFn: hashFnv1a,
    });
    if (agentItems.length > 0) {
      mergedTop5 = agentItems.map((item) => ({
        id: item.id,
        kind: item.kind,
        members: item.members,
        score: item.score,
        explain: item.explain,
      }));
      agentItems.forEach((item) => {
        if (item && item.trajectory_meta) {
          trajectoryMetaById[item.id] = item.trajectory_meta;
        }
      });
    }
  }
  return {
    recommendation_scope: recommendationScope,
    premerge_top20: preItems,
    merged_top5: mergedTop5,
    trajectory_meta_by_id: trajectoryMetaById,
    trajectory_pool_size: mergedTop5.length,
    trajectory_dedup_count: 0,
    sampled_option_ids: mergedTop5.map((item) => String(item.id || "")),
    local_recommended: true,
  };
}

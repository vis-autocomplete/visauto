import { toToken } from "./dataset_profile_core.js";
import { getJsonPointerValue, setJsonPointerValue } from "../json_pointer.js";
import { deepClone } from "./dataset_profile_core.js";
import { parseRuntimeAction } from "./recommender_core.js";
import {
  inferTypeToken,
  normalizeVegaLiteTypeToken,
  inferScaleMappingType,
  syncAxisScaleNiceDefault,
  isQuantitativeInferredType,
  makePendingInput,
  forEachSpecNode,
  firstAxisEncodingDef,
  isBinnedAxisDef,
  hashStable,
  SHAPE_RANGE_DEFAULT,
} from "./materialize_style.js";

// deepClone imported from dataset_profile_core.js
const cloneValue = deepClone;

const ENCODE_TRANSFORM_CHANNELS = new Set(["x", "y", "theta", "radius", "radius2", "color", "size", "opacity"]);
const LINE_LIKE_MARKS = new Set(["line", "trail", "area"]);
const POSITION_COLOR_CHANNELS = new Set(["x", "y", "color"]);
const ENCODE_PROPERTY_FIXED_CHANNELS = new Set([
  "color",
  "fill",
  "stroke",
  "opacity",
  "fillOpacity",
  "size",
  "shape",
  "strokeWidth",
  "strokeDash",
  "radius",
  "radius2",
]);

export function isBinnedChannelDef(channelDef) {
  if (!channelDef || typeof channelDef !== "object") return false;
  const binNode = channelDef.bin;
  return (
    (binNode && typeof binNode === "object") ||
    binNode === true ||
    toToken(binNode).toLowerCase() === "binned"
  );
}

function rowValueKey(value) {
  try {
    return JSON.stringify(value);
  } catch (_) {
    return String(value);
  }
}

function barChannelHasManyValuesPerKey(spec, channel) {
  const token = toToken(channel).toLowerCase();
  if (token !== "x" && token !== "y") return false;
  const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return false;
  const opposite = token === "x" ? "y" : "x";
  const channelDef = encoding[token];
  const oppositeDef = encoding[opposite];
  if (!channelDef || typeof channelDef !== "object" || !oppositeDef || typeof oppositeDef !== "object") return false;
  if (isBinnedChannelDef(oppositeDef)) return true;

  const valueField = toToken(channelDef.field);
  const keyField = toToken(oppositeDef.field);
  if (!valueField || !keyField) return false;
  const rows = datasetRowsFromSpec(spec);
  if (!rows.length) return false;

  const valuesByKey = new Map();
  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx];
    if (!row || typeof row !== "object") continue;
    const keyRaw = row[keyField];
    const valueRaw = row[valueField];
    if (keyRaw === null || keyRaw === undefined || valueRaw === null || valueRaw === undefined) continue;
    if (!toToken(keyRaw) || !toToken(valueRaw)) continue;
    const key = rowValueKey(keyRaw);
    const valueKey = rowValueKey(valueRaw);
    if (!valuesByKey.has(key)) {
      valuesByKey.set(key, new Set([valueKey]));
      continue;
    }
    const bucket = valuesByKey.get(key);
    bucket.add(valueKey);
    if (bucket.size >= 2) return true;
  }
  return false;
}

export function pickField(columns, preferredTypes = []) {
  const byType = (typeToken) => columns.find((col) => col.inferred_type === typeToken);
  for (let index = 0; index < preferredTypes.length; index += 1) {
    const found = byType(preferredTypes[index]);
    if (found) return found;
  }
  return columns[0] || null;
}

function excludedFieldNamesForPositionColorDefaults(spec, targetChannel) {
  const excluded = new Set();
  const token = toToken(targetChannel).toLowerCase();
  if (!POSITION_COLOR_CHANNELS.has(token)) return excluded;
  const encoding = ensureEncoding(spec);
  POSITION_COLOR_CHANNELS.forEach((channel) => {
    if (channel === token) return;
    const cdef = encoding[channel];
    const field = toToken(cdef && typeof cdef === "object" ? cdef.field : "");
    if (!field) return;
    excluded.add(field.toLowerCase());
  });
  return excluded;
}

function pickFieldWithExclusions(
  columns,
  preferredTypes = [],
  excludedNames = new Set(),
  { allowExcludedFallback = false } = {}
) {
  const excluded = excludedNames instanceof Set ? excludedNames : new Set();
  const byType = (typeToken) =>
    columns.find((col) => {
      if (!col || typeof col !== "object") return false;
      if (col.inferred_type !== typeToken) return false;
      const name = toToken(col.name).toLowerCase();
      return !excluded.has(name);
    });
  for (let index = 0; index < preferredTypes.length; index += 1) {
    const found = byType(preferredTypes[index]);
    if (found) return found;
  }
  const anyAllowed = columns.find((col) => {
    if (!col || typeof col !== "object") return false;
    const name = toToken(col.name).toLowerCase();
    return !excluded.has(name);
  });
  if (anyAllowed) return anyAllowed;
  if (!allowExcludedFallback) return null;
  return pickField(columns, preferredTypes);
}

function positiveFiniteNumber(raw) {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function currentBarWidthCandidate(spec, sizeDef) {
  if (sizeDef && typeof sizeDef === "object") {
    const encodedValue = positiveFiniteNumber(sizeDef.value);
    if (encodedValue !== null) return encodedValue;
  }

  const mark = spec && typeof spec === "object" ? spec.mark : null;
  if (mark && typeof mark === "object") {
    const markWidth = positiveFiniteNumber(mark.width);
    if (markWidth !== null) return markWidth;
    const markSize = positiveFiniteNumber(mark.size);
    if (markSize !== null) return markSize;
  }

  const barConfig =
    spec && spec.config && spec.config.bar && typeof spec.config.bar === "object" ? spec.config.bar : null;
  if (barConfig) {
    const discreteBandSize = positiveFiniteNumber(barConfig.discreteBandSize);
    if (discreteBandSize !== null) return discreteBandSize;
    const continuousBandSize = positiveFiniteNumber(barConfig.continuousBandSize);
    if (continuousBandSize !== null) return continuousBandSize;
    const minBandSize = positiveFiniteNumber(barConfig.minBandSize);
    if (minBandSize !== null) return minBandSize;
  }

  const widthNode = spec && typeof spec === "object" ? spec.width : null;
  if (widthNode && typeof widthNode === "object") {
    const step = positiveFiniteNumber(widthNode.step);
    if (step !== null) return step;
  }

  return 36;
}

function defaultFixedBarSizeValue(spec, sizeDef) {
  const currentWidth = currentBarWidthCandidate(spec, sizeDef);
  let defaultSize = Math.round(currentWidth * 0.9);
  if (defaultSize >= currentWidth && currentWidth > 1) {
    defaultSize = Math.floor(currentWidth) - 1;
  }
  return Math.max(1, Math.min(400, defaultSize));
}

export function fieldChoices(columns, maxCount = 64) {
  return columns.slice(0, maxCount).map((col) => ({
    label: col.name,
    value: col.name,
  }));
}

export function ensureEncoding(spec) {
  if (!spec.encoding || typeof spec.encoding !== "object") {
    spec.encoding = {};
  }
  return spec.encoding;
}

export function ensureObject(root, pointer) {
  const existing = getJsonPointerValue(root, pointer);
  if (existing && typeof existing === "object" && !Array.isArray(existing)) {
    return existing;
  }
  setJsonPointerValue(root, pointer, {});
  return getJsonPointerValue(root, pointer);
}

function datasetRowsFromSpec(spec) {
  const rows = spec && spec.data && Array.isArray(spec.data.values) ? spec.data.values : [];
  return rows.filter((row) => row && typeof row === "object");
}

export function domainValuesForField(spec, fieldName, limit = 64) {
  const rows = datasetRowsFromSpec(spec);
  const out = [];
  const seen = new Set();
  const key = toToken(fieldName);
  if (!key) return out;
  for (let i = 0; i < rows.length; i += 1) {
    const raw = rows[i][key];
    if (raw === undefined || raw === null || String(raw).trim() === "") continue;
    const token = String(raw);
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(raw);
    if (out.length >= limit) break;
  }
  return out;
}

export function numericDomainFromField(spec, fieldName) {
  const values = domainValuesForField(spec, fieldName, 256)
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item));
  if (!values.length) return null;
  let min = values[0];
  let max = values[0];
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  return [min, max];
}

function integerLikeNumber(value) {
  return Number.isFinite(value) && Math.abs(value - Math.round(value)) < 1e-9;
}

export function paddedNumericSliderBounds(observedDomain, currentDomain = null) {
  const observedMin = Array.isArray(observedDomain) && observedDomain.length >= 2 ? Number(observedDomain[0]) : NaN;
  const observedMax = Array.isArray(observedDomain) && observedDomain.length >= 2 ? Number(observedDomain[1]) : NaN;
  const currentMin = Array.isArray(currentDomain) && currentDomain.length >= 2 ? Number(currentDomain[0]) : NaN;
  const currentMax = Array.isArray(currentDomain) && currentDomain.length >= 2 ? Number(currentDomain[1]) : NaN;
  const baseMin = Number.isFinite(observedMin) ? observedMin : (Number.isFinite(currentMin) ? currentMin : 0);
  const baseMax = Number.isFinite(observedMax) ? observedMax : (Number.isFinite(currentMax) ? currentMax : baseMin + 1);
  const orderedBaseMin = Math.min(baseMin, baseMax);
  const orderedBaseMax = Math.max(baseMin, baseMax);
  const baseSpan = orderedBaseMax - orderedBaseMin;
  const magnitude = Math.max(Math.abs(orderedBaseMin), Math.abs(orderedBaseMax), 1);
  let padding = baseSpan > 0 ? baseSpan * 0.5 : Math.max(magnitude * 0.5, 1);
  if (!Number.isFinite(padding) || padding <= 0) padding = 1;
  let sliderMin = orderedBaseMin - padding;
  let sliderMax = orderedBaseMax + padding;
  if (Number.isFinite(currentMin)) sliderMin = Math.min(sliderMin, currentMin);
  if (Number.isFinite(currentMax)) sliderMax = Math.max(sliderMax, currentMax);
  const shouldRoundOutward =
    integerLikeNumber(orderedBaseMin) &&
    integerLikeNumber(orderedBaseMax) &&
    (!Number.isFinite(currentMin) || integerLikeNumber(currentMin)) &&
    (!Number.isFinite(currentMax) || integerLikeNumber(currentMax));
  if (shouldRoundOutward) {
    sliderMin = Math.floor(sliderMin);
    sliderMax = Math.ceil(sliderMax);
  }
  if (!(sliderMax > sliderMin)) {
    sliderMax = sliderMin + (shouldRoundOutward ? 1 : Math.max(magnitude * 0.5, 1));
  }
  const sliderSpan = sliderMax - sliderMin;
  const step = shouldRoundOutward ? Math.max(1, Math.round(sliderSpan / 200) || 1) : Math.max(sliderSpan / 200, 0.01);
  return {
    minValue: sliderMin,
    maxValue: sliderMax,
    step,
  };
}

export function temporalDomainFromField(spec, fieldName) {
  const values = domainValuesForField(spec, fieldName, 512);
  if (!Array.isArray(values) || values.length === 0) return [];
  const pairs = values
    .map((raw) => {
      const token = String(raw || "").trim();
      if (!token) return null;
      const dt = new Date(token);
      if (Number.isNaN(dt.getTime())) return null;
      return { raw: token, time: dt.getTime() };
    })
    .filter(Boolean);
  if (pairs.length === 0) return [];
  pairs.sort((a, b) => a.time - b.time);
  const out = [];
  const seen = new Set();
  for (let i = 0; i < pairs.length; i += 1) {
    const key = String(pairs[i].raw);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pairs[i].raw);
  }
  return out;
}

function formatTemporalSliderValue(time, sampleRaw = "") {
  const date = new Date(Number(time));
  if (Number.isNaN(date.getTime())) return "";
  const sample = String(sampleRaw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(sample)) return date.toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}$/.test(sample)) return date.toISOString().slice(0, 7);
  if (/^\d{4}$/.test(sample)) return date.toISOString().slice(0, 4);
  return date.toISOString();
}

export function paddedTemporalSliderChoices(temporalValues) {
  const values = Array.isArray(temporalValues) ? temporalValues : [];
  const pairs = values
    .map((raw) => {
      const token = String(raw || "").trim();
      if (!token) return null;
      const dt = new Date(token);
      if (Number.isNaN(dt.getTime())) return null;
      return { raw: token, time: dt.getTime() };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
  if (pairs.length === 0) {
    return ["1970-01-01", "1970-01-02"];
  }
  const sampleRaw = pairs[0].raw;
  const intervals = [];
  for (let index = 1; index < pairs.length; index += 1) {
    const delta = pairs[index].time - pairs[index - 1].time;
    if (delta > 0) intervals.push(delta);
  }
  intervals.sort((a, b) => a - b);
  const stepMs = intervals.length > 0 ? intervals[Math.floor(intervals.length / 2)] : 24 * 60 * 60 * 1000;
  const paddingSteps = Math.max(2, Math.ceil(Math.max(1, pairs.length - 1) * 0.5));
  const timeMap = new Map();
  for (let index = paddingSteps; index >= 1; index -= 1) {
    const time = pairs[0].time - stepMs * index;
    timeMap.set(time, formatTemporalSliderValue(time, sampleRaw));
  }
  for (let index = 0; index < pairs.length; index += 1) {
    timeMap.set(pairs[index].time, pairs[index].raw);
  }
  for (let index = 1; index <= paddingSteps; index += 1) {
    const time = pairs[pairs.length - 1].time + stepMs * index;
    timeMap.set(time, formatTemporalSliderValue(time, sampleRaw));
  }
  return Array.from(timeMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);
}

export function defaultChartTitle(spec) {
  const mark = spec && spec.mark;
  const markToken =
    typeof mark === "string"
      ? toToken(mark)
      : mark && typeof mark === "object"
        ? toToken(mark.type)
        : "Chart";
  const xField = toToken(spec && spec.encoding && spec.encoding.x && spec.encoding.x.field);
  const yField = toToken(spec && spec.encoding && spec.encoding.y && spec.encoding.y.field);
  if (xField && yField) {
    return `${xField} vs ${yField} (${markToken ? `${markToken[0].toUpperCase()}${markToken.slice(1)}` : "Chart"})`;
  }
  return "Chart title";
}

export function markTypeTokenFromSpec(spec) {
  if (!spec || typeof spec !== "object") return "";
  const mark = spec.mark;
  if (typeof mark === "string") return toToken(mark).toLowerCase();
  if (mark && typeof mark === "object") return toToken(mark.type).toLowerCase();
  return "";
}

export function inferVegaLiteTypeForField(columns, fieldName) {
  const token = toToken(fieldName);
  if (!token) return "unknown";
  const lowered = token.toLowerCase();
  const exact = columns.find((col) => toToken(col && col.name) === token);
  if (exact) return normalizeVegaLiteTypeToken(inferTypeToken(exact.inferred_type));
  const folded = columns.find((col) => toToken(col && col.name).toLowerCase() === lowered);
  if (folded) return normalizeVegaLiteTypeToken(inferTypeToken(folded.inferred_type));
  return "unknown";
}

export function transformSourceType(columns, fieldName) {
  const inferred = inferVegaLiteTypeForField(columns, fieldName);
  return inferred === "unknown" ? "nominal" : inferred;
}

function appendEncodingSemanticPending(pendingList, {
  optionId,
  actionId,
  suffix,
  kind,
  semanticKey,
  targetPointer,
  choices = [],
  defaultValue = null,
  uiWidget = null,
  minValue = null,
  maxValue = null,
  step = null,
}) {
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}::${actionId}::${suffix}`,
      actionUnitId: actionId,
      kind,
      targetPointer,
      required: false,
      choices,
      defaultValue,
      status: defaultValue === null || defaultValue === undefined ? "pending" : "default",
      applyMode: "encoding_semantic",
      semanticKey,
      uiWidget,
      minValue,
      maxValue,
      step,
    })
  );
}

function defaultEncodeAggregateOp(markToken, channel) {
  const mark = toToken(markToken).toLowerCase();
  const token = toToken(channel).toLowerCase();
  if ((token === "theta" || token === "radius" || token === "radius2") && mark === "arc") return "sum";
  if (token === "y") return "sum";
  return "mean";
}

function quantitativeBinnedOppositeSourceField(spec, channel) {
  const channelToken = toToken(channel).toLowerCase();
  if (channelToken !== "x" && channelToken !== "y") return "";
  const encoding = ensureEncoding(spec);
  const opposite = channelToken === "x" ? "y" : "x";
  const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
  if (!oppositeDef || !isBinnedChannelDef(oppositeDef)) return "";
  if (normalizeVegaLiteTypeToken(oppositeDef.type) !== "quantitative") return "";
  return toToken(oppositeDef.field);
}

function barBinnedOppositeSourceField(spec, channel) {
  const markToken = markTypeTokenFromSpec(spec);
  const channelToken = toToken(channel).toLowerCase();
  if (markToken !== "bar") return "";
  return quantitativeBinnedOppositeSourceField(spec, channelToken);
}

function barOppositeCountSourceField(spec, channel) {
  return barBinnedOppositeSourceField(spec, channel);
}

function pointFamilyDiscreteXYAggregateContext(spec, channel) {
  const channelToken = toToken(channel).toLowerCase();
  if (channelToken !== "size" && channelToken !== "opacity") return false;
  const markToken = markTypeTokenFromSpec(spec);
  if (markToken !== "point" && markToken !== "circle" && markToken !== "square") return false;
  const encoding = ensureEncoding(spec);
  const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
  const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
  const xType = normalizeVegaLiteTypeToken(xDef && xDef.type);
  const yType = normalizeVegaLiteTypeToken(yDef && yDef.type);
  const isDiscrete = (token) => token === "nominal" || token === "ordinal";
  return isDiscrete(xType) && isDiscrete(yType);
}

function firstAxisTypeToken(spec, channel) {
  const target = toToken(channel).toLowerCase();
  if (target !== "x" && target !== "y") return "unknown";
  const def = firstAxisEncodingDef(spec, target);
  return normalizeVegaLiteTypeToken(def && def.type);
}

function oppositePositionAxisIsDiscreteish(spec, channel) {
  const token = toToken(channel).toLowerCase();
  if (token !== "x" && token !== "y") return false;
  const encoding = ensureEncoding(spec);
  const opposite = token === "x" ? "y" : "x";
  const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
  if (!oppositeDef) return false;
  if (isBinnedChannelDef(oppositeDef)) return true;
  const typeToken = normalizeVegaLiteTypeToken(oppositeDef.type);
  return typeToken === "nominal" || typeToken === "ordinal";
}

function barMeasureAxisToken(spec) {
  const encoding = ensureEncoding(spec);
  const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
  const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
  if (encoding.yOffset && typeof encoding.yOffset === "object") return "x";
  if (encoding.xOffset && typeof encoding.xOffset === "object") return "y";
  const xAggregate = toToken(xDef && xDef.aggregate).toLowerCase();
  const yAggregate = toToken(yDef && yDef.aggregate).toLowerCase();
  if (xAggregate && !yAggregate) return "x";
  if (yAggregate && !xAggregate) return "y";
  const xType = normalizeVegaLiteTypeToken(xDef && xDef.type);
  const yType = normalizeVegaLiteTypeToken(yDef && yDef.type);
  const xDiscrete = xType === "nominal" || xType === "ordinal";
  const yDiscrete = yType === "nominal" || yType === "ordinal";
  if (xType === "quantitative" && yDiscrete) return "x";
  if (yType === "quantitative" && xDiscrete) return "y";
  if (isBinnedChannelDef(xDef) && !isBinnedChannelDef(yDef)) return "y";
  if (isBinnedChannelDef(yDef) && !isBinnedChannelDef(xDef)) return "x";
  return "y";
}

function barHasExplicitOppositeAxisMapping(spec, channel) {
  const markToken = markTypeTokenFromSpec(spec);
  const channelToken = toToken(channel).toLowerCase();
  if (markToken !== "bar") return false;
  if (channelToken !== "x" && channelToken !== "y") return false;
  const encoding = ensureEncoding(spec);
  const opposite = channelToken === "x" ? "y" : "x";
  const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
  if (!oppositeDef) return false;
  if (isBinnedChannelDef(oppositeDef)) return false;
  return Boolean(toToken(oppositeDef.field));
}

function barHeatmapLikePropertyContext(spec, channel) {
  const markToken = markTypeTokenFromSpec(spec);
  const channelToken = toToken(channel).toLowerCase();
  if (markToken !== "bar") return false;
  if (channelToken !== "color" && channelToken !== "opacity") return false;
  const encoding = ensureEncoding(spec);
  const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
  const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
  if (!xDef || !yDef) return false;
  const discreteish = (def) => {
    if (!def || typeof def !== "object") return false;
    if (isBinnedChannelDef(def)) return true;
    const typeToken = normalizeVegaLiteTypeToken(def.type);
    return typeToken === "nominal" || typeToken === "ordinal";
  };
  return discreteish(xDef) && discreteish(yDef);
}

function inferBarColorLayoutDefault(spec) {
  void spec;
  return "grouped";
}

function inferAreaColorStackDefault(spec) {
  const enc = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : {};
  const yDef = enc.y && typeof enc.y === "object" ? enc.y : {};
  if (Object.prototype.hasOwnProperty.call(yDef, "stack")) {
    const raw = yDef.stack;
    if (raw === null || raw === false) return "layered";
    const stackToken = toToken(raw).toLowerCase();
    if (stackToken === "normalize") return "normalized";
    if (stackToken === "center") return "streamgraph";
    if (!stackToken || stackToken === "null" || stackToken === "false" || stackToken === "none") return "layered";
  }
  // Vega-Lite default: area marks auto-stack when color is mapped
  return "stacked";
}

function buildEncodeTransformPending(spec, optionId, actionId, channel, columns, pendingList) {
  const token = toToken(channel);
  if (!ENCODE_TRANSFORM_CHANNELS.has(token)) return;
  const encoding = ensureEncoding(spec);
  const channelDef = encoding[token] && typeof encoding[token] === "object" ? encoding[token] : {};
  const markToken = markTypeTokenFromSpec(spec);
  const pointDiscreteXYAggregate = pointFamilyDiscreteXYAggregateContext(spec, token);
  if ((token === "size" || token === "opacity") && !pointDiscreteXYAggregate) return;
  let fieldName = toToken(channelDef.field);
  let vegaType = normalizeVegaLiteTypeToken(channelDef.type);
  if (vegaType === "unknown") vegaType = inferVegaLiteTypeForField(columns, fieldName);

  if (!fieldName && token === "color") {
    const existingAggregate = toToken(channelDef.aggregate).toLowerCase();
    if (existingAggregate === "count") {
      const fallback = columns.find((col) => normalizeVegaLiteTypeToken(inferTypeToken(col && col.inferred_type)) === "quantitative");
      if (fallback) {
        fieldName = toToken(fallback.name);
        vegaType = "quantitative";
      }
    }
  }
  if (!fieldName) return;

  const existingAggregate = toToken(channelDef.aggregate).toLowerCase();
  const hasBin = isBinnedChannelDef(channelDef);
  const opposite = token === "x" ? "y" : token === "y" ? "x" : "";
  const oppositeDef = opposite ? encoding[opposite] : null;
  const oppositeHasBin = oppositeDef && typeof oppositeDef === "object" ? isBinnedChannelDef(oppositeDef) : false;
  const barOppositeExplicitMapping = barHasExplicitOppositeAxisMapping(spec, token);
  const oppositeBinnedSource = quantitativeBinnedOppositeSourceField(spec, token);
  const barOppositeHistogramSource = barBinnedOppositeSourceField(spec, token);
  const barOppositeCountSource = barOppositeCountSourceField(spec, token);
  const lineLike = LINE_LIKE_MARKS.has(markToken);
  const oppositeXTemporal = lineLike && token === "y" && firstAxisTypeToken(spec, "x") === "temporal";
  const barOverlapRisk = markToken === "bar" && (token === "x" || token === "y") && barChannelHasManyValuesPerKey(spec, token);
  const barSameCountSource =
    markToken === "bar" &&
    (token === "x" || token === "y") &&
    barOppositeCountSource &&
    toToken(fieldName).toLowerCase() === barOppositeCountSource.toLowerCase();

  let allowedModeValues = ["raw", "bin", "aggregate"];
  if (lineLike && token === "x") {
    allowedModeValues = ["raw", "bin", "aggregate"];
  } else if (pointDiscreteXYAggregate) {
    allowedModeValues = ["raw", "aggregate"];
  } else if (token === "color") {
    allowedModeValues = ["raw", "bin", "aggregate"];
  } else if (markToken === "boxplot") {
    allowedModeValues = ["raw", "bin"];
  } else if (lineLike && token === "y") {
    allowedModeValues = ["raw", "aggregate"];
  } else if (
    markToken === "bar" &&
    (token === "x" || token === "y") &&
    vegaType !== "quantitative" &&
    barOppositeCountSource
  ) {
    allowedModeValues = ["raw", "aggregate"];
  }

  let modeDefault = "raw";
  if (lineLike && token === "y") {
    const shouldAggregate = oppositeXTemporal || Boolean(existingAggregate) || oppositeHasBin;
    modeDefault = shouldAggregate ? "aggregate" : "raw";
  } else if (lineLike && token === "x") {
    modeDefault = allowedModeValues.includes("bin") ? "bin" : "raw";
  } else if (hasBin) {
    modeDefault = "bin";
  } else if (existingAggregate) {
    modeDefault = "aggregate";
  } else if ((token === "x" || token === "y") && oppositeHasBin) {
    modeDefault = "aggregate";
  }
  if (barSameCountSource) {
    modeDefault = "aggregate";
  }
  if (markToken === "bar" && (token === "x" || token === "y") && vegaType === "quantitative") {
    // Bar + quantitative defaults to bin (histogram) unless the opposite axis
    // already has a binned encoding, in which case aggregate is appropriate.
    modeDefault = oppositeHasBin ? "aggregate" : "bin";
  }
  if (token === "x" && markToken === "rule" && !existingAggregate) {
    modeDefault = "aggregate";
  }
  if (pointDiscreteXYAggregate) {
    modeDefault = existingAggregate ? "aggregate" : "raw";
  }
  if (!allowedModeValues.includes(modeDefault)) {
    modeDefault = "raw";
  }

  appendEncodingSemanticPending(pendingList, {
    optionId,
    actionId,
    suffix: "mode",
    kind: "enum",
    semanticKey: "encode_transform_mode",
    targetPointer: `/encoding/${token}`,
    choices: allowedModeValues.map((value) => ({ label: value.charAt(0).toUpperCase() + value.slice(1), value })),
    defaultValue: modeDefault,
  });

  if (markToken === "bar" && token === "color") {
    appendEncodingSemanticPending(pendingList, {
      optionId,
      actionId,
      suffix: "bar-color-layout",
      kind: "enum",
      semanticKey: "encode_bar_color_layout",
      targetPointer: "/encoding/color",
      choices: [
        { label: "Grouped", value: "grouped" },
        { label: "Stacked", value: "stacked" },
        { label: "Overlap", value: "overlap" },
        { label: "Proportion", value: "proportion" },
      ],
      defaultValue: inferBarColorLayoutDefault(spec),
    });
  }

  if (markToken === "area" && token === "color") {
    appendEncodingSemanticPending(pendingList, {
      optionId,
      actionId,
      suffix: "area-color-stack",
      kind: "enum",
      semanticKey: "encode_area_color_stack",
      targetPointer: "/encoding/color",
      choices: [
        { label: "Stacked", value: "stacked" },
        { label: "Normalized", value: "normalized" },
        { label: "Streamgraph", value: "streamgraph" },
        { label: "Layered", value: "layered" },
      ],
      defaultValue: inferAreaColorStackDefault(spec),
    });
  }

  if (token === "theta") {
    let thetaStackDefault = "stack";
    if (Object.prototype.hasOwnProperty.call(channelDef, "stack")) {
      const raw = channelDef.stack;
      if (raw === null || raw === false) {
        thetaStackDefault = "none";
      } else {
        const stackToken = toToken(raw).toLowerCase();
        if (!stackToken || stackToken === "null" || stackToken === "none" || stackToken === "false" || stackToken === "off" || stackToken === "disabled") {
          thetaStackDefault = "none";
        }
      }
    }
    appendEncodingSemanticPending(pendingList, {
      optionId,
      actionId,
      suffix: "theta-stack-mode",
      kind: "enum",
      semanticKey: "encode_theta_stack_mode",
      targetPointer: `/encoding/${token}/stack`,
      choices: [
        { label: "Stacked", value: "stack" },
        { label: "Unstacked", value: "none" },
      ],
      defaultValue: thetaStackDefault,
    });
  }

  if (allowedModeValues.includes("aggregate")) {
    const aggregateChoiceValues =
      markToken === "bar" &&
      (token === "x" || token === "y") &&
      vegaType !== "quantitative" &&
      barOppositeCountSource
        ? ["count"]
        : ["mean", "sum", "median", "count"];
    const aggregateChoices = aggregateChoiceValues.map((value) => ({ label: value, value }));
    const allowed = new Set(aggregateChoices.map((item) => item.value));
    let defaultOp = allowed.has(existingAggregate) ? existingAggregate : "";
    if ((token === "x" || token === "y") && oppositeHasBin) {
      defaultOp = allowed.has(existingAggregate)
        ? existingAggregate
        : (
          markToken === "bar" &&
          barOppositeHistogramSource &&
          toToken(fieldName).toLowerCase() === barOppositeHistogramSource.toLowerCase()
            ? "count"
            : (lineLike &&
              token === "y" &&
              oppositeBinnedSource &&
              toToken(fieldName).toLowerCase() !== oppositeBinnedSource.toLowerCase())
              ? "mean"
            : (markToken === "bar" ? "mean" : "count")
        );
    } else if ((token === "x" || token === "y") && barSameCountSource) {
      defaultOp = allowed.has(existingAggregate) ? existingAggregate : "count";
    } else if (token === "x" && markToken === "rule" && !existingAggregate) {
      defaultOp = "mean";
    } else if (!defaultOp && modeDefault !== "bin") {
      // When mode default is bin, leave the aggregate default empty so it
      // does not get auto-applied into the spec alongside the bin.
      defaultOp = defaultEncodeAggregateOp(markToken, token);
    }
    appendEncodingSemanticPending(pendingList, {
      optionId,
      actionId,
      suffix: "aggregate-op",
      kind: "enum",
      semanticKey: "encode_aggregate_op",
      targetPointer: `/encoding/${token}/aggregate`,
      choices: aggregateChoices,
      defaultValue: defaultOp,
    });
  }

  if (allowedModeValues.includes("bin")) {
    let maxbinsDefault = 10;
    if (channelDef.bin && typeof channelDef.bin === "object") {
      const candidate = Number(channelDef.bin.maxbins);
      if (Number.isFinite(candidate)) maxbinsDefault = Math.max(5, Math.min(60, Math.round(candidate)));
    }
    appendEncodingSemanticPending(pendingList, {
      optionId,
      actionId,
      suffix: "bin-maxbins",
      kind: "number",
      semanticKey: "encode_bin_maxbins",
      targetPointer: `/encoding/${token}/bin/maxbins`,
      defaultValue: maxbinsDefault,
      uiWidget: "slider",
      minValue: 5,
      maxValue: 60,
      step: 1,
    });

    if ((token === "x" || token === "y") && oppositeHasBin) {
      const colorDef = encoding.color && typeof encoding.color === "object" ? encoding.color : null;
      const explicitColorField = toToken(colorDef && colorDef.field);
      if (explicitColorField) {
        appendEncodingSemanticPending(pendingList, {
          optionId,
          actionId,
          suffix: "dual-bin-color-mode",
          kind: "enum",
          semanticKey: "encode_dual_bin_color_mode",
          targetPointer: "/encoding/color",
          choices: [
            { label: "Keep color", value: "keep_color" },
            { label: "Overwrite with count", value: "overwrite_with_count" },
            { label: "Facet by color", value: "facet_by_color" },
          ],
          defaultValue: "keep_color",
        });
      }
    }
  }
}

function optionValidity(isValid = true) {
  return {
    schema_valid: Boolean(isValid),
    compile_valid: Boolean(isValid),
    render_valid: Boolean(isValid),
    semantic_valid: Boolean(isValid),
    rendered_mark_count: 1,
    is_valid: Boolean(isValid),
    errors: isValid ? [] : ["local_default_validation_failed"],
    semantic_errors: isValid ? [] : ["local_default_validation_failed"],
  };
}

export function makeBaseOption({
  optionId,
  members,
  score,
  actionRow,
  finalSpec,
  displaySpec = null,
  targetTrackId,
  planningMode = "one_step",
  trajectoryMeta = null,
  isValid = true,
  extraProps = null,
}) {
  const specCopy = cloneValue(finalSpec);
  const displayCopy =
    displaySpec && typeof displaySpec === "object"
      ? cloneValue(displaySpec)
      : cloneValue(specCopy);
  return {
    option_id: optionId,
    kind: members.length > 1 ? "group" : "node",
    members: members.slice(),
    score: Number(score) || 0,
    status: "ready",
    final_spec: specCopy,
    step_specs: [],
    pending_inputs: [],
    validity: optionValidity(isValid),
    selectable: true,
    node_description_bundle: [],
    fallback_used: false,
    execution_hint: null,
    precondition_errors: [],
    finalization_errors: [],
    error_summary: null,
    warning_codes: [],
    action_row: actionRow,
    created_at: new Date().toISOString(),
    completed_at: null,
    target_track_id: targetTrackId || null,
    display_spec: displayCopy,
    display_spec_hash: hashStable(displayCopy || {}),
    trajectory_meta: trajectoryMeta,
    disabled_step_indices: [],
    thumbnail_spec: cloneValue(displayCopy),
    planning_mode: planningMode,
    ...(extraProps && typeof extraProps === "object" ? cloneValue(extraProps) : {}),
  };
}

export function finalizeOption(option, { baseSpecHash = "", forceFailed = false } = {}) {
  const pending = Array.isArray(option.pending_inputs) ? option.pending_inputs : [];
  const unresolved = pending.filter((item) => item && item.required && String(item.status || "") !== "selected");
  const finalSpecHash = hashStable(option.final_spec || {});

  if (forceFailed) {
    option.status = "failed";
    option.selectable = false;
    option.validity = optionValidity(false);
    option.error_summary = option.error_summary || "Default payload requires server-side validation.";
    option.warning_codes = Array.from(new Set([...(option.warning_codes || []), "local_force_failed"]));
    return option;
  }
  if (baseSpecHash && finalSpecHash === baseSpecHash) {
    option.status = "failed";
    option.selectable = false;
    option.warning_codes = Array.from(new Set([...(option.warning_codes || []), "no_spec_change"]));
    option.finalization_errors = Array.from(new Set([...(option.finalization_errors || []), "no_spec_change_no_commit"]));
    option.error_summary = option.error_summary || "Option does not change the current chart and cannot be committed.";
    return option;
  }
  if (unresolved.length > 0) {
    option.status = "needs_input";
    option.selectable = false;
  } else if (option.validity && option.validity.is_valid === false) {
    option.status = "failed";
    option.selectable = false;
  } else {
    option.status = "ready";
    option.selectable = true;
  }
  return option;
}

export function applyDefaultFieldMapping(spec, channel, defaultColumn, typeOverride = null) {
  const encoding = ensureEncoding(spec);
  if (!defaultColumn) return;
  const next = encoding[channel] && typeof encoding[channel] === "object" ? { ...encoding[channel] } : {};
  next.field = defaultColumn.name;
  next.type = typeOverride || inferTypeToken(defaultColumn.inferred_type);
  syncAxisScaleNiceDefault(next, channel, next.type);
  encoding[channel] = next;
}

function ensureScaleChannelMapping(spec, channel, columns) {
  const token = toToken(channel).toLowerCase();
  ensureEncoding(spec);
  const existingDef =
    spec.encoding[token] && typeof spec.encoding[token] === "object" ? spec.encoding[token] : null;
  const existingField = toToken(existingDef && existingDef.field);
  const hasExistingField = Boolean(existingField);

  const preferred =
    token === "x"
      ? ["temporal", "numeric", "ordinal", "categorical", "string"]
      : token === "y"
        ? ["numeric", "temporal", "ordinal", "categorical", "string"]
        : token === "shape"
          ? ["categorical", "ordinal", "string", "temporal", "numeric"]
          : ["categorical", "ordinal", "temporal", "numeric", "string"];
  let defaultColumn = null;

  // Preserve existing channel mapping when scale actions are applied.
  // Scale configure must mutate only scale properties, not remap fields.
  if (!hasExistingField) {
    const excludedDefaults = excludedFieldNamesForPositionColorDefaults(spec, token);
    defaultColumn = pickFieldWithExclusions(columns, preferred, excludedDefaults, {
      allowExcludedFallback: false,
    });
    if (defaultColumn) {
      const mappingType = inferScaleMappingType(defaultColumn.inferred_type, token);
      applyDefaultFieldMapping(spec, token, defaultColumn, mappingType);
    } else if (!spec.encoding[token] || typeof spec.encoding[token] !== "object") {
      spec.encoding[token] = {};
    }
  }

  const channelDef = spec.encoding[token] && typeof spec.encoding[token] === "object" ? spec.encoding[token] : {};
  if (hasExistingField && !toToken(channelDef.type)) {
    const inferred = inferVegaLiteTypeForField(columns, existingField);
    if (inferred && inferred !== "unknown") {
      channelDef.type = inferred;
    }
  }
  if (!channelDef.scale || typeof channelDef.scale !== "object") {
    channelDef.scale = {};
  }
  spec.encoding[token] = channelDef;
  return {
    channelDef,
    defaultColumn,
  };
}

export function applyEncodePosition(spec, actionId, optionId, columns, pendingList) {
  const parsed = parseRuntimeAction(actionId);
  const channel = toToken(parsed.target);
  if (!channel) return false;
  const histogramSourceField = barOppositeCountSourceField(spec, channel);
  let defaultColumn = null;
  if (histogramSourceField) {
    defaultColumn = columns.find(
      (col) => col && typeof col === "object" && toToken(col.name).toLowerCase() === histogramSourceField.toLowerCase()
    ) || null;
  }
  if (!defaultColumn) {
    const excludedDefaults = excludedFieldNamesForPositionColorDefaults(spec, channel);
    const markToken = markTypeTokenFromSpec(spec);
    // Area marks prefer numeric x so that y gets an aggregate and the area is visible;
    // other marks keep the default temporal-first priority for time-series display.
    const xPreferred = markToken === "area"
      ? ["numeric", "temporal", "ordinal", "categorical", "string"]
      : ["temporal", "numeric", "ordinal", "categorical", "string"];
    defaultColumn =
      channel === "x"
        ? pickFieldWithExclusions(
            columns,
            xPreferred,
            excludedDefaults,
            { allowExcludedFallback: false }
          )
        : channel === "y"
          ? pickFieldWithExclusions(
              columns,
              ["numeric", "temporal", "ordinal", "categorical", "string"],
              excludedDefaults,
              { allowExcludedFallback: false }
            )
          : pickFieldWithExclusions(
              columns,
              ["categorical", "ordinal", "temporal", "numeric", "string"],
              excludedDefaults,
              { allowExcludedFallback: false }
            );
  }
  applyDefaultFieldMapping(spec, channel, defaultColumn);
  const encoding = ensureEncoding(spec);
  const channelDef = encoding[channel] && typeof encoding[channel] === "object" ? encoding[channel] : null;
  if (channelDef) {
    // Position remap starts from raw field semantics; aggregate/bin/timeUnit is selected
    // explicitly through encode semantic pending controls.
    delete channelDef.aggregate;
    delete channelDef.bin;
    delete channelDef.timeUnit;
  }
  const pointer = `/encoding/${channel}/field`;
  const inputId = `${optionId}::${actionId}::field`;
  pendingList.push(
    makePendingInput({
      optionId,
      inputId,
      actionUnitId: actionId,
      kind: "field_mapping",
      targetPointer: pointer,
      required: true,
      choices: fieldChoices(columns),
      defaultValue: defaultColumn ? defaultColumn.name : null,
      resolvedValue: null,
      status: defaultColumn ? "default" : "pending",
      applyMode: "json_pointer",
    })
  );
  buildEncodeTransformPending(spec, optionId, actionId, channel, columns, pendingList);
  return true;
}

export function applyEncodeFacet(spec, actionId, optionId, columns, pendingList) {
  const encoding = ensureEncoding(spec);
  const existingRowField = toToken(encoding.row && typeof encoding.row === "object" ? encoding.row.field : "");
  const existingColumnField = toToken(encoding.column && typeof encoding.column === "object" ? encoding.column.field : "");
  const existingFacetField = toToken(encoding.facet && typeof encoding.facet === "object" ? encoding.facet.field : "");
  const existingField = existingRowField || existingColumnField || existingFacetField;
  const preferredColumn = pickField(columns, ["categorical", "ordinal", "temporal", "string"]);
  const defaultField = existingField || toToken(preferredColumn && preferredColumn.name);

  let layoutMode = "column";
  if (existingFacetField) layoutMode = "grid";
  else if (existingColumnField) layoutMode = "column";

  const withField = (channelDef, fieldName) => {
    const next = channelDef && typeof channelDef === "object" ? { ...channelDef } : {};
    next.field = fieldName;
    const inferredType = inferVegaLiteTypeForField(columns, fieldName);
    next.type = inferredType === "unknown" ? "nominal" : inferredType;
    return next;
  };

  if (layoutMode === "column") {
    delete encoding.row;
    delete encoding.facet;
    if (defaultField) encoding.column = withField(encoding.column, defaultField);
    else delete encoding.column;
  } else if (layoutMode === "grid") {
    delete encoding.row;
    delete encoding.column;
    if (defaultField) {
      const facetDef = withField(encoding.facet, defaultField);
      const parsedColumns = Number(facetDef.columns);
      facetDef.columns = Number.isFinite(parsedColumns) && parsedColumns > 0 ? Math.max(1, Math.min(8, Math.round(parsedColumns))) : 3;
      encoding.facet = facetDef;
    } else {
      delete encoding.facet;
    }
  } else {
    delete encoding.column;
    delete encoding.facet;
    if (defaultField) encoding.row = withField(encoding.row, defaultField);
    else delete encoding.row;
  }

  // Keep facet state on encoding channels only for valid unit specs.
  delete spec.facet;
  delete spec.columns;

  const fieldPointer = layoutMode === "column" ? "/encoding/column/field" : layoutMode === "grid" ? "/encoding/facet/field" : "/encoding/row/field";
  const existingGridColumns = Number(encoding.facet && typeof encoding.facet === "object" ? encoding.facet.columns : NaN);
  const defaultGridColumns = Number.isFinite(existingGridColumns) && existingGridColumns > 0
    ? Math.max(1, Math.min(8, Math.round(existingGridColumns)))
    : 3;

  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}::${actionId}::layout`,
      actionUnitId: actionId,
      kind: "enum",
      targetPointer: "/encoding",
      required: true,
      choices: [
        { label: "Row", value: "row" },
        { label: "Column", value: "column" },
        { label: "Grid", value: "grid" },
      ],
      defaultValue: layoutMode,
      status: "default",
      applyMode: "facet_semantic",
      semanticKey: "facet_layout_mode",
      displayLabel: "Facet layout",
    })
  );
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}::${actionId}::field`,
      actionUnitId: actionId,
      kind: "field_mapping",
      targetPointer: fieldPointer,
      required: true,
      choices: fieldChoices(columns),
      defaultValue: defaultField || null,
      status: defaultField ? "default" : "pending",
      applyMode: "facet_semantic",
      semanticKey: "facet_field",
      displayLabel: "Facet variable",
    })
  );
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}::${actionId}::grid-columns`,
      actionUnitId: actionId,
      kind: "number",
      targetPointer: "/encoding/facet/columns",
      required: layoutMode === "grid",
      defaultValue: defaultGridColumns,
      status: "default",
      applyMode: "facet_semantic",
      semanticKey: "facet_grid_columns",
      displayLabel: "Grid columns",
      uiWidget: "slider",
      minValue: 1,
      maxValue: 8,
      step: 1,
    })
  );
  return true;
}

export function applyEncodeProperty(spec, actionId, optionId, columns, pendingList) {
  const parsed = parseRuntimeAction(actionId);
  const channel = toToken(parsed.target);
  if (!channel) return false;
  const encoding = ensureEncoding(spec);
  const markToken = markTypeTokenFromSpec(spec);
  const supportsFixedValue = ENCODE_PROPERTY_FIXED_CHANNELS.has(channel);
  const defaultToFixedBarSize = channel === "size" && markToken === "bar";
  const lineSizeFixedOnly = channel === "size" && markToken === "line";
  const imageSizeFixedOnly = channel === "size" && markToken === "image";
  const fixedOnly = defaultToFixedBarSize || lineSizeFixedOnly || imageSizeFixedOnly;
  const quantDefaultForSizePointFamily =
    channel === "size" && (markToken === "point" || markToken === "circle" || markToken === "square");
  const excludedDefaults = excludedFieldNamesForPositionColorDefaults(spec, channel);
  let defaultColumn = null;
  if (channel === "opacity" || quantDefaultForSizePointFamily) {
    defaultColumn = columns.find((col) => {
      if (!col || typeof col !== "object") return false;
      const name = toToken(col.name).toLowerCase();
      if (excludedDefaults.has(name)) return false;
      return isQuantitativeInferredType(col.inferred_type);
    }) || null;
  } else {
    defaultColumn = pickFieldWithExclusions(
      columns,
      ["categorical", "ordinal", "temporal", "numeric", "string"],
      excludedDefaults,
      { allowExcludedFallback: false }
    );
  }
  const existing = encoding[channel] && typeof encoding[channel] === "object" ? { ...encoding[channel] } : {};
  const existingFieldBefore = toToken(existing.field);
  const hasExistingField = Boolean(existingFieldBefore);
  const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
  const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
  const barHeatmapPropertyCountCapable = barHeatmapLikePropertyContext(spec, channel);
  const dualBinHeatmapCountSource =
    channel === "color" &&
    isBinnedChannelDef(xDef) &&
    isBinnedChannelDef(yDef) &&
    toToken(existing.aggregate).toLowerCase() === "count" &&
    !toToken(existing.field);
  const barHeatmapOpacityCountSource =
    channel === "opacity" &&
    barHeatmapPropertyCountCapable &&
    (
      (toToken(existing.aggregate).toLowerCase() === "count" && !toToken(existing.field)) ||
      (!hasExistingField && !Object.prototype.hasOwnProperty.call(existing, "value"))
    );
  const countSourceMode = dualBinHeatmapCountSource || barHeatmapOpacityCountSource;
  const sourceDefaultMode = fixedOnly ? "fixed" : countSourceMode ? "count" : "variable";
  const categoricalPaletteChoices = [
    { label: "tableau10", value: "tableau10" },
    { label: "category10", value: "category10" },
    { label: "set2", value: "set2" },
    { label: "dark2", value: "dark2" },
    { label: "accent", value: "accent" },
    { label: "pastel1", value: "pastel1" },
  ];
  const categoricalPaletteSchemes = new Set(categoricalPaletteChoices.map((item) => toToken(item.value).toLowerCase()));
  const sequentialPaletteChoices = [
    { label: "blues", value: "blues" },
    { label: "greens", value: "greens" },
    { label: "viridis", value: "viridis" },
    { label: "inferno", value: "inferno" },
    { label: "magma", value: "magma" },
    { label: "plasma", value: "plasma" },
  ];
  const sequentialPaletteSchemes = new Set(sequentialPaletteChoices.map((item) => toToken(item.value).toLowerCase()));
  const barSizeFixedDefault = defaultToFixedBarSize ? defaultFixedBarSizeValue(spec, existing) : 36;
  const lineSizeFixedDefault = 2.5;
  if (defaultColumn && !hasExistingField && !fixedOnly && !countSourceMode) {
    existing.field = defaultColumn.name;
    existing.type = inferTypeToken(defaultColumn.inferred_type);
  }
  if (!countSourceMode && !fixedOnly) {
    const mappedFieldToken = toToken(existing.field);
    if (mappedFieldToken && normalizeVegaLiteTypeToken(existing.type) === "unknown") {
      const inferred = inferVegaLiteTypeForField(columns, mappedFieldToken);
      if (inferred !== "unknown") existing.type = inferred;
    }
  }
  if (countSourceMode) {
    delete existing.value;
    delete existing.field;
    delete existing.bin;
    delete existing.timeUnit;
    delete existing.sort;
    delete existing.stack;
    existing.aggregate = "count";
    existing.type = "quantitative";
  }
  if (fixedOnly) {
    if (channel === "size" && lineSizeFixedOnly) {
      existing.value = lineSizeFixedDefault;
    } else {
      existing.value = barSizeFixedDefault;
    }
    delete existing.field;
    delete existing.type;
    delete existing.bin;
    delete existing.aggregate;
    delete existing.timeUnit;
    delete existing.scale;
    delete existing.sort;
    delete existing.stack;
  }
  const effectiveTypeToken = normalizeVegaLiteTypeToken(existing.type);
  const defaultColumnTypeToken = defaultColumn ? normalizeVegaLiteTypeToken(inferTypeToken(defaultColumn.inferred_type)) : "unknown";
  const mappedTypeToken = dualBinHeatmapCountSource
    ? "quantitative"
    : effectiveTypeToken !== "unknown"
      ? effectiveTypeToken
      : defaultColumnTypeToken;
  const useSequentialPalette =
    sourceDefaultMode === "count" ||
    mappedTypeToken === "quantitative" ||
    mappedTypeToken === "temporal" ||
    mappedTypeToken === "ordinal";
  const paletteChoices = useSequentialPalette ? sequentialPaletteChoices : categoricalPaletteChoices;
  const paletteDefault = useSequentialPalette ? "blues" : "tableau10";
  encoding[channel] = existing;

  if (supportsFixedValue) {
    const sourceChoices = fixedOnly
      ? [{ label: "Fixed", value: "fixed" }]
      : (dualBinHeatmapCountSource || (channel === "opacity" && barHeatmapPropertyCountCapable))
        ? [
            { label: "Variable", value: "variable" },
            { label: "Fixed", value: "fixed" },
            { label: "Count", value: "count" },
          ]
        : [
            { label: "Variable", value: "variable" },
            { label: "Fixed", value: "fixed" },
          ];
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}::${actionId}::source`,
        actionUnitId: actionId,
        kind: "enum",
        targetPointer: "",
        required: false,
        choices: sourceChoices,
        defaultValue: sourceDefaultMode,
        status: "default",
        applyMode: "encoding_semantic",
        semanticKey: "encode_property_value_source",
      })
    );
  }
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}::${actionId}::field`,
      actionUnitId: actionId,
      kind: "field_mapping",
      targetPointer: `/encoding/${channel}/field`,
      required: !fixedOnly && sourceDefaultMode === "variable",
      choices: fieldChoices(columns),
      defaultValue: toToken(existing.field) || (defaultColumn ? defaultColumn.name : null),
      status: (toToken(existing.field) || (defaultColumn ? defaultColumn.name : null)) ? "default" : "pending",
      applyMode: "json_pointer",
    })
  );

  buildEncodeTransformPending(spec, optionId, actionId, channel, columns, pendingList);

  if (channel === "color" || channel === "fill" || channel === "stroke") {
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}::${actionId}::palette`,
        actionUnitId: actionId,
        kind: "palette_select",
        targetPointer: `/encoding/${channel}/scale/scheme`,
        required: sourceDefaultMode === "variable" || sourceDefaultMode === "count",
        choices: paletteChoices,
        defaultValue: paletteDefault,
        status: "default",
        applyMode: "json_pointer",
      })
    );
    if (!existing.scale || typeof existing.scale !== "object") existing.scale = {};
    const currentScheme = toToken(existing.scale.scheme).toLowerCase();
    if (useSequentialPalette) {
      if (!currentScheme || categoricalPaletteSchemes.has(currentScheme)) existing.scale.scheme = paletteDefault;
    } else if (!currentScheme || sequentialPaletteSchemes.has(currentScheme)) {
      existing.scale.scheme = paletteDefault;
    }
    encoding[channel] = existing;
  }

  if (channel === "size") {
    const lineSizeRange = lineSizeFixedOnly || markToken === "trail";
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}::${actionId}::fixed`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: `/encoding/${channel}/value`,
        required: fixedOnly,
        defaultValue: defaultToFixedBarSize ? barSizeFixedDefault : lineSizeFixedOnly ? lineSizeFixedDefault : 36,
        status: "default",
        applyMode: "encoding_semantic",
        semanticKey: "encode_property_fixed_value",
        uiWidget: "slider",
        minValue: lineSizeRange ? 0.5 : 1,
        maxValue: lineSizeRange ? 25 : 400,
        step: lineSizeRange ? 0.5 : 1,
      })
    );
  }
  if (channel === "strokeWidth") {
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}::${actionId}::fixed`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: `/encoding/${channel}/value`,
        required: false,
        defaultValue: 2,
        status: "default",
        applyMode: "encoding_semantic",
        semanticKey: "encode_property_fixed_value",
        displayLabel: "Stroke width",
        uiWidget: "slider",
        minValue: 0.5,
        maxValue: 10,
        step: 0.5,
      })
    );
  }
  if (channel === "stroke" || channel === "fill") {
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}::${actionId}::fixed-color`,
        actionUnitId: actionId,
        kind: "text",
        targetPointer: `/encoding/${channel}/value`,
        required: false,
        defaultValue: "#4c78a8",
        status: "default",
        applyMode: "encoding_semantic",
        semanticKey: "encode_property_fixed_value",
        displayLabel: channel === "stroke" ? "Stroke color" : "Fill color",
        uiWidget: "color",
      })
    );
  }
  if (channel === "opacity") {
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}::${actionId}::fixed`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: `/encoding/${channel}/value`,
        required: false,
        defaultValue: 0.8,
        status: "default",
        applyMode: "encoding_semantic",
        semanticKey: "encode_property_fixed_value",
        displayLabel: "Fixed opacity",
        uiWidget: "slider",
        minValue: 0,
        maxValue: 1,
        step: 0.01,
      })
    );
  }
  return true;
}

export function defaultEncodingChannel(spec, columns, preferredChannels = ["x", "y"]) {
  const encoding = ensureEncoding(spec);
  for (let idx = 0; idx < preferredChannels.length; idx += 1) {
    const channel = toToken(preferredChannels[idx]).toLowerCase();
    if (!channel) continue;
    const channelDef = encoding[channel];
    if (channelDef && typeof channelDef === "object" && toToken(channelDef.field)) {
      return channel;
    }
  }
  const fallbackChannel = toToken(preferredChannels[0]).toLowerCase() || "x";
  const fallbackColumn = pickField(columns, ["numeric", "temporal", "ordinal", "categorical", "string"]);
  if (fallbackColumn) {
    applyDefaultFieldMapping(spec, fallbackChannel, fallbackColumn);
    return fallbackChannel;
  }
  if (!encoding[fallbackChannel] || typeof encoding[fallbackChannel] !== "object") {
    encoding[fallbackChannel] = {};
  }
  return fallbackChannel;
}

export function applyScaleConfigure(spec, actionId, optionId, columns, pendingList) {
  const tail = toToken(actionId).slice("scale.configure.".length);
  const parts = tail.split(".").filter(Boolean);
  if (parts.length < 2) return false;
  const channel = toToken(parts[0]).toLowerCase();
  const bundle = parts.slice(1).join("_").toLowerCase();

  const { channelDef, defaultColumn } = ensureScaleChannelMapping(spec, channel, columns);
  const fieldName = toToken(channelDef && channelDef.field ? channelDef.field : defaultColumn && defaultColumn.name ? defaultColumn.name : "");
  const scale = channelDef && channelDef.scale && typeof channelDef.scale === "object" ? channelDef.scale : {};
  let channelTypeToken = normalizeVegaLiteTypeToken(channelDef.type);
  if (channelTypeToken === "unknown" && fieldName) {
    channelTypeToken = inferVegaLiteTypeForField(columns, fieldName);
  }
  const isDiscreteDomainType = channelTypeToken === "nominal" || channelTypeToken === "ordinal";

  const ensureScaleVisualDefaults = () => {
    if (channel === "shape" && !Array.isArray(scale.range)) {
      scale.range = SHAPE_RANGE_DEFAULT.slice();
    }
    if ((channel === "color" || channel === "fill" || channel === "stroke") && !scale.scheme) {
      scale.scheme = "blues";
    }
  };

  if (bundle === "palette") {
    ensureScaleVisualDefaults();
    const categoricalPaletteChoices = [
      { label: "tableau10", value: "tableau10" },
      { label: "category10", value: "category10" },
      { label: "set2", value: "set2" },
      { label: "dark2", value: "dark2" },
      { label: "accent", value: "accent" },
      { label: "pastel1", value: "pastel1" },
    ];
    const sequentialPaletteChoices = [
      { label: "blues", value: "blues" },
      { label: "greens", value: "greens" },
      { label: "viridis", value: "viridis" },
      { label: "inferno", value: "inferno" },
      { label: "magma", value: "magma" },
      { label: "plasma", value: "plasma" },
    ];
    const categoricalPaletteSchemes = new Set(categoricalPaletteChoices.map((item) => toToken(item.value).toLowerCase()));
    const sequentialPaletteSchemes = new Set(sequentialPaletteChoices.map((item) => toToken(item.value).toLowerCase()));
    const countMode = toToken(channelDef.aggregate).toLowerCase() === "count" && !toToken(channelDef.field);
    const useSequentialPalette =
      countMode ||
      channelTypeToken === "quantitative" ||
      channelTypeToken === "temporal" ||
      channelTypeToken === "ordinal";
    const paletteChoices = useSequentialPalette ? sequentialPaletteChoices : categoricalPaletteChoices;
    const paletteDefault = useSequentialPalette ? "blues" : "tableau10";
    const currentScheme = toToken(scale.scheme).toLowerCase();
    if (!currentScheme) {
      scale.scheme = paletteDefault;
    } else if (useSequentialPalette && categoricalPaletteSchemes.has(currentScheme)) {
      scale.scheme = paletteDefault;
    } else if (!useSequentialPalette && sequentialPaletteSchemes.has(currentScheme)) {
      scale.scheme = paletteDefault;
    }
    if (!scale.interpolate) scale.interpolate = "hcl";
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:scheme`,
        actionUnitId: actionId,
        kind: "enum",
        targetPointer: `/encoding/${channel}/scale/scheme`,
        required: false,
        choices: paletteChoices,
        defaultValue: scale.scheme,
        status: "default",
        applyMode: "scale_semantic",
        semanticKey: "scale_scheme",
        displayLabel: "Scheme",
      })
    );
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:interpolate`,
        actionUnitId: actionId,
        kind: "enum",
        targetPointer: `/encoding/${channel}/scale/interpolate`,
        required: false,
        choices: [
          { label: "hcl", value: "hcl" },
          { label: "rgb", value: "rgb" },
          { label: "hsl", value: "hsl" },
          { label: "cubehelix", value: "cubehelix" },
        ],
        defaultValue: scale.interpolate,
        status: "default",
        applyMode: "scale_semantic",
        semanticKey: "scale_interpolate",
        displayLabel: "Interpolate",
      })
    );
  } else if (bundle === "zero") {
    const channelTypeToken = normalizeVegaLiteTypeToken(channelDef.type);
    const scaleTypeToken = toToken(scale.type).toLowerCase();
    const incompatibleScaleType =
      scaleTypeToken === "point" ||
      scaleTypeToken === "band" ||
      scaleTypeToken === "ordinal" ||
      scaleTypeToken === "quantile" ||
      scaleTypeToken === "quantize" ||
      scaleTypeToken === "threshold" ||
      scaleTypeToken === "utc" ||
      scaleTypeToken === "time";
    if (channelTypeToken !== "quantitative" || incompatibleScaleType) {
      return false;
    }
    if (scale.zero === undefined) scale.zero = false;
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:zero`,
        actionUnitId: actionId,
        kind: "boolean",
        targetPointer: `/encoding/${channel}/scale/zero`,
        required: false,
        defaultValue: Boolean(scale.zero),
        status: "default",
        applyMode: "scale_semantic",
        semanticKey: "scale_zero",
        displayLabel: "Include zero",
      })
    );
  } else if (bundle === "domain") {
    const isTemporalDomain = channelTypeToken === "temporal";
    const isDiscreteDomain = isDiscreteDomainType;

    if (isDiscreteDomain) {
      const categories = fieldName ? domainValuesForField(spec, fieldName, 64) : [];
      const categoryChoices = categories.map((item) => ({
        label: String(item),
        value: item,
      }));
      const domainValues = Array.isArray(scale.domain) ? scale.domain.slice() : [];
      const categoryKeySet = new Set(categoryChoices.map((item) => String(item.value)));
      const filteredDomainValues = domainValues.filter((item) => categoryKeySet.has(String(item)));
      const selectedCategories = filteredDomainValues.length > 0 ? filteredDomainValues : categories.slice();
      if (!Array.isArray(scale.domain) || scale.domain.length === 0) {
        scale.domain = selectedCategories.slice();
      }
      pendingList.push(
        makePendingInput({
          optionId,
          inputId: `${optionId}:${actionId}:domain_mode`,
          actionUnitId: actionId,
          kind: "enum",
          targetPointer: `/encoding/${channel}/scale/domain`,
          required: false,
          choices: [
            { label: "Include", value: "include" },
            { label: "Exclude", value: "exclude" },
          ],
          defaultValue: "include",
          status: "default",
          applyMode: "scale_semantic",
          semanticKey: "scale_domain_mode",
          displayLabel: "Category mode",
        })
      );
      pendingList.push(
        makePendingInput({
          optionId,
          inputId: `${optionId}:${actionId}:domain_categories`,
          actionUnitId: actionId,
          kind: "multi_enum",
          targetPointer: `/encoding/${channel}/scale/domain`,
          required: false,
          choices: categoryChoices,
          defaultValue: selectedCategories,
          status: "default",
          applyMode: "scale_semantic",
          semanticKey: "scale_domain_categories",
          displayLabel: "Categories",
          uiWidget: "multi_select",
        })
      );
    } else if (isTemporalDomain) {
      const temporalValues = fieldName ? temporalDomainFromField(spec, fieldName) : [];
      const fallbackTemporal = paddedTemporalSliderChoices(
        temporalValues.length > 0 ? temporalValues : ["1970-01-01", "1970-01-02"]
      );
      const maxIndex = Math.max(1, fallbackTemporal.length - 1);
      const existingDomain = Array.isArray(scale.domain) ? scale.domain.slice(0, 2) : [];
      const findTemporalIndex = (candidate, fallbackIndex) => {
        const token = String(candidate || "").trim();
        if (!token) return fallbackIndex;
        const idx = fallbackTemporal.findIndex((item) => String(item || "").trim() === token);
        if (idx >= 0) return idx;
        const candidateTime = new Date(token).getTime();
        if (!Number.isFinite(candidateTime)) return fallbackIndex;
        let nearestIndex = fallbackIndex;
        let nearestDistance = Number.POSITIVE_INFINITY;
        for (let index = 0; index < fallbackTemporal.length; index += 1) {
          const itemTime = new Date(String(fallbackTemporal[index] || "").trim()).getTime();
          if (!Number.isFinite(itemTime)) continue;
          const distance = Math.abs(itemTime - candidateTime);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestIndex = index;
          }
        }
        return nearestIndex;
      };
      const actualTemporalValues = temporalValues.length > 0 ? temporalValues : fallbackTemporal.slice(0, 2);
      const actualMinIndex = Math.max(0, Math.min(maxIndex, findTemporalIndex(actualTemporalValues[0], 0)));
      const actualMaxIndex = Math.max(actualMinIndex, Math.min(maxIndex, findTemporalIndex(actualTemporalValues[actualTemporalValues.length - 1], maxIndex)));
      const minIndex = Math.max(0, Math.min(maxIndex, findTemporalIndex(existingDomain[0], actualMinIndex)));
      const maxIndexValue = Math.max(minIndex, Math.min(maxIndex, findTemporalIndex(existingDomain[1], actualMaxIndex)));
      scale.domain = [fallbackTemporal[minIndex], fallbackTemporal[maxIndexValue]];
      const temporalChoices = fallbackTemporal.map((item) => ({
        label: String(item),
        value: item,
      }));
      pendingList.push(
        makePendingInput({
          optionId,
          inputId: `${optionId}:${actionId}:domain_min`,
          actionUnitId: actionId,
          kind: "number",
          targetPointer: `/encoding/${channel}/scale/domain/0`,
          required: false,
          defaultValue: minIndex,
          status: "default",
          applyMode: "scale_semantic",
          semanticKey: "scale_domain_min",
          displayLabel: "Domain min",
          uiWidget: "slider",
          minValue: 0,
          maxValue: maxIndex,
          step: 1,
          choices: temporalChoices,
        })
      );
      pendingList.push(
        makePendingInput({
          optionId,
          inputId: `${optionId}:${actionId}:domain_max`,
          actionUnitId: actionId,
          kind: "number",
          targetPointer: `/encoding/${channel}/scale/domain/1`,
          required: false,
          defaultValue: maxIndexValue,
          status: "default",
          applyMode: "scale_semantic",
          semanticKey: "scale_domain_max",
          displayLabel: "Domain max",
          uiWidget: "slider",
          minValue: 0,
          maxValue: maxIndex,
          step: 1,
          choices: temporalChoices,
        })
      );
    } else {
      let minValue = 0;
      let maxValue = 1;
      const numeric = fieldName ? numericDomainFromField(spec, fieldName) : null;
      if (Array.isArray(numeric) && numeric.length === 2) {
        minValue = Number(numeric[0]);
        maxValue = Number(numeric[1]);
      }
      if (Number.isFinite(Number(scale.domain && scale.domain[0]))) minValue = Number(scale.domain[0]);
      if (Number.isFinite(Number(scale.domain && scale.domain[1]))) maxValue = Number(scale.domain[1]);
      if (maxValue < minValue) maxValue = minValue;
      if (!Array.isArray(scale.domain) || scale.domain.length < 2) {
        scale.domain = [minValue, maxValue];
      }
      const bounds = paddedNumericSliderBounds(numeric, [minValue, maxValue]);
      pendingList.push(
        makePendingInput({
          optionId,
          inputId: `${optionId}:${actionId}:domain_min`,
          actionUnitId: actionId,
          kind: "number",
          targetPointer: `/encoding/${channel}/scale/domain/0`,
          required: false,
          defaultValue: minValue,
          status: "default",
          applyMode: "scale_semantic",
          semanticKey: "scale_domain_min",
          displayLabel: "Domain min",
          uiWidget: "slider",
          minValue: bounds.minValue,
          maxValue: bounds.maxValue,
          step: bounds.step,
        })
      );
      pendingList.push(
        makePendingInput({
          optionId,
          inputId: `${optionId}:${actionId}:domain_max`,
          actionUnitId: actionId,
          kind: "number",
          targetPointer: `/encoding/${channel}/scale/domain/1`,
          required: false,
          defaultValue: maxValue,
          status: "default",
          applyMode: "scale_semantic",
          semanticKey: "scale_domain_max",
          displayLabel: "Domain max",
          uiWidget: "slider",
          minValue: bounds.minValue,
          maxValue: bounds.maxValue,
          step: bounds.step,
        })
      );
    }
  } else {
    return false;
  }

  channelDef.scale = scale;
  spec.encoding[channel] = channelDef;
  return true;
}

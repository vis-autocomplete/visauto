import { getJsonPointerValue, setJsonPointerValue } from "./json_pointer.js";

export const WINDOW_PROFILE_CHOICES = [
  { label: "Row number", value: "rank_rows" },
  { label: "Dense rank", value: "dense_rank" },
  { label: "Percent rank", value: "percent_rank" },
  { label: "Running total", value: "running_total" },
  { label: "Moving average", value: "moving_average" },
  { label: "Previous value", value: "previous_value" },
  { label: "Next value", value: "next_value" },
  { label: "N-tile buckets", value: "ntile_buckets" },
];

export const WINDOW_PROFILE_NEEDS_SOURCE = new Set([
  "running_total",
  "moving_average",
  "previous_value",
  "next_value",
]);

export const REGRESSION_METHOD_CHOICES = [
  { label: "linear", value: "linear" },
  { label: "log", value: "log" },
  { label: "exp", value: "exp" },
  { label: "pow", value: "pow" },
  { label: "quad", value: "quad" },
  { label: "poly", value: "poly" },
];

export const SUPPORTED_TRANSFORM_SEMANTIC_KEYS = new Set([
  "source_field",
  "target_channel",
  "aggregate_op",
  "window_profile",
  "window_span",
  "window_offset",
  "window_buckets",
  "regression_method",
  "regression_order",
  "groupby_fields",
  "regression_groupby_field",
  "on_field",
  "key_field",
  "filter_field",
  "filter_mode",
  "filter_nominal_values",
  "filter_numeric_min",
  "filter_numeric_max",
  "filter_temporal_start",
  "filter_temporal_end",
  "density_cumulative",
  "density_bandwidth",
]);

function toToken(value) {
  return String(value == null ? "" : value).trim();
}

function normalizeVegaLiteTypeToken(raw) {
  const token = toToken(raw).toLowerCase();
  if (!token) return "unknown";
  if (token === "quantitative" || token === "numeric" || token === "number") return "quantitative";
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") return "temporal";
  if (token === "ordinal") return "ordinal";
  if (token === "nominal" || token === "categorical" || token === "string" || token === "text" || token === "boolean") {
    return "nominal";
  }
  return "unknown";
}

function parseMaybeDate(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function datasetRowsFromSpec(spec) {
  return spec && spec.data && Array.isArray(spec.data.values) ? spec.data.values.filter((row) => row && typeof row === "object") : [];
}

function fieldChoicesByType(datasetColumns, allowedTypes) {
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  const allowed = new Set((Array.isArray(allowedTypes) ? allowedTypes : []).map((item) => String(item || "").trim().toLowerCase()));
  return columns.filter((column) => {
    const fieldType = normalizeVegaLiteTypeToken(column && column.inferred_type);
    return allowed.size === 0 || allowed.has(fieldType);
  });
}

function fieldValueType(datasetColumns, fieldName) {
  const token = toToken(fieldName);
  if (!token) return "unknown";
  const lower = token.toLowerCase();
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  const direct = columns.find((column) => toToken(column && column.name) === token);
  if (direct) return normalizeVegaLiteTypeToken(direct.inferred_type);
  const folded = columns.find((column) => toToken(column && column.name).toLowerCase() === lower);
  if (folded) return normalizeVegaLiteTypeToken(folded.inferred_type);
  return "unknown";
}

function domainValuesForField(spec, fieldName, limit = 128) {
  const token = toToken(fieldName);
  if (!token) return [];
  const rows = datasetRowsFromSpec(spec);
  if (!rows.length) return [];
  const out = [];
  const seen = new Set();
  for (let index = 0; index < rows.length; index += 1) {
    const value = rows[index][token];
    if (value === undefined || value === null || toToken(value) === "") continue;
    const key = typeof value === "string" ? value : JSON.stringify(value);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

function numericExtentForField(spec, fieldName) {
  const values = domainValuesForField(spec, fieldName, 4096)
    .map((value) => (typeof value === "number" ? value : Number(String(value).replaceAll(",", ""))))
    .filter((value) => Number.isFinite(value));
  if (!values.length) return null;
  return [Math.min(...values), Math.max(...values)];
}

function temporalExtentForField(spec, fieldName) {
  const values = domainValuesForField(spec, fieldName, 4096)
    .map((value) => {
      if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
      return toToken(value);
    })
    .filter(Boolean)
    .map((value) => ({ raw: value, date: parseMaybeDate(value) }))
    .filter((item) => item.date instanceof Date);
  if (!values.length) return null;
  values.sort((left, right) => left.date.getTime() - right.date.getTime());
  return [values[0].raw, values[values.length - 1].raw];
}

function numericSliderBounds(minValue, maxValue) {
  const lo = Number.isFinite(minValue) ? Number(minValue) : 0;
  const hi = Number.isFinite(maxValue) ? Number(maxValue) : lo + 100;
  const span = Math.abs(hi - lo);
  if (span <= 1) return [lo, hi === lo ? lo + 1 : hi, 0.01];
  if (span <= 10) return [lo, hi, 0.1];
  return [lo, hi, 1];
}

function preferredFilterField(spec, datasetColumns, existingField = "") {
  const current = toToken(existingField);
  if (current) return current;
  const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : {};
  for (const channel of ["x", "y", "color", "row", "column"]) {
    const def = encoding[channel];
    if (!def || typeof def !== "object") continue;
    const field = toToken(def.field);
    if (!field) continue;
    const type = normalizeVegaLiteTypeToken(def.type || fieldValueType(datasetColumns, field));
    if (type === "nominal" || type === "ordinal") return field;
  }
  for (const channel of ["x", "y", "color", "row", "column"]) {
    const def = encoding[channel];
    if (!def || typeof def !== "object") continue;
    const field = toToken(def.field);
    if (field) return field;
  }
  const nominal = fieldChoicesByType(datasetColumns, ["nominal", "ordinal"])[0];
  if (nominal && toToken(nominal.name)) return toToken(nominal.name);
  const quantitative = fieldChoicesByType(datasetColumns, ["quantitative"])[0];
  if (quantitative && toToken(quantitative.name)) return toToken(quantitative.name);
  const temporal = fieldChoicesByType(datasetColumns, ["temporal"])[0];
  if (temporal && toToken(temporal.name)) return toToken(temporal.name);
  const first = Array.isArray(datasetColumns) ? datasetColumns[0] : null;
  return toToken(first && first.name);
}

export function transformChannelChoices() {
  return [
    { label: "x", value: "x" },
    { label: "y", value: "y" },
  ];
}

function encodingField(spec, channel) {
  const def = getJsonPointerValue(spec, `/encoding/${String(channel || "").trim().toLowerCase()}`);
  if (!def || typeof def !== "object") return { field: "", type: "unknown" };
  return {
    field: toToken(def.field),
    type: normalizeVegaLiteTypeToken(def.type),
  };
}

function setEncodingField(spec, channel, field, type) {
  const target = String(channel || "").trim().toLowerCase() === "x" ? "x" : "y";
  setJsonPointerValue(spec, `/encoding/${target}/field`, field);
  setJsonPointerValue(spec, `/encoding/${target}/type`, type);
}

function encodingFieldsInPriority(spec) {
  const out = [];
  const seen = new Set();
  for (const channel of ["x", "y", "color", "size", "shape", "stroke", "fill", "opacity", "row", "column", "detail", "text"]) {
    const field = encodingField(spec, channel).field;
    if (!field || seen.has(field)) continue;
    seen.add(field);
    out.push(field);
  }
  return out;
}

export function chooseTransformSourceField({ spec, datasetColumns, op, existingField = "" }) {
  const current = toToken(existingField);
  if (current) return current;
  const opToken = toToken(op).toLowerCase();
  const numericPreferred = new Set(["aggregate", "joinaggregate", "bin", "density", "extent", "regression", "window"]);
  const preferredTypes = numericPreferred.has(opToken)
    ? new Set(["quantitative"])
    : new Set(["nominal", "ordinal", "quantitative", "temporal"]);
  for (const field of encodingFieldsInPriority(spec)) {
    if (preferredTypes.has(fieldValueType(datasetColumns, field))) return field;
  }
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  for (let index = 0; index < columns.length; index += 1) {
    const name = toToken(columns[index] && columns[index].name);
    if (!name) continue;
    if (preferredTypes.has(fieldValueType(datasetColumns, name))) return name;
  }
  return toToken(columns[0] && columns[0].name);
}

export function transformTargetDefault(spec, fallback = "y") {
  const yField = encodingField(spec, "y").field;
  if (yField) return "y";
  const xField = encodingField(spec, "x").field;
  if (xField) return "x";
  return String(fallback || "y").trim().toLowerCase() === "x" ? "x" : "y";
}

export function inferAggregateSource(spec, datasetColumns) {
  const y = encodingField(spec, "y");
  const x = encodingField(spec, "x");
  if (y.field && y.type === "quantitative") return { sourceChannel: "y", sourceField: y.field };
  if (x.field && x.type === "quantitative") return { sourceChannel: "x", sourceField: x.field };
  if (y.field) return { sourceChannel: "y", sourceField: y.field };
  if (x.field) return { sourceChannel: "x", sourceField: x.field };
  const quantitative = fieldChoicesByType(datasetColumns, ["quantitative"])[0];
  if (quantitative) return { sourceChannel: "y", sourceField: toToken(quantitative.name) };
  return { sourceChannel: "y", sourceField: chooseTransformSourceField({ spec, datasetColumns, op: "aggregate" }) };
}

export function normalizeWindowProfile(value, fallback = "rank_rows") {
  const token = toToken(value).toLowerCase();
  const allowed = new Set(WINDOW_PROFILE_CHOICES.map((choice) => String(choice.value || "").trim()));
  if (allowed.has(token)) return token;
  return allowed.has(fallback) ? fallback : "rank_rows";
}

function windowAliasForProfile(profile, sourceField = "") {
  const normalized = normalizeWindowProfile(profile);
  const source = toToken(sourceField);
  if (normalized === "rank_rows") return "row_number";
  if (normalized === "dense_rank") return "dense_rank";
  if (normalized === "percent_rank") return "percent_rank";
  if (normalized === "running_total") return source ? `${source}_running_total` : "running_total";
  if (normalized === "moving_average") return source ? `${source}_moving_avg` : "moving_average";
  if (normalized === "previous_value") return source ? `${source}_prev` : "previous_value";
  if (normalized === "next_value") return source ? `${source}_next` : "next_value";
  if (normalized === "ntile_buckets") return "ntile_bucket";
  return "row_number";
}

function windowSourceFromStep(step) {
  const clause = step && Array.isArray(step.window) ? step.window[0] : null;
  return toToken(clause && clause.field);
}

export function windowProfileFromStep(step) {
  const clause = step && Array.isArray(step.window) ? step.window[0] : null;
  if (!clause || typeof clause !== "object") return "rank_rows";
  const op = toToken(clause.op).toLowerCase();
  const frame = step && Array.isArray(step.frame) ? step.frame : null;
  if (op === "row_number") return "rank_rows";
  if (op === "dense_rank") return "dense_rank";
  if (op === "percent_rank") return "percent_rank";
  if (op === "sum") {
    const hi = frame && frame.length > 1 ? Number(frame[1]) : NaN;
    return frame && frame[0] == null && Number.isFinite(hi) && hi === 0 ? "running_total" : "running_total";
  }
  if (op === "mean") return "moving_average";
  if (op === "lag") return "previous_value";
  if (op === "lead") return "next_value";
  if (op === "ntile") return "ntile_buckets";
  return "rank_rows";
}

export function windowTargetChannelForAlias(spec, alias, fallback = "y") {
  const token = toToken(alias);
  if (token) {
    if (encodingField(spec, "x").field === token) return "x";
    if (encodingField(spec, "y").field === token) return "y";
  }
  return transformTargetDefault(spec, fallback);
}

export function windowDefaultSourceField(spec, datasetColumns) {
  for (const channel of ["y", "x", "color", "size"]) {
    const { field } = encodingField(spec, channel);
    if (!field) continue;
    if (fieldValueType(datasetColumns, field) === "quantitative") return field;
  }
  const quantitative = fieldChoicesByType(datasetColumns, ["quantitative"])[0];
  if (quantitative) return toToken(quantitative.name);
  return chooseTransformSourceField({ spec, datasetColumns, op: "window" });
}

export function windowDefaultProfile(spec, datasetColumns) {
  const sourceField = windowDefaultSourceField(spec, datasetColumns);
  const sourceType = fieldValueType(datasetColumns, sourceField);
  let hasNaturalOrder = false;
  for (const channel of ["x", "y"]) {
    const type = encodingField(spec, channel).type;
    if (type === "temporal" || type === "ordinal" || type === "quantitative") {
      hasNaturalOrder = true;
      break;
    }
  }
  if (sourceField && sourceType === "quantitative" && hasNaturalOrder) return "moving_average";
  return "rank_rows";
}

function windowSortField(spec, targetChannel, sourceField, datasetColumns) {
  const opposite = targetChannel === "y" ? "x" : "y";
  const oppositeField = encodingField(spec, opposite).field;
  if (oppositeField) return oppositeField;
  for (const channel of ["x", "y", "row", "column", "facet", "detail", "color"]) {
    const { field, type } = encodingField(spec, channel);
    if (!field) continue;
    if (type === "temporal" || type === "ordinal") return field;
    if ((channel === "x" || channel === "y") && type === "quantitative") return field;
  }
  const source = toToken(sourceField);
  if (source) return source;
  return windowDefaultSourceField(spec, datasetColumns);
}

function windowGroupbyFields(spec, sourceField, sortField) {
  const source = toToken(sourceField);
  const sortToken = toToken(sortField);
  const out = [];
  const seen = new Set();
  for (const channel of ["row", "column", "facet", "detail", "color"]) {
    const { field, type } = encodingField(spec, channel);
    if (!field || seen.has(field) || field === source || field === sortToken) continue;
    if (channel === "color" && type !== "nominal" && type !== "ordinal") continue;
    seen.add(field);
    out.push(field);
  }
  return out;
}

export function windowSpanFromStep(step) {
  const frame = step && Array.isArray(step.frame) ? step.frame : null;
  if (frame && frame.length >= 2) {
    const lo = Number(frame[0]);
    const hi = Number(frame[1]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      let span = Math.round(hi - lo + 1);
      span = Math.max(3, Math.min(31, span));
      if (span % 2 === 0) span = span < 31 ? span + 1 : span - 1;
      return span;
    }
  }
  return 5;
}

function windowFrameFromSpan(span) {
  let clamped = Math.max(3, Math.min(31, Number(span) || 5));
  if (clamped % 2 === 0) clamped = clamped < 31 ? clamped + 1 : clamped - 1;
  const half = Math.floor(clamped / 2);
  return [-half, half];
}

export function windowOffsetFromStep(step) {
  const clause = step && Array.isArray(step.window) ? step.window[0] : null;
  const raw = Number(clause && clause.param);
  const value = Number.isFinite(raw) ? Math.round(raw) : 1;
  return Math.max(1, Math.min(30, value));
}

export function windowBucketsFromStep(step) {
  const clause = step && Array.isArray(step.window) ? step.window[0] : null;
  const raw = Number(clause && clause.param);
  const value = Number.isFinite(raw) ? Math.round(raw) : 4;
  return Math.max(2, Math.min(20, value));
}

export function windowStepForProfile(profile, { sourceField = "", targetChannel = "y", datasetColumns = [], spec = null, span = 5, offset = 1, buckets = 4 } = {}) {
  const normalized = normalizeWindowProfile(profile);
  const source = toToken(sourceField);
  const effectiveProfile = WINDOW_PROFILE_NEEDS_SOURCE.has(normalized) && !source ? "rank_rows" : normalized;
  const alias = windowAliasForProfile(effectiveProfile, source);
  const clause = { as: alias };
  const step = { window: [clause] };
  if (effectiveProfile === "rank_rows") {
    clause.op = "row_number";
  } else if (effectiveProfile === "dense_rank") {
    clause.op = "dense_rank";
  } else if (effectiveProfile === "percent_rank") {
    clause.op = "percent_rank";
  } else if (effectiveProfile === "running_total") {
    clause.op = "sum";
    clause.field = source;
    step.frame = [null, 0];
  } else if (effectiveProfile === "moving_average") {
    clause.op = "mean";
    clause.field = source;
    step.frame = windowFrameFromSpan(span);
  } else if (effectiveProfile === "previous_value") {
    clause.op = "lag";
    clause.field = source;
    clause.param = Math.max(1, Math.min(30, Number(offset) || 1));
  } else if (effectiveProfile === "next_value") {
    clause.op = "lead";
    clause.field = source;
    clause.param = Math.max(1, Math.min(30, Number(offset) || 1));
  } else if (effectiveProfile === "ntile_buckets") {
    clause.op = "ntile";
    clause.param = Math.max(2, Math.min(20, Number(buckets) || 4));
  }
  if (spec && typeof spec === "object") {
    const sortField = windowSortField(spec, targetChannel === "x" ? "x" : "y", source, datasetColumns);
    if (sortField) step.sort = [{ field: sortField, order: "ascending" }];
    const groupby = windowGroupbyFields(spec, source, sortField);
    if (groupby.length) step.groupby = groupby;
  }
  return { step, alias };
}

export function normalizeRegressionMethod(value, fallback = "linear") {
  const token = toToken(value).toLowerCase();
  if (["linear", "log", "exp", "pow", "quad", "poly"].includes(token)) return token;
  return ["linear", "log", "exp", "pow", "quad", "poly"].includes(fallback) ? fallback : "linear";
}

export function regressionOrderFromStep(step) {
  const raw = Number(step && step.order);
  const value = Number.isFinite(raw) ? Math.round(raw) : 2;
  return Math.max(2, Math.min(10, value));
}

function regressionDefaultFields(spec, datasetColumns) {
  const x = encodingField(spec, "x");
  const y = encodingField(spec, "y");
  const xField = x.field && (x.type === "quantitative" || x.type === "temporal")
    ? x.field
    : chooseTransformSourceField({ spec, datasetColumns, op: "regression" });
  const yField = y.field && y.type === "quantitative"
    ? y.field
    : (fieldChoicesByType(datasetColumns, ["quantitative"])[0] || {}).name || chooseTransformSourceField({ spec, datasetColumns, op: "regression" });
  return { xField: toToken(xField), yField: toToken(yField) };
}

function primaryAliasForStep(op, step) {
  const token = toToken(op).toLowerCase();
  if (!step || typeof step !== "object") return "";
  if (token === "aggregate" || token === "joinaggregate") {
    const clause = Array.isArray(step[token]) ? step[token][0] : null;
    return toToken(clause && clause.as);
  }
  if (token === "bin") return toToken(step.as);
  if (token === "flatten") {
    const list = Array.isArray(step.as) ? step.as : [];
    return toToken(list[0]);
  }
  if (token === "window") {
    const clause = Array.isArray(step.window) ? step.window[0] : null;
    return toToken(clause && clause.as);
  }
  if (token === "density" || token === "regression") {
    const list = Array.isArray(step.as) ? step.as : [];
    return toToken(list[0]);
  }
  return "";
}

function findTransformStep(spec, pending) {
  const transforms = Array.isArray(spec && spec.transform) ? spec.transform : [];
  const explicitIndex = Number(pending && pending.transform_index);
  if (Number.isInteger(explicitIndex) && explicitIndex >= 0 && explicitIndex < transforms.length) {
    const step = transforms[explicitIndex];
    if (step && typeof step === "object") {
      return {
        transformIndex: explicitIndex,
        step,
        op: toToken(pending && pending.transform_op).toLowerCase(),
      };
    }
  }
  const pointer = toToken(pending && pending.target_json_pointer);
  const match = pointer.match(/^\/transform\/(\d+)\//);
  if (match) {
    const index = Number(match[1]);
    if (Number.isInteger(index) && index >= 0 && index < transforms.length) {
      const step = transforms[index];
      if (step && typeof step === "object") {
        return {
          transformIndex: index,
          step,
          op: toToken(pending && pending.transform_op).toLowerCase(),
        };
      }
    }
  }
  return { transformIndex: -1, step: null, op: toToken(pending && pending.transform_op).toLowerCase() };
}

export function buildFilterPredicate(fieldName, fieldType, state = {}) {
  const field = toToken(fieldName);
  const type = normalizeVegaLiteTypeToken(fieldType);
  if (!field) {
    return { not: { equal: "", field: "" } };
  }
  if (type === "quantitative") {
    const numeric = state.numericRange;
    const extent = Array.isArray(numeric) && numeric.length >= 2 ? numeric : [0, 100];
    const lo = Number.isFinite(Number(extent[0])) ? Number(extent[0]) : 0;
    const hi = Number.isFinite(Number(extent[1])) ? Number(extent[1]) : lo;
    return { field, range: [Math.min(lo, hi), Math.max(lo, hi)] };
  }
  if (type === "temporal") {
    const temporal = Array.isArray(state.temporalRange) && state.temporalRange.length >= 2 ? state.temporalRange : ["2000-01-01", "2001-01-01"];
    return { field, range: [toToken(temporal[0]) || "2000-01-01", toToken(temporal[1]) || toToken(temporal[0]) || "2000-01-01"] };
  }
  const mode = toToken(state.mode).toLowerCase() === "include" ? "include" : "exclude";
  const values = Array.isArray(state.nominalValues)
    ? state.nominalValues.filter((item) => item !== undefined && item !== null && toToken(item) !== "")
    : [];
  let base = null;
  if (values.length <= 0) base = { equal: "", field };
  else if (values.length === 1) base = { equal: values[0], field };
  else base = { oneOf: values, field };
  return mode === "exclude" ? { not: base } : base;
}

function extractFilterState(filterNode) {
  const out = {
    field: "",
    mode: "exclude",
    nominalValues: [],
    numericRange: null,
    temporalRange: null,
  };
  const node = filterNode && typeof filterNode === "object" ? filterNode : null;
  if (!node) return out;
  const normalized = node.not && typeof node.not === "object" ? node.not : node;
  out.mode = node.not ? "exclude" : "include";
  out.field = toToken(normalized.field);
  if (Array.isArray(normalized.oneOf)) {
    out.nominalValues = normalized.oneOf.slice();
    return out;
  }
  if (Object.prototype.hasOwnProperty.call(normalized, "equal")) {
    const equalValue = normalized.equal;
    if (equalValue !== "") out.nominalValues = [equalValue];
    return out;
  }
  if (Array.isArray(normalized.range) && normalized.range.length >= 2) {
    const start = normalized.range[0];
    const end = normalized.range[1];
    const startDate = parseMaybeDate(toToken(start));
    const endDate = parseMaybeDate(toToken(end));
    if (startDate && endDate) {
      out.temporalRange = [toToken(start), toToken(end)];
      return out;
    }
    out.numericRange = [Number(start), Number(end)];
  }
  return out;
}

export function filterPendingContext(spec, datasetColumns, fieldName, filterNode = null) {
  const field = preferredFilterField(spec, datasetColumns, fieldName);
  const fieldType = fieldValueType(datasetColumns, field);
  const parsed = extractFilterState(filterNode || {});
  if (fieldType === "quantitative") {
    const extent = numericExtentForField(spec, field) || [0, 100];
    const current = Array.isArray(parsed.numericRange) ? parsed.numericRange : extent.slice();
    const lo = Number.isFinite(Number(current[0])) ? Number(current[0]) : Number(extent[0]);
    const hi = Number.isFinite(Number(current[1])) ? Number(current[1]) : Number(extent[1]);
    const [sliderMin, sliderMax, sliderStep] = numericSliderBounds(Number(extent[0]), Number(extent[1]));
    return {
      field,
      fieldType,
      numericMin: Math.min(lo, hi),
      numericMax: Math.max(lo, hi),
      sliderMin,
      sliderMax,
      sliderStep,
    };
  }
  if (fieldType === "temporal") {
    const extent = temporalExtentForField(spec, field) || ["2000-01-01", "2001-01-01"];
    const current = Array.isArray(parsed.temporalRange) ? parsed.temporalRange : extent.slice();
    const start = toToken(current[0]) || extent[0];
    const end = toToken(current[1]) || start;
    return {
      field,
      fieldType,
      temporalStart: start,
      temporalEnd: end,
    };
  }
  const nominalChoices = domainValuesForField(spec, field, 256).map((value) => ({ label: String(value), value }));
  const choiceKeys = new Set(nominalChoices.map((choice) => String(choice.value)));
  let nominalValues = Array.isArray(parsed.nominalValues) ? parsed.nominalValues.filter((item) => choiceKeys.has(String(item))) : [];
  if (!nominalValues.length && nominalChoices.length > 0) nominalValues = [nominalChoices[0].value];
  return {
    field,
    fieldType: fieldType === "ordinal" ? "nominal" : fieldType,
    mode: toToken(parsed.mode).toLowerCase() === "include" ? "include" : "exclude",
    nominalChoices,
    nominalValues,
  };
}

function latestAggregateStep(spec) {
  const transforms = Array.isArray(spec && spec.transform) ? spec.transform : [];
  for (let index = transforms.length - 1; index >= 0; index -= 1) {
    const step = transforms[index];
    if (step && typeof step === "object" && Array.isArray(step.aggregate)) {
      return step;
    }
  }
  return null;
}

function dedupePreserve(items) {
  const out = [];
  const seen = new Set();
  (Array.isArray(items) ? items : []).forEach((item) => {
    const token = toToken(item);
    if (!token || seen.has(token)) return;
    seen.add(token);
    out.push(token);
  });
  return out;
}

function aggregateAlias(field, op) {
  const opToken = toToken(op) || "count";
  const fieldToken = toToken(field);
  return fieldToken ? `${fieldToken}_${opToken}` : "count";
}

function gatherEncodingRefs(spec) {
  const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : {};
  const out = [];
  for (const channel of Object.keys(encoding)) {
    const def = encoding[channel];
    if (!def || typeof def !== "object") continue;
    const field = toToken(def.field);
    if (!field) continue;
    out.push({ channel, field, type: normalizeVegaLiteTypeToken(def.type) });
  }
  return out;
}

function reconcileAggregateSpec(spec, datasetColumns, preferredTargetChannel = "") {
  const warnings = [];
  const step = latestAggregateStep(spec);
  if (!step) return warnings;
  const aggregateDefs = Array.isArray(step.aggregate) ? step.aggregate : [];
  if (!aggregateDefs.length) return warnings;
  const sourceToAlias = new Map();
  const aliases = [];
  aggregateDefs.forEach((clause) => {
    if (!clause || typeof clause !== "object") return;
    const op = toToken(clause.op) || "count";
    const field = toToken(clause.field);
    const alias = aggregateAlias(field, op);
    if (clause.op !== op) clause.op = op;
    if (field) clause.field = field;
    else delete clause.field;
    clause.as = alias;
    if (field) sourceToAlias.set(field, alias);
    aliases.push(alias);
  });
  const aliasList = dedupePreserve(aliases);
  const aliasSet = new Set(aliasList);
  const refs = gatherEncodingRefs(spec);
  let rewrote = false;
  refs.forEach((ref) => {
    const alias = sourceToAlias.get(ref.field);
    if (!alias || ref.channel === (preferredTargetChannel || "")) return;
    if (ref.channel === "x" || ref.channel === "y" || ref.channel === "color" || ref.channel === "size") {
      if (ref.type === "quantitative" || ref.channel === "color" || ref.channel === "size") {
        setEncodingField(spec, ref.channel, alias, "quantitative");
        rewrote = true;
      }
    }
  });
  if (rewrote) warnings.push("aggregate_source_rewritten_to_alias");

  const preferred = toToken(preferredTargetChannel).toLowerCase();
  let targetChannel = preferred === "x" || preferred === "y" ? preferred : "";
  const xField = encodingField(spec, "x").field;
  const yField = encodingField(spec, "y").field;
  if (!targetChannel) {
    if (yField && (aliasSet.has(yField) || sourceToAlias.has(yField))) targetChannel = "y";
    else if (xField && (aliasSet.has(xField) || sourceToAlias.has(xField))) targetChannel = "x";
    else targetChannel = yField ? "y" : "x";
  }
  let targetAlias = aliasList[0] || "";
  const currentTargetField = encodingField(spec, targetChannel).field;
  if (aliasSet.has(currentTargetField)) targetAlias = currentTargetField;
  else if (sourceToAlias.has(currentTargetField)) targetAlias = sourceToAlias.get(currentTargetField);
  if (targetAlias) setEncodingField(spec, targetChannel, targetAlias, "quantitative");

  const groupby = [];
  const seenGroupby = new Set();
  gatherEncodingRefs(spec).forEach((ref) => {
    if (!ref.field || aliasSet.has(ref.field)) return;
    if (seenGroupby.has(ref.field)) return;
    seenGroupby.add(ref.field);
    groupby.push(ref.field);
  });
  const previousGroupby = dedupePreserve(step.groupby || []);
  if (groupby.length) step.groupby = groupby;
  else delete step.groupby;
  if (JSON.stringify(groupby) !== JSON.stringify(previousGroupby) && groupby.length) {
    warnings.push("aggregate_groupby_expanded");
  }

  const opposite = targetChannel === "x" ? "y" : "x";
  const oppositeField = encodingField(spec, opposite).field;
  const dimension = oppositeField && !aliasSet.has(oppositeField) ? oppositeField : groupby.find((field) => !aliasSet.has(field));
  if (dimension) {
    setEncodingField(spec, opposite, dimension, fieldValueType(datasetColumns, dimension) || "nominal");
  }
  return warnings;
}

export function applyAggregateTargetChannelLocal({ spec, targetChannel, datasetColumns }) {
  if (!spec || typeof spec !== "object") return { applied: false, warnings: [] };
  const channel = toToken(targetChannel).toLowerCase();
  if (channel !== "x" && channel !== "y") return { applied: false, warnings: [] };
  const warnings = reconcileAggregateSpec(spec, datasetColumns, channel);
  return { applied: true, warnings };
}

export function applyTransformSemanticPendingLocal({ spec, optionLike = null, pending, value, datasetColumns = [] }) {
  if (!spec || typeof spec !== "object") return { applied: false, warnings: [] };
  const semanticKey = toToken(pending && pending.semantic_key).toLowerCase();
  if (!SUPPORTED_TRANSFORM_SEMANTIC_KEYS.has(semanticKey)) return { applied: false, warnings: [] };
  const { step, op } = findTransformStep(spec, pending);
  if (!step || typeof step !== "object") return { applied: false, warnings: [] };

  if (op === "filter") {
    const parsed = extractFilterState(step.filter || {});
    let field = preferredFilterField(spec, datasetColumns, parsed.field);
    let fieldType = fieldValueType(datasetColumns, field);
    let mode = parsed.mode === "include" ? "include" : "exclude";
    let nominalValues = Array.isArray(parsed.nominalValues) ? parsed.nominalValues.slice() : [];
    let numericRange = Array.isArray(parsed.numericRange) ? parsed.numericRange.slice() : null;
    let temporalRange = Array.isArray(parsed.temporalRange) ? parsed.temporalRange.slice() : null;

    if (semanticKey === "filter_field") {
      field = preferredFilterField(spec, datasetColumns, value);
      fieldType = fieldValueType(datasetColumns, field);
      const next = filterPendingContext(spec, datasetColumns, field, null);
      mode = next.mode || "exclude";
      nominalValues = next.nominalValues || [];
      numericRange = next.fieldType === "quantitative" ? [next.numericMin, next.numericMax] : null;
      temporalRange = next.fieldType === "temporal" ? [next.temporalStart, next.temporalEnd] : null;
    } else if (semanticKey === "filter_mode") {
      mode = toToken(value).toLowerCase() === "include" ? "include" : "exclude";
    } else if (semanticKey === "filter_nominal_values") {
      nominalValues = Array.isArray(value) ? value.slice() : value == null ? [] : [value];
    } else if (semanticKey === "filter_numeric_min" || semanticKey === "filter_numeric_max") {
      const fallback = filterPendingContext(spec, datasetColumns, field, step.filter || {});
      const currentLo = numericRange && Number.isFinite(Number(numericRange[0])) ? Number(numericRange[0]) : Number(fallback.numericMin);
      const currentHi = numericRange && Number.isFinite(Number(numericRange[1])) ? Number(numericRange[1]) : Number(fallback.numericMax);
      const nextValue = Number(value);
      const nextLo = semanticKey.endsWith("min") && Number.isFinite(nextValue) ? nextValue : currentLo;
      const nextHi = semanticKey.endsWith("max") && Number.isFinite(nextValue) ? nextValue : currentHi;
      numericRange = [Math.min(nextLo, nextHi), Math.max(nextLo, nextHi)];
    } else if (semanticKey === "filter_temporal_start" || semanticKey === "filter_temporal_end") {
      const fallback = filterPendingContext(spec, datasetColumns, field, step.filter || {});
      const currentStart = temporalRange && temporalRange[0] ? temporalRange[0] : fallback.temporalStart;
      const currentEnd = temporalRange && temporalRange[1] ? temporalRange[1] : fallback.temporalEnd;
      temporalRange = semanticKey.endsWith("start")
        ? [toToken(value) || currentStart, currentEnd]
        : [currentStart, toToken(value) || currentEnd];
    }

    step.filter = buildFilterPredicate(field, fieldType, { mode, nominalValues, numericRange, temporalRange });
    return { applied: true, warnings: [] };
  }

  if (op === "window") {
    const currentProfile = windowProfileFromStep(step);
    let profile = currentProfile;
    let sourceField = windowSourceFromStep(step);
    if (!sourceField) {
      // When step has no field (e.g. rank_rows profile), check the user's
      // selected source field from pending inputs before falling back to default.
      const sourcePending = Array.isArray(optionLike && optionLike.pending_inputs)
        ? optionLike.pending_inputs.find((item) =>
            item && typeof item === "object" &&
            toToken(item.action_unit_id) === toToken(pending && pending.action_unit_id) &&
            toToken(item.semantic_key).toLowerCase() === "source_field"
          )
        : null;
      const pendingSourceValue = sourcePending
        ? toToken(sourcePending.resolved_value ?? sourcePending.default_value)
        : "";
      sourceField = pendingSourceValue || windowDefaultSourceField(spec, datasetColumns);
    }
    let span = windowSpanFromStep(step);
    let offset = windowOffsetFromStep(step);
    let buckets = windowBucketsFromStep(step);
    let targetChannel = windowTargetChannelForAlias(spec, primaryAliasForStep("window", step), transformTargetDefault(spec, "y"));
    const oldAlias = primaryAliasForStep("window", step);

    if (semanticKey === "window_profile") profile = normalizeWindowProfile(value, currentProfile);
    else if (semanticKey === "source_field") sourceField = chooseTransformSourceField({ spec, datasetColumns, op: "window", existingField: value });
    else if (semanticKey === "window_span") {
      span = Math.max(3, Math.min(31, Math.round(Number(value) || span)));
      if (span % 2 === 0) span = span < 31 ? span + 1 : span - 1;
    } else if (semanticKey === "window_offset") offset = Math.max(1, Math.min(30, Math.round(Number(value) || offset)));
    else if (semanticKey === "window_buckets") buckets = Math.max(2, Math.min(20, Math.round(Number(value) || buckets)));
    else if (semanticKey === "target_channel") targetChannel = toToken(value).toLowerCase() === "x" ? "x" : "y";

    const built = windowStepForProfile(profile, { sourceField, targetChannel, datasetColumns, spec, span, offset, buckets });
    step.window = built.step.window;
    if (built.step.frame) step.frame = built.step.frame;
    else delete step.frame;
    if (built.step.sort) step.sort = built.step.sort;
    else delete step.sort;
    if (built.step.groupby) step.groupby = built.step.groupby;
    else delete step.groupby;

    const newAlias = built.alias;
    if (oldAlias && oldAlias !== newAlias) {
      ["x", "y"].forEach((channel) => {
        if (encodingField(spec, channel).field === oldAlias) {
          setEncodingField(spec, channel, newAlias, "quantitative");
        }
      });
    }
    setEncodingField(spec, targetChannel, newAlias, "quantitative");
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "source_field") {
    const field = chooseTransformSourceField({ spec, datasetColumns, op, existingField: value });
    if (!field) return { applied: false, warnings: [] };
    if (op === "aggregate" || op === "joinaggregate") {
      const clause = Array.isArray(step[op]) ? step[op][0] : null;
      if (!clause || typeof clause !== "object") return { applied: false, warnings: [] };
      clause.field = field;
      clause.as = aggregateAlias(field, clause.op || "count");
      const warnings = reconcileAggregateSpec(spec, datasetColumns, "");
      return { applied: true, warnings };
    }
    if (op === "bin") {
      const oldAlias = toToken(step.as);
      step.field = field;
      step.as = `${field}_bin`;
      const targetPending = Array.isArray(optionLike && optionLike.pending_inputs)
        ? optionLike.pending_inputs.find((item) => toToken(item && item.action_unit_id) === toToken(pending && pending.action_unit_id) && toToken(item && item.semantic_key).toLowerCase() === "target_channel")
        : null;
      const targetChannel = toToken(targetPending && (targetPending.resolved_value ?? targetPending.default_value)).toLowerCase() === "x" ? "x" : "y";
      if (oldAlias && encodingField(spec, targetChannel).field === oldAlias) setEncodingField(spec, targetChannel, step.as, "quantitative");
      else setEncodingField(spec, targetChannel, step.as, "quantitative");
      return { applied: true, warnings: [] };
    }
    if (op === "density") {
      step.density = field;
      step.as = [`${field}_value`, `${field}_density`];
      // Density always maps x=value (sampled x-axis), y=density (probability density)
      setEncodingField(spec, "x", step.as[0], "quantitative");
      setEncodingField(spec, "y", step.as[1], "quantitative");
      return { applied: true, warnings: [] };
    }
    if (op === "extent") {
      const oldParam = toToken(step.param);
      const nextParam = `${field}_extent`;
      step.extent = field;
      step.param = nextParam;
      ["x", "y"].forEach((channel) => {
        const boundField = encodingField(spec, channel).field;
        const currentDomain = getJsonPointerValue(spec, `/encoding/${channel}/scale/domain`);
        if (boundField === field || (currentDomain && typeof currentDomain === "object" && toToken(currentDomain.param) === oldParam)) {
          setJsonPointerValue(spec, `/encoding/${channel}/scale/domain`, { param: nextParam });
        }
      });
      return { applied: true, warnings: [] };
    }
    if (op === "flatten") {
      step.flatten = [field];
      step.as = [`${field}_flat`];
      return { applied: true, warnings: [] };
    }
    if (op === "impute") {
      step.impute = field;
      return { applied: true, warnings: [] };
    }
    if (op === "regression") {
      const currentOn = toToken(step.on) || regressionDefaultFields(spec, datasetColumns).xField;
      step.regression = field;
      step.as = [`${currentOn}_out`, `${field}_fit`];
      setEncodingField(spec, "x", step.as[0], fieldValueType(datasetColumns, currentOn) === "temporal" ? "temporal" : "quantitative");
      setEncodingField(spec, "y", step.as[1], "quantitative");
      return { applied: true, warnings: [] };
    }
    if (op === "timeunit" || op === "timeUnit") {
      step.field = field;
      if (!toToken(step.as)) step.as = `${field}_time`;
      return { applied: true, warnings: [] };
    }
  }

  if (semanticKey === "on_field" && op === "regression") {
    const field = chooseTransformSourceField({ spec, datasetColumns, op: "regression", existingField: value });
    if (!field) return { applied: false, warnings: [] };
    const currentY = toToken(step.regression) || regressionDefaultFields(spec, datasetColumns).yField;
    step.on = field;
    step.as = [`${field}_out`, `${currentY}_fit`];
    setEncodingField(spec, "x", step.as[0], fieldValueType(datasetColumns, field) === "temporal" ? "temporal" : "quantitative");
    setEncodingField(spec, "y", step.as[1], "quantitative");
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "key_field" && op === "impute") {
    const field = chooseTransformSourceField({ spec, datasetColumns, op: "impute", existingField: value });
    if (!field) return { applied: false, warnings: [] };
    step.key = field;
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "target_channel") {
    const channel = toToken(value).toLowerCase() === "x" ? "x" : "y";
    if (op === "aggregate") {
      const warnings = reconcileAggregateSpec(spec, datasetColumns, channel);
      return { applied: true, warnings };
    }
    if (op === "bin") {
      setEncodingField(spec, channel, toToken(step.as) || `${toToken(step.field)}_bin`, "quantitative");
      return { applied: true, warnings: [] };
    }
    if (op === "joinaggregate") {
      const alias = primaryAliasForStep(op, step);
      if (alias) setEncodingField(spec, channel, alias, "quantitative");
      return { applied: true, warnings: [] };
    }
    if (op === "flatten") {
      const alias = primaryAliasForStep(op, step);
      if (alias) setEncodingField(spec, channel, alias, fieldValueType(datasetColumns, toToken(step.flatten && step.flatten[0])) || "nominal");
      return { applied: true, warnings: [] };
    }
    if (op === "window") {
      const alias = primaryAliasForStep(op, step);
      if (alias) setEncodingField(spec, channel, alias, "quantitative");
      return { applied: true, warnings: [] };
    }
    if (op === "density") {
      const aliases = Array.isArray(step.as) ? step.as : [];
      const primary = toToken(aliases[0]);
      const secondary = toToken(aliases[1]);
      if (channel === "x") {
        if (primary) setEncodingField(spec, "x", primary, "quantitative");
        if (secondary) setEncodingField(spec, "y", secondary, "quantitative");
      } else {
        if (primary) setEncodingField(spec, "y", primary, "quantitative");
        if (secondary) setEncodingField(spec, "x", secondary, "quantitative");
      }
      return { applied: true, warnings: [] };
    }
  }

  if (semanticKey === "aggregate_op" && (op === "aggregate" || op === "joinaggregate")) {
    const clause = Array.isArray(step[op]) ? step[op][0] : null;
    if (!clause || typeof clause !== "object") return { applied: false, warnings: [] };
    clause.op = toToken(value) || "count";
    clause.as = aggregateAlias(clause.field, clause.op);
    const warnings = op === "aggregate" ? reconcileAggregateSpec(spec, datasetColumns, "") : [];
    return { applied: true, warnings };
  }

  if (semanticKey === "groupby_fields") {
    const values = Array.isArray(value) ? value.map((item) => toToken(item)).filter(Boolean) : [];
    if (values.length) step.groupby = dedupePreserve(values);
    else delete step.groupby;
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "regression_groupby_field" && op === "regression") {
    const field = toToken(value);
    if (field) step.groupby = [field];
    else delete step.groupby;
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "density_cumulative" && op === "density") {
    const isCdf = value === true || toToken(value).toLowerCase() === "true";
    if (isCdf) step.cumulative = true;
    else delete step.cumulative;
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "density_bandwidth" && op === "density") {
    const bw = Number(value);
    if (Number.isFinite(bw) && bw > 0) step.bandwidth = bw;
    else delete step.bandwidth;
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "regression_method" && op === "regression") {
    const method = normalizeRegressionMethod(value, normalizeRegressionMethod(step.method, "linear"));
    step.method = method;
    if (method !== "poly") delete step.order;
    return { applied: true, warnings: [] };
  }

  if (semanticKey === "regression_order" && op === "regression") {
    const method = normalizeRegressionMethod(step.method, "linear");
    if (method !== "poly") {
      delete step.order;
      return { applied: true, warnings: [] };
    }
    const numeric = Math.round(Number(value));
    step.order = Math.max(2, Math.min(10, Number.isFinite(numeric) ? numeric : 2));
    return { applied: true, warnings: [] };
  }

  return { applied: false, warnings: [] };
}

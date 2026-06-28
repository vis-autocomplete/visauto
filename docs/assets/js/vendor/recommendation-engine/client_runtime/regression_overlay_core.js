import { normalizeMergedAxisTitles } from "../axis_title_merge.js";
import { toToken, deepClone, DEFAULT_SCHEMA } from "./dataset_profile_core.js";
import { dataNodesEquivalent, extractFacetDescriptor, stripFacetFromViewSpec } from "./spec_utils.js";
const DEFAULT_LINE_COLOR = "#111111";
const DEFAULT_BAND_OPACITY = 0.18;
const REGRESSION_LINE_STROKE_WIDTH = 3;
const REGRESSION_GROUP_CHANNELS = ["color", "shape"];
const REGRESSION_BAND_LOWER_FIELD = "__regression_ci_lower";
const REGRESSION_BAND_UPPER_FIELD = "__regression_ci_upper";
const REGRESSION_GROUP_KEY_FIELD = "__regression_group_key";
const REGRESSION_SAMPLE_LIMIT = 80;

function normalizeInferredType(raw) {
  const token = toToken(raw).toLowerCase();
  if (["numeric", "number", "integer", "int", "float", "double", "quantitative"].includes(token)) {
    return "quantitative";
  }
  if (["temporal", "date", "datetime", "time"].includes(token)) return "temporal";
  if (token === "ordinal") return "ordinal";
  return "nominal";
}

function inferFieldType(fieldName, datasetColumns = [], inferTypeForField = null) {
  const token = toToken(fieldName);
  if (!token) return "nominal";
  if (typeof inferTypeForField === "function") {
    try {
      const inferred = normalizeInferredType(inferTypeForField(token));
      if (inferred) return inferred;
    } catch (_) {
      // Fall back to dataset columns.
    }
  }
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  for (const column of columns) {
    if (!column || typeof column !== "object") continue;
    if (toToken(column.name) !== token) continue;
    return normalizeInferredType(column.inferred_type);
  }
  return "nominal";
}

function parseMaybeDate(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  const token = toToken(value);
  if (!token) return null;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function collectFilterTransforms(spec) {
  const transforms = Array.isArray(spec && spec.transform) ? spec.transform : [];
  return transforms
    .filter((step) => step && typeof step === "object" && Object.prototype.hasOwnProperty.call(step, "filter"))
    .map((step) => deepClone(step));
}

function latestRegressionStep(spec) {
  const transforms = Array.isArray(spec && spec.transform) ? spec.transform : [];
  for (let index = transforms.length - 1; index >= 0; index -= 1) {
    const step = transforms[index];
    if (!step || typeof step !== "object") continue;
    if (Object.prototype.hasOwnProperty.call(step, "regression") && Object.prototype.hasOwnProperty.call(step, "on")) {
      return deepClone(step);
    }
  }
  return null;
}

export function containsRegressionTransform(spec) {
  return Boolean(latestRegressionStep(spec));
}

export function isRegressionOverlayOption(optionLike) {
  if (!optionLike || typeof optionLike !== "object") return false;
  const members = Array.isArray(optionLike.members) ? optionLike.members : [];
  if (members.some((member) => toToken(member).toLowerCase() === "transform.apply.regression")) return true;
  return containsRegressionTransform(optionLike.final_spec);
}

function baseTrackShell(sourceSpec) {
  const schema = toToken(sourceSpec && sourceSpec.$schema) || DEFAULT_SCHEMA;
  const out = { $schema: schema };
  if (sourceSpec && sourceSpec.data && typeof sourceSpec.data === "object") {
    out.data = deepClone(sourceSpec.data);
  } else {
    out.data = { values: [] };
  }
  if (sourceSpec && sourceSpec.config && typeof sourceSpec.config === "object") {
    out.config = deepClone(sourceSpec.config);
  }
  return out;
}

function encodingDef(sourceSpec, channel) {
  const encoding = sourceSpec && sourceSpec.encoding && typeof sourceSpec.encoding === "object" ? sourceSpec.encoding : null;
  const raw = encoding && encoding[channel] && typeof encoding[channel] === "object" ? encoding[channel] : null;
  return raw ? deepClone(raw) : null;
}

// Returns the encoding object from a spec that may be a top-level faceted spec
// ({ facet: {...}, spec: { layer: [...] } }) where encoding lives inside the inner spec.
function resolveInnerEncoding(sourceSpec) {
  if (!sourceSpec || typeof sourceSpec !== "object") return null;
  if (sourceSpec.encoding && typeof sourceSpec.encoding === "object") return sourceSpec.encoding;
  // Top-level faceted spec: { facet: {...}, spec: { layer: [...] } }
  const innerSpec = sourceSpec.spec && typeof sourceSpec.spec === "object" ? sourceSpec.spec : null;
  if (!innerSpec) return null;
  if (innerSpec.encoding && typeof innerSpec.encoding === "object") return innerSpec.encoding;
  // spec.layer[0] may carry the encoding
  const layer = Array.isArray(innerSpec.layer) ? innerSpec.layer : [];
  for (const layerItem of layer) {
    if (layerItem && typeof layerItem === "object" && layerItem.encoding && typeof layerItem.encoding === "object") {
      return layerItem.encoding;
    }
  }
  return null;
}

function resolvedEncodingDef(sourceSpec, channel) {
  const encoding = resolveInnerEncoding(sourceSpec);
  const raw = encoding && encoding[channel] && typeof encoding[channel] === "object" ? encoding[channel] : null;
  return raw ? deepClone(raw) : null;
}

function regressionInheritedColorEncoding(sourceSpec, groupbyFields = []) {
  const groupedField = Array.isArray(groupbyFields) && groupbyFields.length > 0 ? toToken(groupbyFields[0]) : "";
  if (!groupedField) return null;
  const colorDef = resolvedEncodingDef(sourceSpec, "color");
  if (!colorDef) return null;
  const colorField = toToken(colorDef.field);
  if (!colorField || colorField !== groupedField) return null;
  return colorDef;
}

function cleanChannelDef(definition) {
  const out = deepClone(definition || {});
  delete out.aggregate;
  delete out.stack;
  delete out.impute;
  delete out.bin;
  return out;
}

function axisTitleValue(definition) {
  const source = definition && typeof definition === "object" ? definition : {};
  if (Object.prototype.hasOwnProperty.call(source, "title")) {
    return deepClone(source.title);
  }
  const axis = source.axis && typeof source.axis === "object" ? source.axis : null;
  if (axis && Object.prototype.hasOwnProperty.call(axis, "title")) {
    return deepClone(axis.title);
  }
  return undefined;
}

function inheritRegressionAxisDef(sourceDef, field, type, fallbackTitleField = "") {
  const inherited = cleanChannelDef(sourceDef || {});
  inherited.field = toToken(field);
  inherited.type = toToken(type).toLowerCase() || inherited.type;
  const titleValue = axisTitleValue(sourceDef);
  if (titleValue !== undefined) {
    inherited.title = titleValue;
  }
  const axis = inherited.axis && typeof inherited.axis === "object" ? inherited.axis : null;
  if (axis && Object.prototype.hasOwnProperty.call(axis, "title")) {
    delete axis.title;
    if (Object.keys(axis).length === 0) delete inherited.axis;
  }
  return inherited;
}

function coerceMethod(raw) {
  const token = toToken(raw).toLowerCase();
  return ["linear", "log", "exp", "pow", "quad", "poly"].includes(token) ? token : "linear";
}

function coerceOrder(raw) {
  const numeric = Math.round(Number(raw));
  if (!Number.isFinite(numeric)) return null;
  return Math.max(2, Math.min(10, numeric));
}

function coerceGroupby(raw, xField, yField) {
  const blocked = new Set([toToken(xField), toToken(yField)].filter(Boolean));
  const values = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  values.forEach((value) => {
    const token = toToken(value);
    if (!token || blocked.has(token) || seen.has(token)) return;
    seen.add(token);
    out.push(token);
  });
  return out;
}

function buildLayeredDisplaySpec(layers) {
  const trackSpecs = (Array.isArray(layers) ? layers : [])
    .filter((item) => item && typeof item === "object")
    .map((item) => deepClone(item));
  if (trackSpecs.length === 0) return null;
  if (trackSpecs.length === 1) return trackSpecs[0];

  const schema = toToken(trackSpecs[0].$schema) || DEFAULT_SCHEMA;
  let sharedData = null;
  let sharedDataValid = true;
  let mergedConfig = {};
  let title = null;
  let width = null;
  let height = null;
  let facetDescriptor = null;

  trackSpecs.forEach((spec) => {
    if (!sharedData && spec.data && typeof spec.data === "object") {
      sharedData = deepClone(spec.data);
      return;
    }
    if (sharedDataValid && spec.data && typeof spec.data === "object" && !dataNodesEquivalent(spec.data, sharedData)) {
      sharedDataValid = false;
    }
  });
  if (!sharedDataValid) sharedData = null;

  trackSpecs.forEach((spec) => {
    if (spec.config && typeof spec.config === "object") {
      mergedConfig = { ...mergedConfig, ...deepClone(spec.config) };
    }
    if (Object.prototype.hasOwnProperty.call(spec, "title")) title = deepClone(spec.title);
    if (Object.prototype.hasOwnProperty.call(spec, "width")) width = deepClone(spec.width);
    if (Object.prototype.hasOwnProperty.call(spec, "height")) height = deepClone(spec.height);
    if (!facetDescriptor) {
      facetDescriptor = extractFacetDescriptor(spec);
    }
  });

  const children = trackSpecs.map((spec) => {
    const child = deepClone(spec);
    delete child.$schema;
    delete child.config;
    delete child.title;
    delete child.width;
    delete child.height;
    if (sharedData && child.data && dataNodesEquivalent(child.data, sharedData)) delete child.data;
    return facetDescriptor ? stripFacetFromViewSpec(child) : child;
  });

  let out = null;
  if (facetDescriptor) {
    out = {
      $schema: schema,
      facet: deepClone(facetDescriptor.facet),
      spec: { layer: children },
    };
    if (Number.isInteger(facetDescriptor.columns) && facetDescriptor.columns > 0) {
      out.columns = facetDescriptor.columns;
    }
  } else {
    out = {
      $schema: schema,
      layer: children,
    };
  }
  if (sharedData) out.data = sharedData;
  if (Object.keys(mergedConfig).length > 0) out.config = mergedConfig;
  if (title !== null) out.title = title;
  if (width !== null) out.width = width;
  if (height !== null) out.height = height;
  return normalizeMergedAxisTitles(out);
}

function mappedRegressionGroupFields(sourceSpec, datasetColumns = [], xField = "", yField = "", inferTypeForField = null) {
  const blocked = new Set([toToken(xField), toToken(yField)].filter(Boolean));
  const out = [];
  const seen = new Set();
  REGRESSION_GROUP_CHANNELS.forEach((channel) => {
    const def = resolvedEncodingDef(sourceSpec, channel);
    if (!def) return;
    const field = toToken(def.field);
    if (!field || blocked.has(field) || seen.has(field)) return;
    const type = toToken(def.type).toLowerCase() || inferFieldType(field, datasetColumns, inferTypeForField);
    if (type !== "nominal" && type !== "ordinal") return;
    seen.add(field);
    out.push({ channel, field });
  });
  return out;
}

export function regressionGroupingChoices(sourceSpec, datasetColumns = [], xField = "", yField = "", inferTypeForField = null) {
  const mapped = mappedRegressionGroupFields(sourceSpec, datasetColumns, xField, yField, inferTypeForField);
  const choices = [{ label: "Overall", value: "" }];
  mapped.forEach(({ channel, field }) => {
    choices.push({
      label: `By ${field} (${channel})`,
      value: field,
    });
  });
  return choices;
}

function numericValue(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const token = toToken(raw).replaceAll(",", "");
  if (!token) return null;
  const parsed = Number(token);
  return Number.isFinite(parsed) ? parsed : null;
}

function xObservation(raw, xType) {
  if (toToken(xType).toLowerCase() === "temporal") {
    const parsed = parseMaybeDate(raw);
    if (!parsed) return null;
    return {
      xNumeric: parsed.getTime(),
      xRaw: raw instanceof Date ? raw.toISOString() : toToken(raw),
      temporalRawPattern: /^\d{4}-\d{2}-\d{2}$/.test(toToken(raw)),
    };
  }
  const numeric = numericValue(raw);
  if (!Number.isFinite(numeric)) return null;
  return { xNumeric: numeric, xRaw: numeric, temporalRawPattern: false };
}

function evaluateFilterNode(node, row) {
  if (!node || typeof node !== "object") return true;
  if (node.not && typeof node.not === "object") return !evaluateFilterNode(node.not, row);
  const field = toToken(node.field);
  if (!field) return true;
  const value = row && typeof row === "object" ? row[field] : undefined;
  if (Array.isArray(node.oneOf)) {
    return node.oneOf.some((item) => String(item) === String(value));
  }
  if (Object.prototype.hasOwnProperty.call(node, "equal")) {
    return String(node.equal) === String(value);
  }
  if (Array.isArray(node.range) && node.range.length >= 2) {
    const [start, end] = node.range;
    const valueDate = parseMaybeDate(value);
    const startDate = parseMaybeDate(start);
    const endDate = parseMaybeDate(end);
    if (valueDate && startDate && endDate) {
      const ts = valueDate.getTime();
      return ts >= startDate.getTime() && ts <= endDate.getTime();
    }
    const numeric = numericValue(value);
    const startNumeric = numericValue(start);
    const endNumeric = numericValue(end);
    if (!Number.isFinite(numeric) || !Number.isFinite(startNumeric) || !Number.isFinite(endNumeric)) return true;
    return numeric >= Math.min(startNumeric, endNumeric) && numeric <= Math.max(startNumeric, endNumeric);
  }
  return true;
}

function applyFilterSteps(rows, filterSteps) {
  const list = Array.isArray(rows) ? rows : [];
  const filters = Array.isArray(filterSteps) ? filterSteps : [];
  if (filters.length === 0) return list.map((row) => deepClone(row));
  return list
    .filter((row) => {
      for (const step of filters) {
        if (!step || typeof step !== "object" || !Object.prototype.hasOwnProperty.call(step, "filter")) continue;
        const filterNode = step.filter;
        if (typeof filterNode === "string") continue;
        if (!evaluateFilterNode(filterNode, row)) return false;
      }
      return true;
    })
    .map((row) => deepClone(row));
}

function predictorValue(method, xNumeric) {
  if (method === "log" || method === "pow") {
    if (!(xNumeric > 0)) return null;
    return Math.log(xNumeric);
  }
  return xNumeric;
}

function responseValue(method, yNumeric) {
  if (method === "exp" || method === "pow") {
    if (!(yNumeric > 0)) return null;
    return Math.log(yNumeric);
  }
  return yNumeric;
}

function basisVector(method, order, standardizedPredictor) {
  if (method === "quad") {
    return [1, standardizedPredictor, standardizedPredictor * standardizedPredictor];
  }
  if (method === "poly") {
    const degree = Number.isInteger(order) ? Math.max(2, order) : 2;
    const out = [1];
    let current = standardizedPredictor;
    for (let index = 1; index <= degree; index += 1) {
      out.push(current);
      current *= standardizedPredictor;
    }
    return out;
  }
  return [1, standardizedPredictor];
}

function invertMatrix(matrix) {
  const size = Array.isArray(matrix) ? matrix.length : 0;
  if (!size) return null;
  const augmented = matrix.map((row, rowIndex) => {
    const left = Array.isArray(row) ? row.slice() : [];
    if (left.length !== size) return null;
    const right = Array.from({ length: size }, (_, colIndex) => (colIndex === rowIndex ? 1 : 0));
    return [...left, ...right];
  });
  if (augmented.some((row) => !row)) return null;

  for (let pivotIndex = 0; pivotIndex < size; pivotIndex += 1) {
    let bestRow = pivotIndex;
    let bestAbs = Math.abs(augmented[pivotIndex][pivotIndex]);
    for (let rowIndex = pivotIndex + 1; rowIndex < size; rowIndex += 1) {
      const candidateAbs = Math.abs(augmented[rowIndex][pivotIndex]);
      if (candidateAbs > bestAbs) {
        bestAbs = candidateAbs;
        bestRow = rowIndex;
      }
    }
    if (!(bestAbs > 1e-12)) return null;
    if (bestRow !== pivotIndex) {
      const tmp = augmented[pivotIndex];
      augmented[pivotIndex] = augmented[bestRow];
      augmented[bestRow] = tmp;
    }

    const pivot = augmented[pivotIndex][pivotIndex];
    for (let colIndex = 0; colIndex < size * 2; colIndex += 1) {
      augmented[pivotIndex][colIndex] /= pivot;
    }

    for (let rowIndex = 0; rowIndex < size; rowIndex += 1) {
      if (rowIndex === pivotIndex) continue;
      const factor = augmented[rowIndex][pivotIndex];
      if (!factor) continue;
      for (let colIndex = 0; colIndex < size * 2; colIndex += 1) {
        augmented[rowIndex][colIndex] -= factor * augmented[pivotIndex][colIndex];
      }
    }
  }

  return augmented.map((row) => row.slice(size));
}

function multiplyMatrixVector(matrix, vector) {
  return matrix.map((row) => row.reduce((sum, value, index) => sum + value * vector[index], 0));
}

function dot(left, right) {
  let sum = 0;
  const limit = Math.min(left.length, right.length);
  for (let index = 0; index < limit; index += 1) sum += left[index] * right[index];
  return sum;
}

function fitRegressionModel(points, method, order) {
  const usable = [];
  for (const point of Array.isArray(points) ? points : []) {
    if (!point || typeof point !== "object") continue;
    const xNumeric = Number(point.xNumeric);
    const yNumeric = Number(point.yNumeric);
    if (!Number.isFinite(xNumeric) || !Number.isFinite(yNumeric)) continue;
    const predictor = predictorValue(method, xNumeric);
    const response = responseValue(method, yNumeric);
    if (!Number.isFinite(predictor) || !Number.isFinite(response)) continue;
    usable.push({ ...point, predictor, response });
  }
  if (usable.length < 2) return null;

  const predictorValues = usable.map((point) => point.predictor);
  const minPredictor = Math.min(...predictorValues);
  const maxPredictor = Math.max(...predictorValues);
  const meanPredictor = predictorValues.reduce((sum, value) => sum + value, 0) / predictorValues.length;
  const variancePredictor = predictorValues.reduce((sum, value) => {
    const delta = value - meanPredictor;
    return sum + delta * delta;
  }, 0) / predictorValues.length;
  const predictorScale = Math.max(Math.sqrt(variancePredictor), (maxPredictor - minPredictor) / 2, 1);

  const standardized = usable.map((point) => ({
    ...point,
    standardizedPredictor: (point.predictor - meanPredictor) / predictorScale,
  }));
  const sampleBasis = basisVector(method, order, standardized[0].standardizedPredictor);
  const basisLength = sampleBasis.length;
  if (usable.length < basisLength) return null;

  const xtx = Array.from({ length: basisLength }, () => Array.from({ length: basisLength }, () => 0));
  const xty = Array.from({ length: basisLength }, () => 0);

  standardized.forEach((point) => {
    const basis = basisVector(method, order, point.standardizedPredictor);
    for (let rowIndex = 0; rowIndex < basisLength; rowIndex += 1) {
      xty[rowIndex] += basis[rowIndex] * point.response;
      for (let colIndex = 0; colIndex < basisLength; colIndex += 1) {
        xtx[rowIndex][colIndex] += basis[rowIndex] * basis[colIndex];
      }
    }
  });

  for (let index = 0; index < basisLength; index += 1) {
    xtx[index][index] += 1e-9;
  }

  const inverse = invertMatrix(xtx);
  if (!inverse) return null;
  const beta = multiplyMatrixVector(inverse, xty);

  let sse = 0;
  standardized.forEach((point) => {
    const basis = basisVector(method, order, point.standardizedPredictor);
    const fitted = dot(basis, beta);
    const residual = point.response - fitted;
    sse += residual * residual;
  });
  const dof = Math.max(1, standardized.length - basisLength);
  const mse = sse / dof;

  return {
    beta,
    inverse,
    mse,
    predictorMean: meanPredictor,
    predictorScale,
    method,
    order,
    xType: usable[0].xType,
    temporalDateOnly: usable.every((point) => point.temporalRawPattern),
    count: standardized.length,
  };
}

function outputXValue(xNumeric, xType, temporalDateOnly) {
  if (toToken(xType).toLowerCase() === "temporal") {
    const date = new Date(xNumeric);
    if (temporalDateOnly) return date.toISOString().slice(0, 10);
    return date.toISOString();
  }
  return xNumeric;
}

function regressionPrediction(model, xNumeric) {
  const predictor = predictorValue(model.method, xNumeric);
  if (!Number.isFinite(predictor)) return null;
  const standardizedPredictor = (predictor - model.predictorMean) / model.predictorScale;
  const basis = basisVector(model.method, model.order, standardizedPredictor);
  const fittedResponse = dot(basis, model.beta);
  let varianceTerm = 0;
  const weighted = multiplyMatrixVector(model.inverse, basis);
  varianceTerm = dot(basis, weighted);
  const standardError = Math.sqrt(Math.max(0, model.mse * varianceTerm));
  const margin = 1.96 * standardError;
  const lowerResponse = fittedResponse - margin;
  const upperResponse = fittedResponse + margin;
  if (model.method === "exp" || model.method === "pow") {
    return {
      y: Math.exp(fittedResponse),
      lower: Math.exp(lowerResponse),
      upper: Math.exp(upperResponse),
    };
  }
  return {
    y: fittedResponse,
    lower: lowerResponse,
    upper: upperResponse,
  };
}

function sampledXValues(points) {
  const unique = [];
  const seen = new Set();
  (Array.isArray(points) ? points : []).forEach((point) => {
    const value = Number(point && point.xNumeric);
    if (!Number.isFinite(value) || seen.has(value)) return;
    seen.add(value);
    unique.push(value);
  });
  unique.sort((left, right) => left - right);
  if (unique.length <= REGRESSION_SAMPLE_LIMIT) return unique;
  const minValue = unique[0];
  const maxValue = unique[unique.length - 1];
  if (!(maxValue > minValue)) return [minValue];
  const sampled = [];
  for (let index = 0; index < REGRESSION_SAMPLE_LIMIT; index += 1) {
    const ratio = index / (REGRESSION_SAMPLE_LIMIT - 1);
    sampled.push(minValue + ((maxValue - minValue) * ratio));
  }
  return sampled;
}

function sourceRowsFromSpec(sourceSpec) {
  return sourceSpec && sourceSpec.data && Array.isArray(sourceSpec.data.values)
    ? sourceSpec.data.values.filter((row) => row && typeof row === "object")
    : [];
}

function regressionSeriesRows({
  sourceSpec,
  datasetColumns,
  inferTypeForField,
  xField,
  yField,
  xType,
  method,
  order,
  groupbyFields,
}) {
  const filterSteps = collectFilterTransforms(sourceSpec);
  const filteredRows = applyFilterSteps(sourceRowsFromSpec(sourceSpec), filterSteps);
  const groups = new Map();
  filteredRows.forEach((row) => {
    const xInfo = xObservation(row[xField], xType);
    const yNumeric = numericValue(row[yField]);
    if (!xInfo || !Number.isFinite(yNumeric)) return;
    const groupValues = {};
    const groupKeyValues = [];
    groupbyFields.forEach((field) => {
      groupValues[field] = row[field];
      groupKeyValues.push([field, row[field]]);
    });
    const groupKey = groupKeyValues.length > 0 ? JSON.stringify(groupKeyValues) : "__overall__";
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        key: groupKey,
        groupValues,
        points: [],
      });
    }
    groups.get(groupKey).points.push({
      xNumeric: xInfo.xNumeric,
      xRaw: xInfo.xRaw,
      yNumeric,
      xType,
      temporalRawPattern: Boolean(xInfo.temporalRawPattern),
    });
  });

  const lineValues = [];
  const bandValues = [];
  groups.forEach((group) => {
    const model = fitRegressionModel(group.points, method, order);
    if (!model) return;
    const xs = sampledXValues(group.points);
    xs.forEach((xNumeric) => {
      const prediction = regressionPrediction(model, xNumeric);
      if (!prediction) return;
      const xOutput = outputXValue(xNumeric, xType, model.temporalDateOnly);
      const lineRow = {
        [xField]: xOutput,
        [yField]: prediction.y,
      };
      const bandRow = {
        [xField]: xOutput,
        [REGRESSION_BAND_LOWER_FIELD]: prediction.lower,
        [REGRESSION_BAND_UPPER_FIELD]: prediction.upper,
      };
      if (group.key !== "__overall__") {
        lineRow[REGRESSION_GROUP_KEY_FIELD] = group.key;
        bandRow[REGRESSION_GROUP_KEY_FIELD] = group.key;
        Object.entries(group.groupValues).forEach(([field, value]) => {
          lineRow[field] = value;
          bandRow[field] = value;
        });
      }
      lineValues.push(lineRow);
      bandValues.push(bandRow);
    });
  });

  return {
    lineValues,
    bandValues,
    filteredRowsCount: filteredRows.length,
  };
}

export function buildRegressionOverlayTracks({
  sourceTrackSpec,
  regressionResolvedSpec,
  datasetColumns = [],
  inferTypeForField = null,
}) {
  const sourceSpec = sourceTrackSpec && typeof sourceTrackSpec === "object" ? deepClone(sourceTrackSpec) : null;
  const resolvedSpec = regressionResolvedSpec && typeof regressionResolvedSpec === "object" ? deepClone(regressionResolvedSpec) : null;
  if (!sourceSpec || !resolvedSpec) return null;
  const regressionStep = latestRegressionStep(resolvedSpec);
  if (!regressionStep || typeof regressionStep !== "object") return null;

  const yField = toToken(regressionStep.regression);
  const xField = toToken(regressionStep.on);
  if (!xField || !yField) return null;

  const method = coerceMethod(regressionStep.method);
  const order = coerceOrder(regressionStep.order);
  const groupbyFields = coerceGroupby(regressionStep.groupby, xField, yField);

  const xSourceDef = cleanChannelDef(resolvedEncodingDef(sourceSpec, "x") || { field: xField });
  const ySourceDef = cleanChannelDef(resolvedEncodingDef(sourceSpec, "y") || { field: yField });
  xSourceDef.field = xField;
  ySourceDef.field = yField;
  xSourceDef.type = toToken(xSourceDef.type).toLowerCase() || inferFieldType(xField, datasetColumns, inferTypeForField);
  ySourceDef.type = "quantitative";

  // If no explicit groupby is set, auto-derive from color/shape encodings so that
  // regression lines are computed per-group rather than overall.
  const effectiveGroupbyFields =
    groupbyFields.length > 0
      ? groupbyFields
      : mappedRegressionGroupFields(sourceSpec, datasetColumns, xField, yField, inferTypeForField).map(({ field }) => field);

  const xType = toToken(xSourceDef.type).toLowerCase();
  const overlayRows = regressionSeriesRows({
    sourceSpec,
    datasetColumns,
    inferTypeForField,
    xField,
    yField,
    xType,
    method,
    order,
    groupbyFields: effectiveGroupbyFields,
  });
  if (!overlayRows.lineValues.length || !overlayRows.bandValues.length) return null;

  const aliases = Array.isArray(regressionStep.as) ? regressionStep.as : [];
  const xAlias = toToken(aliases[0]) || `${xField}_out`;
  const yAlias = toToken(aliases[1]) || `${yField}_fit`;
  const groupedColorEncoding = regressionInheritedColorEncoding(sourceSpec, effectiveGroupbyFields);
  const lineStep = {
    regression: yField,
    on: xField,
    method,
    as: [xAlias, yAlias],
  };
  if (method === "poly" && Number.isInteger(order)) lineStep.order = order;
  if (effectiveGroupbyFields.length > 0) lineStep.groupby = effectiveGroupbyFields.slice();

  // Inherit facet spec: check both encoding-level facet channels and top-level facet key.
  function inheritFacetEncoding(targetEncoding) {
    // Encoding-level row/column/facet (for inline faceted specs)
    ["row", "column", "facet"].forEach((channel) => {
      const inherited = encodingDef(sourceSpec, channel);
      if (inherited) targetEncoding[channel] = inherited;
    });
    // Top-level facet key (for { facet: {...}, spec: {...} } structure)
    const topFacet = sourceSpec.facet && typeof sourceSpec.facet === "object" ? sourceSpec.facet : null;
    if (topFacet) {
      // Top-level facet.row / facet.column
      if (topFacet.row && typeof topFacet.row === "object") targetEncoding.row = deepClone(topFacet.row);
      if (topFacet.column && typeof topFacet.column === "object") targetEncoding.column = deepClone(topFacet.column);
      // Wrap facet (single-field faceting)
      if (!topFacet.row && !topFacet.column) targetEncoding.facet = deepClone(topFacet);
    }
  }

  const ciBand = baseTrackShell(sourceSpec);
  ciBand.data = { values: deepClone(overlayRows.bandValues) };
  ciBand.mark = {
    type: "area",
    color: DEFAULT_LINE_COLOR,
    opacity: DEFAULT_BAND_OPACITY,
  };
  ciBand.encoding = {
    x: inheritRegressionAxisDef(xSourceDef, xField, xSourceDef.type, xField),
    y: inheritRegressionAxisDef(ySourceDef, REGRESSION_BAND_LOWER_FIELD, "quantitative", yField),
    y2: { field: REGRESSION_BAND_UPPER_FIELD },
  };
  if (effectiveGroupbyFields.length > 0) {
    ciBand.encoding.detail = {
      field: effectiveGroupbyFields[0],
      type: inferFieldType(effectiveGroupbyFields[0], datasetColumns, inferTypeForField),
    };
  }
  inheritFacetEncoding(ciBand.encoding);

  const line = baseTrackShell(sourceSpec);
  line.data = { values: deepClone(overlayRows.lineValues) };
  line.mark = groupedColorEncoding
    ? { type: "line", strokeWidth: REGRESSION_LINE_STROKE_WIDTH }
    : { type: "line", color: DEFAULT_LINE_COLOR, strokeWidth: REGRESSION_LINE_STROKE_WIDTH };
  line.encoding = {
    x: inheritRegressionAxisDef(xSourceDef, xField, xType === "temporal" ? "temporal" : "quantitative", xField),
    y: inheritRegressionAxisDef(ySourceDef, yField, "quantitative", yField),
  };
  if (groupedColorEncoding) {
    line.encoding.color = groupedColorEncoding;
  }
  if (effectiveGroupbyFields.length > 0) {
    line.encoding.detail = {
      field: effectiveGroupbyFields[0],
      type: inferFieldType(effectiveGroupbyFields[0], datasetColumns, inferTypeForField),
    };
  }
  inheritFacetEncoding(line.encoding);

  const displaySpec = buildLayeredDisplaySpec([sourceSpec, ciBand, line]);
  return {
    source_preserved_spec: sourceSpec,
    ci_band_spec: ciBand,
    line_spec: line,
    regression_step: lineStep,
    display_spec: displaySpec,
  };
}

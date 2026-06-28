const LINE_FAMILY = new Set(["line", "trail", "area"]);
const SCATTER_FAMILY = new Set(["point", "circle", "square"]);
const AGGREGATE_OPS = new Set([
  "argmax",
  "argmin",
  "average",
  "ci0",
  "ci1",
  "count",
  "distinct",
  "max",
  "mean",
  "median",
  "min",
  "missing",
  "q1",
  "q3",
  "stderr",
  "stdev",
  "stdevp",
  "sum",
  "valid",
  "variance",
  "variancep",
]);

function markTypeToken(spec) {
  if (!spec || typeof spec !== "object") return "";
  const mark = spec.mark;
  if (typeof mark === "string") return String(mark || "").trim().toLowerCase();
  if (mark && typeof mark === "object") return String(mark.type || "").trim().toLowerCase();
  return "";
}

function toVlType(inferredType) {
  const token = String(inferredType || "").trim().toLowerCase();
  if (token === "numeric" || token === "number" || token === "integer" || token === "int" || token === "float" || token === "double" || token === "quantitative") {
    return "quantitative";
  }
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") return "temporal";
  if (token === "ordinal") return "ordinal";
  return "nominal";
}

function inferTypeForField(datasetColumns, fieldName) {
  const field = String(fieldName || "").trim();
  if (!field) return "nominal";
  const lowered = field.toLowerCase();
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  for (const col of columns) {
    if (!col || typeof col !== "object") continue;
    const name = String(col.name || "").trim();
    if (!name) continue;
    if (name === field || name.toLowerCase() === lowered) return toVlType(col.inferred_type);
  }
  return "nominal";
}

function isBinnedChannel(channelDef) {
  if (!channelDef || typeof channelDef !== "object") return false;
  const bin = channelDef.bin;
  return (bin && typeof bin === "object") || bin === true || String(bin || "").trim().toLowerCase() === "binned";
}

function isDualBinHeatmap(spec) {
  const encoding = spec && typeof spec === "object" && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return false;
  return isBinnedChannel(encoding.x) && isBinnedChannel(encoding.y);
}

function aggregateToken(channelDef) {
  if (!channelDef || typeof channelDef !== "object") return "";
  return String(channelDef.aggregate || "").trim().toLowerCase();
}

function isAggregateChannel(channelDef) {
  return AGGREGATE_OPS.has(aggregateToken(channelDef));
}

function copyTextSourceFromChannel(channelDef, datasetColumns, cloneSpec) {
  if (!channelDef || typeof channelDef !== "object") return null;
  const field = String(channelDef.field || "").trim();
  const aggregate = aggregateToken(channelDef);
  if (!field && aggregate !== "count") return null;

  const out = {};
  const keys = ["field", "type", "aggregate", "bin", "timeUnit"];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(channelDef, key)) {
      out[key] = cloneSpec(channelDef[key]);
    }
  }
  if (!field) delete out.field;
  if (aggregate) out.aggregate = aggregate;
  if (field && !String(out.type || "").trim()) {
    out.type = inferTypeForField(datasetColumns, field);
  }
  if (!field && aggregate === "count") {
    out.type = "quantitative";
  }
  if (!out.field && String(out.aggregate || "").trim().toLowerCase() !== "count") return null;
  return out;
}

function fallbackBarTextChannel(sourceSpec) {
  const encoding = sourceSpec && typeof sourceSpec === "object" && sourceSpec.encoding && typeof sourceSpec.encoding === "object"
    ? sourceSpec.encoding
    : {};
  const xDef = encoding.x;
  const yDef = encoding.y;
  const xAgg = isAggregateChannel(xDef);
  const yAgg = isAggregateChannel(yDef);
  const xType = xDef && typeof xDef === "object" ? String(xDef.type || "").trim().toLowerCase() : "";
  const yType = yDef && typeof yDef === "object" ? String(yDef.type || "").trim().toLowerCase() : "";
  if (xAgg && !yAgg) return "x";
  if (yAgg && !xAgg) return "y";
  if ((yType === "nominal" || yType === "ordinal") && xType === "quantitative") return "x";
  if ((xType === "nominal" || xType === "ordinal") && yType === "quantitative") return "y";
  return "y";
}

function fallbackTextSource(sourceSpec, datasetColumns, cloneSpec) {
  const encoding = sourceSpec && typeof sourceSpec === "object" && sourceSpec.encoding && typeof sourceSpec.encoding === "object"
    ? sourceSpec.encoding
    : null;
  if (!encoding) return null;

  const mark = markTypeToken(sourceSpec);
  const channels = [];
  if (isDualBinHeatmap(sourceSpec)) {
    channels.push("y", "x");
  } else if (mark === "bar") {
    channels.push(fallbackBarTextChannel(sourceSpec));
  } else if (LINE_FAMILY.has(mark) || SCATTER_FAMILY.has(mark)) {
    channels.push("y", "x");
  } else {
    channels.push("y", "x");
  }

  const seen = new Set();
  for (const channel of channels) {
    const token = String(channel || "").trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    const copied = copyTextSourceFromChannel(encoding[token], datasetColumns, cloneSpec);
    if (copied) return copied;
  }

  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  for (const col of columns) {
    if (!col || typeof col !== "object") continue;
    const name = String(col.name || "").trim();
    if (!name) continue;
    if (toVlType(col.inferred_type) === "quantitative") {
      return { field: name, type: "quantitative" };
    }
  }
  return null;
}

function textSourceFromColorOrOpacity(sourceSpec, datasetColumns, cloneSpec) {
  const encoding = sourceSpec && typeof sourceSpec === "object" && sourceSpec.encoding && typeof sourceSpec.encoding === "object"
    ? sourceSpec.encoding
    : null;
  if (!encoding) return null;
  const fromColor = copyTextSourceFromChannel(encoding.color, datasetColumns, cloneSpec);
  if (fromColor) return fromColor;
  return copyTextSourceFromChannel(encoding.opacity, datasetColumns, cloneSpec);
}

function extractBackgroundColor(spec) {
  if (!spec || typeof spec !== "object") return "";
  const direct = String(spec.background || "").trim();
  if (direct) return direct;
  const config = spec.config;
  if (config && typeof config === "object") {
    const fromConfig = String(config.background || "").trim();
    if (fromConfig) return fromConfig;
    const view = config.view;
    if (view && typeof view === "object") {
      const fill = String(view.fill || "").trim();
      if (fill) return fill;
    }
  }
  return "";
}

function extractColorSchemeToken(sourceSpec) {
  const encoding = sourceSpec && typeof sourceSpec === "object" && sourceSpec.encoding && typeof sourceSpec.encoding === "object"
    ? sourceSpec.encoding
    : null;
  if (!encoding) return "";
  const colorDef = encoding.color;
  if (!colorDef || typeof colorDef !== "object") return "";
  const scaleDef = colorDef.scale;
  if (!scaleDef || typeof scaleDef !== "object") return "";
  let scheme = scaleDef.scheme;
  if (scheme && typeof scheme === "object") {
    scheme = scheme.name;
  }
  const token = String(scheme || "").trim().toLowerCase();
  if (!token) return "";
  return token.replace(/[-_]/g, "");
}

function paletteAwareHeatmapTextColor(schemeToken, isDarkThemeEnabled) {
  const token = String(schemeToken || "").trim().toLowerCase();
  if (!token) return isDarkThemeEnabled ? "#f8fafc" : "#111111";
  if (/(blue|cyan|teal)/.test(token)) return isDarkThemeEnabled ? "#cbd5e1" : "#6b7280";
  if (/(green|viridis|cividis)/.test(token)) return isDarkThemeEnabled ? "#d9f99d" : "#365314";
  if (/(red|orange|yellow|brown|plasma|magma|inferno|heat)/.test(token)) return isDarkThemeEnabled ? "#fed7aa" : "#7c2d12";
  if (/(purple|pink|magenta)/.test(token)) return isDarkThemeEnabled ? "#e9d5ff" : "#6b21a8";
  if (/(grey|gray)/.test(token)) return isDarkThemeEnabled ? "#d1d5db" : "#374151";
  return isDarkThemeEnabled ? "#f8fafc" : "#111111";
}

function parseColorRgb(token) {
  const text = String(token || "").trim();
  if (!text) return null;
  const hexMatch = text.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (hexMatch) {
    if (text.length === 4) {
      return [
        parseInt(text[1] + text[1], 16),
        parseInt(text[2] + text[2], 16),
        parseInt(text[3] + text[3], 16),
      ];
    }
    return [
      parseInt(text.slice(1, 3), 16),
      parseInt(text.slice(3, 5), 16),
      parseInt(text.slice(5, 7), 16),
    ];
  }
  const rgbMatch = text.match(
    /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*([0-9]*\.?[0-9]+))?\s*\)$/i
  );
  if (!rgbMatch) return null;
  const r = Math.max(0, Math.min(255, Number(rgbMatch[1])));
  const g = Math.max(0, Math.min(255, Number(rgbMatch[2])));
  const b = Math.max(0, Math.min(255, Number(rgbMatch[3])));
  return [r, g, b];
}

function isDarkTheme(themeHint, sourceSpec, seededSpec) {
  for (const candidate of [themeHint, sourceSpec, seededSpec]) {
    const color = extractBackgroundColor(candidate);
    const rgb = parseColorRgb(color);
    if (!rgb) continue;
    const [r, g, b] = rgb;
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return luminance < 0.45;
  }
  return false;
}

function applyTextPlacementDefaults(markObj, sourceSpec, isHeatmap) {
  const mark = markTypeToken(sourceSpec);
  let placement = null;
  if (isHeatmap) {
    placement = { align: "center", baseline: "middle", dx: 0, dy: 0 };
  } else if (mark === "bar") {
    placement = fallbackBarTextChannel(sourceSpec) === "x"
      ? { align: "left", baseline: "middle", dx: 4 }
      : { align: "center", baseline: "bottom", dy: -4 };
  } else if (LINE_FAMILY.has(mark) || SCATTER_FAMILY.has(mark)) {
    placement = { align: "left", baseline: "middle", dx: 6, dy: -4 };
  } else {
    placement = { align: "left", baseline: "middle", dx: 6, dy: -4 };
  }
  Object.entries(placement).forEach(([key, value]) => {
    if (!Object.prototype.hasOwnProperty.call(markObj, key)) markObj[key] = value;
  });
}

export function applyAddMarkTextOverlayDefaults({
  seededSpec,
  sourceSpec,
  datasetColumns,
  themeHint,
  cloneSpec,
}) {
  const clone = typeof cloneSpec === "function" ? cloneSpec : (value) => JSON.parse(JSON.stringify(value));
  const out = clone(seededSpec || {});
  if (markTypeToken(out) !== "text") return out;
  if (!sourceSpec || typeof sourceSpec !== "object") return out;

  const sourceMark = markTypeToken(sourceSpec);
  const sourceIsHeatmap = isDualBinHeatmap(sourceSpec);
  let textSource = null;
  if (sourceMark === "bar" && !sourceIsHeatmap) {
    // For bars, labels should track the value axis (x/y), not grouping color.
    textSource = fallbackTextSource(sourceSpec, datasetColumns, clone);
  } else {
    textSource = textSourceFromColorOrOpacity(sourceSpec, datasetColumns, clone);
    if (!textSource) {
      textSource = fallbackTextSource(sourceSpec, datasetColumns, clone);
    }
  }
  if (!textSource) return out;

  if (!out.encoding || typeof out.encoding !== "object") out.encoding = {};
  out.encoding.text = textSource;

  let markObj = out.mark;
  if (typeof markObj === "string") markObj = { type: markObj };
  else if (!markObj || typeof markObj !== "object") markObj = { type: "text" };
  else markObj = clone(markObj);
  if (String(markObj.type || "").trim().toLowerCase() !== "text") markObj.type = "text";

  const heatmap = isDualBinHeatmap(sourceSpec);
  applyTextPlacementDefaults(markObj, sourceSpec, heatmap);
  if (heatmap) {
    delete out.encoding.color;
    delete out.encoding.opacity;
    const darkThemeEnabled = isDarkTheme(themeHint, sourceSpec, out);
    const schemeToken = extractColorSchemeToken(sourceSpec);
    const resolvedColor = paletteAwareHeatmapTextColor(schemeToken, darkThemeEnabled);
    markObj.color = resolvedColor;
    markObj.stroke = resolvedColor;
    markObj.strokeWidth = 0.6;
  }
  out.mark = markObj;
  return out;
}

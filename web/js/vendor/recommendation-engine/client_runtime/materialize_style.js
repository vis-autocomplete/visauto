import { toToken } from "./dataset_profile_core.js";
import { getJsonPointerValue, setJsonPointerValue } from "../json_pointer.js";
import { deepClone } from "./dataset_profile_core.js";

// deepClone imported from dataset_profile_core.js
const cloneValue = deepClone;

function axisTitleTemplateFromSpec(spec, channel) {
  const target = String(channel || "").trim().toLowerCase();
  const fallback = target === "x" ? "X axis title" : target === "y" ? "Y axis title" : "Axis title";
  const def = firstAxisEncodingDef(spec, target);
  if (!def || typeof def !== "object") return fallback;
  const field = String(def.field || "").trim();
  const aggregate = String(def.aggregate || "").trim().toLowerCase();
  if (aggregate === "count") return field ? `Count of ${field}` : "Count";
  if (aggregate === "mean" || aggregate === "average" || aggregate === "avg") return field ? `Average of ${field}` : "Average";
  if (aggregate === "sum") return field ? `Sum of ${field}` : "Sum";
  if (aggregate === "median") return field ? `Median of ${field}` : "Median";
  if (aggregate === "min") return field ? `Minimum of ${field}` : "Minimum";
  if (aggregate === "max") return field ? `Maximum of ${field}` : "Maximum";
  if (aggregate) return field ? `${aggregate} of ${field}` : aggregate;
  if (isBinnedAxisDef(def) && field) return `Binned ${field}`;
  if (field) return field;
  return fallback;
}

export const SHAPE_RANGE_DEFAULT = ["circle", "square", "triangle-up", "diamond"];

const NUMBER_STYLE_PROPS = new Set([
  "tick_count",
  "tick_size",
  "tick_width",
  "label_font_size",
  "title_font_size",
  "font_size",
  "subtitle_font_size",
  "title_padding",
  "label_padding",
  "label_limit",
  "label_angle",
  "label_offset",
  "label_separation",
  "offset",
  "padding",
  "min_extent",
  "max_extent",
  "dx",
  "dy",
  "x",
  "y",
  "width",
  "height",
  "continuous_width",
  "continuous_height",
  "stroke_width",
  "symbol_size",
  "symbol_limit",
  "symbol_stroke_width",
  "gradient_length",
  "gradient_thickness",
  "opacity",
  "grid_opacity",
  "domain_opacity",
  "domain_min",
  "domain_max",
  "columns",
  "corner_radius",
  "range_max",
  "clip_height",
  "title_x",
  "title_y",
  "step",
  "scale",
  "subtitle_padding",
  "hconcat",
  "base",
]);

const BOOLEAN_STYLE_PROPS = new Set([
  "grid",
  "ticks",
  "labels",
  "domain",
  "nice",
  "zero",
  "reverse",
  "disable",
  "clip",
  "label_bound",
  "reflect_y",
  "reflect_x",
]);

const STYLE_BUNDLE_PROPERTIES = {
  "guide.axis.property": {
    visibility: ["labels", "ticks", "grid", "domain"],
    formatting: ["format", "tick_count", "label_overlap", "orient"],
    label_style: ["label_color"],
    label_layout: ["label_padding", "label_angle"],
    title_style: ["title", "title_color"],
    title_layout: ["title_padding"],
    line_style: ["domain_color", "grid_color"],
  },
  "guide.legend.property": {
    layout: ["orient", "direction", "columns", "offset"],
    label_style: ["label_font", "label_font_size", "label_font_style", "label_color"],
    label_layout: ["label_limit", "format"],
    title_style: ["title_font", "title_font_size", "title_color"],
    title_layout: ["title_font_style"],
    symbol_style: ["symbol_type", "symbol_size", "symbol_fill_color", "symbol_stroke_color"],
    symbol_line: ["symbol_stroke_width", "symbol_dash"],
    gradient: ["gradient_length", "gradient_thickness"],
  },
  "guide.title_config.property": {
    typography: ["font", "font_size", "font_style", "color"],
    layout: ["anchor", "align", "offset", "dx"],
  },
  "mark_config.property": {
    paint: ["fill", "stroke", "color", "opacity"],
    stroke: ["stroke_width", "stroke_dash", "symbol_stroke_width", "symbol_dash"],
    typography: ["font", "font_size", "font_style", "font_weight"],
    layout: ["x", "y", "dx", "dy"],
  },
  "style_config.property": {
    paint: ["fill", "stroke", "color", "opacity"],
    stroke: ["stroke_width", "stroke_dash", "symbol_stroke_width", "symbol_dash"],
    typography: ["font", "font_size", "font_style", "font_weight"],
    layout: ["x", "y", "dx", "dy"],
  },
};

const STYLE_PROP_OVERRIDES = {
  strokewidth: "strokeWidth",
  stroke_width: "strokeWidth",
  strokedash: "strokeDash",
  stroke_dash: "strokeDash",
  fontsize: "fontSize",
  font_size: "fontSize",
  fontstyle: "fontStyle",
  font_style: "fontStyle",
  fontweight: "fontWeight",
  font_weight: "fontWeight",
  label_font_size: "labelFontSize",
  title_font_size: "titleFontSize",
  title_padding: "titlePadding",
  label_padding: "labelPadding",
  label_limit: "labelLimit",
  label_angle: "labelAngle",
  label_overlap: "labelOverlap",
  tick_count: "tickCount",
  tick_size: "tickSize",
  domain_color: "domainColor",
  domain_width: "domainWidth",
  grid_color: "gridColor",
  grid_dash: "gridDash",
  symbol_stroke_width: "symbolStrokeWidth",
  symbol_fill_color: "symbolFillColor",
  symbol_stroke_color: "symbolStrokeColor",
  symbol_dash: "symbolDash",
  symbol_type: "symbolType",
  gradient_length: "gradientLength",
  gradient_thickness: "gradientThickness",
  title_font: "titleFont",
  title_color: "titleColor",
  subtitle_color: "subtitleColor",
  subtitle_font_size: "subtitleFontSize",
  subtitle_font_style: "subtitleFontStyle",
  use_unaggregated_domain: "useUnaggregatedDomain",
  band_padding_inner: "bandPaddingInner",
  band_padding_outer: "bandPaddingOuter",
  continuous_width: "continuousWidth",
  continuous_height: "continuousHeight",
  reflect_y: "reflectY",
};

export function stableSerialize(value) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string") return JSON.stringify(value);
  if (t === "number") return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
  if (t === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }
  if (t === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

// hashFnv1a — hex variant (returns 8-char hex string, used for content hashing)
export function hashFnv1a(raw) {
  const text = String(raw || "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function hashStable(value) {
  return hashFnv1a(stableSerialize(value));
}

export function inferTypeToken(raw) {
  const token = toToken(raw).toLowerCase();
  if (!token) return "nominal";
  if (token === "numeric" || token === "number" || token === "integer" || token === "quantitative") return "quantitative";
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") return "temporal";
  if (token === "ordinal") return "ordinal";
  return "nominal";
}

export function normalizeVegaLiteTypeToken(raw) {
  const token = toToken(raw).toLowerCase();
  if (!token) return "unknown";
  if (token === "quantitative" || token === "number" || token === "numeric") return "quantitative";
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") return "temporal";
  if (token === "ordinal") return "ordinal";
  if (token === "nominal" || token === "categorical" || token === "string" || token === "text" || token === "boolean") {
    return "nominal";
  }
  return "unknown";
}

export function inferScaleMappingType(raw, channel) {
  void channel;
  return inferTypeToken(raw);
}

export function syncAxisScaleNiceDefault(channelDef, channel, vegaLiteType) {
  const channelToken = toToken(channel).toLowerCase();
  if (channelToken !== "x" && channelToken !== "y") return;
  if (!channelDef || typeof channelDef !== "object") return;
  const typeToken = normalizeVegaLiteTypeToken(vegaLiteType);
  if (typeToken === "quantitative" || typeToken === "temporal") {
    if (!channelDef.scale || typeof channelDef.scale !== "object") {
      channelDef.scale = {};
    }
    if (channelDef.scale.nice === undefined) {
      channelDef.scale.nice = true;
    }
    if (typeToken === "quantitative" && channelDef.scale.zero === undefined) {
      channelDef.scale.zero = false;
    }
    if (typeToken !== "quantitative") {
      delete channelDef.scale.zero;
    }
    return;
  }
  if (channelDef.scale && typeof channelDef.scale === "object") {
    delete channelDef.scale.nice;
    delete channelDef.scale.zero;
    if (Object.keys(channelDef.scale).length === 0) {
      delete channelDef.scale;
    }
  }
}

export function isQuantitativeInferredType(raw) {
  const token = toToken(raw).toLowerCase();
  return (
    token === "numeric" ||
    token === "number" ||
    token === "quantitative" ||
    token === "integer" ||
    token === "int" ||
    token === "float" ||
    token === "double"
  );
}

function styleNameToConfigKey(styleName) {
  const token = toToken(styleName).toLowerCase();
  if (!token) return "";
  return token.replaceAll("_", "-");
}

function stylePropertyToVlKey(propertyToken) {
  const token = toToken(propertyToken).toLowerCase();
  if (!token) return "";
  if (Object.prototype.hasOwnProperty.call(STYLE_PROP_OVERRIDES, token)) {
    return STYLE_PROP_OVERRIDES[token];
  }
  const parts = token.split("_");
  const head = parts[0] || "";
  const tail = parts.slice(1).map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : "")).join("");
  return `${head}${tail}`;
}

export function forEachSpecNode(spec, visit) {
  if (!spec || typeof spec !== "object") return;
  if (typeof visit === "function") visit(spec);
  ["layer", "hconcat", "vconcat", "concat"].forEach((key) => {
    const children = spec[key];
    if (!Array.isArray(children)) return;
    children.forEach((child) => forEachSpecNode(child, visit));
  });
  if (spec.spec && typeof spec.spec === "object") {
    forEachSpecNode(spec.spec, visit);
  }
}

export function firstAxisEncodingDef(spec, axisTarget) {
  const target = toToken(axisTarget).toLowerCase();
  if (target !== "x" && target !== "y") return null;
  let found = null;
  forEachSpecNode(spec, (node) => {
    if (found) return;
    const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    if (!encoding) return;
    const def = encoding[target];
    if (!def || typeof def !== "object") return;
    found = def;
  });
  return found;
}

function firstAxisPropertyValue(spec, axisTarget, propertyToken) {
  const target = toToken(axisTarget).toLowerCase();
  if (target !== "x" && target !== "y") return undefined;
  const vlKey = stylePropertyToVlKey(propertyToken);
  if (!vlKey) return undefined;

  let found;
  forEachSpecNode(spec, (node) => {
    if (found !== undefined) return;
    const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    if (!encoding) return;
    const def = encoding[target];
    if (!def || typeof def !== "object") return;
    const axis = def.axis && typeof def.axis === "object" ? def.axis : null;
    if (axis && Object.prototype.hasOwnProperty.call(axis, vlKey)) {
      found = cloneValue(axis[vlKey]);
    }
  });
  if (found !== undefined) return found;

  const axisConfigKey = target === "x" ? "axisX" : "axisY";
  const axisConfig =
    spec && spec.config && spec.config[axisConfigKey] && typeof spec.config[axisConfigKey] === "object"
      ? spec.config[axisConfigKey]
      : null;
  if (axisConfig && Object.prototype.hasOwnProperty.call(axisConfig, vlKey)) {
    return cloneValue(axisConfig[vlKey]);
  }
  return undefined;
}

export function isBinnedAxisDef(def) {
  if (!def || typeof def !== "object") return false;
  if (def.bin === true) return true;
  if (def.bin && typeof def.bin === "object") return true;
  return toToken(def.bin).toLowerCase() === "binned";
}

function clearAxisTitleOverrides(spec, axisTarget, { removeTitleContent = true, removeTitleColor = true } = {}) {
  const target = toToken(axisTarget).toLowerCase();
  if (target !== "x" && target !== "y") return;
  forEachSpecNode(spec, (node) => {
    const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    if (!encoding) return;
    const def = encoding[target];
    if (!def || typeof def !== "object") return;
    if (removeTitleContent && Object.prototype.hasOwnProperty.call(def, "title")) {
      delete def.title;
    }
    const axis = def.axis && typeof def.axis === "object" ? def.axis : null;
    if (!axis) return;
    if (Object.prototype.hasOwnProperty.call(axis, "title")) delete axis.title;
    if (removeTitleColor && Object.prototype.hasOwnProperty.call(axis, "titleColor")) delete axis.titleColor;
    if (Object.keys(axis).length === 0) delete def.axis;
  });
}

function firstLegendPropertyValue(spec, legendTarget, propertyToken) {
  const targetToken = toToken(legendTarget).toLowerCase();
  const vlKey = stylePropertyToVlKey(propertyToken);
  if (!vlKey) return undefined;

  if (targetToken) {
    const fieldDef =
      spec && spec.encoding && spec.encoding[targetToken] && typeof spec.encoding[targetToken] === "object"
        ? spec.encoding[targetToken]
        : null;
    const legendDef = fieldDef && fieldDef.legend && typeof fieldDef.legend === "object" ? fieldDef.legend : null;
    if (legendDef && Object.prototype.hasOwnProperty.call(legendDef, vlKey)) {
      return cloneValue(legendDef[vlKey]);
    }
  } else {
    let found;
    forEachSpecNode(spec, (node) => {
      if (found !== undefined) return;
      const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
      if (!encoding) return;
      Object.keys(encoding).forEach((channel) => {
        if (found !== undefined) return;
        const fieldDef = encoding[channel];
        if (!fieldDef || typeof fieldDef !== "object") return;
        const legendDef = fieldDef.legend && typeof fieldDef.legend === "object" ? fieldDef.legend : null;
        if (legendDef && Object.prototype.hasOwnProperty.call(legendDef, vlKey)) {
          found = cloneValue(legendDef[vlKey]);
        }
      });
    });
    if (found !== undefined) return found;
  }

  const configLegend =
    spec && spec.config && spec.config.legend && typeof spec.config.legend === "object"
      ? spec.config.legend
      : null;
  if (configLegend && Object.prototype.hasOwnProperty.call(configLegend, vlKey)) {
    return cloneValue(configLegend[vlKey]);
  }
  return undefined;
}

function styleDefaultValue(spec, family, target, propertyToken) {
  const prop = toToken(propertyToken).toLowerCase();
  if (!prop) return "";
  const familyToken = toToken(family).toLowerCase();
  const targetToken = toToken(target).toLowerCase();

  if (familyToken === "guide.axis.property" && prop === "orient" && (targetToken === "x" || targetToken === "y")) {
    const axisDef = firstAxisEncodingDef(spec, targetToken);
    const encodingAxis =
      axisDef && axisDef.axis && typeof axisDef.axis === "object" ? axisDef.axis : null;
    if (encodingAxis && Object.prototype.hasOwnProperty.call(encodingAxis, "orient")) {
      return cloneValue(encodingAxis.orient);
    }
    const axisConfigKey = targetToken === "x" ? "axisX" : "axisY";
    const axisConfig =
      spec && spec.config && spec.config[axisConfigKey] && typeof spec.config[axisConfigKey] === "object"
        ? spec.config[axisConfigKey]
        : null;
    if (axisConfig && Object.prototype.hasOwnProperty.call(axisConfig, "orient")) {
      return cloneValue(axisConfig.orient);
    }
    return targetToken === "x" ? "bottom" : "left";
  }
  if (familyToken === "guide.axis.property" && prop !== "title") {
    const existingAxisValue = firstAxisPropertyValue(spec, targetToken, propertyToken);
    if (existingAxisValue !== undefined) return existingAxisValue;
  }

  if (prop === "title" && family === "guide.axis.property" && (target === "x" || target === "y")) {
    return axisTitleTemplateFromSpec(spec, target);
  }
  if (familyToken === "guide.legend.property" && prop !== "title") {
    const existingLegendValue = firstLegendPropertyValue(spec, targetToken, propertyToken);
    if (existingLegendValue !== undefined) return existingLegendValue;
  }
  if (familyToken === "guide.legend.property" && prop === "title") {
    const legendDef =
      spec && spec.encoding && spec.encoding[targetToken] && spec.encoding[targetToken].legend && typeof spec.encoding[targetToken].legend === "object"
        ? spec.encoding[targetToken].legend
        : null;
    if (legendDef && Object.prototype.hasOwnProperty.call(legendDef, "title")) {
      return cloneValue(legendDef.title);
    }
    const fieldDef =
      spec && spec.encoding && spec.encoding[targetToken] && typeof spec.encoding[targetToken] === "object"
        ? spec.encoding[targetToken]
        : null;
    if (fieldDef && Object.prototype.hasOwnProperty.call(fieldDef, "field")) {
      const fieldToken = toToken(fieldDef.field);
      if (fieldToken) return fieldToken;
    }
    const configLegend =
      spec && spec.config && spec.config.legend && typeof spec.config.legend === "object"
        ? spec.config.legend
        : null;
    if (configLegend && Object.prototype.hasOwnProperty.call(configLegend, "title")) {
      return cloneValue(configLegend.title);
    }
    return "Legend title";
  }
  if (familyToken === "guide.legend.property" && prop === "title_font") {
    const configLegend =
      spec && spec.config && spec.config.legend && typeof spec.config.legend === "object"
        ? spec.config.legend
        : null;
    if (configLegend && Object.prototype.hasOwnProperty.call(configLegend, "titleFont")) {
      return cloneValue(configLegend.titleFont);
    }
    return "monospace";
  }
  if (prop === "title" || prop === "text") return _defaultChartTitle(spec);
  if (prop === "subtitle") return "Chart subtitle";
  if (familyToken === "guide.legend.property" && prop === "title_color") {
    const configLegend =
      spec && spec.config && spec.config.legend && typeof spec.config.legend === "object"
        ? spec.config.legend
        : null;
    if (configLegend && Object.prototype.hasOwnProperty.call(configLegend, "titleColor")) {
      return cloneValue(configLegend.titleColor);
    }
    return "#000000";
  }
  if (familyToken === "guide.legend.property" && prop === "title_font_size") {
    const configLegend =
      spec && spec.config && spec.config.legend && typeof spec.config.legend === "object"
        ? spec.config.legend
        : null;
    if (configLegend && Object.prototype.hasOwnProperty.call(configLegend, "titleFontSize")) {
      return cloneValue(configLegend.titleFontSize);
    }
    return 12;
  }
  if (prop === "title_color" && family === "guide.axis.property" && (target === "x" || target === "y")) return "#000000";
  if (prop === "stroke" && family === "coord.property" && target === "view") return "transparent";

  if (BOOLEAN_STYLE_PROPS.has(prop)) {
    if (prop === "grid" && target === "x") return false;
    if (prop === "disable" || prop === "reverse" || prop === "reflect_y" || prop === "reflect_x") return false;
    return true;
  }

  if (NUMBER_STYLE_PROPS.has(prop)) {
    const defaults = {
      tick_count: 5,
      tick_size: 5,
      label_font_size: 11,
      title_font_size: 12,
      font_size: 12,
      subtitle_font_size: 11,
      title_padding: 8,
      label_padding: 4,
      label_limit: 120,
      label_angle: 0,
      offset: 8,
      padding: 4,
      min_extent: 30,
      max_extent: 200,
      dx: 0,
      dy: 0,
      width: 480,
      height: 320,
      continuous_width: 480,
      continuous_height: 320,
      stroke_width: 1,
      symbol_size: 100,
      symbol_stroke_width: 1,
      gradient_length: 120,
      gradient_thickness: 12,
      opacity: 0.8,
      grid_opacity: 0.15,
      domain_min: 0,
      domain_max: 100,
      columns: 1,
      corner_radius: 0,
      clip_height: 25,
      scale: 1.0,
    };
    return Object.prototype.hasOwnProperty.call(defaults, prop) ? defaults[prop] : 0;
  }

  if (prop === "font_style" || prop === "title_font_style" || prop === "label_font_style" || prop === "subtitle_font_style") {
    return "normal";
  }
  if (prop === "font_weight" || prop === "title_font_weight" || prop === "label_font_weight") {
    return "normal";
  }

  if (prop.endsWith("_color") || prop === "fill" || prop === "stroke" || prop === "color") return "#4c78a8";
  if (prop.endsWith("_font") || prop === "font") return "Avenir Next";
  if (prop.endsWith("_dash")) return [4, 2];

  const enumDefaults = {
    orient: "bottom",
    anchor: "start",
    align: "center",
    baseline: "middle",
    frame: "bounds",
    type: "linear",
    scheme: "tableau10",
    direction: "vertical",
    label_overlap: "greedy",
    symbol_type: "circle",
    format: "",
  };
  if (Object.prototype.hasOwnProperty.call(enumDefaults, prop)) return enumDefaults[prop];

  return "Custom value";
}

// Internal helper — a local copy of defaultChartTitle used by styleDefaultValue.
// The canonical export lives in materialize_encode.js; this avoids a circular import.
function _defaultChartTitle(spec) {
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

function pendingChoicesForStyleProp(propertyToken, family = "", target = "", bundle = "") {
  const prop = toToken(propertyToken).toLowerCase();
  const familyToken = toToken(family).toLowerCase();
  const bundleToken = toToken(bundle).toLowerCase();
  const targetToken = toToken(target).toLowerCase();
  if (familyToken === "guide.legend.property" && bundleToken === "title_style" && prop === "title_font") {
    return [
      { label: "sans serif", value: "sans-serif" },
      { label: "serif", value: "serif" },
      { label: "monospace", value: "monospace" },
    ];
  }
  if (prop.endsWith("_style") || prop === "font_style") {
    return [
      { label: "normal", value: "normal" },
      { label: "italic", value: "italic" },
      { label: "oblique", value: "oblique" },
    ];
  }
  if (prop.endsWith("_weight") || prop === "font_weight") {
    return [
      { label: "normal", value: "normal" },
      { label: "bold", value: "bold" },
      { label: "bolder", value: "bolder" },
      { label: "lighter", value: "lighter" },
    ];
  }
  if (prop === "orient") {
    if (familyToken === "guide.axis.property" && targetToken === "x") {
      return [
        { label: "top", value: "top" },
        { label: "bottom", value: "bottom" },
      ];
    }
    if (familyToken === "guide.axis.property" && targetToken === "y") {
      return [
        { label: "left", value: "left" },
        { label: "right", value: "right" },
      ];
    }
    return [
      { label: "left", value: "left" },
      { label: "right", value: "right" },
      { label: "top", value: "top" },
      { label: "bottom", value: "bottom" },
    ];
  }
  if (prop === "label_overlap") {
    return [
      { label: "greedy", value: "greedy" },
      { label: "parity", value: "parity" },
      { label: "false", value: false },
    ];
  }
  return [];
}

function pendingKindForStyleProp(propertyToken, family = "", target = "", bundle = "") {
  const prop = toToken(propertyToken).toLowerCase();
  const familyToken = toToken(family).toLowerCase();
  const bundleToken = toToken(bundle).toLowerCase();
  if (familyToken === "guide.legend.property" && bundleToken === "title_style" && prop === "title_font") {
    return "enum";
  }
  if (BOOLEAN_STYLE_PROPS.has(prop)) return "boolean";
  if (NUMBER_STYLE_PROPS.has(prop)) return "number";
  if (
    prop.includes("_style") ||
    prop.includes("_weight") ||
    prop === "orient" ||
    prop === "direction" ||
    prop === "anchor" ||
    prop === "align" ||
    prop === "baseline" ||
    prop === "label_overlap" ||
    prop === "symbol_type"
  ) {
    return "enum";
  }
  return "text";
}

function pendingUiWidgetForStyleProp(propertyToken, family = "", target = "", bundle = "") {
  const prop = toToken(propertyToken).toLowerCase();
  const familyToken = toToken(family).toLowerCase();
  const bundleToken = toToken(bundle).toLowerCase();
  const targetToken = toToken(target).toLowerCase();
  if (familyToken === "guide.legend.property" && bundleToken === "title_style" && prop === "title_font_size") {
    return "slider";
  }
  if (
    familyToken === "guide.axis.property" &&
    bundleToken === "label_layout" &&
    (targetToken === "x" || targetToken === "y") &&
    (prop === "label_padding" || prop === "label_angle")
  ) {
    return "slider";
  }
  if (familyToken === "guide.legend.property" && bundleToken === "layout" && prop === "columns") {
    return "slider";
  }
  if (familyToken === "guide.legend.property" && bundleToken === "layout" && prop === "offset") {
    return "slider";
  }
  if (prop.endsWith("_color") || prop === "fill" || prop === "stroke" || prop === "color") {
    return "color";
  }
  return null;
}

function pendingSliderRangeForStyleProp(propertyToken, family = "", target = "", bundle = "") {
  const prop = toToken(propertyToken).toLowerCase();
  const familyToken = toToken(family).toLowerCase();
  const bundleToken = toToken(bundle).toLowerCase();
  const targetToken = toToken(target).toLowerCase();
  if (familyToken === "guide.legend.property" && bundleToken === "title_style" && prop === "title_font_size") {
    return { min: 8, max: 36, step: 1 };
  }
  if (familyToken === "guide.axis.property" && bundleToken === "label_layout" && (targetToken === "x" || targetToken === "y")) {
    if (prop === "label_padding") return { min: 0, max: 32, step: 1 };
    if (prop === "label_angle") return { min: -90, max: 90, step: 1 };
  }
  if (familyToken === "guide.legend.property" && bundleToken === "layout" && prop === "columns") {
    return { min: 1, max: 6, step: 1 };
  }
  if (familyToken === "guide.legend.property" && bundleToken === "layout" && prop === "offset") {
    return { min: 0, max: 40, step: 1 };
  }
  return null;
}

export function __testPendingChoicesForStyleProp(propertyToken, family = "", target = "", bundle = "") {
  return pendingChoicesForStyleProp(propertyToken, family, target, bundle);
}

export function __testStyleDefaultValue(spec, family, target, propertyToken) {
  return styleDefaultValue(spec, family, target, propertyToken);
}

// makePendingInput lives here (in style) so that both style apply functions
// and encode/transform helpers can import it without circular dependencies.
export function makePendingInput({
  optionId,
  inputId,
  actionUnitId,
  kind,
  targetPointer,
  required = true,
  choices = [],
  defaultValue = null,
  resolvedValue = null,
  status = "pending",
  applyMode = "json_pointer",
  semanticKey = null,
  displayLabel = null,
  uiWidget = null,
  minValue = null,
  maxValue = null,
  step = null,
  defaultSource = null,
  advanced = false,
  searchable = null,
  pageSize = null,
  autoResolveOnCardClick = true,
  transformOp = null,
  transformIndex = null,
}) {
  return {
    input_id: inputId,
    option_id: optionId,
    action_unit_id: actionUnitId,
    kind,
    target_json_pointer: targetPointer,
    required: Boolean(required),
    choices: Array.isArray(choices) ? choices : [],
    default_value: defaultValue,
    default_candidates: [],
    default_candidate_source: null,
    resolved_value: resolvedValue,
    status: String(status || "pending"),
    default_source: defaultValue === null || defaultValue === undefined ? null : defaultSource || "rule_default",
    advanced: Boolean(advanced),
    ui_widget: uiWidget,
    min_value: minValue,
    max_value: maxValue,
    step,
    searchable,
    page_size: pageSize,
    apply_mode: applyMode,
    auto_resolve_on_card_click: Boolean(autoResolveOnCardClick),
    transform_op: transformOp || null,
    transform_index: Number.isInteger(transformIndex) ? transformIndex : null,
    semantic_key: semanticKey,
    display_label: displayLabel,
  };
}

function stylePointerForProperty(spec, family, target, propertyToken) {
  const vlKey = stylePropertyToVlKey(propertyToken);
  if (!vlKey) return "";

  if (family === "guide.axis.property") {
    const axisTarget = toToken(target).toLowerCase();
    const axisConfigKey = axisTarget === "x" ? "axisX" : axisTarget === "y" ? "axisY" : "axis";
    if (axisTarget === "x" || axisTarget === "y") {
      const encodingDef = spec && spec.encoding && spec.encoding[axisTarget];
      if (encodingDef && typeof encodingDef === "object") {
        ensureObject(spec, `/encoding/${axisTarget}/axis`);
        return `/encoding/${axisTarget}/axis/${vlKey}`;
      }
    }
    ensureObject(spec, `/config/${axisConfigKey}`);
    return `/config/${axisConfigKey}/${vlKey}`;
  }

  if (family === "guide.legend.property") {
    const legendTarget = toToken(target).toLowerCase();
    if (!legendTarget || legendTarget === "legend" || legendTarget === "all") {
      ensureObject(spec, "/config/legend");
      return `/config/legend/${vlKey}`;
    }
    const encodingDef = spec && spec.encoding && spec.encoding[legendTarget];
    if (encodingDef && typeof encodingDef === "object") {
      ensureObject(spec, `/encoding/${legendTarget}/legend`);
      return `/encoding/${legendTarget}/legend/${vlKey}`;
    }
    ensureObject(spec, "/config/legend");
    return `/config/legend/${vlKey}`;
  }

  if (family === "guide.title_config.property") {
    ensureObject(spec, "/config/title");
    return `/config/title/${vlKey}`;
  }

  if (family === "mark_config.property") {
    const key = styleNameToConfigKey(target || "mark") || "mark";
    ensureObject(spec, `/config/${key}`);
    return `/config/${key}/${vlKey}`;
  }

  if (family === "style_config.property") {
    const key = styleNameToConfigKey(target || "guide_label") || "guide-label";
    ensureObject(spec, "/config/style");
    ensureObject(spec, `/config/style/${key}`);
    return `/config/style/${key}/${vlKey}`;
  }

  return "";
}

function ensureObject(root, pointer) {
  const existing = getJsonPointerValue(root, pointer);
  if (existing && typeof existing === "object" && !Array.isArray(existing)) {
    return existing;
  }
  setJsonPointerValue(root, pointer, {});
  return getJsonPointerValue(root, pointer);
}

export function applyStyleBundle(spec, actionId, optionId, pendingList, family, target, bundle) {
  const bundleMap = STYLE_BUNDLE_PROPERTIES[family] || {};
  const propertyTokens = Array.isArray(bundleMap[bundle]) ? bundleMap[bundle] : [];
  if (!propertyTokens.length) return false;
  const axisTarget = toToken(target).toLowerCase();
  const isAxisTitleStyleBundle =
    family === "guide.axis.property" &&
    (axisTarget === "x" || axisTarget === "y") &&
    toToken(bundle).toLowerCase() === "title_style";
  const axisConfigKey = axisTarget === "x" ? "axisX" : axisTarget === "y" ? "axisY" : "";

  if (isAxisTitleStyleBundle && axisConfigKey) {
    clearAxisTitleOverrides(spec, axisTarget, { removeTitleContent: false, removeTitleColor: true });
    ensureObject(spec, "/config");
    ensureObject(spec, `/config/${axisConfigKey}`);
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:title_enabled`,
        actionUnitId: actionId,
        kind: "boolean",
        targetPointer: `/encoding/${axisTarget}/title`,
        required: false,
        defaultValue: true,
        status: "default",
        applyMode: "coord_semantic",
        semanticKey: "axis_title_enabled",
        displayLabel: "Enable title",
      })
    );
  }

  // Master On/Off/Custom toggle for axis visibility bundle
  const isAxisVisibilityBundle =
    family === "guide.axis.property" &&
    (axisTarget === "x" || axisTarget === "y") &&
    toToken(bundle).toLowerCase() === "visibility";
  if (isAxisVisibilityBundle) {
    const axisPointer = spec.encoding && spec.encoding[axisTarget]
      ? `/encoding/${axisTarget}/axis`
      : axisConfigKey
        ? `/config/${axisConfigKey}`
        : `/encoding/${axisTarget}/axis`;
    const currentAxis = getJsonPointerValue(spec, axisPointer);
    const masterDefault = currentAxis === false ? "off" : "on";
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:axis_visibility_master`,
        actionUnitId: actionId,
        kind: "enum",
        targetPointer: axisPointer,
        required: false,
        defaultValue: masterDefault,
        status: "default",
        applyMode: "coord_semantic",
        semanticKey: "axis_visibility_master",
        displayLabel: "Axis visibility",
        choices: [
          { label: "On", value: "on" },
          { label: "Off", value: "off" },
          { label: "Custom", value: "custom" },
        ],
      })
    );
  }

  let applied = false;
  propertyTokens.forEach((propertyToken) => {
    let pointer = stylePointerForProperty(spec, family, target, propertyToken);
    if (isAxisTitleStyleBundle && axisConfigKey) {
      if (toToken(propertyToken).toLowerCase() === "title") {
        ensureObject(spec, `/encoding/${axisTarget}`);
        pointer = `/encoding/${axisTarget}/title`;
      } else {
        const vlKey = stylePropertyToVlKey(propertyToken);
        if (!vlKey) return;
        ensureObject(spec, `/config/${axisConfigKey}`);
        pointer = `/config/${axisConfigKey}/${vlKey}`;
      }
    }
    if (!pointer) return;
    const defaultValue = styleDefaultValue(spec, family, target, propertyToken);
    setJsonPointerValue(spec, pointer, cloneValue(defaultValue));
    const pendingKind = pendingKindForStyleProp(propertyToken, family, target, bundle);
    const pendingChoices =
      pendingKind === "enum" ? pendingChoicesForStyleProp(propertyToken, family, target, bundle) : [];
    const pendingWidget = pendingUiWidgetForStyleProp(propertyToken, family, target, bundle);
    const sliderRange =
      pendingWidget === "slider" ? pendingSliderRangeForStyleProp(propertyToken, family, target, bundle) : null;
    const pendingDefault = propertyToken.endsWith("_dash") ? "[4, 2]" : cloneValue(defaultValue);
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:${propertyToken}`,
        actionUnitId: actionId,
        kind: pendingKind,
        targetPointer: pointer,
        required: false,
        choices: pendingChoices,
        defaultValue: pendingDefault,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: propertyToken,
        uiWidget: pendingWidget,
        minValue: sliderRange ? sliderRange.min : null,
        maxValue: sliderRange ? sliderRange.max : null,
        step: sliderRange ? sliderRange.step : null,
      })
    );
    applied = true;
  });
  return applied;
}

export function applyGuideConfigureAxis(spec, actionId, optionId, pendingList) {
  const tail = toToken(actionId).slice("guide.configure.axis.".length);
  const parts = tail.split(".").filter(Boolean);
  if (parts.length < 2) return false;
  const target = toToken(parts[0]).toLowerCase();
  const bundle = parts.slice(1).join("_").toLowerCase();
  return applyStyleBundle(spec, actionId, optionId, pendingList, "guide.axis.property", target, bundle);
}

export function applyGuideConfigureLegend(spec, actionId, optionId, pendingList) {
  const tail = toToken(actionId).slice("guide.configure.legend.".length);
  const parts = tail.split(".").filter(Boolean);
  if (parts.length === 0) return false;
  const target = parts.length === 1 ? "" : toToken(parts[0]).toLowerCase();
  const bundle = (parts.length === 1 ? parts[0] : parts.slice(1).join("_")).toLowerCase();
  return applyStyleBundle(spec, actionId, optionId, pendingList, "guide.legend.property", target, bundle);
}

export function applyGuideConfigureTitle(spec, actionId, optionId, pendingList) {
  const tail = toToken(actionId).slice("guide.configure.title.".length);
  const bundle = toToken(tail).toLowerCase();
  return applyStyleBundle(spec, actionId, optionId, pendingList, "guide.title_config.property", "title", bundle);
}

export function applyMarkConfigure(spec, actionId, optionId, pendingList) {
  const tail = toToken(actionId).slice("mark.configure.".length);
  const parts = tail.split(".").filter(Boolean);
  if (parts.length < 2) return false;
  const target = toToken(parts[0]).toLowerCase();
  const bundle = parts.slice(1).join("_").toLowerCase();
  return applyStyleBundle(spec, actionId, optionId, pendingList, "mark_config.property", target, bundle);
}

export function applyStyleConfigure(spec, actionId, optionId, pendingList) {
  const tail = toToken(actionId).slice("style.configure.".length);
  const parts = tail.split(".").filter(Boolean);
  if (parts.length < 2) return false;
  const target = toToken(parts[0]).toLowerCase();
  const bundle = parts.slice(1).join("_").toLowerCase();
  return applyStyleBundle(spec, actionId, optionId, pendingList, "style_config.property", target, bundle);
}

export function applyCoordConfigure(spec, actionId, optionId, pendingList) {
  const tail = toToken(actionId).slice("coord.configure.".length);
  const parts = tail.split(".").filter(Boolean);
  if (parts.length < 2) return false;
  const target = toToken(parts[0]).toLowerCase();
  const bundle = parts.slice(1).join("_").toLowerCase();
  if (target !== "view") return false;

  ensureObject(spec, "/config");
  ensureObject(spec, "/config/view");

  if (bundle === "size") {
    setJsonPointerValue(spec, "/config/view/continuousWidth", 480);
    setJsonPointerValue(spec, "/config/view/continuousHeight", 320);
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:continuous_width`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: "/config/view/continuousWidth",
        required: false,
        defaultValue: 480,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: "Continuous width",
        uiWidget: "slider",
        minValue: 100,
        maxValue: 1200,
        step: 10,
      })
    );
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:continuous_height`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: "/config/view/continuousHeight",
        required: false,
        defaultValue: 320,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: "Continuous height",
        uiWidget: "slider",
        minValue: 80,
        maxValue: 800,
        step: 10,
      })
    );
    return true;
  }

  if (bundle === "stroke") {
    const existingStroke = String(getJsonPointerValue(spec, "/config/view/stroke") || "").trim();
    const existingStrokeWidth = Number(getJsonPointerValue(spec, "/config/view/strokeWidth"));
    const existingFill = String(getJsonPointerValue(spec, "/config/view/fill") || "").trim() || "#ffffff";
    const existingCornerRadius = Number(getJsonPointerValue(spec, "/config/view/cornerRadius"));
    // Default to showing a visible border so the option card produces a
    // spec change and can be committed.
    const isCurrentlyVisible = existingStroke && existingStroke !== "transparent" && existingStroke !== "none";
    const defaultStroke = isCurrentlyVisible ? existingStroke : "#4c78a8";
    setJsonPointerValue(spec, "/config/view/stroke", defaultStroke);
    setJsonPointerValue(
      spec,
      "/config/view/strokeWidth",
      Number.isFinite(existingStrokeWidth) ? existingStrokeWidth : 1
    );
    setJsonPointerValue(spec, "/config/view/fill", existingFill);
    setJsonPointerValue(
      spec,
      "/config/view/cornerRadius",
      Number.isFinite(existingCornerRadius) ? existingCornerRadius : 0
    );

    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:border_enabled`,
        actionUnitId: actionId,
        kind: "boolean",
        targetPointer: "/config/view/stroke",
        required: false,
        defaultValue: true,
        status: "default",
        applyMode: "coord_semantic",
        semanticKey: "coord_view_border_enabled",
        displayLabel: "View border",
      })
    );
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:stroke`,
        actionUnitId: actionId,
        kind: "text",
        targetPointer: "/config/view/stroke",
        required: false,
        defaultValue: "#4c78a8",
        status: "default",
        applyMode: "json_pointer",
        displayLabel: "Stroke",
        uiWidget: "color",
      })
    );
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:stroke_width`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: "/config/view/strokeWidth",
        required: false,
        defaultValue: 1,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: "Stroke width",
      })
    );
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:background`,
        actionUnitId: actionId,
        kind: "text",
        targetPointer: "/config/view/fill",
        required: false,
        defaultValue: existingFill,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: "Background",
        uiWidget: "color",
      })
    );
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:corner_radius`,
        actionUnitId: actionId,
        kind: "number",
        targetPointer: "/config/view/cornerRadius",
        required: false,
        defaultValue: 0,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: "Corner radius",
      })
    );
    return true;
  }

  return false;
}

export function applyGuideAddTitle(spec, actionId, optionId, pendingList, defaultChartTitleFn) {
  const tail = toToken(actionId).slice("guide.add.title.".length);
  const bundle = toToken(tail).toLowerCase();
  if (bundle !== "content" && bundle !== "title" && bundle !== "text") return false;

  if (!spec.title || typeof spec.title !== "object" || Array.isArray(spec.title)) {
    spec.title = {};
  }
  if (!toToken(spec.title.text)) spec.title.text = defaultChartTitleFn(spec);
  if (!toToken(spec.title.subtitle)) spec.title.subtitle = "Chart subtitle";

  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:text`,
      actionUnitId: actionId,
      kind: "text",
      targetPointer: "/title/text",
      required: false,
      defaultValue: spec.title.text,
      status: "default",
      applyMode: "json_pointer",
      displayLabel: "Title",
    })
  );
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:subtitle`,
      actionUnitId: actionId,
      kind: "text",
      targetPointer: "/title/subtitle",
      required: false,
      defaultValue: spec.title.subtitle,
      status: "default",
      applyMode: "json_pointer",
      displayLabel: "Subtitle",
    })
  );
  return true;
}

export function applyGuideAddAnnotation(spec, actionId, defaultChartTitleFn) {
  const tail = toToken(actionId).slice("guide.add.annotation.".length);
  if (!tail) return false;
  if (!spec.title || typeof spec.title !== "object" || Array.isArray(spec.title)) {
    spec.title = {};
  }
  if (!toToken(spec.title.text)) spec.title.text = defaultChartTitleFn(spec);
  return true;
}

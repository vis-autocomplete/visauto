function toToken(value) {
  return String(value == null ? "" : value).trim();
}

function deepClone(value) {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fall through.
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function axisTitleFromDef(definition) {
  const def = definition && typeof definition === "object" ? definition : null;
  if (!def) return undefined;
  if (Object.prototype.hasOwnProperty.call(def, "title")) {
    const value = def.title;
    if (value === null) return null;
    const token = toToken(value);
    if (token) return deepClone(value);
  }
  const axis = def.axis && typeof def.axis === "object" ? def.axis : null;
  if (axis && Object.prototype.hasOwnProperty.call(axis, "title")) {
    const value = axis.title;
    if (value === null) return null;
    const token = toToken(value);
    if (token) return deepClone(value);
  }
  const field = toToken(def.field);
  const aggregate = toToken(def.aggregate).toLowerCase();
  if (aggregate === "count") return field ? `Count of ${field}` : "Count";
  if (["mean", "average", "avg"].includes(aggregate)) return field ? `Average of ${field}` : "Average";
  if (aggregate === "sum") return field ? `Sum of ${field}` : "Sum";
  if (aggregate === "median") return field ? `Median of ${field}` : "Median";
  if (aggregate === "min") return field ? `Minimum of ${field}` : "Minimum";
  if (aggregate === "max") return field ? `Maximum of ${field}` : "Maximum";
  if (aggregate) return field ? `${aggregate} of ${field}` : aggregate;
  const hasBin = def.bin === true || (def.bin && typeof def.bin === "object") || toToken(def.bin).toLowerCase() === "binned";
  if (hasBin && field) return `Binned ${field}`;
  if (field) return field;
  return undefined;
}

function clearAxisTitleFromDef(definition) {
  const def = definition && typeof definition === "object" ? definition : null;
  if (!def) return;
  if (Object.prototype.hasOwnProperty.call(def, "title")) delete def.title;
  const axis = def.axis && typeof def.axis === "object" ? def.axis : null;
  if (!axis) return;
  if (Object.prototype.hasOwnProperty.call(axis, "title")) delete axis.title;
  if (Object.keys(axis).length === 0) delete def.axis;
}

function setAxisTitleOnDef(definition, title) {
  const def = definition && typeof definition === "object" ? definition : null;
  if (!def) return false;
  clearAxisTitleFromDef(def);
  if (title === null) {
    // Explicitly set title to null so Vega-Lite suppresses the auto-generated
    // title from the field name (deleting the property lets VL regenerate it).
    def.title = null;
    return true;
  }
  if (title === undefined) return true;
  const token = toToken(title);
  if (!token) return true;
  def.title = deepClone(title);
  return true;
}

function forEachSpecNode(spec, visit) {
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

function isIndependentAxis(node, channel) {
  const target = toToken(channel).toLowerCase();
  if (target !== "x" && target !== "y") return false;
  const resolve = node && node.resolve && typeof node.resolve === "object" ? node.resolve : null;
  const axisResolve = resolve && resolve.axis && typeof resolve.axis === "object" ? resolve.axis : null;
  const scaleResolve = resolve && resolve.scale && typeof resolve.scale === "object" ? resolve.scale : null;
  const axisMode = axisResolve ? toToken(axisResolve[target]).toLowerCase() : "";
  const scaleMode = scaleResolve ? toToken(scaleResolve[target]).toLowerCase() : "";
  return axisMode === "independent" || scaleMode === "independent";
}

function layerChannelDefs(node, channel) {
  const layers = Array.isArray(node && node.layer) ? node.layer : [];
  return layers
    .map((child) => {
      const encoding = child && child.encoding && typeof child.encoding === "object" ? child.encoding : null;
      const def = encoding && encoding[channel] && typeof encoding[channel] === "object" ? encoding[channel] : null;
      return def || null;
    })
    .filter(Boolean);
}

function firstDefinedTitle(defs) {
  for (const def of defs) {
    const title = axisTitleFromDef(def);
    if (title !== undefined && title !== null && toToken(title)) return title;
  }
  return undefined;
}

export function clearUnifiedAxisTitle(spec, channel) {
  const target = toToken(channel).toLowerCase();
  if (target !== "x" && target !== "y") return false;
  let changed = false;
  forEachSpecNode(spec, (node) => {
    const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    const def = encoding && encoding[target] && typeof encoding[target] === "object" ? encoding[target] : null;
    if (!def) return;
    const hadTitle = Object.prototype.hasOwnProperty.call(def, "title") || (def.axis && typeof def.axis === "object" && Object.prototype.hasOwnProperty.call(def.axis, "title"));
    clearAxisTitleFromDef(def);
    if (hadTitle) changed = true;
  });
  return changed;
}

export function setUnifiedAxisTitle(spec, channel, title) {
  const target = toToken(channel).toLowerCase();
  if (target !== "x" && target !== "y") return false;
  let changed = false;
  forEachSpecNode(spec, (node) => {
    const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    const def = encoding && encoding[target] && typeof encoding[target] === "object" ? encoding[target] : null;
    if (!def) return;
    if (setAxisTitleOnDef(def, title)) changed = true;
  });
  return changed;
}

export function firstUnifiedAxisTitle(spec, channel) {
  const target = toToken(channel).toLowerCase();
  if (target !== "x" && target !== "y") return undefined;
  let found;
  forEachSpecNode(spec, (node) => {
    if (found !== undefined) return;
    const encoding = node && node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    const def = encoding && encoding[target] && typeof encoding[target] === "object" ? encoding[target] : null;
    if (!def) return;
    const title = axisTitleFromDef(def);
    if (title !== undefined) found = title;
  });
  return found;
}

export function normalizeMergedAxisTitles(spec) {
  if (!spec || typeof spec !== "object") return spec;
  forEachSpecNode(spec, (node) => {
    const layers = Array.isArray(node && node.layer) ? node.layer : null;
    if (!layers || layers.length < 2) return;
    ["x", "y"].forEach((channel) => {
      if (isIndependentAxis(node, channel)) return;
      const defs = layerChannelDefs(node, channel);
      if (defs.length < 2) return;
      const canonicalTitle = firstDefinedTitle(defs);
      if (canonicalTitle === undefined) return;
      defs.forEach((def) => setAxisTitleOnDef(def, canonicalTitle));
    });
  });
  return spec;
}

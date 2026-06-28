import { SVG_NS, svgEl } from "./svg_utils.js";

const EXACT_ALIASES = {
  "transform.apply.timeunit": "transform.apply.timeUnit",
  "transform.apply.time_unit": "transform.apply.timeUnit",
  "encode.map.property.strokewidth": "encode.map.property.strokeWidth",
  "encode.map.property.stroke_width": "encode.map.property.strokeWidth",
  "encode.map.property.fillopacity": "encode.map.property.fillOpacity",
  "encode.map.property.fill_opacity": "encode.map.property.fillOpacity",
  "encode.map.property.strokedash": "encode.map.property.strokeDash",
  "encode.map.property.stroke_dash": "encode.map.property.strokeDash",
  "encode.map.property.xerror": "encode.map.property.xError",
  "encode.map.property.x_error": "encode.map.property.xError",
  "encode.map.property.xoffset": "encode.map.property.xOffset",
  "encode.map.property.x_offset": "encode.map.property.xOffset",
};

const POSITION_CHANNEL_MAP = {
  x: "x",
  y: "y",
  x2: "x2",
  y2: "y2",
  x_2: "x2",
  y_2: "y2",
  theta: "theta",
  theta2: "theta2",
  radius: "radius",
  radius2: "radius2",
  longitude: "longitude",
  longitude2: "longitude2",
  longitude_2: "longitude2",
  latitude: "latitude",
  latitude2: "latitude2",
  latitude_2: "latitude2",
};

const PROPERTY_CHANNEL_MAP = {
  color: "color",
  size: "size",
  shape: "shape",
  opacity: "opacity",
  fill: "fill",
  fillopacity: "fillOpacity",
  fill_opacity: "fillOpacity",
  stroke: "stroke",
  strokewidth: "strokeWidth",
  stroke_width: "strokeWidth",
  strokedash: "strokeDash",
  stroke_dash: "strokeDash",
  text: "text",
  detail: "detail",
  description: "description",
  order: "order",
  url: "url",
  xerror: "xError",
  x_error: "xError",
  xoffset: "xOffset",
  x_offset: "xOffset",
};

const FACET_CHANNEL_MAP = {
  row: "facet",
  column: "facet",
  facet: "facet",
};

const TRANSFORM_OP_MAP = {
  aggregate: "aggregate",
  bin: "bin",
  density: "density",
  extent: "extent",
  filter: "filter",
  flatten: "flatten",
  impute: "impute",
  joinaggregate: "joinaggregate",
  regression: "regression",
  sort: "sort",
  stack: "stack",
  timeunit: "timeUnit",
  time_unit: "timeUnit",
  window: "window",
};

const collisionRegistry = new Map();


function hash32(input) {
  const text = String(input || "");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function rowGroupFromHint(hint) {
  const token = String(hint || "").trim().toLowerCase();
  if (!token) return "refine";
  if (token === "encoding_only" || token === "encoding" || token === "row-encoding") return "encoding";
  if (token === "transform_scale_only" || token === "refine" || token === "row-refine") return "refine";
  if (token === "style_only" || token === "style" || token === "row-style") return "style";
  return "refine";
}

function canonicalizeEncodeShorthand(rawToken) {
  const token = String(rawToken || "").trim();
  if (
    !token.startsWith("encode.map.") ||
    token.startsWith("encode.map.position.") ||
    token.startsWith("encode.map.property.") ||
    token.startsWith("encode.map.facet.")
  ) {
    return token;
  }
  const tail = String(token.split(".").slice(2).join(".") || "").trim().toLowerCase();
  if (!tail) return token;
  if (Object.prototype.hasOwnProperty.call(POSITION_CHANNEL_MAP, tail)) {
    return `encode.map.position.${POSITION_CHANNEL_MAP[tail]}`;
  }
  if (Object.prototype.hasOwnProperty.call(PROPERTY_CHANNEL_MAP, tail)) {
    return `encode.map.property.${PROPERTY_CHANNEL_MAP[tail]}`;
  }
  if (Object.prototype.hasOwnProperty.call(FACET_CHANNEL_MAP, tail)) {
    return `encode.map.facet.${FACET_CHANNEL_MAP[tail]}`;
  }
  return token;
}

function canonicalizePrefixTail(token, prefix, mapping) {
  if (!token.startsWith(prefix)) return token;
  const tail = String(token.slice(prefix.length) || "").trim();
  const lowered = tail.toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(mapping, lowered)) return token;
  return `${prefix}${mapping[lowered]}`;
}

function normalizeActionUnitId(actionUnitId) {
  let token = String(actionUnitId || "").trim();
  if (!token) return "";

  const aliasMapped = EXACT_ALIASES[token.toLowerCase()];
  if (aliasMapped) token = aliasMapped;

  token = canonicalizeEncodeShorthand(token);
  token = canonicalizePrefixTail(token, "encode.map.position.", POSITION_CHANNEL_MAP);
  token = canonicalizePrefixTail(token, "encode.map.property.", PROPERTY_CHANNEL_MAP);
  token = canonicalizePrefixTail(token, "encode.map.facet.", FACET_CHANNEL_MAP);
  token = canonicalizePrefixTail(token, "transform.apply.", TRANSFORM_OP_MAP);
  if (
    /^guide\.configure\.legend\.[^.]+\.(title_style|layout)$/i.test(token) ||
    /^guide\.configure\.legend\.(title_style|layout)$/i.test(token)
  ) {
    token = `guide.configure.legend.${String(token.split(".").pop() || "").trim().toLowerCase()}`;
  }

  return token;
}

function parseAction(actionUnitId, rowGroupHint = "") {
  const canonicalId = normalizeActionUnitId(actionUnitId);
  const out = {
    canonicalId,
    rowGroup: rowGroupFromHint(rowGroupHint),
    family: "unknown",
    target: "",
    bundleOrProperty: "",
  };
  if (!canonicalId) return out;

  if (canonicalId.startsWith("encode.map.position.")) {
    out.rowGroup = "encoding";
    out.family = "encode.position";
    out.target = canonicalId.slice("encode.map.position.".length);
    return out;
  }
  if (canonicalId.startsWith("encode.map.property.")) {
    out.rowGroup = "encoding";
    out.family = "encode.property";
    out.target = canonicalId.slice("encode.map.property.".length);
    return out;
  }
  if (canonicalId.startsWith("encode.map.facet.")) {
    out.rowGroup = "encoding";
    out.family = "encode.facet";
    out.target = canonicalId.slice("encode.map.facet.".length);
    return out;
  }
  if (canonicalId.startsWith("transform.apply.")) {
    out.rowGroup = "refine";
    out.family = "transform";
    out.target = canonicalId.slice("transform.apply.".length);
    return out;
  }
  if (canonicalId.startsWith("scale.configure.")) {
    out.rowGroup = "style";
    out.family = "style.scale";
    const tail = canonicalId.slice("scale.configure.".length).split(".").filter(Boolean);
    out.target = String(tail[0] || "");
    out.bundleOrProperty = String(tail[1] || "");
    return out;
  }
  if (canonicalId.startsWith("guide.configure.axis.")) {
    out.rowGroup = "style";
    out.family = "style.axis";
    const tail = canonicalId.slice("guide.configure.axis.".length).split(".").filter(Boolean);
    out.target = String(tail[0] || "");
    out.bundleOrProperty = String(tail[1] || "");
    return out;
  }
  if (canonicalId.startsWith("guide.configure.legend.")) {
    out.rowGroup = "style";
    out.family = "style.legend";
    const tail = canonicalId.slice("guide.configure.legend.".length).split(".").filter(Boolean);
    if (tail.length === 1) {
      out.target = "";
      out.bundleOrProperty = String(tail[0] || "");
    } else {
      out.target = String(tail[0] || "");
      out.bundleOrProperty = String(tail[1] || "");
    }
    return out;
  }
  if (canonicalId === "guide.add.title" || canonicalId.startsWith("guide.add.title.")) {
    out.rowGroup = "style";
    out.family = "style.title.add";
    out.target = "title";
    out.bundleOrProperty =
      canonicalId === "guide.add.title" ? "content" : canonicalId.slice("guide.add.title.".length);
    return out;
  }
  if (canonicalId === "guide.configure.title" || canonicalId.startsWith("guide.configure.title.")) {
    out.rowGroup = "style";
    out.family = "style.title.config";
    out.target = "title";
    out.bundleOrProperty =
      canonicalId === "guide.configure.title" ? "typography" : canonicalId.slice("guide.configure.title.".length);
    return out;
  }
  if (canonicalId.startsWith("coord.configure.")) {
    out.rowGroup = "style";
    out.family = "style.coord";
    const tail = canonicalId.slice("coord.configure.".length).split(".").filter(Boolean);
    out.target = String(tail[0] || "");
    out.bundleOrProperty = String(tail[1] || "");
    return out;
  }
  if (canonicalId.startsWith("mark.configure.")) {
    out.rowGroup = "style";
    out.family = "style.mark";
    const tail = canonicalId.slice("mark.configure.".length).split(".").filter(Boolean);
    out.target = String(tail[0] || "");
    out.bundleOrProperty = String(tail[1] || "");
    return out;
  }
  if (canonicalId.startsWith("style.configure.")) {
    out.rowGroup = "style";
    out.family = "style.style";
    const tail = canonicalId.slice("style.configure.".length).split(".").filter(Boolean);
    out.target = String(tail[0] || "");
    out.bundleOrProperty = String(tail[1] || "");
    return out;
  }
  if (canonicalId === "guide.add.annotation" || canonicalId.startsWith("guide.add.annotation.")) {
    out.rowGroup = "style";
    out.family = "style.annotation";
    out.target =
      canonicalId === "guide.add.annotation" ? "annotation" : canonicalId.slice("guide.add.annotation.".length);
    out.bundleOrProperty = "annotation";
    return out;
  }

  return out;
}

function withStroke(svg, tag, attrs = {}) {
  svg.appendChild(svgEl(tag, { class: "stroke", ...attrs }));
}

function withAccent(svg, tag, attrs = {}) {
  svg.appendChild(svgEl(tag, { class: "accent-fill", ...attrs }));
}

function withMuted(svg, tag, attrs = {}) {
  svg.appendChild(svgEl(tag, { class: "muted-fill", ...attrs }));
}

function drawArrowRight(svg, x = 5, y = 16, len = 20) {
  withStroke(svg, "line", { x1: x, y1: y, x2: x + len, y2: y });
  withStroke(svg, "polyline", { points: `${x + len - 5},${y - 4} ${x + len},${y} ${x + len - 5},${y + 4}` });
}

function drawArrowUp(svg, x = 16, y = 27, len = 20) {
  withStroke(svg, "line", { x1: x, y1: y, x2: x, y2: y - len });
  withStroke(svg, "polyline", { points: `${x - 4},${y - len + 5} ${x},${y - len} ${x + 4},${y - len + 5}` });
}

function drawEncodingPositionIcon(svg, target) {
  switch (String(target || "")) {
    case "x":
      drawArrowRight(svg);
      return;
    case "x2":
      drawArrowRight(svg, 5, 12, 20);
      drawArrowRight(svg, 5, 20, 20);
      return;
    case "y":
      drawArrowUp(svg);
      return;
    case "y2":
      drawArrowUp(svg, 12, 27, 20);
      drawArrowUp(svg, 20, 27, 20);
      return;
    case "theta":
      withStroke(svg, "path", { d: "M7 22 A10 10 0 1 1 24 22" });
      withStroke(svg, "polyline", { points: "20.5,9 24.5,10 22.5,13.8" });
      return;
    case "radius":
      withStroke(svg, "circle", { cx: 16, cy: 16, r: 9.5 });
      withStroke(svg, "circle", { cx: 16, cy: 16, r: 5.3 });
      withStroke(svg, "line", { x1: 16, y1: 16, x2: 25, y2: 11 });
      return;
    case "radius2":
      withStroke(svg, "circle", { cx: 16, cy: 16, r: 9.5 });
      withStroke(svg, "circle", { cx: 16, cy: 16, r: 5.3 });
      withStroke(svg, "line", { x1: 16, y1: 16, x2: 8, y2: 21 });
      return;
    case "longitude":
      withStroke(svg, "ellipse", { cx: 16, cy: 16, rx: 10.5, ry: 8.5 });
      drawArrowRight(svg, 6, 16, 19);
      return;
    case "longitude2":
      withStroke(svg, "ellipse", { cx: 16, cy: 16, rx: 10.5, ry: 8.5 });
      withStroke(svg, "line", { x1: 7, y1: 13, x2: 25, y2: 13 });
      withStroke(svg, "line", { x1: 7, y1: 19, x2: 25, y2: 19 });
      return;
    case "latitude":
      withStroke(svg, "ellipse", { cx: 16, cy: 16, rx: 10.5, ry: 8.5 });
      drawArrowUp(svg, 16, 25, 18);
      return;
    case "latitude2":
      withStroke(svg, "ellipse", { cx: 16, cy: 16, rx: 10.5, ry: 8.5 });
      withStroke(svg, "line", { x1: 13, y1: 8, x2: 13, y2: 24 });
      withStroke(svg, "line", { x1: 19, y1: 8, x2: 19, y2: 24 });
      return;
    default:
      withStroke(svg, "rect", { x: 7, y: 7, width: 18, height: 18, rx: 3 });
  }
}

function drawEncodingPropertyIcon(svg, target) {
  const token = String(target || "").trim();
  switch (token) {
    case "color":
      svg.appendChild(
        svgEl("rect", {
          class: "stroke",
          x: 5.5,
          y: 9,
          width: 6.5,
          height: 14,
          rx: 1.2,
          style: "fill:#d95b5b",
        })
      );
      svg.appendChild(
        svgEl("rect", {
          class: "stroke",
          x: 12.8,
          y: 9,
          width: 6.5,
          height: 14,
          rx: 1.2,
          style: "fill:#4f7fd8",
        })
      );
      svg.appendChild(
        svgEl("rect", {
          class: "stroke",
          x: 20.1,
          y: 9,
          width: 6.5,
          height: 14,
          rx: 1.2,
          style: "fill:#e7b934",
        })
      );
      return;
    case "fill":
      withAccent(svg, "rect", { x: 7, y: 8, width: 18, height: 16, rx: 2.4 });
      return;
    case "stroke":
      withStroke(svg, "rect", { x: 7, y: 8, width: 18, height: 16, rx: 2.4 });
      return;
    case "size":
      withAccent(svg, "circle", { cx: 9, cy: 20, r: 2.2 });
      withAccent(svg, "circle", { cx: 16, cy: 16, r: 3.4 });
      withAccent(svg, "circle", { cx: 24, cy: 11.5, r: 4.7 });
      return;
    case "shape":
      withAccent(svg, "circle", { cx: 8.5, cy: 22.5, r: 2.5 });
      withAccent(svg, "polygon", { points: "16,10 13,15 19,15" });
      withAccent(svg, "rect", { x: 21, y: 19.5, width: 5, height: 5, rx: 0.8 });
      return;
    case "opacity":
      withAccent(svg, "rect", { x: 6, y: 9, width: 6.5, height: 14, rx: 1.2, opacity: 0.35 });
      withAccent(svg, "rect", { x: 12.8, y: 9, width: 6.5, height: 14, rx: 1.2, opacity: 0.65 });
      withAccent(svg, "rect", { x: 19.6, y: 9, width: 6.5, height: 14, rx: 1.2, opacity: 1 });
      return;
    case "fillOpacity":
      withAccent(svg, "path", { d: "M16 7 C12 12 10 14.5 10 18.2 C10 21.8 12.9 24.5 16 24.5 C19.1 24.5 22 21.8 22 18.2 C22 14.5 20 12 16 7 Z" });
      withMuted(svg, "rect", { x: 23.2, y: 10, width: 2.2, height: 13.2, rx: 1, opacity: 0.45 });
      return;
    case "strokeWidth":
      withStroke(svg, "line", { x1: 6, y1: 10, x2: 26, y2: 10, "stroke-width": 1.2 });
      withStroke(svg, "line", { x1: 6, y1: 16, x2: 26, y2: 16, "stroke-width": 2.2 });
      withStroke(svg, "line", { x1: 6, y1: 23, x2: 26, y2: 23, "stroke-width": 3.4 });
      return;
    case "strokeDash":
      withStroke(svg, "line", { x1: 6, y1: 10, x2: 26, y2: 10, "stroke-dasharray": "2 2" });
      withStroke(svg, "line", { x1: 6, y1: 16, x2: 26, y2: 16, "stroke-dasharray": "5 3" });
      withStroke(svg, "line", { x1: 6, y1: 23, x2: 26, y2: 23, "stroke-dasharray": "8 3" });
      return;
    case "text": {
      const text = svgEl("text", { class: "badge-text", x: 16, y: 17.5, "font-size": 10.5 });
      text.textContent = "T";
      svg.appendChild(text);
      withStroke(svg, "line", { x1: 9, y1: 23.5, x2: 23, y2: 23.5 });
      return;
    }
    case "detail":
      [[8, 9], [14, 8], [21, 10], [10, 17], [18, 18], [24, 23]].forEach(([cx, cy]) => {
        withAccent(svg, "circle", { cx, cy, r: 1.8 });
      });
      return;
    case "description":
      withStroke(svg, "rect", { x: 7, y: 7, width: 18, height: 18, rx: 2 });
      withStroke(svg, "line", { x1: 10, y1: 12, x2: 22, y2: 12 });
      withStroke(svg, "line", { x1: 10, y1: 16, x2: 22, y2: 16 });
      withStroke(svg, "line", { x1: 10, y1: 20, x2: 18, y2: 20 });
      return;
    case "order":
      withAccent(svg, "rect", { x: 7, y: 20, width: 5, height: 4, rx: 0.8 });
      withAccent(svg, "rect", { x: 14, y: 16, width: 5, height: 8, rx: 0.8 });
      withAccent(svg, "rect", { x: 21, y: 11, width: 5, height: 13, rx: 0.8 });
      withStroke(svg, "polyline", { points: "7,10 14,10 14,7 20,12 14,17 14,14 7,14" });
      return;
    case "url":
      withStroke(svg, "path", { d: "M12 13.5 L9.8 15.7 C8.2 17.3 8.2 19.8 9.8 21.4 C11.4 23 13.9 23 15.5 21.4 L17.7 19.2" });
      withStroke(svg, "path", { d: "M20 18.5 L22.2 16.3 C23.8 14.7 23.8 12.2 22.2 10.6 C20.6 9 18.1 9 16.5 10.6 L14.3 12.8" });
      withStroke(svg, "line", { x1: 13.4, y1: 18.6, x2: 18.6, y2: 13.4 });
      return;
    case "xError":
    case "xerror2":
      withStroke(svg, "line", { x1: 6, y1: 16, x2: 26, y2: 16 });
      withStroke(svg, "line", { x1: 6, y1: 11, x2: 6, y2: 21 });
      withStroke(svg, "line", { x1: 26, y1: 11, x2: 26, y2: 21 });
      withAccent(svg, "circle", { cx: 16, cy: 16, r: 2.1 });
      return;
    case "yerror":
    case "yerror2":
      withStroke(svg, "line", { x1: 16, y1: 6, x2: 16, y2: 26 });
      withStroke(svg, "line", { x1: 11, y1: 6, x2: 21, y2: 6 });
      withStroke(svg, "line", { x1: 11, y1: 26, x2: 21, y2: 26 });
      withAccent(svg, "circle", { cx: 16, cy: 16, r: 2.1 });
      return;
    case "xOffset":
      withAccent(svg, "rect", { x: 7, y: 10, width: 11, height: 11, rx: 1.5, opacity: 0.68 });
      withAccent(svg, "rect", { x: 14, y: 12, width: 11, height: 11, rx: 1.5 });
      return;
    default:
      withStroke(svg, "rect", { x: 7, y: 8, width: 18, height: 16, rx: 2.4 });
  }
}

function drawEncodingFacetIcon(svg) {
  withStroke(svg, "rect", { x: 5, y: 7, width: 22, height: 18, rx: 2.2 });
  withStroke(svg, "line", { x1: 16, y1: 7, x2: 16, y2: 25 });
  withStroke(svg, "line", { x1: 5, y1: 16, x2: 27, y2: 16 });
}

function drawTransformIcon(svg, target) {
  switch (String(target || "")) {
    case "aggregate": {
      const sigma = svgEl("text", { class: "badge-text", x: 9, y: 15.5, "font-size": 9 });
      sigma.textContent = "S";
      svg.appendChild(sigma);
      withAccent(svg, "rect", { x: 14, y: 18, width: 3.5, height: 7, rx: 0.8 });
      withAccent(svg, "rect", { x: 19, y: 14.5, width: 3.5, height: 10.5, rx: 0.8 });
      withAccent(svg, "rect", { x: 24, y: 10.5, width: 3.5, height: 14.5, rx: 0.8 });
      return;
    }
    case "bin":
      withStroke(svg, "line", { x1: 5, y1: 25.5, x2: 27, y2: 25.5 });
      withAccent(svg, "rect", { x: 6.5, y: 18, width: 4.2, height: 7.5, rx: 0.8 });
      withAccent(svg, "rect", { x: 12, y: 14, width: 4.2, height: 11.5, rx: 0.8 });
      withAccent(svg, "rect", { x: 17.5, y: 9.5, width: 4.2, height: 16, rx: 0.8 });
      withAccent(svg, "rect", { x: 23, y: 16, width: 4.2, height: 9.5, rx: 0.8 });
      return;
    case "density":
      withStroke(svg, "line", { x1: 5, y1: 25.5, x2: 27, y2: 25.5 });
      withStroke(svg, "path", { d: "M6 25 C9 22 11 13 16 11 C21 13 23 22 26 25" });
      return;
    case "filter":
      withAccent(svg, "path", { d: "M6 8 H26 L19 16 V24 L13 26 V16 Z" });
      return;
    case "flatten":
      withStroke(svg, "rect", { x: 7, y: 7, width: 14, height: 6, rx: 1.1 });
      withStroke(svg, "rect", { x: 9, y: 14, width: 14, height: 6, rx: 1.1 });
      withStroke(svg, "rect", { x: 11, y: 21, width: 14, height: 4.5, rx: 1.1 });
      withStroke(svg, "polyline", { points: "24,9 27,12 24,15" });
      return;
    case "impute":
      withStroke(svg, "polyline", { points: "5,22 10,17 13,15" });
      withStroke(svg, "line", { x1: 14, y1: 14, x2: 18, y2: 11, "stroke-dasharray": "2 2" });
      withStroke(svg, "polyline", { points: "19,11 23,13 27,8" });
      withAccent(svg, "circle", { cx: 18, cy: 11, r: 1.6 });
      return;
    case "joinaggregate":
      withAccent(svg, "rect", { x: 6, y: 9, width: 8, height: 14, rx: 1.2 });
      withAccent(svg, "rect", { x: 18, y: 9, width: 8, height: 14, rx: 1.2, opacity: 0.72 });
      withStroke(svg, "line", { x1: 14, y1: 16, x2: 18, y2: 16 });
      withStroke(svg, "polyline", { points: "16.2,14 18.4,16 16.2,18" });
      return;
    case "regression":
      [[7.5, 20], [11, 17], [15, 15], [20, 12], [24.5, 10]].forEach(([cx, cy]) => {
        withAccent(svg, "circle", { cx, cy, r: 1.4 });
      });
      withStroke(svg, "line", { x1: 6, y1: 22, x2: 26, y2: 9 });
      return;
    case "sort":
      withAccent(svg, "rect", { x: 7, y: 20.5, width: 6, height: 4, rx: 0.8 });
      withAccent(svg, "rect", { x: 7, y: 14.5, width: 11, height: 4, rx: 0.8 });
      withAccent(svg, "rect", { x: 7, y: 8.5, width: 16, height: 4, rx: 0.8 });
      withStroke(svg, "polyline", { points: "24,9 27,12 24,15" });
      return;
    case "stack":
      withAccent(svg, "rect", { x: 8, y: 19, width: 6, height: 6, rx: 0.9, opacity: 0.65 });
      withAccent(svg, "rect", { x: 8, y: 13, width: 6, height: 6, rx: 0.9, opacity: 0.82 });
      withAccent(svg, "rect", { x: 8, y: 7, width: 6, height: 6, rx: 0.9 });
      withAccent(svg, "rect", { x: 18, y: 16, width: 6, height: 9, rx: 0.9, opacity: 0.7 });
      withAccent(svg, "rect", { x: 18, y: 7, width: 6, height: 9, rx: 0.9 });
      return;
    case "timeUnit":
      withStroke(svg, "rect", { x: 6.5, y: 7, width: 19, height: 18, rx: 2.2 });
      withStroke(svg, "line", { x1: 6.5, y1: 12, x2: 25.5, y2: 12 });
      withAccent(svg, "rect", { x: 10, y: 15, width: 4, height: 4, rx: 0.6 });
      withAccent(svg, "rect", { x: 16, y: 15, width: 4, height: 4, rx: 0.6, opacity: 0.7 });
      return;
    case "window":
      withStroke(svg, "rect", { x: 6, y: 8, width: 20, height: 16, rx: 2 });
      withStroke(svg, "line", { x1: 6, y1: 13, x2: 26, y2: 13 });
      withAccent(svg, "rect", { x: 9, y: 16, width: 3.8, height: 6.8, rx: 0.8 });
      withAccent(svg, "rect", { x: 14, y: 15, width: 3.8, height: 7.8, rx: 0.8, opacity: 0.82 });
      withAccent(svg, "rect", { x: 19, y: 14, width: 3.8, height: 8.8, rx: 0.8, opacity: 0.64 });
      return;
    default:
      withStroke(svg, "path", { d: "M6 16 H26 M16 6 V26" });
  }
}

function drawSparkle(svg, cx, cy, size = 2.2) {
  withStroke(svg, "line", { x1: cx - size, y1: cy, x2: cx + size, y2: cy });
  withStroke(svg, "line", { x1: cx, y1: cy - size, x2: cx, y2: cy + size });
  withStroke(svg, "line", { x1: cx - size * 0.72, y1: cy - size * 0.72, x2: cx + size * 0.72, y2: cy + size * 0.72 });
  withStroke(svg, "line", { x1: cx - size * 0.72, y1: cy + size * 0.72, x2: cx + size * 0.72, y2: cy - size * 0.72 });
}

function drawTitleGlyph(svg, x = 9, y = 8, width = 14, height = 14) {
  const centerX = x + width / 2;
  withStroke(svg, "line", { x1: x, y1: y, x2: x + width, y2: y });
  withStroke(svg, "line", { x1: centerX, y1: y, x2: centerX, y2: y + height });
}

function drawStyleScaleIcon(svg, parsed) {
  const target = String(parsed.target || "").trim().toLowerCase();
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();

  withStroke(svg, "line", { x1: 6, y1: 25, x2: 26, y2: 25 });
  withStroke(svg, "line", { x1: 6, y1: 25, x2: 6, y2: 7 });

  if (target === "x") {
    drawArrowRight(svg, 8, 14, 16);
  } else if (target === "y") {
    drawArrowUp(svg, 16, 24, 15);
  } else if (target === "color" || target === "fill" || target === "stroke") {
    withAccent(svg, "rect", { x: 9, y: 9, width: 4, height: 4, rx: 0.7 });
    withMuted(svg, "rect", { x: 14, y: 9, width: 4, height: 4, rx: 0.7 });
    withAccent(svg, "rect", { x: 19, y: 9, width: 4, height: 4, rx: 0.7 });
  } else if (target === "size") {
    withAccent(svg, "circle", { cx: 10, cy: 13, r: 1.7 });
    withAccent(svg, "circle", { cx: 16, cy: 13, r: 2.4 });
    withAccent(svg, "circle", { cx: 23, cy: 13, r: 3.1 });
  } else if (target === "shape") {
    withAccent(svg, "circle", { cx: 10, cy: 12.8, r: 1.8 });
    withAccent(svg, "polygon", { points: "16,10 13.7,14 18.3,14" });
    withAccent(svg, "rect", { x: 20.3, y: 11, width: 4, height: 4, rx: 0.8 });
  } else if (target === "resolve") {
    withStroke(svg, "line", { x1: 10, y1: 10, x2: 22, y2: 14 });
    withStroke(svg, "line", { x1: 10, y1: 14, x2: 22, y2: 10 });
  } else {
    withStroke(svg, "line", { x1: 9, y1: 22, x2: 22, y2: 9 });
  }

  if (bundle === "domain") {
    withStroke(svg, "line", { x1: 10, y1: 25, x2: 22, y2: 25 });
    withStroke(svg, "line", { x1: 10, y1: 22, x2: 10, y2: 28 });
    withStroke(svg, "line", { x1: 22, y1: 22, x2: 22, y2: 28 });
  } else if (bundle === "range") {
    withStroke(svg, "line", { x1: 10, y1: 20, x2: 23, y2: 20 });
    withStroke(svg, "polyline", { points: "11.8,18.3 10,20 11.8,21.7" });
    withStroke(svg, "polyline", { points: "21.2,18.3 23,20 21.2,21.7" });
  } else if (bundle === "palette") {
    withAccent(svg, "rect", { x: 20.5, y: 7.5, width: 3, height: 3, rx: 0.6 });
    withMuted(svg, "rect", { x: 24.2, y: 7.5, width: 3, height: 3, rx: 0.6 });
    withAccent(svg, "rect", { x: 16.8, y: 7.5, width: 3, height: 3, rx: 0.6 });
  } else if (bundle === "type") {
    withStroke(svg, "path", { d: "M9 18 C11 15 13 13 16 13 C19 13 21 15 23 18" });
  } else if (bundle === "behavior" || bundle === "axes") {
    withStroke(svg, "line", { x1: 9, y1: 20, x2: 23, y2: 20 });
    withAccent(svg, "circle", { cx: 14, cy: 20, r: 1.7 });
    withAccent(svg, "circle", { cx: 19.5, cy: 20, r: 1.2, opacity: 0.72 });
  }
}

function drawStyleAxisIcon(svg, parsed) {
  const target = String(parsed.target || "").trim().toLowerCase();
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();
  const isY = target === "y";

  if (isY) {
    drawArrowUp(svg, 16, 26, 18);
  } else {
    drawArrowRight(svg, 6, 16, 20);
  }

  if (bundle === "title_style") {
    return;
  }

  if (bundle === "formatting") {
    if (isY) {
      withStroke(svg, "line", { x1: 20, y1: 10, x2: 25, y2: 10 });
      withStroke(svg, "line", { x1: 20, y1: 16, x2: 24, y2: 16 });
      withStroke(svg, "line", { x1: 20, y1: 22, x2: 23, y2: 22 });
    } else {
      withStroke(svg, "line", { x1: 10, y1: 6, x2: 10, y2: 11 });
      withStroke(svg, "line", { x1: 16, y1: 6, x2: 16, y2: 10 });
      withStroke(svg, "line", { x1: 22, y1: 6, x2: 22, y2: 9 });
    }
    return;
  }

  if (bundle === "label_style") {
    const text = svgEl("text", { class: "badge-text", x: isY ? 23.5 : 22.5, y: isY ? 9 : 10.5, "font-size": 6.8 });
    text.textContent = "A";
    svg.appendChild(text);
    return;
  }

  if (bundle === "label_layout") {
    if (isY) {
      withAccent(svg, "circle", { cx: 23, cy: 10.5, r: 1.2 });
      withAccent(svg, "circle", { cx: 23, cy: 16, r: 1.2 });
      withAccent(svg, "circle", { cx: 23, cy: 21.5, r: 1.2 });
    } else {
      withAccent(svg, "circle", { cx: 10.5, cy: 8.8, r: 1.2 });
      withAccent(svg, "circle", { cx: 16, cy: 8.8, r: 1.2 });
      withAccent(svg, "circle", { cx: 21.5, cy: 8.8, r: 1.2 });
    }
    return;
  }

  if (bundle === "title_layout") {
    drawTitleGlyph(svg, isY ? 20 : 9, isY ? 8 : 7, isY ? 7 : 12, isY ? 7 : 8);
    return;
  }

  if (bundle === "line_style") {
    if (isY) {
      withStroke(svg, "line", { x1: 20, y1: 8, x2: 20, y2: 24, "stroke-dasharray": "2.5 2.5" });
    } else {
      withStroke(svg, "line", { x1: 8, y1: 10, x2: 24, y2: 10, "stroke-dasharray": "2.5 2.5" });
    }
    return;
  }

  if (bundle === "visibility") {
    if (isY) {
      withStroke(svg, "path", { d: "M20 16 C21.8 13.8 23.6 12.8 25.2 12.8 C26.8 12.8 28.6 13.8 30.4 16 C28.6 18.2 26.8 19.2 25.2 19.2 C23.6 19.2 21.8 18.2 20 16" });
      withAccent(svg, "circle", { cx: 25.2, cy: 16, r: 1.2 });
    } else {
      withStroke(svg, "path", { d: "M10 9 C12.2 6.6 14.3 5.4 16 5.4 C17.7 5.4 19.8 6.6 22 9 C19.8 11.4 17.7 12.6 16 12.6 C14.3 12.6 12.2 11.4 10 9" });
      withAccent(svg, "circle", { cx: 16, cy: 9, r: 1.2 });
    }
  }
}

function drawStyleLegendIcon(svg, parsed) {
  const target = String(parsed.target || "").trim().toLowerCase();
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();

  withStroke(svg, "rect", { x: 6.5, y: 7.5, width: 19, height: 17, rx: 2.2 });
  withStroke(svg, "line", { x1: 14.5, y1: 12.8, x2: 22, y2: 12.8 });
  withStroke(svg, "line", { x1: 14.5, y1: 18.8, x2: 22, y2: 18.8 });

  if (target === "size") {
    withAccent(svg, "circle", { cx: 10.5, cy: 12.8, r: 1.4 });
    withAccent(svg, "circle", { cx: 10.5, cy: 18.8, r: 2.1 });
  } else if (target === "shape") {
    withAccent(svg, "circle", { cx: 10.5, cy: 12.8, r: 1.5 });
    withAccent(svg, "polygon", { points: "10.5,16.6 8.7,20 12.3,20" });
  } else if (target === "opacity") {
    withAccent(svg, "rect", { x: 9, y: 11.1, width: 3, height: 3.4, rx: 0.6, opacity: 0.45 });
    withAccent(svg, "rect", { x: 9, y: 17.1, width: 3, height: 3.4, rx: 0.6, opacity: 0.9 });
  } else if (target === "strokewidth" || target === "stroke_width") {
    withStroke(svg, "line", { x1: 8.6, y1: 12.8, x2: 12.4, y2: 12.8, "stroke-width": 1.2 });
    withStroke(svg, "line", { x1: 8.6, y1: 18.8, x2: 12.4, y2: 18.8, "stroke-width": 2.4 });
  } else {
    withAccent(svg, "rect", { x: 9, y: 11, width: 3.5, height: 3.5, rx: 0.7 });
    withMuted(svg, "rect", { x: 9, y: 17, width: 3.5, height: 3.5, rx: 0.7 });
  }

  if (bundle === "layout") {
    withStroke(svg, "line", { x1: 6.5, y1: 26.2, x2: 17.5, y2: 26.2 });
    withStroke(svg, "polyline", { points: "7.7,24.7 6.5,26.2 7.7,27.7" });
    withStroke(svg, "polyline", { points: "16.3,24.7 17.5,26.2 16.3,27.7" });
  } else if (bundle === "label_style") {
    const text = svgEl("text", { class: "badge-text", x: 24.5, y: 27, "font-size": 5.8 });
    text.textContent = "A";
    svg.appendChild(text);
  } else if (bundle === "label_layout") {
    withStroke(svg, "line", { x1: 19.8, y1: 24.2, x2: 27.5, y2: 24.2 });
    withStroke(svg, "line", { x1: 19.8, y1: 26.7, x2: 25.5, y2: 26.7 });
  } else if (bundle === "title_style") {
    drawTitleGlyph(svg, 19.8, 23.2, 7.2, 4.5);
    drawSparkle(svg, 27.2, 22.2, 1.4);
  } else if (bundle === "title_layout") {
    drawTitleGlyph(svg, 19.8, 23.2, 7.2, 4.5);
  } else if (bundle === "symbol_style") {
    withStroke(svg, "rect", { x: 20, y: 23, width: 7.2, height: 4.8, rx: 0.9 });
    withAccent(svg, "rect", { x: 22.3, y: 24.2, width: 2.6, height: 2.4, rx: 0.5 });
  } else if (bundle === "symbol_line") {
    withStroke(svg, "line", { x1: 19.8, y1: 25.6, x2: 27.6, y2: 25.6, "stroke-dasharray": "2.8 2.2" });
  } else if (bundle === "gradient") {
    withMuted(svg, "rect", { x: 19.8, y: 23.3, width: 7.8, height: 4.6, rx: 0.9, opacity: 0.42 });
    withAccent(svg, "rect", { x: 24.2, y: 23.3, width: 3.4, height: 4.6, rx: 0.9, opacity: 0.75 });
  }
}

function drawStyleTitleAddIcon(svg, parsed) {
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();
  drawTitleGlyph(svg, 8, 8, 16, 14);

  if (bundle === "layout") {
    withStroke(svg, "line", { x1: 8, y1: 24, x2: 24, y2: 24 });
    withStroke(svg, "line", { x1: 10.5, y1: 27, x2: 21.5, y2: 27 });
    return;
  }

  if (bundle === "title_style" || bundle === "subtitle_style") {
    drawSparkle(svg, 25, 8, 1.6);
  }
}

function drawStyleTitleConfigIcon(svg, parsed) {
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();
  drawTitleGlyph(svg, 8, 8, 16, 14);

  if (bundle === "layout") {
    withStroke(svg, "line", { x1: 8, y1: 24, x2: 24, y2: 24 });
    withStroke(svg, "line", { x1: 10.5, y1: 27, x2: 21.5, y2: 27 });
    return;
  }
  drawSparkle(svg, 25, 8, 1.8);
}

function drawStyleCoordIcon(svg, parsed) {
  const target = String(parsed.target || "").trim().toLowerCase();
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();

  if (target === "layout") {
    withStroke(svg, "rect", { x: 6.5, y: 8, width: 19, height: 16, rx: 2.2 });
    withStroke(svg, "line", { x1: 16, y1: 8, x2: 16, y2: 24 });
    withStroke(svg, "line", { x1: 6.5, y1: 16, x2: 25.5, y2: 16 });
  } else if (target === "projection") {
    withStroke(svg, "circle", { cx: 16, cy: 16, r: 10 });
    withStroke(svg, "ellipse", { cx: 16, cy: 16, rx: 10, ry: 4.5 });
    withStroke(svg, "line", { x1: 16, y1: 6, x2: 16, y2: 26 });
  } else {
    withStroke(svg, "rect", { x: 6.5, y: 8, width: 19, height: 16, rx: 2.2 });
  }

  if (bundle === "size") {
    withStroke(svg, "line", { x1: 9, y1: 27, x2: 23, y2: 27 });
    withStroke(svg, "polyline", { points: "10.8,25.6 9,27 10.8,28.4" });
    withStroke(svg, "polyline", { points: "21.2,25.6 23,27 21.2,28.4" });
  } else if (bundle === "stroke") {
    withStroke(svg, "line", { x1: 7, y1: 27, x2: 25, y2: 27, "stroke-width": 2.6 });
  } else if (bundle === "paint") {
    withAccent(svg, "rect", { x: 20.8, y: 21.2, width: 6.2, height: 6.2, rx: 1.2 });
  } else if (bundle === "axes") {
    withStroke(svg, "line", { x1: 6, y1: 27, x2: 26, y2: 27 });
    withStroke(svg, "line", { x1: 16, y1: 24, x2: 16, y2: 30 });
  }
}

function drawStyleMarkGlyph(svg, token) {
  switch (token) {
    case "bar":
      withStroke(svg, "line", { x1: 7, y1: 25.5, x2: 25, y2: 25.5 });
      withAccent(svg, "rect", { x: 8.5, y: 17.5, width: 4, height: 8, rx: 0.9 });
      withAccent(svg, "rect", { x: 14, y: 13, width: 4, height: 12.5, rx: 0.9 });
      withAccent(svg, "rect", { x: 19.5, y: 9, width: 4, height: 16.5, rx: 0.9 });
      return;
    case "line":
      withStroke(svg, "polyline", { points: "6,22 12,16 18,18 26,10" });
      return;
    case "trail":
      withStroke(svg, "polyline", { points: "6,22 12,16 18,18 26,10", "stroke-width": 2.8 });
      return;
    case "point":
    case "circle":
      withAccent(svg, "circle", { cx: 9, cy: 21.5, r: 1.9 });
      withAccent(svg, "circle", { cx: 14.5, cy: 15.5, r: 2.4 });
      withAccent(svg, "circle", { cx: 22.5, cy: 10, r: 3 });
      return;
    case "square":
    case "rect":
      withAccent(svg, "rect", { x: 8, y: 18, width: 4, height: 4, rx: 0.7 });
      withAccent(svg, "rect", { x: 13.5, y: 13.5, width: 5, height: 5, rx: 0.7 });
      withAccent(svg, "rect", { x: 20, y: 8.5, width: 6, height: 6, rx: 0.8 });
      return;
    case "area":
      withStroke(svg, "line", { x1: 6, y1: 24, x2: 26, y2: 24 });
      withAccent(svg, "path", { d: "M6 24 C9 20 12 12 16 13 C20 14 23 19 26 24 Z" });
      return;
    case "arc":
      withAccent(svg, "path", { d: "M16 16 L16 6 A10 10 0 0 1 25.3 20.7 Z" });
      withStroke(svg, "circle", { cx: 16, cy: 16, r: 10 });
      return;
    case "text":
      drawTitleGlyph(svg, 9, 9, 14, 13);
      return;
    default:
      withAccent(svg, "polygon", { points: "16,8 24,16 16,24 8,16" });
  }
}

function drawStyleMarkFamilyIcon(svg, parsed) {
  const target = String(parsed.target || "").trim().toLowerCase();
  const bundle = String(parsed.bundleOrProperty || "").trim().toLowerCase();
  drawStyleMarkGlyph(svg, target);

  if (bundle === "paint") {
    withAccent(svg, "circle", { cx: 25.2, cy: 7.8, r: 1.8 });
  } else if (bundle === "stroke") {
    withStroke(svg, "line", { x1: 6.5, y1: 27, x2: 25.5, y2: 27, "stroke-dasharray": "3 2" });
  } else if (bundle === "typography") {
    const text = svgEl("text", { class: "badge-text", x: 24.6, y: 8.4, "font-size": 6.2 });
    text.textContent = "A";
    svg.appendChild(text);
  } else if (bundle === "layout") {
    withStroke(svg, "line", { x1: 22.2, y1: 7, x2: 27.2, y2: 7 });
    withStroke(svg, "line", { x1: 22.2, y1: 7, x2: 22.2, y2: 12 });
    withStroke(svg, "polyline", { points: "25.5,5.6 27.2,7 25.5,8.4" });
    withStroke(svg, "polyline", { points: "20.8,10.3 22.2,12 23.6,10.3" });
  }
}

function drawStyleAnnotationIcon(svg, parsed) {
  const target = String(parsed.target || "").trim().toLowerCase();
  withStroke(svg, "rect", { x: 6.5, y: 8, width: 19, height: 13.8, rx: 2.2 });
  withStroke(svg, "path", { d: "M11.8 21.8 L10 25.8 L14.8 21.8" });

  if (target.includes("text") || target.includes("label")) {
    drawTitleGlyph(svg, 11.2, 11, 9.2, 7.2);
    return;
  }
  if (target.includes("line") || target.includes("rule")) {
    withStroke(svg, "line", { x1: 9.5, y1: 18, x2: 23, y2: 11.8 });
    return;
  }
  if (target.includes("point")) {
    withAccent(svg, "circle", { cx: 16, cy: 14.5, r: 2 });
    return;
  }
  withStroke(svg, "line", { x1: 11, y1: 14.7, x2: 21, y2: 14.7 });
}

function drawStyleIcon(svg, parsed) {
  const family = String(parsed.family || "");
  if (family === "style.scale") {
    drawStyleScaleIcon(svg, parsed);
    return;
  }
  if (family === "style.axis") {
    drawStyleAxisIcon(svg, parsed);
    return;
  }
  if (family === "style.legend") {
    drawStyleLegendIcon(svg, parsed);
    return;
  }
  if (family === "style.title.add") {
    drawStyleTitleAddIcon(svg, parsed);
    return;
  }
  if (family === "style.title.config") {
    drawStyleTitleConfigIcon(svg, parsed);
    return;
  }
  if (family === "style.coord") {
    drawStyleCoordIcon(svg, parsed);
    return;
  }
  if (family === "style.mark" || family === "style.style") {
    drawStyleMarkFamilyIcon(svg, parsed);
    return;
  }
  if (family === "style.annotation") {
    drawStyleAnnotationIcon(svg, parsed);
    return;
  }
  withStroke(svg, "rect", { x: 7, y: 7, width: 18, height: 18, rx: 3 });
}

function drawUnknownIcon(svg) {
  withStroke(svg, "rect", { x: 6.5, y: 6.5, width: 19, height: 19, rx: 3.5 });
  withAccent(svg, "circle", { cx: 16, cy: 16, r: 2.3 });
}

function signatureForParsed(parsed) {
  const family = String(parsed.family || "unknown");
  const target = String(parsed.target || "").toLowerCase();
  const bundle = String(parsed.bundleOrProperty || "").toLowerCase();
  return `${family}|${target}|${bundle}`;
}

function collisionIndexFor(parsed) {
  const row = String(parsed.rowGroup || "refine");
  const signature = signatureForParsed(parsed);
  const bucketKey = `${row}|${signature}`;
  if (!collisionRegistry.has(bucketKey)) {
    collisionRegistry.set(bucketKey, new Map());
  }
  const bucket = collisionRegistry.get(bucketKey);
  const canonical = String(parsed.canonicalId || "");
  if (bucket.has(canonical)) return Number(bucket.get(canonical) || 0);
  const next = bucket.size;
  bucket.set(canonical, next);
  return next;
}

function drawCollisionNotch(svg, parsed, collisionIndex) {
  if (collisionIndex <= 0) return;
  const seed = hash32(`${parsed.canonicalId}|${collisionIndex}`);
  const slots = [
    [4, 4], [9, 4], [14, 4], [19, 4], [24, 4],
    [28, 8], [28, 13], [28, 18], [28, 23],
    [24, 28], [19, 28], [14, 28], [9, 28], [4, 28],
    [4, 23], [4, 18], [4, 13], [4, 8],
  ];
  const markerCount = 1 + Math.min(2, collisionIndex);
  const used = new Set();
  for (let i = 0; i < markerCount; i += 1) {
    let idx = Number((seed >>> (i * 6)) % slots.length);
    while (used.has(idx)) {
      idx = (idx + 5) % slots.length;
    }
    used.add(idx);
    const [cx, cy] = slots[idx];
    if (((seed >>> (i + 12)) & 1) === 0) {
      withMuted(svg, "circle", { cx, cy, r: 1.1 });
    } else {
      withMuted(svg, "rect", { x: cx - 1, y: cy - 1, width: 2, height: 2, rx: 0.4 });
    }
  }
}

function drawActionIcon(svg, parsed) {
  if (parsed.rowGroup === "encoding") {
    if (parsed.family === "encode.position") {
      drawEncodingPositionIcon(svg, parsed.target);
      return;
    }
    if (parsed.family === "encode.property") {
      drawEncodingPropertyIcon(svg, parsed.target);
      return;
    }
    if (parsed.family === "encode.facet") {
      drawEncodingFacetIcon(svg);
      return;
    }
    drawUnknownIcon(svg);
    return;
  }

  if (parsed.rowGroup === "refine") {
    if (parsed.family === "transform") {
      drawTransformIcon(svg, parsed.target);
      return;
    }
    drawUnknownIcon(svg);
    return;
  }

  if (parsed.rowGroup === "style") {
    drawStyleIcon(svg, parsed);
    return;
  }

  drawUnknownIcon(svg);
}

function createActionIcon(actionUnitId, options = {}) {
  const kind = String(options.kind || "card").trim().toLowerCase() === "chip" ? "chip" : "card";
  const parsed = parseAction(actionUnitId, options.rowGroupHint || "");

  const wrap = document.createElement("span");
  wrap.className = kind === "chip" ? "action-chip-icon" : "action-card-icon";
  wrap.setAttribute("aria-hidden", "true");

  const svg = svgEl("svg", {
    class: "action-icon",
    viewBox: "0 0 32 32",
    role: "img",
    focusable: "false",
  });

  drawActionIcon(svg, parsed);
  const collisionIndex = collisionIndexFor(parsed);
  drawCollisionNotch(svg, parsed, collisionIndex);

  wrap.appendChild(svg);
  return wrap;
}

export function createActionCardIcon(actionUnitId, options = {}) {
  return createActionIcon(actionUnitId, { ...options, kind: "card" });
}

export function createActionChipIcon(actionUnitId, options = {}) {
  return createActionIcon(actionUnitId, { ...options, kind: "chip" });
}

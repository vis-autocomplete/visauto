import { svgEl } from "./svg_utils.js";

export function normalizeMarkType(markId) {
  const token = String(markId || "").trim().toLowerCase();
  if (!token) return "";
  if (token.startsWith("mark.add.")) {
    return token.slice("mark.add.".length).trim();
  }
  return token;
}

function buildBarIcon(svg) {
  svg.appendChild(svgEl("line", { class: "stroke", x1: 4, y1: 27, x2: 28, y2: 27 }));
  svg.appendChild(svgEl("rect", { class: "accent-fill", x: 6, y: 18, width: 4, height: 9, rx: 1 }));
  svg.appendChild(svgEl("rect", { class: "accent-fill", x: 13, y: 21, width: 4, height: 6, rx: 1 }));
  svg.appendChild(svgEl("rect", { class: "accent-fill", x: 20, y: 12, width: 4, height: 15, rx: 1 }));
}

function buildPointIcon(svg) {
  const centers = [
    [8, 8],
    [15, 6.5],
    [23, 10],
    [10, 17],
    [18, 18.5],
    [24, 24],
  ];
  centers.forEach(([cx, cy]) => {
    svg.appendChild(svgEl("circle", { class: "stroke", cx, cy, r: 2.1 }));
  });
}

function buildCircleIcon(svg) {
  const centers = [
    [8, 8],
    [15, 6.5],
    [23, 10],
    [10, 17],
    [18, 18.5],
    [24, 24],
  ];
  centers.forEach(([cx, cy]) => {
    svg.appendChild(svgEl("circle", { class: "accent-fill border-strong", cx, cy, r: 2.1 }));
  });
}

function buildLineIcon(svg) {
  svg.appendChild(svgEl("polyline", { class: "stroke", points: "5,22 10.5,16.5 15.5,18.2 21.5,10.5 27,13.5" }));
}

function buildAreaIcon(svg) {
  svg.appendChild(
    svgEl("path", {
      class: "accent-fill",
      d: "M6 26 L6 12 C10 8.5 15 9 20.5 12 C22.2 13 24.1 13.4 26 13 L26 26 Z",
    })
  );
  svg.appendChild(svgEl("line", { class: "stroke", x1: 6, y1: 26, x2: 26, y2: 26 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 6, y1: 12, x2: 6, y2: 26 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 26, y1: 13, x2: 26, y2: 26 }));
  svg.appendChild(svgEl("path", { class: "stroke", d: "M6 12 C10 8.5 15 9 20.5 12 C22.2 13 24.1 13.4 26 13" }));
}

function buildRectIcon(svg) {
  const size = 8;
  const gap = 2;
  const start = 7;
  const positions = [
    [start, start],
    [start + size + gap, start],
    [start, start + size + gap],
    [start + size + gap, start + size + gap],
  ];
  positions.forEach(([x, y]) => {
    svg.appendChild(svgEl("rect", { class: "accent-fill border-strong", x, y, width: size, height: size, rx: 1 }));
  });
}

function buildArcIcon(svg) {
  svg.appendChild(svgEl("circle", { class: "stroke", cx: 16, cy: 16, r: 10 }));
  svg.appendChild(
    svgEl("path", {
      class: "accent-fill",
      d: "M16 16 L16 6 A10 10 0 0 1 25.2 20.1 Z",
    })
  );
}

function buildBoxplotIcon(svg) {
  svg.appendChild(svgEl("line", { class: "stroke", x1: 16, y1: 6, x2: 16, y2: 26 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 11, y1: 8, x2: 21, y2: 8 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 11, y1: 24, x2: 21, y2: 24 }));
  svg.appendChild(svgEl("rect", { class: "accent-fill", x: 11, y: 11, width: 10, height: 10, rx: 1.2 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 11, y1: 16, x2: 21, y2: 16 }));
}

function buildErrorbarIcon(svg) {
  svg.appendChild(svgEl("line", { class: "stroke", x1: 16, y1: 7, x2: 16, y2: 25 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 10, y1: 7, x2: 22, y2: 7 }));
  svg.appendChild(svgEl("line", { class: "stroke", x1: 10, y1: 25, x2: 22, y2: 25 }));
  svg.appendChild(svgEl("circle", { class: "accent-fill", cx: 16, cy: 16, r: 2.5 }));
}

function buildErrorbandIcon(svg) {
  svg.appendChild(
    svgEl("path", {
      class: "accent-fill",
      d: "M5 21 C9 16 13 18 17 14 C20.5 11 23 10.5 27 9.5 L27 14.5 C23 15.5 20 16.2 17 18.5 C13.4 21.2 9.3 20.5 5 25 Z",
    })
  );
  svg.appendChild(svgEl("path", { class: "stroke", d: "M5 23 C9 18 13 19 17 16 C20.5 13.5 23 13 27 12" }));
}

function buildImageIcon(svg) {
  svg.appendChild(svgEl("rect", { class: "stroke", x: 5.5, y: 7, width: 21, height: 18, rx: 2 }));
  svg.appendChild(svgEl("circle", { class: "accent-fill", cx: 21.5, cy: 12, r: 1.8 }));
  svg.appendChild(svgEl("polyline", { class: "stroke", points: "8,22 13,16.5 17,20 19.5,17.5 24,22" }));
}

function buildRuleIcon(svg) {
  svg.appendChild(svgEl("line", { class: "stroke", x1: 4, y1: 16, x2: 28, y2: 16 }));
  svg.appendChild(svgEl("circle", { class: "accent-fill", cx: 16, cy: 16, r: 1.6 }));
}

function buildSquareIcon(svg) {
  const centers = [
    [8, 8],
    [15, 6.5],
    [23, 10],
    [10, 17],
    [18, 18.5],
    [24, 24],
  ];
  centers.forEach(([cx, cy]) => {
    svg.appendChild(svgEl("rect", { class: "accent-fill border-strong", x: cx - 1.8, y: cy - 1.8, width: 3.6, height: 3.6, rx: 0.8 }));
  });
}

function buildTickIcon(svg) {
  const ticks = [
    [7, 24, 7, 12],
    [12, 24, 12, 15],
    [17, 24, 17, 10],
    [22, 24, 22, 14],
    [27, 24, 27, 8],
  ];
  ticks.forEach(([x1, y1, x2, y2]) => {
    svg.appendChild(svgEl("line", { class: "stroke", x1, y1, x2, y2 }));
  });
}

function buildTrailIcon(svg) {
  const segments = [
    ["5,23 11,18", 1.4],
    ["11,18 17,20", 3.8],
    ["17,20 23,12", 2.6],
    ["23,12 27,14", 1.6],
  ];
  segments.forEach(([points, width]) => {
    svg.appendChild(
      svgEl("polyline", {
        class: "stroke",
        points,
        "stroke-width": width,
      })
    );
  });
}

function buildTextIcon(svg) {
  const text = svgEl("text", { class: "icon-text", x: 4, y: 20 });
  text.textContent = "Hello!";
  svg.appendChild(text);
}

function buildGeoshapeIcon(svg) {
  svg.appendChild(
    svgEl("path", {
      class: "stroke",
      d: "M16 4.5 L13 7.5 L14 11 L12 14.5 L13 18.5 L11.5 22.5 L12.8 26 L16 28 L19.2 25.2 L20.2 21 L22 18 L21.2 14 L23.5 10 L20.2 7 L17.2 5.8 Z",
    })
  );
  svg.appendChild(svgEl("circle", { class: "accent-fill", cx: 11.4, cy: 29.2, r: 1.1 }));
}

function buildFallbackIcon(svg) {
  svg.appendChild(svgEl("rect", { class: "stroke", x: 6, y: 6, width: 20, height: 20, rx: 4 }));
  svg.appendChild(svgEl("circle", { class: "accent-fill", cx: 16, cy: 16, r: 2.4 }));
}

export function createMarkCardIcon(markId) {
  const wrap = document.createElement("span");
  wrap.className = "mark-card-icon";
  wrap.setAttribute("aria-hidden", "true");

  const svg = svgEl("svg", {
    viewBox: "0 0 32 32",
    role: "img",
    focusable: "false",
  });

  switch (normalizeMarkType(markId)) {
    case "bar":
      buildBarIcon(svg);
      break;
    case "point":
      buildPointIcon(svg);
      break;
    case "circle":
      buildCircleIcon(svg);
      break;
    case "line":
      buildLineIcon(svg);
      break;
    case "area":
      buildAreaIcon(svg);
      break;
    case "rect":
      buildRectIcon(svg);
      break;
    case "arc":
      buildArcIcon(svg);
      break;
    case "boxplot":
      buildBoxplotIcon(svg);
      break;
    case "errorbar":
      buildErrorbarIcon(svg);
      break;
    case "errorband":
      buildErrorbandIcon(svg);
      break;
    case "image":
      buildImageIcon(svg);
      break;
    case "rule":
      buildRuleIcon(svg);
      break;
    case "square":
      buildSquareIcon(svg);
      break;
    case "tick":
      buildTickIcon(svg);
      break;
    case "trail":
      buildTrailIcon(svg);
      break;
    case "text":
      buildTextIcon(svg);
      break;
    case "geoshape":
      buildGeoshapeIcon(svg);
      break;
    default:
      buildFallbackIcon(svg);
      break;
  }

  wrap.appendChild(svg);
  return wrap;
}

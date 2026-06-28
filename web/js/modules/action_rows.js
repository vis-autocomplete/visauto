import { titleCaseToken, titleCaseWord } from "./common.js";

export const ACTION_ROW_SCOPES = ["encoding_only", "transform_scale_only", "style_only"];
export const ACTION_ROW_SCOPE_SET = new Set(ACTION_ROW_SCOPES);

export const ACTION_ROW_META = {
  transform_scale_only: { label: "Transform", row: "refine", colorLabel: "orange" },
  encoding_only: { label: "Encoding", row: "encoding", colorLabel: "blue" },
  style_only: { label: "Style", row: "style", colorLabel: "green" },
};

const STYLE_ACTION_PREFIXES = [
  "guide.configure.axis.",
  "guide.configure.legend.",
  "guide.add.title.",
  "guide.configure.title.",
  "coord.configure.",
  "mark.configure.",
  "style.configure.",
];

export const ENCODE_MEMBER_PREFIXES = ["encode.map.position.", "encode.map.property.", "encode.map.facet."];
export const ANNOTATION_MEMBER_PREFIX = "guide.add.annotation";

export function normalizeActionRowScope(scope) {
  const raw = String(scope || "").trim().toLowerCase();
  if (ACTION_ROW_SCOPE_SET.has(raw)) return raw;
  return "encoding_only";
}

export function actionRowMeta(scope) {
  const normalized = normalizeActionRowScope(scope);
  return ACTION_ROW_META[normalized] || ACTION_ROW_META.encoding_only;
}

export function actionRowLabel(scope) {
  return actionRowMeta(scope).label;
}

function isStyleActionId(actionId) {
  const id = String(actionId || "");
  if (!id) return false;
  return STYLE_ACTION_PREFIXES.some((prefix) => id.startsWith(prefix));
}

export function actionRowForMember(actionId) {
  const id = String(actionId || "").trim();
  if (!id) return "refine";
  if (isStyleActionId(id)) return "style";
  if (ENCODE_MEMBER_PREFIXES.some((prefix) => id.startsWith(prefix))) return "encoding";
  return "refine";
}

function actionRowForMembers(members) {
  const tokens = Array.isArray(members) ? members : [];
  if (tokens.length === 0) return "encoding";
  const rows = new Set(tokens.map((member) => actionRowForMember(member)));
  if (rows.size === 1 && rows.has("style")) return "style";
  if (rows.size === 1 && rows.has("encoding")) return "encoding";
  return "refine";
}

function actionRowForOption(option) {
  const rowToken = String(option && option.action_row ? option.action_row : "").trim().toLowerCase();
  if (rowToken === "encoding" || rowToken === "refine" || rowToken === "style") return rowToken;
  return actionRowForMembers(option && option.members);
}

export function actionRowClassForOption(option) {
  return `row-${actionRowForOption(option)}`;
}

export function actionRowForHistoryEntry(entry) {
  const members = Array.isArray(entry && entry.committed_members) ? entry.committed_members : [];
  if (members.length > 0) return actionRowForMembers(members);
  const optionId = String(entry && entry.committed_option_id ? entry.committed_option_id : "").trim();
  if (!optionId || optionId.startsWith("mark.add.")) return "encoding";
  return actionRowForMember(optionId);
}

export function actionLabel(unitId) {
  const rawId = String(unitId || "");
  const id =
    /^guide\.configure\.legend\.[^.]+\.(title_style|layout)$/i.test(rawId) ||
    /^guide\.configure\.legend\.(title_style|layout)$/i.test(rawId)
      ? `guide.configure.legend.${String(rawId.split(".").pop() || "").trim().toLowerCase()}`
      : rawId;
  if (!id) return "";
  if (id.startsWith("mark.add.")) {
    return `Select ${titleCaseWord(id.split(".").pop())} mark`;
  }
  if (id.startsWith("encode.map.position.")) {
    const channel = id.split(".").pop();
    return `Configure ${channel} channel`;
  }
  if (id.startsWith("encode.map.property.")) {
    const channel = id.split(".").pop();
    return `Configure ${channel} channel`;
  }
  if (id.startsWith("encode.map.facet.")) {
    return "Split view by facet";
  }
  if (id.startsWith("scale.configure.")) {
    const parts = id.split(".");
    const target = parts[2] || "";
    const prop = parts.slice(3).join(".");
    if (prop) {
      const bundleLabel = {
        type: "Type",
        domain: "Domain",
        zero: "Include Zero",
        range: "Range",
        behavior: "Behavior",
        palette: "Palette",
        axes: "Axis Resolve",
        clip: "Clip",
      }[prop] || titleCaseToken(prop);
      return `Configure ${titleCaseToken(target)} scale ${bundleLabel}`;
    }
    return `Configure ${titleCaseToken(target)} scale`;
  }
  if (id.startsWith("guide.configure.axis.")) {
    const parts = id.split(".");
    const target = parts[3] || "";
    const prop = parts.slice(4).join(".");
    if (prop) {
      const bundleLabel = {
        visibility: "Visibility",
        formatting: "Formatting",
        label_style: "Label Style",
        label_layout: "Label Layout",
        title_style: "Title Style",
        title_layout: "Title Layout",
        line_style: "Line Style",
      }[prop] || titleCaseToken(prop);
      return `Configure ${titleCaseToken(target)} axis ${bundleLabel}`;
    }
    return `Configure ${titleCaseToken(target)} axis`;
  }
  if (id.startsWith("guide.configure.legend.")) {
    const parts = id.split(".");
    const isGlobalLegendBundle = parts.length === 4;
    const target = isGlobalLegendBundle ? "" : parts[3] || "";
    const prop = isGlobalLegendBundle ? parts[3] || "" : parts.slice(4).join(".");
    if (prop) {
      const bundleLabel = {
        layout: "Layout",
        label_style: "Label Style",
        label_layout: "Label Layout",
        title_style: "Title Style",
        title_layout: "Title Layout",
        symbol_style: "Symbol Style",
        symbol_line: "Symbol Line",
        gradient: "Gradient",
      }[prop] || titleCaseToken(prop);
      if (!target) return `Configure legend ${bundleLabel}`;
      return `Configure ${titleCaseToken(target)} legend ${bundleLabel}`;
    }
    if (!target) return "Configure legend";
    return `Configure ${titleCaseToken(target)} legend`;
  }
  if (id.startsWith("guide.add.title.")) {
    const rawProp = id.split(".").slice(3).join(".");
    const prop = rawProp === "text" ? "title" : rawProp;
    return `Set chart ${titleCaseToken(prop)}`;
  }
  if (id.startsWith("guide.add.annotation.")) {
    const kind = id.split(".").pop();
    return `Add ${titleCaseWord(kind)} annotation`;
  }
  if (id.startsWith("guide.configure.title.")) {
    const prop = id.split(".").slice(3).join(".");
    return `Configure title ${titleCaseToken(prop)}`;
  }
  if (id.startsWith("mark.configure.")) {
    const parts = id.split(".");
    const target = parts[2] || "";
    const prop = parts.slice(3).join(".");
    return `Configure ${titleCaseToken(target)} mark ${titleCaseToken(prop)}`;
  }
  if (id.startsWith("style.configure.")) {
    const parts = id.split(".");
    const target = parts[2] || "";
    const prop = parts.slice(3).join(".");
    return `Configure style ${titleCaseToken(target)} ${titleCaseToken(prop)}`;
  }
  if (id.startsWith("coord.configure.")) {
    const parts = id.split(".");
    const target = parts[2] || "";
    const prop = parts.slice(3).join(".");
    if (target === "view" && prop === "stroke") {
      return "Configure View Border";
    }
    if (prop) return `Configure ${titleCaseToken(target)} ${titleCaseToken(prop)}`;
    return `Configure ${titleCaseToken(target)} coordinate behavior`;
  }
  if (id.startsWith("transform.apply.")) {
    const op = id.split(".").pop();
    return `Apply ${titleCaseWord(op)} transform`;
  }
  if (id.startsWith("dataset.type.")) {
    return `Dataset type: ${titleCaseWord(id.split(".").pop())}`;
  }
  return id;
}

export function optionSecondaryLine(option) {
  const parts = [];
  const members = Array.isArray(option.members) ? option.members : [];
  if (members.length > 0) {
    parts.push(`actions: ${members.join(", ")}`);
  }
  const preCount = Array.isArray(option.precondition_errors) ? option.precondition_errors.length : 0;
  const finCount = Array.isArray(option.finalization_errors) ? option.finalization_errors.length : 0;
  if (preCount > 0) {
    parts.push(`preconditions: ${preCount}`);
  }
  if (finCount > 0) {
    parts.push(`finalization: ${finCount}`);
  }
  return parts.join(" | ");
}

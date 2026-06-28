import { createLocalEncodingSemanticPreview } from "../local_encoding_semantic.js";
import { createLocalPreviewCore } from "../local_preview_core.js";
import { createLocalPreviewSupport } from "../local_preview_support.js";
import { clearUnifiedAxisTitle, firstUnifiedAxisTitle, normalizeMergedAxisTitles, setUnifiedAxisTitle } from "../axis_title_merge.js";
import {
  SUPPORTED_TRANSFORM_SEMANTIC_KEYS,
  WINDOW_PROFILE_NEEDS_SOURCE,
  filterPendingContext,
  applyTransformSemanticPendingLocal,
  applyAggregateTargetChannelLocal,
  windowProfileFromStep,
  windowTargetChannelForAlias,
  windowSpanFromStep,
  windowOffsetFromStep,
  windowBucketsFromStep,
  normalizeRegressionMethod,
  regressionOrderFromStep,
} from "../transform_runtime_core.js";
import {
  buildRegressionOverlayTracks,
  regressionGroupingChoices,
  containsRegressionTransform,
  isRegressionOverlayOption,
} from "./regression_overlay_core.js";
import { recommendNextRuntime } from "./recommender_core.js";
import { materializeOptionsRuntime } from "./materialize_core.js";
import {
  createLocalSessionStore,
  createSessionLocal,
  selectColumnsLocal,
  setRecommendationModeLocal,
  recommendMarksLocal,
  selectMarkLocal,
  addMarkLocal,
  setActiveTrackLocal,
  validateOptionLocal,
  commitOptionLocal,
  jumpHistoryLocal,
  getStateLocal,
  exportSnapshotLocal,
  importSnapshotLocal,
  buildDebugSnapshot,
} from "./session_state_core.js";

const workerState = {
  bootstrapped: false,
  bootstrapPayload: null,
  graphIndex: null,
  sessionStore: createLocalSessionStore(),
  optionCache: new Map(),
  optionPayloadCache: new Map(),
  recommendationCache: new Map(),
  toggleDryRunCache: new Map(),
};
workerState.sessionStore.optionCache = workerState.optionCache;
workerState.sessionStore.optionPayloadCache = workerState.optionPayloadCache;
workerState.sessionStore.recommendationCache = workerState.recommendationCache;
workerState.sessionStore.toggleDryRunCache = workerState.toggleDryRunCache;

function ok(id, result) {
  self.postMessage({ id, ok: true, result });
}

function fail(id, error) {
  self.postMessage({ id, ok: false, error: String(error || "unknown_worker_error") });
}

function unsupported(cmd, reason = "command_not_implemented") {
  return {
    unsupported: true,
    command: String(cmd || ""),
    reason: String(reason || "unsupported"),
  };
}

function cloneValue(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function parseJsonPointer(pointer) {
  const token = String(pointer || "");
  if (!token.startsWith("/")) return null;
  if (token === "/") return [];
  return token
    .slice(1)
    .split("/")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
}

function encodeJsonPointerToken(token) {
  return String(token == null ? "" : token).replaceAll("~", "~0").replaceAll("/", "~1");
}

function buildJsonPointer(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return "/";
  return `/${tokens.map((segment) => encodeJsonPointerToken(segment)).join("/")}`;
}

function getJsonPointerValue(root, pointer) {
  const tokens = parseJsonPointer(pointer);
  if (!Array.isArray(tokens)) return undefined;
  let current = root;
  for (let index = 0; index < tokens.length; index += 1) {
    if (current == null) return undefined;
    const key = tokens[index];
    if (Array.isArray(current)) {
      const numericKey = Number(key);
      if (!Number.isInteger(numericKey) || numericKey < 0) return undefined;
      current = current[numericKey];
      continue;
    }
    if (typeof current !== "object") return undefined;
    current = current[key];
  }
  return current;
}

function setJsonPointerValue(root, pointer, value) {
  const tokens = parseJsonPointer(pointer);
  if (!Array.isArray(tokens) || tokens.length === 0) return false;
  let current = root;
  for (let index = 0; index < tokens.length - 1; index += 1) {
    const key = tokens[index];
    const nextKey = tokens[index + 1];
    if (Array.isArray(current)) {
      const numericKey = Number(key);
      if (!Number.isInteger(numericKey) || numericKey < 0) return false;
      if (current[numericKey] === undefined || current[numericKey] === null) {
        const initAsArray = Number.isInteger(Number(nextKey));
        current[numericKey] = initAsArray ? [] : {};
      }
      current = current[numericKey];
      continue;
    }
    if (!current || typeof current !== "object") return false;
    if (current[key] === undefined || current[key] === null) {
      const initAsArray = Number.isInteger(Number(nextKey));
      current[key] = initAsArray ? [] : {};
    }
    current = current[key];
  }
  const tail = tokens[tokens.length - 1];
  if (Array.isArray(current)) {
    const numericTail = Number(tail);
    if (!Number.isInteger(numericTail) || numericTail < 0) return false;
    current[numericTail] = value;
    return true;
  }
  if (!current || typeof current !== "object") return false;
  current[tail] = value;
  return true;
}

const fixedPropertyChannels = new Set([
  "color",
  "fill",
  "stroke",
  "size",
  "opacity",
  "fillOpacity",
  "shape",
  "strokeWidth",
  "strokeDash",
  "radius",
  "radius2",
]);
const locallyResolvableEncodingSemanticKeys = new Set([
  "encode_transform_mode",
  "encode_aggregate_op",
  "encode_bin_maxbins",
  "encode_dual_bin_color_mode",
  "encode_bar_color_layout",
  "encode_area_color_stack",
  "encode_theta_stack_mode",
  "encode_property_value_source",
  "encode_property_fixed_value",
  "encode_property_image_height",
  "encode_property_image_width",
  "encode_property_image_size_sync",
]);

const supportedEncodingSemanticContextKeys = new Set([
  "encode_transform_mode",
  "encode_aggregate_op",
  "encode_bin_maxbins",
  "encode_property_value_source",
  "encode_property_fixed_value",
  "encode_dual_bin_color_mode",
  "encode_bar_color_layout",
  "encode_area_color_stack",
  "encode_theta_stack_mode",
  "encode_property_image_height",
  "encode_property_image_width",
  "encode_property_image_size_sync",
]);

const supportedScaleSemanticKeys = new Set([
  "scale_resolve_x",
  "scale_resolve_y",
  "scale_type",
  "scale_domain_min",
  "scale_domain_max",
  "scale_domain_mode",
  "scale_domain_categories",
  "scale_range_min",
  "scale_range_max",
  "scale_reverse",
  "scale_nice",
  "scale_zero",
  "scale_clamp",
  "scale_scheme",
  "scale_interpolate",
  "scale_base",
  "scale_exponent",
  "scale_constant",
]);

const supportedTransformSemanticKeys = SUPPORTED_TRANSFORM_SEMANTIC_KEYS;

const supportedFacetSemanticKeys = new Set([
  "facet_layout_mode",
  "facet_field",
  "facet_grid_columns",
]);

function pendingEffectiveValue(pending) {
  if (!pending || typeof pending !== "object") return undefined;
  if (pending.resolved_value !== undefined && pending.resolved_value !== null) {
    return pending.resolved_value;
  }
  if (pending.default_value !== undefined && pending.default_value !== null) {
    return pending.default_value;
  }
  return undefined;
}

function pendingInputsForAction(optionLike, actionUnitId) {
  const actionToken = String(actionUnitId || "").trim();
  if (!actionToken) return [];
  const pendingInputs = Array.isArray(optionLike && optionLike.pending_inputs) ? optionLike.pending_inputs : [];
  return pendingInputs.filter(
    (item) =>
      item &&
      typeof item === "object" &&
      String(item.action_unit_id || "").trim() === actionToken
  );
}

function encodingSemanticPendingForAction(optionLike, actionUnitId, semanticKey) {
  const actionToken = String(actionUnitId || "").trim();
  const semanticToken = String(semanticKey || "").trim().toLowerCase();
  if (!actionToken || !semanticToken) return null;
  return pendingInputsForAction(optionLike, actionToken).find((item) => {
    if (!item || typeof item !== "object") return false;
    const applyMode = String(item.apply_mode || "").trim().toLowerCase();
    const key = String(item.semantic_key || "").trim().toLowerCase();
    return applyMode === "encoding_semantic" && key === semanticToken;
  }) || null;
}

function localEncodingSemanticValue(optionLike, actionUnitId, semanticKey, fallbackValue) {
  const semanticToken = String(semanticKey || "").trim();
  const semanticPending = encodingSemanticPendingForAction(optionLike, actionUnitId, semanticToken);
  const raw = pendingEffectiveValue(semanticPending);
  if (raw === undefined || raw === null || raw === "") return fallbackValue;
  return raw;
}

function localFieldMappingValue(optionLike, actionUnitId, fallbackValue) {
  const fieldPending = pendingInputsForAction(optionLike, actionUnitId).find((item) => {
    const kindToken = String(item && item.kind ? item.kind : "").trim().toLowerCase();
    const modeToken = String(item && item.apply_mode ? item.apply_mode : "json_pointer").trim().toLowerCase();
    return kindToken === "field_mapping" && modeToken === "json_pointer";
  });
  const raw = pendingEffectiveValue(fieldPending);
  const token = String(raw || "").trim();
  if (!token) return fallbackValue;
  return token;
}

function vegaLiteTypeFromInferred(inferredType) {
  const token = String(inferredType || "").trim().toLowerCase();
  if (token === "numeric" || token === "quantitative" || token === "number") {
    return "quantitative";
  }
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") {
    return "temporal";
  }
  if (token === "ordinal") return "ordinal";
  return "nominal";
}

function inferColumnTypeFromDatasetColumns(datasetColumns, fieldName) {
  const targetField = String(fieldName || "").trim();
  if (!targetField) return "nominal";
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  const match = columns.find((item) => item && typeof item === "object" && String(item.name || "").trim() === targetField);
  if (!match || typeof match !== "object") return "nominal";
  const token = String(match.inferred_type || match.type || "").trim().toLowerCase();
  if (!token) return "nominal";
  if (token === "numeric" || token === "quantitative" || token === "number" || token === "integer" || token === "int" || token === "float" || token === "double") {
    return "numeric";
  }
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") {
    return "temporal";
  }
  if (token === "ordinal") return "ordinal";
  return "nominal";
}

function syncAxisScaleNiceDefault(channelDef, channel, vegaType) {
  const channelToken = String(channel || "").trim().toLowerCase();
  if (channelToken !== "x" && channelToken !== "y") return;
  if (!channelDef || typeof channelDef !== "object") return;
  const typeToken = String(vegaType || "").trim().toLowerCase();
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

function encodePropertyChannelFromActionId(actionUnitId) {
  const id = String(actionUnitId || "").trim();
  if (!id.startsWith("encode.map.property.")) return null;
  const channel = String(id.split(".").pop() || "").trim();
  return channel || null;
}

function encodePropertyFixedChannelFromActionId(actionUnitId) {
  const propertyChannel = encodePropertyChannelFromActionId(actionUnitId);
  if (propertyChannel && fixedPropertyChannels.has(propertyChannel)) return propertyChannel;
  const id = String(actionUnitId || "").trim();
  if (id.startsWith("encode.map.position.")) {
    const channel = String(id.split(".").pop() || "").trim();
    if (fixedPropertyChannels.has(channel)) return channel;
  }
  return null;
}

function encodeChannelFromActionId(actionUnitId) {
  const id = String(actionUnitId || "").trim();
  if (!id.startsWith("encode.map.")) return null;
  if (id.startsWith("encode.map.position.")) {
    const channel = String(id.split(".").pop() || "").trim();
    return channel || null;
  }
  const propertyChannel = encodePropertyChannelFromActionId(id);
  if (propertyChannel) return propertyChannel;
  return null;
}

function normalizeEncodePropertyValueSource(raw, fallback = "variable") {
  const token = String(raw || "").trim().toLowerCase();
  if (token === "variable" || token === "fixed" || token === "count") return token;
  if (fallback === "fixed" || fallback === "count") return fallback;
  return "variable";
}

function encodeActionTargetChannel(actionUnitId) {
  const id = String(actionUnitId || "").trim();
  if (id.startsWith("encode.map.property.")) {
    return String(id.split(".").pop() || "").trim();
  }
  if (id.startsWith("encode.map.position.")) {
    return String(id.split(".").pop() || "").trim();
  }
  return "";
}

function isFixedPropertyMemberAction(actionUnitId) {
  const channel = encodeActionTargetChannel(actionUnitId);
  return Boolean(channel && fixedPropertyChannels.has(channel));
}

function refreshEncodePropertyPendingRequirements(pendingInputs) {
  const pendingList = Array.isArray(pendingInputs) ? pendingInputs : [];
  const membersToConsider = new Set();
  pendingList.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const actionId = String(item.action_unit_id || "").trim();
    if (!actionId) return;
    if (isFixedPropertyMemberAction(actionId)) {
      membersToConsider.add(actionId);
    }
  });

  membersToConsider.forEach((member) => {
    const memberPending = pendingList.filter(
      (item) => item && typeof item === "object" && String(item.action_unit_id || "").trim() === member
    );
    const sourcePending = memberPending.find(
      (item) =>
        String(item.apply_mode || "").trim() === "encoding_semantic" &&
        String(item.semantic_key || "").trim() === "encode_property_value_source"
    );
    const sourceMode = normalizeEncodePropertyValueSource(pendingEffectiveValue(sourcePending), "variable");
    const transformModePending = memberPending.find(
      (item) =>
        String(item.apply_mode || "").trim() === "encoding_semantic" &&
        String(item.semantic_key || "").trim() === "encode_transform_mode"
    );
    let transformMode = String(pendingEffectiveValue(transformModePending) || "raw").trim().toLowerCase();
    if (transformMode !== "raw" && transformMode !== "aggregate" && transformMode !== "bin") {
      transformMode = "raw";
    }

    memberPending.forEach((item) => {
      const applyMode = String(item.apply_mode || "").trim();
      const semanticKey = String(item.semantic_key || "").trim();
      const kind = String(item.kind || "").trim().toLowerCase();

      if (applyMode === "encoding_semantic" && semanticKey === "encode_property_value_source") {
        item.required = false;
        return;
      }
      if (kind === "field_mapping" && (applyMode === "" || applyMode === "json_pointer")) {
        item.required = sourceMode === "variable";
        return;
      }
      if (kind === "palette_select") {
        item.required = sourceMode === "variable" || sourceMode === "count";
        return;
      }
      if (applyMode === "encoding_semantic" && semanticKey === "encode_property_fixed_value") {
        item.required = sourceMode === "fixed";
        return;
      }
      if (applyMode === "encoding_semantic" && semanticKey === "encode_transform_mode") {
        item.required = sourceMode === "variable";
        return;
      }
      if (applyMode === "encoding_semantic" && semanticKey === "encode_aggregate_op") {
        item.required = sourceMode === "variable" && transformMode === "aggregate";
        return;
      }
      if (
        applyMode === "encoding_semantic" &&
        (semanticKey === "encode_bin_maxbins" || semanticKey === "encode_dual_bin_color_mode")
      ) {
        item.required = sourceMode === "variable" && transformMode === "bin";
        return;
      }
      if (applyMode === "encoding_semantic" && semanticKey === "encode_bar_color_layout") {
        item.required = sourceMode === "variable";
      }
      if (applyMode === "encoding_semantic" && semanticKey === "encode_area_color_stack") {
        item.required = sourceMode === "variable";
      }
    });
  });
}

function axisTitleEnabledValue(item, fallback = true) {
  const token = pendingEffectiveValue(item);
  if (typeof token === "boolean") return token;
  if (token === null || token === undefined) return Boolean(fallback);
  const normalized = String(token).trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") return false;
  return Boolean(fallback);
}

function refreshAxisTitlePendingRequirements(pendingInputs) {
  const pendingList = Array.isArray(pendingInputs) ? pendingInputs : [];
  const membersToConsider = new Set();
  pendingList.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const actionId = String(item.action_unit_id || "").trim();
    if (!actionId) return;
    if (!axisTitleStyleActionTarget(actionId)) return;
    membersToConsider.add(actionId);
  });

  membersToConsider.forEach((member) => {
    const memberPending = pendingList.filter(
      (item) => item && typeof item === "object" && String(item.action_unit_id || "").trim() === member
    );
    if (!memberPending.length) return;
    const togglePending = memberPending.find(
      (item) =>
        String(item.apply_mode || "").trim().toLowerCase() === "coord_semantic" &&
        String(item.semantic_key || "").trim().toLowerCase() === "axis_title_enabled"
    );
    if (!togglePending) return;
    const baselineRequired = Boolean(togglePending.required);
    const enabled = axisTitleEnabledValue(togglePending, true);
    memberPending.forEach((item) => {
      const semanticKey = String(item.semantic_key || "").trim().toLowerCase();
      if (semanticKey === "axis_title_enabled") {
        item.required = baselineRequired;
        return;
      }
      item.required = baselineRequired && enabled;
    });
  });
}

function normalizeFixedHexColor(value, fallback = "#4c78a8") {
  const token = String(value || "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/u.test(token)) return token;
  if (/^#[0-9a-f]{3}$/u.test(token)) {
    return `#${token[1]}${token[1]}${token[2]}${token[2]}${token[3]}${token[3]}`;
  }
  return fallback;
}

function normalizeFixedStrokeDash(value) {
  const named = {
    solid: [1, 0],
    dashed: [6, 3],
    dotted: [2, 2],
    long: [10, 4],
  };
  let candidate = value;
  if (typeof candidate === "string") {
    const token = candidate.trim();
    if (Object.prototype.hasOwnProperty.call(named, token.toLowerCase())) {
      return named[token.toLowerCase()].slice();
    }
    try {
      candidate = JSON.parse(token);
    } catch (_) {
      candidate = null;
    }
  }
  if (!Array.isArray(candidate) || candidate.length < 2) return [1, 0];
  const out = candidate
    .slice(0, 8)
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item))
    .map((item) => Math.max(0, item));
  if (out.length < 2) return [1, 0];
  return out;
}

function normalizeFixedPropertyValue(channel, value, spec = null) {
  const token = String(channel || "").trim();
  if (token === "color" || token === "fill" || token === "stroke") {
    return normalizeFixedHexColor(value);
  }
  if (token === "opacity" || token === "fillOpacity") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0.8;
    return Math.max(0, Math.min(1, parsed));
  }
  if (token === "size") {
    const mark = spec && typeof spec === "object" ? spec.mark : null;
    const markToken =
      typeof mark === "string"
        ? String(mark || "").trim().toLowerCase()
        : mark && typeof mark === "object"
          ? String(mark.type || "").trim().toLowerCase()
          : "";
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return markToken === "line" ? 2.5 : 36;
    if (markToken === "line") return Math.max(0.1, Math.min(10, parsed));
    return Math.max(1, Math.min(400, parsed));
  }
  if (token === "radius") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 80;
    return Math.max(0, Math.min(500, parsed));
  }
  if (token === "radius2") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 20;
    return Math.max(0, Math.min(500, parsed));
  }
  if (token === "strokeWidth") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 1;
    return Math.max(0, Math.min(20, parsed));
  }
  if (token === "shape") {
    const next = String(value || "").trim();
    const allowed = new Set(["circle", "square", "triangle-up", "diamond", "cross", "tick"]);
    return allowed.has(next) ? next : "circle";
  }
  if (token === "strokeDash") return normalizeFixedStrokeDash(value);
  return value;
}

function markTypeTokenFromSpec(spec) {
  if (!spec || typeof spec !== "object") return "";
  const mark = spec.mark;
  if (typeof mark === "string") return mark.trim().toLowerCase();
  if (mark && typeof mark === "object") return String(mark.type || "").trim().toLowerCase();
  return "";
}

function isBinnedEncodingDef(definition) {
  if (!definition || typeof definition !== "object") return false;
  if (definition.bin === true) return true;
  if (definition.bin && typeof definition.bin === "object") return true;
  return String(definition.bin || "").trim().toLowerCase() === "binned";
}

function binnedOppositeSourceFieldForBar(spec, channelToken) {
  const markToken = markTypeTokenFromSpec(spec);
  const channel = String(channelToken || "").trim().toLowerCase();
  if (markToken !== "bar") return "";
  if (channel !== "x" && channel !== "y") return "";
  const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return "";
  const opposite = channel === "x" ? "y" : "x";
  const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
  if (!oppositeDef || !isBinnedEncodingDef(oppositeDef)) return "";
  if (String(oppositeDef.type || "").trim().toLowerCase() !== "quantitative") return "";
  return String(oppositeDef.field || "").trim();
}

function countSourceFieldForBar(spec, channelToken) {
  return binnedOppositeSourceFieldForBar(spec, channelToken);
}

function isLineLikeMarkToken(markToken) {
  const token = String(markToken || "").trim().toLowerCase();
  return token === "line" || token === "area" || token === "trail";
}

function quantitativeBinnedOppositeSourceField(spec, channelToken) {
  const channel = String(channelToken || "").trim().toLowerCase();
  if (channel !== "x" && channel !== "y") return "";
  const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return "";
  const opposite = channel === "x" ? "y" : "x";
  const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
  if (!oppositeDef || !isBinnedEncodingDef(oppositeDef)) return "";
  if (String(oppositeDef.type || "").trim().toLowerCase() !== "quantitative") return "";
  return String(oppositeDef.field || "").trim();
}

function firstAxisTypeToken(spec, channel) {
  const target = String(channel || "").trim().toLowerCase();
  if (target !== "x" && target !== "y") return "unknown";
  const def = firstAxisEncodingDef(spec, target);
  return String(def && def.type || "").trim().toLowerCase() || "unknown";
}

function explicitOppositeAxisMapping(spec, channelToken) {
  const channel = String(channelToken || "").trim().toLowerCase();
  if (channel !== "x" && channel !== "y") return false;
  const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
  if (!encoding) return false;
  const opposite = channel === "x" ? "y" : "x";
  const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
  if (!oppositeDef) return false;
  if (isBinnedEncodingDef(oppositeDef)) return false;
  return Boolean(String(oppositeDef.field || "").trim());
}

function autoTransformModeForFieldSelection(markToken, channelToken, vegaTypeToken, context = null) {
  const mark = String(markToken || "").trim().toLowerCase();
  const channel = String(channelToken || "").trim().toLowerCase();
  const type = String(vegaTypeToken || "").trim().toLowerCase();
  if ((mark === "line" || mark === "trail") && channel === "x") {
    return type === "quantitative" ? "bin" : "raw";
  }
  if (isLineLikeMarkToken(mark) && channel === "y" && (type === "quantitative" || type === "temporal")) {
    const oppositeXBinned = Boolean(context && context.opposite_x_binned);
    const oppositeXTemporal = Boolean(context && context.opposite_x_temporal);
    if (oppositeXBinned || oppositeXTemporal) return "aggregate";
    return "raw";
  }
  if (mark === "bar" && (channel === "x" || channel === "y")) {
    const oppositeXBinned = Boolean(context && context.opposite_x_binned);
    if (type === "quantitative" && oppositeXBinned) {
      return "aggregate";
    }
    // Bar + quantitative defaults to bin (histogram style).
    return type === "quantitative" ? "bin" : "raw";
  }
  return "";
}

function inferVegaTypeForFieldSelection(optionLike, actionUnitId, mappedField, datasetColumns, modePending = null) {
  void optionLike;
  void actionUnitId;
  void modePending;
  const fieldToken = String(mappedField || "").trim();
  const inferredType = inferColumnTypeFromDatasetColumns(datasetColumns, fieldToken);
  return vegaLiteTypeFromInferred(inferredType);
}

function syncTransformModeDefaultForFieldSelection(optionLike, fieldPending, mappedField, datasetColumns) {
  if (!optionLike || typeof optionLike !== "object") return;
  if (!fieldPending || typeof fieldPending !== "object") return;
  const actionUnitId = String(fieldPending.action_unit_id || "").trim();
  if (!actionUnitId) return;
  const modePending = encodingSemanticPendingForAction(optionLike, actionUnitId, "encode_transform_mode");
  if (!modePending) return;
  const modeStatus = String(modePending.status || "").trim().toLowerCase();
  if (modeStatus === "selected") return;

  const vegaType = inferVegaTypeForFieldSelection(optionLike, actionUnitId, mappedField, datasetColumns, modePending);
  const markToken = markTypeTokenFromSpec(optionLike.final_spec || {});
  const channelToken = encodeChannelFromActionId(actionUnitId);
  const oppositeXTemporal =
    isLineLikeMarkToken(markToken) &&
    channelToken === "y" &&
    firstAxisTypeToken(optionLike.final_spec || {}, "x") === "temporal";
  const oppositeXBinned =
    (markToken === "bar" && channelToken === "y" && vegaType === "quantitative" &&
      isBinnedEncodingDef(firstAxisEncodingDef(optionLike.final_spec || {}, "x"))) ||
    (markToken === "bar" && channelToken === "x" && vegaType === "quantitative" &&
      isBinnedEncodingDef(firstAxisEncodingDef(optionLike.final_spec || {}, "y"))) ||
    (isLineLikeMarkToken(markToken) && channelToken === "y" && vegaType === "quantitative" &&
      isBinnedEncodingDef(firstAxisEncodingDef(optionLike.final_spec || {}, "x")));
  const oppositeAxisExplicit =
    markToken === "bar" &&
    vegaType === "quantitative" &&
    explicitOppositeAxisMapping(optionLike.final_spec || {}, channelToken);
  const barCountSourceField =
    markToken === "bar" && (channelToken === "x" || channelToken === "y")
      ? countSourceFieldForBar(optionLike.final_spec || {}, channelToken)
      : "";
  const shouldCountOppositeSource =
    markToken === "bar" &&
    Boolean(barCountSourceField) &&
    String(mappedField || "").trim().toLowerCase() === barCountSourceField.toLowerCase();
  const autoMode = autoTransformModeForFieldSelection(markToken, channelToken, vegaType, {
    opposite_x_binned: oppositeXBinned,
    opposite_x_temporal: oppositeXTemporal,
    opposite_axis_explicit: oppositeAxisExplicit,
  });
  const effectiveAutoMode = shouldCountOppositeSource ? "aggregate" : autoMode;
  if (!effectiveAutoMode) return;

  const choiceValues = Array.isArray(modePending.choices)
    ? modePending.choices
      .map((item) => String(item && item.value ? item.value : "").trim().toLowerCase())
      .filter(Boolean)
    : [];
  const aggregatePending = encodingSemanticPendingForAction(optionLike, actionUnitId, "encode_aggregate_op");
  const canImplyAggregate = effectiveAutoMode === "aggregate" && Boolean(aggregatePending);
  if (choiceValues.length > 0 && !choiceValues.includes(effectiveAutoMode) && !canImplyAggregate) return;

  modePending.default_value = effectiveAutoMode;
  if (modeStatus !== "selected" && modePending.resolved_value !== undefined && modePending.resolved_value !== null) {
    modePending.resolved_value = null;
  }
  applyEncodingSemanticPending(optionLike.final_spec, optionLike, modePending, effectiveAutoMode, datasetColumns);

  // When mode switches to bin, clear aggregate pending default so it does not
  // get auto-applied into the spec alongside the bin during preview rebuild.
  if (effectiveAutoMode === "bin" && aggregatePending) {
    const aggStatus = String(aggregatePending.status || "").trim().toLowerCase();
    if (aggStatus !== "selected") {
      aggregatePending.default_value = "";
      if (aggregatePending.resolved_value !== undefined && aggregatePending.resolved_value !== null) {
        aggregatePending.resolved_value = null;
      }
    }
  }

  if (effectiveAutoMode === "aggregate" && (oppositeXBinned || shouldCountOppositeSource)) {
    if (aggregatePending) {
      const aggregateStatus = String(aggregatePending.status || "").trim().toLowerCase();
      const aggregateChoices = Array.isArray(aggregatePending.choices)
        ? aggregatePending.choices
          .map((item) => String(item && item.value ? item.value : "").trim().toLowerCase())
          .filter(Boolean)
        : [];
      const binnedSourceField =
        markToken === "bar"
          ? countSourceFieldForBar(optionLike.final_spec || {}, channelToken)
          : quantitativeBinnedOppositeSourceField(optionLike.final_spec || {}, channelToken);
      const shouldCountBinnedSource =
        markToken === "bar" &&
        binnedSourceField &&
        String(mappedField || "").trim().toLowerCase() === binnedSourceField.toLowerCase();
      const aggregateDefault =
        shouldCountBinnedSource
          ? "count"
          : (
            isLineLikeMarkToken(markToken) &&
            channelToken === "y" &&
            binnedSourceField &&
            String(mappedField || "").trim().toLowerCase() !== binnedSourceField.toLowerCase()
          )
            ? "mean"
            : "mean";
      const allowsAggregateDefault = aggregateChoices.length === 0 || aggregateChoices.includes(aggregateDefault);
      if (allowsAggregateDefault && aggregateStatus !== "selected") {
        aggregatePending.default_value = aggregateDefault;
        if (aggregatePending.resolved_value !== undefined && aggregatePending.resolved_value !== null) {
          aggregatePending.resolved_value = null;
        }
        applyEncodingSemanticPending(optionLike.final_spec, optionLike, aggregatePending, aggregateDefault, datasetColumns);
      }
    }
  }
}

function syncPaletteDefaultsForFieldSelection(optionLike, fieldPending, mappedField, datasetColumns) {
  if (!optionLike || typeof optionLike !== "object") return;
  if (!fieldPending || typeof fieldPending !== "object") return;
  const actionUnitId = String(fieldPending.action_unit_id || "").trim();
  if (!actionUnitId) return;
  const channelToken = String(encodeChannelFromActionId(actionUnitId) || "").trim().toLowerCase();
  if (channelToken !== "color" && channelToken !== "fill" && channelToken !== "stroke") return;
  const sourcePending = encodingSemanticPendingForAction(optionLike, actionUnitId, "encode_property_value_source");
  const sourceMode = normalizeEncodePropertyValueSource(pendingEffectiveValue(sourcePending), "variable");
  if (sourceMode === "fixed") return;
  const palettePending = pendingInputsForAction(optionLike, actionUnitId).find((item) => {
    if (!item || typeof item !== "object") return false;
    return String(item.kind || "").trim().toLowerCase() === "palette_select";
  });
  if (!palettePending) return;

  const categoricalChoices = [
    { label: "tableau10", value: "tableau10" },
    { label: "category10", value: "category10" },
    { label: "set2", value: "set2" },
    { label: "dark2", value: "dark2" },
    { label: "accent", value: "accent" },
    { label: "pastel1", value: "pastel1" },
  ];
  const sequentialChoices = [
    { label: "blues", value: "blues" },
    { label: "greens", value: "greens" },
    { label: "viridis", value: "viridis" },
    { label: "inferno", value: "inferno" },
    { label: "magma", value: "magma" },
    { label: "plasma", value: "plasma" },
  ];
  const categoricalSchemes = new Set(categoricalChoices.map((item) => String(item.value || "").trim().toLowerCase()));
  const sequentialSchemes = new Set(sequentialChoices.map((item) => String(item.value || "").trim().toLowerCase()));

  const vegaType = inferVegaTypeForFieldSelection(optionLike, actionUnitId, mappedField, datasetColumns);
  const useSequentialPalette =
    sourceMode === "count" ||
    vegaType === "quantitative" ||
    vegaType === "temporal" ||
    vegaType === "ordinal";
  const paletteDefault = useSequentialPalette ? "blues" : "tableau10";
  const paletteChoices = useSequentialPalette ? sequentialChoices : categoricalChoices;
  palettePending.choices = paletteChoices.slice();
  palettePending.default_value = paletteDefault;
  const paletteStatus = String(palettePending.status || "").trim().toLowerCase();
  if (paletteStatus !== "selected") {
    palettePending.resolved_value = null;
  }

  if (!optionLike.final_spec || typeof optionLike.final_spec !== "object") return;
  if (!optionLike.final_spec.encoding || typeof optionLike.final_spec.encoding !== "object") return;
  const channelDef = optionLike.final_spec.encoding[channelToken];
  if (!channelDef || typeof channelDef !== "object") return;
  if (!channelDef.scale || typeof channelDef.scale !== "object") channelDef.scale = {};
  const currentScheme = String(channelDef.scale.scheme || "").trim().toLowerCase();
  if (!currentScheme) {
    channelDef.scale.scheme = paletteDefault;
    return;
  }
  if (useSequentialPalette && categoricalSchemes.has(currentScheme)) {
    channelDef.scale.scheme = paletteDefault;
  } else if (!useSequentialPalette && sequentialSchemes.has(currentScheme)) {
    channelDef.scale.scheme = paletteDefault;
  }
}

function isRuleMarkSpec(spec) {
  return markTypeTokenFromSpec(spec) === "rule";
}

function enforceRuleAxisExclusivityLocal(spec, channel) {
  const normalized = String(channel || "").trim().toLowerCase();
  if (!spec || typeof spec !== "object") return;
  if (normalized !== "x" && normalized !== "y") return;
  if (!isRuleMarkSpec(spec)) return;
  if (!spec.encoding || typeof spec.encoding !== "object") return;
  if (normalized === "x") {
    delete spec.encoding.y;
    delete spec.encoding.y2;
  } else {
    delete spec.encoding.x;
    delete spec.encoding.x2;
  }
}

function encodingSemanticKey(pending) {
  return String(pending && pending.semantic_key ? pending.semantic_key : "").trim().toLowerCase();
}

function canResolveEncodingSemanticLocally(optionLike, pending) {
  if (!optionLike || typeof optionLike !== "object" || !pending || typeof pending !== "object") return false;
  const key = encodingSemanticKey(pending);
  if (!locallyResolvableEncodingSemanticKeys.has(key)) return false;
  const actionUnitId = String(pending.action_unit_id || "").trim();
  if (!actionUnitId) return false;
  const channel = encodeChannelFromActionId(actionUnitId);

  const actionPending = pendingInputsForAction(optionLike, actionUnitId);
  if (key === "encode_transform_mode") {
    const fixedChannel = encodePropertyFixedChannelFromActionId(actionUnitId);
    if (fixedChannel) {
      const sourcePending = actionPending.find(
        (item) =>
          String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
          String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_property_value_source"
      );
      const sourceMode = normalizeEncodePropertyValueSource(pendingEffectiveValue(sourcePending), "variable");
      if (sourceMode !== "variable") return false;
    }
  }
  if (key === "encode_aggregate_op" || key === "encode_bin_maxbins") {
    const modePending = actionPending.find(
      (item) =>
        String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
        String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_transform_mode"
    );
    const modeToken = String(pendingEffectiveValue(modePending) || "").trim().toLowerCase();
    if (key === "encode_aggregate_op" && modeToken !== "aggregate") return false;
    if (key === "encode_bin_maxbins" && modeToken !== "bin") return false;
  }
  if (key === "encode_property_fixed_value") {
    const fixedChannel = encodePropertyFixedChannelFromActionId(actionUnitId);
    if (!fixedChannel) return false;
    const sourcePending = actionPending.find(
      (item) =>
        String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
        String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_property_value_source"
    );
    const sourceMode = normalizeEncodePropertyValueSource(pendingEffectiveValue(sourcePending), "variable");
    if (sourceMode !== "fixed") return false;
  }
  if (key === "encode_property_value_source") {
    const fixedChannel = encodePropertyFixedChannelFromActionId(actionUnitId);
    if (!fixedChannel) return false;
  }
  if (key === "encode_dual_bin_color_mode") {
    if (channel !== "x" && channel !== "y") return false;
    const modePending = actionPending.find(
      (item) =>
        String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
        String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_transform_mode"
    );
    const modeToken = String(pendingEffectiveValue(modePending) || "").trim().toLowerCase();
    if (modeToken !== "bin") return false;
  }
  if (key === "encode_bar_color_layout") {
    if (channel !== "color") return false;
    const markType = markTypeTokenFromSpec(optionLike.final_spec || {});
    if (markType !== "bar") return false;
    const sourcePending = actionPending.find(
      (item) =>
        String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
        String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_property_value_source"
    );
    const sourceMode = normalizeEncodePropertyValueSource(pendingEffectiveValue(sourcePending), "variable");
    if (sourceMode !== "variable") return false;
  }
  if (key === "encode_area_color_stack") {
    if (channel !== "color") return false;
    const markType = markTypeTokenFromSpec(optionLike.final_spec || {});
    if (markType !== "area") return false;
    const sourcePending = actionPending.find(
      (item) =>
        String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
        String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_property_value_source"
    );
    const sourceMode = normalizeEncodePropertyValueSource(pendingEffectiveValue(sourcePending), "variable");
    if (sourceMode !== "variable") return false;
  }
  if (key === "encode_theta_stack_mode") {
    if (channel !== "theta") return false;
  }
  if (
    key === "encode_property_image_height" ||
    key === "encode_property_image_width" ||
    key === "encode_property_image_size_sync"
  ) {
    const fixedChannel = encodePropertyFixedChannelFromActionId(actionUnitId);
    if (fixedChannel !== "size") return false;
    const markType = markTypeTokenFromSpec(optionLike.final_spec || {});
    if (markType !== "image") return false;
  }
  return true;
}

function applyEncodingSemanticPending(spec, optionLike, pending, value, datasetColumns) {
  const dataset = Array.isArray(datasetColumns) ? datasetColumns : [];
  const preview = createLocalEncodingSemanticPreview({
    inferColumnTypeFromState: (fieldName) => inferColumnTypeFromDatasetColumns(dataset, fieldName),
    vegaLiteTypeFromInferred,
    encodeChannelFromActionId,
    encodePropertyFixedChannelFromActionId,
    localEncodingSemanticValue,
    localFieldMappingValue,
    normalizeEncodePropertyValueSource,
    normalizeFixedPropertyValue,
    enforceRuleAxisExclusivityLocal,
  });
  return Boolean(preview && preview.applyLocalEncodingSemanticPreview(spec, optionLike, pending, value));
}

function scaleSemanticKey(pending) {
  return String(pending && pending.semantic_key ? pending.semantic_key : "").trim().toLowerCase();
}

function applyScaleSemanticPending(spec, pending, value, datasetColumns, optionLike = null) {
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  const previewCore = createLocalPreviewCore({
    state: { state: { dataset_columns: columns } },
    fixedPropertyChannels,
  });
  if (!previewCore || typeof previewCore.applyLocalScaleSemanticPreview !== "function") {
    return false;
  }
  return Boolean(previewCore.applyLocalScaleSemanticPreview(spec, pending, value, optionLike));
}

function transformSemanticKey(pending) {
  return String(pending && pending.semantic_key ? pending.semantic_key : "").trim().toLowerCase();
}

function facetSemanticKey(pending) {
  return String(pending && pending.semantic_key ? pending.semantic_key : "").trim().toLowerCase();
}

function normalizeFacetLayoutMode(raw, fallback = "column") {
  const token = String(raw || "").trim().toLowerCase();
  if (token === "row" || token === "column" || token === "grid") return token;
  return fallback === "row" || fallback === "column" || fallback === "grid" ? fallback : "column";
}

function datasetDomainValuesFromSpec(spec, fieldName, maxCount = 64) {
  const field = String(fieldName || "").trim();
  if (!field) return [];
  const rows = spec && spec.data && Array.isArray(spec.data.values) ? spec.data.values : [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== "object") continue;
    const raw = row[field];
    if (raw === undefined || raw === null || String(raw).trim() === "") continue;
    const token = String(raw);
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(raw);
    if (out.length >= maxCount) break;
  }
  return out;
}

function applyTransformSemanticPending(spec, optionLike, pending, value, datasetColumns = []) {
  const applied = applyTransformSemanticPendingLocal({
    spec,
    optionLike,
    pending,
    value,
    datasetColumns,
  });
  if (applied && Array.isArray(applied.warnings) && applied.warnings.length && optionLike && typeof optionLike === "object") {
    const current = Array.isArray(optionLike.warning_codes)
      ? optionLike.warning_codes.map((item) => String(item || "").trim()).filter(Boolean)
      : [];
    optionLike.warning_codes = Array.from(new Set(current.concat(applied.warnings)));
  }
  return Boolean(applied && applied.applied);
}

function buildTransformPendingLike(basePending, overrides = {}) {
  const source = basePending && typeof basePending === "object" ? basePending : {};
  return {
    input_id: String(overrides.input_id || source.input_id || "").trim(),
    option_id: String(overrides.option_id || source.option_id || "").trim(),
    action_unit_id: String(overrides.action_unit_id || source.action_unit_id || "").trim(),
    kind: String(overrides.kind || source.kind || "").trim(),
    target_json_pointer: String(overrides.target_json_pointer || source.target_json_pointer || "").trim(),
    required: Boolean(overrides.required !== undefined ? overrides.required : source.required),
    choices: Array.isArray(overrides.choices) ? overrides.choices : Array.isArray(source.choices) ? source.choices : [],
    default_value: overrides.default_value !== undefined ? overrides.default_value : source.default_value,
    default_candidates: Array.isArray(source.default_candidates) ? source.default_candidates : [],
    default_candidate_source: source.default_candidate_source ?? null,
    resolved_value: overrides.resolved_value !== undefined ? overrides.resolved_value : source.resolved_value,
    status: String(overrides.status || source.status || "default"),
    default_source: overrides.default_source !== undefined ? overrides.default_source : source.default_source ?? "rule_default",
    advanced: Boolean(overrides.advanced !== undefined ? overrides.advanced : source.advanced),
    ui_widget: overrides.ui_widget !== undefined ? overrides.ui_widget : source.ui_widget ?? null,
    min_value: overrides.min_value !== undefined ? overrides.min_value : source.min_value ?? null,
    max_value: overrides.max_value !== undefined ? overrides.max_value : source.max_value ?? null,
    step: overrides.step !== undefined ? overrides.step : source.step ?? null,
    searchable: overrides.searchable !== undefined ? overrides.searchable : source.searchable ?? null,
    page_size: overrides.page_size !== undefined ? overrides.page_size : source.page_size ?? null,
    apply_mode: String(overrides.apply_mode || source.apply_mode || "transform_semantic"),
    auto_resolve_on_card_click: Boolean(
      overrides.auto_resolve_on_card_click !== undefined
        ? overrides.auto_resolve_on_card_click
        : source.auto_resolve_on_card_click
    ),
    transform_op: String(overrides.transform_op || source.transform_op || "").trim() || null,
    transform_index: Number.isInteger(overrides.transform_index)
      ? overrides.transform_index
      : Number.isInteger(source.transform_index)
        ? source.transform_index
        : null,
    semantic_key: String(overrides.semantic_key || source.semantic_key || "").trim() || null,
    display_label: String(overrides.display_label || source.display_label || "").trim() || null,
  };
}

function transformPendingInputId(optionId, actionUnitId, suffix) {
  return `${String(optionId || "").trim()}:${String(actionUnitId || "").trim()}:${String(suffix || "").trim()}`;
}

function replaceActionPendingInputs(allPending, actionUnitId, predicate, newInputs) {
  const pendingInputs = Array.isArray(allPending) ? allPending : [];
  const token = String(actionUnitId || "").trim();
  const removePredicate = typeof predicate === "function" ? predicate : () => false;
  const insertionIndex = pendingInputs.findIndex((item) => String(item && item.action_unit_id ? item.action_unit_id : "").trim() === token);
  const filtered = pendingInputs.filter((item) => {
    if (!item || typeof item !== "object") return true;
    if (String(item.action_unit_id || "").trim() !== token) return true;
    return !removePredicate(item);
  });
  const safeIndex = insertionIndex >= 0 ? insertionIndex + 1 : filtered.length;
  filtered.splice(safeIndex, 0, ...(Array.isArray(newInputs) ? newInputs : []));
  return filtered;
}

function refreshFilterDynamicPendingInputs(optionLike, pending, datasetColumns) {
  if (!optionLike || !Array.isArray(optionLike.pending_inputs)) return;
  const actionUnitId = String(pending && pending.action_unit_id ? pending.action_unit_id : "").trim();
  if (!actionUnitId) return;
  const memberInputs = pendingInputsForAction(optionLike, actionUnitId);
  const preserveDynamicSelections = transformSemanticKey(pending) !== "filter_field";
  const existingBySemanticKey = new Map(
    memberInputs
      .filter((item) => item && typeof item === "object")
      .map((item) => [transformSemanticKey(item), item])
  );
  const fieldPending = memberInputs.find((item) => transformSemanticKey(item) === "filter_field");
  if (!fieldPending) return;
  const filterPointer = String(fieldPending.target_json_pointer || "").trim();
  const filterNode = getJsonPointerValue(optionLike.final_spec, filterPointer);
  const context = filterPendingContext(optionLike.final_spec, datasetColumns, pendingEffectiveValue(fieldPending), filterNode);
  const sourceChoiceList = Array.isArray(fieldPending.choices) ? fieldPending.choices : [];
  const reconcileDynamicPending = (semanticKey, draftInput) => {
    if (!preserveDynamicSelections) return draftInput;
    const existing = existingBySemanticKey.get(String(semanticKey || "").trim().toLowerCase());
    if (!existing || typeof existing !== "object") return draftInput;
    const kind = String(draftInput && draftInput.kind ? draftInput.kind : "").trim().toLowerCase();
    let resolvedValue = sanitizePendingInputValue(kind, existing.resolved_value);
    if (kind === "multi_enum") {
      const allowedKeys = new Set(
        (Array.isArray(draftInput && draftInput.choices) ? draftInput.choices : []).map((choice) => JSON.stringify(choice && choice.value))
      );
      resolvedValue = Array.isArray(resolvedValue)
        ? resolvedValue.filter((value) => allowedKeys.has(JSON.stringify(value)))
        : [];
    } else if (kind === "enum") {
      const allowedValues = new Set(
        (Array.isArray(draftInput && draftInput.choices) ? draftInput.choices : []).map((choice) => String(choice && choice.value))
      );
      if (allowedValues.size && !allowedValues.has(String(resolvedValue))) {
        resolvedValue = null;
      }
    }
    const hasResolved = hasMeaningfulPendingValue(draftInput, resolvedValue);
    return buildTransformPendingLike(draftInput, {
      resolved_value: hasResolved ? resolvedValue : null,
      status: hasResolved ? "selected" : "default",
    });
  };
  const newInputs = [];
  if (context.fieldType === "quantitative") {
    newInputs.push(
      reconcileDynamicPending("filter_numeric_min", buildTransformPendingLike(fieldPending, {
        input_id: transformPendingInputId(optionLike.option_id, actionUnitId, "filter-numeric-min"),
        kind: "number",
        semantic_key: "filter_numeric_min",
        target_json_pointer: `${filterPointer}/range/0`,
        default_value: context.numericMin,
        resolved_value: null,
        status: "default",
        display_label: "Minimum",
        ui_widget: "slider",
        min_value: context.sliderMin,
        max_value: context.sliderMax,
        step: context.sliderStep,
      }))
    );
    newInputs.push(
      reconcileDynamicPending("filter_numeric_max", buildTransformPendingLike(fieldPending, {
        input_id: transformPendingInputId(optionLike.option_id, actionUnitId, "filter-numeric-max"),
        kind: "number",
        semantic_key: "filter_numeric_max",
        target_json_pointer: `${filterPointer}/range/1`,
        default_value: context.numericMax,
        resolved_value: null,
        status: "default",
        display_label: "Maximum",
        ui_widget: "slider",
        min_value: context.sliderMin,
        max_value: context.sliderMax,
        step: context.sliderStep,
      }))
    );
  } else if (context.fieldType === "temporal") {
    newInputs.push(
      reconcileDynamicPending("filter_temporal_start", buildTransformPendingLike(fieldPending, {
        input_id: transformPendingInputId(optionLike.option_id, actionUnitId, "filter-temporal-start"),
        kind: "date",
        semantic_key: "filter_temporal_start",
        target_json_pointer: `${filterPointer}/range/0`,
        default_value: context.temporalStart,
        resolved_value: null,
        status: "default",
        display_label: "Start date",
        ui_widget: "date",
      }))
    );
    newInputs.push(
      reconcileDynamicPending("filter_temporal_end", buildTransformPendingLike(fieldPending, {
        input_id: transformPendingInputId(optionLike.option_id, actionUnitId, "filter-temporal-end"),
        kind: "date",
        semantic_key: "filter_temporal_end",
        target_json_pointer: `${filterPointer}/range/1`,
        default_value: context.temporalEnd,
        resolved_value: null,
        status: "default",
        display_label: "End date",
        ui_widget: "date",
      }))
    );
  } else {
    newInputs.push(
      reconcileDynamicPending("filter_mode", buildTransformPendingLike(fieldPending, {
        input_id: transformPendingInputId(optionLike.option_id, actionUnitId, "filter-mode"),
        kind: "enum",
        semantic_key: "filter_mode",
        target_json_pointer: filterPointer,
        choices: [
          { label: "Include", value: "include" },
          { label: "Exclude", value: "exclude" },
        ],
        default_value: context.mode || "exclude",
        resolved_value: null,
        status: "default",
        display_label: "Filter mode",
      }))
    );
    newInputs.push(
      reconcileDynamicPending("filter_nominal_values", buildTransformPendingLike(fieldPending, {
        input_id: transformPendingInputId(optionLike.option_id, actionUnitId, "filter-nominal-values"),
        kind: "multi_enum",
        semantic_key: "filter_nominal_values",
        target_json_pointer: filterPointer,
        choices: context.nominalChoices || [],
        default_value: context.nominalValues || [],
        resolved_value: null,
        status: "default",
        display_label: "Categories",
        ui_widget: "multi_select",
        searchable: true,
        page_size: 30,
      }))
    );
  }
  fieldPending.choices = sourceChoiceList;
  if (String(fieldPending.status || "").trim().toLowerCase() !== "selected") {
    fieldPending.default_value = context.field || fieldPending.default_value;
    fieldPending.status = "default";
  }
  optionLike.pending_inputs = replaceActionPendingInputs(
    optionLike.pending_inputs,
    actionUnitId,
    (item) => transformSemanticKey(item) !== "filter_field",
    newInputs
  );
}

function refreshWindowPendingRequirements(optionLike, pending) {
  if (!optionLike || !Array.isArray(optionLike.pending_inputs)) return;
  const actionUnitId = String(pending && pending.action_unit_id ? pending.action_unit_id : "").trim();
  const memberInputs = pendingInputsForAction(optionLike, actionUnitId);
  const transformIndex = Number(pending && pending.transform_index);
  const transforms = Array.isArray(optionLike.final_spec && optionLike.final_spec.transform) ? optionLike.final_spec.transform : [];
  const step = Number.isInteger(transformIndex) && transformIndex >= 0 && transformIndex < transforms.length ? transforms[transformIndex] : null;
  if (!step || typeof step !== "object") return;
  const profile = windowProfileFromStep(step);
  const alias = String((Array.isArray(step.window) && step.window[0] && step.window[0].as) || "").trim();
  memberInputs.forEach((item) => {
    const key = transformSemanticKey(item);
    if (key === "target_channel") {
      item.required = true;
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = windowTargetChannelForAlias(optionLike.final_spec, alias, "y");
        item.status = "default";
      }
    } else if (key === "source_field") {
      item.required = WINDOW_PROFILE_NEEDS_SOURCE.has(profile);
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = String((Array.isArray(step.window) && step.window[0] && step.window[0].field) || "").trim() || item.default_value;
        item.status = "default";
      }
    } else if (key === "window_span") {
      item.required = profile === "moving_average";
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = windowSpanFromStep(step);
        item.status = "default";
      }
    } else if (key === "window_offset") {
      item.required = profile === "previous_value" || profile === "next_value";
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = windowOffsetFromStep(step);
        item.status = "default";
      }
    } else if (key === "window_buckets") {
      item.required = profile === "ntile_buckets";
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = windowBucketsFromStep(step);
        item.status = "default";
      }
    }
  });
}

function refreshRegressionPendingRequirements(optionLike, pending, datasetColumns) {
  if (!optionLike || !Array.isArray(optionLike.pending_inputs)) return;
  const actionUnitId = String(pending && pending.action_unit_id ? pending.action_unit_id : "").trim();
  const memberInputs = pendingInputsForAction(optionLike, actionUnitId);
  const transformIndex = Number(pending && pending.transform_index);
  const transforms = Array.isArray(optionLike.final_spec && optionLike.final_spec.transform) ? optionLike.final_spec.transform : [];
  const step = Number.isInteger(transformIndex) && transformIndex >= 0 && transformIndex < transforms.length ? transforms[transformIndex] : null;
  if (!step || typeof step !== "object") return;
  const method = normalizeRegressionMethod(step.method, "linear");
  const xField = String(step.on || "").trim();
  const yField = String(step.regression || "").trim();
  const sourceSpec =
    optionLike.regression_overlay_source_spec && typeof optionLike.regression_overlay_source_spec === "object"
      ? optionLike.regression_overlay_source_spec
      : optionLike.final_spec;
  memberInputs.forEach((item) => {
    const key = transformSemanticKey(item);
    if (key === "regression_method") {
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = method;
        item.status = "default";
      }
    } else if (key === "regression_order") {
      item.required = method === "poly";
      if (method !== "poly") {
        item.resolved_value = null;
        if (String(item.status || "").trim().toLowerCase() === "selected") item.status = "default";
      }
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = regressionOrderFromStep(step);
        item.status = "default";
      }
    } else if (key === "on_field") {
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = xField || item.default_value;
        item.status = "default";
      }
    } else if (key === "source_field") {
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        item.default_value = yField || item.default_value;
        item.status = "default";
      }
    } else if (key === "regression_groupby_field" || key === "groupby_fields") {
      const choices = regressionGroupingChoices(sourceSpec, datasetColumns, xField, yField);
      item.choices = choices;
      if (String(item.status || "").trim().toLowerCase() !== "selected") {
        const selected = Array.isArray(step.groupby) ? String(step.groupby[0] || "").trim() : "";
        item.default_value = choices.some((choice) => String(choice.value) === selected) ? selected : "";
        item.status = "default";
      }
    }
  });
}

function refreshRegressionDisplayBundle(optionLike, datasetColumns) {
  if (!optionLike || typeof optionLike !== "object") return;
  if (!isRegressionOverlayOption(optionLike) || !containsRegressionTransform(optionLike.final_spec)) {
    optionLike.display_spec = cloneValue(optionLike.final_spec);
    optionLike.thumbnail_spec = cloneValue(optionLike.final_spec);
    optionLike.display_spec_hash = "";
    return;
  }
  const sourceSpec =
    optionLike.regression_overlay_source_spec && typeof optionLike.regression_overlay_source_spec === "object"
      ? optionLike.regression_overlay_source_spec
      : optionLike.final_spec;
  const overlay = buildRegressionOverlayTracks({
    sourceTrackSpec: sourceSpec,
    regressionResolvedSpec: optionLike.final_spec,
    datasetColumns,
  });
  const displaySpec = overlay && overlay.display_spec && typeof overlay.display_spec === "object"
    ? overlay.display_spec
    : optionLike.final_spec;
  optionLike.display_spec = cloneValue(displaySpec);
  optionLike.thumbnail_spec = cloneValue(displaySpec);
  optionLike.display_spec_hash = "";
}

function applyFacetSemanticPending(spec, optionLike, pending, value, datasetColumns) {
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  const previewSupport = createLocalPreviewSupport({
    pendingInputsForMember: (option, member) => pendingInputsForAction(option, member),
    pendingEffectiveValue,
    normalizeFacetLayoutMode,
    inferColumnTypeFromState: (fieldName) => inferColumnTypeFromDatasetColumns(columns, fieldName),
    vegaLiteTypeFromInferred,
  });
  if (!previewSupport || typeof previewSupport.applyLocalFacetSemanticPreview !== "function") {
    return false;
  }
  return Boolean(previewSupport.applyLocalFacetSemanticPreview(spec, optionLike, pending, value));
}

function coerceBooleanLike(value, fallback = false) {
  if (typeof value === "boolean") return value;
  const token = String(value == null ? "" : value).trim().toLowerCase();
  if (token === "true" || token === "1" || token === "yes" || token === "on") return true;
  if (token === "false" || token === "0" || token === "no" || token === "off") return false;
  if (value === null || value === undefined || token === "") {
    return Boolean(fallback);
  }
  return Boolean(value);
}

function coordSemanticKey(pending) {
  return String(pending && pending.semantic_key ? pending.semantic_key : "").trim().toLowerCase();
}

function axisConfigKeyFromChannel(channel) {
  const token = String(channel || "").trim().toLowerCase();
  if (token === "x") return "axisX";
  if (token === "y") return "axisY";
  return "";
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

function firstAxisEncodingDef(spec, channel) {
  const target = String(channel || "").trim().toLowerCase();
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

function isBinnedAxisDef(def) {
  if (!def || typeof def !== "object") return false;
  if (def.bin === true) return true;
  if (def.bin && typeof def.bin === "object") return true;
  return String(def.bin || "").trim().toLowerCase() === "binned";
}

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

function clearAxisTitleOverrides(spec, channel, { removeTitleContent = true, removeTitleColor = true } = {}) {
  const target = String(channel || "").trim().toLowerCase();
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

function axisChannelFromTitlePointer(pointer) {
  const tokens = parseJsonPointer(pointer) || [];
  if (
    tokens.length >= 4 &&
    tokens[0] === "encoding" &&
    tokens[2] === "axis" &&
    tokens[3] === "title"
  ) {
    const candidate = String(tokens[1] || "").trim().toLowerCase();
    if (candidate === "x" || candidate === "y") return candidate;
  }
  if (
    tokens.length >= 3 &&
    tokens[0] === "encoding" &&
    tokens[2] === "title"
  ) {
    const candidate = String(tokens[1] || "").trim().toLowerCase();
    if (candidate === "x" || candidate === "y") return candidate;
  }
  if (
    tokens.length >= 3 &&
    tokens[0] === "config" &&
    tokens[2] === "title"
  ) {
    const axisConfigKey = String(tokens[1] || "").trim().toLowerCase();
    if (axisConfigKey === "axisx") return "x";
    if (axisConfigKey === "axisy") return "y";
  }
  return "";
}

function axisTitleStyleActionTarget(actionUnitId) {
  const token = String(actionUnitId || "").trim().toLowerCase();
  const match = token.match(/^guide\.configure\.axis\.(x|y)\.title_style$/);
  return match ? match[1] : "";
}

function axisTitleStylePropertyFromPointer(pointer) {
  const tokens = parseJsonPointer(pointer);
  if (!Array.isArray(tokens) || tokens.length === 0) return "";
  return String(tokens[tokens.length - 1] || "").trim();
}

function applyAxisTitleStyleJsonPointer(spec, axisTarget, sourcePointer, value) {
  const channel = String(axisTarget || "").trim().toLowerCase();
  const axisConfigKey = axisConfigKeyFromChannel(channel);
  const property = axisTitleStylePropertyFromPointer(sourcePointer);
  if (!property) return false;
  if (property === "title") {
    clearAxisTitleOverrides(spec, channel, { removeTitleContent: false, removeTitleColor: false });
    const changed = setUnifiedAxisTitle(spec, channel, value);
    normalizeMergedAxisTitles(spec);
    return changed;
  }
  if (!axisConfigKey) return false;
  clearAxisTitleOverrides(spec, channel, { removeTitleContent: false, removeTitleColor: true });
  return setJsonPointerValue(spec, `/config/${axisConfigKey}/${property}`, value);
}

function applyCoordSemanticPending(spec, pending, value) {
  if (!spec || typeof spec !== "object") return false;
  const semanticKey = coordSemanticKey(pending);
  if (semanticKey === "axis_title_enabled") {
    const titlePointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "").trim();
    if (!titlePointer) return false;
    const enabled = coerceBooleanLike(value, true);
    const channel = axisChannelFromTitlePointer(titlePointer);

    if (channel) {
      clearAxisTitleOverrides(spec, channel, { removeTitleContent: !enabled, removeTitleColor: false });
    }

    if (!enabled) {
      // Set title to null explicitly so Vega-Lite suppresses the auto-generated
      // title from the field name. Simply deleting the title property would let
      // Vega-Lite regenerate it.
      if (channel) {
        setUnifiedAxisTitle(spec, channel, null);
      } else {
        setJsonPointerValue(spec, titlePointer, null);
      }
      normalizeMergedAxisTitles(spec);
      return true;
    }

    const currentTitle = channel ? firstUnifiedAxisTitle(spec, channel) : getJsonPointerValue(spec, titlePointer);
    if (typeof currentTitle === "string" && currentTitle.trim()) {
      if (channel) {
        setUnifiedAxisTitle(spec, channel, currentTitle);
        normalizeMergedAxisTitles(spec);
      }
      return true;
    }
    if (
      currentTitle !== undefined &&
      currentTitle !== null &&
      !(
        typeof currentTitle === "string" &&
        (currentTitle.trim() === "" || currentTitle.trim().toLowerCase() === "null" || currentTitle.trim().toLowerCase() === "none")
      )
    ) {
      return true;
    }

    const fallbackTitle = axisTitleTemplateFromSpec(spec, channel);
    const changed = channel
      ? setUnifiedAxisTitle(spec, channel, fallbackTitle || "Axis title")
      : setJsonPointerValue(spec, titlePointer, fallbackTitle || "Axis title");
    normalizeMergedAxisTitles(spec);
    return changed;
  }

  if (semanticKey === "axis_visibility_master") {
    const pointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "").trim();
    if (!pointer) return false;
    const mode = String(value || "").trim().toLowerCase();
    if (mode === "off") {
      setJsonPointerValue(spec, pointer, false);
    } else if (mode === "on") {
      const current = getJsonPointerValue(spec, pointer);
      if (current === false) setJsonPointerValue(spec, pointer, {});
      const visProps = ["labels", "ticks", "grid", "domain"];
      for (const prop of visProps) {
        setJsonPointerValue(spec, `${pointer}/${prop}`, true);
      }
    }
    // "custom" → no spec change, keep current individual values
    return true;
  }

  if (semanticKey === "coord_view_border_enabled") {
    const enabled = coerceBooleanLike(value, false);
    const strokePointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "").trim() || "/config/view/stroke";
    if (!enabled) {
      return setJsonPointerValue(spec, strokePointer, "transparent");
    }
    const current = getJsonPointerValue(spec, strokePointer);
    if (current === undefined || current === null) {
      return setJsonPointerValue(spec, strokePointer, "#000000");
    }
    if (typeof current === "string") {
      const token = current.trim().toLowerCase();
      if (!token || token === "none" || token === "transparent" || token === "null") {
        return setJsonPointerValue(spec, strokePointer, "#000000");
      }
    }
    return true;
  }

  return false;
}

function sanitizePendingInputValue(pending, value) {
  const kind = String(pending && pending.kind ? pending.kind : "").trim().toLowerCase();
  if (kind === "field_mapping") {
    return String(value == null ? "" : value).trim();
  }
  if (kind === "number") {
    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) return numericValue;
    const defaultNumericValue = Number(pending && pending.default_value);
    if (Number.isFinite(defaultNumericValue)) return defaultNumericValue;
    return 0;
  }
  if (kind === "boolean") {
    if (value === null || value === undefined) return value;
    if (typeof value === "boolean") return value;
    const token = String(value || "").trim().toLowerCase();
    if (token === "true" || token === "1" || token === "yes" || token === "on") return true;
    if (token === "false" || token === "0" || token === "no" || token === "off") return false;
    return Boolean(value);
  }
  if (kind === "text") {
    return String(value == null ? "" : value);
  }
  if (kind === "date") {
    return String(value == null ? "" : value).trim();
  }
  if (kind === "multi_enum") {
    return Array.isArray(value) ? value : value == null ? [] : [value];
  }
  return value;
}

function hasMeaningfulPendingValue(pending, value) {
  if (!pending || typeof pending !== "object") return false;
  if (value === undefined || value === null) return false;
  const kind = String(pending.kind || "").trim().toLowerCase();
  if (
    kind === "field_mapping" ||
    kind === "palette_select" ||
    kind === "enum" ||
    kind === "text" ||
    kind === "date"
  ) {
    return String(value).trim() !== "";
  }
  if (kind === "multi_enum") {
    if (Array.isArray(value)) return value.length > 0;
    return String(value).trim() !== "";
  }
  return true;
}

function recomputePendingStatuses(pendingInputs, touchedInputId = "") {
  const list = Array.isArray(pendingInputs) ? pendingInputs : [];
  const touchedToken = String(touchedInputId || "").trim();
  list.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const inputToken = String(item.input_id || "").trim();
    if (inputToken && inputToken === touchedToken) {
      item.status = "selected";
      return;
    }
    const resolved = item.resolved_value;
    if (hasMeaningfulPendingValue(item, resolved)) {
      item.status = "selected";
      return;
    }
    const defaultValue = item.default_value;
    if (hasMeaningfulPendingValue(item, defaultValue)) {
      item.status = "default";
      return;
    }
    item.status = "pending";
  });
}

function resolveInputLocally(payload) {
  const optionLike = payload && typeof payload.option === "object" ? payload.option : null;
  if (!optionLike) return unsupported("resolve_input", "missing_option");
  const inputId = String(payload && payload.input_id ? payload.input_id : "").trim();
  if (!inputId) return unsupported("resolve_input", "missing_input_id");
  const pendingInputs = Array.isArray(optionLike.pending_inputs) ? optionLike.pending_inputs : [];
  const pendingIndex = pendingInputs.findIndex(
    (item) => String(item && item.input_id ? item.input_id : "").trim() === inputId
  );
  if (pendingIndex < 0) return unsupported("resolve_input", "pending_not_found");
  const pending = pendingInputs[pendingIndex];
  const applyMode = String(pending && pending.apply_mode ? pending.apply_mode : "json_pointer")
    .trim()
    .toLowerCase();
  if (
    applyMode !== "json_pointer" &&
    applyMode !== "aggregate_target_channel" &&
    applyMode !== "coord_semantic" &&
    applyMode !== "encoding_semantic" &&
    applyMode !== "scale_semantic" &&
    applyMode !== "transform_semantic" &&
    applyMode !== "facet_semantic"
  ) {
    return unsupported("resolve_input", "apply_mode_not_supported");
  }
  const kind = String(pending && pending.kind ? pending.kind : "").trim().toLowerCase();
  if (
    (applyMode === "json_pointer" ||
      applyMode === "aggregate_target_channel" ||
      applyMode === "coord_semantic" ||
      applyMode === "scale_semantic" ||
      applyMode === "transform_semantic") &&
    (!pending || !pending.target_json_pointer)
  ) {
    return unsupported("resolve_input", "target_pointer_missing");
  }
  const supportedCoordSemanticKeys = new Set(["axis_title_enabled", "coord_view_border_enabled", "axis_visibility_master"]);
  if (applyMode === "coord_semantic" && !supportedCoordSemanticKeys.has(coordSemanticKey(pending))) {
    return unsupported("resolve_input", "coord_semantic_not_supported");
  }
  if (applyMode === "encoding_semantic" && !supportedEncodingSemanticContextKeys.has(encodingSemanticKey(pending))) {
    return unsupported("resolve_input", "encoding_semantic_not_supported");
  }
  if (applyMode === "encoding_semantic" && !canResolveEncodingSemanticLocally(optionLike, pending)) {
    return unsupported("resolve_input", "encoding_semantic_guard_failed");
  }
  if (applyMode === "scale_semantic" && !supportedScaleSemanticKeys.has(scaleSemanticKey(pending))) {
    return unsupported("resolve_input", "scale_semantic_not_supported");
  }
  if (applyMode === "transform_semantic" && !supportedTransformSemanticKeys.has(transformSemanticKey(pending))) {
    return unsupported("resolve_input", "transform_semantic_not_supported");
  }
  if (applyMode === "facet_semantic" && !supportedFacetSemanticKeys.has(facetSemanticKey(pending))) {
    return unsupported("resolve_input", "facet_semantic_not_supported");
  }

  const updated = cloneValue(optionLike);
  if (!updated || typeof updated !== "object") return unsupported("resolve_input", "clone_failed");
  if (!updated.final_spec || typeof updated.final_spec !== "object") {
    return unsupported("resolve_input", "final_spec_missing");
  }
  if (!Array.isArray(updated.pending_inputs)) {
    return unsupported("resolve_input", "pending_inputs_missing");
  }
  const updatedPending = updated.pending_inputs[pendingIndex];
  if (!updatedPending || typeof updatedPending !== "object") {
    return unsupported("resolve_input", "pending_invalid");
  }
  const datasetColumns = Array.isArray(payload && payload.dataset_columns) ? payload.dataset_columns : [];
  const appliedValue = sanitizePendingInputValue(updatedPending, payload.value);
  let applied = false;
  const updatedApplyMode = String(updatedPending.apply_mode || "json_pointer").trim().toLowerCase();
  if (updatedApplyMode === "aggregate_target_channel") {
    const aggregateApplied = applyAggregateTargetChannelLocal({
      spec: updated.final_spec,
      targetChannel: appliedValue,
      datasetColumns,
    });
    if (aggregateApplied && Array.isArray(aggregateApplied.warnings) && aggregateApplied.warnings.length) {
      const warnings = Array.isArray(updated.warning_codes)
        ? updated.warning_codes.map((item) => String(item || "").trim()).filter(Boolean)
        : [];
      updated.warning_codes = Array.from(new Set(warnings.concat(aggregateApplied.warnings)));
    }
    applied = Boolean(aggregateApplied && aggregateApplied.applied);
  } else if (updatedApplyMode === "coord_semantic") {
    applied = applyCoordSemanticPending(updated.final_spec, updatedPending, appliedValue);
  } else if (updatedApplyMode === "encoding_semantic") {
    applied = applyEncodingSemanticPending(updated.final_spec, updated, updatedPending, appliedValue, datasetColumns);
  } else if (updatedApplyMode === "scale_semantic") {
    applied = applyScaleSemanticPending(updated.final_spec, updatedPending, appliedValue, datasetColumns, updated);
  } else if (updatedApplyMode === "transform_semantic") {
    applied = applyTransformSemanticPending(updated.final_spec, updated, updatedPending, appliedValue, datasetColumns);
  } else if (updatedApplyMode === "facet_semantic") {
    applied = applyFacetSemanticPending(updated.final_spec, updated, updatedPending, appliedValue, datasetColumns);
  } else {
    const actionTarget = axisTitleStyleActionTarget(updatedPending.action_unit_id);
    if (actionTarget) {
      applied = applyAxisTitleStyleJsonPointer(
        updated.final_spec,
        actionTarget,
        String(updatedPending.target_json_pointer || ""),
        appliedValue
      );
    } else {
      applied = setJsonPointerValue(updated.final_spec, String(updatedPending.target_json_pointer || ""), appliedValue);
    }
    if (applied && kind === "field_mapping") {
      const targetPointer = String(updatedPending.target_json_pointer || "").trim();
      const mappedField = String(appliedValue || "").trim();
      if (targetPointer.endsWith("/field")) {
        const typePointer = `${targetPointer.slice(0, -"/field".length)}/type`;
        const inferred = inferColumnTypeFromDatasetColumns(datasetColumns, mappedField);
        const vegaType = vegaLiteTypeFromInferred(inferred);
        const pointerTokens = parseJsonPointer(targetPointer);
        if (vegaType) {
          setJsonPointerValue(updated.final_spec, typePointer, vegaType);
          if (vegaType !== "quantitative") {
            if (Array.isArray(pointerTokens) && pointerTokens.length >= 1) {
              const channelPointer = buildJsonPointer(pointerTokens.slice(0, -1));
              const channelDef = getJsonPointerValue(updated.final_spec, channelPointer);
              if (channelDef && typeof channelDef === "object") {
                delete channelDef.bin;
                delete channelDef.aggregate;
              }
            }
          }
          if (Array.isArray(pointerTokens) && pointerTokens.length >= 2) {
            const channelPointer = buildJsonPointer(pointerTokens.slice(0, -1));
            const channelDef = getJsonPointerValue(updated.final_spec, channelPointer);
            if (channelDef && typeof channelDef === "object") {
              syncAxisScaleNiceDefault(channelDef, pointerTokens[pointerTokens.length - 2], vegaType);
            }
          }
        }
        updatedPending.resolved_value = mappedField;
      }
    }
  }
  if (!applied) return unsupported("resolve_input", "pointer_apply_failed");
  if (kind === "field_mapping") {
    const mappedField = String(appliedValue || "").trim();
    if (mappedField) {
      syncTransformModeDefaultForFieldSelection(updated, updatedPending, mappedField, datasetColumns);
      syncPaletteDefaultsForFieldSelection(updated, updatedPending, mappedField, datasetColumns);
    }
  }
  updatedPending.resolved_value = appliedValue;
  updatedPending.status = "selected";

  if (updatedApplyMode === "encoding_semantic") {
    refreshEncodePropertyPendingRequirements(updated.pending_inputs);
  }
  if (updatedApplyMode === "coord_semantic") {
    refreshAxisTitlePendingRequirements(updated.pending_inputs);
    // When master toggle changes, sync the 4 individual visibility booleans
    if (coordSemanticKey(updatedPending) === "axis_visibility_master") {
      const masterValue = String(appliedValue || "").trim().toLowerCase();
      const actionUnitId = String(updatedPending.action_unit_id || "").trim();
      if (masterValue === "on" || masterValue === "off") {
        const boolValue = masterValue === "on";
        updated.pending_inputs.forEach((item) => {
          if (!item || typeof item !== "object") return;
          if (String(item.action_unit_id || "").trim() !== actionUnitId) return;
          if (String(item.apply_mode || "").trim() !== "json_pointer") return;
          if (String(item.kind || "").trim() !== "boolean") return;
          item.default_value = boolValue;
          item.resolved_value = boolValue;
          item.status = "selected";
        });
      }
    }
  }
  // When an individual visibility boolean is resolved via json_pointer,
  // auto-switch the master toggle to "custom" if it exists
  if (updatedApplyMode === "json_pointer" && String(updatedPending.kind || "").trim() === "boolean") {
    const actionUnitId = String(updatedPending.action_unit_id || "").trim();
    const masterPending = updated.pending_inputs.find((item) =>
      item && typeof item === "object" &&
      String(item.action_unit_id || "").trim() === actionUnitId &&
      String(item.semantic_key || "").trim() === "axis_visibility_master"
    );
    if (masterPending) {
      masterPending.resolved_value = "custom";
      masterPending.default_value = "custom";
      masterPending.status = "selected";
    }
  }
  if (updatedApplyMode === "transform_semantic") {
    const semanticKey = transformSemanticKey(updatedPending);
    if (semanticKey.startsWith("filter_")) {
      refreshFilterDynamicPendingInputs(updated, updatedPending, datasetColumns);
    }
    if (String(updatedPending.transform_op || "").trim().toLowerCase() === "window") {
      refreshWindowPendingRequirements(updated, updatedPending);
    }
    if (String(updatedPending.transform_op || "").trim().toLowerCase() === "regression") {
      refreshRegressionPendingRequirements(updated, updatedPending, datasetColumns);
    }
  }
  recomputePendingStatuses(updated.pending_inputs, updatedPending.input_id);
  try {
    refreshRegressionDisplayBundle(updated, datasetColumns);
  } catch (_) {
    updated.display_spec = cloneValue(updated.final_spec);
    updated.thumbnail_spec = cloneValue(updated.final_spec);
    updated.display_spec_hash = "";
  }

  const requiredPendingCount = updated.pending_inputs.filter(
    (item) => item && item.required && String(item.status || "").trim().toLowerCase() !== "selected"
  ).length;
  const validity = updated.validity && typeof updated.validity === "object" ? updated.validity : { is_valid: true };
  const isValid = Boolean(validity.is_valid !== false);
  updated.selectable = isValid && requiredPendingCount === 0;
  if (!isValid) {
    updated.status = "failed";
  } else if (requiredPendingCount > 0) {
    updated.status = "needs_input";
  } else if (updated.fallback_used) {
    updated.status = "fallback";
  } else {
    updated.status = "ready";
  }

  // Keep no-spec-change and selectability semantics aligned with commit-time validation.
  const sessionId = String(payload && payload.session_id ? payload.session_id : "").trim();
  if (sessionId) {
    try {
      const validated = validateOptionLocal(workerState.sessionStore, {
        session_id: sessionId,
        option: updated,
      });
      if (validated && validated.option && typeof validated.option === "object") {
        return {
          option: validated.option,
          resolved_by_worker: true,
        };
      }
    } catch (_) {
      // Fall through to raw resolved payload.
    }
  }

  return {
    option: updated,
    resolved_by_worker: true,
  };
}

function isCompositeDisplaySpec(spec) {
  if (!spec || typeof spec !== "object") return false;
  if (Array.isArray(spec.layer) && spec.layer.length > 0) return true;
  if (Array.isArray(spec.hconcat) && spec.hconcat.length > 0) return true;
  if (Array.isArray(spec.vconcat) && spec.vconcat.length > 0) return true;
  if (Array.isArray(spec.concat) && spec.concat.length > 0) return true;
  return false;
}

function previewInputLocally(payload) {
  const layerSyncMode = String(payload && payload.layer_sync_mode ? payload.layer_sync_mode : "")
    .trim()
    .toLowerCase();
  if (layerSyncMode && layerSyncMode !== "not_sync") {
    return unsupported("preview_input", "layer_sync_not_supported");
  }
  const optionLike = payload && typeof payload.option === "object" ? payload.option : null;
  if (!optionLike) return unsupported("preview_input", "missing_option");
  const displaySpec = optionLike.display_spec && typeof optionLike.display_spec === "object" ? optionLike.display_spec : null;
  if (displaySpec && isCompositeDisplaySpec(displaySpec)) {
    return unsupported("preview_input", "composed_display_not_supported");
  }
  const resolved = resolveInputLocally(payload);
  if (resolved && typeof resolved === "object" && resolved.unsupported) {
    return unsupported("preview_input", String(resolved.reason || "resolve_not_supported"));
  }
  const option = resolved && typeof resolved.option === "object" ? resolved.option : null;
  if (!option || !option.final_spec || typeof option.final_spec !== "object") {
    return unsupported("preview_input", "preview_spec_missing");
  }
  const previewSpec = cloneValue(option.final_spec);
  return {
    preview_spec: previewSpec,
    display_spec: previewSpec,
    resolved_by_worker: true,
  };
}

function contextKeyFromPayload(payload) {
  const token = String(payload && payload.context_key ? payload.context_key : "").trim();
  return token;
}

function recommendNextFromCache(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (contextKey && workerState.recommendationCache.has(contextKey)) {
    const cached = workerState.recommendationCache.get(contextKey);
    if (!cached || typeof cached !== "object") {
      return unsupported("recommend_next", "cached_recommendation_invalid");
    }
    const recommendation = cloneValue(cached);
    recommendation.cached = true;
    recommendation.cached_context_key = contextKey;
    return recommendation;
  }
  const runtimeContext =
    payload && payload.runtime_context && typeof payload.runtime_context === "object"
      ? payload.runtime_context
      : null;
  if (!runtimeContext) {
    return unsupported("recommend_next", contextKey ? "no_cached_recommendation" : "missing_runtime_context");
  }
  const bootstrapPayload =
    workerState.bootstrapPayload && typeof workerState.bootstrapPayload === "object"
      ? workerState.bootstrapPayload
      : {};
  const recommendation = recommendNextRuntime({
    context: {
      ...runtimeContext,
      context_key: contextKey,
      recommendation_scope: String(payload && payload.recommendation_scope ? payload.recommendation_scope : runtimeContext.recommendation_scope || "both"),
    },
    graphIndex: workerState.graphIndex || {},
    aliasMaps:
      bootstrapPayload.action_alias_maps && typeof bootstrapPayload.action_alias_maps === "object"
        ? bootstrapPayload.action_alias_maps
        : {},
    policyConstants:
      bootstrapPayload.policy_constants && typeof bootstrapPayload.policy_constants === "object"
        ? bootstrapPayload.policy_constants
        : {},
    recommenderConstants:
      bootstrapPayload.recommender_constants && typeof bootstrapPayload.recommender_constants === "object"
        ? bootstrapPayload.recommender_constants
        : {},
  });
  if (!recommendation || typeof recommendation !== "object") {
    return unsupported("recommend_next", "local_recommendation_invalid");
  }
  if (contextKey) {
    workerState.recommendationCache.set(contextKey, cloneValue(recommendation));
  }
  recommendation.local_recommended = true;
  recommendation.cached_context_key = contextKey;
  return recommendation;
}

function generateOptionsFromCache(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (contextKey && workerState.optionCache.has(contextKey)) {
    const cached = workerState.optionCache.get(contextKey);
    if (!cached || typeof cached !== "object") {
      return unsupported("generate_options", "cached_options_invalid");
    }
    const optionIds = Array.isArray(cached.option_ids) ? cached.option_ids.map((id) => String(id || "").trim()).filter(Boolean) : [];
    const payloadCached = contextKey && workerState.optionPayloadCache.has(contextKey)
      ? workerState.optionPayloadCache.get(contextKey)
      : null;
    const options = Array.isArray(payloadCached && payloadCached.options) ? cloneValue(payloadCached.options) : null;
    return {
      option_ids: optionIds,
      options,
      recommendation_scope: String(cached.recommendation_scope || payload.recommendation_scope || "both"),
      cached: true,
      cached_context_key: contextKey,
    };
  }
  const runtimeContext =
    payload && payload.runtime_context && typeof payload.runtime_context === "object"
      ? payload.runtime_context
      : null;
  if (!runtimeContext) {
    return unsupported("generate_options", contextKey ? "no_cached_options" : "missing_runtime_context");
  }
  let recommendation = null;
  if (contextKey && workerState.recommendationCache.has(contextKey)) {
    recommendation = workerState.recommendationCache.get(contextKey);
  }
  if (!recommendation && payload && payload.recommendation && typeof payload.recommendation === "object") {
    recommendation = payload.recommendation;
  }
  if (!recommendation || typeof recommendation !== "object") {
    return unsupported("generate_options", "missing_recommendation_for_local_materialize");
  }
  const bootstrapPayload =
    workerState.bootstrapPayload && typeof workerState.bootstrapPayload === "object"
      ? workerState.bootstrapPayload
      : {};
  const materialized = materializeOptionsRuntime({
    recommendation,
    context: {
      ...runtimeContext,
      active_track_spec: (() => {
        const session = workerState.sessionStore && workerState.sessionStore.session && typeof workerState.sessionStore.session === "object"
          ? workerState.sessionStore.session
          : null;
        const activeTrackId = String(runtimeContext && runtimeContext.active_track_id ? runtimeContext.active_track_id : session && session.active_track_id ? session.active_track_id : "").trim();
        const activeTrack = activeTrackId && session && session.mark_tracks && typeof session.mark_tracks === "object"
          ? session.mark_tracks[activeTrackId]
          : null;
        return activeTrack && activeTrack.spec && typeof activeTrack.spec === "object"
          ? cloneValue(activeTrack.spec)
          : null;
      })(),
      recommendation_scope: String(payload && payload.recommendation_scope ? payload.recommendation_scope : runtimeContext.recommendation_scope || "both"),
    },
    aliasMaps:
      bootstrapPayload.action_alias_maps && typeof bootstrapPayload.action_alias_maps === "object"
        ? bootstrapPayload.action_alias_maps
        : {},
  });
  if (!materialized || typeof materialized !== "object") {
    return unsupported("generate_options", "local_materialize_invalid");
  }
  if (materialized.unsupported) {
    return unsupported("generate_options", `local_materialize_${String(materialized.reason || "unsupported")}`);
  }
  const optionIds = Array.isArray(materialized.option_ids)
    ? materialized.option_ids.map((id) => String(id || "").trim()).filter(Boolean)
    : [];
  const options = Array.isArray(materialized.options) ? cloneValue(materialized.options) : [];
  const scopeToken = String(materialized.recommendation_scope || payload.recommendation_scope || "both");
  if (contextKey) {
    workerState.optionCache.set(contextKey, {
      option_ids: optionIds,
      recommendation_scope: scopeToken,
    });
    workerState.optionPayloadCache.set(contextKey, {
      options: cloneValue(options),
      recommendation_scope: scopeToken,
    });
  }
  return {
    option_ids: optionIds,
    options,
    recommendation_scope: scopeToken,
    local_materialized: true,
    cached_context_key: contextKey,
  };
}

function rememberRecommendation(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (!contextKey) return unsupported("remember_recommendation", "missing_context_key");
  const recommendation = payload && payload.recommendation && typeof payload.recommendation === "object"
    ? payload.recommendation
    : null;
  if (!recommendation) return unsupported("remember_recommendation", "missing_recommendation");
  workerState.recommendationCache.set(contextKey, cloneValue(recommendation));
  return {
    remembered: true,
    context_key: contextKey,
    cache_size: workerState.recommendationCache.size,
  };
}

function rememberGenerateOptions(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (!contextKey) return unsupported("remember_generate_options", "missing_context_key");
  const optionIds = Array.isArray(payload && payload.option_ids) ? payload.option_ids : [];
  workerState.optionCache.set(contextKey, {
    option_ids: optionIds.map((id) => String(id || "").trim()).filter(Boolean),
    recommendation_scope: String(payload && payload.recommendation_scope ? payload.recommendation_scope : "both"),
  });
  return {
    remembered: true,
    context_key: contextKey,
    cache_size: workerState.optionCache.size,
  };
}

function rememberOptionsPayload(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (!contextKey) return unsupported("remember_options_payload", "missing_context_key");
  const options = Array.isArray(payload && payload.options) ? payload.options : [];
  workerState.optionPayloadCache.set(contextKey, {
    options: cloneValue(options),
    recommendation_scope: String(payload && payload.recommendation_scope ? payload.recommendation_scope : "both"),
  });
  const MAX_CACHE_SIZE = 64;
  while (workerState.optionPayloadCache.size > MAX_CACHE_SIZE) {
    const oldest = workerState.optionPayloadCache.keys().next();
    if (!oldest || oldest.done) break;
    workerState.optionPayloadCache.delete(oldest.value);
  }
  return {
    remembered: true,
    context_key: contextKey,
    cache_size: workerState.optionPayloadCache.size,
  };
}

function getOptionsPayload(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (!contextKey) return unsupported("get_options_payload", "missing_context_key");
  if (!workerState.optionPayloadCache.has(contextKey)) {
    return unsupported("get_options_payload", "no_cached_options_payload");
  }
  const cached = workerState.optionPayloadCache.get(contextKey);
  const options = Array.isArray(cached && cached.options) ? cached.options : [];
  return {
    options: cloneValue(options),
    recommendation_scope: String(
      cached && cached.recommendation_scope ? cached.recommendation_scope : payload && payload.recommendation_scope ? payload.recommendation_scope : "both"
    ),
    cached: true,
    cached_context_key: contextKey,
  };
}

function toggleStepDryRunFromCache(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (!contextKey) return unsupported("toggle_step_dry_run", "missing_context_key");
  if (!workerState.toggleDryRunCache.has(contextKey)) {
    return unsupported("toggle_step_dry_run", "no_cached_toggle_preview");
  }
  const cached = workerState.toggleDryRunCache.get(contextKey);
  if (!cached || typeof cached !== "object") {
    return unsupported("toggle_step_dry_run", "cached_toggle_preview_invalid");
  }
  const optionLike = cached.option && typeof cached.option === "object" ? cached.option : null;
  if (!optionLike) return unsupported("toggle_step_dry_run", "cached_toggle_preview_missing_option");
  return {
    option: cloneValue(optionLike),
    cached: true,
    cached_context_key: contextKey,
  };
}

function rememberToggleStepDryRun(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (!contextKey) return unsupported("remember_toggle_step_dry_run", "missing_context_key");
  const optionLike = payload && payload.option && typeof payload.option === "object" ? payload.option : null;
  if (!optionLike) return unsupported("remember_toggle_step_dry_run", "missing_option");
  workerState.toggleDryRunCache.delete(contextKey);
  workerState.toggleDryRunCache.set(contextKey, {
    option: cloneValue(optionLike),
  });
  const MAX_CACHE_SIZE = 256;
  while (workerState.toggleDryRunCache.size > MAX_CACHE_SIZE) {
    const oldest = workerState.toggleDryRunCache.keys().next();
    if (!oldest || oldest.done) break;
    workerState.toggleDryRunCache.delete(oldest.value);
  }
  return {
    remembered: true,
    context_key: contextKey,
    cache_size: workerState.toggleDryRunCache.size,
  };
}

function normalizedIntList(rawValues) {
  if (!Array.isArray(rawValues)) return [];
  const seen = new Set();
  const out = [];
  rawValues.forEach((value) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) return;
    if (seen.has(parsed)) return;
    seen.add(parsed);
    out.push(parsed);
  });
  out.sort((a, b) => a - b);
  return out;
}

function toggleStepApplyLocally(payload) {
  const optionLike = payload && payload.option && typeof payload.option === "object" ? payload.option : null;
  if (!optionLike) return unsupported("toggle_step_apply", "missing_option");
  const members = Array.isArray(optionLike.members)
    ? optionLike.members.map((member) => String(member || "").trim()).filter(Boolean)
    : [];
  if (members.length === 0) return unsupported("toggle_step_apply", "missing_members");
  const stepIndex = Number(payload && payload.step_index);
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= members.length) {
    return unsupported("toggle_step_apply", "invalid_step_index");
  }
  const enabled = Boolean(payload && payload.enabled);

  const updated = cloneValue(optionLike);
  if (!updated || typeof updated !== "object") return unsupported("toggle_step_apply", "clone_failed");
  const disabledSet = new Set(normalizedIntList(updated.disabled_step_indices));
  if (enabled) {
    disabledSet.delete(stepIndex);
  } else {
    disabledSet.add(stepIndex);
  }
  const disabled = Array.from(disabledSet.values()).sort((a, b) => a - b);
  updated.disabled_step_indices = disabled;

  const enabledCount = members.length - disabled.length;
  if (enabledCount <= 0) {
    updated.selectable = false;
    updated.status = "failed";
    updated.error_summary = "At least one trajectory step must remain enabled.";
    const warnings = Array.isArray(updated.warning_codes)
      ? updated.warning_codes.map((item) => String(item || "").trim()).filter(Boolean)
      : [];
    if (!warnings.includes("all_steps_disabled")) warnings.push("all_steps_disabled");
    warnings.sort();
    updated.warning_codes = warnings;
  }
  return {
    option: updated,
    simulated: true,
  };
}

function toggleStepApply(payload) {
  const contextKey = contextKeyFromPayload(payload);
  if (contextKey && workerState.toggleDryRunCache.has(contextKey)) {
    const cached = workerState.toggleDryRunCache.get(contextKey);
    const optionLike = cached && cached.option && typeof cached.option === "object" ? cached.option : null;
    if (optionLike) {
      return {
        option: cloneValue(optionLike),
        cached: true,
        cached_context_key: contextKey,
      };
    }
  }
  return toggleStepApplyLocally(payload);
}

function buildGraphIndex(graphData) {
  const payload = graphData && typeof graphData === "object" ? graphData : {};
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  const edges = Array.isArray(payload.edges) ? payload.edges : [];
  const nodeFreqById = Object.create(null);
  const outboundBySource = Object.create(null);
  const inboundByTarget = Object.create(null);
  const pairWeight = Object.create(null);

  nodes.forEach((node) => {
    if (!node || typeof node !== "object") return;
    const id = String(node.id || "").trim();
    if (!id) return;
    const frequency = Number(node.frequency);
    nodeFreqById[id] = Number.isFinite(frequency) ? frequency : 0;
  });

  edges.forEach((edge) => {
    if (!edge || typeof edge !== "object") return;
    const source = String(edge.source || "").trim();
    const target = String(edge.target || "").trim();
    if (!source || !target) return;
    const weight = Number(edge.weight);
    const normalized = {
      source,
      target,
      weight: Number.isFinite(weight) ? weight : 0,
    };
    const pairKey = String(edge.pair_key || "").trim();
    const normalizedPairKey = pairKey || (source <= target ? `${source}||${target}` : `${target}||${source}`);
    const currentPairWeight = Number(pairWeight[normalizedPairKey] || 0);
    if (Number(normalized.weight) > currentPairWeight) {
      pairWeight[normalizedPairKey] = Number(normalized.weight);
    }
    if (!Array.isArray(outboundBySource[source])) outboundBySource[source] = [];
    if (!Array.isArray(inboundByTarget[target])) inboundByTarget[target] = [];
    outboundBySource[source].push(normalized);
    inboundByTarget[target].push(normalized);
  });

  return {
    node_count: Object.keys(nodeFreqById).length,
    edge_count: edges.length,
    node_freq_by_id: nodeFreqById,
    pair_weight: pairWeight,
    outbound_by_source: outboundBySource,
    inbound_by_target: inboundByTarget,
  };
}

async function handleWorkerCommand(cmd, payload) {
  if (cmd === "bootstrap") {
    workerState.bootstrapped = true;
    workerState.bootstrapPayload = payload;
    workerState.graphIndex = buildGraphIndex(payload.graph_data);
    workerState.optionCache.clear();
    workerState.optionPayloadCache.clear();
    workerState.recommendationCache.clear();
    workerState.toggleDryRunCache.clear();

    const policy = payload && payload.policy_constants && typeof payload.policy_constants === "object"
      ? payload.policy_constants
      : {};
    const historyCap = Number(policy.history_cap);
    const datasetLimitMb = Number(policy.dataset_limit_mb);
    const datasetLimitRows = Number(policy.dataset_limit_rows);
    workerState.sessionStore.history_cap = Number.isFinite(historyCap) && historyCap > 0 ? Math.round(historyCap) : 200;
    workerState.sessionStore.dataset_limit_mb = Number.isFinite(datasetLimitMb) && datasetLimitMb > 0 ? datasetLimitMb : 50;
    workerState.sessionStore.dataset_limit_rows = Number.isFinite(datasetLimitRows) && datasetLimitRows > 0 ? Math.round(datasetLimitRows) : 500000;

    return {
      ready: true,
      runtime_contract_version: String(payload.runtime_contract_version || ""),
      graph_node_count: workerState.graphIndex ? Number(workerState.graphIndex.node_count || 0) : 0,
      graph_edge_count: workerState.graphIndex ? Number(workerState.graphIndex.edge_count || 0) : 0,
      history_cap: Number(workerState.sessionStore.history_cap || 200),
      dataset_limit_mb: Number(workerState.sessionStore.dataset_limit_mb || 50),
      dataset_limit_rows: Number(workerState.sessionStore.dataset_limit_rows || 500000),
    };
  }
  if (cmd === "health") {
    return {
      ready: workerState.bootstrapped,
      runtime_contract_version: String(
        workerState.bootstrapPayload && workerState.bootstrapPayload.runtime_contract_version
          ? workerState.bootstrapPayload.runtime_contract_version
          : ""
      ),
      has_local_session: Boolean(workerState.sessionStore && workerState.sessionStore.session),
    };
  }

  // Local lifecycle / state / history / commit commands.
  if (cmd === "create_session_local") {
    return createSessionLocal(workerState.sessionStore, payload);
  }
  if (cmd === "select_columns_local") {
    return selectColumnsLocal(workerState.sessionStore, payload);
  }
  if (cmd === "set_recommendation_mode_local") {
    return setRecommendationModeLocal(workerState.sessionStore, payload);
  }
  if (cmd === "recommend_marks_local") {
    return recommendMarksLocal(workerState.sessionStore, payload);
  }
  if (cmd === "select_mark_local") {
    return selectMarkLocal(workerState.sessionStore, payload);
  }
  if (cmd === "add_mark_local") {
    return addMarkLocal(workerState.sessionStore, payload);
  }
  if (cmd === "set_active_track_local") {
    return setActiveTrackLocal(workerState.sessionStore, payload);
  }
  if (cmd === "validate_option_local") {
    return validateOptionLocal(workerState.sessionStore, payload);
  }
  if (cmd === "commit_option_local") {
    return commitOptionLocal(workerState.sessionStore, payload);
  }
  if (cmd === "jump_history_local") {
    return jumpHistoryLocal(workerState.sessionStore, payload);
  }
  if (cmd === "get_state") {
    return getStateLocal(workerState.sessionStore, payload);
  }
  if (cmd === "debug_state") {
    return buildDebugSnapshot(workerState.sessionStore, payload);
  }
  if (cmd === "export_snapshot") {
    return exportSnapshotLocal(workerState.sessionStore, {
      ...payload,
      runtime_contract_version: String(
        workerState.bootstrapPayload && workerState.bootstrapPayload.runtime_contract_version
          ? workerState.bootstrapPayload.runtime_contract_version
          : ""
      ),
    });
  }
  if (cmd === "import_snapshot") {
    return importSnapshotLocal(workerState.sessionStore, payload);
  }

  if (cmd === "toggle_step_dry_run") {
    return toggleStepDryRunFromCache(payload);
  }
  if (cmd === "remember_toggle_step_dry_run") {
    return rememberToggleStepDryRun(payload);
  }
  if (cmd === "toggle_step_apply") {
    return toggleStepApply(payload);
  }
  if (cmd === "recommend_next") {
    return recommendNextFromCache(payload);
  }
  if (cmd === "generate_options") {
    return generateOptionsFromCache(payload);
  }
  if (cmd === "remember_recommendation") {
    return rememberRecommendation(payload);
  }
  if (cmd === "remember_generate_options") {
    return rememberGenerateOptions(payload);
  }
  if (cmd === "remember_options_payload") {
    return rememberOptionsPayload(payload);
  }
  if (cmd === "get_options_payload") {
    return getOptionsPayload(payload);
  }
  if (cmd === "resolve_input") {
    return resolveInputLocally(payload);
  }
  if (cmd === "preview_input") {
    return previewInputLocally(payload);
  }
  throw new Error(`unknown_worker_command:${cmd}`);
}

self.onmessage = (event) => {
  const data = event && event.data && typeof event.data === "object" ? event.data : {};
  const id = Number(data.id || 0);
  const cmd = String(data.cmd || "").trim();
  const payload = data.payload && typeof data.payload === "object" ? data.payload : {};
  Promise.resolve(handleWorkerCommand(cmd, payload))
    .then((result) => {
      ok(id, result);
    })
    .catch((err) => {
      fail(id, String(err && err.message ? err.message : err));
    });
};

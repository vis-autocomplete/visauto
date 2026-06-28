import {
  SUPPORTED_TRANSFORM_SEMANTIC_KEYS,
  applyTransformSemanticPendingLocal,
  applyAggregateTargetChannelLocal,
} from "./transform_runtime_core.js";
import {
  buildRegressionOverlayTracks,
  containsRegressionTransform,
  isRegressionOverlayOption,
} from "../vendor/recommendation-engine/client_runtime/regression_overlay_core.js";

export function createLocalPreviewPipeline({
  state,
  api,
  optionScopeFor,
  latestOptionSnapshot,
  cloneSpec,
  setJsonPointerValue,
  encodeChannelFromActionId,
  enforceRuleAxisExclusivityLocal,
  normalizeScaleDomainBoundsForLocalPreview,
  normalizeFilterRangeBoundsForLocalPreview,
  applyLocalEncodingSemanticPreview,
  applyLocalFacetSemanticPreview,
  applyLocalScaleSemanticPreview,
  encodeTransformModePendingForAction,
  pendingEffectiveValue,
  encodeAggregateOpPendingForAction,
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  normalizeLayerSyncMode,
  getOptionLayerSyncMode,
}) {
  const LEGEND_CHANNELS = ["color", "fill", "stroke", "size", "shape", "opacity"];
  const LEGEND_EXPLICIT_LAYOUT_KEYS = ["orient", "symbolDirection", "gradientDirection", "legendX", "legendY"];
  const ALLOWED_TRANSFORM_SEMANTIC_KEYS = SUPPORTED_TRANSFORM_SEMANTIC_KEYS;
  const DISPLAY_DEFAULT_ENCODING_SEMANTIC_KEYS = new Set([
    "encode_transform_mode",
    "encode_aggregate_op",
    "encode_bin_maxbins",
    "encode_dual_bin_color_mode",
    "encode_bar_color_layout",
    "encode_theta_stack_mode",
  ]);
  const PREVIEW_OPTION_PAYLOAD_CACHE_LIMIT = 96;
  const previewOptionPayloadCache = new Map();
  const inflightPreviewOptionPayloadRequests = new Map();

  function previewOptionPayloadCacheKey(latest, optionScope, layerSyncMode) {
    const optionToken = String(latest && latest.option_id ? latest.option_id : "").trim();
    const scopeToken = String(optionScope || "").trim().toLowerCase();
    const modeToken = String(layerSyncMode || "").trim().toLowerCase();
    const displayHashToken = String(latest && latest.display_spec_hash ? latest.display_spec_hash : "").trim();
    return `${String(state.sessionId || "").trim()}|${optionToken}|${scopeToken}|${modeToken}|${displayHashToken || "nohash"}`;
  }

  function clonePreviewPayload(payload) {
    if (!payload || typeof payload !== "object") return null;
    try {
      return cloneSpec(payload);
    } catch (_) {
      return payload;
    }
  }

  function touchPreviewOptionPayloadCacheEntry(cacheKey, entry) {
    previewOptionPayloadCache.delete(cacheKey);
    previewOptionPayloadCache.set(cacheKey, entry);
    while (previewOptionPayloadCache.size > PREVIEW_OPTION_PAYLOAD_CACHE_LIMIT) {
      const oldestKey = previewOptionPayloadCache.keys().next().value;
      if (!oldestKey) break;
      previewOptionPayloadCache.delete(oldestKey);
    }
  }

  function clonePreviewPayloadBundle(bundle, latest, optionScope) {
    if (!bundle || typeof bundle !== "object") return null;
    return {
      latest,
      optionScope,
      payload: clonePreviewPayload(bundle.payload),
    };
  }

  function buildLocalPreviewOptionPayload(latest, layerSyncMode) {
    if (!latest || typeof latest !== "object") return null;
    const modeToken = String(layerSyncMode || "").trim().toLowerCase() === "sync" ? "sync" : "not_sync";
    // Always materialize display previews from default-applied track spec so that
    // pending defaults (for example aggregate mean, bin maxbins, etc.) are reflected
    // consistently across preview, thumbnail, and code-diff views.
    const baseTrackSpec = buildTrackSpecWithPendingDefaults(latest) || latest.final_spec;
    const previewSpec = baseTrackSpec && typeof baseTrackSpec === "object"
      ? cloneSpec(baseTrackSpec)
      : null;
    if (!previewSpec) return null;
    let displaySpecRaw = null;
    if (isRegressionOverlayOption(latest) && containsRegressionTransform(previewSpec)) {
      const overlay = buildRegressionOverlayTracks({
        sourceTrackSpec:
          latest.regression_overlay_source_spec && typeof latest.regression_overlay_source_spec === "object"
            ? latest.regression_overlay_source_spec
            : latest.final_spec,
        regressionResolvedSpec: previewSpec,
        datasetColumns:
          state && state.state && Array.isArray(state.state.dataset_columns)
            ? state.state.dataset_columns
            : [],
        inferTypeForField: (fieldName) => inferColumnTypeFromState(fieldName),
      });
      displaySpecRaw = overlay && overlay.display_spec && typeof overlay.display_spec === "object"
        ? overlay.display_spec
        : null;
    }
    if (!displaySpecRaw) {
      displaySpecRaw = buildDisplayPreviewWithLayerSync(latest, previewSpec, modeToken);
    }
    if (!displaySpecRaw && modeToken === "not_sync") {
      displaySpecRaw = optionDisplaySpec(latest) || cloneSpec(previewSpec);
    }
    if (!displaySpecRaw || typeof displaySpecRaw !== "object") return null;
    const displaySpec = sanitizePreviewSpecForRender(displaySpecRaw, previewSpec);
    if (!displaySpec || typeof displaySpec !== "object") return null;
    return {
      preview_spec: previewSpec,
      display_spec: displaySpec,
      display_spec_hash: String(latest.display_spec_hash || "").trim(),
      local_preview_payload: true,
    };
  }

  function channelUsesLegend(definition) {
    if (!definition || typeof definition !== "object") return false;
    if (definition.legend === false) return false;
    const field = String(definition.field || "").trim();
    return field.length > 0;
  }

  function channelPrefersGradientLegendDirection(channel, channelDef) {
    const channelToken = String(channel || "").trim().toLowerCase();
    if (!["color", "fill", "stroke"].includes(channelToken)) return false;
    if (!channelDef || typeof channelDef !== "object") return false;
    const field = String(channelDef.field || "").trim();
    if (!field) return false;
    const typeToken = String(channelDef.type || "").trim().toLowerCase();
    if (!["quantitative", "temporal"].includes(typeToken)) return false;
    const binValue = channelDef.bin;
    if (binValue === true || (binValue && typeof binValue === "object") || String(binValue || "").trim().toLowerCase() === "binned") {
      return false;
    }
    const scale = channelDef.scale;
    if (scale && typeof scale === "object") {
      const scaleType = String(scale.type || "").trim().toLowerCase();
      if (["ordinal", "point", "band", "bin-ordinal", "quantize", "quantile", "threshold"].includes(scaleType)) {
        return false;
      }
    }
    return true;
  }

  function legendCountRecursive(spec) {
    if (!spec || typeof spec !== "object") return 0;
    let count = 0;
    const encoding = spec.encoding;
    if (encoding && typeof encoding === "object") {
      count += LEGEND_CHANNELS.reduce((acc, channel) => {
        return acc + (channelUsesLegend(encoding[channel]) ? 1 : 0);
      }, 0);
    }
    ["layer", "hconcat", "vconcat", "concat"].forEach((key) => {
      const children = spec[key];
      if (!Array.isArray(children)) return;
      children.forEach((child) => {
        count += legendCountRecursive(child);
      });
    });
    if (spec.spec && typeof spec.spec === "object") {
      count += legendCountRecursive(spec.spec);
    }
    return count;
  }

  function hasExplicitLegendLayout(spec) {
    if (!spec || typeof spec !== "object") return false;
    const config = spec.config;
    if (config && typeof config === "object") {
      const legendCfg = config.legend;
      if (legendCfg && typeof legendCfg === "object") {
        if (LEGEND_EXPLICIT_LAYOUT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(legendCfg, key))) {
          return true;
        }
      }
    }
    const encoding = spec.encoding;
    if (encoding && typeof encoding === "object") {
      const hasPerChannelLayout = LEGEND_CHANNELS.some((channel) => {
        const channelDef = encoding[channel];
        if (!channelDef || typeof channelDef !== "object") return false;
        const legend = channelDef.legend;
        return legend && typeof legend === "object" && LEGEND_EXPLICIT_LAYOUT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(legend, key));
      });
      if (hasPerChannelLayout) return true;
    }
    for (const key of ["layer", "hconcat", "vconcat", "concat"]) {
      const children = spec[key];
      if (!Array.isArray(children)) continue;
      for (const child of children) {
        if (hasExplicitLegendLayout(child)) return true;
      }
    }
    if (spec.spec && typeof spec.spec === "object") {
      if (hasExplicitLegendLayout(spec.spec)) return true;
    }
    return false;
  }

  function normalizeMultiLegendEntryDirection(spec) {
    if (!spec || typeof spec !== "object") return;
    const encoding = spec.encoding;
    if (encoding && typeof encoding === "object") {
      LEGEND_CHANNELS.forEach((channel) => {
        const channelDef = encoding[channel];
        if (!channelDef || typeof channelDef !== "object") return;
        const legend = channelDef.legend;
        if (!legend || typeof legend !== "object") return;
        const directionToken = String(legend.direction || "").trim().toLowerCase();
        if ((directionToken === "horizontal" || directionToken === "vertical") &&
            !Object.prototype.hasOwnProperty.call(legend, "symbolDirection") &&
            !Object.prototype.hasOwnProperty.call(legend, "gradientDirection")) {
          if (channelPrefersGradientLegendDirection(channel, channelDef)) {
            legend.gradientDirection = directionToken;
          } else {
            legend.symbolDirection = "vertical";
          }
          channelDef.legend = legend;
          encoding[channel] = channelDef;
        }
      });
      spec.encoding = encoding;
    }
    ["layer", "hconcat", "vconcat", "concat"].forEach((key) => {
      const children = spec[key];
      if (!Array.isArray(children)) return;
      children.forEach((child) => normalizeMultiLegendEntryDirection(child));
    });
    if (spec.spec && typeof spec.spec === "object") {
      normalizeMultiLegendEntryDirection(spec.spec);
    }
  }

  function applyMultiLegendLayoutDefaults(spec) {
    if (!spec || typeof spec !== "object") return spec;
    const legendCount = legendCountRecursive(spec);
    if (legendCount < 2) return spec;
    const hasExplicitLayout = hasExplicitLegendLayout(spec);
    normalizeMultiLegendEntryDirection(spec);
    if (hasExplicitLayout) return spec;
    let config = spec.config;
    if (!config || typeof config !== "object") config = {};
    let legendCfg = config.legend;
    if (legendCfg === true || legendCfg === null || legendCfg === undefined) {
      legendCfg = {};
    }
    if (!legendCfg || typeof legendCfg !== "object") return spec;
    if (!Object.prototype.hasOwnProperty.call(legendCfg, "orient")) {
      legendCfg.orient = "right";
    }
    if (!Object.prototype.hasOwnProperty.call(legendCfg, "direction")) {
      legendCfg.direction = "horizontal";
    }
    if (!Object.prototype.hasOwnProperty.call(legendCfg, "symbolDirection")) {
      legendCfg.symbolDirection = "vertical";
    }
    config.legend = legendCfg;
    spec.config = config;
    return spec;
  }

  function markTypeToken(spec) {
    if (!spec || typeof spec !== "object") return "";
    const markDef = spec.mark;
    if (typeof markDef === "string") return String(markDef || "").trim().toLowerCase();
    if (markDef && typeof markDef === "object") return String(markDef.type || "").trim().toLowerCase();
    return "";
  }

  function shouldApplyImageSizeDefault(value) {
    if (value === null || value === undefined) return true;
    if (typeof value === "boolean") return false;
    if (typeof value === "number") return Number.isFinite(value) ? value <= 0 : false;
    if (typeof value === "string") {
      const token = String(value || "").trim();
      if (!token) return true;
      const parsed = Number.parseFloat(token);
      return Number.isFinite(parsed) ? parsed <= 0 : false;
    }
    return false;
  }

  function syncImageMarkSizeForUrlFieldMapping(spec, fieldPointer, fieldValue) {
    if (!spec || typeof spec !== "object") return;
    const tokens = String(fieldPointer || "")
      .split("/")
      .filter((token) => token);
    if (tokens.length < 3) return;
    if (tokens[0] !== "encoding" || tokens[1] !== "url" || tokens[tokens.length - 1] !== "field") return;
    const fieldName = String(fieldValue || "").trim();
    if (!fieldName) return;
    if (markTypeToken(spec) !== "image") return;

    const markDef = spec.mark;
    let markObj = null;
    if (typeof markDef === "string") {
      markObj = { type: "image" };
      spec.mark = markObj;
    } else if (markDef && typeof markDef === "object") {
      markObj = markDef;
    } else {
      return;
    }

    if (shouldApplyImageSizeDefault(markObj.height)) {
      markObj.height = 25;
    }
    delete markObj.width;
  }

  function buildLocalPreviewSpec(option, pending, value) {
    const latest = latestOptionSnapshot(option);
    if (!latest || !latest.final_spec) return null;
    const baseTrackSpec = buildTrackSpecWithPendingDefaults(latest) || latest.final_spec;
    if (!baseTrackSpec || typeof baseTrackSpec !== "object") return null;
    const applyMode = String(pending.apply_mode || "json_pointer");
    const datasetColumns = state && state.state && Array.isArray(state.state.dataset_columns) ? state.state.dataset_columns : [];
    if (applyMode === "aggregate_target_channel") {
      const spec = cloneSpec(baseTrackSpec);
      const applied = applyAggregateTargetChannelLocal({
        spec,
        targetChannel: value,
        datasetColumns,
      });
      return applied && applied.applied ? spec : null;
    }
    if (applyMode === "encoding_semantic") {
      const spec = cloneSpec(baseTrackSpec);
      if (!applyLocalEncodingSemanticPreview(spec, latest, pending, value)) return null;
      return spec;
    }
    if (applyMode === "facet_semantic") {
      const spec = cloneSpec(baseTrackSpec);
      if (!applyLocalFacetSemanticPreview(spec, latest, pending, value)) return null;
      return spec;
    }
    if (applyMode === "scale_semantic") {
      const spec = cloneSpec(baseTrackSpec);
      if (!applyLocalScaleSemanticPreview(spec, pending, value, latest)) return null;
      return spec;
    }
    if (applyMode === "coord_semantic") {
      const spec = cloneSpec(baseTrackSpec);
      const pointer = String(pending.target_json_pointer || "").trim();
      if (!pointer) return null;
      const semanticKey = String(pending.semantic_key || "").trim().toLowerCase();
      if (semanticKey === "axis_title_enabled") {
        const enabled = value === true || value === "true" || value === 1;
        if (!enabled) {
          setJsonPointerValue(spec, pointer, null);
        }
        return spec;
      }
      if (semanticKey === "coord_view_border_enabled") {
        setJsonPointerValue(spec, pointer, value);
        return spec;
      }
      if (semanticKey === "axis_visibility_master") {
        const mode = String(value || "").trim().toLowerCase();
        if (mode === "off") {
          setJsonPointerValue(spec, pointer, false);
        } else if (mode === "on") {
          const current = getJsonPointerValue(spec, pointer);
          if (current === false) setJsonPointerValue(spec, pointer, {});
          for (const prop of ["labels", "ticks", "grid", "domain"]) {
            setJsonPointerValue(spec, `${pointer}/${prop}`, true);
          }
        }
        return spec;
      }
      return null;
    }
    if (applyMode === "transform_semantic") {
      const semanticKey = String(pending.semantic_key || "");
      if (!ALLOWED_TRANSFORM_SEMANTIC_KEYS.has(semanticKey)) return null;
    } else if (applyMode !== "json_pointer") {
      return null;
    }
    if (!pending.target_json_pointer) return null;
    const spec = cloneSpec(baseTrackSpec);
    if (applyMode === "transform_semantic") {
      const optionForPreview = cloneOptionForPreview(latest);
      if (!applyTransformSemanticPendingLocal({
        spec,
        optionLike: optionForPreview,
        pending,
        value,
        datasetColumns,
      }).applied) {
        return null;
      }
    } else {
      setJsonPointerValue(spec, pending.target_json_pointer, value);
    }
    if (pending.kind === "field_mapping" && applyMode === "json_pointer") {
      applyLocalSemanticPreviewForFieldMapping(spec, latest, pending, value);
      syncImageMarkSizeForUrlFieldMapping(spec, pending.target_json_pointer, value);
      const pendingChannel = encodeChannelFromActionId(String(pending.action_unit_id || ""));
      if (pendingChannel === "x" || pendingChannel === "y") {
        enforceRuleAxisExclusivityLocal(spec, pendingChannel);
      }
    }
    normalizeScaleDomainBoundsForLocalPreview(spec, pending.target_json_pointer);
    normalizeFilterRangeBoundsForLocalPreview(spec, pending.target_json_pointer);
    return spec;
  }

  function applyLocalSemanticPreviewForFieldMapping(spec, option, fieldPending, fieldValue) {
    if (!fieldPending || typeof fieldPending !== "object") return;
    const actionUnitId = String(fieldPending.action_unit_id || "");
    if (!actionUnitId) return;

    const optionForPreview = cloneOptionForPreview(option);
    setPendingValueForPreview(optionForPreview, fieldPending.input_id, fieldValue);
    const modePending = encodeTransformModePendingForAction(optionForPreview, actionUnitId);

    let modeToken = String(pendingEffectiveValue(modePending) || "raw").trim().toLowerCase();
    const modeStatusToken = String(modePending && modePending.status ? modePending.status : "").trim().toLowerCase();
    const channelToken = String(encodeChannelFromActionId(actionUnitId) || "").trim().toLowerCase();
    const aggregatePending = encodeAggregateOpPendingForAction(optionForPreview, actionUnitId);
    const markToken = (() => {
      const markDef = spec && typeof spec === "object" ? spec.mark : null;
      if (typeof markDef === "string") return String(markDef || "").trim().toLowerCase();
      if (markDef && typeof markDef === "object") return String(markDef.type || "").trim().toLowerCase();
      return "";
    })();
    const inferredType = inferColumnTypeFromState(String(fieldValue || "").trim());
    let vlType = vegaLiteTypeFromInferred(inferredType);
    const channelDef =
      spec &&
      spec.encoding &&
      typeof spec.encoding === "object" &&
      channelToken &&
      spec.encoding[channelToken] &&
      typeof spec.encoding[channelToken] === "object"
        ? spec.encoding[channelToken]
        : null;
    // While hovering a field-mapping choice, infer the candidate field type from the
    // hovered value unless transform mode was explicitly selected by the user.
    if (channelDef && typeof channelDef === "object" && vlType && vlType !== "unknown") {
      channelDef.type = vlType;
    }
    const targetPointer = String(fieldPending.target_json_pointer || "").trim();
    if (targetPointer.endsWith("/field") && vlType && vlType !== "unknown") {
      const typePointer = `${targetPointer.slice(0, -"/field".length)}/type`;
      setJsonPointerValue(spec, typePointer, vlType);
    }
    if (channelDef && typeof channelDef === "object" && (channelToken === "x" || channelToken === "y")) {
      if (vlType === "quantitative" || vlType === "temporal") {
        if (!channelDef.scale || typeof channelDef.scale !== "object") {
          channelDef.scale = {};
        }
        if (channelDef.scale.nice === undefined) {
          channelDef.scale.nice = true;
        }
        if (vlType === "quantitative" && channelDef.scale.zero === undefined) {
          channelDef.scale.zero = false;
        }
        if (vlType !== "quantitative") {
          delete channelDef.scale.zero;
        }
      } else if (channelDef.scale && typeof channelDef.scale === "object") {
        delete channelDef.scale.nice;
        delete channelDef.scale.zero;
        if (Object.keys(channelDef.scale).length === 0) {
          delete channelDef.scale;
        }
      }
    }
    if (channelDef && typeof channelDef === "object" && (channelToken === "color" || channelToken === "fill" || channelToken === "stroke")) {
      const sourcePending = Array.isArray(optionForPreview && optionForPreview.pending_inputs)
        ? optionForPreview.pending_inputs.find((item) => {
            if (!item || typeof item !== "object") return false;
            if (String(item.action_unit_id || "").trim() !== actionUnitId) return false;
            if (String(item.apply_mode || "").trim().toLowerCase() !== "encoding_semantic") return false;
            return String(item.semantic_key || "").trim().toLowerCase() === "encode_property_value_source";
          })
        : null;
      const sourceMode = String(pendingEffectiveValue(sourcePending) || "variable").trim().toLowerCase();
      const categoricalSchemes = new Set(["tableau10", "category10", "set2", "dark2", "accent", "pastel1"]);
      const sequentialSchemes = new Set(["blues", "greens", "viridis", "inferno", "magma", "plasma"]);
      const useSequentialPalette =
        sourceMode === "count" ||
        vlType === "quantitative" ||
        vlType === "temporal" ||
        vlType === "ordinal";
      if (!channelDef.scale || typeof channelDef.scale !== "object") channelDef.scale = {};
      const currentScheme = String(channelDef.scale.scheme || "").trim().toLowerCase();
      if (useSequentialPalette) {
        if (!currentScheme || categoricalSchemes.has(currentScheme)) channelDef.scale.scheme = "blues";
      } else if (sourceMode === "variable" && (!currentScheme || sequentialSchemes.has(currentScheme))) {
        channelDef.scale.scheme = "tableau10";
      }
    }
    if (!modePending) {
      if (channelDef && typeof channelDef === "object" && vlType !== "quantitative") {
        delete channelDef.bin;
        delete channelDef.aggregate;
      }
      return;
    }
    const xDef = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding.x : null;
    const yDef = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding.y : null;
    const xBinned = xDef && typeof xDef === "object" &&
      (xDef.bin === true || (xDef.bin && typeof xDef.bin === "object") || String(xDef.bin || "").trim().toLowerCase() === "binned");
    const yBinned = yDef && typeof yDef === "object" &&
      (yDef.bin === true || (yDef.bin && typeof yDef.bin === "object") || String(yDef.bin || "").trim().toLowerCase() === "binned");
    const binnedOppositeSourceField =
      markToken === "bar" && channelToken === "y" && xBinned && String(xDef && xDef.type || "").trim().toLowerCase() === "quantitative"
        ? String(xDef && xDef.field || "").trim()
        : markToken === "bar" && channelToken === "x" && yBinned && String(yDef && yDef.type || "").trim().toLowerCase() === "quantitative"
          ? String(yDef && yDef.field || "").trim()
          : "";
    const discreteOppositeSourceField =
      markToken === "bar" && channelToken === "y" && !xBinned && ["nominal", "ordinal"].includes(String(xDef && xDef.type || "").trim().toLowerCase())
        ? String(xDef && xDef.field || "").trim()
        : markToken === "bar" && channelToken === "x" && !yBinned && ["nominal", "ordinal"].includes(String(yDef && yDef.type || "").trim().toLowerCase())
          ? String(yDef && yDef.field || "").trim()
          : "";
    const countSourceField = binnedOppositeSourceField || discreteOppositeSourceField;
    const shouldCountOppositeSource =
      markToken === "bar" &&
      Boolean(countSourceField) &&
      String(fieldValue || "").trim().toLowerCase() === countSourceField.toLowerCase();
    const barYWithXBinnedQuant = markToken === "bar" &&
      channelToken === "y" &&
      vlType === "quantitative" &&
      Boolean(xBinned);
    const barXWithYBinnedQuant = markToken === "bar" &&
      channelToken === "x" &&
      vlType === "quantitative" &&
      Boolean(yBinned);
    const barAxisWithOppositeBinnedQuant = barYWithXBinnedQuant || barXWithYBinnedQuant;
    const barOppositeAxisExplicit =
      markToken === "bar" &&
      (channelToken === "x" || channelToken === "y") &&
      vlType === "quantitative" &&
      !barAxisWithOppositeBinnedQuant &&
      (
        (channelToken === "y" && String(xDef && xDef.field || "").trim()) ||
        (channelToken === "x" && String(yDef && yDef.field || "").trim())
      );
    const lineLikeYWithXBinnedQuant =
      (markToken === "line" || markToken === "area" || markToken === "trail") &&
      channelToken === "y" &&
      (vlType === "quantitative" || vlType === "temporal") &&
      Boolean(xBinned);
    const lineLikeYWithXTemporal =
      (markToken === "line" || markToken === "area" || markToken === "trail") &&
      channelToken === "y" &&
      (vlType === "quantitative" || vlType === "temporal") &&
      String(xDef && xDef.type || "").trim().toLowerCase() === "temporal" &&
      !Boolean(xBinned);
    if (vlType !== "quantitative" && vlType !== "temporal" && !shouldCountOppositeSource) {
      modeToken = "raw";
      if (modePending.input_id) {
        setPendingValueForPreview(optionForPreview, modePending.input_id, "raw");
      }
    } else if (
      modeStatusToken !== "selected" &&
      (
        ((markToken === "line" || markToken === "trail") && channelToken === "x") ||
        ((markToken === "line" || markToken === "area" || markToken === "trail") && channelToken === "y") ||
        (markToken === "bar" && (channelToken === "x" || channelToken === "y"))
      )
    ) {
      if (shouldCountOppositeSource || barAxisWithOppositeBinnedQuant || lineLikeYWithXBinnedQuant || lineLikeYWithXTemporal) {
        modeToken = "aggregate";
      } else if ((markToken === "line" || markToken === "area" || markToken === "trail") && channelToken === "y") {
        // Line-like y defaults to raw when x is quantitative (scatter-like).
        // Bin on y would trigger resolveXYEncodingConflicts which overwrites x.
        modeToken = "raw";
      } else {
        modeToken = vlType === "quantitative" ? "bin" : "raw";
      }
      if (modePending.input_id) {
        setPendingValueForPreview(optionForPreview, modePending.input_id, modeToken);
      }
    }
    if (modeToken !== "raw" && modeToken !== "bin" && modeToken !== "aggregate") {
      return;
    }

    applyLocalEncodingSemanticPreview(spec, optionForPreview, modePending, modeToken);
    if (modeToken === "raw") {
      return;
    }
    if (modeToken === "aggregate") {
      if (!aggregatePending) return;
      let aggregateValue = String(pendingEffectiveValue(aggregatePending) || "mean").trim().toLowerCase();
      if ((shouldCountOppositeSource || barAxisWithOppositeBinnedQuant || lineLikeYWithXBinnedQuant) && String(aggregatePending.status || "").trim().toLowerCase() !== "selected") {
        const shouldCountBinnedSource =
          markToken === "bar" &&
          countSourceField &&
          String(fieldValue || "").trim().toLowerCase() === countSourceField.toLowerCase();
        aggregateValue = shouldCountBinnedSource ? "count" : "mean";
        if (aggregatePending.input_id) {
          setPendingValueForPreview(optionForPreview, aggregatePending.input_id, aggregateValue);
        }
      }
      applyLocalEncodingSemanticPreview(spec, optionForPreview, aggregatePending, aggregateValue);
    }
  }

  function cloneOptionForPreview(option) {
    if (typeof structuredClone === "function") {
      return structuredClone(option);
    }
    return JSON.parse(JSON.stringify(option));
  }

  function setPendingValueForPreview(option, inputId, value) {
    if (!option || !Array.isArray(option.pending_inputs)) return;
    const target = option.pending_inputs.find((item) => String(item && item.input_id ? item.input_id : "") === String(inputId || ""));
    if (!target || typeof target !== "object") return;
    target.resolved_value = value;
    target.default_value = value;
    target.status = "selected";
  }

  function applyPendingValueLocallyForPreview(spec, option, pending, value) {
    if (!pending || typeof pending !== "object") return false;
    const applyMode = String(pending.apply_mode || "json_pointer");
    const datasetColumns = state && state.state && Array.isArray(state.state.dataset_columns) ? state.state.dataset_columns : [];
    if (applyMode === "aggregate_target_channel") {
      return Boolean(applyAggregateTargetChannelLocal({
        spec,
        targetChannel: value,
        datasetColumns,
      }).applied);
    }
    if (applyMode === "encoding_semantic") {
      return applyLocalEncodingSemanticPreview(spec, option, pending, value);
    }
    if (applyMode === "facet_semantic") {
      return applyLocalFacetSemanticPreview(spec, option, pending, value);
    }
    if (applyMode === "scale_semantic") {
      return applyLocalScaleSemanticPreview(spec, pending, value, option);
    }
    if (applyMode === "coord_semantic") {
      const pointer = String(pending.target_json_pointer || "").trim();
      if (!pointer) return false;
      const semanticKey = String(pending.semantic_key || "").trim().toLowerCase();
      if (semanticKey === "axis_title_enabled") {
        const enabled = value === true || value === "true" || value === 1;
        if (!enabled) {
          setJsonPointerValue(spec, pointer, null);
        }
        return true;
      }
      if (semanticKey === "coord_view_border_enabled") {
        setJsonPointerValue(spec, pointer, value);
        return true;
      }
      if (semanticKey === "axis_visibility_master") {
        const mode = String(value || "").trim().toLowerCase();
        if (mode === "off") {
          setJsonPointerValue(spec, pointer, false);
        } else if (mode === "on") {
          const current = getJsonPointerValue(spec, pointer);
          if (current === false) setJsonPointerValue(spec, pointer, {});
          for (const prop of ["labels", "ticks", "grid", "domain"]) {
            setJsonPointerValue(spec, `${pointer}/${prop}`, true);
          }
        }
        return true;
      }
      return false;
    }
    if (applyMode === "transform_semantic") {
      const semanticKey = String(pending.semantic_key || "");
      if (!ALLOWED_TRANSFORM_SEMANTIC_KEYS.has(semanticKey)) return false;
      return Boolean(applyTransformSemanticPendingLocal({
        spec,
        optionLike: option,
        pending,
        value,
        datasetColumns,
      }).applied);
    } else if (applyMode !== "json_pointer") {
      return false;
    }
    if (!pending.target_json_pointer) return false;
    setJsonPointerValue(spec, pending.target_json_pointer, value);
    if (pending.kind === "field_mapping" && applyMode === "json_pointer") {
      applyLocalSemanticPreviewForFieldMapping(spec, option, pending, value);
      syncImageMarkSizeForUrlFieldMapping(spec, pending.target_json_pointer, value);
      const pendingChannel = encodeChannelFromActionId(String(pending.action_unit_id || ""));
      if (pendingChannel === "x" || pendingChannel === "y") {
        enforceRuleAxisExclusivityLocal(spec, pendingChannel);
      }
    }
    normalizeScaleDomainBoundsForLocalPreview(spec, pending.target_json_pointer);
    normalizeFilterRangeBoundsForLocalPreview(spec, pending.target_json_pointer);
    return true;
  }

  function buildTrackSpecWithPendingDefaults(optionLike) {
    const latest = latestOptionSnapshot(optionLike);
    if (!latest || !latest.final_spec || typeof latest.final_spec !== "object") return null;
    const nextSpec = cloneSpec(latest.final_spec);
    const pendingItems = Array.isArray(latest.pending_inputs) ? latest.pending_inputs : [];
    if (pendingItems.length === 0) return nextSpec;
    const optionForPreview = cloneOptionForPreview(latest);
    const hasNonVariablePropertySource = (actionUnitId) => {
      const actionToken = String(actionUnitId || "").trim();
      if (!actionToken || !Array.isArray(optionForPreview.pending_inputs)) return false;
      return optionForPreview.pending_inputs.some((pending) => {
        if (!pending || typeof pending !== "object") return false;
        if (String(pending.action_unit_id || "").trim() !== actionToken) return false;
        if (String(pending.semantic_key || "").trim() !== "encode_property_value_source") return false;
        const selectedValue = pending.resolved_value !== undefined && pending.resolved_value !== null
          ? pending.resolved_value
          : pending.default_value;
        const sourceMode = String(selectedValue || "").trim().toLowerCase();
        return sourceMode === "fixed" || sourceMode === "count";
      });
    };
    const shouldApplyPendingDefault = (pending) => {
      if (!pending || typeof pending !== "object") return false;
      if (pending.required) return true;
      const kindToken = String(pending.kind || "").trim().toLowerCase();
      if (kindToken === "field_mapping") {
        if (hasNonVariablePropertySource(String(pending.action_unit_id || "").trim())) return false;
        return true;
      }
      const applyModeToken = String(pending.apply_mode || "").trim();
      if (applyModeToken === "encoding_semantic") {
        const semanticToken = String(pending.semantic_key || "").trim();
        return DISPLAY_DEFAULT_ENCODING_SEMANTIC_KEYS.has(semanticToken);
      }
      // Apply coord_semantic pending defaults so that resolve results survive
      // preview rebuild / ghost restore. axis_visibility_master also needs to
      // apply in "default" status so the initial On/Off state is reflected.
      if (applyModeToken === "coord_semantic") {
        const statusToken = String(pending.status || "").trim().toLowerCase();
        if (statusToken === "selected") return true;
        const semanticToken = String(pending.semantic_key || "").trim();
        if (semanticToken === "axis_visibility_master") return true;
        return false;
      }
      return false;
    };
    const pendingPriority = (pending) => {
      if (!pending || typeof pending !== "object") return 50;
      if (pending.required) return 0;
      const kindToken = String(pending.kind || "").trim().toLowerCase();
      if (kindToken === "field_mapping") return 1;
      const semanticToken = String(pending.semantic_key || "").trim();
      if (semanticToken === "encode_transform_mode") return 2;
      if (semanticToken === "encode_aggregate_op") return 3;
      if (semanticToken === "encode_bin_maxbins") return 4;
      if (semanticToken === "encode_dual_bin_color_mode") return 5;
      if (semanticToken === "encode_theta_stack_mode") return 6;
      return 20;
    };
    const orderedPending = pendingItems
      .slice()
      .sort((left, right) => {
        const leftPriority = pendingPriority(left);
        const rightPriority = pendingPriority(right);
        if (leftPriority !== rightPriority) return leftPriority - rightPriority;
        const leftId = String(left && left.input_id ? left.input_id : "");
        const rightId = String(right && right.input_id ? right.input_id : "");
        return leftId.localeCompare(rightId);
      });
    orderedPending.forEach((pending) => {
      if (!pending || typeof pending !== "object") return;
      if (!shouldApplyPendingDefault(pending)) return;
      if (String(pending.status || "") === "selected") return;
      const value = pendingEffectiveValue(pending);
      if (value === undefined || value === null) return;
      if (pending.kind === "text" && String(value).trim() === "") return;
      applyPendingValueLocallyForPreview(nextSpec, optionForPreview, pending, value);
      if (pending.input_id) {
        setPendingValueForPreview(optionForPreview, pending.input_id, value);
      }
    });
    return nextSpec;
  }

  function previewTrackSpecWithDefaults(optionLike) {
    const latest = latestOptionSnapshot(optionLike);
    if (!latest) return null;
    const withDefaults = buildTrackSpecWithPendingDefaults(latest);
    if (withDefaults && typeof withDefaults === "object") return withDefaults;
    if (latest.final_spec && typeof latest.final_spec === "object") return latest.final_spec;
    return null;
  }

  function hasUndefinedSignalReference(node) {
    if (Array.isArray(node)) {
      return node.some((item) => hasUndefinedSignalReference(item));
    }
    if (!node || typeof node !== "object") return false;
    const entries = Object.entries(node);
    if (entries.some(([, value]) => value === undefined)) return true;
    if (Object.prototype.hasOwnProperty.call(node, "signal")) {
      const raw = node.signal;
      if (raw === undefined || raw === null) return true;
      const token = String(raw).trim().toLowerCase();
      if (!token || token === "undefined") return true;
    }
    if (Object.prototype.hasOwnProperty.call(node, "param")) {
      const raw = node.param;
      if (raw === undefined || raw === null) return true;
      const token = String(raw).trim().toLowerCase();
      if (!token || token === "undefined") return true;
    }
    for (const key of ["expr", "update", "test"]) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      const value = node[key];
      if (typeof value === "string" && /\bundefined\b/i.test(value)) return true;
    }
    for (const key of ["field", "name"]) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      const raw = node[key];
      if (raw === undefined) return true;
      if (typeof raw === "string" && String(raw).trim().toLowerCase() === "undefined") return true;
    }
    return Object.values(node).some((item) => hasUndefinedSignalReference(item));
  }

  function sanitizePreviewSpecForRender(candidateSpec, fallbackSpec = null) {
    const primary = candidateSpec && typeof candidateSpec === "object" ? candidateSpec : null;
    if (primary && !hasUndefinedSignalReference(primary)) {
      return applyMultiLegendLayoutDefaults(primary);
    }
    const fallback = fallbackSpec && typeof fallbackSpec === "object" ? fallbackSpec : null;
    if (fallback && !hasUndefinedSignalReference(fallback)) {
      return applyMultiLegendLayoutDefaults(fallback);
    }
    return null;
  }

  async function fetchSafeHoverPreviewSpec(optionLike, scope = null, modeOverride = null) {
    const latest = latestOptionSnapshot(optionLike, scope);
    if (!latest) return null;
    const resolvedMode = normalizeLayerSyncMode(
      modeOverride === null ? getOptionLayerSyncMode(latest) : modeOverride
    );
    const payloadBundle = await fetchPreviewOptionPayload(latest, scope, modeOverride);
    const payloadPreview = previewSpecFromOptionPayload(latest, payloadBundle, modeOverride);
    if (payloadPreview && typeof payloadPreview === "object") return payloadPreview;
    const previewTrackSpec = previewTrackSpecWithDefaults(latest);
    const modeAwareFallback =
      previewTrackSpec && typeof previewTrackSpec === "object"
        ? buildDisplayPreviewWithLayerSync(latest, previewTrackSpec, resolvedMode)
        : null;
    const baselineFallback = optionDisplaySpec(latest);
    return sanitizePreviewSpecForRender(
      modeAwareFallback || baselineFallback,
      baselineFallback || modeAwareFallback
    );
  }

  async function fetchPreviewOptionPayload(optionLike, scope = null, modeOverride = null) {
    const latest = latestOptionSnapshot(optionLike, scope);
    if (!latest || !latest.option_id || !state.sessionId) return null;
    const optionScope = optionScopeFor(latest, scope);
    const layerSyncMode = normalizeLayerSyncMode(modeOverride === null ? getOptionLayerSyncMode(latest) : modeOverride);
    const cacheKey = previewOptionPayloadCacheKey(latest, optionScope, layerSyncMode);
    const displayHashToken = String(latest.display_spec_hash || "").trim();
    const cacheable = Boolean(displayHashToken);

    const localPayload = buildLocalPreviewOptionPayload(latest, layerSyncMode);
    if (localPayload) {
      const localBundle = {
        optionScope,
        payload: clonePreviewPayload(localPayload),
      };
      if (cacheable) {
        touchPreviewOptionPayloadCacheEntry(cacheKey, localBundle);
      }
      return clonePreviewPayloadBundle(localBundle, latest, optionScope);
    }

    if (cacheable && previewOptionPayloadCache.has(cacheKey)) {
      const cachedEntry = previewOptionPayloadCache.get(cacheKey);
      if (cachedEntry && typeof cachedEntry === "object") {
        touchPreviewOptionPayloadCacheEntry(cacheKey, cachedEntry);
        const cloned = clonePreviewPayloadBundle(cachedEntry, latest, optionScope);
        if (cloned) return cloned;
      }
    }

    if (inflightPreviewOptionPayloadRequests.has(cacheKey)) {
      const inflightBundle = await inflightPreviewOptionPayloadRequests.get(cacheKey);
      return clonePreviewPayloadBundle(inflightBundle, latest, optionScope);
    }

    throw new Error(
      `client_runtime_required:preview_option_local_unavailable:${String(latest.option_id || "").trim()}`
    );
  }

  async function primePreviewOptionPayload(optionLike, scope = null, modeOverride = null) {
    return fetchPreviewOptionPayload(optionLike, scope, modeOverride);
  }

  function previewSpecFromOptionPayload(optionLike, payloadBundle, modeOverride = null) {
    const latest = payloadBundle && payloadBundle.latest ? payloadBundle.latest : latestOptionSnapshot(optionLike);
    if (!latest) return null;
    const payload = payloadBundle && payloadBundle.payload && typeof payloadBundle.payload === "object"
      ? payloadBundle.payload
      : null;
    const payloadTrackSpec =
      payload && payload.preview_spec && typeof payload.preview_spec === "object" ? payload.preview_spec : null;
    const payloadDisplaySpec =
      payload && payload.display_spec && typeof payload.display_spec === "object" ? payload.display_spec : null;
    const resolvedMode = normalizeLayerSyncMode(
      modeOverride === null ? getOptionLayerSyncMode(latest) : modeOverride
    );
    const modeAwareFromTrack =
      payloadTrackSpec && typeof payloadTrackSpec === "object"
        ? buildDisplayPreviewWithLayerSync(latest, payloadTrackSpec, resolvedMode)
        : null;
    const previewSpec = payloadDisplaySpec || modeAwareFromTrack || payloadTrackSpec || null;
    const baselineFallback = optionDisplaySpec(latest);
    return sanitizePreviewSpecForRender(previewSpec, baselineFallback || modeAwareFromTrack);
  }

  function buildLocalAggregateHoverPreview(option, modePending, aggregatePending, aggregateValue) {
    const latest = latestOptionSnapshot(option);
    if (!latest || !latest.final_spec) return null;
    if (!modePending || !aggregatePending) return null;

    const optionForPreview = cloneOptionForPreview(latest);
    setPendingValueForPreview(optionForPreview, modePending.input_id, "aggregate");
    setPendingValueForPreview(optionForPreview, aggregatePending.input_id, aggregateValue);

    const spec = cloneSpec(latest.final_spec);
    const modeApplied = applyLocalEncodingSemanticPreview(spec, optionForPreview, modePending, "aggregate");
    const opApplied = applyLocalEncodingSemanticPreview(spec, optionForPreview, aggregatePending, aggregateValue);
    if (!modeApplied && !opApplied) return null;
    return spec;
  }

  function buildLocalDisplayPreviewSpec(option, pending, value, modeOverride = null) {
    const latest = latestOptionSnapshot(option);
    if (!latest) return null;
    const localTrackSpec = buildLocalPreviewSpec(latest, pending, value);
    if (!localTrackSpec || typeof localTrackSpec !== "object") return null;
    const mode = normalizeLayerSyncMode(modeOverride === null ? getOptionLayerSyncMode(latest) : modeOverride);
    let composedDisplayPreview = null;
    if (isRegressionOverlayOption(latest) && containsRegressionTransform(localTrackSpec)) {
      const overlay = buildRegressionOverlayTracks({
        sourceTrackSpec:
          latest.regression_overlay_source_spec && typeof latest.regression_overlay_source_spec === "object"
            ? latest.regression_overlay_source_spec
            : latest.final_spec,
        regressionResolvedSpec: localTrackSpec,
        datasetColumns:
          state && state.state && Array.isArray(state.state.dataset_columns)
            ? state.state.dataset_columns
            : [],
        inferTypeForField: (fieldName) => inferColumnTypeFromState(fieldName),
      });
      composedDisplayPreview = overlay && overlay.display_spec && typeof overlay.display_spec === "object"
        ? overlay.display_spec
        : null;
    }
    if (!composedDisplayPreview) {
      composedDisplayPreview = buildDisplayPreviewWithLayerSync(latest, localTrackSpec, mode);
    }
    // If cross-track composition cannot be materialized for this hover state,
    // still show the local track-level preview instead of leaving the current
    // display unchanged (which looks like hover is broken).
    const displayPreview = composedDisplayPreview || cloneSpec(localTrackSpec);
    // Return null on invalid local preview specs so callers can surface runtime errors.
    return sanitizePreviewSpecForRender(displayPreview, optionDisplaySpec(latest));
  }

  return {
    buildLocalPreviewSpec,
    buildLocalDisplayPreviewSpec,
    applyLocalSemanticPreviewForFieldMapping,
    cloneOptionForPreview,
    setPendingValueForPreview,
    applyPendingValueLocallyForPreview,
    buildTrackSpecWithPendingDefaults,
    previewTrackSpecWithDefaults,
    hasUndefinedSignalReference,
    sanitizePreviewSpecForRender,
    fetchSafeHoverPreviewSpec,
    fetchPreviewOptionPayload,
    primePreviewOptionPayload,
    previewSpecFromOptionPayload,
    buildLocalAggregateHoverPreview,
  };
}

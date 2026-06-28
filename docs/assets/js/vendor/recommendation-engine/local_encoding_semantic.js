export function createLocalEncodingSemanticPreview({
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
  encodeChannelFromActionId,
  encodePropertyFixedChannelFromActionId,
  localEncodingSemanticValue,
  localFieldMappingValue,
  normalizeEncodePropertyValueSource,
  normalizeFixedPropertyValue,
  enforceRuleAxisExclusivityLocal,
}) {
  const GROUPED_BAR_RELATIVE_BAND = 0.72;

  function normalizeImageDimension(raw, fallback = 25) {
    const parsed = Number(raw);
    const seed = Number.isFinite(parsed) ? parsed : Number(fallback);
    const bounded = Math.max(8, Math.min(200, Number.isFinite(seed) ? seed : 25));
    return Math.round(bounded);
  }

  function ensureImageMarkObject(spec) {
    if (!spec || typeof spec !== "object") return null;
    const markDef = spec.mark;
    if (typeof markDef === "string") {
      const markObj = { type: "image" };
      spec.mark = markObj;
      return markObj;
    }
    if (markDef && typeof markDef === "object") {
      if (String(markDef.type || "").trim().toLowerCase() !== "image") {
        markDef.type = "image";
      }
      return markDef;
    }
    const markObj = { type: "image" };
    spec.mark = markObj;
    return markObj;
  }

  function ensureMarkObject(spec) {
    if (!spec || typeof spec !== "object") return null;
    const markDef = spec.mark;
    if (typeof markDef === "string") {
      const markObj = { type: markDef };
      spec.mark = markObj;
      return markObj;
    }
    if (markDef && typeof markDef === "object") return markDef;
    const markObj = { type: "bar" };
    spec.mark = markObj;
    return markObj;
  }

  function normalizeBarColorLayout(raw, fallback = "stacked") {
    const token = String(raw || "").trim().toLowerCase();
    if (token === "stacked" || token === "grouped" || token === "overlap" || token === "proportion") return token;
    return fallback;
  }

  function isDiscreteTypeToken(typeToken) {
    const token = String(typeToken || "").trim().toLowerCase();
    return token === "nominal" || token === "ordinal";
  }

  function barMeasureAxisToken(spec) {
    const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
    if (!encoding) return "y";
    const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
    const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
    if (encoding.yOffset && typeof encoding.yOffset === "object") return "x";
    if (encoding.xOffset && typeof encoding.xOffset === "object") return "y";
    const xAggregate = String((xDef && xDef.aggregate) || "").trim().toLowerCase();
    const yAggregate = String((yDef && yDef.aggregate) || "").trim().toLowerCase();
    if (xAggregate && !yAggregate) return "x";
    if (yAggregate && !xAggregate) return "y";
    const xType = String((xDef && xDef.type) || "").trim().toLowerCase();
    const yType = String((yDef && yDef.type) || "").trim().toLowerCase();
    if (xType === "quantitative" && isDiscreteTypeToken(yType)) return "x";
    if (yType === "quantitative" && isDiscreteTypeToken(xType)) return "y";
    const xHasBin =
      !!(xDef && typeof xDef === "object" && ((xDef.bin && typeof xDef.bin === "object") || xDef.bin === true || String(xDef.bin || "").trim().toLowerCase() === "binned"));
    const yHasBin =
      !!(yDef && typeof yDef === "object" && ((yDef.bin && typeof yDef.bin === "object") || yDef.bin === true || String(yDef.bin || "").trim().toLowerCase() === "binned"));
    if (xHasBin && !yHasBin) return "y";
    if (yHasBin && !xHasBin) return "x";
    return "y";
  }

  function copyOffsetFromColor(colorDef) {
    if (!colorDef || typeof colorDef !== "object") return null;
    const field = String(colorDef.field || "").trim();
    if (!field) return null;
    const next = {
      field,
      type: String(colorDef.type || "").trim() || "nominal",
    };
    if (Object.prototype.hasOwnProperty.call(colorDef, "sort")) {
      next.sort = JSON.parse(JSON.stringify(colorDef.sort));
    }
    return next;
  }

  function clearBarColorLayoutArtifacts(spec, colorField) {
    const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
    if (!encoding) return;
    ["xOffset", "yOffset"].forEach((offsetChannel) => {
      const offsetDef = encoding[offsetChannel];
      if (!offsetDef || typeof offsetDef !== "object") return;
      const offsetField = String(offsetDef.field || "").trim();
      if (!colorField || !offsetField || offsetField === colorField) {
        delete encoding[offsetChannel];
      }
    });
    const markObj = ensureMarkObject(spec);
    if (markObj && typeof markObj === "object") {
      const opacity = Number(markObj.opacity);
      if (Number.isFinite(opacity) && Math.abs(opacity - 0.68) < 0.0001) {
        delete markObj.opacity;
      }
      const isGroupedBandSize = (value) =>
        value &&
        typeof value === "object" &&
        Number.isFinite(Number(value.band)) &&
        Math.abs(Number(value.band) - GROUPED_BAR_RELATIVE_BAND) < 0.0001;
      if (isGroupedBandSize(markObj.width)) delete markObj.width;
      if (isGroupedBandSize(markObj.height)) delete markObj.height;
      if (Object.keys(markObj).length === 1 && String(markObj.type || "").trim().toLowerCase() === "bar") {
        spec.mark = "bar";
      }
    }
  }

  function applyBarColorLayout(spec, layoutRaw) {
    if (!spec || typeof spec !== "object") return false;
    if (!spec.encoding || typeof spec.encoding !== "object") return false;
    const encoding = spec.encoding;
    const colorDef = encoding.color && typeof encoding.color === "object" ? encoding.color : null;
    const colorField = String((colorDef && colorDef.field) || "").trim();
    if (!colorDef || !colorField) return false;
    const measureAxis = barMeasureAxisToken(spec);
    const measureDef = encoding[measureAxis] && typeof encoding[measureAxis] === "object" ? encoding[measureAxis] : null;
    if (!measureDef) return false;
    const layout = normalizeBarColorLayout(layoutRaw, "stacked");
    const offsetChannel = measureAxis === "x" ? "yOffset" : "xOffset";
    clearBarColorLayoutArtifacts(spec, colorField);
    if (layout === "grouped") {
      measureDef.stack = null;
      const offsetDef = copyOffsetFromColor(colorDef);
      if (offsetDef) encoding[offsetChannel] = offsetDef;
      const markObj = ensureMarkObject(spec);
      if (markObj && typeof markObj === "object") {
        if (measureAxis === "x") {
          markObj.height = { band: GROUPED_BAR_RELATIVE_BAND };
          delete markObj.width;
        } else {
          markObj.width = { band: GROUPED_BAR_RELATIVE_BAND };
          delete markObj.height;
        }
      }
      return true;
    }
    if (layout === "overlap") {
      measureDef.stack = null;
      if (!encoding.opacity || typeof encoding.opacity !== "object" || !String(encoding.opacity.field || "").trim()) {
        const markObj = ensureMarkObject(spec);
        if (markObj && typeof markObj === "object") markObj.opacity = 0.68;
      }
      return true;
    }
    if (layout === "proportion") {
      measureDef.stack = "normalize";
      return true;
    }
    measureDef.stack = "zero";
    return true;
  }

  function normalizeAreaColorStack(raw, fallback = "stacked") {
    const token = String(raw || "").trim().toLowerCase();
    if (token === "stacked" || token === "normalized" || token === "streamgraph" || token === "layered") return token;
    return fallback;
  }

  function areaMeasureAxisToken(spec) {
    const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
    if (!encoding) return "y";
    const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
    const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
    const xType = String((xDef && xDef.type) || "").trim().toLowerCase();
    const yType = String((yDef && yDef.type) || "").trim().toLowerCase();
    if (xType === "quantitative" && !isDiscreteTypeToken(yType) && yType !== "quantitative") return "x";
    if (yType === "quantitative" && !isDiscreteTypeToken(xType) && xType !== "quantitative") return "y";
    // Default: y is the measure (dependent) axis for area
    return "y";
  }

  function applyAreaColorStack(spec, layoutRaw) {
    if (!spec || typeof spec !== "object") return false;
    if (!spec.encoding || typeof spec.encoding !== "object") return false;
    const encoding = spec.encoding;
    const colorDef = encoding.color && typeof encoding.color === "object" ? encoding.color : null;
    const colorField = String((colorDef && colorDef.field) || "").trim();
    if (!colorDef || !colorField) return false;
    const measureAxis = areaMeasureAxisToken(spec);
    const measureDef = encoding[measureAxis] && typeof encoding[measureAxis] === "object" ? encoding[measureAxis] : null;
    if (!measureDef) return false;
    const layout = normalizeAreaColorStack(layoutRaw, "stacked");
    if (layout === "layered") {
      measureDef.stack = null;
      return true;
    }
    if (layout === "normalized") {
      measureDef.stack = "normalize";
      return true;
    }
    if (layout === "streamgraph") {
      measureDef.stack = "center";
      return true;
    }
    // "stacked" — Vega-Lite default for area
    measureDef.stack = "zero";
    return true;
  }

  function applyLocalEncodingSemanticPreview(spec, option, pending, value) {
    const actionUnitId = String(pending.action_unit_id || "");
    const channel = encodeChannelFromActionId(actionUnitId);
    if (!channel) return false;

    if (!spec.encoding || typeof spec.encoding !== "object") spec.encoding = {};
    if (!spec.encoding[channel] || typeof spec.encoding[channel] !== "object") spec.encoding[channel] = {};
    const channelDef = spec.encoding[channel];
    const semanticKey = String(pending.semantic_key || "");
    const fixedPropertyChannel = encodePropertyFixedChannelFromActionId(actionUnitId);
    const imageSizeSemanticKeys = new Set([
      "encode_property_image_height",
      // Backward compatibility for stale pending payloads from previous builds.
      "encode_property_image_width",
      "encode_property_image_size_sync",
    ]);
    const isImageSizeSemantic = imageSizeSemanticKeys.has(semanticKey);
    if (
      fixedPropertyChannel &&
      (
        semanticKey === "encode_property_value_source" ||
        semanticKey === "encode_property_fixed_value" ||
        isImageSizeSemantic
      )
    ) {
      const markDef = spec && typeof spec === "object" ? spec.mark : null;
      const markToken = typeof markDef === "string"
        ? String(markDef || "").trim().toLowerCase()
        : markDef && typeof markDef === "object"
          ? String(markDef.type || "").trim().toLowerCase()
          : "";
      const imageSizeMode = fixedPropertyChannel === "size" && markToken === "image";
      const barHeatmapLikePropertyContext = (() => {
        if (markToken !== "bar") return false;
        if (fixedPropertyChannel !== "color" && fixedPropertyChannel !== "opacity") return false;
        const enc = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
        if (!enc) return false;
        const xDef = enc.x;
        const yDef = enc.y;
        const hasDiscreteishAxis = (node) => {
          if (!node || typeof node !== "object") return false;
          if ((node.bin && typeof node.bin === "object") || node.bin === true || String(node.bin || "").trim().toLowerCase() === "binned") {
            return true;
          }
          const typeToken = String(node.type || "").trim().toLowerCase();
          return typeToken === "nominal" || typeToken === "ordinal";
        };
        return hasDiscreteishAxis(xDef) && hasDiscreteishAxis(yDef);
      })();
      const dualBinColorCountMode = (() => {
        if (fixedPropertyChannel !== "color") return false;
        const enc = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
        if (!enc) return false;
        const xDef = enc.x;
        const yDef = enc.y;
        const colorDef = enc.color;
        if (!xDef || typeof xDef !== "object" || !yDef || typeof yDef !== "object" || !colorDef || typeof colorDef !== "object") {
          return false;
        }
        const hasBin = (node) =>
          !!(
            node &&
            typeof node === "object" &&
            ((node.bin && typeof node.bin === "object") || node.bin === true || String(node.bin || "").trim().toLowerCase() === "binned")
          );
        if (!hasBin(xDef) || !hasBin(yDef)) return false;
        return String(colorDef.aggregate || "").trim().toLowerCase() === "count" && !String(colorDef.field || "").trim();
      })();
      const opacityHeatmapCountMode =
        fixedPropertyChannel === "opacity" &&
        barHeatmapLikePropertyContext &&
        String(channelDef.aggregate || "").trim().toLowerCase() === "count" &&
        !String(channelDef.field || "").trim();
      const sourceFallback =
        dualBinColorCountMode
          ? "count"
          : opacityHeatmapCountMode
            ? "count"
          : imageSizeMode
            ? "fixed"
            : Object.prototype.hasOwnProperty.call(channelDef, "value") && !String(channelDef.field || "").trim()
              ? "fixed"
              : "variable";
      const sourceModeRaw = semanticKey === "encode_property_value_source"
        ? value
        : localEncodingSemanticValue(option, actionUnitId, "encode_property_value_source", sourceFallback);
      let sourceMode = normalizeEncodePropertyValueSource(sourceModeRaw, sourceFallback);
      if (semanticKey === "encode_property_fixed_value" || isImageSizeSemantic) {
        // In agent mode all suboptions are visible; previewing a fixed value should
        // immediately render as fixed even when source toggle is still "variable".
        sourceMode = "fixed";
      }
      if (imageSizeMode) sourceMode = "fixed";
      if (sourceMode === "count" && fixedPropertyChannel !== "color" && fixedPropertyChannel !== "opacity") sourceMode = "variable";
      if (sourceMode === "fixed") {
        if (imageSizeMode) {
          const markObj = ensureImageMarkObject(spec);
          if (!markObj || typeof markObj !== "object") return false;
          const heightRaw = semanticKey === "encode_property_fixed_value" ||
            semanticKey === "encode_property_image_width" ||
            semanticKey === "encode_property_image_height"
            ? value
            : localEncodingSemanticValue(option, actionUnitId, "encode_property_image_height", markObj.height ?? 25);
          const heightValue = normalizeImageDimension(heightRaw, markObj.height ?? 25);
          delete markObj.width;
          markObj.height = heightValue;
          [
            "value",
            "field",
            "type",
            "aggregate",
            "bin",
            "timeUnit",
            "sort",
            "scale",
            "axis",
            "legend",
            "stack",
            "impute",
            "condition",
          ].forEach((key) => {
            delete channelDef[key];
          });
          if (Object.keys(channelDef).length === 0) {
            delete spec.encoding[fixedPropertyChannel];
          }
          return true;
        }
        const fixedValueRaw = semanticKey === "encode_property_fixed_value"
          ? value
          : localEncodingSemanticValue(option, actionUnitId, "encode_property_fixed_value", channelDef.value);
        channelDef.value = normalizeFixedPropertyValue(fixedPropertyChannel, fixedValueRaw, spec);
        [
          "field",
          "type",
          "aggregate",
          "bin",
          "timeUnit",
          "sort",
          "scale",
          "axis",
          "legend",
          "stack",
          "impute",
          "condition",
        ].forEach((key) => {
          delete channelDef[key];
        });
        return true;
      }
      if (sourceMode === "count") {
        delete channelDef.value;
        [
          "field",
          "bin",
          "timeUnit",
          "sort",
          "stack",
          "impute",
          "condition",
        ].forEach((key) => {
          delete channelDef[key];
        });
        channelDef.aggregate = "count";
        channelDef.type = "quantitative";
        if (fixedPropertyChannel === "color" || fixedPropertyChannel === "fill" || fixedPropertyChannel === "stroke") {
          const scale = channelDef.scale && typeof channelDef.scale === "object" ? channelDef.scale : {};
          const categoricalSchemes = new Set(["tableau10", "category10", "set2", "dark2", "accent", "pastel1"]);
          const currentScheme = String(scale.scheme || "").trim().toLowerCase();
          if (!currentScheme || categoricalSchemes.has(currentScheme)) scale.scheme = "blues";
          channelDef.scale = scale;
        }
        return true;
      }

      delete channelDef.value;
      const resolvedField = localFieldMappingValue(option, actionUnitId, String(channelDef.field || "").trim());
      if (resolvedField) {
        channelDef.field = resolvedField;
        const inferredType = vegaLiteTypeFromInferred(inferColumnTypeFromState(resolvedField));
        channelDef.type = inferredType;
        if (fixedPropertyChannel === "color" || fixedPropertyChannel === "fill" || fixedPropertyChannel === "stroke") {
          const scale = channelDef.scale && typeof channelDef.scale === "object" ? channelDef.scale : {};
          const sequentialSchemes = new Set(["blues", "greens", "viridis", "inferno", "magma", "plasma"]);
          const categoricalSchemes = new Set(["tableau10", "category10", "set2", "dark2", "accent", "pastel1"]);
          const currentScheme = String(scale.scheme || "").trim().toLowerCase();
          const typeToken = String(channelDef.type || "").trim().toLowerCase();
          if (typeToken === "quantitative" || typeToken === "temporal" || typeToken === "ordinal") {
            if (!currentScheme || categoricalSchemes.has(currentScheme)) scale.scheme = "blues";
          } else if (!currentScheme || sequentialSchemes.has(currentScheme)) {
            scale.scheme = "tableau10";
          }
          channelDef.scale = scale;
        }
      }
      if (fixedPropertyChannel === "color") {
        const modeValue = localEncodingSemanticValue(option, actionUnitId, "encode_transform_mode", "raw");
        const modePending = { action_unit_id: actionUnitId, semantic_key: "encode_transform_mode" };
        const applied = applyLocalEncodingSemanticPreview(spec, option, modePending, modeValue);
        applyBarColorLayout(spec, localEncodingSemanticValue(option, actionUnitId, "encode_bar_color_layout", "grouped"));
        applyAreaColorStack(spec, localEncodingSemanticValue(option, actionUnitId, "encode_area_color_stack", "stacked"));
        return applied;
      }
      if (fixedPropertyChannel === "size" || fixedPropertyChannel === "opacity") {
        const modeValue = localEncodingSemanticValue(option, actionUnitId, "encode_transform_mode", "raw");
        const modePending = { action_unit_id: actionUnitId, semantic_key: "encode_transform_mode" };
        return applyLocalEncodingSemanticPreview(spec, option, modePending, modeValue);
      }
      return true;
    }

    const markDef = spec && typeof spec === "object" ? spec.mark : null;
    const markToken = typeof markDef === "string"
      ? String(markDef || "").trim().toLowerCase()
      : markDef && typeof markDef === "object"
        ? String(markDef.type || "").trim().toLowerCase()
        : "";
    const isBoxplotMark = markToken === "boxplot";

    let modeRaw = semanticKey === "encode_transform_mode"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_transform_mode", "raw");
    let mode = String(modeRaw || "raw").trim().toLowerCase();
    let allowedModes = new Set(["raw", "bin", "aggregate"]);
    if (isBoxplotMark && (channel === "x" || channel === "y")) allowedModes = new Set(["raw", "bin"]);
    if (!allowedModes.has(mode)) mode = "raw";

    const defaultAggregateOp =
      (channel === "y" || channel === "theta" || channel === "radius" || channel === "radius2") && markToken === "arc"
        ? "sum"
        : channel === "y"
          ? "sum"
          : "mean";
    let aggregateOpRaw = semanticKey === "encode_aggregate_op"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_aggregate_op", defaultAggregateOp);
    let aggregateOp = String(aggregateOpRaw || "").trim().toLowerCase();
    if (!new Set(["mean", "sum", "median", "count"]).has(aggregateOp)) aggregateOp = defaultAggregateOp;

    const maxbinsRaw = semanticKey === "encode_bin_maxbins"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_bin_maxbins", 10);
    let maxbins = Number(maxbinsRaw);
    if (!Number.isFinite(maxbins)) maxbins = 10;
    maxbins = Math.max(5, Math.min(60, Math.round(maxbins)));
    const dualBinColorModeRaw = semanticKey === "encode_dual_bin_color_mode"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_dual_bin_color_mode", "keep_color");
    const normalizeDualBinColorMode = (raw) => {
      const token = String(raw || "").trim().toLowerCase();
      if (token === "overwrite_with_count" || token === "facet_by_color" || token === "keep_color") return token;
      return "keep_color";
    };
    const dualBinColorMode = normalizeDualBinColorMode(dualBinColorModeRaw);

    const normalizeThetaStackMode = (raw, fallback = "stack") => {
      const token = String(raw || "").trim().toLowerCase();
      if (token === "stack" || token === "zero" || token === "normalize" || token === "center" || token === "true" || token === "1") {
        return "stack";
      }
      if (token === "none" || token === "null" || token === "off" || token === "false" || token === "0" || token === "unstacked") {
        return "none";
      }
      return fallback === "none" ? "none" : "stack";
    };
    let thetaStackFallback = "stack";
    if (channel === "theta" && Object.prototype.hasOwnProperty.call(channelDef, "stack")) {
      const rawStack = channelDef.stack;
      if (rawStack === null || rawStack === false) {
        thetaStackFallback = "none";
      } else if (String(rawStack || "").trim().toLowerCase() === "" || ["null", "none", "false", "off", "disabled"].includes(String(rawStack || "").trim().toLowerCase())) {
        thetaStackFallback = "none";
      }
    }
    const thetaStackModeRaw = semanticKey === "encode_theta_stack_mode"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_theta_stack_mode", thetaStackFallback);
    const thetaStackMode = normalizeThetaStackMode(thetaStackModeRaw, thetaStackFallback);
    const barColorLayoutRaw = semanticKey === "encode_bar_color_layout"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_bar_color_layout", "grouped");
    const barColorLayout = normalizeBarColorLayout(barColorLayoutRaw, "grouped");
    const areaColorStackRaw = semanticKey === "encode_area_color_stack"
      ? value
      : localEncodingSemanticValue(option, actionUnitId, "encode_area_color_stack", "stacked");
    const areaColorStack = normalizeAreaColorStack(areaColorStackRaw, "stacked");

    const applyThetaStackMode = () => {
      if (channel !== "theta") return;
      if (thetaStackMode === "none") {
        channelDef.stack = null;
        return;
      }
      if (semanticKey === "encode_theta_stack_mode") {
        channelDef.stack = true;
        return;
      }
      const current = channelDef.stack;
      const currentToken = current === null || current === undefined ? "" : String(current).trim().toLowerCase();
      if (currentToken === "true" || currentToken === "1" || currentToken === "zero" || currentToken === "normalize" || currentToken === "center") return;
      channelDef.stack = true;
    };

    const applyBarColorLayoutMode = () => {
      if (markToken !== "bar" || channel !== "color") return;
      applyBarColorLayout(spec, barColorLayout);
    };

    const applyAreaColorStackMode = () => {
      if (markToken !== "area" || channel !== "color") return;
      applyAreaColorStack(spec, areaColorStack);
    };

    const hadBinBefore =
      (!!(channelDef.bin && typeof channelDef.bin === "object") ||
        channelDef.bin === true ||
        String(channelDef.bin || "").trim().toLowerCase() === "binned");
    const sourceField = String(channelDef.field || "").trim();
    const sourceType = String(channelDef.type || "").trim().toLowerCase();
    const sourceInferred = inferColumnTypeFromState(sourceField);
    const sourceInferredVegaType = vegaLiteTypeFromInferred(sourceInferred);
    const resolvedSourceType = sourceType || sourceInferredVegaType;
    const isQuantitative = resolvedSourceType === "quantitative";
    const boxplotAliasPrefix = (channelToken) => `__boxplot_bin_${channelToken}_`;
    const isGeneratedBoxplotAlias = (channelToken, token, kind) => {
      const suffix = kind === "start" ? "_start" : "_end";
      const valueToken = String(token || "").trim();
      if (!valueToken) return false;
      return valueToken.startsWith(boxplotAliasPrefix(channelToken)) && valueToken.endsWith(suffix);
    };
    const isGeneratedBoxplotTransform = (channelToken, transformNode) => {
      if (!transformNode || typeof transformNode !== "object") return false;
      if (!Object.prototype.hasOwnProperty.call(transformNode, "bin")) return false;
      const alias = transformNode.as;
      if (!Array.isArray(alias) || alias.length !== 2) return false;
      return (
        isGeneratedBoxplotAlias(channelToken, alias[0], "start") &&
        isGeneratedBoxplotAlias(channelToken, alias[1], "end")
      );
    };
    const boxplotBinnedAliases = (channelToken, sourceToken) => {
      const raw = `${String(channelToken || "").trim().toLowerCase()}:${String(sourceToken || "").trim()}`;
      let hash = 2166136261;
      for (let idx = 0; idx < raw.length; idx += 1) {
        hash ^= raw.charCodeAt(idx);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      const digest = hash.toString(16).padStart(8, "0");
      const prefix = boxplotAliasPrefix(channelToken);
      return [`${prefix}${digest}_start`, `${prefix}${digest}_end`];
    };
    const cleanupLocalBoxplotBinnedChannel = (channelToken) => {
      if (!(spec.encoding && typeof spec.encoding === "object")) return "";
      const targetDef = spec.encoding[channelToken];
      if (!targetDef || typeof targetDef !== "object") return "";
      const secondary = channelToken === "x" ? "x2" : "y2";
      const secondaryDef = spec.encoding[secondary];
      const aliasStart = String(targetDef.field || "").trim();
      const aliasEnd = secondaryDef && typeof secondaryDef === "object" ? String(secondaryDef.field || "").trim() : "";
      let restoredSource = "";
      const transforms = Array.isArray(spec.transform) ? spec.transform.slice() : [];
      if (transforms.length > 0) {
        const next = [];
        transforms.forEach((node) => {
          if (!isGeneratedBoxplotTransform(channelToken, node)) {
            next.push(node);
            return;
          }
          const alias = Array.isArray(node.as) ? node.as : [];
          const startField = String(alias[0] || "").trim();
          const endField = String(alias[1] || "").trim();
          if (aliasStart && aliasStart !== startField && aliasEnd && aliasEnd !== endField) {
            next.push(node);
            return;
          }
          if (!restoredSource) restoredSource = String(node.field || "").trim();
        });
        if (next.length > 0) spec.transform = next;
        else delete spec.transform;
      }
      if (isGeneratedBoxplotAlias(channelToken, targetDef.field, "start")) {
        if (restoredSource) {
          targetDef.field = restoredSource;
          targetDef.type = "quantitative";
          if (targetDef.sort && typeof targetDef.sort === "object") {
            const sortField = String(targetDef.sort.field || "").trim();
            if (!sortField || isGeneratedBoxplotAlias(channelToken, sortField, "start")) {
              delete targetDef.sort;
            }
          }
        }
        if (String(targetDef.bin || "").trim().toLowerCase() === "binned") delete targetDef.bin;
      }
      if (secondaryDef && typeof secondaryDef === "object" && isGeneratedBoxplotAlias(channelToken, secondaryDef.field, "end")) {
        delete spec.encoding[secondary];
      }
      return restoredSource;
    };
    const materializeLocalBoxplotBinnedChannel = (channelToken, source, maxBins) => {
      const sourceToken = String(source || "").trim();
      if (!sourceToken) return;
      if (!(spec.encoding && typeof spec.encoding === "object")) spec.encoding = {};
      if (!spec.encoding[channelToken] || typeof spec.encoding[channelToken] !== "object") spec.encoding[channelToken] = {};
      const targetDef = spec.encoding[channelToken];
      cleanupLocalBoxplotBinnedChannel(channelToken);
      const [aliasStart, aliasEnd] = boxplotBinnedAliases(channelToken, sourceToken);
      targetDef.field = aliasStart;
      targetDef.type = "nominal";
      targetDef.sort = { field: aliasStart, order: "ascending" };
      delete targetDef.bin;
      delete targetDef.aggregate;
      const secondary = channelToken === "x" ? "x2" : "y2";
      delete spec.encoding[secondary];
      const kept = Array.isArray(spec.transform)
        ? spec.transform.filter((node) => !isGeneratedBoxplotTransform(channelToken, node))
        : [];
      kept.push({
        bin: { maxbins: Number(maxBins) },
        field: sourceToken,
        as: [aliasStart, aliasEnd],
      });
      spec.transform = kept;
    };

    const axisTitleIsAuto = (targetDef, autoTitles = new Set()) => {
      if (!targetDef || typeof targetDef !== "object") return false;
      if (targetDef.axis === false) return false;
      if (!targetDef.axis || typeof targetDef.axis !== "object") return true;
      const title = String(targetDef.axis.title || "").trim();
      if (!title) return true;
      const normalized = title.toLowerCase();
      if (normalized.includes("mockup") || normalized === "x" || normalized === "y") return true;
      if (normalized.startsWith("count(") && normalized.endsWith(")")) return true;
      return autoTitles.has(title);
    };

    const setAxisTitleIfAuto = (targetDef, title, autoTitles = new Set()) => {
      if (!targetDef || typeof targetDef !== "object") return;
      if (axisTitleIsAuto(targetDef, autoTitles)) {
        if (targetDef.axis !== false) {
          if (!targetDef.axis || typeof targetDef.axis !== "object") targetDef.axis = {};
          targetDef.axis.title = title;
        }
      }
    };

    const binnedSourceFieldForChannel = (encoding, channelToken) => {
      if (!encoding || typeof encoding !== "object") return "";
      const def = encoding[channelToken];
      if (!def || typeof def !== "object") return "";
      const hasBin =
        ((def.bin && typeof def.bin === "object") ||
          def.bin === true ||
          String(def.bin || "").trim().toLowerCase() === "binned");
      if (!hasBin) {
        const aliasStart = String(def.field || "").trim();
        if (!isGeneratedBoxplotAlias(channelToken, aliasStart, "start")) return "";
        const transforms = Array.isArray(spec.transform) ? spec.transform : [];
        for (const node of transforms) {
          if (!isGeneratedBoxplotTransform(channelToken, node)) continue;
          const asList = Array.isArray(node.as) ? node.as : [];
          if (String(asList[0] || "").trim() !== aliasStart) continue;
          return String(node.field || "").trim();
        }
        return "";
      }
      return String(def.field || "").trim();
    };
    const hasBinChannel = (def) =>
      !!(
        def &&
        typeof def === "object" &&
        ((def.bin && typeof def.bin === "object") || def.bin === true || String(def.bin || "").trim().toLowerCase() === "binned")
      );
    const isNominalOrOrdinalChannel = (def) => {
      if (!def || typeof def !== "object") return false;
      const typeToken = String(def.type || "").trim().toLowerCase();
      return typeToken === "nominal" || typeToken === "ordinal";
    };
    const isHeatmapLikeAxis = (def) => hasBinChannel(def) || isNominalOrOrdinalChannel(def);

    const isCustomOppositeAggregate = (targetDef) => {
      const aggregate = String((targetDef && targetDef.aggregate) || "").trim().toLowerCase();
      return aggregate === "sum" || aggregate === "mean" || aggregate === "median";
    };

    const setCountBindingToBinnedSource = (targetDef, fieldName, previousField = "") => {
      const source = String(fieldName || "").trim();
      if (!targetDef || typeof targetDef !== "object" || !source) return;
      const prior = String(previousField || "").trim();
      targetDef.aggregate = "count";
      targetDef.type = "quantitative";
      targetDef.field = source;
      const autoTitles = new Set([`count(${source})`]);
      if (prior) autoTitles.add(`count(${prior})`);
      setAxisTitleIfAuto(targetDef, `count(${source})`, autoTitles);
    };

    const isAutoHistogramBindingForSource = (targetDef, fieldName) => {
      const source = String(fieldName || "").trim();
      if (!targetDef || typeof targetDef !== "object" || !source) return false;
      const aggregate = String(targetDef.aggregate || "").trim().toLowerCase();
      const fieldToken = String(targetDef.field || "").trim();
      return aggregate === "count" && fieldToken === source;
    };

    const clearAutoHistogramSignature = (oppositeDef, fieldName) => {
      if (!oppositeDef || typeof oppositeDef !== "object") return;
      const oppositeAgg = String(oppositeDef.aggregate || "").trim().toLowerCase();
      const oppositeField = String(oppositeDef.field || "").trim();
      if (oppositeAgg !== "count" || !fieldName || oppositeField !== fieldName) return;
      delete oppositeDef.aggregate;
      if (oppositeDef.axis && typeof oppositeDef.axis === "object") {
        const axisTitle = String(oppositeDef.axis.title || "").trim();
        if (axisTitle === `count(${fieldName})`) {
          delete oppositeDef.axis.title;
          if (Object.keys(oppositeDef.axis).length === 0) delete oppositeDef.axis;
        }
      }
    };
    const clearStaleAutoHistogramAxisTitle = (targetDef, fieldName) => {
      if (!targetDef || typeof targetDef !== "object") return;
      if (!fieldName) return;
      if (!targetDef.axis || typeof targetDef.axis !== "object") return;
      const axisTitle = String(targetDef.axis.title || "").trim();
      if (axisTitle !== `count(${fieldName})`) return;
      const agg = String(targetDef.aggregate || "").trim().toLowerCase();
      const fieldToken = String(targetDef.field || "").trim();
      if (agg === "count" && fieldToken === fieldName) return;
      delete targetDef.axis.title;
      if (Object.keys(targetDef.axis).length === 0) delete targetDef.axis;
    };

    const applyDualBinColorStrategy = (encoding) => {
      if (!encoding || typeof encoding !== "object") return;
      const colorDef = encoding.color;
      const explicitColorField = colorDef && typeof colorDef === "object" ? String(colorDef.field || "").trim() : "";
      const explicitColorType = colorDef && typeof colorDef === "object" ? String(colorDef.type || "").trim().toLowerCase() : "";

      if (!explicitColorField) {
        encoding.color = { aggregate: "count", type: "quantitative" };
        return;
      }
      if (dualBinColorMode === "keep_color") return;
      if (dualBinColorMode === "overwrite_with_count") {
        encoding.color = { aggregate: "count", type: "quantitative" };
        return;
      }
      const columnDef = encoding.column;
      if (columnDef && typeof columnDef === "object") {
        const columnField = String(columnDef.field || "").trim();
        if (columnField && columnField !== explicitColorField) return;
      }
      const nextColumn = { field: explicitColorField, type: explicitColorType || "nominal" };
      if (colorDef && typeof colorDef === "object" && Object.prototype.hasOwnProperty.call(colorDef, "sort")) {
        nextColumn.sort = JSON.parse(JSON.stringify(colorDef.sort));
      }
      encoding.column = nextColumn;
      encoding.color = { aggregate: "count", type: "quantitative" };
    };

    const isAutoHeatmapOpacity = (opacityDef) => {
      if (!opacityDef || typeof opacityDef !== "object") return false;
      return String(opacityDef.aggregate || "").trim().toLowerCase() === "count" && !String(opacityDef.field || "").trim();
    };

    const applyHeatmapOpacityStrategy = (encoding) => {
      if (!encoding || typeof encoding !== "object") return;
      const opacityDef = encoding.opacity;
      const explicitOpacityField = opacityDef && typeof opacityDef === "object" ? String(opacityDef.field || "").trim() : "";
      if (explicitOpacityField) return;
      if (opacityDef && typeof opacityDef === "object" && !isAutoHeatmapOpacity(opacityDef)) return;
      encoding.opacity = { aggregate: "count", type: "quantitative" };
    };

    const clearAutoHeatmapOpacity = (encoding) => {
      if (!encoding || typeof encoding !== "object") return;
      const opacityDef = encoding.opacity;
      if (!isAutoHeatmapOpacity(opacityDef)) return;
      delete encoding.opacity;
    };

    const resolveXYEncodingConflicts = () => {
      if (channel !== "x" && channel !== "y") return;
      const xDef = spec.encoding.x;
      const yDef = spec.encoding.y;
      const xHasBin = hasBinChannel(xDef);
      const yHasBin = hasBinChannel(yDef);
      const heatmapLikeBarAxes = markToken === "bar" && isHeatmapLikeAxis(xDef) && isHeatmapLikeAxis(yDef);
      if (xHasBin && yHasBin) {
        const xSource = String((xDef && xDef.field) || "").trim();
        const ySource = String((yDef && yDef.field) || "").trim();
        clearAutoHistogramSignature(yDef, xSource);
        clearAutoHistogramSignature(xDef, ySource);
        applyDualBinColorStrategy(spec.encoding);
        applyHeatmapOpacityStrategy(spec.encoding);
        return;
      }
      const singleBinHeatmapMode =
        markToken === "bar" &&
        ((xHasBin && !yHasBin && isNominalOrOrdinalChannel(yDef)) || (yHasBin && !xHasBin && isNominalOrOrdinalChannel(xDef)));
      if (singleBinHeatmapMode) {
        const colorDef = spec.encoding.color;
        const colorField = colorDef && typeof colorDef === "object" ? String(colorDef.field || "").trim() : "";
        const colorAggregate = colorDef && typeof colorDef === "object"
          ? String(colorDef.aggregate || "").trim().toLowerCase()
          : "";
        if (!colorField || colorAggregate === "count") {
          spec.encoding.color = { aggregate: "count", type: "quantitative" };
        }
        applyHeatmapOpacityStrategy(spec.encoding);
      } else if (heatmapLikeBarAxes) {
        applyHeatmapOpacityStrategy(spec.encoding);
      } else {
        clearAutoHeatmapOpacity(spec.encoding);
      }
      if (mode !== "bin") return;
      const sourceDef = spec.encoding[channel];
      if (!sourceDef || typeof sourceDef !== "object") return;
      const source = String(sourceDef.field || "").trim();
      if (!source) return;
      const opposite = channel === "x" ? "y" : "x";
      if (!spec.encoding[opposite] || typeof spec.encoding[opposite] !== "object") spec.encoding[opposite] = {};
      const oppositeDef = spec.encoding[opposite];
      if (hasBinChannel(oppositeDef)) return;
      const oppositeAgg = String(oppositeDef.aggregate || "").trim().toLowerCase();
      const oppositeField = String(oppositeDef.field || "").trim();

      if (semanticKey === "encode_bin_maxbins") {
        if (oppositeAgg === "count") {
          setCountBindingToBinnedSource(oppositeDef, source, String(oppositeDef.field || "").trim());
        }
        return;
      }

      if (isCustomOppositeAggregate(oppositeDef)) return;
      if (oppositeField && oppositeField !== source && !isAutoHistogramBindingForSource(oppositeDef, source)) {
        return;
      }
      if (oppositeAgg === "count") {
        setCountBindingToBinnedSource(oppositeDef, source, String(oppositeDef.field || "").trim());
        return;
      }
      setCountBindingToBinnedSource(oppositeDef, source, String(oppositeDef.field || "").trim());
    };

    const allowNonQuantCountAggregate =
      mode === "aggregate" &&
      aggregateOp === "count" &&
      (channel === "x" || channel === "y");
    const allowTemporalAggregate =
      mode === "aggregate" && resolvedSourceType === "temporal";
    if ((mode === "bin" || mode === "aggregate") && !isQuantitative && !allowNonQuantCountAggregate && !allowTemporalAggregate) {
      delete channelDef.bin;
      delete channelDef.aggregate;
      if (sourceField) {
        channelDef.type = sourceInferredVegaType || "nominal";
      }
      if (channel === "x" || channel === "y") {
        const opposite = channel === "x" ? "y" : "x";
        clearAutoHistogramSignature(spec.encoding[opposite], sourceField);
      }
      applyThetaStackMode();
      applyBarColorLayoutMode();
      applyAreaColorStackMode();
      return true;
    }

    if (mode === "raw") {
      if (isBoxplotMark && (channel === "x" || channel === "y")) {
        const restored = cleanupLocalBoxplotBinnedChannel(channel);
        if (restored && !String(channelDef.field || "").trim()) channelDef.field = restored;
      }
      delete channelDef.bin;
      delete channelDef.aggregate;
      if (String(channelDef.field || "").trim()) {
        channelDef.type = vegaLiteTypeFromInferred(inferColumnTypeFromState(channelDef.field)) || "nominal";
      }
      if ((channel === "x" || channel === "y") && hadBinBefore) {
        const opposite = channel === "x" ? "y" : "x";
        clearAutoHistogramSignature(spec.encoding[opposite], sourceField);
      }
      if (channel === "x" || channel === "y") {
        const opposite = channel === "x" ? "y" : "x";
        const oppositeBinnedSource = binnedSourceFieldForChannel(spec.encoding, opposite);
        clearStaleAutoHistogramAxisTitle(channelDef, oppositeBinnedSource);
      }
      resolveXYEncodingConflicts();
      applyThetaStackMode();
      applyBarColorLayoutMode();
      enforceRuleAxisExclusivityLocal(spec, channel);
      return true;
    }

    if (mode === "bin") {
      if (isBoxplotMark && (channel === "x" || channel === "y")) {
        const restored = cleanupLocalBoxplotBinnedChannel(channel);
        const sourceForBin = String(channelDef.field || "").trim() || restored;
        if (sourceForBin) {
          materializeLocalBoxplotBinnedChannel(channel, sourceForBin, maxbins);
          const targetDef = spec.encoding && spec.encoding[channel] && typeof spec.encoding[channel] === "object"
            ? spec.encoding[channel]
            : channelDef;
          const aliasField = String(targetDef.field || "").trim();
          const autoTitles = new Set([sourceForBin]);
          if (aliasField) autoTitles.add(aliasField);
          setAxisTitleIfAuto(targetDef, sourceForBin, autoTitles);
        } else {
          channelDef.bin = { maxbins };
          delete channelDef.aggregate;
          channelDef.type = "quantitative";
        }
      } else {
        channelDef.bin = { maxbins };
        delete channelDef.aggregate;
        channelDef.type = "quantitative";
        resolveXYEncodingConflicts();
      }
      applyThetaStackMode();
      applyBarColorLayoutMode();
      enforceRuleAxisExclusivityLocal(spec, channel);
      return true;
    }

    if (mode === "aggregate" && (channel === "x" || channel === "y" || channel === "theta" || channel === "radius" || channel === "radius2" || channel === "color" || channel === "size" || channel === "opacity")) {
      if (isBoxplotMark) {
        const restored = cleanupLocalBoxplotBinnedChannel(channel);
        if (restored && !String(channelDef.field || "").trim()) channelDef.field = restored;
      }
      const priorField = String(channelDef.field || "").trim();
      const explicitField = localFieldMappingValue(option, actionUnitId, priorField);
      if (explicitField) channelDef.field = explicitField;
      channelDef.aggregate = aggregateOp;
      delete channelDef.bin;
      channelDef.type = "quantitative";
      let binnedSource = "";
      if (channel === "x" || channel === "y") {
        const opposite = channel === "x" ? "y" : "x";
        binnedSource = binnedSourceFieldForChannel(spec.encoding, opposite);
      }
      if (aggregateOp === "count" && binnedSource) {
        setCountBindingToBinnedSource(channelDef, binnedSource, priorField);
      } else if (aggregateOp === "count" && (channel === "x" || channel === "y")) {
        const aggregateField = String(channelDef.field || explicitField || priorField).trim();
        if (aggregateField) {
          const autoTitles = new Set([
            `count(${aggregateField})`,
            `count(${priorField})`,
          ]);
          setAxisTitleIfAuto(channelDef, `count(${aggregateField})`, autoTitles);
        }
      } else if ((aggregateOp === "sum" || aggregateOp === "mean" || aggregateOp === "median") && (channel === "x" || channel === "y")) {
        const aggregateField = String(channelDef.field || "").trim();
        if (aggregateField) {
          const autoTitles = new Set([
            `${aggregateOp}(${aggregateField})`,
            `${aggregateOp}(${priorField})`,
            `count(${priorField})`,
          ]);
          if (binnedSource) autoTitles.add(`count(${binnedSource})`);
          setAxisTitleIfAuto(channelDef, `${aggregateOp}(${aggregateField})`, autoTitles);
        }
      }
      resolveXYEncodingConflicts();
      applyThetaStackMode();
      applyBarColorLayoutMode();
      enforceRuleAxisExclusivityLocal(spec, channel);
      return true;
    }

    return false;
  }

  return {
    applyLocalEncodingSemanticPreview,
  };
}

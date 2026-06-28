import { decodePointerToken, getJsonPointerValue, setJsonPointerValue } from "./json_pointer.js";

export function createLocalPreviewCore({ state, fixedPropertyChannels }) {
  function inferColumnTypeFromState(fieldName) {
    const columns = (state.state && state.state.dataset_columns) || [];
    const target = String(fieldName || "").trim();
    if (!target) return "unknown";
    const direct = columns.find((col) => String(col.name || "").trim() === target);
    if (direct) return String(direct.inferred_type || "unknown").trim().toLowerCase();
    const lower = target.toLowerCase();
    const folded = columns.find((col) => String(col.name || "").trim().toLowerCase() === lower);
    return folded ? String(folded.inferred_type || "unknown").trim().toLowerCase() : "unknown";
  }

  function vegaLiteTypeFromInferred(inferredType) {
    const t = String(inferredType || "").trim().toLowerCase();
    if (t === "numeric") return "quantitative";
    if (t === "temporal") return "temporal";
    if (t === "ordinal") return "ordinal";
    return "nominal";
  }

  function parseMaybeDate(value) {
    if (typeof value !== "string") return null;
    const text = value.trim();
    if (!text) return null;
    const dt = new Date(text);
    if (Number.isNaN(dt.getTime())) return null;
    return dt;
  }

  function computeDomainForField(spec, field, vlType) {
    const rows =
      spec && spec.data && Array.isArray(spec.data.values) ? spec.data.values.filter((r) => r && typeof r === "object") : [];
    if (!rows.length) return null;
    const raw = rows
      .map((row) => row[field])
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
    if (!raw.length) return null;

    if (vlType === "quantitative") {
      const nums = raw
        .map((v) => Number(String(v).replaceAll(",", "")))
        .filter((n) => Number.isFinite(n));
      if (!nums.length) return null;
      return [Math.min(...nums), Math.max(...nums)];
    }

    if (vlType === "temporal") {
      const pairs = raw
        .map((v) => ({ raw: v, dt: parseMaybeDate(v) }))
        .filter((item) => item.dt !== null);
      if (pairs.length < 2) return null;
      pairs.sort((a, b) => a.dt.getTime() - b.dt.getTime());
      return [pairs[0].raw, pairs[pairs.length - 1].raw];
    }

    const uniq = [];
    const seen = new Set();
    for (const value of raw) {
      const key = String(value);
      if (seen.has(key)) continue;
      seen.add(key);
      uniq.push(value);
      if (uniq.length >= 30) break;
    }
    return uniq.length ? uniq : null;
  }

  function normalizeScaleDomainBoundsForLocalPreview(spec, pointer) {
    const tokens = String(pointer || "")
      .split("/")
      .filter((t) => t.length > 0)
      .map(decodePointerToken);
    if (tokens.length < 2) return;
    const endpoint = tokens[tokens.length - 1];
    if (endpoint !== "0" && endpoint !== "1") return;
    if (tokens[tokens.length - 2] !== "domain") return;

    let cur = spec;
    for (let i = 0; i < tokens.length - 1; i += 1) {
      if (!cur || typeof cur !== "object") return;
      cur = cur[tokens[i]];
    }
    if (!Array.isArray(cur) || cur.length < 2) return;
    const low = Number(cur[0]);
    const high = Number(cur[1]);
    if (!Number.isFinite(low) || !Number.isFinite(high)) return;

    if (endpoint === "0" && low > high) cur[1] = low;
    if (endpoint === "1" && high < low) cur[0] = high;
  }

  function scaleBasePointerContextForLocalPreview(pending) {
    const pointer = String((pending && pending.target_json_pointer) || "");
    const tokens = pointer
      .split("/")
      .filter((t) => t.length > 0)
      .map(decodePointerToken);
    if (tokens.length >= 3 && tokens[0] === "encoding" && tokens[2] === "scale") {
      return { basePointer: `/encoding/${tokens[1]}/scale`, channel: String(tokens[1] || "") };
    }
    if (tokens.length >= 2 && tokens[0] === "resolve" && tokens[1] === "scale") {
      return { basePointer: "/resolve/scale", channel: "" };
    }
    return { basePointer: "", channel: "" };
  }

  function coerceNumberForLocalScale(value) {
    if (value === null || value === undefined || value === "") return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function domainValuesCrossForLocalPreview(a, b) {
    const aNum = coerceNumberForLocalScale(a);
    const bNum = coerceNumberForLocalScale(b);
    if (aNum !== null && bNum !== null) return aNum > bNum;
    const aDate = parseMaybeDate(a);
    const bDate = parseMaybeDate(b);
    if (aDate && bDate) return aDate.getTime() > bDate.getTime();
    return String(a) > String(b);
  }

  function coerceScaleDomainValueForLocalPreview(value, channel, spec, pending = null) {
    const channelToken = String(channel || "").trim();
    if (channelToken && spec && spec.encoding && typeof spec.encoding === "object") {
      const channelDef = spec.encoding[channelToken];
      const vlType = String(channelDef && channelDef.type ? channelDef.type : "").trim().toLowerCase();
      if (vlType === "temporal") {
        const choices = Array.isArray(pending && pending.choices) ? pending.choices : [];
        if (choices.length > 0) {
          const idx = Number(value);
          if (Number.isFinite(idx)) {
            const bounded = Math.max(0, Math.min(choices.length - 1, Math.round(idx)));
            const mapped = choices[bounded];
            if (mapped && mapped.value !== undefined && mapped.value !== null && String(mapped.value).trim() !== "") {
              return String(mapped.value).trim();
            }
          }
        }
        if (typeof value === "string") {
          const token = value.trim();
          if (token) return token;
        }
        if (value instanceof Date && Number.isFinite(value.getTime())) {
          return value.toISOString();
        }
      }
    }
    const numeric = coerceNumberForLocalScale(value);
    if (numeric !== null) return numeric;
    return value;
  }

  function normalizeScaleDomainMode(raw, fallback = "include") {
    const token = String(raw || "").trim().toLowerCase();
    if (token === "include" || token === "exclude") return token;
    return fallback === "exclude" ? "exclude" : "include";
  }

  function pendingInputsForScaleAction(optionLike, actionUnitId) {
    const actionToken = String(actionUnitId || "").trim();
    if (!actionToken) return [];
    const pendingInputs = Array.isArray(optionLike && optionLike.pending_inputs) ? optionLike.pending_inputs : [];
    return pendingInputs.filter((item) => String(item && item.action_unit_id ? item.action_unit_id : "").trim() === actionToken);
  }

  function scaleDomainChoiceValues(pendingInput) {
    const choices = Array.isArray(pendingInput && pendingInput.choices) ? pendingInput.choices : [];
    return choices
      .map((choice) => (choice && choice.value !== undefined ? choice.value : null))
      .filter((value) => value !== null && value !== undefined && String(value).trim() !== "");
  }

  function defaultScaleDomainForLocalPreview(spec, channel) {
    const channelToken = String(channel || "").trim();
    if (!channelToken || !spec || !spec.encoding || typeof spec.encoding !== "object") {
      return [0, 100];
    }
    const channelDef = spec.encoding[channelToken];
    if (!channelDef || typeof channelDef !== "object") return [0, 100];
    const field = String(channelDef.field || "").trim();
    const vlType = String(channelDef.type || "").trim().toLowerCase();
    if (!field) return [0, 100];
    const domain = computeDomainForField(spec, field, vlType);
    if (!Array.isArray(domain) || domain.length < 2) return [0, 100];
    if (vlType === "quantitative") {
      const low = coerceNumberForLocalScale(domain[0]);
      const high = coerceNumberForLocalScale(domain[1]);
      if (low === null || high === null) return [0, 100];
      return [low, high];
    }
    return [domain[0], domain[1]];
  }

  function applyLocalScaleSemanticPreview(spec, pending, value, optionLike = null) {
    if (!spec || typeof spec !== "object" || !pending || typeof pending !== "object") return false;
    const semanticKey = String(pending.semantic_key || "");
    if (semanticKey === "scale_resolve_x" || semanticKey === "scale_resolve_y") {
      const axis = semanticKey.endsWith("_x") ? "x" : "y";
      const token = String(value || "").trim().toLowerCase();
      const resolved = token === "independent" ? "independent" : "shared";
      setJsonPointerValue(spec, `/resolve/scale/${axis}`, resolved);
      return true;
    }

    const { basePointer, channel } = scaleBasePointerContextForLocalPreview(pending);
    if (basePointer) {
      const existing = getJsonPointerValue(spec, basePointer);
      const scaleObj = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing } : {};

      if (semanticKey === "scale_type") {
        const scaleType = String(value || "").trim().toLowerCase() || "linear";
        scaleObj.type = scaleType;
        if (scaleType !== "log") delete scaleObj.base;
        if (scaleType !== "pow") delete scaleObj.exponent;
        if (scaleType !== "symlog") delete scaleObj.constant;
        if (scaleType === "point" || scaleType === "band" || scaleType === "ordinal") {
          delete scaleObj.zero;
        }
        if (
          scaleType === "point" ||
          scaleType === "band" ||
          scaleType === "ordinal" ||
          scaleType === "quantize" ||
          scaleType === "quantile" ||
          scaleType === "threshold"
        ) {
          delete scaleObj.nice;
        }
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }

      if (semanticKey === "scale_domain_min" || semanticKey === "scale_domain_max") {
        let domain = Array.isArray(scaleObj.domain) ? scaleObj.domain.slice(0, 2) : defaultScaleDomainForLocalPreview(spec, channel);
        while (domain.length < 2) {
          domain.push(domain.length ? domain[domain.length - 1] : 0);
        }
        const endpoint = semanticKey.endsWith("_min") ? 0 : 1;
        domain[endpoint] = coerceScaleDomainValueForLocalPreview(value, channel, spec, pending);
        if (domainValuesCrossForLocalPreview(domain[0], domain[1])) {
          domain[1 - endpoint] = domain[endpoint];
        }
        scaleObj.domain = [domain[0], domain[1]];
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }

      if (semanticKey === "scale_domain_mode" || semanticKey === "scale_domain_categories") {
        const actionUnitId = String(pending.action_unit_id || "").trim();
        const actionPending = pendingInputsForScaleAction(optionLike, actionUnitId);
        const modePending = actionPending.find(
          (item) =>
            String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "scale_semantic" &&
            String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "scale_domain_mode"
        );
        const categoriesPending = actionPending.find(
          (item) =>
            String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "scale_semantic" &&
            String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "scale_domain_categories"
        );
        const defaultMode = normalizeScaleDomainMode(modePending ? modePending.default_value : "include");
        const modeValue = semanticKey === "scale_domain_mode"
          ? normalizeScaleDomainMode(value, defaultMode)
          : normalizeScaleDomainMode(
              modePending && modePending.resolved_value !== undefined && modePending.resolved_value !== null
                ? modePending.resolved_value
                : modePending
                  ? modePending.default_value
                  : defaultMode,
              defaultMode
            );
        const selectedRaw = semanticKey === "scale_domain_categories"
          ? (Array.isArray(value) ? value : value == null ? [] : [value])
          : (categoriesPending && categoriesPending.resolved_value !== undefined && categoriesPending.resolved_value !== null
              ? (Array.isArray(categoriesPending.resolved_value) ? categoriesPending.resolved_value : [])
              : (categoriesPending && Array.isArray(categoriesPending.default_value) ? categoriesPending.default_value : []));
        let allCategories = scaleDomainChoiceValues(categoriesPending);
        if (allCategories.length === 0 && Array.isArray(scaleObj.domain)) {
          allCategories = scaleObj.domain.slice();
        }
        if (allCategories.length === 0 && channel && spec.encoding && typeof spec.encoding === "object") {
          const channelDef = spec.encoding[channel];
          const field = String(channelDef && channelDef.field ? channelDef.field : "").trim();
          const vlType = String(channelDef && channelDef.type ? channelDef.type : "").trim().toLowerCase();
          const computed = computeDomainForField(spec, field, vlType);
          if (Array.isArray(computed)) allCategories = computed.slice();
        }
        const byKey = new Map(allCategories.map((item) => [String(item), item]));
        const selectedCategories = selectedRaw
          .map((item) => String(item))
          .filter((key) => byKey.has(key))
          .map((key) => byKey.get(key));
        let nextDomain = [];
        if (modeValue === "exclude") {
          const selectedSet = new Set(selectedCategories.map((item) => String(item)));
          nextDomain = allCategories.filter((item) => !selectedSet.has(String(item)));
        } else if (selectedCategories.length > 0) {
          nextDomain = selectedCategories.slice();
        } else {
          nextDomain = allCategories.slice();
        }
        if (nextDomain.length === 0) nextDomain = allCategories.slice();
        scaleObj.domain = nextDomain;
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }

      if (semanticKey === "scale_range_min" || semanticKey === "scale_range_max") {
        let rangeValues = Array.isArray(scaleObj.range) ? scaleObj.range.slice(0, 2) : [0, 100];
        while (rangeValues.length < 2) {
          rangeValues.push(rangeValues.length ? rangeValues[rangeValues.length - 1] : 0);
        }
        const endpoint = semanticKey.endsWith("_min") ? 0 : 1;
        const parsed = coerceNumberForLocalScale(value);
        rangeValues[endpoint] = parsed === null ? Number(rangeValues[endpoint] || 0) : parsed;
        if (domainValuesCrossForLocalPreview(rangeValues[0], rangeValues[1])) {
          rangeValues[1 - endpoint] = rangeValues[endpoint];
        }
        scaleObj.range = [rangeValues[0], rangeValues[1]];
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }

      if (semanticKey === "scale_reverse" || semanticKey === "scale_nice" || semanticKey === "scale_zero" || semanticKey === "scale_clamp") {
        const key = semanticKey.replace("scale_", "");
        scaleObj[key] = Boolean(value);
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }

      if (semanticKey === "scale_scheme" || semanticKey === "scale_interpolate") {
        const key = semanticKey.replace("scale_", "");
        const token = String(value || "").trim();
        if (!token) return false;
        scaleObj[key] = token;
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }

      if (semanticKey === "scale_base" || semanticKey === "scale_exponent" || semanticKey === "scale_constant") {
        const key = semanticKey.replace("scale_", "");
        const numeric = coerceNumberForLocalScale(value);
        if (numeric === null) return false;
        scaleObj[key] = numeric;
        setJsonPointerValue(spec, basePointer, scaleObj);
        return true;
      }
    }

    if (!pending.target_json_pointer) return false;
    setJsonPointerValue(spec, pending.target_json_pointer, value);
    normalizeScaleDomainBoundsForLocalPreview(spec, pending.target_json_pointer);
    return true;
  }

  function encodeChannelFromActionId(actionUnitId) {
    const id = String(actionUnitId || "").trim();
    if (id.startsWith("encode.map.position.")) {
      const channel = id.split(".").pop();
      if (
        channel === "x" ||
        channel === "y" ||
        channel === "theta" ||
        channel === "radius" ||
        channel === "radius2" ||
        channel === "color"
      ) {
        return channel;
      }
    }
    const propertyChannel = encodePropertyChannelFromActionId(id);
    if (propertyChannel) return propertyChannel;
    return null;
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

  function normalizeEncodePropertyValueSource(raw, fallback = "variable") {
    const token = String(raw || "").trim().toLowerCase();
    if (token === "variable" || token === "fixed" || token === "count") return token;
    return fallback === "fixed" || fallback === "count" ? fallback : "variable";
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
      const mark =
        spec && typeof spec === "object" && spec.mark !== undefined && spec.mark !== null ? spec.mark : null;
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

  return {
    inferColumnTypeFromState,
    vegaLiteTypeFromInferred,
    parseMaybeDate,
    computeDomainForField,
    normalizeScaleDomainBoundsForLocalPreview,
    scaleBasePointerContextForLocalPreview,
    coerceNumberForLocalScale,
    domainValuesCrossForLocalPreview,
    coerceScaleDomainValueForLocalPreview,
    defaultScaleDomainForLocalPreview,
    applyLocalScaleSemanticPreview,
    encodeChannelFromActionId,
    encodePropertyChannelFromActionId,
    encodePropertyFixedChannelFromActionId,
    normalizeEncodePropertyValueSource,
    normalizeFixedHexColor,
    normalizeFixedStrokeDash,
    normalizeFixedPropertyValue,
    markTypeTokenFromSpec,
    isRuleMarkSpec,
    enforceRuleAxisExclusivityLocal,
  };
}

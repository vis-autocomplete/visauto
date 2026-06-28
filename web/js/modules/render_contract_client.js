export function createRenderContractClientHelpers({
  state,
  normalizeActionRowScope,
  previewTrackSpecWithDefaults = null,
  buildDisplayPreviewWithLayerSync = null,
  getOptionLayerSyncMode = null,
  optionDisplaySpec = null,
}) {
  function toToken(value) {
    return String(value == null ? "" : value).trim();
  }

  function cloneValue(value) {
    if (typeof structuredClone === "function") {
      return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
  }

  function stableSerialize(value) {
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

  function hashFnv1a(raw) {
    const text = String(raw || "");
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }

  function hashStable(value) {
    return hashFnv1a(stableSerialize(value));
  }

  function normalizeLayerSyncMode(mode) {
    return String(mode || "").trim().toLowerCase() === "sync" ? "sync" : "not_sync";
  }

  function resolvedLayerSyncModeForOption(optionLike) {
    if (typeof getOptionLayerSyncMode !== "function") return "not_sync";
    try {
      return normalizeLayerSyncMode(getOptionLayerSyncMode(optionLike));
    } catch (_) {
      return "not_sync";
    }
  }

  function defaultAppliedTrackSpec(optionLike) {
    if (!optionLike || typeof optionLike !== "object") return null;
    if (typeof previewTrackSpecWithDefaults === "function") {
      try {
        const trackSpec = previewTrackSpecWithDefaults(optionLike);
        if (trackSpec && typeof trackSpec === "object") return trackSpec;
      } catch (_) {
        // Fall through to final_spec.
      }
    }
    if (optionLike.final_spec && typeof optionLike.final_spec === "object") {
      return optionLike.final_spec;
    }
    return null;
  }

  function modeAwareDisplaySpec(optionLike) {
    if (typeof buildDisplayPreviewWithLayerSync !== "function") return null;
    const trackSpec = defaultAppliedTrackSpec(optionLike);
    if (!trackSpec || typeof trackSpec !== "object") return null;
    try {
      const mode = resolvedLayerSyncModeForOption(optionLike);
      const displaySpec = buildDisplayPreviewWithLayerSync(optionLike, trackSpec, mode);
      if (displaySpec && typeof displaySpec === "object") return displaySpec;
    } catch (_) {
      return null;
    }
    return null;
  }

  function containsRegressionTransform(spec) {
    const transforms = Array.isArray(spec && spec.transform) ? spec.transform : [];
    for (let index = transforms.length - 1; index >= 0; index -= 1) {
      const step = transforms[index];
      if (!step || typeof step !== "object") continue;
      if (Object.prototype.hasOwnProperty.call(step, "regression") && Object.prototype.hasOwnProperty.call(step, "on")) {
        return true;
      }
    }
    return false;
  }

  function isRegressionOverlayLike(optionLike) {
    if (!optionLike || typeof optionLike !== "object") return false;
    if (optionLike.regression_overlay_source_spec && typeof optionLike.regression_overlay_source_spec === "object") {
      return true;
    }
    const members = Array.isArray(optionLike.members) ? optionLike.members : [];
    if (members.some((member) => toToken(member).toLowerCase() === "transform.apply.regression")) {
      return true;
    }
    return containsRegressionTransform(optionLike.final_spec);
  }

  function canonicalOptionSpec(optionLike) {
    if (!optionLike || typeof optionLike !== "object") return null;
    if (isRegressionOverlayLike(optionLike) && optionLike.display_spec && typeof optionLike.display_spec === "object") {
      return cloneValue(optionLike.display_spec);
    }
    const modeAware = modeAwareDisplaySpec(optionLike);
    if (modeAware && typeof modeAware === "object") {
      return cloneValue(modeAware);
    }
    if (typeof optionDisplaySpec === "function") {
      try {
        const resolved = optionDisplaySpec(optionLike);
        if (resolved && typeof resolved === "object") return cloneValue(resolved);
      } catch (_) {
        // Fall through to raw fields.
      }
    }
    if (optionLike.display_spec && typeof optionLike.display_spec === "object") {
      return cloneValue(optionLike.display_spec);
    }
    if (optionLike.thumbnail_spec && typeof optionLike.thumbnail_spec === "object") {
      return cloneValue(optionLike.thumbnail_spec);
    }
    if (optionLike.final_spec && typeof optionLike.final_spec === "object") {
      return cloneValue(optionLike.final_spec);
    }
    return null;
  }

  function canonicalDisplaySpecHash(optionLike) {
    if (!optionLike || typeof optionLike !== "object") return "";
    const canonicalSpec = canonicalOptionSpec(optionLike);
    if (canonicalSpec && typeof canonicalSpec === "object") {
      try {
        return hashStable(canonicalSpec);
      } catch (_) {
        // Fall through to hash token.
      }
    }
    return String(optionLike.display_spec_hash || "").trim();
  }

  function latestDisplaySpecHashByOptionId(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return "";
    const scopeEntries = Object.entries(state.optionsByScope || {});
    for (const [scope, scoped] of scopeEntries) {
      const scopeToken = normalizeActionRowScope(scope);
      if (!Array.isArray(state.optionsByScope[scopeToken])) continue;
      const found = state.optionsByScope[scopeToken].find(
        (item) => String(item && item.option_id ? item.option_id : "").trim() === token
      );
      if (found && typeof found === "object") {
        return canonicalDisplaySpecHash(found);
      }
    }
    if (Array.isArray(state.options)) {
      const fallback = state.options.find((item) => String(item && item.option_id ? item.option_id : "").trim() === token);
      if (fallback && typeof fallback === "object") {
        return canonicalDisplaySpecHash(fallback);
      }
    }
    return "";
  }

  function isStaleRenderPayload(optionId, displaySpecHash) {
    const optionToken = String(optionId || "").trim();
    if (!optionToken) return false;
    const payloadHash = String(displaySpecHash || "").trim();
    if (!payloadHash) return false;
    const latestHash = latestDisplaySpecHashByOptionId(optionToken);
    if (!latestHash) return false;
    return latestHash !== payloadHash;
  }

  return {
    canonicalOptionSpec,
    canonicalDisplaySpecHash,
    latestDisplaySpecHashByOptionId,
    isStaleRenderPayload,
  };
}

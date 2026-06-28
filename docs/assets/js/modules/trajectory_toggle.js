export function createTrajectoryToggleHelpers({
  state,
  resolveOptionScope,
  api,
  upsertOptionForScope,
  syncActiveScopeOptions,
  renderCards,
  previewTrackSpecWithDefaults,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  canonicalOptionSpec,
  renderSpec,
  el,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  previewOpacity,
  setStatus,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
}) {
  void api;

  function hashStringFnv1a(raw) {
    const text = String(raw || "");
    let hash = 0x811c9dc5;
    for (let idx = 0; idx < text.length; idx += 1) {
      hash ^= text.charCodeAt(idx);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }

  function stableSerialize(value) {
    if (value === null) return "null";
    const valueType = typeof value;
    if (valueType === "string") return JSON.stringify(value);
    if (valueType === "number") {
      return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
    }
    if (valueType === "boolean") return value ? "true" : "false";
    if (Array.isArray(value)) {
      return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
    }
    if (valueType === "object") {
      const keys = Object.keys(value).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(String(value));
  }

  function normalizedIntList(rawValues) {
    if (!Array.isArray(rawValues)) return [];
    return rawValues
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value >= 0)
      .sort((a, b) => a - b);
  }

  function pendingSignature(optionLike) {
    const pendingInputs = Array.isArray(optionLike && optionLike.pending_inputs) ? optionLike.pending_inputs : [];
    const normalized = pendingInputs
      .map((pending) => {
        if (!pending || typeof pending !== "object") return null;
        return {
          input_id: String(pending.input_id || "").trim(),
          status: String(pending.status || "").trim().toLowerCase(),
          required: Boolean(pending.required),
          resolved_value: pending.resolved_value,
        };
      })
      .filter((item) => item && item.input_id);
    return hashStringFnv1a(stableSerialize(normalized));
  }

  function toggleDryRunContextKey(optionLike, recommendationScope, stepIndex, enabled) {
    const optionId = String(optionLike && optionLike.option_id ? optionLike.option_id : "").trim();
    const scopeToken = String(recommendationScope || "").trim().toLowerCase();
    const displaySpecHash = String(optionLike && optionLike.display_spec_hash ? optionLike.display_spec_hash : "").trim();
    const members = Array.isArray(optionLike && optionLike.members)
      ? optionLike.members.map((member) => String(member || "").trim()).filter(Boolean)
      : [];
    const payload = {
      session_id: String(state && state.sessionId ? state.sessionId : ""),
      option_id: optionId,
      recommendation_scope: scopeToken,
      step_index: Number(stepIndex),
      enabled: Boolean(enabled),
      display_spec_hash: displaySpecHash,
      status: String(optionLike && optionLike.status ? optionLike.status : "").trim().toLowerCase(),
      members,
      disabled_step_indices: normalizedIntList(optionLike && optionLike.disabled_step_indices),
      pending_signature: pendingSignature(optionLike),
    };
    return `toggle:${hashStringFnv1a(stableSerialize(payload))}`;
  }

  function stepIsCurrentlyDisabled(optionLike, stepIndex) {
    const disabled = Array.isArray(optionLike && optionLike.disabled_step_indices)
      ? optionLike.disabled_step_indices
      : [];
    const target = Number(stepIndex);
    if (!Number.isInteger(target) || target < 0) return false;
    return disabled.some((idx) => Number(idx) === target);
  }

  function toggleWouldChangeState(optionLike, stepIndex, enabled) {
    const currentlyDisabled = stepIsCurrentlyDisabled(optionLike, stepIndex);
    if (Boolean(enabled)) return currentlyDisabled;
    return !currentlyDisabled;
  }

  function runtimeError(reason) {
    const reasonToken = String(reason || "unknown").trim().toLowerCase() || "unknown";
    if (typeof bumpClientRuntimeFallback === "function") {
      bumpClientRuntimeFallback("generate", reasonToken);
    }
    if (typeof setStatus === "function") {
      setStatus(`Client runtime required (generate): ${reasonToken}`);
    }
    throw new Error(`client_runtime_required:generate:${reasonToken}`);
  }

  function ensureRuntimeEnabled() {
    const enabled =
      typeof shouldUseClientRuntimeFeature === "function" &&
      shouldUseClientRuntimeFeature("generate");
    if (!enabled) runtimeError("feature_disabled");
    if (typeof callClientRuntimeWorker !== "function") runtimeError("worker_unavailable");
  }

  async function callToggleWorkerRequired(payload, timeoutMs = 2000) {
    ensureRuntimeEnabled();
    let result = null;
    try {
      result = await callClientRuntimeWorker("toggle_step_apply", payload, timeoutMs);
    } catch (err) {
      runtimeError(`worker_error_${String(err && err.message ? err.message : err).trim().toLowerCase()}`);
    }
    if (result && typeof result === "object" && result.unsupported) {
      runtimeError(`worker_${String(result.reason || "unsupported").trim().toLowerCase()}`);
    }
    if (!result || typeof result !== "object" || !result.option || typeof result.option !== "object") {
      runtimeError("worker_invalid_result");
    }
    return result.option;
  }

  async function toggleTrajectoryStepImpl(option, optionScope, stepIndex, enabled, opts = {}) {
    if (!state.sessionId) return null;
    const optionId = String(option && option.option_id ? option.option_id : "");
    if (!optionId) return null;
    if (!toggleWouldChangeState(option, stepIndex, enabled)) {
      return option;
    }
    const shouldRerenderCards = !Object.prototype.hasOwnProperty.call(opts || {}, "rerender")
      ? true
      : Boolean(opts.rerender);
    const shouldRenderPreview = !Object.prototype.hasOwnProperty.call(opts || {}, "preview")
      ? true
      : Boolean(opts.preview);
    const scoped = resolveOptionScope(optionId, optionScope);
    const contextKey = toggleDryRunContextKey(option, scoped, stepIndex, enabled);

    const updated = await callToggleWorkerRequired(
      {
        session_id: state.sessionId,
        option_id: optionId,
        option,
        recommendation_scope: scoped,
        step_index: Number(stepIndex),
        enabled: Boolean(enabled),
        context_key: contextKey,
      },
      2000
    );

    upsertOptionForScope(scoped, updated);
    syncActiveScopeOptions();
    if (shouldRerenderCards) {
      renderCards();
    }
    if (shouldRenderPreview && String(state.hoveredOptionId || "") === optionId) {
      const previewTrackSpec = previewTrackSpecWithDefaults(updated);
      const previewSpec =
        canonicalOptionSpec(updated) ||
        buildDisplayPreviewWithLayerSync(updated, previewTrackSpec) ||
        optionDisplaySpec(updated);
      if (previewSpec) {
        const rendered = await renderSpec(el.ghostView, previewSpec, previewOpacity);
        if (rendered) {
          renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        }
      }
    }
    return updated;
  }

  async function previewToggleTrajectoryStepImpl(option, optionScope, stepIndex, enabled) {
    if (!state.sessionId) return null;
    const optionId = String(option && option.option_id ? option.option_id : "");
    if (!optionId) return null;
    if (!toggleWouldChangeState(option, stepIndex, enabled)) {
      return option;
    }
    const scoped = resolveOptionScope(optionId, optionScope);
    const contextKey = toggleDryRunContextKey(option, scoped, stepIndex, enabled);
    return callToggleWorkerRequired(
      {
        session_id: state.sessionId,
        option_id: optionId,
        option,
        recommendation_scope: scoped,
        step_index: Number(stepIndex),
        enabled: Boolean(enabled),
        dry_run: true,
        context_key: contextKey,
      },
      1800
    );
  }

  return {
    toggleTrajectoryStepImpl,
    previewToggleTrajectoryStepImpl,
  };
}

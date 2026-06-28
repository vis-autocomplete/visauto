export function createOptionsPollingHelpers({
  state,
  actionRowScopes,
  actionRowScopeSet,
  normalizeActionRowScope,
  unlockedActionRowScopes,
  isActionRowScopeUnlocked,
  actionRowLabel,
  setOptionsForScope,
  renderActionRowNavigator,
  syncActiveScopeOptions,
  renderCards,
  api,
  setStatus,
  isOptionPendingStatus,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
}) {
  void api;

  let optionsLoadController = null;
  let flowSeq = 0;
  const OPTIONS_POLL_INTERVAL_MS = 2200;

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

  function runtimeError(feature, reason) {
    const featureToken = String(feature || "runtime").trim().toLowerCase() || "runtime";
    const reasonToken = String(reason || "unknown").trim().toLowerCase() || "unknown";
    if (typeof bumpClientRuntimeFallback === "function") {
      bumpClientRuntimeFallback(featureToken, reasonToken);
    }
    const message = `Client runtime required (${featureToken}): ${reasonToken}`;
    if (typeof setStatus === "function") setStatus(message);
    throw new Error(`client_runtime_required:${featureToken}:${reasonToken}`);
  }

  function sortedMemberTokens(rawMembers) {
    if (rawMembers instanceof Set) {
      return Array.from(rawMembers.values()).map((member) => String(member || "").trim()).filter(Boolean).sort();
    }
    if (Array.isArray(rawMembers)) {
      return rawMembers.map((member) => String(member || "").trim()).filter(Boolean).sort();
    }
    if (!rawMembers || typeof rawMembers !== "object") return [];
    return Object.keys(rawMembers)
      .filter((member) => Boolean(rawMembers[member]))
      .map((member) => String(member || "").trim())
      .filter(Boolean)
      .sort();
  }

  function datasetColumnsSignature(sessionState) {
    const columns = Array.isArray(sessionState && sessionState.dataset_columns) ? sessionState.dataset_columns : [];
    const normalized = columns
      .map((column) => {
        if (!column || typeof column !== "object") return null;
        return {
          name: String(column.name || column.field || "").trim(),
          type: String(column.type || column.semantic_type || "").trim().toLowerCase(),
          selected: Boolean(column.selected),
        };
      })
      .filter((column) => column && column.name);
    return hashStringFnv1a(stableSerialize(normalized));
  }

  function logicalActiveTrackContext(sessionState) {
    const markTracks =
      sessionState && sessionState.mark_tracks && typeof sessionState.mark_tracks === "object"
        ? sessionState.mark_tracks
        : {};
    const activeTrackId = String(sessionState && sessionState.active_track_id ? sessionState.active_track_id : "").trim();
    const activeTrack =
      activeTrackId && markTracks[activeTrackId] && typeof markTracks[activeTrackId] === "object"
        ? markTracks[activeTrackId]
        : null;
    const sourceTrackId =
      activeTrack &&
      activeTrack.auto_generated &&
      String(activeTrack.source_track_id || "").trim() &&
      markTracks[String(activeTrack.source_track_id || "").trim()] &&
      typeof markTracks[String(activeTrack.source_track_id || "").trim()] === "object"
        ? String(activeTrack.source_track_id || "").trim()
        : "";
    const resolvedTrackId = sourceTrackId || activeTrackId;
    const resolvedTrack =
      resolvedTrackId && markTracks[resolvedTrackId] && typeof markTracks[resolvedTrackId] === "object"
        ? markTracks[resolvedTrackId]
        : null;
    return {
      activeTrackId,
      activeTrack,
      resolvedTrackId,
      resolvedTrack,
      markTracks,
    };
  }

  function recommendationContextKey(scope) {
    const recommendationScope = normalizeActionRowScope(scope);
    const sessionState = state && state.state && typeof state.state === "object" ? state.state : {};
    const {
      activeTrackId,
      activeTrack,
      resolvedTrackId,
      resolvedTrack,
    } = logicalActiveTrackContext(sessionState);
    const recommendationTrackId = resolvedTrackId || activeTrackId;
    const recommendationTrack = resolvedTrack || activeTrack;
    const activeSpec = activeTrack && activeTrack.spec && typeof activeTrack.spec === "object" ? activeTrack.spec : null;
    const trackSelectedActionMembers =
      sessionState.track_selected_action_members && typeof sessionState.track_selected_action_members === "object"
        ? sessionState.track_selected_action_members
        : {};
    const selectedMembers = recommendationTrackId ? sortedMemberTokens(trackSelectedActionMembers[recommendationTrackId]) : [];
    const digestPayload = {
      session_id: String(state && state.sessionId ? state.sessionId : ""),
      recommendation_scope: recommendationScope,
      recommendation_mode: String(sessionState.recommendation_mode || ""),
      agent_randomness: Number(sessionState.agent_randomness || 0),
      agent_saturation_thrd: Number(sessionState.agent_saturation_thrd || 0),
      agent_max_steps: Number(sessionState.agent_max_steps || 0),
      active_track_id: recommendationTrackId,
      ui_active_track_id: activeTrackId,
      root_track_id: String(sessionState.root_track_id || ""),
      dataset_type: String(sessionState.dataset_type || ""),
      active_selected_mark: String(recommendationTrack && recommendationTrack.selected_mark ? recommendationTrack.selected_mark : ""),
      selected_action_members: selectedMembers,
      active_spec_hash:
        recommendationTrack && recommendationTrack.spec && typeof recommendationTrack.spec === "object"
          ? hashStringFnv1a(stableSerialize(recommendationTrack.spec))
          : activeSpec
            ? hashStringFnv1a(stableSerialize(activeSpec))
            : "",
      dataset_columns_hash: datasetColumnsSignature(sessionState),
    };
    return `rec:${hashStringFnv1a(stableSerialize(digestPayload))}`;
  }

  function recommendationAnchorsForTrack(sessionState, activeTrackId) {
    const trackSelectedActionMembers =
      sessionState.track_selected_action_members && typeof sessionState.track_selected_action_members === "object"
        ? sessionState.track_selected_action_members
        : {};
    const selectedActionMembers = sessionState.selected_action_members;
    let rawMembers = [];
    if (activeTrackId && trackSelectedActionMembers[activeTrackId] !== undefined) {
      rawMembers = trackSelectedActionMembers[activeTrackId];
    } else if (Array.isArray(selectedActionMembers)) {
      rawMembers = selectedActionMembers;
    } else if (selectedActionMembers && typeof selectedActionMembers === "object") {
      rawMembers = Object.keys(selectedActionMembers).filter((member) => Boolean(selectedActionMembers[member]));
    }
    return sortedMemberTokens(rawMembers);
  }

  function buildRuntimeContextForScope(scope, contextKey) {
    const recommendationScope = normalizeActionRowScope(scope);
    const sessionState = state && state.state && typeof state.state === "object" ? state.state : {};
    const {
      activeTrackId,
      activeTrack,
      resolvedTrackId,
      resolvedTrack,
      markTracks,
    } = logicalActiveTrackContext(sessionState);
    const runtimeTrackId = resolvedTrackId || activeTrackId;
    const runtimeTrack = resolvedTrack || activeTrack;
    const currentSpec =
      runtimeTrack && runtimeTrack.spec && typeof runtimeTrack.spec === "object"
        ? runtimeTrack.spec
        : sessionState.current_spec && typeof sessionState.current_spec === "object"
          ? sessionState.current_spec
          : {};
    const selectedMark = String(
      runtimeTrack && runtimeTrack.selected_mark ? runtimeTrack.selected_mark : sessionState.selected_mark || ""
    ).trim();
    const datasetColumns =
      Array.isArray(sessionState.dataset_columns) && sessionState.dataset_columns.length > 0
        ? sessionState.dataset_columns
        : Array.isArray(sessionState.available_columns)
          ? sessionState.available_columns
          : [];
    return {
      context_key: String(contextKey || ""),
      recommendation_scope: recommendationScope,
      recommendation_mode: String(sessionState.recommendation_mode || "one_step"),
      active_track_id: runtimeTrackId || null,
      ui_active_track_id: activeTrackId || null,
      root_track_id: String(sessionState.root_track_id || "").trim() || null,
      selected_mark: selectedMark || null,
      current_spec: currentSpec,
      dataset_type: String(sessionState.dataset_type || ""),
      dataset_columns: datasetColumns,
      anchors: recommendationAnchorsForTrack(sessionState, runtimeTrackId || activeTrackId),
      agent_randomness: Number(sessionState.agent_randomness || 0.3),
      agent_saturation_thrd: Number(sessionState.agent_saturation_thrd || 0.72),
      agent_max_steps: Number(sessionState.agent_max_steps || 4),
    };
  }

  function ensureRuntimeFeature(feature) {
    const enabled =
      typeof shouldUseClientRuntimeFeature === "function" &&
      shouldUseClientRuntimeFeature(feature);
    if (!enabled) runtimeError(feature, "feature_disabled");
    if (typeof callClientRuntimeWorker !== "function") runtimeError(feature, "worker_unavailable");
  }

  async function callWorkerRequired(command, payload, feature, timeoutMs = 2200) {
    ensureRuntimeFeature(feature);
    const commandToken = String(command || "").trim();
    if (!commandToken) runtimeError(feature, "missing_worker_command");
    let result = null;
    try {
      result = await callClientRuntimeWorker(commandToken, payload, timeoutMs);
    } catch (err) {
      const message = String(err && err.message ? err.message : err)
        .trim()
        .toLowerCase()
        .replaceAll(/[^a-z0-9:_-]+/g, "_")
        .replaceAll(/^_+|_+$/g, "");
      runtimeError(feature, message ? `worker_error_${message.slice(0, 96)}` : "worker_error");
    }
    if (result && typeof result === "object" && result.unsupported) {
      const reason = String(result.reason || "").trim().toLowerCase() || "unsupported";
      runtimeError(feature, `worker_${reason}`);
    }
    return result;
  }

  function abortActiveOptionsLoad() {
    if (!(optionsLoadController instanceof AbortController)) return;
    try {
      optionsLoadController.abort();
    } catch (_) {
      // Ignore abort errors.
    }
    optionsLoadController = null;
  }

  function applyLoadedOptionsForScope(scope, options, totals) {
    const optionList = Array.isArray(options) ? options : [];
    setOptionsForScope(scope, optionList);
    const pendingCount = optionList.filter((option) => isOptionPendingStatus(option && option.status)).length;
    totals.totalOptions += optionList.length;
    totals.completedOptions += optionList.length - pendingCount;
    if (pendingCount === 0) {
      state.rowLoadingScopes.delete(scope);
    } else {
      state.rowLoadingScopes.add(scope);
    }
    delete state.rowErrors[scope];
  }

  async function getWorkerCachedOptions(scope) {
    ensureRuntimeFeature("generate");
    const contextKey = recommendationContextKey(scope);
    const result = await callWorkerRequired(
      "get_options_payload",
      {
        session_id: state.sessionId,
        recommendation_scope: scope,
        context_key: contextKey,
      },
      "generate",
      1600
    );
    if (!result || typeof result !== "object" || !Array.isArray(result.options)) {
      runtimeError("generate", "worker_invalid_cached_options_payload");
    }
    return {
      options: result.options,
      contextKey,
    };
  }

  async function autoRecommendAndGenerateImpl() {
    if (!state.sessionId || !state.selectedMark) return;
    const flowId = ++flowSeq;
    state.activeRecommendationFlowId = flowId;
    state.cardsFirstPaintMetric = {
      flowId,
      startedAtMs: typeof performance !== "undefined" ? performance.now() : Date.now(),
      firstPaintMs: null,
      completed: false,
      activeScope: String(state.activeActionRowScope || "encoding_only"),
    };
    abortActiveOptionsLoad();
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    const scopes = unlockedActionRowScopes();
    const unlocked = scopes.length > 1;
    state.activeActionRowScope = normalizeActionRowScope(state.activeActionRowScope);
    if (!actionRowScopeSet.has(state.activeActionRowScope) || !isActionRowScopeUnlocked(state.activeActionRowScope)) {
      state.activeActionRowScope = "encoding_only";
    }
    state.rowErrors = {};
    state.rowLoadingScopes = new Set(scopes);
    if (!isActionRowScopeUnlocked("transform_scale_only")) {
      setOptionsForScope("transform_scale_only", []);
    }
    if (!isActionRowScopeUnlocked("style_only")) {
      setOptionsForScope("style_only", []);
    }
    state.optionsByScope = {};
    syncActiveScopeOptions();
    renderActionRowNavigator();
    renderCards();

    const runForScope = async (scope) => {
      const contextKey = recommendationContextKey(scope);
      const runtimeContext = buildRuntimeContextForScope(scope, contextKey);
      const recommendationModeToken = String(runtimeContext && runtimeContext.recommendation_mode ? runtimeContext.recommendation_mode : "")
        .trim()
        .toLowerCase();
      const recommendWorkerTimeoutMs = recommendationModeToken === "agent" ? 15000 : 2600;
      const recPayload = await callWorkerRequired(
        "recommend_next",
        {
          session_id: state.sessionId,
          recommendation_scope: scope,
          context_key: contextKey,
          runtime_context: runtimeContext,
        },
        "recommender",
        recommendWorkerTimeoutMs
      );
      const hasRecShape =
        recPayload &&
        typeof recPayload === "object" &&
        (Array.isArray(recPayload.premerge_top20) || Array.isArray(recPayload.merged_top5)) &&
        typeof recPayload.recommendation_scope !== "undefined";
      if (!hasRecShape) {
        runtimeError("recommender", "worker_invalid_result");
      }
      state.recommendedByScope[scope] = recPayload;

      const generatedPayload = await callWorkerRequired(
        "generate_options",
        {
          session_id: state.sessionId,
          recommendation_scope: scope,
          context_key: contextKey,
          runtime_context: runtimeContext,
          recommendation: recPayload,
        },
        "generate",
        4200
      );
      const hasGenerateShape =
        generatedPayload &&
        typeof generatedPayload === "object" &&
        Array.isArray(generatedPayload.option_ids) &&
        Array.isArray(generatedPayload.options);
      if (!hasGenerateShape) {
        runtimeError("generate", "worker_invalid_result");
      }
    };

    try {
      setStatus(
        unlocked
          ? "Computing Encoding / Transform / Style recommendations..."
          : "Computing Encoding recommendations..."
      );
      const failed = [];
      for (const scope of scopes) {
        try {
          await runForScope(scope);
        } catch (err) {
          const message = String(err && err.message ? err.message : err);
          state.rowErrors[scope] = message;
          state.rowLoadingScopes.delete(scope);
          failed.push(`${actionRowLabel(scope)}: ${message}`);
        }
      }
      renderActionRowNavigator();
      syncActiveScopeOptions();
      renderCards();
      if (failed.length === scopes.length) {
        setStatus(`Row precompute failed: ${failed.join(" | ")}`);
        return;
      }
      if (failed.length > 0) {
        setStatus(`Partial precompute failed: ${failed.join(" | ")}`);
      } else {
        setStatus(unlocked ? "Generating cards for all phases..." : "Generating encoding cards...");
      }
      const healthyScopes = scopes.filter((scope) => !state.rowErrors[scope]);
      await loadOptionsImpl(healthyScopes, { flowId, reason: "initial" });
      if (flowId !== state.activeRecommendationFlowId) return;
      const pendingScopes = healthyScopes.filter((scope) => state.rowLoadingScopes.has(scope));
      if (pendingScopes.length > 0) {
        startPollingOptionsImpl(pendingScopes, { flowId });
      } else if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
    } catch (err) {
      setStatus(`Auto-advance failed: ${String(err && err.message ? err.message : err)}`);
    }
  }

  async function loadOptionsImpl(scopes = actionRowScopes, opts = {}) {
    if (!state.sessionId) return;
    const flowId = Number(opts && Number.isFinite(Number(opts.flowId)) ? Number(opts.flowId) : state.activeRecommendationFlowId);
    const reason = String((opts && opts.reason) || "");
    if (Number.isFinite(flowId) && Number(flowId) !== Number(state.activeRecommendationFlowId)) {
      return;
    }
    const targetScopes = Array.from(
      new Set((Array.isArray(scopes) ? scopes : actionRowScopes).map((scope) => normalizeActionRowScope(scope)))
    );
    if (targetScopes.length === 0) return;
    if (optionsLoadController instanceof AbortController) {
      if (reason === "poll") {
        return;
      }
      abortActiveOptionsLoad();
    }
    optionsLoadController = new AbortController();
    const requestController = optionsLoadController;
    try {
      const totals = { totalOptions: 0, completedOptions: 0 };
      const workerCachedSettled = await Promise.allSettled(
        targetScopes.map((scope) => getWorkerCachedOptions(scope))
      );
      if (requestController !== optionsLoadController) return;
      if (Number.isFinite(flowId) && Number(flowId) !== Number(state.activeRecommendationFlowId)) {
        return;
      }
      workerCachedSettled.forEach((result, idx) => {
        const scope = targetScopes[idx];
        if (result.status === "fulfilled" && result.value && Array.isArray(result.value.options)) {
          applyLoadedOptionsForScope(scope, result.value.options, totals);
          return;
        }
        const message =
          result.status === "rejected"
            ? String(result.reason && result.reason.message ? result.reason.message : result.reason)
            : "worker_options_payload_missing";
        state.rowErrors[scope] = message;
        state.rowLoadingScopes.delete(scope);
      });

      syncActiveScopeOptions();
      renderCards();

      const activeScope = normalizeActionRowScope(state.activeActionRowScope);
      if (state.rowErrors[activeScope]) {
        setStatus(`${actionRowLabel(activeScope)} row error: ${state.rowErrors[activeScope]}`);
      } else {
        setStatus(`Rows loaded: ${totals.completedOptions}/${totals.totalOptions} ready`);
      }
      if (state.rowLoadingScopes.size === 0 && state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
    } catch (err) {
      if (err && typeof err === "object" && String(err.name || "") === "AbortError") return;
      if (String(err && err.message ? err.message : "").includes("AbortError")) return;
      setStatus(`Options loading failed: ${String(err && err.message ? err.message : err)}`);
    } finally {
      if (requestController === optionsLoadController) {
        optionsLoadController = null;
      }
    }
  }

  function startPollingOptionsImpl(scopes = actionRowScopes, opts = {}) {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
    }
    const flowId = Number(opts && Number.isFinite(Number(opts.flowId)) ? Number(opts.flowId) : state.activeRecommendationFlowId);
    const targetScopes = Array.from(
      new Set((Array.isArray(scopes) ? scopes : actionRowScopes).map((scope) => normalizeActionRowScope(scope)))
    );
    if (targetScopes.length === 0) return;
    void loadOptionsImpl(targetScopes, { flowId, reason: "poll_start" });
    state.pollTimer = setInterval(() => {
      if (Number.isFinite(flowId) && Number(flowId) !== Number(state.activeRecommendationFlowId)) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        return;
      }
      void loadOptionsImpl(targetScopes, { flowId, reason: "poll" });
    }, OPTIONS_POLL_INTERVAL_MS);
  }

  return {
    autoRecommendAndGenerateImpl,
    loadOptionsImpl,
    startPollingOptionsImpl,
  };
}

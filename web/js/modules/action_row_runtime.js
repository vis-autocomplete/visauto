export function createActionRowRuntimeHelpers({
  state,
  actionRowScopes,
  actionRowScopeSet,
  normalizeActionRowScope,
  actionRowForMember,
  encodeMemberPrefixes,
  optionIdValue,
  setStatus,
  actionRowLabel,
  renderActionRowNavigator,
  renderCards,
  api,
  resetRoundState,
  autoRecommendAndGenerate,
}) {
  function selectedMembersImpl() {
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (!session) return [];
    const membersRaw = session.selected_action_members;
    if (Array.isArray(membersRaw)) return membersRaw;
    if (membersRaw instanceof Set) return Array.from(membersRaw);
    return [];
  }

  function activeActionRowIndexImpl() {
    const normalized = normalizeActionRowScope(state.activeActionRowScope);
    return actionRowScopes.indexOf(normalized);
  }

  function actionRowScopeFromIndexImpl(index) {
    if (!Number.isFinite(Number(index))) return "encoding_only";
    const safe = Math.max(0, Math.min(actionRowScopes.length - 1, Number(index)));
    return actionRowScopes[safe];
  }

  function hasCommittedEncodingActionImpl() {
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (!session) return false;
    if (typeof session.has_committed_encoding_action === "boolean") {
      return Boolean(session.has_committed_encoding_action);
    }
    const membersRaw = session.selected_action_members;
    const members = Array.isArray(membersRaw) ? membersRaw : membersRaw instanceof Set ? Array.from(membersRaw) : [];
    return members.some((member) => encodeMemberPrefixes.some((prefix) => String(member || "").startsWith(prefix)));
  }

  function hasCommittedTransformActionImpl() {
    const members = selectedMembersImpl();
    return members.some((member) => actionRowForMember(member) === "refine");
  }

  function unlockedActionRowScopesImpl() {
    const unlocked = ["encoding_only"];
    if (hasCommittedEncodingActionImpl()) {
      unlocked.push("transform_scale_only");
      unlocked.push("style_only");
    }
    return unlocked.map((scope) => normalizeActionRowScope(scope));
  }

  function isActionRowScopeUnlockedImpl(scope) {
    const normalized = normalizeActionRowScope(scope);
    return unlockedActionRowScopesImpl().includes(normalized);
  }

  function canNavigateActionRowsImpl() {
    if (!state.selectedMark) return false;
    return unlockedActionRowScopesImpl().length > 1;
  }

  function shouldShowActionRowNavigatorImpl() {
    if (!state.selectedMark) return false;
    if (state.markPickerMode) return false;
    return true;
  }

  function getOptionsForScopeImpl(scope) {
    const normalized = normalizeActionRowScope(scope);
    const scoped = state.optionsByScope[normalized];
    return Array.isArray(scoped) ? scoped : [];
  }

  function optionSearchScopesImpl(preferredScope = null) {
    const ordered = [];
    const preferred = preferredScope ? normalizeActionRowScope(preferredScope) : "";
    if (preferred && actionRowScopeSet.has(preferred)) ordered.push(preferred);
    const active = normalizeActionRowScope(state.activeActionRowScope);
    if (!ordered.includes(active)) ordered.push(active);
    actionRowScopes.forEach((scope) => {
      if (!ordered.includes(scope)) ordered.push(scope);
    });
    return ordered;
  }

  function optionByIdFromScopeImpl(scope, optionId) {
    const token = String(optionId || "").trim();
    if (!token) return null;
    const scoped = getOptionsForScopeImpl(scope);
    return scoped.find((item) => String(item && item.option_id ? item.option_id : "") === token) || null;
  }

  function attachOptionScopeImpl(option, scope) {
    const normalized = normalizeActionRowScope(scope);
    if (!option || typeof option !== "object") return option;
    if (String(option._recommendation_scope || "") === normalized) return option;
    return { ...option, _recommendation_scope: normalized };
  }

  function resolveOptionScopeImpl(optionId, preferredScope = null) {
    const token = String(optionId || "").trim();
    if (!token) return normalizeActionRowScope(preferredScope || state.activeActionRowScope);
    const scopes = optionSearchScopesImpl(preferredScope);
    for (const scope of scopes) {
      if (optionByIdFromScopeImpl(scope, token)) return scope;
    }
    return normalizeActionRowScope(preferredScope || state.activeActionRowScope);
  }

  function findOptionByIdImpl(optionId, preferredScope = null) {
    const token = String(optionId || "").trim();
    if (!token) return null;
    const scope = resolveOptionScopeImpl(token, preferredScope);
    return optionByIdFromScopeImpl(scope, token);
  }

  function optionScopeForImpl(optionLike, preferredScope = null) {
    if (optionLike && typeof optionLike === "object") {
      const hinted = String(optionLike._recommendation_scope || optionLike.recommendation_scope || "").trim();
      if (hinted) {
        const normalizedHint = normalizeActionRowScope(hinted);
        if (actionRowScopeSet.has(normalizedHint)) return normalizedHint;
      }
    }
    const optionId = optionIdValue(optionLike);
    return resolveOptionScopeImpl(optionId, preferredScope);
  }

  function setOptionsForScopeImpl(scope, options) {
    const normalized = normalizeActionRowScope(scope);
    state.optionsByScope[normalized] = Array.isArray(options)
      ? options.map((option) => attachOptionScopeImpl(option, normalized))
      : [];
  }

  function upsertOptionForScopeImpl(scope, option) {
    const normalized = normalizeActionRowScope(scope);
    const current = getOptionsForScopeImpl(normalized);
    const scopedOption = attachOptionScopeImpl(option, normalized);
    const nextOptionId = String(option && option.option_id ? option.option_id : "");
    if (!nextOptionId) {
      setOptionsForScopeImpl(normalized, current);
      return;
    }
    const idx = current.findIndex((item) => String(item && item.option_id ? item.option_id : "") === nextOptionId);
    if (idx >= 0) {
      const next = current.slice();
      next[idx] = scopedOption;
      setOptionsForScopeImpl(normalized, next);
      return;
    }
    setOptionsForScopeImpl(normalized, current.concat([scopedOption]));
  }

  function syncActiveScopeOptionsImpl() {
    state.activeActionRowScope = normalizeActionRowScope(state.activeActionRowScope);
    if (!isActionRowScopeUnlockedImpl(state.activeActionRowScope)) {
      state.activeActionRowScope = "encoding_only";
    }
    state.options = getOptionsForScopeImpl(state.activeActionRowScope);
  }

  function switchRowByScopeImpl(scope, opts = {}) {
    const normalized = normalizeActionRowScope(scope);
    if (!isActionRowScopeUnlockedImpl(normalized)) return false;
    if (normalized === state.activeActionRowScope) return false;
    state.activeActionRowScope = normalized;
    syncActiveScopeOptionsImpl();
    renderActionRowNavigator();
    renderCards();
    const quiet = Boolean(opts && opts.quiet);
    if (!quiet) {
      setStatus(`${actionRowLabel(normalized)} row`);
    }
    return true;
  }

  function switchRowByDeltaImpl(delta) {
    const step = delta < 0 ? -1 : delta > 0 ? 1 : 0;
    if (!step) return false;
    const unlocked = unlockedActionRowScopesImpl();
    if (unlocked.length <= 1) return false;
    const currentScope = normalizeActionRowScope(state.activeActionRowScope);
    const currentIndex = unlocked.indexOf(currentScope);
    const safeCurrentIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = Math.max(0, Math.min(unlocked.length - 1, safeCurrentIndex + step));
    if (nextIndex === safeCurrentIndex) return false;
    return switchRowByScopeImpl(unlocked[nextIndex]);
  }

  async function recomputeAllActionRowsImpl() {
    if (!state.sessionId || !state.selectedMark) return;
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    resetRoundState();
    await autoRecommendAndGenerate();
  }

  function maybeRunDeferredRowRecomputeImpl() {
    if (!state.pendingRowRecompute) return;
    if (state.interactionLocked) return;
    if (!state.selectedMark) return;
    state.pendingRowRecompute = false;
    setStatus("Refreshing Encoding / Transform / Style rows...");
    void recomputeAllActionRowsImpl();
  }

  return {
    activeActionRowIndexImpl,
    actionRowScopeFromIndexImpl,
    hasCommittedEncodingActionImpl,
    hasCommittedTransformActionImpl,
    unlockedActionRowScopesImpl,
    isActionRowScopeUnlockedImpl,
    canNavigateActionRowsImpl,
    shouldShowActionRowNavigatorImpl,
    getOptionsForScopeImpl,
    resolveOptionScopeImpl,
    findOptionByIdImpl,
    optionScopeForImpl,
    setOptionsForScopeImpl,
    upsertOptionForScopeImpl,
    syncActiveScopeOptionsImpl,
    switchRowByScopeImpl,
    switchRowByDeltaImpl,
    maybeRunDeferredRowRecomputeImpl,
  };
}

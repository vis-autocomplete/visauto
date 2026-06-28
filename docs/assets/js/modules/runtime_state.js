export function createRuntimeStateHelpers({
  state,
  el,
  renderCurrentExportControls,
  resetHistoryScrubUi,
  renderAddMarkControl,
  maybeRunDeferredRowRecompute,
  clearOptionLayerSyncState,
  clearGhost,
  renderCodeCurrent,
  renderActionRowNavigator,
  groupedOptionTitle,
  actionLabel,
}) {
  function clearScheduledPendingResolvesImpl() {
    state.pendingResolveInFlight.clear();
    state.pendingResolveValues.clear();
    if (state.pendingChoiceOrderByInputKey instanceof Map) {
      state.pendingChoiceOrderByInputKey.clear();
    }
    if (state.agentPendingResolveOptionIds instanceof Set) {
      state.agentPendingResolveOptionIds.clear();
    }
    if (state.agentInteractionUntilByOptionId instanceof Map) {
      state.agentInteractionUntilByOptionId.clear();
    }
    state.agentInteractionOwnerOptionId = null;
    state.colorPickerApplyHoldOptionId = null;
    state.colorPickerApplyHoldReentered = false;
  }

  function setInteractionLockedImpl(locked) {
    state.interactionLocked = Boolean(locked);
    renderCurrentExportControls();
    if (state.interactionLocked) {
      state.activeColorPickerOptionId = null;
      state.colorPickerApplyHoldOptionId = null;
      state.colorPickerApplyHoldReentered = false;
      clearScheduledPendingResolvesImpl();
      resetHistoryScrubUi();
      state.hoveredOptionId = null;
      state.expandedOptionId = null;
      el.cardsContainer.classList.add("interaction-locked");
      el.cardsContainer.innerHTML = "";
      renderAddMarkControl();
    } else {
      el.cardsContainer.classList.remove("interaction-locked");
      renderAddMarkControl();
      maybeRunDeferredRowRecompute();
    }
  }

  function resetRoundStateImpl() {
    clearScheduledPendingResolvesImpl();
    state.recommendedByScope = {};
    state.options = [];
    state.optionsByScope = {};
    state.rowLoadingScopes.clear();
    state.rowErrors = {};
    state.activeActionRowScope = "encoding_only";
    clearOptionLayerSyncState();
    state.expandedOptionId = null;
    state.resolvingInputIds.clear();
    setInteractionLockedImpl(false);
    el.cardsContainer.innerHTML = "";
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    clearGhost();
    renderCodeCurrent();
    renderAddMarkControl();
    renderActionRowNavigator();
  }

  function optionTitleImpl(option) {
    if (option && option.kind === "group") {
      return groupedOptionTitle(option);
    }
    const unit = (option.members && option.members[0]) || option.option_id;
    return actionLabel(unit);
  }

  function delayImpl(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  return {
    clearScheduledPendingResolvesImpl,
    setInteractionLockedImpl,
    resetRoundStateImpl,
    optionTitleImpl,
    delayImpl,
  };
}

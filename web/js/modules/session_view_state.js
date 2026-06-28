export function createSessionViewStateHelpers({
  state,
  el,
  canOpenAddMarkPicker,
  renderHistoryStepControls,
  renderColumnSelectionControls,
  renderDatasetTable,
  renderCurrentViewTabs,
  renderRecommendationModeControls,
  renderTrackTabs,
  renderActionRowNavigator,
  buildUnmappedMarkSpec,
  titleCaseWord,
  sanitizePreviewSpecForRender = null,
}) {
  function setGhostPanelTitleForHistoryHoverImpl(isHistoryHovering) {
    if (!(el.ghostPanelTitle instanceof HTMLElement)) return;
    el.ghostPanelTitle.textContent = isHistoryHovering ? "Flashback" : "Preview";
  }

  function renderAddMarkControlImpl() {
    if (!(el.addMarkButton instanceof HTMLButtonElement)) return;
    const enabled = canOpenAddMarkPicker() && !state.interactionLocked;
    el.addMarkButton.disabled = !enabled;
    if (el.addMarkBox instanceof HTMLElement) {
      el.addMarkBox.classList.toggle("active", state.markPickerMode);
      el.addMarkBox.classList.toggle("disabled", !enabled);
    }
    if (el.addMarkHint instanceof HTMLElement) {
      el.addMarkHint.textContent = "";
    }
    renderHistoryStepControls();
  }

  function getDisplayedCurrentSpecImpl() {
    if (!state.state) return null;
    const hasCommittedHistory = Boolean(state.state.history && state.state.history.length > 0);
    if (!state.selectedMark && !hasCommittedHistory) return null;
    if (state.selectedMark && !hasCommittedHistory) return buildUnmappedMarkSpec(state.selectedMark);
    return state.state.current_spec || null;
  }

  function renderCurrentMarkHintImpl() {
    if (!(el.currentMarkHint instanceof HTMLElement)) return;
    const hasCommittedHistory = Boolean(state.state && state.state.history && state.state.history.length > 0);
    const hasCommittedOptionAction = (() => {
      const session = state && state.state && typeof state.state === "object" ? state.state : null;
      if (!session) return false;
      if (typeof session.has_committed_encoding_action === "boolean") {
        return Boolean(session.has_committed_encoding_action);
      }
      const history = Array.isArray(session.history) ? session.history : [];
      return history.some((entry) => (
        Array.isArray(entry && entry.committed_members) &&
        entry.committed_members.some((member) => Boolean(String(member || "").trim()))
      ));
    })();
    const showInitialSelectedMarkPlaceholder = Boolean(state.selectedMark) && !hasCommittedOptionAction;
    if (showInitialSelectedMarkPlaceholder) {
      el.currentMarkHint.textContent = "";
      return;
    }
    if (!state.selectedMark || hasCommittedHistory) {
      el.currentMarkHint.textContent = "";
      return;
    }
    const tail = String(state.selectedMark || "").split(".").pop() || "mark";
    const label = titleCaseWord(String(tail).replaceAll("_", " "));
    el.currentMarkHint.textContent = `Design your ${label.toLowerCase()} mark by mapping channels.`;
  }

  function syncClientSessionStateImpl(nextState) {
    let normalizedState = nextState || null;
    if (
      normalizedState &&
      typeof normalizedState === "object" &&
      typeof sanitizePreviewSpecForRender === "function"
    ) {
      const currentSpec =
        normalizedState.current_spec && typeof normalizedState.current_spec === "object"
          ? normalizedState.current_spec
          : null;
      if (currentSpec) {
        const normalizedCurrentSpec =
          sanitizePreviewSpecForRender(currentSpec, currentSpec) || currentSpec;
        normalizedState.current_spec = normalizedCurrentSpec;
      }
    }
    state.state = normalizedState;
    state.selectedMark = nextState && nextState.selected_mark ? String(nextState.selected_mark) : null;
    state.activeTrackId = nextState && nextState.active_track_id ? String(nextState.active_track_id) : null;
    const direction = nextState && nextState.juxtapose_direction ? String(nextState.juxtapose_direction) : "";
    if (direction === "hconcat" || direction === "vconcat") {
      state.markComposeDirection = direction;
    }
    renderCurrentMarkHintImpl();
    renderColumnSelectionControls();
    renderDatasetTable();
    renderCurrentViewTabs();
    renderAddMarkControlImpl();
    renderRecommendationModeControls();
    renderTrackTabs();
    renderActionRowNavigator();
  }

  return {
    setGhostPanelTitleForHistoryHoverImpl,
    renderAddMarkControlImpl,
    getDisplayedCurrentSpecImpl,
    renderCurrentMarkHintImpl,
    syncClientSessionStateImpl,
  };
}

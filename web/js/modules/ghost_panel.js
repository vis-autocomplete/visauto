export function createGhostPanelHelpers({
  state,
  el,
  resetHistoryScrubUi,
  collapseAllPostMarkCards,
  renderCurrentMarkHint,
  renderCodeCurrent,
}) {
  function clearGhostImpl() {
    state.previewRequestSeq += 1;
    resetHistoryScrubUi();
    state.hoveredOptionId = null;
    if (state.previewThumbnailSpecByOptionId instanceof Map) {
      state.previewThumbnailSpecByOptionId.clear();
    }
    const modeToken = String(
      state && state.state && state.state.recommendation_mode
        ? state.state.recommendation_mode
        : ""
    )
      .trim()
      .toLowerCase();
    const hasVisibleAgentCards =
      el.cardsContainer instanceof HTMLElement &&
      Boolean(el.cardsContainer.querySelector(".option-card.post-mark-card.agent-mode-card"));
    if (modeToken !== "agent" && !hasVisibleAgentCards) {
      collapseAllPostMarkCards();
    }
    if (el.ghostView instanceof HTMLElement) {
      el.ghostView.removeAttribute("data-preview-option-id");
      el.ghostView.removeAttribute("data-render-spec-hash");
    }
    el.ghostView.innerHTML = "";
    renderCurrentMarkHint();
    renderCodeCurrent();
  }

  return {
    clearGhostImpl,
  };
}

export function createRecommendationModeHelpers({
  state,
  el,
  api,
  setStatus,
  syncClientSessionState,
  resetRoundState,
  autoRecommendAndGenerate,
}) {
  let modeSwitchInFlight = false;
  let refreshInFlight = false;

  function normalizedMode(rawMode) {
    return String(rawMode || "").trim().toLowerCase() === "agent" ? "agent" : "one_step";
  }

  function canToggleModeControls() {
    if (!state.sessionId) return false;
    if (!state.selectedMark) return false;
    if (state.markPickerMode) return false;
    const session = state.state && typeof state.state === "object" ? state.state : null;
    return Boolean(session && session.column_selection_applied);
  }

  function renderRecommendationModeControlsImpl() {
    if (!(el.recommendationModeControls instanceof HTMLElement)) return;
    const session = state.state && typeof state.state === "object" ? state.state : null;
    const mode = normalizedMode(session && session.recommendation_mode);
    const agentActive = mode === "agent";
    const disabled = modeSwitchInFlight || refreshInFlight || !canToggleModeControls();
    const refreshDisabled = disabled || !agentActive;

    el.recommendationModeControls.classList.remove("is-hidden");
    el.recommendationModeControls.innerHTML = [
      `<button type='button' class='recommendation-mode-btn recommendation-mode-activate ${agentActive ? "active" : ""}' data-recommendation-action='toggle-agent' ${disabled ? "disabled" : ""}>${agentActive ? "Deactivate Agent Mode" : "Activate Agent Mode"}</button>`,
      `<button type='button' class='recommendation-mode-btn recommendation-mode-refresh' data-recommendation-action='refresh-agent' aria-label='Refresh agent recommendations' title='Refresh agent recommendations' ${refreshDisabled ? "disabled" : ""}>↻</button>`,
    ].join("");
  }

  async function setRecommendationModeImpl(mode) {
    if (!state.sessionId) return;
    if (modeSwitchInFlight) return;
    const nextMode = normalizedMode(mode);
    const session = state.state && typeof state.state === "object" ? state.state : null;
    const currentMode = normalizedMode(session && session.recommendation_mode);
    if (currentMode === nextMode) return;
    const preservedScope = String(state.activeActionRowScope || "").trim();
    modeSwitchInFlight = true;
    renderRecommendationModeControlsImpl();
    try {
      const payload = await api(`/api/session/${state.sessionId}/recommendation-mode`, {
        method: "POST",
        body: JSON.stringify({ mode: nextMode }),
      });
      syncClientSessionState(payload.state);
      resetRoundState();
      if (preservedScope) {
        state.activeActionRowScope = preservedScope;
      }
      await autoRecommendAndGenerate();
      setStatus(nextMode === "agent" ? "Agent mode enabled." : "One-step mode restored.");
    } catch (err) {
      const message = String(err && err.message ? err.message : err);
      setStatus(`Failed to switch recommendation mode: ${message}`);
    } finally {
      modeSwitchInFlight = false;
      renderRecommendationModeControlsImpl();
    }
  }

  async function refreshAgentRecommendationsImpl() {
    if (!state.sessionId) return;
    if (modeSwitchInFlight || refreshInFlight) return;
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (normalizedMode(session && session.recommendation_mode) !== "agent") return;
    if (!canToggleModeControls()) return;

    refreshInFlight = true;
    renderRecommendationModeControlsImpl();
    try {
      setStatus("Refreshing agent recommendations...");
      await autoRecommendAndGenerate();
      setStatus("Agent recommendations refreshed.");
    } catch (err) {
      const message = String(err && err.message ? err.message : err);
      setStatus(`Failed to refresh agent recommendations: ${message}`);
    } finally {
      refreshInFlight = false;
      renderRecommendationModeControlsImpl();
    }
  }

  function bindRecommendationModeControlsImpl() {
    if (!(el.recommendationModeControls instanceof HTMLElement)) return;
    el.recommendationModeControls.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLElement)) return;
      const button = target.closest("[data-recommendation-action]");
      if (!(button instanceof HTMLButtonElement)) return;
      ev.preventDefault();
      const action = String(button.dataset.recommendationAction || "").trim().toLowerCase();
      if (action === "toggle-agent") {
        if (modeSwitchInFlight || refreshInFlight) return;
        if (!canToggleModeControls()) return;
        const session = state.state && typeof state.state === "object" ? state.state : null;
        const currentMode = normalizedMode(session && session.recommendation_mode);
        void setRecommendationModeImpl(currentMode === "agent" ? "one_step" : "agent");
        return;
      }
      if (action === "refresh-agent") {
        void refreshAgentRecommendationsImpl();
      }
    });
  }

  return {
    renderRecommendationModeControlsImpl,
    bindRecommendationModeControlsImpl,
    setRecommendationModeImpl,
  };
}

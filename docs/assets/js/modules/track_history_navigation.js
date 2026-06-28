export function createTrackHistoryNavigationHelpers({
  state,
  el,
  clearOptionLayerSyncState,
  renderActionRowNavigator,
  renderCards,
  resetHistoryScrubUi,
  setInteractionLocked,
  api,
  syncClientSessionState,
  renderSpec,
  renderCodeCurrent,
  renderHistory,
  clearGhost,
  setStatus,
  autoRecommendAndGenerate,
  titleCaseWord,
  clearRoundOptionState,
}) {
  function sortedHistoryIndices() {
    const entries = Array.isArray(state.state && state.state.history) ? state.state.history : [];
    return entries
      .map((entry) => Number(entry && entry.history_index))
      .filter((index) => Number.isFinite(index))
      .sort((a, b) => a - b);
  }

  function historyStepTargetImpl(direction) {
    const step = direction < 0 ? -1 : direction > 0 ? 1 : 0;
    if (!step) return null;
    const indices = sortedHistoryIndices();
    if (indices.length === 0) return null;

    const cursor = Number(state.state && state.state.history_cursor);
    const pos = indices.indexOf(cursor);
    if (pos >= 0) {
      const nextPos = pos + step;
      if (nextPos < 0 || nextPos >= indices.length) return null;
      return indices[nextPos];
    }

    if (!Number.isFinite(cursor)) return step < 0 ? indices[indices.length - 1] : indices[0];
    if (cursor < indices[0]) return step > 0 ? indices[0] : null;
    if (cursor > indices[indices.length - 1]) return step < 0 ? indices[indices.length - 1] : null;

    if (step < 0) {
      const previous = indices.filter((idx) => idx < cursor);
      return previous.length ? previous[previous.length - 1] : null;
    }
    const next = indices.find((idx) => idx > cursor);
    return Number.isFinite(next) ? next : null;
  }

  function renderHistoryStepControlsImpl() {
    const undoBtn = el.undoStepButton;
    const redoBtn = el.redoStepButton;
    if (!(undoBtn instanceof HTMLButtonElement) || !(redoBtn instanceof HTMLButtonElement)) return;
    const undoTarget = historyStepTargetImpl(-1);
    const redoTarget = historyStepTargetImpl(1);
    const baseDisabled = state.interactionLocked || !state.sessionId;
    undoBtn.disabled = baseDisabled || !Number.isFinite(undoTarget);
    redoBtn.disabled = baseDisabled || !Number.isFinite(redoTarget);
  }

  function resetRoundStateForHistoryJump() {
    state.markPickerMode = false;
    state.markOptions = [];
    state.options = [];
    state.optionsByScope = {};
    state.recommendedByScope = {};
    state.rowLoadingScopes.clear();
    state.rowErrors = {};
    state.activeActionRowScope = "encoding_only";
    clearOptionLayerSyncState();
    state.expandedOptionId = null;
    renderActionRowNavigator();
    renderCards();
  }

  async function jumpToHistoryIndexImpl(historyIndex) {
    if (state.interactionLocked) return false;
    if (!state.sessionId) return false;
    const target = Number(historyIndex);
    if (!Number.isFinite(target)) return false;
    const current = Number(state.state && state.state.history_cursor);
    if (Number.isFinite(current) && current === target) return false;

    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    resetHistoryScrubUi();
    setInteractionLocked(true);
    resetRoundStateForHistoryJump();
    try {
      const payload = await api(`/api/session/${state.sessionId}/history/jump`, {
        method: "POST",
        body: JSON.stringify({ history_index: target }),
      });
      syncClientSessionState(payload.state);
      await renderSpec(el.currentView, state.state.current_spec, 1.0);
      renderCodeCurrent();
      renderHistory();
      clearGhost();
      setStatus(`Jumped to history #${target}. Recomputing options...`);
    } catch (err) {
      setStatus(`History jump failed: ${err.message}`);
      return false;
    } finally {
      setInteractionLocked(false);
    }
    await autoRecommendAndGenerate();
    return true;
  }

  async function jumpHistoryByStepImpl(direction) {
    const target = historyStepTargetImpl(direction);
    if (!Number.isFinite(target)) {
      const label = direction < 0 ? "earlier" : "later";
      setStatus(`No ${label} history step.`);
      return;
    }
    await jumpToHistoryIndexImpl(target);
  }

  function trackIdNumberImpl(trackId) {
    const token = String(trackId || "");
    const matched = token.match(/(\d+)$/);
    return matched ? Number(matched[1]) : Number.POSITIVE_INFINITY;
  }

  function orderedTrackIdsFromStateImpl(sessionState) {
    const session = sessionState && typeof sessionState === "object" ? sessionState : null;
    if (!session) return [];
    const markTracks = session.mark_tracks && typeof session.mark_tracks === "object" ? session.mark_tracks : {};
    const markPanels = Array.isArray(session.mark_panels) ? session.mark_panels : [];
    const ordered = [];
    const seen = new Set();

    markPanels.forEach((panel) => {
      const trackIds = Array.isArray(panel && panel.track_ids) ? panel.track_ids : [];
      trackIds.forEach((rawTrackId) => {
        const trackId = String(rawTrackId || "").trim();
        if (!trackId || seen.has(trackId)) return;
        if (!markTracks[trackId]) return;
        seen.add(trackId);
        ordered.push(trackId);
      });
    });

    Object.keys(markTracks)
      .sort((a, b) => {
        const da = trackIdNumberImpl(a);
        const db = trackIdNumberImpl(b);
        if (da !== db) return da - db;
        return String(a).localeCompare(String(b));
      })
      .forEach((trackId) => {
        if (seen.has(trackId)) return;
        seen.add(trackId);
        ordered.push(trackId);
      });

    return ordered;
  }

  function trackTabLabelImpl(trackId, trackState, displayIndex) {
    const autoGenerated = Boolean(trackState && trackState.auto_generated);
    const generatedRole = String((trackState && trackState.generated_role) || "").trim().toLowerCase();
    if (autoGenerated && generatedRole === "regression_line") {
      return "Regression line";
    }
    if (autoGenerated && generatedRole === "regression_ci_band") {
      return "Regression CI band";
    }
    const markId = String((trackState && trackState.selected_mark) || "").trim();
    const tail = markId.startsWith("mark.add.") ? markId.split(".").pop() || "mark" : markId || "mark";
    const markName = titleCaseWord(String(tail).replaceAll("_", " "));
    const explicitIndex = Number(displayIndex);
    const hasExplicitIndex = Number.isFinite(explicitIndex) && explicitIndex >= 0;
    const indexLabel = hasExplicitIndex ? explicitIndex + 1 : trackIdNumberImpl(trackId);
    return `Mark ${indexLabel}: ${markName}`;
  }

  async function switchActiveTrackImpl(trackId) {
    const targetTrackId = String(trackId || "").trim();
    if (!state.sessionId || !targetTrackId) return;
    if (state.interactionLocked) return;
    if (targetTrackId === String(state.activeTrackId || "").trim()) return;

    setInteractionLocked(true);
    try {
      if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
      state.markPickerMode = false;
      state.markOptions = [];
      clearRoundOptionState();
      renderCards();

      const payload = await api(`/api/session/${state.sessionId}/active-track`, {
        method: "POST",
        body: JSON.stringify({ track_id: targetTrackId }),
      });
      syncClientSessionState(payload.state);
      await renderSpec(el.currentView, state.state.current_spec, 1.0);
      renderCodeCurrent();
      renderHistory();
      clearGhost();
      setStatus(`Switched to ${trackTabLabelImpl(targetTrackId, ((state.state && state.state.mark_tracks) || {})[targetTrackId])}.`);
    } catch (err) {
      setStatus(`Track switch failed: ${err.message}`);
      return;
    } finally {
      setInteractionLocked(false);
    }
    await autoRecommendAndGenerate();
  }

  function renderTrackTabsImpl() {
    if (!(el.trackTabs instanceof HTMLElement)) return;
    const session = state.state;
    const markTracks = session && session.mark_tracks && typeof session.mark_tracks === "object" ? session.mark_tracks : {};
    const orderedTrackIds = orderedTrackIdsFromStateImpl(session);
    el.trackTabs.innerHTML = "";

    if (!session || !state.selectedMark || orderedTrackIds.length <= 1) {
      el.trackTabs.classList.remove("is-visible");
      return;
    }

    orderedTrackIds.forEach((trackId, idx) => {
      const trackState = markTracks[trackId];
      if (!trackState || typeof trackState !== "object") return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "track-tab";
      btn.role = "tab";
      btn.setAttribute("aria-selected", String(trackId === String(state.activeTrackId || "").trim()));
      if (trackId === String(state.activeTrackId || "").trim()) btn.classList.add("active");
      btn.dataset.trackId = trackId;
      btn.textContent = trackTabLabelImpl(trackId, trackState, idx);
      btn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await switchActiveTrackImpl(trackId);
      });
      el.trackTabs.appendChild(btn);
    });

    el.trackTabs.classList.add("is-visible");
  }

  return {
    renderHistoryStepControlsImpl,
    jumpToHistoryIndexImpl,
    jumpHistoryByStepImpl,
    renderTrackTabsImpl,
  };
}

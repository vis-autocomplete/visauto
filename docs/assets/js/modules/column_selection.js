export function createColumnSelectionHelpers({
  state,
  el,
  api,
  setStatus,
  syncClientSessionState,
  renderDatasetTable,
  renderCurrentViewTabs,
  renderAddMarkControl,
  renderRecommendationModeControls,
  renderActionRowNavigator,
  renderCards,
  clearRoundOptionState,
  loadMarkChoices,
}) {
  let applyInFlight = false;

  function currentSession() {
    return state.state && typeof state.state === "object" ? state.state : null;
  }

  function normalizeColumnName(value) {
    return String(value || "").trim();
  }

  function availableColumns(session) {
    if (!session || !Array.isArray(session.available_columns)) return [];
    return session.available_columns
      .filter((item) => item && typeof item === "object")
      .map((item) => normalizeColumnName(item.name))
      .filter((item) => item.length > 0);
  }

  function selectedColumnsFromSession(session) {
    if (!session || !Array.isArray(session.selected_columns)) return new Set();
    return new Set(
      session.selected_columns
        .map((item) => normalizeColumnName(item))
        .filter((item) => item.length > 0)
    );
  }

  function setsEqual(left, right) {
    if (!(left instanceof Set) || !(right instanceof Set)) return false;
    if (left.size !== right.size) return false;
    for (const value of left) {
      if (!right.has(value)) return false;
    }
    return true;
  }

  function stagedDraftSet(session) {
    const available = new Set(availableColumns(session));
    const fallback = selectedColumnsFromSession(session);
    if (!Array.isArray(state.columnSelectionDraft)) {
      return fallback;
    }
    const draft = new Set(
      state.columnSelectionDraft
        .map((item) => normalizeColumnName(item))
        .filter((item) => item.length > 0 && available.has(item))
    );
    if (draft.size === 0 && fallback.size > 0) {
      return fallback;
    }
    return draft;
  }

  function persistDraft(nextSet) {
    state.columnSelectionDraft = Array.from(nextSet);
  }

  function selectionLocked() {
    return Boolean(state.selectedMark);
  }

  function syncDraftFromSession() {
    const session = currentSession();
    if (!session) {
      state.columnSelectionDraft = [];
      state.columnSelectionDirty = false;
      return;
    }
    const applied = selectedColumnsFromSession(session);
    const draft = selectionLocked() ? applied : stagedDraftSet(session);
    persistDraft(draft);
    state.columnSelectionDirty = !setsEqual(draft, applied);
  }

  function renderColumnSelectionControlsImpl() {
    if (!(el.datasetColumnSelection instanceof HTMLElement)) return;
    const session = currentSession();
    if (!session) {
      el.datasetColumnSelection.innerHTML = "";
      return;
    }
    syncDraftFromSession();
    const draftCount = Array.isArray(state.columnSelectionDraft) ? state.columnSelectionDraft.length : 0;
    const canApply =
      !selectionLocked() &&
      !state.interactionLocked &&
      !applyInFlight &&
      draftCount > 0 &&
      Boolean(state.columnSelectionDirty);
    const summary = state.columnSelectionDirty
      ? `${draftCount} selected (pending apply)`
      : `${draftCount} selected`;
    el.datasetColumnSelection.innerHTML = [
      "<div class=\"dataset-selection-actions\">",
      `<button type="button" class="dataset-apply-btn" data-role="apply-columns" ${canApply ? "" : "disabled"}>Apply</button>`,
      `<span class="dataset-selection-summary">${summary}</span>`,
      "</div>",
    ].join("");
    el.datasetColumnSelection.classList.toggle("is-locked", selectionLocked());
  }

  async function applySelectedColumnsImpl(selectedColumnsArg = null) {
    if (!state.sessionId) return;
    if (applyInFlight) return;
    if (selectionLocked()) {
      setStatus("Column selection is locked after mark selection.");
      return;
    }
    const session = currentSession();
    const staged = Array.isArray(selectedColumnsArg)
      ? new Set(
          selectedColumnsArg
            .map((item) => normalizeColumnName(item))
            .filter((name) => name.length > 0)
        )
      : stagedDraftSet(session);
    const selectedColumns = Array.from(staged);
    if (selectedColumns.length === 0) {
      setStatus("Select at least one column to continue.");
      return;
    }
    applyInFlight = true;
    renderColumnSelectionControlsImpl();
    try {
      const payload = await api(`/api/session/${state.sessionId}/select-columns`, {
        method: "POST",
        body: JSON.stringify({ selected_columns: selectedColumns }),
      });
      syncClientSessionState(payload.state);
      clearRoundOptionState();
      syncDraftFromSession();
      renderColumnSelectionControlsImpl();
      renderDatasetTable();
      renderCurrentViewTabs();
      renderAddMarkControl();
      renderRecommendationModeControls();
      renderActionRowNavigator();
      renderCards();
      setStatus(`Columns applied: ${selectedColumns.length}. Loading mark options...`);
      if (typeof loadMarkChoices === "function") {
        await loadMarkChoices("initial");
      }
    } catch (err) {
      const message = String(err && err.message ? err.message : err);
      if (message.includes("column_selection_locked_after_mark_selection")) {
        setStatus("Column selection is locked after mark selection.");
      } else if (message.includes("unknown_selected_columns")) {
        setStatus("Some selected columns are not available in this dataset.");
      } else {
        setStatus(`Failed to apply columns: ${message}`);
      }
    } finally {
      applyInFlight = false;
      renderColumnSelectionControlsImpl();
    }
  }

  function toggleColumnByName(columnName) {
    const session = currentSession();
    if (!session || !state.sessionId) return;
    if (selectionLocked()) {
      setStatus("Column selection is locked after mark selection.");
      return;
    }
    if (state.interactionLocked || applyInFlight) return;
    const available = new Set(availableColumns(session));
    if (!available.has(columnName)) return;

    const next = stagedDraftSet(session);
    if (next.has(columnName)) {
      next.delete(columnName);
    } else {
      next.add(columnName);
    }
    if (next.size === 0) {
      setStatus("At least one column must remain selected.");
      return;
    }
    persistDraft(next);
    state.columnSelectionDirty = !setsEqual(next, selectedColumnsFromSession(session));
    renderColumnSelectionControlsImpl();
    renderDatasetTable();
    if (state.columnSelectionDirty) {
      setStatus(`Column selection updated: ${next.size}. Click Apply to refresh mark recommendations.`);
    } else {
      setStatus(`Column selection matches applied columns: ${next.size}.`);
    }
  }

  function selectAllColumnsDraft() {
    const session = currentSession();
    if (!session || !state.sessionId) return;
    if (selectionLocked()) {
      setStatus("Column selection is locked after mark selection.");
      return;
    }
    if (state.interactionLocked || applyInFlight) return;

    const available = availableColumns(session);
    if (!available.length) return;
    const next = new Set(available);
    const appliedSet = selectedColumnsFromSession(session);
    persistDraft(next);
    state.columnSelectionDirty = !setsEqual(next, appliedSet);
    renderColumnSelectionControlsImpl();
    renderDatasetTable();
    if (state.columnSelectionDirty) {
      setStatus(`Column selection updated: ${next.size}. Click Apply to refresh mark recommendations.`);
    } else {
      setStatus(`All columns are already selected: ${next.size}.`);
    }
  }

  function bindColumnSelectionControlsImpl() {
    if (el.datasetColumnSelection instanceof HTMLElement) {
      el.datasetColumnSelection.addEventListener("click", (ev) => {
        const target = ev.target;
        if (!(target instanceof HTMLElement)) return;
        const applyButton = target.closest("[data-role='apply-columns']");
        if (!(applyButton instanceof HTMLElement)) return;
        ev.preventDefault();
        ev.stopPropagation();
        void applySelectedColumnsImpl();
      });
    }
    if (!(el.datasetTableHost instanceof HTMLElement)) return;
    el.datasetTableHost.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLElement)) return;
      const selectAllButton = target.closest("[data-role='select-all-columns']");
      if (selectAllButton instanceof HTMLElement) {
        ev.preventDefault();
        ev.stopPropagation();
        selectAllColumnsDraft();
        return;
      }
      const header = target.closest("th[data-column-name]");
      if (!(header instanceof HTMLElement)) return;
      const columnName = normalizeColumnName(header.getAttribute("data-column-name"));
      if (!columnName) return;
      ev.preventDefault();
      ev.stopPropagation();
      toggleColumnByName(columnName);
    });
  }

  return {
    renderColumnSelectionControlsImpl,
    bindColumnSelectionControlsImpl,
    applySelectedColumnsImpl,
  };
}

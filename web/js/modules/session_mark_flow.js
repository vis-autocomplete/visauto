export function createSessionMarkFlowHelpers({
  state,
  el,
  setStatus,
  api,
  syncClientSessionState,
  resetRoundState,
  renderCurrentExportControls,
  renderCurrentMarkHint,
  renderCodeCurrent,
  renderHistory,
  clearScheduledPendingResolves,
  clearOptionLayerSyncState,
  renderActionRowNavigator,
  setInteractionLocked,
  buildUnmappedMarkSpec,
  buildAddMarkPreviewSpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  animatePreviewCommitTransition,
  autoRecommendAndGenerate,
  clearGhost,
  isInitialSelectedMarkStage,
  renderSelectedMarkPlaceholder,
  scoreDescThenIdAsc,
  markCardLimit,
  renderAddMarkControl,
  renderCards,
  canOpenAddMarkPicker,
  switchCurrentViewTab,
  previewOpacity,
  bootstrapClientRuntime,
}) {
  let sessionStartRequestSeq = 0;
  let sessionStartInFlight = false;

  function columnSelectionApplied() {
    const session = state.state && typeof state.state === "object" ? state.state : null;
    return Boolean(session && session.column_selection_applied);
  }

  function focusDatasetSelection() {
    switchCurrentViewTab("dataset");
  }

  function setDatasetSourceName(name) {
    if (!(el.datasetSourceName instanceof HTMLElement)) return;
    const label = typeof name === "string" ? name.trim() : "";
    el.datasetSourceName.textContent = label ? `Dataset: ${label}` : "";
    if (label) {
      el.datasetSourceName.title = label;
    } else {
      el.datasetSourceName.removeAttribute("title");
    }
  }

  function finalizeSessionStart(payload, sourceName) {
    state.sessionId = payload.session_id;
    state.columnSelectionDraft = [];
    state.columnSelectionDirty = false;
    syncClientSessionState(payload.state);
    state.markOptions = [];
    state.markPickerMode = false;
    state.markPickerPhase = "initial";
    resetRoundState();
    el.currentView.innerHTML = "";
    renderCurrentExportControls();
    renderCurrentMarkHint();
    renderCodeCurrent();
    renderHistory();
    focusDatasetSelection();
    setDatasetSourceName(sourceName);
    setStatus(`Session ready: ${state.sessionId}. Select columns of interest to enable mark selection.`);
  }

  async function refreshSessionImpl() {
    if (!state.sessionId) return;
    const sessionId = state.sessionId;
    const payload = await api(`/api/session/${sessionId}`);
    if (!state.sessionId || state.sessionId !== sessionId) return;
    syncClientSessionState(payload.state);
    if (!columnSelectionApplied()) {
      focusDatasetSelection();
    }
    const currentPanel = el.currentView.closest(".view-panel");
    if (currentPanel) currentPanel.classList.remove("current-panel-fade");
    const displayed = getDisplayedCurrentSpec();
    if (isInitialSelectedMarkStage(state)) {
      renderSelectedMarkPlaceholder(el.currentView, state.selectedMark, { context: "current" });
      renderCurrentExportControls();
    } else if (!displayed) {
      el.currentView.innerHTML = "";
      renderCurrentExportControls();
    } else {
      await renderSpec(el.currentView, displayed, 1.0);
    }
    renderCurrentMarkHint();
    renderCodeCurrent();
    renderHistory();
  }

  async function startSessionDevImpl() {
    if (sessionStartInFlight) {
      setStatus("Session startup already in progress...");
      return;
    }
    sessionStartInFlight = true;
    const requestSeq = ++sessionStartRequestSeq;
    try {
      focusDatasetSelection();
      setStatus("Creating dev session...");
      const payload = await api("/api/session", {
        method: "POST",
        body: JSON.stringify({ dev_mode: true }),
      });
      if (requestSeq !== sessionStartRequestSeq) return;
      if (typeof bootstrapClientRuntime === "function") {
        await bootstrapClientRuntime();
      }
      finalizeSessionStart(payload, "cars.json");
    } catch (err) {
      if (requestSeq !== sessionStartRequestSeq) return;
      setStatus(`Failed: ${err.message}`);
    } finally {
      if (requestSeq === sessionStartRequestSeq) {
        sessionStartInFlight = false;
      }
    }
  }

  async function startSessionExampleImpl(exampleDatasetName) {
    if (sessionStartInFlight) {
      setStatus("Session startup already in progress...");
      return;
    }
    const datasetName = String(exampleDatasetName || "").trim();
    if (!datasetName) {
      setStatus("Select an example dataset first.");
      return;
    }
    sessionStartInFlight = true;
    const requestSeq = ++sessionStartRequestSeq;
    try {
      focusDatasetSelection();
      setStatus(`Loading example dataset: ${datasetName}...`);
      const payload = await api("/api/session", {
        method: "POST",
        body: JSON.stringify({ example_dataset: datasetName }),
      });
      if (requestSeq !== sessionStartRequestSeq) return;
      if (typeof bootstrapClientRuntime === "function") {
        await bootstrapClientRuntime();
      }
      finalizeSessionStart(payload, datasetName);
    } catch (err) {
      if (requestSeq !== sessionStartRequestSeq) return;
      setStatus(`Failed: ${err.message}`);
    } finally {
      if (requestSeq === sessionStartRequestSeq) {
        sessionStartInFlight = false;
      }
    }
  }

  async function startSessionUploadImpl(fileOverride = null) {
    if (sessionStartInFlight) {
      setStatus("Session startup already in progress...");
      return;
    }
    sessionStartInFlight = true;
    const requestSeq = ++sessionStartRequestSeq;
    const file = fileOverride instanceof File ? fileOverride : el.datasetFile.files && el.datasetFile.files[0];
    if (!file) {
      if (requestSeq === sessionStartRequestSeq) {
        sessionStartInFlight = false;
      }
      setStatus("Choose a CSV/JSON file first.");
      return;
    }
    try {
      focusDatasetSelection();
      setStatus("Loading dataset locally...");
      const fileText = await file.text();
      const payload = await api("/api/session", {
        method: "POST",
        body: {
          local_dataset_text: fileText,
          local_dataset_name: String(file.name || "").trim() || "dataset.csv",
        },
      });
      if (requestSeq !== sessionStartRequestSeq) return;
      if (typeof bootstrapClientRuntime === "function") {
        await bootstrapClientRuntime();
      }
      finalizeSessionStart(payload, file.name);
    } catch (err) {
      if (requestSeq !== sessionStartRequestSeq) return;
      setStatus(`Failed: ${err.message}`);
    } finally {
      if (requestSeq === sessionStartRequestSeq) {
        sessionStartInFlight = false;
      }
    }
  }

  function clearRoundOptionStateImpl() {
    clearScheduledPendingResolves();
    state.recommendedByScope = {};
    state.options = [];
    state.optionsByScope = {};
    state.rowLoadingScopes.clear();
    state.rowErrors = {};
    state.activeActionRowScope = "encoding_only";
    clearOptionLayerSyncState();
    state.activeColorPickerOptionId = null;
    state.colorPickerApplyHoldOptionId = null;
    state.colorPickerApplyHoldReentered = false;
    state.expandedOptionId = null;
    state.resolvingInputIds.clear();
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    renderActionRowNavigator();
  }

  async function selectInitialMarkImpl(markId) {
    if (state.interactionLocked) return;
    if (!columnSelectionApplied()) {
      focusDatasetSelection();
      setStatus("Select columns of interest before choosing a mark.");
      return;
    }
    setInteractionLocked(true);
    const markGhostSpec = buildUnmappedMarkSpec(markId);
    try {
      if (!el.ghostView.firstElementChild) {
        await renderSpec(el.ghostView, markGhostSpec, previewOpacity);
        renderCodeDiff(getDisplayedCurrentSpec(), markGhostSpec);
      }

      await api(`/api/session/${state.sessionId}/select-mark`, {
        method: "POST",
        body: JSON.stringify({ selected_mark: markId }),
      });
      // Keep the current-view host visible so commit-like transition can run.
      switchCurrentViewTab("visualization");
      await animatePreviewCommitTransition();

      state.markPickerMode = false;
      state.markPickerPhase = "initial";
      state.markOptions = [];
      clearRoundOptionStateImpl();
      await refreshSessionImpl();
      switchCurrentViewTab("visualization");
      clearGhost();
      await autoRecommendAndGenerate();
    } finally {
      setInteractionLocked(false);
      renderCards();
    }
  }

  async function addMarkTrackImpl(markId, composeMode, directionOverride = null) {
    if (state.interactionLocked) return;
    setInteractionLocked(true);
    try {
      const direction =
        directionOverride === "vconcat" || directionOverride === "hconcat"
          ? directionOverride
          : state.markComposeDirection;
      if (!el.ghostView.firstElementChild) {
        const addMarkPreview = buildAddMarkPreviewSpec(markId, composeMode, direction);
        if (addMarkPreview && typeof addMarkPreview === "object") {
          await renderSpec(el.ghostView, addMarkPreview, previewOpacity);
          renderCodeDiff(getDisplayedCurrentSpec(), addMarkPreview);
        }
      }
      await api(`/api/session/${state.sessionId}/add-mark`, {
        method: "POST",
        body: JSON.stringify({
          selected_mark: markId,
          compose_mode: composeMode,
          juxtapose_direction: direction,
        }),
      });
      // Mirror option-commit transition for add-mark flows.
      switchCurrentViewTab("visualization");
      await animatePreviewCommitTransition();
      state.markPickerMode = false;
      state.markPickerPhase = "additional";
      state.markOptions = [];
      clearRoundOptionStateImpl();
      await refreshSessionImpl();
      switchCurrentViewTab("visualization");
      clearGhost();
      await autoRecommendAndGenerate();
    } catch (err) {
      setStatus(`Add layer failed: ${err.message}`);
    } finally {
      setInteractionLocked(false);
      renderCards();
    }
  }

  async function loadMarkChoicesImpl(phase = "initial") {
    if (!state.sessionId) return;
    if (!columnSelectionApplied()) {
      focusDatasetSelection();
      setStatus("Select columns of interest before requesting mark recommendations.");
      return;
    }
    const sessionId = state.sessionId;
    try {
      const endpoint =
        String(phase || "initial") === "additional"
          ? `/api/session/${sessionId}/recommend-add-marks`
          : `/api/session/${sessionId}/recommend-marks`;
      const payload = await api(endpoint);
      if (!state.sessionId || state.sessionId !== sessionId) return;
      state.markOptions = (payload.marks || []).slice().sort(scoreDescThenIdAsc).slice(0, markCardLimit);
      state.markPickerMode = true;
      state.markPickerPhase = String(phase || "initial") === "additional" ? "additional" : "initial";
      renderAddMarkControl();
      renderCards();
      const prefix = state.markPickerPhase === "additional" ? "Additional mark options" : "Mark options";
      setStatus(`${prefix} ready: ${state.markOptions.length} cards`);
    } catch (err) {
      const message = String(err && err.message ? err.message : err);
      if (message.includes("column_selection_required")) {
        focusDatasetSelection();
        setStatus("Select columns of interest before requesting mark recommendations.");
      } else {
        setStatus(`Failed to load marks: ${message}`);
      }
    }
  }

  async function toggleMarkPickerImpl() {
    if (state.interactionLocked) return;
    if (!canOpenAddMarkPicker()) {
      if (!columnSelectionApplied()) {
        focusDatasetSelection();
        setStatus("Select columns of interest before opening mark options.");
      } else if (state.selectedMark) {
        setStatus("Add layer is disabled until one non-mark option is committed.");
      } else {
        setStatus("Start a session first.");
      }
      return;
    }
    if (state.markPickerMode) {
      state.markPickerMode = false;
      state.markOptions = [];
      renderAddMarkControl();
      renderCards();
      return;
    }
    const phase = state.selectedMark ? "additional" : "initial";
    await loadMarkChoicesImpl(phase);
  }

  return {
    refreshSessionImpl,
    startSessionDevImpl,
    startSessionExampleImpl,
    startSessionUploadImpl,
    clearRoundOptionStateImpl,
    selectInitialMarkImpl,
    addMarkTrackImpl,
    loadMarkChoicesImpl,
    toggleMarkPickerImpl,
  };
}

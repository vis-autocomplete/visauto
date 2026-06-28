export function createBootstrapHelpers({
  state,
  el,
  api,
  setStatus,
  startSessionDev,
  startSessionExample,
  startSessionUpload,
  bindCurrentViewTabs,
  bindCurrentViewExportControls,
  bindColumnSelectionControls,
  bindCodePanelControls,
  bindActionRowNavigator,
  bindPhaseStepControls,
  bindPhaseKeyboardNavigation,
  bindCardsRowWheelNavigation,
  bindAddMarkControl,
  bindRecommendationModeControls,
  switchCurrentViewTab,
  refitChartHost,
  scheduleCodePanelHeightSync,
  bindCodePanelHeightSync,
  renderCurrentViewTabs,
  renderColumnSelectionControls,
  renderDatasetTable,
  setGhostPanelTitleForHistoryHover,
  renderActionRowNavigator,
  renderAddMarkControl,
  renderRecommendationModeControls,
  renderTrackTabs,
}) {
  let chartFitRaf = 0;
  let uploadDragDepth = 0;
  let exampleDatasets = [];
  let selectedExampleDatasetName = "";
  const ALLOWED_DATASET_EXTENSIONS = new Set(["csv", "json"]);

  function isModalOpen(modalEl) {
    return modalEl instanceof HTMLElement && !modalEl.hidden;
  }

  function syncModalBodyLock() {
    const anyOpen = isModalOpen(el.datasetUploadModal) || isModalOpen(el.exampleDatasetModal);
    document.body.classList.toggle("dataset-modal-open", anyOpen);
  }

  function normalizeFileExtension(filename) {
    const token = String(filename || "").trim().toLowerCase();
    const dot = token.lastIndexOf(".");
    if (dot < 0 || dot === token.length - 1) return "";
    return token.slice(dot + 1);
  }

  function isAllowedDatasetFile(file) {
    if (!(file instanceof File)) return false;
    const ext = normalizeFileExtension(file.name);
    return ALLOWED_DATASET_EXTENSIONS.has(ext);
  }

  function validateDatasetFiles(files) {
    if (!Array.isArray(files) || files.length === 0) {
      return { ok: false, error: "Drop or choose one CSV/JSON file." };
    }
    if (files.length > 1) {
      return { ok: false, error: "Upload one file at a time." };
    }
    const file = files[0];
    if (!isAllowedDatasetFile(file)) {
      return { ok: false, error: "Unsupported file type. Only .csv and .json are allowed." };
    }
    return { ok: true, file };
  }

  function setUploadModalError(message) {
    if (!(el.datasetUploadError instanceof HTMLElement)) return;
    const text = String(message || "").trim();
    el.datasetUploadError.textContent = text;
    el.datasetUploadError.classList.toggle("is-visible", text.length > 0);
  }

  function clearUploadDropzoneState() {
    if (!(el.datasetUploadDropzone instanceof HTMLElement)) return;
    el.datasetUploadDropzone.classList.remove("is-drag-active");
    el.datasetUploadDropzone.classList.remove("is-drag-invalid");
  }

  function showUploadModal() {
    if (!(el.datasetUploadModal instanceof HTMLElement)) {
      if (el.datasetFile instanceof HTMLInputElement) {
        el.datasetFile.value = "";
        el.datasetFile.click();
      }
      return;
    }
    hideExampleModal();
    uploadDragDepth = 0;
    setUploadModalError("");
    clearUploadDropzoneState();
    el.datasetUploadModal.hidden = false;
    el.datasetUploadModal.setAttribute("aria-hidden", "false");
    syncModalBodyLock();
  }

  function hideUploadModal() {
    if (!(el.datasetUploadModal instanceof HTMLElement)) return;
    uploadDragDepth = 0;
    setUploadModalError("");
    clearUploadDropzoneState();
    el.datasetUploadModal.hidden = true;
    el.datasetUploadModal.setAttribute("aria-hidden", "true");
    syncModalBodyLock();
  }

  function openNativeFilePicker() {
    if (!(el.datasetFile instanceof HTMLInputElement)) return;
    el.datasetFile.value = "";
    el.datasetFile.click();
  }

  function beginUploadWithFiles(files) {
    const verdict = validateDatasetFiles(files);
    if (!verdict.ok) {
      setUploadModalError(verdict.error);
      if (el.datasetUploadDropzone instanceof HTMLElement) {
        el.datasetUploadDropzone.classList.add("is-drag-invalid");
      }
      setStatus(verdict.error);
      return;
    }
    hideUploadModal();
    void startSessionUpload(verdict.file);
  }

  function hasFileKind(items) {
    if (!items || typeof items.length !== "number") return false;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item || String(item.kind || "").toLowerCase() !== "file") continue;
      return true;
    }
    return false;
  }

  function markDropzoneByDragPayload(dataTransfer) {
    if (!(el.datasetUploadDropzone instanceof HTMLElement)) return;
    const files = dataTransfer && dataTransfer.files ? Array.from(dataTransfer.files) : [];
    if (files.length === 0) {
      const hasFilePayload = hasFileKind(dataTransfer && dataTransfer.items ? dataTransfer.items : null);
      el.datasetUploadDropzone.classList.toggle("is-drag-invalid", !hasFilePayload);
      if (!hasFilePayload) {
        setUploadModalError("Only files can be dropped here.");
      }
      return;
    }
    const verdict = validateDatasetFiles(files);
    el.datasetUploadDropzone.classList.toggle("is-drag-invalid", !verdict.ok);
    if (verdict.ok) {
      setUploadModalError("");
    } else {
      setUploadModalError(verdict.error);
    }
  }

  function setExampleModalError(message) {
    if (!(el.exampleDatasetError instanceof HTMLElement)) return;
    const text = String(message || "").trim();
    el.exampleDatasetError.textContent = text;
    el.exampleDatasetError.classList.toggle("is-visible", text.length > 0);
  }

  function updateExampleConfirmState() {
    if (!(el.exampleDatasetConfirm instanceof HTMLButtonElement)) return;
    const hasSelection = selectedExampleDatasetName.length > 0;
    const hasDatasets = Array.isArray(exampleDatasets) && exampleDatasets.length > 0;
    el.exampleDatasetConfirm.disabled = !hasSelection || !hasDatasets || state.interactionLocked;
  }

  function renderExampleDatasetList() {
    if (!(el.exampleDatasetList instanceof HTMLElement)) return;
    el.exampleDatasetList.innerHTML = "";
    if (!Array.isArray(exampleDatasets) || exampleDatasets.length === 0) {
      const empty = document.createElement("p");
      empty.className = "example-dataset-empty";
      empty.textContent = "No example datasets found in ./data.";
      el.exampleDatasetList.appendChild(empty);
      updateExampleConfirmState();
      return;
    }

    const frag = document.createDocumentFragment();
    exampleDatasets.forEach((item) => {
      const name = String(item && item.name ? item.name : "").trim();
      if (!name) return;
      const isDefault = Boolean(item && item.is_default);
      const isSelected = name === selectedExampleDatasetName;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `example-dataset-item${isSelected ? " is-selected" : ""}`;
      button.setAttribute("data-dataset-name", name);
      button.title = name;

      const nameSpan = document.createElement("span");
      nameSpan.className = "example-dataset-name";
      nameSpan.textContent = name;
      button.appendChild(nameSpan);

      if (isDefault) {
        const badge = document.createElement("span");
        badge.className = "example-dataset-badge";
        badge.textContent = "default";
        button.appendChild(badge);
      }
      frag.appendChild(button);
    });
    el.exampleDatasetList.appendChild(frag);
    updateExampleConfirmState();
  }

  function selectExampleDataset(name) {
    selectedExampleDatasetName = String(name || "").trim();
    setExampleModalError("");
    renderExampleDatasetList();
  }

  async function loadExampleDatasetsForModal() {
    if (!(el.exampleDatasetList instanceof HTMLElement)) return;
    setExampleModalError("");
    el.exampleDatasetList.innerHTML = "<p class=\"example-dataset-loading\">Loading datasets from ./data...</p>";
    selectedExampleDatasetName = "";
    updateExampleConfirmState();
    try {
      const payload = await api("./assets/datasets.json");
      const raw = Array.isArray(payload && payload.datasets) ? payload.datasets : [];
      exampleDatasets = raw
        .map((item) => ({
          name: String(item && item.name ? item.name : "").trim(),
          is_default: Boolean(item && item.is_default),
        }))
        .filter((item) => item.name.length > 0);
      const defaultName = String(payload && payload.default_dataset ? payload.default_dataset : "").trim();
      if (defaultName && exampleDatasets.some((item) => item.name === defaultName)) {
        selectedExampleDatasetName = defaultName;
      } else if (exampleDatasets.length > 0) {
        selectedExampleDatasetName = exampleDatasets[0].name;
      } else {
        selectedExampleDatasetName = "";
      }
      renderExampleDatasetList();
    } catch (err) {
      exampleDatasets = [];
      selectedExampleDatasetName = "";
      renderExampleDatasetList();
      setExampleModalError(`Failed to load example datasets: ${String(err && err.message ? err.message : err)}`);
    }
  }

  function showExampleModal() {
    if (!(el.exampleDatasetModal instanceof HTMLElement)) {
      void startSessionDev();
      return;
    }
    hideUploadModal();
    setExampleModalError("");
    selectedExampleDatasetName = "";
    el.exampleDatasetModal.hidden = false;
    el.exampleDatasetModal.setAttribute("aria-hidden", "false");
    syncModalBodyLock();
    void loadExampleDatasetsForModal();
  }

  function hideExampleModal() {
    if (!(el.exampleDatasetModal instanceof HTMLElement)) return;
    el.exampleDatasetModal.hidden = true;
    el.exampleDatasetModal.setAttribute("aria-hidden", "true");
    setExampleModalError("");
    syncModalBodyLock();
  }

  function confirmSelectedExampleDataset() {
    const datasetName = String(selectedExampleDatasetName || "").trim();
    if (!datasetName) {
      setExampleModalError("Select an example dataset first.");
      return;
    }
    hideExampleModal();
    void startSessionExample(datasetName);
  }

  function bootstrapAppImpl() {
    el.ghostView.addEventListener("click", async () => {
      if (state.interactionLocked) return;
      if (!state.hoveredOptionId) return;
      setStatus("Use the Accept button on the option card to commit.");
    });

    if (el.startDev instanceof HTMLElement) {
      el.startDev.addEventListener("click", startSessionDev);
    }
    if (el.startUpload instanceof HTMLElement) {
      el.startUpload.addEventListener("click", () => {
        showUploadModal();
      });
    }
    if (el.datasetFile instanceof HTMLInputElement) {
      el.datasetFile.addEventListener("change", () => {
        const files = Array.from(el.datasetFile.files || []);
        if (files.length === 0) return;
        beginUploadWithFiles(files);
      });
    }
    if (el.datasetUploadClose instanceof HTMLButtonElement) {
      el.datasetUploadClose.addEventListener("click", () => {
        hideUploadModal();
      });
    }
    if (el.datasetUploadModal instanceof HTMLElement) {
      el.datasetUploadModal.addEventListener("click", (event) => {
        if (event.target !== el.datasetUploadModal) return;
        hideUploadModal();
      });
      el.datasetUploadModal.addEventListener("dragover", (event) => {
        if (
          el.datasetUploadDropzone instanceof HTMLElement &&
          event.target instanceof Node &&
          el.datasetUploadDropzone.contains(event.target)
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "none";
        }
      });
      el.datasetUploadModal.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (
          el.datasetUploadDropzone instanceof HTMLElement &&
          event.target instanceof Node &&
          el.datasetUploadDropzone.contains(event.target)
        ) {
          return;
        }
        setUploadModalError("Drop files inside the highlighted area.");
      });
    }
    if (el.datasetUploadDropzone instanceof HTMLElement) {
      el.datasetUploadDropzone.addEventListener("click", () => {
        openNativeFilePicker();
      });
      el.datasetUploadDropzone.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openNativeFilePicker();
      });
      el.datasetUploadDropzone.addEventListener("dragenter", (event) => {
        event.preventDefault();
        event.stopPropagation();
        uploadDragDepth += 1;
        el.datasetUploadDropzone.classList.add("is-drag-active");
        markDropzoneByDragPayload(event.dataTransfer || null);
      });
      el.datasetUploadDropzone.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.stopPropagation();
        markDropzoneByDragPayload(event.dataTransfer || null);
        const invalid = el.datasetUploadDropzone.classList.contains("is-drag-invalid");
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = invalid ? "none" : "copy";
        }
      });
      el.datasetUploadDropzone.addEventListener("dragleave", (event) => {
        event.preventDefault();
        event.stopPropagation();
        uploadDragDepth = Math.max(0, uploadDragDepth - 1);
        if (uploadDragDepth > 0) return;
        clearUploadDropzoneState();
      });
      el.datasetUploadDropzone.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        uploadDragDepth = 0;
        clearUploadDropzoneState();
        const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
        beginUploadWithFiles(files);
      });
    }
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (isModalOpen(el.datasetUploadModal)) {
        hideUploadModal();
        return;
      }
      if (isModalOpen(el.exampleDatasetModal)) {
        hideExampleModal();
      }
    });
    if (el.useExampleDataset instanceof HTMLElement) {
      el.useExampleDataset.addEventListener("click", () => {
        showExampleModal();
      });
    }
    if (el.exampleDatasetClose instanceof HTMLButtonElement) {
      el.exampleDatasetClose.addEventListener("click", () => {
        hideExampleModal();
      });
    }
    if (el.exampleDatasetCancel instanceof HTMLButtonElement) {
      el.exampleDatasetCancel.addEventListener("click", () => {
        hideExampleModal();
      });
    }
    if (el.exampleDatasetModal instanceof HTMLElement) {
      el.exampleDatasetModal.addEventListener("click", (event) => {
        if (event.target !== el.exampleDatasetModal) return;
        hideExampleModal();
      });
      el.exampleDatasetModal.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "none";
        }
      });
      el.exampleDatasetModal.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        setExampleModalError("Drag and drop is only supported in Upload Dataset.");
      });
    }
    if (el.exampleDatasetList instanceof HTMLElement) {
      el.exampleDatasetList.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const button = target.closest("[data-dataset-name]");
        if (!(button instanceof HTMLElement)) return;
        const name = String(button.getAttribute("data-dataset-name") || "").trim();
        if (!name) return;
        event.preventDefault();
        selectExampleDataset(name);
      });
    }
    if (el.exampleDatasetConfirm instanceof HTMLButtonElement) {
      el.exampleDatasetConfirm.addEventListener("click", () => {
        confirmSelectedExampleDataset();
      });
    }
    bindCurrentViewTabs();
    bindCurrentViewExportControls();
    bindColumnSelectionControls();
    bindCodePanelControls();
    bindActionRowNavigator();
    bindPhaseStepControls();
    bindPhaseKeyboardNavigation();
    bindCardsRowWheelNavigation();
    bindAddMarkControl();
    bindRecommendationModeControls();
    window.addEventListener("resize", () => {
      if (chartFitRaf) window.cancelAnimationFrame(chartFitRaf);
      chartFitRaf = window.requestAnimationFrame(() => {
        chartFitRaf = 0;
        refitChartHost(el.currentView);
        refitChartHost(el.ghostView);
        scheduleCodePanelHeightSync();
      });
    });
    bindCodePanelHeightSync();
    switchCurrentViewTab("dataset");
    renderCurrentViewTabs();
    renderColumnSelectionControls();
    renderDatasetTable();
    setGhostPanelTitleForHistoryHover(false);
    renderActionRowNavigator();
    renderAddMarkControl();
    renderRecommendationModeControls();
    renderTrackTabs();
    setStatus("Booting dev session...");
    startSessionDev();
  }

  return {
    bootstrapAppImpl,
  };
}

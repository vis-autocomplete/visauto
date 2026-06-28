export function createViewExportHelpers({
  state,
  el,
  setStatus,
  escapeHtml,
  cloneSpec,
  getDisplayedCurrentSpec,
}) {
  function shouldForceDatasetTab() {
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (!session) return false;
    return !Boolean(session.column_selection_applied);
  }

  function normalizeCurrentViewTabImpl(tab) {
    return String(tab || "").trim().toLowerCase() === "dataset" ? "dataset" : "visualization";
  }

  function hasRenderedCurrentVisualization() {
    if (!(el.currentView instanceof HTMLElement)) return false;
    return Boolean(el.currentView.querySelector("canvas,svg"));
  }

  function renderCurrentExportControlsImpl() {
    const controls = el.currentExportControls;
    if (!(controls instanceof HTMLElement)) return;
    const visualizationTab = normalizeCurrentViewTabImpl(state.currentViewTab) === "visualization";
    controls.classList.toggle("is-hidden", !visualizationTab);
    const disabled = !visualizationTab || state.interactionLocked || !hasRenderedCurrentVisualization();
    [el.exportPngButton, el.exportSvgButton, el.exportPdfButton].forEach((button) => {
      if (!(button instanceof HTMLButtonElement)) return;
      button.disabled = disabled;
    });
  }

  function extractDatasetRowsForTable() {
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (!session) return [];
    if (Array.isArray(session.dataset_rows_preview)) {
      const previewRows = session.dataset_rows_preview
        .filter((row) => row && typeof row === "object" && !Array.isArray(row))
        .map((row) => ({ ...row }));
      if (previewRows.length > 0) {
        return previewRows;
      }
    }
    const rootSpec = session.current_spec && typeof session.current_spec === "object" ? session.current_spec : null;
    if (!rootSpec) return [];

    const queue = [rootSpec];
    const seen = new Set();
    while (queue.length > 0) {
      const node = queue.shift();
      if (!node || typeof node !== "object") continue;
      if (seen.has(node)) continue;
      seen.add(node);

      const data = node.data;
      if (data && typeof data === "object" && Array.isArray(data.values)) {
        return data.values
          .filter((row) => row && typeof row === "object" && !Array.isArray(row))
          .map((row) => ({ ...row }));
      }

      Object.values(node).forEach((value) => {
        if (!value || typeof value !== "object") return;
        if (Array.isArray(value)) {
          value.forEach((item) => {
            if (item && typeof item === "object") queue.push(item);
          });
          return;
        }
        queue.push(value);
      });
    }
    return [];
  }

  function datasetColumnsForTable(rows, session) {
    const profiled = Array.isArray(session && session.dataset_columns)
      ? session.dataset_columns
        .map((column) => String(column && column.name ? column.name : "").trim())
        .filter((name) => name.length > 0)
      : [];
    const available = Array.isArray(session && session.available_columns)
      ? session.available_columns
        .map((column) => String(column && column.name ? column.name : "").trim())
        .filter((name) => name.length > 0)
      : [];
    const seen = new Set();
    const ordered = [];
    profiled.forEach((name) => {
      if (seen.has(name)) return;
      seen.add(name);
      ordered.push(name);
    });
    available.forEach((name) => {
      if (seen.has(name)) return;
      seen.add(name);
      ordered.push(name);
    });
    rows.forEach((row) => {
      Object.keys(row || {}).forEach((key) => {
        const col = String(key || "").trim();
        if (!col || seen.has(col)) return;
        seen.add(col);
        ordered.push(col);
      });
    });
    return ordered;
  }

  function availableColumnTypeMap(session) {
    const typeMap = new Map();
    const push = (name, inferredType) => {
      const token = String(name || "").trim();
      if (!token || typeMap.has(token)) return;
      const typeToken = String(inferredType || "").trim().toUpperCase() || "UNKNOWN";
      typeMap.set(token, typeToken);
    };
    if (Array.isArray(session && session.available_columns)) {
      session.available_columns.forEach((column) => {
        if (!column || typeof column !== "object") return;
        push(column.name, column.inferred_type);
      });
    }
    if (Array.isArray(session && session.dataset_columns)) {
      session.dataset_columns.forEach((column) => {
        if (!column || typeof column !== "object") return;
        push(column.name, column.inferred_type);
      });
    }
    return typeMap;
  }

  function availableColumnLabelMap(session) {
    const labelMap = new Map();
    const push = (name, displayName) => {
      const token = String(name || "").trim();
      if (!token || labelMap.has(token)) return;
      const label = String(displayName || "").trim() || token;
      labelMap.set(token, label);
    };
    if (Array.isArray(session && session.available_columns)) {
      session.available_columns.forEach((column) => {
        if (!column || typeof column !== "object") return;
        push(column.name, column.display_name);
      });
    }
    if (Array.isArray(session && session.dataset_columns)) {
      session.dataset_columns.forEach((column) => {
        if (!column || typeof column !== "object") return;
        push(column.name, column.display_name);
      });
    }
    return labelMap;
  }

  function selectedColumnsSet(session) {
    const source = Array.isArray(state.columnSelectionDraft)
      ? state.columnSelectionDraft
      : Array.isArray(session && session.selected_columns)
        ? session.selected_columns
        : [];
    return new Set(
      source
        .map((name) => String(name || "").trim())
        .filter((name) => name.length > 0)
    );
  }

  function datasetCellText(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "object") {
      try {
        return JSON.stringify(value);
      } catch (_) {
        return "[object]";
      }
    }
    return String(value);
  }

  function renderDatasetTableImpl() {
    if (!(el.currentDatasetView instanceof HTMLElement)) return;
    const tableHost =
      el.datasetTableHost instanceof HTMLElement
        ? el.datasetTableHost
        : el.currentDatasetView;
    const previousWrap = tableHost.querySelector(".dataset-table-wrap");
    const previousScrollLeft =
      previousWrap instanceof HTMLElement ? Number(previousWrap.scrollLeft || 0) : 0;
    const previousScrollTop =
      previousWrap instanceof HTMLElement ? Number(previousWrap.scrollTop || 0) : 0;
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (!session) {
      tableHost.innerHTML = "<div class='dataset-empty'>No session data.</div>";
      return;
    }

    const rows = extractDatasetRowsForTable();
    const columns = datasetColumnsForTable(rows, session);
    if (columns.length === 0) {
      tableHost.innerHTML = "<div class='dataset-empty'>No dataset rows to display.</div>";
      return;
    }

    const rowCount = rows.length;
    const selected = selectedColumnsSet(session);
    const selectedCount = selected.size;
    const applied = Boolean(session.column_selection_applied);
    const dirty = Boolean(state.columnSelectionDirty);
    const selectableColumns = Array.isArray(session && session.available_columns)
      ? session.available_columns
        .map((col) => String(col && col.name ? col.name : "").trim())
        .filter((name) => name.length > 0)
      : columns;
    const allSelected = selectableColumns.length > 0 && selectableColumns.every((name) => selected.has(name));
    const selectAllDisabled = Boolean(state.selectedMark) || state.interactionLocked || allSelected;
    const selectionHint = dirty
      ? `${selectedCount} column${selectedCount === 1 ? "" : "s"} selected (pending apply).`
      : applied
        ? `${selectedCount} column${selectedCount === 1 ? "" : "s"} selected. Click headers to adjust.`
        : "Click column headers to select columns of interest.";
    const lockHint = state.selectedMark ? "Column selection is locked after mark selection." : "";
    const labelMap = availableColumnLabelMap(session);
    const header = [
      "<div class=\"dataset-meta\">",
      `<span>${rowCount} row${rowCount === 1 ? "" : "s"} shown</span>`,
      `<span>${escapeHtml(selectionHint)}</span>`,
      `<button type="button" class="dataset-meta-action" data-role="select-all-columns" ${selectAllDisabled ? "disabled" : ""}>Select all columns</button>`,
      lockHint ? `<span class=\"dataset-meta-lock\">${escapeHtml(lockHint)}</span>` : "",
      "</div>",
    ].join("");
    const typeMap = availableColumnTypeMap(session);
    const lockedClass = state.selectedMark ? " is-locked" : "";
    const thead = `<thead><tr>${columns
      .map((col) => {
        const isSelected = selected.has(col);
        const classes = `dataset-col-header${isSelected ? " is-selected" : ""}${lockedClass}`;
        const inferredType = escapeHtml(typeMap.get(col) || "UNKNOWN");
        const displayLabel = escapeHtml(labelMap.get(col) || col);
        return [
          `<th class="${classes}" data-column-name="${escapeHtml(col)}" title="Click to toggle column selection">`,
          `<span class="dataset-col-name">${displayLabel}</span>`,
          `<span class="dataset-col-type">${inferredType}</span>`,
          "</th>",
        ].join("");
      })
      .join("")}</tr></thead>`;
    const tbody = rows.length
      ? `<tbody>${rows
        .map((row) => {
          const cells = columns
            .map((col) => `<td title="${escapeHtml(datasetCellText(row[col]))}">${escapeHtml(datasetCellText(row[col]))}</td>`)
            .join("");
          return `<tr>${cells}</tr>`;
        })
        .join("")}</tbody>`
      : "<tbody><tr><td class='dataset-empty-row' colspan='999'>No rows.</td></tr></tbody>";
    tableHost.innerHTML = `${header}<div class="dataset-table-wrap"><table class="dataset-table">${thead}${tbody}</table></div>`;
    const nextWrap = tableHost.querySelector(".dataset-table-wrap");
    if (nextWrap instanceof HTMLElement) {
      const maxLeft = Math.max(0, nextWrap.scrollWidth - nextWrap.clientWidth);
      const maxTop = Math.max(0, nextWrap.scrollHeight - nextWrap.clientHeight);
      nextWrap.scrollLeft = Math.min(previousScrollLeft, maxLeft);
      nextWrap.scrollTop = Math.min(previousScrollTop, maxTop);
    }
  }

  function renderCurrentViewTabsImpl() {
    const activeTab = shouldForceDatasetTab()
      ? "dataset"
      : normalizeCurrentViewTabImpl(state.currentViewTab);
    state.currentViewTab = activeTab;
    if (el.currentViewTabViz instanceof HTMLButtonElement) {
      const active = activeTab === "visualization";
      el.currentViewTabViz.classList.toggle("active", active);
      el.currentViewTabViz.setAttribute("aria-selected", active ? "true" : "false");
    }
    if (el.currentViewTabDataset instanceof HTMLButtonElement) {
      const active = activeTab === "dataset";
      el.currentViewTabDataset.classList.toggle("active", active);
      el.currentViewTabDataset.setAttribute("aria-selected", active ? "true" : "false");
    }
    if (el.currentView instanceof HTMLElement) {
      const visible = activeTab === "visualization";
      el.currentView.classList.toggle("is-hidden", !visible);
      el.currentView.hidden = !visible;
      el.currentView.setAttribute("aria-hidden", visible ? "false" : "true");
    }
    if (el.currentDatasetView instanceof HTMLElement) {
      const visible = activeTab === "dataset";
      el.currentDatasetView.classList.toggle("is-hidden", !visible);
      el.currentDatasetView.hidden = !visible;
      el.currentDatasetView.setAttribute("aria-hidden", visible ? "false" : "true");
    }
    if (el.currentMarkHint instanceof HTMLElement) {
      el.currentMarkHint.classList.toggle("is-hidden", activeTab !== "visualization");
    }
    renderCurrentExportControlsImpl();
  }

  function switchCurrentViewTabImpl(tab) {
    const normalized = shouldForceDatasetTab()
      ? "dataset"
      : normalizeCurrentViewTabImpl(tab);
    const changed = normalized !== state.currentViewTab;
    state.currentViewTab = normalized;
    renderCurrentViewTabsImpl();
    if (normalized === "dataset") {
      renderDatasetTableImpl();
    }
    if (!changed) {
      // Keep DOM in sync even when caller re-selects the current tab.
      renderCurrentExportControlsImpl();
    }
  }

  function sanitizeFilenameToken(value) {
    return String(value || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
  }

  function exportFilenameBase() {
    const sessionToken = sanitizeFilenameToken(state.sessionId || "session");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return `vis-${sessionToken}-${stamp}`;
  }

  function downloadBlob(blob, filename) {
    if (!(blob instanceof Blob)) return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function currentViewCanvas() {
    if (!(el.currentView instanceof HTMLElement)) return null;
    const canvas = el.currentView.querySelector("canvas");
    return canvas instanceof HTMLCanvasElement ? canvas : null;
  }

  function currentSpecForExport() {
    const spec = getDisplayedCurrentSpec();
    if (!spec || typeof spec !== "object") return null;
    return cloneSpec(spec);
  }

  function ensureVisualizationTabForExport() {
    if (state.interactionLocked) {
      setStatus("Please wait until the current update finishes.");
      return false;
    }
    if (normalizeCurrentViewTabImpl(state.currentViewTab) !== "visualization") {
      setStatus("Switch to Current visualization tab to export.");
      return false;
    }
    return true;
  }

  async function exportVisualizationPngImpl() {
    if (!ensureVisualizationTabForExport()) return;
    const canvas = currentViewCanvas();
    if (!(canvas instanceof HTMLCanvasElement)) {
      setStatus("No visualization to export yet.");
      return;
    }
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!(blob instanceof Blob)) {
        setStatus("PNG export failed.");
        return;
      }
      downloadBlob(blob, `${exportFilenameBase()}.png`);
      setStatus("Exported PNG.");
    } catch (err) {
      setStatus(`PNG export failed: ${err.message}`);
    }
  }

  async function exportVisualizationSvgImpl() {
    if (!ensureVisualizationTabForExport()) return;
    const spec = currentSpecForExport();
    if (!spec) {
      setStatus("No visualization to export yet.");
      return;
    }
    const scratch = document.createElement("div");
    scratch.className = "history-thumb-scratch";
    document.body.appendChild(scratch);
    let embedded = null;
    try {
      embedded = await vegaEmbed(scratch, spec, {
        actions: false,
        renderer: "svg",
      });
      let svgText = "";
      if (embedded && embedded.view && typeof embedded.view.toSVG === "function") {
        svgText = await embedded.view.toSVG();
      } else {
        const svgNode = scratch.querySelector("svg");
        svgText = svgNode ? svgNode.outerHTML : "";
      }
      if (!svgText) {
        setStatus("SVG export failed.");
        return;
      }
      const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
      downloadBlob(blob, `${exportFilenameBase()}.svg`);
      setStatus("Exported SVG.");
    } catch (err) {
      setStatus(`SVG export failed: ${err.message}`);
    } finally {
      if (embedded && embedded.view && typeof embedded.view.finalize === "function") {
        embedded.view.finalize();
      }
      scratch.remove();
    }
  }

  async function exportVisualizationPdfImpl() {
    if (!ensureVisualizationTabForExport()) return;
    const canvas = currentViewCanvas();
    if (!(canvas instanceof HTMLCanvasElement)) {
      setStatus("No visualization to export yet.");
      return;
    }
    const jsPdfCtor = window.jspdf && window.jspdf.jsPDF ? window.jspdf.jsPDF : null;
    if (!jsPdfCtor) {
      setStatus("PDF export library is unavailable.");
      return;
    }
    try {
      const width = Math.max(1, Number(canvas.width || canvas.clientWidth || 1));
      const height = Math.max(1, Number(canvas.height || canvas.clientHeight || 1));
      const orientation = width >= height ? "landscape" : "portrait";
      const pdf = new jsPdfCtor({
        orientation,
        unit: "px",
        format: [width, height],
        compress: true,
      });
      const image = canvas.toDataURL("image/png");
      pdf.addImage(image, "PNG", 0, 0, width, height, undefined, "FAST");
      pdf.save(`${exportFilenameBase()}.pdf`);
      setStatus("Exported PDF.");
    } catch (err) {
      setStatus(`PDF export failed: ${err.message}`);
    }
  }

  return {
    normalizeCurrentViewTabImpl,
    renderCurrentExportControlsImpl,
    renderDatasetTableImpl,
    renderCurrentViewTabsImpl,
    switchCurrentViewTabImpl,
    exportVisualizationPngImpl,
    exportVisualizationSvgImpl,
    exportVisualizationPdfImpl,
  };
}

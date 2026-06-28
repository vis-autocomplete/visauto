export function createCodePanelLayoutHelpers({ el }) {
  let codePanelHeightSyncRaf = 0;
  let codePanelHeightObserver = null;

  function layoutIsSingleColumnImpl() {
    if (!(el.layout instanceof HTMLElement)) return false;
    const columns = String(window.getComputedStyle(el.layout).gridTemplateColumns || "").trim();
    if (!columns) return false;
    return columns.split(/\s+/).length <= 1;
  }

  function syncCodePanelHeightToMainColumnImpl() {
    if (!(el.mainColumn instanceof HTMLElement) || !(el.codePanel instanceof HTMLElement)) return;
    if (layoutIsSingleColumnImpl()) {
      el.codePanel.style.height = "";
      el.codePanel.style.maxHeight = "";
      return;
    }
    const mainHeight = Math.max(0, Math.round(el.mainColumn.getBoundingClientRect().height));
    if (!Number.isFinite(mainHeight) || mainHeight <= 0) return;
    const heightPx = `${mainHeight}px`;
    el.codePanel.style.height = heightPx;
    el.codePanel.style.maxHeight = heightPx;
  }

  function scheduleCodePanelHeightSyncImpl() {
    if (codePanelHeightSyncRaf) window.cancelAnimationFrame(codePanelHeightSyncRaf);
    codePanelHeightSyncRaf = window.requestAnimationFrame(() => {
      codePanelHeightSyncRaf = 0;
      syncCodePanelHeightToMainColumnImpl();
    });
  }

  function bindCodePanelHeightSyncImpl() {
    scheduleCodePanelHeightSyncImpl();
    if (typeof ResizeObserver !== "function") return;
    if (codePanelHeightObserver) {
      try {
        codePanelHeightObserver.disconnect();
      } catch (_) {
        // Ignore teardown failures.
      }
    }
    codePanelHeightObserver = new ResizeObserver(() => {
      scheduleCodePanelHeightSyncImpl();
    });
    if (el.mainColumn instanceof HTMLElement) codePanelHeightObserver.observe(el.mainColumn);
    if (el.layout instanceof HTMLElement) codePanelHeightObserver.observe(el.layout);
    if (el.codePanelTitleRow instanceof HTMLElement) codePanelHeightObserver.observe(el.codePanelTitleRow);
  }

  return {
    scheduleCodePanelHeightSyncImpl,
    bindCodePanelHeightSyncImpl,
  };
}

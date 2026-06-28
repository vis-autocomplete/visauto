export function createChartHostFitHelpers({ panelRenderTokens }) {
  function parsePxValue(value) {
    const numeric = Number.parseFloat(String(value || "").trim());
    return Number.isFinite(numeric) ? numeric : null;
  }

  function measureRenderedChartSize(renderRoot) {
    if (!(renderRoot instanceof HTMLElement)) return null;
    const canvas = renderRoot.querySelector("canvas");
    if (canvas instanceof HTMLCanvasElement) {
      const styleWidth = parsePxValue(canvas.style.width);
      const styleHeight = parsePxValue(canvas.style.height);
      if (styleWidth && styleHeight && styleWidth > 0 && styleHeight > 0) {
        return { width: styleWidth, height: styleHeight };
      }
      // Prefer intrinsic canvas dimensions to avoid re-measuring already-transformed
      // DOM rects, which can cause fit feedback loops during rapid hover re-renders.
      if (canvas.width > 0 && canvas.height > 0) {
        const dpr = Number(window.devicePixelRatio || 1) || 1;
        return { width: canvas.width / dpr, height: canvas.height / dpr };
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return { width: rect.width, height: rect.height };
      }
    }

    const svg = renderRoot.querySelector("svg");
    if (svg instanceof SVGElement) {
      const styleWidth = parsePxValue(svg.style.width);
      const styleHeight = parsePxValue(svg.style.height);
      if (styleWidth && styleHeight && styleWidth > 0 && styleHeight > 0) {
        return { width: styleWidth, height: styleHeight };
      }
      const vb = svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal : null;
      if (vb && vb.width > 0 && vb.height > 0) {
        return { width: vb.width, height: vb.height };
      }
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return { width: rect.width, height: rect.height };
      }
    }

    const scrollWidth = Number(renderRoot.scrollWidth || 0);
    const scrollHeight = Number(renderRoot.scrollHeight || 0);
    if (scrollWidth > 0 && scrollHeight > 0) {
      return { width: scrollWidth, height: scrollHeight };
    }
    const rect = renderRoot.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
    return null;
  }

  function applyChartHostFit(container, renderRoot, opacity = 1.0) {
    if (!(container instanceof HTMLElement)) return;
    if (!(renderRoot instanceof HTMLElement)) return;
    const size = measureRenderedChartSize(renderRoot);
    renderRoot.dataset.renderOpacity = String(opacity);
    renderRoot.style.opacity = String(opacity);
    renderRoot.style.position = "absolute";
    renderRoot.style.left = "0";
    renderRoot.style.top = "0";
    renderRoot.style.margin = "0";
    renderRoot.style.transformOrigin = "top left";
    renderRoot.style.maxWidth = "none";
    renderRoot.style.maxHeight = "none";
    renderRoot.style.willChange = "transform";
    if (!size || size.width <= 0 || size.height <= 0) {
      return false;
    }

    const availableWidth = Math.max(1, Number(container.clientWidth || 0));
    const availableHeight = Math.max(1, Number(container.clientHeight || 0));
    const scale = Math.min(1, availableWidth / size.width, availableHeight / size.height);
    const drawWidth = size.width * scale;
    const drawHeight = size.height * scale;
    const offsetX = Math.max(0, (availableWidth - drawWidth) / 2);
    const offsetY = Math.max(0, (availableHeight - drawHeight) / 2);
    renderRoot.style.transform = `translate(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px) scale(${scale.toFixed(6)})`;
    return true;
  }

  function refitChartHost(container) {
    if (!(container instanceof HTMLElement)) return;
    const renderRoot = container.firstElementChild;
    if (!(renderRoot instanceof HTMLElement)) return;
    const opacity = Number.isFinite(Number(renderRoot.dataset.renderOpacity))
      ? Number(renderRoot.dataset.renderOpacity)
      : Number.isFinite(Number(renderRoot.style.opacity))
        ? Number(renderRoot.style.opacity)
        : 1;
    applyChartHostFit(container, renderRoot, opacity);
  }

  function resetChartHostEmbedArtifacts(container) {
    if (!(container instanceof HTMLElement)) return;
    container.classList.remove("vega-embed");
    container.removeAttribute("role");
    container.removeAttribute("aria-roledescription");
    container.removeAttribute("aria-label");
    container.style.removeProperty("cursor");
  }

  function nextPanelRenderToken(container) {
    if (!(container instanceof HTMLElement)) return 0;
    const current = Number(panelRenderTokens.get(container) || 0);
    const next = current + 1;
    panelRenderTokens.set(container, next);
    return next;
  }

  function isActivePanelRenderToken(container, token) {
    if (!(container instanceof HTMLElement)) return false;
    return Number(panelRenderTokens.get(container) || 0) === Number(token || 0);
  }

  return {
    parsePxValue,
    measureRenderedChartSize,
    applyChartHostFit,
    refitChartHost,
    resetChartHostEmbedArtifacts,
    nextPanelRenderToken,
    isActivePanelRenderToken,
  };
}

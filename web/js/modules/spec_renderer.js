export function createSpecRendererHelpers({
  el,
  setStatus,
  renderCurrentExportControls,
  nextPanelRenderToken,
  resetChartHostEmbedArtifacts,
  isActivePanelRenderToken,
  applyChartHostFit,
  escapeHtml,
  cloneSpec,
}) {
  const thumbnailRenderTokens = new WeakMap();
  const liveThumbnailEmbeds = new WeakMap();
  const liveThumbnailResizeObservers = new WeakMap();
  const thumbnailCache = new Map();
  const optionThumbnailLastGoodCanvasByKey = new Map();
  const THUMBNAIL_CACHE_MAX = 120;

  function nextThumbnailRenderToken(container) {
    if (!(container instanceof HTMLElement)) return 0;
    const current = Number(thumbnailRenderTokens.get(container) || 0);
    const next = current + 1;
    thumbnailRenderTokens.set(container, next);
    return next;
  }

  function isActiveThumbnailRenderToken(container, token) {
    if (!(container instanceof HTMLElement)) return false;
    return Number(thumbnailRenderTokens.get(container) || 0) === Number(token || 0);
  }

  function stableThumbnailHash(value) {
    const raw = String(value || "");
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash +=
        (hash << 1) +
        (hash << 4) +
        (hash << 7) +
        (hash << 8) +
        (hash << 24);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function stableSerialize(value) {
    if (value === null) return "null";
    const tokenType = typeof value;
    if (tokenType === "string") return JSON.stringify(value);
    if (tokenType === "number") return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
    if (tokenType === "boolean") return value ? "true" : "false";
    if (Array.isArray(value)) {
      return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
    }
    if (tokenType === "object") {
      const keys = Object.keys(value).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(String(value));
  }

  function specHashToken(spec) {
    if (!spec || typeof spec !== "object") return "";
    try {
      return stableThumbnailHash(stableSerialize(spec));
    } catch (_) {
      return "";
    }
  }

  function setContainerRenderSpecHash(container, spec) {
    if (!(container instanceof HTMLElement)) return;
    const token = specHashToken(spec);
    if (!token) {
      container.removeAttribute("data-render-spec-hash");
      return;
    }
    container.setAttribute("data-render-spec-hash", token);
  }

  function thumbnailCacheKey(spec, width, height, fitMode) {
    let payload = "";
    try {
      payload = JSON.stringify(spec);
    } catch (_) {
      payload = "";
    }
    return `${String(fitMode || "contain").trim().toLowerCase()}|${Number(width) || 0}x${Number(height) || 0}|${stableThumbnailHash(payload)}`;
  }

  function getCachedThumbnail(cacheKey) {
    if (!thumbnailCache.has(cacheKey)) return null;
    const cached = thumbnailCache.get(cacheKey);
    thumbnailCache.delete(cacheKey);
    thumbnailCache.set(cacheKey, cached);
    return cached instanceof HTMLCanvasElement ? cached : null;
  }

  function setCachedThumbnail(cacheKey, canvas) {
    if (!(canvas instanceof HTMLCanvasElement)) return;
    thumbnailCache.set(cacheKey, canvas);
    while (thumbnailCache.size > THUMBNAIL_CACHE_MAX) {
      const oldestKey = thumbnailCache.keys().next().value;
      if (!oldestKey) break;
      thumbnailCache.delete(oldestKey);
    }
  }

  function finalizeThumbnailEmbed(container) {
    if (!(container instanceof HTMLElement)) return;
    const embedded = liveThumbnailEmbeds.get(container);
    if (!embedded || !embedded.view || typeof embedded.view.finalize !== "function") return;
    try {
      embedded.view.finalize();
    } catch (_) {
      // Ignore thumbnail finalize errors.
    } finally {
      liveThumbnailEmbeds.delete(container);
    }
  }

  function disconnectThumbnailResizeObserver(container) {
    if (!(container instanceof HTMLElement)) return;
    if (typeof ResizeObserver !== "function") {
      liveThumbnailResizeObservers.delete(container);
      return;
    }
    const observer = liveThumbnailResizeObservers.get(container);
    if (!(observer instanceof ResizeObserver)) return;
    try {
      observer.disconnect();
    } catch (_) {
      // Ignore resize observer teardown errors.
    } finally {
      liveThumbnailResizeObservers.delete(container);
    }
  }

  function cloneCanvasPixels(sourceCanvas) {
    if (!(sourceCanvas instanceof HTMLCanvasElement)) return null;
    const width = Number(sourceCanvas.width || 0);
    const height = Number(sourceCanvas.height || 0);
    if (width <= 0 || height <= 0) return null;
    const snapshot = document.createElement("canvas");
    snapshot.width = width;
    snapshot.height = height;
    const ctx = snapshot.getContext("2d");
    if (!ctx) return null;
    try {
      ctx.drawImage(sourceCanvas, 0, 0);
      return snapshot;
    } catch (_) {
      return null;
    }
  }

  function drawCanvasFitted(targetCanvas, sourceCanvas, fitMode = "contain") {
    if (!(targetCanvas instanceof HTMLCanvasElement)) return false;
    if (!(sourceCanvas instanceof HTMLCanvasElement)) return false;
    const sourceWidth = Number(sourceCanvas.width || 0);
    const sourceHeight = Number(sourceCanvas.height || 0);
    const targetWidth = Number(targetCanvas.width || 0);
    const targetHeight = Number(targetCanvas.height || 0);
    if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) return false;
    const ctx = targetCanvas.getContext("2d");
    if (!ctx) return false;
    const normalizedFitMode = String(fitMode || "contain").trim().toLowerCase();
    let scale =
      normalizedFitMode === "fit_height"
        ? targetHeight / sourceHeight
        : normalizedFitMode === "cover"
          ? Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight)
          : Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
    if (normalizedFitMode === "fit_height" && sourceWidth * scale > targetWidth) {
      // Never clip option thumbnails; degrade fit_height to contain when width overflows.
      scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
    }
    const drawWidth = sourceWidth * scale;
    const drawHeight = sourceHeight * scale;
    const offsetX = (targetWidth - drawWidth) / 2;
    const offsetY = (targetHeight - drawHeight) / 2;
    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(sourceCanvas, offsetX, offsetY, drawWidth, drawHeight);
    return true;
  }

  function applyThumbnailCanvasStyle(canvas, fitMode) {
    if (!(canvas instanceof HTMLCanvasElement)) return;
    if (fitMode === "fit_height") {
      canvas.style.width = "auto";
      canvas.style.height = "100%";
      canvas.style.maxWidth = "100%";
      canvas.style.maxHeight = "100%";
    } else {
      canvas.style.width = "100%";
      canvas.style.height = "auto";
      canvas.style.maxWidth = "100%";
      canvas.style.maxHeight = "100%";
    }
  }

  async function nextAnimationFrame() {
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
  }

  async function renderSpecImpl(container, spec, opacity = 1.0) {
    if (!(container instanceof HTMLElement)) return false;
    const renderToken = nextPanelRenderToken(container);
    const isCurrentView = container === el.currentView;
    const isPreviewView = container === el.ghostView;
    const previousChildren = Array.from(container.children);
    resetChartHostEmbedArtifacts(container);
    if (!spec) {
      container.innerHTML = "";
      setContainerRenderSpecHash(container, null);
      if (isCurrentView) renderCurrentExportControls();
      return true;
    }
    const mount = document.createElement("div");
    mount.className = "chart-render-root";
    mount.style.visibility = "hidden";
    container.appendChild(mount);
    const removePreviousChildren = () => {
      previousChildren.forEach((node) => {
        if (!(node instanceof Node)) return;
        if (node === mount) return;
        if (node.parentNode === container) {
          node.remove();
        }
      });
    };
    try {
      const view = await vegaEmbed(mount, spec, {
        actions: false,
        renderer: "canvas",
      });
      if (!isActivePanelRenderToken(container, renderToken)) {
        if (view && view.view && typeof view.view.finalize === "function") {
          try {
            view.view.finalize();
          } catch (_) {
            // Ignore cleanup errors for stale renders.
          }
        }
        if (mount.parentNode === container) mount.remove();
        return false;
      }
      if (view && view.view && mount instanceof HTMLElement) {
        const renderRoot = mount;
        let fitReady = false;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          if (!isActivePanelRenderToken(container, renderToken)) return false;
          if (!renderRoot.isConnected || renderRoot.parentElement !== container) return false;
          fitReady = Boolean(applyChartHostFit(container, renderRoot, opacity));
          if (fitReady) break;
          // Image marks can finish intrinsic sizing a frame later; delay reveal until fit is ready.
          await nextAnimationFrame();
        }
        if (!fitReady) {
          applyChartHostFit(container, renderRoot, opacity);
        }
        renderRoot.style.visibility = "visible";
        removePreviousChildren();
        window.requestAnimationFrame(() => {
          if (!isActivePanelRenderToken(container, renderToken)) return;
          if (!renderRoot.isConnected || renderRoot.parentElement !== container) return;
          applyChartHostFit(container, renderRoot, opacity);
        });
      }
      setContainerRenderSpecHash(container, spec);
      if (isCurrentView) renderCurrentExportControls();
      return true;
    } catch (err) {
      if (!isActivePanelRenderToken(container, renderToken)) return false;
      if (mount.parentNode === container) mount.remove();
      const raw = String(err && err.message ? err.message : err || "").trim();
      const firstLine = raw.split("\n")[0] || "unknown_render_error";
      const token = firstLine.length > 140 ? `${firstLine.slice(0, 140)}...` : firstLine;
      if (previousChildren.length === 0) {
        container.innerHTML = `<div class="view-render-error">Render failed: ${escapeHtml(token)}</div>`;
      }
      const panelName = isCurrentView ? "Current visualization" : isPreviewView ? "Preview" : "Panel";
      setStatus(`${panelName} render failed: ${token}`);
      if (isCurrentView) renderCurrentExportControls();
      return false;
    }
  }

  async function renderHistoryThumbnailImpl(container, spec, opts = {}) {
    if (!(container instanceof HTMLElement)) return;
    const renderToken = nextThumbnailRenderToken(container);
    container.innerHTML = "";
    if (!spec) return;
    const frame = document.createElement("div");
    frame.className = "history-thumb-frame";
    container.appendChild(frame);
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.className = "history-thumb-canvas";
    frame.appendChild(thumbCanvas);

    // If the container is being built off-DOM, wait one frame so layout can settle.
    if ((frame.clientWidth <= 2 || frame.clientHeight <= 2) && typeof window !== "undefined") {
      await nextAnimationFrame();
      if (!isActiveThumbnailRenderToken(container, renderToken)) return;
    }
    const targetWidth = Math.max(1, Math.floor(frame.clientWidth || container.clientWidth || 188));
    const targetHeight = Math.max(1, Math.floor(frame.clientHeight || container.clientHeight || 124));
    const fitMode = String(opts && opts.fitMode ? opts.fitMode : "contain").trim().toLowerCase();
    thumbCanvas.width = targetWidth;
    thumbCanvas.height = targetHeight;
    if (fitMode === "fit_height") {
      thumbCanvas.style.width = "auto";
      thumbCanvas.style.height = "100%";
      thumbCanvas.style.maxWidth = "none";
      thumbCanvas.style.maxHeight = "100%";
    } else {
      thumbCanvas.style.width = "100%";
      thumbCanvas.style.height = "auto";
      thumbCanvas.style.maxWidth = "100%";
      thumbCanvas.style.maxHeight = "100%";
    }
    const thumbCtx = thumbCanvas.getContext("2d");
    if (!thumbCtx) {
      container.innerHTML = "<div style='font-size:11px;color:#5f7388;padding:4px'>thumb unavailable</div>";
      return;
    }
    thumbCtx.clearRect(0, 0, targetWidth, targetHeight);
    thumbCtx.fillStyle = "#ffffff";
    thumbCtx.fillRect(0, 0, targetWidth, targetHeight);
    const cacheKey = thumbnailCacheKey(spec, targetWidth, targetHeight, fitMode);
    const cachedCanvas = getCachedThumbnail(cacheKey);
    if (cachedCanvas instanceof HTMLCanvasElement) {
      thumbCtx.drawImage(cachedCanvas, 0, 0, targetWidth, targetHeight);
      if (typeof opts.onRendered === "function") {
        try {
          opts.onRendered();
        } catch (_) {
          // Ignore callback errors.
        }
      }
      return;
    }

    const scratch = document.createElement("div");
    scratch.className = "history-thumb-scratch";
    document.body.appendChild(scratch);

    const thumbnailSpec = cloneSpec(spec);
    let embedded = null;
    try {
      embedded = await vegaEmbed(scratch, thumbnailSpec, {
        actions: false,
        renderer: "canvas",
      });
      if (!isActiveThumbnailRenderToken(container, renderToken)) return;
      const rendered = await embedded.view.toCanvas(1);
      if (!isActiveThumbnailRenderToken(container, renderToken)) return;
      const sourceWidth = Number(rendered && rendered.width ? rendered.width : 0);
      const sourceHeight = Number(rendered && rendered.height ? rendered.height : 0);
      if (sourceWidth > 0 && sourceHeight > 0) {
        const scale =
          fitMode === "fit_height"
            ? targetHeight / sourceHeight
            : fitMode === "cover"
              ? Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight)
              : Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
        const drawWidth = sourceWidth * scale;
        const drawHeight = sourceHeight * scale;
        const offsetX = (targetWidth - drawWidth) / 2;
        const offsetY = (targetHeight - drawHeight) / 2;
        if (!isActiveThumbnailRenderToken(container, renderToken)) return;
        thumbCtx.clearRect(0, 0, targetWidth, targetHeight);
        thumbCtx.fillStyle = "#ffffff";
        thumbCtx.fillRect(0, 0, targetWidth, targetHeight);
        thumbCtx.drawImage(rendered, offsetX, offsetY, drawWidth, drawHeight);
        const cachedFrameCanvas = document.createElement("canvas");
        cachedFrameCanvas.width = targetWidth;
        cachedFrameCanvas.height = targetHeight;
        const cachedCtx = cachedFrameCanvas.getContext("2d");
        if (cachedCtx) {
          cachedCtx.drawImage(thumbCanvas, 0, 0, targetWidth, targetHeight);
          setCachedThumbnail(cacheKey, cachedFrameCanvas);
        }
        if (typeof opts.onRendered === "function") {
          try {
            opts.onRendered();
          } catch (_) {
            // Ignore callback errors.
          }
        }
      }
    } catch (_) {
      if (!isActiveThumbnailRenderToken(container, renderToken)) return;
      container.innerHTML = "<div style='font-size:11px;color:#5f7388;padding:4px'>thumb unavailable</div>";
    } finally {
      if (embedded && embedded.view && typeof embedded.view.finalize === "function") {
        try {
          embedded.view.finalize();
        } catch (_) {
          // Ignore thumbnail cleanup errors.
        }
      }
      scratch.remove();
    }
  }

  async function renderOptionThumbnailImpl(container, spec, opts = {}) {
    if (!(container instanceof HTMLElement)) return false;
    const renderToken = nextThumbnailRenderToken(container);
    const fitMode = String(opts && opts.fitMode ? opts.fitMode : "contain").trim().toLowerCase();
    const optionId = String(opts && opts.optionId ? opts.optionId : "").trim();
    const explicitFallbackSnapshotKey = String(
      opts && typeof opts.fallbackSnapshotKey === "string" ? opts.fallbackSnapshotKey : ""
    ).trim();
    const fallbackCacheKey = explicitFallbackSnapshotKey || (optionId ? `${optionId}|${fitMode}` : "");
    const useLastGoodFallback = !Object.prototype.hasOwnProperty.call(opts || {}, "useLastGoodFallback")
      ? true
      : Boolean(opts.useLastGoodFallback);

    const drawLastGoodSnapshot = () => {
      if (!useLastGoodFallback) return false;
      if (!fallbackCacheKey) return false;
      const snapshot = optionThumbnailLastGoodCanvasByKey.get(fallbackCacheKey);
      if (!(snapshot instanceof HTMLCanvasElement)) return false;
      container.innerHTML = "";
      const frame = document.createElement("div");
      frame.className = "history-thumb-frame";
      container.appendChild(frame);
      const canvas = document.createElement("canvas");
      canvas.className = "history-thumb-canvas";
      frame.appendChild(canvas);
      const targetWidth = Math.max(1, Math.floor(frame.clientWidth || container.clientWidth || 188));
      const targetHeight = Math.max(1, Math.floor(frame.clientHeight || container.clientHeight || 124));
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      applyThumbnailCanvasStyle(canvas, fitMode);
      return drawCanvasFitted(canvas, snapshot, fitMode);
    };

    const previousChildren = Array.from(container.children);
    disconnectThumbnailResizeObserver(container);
    finalizeThumbnailEmbed(container);
    if (!spec) {
      container.innerHTML = "";
      setContainerRenderSpecHash(container, null);
      return drawLastGoodSnapshot();
    }
    const frame = document.createElement("div");
    frame.className = "history-thumb-frame";
    container.appendChild(frame);
    const mount = document.createElement("div");
    mount.className = "chart-render-root";
    mount.style.visibility = "hidden";
    frame.appendChild(mount);
    const removePreviousChildren = () => {
      previousChildren.forEach((node) => {
        if (!(node instanceof Node)) return;
        if (node === frame) return;
        if (node.parentNode === container) node.remove();
      });
    };
    if ((frame.clientWidth <= 2 || frame.clientHeight <= 2) && typeof window !== "undefined") {
      await nextAnimationFrame();
      if (!isActiveThumbnailRenderToken(container, renderToken)) return false;
    }
    try {
      const embedded = await vegaEmbed(mount, cloneSpec(spec), {
        actions: false,
        renderer: "canvas",
      });
      if (!isActiveThumbnailRenderToken(container, renderToken)) {
        if (embedded && embedded.view && typeof embedded.view.finalize === "function") {
          try {
            embedded.view.finalize();
          } catch (_) {
            // Ignore stale thumbnail cleanup failures.
          }
        }
        if (frame.parentNode === container) frame.remove();
        return false;
      }
      liveThumbnailEmbeds.set(container, embedded);
      const applyOptionThumbFit = () => {
        if (!isActiveThumbnailRenderToken(container, renderToken)) return;
        if (!frame.isConnected || frame.firstElementChild !== mount) return;
        return Boolean(applyChartHostFit(frame, mount, 1.0));
      };
      let fitReady = false;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (!isActiveThumbnailRenderToken(container, renderToken)) return false;
        if (!frame.isConnected || frame.firstElementChild !== mount) return false;
        fitReady = Boolean(applyOptionThumbFit());
        if (fitReady) break;
        await nextAnimationFrame();
      }
      if (!fitReady) {
        applyOptionThumbFit();
      }
      mount.style.visibility = "visible";
      removePreviousChildren();
      window.requestAnimationFrame(() => applyOptionThumbFit());
      window.setTimeout(() => applyOptionThumbFit(), 24);
      if (typeof ResizeObserver === "function") {
        const resizeObserver = new ResizeObserver(() => {
          applyOptionThumbFit();
        });
        resizeObserver.observe(container);
        resizeObserver.observe(frame);
        liveThumbnailResizeObservers.set(container, resizeObserver);
      }

      const renderedCanvas = mount.querySelector("canvas");
      if (renderedCanvas instanceof HTMLCanvasElement && fallbackCacheKey) {
        const snapshot = cloneCanvasPixels(renderedCanvas);
        if (snapshot instanceof HTMLCanvasElement) {
          optionThumbnailLastGoodCanvasByKey.set(fallbackCacheKey, snapshot);
        }
      }
      if (typeof opts.onRendered === "function") {
        try {
          opts.onRendered();
        } catch (_) {
          // Ignore callback errors.
        }
      }
      setContainerRenderSpecHash(container, spec);
      return true;
    } catch (_) {
      if (!isActiveThumbnailRenderToken(container, renderToken)) return false;
      finalizeThumbnailEmbed(container);
      if (frame.parentNode === container) frame.remove();
      if (drawLastGoodSnapshot()) {
        setContainerRenderSpecHash(container, null);
        if (typeof opts.onRendered === "function") {
          try {
            opts.onRendered();
          } catch (_) {
            // Ignore callback errors.
          }
        }
        return true;
      }
      if (previousChildren.length === 0) {
        container.innerHTML = "<div style='font-size:11px;color:#5f7388;padding:4px'>thumb unavailable</div>";
      }
      setContainerRenderSpecHash(container, null);
      return false;
    }
  }

  return {
    renderSpecImpl,
    renderHistoryThumbnailImpl,
    renderOptionThumbnailImpl,
  };
}

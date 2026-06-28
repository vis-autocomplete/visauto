export function createHistoryPanelHelpers({
  state,
  el,
  setGhostPanelTitleForHistoryHover,
  prettyHistorySummary,
  historyShortTitle,
  actionRowForHistoryEntry,
  jumpToHistoryIndex,
  renderHistoryThumbnail,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  findOptionById,
  fetchSafeHoverPreviewSpec,
  sanitizePreviewSpecForRender,
  optionDisplaySpec,
  clearGhost,
  previewOpacity,
}) {
function normalizedMode(entry) {
  const token = String((entry && entry.recommendation_mode_snapshot) || "").trim().toLowerCase();
  if (token === "agent") return "agent";
  if (String((entry && entry.event_kind) || "").trim().toLowerCase() === "mark_selection") return "one_step";
  return "one_step";
}

function setHistoryContainerVisible(visible) {
  if (!(el.historyContainer instanceof HTMLElement)) return;
  const historySection = el.historyContainer.closest(".history-row");
  if (historySection instanceof HTMLElement) {
    historySection.hidden = !visible;
    historySection.setAttribute("aria-hidden", visible ? "false" : "true");
  }
  el.historyContainer.hidden = !visible;
  el.historyContainer.setAttribute("aria-hidden", visible ? "false" : "true");
}

function setHistoryHoverMeta(text) {
  if (!(el.historyHoverMeta instanceof HTMLElement)) return;
  const next = String(text || "").trim();
  el.historyHoverMeta.textContent = next;
  el.historyHoverMeta.classList.toggle("is-visible", next.length > 0);
}

function resetHistoryScrubUi() {
  state.historyHoverIndex = null;
  state.historyScrubX = null;
  setHistoryHoverMeta("");
  setGhostPanelTitleForHistoryHover(false);
  if (!(el.historyContainer instanceof HTMLElement)) return;
  el.historyContainer.classList.remove("is-scrubbing");
  const scrubBar = el.historyContainer.querySelector(".history-scrub-bar");
  if (scrubBar instanceof HTMLElement) {
    scrubBar.style.left = "0px";
    scrubBar.style.removeProperty("opacity");
  }
  el.historyContainer.querySelectorAll(".history-item.scrub-hover").forEach((node) => {
    node.classList.remove("scrub-hover");
  });
}

function updateHistoryScrubBarPosition(contentX) {
  if (!(el.historyContainer instanceof HTMLElement)) return;
  const scrubBar = el.historyContainer.querySelector(".history-scrub-bar");
  if (!(scrubBar instanceof HTMLElement)) return;
  // scrubBar is position:absolute inside the scrollable container, so its
  // left offset is relative to the scroll content, not the viewport.
  // Use contentX directly (which already includes scrollLeft).
  scrubBar.style.left = `${Math.max(0, Math.round(contentX))}px`;
}

function nearestHistoryIndexByX(items, contentX) {
  if (!Array.isArray(items) || items.length === 0) return null;
  let nearestIndex = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  items.forEach((item) => {
    if (!(item instanceof HTMLElement)) return;
    const index = Number(item.dataset.historyIndex);
    if (!Number.isFinite(index)) return;
    const center = item.offsetLeft + item.offsetWidth / 2;
    const dist = Math.abs(center - contentX);
    if (dist < nearestDistance) {
      nearestDistance = dist;
      nearestIndex = index;
    }
  });
  return nearestIndex;
}

async function previewHistoryEntry(entry, baseSpec) {
  if (!entry || typeof entry !== "object") return;
  const targetSpec = entry.committed_spec;
  if (!targetSpec || typeof targetSpec !== "object") return;
  state.previewRequestSeq += 1;
  const requestSeq = state.previewRequestSeq;
  await renderSpec(el.ghostView, targetSpec, previewOpacity);
  if (requestSeq !== state.previewRequestSeq) return;
  renderCodeDiff(baseSpec, targetSpec);
}

async function restorePreviewAfterHistoryScrub() {
  if (state.interactionLocked) return;
  const hoveredOptionId = String(state.hoveredOptionId || "").trim();
  if (hoveredOptionId) {
    const option = findOptionById(hoveredOptionId);
    const previewSpec = await fetchSafeHoverPreviewSpec(option);
    if (option && previewSpec) {
      const rendered = await renderSpec(el.ghostView, previewSpec, previewOpacity);
      if (rendered) {
        renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        return;
      }
      const fallback = sanitizePreviewSpecForRender(optionDisplaySpec(option), getDisplayedCurrentSpec());
      if (fallback) {
        const fallbackRendered = await renderSpec(el.ghostView, fallback, previewOpacity);
        if (fallbackRendered) {
          renderCodeDiff(getDisplayedCurrentSpec(), fallback);
          return;
        }
      }
    }
  }
  clearGhost();
}


function renderHistory() {
  if (!(el.historyContainer instanceof HTMLElement)) return;
  setHistoryContainerVisible(true);
  if (!state.state) {
    el.historyContainer.innerHTML = "";
    return;
  }
  resetHistoryScrubUi();
  el.historyContainer.innerHTML = "";
  el.historyContainer.onmousemove = null;
  el.historyContainer.onmouseleave = null;
  el.historyContainer.onscroll = null;
  setGhostPanelTitleForHistoryHover(false);
  const historyEntries = Array.isArray(state.state.history) ? state.state.history.slice() : [];
  if (historyEntries.length === 0) {
    return;
  }

  const fragment = document.createDocumentFragment();
  let renderedItemCount = 0;
  historyEntries.forEach((entry) => {
    if (!entry || typeof entry !== "object") return;
    const historyIndex = Number(entry.history_index);
    if (!Number.isFinite(historyIndex)) return;
    const entryRow = actionRowForHistoryEntry(entry);
    const item = document.createElement("button");
    item.type = "button";
    item.className = "history-item";
    item.classList.add(`row-${entryRow}`);
    item.dataset.historyIndex = String(historyIndex);
    item.dataset.summary = prettyHistorySummary(entry.summary);
    item.setAttribute("aria-label", `History #${historyIndex} ${item.dataset.summary}`);
    if (Number(state.state.history_cursor) === historyIndex) {
      item.classList.add("active");
    }

    const thumb = document.createElement("div");
    thumb.className = "history-thumb";
    thumb.classList.add(`row-${entryRow}`);
    item.appendChild(thumb);

    const caption = document.createElement("div");
    caption.className = "history-caption";
    caption.textContent = historyShortTitle(entry);
    caption.title = prettyHistorySummary(entry.summary || "");

    const mode = normalizedMode(entry);
    const modeIcon = document.createElement("span");
    modeIcon.className = `history-mode-icon ${mode === "agent" ? "is-agent" : "is-human"}`;
    modeIcon.textContent = mode === "agent" ? "🤖" : "🧑";
    modeIcon.title = mode === "agent" ? "Agent mode" : "One-step/manual mode";

    const captionRow = document.createElement("div");
    captionRow.className = "history-caption-row";
    captionRow.appendChild(caption);
    captionRow.appendChild(modeIcon);
    item.appendChild(captionRow);

    item.addEventListener("click", async () => {
      await jumpToHistoryIndex(historyIndex);
    });
    fragment.appendChild(item);
    renderedItemCount += 1;
    void renderHistoryThumbnail(thumb, entry.committed_spec);
  });

  if (renderedItemCount <= 0) {
    return;
  }

  el.historyContainer.appendChild(fragment);
  const scrubBar = document.createElement("div");
  scrubBar.className = "history-scrub-bar";
  scrubBar.setAttribute("aria-hidden", "true");
  el.historyContainer.appendChild(scrubBar);

  const frameNodes = Array.from(el.historyContainer.querySelectorAll(".history-item"));
  const entryByIndex = new Map(historyEntries.map((entry) => [Number(entry.history_index), entry]));

  el.historyContainer.onmousemove = (ev) => {
    if (state.interactionLocked) return;
    if (frameNodes.length === 0) return;
    const rect = el.historyContainer.getBoundingClientRect();
    if (!rect.width) return;
    const pointerX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
    const contentX = pointerX + el.historyContainer.scrollLeft;
    state.historyScrubX = contentX;
    el.historyContainer.classList.add("is-scrubbing");
    updateHistoryScrubBarPosition(contentX);
    const nearestIndex = nearestHistoryIndexByX(frameNodes, contentX);
    if (nearestIndex === null || !Number.isFinite(Number(nearestIndex))) return;
    if (state.historyHoverIndex === nearestIndex) return;

    state.historyHoverIndex = nearestIndex;
    frameNodes.forEach((node) => {
      const nodeIndex = Number(node.dataset.historyIndex);
      node.classList.toggle("scrub-hover", nodeIndex === nearestIndex);
    });
    const hoveredEntry = entryByIndex.get(Number(nearestIndex));
    if (!hoveredEntry) return;
    setGhostPanelTitleForHistoryHover(true);
    setHistoryHoverMeta(`#${hoveredEntry.history_index} ${prettyHistorySummary(hoveredEntry.summary)}`);
    const baseSpec = (state.state && state.state.current_spec) || getDisplayedCurrentSpec();
    void previewHistoryEntry(hoveredEntry, baseSpec);
  };

  el.historyContainer.onmouseleave = () => {
    if (state.historyHoverIndex === null && state.historyScrubX === null) return;
    resetHistoryScrubUi();
    void restorePreviewAfterHistoryScrub();
  };

  el.historyContainer.onscroll = () => {
    if (state.historyScrubX === null) return;
    updateHistoryScrubBarPosition(state.historyScrubX);
  };
}


  return {
    setHistoryHoverMeta,
    resetHistoryScrubUi,
    updateHistoryScrubBarPosition,
    nearestHistoryIndexByX,
    previewHistoryEntry,
    restorePreviewAfterHistoryScrub,
    renderHistory,
  };
}

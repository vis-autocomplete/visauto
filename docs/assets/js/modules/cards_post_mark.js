export function createPostMarkCardsRenderer({
  state,
  el,
  clearOptionLayerSyncState,
  syncActiveScopeOptions,
  normalizeActionRowScope,
  actionRowMeta,
  actionRowLabel,
  getOptionsForScope,
  scoreDescThenIdAsc,
  isOptionPendingStatus,
  actionRowClassForOption,
  computeOptionLayerSyncMeta,
  shouldRenderLayerSyncControls,
  setOptionLayerSyncMode,
  defaultLayerSyncModeForOption,
  actionLabel,
  optionTitle,
  createActionCardIcon,
  createActionChipIcon,
  optionSecondaryLine,
  renderOptionThumbnail,
  optionHasTransformMembers,
  getOptionLayerSyncMode,
  findOptionById,
  updateCardExpandedState,
  fetchPreviewOptionPayload,
  primePreviewOptionPayload,
  previewSpecFromOptionPayload,
  previewTrackSpecWithDefaults,
  sanitizePreviewSpecForRender,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  bindForcefulAccept,
  waitForOptionInputSettled,
  loadOptions,
  canExplicitCommitOptionFromUi,
  applyDefaultRequiredPendingForCommit,
  validateOptionSnapshot,
  unresolvedAllRequiredPendingInputs,
  commitBlockedStatus,
  commitOption,
  fetchSafeHoverPreviewSpec,
  collapseAllPostMarkCards,
  renderCodeCurrent,
  isCardCollapseSuppressed,
  isColorPickerInteractionActive,
  noteColorPickerApplyHoldCardEnter,
  isColorPickerApplyHoldActive,
  isColorPickerApplyHoldArmed,
  clearColorPickerApplyHold,
  clearGhost,
  isCoarsePointerDevice,
  renderGroupedPendingInputs,
  renderAgentMemberPanel,
  shouldRenderPendingInput,
  renderPendingInput,
  toggleTrajectoryStep,
  previewToggleTrajectoryStep,
  setStatus,
  previewOpacity,
  onOptionThumbnailPainted,
}) {
function renderPostMarkCards(template) {
  el.cardsContainer.classList.remove("agent-focus-window");
  el.cardsContainer.classList.remove("agent-mode-active");
  if (!state.selectedMark) {
    clearOptionLayerSyncState();
    if (state.previewThumbnailSpecByOptionId instanceof Map) {
      state.previewThumbnailSpecByOptionId.clear();
    }
    const empty = document.createElement("div");
    empty.className = "cards-empty";
    empty.textContent = "Click + Add layer to open mark recommendations.";
    el.cardsContainer.appendChild(empty);
    return;
  }

  syncActiveScopeOptions();
  const activeScope = normalizeActionRowScope(state.activeActionRowScope);
  const activeRow = actionRowMeta(activeScope).row;
  el.cardsContainer.dataset.activeRow = activeRow;

  const rowError = state.rowErrors[activeScope];
  if (rowError) {
    clearOptionLayerSyncState();
    if (state.previewThumbnailSpecByOptionId instanceof Map) {
      state.previewThumbnailSpecByOptionId.clear();
    }
    const empty = document.createElement("div");
    empty.className = "cards-empty";
    empty.textContent = `${actionRowLabel(activeScope)} row error: ${rowError}`;
    el.cardsContainer.appendChild(empty);
    return;
  }

  const scopedOptions = getOptionsForScope(activeScope);
  if (scopedOptions.length === 0) {
    clearOptionLayerSyncState();
    if (state.previewThumbnailSpecByOptionId instanceof Map) {
      state.previewThumbnailSpecByOptionId.clear();
    }
    const empty = document.createElement("div");
    empty.className = "cards-empty";
    empty.textContent = state.rowLoadingScopes.has(activeScope)
      ? `Loading ${actionRowLabel(activeScope)} cards...`
      : `No ${actionRowLabel(activeScope).toLowerCase()} options available.`;
    el.cardsContainer.appendChild(empty);
    return;
  }

  const rankedOptions = scopedOptions
    .slice()
    .sort(scoreDescThenIdAsc)
    .slice(0, 5);
  const sessionModeToken = String(
    state && state.state && state.state.recommendation_mode
      ? state.state.recommendation_mode
      : ""
  )
    .trim()
    .toLowerCase();
  const agentUiMode = sessionModeToken === "agent";
  el.cardsContainer.classList.toggle("agent-mode-active", agentUiMode);
  const renderedOptionIds = new Set();
  const thumbnailRenderSchedulerByOptionId = new Map();
  const thumbnailPreviewSyncByOptionId = new Map();
  let agentThumbnailResyncRaf = 0;
  let agentThumbnailResyncTimerFast = 0;
  let agentThumbnailResyncTimerSlow = 0;
  const synchronizeAgentThumbnailSizing = () => {
    if (!agentUiMode) return;
    const cards = Array.from(el.cardsContainer.querySelectorAll(".option-card.post-mark-card.agent-mode-card"));
    cards.forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      const optionId = String(card.dataset.optionId || "").trim();
      if (!optionId) return;
      const thumb = card.querySelector(".option-card-thumb");
      if (!(thumb instanceof HTMLElement)) return;
      const frame = thumb.querySelector(".history-thumb-frame");
      const host = frame instanceof HTMLElement ? frame : thumb;
      const targetWidth = Math.max(1, Math.floor(host.clientWidth || thumb.clientWidth || 0));
      const targetHeight = Math.max(1, Math.floor(host.clientHeight || thumb.clientHeight || 0));
      if (targetWidth <= 1 || targetHeight <= 1) return;
      const canvas = host.querySelector("canvas.history-thumb-canvas, .chart-render-root canvas, canvas");
      const canvasWidth = canvas instanceof HTMLCanvasElement
        ? Math.max(0, Math.floor(canvas.clientWidth || canvas.width || 0))
        : 0;
      const canvasHeight = canvas instanceof HTMLCanvasElement
        ? Math.max(0, Math.floor(canvas.clientHeight || canvas.height || 0))
        : 0;
      if (canvasWidth > 0 && canvasHeight > 0 && Math.abs(canvasWidth - targetWidth) <= 2 && Math.abs(canvasHeight - targetHeight) <= 2) {
        return;
      }
      const latest = findOptionById(optionId, activeScope) || rankedOptions.find((item) => String(item && item.option_id ? item.option_id : "") === optionId);
      const rememberedPreviewSpec = getPreviewThumbnailSpec(optionId);
      const shouldPreservePreview =
        rememberedPreviewSpec &&
        (String(state.hoveredOptionId || "").trim() === optionId ||
          String(state.expandedOptionId || "").trim() === optionId ||
          isChipHoverSessionActiveForOption(optionId) ||
          isAgentInteractionActive(optionId));
      const syncPreview = thumbnailPreviewSyncByOptionId.get(optionId);
      if (shouldPreservePreview && typeof syncPreview === "function") {
        void syncPreview(rememberedPreviewSpec, latest || null, {
          useLastGoodFallback: false,
          fallbackSnapshotKey: `${optionId}|fit_height|preview_lock`,
        });
        return;
      }
      const scheduleRender = thumbnailRenderSchedulerByOptionId.get(optionId);
      if (typeof scheduleRender === "function") {
        scheduleRender(latest || null);
      }
    });
  };
  const scheduleAgentThumbnailResync = () => {
    if (!agentUiMode) return;
    if (agentThumbnailResyncRaf) {
      window.cancelAnimationFrame(agentThumbnailResyncRaf);
    }
    agentThumbnailResyncRaf = window.requestAnimationFrame(() => {
      agentThumbnailResyncRaf = 0;
      synchronizeAgentThumbnailSizing();
    });
    if (agentThumbnailResyncTimerFast) {
      window.clearTimeout(agentThumbnailResyncTimerFast);
    }
    if (agentThumbnailResyncTimerSlow) {
      window.clearTimeout(agentThumbnailResyncTimerSlow);
    }
    agentThumbnailResyncTimerFast = window.setTimeout(() => {
      agentThumbnailResyncTimerFast = 0;
      synchronizeAgentThumbnailSizing();
    }, 64);
    agentThumbnailResyncTimerSlow = window.setTimeout(() => {
      agentThumbnailResyncTimerSlow = 0;
      synchronizeAgentThumbnailSizing();
    }, 192);
  };
  const expandedOptionId = state.expandedOptionId ? String(state.expandedOptionId) : null;
  const cssEscapeAttrToken = (rawToken) => {
    const token = String(rawToken || "");
    if (typeof CSS !== "undefined" && CSS && typeof CSS.escape === "function") {
      return CSS.escape(token);
    }
    return token.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  };
  const optionCardNode = (optionToken) => {
    if (!(el.cardsContainer instanceof HTMLElement)) return null;
    const token = String(optionToken || "").trim();
    if (!token) return null;
    const escapedToken = cssEscapeAttrToken(token);
    const node = el.cardsContainer.querySelector(
      `.option-card.post-mark-card[data-option-id="${escapedToken}"]`
    );
    return node instanceof HTMLElement ? node : null;
  };
  const isOptionCardHovered = (optionToken) => {
    const cardNode = optionCardNode(optionToken);
    return cardNode instanceof HTMLElement ? cardNode.matches(":hover") : false;
  };
  const relatedTargetOptionId = (relatedTarget) => {
    if (!(relatedTarget instanceof Element)) return "";
    const relatedCard = relatedTarget.closest(".option-card.post-mark-card");
    if (!(relatedCard instanceof HTMLElement)) return "";
    return String(relatedCard.dataset.optionId || "").trim();
  };
  const isOptionHoverContextActive = (optionToken) => {
    const token = String(optionToken || "").trim();
    if (!token) return false;
    if (isOptionCardHovered(token)) return true;
    const hostHovered = el.cardsContainer instanceof HTMLElement ? el.cardsContainer.matches(":hover") : false;
    const hoveredToken = String(state.hoveredOptionId || "").trim();
    const ownerToken = String(state.agentInteractionOwnerOptionId || "").trim();
    if (hostHovered && (hoveredToken === token || ownerToken === token)) return true;
    if (isCardCollapseSuppressed() && (hoveredToken === token || ownerToken === token)) return true;
    return false;
  };
  const applyAgentFocusWindow = (focusOptionRef = null) => {
    const cards = Array.from(el.cardsContainer.querySelectorAll(".option-card.post-mark-card"));
    cards.forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      card.classList.remove("window-visible", "window-hidden", "window-hovered");
      card.style.setProperty("--agent-expand-bias", "0px");
      card.style.removeProperty("flex");
      card.style.removeProperty("max-width");
      card.style.removeProperty("min-width");
    });
    const focusToken =
      focusOptionRef instanceof HTMLElement
        ? String(focusOptionRef.dataset.optionId || "").trim()
        : String(focusOptionRef || "").trim();
    if (focusToken) {
      const focusedCard = cards.find((card) => String(card.dataset.optionId || "").trim() === focusToken);
      if (focusedCard instanceof HTMLElement) {
        focusedCard.classList.add("window-hovered");
      }
    }
    el.cardsContainer.classList.remove("agent-focus-window");
  };
  const activeMemberByOption = state.agentActiveMemberByOptionId instanceof Map
    ? state.agentActiveMemberByOptionId
    : (state.agentActiveMemberByOptionId = new Map());
  const hoveredMemberByOption = state.agentHoveredMemberByOptionId instanceof Map
    ? state.agentHoveredMemberByOptionId
    : (state.agentHoveredMemberByOptionId = new Map());
  const pinnedMemberByOption = state.agentPinnedMemberByOptionId instanceof Map
    ? state.agentPinnedMemberByOptionId
    : (state.agentPinnedMemberByOptionId = new Map());
  const panelHoverByOption = state.agentPanelHoverByOptionId instanceof Map
    ? state.agentPanelHoverByOptionId
    : (state.agentPanelHoverByOptionId = new Map());
  const stepToggleLocks = state.agentStepToggleLocks instanceof Set
    ? state.agentStepToggleLocks
    : (state.agentStepToggleLocks = new Set());
  const chipHoverSessionByOption = state.agentChipHoverSessionByOptionId instanceof Map
    ? state.agentChipHoverSessionByOptionId
    : (state.agentChipHoverSessionByOptionId = new Map());
  const chipHoverReadyAtByOption = state.agentChipHoverReadyAtByOptionId instanceof Map
    ? state.agentChipHoverReadyAtByOptionId
    : (state.agentChipHoverReadyAtByOptionId = new Map());
  const pendingResolveOptionIds = state.agentPendingResolveOptionIds instanceof Set
    ? state.agentPendingResolveOptionIds
    : (state.agentPendingResolveOptionIds = new Set());
  const previewThumbnailSpecByOption = state.previewThumbnailSpecByOptionId instanceof Map
    ? state.previewThumbnailSpecByOptionId
    : (state.previewThumbnailSpecByOptionId = new Map());
  const clonePreviewValue = (value) => {
    if (!value || typeof value !== "object") return null;
    if (typeof structuredClone === "function") {
      try {
        return structuredClone(value);
      } catch (_) {
        // Fall through to JSON clone.
      }
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_) {
      return value;
    }
  };
  const setPreviewThumbnailSpec = (optionToken, spec) => {
    const token = String(optionToken || "").trim();
    if (!token) return;
    const cloned = clonePreviewValue(spec);
    if (!cloned || typeof cloned !== "object") return;
    const latestOption = findOptionById(token) || option;
    previewThumbnailSpecByOption.set(token, {
      displaySpecHash: canonicalDisplaySpecHash(latestOption || option),
      spec: cloned,
    });
  };
  const getPreviewThumbnailSpec = (optionToken, expectedDisplaySpecHash = "") => {
    const token = String(optionToken || "").trim();
    if (!token) return null;
    const cached = previewThumbnailSpecByOption.get(token);
    if (!cached || typeof cached !== "object") return null;
    const expectedHash = String(expectedDisplaySpecHash || "").trim();
    const cachedHash = String(cached.displaySpecHash || "").trim();
    if (expectedHash && cachedHash && expectedHash !== cachedHash) return null;
    const spec = cached.spec && typeof cached.spec === "object" ? cached.spec : null;
    if (spec) return clonePreviewValue(spec);
    if (cachedHash && expectedHash && cachedHash !== expectedHash) return null;
    return (!cached.displaySpecHash && !cached.spec) ? clonePreviewValue(cached) : null;
  };
  const clearPreviewThumbnailSpec = (optionToken = null) => {
    const token = String(optionToken || "").trim();
    if (!token) {
      previewThumbnailSpecByOption.clear();
      return;
    }
    previewThumbnailSpecByOption.delete(token);
  };
  const stableRenderHash = (value) => {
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
  };
  const stableSerialize = (value) => {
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
  };
  const specRenderHashToken = (spec) => {
    if (!spec || typeof spec !== "object") return "";
    try {
      return stableRenderHash(stableSerialize(spec));
    } catch (_) {
      return "";
    }
  };
  const stampRenderHashToken = (node, spec) => {
    if (!(node instanceof HTMLElement)) return;
    const token = specRenderHashToken(spec);
    if (!token) {
      node.removeAttribute("data-render-spec-hash");
      return;
    }
    node.setAttribute("data-render-spec-hash", token);
  };
  const stampGhostPreviewToken = (optionToken, spec) => {
    if (!(el.ghostView instanceof HTMLElement)) return;
    const token = String(optionToken || "").trim();
    if (!token) {
      el.ghostView.removeAttribute("data-preview-option-id");
      stampRenderHashToken(el.ghostView, null);
      return;
    }
    el.ghostView.setAttribute("data-preview-option-id", token);
    stampRenderHashToken(el.ghostView, spec);
  };
  const setAgentInteractionOwner = (optionToken) => {
    const token = String(optionToken || "").trim();
    state.agentInteractionOwnerOptionId = token || null;
  };
  const getAgentInteractionOwner = () => String(state.agentInteractionOwnerOptionId || "").trim();
  const clearAgentInteractionOwner = (optionToken = null) => {
    const token = String(optionToken || "").trim();
    const currentOwner = getAgentInteractionOwner();
    if (token && currentOwner && currentOwner !== token) return;
    state.agentInteractionOwnerOptionId = null;
  };
  const setAgentInteractionHold = (optionToken) => {
    const token = String(optionToken || "").trim();
    if (!token) return;
    setAgentInteractionOwner(token);
  };
  const isAgentInteractionActive = (optionToken) =>
    String(optionToken || "").trim() !== "" &&
    getAgentInteractionOwner() === String(optionToken || "").trim();
  const activeAgentInteractionOptionId = (preferred = []) => {
    const owner = getAgentInteractionOwner();
    if (!owner) return null;
    void preferred;
    return owner;
  };
  const isChipHoverSessionActiveForOption = (optionToken) => {
    const token = String(optionToken || "").trim();
    if (!token) return false;
    return Number(chipHoverSessionByOption.get(token) || 0) > 0;
  };
  const clearChipHoverSessionForOption = (optionToken) => {
    const token = String(optionToken || "").trim();
    if (!token) return;
    chipHoverSessionByOption.delete(token);
  };
  if (!agentUiMode) {
    activeMemberByOption.clear();
    hoveredMemberByOption.clear();
    pinnedMemberByOption.clear();
    panelHoverByOption.clear();
    stepToggleLocks.clear();
    chipHoverSessionByOption.clear();
    chipHoverReadyAtByOption.clear();
    pendingResolveOptionIds.clear();
    clearAgentInteractionOwner();
  }

  rankedOptions.forEach((option, idx) => {
    const node = template.content.firstElementChild.cloneNode(true);
    const optionId = String(option.option_id || "");
    const optionScope = activeScope;
    const optionStatus = String(option.status || "");
    const planningMode = String(option.planning_mode || "").trim().toLowerCase();
    const isAgentPlannedOption = agentUiMode || planningMode === "agent";
    const pendingOption = isOptionPendingStatus(optionStatus);
    node.dataset.optionId = optionId;
    node.dataset.optionStatus = optionStatus;
    node.dataset.planningMode = isAgentPlannedOption ? "agent" : "one_step";
    node.classList.add("clickable-card");
    node.classList.add("post-mark-card");
    if (isAgentPlannedOption) node.classList.add("agent-mode-card");
    node.classList.add(actionRowClassForOption(option));
    if (pendingOption) node.classList.add("is-pending");
    node.classList.add(idx === 0 ? "rank-primary" : idx === 1 ? "rank-secondary" : "rank-muted");
    const allowExpandedWhilePending = isAgentPlannedOption;
    const initiallyExpanded =
      Boolean(expandedOptionId) &&
      optionId === expandedOptionId &&
      (allowExpandedWhilePending || !pendingOption);
    if (initiallyExpanded) {
      node.classList.add("is-expanded");
      node.setAttribute("aria-expanded", "true");
    } else {
      node.setAttribute("aria-expanded", "false");
    }
    const title = node.querySelector(".card-title");
    const header = node.querySelector(".card-header");
    const badge = node.querySelector(".badge");
    const error = node.querySelector(".error");
    const pendingBox = node.querySelector(".pending-inputs");
    const commitBtn = node.querySelector(".commit-btn");
    const actions = node.querySelector(".card-actions");
    const layerSyncMeta = computeOptionLayerSyncMeta(option);
    const showLayerSyncControls = shouldRenderLayerSyncControls(option, layerSyncMeta);
    state.optionLayerSyncMeta.set(optionId, layerSyncMeta);
    if (showLayerSyncControls) {
      if (!state.optionLayerSyncMode.has(optionId)) {
        setOptionLayerSyncMode(optionId, defaultLayerSyncModeForOption(option));
      }
    } else {
      state.optionLayerSyncMode.delete(optionId);
    }

    const optionTitleText = isAgentPlannedOption
      ? `Agent suggestion #${idx + 1}`
      : optionTitle(option);
    const primaryActionId = (() => {
      const members = Array.isArray(option && option.members) ? option.members : [];
      const firstMember = String(members[0] || "").trim();
      if (firstMember) return firstMember;
      return String(option && option.action_unit_id ? option.action_unit_id : "").trim();
    })();
    const rowGroupHint = String(option && option.action_row ? option.action_row : activeRow)
      .trim()
      .toLowerCase();
    if (
      !isAgentPlannedOption &&
      header instanceof HTMLElement &&
      title instanceof HTMLElement &&
      typeof createActionCardIcon === "function"
    ) {
      const titleWrap = document.createElement("div");
      titleWrap.className = "action-card-title-wrap";
      titleWrap.appendChild(createActionCardIcon(primaryActionId, { rowGroupHint }));
      titleWrap.appendChild(title);
      header.insertBefore(titleWrap, header.firstChild);
    }
    title.textContent = optionTitleText;
    const cardBody = node.querySelector(".card-body");
    const thumb = document.createElement("div");
    thumb.className = "option-card-thumb";
    if (cardBody && cardBody.parentNode === node) {
      node.insertBefore(thumb, cardBody);
    } else {
      node.appendChild(thumb);
    }
    const normalizeLayerSyncModeToken = (rawMode) =>
      String(rawMode || "").trim().toLowerCase() === "sync" ? "sync" : "not_sync";
    let thumbnailRenderSeq = 0;
    const renderCardThumbnail = async (sourceOption = option, modeOverride = null) => {
      const renderSeq = ++thumbnailRenderSeq;
      const latestForThumbnail = findOptionById(optionId, optionScope);
      // Skip stale card renders; stale option ids can produce preview-option 404 churn.
      if (!latestForThumbnail || typeof latestForThumbnail !== "object") return;
      const optionToken = String(optionId || "").trim();
      const displaySpecHash = canonicalDisplaySpecHash(latestForThumbnail);
      const rememberedPreviewSpec = getPreviewThumbnailSpec(optionToken, displaySpecHash);
      const preserveRememberedPreview =
        rememberedPreviewSpec &&
        (String(state.hoveredOptionId || "").trim() === optionToken ||
          String(state.expandedOptionId || "").trim() === optionToken ||
          isChipHoverSessionActiveForOption(optionToken) ||
          isAgentInteractionActive(optionToken));
      if (rememberedPreviewSpec && !preserveRememberedPreview) {
        clearPreviewThumbnailSpec(optionToken);
      }
      const resolvedMode = normalizeLayerSyncModeToken(
        modeOverride === null || modeOverride === undefined
          ? getOptionLayerSyncMode(optionId)
          : modeOverride
      );
      const fallbackSpec = optionDisplaySpec(latestForThumbnail);
      const canonicalServerSpec = canonicalOptionSpec(latestForThumbnail) || fallbackSpec;
      const hasExplicitModeOverride = modeOverride !== null && modeOverride !== undefined;
      const defaultMode = normalizeLayerSyncModeToken(defaultLayerSyncModeForOption(latestForThumbnail));
      const usingDefaultMode = !hasExplicitModeOverride && resolvedMode === defaultMode;

      let canonicalSpec = null;
      let sanitizeFallback = canonicalServerSpec || fallbackSpec;

      if (preserveRememberedPreview) {
        canonicalSpec = rememberedPreviewSpec;
        sanitizeFallback = rememberedPreviewSpec;
      } else if (usingDefaultMode && canonicalServerSpec && typeof canonicalServerSpec === "object") {
        // Keep thumbnails deterministic with hover preview by defaulting to the
        // server-canonical display bundle whenever possible.
        canonicalSpec = canonicalServerSpec;
      } else {
        try {
          const payloadBundle = await fetchPreviewOptionPayload(latestForThumbnail, optionScope, resolvedMode);
          if (renderSeq !== thumbnailRenderSeq || !thumb.isConnected) return;
          const payloadSpec = previewSpecFromOptionPayload(latestForThumbnail, payloadBundle, resolvedMode);
          if (payloadSpec && typeof payloadSpec === "object") {
            canonicalSpec = payloadSpec;
            sanitizeFallback = payloadSpec;
          }
        } catch (_) {
          // Fall through to local composition fallback.
        }
      }

      if (!canonicalSpec) {
        const previewTrackSpec =
          previewTrackSpecWithDefaults(latestForThumbnail) ||
          (latestForThumbnail && latestForThumbnail.final_spec && typeof latestForThumbnail.final_spec === "object"
            ? latestForThumbnail.final_spec
            : null);
        const modeAwareDisplaySpec =
          previewTrackSpec && typeof previewTrackSpec === "object"
            ? buildDisplayPreviewWithLayerSync(latestForThumbnail, previewTrackSpec, resolvedMode)
            : null;
        canonicalSpec = modeAwareDisplaySpec || canonicalServerSpec || fallbackSpec;
        sanitizeFallback = modeAwareDisplaySpec || canonicalServerSpec || fallbackSpec || canonicalSpec;
      }

      if (isStaleRenderPayload(optionId, displaySpecHash)) return;
      if (renderSeq !== thumbnailRenderSeq || !thumb.isConnected) return;
      const safeThumbnailSpec = sanitizePreviewSpecForRender(
        canonicalSpec,
        sanitizeFallback || canonicalSpec
      );
      if (!safeThumbnailSpec) {
        thumb.innerHTML = "";
        return;
      }
      await renderOptionThumbnail(thumb, safeThumbnailSpec, {
        fitMode: "fit_height",
        optionId,
        displaySpecHash,
        fallbackSnapshotKey: `${optionId}|fit_height|${displaySpecHash || "nohash"}`,
        useLastGoodFallback: true,
      });
      if (renderSeq !== thumbnailRenderSeq || !thumb.isConnected) return;
      if (typeof onOptionThumbnailPainted === "function") {
        onOptionThumbnailPainted({
          optionId,
          optionScope,
          planningMode: isAgentPlannedOption ? "agent" : "one_step",
          thumb,
        });
      }
    };
    let thumbnailRenderRaf = 0;
    const scheduleCardThumbnailRender = (sourceOption = option, modeOverride = null) => {
      if (thumbnailRenderRaf) {
        window.cancelAnimationFrame(thumbnailRenderRaf);
      }
      thumbnailRenderRaf = window.requestAnimationFrame(() => {
        thumbnailRenderRaf = 0;
        if (!thumb.isConnected) return;
        void renderCardThumbnail(sourceOption, modeOverride);
      });
    };
    const syncCardThumbnailWithPreview = async (previewSpec, source = null, renderOpts = {}) => {
      if (!thumb.isConnected) return false;
      const latestOption = findOptionById(optionId, optionScope) || source || option;
      const fallbackSpec =
        optionDisplaySpec(latestOption) ||
        optionDisplaySpec(option) ||
        previewSpec;
      const safeThumbnailSpec = sanitizePreviewSpecForRender(previewSpec, fallbackSpec);
      if (!safeThumbnailSpec) {
        clearPreviewThumbnailSpec(optionId);
        return false;
      }
      const renderSeq = ++thumbnailRenderSeq;
      const displaySpecHash = canonicalDisplaySpecHash(latestOption || option);
      const fallbackSnapshotKey = String(
        renderOpts && renderOpts.fallbackSnapshotKey
          ? renderOpts.fallbackSnapshotKey
          : `${optionId}|fit_height|${displaySpecHash || "nohash"}`
      ).trim();
      const useLastGoodFallback = !Object.prototype.hasOwnProperty.call(renderOpts || {}, "useLastGoodFallback")
        ? false
        : Boolean(renderOpts.useLastGoodFallback);
      try {
        await renderOptionThumbnail(thumb, safeThumbnailSpec, {
          fitMode: "fit_height",
          optionId,
          displaySpecHash,
          fallbackSnapshotKey,
          useLastGoodFallback,
        });
      } catch (_) {
        return false;
      }
      if (renderSeq !== thumbnailRenderSeq || !thumb.isConnected) return false;
      stampRenderHashToken(thumb, safeThumbnailSpec);
      setPreviewThumbnailSpec(optionId, safeThumbnailSpec);
      if (typeof onOptionThumbnailPainted === "function") {
        onOptionThumbnailPainted({
          optionId,
          optionScope,
          planningMode: isAgentPlannedOption ? "agent" : "one_step",
          thumb,
        });
      }
      return true;
    };
    const renderThumbnailPreviewForSpec = async (previewSpec, source = null, renderOpts = {}) =>
      syncCardThumbnailWithPreview(previewSpec, source, renderOpts);
    const isActivePreviewRequest = (requestSeq, optionToken = optionId) => {
      const token = String(optionToken || "").trim();
      if (!token) return false;
      if (Number(requestSeq) !== Number(state.previewRequestSeq || 0)) return false;
      if (state.interactionLocked) return false;
      return String(state.hoveredOptionId || "").trim() === token;
    };
    const ensureGhostPreviewForSpec = async (previewSpec, optionToken, requestSeq = null) => {
      const token = String(optionToken || "").trim();
      if (!token) return false;
      const safePreviewSpec = sanitizePreviewSpecForRender(
        previewSpec,
        optionDisplaySpec(findOptionById(token, optionScope) || option) || previewSpec
      );
      if (!safePreviewSpec) return false;
      if (requestSeq !== null && !isActivePreviewRequest(requestSeq, token)) return false;
      const rendered = await renderSpec(el.ghostView, safePreviewSpec, previewOpacity);
      if (!rendered) return false;
      if (requestSeq !== null && !isActivePreviewRequest(requestSeq, token)) return false;
      stampGhostPreviewToken(token, safePreviewSpec);
      return true;
    };
    let previewPayloadPrimeRaf = 0;
    let defaultPreviewPayloadPrimed = false;
    const scheduleCardPreviewPayloadPrime = (modeOverride = null) => {
      if (!agentUiMode) return;
      if (typeof primePreviewOptionPayload !== "function") return;
      const hasModeOverride = modeOverride !== null && modeOverride !== undefined;
      if (!hasModeOverride && defaultPreviewPayloadPrimed) return;
      if (!hasModeOverride) {
        defaultPreviewPayloadPrimed = true;
      }
      if (previewPayloadPrimeRaf) {
        window.cancelAnimationFrame(previewPayloadPrimeRaf);
      }
      previewPayloadPrimeRaf = window.requestAnimationFrame(() => {
        previewPayloadPrimeRaf = 0;
        const latestForPrime = findOptionById(optionId, optionScope) || option;
        if (!latestForPrime || typeof latestForPrime !== "object") return;
        const resolvedMode = normalizeLayerSyncModeToken(
          hasModeOverride ? modeOverride : getOptionLayerSyncMode(optionId)
        );
        void primePreviewOptionPayload(latestForPrime, optionScope, resolvedMode);
      });
    };
    thumbnailRenderSchedulerByOptionId.set(optionId, scheduleCardThumbnailRender);
    thumbnailPreviewSyncByOptionId.set(
      optionId,
      async (previewSpec, source = null, renderOpts = {}) =>
        syncCardThumbnailWithPreview(previewSpec, source, renderOpts)
    );
    const secondary = optionSecondaryLine(option);
    if (secondary && cardBody && cardBody.parentNode === node) {
      const secondaryMeta = document.createElement("div");
      secondaryMeta.className = "option-secondary-meta";
      secondaryMeta.textContent = secondary;
      node.insertBefore(secondaryMeta, cardBody);
    }
    const showAcceptButton = !pendingOption && Boolean(option.final_spec);
    let acceptBtn = null;
    if (showAcceptButton && header instanceof HTMLElement) {
      const headerActions = document.createElement("div");
      headerActions.className = "card-header-actions";
      acceptBtn = document.createElement("button");
      acceptBtn.type = "button";
      acceptBtn.className = "accept-btn";
      acceptBtn.setAttribute("aria-label", `Accept option ${idx + 1}`);
      acceptBtn.innerHTML = `<span class="accept-icon">✓</span><span class="accept-label">Accept</span>`;
      headerActions.appendChild(acceptBtn);
      header.appendChild(headerActions);
    }
    badge.className = "badge is-hidden";
    badge.textContent = "";
    error.textContent =
      option.error_summary ||
      (optionStatus === "fallback"
        ? "Deterministic fallback was used to preserve a valid chart."
        : option.validity && option.validity.errors
          ? option.validity.errors.slice(0, 2).join(" | ")
          : "");

    const deriveAgentMemberList = (sourceOption) => {
      const explicitMembers = Array.isArray(sourceOption && sourceOption.members)
        ? sourceOption.members.map((item) => String(item || "").trim()).filter(Boolean)
        : [];
      if (explicitMembers.length > 0) return explicitMembers;
      const fallbackActionId = String(sourceOption && sourceOption.action_unit_id ? sourceOption.action_unit_id : "").trim();
      if (fallbackActionId) return [fallbackActionId];
      return [];
    };
    let endActiveChipHoverSession = () => {};

    const renderAgentGroupedInputs = (sourceOption = option) => {
      pendingBox.innerHTML = "";
      pendingBox.classList.add("agent-group-pending");
      let chipHoverIntentTimer = 0;
      let panelLayoutRaf = 0;
      let lastPanelSignature = "";
      const clearChipHoverIntentTimer = () => {
        if (!chipHoverIntentTimer) return;
        window.clearTimeout(chipHoverIntentTimer);
        chipHoverIntentTimer = 0;
      };
      const schedulePanelLayoutReflow = () => {
        if (panelLayoutRaf) {
          window.cancelAnimationFrame(panelLayoutRaf);
        }
        panelLayoutRaf = window.requestAnimationFrame(() => {
          panelLayoutRaf = 0;
          if (!(node instanceof HTMLElement) || !node.isConnected) return;
          const lockedToken = activeAgentInteractionOptionId([
            state.expandedOptionId,
            state.hoveredOptionId,
            token,
          ]);
          if (lockedToken && lockedToken !== token) return;
          if (String(state.expandedOptionId || "") !== optionId) {
            updateCardExpandedState(optionId, { allowAgentDefault: false });
            return;
          }
          updateCardExpandedState(optionId, { allowAgentDefault: false });
        });
      };
      const explicitMembers = Array.isArray(sourceOption && sourceOption.members)
        ? sourceOption.members.map((item) => String(item || "").trim()).filter(Boolean)
        : [];
      const members = explicitMembers.length > 0 ? explicitMembers : deriveAgentMemberList(sourceOption);
      const supportsStepToggle = explicitMembers.length > 0;
      const disabledIndices = new Set(
        (supportsStepToggle && Array.isArray(sourceOption && sourceOption.disabled_step_indices) ? sourceOption.disabled_step_indices : [])
          .map((index) => Number(index))
          .filter((index) => Number.isInteger(index) && index >= 0)
      );
      const rail = document.createElement("div");
      rail.className = "agent-action-rail";
      const panelHost = document.createElement("div");
      panelHost.className = "agent-member-panel-host";
      pendingBox.appendChild(rail);
      pendingBox.appendChild(panelHost);
      if (members.length === 0) {
        const empty = document.createElement("div");
        empty.className = "member-no-input";
        empty.textContent = "No trajectory steps.";
        panelHost.appendChild(empty);
        return;
      }

      const normalizeMember = (value) => String(value || "").trim();
      const resolveStepIndexForMember = (optionLike, fallbackIndex, memberToken) => {
        const fallback = Number(fallbackIndex);
        const canonicalMember = normalizeMember(memberToken);
        if (!optionLike || typeof optionLike !== "object") return Number.isInteger(fallback) ? fallback : -1;
        const latestMembers = Array.isArray(optionLike.members)
          ? optionLike.members.map((item) => normalizeMember(item))
          : [];
        if (!latestMembers.length) return Number.isInteger(fallback) ? fallback : -1;
        if (canonicalMember) {
          const exactIndex = latestMembers.findIndex((item) => item === canonicalMember);
          if (exactIndex >= 0) return exactIndex;
        }
        if (Number.isInteger(fallback) && fallback >= 0 && fallback < latestMembers.length) return fallback;
        return -1;
      };
      const findNearestEnabledMember = (memberToken) => {
        const normalized = normalizeMember(memberToken);
        const anchor = members.findIndex((member) => normalizeMember(member) === normalized);
        if (anchor < 0 || (anchor >= 0 && !disabledIndices.has(anchor))) {
          return anchor >= 0 ? normalizeMember(members[anchor]) : null;
        }
        for (let offset = 1; offset < members.length; offset += 1) {
          const left = anchor - offset;
          if (left >= 0 && !disabledIndices.has(left)) return normalizeMember(members[left]);
          const right = anchor + offset;
          if (right < members.length && !disabledIndices.has(right)) return normalizeMember(members[right]);
        }
        return null;
      };
      const token = optionId;
      const pinnedMember = normalizeMember(pinnedMemberByOption.get(token));
      const hoveredMember = normalizeMember(hoveredMemberByOption.get(token));
      const activeMember = normalizeMember(activeMemberByOption.get(token));
      if (pinnedMember && !members.some((member) => normalizeMember(member) === pinnedMember)) {
        pinnedMemberByOption.delete(token);
      }
      if (hoveredMember && !members.some((member) => normalizeMember(member) === hoveredMember)) {
        hoveredMemberByOption.delete(token);
      }
      if (activeMember && !members.some((member) => normalizeMember(member) === activeMember)) {
        activeMemberByOption.delete(token);
      }
      const isHoveredOption = String(state.hoveredOptionId || "").trim() === token;
      const isExpandedOption = String(state.expandedOptionId || "").trim() === token;
      const shouldPreserveActiveMember =
        Boolean(normalizeMember(pinnedMemberByOption.get(token))) ||
        Boolean(normalizeMember(hoveredMemberByOption.get(token))) ||
        Boolean(panelHoverByOption.get(token)) ||
        pendingResolveOptionIds.has(token) ||
        isAgentInteractionActive(token) ||
        isHoveredOption ||
        isExpandedOption;
      if (!shouldPreserveActiveMember) {
        activeMemberByOption.delete(token);
      }
      const selectRenderableMember = () => {
        const pinnedToken = normalizeMember(pinnedMemberByOption.get(token));
        const hoveredToken = normalizeMember(hoveredMemberByOption.get(token));
        const activeToken = normalizeMember(activeMemberByOption.get(token));
        const ordered = [pinnedToken, hoveredToken, activeToken];
        for (const memberToken of ordered) {
          if (!memberToken) continue;
          const fallback = findNearestEnabledMember(memberToken);
          if (fallback) {
            if (memberToken === pinnedToken && fallback !== memberToken) {
              pinnedMemberByOption.set(token, fallback);
            }
            if (memberToken === hoveredToken && fallback !== memberToken) {
              hoveredMemberByOption.set(token, fallback);
            }
            return fallback;
          }
        }
        return null;
      };

      const renderActivePanel = () => {
        const selectedMember = selectRenderableMember();
        const pinnedToken = normalizeMember(pinnedMemberByOption.get(token));
        const hoveredToken = normalizeMember(hoveredMemberByOption.get(token));
        const panelHovered = Boolean(panelHoverByOption.get(token));
        const pinned = Boolean(pinnedToken);
        const active = Boolean(selectedMember);
        rail.querySelectorAll(".agent-action-chip").forEach((chipNode) => {
          if (!(chipNode instanceof HTMLElement)) return;
          const memberToken = normalizeMember(chipNode.dataset.member || "");
          chipNode.classList.toggle("is-active", active && memberToken === selectedMember);
        });
        if (!active) {
          panelHost.innerHTML = "";
          const hint = document.createElement("div");
          hint.className = "member-no-input";
          hint.textContent = disabledIndices.size >= members.length
            ? "All steps are disabled."
            : "Hover a chip to edit this step.";
          panelHost.appendChild(hint);
          node.classList.remove("agent-member-open");
          const panelSignature = "inactive";
          if (panelSignature !== lastPanelSignature) {
            lastPanelSignature = panelSignature;
            schedulePanelLayoutReflow();
          }
          return;
        }
        const memberIndex = members.findIndex((member) => normalizeMember(member) === selectedMember);
        const enabled = memberIndex >= 0 ? !disabledIndices.has(memberIndex) : true;
        const latestOption = findOptionById(optionId, optionScope) || sourceOption || option;
        renderAgentMemberPanel(latestOption, selectedMember, panelHost, optionScope, {
          memberIndex,
          enabled,
        });
        const keepOpen =
          pinned ||
          panelHovered ||
          Boolean(hoveredToken) ||
          pendingResolveOptionIds.has(token) ||
          isAgentInteractionActive(token);
        node.classList.toggle("agent-member-open", keepOpen);
        activeMemberByOption.set(token, selectedMember);
        if (keepOpen && !node.classList.contains("is-expanded")) {
          updateCardExpandedState(optionId, { allowAgentDefault: false });
        }
        const panelSignature = `${selectedMember}|${enabled ? "1" : "0"}|${keepOpen ? "1" : "0"}`;
        if (panelSignature !== lastPanelSignature) {
          lastPanelSignature = panelSignature;
          schedulePanelLayoutReflow();
        }
      };
      const refreshActivePanelFromLatest = (event = null) => {
        if (state.interactionLocked) return;
        const detailOptionToken =
          event && event.detail && typeof event.detail === "object"
            ? String(event.detail.optionId || "").trim()
            : "";
        if (detailOptionToken && detailOptionToken !== token) return;
        setAgentInteractionHold(token);
        state.hoveredOptionId = token;
        updateCardExpandedState(optionId, { allowAgentDefault: false });
        renderActivePanel();
      };
      node.addEventListener("vis:agent-member-panel-refresh", refreshActivePanelFromLatest);
      clearChipHoverSessionForOption(token);
      const chipHoverSession = {
        sessionId: 0,
        memberIndex: -1,
        active: false,
        requestSeq: 0,
        startedAt: 0,
      };
      const isCardChipHoverSessionActive = () =>
        Number(chipHoverSessionByOption.get(token) || 0) === Number(chipHoverSession.sessionId || 0) &&
        Boolean(chipHoverSession.active);
      const startChipHoverSession = (memberIndex) => {
        chipHoverSession.sessionId = Number(chipHoverSession.sessionId || 0) + 1;
        chipHoverSession.memberIndex = Number(memberIndex);
        chipHoverSession.requestSeq = Number(state.previewRequestSeq || 0) + 1;
        chipHoverSession.startedAt = Date.now();
        chipHoverSession.active = true;
        chipHoverSessionByOption.set(token, chipHoverSession.sessionId);
        return {
          sessionId: chipHoverSession.sessionId,
          memberIndex: chipHoverSession.memberIndex,
          requestSeq: chipHoverSession.requestSeq,
        };
      };
      const isChipHoverSessionActive = (sessionId, memberIndex, toggleNode = null) => {
        const expectedSessionId = Number(sessionId);
        const expectedMemberIndex = Number(memberIndex);
        if (!chipHoverSession.active) return false;
        if (Number(chipHoverSession.sessionId) !== expectedSessionId) return false;
        if (Number(chipHoverSession.memberIndex) !== expectedMemberIndex) return false;
        if (Number(chipHoverSessionByOption.get(token) || 0) !== expectedSessionId) return false;
        if (!(node instanceof HTMLElement) || !node.isConnected) return false;
        if (toggleNode instanceof HTMLElement) {
          if (!toggleNode.isConnected) return false;
        }
        return true;
      };
      const clearChipHoverSession = (sessionId = null) => {
        const expectedSessionId = sessionId === null ? null : Number(sessionId);
        const currentSessionId = Number(chipHoverSession.sessionId || 0);
        if (expectedSessionId !== null && expectedSessionId !== currentSessionId) return false;
        chipHoverSession.active = false;
        chipHoverSession.memberIndex = -1;
        chipHoverSession.requestSeq = 0;
        chipHoverSession.startedAt = 0;
        if (Number(chipHoverSessionByOption.get(token) || 0) === currentSessionId) {
          chipHoverSessionByOption.delete(token);
        }
        return true;
      };

      const closeHoverPanelImmediate = ({ relatedTarget = null } = {}) => {
        if (!(node instanceof HTMLElement) || !node.isConnected) return;
        if (isCardCollapseSuppressed()) return;
        if (normalizeMember(pinnedMemberByOption.get(token))) return;
        if (pendingResolveOptionIds.has(token)) return;
        const colorPickerHoldActive = isColorPickerApplyHoldActive(token);
        const colorPickerHoldArmed = isColorPickerApplyHoldArmed(token);
        if (colorPickerHoldArmed) {
          renderActivePanel();
          if (!node.classList.contains("is-expanded")) {
            updateCardExpandedState(optionId, { allowAgentDefault: false });
          }
          return;
        }
        if (colorPickerHoldActive) {
          clearColorPickerApplyHold(token);
        }
        if (isAgentInteractionActive(token)) {
          renderActivePanel();
          if (!node.classList.contains("is-expanded")) {
            updateCardExpandedState(optionId, { allowAgentDefault: false });
          }
          return;
        }
        const relatedOptionToken = relatedTargetOptionId(relatedTarget);
        if (relatedOptionToken === token) return;
        const railHovered = rail.matches(":hover");
        const panelHovered = panelHost.matches(":hover");
        const cardHovered = isOptionHoverContextActive(token);
        if (railHovered || panelHovered || cardHovered) {
          renderActivePanel();
          return;
        }
        hoveredMemberByOption.delete(token);
        panelHoverByOption.set(token, false);
        activeMemberByOption.delete(token);
        clearChipHoverSession();
        clearChipHoverSessionForOption(token);
        chipHoverReadyAtByOption.delete(token);
        node.classList.remove("agent-member-open");
        if (String(state.hoveredOptionId || "").trim() === token) {
          state.hoveredOptionId = null;
          clearGhost();
        }
        clearAgentInteractionOwner(token);
        updateCardExpandedState(null, { allowAgentDefault: false });
        applyAgentFocusWindow(null);
      };
      const maybeOpenMemberFromChipHover = (memberToken, opts = {}) => {
        if (state.interactionLocked) return;
        if (normalizeMember(pinnedMemberByOption.get(token))) return;
        const bypassReady = Boolean(opts && opts.bypassReady);
        const readyAt = Number(chipHoverReadyAtByOption.get(token) || 0);
        if (!bypassReady && Number.isFinite(readyAt) && Date.now() < readyAt) return;
        hoveredMemberByOption.set(token, memberToken);
        activeMemberByOption.set(token, memberToken);
        panelHoverByOption.set(token, false);
        renderActivePanel();
      };
      const scheduleChipHoverOpen = (chipNode, memberToken) => {
        if (!(chipNode instanceof HTMLElement)) return;
        clearChipHoverIntentTimer();
        const readyAt = Number(chipHoverReadyAtByOption.get(token) || 0);
        const delayMs =
          Number.isFinite(readyAt) && readyAt > Date.now()
            ? Math.max(0, readyAt - Date.now())
            : 0;
        chipHoverIntentTimer = window.setTimeout(() => {
          chipHoverIntentTimer = 0;
          if (!(chipNode instanceof HTMLElement) || !chipNode.isConnected) return;
          if (!chipNode.matches(":hover")) return;
          maybeOpenMemberFromChipHover(memberToken, { bypassReady: true });
        }, delayMs + 8);
      };
      const buildDisplayPreviewSpecForOption = (optionLike) => {
        if (!optionLike || typeof optionLike !== "object") return null;
        const canonicalDisplay =
          canonicalOptionSpec(optionLike) ||
          optionDisplaySpec(optionLike) ||
          null;
        if (canonicalDisplay && typeof canonicalDisplay === "object") {
          return sanitizePreviewSpecForRender(canonicalDisplay, canonicalDisplay);
        }
        const layerSyncMode = getOptionLayerSyncMode(optionId);
        const previewTrackSpec =
          previewTrackSpecWithDefaults(optionLike) ||
          (optionLike.final_spec && typeof optionLike.final_spec === "object" ? optionLike.final_spec : null);
        const modeAwareDisplay =
          previewTrackSpec && typeof previewTrackSpec === "object"
            ? buildDisplayPreviewWithLayerSync(optionLike, previewTrackSpec, layerSyncMode)
            : null;
        const fallbackDisplay =
          canonicalOptionSpec(optionLike) ||
          optionDisplaySpec(optionLike) ||
          modeAwareDisplay ||
          previewTrackSpec ||
          null;
        return sanitizePreviewSpecForRender(
          modeAwareDisplay || fallbackDisplay,
          fallbackDisplay || modeAwareDisplay
        );
      };
      const renderGhostPreviewForOption = async (source = null) => {
        void source;
        const latestOption = findOptionById(optionId, optionScope);
        if (!latestOption || typeof latestOption !== "object") return;
        const latestToken = String(latestOption.option_id || optionId || "").trim();
        if (!latestToken) return;
        if (isChipHoverSessionActiveForOption(latestToken)) return;
        state.previewRequestSeq += 1;
        const requestSeq = state.previewRequestSeq;
        state.hoveredOptionId = latestToken;
        updateCardExpandedState(latestToken, { allowAgentDefault: false });
        const previewSpec = await fetchSafeHoverPreviewSpec(latestOption, optionScope);
        if (!previewSpec) return;
        if (isChipHoverSessionActiveForOption(latestToken)) return;
        const rendered = await ensureGhostPreviewForSpec(
          previewSpec,
          latestToken,
          requestSeq
        );
        if (requestSeq !== state.previewRequestSeq) return;
        if (state.interactionLocked || String(state.hoveredOptionId || "").trim() !== latestToken) return;
        if (isChipHoverSessionActiveForOption(latestToken)) return;
        if (rendered) {
          const synced = await renderThumbnailPreviewForSpec(previewSpec, latestOption, {
            useLastGoodFallback: false,
          });
          if (!synced) {
            clearGhost();
            return;
          }
          renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        }
      };
      const renderAgentChipHoverBundle = async ({ optionLike, source, cardCtx }) => {
        void source;
        if (!optionLike || typeof optionLike !== "object") return false;
        const ctx = cardCtx && typeof cardCtx === "object" ? cardCtx : {};
        const sessionId = Number(ctx.sessionId || 0);
        const memberIndex = Number(ctx.memberIndex);
        const toggleEl = ctx.toggleEl instanceof HTMLElement ? ctx.toggleEl : null;
        if (!isChipHoverSessionActive(sessionId, memberIndex, toggleEl)) return false;
        const previewSpec = buildDisplayPreviewSpecForOption(optionLike);
        if (!previewSpec) return false;
        const synced = await renderThumbnailPreviewForSpec(previewSpec, optionLike, {
          fallbackSnapshotKey: `${optionId}|fit_height|chip_hover|${sessionId}|${memberIndex}`,
          useLastGoodFallback: false,
        });
        if (!synced) return false;
        if (!isChipHoverSessionActive(sessionId, memberIndex, toggleEl)) return false;
        const rendered = await ensureGhostPreviewForSpec(
          previewSpec,
          optionId,
          Number(state.previewRequestSeq || 0)
        );
        if (!isChipHoverSessionActive(sessionId, memberIndex, toggleEl)) return false;
        if (!rendered) {
          scheduleCardThumbnailRender(optionLike);
          return false;
        }
        renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        return true;
      };
      const restoreCardBaselineAfterChipHover = async () => {
        if (!(node instanceof HTMLElement) || !node.isConnected) return;
        const cardStillActive =
          node.matches(":hover") ||
          rail.matches(":hover") ||
          panelHost.matches(":hover") ||
          Boolean(String(pinnedMemberByOption.get(token) || "").trim()) ||
          Boolean(panelHoverByOption.get(token)) ||
          String(state.hoveredOptionId || "").trim() === token ||
          String(state.expandedOptionId || "").trim() === token;
        if (!cardStillActive) {
          if (String(state.hoveredOptionId || "").trim() === token) {
            state.hoveredOptionId = null;
            clearGhost();
          }
          return;
        }
        const latestOption = findOptionById(optionId, optionScope);
        if (!latestOption || typeof latestOption !== "object") return;
        scheduleCardThumbnailRender(latestOption);
        await renderGhostPreviewForOption(latestOption);
      };
      const endChipHoverSession = (reason, opts = {}) => {
        void reason;
        const expectedSessionId = Object.prototype.hasOwnProperty.call(opts || {}, "sessionId")
          ? Number(opts.sessionId)
          : null;
        const restore = !Object.prototype.hasOwnProperty.call(opts || {}, "restore")
          ? true
          : Boolean(opts.restore);
        if (expectedSessionId !== null && Number(chipHoverSession.sessionId || 0) !== expectedSessionId) {
          return;
        }
        const activeBeforeEnd = isCardChipHoverSessionActive();
        const cleared = clearChipHoverSession(expectedSessionId);
        if (!cleared) return;
        const currentMapSession = Number(chipHoverSessionByOption.get(token) || 0);
        if (!currentMapSession || expectedSessionId === null || currentMapSession === expectedSessionId) {
          clearChipHoverSessionForOption(token);
        }
        if (!activeBeforeEnd || !restore) return;
        void restoreCardBaselineAfterChipHover();
      };
      endActiveChipHoverSession = endChipHoverSession;

      members.forEach((member, memberIndex) => {
        const memberToken = normalizeMember(member);
        const enabled = !disabledIndices.has(memberIndex);
        const chip = document.createElement("div");
        chip.className = "agent-action-chip";
        chip.dataset.member = memberToken;
        chip.dataset.memberIndex = String(memberIndex);
        chip.tabIndex = enabled ? 0 : -1;
        chip.setAttribute("role", "button");
        const chipActionLabel =
          typeof actionLabel === "function"
            ? String(actionLabel(memberToken) || memberToken).trim()
            : memberToken;
        chip.setAttribute("aria-label", chipActionLabel || memberToken);
        chip.setAttribute("aria-disabled", enabled ? "false" : "true");
        chip.title = chipActionLabel || memberToken;
        chip.classList.toggle("is-disabled", !enabled);

        const chipText = document.createElement("span");
        chipText.className = "agent-chip-label";
        if (typeof createActionChipIcon === "function") {
          chipText.appendChild(createActionChipIcon(memberToken, { rowGroupHint }));
        } else {
          chipText.textContent = memberToken;
        }
        const srText = document.createElement("span");
        srText.className = "sr-only";
        srText.textContent = chipActionLabel || memberToken;
        chipText.appendChild(srText);
        chip.appendChild(chipText);

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "agent-chip-toggle";
        toggleBtn.dataset.memberIndex = String(memberIndex);
        toggleBtn.setAttribute("aria-label", enabled ? "Disable action" : "Enable action");
        toggleBtn.textContent = "×";
        if (!supportsStepToggle) {
          toggleBtn.disabled = true;
          toggleBtn.classList.add("is-readonly");
        }
        chip.appendChild(toggleBtn);
        const toggleHoverSessionId = () => {
          const raw = Number(toggleBtn.dataset.hoverSessionId || 0);
          return Number.isFinite(raw) && raw > 0 ? raw : null;
        };
        const clearToggleHoverSessionId = () => {
          if (toggleBtn && toggleBtn.dataset) {
            delete toggleBtn.dataset.hoverSessionId;
          }
        };
        const clearChipFocus = () => {
          try {
            if (toggleBtn instanceof HTMLElement) toggleBtn.blur();
            if (chip instanceof HTMLElement) chip.blur();
            if (document.activeElement instanceof HTMLElement && rail.contains(document.activeElement)) {
              document.activeElement.blur();
            }
          } catch (_) {
            // Ignore focus cleanup failures.
          }
        };
        const collapseMemberPanelToRailOnly = () => {
          clearChipHoverIntentTimer();
          pinnedMemberByOption.delete(token);
          hoveredMemberByOption.delete(token);
          activeMemberByOption.delete(token);
          endChipHoverSession("collapse-panel", { restore: false });
          panelHoverByOption.set(token, false);
          // Prevent immediate hover re-open during toggle rerender.
          chipHoverReadyAtByOption.set(token, Date.now() + 260);
          clearAgentInteractionOwner(token);
          renderActivePanel();
          if (node instanceof HTMLElement) {
            node.classList.remove("agent-member-open");
          }
          updateCardExpandedState(optionId, { allowAgentDefault: false });
        };
        const toggleChipEnabled = async (nextEnabled, opts = {}) => {
          const closePanel = Boolean(opts && opts.closePanel);
          const clearFocus = Boolean(opts && opts.clearFocus);
          if (!supportsStepToggle) return;
          if (state.interactionLocked) return;
          const lockKey = `${token}:${memberToken}`;
          if (stepToggleLocks.has(lockKey)) return;
          endChipHoverSession("toggle-click", { restore: false });
          if (closePanel) collapseMemberPanelToRailOnly();
          if (clearFocus) clearChipFocus();
          stepToggleLocks.add(lockKey);
          toggleBtn.disabled = true;
          try {
            const latestOption = findOptionById(optionId, optionScope) || sourceOption || option;
            const latestMemberIndex = resolveStepIndexForMember(latestOption, memberIndex, memberToken);
            if (!Number.isInteger(latestMemberIndex) || latestMemberIndex < 0) return;
            state.hoveredOptionId = optionId;
            updateCardExpandedState(optionId, { allowAgentDefault: false });
            const updatedOption = await toggleTrajectoryStep(
              latestOption,
              optionScope,
              latestMemberIndex,
              nextEnabled,
              { rerender: false, preview: false }
            );
            const refreshedOption =
              (updatedOption && typeof updatedOption === "object" ? updatedOption : null) ||
              findOptionById(optionId, optionScope) ||
              latestOption;
            if (refreshedOption && typeof refreshedOption === "object") {
              renderPendingInputsForCard(refreshedOption, { preserveLayerSync: showLayerSyncControls });
              scheduleCardThumbnailRender(refreshedOption);
              if (
                String(state.hoveredOptionId || "").trim() === token ||
                String(state.expandedOptionId || "").trim() === token
              ) {
                await renderGhostPreviewForOption(refreshedOption);
              }
            }
          } catch (err) {
            const message = err && err.message ? String(err.message) : String(err || "unknown");
            setStatus(`Step toggle failed: ${message}`);
          } finally {
            stepToggleLocks.delete(lockKey);
            toggleBtn.disabled = false;
            if (closePanel) collapseMemberPanelToRailOnly();
            if (clearFocus) clearChipFocus();
          }
        };

        chip.addEventListener("mouseenter", () => {
          if (!enabled) return;
          scheduleChipHoverOpen(chip, memberToken);
        });
        chip.addEventListener("mouseleave", (ev) => {
          clearChipHoverIntentTimer();
          if (normalizeMember(pinnedMemberByOption.get(token))) return;
          const relatedTarget = ev && ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
          if (relatedTarget && panelHost.contains(relatedTarget)) {
            panelHoverByOption.set(token, true);
            renderActivePanel();
            return;
          }
          if (relatedTarget && rail.contains(relatedTarget)) return;
          closeHoverPanelImmediate({ relatedTarget });
        });
        const onChipActivate = (ev) => {
          if (ev.target instanceof Element && ev.target.closest(".agent-chip-toggle")) return;
          endChipHoverSession("chip-activate", { restore: false });
          if (!enabled) {
            ev.preventDefault();
            ev.stopPropagation();
            void toggleChipEnabled(true, { closePanel: true, clearFocus: true });
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          const pinnedToken = normalizeMember(pinnedMemberByOption.get(token));
          if (pinnedToken === memberToken) {
            pinnedMemberByOption.delete(token);
            clearAgentInteractionOwner(token);
            if (!normalizeMember(hoveredMemberByOption.get(token)) && !Boolean(panelHoverByOption.get(token))) {
              activeMemberByOption.delete(token);
            }
          } else {
            setAgentInteractionHold(token);
            pinnedMemberByOption.set(token, memberToken);
            activeMemberByOption.set(token, memberToken);
          }
          renderActivePanel();
          if (String(state.expandedOptionId || "").trim() !== token) {
            updateCardExpandedState(optionId, { allowAgentDefault: false });
          }
        };
        chip.addEventListener("click", onChipActivate);
        chip.addEventListener("keydown", (ev) => {
          if (ev.key !== "Enter" && ev.key !== " ") return;
          onChipActivate(ev);
        });

        toggleBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          endChipHoverSession("toggle-click", {
            restore: false,
            sessionId: toggleHoverSessionId(),
          });
          clearToggleHoverSessionId();
          if (!enabled) return;
          await toggleChipEnabled(false, { closePanel: true, clearFocus: true });
        });
        const startToggleHoverPreview = () => {
          if (!enabled) return;
          if (!supportsStepToggle) return;
          if (state.interactionLocked) return;
          const activeSessionId = toggleHoverSessionId();
          if (activeSessionId !== null && isChipHoverSessionActive(activeSessionId, memberIndex, toggleBtn)) {
            return;
          }
          const latestOption = findOptionById(optionId, optionScope) || sourceOption || option;
          const latestMemberIndex = resolveStepIndexForMember(latestOption, memberIndex, memberToken);
          if (!Number.isInteger(latestMemberIndex) || latestMemberIndex < 0) return;
          const sessionCtx = startChipHoverSession(latestMemberIndex);
          toggleBtn.dataset.hoverSessionId = String(sessionCtx.sessionId);
          state.previewRequestSeq = sessionCtx.requestSeq;
          state.hoveredOptionId = optionId;
          updateCardExpandedState(optionId, { allowAgentDefault: false });
          void (async () => {
            let previewOption = null;
            try {
              previewOption = await previewToggleTrajectoryStep(latestOption, optionScope, latestMemberIndex, false);
            } catch (_) {
              endChipHoverSession("dry-run-failed", { sessionId: sessionCtx.sessionId });
              if (Number(toggleHoverSessionId() || 0) === Number(sessionCtx.sessionId)) {
                clearToggleHoverSessionId();
              }
              return;
            }
            if (!previewOption || typeof previewOption !== "object") return;
            if (!isChipHoverSessionActive(sessionCtx.sessionId, latestMemberIndex, toggleBtn)) return;
            if (sessionCtx.requestSeq !== state.previewRequestSeq) return;
            if (state.interactionLocked || String(state.hoveredOptionId || "").trim() !== token) return;
            await renderAgentChipHoverBundle({
              optionLike: previewOption,
              source: "agent-chip-x-hover",
              cardCtx: {
                sessionId: sessionCtx.sessionId,
                memberIndex: latestMemberIndex,
                toggleEl: toggleBtn,
              },
            });
          })();
        };
        toggleBtn.addEventListener("pointerenter", startToggleHoverPreview);
        toggleBtn.addEventListener("mouseenter", startToggleHoverPreview);
        toggleBtn.addEventListener("pointerleave", () => {
          if (!enabled) return;
          endChipHoverSession("toggle-leave", { sessionId: toggleHoverSessionId() });
          clearToggleHoverSessionId();
        });
        toggleBtn.addEventListener("mouseleave", () => {
          if (!enabled) return;
          endChipHoverSession("toggle-leave", { sessionId: toggleHoverSessionId() });
          clearToggleHoverSessionId();
        });
        toggleBtn.addEventListener("blur", () => {
          if (!enabled) return;
          endChipHoverSession("toggle-blur", { sessionId: toggleHoverSessionId() });
          clearToggleHoverSessionId();
        });
        toggleBtn.addEventListener("pointercancel", () => {
          if (!enabled) return;
          endChipHoverSession("toggle-cancel", { sessionId: toggleHoverSessionId() });
          clearToggleHoverSessionId();
        });

        rail.appendChild(chip);
      });

      panelHost.addEventListener("mouseenter", () => {
        clearChipHoverIntentTimer();
        panelHoverByOption.set(token, true);
        renderActivePanel();
      });
      panelHost.addEventListener("mouseleave", (ev) => {
        const relatedTarget = ev && ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
        if (relatedTarget && (panelHost.contains(relatedTarget) || rail.contains(relatedTarget))) return;
        panelHoverByOption.set(token, false);
        closeHoverPanelImmediate({ relatedTarget });
      });

      renderActivePanel();
    };

    const renderPendingInputsForCard = (sourceOption = option, opts = {}) => {
      const latestOption = sourceOption || option;
      endActiveChipHoverSession("pending-rerender", { restore: false });
      endActiveChipHoverSession = () => {};
      clearChipHoverSessionForOption(optionId);
      const preserveLayerSync = Boolean(opts && opts.preserveLayerSync);
      const preservedLayerSyncNodes = preserveLayerSync
        ? Array.from(pendingBox.children).filter((child) => (
          child instanceof HTMLElement &&
          (child.classList.contains("layer-sync-hint") || child.classList.contains("layer-sync-controls"))
        ))
        : [];
      pendingBox.innerHTML = "";
      pendingBox.classList.remove("agent-group-pending");
      if (isAgentPlannedOption && deriveAgentMemberList(latestOption).length > 0) {
        renderAgentGroupedInputs(latestOption);
      } else if (latestOption.kind === "group") {
        renderGroupedPendingInputs(latestOption, pendingBox, optionScope);
      } else {
        const pendingItems = Array.isArray(latestOption.pending_inputs) ? latestOption.pending_inputs : [];
        const visiblePendingItems = pendingItems.filter((pending) => shouldRenderPendingInput(latestOption, pending));
        visiblePendingItems.forEach((pending) => renderPendingInput(latestOption, pending, pendingBox));
      }
      if (preservedLayerSyncNodes.length > 0) {
        preservedLayerSyncNodes
          .slice()
          .reverse()
          .forEach((layerNode) => pendingBox.prepend(layerNode));
      }
    };

    renderPendingInputsForCard(option);
    if (showLayerSyncControls) {
      const controls = document.createElement("div");
      controls.className = "layer-sync-controls";
      const transformScopedSync = optionHasTransformMembers(option);
      if (transformScopedSync) {
        controls.classList.add("transform-sync");
      }

      const syncBtn = document.createElement("button");
      syncBtn.type = "button";
      syncBtn.textContent = transformScopedSync ? "Global apply" : "Sync";
      syncBtn.dataset.mode = "sync";

      const notSyncBtn = document.createElement("button");
      notSyncBtn.type = "button";
      notSyncBtn.textContent = transformScopedSync ? "Current mark only" : "Not sync";
      notSyncBtn.dataset.mode = "not_sync";

      const applyActiveMode = () => {
        const activeMode = getOptionLayerSyncMode(optionId);
        notSyncBtn.classList.toggle("active", activeMode === "not_sync");
        syncBtn.classList.toggle("active", activeMode === "sync");
      };

      const syncHint = document.createElement("div");
      syncHint.className = "layer-sync-hint";
      const updateSyncHint = () => {
        const latestMeta = state.optionLayerSyncMeta.get(optionId) || layerSyncMeta || {};
        const eligibleCount = Array.isArray(latestMeta.eligibleTrackIds) ? latestMeta.eligibleTrackIds.length : 0;
        const skippedCount = Array.isArray(latestMeta.skippedTrackIds) ? latestMeta.skippedTrackIds.length : 0;
        if (eligibleCount <= 0) {
          syncHint.textContent = transformScopedSync
            ? "Global: no compatible sibling in this panel."
            : "Sync: no compatible sibling in this panel.";
          syncHint.classList.remove("is-hidden");
          return;
        }
        if (!transformScopedSync) {
          syncHint.textContent = "";
          syncHint.classList.add("is-hidden");
          return;
        }
        syncHint.textContent = `Global: eligible ${eligibleCount}, skipped ${skippedCount}.`;
        syncHint.classList.remove("is-hidden");
      };

      const previewCardForMode = async (mode) => {
        if (state.interactionLocked) return;
        if (isChipHoverSessionActiveForOption(optionId)) return;
        const latest = findOptionById(optionId, optionScope) || option;
        state.previewRequestSeq += 1;
        const requestSeq = state.previewRequestSeq;
        state.hoveredOptionId = optionId;
        updateCardExpandedState(optionId);
        let previewSpec = null;
        try {
          const payloadBundle = await fetchPreviewOptionPayload(latest, optionScope, mode);
          if (requestSeq !== state.previewRequestSeq) return;
          if (state.hoveredOptionId !== optionId) return;
          previewSpec = previewSpecFromOptionPayload(latest, payloadBundle, mode);
        } catch (_) {
          const previewTrackSpec = previewTrackSpecWithDefaults(latest);
          previewSpec = sanitizePreviewSpecForRender(
            buildDisplayPreviewWithLayerSync(latest, previewTrackSpec, mode) || optionDisplaySpec(latest),
            optionDisplaySpec(latest)
          );
        }
        if (!previewSpec) return;
        if (isChipHoverSessionActiveForOption(optionId)) return;
        const rendered = await ensureGhostPreviewForSpec(previewSpec, optionId, requestSeq);
        if (requestSeq !== state.previewRequestSeq) return;
        if (state.interactionLocked || state.hoveredOptionId !== optionId) return;
        if (isChipHoverSessionActiveForOption(optionId)) return;
        if (rendered) {
          const synced = await renderThumbnailPreviewForSpec(previewSpec, latest, {
            useLastGoodFallback: false,
          });
          if (!synced) {
            clearGhost();
            return;
          }
          renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        }
      };

      const bindModeToggle = (buttonNode, mode) => {
        buttonNode.addEventListener("mouseenter", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void previewCardForMode(mode);
        });
        buttonNode.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          setOptionLayerSyncMode(optionId, mode);
          applyActiveMode();
          updateSyncHint();
          const latestForThumbnail = findOptionById(optionId, optionScope) || option;
          scheduleCardThumbnailRender(latestForThumbnail, mode);
          scheduleCardPreviewPayloadPrime(mode);
          void previewCardForMode(mode);
        });
      };

      bindModeToggle(notSyncBtn, "not_sync");
      bindModeToggle(syncBtn, "sync");
      controls.addEventListener("mouseleave", () => {
        const selectedMode = getOptionLayerSyncMode(optionId);
        void previewCardForMode(selectedMode);
      });
      applyActiveMode();
      updateSyncHint();

      controls.appendChild(syncBtn);
      controls.appendChild(notSyncBtn);
      pendingBox.prepend(controls);
      pendingBox.prepend(syncHint);
    }

    const refreshPendingInputsFromLatest = (event = null) => {
      if (state.interactionLocked) return;
      if (isAgentPlannedOption) return;
      const detailOptionToken =
        event && event.detail && typeof event.detail === "object"
          ? String(event.detail.optionId || "").trim()
          : "";
      if (detailOptionToken && detailOptionToken !== optionId) return;
      const latestOption = findOptionById(optionId, optionScope) || option;
      const cardBody = node.querySelector(".card-body");
      const previousTop = cardBody instanceof HTMLElement ? Number(cardBody.scrollTop || 0) : 0;
      renderPendingInputsForCard(latestOption, { preserveLayerSync: showLayerSyncControls });
      if (cardBody instanceof HTMLElement) {
        const maxTop = Math.max(0, cardBody.scrollHeight - cardBody.clientHeight);
        cardBody.scrollTop = Math.max(0, Math.min(previousTop, maxTop));
      }
      if (
        String(state.hoveredOptionId || "").trim() === optionId ||
        String(state.expandedOptionId || "").trim() === optionId
      ) {
        updateCardExpandedState(optionId, { allowAgentDefault: false });
      }
    };
    node.addEventListener("vis:option-pending-refresh", refreshPendingInputsFromLatest);

    commitBtn.disabled = true;
    if (actions) actions.style.display = "none";
    if (acceptBtn instanceof HTMLButtonElement) {
      acceptBtn.disabled = false;
    }
    renderedOptionIds.add(optionId);

    const previewLatestOption = async (latest) => {
      state.previewRequestSeq += 1;
      const requestSeq = state.previewRequestSeq;
      updateCardExpandedState(latest.option_id);
      state.hoveredOptionId = latest.option_id;
      if (isChipHoverSessionActiveForOption(latest.option_id)) return;
      const previewSpec = await fetchSafeHoverPreviewSpec(latest, optionScope);
      if (previewSpec) {
        if (isChipHoverSessionActiveForOption(latest.option_id)) return;
        const rendered = await ensureGhostPreviewForSpec(
          previewSpec,
          latest.option_id,
          requestSeq
        );
        if (requestSeq !== state.previewRequestSeq) return;
        if (state.interactionLocked || state.hoveredOptionId !== latest.option_id) return;
        if (isChipHoverSessionActiveForOption(latest.option_id)) return;
        if (rendered) {
          const synced = await syncCardThumbnailWithPreview(previewSpec, latest, {
            useLastGoodFallback: false,
          });
          if (!synced) {
            clearGhost();
            return;
          }
          renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        }
      }
    };

    const tryCommitLatestOption = async (latest) => {
      if (!latest || !latest.option_id) return;
      await waitForOptionInputSettled(latest.option_id);
      let syncedLatest = findOptionById(latest.option_id, optionScope);
      if (!syncedLatest) {
        await loadOptions([optionScope]);
        syncedLatest = findOptionById(latest.option_id, optionScope);
      }
      if (!syncedLatest) {
        setStatus("This card was refreshed. Hover the latest card and press Accept again.");
        return;
      }
      if (isOptionPendingStatus(syncedLatest.status) || !syncedLatest.final_spec) {
        await loadOptions([optionScope]);
        syncedLatest = findOptionById(latest.option_id, optionScope) || syncedLatest;
      }
      if (!syncedLatest.final_spec) {
        setStatus("Option has no final spec yet.");
        return;
      }
      let allowForceCommit = false;
      if (!canExplicitCommitOptionFromUi(syncedLatest)) {
        const withDefaults = await applyDefaultRequiredPendingForCommit(node, syncedLatest, optionScope);
        const latestWithDefaults = findOptionById(withDefaults && withDefaults.option_id, optionScope) || withDefaults;
        const validatedAfterDefaults = await validateOptionSnapshot(latestWithDefaults, optionScope);
        const latestValidated = findOptionById(
          validatedAfterDefaults && validatedAfterDefaults.option_id,
          optionScope
        ) || validatedAfterDefaults;
        if (latestValidated) {
          syncedLatest = latestValidated;
        } else if (latestWithDefaults) {
          syncedLatest = latestWithDefaults;
        }
        if (!canExplicitCommitOptionFromUi(syncedLatest)) {
          const unresolvedRequired = unresolvedAllRequiredPendingInputs(syncedLatest);
          const validity = syncedLatest && syncedLatest.validity && typeof syncedLatest.validity === "object"
            ? syncedLatest.validity
            : null;
          const noValidityErrors = !validity || validity.is_valid === true;
          allowForceCommit = unresolvedRequired.length === 0 && noValidityErrors && Boolean(syncedLatest.final_spec);
          if (allowForceCommit) {
            setStatus("Committing latest valid snapshot.");
          }
          const validityErrors =
            syncedLatest && syncedLatest.validity && Array.isArray(syncedLatest.validity.errors)
              ? syncedLatest.validity.errors
              : [];
          if (!allowForceCommit && validityErrors.length > 0) {
            setStatus(`Option is not selectable: ${String(validityErrors[0])}`);
          } else if (!allowForceCommit) {
            commitBlockedStatus(syncedLatest);
          }
        }
      }
      await commitOption(syncedLatest, { scope: optionScope, forceCurrentFinal: allowForceCommit });
    };

    if (acceptBtn instanceof HTMLButtonElement) {
      bindForcefulAccept(acceptBtn, async () => {
        if (state.interactionLocked) return;
        const latest = findOptionById(option.option_id, optionScope) || option;
        await tryCommitLatestOption(latest);
      });
    }

    node.addEventListener("mouseenter", () => {
      if (state.interactionLocked) return;
      const latestOnEnter = findOptionById(option.option_id, optionScope) || option;
      const optionIdOnEnter = String(
        latestOnEnter && latestOnEnter.option_id ? latestOnEnter.option_id : option.option_id || ""
      ).trim();
      if (!optionIdOnEnter) return;
      if (agentUiMode) {
        const ownerToken = getAgentInteractionOwner();
        if (ownerToken && ownerToken !== optionIdOnEnter) {
          const ownerPinned = Boolean(String(pinnedMemberByOption.get(ownerToken) || "").trim());
          const ownerPanelHover = Boolean(panelHoverByOption.get(ownerToken));
          const ownerPending = pendingResolveOptionIds.has(ownerToken);
          const ownerCard = optionCardNode(ownerToken);
          const ownerHovered = ownerCard instanceof HTMLElement ? ownerCard.matches(":hover") : false;
          if (ownerPinned || ownerPanelHover || ownerPending || ownerHovered) return;
          clearAgentInteractionOwner(ownerToken);
        }
      }
      const activateHover = async () => {
        if (!(node instanceof HTMLElement) || !node.isConnected) return;
        if (agentUiMode && !node.matches(":hover")) return;
        const latest = findOptionById(optionIdOnEnter, optionScope) || option;
        const latestOptionId = String(latest && latest.option_id ? latest.option_id : "").trim();
        if (!latestOptionId) return;
        if (isChipHoverSessionActiveForOption(latestOptionId)) return;
        noteColorPickerApplyHoldCardEnter(latestOptionId);
        state.hoveredOptionId = latestOptionId;
        chipHoverReadyAtByOption.set(latestOptionId, Date.now() + 140);
        const pinnedMember = String(pinnedMemberByOption.get(latestOptionId) || "").trim();
        if (!pinnedMember) {
          hoveredMemberByOption.delete(latestOptionId);
          activeMemberByOption.delete(latestOptionId);
          panelHoverByOption.set(latestOptionId, false);
        }
        applyAgentFocusWindow(node);
        scheduleCardThumbnailRender(latest);
        state.previewRequestSeq += 1;
        const requestSeq = state.previewRequestSeq;
        if (isOptionPendingStatus(latest.status)) {
          collapseAllPostMarkCards();
          el.ghostView.innerHTML = "";
          stampGhostPreviewToken("", null);
          renderCodeCurrent();
          return;
        }
        updateCardExpandedState(latestOptionId, { allowAgentDefault: false });
        // Keep hover behavior identical to click behavior so preview/thumbnail never diverge.
        await previewLatestOption(latest);
      };
      void activateHover();
    });
    node.addEventListener("mouseleave", (ev) => {
      if (state.interactionLocked) return;
      const optionToken = String(option.option_id || "").trim();
      endActiveChipHoverSession("card-leave", { restore: false });
      const nextTarget = ev && ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
      const enteredOtherCard = nextTarget ? nextTarget.closest(".option-card.post-mark-card") : null;
      if (agentUiMode) {
        const token = optionToken;
        const enteredOptionToken = relatedTargetOptionId(nextTarget);
        chipHoverReadyAtByOption.delete(token);
        const pinnedMember = String(pinnedMemberByOption.get(token) || "").trim();
        const panelHover = Boolean(panelHoverByOption.get(token));
        const interactionActive = isAgentInteractionActive(token);
        const pendingResolve = pendingResolveOptionIds.has(token);
        const colorPickerActive = isColorPickerInteractionActive(token);
        const colorPickerHoldActive = isColorPickerApplyHoldActive(token);
        const colorPickerHoldArmed = isColorPickerApplyHoldArmed(token);
        const stillHovered = isOptionHoverContextActive(token);
        if (
          pinnedMember ||
          panelHover ||
          interactionActive ||
          pendingResolve ||
          colorPickerActive ||
          colorPickerHoldArmed ||
          stillHovered ||
          enteredOptionToken === token
        ) {
          updateCardExpandedState(token, { allowAgentDefault: false });
          applyAgentFocusWindow(token);
          return;
        }
        if (colorPickerHoldActive) {
          clearColorPickerApplyHold(token);
        }
        hoveredMemberByOption.delete(token);
        activeMemberByOption.delete(token);
        panelHoverByOption.delete(token);
        if (node instanceof HTMLElement) {
          node.classList.remove("agent-member-open");
        }
        clearAgentInteractionOwner(token);
        updateCardExpandedState(null, { allowAgentDefault: false });
        if (enteredOtherCard instanceof HTMLElement) {
          applyAgentFocusWindow(enteredOtherCard);
        } else {
          applyAgentFocusWindow(null);
        }
        if (String(state.hoveredOptionId || "").trim() === token) {
          state.hoveredOptionId = null;
          clearPreviewThumbnailSpec(token);
          clearGhost();
        }
        return;
      }
      if (isCardCollapseSuppressed()) return;
      if (pendingResolveOptionIds.has(optionToken)) return;
      if (isColorPickerInteractionActive(optionToken)) return;
      if (isColorPickerApplyHoldArmed(optionToken)) return;
      if (isColorPickerApplyHoldActive(optionToken)) {
        clearColorPickerApplyHold(optionToken);
      }
      if (enteredOtherCard) return;
      collapseAllPostMarkCards();
      applyAgentFocusWindow(null);
      if (String(state.hoveredOptionId || "").trim() === optionToken) {
        clearGhost();
      }
    });
    node.addEventListener("click", async () => {
      if (state.interactionLocked) return;
      const latest = findOptionById(option.option_id, optionScope) || option;
      if (isOptionPendingStatus(latest.status)) {
        setStatus("This option is still generating.");
        return;
      }
      if (isCoarsePointerDevice() && state.expandedOptionId !== latest.option_id) {
        await previewLatestOption(latest);
        return;
      }
      await previewLatestOption(latest);
    });

    el.cardsContainer.appendChild(node);
    scheduleCardThumbnailRender(option);
    scheduleCardPreviewPayloadPrime();
  });

  const preservedExpandedOptionId =
    expandedOptionId && renderedOptionIds.has(expandedOptionId) ? expandedOptionId : null;
  const domHoveredCardNode = el.cardsContainer.querySelector(".option-card.post-mark-card:hover");
  const domHoveredOptionId = domHoveredCardNode instanceof HTMLElement
    ? String(domHoveredCardNode.dataset.optionId || "").trim()
    : "";
  let hoveredOptionId = String(state.hoveredOptionId || "").trim();
  if (domHoveredOptionId && domHoveredOptionId !== hoveredOptionId) {
    hoveredOptionId = domHoveredOptionId;
    state.hoveredOptionId = domHoveredOptionId;
  }
  const fallbackHoveredOptionId =
    !domHoveredOptionId &&
    hoveredOptionId &&
    renderedOptionIds.has(hoveredOptionId) &&
    isCardCollapseSuppressed()
      ? hoveredOptionId
      : "";
  const activeHoverOptionId = String(domHoveredOptionId || fallbackHoveredOptionId || "").trim();
  if (agentUiMode) {
    const ownerToken = getAgentInteractionOwner();
    if (ownerToken && renderedOptionIds.has(ownerToken)) {
      const ownerPinned = Boolean(String(pinnedMemberByOption.get(ownerToken) || "").trim());
      const ownerPanelHover = Boolean(panelHoverByOption.get(ownerToken));
      const ownerPending = pendingResolveOptionIds.has(ownerToken);
      const ownerApplyHoldArmed = isColorPickerApplyHoldArmed(ownerToken);
      const ownerCard = optionCardNode(ownerToken);
      const ownerHovered = ownerCard instanceof HTMLElement ? ownerCard.matches(":hover") : false;
      const containerHovered = el.cardsContainer instanceof HTMLElement ? el.cardsContainer.matches(":hover") : false;
      if (
        !ownerPinned &&
        !ownerPanelHover &&
        !ownerPending &&
        !ownerApplyHoldArmed &&
        !ownerHovered &&
        domHoveredOptionId !== ownerToken &&
        !containerHovered &&
        !isCardCollapseSuppressed()
      ) {
        clearAgentInteractionOwner(ownerToken);
      }
    }
  }
  if (agentUiMode) {
    const pinnedOptionIds = new Set(
      Array.from(pinnedMemberByOption.entries())
        .filter(([, member]) => Boolean(String(member || "").trim()))
        .map(([optionId]) => String(optionId || "").trim())
        .filter(Boolean)
    );
    renderedOptionIds.forEach((optionId) => {
      if (!optionId) return;
      if (optionId === activeHoverOptionId) return;
      if (optionId === preservedExpandedOptionId) return;
      if (pinnedOptionIds.has(optionId)) return;
      if (Boolean(panelHoverByOption.get(optionId))) return;
      if (pendingResolveOptionIds.has(optionId)) return;
      if (isAgentInteractionActive(optionId)) return;
      hoveredMemberByOption.delete(optionId);
      activeMemberByOption.delete(optionId);
    });
  }
  const interactionLockedOptionId = activeAgentInteractionOptionId([
    state.expandedOptionId,
    state.hoveredOptionId,
  ]);
  const hasActiveHover =
    Boolean(activeHoverOptionId) &&
    renderedOptionIds.has(activeHoverOptionId) &&
    (!interactionLockedOptionId || interactionLockedOptionId === activeHoverOptionId);
  const pinnedExpandedOptionId = (() => {
    if (!(pinnedMemberByOption instanceof Map)) return null;
    for (const [optionId, member] of pinnedMemberByOption.entries()) {
      if (!member) continue;
      const token = String(optionId || "").trim();
      if (!token || !renderedOptionIds.has(token)) continue;
      return token;
    }
    return null;
  })();
  const activeMemberExpandedOptionId = (() => {
    if (!(activeMemberByOption instanceof Map)) return null;
    const preferredOptionOrder = [
      activeHoverOptionId,
      preservedExpandedOptionId,
      hoveredOptionId,
    ]
      .map((value) => String(value || "").trim())
      .filter((value) => Boolean(value) && renderedOptionIds.has(value));
    for (const token of preferredOptionOrder) {
      const member = activeMemberByOption.get(token);
      if (!member) continue;
      return token;
    }
    for (const [optionId, member] of activeMemberByOption.entries()) {
      if (!member) continue;
      const token = String(optionId || "").trim();
      if (!token || !renderedOptionIds.has(token)) continue;
      return token;
    }
    return null;
  })();
  const resolvingExpandedOptionId = (() => {
    if (!preservedExpandedOptionId) return null;
    return pendingResolveOptionIds.has(preservedExpandedOptionId) ? preservedExpandedOptionId : null;
  })();
  const ownerExpandedOptionId = (() => {
    const ownerToken = getAgentInteractionOwner();
    if (!ownerToken) return null;
    return renderedOptionIds.has(ownerToken) ? ownerToken : null;
  })();
  let nextExpandedOptionId = preservedExpandedOptionId || null;
  if (agentUiMode) {
    if (!hasActiveHover) {
      nextExpandedOptionId =
        pinnedExpandedOptionId ||
        activeMemberExpandedOptionId ||
        resolvingExpandedOptionId ||
        ownerExpandedOptionId ||
        null;
      if (!nextExpandedOptionId) {
        state.hoveredOptionId = null;
      }
    }
    const keepExpandedToken = String(nextExpandedOptionId || "").trim();
    if (el.cardsContainer instanceof HTMLElement) {
      Array.from(el.cardsContainer.querySelectorAll(".option-card.post-mark-card.agent-mode-card")).forEach((cardNode) => {
        if (!(cardNode instanceof HTMLElement)) return;
        const token = String(cardNode.dataset.optionId || "").trim();
        if (!token || token !== keepExpandedToken) {
          cardNode.classList.remove("agent-member-open");
        }
      });
    }
    updateCardExpandedState(nextExpandedOptionId, { allowAgentDefault: false });
  } else {
    updateCardExpandedState(nextExpandedOptionId);
  }
  if (
    hasActiveHover
  ) {
    if (domHoveredCardNode instanceof HTMLElement) {
      applyAgentFocusWindow(domHoveredCardNode);
    } else {
      applyAgentFocusWindow(activeHoverOptionId || hoveredOptionId);
    }
    const hoveredOptionToken =
      interactionLockedOptionId && interactionLockedOptionId !== activeHoverOptionId
        ? interactionLockedOptionId
        : activeHoverOptionId;
    const hoveredOption = isChipHoverSessionActiveForOption(hoveredOptionToken)
      ? null
      : rankedOptions.find((opt) => String(opt.option_id || "") === hoveredOptionToken);
    if (hoveredOption && !isOptionPendingStatus(hoveredOption.status)) {
      updateCardExpandedState(hoveredOptionToken, { allowAgentDefault: false });
      state.previewRequestSeq += 1;
      const requestSeq = state.previewRequestSeq;
      void (async () => {
        const baselinePreview =
          getPreviewThumbnailSpec(hoveredOptionToken, canonicalDisplaySpecHash(hoveredOption)) ||
          canonicalOptionSpec(hoveredOption) ||
          optionDisplaySpec(hoveredOption) ||
          null;
        const safeBaselinePreview = sanitizePreviewSpecForRender(
          baselinePreview,
          optionDisplaySpec(hoveredOption) || baselinePreview
        );
        if (safeBaselinePreview) {
          const baselineRendered = await renderSpec(el.ghostView, safeBaselinePreview, previewOpacity);
          if (baselineRendered) {
            stampGhostPreviewToken(hoveredOptionToken, safeBaselinePreview);
            const syncBaselineThumbnail = thumbnailPreviewSyncByOptionId.get(hoveredOptionToken);
            if (typeof syncBaselineThumbnail === "function") {
              await syncBaselineThumbnail(safeBaselinePreview, hoveredOption, {
                useLastGoodFallback: false,
                fallbackSnapshotKey: `${hoveredOptionToken}|fit_height|hover_baseline|${Number(requestSeq) || 0}`,
              });
            }
            if (requestSeq === state.previewRequestSeq &&
              !state.interactionLocked &&
              String(state.hoveredOptionId || "") === hoveredOptionToken) {
              renderCodeDiff(getDisplayedCurrentSpec(), safeBaselinePreview);
            }
          }
        }
        const previewSpec = await fetchSafeHoverPreviewSpec(hoveredOption, activeScope);
        if (!previewSpec) return;
        const rendered = await renderSpec(el.ghostView, previewSpec, previewOpacity);
        if (requestSeq !== state.previewRequestSeq) return;
        if (state.interactionLocked || String(state.hoveredOptionId || "") !== hoveredOptionToken) return;
        if (rendered) {
          stampGhostPreviewToken(hoveredOptionToken, previewSpec);
          const syncThumbnail = thumbnailPreviewSyncByOptionId.get(hoveredOptionToken);
          if (typeof syncThumbnail === "function") {
            const synced = await syncThumbnail(previewSpec, hoveredOption, {
              useLastGoodFallback: false,
            });
            if (!synced) {
              clearGhost();
              return;
            }
          }
          if (state.stableHoverBaselineByOptionId instanceof Map) {
            try {
              state.stableHoverBaselineByOptionId.set(
                hoveredOptionToken,
                JSON.parse(JSON.stringify(previewSpec))
              );
            } catch (_) {
              state.stableHoverBaselineByOptionId.set(hoveredOptionToken, previewSpec);
            }
          }
          renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        }
      })();
    }
  } else {
    applyAgentFocusWindow(null);
  }
  scheduleAgentThumbnailResync();
  Array.from(state.optionLayerSyncMode.keys()).forEach((optionId) => {
    if (!renderedOptionIds.has(optionId)) {
      state.optionLayerSyncMode.delete(optionId);
    }
  });
  Array.from(state.optionLayerSyncMeta.keys()).forEach((optionId) => {
    if (!renderedOptionIds.has(optionId)) {
      state.optionLayerSyncMeta.delete(optionId);
    }
  });
  if (state.stableHoverBaselineByOptionId instanceof Map) {
    Array.from(state.stableHoverBaselineByOptionId.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) {
        state.stableHoverBaselineByOptionId.delete(optionId);
      }
    });
  }
  if (activeMemberByOption instanceof Map) {
    Array.from(activeMemberByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) activeMemberByOption.delete(optionId);
    });
  }
  if (hoveredMemberByOption instanceof Map) {
    Array.from(hoveredMemberByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) hoveredMemberByOption.delete(optionId);
    });
  }
  if (pinnedMemberByOption instanceof Map) {
    Array.from(pinnedMemberByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) pinnedMemberByOption.delete(optionId);
    });
  }
  if (panelHoverByOption instanceof Map) {
    Array.from(panelHoverByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) panelHoverByOption.delete(optionId);
    });
  }
  if (chipHoverReadyAtByOption instanceof Map) {
    Array.from(chipHoverReadyAtByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) chipHoverReadyAtByOption.delete(optionId);
    });
  }
  if (chipHoverSessionByOption instanceof Map) {
    Array.from(chipHoverSessionByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) chipHoverSessionByOption.delete(optionId);
    });
  }
  if (previewThumbnailSpecByOption instanceof Map) {
    Array.from(previewThumbnailSpecByOption.keys()).forEach((optionId) => {
      if (!renderedOptionIds.has(optionId)) {
        previewThumbnailSpecByOption.delete(optionId);
      }
    });
  }
  const currentOwner = getAgentInteractionOwner();
  if (currentOwner && !renderedOptionIds.has(currentOwner)) {
    clearAgentInteractionOwner(currentOwner);
  }
}

  return {
    renderPostMarkCards,
  };
}

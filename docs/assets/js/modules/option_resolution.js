export function createOptionResolutionHelpers({
  state,
  normalizeActionRowScope,
  resolveOptionScope,
  suppressCardCollapse,
  api,
  upsertOptionForScope,
  syncActiveScopeOptions,
  renderCards,
  fetchPreviewOptionPayload,
  previewSpecFromOptionPayload,
  optionDisplaySpec,
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
  sanitizePreviewSpecForRender,
  renderSpec,
  renderOptionCardThumbnail,
  el,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  setStatus,
  latestOptionSnapshot,
  optionScopeFor,
  delay,
  previewOpacity,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
}) {
  function clonePreviewSpecSafe(spec) {
    if (!spec || typeof spec !== "object") return null;
    try {
      return JSON.parse(JSON.stringify(spec));
    } catch (_) {
      return spec;
    }
  }

  function refreshStableHoverBaseline(optionId, previewSpec) {
    if (!(state.stableHoverBaselineByOptionId instanceof Map)) return;
    const optionToken = String(optionId || "").trim();
    if (!optionToken) return;
    if (!previewSpec || typeof previewSpec !== "object") {
      state.stableHoverBaselineByOptionId.delete(optionToken);
      return;
    }
    state.stableHoverBaselineByOptionId.set(optionToken, clonePreviewSpecSafe(previewSpec));
  }

  function refreshPreviewThumbnailBaseline(optionId, displaySpecHash, previewSpec) {
    if (!(state.previewThumbnailSpecByOptionId instanceof Map)) return;
    const optionToken = String(optionId || "").trim();
    if (!optionToken) return;
    if (!previewSpec || typeof previewSpec !== "object") {
      state.previewThumbnailSpecByOptionId.delete(optionToken);
      return;
    }
    state.previewThumbnailSpecByOptionId.set(optionToken, {
      displaySpecHash: String(displaySpecHash || "").trim(),
      spec: clonePreviewSpecSafe(previewSpec),
    });
  }

  function optionCardThumbNode(optionId) {
    const cardsContainer = el && el.cardsContainer instanceof HTMLElement ? el.cardsContainer : null;
    if (!(cardsContainer instanceof HTMLElement)) return null;
    const token = String(optionId || "").trim();
    if (!token) return null;
    const escaped = cssEscapeAttrToken(token);
    const card = cardsContainer.querySelector(`.option-card.post-mark-card[data-option-id="${escaped}"]`);
    if (!(card instanceof HTMLElement)) return null;
    const thumb = card.querySelector(".option-card-thumb");
    return thumb instanceof HTMLElement ? thumb : null;
  }

  function latestOptionById(optionId, preferredScope = null) {
    const token = String(optionId || "").trim();
    if (!token) return null;
    const scope = preferredScope ? normalizeActionRowScope(preferredScope) : null;
    if (scope && Array.isArray(state.optionsByScope && state.optionsByScope[scope])) {
      const scopedMatch = state.optionsByScope[scope].find((item) => String(item && item.option_id ? item.option_id : "") === token);
      if (scopedMatch) return scopedMatch;
    }
    for (const scoped of Object.values(state.optionsByScope || {})) {
      if (!Array.isArray(scoped)) continue;
      const match = scoped.find((item) => String(item && item.option_id ? item.option_id : "") === token);
      if (match) return match;
    }
    if (Array.isArray(state.options)) {
      return state.options.find((item) => String(item && item.option_id ? item.option_id : "") === token) || null;
    }
    return null;
  }

  function cssEscapeAttrToken(rawToken) {
    if (typeof CSS !== "undefined" && CSS && typeof CSS.escape === "function") {
      return CSS.escape(rawToken);
    }
    return String(rawToken).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  }

  function clampScrollPosition(position, maxPosition) {
    const numeric = Number(position);
    if (!Number.isFinite(numeric)) return 0;
    return Math.max(0, Math.min(Math.max(0, Number(maxPosition) || 0), numeric));
  }

  const OPTION_SCROLL_SELECTORS = [
    ".card-body",
    ".pending-inputs",
    ".agent-action-rail",
    ".agent-member-panel-host",
    ".member-rail",
    ".member-inputs",
    ".multi-select-list",
  ];

  function captureOptionInnerScrollSnapshot(cardsContainer, optionId) {
    if (!(cardsContainer instanceof HTMLElement)) return null;
    const token = String(optionId || "").trim();
    if (!token) return null;
    const escaped = cssEscapeAttrToken(token);
    const card = cardsContainer.querySelector(`.option-card.post-mark-card[data-option-id="${escaped}"]`);
    if (!(card instanceof HTMLElement)) return null;
    const scrollBySelector = {};
    OPTION_SCROLL_SELECTORS.forEach((selector) => {
      const nodes = Array.from(card.querySelectorAll(selector)).filter((node) => node instanceof HTMLElement);
      if (nodes.length === 0) return;
      scrollBySelector[selector] = nodes.map((node) => ({
        left: Number(node.scrollLeft || 0),
        top: Number(node.scrollTop || 0),
      }));
    });
    return {
      optionId: token,
      scrollBySelector,
    };
  }

  function restoreOptionInnerScrollSnapshot(cardsContainer, snapshot) {
    if (!(cardsContainer instanceof HTMLElement)) return true;
    if (!snapshot || typeof snapshot !== "object") return true;
    const token = String(snapshot.optionId || "").trim();
    if (!token) return true;
    const escaped = cssEscapeAttrToken(token);
    const card = cardsContainer.querySelector(`.option-card.post-mark-card[data-option-id="${escaped}"]`);
    if (!(card instanceof HTMLElement)) return false;
    let pendingDeferRestore = false;
    const scrollBySelector = snapshot && typeof snapshot.scrollBySelector === "object" ? snapshot.scrollBySelector : {};
    OPTION_SCROLL_SELECTORS.forEach((selector) => {
      const saved = Array.isArray(scrollBySelector[selector]) ? scrollBySelector[selector] : [];
      if (saved.length === 0) return;
      const nodes = Array.from(card.querySelectorAll(selector)).filter((node) => node instanceof HTMLElement);
      nodes.forEach((node, index) => {
        const snap = saved[index];
        if (!snap || typeof snap !== "object") return;
        if (Number.isFinite(Number(snap.left))) {
          const maxLeft = Math.max(0, node.scrollWidth - node.clientWidth);
          if (maxLeft > 0 || Number(snap.left) <= 0) {
            node.scrollLeft = clampScrollPosition(snap.left, maxLeft);
          } else {
            pendingDeferRestore = true;
          }
        }
        if (Number.isFinite(Number(snap.top))) {
          const maxTop = Math.max(0, node.scrollHeight - node.clientHeight);
          if (maxTop > 0 || Number(snap.top) <= 0) {
            node.scrollTop = clampScrollPosition(snap.top, maxTop);
          } else {
            pendingDeferRestore = true;
          }
        }
      });
    });

    // Backward compatibility for snapshots captured before selector-based storage.
    const legacyMemberRail = card.querySelector(".member-rail.agent-horizontal");
    if (
      legacyMemberRail instanceof HTMLElement &&
      Number.isFinite(Number(snapshot.memberRailLeft)) &&
      !Array.isArray(scrollBySelector[".member-rail"])
    ) {
      const maxLeft = Math.max(0, legacyMemberRail.scrollWidth - legacyMemberRail.clientWidth);
      if (maxLeft > 0 || Number(snapshot.memberRailLeft) <= 0) {
        legacyMemberRail.scrollLeft = clampScrollPosition(snapshot.memberRailLeft, maxLeft);
      } else {
        pendingDeferRestore = true;
      }
    }
    const legacyCardBody = card.querySelector(".card-body");
    if (
      legacyCardBody instanceof HTMLElement &&
      Number.isFinite(Number(snapshot.cardBodyTop)) &&
      !Array.isArray(scrollBySelector[".card-body"])
    ) {
      const maxTop = Math.max(0, legacyCardBody.scrollHeight - legacyCardBody.clientHeight);
      if (maxTop > 0 || Number(snapshot.cardBodyTop) <= 0) {
        legacyCardBody.scrollTop = clampScrollPosition(snapshot.cardBodyTop, maxTop);
      } else {
        pendingDeferRestore = true;
      }
    }
    const legacyMemberInputs = Array.from(card.querySelectorAll(".member-rail.agent-horizontal .member-inputs"));
    if (
      Array.isArray(snapshot.memberInputTops) &&
      snapshot.memberInputTops.length > 0 &&
      !Array.isArray(scrollBySelector[".member-inputs"])
    ) {
      legacyMemberInputs.forEach((node, index) => {
        if (!(node instanceof HTMLElement)) return;
        const top = snapshot.memberInputTops[index];
        if (!Number.isFinite(Number(top))) return;
        const maxTop = Math.max(0, node.scrollHeight - node.clientHeight);
        if (maxTop > 0 || Number(top) <= 0) {
          node.scrollTop = clampScrollPosition(top, maxTop);
        } else {
          pendingDeferRestore = true;
        }
      });
    }
    return !pendingDeferRestore;
  }

  function isOptionCardInteractivelyActive(cardsContainer, optionId) {
    const token = String(optionId || "").trim();
    if (!token) return false;
    const hoveredToken = String(state.hoveredOptionId || "").trim();
    const ownerToken = String(state.agentInteractionOwnerOptionId || "").trim();
    const collapseSuppressed = Date.now() < Number(state.suppressCardCollapseUntil || 0);
    if (collapseSuppressed && (hoveredToken === token || ownerToken === token)) {
      return true;
    }
    if (!(cardsContainer instanceof HTMLElement)) return false;
    const escaped = cssEscapeAttrToken(token);
    const card = cardsContainer.querySelector(`.option-card.post-mark-card[data-option-id="${escaped}"]`);
    if (!(card instanceof HTMLElement)) return false;
    if (card.matches(":hover")) return true;
    if (document.activeElement instanceof Element && card.contains(document.activeElement)) {
      return true;
    }
    // During agent-mode rerender, pointer can transiently drop card :hover even while
    // the user is still interacting in the same cards container.
    if (cardsContainer.matches(":hover")) {
      if (hoveredToken === token || ownerToken === token) return true;
    }
    return false;
  }

  function hoveredOptionTokenFromDom(cardsContainer) {
    if (!(cardsContainer instanceof HTMLElement)) return "";
    const hoveredCard = cardsContainer.querySelector(".option-card.post-mark-card:hover");
    if (!(hoveredCard instanceof HTMLElement)) return "";
    return String(hoveredCard.dataset.optionId || "").trim();
  }

  function valuesDeepEqual(left, right) {
    if (left === right) return true;
    if (Number.isNaN(left) && Number.isNaN(right)) return true;
    const leftType = typeof left;
    const rightType = typeof right;
    if (leftType !== rightType) return false;
    if (left == null || right == null) return false;
    if (leftType !== "object") return false;
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch (_) {
      return false;
    }
  }

  function runtimeResolveError(reason) {
    const reasonToken = String(reason || "unknown").trim().toLowerCase() || "unknown";
    if (typeof bumpClientRuntimeFallback === "function") {
      bumpClientRuntimeFallback("resolve", reasonToken);
    }
    if (typeof setStatus === "function") {
      setStatus(`Client runtime required (resolve): ${reasonToken}`);
    }
  }

  async function resolveInputImpl(optionId, inputId, value, autoCommit = false, opts = {}) {
    if (state.interactionLocked) return;
    const optionToken = String(optionId || "").trim();
    const rerender = !(opts && opts.rerender === false);
    const triggerPending = opts && opts.triggerPending ? opts.triggerPending : null;
    const allowPreviewRender = !(opts && opts.preview === false);
    const requestedScope = opts && opts.scope ? normalizeActionRowScope(opts.scope) : null;
    const optionScope = resolveOptionScope(optionId, requestedScope);
    const latestBeforeResolve = latestOptionById(optionToken, optionScope);
    if (latestBeforeResolve && Array.isArray(latestBeforeResolve.pending_inputs)) {
      const pendingSnapshot = latestBeforeResolve.pending_inputs.find(
        (item) => String(item && item.input_id ? item.input_id : "") === String(inputId || "")
      );
      const isAlreadySelected = String(pendingSnapshot && pendingSnapshot.status ? pendingSnapshot.status : "") === "selected";
      if (isAlreadySelected && valuesDeepEqual(pendingSnapshot && pendingSnapshot.resolved_value, value)) {
        return latestBeforeResolve;
      }
    }
    const planningMode = String(
      latestBeforeResolve && latestBeforeResolve.planning_mode ? latestBeforeResolve.planning_mode : ""
    )
      .trim()
      .toLowerCase();
    const sessionMode = String(state && state.state && state.state.recommendation_mode ? state.state.recommendation_mode : "")
      .trim()
      .toLowerCase();
    const isAgentResolve = planningMode === "agent" || sessionMode === "agent";
    const pendingAgentResolveOptionIds = state.agentPendingResolveOptionIds instanceof Set
      ? state.agentPendingResolveOptionIds
      : (state.agentPendingResolveOptionIds = new Set());
    if (isAgentResolve && optionToken) {
      pendingAgentResolveOptionIds.add(optionToken);
      state.agentInteractionOwnerOptionId = optionToken;
      state.hoveredOptionId = optionToken;
      state.expandedOptionId = optionToken;
      suppressCardCollapse(420);
    } else if (
      rerender &&
      optionToken &&
      (
        String(state.expandedOptionId || "").trim() === optionToken ||
        String(state.hoveredOptionId || "").trim() === optionToken
      )
    ) {
      // Keep the active one-step card expanded while input resolve rerenders the DOM.
      state.hoveredOptionId = optionToken;
      state.expandedOptionId = optionToken;
      suppressCardCollapse(280);
    } else if (String(state.expandedOptionId || "") === optionToken) {
      suppressCardCollapse();
    }
    const lockKey = `${optionId}::${inputId}`;
    if (state.resolvingInputIds.has(lockKey)) return;
    const cardsContainer = el && el.cardsContainer instanceof HTMLElement ? el.cardsContainer : null;
    const scrollSnapshot =
      rerender && cardsContainer
        ? {
            left: Number(cardsContainer.scrollLeft || 0),
            top: Number(cardsContainer.scrollTop || 0),
          }
        : null;
    const optionInnerScrollSnapshot =
      rerender && cardsContainer
        ? captureOptionInnerScrollSnapshot(cardsContainer, optionId)
        : null;
    state.resolvingInputIds.add(lockKey);
    try {
      const resolveRuntimeEnabled =
        typeof shouldUseClientRuntimeFeature === "function" &&
        shouldUseClientRuntimeFeature("resolve");
      if (!resolveRuntimeEnabled) {
        runtimeResolveError("feature_disabled");
        return null;
      }
      if (typeof callClientRuntimeWorker !== "function") {
        runtimeResolveError("worker_unavailable");
        return null;
      }

      const workerResult = await callClientRuntimeWorker(
        "resolve_input",
        {
          session_id: state.sessionId,
          option_id: optionId,
          input_id: inputId,
          value,
          recommendation_scope: optionScope,
          option: latestBeforeResolve,
          dataset_columns:
            state &&
            state.state &&
            Array.isArray(state.state.available_columns)
              ? state.state.available_columns
              : [],
        },
        1600
      );
      if (workerResult && typeof workerResult === "object" && workerResult.unsupported) {
        runtimeResolveError(`worker_${String(workerResult.reason || "unsupported").trim().toLowerCase()}`);
        return null;
      }
      if (!workerResult || typeof workerResult.option !== "object") {
        runtimeResolveError("worker_invalid_result");
        return null;
      }
      const payload = { option: workerResult.option, resolved_by_worker: true };
      const updated = payload.option;
      upsertOptionForScope(optionScope, updated);
      syncActiveScopeOptions();
      if (rerender) {
        renderCards();
        if (scrollSnapshot && cardsContainer) {
          const restoreCardsScroll = () => {
            const maxLeft = Math.max(0, cardsContainer.scrollWidth - cardsContainer.clientWidth);
            const maxTop = Math.max(0, cardsContainer.scrollHeight - cardsContainer.clientHeight);
            const nextLeft = Math.max(0, Math.min(scrollSnapshot.left, maxLeft));
            const nextTop = Math.max(0, Math.min(scrollSnapshot.top, maxTop));
            cardsContainer.scrollLeft = nextLeft;
            cardsContainer.scrollTop = nextTop;
            return restoreOptionInnerScrollSnapshot(cardsContainer, optionInnerScrollSnapshot);
          };
          const scheduleRestoreRetries = () => {
            const delaysMs = [0, 24, 80, 160, 280, 420];
            delaysMs.forEach((delayMs) => {
              const runRestore = () => {
                restoreCardsScroll();
              };
              if (delayMs === 0) {
                if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
                  window.requestAnimationFrame(runRestore);
                } else {
                  runRestore();
                }
                return;
              }
              if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
                window.setTimeout(runRestore, delayMs);
              } else {
                runRestore();
              }
            });
          };
          if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
            scheduleRestoreRetries();
          } else {
            restoreCardsScroll();
          }
        } else if (optionInnerScrollSnapshot && cardsContainer) {
          const restoreInnerOnly = () => restoreOptionInnerScrollSnapshot(cardsContainer, optionInnerScrollSnapshot);
          const scheduleInnerRestoreRetries = () => {
            const delaysMs = [0, 24, 80, 160, 280, 420];
            delaysMs.forEach((delayMs) => {
              const runRestore = () => {
                restoreInnerOnly();
              };
              if (delayMs === 0) {
                if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
                  window.requestAnimationFrame(runRestore);
                } else {
                  runRestore();
                }
                return;
              }
              if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
                window.setTimeout(runRestore, delayMs);
              } else {
                runRestore();
              }
            });
          };
          if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
            scheduleInnerRestoreRetries();
          } else {
            restoreInnerOnly();
          }
        }
      }
      if (allowPreviewRender && state.hoveredOptionId === optionId) {
        let previewSpec = null;
        const resolvedByWorker = Boolean(payload && payload.resolved_by_worker);
        if (resolvedByWorker) {
          previewSpec = optionDisplaySpec(updated) || canonicalOptionSpec(updated);
        } else {
          try {
            const payloadBundle = await fetchPreviewOptionPayload(updated, optionScope);
            const payload =
              payloadBundle && payloadBundle.payload && typeof payloadBundle.payload === "object"
                ? payloadBundle.payload
                : null;
            const payloadDisplaySpecHash = String(payload && payload.display_spec_hash ? payload.display_spec_hash : "").trim();
            if (isStaleRenderPayload(optionId, payloadDisplaySpecHash)) {
              return updated;
            }
            previewSpec = previewSpecFromOptionPayload(updated, payloadBundle);
          } catch (_) {
            previewSpec = canonicalOptionSpec(updated) || optionDisplaySpec(updated);
          }
        }
        if (previewSpec) {
          const safePreviewSpec = sanitizePreviewSpecForRender(previewSpec, canonicalOptionSpec(updated) || optionDisplaySpec(updated) || previewSpec);
          const rendered = safePreviewSpec
            ? await renderSpec(el.ghostView, safePreviewSpec, previewOpacity)
            : false;
          if (rendered) {
            const displaySpecHash = canonicalDisplaySpecHash(updated);
            refreshStableHoverBaseline(optionId, safePreviewSpec);
            refreshPreviewThumbnailBaseline(optionId, displaySpecHash, safePreviewSpec);
            const thumbHost = optionCardThumbNode(optionId);
            if (thumbHost instanceof HTMLElement && typeof renderOptionCardThumbnail === "function") {
              try {
                await renderOptionCardThumbnail(thumbHost, safePreviewSpec, {
                  fitMode: "fit_height",
                  optionId,
                  displaySpecHash,
                  fallbackSnapshotKey: `${optionId}|fit_height|${displaySpecHash || "nohash"}`,
                  useLastGoodFallback: false,
                });
              } catch (_) {
                // Ignore thumbnail refresh failures; ghost preview remains authoritative.
              }
            }
            renderCodeDiff(getDisplayedCurrentSpec(), safePreviewSpec);
          }
        }
      }
      void autoCommit;
      void triggerPending;
      return updated;
    } catch (err) {
      runtimeResolveError(`worker_error_${String(err && err.message ? err.message : err).trim().toLowerCase()}`);
    } finally {
      state.resolvingInputIds.delete(lockKey);
      if (isAgentResolve && optionToken && pendingAgentResolveOptionIds instanceof Set) {
        const interactivelyActive = isOptionCardInteractivelyActive(cardsContainer, optionToken);
        const domHoveredToken = hoveredOptionTokenFromDom(cardsContainer);
        const ownerToken = String(state.agentInteractionOwnerOptionId || "").trim();
        const hoveredToken = String(state.hoveredOptionId || "").trim();
        const ownerOrHoverMatches = ownerToken === optionToken || hoveredToken === optionToken;
        const domHoverMovedToOtherCard = Boolean(domHoveredToken) && domHoveredToken !== optionToken;
        const shouldRetainInteraction =
          interactivelyActive ||
          (ownerOrHoverMatches && !domHoverMovedToOtherCard);
        pendingAgentResolveOptionIds.delete(optionToken);
        if (shouldRetainInteraction) {
          state.agentInteractionOwnerOptionId = optionToken;
          state.hoveredOptionId = optionToken;
          state.expandedOptionId = optionToken;
          suppressCardCollapse(420);
        } else {
          if (String(state.agentInteractionOwnerOptionId || "").trim() === optionToken) {
            state.agentInteractionOwnerOptionId = null;
          }
          if (String(state.hoveredOptionId || "").trim() === optionToken) {
            state.hoveredOptionId = null;
          }
          if (String(state.expandedOptionId || "").trim() === optionToken) {
            state.expandedOptionId = null;
          }
        }
      }
    }
  }

  async function validateOptionSnapshotImpl(optionLike, scope = null) {
    const latest = latestOptionSnapshot(optionLike, scope);
    if (!latest || !latest.option_id || !state.sessionId) return latest || null;
    const optionScope = optionScopeFor(latest, scope);
    try {
      const payload = await api(`/api/session/${state.sessionId}/options/${latest.option_id}/validate`, {
        method: "POST",
        body: JSON.stringify({ recommendation_scope: optionScope, option: latest }),
      });
      const updated = payload && payload.option && typeof payload.option === "object" ? payload.option : latest;
      upsertOptionForScope(optionScope, updated);
      syncActiveScopeOptions();
      return updated;
    } catch (_) {
      return latest;
    }
  }

  function pendingResolveKey(optionId, inputId) {
    return `${optionId}::${inputId}`;
  }

  async function flushPendingResolveByKey(key) {
    if (state.pendingResolveInFlight.has(key)) return;
    state.pendingResolveInFlight.add(key);
    try {
      while (state.pendingResolveValues.has(key)) {
        const queued = state.pendingResolveValues.get(key);
        state.pendingResolveValues.delete(key);
        if (!queued) break;
        const queueNoRerender = Boolean(queued.noRerender);
        const queueNoPreview = Boolean(queued.noPreview);
        const latest = latestOptionById(queued.optionId, queued.scope || null);
        const planningMode = String(latest && latest.planning_mode ? latest.planning_mode : "").trim().toLowerCase();
        const sessionMode = String(state && state.state && state.state.recommendation_mode ? state.state.recommendation_mode : "")
          .trim()
          .toLowerCase();
        const useFastNoRerender = queueNoRerender || planningMode === "agent" || sessionMode === "agent";
        const useFastNoPreview = queueNoPreview || useFastNoRerender;
        await resolveInputImpl(queued.optionId, queued.inputId, queued.value, false, {
          rerender: !useFastNoRerender,
          preview: !useFastNoPreview,
          scope: queued.scope || null,
        });
      }
    } finally {
      state.pendingResolveInFlight.delete(key);
    }
  }

  function schedulePendingResolveImpl(optionId, inputId, value, scope = null, opts = {}) {
    const key = pendingResolveKey(optionId, inputId);
    state.pendingResolveValues.set(key, {
      optionId,
      inputId,
      value,
      scope,
      noRerender: Boolean(opts && opts.noRerender),
      noPreview: Boolean(opts && opts.noPreview),
    });
    void flushPendingResolveByKey(key);
  }

  function flushPendingResolveImpl(optionId, inputId, scope = null, opts = {}) {
    const key = pendingResolveKey(optionId, inputId);
    const queued = state.pendingResolveValues.get(key);
    if (queued) {
      if (scope && !queued.scope) queued.scope = scope;
      if (opts && opts.noRerender) queued.noRerender = true;
      if (opts && opts.noPreview) queued.noPreview = true;
      state.pendingResolveValues.set(key, queued);
    }
    return flushPendingResolveByKey(key);
  }

  async function waitForOptionInputSettledImpl(optionId, timeoutMs = 3000) {
    const optionToken = String(optionId || "");
    if (!optionToken) return;
    const prefix = `${optionToken}::`;
    const keysToFlush = new Set();
    state.pendingResolveValues.forEach((_value, key) => {
      if (String(key || "").startsWith(prefix)) keysToFlush.add(key);
    });
    state.pendingResolveInFlight.forEach((key) => {
      if (String(key || "").startsWith(prefix)) keysToFlush.add(key);
    });
    for (const key of keysToFlush) {
      await flushPendingResolveByKey(key);
    }

    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      let pending = false;
      state.pendingResolveValues.forEach((_value, key) => {
        if (String(key || "").startsWith(prefix)) pending = true;
      });
      if (!pending) {
        state.pendingResolveInFlight.forEach((key) => {
          if (String(key || "").startsWith(prefix)) pending = true;
        });
      }
      if (!pending) {
        state.resolvingInputIds.forEach((key) => {
          if (String(key || "").startsWith(prefix)) pending = true;
        });
      }
      if (!pending) return;
      await delay(16);
    }
  }

  return {
    resolveInputImpl,
    validateOptionSnapshotImpl,
    schedulePendingResolveImpl,
    flushPendingResolveImpl,
    waitForOptionInputSettledImpl,
  };
}

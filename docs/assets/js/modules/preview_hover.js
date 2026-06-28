export function createPreviewHoverHelpers({
  state,
  el,
  api,
  latestOptionSnapshot,
  optionScopeFor,
  getOptionLayerSyncMode,
  sanitizePreviewSpecForRender,
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  fetchSafeHoverPreviewSpec,
  buildLocalDisplayPreviewSpec,
  buildLocalAggregateHoverPreview,
  findOptionById,
  clearGhost,
  buildAddMarkPreviewSpec,
  renderOptionCardThumbnail,
  previewOpacity,
  setStatus,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
}) {
  void api;

  function runtimeError(feature, reason) {
    const featureToken = String(feature || "runtime").trim().toLowerCase() || "runtime";
    const reasonToken = String(reason || "unknown").trim().toLowerCase() || "unknown";
    if (typeof bumpClientRuntimeFallback === "function") {
      bumpClientRuntimeFallback(featureToken, reasonToken);
    }
    if (typeof setStatus === "function") {
      setStatus(`Client runtime required (${featureToken}): ${reasonToken}`);
    }
  }

  function cssEscapeAttrToken(rawToken) {
    if (typeof CSS !== "undefined" && CSS && typeof CSS.escape === "function") {
      return CSS.escape(rawToken);
    }
    return String(rawToken).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  }

  function optionCardNode(optionId) {
    if (!(el.cardsContainer instanceof HTMLElement)) return null;
    const token = String(optionId || "").trim();
    if (!token) return null;
    const escapedToken = cssEscapeAttrToken(token);
    return el.cardsContainer.querySelector(`.option-card.post-mark-card[data-option-id="${escapedToken}"]`);
  }

  function optionThumbNode(optionId) {
    const card = optionCardNode(optionId);
    if (!(card instanceof HTMLElement)) return null;
    const thumb = card.querySelector(".option-card-thumb");
    if (!(thumb instanceof HTMLElement)) return null;
    return { card, thumb };
  }

  function optionThumbnailFitMode(cardNode) {
    if (!(cardNode instanceof HTMLElement)) return "contain";
    if (cardNode.classList.contains("agent-mode-card")) return "fit_height";
    return "contain";
  }

  function optionLatestDisplayHash(optionId, scope = null) {
    const latest = findOptionById(optionId, scope) || findOptionById(optionId);
    return canonicalDisplaySpecHash(latest);
  }

  const previewThumbnailSpecByOption = state.previewThumbnailSpecByOptionId instanceof Map
    ? state.previewThumbnailSpecByOptionId
    : (state.previewThumbnailSpecByOptionId = new Map());
  const clonePreviewValue = (value) => {
    if (!value || typeof value !== "object") return null;
    if (typeof structuredClone === "function") {
      try {
        return structuredClone(value);
      } catch (_) {
        // Fall through.
      }
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_) {
      return value;
    }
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
  const stampGhostPreviewToken = (optionId, spec) => {
    if (!(el.ghostView instanceof HTMLElement)) return;
    const token = String(optionId || "").trim();
    if (!token) {
      el.ghostView.removeAttribute("data-preview-option-id");
      stampRenderHashToken(el.ghostView, null);
      return;
    }
    el.ghostView.setAttribute("data-preview-option-id", token);
    stampRenderHashToken(el.ghostView, spec);
  };
  const isActivePreviewRequest = (requestSeq, optionId) => {
    const token = String(optionId || "").trim();
    if (!token) return false;
    if (Number(requestSeq) !== Number(state.previewRequestSeq || 0)) return false;
    if (state.interactionLocked) return false;
    return String(state.hoveredOptionId || "").trim() === token;
  };
  async function renderGhostPreviewForOptionSpec(optionId, previewSpec, requestSeq = null, fallbackSpec = null) {
    const token = String(optionId || "").trim();
    if (!token) return false;
    const safePreviewSpec = sanitizePreviewSpecForRender(previewSpec, fallbackSpec || previewSpec);
    if (!safePreviewSpec || typeof safePreviewSpec !== "object") return false;
    if (requestSeq !== null && !isActivePreviewRequest(requestSeq, token)) return false;
    const rendered = await renderSpec(el.ghostView, safePreviewSpec, previewOpacity);
    if (!rendered) return false;
    if (requestSeq !== null && !isActivePreviewRequest(requestSeq, token)) return false;
    stampGhostPreviewToken(token, safePreviewSpec);
    return true;
  }

  async function syncOptionThumbnailWithPreview(optionId, previewSpec, requestSeq = null, fallbackSpec = null) {
    if (requestSeq !== null && !isActivePreviewRequest(requestSeq, optionId)) return false;
    const thumbBundle = optionThumbNode(optionId);
    if (!thumbBundle) return false;
    const rendered = await renderOptionThumbnail(optionId, previewSpec, fallbackSpec);
    if (requestSeq !== null && !isActivePreviewRequest(requestSeq, optionId)) return false;
      if (rendered) {
        stampRenderHashToken(thumbBundle.thumb, previewSpec);
        const token = String(optionId || "").trim();
        if (token) {
          const cloned = clonePreviewValue(previewSpec);
          if (cloned && typeof cloned === "object") {
            previewThumbnailSpecByOption.set(token, {
              displaySpecHash: optionLatestDisplayHash(optionId),
              spec: cloned,
            });
          }
        }
      }
    return Boolean(rendered);
  }

  async function renderOptionThumbnail(optionId, previewSpec, fallbackSpec = null) {
    if (state.interactionLocked) return false;
    const thumbBundle = optionThumbNode(optionId);
    if (!thumbBundle) return false;
    const safePreviewSpec = sanitizePreviewSpecForRender(previewSpec, fallbackSpec);
    if (!safePreviewSpec || typeof safePreviewSpec !== "object") return false;
    const fitMode = optionThumbnailFitMode(thumbBundle.card);
    return renderOptionCardThumbnail(thumbBundle.thumb, safePreviewSpec, {
      fitMode,
      optionId,
      displaySpecHash: optionLatestDisplayHash(optionId),
      useLastGoodFallback: false,
    });
  }

  async function previewPendingValueImpl(option, pending, value) {
    if (state.interactionLocked) return;
    if (value === undefined) return;
    const hintedScope = optionScopeFor(option);
    const latest = latestOptionSnapshot(option, hintedScope);
    if (!latest || !latest.final_spec) return;
    const optionScope = optionScopeFor(latest, hintedScope);
    const optionId = String(latest.option_id || option.option_id || "").trim();
    if (!optionId) return;
    state.hoveredOptionId = optionId;
    state.previewRequestSeq += 1;
    const requestSeq = state.previewRequestSeq;
    const syncMode = getOptionLayerSyncMode(latest);
    const pendingKind = String(pending && pending.kind ? pending.kind : "").trim().toLowerCase();
    const pendingWidget = String(pending && pending.ui_widget ? pending.ui_widget : "").trim().toLowerCase();
    const isSliderPending = pendingKind === "number" && pendingWidget === "slider";
    const previewClientRuntimeEnabled =
      typeof shouldUseClientRuntimeFeature === "function" &&
      shouldUseClientRuntimeFeature("preview");
    if (!previewClientRuntimeEnabled) {
      runtimeError("preview", "feature_disabled");
      return;
    }
    const shouldTryLocalPreview =
      typeof buildLocalDisplayPreviewSpec === "function" &&
      // Prefer local preview first (including field mapping) so hover preview stays responsive
      // even when worker preview rejects sync/composed display combinations.
      (isSliderPending || previewClientRuntimeEnabled);

    if (shouldTryLocalPreview) {
      try {
        const localPreviewSpec = buildLocalDisplayPreviewSpec(latest, pending, value, syncMode);
        if (localPreviewSpec && typeof localPreviewSpec === "object") {
          const rendered = await renderGhostPreviewForOptionSpec(
            optionId,
            localPreviewSpec,
            requestSeq,
            canonicalOptionSpec(latest)
          );
          if (requestSeq !== state.previewRequestSeq) return;
          if (state.hoveredOptionId !== optionId) return;
          if (rendered) {
            const synced = await syncOptionThumbnailWithPreview(
              optionId,
              localPreviewSpec,
              requestSeq,
              canonicalOptionSpec(latest)
            );
            if (!synced) {
              runtimeError("preview", "thumbnail_sync_failed");
              clearGhost();
              renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
              return;
            }
            if (requestSeq !== state.previewRequestSeq) return;
            if (state.hoveredOptionId !== optionId) return;
            renderCodeDiff(getDisplayedCurrentSpec(), localPreviewSpec);
            return;
          }
        }
      } catch (_) {
        runtimeError("preview", "local_preview_error");
      }
    }

    if (typeof callClientRuntimeWorker !== "function") {
      runtimeError("preview", "worker_unavailable");
      return;
    }
    try {
      const workerResult = await callClientRuntimeWorker(
        "preview_input",
        {
          session_id: state.sessionId,
          option_id: latest.option_id,
          option: latest,
          recommendation_scope: optionScope,
          input_id: pending.input_id,
          value,
          layer_sync_mode: syncMode,
          dataset_columns:
            state &&
            state.state &&
            Array.isArray(state.state.available_columns)
              ? state.state.available_columns
              : [],
        },
        1200
      );
      if (requestSeq !== state.previewRequestSeq) return;
      if (state.hoveredOptionId !== optionId) return;
      if (workerResult && typeof workerResult === "object" && workerResult.unsupported) {
        runtimeError("preview", `worker_${String(workerResult.reason || "unsupported").trim().toLowerCase()}`);
        return;
      }
      const workerPreviewSpec =
        workerResult && typeof workerResult === "object"
          ? workerResult.display_spec || workerResult.preview_spec
          : null;
      const safePreviewSpec = sanitizePreviewSpecForRender(workerPreviewSpec, canonicalOptionSpec(latest));
      if (!safePreviewSpec || typeof safePreviewSpec !== "object") {
        runtimeError("preview", "worker_invalid_result");
        return;
      }
      const rendered = await renderGhostPreviewForOptionSpec(
        optionId,
        safePreviewSpec,
        requestSeq,
        canonicalOptionSpec(latest)
      );
      if (!rendered) {
        runtimeError("preview", "preview_render_failed");
        return;
      }
      const synced = await syncOptionThumbnailWithPreview(optionId, safePreviewSpec, requestSeq, canonicalOptionSpec(latest));
      if (!synced) {
        runtimeError("preview", "thumbnail_sync_failed");
        clearGhost();
        renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
        return;
      }
      renderCodeDiff(getDisplayedCurrentSpec(), safePreviewSpec);
    } catch (err) {
      runtimeError("preview", `worker_error_${String(err && err.message ? err.message : err).trim().toLowerCase()}`);
    }
  }

  async function previewAggregateChoiceValueImpl(option, modePending, aggregatePending, aggregateValue) {
    if (state.interactionLocked) return;
    const hintedScope = optionScopeFor(option);
    const latest = latestOptionSnapshot(option, hintedScope);
    if (!latest || !latest.final_spec) return;
    const optionId = String(latest.option_id || option.option_id || "").trim();
    if (!optionId) return;
    state.hoveredOptionId = optionId;
    state.previewRequestSeq += 1;
    const requestSeq = state.previewRequestSeq;
    const previewClientRuntimeEnabled =
      typeof shouldUseClientRuntimeFeature === "function" &&
      shouldUseClientRuntimeFeature("preview");
    if (!previewClientRuntimeEnabled) {
      runtimeError("preview", "feature_disabled");
      return;
    }

    // Aggregate-op hover must preview both mode=aggregate and op=value together.
    if (typeof buildLocalAggregateHoverPreview === "function") {
      try {
        const aggregatePreviewSpec = buildLocalAggregateHoverPreview(
          latest,
          modePending,
          aggregatePending,
          aggregateValue
        );
        if (aggregatePreviewSpec && typeof aggregatePreviewSpec === "object") {
          const rendered = await renderGhostPreviewForOptionSpec(
            optionId,
            aggregatePreviewSpec,
            requestSeq,
            canonicalOptionSpec(latest)
          );
          if (requestSeq !== state.previewRequestSeq) return;
          if (state.hoveredOptionId !== optionId) return;
          if (rendered) {
            const synced = await syncOptionThumbnailWithPreview(
              optionId,
              aggregatePreviewSpec,
              requestSeq,
              canonicalOptionSpec(latest)
            );
            if (!synced) {
              runtimeError("preview", "thumbnail_sync_failed");
              clearGhost();
              renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
              return;
            }
            if (requestSeq !== state.previewRequestSeq) return;
            if (state.hoveredOptionId !== optionId) return;
            renderCodeDiff(getDisplayedCurrentSpec(), aggregatePreviewSpec);
            return;
          }
        }
      } catch (_) {
        runtimeError("preview", "local_aggregate_preview_error");
      }
    }

    // Fallback path: apply mode preview first, then aggregate-op preview.
    if (modePending && typeof modePending === "object") {
      await previewPendingValueImpl(option, modePending, "aggregate");
      if (String(state.hoveredOptionId || "").trim() !== optionId) return;
    }
    await previewPendingValueImpl(option, aggregatePending, aggregateValue);
  }

  async function restoreGhostForOptionImpl(option) {
    state.previewRequestSeq += 1;
    const requestSeq = state.previewRequestSeq;
    if (state.interactionLocked) return;
    const hintedScope = optionScopeFor(option);
    const latest = latestOptionSnapshot(option, hintedScope) || findOptionById(option.option_id, hintedScope) || option;
    const optionId = String(latest && latest.option_id ? latest.option_id : option && option.option_id ? option.option_id : "").trim();
    if (!optionId) return;
    state.hoveredOptionId = optionId;
    const previewClientRuntimeEnabled =
      typeof shouldUseClientRuntimeFeature === "function" &&
      shouldUseClientRuntimeFeature("preview");
    if (!previewClientRuntimeEnabled) {
      runtimeError("preview", "feature_disabled");
      return;
    }
    const cachedBaseline =
      state.stableHoverBaselineByOptionId instanceof Map
        ? state.stableHoverBaselineByOptionId.get(optionId)
        : null;
    if (cachedBaseline && typeof cachedBaseline === "object") {
      const baselineSpec = sanitizePreviewSpecForRender(cachedBaseline, canonicalOptionSpec(latest));
      if (baselineSpec) {
        const baselineRendered = await renderGhostPreviewForOptionSpec(
          optionId,
          baselineSpec,
          requestSeq,
          canonicalOptionSpec(latest)
        );
        if (requestSeq !== state.previewRequestSeq) return;
        if (state.hoveredOptionId !== optionId) return;
        if (baselineRendered) {
          const synced = await syncOptionThumbnailWithPreview(optionId, baselineSpec, requestSeq, canonicalOptionSpec(latest));
          if (!synced) {
            runtimeError("preview", "thumbnail_sync_failed");
            clearGhost();
            renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
            return;
          }
          renderCodeDiff(getDisplayedCurrentSpec(), baselineSpec);
          return;
        }
      }
    }

    const localBaseline = sanitizePreviewSpecForRender(canonicalOptionSpec(latest), getDisplayedCurrentSpec());
    if (localBaseline) {
      const localRendered = await renderGhostPreviewForOptionSpec(
        optionId,
        localBaseline,
        requestSeq,
        canonicalOptionSpec(latest)
      );
      if (requestSeq !== state.previewRequestSeq) return;
      if (state.hoveredOptionId !== optionId) return;
      if (localRendered) {
        const synced = await syncOptionThumbnailWithPreview(optionId, localBaseline, requestSeq, canonicalOptionSpec(latest));
        if (!synced) {
          runtimeError("preview", "thumbnail_sync_failed");
          clearGhost();
          renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
          return;
        }
        renderCodeDiff(getDisplayedCurrentSpec(), localBaseline);
        return;
      }
      runtimeError("preview", "local_restore_render_failed");
    } else {
      runtimeError("preview", "local_restore_unavailable");
    }

    const previewSpec = await fetchSafeHoverPreviewSpec(latest, hintedScope);
    if (requestSeq !== state.previewRequestSeq) return;
    if (state.hoveredOptionId !== optionId) return;
    if (previewSpec) {
      const rendered = await renderGhostPreviewForOptionSpec(
        optionId,
        previewSpec,
        requestSeq,
        canonicalOptionSpec(latest)
      );
      if (requestSeq !== state.previewRequestSeq) return;
      if (state.hoveredOptionId !== optionId) return;
      if (rendered) {
        const synced = await syncOptionThumbnailWithPreview(optionId, previewSpec, requestSeq, canonicalOptionSpec(latest));
        if (!synced) {
          runtimeError("preview", "thumbnail_sync_failed");
          clearGhost();
          renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
          return;
        }
        renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
        return;
      }
      const fallback = sanitizePreviewSpecForRender(canonicalOptionSpec(latest), getDisplayedCurrentSpec());
      if (fallback) {
        const fallbackRendered = await renderGhostPreviewForOptionSpec(
          optionId,
          fallback,
          requestSeq,
          canonicalOptionSpec(latest)
        );
        if (fallbackRendered) {
          const synced = await syncOptionThumbnailWithPreview(optionId, fallback, requestSeq, canonicalOptionSpec(latest));
          if (!synced) {
            runtimeError("preview", "thumbnail_sync_failed");
            clearGhost();
            renderCodeDiff(getDisplayedCurrentSpec(), getDisplayedCurrentSpec());
            return;
          }
          renderCodeDiff(getDisplayedCurrentSpec(), fallback);
          return;
        }
      }
      runtimeError("preview", "restore_render_failed");
      clearGhost();
    } else {
      const baseline = sanitizePreviewSpecForRender(canonicalOptionSpec(latest), getDisplayedCurrentSpec());
      if (baseline) {
        const synced = await renderOptionThumbnail(optionId, baseline, canonicalOptionSpec(latest));
        if (!synced) {
          runtimeError("preview", "thumbnail_sync_failed");
        }
      } else {
        runtimeError("preview", "restore_preview_unavailable");
      }
      clearGhost();
    }
  }

  async function previewAddMarkChoiceImpl(markId, composeMode, directionOverride = null) {
    if (state.interactionLocked) return;
    const previewSpec = buildAddMarkPreviewSpec(markId, composeMode, directionOverride);
    if (!previewSpec || typeof previewSpec !== "object") return;
    state.previewRequestSeq += 1;
    const requestSeq = state.previewRequestSeq;
    const rendered = await renderSpec(el.ghostView, previewSpec, previewOpacity);
    if (requestSeq !== state.previewRequestSeq) return;
    if (rendered) {
      if (el.ghostView instanceof HTMLElement) {
        el.ghostView.removeAttribute("data-preview-option-id");
        stampRenderHashToken(el.ghostView, previewSpec);
      }
      renderCodeDiff(getDisplayedCurrentSpec(), previewSpec);
    }
  }

  return {
    previewPendingValueImpl,
    previewAggregateChoiceValueImpl,
    restoreGhostForOptionImpl,
    previewAddMarkChoiceImpl,
  };
}

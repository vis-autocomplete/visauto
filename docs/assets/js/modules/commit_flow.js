export function createCommitFlowHelpers({
  state,
  el,
  setStatus,
  normalizeActionRowScope,
  latestOptionSnapshot,
  optionScopeFor,
  unresolvedRequiredPendingInputs,
  commitBlockedStatus,
  canExplicitCommitOptionFromUi,
  getOptionLayerSyncMode,
  setInteractionLocked,
  fetchPreviewOptionPayload,
  previewSpecFromOptionPayload,
  previewTrackSpecWithDefaults,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  canonicalOptionSpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  findOptionById,
  api,
  syncClientSessionState,
  clearOptionLayerSyncState,
  renderCodeCurrent,
  renderHistory,
  clearGhost,
  autoRecommendAndGenerate,
  resetRoundState,
  refreshSession,
  delay,
  previewOpacity,
  commitPanelAnimMs,
  isStaleRenderPayload,
  shouldUseClientRuntimeFeature,
  bumpClientRuntimeFallback,
}) {
void shouldUseClientRuntimeFeature;
void bumpClientRuntimeFallback;

function buildClientCommitOptionPayload(option) {
  const latest = option && typeof option === "object" ? option : {};
  const pendingInputs = Array.isArray(latest.pending_inputs) ? latest.pending_inputs : [];
  const members = Array.isArray(latest.members) ? latest.members : [];
  const disabledStepIndices = Array.isArray(latest.disabled_step_indices) ? latest.disabled_step_indices : [];
  const planningMode = String(latest.planning_mode || "one_step").trim().toLowerCase() === "agent" ? "agent" : "one_step";
  // Commit must use the same pending-default-resolved track spec that preview
  // uses. Otherwise cards like bar+x(quantitative) preview as histograms but
  // commit the raw unbinned encoding spec.
  const commitTrackSpec = previewTrackSpecWithDefaults(latest) || latest.final_spec;
  const commitDisplaySpec =
    canonicalOptionSpec(latest) ||
    (latest.display_spec && typeof latest.display_spec === "object" ? latest.display_spec : null);
  return {
    option_id: String(latest.option_id || "").trim(),
    members: members.map((member) => String(member || "").trim()).filter((member) => member.length > 0),
    disabled_step_indices: disabledStepIndices
      .map((index) => Number(index))
      .filter((index) => Number.isInteger(index) && index >= 0),
    target_track_id: String(latest.target_track_id || "").trim() || null,
    planning_mode: planningMode,
    final_spec: commitTrackSpec && typeof commitTrackSpec === "object" ? commitTrackSpec : {},
    pending_inputs: pendingInputs,
    validity: latest.validity && typeof latest.validity === "object" ? latest.validity : {},
    base_spec_hash: (() => {
      const steps = Array.isArray(latest.step_specs) ? latest.step_specs : [];
      if (steps.length === 0 || !steps[0] || typeof steps[0] !== "object") return "";
      return String(steps[0].input_spec_hash || "").trim();
    })(),
    display_spec: commitDisplaySpec && typeof commitDisplaySpec === "object" ? commitDisplaySpec : null,
    display_spec_hash: String(latest.display_spec_hash || "").trim(),
    regression_overlay_source_spec:
      latest.regression_overlay_source_spec && typeof latest.regression_overlay_source_spec === "object"
        ? latest.regression_overlay_source_spec
        : null,
    score: Number.isFinite(Number(latest.score)) ? Number(latest.score) : 0,
    kind: String(latest.kind || "").trim().toLowerCase() === "group" ? "group" : "node",
    status: String(latest.status || "").trim().toLowerCase() || "ready",
    action_row: String(latest.action_row || "").trim().toLowerCase() || null,
  };
}

function unlockedScopesForCommittedSession(state) {
  const session = state && state.state && typeof state.state === "object" ? state.state : null;
  if (!session) return ["encoding_only"];
  const selectedMembers = Array.isArray(session.selected_action_members)
    ? session.selected_action_members
    : [];
  const hasCommittedEncoding = selectedMembers.some((member) =>
    String(member || "").trim().startsWith("encode.map.")
  );
  return hasCommittedEncoding
    ? ["encoding_only", "transform_scale_only", "style_only"]
    : ["encoding_only"];
}

function primeRowsForPostCommitRefresh(state) {
  const unlockedScopes = unlockedScopesForCommittedSession(state);
  state.recommendedByScope = {};
  state.options = [];
  state.optionsByScope = {};
  state.rowErrors = {};
  state.rowLoadingScopes = new Set(unlockedScopes);
  state.hoveredOptionId = null;
  state.expandedOptionId = null;
  const activeScope = String(state.activeActionRowScope || "").trim();
  if (!unlockedScopes.includes(activeScope)) {
    state.activeActionRowScope = "encoding_only";
  }
}

async function commitOptionImpl(option, opts = {}) {
  if (state.interactionLocked) return;
  const requestedScope = opts && opts.scope ? normalizeActionRowScope(opts.scope) : null;
  const forceCurrentFinal = Boolean(opts && opts.forceCurrentFinal);
  const latest = latestOptionSnapshot(option, requestedScope);
  if (!latest) {
    setStatus("Option is not available anymore.");
    return;
  }
  const optionScope = optionScopeFor(latest, requestedScope);
  const currentSnapshot = findOptionById(latest.option_id, optionScope);
  if (!currentSnapshot) {
    setStatus("Option is stale. Re-hover the latest card before committing.");
    return;
  }
  const unresolvedRequired = unresolvedRequiredPendingInputs(latest);
  if (unresolvedRequired.length > 0) {
    commitBlockedStatus(latest);
    return;
  }
  if (!forceCurrentFinal && !canExplicitCommitOptionFromUi(latest)) {
    // Keep a local guard, but allow caller to bypass when backend validity is already proven.
    commitBlockedStatus(latest);
    return;
  }
  const layerSyncMode = getOptionLayerSyncMode(latest);
  setInteractionLocked(true);
  let lockReleased = false;
  const releaseLock = () => {
    if (lockReleased) return;
    lockReleased = true;
    setInteractionLocked(false);
  };
  try {
    let commitPreviewSpec = null;
    try {
      const payloadBundle = await fetchPreviewOptionPayload(latest, optionScope, layerSyncMode);
      const payload =
        payloadBundle && payloadBundle.payload && typeof payloadBundle.payload === "object"
          ? payloadBundle.payload
          : null;
      const payloadDisplaySpecHash = String(payload && payload.display_spec_hash ? payload.display_spec_hash : "").trim();
      if (!isStaleRenderPayload(latest.option_id, payloadDisplaySpecHash)) {
        commitPreviewSpec = previewSpecFromOptionPayload(latest, payloadBundle, layerSyncMode);
      }
    } catch (_) {
      const commitPreviewTrackSpec = previewTrackSpecWithDefaults(latest);
      commitPreviewSpec =
        canonicalOptionSpec(latest) ||
        buildDisplayPreviewWithLayerSync(latest, commitPreviewTrackSpec, layerSyncMode) ||
        optionDisplaySpec(latest);
    }
    if (commitPreviewSpec) {
      await renderSpec(el.ghostView, commitPreviewSpec, previewOpacity);
      renderCodeDiff(getDisplayedCurrentSpec(), commitPreviewSpec);
    }

    const payload = await api(`/api/session/${state.sessionId}/commit-local-option`, {
      method: "POST",
      body: JSON.stringify({
        recommendation_scope: optionScope,
        layer_sync_mode: layerSyncMode,
        force_current_final: forceCurrentFinal,
        option_payload: buildClientCommitOptionPayload(latest),
      }),
    });
    await animatePreviewCommitTransitionImpl();
    syncClientSessionState(payload.state);
    clearOptionLayerSyncState();
    await renderSpec(el.currentView, state.state.current_spec, 1.0);
    const currentPanel = el.currentView.closest(".view-panel");
    if (currentPanel) currentPanel.classList.remove("current-panel-fade");
    renderCodeCurrent();
    renderHistory();
    const syncResult = payload && payload.sync_result && typeof payload.sync_result === "object" ? payload.sync_result : null;
    if (syncResult && String(syncResult.mode || "") === "sync") {
      const synced = Array.isArray(syncResult.synced_track_ids) ? syncResult.synced_track_ids.length : 0;
      const skipped = Array.isArray(syncResult.skipped_track_ids) ? syncResult.skipped_track_ids.length : 0;
      const syncKind = String(syncResult.sync_kind || "").trim().toLowerCase();
      const syncLabel = syncKind === "transform" ? "global apply" : "sync";
      setStatus(`Committed with ${syncLabel}: synced ${synced} layer(s), skipped ${skipped}.`);
    }
    clearGhost();
    primeRowsForPostCommitRefresh(state);
    releaseLock();
    await autoRecommendAndGenerate();
  } catch (err) {
    const message = String(err && err.message ? err.message : err);
    if (message.includes("stale_option_current_spec_changed")) {
      setStatus("Option became stale after chart changes. Regenerating cards...");
      releaseLock();
      resetRoundState();
      await refreshSession();
      await autoRecommendAndGenerate();
    } else {
      setStatus(`Commit failed: ${message}`);
    }
  } finally {
    releaseLock();
  }
}

async function animatePreviewCommitTransitionImpl() {
  const previewHost = el.ghostView;
  const currentHost = el.currentView;
  if (!(previewHost instanceof HTMLElement) || !(currentHost instanceof HTMLElement)) return;
  const previewRect = previewHost.getBoundingClientRect();
  const currentRect = currentHost.getBoundingClientRect();
  if (!previewRect.width || !previewRect.height || !currentRect.width || !currentRect.height) return;

  const overlay = document.createElement("div");
  overlay.className = "commit-anim-overlay";

  const previewFlight = previewHost.cloneNode(true);
  const currentFlight = currentHost.cloneNode(true);
  if (!(previewFlight instanceof HTMLElement) || !(currentFlight instanceof HTMLElement)) return;
  previewFlight.classList.add("commit-panel-flight", "commit-preview-flight");
  currentFlight.classList.add("commit-panel-flight", "commit-current-flight");
  previewFlight.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  currentFlight.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));

  const positionFlightNode = (node, rect, opacity, zIndex) => {
    node.style.left = `${rect.left}px`;
    node.style.top = `${rect.top}px`;
    node.style.width = `${rect.width}px`;
    node.style.height = `${rect.height}px`;
    node.style.opacity = String(opacity);
    node.style.zIndex = String(zIndex);
    node.style.transform = "translate(0px, 0px) scale(1, 1)";
  };
  positionFlightNode(currentFlight, currentRect, 1, 1);
  positionFlightNode(previewFlight, previewRect, previewOpacity, 2);

  const copyCanvasPixels = (sourceRoot, clonedRoot) => {
    const sourceCanvases = Array.from(sourceRoot.querySelectorAll("canvas"));
    const clonedCanvases = Array.from(clonedRoot.querySelectorAll("canvas"));
    for (let i = 0; i < Math.min(sourceCanvases.length, clonedCanvases.length); i += 1) {
      const src = sourceCanvases[i];
      const dst = clonedCanvases[i];
      if (!(src instanceof HTMLCanvasElement) || !(dst instanceof HTMLCanvasElement)) continue;
      try {
        const srcRect = src.getBoundingClientRect();
        dst.width = src.width;
        dst.height = src.height;
        dst.style.width = `${srcRect.width}px`;
        dst.style.height = `${srcRect.height}px`;
        const ctx = dst.getContext("2d");
        if (!ctx) continue;
        ctx.clearRect(0, 0, dst.width, dst.height);
        ctx.drawImage(src, 0, 0);
      } catch (_) {
        // Keep the cloned canvas if direct copy fails.
      }
    }
  };

  copyCanvasPixels(previewHost, previewFlight);
  copyCanvasPixels(currentHost, currentFlight);

  overlay.appendChild(currentFlight);
  overlay.appendChild(previewFlight);
  document.body.appendChild(overlay);

  previewHost.classList.add("commit-source-hidden");
  currentHost.classList.add("commit-source-hidden");
  try {
    const dx = currentRect.left - previewRect.left;
    const dy = currentRect.top - previewRect.top;

    await delay(16);
    previewFlight.style.transform = `translate(${dx}px, ${dy}px) scale(1, 1)`;
    previewFlight.style.opacity = "1";
    currentFlight.style.transform = "translate(-14px, 0px) scale(0.992, 0.992)";
    currentFlight.style.opacity = "0";
    await delay(commitPanelAnimMs);
  } finally {
    previewHost.classList.remove("commit-source-hidden");
    currentHost.classList.remove("commit-source-hidden");
    overlay.remove();
  }
}


  return {
    commitOptionImpl,
    animatePreviewCommitTransitionImpl,
  };
}

export function createUiOrchestrationHelpers({
  state,
  el,
  shouldShowActionRowNavigator,
  canNavigateActionRows,
  isActionRowScopeUnlocked,
  normalizeActionRowScope,
  actionRowLabel,
  switchRowByScope,
  switchRowByDelta,
  renderMarkPickerCards,
  renderPostMarkCards,
  setStatus,
  toggleMarkPicker,
  clearGhost,
  isInitialSelectedMarkStage,
  renderSelectedMarkPlaceholder,
  jumpHistoryByStep,
  switchCurrentViewTab,
  exportVisualizationPng,
  exportVisualizationSvg,
  exportVisualizationPdf,
  copyCodePanelText,
  copyDebugBundle,
  adjustCodeFontSize,
  syncCodeFontSizeUi,
  canonicalOptionSpec = null,
}) {
  function renderActionRowNavigatorImpl() {
    if (!(el.actionRowNavigator instanceof HTMLElement)) return;
    const visible = shouldShowActionRowNavigator();
    el.actionRowNavigator.classList.toggle("is-hidden", !visible);
    if (!visible) return;

    const unlocked = canNavigateActionRows();
    el.actionRowNavigator.classList.toggle("is-disabled", !unlocked);
    let activeScope = normalizeActionRowScope(state.activeActionRowScope);
    if (!isActionRowScopeUnlocked(activeScope)) {
      activeScope = "encoding_only";
    }
    state.activeActionRowScope = activeScope;
    const dots = Array.from(el.actionRowNavigator.querySelectorAll(".action-row-dot"));
    dots.forEach((dot) => {
      const scope = normalizeActionRowScope(dot.dataset.scope || "");
      const active = scope === activeScope;
      const enabled = isActionRowScopeUnlocked(scope);
      dot.classList.toggle("active", active);
      dot.disabled = !enabled;
      dot.classList.toggle("is-locked", !enabled);
      dot.setAttribute("aria-pressed", active ? "true" : "false");
      dot.setAttribute("aria-label", `${actionRowLabel(scope)} phase`);
      dot.setAttribute("aria-disabled", enabled ? "false" : "true");
    });
    if (el.phasePrevButton instanceof HTMLButtonElement) {
      el.phasePrevButton.disabled = !unlocked;
    }
    if (el.phaseNextButton instanceof HTMLButtonElement) {
      el.phaseNextButton.disabled = !unlocked;
    }
  }

  function renderCardsImpl() {
    renderActionRowNavigatorImpl();
    const markPickerMode = Boolean(state.markPickerMode);
    el.cardsContainer.classList.toggle("mark-picker-layout", markPickerMode);
    el.cardsContainer.classList.toggle("post-mark-layout", !markPickerMode);
    if (state.interactionLocked) {
      el.cardsContainer.innerHTML = "";
      state.lastRenderedCardsSignature = "";
      return;
    }
    const computePostMarkRenderSignature = () => {
      if (!state.selectedMark || markPickerMode) return "";
      const activeScope = normalizeActionRowScope(state.activeActionRowScope);
      const scoped = Array.isArray(state.optionsByScope && state.optionsByScope[activeScope])
        ? state.optionsByScope[activeScope]
        : [];
      const top = scoped.slice().sort((a, b) => {
        const scoreA = Number(a && a.score ? a.score : 0);
        const scoreB = Number(b && b.score ? b.score : 0);
        if (scoreA !== scoreB) return scoreB - scoreA;
        const idA = String(a && a.option_id ? a.option_id : "");
        const idB = String(b && b.option_id ? b.option_id : "");
        return idA.localeCompare(idB);
      }).slice(0, 5);
      const rows = top.map((option) => {
        const optionId = String(option && option.option_id ? option.option_id : "");
        const status = String(option && option.status ? option.status : "");
        const pending = Array.isArray(option && option.pending_inputs) ? option.pending_inputs : [];
        const pendingToken = pending.map((item) => {
          const inputId = String(item && item.input_id ? item.input_id : "");
          const itemStatus = String(item && item.status ? item.status : "");
          const resolved = JSON.stringify(item && Object.prototype.hasOwnProperty.call(item, "resolved_value") ? item.resolved_value : null);
          const defaultValue = JSON.stringify(item && Object.prototype.hasOwnProperty.call(item, "default_value") ? item.default_value : null);
          return `${inputId}:${itemStatus}:${resolved}:${defaultValue}`;
        }).join(",");
        const displayToken = JSON.stringify(
          typeof canonicalOptionSpec === "function"
            ? canonicalOptionSpec(option)
            : option && option.thumbnail_spec && typeof option.thumbnail_spec === "object"
              ? option.thumbnail_spec
              : option && option.display_spec && typeof option.display_spec === "object"
                ? option.display_spec
                : option && option.final_spec && typeof option.final_spec === "object"
                  ? option.final_spec
                  : null
        );
        return `${optionId}|${status}|${pendingToken}|${displayToken}`;
      });
      return `${activeScope}::${rows.join("||")}`;
    };

    const nextSignature = computePostMarkRenderSignature();
    const canReuseExistingCards = (
      !markPickerMode
      && Boolean(nextSignature)
      && String(state.lastRenderedCardsSignature || "") === String(nextSignature)
      && el.cardsContainer.childElementCount > 0
    );
    if (canReuseExistingCards) {
      return;
    }

    el.cardsContainer.innerHTML = "";
    const template = el.cardTemplate;

    if (renderMarkPickerCards(template)) {
      state.lastRenderedCardsSignature = "";
      return;
    }

    renderPostMarkCards(template);
    state.lastRenderedCardsSignature = nextSignature;
  }

  function bindActionRowNavigatorImpl() {
    if (!(el.actionRowNavigator instanceof HTMLElement)) return;
    const dots = Array.from(el.actionRowNavigator.querySelectorAll(".action-row-dot"));
    dots.forEach((dot) => {
      dot.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const targetScope = normalizeActionRowScope(dot.dataset.scope || "");
        if (!isActionRowScopeUnlocked(targetScope)) {
          if (targetScope === "transform_scale_only") {
            setStatus("Commit at least one Encoding action to unlock Transform and Style.");
          } else if (targetScope === "style_only") {
            setStatus("Commit at least one Encoding action to unlock Transform and Style.");
          } else {
            setStatus("This phase is currently locked.");
          }
          return;
        }
        if (!switchRowByScope(targetScope, { quiet: true })) return;
        if (!state.selectedMark) {
          setStatus(`${actionRowLabel(targetScope)} row selected. Select a mark to continue.`);
          return;
        }
        const activeError = state.rowErrors[targetScope];
        if (activeError) {
          setStatus(`${actionRowLabel(targetScope)} row error: ${activeError}`);
          return;
        }
        setStatus(`${actionRowLabel(targetScope)} row`);
      });
    });
  }

  function bindPhaseStepControlsImpl() {
    if (el.phasePrevButton instanceof HTMLButtonElement) {
      el.phasePrevButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const moved = switchRowByDelta(-1);
        if (!moved) return;
        setStatus(`${actionRowLabel(state.activeActionRowScope)} phase`);
      });
    }
    if (el.phaseNextButton instanceof HTMLButtonElement) {
      el.phaseNextButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const moved = switchRowByDelta(1);
        if (!moved) return;
        setStatus(`${actionRowLabel(state.activeActionRowScope)} phase`);
      });
    }
  }

  function bindAddMarkControlImpl() {
    if (!(el.addMarkButton instanceof HTMLButtonElement)) return;
    const addMarkBox = el.addMarkBox instanceof HTMLElement ? el.addMarkBox : null;
    let addMarkHoverPreviewActive = false;
    const shouldShowInitialMarkHoverPreview = () => (
      !state.interactionLocked &&
      !state.markPickerMode &&
      isInitialSelectedMarkStage(state) &&
      Boolean(String(state.selectedMark || "").trim())
    );
    const isAddMarkButtonHovered = (ev = null) => {
      try {
        if (el.addMarkButton.matches(":hover")) return true;
      } catch (_) {
        // Ignore selector support edge cases.
      }
      const target = ev && ev.target instanceof Element ? ev.target : null;
      if (target && (target === el.addMarkButton || el.addMarkButton.contains(target))) {
        return true;
      }
      if (!(ev instanceof MouseEvent || ev instanceof PointerEvent)) return false;
      const rect = el.addMarkButton.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return false;
      const x = Number(ev.clientX);
      const y = Number(ev.clientY);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    const beginAddMarkHoverPreview = () => {
      if (addMarkHoverPreviewActive) return;
      addMarkHoverPreviewActive = true;
      renderSelectedMarkPlaceholder(el.ghostView, state.selectedMark, { context: "preview" });
    };
    const endAddMarkHoverPreview = () => {
      if (!addMarkHoverPreviewActive) return;
      addMarkHoverPreviewActive = false;
      clearGhost();
    };
    const syncAddMarkHoverPreview = (ev) => {
      if (!shouldShowInitialMarkHoverPreview()) {
        endAddMarkHoverPreview();
        return;
      }
      if (isAddMarkButtonHovered(ev)) {
        beginAddMarkHoverPreview();
      } else {
        endAddMarkHoverPreview();
      }
    };
    if (addMarkBox) {
      addMarkBox.addEventListener("mouseenter", syncAddMarkHoverPreview);
      addMarkBox.addEventListener("mouseover", syncAddMarkHoverPreview);
      addMarkBox.addEventListener("pointerenter", syncAddMarkHoverPreview);
      addMarkBox.addEventListener("pointermove", syncAddMarkHoverPreview);
      addMarkBox.addEventListener("mousemove", syncAddMarkHoverPreview);
      addMarkBox.addEventListener("mouseleave", () => endAddMarkHoverPreview());
    } else {
      el.addMarkButton.addEventListener("mouseenter", () => {
        if (!shouldShowInitialMarkHoverPreview()) return;
        beginAddMarkHoverPreview();
      });
      el.addMarkButton.addEventListener("mouseleave", () => {
        endAddMarkHoverPreview();
      });
    }
    el.addMarkButton.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      endAddMarkHoverPreview();
      await toggleMarkPicker();
    });
    if (el.undoStepButton instanceof HTMLButtonElement) {
      el.undoStepButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await jumpHistoryByStep(-1);
      });
    }
    if (el.redoStepButton instanceof HTMLButtonElement) {
      el.redoStepButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await jumpHistoryByStep(1);
      });
    }
  }

  function bindCurrentViewTabsImpl() {
    if (!(el.currentViewTabs instanceof HTMLElement)) return;
    const tabs = Array.from(el.currentViewTabs.querySelectorAll(".current-view-tab"));
    tabs.forEach((tab) => {
      tab.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        switchCurrentViewTab(tab.dataset.tab || "visualization");
      });
    });
  }

  function bindCurrentViewExportControlsImpl() {
    if (el.exportPngButton instanceof HTMLButtonElement) {
      el.exportPngButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await exportVisualizationPng();
      });
    }
    if (el.exportSvgButton instanceof HTMLButtonElement) {
      el.exportSvgButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await exportVisualizationSvg();
      });
    }
    if (el.exportPdfButton instanceof HTMLButtonElement) {
      el.exportPdfButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await exportVisualizationPdf();
      });
    }
  }

  function bindCodePanelControlsImpl() {
    if (el.codeFontDecreaseButton instanceof HTMLButtonElement) {
      el.codeFontDecreaseButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        adjustCodeFontSize(-1);
      });
    }
    if (el.codeFontIncreaseButton instanceof HTMLButtonElement) {
      el.codeFontIncreaseButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        adjustCodeFontSize(1);
      });
    }
    if (el.copyCodeButton instanceof HTMLButtonElement) {
      el.copyCodeButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await copyCodePanelText();
      });
    }
    if (el.copyDebugButton instanceof HTMLButtonElement) {
      el.copyDebugButton.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await copyDebugBundle();
      });
    }
    syncCodeFontSizeUi();
  }

  return {
    renderActionRowNavigatorImpl,
    renderCardsImpl,
    bindActionRowNavigatorImpl,
    bindPhaseStepControlsImpl,
    bindAddMarkControlImpl,
    bindCurrentViewTabsImpl,
    bindCurrentViewExportControlsImpl,
    bindCodePanelControlsImpl,
  };
}

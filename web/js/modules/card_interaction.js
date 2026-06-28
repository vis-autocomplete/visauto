export function createCardInteractionHelpers({ state, el }) {
  function colorPickerApplyHoldToken() {
    return String(state.colorPickerApplyHoldOptionId || "").trim();
  }

  function clearColorPickerApplyHoldImpl(optionId = null) {
    const heldToken = colorPickerApplyHoldToken();
    if (!heldToken) return;
    const token = String(optionId || "").trim();
    if (token && token !== heldToken) return;
    state.colorPickerApplyHoldOptionId = null;
    state.colorPickerApplyHoldReentered = false;
  }

  function isColorPickerApplyHoldActiveImpl(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return false;
    return colorPickerApplyHoldToken() === token;
  }

  function isColorPickerApplyHoldArmedImpl(optionId) {
    return isColorPickerApplyHoldActiveImpl(optionId) && !Boolean(state.colorPickerApplyHoldReentered);
  }

  function holdCardFocusAfterColorApplyImpl(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return;
    state.activeColorPickerOptionId = null;
    state.colorPickerApplyHoldOptionId = token;
    state.colorPickerApplyHoldReentered = false;
    const sessionMode = String(
      state && state.state && state.state.recommendation_mode ? state.state.recommendation_mode : ""
    )
      .trim()
      .toLowerCase();
    if (sessionMode === "agent") {
      state.agentInteractionOwnerOptionId = token;
    }
    state.hoveredOptionId = token;
    state.expandedOptionId = token;
    suppressCardCollapseImpl(1200);
  }

  function noteColorPickerApplyHoldCardEnterImpl(optionId) {
    const heldToken = colorPickerApplyHoldToken();
    if (!heldToken) return;
    const enteredToken = String(optionId || "").trim();
    if (!enteredToken) return;
    if (enteredToken === heldToken) {
      state.colorPickerApplyHoldReentered = true;
      return;
    }
    clearColorPickerApplyHoldImpl(heldToken);
  }

  function colorInputsForOptionToken(token) {
    if (!(el.cardsContainer instanceof HTMLElement)) return [];
    return Array.from(el.cardsContainer.querySelectorAll("input.color-picker")).filter((input) => {
      if (!(input instanceof HTMLInputElement)) return false;
      return String(input.dataset.optionId || "").trim() === token;
    });
  }

  function isColorPickerPanelVisibleImpl(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return false;
    if (!(el.cardsContainer instanceof HTMLElement)) return false;
    const card = Array.from(el.cardsContainer.querySelectorAll(".option-card.post-mark-card")).find((node) => {
      if (!(node instanceof HTMLElement)) return false;
      return String(node.dataset.optionId || "").trim() === token;
    });
    if (!(card instanceof HTMLElement)) return false;
    if (!card.isConnected) return false;
    if (!card.classList.contains("is-expanded")) return false;
    const cardStyle = window.getComputedStyle(card);
    if (cardStyle.display === "none" || cardStyle.visibility === "hidden") return false;
    const inputs = colorInputsForOptionToken(token);
    if (inputs.length === 0) return false;
    return inputs.some((input) => {
      const style = window.getComputedStyle(input);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = input.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  function forceCloseColorPickerInteractionImpl(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return;
    colorInputsForOptionToken(token).forEach((input) => {
      try {
        input.blur();
      } catch (_) {
        // no-op
      }
    });
    if (document.activeElement instanceof HTMLInputElement) {
      const activeInput = document.activeElement;
      if (
        activeInput.type === "color" &&
        String(activeInput.dataset.optionId || "").trim() === token
      ) {
        try {
          activeInput.blur();
        } catch (_) {
          // no-op
        }
      }
    }
    if (String(state.activeColorPickerOptionId || "").trim() === token) {
      state.activeColorPickerOptionId = null;
    }
    clearColorPickerApplyHoldImpl(token);
  }

  function syncColorPickerVisibilityImpl() {
    const token = String(state.activeColorPickerOptionId || "").trim();
    if (!token) return;
    if (isColorPickerPanelVisibleImpl(token)) return;
    forceCloseColorPickerInteractionImpl(token);
  }

  function isCoarsePointerDeviceImpl() {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    try {
      return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
    } catch (_) {
      return false;
    }
  }

  function measurePostMarkCardBodyImpl(node) {
    if (!(node instanceof HTMLElement)) return;
    const body = node.querySelector(".card-body");
    if (!(body instanceof HTMLElement)) return;
    const isAgentCard = node.classList.contains("agent-mode-card");
    const pendingBlocks = body.querySelectorAll(".pending-block").length;
    const memberSections = body.querySelectorAll(".member-section").length;
    const fallbackMeasured = memberSections > 0
      ? 196
      : pendingBlocks > 0
        ? Math.min(248, (pendingBlocks * 52) + 20)
        : (isAgentCard ? 120 : 0);
    let measured = Math.max(0, Math.ceil(body.scrollHeight));
    if (isAgentCard && measured <= 0) {
      measured = fallbackMeasured;
    }
    let fitted = measured;
    const clampToHost = !isAgentCard || node.classList.contains("is-expanded");
    const fillToHost =
      isAgentCard &&
      node.classList.contains("is-expanded") &&
      node.classList.contains("agent-member-open");
    if (clampToHost && el.cardsContainer instanceof HTMLElement && node.isConnected) {
      const hostRect = el.cardsContainer.getBoundingClientRect();
      const cardRect = node.getBoundingClientRect();
      if (hostRect && cardRect) {
        const bodyTopInsideCard = Number(body.offsetTop || 0);
        const bodyTopInViewport = cardRect.top + bodyTopInsideCard;
        const availableHeight = Math.floor(hostRect.bottom - bodyTopInViewport - 10);
        if (Number.isFinite(availableHeight) && availableHeight >= 0) {
          const clampedAvailable = Math.max(0, availableHeight);
          fitted = fillToHost ? clampedAvailable : Math.min(measured, clampedAvailable);
        }
      }
    }
    if (isAgentCard) {
      fitted = Math.max(96, fitted);
    }
    node.style.setProperty("--card-body-max", `${fitted}px`);
  }

  function adjustAgentCardHorizontalShiftImpl(node) {
    if (!(node instanceof HTMLElement)) return;
    node.style.setProperty("--agent-expand-shift", "0px");
    if (!node.classList.contains("agent-mode-card")) return;
    if (!node.classList.contains("is-expanded")) return;
    if (!(el.cardsContainer instanceof HTMLElement)) return;
    if (el.cardsContainer.classList.contains("agent-focus-window")) return;
    const hostRect = el.cardsContainer.getBoundingClientRect();
    const cardRect = node.getBoundingClientRect();
    if (!hostRect || !cardRect) return;
    const boundaryPad = 6;
    const minLeft = hostRect.left + boundaryPad;
    const maxRight = hostRect.right - boundaryPad;
    let shift = 0;
    if (cardRect.left < minLeft) {
      shift += minLeft - cardRect.left;
    }
    if (cardRect.right + shift > maxRight) {
      shift -= cardRect.right + shift - maxRight;
    }
    const safeShift = Number.isFinite(shift) ? Math.round(shift) : 0;
    node.style.setProperty("--agent-expand-shift", `${safeShift}px`);
  }

  function ensureCardVisibleInOptionViewImpl(node) {
    if (!(node instanceof HTMLElement)) return;
    if (!(el.cardsContainer instanceof HTMLElement)) return;
    const host = el.cardsContainer;
    // For agent cards, auto-scroll repositioning can move chip coordinates under the pointer
    // and trigger unintended hover leave/re-enter jitter.
    if (node.classList.contains("agent-mode-card")) {
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const cardRect = node.getBoundingClientRect();
    if (!hostRect || !cardRect) return;
    const pad = 8;
    let delta = 0;
    if (cardRect.left < hostRect.left + pad) {
      delta = cardRect.left - (hostRect.left + pad);
    } else if (cardRect.right > hostRect.right - pad) {
      delta = cardRect.right - (hostRect.right - pad);
    }
    if (!Number.isFinite(delta) || Math.abs(delta) < 1) return;
    host.scrollLeft += delta;
  }

  function updateCardExpandedStateImpl(nextOptionId, opts = {}) {
    const allowAgentDefault = opts && Object.prototype.hasOwnProperty.call(opts, "allowAgentDefault")
      ? Boolean(opts.allowAgentDefault)
      : true;
    let normalized = nextOptionId ? String(nextOptionId) : null;
    const cards = Array.from(el.cardsContainer.querySelectorAll(".option-card.post-mark-card"));
    if (!normalized && allowAgentDefault) {
      const agentCards = cards.filter((card) => card instanceof HTMLElement && card.classList.contains("agent-mode-card"));
      if (agentCards.length > 0) {
        const preferred =
          agentCards.find((card) => String(card.dataset.optionStatus || "").trim().toLowerCase() !== "pending") ||
          agentCards[0];
        normalized = preferred instanceof HTMLElement ? String(preferred.dataset.optionId || "") || null : null;
      }
    }
    state.expandedOptionId = normalized;
    cards.forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      measurePostMarkCardBodyImpl(card);
      const optionId = String(card.dataset.optionId || "");
      const statusToken = String(card.dataset.optionStatus || "").trim().toLowerCase();
      const isAgentCard = card.classList.contains("agent-mode-card");
      const keepExpandedByAgentMemberOpen =
        isAgentCard &&
        card.classList.contains("agent-member-open") &&
        Boolean(normalized) &&
        optionId === normalized;
      const expandable = statusToken !== "pending" || isAgentCard;
      const expanded =
        expandable &&
        ((Boolean(normalized) && optionId === normalized) || keepExpandedByAgentMemberOpen);
      card.classList.toggle("is-expanded", expanded);
      card.setAttribute("aria-expanded", expanded ? "true" : "false");
    });
    syncColorPickerVisibilityImpl();
    const adjust = () => {
      let expandedCard = null;
      cards.forEach((card) => {
        if (!(card instanceof HTMLElement)) return;
        if (card.classList.contains("is-expanded")) {
          measurePostMarkCardBodyImpl(card);
        }
        adjustAgentCardHorizontalShiftImpl(card);
        if (card.classList.contains("is-expanded")) {
          expandedCard = card;
        }
      });
      if (expandedCard instanceof HTMLElement) {
        ensureCardVisibleInOptionViewImpl(expandedCard);
      }
      syncColorPickerVisibilityImpl();
    };
    const agentFocusActive =
      el.cardsContainer instanceof HTMLElement && el.cardsContainer.classList.contains("agent-focus-window");
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(adjust);
      if (!agentFocusActive) {
        window.setTimeout(adjust, 120);
        window.setTimeout(adjust, 260);
      }
      return;
    }
    adjust();
  }

  function collapseAllPostMarkCardsImpl() {
    updateCardExpandedStateImpl(null, { allowAgentDefault: false });
  }

  function suppressCardCollapseImpl(ms = 420) {
    const duration = Number.isFinite(Number(ms)) ? Math.max(0, Number(ms)) : 420;
    const until = Date.now() + duration;
    if (until > state.suppressCardCollapseUntil) {
      state.suppressCardCollapseUntil = until;
    }
  }

  function isCardCollapseSuppressedImpl() {
    return Date.now() < Number(state.suppressCardCollapseUntil || 0);
  }

  function beginColorPickerInteractionImpl(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return;
    const heldToken = colorPickerApplyHoldToken();
    if (heldToken && heldToken !== token) {
      clearColorPickerApplyHoldImpl(heldToken);
    } else if (heldToken === token) {
      state.colorPickerApplyHoldReentered = true;
    }
    state.activeColorPickerOptionId = token;
    suppressCardCollapseImpl(2000);
  }

  function endColorPickerInteractionImpl(optionId, delayMs = 100) {
    const token = String(optionId || "").trim();
    if (!token) return;
    const waitMs = Number.isFinite(Number(delayMs)) ? Math.max(0, Number(delayMs)) : 100;
    window.setTimeout(() => {
      if (String(state.activeColorPickerOptionId || "").trim() !== token) return;
      state.activeColorPickerOptionId = null;
    }, waitMs);
  }

  function isColorPickerInteractionActiveImpl(optionId) {
    const token = String(optionId || "").trim();
    if (!token) return false;
    return String(state.activeColorPickerOptionId || "").trim() === token;
  }

  function canOpenAddMarkPickerImpl() {
    if (!state.sessionId) return false;
    const session = state.state && typeof state.state === "object" ? state.state : null;
    if (!session || !Boolean(session.column_selection_applied)) return false;
    if (!state.selectedMark) return true;
    return Boolean(session.can_add_mark);
  }

  return {
    isCoarsePointerDeviceImpl,
    measurePostMarkCardBodyImpl,
    updateCardExpandedStateImpl,
    collapseAllPostMarkCardsImpl,
    suppressCardCollapseImpl,
    isCardCollapseSuppressedImpl,
    beginColorPickerInteractionImpl,
    endColorPickerInteractionImpl,
    isColorPickerInteractionActiveImpl,
    holdCardFocusAfterColorApplyImpl,
    noteColorPickerApplyHoldCardEnterImpl,
    isColorPickerApplyHoldActiveImpl,
    isColorPickerApplyHoldArmedImpl,
    clearColorPickerApplyHoldImpl,
    forceCloseColorPickerInteractionImpl,
    syncColorPickerVisibilityImpl,
    canOpenAddMarkPickerImpl,
  };
}

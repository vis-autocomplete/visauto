export function createCardsWheelNavigationBinder({
  el,
}) {
  function bindCardsRowWheelNavigation() {
    if (!(el.cardsContainer instanceof HTMLElement)) return;
    // Row switching is controlled by explicit phase tabs/buttons and keyboard shortcuts.
    // Keep wheel behavior scoped to regular container scrolling only.
    el.cardsContainer.addEventListener(
      "wheel",
      (ev) => {
        const deltaX = Number(ev.deltaX || 0);
        if (!Number.isFinite(deltaX) || deltaX === 0) return;
        el.cardsContainer.scrollLeft += deltaX;
      },
      { passive: true }
    );
  }

  return {
    bindCardsRowWheelNavigation,
  };
}

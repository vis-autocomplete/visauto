export function createPhaseKeyboardNavHelpers({
  state,
  switchRowByDelta,
  actionRowLabel,
  setStatus,
}) {
  function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target instanceof HTMLInputElement) return true;
    if (target instanceof HTMLTextAreaElement) return true;
    if (target instanceof HTMLSelectElement) return true;
    if (target instanceof HTMLElement && target.isContentEditable) return true;
    return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
  }

  function bindPhaseKeyboardNavigationImpl() {
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Tab") return;
      if (state.interactionLocked) return;
      if (!state.selectedMark) return;
      if (state.markPickerMode) return;
      if (isEditableTarget(ev.target)) return;
      const moved = switchRowByDelta(ev.shiftKey ? -1 : 1);
      if (!moved) return;
      ev.preventDefault();
      ev.stopPropagation();
      setStatus(`${actionRowLabel(state.activeActionRowScope)} phase`);
    });
  }

  return {
    bindPhaseKeyboardNavigationImpl,
  };
}

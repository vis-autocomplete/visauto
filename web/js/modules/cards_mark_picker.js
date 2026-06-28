import { createMarkCardIcon } from "./mark_card_icons.js";

export function createMarkPickerCardsRenderer({
  state,
  el,
  clearOptionLayerSyncState,
  scoreDescThenIdAsc,
  markCardLimit,
  actionLabel,
  previewAddMarkChoice,
  buildUnmappedMarkSpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  previewOpacity,
  clearGhost,
  renderSelectedMarkPlaceholder,
  setStatus,
  bindForcefulAccept,
  addMarkTrack,
  selectInitialMark,
}) {
  function renderMarkPickerCards(template) {
    if (!state.markPickerMode) return false;

    clearOptionLayerSyncState();
    const marks = state.markOptions.slice().sort(scoreDescThenIdAsc).slice(0, markCardLimit);
    if (marks.length === 0) {
      const empty = document.createElement("div");
      empty.className = "cards-empty";
      empty.textContent = "Loading mark recommendations...";
      el.cardsContainer.appendChild(empty);
      return true;
    }

    const additionalMode = state.markPickerPhase === "additional";
    marks.forEach((markItem, idx) => {
      const node = template.content.firstElementChild.cloneNode(true);
      node.dataset.optionId = markItem.id;
      node.classList.add("clickable-card");
      if (additionalMode) node.classList.add("additional-mark-card");
      else node.classList.add("initial-mark-card");
      node.classList.add(idx === 0 ? "rank-primary" : idx === 1 ? "rank-secondary" : "rank-muted");
      const isTopRow = idx < 5;
      const topRowWidth = idx < 2 ? 0.25 : 0.1666667;
      const widthShare = isTopRow ? topRowWidth : 0.2;
      node.style.setProperty("--mark-card-width", String(widthShare));
      node.classList.add(isTopRow ? "mark-row-top" : "mark-row-bottom");

      const title = node.querySelector(".card-title");
      const header = node.querySelector(".card-header");
      const badge = node.querySelector(".badge");
      const error = node.querySelector(".error");
      const pendingBox = node.querySelector(".pending-inputs");
      const commitBtn = node.querySelector(".commit-btn");
      const actions = node.querySelector(".card-actions");
      if (
        header instanceof HTMLElement &&
        title instanceof HTMLElement &&
        error instanceof HTMLElement
      ) {
        const titleWrap = document.createElement("div");
        titleWrap.className = "mark-card-title-wrap";
        const copyWrap = document.createElement("div");
        copyWrap.className = "mark-card-copy";
        copyWrap.appendChild(title);
        copyWrap.appendChild(error);
        titleWrap.appendChild(createMarkCardIcon(markItem.id));
        titleWrap.appendChild(copyWrap);
        header.insertBefore(titleWrap, header.firstChild);
      }
      let acceptBtn = null;
      if (header instanceof HTMLElement) {
        const headerActions = document.createElement("div");
        headerActions.className = "card-header-actions";
        acceptBtn = document.createElement("button");
        acceptBtn.type = "button";
        acceptBtn.className = "accept-btn";
        acceptBtn.setAttribute(
          "aria-label",
          additionalMode ? `Add mark: ${actionLabel(markItem.id)}` : actionLabel(markItem.id)
        );
        acceptBtn.innerHTML = `<span class="accept-icon">✓</span><span class="accept-label">Accept</span>`;
        headerActions.appendChild(acceptBtn);
        header.appendChild(headerActions);
      }

      title.textContent = actionLabel(markItem.id);
      badge.className = "badge is-hidden";
      badge.textContent = "";
      error.textContent = "";
      pendingBox.innerHTML = "";
      commitBtn.disabled = true;
      if (actions) actions.style.display = "none";
      if (acceptBtn instanceof HTMLButtonElement) {
        acceptBtn.disabled = false;
      }
      let selectedComposeMode = "layer";
      let selectedComposeDirection = null;
      let layerBtn = null;
      let juxtaposeLeftBtn = null;
      let juxtaposeBelowBtn = null;
      const applyComposeSelection = () => {
        if (layerBtn instanceof HTMLButtonElement) {
          layerBtn.classList.toggle("active", selectedComposeMode === "layer");
        }
        if (juxtaposeLeftBtn instanceof HTMLButtonElement) {
          juxtaposeLeftBtn.classList.toggle(
            "active",
            selectedComposeMode === "juxtapose" && selectedComposeDirection === "hconcat"
          );
        }
        if (juxtaposeBelowBtn instanceof HTMLButtonElement) {
          juxtaposeBelowBtn.classList.toggle(
            "active",
            selectedComposeMode === "juxtapose" && selectedComposeDirection === "vconcat"
          );
        }
      };
      const previewSelectedCompose = async () => {
        if (!additionalMode) return;
        if (selectedComposeMode === "layer") {
          await previewAddMarkChoice(markItem.id, "layer");
          return;
        }
        const direction = selectedComposeDirection === "vconcat" ? "vconcat" : "hconcat";
        await previewAddMarkChoice(markItem.id, "juxtapose", direction);
      };

      if (additionalMode) {
        const controls = document.createElement("div");
        controls.className = "mark-compose-controls";

        layerBtn = document.createElement("button");
        layerBtn.type = "button";
        layerBtn.textContent = "Layer";
        layerBtn.addEventListener("mouseenter", async (ev) => {
          ev.stopPropagation();
          await previewAddMarkChoice(markItem.id, "layer");
        });
        layerBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (state.interactionLocked) return;
          selectedComposeMode = "layer";
          selectedComposeDirection = null;
          applyComposeSelection();
          await previewSelectedCompose();
        });
        controls.appendChild(layerBtn);

        juxtaposeLeftBtn = document.createElement("button");
        juxtaposeLeftBtn.type = "button";
        juxtaposeLeftBtn.textContent = "Juxtapose Left";
        juxtaposeLeftBtn.addEventListener("mouseenter", async (ev) => {
          ev.stopPropagation();
          await previewAddMarkChoice(markItem.id, "juxtapose", "hconcat");
        });
        juxtaposeLeftBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (state.interactionLocked) return;
          selectedComposeMode = "juxtapose";
          selectedComposeDirection = "hconcat";
          applyComposeSelection();
          await previewSelectedCompose();
        });
        controls.appendChild(juxtaposeLeftBtn);

        juxtaposeBelowBtn = document.createElement("button");
        juxtaposeBelowBtn.type = "button";
        juxtaposeBelowBtn.textContent = "Juxtapose Below";
        juxtaposeBelowBtn.addEventListener("mouseenter", async (ev) => {
          ev.stopPropagation();
          await previewAddMarkChoice(markItem.id, "juxtapose", "vconcat");
        });
        juxtaposeBelowBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (state.interactionLocked) return;
          selectedComposeMode = "juxtapose";
          selectedComposeDirection = "vconcat";
          applyComposeSelection();
          await previewSelectedCompose();
        });
        controls.appendChild(juxtaposeBelowBtn);

        applyComposeSelection();
        pendingBox.appendChild(controls);
      }

      const chooseMark = async () => {
        if (state.interactionLocked) return;
        if (additionalMode) {
          if (selectedComposeMode === "juxtapose") {
            const direction = selectedComposeDirection === "vconcat" ? "vconcat" : "hconcat";
            state.markComposeDirection = direction;
            await addMarkTrack(markItem.id, "juxtapose", direction);
          } else {
            await addMarkTrack(markItem.id, "layer");
          }
          return;
        }
        await selectInitialMark(markItem.id);
      };

      node.addEventListener("mouseenter", async () => {
        if (state.interactionLocked) return;
        if (additionalMode) {
          await previewSelectedCompose();
          return;
        }
        renderSelectedMarkPlaceholder(el.ghostView, markItem.id, {
          context: "preview",
          subtitle: "Press Accept to select this mark.",
        });
      });
      node.addEventListener("mouseleave", () => {
        if (state.interactionLocked) return;
        clearGhost();
      });
      node.addEventListener("click", async (ev) => {
        const target = ev && ev.target instanceof Element ? ev.target : null;
        if (target && target.closest(".accept-btn")) return;
        if (target && target.closest(".mark-compose-controls")) return;
        if (state.interactionLocked) return;
        if (additionalMode) {
          setStatus("Choose compose mode, then press Accept.");
          return;
        }
        setStatus("Press Accept to select this mark.");
      });
      if (acceptBtn instanceof HTMLButtonElement) {
        acceptBtn.addEventListener("mouseenter", async (ev) => {
          ev.stopPropagation();
          if (state.interactionLocked) return;
          if (additionalMode) {
            await previewSelectedCompose();
            return;
          }
          renderSelectedMarkPlaceholder(el.ghostView, markItem.id, {
            context: "preview",
            subtitle: "Press Accept to select this mark.",
          });
        });
        bindForcefulAccept(acceptBtn, async () => {
          if (state.interactionLocked) return;
          try {
            await chooseMark();
          } catch (err) {
            setStatus(additionalMode ? `Add layer failed: ${err.message}` : `Mark selection failed: ${err.message}`);
          }
        });
      }

      el.cardsContainer.appendChild(node);
    });
    return true;
  }

  return {
    renderMarkPickerCards,
  };
}

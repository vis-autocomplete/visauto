export function createPendingInputRenderer({
  state,
  valuesEqual,
  optionScopeFor,
  pendingControlLabel,
  pendingDefaultSourceLabel,
  encodeAggregateOpPendingForAction,
  encodeTransformModeForAction,
  pendingEffectiveValue,
  previewAggregateChoiceValue,
  previewPendingValue,
  restoreGhostForOption,
  resolveInput,
  encodeChannelFromActionId,
  normalizeFixedHexColor,
  beginColorPickerInteraction,
  endColorPickerInteraction,
  holdCardFocusAfterColorApply,
  schedulePendingResolve,
  flushPendingResolve,
  isBinMaxbinsPending,
  findOptionById,
  optionDisplaySpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  previewOpacity,
  pendingInputsForMember,
  shouldRenderPendingInput,
  actionLabel,
  toggleTrajectoryStep,
  setStatus,
  suppressCardCollapse,
}) {
function sliderChoiceLabelForDisplay(pending, rawValue) {
  if (!pending || typeof pending !== "object") return "";
  const semanticKey = String(pending.semantic_key || "").trim().toLowerCase();
  if (semanticKey !== "scale_domain_min" && semanticKey !== "scale_domain_max") return "";
  const choices = Array.isArray(pending.choices) ? pending.choices : [];
  if (choices.length === 0) return "";
  const idx = Number(rawValue);
  if (!Number.isFinite(idx)) return "";
  const bounded = Math.max(0, Math.min(choices.length - 1, Math.round(idx)));
  const choice = choices[bounded];
  if (!choice || typeof choice !== "object") return "";
  const label = String(choice.label || "").trim();
  if (label) return label;
  const value = choice.value;
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

function formatSliderDisplayValue(rawValue, pending = null) {
  const choiceLabel = sliderChoiceLabelForDisplay(pending, rawValue);
  if (choiceLabel) return choiceLabel;
  const numeric = Number(rawValue);
  if (!Number.isFinite(numeric)) return String(rawValue ?? "");
  const absValue = Math.abs(numeric);
  let decimals = 0;
  if (absValue < 1) decimals = 2;
  else if (absValue < 10) decimals = 2;
  else if (absValue < 100) decimals = 1;
  const rendered = numeric.toFixed(decimals);
  if (Number(rendered) === 0) return rendered.replace(/^-0/, "0");
  return rendered;
}

const transientTransformDefaultStateByCard = new WeakMap();

function isBinnedEncodingDef(definition) {
  if (!definition || typeof definition !== "object") return false;
  if (definition.bin === true) return true;
  if (definition.bin && typeof definition.bin === "object") return true;
  return String(definition.bin || "").trim().toLowerCase() === "binned";
}

function markTokenFromSpec(spec) {
  if (!spec || typeof spec !== "object") return "";
  const mark = spec.mark;
  if (typeof mark === "string") return String(mark || "").trim().toLowerCase();
  if (mark && typeof mark === "object") return String(mark.type || "").trim().toLowerCase();
  return "";
}

function firstAxisEncodingDef(spec, channel) {
  const target = String(channel || "").trim().toLowerCase();
  if (target !== "x" && target !== "y") return null;
  const visit = (node) => {
    if (!node || typeof node !== "object") return null;
    const encoding = node.encoding && typeof node.encoding === "object" ? node.encoding : null;
    if (encoding && encoding[target] && typeof encoding[target] === "object") return encoding[target];
    const nestedKeys = ["layer", "hconcat", "vconcat", "concat"];
    for (const key of nestedKeys) {
      const children = node[key];
      if (!Array.isArray(children)) continue;
      for (const child of children) {
        const found = visit(child);
        if (found) return found;
      }
    }
    if (node.spec && typeof node.spec === "object") {
      const found = visit(node.spec);
      if (found) return found;
    }
    return null;
  };
  return visit(spec);
}

function normalizeInferredTypeToVegaLite(raw) {
  const token = String(raw || "").trim().toLowerCase();
  if (
    token === "numeric" ||
    token === "number" ||
    token === "quantitative" ||
    token === "integer" ||
    token === "int" ||
    token === "float" ||
    token === "double"
  ) {
    return "quantitative";
  }
  if (token === "temporal" || token === "date" || token === "datetime" || token === "time") return "temporal";
  if (token === "ordinal") return "ordinal";
  if (token === "nominal" || token === "categorical" || token === "string" || token === "text" || token === "boolean") {
    return "nominal";
  }
  return "unknown";
}

function vegaLiteTypeForFieldTokenFromState(state, fieldName) {
  const token = String(fieldName || "").trim();
  if (!token) return "unknown";
  const session = state && state.state && typeof state.state === "object" ? state.state : null;
  const columns = Array.isArray(session && session.dataset_columns) ? session.dataset_columns : [];
  const lowered = token.toLowerCase();
  const exact = columns.find((item) => String(item && item.name ? item.name : "").trim() === token);
  if (exact) return normalizeInferredTypeToVegaLite(exact.inferred_type);
  const folded = columns.find((item) => String(item && item.name ? item.name : "").trim().toLowerCase() === lowered);
  if (folded) return normalizeInferredTypeToVegaLite(folded.inferred_type);
  return "unknown";
}

function isQuantitativeFieldTokenFromState(state, fieldName) {
  return vegaLiteTypeForFieldTokenFromState(state, fieldName) === "quantitative";
}

function shouldApplyTransientMeanDefault({
  state,
  option,
  pending,
  hoverValue,
  pendingEffectiveValue,
  encodeChannelFromActionId,
}) {
  if (!pending || typeof pending !== "object") return false;
  if (String(pending.kind || "").trim().toLowerCase() !== "field_mapping") return false;
  const applyMode = String(pending.apply_mode || "json_pointer").trim().toLowerCase();
  if (applyMode !== "json_pointer" && applyMode !== "encoding_semantic") return false;
  const actionUnitId = String(pending.action_unit_id || "").trim();
  if (!actionUnitId) return false;
  if (String(encodeChannelFromActionId(actionUnitId) || "").trim().toLowerCase() !== "y") return false;
  const spec = option && option.final_spec && typeof option.final_spec === "object" ? option.final_spec : null;
  if (!spec) return false;
  if (markTokenFromSpec(spec) !== "bar") return false;
  const xDef = firstAxisEncodingDef(spec, "x");
  if (!isBinnedEncodingDef(xDef)) return false;
  const nextField = String(hoverValue || "").trim();
  if (!nextField) return false;
  if (!isQuantitativeFieldTokenFromState(state, nextField)) return false;
  const currentField = String(pendingEffectiveValue(pending) || "").trim();
  if (currentField && currentField === nextField) return false;
  return true;
}

function applyTransientTransformDefault(cardNode) {
  if (!(cardNode instanceof HTMLElement)) return;
  const transformButtons = Array.from(cardNode.querySelectorAll("button")).filter((button) => {
    const token = String(button.textContent || "").trim().toLowerCase();
    return token === "bin" || token === "raw" || token === "sum" || token === "count" || token === "mean" || token === "median";
  });
  if (transformButtons.length === 0) return;
  if (transformButtons.some((button) => button.classList.contains("active"))) return;
  const meanButton = transformButtons.find((button) => String(button.textContent || "").trim().toLowerCase() === "mean");
  if (!(meanButton instanceof HTMLButtonElement)) return;

  const snapshot = transformButtons.map((button) => ({
    button,
    hadDefault: button.classList.contains("default-choice"),
  }));
  transientTransformDefaultStateByCard.set(cardNode, snapshot);
  transformButtons.forEach((button) => button.classList.remove("default-choice"));
  meanButton.classList.add("default-choice");
}

function restoreTransientTransformDefault(cardNode) {
  if (!(cardNode instanceof HTMLElement)) return;
  const snapshot = transientTransformDefaultStateByCard.get(cardNode);
  if (!Array.isArray(snapshot)) return;
  snapshot.forEach((entry) => {
    if (!entry || !(entry.button instanceof HTMLButtonElement)) return;
    if (entry.hadDefault) entry.button.classList.add("default-choice");
    else entry.button.classList.remove("default-choice");
  });
  transientTransformDefaultStateByCard.delete(cardNode);
}

function renderPendingInput(option, pending, parent, opts = {}) {
  const compact = Boolean(opts && opts.compact);
  const optionScope = optionScopeFor(option);
  const planningMode = String(option && option.planning_mode ? option.planning_mode : "").trim().toLowerCase();
  const sessionMode = String(state && state.state && state.state.recommendation_mode ? state.state.recommendation_mode : "")
    .trim()
    .toLowerCase();
  const isAgentMode = planningMode === "agent" || sessionMode === "agent";
  const stabilizeAgentInteraction = () => {
    if (!isAgentMode) return;
    const optionToken = String(option && option.option_id ? option.option_id : "").trim();
    if (!optionToken) return;
    state.agentInteractionOwnerOptionId = optionToken;
    state.hoveredOptionId = optionToken;
    state.expandedOptionId = optionToken;
    if (typeof suppressCardCollapse === "function") {
      // Keep the active card stable across resolve-driven rerenders.
      suppressCardCollapse(420);
    }
  };
  const resolveUiOptions = (trigger = pending) => ({
    triggerPending: trigger,
    scope: optionScope,
    // Keep card hover/focus stable by avoiding full option-card rerender during inline edits.
    rerender: false,
  });
  const effectiveValue = pendingEffectiveValue(pending);
  const statusToken = String(pending.status || "").trim().toLowerCase();
  const selectedLike = statusToken === "selected";
  const block = document.createElement("div");
  block.className = "pending-block";
  block.dataset.inputId = String(pending && pending.input_id ? pending.input_id : "");
  if (compact) block.classList.add("compact");
  if (pending.advanced) block.classList.add("advanced");
  if (!selectedLike && statusToken === "default") block.classList.add("is-default");
  if (selectedLike) block.classList.add("is-selected");
  const requestAgentMemberPanelRefresh = () => {
    const optionToken = String(option && option.option_id ? option.option_id : "").trim();
    if (!optionToken) return;
    const hostCard = block.closest(".option-card.post-mark-card");
    if (!(hostCard instanceof HTMLElement)) return;
    if (!isAgentMode) {
      hostCard.dispatchEvent(
        new CustomEvent("vis:option-pending-refresh", {
          bubbles: false,
          detail: { optionId: optionToken },
        })
      );
      return;
    }
    hostCard.dispatchEvent(
      new CustomEvent("vis:agent-member-panel-refresh", {
        bubbles: false,
        detail: { optionId: optionToken },
      })
    );
  };

  const title = document.createElement("div");
  title.className = "pending-title";
  title.textContent = pendingControlLabel(pending);
  block.appendChild(title);

  // Hide default-source badges (e.g., "Rule", "Current") from suboption UI.
  const sourceLabel = pendingDefaultSourceLabel(pending);
  void sourceLabel;

  const row = document.createElement("div");
  row.className = "choice-row";

  if (pending.kind === "field_mapping" || pending.kind === "palette_select" || pending.kind === "enum") {
    const buttons = document.createElement("div");
    buttons.className = "choice-row";
    row.appendChild(buttons);
    const optionToken = String(option && option.option_id ? option.option_id : "").trim();
    const pendingChoiceOrderByInputKey = state.pendingChoiceOrderByInputKey instanceof Map
      ? state.pendingChoiceOrderByInputKey
      : (state.pendingChoiceOrderByInputKey = new Map());
    const pendingChoiceOrderKey = (pendingInput) => {
      const inputToken = String(pendingInput && pendingInput.input_id ? pendingInput.input_id : "").trim();
      if (!optionToken || !inputToken) return "";
      return `${optionToken}::${inputToken}`;
    };
    const choiceOrderToken = (value) => {
      try {
        return JSON.stringify(value);
      } catch (_) {
        return String(value);
      }
    };
    const choiceValueFromChoice = (choice) =>
      choice && Object.prototype.hasOwnProperty.call(choice, "value") ? choice.value : null;
    const lockChoiceOrder = (choices, pendingInput) => {
      const candidateChoices = Array.isArray(choices) ? choices.slice() : [];
      const key = pendingChoiceOrderKey(pendingInput);
      if (!key || candidateChoices.length <= 0) return candidateChoices;
      const candidateTokens = candidateChoices.map((choice) => choiceOrderToken(choiceValueFromChoice(choice)));
      const existingOrder = Array.isArray(pendingChoiceOrderByInputKey.get(key))
        ? pendingChoiceOrderByInputKey.get(key).slice()
        : [];
      if (existingOrder.length <= 0) {
        pendingChoiceOrderByInputKey.set(key, candidateTokens.slice());
        return candidateChoices;
      }
      const mergedOrder = existingOrder.slice();
      const known = new Set(mergedOrder);
      candidateTokens.forEach((token) => {
        if (known.has(token)) return;
        known.add(token);
        mergedOrder.push(token);
      });
      pendingChoiceOrderByInputKey.set(key, mergedOrder);
      const rankByToken = new Map();
      mergedOrder.forEach((token, index) => {
        if (!rankByToken.has(token)) rankByToken.set(token, index);
      });
      return candidateChoices
        .map((choice, index) => ({
          choice,
          index,
          rank: rankByToken.has(candidateTokens[index]) ? Number(rankByToken.get(candidateTokens[index])) : Number.POSITIVE_INFINITY,
        }))
        .sort((a, b) => {
          if (a.rank !== b.rank) return a.rank - b.rank;
          return a.index - b.index;
        })
        .map((entry) => entry.choice);
    };
    const orderChoicesDefaultFirstInitially = (choices, defaultValue, pendingInput, comparator = null) => {
      let candidateChoices = Array.isArray(choices) ? choices.slice() : [];
      const key = pendingChoiceOrderKey(pendingInput);
      const hasLockedOrder = Boolean(key) && pendingChoiceOrderByInputKey.has(key);
      if (!hasLockedOrder) {
        if (typeof comparator === "function") {
          candidateChoices = candidateChoices.slice().sort(comparator);
        }
        const hasDefault = defaultValue !== undefined && defaultValue !== null;
        if (hasDefault) {
          candidateChoices = candidateChoices.slice().sort((a, b) => {
            const aDefault = valuesEqual(a && a.value, defaultValue) ? 1 : 0;
            const bDefault = valuesEqual(b && b.value, defaultValue) ? 1 : 0;
            if (aDefault !== bDefault) return bDefault - aDefault;
            return 0;
          });
        }
      }
      return lockChoiceOrder(candidateChoices, pendingInput);
    };

    const drawChoices = () => {
      buttons.innerHTML = "";
      const isEncodingTransformMode =
        String(pending.apply_mode || "") === "encoding_semantic" &&
        String(pending.semantic_key || "") === "encode_transform_mode";
      const actionUnitId = String(pending.action_unit_id || "");
      const aggregatePending = isEncodingTransformMode ? encodeAggregateOpPendingForAction(option, actionUnitId) : null;
      let effectiveDefaultValue = pending.default_value;

      const addChoiceButton = (choice, meta = {}) => {
        const value = choice ? choice.value : null;
        const valueToken = String(value || "").trim().toLowerCase();
        const kind = String(meta.kind || "base");
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = choice.label;

        let isSelected = selectedLike && valuesEqual(effectiveValue, value);
        let isDefault = !isSelected && statusToken === "default" && valuesEqual(effectiveDefaultValue, value);

        if (isEncodingTransformMode && kind === "mode") {
          const modeStatusToken = String(pending.status || "").trim().toLowerCase();
          const selectedModeToken =
            modeStatusToken === "selected"
              ? String(pendingEffectiveValue(pending) || "").trim().toLowerCase()
              : "";
          const defaultModeToken =
            modeStatusToken === "default"
              ? String(pending.default_value || "").trim().toLowerCase()
              : "";
          isSelected = selectedModeToken && selectedModeToken === valueToken;
          isDefault = !isSelected && Boolean(defaultModeToken) && defaultModeToken === valueToken;
        }
        if (isEncodingTransformMode && kind === "aggregate" && aggregatePending) {
          const modeStatusToken = String(pending.status || "").trim().toLowerCase();
          const selectedModeToken =
            modeStatusToken === "selected"
              ? String(pendingEffectiveValue(pending) || "").trim().toLowerCase()
              : "";
          const defaultModeToken =
            modeStatusToken === "default"
              ? String(pending.default_value || "").trim().toLowerCase()
              : "";
          const aggregateStatusToken = String(aggregatePending.status || "").trim().toLowerCase();
          const aggregateSelectedValue =
            aggregateStatusToken === "selected" ? pendingEffectiveValue(aggregatePending) : null;
          const aggregateDefaultValue =
            aggregateStatusToken === "default" ? aggregatePending.default_value : null;
          isSelected = selectedModeToken === "aggregate" && valuesEqual(aggregateSelectedValue, value);
          isDefault =
            !isSelected &&
            defaultModeToken === "aggregate" &&
            valuesEqual(aggregateDefaultValue, value);
        }

        if (isSelected) b.classList.add("active");
        if (isDefault) b.classList.add("default-choice");

        b.addEventListener("mouseenter", () => {
          const isFieldMappingChoice =
            String(pending.kind || "").trim().toLowerCase() === "field_mapping" &&
            kind === "base";
          if (isFieldMappingChoice) {
            const cardNode = block.closest(".option-card.post-mark-card");
            if (
              shouldApplyTransientMeanDefault({
                state,
                option,
                pending,
                hoverValue: value,
                pendingEffectiveValue,
                encodeChannelFromActionId,
                pendingInputsForMember,
              })
            ) {
              applyTransientTransformDefault(cardNode);
            } else {
              restoreTransientTransformDefault(cardNode);
            }
          }
          if (isEncodingTransformMode && kind === "aggregate" && aggregatePending) {
            previewAggregateChoiceValue(option, pending, aggregatePending, value);
            return;
          }
          previewPendingValue(option, pending, value);
        });
        b.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          stabilizeAgentInteraction();
          const cardNode = block.closest(".option-card.post-mark-card");
          restoreTransientTransformDefault(cardNode);
          const modeLockKey = `${option.option_id}::${pending.input_id}`;
          if (state.resolvingInputIds.has(modeLockKey)) return;
          const showLoadingCursor = !isAgentMode;
          if (showLoadingCursor) b.classList.add("loading");
          let resolved = false;
          try {
            if (isEncodingTransformMode && kind === "aggregate" && aggregatePending) {
              const aggLockKey = `${option.option_id}::${aggregatePending.input_id}`;
              if (state.resolvingInputIds.has(aggLockKey)) return;
              await resolveInput(option.option_id, pending.input_id, "aggregate", false, {
                ...resolveUiOptions(pending),
                rerender: false,
              });
              await resolveInput(option.option_id, aggregatePending.input_id, value, false, {
                ...resolveUiOptions(aggregatePending),
              });
              resolved = true;
            } else {
              await resolveInput(option.option_id, pending.input_id, value, false, {
                ...resolveUiOptions(pending),
              });
              resolved = true;
            }
          } finally {
            if (showLoadingCursor) b.classList.remove("loading");
            if (resolved) requestAgentMemberPanelRefresh();
          }
        });
        buttons.appendChild(b);
      };
      buttons.addEventListener("mouseleave", () => {
        const cardNode = block.closest(".option-card.post-mark-card");
        restoreTransientTransformDefault(cardNode);
        restoreGhostForOption(option);
      });

      if (!isEncodingTransformMode) {
        let baseChoices = (pending.choices || []).slice(0, 80);
        if (String(pending.kind || "").trim().toLowerCase() === "palette_select") {
          const actionUnitId = String(pending.action_unit_id || "").trim();
          const memberPending = pendingInputsForMember(option, actionUnitId);
          const sourcePending = memberPending.find(
            (item) =>
              String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "encoding_semantic" &&
              String(item && item.semantic_key ? item.semantic_key : "").trim().toLowerCase() === "encode_property_value_source"
          );
          const sourceMode = String(pendingEffectiveValue(sourcePending) || "variable").trim().toLowerCase();
          const categoricalChoices = [
            { label: "tableau10", value: "tableau10" },
            { label: "category10", value: "category10" },
            { label: "set2", value: "set2" },
            { label: "dark2", value: "dark2" },
            { label: "accent", value: "accent" },
            { label: "pastel1", value: "pastel1" },
          ];
          const sequentialChoices = [
            { label: "blues", value: "blues" },
            { label: "greens", value: "greens" },
            { label: "viridis", value: "viridis" },
            { label: "inferno", value: "inferno" },
            { label: "magma", value: "magma" },
            { label: "plasma", value: "plasma" },
          ];
          const categoricalSchemes = new Set(["tableau10", "category10", "set2", "dark2", "accent", "pastel1"]);
          const sequentialSchemes = new Set(["blues", "greens", "viridis", "inferno", "magma", "plasma"]);
          if (sourceMode === "count") {
            effectiveDefaultValue = "blues";
            baseChoices = baseChoices.filter((choice) => {
              const scheme = String(choice && choice.value !== undefined ? choice.value : "").trim().toLowerCase();
              return sequentialSchemes.has(scheme);
            });
            if (baseChoices.length === 0) baseChoices = sequentialChoices.slice();
          } else if (sourceMode === "variable") {
            const fieldPending = memberPending.find(
              (item) =>
                String(item && item.kind ? item.kind : "").trim().toLowerCase() === "field_mapping" &&
                String(item && item.apply_mode ? item.apply_mode : "json_pointer").trim().toLowerCase() === "json_pointer"
            );
            const mappedField = String(pendingEffectiveValue(fieldPending) || "").trim();
            let mappedType = vegaLiteTypeForFieldTokenFromState(state, mappedField);
            if (mappedType === "unknown") {
              const channel = String(encodeChannelFromActionId(actionUnitId) || "").trim().toLowerCase();
              const spec = option && option.final_spec && typeof option.final_spec === "object" ? option.final_spec : null;
              const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
              const channelDef = encoding && channel && encoding[channel] && typeof encoding[channel] === "object"
                ? encoding[channel]
                : null;
              mappedType = normalizeInferredTypeToVegaLite(channelDef && channelDef.type);
            }
            if (mappedType === "nominal") {
              effectiveDefaultValue = "tableau10";
              baseChoices = baseChoices.filter((choice) => {
                const scheme = String(choice && choice.value !== undefined ? choice.value : "").trim().toLowerCase();
                return categoricalSchemes.has(scheme);
              });
              if (baseChoices.length === 0) baseChoices = categoricalChoices.slice();
            } else if (mappedType === "quantitative" || mappedType === "temporal" || mappedType === "ordinal") {
              effectiveDefaultValue = "blues";
              baseChoices = baseChoices.filter((choice) => {
                const scheme = String(choice && choice.value !== undefined ? choice.value : "").trim().toLowerCase();
                return sequentialSchemes.has(scheme);
              });
              if (baseChoices.length === 0) baseChoices = sequentialChoices.slice();
            }
          }
        }
        orderChoicesDefaultFirstInitially(baseChoices, effectiveDefaultValue, pending)
          .forEach((choice) => addChoiceButton(choice, { kind: "base" }));
        return;
      }

      const modeChoicesRaw = (pending.choices || []).slice(0, 80);
      const modeChoices = modeChoicesRaw.filter((choice) => {
        const token = String(choice && choice.value !== undefined ? choice.value : "")
          .trim()
          .toLowerCase();
        return token === "raw" || token === "bin";
      });
      if (modeChoices.length === 0) {
        modeChoicesRaw
          .filter((choice) => String(choice && choice.value !== undefined ? choice.value : "").trim().toLowerCase() !== "aggregate")
          .forEach((choice) => modeChoices.push(choice));
      }
      orderChoicesDefaultFirstInitially(modeChoices, pending.default_value, pending).forEach((choice) =>
        addChoiceButton(choice, { kind: "mode" })
      );

      const channel = encodeChannelFromActionId(actionUnitId);
      const canAggregate =
        channel === "x" ||
        channel === "y" ||
        channel === "theta" ||
        channel === "radius" ||
        channel === "radius2" ||
        channel === "color" ||
        channel === "size" ||
        channel === "opacity";
      const aggregateChoices = Array.isArray(aggregatePending && aggregatePending.choices)
        ? aggregatePending.choices.slice(0, 40)
        : [];
      if (!canAggregate || aggregateChoices.length === 0) {
        const aggregateModeChoice = modeChoicesRaw.find(
          (choice) => String(choice && choice.value !== undefined ? choice.value : "").trim().toLowerCase() === "aggregate"
        );
        if (aggregateModeChoice) {
          addChoiceButton(aggregateModeChoice, { kind: "mode" });
        }
        return;
      }

      const preferredOrder = new Map([
        ["sum", 0],
        ["count", 1],
        ["mean", 2],
        ["median", 3],
      ]);
      const aggregateDefaultValue = aggregatePending ? aggregatePending.default_value : null;
      orderChoicesDefaultFirstInitially(
        aggregateChoices,
        aggregateDefaultValue,
        aggregatePending,
        (a, b) => {
          const av = String(a && a.value !== undefined ? a.value : "").trim().toLowerCase();
          const bv = String(b && b.value !== undefined ? b.value : "").trim().toLowerCase();
          const ar = preferredOrder.has(av) ? preferredOrder.get(av) : 100;
          const br = preferredOrder.has(bv) ? preferredOrder.get(bv) : 100;
          if (ar !== br) return ar - br;
          return av.localeCompare(bv);
        }
      )
        .forEach((choice) => addChoiceButton(choice, { kind: "aggregate" }));
    };
    drawChoices();
  } else if (pending.kind === "multi_enum" && pending.ui_widget === "multi_select") {
    const wrap = document.createElement("div");
    wrap.className = "multi-select-wrap";
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.placeholder = "Search categories";
    searchInput.className = "multi-select-search";
    searchInput.addEventListener("click", (ev) => ev.stopPropagation());
    searchInput.addEventListener("mousedown", (ev) => ev.stopPropagation());
    wrap.appendChild(searchInput);

    const list = document.createElement("div");
    list.className = "choice-row multi-select-list";
    wrap.appendChild(list);

    const pager = document.createElement("div");
    pager.className = "multi-select-pager";
    const prev = document.createElement("button");
    prev.type = "button";
    prev.textContent = "Prev";
    const info = document.createElement("span");
    info.className = "multi-select-page-info";
    const next = document.createElement("button");
    next.type = "button";
    next.textContent = "Next";
    pager.appendChild(prev);
    pager.appendChild(info);
    pager.appendChild(next);
    wrap.appendChild(pager);

    const pendingStatusToken = String(pending.status || "").trim().toLowerCase();
    const useResolvedValues = pendingStatusToken === "selected";
    const useDefaultValues = pendingStatusToken === "default";
    const initialValues = useResolvedValues
      ? (Array.isArray(pending.resolved_value) ? pending.resolved_value : [])
      : (useDefaultValues
        ? (Array.isArray(pending.default_value) ? pending.default_value : [])
        : []);
    const keyOf = (value) => JSON.stringify(value);
    let selectedKeys = new Set(initialValues.map((item) => keyOf(item)));
    let page = 0;
    const pageSize = Math.max(1, Number.isFinite(Number(pending.page_size)) ? Number(pending.page_size) : 30);

    const filteredChoices = () => {
      const token = String(searchInput.value || "").trim().toLowerCase();
      const all = Array.isArray(pending.choices) ? pending.choices : [];
      if (!token) return all;
      return all.filter((choice) => String(choice.label || "").toLowerCase().includes(token));
    };

    const selectedValues = () => {
      const all = Array.isArray(pending.choices) ? pending.choices : [];
      const byKey = new Map(all.map((choice) => [keyOf(choice.value), choice.value]));
      const out = [];
      selectedKeys.forEach((key) => {
        if (byKey.has(key)) out.push(byKey.get(key));
      });
      return out;
    };

    // Suppress hover preview briefly after a click to prevent the
    // mouseenter toggle from immediately undoing the user's selection.
    let hoverSuppressedUntil = 0;

      const renderPage = () => {
      const choices = filteredChoices();
      const totalPages = Math.max(1, Math.ceil(choices.length / pageSize));
      page = Math.max(0, Math.min(page, totalPages - 1));
      const start = page * pageSize;
      const end = start + pageSize;
      const slice = choices.slice(start, end);
      list.innerHTML = "";
      slice.forEach((choice) => {
        const btn = document.createElement("button");
        btn.type = "button";
        const choiceKey = keyOf(choice.value);
        if (selectedKeys.has(choiceKey)) btn.classList.add("active");
        btn.textContent = choice.label;
        btn.addEventListener("mouseenter", () => {
          if (Date.now() < hoverSuppressedUntil) return;
          const nextSet = new Set(selectedKeys);
          if (nextSet.has(choiceKey)) nextSet.delete(choiceKey);
          else nextSet.add(choiceKey);
          const values = Array.from(nextSet)
            .map((k) => (pending.choices || []).find((c) => keyOf(c.value) === k))
            .filter((c) => Boolean(c))
            .map((c) => c.value);
          previewPendingValue(option, pending, values);
        });
        btn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          stabilizeAgentInteraction();
          hoverSuppressedUntil = Date.now() + 400;
          if (selectedKeys.has(choiceKey)) selectedKeys.delete(choiceKey);
          else selectedKeys.add(choiceKey);
          renderPage();
          await resolveInput(option.option_id, pending.input_id, selectedValues(), false, {
            ...resolveUiOptions(pending),
          });
          requestAgentMemberPanelRefresh();
        });
        list.appendChild(btn);
      });
      info.textContent = `${page + 1}/${totalPages}`;
      prev.disabled = page <= 0;
      next.disabled = page >= totalPages - 1;
    };

    searchInput.addEventListener("input", () => {
      page = 0;
      renderPage();
    });
    prev.addEventListener("click", (ev) => {
      ev.stopPropagation();
      page = Math.max(0, page - 1);
      renderPage();
    });
    next.addEventListener("click", (ev) => {
      ev.stopPropagation();
      page += 1;
      renderPage();
    });
    renderPage();
    wrap.addEventListener("mouseleave", () => restoreGhostForOption(option));
    row.appendChild(wrap);
  } else if (pending.kind === "text") {
    if (pending.ui_widget === "color") {
      row.classList.add("color-picker-row");
      const colorPanel = document.createElement("div");
      colorPanel.className = "color-picker-panel";
      const colorInput = document.createElement("input");
      colorInput.type = "color";
      colorInput.className = "color-picker";
      colorInput.dataset.inputId = pending.input_id;
      colorInput.dataset.optionId = String(option.option_id || "");
      let appliedColor = normalizeFixedHexColor(pending.resolved_value ?? pending.default_value ?? "#4c78a8");
      colorInput.value = appliedColor;
      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "color-apply-btn";
      applyBtn.textContent = "Apply";
      const syncApplyState = () => {
        const next = normalizeFixedHexColor(colorInput.value);
        applyBtn.disabled = next === appliedColor;
      };
      syncApplyState();
      const colorPickerOptionId = String(option.option_id || "");
      const isInsideSameCard = (target) => {
        if (!(target instanceof Element)) return false;
        const card = block.closest(".option-card.post-mark-card");
        return card instanceof HTMLElement ? card.contains(target) : false;
      };
      colorInput.addEventListener("click", (ev) => ev.stopPropagation());
      colorInput.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
        beginColorPickerInteraction(colorPickerOptionId);
      });
      colorInput.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
        beginColorPickerInteraction(colorPickerOptionId);
      });
      colorInput.addEventListener("focus", () => beginColorPickerInteraction(colorPickerOptionId));
      colorInput.addEventListener("input", () => {
        beginColorPickerInteraction(colorPickerOptionId);
        const next = normalizeFixedHexColor(colorInput.value);
        previewPendingValue(option, pending, next);
        syncApplyState();
      });
      colorInput.addEventListener("change", (ev) => {
        ev.stopPropagation();
        const next = normalizeFixedHexColor(colorInput.value);
        previewPendingValue(option, pending, next);
        syncApplyState();
      });
      colorInput.addEventListener("blur", (ev) => {
        const relatedTarget = ev && ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
        if (isInsideSameCard(relatedTarget)) {
          beginColorPickerInteraction(colorPickerOptionId);
          return;
        }
        endColorPickerInteraction(colorPickerOptionId, 120);
      });
      colorPanel.addEventListener("mouseenter", () => {
        beginColorPickerInteraction(colorPickerOptionId);
      });
      colorPanel.addEventListener("mouseleave", (ev) => {
        const relatedTarget = ev && ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
        if (isInsideSameCard(relatedTarget)) {
          beginColorPickerInteraction(colorPickerOptionId);
          return;
        }
        endColorPickerInteraction(colorPickerOptionId, 120);
      });
      applyBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        stabilizeAgentInteraction();
        beginColorPickerInteraction(colorPickerOptionId);
        const next = normalizeFixedHexColor(colorInput.value);
        if (next === appliedColor) {
          holdCardFocusAfterColorApply(colorPickerOptionId);
          return;
        }
        applyBtn.disabled = true;
        const showLoadingCursor = !isAgentMode;
        if (showLoadingCursor) applyBtn.classList.add("loading");
        try {
          await resolveInput(option.option_id, pending.input_id, next, false, resolveUiOptions(pending));
          appliedColor = next;
          requestAgentMemberPanelRefresh();
        } finally {
          if (showLoadingCursor) applyBtn.classList.remove("loading");
          syncApplyState();
        }
        holdCardFocusAfterColorApply(colorPickerOptionId);
      });
      colorPanel.appendChild(colorInput);
      colorPanel.appendChild(applyBtn);
      row.appendChild(colorPanel);
    } else {
      const textbox = document.createElement("input");
      textbox.type = "text";
      textbox.classList.add("pending-text-input");
      textbox.dataset.inputId = pending.input_id;
      textbox.value = String(pending.resolved_value ?? pending.default_value ?? "");
      textbox.placeholder = "Enter title";
      let committedText = String(pending.resolved_value ?? pending.default_value ?? "");
      let committing = false;
      const syncTextboxEdited = () => {
        if (String(textbox.value) !== committedText) textbox.classList.add("input-edited");
        else textbox.classList.remove("input-edited");
      };
      syncTextboxEdited();
      const commitTextboxValue = async () => {
        if (committing) return;
        const next = String(textbox.value ?? "");
        if (next === committedText) {
          syncTextboxEdited();
          return;
        }
        committing = true;
        try {
          await resolveInput(option.option_id, pending.input_id, next, false, resolveUiOptions(pending));
          committedText = next;
          requestAgentMemberPanelRefresh();
        } finally {
          committing = false;
          syncTextboxEdited();
        }
      };
      textbox.addEventListener("click", (ev) => ev.stopPropagation());
      textbox.addEventListener("mousedown", (ev) => ev.stopPropagation());
      textbox.addEventListener("input", () => {
        stabilizeAgentInteraction();
        syncTextboxEdited();
        previewPendingValue(option, pending, textbox.value);
      });
      textbox.addEventListener("blur", () => void commitTextboxValue());
      textbox.addEventListener("mouseleave", async () => {
        await commitTextboxValue();
        restoreGhostForOption(option);
      });
      textbox.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        ev.stopPropagation();
        void commitTextboxValue();
      });
      row.appendChild(textbox);
    }
  } else if (pending.kind === "number") {
    const forceSpinner = isBinMaxbinsPending(pending);
    if (pending.ui_widget === "slider" && !forceSpinner) {
      const sliderWrap = document.createElement("div");
      sliderWrap.className = "slider-wrap";
      const slider = document.createElement("input");
      slider.type = "range";
      slider.addEventListener("click", (ev) => ev.stopPropagation());
      slider.addEventListener("mousedown", (ev) => ev.stopPropagation());
      const minValue = Number.isFinite(Number(pending.min_value)) ? Number(pending.min_value) : 0;
      const maxValue = Number.isFinite(Number(pending.max_value)) ? Number(pending.max_value) : 100;
      const stepValue = Number.isFinite(Number(pending.step)) && Number(pending.step) > 0 ? Number(pending.step) : 1;
      slider.min = String(minValue);
      slider.max = String(maxValue);
      slider.step = String(stepValue);
      const currentValue = Number(
        pending.resolved_value ?? pending.default_value ?? (minValue + maxValue) / 2
      );
      slider.value = String(currentValue);
      const baselineValue = Number(pending.resolved_value ?? pending.default_value ?? currentValue);
      const valueLabel = document.createElement("span");
      valueLabel.className = "slider-value";
      valueLabel.textContent = formatSliderDisplayValue(currentValue, pending);
      const syncSliderEdited = (nextValue) => {
        if (!Number.isFinite(Number(nextValue))) return;
        if (Number(nextValue) !== baselineValue) sliderWrap.classList.add("input-edited");
        else sliderWrap.classList.remove("input-edited");
      };
      syncSliderEdited(currentValue);

      const previewSliderValue = (nextValue) => {
        slider.value = String(nextValue);
        valueLabel.textContent = formatSliderDisplayValue(nextValue, pending);
        syncSliderEdited(nextValue);
        void previewPendingValue(option, pending, nextValue);
        return null;
      };
      const clampSnapSliderValue = (rawValue) => {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) return null;
        const minNum = Number(minValue);
        const maxNum = Number(maxValue);
        if (!Number.isFinite(minNum) || !Number.isFinite(maxNum) || maxNum <= minNum) return null;
        const stepNum = Number(stepValue);
        let nextValue = Math.max(minNum, Math.min(maxNum, parsed));
        if (Number.isFinite(stepNum) && stepNum > 0) {
          nextValue = Math.round((nextValue - minNum) / stepNum) * stepNum + minNum;
        }
        nextValue = Number(nextValue);
        if (!Number.isFinite(nextValue)) return null;
        return Math.max(minNum, Math.min(maxNum, nextValue));
      };
      const sliderValueFromPointerEvent = (ev) => {
        const rect = slider.getBoundingClientRect();
        if (!rect || !Number.isFinite(rect.width) || rect.width <= 0) return null;
        const clientX = Number(ev && ev.clientX);
        if (!Number.isFinite(clientX)) return null;
        const thumbSizeRaw = Number.parseFloat(
          String(getComputedStyle(slider).getPropertyValue("--slider-thumb-size") || "").trim()
        );
        const thumbSize = Number.isFinite(thumbSizeRaw) && thumbSizeRaw > 0 ? thumbSizeRaw : 14;
        // Align pointer mapping to the thumb center travel path.
        const startX = rect.left + thumbSize / 2;
        const usableWidth = Math.max(1, rect.width - thumbSize);
        const ratio = Math.max(0, Math.min(1, (clientX - startX) / usableWidth));
        const rawValue = Number(minValue) + ratio * (Number(maxValue) - Number(minValue));
        return clampSnapSliderValue(rawValue);
      };
      let sliderPreviewRaf = 0;
      let sliderPreviewValue = currentValue;
      let sliderPreviewInFlight = false;
      let sliderPreviewNeedsReplay = false;
      let hoverScrubSuppressUntil = 0;
      let lastCommitValue = null;
      let lastCommitAt = 0;
      let sliderPointerActive = false;
      let sliderHoverPinned = false;
      const setSliderHoverPinned = (pinned) => {
        sliderHoverPinned = Boolean(pinned);
        sliderWrap.classList.toggle("hover-pinned", sliderHoverPinned);
      };
      const queueSliderResolve = (inputId, nextValue) => {
        const numeric = Number(nextValue);
        const inputToken = String(inputId || "").trim();
        if (!inputToken) return;
        if (!Number.isFinite(numeric)) return;
        schedulePendingResolve(option.option_id, inputToken, numeric, optionScope, {
          // Keep slider interactions stable: avoid full card rerender/preview refresh churn.
          noRerender: true,
          noPreview: true,
        });
      };
      const flushSliderResolve = async (inputId, nextValue = null) => {
        const inputToken = String(inputId || "").trim();
        if (!inputToken) return;
        if (nextValue !== null && nextValue !== undefined) {
          const numeric = Number(nextValue);
          if (Number.isFinite(numeric)) {
            queueSliderResolve(inputToken, numeric);
          }
        }
        await flushPendingResolve(option.option_id, inputToken, optionScope, {
          noRerender: true,
          noPreview: true,
        });
      };
      const runSliderPreview = () => {
        if (sliderPreviewInFlight) {
          sliderPreviewNeedsReplay = true;
          return;
        }
        sliderPreviewInFlight = true;
        Promise.resolve(previewSliderValue(sliderPreviewValue))
          .catch(() => null)
          .finally(() => {
            sliderPreviewInFlight = false;
            if (sliderPreviewNeedsReplay) {
              sliderPreviewNeedsReplay = false;
              runSliderPreview();
            }
          });
      };
      const scheduleSliderPreview = (nextValue) => {
        const numeric = Number(nextValue);
        if (!Number.isFinite(numeric)) return;
        slider.value = String(numeric);
        valueLabel.textContent = formatSliderDisplayValue(numeric, pending);
        syncSliderEdited(numeric);
        sliderPreviewValue = numeric;
        if (sliderPreviewRaf) return;
        sliderPreviewRaf = window.requestAnimationFrame(() => {
          sliderPreviewRaf = 0;
          runSliderPreview();
        });
      };
      const handleSliderHoverScrub = (ev) => {
        if (!ev) return;
        if (!sliderPointerActive && sliderHoverPinned) return;
        if (!sliderPointerActive && Date.now() < hoverScrubSuppressUntil) return;
        stabilizeAgentInteraction();
        const scrubValue = sliderValueFromPointerEvent(ev);
        if (!Number.isFinite(scrubValue)) return;
        if (Number(slider.value) === Number(scrubValue)) return;
        scheduleSliderPreview(scrubValue);
      };

      const commitSliderValueNow = async (preferredValue = null) => {
        const sourceValue =
          preferredValue !== null && preferredValue !== undefined ? preferredValue : slider.value;
        const numeric = clampSnapSliderValue(sourceValue);
        if (!Number.isFinite(numeric)) return;
        setSliderHoverPinned(true);
        slider.value = String(numeric);
        scheduleSliderPreview(numeric);
        const now = Date.now();
        if (lastCommitValue !== null && Number(lastCommitValue) === Number(numeric) && now - lastCommitAt < 120) {
          return;
        }
        lastCommitValue = numeric;
        lastCommitAt = now;
        queueSliderResolve(pending.input_id, numeric);
        await flushSliderResolve(pending.input_id);
      };

      slider.addEventListener("input", () => {
        stabilizeAgentInteraction();
        const numeric = clampSnapSliderValue(slider.value);
        if (!Number.isFinite(numeric)) return;
        slider.value = String(numeric);
        scheduleSliderPreview(numeric);
      });
      slider.addEventListener("click", (ev) => {
        ev.stopPropagation();
        stabilizeAgentInteraction();
        const numeric = clampSnapSliderValue(slider.value);
        if (Number.isFinite(numeric)) {
          setSliderHoverPinned(true);
          scheduleSliderPreview(numeric);
        }
      });
      slider.addEventListener("mouseenter", () => {
        stabilizeAgentInteraction();
        if (sliderHoverPinned && !sliderPointerActive) return;
        const numeric = clampSnapSliderValue(slider.value);
        if (Number.isFinite(numeric)) {
          scheduleSliderPreview(numeric);
        }
      });
      slider.addEventListener("pointermove", handleSliderHoverScrub);
      slider.addEventListener("mousemove", handleSliderHoverScrub);
      slider.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
        stabilizeAgentInteraction();
        sliderPointerActive = true;
        setSliderHoverPinned(false);
        hoverScrubSuppressUntil = 0;
        try {
          if (typeof slider.setPointerCapture === "function" && Number.isFinite(Number(ev.pointerId))) {
            slider.setPointerCapture(Number(ev.pointerId));
          }
        } catch (_) {
          // Ignore pointer capture failures.
        }
        const pointerValue = sliderValueFromPointerEvent(ev);
        if (Number.isFinite(pointerValue)) {
          scheduleSliderPreview(pointerValue);
        }
      });
      slider.addEventListener("mouseleave", () => {
        if (sliderPreviewRaf) {
          window.cancelAnimationFrame(sliderPreviewRaf);
          sliderPreviewRaf = 0;
        }
        sliderPreviewNeedsReplay = false;
        if (!sliderPointerActive) {
          hoverScrubSuppressUntil = 0;
        }
        restoreGhostForOption(option);
      });
      slider.addEventListener("pointerup", async (ev) => {
        ev.stopPropagation();
        stabilizeAgentInteraction();
        sliderPointerActive = false;
        hoverScrubSuppressUntil = Date.now() + 40;
        const pointerValue = sliderValueFromPointerEvent(ev);
        await commitSliderValueNow(pointerValue);
      });
      slider.addEventListener("pointercancel", () => {
        sliderPointerActive = false;
      });
      slider.addEventListener("lostpointercapture", () => {
        sliderPointerActive = false;
      });
      slider.addEventListener("change", async (ev) => {
        ev.stopPropagation();
        stabilizeAgentInteraction();
        sliderPointerActive = false;
        hoverScrubSuppressUntil = Date.now() + 40;
        await commitSliderValueNow();
        const resolved = findOptionById(option.option_id, optionScope);
        if (resolved && state.hoveredOptionId === option.option_id) {
          await restoreGhostForOption(option);
        }
      });
      sliderWrap.appendChild(slider);
      sliderWrap.appendChild(valueLabel);
      row.appendChild(sliderWrap);
    } else {
      const number = document.createElement("input");
      number.type = "number";
      number.classList.add("number-spinner");
      number.addEventListener("click", (ev) => ev.stopPropagation());
      number.addEventListener("mousedown", (ev) => ev.stopPropagation());
      const minValue = Number.isFinite(Number(pending.min_value)) ? Number(pending.min_value) : null;
      const maxValue = Number.isFinite(Number(pending.max_value)) ? Number(pending.max_value) : null;
      const stepValue = Number.isFinite(Number(pending.step)) && Number(pending.step) > 0 ? Number(pending.step) : 1;
      if (minValue !== null) number.min = String(minValue);
      if (maxValue !== null) number.max = String(maxValue);
      number.step = String(stepValue);
      number.value = String(pending.resolved_value ?? pending.default_value ?? 0);

      const clampNumber = (rawValue) => {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) return null;
        let nextValue = parsed;
        if (minValue !== null) nextValue = Math.max(minValue, nextValue);
        if (maxValue !== null) nextValue = Math.min(maxValue, nextValue);
        if (stepValue > 0) {
          const anchor = minValue !== null ? minValue : 0;
          nextValue = Math.round((nextValue - anchor) / stepValue) * stepValue + anchor;
        }
        return Number(nextValue);
      };

      let spinnerCommitTimer = null;
      number.addEventListener("input", () => {
        const clamped = clampNumber(number.value);
        if (clamped === null) return;
        previewPendingValue(option, pending, clamped);
        // Auto-commit after a short delay so spinner arrow clicks take
        // effect without requiring the user to blur the input.
        if (spinnerCommitTimer) clearTimeout(spinnerCommitTimer);
        spinnerCommitTimer = setTimeout(async () => {
          spinnerCommitTimer = null;
          stabilizeAgentInteraction();
          const value = clampNumber(number.value);
          if (value === null) return;
          number.value = String(value);
          await resolveInput(option.option_id, pending.input_id, value, false, {
            ...resolveUiOptions(pending),
          });
          requestAgentMemberPanelRefresh();
        }, 350);
      });
      number.addEventListener("mouseleave", () => restoreGhostForOption(option));
      number.addEventListener("change", async (ev) => {
        ev.stopPropagation();
        stabilizeAgentInteraction();
        if (spinnerCommitTimer) { clearTimeout(spinnerCommitTimer); spinnerCommitTimer = null; }
        const clamped = clampNumber(number.value);
        if (clamped === null) return;
        number.value = String(clamped);
        await resolveInput(option.option_id, pending.input_id, clamped, false, {
          ...resolveUiOptions(pending),
        });
        requestAgentMemberPanelRefresh();
      });
      row.appendChild(number);
    }
  } else if (pending.kind === "date" && pending.ui_widget === "date") {
    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.addEventListener("click", (ev) => ev.stopPropagation());
    dateInput.addEventListener("mousedown", (ev) => ev.stopPropagation());
    dateInput.value = String(pending.resolved_value ?? pending.default_value ?? "");
    dateInput.addEventListener("input", () => previewPendingValue(option, pending, dateInput.value));
    dateInput.addEventListener("mouseleave", () => restoreGhostForOption(option));
    dateInput.addEventListener("change", async (ev) => {
      ev.stopPropagation();
      stabilizeAgentInteraction();
      await resolveInput(option.option_id, pending.input_id, dateInput.value, false, {
        ...resolveUiOptions(pending),
      });
      requestAgentMemberPanelRefresh();
    });
    row.appendChild(dateInput);
  } else if (pending.kind === "boolean") {
    const yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.textContent = "Yes";
    const noBtn = document.createElement("button");
    noBtn.type = "button";
    noBtn.textContent = "No";

    const activeRaw = selectedLike ? pendingEffectiveValue(pending) : null;
    const activeValue = activeRaw === null || activeRaw === undefined ? null : Boolean(activeRaw);
    const defaultValue = !selectedLike && statusToken === "default" ? Boolean(pending.default_value) : null;
    if (activeValue === true) yesBtn.classList.add("active");
    if (activeValue === false) noBtn.classList.add("active");
    if (defaultValue === true) {
      yesBtn.classList.add("default-choice");
    }
    if (defaultValue === false) {
      noBtn.classList.add("default-choice");
    }

    yesBtn.addEventListener("mouseenter", () => previewPendingValue(option, pending, true));
    noBtn.addEventListener("mouseenter", () => previewPendingValue(option, pending, false));
    yesBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      stabilizeAgentInteraction();
      await resolveInput(option.option_id, pending.input_id, true, false, resolveUiOptions(pending));
      requestAgentMemberPanelRefresh();
    });
    noBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      stabilizeAgentInteraction();
      await resolveInput(option.option_id, pending.input_id, false, false, resolveUiOptions(pending));
      requestAgentMemberPanelRefresh();
    });
    row.appendChild(yesBtn);
    row.appendChild(noBtn);
    row.addEventListener("mouseleave", () => restoreGhostForOption(option));
  }

  block.appendChild(row);
  parent.appendChild(block);
}


function collectMemberPendingInputs(option, member, hasExplicitRadius2Member) {
  const memberPending = pendingInputsForMember(option, member);
  let pendingForSection = memberPending.slice();
  if (pendingForSection.length === 0) {
    const allPending = Array.isArray(option && option.pending_inputs) ? option.pending_inputs : [];
    const memberToken = String(member || "").trim();
    if (allPending.length > 0) {
      const explicit = allPending.filter(
        (item) => String(item && item.action_unit_id ? item.action_unit_id : "").trim() === memberToken
      );
      if (explicit.length > 0) {
        pendingForSection = explicit.slice();
      } else {
        const memberCount = Array.isArray(option && option.members) ? option.members.length : 0;
        if (memberCount <= 1) {
          pendingForSection = allPending.slice();
        }
      }
    }
  }
  if (String(member || "") === "encode.map.position.radius" && !hasExplicitRadius2Member) {
    const linkedRadius2Pending = pendingInputsForMember(option, "encode.map.position.radius2");
    linkedRadius2Pending.forEach((item) => {
      if (!pendingForSection.includes(item)) pendingForSection.push(item);
    });
  }
  return pendingForSection;
}

function renderAgentMemberPanel(option, member, container, optionScope, opts = {}) {
  if (!(container instanceof HTMLElement)) return null;
  const members = Array.isArray(option && option.members) ? option.members : [];
  const memberIndex = Number.isInteger(Number(opts.memberIndex)) ? Number(opts.memberIndex) : members.indexOf(member);
  const disabledIndices = new Set(
    (Array.isArray(option && option.disabled_step_indices) ? option.disabled_step_indices : [])
      .map((index) => Number(index))
      .filter((index) => Number.isInteger(index) && index >= 0)
  );
  const enabled = Object.prototype.hasOwnProperty.call(opts, "enabled")
    ? Boolean(opts.enabled)
    : !disabledIndices.has(memberIndex);
  const hasExplicitRadius2Member = members.some((item) => String(item || "") === "encode.map.position.radius2");
  const panel = document.createElement("div");
  panel.className = "agent-member-panel";
  panel.dataset.member = String(member || "");
  const header = document.createElement("div");
  header.className = "member-header";
  const title = document.createElement("div");
  title.className = "member-title";
  title.textContent = actionLabel(member);
  header.appendChild(title);
  panel.appendChild(header);

  const body = document.createElement("div");
  body.className = "member-inputs";
  if (!enabled) {
    const disabledHint = document.createElement("div");
    disabledHint.className = "member-no-input";
    disabledHint.textContent = "Step disabled.";
    body.appendChild(disabledHint);
  } else {
    const visiblePending = collectMemberPendingInputs(option, member, hasExplicitRadius2Member)
      .filter((pending) => shouldRenderPendingInput(option, pending));
    if (visiblePending.length === 0) {
      const empty = document.createElement("div");
      empty.className = "member-no-input";
      empty.textContent = "No input required.";
      body.appendChild(empty);
    } else {
      visiblePending.forEach((pending) => renderPendingInput(option, pending, body, { compact: true }));
    }
  }
  panel.appendChild(body);
  container.innerHTML = "";
  container.appendChild(panel);
  return panel;
}

function renderGroupedPendingInputs(option, container, optionScope) {
  const members = Array.isArray(option.members) ? option.members : [];
  const disabledIndices = new Set(
    (Array.isArray(option.disabled_step_indices) ? option.disabled_step_indices : [])
      .map((index) => Number(index))
      .filter((index) => Number.isInteger(index) && index >= 0)
  );
  const hasExplicitRadius2Member = members.some(
    (member) => String(member || "") === "encode.map.position.radius2"
  );
  const memberRail = document.createElement("div");
  memberRail.className = "member-rail";
  container.appendChild(memberRail);
  members.forEach((member, memberIndex) => {
    const section = document.createElement("div");
    section.className = "member-section";
    const enabled = !disabledIndices.has(memberIndex);
    section.classList.toggle("is-disabled-step", !enabled);
    const header = document.createElement("div");
    header.className = "member-header";
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "member-toggle-btn";
    toggleBtn.textContent = enabled ? "■" : "□";
    toggleBtn.setAttribute("aria-label", enabled ? "Disable step" : "Enable step");
    toggleBtn.title = enabled ? "Disable step" : "Enable step";
    toggleBtn.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (state.interactionLocked) return;
      toggleBtn.disabled = true;
      try {
        await toggleTrajectoryStep(option, optionScope, memberIndex, !enabled);
      } catch (err) {
        setStatus(`Step toggle failed: ${err.message}`);
      } finally {
        toggleBtn.disabled = false;
      }
    });
    header.appendChild(toggleBtn);
    const title = document.createElement("div");
    title.className = "member-title";
    title.textContent = actionLabel(member);
    header.appendChild(title);
    section.appendChild(header);

    const body = document.createElement("div");
    body.className = "member-inputs";
    const pendingForSection = collectMemberPendingInputs(option, member, hasExplicitRadius2Member);
    const visibleMemberPending = pendingForSection.filter((pending) => shouldRenderPendingInput(option, pending));
    if (!enabled) {
      const disabledHint = document.createElement("div");
      disabledHint.className = "member-no-input";
      disabledHint.textContent = "Step disabled.";
      body.appendChild(disabledHint);
    } else if (visibleMemberPending.length === 0) {
      const empty = document.createElement("div");
      empty.className = "member-no-input";
      empty.textContent = "No input required.";
      body.appendChild(empty);
    } else {
      visibleMemberPending.forEach((pending) => renderPendingInput(option, pending, body, { compact: true }));
    }
    section.appendChild(body);
    memberRail.appendChild(section);
  });
}


  return {
    renderPendingInput,
    renderGroupedPendingInputs,
    renderAgentMemberPanel,
  };
}

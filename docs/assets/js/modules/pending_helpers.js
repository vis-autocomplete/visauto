export function createPendingHelpers({
  state,
  setStatus,
  latestOptionSnapshot,
  resolveInput,
  findOptionById,
  titleCaseToken,
}) {
  function normalizeInferredTypeToVegaLite(raw) {
    const token = String(raw || "").trim().toLowerCase();
    if (
      token === "numeric" ||
      token === "number" ||
      token === "integer" ||
      token === "int" ||
      token === "float" ||
      token === "double" ||
      token === "quantitative"
    ) {
      return "quantitative";
    }
    if (token === "temporal" || token === "date" || token === "datetime" || token === "time") {
      return "temporal";
    }
    if (token === "ordinal") return "ordinal";
    if (token === "nominal" || token === "categorical" || token === "string" || token === "text" || token === "boolean") {
      return "nominal";
    }
    return "unknown";
  }

  function inferVegaLiteTypeForField(fieldName) {
    const token = String(fieldName || "").trim();
    if (!token) return "unknown";
    const session = state && state.state ? state.state : null;
    const columns = session && Array.isArray(session.dataset_columns) ? session.dataset_columns : [];
    const lowered = token.toLowerCase();
    const direct = columns.find((col) => String(col && col.name ? col.name : "").trim() === token);
    if (direct) return normalizeInferredTypeToVegaLite(direct.inferred_type);
    const folded = columns.find((col) => String(col && col.name ? col.name : "").trim().toLowerCase() === lowered);
    if (folded) return normalizeInferredTypeToVegaLite(folded.inferred_type);
    return "unknown";
  }

  function encodingChannelFromPending(pending) {
    const pointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "").trim();
    if (pointer.startsWith("/encoding/")) {
      const parts = pointer.split("/").filter(Boolean);
      if (parts.length >= 2) return String(parts[1] || "").trim().toLowerCase();
    }
    const actionUnitId = String(pending && pending.action_unit_id ? pending.action_unit_id : "").trim();
    const positionPrefix = "encode.map.position.";
    const propertyPrefix = "encode.map.property.";
    if (actionUnitId.startsWith(positionPrefix)) return String(actionUnitId.slice(positionPrefix.length) || "").trim().toLowerCase();
    if (actionUnitId.startsWith(propertyPrefix)) return String(actionUnitId.slice(propertyPrefix.length) || "").trim().toLowerCase();
    return "";
  }

  function encodingFieldTypeForAction(option, actionUnitId, pending) {
    const fieldPending = encodeFieldPendingForAction(option, actionUnitId);
    const fieldValue = String(pendingEffectiveValue(fieldPending) || "").trim();
    if (fieldValue) {
      const inferred = inferVegaLiteTypeForField(fieldValue);
      if (inferred !== "unknown") return inferred;
    }
    const channel = encodingChannelFromPending(pending);
    const spec = option && option.final_spec && typeof option.final_spec === "object" ? option.final_spec : null;
    const encoding = spec && spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
    const channelDef = encoding && channel && typeof encoding[channel] === "object" ? encoding[channel] : null;
    if (channelDef && typeof channelDef === "object") {
      const explicitType = normalizeInferredTypeToVegaLite(channelDef.type);
      if (explicitType !== "unknown") return explicitType;
      const inferredFromField = inferVegaLiteTypeForField(channelDef.field);
      if (inferredFromField !== "unknown") return inferredFromField;
      if (String(channelDef.aggregate || "").trim()) return "quantitative";
    }
    return "unknown";
  }

  function barCountAggregateContext(option, actionUnitId, pending, mappedType) {
    const channel = encodingChannelFromPending(pending) || String(actionUnitId || "").replace(/^encode\.map\.(position|property)\./, "").trim().toLowerCase();
    if (channel !== "x" && channel !== "y") return false;
    if (mappedType !== "nominal" && mappedType !== "ordinal") return false;
    const spec = option && option.final_spec && typeof option.final_spec === "object" ? option.final_spec : null;
    if (!spec) return false;
    const mark = spec.mark;
    const markToken =
      typeof mark === "string"
        ? String(mark || "").trim().toLowerCase()
        : mark && typeof mark === "object"
          ? String(mark.type || "").trim().toLowerCase()
          : "";
    if (markToken !== "bar") return false;
    const encoding = spec.encoding && typeof spec.encoding === "object" ? spec.encoding : null;
    if (!encoding) return false;
    const opposite = channel === "x" ? "y" : "x";
    const oppositeDef = encoding[opposite] && typeof encoding[opposite] === "object" ? encoding[opposite] : null;
    if (!oppositeDef) return false;
    const oppositeType = normalizeInferredTypeToVegaLite(oppositeDef.type);
    if (oppositeType !== "nominal" && oppositeType !== "ordinal" && !String(oppositeDef.bin || "").trim()) return false;
    const aggregatePending = encodeAggregateOpPendingForAction(option, actionUnitId);
    const aggregateChoices = Array.isArray(aggregatePending && aggregatePending.choices) ? aggregatePending.choices : [];
    return aggregateChoices.some((choice) => String(choice && choice.value !== undefined ? choice.value : "").trim().toLowerCase() === "count");
  }

  function pendingInputsForMember(option, member) {
    const pending = Array.isArray(option.pending_inputs) ? option.pending_inputs : [];
    return pending.filter((item) => String(item.action_unit_id || "") === String(member || ""));
  }

  function pendingEffectiveValue(pending) {
    if (!pending || typeof pending !== "object") return null;
    if (pending.resolved_value !== undefined && pending.resolved_value !== null) return pending.resolved_value;
    return pending.default_value;
  }

  function encodeFieldPendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find(
      (item) => String(item.kind || "") === "field_mapping" && String(item.apply_mode || "json_pointer") === "json_pointer"
    );
  }

  function encodeTransformModeForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    const modePending = memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "encoding_semantic" &&
        String(item.semantic_key || "") === "encode_transform_mode"
    );
    const raw = pendingEffectiveValue(modePending) ?? "raw";
    const token = String(raw || "raw").trim().toLowerCase();
    if (token === "bin" || token === "aggregate") return token;
    return "raw";
  }

  function encodeTransformModePendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "encoding_semantic" &&
        String(item.semantic_key || "") === "encode_transform_mode"
    );
  }

  function encodeAggregateOpPendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "encoding_semantic" &&
      String(item.semantic_key || "") === "encode_aggregate_op"
    );
  }

  function encodePropertySourcePendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "encoding_semantic" &&
        String(item.semantic_key || "") === "encode_property_value_source"
    );
  }

  function encodePropertySourceModeForAction(option, actionUnitId) {
    const sourcePending = encodePropertySourcePendingForAction(option, actionUnitId);
    const fallbackToken = String(sourcePending && sourcePending.default_value ? sourcePending.default_value : "")
      .trim()
      .toLowerCase();
    const fallback = fallbackToken === "fixed" || fallbackToken === "count" ? fallbackToken : "variable";
    const token = String(pendingEffectiveValue(sourcePending) ?? fallback).trim().toLowerCase();
    if (token === "fixed" || token === "variable" || token === "count") return token;
    return fallback;
  }

  function normalizeFacetLayoutMode(raw, fallback = "column") {
    const token = String(raw || "").trim().toLowerCase();
    if (token === "row" || token === "column" || token === "grid") return token;
    return fallback === "row" || fallback === "column" || fallback === "grid" ? fallback : "column";
  }

  function facetLayoutModePendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "facet_semantic" &&
        String(item.semantic_key || "") === "facet_layout_mode"
    );
  }

  function facetLayoutModeForAction(option, actionUnitId, fallback = "column") {
    const pending = facetLayoutModePendingForAction(option, actionUnitId);
    return normalizeFacetLayoutMode(pendingEffectiveValue(pending), fallback);
  }

  function normalizeWindowProfile(raw, fallback = "rank_rows") {
    const token = String(raw || "").trim().toLowerCase();
    if (
      token === "rank_rows" ||
      token === "dense_rank" ||
      token === "percent_rank" ||
      token === "running_total" ||
      token === "moving_average" ||
      token === "previous_value" ||
      token === "next_value" ||
      token === "ntile_buckets"
    ) {
      return token;
    }
    return fallback;
  }

  function windowProfilePendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "transform_semantic" &&
        String(item.transform_op || "") === "window" &&
        String(item.semantic_key || "") === "window_profile"
    );
  }

  function windowProfileForAction(option, actionUnitId, fallback = "rank_rows") {
    const pending = windowProfilePendingForAction(option, actionUnitId);
    return normalizeWindowProfile(pendingEffectiveValue(pending), fallback);
  }

  function isAxisTitleStyleAction(actionUnitId) {
    const token = String(actionUnitId || "").trim();
    return token === "guide.configure.axis.x.title_style" || token === "guide.configure.axis.y.title_style";
  }

  function axisTitleEnabledPendingForAction(option, actionUnitId) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    return memberPending.find((item) => String(item.semantic_key || "") === "axis_title_enabled");
  }

  function axisTitleEnabledForAction(option, actionUnitId, fallback = true) {
    const pending = axisTitleEnabledPendingForAction(option, actionUnitId);
    const raw = pendingEffectiveValue(pending);
    if (typeof raw === "boolean") return raw;
    if (raw === undefined || raw === null) return Boolean(fallback);
    const token = String(raw).trim().toLowerCase();
    if (token === "true" || token === "1" || token === "yes" || token === "on") return true;
    if (token === "false" || token === "0" || token === "no" || token === "off") return false;
    return Boolean(fallback);
  }

  function shouldRenderPendingInput(option, pending) {
    const planningMode = String(option && option.planning_mode ? option.planning_mode : "").trim().toLowerCase();
    const isAgentMode = planningMode === "agent";
    const targetPointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "");
    if (targetPointer === "/width" || targetPointer === "/height") {
      return false;
    }
    const actionUnitId = String(pending && pending.action_unit_id ? pending.action_unit_id : "");
    const pendingKind = String(pending && pending.kind ? pending.kind : "");
    const sourcePending = encodePropertySourcePendingForAction(option, actionUnitId);
    const hasSourceToggle = Boolean(sourcePending);
    const sourceMode = hasSourceToggle ? encodePropertySourceModeForAction(option, actionUnitId) : "variable";
    if (pendingKind === "field_mapping" && hasSourceToggle) {
      return sourceMode === "variable";
    }
    if (pendingKind === "palette_select" && hasSourceToggle) {
      return sourceMode === "variable" || sourceMode === "count";
    }
    const axisTitleStyleAction = isAxisTitleStyleAction(actionUnitId);
    if (axisTitleStyleAction) {
      const semanticKey = String(pending && pending.semantic_key ? pending.semantic_key : "");
      if (semanticKey === "axis_title_enabled") {
        return true;
      }
      if (!axisTitleEnabledForAction(option, actionUnitId, true)) {
        return false;
      }
    }

    const applyMode = String(pending && pending.apply_mode ? pending.apply_mode : "");
    if (applyMode === "transform_semantic" && String(pending && pending.transform_op ? pending.transform_op : "") === "window") {
      const semanticKey = String(pending && pending.semantic_key ? pending.semantic_key : "");
      const profile = windowProfileForAction(option, actionUnitId, "rank_rows");
      if (semanticKey === "source_field") {
        return (
          profile === "running_total" ||
          profile === "moving_average" ||
          profile === "previous_value" ||
          profile === "next_value"
        );
      }
      if (semanticKey === "window_span") return profile === "moving_average";
      if (semanticKey === "window_offset") return profile === "previous_value" || profile === "next_value";
      if (semanticKey === "window_buckets") return profile === "ntile_buckets";
      return true;
    }
    if (applyMode === "transform_semantic" && String(pending && pending.transform_op ? pending.transform_op : "") === "regression") {
      const semanticKey = String(pending && pending.semantic_key ? pending.semantic_key : "");
      if (semanticKey === "regression_order") {
        const memberPending = pendingInputsForMember(option, actionUnitId);
        const methodPending = memberPending.find(
          (item) =>
            String(item.apply_mode || "") === "transform_semantic" &&
            String(item.transform_op || "") === "regression" &&
            String(item.semantic_key || "") === "regression_method"
        );
        const methodToken = String(pendingEffectiveValue(methodPending) || "linear")
          .trim()
          .toLowerCase();
        return methodToken === "poly";
      }
      return true;
    }
    if (applyMode === "facet_semantic") {
      const semanticKey = String(pending && pending.semantic_key ? pending.semantic_key : "");
      if (semanticKey === "facet_grid_columns") {
        const mode = facetLayoutModeForAction(option, actionUnitId, "column");
        return mode === "grid";
      }
      return true;
    }
    if (applyMode !== "encoding_semantic") return true;
    const fieldPending = encodeFieldPendingForAction(option, actionUnitId);
    const fieldStatus = String(fieldPending && fieldPending.status ? fieldPending.status : "");
    const fieldSelected =
      !fieldPending ||
      fieldStatus === "selected" ||
      (
        fieldStatus === "default" &&
        fieldPending.default_value !== undefined &&
        fieldPending.default_value !== null &&
        !(String(fieldPending.kind || "").trim().toLowerCase() === "text" && String(fieldPending.default_value).trim() === "")
      );
    const semanticKey = String(pending && pending.semantic_key ? pending.semantic_key : "");
    const imageSizeSemantic = semanticKey === "encode_property_image_height";
    if (semanticKey === "encode_property_value_source") {
      return true;
    }
    if (semanticKey === "encode_property_fixed_value" || imageSizeSemantic) {
      return hasSourceToggle && sourceMode === "fixed";
    }
    if (hasSourceToggle && sourceMode !== "variable") {
      return false;
    }
    const transformSemanticKey =
      semanticKey === "encode_transform_mode" ||
      semanticKey === "encode_aggregate_op" ||
      semanticKey === "encode_bin_maxbins" ||
      semanticKey === "encode_dual_bin_color_mode";
    if (transformSemanticKey) {
      const mappedType = encodingFieldTypeForAction(option, actionUnitId, pending);
      if (mappedType !== "unknown" && mappedType !== "quantitative" && !barCountAggregateContext(option, actionUnitId, pending, mappedType)) {
        return false;
      }
    }
    if (semanticKey === "encode_transform_mode") {
      // Step 2 appears only after Step 1 (field) is selected.
      return isAgentMode ? true : fieldSelected;
    }
    if (semanticKey === "encode_theta_stack_mode") {
      return isAgentMode ? true : fieldSelected;
    }
    if (semanticKey === "encode_bar_color_layout") {
      return isAgentMode ? true : fieldSelected;
    }
    if (semanticKey === "encode_aggregate_op") {
      if (!fieldSelected) return false;
      // Aggregate choices are rendered inline with transform choices for easier discovery.
      return false;
    }
    if (semanticKey !== "encode_bin_maxbins" && semanticKey !== "encode_dual_bin_color_mode") return true;

    // Step 3 appears after Step 2 is set, but allow default-bin to expose
    // bin controls immediately for quantitative mappings.
    const modePending = encodeTransformModePendingForAction(option, actionUnitId);
    const modeStatus = String(modePending && modePending.status ? modePending.status : "").trim().toLowerCase();
    const modeSelected = modeStatus === "selected";
    const mode = encodeTransformModeForAction(option, String(pending.action_unit_id || ""));
    const modeDefaultBin = modeStatus === "default" && mode === "bin";
    if (!isAgentMode && (!fieldSelected || (!modeSelected && !modeDefaultBin))) return false;

    if (semanticKey === "encode_bin_maxbins") return mode === "bin";
    if (semanticKey === "encode_dual_bin_color_mode") return mode === "bin";
    return true;
  }

  function visiblePendingInputs(option) {
    const all = Array.isArray(option && option.pending_inputs) ? option.pending_inputs : [];
    return all.filter((pending) => shouldRenderPendingInput(option, pending));
  }

  function unresolvedVisiblePendingInputs(option) {
    return visiblePendingInputs(option).filter((pending) => String(pending.status || "") !== "selected");
  }

  function pendingHasCommitUsableValue(pending) {
    if (!pending || typeof pending !== "object") return false;
    const status = String(pending.status || "");
    if (status === "selected") return true;
    if (status !== "default") return false;
    const defaultValue = pending.default_value;
    if (defaultValue === undefined || defaultValue === null) return false;
    const kind = String(pending.kind || "");
    if (kind === "text" || kind === "enum" || kind === "field_mapping" || kind === "palette_select") {
      if (String(defaultValue).trim() === "") return false;
    }
    return true;
  }

  function unresolvedRequiredPendingInputs(optionLike) {
    const option = latestOptionSnapshot(optionLike);
    if (!option || typeof option !== "object") return [];
    const all = Array.isArray(option.pending_inputs) ? option.pending_inputs : [];
    return all.filter((pending) => {
      if (!pending || typeof pending !== "object") return false;
      if (!pending.required) return false;
      if (!shouldRenderPendingInput(option, pending)) return false;
      return !pendingHasCommitUsableValue(pending);
    });
  }

  function unresolvedAllRequiredPendingInputs(optionLike) {
    const option = latestOptionSnapshot(optionLike);
    if (!option || typeof option !== "object") return [];
    const all = Array.isArray(option.pending_inputs) ? option.pending_inputs : [];
    return all.filter((pending) => {
      if (!pending || typeof pending !== "object") return false;
      if (!pending.required) return false;
      return !pendingHasCommitUsableValue(pending);
    });
  }

  function canExplicitCommitOptionFromUi(optionLike) {
    const option = latestOptionSnapshot(optionLike);
    if (!option || typeof option !== "object") return false;
    if (!option.final_spec || typeof option.final_spec !== "object") return false;
    if (!option.selectable) return false;
    return unresolvedRequiredPendingInputs(option).length === 0;
  }

  function commitBlockedStatus(optionLike) {
    const option = latestOptionSnapshot(optionLike);
    if (!option) {
      setStatus("Option is not available anymore.");
      return;
    }
    const unresolved = unresolvedRequiredPendingInputs(option);
    if (unresolved.length > 0) {
      const suffix = unresolved.length === 1 ? "" : "s";
      setStatus(`Select ${unresolved.length} remaining suboption${suffix} before commit.`);
      return;
    }
    if (!option.selectable) {
      const reason = String(
        option.error_summary ||
          (option.validity && Array.isArray(option.validity.errors) && option.validity.errors[0]
            ? option.validity.errors[0]
            : "")
      ).trim();
      if (reason) {
        setStatus(`Option is not selectable: ${reason}`);
        return;
      }
      setStatus("Option is not selectable yet.");
      return;
    }
    setStatus("Option is not ready to commit.");
  }

  function defaultCommitValueForPending(cardNode, pending) {
    if (!pending || typeof pending !== "object") return null;
    if (pending.kind === "field_mapping" || pending.kind === "palette_select" || pending.kind === "enum") {
      const candidates = [];
      if (pending.default_value !== undefined && pending.default_value !== null) {
        candidates.push(pending.default_value);
      }
      if (Array.isArray(pending.choices)) {
        pending.choices.forEach((choice) => {
          if (!choice || typeof choice !== "object") return;
          candidates.push(choice.value);
        });
      }
      for (const candidate of candidates) {
        if (typeof candidate === "string") {
          if (!candidate.trim()) continue;
          return candidate;
        }
        if (candidate !== null && candidate !== undefined) return candidate;
      }
      return null;
    }
    if (pending.kind === "text") {
      const inputEl =
        cardNode instanceof HTMLElement ? cardNode.querySelector(`input[data-input-id="${pending.input_id}"]`) : null;
      const typed = inputEl ? String(inputEl.value || "").trim() : "";
      if (typed) return typed;
      const def = pending.default_value;
      if (typeof def === "string" && def.trim()) return def;
      return null;
    }
    if (pending.default_value !== undefined && pending.default_value !== null) {
      return pending.default_value;
    }
    if (pending.kind === "multi_enum") {
      if (Array.isArray(pending.default_value)) return pending.default_value;
      return [];
    }
    if (pending.kind === "date") return "2000-01-01";
    if (pending.kind === "boolean") return false;
    if (pending.kind === "number") return 0;
    return null;
  }

  async function applyDefaultRequiredPendingForCommit(cardNode, option, scope = null) {
    let latest = option;
    let progress = true;
    const attempted = new Set();
    while (latest && progress) {
      progress = false;
      const unresolved = unresolvedAllRequiredPendingInputs(latest).filter((pending) => {
        const inputId = String(pending && pending.input_id ? pending.input_id : "").trim();
        if (!inputId || attempted.has(inputId)) return false;
        return true;
      });
      if (unresolved.length === 0) break;
      for (const pending of unresolved) {
        const inputId = String(pending.input_id || "").trim();
        if (!inputId) continue;
        attempted.add(inputId);
        const defaultValue = defaultCommitValueForPending(cardNode, pending);
        if (
          defaultValue === null ||
          defaultValue === undefined ||
          (pending.kind === "text" && String(defaultValue).trim() === "")
        ) {
          continue;
        }
        await resolveInput(latest.option_id, inputId, defaultValue, false, {
          triggerPending: pending,
          scope,
        });
        latest = findOptionById(latest.option_id, scope) || latest;
        progress = true;
      }
    }
    return latest;
  }

  function bindForcefulAccept(button, handler) {
    if (!(button instanceof HTMLButtonElement)) return;
    if (typeof handler !== "function") return;
    let inFlight = false;
    let lastTriggeredAt = 0;
    const trigger = async (ev) => {
      if (ev) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      if (state.interactionLocked || inFlight) return;
      const now = Date.now();
      if (now - lastTriggeredAt < 80) return;
      lastTriggeredAt = now;
      inFlight = true;
      button.disabled = true;
      try {
        await handler();
      } finally {
        inFlight = false;
        if (button.isConnected) button.disabled = false;
      }
    };
    button.addEventListener("click", (ev) => {
      void trigger(ev);
    });
    button.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      void trigger(ev);
    });
    button.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      void trigger(ev);
    });
  }

  function isBinMaxbinsPending(pending) {
    if (!pending || typeof pending !== "object") return false;
    return (
      String(pending.apply_mode || "") === "encoding_semantic" &&
      String(pending.semantic_key || "") === "encode_bin_maxbins"
    );
  }

  function memberPendingStatus(option, member) {
    const memberPending = pendingInputsForMember(option, member);
    if (memberPending.length === 0) return "selected";
    return memberPending.every((item) => item.status === "selected") ? "selected" : "pending";
  }

  function unresolvedGroupMembers(option) {
    const members = Array.isArray(option.members) ? option.members : [];
    return members.filter((member) => memberPendingStatus(option, member) !== "selected");
  }

  function groupedOptionTitle(option) {
    const members = Array.isArray(option && option.members) ? option.members : [];
    const count = members.length;
    if (count === 0) return "Configure actions";
    const first = String(members[0] || "");
    const prefix = first.split(".").slice(0, 3).join(".");

    if (first.startsWith("encode.map.")) return `Configure encoding actions (${count})`;
    if (first.startsWith("transform.apply.")) return `Configure transform actions (${count})`;
    if (prefix === "guide.configure.axis") return `Configure axis styling (${count})`;
    if (prefix === "guide.configure.legend") return `Configure legend styling (${count})`;
    if (prefix === "guide.add.title") return `Configure chart title (${count})`;
    if (prefix === "guide.configure.title") return `Configure title defaults (${count})`;
    if (first.startsWith("scale.configure.")) {
      const target = first.split(".")[2] || "scale";
      return `Configure ${titleCaseToken(target)} scale (${count})`;
    }
    if (first.startsWith("coord.configure.")) {
      const target = first.split(".")[2] || "view";
      return `Configure ${titleCaseToken(target)} view (${count})`;
    }
    if (first.startsWith("mark.configure.")) {
      const target = first.split(".")[2] || "mark";
      return `Configure ${titleCaseToken(target)} mark (${count})`;
    }
    if (first.startsWith("style.configure.")) {
      const target = first.split(".")[2] || "style";
      return `Configure ${titleCaseToken(target)} style (${count})`;
    }
    if (first.startsWith("guide.configure.") || first.startsWith("guide.add.")) {
      return `Configure style actions (${count})`;
    }
    return `Configure actions (${count})`;
  }

  return {
    pendingInputsForMember,
    pendingEffectiveValue,
    encodeFieldPendingForAction,
    encodeTransformModeForAction,
    encodeTransformModePendingForAction,
    encodeAggregateOpPendingForAction,
    encodePropertySourcePendingForAction,
    encodePropertySourceModeForAction,
    normalizeFacetLayoutMode,
    facetLayoutModePendingForAction,
    facetLayoutModeForAction,
    normalizeWindowProfile,
    windowProfilePendingForAction,
    windowProfileForAction,
    shouldRenderPendingInput,
    visiblePendingInputs,
    unresolvedVisiblePendingInputs,
    pendingHasCommitUsableValue,
    unresolvedRequiredPendingInputs,
    unresolvedAllRequiredPendingInputs,
    canExplicitCommitOptionFromUi,
    commitBlockedStatus,
    defaultCommitValueForPending,
    applyDefaultRequiredPendingForCommit,
    bindForcefulAccept,
    isBinMaxbinsPending,
    memberPendingStatus,
    unresolvedGroupMembers,
    groupedOptionTitle,
  };
}

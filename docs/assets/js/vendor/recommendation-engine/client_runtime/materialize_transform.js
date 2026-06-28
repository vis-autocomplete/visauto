import { toToken } from "./dataset_profile_core.js";
import { getJsonPointerValue, setJsonPointerValue } from "../json_pointer.js";
import {
  WINDOW_PROFILE_CHOICES,
  WINDOW_PROFILE_NEEDS_SOURCE,
  REGRESSION_METHOD_CHOICES,
  transformChannelChoices,
  filterPendingContext,
  buildFilterPredicate,
  chooseTransformSourceField,
  inferAggregateSource,
  transformTargetDefault,
  windowDefaultProfile,
  windowDefaultSourceField,
  windowStepForProfile,
  windowProfileFromStep,
  windowTargetChannelForAlias,
  windowSpanFromStep,
  windowOffsetFromStep,
  windowBucketsFromStep,
  regressionOrderFromStep,
} from "../transform_runtime_core.js";
import {
  buildRegressionOverlayTracks,
  regressionGroupingChoices,
  containsRegressionTransform,
} from "./regression_overlay_core.js";
import { makePendingInput, normalizeVegaLiteTypeToken } from "./materialize_style.js";
import {
  markTypeTokenFromSpec,
  inferVegaLiteTypeForField,
  transformSourceType,
  fieldChoices,
  ensureEncoding,
  ensureObject,
  defaultEncodingChannel,
  applyDefaultFieldMapping,
  pickField,
  isBinnedChannelDef,
  domainValuesForField,
  numericDomainFromField,
  temporalDomainFromField,
  paddedNumericSliderBounds,
  paddedTemporalSliderChoices,
  defaultChartTitle,
} from "./materialize_encode.js";
import { deepClone } from "./dataset_profile_core.js";

const cloneValue = deepClone;

function appendTransformSemanticPending(pendingList, {
  optionId,
  actionId,
  transformOp,
  transformIndex,
  suffix,
  kind,
  semanticKey,
  targetPointer,
  required = true,
  choices = [],
  defaultValue = null,
  status = "default",
  displayLabel = null,
  uiWidget = null,
  minValue = null,
  maxValue = null,
  step = null,
  searchable = null,
  pageSize = null,
  autoResolveOnCardClick = false,
}) {
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:${suffix}`,
      actionUnitId: actionId,
      kind,
      targetPointer,
      required,
      choices,
      defaultValue,
      status,
      applyMode: "transform_semantic",
      semanticKey,
      displayLabel,
      uiWidget,
      minValue,
      maxValue,
      step,
      searchable,
      pageSize,
      advanced: true,
      autoResolveOnCardClick,
      transformOp,
      transformIndex,
    })
  );
}

function ensureTransformArray(spec) {
  if (!Array.isArray(spec.transform)) {
    spec.transform = [];
  }
  return spec.transform;
}

function derivedFieldAlias(fieldName, suffix) {
  const base = toToken(fieldName).replaceAll(/[^a-zA-Z0-9_]+/g, "_") || "value";
  const tail = toToken(suffix) || "derived";
  return `${base}_${tail}`;
}

function transformFieldChoices(columns) {
  return fieldChoices(columns, 256);
}

function appendFilterPendingInputs(spec, actionId, optionId, columns, pendingList, transformIndex, required = true) {
  const filterPointer = `/transform/${transformIndex}/filter`;
  const filterNode = getJsonPointerValue(spec, filterPointer);
  const context = filterPendingContext(spec, columns, "", filterNode);
  const sourceChoices = transformFieldChoices(columns);
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "filter",
    transformIndex,
    suffix: "filter-field",
    kind: "field_mapping",
    semanticKey: "filter_field",
    targetPointer: filterPointer,
    required,
    choices: sourceChoices,
    defaultValue: context.field || (sourceChoices[0] && sourceChoices[0].value) || "",
    displayLabel: "Filter field",
    autoResolveOnCardClick: false,
  });
  if (context.fieldType === "quantitative") {
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "filter",
      transformIndex,
      suffix: "filter-numeric-min",
      kind: "number",
      semanticKey: "filter_numeric_min",
      targetPointer: `${filterPointer}/range/0`,
      required,
      defaultValue: context.numericMin,
      displayLabel: "Minimum",
      uiWidget: "slider",
      minValue: context.sliderMin,
      maxValue: context.sliderMax,
      step: context.sliderStep,
      autoResolveOnCardClick: false,
    });
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "filter",
      transformIndex,
      suffix: "filter-numeric-max",
      kind: "number",
      semanticKey: "filter_numeric_max",
      targetPointer: `${filterPointer}/range/1`,
      required,
      defaultValue: context.numericMax,
      displayLabel: "Maximum",
      uiWidget: "slider",
      minValue: context.sliderMin,
      maxValue: context.sliderMax,
      step: context.sliderStep,
      autoResolveOnCardClick: false,
    });
    return;
  }
  if (context.fieldType === "temporal") {
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "filter",
      transformIndex,
      suffix: "filter-temporal-start",
      kind: "date",
      semanticKey: "filter_temporal_start",
      targetPointer: `${filterPointer}/range/0`,
      required,
      defaultValue: context.temporalStart,
      displayLabel: "Start date",
      uiWidget: "date",
      autoResolveOnCardClick: false,
    });
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "filter",
      transformIndex,
      suffix: "filter-temporal-end",
      kind: "date",
      semanticKey: "filter_temporal_end",
      targetPointer: `${filterPointer}/range/1`,
      required,
      defaultValue: context.temporalEnd,
      displayLabel: "End date",
      uiWidget: "date",
      autoResolveOnCardClick: false,
    });
    return;
  }
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "filter",
    transformIndex,
    suffix: "filter-mode",
    kind: "enum",
    semanticKey: "filter_mode",
    targetPointer: filterPointer,
    required,
    choices: [
      { label: "Include", value: "include" },
      { label: "Exclude", value: "exclude" },
    ],
    defaultValue: context.mode || "exclude",
    displayLabel: "Filter mode",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "filter",
    transformIndex,
    suffix: "filter-nominal-values",
    kind: "multi_enum",
    semanticKey: "filter_nominal_values",
    targetPointer: filterPointer,
    required,
    choices: context.nominalChoices || [],
    defaultValue: context.nominalValues || [],
    displayLabel: "Categories",
    uiWidget: "multi_select",
    searchable: true,
    pageSize: 30,
    autoResolveOnCardClick: false,
  });
}

function applyTransformFilter(spec, actionId, optionId, columns, pendingList) {
  const context = filterPendingContext(spec, columns, "", null);
  if (!context.field) return false;
  const state = context.fieldType === "quantitative"
    ? { numericRange: [context.numericMin, context.numericMax] }
    : context.fieldType === "temporal"
      ? { temporalRange: [context.temporalStart, context.temporalEnd] }
      : { mode: context.mode, nominalValues: context.nominalValues };
  spec.transform = [{ filter: buildFilterPredicate(context.field, context.fieldType, state) }];
  appendFilterPendingInputs(spec, actionId, optionId, columns, pendingList, 0, true);
  return true;
}

function applyTransformAggregate(spec, actionId, optionId, columns, pendingList) {
  const encoding = ensureEncoding(spec);
  const { sourceChannel, sourceField } = inferAggregateSource(spec, columns);
  if (!sourceField) return false;
  const targetChannel = sourceChannel === "x" || sourceChannel === "y" ? sourceChannel : "y";
  const groupChannel = targetChannel === "y" ? "x" : "y";
  const groupDef = encoding[groupChannel] && typeof encoding[groupChannel] === "object" ? encoding[groupChannel] : {};
  const groupField = toToken(groupDef.field);
  const aggregateOp = "mean";
  const asField = derivedFieldAlias(sourceField, aggregateOp);
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const node = {
    aggregate: [{ op: aggregateOp, field: sourceField, as: asField }],
  };
  if (groupField) node.groupby = [groupField];
  transform.push(node);

  const targetDef = encoding[targetChannel] && typeof encoding[targetChannel] === "object" ? { ...encoding[targetChannel] } : {};
  targetDef.field = asField;
  targetDef.type = "quantitative";
  encoding[targetChannel] = targetDef;
  if (groupField) {
    const groupType = transformSourceType(columns, groupField);
    const oppositeDef = encoding[groupChannel] && typeof encoding[groupChannel] === "object" ? { ...encoding[groupChannel] } : {};
    oppositeDef.field = groupField;
    oppositeDef.type = groupType === "unknown" ? "nominal" : groupType;
    encoding[groupChannel] = oppositeDef;
  }

  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "aggregate",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/aggregate/0/field`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: sourceField,
    displayLabel: "Source field",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "aggregate",
    transformIndex,
    suffix: "aggregate-op",
    kind: "enum",
    semanticKey: "aggregate_op",
    targetPointer: `/transform/${transformIndex}/aggregate/0/op`,
    required: false,
    choices: [
      { label: "mean", value: "mean" },
      { label: "sum", value: "sum" },
      { label: "count", value: "count" },
      { label: "median", value: "median" },
    ],
    defaultValue: aggregateOp,
    displayLabel: "Aggregate op",
    autoResolveOnCardClick: true,
  });
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:aggregate-target-channel`,
      actionUnitId: actionId,
      kind: "enum",
      targetPointer: `/encoding/${targetChannel}/field`,
      required: true,
      choices: transformChannelChoices(),
      defaultValue: targetChannel,
      status: "default",
      applyMode: "aggregate_target_channel",
      semanticKey: "target_channel",
      displayLabel: "Target channel",
      advanced: true,
      autoResolveOnCardClick: false,
      transformOp: "aggregate",
      transformIndex,
    })
  );
  return true;
}

function applyTransformSort(spec, actionId, optionId, columns, pendingList) {
  const encoding = ensureEncoding(spec);
  const sortValueChannelFor = (targetChannel) => {
    const target = toToken(targetChannel).toLowerCase();
    const hasField = (channel) => {
      const def = encoding[channel];
      return Boolean(def && typeof def === "object" && toToken(def.field));
    };
    if (target === "x") return hasField("y") ? "y" : "x";
    if (target === "y") return hasField("x") ? "x" : "y";
    if (target === "color") {
      if (hasField("y")) return "y";
      if (hasField("x")) return "x";
      return "color";
    }
    return target || "x";
  };
  const normalizeSortDirection = (raw, channelDef, targetChannel, valueChannel) => {
    const token = toToken(raw).toLowerCase();
    if (token === "ascending" || token === "descending") return token;
    if (token === valueChannel || token === `-${valueChannel}`) return token;
    if (raw && typeof raw === "object") {
      const encodingToken = toToken(raw.encoding).toLowerCase();
      const orderToken = toToken(raw.order).toLowerCase();
      if (encodingToken === valueChannel) {
        return orderToken === "descending" ? `-${valueChannel}` : valueChannel;
      }
    }
    const typeToken = normalizeVegaLiteTypeToken(channelDef && channelDef.type);
    return typeToken === "nominal" || typeToken === "ordinal" ? "descending" : "ascending";
  };
  const channels = ["x", "y", "color"].filter((channel) => {
    const def = encoding[channel];
    return def && typeof def === "object" && toToken(def.field);
  });
  if (channels.length === 0) {
    channels.push(defaultEncodingChannel(spec, columns, ["x", "y"]));
  }
  channels.forEach((channel) => {
    const pointer = `/encoding/${channel}/sort`;
    const channelDef = encoding[channel] && typeof encoding[channel] === "object" ? encoding[channel] : {};
    const valueChannel = sortValueChannelFor(channel);
    const defaultValue = normalizeSortDirection(channelDef.sort, channelDef, channel, valueChannel);
    setJsonPointerValue(spec, pointer, defaultValue);
    pendingList.push(
      makePendingInput({
        optionId,
        inputId: `${optionId}:${actionId}:sort:${channel}`,
        actionUnitId: actionId,
        kind: "enum",
        targetPointer: pointer,
        required: false,
        choices: [
          { label: "alphabet ascending", value: "ascending" },
          { label: "alphabet descending", value: "descending" },
          { label: "value ascending", value: valueChannel },
          { label: "value descending", value: `-${valueChannel}` },
        ],
        defaultValue,
        status: "default",
        applyMode: "json_pointer",
        displayLabel: `${channel.toUpperCase()} sort`,
      })
    );
  });
  return true;
}

function applyTransformTimeUnit(spec, actionId, optionId, columns, pendingList) {
  const encoding = ensureEncoding(spec);
  let channel = "";
  const xDef = encoding.x && typeof encoding.x === "object" ? encoding.x : null;
  const yDef = encoding.y && typeof encoding.y === "object" ? encoding.y : null;
  const xType = toToken(xDef && xDef.type).toLowerCase();
  const yType = toToken(yDef && yDef.type).toLowerCase();
  if (xType === "temporal") channel = "x";
  else if (yType === "temporal") channel = "y";
  else channel = defaultEncodingChannel(spec, columns, ["x", "y"]);
  const channelDef = encoding[channel] && typeof encoding[channel] === "object" ? encoding[channel] : {};
  if (!toToken(channelDef.field)) {
    const temporal = pickField(columns, ["temporal", "date", "datetime", "time", "numeric", "ordinal", "categorical", "string"]);
    if (temporal) {
      applyDefaultFieldMapping(spec, channel, temporal);
    }
  }
  const pointer = `/encoding/${channel}/timeUnit`;
  const defaultValue = "yearmonth";
  setJsonPointerValue(spec, pointer, defaultValue);
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:timeunit`,
      actionUnitId: actionId,
      kind: "enum",
      targetPointer: pointer,
      required: false,
      choices: [
        { label: "year", value: "year" },
        { label: "yearmonth", value: "yearmonth" },
        { label: "month", value: "month" },
        { label: "yearmonthdate", value: "yearmonthdate" },
        { label: "day", value: "day" },
      ],
      defaultValue,
      status: "default",
      applyMode: "json_pointer",
      displayLabel: "Time unit",
    })
  );
  return true;
}

function applyTransformWindow(spec, actionId, optionId, columns, pendingList) {
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const targetChannel = transformTargetDefault(spec, "y");
  const profile = windowDefaultProfile(spec, columns);
  // Prefer y-axis quantitative field as default window source (y → x → color → dataset)
  const sourceField = windowDefaultSourceField(spec, columns);
  const built = windowStepForProfile(profile, {
    sourceField,
    targetChannel,
    datasetColumns: columns,
    spec,
  });
  transform.push(built.step);
  setJsonPointerValue(spec, `/encoding/${targetChannel}/field`, built.alias);
  setJsonPointerValue(spec, `/encoding/${targetChannel}/type`, "quantitative");
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "window",
    transformIndex,
    suffix: "window-profile",
    kind: "enum",
    semanticKey: "window_profile",
    targetPointer: `/transform/${transformIndex}/window/0/op`,
    required: true,
    choices: WINDOW_PROFILE_CHOICES,
    defaultValue: profile,
    displayLabel: "Window analysis",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "window",
    transformIndex,
    suffix: "window-source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/window/0/field`,
    required: WINDOW_PROFILE_NEEDS_SOURCE.has(profile),
    choices: transformFieldChoices(columns),
    defaultValue: sourceField,
    displayLabel: "Source field",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "window",
    transformIndex,
    suffix: "window-target-channel",
    kind: "enum",
    semanticKey: "target_channel",
    targetPointer: `/encoding/${targetChannel}/field`,
    required: true,
    choices: transformChannelChoices(),
    defaultValue: targetChannel,
    displayLabel: "Target channel",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "window",
    transformIndex,
    suffix: "window-span",
    kind: "number",
    semanticKey: "window_span",
    targetPointer: `/transform/${transformIndex}/frame`,
    required: profile === "moving_average",
    defaultValue: windowSpanFromStep(built.step),
    displayLabel: "Window span",
    uiWidget: "slider",
    minValue: 3,
    maxValue: 31,
    step: 2,
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "window",
    transformIndex,
    suffix: "window-offset",
    kind: "number",
    semanticKey: "window_offset",
    targetPointer: `/transform/${transformIndex}/window/0/param`,
    required: profile === "previous_value" || profile === "next_value",
    defaultValue: windowOffsetFromStep(built.step),
    displayLabel: "Window offset",
    uiWidget: "slider",
    minValue: 1,
    maxValue: 30,
    step: 1,
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "window",
    transformIndex,
    suffix: "window-buckets",
    kind: "number",
    semanticKey: "window_buckets",
    targetPointer: `/transform/${transformIndex}/window/0/param`,
    required: profile === "ntile_buckets",
    defaultValue: windowBucketsFromStep(built.step),
    displayLabel: "Bucket count",
    uiWidget: "slider",
    minValue: 2,
    maxValue: 20,
    step: 1,
    autoResolveOnCardClick: false,
  });
  return true;
}

function applyTransformStack(spec, actionId, optionId, columns, pendingList) {
  const channel = defaultEncodingChannel(spec, columns, ["y", "x"]);
  const pointer = `/encoding/${channel}/stack`;
  setJsonPointerValue(spec, pointer, "zero");
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:stack`,
      actionUnitId: actionId,
      kind: "enum",
      targetPointer: pointer,
      required: false,
      choices: [
        { label: "zero", value: "zero" },
        { label: "normalize", value: "normalize" },
        { label: "center", value: "center" },
        { label: "none", value: null },
      ],
      defaultValue: "zero",
      status: "default",
      applyMode: "json_pointer",
      displayLabel: `${channel.toUpperCase()} stack`,
    })
  );
  return true;
}

function applyTransformBin(spec, actionId, optionId, columns, pendingList) {
  const { sourceChannel, sourceField } = inferAggregateSource(spec, columns);
  const field = chooseTransformSourceField({ spec, datasetColumns: columns, op: "bin", existingField: sourceField });
  if (!field) return false;
  const targetChannel = sourceChannel === "x" || sourceChannel === "y" ? sourceChannel : "x";
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  transform.push({
    bin: { maxbins: 10 },
    field,
    as: `${field}_bin`,
  });
  setJsonPointerValue(spec, `/encoding/${targetChannel}/field`, `${field}_bin`);
  setJsonPointerValue(spec, `/encoding/${targetChannel}/type`, "quantitative");
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "bin",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/field`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: field,
    displayLabel: "Source field",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "bin",
    transformIndex,
    suffix: "target-channel",
    kind: "enum",
    semanticKey: "target_channel",
    targetPointer: `/encoding/${targetChannel}/field`,
    required: true,
    choices: transformChannelChoices(),
    defaultValue: targetChannel,
    displayLabel: "Target channel",
    autoResolveOnCardClick: false,
  });
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:maxbins`,
      actionUnitId: actionId,
      kind: "number",
      targetPointer: `/transform/${transformIndex}/bin/maxbins`,
      required: false,
      defaultValue: 10,
      status: "default",
      applyMode: "json_pointer",
      displayLabel: "Bin count",
      uiWidget: "slider",
      minValue: 2,
      maxValue: 200,
      step: 1,
      advanced: true,
    })
  );
  return true;
}

function applyTransformJoinAggregate(spec, actionId, optionId, columns, pendingList) {
  const encoding = ensureEncoding(spec);
  const { sourceChannel, sourceField } = inferAggregateSource(spec, columns);
  if (!sourceField) return false;
  const targetChannel = sourceChannel === "x" || sourceChannel === "y" ? sourceChannel : "y";
  const jaOp = "mean";
  const asField = derivedFieldAlias(sourceField, jaOp);
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const node = {
    joinaggregate: [{ op: jaOp, field: sourceField, as: asField }],
  };
  // Auto-derive groupby from nominal/ordinal color/shape encodings
  const jaAutoGroupby = [];
  for (const ch of ["color", "shape"]) {
    const def = encoding[ch];
    if (!def || typeof def !== "object") continue;
    const field = toToken(def.field);
    const type = normalizeVegaLiteTypeToken(def.type) || inferVegaLiteTypeForField(field, columns);
    if (field && field !== sourceField && (type === "nominal" || type === "ordinal")) jaAutoGroupby.push(field);
  }
  if (jaAutoGroupby.length > 0) node.groupby = jaAutoGroupby;
  transform.push(node);
  setJsonPointerValue(spec, `/encoding/${targetChannel}/field`, asField);
  setJsonPointerValue(spec, `/encoding/${targetChannel}/type`, "quantitative");
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "joinaggregate",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/joinaggregate/0/field`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: sourceField,
    displayLabel: "Source field",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "joinaggregate",
    transformIndex,
    suffix: "target-channel",
    kind: "enum",
    semanticKey: "target_channel",
    targetPointer: `/encoding/${targetChannel}/field`,
    required: true,
    choices: transformChannelChoices(),
    defaultValue: targetChannel,
    displayLabel: "Target channel",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "joinaggregate",
    transformIndex,
    suffix: "aggregate-op",
    kind: "enum",
    semanticKey: "aggregate_op",
    targetPointer: `/transform/${transformIndex}/joinaggregate/0/op`,
    required: false,
    choices: [
      { label: "mean", value: "mean" },
      { label: "sum", value: "sum" },
      { label: "count", value: "count" },
      { label: "median", value: "median" },
    ],
    defaultValue: "mean",
    displayLabel: "Join-aggregate op",
    autoResolveOnCardClick: true,
  });
  // Groupby card: let users choose grouping fields (or global aggregate)
  const jaGroupChoices = densityGroupingChoices(spec, columns, sourceField);
  if (jaGroupChoices.length > 1) {
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "joinaggregate",
      transformIndex,
      suffix: "joinaggregate-groupby",
      kind: "multi_enum",
      semanticKey: "groupby_fields",
      targetPointer: `/transform/${transformIndex}/groupby`,
      required: false,
      choices: jaGroupChoices.slice(1),
      defaultValue: jaAutoGroupby,
      displayLabel: "Group by",
      uiWidget: "multi_select",
      searchable: true,
      autoResolveOnCardClick: false,
    });
  }
  return true;
}

function applyTransformFlatten(spec, actionId, optionId, columns, pendingList) {
  const fallbackField = chooseTransformSourceField({ spec, datasetColumns: columns, op: "flatten", existingField: "" });
  if (!fallbackField) return false;
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const targetChannel = transformTargetDefault(spec, "x");
  transform.push({ flatten: [fallbackField], as: [`${fallbackField}_flat`] });
  setJsonPointerValue(spec, `/encoding/${targetChannel}/field`, `${fallbackField}_flat`);
  setJsonPointerValue(spec, `/encoding/${targetChannel}/type`, transformSourceType(columns, fallbackField));
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "flatten",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/flatten/0`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: fallbackField,
    displayLabel: "Flatten field",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "flatten",
    transformIndex,
    suffix: "target-channel",
    kind: "enum",
    semanticKey: "target_channel",
    targetPointer: `/encoding/${targetChannel}/field`,
    required: true,
    choices: transformChannelChoices(),
    defaultValue: targetChannel,
    displayLabel: "Target channel",
    autoResolveOnCardClick: false,
  });
  return true;
}

function applyTransformRegression(spec, actionId, optionId, columns, pendingList) {
  const sourceSpec = cloneValue(spec);
  const { xField, yField } = (() => {
    const xDef = ensureEncoding(spec).x && typeof ensureEncoding(spec).x === "object" ? ensureEncoding(spec).x : null;
    const yDef = ensureEncoding(spec).y && typeof ensureEncoding(spec).y === "object" ? ensureEncoding(spec).y : null;
    const xToken = toToken(xDef && xDef.field);
    const yToken = toToken(yDef && yDef.field);
    const xType = xDef ? normalizeVegaLiteTypeToken(xDef.type) : "unknown";
    const yType = yDef ? normalizeVegaLiteTypeToken(yDef.type) : "unknown";
    return {
      xField: xToken && (xType === "quantitative" || xType === "temporal")
        ? xToken
        : chooseTransformSourceField({ spec, datasetColumns: columns, op: "regression", existingField: xToken }),
      yField: yToken && yType === "quantitative"
        ? yToken
        : chooseTransformSourceField({ spec, datasetColumns: columns, op: "aggregate", existingField: yToken }),
    };
  })();
  if (!xField || !yField) return false;
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const xAlias = `${xField}_out`;
  const yAlias = `${yField}_fit`;
  transform.push({
    regression: yField,
    on: xField,
    as: [xAlias, yAlias],
  });
  setJsonPointerValue(spec, "/encoding/x/field", xAlias);
  setJsonPointerValue(spec, "/encoding/x/type", transformSourceType(columns, xField) === "temporal" ? "temporal" : "quantitative");
  setJsonPointerValue(spec, "/encoding/y/field", yAlias);
  setJsonPointerValue(spec, "/encoding/y/type", "quantitative");
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "regression",
    transformIndex,
    suffix: "regression-method",
    kind: "enum",
    semanticKey: "regression_method",
    targetPointer: `/transform/${transformIndex}/method`,
    required: false,
    choices: REGRESSION_METHOD_CHOICES,
    defaultValue: "linear",
    displayLabel: "Regression method",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "regression",
    transformIndex,
    suffix: "regression-order",
    kind: "number",
    semanticKey: "regression_order",
    targetPointer: `/transform/${transformIndex}/order`,
    required: false,
    defaultValue: 2,
    displayLabel: "Regression order",
    uiWidget: "slider",
    minValue: 2,
    maxValue: 10,
    step: 1,
    autoResolveOnCardClick: false,
  });
  const groupChoices = regressionGroupingChoices(sourceSpec, columns, xField, yField);
  if (groupChoices.length > 1) {
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "regression",
      transformIndex,
      suffix: "regression-groupby",
      kind: "enum",
      semanticKey: "regression_groupby_field",
      targetPointer: `/transform/${transformIndex}/groupby`,
      required: false,
      choices: groupChoices,
      defaultValue: "",
      displayLabel: "Regression lines",
      autoResolveOnCardClick: false,
    });
  }
  return true;
}

function applyTransformImpute(spec, actionId, optionId, columns, pendingList) {
  const valueField = chooseTransformSourceField({
    spec,
    datasetColumns: columns,
    op: "impute",
    existingField: toToken(pickField(columns, ["quantitative"])?.name),
  });
  const keyField = chooseTransformSourceField({
    spec,
    datasetColumns: columns,
    op: "flatten",
    existingField: toToken(pickField(columns, ["ordinal", "categorical", "temporal", "string"])?.name),
  });
  if (!valueField || !keyField) return false;
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  transform.push({
    impute: valueField,
    key: keyField,
    method: "value",
    value: 0,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "impute",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/impute`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: valueField,
    displayLabel: "Value field",
    autoResolveOnCardClick: false,
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "impute",
    transformIndex,
    suffix: "key-field",
    kind: "field_mapping",
    semanticKey: "key_field",
    targetPointer: `/transform/${transformIndex}/key`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: keyField,
    displayLabel: "Key field",
    autoResolveOnCardClick: false,
  });
  pendingList.push(
    makePendingInput({
      optionId,
      inputId: `${optionId}:${actionId}:impute-value`,
      actionUnitId: actionId,
      kind: "number",
      targetPointer: `/transform/${transformIndex}/value`,
      required: false,
      defaultValue: 0,
      status: "default",
      applyMode: "json_pointer",
      displayLabel: "Impute value",
      advanced: true,
    })
  );
  return true;
}

function densityGroupingChoices(spec, columns, sourceField) {
  const blocked = new Set([toToken(sourceField)].filter(Boolean));
  const out = [{ label: "Overall", value: "" }];
  const seen = new Set();
  for (const channel of ["color", "shape", "size", "row", "column"]) {
    const def = spec.encoding && spec.encoding[channel];
    if (!def || typeof def !== "object") continue;
    const field = toToken(def.field);
    if (!field || blocked.has(field) || seen.has(field)) continue;
    const type = normalizeVegaLiteTypeToken(def.type) || inferVegaLiteTypeForField(field, columns);
    if (type !== "nominal" && type !== "ordinal") continue;
    seen.add(field);
    out.push({ label: `By ${field} (${channel})`, value: field });
  }
  return out;
}

function applyTransformDensity(spec, actionId, optionId, columns, pendingList) {
  // Density prefers the x-axis quantitative field as the KDE source,
  // since density plots typically show distribution along the x-axis.
  const xDef = spec.encoding && spec.encoding.x && typeof spec.encoding.x === "object" ? spec.encoding.x : null;
  const xField = xDef ? toToken(xDef.field) : "";
  const xType = xDef ? normalizeVegaLiteTypeToken(xDef.type) : "unknown";
  const sourceField = (xField && xType === "quantitative")
    ? xField
    : inferAggregateSource(spec, columns).sourceField;
  if (!sourceField) return false;
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const valueAlias = `${sourceField}_value`;
  const densityAlias = `${sourceField}_density`;
  const node = {
    density: sourceField,
    as: [valueAlias, densityAlias],
  };
  // Auto-derive groupby from color/shape nominal/ordinal encodings
  const autoGroupby = [];
  for (const ch of ["color", "shape"]) {
    const def = spec.encoding && spec.encoding[ch];
    if (!def || typeof def !== "object") continue;
    const field = toToken(def.field);
    const type = normalizeVegaLiteTypeToken(def.type) || inferVegaLiteTypeForField(field, columns);
    if (field && (type === "nominal" || type === "ordinal")) autoGroupby.push(field);
  }
  if (autoGroupby.length > 0) node.groupby = autoGroupby;
  transform.push(node);
  // Density always maps x=value, y=density (replaces existing x/y encoding)
  setJsonPointerValue(spec, "/encoding/x/field", valueAlias);
  setJsonPointerValue(spec, "/encoding/x/type", "quantitative");
  setJsonPointerValue(spec, "/encoding/y/field", densityAlias);
  setJsonPointerValue(spec, "/encoding/y/type", "quantitative");
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "density",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/density`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: sourceField,
    displayLabel: "Source field",
    autoResolveOnCardClick: false,
  });
  // Groupby card: show when there are nominal/ordinal encoding candidates
  const groupChoices = densityGroupingChoices(spec, columns, sourceField);
  if (groupChoices.length > 1) {
    const groupDefault = autoGroupby.length > 0 ? autoGroupby : [];
    appendTransformSemanticPending(pendingList, {
      optionId,
      actionId,
      transformOp: "density",
      transformIndex,
      suffix: "density-groupby",
      kind: "multi_enum",
      semanticKey: "groupby_fields",
      targetPointer: `/transform/${transformIndex}/groupby`,
      required: false,
      choices: groupChoices.slice(1), // exclude "Overall" sentinel — multi_enum doesn't need it
      defaultValue: groupDefault,
      displayLabel: "Density lines",
      uiWidget: "multi_select",
      searchable: true,
      autoResolveOnCardClick: false,
    });
  }
  // Cumulative card: pdf vs cdf
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "density",
    transformIndex,
    suffix: "density-cumulative",
    kind: "enum",
    semanticKey: "density_cumulative",
    targetPointer: `/transform/${transformIndex}/cumulative`,
    required: false,
    choices: [
      { label: "Density (PDF)", value: false },
      { label: "Cumulative (CDF)", value: true },
    ],
    defaultValue: false,
    displayLabel: "Density type",
    autoResolveOnCardClick: false,
  });
  // Bandwidth card: always show; 0 means auto (Scott's rule)
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "density",
    transformIndex,
    suffix: "bandwidth",
    kind: "number",
    semanticKey: "density_bandwidth",
    targetPointer: `/transform/${transformIndex}/bandwidth`,
    required: false,
    choices: [],
    defaultValue: 0,
    displayLabel: "Bandwidth (0 = auto)",
    uiWidget: "slider",
    minValue: 0,
    maxValue: 100,
    step: 0.1,
    autoResolveOnCardClick: false,
  });
  return true;
}

function applyTransformExtent(spec, actionId, optionId, columns, pendingList) {
  const field = chooseTransformSourceField({ spec, datasetColumns: columns, op: "extent", existingField: "" });
  if (!field) return false;
  const transform = ensureTransformArray(spec);
  const transformIndex = transform.length;
  const param = `${field}_extent`;
  transform.push({ extent: field, param });
  ["x", "y"].forEach((channel) => {
    const fieldToken = toToken(getJsonPointerValue(spec, `/encoding/${channel}/field`));
    if (fieldToken === field) {
      setJsonPointerValue(spec, `/encoding/${channel}/scale/domain`, { param });
    }
  });
  appendTransformSemanticPending(pendingList, {
    optionId,
    actionId,
    transformOp: "extent",
    transformIndex,
    suffix: "source-field",
    kind: "field_mapping",
    semanticKey: "source_field",
    targetPointer: `/transform/${transformIndex}/extent`,
    required: true,
    choices: transformFieldChoices(columns),
    defaultValue: field,
    displayLabel: "Source field",
    autoResolveOnCardClick: false,
  });
  return true;
}

export function applyTransformAction(spec, actionId, optionId, columns, pendingList) {
  const normalizedActionId = actionId === "transform.apply.timeunit" || actionId === "transform.apply.time_unit"
    ? "transform.apply.timeUnit"
    : actionId;
  if (normalizedActionId === "transform.apply.filter") return applyTransformFilter(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.aggregate") return applyTransformAggregate(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.sort") return applyTransformSort(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.timeUnit") return applyTransformTimeUnit(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.window") return applyTransformWindow(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.stack") return applyTransformStack(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.bin") return applyTransformBin(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.joinaggregate") return applyTransformJoinAggregate(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.flatten") return applyTransformFlatten(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.regression") return applyTransformRegression(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.impute") return applyTransformImpute(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.density") return applyTransformDensity(spec, normalizedActionId, optionId, columns, pendingList);
  if (normalizedActionId === "transform.apply.extent") return applyTransformExtent(spec, normalizedActionId, optionId, columns, pendingList);
  return false;
}

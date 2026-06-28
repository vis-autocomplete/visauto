import { normalizeRuntimeActionId, parseRuntimeAction } from "./recommender_core.js";
import { toToken, deepClone } from "./dataset_profile_core.js";

const cloneValue = deepClone;
import {
  containsRegressionTransform,
  buildRegressionOverlayTracks,
} from "./regression_overlay_core.js";
import {
  hashStable,
  __testPendingChoicesForStyleProp,
  __testStyleDefaultValue,
  applyCoordConfigure,
  applyGuideAddTitle,
  applyGuideAddAnnotation,
  applyGuideConfigureAxis,
  applyGuideConfigureLegend,
  applyGuideConfigureTitle,
  applyMarkConfigure,
  applyStyleConfigure,
  applyStyleBundle,
} from "./materialize_style.js";
import {
  makeBaseOption,
  finalizeOption,
  defaultChartTitle,
  applyEncodePosition,
  applyEncodeProperty,
  applyEncodeFacet,
  applyScaleConfigure,
} from "./materialize_encode.js";
import {
  applyTransformAction,
} from "./materialize_transform.js";

export { __testPendingChoicesForStyleProp, __testStyleDefaultValue };

const LOCAL_FORCE_FAILED_ACTION_IDS = new Set([
  "style.configure.line.stroke",
]);

function actionRowForFamily(family) {
  const token = toToken(family);
  if (token.startsWith("encode.")) return "encoding";
  if (token === "transform" || token === "style.scale") return "refine";
  if (token.startsWith("style.")) return "style";
  return "encoding";
}

function scopeAllowsActionRow(recommendationScope, actionRow) {
  const scope = toToken(recommendationScope).toLowerCase() || "both";
  const row = toToken(actionRow).toLowerCase() || "encoding";
  if (scope === "encoding_only") return row === "encoding";
  if (scope === "transform_scale_only") return row === "refine";
  if (scope === "style_only") return row === "style";
  if (scope === "design_only") return row === "encoding" || row === "refine";
  return true;
}

function optionMembersAllowedForScope(members, aliasMaps, recommendationScope) {
  const tokens = Array.isArray(members) ? members : [];
  if (tokens.length === 0) return false;
  return tokens.every((member) => {
    const parsed = parseRuntimeAction(member, aliasMaps);
    if (!parsed || !parsed.supported) return false;
    return scopeAllowsActionRow(recommendationScope, actionRowForFamily(parsed.family));
  });
}

function normalizeColumns(datasetColumns) {
  const columns = Array.isArray(datasetColumns) ? datasetColumns : [];
  return columns
    .map((col) => {
      if (!col || typeof col !== "object") return null;
      const name = toToken(col.name || col.field);
      if (!name) return null;
      return {
        name,
        inferred_type: toToken(col.inferred_type || col.type).toLowerCase(),
      };
    })
    .filter(Boolean);
}

function applyActionMembers(spec, members, optionId, columns, pendingList) {
  for (let i = 0; i < members.length; i += 1) {
    const actionId = toToken(members[i]);
    const parsed = parseRuntimeAction(actionId);
    if (parsed.supported) {
      if (parsed.family === "encode.position") {
        if (!applyEncodePosition(spec, actionId, optionId, columns, pendingList)) return false;
        continue;
      }
      if (parsed.family === "encode.property") {
        if (!applyEncodeProperty(spec, actionId, optionId, columns, pendingList)) return false;
        continue;
      }
      if (parsed.family === "encode.facet") {
        if (!applyEncodeFacet(spec, actionId, optionId, columns, pendingList)) return false;
        continue;
      }
    }
    if (actionId.startsWith("transform.apply.")) {
      if (!applyTransformAction(spec, actionId, optionId, columns, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("scale.configure.")) {
      if (!applyScaleConfigure(spec, actionId, optionId, columns, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("guide.add.title.")) {
      if (!applyGuideAddTitle(spec, actionId, optionId, pendingList, defaultChartTitle)) return false;
      continue;
    }
    if (actionId.startsWith("guide.add.annotation.")) {
      if (!applyGuideAddAnnotation(spec, actionId, defaultChartTitle)) return false;
      continue;
    }
    if (actionId.startsWith("coord.configure.")) {
      if (!applyCoordConfigure(spec, actionId, optionId, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("style.configure.")) {
      if (!applyStyleConfigure(spec, actionId, optionId, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("guide.configure.axis.")) {
      if (!applyGuideConfigureAxis(spec, actionId, optionId, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("guide.configure.legend.")) {
      if (!applyGuideConfigureLegend(spec, actionId, optionId, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("guide.configure.title.")) {
      if (!applyGuideConfigureTitle(spec, actionId, optionId, pendingList)) return false;
      continue;
    }
    if (actionId.startsWith("mark.configure.")) {
      if (!applyMarkConfigure(spec, actionId, optionId, pendingList)) return false;
      continue;
    }
    return false;
  }
  return true;
}

function normalizeRecommendationItems(recommendation) {
  const merged = Array.isArray(recommendation && recommendation.merged_top5) ? recommendation.merged_top5 : [];
  const pre = Array.isArray(recommendation && recommendation.premerge_top20) ? recommendation.premerge_top20 : [];
  const mergedIds = new Set(merged.map((item) => toToken(item && item.id)).filter(Boolean));
  const fallback = pre.filter((item) => {
    const id = toToken(item && item.id);
    return id && !mergedIds.has(id);
  });
  return merged.concat(fallback);
}

export function materializeOptionsRuntime({
  recommendation = null,
  context = {},
  aliasMaps = {},
} = {}) {
  const rec = recommendation && typeof recommendation === "object" ? recommendation : null;
  if (!rec) return { unsupported: true, reason: "missing_recommendation" };
  const recommendationScope = toToken(context.recommendation_scope || rec.recommendation_scope || "both") || "both";
  const recommendationMode = toToken(context.recommendation_mode || "one_step").toLowerCase() || "one_step";
  const baseSpec = context.current_spec && typeof context.current_spec === "object" ? cloneValue(context.current_spec) : null;
  const activeTrackSpec =
    context.active_track_spec && typeof context.active_track_spec === "object"
      ? cloneValue(context.active_track_spec)
      : null;
  if (!baseSpec) return { unsupported: true, reason: "missing_current_spec" };
  const baseSpecHash = hashStable(baseSpec);
  const targetTrackId = toToken(context.active_track_id) || null;
  const datasetColumns = normalizeColumns(context.dataset_columns);

  const items = normalizeRecommendationItems(rec);
  if (items.length === 0) {
    return {
      option_ids: [],
      options: [],
      recommendation_scope: recommendationScope,
      local_materialized: true,
    };
  }

  const out = [];
  const seenOptionKey = new Set();
  for (let i = 0; i < items.length && out.length < 5; i += 1) {
    const item = items[i] && typeof items[i] === "object" ? items[i] : null;
    if (!item) continue;
    const membersRaw = Array.isArray(item.members) ? item.members : [];
    const members = membersRaw.map((member) => normalizeRuntimeActionId(member, aliasMaps)).filter(Boolean);
    if (members.length === 0) continue;
    if (!optionMembersAllowedForScope(members, aliasMaps, recommendationScope)) continue;
    const optionKey = members.join("+");
    const optionId = toToken(item.id) || members.join("+");
    if (!optionId || seenOptionKey.has(optionKey || optionId)) continue;

    const spec = cloneValue(baseSpec);
    const pendingInputs = [];
    const applied = applyActionMembers(spec, members, optionId, datasetColumns, pendingInputs);
    if (!applied) continue;

    const trajectoryMetaMap =
      rec.trajectory_meta_by_id && typeof rec.trajectory_meta_by_id === "object" ? rec.trajectory_meta_by_id : {};
    const trajectoryMeta = trajectoryMetaMap[optionId] || null;
    const parsedFamily = parseRuntimeAction(members[0], aliasMaps).family;
    const forceFailed = members.some((member) => LOCAL_FORCE_FAILED_ACTION_IDS.has(toToken(member)));

    const option = makeBaseOption({
      optionId,
      members,
      score: Number(item.score) || 0,
      actionRow: actionRowForFamily(parsedFamily),
      finalSpec: spec,
      displaySpec: (() => {
        if (!members.some((member) => toToken(member).toLowerCase() === "transform.apply.regression")) return null;
        if (!containsRegressionTransform(spec)) return null;
        const overlay = buildRegressionOverlayTracks({
          sourceTrackSpec: activeTrackSpec || baseSpec,
          regressionResolvedSpec: spec,
          datasetColumns,
        });
        return overlay && overlay.display_spec && typeof overlay.display_spec === "object"
          ? overlay.display_spec
          : null;
      })(),
      targetTrackId,
      planningMode: recommendationMode === "agent" ? "agent" : "one_step",
      trajectoryMeta,
      isValid: !forceFailed,
      extraProps: members.some((member) => toToken(member).toLowerCase() === "transform.apply.regression")
        ? {
            regression_overlay_source_spec: cloneValue(activeTrackSpec || baseSpec),
          }
        : null,
    });
    option.pending_inputs = pendingInputs;
    finalizeOption(option, { baseSpecHash, forceFailed });

    out.push(option);
    seenOptionKey.add(optionKey || optionId);
  }

  if (out.length === 0) {
    return { unsupported: true, reason: "no_materializable_options" };
  }
  const orderIdx = out.findIndex((option) => String(option && option.option_id ? option.option_id : "") === "encode.map.property.order");
  const sizeIdx = out.findIndex((option) => String(option && option.option_id ? option.option_id : "") === "encode.map.property.size");
  if (orderIdx >= 0 && sizeIdx >= 0 && orderIdx > sizeIdx) {
    const [orderOption] = out.splice(orderIdx, 1);
    out.splice(sizeIdx, 0, orderOption);
  }
  const orderScoreIdx = out.findIndex((option) => String(option && option.option_id ? option.option_id : "") === "encode.map.property.order");
  const sizeScoreIdx = out.findIndex((option) => String(option && option.option_id ? option.option_id : "") === "encode.map.property.size");
  if (orderScoreIdx >= 0 && sizeScoreIdx >= 0) {
    const orderOption = out[orderScoreIdx];
    const sizeOption = out[sizeScoreIdx];
    if (
      orderOption &&
      sizeOption &&
      Number.isFinite(Number(orderOption.score)) &&
      Number.isFinite(Number(sizeOption.score)) &&
      Number(orderOption.score) <= Number(sizeOption.score)
    ) {
      orderOption.score = Number(sizeOption.score) + 1e-6;
    }
  }
  return {
    option_ids: out.map((option) => option.option_id),
    options: out,
    recommendation_scope: recommendationScope,
    local_materialized: true,
  };
}

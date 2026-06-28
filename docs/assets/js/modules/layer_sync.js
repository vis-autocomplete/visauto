import { ANNOTATION_MEMBER_PREFIX, ENCODE_MEMBER_PREFIXES } from "./action_rows.js";
import { valuesEqual } from "./common.js";

const LAYER_SYNC_POSITIONAL_CHANNELS = new Set([
  "x",
  "x2",
  "y",
  "y2",
  "theta",
  "theta2",
  "radius",
  "radius2",
  "longitude",
  "longitude2",
  "latitude",
  "latitude2",
]);

const NON_POSITIONAL_CHANNEL_MARK_COMPATIBILITY = new Map();
const LINE_SHAPE_PROXY_MARK_TYPES = new Set(["line", "trail"]);

export function createLayerSyncHelpers({
  state,
  cloneSpec,
  optionScopeFor,
  findOptionById,
  composeFromPanelsForPreview,
  markTypeTokenFromSpec,
  isRuleMarkSpec,
}) {
  function normalizeLayerSyncMode(mode) {
    return String(mode || "").trim().toLowerCase() === "sync" ? "sync" : "not_sync";
  }

  function optionIdValue(optionLike) {
    if (!optionLike || typeof optionLike !== "object") return "";
    return String(optionLike.option_id || "").trim();
  }

  function optionTargetTrackId(optionLike) {
    const token = String(
      (optionLike && optionLike.target_track_id) || state.activeTrackId || (state.state && state.state.active_track_id) || ""
    ).trim();
    return token;
  }

  function optionDisplaySpec(optionLike) {
    if (optionLike && optionLike.display_spec && typeof optionLike.display_spec === "object") {
      return optionLike.display_spec;
    }
    if (optionLike && optionLike.final_spec && typeof optionLike.final_spec === "object") {
      return optionLike.final_spec;
    }
    return null;
  }

  function optionHasEncodeMembers(optionLike) {
    const members = Array.isArray(optionLike && optionLike.members) ? optionLike.members : [];
    if (members.length === 0) return false;
    return members.some((member) => ENCODE_MEMBER_PREFIXES.some((prefix) => String(member || "").startsWith(prefix)));
  }

  function optionHasTransformMembers(optionLike) {
    const members = Array.isArray(optionLike && optionLike.members) ? optionLike.members : [];
    if (members.length === 0) return false;
    return members.some((member) => String(member || "").trim().startsWith("transform.apply."));
  }

  function optionHasSpecificTransformMember(optionLike, op) {
    const opToken = String(op || "").trim();
    if (!opToken) return false;
    const members = Array.isArray(optionLike && optionLike.members) ? optionLike.members : [];
    return members.some((member) => String(member || "").trim() === `transform.apply.${opToken}`);
  }

  function optionDefaultsToNotSync(optionLike) {
    const finalSpec = optionLike && typeof optionLike === "object" ? optionLike.final_spec : null;
    if (isRuleMarkSpec(finalSpec)) return true;
    const previewSpec = optionDisplaySpec(optionLike);
    if (isRuleMarkSpec(previewSpec)) return true;
    const members = Array.isArray(optionLike && optionLike.members) ? optionLike.members : [];
    if (members.length === 0) return false;
    return members.some((member) => {
      const token = String(member || "").trim().toLowerCase();
      if (!token) return false;
      if (token === ANNOTATION_MEMBER_PREFIX || token.startsWith(`${ANNOTATION_MEMBER_PREFIX}.`)) return true;
      if (token === "mark.add.rule" || token.startsWith("mark.add.rule.")) return true;
      return false;
    });
  }

  function defaultLayerSyncModeForOption(optionLike) {
    if (optionDefaultsToNotSync(optionLike)) return "not_sync";
    const optionId = optionIdValue(optionLike);
    const knownMeta =
      optionId && state.optionLayerSyncMeta.has(optionId)
        ? state.optionLayerSyncMeta.get(optionId)
        : computeOptionLayerSyncMeta(optionLike);
    const hasEligibleSiblings = Boolean(knownMeta && knownMeta.eligible);
    if (optionHasTransformMembers(optionLike)) {
      if (knownMeta && knownMeta.syncKind === "transform" && knownMeta.allCompatible) {
        return "sync";
      }
      return "not_sync";
    }
    if (optionHasEncodeMembers(optionLike)) return "sync";
    return hasEligibleSiblings ? "sync" : "not_sync";
  }

  function getOptionLayerSyncMode(optionLike) {
    const optionId = typeof optionLike === "string" ? optionLike : optionIdValue(optionLike);
    if (!optionId) return defaultLayerSyncModeForOption(optionLike);
    if (!state.optionLayerSyncMode.has(optionId)) return defaultLayerSyncModeForOption(optionLike);
    return normalizeLayerSyncMode(state.optionLayerSyncMode.get(optionId));
  }

  function setOptionLayerSyncMode(optionLike, mode) {
    const optionId = typeof optionLike === "string" ? optionLike : optionIdValue(optionLike);
    if (!optionId) return;
    state.optionLayerSyncMode.set(optionId, normalizeLayerSyncMode(mode));
  }

  function clearOptionLayerSyncState() {
    state.optionLayerSyncMode = new Map();
    state.optionLayerSyncMeta = new Map();
  }

  function latestOptionSnapshot(optionLike, preferredScope = null) {
    const optionId = optionIdValue(optionLike);
    if (!optionId) return optionLike || null;
    const hintedScope = optionScopeFor(optionLike, preferredScope);
    return findOptionById(optionId, hintedScope) || optionLike || null;
  }

  function specEncoding(spec) {
    if (!spec || typeof spec !== "object") return {};
    const encoding = spec.encoding;
    return encoding && typeof encoding === "object" ? encoding : {};
  }

  function layerPanelContextForOption(optionLike) {
    const session = state.state;
    if (!session || typeof session !== "object") return null;
    const markTracks = session.mark_tracks;
    const markPanels = session.mark_panels;
    if (!markTracks || typeof markTracks !== "object") return null;
    if (!Array.isArray(markPanels) || markPanels.length === 0) return null;
    const targetTrackId = optionTargetTrackId(optionLike);
    if (!targetTrackId) return null;
    const targetTrack = markTracks[targetTrackId];
    if (!targetTrack || typeof targetTrack !== "object") return null;
    const panelId = String(targetTrack.panel_id || "").trim();
    if (!panelId) return null;
    const panel = markPanels.find((item) => String(item && item.panel_id ? item.panel_id : "").trim() === panelId);
    if (!panel || !Array.isArray(panel.track_ids) || panel.track_ids.length < 2) return null;
    const panelTrackIds = panel.track_ids.map((trackId) => String(trackId || "").trim()).filter((token) => token);
    if (panelTrackIds.length < 2) return null;
    const beforeActiveSpec =
      targetTrack.spec && typeof targetTrack.spec === "object" ? cloneSpec(targetTrack.spec) : null;
    if (!beforeActiveSpec) return null;
    const schema =
      (session.current_spec && typeof session.current_spec.$schema === "string" && session.current_spec.$schema.trim()) ||
      "https://vega.github.io/schema/vega-lite/v6.json";
    const direction = String(session.juxtapose_direction || "hconcat").trim().toLowerCase();
    return {
      targetTrackId,
      markTracks,
      markPanels,
      panelTrackIds,
      beforeActiveSpec,
      rootTrackId: String(session.root_track_id || "").trim() || null,
      direction: direction === "vconcat" ? "vconcat" : "hconcat",
      schema,
    };
  }

  function changedEncodeChannelsInSpecs(beforeSpec, afterSpec) {
    const beforeEnc = specEncoding(beforeSpec);
    const afterEnc = specEncoding(afterSpec);
    return Array.from(new Set([...Object.keys(beforeEnc), ...Object.keys(afterEnc)]))
      .sort()
      .filter((channel) => !valuesEqual(beforeEnc[channel], afterEnc[channel]));
  }

  function positionalSignatureFromEncoding(encoding) {
    const out = {};
    LAYER_SYNC_POSITIONAL_CHANNELS.forEach((channel) => {
      if (Object.prototype.hasOwnProperty.call(encoding, channel)) {
        out[channel] = cloneSpec(encoding[channel]);
      }
    });
    return out;
  }

  function channelFieldTokenFromDef(channelDef) {
    if (!channelDef || typeof channelDef !== "object") return "";
    return String(channelDef.field || "").trim();
  }

  function channelSupportedForMark(channel, markType) {
    const channelToken = String(channel || "").trim().toLowerCase();
    if (!channelToken) return false;
    const supportedMarks = NON_POSITIONAL_CHANNEL_MARK_COMPATIBILITY.get(channelToken);
    if (!(supportedMarks instanceof Set)) return true;
    const markToken = String(markType || "").trim().toLowerCase();
    return Boolean(markToken) && supportedMarks.has(markToken);
  }

  function applyShapeProxyPatchForStrokeMark(
    encoding,
    siblingBeforeEncoding,
    beforeActiveEncoding,
    afterActiveEncoding
  ) {
    let changed = false;
    const beforeHasShape = Object.prototype.hasOwnProperty.call(beforeActiveEncoding, "shape");
    const beforeShape = beforeHasShape ? beforeActiveEncoding.shape : undefined;
    const afterHasShape = Object.prototype.hasOwnProperty.call(afterActiveEncoding, "shape");

    if (Object.prototype.hasOwnProperty.call(encoding, "shape")) {
      delete encoding.shape;
      changed = true;
    }

    if (afterHasShape) {
      const afterShape = cloneSpec(afterActiveEncoding.shape);
      if (!valuesEqual(encoding.detail, afterShape)) {
        encoding.detail = cloneSpec(afterShape);
        changed = true;
      }
      const siblingHadColor = Object.prototype.hasOwnProperty.call(siblingBeforeEncoding, "color");
      const siblingHadStrokeDash = Object.prototype.hasOwnProperty.call(siblingBeforeEncoding, "strokeDash");
      const siblingStrokeDashWasShape =
        beforeHasShape && siblingHadStrokeDash && valuesEqual(siblingBeforeEncoding.strokeDash, beforeShape);
      if (!siblingHadColor && (!siblingHadStrokeDash || siblingStrokeDashWasShape)) {
        if (!valuesEqual(encoding.strokeDash, afterShape)) {
          encoding.strokeDash = cloneSpec(afterShape);
          changed = true;
        }
      }
      return changed;
    }

    if (!beforeHasShape) return changed;
    if (Object.prototype.hasOwnProperty.call(encoding, "detail") && valuesEqual(encoding.detail, beforeShape)) {
      delete encoding.detail;
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(encoding, "strokeDash") && valuesEqual(encoding.strokeDash, beforeShape)) {
      delete encoding.strokeDash;
      changed = true;
    }
    return changed;
  }

  function applySyncedChannelPatch(
    encoding,
    siblingMarkType,
    siblingBeforeEncoding,
    channel,
    beforeActiveEncoding,
    afterActiveEncoding
  ) {
    const channelToken = String(channel || "").trim();
    const markToken = String(siblingMarkType || "").trim().toLowerCase();
    if (channelToken === "shape" && LINE_SHAPE_PROXY_MARK_TYPES.has(markToken)) {
      return applyShapeProxyPatchForStrokeMark(
        encoding,
        siblingBeforeEncoding,
        beforeActiveEncoding,
        afterActiveEncoding
      );
    }
    if (Object.prototype.hasOwnProperty.call(afterActiveEncoding, channelToken)) {
      const nextValue = afterActiveEncoding[channelToken];
      if (valuesEqual(encoding[channelToken], nextValue)) return false;
      encoding[channelToken] = cloneSpec(nextValue);
      return true;
    }
    if (Object.prototype.hasOwnProperty.call(encoding, channelToken)) {
      delete encoding[channelToken];
      return true;
    }
    return false;
  }

  function nonPositionalContextCompatible(
    channel,
    beforeActiveEncoding,
    siblingEncoding,
    activePositionalSignature,
    siblingPositionalSignature,
    activeMarkIsRule = false,
    siblingMarkIsRule = false,
    allowRelaxedAxisFieldMatch = false
  ) {
    if ((activeMarkIsRule || siblingMarkIsRule) && String(channel || "") === "color") return true;
    if (valuesEqual(siblingPositionalSignature, activePositionalSignature)) return true;
    if (!allowRelaxedAxisFieldMatch) return false;
    for (const axis of ["x", "y"]) {
      const activeField = channelFieldTokenFromDef(beforeActiveEncoding[axis]);
      const siblingField = channelFieldTokenFromDef(siblingEncoding[axis]);
      if (activeField && siblingField && activeField === siblingField) {
        return true;
      }
    }
    return false;
  }

  function orderedLayerSiblingTrackIds(panelTrackIds, activeTrackId, rootTrackId) {
    const siblings = (Array.isArray(panelTrackIds) ? panelTrackIds : []).filter(
      (trackId) => String(trackId) !== String(activeTrackId)
    );
    const root = String(rootTrackId || "").trim();
    const ordered = [];
    if (root && siblings.includes(root)) ordered.push(root);
    siblings.forEach((trackId) => {
      if (trackId === root) return;
      ordered.push(trackId);
    });
    return ordered;
  }

  function composeDisplaySpecForTrackOverride(trackId, trackSpec) {
    const session = state.state;
    if (!session || typeof session !== "object") return trackSpec || null;
    const markTracks = session.mark_tracks;
    const markPanels = session.mark_panels;
    if (!markTracks || typeof markTracks !== "object") return trackSpec || null;
    if (!Array.isArray(markPanels) || markPanels.length === 0) return trackSpec || null;
    const overrideTrackId = String(trackId || "").trim();
    if (!overrideTrackId || !trackSpec || typeof trackSpec !== "object") return trackSpec || null;

    const nextTracks = cloneSpec(markTracks);
    if (!nextTracks[overrideTrackId] || typeof nextTracks[overrideTrackId] !== "object") return trackSpec;
    nextTracks[overrideTrackId].spec = cloneSpec(trackSpec);
    const schema =
      (session.current_spec && typeof session.current_spec.$schema === "string" && session.current_spec.$schema.trim()) ||
      "https://vega.github.io/schema/vega-lite/v6.json";
    const direction = String(session.juxtapose_direction || "hconcat").trim().toLowerCase();
    return (
      composeFromPanelsForPreview(nextTracks, markPanels, direction === "vconcat" ? "vconcat" : "hconcat", schema) ||
      trackSpec
    );
  }

  function transformPipelineFromSpec(spec) {
    if (!spec || typeof spec !== "object" || !Array.isArray(spec.transform)) return [];
    return spec.transform.filter((step) => step && typeof step === "object").map((step) => cloneSpec(step));
  }

  function isFilterTransformStep(step) {
    return !!(step && typeof step === "object" && Object.prototype.hasOwnProperty.call(step, "filter"));
  }

  function mergeFilterPipelineForSibling(siblingPipeline, afterActivePipeline) {
    const sibling = Array.isArray(siblingPipeline) ? siblingPipeline : [];
    const after = Array.isArray(afterActivePipeline) ? afterActivePipeline : [];
    const afterFilters = after.filter((step) => isFilterTransformStep(step)).map((step) => cloneSpec(step));
    const siblingNonFilters = sibling.filter((step) => !isFilterTransformStep(step)).map((step) => cloneSpec(step));
    return [...afterFilters, ...siblingNonFilters];
  }

  function computeEncodeLayerSyncPreviewPayload(optionLike, afterActiveSpec) {
    const context = layerPanelContextForOption(optionLike);
    if (!context) return null;
    const targetAfterSpec =
      afterActiveSpec && typeof afterActiveSpec === "object"
        ? cloneSpec(afterActiveSpec)
        : optionLike && optionLike.final_spec && typeof optionLike.final_spec === "object"
          ? cloneSpec(optionLike.final_spec)
          : null;
    if (!targetAfterSpec) return null;

    const changedChannels = changedEncodeChannelsInSpecs(context.beforeActiveSpec, targetAfterSpec);
    if (changedChannels.length === 0) {
      return {
        eligible: false,
        changedChannels: [],
        hasAnyEligible: false,
        syncedTrackIds: [],
        skippedTrackIds: [],
        syncedChannels: [],
        eligibleTrackIds: [],
        skippedReasonsByTrack: {},
        syncKind: "encode",
        allCompatible: false,
        displaySpec: composeDisplaySpecForTrackOverride(context.targetTrackId, targetAfterSpec),
      };
    }

    const beforeActiveEncoding = specEncoding(context.beforeActiveSpec);
    const afterActiveEncoding = specEncoding(targetAfterSpec);
    const activePositionalSignature = positionalSignatureFromEncoding(beforeActiveEncoding);
    const activeMarkIsRule = markTypeTokenFromSpec(context.beforeActiveSpec) === "rule";
    const allowRelaxedAxisFieldMatch = markTypeTokenFromSpec(context.beforeActiveSpec) === "rule";
    const orderedSiblings = orderedLayerSiblingTrackIds(
      context.panelTrackIds,
      context.targetTrackId,
      context.rootTrackId
    );

    const nextTracks = cloneSpec(context.markTracks);
    if (!nextTracks[context.targetTrackId] || typeof nextTracks[context.targetTrackId] !== "object") return null;
    nextTracks[context.targetTrackId].spec = cloneSpec(targetAfterSpec);

    const syncedTrackIds = [];
    const skippedTrackIds = [];
    const skippedReasonsByTrack = {};
    const eligibleTrackIds = [];
    const syncedChannels = new Set();
    let hasAnyEligible = false;

    orderedSiblings.forEach((siblingTrackId) => {
      const siblingTrack = nextTracks[siblingTrackId];
      if (!siblingTrack || typeof siblingTrack !== "object" || !siblingTrack.spec || typeof siblingTrack.spec !== "object") {
        skippedTrackIds.push(siblingTrackId);
        skippedReasonsByTrack[siblingTrackId] = ["missing_sibling_spec"];
        return;
      }
      const siblingEncoding = specEncoding(siblingTrack.spec);
      const siblingPositionalSignature = positionalSignatureFromEncoding(siblingEncoding);
      const siblingMarkType = markTypeTokenFromSpec(siblingTrack.spec);
      const siblingMarkIsRule = siblingMarkType === "rule";
      const eligibleChannels = [];
      changedChannels.forEach((channel) => {
        if (!channelSupportedForMark(channel, siblingMarkType)) return;
        if (LAYER_SYNC_POSITIONAL_CHANNELS.has(channel)) {
          if (valuesEqual(siblingEncoding[channel], beforeActiveEncoding[channel])) {
            eligibleChannels.push(channel);
          }
        } else if (
          nonPositionalContextCompatible(
            channel,
            beforeActiveEncoding,
            siblingEncoding,
            activePositionalSignature,
            siblingPositionalSignature,
            activeMarkIsRule,
            siblingMarkIsRule,
            allowRelaxedAxisFieldMatch
          )
        ) {
          eligibleChannels.push(channel);
        }
      });

      if (eligibleChannels.length === 0) {
        skippedTrackIds.push(siblingTrackId);
        skippedReasonsByTrack[siblingTrackId] = ["channel_ineligible"];
        return;
      }

      hasAnyEligible = true;
      eligibleTrackIds.push(siblingTrackId);
      const siblingSpec = cloneSpec(siblingTrack.spec);
      if (!siblingSpec.encoding || typeof siblingSpec.encoding !== "object") siblingSpec.encoding = {};
      const siblingBeforeEncoding = siblingEncoding;
      let appliedCount = 0;
      changedChannels.forEach((channel) => {
        if (!eligibleChannels.includes(channel)) return;
        const changed = applySyncedChannelPatch(
          siblingSpec.encoding,
          siblingMarkType,
          siblingBeforeEncoding,
          channel,
          beforeActiveEncoding,
          afterActiveEncoding
        );
        if (!changed) return;
        syncedChannels.add(channel);
        appliedCount += 1;
      });

      if (appliedCount > 0) {
        nextTracks[siblingTrackId].spec = siblingSpec;
        syncedTrackIds.push(siblingTrackId);
      }
      if (eligibleChannels.length < changedChannels.length) {
        skippedTrackIds.push(siblingTrackId);
        skippedReasonsByTrack[siblingTrackId] = ["partial_channel_sync"];
      }
    });

    const displaySpec =
      composeFromPanelsForPreview(nextTracks, context.markPanels, context.direction, context.schema) ||
      composeDisplaySpecForTrackOverride(context.targetTrackId, targetAfterSpec);

    return {
      eligible: hasAnyEligible,
      changedChannels,
      hasAnyEligible,
      syncedTrackIds,
      skippedTrackIds: Array.from(new Set(skippedTrackIds)),
      syncedChannels: Array.from(syncedChannels).sort(),
      eligibleTrackIds: Array.from(new Set(eligibleTrackIds)),
      skippedReasonsByTrack,
      syncKind: "encode",
      allCompatible:
        orderedSiblings.length > 0 && skippedTrackIds.length === 0 && eligibleTrackIds.length === orderedSiblings.length,
      displaySpec,
    };
  }

  function computeTransformLayerSyncPreviewPayload(optionLike, afterActiveSpec) {
    const context = layerPanelContextForOption(optionLike);
    if (!context) return null;
    const relaxFilterSync = optionHasSpecificTransformMember(optionLike, "filter");
    const targetAfterSpec =
      afterActiveSpec && typeof afterActiveSpec === "object"
        ? cloneSpec(afterActiveSpec)
        : optionLike && optionLike.final_spec && typeof optionLike.final_spec === "object"
          ? cloneSpec(optionLike.final_spec)
          : null;
    if (!targetAfterSpec) return null;

    const changedChannels = changedEncodeChannelsInSpecs(context.beforeActiveSpec, targetAfterSpec);
    const beforePipeline = transformPipelineFromSpec(context.beforeActiveSpec);
    const afterPipeline = transformPipelineFromSpec(targetAfterSpec);
    const transformChanged = !valuesEqual(beforePipeline, afterPipeline);
    if (!transformChanged && changedChannels.length === 0) {
      return {
        eligible: false,
        changedChannels: [],
        hasAnyEligible: false,
        syncedTrackIds: [],
        skippedTrackIds: [],
        syncedChannels: [],
        eligibleTrackIds: [],
        skippedReasonsByTrack: {},
        syncKind: "transform",
        transformChanged: false,
        allCompatible: false,
        displaySpec: composeDisplaySpecForTrackOverride(context.targetTrackId, targetAfterSpec),
      };
    }

    const beforeActiveEncoding = specEncoding(context.beforeActiveSpec);
    const afterActiveEncoding = specEncoding(targetAfterSpec);
    const activePositionalSignature = positionalSignatureFromEncoding(beforeActiveEncoding);
    const orderedSiblings = orderedLayerSiblingTrackIds(
      context.panelTrackIds,
      context.targetTrackId,
      context.rootTrackId
    );

    const nextTracks = cloneSpec(context.markTracks);
    if (!nextTracks[context.targetTrackId] || typeof nextTracks[context.targetTrackId] !== "object") return null;
    nextTracks[context.targetTrackId].spec = cloneSpec(targetAfterSpec);

    const syncedTrackIds = [];
    const skippedTrackIds = [];
    const syncedChannels = new Set();
    const skippedReasonsByTrack = {};
    const eligibleTrackIds = [];
    let hasAnyEligible = false;

    orderedSiblings.forEach((siblingTrackId) => {
      const siblingTrack = nextTracks[siblingTrackId];
      if (!siblingTrack || typeof siblingTrack !== "object" || !siblingTrack.spec || typeof siblingTrack.spec !== "object") {
        skippedTrackIds.push(siblingTrackId);
        skippedReasonsByTrack[siblingTrackId] = ["missing_sibling_spec"];
        return;
      }
      const reasons = [];
      const siblingSpecBefore = siblingTrack.spec;
      const siblingPipeline = transformPipelineFromSpec(siblingSpecBefore);
      const siblingMarkType = markTypeTokenFromSpec(siblingSpecBefore);
      if (!relaxFilterSync && !valuesEqual(siblingPipeline, beforePipeline)) reasons.push("transform_baseline_mismatch");
      const siblingEncoding = specEncoding(siblingSpecBefore);
      const siblingPositionalSignature = positionalSignatureFromEncoding(siblingEncoding);
      if (!relaxFilterSync && !valuesEqual(siblingPositionalSignature, activePositionalSignature)) {
        reasons.push("positional_signature_mismatch");
      }
      const matchedChannels = [];
      if (reasons.length === 0) {
        changedChannels.forEach((channel) => {
          if (!channelSupportedForMark(channel, siblingMarkType)) return;
          if (valuesEqual(siblingEncoding[channel], beforeActiveEncoding[channel])) {
            matchedChannels.push(channel);
          }
        });
        if (!relaxFilterSync && changedChannels.length > 0 && matchedChannels.length === 0) {
          reasons.push("encoding_baseline_mismatch");
        }
      }
      if (reasons.length > 0) {
        skippedTrackIds.push(siblingTrackId);
        skippedReasonsByTrack[siblingTrackId] = reasons;
        return;
      }

      hasAnyEligible = true;
      eligibleTrackIds.push(siblingTrackId);
      const siblingSpec = cloneSpec(siblingSpecBefore);
      let appliedCount = 0;
      if (transformChanged) {
        if (relaxFilterSync) {
          const mergedPipeline = mergeFilterPipelineForSibling(siblingPipeline, afterPipeline);
          if (mergedPipeline.length > 0) siblingSpec.transform = mergedPipeline;
          else delete siblingSpec.transform;
          if (!valuesEqual(mergedPipeline, siblingPipeline)) appliedCount += 1;
        } else {
          if (afterPipeline.length > 0) siblingSpec.transform = cloneSpec(afterPipeline);
          else delete siblingSpec.transform;
          appliedCount += 1;
        }
      }
      if (matchedChannels.length > 0) {
        if (!siblingSpec.encoding || typeof siblingSpec.encoding !== "object") siblingSpec.encoding = {};
        let appliedChannelCount = 0;
        matchedChannels.forEach((channel) => {
          const changed = applySyncedChannelPatch(
            siblingSpec.encoding,
            siblingMarkType,
            siblingEncoding,
            channel,
            beforeActiveEncoding,
            afterActiveEncoding
          );
          if (!changed) return;
          syncedChannels.add(channel);
          appliedChannelCount += 1;
        });
        appliedCount += appliedChannelCount;
      }
      if (appliedCount > 0) {
        nextTracks[siblingTrackId].spec = siblingSpec;
        syncedTrackIds.push(siblingTrackId);
      }
      if (changedChannels.length > 0 && matchedChannels.length < changedChannels.length) {
        skippedTrackIds.push(siblingTrackId);
        const reasonsNow = Array.isArray(skippedReasonsByTrack[siblingTrackId]) ? skippedReasonsByTrack[siblingTrackId] : [];
        if (!reasonsNow.includes("partial_channel_sync")) reasonsNow.push("partial_channel_sync");
        skippedReasonsByTrack[siblingTrackId] = reasonsNow;
      }
    });

    const displaySpec =
      composeFromPanelsForPreview(nextTracks, context.markPanels, context.direction, context.schema) ||
      composeDisplaySpecForTrackOverride(context.targetTrackId, targetAfterSpec);

    return {
      eligible: hasAnyEligible,
      changedChannels,
      hasAnyEligible,
      syncedTrackIds,
      skippedTrackIds: Array.from(new Set(skippedTrackIds)),
      syncedChannels: Array.from(syncedChannels).sort(),
      eligibleTrackIds: Array.from(new Set(eligibleTrackIds)),
      skippedReasonsByTrack,
      syncKind: "transform",
      transformChanged,
      allCompatible:
        orderedSiblings.length > 0 && skippedTrackIds.length === 0 && eligibleTrackIds.length === orderedSiblings.length,
      displaySpec,
    };
  }

  function computeLayerSyncPreviewPayload(optionLike, afterActiveSpec) {
    if (optionHasTransformMembers(optionLike)) {
      return computeTransformLayerSyncPreviewPayload(optionLike, afterActiveSpec);
    }
    if (optionHasEncodeMembers(optionLike)) {
      return computeEncodeLayerSyncPreviewPayload(optionLike, afterActiveSpec);
    }
    return null;
  }

  function buildDisplayPreviewWithLayerSync(optionLike, activeTrackSpecOverride = null, modeOverride = null) {
    const trackId = optionTargetTrackId(optionLike);
    const baseTrackSpec =
      activeTrackSpecOverride && typeof activeTrackSpecOverride === "object"
        ? activeTrackSpecOverride
        : optionLike && optionLike.final_spec && typeof optionLike.final_spec === "object"
          ? optionLike.final_spec
          : null;
    const fallbackDisplay = optionDisplaySpec(optionLike);
    if (!baseTrackSpec || !trackId) return fallbackDisplay;

    const modeToken = normalizeLayerSyncMode(modeOverride === null ? getOptionLayerSyncMode(optionLike) : modeOverride);
    if (modeToken !== "sync") {
      return composeDisplaySpecForTrackOverride(trackId, baseTrackSpec) || fallbackDisplay || baseTrackSpec;
    }
    const payload = computeLayerSyncPreviewPayload(optionLike, baseTrackSpec);
    if (!payload || !payload.displaySpec) {
      return composeDisplaySpecForTrackOverride(trackId, baseTrackSpec) || fallbackDisplay || baseTrackSpec;
    }
    return payload.displaySpec;
  }

  function computeOptionLayerSyncMeta(optionLike) {
    if (!optionLike || typeof optionLike !== "object") return { eligible: false };
    if (!optionHasEncodeMembers(optionLike) && !optionHasTransformMembers(optionLike)) return { eligible: false };
    if (!optionLike.final_spec || typeof optionLike.final_spec !== "object") return { eligible: false };
    const payload = computeLayerSyncPreviewPayload(optionLike, optionLike.final_spec);
    if (!payload) return { eligible: false };
    return {
      eligible: Boolean(payload.hasAnyEligible),
      changedChannels: payload.changedChannels || [],
      syncedTrackIds: payload.syncedTrackIds || [],
      skippedTrackIds: payload.skippedTrackIds || [],
      syncedChannels: payload.syncedChannels || [],
      eligibleTrackIds: payload.eligibleTrackIds || [],
      skippedReasonsByTrack: payload.skippedReasonsByTrack || {},
      syncKind: payload.syncKind || (optionHasTransformMembers(optionLike) ? "transform" : "encode"),
      allCompatible: Boolean(payload.allCompatible),
    };
  }

  function shouldRenderLayerSyncControls(optionLike, layerSyncMeta = null) {
    if (!optionLike || typeof optionLike !== "object") return false;
    if (!optionHasEncodeMembers(optionLike) && !optionHasTransformMembers(optionLike)) return false;
    const context = layerPanelContextForOption(optionLike);
    if (!context) return false;
    if (layerSyncMeta && layerSyncMeta.eligible) return true;
    return true;
  }

  return {
    normalizeLayerSyncMode,
    optionIdValue,
    optionTargetTrackId,
    optionHasEncodeMembers,
    optionHasTransformMembers,
    optionHasSpecificTransformMember,
    defaultLayerSyncModeForOption,
    getOptionLayerSyncMode,
    setOptionLayerSyncMode,
    clearOptionLayerSyncState,
    latestOptionSnapshot,
    optionDisplaySpec,
    composeDisplaySpecForTrackOverride,
    computeLayerSyncPreviewPayload,
    buildDisplayPreviewWithLayerSync,
    computeOptionLayerSyncMeta,
    shouldRenderLayerSyncControls,
  };
}

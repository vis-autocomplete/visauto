import { scoreDescThenIdAsc, titleCaseWord, titleCaseToken, valuesEqual } from "./modules/common.js";
import { decodePointerToken, getJsonPointerValue, setJsonPointerValue } from "./modules/json_pointer.js";
import {
  ACTION_ROW_META,
  ACTION_ROW_SCOPES,
  ACTION_ROW_SCOPE_SET,
  ENCODE_MEMBER_PREFIXES,
  actionLabel,
  actionRowClassForOption,
  actionRowForMember,
  actionRowForHistoryEntry,
  actionRowLabel,
  actionRowMeta,
  normalizeActionRowScope,
  optionSecondaryLine,
} from "./modules/action_rows.js";
import { createLayerSyncHelpers } from "./modules/layer_sync.js";
import { createPendingHelpers } from "./modules/pending_helpers.js";
import { createPendingLabelHelpers } from "./modules/pending_labels.js";
import { createChartHostFitHelpers } from "./modules/chart_host_fit.js";
import { createHistoryHelpers } from "./modules/history_helpers.js";
import { createLocalPreviewCore } from "./modules/local_preview_core.js";
import { createLocalPreviewSupport } from "./modules/local_preview_support.js";
import { createLocalEncodingSemanticPreview } from "./modules/local_encoding_semantic.js";
import { createLocalPreviewPipeline } from "./modules/local_preview_pipeline.js";
import { createAddMarkPreviewHelpers } from "./modules/add_mark_preview.js";
import { createPendingInputRenderer } from "./modules/pending_renderer.js";
import { createMarkPickerCardsRenderer } from "./modules/cards_mark_picker.js";
import { createCardsWheelNavigationBinder } from "./modules/cards_wheel_navigation.js";
import { createPostMarkCardsRenderer } from "./modules/cards_post_mark.js";
import { createColumnSelectionHelpers } from "./modules/column_selection.js";
import { createRecommendationModeHelpers } from "./modules/recommendation_mode.js";
import { createPhaseKeyboardNavHelpers } from "./modules/phase_keyboard_nav.js";
import { createActionCardIcon, createActionChipIcon } from "./modules/action_icons.js";
import { createHistoryPanelHelpers } from "./modules/history_panel.js";
import { createCommitFlowHelpers } from "./modules/commit_flow.js";
import { createOptionsPollingHelpers } from "./modules/options_polling.js";
import { createSessionMarkFlowHelpers } from "./modules/session_mark_flow.js";
import { createSpecRendererHelpers } from "./modules/spec_renderer.js";
import { createViewExportHelpers } from "./modules/view_export.js";
import { createPreviewHoverHelpers } from "./modules/preview_hover.js";
import { createOptionResolutionHelpers } from "./modules/option_resolution.js";
import { createTrackHistoryNavigationHelpers } from "./modules/track_history_navigation.js";
import { createCodePanelHelpers } from "./modules/code_panel.js";
import { createDebugClipboardHelpers } from "./modules/debug_clipboard.js";
import { createRuntimeStateHelpers } from "./modules/runtime_state.js";
import { createUiOrchestrationHelpers } from "./modules/ui_orchestration.js";
import { createActionRowRuntimeHelpers } from "./modules/action_row_runtime.js";
import { createCodePanelLayoutHelpers } from "./modules/code_panel_layout.js";
import { createCardInteractionHelpers } from "./modules/card_interaction.js";
import { createApiClientHelpers } from "./modules/api_client.js";
import { createTrajectoryToggleHelpers } from "./modules/trajectory_toggle.js";
import { createBootstrapHelpers } from "./modules/bootstrap.js";
import { createSessionViewStateHelpers } from "./modules/session_view_state.js";
import { createGhostPanelHelpers } from "./modules/ghost_panel.js";
import { createRenderContractClientHelpers } from "./modules/render_contract_client.js";
import { createClientRuntimeBridgeHelpers } from "./modules/client_runtime_bridge.js";
import { createLocalApiRouter } from "./modules/local_api_router.js";
import { isInitialSelectedMarkStage, renderSelectedMarkPlaceholder } from "./modules/mark_selection_placeholder.js";

const state = {
  sessionId: null,
  state: null,
  recommendedByScope: {},
  options: [],
  optionsByScope: {},
  markOptions: [],
  selectedMark: null,
  activeTrackId: null,
  markPickerMode: false,
  markPickerPhase: "initial",
  markComposeDirection: "hconcat",
  hoveredOptionId: null,
  expandedOptionId: null,
  suppressCardCollapseUntil: 0,
  previewRequestSeq: 0,
  interactionLocked: false,
  pollTimer: null,
  historyHoverIndex: null,
  historyScrubX: null,
  optionLayerSyncMode: new Map(),
  optionLayerSyncMeta: new Map(),
  resolvingInputIds: new Set(),
  pendingResolveInFlight: new Set(),
  pendingResolveValues: new Map(),
  pendingChoiceOrderByInputKey: new Map(),
  activeColorPickerOptionId: null,
  colorPickerApplyHoldOptionId: null,
  colorPickerApplyHoldReentered: false,
  activeActionRowScope: "encoding_only",
  rowLoadingScopes: new Set(),
  rowErrors: {},
  pendingRowRecompute: false,
  currentViewTab: "dataset",
  codeClipboardText: "",
  codeFontSizePx: 11,
  columnSelectionDraft: [],
  columnSelectionDirty: false,
  activeRecommendationFlowId: 0,
  cardsFirstPaintMetric: null,
  lastRenderedCardsSignature: "",
  stableHoverBaselineByOptionId: new Map(),
  previewThumbnailSpecByOptionId: new Map(),
  agentActiveMemberByOptionId: new Map(),
  agentHoveredMemberByOptionId: new Map(),
  agentPinnedMemberByOptionId: new Map(),
  agentPanelHoverByOptionId: new Map(),
  agentStepToggleLocks: new Set(),
  agentChipHoverReadyAtByOptionId: new Map(),
  agentPendingResolveOptionIds: new Set(),
  agentInteractionUntilByOptionId: new Map(),
  agentInteractionOwnerOptionId: null,
  apiRequestMetrics: {
    calls: {},
    latency_ms_total: {},
    errors: {},
    last_status: {},
    recent: [],
  },
  clientRuntime: {
    flags: {},
    bootstrap: null,
    worker_ready: false,
    fallback_counts: {},
  },
};

const PREVIEW_OPACITY = 0.67;
const COMMIT_PANEL_ANIM_MS = 850;
// Keep mark picker effectively unbounded; backend decides ordering and coverage.
const MARK_CARD_LIMIT = Number.POSITIVE_INFINITY;
const ACTION_ROW_WHEEL_GESTURE_IDLE_MS = 120;
const ACTION_ROW_WHEEL_SWITCH_THRESHOLD_RATIO = 0.3333333333;
const ACTION_ROW_WHEEL_MAX_PROGRESS_RATIO = 0.55;
const ACTION_ROW_WHEEL_DELTA_TO_PX = 0.35;
const ACTION_ROW_WHEEL_SNAP_MS = 180;
const ACTION_ROW_WHEEL_SWITCH_ANIM_MS = 220;
const ACTION_ROW_STACK_GAP_PX = 28;
const ACTION_ROW_EDGE_EPSILON_PX = 1;
const ACTION_ROW_WHEEL_MIN_DELTA_PX = 4;
const ENCODE_PROPERTY_FIXED_CHANNELS = new Set([
  "color",
  "fill",
  "stroke",
  "opacity",
  "fillOpacity",
  "size",
  "shape",
  "strokeWidth",
  "strokeDash",
  "radius",
  "radius2",
]);
const PANEL_RENDER_TOKENS = new WeakMap();
const PENDING_LABEL_FALLBACK_WARNED = new Set();
const ENABLE_PENDING_LABEL_FALLBACK_WARN = (() => {
  try {
    const host = String(window.location && window.location.hostname ? window.location.hostname : "");
    return host === "localhost" || host === "127.0.0.1";
  } catch (_) {
    return false;
  }
})();

const el = {
  layout: document.querySelector("main.layout"),
  mainColumn: document.querySelector("main.layout .main-column"),
  codePanel: document.querySelector("main.layout .code-panel"),
  codePanelTitleRow: document.querySelector("main.layout .code-panel .panel-title-row"),
  datasetFile: document.getElementById("datasetFile"),
  startUpload: document.getElementById("startUpload"),
  startDev: document.getElementById("startDev"),
  useExampleDataset: document.getElementById("useExampleDataset"),
  datasetSourceName: document.getElementById("datasetSourceName"),
  datasetUploadModal: document.getElementById("datasetUploadModal"),
  datasetUploadClose: document.getElementById("datasetUploadClose"),
  datasetUploadDropzone: document.getElementById("datasetUploadDropzone"),
  datasetUploadError: document.getElementById("datasetUploadError"),
  exampleDatasetModal: document.getElementById("exampleDatasetModal"),
  exampleDatasetClose: document.getElementById("exampleDatasetClose"),
  exampleDatasetList: document.getElementById("exampleDatasetList"),
  exampleDatasetError: document.getElementById("exampleDatasetError"),
  exampleDatasetCancel: document.getElementById("exampleDatasetCancel"),
  exampleDatasetConfirm: document.getElementById("exampleDatasetConfirm"),
  statusLine: document.getElementById("statusLine"),
  currentViewTabs: document.getElementById("currentViewTabs"),
  currentViewTabViz: document.getElementById("currentViewTabViz"),
  currentViewTabDataset: document.getElementById("currentViewTabDataset"),
  currentExportControls: document.getElementById("currentExportControls"),
  exportPngButton: document.getElementById("exportPngButton"),
  exportSvgButton: document.getElementById("exportSvgButton"),
  exportPdfButton: document.getElementById("exportPdfButton"),
  currentView: document.getElementById("currentView"),
  currentDatasetView: document.getElementById("currentDatasetView"),
  datasetColumnSelection: document.getElementById("datasetColumnSelection"),
  datasetTableHost: document.getElementById("datasetTableHost"),
  currentMarkHint: document.getElementById("currentMarkHint"),
  ghostPanelTitle: document.getElementById("ghostPanelTitle"),
  ghostView: document.getElementById("ghostView"),
  codeView: document.getElementById("codeView"),
  codeFontDecreaseButton: document.getElementById("codeFontDecreaseButton"),
  codeFontIncreaseButton: document.getElementById("codeFontIncreaseButton"),
  copyCodeButton: document.getElementById("copyCodeButton"),
  cardsContainer: document.getElementById("cardsContainer"),
  addMarkBox: document.getElementById("addMarkBox"),
  addMarkButton: document.getElementById("addMarkButton"),
  undoStepButton: document.getElementById("undoStepButton"),
  redoStepButton: document.getElementById("redoStepButton"),
  addMarkHint: document.getElementById("addMarkHint"),
  recommendationModeControls: document.getElementById("recommendationModeControls"),
  trackTabs: document.getElementById("trackTabs"),
  actionRowNavigator: document.getElementById("actionRowNavigator"),
  phasePrevButton: document.getElementById("phasePrevButton"),
  phaseNextButton: document.getElementById("phaseNextButton"),
  historyContainer: document.getElementById("historyContainer"),
  historyHoverMeta: document.getElementById("historyHoverMeta"),
  cardTemplate: document.getElementById("cardTemplate"),
  copyDebugButton: document.getElementById("copyDebugButton"),
};

function recordApiRequestMetric(entry) {
  if (!entry || typeof entry !== "object") return;
  const endpoint = String(entry.endpoint || "unknown");
  const metrics = state.apiRequestMetrics || {};
  if (!metrics.calls || typeof metrics.calls !== "object") metrics.calls = {};
  if (!metrics.latency_ms_total || typeof metrics.latency_ms_total !== "object") metrics.latency_ms_total = {};
  if (!metrics.errors || typeof metrics.errors !== "object") metrics.errors = {};
  if (!metrics.last_status || typeof metrics.last_status !== "object") metrics.last_status = {};
  metrics.calls[endpoint] = Number(metrics.calls[endpoint] || 0) + 1;
  metrics.latency_ms_total[endpoint] =
    Number(metrics.latency_ms_total[endpoint] || 0) + Number(entry.elapsed_ms || 0);
  metrics.last_status[endpoint] = Number(entry.status_code || 0);
  if (!entry.ok) metrics.errors[endpoint] = Number(metrics.errors[endpoint] || 0) + 1;
  if (!Array.isArray(metrics.recent)) metrics.recent = [];
  metrics.recent.push({
    endpoint,
    elapsed_ms: Number(entry.elapsed_ms || 0),
    ok: Boolean(entry.ok),
    status_code: Number(entry.status_code || 0),
    error: String(entry.error || ""),
  });
  while (metrics.recent.length > 80) metrics.recent.shift();
  state.apiRequestMetrics = metrics;
}

let localApiDispatchImpl = null;

const {
  apiImpl,
  apiMetricsSnapshotImpl,
  resetApiMetricsImpl,
} = createApiClientHelpers({
  onRequestComplete: recordApiRequestMetric,
  localDispatch: async (path, options = {}) => {
    if (typeof localApiDispatchImpl !== "function") return null;
    return localApiDispatchImpl(path, options);
  },
});
try {
  window.__VIS_AUTOCOMPLETE_API_METRICS__ = () => apiMetricsSnapshotImpl();
  window.__VIS_AUTOCOMPLETE_API_METRICS_RESET__ = () => resetApiMetricsImpl();
  window.__VIS_AUTOCOMPLETE_CLIENT_RUNTIME_STATE__ = () => {
    const runtime = state.clientRuntime && typeof state.clientRuntime === "object" ? state.clientRuntime : {};
    return {
      flags: runtime.flags && typeof runtime.flags === "object" ? { ...runtime.flags } : {},
      worker_ready: Boolean(runtime.worker_ready),
      fallback_counts: runtime.fallback_counts && typeof runtime.fallback_counts === "object"
        ? { ...runtime.fallback_counts }
        : {},
      unsupported: runtime.unsupported && typeof runtime.unsupported === "object"
        ? { ...runtime.unsupported }
        : {},
    };
  };
} catch (_) {
  // Ignore global debug exposure failures.
}

const {
  loadClientRuntimeFlagsImpl,
  shouldUseClientRuntimeFeatureImpl,
  bumpFallbackCountImpl,
  callWorkerImpl,
  bootstrapClientRuntimeImpl,
} = createClientRuntimeBridgeHelpers({
  state,
  api: apiImpl,
  setStatus,
});

const { dispatch: localApiDispatch } = createLocalApiRouter({
  callWorker: callWorkerImpl,
  setStatus,
});
localApiDispatchImpl = localApiDispatch;

const {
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
  canOpenAddMarkPickerImpl,
} = createCardInteractionHelpers({
  state,
  el,
});

const {
  buildUnmappedMarkSpec,
  composeFromPanelsForPreview,
  buildAddMarkPreviewSpec,
} = createAddMarkPreviewHelpers({
  state,
  cloneSpec,
  valuesEqual,
});

const {
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
  normalizeScaleDomainBoundsForLocalPreview,
  applyLocalScaleSemanticPreview,
  encodeChannelFromActionId,
  encodePropertyFixedChannelFromActionId,
  normalizeEncodePropertyValueSource,
  normalizeFixedHexColor,
  normalizeFixedPropertyValue,
  markTypeTokenFromSpec,
  isRuleMarkSpec,
  enforceRuleAxisExclusivityLocal,
} = createLocalPreviewCore({
  state,
  fixedPropertyChannels: ENCODE_PROPERTY_FIXED_CHANNELS,
});

const {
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
} = createLayerSyncHelpers({
  state,
  cloneSpec,
  optionScopeFor,
  findOptionById,
  composeFromPanelsForPreview,
  markTypeTokenFromSpec,
  isRuleMarkSpec,
});

const {
  pendingInputsForMember,
  pendingEffectiveValue,
  encodeFieldPendingForAction,
  encodeTransformModeForAction,
  encodeTransformModePendingForAction,
  encodeAggregateOpPendingForAction,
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
} = createPendingHelpers({
  state,
  setStatus,
  latestOptionSnapshot,
  resolveInput,
  findOptionById,
  titleCaseToken,
});

const {
  localEncodingSemanticValue,
  localFieldMappingValue,
  applyLocalFacetSemanticPreview,
  normalizeFilterRangeBoundsForLocalPreview,
} = createLocalPreviewSupport({
  pendingInputsForMember,
  pendingEffectiveValue,
  normalizeFacetLayoutMode,
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
});

const {
  applyLocalEncodingSemanticPreview,
} = createLocalEncodingSemanticPreview({
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
  encodeChannelFromActionId,
  encodePropertyFixedChannelFromActionId,
  localEncodingSemanticValue,
  localFieldMappingValue,
  normalizeEncodePropertyValueSource,
  normalizeFixedPropertyValue,
  enforceRuleAxisExclusivityLocal,
});

const {
  buildLocalPreviewSpec,
  buildLocalDisplayPreviewSpec,
  previewTrackSpecWithDefaults,
  sanitizePreviewSpecForRender,
  fetchSafeHoverPreviewSpec,
  fetchPreviewOptionPayload,
  primePreviewOptionPayload,
  previewSpecFromOptionPayload,
  buildLocalAggregateHoverPreview,
} = createLocalPreviewPipeline({
  state,
  api,
  optionScopeFor,
  latestOptionSnapshot,
  cloneSpec,
  setJsonPointerValue,
  encodeChannelFromActionId,
  enforceRuleAxisExclusivityLocal,
  normalizeScaleDomainBoundsForLocalPreview,
  normalizeFilterRangeBoundsForLocalPreview,
  applyLocalEncodingSemanticPreview,
  applyLocalFacetSemanticPreview,
  applyLocalScaleSemanticPreview,
  encodeTransformModePendingForAction,
  pendingEffectiveValue,
  encodeAggregateOpPendingForAction,
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  normalizeLayerSyncMode,
  getOptionLayerSyncMode,
});

const {
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
} = createRenderContractClientHelpers({
  state,
  normalizeActionRowScope,
  previewTrackSpecWithDefaults,
  buildDisplayPreviewWithLayerSync,
  getOptionLayerSyncMode,
  optionDisplaySpec,
});

const {
  normalizeLabelToken,
  titleCaseLabelToken,
  pendingKindFallbackLabel,
  fallbackPendingControlLabel,
  warnPendingLabelFallback,
  pendingControlLabel,
  pendingDefaultSourceLabel,
} = createPendingLabelHelpers({
  enableFallbackWarn: ENABLE_PENDING_LABEL_FALLBACK_WARN,
  warnedFallbackKeys: PENDING_LABEL_FALLBACK_WARNED,
  encodePropertyFixedChannelFromActionId,
  titleCaseToken,
});

const {
  renderPendingInput,
  renderGroupedPendingInputs,
  renderAgentMemberPanel,
} = createPendingInputRenderer({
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
  previewOpacity: PREVIEW_OPACITY,
  pendingInputsForMember,
  shouldRenderPendingInput,
  actionLabel,
  toggleTrajectoryStep,
  setStatus,
  suppressCardCollapse,
});

const {
  renderMarkPickerCards,
} = createMarkPickerCardsRenderer({
  state,
  el,
  clearOptionLayerSyncState,
  scoreDescThenIdAsc,
  markCardLimit: MARK_CARD_LIMIT,
  actionLabel,
  previewAddMarkChoice,
  buildUnmappedMarkSpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  previewOpacity: PREVIEW_OPACITY,
  clearGhost,
  renderSelectedMarkPlaceholder,
  setStatus,
  bindForcefulAccept,
  addMarkTrack,
  selectInitialMark,
});

function onOptionThumbnailPainted(payload = {}) {
  const metric = state.cardsFirstPaintMetric;
  if (!metric || metric.completed) return;
  const metricFlowId = Number(metric.flowId || 0);
  if (metricFlowId !== Number(state.activeRecommendationFlowId || 0)) return;
  const activeScope = normalizeActionRowScope(state.activeActionRowScope);
  const thumbScope = normalizeActionRowScope(payload && payload.optionScope ? payload.optionScope : activeScope);
  if (thumbScope !== activeScope) return;
  const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  metric.firstPaintMs = Math.max(0, nowMs - Number(metric.startedAtMs || nowMs));
  metric.completed = true;
  state.cardsFirstPaintMetric = metric;
  try {
    const perfDebug = window.localStorage && window.localStorage.getItem("VIS_AUTOCOMPLETE_PERF_DEBUG") === "1";
    if (perfDebug) {
      console.info("[perf] cards_first_paint_ms", metric.firstPaintMs, "scope", activeScope);
    }
  } catch (_) {
    // Ignore localStorage access issues.
  }
}

const {
  renderPostMarkCards,
} = createPostMarkCardsRenderer({
  state,
  el,
  clearOptionLayerSyncState,
  syncActiveScopeOptions,
  normalizeActionRowScope,
  actionRowMeta,
  actionRowLabel,
  getOptionsForScope,
  scoreDescThenIdAsc,
  isOptionPendingStatus,
  actionRowClassForOption,
  computeOptionLayerSyncMeta,
  shouldRenderLayerSyncControls,
  setOptionLayerSyncMode,
  defaultLayerSyncModeForOption,
  actionLabel,
  optionTitle,
  createActionCardIcon,
  createActionChipIcon,
  optionSecondaryLine,
  renderOptionThumbnail,
  optionHasTransformMembers,
  getOptionLayerSyncMode,
  findOptionById,
  updateCardExpandedState,
  fetchPreviewOptionPayload,
  primePreviewOptionPayload,
  previewSpecFromOptionPayload,
  previewTrackSpecWithDefaults,
  sanitizePreviewSpecForRender,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  bindForcefulAccept,
  waitForOptionInputSettled,
  loadOptions,
  canExplicitCommitOptionFromUi,
  applyDefaultRequiredPendingForCommit,
  validateOptionSnapshot,
  unresolvedAllRequiredPendingInputs,
  commitBlockedStatus,
  commitOption,
  fetchSafeHoverPreviewSpec,
  collapseAllPostMarkCards,
  renderCodeCurrent,
  isCardCollapseSuppressed,
  isColorPickerInteractionActive,
  noteColorPickerApplyHoldCardEnter,
  isColorPickerApplyHoldActive,
  isColorPickerApplyHoldArmed,
  clearColorPickerApplyHold,
  clearGhost,
  isCoarsePointerDevice,
  renderGroupedPendingInputs,
  renderAgentMemberPanel,
  shouldRenderPendingInput,
  renderPendingInput,
  toggleTrajectoryStep,
  previewToggleTrajectoryStep,
  setStatus,
  previewOpacity: PREVIEW_OPACITY,
  onOptionThumbnailPainted,
});

const {
  renderActionRowNavigatorImpl,
  renderCardsImpl,
  bindActionRowNavigatorImpl,
  bindPhaseStepControlsImpl,
  bindAddMarkControlImpl,
  bindCurrentViewTabsImpl,
  bindCurrentViewExportControlsImpl,
  bindCodePanelControlsImpl,
} = createUiOrchestrationHelpers({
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
  canonicalOptionSpec,
});

const {
  parsePxValue,
  measureRenderedChartSize,
  applyChartHostFit,
  refitChartHost,
  resetChartHostEmbedArtifacts,
  nextPanelRenderToken,
  isActivePanelRenderToken,
} = createChartHostFitHelpers({
  panelRenderTokens: PANEL_RENDER_TOKENS,
});

const {
  normalizeCurrentViewTabImpl,
  renderCurrentExportControlsImpl,
  renderDatasetTableImpl,
  renderCurrentViewTabsImpl,
  switchCurrentViewTabImpl,
  exportVisualizationPngImpl,
  exportVisualizationSvgImpl,
  exportVisualizationPdfImpl,
} = createViewExportHelpers({
  state,
  el,
  setStatus,
  escapeHtml,
  cloneSpec,
  getDisplayedCurrentSpec,
});

const {
  renderSpecImpl,
  renderHistoryThumbnailImpl,
  renderOptionThumbnailImpl,
} = createSpecRendererHelpers({
  el,
  setStatus,
  renderCurrentExportControls,
  nextPanelRenderToken,
  resetChartHostEmbedArtifacts,
  isActivePanelRenderToken,
  applyChartHostFit,
  escapeHtml,
  cloneSpec,
});

const {
  prettyHistorySummary,
  compactHistoryCaption,
  historyShortTitle,
} = createHistoryHelpers({
  actionLabel,
});

const {
  resetHistoryScrubUi,
  renderHistory,
} = createHistoryPanelHelpers({
  state,
  el,
  setGhostPanelTitleForHistoryHover,
  prettyHistorySummary,
  historyShortTitle,
  actionRowForHistoryEntry,
  jumpToHistoryIndex,
  renderHistoryThumbnail,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  findOptionById,
  fetchSafeHoverPreviewSpec,
  sanitizePreviewSpecForRender,
  optionDisplaySpec,
  canonicalOptionSpec,
  clearGhost,
  previewOpacity: PREVIEW_OPACITY,
});

const {
  commitOptionImpl,
  animatePreviewCommitTransitionImpl,
} = createCommitFlowHelpers({
  state,
  el,
  setStatus,
  normalizeActionRowScope,
  latestOptionSnapshot,
  optionScopeFor,
  unresolvedRequiredPendingInputs,
  commitBlockedStatus,
  canExplicitCommitOptionFromUi,
  getOptionLayerSyncMode,
  setInteractionLocked,
  fetchPreviewOptionPayload,
  previewSpecFromOptionPayload,
  previewTrackSpecWithDefaults,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  canonicalOptionSpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  api,
  syncClientSessionState,
  clearOptionLayerSyncState,
  renderCodeCurrent,
  renderHistory,
  clearGhost,
  autoRecommendAndGenerate,
  resetRoundState,
  refreshSession,
  delay,
  previewOpacity: PREVIEW_OPACITY,
  commitPanelAnimMs: COMMIT_PANEL_ANIM_MS,
  findOptionById,
  isStaleRenderPayload,
  shouldUseClientRuntimeFeature,
  bumpClientRuntimeFallback,
});

const {
  activeActionRowIndexImpl,
  actionRowScopeFromIndexImpl,
  hasCommittedEncodingActionImpl,
  hasCommittedTransformActionImpl,
  unlockedActionRowScopesImpl,
  isActionRowScopeUnlockedImpl,
  canNavigateActionRowsImpl,
  shouldShowActionRowNavigatorImpl,
  getOptionsForScopeImpl,
  resolveOptionScopeImpl,
  findOptionByIdImpl,
  optionScopeForImpl,
  setOptionsForScopeImpl,
  upsertOptionForScopeImpl,
  syncActiveScopeOptionsImpl,
  switchRowByScopeImpl,
  switchRowByDeltaImpl,
  maybeRunDeferredRowRecomputeImpl,
} = createActionRowRuntimeHelpers({
  state,
  actionRowScopes: ACTION_ROW_SCOPES,
  actionRowScopeSet: ACTION_ROW_SCOPE_SET,
  normalizeActionRowScope,
  actionRowForMember,
  encodeMemberPrefixes: ENCODE_MEMBER_PREFIXES,
  optionIdValue,
  setStatus,
  actionRowLabel,
  renderActionRowNavigator,
  renderCards,
  api,
  resetRoundState,
  autoRecommendAndGenerate,
});

const {
  bindCardsRowWheelNavigation,
} = createCardsWheelNavigationBinder({
  state,
  el,
  setStatus,
  normalizeActionRowScope,
  actionRowMeta,
  actionRowLabel,
  getOptionsForScope,
  scoreDescThenIdAsc,
  isOptionPendingStatus,
  actionRowClassForOption,
  optionTitle,
  optionSecondaryLine,
  canNavigateActionRows,
  activeActionRowIndex,
  actionRowScopes: ACTION_ROW_SCOPES,
  actionRowScopeFromIndex,
  switchRowByScope,
  switchRowByDelta,
  actionRowWheelGestureIdleMs: ACTION_ROW_WHEEL_GESTURE_IDLE_MS,
  actionRowWheelSwitchThresholdRatio: ACTION_ROW_WHEEL_SWITCH_THRESHOLD_RATIO,
  actionRowWheelMaxProgressRatio: ACTION_ROW_WHEEL_MAX_PROGRESS_RATIO,
  actionRowWheelDeltaToPx: ACTION_ROW_WHEEL_DELTA_TO_PX,
  actionRowWheelSnapMs: ACTION_ROW_WHEEL_SNAP_MS,
  actionRowWheelSwitchAnimMs: ACTION_ROW_WHEEL_SWITCH_ANIM_MS,
  actionRowStackGapPx: ACTION_ROW_STACK_GAP_PX,
  actionRowEdgeEpsilonPx: ACTION_ROW_EDGE_EPSILON_PX,
  actionRowWheelMinDeltaPx: ACTION_ROW_WHEEL_MIN_DELTA_PX,
});

const {
  autoRecommendAndGenerateImpl,
  loadOptionsImpl,
  startPollingOptionsImpl,
} = createOptionsPollingHelpers({
  state,
  actionRowScopes: ACTION_ROW_SCOPES,
  actionRowScopeSet: ACTION_ROW_SCOPE_SET,
  normalizeActionRowScope,
  unlockedActionRowScopes,
  isActionRowScopeUnlocked,
  actionRowLabel,
  setOptionsForScope,
  renderActionRowNavigator,
  syncActiveScopeOptions,
  renderCards,
  api,
  setStatus,
  isOptionPendingStatus,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
});

const {
  refreshSessionImpl,
  startSessionDevImpl,
  startSessionExampleImpl,
  startSessionUploadImpl,
  clearRoundOptionStateImpl,
  selectInitialMarkImpl,
  addMarkTrackImpl,
  loadMarkChoicesImpl,
  toggleMarkPickerImpl,
} = createSessionMarkFlowHelpers({
  state,
  el,
  setStatus,
  api,
  syncClientSessionState,
  resetRoundState,
  renderCurrentExportControls,
  renderCurrentMarkHint,
  renderCodeCurrent,
  renderHistory,
  clearScheduledPendingResolves,
  clearOptionLayerSyncState,
  renderActionRowNavigator,
  setInteractionLocked,
  buildUnmappedMarkSpec,
  buildAddMarkPreviewSpec,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  animatePreviewCommitTransition,
  autoRecommendAndGenerate,
  clearGhost,
  isInitialSelectedMarkStage,
  renderSelectedMarkPlaceholder,
  scoreDescThenIdAsc,
  markCardLimit: MARK_CARD_LIMIT,
  renderAddMarkControl,
  renderCards,
  canOpenAddMarkPicker,
  switchCurrentViewTab,
  previewOpacity: PREVIEW_OPACITY,
  bootstrapClientRuntime,
});

const {
  previewPendingValueImpl,
  previewAggregateChoiceValueImpl,
  restoreGhostForOptionImpl,
  previewAddMarkChoiceImpl,
} = createPreviewHoverHelpers({
  state,
  el,
  api,
  latestOptionSnapshot,
  optionScopeFor,
  getOptionLayerSyncMode,
  sanitizePreviewSpecForRender,
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
  renderSpec,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  fetchSafeHoverPreviewSpec,
  buildLocalDisplayPreviewSpec,
  buildLocalAggregateHoverPreview,
  findOptionById,
  clearGhost,
  buildAddMarkPreviewSpec,
  renderOptionCardThumbnail: renderOptionThumbnail,
  previewOpacity: PREVIEW_OPACITY,
  setStatus,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
});

const {
  resolveInputImpl,
  validateOptionSnapshotImpl,
  schedulePendingResolveImpl,
  flushPendingResolveImpl,
  waitForOptionInputSettledImpl,
} = createOptionResolutionHelpers({
  state,
  normalizeActionRowScope,
  resolveOptionScope,
  suppressCardCollapse,
  api,
  upsertOptionForScope,
  syncActiveScopeOptions,
  renderCards,
  fetchPreviewOptionPayload,
  previewSpecFromOptionPayload,
  optionDisplaySpec,
  canonicalOptionSpec,
  canonicalDisplaySpecHash,
  isStaleRenderPayload,
  sanitizePreviewSpecForRender,
  renderSpec,
  renderOptionCardThumbnail: renderOptionThumbnail,
  el,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  setStatus,
  latestOptionSnapshot,
  optionScopeFor,
  delay,
  previewOpacity: PREVIEW_OPACITY,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
});

const {
  toggleTrajectoryStepImpl,
  previewToggleTrajectoryStepImpl,
} = createTrajectoryToggleHelpers({
  state,
  resolveOptionScope,
  api,
  upsertOptionForScope,
  syncActiveScopeOptions,
  renderCards,
  previewTrackSpecWithDefaults,
  buildDisplayPreviewWithLayerSync,
  optionDisplaySpec,
  canonicalOptionSpec,
  renderSpec,
  el,
  renderCodeDiff,
  getDisplayedCurrentSpec,
  previewOpacity: PREVIEW_OPACITY,
  setStatus,
  shouldUseClientRuntimeFeature,
  callClientRuntimeWorker,
  bumpClientRuntimeFallback,
});

const {
  renderHistoryStepControlsImpl,
  jumpToHistoryIndexImpl,
  jumpHistoryByStepImpl,
  renderTrackTabsImpl,
} = createTrackHistoryNavigationHelpers({
  state,
  el,
  clearOptionLayerSyncState,
  renderActionRowNavigator,
  renderCards,
  resetHistoryScrubUi,
  setInteractionLocked,
  api,
  syncClientSessionState,
  renderSpec,
  renderCodeCurrent,
  renderHistory,
  clearGhost,
  setStatus,
  autoRecommendAndGenerate,
  titleCaseWord,
  clearRoundOptionState,
});

const {
  stripDataFromSpecImpl,
  renderCodeCurrentImpl,
  renderCodeDiffImpl,
  adjustCodeFontSizeImpl,
  syncCodeFontSizeUiImpl,
} = createCodePanelHelpers({
  state,
  el,
  cloneSpec,
  escapeHtml,
  getDisplayedCurrentSpec,
});

const {
  copyTextToClipboardImpl,
  copyCodePanelTextImpl,
  buildDebugCopyPayloadImpl,
  copyDebugBundleImpl,
} = createDebugClipboardHelpers({
  state,
  setStatus,
  stripDataFromSpec,
});

const {
  scheduleCodePanelHeightSyncImpl,
  bindCodePanelHeightSyncImpl,
} = createCodePanelLayoutHelpers({
  el,
});

const {
  clearScheduledPendingResolvesImpl,
  setInteractionLockedImpl,
  resetRoundStateImpl,
  optionTitleImpl,
  delayImpl,
} = createRuntimeStateHelpers({
  state,
  el,
  renderCurrentExportControls,
  resetHistoryScrubUi,
  renderAddMarkControl,
  maybeRunDeferredRowRecompute,
  clearOptionLayerSyncState,
  clearGhost,
  renderCodeCurrent,
  renderActionRowNavigator,
  groupedOptionTitle,
  actionLabel,
});

const {
  renderColumnSelectionControlsImpl,
  bindColumnSelectionControlsImpl,
  applySelectedColumnsImpl,
} = createColumnSelectionHelpers({
  state,
  el,
  api,
  setStatus,
  syncClientSessionState,
  renderDatasetTable,
  renderCurrentViewTabs,
  renderAddMarkControl,
  renderRecommendationModeControls,
  renderActionRowNavigator,
  renderCards,
  clearRoundOptionState,
  loadMarkChoices: loadMarkChoicesImpl,
});

const {
  renderRecommendationModeControlsImpl,
  bindRecommendationModeControlsImpl,
  setRecommendationModeImpl,
} = createRecommendationModeHelpers({
  state,
  el,
  api,
  setStatus,
  syncClientSessionState,
  resetRoundState,
  autoRecommendAndGenerate,
});

const {
  bindPhaseKeyboardNavigationImpl,
} = createPhaseKeyboardNavHelpers({
  state,
  switchRowByDelta,
  actionRowLabel,
  setStatus,
});

const {
  setGhostPanelTitleForHistoryHoverImpl,
  renderAddMarkControlImpl,
  getDisplayedCurrentSpecImpl,
  renderCurrentMarkHintImpl,
  syncClientSessionStateImpl,
} = createSessionViewStateHelpers({
  state,
  el,
  canOpenAddMarkPicker,
  renderHistoryStepControls,
  renderColumnSelectionControls,
  renderDatasetTable,
  renderCurrentViewTabs,
  renderRecommendationModeControls,
  renderTrackTabs,
  renderActionRowNavigator,
  buildUnmappedMarkSpec,
  titleCaseWord,
  sanitizePreviewSpecForRender,
});

const {
  clearGhostImpl,
} = createGhostPanelHelpers({
  state,
  el,
  resetHistoryScrubUi,
  collapseAllPostMarkCards,
  renderCurrentMarkHint,
  renderCodeCurrent,
});

function setStatus(msg) {
  if (!(el.statusLine instanceof HTMLElement)) return;
  el.statusLine.textContent = msg;
}

function renderCurrentExportControls() {
  return renderCurrentExportControlsImpl();
}

async function copyTextToClipboard(text) {
  return copyTextToClipboardImpl(text);
}

function normalizeCurrentViewTab(tab) {
  return normalizeCurrentViewTabImpl(tab);
}

function setGhostPanelTitleForHistoryHover(isHistoryHovering) {
  return setGhostPanelTitleForHistoryHoverImpl(isHistoryHovering);
}

function renderDatasetTable() {
  return renderDatasetTableImpl();
}

function renderColumnSelectionControls() {
  return renderColumnSelectionControlsImpl();
}

function bindColumnSelectionControls() {
  return bindColumnSelectionControlsImpl();
}

async function applySelectedColumns() {
  return applySelectedColumnsImpl();
}

function renderCurrentViewTabs() {
  return renderCurrentViewTabsImpl();
}

function renderRecommendationModeControls() {
  return renderRecommendationModeControlsImpl();
}

function bindRecommendationModeControls() {
  return bindRecommendationModeControlsImpl();
}

function bindPhaseKeyboardNavigation() {
  return bindPhaseKeyboardNavigationImpl();
}

async function setRecommendationMode(mode) {
  return setRecommendationModeImpl(mode);
}

function switchCurrentViewTab(tab) {
  return switchCurrentViewTabImpl(tab);
}

async function exportVisualizationPng() {
  return exportVisualizationPngImpl();
}

async function exportVisualizationSvg() {
  return exportVisualizationSvgImpl();
}

async function exportVisualizationPdf() {
  return exportVisualizationPdfImpl();
}

async function copyCodePanelText() {
  return copyCodePanelTextImpl();
}

function buildDebugCopyPayload() {
  return buildDebugCopyPayloadImpl();
}

async function copyDebugBundle() {
  return copyDebugBundleImpl();
}

function activeActionRowIndex() {
  return activeActionRowIndexImpl();
}

function actionRowScopeFromIndex(index) {
  return actionRowScopeFromIndexImpl(index);
}

function hasCommittedEncodingAction() {
  return hasCommittedEncodingActionImpl();
}

function hasCommittedTransformAction() {
  return hasCommittedTransformActionImpl();
}

function unlockedActionRowScopes() {
  return unlockedActionRowScopesImpl();
}

function isActionRowScopeUnlocked(scope) {
  return isActionRowScopeUnlockedImpl(scope);
}

function canNavigateActionRows() {
  return canNavigateActionRowsImpl();
}

function shouldShowActionRowNavigator() {
  return shouldShowActionRowNavigatorImpl();
}

function isCoarsePointerDevice() {
  return isCoarsePointerDeviceImpl();
}

function measurePostMarkCardBody(node) {
  return measurePostMarkCardBodyImpl(node);
}

function updateCardExpandedState(nextOptionId, opts = {}) {
  return updateCardExpandedStateImpl(nextOptionId, opts);
}

function collapseAllPostMarkCards() {
  return collapseAllPostMarkCardsImpl();
}

function suppressCardCollapse(ms = 420) {
  return suppressCardCollapseImpl(ms);
}

function isCardCollapseSuppressed() {
  return isCardCollapseSuppressedImpl();
}

function beginColorPickerInteraction(optionId) {
  return beginColorPickerInteractionImpl(optionId);
}

function endColorPickerInteraction(optionId, delayMs = 100) {
  return endColorPickerInteractionImpl(optionId, delayMs);
}

function isColorPickerInteractionActive(optionId) {
  return isColorPickerInteractionActiveImpl(optionId);
}

function holdCardFocusAfterColorApply(optionId) {
  return holdCardFocusAfterColorApplyImpl(optionId);
}

function noteColorPickerApplyHoldCardEnter(optionId) {
  return noteColorPickerApplyHoldCardEnterImpl(optionId);
}

function isColorPickerApplyHoldActive(optionId) {
  return isColorPickerApplyHoldActiveImpl(optionId);
}

function isColorPickerApplyHoldArmed(optionId) {
  return isColorPickerApplyHoldArmedImpl(optionId);
}

function clearColorPickerApplyHold(optionId = null) {
  return clearColorPickerApplyHoldImpl(optionId);
}

function canOpenAddMarkPicker() {
  return canOpenAddMarkPickerImpl();
}

function renderHistoryStepControls() {
  return renderHistoryStepControlsImpl();
}

async function jumpToHistoryIndex(historyIndex) {
  return jumpToHistoryIndexImpl(historyIndex);
}

async function jumpHistoryByStep(direction) {
  return jumpHistoryByStepImpl(direction);
}

function renderAddMarkControl() {
  return renderAddMarkControlImpl();
}

function renderTrackTabs() {
  return renderTrackTabsImpl();
}

function syncClientSessionState(nextState) {
  return syncClientSessionStateImpl(nextState);
}

function getOptionsForScope(scope) {
  return getOptionsForScopeImpl(scope);
}

function resolveOptionScope(optionId, preferredScope = null) {
  return resolveOptionScopeImpl(optionId, preferredScope);
}

function findOptionById(optionId, preferredScope = null) {
  return findOptionByIdImpl(optionId, preferredScope);
}

function optionScopeFor(optionLike, preferredScope = null) {
  return optionScopeForImpl(optionLike, preferredScope);
}

function setOptionsForScope(scope, options) {
  return setOptionsForScopeImpl(scope, options);
}

function upsertOptionForScope(scope, option) {
  return upsertOptionForScopeImpl(scope, option);
}

function syncActiveScopeOptions() {
  return syncActiveScopeOptionsImpl();
}

function renderActionRowNavigator() {
  return renderActionRowNavigatorImpl();
}

function switchRowByScope(scope, opts = {}) {
  return switchRowByScopeImpl(scope, opts);
}

function switchRowByDelta(delta) {
  return switchRowByDeltaImpl(delta);
}

function maybeRunDeferredRowRecompute() {
  return maybeRunDeferredRowRecomputeImpl();
}

function setInteractionLocked(locked) {
  return setInteractionLockedImpl(locked);
}

function cloneSpec(spec) {
  if (typeof structuredClone === "function") {
    return structuredClone(spec);
  }
  return JSON.parse(JSON.stringify(spec));
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function stripDataFromSpec(spec) {
  return stripDataFromSpecImpl(spec);
}

function getDisplayedCurrentSpec() {
  return getDisplayedCurrentSpecImpl();
}

function renderCurrentMarkHint() {
  return renderCurrentMarkHintImpl();
}

function renderCodeCurrent() {
  return renderCodeCurrentImpl();
}

function renderCodeDiff(baseSpec, candidateSpec) {
  return renderCodeDiffImpl(baseSpec, candidateSpec);
}

function adjustCodeFontSize(delta) {
  return adjustCodeFontSizeImpl(delta);
}

function syncCodeFontSizeUi() {
  return syncCodeFontSizeUiImpl();
}

function resetRoundState() {
  return resetRoundStateImpl();
}

function clearScheduledPendingResolves() {
  return clearScheduledPendingResolvesImpl();
}

function optionTitle(option) {
  return optionTitleImpl(option);
}

function delay(ms) {
  return delayImpl(ms);
}


async function previewPendingValue(option, pending, value) {
  return previewPendingValueImpl(option, pending, value);
}

async function previewAggregateChoiceValue(option, modePending, aggregatePending, aggregateValue) {
  return previewAggregateChoiceValueImpl(option, modePending, aggregatePending, aggregateValue);
}

async function restoreGhostForOption(option) {
  return restoreGhostForOptionImpl(option);
}

async function previewAddMarkChoice(markId, composeMode, directionOverride = null) {
  return previewAddMarkChoiceImpl(markId, composeMode, directionOverride);
}

async function api(path, options = {}) {
  return apiImpl(path, options);
}

function shouldUseClientRuntimeFeature(feature) {
  return shouldUseClientRuntimeFeatureImpl(feature);
}

function bumpClientRuntimeFallback(feature, reason = "") {
  return bumpFallbackCountImpl(feature, reason);
}

function callClientRuntimeWorker(cmd, payload = {}, timeoutMs = 8000) {
  return callWorkerImpl(cmd, payload, timeoutMs);
}

async function bootstrapClientRuntime() {
  loadClientRuntimeFlagsImpl();
  return bootstrapClientRuntimeImpl();
}

async function renderSpec(container, spec, opacity = 1.0) {
  return renderSpecImpl(container, spec, opacity);
}

async function renderHistoryThumbnail(container, spec, opts = {}) {
  return renderHistoryThumbnailImpl(container, spec, opts);
}

async function renderOptionThumbnail(container, spec, opts = {}) {
  return renderOptionThumbnailImpl(container, spec, opts);
}

function clearGhost() {
  return clearGhostImpl();
}

async function refreshSession() {
  return refreshSessionImpl();
}

function clearRoundOptionState() {
  return clearRoundOptionStateImpl();
}

async function selectInitialMark(markId) {
  return selectInitialMarkImpl(markId);
}

async function addMarkTrack(markId, composeMode, directionOverride = null) {
  return addMarkTrackImpl(markId, composeMode, directionOverride);
}

async function loadMarkChoices(phase = "initial") {
  return loadMarkChoicesImpl(phase);
}

async function toggleMarkPicker() {
  return toggleMarkPickerImpl();
}

async function autoRecommendAndGenerate() {
  return autoRecommendAndGenerateImpl();
}

function isOptionPendingStatus(status) {
  return String(status || "").trim().toLowerCase() === "pending";
}

async function resolveInput(optionId, inputId, value, autoCommit = false, opts = {}) {
  return resolveInputImpl(optionId, inputId, value, autoCommit, opts);
}

async function validateOptionSnapshot(optionLike, scope = null) {
  return validateOptionSnapshotImpl(optionLike, scope);
}

function schedulePendingResolve(optionId, inputId, value, scope = null, opts = {}) {
  return schedulePendingResolveImpl(optionId, inputId, value, scope, opts);
}

function flushPendingResolve(optionId, inputId, scope = null, opts = {}) {
  return flushPendingResolveImpl(optionId, inputId, scope, opts);
}

async function waitForOptionInputSettled(optionId, timeoutMs = 3000) {
  return waitForOptionInputSettledImpl(optionId, timeoutMs);
}

async function commitOption(option, opts = {}) {
  return commitOptionImpl(option, opts);
}

async function animatePreviewCommitTransition() {
  return animatePreviewCommitTransitionImpl();
}

async function toggleTrajectoryStep(option, optionScope, stepIndex, enabled, opts = {}) {
  return toggleTrajectoryStepImpl(option, optionScope, stepIndex, enabled, opts);
}

async function previewToggleTrajectoryStep(option, optionScope, stepIndex, enabled) {
  return previewToggleTrajectoryStepImpl(option, optionScope, stepIndex, enabled);
}

function renderCards() {
  return renderCardsImpl();
}

async function loadOptions(scopes = ACTION_ROW_SCOPES) {
  return loadOptionsImpl(scopes);
}

function startPollingOptions(scopes = ACTION_ROW_SCOPES) {
  return startPollingOptionsImpl(scopes);
}

function debugCloneValue(value) {
  if (value === undefined) return null;
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fall through to JSON clone.
    }
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_) {
    return null;
  }
}

function renderSpecHashTokenForNode(node) {
  if (!(node instanceof HTMLElement)) return "";
  return String(node.getAttribute("data-render-spec-hash") || "").trim();
}

function renderErrorTextForNode(node) {
  if (!(node instanceof HTMLElement)) return "";
  const errorNode = node.querySelector(".view-render-error");
  return String(errorNode && errorNode.textContent ? errorNode.textContent : "").trim();
}

function optionCardNodeById(optionId) {
  const token = String(optionId || "").trim();
  if (!token || !(el.cardsContainer instanceof HTMLElement)) return null;
  const cards = Array.from(el.cardsContainer.querySelectorAll(".option-card.post-mark-card[data-option-id]"));
  return cards.find((node) => String(node.getAttribute("data-option-id") || "").trim() === token) || null;
}

function optionDebugPayload(optionLike, activeScope) {
  const optionId = String(optionLike && optionLike.option_id ? optionLike.option_id : "").trim();
  const cardNode = optionCardNodeById(optionId);
  const thumbHost = cardNode instanceof HTMLElement ? cardNode.querySelector(".option-card-thumb") : null;
  const titleNode = cardNode instanceof HTMLElement ? cardNode.querySelector(".card-title") : null;
  const warningCodesRaw = Array.isArray(optionLike && optionLike.warning_codes) ? optionLike.warning_codes : [];
  const finalizationErrorsRaw = Array.isArray(optionLike && optionLike.finalization_errors) ? optionLike.finalization_errors : [];
  return {
    active_scope: String(activeScope || "").trim(),
    option_id: optionId,
    title: String(
      optionLike && optionLike.title
        ? optionLike.title
        : titleNode instanceof HTMLElement
          ? titleNode.textContent || ""
          : ""
    ).trim(),
    members: Array.isArray(optionLike && optionLike.members) ? debugCloneValue(optionLike.members) : [],
    pending_inputs: Array.isArray(optionLike && optionLike.pending_inputs) ? debugCloneValue(optionLike.pending_inputs) : [],
    display_spec_hash: String(optionLike && optionLike.display_spec_hash ? optionLike.display_spec_hash : "").trim(),
    current_render_hash: renderSpecHashTokenForNode(el.currentView),
    ghost_render_hash: renderSpecHashTokenForNode(el.ghostView),
    thumbnail_render_hash: renderSpecHashTokenForNode(thumbHost),
    status: String(optionLike && optionLike.status ? optionLike.status : "").trim(),
    selectable: Boolean(optionLike && optionLike.selectable),
    warning_codes: warningCodesRaw.map((item) => String(item || "").trim()).filter(Boolean),
    finalization_errors: finalizationErrorsRaw.map((item) => String(item || "").trim()).filter(Boolean),
  };
}

function debugCaptureSnapshot() {
  const activeScope = normalizeActionRowScope(state.activeActionRowScope);
  const unlockedScopes = unlockedActionRowScopes();
  const scopedOptions = getOptionsForScope(activeScope);
  const optionPayloads = scopedOptions.map((optionLike) => optionDebugPayload(optionLike, activeScope));
  const primaryId =
    String(state.hoveredOptionId || "").trim() ||
    String(state.expandedOptionId || "").trim() ||
    (optionPayloads.length > 0 ? String(optionPayloads[0].option_id || "").trim() : "");
  const primary = optionPayloads.find((item) => item.option_id === primaryId) || null;
  const hovered = optionPayloads.find((item) => item.option_id === String(state.hoveredOptionId || "").trim()) || null;
  const transformPendingSnapshot = primary && Array.isArray(primary.pending_inputs)
    ? primary.pending_inputs.filter((item) => String(item && item.apply_mode ? item.apply_mode : "").trim().toLowerCase() === "transform_semantic")
    : [];
  return {
    session_id: String(state.sessionId || "").trim(),
    captured_at: new Date().toISOString(),
    session_active_track_id:
      String(state && state.state && state.state.active_track_id ? state.state.active_track_id : "").trim(),
    session_selected_action_members:
      Array.isArray(state && state.state && state.state.selected_action_members)
        ? debugCloneValue(state.state.selected_action_members)
        : [],
    session_track_selected_action_members:
      state &&
      state.state &&
      state.state.track_selected_action_members &&
      typeof state.state.track_selected_action_members === "object"
        ? debugCloneValue(state.state.track_selected_action_members)
        : {},
    unlocked_scopes: debugCloneValue(unlockedScopes),
    active_scope: activeScope,
    row_errors: debugCloneValue(state.rowErrors || {}),
    row_loading_scopes: Array.from(state.rowLoadingScopes || []).map((item) => String(item || "").trim()).filter(Boolean),
    hovered_option_id: String(state.hoveredOptionId || "").trim(),
    hovered_members: hovered ? hovered.members : [],
    option_id: primary ? primary.option_id : "",
    members: primary ? primary.members : [],
    pending_inputs: primary ? primary.pending_inputs : [],
    transform_pending_snapshot: transformPendingSnapshot,
    display_spec_hash: primary ? primary.display_spec_hash : "",
    current_render_hash: renderSpecHashTokenForNode(el.currentView),
    ghost_render_hash: renderSpecHashTokenForNode(el.ghostView),
    thumbnail_render_hash: primary ? String(primary.thumbnail_render_hash || "").trim() : "",
    current_render_error: renderErrorTextForNode(el.currentView),
    ghost_render_error: renderErrorTextForNode(el.ghostView),
    status_line: String(el.statusLine && el.statusLine.textContent ? el.statusLine.textContent : "").trim(),
    status: primary ? primary.status : "",
    selectable: primary ? Boolean(primary.selectable) : false,
    warning_codes: primary ? primary.warning_codes : [],
    finalization_errors: primary ? primary.finalization_errors : [],
    current_spec: debugCloneValue(getDisplayedCurrentSpec()),
    options: optionPayloads,
  };
}

try {
  window.__VIS_DEBUG_CAPTURE__ = () => debugCaptureSnapshot();
} catch (_) {
  // Ignore global debug exposure failures.
}

const {
  bootstrapAppImpl,
} = createBootstrapHelpers({
  state,
  el,
  api,
  setStatus,
  startSessionDev: startSessionDevImpl,
  startSessionExample: startSessionExampleImpl,
  startSessionUpload: startSessionUploadImpl,
  bindCurrentViewTabs: bindCurrentViewTabsImpl,
  bindCurrentViewExportControls: bindCurrentViewExportControlsImpl,
  bindColumnSelectionControls,
  bindCodePanelControls: bindCodePanelControlsImpl,
  bindActionRowNavigator: bindActionRowNavigatorImpl,
  bindPhaseStepControls: bindPhaseStepControlsImpl,
  bindPhaseKeyboardNavigation,
  bindCardsRowWheelNavigation,
  bindAddMarkControl: bindAddMarkControlImpl,
  bindRecommendationModeControls,
  switchCurrentViewTab,
  refitChartHost,
  scheduleCodePanelHeightSync: scheduleCodePanelHeightSyncImpl,
  bindCodePanelHeightSync: bindCodePanelHeightSyncImpl,
  renderCurrentViewTabs,
  renderColumnSelectionControls,
  renderDatasetTable,
  setGhostPanelTitleForHistoryHover,
  renderActionRowNavigator,
  renderAddMarkControl,
  renderRecommendationModeControls,
  renderTrackTabs,
});

bootstrapAppImpl();

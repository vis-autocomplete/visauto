import {
  DEFAULT_SCHEMA,
  nowIso,
  toToken,
  parseDatasetText,
  profileRowsWithNormalization,
  inferDatasetType,
  seedInitialSpec,
  hashStable,
  normalizeRows,
  loadExampleDatasetRows,
  deepClone,
} from "./dataset_profile_core.js";
import { DEFAULT_HISTORY_CAP, appendHistoryEntry } from "./history_core.js";
import { SessionErrorCodes, requireCondition, sessionError } from "./session_errors.js";
import {
  buildRegressionOverlayTracks,
  containsRegressionTransform,
  isRegressionOverlayOption,
} from "./regression_overlay_core.js";
import { dataNodesEquivalent, extractFacetDescriptor, stripFacetFromViewSpec } from "./spec_utils.js";
import { normalizeMergedAxisTitles } from "../axis_title_merge.js";

const DEFAULT_MARK_IDS = [
  "mark.add.point",
  "mark.add.bar",
  "mark.add.line",
  "mark.add.area",
  "mark.add.tick",
  "mark.add.circle",
  "mark.add.rule",
  "mark.add.arc",
  "mark.add.errorbar",
  "mark.add.boxplot",
];
const NO_SPEC_CHANGE_ERROR_SUMMARY = "Option does not change the current chart and cannot be committed.";

function normalizeMode(raw) {
  return String(raw || "").trim().toLowerCase() === "agent" ? "agent" : "one_step";
}

function markTailToVegaLiteMark(markId) {
  const token = toToken(markId);
  if (!token) return "point";
  const tail = token.split(".").pop();
  return tail || "point";
}

function normalizeMarkId(rawMarkId) {
  const token = toToken(rawMarkId).toLowerCase();
  if (!token) return "";
  if (token.startsWith("mark.add.")) return token;
  return `mark.add.${token}`;
}

function nextId(prefix, existingKeys) {
  let max = 0;
  const keys = Array.isArray(existingKeys) ? existingKeys : [];
  keys.forEach((key) => {
    const token = toToken(key);
    const m = token.match(new RegExp(`^${prefix}_(\\d+)$`));
    if (!m) return;
    const numeric = Number(m[1]);
    if (Number.isInteger(numeric) && numeric > max) max = numeric;
  });
  return `${prefix}_${max + 1}`;
}

function panelTrackSpecs(state, panel) {
  const trackIds = Array.isArray(panel && panel.track_ids) ? panel.track_ids : [];
  const tracks = state && state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks : {};
  return trackIds
    .map((trackId) => {
      const token = toToken(trackId);
      if (!token) return null;
      const track = tracks[token];
      if (!track || typeof track !== "object") return null;
      const spec = track.spec && typeof track.spec === "object" ? deepClone(track.spec) : null;
      if (!spec) return null;
      return [token, spec];
    })
    .filter(Boolean);
}

function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object") return base;
  Object.entries(patch).forEach(([key, value]) => {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      base[key] &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key])
    ) {
      deepMerge(base[key], value);
      return;
    }
    base[key] = deepClone(value);
  });
  return base;
}


function buildPanelSpec(state, panel) {
  const trackSpecs = panelTrackSpecs(state, panel);
  if (trackSpecs.length === 0) return null;
  const schema =
    toToken(state && state.current_spec && state.current_spec.$schema) || DEFAULT_SCHEMA;

  if (trackSpecs.length === 1) {
    return deepClone(trackSpecs[0][1]);
  }

  let sharedData = null;
  let sharedDataValid = true;
  const mergedConfig = {};
  let panelTitle = null;
  let panelWidth = null;
  let panelHeight = null;
  let selectedFacetDescriptor = null;

  trackSpecs.forEach(([, spec]) => {
    if (!sharedData && spec && typeof spec.data === "object") {
      sharedData = deepClone(spec.data);
    } else if (sharedDataValid && spec && typeof spec.data === "object" && !dataNodesEquivalent(spec.data, sharedData)) {
      sharedDataValid = false;
    }
  });
  if (!sharedDataValid) sharedData = null;

  trackSpecs.forEach(([, spec]) => {
    if (spec.config && typeof spec.config === "object") {
      deepMerge(mergedConfig, spec.config);
    }
    if (Object.prototype.hasOwnProperty.call(spec, "title")) panelTitle = deepClone(spec.title);
    if (Object.prototype.hasOwnProperty.call(spec, "width")) panelWidth = deepClone(spec.width);
    if (Object.prototype.hasOwnProperty.call(spec, "height")) panelHeight = deepClone(spec.height);
    if (!selectedFacetDescriptor) {
      selectedFacetDescriptor = extractFacetDescriptor(spec);
    }
  });

  const children = trackSpecs.map(([, spec]) => {
    const child = deepClone(spec);
    delete child.$schema;
    delete child.config;
    delete child.title;
    delete child.width;
    delete child.height;
    if (sharedData && child.data && dataNodesEquivalent(child.data, sharedData)) delete child.data;
    if (selectedFacetDescriptor) {
      return stripFacetFromViewSpec(child);
    }
    return child;
  });

  let panelSpec = null;
  if (selectedFacetDescriptor) {
    panelSpec = {
      $schema: schema,
      facet: deepClone(selectedFacetDescriptor.facet),
      spec: {
        layer: children,
      },
    };
    if (Number.isInteger(selectedFacetDescriptor.columns) && selectedFacetDescriptor.columns > 0) {
      panelSpec.columns = selectedFacetDescriptor.columns;
    }
  } else {
    panelSpec = {
      $schema: schema,
      layer: children,
    };
  }

  if (sharedData) panelSpec.data = sharedData;
  if (Object.keys(mergedConfig).length > 0) panelSpec.config = mergedConfig;
  if (panelTitle !== null) panelSpec.title = panelTitle;
  if (panelWidth !== null) panelSpec.width = panelWidth;
  if (panelHeight !== null) panelSpec.height = panelHeight;
  return normalizeMergedAxisTitles(panelSpec);
}

function composeCurrentSpecFromPanels(state) {
  const session = state && typeof state === "object" ? state : null;
  if (!session) return {};
  const markPanels = Array.isArray(session.mark_panels) ? session.mark_panels : [];
  if (markPanels.length === 0) {
    return deepClone(session.current_spec && typeof session.current_spec === "object" ? session.current_spec : {});
  }

  const schema =
    toToken(session.current_spec && session.current_spec.$schema) || DEFAULT_SCHEMA;
  const panelSpecs = [];
  markPanels.forEach((panel) => {
    const spec = buildPanelSpec(session, panel);
    if (spec && typeof spec === "object") panelSpecs.push(spec);
  });

  if (panelSpecs.length === 0) {
    return deepClone(session.current_spec && typeof session.current_spec === "object" ? session.current_spec : {});
  }
  if (panelSpecs.length === 1) {
    return panelSpecs[0];
  }

  const direction = toToken(session.juxtapose_direction).toLowerCase() === "vconcat" ? "vconcat" : "hconcat";
  const children = panelSpecs.map((item) => {
    const child = deepClone(item);
    delete child.$schema;
    return child;
  });
  return {
    $schema: schema,
    [direction]: children,
    resolve: {
      scale: direction === "vconcat" ? { y: "independent" } : { x: "independent" },
    },
  };
}

function syncSelectedMembersUnion(state) {
  const map = state && state.track_selected_action_members && typeof state.track_selected_action_members === "object"
    ? state.track_selected_action_members
    : {};
  const union = new Set();
  Object.values(map).forEach((members) => {
    if (!Array.isArray(members)) return;
    members.forEach((member) => {
      const token = toToken(member);
      if (!token) return;
      union.add(token);
    });
  });
  state.selected_action_members = Array.from(union.values()).sort();
  state.has_committed_encoding_action = state.selected_action_members.some((member) => member.startsWith("encode.map."));
}

function syncSelectedMarkFromActive(state) {
  const activeTrackId = toToken(state.active_track_id);
  if (!activeTrackId) return;
  const track = state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks[activeTrackId] : null;
  if (!track || typeof track !== "object") return;
  state.selected_mark = toToken(track.selected_mark) || state.selected_mark || null;
}

function ensureArrayUnique(values) {
  const seen = new Set();
  const out = [];
  (Array.isArray(values) ? values : []).forEach((value) => {
    const token = toToken(value);
    if (!token || seen.has(token)) return;
    seen.add(token);
    out.push(token);
  });
  return out;
}

function seedTrackSpec(state, selectedMark, { sourceSpec = null, inheritChannels = null, includeFilter = false } = {}) {
  const schema = toToken(state && state.current_spec && state.current_spec.$schema) || DEFAULT_SCHEMA;
  const next = {
    $schema: schema,
    mark: markTailToVegaLiteMark(selectedMark),
  };
  const currentSpec = state && state.current_spec && typeof state.current_spec === "object" ? state.current_spec : {};
  if (currentSpec.data && typeof currentSpec.data === "object") {
    next.data = deepClone(currentSpec.data);
  }

  const source = sourceSpec && typeof sourceSpec === "object" ? sourceSpec : null;
  if (source && source.encoding && typeof source.encoding === "object") {
    const picked = {};
    const keys = inheritChannels instanceof Set
      ? Array.from(inheritChannels.values())
      : Array.isArray(inheritChannels)
        ? inheritChannels
        : Object.keys(source.encoding);
    keys.forEach((channel) => {
      const key = toToken(channel);
      if (!key) return;
      const def = source.encoding[key];
      if (!def || typeof def !== "object") return;
      picked[key] = deepClone(def);
    });
    if (Object.keys(picked).length > 0) {
      next.encoding = picked;
    }
  }

  if (includeFilter && source && Array.isArray(source.transform)) {
    const filters = source.transform
      .filter((step) => step && typeof step === "object" && Object.prototype.hasOwnProperty.call(step, "filter"))
      .map((step) => deepClone(step));
    if (filters.length > 0) {
      next.transform = filters;
    }
  }
  return next;
}

function defaultSessionState({ sessionId, rows, availableColumns, datasetType, sourceName = "" }) {
  const normalizedRows = normalizeRows(rows);
  const spec = seedInitialSpec(normalizedRows);
  return {
    session_id: sessionId,
    dataset_type: datasetType || "dataset.type.tabular",
    selected_mark: null,
    selected_action_members: [],
    current_spec: spec,
    dataset_rows_preview: deepClone(normalizedRows.slice(0, 200)),
    history_cursor: -1,
    history: [],
    available_columns: deepClone(availableColumns),
    dataset_columns: [],
    selected_columns: [],
    column_selection_applied: false,
    semantic_mode: "authoring",
    created_at: nowIso(),
    root_mark: null,
    root_track_id: null,
    active_track_id: null,
    mark_tracks: {},
    mark_panels: [],
    track_selected_action_members: {},
    juxtapose_direction: "hconcat",
    can_add_mark: true,
    agent_randomness: 0.3,
    agent_saturation_thrd: 0.72,
    agent_max_steps: 4,
    recommendation_mode: "one_step",
    has_committed_encoding_action: false,
    dataset_source_name: toToken(sourceName),
  };
}

function validateDatasetLimits(rows, text, limits) {
  const maxRows = Math.max(1, Number(limits && limits.dataset_limit_rows) || 500000);
  const maxBytes = Math.max(1, Math.floor((Number(limits && limits.dataset_limit_mb) || 50) * 1024 * 1024));
  const rowCount = Array.isArray(rows) ? rows.length : 0;
  requireCondition(rowCount > 0, SessionErrorCodes.INVALID_PAYLOAD, "dataset_rows_required");
  requireCondition(rowCount <= maxRows, SessionErrorCodes.INVALID_PAYLOAD, `dataset_rows_exceeds_limit:${maxRows}`);
  const textBytes = typeof text === "string" ? new TextEncoder().encode(text).byteLength : 0;
  if (textBytes > 0) {
    requireCondition(textBytes <= maxBytes, SessionErrorCodes.INVALID_PAYLOAD, `dataset_size_exceeds_limit_mb:${Math.floor(maxBytes / (1024 * 1024))}`);
  }
}

async function resolveRowsForCreate(payload = {}, limits = {}) {
  const body = payload && typeof payload === "object" ? payload : {};
  const explicitRows = normalizeRows(body.rows);
  if (explicitRows.length > 0) {
    validateDatasetLimits(explicitRows, "", limits);
    return {
      rows: explicitRows,
      source_name: toToken(body.source_name || "rows"),
      source_kind: "rows",
    };
  }

  const localRows = normalizeRows(body.local_dataset_rows);
  if (localRows.length > 0) {
    validateDatasetLimits(localRows, "", limits);
    return {
      rows: localRows,
      source_name: toToken(body.local_dataset_name || body.source_name || "local_rows"),
      source_kind: "local_rows",
    };
  }

  const localText = typeof body.local_dataset_text === "string" ? body.local_dataset_text : "";
  const localName = toToken(body.local_dataset_name || body.filename || body.source_name || "dataset.csv");
  if (localText) {
    const parsed = parseDatasetText(localText, localName);
    validateDatasetLimits(parsed, localText, limits);
    return {
      rows: parsed,
      source_name: localName,
      source_kind: "upload",
    };
  }

  const exampleDataset = toToken(body.example_dataset);
  if (exampleDataset) {
    const rows = await loadExampleDatasetRows(exampleDataset);
    validateDatasetLimits(rows, "", limits);
    return {
      rows,
      source_name: exampleDataset,
      source_kind: "example",
    };
  }

  if (Boolean(body.dev_mode)) {
    const rows = await loadExampleDatasetRows("cars.json");
    validateDatasetLimits(rows, "", limits);
    return {
      rows,
      source_name: "cars.json",
      source_kind: "dev_seed",
    };
  }

  throw sessionError(SessionErrorCodes.INVALID_PAYLOAD, "dataset_payload_required");
}

function buildHistoryEntry(state, {
  committedOptionId = "",
  committedSpec = null,
  summary = "",
  committedMembers = [],
  eventKind = "option_commit",
  stepRefs = [],
  trajectoryId = null,
  trajectoryStepIndex = null,
  trajectoryStepCount = null,
  recommendationModeSnapshot = "one_step",
} = {}) {
  const spec = committedSpec && typeof committedSpec === "object" ? deepClone(committedSpec) : deepClone(state.current_spec || {});
  return {
    history_index: 0,
    committed_option_id: toToken(committedOptionId),
    committed_spec: spec,
    timestamp: nowIso(),
    summary: String(summary || "").trim() || "Committed option",
    group_step_refs: Array.isArray(stepRefs) ? stepRefs.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value >= 0) : [],
    committed_members: ensureArrayUnique(committedMembers),
    event_kind: String(eventKind || "option_commit").trim().toLowerCase() === "mark_selection" ? "mark_selection" : "option_commit",
    active_track_id_snapshot: toToken(state.active_track_id) || null,
    mark_tracks_snapshot: deepClone(state.mark_tracks || {}),
    mark_panels_snapshot: deepClone(state.mark_panels || []),
    track_selected_action_members_snapshot: deepClone(state.track_selected_action_members || {}),
    can_add_mark_snapshot: Boolean(state.can_add_mark),
    juxtapose_direction_snapshot: toToken(state.juxtapose_direction).toLowerCase() === "vconcat" ? "vconcat" : "hconcat",
    trajectory_id: trajectoryId ? String(trajectoryId) : null,
    trajectory_step_index: Number.isInteger(trajectoryStepIndex) ? trajectoryStepIndex : null,
    trajectory_step_count: Number.isInteger(trajectoryStepCount) ? trajectoryStepCount : null,
    recommendation_mode_snapshot: normalizeMode(recommendationModeSnapshot),
  };
}

function localSessionFromStore(store, sessionId = "") {
  requireCondition(store && typeof store === "object", SessionErrorCodes.INVALID_PAYLOAD, "store_missing");
  const session = store.session && typeof store.session === "object" ? store.session : null;
  requireCondition(session, SessionErrorCodes.MISSING_SESSION, "missing_session");
  const token = toToken(sessionId);
  if (token) {
    requireCondition(token === toToken(session.session_id), SessionErrorCodes.MISSING_SESSION, "session_id_mismatch");
  }
  return session;
}

function clearRuntimeCaches(store) {
  if (!store || typeof store !== "object") return;
  const keys = [
    "recommendation_cache",
    "option_cache",
    "option_payload_cache",
    "toggle_dry_run_cache",
    "recommendationCache",
    "optionCache",
    "optionPayloadCache",
    "toggleDryRunCache",
  ];
  keys.forEach((key) => {
    const map = store[key];
    if (map && typeof map.clear === "function") {
      map.clear();
    }
  });
}

function createLocalSessionStore({ historyCap = DEFAULT_HISTORY_CAP, datasetLimitMb = 50, datasetLimitRows = 500000 } = {}) {
  return {
    session: null,
    history_cap: Math.max(1, Number(historyCap) || DEFAULT_HISTORY_CAP),
    dataset_limit_mb: Math.max(1, Number(datasetLimitMb) || 50),
    dataset_limit_rows: Math.max(1, Number(datasetLimitRows) || 500000),
    mark_ids: DEFAULT_MARK_IDS.slice(),
    session_counter: 0,
  };
}

async function createSessionLocal(store, payload = {}) {
  const runtimeStore = store && typeof store === "object" ? store : createLocalSessionStore();
  const resolved = await resolveRowsForCreate(payload, runtimeStore);
  const profiled = profileRowsWithNormalization(resolved.rows);
  const datasetType = inferDatasetType(profiled.available_columns);
  runtimeStore.session_counter = Number(runtimeStore.session_counter || 0) + 1;
  const sessionId = `sess_local_${String(runtimeStore.session_counter).padStart(4, "0")}`;
  const state = defaultSessionState({
    sessionId,
    rows: profiled.normalized_rows,
    availableColumns: profiled.available_columns,
    datasetType,
    sourceName: resolved.source_name,
  });
  runtimeStore.session = state;
  clearRuntimeCaches(runtimeStore);
  return {
    session_id: state.session_id,
    dataset_type: state.dataset_type,
    state: deepClone(state),
  };
}

function selectColumnsLocal(store, { session_id = "", selected_columns = [] } = {}) {
  const state = localSessionFromStore(store, session_id);
  requireCondition(!state.root_track_id, SessionErrorCodes.COLUMN_SELECTION_LOCKED, SessionErrorCodes.COLUMN_SELECTION_LOCKED);
  const availableByName = new Map();
  (Array.isArray(state.available_columns) ? state.available_columns : []).forEach((column) => {
    if (!column || typeof column !== "object") return;
    const name = toToken(column.name);
    if (!name) return;
    availableByName.set(name, column);
  });
  const selected = ensureArrayUnique(selected_columns);
  requireCondition(selected.length > 0, SessionErrorCodes.SELECT_COLUMNS_EMPTY, SessionErrorCodes.SELECT_COLUMNS_EMPTY);
  const unknown = selected.filter((name) => !availableByName.has(name));
  requireCondition(unknown.length === 0, SessionErrorCodes.UNKNOWN_SELECTED_COLUMNS, `${SessionErrorCodes.UNKNOWN_SELECTED_COLUMNS}:${unknown.join(",")}`);

  state.selected_columns = selected;
  state.dataset_columns = selected.map((name) => deepClone(availableByName.get(name)));
  state.dataset_type = inferDatasetType(state.dataset_columns);
  state.column_selection_applied = true;
  clearRuntimeCaches(store);
  return {
    session_id: state.session_id,
    dataset_type: state.dataset_type,
    state: deepClone(state),
  };
}

function setRecommendationModeLocal(store, { session_id = "", mode = "one_step" } = {}) {
  const state = localSessionFromStore(store, session_id);
  state.recommendation_mode = normalizeMode(mode);
  clearRuntimeCaches(store);
  return {
    state: deepClone(state),
  };
}

function buildMarkRecommendations(markIds, { selectedMark = "", phase = "initial" } = {}) {
  const selected = toToken(selectedMark);
  const tokenPhase = toToken(phase).toLowerCase() === "additional" ? "additional" : "initial";
  const base = Array.isArray(markIds) && markIds.length > 0 ? markIds : DEFAULT_MARK_IDS;
  const ranked = base
    .map((id, index) => ({
      id: normalizeMarkId(id),
      score: Number((1 - index * 0.01).toFixed(4)),
      kind: "node",
      members: [normalizeMarkId(id)],
      explain: { prior: Number((1 - index * 0.01).toFixed(4)) },
    }))
    .filter((item) => Boolean(item.id));

  if (tokenPhase === "initial") {
    return ranked.slice(0, 20);
  }

  const additional = ranked.filter((item) => item.id !== selected);
  return additional.slice(0, 20);
}

function recommendMarksLocal(store, { session_id = "", phase = "initial" } = {}) {
  const state = localSessionFromStore(store, session_id);
  requireCondition(Boolean(state.column_selection_applied), SessionErrorCodes.INVALID_PAYLOAD, "column_selection_required");
  const marks = buildMarkRecommendations(store.mark_ids, {
    selectedMark: state.selected_mark,
    phase,
  });
  return {
    marks,
  };
}

function appendMarkSelectionHistory(store, state, selectedMark, summary) {
  const entry = buildHistoryEntry(state, {
    committedOptionId: selectedMark,
    committedSpec: state.current_spec,
    summary,
    committedMembers: [],
    eventKind: "mark_selection",
    recommendationModeSnapshot: "one_step",
  });
  const appended = appendHistoryEntry(state, entry, Number(store.history_cap) || DEFAULT_HISTORY_CAP);
  return deepClone(appended.entry);
}

function selectMarkLocal(store, { session_id = "", selected_mark = "" } = {}) {
  const state = localSessionFromStore(store, session_id);
  requireCondition(Boolean(state.column_selection_applied), SessionErrorCodes.INVALID_PAYLOAD, "column_selection_required");
  requireCondition(!state.root_track_id, SessionErrorCodes.INVALID_PAYLOAD, "initial_mark_already_selected");
  const markId = normalizeMarkId(selected_mark);
  requireCondition(Boolean(markId), SessionErrorCodes.INVALID_PAYLOAD, "selected_mark_required");

  const panelId = "panel_1";
  const trackId = "track_1";
  const trackSpec = seedTrackSpec(state, markId, {
    sourceSpec: state.current_spec,
    inheritChannels: null,
    includeFilter: false,
  });

  state.root_mark = markId;
  state.root_track_id = trackId;
  state.active_track_id = trackId;
  state.selected_mark = markId;
  state.mark_tracks = {
    [trackId]: {
      track_id: trackId,
      panel_id: panelId,
      selected_mark: markId,
      spec: trackSpec,
      auto_generated: false,
      generated_role: null,
      source_track_id: null,
      generated_by_action: null,
      created_at: nowIso(),
    },
  };
  state.mark_panels = [
    {
      panel_id: panelId,
      track_ids: [trackId],
    },
  ];
  state.track_selected_action_members = {
    [trackId]: [],
  };
  state.selected_action_members = [];
  state.has_committed_encoding_action = false;
  state.can_add_mark = false;
  state.current_spec = composeCurrentSpecFromPanels(state);
  clearRuntimeCaches(store);

  const markToken = markId.split(".").pop() || "mark";
  const historyEntry = appendMarkSelectionHistory(store, state, markId, `Added mark ${markToken} (initial)`);
  return {
    state: deepClone(state),
    history_entry: historyEntry,
  };
}

function addMarkLocal(store, {
  session_id = "",
  selected_mark = "",
  compose_mode = "layer",
  juxtapose_direction = "hconcat",
} = {}) {
  const state = localSessionFromStore(store, session_id);
  requireCondition(Boolean(state.root_track_id), SessionErrorCodes.ROOT_MARK_MISSING, SessionErrorCodes.ROOT_MARK_MISSING);
  requireCondition(Boolean(state.can_add_mark), SessionErrorCodes.ADD_MARK_DISABLED, SessionErrorCodes.ADD_MARK_DISABLED);

  const markId = normalizeMarkId(selected_mark);
  requireCondition(Boolean(markId), SessionErrorCodes.INVALID_PAYLOAD, "selected_mark_required");

  const mode = String(compose_mode || "layer").trim().toLowerCase() === "juxtapose" ? "juxtapose" : "layer";
  const direction = String(juxtapose_direction || "hconcat").trim().toLowerCase() === "vconcat" ? "vconcat" : "hconcat";

  const trackId = nextId("track", Object.keys(state.mark_tracks || {}));
  let panelId = "";
  if (mode === "layer") {
    const activeTrackId = toToken(state.active_track_id);
    const activeTrack = activeTrackId ? state.mark_tracks[activeTrackId] : null;
    panelId = toToken(activeTrack && activeTrack.panel_id);
    if (!panelId && Array.isArray(state.mark_panels) && state.mark_panels[0]) {
      panelId = toToken(state.mark_panels[0].panel_id);
    }
    if (!panelId) {
      panelId = nextId("panel", (state.mark_panels || []).map((item) => toToken(item.panel_id)));
      state.mark_panels.push({ panel_id: panelId, track_ids: [] });
    }
    const panel = (state.mark_panels || []).find((item) => toToken(item && item.panel_id) === panelId);
    if (!panel) {
      state.mark_panels.push({ panel_id: panelId, track_ids: [trackId] });
    } else {
      if (!Array.isArray(panel.track_ids)) panel.track_ids = [];
      panel.track_ids.push(trackId);
    }
  } else {
    panelId = nextId("panel", (state.mark_panels || []).map((item) => toToken(item.panel_id)));
    state.mark_panels.push({ panel_id: panelId, track_ids: [trackId] });
    state.juxtapose_direction = direction;
  }

  const activeTrack = state.mark_tracks && state.mark_tracks[toToken(state.active_track_id)]
    ? state.mark_tracks[toToken(state.active_track_id)]
    : null;
  const rootTrack = state.root_track_id && state.mark_tracks && state.mark_tracks[state.root_track_id]
    ? state.mark_tracks[state.root_track_id]
    : null;

  const sourceSpec = mode === "layer"
    ? (activeTrack && activeTrack.spec && typeof activeTrack.spec === "object" ? activeTrack.spec : rootTrack && rootTrack.spec)
    : (rootTrack && rootTrack.spec);

  let inheritChannels = null;
  if (mode === "juxtapose") {
    inheritChannels = direction === "vconcat" ? ["x"] : ["y"];
  }

  const trackSpec = seedTrackSpec(state, markId, {
    sourceSpec: sourceSpec && typeof sourceSpec === "object" ? sourceSpec : state.current_spec,
    inheritChannels,
    includeFilter: mode === "layer",
  });

  state.mark_tracks[trackId] = {
    track_id: trackId,
    panel_id: panelId,
    selected_mark: markId,
    spec: trackSpec,
    auto_generated: false,
    generated_role: null,
    source_track_id: null,
    generated_by_action: null,
    created_at: nowIso(),
  };
  state.track_selected_action_members[trackId] = [];
  state.active_track_id = trackId;
  state.selected_mark = markId;
  state.current_spec = composeCurrentSpecFromPanels(state);
  clearRuntimeCaches(store);

  const markToken = markId.split(".").pop() || "mark";
  const summary = mode === "juxtapose"
    ? `Added mark ${markToken} (juxtapose:${direction})`
    : `Added mark ${markToken} (layer)`;
  const historyEntry = appendMarkSelectionHistory(store, state, markId, summary);

  return {
    state: deepClone(state),
    history_entry: historyEntry,
  };
}

function setActiveTrackLocal(store, { session_id = "", track_id = "" } = {}) {
  const state = localSessionFromStore(store, session_id);
  const trackId = toToken(track_id);
  requireCondition(Boolean(trackId), SessionErrorCodes.INVALID_PAYLOAD, "track_id_required");
  const track = state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks[trackId] : null;
  requireCondition(Boolean(track), SessionErrorCodes.UNKNOWN_TRACK, `${SessionErrorCodes.UNKNOWN_TRACK}:${trackId}`);
  state.active_track_id = trackId;
  syncSelectedMarkFromActive(state);
  state.current_spec = composeCurrentSpecFromPanels(state);
  clearRuntimeCaches(store);
  return {
    state: deepClone(state),
  };
}

function buildSyncResult(mode = "not_sync") {
  const token = String(mode || "").trim().toLowerCase() === "sync" ? "sync" : "not_sync";
  return {
    mode: token,
    sync_kind: "none",
    synced_track_ids: [],
    skipped_track_ids: [],
    synced_channels: [],
    eligible_track_ids: [],
    skipped_reasons_by_track: {},
  };
}

function upsertRegressionOverlayTracks(state, {
  sourceTrackId,
  sourceSpec,
  ciBandSpec,
  lineSpec,
  generatedByAction = "transform.apply.regression",
} = {}) {
  const sourceToken = toToken(sourceTrackId);
  if (!sourceToken) return { bandTrackId: "", lineTrackId: "" };
  const sourceTrack = state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks[sourceToken] : null;
  if (!sourceTrack) return { bandTrackId: "", lineTrackId: "" };
  const panelId = toToken(sourceTrack.panel_id);
  const panels = Array.isArray(state.mark_panels) ? state.mark_panels : [];
  const panel = panels.find((item) => toToken(item && item.panel_id) === panelId) || null;
  if (!panel) return { bandTrackId: "", lineTrackId: "" };

  sourceTrack.spec = deepClone(sourceSpec);

  let bandTrackId = "";
  let lineTrackId = "";
  const trackIds = Array.isArray(panel.track_ids) ? panel.track_ids.map((item) => toToken(item)).filter(Boolean) : [];
  trackIds.forEach((trackId) => {
    const track = state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks[trackId] : null;
    if (!track || !track.auto_generated) return;
    if (toToken(track.source_track_id) !== sourceToken) return;
    if (toToken(track.generated_by_action) !== generatedByAction) return;
    const role = toToken(track.generated_role);
    if (role === "regression_ci_band") bandTrackId = trackId;
    if (role === "regression_line") lineTrackId = trackId;
  });

  if (!bandTrackId) {
    bandTrackId = nextId("track", Object.keys(state.mark_tracks || {}));
    state.mark_tracks[bandTrackId] = {
      track_id: bandTrackId,
      panel_id: panelId,
      selected_mark: "mark.add.errorband",
      spec: deepClone(ciBandSpec),
      auto_generated: true,
      generated_role: "regression_ci_band",
      source_track_id: sourceToken,
      generated_by_action: generatedByAction,
      created_at: nowIso(),
    };
  } else {
    Object.assign(state.mark_tracks[bandTrackId], {
      panel_id: panelId,
      selected_mark: "mark.add.errorband",
      spec: deepClone(ciBandSpec),
      auto_generated: true,
      generated_role: "regression_ci_band",
      source_track_id: sourceToken,
      generated_by_action: generatedByAction,
    });
  }

  if (!lineTrackId) {
    lineTrackId = nextId("track", Object.keys(state.mark_tracks || {}));
    state.mark_tracks[lineTrackId] = {
      track_id: lineTrackId,
      panel_id: panelId,
      selected_mark: "mark.add.line",
      spec: deepClone(lineSpec),
      auto_generated: true,
      generated_role: "regression_line",
      source_track_id: sourceToken,
      generated_by_action: generatedByAction,
      created_at: nowIso(),
    };
  } else {
    Object.assign(state.mark_tracks[lineTrackId], {
      panel_id: panelId,
      selected_mark: "mark.add.line",
      spec: deepClone(lineSpec),
      auto_generated: true,
      generated_role: "regression_line",
      source_track_id: sourceToken,
      generated_by_action: generatedByAction,
    });
  }

  const orderedTrackIds = trackIds.filter((trackId) => trackId && trackId !== bandTrackId && trackId !== lineTrackId);
  if (!orderedTrackIds.includes(sourceToken)) orderedTrackIds.push(sourceToken);
  const sourceIndex = orderedTrackIds.indexOf(sourceToken);
  orderedTrackIds.splice(sourceIndex + 1, 0, bandTrackId, lineTrackId);
  panel.track_ids = orderedTrackIds;

  if (!state.track_selected_action_members || typeof state.track_selected_action_members !== "object") {
    state.track_selected_action_members = {};
  }
  state.track_selected_action_members[sourceToken] = ensureArrayUnique(state.track_selected_action_members[sourceToken]);
  state.track_selected_action_members[bandTrackId] = ensureArrayUnique(state.track_selected_action_members[bandTrackId]);
  state.track_selected_action_members[lineTrackId] = ensureArrayUnique(state.track_selected_action_members[lineTrackId]);
  state.active_track_id = lineTrackId;
  syncSelectedMarkFromActive(state);
  return { bandTrackId, lineTrackId };
}

function enabledMembersFromPayload(payload) {
  const members = ensureArrayUnique(payload && payload.members);
  const disabled = new Set(
    (Array.isArray(payload && payload.disabled_step_indices) ? payload.disabled_step_indices : [])
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value >= 0)
  );
  if (members.length === 0) return [];
  if (disabled.size === 0) return members;
  return members.filter((_, index) => !disabled.has(index));
}

function trackSpecHash(state, trackId) {
  const track = state && state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks[toToken(trackId)] : null;
  const spec = track && typeof track === "object" && track.spec && typeof track.spec === "object" ? track.spec : null;
  if (!spec) return "";
  return hashStable(spec);
}

function validateOptionLocal(store, payload = {}) {
  const state = localSessionFromStore(store, payload.session_id || "");
  const option = payload && payload.option && typeof payload.option === "object" ? deepClone(payload.option) : null;
  requireCondition(option, SessionErrorCodes.INVALID_PAYLOAD, "option_payload_required");

  const pending = Array.isArray(option.pending_inputs) ? option.pending_inputs : [];
  const unresolved = pending.filter((item) => item && typeof item === "object" && item.required && String(item.status || "") !== "selected");
  const validity = option.validity && typeof option.validity === "object" ? option.validity : {};
  const validityOk = Boolean(validity.is_valid);

  const targetTrackId = toToken(option.target_track_id || state.active_track_id);
  const currentHash = trackSpecHash(state, targetTrackId);
  const finalSpec = option.final_spec && typeof option.final_spec === "object" ? option.final_spec : {};
  const finalHash = hashStable(finalSpec);
  const noSpecChange = Boolean(currentHash) && currentHash === finalHash;

  option.warning_codes = Array.isArray(option.warning_codes)
    ? option.warning_codes.map((item) => toToken(item)).filter(Boolean)
    : [];
  option.finalization_errors = Array.isArray(option.finalization_errors)
    ? option.finalization_errors.map((item) => toToken(item)).filter(Boolean)
    : [];

  if (noSpecChange) {
    if (!option.warning_codes.includes("no_spec_change")) option.warning_codes.push("no_spec_change");
    if (!option.finalization_errors.includes("no_spec_change_no_commit")) option.finalization_errors.push("no_spec_change_no_commit");
    if (!toToken(option.error_summary)) {
      option.error_summary = NO_SPEC_CHANGE_ERROR_SUMMARY;
    }
  } else {
    option.warning_codes = option.warning_codes.filter((code) => code !== "no_spec_change");
    option.finalization_errors = option.finalization_errors.filter((code) => code !== "no_spec_change_no_commit");
    if (toToken(option.error_summary) === NO_SPEC_CHANGE_ERROR_SUMMARY) {
      option.error_summary = null;
    }
  }

  option.selectable = Boolean(validityOk && unresolved.length === 0 && !noSpecChange);
  if (!validityOk || noSpecChange) {
    option.status = "failed";
  } else if (unresolved.length > 0) {
    option.status = "needs_input";
  } else if (String(option.status || "").trim().toLowerCase() === "fallback") {
    option.status = "fallback";
  } else {
    option.status = "ready";
  }

  return {
    option,
  };
}

function commitOptionLocal(store, payload = {}) {
  const state = localSessionFromStore(store, payload.session_id || "");
  const optionPayload = payload && payload.option_payload && typeof payload.option_payload === "object"
    ? payload.option_payload
    : null;
  requireCondition(optionPayload, SessionErrorCodes.INVALID_PAYLOAD, "option_payload_required");

  const targetTrackId = toToken(optionPayload.target_track_id || state.active_track_id);
  requireCondition(Boolean(targetTrackId), SessionErrorCodes.UNKNOWN_TRACK, SessionErrorCodes.UNKNOWN_TRACK);
  const targetTrack = state.mark_tracks && typeof state.mark_tracks === "object" ? state.mark_tracks[targetTrackId] : null;
  requireCondition(Boolean(targetTrack), SessionErrorCodes.UNKNOWN_TRACK, `${SessionErrorCodes.UNKNOWN_TRACK}:${targetTrackId}`);

  const currentHash = trackSpecHash(state, targetTrackId);
  const baseHash = toToken(optionPayload.base_spec_hash);
  const forceCurrentFinal = Boolean(payload.force_current_final);
  if (baseHash && currentHash && baseHash !== currentHash && !forceCurrentFinal) {
    throw sessionError(SessionErrorCodes.STALE_OPTION, SessionErrorCodes.STALE_OPTION);
  }

  const finalSpec = optionPayload.final_spec && typeof optionPayload.final_spec === "object"
    ? deepClone(optionPayload.final_spec)
    : null;
  requireCondition(Boolean(finalSpec), SessionErrorCodes.INVALID_PAYLOAD, "option_final_spec_required");

  const enabledMembers = enabledMembersFromPayload(optionPayload);
  const regressionCommit =
    enabledMembers.includes("transform.apply.regression") &&
    isRegressionOverlayOption(optionPayload) &&
    containsRegressionTransform(finalSpec);

  if (regressionCommit) {
    const sourceSpec =
      optionPayload.regression_overlay_source_spec && typeof optionPayload.regression_overlay_source_spec === "object"
        ? deepClone(optionPayload.regression_overlay_source_spec)
        : deepClone(targetTrack.spec && typeof targetTrack.spec === "object" ? targetTrack.spec : finalSpec);
    const overlay = buildRegressionOverlayTracks({
      sourceTrackSpec: sourceSpec,
      regressionResolvedSpec: finalSpec,
      datasetColumns: Array.isArray(state.dataset_columns) ? state.dataset_columns : [],
    });
    requireCondition(Boolean(overlay), SessionErrorCodes.INVALID_PAYLOAD, "regression_overlay_build_failed");
    upsertRegressionOverlayTracks(state, {
      sourceTrackId: targetTrackId,
      sourceSpec: overlay.source_preserved_spec,
      ciBandSpec: overlay.ci_band_spec,
      lineSpec: overlay.line_spec,
      generatedByAction: "transform.apply.regression",
    });
  } else {
    targetTrack.spec = finalSpec;
    state.active_track_id = targetTrackId;
    syncSelectedMarkFromActive(state);
  }

  if (!state.track_selected_action_members || typeof state.track_selected_action_members !== "object") {
    state.track_selected_action_members = {};
  }
  const existingTrackMembers = ensureArrayUnique(state.track_selected_action_members[targetTrackId]);
  state.track_selected_action_members[targetTrackId] = ensureArrayUnique([...existingTrackMembers, ...enabledMembers]);
  syncSelectedMembersUnion(state);

  if (enabledMembers.some((member) => !member.startsWith("mark.add."))) {
    state.can_add_mark = true;
  }

  state.current_spec = composeCurrentSpecFromPanels(state);

  const summaryMembers = enabledMembers.length > 0 ? enabledMembers.join(", ") : toToken(optionPayload.option_id) || "option";
  const historyEntry = buildHistoryEntry(state, {
    committedOptionId: optionPayload.option_id,
    committedSpec: state.current_spec,
    summary: `Committed ${summaryMembers}`,
    committedMembers: enabledMembers,
    eventKind: "option_commit",
    recommendationModeSnapshot: optionPayload.planning_mode || state.recommendation_mode,
  });
  const appended = appendHistoryEntry(state, historyEntry, Number(store.history_cap) || DEFAULT_HISTORY_CAP);

  state.recommendation_mode = normalizeMode(optionPayload.planning_mode) === "agent" ? "one_step" : normalizeMode(state.recommendation_mode);
  clearRuntimeCaches(store);

  return {
    state: deepClone(state),
    history_entry: deepClone(appended.entry),
    history_entries: [deepClone(appended.entry)],
    sync_result: buildSyncResult(payload.layer_sync_mode),
  };
}

function jumpHistoryLocal(store, { session_id = "", history_index = -1 } = {}) {
  const state = localSessionFromStore(store, session_id);
  const index = Number(history_index);
  requireCondition(Number.isInteger(index), SessionErrorCodes.INVALID_HISTORY_INDEX, SessionErrorCodes.INVALID_HISTORY_INDEX);
  requireCondition(index >= 0 && index < (Array.isArray(state.history) ? state.history.length : 0), SessionErrorCodes.INVALID_HISTORY_INDEX, SessionErrorCodes.INVALID_HISTORY_INDEX);

  const entry = state.history[index];
  requireCondition(entry && typeof entry === "object", SessionErrorCodes.INVALID_HISTORY_INDEX, SessionErrorCodes.INVALID_HISTORY_INDEX);

  state.history_cursor = index;
  state.current_spec = deepClone(entry.committed_spec && typeof entry.committed_spec === "object" ? entry.committed_spec : state.current_spec);

  if (entry.mark_tracks_snapshot && typeof entry.mark_tracks_snapshot === "object") {
    state.mark_tracks = deepClone(entry.mark_tracks_snapshot);
  }
  if (Array.isArray(entry.mark_panels_snapshot)) {
    state.mark_panels = deepClone(entry.mark_panels_snapshot);
  }
  if (entry.track_selected_action_members_snapshot && typeof entry.track_selected_action_members_snapshot === "object") {
    state.track_selected_action_members = deepClone(entry.track_selected_action_members_snapshot);
  }
  if (entry.active_track_id_snapshot !== undefined) {
    state.active_track_id = toToken(entry.active_track_id_snapshot) || state.active_track_id;
  }
  if (entry.juxtapose_direction_snapshot) {
    state.juxtapose_direction = toToken(entry.juxtapose_direction_snapshot).toLowerCase() === "vconcat" ? "vconcat" : "hconcat";
  }
  if (entry.can_add_mark_snapshot !== undefined && entry.can_add_mark_snapshot !== null) {
    state.can_add_mark = Boolean(entry.can_add_mark_snapshot);
  }

  syncSelectedMembersUnion(state);
  syncSelectedMarkFromActive(state);
  state.current_spec = composeCurrentSpecFromPanels(state);
  clearRuntimeCaches(store);

  return {
    state: deepClone(state),
  };
}

function getStateLocal(store, { session_id = "" } = {}) {
  const state = localSessionFromStore(store, session_id);
  return {
    state: deepClone(state),
  };
}

function exportSnapshotLocal(store, payload = {}) {
  const state = localSessionFromStore(store, payload.session_id || "");
  return {
    schema_version: "ClientSessionSnapshotV1",
    runtime_contract_version: toToken(payload.runtime_contract_version) || "",
    exported_at: nowIso(),
    dataset: {
      source_name: toToken(state.dataset_source_name),
      dataset_type: toToken(state.dataset_type),
      rows: deepClone((state.current_spec && state.current_spec.data && Array.isArray(state.current_spec.data.values))
        ? state.current_spec.data.values
        : []),
      rows_hash: hashStable((state.current_spec && state.current_spec.data && Array.isArray(state.current_spec.data.values))
        ? state.current_spec.data.values
        : []),
    },
    session_state: deepClone(state),
    runtime_cache: {
      recommendation_cache_keys: [],
      option_cache_keys: [],
    },
    history_compaction: {
      cap: Number(store.history_cap) || DEFAULT_HISTORY_CAP,
      count: Array.isArray(state.history) ? state.history.length : 0,
    },
  };
}

function importSnapshotLocal(store, payload = {}) {
  const snapshot = payload && payload.snapshot && typeof payload.snapshot === "object" ? payload.snapshot : payload;
  requireCondition(snapshot && typeof snapshot === "object", SessionErrorCodes.INVALID_PAYLOAD, "snapshot_required");
  const sessionState = snapshot.session_state && typeof snapshot.session_state === "object" ? snapshot.session_state : null;
  requireCondition(sessionState, SessionErrorCodes.INVALID_PAYLOAD, "snapshot_session_state_required");
  requireCondition(Boolean(toToken(sessionState.session_id)), SessionErrorCodes.INVALID_PAYLOAD, "snapshot_session_id_required");

  store.session = deepClone(sessionState);
  if (!Array.isArray(store.session.history)) {
    store.session.history = [];
  }
  if (!Number.isInteger(Number(store.session.history_cursor))) {
    store.session.history_cursor = Math.max(-1, store.session.history.length - 1);
  }
  syncSelectedMembersUnion(store.session);
  syncSelectedMarkFromActive(store.session);
  store.session.current_spec = composeCurrentSpecFromPanels(store.session);
  clearRuntimeCaches(store);

  return {
    session_id: store.session.session_id,
    dataset_type: store.session.dataset_type,
    state: deepClone(store.session),
  };
}

function buildDebugSnapshot(store, payload = {}) {
  const state = localSessionFromStore(store, payload.session_id || "");
  return {
    state: deepClone(state),
    recommended: null,
    options: [],
    recommended_by_scope: {},
    options_by_scope: {},
    metrics: {},
  };
}

export {
  createLocalSessionStore,
  clearRuntimeCaches,
  createSessionLocal,
  selectColumnsLocal,
  setRecommendationModeLocal,
  recommendMarksLocal,
  selectMarkLocal,
  addMarkLocal,
  setActiveTrackLocal,
  validateOptionLocal,
  commitOptionLocal,
  jumpHistoryLocal,
  getStateLocal,
  exportSnapshotLocal,
  importSnapshotLocal,
  buildDebugSnapshot,
  composeCurrentSpecFromPanels,
};

import { buildGraphIndex } from "./graph_index.js";
import { materializeOptionsRuntime } from "./client_runtime/materialize_core.js";
import { recommendNextRuntime } from "./client_runtime/recommender_core.js";
import {
  addMarkLocal,
  buildDebugSnapshot,
  clearRuntimeCaches,
  commitOptionLocal,
  createLocalSessionStore,
  createSessionLocal,
  exportSnapshotLocal,
  getStateLocal,
  importSnapshotLocal,
  jumpHistoryLocal,
  recommendMarksLocal,
  selectColumnsLocal,
  selectMarkLocal,
  setActiveTrackLocal,
  setRecommendationModeLocal,
  validateOptionLocal,
} from "./client_runtime/session_state_core.js";

export { buildGraphIndex };

export const RUNTIME_WORKER_ENTRY = "./client_runtime/runtime_worker.js";

function payloadObject(value) {
  return value && typeof value === "object" ? value : {};
}

function aliasMapsFrom(contractPayload) {
  return payloadObject(contractPayload).action_alias_maps || {};
}

function policyConstantsFrom(contractPayload) {
  return payloadObject(contractPayload).policy_constants || {};
}

function recommenderConstantsFrom(contractPayload) {
  return payloadObject(contractPayload).recommender_constants || {};
}

function graphDataFrom(contractPayload, graphData) {
  if (graphData && typeof graphData === "object") return graphData;
  const payload = payloadObject(contractPayload);
  return payload.graph_data && typeof payload.graph_data === "object" ? payload.graph_data : {};
}

function createRuntimeStore(policy = {}) {
  const store = createLocalSessionStore({
    historyCap: policy.history_cap,
    datasetLimitMb: policy.dataset_limit_mb,
    datasetLimitRows: policy.dataset_limit_rows,
  });
  store.optionCache = new Map();
  store.optionPayloadCache = new Map();
  store.recommendationCache = new Map();
  store.toggleDryRunCache = new Map();
  return store;
}

function unsupported(command, reason = "command_not_supported_by_embedded_handler") {
  return {
    unsupported: true,
    command: String(command || ""),
    reason: String(reason || "unsupported"),
  };
}

function rememberRecommendation(store, payload = {}) {
  const contextKey = String(payload.context_key || "").trim();
  if (!contextKey) return unsupported("remember_recommendation", "missing_context_key");
  const recommendation = payload.recommendation && typeof payload.recommendation === "object" ? payload.recommendation : null;
  if (!recommendation) return unsupported("remember_recommendation", "missing_recommendation");
  store.recommendationCache.set(contextKey, recommendation);
  return { cached: true, context_key: contextKey };
}

function rememberGenerateOptions(store, payload = {}) {
  const contextKey = String(payload.context_key || "").trim();
  if (!contextKey) return unsupported("remember_generate_options", "missing_context_key");
  const optionIds = Array.isArray(payload.option_ids) ? payload.option_ids : [];
  store.optionCache.set(contextKey, {
    option_ids: optionIds.map((id) => String(id || "")).filter(Boolean),
    recommendation_scope: String(payload.recommendation_scope || "both"),
  });
  return { cached: true, context_key: contextKey };
}

function rememberOptionsPayload(store, payload = {}) {
  const contextKey = String(payload.context_key || "").trim();
  if (!contextKey) return unsupported("remember_options_payload", "missing_context_key");
  const options = Array.isArray(payload.options) ? payload.options : [];
  store.optionPayloadCache.set(contextKey, {
    option_ids: options.map((option) => String(option && option.option_id ? option.option_id : "")).filter(Boolean),
    options,
    recommendation_scope: String(payload.recommendation_scope || "both"),
  });
  return { cached: true, context_key: contextKey, option_count: options.length };
}

function getOptionsPayload(store, payload = {}) {
  const contextKey = String(payload.context_key || "").trim();
  if (!contextKey) return unsupported("get_options_payload", "missing_context_key");
  const cached = store.optionPayloadCache.get(contextKey);
  if (!cached) return unsupported("get_options_payload", "no_cached_options_payload");
  return cached;
}

export function recommendNext(context = {}, graphIndex = {}, contractPayload = {}) {
  return recommendNextRuntime({
    context,
    graphIndex,
    aliasMaps: aliasMapsFrom(contractPayload),
    policyConstants: policyConstantsFrom(contractPayload),
    recommenderConstants: recommenderConstantsFrom(contractPayload),
  });
}

export function materializeOptions(recommendation, context = {}, contractPayload = {}) {
  return materializeOptionsRuntime({
    recommendation,
    context,
    aliasMaps: aliasMapsFrom(contractPayload),
  });
}

export function createSessionStore(policy = {}) {
  return createRuntimeStore(policy);
}

export function createRuntimeWorkerHandler(contractPayload = {}, graphData = null) {
  let bootstrapPayload = {
    ...payloadObject(contractPayload),
    graph_data: graphDataFrom(contractPayload, graphData),
  };
  let graphIndex = buildGraphIndex(bootstrapPayload.graph_data);
  const store = createRuntimeStore(policyConstantsFrom(bootstrapPayload));
  let bootstrapped = false;

  return async function runtimeWorkerHandler(commandOrMessage, payloadArg = {}) {
    const message =
      commandOrMessage && typeof commandOrMessage === "object"
        ? commandOrMessage
        : { cmd: commandOrMessage, payload: payloadArg };
    const cmd = String(message.cmd || message.command || "").trim();
    const payload = message.payload && typeof message.payload === "object" ? message.payload : {};

    if (cmd === "bootstrap") {
      bootstrapPayload = {
        ...payloadObject(bootstrapPayload),
        ...payloadObject(payload),
        graph_data: graphDataFrom(payload, payload.graph_data || bootstrapPayload.graph_data),
      };
      graphIndex = buildGraphIndex(bootstrapPayload.graph_data);
      clearRuntimeCaches(store);
      bootstrapped = true;
      return {
        ready: true,
        runtime_contract_version: String(bootstrapPayload.runtime_contract_version || ""),
        graph_node_count: Number(graphIndex.node_count || 0),
        graph_edge_count: Number(graphIndex.edge_count || 0),
        history_cap: Number(store.history_cap || 200),
        dataset_limit_mb: Number(store.dataset_limit_mb || 50),
        dataset_limit_rows: Number(store.dataset_limit_rows || 500000),
      };
    }

    if (cmd === "health") {
      return {
        ready: bootstrapped,
        runtime_contract_version: String(bootstrapPayload.runtime_contract_version || ""),
        has_local_session: Boolean(store.session),
      };
    }

    if (cmd === "recommend_next") {
      const runtimeContext = payload.runtime_context && typeof payload.runtime_context === "object" ? payload.runtime_context : payload;
      return recommendNext(
        {
          ...runtimeContext,
          recommendation_scope: String(payload.recommendation_scope || runtimeContext.recommendation_scope || "both"),
        },
        graphIndex,
        bootstrapPayload
      );
    }

    if (cmd === "generate_options") {
      const runtimeContext = payload.runtime_context && typeof payload.runtime_context === "object" ? payload.runtime_context : {};
      const recommendation =
        payload.recommendation && typeof payload.recommendation === "object"
          ? payload.recommendation
          : store.recommendationCache.get(String(payload.context_key || "").trim()) || null;
      return materializeOptions(
        recommendation,
        {
          ...runtimeContext,
          recommendation_scope: String(payload.recommendation_scope || runtimeContext.recommendation_scope || "both"),
        },
        bootstrapPayload
      );
    }

    if (cmd === "create_session_local") return createSessionLocal(store, payload);
    if (cmd === "select_columns_local") return selectColumnsLocal(store, payload);
    if (cmd === "set_recommendation_mode_local") return setRecommendationModeLocal(store, payload);
    if (cmd === "recommend_marks_local") return recommendMarksLocal(store, payload);
    if (cmd === "select_mark_local") return selectMarkLocal(store, payload);
    if (cmd === "add_mark_local") return addMarkLocal(store, payload);
    if (cmd === "set_active_track_local") return setActiveTrackLocal(store, payload);
    if (cmd === "validate_option_local") return validateOptionLocal(store, payload);
    if (cmd === "commit_option_local") return commitOptionLocal(store, payload);
    if (cmd === "jump_history_local") return jumpHistoryLocal(store, payload);
    if (cmd === "get_state") return getStateLocal(store, payload);
    if (cmd === "debug_state") return buildDebugSnapshot(store, payload);
    if (cmd === "export_snapshot") {
      return exportSnapshotLocal(store, {
        ...payload,
        runtime_contract_version: String(bootstrapPayload.runtime_contract_version || ""),
      });
    }
    if (cmd === "import_snapshot") return importSnapshotLocal(store, payload);

    if (cmd === "remember_recommendation") return rememberRecommendation(store, payload);
    if (cmd === "remember_generate_options") return rememberGenerateOptions(store, payload);
    if (cmd === "remember_options_payload") return rememberOptionsPayload(store, payload);
    if (cmd === "get_options_payload") return getOptionsPayload(store, payload);

    return unsupported(cmd, "use_runtime_worker_entry_for_full_preview_resolution");
  };
}

const KNOWN_FEATURE_FLAGS = [
  "preview",
  "resolve",
  "recommender",
  "generate",
  "agent",
  "commit_local",
];

function allFlagsEnabled() {
  const out = {};
  KNOWN_FEATURE_FLAGS.forEach((feature) => {
    out[feature] = true;
  });
  return out;
}

export function createClientRuntimeBridgeHelpers({ state, api, setStatus }) {
  let worker = null;
  let requestSeq = 0;
  const pendingById = new Map();

  function isWorkerAvailable() {
    return typeof Worker === "function";
  }

  function isWorkerInstance(value) {
    return isWorkerAvailable() && value instanceof Worker;
  }

  function ensureState() {
    if (!state.clientRuntime || typeof state.clientRuntime !== "object") {
      state.clientRuntime = {};
    }
    if (!state.clientRuntime.flags || typeof state.clientRuntime.flags !== "object") {
      state.clientRuntime.flags = allFlagsEnabled();
    }
    if (!state.clientRuntime.fallback_counts || typeof state.clientRuntime.fallback_counts !== "object") {
      state.clientRuntime.fallback_counts = {};
    }
  }

  function loadClientRuntimeFlagsImpl() {
    ensureState();
    const flags = allFlagsEnabled();
    state.clientRuntime.flags = flags;
    return flags;
  }

  function shouldUseClientRuntimeFeatureImpl(feature) {
    ensureState();
    const token = String(feature || "").trim().toLowerCase();
    if (!token) return false;
    return Boolean(state.clientRuntime.flags && state.clientRuntime.flags[token]);
  }

  function bumpFallbackCountImpl(feature, reason = "") {
    ensureState();
    const key = `${String(feature || "unknown").trim().toLowerCase()}::${String(reason || "").trim().toLowerCase() || "unknown"}`;
    state.clientRuntime.fallback_counts[key] = Number(state.clientRuntime.fallback_counts[key] || 0) + 1;
  }

  function ensureWorkerImpl() {
    if (isWorkerInstance(worker)) return worker;
    if (!isWorkerAvailable()) {
      bumpFallbackCountImpl("worker", "unavailable");
      const message = "Client runtime worker is unavailable in this browser.";
      if (typeof setStatus === "function") setStatus(message);
      throw new Error("client_runtime_worker_unavailable");
    }
    try {
      worker = new Worker(new URL("../vendor/recommendation-engine/client_runtime/runtime_worker.js", import.meta.url).href, { type: "module" });
    } catch (err) {
      bumpFallbackCountImpl("worker", "create_failed");
      if (typeof setStatus === "function") {
        setStatus(`Client runtime worker unavailable: ${String(err && err.message ? err.message : err)}`);
      }
      throw new Error(`client_runtime_worker_create_failed:${String(err && err.message ? err.message : err)}`);
    }
    worker.addEventListener("message", (event) => {
      const data = event && event.data && typeof event.data === "object" ? event.data : {};
      const id = Number(data.id || 0);
      if (!pendingById.has(id)) return;
      const handlers = pendingById.get(id);
      pendingById.delete(id);
      if (data.ok) {
        handlers.resolve(data.result);
      } else {
        handlers.reject(new Error(String(data.error || "worker_error")));
      }
    });
    worker.addEventListener("error", (event) => {
      const message = String(event && event.message ? event.message : "runtime_worker_error");
      bumpFallbackCountImpl("worker", "runtime_error");
      pendingById.forEach((handlers) => handlers.reject(new Error(message)));
      pendingById.clear();
    });
    return worker;
  }

  function callWorkerImpl(cmd, payload = {}, timeoutMs = 8000) {
    let targetWorker = null;
    try {
      targetWorker = ensureWorkerImpl();
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err || "client_runtime_worker_unavailable")));
    }
    requestSeq += 1;
    const id = requestSeq;
    return new Promise((resolve, reject) => {
      const timeoutHandle = window.setTimeout(() => {
        if (!pendingById.has(id)) return;
        pendingById.delete(id);
        reject(new Error(`client_runtime_worker_timeout:${String(cmd || "")}`));
      }, Math.max(100, Number(timeoutMs || 0)));
      pendingById.set(id, {
        resolve: (result) => {
          window.clearTimeout(timeoutHandle);
          resolve(result);
        },
        reject: (err) => {
          window.clearTimeout(timeoutHandle);
          reject(err);
        },
      });
      targetWorker.postMessage({
        id,
        cmd: String(cmd || ""),
        payload: payload && typeof payload === "object" ? payload : {},
      });
    });
  }

  async function bootstrapClientRuntimeImpl() {
    ensureState();
    loadClientRuntimeFlagsImpl();
    const bootstrapPayload = await api("./assets/bootstrap.json");
    state.clientRuntime.bootstrap = bootstrapPayload;
    try {
      await callWorkerImpl("bootstrap", bootstrapPayload, 12000);
      state.clientRuntime.worker_ready = true;
    } catch (err) {
      state.clientRuntime.worker_ready = false;
      bumpFallbackCountImpl("worker", "bootstrap_failed");
      const message = String(err && err.message ? err.message : err);
      if (typeof setStatus === "function") {
        setStatus(`Client runtime bootstrap failed: ${message}`);
      }
      throw new Error(`client_runtime_bootstrap_failed:${message}`);
    }
    return bootstrapPayload;
  }

  return {
    loadClientRuntimeFlagsImpl,
    shouldUseClientRuntimeFeatureImpl,
    bumpFallbackCountImpl,
    ensureWorkerImpl,
    callWorkerImpl,
    bootstrapClientRuntimeImpl,
  };
}

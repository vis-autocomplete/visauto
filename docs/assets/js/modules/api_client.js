/**
 * Resolve a path relative to the site root.
 * Handles GitHub Pages sub-path deployments (e.g. /repo-name/).
 */
function resolveStaticUrl(path) {
  const raw = String(path || "").trim();
  // Only rewrite paths starting with ./ (our static assets/data)
  if (raw.startsWith("./")) {
    return new URL(raw, document.baseURI).href;
  }
  return raw;
}

export function createApiClientHelpers({ onRequestComplete = null, localDispatch = null } = {}) {
  const metrics = {
    calls: Object.create(null),
    latency_ms_total: Object.create(null),
    errors: Object.create(null),
    last_status: Object.create(null),
  };

  function endpointKey(path) {
    const raw = String(path || "").trim();
    if (!raw) return "";
    return raw.split("?")[0];
  }

  function recordMetric(path, elapsedMs, ok, statusCode, errorMessage = "") {
    const key = endpointKey(path) || "unknown";
    metrics.calls[key] = Number(metrics.calls[key] || 0) + 1;
    metrics.latency_ms_total[key] = Number(metrics.latency_ms_total[key] || 0) + Number(elapsedMs || 0);
    metrics.last_status[key] = Number(statusCode || 0);
    if (!ok) {
      metrics.errors[key] = Number(metrics.errors[key] || 0) + 1;
    }
    if (typeof onRequestComplete === "function") {
      try {
        onRequestComplete({
          path: String(path || ""),
          endpoint: key,
          elapsed_ms: Number(elapsedMs || 0),
          ok: Boolean(ok),
          status_code: Number(statusCode || 0),
          error: String(errorMessage || ""),
        });
      } catch (_) {
        // Metrics callback failures must not break API calls.
      }
    }
  }

  function apiMetricsSnapshotImpl() {
    return {
      calls: { ...metrics.calls },
      latency_ms_total: { ...metrics.latency_ms_total },
      errors: { ...metrics.errors },
      last_status: { ...metrics.last_status },
    };
  }

  function resetApiMetricsImpl() {
    Object.keys(metrics.calls).forEach((key) => delete metrics.calls[key]);
    Object.keys(metrics.latency_ms_total).forEach((key) => delete metrics.latency_ms_total[key]);
    Object.keys(metrics.errors).forEach((key) => delete metrics.errors[key]);
    Object.keys(metrics.last_status).forEach((key) => delete metrics.last_status[key]);
  }

  async function apiImpl(path, options = {}) {
    const startedAt =
      typeof performance !== "undefined" && performance && typeof performance.now === "function"
        ? performance.now()
        : Date.now();
    if (typeof localDispatch === "function") {
      try {
        const localResult = await localDispatch(path, options);
        if (localResult && typeof localResult === "object" && localResult.handled) {
          const endedAt =
            typeof performance !== "undefined" && performance && typeof performance.now === "function"
              ? performance.now()
              : Date.now();
          const elapsedMs = Math.max(0, Number(endedAt) - Number(startedAt));
          const statusCode = Number(localResult.status_code || 200);
          recordMetric(path, elapsedMs, statusCode >= 200 && statusCode < 400, statusCode, "");
          return localResult.result;
        }
      } catch (err) {
        const endedAt =
          typeof performance !== "undefined" && performance && typeof performance.now === "function"
            ? performance.now()
            : Date.now();
        const elapsedMs = Math.max(0, Number(endedAt) - Number(startedAt));
        const message = String(err && err.message ? err.message : err);
        const statusCode = String(message).includes("legacy_runtime_endpoint_removed") ? 410 : 400;
        recordMetric(path, elapsedMs, false, statusCode, message);
        throw err;
      }
    }

    let response = null;
    try {
      response = await fetch(resolveStaticUrl(path), {
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
        ...options,
      });
    } catch (err) {
      const endedAt =
        typeof performance !== "undefined" && performance && typeof performance.now === "function"
          ? performance.now()
          : Date.now();
      const elapsedMs = Math.max(0, Number(endedAt) - Number(startedAt));
      const errorMessage = String(err && err.message ? err.message : err);
      recordMetric(path, elapsedMs, false, 0, errorMessage);
      throw err;
    }

    const endedAt =
      typeof performance !== "undefined" && performance && typeof performance.now === "function"
        ? performance.now()
        : Date.now();
    const elapsedMs = Math.max(0, Number(endedAt) - Number(startedAt));
    if (!response.ok) {
      let message = "";
      try {
        const text = await response.text();
        try { const body = JSON.parse(text); message = String(body && body.error ? body.error : ""); } catch (_) { message = text; }
      } catch (_) { /* body unreadable */ }
      if (!message) message = `HTTP ${response.status}`;
      recordMetric(path, elapsedMs, false, response.status, message);
      throw new Error(message);
    }
    recordMetric(path, elapsedMs, true, response.status, "");
    return response.json();
  }

  return {
    apiImpl,
    apiMetricsSnapshotImpl,
    resetApiMetricsImpl,
  };
}

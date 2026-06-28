function toToken(value) {
  return String(value || "").trim();
}

function normalizeMethod(rawMethod) {
  const token = String(rawMethod || "GET").trim().toUpperCase();
  return token || "GET";
}

function parseBody(options = {}) {
  const body = options && Object.prototype.hasOwnProperty.call(options, "body") ? options.body : undefined;
  if (body === undefined || body === null) return {};
  if (typeof body === "string") {
    const token = body.trim();
    if (!token) return {};
    try {
      const parsed = JSON.parse(token);
      if (parsed && typeof parsed === "object") return parsed;
      return {};
    } catch (_) {
      return {};
    }
  }
  if (body && typeof body === "object") {
    return body;
  }
  return {};
}

function splitSessionRoute(path) {
  const clean = String(path || "").split("?", 1)[0];
  if (clean === "/api/session") {
    return {
      sessionId: "",
      tail: "",
    };
  }
  const match = clean.match(/^\/api\/session\/([^/]+)(?:\/(.*))?$/);
  if (!match) return null;
  return {
    sessionId: decodeURIComponent(match[1]),
    tail: String(match[2] || "").trim(),
  };
}

function legacyRuntimeError(endpoint) {
  const err = new Error("legacy_runtime_endpoint_removed");
  err.code = "legacy_runtime_endpoint_removed";
  err.endpoint = String(endpoint || "");
  return err;
}

export function createLocalApiRouter({ callWorker, setStatus }) {
  async function callWorkerRequired(cmd, payload = {}, timeoutMs = 8000) {
    if (typeof callWorker !== "function") {
      throw new Error("client_runtime_worker_unavailable");
    }
    const result = await callWorker(cmd, payload, timeoutMs);
    if (result && typeof result === "object" && result.unsupported) {
      const reason = String(result.reason || "unsupported");
      throw new Error(`client_runtime_required:${cmd}:${reason}`);
    }
    return result;
  }

  async function dispatch(path, options = {}) {
    const cleanPath = String(path || "").split("?", 1)[0];
    if (!cleanPath.startsWith("/api/session")) {
      return null;
    }

    const method = normalizeMethod(options.method);
    const body = parseBody(options);
    const route = splitSessionRoute(cleanPath);
    if (!route) return null;

    if (!route.sessionId) {
      if (method === "POST") {
        const created = await callWorkerRequired("create_session_local", body, 30000);
        return {
          handled: true,
          status_code: 200,
          result: created,
        };
      }
      throw legacyRuntimeError(cleanPath);
    }

    const sessionId = toToken(route.sessionId);
    const tail = route.tail;

    if (!tail && method === "GET") {
      const result = await callWorkerRequired("get_state", { session_id: sessionId }, 5000);
      return {
        handled: true,
        status_code: 200,
        result,
      };
    }

    if (tail === "select-columns" && method === "POST") {
      const result = await callWorkerRequired(
        "select_columns_local",
        {
          session_id: sessionId,
          selected_columns: Array.isArray(body.selected_columns) ? body.selected_columns : [],
        },
        8000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "recommendation-mode" && method === "POST") {
      const result = await callWorkerRequired(
        "set_recommendation_mode_local",
        {
          session_id: sessionId,
          mode: body.mode,
        },
        4000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "recommend-marks" && method === "GET") {
      const result = await callWorkerRequired(
        "recommend_marks_local",
        {
          session_id: sessionId,
          phase: "initial",
        },
        4000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "recommend-add-marks" && (method === "GET" || method === "POST")) {
      const result = await callWorkerRequired(
        "recommend_marks_local",
        {
          session_id: sessionId,
          phase: "additional",
        },
        4000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "select-mark" && method === "POST") {
      const result = await callWorkerRequired(
        "select_mark_local",
        {
          session_id: sessionId,
          selected_mark: body.selected_mark,
        },
        6000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "add-mark" && method === "POST") {
      const result = await callWorkerRequired(
        "add_mark_local",
        {
          session_id: sessionId,
          selected_mark: body.selected_mark,
          compose_mode: body.compose_mode,
          juxtapose_direction: body.juxtapose_direction,
        },
        6000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "active-track" && method === "POST") {
      const result = await callWorkerRequired(
        "set_active_track_local",
        {
          session_id: sessionId,
          track_id: body.track_id,
        },
        4000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "history/jump" && method === "POST") {
      const result = await callWorkerRequired(
        "jump_history_local",
        {
          session_id: sessionId,
          history_index: body.history_index,
        },
        4000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "commit-local-option" && method === "POST") {
      const result = await callWorkerRequired(
        "commit_option_local",
        {
          session_id: sessionId,
          recommendation_scope: body.recommendation_scope,
          layer_sync_mode: body.layer_sync_mode,
          force_current_final: Boolean(body.force_current_final),
          option_payload: body.option_payload,
        },
        12000
      );
      return { handled: true, status_code: 200, result };
    }

    if (tail === "debug" && method === "GET") {
      const result = await callWorkerRequired(
        "debug_state",
        {
          session_id: sessionId,
        },
        4000
      );
      return { handled: true, status_code: 200, result };
    }

    const validateMatch = tail.match(/^options\/([^/]+)\/validate$/);
    if (validateMatch && method === "POST") {
      const optionId = decodeURIComponent(validateMatch[1]);
      const option = body.option && typeof body.option === "object" ? body.option : null;
      const result = await callWorkerRequired(
        "validate_option_local",
        {
          session_id: sessionId,
          option_id: optionId,
          recommendation_scope: body.recommendation_scope,
          option,
        },
        3000
      );
      return { handled: true, status_code: 200, result };
    }

    if (
      tail === "recommend-next" ||
      tail === "generate-options" ||
      tail === "options" ||
      tail.endsWith("/resolve-input") ||
      tail.endsWith("/preview-input") ||
      tail.endsWith("/preview-option") ||
      tail.endsWith("/toggle-step") ||
      tail === "commit-option"
    ) {
      throw legacyRuntimeError(cleanPath);
    }

    throw legacyRuntimeError(cleanPath);
  }

  async function dispatchWithErrorHandling(path, options = {}) {
    try {
      return await dispatch(path, options);
    } catch (err) {
      const token = String(err && err.message ? err.message : err);
      if (typeof setStatus === "function" && token) {
        setStatus(token);
      }
      throw err;
    }
  }

  return {
    dispatch: dispatchWithErrorHandling,
  };
}

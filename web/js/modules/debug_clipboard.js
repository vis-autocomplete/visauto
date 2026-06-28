export function createDebugClipboardHelpers({
  state,
  setStatus,
  stripDataFromSpec,
}) {
  async function copyTextToClipboardImpl(text) {
    const payload = String(text || "");
    if (!payload) return false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(payload);
        return true;
      } catch (_) {
        // Fall through to textarea fallback.
      }
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = payload;
      textarea.setAttribute("readonly", "true");
      textarea.style.position = "fixed";
      textarea.style.left = "-10000px";
      textarea.style.top = "-10000px";
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, payload.length);
      const ok = document.execCommand("copy");
      textarea.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  async function copyCodePanelTextImpl() {
    const text = String(state.codeClipboardText || "");
    if (!text.trim()) {
      setStatus("No code to copy.");
      return;
    }
    const copied = await copyTextToClipboardImpl(text);
    setStatus(copied ? "Code copied to clipboard." : "Copy failed.");
  }

  function buildDebugCopyPayloadImpl() {
    const session = state.state && typeof state.state === "object" ? state.state : {};
    const cursor = Number.isFinite(Number(session.history_cursor)) ? Number(session.history_cursor) : -1;
    const history = Array.isArray(session.history) ? session.history.slice(0, Math.max(0, cursor + 1)) : [];
    const redactedCurrentSpec =
      session.current_spec && typeof session.current_spec === "object"
        ? stripDataFromSpec(session.current_spec)
        : null;
    return {
      session_id: state.sessionId,
      dataset_type: session.dataset_type || null,
      active_track_id: session.active_track_id || null,
      root_track_id: session.root_track_id || null,
      agent: {
        policy: "per_agent_slot",
        max_steps: Number(session.agent_max_steps || 4),
        has_committed_encoding_action: Boolean(session.has_committed_encoding_action),
      },
      history_cursor: cursor,
      steps: history.map((entry) => ({
        history_index: entry && entry.history_index,
        summary: entry && entry.summary,
        committed_members: Array.isArray(entry && entry.committed_members) ? entry.committed_members : [],
        trajectory_id: entry && entry.trajectory_id ? entry.trajectory_id : null,
        trajectory_step_index: entry && Number.isFinite(Number(entry.trajectory_step_index))
          ? Number(entry.trajectory_step_index)
          : null,
        trajectory_step_count: entry && Number.isFinite(Number(entry.trajectory_step_count))
          ? Number(entry.trajectory_step_count)
          : null,
        timestamp: entry && entry.timestamp ? entry.timestamp : null,
      })),
      data_redacted: true,
      current_spec: redactedCurrentSpec,
    };
  }

  async function copyDebugBundleImpl() {
    const payload = buildDebugCopyPayloadImpl();
    const text = JSON.stringify(payload, null, 2);
    const copied = await copyTextToClipboardImpl(text);
    setStatus(copied ? "Debug bundle copied." : "Debug copy failed.");
  }

  return {
    copyTextToClipboardImpl,
    copyCodePanelTextImpl,
    buildDebugCopyPayloadImpl,
    copyDebugBundleImpl,
  };
}

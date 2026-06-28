const SessionErrorCodes = Object.freeze({
  MISSING_SESSION: "missing_session",
  INVALID_PAYLOAD: "invalid_payload",
  COLUMN_SELECTION_LOCKED: "column_selection_locked_after_mark_selection",
  UNKNOWN_SELECTED_COLUMNS: "unknown_selected_columns",
  SELECT_COLUMNS_EMPTY: "selected_columns_must_not_be_empty",
  ROOT_MARK_MISSING: "root_mark_required",
  ADD_MARK_DISABLED: "add_mark_disabled",
  UNKNOWN_TRACK: "unknown_track",
  INVALID_HISTORY_INDEX: "invalid_history_index",
  STALE_OPTION: "stale_option_current_spec_changed",
});

function sessionError(code, message = "") {
  const token = String(code || "").trim() || SessionErrorCodes.INVALID_PAYLOAD;
  const err = new Error(String(message || token));
  err.code = token;
  return err;
}

function requireCondition(condition, code, message = "") {
  if (condition) return;
  throw sessionError(code, message);
}

export {
  SessionErrorCodes,
  sessionError,
  requireCondition,
};

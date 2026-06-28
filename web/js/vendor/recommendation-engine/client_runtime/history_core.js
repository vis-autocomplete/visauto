import { deepClone } from "./dataset_profile_core.js";

const DEFAULT_HISTORY_CAP = 200;

function normalizeHistoryIndex(entries) {
  const list = Array.isArray(entries) ? entries : [];
  list.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    entry.history_index = index;
  });
}

function trimHistoryToCap(entries, cap) {
  const list = Array.isArray(entries) ? entries : [];
  const safeCap = Math.max(1, Number.isInteger(cap) ? cap : DEFAULT_HISTORY_CAP);
  if (list.length <= safeCap) {
    normalizeHistoryIndex(list);
    return {
      history: list,
      dropped: 0,
    };
  }
  const dropped = list.length - safeCap;
  const next = list.slice(dropped).map((entry) => deepClone(entry));
  normalizeHistoryIndex(next);
  return {
    history: next,
    dropped,
  };
}

function appendHistoryEntry(state, entry, cap = DEFAULT_HISTORY_CAP) {
  const session = state && typeof state === "object" ? state : null;
  if (!session) {
    throw new Error("history_state_missing");
  }
  if (!Array.isArray(session.history)) {
    session.history = [];
  }
  let cursor = Number(session.history_cursor);
  if (!Number.isInteger(cursor)) {
    cursor = session.history.length - 1;
  }
  if (cursor < session.history.length - 1) {
    session.history = session.history.slice(0, cursor + 1);
  }
  const nextEntry = deepClone(entry);
  nextEntry.history_index = session.history.length;
  session.history.push(nextEntry);
  const trimmed = trimHistoryToCap(session.history, cap);
  session.history = trimmed.history;
  session.history_cursor = session.history.length - 1;
  return {
    entry: deepClone(session.history[session.history_cursor]),
    dropped: trimmed.dropped,
  };
}

export {
  DEFAULT_HISTORY_CAP,
  appendHistoryEntry,
  trimHistoryToCap,
  normalizeHistoryIndex,
};

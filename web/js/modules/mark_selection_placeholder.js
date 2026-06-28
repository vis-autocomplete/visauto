import { createMarkCardIcon, normalizeMarkType } from "./mark_card_icons.js";

function titleCaseToken(token) {
  return String(token || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function markTypeLabel(markId) {
  const normalized = normalizeMarkType(markId);
  if (!normalized) return "Mark";
  const aliases = {
    errorbar: "Error Bar",
    errorband: "Error Band",
    geoshape: "Geo Shape",
  };
  if (Object.prototype.hasOwnProperty.call(aliases, normalized)) {
    return aliases[normalized];
  }
  return titleCaseToken(String(normalized).replaceAll("_", " "));
}

export function hasCommittedHistory(state) {
  return Boolean(state && state.state && Array.isArray(state.state.history) && state.state.history.length > 0);
}

export function hasCommittedOptionAction(state) {
  const session = state && state.state && typeof state.state === "object" ? state.state : null;
  if (!session) return false;
  if (typeof session.has_committed_encoding_action === "boolean") {
    return Boolean(session.has_committed_encoding_action);
  }
  const history = Array.isArray(session.history) ? session.history : [];
  return history.some((entry) => (
    Array.isArray(entry && entry.committed_members) &&
    entry.committed_members.some((member) => Boolean(String(member || "").trim()))
  ));
}

export function isInitialSelectedMarkStage(state) {
  return Boolean(state && state.selectedMark) && !hasCommittedOptionAction(state);
}

export function renderSelectedMarkPlaceholder(container, markId, opts = {}) {
  if (!(container instanceof HTMLElement)) return false;
  const label = markTypeLabel(markId);
  const context = String(opts && opts.context ? opts.context : "current").trim().toLowerCase();
  const subtitle =
    typeof (opts && opts.subtitle) === "string"
      ? String(opts.subtitle)
      : context === "preview"
        ? "Commit one option to unlock + Add layer."
        : "Map channels to start designing this mark.";

  container.innerHTML = "";
  const root = document.createElement("div");
  root.className = "mark-selected-placeholder";
  root.classList.toggle("is-preview", context === "preview");
  root.classList.toggle("is-current", context !== "preview");

  const icon = createMarkCardIcon(markId);
  icon.classList.add("mark-selected-placeholder-icon");
  root.appendChild(icon);

  const title = document.createElement("div");
  title.className = "mark-selected-placeholder-title";
  title.textContent = `Selected ${label} mark`;
  root.appendChild(title);

  if (subtitle.trim()) {
    const description = document.createElement("div");
    description.className = "mark-selected-placeholder-desc";
    description.textContent = subtitle.trim();
    root.appendChild(description);
  }

  container.appendChild(root);
  return true;
}

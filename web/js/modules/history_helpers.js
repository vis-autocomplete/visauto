export function createHistoryHelpers({ actionLabel }) {
  function prettyHistorySummary(summary) {
    if (!summary || typeof summary !== "object") return "Updated chart";
    const ids = Array.isArray(summary.action_ids) ? summary.action_ids.map((id) => String(id || "").trim()).filter(Boolean) : [];
    if (ids.length === 0) return "Updated chart";
    if (ids.length === 1) return actionLabel(ids[0]);
    const labels = ids.map((id) => actionLabel(id));
    const first = labels[0];
    const remaining = labels.length - 1;
    if (remaining <= 0) return first;
    return `${first} + ${remaining} more`;
  }

  function compactHistoryCaption(text, maxLen = 30) {
    const raw = String(text || "").trim();
    const limit = Number.isFinite(Number(maxLen)) ? Math.max(4, Math.round(Number(maxLen))) : 30;
    if (!raw) return "Step";
    if (raw.length <= limit) return raw;
    return `${raw.slice(0, limit - 1).trimEnd()}…`;
  }

  function historyShortTitle(entry) {
    if (!entry || typeof entry !== "object") return "Step";
    const members = Array.isArray(entry.committed_members) ? entry.committed_members : [];
    if (members.length > 0) {
      const first = compactHistoryCaption(actionLabel(members[0]), 22);
      if (members.length === 1) return first;
      return `${first} +${members.length - 1}`;
    }
    const summary = compactHistoryCaption(prettyHistorySummary(entry.summary), 24);
    return summary || "Step";
  }

  return {
    prettyHistorySummary,
    compactHistoryCaption,
    historyShortTitle,
  };
}

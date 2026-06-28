export function scoreDescThenIdAsc(a, b) {
  const as = Number(a && a.score ? a.score : 0);
  const bs = Number(b && b.score ? b.score : 0);
  if (bs !== as) return bs - as;
  const aid = String(a && (a.id || a.option_id) ? a.id || a.option_id : "");
  const bid = String(b && (b.id || b.option_id) ? b.id || b.option_id : "");
  return aid.localeCompare(bid);
}

export function titleCaseWord(text) {
  const raw = String(text || "").replace(/_/g, " ").trim();
  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function titleCaseToken(text) {
  return titleCaseWord(String(text || "").replace(/-/g, "_"));
}

export function valuesEqual(a, b) {
  if (a === b) return true;
  if ((a && typeof a === "object") || (b && typeof b === "object")) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (_) {
      return false;
    }
  }
  return false;
}

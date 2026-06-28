export function decodePointerToken(token) {
  return String(token).replace(/~1/g, "/").replace(/~0/g, "~");
}

export function parseJsonPointer(pointer) {
  const token = String(pointer || "");
  if (!token.startsWith("/")) return null;
  if (token === "/") return [];
  return token
    .slice(1)
    .split("/")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
}

export function buildJsonPointer(tokens) {
  if (!Array.isArray(tokens)) return "";
  return `/${tokens.map((segment) => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`;
}

export function setJsonPointerValue(doc, pointer, value) {
  if (!pointer || pointer === "/") {
    return doc;
  }
  const tokens = String(pointer)
    .split("/")
    .filter((t) => t.length > 0)
    .map(decodePointerToken);
  let cur = doc;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const tok = tokens[i];
    const nextTok = tokens[i + 1];
    const wantsList = /^\d+$/.test(nextTok);
    if (Array.isArray(cur)) {
      const idx = Number(tok);
      while (cur.length <= idx) cur.push({});
      if (cur[idx] === null || typeof cur[idx] !== "object") {
        cur[idx] = wantsList ? [] : {};
      }
      cur = cur[idx];
    } else {
      const existing = cur[tok];
      if (existing === null || typeof existing !== "object") {
        if (tok === "title") {
          const text = typeof existing === "string" ? existing.trim() : String(existing ?? "").trim();
          cur[tok] = text ? { text } : {};
        } else {
          cur[tok] = wantsList ? [] : {};
        }
      }
      cur = cur[tok];
    }
  }
  const last = tokens[tokens.length - 1];
  if (Array.isArray(cur) && /^\d+$/.test(last)) {
    const idx = Number(last);
    while (cur.length <= idx) cur.push(null);
    cur[idx] = value;
  } else {
    cur[last] = value;
  }
  return doc;
}

export function getJsonPointerValue(doc, pointer) {
  if (!pointer || pointer === "/") return doc;
  const tokens = String(pointer)
    .split("/")
    .filter((t) => t.length > 0)
    .map(decodePointerToken);
  let cur = doc;
  for (const tok of tokens) {
    if (Array.isArray(cur)) {
      const idx = Number(tok);
      if (!Number.isFinite(idx)) return undefined;
      cur = cur[idx];
      continue;
    }
    if (!cur || typeof cur !== "object") return undefined;
    cur = cur[tok];
  }
  return cur;
}

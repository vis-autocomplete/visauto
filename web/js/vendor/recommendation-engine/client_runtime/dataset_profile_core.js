const DEFAULT_SCHEMA = "https://vega.github.io/schema/vega-lite/v6.json";

function deepClone(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function nowIso() {
  return new Date().toISOString();
}

function toToken(value) {
  return String(value == null ? "" : value).trim();
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function parseJsonRows(text) {
  const raw = JSON.parse(String(text || ""));
  if (Array.isArray(raw)) {
    return raw.filter((row) => row && typeof row === "object").map((row) => ({ ...row }));
  }
  if (raw && typeof raw === "object") {
    if (Array.isArray(raw.values)) {
      return raw.values.filter((row) => row && typeof row === "object").map((row) => ({ ...row }));
    }
    return [{ ...raw }];
  }
  return [];
}

function parseCsvRows(text) {
  const src = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < src.length; index += 1) {
    const ch = src[index];
    const next = index + 1 < src.length ? src[index + 1] : "";
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        index += 1;
        continue;
      }
      if (ch === '"') {
        inQuotes = false;
        continue;
      }
      cell += ch;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += ch;
  }
  row.push(cell);
  rows.push(row);

  while (rows.length > 0 && rows[rows.length - 1].every((item) => toToken(item).length === 0)) {
    rows.pop();
  }
  if (rows.length === 0) return [];

  const header = rows[0].map((name, idx) => {
    const token = toToken(name);
    return token || `column_${idx + 1}`;
  });
  const dataRows = [];
  for (let index = 1; index < rows.length; index += 1) {
    const values = rows[index];
    const out = {};
    let hasValue = false;
    header.forEach((name, colIdx) => {
      const raw = colIdx < values.length ? values[colIdx] : "";
      const token = String(raw == null ? "" : raw);
      if (toToken(token).length > 0) hasValue = true;
      out[name] = token;
    });
    if (hasValue) {
      dataRows.push(out);
    }
  }
  return dataRows;
}

function parseDatasetText(text, fileName = "") {
  const name = toToken(fileName).toLowerCase();
  if (name.endsWith(".json")) {
    return parseJsonRows(text);
  }
  if (name.endsWith(".csv")) {
    return parseCsvRows(text);
  }

  try {
    const parsed = parseJsonRows(text);
    if (parsed.length > 0) return parsed;
  } catch (_) {
    // Try CSV fallback below.
  }
  return parseCsvRows(text);
}

function parseNumberish(value) {
  if (value == null) return null;
  if (isFiniteNumber(value)) return Number(value);
  const token = toToken(value);
  if (!token) return null;
  const normalized = token.replaceAll(",", "");
  const numeric = Number(normalized);
  if (Number.isFinite(numeric)) return numeric;
  return null;
}

function parseTemporal(value) {
  const token = toToken(value);
  if (!token) return null;
  const ts = Date.parse(token);
  if (!Number.isFinite(ts)) return null;
  return ts;
}

function parseNumericWithUnit(value) {
  if (value == null) return null;
  if (isFiniteNumber(value)) return { value: Number(value), unit: "" };
  const token = String(value);
  const match = token.match(/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([A-Za-z%°_\-/]+)?\s*$/);
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return null;
  return {
    value: numeric,
    unit: toToken(match[2] || "").toLowerCase(),
  };
}

function inferColumnType(values) {
  const nonNull = values.filter((value) => value !== null && value !== undefined && toToken(value) !== "");
  if (nonNull.length === 0) return "string";

  let numericCount = 0;
  let integerCount = 0;
  let temporalCount = 0;
  const numericDistinct = new Set();

  nonNull.forEach((value) => {
    const numeric = parseNumberish(value);
    if (numeric !== null) {
      numericCount += 1;
      numericDistinct.add(numeric);
      if (Math.abs(numeric - Math.round(numeric)) < 1e-9) integerCount += 1;
    }
    if (parseTemporal(value) !== null) {
      temporalCount += 1;
    }
  });

  if (numericCount / nonNull.length >= 0.7) {
    const integerRatio = integerCount / Math.max(1, numericCount);
    const distinct = numericDistinct.size;
    const uniqueRatio = distinct / Math.max(1, numericCount);
    const ordinalDistinctCeiling = Math.min(24, Math.max(4, Math.floor(numericCount * 0.2)));
    if (integerRatio >= 0.98 && distinct >= 2 && distinct <= ordinalDistinctCeiling && uniqueRatio <= 0.35) {
      return "ordinal";
    }
    return "numeric";
  }

  if (temporalCount / nonNull.length >= 0.7) {
    return "temporal";
  }

  const distinct = new Set(nonNull.map((value) => String(value))).size;
  const uniqueRatio = distinct / Math.max(1, nonNull.length);
  if (distinct <= Math.min(50, Math.max(3, Math.floor(nonNull.length * 0.4)))) {
    return "categorical";
  }
  if (nonNull.length >= 50 && (distinct >= 100 || uniqueRatio >= 0.6)) {
    return "text";
  }
  return "string";
}

function inferDatasetType(columns) {
  const list = Array.isArray(columns) ? columns : [];
  const names = new Set(list.map((item) => toToken(item && item.name).toLowerCase()).filter(Boolean));
  const types = new Set(list.map((item) => toToken(item && item.inferred_type).toLowerCase()).filter(Boolean));
  if ((names.has("latitude") || names.has("lat")) && (names.has("longitude") || names.has("lon") || names.has("lng"))) {
    return "dataset.type.geospatial";
  }
  if (names.has("source") && names.has("target")) {
    return "dataset.type.network";
  }
  if (names.has("id") && names.has("parent")) {
    return "dataset.type.hierarchical";
  }
  if (types.has("temporal")) {
    return "dataset.type.time-series";
  }
  return "dataset.type.tabular";
}

function columnDisplayNameWithUnit(name, unit) {
  const base = toToken(name);
  const unitToken = toToken(unit);
  if (!base || !unitToken) return base;
  const trailing = base.match(/\(([^()]*)\)\s*$/);
  if (trailing && toToken(trailing[1]).toLowerCase() === unitToken.toLowerCase()) {
    return base;
  }
  return `${base} (${unitToken})`;
}

function profileRowsWithNormalization(rows) {
  const sourceRows = Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object") : [];
  const normalizedRows = sourceRows.map((row) => ({ ...row }));
  const keys = new Set();
  sourceRows.forEach((row) => {
    Object.keys(row).forEach((key) => {
      const token = toToken(key);
      if (token) keys.add(token);
    });
  });
  const sortedKeys = Array.from(keys).sort((left, right) => left.localeCompare(right));
  const profiles = [];

  sortedKeys.forEach((key) => {
    const values = sourceRows.map((row) => row[key]);

    const unitCount = new Map();
    const parsedByIndex = [];
    values.forEach((value, index) => {
      const parsed = parseNumericWithUnit(value);
      parsedByIndex[index] = parsed;
      if (!parsed) return;
      const unit = toToken(parsed.unit).toLowerCase();
      if (!unit) return;
      unitCount.set(unit, Number(unitCount.get(unit) || 0) + 1);
    });

    let dominantUnit = "";
    let dominantCount = 0;
    unitCount.forEach((count, unit) => {
      if (count > dominantCount) {
        dominantUnit = unit;
        dominantCount = count;
      }
    });

    if (dominantUnit && dominantCount / Math.max(1, values.length) >= 0.7) {
      parsedByIndex.forEach((parsed, index) => {
        if (!parsed) return;
        if (toToken(parsed.unit).toLowerCase() !== dominantUnit) return;
        const numeric = parsed.value;
        normalizedRows[index][key] = Math.abs(numeric - Math.round(numeric)) < 1e-9 ? Math.round(numeric) : numeric;
      });
    }

    const inferred = inferColumnType(values);
    const profile = {
      name: key,
      inferred_type: inferred,
    };
    if (dominantUnit && inferred === "numeric") {
      profile.unit = dominantUnit;
      profile.display_name = columnDisplayNameWithUnit(key, dominantUnit);
    }
    profiles.push(profile);
  });

  return {
    normalized_rows: normalizedRows,
    available_columns: profiles,
  };
}

function seedInitialSpec(rows) {
  return {
    $schema: DEFAULT_SCHEMA,
    data: {
      values: deepClone(Array.isArray(rows) ? rows : []),
    },
    mark: "point",
  };
}

function hashStable(value) {
  const serialize = (input) => {
    if (input === null) return "null";
    const t = typeof input;
    if (t === "string") return JSON.stringify(input);
    if (t === "number") return Number.isFinite(input) ? String(input) : JSON.stringify(String(input));
    if (t === "boolean") return input ? "true" : "false";
    if (Array.isArray(input)) {
      return `[${input.map((item) => serialize(item)).join(",")}]`;
    }
    if (t === "object") {
      const keys = Object.keys(input).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${serialize(input[key])}`).join(",")}}`;
    }
    return JSON.stringify(String(input));
  };
  const raw = serialize(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function normalizeRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return list.filter((row) => row && typeof row === "object").map((row) => deepClone(row));
}

async function loadExampleDatasetRows(datasetName) {
  const token = toToken(datasetName);
  if (!token) {
    throw new Error("example_dataset_required");
  }
  const encoded = encodeURIComponent(token);
  const base = typeof document !== "undefined" ? document.baseURI : self.location.href.replace(/\/assets\/.*$/, "/");
  const url = new URL(`./data/${encoded}`, base).href;
  const response = await fetch(url);
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const payload = await response.json();
      if (payload && typeof payload === "object" && payload.error) {
        message = String(payload.error);
      }
    } catch (_) {
      // Ignore JSON parse failures.
    }
    throw new Error(message);
  }
  const text = await response.text();
  const rows = parseDatasetText(text, token);
  if (rows.length === 0) {
    throw new Error("example_dataset_rows_not_found");
  }
  return rows;
}

function buildLocalDatasetPayload({ rows, source_name = "", source_kind = "", text = "", filename = "" } = {}) {
  const rowList = normalizeRows(rows);
  return {
    rows: rowList,
    text: String(text || ""),
    filename: String(filename || ""),
    source_name: String(source_name || ""),
    source_kind: String(source_kind || ""),
    created_at: nowIso(),
    rows_hash: hashStable(rowList),
  };
}

export {
  DEFAULT_SCHEMA,
  nowIso,
  toToken,
  deepClone,
  parseDatasetText,
  parseCsvRows,
  parseJsonRows,
  profileRowsWithNormalization,
  inferDatasetType,
  seedInitialSpec,
  hashStable,
  normalizeRows,
  loadExampleDatasetRows,
  buildLocalDatasetPayload,
};

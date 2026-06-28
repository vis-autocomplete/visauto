import { decodePointerToken } from "./json_pointer.js";

export function createLocalPreviewSupport({
  pendingInputsForMember,
  pendingEffectiveValue,
  normalizeFacetLayoutMode,
  inferColumnTypeFromState,
  vegaLiteTypeFromInferred,
}) {
  function localEncodingSemanticValue(option, actionUnitId, semanticKey, fallbackValue) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    const semanticPending = memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "encoding_semantic" &&
        String(item.semantic_key || "") === semanticKey
    );
    const raw = pendingEffectiveValue(semanticPending);
    if (raw === undefined || raw === null || raw === "") return fallbackValue;
    return raw;
  }

  function localFieldMappingValue(option, actionUnitId, fallbackValue) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    const fieldPending = memberPending.find(
      (item) => String(item.kind || "") === "field_mapping" && String(item.apply_mode || "json_pointer") === "json_pointer"
    );
    const raw = pendingEffectiveValue(fieldPending);
    const token = String(raw || "").trim();
    if (!token) return fallbackValue;
    return token;
  }

  function localFacetSemanticValue(option, actionUnitId, semanticKey, fallbackValue) {
    const memberPending = pendingInputsForMember(option, actionUnitId);
    const semanticPending = memberPending.find(
      (item) =>
        String(item.apply_mode || "") === "facet_semantic" &&
        String(item.semantic_key || "") === semanticKey
    );
    const raw = pendingEffectiveValue(semanticPending);
    if (raw === undefined || raw === null || raw === "") return fallbackValue;
    return raw;
  }

  function facetFieldPointerForLayout(layoutMode) {
    const mode = normalizeFacetLayoutMode(layoutMode, "column");
    if (mode === "column") return "/encoding/column/field";
    if (mode === "grid") return "/encoding/facet/field";
    return "/encoding/row/field";
  }

  function facetLayoutModeFromSpec(spec) {
    const encoding = spec && typeof spec === "object" ? spec.encoding : null;
    if (!encoding || typeof encoding !== "object") return "column";
    const facetField = String(
      encoding.facet && typeof encoding.facet === "object" ? encoding.facet.field || "" : ""
    ).trim();
    if (facetField) return "grid";
    const columnField = String(
      encoding.column && typeof encoding.column === "object" ? encoding.column.field || "" : ""
    ).trim();
    if (columnField) return "column";
    return "column";
  }

  function firstFacetFieldFromSpec(spec) {
    if (!spec || typeof spec !== "object" || !spec.encoding || typeof spec.encoding !== "object") return "";
    const channels = ["row", "column", "facet"];
    for (const channel of channels) {
      const channelDef = spec.encoding[channel];
      if (!channelDef || typeof channelDef !== "object") continue;
      const token = String(channelDef.field || "").trim();
      if (token) return token;
    }
    return "";
  }

  function normalizeFacetGridColumns(value, fallback = 3) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(1, Math.min(8, Math.round(parsed)));
  }

  function applyLocalFacetSemanticPreview(spec, option, pending, value) {
    const actionUnitId = String(pending.action_unit_id || "");
    if (!spec.encoding || typeof spec.encoding !== "object") spec.encoding = {};
    const encoding = spec.encoding;
    delete spec.facet;
    delete spec.columns;
    const semanticKey = String(pending.semantic_key || "");

    const modeFallback = facetLayoutModeFromSpec(spec);
    const modeRaw =
      semanticKey === "facet_layout_mode" ? value : localFacetSemanticValue(option, actionUnitId, "facet_layout_mode", modeFallback);
    const mode = normalizeFacetLayoutMode(modeRaw, modeFallback);

    const fieldPointer = facetFieldPointerForLayout(mode);
    const pointerTokens = fieldPointer.split("/").filter((token) => token);
    let pointerField = "";
    let cur = spec;
    for (const token of pointerTokens) {
      if (!cur || typeof cur !== "object") {
        cur = null;
        break;
      }
      cur = cur[token];
    }
    if (typeof cur === "string") pointerField = cur.trim();
    const existingField = pointerField || firstFacetFieldFromSpec(spec);

    const fieldRaw =
      semanticKey === "facet_field" ? value : localFacetSemanticValue(option, actionUnitId, "facet_field", existingField);
    const fieldName = String(fieldRaw || "").trim() || existingField;

    const currentColumns = Number(encoding.facet && typeof encoding.facet === "object" ? encoding.facet.columns : NaN);
    const columnsFallback = Number.isFinite(currentColumns) ? currentColumns : 3;
    const columnsRaw =
      semanticKey === "facet_grid_columns"
        ? value
        : localFacetSemanticValue(option, actionUnitId, "facet_grid_columns", columnsFallback);
    const columns = normalizeFacetGridColumns(columnsRaw, 3);

    const withField = (channelDef) => {
      const next = channelDef && typeof channelDef === "object" ? { ...channelDef } : {};
      next.field = fieldName;
      next.type = vegaLiteTypeFromInferred(inferColumnTypeFromState(fieldName));
      return next;
    };

    if (mode === "column") {
      delete encoding.row;
      delete encoding.facet;
      if (fieldName) encoding.column = withField(encoding.column);
      else delete encoding.column;
      return true;
    }
    if (mode === "grid") {
      delete encoding.row;
      delete encoding.column;
      if (fieldName) {
        const facetDef = withField(encoding.facet);
        facetDef.columns = columns;
        encoding.facet = facetDef;
      } else {
        delete encoding.facet;
      }
      return true;
    }
    delete encoding.column;
    delete encoding.facet;
    if (fieldName) encoding.row = withField(encoding.row);
    else delete encoding.row;
    return true;
  }

  function normalizeFilterRangeBoundsForLocalPreview(spec, pointer) {
    const tokens = String(pointer || "")
      .split("/")
      .filter((t) => t.length > 0)
      .map(decodePointerToken);
    if (tokens.length < 3) return;
    const endpoint = tokens[tokens.length - 1];
    if (endpoint !== "0" && endpoint !== "1") return;
    if (tokens[tokens.length - 2] !== "range") return;
    if (tokens[tokens.length - 3] !== "filter") return;

    let cur = spec;
    for (let i = 0; i < tokens.length - 1; i += 1) {
      if (!cur || typeof cur !== "object") return;
      cur = cur[tokens[i]];
    }
    if (!Array.isArray(cur) || cur.length < 2) return;

    const low = cur[0];
    const high = cur[1];
    const lowNum = Number(low);
    const highNum = Number(high);
    if (Number.isFinite(lowNum) && Number.isFinite(highNum)) {
      if (endpoint === "0" && lowNum > highNum) cur[1] = lowNum;
      if (endpoint === "1" && highNum < lowNum) cur[0] = highNum;
      return;
    }

    const toDateMs = (v) => {
      if (typeof v === "string") {
        const d = new Date(v);
        return Number.isFinite(d.getTime()) ? d.getTime() : null;
      }
      if (v && typeof v === "object") {
        const year = Number(v.year);
        const month = Number(v.month || 1);
        const day = Number(v.date || 1);
        if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
        const d = new Date(year, month - 1, day);
        return Number.isFinite(d.getTime()) ? d.getTime() : null;
      }
      return null;
    };
    const lowDate = toDateMs(low);
    const highDate = toDateMs(high);
    if (lowDate === null || highDate === null) return;
    if (endpoint === "0" && lowDate > highDate) cur[1] = low;
    if (endpoint === "1" && highDate < lowDate) cur[0] = high;
  }

  return {
    localEncodingSemanticValue,
    localFieldMappingValue,
    localFacetSemanticValue,
    facetFieldPointerForLayout,
    facetLayoutModeFromSpec,
    firstFacetFieldFromSpec,
    normalizeFacetGridColumns,
    applyLocalFacetSemanticPreview,
    normalizeFilterRangeBoundsForLocalPreview,
  };
}

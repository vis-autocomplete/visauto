import { deepClone } from "./dataset_profile_core.js";

export function dataNodesEquivalent(left, right) {
  try {
    return JSON.stringify(left || null) === JSON.stringify(right || null);
  } catch (_) {
    return false;
  }
}

export function extractFacetDescriptor(spec) {
  if (!spec || typeof spec !== "object") return null;
  const encoding = spec.encoding && typeof spec.encoding === "object" ? spec.encoding : {};
  const row = encoding.row && typeof encoding.row === "object" ? deepClone(encoding.row) : null;
  const column = encoding.column && typeof encoding.column === "object" ? deepClone(encoding.column) : null;
  const facet = encoding.facet && typeof encoding.facet === "object" ? deepClone(encoding.facet) : null;

  if (row || column) {
    const out = { facet: {} };
    if (row) out.facet.row = row;
    if (column) out.facet.column = column;
    return out;
  }

  if (facet) {
    const out = { facet };
    if (Object.prototype.hasOwnProperty.call(facet, "columns")) {
      const columns = Number(facet.columns);
      if (Number.isInteger(columns) && columns > 0) {
        out.columns = columns;
      }
      delete out.facet.columns;
    }
    return out;
  }

  const topFacet = spec.facet;
  if (!topFacet || typeof topFacet !== "object") return null;
  const out = { facet: deepClone(topFacet) };
  const columns = Number(spec.columns);
  if (Number.isInteger(columns) && columns > 0) out.columns = columns;
  return out;
}

export function stripFacetFromViewSpec(spec) {
  const out = deepClone(spec);
  if (out.encoding && typeof out.encoding === "object") {
    delete out.encoding.row;
    delete out.encoding.column;
    delete out.encoding.facet;
    if (Object.keys(out.encoding).length === 0) {
      delete out.encoding;
    }
  }
  delete out.facet;
  delete out.columns;
  return out;
}

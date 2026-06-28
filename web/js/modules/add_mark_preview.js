import { applyAddMarkTextOverlayDefaults } from "./add_mark_text_overlay_defaults.js";
import { normalizeMergedAxisTitles } from "./axis_title_merge.js";

const DEFAULT_VL_SCHEMA = "https://vega.github.io/schema/vega-lite/v6.json";

export function createAddMarkPreviewHelpers({ state, cloneSpec, valuesEqual }) {
  function markTailToVegaLiteMark(markUnitId) {
    const tail = String(markUnitId || "").split(".").pop();
    return tail || "point";
  }

  function isErrorIntervalMarkUnit(markUnitId) {
    const tail = String(markUnitId || "").trim().toLowerCase().split(".").pop();
    return tail === "errorbar" || tail === "errorband";
  }

  function layerInheritChannelsForPreview(markUnitId) {
    if (isErrorIntervalMarkUnit(markUnitId)) {
      return ["x", "x2", "y", "y2", "color", "row", "column", "facet"];
    }
    return null;
  }

  function inferVlTypeFromSessionColumns(fieldName) {
    const field = String(fieldName || "").trim();
    if (!field) return "nominal";
    const columns =
      state && state.state && Array.isArray(state.state.dataset_columns) ? state.state.dataset_columns : [];
    const hit = columns.find((col) => col && typeof col === "object" && String(col.name || "").trim() === field);
    if (!hit) return "nominal";
    const inferred = String(hit.inferred_type || "").trim().toLowerCase();
    if (inferred === "numeric") return "quantitative";
    if (inferred === "temporal") return "temporal";
    return "nominal";
  }

  function ensureSeedEncodingTypesForPreview(seeded) {
    if (!seeded || typeof seeded !== "object") return seeded;
    const encoding = seeded.encoding;
    if (!encoding || typeof encoding !== "object") return seeded;
    Object.entries(encoding).forEach(([channel, channelDef]) => {
      if (!channelDef || typeof channelDef !== "object") return;
      const existingType = String(channelDef.type || "").trim().toLowerCase();
      if (existingType) return;
      const field = String(channelDef.field || "").trim();
      if (field) {
        channelDef.type = inferVlTypeFromSessionColumns(field);
        encoding[channel] = channelDef;
        return;
      }
      const aggregate = String(channelDef.aggregate || "").trim().toLowerCase();
      if (aggregate === "count") {
        channelDef.type = "quantitative";
        encoding[channel] = channelDef;
      }
    });
    seeded.encoding = encoding;
    return seeded;
  }

  function buildUnmappedMarkSpec(markId) {
    const session = state.state || {};
    const currentSpec = session.current_spec && typeof session.current_spec === "object" ? session.current_spec : {};
    const schema =
      (typeof currentSpec.$schema === "string" && currentSpec.$schema.trim()) ||
      DEFAULT_VL_SCHEMA;
    const data = currentSpec && typeof currentSpec.data === "object" ? cloneSpec(currentSpec.data) : { values: [{}] };
    return {
      $schema: schema,
      data,
      mark: markTailToVegaLiteMark(markId),
    };
  }

  function pickEncodingChannelsForPreview(encoding, channels) {
    if (!encoding || typeof encoding !== "object") return null;
    if (!Array.isArray(channels) || channels.length === 0) return cloneSpec(encoding);
    const out = {};
    channels.forEach((channel) => {
      const key = String(channel || "").trim();
      if (!key) return;
      if (encoding[key] && typeof encoding[key] === "object") {
        out[key] = cloneSpec(encoding[key]);
      }
    });
    return Object.keys(out).length > 0 ? out : null;
  }

  function coercePositiveIntForPreview(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return null;
    const rounded = Math.round(parsed);
    return rounded > 0 ? rounded : null;
  }

  function sanitizeFacetFieldDefForPreview(definition) {
    if (!definition || typeof definition !== "object") return null;
    const field = String(definition.field || "").trim();
    if (!field) return null;
    return cloneSpec(definition);
  }

  function extractFacetDescriptorForPreview(spec) {
    if (!spec || typeof spec !== "object") return null;
    const encoding = spec.encoding && typeof spec.encoding === "object" ? spec.encoding : {};
    const rowDef = sanitizeFacetFieldDefForPreview(encoding.row);
    const colDef = sanitizeFacetFieldDefForPreview(encoding.column);
    const facetDef = sanitizeFacetFieldDefForPreview(encoding.facet);

    if (rowDef || colDef) {
      const facetClause = {};
      if (rowDef) facetClause.row = rowDef;
      if (colDef) facetClause.column = colDef;
      return { facet: facetClause };
    }

    if (facetDef) {
      const columns = coercePositiveIntForPreview(facetDef.columns);
      if (Object.prototype.hasOwnProperty.call(facetDef, "columns")) {
        delete facetDef.columns;
      }
      const out = { facet: facetDef };
      if (columns !== null) out.columns = columns;
      return out;
    }

    const topFacet = spec.facet;
    if (!topFacet || typeof topFacet !== "object") return null;
    const topRow = sanitizeFacetFieldDefForPreview(topFacet.row);
    const topCol = sanitizeFacetFieldDefForPreview(topFacet.column);
    if (topRow || topCol) {
      const facetClause = {};
      if (topRow) facetClause.row = topRow;
      if (topCol) facetClause.column = topCol;
      return { facet: facetClause };
    }

    const singleFacet = sanitizeFacetFieldDefForPreview(topFacet);
    if (!singleFacet) return null;
    const out = { facet: singleFacet };
    const columns = coercePositiveIntForPreview(spec.columns);
    if (columns !== null) out.columns = columns;
    return out;
  }

  function stripFacetFromViewSpecForPreview(viewSpec) {
    const cleaned = cloneSpec(viewSpec);
    if (cleaned.encoding && typeof cleaned.encoding === "object") {
      const encoding = cloneSpec(cleaned.encoding);
      delete encoding.row;
      delete encoding.column;
      delete encoding.facet;
      if (Object.keys(encoding).length > 0) cleaned.encoding = encoding;
      else delete cleaned.encoding;
    }
    delete cleaned.facet;
    delete cleaned.columns;
    return cleaned;
  }

  function extractFilterTransformsForPreview(spec) {
    if (!spec || typeof spec !== "object") return [];
    const transforms = spec.transform;
    if (!Array.isArray(transforms)) return [];
    return transforms
      .filter((step) => step && typeof step === "object" && Object.prototype.hasOwnProperty.call(step, "filter"))
      .map((step) => cloneSpec(step));
  }

  function mergeFilterTransformsIntoPreviewSeed(seeded, sourceSpec) {
    if (!seeded || typeof seeded !== "object") return;
    const propagated = extractFilterTransformsForPreview(sourceSpec);
    if (!propagated.length) return;
    const existing = Array.isArray(seeded.transform)
      ? seeded.transform.filter((step) => step && typeof step === "object").map((step) => cloneSpec(step))
      : [];
    propagated.forEach((step) => {
      if (existing.some((current) => valuesEqual(current, step))) return;
      existing.push(cloneSpec(step));
    });
    if (existing.length) seeded.transform = existing;
  }

  function normalizeConfidenceIntervalSeedForPreview(seeded, markId) {
    if (!seeded || typeof seeded !== "object") return seeded;
    const tail = String(markId || "").trim().toLowerCase().split(".").pop();
    if (tail !== "errorbar" && tail !== "errorband") return seeded;

    const mark = seeded.mark;
    if (typeof mark === "string") {
      const markType = mark.trim().toLowerCase();
      if (markType === "errorbar" || markType === "errorband") {
        seeded.mark = { type: markType, extent: "ci" };
      }
    } else if (mark && typeof mark === "object") {
      const markType = String(mark.type || "").trim().toLowerCase();
      if (markType === "errorbar" || markType === "errorband") {
        mark.extent = "ci";
        seeded.mark = mark;
      }
    }

    const encoding = seeded.encoding;
    if (!encoding || typeof encoding !== "object") return seeded;
    ["x", "y"].forEach((channel) => {
      const channelDef = encoding[channel];
      if (!channelDef || typeof channelDef !== "object") return;
      const field = String(channelDef.field || "").trim();
      const aggregate = String(channelDef.aggregate || "").trim().toLowerCase();
      if (!field || !aggregate) return;
      delete channelDef.aggregate;
      if (channelDef.axis && typeof channelDef.axis === "object") {
        const title = String(channelDef.axis.title || "").trim();
        if (title.startsWith(`${aggregate}(`) && title.endsWith(")")) {
          channelDef.axis.title = field;
        }
      }
      encoding[channel] = channelDef;
    });

    const colorDef = encoding.color;
    if (colorDef && typeof colorDef === "object") {
      const colorField = String(colorDef.field || "").trim();
      if (colorField) {
        let detailDef = encoding.detail;
        if (!detailDef || typeof detailDef !== "object") detailDef = {};
        detailDef.field = colorField;
        const colorType = String(colorDef.type || "").trim();
        if (colorType) detailDef.type = colorType;
        encoding.detail = detailDef;
      }
    }

    seeded.encoding = encoding;
    return seeded;
  }

  function addMarkPreviewSeedSpec(
    markId,
    inheritedChannels = null,
    filterSourceSpec = null,
    encodingSourceSpec = null
  ) {
    const session = state.state || {};
    const currentSpec = session.current_spec && typeof session.current_spec === "object" ? session.current_spec : {};
    const schema =
      (typeof currentSpec.$schema === "string" && currentSpec.$schema.trim()) ||
      DEFAULT_VL_SCHEMA;
    const rootTrackId = String(session.root_track_id || "").trim();
    const tracks = session.mark_tracks && typeof session.mark_tracks === "object" ? session.mark_tracks : {};
    const rootTrack = rootTrackId && tracks[rootTrackId] ? tracks[rootTrackId] : null;
    const rootSpec = rootTrack && rootTrack.spec && typeof rootTrack.spec === "object" ? rootTrack.spec : currentSpec;

    const seeded = {
      $schema: schema,
      mark: markTailToVegaLiteMark(markId),
    };
    if (rootSpec && typeof rootSpec.data === "object") {
      seeded.data = cloneSpec(rootSpec.data);
    } else if (currentSpec && typeof currentSpec.data === "object") {
      seeded.data = cloneSpec(currentSpec.data);
    }
    const sourceSpec =
      encodingSourceSpec && typeof encodingSourceSpec === "object" ? encodingSourceSpec : rootSpec;
    if (sourceSpec && typeof sourceSpec.encoding === "object") {
      const picked = pickEncodingChannelsForPreview(sourceSpec.encoding, inheritedChannels);
      if (picked) seeded.encoding = picked;
    }
    if (filterSourceSpec && typeof filterSourceSpec === "object") {
      mergeFilterTransformsIntoPreviewSeed(seeded, filterSourceSpec);
    }
    return ensureSeedEncodingTypesForPreview(
      normalizeConfidenceIntervalSeedForPreview(normalizeRuleSeedSpecForPreview(seeded), markId)
    );
  }

  function markTypeTokenFromSpecLocal(spec) {
    if (!spec || typeof spec !== "object") return "";
    const mark = spec.mark;
    if (typeof mark === "string") return String(mark || "").trim().toLowerCase();
    if (mark && typeof mark === "object") return String(mark.type || "").trim().toLowerCase();
    return "";
  }

  function normalizeRuleSeedSpecForPreview(spec) {
    if (!spec || typeof spec !== "object") return spec;
    if (markTypeTokenFromSpecLocal(spec) !== "rule") return spec;
    const encoding = spec.encoding;
    if (!encoding || typeof encoding !== "object") return spec;

    let sourceDef = null;
    if (encoding.x && typeof encoding.x === "object" && String(encoding.x.field || "").trim()) {
      sourceDef = encoding.x;
    } else if (encoding.y && typeof encoding.y === "object" && String(encoding.y.field || "").trim()) {
      sourceDef = encoding.y;
    }
    if (!sourceDef) return spec;

    const sourceField = String(sourceDef.field || "").trim();
    if (!sourceField) return spec;
    const sourceType = String(sourceDef.type || "").trim().toLowerCase();
    const hasBin = (sourceDef.bin && typeof sourceDef.bin === "object") || sourceDef.bin === true;
    const isQuantitative = sourceType === "quantitative" || hasBin;

    const nextX = { field: sourceField };
    if (isQuantitative) {
      nextX.type = "quantitative";
      nextX.aggregate = "mean";
    } else if (sourceType) {
      nextX.type = sourceType;
    } else {
      nextX.type = "nominal";
    }
    const nextEncoding = { x: nextX };
    if (encoding.color && typeof encoding.color === "object") {
      nextEncoding.color = cloneSpec(encoding.color);
    }
    spec.encoding = nextEncoding;
    return spec;
  }

  function deepMergeForPreview(base, patch) {
    if (!patch || typeof patch !== "object") return base;
    Object.entries(patch).forEach(([key, value]) => {
      if (value && typeof value === "object" && !Array.isArray(value) && base[key] && typeof base[key] === "object" && !Array.isArray(base[key])) {
        deepMergeForPreview(base[key], value);
        return;
      }
      if (value && typeof value === "object") {
        base[key] = cloneSpec(value);
      } else {
        base[key] = value;
      }
    });
    return base;
  }

  function composePanelSpecForPreview(trackSpecs, schema) {
    if (!Array.isArray(trackSpecs) || trackSpecs.length === 0) return null;
    if (trackSpecs.length === 1) return cloneSpec(trackSpecs[0]);

    const mergedConfig = {};
    let panelTitle = null;
    let panelWidth = null;
    let panelHeight = null;
    trackSpecs.forEach((spec) => {
      if (!spec || typeof spec !== "object") return;
      if (spec.config && typeof spec.config === "object") {
        deepMergeForPreview(mergedConfig, spec.config);
      }
      if (Object.prototype.hasOwnProperty.call(spec, "title")) panelTitle = cloneSpec(spec.title);
      if (Object.prototype.hasOwnProperty.call(spec, "width")) panelWidth = cloneSpec(spec.width);
      if (Object.prototype.hasOwnProperty.call(spec, "height")) panelHeight = cloneSpec(spec.height);
    });

    let selectedFacetDescriptor = null;
    trackSpecs.some((spec) => {
      const descriptor = extractFacetDescriptorForPreview(spec);
      if (!descriptor) return false;
      selectedFacetDescriptor = descriptor;
      return true;
    });

    let sharedData = null;
    let sharedDataValid = true;
    trackSpecs.forEach((spec) => {
      if (!sharedData && spec && typeof spec.data === "object") {
        sharedData = cloneSpec(spec.data);
        return;
      }
      if (
        sharedDataValid &&
        spec &&
        typeof spec.data === "object" &&
        !valuesEqual(spec.data, sharedData)
      ) {
        sharedDataValid = false;
      }
    });
    if (!sharedDataValid) sharedData = null;
    const children = trackSpecs.map((spec) => {
      let child = cloneSpec(spec);
      delete child.$schema;
      if (sharedData && child.data && valuesEqual(child.data, sharedData)) delete child.data;
      delete child.config;
      delete child.title;
      delete child.width;
      delete child.height;
      if (selectedFacetDescriptor) {
        child = stripFacetFromViewSpecForPreview(child);
      }
      return child;
    });
    const panelSpec = selectedFacetDescriptor
      ? { $schema: schema, facet: cloneSpec(selectedFacetDescriptor.facet), spec: { layer: children } }
      : { $schema: schema, layer: children };
    if (selectedFacetDescriptor && selectedFacetDescriptor.columns) {
      panelSpec.columns = selectedFacetDescriptor.columns;
    }
    if (sharedData) panelSpec.data = sharedData;
    if (Object.keys(mergedConfig).length > 0) panelSpec.config = mergedConfig;
    if (panelTitle !== null) panelSpec.title = panelTitle;
    if (panelWidth !== null) panelSpec.width = panelWidth;
    if (panelHeight !== null) panelSpec.height = panelHeight;
    return normalizeMergedAxisTitles(panelSpec);
  }

  function composeFromPanelsForPreview(markTracks, markPanels, direction, baseSchema) {
    if (!Array.isArray(markPanels) || markPanels.length === 0) return null;
    const schema = String(baseSchema || DEFAULT_VL_SCHEMA);
    const panelSpecs = [];
    markPanels.forEach((panel) => {
      const trackIds = Array.isArray(panel && panel.track_ids) ? panel.track_ids : [];
      const specs = [];
      trackIds.forEach((trackId) => {
        const track = markTracks && typeof markTracks === "object" ? markTracks[trackId] : null;
        if (!track || !track.spec || typeof track.spec !== "object") return;
        specs.push(cloneSpec(track.spec));
      });
      const panelSpec = composePanelSpecForPreview(specs, schema);
      if (panelSpec) panelSpecs.push(panelSpec);
    });
    if (panelSpecs.length === 0) return null;
    if (panelSpecs.length === 1) return panelSpecs[0];

    const concatKey = direction === "vconcat" ? "vconcat" : "hconcat";
    const children = panelSpecs.map((panelSpec) => {
      const child = cloneSpec(panelSpec);
      delete child.$schema;
      return child;
    });
    return {
      $schema: schema,
      [concatKey]: children,
      resolve: {
        scale: concatKey === "vconcat" ? { y: "independent" } : { x: "independent" },
      },
    };
  }

  function buildAddMarkPreviewSpec(markId, composeMode, directionOverride = null) {
    const session = state.state || {};
    const currentSpec = session.current_spec && typeof session.current_spec === "object" ? session.current_spec : null;
    const markTracks =
      session.mark_tracks && typeof session.mark_tracks === "object" ? cloneSpec(session.mark_tracks) : null;
    const markPanels = Array.isArray(session.mark_panels) ? cloneSpec(session.mark_panels) : null;
    if (!currentSpec || !markTracks || !markPanels || markPanels.length === 0) {
      return buildUnmappedMarkSpec(markId);
    }

    const schema =
      (typeof currentSpec.$schema === "string" && currentSpec.$schema.trim()) ||
      DEFAULT_VL_SCHEMA;
    const activeTrackId = String(session.active_track_id || "").trim();
    const activeTrack = activeTrackId && markTracks[activeTrackId] ? markTracks[activeTrackId] : null;
    const compose = String(composeMode || "layer").trim().toLowerCase();
    const direction = directionOverride || session.juxtapose_direction || state.markComposeDirection || "hconcat";
    const previewTrackId = `preview_track_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    let panelId = "";

    if (compose === "layer") {
      panelId = activeTrack && activeTrack.panel_id ? String(activeTrack.panel_id) : "";
      if (!panelId && markPanels[0] && markPanels[0].panel_id) panelId = String(markPanels[0].panel_id);
      if (!panelId) {
        panelId = "preview_panel_1";
        markPanels.push({ panel_id: panelId, track_ids: [] });
      }
      let panel = markPanels.find((item) => String(item && item.panel_id ? item.panel_id : "") === panelId);
      if (!panel) {
        panel = { panel_id: panelId, track_ids: [] };
        markPanels.push(panel);
      }
      if (!Array.isArray(panel.track_ids)) panel.track_ids = [];
      panel.track_ids.push(previewTrackId);
    } else {
      panelId = `preview_panel_${markPanels.length + 1}`;
      markPanels.push({ panel_id: panelId, track_ids: [previewTrackId] });
    }

    let inheritedChannels = null;
    if (compose === "juxtapose") {
      inheritedChannels = direction === "vconcat" ? ["x"] : ["y"];
    } else if (compose === "layer") {
      inheritedChannels = layerInheritChannelsForPreview(markId);
    }
    let layerEncodingSourceSpec = null;
    if (compose === "layer") {
      if (activeTrack && activeTrack.spec && typeof activeTrack.spec === "object") {
        layerEncodingSourceSpec = activeTrack.spec;
      }
      const activeIsInterval = isErrorIntervalMarkUnit(activeTrack && activeTrack.selected_mark);
      const nextIsInterval = isErrorIntervalMarkUnit(markId);
      if (activeIsInterval && !nextIsInterval) {
        const panel = markPanels.find((item) => String(item && item.panel_id ? item.panel_id : "") === panelId);
        const trackIds = Array.isArray(panel && panel.track_ids) ? panel.track_ids : [];
        for (let idx = trackIds.length - 1; idx >= 0; idx -= 1) {
          const candidateTrackId = String(trackIds[idx] || "").trim();
          if (!candidateTrackId) continue;
          const candidateTrack = markTracks[candidateTrackId];
          if (!candidateTrack || !candidateTrack.spec || typeof candidateTrack.spec !== "object") continue;
          if (isErrorIntervalMarkUnit(candidateTrack.selected_mark)) continue;
          layerEncodingSourceSpec = candidateTrack.spec;
          break;
        }
      }
    }
    let layerFilterSourceSpec = null;
    if (compose === "layer") {
      if (activeTrack && activeTrack.spec && typeof activeTrack.spec === "object") {
        layerFilterSourceSpec = activeTrack.spec;
      } else {
        const rootTrackId = String(session.root_track_id || "").trim();
        const rootTrack = rootTrackId && markTracks[rootTrackId] ? markTracks[rootTrackId] : null;
        if (rootTrack && rootTrack.spec && typeof rootTrack.spec === "object") {
          layerFilterSourceSpec = rootTrack.spec;
        } else if (currentSpec && typeof currentSpec === "object") {
          layerFilterSourceSpec = currentSpec;
        }
      }
    }

    const datasetColumns =
      session && Array.isArray(session.dataset_columns) ? session.dataset_columns : [];
    let previewSeedSpec = addMarkPreviewSeedSpec(
      markId,
      inheritedChannels,
      layerFilterSourceSpec,
      layerEncodingSourceSpec
    );
    if (compose === "layer" && markTailToVegaLiteMark(markId) === "text") {
      previewSeedSpec = applyAddMarkTextOverlayDefaults({
        seededSpec: previewSeedSpec,
        sourceSpec:
          (layerEncodingSourceSpec && typeof layerEncodingSourceSpec === "object" && layerEncodingSourceSpec) ||
          (layerFilterSourceSpec && typeof layerFilterSourceSpec === "object" && layerFilterSourceSpec) ||
          (currentSpec && typeof currentSpec === "object" && currentSpec) ||
          null,
        datasetColumns,
        themeHint:
          (layerEncodingSourceSpec && typeof layerEncodingSourceSpec === "object" && layerEncodingSourceSpec) ||
          (currentSpec && typeof currentSpec === "object" && currentSpec) ||
          null,
        cloneSpec,
      });
    }

    markTracks[previewTrackId] = {
      track_id: previewTrackId,
      panel_id: panelId,
      selected_mark: markId,
      spec: previewSeedSpec,
    };

    return composeFromPanelsForPreview(markTracks, markPanels, direction, schema) || currentSpec;
  }

  return {
    buildUnmappedMarkSpec,
    composeFromPanelsForPreview,
    buildAddMarkPreviewSpec,
  };
}

export function createPendingLabelHelpers({
  enableFallbackWarn,
  warnedFallbackKeys,
  encodePropertyFixedChannelFromActionId,
  titleCaseToken,
}) {
  function normalizeLabelToken(raw) {
    return String(raw || "")
      .replace(/[_\-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function titleCaseLabelToken(raw) {
    const normalized = normalizeLabelToken(raw);
    if (!normalized) return "";
    return normalized
      .split(" ")
      .map((token) => token.charAt(0).toUpperCase() + token.slice(1))
      .join(" ");
  }

  function pendingKindFallbackLabel(kind) {
    const token = String(kind || "").trim().toLowerCase();
    if (token === "field_mapping") return "Field selection";
    if (token === "palette_select") return "Palette choice";
    if (token === "multi_enum") return "Selected values";
    if (token === "enum") return "Select option";
    if (token === "number") return "Numeric value";
    if (token === "text") return "Text value";
    if (token === "boolean") return "Toggle option";
    if (token === "date") return "Date value";
    return "Value";
  }

  function fallbackPendingControlLabel(pending) {
    const pointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "");
    const tokens = pointer.split("/").filter((part) => part.length > 0);
    if (tokens.length >= 3 && tokens[0] === "encoding" && tokens[tokens.length - 1] === "field") {
      const channel = tokens[1];
      if (channel === "x" || channel === "y") return `${channel.toUpperCase()} variable`;
      if (channel === "theta") return "Theta variable";
      return `${channel} variable`;
    }
    if (
      tokens.length >= 3 &&
      tokens[tokens.length - 2] === "domain" &&
      (tokens[tokens.length - 1] === "0" || tokens[tokens.length - 1] === "1")
    ) {
      return tokens[tokens.length - 1] === "0" ? "Domain min" : "Domain max";
    }
    if (
      tokens.length >= 3 &&
      tokens[tokens.length - 2] === "range" &&
      (tokens[tokens.length - 1] === "0" || tokens[tokens.length - 1] === "1")
    ) {
      return tokens[tokens.length - 1] === "0" ? "Range min" : "Range max";
    }
    const tail = tokens.length ? tokens[tokens.length - 1] : "";
    const tailLabel = titleCaseLabelToken(tail);
    if (tailLabel) return tailLabel;
    return pendingKindFallbackLabel(String(pending && pending.kind ? pending.kind : ""));
  }

  function warnPendingLabelFallback(pending, label) {
    if (!enableFallbackWarn) return;
    const action = String(pending && pending.action_unit_id ? pending.action_unit_id : "");
    const pointer = String(pending && pending.target_json_pointer ? pending.target_json_pointer : "");
    const key = `${action}::${pointer}`;
    if (warnedFallbackKeys.has(key)) return;
    warnedFallbackKeys.add(key);
    try {
      // eslint-disable-next-line no-console
      console.warn(`[pending-label-fallback] ${label} <- ${action} @ ${pointer}`);
    } catch (_) {
      // No-op.
    }
  }

  function pendingControlLabel(pending) {
    const explicit = String((pending && pending.display_label) || "").trim();
    if (explicit) return explicit;
    if (String(pending.action_unit_id || "") === "transform.apply.aggregate") {
      if (String(pending.apply_mode || "") === "aggregate_target_channel") return "Aggregate output axis";
      if (String(pending.target_json_pointer || "").includes("/aggregate/0/op")) return "Aggregate operation";
    }
    if (String(pending.apply_mode || "") === "transform_semantic") {
      const semanticKey = String(pending.semantic_key || "");
      const transformOp = String(pending.transform_op || "");
      if (semanticKey === "window_profile") return "Window analysis";
      if (semanticKey === "window_span") return "Moving window size";
      if (semanticKey === "window_offset") return "Offset steps";
      if (semanticKey === "window_buckets") return "Bucket count";
      if (semanticKey === "filter_field") return "Filter field";
      if (semanticKey === "filter_mode") return "Filter mode";
      if (semanticKey === "filter_nominal_values") return "Categories";
      if (semanticKey === "filter_numeric_min") return "Min value";
      if (semanticKey === "filter_numeric_max") return "Max value";
      if (semanticKey === "filter_temporal_start") return "Start date";
      if (semanticKey === "filter_temporal_end") return "End date";
      if (semanticKey === "source_field") return transformOp === "window" ? "Value field" : "Transform source field";
      if (semanticKey === "target_channel") return transformOp === "window" ? "Window output axis" : "Transform target axis";
      if (semanticKey === "groupby_fields") return "Group by fields";
      if (semanticKey === "aggregate_op") return "Aggregate operation";
      if (semanticKey === "key_field") return "Impute key field";
      if (semanticKey === "on_field") return "Regression x field";
      if (semanticKey === "regression_method") return "Regression method";
      if (semanticKey === "regression_order") return "Polynomial order";
    }
    if (String(pending.apply_mode || "") === "encoding_semantic") {
      const semanticKey = String(pending.semantic_key || "");
      if (semanticKey === "encode_transform_mode") return "Field transform";
      if (semanticKey === "encode_theta_stack_mode") return "Theta stack";
      if (semanticKey === "encode_aggregate_op") return "Aggregate operation";
      if (semanticKey === "encode_bin_maxbins") return "Bin granularity";
      if (semanticKey === "encode_dual_bin_color_mode") return "Dual-bin color strategy";
      if (semanticKey === "encode_bar_color_layout") return "Bar layout";
      if (semanticKey === "encode_property_value_source") return "Mapping source";
      if (semanticKey === "encode_property_fixed_value") {
        const channel = encodePropertyFixedChannelFromActionId(String(pending.action_unit_id || ""));
        if (channel) return `Fixed ${channel}`;
        return "Fixed value";
      }
      if (semanticKey === "encode_property_image_height") return "Image height";
    }
    if (String(pending.apply_mode || "") === "facet_semantic") {
      const semanticKey = String(pending.semantic_key || "");
      if (semanticKey === "facet_layout_mode") return "Facet layout";
      if (semanticKey === "facet_field") return "Facet variable";
      if (semanticKey === "facet_grid_columns") return "Grid columns";
    }
    if (String(pending.apply_mode || "") === "scale_semantic") {
      const semanticKey = String(pending.semantic_key || "");
      if (semanticKey === "scale_type") return "Scale type";
      if (semanticKey === "scale_domain_min") return "Domain min";
      if (semanticKey === "scale_domain_max") return "Domain max";
      if (semanticKey === "scale_domain_mode") return "Category mode";
      if (semanticKey === "scale_domain_categories") return "Categories";
      if (semanticKey === "scale_range_min") return "Range min";
      if (semanticKey === "scale_range_max") return "Range max";
      if (semanticKey === "scale_reverse") return "Reverse";
      if (semanticKey === "scale_nice") return "Nice";
      if (semanticKey === "scale_zero") return "Include zero";
      if (semanticKey === "scale_clamp") return "Clamp";
      if (semanticKey === "scale_scheme") return "Color scheme";
      if (semanticKey === "scale_interpolate") return "Interpolate";
      if (semanticKey === "scale_base") return "Log base";
      if (semanticKey === "scale_exponent") return "Pow exponent";
      if (semanticKey === "scale_constant") return "Symlog constant";
      if (semanticKey === "scale_resolve_x") return "X scale resolve";
      if (semanticKey === "scale_resolve_y") return "Y scale resolve";
    }
    const ptr = String(pending.target_json_pointer || "");
    const tokens = ptr.split("/").filter((t) => t.length > 0);
    const channel = tokens.length >= 2 && tokens[0] === "encoding" ? tokens[1] : "";

    if (pending.kind === "field_mapping") {
      return "Variable mapping";
    }
    if (pending.kind === "palette_select") {
      return "Color palette";
    }
    if (ptr.endsWith("/axis/titleFontSize")) return "Axis title font size";
    if (ptr.endsWith("/axis/tickCount")) return "Tick count";
    if (ptr.endsWith("/axis/grid")) return "Show grid";
    if (ptr.endsWith("/axis/labelFontSize")) return "Tick label font size";
    if (ptr.endsWith("/legend/orient")) return "Legend position";
    if (ptr.endsWith("/scale/nice")) return "Use nice scale";
    if (ptr.endsWith("/scale/domain/0")) return "Scale domain min";
    if (ptr.endsWith("/scale/domain/1")) return "Scale domain max";
    if (ptr.endsWith("/title")) return "Chart title";
    if (ptr.endsWith("/config/view/continuousWidth")) return "Continuous width";
    if (ptr.endsWith("/config/view/continuousHeight")) return "Continuous height";
    if (ptr.endsWith("/width")) return "Chart width";
    if (ptr.endsWith("/height")) return "Chart height";
    const fallback = fallbackPendingControlLabel(pending);
    warnPendingLabelFallback(pending, fallback);
    return fallback;
  }

  function pendingDefaultSourceLabel(pending) {
    const token = String((pending && pending.default_source) || "").trim().toLowerCase();
    if (!token) return "";
    if (token === "current_chart") return "Current";
    if (token === "root_chart_inherit") return "Root";
    if (token === "context") return "Evidence:Context";
    if (token === "action") return "Evidence:Action";
    if (token === "global") return "Evidence:Global";
    if (token === "ranked_candidate") return "Ranked";
    if (token === "rule_default") return "Rule";
    return token;
  }

  return {
    normalizeLabelToken,
    titleCaseLabelToken,
    pendingKindFallbackLabel,
    fallbackPendingControlLabel,
    warnPendingLabelFallback,
    pendingControlLabel,
    pendingDefaultSourceLabel,
  };
}

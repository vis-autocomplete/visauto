export function createCodePanelHelpers({
  state,
  el,
  cloneSpec,
  escapeHtml,
  getDisplayedCurrentSpec,
}) {
  const CODE_FONT_MIN_PX = 9;
  const CODE_FONT_MAX_PX = 18;
  const CODE_FONT_DEFAULT_PX = 11;

  function clampCodeFontSize(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return CODE_FONT_DEFAULT_PX;
    return Math.max(CODE_FONT_MIN_PX, Math.min(CODE_FONT_MAX_PX, Math.round(numeric)));
  }

  function currentCodeFontSizePx() {
    const existing = Number(state.codeFontSizePx);
    const clamped = clampCodeFontSize(existing);
    state.codeFontSizePx = clamped;
    return clamped;
  }

  function applyCodeFontSizeToViewImpl() {
    if (!(el.codeView instanceof HTMLElement)) return;
    el.codeView.style.fontSize = `${currentCodeFontSizePx()}px`;
  }

  function syncCodeFontSizeUiImpl() {
    applyCodeFontSizeToViewImpl();
    const sizePx = currentCodeFontSizePx();
    if (el.codeFontDecreaseButton instanceof HTMLButtonElement) {
      el.codeFontDecreaseButton.disabled = sizePx <= CODE_FONT_MIN_PX;
      el.codeFontDecreaseButton.title = `Decrease code font size (${sizePx}px)`;
    }
    if (el.codeFontIncreaseButton instanceof HTMLButtonElement) {
      el.codeFontIncreaseButton.disabled = sizePx >= CODE_FONT_MAX_PX;
      el.codeFontIncreaseButton.title = `Increase code font size (${sizePx}px)`;
    }
  }

  function adjustCodeFontSizeImpl(delta) {
    const next = clampCodeFontSize(currentCodeFontSizePx() + Number(delta || 0));
    if (next === currentCodeFontSizePx()) {
      syncCodeFontSizeUiImpl();
      return next;
    }
    state.codeFontSizePx = next;
    syncCodeFontSizeUiImpl();
    return next;
  }

  function stripDataFromSpecImpl(spec) {
    if (!spec || typeof spec !== "object") return null;
    const cleaned = cloneSpec(spec);
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach((item) => walk(item));
        return;
      }
      delete node.data;
      delete node.datasets;
      Object.values(node).forEach((value) => walk(value));
    };
    walk(cleaned);
    return cleaned;
  }

  function isJsonPrimitive(value) {
    return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  }

  function formatSpecNodeForCodeImpl(value, indentLevel = 0, parentKey = "") {
    const indent = "  ".repeat(indentLevel);
    if (value === undefined || typeof value === "function" || typeof value === "symbol") {
      return "null";
    }
    if (Array.isArray(value)) {
      const inlineDomain = String(parentKey || "").trim() === "domain" && value.every((item) => isJsonPrimitive(item));
      if (inlineDomain) {
        return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
      }
      if (value.length === 0) return "[]";
      const lines = value.map((item) => `${"  ".repeat(indentLevel + 1)}${formatSpecNodeForCodeImpl(item, indentLevel + 1, "")}`);
      return `[\n${lines.join(",\n")}\n${indent}]`;
    }
    if (value && typeof value === "object") {
      const entries = Object.entries(value).filter(([, item]) => item !== undefined && typeof item !== "function" && typeof item !== "symbol");
      if (entries.length === 0) return "{}";
      const lines = entries.map(([key, item]) => {
        const keyToken = JSON.stringify(key);
        const rendered = formatSpecNodeForCodeImpl(item, indentLevel + 1, key);
        return `${"  ".repeat(indentLevel + 1)}${keyToken}: ${rendered}`;
      });
      return `{\n${lines.join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(value);
  }

  function codeTextForSpecImpl(spec) {
    const cleaned = stripDataFromSpecImpl(spec) || {};
    return formatSpecNodeForCodeImpl(cleaned, 0, "");
  }

  function renderLineNumberedCodeImpl(rows, opts = {}) {
    const lines = Array.isArray(rows) ? rows : [];
    const minLines = Number.isFinite(Number(opts.minLines)) ? Math.max(0, Number(opts.minLines)) : 0;
    const totalLines = Math.max(lines.length, minLines);
    const hint = String(opts.hint || "").trim();
    const html = [];
    if (hint) html.push(`<div class="code-empty-inline">${escapeHtml(hint)}</div>`);
    html.push("<div class='code-grid'>");
    for (let idx = 0; idx < totalLines; idx += 1) {
      const row = idx < lines.length ? lines[idx] : null;
      const kind = String((row && row.kind) || "context");
      const text = String((row && row.text) || "");
      const rowClass = row ? `code-row ${kind}` : "code-row context empty";
      const rendered = text.length ? escapeHtml(text) : "&nbsp;";
      html.push(
        `<div class="${rowClass}"><span class="code-ln">${idx + 1}</span><span class="code-src">${rendered}</span></div>`
      );
    }
    html.push("</div>");
    return html.join("");
  }

  function renderCodeCurrentImpl() {
    syncCodeFontSizeUiImpl();
    const currentSpec = getDisplayedCurrentSpec();
    if (!currentSpec) {
      state.codeClipboardText = "";
      el.codeView.innerHTML = renderLineNumberedCodeImpl([], {
        hint: "No design spec yet.",
      });
      return;
    }
    const payload = codeTextForSpecImpl(currentSpec);
    state.codeClipboardText = payload;
    el.codeView.innerHTML = renderLineNumberedCodeImpl(
      payload.split("\n").map((line) => ({ text: line, kind: "context" })),
      {}
    );
  }

  function scrollCodeViewToDiffCenterImpl() {
    if (!(el.codeView instanceof HTMLElement)) return;
    const changedRows = Array.from(el.codeView.querySelectorAll(".code-row.added, .code-row.removed"));
    if (changedRows.length === 0) return;
    const first = changedRows[0];
    const last = changedRows[changedRows.length - 1];
    if (!(first instanceof HTMLElement) || !(last instanceof HTMLElement)) return;
    const firstTop = Number(first.offsetTop || 0);
    const lastBottom = Number(last.offsetTop || 0) + Number(last.offsetHeight || 0);
    const diffCenter = (firstTop + lastBottom) / 2;
    const targetTop = Math.max(0, diffCenter - el.codeView.clientHeight / 2);
    try {
      el.codeView.scrollTo({ top: targetTop, behavior: "auto" });
    } catch (_) {
      el.codeView.scrollTop = targetTop;
    }
  }

  function queueCodeDiffAutoScrollImpl() {
    if (!(el.codeView instanceof HTMLElement)) return;
    window.requestAnimationFrame(() => {
      scrollCodeViewToDiffCenterImpl();
    });
  }

  function splitCodeLinesImpl(text) {
    const raw = String(text || "");
    const trimmed = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    if (!trimmed) return [];
    return trimmed.split("\n");
  }

  function normalizeLineForDiffImpl(line) {
    // Keep rendering untouched; this is comparison-only normalization.
    return String(line || "")
      .replace(/\t/g, " ")
      .replace(/^[ \t]+/, "")
      .replace(/[ \t]+$/, "");
  }

  function normalizedTextForDiffImpl(lines) {
    const source = Array.isArray(lines) ? lines : [];
    return `${source.map((line) => normalizeLineForDiffImpl(line)).join("\n")}\n`;
  }

  function renderCodeDiffImpl(baseSpec, candidateSpec) {
    syncCodeFontSizeUiImpl();
    const baseText = `${codeTextForSpecImpl(baseSpec)}\n`;
    const nextText = `${codeTextForSpecImpl(candidateSpec)}\n`;
    const diffImpl = typeof Diff !== "undefined" && Diff && typeof Diff.diffLines === "function" ? Diff : null;
    if (!diffImpl) {
      state.codeClipboardText = nextText.replace(/\n$/, "");
      el.codeView.innerHTML = renderLineNumberedCodeImpl(
        nextText.replace(/\n$/, "").split("\n").map((line) => ({ text: line, kind: "context" })),
        {}
      );
      return;
    }
    const baseRawLines = splitCodeLinesImpl(baseText);
    const nextRawLines = splitCodeLinesImpl(nextText);
    const baseNormalized = normalizedTextForDiffImpl(baseRawLines);
    const nextNormalized = normalizedTextForDiffImpl(nextRawLines);
    const parts = diffImpl.diffLines(baseNormalized, nextNormalized);
    const rows = [];
    let baseIdx = 0;
    let nextIdx = 0;
    parts.forEach((part) => {
      const kind = part.added ? "added" : part.removed ? "removed" : "context";
      const prefix = part.added ? "+" : part.removed ? "-" : " ";
      const normalizedLines = splitCodeLinesImpl(String(part.value || ""));
      const lineCount = normalizedLines.length;
      if (lineCount <= 0) return;
      let displayLines = [];
      if (part.added) {
        displayLines = nextRawLines.slice(nextIdx, nextIdx + lineCount);
        nextIdx += lineCount;
      } else if (part.removed) {
        displayLines = baseRawLines.slice(baseIdx, baseIdx + lineCount);
        baseIdx += lineCount;
      } else {
        // For context lines, prefer the candidate-side rendering text.
        displayLines = nextRawLines.slice(nextIdx, nextIdx + lineCount);
        baseIdx += lineCount;
        nextIdx += lineCount;
      }
      displayLines.forEach((line) => {
        rows.push({ text: `${prefix}${line}`, kind });
      });
    });
    state.codeClipboardText = rows.map((row) => row.text).join("\n");
    el.codeView.innerHTML = `<div class='diff-header'>Current -> Preview</div>${renderLineNumberedCodeImpl(rows, {})}`;
    queueCodeDiffAutoScrollImpl();
  }

  return {
    stripDataFromSpecImpl,
    renderLineNumberedCodeImpl,
    renderCodeCurrentImpl,
    renderCodeDiffImpl,
    adjustCodeFontSizeImpl,
    syncCodeFontSizeUiImpl,
  };
}

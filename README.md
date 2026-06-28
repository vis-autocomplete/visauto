# visauto

`visauto` is the static UI shell for VisAuto. It owns screens, cards, preview rendering, upload/example dataset UX, history UI, export controls, styles, and static build output.

Repository: https://github.com/vis-autocomplete/visauto

## Scope

Included:

- UI shell and browser assets.
- Card and action-row rendering.
- Preview and chart rendering UI.
- Upload and example dataset UX.
- History and export UI.
- Static build pipeline.

Excluded:

- Contracts source of truth.
- Vega-Lite analysis and graph building.
- Recommendation ranking/materialization source code ownership.
- Any Python runtime/session compute endpoint.

## Runtime Dependencies

- `recommendation-engine`: browser-side recommendation/session compute.
- `artifacts/graph_data.json`: graph artifact produced by `vl-graph`.
- `web/js/vendor/recommendation-engine/contracts-runtime.json`: pinned contract artifact produced by `contracts`.

This repository currently uses a vendored copy under `web/js/vendor/recommendation-engine` so the static app can run without a bundler. Refresh it from `recommendation-engine/src` whenever the engine changes.

## Static Build

```sh
npm run check
npm run build
```

The static site is emitted to `docs/`. It includes:

- `docs/assets/bootstrap.json`
- `docs/assets/contracts-runtime.json`
- `docs/assets/graph_data.json`
- `docs/assets/datasets.json`
- JavaScript, CSS, fonts, and example datasets

## Server Policy

Default deployment is static. A development server, if added later, must stay limited to static/bootstrap/example datasets/health/metrics.

Do not reintroduce Python recommendation/session compute. `/api/session*` must remain absent or hard-broken with `410 legacy_runtime_endpoint_removed`.

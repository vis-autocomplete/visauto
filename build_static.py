#!/usr/bin/env python3
"""Build the VisAuto static site.

Generates:
  docs/
  docs/index.html
  docs/assets/bootstrap.json
  docs/assets/contracts-runtime.json
  docs/assets/graph_data.json
  docs/assets/datasets.json
  docs/assets/js/
  docs/assets/styles.css
  docs/fonts/
  docs/data/
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
DATA_DIR = ROOT / "data"
FONT_DIR = ROOT / "avenir"
ARTIFACTS_DIR = ROOT / "artifacts"
CONTRACT_RUNTIME = WEB_DIR / "js" / "vendor" / "recommendation-engine" / "contracts-runtime.json"
GRAPH_DATA = ARTIFACTS_DIR / "graph_data.json"
NODE_DESCRIPTIONS = ARTIFACTS_DIR / "node_descriptions.json"
DOCS = ROOT / "docs"

ALLOWED_DATASET_EXTENSIONS = {".csv", ".json"}


def read_json(path: Path, fallback: Any) -> Any:
    if not path.exists():
        return fallback
    loaded = json.loads(path.read_text(encoding="utf-8"))
    return loaded if loaded is not None else fallback


def build_bootstrap_json() -> dict[str, Any]:
    contract_payload = read_json(CONTRACT_RUNTIME, {})
    if not isinstance(contract_payload, dict):
        contract_payload = {}

    graph_data = read_json(GRAPH_DATA, {})
    if not isinstance(graph_data, dict):
        graph_data = {}

    node_descriptions = read_json(NODE_DESCRIPTIONS, {})
    if not isinstance(node_descriptions, dict):
        node_descriptions = {}

    return {
        **contract_payload,
        "graph_data": graph_data,
        "node_descriptions": node_descriptions,
    }


def build_datasets_json() -> dict[str, Any]:
    if not DATA_DIR.exists():
        return {"datasets": [], "default_dataset": None}

    datasets = []
    default_name = "cars.json"
    for path in sorted(DATA_DIR.iterdir(), key=lambda p: p.name.lower()):
        if not path.is_file():
            continue
        if path.suffix.lower() not in ALLOWED_DATASET_EXTENSIONS:
            continue
        datasets.append(
            {
                "name": path.name,
                "format": path.suffix.lower().lstrip("."),
                "is_default": path.name == default_name,
                "download_url": f"./data/{path.name}",
            }
        )

    found_default = default_name if any(item["name"] == default_name for item in datasets) else None
    return {"datasets": datasets, "default_dataset": found_default}


def copy_if_exists(src: Path, dst: Path) -> None:
    if src.exists():
        shutil.copy2(src, dst)


def main() -> None:
    print("Building static site into docs/ ...")

    for subdir in ["assets", "fonts", "data"]:
        target = DOCS / subdir
        if target.exists():
            shutil.rmtree(target)

    DOCS.mkdir(exist_ok=True)
    assets_dir = DOCS / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    shutil.copytree(WEB_DIR / "js", assets_dir / "js")
    shutil.copy2(WEB_DIR / "styles.css", assets_dir / "styles.css")
    shutil.copy2(WEB_DIR / "app.js", assets_dir / "app.js")
    copy_if_exists(WEB_DIR / "thumbnail.png", assets_dir / "thumbnail.png")
    for favicon in ["favicon.ico", "favicon.png", "favicon.svg"]:
        copy_if_exists(WEB_DIR / favicon, assets_dir / favicon)

    shutil.copy2(WEB_DIR / "index.html", DOCS / "index.html")

    if FONT_DIR.exists():
        shutil.copytree(FONT_DIR, DOCS / "fonts")

    if DATA_DIR.exists():
        shutil.copytree(DATA_DIR, DOCS / "data")

    bootstrap = build_bootstrap_json()
    (assets_dir / "bootstrap.json").write_text(
        json.dumps(bootstrap, separators=(",", ":")),
        encoding="utf-8",
    )
    copy_if_exists(CONTRACT_RUNTIME, assets_dir / "contracts-runtime.json")
    copy_if_exists(GRAPH_DATA, assets_dir / "graph_data.json")

    datasets = build_datasets_json()
    (assets_dir / "datasets.json").write_text(
        json.dumps(datasets, indent=2),
        encoding="utf-8",
    )

    file_count = sum(1 for item in DOCS.rglob("*") if item.is_file())
    total_size = sum(item.stat().st_size for item in DOCS.rglob("*") if item.is_file())
    print(f"  bootstrap.json: {(assets_dir / 'bootstrap.json').stat().st_size:,} bytes")
    print(f"  datasets.json: {(assets_dir / 'datasets.json').stat().st_size:,} bytes")
    print(f"  Total: {file_count} files, {total_size / 1024 / 1024:.1f} MB")
    print("Done.")


if __name__ == "__main__":
    main()

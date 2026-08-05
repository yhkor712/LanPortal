"""LanPortal download & update service."""

from __future__ import annotations

import json
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
RELEASES_DIR = Path(os.environ.get("RELEASES_DIR", ROOT / "releases")).resolve()
STATIC_DIR = ROOT / "static"
MANIFEST_PATH = RELEASES_DIR / "manifest.json"

app = FastAPI(title="LanPortal Downloader", version="0.1.0")


def load_manifest() -> dict:
    if not MANIFEST_PATH.is_file():
        raise HTTPException(
            status_code=503,
            detail="manifest.json not found; run .\\scripts\\release.ps1 first",
        )
    try:
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=500, detail=f"invalid manifest.json: {e}") from e
    return data


def resolve_release_file(rel: str) -> Path:
    if not rel or ".." in Path(rel).parts:
        raise HTTPException(status_code=400, detail="invalid path")
    target = (RELEASES_DIR / rel).resolve()
    try:
        target.relative_to(RELEASES_DIR)
    except ValueError as e:
        raise HTTPException(status_code=400, detail="path outside releases") from e
    if not target.is_file():
        raise HTTPException(status_code=404, detail=f"file not found: {rel}")
    return target


def file_url(rel: str | None) -> str | None:
    if not rel:
        return None
    return f"/files/{rel.replace(chr(92), '/')}"


def latest_payload() -> dict:
    m = load_manifest()
    app_info = m.get("app") or {}
    server_info = m.get("server") or {}

    platforms_raw = server_info.get("platforms") or {}
    platforms: dict[str, dict] = {}
    for key, meta in platforms_raw.items():
        if isinstance(meta, str):
            platforms[key] = {"label": key, "file": file_url(meta)}
        elif isinstance(meta, dict):
            platforms[key] = {
                "label": meta.get("label") or key,
                "file": file_url(meta.get("file")),
            }

    # Legacy single-file fallback
    legacy_file = file_url(server_info.get("file"))
    if not platforms and legacy_file:
        platforms["windows-amd64"] = {"label": "Windows x64", "file": legacy_file}

    version = str(server_info.get("version") or "")
    pi_rel = f"server/lanportal-server-{version}-pi.tar.gz" if version else ""
    pi_bundle = file_url(pi_rel) if pi_rel and (RELEASES_DIR / pi_rel).is_file() else None

    return {
        "app": {
            "version": app_info.get("version", ""),
            "setup": file_url(app_info.get("setup")),
            "portable": file_url(app_info.get("portable")),
            "releasedAt": app_info.get("releasedAt", ""),
            "notes": app_info.get("notes", ""),
        },
        "server": {
            "version": server_info.get("version", ""),
            "file": legacy_file or (next(iter(platforms.values()))["file"] if platforms else None),
            "releasedAt": server_info.get("releasedAt", ""),
            "platforms": platforms,
            "piBundle": pi_bundle,
        },
    }


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/api/latest")
def api_latest():
    return latest_payload()


@app.get("/files/{file_path:path}")
def download_file(file_path: str):
    target = resolve_release_file(file_path)
    return FileResponse(
        path=target,
        filename=target.name,
        media_type="application/octet-stream",
    )


@app.get("/", response_class=HTMLResponse)
def index():
    index_path = STATIC_DIR / "index.html"
    if not index_path.is_file():
        raise HTTPException(status_code=500, detail="index.html missing")
    return HTMLResponse(index_path.read_text(encoding="utf-8"))


if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8090"))
    uvicorn.run("app:app", host="0.0.0.0", port=port, reload=False)

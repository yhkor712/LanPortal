# LanPortal Downloader

FastAPI 下载与更新服务：网页下载最新 App / Server，客户端通过 `/api/latest` 检查更新。

## 启动

```powershell
cd downloader
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8090
```

浏览器：`http://<本机IP>:8090`（下载页含树莓派 / Linux / Windows / Mac 部署说明）

## 一键发布（推荐）

在项目根目录：

```powershell
# 读 frontend/package.json 版本并自动 patch+1，交叉编译 Server，打包并写入 releases
.\scripts\release.ps1

# 指定版本与说明；App 已打好包时跳过重新 pack
.\scripts\release.ps1 -Version 0.3.0 -Notes "更新说明" -SkipBuildApp
.\scripts\release.ps1 -Bump minor -Notes "新功能"
.\scripts\release.ps1 -NoBump -SkipBuildApp
```

改完 `manifest.json` 后**不用重启** uvicorn，刷新网页即可。

Server 产物：

| Key | 平台 |
|-----|------|
| `windows-amd64` | Windows x64 |
| `darwin-arm64` | macOS Apple Silicon |
| `darwin-amd64` | macOS Intel |
| `linux-arm64` | Raspberry Pi / Linux ARM64 |

## API

- `GET /` — 下载页
- `GET /api/latest` — 最新版本 JSON
- `GET /files/{path}` — 下载文件
- `GET /health` — `{"ok":true}`

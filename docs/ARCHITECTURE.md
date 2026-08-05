# LanPortal Architecture

> **AI 导航文档**：修改代码前请先读本文件定位入口，避免全盘扫描。协议细节见 [`protocol.md`](./protocol.md)。

LanPortal 是**局域网文件/文字传输**系统：Go 中继服务端 + Electron 桌面客户端 + FastAPI 更新下载服务。

```
LanPortal/
├── backend/      # Go 服务端（UDP 发现 + WebSocket 信令 + HTTP 文件中继）
├── frontend/     # Electron + React 客户端（悬浮球 UI）
├── downloader/   # FastAPI 发布页 + 应用内更新 API
├── scripts/      # PowerShell 构建/发布脚本
└── docs/         # 协议与架构文档
```

---

## 技术栈

| 模块 | 技术 | 版本参考 |
|------|------|----------|
| `backend/` | Go, gorilla/websocket | Go 1.23 |
| `frontend/` | Electron 35, React 19, Vite 6, TypeScript | `frontend/package.json` |
| `downloader/` | FastAPI, Uvicorn | Python 3 |
| `scripts/` | PowerShell | Windows 优先 |

**版本源**：`frontend/package.json` 的 `version` 字段；`scripts/release.ps1` 同步到 manifest 与 server 二进制名。

---

## 系统架构

```
┌─────────────────┐     UDP :29765      ┌─────────────────┐
│ Electron Client │ ─── discover ──────►│  Go Server      │
│ discovery.ts    │ ◄── hello ──────────│ discovery/udp   │
└────────┬────────┘                     └────────┬────────┘
         │                                         │
         │ WebSocket ws://host:8787/ws             │
         │ session.ts (JSON 信令)                  │
         ├────────────────────────────────────────►│ hub + api
         │◄── presence, chat, transfer_* ──────────┤
         │                                         │
         │ HTTP POST/GET /transfer/{id}            │
         │ transfer.ts (原始字节流)                  │
         └────────────────────────────────────────►│ transfer relay (内存管道)
                                                   │
┌─────────────────┐     HTTP :8090               │
│ Electron Client │ ◄── GET /api/latest ───────────┤ FastAPI downloader
│ update.ts       │     GET /files/...             │ (可选，非 LAN 传输)
└─────────────────┘                                └─────────────────┘

Electron 内部：
  Renderer (React) ◄──IPC──► Main (main.ts) ◄──► LanSession ◄──► Server
  桥接：preload.ts → window.lanportal
```

### 端口一览

| 端口 | 协议 | 用途 |
|------|------|------|
| 29765 | UDP | LAN 自动发现 |
| 8787 | TCP | WebSocket 信令 + HTTP 文件中继 + `/health` |
| 3456 | TCP | 开发模式 Vite（仅 `127.0.0.1`） |
| 8090 | TCP | Downloader 更新服务 |

### 核心设计约束

1. **服务端不落盘文件内容**：文件经内存 `io.Pipe` 中继；空闲超时默认 900s（有读写则续期），见 `backend/internal/transfer/relay.go`
2. **网络逻辑在 Electron Main**：Renderer 禁止直接连服务器，必须通过 `window.lanportal` IPC
3. **单窗口模式**：悬浮球与展开面板共用同一 `BrowserWindow`（`electron/windows/ball.ts`）
4. **门禁**：房间口令 `LANPORTAL_ROOM_PIN` + 用户名/个人 PIN 绑定多设备；传输需 `X-Transfer-Token`
5. **身份模型**：User（人）→ Device（设备）→ Group（群组）；presence 按人聚合

---

## 入口文件

| 组件 | 入口 | 启动命令 |
|------|------|----------|
| Go 服务端 | `backend/cmd/server/main.go` | `cd backend && go run ./cmd/server` |
| Electron Main | `frontend/electron/main.ts` | 构建为 `dist-electron/main.js` |
| React Renderer | `frontend/src/main.tsx` → `App.tsx` | `cd frontend && npm run dev` |
| Preload 桥接 | `frontend/electron/preload.ts` | 构建为 `dist-electron/preload.js` |
| Vite 配置 | `frontend/vite.config.ts` | — |
| Downloader | `downloader/app.py` | `uvicorn app:app --host 0.0.0.0 --port 8090` |
| 协议规范 | `docs/protocol.md` | 只读参考 |

---

## 目录地图

### `backend/` — Go 服务端

```
backend/
├── cmd/server/main.go          # 启动入口：组装 hub、relay、identity、UDP、HTTP
└── internal/
    ├── api/http.go             # 路由：/ws, /transfer/, /health, CORS
    ├── hub/                    # 客户端注册、在线列表、心跳
    │   ├── hub.go
    │   └── client.go
    ├── identity/store.go       # 用户/设备/群组 JSON 持久化
    ├── discovery/udp.go        # UDP discover/hello
    ├── transfer/relay.go       # 内存管道文件中继 + token + 空闲 TTL
    └── config/config.go        # 环境变量配置
```

**环境变量**（`backend/internal/config/config.go`）：

- `LANPORTAL_BIND_HOST`（默认 `0.0.0.0`）
- `LANPORTAL_HTTP_PORT`（默认 `8787`）
- `LANPORTAL_UDP_PORT`（默认 `29765`）
- `LANPORTAL_TOKEN`（默认 `lanportal`）— UDP 发现
- `LANPORTAL_ROOM_PIN`（默认同 TOKEN）— WS 进场口令
- `LANPORTAL_HEARTBEAT_TTL`（默认 `45` 秒）
- `LANPORTAL_TRANSFER_IDLE_TTL`（默认 `900` 秒）— 传输空闲超时
- `LANPORTAL_DATA_DIR`（默认 `./data`）— 身份/群组元数据

### `frontend/` — Electron 客户端

```
frontend/
├── electron/                   # Main 进程（有 Node/Electron 权限）
│   ├── main.ts                 # 生命周期、托盘、IPC 处理器、会话启动
│   ├── preload.ts              # contextBridge → window.lanportal
│   ├── session.ts              # WebSocket 协议客户端
│   ├── transfer.ts             # HTTP 上传/下载、保存路径
│   ├── discovery.ts            # UDP 广播发现
│   ├── config.ts               # 用户配置读写 config.json
│   ├── history.ts              # 本地收发历史（摘要流水）
│   ├── chatStore.ts            # 按 userId 的会话线程（chats.json）
│   ├── chatHelpers.ts          # 会话裁剪/分组纯函数
│   ├── update.ts               # 检查 /api/latest、下载安装
│   └── windows/ball.ts         # 悬浮球窗口几何/展开/吸附
├── src/                        # Renderer 进程（纯 UI，无网络直连）
│   ├── App.tsx                 # 根布局、事件分发
│   ├── state/store.ts          # 共享类型与初始状态
│   ├── components/
│   │   ├── Ball.tsx            # 悬浮球 UI
│   │   ├── Chat.tsx            # 会话列表 + 历史气泡

│   │   ├── PeerList.tsx        # 在线设备列表
│   │   ├── FileReceiveCard.tsx # 入站文件确认
│   │   ├── ReceiveHistory.tsx  # 接收历史
│   │   ├── History.tsx         # 综合历史
│   │   ├── Settings.tsx        # 设置面板
│   │   └── ToastBubble.tsx     # 聊天 Toast
│   ├── utils/dragOut.ts        # 拖出已接收文件
│   └── vite-env.d.ts           # window.lanportal 类型
├── vite.config.ts
├── package.json                # 版本号、electron-builder 配置
└── index.html
```

**本地持久化**（Electron `userData`，通常 `%AppData%/lanportal-desktop/`）：

| 文件 | 模块 |
|------|------|
| `config.json` | `electron/config.ts` |
| `history.json` | `electron/history.ts` |
| `chats.json` | `electron/chatStore.ts`（按 peerUserId 的会话线程） |
| `received/` | `electron/transfer.ts`（默认接收目录） |

### `downloader/` — 更新服务

```
downloader/
├── app.py                      # FastAPI：/api/latest, /files/{path}
├── static/                     # 下载页 HTML/CSS
├── releases/
│   ├── manifest.json           # 当前发布清单（app + server 产物）
│   ├── app/                    # LanPortal-Setup-*.exe, Portable-*.exe
│   └── server/                 # lanportal-server-{ver}-{platform}
├── manifest.example.json       # manifest 模板
└── requirements.txt
```

### `scripts/` — 构建发布

| 脚本 | 用途 |
|------|------|
| `build.ps1` | 本地 Windows 构建（server exe + client 安装包） |
| `release.ps1` | 版本号递增、交叉编译 server、写 manifest |
| `publish-release.ps1` | `release.ps1 -SkipBuildApp` 的快捷方式 |
| `windows-firewall.ps1` | 放行 8787/29765/3456 端口 |
| `pack-pi-server.ps1` | 打包树莓派 server（arm64 + install 脚本） |
| `install-pi-server.sh` | 树莓派上一键安装 systemd 服务 |
| `lanportal-server.service` | systemd unit 模板 |

---

## IPC 通道（Renderer ↔ Main）

定义于 `frontend/electron/main.ts`，经 `preload.ts` 暴露为 `window.lanportal`。

| 通道 | 方向 | 用途 |
|------|------|------|
| `app:get-config`, `app:save-config` | invoke | 用户设置 |
| `app:get-device`, `app:get-version` | invoke | 设备 ID、版本号 |
| `app:check-updates`, `app:download-update` | invoke | OTA 更新 |
| `ui:toggle-expand`, `ui:expand`, `ui:collapse` | invoke | 面板展开/收起 |
| `ball:move-by`, `ball:snap`, `ball:set-overlay` | invoke | 悬浮球窗口控制 |
| `lan:send-chat`, `lan:reconnect` | invoke | 服务器通信 |
| `chat:listThreads`, `chat:getMessages`, `chat:send`, `chat:retry`, `chat:markRead`, `chat:clearThread` | invoke | 会话历史 |
| `transfer:send-files`, `transfer:accept`, `transfer:reject` | invoke | 文件传输 |
| `files:expand-paths`, `files:dropped` | invoke | 路径/拖放处理 |
| `history:list`, `history:clear` | invoke | 本地历史摘要 |
| `dialog:pick-save-dir`, `dialog:confirm-transfer` | invoke | 原生对话框 |
| `clipboard:write`, `shell:show-item` | invoke | 系统集成 |
| `drag:prepare`, `drag:start` | sync on | 原生拖出文件 |
| `lan:event` | main → renderer | 所有会话/UI 事件推送 |

**类型定义**：`frontend/src/vite-env.d.ts`

---

## WebSocket 消息类型

完整定义见 [`protocol.md`](./protocol.md)。

| type | 方向 | 说明 |
|------|------|------|
| `register` / `register_ok` | C→S / S→C | 设备注册 |
| `presence` | S→C | 在线列表更新 |
| `heartbeat` | C→S | 保活 |
| `chat` / `chat_fail` | 双向 | 文字消息 |
| `transfer_offer` | C→C via S | 文件传输提议 |
| `transfer_accept` / `transfer_reject` | C→C via S | 接受/拒绝 |
| `transfer_done` / `transfer_fail` | C→C via S | 完成/失败 |

---

## 任务定位索引

> **修改前先查此表**，按任务类型直达相关文件，不要全盘 grep。

| 任务 | 先读这些文件 |
|------|-------------|
| 新增/修改 WS 协议消息 | `docs/protocol.md` → `backend/internal/api/http.go` → `frontend/electron/session.ts` → `frontend/src/App.tsx` |
| 文件传输逻辑 | `backend/internal/transfer/relay.go` → `frontend/electron/transfer.ts` → `frontend/electron/session.ts` |
| UI 新功能/面板 | `frontend/src/App.tsx` → `frontend/src/components/`；需 Main 能力时加 `preload.ts` + `main.ts` |
| 设置与持久化 | `frontend/electron/config.ts` → `frontend/src/components/Settings.tsx` |
| 悬浮球窗口行为 | `frontend/electron/windows/ball.ts` → `frontend/src/components/Ball.tsx` |
| UDP 自动发现 | `backend/internal/discovery/udp.go` → `frontend/electron/discovery.ts` |
| 应用内更新 | `frontend/electron/update.ts` → `downloader/app.py` → `downloader/releases/manifest.json` |
| 发布新版本 | `scripts/release.ps1` → `frontend/package.json` |
| 连接/联调问题 | `GET http://<ip>:8787/health` → `docs/protocol.md` → `frontend/electron/session.ts` |
| 防火墙问题 | `scripts/windows-firewall.ps1` → 根目录 `README.md` |
| 下载页 | `downloader/static/index.html` → `downloader/app.py` |
| 服务端配置/端口 | `backend/internal/config/config.go` → `backend/README.md` |
| 在线列表/心跳 | `backend/internal/hub/` → `frontend/electron/session.ts` → `frontend/src/components/PeerList.tsx` |
| 聊天功能 | `frontend/electron/chatStore.ts` → `session.ts` → `Chat.tsx` |
| 接收历史 | `frontend/electron/history.ts` → `frontend/src/components/ReceiveHistory.tsx` |
| Preload API 类型 | `frontend/electron/preload.ts` → `frontend/src/vite-env.d.ts` |

---

## 命名约定

| 领域 | 约定 | 示例 |
|------|------|------|
| 产品/目录 | PascalCase | `LanPortal-Setup-0.2.11.exe` |
| Go module | `lanportal/backend` | import path |
| Server 二进制 | `lanportal-server` | `lanportal-server-0.2.10-darwin-arm64` |
| npm 包名 | `lanportal-desktop` | `frontend/package.json` |
| Electron appId | `com.lanportal.desktop` | electron-builder |
| 环境变量 | `LANPORTAL_*` 大写 | `LANPORTAL_HTTP_PORT` |
| JSON 字段 | camelCase | `deviceId`, `transferId` |
| WS `type` | snake_case | `transfer_offer`, `heartbeat` |
| IPC 通道 | `namespace:action` | `lan:send-chat`, `ball:move-by` |
| Preload 全局对象 | `window.lanportal` | 唯一桥接对象 |
| Go 包名 | 小写单词 | `hub`, `api`, `transfer` |
| React 组件 | PascalCase 文件名 | `Ball.tsx`, `FileReceiveCard.tsx` |
| CSS | 组件同名 | `ball.css`, `fileReceive.css` |

---

## 构建与发布

### 开发

```powershell
# 终端 1 — 服务端
cd backend
go run ./cmd/server

# 终端 2 — 客户端
cd frontend
npm install
npm run dev          # Vite @ 127.0.0.1:3456 + Electron
npm run dev:safe     # 先构建再启动，绕过防火墙对 3456 的拦截
```

### 本地打包

```powershell
.\scripts\build.ps1
# 产出：release/lanportal-server.exe
#       frontend/release/LanPortal-Setup-*.exe
#       frontend/release/LanPortal-Portable-*.exe
```

### 发布流程（`scripts/release.ps1`）

1. 递增 `frontend/package.json` 版本号
2. 交叉编译 Go server → `downloader/releases/server/`
3. 可选 `npm run pack` → 复制到 `downloader/releases/app/`
4. 写入 `downloader/releases/manifest.json`
5. 复制 Windows server → `release/lanportal-server.exe`

**Server 二进制命名**：`lanportal-server-{version}-{platform}`  
**平台键**：`windows-amd64`, `darwin-arm64`, `darwin-amd64`, `linux-arm64`

---

## 忽略目录（扫描时跳过）

以下目录/文件为构建产物或依赖，**不需要扫描**：

- `frontend/node_modules/`, `frontend/dist/`, `frontend/dist-electron/`
- `frontend/release/`（electron-builder 输出）
- `downloader/releases/app/*.exe`, `downloader/releases/server/*`（二进制）
- `release/`（根目录 server 构建输出）
- `backend/go.sum`（除非改依赖）

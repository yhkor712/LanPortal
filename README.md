# LanPortal

内网传送门：局域网轻量文件 / 文字传输。电脑为主，悬浮球入口。

## 结构

```
LanPortal/
├── backend/      # Go 服务端（局域网传输）
├── frontend/     # Electron + React 客户端
├── downloader/   # FastAPI 下载与更新服务
├── scripts/      # 构建 / 发布脚本
└── docs/         # 协议说明
```

## 快速开始

### 1. 启动服务端

```bash
cd backend
go run ./cmd/server
```

### 2. 启动客户端

```bash
cd frontend
npm install
npm run dev
```

客户端会通过 UDP（端口 `29765`）自动发现服务器。若发现失败，在悬浮球 → 设置中填写服务器 IP（默认端口 `8787`）。

## Windows 防火墙（连不上 / 开不了时必看）

**跑服务端的电脑**需要放行以下端口：

| 端口 | 协议 | 用途 |
|------|------|------|
| `8787` | TCP | WebSocket + 文件传输 |
| `29765` | UDP | 局域网自动发现 |

### 方法一：一键脚本（推荐）

以**管理员**打开 PowerShell，在项目根目录执行：

```powershell
.\scripts\windows-firewall.ps1
```

### 方法二：手动添加

1. 打开 **Windows 安全中心 → 防火墙 → 高级设置**
2. **入站规则 → 新建规则**
3. 添加 **TCP 8787** 和 **UDP 29765**，允许连接
4. 配置文件勾选 **专用 + 公用**（家庭 Wi‑Fi 常被识别为公用网络）

### 方法三：首次弹窗

启动 `lanportal-server.exe` 或 `LanPortal.exe` 时若弹出防火墙提示，请点 **「允许访问」**，并勾选专用/公用网络。

### 前端被防火墙拦截、没有画面

开发模式 `npm run dev` 需要 Electron 访问本机 Vite（`127.0.0.1:3456`）。若防火墙拦了 **Node.js / Electron**，会出现透明空窗口。

**推荐绕过方式（不依赖 Vite 开发服）：**

```powershell
cd frontend
npm run dev:safe
```

会先构建再启动，不经过 3456 端口，一般不受防火墙影响。

**放行客户端（管理员 PowerShell）：**

```powershell
.\scripts\windows-firewall.ps1
```

首次弹出 Windows 防火墙提示时，对 **LanPortal**、**Electron**、**Node.js** 均点 **允许**，并勾选 **专用 + 公用**。

### Windows「受控文件夹访问」拦截 electron.exe（你截图里的情况）

若提示：**Controlled folder access blocked electron.exe**，这是勒索软件防护，不是普通防火墙。

**方法一：允许 LanPortal / Electron（推荐）**

1. **Windows 安全中心** → **病毒和威胁防护**
2. **勒索软件防护** → **管理勒索软件防护**
3. **受控文件夹访问** → **允许应用通过受控文件夹访问**
4. 点 **添加允许的应用** → 选 **最近阻止的应用**，添加 **Electron** 或 **LanPortal**
5. 或浏览到：
   - 开发：`frontend\node_modules\electron\dist\electron.exe`
   - 安装版：`%LocalAppData%\Programs\lanportal-desktop\LanPortal.exe`

**方法二：关闭受控文件夹访问（不推荐，仅测试用）**

同一页面关闭「受控文件夹访问」开关。

**代码侧已调整**：默认保存目录改为 `%AppData%\LanPortal\received`，不再默认写「文档」文件夹，减少被拦截概率。若设置里把保存路径改到「文档/桌面」，仍需按方法一放行。

### 网络类型

设置 → 网络和 Internet → 属性 → 将当前 Wi‑Fi 设为 **专用网络**，否则防火墙可能拦截内网通信。

### 快速验证服务端是否通

在**另一台电脑**或本机 PowerShell：

```powershell
curl http://<服务器IP>:8787/health
# 应返回 {"ok":true}
```

若 health 不通，先解决防火墙/端口，再开客户端。


**服务端**（在一台电脑常驻）：

```bash
cd backend
go build -o lanportal-server.exe ./cmd/server
```

双击 `lanportal-server.exe` 即可，无需安装 Go。

**客户端**（每台电脑各装一份）：

```bash
cd frontend
npm install
npm run pack
```

将 `frontend/release/LanPortal-Portable-0.1.0.exe` 拷到第二台电脑，双击运行，无需安装 Node.js。

或一键打包全部：

```powershell
.\scripts\build.ps1
```

发布到下载服务（一键，含多平台 Server）：

```powershell
.\scripts\release.ps1
# 自动 patch 升版（0.2.0 -> 0.2.1）并写入 package.json + manifest
# 或指定版本 / 跳过重新打包 App：
.\scripts\release.ps1 -Version 0.3.0 -Notes "更新说明"
.\scripts\release.ps1 -NoBump -SkipBuildApp -Notes "仅更新 server"
```

然后启动下载页：

```powershell
cd downloader
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8090
```

浏览器访问 `http://<IP>:8090`。客户端设置里填写「更新服务地址」并点「检查更新」。

## Phase 1 验收清单

1. 启动 backend，启动至少两个客户端（两台机器，或同机不同 `--user-data-dir`）
2. 双方出现在在线列表
3. A 拖文件发给 B；B 默认需确认，可在设置改为静默
4. B 接收后可将文件拖出到资源管理器 / VS Code
5. A/B 互发文本；短文本可一键复制
6. 错误 IP 有失败提示；改正确后可重连
7. 目标离线时发送失败，服务端不落盘

## 协议

见 [docs/protocol.md](docs/protocol.md)。

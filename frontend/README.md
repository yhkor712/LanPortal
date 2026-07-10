# LanPortal Desktop

Electron + React 悬浮球客户端（Windows / macOS）。

## 要求

- Node.js 20+
- 本机或局域网已启动 [backend](../backend)

## 开发

```bash
cd frontend
npm install
npm run dev
```

会启动 Vite + Electron。首次启动会 UDP 广播发现服务器；失败时可在设置里填写手动 IP。

## 同机双实例联调

默认配置写在同一 `userData`，两实例会共用 `deviceId`。第二实例请指定独立目录：

```bash
# 终端 1
npm run dev

# 终端 2（另开）
npx electron . --user-data-dir="%TEMP%\lanportal-client-b"
```

开发模式下更稳妥的方式：复制一份配置或在设置里改显示名后，用不同 `user-data-dir` 启动打包/编译产物。

简易方式：一台机器跑 server + 一个客户端，另一台电脑跑第二个客户端。

## 功能（Phase 1）

- 贴边胶囊条（始终贴屏幕边缘），点击展开 / 收起
- 任务栏隐藏，仅系统托盘常驻
- UDP 自动发现 + 手动 IP
- 在线列表、文本聊天；收消息时在胶囊旁弹出气泡（可复制）
- 拖入文件到胶囊 → 选用户发送（可不展开面板）
- 接收策略：需确认 / 静默
- 接收后胶囊高亮，按住拖出到桌面/文件夹（类似资源管理器）

## 构建

```bash
npm run build
npm start
```

产物：`dist/`（渲染）+ `dist-electron/`（主进程）。

## 打包 Windows exe

安装依赖后打包（生成安装包 + 绿色便携版）：

```bash
npm install
npm run pack
```

输出目录 `frontend/release/`：

| 文件 | 说明 |
|------|------|
| `LanPortal-Setup-0.2.0.exe` | NSIS 安装程序（可覆盖升级已安装版本） |
| `LanPortal-Portable-0.2.0.exe` | 免安装便携版，拷到第二台电脑直接运行 |

### 升级已安装版本

请使用 **`LanPortal-Setup-*.exe`** 覆盖安装（保持同一 `appId`）。用户配置会保留。  
**Portable 便携版不能升级**已通过 Setup 安装的版本。

仅便携版：

```bash
npm run pack:portable
```

## 服务端 exe

在 `backend` 目录：

```bash
go build -o lanportal-server.exe ./cmd/server
```

## 一键打包（服务端 + 客户端）

在项目根目录：

```powershell
.\scripts\build.ps1
```

产物汇总到 `release/lanportal-server.exe` 和 `frontend/release/LanPortal-*.exe`。

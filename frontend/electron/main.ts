import { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, shell, clipboard } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  createBallWindow,
  expandWindow,
  collapseWindow,
  moveBallWindow,
  settleBallPosition,
  setBallOverlay,
  setBallMousePassthrough,
  applyCapsuleBounds,
  getCurrentDock,
  devServerUrl,
  defaultBallPosition,
  loadProdFile,
} from './windows/ball'
import { discoverServer, type HelloMsg } from './discovery'
import { LanSession } from './session'
import { getConfig, saveConfig, type AppConfig } from './config'
import { ensureCacheDir, expandFilePaths, expandFileEntries } from './transfer'
import { checkForUpdates, downloadAndInstallUpdate } from './update'
import { loadHistory, clearHistory } from './history'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let session: LanSession | null = null
let expanded = false
let pendingDragPaths: string[] = []

/** Solid teal circle — empty/transparent icons make Windows startDrag fail silently. */
const DRAG_ICON_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAaElEQVR42u3Xyw0AIAhEQeqy/ypswSK0Aj8IyMYsiec3J0URjnJKq3110sJhEG3YFWKNmxBe8SuEd1yFiIofI1IB0fEtIhXwKj5FEEAAAekA3oR8DWEWEoiVDGIphVjLIT4mMF+zb2cAd0szmjsWFEEAAAAASUVORK5CYII=',
  'base64',
)

let dragIcon: Electron.NativeImage | null = null

function getDragIcon() {
  if (dragIcon && !dragIcon.isEmpty()) return dragIcon
  dragIcon = nativeImage.createFromBuffer(DRAG_ICON_PNG)
  if (dragIcon.isEmpty()) {
    // Last resort: 16×16 opaque bitmap so startDrag never gets an empty icon.
    const raw = Buffer.alloc(16 * 16 * 4, 0xff)
    for (let i = 0; i < 16 * 16; i++) {
      raw[i * 4] = 0x3a
      raw[i * 4 + 1] = 0xeb
      raw[i * 4 + 2] = 0xda
    }
    dragIcon = nativeImage.createFromBuffer(raw, { width: 16, height: 16 })
  }
  return dragIcon
}

function startFileDrag(sender: Electron.WebContents, filePath: string | string[]) {
  const list = (Array.isArray(filePath) ? filePath : [filePath])
    .map((p) => path.resolve(p))
    .filter((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile()
      } catch {
        return false
      }
    })
  if (!list.length) return { ok: false as const, reason: 'missing' }
  try {
    if (list.length === 1) {
      sender.startDrag({ file: list[0], icon: getDragIcon() })
    } else {
      sender.startDrag({
        file: list[0],
        files: list,
        icon: getDragIcon(),
      } as Electron.Item)
    }
    return { ok: true as const }
  } catch (err) {
    console.error('startDrag failed', err)
    return { ok: false as const, reason: 'start_drag_failed' }
  }
}

const isDev = !app.isPackaged

function preloadPath() {
  return path.join(__dirname, 'preload.js')
}

function createTray() {
  const icon = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAMElEQVQ4T2NkYGD4z0ABYBxVMKoBBg0cNQAGDRw1AAAYNHDUAAB6WwQBvYqV9QAAAABJRU5ErkJggg==',
  )
  tray = new Tray(icon)
  tray.setToolTip('LanPortal')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '显示悬浮球',
        click: () => {
          mainWindow?.show()
          mainWindow?.focus()
        },
      },
      {
        label: '展开 / 收起',
        click: () => toggleExpand(),
      },
      {
        label: '重置悬浮球位置',
        click: () => {
          if (!mainWindow || expanded) return
          const pos = defaultBallPosition()
          applyCapsuleBounds(mainWindow, pos.x, pos.y, pos.docked)
          saveConfig({ ballX: pos.x, ballY: pos.y, ballDocked: pos.docked })
          mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: pos.docked })
          mainWindow.show()
          mainWindow.focus()
        },
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          session?.close()
          app.quit()
        },
      },
    ]),
  )
}

async function connectWithConfig(cfg: AppConfig) {
  session?.close()
  session = new LanSession(cfg, {
    onEvent: (evt) => {
      mainWindow?.webContents.send('lan:event', evt)
    },
  })

  let hello: HelloMsg | null = null
  if (cfg.manualHost) {
    hello = {
      type: 'hello',
      host: cfg.manualHost,
      wsPort: cfg.manualPort || 8787,
      httpPort: cfg.manualPort || 8787,
      token: cfg.discoverToken,
    }
  } else {
    hello = await discoverServer(cfg.discoverToken, cfg.udpPort)
  }

  if (!hello) {
    mainWindow?.webContents.send('lan:event', {
      type: 'connection',
      status: 'error',
      message: '未发现服务器，请在设置中填写手动 IP',
    })
    return
  }

  await session.connect(hello)
}

function toggleExpand() {
  if (!mainWindow) return
  expanded = !expanded
  if (expanded) expandWindow(mainWindow)
  else collapseWindow(mainWindow)
  mainWindow.webContents.send('lan:event', { type: 'ui', expanded })
}

function registerIpc() {
  ipcMain.handle('app:get-config', () => getConfig())
  ipcMain.handle('app:save-config', async (_e, patch: Partial<AppConfig>) => {
    const prev = getConfig()
    const next = saveConfig(patch)
    app.setLoginItemSettings({ openAtLogin: !!next.openAtLogin })
    await connectWithConfig(next)
    if (
      mainWindow &&
      !expanded &&
      (prev.uiPillSize !== next.uiPillSize || patch.uiPillSize)
    ) {
      const docked = next.ballDocked ?? getCurrentDock()
      const result = applyCapsuleBounds(mainWindow, next.ballX ?? 0, next.ballY ?? 0, docked)
      saveConfig({ ballX: result.x, ballY: result.y, ballDocked: result.docked })
      mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: result.docked })
    }
    return next
  })

  ipcMain.handle('ui:toggle-expand', () => {
    toggleExpand()
    return expanded
  })
  ipcMain.handle('ui:collapse', () => {
    if (!mainWindow) return
    expanded = false
    const result = collapseWindow(mainWindow)
    saveConfig({ ballX: result.x, ballY: result.y, ballDocked: result.docked })
    mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: result.docked })
    mainWindow.webContents.send('lan:event', { type: 'ui', expanded: false })
  })
  ipcMain.handle('ui:expand', () => {
    if (!mainWindow) return
    expanded = true
    expandWindow(mainWindow)
    mainWindow.webContents.send('lan:event', { type: 'ui', expanded: true })
  })

  ipcMain.handle('ball:move-by', (_e, dx: number, dy: number) => {
    if (!mainWindow || expanded) return null
    const docked = moveBallWindow(mainWindow, dx, dy)
    if (docked) {
      mainWindow.webContents.send('lan:event', { type: 'ball_dock_preview', docked })
    }
    return docked ?? null
  })

  ipcMain.handle('ball:reveal-for-drag', () => {
    // Capsule stays fully on-screen; kept for API compatibility.
  })

  ipcMain.handle('ui:reset-ball-position', () => {
    if (!mainWindow || expanded) return null
    const pos = defaultBallPosition()
    applyCapsuleBounds(mainWindow, pos.x, pos.y, pos.docked)
    saveConfig({ ballX: pos.x, ballY: pos.y, ballDocked: pos.docked })
    mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: pos.docked })
    mainWindow.show()
    mainWindow.focus()
    return pos
  })

  ipcMain.handle('ball:snap', () => {
    if (!mainWindow || expanded) return null
    const result = settleBallPosition(mainWindow)
    saveConfig({ ballX: result.x, ballY: result.y, ballDocked: result.docked })
    mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: result.docked })
    return result
  })

  ipcMain.handle('ball:set-overlay', (_e, active: boolean) => {
    if (!mainWindow || expanded) return null
    const result = setBallOverlay(mainWindow, !!active)
    return result
  })

  ipcMain.handle('ball:set-mouse-passthrough', (_e, passthrough: boolean) => {
    if (!mainWindow || expanded) return
    setBallMousePassthrough(mainWindow, !!passthrough)
  })

  ipcMain.handle('lan:send-chat', (_e, toDeviceId: string, text: string) => {
    session?.sendChat(toDeviceId, text)
  })

  ipcMain.handle('lan:reconnect', async () => {
    await connectWithConfig(getConfig())
  })

  ipcMain.handle('transfer:send-files', async (_e, filePaths: string[], toDeviceId: string) => {
    if (!session) throw new Error('未连接服务器')
    const files = expandFilePaths(filePaths)
    await session.sendFiles(files, toDeviceId)
    return { count: files.length }
  })

  ipcMain.handle('dialog:pick-save-dir', async () => {
    const win = mainWindow ?? undefined
    const result = await dialog.showOpenDialog(win!, {
      title: '选择文件保存文件夹',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: getConfig().saveDir,
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  ipcMain.handle('files:expand-paths', (_e, paths: string[]) => expandFilePaths(paths))
  ipcMain.handle('files:expand-entries', (_e, paths: string[]) => expandFileEntries(paths))

  ipcMain.handle('history:list', () => loadHistory())
  ipcMain.handle('history:clear', () => clearHistory())

  ipcMain.handle('transfer:accept', async (_e, transferId: string) => {
    if (!session) throw new Error('not connected')
    await session.acceptTransfer(transferId)
  })

  ipcMain.handle('transfer:reject', (_e, transferId: string) => {
    session?.rejectTransfer(transferId)
  })

  ipcMain.handle('clipboard:write', (_e, text: string) => {
    clipboard.writeText(text)
  })

  ipcMain.on('drag:start', (e, filePath: string | string[]) => {
    e.returnValue = startFileDrag(e.sender, filePath)
  })
  ipcMain.handle('dialog:confirm-transfer', async (_e, payload: { fileName: string; fromName: string; fileSize: number }) => {
    const win = mainWindow ?? undefined
    const result = await dialog.showMessageBox(win!, {
      type: 'question',
      buttons: ['接收', '拒绝'],
      defaultId: 0,
      cancelId: 1,
      title: 'LanPortal 文件接收',
      message: `${payload.fromName} 发来文件`,
      detail: `${payload.fileName} (${formatSize(payload.fileSize)})`,
    })
    return result.response === 0
  })

  ipcMain.handle('files:dropped', (_e, paths: string[]) => {
    pendingDragPaths = paths
    if (!expanded && mainWindow) {
      expanded = true
      expandWindow(mainWindow)
    }
    mainWindow?.webContents.send('lan:event', {
      type: 'files_dropped',
      paths,
    })
    return paths
  })

  ipcMain.handle('shell:show-item', (_e, filePath: string) => {
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle('app:get-device', () => {
    const cfg = getConfig()
    return { deviceId: cfg.deviceId, displayName: cfg.displayName }
  })

  ipcMain.handle('app:get-version', () => app.getVersion())

  ipcMain.handle('app:check-updates', async (_e, baseUrl?: string) => checkForUpdates(baseUrl))

  ipcMain.handle('app:download-update', async (e, setupUrl: string) => {
    return downloadAndInstallUpdate(setupUrl, (p) => {
      e.sender.send('lan:event', {
        type: 'update_progress',
        received: p.received,
        total: p.total,
        percent: p.percent,
      })
    })
  })

  ipcMain.handle('shell:open-external', async (_e, url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
      throw new Error('invalid url')
    }
    await shell.openExternal(url)
  })
}

function formatSize(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

app.whenReady().then(async () => {
  ensureCacheDir()
  const cfg = getConfig()
  if (!cfg.deviceId) {
    saveConfig({ deviceId: randomUUID() })
  }
  if (!cfg.displayName) {
    saveConfig({ displayName: os.hostname() })
  }
  app.setLoginItemSettings({ openAtLogin: !!getConfig().openAtLogin })

  registerIpc()
  mainWindow = createBallWindow(preloadPath(), isDev)
  createTray()

  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  if (isDev) {
    mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error('load failed', code, desc, url)
      if (url.startsWith('data:')) return
      void loadProdFile(mainWindow!).catch(() => {
        setTimeout(() => void mainWindow?.loadURL(devServerUrl()), 800)
      })
    })
  }

  mainWindow.webContents.on('did-finish-load', () => {
    const cfg = getConfig()
    const docked = cfg.ballDocked ?? getCurrentDock()
    mainWindow?.webContents.send('lan:event', { type: 'ball_settled', docked })
    void connectWithConfig(cfg)

    if (cfg.autoCheckUpdate !== false) {
      setTimeout(() => {
        void checkForUpdates().then((result) => {
          if (result.ok && result.updateAvailable && result.setupUrl) {
            mainWindow?.webContents.send('lan:event', {
              type: 'update_available',
              latestVersion: result.latestVersion,
              notes: result.notes,
              setupUrl: result.setupUrl,
            })
          }
        })
      }, 4000)
    }
  })

  mainWindow.on('blur', () => {
    // keep expanded if user is interacting with dialogs; soft collapse
    if (expanded) {
      // do not auto-collapse immediately on blur during file dialogs
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    session?.close()
    app.quit()
  }
})


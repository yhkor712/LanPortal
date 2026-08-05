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
import {
  clearThread,
  getMessages,
  listThreads,
  markThreadRead,
} from './chatStore'

// Windows: keep transparent windows from painting an opaque white sheet when blurred.
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('enable-transparent-visuals')
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let session: LanSession | null = null
let expanded = false
let pendingDragPaths: string[] = []
let dragIcon: Electron.NativeImage | null = null

/** Opaque teal file glyph — empty/transparent icons make Windows startDrag fail silently. */
function getDragIcon() {
  if (dragIcon && !dragIcon.isEmpty()) return dragIcon
  const size = 32
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      // Document-shaped glyph
      const inDoc = x >= 8 && x <= 23 && y >= 4 && y <= 27
      const fold = x >= 18 && y >= 4 && y <= 10 && x + y < 28
      if (inDoc && !fold) {
        buf[i] = 0x40 // B
        buf[i + 1] = 0xd8 // G
        buf[i + 2] = 0xe8 // R
        buf[i + 3] = 0xff
      } else if (fold) {
        buf[i] = 0x20
        buf[i + 1] = 0xa0
        buf[i + 2] = 0xc0
        buf[i + 3] = 0xff
      }
    }
  }
  dragIcon = nativeImage.createFromBuffer(buf, { width: size, height: size })
  if (dragIcon.isEmpty()) {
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
    .map((p) => path.resolve(String(p)))
    .filter((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile()
      } catch {
        return false
      }
    })
  if (!list.length) return { ok: false as const, reason: 'missing' }

  // Native drag is extremely sensitive to click-through / always-on-top on Windows.
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIgnoreMouseEvents(false)
    try {
      mainWindow.focus()
    } catch {
      /* ignore */
    }
  }

  try {
    const icon = getDragIcon()
    if (list.length === 1) {
      sender.startDrag({ file: list[0], icon })
    } else {
      sender.startDrag({
        file: list[0],
        files: list,
        icon,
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

/** Pending collapse resize — cancel if user re-expands before it fires. */
let collapseTimer: ReturnType<typeof setTimeout> | null = null

function clearCollapseTimer() {
  if (collapseTimer) {
    clearTimeout(collapseTimer)
    collapseTimer = null
  }
}

function settleCollapsed() {
  if (!mainWindow || expanded) return
  const result = collapseWindow(mainWindow)
  saveConfig({ ballX: result.x, ballY: result.y, ballDocked: result.docked })
  mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: result.docked })
}

/**
 * Expand: grow window first, then swap UI (pill is fixed-size so no stretch flash).
 * Collapse: swap UI to pill first, then shrink after paint (avoids panel ghost in tiny window).
 * Opaque interim background avoids Windows white flash on transparent HWND resize.
 */
function setExpandedState(next: boolean) {
  if (!mainWindow) return
  clearCollapseTimer()
  expanded = next
  if (next) {
    mainWindow.setBackgroundColor('#1c1c1e')
    expandWindow(mainWindow)
    mainWindow.webContents.send('lan:event', { type: 'ui', expanded: true })
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor('#00000000')
    }, 120)
  } else {
    mainWindow.setBackgroundColor('#1c1c1e')
    mainWindow.webContents.send('lan:event', { type: 'ui', expanded: false })
    collapseTimer = setTimeout(() => {
      collapseTimer = null
      settleCollapsed()
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor('#00000000')
    }, 48)
  }
}

function toggleExpand() {
  if (!mainWindow) return
  setExpandedState(!expanded)
}

function registerIpc() {
  ipcMain.handle('app:get-config', () => getConfig())
  ipcMain.handle('app:save-config', async (_e, patch: Partial<AppConfig>) => {
    const prev = getConfig()
    const next = saveConfig(patch)
    app.setLoginItemSettings({ openAtLogin: !!next.openAtLogin })
    const needsReconnect =
      prev.manualHost !== next.manualHost ||
      prev.manualPort !== next.manualPort ||
      prev.discoverToken !== next.discoverToken ||
      prev.udpPort !== next.udpPort ||
      prev.roomPin !== next.roomPin ||
      prev.userName !== next.userName ||
      prev.userPin !== next.userPin ||
      prev.displayName !== next.displayName ||
      prev.deviceName !== next.deviceName ||
      prev.deviceId !== next.deviceId
    if (needsReconnect) {
      await connectWithConfig(next)
    } else {
      session?.setConfig(next)
    }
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
    setExpandedState(false)
  })
  ipcMain.handle('ui:expand', () => {
    if (!mainWindow) return
    setExpandedState(true)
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
    mainWindow.webContents.send('lan:event', { type: 'ball_settled', docked: result.docked })
    return result
  })

  ipcMain.handle('ball:set-mouse-passthrough', (_e, passthrough: boolean) => {
    if (!mainWindow || expanded) return
    setBallMousePassthrough(mainWindow, !!passthrough)
  })

  ipcMain.handle('lan:send-chat', (_e, toDeviceId: string, text: string) => {
    session?.sendChat(toDeviceId, text)
  })
  ipcMain.handle('chat:listThreads', () => listThreads())
  ipcMain.handle('chat:getMessages', (_e, peerUserId: string) => getMessages(String(peerUserId || '')))
  ipcMain.handle('chat:clearThread', (_e, peerUserId: string) => clearThread(String(peerUserId || '')))
  ipcMain.handle('chat:markRead', (_e, peerUserId: string) => markThreadRead(String(peerUserId || '')))
  ipcMain.handle('chat:send', (_e, peerUserId: string, text: string) => {
    if (!session) return { ok: false, reason: 'no_session' }
    return session.sendChatToUser(String(peerUserId || ''), String(text || ''))
  })
  ipcMain.handle('chat:retry', (_e, peerUserId: string, messageId: string) => {
    if (!session) return { ok: false, reason: 'no_session' }
    return session.retryChat(String(peerUserId || ''), String(messageId || ''))
  })

  ipcMain.handle('lan:reconnect', async () => {
    await connectWithConfig(getConfig())
  })

  ipcMain.handle('transfer:send-files', async (_e, filePaths: string[], toDeviceId: string) => {
    if (!session) throw new Error('未连接服务器')
    await session.sendFiles(filePaths, toDeviceId)
    return { count: filePaths.length }
  })

  ipcMain.handle('transfer:send-to-user', async (_e, filePaths: string[], toUserId: string) => {
    if (!session) throw new Error('未连接服务器')
    await session.sendFilesToUser(filePaths, toUserId)
    return { ok: true }
  })

  ipcMain.handle('transfer:send-to-group', async (_e, filePaths: string[], groupId: string) => {
    if (!session) throw new Error('未连接服务器')
    await session.sendFilesToGroup(filePaths, groupId)
    return { ok: true }
  })

  ipcMain.handle('group:create', (_e, name: string) => {
    session?.createGroup(name)
  })

  ipcMain.handle('group:join', (_e, groupId: string) => {
    session?.joinGroup(groupId)
  })

  ipcMain.handle('group:leave', (_e, groupId: string) => {
    session?.leaveGroup(groupId)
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

  ipcMain.on('drag:prepare', (e) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setIgnoreMouseEvents(false)
    }
    e.returnValue = { ok: true }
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
      setExpandedState(true)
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
    return {
      deviceId: cfg.deviceId,
      displayName: cfg.displayName,
      userId: cfg.userId,
      userName: cfg.userName,
      deviceName: cfg.deviceName,
    }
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

// Only allow a single running instance. A second launch just focuses the
// existing capsule instead of spawning a duplicate (also matters for the
// relaunch-after-update flow).
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  ensureCacheDir()
  const cfg = getConfig()
  if (!cfg.deviceId) {
    saveConfig({ deviceId: randomUUID() })
  }
  if (!cfg.displayName) {
    saveConfig({ displayName: os.hostname() })
  }
  {
    const c = getConfig()
    const patch: Partial<AppConfig> = {}
    if (!c.userName) patch.userName = c.displayName || os.hostname()
    if (!c.deviceName) patch.deviceName = os.hostname()
    if (!c.userPin) patch.userPin = '0000'
    if (!c.roomPin) patch.roomPin = c.discoverToken || 'lanportal'
    if (Object.keys(patch).length) saveConfig(patch)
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
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor('#00000000')
    }
    // keep expanded if user is interacting with dialogs; soft collapse
    if (expanded) {
      // do not auto-collapse immediately on blur during file dialogs
    }
  })

  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor('#00000000')
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    session?.close()
    app.quit()
  }
})


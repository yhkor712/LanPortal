import { BrowserWindow, screen } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getConfig } from '../config'

/** Edge pill — thin side flush to screen edge (px). */
export const CAP_THIN = 26
/** Edge pill — long side along the edge (px). */
export const CAP_LONG = 92
/** Legacy alias. */
export const BALL = CAP_THIN
export const BALL_SIZE = CAP_THIN

const EXPANDED_W = 380
const EXPANDED_H = 560
const OVERLAY_W = 300
// Taller so a short stack of notifications fits; extra area is transparent and
// click-through, and the stack is bottom-anchored beside the capsule.
const OVERLAY_H = 360

export type DockSide = 'left' | 'right'
export type CapsuleSize = { width: number; height: number }

export function pillSizeFor(size: 's' | 'm' | 'l' = 'm'): CapsuleSize {
  if (size === 's') return { width: 22, height: 72 }
  if (size === 'l') return { width: 30, height: 110 }
  return { width: CAP_THIN, height: CAP_LONG }
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(n, max))
}

function workAreaFor(win: BrowserWindow) {
  const bounds = win.getBounds()
  const display = screen.getDisplayNearestPoint({
    x: bounds.x + Math.floor(bounds.width / 2),
    y: bounds.y + Math.floor(bounds.height / 2),
  })
  return display.workArea
}

export function capsuleSizeFor(_docked: DockSide): CapsuleSize {
  return pillSizeFor(getConfig().uiPillSize || 'm')
}

function nearestEdge(x: number, y: number, w: number, _h: number, workArea: Electron.Rectangle): DockSide {
  const distLeft = x - workArea.x
  const distRight = workArea.x + workArea.width - (x + w)
  return distLeft <= distRight ? 'left' : 'right'
}

function dockPosition(
  docked: DockSide,
  along: number,
  size: CapsuleSize,
  workArea: Electron.Rectangle,
): { x: number; y: number } {
  const y = clamp(along, workArea.y, workArea.y + workArea.height - size.height)
  const x = docked === 'left' ? workArea.x : workArea.x + workArea.width - size.width
  return { x, y }
}

function alongAxis(_docked: DockSide, _x: number, y: number) {
  return y
}

function normalizeDock(hint?: string | null): DockSide | null {
  if (hint === 'left' || hint === 'right') return hint
  return null
}

export function defaultBallPosition() {
  const { workArea } = screen.getPrimaryDisplay()
  const docked: DockSide = 'right'
  const size = capsuleSizeFor(docked)
  const { x, y } = dockPosition(docked, workArea.y + workArea.height - size.height - 24, size, workArea)
  return { x, y, docked, ...size }
}

function sanitizeBallPosition(x: number, y: number, dockedHint?: DockSide | null) {
  const fallback = defaultBallPosition()
  for (const display of screen.getAllDisplays()) {
    const wa = display.workArea
    const cx = x + CAP_THIN / 2
    const cy = y + CAP_LONG / 2
    if (cx >= wa.x - 80 && cx <= wa.x + wa.width + 80 && cy >= wa.y - 80 && cy <= wa.y + wa.height + 80) {
      const docked = normalizeDock(dockedHint) ?? nearestEdge(x, y, CAP_THIN, CAP_LONG, wa)
      const size = capsuleSizeFor(docked)
      const pos = dockPosition(docked, alongAxis(docked, x, y), size, wa)
      return { ...pos, docked, ...size }
    }
  }
  return fallback
}

export function devServerUrl() {
  return process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:3456'
}

function prodIndexPath() {
  return path.join(__dirname, '../dist/index.html')
}

function showLoadError(win: BrowserWindow, message: string) {
  win.setBackgroundColor('#1a1e24')
  win.setOpacity(1)
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{margin:0;padding:16px;font:13px "Segoe UI",sans-serif;background:#1a1e24;color:#f2f5f7}
    h3{margin:0 0 8px;color:#3dd6c6}p{margin:0 0 8px;line-height:1.5;color:#9aa7b5}
    code{background:#0003;padding:2px 6px;border-radius:4px}
  </style></head><body>
    <h3>LanPortal 加载失败</h3>
    <p>${message}</p>
    <p>若防火墙拦截，请允许 <b>LanPortal</b> / <b>Node.js</b> / <b>Electron</b> 专用+公用网络访问，或运行：</p>
    <p><code>npm run dev:safe</code></p>
  </body></html>`
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  win.show()
  win.focus()
}

export async function loadProdFile(win: BrowserWindow) {
  const index = prodIndexPath()
  if (!fs.existsSync(index)) {
    showLoadError(win, '找不到 dist/index.html，请先执行 npm run build')
    return
  }
  await win.loadFile(index)
}

export async function loadDevUrl(win: BrowserWindow, attempt = 0) {
  const url = devServerUrl()
  try {
    await win.loadURL(url)
  } catch {
    if (attempt < 15) {
      setTimeout(() => void loadDevUrl(win, attempt + 1), 400)
      return
    }
    const index = prodIndexPath()
    if (fs.existsSync(index)) {
      await loadProdFile(win)
    } else {
      showLoadError(win, `无法连接开发服务器 ${url}（可能被防火墙拦截）`)
    }
  }
}

/** Current dock side while collapsed (for axis-constrained moves). */
let currentDock: DockSide = 'right'
let overlayActive = false
/** Remembered pill top-Y so expand/overlay always return to the same spot. */
let lastAlong = 0

export function getCurrentDock(): DockSide {
  return currentDock
}

export function createBallWindow(preload: string, isDev: boolean): BrowserWindow {
  const cfg = getConfig()
  const fallback = defaultBallPosition()
  const rawX = typeof cfg.ballX === 'number' ? cfg.ballX : fallback.x
  const rawY = typeof cfg.ballY === 'number' ? cfg.ballY : fallback.y
  const settled = sanitizeBallPosition(rawX, rawY, cfg.ballDocked)
  currentDock = settled.docked
  lastAlong = settled.y

  const win = new BrowserWindow({
    width: settled.width,
    height: settled.height,
    x: settled.x,
    y: settled.y,
    title: '',
    frame: false,
    transparent: true,
    // Fully transparent; near-black alpha can flash white on Windows blur.
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    thickFrame: false,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  win.setTitle('')

  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setAlwaysOnTop(true, 'screen-saver')

  // Windows: transparent BrowserWindow often paints white when unfocused.
  // Re-assert clear background and notify renderer to drop backdrop-filter.
  const keepClear = () => {
    if (win.isDestroyed()) return
    win.setBackgroundColor('#00000000')
  }
  win.on('blur', () => {
    keepClear()
    if (!win.isDestroyed()) win.webContents.send('lan:event', { type: 'window_focus', focused: false })
  })
  win.on('focus', () => {
    keepClear()
    if (!win.isDestroyed()) win.webContents.send('lan:event', { type: 'window_focus', focused: true })
  })
  win.on('show', keepClear)

  win.once('ready-to-show', () => {
    keepClear()
    win.show()
    win.focus()
  })

  const useBuilt =
    process.env.LANPORTAL_LOAD_BUILT === '1' ||
    (isDev &&
      fs.existsSync(prodIndexPath()) &&
      process.env.LANPORTAL_FORCE_DEV !== '1' &&
      process.argv.includes('--use-built'))
  if (!isDev || useBuilt) {
    void loadProdFile(win)
  } else {
    void loadDevUrl(win)
  }

  return win
}

/**
 * Free move within the work area while dragging.
 * Release + snapBallToEdge pins to the nearer left/right edge.
 */
export function moveBallWindow(win: BrowserWindow, dx: number, dy: number) {
  if (overlayActive) return
  const bounds = win.getBounds()
  const workArea = workAreaFor(win)
  const size = capsuleSizeFor(currentDock)

  const x = clamp(bounds.x + dx, workArea.x, workArea.x + workArea.width - size.width)
  const y = clamp(bounds.y + dy, workArea.y, workArea.y + workArea.height - size.height)

  // Live-update dock side so capsule radius flips while crossing the screen.
  currentDock = nearestEdge(x, y, size.width, size.height, workArea)
  lastAlong = y

  win.setBounds({ x, y, width: size.width, height: size.height }, false)
  return currentDock
}

/** No-op kept for API compatibility — capsule stays fully on-screen. */
export function revealBallForDrag(_win: BrowserWindow) {
  // Capsule is always fully visible at the edge; nothing to reveal.
}

export type SettleResult = { x: number; y: number; docked: DockSide; width: number; height: number }

export function settleBallPosition(win: BrowserWindow): SettleResult {
  const bounds = win.getBounds()
  const workArea = workAreaFor(win)
  const docked = nearestEdge(bounds.x, bounds.y, bounds.width, bounds.height, workArea)
  const size = capsuleSizeFor(docked)
  const along = alongAxis(docked, bounds.x, bounds.y)
  const { x, y } = dockPosition(docked, along, size, workArea)
  currentDock = docked
  overlayActive = false
  lastAlong = y
  win.setIgnoreMouseEvents(false)
  // animate=false: OS animated resize makes the pill/panel stretch mid-frame.
  win.setBounds({ x, y, width: size.width, height: size.height }, false)
  return { x, y, docked, ...size }
}

export function applyCapsuleBounds(win: BrowserWindow, x: number, y: number, docked: DockSide) {
  const size = capsuleSizeFor(docked)
  const workArea = workAreaFor(win)
  const pos = dockPosition(docked, alongAxis(docked, x, y), size, workArea)
  currentDock = docked
  overlayActive = false
  lastAlong = pos.y
  win.setIgnoreMouseEvents(false)
  win.setBounds({ ...pos, width: size.width, height: size.height }, false)
  return { ...pos, docked, ...size }
}

/**
 * Temporarily enlarge the window so toast / peer picker can render beside the capsule.
 * Capsule stays anchored to the docked edge.
 */
export function setBallOverlay(win: BrowserWindow, active: boolean): SettleResult {
  const workArea = workAreaFor(win)
  const docked = currentDock
  const size = capsuleSizeFor(docked)

  if (!active) {
    overlayActive = false
    win.setIgnoreMouseEvents(false)
    // Return to the exact remembered pill position so nothing visually shifts.
    const along = clamp(lastAlong, workArea.y, workArea.y + workArea.height - size.height)
    const pos = dockPosition(docked, along, size, workArea)
    lastAlong = pos.y
    win.setBounds({ ...pos, width: size.width, height: size.height }, false)
    return { ...pos, docked, ...size }
  }

  overlayActive = true
  const ow = OVERLAY_W
  const oh = OVERLAY_H

  const pillTop = clamp(lastAlong, workArea.y, workArea.y + workArea.height - size.height)
  const x = docked === 'right' ? workArea.x + workArea.width - ow : workArea.x
  const y = clamp(pillTop + size.height - oh, workArea.y, workArea.y + workArea.height - oh)

  // Transparent padding should not steal clicks from apps underneath.
  win.setIgnoreMouseEvents(true, { forward: true })
  win.setBounds({ x, y, width: ow, height: oh }, false)
  return { x, y, docked, width: ow, height: oh }
}

/** Allow / block hit-testing while overlay click-through is active. */
export function setBallMousePassthrough(win: BrowserWindow, passthrough: boolean) {
  if (!overlayActive) {
    win.setIgnoreMouseEvents(false)
    return
  }
  if (passthrough) win.setIgnoreMouseEvents(true, { forward: true })
  else win.setIgnoreMouseEvents(false)
}

export function collapseWindow(win: BrowserWindow): SettleResult {
  const workArea = workAreaFor(win)
  const docked = currentDock
  const size = capsuleSizeFor(docked)
  // Snap straight back to the remembered pill slot — no drift after expanding.
  const along = clamp(lastAlong, workArea.y, workArea.y + workArea.height - size.height)
  const pos = dockPosition(docked, along, size, workArea)
  currentDock = docked
  overlayActive = false
  lastAlong = pos.y
  win.setIgnoreMouseEvents(false)
  win.setBounds({ ...pos, width: size.width, height: size.height }, false)
  return { ...pos, docked, ...size }
}

export function expandWindow(win: BrowserWindow) {
  const workArea = workAreaFor(win)
  const size = capsuleSizeFor(currentDock)
  overlayActive = false
  win.setIgnoreMouseEvents(false)

  const pillTop = clamp(lastAlong, workArea.y, workArea.y + workArea.height - size.height)
  const x =
    currentDock === 'right' ? workArea.x + workArea.width - EXPANDED_W : workArea.x
  // Anchor the panel bottom to the pill bottom so it grows from the capsule.
  const y = clamp(
    pillTop + size.height - EXPANDED_H,
    workArea.y,
    workArea.y + workArea.height - EXPANDED_H,
  )

  win.setBounds(
    {
      x: clamp(x, workArea.x, workArea.x + workArea.width - EXPANDED_W),
      y,
      width: EXPANDED_W,
      height: EXPANDED_H,
    },
    false,
  )
}

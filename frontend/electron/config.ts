import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { defaultSaveDir } from './transfer'

export type ReceivePolicy = 'confirm' | 'silent'
export type UiAccent = 'teal' | 'blue' | 'mono'
export type UiPillSize = 's' | 'm' | 'l'

export type AppConfig = {
  deviceId: string
  displayName: string
  /** Login name (person). Defaults to displayName. */
  userName: string
  /** Personal PIN to bind multiple devices to same user. */
  userPin: string
  /** Server-assigned user id (cached). */
  userId: string
  /** Friendly name for this device (PC / laptop). */
  deviceName: string
  /** Room PIN required to join the LAN server. */
  roomPin: string
  discoverToken: string
  udpPort: number
  manualHost: string
  manualPort: number
  receivePolicy: ReceivePolicy
  openAtLogin: boolean
  saveDir: string
  lastSendToDeviceId: string
  updateBaseUrl: string
  ballX?: number
  ballY?: number
  ballDocked?: 'left' | 'right' | null
  /** Auto-check updates shortly after launch */
  autoCheckUpdate?: boolean
  /** Launch NSIS with /S (no wizard) */
  silentUpdate?: boolean
  uiPillSize?: UiPillSize
  uiOpacity?: number
  uiAccent?: UiAccent
}

const defaults: AppConfig = {
  deviceId: '',
  displayName: '',
  userName: '',
  userPin: '0000',
  userId: '',
  deviceName: '',
  roomPin: 'lanportal',
  discoverToken: 'lanportal',
  udpPort: 29765,
  manualHost: '',
  manualPort: 8787,
  receivePolicy: 'confirm',
  openAtLogin: false,
  saveDir: '',
  lastSendToDeviceId: '',
  updateBaseUrl: 'http://127.0.0.1:8090',
  autoCheckUpdate: true,
  silentUpdate: true,
  uiPillSize: 'm',
  uiOpacity: 0.92,
  uiAccent: 'teal',
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json')
}

export function getConfig(): AppConfig {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8')
    const parsed = { ...defaults, ...JSON.parse(raw) }
    if (!parsed.saveDir) parsed.saveDir = defaultSaveDir()
    if (typeof parsed.uiOpacity !== 'number') parsed.uiOpacity = defaults.uiOpacity
    return parsed
  } catch {
    return { ...defaults, saveDir: defaultSaveDir() }
  }
}

export function saveConfig(patch: Partial<AppConfig>): AppConfig {
  const next = { ...getConfig(), ...patch }
  fs.mkdirSync(path.dirname(configPath()), { recursive: true })
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), 'utf8')
  return next
}

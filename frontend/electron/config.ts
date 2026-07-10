import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { defaultSaveDir } from './transfer'

export type ReceivePolicy = 'confirm' | 'silent'

export type AppConfig = {
  deviceId: string
  displayName: string
  discoverToken: string
  udpPort: number
  manualHost: string
  manualPort: number
  receivePolicy: ReceivePolicy
  openAtLogin: boolean
  saveDir: string
  lastSendToDeviceId: string
  /** Downloader service base URL for update checks, e.g. http://192.168.1.10:8090 */
  updateBaseUrl: string
  ballX?: number
  ballY?: number
  ballDocked?: 'left' | 'right' | null
}

const defaults: AppConfig = {
  deviceId: '',
  displayName: '',
  discoverToken: 'lanportal',
  udpPort: 29765,
  manualHost: '',
  manualPort: 8787,
  receivePolicy: 'confirm',
  openAtLogin: false,
  saveDir: '',
  lastSendToDeviceId: '',
  updateBaseUrl: 'http://127.0.0.1:8090',
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json')
}

export function getConfig(): AppConfig {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8')
    const parsed = { ...defaults, ...JSON.parse(raw) }
    if (!parsed.saveDir) parsed.saveDir = defaultSaveDir()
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

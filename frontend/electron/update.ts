import { app, net, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { getConfig } from './config'

export type UpdateCheckResult =
  | {
      ok: true
      currentVersion: string
      latestVersion: string
      updateAvailable: boolean
      notes: string
      downloadPageUrl: string
      setupUrl: string | null
    }
  | {
      ok: false
      currentVersion: string
      error: string
    }

export type DownloadProgress = {
  received: number
  total: number
  percent: number
}

export type DownloadInstallResult =
  | { ok: true; path: string }
  | { ok: false; error: string }

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

function parseVersion(v: string): number[] {
  return v
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .map((p) => {
      const n = Number.parseInt(p, 10)
      return Number.isFinite(n) ? n : 0
    })
}

/** Return true if remote > local (simple semver-ish compare). */
export function isNewerVersion(remote: string, local: string): boolean {
  const a = parseVersion(remote)
  const b = parseVersion(local)
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x > y) return true
    if (x < y) return false
  }
  return false
}

function fetchJson(url: string, timeoutMs = 8000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = net.request({ method: 'GET', url })
    const timer = setTimeout(() => {
      request.abort()
      reject(new Error('请求超时'))
    }, timeoutMs)

    let body = ''
    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        clearTimeout(timer)
        reject(new Error(`HTTP ${response.statusCode}`))
        return
      }
      response.on('data', (chunk) => {
        body += chunk.toString()
      })
      response.on('end', () => {
        clearTimeout(timer)
        try {
          resolve(JSON.parse(body))
        } catch {
          reject(new Error('响应不是有效 JSON'))
        }
      })
      response.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    })
    request.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    request.end()
  })
}

export async function checkForUpdates(baseUrlOverride?: string): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion()
  const cfg = getConfig()
  const base = normalizeBaseUrl(
    (baseUrlOverride && baseUrlOverride.trim()) || cfg.updateBaseUrl || 'http://127.0.0.1:8090',
  )

  try {
    const data = (await fetchJson(`${base}/api/latest`)) as {
      app?: { version?: string; notes?: string; setup?: string | null }
    }
    const latestVersion = data?.app?.version || ''
    if (!latestVersion) {
      return { ok: false, currentVersion, error: '远端未返回 app.version' }
    }
    const updateAvailable = isNewerVersion(latestVersion, currentVersion)
    const setupPath = data.app?.setup || null
    return {
      ok: true,
      currentVersion,
      latestVersion,
      updateAvailable,
      notes: data.app?.notes || '',
      downloadPageUrl: base,
      setupUrl: setupPath ? `${base}${setupPath.startsWith('/') ? '' : '/'}${setupPath}` : null,
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { ok: false, currentVersion, error: message }
  }
}

function downloadFile(
  url: string,
  destPath: string,
  onProgress?: (p: DownloadProgress) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = net.request({ method: 'GET', url })
    const timer = setTimeout(() => {
      request.abort()
      reject(new Error('下载超时'))
    }, 10 * 60 * 1000)

    request.on('response', (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        clearTimeout(timer)
        reject(new Error(`下载失败 HTTP ${response.statusCode}`))
        return
      }

      const total = Number(response.headers['content-length'] || 0)
      let received = 0
      const file = fs.createWriteStream(destPath)

      response.on('data', (chunk: Buffer) => {
        received += chunk.length
        file.write(chunk)
        const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
        onProgress?.({ received, total, percent })
      })

      response.on('end', () => {
        clearTimeout(timer)
        file.end(() => {
          if (received === 0) {
            reject(new Error('下载文件为空'))
            return
          }
          onProgress?.({ received, total: total || received, percent: 100 })
          resolve()
        })
      })

      response.on('error', (err) => {
        clearTimeout(timer)
        file.destroy()
        reject(err)
      })
    })

    request.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    request.end()
  })
}

function launchInstaller(installerPath: string, silent: boolean) {
  if (process.platform === 'win32') {
    // These flags are understood by the electron-builder NSIS installer:
    //  --updated   : treat as an in-place update (skip first-run prompts)
    //  /S          : silent, no wizard
    //  --force-run : relaunch the app automatically once install finishes
    // Together they give the "update then reopen automatically" behaviour.
    const args = silent ? ['--updated', '/S', '--force-run'] : ['--force-run']
    const child = spawn(installerPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: silent,
    })
    child.unref()
    return
  }
  void shell.openPath(installerPath)
}

/**
 * Download Setup from update service and launch the installer, then quit the app
 * so NSIS can replace files. Uses silent /S when config.silentUpdate is true.
 */
export async function downloadAndInstallUpdate(
  setupUrl: string,
  onProgress?: (p: DownloadProgress) => void,
): Promise<DownloadInstallResult> {
  if (typeof setupUrl !== 'string' || !/^https?:\/\//i.test(setupUrl)) {
    return { ok: false, error: '无效的下载地址' }
  }

  const updatesDir = path.join(app.getPath('userData'), 'updates')
  fs.mkdirSync(updatesDir, { recursive: true })

  const fileName = path.basename(new URL(setupUrl).pathname) || `LanPortal-Setup-${Date.now()}.exe`
  const destPath = path.join(updatesDir, fileName)
  const silent = getConfig().silentUpdate !== false

  try {
    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath)
    }
    await downloadFile(setupUrl, destPath, onProgress)
    launchInstaller(destPath, silent)
    setTimeout(() => {
      app.quit()
    }, 800)
    return { ok: true, path: destPath }
  } catch (e) {
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
    } catch {
      /* ignore */
    }
    const message = e instanceof Error ? e.message : String(e)
    return { ok: false, error: message }
  }
}

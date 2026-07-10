import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { app } from 'electron'
import { pipeline } from 'node:stream/promises'
import { createWriteStream, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { getConfig } from './config'

export function defaultSaveDir() {
  // 使用 AppData，避免 Windows「受控文件夹访问」拦截 Documents 写入
  return path.join(app.getPath('userData'), 'received')
}

export function resolveSaveDir() {
  const cfg = getConfig()
  const preferred = cfg.saveDir?.trim() || defaultSaveDir()
  try {
    fs.mkdirSync(preferred, { recursive: true })
    return preferred
  } catch {
    const fallback = defaultSaveDir()
    fs.mkdirSync(fallback, { recursive: true })
    return fallback
  }
}

export function ensureCacheDir() {
  fs.mkdirSync(resolveSaveDir(), { recursive: true })
}

function uniqueDestPath(dir: string, fileName: string) {
  const safe = fileName.replace(/[<>:"/\\|?*]/g, '_') || 'file'
  let dest = path.join(dir, safe)
  if (!fs.existsSync(dest)) return dest
  const ext = path.extname(safe)
  const base = path.basename(safe, ext)
  for (let i = 1; i < 1000; i++) {
    dest = path.join(dir, `${base} (${i})${ext}`)
    if (!fs.existsSync(dest)) return dest
  }
  return path.join(dir, `${Date.now()}-${safe}`)
}

export function expandFilePaths(paths: string[]): string[] {
  const out: string[] = []
  for (const p of paths) {
    if (!p || !fs.existsSync(p)) continue
    let st: fs.Stats
    try {
      st = fs.statSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) {
      for (const ent of fs.readdirSync(p, { withFileTypes: true })) {
        if (ent.isFile()) out.push(path.join(p, ent.name))
      }
    } else if (st.isFile()) {
      out.push(p)
    }
  }
  return out
}

export function uploadFile(httpBase: string, transferId: string, filePath: string): Promise<void> {
  const url = new URL(`${httpBase}/transfer/${transferId}`)
  const stat = fs.statSync(filePath)
  if (!stat.isFile()) {
    return Promise.reject(new Error('not a file'))
  }
  const lib = url.protocol === 'https:' ? https : http
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': stat.size,
        },
      },
      (res) => {
        res.resume()
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          resolve()
        } else {
          reject(new Error(`upload failed: ${res.statusCode}`))
        }
      },
    )
    req.on('error', reject)
    const stream = createReadStream(filePath)
    stream.on('error', reject)
    stream.pipe(req)
  })
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

export async function downloadFile(
  httpBase: string,
  transferId: string,
  fileName: string,
  saveDir?: string,
): Promise<string> {
  const dir = saveDir || resolveSaveDir()
  fs.mkdirSync(dir, { recursive: true })
  const dest = uniqueDestPath(dir, fileName)
  const url = `${httpBase}/transfer/${transferId}`

  let lastErr: Error | null = null
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok || !res.body) {
        throw new Error(`download failed: ${res.status}`)
      }
      const fileStream = createWriteStream(dest)
      const nodeStream = Readable.fromWeb(res.body as import('stream/web').ReadableStream)
      await pipeline(nodeStream, fileStream)
      return dest
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
      if (fs.existsSync(dest)) {
        try {
          fs.unlinkSync(dest)
        } catch {
          /* ignore */
        }
      }
      await sleep(150 * (attempt + 1))
    }
  }
  throw lastErr ?? new Error('download failed')
}

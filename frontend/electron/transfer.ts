import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { app } from 'electron'
import { pipeline } from 'node:stream/promises'
import { createWriteStream, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { getConfig } from './config'

export type FileEntry = {
  path: string
  /** Relative path for folder trees, e.g. "Photos/a.jpg". Flat files use basename. */
  relativePath: string
}

export function defaultSaveDir() {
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

function sanitizeSegment(name: string) {
  return name.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+$/, '_') || 'file'
}

/** Resolve destination under saveDir, creating nested folders for relative paths. */
export function uniqueDestPath(dir: string, relativeName: string) {
  const parts = relativeName
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..')
    .map(sanitizeSegment)

  if (!parts.length) parts.push('file')

  const filePart = parts[parts.length - 1]
  const subDir = parts.length > 1 ? path.join(dir, ...parts.slice(0, -1)) : dir
  fs.mkdirSync(subDir, { recursive: true })

  let dest = path.join(subDir, filePart)
  if (!fs.existsSync(dest)) return dest

  const ext = path.extname(filePart)
  const base = path.basename(filePart, ext)
  for (let i = 1; i < 1000; i++) {
    dest = path.join(subDir, `${base} (${i})${ext}`)
    if (!fs.existsSync(dest)) return dest
  }
  return path.join(subDir, `${Date.now()}-${filePart}`)
}

function walkDir(abs: string, rel: string, out: FileEntry[], depth: number) {
  if (depth > 32) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true })
  } catch {
    return
  }
  for (const ent of entries) {
    if (ent.name === '.' || ent.name === '..') continue
    const childAbs = path.join(abs, ent.name)
    const childRel = rel ? `${rel}/${ent.name}` : ent.name
    try {
      if (ent.isDirectory()) {
        walkDir(childAbs, childRel.replace(/\\/g, '/'), out, depth + 1)
      } else if (ent.isFile()) {
        out.push({ path: childAbs, relativePath: childRel.replace(/\\/g, '/') })
      } else if (ent.isSymbolicLink()) {
        const st = fs.statSync(childAbs)
        if (st.isFile()) out.push({ path: childAbs, relativePath: childRel.replace(/\\/g, '/') })
        else if (st.isDirectory()) walkDir(childAbs, childRel.replace(/\\/g, '/'), out, depth + 1)
      }
    } catch {
      /* skip unreadable */
    }
  }
}

/** Expand files and folders (recursive) into flat entries with relative paths. */
export function expandFileEntries(paths: string[]): FileEntry[] {
  const out: FileEntry[] = []
  const seen = new Set<string>()

  for (const p of paths) {
    if (!p || !fs.existsSync(p)) continue
    let st: fs.Stats
    try {
      st = fs.statSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) {
      walkDir(p, path.basename(p), out, 0)
    } else if (st.isFile()) {
      out.push({ path: p, relativePath: path.basename(p) })
    }
  }

  return out.filter((e) => {
    const key = e.path.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** @deprecated Prefer expandFileEntries — kept for absolute-path callers. */
export function expandFilePaths(paths: string[]): string[] {
  return expandFileEntries(paths).map((e) => e.path)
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

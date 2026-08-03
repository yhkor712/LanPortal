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

const CHUNK_NOTIFY = 512 * 1024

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

export type TransferProgressFn = (bytesSent: number, bytesTotal: number) => void

export function uploadFile(
  httpBase: string,
  transferId: string,
  token: string,
  filePath: string,
  offset = 0,
  onProgress?: TransferProgressFn,
): Promise<void> {
  const url = new URL(`${httpBase}/transfer/${transferId}`)
  const stat = fs.statSync(filePath)
  if (!stat.isFile()) {
    return Promise.reject(new Error('not a file'))
  }
  if (offset < 0 || offset > stat.size) {
    return Promise.reject(new Error('invalid offset'))
  }
  const remaining = stat.size - offset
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
          'Content-Length': remaining,
          'X-Transfer-Token': token,
          'X-Transfer-Offset': String(offset),
        },
      },
      (res) => {
        res.resume()
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          onProgress?.(stat.size, stat.size)
          resolve()
        } else {
          reject(new Error(`upload failed: ${res.statusCode}`))
        }
      },
    )
    req.on('error', reject)
    const stream = createReadStream(filePath, { start: offset })
    let sent = offset
    let lastNotify = offset
    stream.on('data', (chunk: Buffer | string) => {
      const n = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
      sent += n
      if (onProgress && sent - lastNotify >= CHUNK_NOTIFY) {
        lastNotify = sent
        onProgress(sent, stat.size)
      }
    })
    stream.on('error', reject)
    stream.pipe(req)
  })
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

export type PartialInfo = {
  transferId: string
  fileName: string
  fileSize: number
  partialPath: string
  offset: number
  token: string
}

function partialMetaPath(partialPath: string) {
  return `${partialPath}.lpmeta`
}

export function readPartialMeta(partialPath: string): PartialInfo | null {
  try {
    const raw = fs.readFileSync(partialMetaPath(partialPath), 'utf8')
    return JSON.parse(raw) as PartialInfo
  } catch {
    return null
  }
}

export function writePartialMeta(info: PartialInfo) {
  fs.writeFileSync(partialMetaPath(info.partialPath), JSON.stringify(info), 'utf8')
}

export function clearPartialMeta(partialPath: string) {
  try {
    fs.unlinkSync(partialMetaPath(partialPath))
  } catch {
    /* ignore */
  }
}

export function partialPathFor(transferId: string, fileName: string, saveDir?: string) {
  const dir = saveDir || resolveSaveDir()
  const safe = sanitizeSegment(fileName.replace(/\\/g, '/').split('/').pop() || 'file')
  return path.join(dir, `.${transferId}.${safe}.partial`)
}

export async function downloadFile(
  httpBase: string,
  transferId: string,
  token: string,
  fileName: string,
  fileSize: number,
  saveDir?: string,
  resumeOffset = 0,
  onProgress?: TransferProgressFn,
): Promise<string> {
  const dir = saveDir || resolveSaveDir()
  fs.mkdirSync(dir, { recursive: true })
  const partial = partialPathFor(transferId, fileName, dir)
  const url = `${httpBase}/transfer/${transferId}`

  let offset = resumeOffset
  if (offset <= 0 && fs.existsSync(partial)) {
    offset = fs.statSync(partial).size
  }

  writePartialMeta({
    transferId,
    fileName,
    fileSize,
    partialPath: partial,
    offset,
    token,
  })

  let lastErr: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'X-Transfer-Token': token,
          'X-Transfer-Offset': String(offset),
        },
      })
      if (!res.ok || !res.body) {
        throw new Error(`download failed: ${res.status}`)
      }
      const fileStream = createWriteStream(partial, offset > 0 ? { flags: 'a' } : undefined)
      const nodeStream = Readable.fromWeb(res.body as import('stream/web').ReadableStream)
      let received = offset
      let lastNotify = offset
      nodeStream.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (onProgress && received - lastNotify >= CHUNK_NOTIFY) {
          lastNotify = received
          onProgress(received, fileSize || received)
          writePartialMeta({
            transferId,
            fileName,
            fileSize,
            partialPath: partial,
            offset: received,
            token,
          })
        }
      })
      await pipeline(nodeStream, fileStream)
      onProgress?.(fileSize || received, fileSize || received)

      const dest = uniqueDestPath(dir, fileName)
      fs.renameSync(partial, dest)
      clearPartialMeta(partial)
      return dest
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
      if (fs.existsSync(partial)) {
        offset = fs.statSync(partial).size
        writePartialMeta({
          transferId,
          fileName,
          fileSize,
          partialPath: partial,
          offset,
          token,
        })
      }
      await sleep(200 * (attempt + 1))
    }
  }
  throw lastErr ?? new Error('download failed')
}

export function getResumeOffset(transferId: string, fileName: string, saveDir?: string): number {
  const partial = partialPathFor(transferId, fileName, saveDir)
  if (!fs.existsSync(partial)) return 0
  try {
    return fs.statSync(partial).size
  } catch {
    return 0
  }
}

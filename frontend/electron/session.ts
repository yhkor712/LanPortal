import WebSocket from 'ws'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { dialog, BrowserWindow } from 'electron'
import type { AppConfig } from './config'
import { saveConfig } from './config'
import type { HelloMsg } from './discovery'
import {
  uploadFile,
  downloadFile,
  resolveSaveDir,
  expandFileEntries,
  getResumeOffset,
  type FileEntry,
} from './transfer'
import { appendHistory } from './history'
import {
  appendChatMessage,
  getMessages,
  listThreads,
  syncThreadNames,
  updateMessageStatus,
  type ChatMsg,
  type ChatThread,
} from './chatStore'
import os from 'node:os'

export type DeviceInfo = {
  deviceId: string
  deviceName: string
  platform: string
  lastSeen: number
}

export type UserPresence = {
  userId: string
  displayName: string
  devices: DeviceInfo[]
}

export type GroupInfo = {
  groupId: string
  name: string
  memberUserIds: string[]
}

export type Peer = {
  deviceId: string
  displayName: string
  deviceName?: string
  userId?: string
  platform: string
  lastSeen: number
}

export type LanEvent =
  | { type: 'connection'; status: 'connecting' | 'connected' | 'error' | 'disconnected'; message?: string; host?: string }
  | { type: 'presence'; peers: Peer[]; users: UserPresence[]; groups: GroupInfo[] }
  | { type: 'register_ok'; userId: string; displayName: string; deviceName: string }
  | { type: 'chat'; messageId: string; fromDeviceId: string; toDeviceId: string; text: string; ts: number; peerUserId?: string; fromUserId?: string; status?: ChatMsg['status'] }
  | { type: 'chat_fail'; messageId: string; reason: string }
  | { type: 'chat_threads'; threads: ChatThread[] }
  | { type: 'chat_message'; message: ChatMsg; threads: ChatThread[] }
  | {
      type: 'transfer_offer'
      transferId: string
      fromDeviceId: string
      fromUserId?: string
      fileName: string
      fileSize: number
      mimeType: string
    }
  | {
      type: 'transfer_progress'
      transferId: string
      phase: 'uploading' | 'downloading' | 'done' | 'fail' | 'resuming'
      localPath?: string
      reason?: string
      fileName?: string
      bytesSent?: number
      bytesTotal?: number
      recoverable?: boolean
    }
  | { type: 'transfer_done'; transferId: string }
  | { type: 'transfer_fail'; transferId: string; reason: string; recoverable?: boolean }
  | { type: 'ui'; expanded: boolean }
  | { type: 'files_dropped'; paths: string[] }
  | { type: 'ball_files_dropped'; paths: string[] }
  | { type: 'send_ok'; count: number; toDeviceId: string }
  | { type: 'send_fail'; reason: string }
  | { type: 'received_file'; transferId: string; fileName: string; localPath: string }
  | { type: 'history'; items: ReturnType<typeof appendHistory> }
  | { type: 'group_ok'; action: string; groupId: string; name?: string; memberUserIds?: string[] }
  | { type: 'group_fail'; reason: string }

type Handlers = {
  onEvent: (evt: LanEvent) => void
}

type PendingOffer = {
  transferId: string
  transferToken: string
  fromDeviceId: string
  fromUserId: string
  toDeviceId: string
  fileName: string
  fileSize: number
  mimeType: string
}

type PendingUpload = {
  filePath: string
  token: string
  fileSize: number
}

export class LanSession {
  private cfg: AppConfig
  private handlers: Handlers
  private ws: WebSocket | null = null
  private hello: HelloMsg | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private peers = new Map<string, Peer>()
  private users: UserPresence[] = []
  private groups: GroupInfo[] = []
  private userId = ''
  private pendingUploads = new Map<string, PendingUpload>()
  private pendingOffers = new Map<string, PendingOffer>()
  private uploading = new Set<string>()
  private downloading = new Set<string>()
  private confirmBatch: PendingOffer[] = []
  private confirmTimer: NodeJS.Timeout | null = null
  private confirming = false
  private resumeTimers = new Map<string, NodeJS.Timeout>()
  private resumeAttempts = new Map<string, number>()
  private uploadWaiters = new Map<
    string,
    { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >()

  constructor(cfg: AppConfig, handlers: Handlers) {
    this.cfg = cfg
    this.handlers = handlers
  }

  setConfig(cfg: AppConfig) {
    this.cfg = cfg
  }

  get httpBase() {
    if (!this.hello) return ''
    return `http://${this.hello.host}:${this.hello.httpPort}`
  }

  getPresence() {
    return { peers: [...this.peers.values()], users: this.users, groups: this.groups, userId: this.userId }
  }

  async connect(hello: HelloMsg) {
    this.hello = hello
    this.handlers.onEvent({ type: 'connection', status: 'connecting', host: hello.host })
    const url = `ws://${hello.host}:${hello.wsPort}/ws`
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url)
      this.ws = ws
      let settled = false
      const finish = (err?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve()
      }
      const timer = setTimeout(() => {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        finish(new Error('连接超时：未收到 register_ok'))
      }, 8000)
      ws.on('open', () => {
        const userName = this.cfg.userName || this.cfg.displayName || os.hostname()
        const userPin = this.cfg.userPin || '0000'
        const roomPin = this.cfg.roomPin || this.cfg.discoverToken || 'lanportal'
        this.send({
          type: 'register',
          deviceId: this.cfg.deviceId,
          deviceName: this.cfg.deviceName || os.hostname(),
          displayName: this.cfg.displayName || os.hostname(),
          userName,
          userPin,
          roomPin,
          platform: process.platform,
        })
      })
      ws.on('message', (data) => {
        void this.onMessage(data.toString('utf8'), () => {
          this.startHeartbeat()
          this.handlers.onEvent({ type: 'connection', status: 'connected', host: hello.host })
          finish()
        })
      })
      ws.on('close', () => {
        this.stopHeartbeat()
        this.handlers.onEvent({ type: 'connection', status: 'disconnected' })
        finish(new Error('connection closed before register_ok'))
      })
      ws.on('error', (err) => {
        this.handlers.onEvent({ type: 'connection', status: 'error', message: String(err) })
        finish(err instanceof Error ? err : new Error(String(err)))
      })
    })
  }

  close() {
    this.stopHeartbeat()
    if (this.confirmTimer) clearTimeout(this.confirmTimer)
    for (const t of this.resumeTimers.values()) clearTimeout(t)
    this.resumeTimers.clear()
    this.ws?.close()
    this.ws = null
  }

  sendChat(toDeviceId: string, text: string) {
    const peer = this.peers.get(toDeviceId)
    const peerUserId = peer?.userId || toDeviceId
    void this.sendChatToUser(peerUserId, text)
  }

  /** Send chat keyed by peer userId; delivers to any online device of that user. */
  sendChatToUser(peerUserId: string, text: string): { ok: boolean; reason?: string; messageId?: string } {
    const trimmed = text.trim()
    if (!trimmed) return { ok: false, reason: 'empty' }

    const dest = this.resolveOnlineDeviceForUser(peerUserId)
    const messageId = randomUUID()
    const ts = Date.now()
    const peerName = this.userName(peerUserId)
    const status: ChatMsg['status'] = dest ? 'sent' : 'failed'

    const { threads, message } = appendChatMessage(
      {
        messageId,
        peerUserId,
        fromUserId: this.userId || this.cfg.userId || '',
        fromDeviceId: this.cfg.deviceId,
        toDeviceId: dest?.deviceId,
        text: trimmed,
        ts,
        direction: 'out',
        status,
      },
      { peerName },
    )

    this.handlers.onEvent({ type: 'chat_message', message, threads })
    this.handlers.onEvent({ type: 'chat_threads', threads })

    if (!dest) {
      this.handlers.onEvent({
        type: 'chat_fail',
        messageId,
        reason: 'offline',
      })
      return { ok: false, reason: 'offline', messageId }
    }

    this.send({
      type: 'chat',
      messageId,
      fromDeviceId: this.cfg.deviceId,
      fromUserId: this.userId || this.cfg.userId || '',
      toDeviceId: dest.deviceId,
      text: trimmed,
      ts,
    })

    const items = appendHistory({
      kind: 'chat',
      ts,
      peerId: peerUserId,
      peerName,
      text: trimmed,
      direction: 'out',
    })
    this.handlers.onEvent({ type: 'history', items })
    return { ok: true, messageId }
  }

  retryChat(peerUserId: string, messageId: string): { ok: boolean; reason?: string } {
    const msg = getMessages(peerUserId).find((m) => m.messageId === messageId)
    if (!msg || msg.direction !== 'out') return { ok: false, reason: 'not_found' }
    const dest = this.resolveOnlineDeviceForUser(peerUserId)
    if (!dest) {
      updateMessageStatus(peerUserId, messageId, 'failed')
      this.handlers.onEvent({ type: 'chat_threads', threads: listThreads() })
      return { ok: false, reason: 'offline' }
    }
    const updated = updateMessageStatus(peerUserId, messageId, 'sent')
    this.send({
      type: 'chat',
      messageId: msg.messageId,
      fromDeviceId: this.cfg.deviceId,
      fromUserId: this.userId || this.cfg.userId || '',
      toDeviceId: dest.deviceId,
      text: msg.text,
      ts: msg.ts,
    })
    const threads = listThreads()
    this.handlers.onEvent({ type: 'chat_threads', threads })
    if (updated) {
      this.handlers.onEvent({
        type: 'chat_message',
        message: { ...updated, toDeviceId: dest.deviceId },
        threads,
      })
    }
    return { ok: true }
  }

  private resolveOnlineDeviceForUser(peerUserId: string): Peer | undefined {
    const user = this.users.find((u) => u.userId === peerUserId)
    if (user?.devices.length) {
      const other = user.devices.find((d) => d.deviceId !== this.cfg.deviceId) || user.devices[0]
      return this.peers.get(other.deviceId)
    }
    // fallback: peerUserId might still be a deviceId
    return this.peers.get(peerUserId)
  }

  private userName(userId: string) {
    const u = this.users.find((x) => x.userId === userId)
    if (u?.displayName) return u.displayName
    const peer = [...this.peers.values()].find((p) => p.userId === userId || p.deviceId === userId)
    return peer?.displayName || userId.slice(0, 8)
  }

  createGroup(name: string) {
    this.send({ type: 'group_create', groupName: name })
  }

  joinGroup(groupId: string) {
    this.send({ type: 'group_join', groupId })
  }

  leaveGroup(groupId: string) {
    this.send({ type: 'group_leave', groupId })
  }

  /** Accept raw paths or pre-expanded entries; folders are walked recursively. */
  async sendFiles(filePaths: string[], toDeviceId: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('未连接服务器')
    }
    if (!this.peers.has(toDeviceId)) {
      throw new Error('对方不在线')
    }
    const entries = expandFileEntries(filePaths)
    if (!entries.length) {
      throw new Error('没有可发送的文件（空文件夹？）')
    }
    let sent = 0
    const errors: string[] = []
    for (const entry of entries) {
      try {
        await this.offerAndUpload(entry, { toDeviceId })
        sent++
      } catch (err) {
        errors.push(`${entry.relativePath}: ${String(err)}`)
      }
    }
    saveConfig({ lastSendToDeviceId: toDeviceId })
    if (sent > 0) {
      this.handlers.onEvent({ type: 'send_ok', count: sent, toDeviceId })
      const items = appendHistory({
        kind: 'transfer',
        ts: Date.now(),
        peerId: toDeviceId,
        peerName: this.peerName(toDeviceId),
        direction: 'out',
        fileName: entries.length === 1 ? entries[0].relativePath : `${sent}/${entries.length} 个文件`,
        count: sent,
        status: errors.length ? 'fail' : 'ok',
        detail: errors.length ? errors.slice(0, 3).join('; ') : undefined,
      })
      this.handlers.onEvent({ type: 'history', items })
    }
    if (errors.length && sent === 0) {
      throw new Error(errors[0])
    }
    if (errors.length) {
      this.handlers.onEvent({ type: 'send_fail', reason: `${errors.length} 个文件失败` })
    }
  }

  async sendFilesToUser(filePaths: string[], toUserId: string) {
    const user = this.users.find((u) => u.userId === toUserId)
    if (!user?.devices.length) throw new Error('对方不在线')
    const dest =
      user.devices.find((d) => d.deviceId !== this.cfg.deviceId) || user.devices[0]
    await this.sendFiles(filePaths, dest.deviceId)
  }

  async sendFilesToGroup(filePaths: string[], groupId: string) {
    const group = this.groups.find((g) => g.groupId === groupId)
    if (!group) throw new Error('群组不存在')
    const targets: string[] = []
    for (const uid of group.memberUserIds) {
      if (uid === this.userId) continue
      const user = this.users.find((u) => u.userId === uid)
      if (!user?.devices.length) continue
      targets.push(user.devices[0].deviceId)
    }
    if (!targets.length) throw new Error('群组内没有其他在线成员')
    let okDevices = 0
    const fails: string[] = []
    for (const deviceId of targets) {
      try {
        await this.sendFiles(filePaths, deviceId)
        okDevices++
      } catch (err) {
        fails.push(`${this.peerName(deviceId)}: ${String(err)}`)
      }
    }
    if (okDevices > 0) {
      this.handlers.onEvent({ type: 'send_ok', count: okDevices, toDeviceId: groupId })
    }
    if (fails.length && okDevices === 0) throw new Error(fails[0])
  }

  async offerAndUpload(entry: FileEntry, target: { toDeviceId?: string; toUserId?: string }) {
    const stat = fs.statSync(entry.path)
    if (!stat.isFile()) {
      throw new Error(`不是文件: ${entry.path}`)
    }
    const transferId = randomUUID()
    const fileName = entry.relativePath || path.basename(entry.path)
    this.pendingUploads.set(transferId, { filePath: entry.path, token: '', fileSize: stat.size })
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.uploadWaiters.delete(transferId)
        reject(new Error('等待对方接收超时'))
      }, 15 * 60 * 1000)
      this.uploadWaiters.set(transferId, { resolve, reject, timer })
    })
    this.send({
      type: 'transfer_offer',
      transferId,
      fromDeviceId: this.cfg.deviceId,
      toDeviceId: target.toDeviceId || '',
      toUserId: target.toUserId || '',
      fileName,
      fileSize: stat.size,
      mimeType: 'application/octet-stream',
    })
    this.handlers.onEvent({
      type: 'transfer_progress',
      transferId,
      phase: 'uploading',
      fileName,
      bytesSent: 0,
      bytesTotal: stat.size,
    })
    await done
  }

  async acceptTransfer(transferId: string) {
    const offer = this.pendingOffers.get(transferId)
    if (!offer || !this.hello) return
    if (this.downloading.has(transferId)) return

    const offset = getResumeOffset(transferId, offer.fileName)
    this.send({
      type: 'transfer_accept',
      transferId,
      fromDeviceId: offer.fromDeviceId,
      toDeviceId: this.cfg.deviceId,
      offset,
    })
    // Let server mark accepted before GET (avoids 409 churn).
    await new Promise((r) => setTimeout(r, 80))
    await this.resumeDownload(transferId)
  }

  private async resumeDownload(transferId: string) {
    const offer = this.pendingOffers.get(transferId)
    if (!offer || !this.hello) return
    if (this.downloading.has(transferId)) return
    this.downloading.add(transferId)

    const offset = getResumeOffset(transferId, offer.fileName)
    this.handlers.onEvent({
      type: 'transfer_progress',
      transferId,
      phase: offset > 0 ? 'resuming' : 'downloading',
      fileName: offer.fileName,
      bytesSent: offset,
      bytesTotal: offer.fileSize,
    })
    try {
      const localPath = await downloadFile(
        this.httpBase,
        transferId,
        offer.transferToken,
        offer.fileName,
        offer.fileSize,
        resolveSaveDir(),
        offset,
        (bytesSent, bytesTotal) => {
          this.send({
            type: 'transfer_progress',
            transferId,
            bytesSent,
            bytesTotal,
          })
          this.handlers.onEvent({
            type: 'transfer_progress',
            transferId,
            phase: 'downloading',
            fileName: offer.fileName,
            bytesSent,
            bytesTotal,
          })
        },
      )
      this.pendingOffers.delete(transferId)
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'done',
        localPath,
        fileName: offer.fileName,
        bytesSent: offer.fileSize,
        bytesTotal: offer.fileSize,
      })
      this.handlers.onEvent({
        type: 'received_file',
        transferId,
        fileName: offer.fileName,
        localPath,
      })
      const items = appendHistory({
        kind: 'transfer',
        ts: Date.now(),
        peerId: offer.fromDeviceId,
        peerName: this.peerName(offer.fromDeviceId),
        direction: 'in',
        fileName: offer.fileName,
        localPath,
        count: 1,
        status: 'ok',
      })
      this.handlers.onEvent({ type: 'history', items })
    } catch (err) {
      const reason = String(err)
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'fail',
        reason,
        fileName: offer.fileName,
        recoverable: true,
      })
      this.scheduleResume(transferId)
    } finally {
      this.downloading.delete(transferId)
    }
  }

  rejectTransfer(transferId: string) {
    const offer = this.pendingOffers.get(transferId)
    this.send({
      type: 'transfer_reject',
      transferId,
      fromDeviceId: offer?.fromDeviceId ?? '',
      toDeviceId: this.cfg.deviceId,
      reason: 'user_rejected',
    })
    this.pendingOffers.delete(transferId)
    const t = this.resumeTimers.get(transferId)
    if (t) clearTimeout(t)
    this.resumeTimers.delete(transferId)
  }

  private scheduleResume(transferId: string) {
    if (this.resumeTimers.has(transferId)) return
    const attempts = (this.resumeAttempts.get(transferId) || 0) + 1
    this.resumeAttempts.set(transferId, attempts)
    if (attempts > 8) {
      this.pendingOffers.delete(transferId)
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'fail',
        reason: '续传次数过多，请重新发送',
        recoverable: false,
      })
      return
    }
    const delay = Math.min(1500 * attempts, 8000)
    const timer = setTimeout(() => {
      this.resumeTimers.delete(transferId)
      const offer = this.pendingOffers.get(transferId)
      if (!offer || !this.hello) return
      const offset = getResumeOffset(transferId, offer.fileName)
      this.send({
        type: 'transfer_resume',
        transferId,
        offset,
      })
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'resuming',
        fileName: offer.fileName,
        bytesSent: offset,
        bytesTotal: offer.fileSize,
        recoverable: true,
      })
    }, delay)
    this.resumeTimers.set(transferId, timer)
  }

  private settleUploadWaiter(transferId: string, err?: Error) {
    const w = this.uploadWaiters.get(transferId)
    if (!w) return
    clearTimeout(w.timer)
    this.uploadWaiters.delete(transferId)
    if (err) w.reject(err)
    else w.resolve()
  }

  private send(obj: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj))
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: 'heartbeat', deviceId: this.cfg.deviceId })
    }, 15000)
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private peerName(deviceId: string) {
    return this.peers.get(deviceId)?.displayName || deviceId.slice(0, 8)
  }

  private sameUser(fromUserId: string) {
    return !!fromUserId && !!this.userId && fromUserId === this.userId
  }

  private async onMessage(raw: string, onRegistered?: () => void) {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const type = msg.type as string
    switch (type) {
      case 'register_ok':
        this.userId = String(msg.userId || '')
        saveConfig({
          userId: this.userId,
          displayName: String(msg.displayName || this.cfg.displayName),
        })
        this.handlers.onEvent({
          type: 'register_ok',
          userId: this.userId,
          displayName: String(msg.displayName || ''),
          deviceName: String(msg.deviceName || ''),
        })
        onRegistered?.()
        break
      case 'register_fail':
        this.handlers.onEvent({
          type: 'connection',
          status: 'error',
          message: `注册失败: ${String(msg.reason)}`,
        })
        this.ws?.close()
        break
      case 'presence': {
        const peers = (msg.peers as Peer[]) || []
        this.peers = new Map(peers.map((p) => [p.deviceId, p]))
        this.users = (msg.users as UserPresence[]) || []
        this.groups = (msg.groups as GroupInfo[]) || []
        this.handlers.onEvent({
          type: 'presence',
          peers,
          users: this.users,
          groups: this.groups,
        })
        const nameByUserId: Record<string, string> = {}
        for (const u of this.users) nameByUserId[u.userId] = u.displayName
        for (const p of peers) {
          if (p.userId && p.displayName) nameByUserId[p.userId] = p.displayName
          if (p.displayName) nameByUserId[p.deviceId] = p.displayName
        }
        const threads = syncThreadNames(nameByUserId)
        this.handlers.onEvent({ type: 'chat_threads', threads })
        break
      }
      case 'chat': {
        const messageId = String(msg.messageId)
        const fromDeviceId = String(msg.fromDeviceId)
        const toDeviceId = String(msg.toDeviceId)
        const text = String(msg.text)
        const ts = Number(msg.ts) || Date.now()
        const fromUserId =
          String(msg.fromUserId || '') ||
          this.peers.get(fromDeviceId)?.userId ||
          fromDeviceId
        const isSelf = fromDeviceId === this.cfg.deviceId
        const peerUserId = isSelf
          ? this.peers.get(toDeviceId)?.userId || toDeviceId
          : fromUserId
        const peerName = this.userName(peerUserId)

        if (isSelf) {
          // Outbound already persisted locally; ignore echo (de-dupe also covers this).
          break
        }

        const { threads, message } = appendChatMessage(
          {
            messageId,
            peerUserId,
            fromUserId,
            fromDeviceId,
            toDeviceId,
            text,
            ts,
            direction: 'in',
            status: 'sent',
          },
          { bumpUnread: true, peerName },
        )
        this.handlers.onEvent({
          type: 'chat',
          messageId,
          fromDeviceId,
          toDeviceId,
          text,
          ts,
          peerUserId,
          fromUserId,
          status: 'sent',
        })
        this.handlers.onEvent({ type: 'chat_message', message, threads })
        this.handlers.onEvent({ type: 'chat_threads', threads })
        const items = appendHistory({
          kind: 'chat',
          ts,
          peerId: peerUserId,
          peerName,
          text,
          direction: 'in',
        })
        this.handlers.onEvent({ type: 'history', items })
        break
      }
      case 'chat_fail': {
        const messageId = String(msg.messageId)
        const reason = String(msg.reason)
        // Best-effort: mark failed in any thread that owns this messageId.
        const threads = listThreads()
        for (const t of threads) {
          const updated = updateMessageStatus(t.peerUserId, messageId, 'failed')
          if (updated) {
            this.handlers.onEvent({
              type: 'chat_message',
              message: updated,
              threads: listThreads(),
            })
            break
          }
        }
        this.handlers.onEvent({ type: 'chat_fail', messageId, reason })
        this.handlers.onEvent({ type: 'chat_threads', threads: listThreads() })
        break
      }
      case 'transfer_ready': {
        const transferId = String(msg.transferId)
        const pending = this.pendingUploads.get(transferId)
        if (pending) {
          pending.token = String(msg.transferToken || '')
        }
        break
      }
      case 'transfer_offer':
        this.enqueueOffer({
          transferId: String(msg.transferId),
          transferToken: String(msg.transferToken || ''),
          fromDeviceId: String(msg.fromDeviceId),
          fromUserId: String(msg.fromUserId || ''),
          toDeviceId: String(msg.toDeviceId),
          fileName: String(msg.fileName),
          fileSize: Number(msg.fileSize) || 0,
          mimeType: String(msg.mimeType || 'application/octet-stream'),
        })
        break
      case 'transfer_accept': {
        const transferId = String(msg.transferId)
        const pending = this.pendingUploads.get(transferId)
        if (!pending || !this.hello || this.uploading.has(transferId)) break
        if (msg.transferToken) pending.token = String(msg.transferToken)
        const offset = Number(msg.offset) || 0
        this.uploading.add(transferId)
        void this.runUpload(transferId, pending, offset)
        break
      }
      case 'transfer_resume': {
        const transferId = String(msg.transferId)
        const pending = this.pendingUploads.get(transferId)
        if (!pending || !this.hello) break
        if (msg.transferToken) pending.token = String(msg.transferToken)
        const offset = Number(msg.offset) || 0
        if (this.uploading.has(transferId)) break
        this.uploading.add(transferId)
        this.handlers.onEvent({
          type: 'transfer_progress',
          transferId,
          phase: 'resuming',
          fileName: path.basename(pending.filePath),
          bytesSent: offset,
          bytesTotal: pending.fileSize,
          recoverable: true,
        })
        void this.runUpload(transferId, pending, offset)
        break
      }
      case 'transfer_resuming': {
        const transferId = String(msg.transferId)
        const offer = this.pendingOffers.get(transferId)
        if (offer && msg.transferToken) {
          offer.transferToken = String(msg.transferToken)
        }
        if (offer && !this.downloading.has(transferId)) {
          void this.resumeDownload(transferId)
        }
        break
      }
      case 'transfer_progress':
        this.handlers.onEvent({
          type: 'transfer_progress',
          transferId: String(msg.transferId),
          phase: 'downloading',
          bytesSent: Number(msg.bytesSent) || 0,
          bytesTotal: Number(msg.bytesTotal) || 0,
        })
        break
      case 'transfer_done':
        this.pendingUploads.delete(String(msg.transferId))
        this.handlers.onEvent({ type: 'transfer_done', transferId: String(msg.transferId) })
        break
      case 'transfer_fail': {
        const transferId = String(msg.transferId)
        const recoverable = !!msg.recoverable
        if (!recoverable) {
          this.pendingUploads.delete(transferId)
          this.pendingOffers.delete(transferId)
          this.resumeAttempts.delete(transferId)
          const t = this.resumeTimers.get(transferId)
          if (t) clearTimeout(t)
          this.resumeTimers.delete(transferId)
          this.settleUploadWaiter(transferId, new Error(String(msg.reason || 'transfer_fail')))
        } else if (this.pendingOffers.has(transferId)) {
          this.scheduleResume(transferId)
        }
        this.uploading.delete(transferId)
        this.downloading.delete(transferId)
        this.handlers.onEvent({
          type: 'transfer_fail',
          transferId,
          reason: String(msg.reason),
          recoverable,
        })
        this.handlers.onEvent({
          type: 'transfer_progress',
          transferId,
          phase: 'fail',
          reason: String(msg.reason),
          recoverable,
        })
        break
      }
      case 'group_ok':
        this.handlers.onEvent({
          type: 'group_ok',
          action: String(msg.action),
          groupId: String(msg.groupId),
          name: msg.name ? String(msg.name) : undefined,
          memberUserIds: msg.memberUserIds as string[] | undefined,
        })
        break
      case 'group_fail':
        this.handlers.onEvent({ type: 'group_fail', reason: String(msg.reason) })
        break
    }
  }

  private enqueueOffer(offer: PendingOffer) {
    this.pendingOffers.set(offer.transferId, offer)
    this.handlers.onEvent({
      type: 'transfer_offer',
      transferId: offer.transferId,
      fromDeviceId: offer.fromDeviceId,
      fromUserId: offer.fromUserId,
      fileName: offer.fileName,
      fileSize: offer.fileSize,
      mimeType: offer.mimeType,
    })

    // Own other device → auto accept
    if (this.sameUser(offer.fromUserId) || this.cfg.receivePolicy === 'silent') {
      void this.acceptTransfer(offer.transferId)
      return
    }

    this.confirmBatch.push(offer)
    if (this.confirmTimer) clearTimeout(this.confirmTimer)
    this.confirmTimer = setTimeout(() => {
      void this.flushConfirmBatch()
    }, 450)
  }

  private async flushConfirmBatch() {
    if (this.confirming) return
    const batch = this.confirmBatch.splice(0)
    if (!batch.length) return
    this.confirming = true
    try {
      const win = BrowserWindow.getAllWindows()[0]
      const fromName = this.peerName(batch[0].fromDeviceId)
      const totalSize = batch.reduce((s, o) => s + o.fileSize, 0)
      const preview =
        batch.length === 1
          ? batch[0].fileName
          : batch
              .slice(0, 5)
              .map((o) => o.fileName)
              .join('\n') + (batch.length > 5 ? `\n…共 ${batch.length} 个文件` : '')

      const result = await dialog.showMessageBox(win!, {
        type: 'question',
        buttons: ['全部接收', '全部拒绝'],
        defaultId: 0,
        cancelId: 1,
        title: 'LanPortal 文件接收',
        message:
          batch.length === 1
            ? `收到文件：${batch[0].fileName}`
            : `收到 ${batch.length} 个文件（来自 ${fromName}）`,
        detail: `${preview}\n\n合计 ${formatSize(totalSize)}\n保存到：${resolveSaveDir()}`,
      })

      if (result.response === 0) {
        for (const offer of batch) {
          if (this.pendingOffers.has(offer.transferId)) {
            await this.acceptTransfer(offer.transferId)
          }
        }
      } else {
        for (const offer of batch) {
          this.rejectTransfer(offer.transferId)
        }
      }
    } finally {
      this.confirming = false
      if (this.confirmBatch.length) {
        void this.flushConfirmBatch()
      }
    }
  }

  private async runUpload(transferId: string, pending: PendingUpload, offset: number) {
    try {
      if (!pending.token) {
        for (let i = 0; i < 40 && !pending.token; i++) {
          await new Promise((r) => setTimeout(r, 50))
        }
      }
      if (!pending.token) {
        throw new Error('missing transfer token')
      }
      await uploadFile(
        this.httpBase,
        transferId,
        pending.token,
        pending.filePath,
        offset,
        (bytesSent, bytesTotal) => {
          this.send({
            type: 'transfer_progress',
            transferId,
            bytesSent,
            bytesTotal,
          })
          this.handlers.onEvent({
            type: 'transfer_progress',
            transferId,
            phase: 'uploading',
            fileName: path.basename(pending.filePath),
            bytesSent,
            bytesTotal,
          })
        },
      )
      this.pendingUploads.delete(transferId)
      this.settleUploadWaiter(transferId)
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'done',
        fileName: path.basename(pending.filePath),
        bytesSent: pending.fileSize,
        bytesTotal: pending.fileSize,
      })
    } catch (err) {
      const reason = String(err)
      this.settleUploadWaiter(transferId, err instanceof Error ? err : new Error(reason))
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'fail',
        reason,
        recoverable: true,
      })
    } finally {
      this.uploading.delete(transferId)
    }
  }
}

function formatSize(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

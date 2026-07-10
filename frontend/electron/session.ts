import WebSocket from 'ws'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { dialog, BrowserWindow } from 'electron'
import type { AppConfig } from './config'
import { saveConfig } from './config'
import type { HelloMsg } from './discovery'
import { uploadFile, downloadFile, resolveSaveDir } from './transfer'
import os from 'node:os'

export type LanEvent =
  | { type: 'connection'; status: 'connecting' | 'connected' | 'error' | 'disconnected'; message?: string; host?: string }
  | { type: 'presence'; peers: Peer[] }
  | { type: 'chat'; messageId: string; fromDeviceId: string; toDeviceId: string; text: string; ts: number }
  | { type: 'chat_fail'; messageId: string; reason: string }
  | { type: 'transfer_offer'; transferId: string; fromDeviceId: string; fileName: string; fileSize: number; mimeType: string }
  | { type: 'transfer_progress'; transferId: string; phase: 'uploading' | 'downloading' | 'done' | 'fail'; localPath?: string; reason?: string; fileName?: string }
  | { type: 'transfer_done'; transferId: string }
  | { type: 'transfer_fail'; transferId: string; reason: string }
  | { type: 'ui'; expanded: boolean }
  | { type: 'files_dropped'; paths: string[] }
  | { type: 'ball_files_dropped'; paths: string[] }
  | { type: 'send_ok'; count: number; toDeviceId: string }
  | { type: 'send_fail'; reason: string }
  | { type: 'received_file'; transferId: string; fileName: string; localPath: string }

export type Peer = {
  deviceId: string
  displayName: string
  platform: string
  lastSeen: number
}

type Handlers = {
  onEvent: (evt: LanEvent) => void
}

type PendingOffer = {
  transferId: string
  fromDeviceId: string
  toDeviceId: string
  fileName: string
  fileSize: number
  mimeType: string
}

export class LanSession {
  private cfg: AppConfig
  private handlers: Handlers
  private ws: WebSocket | null = null
  private hello: HelloMsg | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private peers = new Map<string, Peer>()
  private pendingUploads = new Map<string, string>()
  private pendingOffers = new Map<string, PendingOffer>()
  private uploading = new Set<string>()

  constructor(cfg: AppConfig, handlers: Handlers) {
    this.cfg = cfg
    this.handlers = handlers
  }

  get httpBase() {
    if (!this.hello) return ''
    return `http://${this.hello.host}:${this.hello.httpPort}`
  }

  async connect(hello: HelloMsg) {
    this.hello = hello
    this.handlers.onEvent({ type: 'connection', status: 'connecting', host: hello.host })
    const url = `ws://${hello.host}:${hello.wsPort}/ws`
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url)
      this.ws = ws
      ws.on('open', () => {
        this.send({
          type: 'register',
          deviceId: this.cfg.deviceId,
          displayName: this.cfg.displayName || os.hostname(),
          platform: process.platform,
        })
        this.startHeartbeat()
        this.handlers.onEvent({ type: 'connection', status: 'connected', host: hello.host })
        resolve()
      })
      ws.on('message', (data) => this.onMessage(data.toString('utf8')))
      ws.on('close', () => {
        this.stopHeartbeat()
        this.handlers.onEvent({ type: 'connection', status: 'disconnected' })
      })
      ws.on('error', (err) => {
        this.handlers.onEvent({ type: 'connection', status: 'error', message: String(err) })
        reject(err)
      })
    })
  }

  close() {
    this.stopHeartbeat()
    this.ws?.close()
    this.ws = null
  }

  sendChat(toDeviceId: string, text: string) {
    const messageId = randomUUID()
    this.send({
      type: 'chat',
      messageId,
      fromDeviceId: this.cfg.deviceId,
      toDeviceId,
      text,
      ts: Date.now(),
    })
    this.handlers.onEvent({
      type: 'chat',
      messageId,
      fromDeviceId: this.cfg.deviceId,
      toDeviceId,
      text,
      ts: Date.now(),
    })
  }

  async sendFiles(filePaths: string[], toDeviceId: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('未连接服务器')
    }
    if (!this.peers.has(toDeviceId)) {
      throw new Error('对方不在线')
    }
    let sent = 0
    for (const filePath of filePaths) {
      if (!fs.existsSync(filePath)) continue
      const st = fs.statSync(filePath)
      if (!st.isFile()) continue
      await this.offerAndUpload(filePath, toDeviceId)
      sent++
    }
    if (sent === 0) {
      throw new Error('没有可发送的文件')
    }
    saveConfig({ lastSendToDeviceId: toDeviceId })
    this.handlers.onEvent({ type: 'send_ok', count: sent, toDeviceId })
  }

  async offerAndUpload(filePath: string, toDeviceId: string) {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) {
      throw new Error(`不是文件: ${filePath}`)
    }
    const transferId = randomUUID()
    const fileName = path.basename(filePath)
    this.pendingUploads.set(transferId, filePath)
    this.send({
      type: 'transfer_offer',
      transferId,
      fromDeviceId: this.cfg.deviceId,
      toDeviceId,
      fileName,
      fileSize: stat.size,
      mimeType: 'application/octet-stream',
    })
    this.handlers.onEvent({
      type: 'transfer_progress',
      transferId,
      phase: 'uploading',
      fileName,
    })
  }

  async acceptTransfer(transferId: string) {
    const offer = this.pendingOffers.get(transferId)
    if (!offer || !this.hello) return
    this.send({
      type: 'transfer_accept',
      transferId,
      fromDeviceId: offer.fromDeviceId,
      toDeviceId: this.cfg.deviceId,
    })
    this.handlers.onEvent({ type: 'transfer_progress', transferId, phase: 'downloading', fileName: offer.fileName })
    try {
      const localPath = await downloadFile(this.httpBase, transferId, offer.fileName, resolveSaveDir())
      this.pendingOffers.delete(transferId)
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'done',
        localPath,
        fileName: offer.fileName,
      })
      this.handlers.onEvent({
        type: 'received_file',
        transferId,
        fileName: offer.fileName,
        localPath,
      })
    } catch (err) {
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'fail',
        reason: String(err),
        fileName: offer.fileName,
      })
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

  private async onMessage(raw: string) {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const type = msg.type as string
    switch (type) {
      case 'presence': {
        const peers = (msg.peers as Peer[]) || []
        this.peers = new Map(peers.map((p) => [p.deviceId, p]))
        this.handlers.onEvent({ type: 'presence', peers })
        break
      }
      case 'chat':
        this.handlers.onEvent({
          type: 'chat',
          messageId: String(msg.messageId),
          fromDeviceId: String(msg.fromDeviceId),
          toDeviceId: String(msg.toDeviceId),
          text: String(msg.text),
          ts: Number(msg.ts) || Date.now(),
        })
        break
      case 'chat_fail':
        this.handlers.onEvent({
          type: 'chat_fail',
          messageId: String(msg.messageId),
          reason: String(msg.reason),
        })
        break
      case 'transfer_offer':
        await this.onTransferOffer({
          transferId: String(msg.transferId),
          fromDeviceId: String(msg.fromDeviceId),
          toDeviceId: String(msg.toDeviceId),
          fileName: String(msg.fileName),
          fileSize: Number(msg.fileSize) || 0,
          mimeType: String(msg.mimeType || 'application/octet-stream'),
        })
        break
      case 'transfer_accept': {
        const transferId = String(msg.transferId)
        const filePath = this.pendingUploads.get(transferId)
        if (!filePath || !this.hello || this.uploading.has(transferId)) break
        this.uploading.add(transferId)
        void this.runUpload(transferId, filePath)
        break
      }
      case 'transfer_done':
        this.handlers.onEvent({ type: 'transfer_done', transferId: String(msg.transferId) })
        break
      case 'transfer_fail':
        this.pendingUploads.delete(String(msg.transferId))
        this.pendingOffers.delete(String(msg.transferId))
        this.uploading.delete(String(msg.transferId))
        this.handlers.onEvent({
          type: 'transfer_fail',
          transferId: String(msg.transferId),
          reason: String(msg.reason),
        })
        this.handlers.onEvent({
          type: 'transfer_progress',
          transferId: String(msg.transferId),
          phase: 'fail',
          reason: String(msg.reason),
        })
        break
    }
  }

  private async runUpload(transferId: string, filePath: string) {
    try {
      await uploadFile(this.httpBase, transferId, filePath)
      this.pendingUploads.delete(transferId)
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'done',
        fileName: path.basename(filePath),
      })
    } catch (err) {
      this.handlers.onEvent({
        type: 'transfer_progress',
        transferId,
        phase: 'fail',
        reason: String(err),
      })
    } finally {
      this.uploading.delete(transferId)
    }
  }

  private async onTransferOffer(offer: PendingOffer) {
    this.pendingOffers.set(offer.transferId, offer)
    this.handlers.onEvent({
      type: 'transfer_offer',
      transferId: offer.transferId,
      fromDeviceId: offer.fromDeviceId,
      fileName: offer.fileName,
      fileSize: offer.fileSize,
      mimeType: offer.mimeType,
    })

    if (this.cfg.receivePolicy === 'silent') {
      await this.acceptTransfer(offer.transferId)
      return
    }

    const win = BrowserWindow.getAllWindows()[0]
    const fromName = this.peerName(offer.fromDeviceId)
    const result = await dialog.showMessageBox(win!, {
      type: 'question',
      buttons: ['接收', '拒绝'],
      defaultId: 0,
      cancelId: 1,
      title: 'LanPortal 文件接收',
      message: `收到文件：${offer.fileName}`,
      detail: `来自 ${fromName}，大小 ${formatSize(offer.fileSize)}\n保存到：${resolveSaveDir()}`,
    })
    if (result.response === 0) {
      await this.acceptTransfer(offer.transferId)
    } else {
      this.rejectTransfer(offer.transferId)
    }
  }
}

function formatSize(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

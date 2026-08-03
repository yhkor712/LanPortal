import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  MAX_THREADS,
  trimThreadMessages,
  upsertThreadList,
  type ChatMsg,
  type ChatThread,
} from './chatHelpers'

export type { ChatMsg, ChatThread }

type ChatStoreFile = {
  threads: ChatThread[]
  messages: Record<string, ChatMsg[]>
}

function storePath() {
  return path.join(app.getPath('userData'), 'chats.json')
}

function emptyStore(): ChatStoreFile {
  return { threads: [], messages: {} }
}

export function loadChatStore(): ChatStoreFile {
  try {
    const raw = fs.readFileSync(storePath(), 'utf8')
    const parsed = JSON.parse(raw) as ChatStoreFile
    if (!parsed || !Array.isArray(parsed.threads) || typeof parsed.messages !== 'object') {
      return emptyStore()
    }
    return {
      threads: parsed.threads.slice(0, MAX_THREADS),
      messages: parsed.messages || {},
    }
  } catch {
    return emptyStore()
  }
}

function saveChatStore(data: ChatStoreFile) {
  fs.mkdirSync(path.dirname(storePath()), { recursive: true })
  fs.writeFileSync(storePath(), JSON.stringify(data, null, 2), 'utf8')
}

export function listThreads(): ChatThread[] {
  return loadChatStore().threads
}

export function getMessages(peerUserId: string): ChatMsg[] {
  const store = loadChatStore()
  return store.messages[peerUserId] || []
}

export function clearThread(peerUserId: string): ChatThread[] {
  const store = loadChatStore()
  delete store.messages[peerUserId]
  store.threads = store.threads.filter((t) => t.peerUserId !== peerUserId)
  saveChatStore(store)
  return store.threads
}

export function markThreadRead(peerUserId: string): ChatThread[] {
  const store = loadChatStore()
  store.threads = store.threads.map((t) =>
    t.peerUserId === peerUserId ? { ...t, unread: 0 } : t,
  )
  saveChatStore(store)
  return store.threads
}

export function appendChatMessage(
  msg: Omit<ChatMsg, 'messageId'> & { messageId?: string },
  opts?: { bumpUnread?: boolean; peerName?: string },
): { threads: ChatThread[]; message: ChatMsg } {
  const store = loadChatStore()
  const message: ChatMsg = {
    ...msg,
    messageId: msg.messageId || randomUUID(),
  }
  const key = message.peerUserId
  const prev = store.messages[key] || []
  if (prev.some((m) => m.messageId === message.messageId)) {
    return { threads: store.threads, message }
  }
  store.messages[key] = trimThreadMessages([...prev, message])
  store.threads = upsertThreadList(store.threads, {
    peerUserId: key,
    peerName: opts?.peerName || key.slice(0, 8),
    updatedAt: message.ts,
    lastText: message.text.slice(0, 120),
    bumpUnread: !!opts?.bumpUnread,
  })
  saveChatStore(store)
  return { threads: store.threads, message }
}

export function updateMessageStatus(
  peerUserId: string,
  messageId: string,
  status: ChatMsg['status'],
): ChatMsg | null {
  const store = loadChatStore()
  const list = store.messages[peerUserId]
  if (!list) return null
  let updated: ChatMsg | null = null
  store.messages[peerUserId] = list.map((m) => {
    if (m.messageId !== messageId) return m
    updated = { ...m, status }
    return updated
  })
  if (updated) saveChatStore(store)
  return updated
}

export function syncThreadNames(nameByUserId: Record<string, string>): ChatThread[] {
  const store = loadChatStore()
  let changed = false
  store.threads = store.threads.map((t) => {
    const name = nameByUserId[t.peerUserId]
    if (name && name !== t.peerName) {
      changed = true
      return { ...t, peerName: name }
    }
    return t
  })
  if (changed) saveChatStore(store)
  return store.threads
}

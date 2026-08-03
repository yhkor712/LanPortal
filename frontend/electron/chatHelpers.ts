export type ChatThread = {
  peerUserId: string
  peerName: string
  updatedAt: number
  lastText: string
  unread: number
}

export type ChatMsg = {
  messageId: string
  peerUserId: string
  fromUserId: string
  fromDeviceId: string
  toDeviceId?: string
  text: string
  ts: number
  direction: 'in' | 'out'
  status?: 'sent' | 'failed' | 'pending'
}

export const MAX_THREADS = 100
export const MAX_MESSAGES_PER_THREAD = 500

/** Conversation key is the peer's userId (fallback deviceId when unknown). */
export function conversationKey(peerUserId: string): string {
  return peerUserId || 'unknown'
}

export function trimThreadMessages<T>(list: T[], max = MAX_MESSAGES_PER_THREAD): T[] {
  if (list.length <= max) return list
  return list.slice(list.length - max)
}

export function upsertThreadList(
  threads: ChatThread[],
  patch: Omit<ChatThread, 'unread'> & { unread?: number; bumpUnread?: boolean },
): ChatThread[] {
  const existing = threads.find((t) => t.peerUserId === patch.peerUserId)
  const unread = patch.bumpUnread
    ? (existing?.unread || 0) + 1
    : typeof patch.unread === 'number'
      ? patch.unread
      : existing?.unread || 0
  const next: ChatThread = {
    peerUserId: patch.peerUserId,
    peerName: patch.peerName || existing?.peerName || patch.peerUserId.slice(0, 8),
    updatedAt: patch.updatedAt,
    lastText: patch.lastText,
    unread,
  }
  const rest = threads.filter((t) => t.peerUserId !== patch.peerUserId)
  return [next, ...rest].slice(0, MAX_THREADS)
}

/** Group messages by local calendar day (YYYY-MM-DD). */
export function groupMessagesByDay<T extends { ts: number }>(messages: T[]): { day: string; items: T[] }[] {
  const groups: { day: string; items: T[] }[] = []
  for (const m of messages) {
    const d = new Date(m.ts)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.items.push(m)
    else groups.push({ day, items: [m] })
  }
  return groups
}

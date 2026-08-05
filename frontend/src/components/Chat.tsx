import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, ChatThread, GroupInfo, Peer, UserPresence } from '../state/store'
import PeerList, { type Target } from './PeerList'
import './chat.css'

function groupMessagesByDay(messages: ChatMessage[]): { day: string; items: ChatMessage[] }[] {
  const groups: { day: string; items: ChatMessage[] }[] = []
  for (const m of messages) {
    const d = new Date(m.ts)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.items.push(m)
    else groups.push({ day, items: [m] })
  }
  return groups
}

type Props = {
  peers: Peer[]
  users: UserPresence[]
  groups: GroupInfo[]
  threads: ChatThread[]
  activePeerUserId: string
  onSelectThread: (peerUserId: string) => void
  selected: Target | null
  onSelectPeer: (t: Target) => void
  messages: ChatMessage[]
  selfId: string
  selfUserId: string
  onSend: (text: string, peerUserId: string) => Promise<void>
  onRetry: (peerUserId: string, messageId: string) => Promise<void>
}

function formatTime(ts: number) {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatDayLabel(day: string) {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(date, today)) return '今天'
  if (sameDay(date, yesterday)) return '昨天'
  return `${m}/${d}`
}

function avatarLetter(name: string) {
  const t = (name || '?').trim()
  return t.slice(0, 1).toUpperCase()
}

function resolvePeerUserId(t: Target | null, peers: Peer[]): string {
  if (!t) return ''
  if (t.kind === 'user') return t.userId
  if (t.kind === 'device') {
    const p = peers.find((x) => x.deviceId === t.deviceId)
    return p?.userId || t.deviceId
  }
  return ''
}

export default function Chat({
  peers,
  users,
  groups,
  threads,
  activePeerUserId,
  onSelectThread,
  selected,
  onSelectPeer,
  messages,
  selfId,
  selfUserId,
  onSend,
  onRetry,
}: Props) {
  const [text, setText] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)
  const dayGroups = groupMessagesByDay(messages)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, activePeerUserId])

  const activeThread = threads.find((t) => t.peerUserId === activePeerUserId)
  const activeName =
    activeThread?.peerName ||
    users.find((u) => u.userId === activePeerUserId)?.displayName ||
    peers.find((p) => p.userId === activePeerUserId || p.deviceId === activePeerUserId)?.displayName ||
    (activePeerUserId ? activePeerUserId.slice(0, 8) : '')

  const onlineUserIds = new Set(users.map((u) => u.userId))
  const isOnline = !!activePeerUserId && (
    onlineUserIds.has(activePeerUserId) ||
    peers.some((p) => p.deviceId === activePeerUserId || p.userId === activePeerUserId)
  )

  return (
    <div className="chat">
      <div className="chat-threads" role="list">
        {threads.length === 0 ? (
          <div className="chat-threads-empty">暂无会话</div>
        ) : (
          threads.map((t) => (
            <button
              key={t.peerUserId}
              type="button"
              role="listitem"
              className={`chat-thread-chip ${t.peerUserId === activePeerUserId ? 'active' : ''}`}
              onClick={() => onSelectThread(t.peerUserId)}
            >
              <span className="chat-thread-avatar">{avatarLetter(t.peerName)}</span>
              <span className="chat-thread-meta">
                <span className="chat-thread-name">
                  {t.peerName}
                  {t.unread > 0 && <span className="chat-unread" />}
                </span>
                <span className="chat-thread-preview">{t.lastText || ' '}</span>
              </span>
              <span className="chat-thread-time">{formatTime(t.updatedAt)}</span>
            </button>
          ))
        )}
      </div>

      <PeerList
        peers={peers}
        users={users}
        groups={groups}
        selfId={selfId}
        selfUserId={selfUserId}
        selected={selected}
        onSelect={(t) => {
          if (t.kind === 'group') return
          onSelectPeer(t)
          const uid = resolvePeerUserId(t, peers)
          if (uid) onSelectThread(uid)
        }}
        compact
        hideGroups
      />

      <div className="chat-log">
        {!activePeerUserId ? (
          <div className="chat-empty">
            <div className="chat-empty-icon" aria-hidden>
              ⌒
            </div>
            <div className="chat-empty-title">选择会话或在线用户</div>
            <div className="chat-empty-hint">离线同事的历史也能在上方会话列表里翻看</div>
          </div>
        ) : !messages.length ? (
          <div className="chat-empty">
            <div className="chat-empty-title">和 {activeName} 打个招呼</div>
            <div className="chat-empty-hint">{isOnline ? '对方在线，直接发送即可' : '对方当前离线，消息会标记未送达'}</div>
          </div>
        ) : (
          dayGroups.map((g) => (
            <div key={g.day} className="chat-day-group">
              <div className="chat-day-sep">{formatDayLabel(g.day)}</div>
              {g.items.map((m) => (
                <div
                  key={m.messageId}
                  className={`bubble ${m.direction === 'out' ? 'me' : 'them'}${m.status === 'failed' ? ' failed' : ''}`}
                >
                  <div className="bubble-text">{m.text}</div>
                  <div className="bubble-meta">
                    <span>{formatTime(m.ts)}</span>
                    {m.status === 'failed' && (
                      <button
                        type="button"
                        className="bubble-retry"
                        onClick={() => void onRetry(activePeerUserId, m.messageId)}
                      >
                        重试
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault()
          const v = text.trim()
          if (!v || !activePeerUserId) return
          void onSend(v, activePeerUserId)
          setText('')
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={activePeerUserId ? `发给 ${activeName}…` : '先选择会话'}
          disabled={!activePeerUserId}
        />
        <button type="submit" disabled={!activePeerUserId || !text.trim()}>
          发送
        </button>
      </form>
    </div>
  )
}

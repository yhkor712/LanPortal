import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, GroupInfo, Peer, UserPresence } from '../state/store'
import PeerList, { type Target } from './PeerList'
import './chat.css'

type Props = {
  peers: Peer[]
  users: UserPresence[]
  groups: GroupInfo[]
  selected: Target | null
  onSelect: (t: Target) => void
  messages: ChatMessage[]
  selfId: string
  selfUserId: string
  onSend: (text: string, toDeviceId: string) => Promise<void>
}

function resolveDeviceId(t: Target | null, users: UserPresence[]): string {
  if (!t) return ''
  if (t.kind === 'device') return t.deviceId
  if (t.kind === 'user') {
    const u = users.find((x) => x.userId === t.userId)
    return u?.devices[0]?.deviceId || ''
  }
  return ''
}

export default function Chat({
  peers,
  users,
  groups,
  selected,
  onSelect,
  messages,
  selfId,
  selfUserId,
  onSend,
}: Props) {
  const [text, setText] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)
  const selectedDeviceId = resolveDeviceId(selected, users)

  const visible = messages.filter(
    (m) =>
      (m.fromDeviceId === selfId && m.toDeviceId === selectedDeviceId) ||
      (m.fromDeviceId === selectedDeviceId && m.toDeviceId === selfId),
  )

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [visible.length])

  return (
    <div className="chat">
      <PeerList
        peers={peers}
        users={users}
        groups={groups}
        selfId={selfId}
        selfUserId={selfUserId}
        selected={selected}
        onSelect={(t) => {
          if (t.kind === 'group') return
          onSelect(t)
        }}
        compact
        hideGroups
      />
      <div className="chat-log">
        {!selectedDeviceId ? (
          <div className="chat-empty">
            <div className="chat-empty-icon" aria-hidden>
              ⌒
            </div>
            <div className="chat-empty-title">选择一位在线用户</div>
            <div className="chat-empty-hint">局域网内发现设备后，即可开始对话</div>
          </div>
        ) : !visible.length ? (
          <div className="chat-empty">
            <div className="chat-empty-title">还没有消息</div>
            <div className="chat-empty-hint">打个招呼吧</div>
          </div>
        ) : (
          visible.map((m) => (
            <div key={m.messageId} className={`bubble ${m.fromDeviceId === selfId ? 'mine' : ''}`}>
              {m.text}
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
          if (!v || !selectedDeviceId) return
          void onSend(v, selectedDeviceId)
          setText('')
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={selectedDeviceId ? '输入消息…' : '先选择用户'}
          disabled={!selectedDeviceId}
        />
        <button type="submit" disabled={!selectedDeviceId || !text.trim()}>
          发送
        </button>
      </form>
    </div>
  )
}

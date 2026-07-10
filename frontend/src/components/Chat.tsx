import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, Peer } from '../state/store'
import PeerList from './PeerList'
import './chat.css'

type Props = {
  peers: Peer[]
  selectedPeer: string
  onSelectPeer: (id: string) => void
  messages: ChatMessage[]
  selfId: string
  onSend: (text: string) => Promise<void>
}

export default function Chat({ peers, selectedPeer, onSelectPeer, messages, selfId, onSend }: Props) {
  const [text, setText] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)

  const visible = messages.filter(
    (m) =>
      (m.fromDeviceId === selfId && m.toDeviceId === selectedPeer) ||
      (m.fromDeviceId === selectedPeer && m.toDeviceId === selfId),
  )

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [visible.length])

  return (
    <div className="chat">
      <PeerList peers={peers} selected={selectedPeer} onSelect={onSelectPeer} compact />
      <div className="chat-log">
        {!selectedPeer ? (
          <div className="chat-empty">
            <div className="chat-empty-icon" aria-hidden>
              ⌒
            </div>
            <div className="chat-empty-title">选择一位在线用户</div>
            <div className="chat-empty-hint">局域网内发现设备后，即可开始对话</div>
          </div>
        ) : visible.length === 0 ? (
          <div className="chat-empty">
            <div className="chat-empty-icon" aria-hidden>
              ✎
            </div>
            <div className="chat-empty-title">开始对话</div>
            <div className="chat-empty-hint">消息仅在双方在线时即时送达</div>
          </div>
        ) : (
          visible.map((m) => (
            <div key={m.messageId} className={`bubble ${m.fromDeviceId === selfId ? 'me' : 'them'}`}>
              <div className="bubble-text">{m.text}</div>
              {m.fromDeviceId !== selfId && (
                <button
                  className="ghost copy-btn"
                  onClick={() => void window.lanportal.writeClipboard(m.text)}
                >
                  复制
                </button>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault()
          const t = text.trim()
          if (!t || !selectedPeer) return
          void onSend(t).then(() => setText(''))
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={selectedPeer ? '输入消息…' : '先选择在线用户'}
          disabled={!selectedPeer}
        />
        <button type="submit" disabled={!selectedPeer || !text.trim()}>
          发送
        </button>
      </form>
    </div>
  )
}

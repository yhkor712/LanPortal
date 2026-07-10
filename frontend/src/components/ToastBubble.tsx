import './toast.css'

export type ToastKind = 'chat' | 'file' | 'info'

type Props = {
  text: string
  kind?: ToastKind
  filePath?: string
  onCopy: () => void
  onClose: () => void
  onShowItem?: () => void
  onDragFile?: (e: { preventDefault: () => void }) => void
  onClearFile?: () => void
  onOpenPanel?: () => void
}

/** Chat / info toasts only. File receive uses FileReceiveCard. */
export default function ToastBubble({ text, kind = 'chat', onCopy, onClose }: Props) {
  if (kind === 'chat') {
    return (
      <div className="toast toast-chat chat-bubble" role="status">
        <button type="button" className="chat-bubble-close" aria-label="关闭" onClick={onClose}>
          ×
        </button>
        <button type="button" className="chat-bubble-body" onClick={() => void onCopy()} title="点击复制">
          <span className="chat-bubble-text">{text}</span>
          <span className="chat-bubble-hint">点击复制</span>
        </button>
      </div>
    )
  }

  return (
    <div className={`toast toast-${kind}`}>
      <div className="toast-text">{text}</div>
      <div className="toast-actions">
        <button onClick={onClose}>知道了</button>
      </div>
    </div>
  )
}

import { useDragOutRef } from '../utils/dragOut'
import './toast.css'

export type ToastKind = 'chat' | 'file' | 'info'

type Props = {
  text: string
  kind?: ToastKind
  filePath?: string
  leaving?: boolean
  onCopy: () => void
  onClose: () => void
  onDragStart?: () => void
  onDragEnd?: (ok: boolean) => void
  onOpenPanel?: () => void
}

export default function ToastBubble({
  text,
  kind = 'chat',
  filePath,
  leaving,
  onCopy,
  onClose,
  onDragStart,
  onDragEnd,
  onOpenPanel,
}: Props) {
  const dragRef = useDragOutRef(filePath, {
    onDragStart,
    onDragEnd,
  })
  const leavingClass = leaving ? ' leaving' : ''

  if (kind === 'chat') {
    // Tap the bubble to copy (and dismiss); no extra buttons.
    return (
      <div className={`toast toast-chat chat-bubble${leavingClass}`} role="status">
        <button type="button" className="chat-bubble-body" onClick={() => void onCopy()}>
          <span className="chat-bubble-text">{text}</span>
        </button>
      </div>
    )
  }

  if (kind === 'file') {
    // Drag the name out to save · tap the card to open the panel · × to dismiss.
    return (
      <div className={`toast toast-file toast-file-card${leavingClass}`} role="status" onClick={onOpenPanel}>
        <button
          type="button"
          className="toast-close"
          aria-label="关闭"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
        >
          ×
        </button>
        <div ref={dragRef} className="toast-file-name">
          {text}
        </div>
        <div className="toast-file-tip">拖出保存 · 点开查看</div>
      </div>
    )
  }

  // Info: tap anywhere to dismiss.
  return (
    <div className={`toast toast-${kind}${leavingClass}`} role="status" onClick={onClose}>
      <div className="toast-text">{text}</div>
    </div>
  )
}

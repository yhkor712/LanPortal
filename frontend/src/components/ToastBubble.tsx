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

export default function ToastBubble({
  text,
  kind = 'chat',
  filePath,
  onCopy,
  onClose,
  onShowItem,
  onDragFile,
  onClearFile,
  onOpenPanel,
}: Props) {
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
      {kind === 'file' && (
        <div className="toast-hint">按住下方按钮拖到桌面 / 文件夹；也可点开面板继续操作</div>
      )}
      <div className="toast-actions">
        {kind === 'file' && onDragFile && (
          <button
            className="toast-drag"
            onMouseDown={(e) => {
              if (e.button !== 0) return
              onDragFile(e)
            }}
          >
            按住拖出
          </button>
        )}
        {kind === 'file' && onOpenPanel && (
          <button onClick={onOpenPanel}>打开面板</button>
        )}
        {kind === 'file' && filePath && onShowItem && (
          <button className="ghost" onClick={onShowItem}>
            打开位置
          </button>
        )}
        {kind === 'file' && onClearFile && (
          <button className="ghost" onClick={onClearFile}>
            清除
          </button>
        )}
        {kind === 'info' && <button onClick={onClose}>知道了</button>}
        <button className="ghost" onClick={onClose}>
          关闭
        </button>
      </div>
    </div>
  )
}

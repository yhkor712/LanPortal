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
}: Props) {
  return (
    <div className={`toast toast-${kind}`}>
      <div className="toast-text">{text}</div>
      {kind === 'file' && <div className="toast-hint">按住胶囊条或下方按钮，拖到桌面/文件夹</div>}
      <div className="toast-actions">
        {kind === 'chat' && <button onClick={onCopy}>复制</button>}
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
        {kind === 'file' && filePath && onShowItem && (
          <button onClick={onShowItem}>打开位置</button>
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

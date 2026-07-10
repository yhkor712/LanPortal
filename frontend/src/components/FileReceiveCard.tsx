import { useDragOutRef } from '../utils/dragOut'
import './fileReceive.css'

type Props = {
  fileName: string
  filePath: string
  onShowItem: () => void
  onClear: () => void
  onExpand?: () => void
  compact?: boolean
}

/** Dedicated receive surface — press-and-drag to pull file out (Explorer-like). */
export default function FileReceiveCard({
  fileName,
  filePath,
  onShowItem,
  onClear,
  onExpand,
  compact = false,
}: Props) {
  const dragRef = useDragOutRef(filePath)

  return (
    <div className={`file-receive ${compact ? 'compact' : ''}`}>
      <div className="file-receive-head">
        <span className="file-receive-kicker">已接收</span>
        {onExpand && (
          <button type="button" className="ghost file-receive-link" onClick={onExpand}>
            打开面板
          </button>
        )}
      </div>
      <div className="file-receive-name" title={fileName}>
        {fileName}
      </div>
      <div
        ref={dragRef}
        className="file-receive-drag"
        role="button"
        tabIndex={0}
        title="按住拖到桌面或文件夹"
      >
        <span className="file-receive-drag-icon" aria-hidden>
          ⋮⋮
        </span>
        <span>按住拖出到桌面</span>
      </div>
      <div className="file-receive-actions">
        <button type="button" className="ghost" onClick={onShowItem}>
          打开位置
        </button>
        <button type="button" className="ghost" onClick={onClear}>
          清除
        </button>
      </div>
    </div>
  )
}

import { useDragOutRef } from '../utils/dragOut'
import type { ReceivedFile } from '../state/store'
import './fileReceive.css'

type Props = {
  files: ReceivedFile[]
  onShowItem: (path: string) => void
  onClear: () => void
  onClearOne?: (transferId: string) => void
  onExpand?: () => void
  compact?: boolean
}

/** Dedicated receive surface — press-and-drag to pull file(s) out. */
export default function FileReceiveCard({
  files,
  onShowItem,
  onClear,
  onClearOne,
  onExpand,
  compact = false,
}: Props) {
  const paths = files.map((f) => f.localPath)
  const dragRef = useDragOutRef(paths)

  if (!files.length) return null

  const title =
    files.length === 1 ? files[0].fileName : `已接收 ${files.length} 个文件`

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
      <div className="file-receive-name" title={title}>
        {title}
      </div>
      {files.length > 1 && (
        <ul className="file-receive-list">
          {files.slice(0, 6).map((f) => (
            <li key={f.transferId}>
              <span className="file-receive-list-name">{f.fileName}</span>
              {onClearOne && (
                <button type="button" className="ghost" onClick={() => onClearOne(f.transferId)}>
                  ×
                </button>
              )}
            </li>
          ))}
          {files.length > 6 && <li className="file-receive-more">…还有 {files.length - 6} 个</li>}
        </ul>
      )}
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
        <span>{files.length > 1 ? `按住拖出全部 ${files.length} 个` : '按住拖出到桌面'}</span>
      </div>
      <div className="file-receive-actions">
        {files.length === 1 && (
          <button type="button" className="ghost" onClick={() => onShowItem(files[0].localPath)}>
            打开位置
          </button>
        )}
        {files.length > 1 && (
          <button
            type="button"
            className="ghost"
            onClick={() => onShowItem(files[0].localPath)}
          >
            打开文件夹
          </button>
        )}
        <button type="button" className="ghost" onClick={onClear}>
          全部清除
        </button>
      </div>
    </div>
  )
}

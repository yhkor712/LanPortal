import { useDragOutRef } from '../utils/dragOut'
import type { ReceivedFile } from '../state/store'
import './fileReceive.css'

type Props = {
  files: ReceivedFile[]
  onShowItem: (path: string) => void
  onClear: () => void
  onClearOne?: (transferId: string) => void
  onExpand?: () => void
  onDragStart?: () => void
  onDragEnd?: (ok: boolean) => void
  compact?: boolean
  dismissLabel?: string
}

function FileRow({
  file,
  onClearOne,
  onDragStart,
  onDragEnd,
}: {
  file: ReceivedFile
  onClearOne?: (transferId: string) => void
  onDragStart?: () => void
  onDragEnd?: (ok: boolean) => void
}) {
  const dragRef = useDragOutRef(file.localPath, {
    onDragStart,
    onDragEnd: (ok) => {
      onDragEnd?.(ok)
      if (ok) onClearOne?.(file.transferId)
    },
  })
  return (
    <li>
      <div ref={dragRef} className="file-receive-list-name">
        {file.fileName}
      </div>
      {onClearOne && (
        <button type="button" className="ghost" onClick={() => onClearOne(file.transferId)}>
          ×
        </button>
      )}
    </li>
  )
}

export default function FileReceiveCard({
  files,
  onShowItem,
  onClear,
  onClearOne,
  onExpand,
  onDragStart,
  onDragEnd,
  compact = false,
  dismissLabel = '收起',
}: Props) {
  const paths = files.map((f) => f.localPath)
  const dragRef = useDragOutRef(paths, { onDragStart, onDragEnd })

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
      <div ref={dragRef} className="file-receive-name">
        {title}
      </div>
      {files.length > 1 && (
        <ul className="file-receive-list">
          {files.slice(0, 6).map((f) => (
            <FileRow
              key={f.transferId}
              file={f}
              onClearOne={onClearOne}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
            />
          ))}
          {files.length > 6 && <li className="file-receive-more">…还有 {files.length - 6} 个</li>}
        </ul>
      )}
      <div className="file-receive-actions">
        <button type="button" className="ghost" onClick={() => onShowItem(files[0].localPath)}>
          打开文件夹
        </button>
        <button type="button" className="ghost" onClick={onClear}>
          {dismissLabel}
        </button>
      </div>
    </div>
  )
}

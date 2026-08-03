import { useDragOutRef } from '../utils/dragOut'
import type { HistoryItem } from '../state/store'
import './history.css'

type Props = {
  items: HistoryItem[]
  onShowItem: (path: string) => void
  emptyHint?: string
}

function formatTime(ts: number) {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function ReceiveRow({ item, onShowItem }: { item: HistoryItem; onShowItem: (path: string) => void }) {
  const dragRef = useDragOutRef(item.localPath)
  return (
    <li className="receive-history-item">
      <div className="receive-history-meta">
        <span className="receive-history-peer">{item.peerName || '未知'}</span>
        <span className="receive-history-time">{formatTime(item.ts)}</span>
      </div>
      <div ref={dragRef} className="receive-history-drag">
        <span className="receive-history-name">
          {item.fileName}
          {item.count && item.count > 1 ? `（${item.count}）` : ''}
        </span>
      </div>
      {item.localPath && (
        <button type="button" className="ghost receive-history-open" onClick={() => onShowItem(item.localPath!)}>
          打开文件夹
        </button>
      )}
    </li>
  )
}

/** Incoming transfer history for the Receive tab. */
export default function ReceiveHistory({ items, onShowItem, emptyHint }: Props) {
  if (!items.length) {
    return (
      <div className="receive-history-empty">{emptyHint || '暂无接收记录'}</div>
    )
  }

  return (
    <ul className="receive-history-list">
      {items.map((item) => (
        <ReceiveRow key={item.id} item={item} onShowItem={onShowItem} />
      ))}
    </ul>
  )
}

import type { HistoryItem } from '../state/store'
import './history.css'

type Props = {
  items: HistoryItem[]
  onClear: () => void
  onShowItem?: (path: string) => void
}

function formatTime(ts: number) {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export default function History({ items, onClear, onShowItem }: Props) {
  return (
    <div className="history">
      <div className="history-toolbar">
        <div className="pane-kicker">历史记录</div>
        <button type="button" className="ghost" disabled={!items.length} onClick={onClear}>
          清空
        </button>
      </div>
      {!items.length ? (
        <div className="history-empty">暂无记录。聊天与收发文件会出现在这里。</div>
      ) : (
        <ul className="history-list">
          {items.map((item) => (
            <li key={item.id} className={`history-item kind-${item.kind}`}>
              <div className="history-meta">
                <span className="history-tag">
                  {item.kind === 'chat' ? '聊天' : '文件'}
                  {item.direction === 'in' ? ' · 收' : item.direction === 'out' ? ' · 发' : ''}
                </span>
                <span className="history-time">{formatTime(item.ts)}</span>
              </div>
              <div className="history-body">
                {item.kind === 'chat' ? (
                  <>
                    <span className="history-peer">{item.peerName || '未知'}</span>
                    <span className="history-text">{item.text}</span>
                  </>
                ) : (
                  <>
                    <span className="history-peer">{item.peerName || '未知'}</span>
                    <span className="history-text">
                      {item.fileName}
                      {item.count && item.count > 1 ? `（${item.count}）` : ''}
                    </span>
                    {item.localPath && onShowItem && (
                      <button
                        type="button"
                        className="ghost history-open"
                        onClick={() => onShowItem(item.localPath!)}
                      >
                        打开
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

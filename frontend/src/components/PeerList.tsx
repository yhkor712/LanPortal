import type { Peer } from '../state/store'
import './peerList.css'

type Props = {
  peers: Peer[]
  selected: string
  onSelect: (id: string) => void
  compact?: boolean
}

export default function PeerList({ peers, selected, onSelect, compact }: Props) {
  if (!peers.length) {
    return <div className="peer-empty">暂无其他在线设备</div>
  }
  return (
    <div className={`peer-list ${compact ? 'compact' : ''}`}>
      {peers.map((p) => (
        <button
          key={p.deviceId}
          className={`peer ${selected === p.deviceId ? 'selected' : 'ghost'}`}
          onClick={() => onSelect(p.deviceId)}
        >
          <span className="avatar">{(p.displayName || '?').slice(0, 1).toUpperCase()}</span>
          <span className="meta">
            <span className="name">{p.displayName}</span>
            {!compact && <span className="plat">{p.platform}</span>}
          </span>
        </button>
      ))}
    </div>
  )
}

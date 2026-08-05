import type { GroupInfo, Peer, UserPresence } from '../state/store'
import './peerList.css'

export type Target =
  | { kind: 'device'; deviceId: string; label: string }
  | { kind: 'user'; userId: string; label: string }
  | { kind: 'group'; groupId: string; label: string }

type Props = {
  peers: Peer[]
  users: UserPresence[]
  groups: GroupInfo[]
  selfId: string
  selfUserId: string
  selected: Target | null
  onSelect: (target: Target) => void
  compact?: boolean
  /** Hide group targets (e.g. chat is device-only). */
  hideGroups?: boolean
}

export default function PeerList({
  peers,
  users,
  groups,
  selfId,
  selfUserId,
  selected,
  onSelect,
  compact,
  hideGroups,
}: Props) {
  const myDevices = users
    .find((u) => u.userId === selfUserId)
    ?.devices.filter((d) => d.deviceId !== selfId) || []

  const others = users.filter((u) => u.userId !== selfUserId)

  const isSelected = (t: Target) => {
    if (!selected) return false
    if (selected.kind !== t.kind) return false
    if (t.kind === 'device') return selected.kind === 'device' && selected.deviceId === t.deviceId
    if (t.kind === 'user') return selected.kind === 'user' && selected.userId === t.userId
    return selected.kind === 'group' && selected.groupId === t.groupId
  }

  const empty = !myDevices.length && !others.length && !groups.length && !peers.filter((p) => p.deviceId !== selfId).length

  if (empty) {
    return <div className="peer-empty">暂无其他在线设备</div>
  }

  return (
    <div className={`peer-list ${compact ? 'compact' : ''}`}>
      {myDevices.length > 0 && (
        <div className="peer-section">
          {!compact && <div className="peer-section-title">我的其他设备</div>}
          {myDevices.map((d) => {
            const t: Target = {
              kind: 'device',
              deviceId: d.deviceId,
              label: d.deviceName || d.deviceId.slice(0, 8),
            }
            return (
              <button
                key={d.deviceId}
                className={`peer ${isSelected(t) ? 'selected' : ''}`}
                onClick={() => onSelect(t)}
              >
                <span className="avatar">我</span>
                <span className="meta">
                  <span className="name">{t.label}</span>
                  {!compact && <span className="plat">{d.platform}</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {others.length > 0 && (
        <div className="peer-section">
          {!compact && <div className="peer-section-title">同事</div>}
          {others.map((u) => {
            const t: Target = { kind: 'user', userId: u.userId, label: u.displayName }
            const deviceHint =
              u.devices.length === 1
                ? u.devices[0].deviceName || u.devices[0].platform
                : `${u.devices.length} 台在线`
            return (
              <button
                key={u.userId}
                className={`peer ${isSelected(t) ? 'selected' : ''}`}
                onClick={() => onSelect(t)}
              >
                <span className="avatar">{(u.displayName || '?').slice(0, 1).toUpperCase()}</span>
                <span className="meta">
                  <span className="name">{u.displayName}</span>
                  {!compact && <span className="plat">{deviceHint}</span>}
                </span>
              </button>
            )
          })}
          {/* Allow targeting a specific device under a user */}
          {!compact &&
            others.flatMap((u) =>
              u.devices.length > 1
                ? u.devices.map((d) => {
                    const t: Target = {
                      kind: 'device',
                      deviceId: d.deviceId,
                      label: `${u.displayName} · ${d.deviceName || d.platform}`,
                    }
                    return (
                      <button
                        key={d.deviceId}
                        className={`peer peer-sub ${isSelected(t) ? 'selected' : ''}`}
                        onClick={() => onSelect(t)}
                      >
                        <span className="avatar sm">{d.platform.slice(0, 1).toUpperCase()}</span>
                        <span className="meta">
                          <span className="name">{d.deviceName || d.deviceId.slice(0, 8)}</span>
                          <span className="plat">{u.displayName}</span>
                        </span>
                      </button>
                    )
                  })
                : [],
            )}
        </div>
      )}

      {!!groups.length && !hideGroups && (
        <div className="peer-section">
          {!compact && <div className="peer-section-title">群组</div>}
          {groups.map((g) => {
            const t: Target = { kind: 'group', groupId: g.groupId, label: g.name }
            return (
              <button
                key={g.groupId}
                className={`peer ${isSelected(t) ? 'selected' : ''}`}
                onClick={() => onSelect(t)}
              >
                <span className="avatar">群</span>
                <span className="meta">
                  <span className="name">{g.name}</span>
                  {!compact && <span className="plat">{g.memberUserIds.length} 人</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Fallback flat peer list if users not yet populated */}
      {!users.length &&
        peers
          .filter((p) => p.deviceId !== selfId)
          .map((p) => {
            const t: Target = { kind: 'device', deviceId: p.deviceId, label: p.displayName }
            return (
              <button
                key={p.deviceId}
                className={`peer ${isSelected(t) ? 'selected' : ''}`}
                onClick={() => onSelect(t)}
              >
                <span className="avatar">{(p.displayName || '?').slice(0, 1).toUpperCase()}</span>
                <span className="meta">
                  <span className="name">{p.displayName}</span>
                  {!compact && <span className="plat">{p.platform}</span>}
                </span>
              </button>
            )
          })}
    </div>
  )
}

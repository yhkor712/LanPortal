import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Ball, { type BallToast } from './components/Ball'
import Chat from './components/Chat'
import FileReceiveCard from './components/FileReceiveCard'
import History from './components/History'
import PeerList, { type Target } from './components/PeerList'
import ReceiveHistory from './components/ReceiveHistory'
import Settings from './components/Settings'
import ToastBubble from './components/ToastBubble'
import type { AppConfig, AppState, ChatMessage, ChatThread, HistoryItem, ReceivedFile } from './state/store'
import { initialState } from './state/store'
import './app.css'
import './components/fileReceive.css'

type Tab = 'chat' | 'send' | 'receive' | 'history' | 'settings'

const PILL_CSS: Record<'s' | 'm' | 'l', { w: number; h: number }> = {
  s: { w: 22, h: 72 },
  m: { w: 26, h: 92 },
  l: { w: 30, h: 110 },
}

function applyUiTheme(cfg: Partial<AppConfig>) {
  const root = document.documentElement
  const opacity = typeof cfg.uiOpacity === 'number' ? cfg.uiOpacity : 0.92
  root.style.setProperty('--ui-opacity', String(Math.min(1, Math.max(0.55, opacity))))
  const pill = PILL_CSS[cfg.uiPillSize || 'm'] || PILL_CSS.m
  root.style.setProperty('--pill-w', `${pill.w}px`)
  root.style.setProperty('--pill-h', `${pill.h}px`)
  const accent = cfg.uiAccent || 'teal'
  if (accent === 'blue') {
    root.style.setProperty('--brand', '#64d2ff')
    root.style.setProperty('--brand-deep', '#0a84ff')
    root.style.setProperty('--accent', '#0a84ff')
  } else if (accent === 'mono') {
    root.style.setProperty('--brand', '#d1d1d6')
    root.style.setProperty('--brand-deep', '#636366')
    root.style.setProperty('--accent', '#8e8e93')
  } else {
    root.style.setProperty('--brand', '#64d2ff')
    root.style.setProperty('--brand-deep', '#1a9e93')
    root.style.setProperty('--accent', '#0a84ff')
  }
}

type DockSide = 'left' | 'right'

/** Keep the notification stack short so it never overruns the capsule overlay. */
const MAX_TOASTS = 4
/** Each toast lingers this long before it starts leaving. */
const TOAST_TTL = 5000
/** Must match the .leaving exit animation duration in toast.css. */
const TOAST_EXIT_MS = 220

export default function App() {
  const [state, setState] = useState<AppState>(initialState)
  const [tab, setTab] = useState<Tab>('chat')
  const [expanded, setExpanded] = useState(false)
  const [dockSide, setDockSide] = useState<DockSide>('right')
  const [droppedPaths, setDroppedPaths] = useState<string[]>([])
  const [droppedPreview, setDroppedPreview] = useState<string[]>([])
  const [toasts, setToasts] = useState<BallToast[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [dragLocked, setDragLocked] = useState(false)
  const toastSeq = useRef(0)
  const timersRef = useRef<Map<string, number>>(new Map())
  const activePeerRef = useRef('')

  // Newest toast is appended last → rendered at the bottom of the stack.
  const pushToast = useCallback((next: Omit<BallToast, 'id'> & { id?: string }) => {
    const id = next.id || `t${Date.now()}-${toastSeq.current++}`
    setToasts((list) => {
      const withoutDup = list.filter((t) => t.id !== id)
      return [
        ...withoutDup,
        {
          id,
          text: next.text,
          kind: next.kind,
          filePath: next.filePath,
          peerUserId: next.peerUserId,
        },
      ].slice(-MAX_TOASTS)
    })
  }, [])

  const selectChatThread = useCallback(async (peerUserId: string) => {
    if (!peerUserId) return
    activePeerRef.current = peerUserId
    const [messages, threads] = await Promise.all([
      window.lanportal.getChatMessages(peerUserId),
      window.lanportal.markChatRead(peerUserId),
    ])
    setState((s) => ({
      ...s,
      activePeerUserId: peerUserId,
      messages: messages as ChatMessage[],
      chatThreads: threads as ChatThread[],
    }))
  }, [])

  // Play the exit animation, then drop the toast (and its received-file, if any).
  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(id)
    }
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)))
    window.setTimeout(() => {
      setToasts((list) => list.filter((t) => t.id !== id))
      // File toasts share their id with the received-file transferId.
      setState((s) => ({ ...s, receivedFiles: s.receivedFiles.filter((f) => f.transferId !== id) }))
    }, TOAST_EXIT_MS)
  }, [])

  useEffect(() => {
    void window.lanportal.getConfig().then((cfg) => {
      const config = cfg as AppState['config']
      applyUiTheme(config)
      setState((s) => ({ ...s, config }))
      const side = (cfg as { ballDocked?: string }).ballDocked
      if (side === 'left' || side === 'right') setDockSide(side)
    })
    void window.lanportal.getDevice().then((d) => {
      setState((s) => ({
        ...s,
        deviceId: d.deviceId,
        displayName: d.displayName,
        userId: (d as { userId?: string }).userId || '',
      }))
    })
    void window.lanportal.getHistory().then((items) => {
      setState((s) => ({ ...s, history: items as HistoryItem[] }))
    })
    void window.lanportal.listChatThreads().then((threads) => {
      setState((s) => ({ ...s, chatThreads: threads as ChatThread[] }))
    })

    return window.lanportal.onEvent((raw) => {
      const evt = raw as Record<string, unknown>
      if (evt.type === 'ball_settled' || evt.type === 'ball_dock_preview') {
        const side = evt.docked === 'left' || evt.docked === 'right' ? evt.docked : null
        if (side) setDockSide(side)
      }
      if (evt.type === 'window_focus') {
        document.documentElement.classList.toggle('is-blurred', evt.focused === false)
        return
      }
      if (evt.type === 'ui') {
        // Heal sticky blur class when expanding/collapsing.
        document.documentElement.classList.toggle('is-blurred', !document.hasFocus())
      }
      switch (evt.type) {
        case 'connection':
          setState((s) => ({
            ...s,
            connection: {
              status: evt.status as AppState['connection']['status'],
              message: evt.message as string | undefined,
              host: evt.host as string | undefined,
            },
          }))
          break
        case 'presence':
          setState((s) => ({
            ...s,
            peers: (evt.peers as AppState['peers']) || [],
            users: (evt.users as AppState['users']) || [],
            groups: (evt.groups as AppState['groups']) || [],
          }))
          break
        case 'register_ok':
          setState((s) => ({
            ...s,
            userId: String(evt.userId || s.userId),
            displayName: String(evt.displayName || s.displayName),
          }))
          break
        case 'chat_threads': {
          setState((s) => ({ ...s, chatThreads: (evt.threads as ChatThread[]) || [] }))
          break
        }
        case 'chat_message': {
          const message = evt.message as ChatMessage
          const threads = (evt.threads as ChatThread[]) || []
          const viewing =
            !!message && message.peerUserId === activePeerRef.current
          setState((s) => {
            if (!viewing) {
              return { ...s, chatThreads: threads.length ? threads : s.chatThreads }
            }
            const exists = s.messages.some((m) => m.messageId === message.messageId)
            const messages = exists
              ? s.messages.map((m) => (m.messageId === message.messageId ? message : m))
              : [...s.messages, message]
            return { ...s, messages, chatThreads: threads.length ? threads : s.chatThreads }
          })
          if (viewing && message.direction === 'in') {
            void window.lanportal.markChatRead(message.peerUserId).then((nextThreads) => {
              setState((cur) => ({ ...cur, chatThreads: nextThreads as ChatThread[] }))
            })
          }
          break
        }
        case 'chat': {
          const text = String(evt.text || '')
          const fromDeviceId = String(evt.fromDeviceId || '')
          const messageId = String(evt.messageId || '')
          const peerUserId = String(evt.peerUserId || '')
          setState((s) => {
            if (fromDeviceId !== s.deviceId && text.length <= 120) {
              pushToast({ id: messageId, text, kind: 'chat', peerUserId })
            }
            return s
          })
          break
        }
        case 'chat_fail': {
          // status updates arrive via chat_message; toast briefly for offline send
          if (String(evt.reason) === 'offline') {
            pushToast({ text: '对方离线，消息未送达', kind: 'chat' })
          }
          break
        }
        case 'history':
          setState((s) => ({ ...s, history: (evt.items as HistoryItem[]) || [] }))
          break
        case 'ui':
          setExpanded(!!evt.expanded)
          break
        case 'files_dropped':
        case 'ball_files_dropped': {
          const roots = (evt.paths as string[]) || []
          setDroppedPaths(roots)
          void window.lanportal.expandPaths(roots).then(setDroppedPreview)
          setExpanded(true)
          setTab('send')
          break
        }
        case 'received_file': {
          const next: ReceivedFile = {
            transferId: String(evt.transferId),
            fileName: String(evt.fileName),
            localPath: String(evt.localPath),
          }
          setState((s) => ({
            ...s,
            receivedFiles: [...s.receivedFiles.filter((f) => f.transferId !== next.transferId), next],
            lastError: undefined,
          }))
          pushToast({
            id: next.transferId,
            text: next.fileName,
            kind: 'file',
            filePath: next.localPath,
          })
          break
        }
        case 'send_ok':
          pushToast({ text: `已发送 ${String(evt.count)} 个文件`, kind: 'info' })
          setState((s) => ({ ...s, lastError: undefined }))
          break
        case 'send_fail':
          setState((s) => ({ ...s, lastError: String(evt.reason) }))
          pushToast({ text: `发送失败：${String(evt.reason)}`, kind: 'info' })
          break
        case 'transfer_fail':
          setState((s) => ({
            ...s,
            lastError: evt.recoverable
              ? `传输中断，正在尝试续传: ${String(evt.reason)}`
              : `传输失败: ${String(evt.reason)}`,
          }))
          pushToast({
            text: evt.recoverable
              ? `传输中断，正在续传…`
              : `传输失败：${String(evt.reason)}`,
            kind: 'info',
          })
          break
        case 'transfer_progress':
          setState((s) => {
            const transfers = [...s.transfers.filter((t) => t.transferId !== String(evt.transferId))]
            if (evt.phase !== 'done') {
              transfers.push({
                transferId: String(evt.transferId),
                phase: String(evt.phase || ''),
                fileName: evt.fileName ? String(evt.fileName) : undefined,
                bytesSent: Number(evt.bytesSent) || 0,
                bytesTotal: Number(evt.bytesTotal) || 0,
                reason: evt.reason ? String(evt.reason) : undefined,
                recoverable: !!evt.recoverable,
              })
            }
            const next = { ...s, transfers: transfers.slice(-20) }
            if (evt.phase === 'fail') {
              next.lastError = `传输失败: ${String(evt.reason || '')}`
            }
            if (evt.phase === 'resuming') {
              next.lastError = undefined
            }
            return next
          })
          break
        case 'group_ok':
          pushToast({
            text:
              evt.action === 'create'
                ? `已创建群组 ${String(evt.name || '')}（ID: ${String(evt.groupId)}）`
                : evt.action === 'join'
                  ? `已加入群组`
                  : `群组操作完成`,
            kind: 'info',
          })
          break
        case 'group_fail':
          pushToast({ text: `群组失败：${String(evt.reason)}`, kind: 'info' })
          break
        case 'update_available':
          pushToast({
            text: `发现新版本 ${String(evt.latestVersion)}，可在设置中一键静默更新`,
            kind: 'info',
          })
          break
      }
    })
  }, [pushToast])

  const overlayNeeded = !expanded && (toasts.length > 0 || pickerOpen)

  // Grow overlay only after Ball paints with has-overlay; shrink only after
  // has-overlay is gone — but pill is fixed-size either way, so flashes are gone.
  useEffect(() => {
    if (expanded) return
    if (dragLocked) return
    void window.lanportal.setBallOverlay(overlayNeeded)
  }, [overlayNeeded, expanded, dragLocked])

  const others = useMemo(
    () => state.peers.filter((p) => p.deviceId !== state.deviceId),
    [state.peers, state.deviceId],
  )

  const [selectedTarget, setSelectedTarget] = useState<Target | null>(null)

  useEffect(() => {
    if (selectedTarget) return
    const mine = state.users
      .find((u) => u.userId === state.userId)
      ?.devices.find((d) => d.deviceId !== state.deviceId)
    if (mine) {
      setSelectedTarget({ kind: 'device', deviceId: mine.deviceId, label: mine.deviceName })
      return
    }
    const other = state.users.find((u) => u.userId !== state.userId)
    if (other) {
      setSelectedTarget({ kind: 'user', userId: other.userId, label: other.displayName })
      return
    }
    if (others[0]) {
      setSelectedTarget({ kind: 'device', deviceId: others[0].deviceId, label: others[0].displayName })
    }
  }, [others, selectedTarget, state.users, state.userId, state.deviceId])

  // Keep chat thread aligned with the selected peer (or restore last thread).
  useEffect(() => {
    if (state.activePeerUserId) return
    if (selectedTarget?.kind === 'user') {
      void selectChatThread(selectedTarget.userId)
      return
    }
    if (selectedTarget?.kind === 'device') {
      const peer = state.peers.find((p) => p.deviceId === selectedTarget.deviceId)
      void selectChatThread(peer?.userId || selectedTarget.deviceId)
      return
    }
    if (state.chatThreads[0]) {
      void selectChatThread(state.chatThreads[0].peerUserId)
    }
  }, [
    selectedTarget,
    state.activePeerUserId,
    state.chatThreads,
    state.peers,
    selectChatThread,
  ])

  const onBallClick = async () => {
    await window.lanportal.toggleExpand()
  }

  const sendFilesToTarget = async (paths: string[], target: Target) => {
    if (target.kind === 'device') {
      await window.lanportal.sendFiles(target.deviceId, paths)
    } else if (target.kind === 'user') {
      await window.lanportal.sendFilesToUser(target.userId, paths)
    } else {
      await window.lanportal.sendFilesToGroup(target.groupId, paths)
    }
  }

  const sendFiles = async (paths: string[], toDeviceId: string) => {
    await window.lanportal.sendFiles(toDeviceId, paths)
  }

  const onDropFiles = async (files: File[]) => {
    const local = window.lanportal.pathsFromDrop(files)
    if (!local.length) return
    // Keep roots for folder-relative send; expand only for chip preview.
    const expanded = await window.lanportal.expandPaths(local)
    if (!expanded.length) return
    setDroppedPaths(local)
    setDroppedPreview(expanded)
    void window.lanportal.expand()
    setExpanded(true)
    setTab('send')
  }

  const sendDropped = async (target: Target) => {
    if (!droppedPaths.length) return
    await sendFilesToTarget(droppedPaths, target)
    setDroppedPaths([])
    setDroppedPreview([])
    setState((s) => ({ ...s, lastError: undefined }))
  }

  const clearReceived = useCallback(() => setState((s) => ({ ...s, receivedFiles: [] })), [])
  const clearReceivedOne = useCallback((transferId: string) => {
    setState((s) => ({
      ...s,
      receivedFiles: s.receivedFiles.filter((f) => f.transferId !== transferId),
    }))
  }, [])

  // Each toast auto-dismisses after TOAST_TTL. A native file drag pauses every
  // timer so a card never disappears mid-drag; timers resume once the drag ends.
  useEffect(() => {
    const timers = timersRef.current
    if (dragLocked) {
      timers.forEach((h) => clearTimeout(h))
      timers.clear()
      return
    }
    for (const t of toasts) {
      if (t.leaving || timers.has(t.id)) continue
      const handle = window.setTimeout(() => {
        timers.delete(t.id)
        dismissToast(t.id)
      }, TOAST_TTL)
      timers.set(t.id, handle)
    }
    for (const id of Array.from(timers.keys())) {
      if (!toasts.some((t) => t.id === id)) {
        clearTimeout(timers.get(id)!)
        timers.delete(id)
      }
    }
  }, [toasts, dragLocked, dismissToast])

  // Clear any pending timers on unmount.
  useEffect(() => {
    const timers = timersRef.current
    return () => {
      timers.forEach((h) => clearTimeout(h))
      timers.clear()
    }
  }, [])

  const incomingHistory = useMemo(
    () => state.history.filter((h) => h.kind === 'transfer' && h.direction === 'in'),
    [state.history],
  )

  if (!expanded) {
    return (
      <Ball
        status={state.connection.status}
        toasts={toasts}
        peers={state.peers}
        selfId={state.deviceId}
        docked={dockSide}
        onClick={onBallClick}
        onSendFiles={sendFiles}
        onCloseToast={dismissToast}
        onNotify={(msg) => pushToast({ text: msg, kind: 'info' })}
        onPickerChange={setPickerOpen}
        onDragLock={setDragLocked}
      />
    )
  }

  const statusText =
    state.connection.status === 'connected'
      ? `已连接 ${state.connection.host || ''}`.trim()
      : state.connection.status === 'connecting'
        ? '连接中…'
        : state.connection.message || '未连接'

  return (
    <div className="panel">
      <header className="panel-header">
        <div className="brand-block">
          <div className="status-line">
            <span className={`status-dot ${state.connection.status}`} aria-hidden />
            <span>{statusText}</span>
          </div>
        </div>
        <button
          className="collapse-btn"
          aria-label="收起"
          onClick={() => void window.lanportal.collapse()}
        >
          −
        </button>
      </header>

      <nav className="tabs tabs-5" role="tablist">
        {(
          [
            ['chat', '聊天'],
            ['send', '发送'],
            ['receive', `接收${state.receivedFiles.length ? ' ●' : ''}`],
            ['history', '历史'],
            ['settings', '设置'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'active' : undefined}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {state.lastError && <div className="error-banner">{state.lastError}</div>}

      {toasts
        .filter((t) => t.kind === 'info')
        .map((t) => (
          <div
            key={t.id}
            className={`info-banner${t.leaving ? ' leaving' : ''}`}
            onClick={() => dismissToast(t.id)}
          >
            {t.text}
          </div>
        ))}

      {toasts
        .filter((t) => t.kind === 'chat')
        .map((t) => (
          <ToastBubble
            key={t.id}
            text={t.text}
            kind="chat"
            leaving={t.leaving}
            onCopy={async () => {
              if (t.peerUserId) {
                setExpanded(true)
                setTab('chat')
                void window.lanportal.expand()
                await selectChatThread(t.peerUserId)
              } else {
                await window.lanportal.writeClipboard(t.text)
              }
              dismissToast(t.id)
            }}
            onClose={() => dismissToast(t.id)}
          />
        ))}

      <div className="panel-body" key={tab}>
        {tab === 'chat' && (
          <Chat
            peers={state.peers}
            users={state.users}
            groups={state.groups}
            threads={state.chatThreads}
            activePeerUserId={state.activePeerUserId}
            onSelectThread={(peerUserId) => void selectChatThread(peerUserId)}
            selected={selectedTarget}
            onSelectPeer={setSelectedTarget}
            messages={state.messages}
            selfId={state.deviceId}
            selfUserId={state.userId}
            onSend={async (text, peerUserId) => {
              await window.lanportal.sendChatToUser(peerUserId, text)
            }}
            onRetry={async (peerUserId, messageId) => {
              await window.lanportal.retryChat(peerUserId, messageId)
            }}
          />
        )}
        {tab === 'send' && (
          <div className="send-pane">
            <div className="pane-kicker">发送文件 / 文件夹</div>
            <PeerList
              peers={state.peers}
              users={state.users}
              groups={state.groups}
              selfId={state.deviceId}
              selfUserId={state.userId}
              selected={selectedTarget}
              onSelect={setSelectedTarget}
            />
            {state.transfers.length > 0 && (
              <div className="transfer-progress-list">
                {state.transfers.map((t) => {
                  const pct =
                    t.bytesTotal && t.bytesTotal > 0
                      ? Math.min(100, Math.round(((t.bytesSent || 0) / t.bytesTotal) * 100))
                      : 0
                  return (
                    <div key={t.transferId} className="transfer-progress-row">
                      <span>
                        {t.phase === 'resuming' ? '续传' : t.phase} {t.fileName || ''} {pct ? `${pct}%` : ''}
                      </span>
                      {t.reason ? <span className="transfer-progress-reason">{t.reason}</span> : null}
                    </div>
                  )
                })}
              </div>
            )}
            <div
              className="drop-zone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void onDropFiles(Array.from(e.dataTransfer.files))
              }}
            >
              {droppedPreview.length || droppedPaths.length ? (
                <div className="file-chips">
                  {(droppedPreview.length ? droppedPreview : droppedPaths).slice(0, 12).map((p) => (
                    <span key={p} className="file-chip">
                      {p.split(/[/\\]/).pop()}
                    </span>
                  ))}
                  {(droppedPreview.length || droppedPaths.length) > 12 && (
                    <span className="file-chip">
                      +{(droppedPreview.length || droppedPaths.length) - 12}
                    </span>
                  )}
                </div>
              ) : (
                <>
                  <div className="drop-icon" aria-hidden>
                    ↑
                  </div>
                  <div className="drop-title">拖入文件或文件夹</div>
                </>
              )}
            </div>
            <button
              className="send-action"
              disabled={!selectedTarget || !droppedPaths.length}
              onClick={() => selectedTarget && void sendDropped(selectedTarget)}
            >
              发送给 {selectedTarget?.label || '选中目标'}
              {droppedPreview.length
                ? `（${droppedPreview.length}）`
                : droppedPaths.length
                  ? `（${droppedPaths.length}）`
                  : ''}
            </button>
          </div>
        )}
        {tab === 'receive' && (
          <div className="receive-pane">
            <div className="pane-kicker">接收文件</div>
            {state.receivedFiles.length > 0 && (
              <FileReceiveCard
                files={state.receivedFiles}
                compact
                dismissLabel="收起通知"
                onShowItem={(p) => void window.lanportal.showItem(p)}
                onClear={clearReceived}
                onClearOne={clearReceivedOne}
                onDragStart={() => setDragLocked(true)}
                onDragEnd={(ok) => {
                  setDragLocked(false)
                  if (ok) clearReceived()
                }}
              />
            )}
            <div className="receive-section-title">接收记录</div>
            <ReceiveHistory
              items={incomingHistory}
              onShowItem={(p) => void window.lanportal.showItem(p)}
              emptyHint={state.receivedFiles.length ? '记录会保留在这里' : '暂无接收记录'}
            />
          </div>
        )}
        {tab === 'history' && (
          <History
            items={state.history}
            onClear={() => {
              void window.lanportal.clearHistory().then((items) => {
                setState((s) => ({ ...s, history: items as HistoryItem[] }))
              })
            }}
            onShowItem={(p) => void window.lanportal.showItem(p)}
          />
        )}
        {tab === 'settings' && (
          <Settings
            config={state.config}
            onSave={async (patch) => {
              const next = await window.lanportal.saveConfig(patch)
              const config = next as AppState['config']
              applyUiTheme(config)
              setState((s) => ({ ...s, config }))
            }}
            onReconnect={() => void window.lanportal.reconnect()}
          />
        )}
      </div>
    </div>
  )
}

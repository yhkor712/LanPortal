import { useCallback, useEffect, useMemo, useState } from 'react'
import Ball, { type BallToast } from './components/Ball'
import Chat from './components/Chat'
import FileReceiveCard from './components/FileReceiveCard'
import History from './components/History'
import PeerList from './components/PeerList'
import Settings from './components/Settings'
import ToastBubble from './components/ToastBubble'
import type { AppConfig, AppState, ChatMessage, HistoryItem, Peer, ReceivedFile } from './state/store'
import { initialState } from './state/store'
import './app.css'

type Tab = 'chat' | 'send' | 'receive' | 'history' | 'settings'

function applyUiTheme(cfg: Partial<AppConfig>) {
  const root = document.documentElement
  const opacity = typeof cfg.uiOpacity === 'number' ? cfg.uiOpacity : 0.92
  root.style.setProperty('--ui-opacity', String(Math.min(1, Math.max(0.55, opacity))))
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

export default function App() {
  const [state, setState] = useState<AppState>(initialState)
  const [tab, setTab] = useState<Tab>('chat')
  const [expanded, setExpanded] = useState(false)
  const [droppedPaths, setDroppedPaths] = useState<string[]>([])
  const [droppedPreview, setDroppedPreview] = useState<string[]>([])
  const [toast, setToast] = useState<BallToast | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  const showToast = useCallback((next: Omit<BallToast, 'id'> & { id?: string }) => {
    setToast({
      id: next.id || `${Date.now()}`,
      text: next.text,
      kind: next.kind,
      filePath: next.filePath,
    })
  }, [])

  useEffect(() => {
    void window.lanportal.getConfig().then((cfg) => {
      const config = cfg as AppState['config']
      applyUiTheme(config)
      setState((s) => ({ ...s, config }))
    })
    void window.lanportal.getDevice().then((d) => {
      setState((s) => ({ ...s, deviceId: d.deviceId, displayName: d.displayName }))
    })
    void window.lanportal.getHistory().then((items) => {
      setState((s) => ({ ...s, history: items as HistoryItem[] }))
    })

    return window.lanportal.onEvent((raw) => {
      const evt = raw as Record<string, unknown>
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
          setState((s) => ({ ...s, peers: (evt.peers as Peer[]) || [] }))
          break
        case 'chat': {
          const msg: ChatMessage = {
            messageId: String(evt.messageId),
            fromDeviceId: String(evt.fromDeviceId),
            toDeviceId: String(evt.toDeviceId),
            text: String(evt.text),
            ts: Number(evt.ts),
          }
          setState((s) => {
            if (msg.fromDeviceId !== s.deviceId && msg.text.length <= 120) {
              setToast({ id: msg.messageId, text: msg.text, kind: 'chat' })
            }
            return { ...s, messages: [...s.messages, msg].slice(-200) }
          })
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
          setTab('receive')
          break
        }
        case 'send_ok':
          showToast({ text: `已发送 ${String(evt.count)} 个文件`, kind: 'info' })
          setState((s) => ({ ...s, lastError: undefined }))
          break
        case 'send_fail':
          setState((s) => ({ ...s, lastError: String(evt.reason) }))
          showToast({ text: `发送失败：${String(evt.reason)}`, kind: 'info' })
          break
        case 'transfer_fail':
          setState((s) => ({
            ...s,
            lastError: `传输失败: ${String(evt.reason)}`,
          }))
          showToast({ text: `传输失败：${String(evt.reason)}`, kind: 'info' })
          break
        case 'transfer_progress':
          if (evt.phase === 'fail') {
            setState((s) => ({ ...s, lastError: `传输失败: ${String(evt.reason || '')}` }))
          }
          break
        case 'update_available':
          showToast({
            text: `发现新版本 ${String(evt.latestVersion)}，可在设置中一键静默更新`,
            kind: 'info',
          })
          break
      }
    })
  }, [showToast])

  const overlayNeeded = !expanded && (!!toast || pickerOpen || state.receivedFiles.length > 0)

  useEffect(() => {
    if (expanded) return
    void window.lanportal.setBallOverlay(overlayNeeded)
  }, [overlayNeeded, expanded])

  const others = useMemo(
    () => state.peers.filter((p) => p.deviceId !== state.deviceId),
    [state.peers, state.deviceId],
  )

  const [selectedPeer, setSelectedPeer] = useState<string>('')

  useEffect(() => {
    if (!selectedPeer && others[0]) setSelectedPeer(others[0].deviceId)
  }, [others, selectedPeer])

  const onBallClick = async () => {
    await window.lanportal.toggleExpand()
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

  const sendDropped = async (toDeviceId: string) => {
    if (!droppedPaths.length) return
    await sendFiles(droppedPaths, toDeviceId)
    setDroppedPaths([])
    setDroppedPreview([])
    setState((s) => ({ ...s, lastError: undefined }))
  }

  const clearToast = useCallback(() => setToast(null), [])
  const clearReceived = useCallback(() => setState((s) => ({ ...s, receivedFiles: [] })), [])
  const clearReceivedOne = useCallback((transferId: string) => {
    setState((s) => ({
      ...s,
      receivedFiles: s.receivedFiles.filter((f) => f.transferId !== transferId),
    }))
  }, [])

  if (!expanded) {
    return (
      <Ball
        status={state.connection.status}
        receivedFiles={state.receivedFiles}
        toast={toast}
        peers={state.peers}
        selfId={state.deviceId}
        onClick={onBallClick}
        onSendFiles={sendFiles}
        onClearToast={clearToast}
        onClearReceivedFiles={clearReceived}
        onClearReceivedOne={clearReceivedOne}
        onNotify={(msg) => showToast({ text: msg, kind: 'info' })}
        onPickerChange={setPickerOpen}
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
          <div className="brand-row">
            <span className="brand-mark" aria-hidden />
            <span className="brand-name">LanPortal</span>
          </div>
          <div className="status-line">
            <span className={`status-dot ${state.connection.status}`} aria-hidden />
            <span>{statusText}</span>
          </div>
        </div>
        <button
          className="collapse-btn"
          aria-label="收起"
          title="收起"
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
      {toast && toast.kind === 'info' && <div className="info-banner">{toast.text}</div>}

      {toast && toast.kind === 'chat' && (
        <ToastBubble
          text={toast.text}
          kind="chat"
          onCopy={async () => {
            await window.lanportal.writeClipboard(toast.text)
            clearToast()
          }}
          onClose={clearToast}
        />
      )}

      <div className="panel-body" key={tab}>
        {tab === 'chat' && (
          <Chat
            peers={others}
            selectedPeer={selectedPeer}
            onSelectPeer={setSelectedPeer}
            messages={state.messages}
            selfId={state.deviceId}
            onSend={async (text) => {
              if (!selectedPeer) return
              await window.lanportal.sendChat(selectedPeer, text)
            }}
          />
        )}
        {tab === 'send' && (
          <div className="send-pane">
            <div className="pane-kicker">发送文件 / 文件夹</div>
            <PeerList peers={others} selected={selectedPeer} onSelect={setSelectedPeer} />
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
                  <div className="drop-hint">支持多文件与整文件夹递归发送</div>
                </>
              )}
            </div>
            <button
              className="send-action"
              disabled={!selectedPeer || !droppedPaths.length}
              onClick={() => void sendDropped(selectedPeer)}
            >
              发送给选中用户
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
            {state.receivedFiles.length ? (
              <FileReceiveCard
                files={state.receivedFiles}
                compact
                onShowItem={(p) => void window.lanportal.showItem(p)}
                onClear={clearReceived}
                onClearOne={clearReceivedOne}
              />
            ) : (
              <div className="receive-empty">
                <div className="receive-empty-title">暂无待取文件</div>
                <div className="receive-empty-hint">对方发来的文件会出现在这里，按住即可拖到桌面</div>
              </div>
            )}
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

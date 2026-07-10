import { useCallback, useEffect, useMemo, useState } from 'react'
import Ball, { type BallToast } from './components/Ball'
import Chat from './components/Chat'
import PeerList from './components/PeerList'
import Settings from './components/Settings'
import ToastBubble from './components/ToastBubble'
import type { AppState, ChatMessage, Peer } from './state/store'
import { initialState } from './state/store'
import { useDragOutRef } from './utils/dragOut'
import './app.css'

type Tab = 'chat' | 'send' | 'settings'

export default function App() {
  const [state, setState] = useState<AppState>(initialState)
  const [tab, setTab] = useState<Tab>('chat')
  const [expanded, setExpanded] = useState(false)
  const [droppedPaths, setDroppedPaths] = useState<string[]>([])
  const [toast, setToast] = useState<BallToast | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const dragOutRef = useDragOutRef(state.receivedFile?.localPath)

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
      setState((s) => ({
        ...s,
        config: cfg as AppState['config'],
      }))
    })
    void window.lanportal.getDevice().then((d) => {
      setState((s) => ({ ...s, deviceId: d.deviceId, displayName: d.displayName }))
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
        case 'ui':
          setExpanded(!!evt.expanded)
          break
        case 'files_dropped':
        case 'ball_files_dropped':
          setDroppedPaths((evt.paths as string[]) || [])
          setExpanded(true)
          setTab('send')
          break
        case 'received_file': {
          const fileName = String(evt.fileName)
          const localPath = String(evt.localPath)
          setState((s) => ({
            ...s,
            receivedFile: {
              transferId: String(evt.transferId),
              fileName,
              localPath,
            },
            lastError: undefined,
          }))
          showToast({
            id: `file-${evt.transferId}`,
            text: `已收到：${fileName}`,
            kind: 'file',
            filePath: localPath,
          })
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
      }
    })
  }, [showToast])

  const overlayNeeded = !expanded && (!!toast || pickerOpen)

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
    const paths = local.length ? await window.lanportal.expandPaths(local) : []
    if (!paths.length) return
    setDroppedPaths(paths)
    void window.lanportal.expand()
    setExpanded(true)
    setTab('send')
  }

  const sendDropped = async (toDeviceId: string) => {
    if (!droppedPaths.length) return
    await sendFiles(droppedPaths, toDeviceId)
    setDroppedPaths([])
    setState((s) => ({ ...s, lastError: undefined }))
  }

  const clearToast = useCallback(() => setToast(null), [])

  if (!expanded) {
    return (
      <Ball
        status={state.connection.status}
        receivedFile={state.receivedFile}
        toast={toast}
        peers={state.peers}
        selfId={state.deviceId}
        onClick={onBallClick}
        onSendFiles={sendFiles}
        onClearToast={clearToast}
        onClearReceivedFile={() => setState((s) => ({ ...s, receivedFile: null }))}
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

      <nav className="tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'chat'}
          className={tab === 'chat' ? 'active' : undefined}
          onClick={() => setTab('chat')}
        >
          聊天
        </button>
        <button
          role="tab"
          aria-selected={tab === 'send'}
          className={tab === 'send' ? 'active' : undefined}
          onClick={() => setTab('send')}
        >
          发送
        </button>
        <button
          role="tab"
          aria-selected={tab === 'settings'}
          className={tab === 'settings' ? 'active' : undefined}
          onClick={() => setTab('settings')}
        >
          设置
        </button>
      </nav>

      {state.lastError && <div className="error-banner">{state.lastError}</div>}
      {toast && toast.kind !== 'chat' && <div className="info-banner">{toast.text}</div>}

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
            <PeerList peers={others} selected={selectedPeer} onSelect={setSelectedPeer} />
            <div
              className="drop-zone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void onDropFiles(Array.from(e.dataTransfer.files))
              }}
            >
              {droppedPaths.length ? (
                <div className="file-chips">
                  {droppedPaths.map((p) => (
                    <span key={p} className="file-chip">
                      {p.split(/[/\\]/).pop()}
                    </span>
                  ))}
                </div>
              ) : (
                <>
                  <div className="drop-icon" aria-hidden>
                    ↑
                  </div>
                  <div className="drop-title">拖入文件发送</div>
                  <div className="drop-hint">也可直接拖到边缘悬浮条，快速发给在线设备</div>
                </>
              )}
            </div>
            <button
              className="send-action"
              disabled={!selectedPeer || !droppedPaths.length}
              onClick={() => void sendDropped(selectedPeer)}
            >
              发送给选中用户
            </button>
            {state.receivedFile && (
              <div className="received-card">
                <div className="received-label">已接收</div>
                <div className="received-name">{state.receivedFile.fileName}</div>
                <div className="row">
                  <div ref={dragOutRef} className="drag-out-btn" role="button" tabIndex={0}>
                    按住拖出
                  </div>
                  <button
                    className="ghost"
                    onClick={() => void window.lanportal.showItem(state.receivedFile!.localPath)}
                  >
                    打开位置
                  </button>
                  <button className="ghost" onClick={() => setState((s) => ({ ...s, receivedFile: null }))}>
                    清除
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {tab === 'settings' && (
          <Settings
            config={state.config}
            onSave={async (patch) => {
              const next = await window.lanportal.saveConfig(patch)
              setState((s) => ({ ...s, config: next as AppState['config'] }))
            }}
            onReconnect={() => void window.lanportal.reconnect()}
          />
        )}
      </div>
    </div>
  )
}

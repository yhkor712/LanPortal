import { useCallback, useEffect, useRef, useState } from 'react'
import type { Peer, ReceivedFile } from '../state/store'
import ToastBubble, { type ToastKind } from './ToastBubble'
import './ball.css'

const DRAG_THRESHOLD = 6

type DockSide = 'left' | 'right'

export type BallToast = {
  id: string
  text: string
  kind: ToastKind
  filePath?: string
}

type Props = {
  status: string
  receivedFile: ReceivedFile | null
  toast: BallToast | null
  peers: Peer[]
  selfId: string
  onClick: () => void
  onSendFiles: (paths: string[], toDeviceId: string) => Promise<void>
  onClearToast: () => void
  onClearReceivedFile: () => void
  onNotify: (msg: string) => void
  onPickerChange: (open: boolean) => void
}

export default function Ball({
  status,
  receivedFile,
  toast,
  peers,
  selfId,
  onClick,
  onSendFiles,
  onClearToast,
  onClearReceivedFile,
  onNotify,
  onPickerChange,
}: Props) {
  const [dragging, setDragging] = useState(false)
  const [docked, setDocked] = useState<DockSide>('right')
  const [fileDragOver, setFileDragOver] = useState(false)
  const [pickPaths, setPickPaths] = useState<string[] | null>(null)
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
  })
  const hitRef = useRef(false)

  const others = peers.filter((p) => p.deviceId !== selfId)
  const hasOverlay = !!(toast || pickPaths)

  useEffect(() => {
    return window.lanportal.onEvent((raw) => {
      const evt = raw as Record<string, unknown>
      if (evt.type === 'ball_settled' || evt.type === 'ball_dock_preview') {
        const side = evt.docked === 'left' || evt.docked === 'right' ? evt.docked : 'right'
        setDocked(side)
      }
    })
  }, [])

  useEffect(() => {
    onPickerChange(!!pickPaths)
  }, [pickPaths, onPickerChange])

  const setPassthrough = useCallback((on: boolean) => {
    if (!hasOverlay) return
    void window.lanportal.setBallMousePassthrough(on)
  }, [hasOverlay])

  const resolveDropPaths = useCallback(async (files: File[]) => {
    const local = window.lanportal.pathsFromDrop(files)
    if (local.length) return window.lanportal.expandPaths(local)
    return []
  }, [])

  const handleIncomingPaths = useCallback(
    async (paths: string[]) => {
      const files = await window.lanportal.expandPaths(paths)
      if (!files.length) {
        onNotify('无法读取拖入的文件')
        return
      }
      if (status !== 'connected') {
        onNotify('未连接服务器，无法发送')
        return
      }
      if (!others.length) {
        onNotify('没有其他在线用户')
        return
      }
      if (others.length === 1) {
        try {
          await onSendFiles(files, others[0].deviceId)
          onNotify(`已发送 ${files.length} 个文件给 ${others[0].displayName}`)
        } catch (err) {
          onNotify(String(err))
        }
        return
      }
      setPickPaths(files)
    },
    [others, onNotify, onSendFiles, status],
  )

  const beginFileDrag = useCallback(
    (filePath: string, e: { preventDefault: () => void }) => {
      e.preventDefault()
      // Must stay synchronous with the user gesture for Electron startDrag.
      const ok = window.lanportal.startDrag(filePath)
      if (!ok) onNotify('无法拖出文件（文件可能已移动或删除）')
    },
    [onNotify],
  )

  // Orb always supports click-to-expand + drag-to-move.
  // File drag-out lives on the toast / panel — never hijack the orb press.
  const onBallMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0 || fileDragOver) return
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.screenX,
        startY: e.screenY,
        lastX: e.screenX,
        lastY: e.screenY,
      }
    },
    [fileDragOver],
  )

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current.active) return
      const totalDx = e.screenX - dragRef.current.startX
      const totalDy = e.screenY - dragRef.current.startY
      if (!dragRef.current.moved && Math.hypot(totalDx, totalDy) > DRAG_THRESHOLD) {
        dragRef.current.moved = true
        setDragging(true)
      }
      if (!dragRef.current.moved) return
      const dx = e.screenX - dragRef.current.lastX
      const dy = e.screenY - dragRef.current.lastY
      dragRef.current.lastX = e.screenX
      dragRef.current.lastY = e.screenY
      void window.lanportal.moveBallBy(dx, dy)
    }

    const onUp = (e: MouseEvent) => {
      if (!dragRef.current.active) return
      const wasMoved = dragRef.current.moved
      dragRef.current.active = false
      dragRef.current.moved = false
      setDragging(false)
      if (wasMoved) {
        void window.lanportal.snapBallToEdge()
      } else if (e.button === 0) {
        onClick()
      }
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [onClick])

  const onHitEnter = useCallback(() => {
    hitRef.current = true
    setPassthrough(false)
  }, [setPassthrough])

  const onHitLeave = useCallback(
    (e: React.MouseEvent) => {
      const next = e.relatedTarget as Node | null
      if (next && (e.currentTarget as HTMLElement).contains(next)) return
      hitRef.current = false
      setPassthrough(true)
    },
    [setPassthrough],
  )

  useEffect(() => {
    if (!hasOverlay) {
      void window.lanportal.setBallMousePassthrough(false)
      return
    }
    if (!hitRef.current) setPassthrough(true)
  }, [hasOverlay, setPassthrough])

  const title = receivedFile
    ? `已收到 ${receivedFile.fileName} · 点击展开 · 在气泡中拖出`
    : '拖动换边 · 点击展开'

  return (
    <div
      className={`ball-root docked docked-${docked} ${fileDragOver ? 'file-over' : ''} ${hasOverlay ? 'has-overlay' : ''}`}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          setFileDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setFileDragOver(false)
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setFileDragOver(false)
        void resolveDropPaths(Array.from(e.dataTransfer.files)).then(handleIncomingPaths)
      }}
    >
      <div
        className={`orb ${status} ${receivedFile ? 'has-file' : ''} ${dragging ? 'dragging' : ''} ${fileDragOver ? 'drop-ready' : ''}`}
        title={title}
        onMouseDown={onBallMouseDown}
        onMouseEnter={onHitEnter}
        onMouseLeave={onHitLeave}
      >
        <span className="orb-glow" aria-hidden />
        <span className="orb-core" aria-hidden />
        <span className="orb-shine" aria-hidden />
        {fileDragOver ? (
          <span className="orb-glyph">+</span>
        ) : receivedFile ? (
          <span className="orb-glyph file">{extLabel(receivedFile.fileName)}</span>
        ) : (
          <span className="orb-glyph brand">LP</span>
        )}
        <span className={`orb-ring ${status}`} aria-hidden />
        {receivedFile && <span className="orb-badge" aria-hidden />}
      </div>

      {pickPaths && (
        <div className="ball-picker" onMouseEnter={onHitEnter} onMouseLeave={onHitLeave}>
          <div className="ball-picker-title">发送给</div>
          {pickPaths.slice(0, 3).map((p) => (
            <div key={p} className="ball-picker-file">
              {p.split(/[/\\]/).pop()}
            </div>
          ))}
          {pickPaths.length > 3 && <div className="ball-picker-file">+{pickPaths.length - 3} 个文件</div>}
          <div className="ball-picker-list">
            {others.map((p) => (
              <button
                key={p.deviceId}
                className="ball-picker-peer"
                onClick={() => {
                  void onSendFiles(pickPaths, p.deviceId)
                    .then(() => onNotify(`已发送给 ${p.displayName}`))
                    .catch((err) => onNotify(String(err)))
                    .finally(() => setPickPaths(null))
                }}
              >
                {p.displayName}
              </button>
            ))}
          </div>
          <button className="ghost ball-picker-cancel" onClick={() => setPickPaths(null)}>
            取消
          </button>
        </div>
      )}

      {toast && !pickPaths && (
        <div className="toast-anchor" onMouseEnter={onHitEnter} onMouseLeave={onHitLeave}>
          <ToastBubble
            text={toast.text}
            kind={toast.kind}
            filePath={toast.filePath}
            onCopy={async () => {
              await window.lanportal.writeClipboard(toast.text)
              onClearToast()
            }}
            onShowItem={
              toast.filePath
                ? () => {
                    void window.lanportal.showItem(toast.filePath!)
                  }
                : undefined
            }
            onDragFile={
              toast.kind === 'file' && toast.filePath
                ? (e) => beginFileDrag(toast.filePath!, e)
                : undefined
            }
            onClearFile={
              toast.kind === 'file'
                ? () => {
                    onClearReceivedFile()
                    onClearToast()
                  }
                : undefined
            }
            onClose={onClearToast}
            onOpenPanel={
              toast.kind === 'file'
                ? () => {
                    onClearToast()
                    onClick()
                  }
                : undefined
            }
          />
        </div>
      )}
    </div>
  )
}

function extLabel(name: string) {
  const ext = name.split('.').pop()?.toUpperCase() || 'FILE'
  return ext.slice(0, 4)
}
